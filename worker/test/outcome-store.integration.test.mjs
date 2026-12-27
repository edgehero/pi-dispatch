import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { outcomeStepJobId, instantOf, newOutcome } from "../src/outcome-record.mjs";
import { OUTCOME_MAX_RETENTION_DAYS, makeOutcomeStore, outcomeBeforeKey, outcomeFoldersKey, outcomeKey, outcomeLaterKey, outcomeTtlMs } from "../src/outcome-store.mjs";
import { MINUTE, T0, finishedRun, outcomeWorld, sha, scriptedForge } from "./helpers/outcome-world.mjs";
import { makeOutcomeFollower } from "../src/outcome-follow.mjs";

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the outcome store's tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the outcome store's scripts need a real Valkey";
const DAY = 86_400_000;
let redis = null;
const used = [];
async function open({ at = Date.now(), ...options } = {}) {
	if (redis === null) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		redis = makeRedisClient(url);
		redis.on("error", () => {});
	}
	const prefix = `outcome-test-${randomUUID()}`;
	used.push(prefix);
	const clock = { at };
	return { clock, prefix, redis, store: makeOutcomeStore({ redis, now: () => clock.at, prefix, ...options }) };
}
after(async () => {
	if (redis === null) return;
	for (const prefix of used) {
		const keys = await redis.keys(`${prefix}:*`);
		if (keys.length > 0) await redis.del(...keys);
	}
	redis.disconnect();
});
const run = (runId, endedAt, over = {}) => ({ ...newOutcome({ runId, kind: "github", repo: "acme/web", branch: "issue", endedAt }), ...over });

test("#1308 a record is kept once for one end, as long as its history, and is read back as written", { skip }, async () => {
	const { store, clock, prefix } = await open({ retentionDays: 30 });
	const one = run("run-1", clock.at - DAY);
	assert.equal(await store.create(one), true);
	assert.equal(await store.create({ ...one, head: sha("a") }), false, "the first stands");
	assert.deepEqual((await store.get("run-1")).record, one);
	const left = await redis.pttl(outcomeKey("run-1", prefix));
	assert.ok(left > 29 * DAY - MINUTE && left <= 29 * DAY, `kept from the run's end, ${left}`);
	assert.equal(await store.create(run("run-1", clock.at)), true, "a later run under the same id is another run");
	assert.equal(await store.create(run("old", clock.at - 31 * DAY)), false, "one whose history is gone is not kept at all");
	assert.deepEqual([outcomeTtlMs(0), outcomeTtlMs(400), outcomeTtlMs(7)], [OUTCOME_MAX_RETENTION_DAYS * DAY, 92 * DAY, 7 * DAY]);
	await assert.rejects(store.create({ ...one, delivery: "landed" }), TypeError);
});

test("#1308 a look writes over what it read, keeps the record's time, and tries again when another wrote in between", { skip }, async () => {
	const { store, clock, prefix } = await open();
	await store.create(run("run-1", clock.at - 10 * DAY));
	let calls = 0;
	const got = await store.update("run-1", (r) => {
		calls += 1;
		if (calls === 1) void redis.set(outcomeKey("run-1", prefix), JSON.stringify({ ...r, requests: 5 }), "KEEPTTL");
		return { ...r, requests: r.requests + 2 };
	});
	assert.deepEqual([calls, got.requests], [2, 7], "neither write is lost");
	assert.ok(await redis.pttl(outcomeKey("run-1", prefix)) <= 20 * DAY);
	assert.equal(await store.update("gone", (r) => r), null);
	await redis.set(outcomeKey("next", prefix), JSON.stringify({ v: 2, runId: "next" }));
	assert.equal(await store.update("next", (r) => r), null, "a later release's record is its own");
	assert.deepEqual(await store.get("next"), { newer: true });
	assert.deepEqual((await store.getMany(["run-1", "none", "next"])).map((r) => r?.runId ?? null), ["run-1", null, null]);
});

