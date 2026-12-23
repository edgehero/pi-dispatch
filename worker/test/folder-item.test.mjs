import assert from "node:assert/strict";
import { test } from "node:test";
import { folderTaskFacts } from "../src/folder-tasks.mjs";
import { makeFollowUpAsks } from "../src/follow-up-asks.mjs";
import { parseWorkItem } from "../src/pr-look.mjs";
import { buildRecord, targetFor } from "../src/run-history.mjs";
import { WORK_DONE_MS, laneOf } from "../src/work-lanes.mjs";
import { WORK_FORGE_ITEM_RE, WORK_ITEM_RE, makeWorkRecorder, makeWorkStore, parseWorkDueMember, workDueMember, workRunOf } from "../src/work-record.mjs";

// Issue #1358: a task pi-dispatch keeps itself goes through every reader of a task's reference. What asks a forge never meets one.

const ITEM = "local:ops#15";
const NOW = Date.UTC(2026, 11, 14, 8);
const DATA = { kind: "local", folder: "/srv/site", flow: "tidy", folderTask: { item: ITEM, n: 2 } };

test("every reader of a reference takes it, and every one that asks a forge does not", async () => {
	assert.ok(WORK_ITEM_RE.test(ITEM) && !WORK_FORGE_ITEM_RE.test(ITEM) && WORK_ITEM_RE.test("github:acme/web#12"));
	for (const not of ["local:ops", "local:ops#0", "local:acme/web#1", "local:ops!1", "ops-15"]) assert.ok(!WORK_ITEM_RE.test(not), not);
	assert.equal(parseWorkItem(ITEM), null, "a look");
	assert.equal(parseWorkDueMember(workDueMember(ITEM, "ops")), null, "a due set");
	const never = new Proxy({}, { get: (_, name) => () => assert.fail(`Valkey asked: ${String(name)}`) });
	assert.deepEqual(await makeWorkStore({ redis: never }).joinPullRequest("github:acme/web#1", ITEM), { error: "item-invalid" });
	assert.deepEqual(await makeWorkStore({ redis: never }).schedule(ITEM, "github", NOW, "ops"), { error: "item-invalid" });
	const asks = makeFollowUpAsks({ store: { update: () => assert.fail("a follow-up asked for") } });
	assert.equal((await asks.end({ item: ITEM, choice: "last", pullRequest: 1, head: "a".repeat(40) })).why, "item-invalid");
});

test("a run of a task is on that task, and a run in a folder on its folder, whatever the folder is called", () => {
	assert.equal(targetFor("local", DATA), ITEM);
	assert.equal(targetFor("local", { kind: "local", folder: "/srv/site" }), "local:site");
	assert.equal(targetFor("local", { kind: "local", folder: "/srv/ops#15" }), "local:ops#15/", "a folder of that name is no task");
	assert.equal(targetFor("local", { ...DATA, folderTask: { item: "x", n: 1 } }), "local:site");
	const record = buildRecord({ job: { id: "folder-task-ops-15-2", data: DATA, opts: {}, attemptsMade: 0, timestamp: NOW }, result: { outcome: "completed", reason: "stop", exitCode: 0, tokens: null, turns: 3 }, startedAt: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString() });
	assert.deepEqual([record.kind, record.target], ["local", ITEM]);
});

test("its run and its spend go on its own record, under its project, and nothing is looked at or sent back for it", async () => {
	const job = { id: "folder-task-ops-15-2", data: DATA };
	const record = { outcome: "completed", reason: "stop", flow: "tidy", exitCode: 0, endedAt: new Date(NOW).toISOString(), tokens: { cost: 0.25 } };
	const fact = workRunOf({ job, record, final: true, runId: job.id, project: "another" });
	assert.deepEqual([fact.item, fact.project, fact.pullRequest, fact.micros, fact.run.cause, fact.final], [ITEM, "ops", null, 250_000, "start", true]);
	const noted = [];
	const store = { noteRun: async (f) => { noted.push(f.item); return "ok"; }, itemOfRun: async (f) => f.item, schedule: () => assert.fail("no look"), read: () => assert.fail("no look"), update: () => assert.fail("no look") };
	await makeWorkRecorder({ store, onRun: () => assert.fail("nothing is sent back"), log: (event) => assert.fail(event) })({ job, record, final: true, runId: job.id });
	assert.deepEqual(noted, [ITEM]);
});

test("where it stands is worked out from its own facts once nothing asks, runs or waits", () => {
	const at = new Date(NOW - 60_000).toISOString();
	const run = { n: 1, state: "ended", at, by: "ops", on: "folder", endedAt: at, outcome: "completed" };
	const change = { state: "waiting", n: 1, host: "mini1", at, digest: "d".repeat(64), files: 1, added: 1, removed: 0, bytes: 1, was: 0, list: [], blocked: [] };
	const of = (over, live = {}) => laneOf({ folder: folderTaskFacts({ at, run, change: null, closed: null, ...over }) }, live, NOW);
	assert.deepEqual(of({ change }), { lane: "review", since: NOW - 60_000 }, "a change waits for a person");
	assert.equal(of({ change: { ...change, state: "applying" } }).lane, "review");
	assert.equal(of({}).lane, "you", "pi ended with nothing to apply");
	assert.equal(of({ run: { ...run, outcome: undefined, why: "no-host" } }).lane, "you");
	for (const state of ["asked", "queued"]) assert.equal(of({ run: { ...run, state } }).lane, "line", state);
	assert.equal(of({ change, closed: { how: "applied", at } }).lane, "done");
	assert.equal(of({ closed: { how: "dropped", at: new Date(NOW - WORK_DONE_MS - 1).toISOString() } }), null, "and a day later nowhere");
	// What the fleet says of it now comes first, as for any task.
	assert.equal(of({ change }, { running: true, runningSince: NOW }).lane, "work");
	assert.equal(of({ change }, { queued: true, queuedSince: NOW }).lane, "line");
	assert.equal(of({}, { asks: true, askedSince: NOW }).lane, "you");
});
