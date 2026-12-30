import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { NEEDS_DONE_KEY, NEEDS_DONE_MAX, isOver, makeDoneAsks, makeNeedsDone, parseDoneAsk } from "../src/needs-done.mjs";
import { makeNeedsAbout } from "../src/needs-about.mjs";
import { makeNeedsPerson } from "../src/needs-person.mjs";
import { requestKeyOf } from "../src/request-address.mjs";
import { NOTIFY_OFF_KEY } from "../src/notify-switch.mjs";
import { Redis } from "ioredis";
import { endedOf } from "../src/work-lanes.mjs";
import { WORK_KEPT_MS } from "../src/retention.mjs";
import { NOW, PROJECTS, goal, id, readOf } from "./helpers/goal-read-fixture.mjs";

// Issue #1724: what a message says beside its closed words, and the one task somebody asked to hear of.

const AT = Date.parse("2026-12-29T10:00:00Z");
const ITEM = "github:acme/api#131";

/** A Valkey as these two use it: hashes, one claim, and the two scripts by what they do. */
function valkey() {
	const hash = new Map(), claims = new Set(), off = new Set();
	return {
		hash, claims, off, hexists: async (k, f) => (assert.equal(k, NOTIFY_OFF_KEY), Number(off.has(f))), get: async (k) => (claims.has(k) ? "1" : null),
		hget: async (_, f) => hash.get(f) ?? null, hgetall: async () => Object.fromEntries(hash), hdel: async (_, f) => Number(hash.delete(f)),
		set: async (k) => (claims.has(k) ? null : (claims.add(k), "OK")),
		eval: async (script, _, key, field, value, max) => {
			assert.equal(key, NEEDS_DONE_KEY);
			if (script.includes("HSET")) { if (!hash.has(field) && hash.size >= Number(max)) return "full"; hash.set(field, value); return "ok"; }
			return hash.get(field) === value ? Number(hash.delete(field)) : 0;
		},
	};
}
const merged = (closedAt) => ({ project: "api", pr: { state: "merged", closedAt }, itemState: "closed", closedAt, last: { runId: "gh-7" } });
const open = { project: "api", pr: { state: "open" }, itemState: "open" };

test("a task somebody asked to hear of is told once when it is done, whichever of two workers looks, and no other task is", async () => {
	const redis = valkey(), said = [];
	const facts = new Map([[ITEM, open], ["github:acme/api#132", merged(AT)]]);
	const worker = () => {
		const needs = makeNeedsPerson({ redis, fire: (f) => said.push(f), about: makeNeedsAbout({ questions: { read: async () => assert.fail("a finished task is no request") }, approvals: {}, projects: () => [], goals: async () => null, itemProject: async (item) => facts.get(item).project }) });
		return makeNeedsDone({ redis, now: () => AT, factsOf: async (item) => facts.get(item) ?? null, tell: needs.say });
	};
	const [a, b] = [worker(), worker()];
	const asks = makeDoneAsks({ redis, now: () => AT });
	assert.equal(await asks.ask(ITEM, { by: "ops", facts: open }), "ok");
	assert.equal(await asks.ready(), false, "no machine looks");
	await Promise.all([a.look(), b.look()]);
	assert.deepEqual([said, redis.hash.size, await asks.ready()], [[], 1, true]);
	// Switched off for the whole deployment (INT-NOTIFY-SWITCH), no message would come, so no page offers it.
	redis.off.add("done"); assert.equal(await asks.ready(), false); redis.off.delete("done");
	redis.off.add("needs"); assert.equal(await asks.ready(), true, "the switch of what waits says nothing of it"); redis.off.delete("needs");
	// The forge closed it before the person asked, and the look that says so came after: it is told all the same.
	facts.set(ITEM, merged(AT - 60_000));
	await Promise.all([a.look(), b.look()]);
	await a.look();
	assert.deepEqual(said, [{ jobId: "gh-7", event: "done", cue: "merged", priority: null, project: "api", goals: null, address: "/tasks/github%3Aacme%2Fapi%23131" }]);
	assert.equal(redis.hash.size, 0);
});

