import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { Redis } from "ioredis";
import { makeGoalLook } from "../src/goal-look.mjs";
import { DAY_MS, goalForFlow, goalsForFlow, makeGoalReader, readHolds, standing } from "../src/goal-read.mjs";
import { goalKeys, makeGoalStore } from "../src/goal-store.mjs";
import { changeOf } from "../src/goal-turn.mjs";
import { fileGoalId, goalRecordOf, planGoalId } from "../src/goals.mjs";
import { plansKey } from "../src/goal-plan.mjs";
import { progressKeys } from "../src/progress-store.mjs";
import { makeRoadmapAudit, roadmapKeys } from "../src/roadmap-store.mjs";
import { workFactsKey } from "../src/work-record.mjs";
import { storeRoadmap } from "./helpers/stored-roadmap.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// A write is one Lua script over the goals' keys, which have fixed names, so this file has a database of its own. Gated on VALKEY_TEST_URL.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the goals' tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const NOW = Date.UTC(2026, 11, 21, 15);
const id = (n) => `g${String(n).padStart(12, "0")}`;
const day = (n) => new Date(NOW + n * DAY_MS).toISOString().slice(0, 10);
const goal = (n, more = {}) => goalRecordOf({ v: 1, id: id(n), name: `Goal ${n}`, helps: [], projects: ["api"], parts: [], made: { at: 1, by: "ops", role: "person" }, ...more });
const PROJECTS = [{ id: "api", members: ["github:acme/api"], roadmap: { mode: "propose" }, progress: { parts: [{ id: "exports", name: "Exports", label: "area:exports" }] } }];
const SAM = { by: "sam", role: "person" };

let redis;
let logs;
let clock = NOW;
const now = () => clock;
const storeOf = () => makeGoalStore({ redis, audit: makeRoadmapAudit({ logsDir: logs }), now });
const readerOf = (more = {}) => makeGoalReader({ redis, store: storeOf(), projects: () => PROJECTS, holds: async () => [], now, ...more });
const auditRows = () => { try { return readdirSync(join(logs, "roadmaps")).flatMap((f) => readFileSync(join(logs, "roadmaps", f), "utf8").trim().split("\n").map((l) => JSON.parse(l))); } catch { return []; } };
const roadmap = async (items, forecast = {}) => {
	await storeRoadmap(redis, "api", { lanes: { now: items.map((n) => `github:acme/api#${n}`) }, forecast }, clock);
	await redis.set(roadmapKeys("api").items, JSON.stringify({ cut: false, done: [], repos: [{ member: "github:acme/api", state: "read" }], items: items.map((n) => ({ ref: `github:acme/api#${n}`, kind: "issue", blockedBy: [], blocks: [], closes: [], children: [], labels: [] })) }));
};

before(async () => { if (skip) return; redis = new Redis(url); await redis.select(14); });
/** Only what this file writes: other files' tests run on this database at the same time. */
const wipe = async () => { for (const pattern of ["goals:*", "roadmap:api*", "progress:part:api:*", "work:f:github:acme/api#*"]) { const keys = await redis.keys(pattern); if (keys.length > 0) await redis.del(...keys); } };
beforeEach(async () => { clock = NOW; if (skip) return; await wipe(); logs = tempDir("goals-"); });
after(async () => { if (!skip) await wipe(); await redis?.quit(); });