test("#1308 what is not there is a named gap: not started, trimmed, lost records and a lost index", { skip }, async () => {
	const { store, clock, prefix } = await open({ maxRuns: 3 });
	assert.deepEqual((await store.readAll()).coverage.reasons, ["outcomes-not-started"]);
	const began = clock.at;
	await store.initialize();
	clock.at += MINUTE;
	await store.initialize();
	assert.deepEqual(await store.readAll(), { records: [], coverage: { fromMs: began, partial: false, reasons: [], missing: 0, newer: 0 } }, "a worker that follows and has followed nothing covers its time");
	for (let i = 1; i <= 3; i += 1) await store.create(run(`run-${i}`, clock.at + i));
	clock.at += 10;
	assert.deepEqual((await store.readAll()).records.map((r) => r.runId), ["run-1", "run-2", "run-3"]);
	await store.create(run("run-4", clock.at));
	const cut = await store.readAll();
	assert.deepEqual([cut.records.length, cut.coverage.reasons, cut.coverage.fromMs], [3, ["outcomes-trimmed"], began + MINUTE + 2], "the count cut the oldest, and covers from after it");
	assert.equal(await redis.exists(outcomeKey("run-1", prefix)), 0, "a run cut from the index leaves no record");
	await redis.del(outcomeKey("run-3", prefix));
	assert.deepEqual([(await store.readAll()).coverage.reasons, (await store.readAll()).coverage.missing], [["outcomes-trimmed", "outcomes-missing"], 1]);
	await redis.del(`${prefix}:index`);
	const lost = await store.readAll();
	assert.deepEqual([lost.records.length, lost.coverage.reasons.includes("outcomes-index-lost"), lost.coverage.fromMs], [0, true, clock.at], "told before the next run repairs it");
	clock.at += MINUTE;
	await store.create(run("run-5", clock.at));
	const again = await store.readAll();
	assert.deepEqual([again.records.map((r) => r.runId), again.coverage.fromMs], [["run-5"], clock.at], "and it starts again from there");
});

test("#1308 an index that simply ran out is not a lost one, and a Valkey that does not answer covers nothing", { skip }, async () => {
	const { store, clock, prefix } = await open({ retentionDays: 7 });
	await store.create(run("run-1", clock.at));
	await redis.del(`${prefix}:index`, outcomeKey("run-1", prefix));
	clock.at += 8 * DAY;
	assert.deepEqual((await store.readAll()).coverage.reasons, [], "every run it held is past its time");
	const dead = makeOutcomeStore({ redis: { eval: () => new Promise(() => {}), get: () => new Promise(() => {}) }, timeoutMs: 20, now: () => 1_000 });
	assert.deepEqual(await dead.readAll(), { records: [], coverage: { fromMs: 1_000, partial: true, reasons: ["outcomes-unavailable"] } });
	await assert.rejects(dead.get("run-1"), /outcome-timeout/);
});

test("#1308 a start is marked once, its tip kept beside it, and a look to come is kept once by when it is due", { skip }, async () => {
	const { store, clock, prefix } = await open();
	assert.equal(await store.beforeOf("run-1"), null);
	assert.equal(await store.markStart("run-1"), true);
	assert.deepEqual(await store.beforeOf("run-1"), { at: clock.at, read: "unread", tip: null, requests: 0 });
	assert.equal(await store.markStart("run-1"), false, "a retried attempt");
	await store.setBefore("run-1", { read: "tip", tip: sha("a"), requests: 1 });
	assert.deepEqual(await store.beforeOf("run-1"), { at: clock.at, read: "tip", tip: sha("a"), requests: 1 });
	assert.ok(await redis.pttl(outcomeBeforeKey("run-1", prefix)) > 0);
	await store.setBefore("never-started", { read: "absent" });
	assert.equal(await store.beforeOf("never-started"), null);
	const look = { step: "look-0", subject: { v: 1, runId: "run-1" } };
	await store.addDue(look, clock.at + 10);
	await store.addDue(look, clock.at + 5);
	assert.deepEqual(await store.dueNow(), []);
	clock.at += 5;
	const [due] = await store.dueNow();
	assert.deepEqual([due.step, due.subject], [look.step, look.subject]);
	await store.postponeDue(due.member, clock.at + 5);
	assert.deepEqual(await store.dueNow(), []);
	clock.at += 5;
	assert.deepEqual((await store.dueNow()).map((d) => d.member), [due.member]);
	await store.postponeDue("never asked for", clock.at);
	assert.equal((await store.dueNow()).length, 1);
	await store.dropDue(due.member);
	assert.deepEqual(await store.dueNow(), []);
});

test("#1308 a whole run on a real Valkey: its start, its record, its looks and what a reader then finds", { skip }, async () => {
	const { store, clock } = await open({ at: T0 + 30 * MINUTE });
	const MERGE = sha("c");
	const world = outcomeWorld({ store: Object.assign(store, { due: new Map([["x", 0]]) }), facts: { tip: sha("a"), pr: { number: 9, state: "merged", head: sha("a"), branch: "pi/issue-5", openedAt: T0 + MINUTE, mergedAt: T0 + 5 * MINUTE, mergeCommit: MERGE }, files: ["src/a.mjs"], checks: { [sha("a")]: [["test", "success"]], [MERGE]: [["test", "success"]] }, commits: [{ sha: MERGE, parents: 1, message: "m", at: T0 + 5 * MINUTE }] } });
	await finishedRun(world, { tipBefore: null });
	const taken = [];
	for (let i = 0; i < 20; i += 1) {
		clock.at = world.clock.at;
		await world.follower.sweep();
		for (const one of world.queued.splice(0)) {
			taken.push(one.step);
			assert.match(outcomeStepJobId(one.subject.runId, one.step), /^outcome-/);
			await world.follower.step(one, { last: true });
		}
		world.clock.at += taken.length < 2 ? 15 * MINUTE : DAY;
	}
	assert.deepEqual(taken, ["look-0", "checks-0", "after-1d", "after-7d"]);
	const { records, coverage } = await store.readAll();
	assert.deepEqual([records.length, records[0].after, records[0].firstPass, coverage.partial], [1, "stable", true, false]);
	assert.equal(records[0].looks[0].at > instantOf(T0), true);
	world.clock.at += 60 * DAY;
	clock.at = world.clock.at;
	assert.deepEqual(await store.dueNow(), [], "no look is left behind");
});

