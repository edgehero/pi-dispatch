import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { runJob } from "../src/processor.mjs";
import { buildContainerEnv } from "../src/env-allowlist.mjs";
import { localRunData } from "../src/local-job.mjs";
import { cronForgeRunData } from "../src/schedules.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { enqueueForgeJob } from "../src/queue.mjs";
import { jobDataVersionFor } from "../src/job-data-version.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1328: a trigger's own word that its jobs may propose a view of their project: carried to the job, offered to a job of a
// project alone, and read back once the run completed.

const JOB = { kind: "github", repo: "acme/web", provider: "openai", model: "gpt-x", maxTurns: 8, proposeViews: true, target: { type: "issue", number: 2 }, trigger: { deliveryId: "d1", matched: { index: 0, type: "label" } } };
function bench(over = {}) {
	const ran = [];
	const asked = [];
	const dir = tempDir("pv-job-");
	const deps = {
		redis: { incr: async () => 1, decr: async () => 0, incrby: async () => 1, decrby: async () => 0, eval: async () => [0, 0], expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null }, softHoldPct: null, scopedLedgers: [], mintToken: async () => "tok", isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: dir }),
		runContainer: async (given) => { ran.push(given); return { code: over.code ?? 0, aborted: false }; },
		collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {}, comment: async () => {}, log: () => {}, now: new Date("2026-12-20T10:00:00Z"), pickupProject: "web",
		collectView: async (args) => { asked.push(args); return { project: args.project, outcome: "proposed", reason: null, view: "lanes" }; },
		...over,
	};
	return { deps, ran, asked, dir };
}

test("an armed job of a project is given a place for its view, and what it left is read once it completed", async () => {
	const b = bench();
	const r = await runJob(JOB, b.deps);
	assert.equal(r.outcome, "completed");
	assert.equal(b.ran[0].job.viewsOf, "web");
	assert.equal(b.ran[0].prepared.outboxDir, join(b.dir, "outbox"), "a forge job has no outbox otherwise");
	assert.ok(statSync(join(b.dir, "outbox")).isDirectory());
	assert.deepEqual([b.asked.length, b.asked[0].project, b.asked[0].prepared.outboxDir], [1, "web", join(b.dir, "outbox")]);
	assert.deepEqual(r.viewProposal, { project: "web", outcome: "proposed", reason: null, view: "lanes" });
	const stopped = bench({ code: 2 });
	await runJob(JOB, stopped.deps);
	assert.deepEqual([stopped.ran.length, stopped.asked.length], [1, 0], "a run that did not complete proposes nothing");
});

test("a job that is not armed, of no project, or that decides something else is offered nothing", async () => {
	for (const [job, over] of [[{ ...JOB, proposeViews: undefined }, {}], [{ ...JOB, proposeViews: "true" }, {}], [JOB, { pickupProject: null }]]) {
		const b = bench(over);
		const r = await runJob(job, b.deps);
		assert.equal(b.ran[0].job.viewsOf, undefined);
		assert.equal(existsSync(join(b.dir, "outbox")), false);
		assert.deepEqual([b.asked, r.viewProposal], [[], undefined]);
	}
});

test("the runner is told by one variable, and nothing else arms it", () => {
	const args = { provider: "anthropic", model: "m", maxTurns: 5, jobId: "j", hostEnv: { ANTHROPIC_API_KEY: "k" } };
	for (const proposeViews of [undefined, null, false, true, "yes"]) assert.equal(buildContainerEnv({ ...args, proposeViews }).PI_PROPOSE_VIEWS, undefined, String(proposeViews));
	assert.equal(buildContainerEnv({ ...args, proposeViews: "1" }).PI_PROPOSE_VIEWS, "1");
	assert.equal(buildContainerEnv({ ...args, proposeViews: "only" }).PI_PROPOSE_VIEWS, "only");
});

test("a schedule's and a forge trigger's opt-in reach the job, which an older worker leaves for a newer one", async () => {
	assert.equal(localRunData({ folder: "/x", proposeViews: true }).proposeViews, true);
	assert.equal(Object.hasOwn(localRunData({ folder: "/x", proposeViews: false }), "proposeViews"), false);
	assert.equal(cronForgeRunData({ kind: "github", repository: "acme/web", proposeViews: true }).proposeViews, true);
	const added = [];
	const queue = { add: async (_name, data) => { added.push(data); return { id: "x" }; } };
	const base = { repo: "acme/web", flow: "fix", target: { type: "issue", number: 2, title: "t", body: "b" }, trigger: { deliveryId: "d", matched: { index: 0, type: "label" } } };
	await enqueueForgeJob(queue, "github", { ...base, proposeViews: true });
	await enqueueForgeJob(queue, "github", { ...base, proposeViews: "true" });
	assert.deepEqual(added.map((d) => d.proposeViews), [true, undefined]);
	assert.equal(jobDataVersionFor(added[0]), 28);
	assert.ok(jobDataVersionFor(added[1]) < 28);
});

test("run.proposeViews is taken on every type, as true or false, in a file that says it is of this release", () => {
	const parse = (entry, version = 24) => parseTriggers(JSON.stringify({ version, triggers: [entry] }), "/triggers.json")[0];
	const entries = [
		{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix" } },
		{ on: { type: "comment", phrase: "@pi" }, run: { kind: "gitlab", flow: "fix" } },
		{ on: { type: "issue", action: ["closed"] }, run: { kind: "forgejo", flow: "fix" } },
		{ on: { type: "pull_request", action: ["created"] }, run: { kind: "azure", flow: "review" } },
		{ on: { type: "cron", id: "nightly", pattern: "0 4 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "fix", task: "Look" } },
		{ on: { type: "cron", id: "forge", pattern: "0 4 * * *" }, run: { kind: "github", repository: "acme/web", flow: "fix", task: "Look" } },
	];
	for (const entry of entries) {
		const run = (proposeViews) => ({ ...entry, run: { ...entry.run, ...(proposeViews !== undefined && { proposeViews }) } });
		assert.equal(parse(run(true)).run.proposeViews, true, entry.on.id ?? entry.on.type);
		assert.equal(parse(run(false)).run.proposeViews, false);
		assert.equal("proposeViews" in parse(run(undefined)).run, false);
		for (const bad of ["true", 1, null]) assert.throws(() => parse(run(bad)), /run\.proposeViews must be true or false/);
		assert.throws(() => parse(run(true), 23), /version 24/, "an older service leaves the file for a newer one");
	}
});