test("a write stands whole or not at all, and only while nobody wrote since", { skip }, async () => {
	const store = storeOf();
	const first = await store.read();
	assert.deepEqual([first.rev, first.goals], ["0", []]);
	const event = { at: NOW, goal: id(1), k: "made", ...SAM };
	assert.equal(await store.write({ rev: "0", goals: [goal(1)], set: new Map([["github:acme/api#1", { goal: id(1), at: 1, ...SAM }]]), events: [event, { ...event, k: "slack", slack: [1, 2] }, { ...event, k: "late", under: id(2) }], rows: [{ goal: id(1), outcome: "goal-made" }] }), true);
	assert.equal(await store.write({ rev: "0", goals: [goal(2)], events: [{ ...event, goal: id(2) }], rows: [{ goal: id(2), outcome: "goal-made" }] }), false, "somebody wrote in between");
	const got = await store.read();
	assert.deepEqual([got.rev, got.goals, [...got.set]], ["1", [goal(1)], [["github:acme/api#1", { goal: id(1), at: 1, ...SAM }]]]);
	assert.deepEqual((await store.events(id(1))).map((e) => e.k), ["late", "slack", "made"]);
	assert.deepEqual((await store.events()).map((e) => e.k), ["made"], "the page Goals has the news alone, and what follows from another goal's line is on that one");
	assert.deepEqual(auditRows().map((r) => [r.goal, r.outcome, r.reason]), [[id(1), "goal-made", undefined], [id(2), "goal-made", undefined], [id(2), "apply-failed", "stale"]]);
	assert.equal(await store.write({ rev: "1", gone: [id(1)], set: new Map([["github:acme/api#1", null]]) }), true);
	assert.deepEqual((await redis.keys("goals:*")).sort(), [goalKeys.rev, goalKeys.events].sort(), "nothing of a goal that was never made stays but its line");
});

test("a read that a write came in between is made again, and one that never gets a quiet moment says so", { skip }, async () => {
	await storeOf().write({ rev: "0", goals: [goal(1)] });
	let reads = 0;
	const between = (n) => makeGoalStore({ now, redis: { pipeline() {
		const all = redis.pipeline();
		const exec = all.exec.bind(all);
		all.exec = async () => { reads += 1; const got = await exec(); if (reads <= n) got.at(-1)[1] = "another"; return got; };
		return all;
	} } });
	assert.deepEqual([(await between(2).read()).goals.length, reads], [1, 3]);
	reads = 0;
	await assert.rejects(between(99).read(), { code: "goals-busy" });
	assert.equal(reads, 6);
});

test("without its audit row nothing is written, and a goal of a newer release is left as it is", { skip }, async () => {
	const failing = makeGoalStore({ redis, audit: { append() { throw Object.assign(new Error("full"), { code: "ENOSPC" }); } }, now });
	await assert.rejects(failing.write({ rev: "0", goals: [goal(1)], rows: [{ goal: id(1) }] }), { code: "ENOSPC" });
	await assert.rejects(makeGoalStore({ redis, now }).write({ rev: "0", goals: [goal(1)], rows: [{ goal: id(1) }] }), /audit/);
	await assert.rejects(storeOf().write({ rev: "0", goals: [{ ...goal(1), day: "soon" }] }), /not a goal/);
	assert.deepEqual(await redis.keys("goals:*"), []);
	const newer = JSON.stringify({ ...goal(1), v: 2 });
	await redis.hset(goalKeys.all, id(1), newer);
	const got = await storeOf().read();
	assert.deepEqual([got.goals, got.unread], [[], [id(1)]]);
	await makeGoalLook({ store: storeOf(), read: readerOf() }).look();
	assert.equal(await redis.hget(goalKeys.all, id(1)), newer);
	await redis.hset(goalKeys.all, id(3), JSON.stringify(goal(4)));
	assert.deepEqual((await storeOf().read()).unread.sort(), [id(1), id(3)], "a record under another goal's id is nobody's");
	assert.deepEqual([await storeOf().claim("one"), await storeOf().claim("two")], [true, false], "one worker looks at a time");
});

test("forty goals are read with as many calls as four", { skip }, async () => {
	const calls = async (n) => {
		await wipe();
		await roadmap([1, 2]);
		await storeOf().write({ rev: "0", goals: Array.from({ length: n }, (_, i) => goal(i + 1, { helps: i % 4 === 0 ? [] : [id(i - (i % 4) + 1)], parts: [{ project: "api", part: "exports" }] })) });
		let sent = 0;
		const send = redis.sendCommand;
		redis.sendCommand = function count(...args) { sent += 1; return send.apply(this, args); };
		try { assert.equal((await readerOf()()).goals.size, n); } finally { delete redis.sendCommand; }
		return sent;
	};
	const [few, many] = [await calls(4), await calls(40)];
	assert.equal(many, few);
	assert.ok(few < 20, String(few));
});