test("#1308 a look that stalled and writes late, on a real Valkey: what later looks found stands, and only its requests are added", { skip }, async () => {
	const { store, clock } = await open({ at: T0 + 30 * MINUTE });
	const pr = { number: 9, state: "open", head: sha("a"), branch: "pi/issue-5", openedAt: T0 + 5 * MINUTE };
	const mergedPr = { ...pr, state: "merged", mergedAt: T0 + 60 * MINUTE, mergeCommit: sha("c") };
	const facts = { tip: sha("a"), pr, files: [], checks: { [sha("a")]: [["t", "success"]], [sha("c")]: [["t", "success"]] }, commits: [{ sha: sha("c"), parents: 1, message: "Add", at: T0 + 60 * MINUTE }] };
	const world = outcomeWorld({ store: Object.assign(store, { due: new Map([["x", 0]]) }), facts });
	await finishedRun(world, { tipBefore: sha("b") });
	// Another worker on the same Valkey takes the first look, reads the pull request open, and waits for the file list.
	const { forge } = scriptedForge("github", { ...facts });
	let release;
	const held = new Promise((resolve) => { release = resolve; });
	let reached;
	const waiting = new Promise((resolve) => { reached = resolve; });
	const slow = { ...forge, reads: async () => { const { request } = await forge.reads(); return { request: async (route, params) => { if (route.endsWith("/files")) { reached(); await held; } return request(route, params); } }; } };
	const other = makeOutcomeFollower({ store, forges: { github: slow }, enqueue: async () => {}, now: () => world.clock.at });
	clock.at = world.clock.at;
	const [first] = await store.dueNow();
	const late = other.step({ step: first.step, subject: first.subject }, { last: true });
	await waiting;
	const drain = async (times, by) => {
		for (let i = 0; i < times; i += 1) {
			clock.at = world.clock.at;
			await world.follower.sweep();
			for (const one of world.queued.splice(0)) await world.follower.step(one, { last: true });
			world.clock.at += by;
		}
	};
	await drain(3, 15 * MINUTE);
	assert.equal((await store.get("run-1")).record.delivery, "open");
	world.facts.pr = mergedPr;
	await drain(16, DAY);
	const { record: before } = await store.get("run-1");
	assert.deepEqual([before.delivery, before.after, before.firstPass, before.looks.length], ["merged", "stable", true, 5]);
	release();
	assert.equal((await late).step, "look-0");
	const { record: after } = await store.get("run-1");
	assert.deepEqual(after, { ...before, requests: after.requests });
	assert.ok(after.requests > before.requests, "what it asked for still counts");
	clock.at = world.clock.at;
	assert.deepEqual(await store.dueNow(), [], "and it asks for no look again");
});

test("#1327 a change's folders are kept beside its record for 30 days, and Not now for as long", { skip }, async () => {
	const { store, redis: client, prefix } = await open();
	await store.keepFolders("run-1", ["db/migrations", "<b>", "src"]);
	await store.keepFolders("run-2", []);
	await store.keepFolders("not a run id", ["db"]);
	assert.deepEqual([...(await store.foldersOf(["run-1", "run-2", "run-3", "not a run id"]))], [["run-1", ["db/migrations", "src"]], ["run-2", []]], "only what a grant can name");
	const id = "0123456789abcdef";
	assert.deepEqual([await store.sayLater(id), await store.sayLater("../x"), await store.sayLater(undefined)], [true, false, false]);
	assert.deepEqual([...(await store.laterOf([id, "fedcba9876543210", "../x"]))], [id]);
	const left = await Promise.all([outcomeFoldersKey("run-1", prefix), outcomeLaterKey(id, prefix)].map((key) => client.pttl(key)));
	assert.ok(left.every((ms) => ms > 30 * DAY - MINUTE && ms <= 30 * DAY), String(left));
	await store.unsayLater(id);
	assert.equal((await store.laterOf([id])).size, 0);
	assert.equal((await client.keys(`${prefix}:*`)).length, 2, "and nothing else was written");
});
