import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeProcessor } from "../src/index.mjs";
import { FOLDER_TASK_MOVED_REASON } from "../src/local-item.mjs";
import { InfraRetry, runJob } from "../src/processor.mjs";
import { enqueueFolderTaskJob } from "../src/queue.mjs";
import { concurrencyFor, makeInFlight, parseScopedLimits } from "../src/scoped-limits.mjs";
import { makeCheckRetainSandbox } from "../src/triggers-file.mjs";
import { withDeferRecords } from "./helpers/defer-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1358: where the run of a folder's task differs from a run in the folder itself, at each place of the worker that decides by it.

const JOB = { kind: "local", folder: "/srv/site", flow: "tidy", provider: "openai", model: "gpt-x", maxTurns: 8, folderTask: { item: "local:ops#1", n: 1 } };
const PREPARED = { workspace: "/jobs/j/workspace", folder: "/srv/site", jobDir: "/jobs/j", folderTask: { item: "local:ops#1", n: 1 } };

/** One attempt of the pickup with everything wired, and what it did. */
function pickup(over = {}) {
	const ops = [];
	const deps = {
		redis: { incr: async () => (ops.push("reserve"), 1), decr: async () => 0, incrby: async () => 1, decrby: async () => 0, eval: async () => [0, 0], expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null }, softHoldPct: null, scopedLedgers: [],
		mintToken: async () => (ops.push("mint"), "tok"), isDefaultBranchProtected: async () => true, checkItemClosed: async () => ({ ok: true }),
		prepareWorkspace: async () => (ops.push("prepare"), PREPARED), runContainer: async () => (ops.push("ran"), { code: 0, aborted: false }),
		collectChain: async () => (ops.push("chain"), { enqueued: 0, refused: 0 }), cleanup: async () => void ops.push("cleanup"), comment: async () => {}, log: () => {}, now: new Date("2026-12-14T12:00:00Z"),
		folderTasks: { stands: async () => (ops.push("stands"), true), collect: async ({ prepared, ...rest }) => void ops.push(["collect", rest.containerRan, rest.completed, prepared === PREPARED]) },
		...over,
	};
	return { ops, run: (job = JOB) => runJob(job, deps) };
}

test("a run whose task has no use for it ends at pickup, free; a task that cannot be read is tried again, and unwired none starts", async () => {
	const { ops, run } = pickup({ folderTasks: { stands: async () => false } });
	const result = await run();
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved, ops], ["policy", FOLDER_TASK_MOVED_REASON, false, []]);
	await assert.rejects(pickup({ folderTasks: { stands: async () => { throw new Error("valkey"); } } }).run(), (error) => error instanceof InfraRetry && /could not be read/.test(error.message));
	assert.equal((await pickup({ folderTasks: undefined }).run()).reason, FOLDER_TASK_MOVED_REASON);
	const { folderTask: _t, ...inPlace } = JOB;
	assert.equal((await pickup({ prepareWorkspace: async () => ({ workspace: "/srv/site", jobDir: "/jobs/j" }), folderTasks: { stands: async () => false } }).run(inPlace)).outcome, "completed", "a run in the folder itself is not asked");
});

test("what it changed is collected however it ended and before anything is removed, its outbox starts nothing, and the folder is the one the project is asked of", async () => {
	const asked = [];
	const done = pickup({ folderProject: (folder) => (asked.push(folder), "ops"), pickupProject: "ops" });
	assert.equal((await done.run()).outcome, "completed");
	assert.deepEqual(done.ops, ["stands", "prepare", "reserve", "ran", ["collect", true, true, true], "cleanup"], "and no forge token");
	assert.deepEqual(asked, ["/srv/site"]);
	const failed = pickup({ runContainer: async () => ({ code: 1, aborted: false }) });
	await failed.run().catch(() => {});
	assert.deepEqual(failed.ops.slice(-2), [["collect", true, false, true], "cleanup"]);
	const never = pickup({ runContainer: async () => { throw new InfraRetry("docker is down", { reason: "container-never-started" }); } });
	await assert.rejects(never.run());
	assert.deepEqual(never.ops.slice(-2), [["collect", false, false, true], "cleanup"]);
	const other = pickup({ folderProject: () => "web", pickupProject: "ops" });
	assert.equal((await other.run()).reason, "local-folder-project-changed");
	assert.deepEqual(other.ops.slice(-2), [["collect", false, false, true], "cleanup"], "a copy that was made is taken away too");
});

test("it waits for no job in the folder itself and keeps none out, while a limit written for the folder still holds", async () => {
	const inFlight = makeInFlight();
	const prepared = [];
	const processor = makeProcessor({
		cancelJob() {}, stopContainer() {}, redis: withDeferRecords({ async incr() { return 1; }, async decr() { return 0; }, async expire() {} }), inFlight, hostName: "owner", now: () => 2_000_000,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		recordRun: () => {}, timeoutMs: 100_000,
		deps: {
			localWorkspaceIdentity: () => assert.fail("its folder's slot is never asked for"),
			mintToken: async () => null, isDefaultBranchProtected: async () => true, folderTasks: { stands: async () => true, collect: async () => {} },
			prepareWorkspace: async (job, _token, options) => (prepared.push(options.localWorkspace), PREPARED), runContainer: async () => ({ code: 0, aborted: false }), cleanup: async () => {}, comment: async () => {}, log: () => {},
		},
	});
	assert.equal(inFlight.tryAcquire("/srv/site", 1), true, "a job works in the folder");
	const job = { id: "folder-task-ops-1-1", name: "local", data: JOB, attemptsMade: 0, moveToDelayed: async () => assert.fail("it is not put back in line") };
	assert.equal((await processor(job, "attempt", new AbortController().signal)).outcome, "completed");
	assert.deepEqual(prepared, [undefined]);
	assert.equal(concurrencyFor({ kind: "local", folder: "/srv/site" }, []), 1);
	assert.equal(concurrencyFor(JOB, []), Infinity);
	assert.equal(concurrencyFor(JOB, parseScopedLimits(JSON.stringify({ version: 1, limits: [{ scope: "/srv/site", concurrent: 2 }] }), "limits")), 2);
});

test("no copy of a person's folder is kept for a terminal, and its job is queued only as a whole one", async () => {
	const dir = tempDir("folder-task-wiring-");
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "triggers.json"), JSON.stringify({ triggers: [] }));
	const retains = makeCheckRetainSandbox({ triggersPath: join(dir, "triggers.json") });
	const { folderTask: _t, ...inPlace } = JOB;
	assert.deepEqual([retains(JOB), retains(inPlace)], [false, true]);
	const added = [];
	const queue = { add: async (...args) => void added.push(args) };
	await enqueueFolderTaskJob(queue, JOB, "folder-task-ops-1-1");
	assert.deepEqual([added[0][0], added[0][1].dataVersion, added[0][2].jobId, added[0][2].attempts], ["local", 25, "folder-task-ops-1-1", 2]);
	for (const bad of [[inPlace, "x"], [{ ...JOB, kind: "github" }, "x"], [JOB, undefined]]) await assert.rejects(enqueueFolderTaskJob(queue, ...bad), { code: "invalid" });
});