test("the days of slack that are over go in two round trips, however many goals there are", { skip }, async () => {
	const ids = Array.from({ length: 40 }, (_, i) => id(i + 1));
	for (const g of ids) await redis.hset(goalKeys.slackOf(g), day(0), "3", day(402), "4");
	let trips = 0;
	const watched = new Proxy(redis, { get: (client, key) => { const v = client[key]; if (typeof v !== "function") return v; return (...args) => { trips += 1; return v.apply(client, args); }; } });
	await makeGoalStore({ redis: watched, audit: makeRoadmapAudit({ logsDir: logs }), now }).tidySlack(ids, Math.floor(NOW / DAY_MS) + 401);
	assert.equal(trips, 2);
	assert.deepEqual(await Promise.all([ids[0], ids[39]].map((g) => redis.hkeys(goalKeys.slackOf(g)))), [[day(402)], [day(402)]]);
});

test("the flow's goal is read from the goals as they are kept, and one of a newer release is none", { skip }, async () => {
	const projects = [{ ...PROJECTS[0], goal: { name: "Launch", date: day(20) } }];
	const launch = fileGoalId("Launch");
	const at = () => goalForFlow("api", { store: storeOf(), projects });
	assert.deepEqual(await at(), { name: "Launch", day: day(20) });
	await storeOf().write({ rev: "0", goals: [goalRecordOf({ ...goal(1), id: launch, name: "Launch", day: day(9), made: undefined })] });
	assert.deepEqual(await at(), { name: "Launch", day: day(9) });
	await redis.hset(goalKeys.all, launch, JSON.stringify({ v: 2, id: launch }));
	assert.equal(await at(), null, "not as the file has it");
});

test("the goals a flow weighs its moves by: the ones of its project that go on, with their slack and how many each helps, and which item is for which", { skip }, async () => {
	await roadmap([1, 2, 3], { "github:acme/api#1": { start: day(0), days: 3 } });
	const [top, stable, other, ended, web] = [goal(1, { day: day(30) }), goal(2, { day: day(5), helps: [id(1), id(4)] }), goal(3, { projects: [] }), goal(4, { ended: { at: 1, by: "ops", role: "person" } }), goal(5, { projects: ["web"] })];
	await storeOf().write({ rev: "0", goals: [top, stable, other, ended, web], set: new Map([["github:acme/api#1", { goal: id(2), at: 1, ...SAM }], ["github:acme/api#2", { goal: id(3), at: 1, ...SAM }], ["github:acme/api#3", { goal: null, at: 1, ...SAM }]]) });
	const { list, of } = goalsForFlow("api", await readerOf()());
	assert.deepEqual(list, [{ id: id(2), name: "Goal 2", day: day(5), slack: 3, helps: 1 }, { id: id(1), name: "Goal 1", day: day(30), slack: 28, helps: 0 }, { id: id(3), name: "Goal 3", day: null, slack: null, helps: 0 }]);
	assert.deepEqual([...of], [["github:acme/api#1", id(2)], ["github:acme/api#2", id(3)]]);
	assert.deepEqual(goalsForFlow("docs", await readerOf()()), { list: [], of: new Map() });
	// What is reached is over too, one that ended is helped by nothing, and the list has an end.
	const rev = async () => (await storeOf().read()).rev;
	const by = { at: 1, by: "ops", role: "person" };
	await storeOf().write({ rev: await rev(), goals: [{ ...stable, helps: [id(3)] }, { ...top, reached: by }] });
	assert.deepEqual(goalsForFlow("api", await readerOf()()).list.map((g) => [g.id, g.helps]), [[id(2), 1], [id(3), 0]]);
	await storeOf().write({ rev: await rev(), goals: [{ ...other, ended: by }, ...Array.from({ length: 45 }, (_, i) => goal(i + 10))] });
	const many = goalsForFlow("api", await readerOf()()).list;
	assert.deepEqual([many.length, many[0].id, many[0].helps], [40, id(2), 0]);
});