test("a task opened again waits for its next end, one asked for again meanwhile stays, and one nobody knows of goes with its record", async () => {
	const redis = valkey(), said = [];
	const asks = makeDoneAsks({ redis, now: () => AT });
	let facts = merged(AT - 1000), at = AT;
	await asks.ask(ITEM, { by: "ops", facts });
	const look = (more = {}) => makeNeedsDone({ redis, now: () => at, factsOf: async () => facts, tell: async (f) => void said.push(f.cue), ...more }).look();
	await look();
	assert.deepEqual([said, redis.hash.size], [[], 1], "the end the page showed already");
	facts = merged(AT + 1000);
	await look({ tell: async (f) => { said.push(f.cue); await asks.ask(ITEM, { by: "sam", facts: open }); } });
	assert.deepEqual([said, (await asks.of(ITEM)).by], [["merged"], "sam"]);
	facts = null;
	await look();
	assert.equal(redis.hash.size, 1);
	at += WORK_KEPT_MS;
	await look();
	assert.equal(redis.hash.size, 0);
	// A newer release's entry is left alone, and a read that fails keeps every one.
	redis.hash.set(ITEM, JSON.stringify({ v: 2, by: "ops", at: AT, was: null }));
	await look();
	assert.equal(redis.hash.size, 1);
	await asks.ask(ITEM, { by: "ops" });
	facts = open;
	const logs = [];
	await look({ factsOf: async () => { throw new Error("down"); }, log: (e, f) => logs.push([e, f.what]) });
	assert.deepEqual([redis.hash.size, logs], [1, [["needs_person_unavailable", "done"]]]);
	assert.equal(await asks.forget(ITEM), true);
	assert.equal(await asks.of(ITEM), null);
});

test("asked for with its pull request merged and its issue open, it is told once the issue closes, and only then", async () => {
	const redis = valkey(), said = [];
	const asks = makeDoneAsks({ redis, now: () => AT });
	let facts = { ...merged(AT - 1000), itemState: "open" };
	await asks.ask(ITEM, { by: "ops", facts });
	const look = () => makeNeedsDone({ redis, now: () => AT, factsOf: async () => facts, tell: async (f) => void said.push(f.cue) }).look();
	await look();
	assert.deepEqual([said, redis.hash.size], [[], 1]);
	facts = { ...facts, itemState: "closed", closedAt: AT + 5000 };
	await look();
	await look();
	assert.deepEqual([said, redis.hash.size], [["merged"], 0]);
});

test("one that was asked for again while it was read stays", async () => {
	const redis = valkey(), asks = makeDoneAsks({ redis, now: () => AT });
	await asks.ask(ITEM, { by: "ops", facts: open });
	const again = JSON.stringify({ v: 1, by: "sam", at: AT + 1, was: null });
	await makeNeedsDone({ redis, now: () => AT, factsOf: async () => merged(AT + 1000), tell: async () => { redis.hash.set(ITEM, again); } }).look();
	assert.equal(redis.hash.get(ITEM), again);
});

test("only a task and a name are kept, and no more than so many", async () => {
	const redis = valkey(), asks = makeDoneAsks({ redis, now: () => AT });
	await assert.rejects(asks.ask("Fix the exports", { by: "ops" }), TypeError);
	await assert.rejects(asks.ask(ITEM, { by: "Rob <x>" }), TypeError);
	for (let n = 1; n <= NEEDS_DONE_MAX; n++) redis.hash.set(`github:acme/api#${n}`, "x");
	assert.equal(await asks.ask("github:acme/api#9999", { by: "ops" }), "full");
	assert.equal(await asks.ask(ITEM, { by: "ops" }), "ok", "one that is there already can be asked again");
	for (const bad of ["", "[]", "{}", JSON.stringify({ v: 1, by: "ops", at: 0, was: null }), JSON.stringify({ v: 1, by: "ops", at: AT })]) assert.equal(parseDoneAsk(bad), null);
});

test("ended is what the board calls Done: the pull request before the issue, and a folder's task closed", () => {
	assert.deepEqual(endedOf(merged(5)), { at: 5, how: "merged" });
	assert.deepEqual(endedOf({ pr: { state: "closed", closedAt: 5 } }), { at: 5, how: "closed" });
	assert.deepEqual(endedOf({ pr: null, itemState: "closed", closedAt: 6 }), { at: 6, how: "closed" });
	assert.equal(endedOf({ pr: { state: "open", closedAt: null }, itemState: "closed", closedAt: 6 }), null);
	assert.deepEqual(endedOf({ folder: { state: "closed", closed: { at: 7 } } }), { at: 7, how: "closed" });
	assert.equal(endedOf({ folder: { state: "change", closed: null } }), null);
	assert.equal(endedOf(null), null);
	assert.deepEqual([isOver(merged(5)), isOver({ ...merged(5), itemState: "open" }), isOver(open), isOver(null)], [true, false, false, false], "one opened again can be asked for");
});