test("one worker looks for the fleet: it keeps the plan's goal, a slack a day, and the line of what changed, and asks nothing twice", { skip }, async () => {
	await roadmap([1, 2], { "github:acme/api#1": { start: day(0), days: 3 } });
	const plan = { v: 1, id: "0123456789abcdef", project: "api", state: "open", goal: "Refunds are right", by: null, at: "2026-12-10T00:00:00.000Z", until: "2027-01-10T00:00:00.000Z", who: { by: "ops", via: "new-task" }, moved: [], tasks: [{ n: 1, title: "x", member: "github:acme/api", needs: [], text: "Do it", state: "made", ref: "github:acme/api#2", lane: "now" }] };
	await redis.hset(plansKey("api"), plan.id, JSON.stringify(plan));
	await storeOf().write({ rev: "0", goals: [goal(1, { day: day(5) })], set: new Map([["github:acme/api#1", { goal: id(1), at: 1, ...SAM }]]) });
	const looks = [makeGoalLook({ store: storeOf(), read: readerOf() }), makeGoalLook({ store: storeOf(), read: readerOf() })];
	assert.deepEqual((await Promise.all(looks.map((l) => l.tick()))).sort(), [0, 1], "one of the two looks, and says that the plan's goal was made");
	const got = await storeOf().read();
	assert.ok(got.goals.some((g) => g.id === planGoalId(plan.id)), "a plan this build reads is a goal");
	assert.deepEqual(await storeOf().slackDays(id(1)), [{ day: day(0), slack: 3 }]);
	const { rev } = got;
	assert.equal(await looks[0].look(), 0);
	assert.equal((await storeOf().read()).rev, rev, "nothing changed, so nothing is written");
	await redis.del(plansKey("api"));
	clock = NOW + DAY_MS;
	await roadmap([1, 2], { "github:acme/api#1": { start: day(1), days: 7 } });
	assert.equal(await looks[0].look(), 1);
	assert.deepEqual((await storeOf().events()).map((e) => [e.goal, e.k, e.slack])[0], [id(1), "late", [3, -2]]);
	assert.deepEqual((await storeOf().slackDays(id(1))).map((s) => s.slack), [3, -2]);
	assert.equal((await storeOf().read()).goals.length, 2, "the plan's goal outlives its plan");
	assert.deepEqual(auditRows(), [], "a look changes nothing anybody set");
	await storeOf().tidySlack([id(1)], Math.floor(NOW / DAY_MS) + 401);
	assert.deepEqual((await storeOf().slackDays(id(1))).map((s) => s.day), [day(1)]);
});

test("a change is written over what was read, with the look in the same write, and one that met another write is written nowhere", { skip }, async () => {
	await roadmap([1]);
	await storeOf().write({ rev: "0", goals: [goal(1, { day: day(5) })] });
	const read = await readerOf()();
	const { write } = changeOf(read, { goals: [goal(1, { day: day(8) })], who: { at: NOW, ...SAM } });
	await storeOf().write({ rev: read.rev, goals: [goal(2)] });
	assert.equal(await storeOf().write({ ...write, rows: [{ goal: id(1), outcome: "goal-changed" }] }), false);
	assert.equal((await storeOf().read()).goals.find((g) => g.id === id(1)).day, day(5));
	const again = changeOf(await readerOf()(), { goals: [goal(1, { day: day(8) })], who: { at: NOW, ...SAM } });
	assert.equal(await storeOf().write({ ...again.write, rows: [{ goal: id(1), outcome: "goal-changed" }] }), true);
	assert.deepEqual((await storeOf().events(id(1))).map((e) => [e.k, e.from, e.to, e.by]), [["day", day(5), day(8), "sam"]]);
});

test("what the reader takes from the fleet: a part's state, a task's work, and a pull request only a person can move on", { skip }, async () => {
	await roadmap([1, 2]);
	await redis.mset(progressKeys.part("api", "exports"), JSON.stringify({ v: 1, named: 1, open: 0, facts: [{ k: "work", at: NOW - 5, word: "building" }] }),
		workFactsKey("github:acme/api#1"), JSON.stringify({ runs: 2, spentMicros: 40, pr: { number: 9, state: "open", movedAt: NOW - 50 }, checks: { state: "failed" } }));
	await storeOf().write({ rev: "0", goals: [goal(1)] });
	const read = await readerOf()();
	assert.equal(read.parts.get("api/exports").state, "building");
	assert.deepEqual(read.holds, [{ id: "task:github:acme/api#1", kind: "task", item: "github:acme/api#1", at: NOW - 50 }]);
	assert.deepEqual([...read.ran], ["github:acme/api#1"]);
	assert.equal(standing(read).goals.get(id(1)).state, "waits");
	const busy = await readerOf({ busy: async () => new Set(["github:acme/api#9"]) })();
	assert.deepEqual(busy.holds, [], "a run is on its pull request now");
	for (const bytes of ["{", "[]", "{}", JSON.stringify({ lanes: { now: [] } }), JSON.stringify({ id: "x", roadmap: {} })]) {
		await redis.set(roadmapKeys("api").roadmap, bytes);
		assert.equal(standing(await readerOf()()).goals.get(id(1)).without[0].why, "unread", bytes);
	}
	await assert.rejects(readerOf({ holds: async () => { throw new Error("down"); } })(), /down/, "what waits is read whole, or nothing is said");
});