test("a request names its project, how many goals it holds up and its task; what cannot be read is left out", async () => {
	const record = { id: "q1", kind: "github", repo: "acme/api", target: { type: "issue", number: 1 } };
	const goals = [goal(1), goal(2), goal(3, { helps: [id(1), id(2)] })];
	const read = readOf({ goals, tasks: { 1: { goal: 3, days: 9 } }, holds: [{ id: "q1", kind: "question", item: "github:acme/api#1", at: NOW, line: "Per key?" }] });
	const aboutOf = (more = {}) => makeNeedsAbout({ questions: { read: async () => ({ ok: true, record }) }, approvals: { read: async () => ({ ok: true, request: null }) }, projects: () => PROJECTS, goals: async () => read, ...more });
	const ask = { event: "question", cue: "decision", id: "q1", jobId: "gh-1" };
	assert.deepEqual(await aboutOf()(ask), { project: "api", goals: 3, item: "github:acme/api#1" });
	assert.deepEqual(await aboutOf()({ ...ask, id: "q2" }), { project: "api", goals: 0, item: "github:acme/api#1" });
	assert.deepEqual(await aboutOf({ goals: async () => { throw new Error("down"); } })(ask), { project: "api", goals: null, item: "github:acme/api#1" });
	assert.deepEqual(await aboutOf({ questions: { read: async () => { throw new Error("down"); } } })(ask), { project: null, goals: 3, item: null });
	assert.deepEqual(await aboutOf({ questions: { read: async () => ({ ok: true, record: { ...record, target: { type: "pull_request", number: 9 } } }) } })(ask), { project: "api", goals: 3, item: null }, "its task may be an issue's: the list opens the request");
	assert.deepEqual(await aboutOf({ questions: { read: async () => ({ refused: "question-invalid" }) }, approvals: { read: async () => ({ ok: true, request: record }) } })({ ...ask, event: "approval", cue: "change" }), { project: "api", goals: 3, item: "github:acme/api#1" });
	assert.deepEqual(await aboutOf({ questions: { read: async () => ({ ok: true, record: null }) }, residents: () => ({ guide: { project: "docs" } }) })({ event: "resident-question", cue: "page", id: "q9", jobId: "guide" }), { project: "docs", goals: 0, item: null });
	assert.deepEqual(await aboutOf()({ event: "fault", cue: "provider", id: "f", jobId: "f" }), { project: null, goals: null, item: null });
});

test("a message goes without those words where they cannot be had, and still names its request", async () => {
	const said = [], logs = [], q = randomBytes(32).toString("hex");
	const needs = makeNeedsPerson({ redis: valkey(), fire: (f) => said.push(f), about: async () => { throw new Error("down"); }, log: (e, f) => logs.push(f.what) });
	await needs.say({ event: "question", cue: "decision", jobId: "gh-1", id: q, generation: 1 });
	assert.deepEqual([said[0].project, said[0].goals, said[0].address, logs], [null, null, `/parked?pick=${requestKeyOf(q)}#need`, ["about"]]);
});

const url = process.env.VALKEY_TEST_URL;
test("on Valkey: one asked for again while a look was told its end stays", { skip: url ? false : "VALKEY_TEST_URL not set; CI requires it" }, async (t) => {
	const redis = new Redis(url, { maxRetriesPerRequest: 1 }), item = `github:acme/r${randomBytes(4).toString("hex")}#1`;
	t.after(async () => { await redis.hdel(NEEDS_DONE_KEY, item); redis.disconnect(); });
	const asks = (at) => makeDoneAsks({ redis, now: () => at });
	const look = (tell) => makeNeedsDone({ redis, now: () => AT, factsOf: async (i) => (i === item ? merged(AT + 1) : null), tell }).look();
	await asks(AT).ask(item, { by: "ops", facts: open });
	await look(async () => { await asks(AT + 5).ask(item, { by: "sam", facts: open }); });
	assert.equal((await asks(AT).of(item))?.by, "sam", "the later one is not dropped with the earlier");
	await look(async () => {});
	assert.equal(await asks(AT).of(item), null);
});