test("what waits for a person: the open questions and approvals, without what a council has and a To do held until a day", async () => {
	const q = (n, more = {}) => ({ id: String(n).repeat(64), state: "open", kind: "github", repo: "acme/api", target: { type: "issue", number: n }, askedAt: NOW, openedAt: NOW - n, generation: 1, question: `Which ${n}?\nMore`, options: "choice", ...more });
	const records = [q(1), q(2, { state: "answered" }), q(3, { newer: true }), q(4, { options: "todo", todo: {}, hold: { until: NOW + 1 } }), q(5, { mode: "page", target: undefined })];
	const questions = { openIds: async () => ({ ok: true, ids: records.map((r) => r.id), total: records.length }), readMany: async () => ({ ok: true, records: new Map(records.map((r) => [r.id, r])) }) };
	const request = { requestId: "a".repeat(64), state: "pending", kind: "github", repo: "acme/api", target: { type: "pull_request", number: 8 }, createdAt: NOW - 9, request: { summary: "Merge it" } };
	const approvals = { open: async () => ({ ok: true, requestIds: ["a"] }), read: async () => ({ ok: true, request }) };
	const rows = await readHolds({ questions, approvals, now: NOW });
	assert.deepEqual(rows, [{ id: records[0].id, kind: "question", item: "github:acme/api#1", at: NOW - 1, line: "Which 1?" }, { id: request.requestId, kind: "approval", item: "github:acme/api#8", at: NOW - 9, line: "Merge it" }]);
	const councils = { readMany: async (ids) => new Map(ids.map((x) => [x, { id: x, state: "queued", at: NOW - 1000 }])) };
	assert.deepEqual(await readHolds({ questions, approvals, councils, now: NOW }), []);
	await assert.rejects(readHolds({ questions: { openIds: async () => ({ error: "ETIMEDOUT" }) }, approvals, now: NOW }), { code: "ETIMEDOUT" });
	await assert.rejects(readHolds({ questions, approvals: { ...approvals, read: async () => ({ error: "ETIMEDOUT" }) }, now: NOW }), { code: "ETIMEDOUT" }, "one that did not answer is not one that was answered");
	assert.equal((await readHolds({ questions, approvals: { ...approvals, read: async () => ({ ok: true, request: null }) }, now: NOW })).length, 1, "one that is gone is");
});

test("which projects are sorted, and what a task was for by itself, read back as they were written", { skip }, async () => {
	const word = { goal: null, by: "sam", role: "person", at: NOW, plan: "p0123456789abcdef", before: id(2), shut: true };
	const over = { goal: null, project: "api", at: NOW, micros: 3 };
	await storeOf().write({ rev: "0", sorted: new Map([["api", "github:acme/api#1"], ["web", "github:acme/web#2"]]), set: new Map([["github:acme/api#1", word]]), done: new Map([["github:acme/api#1", over]]) });
	const read = await storeOf().read();
	assert.deepEqual([[...read.sorted].sort(), read.set.get("github:acme/api#1"), read.done.get("github:acme/api#1")], [[["api", "github:acme/api#1"], ["web", "github:acme/web#2"]], word, over]);
	await storeOf().write({ rev: read.rev, sorted: new Map([["web", null]]) });
	await redis.hset(goalKeys.sorted, "docs", "nothing that names a task");
	assert.deepEqual([...(await storeOf().read()).sorted], [["api", "github:acme/api#1"]]);
});
