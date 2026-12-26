import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { localRunData } from "../src/local-job.mjs";
import { runJob } from "../src/processor.mjs";
import { makeCheckRoadmapFlag } from "../src/triggers-file.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1254: how a cron trigger becomes a roadmap job, and how the processor holds it to the live file.

const TRIGGER = { id: "roadmap-web", pattern: "0 6 * * *" };
const cron = (run) => ({ on: { type: "cron", ...TRIGGER }, run: { kind: "local", folder: "/srv/roadmap", flow: "roadmap-keeper", task: "keep", ...run } });
const parse = (entries) => parseTriggers(JSON.stringify({ triggers: entries }), "/t.json");

test("run.roadmap on a folder schedule: one project id, never beside a command or the portfolio flag, never on a forge event (#1254)", () => {
	assert.deepEqual(parse([cron({ roadmap: { project: "web" } })])[0].run.roadmap, { project: "web" });
	assert.equal(parse([cron({})])[0].run.roadmap, undefined, "absent stays absent");
	assert.throws(() => parse([cron({ roadmap: { project: "Web" } })]), /run\.roadmap\.project must be a project id/);
	assert.throws(() => parse([cron({ roadmap: { project: "web", extra: 1 } })]), /run\.roadmap must be/);
	assert.throws(() => parse([cron({ roadmap: "web" })]), /run\.roadmap must be/);
	assert.throws(() => parse([cron({ roadmap: { project: "web" }, portfolio: true })]), /beside run\.portfolio/);
	assert.throws(() => parse([{ on: { type: "label", label: "go" }, run: { kind: "github", flow: "x", roadmap: { project: "web" } } }]), /roadmap/);
	assert.deepEqual(localRunData({ ...cron({ roadmap: { project: "web" } }).run }).roadmap, { project: "web" }, "the job's data carries it");
});

test("makeCheckRoadmapFlag answers the project the live file still names for this job, and null for every doubt (#1254)", () => {
	const dir = tempDir("pi-roadmap-flag-");
	const path = join(dir, "triggers.json");
	const check = makeCheckRoadmapFlag({ triggersPath: path });
	const job = { folder: "/srv/roadmap", flow: "roadmap-keeper", task: "keep", trigger: TRIGGER };
	writeFileSync(path, JSON.stringify({ triggers: [cron({ roadmap: { project: "web" } })] }));
	assert.equal(check(job), "web");
	writeFileSync(path, JSON.stringify({ triggers: [cron({ roadmap: { project: "api" } })] }));
	assert.equal(check(job), "api", "the file's project, which the processor compares with the job's");
	writeFileSync(path, JSON.stringify({ triggers: [cron({})] }));
	assert.equal(check(job), null, "the flag removed after the job was queued");
	writeFileSync(path, JSON.stringify({ triggers: [cron({ roadmap: { project: "web" }, task: "other" })] }));
	assert.equal(check(job), null, "the entry no longer runs this job");
	writeFileSync(path, "{ not json");
	assert.equal(check(job), null);
	assert.equal(makeCheckRoadmapFlag({ triggersPath: null })(job), null);
	assert.equal(check({}), null, "a job with no trigger id");
});

function deps(overrides = {}) {
	const calls = [];
	const base = {
		redis: { incr: async () => 1, decr: async () => 0, incrby: async () => 1, decrby: async () => 0, eval: async () => [0, 0], expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		scopedLedgers: [],
		mintToken: async () => "tok",
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async (job, token, opts) => (calls.push(["prepare", opts?.roadmap ?? null]), { workspaceDir: "/w", jobDir: "/j", outboxDir: "/j/outbox", ...(opts?.roadmap ? { roadmap: opts.roadmap } : {}) }),
		runContainer: async () => ({ code: 0, aborted: false }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		collectRoadmap: async ({ project }) => (calls.push(["collect", project]), { project, outcome: "applied", reason: null, applied: 1 }),
		cleanup: async () => {},
		comment: async () => {},
		log: () => {},
		checkRoadmapFlag: () => "web",
		now: new Date("2026-12-06T06:00:00Z"),
	};
	return { deps: { ...base, ...overrides }, calls };
}
const job = { kind: "local", folder: "/srv/roadmap", flow: "roadmap-keeper", task: "keep", provider: "openai", model: "gpt-x", maxTurns: 8, roadmap: { project: "web" }, trigger: TRIGGER };

test("the processor makes a roadmap job only of its own schedule's job the live file still names, and collects only what prepare agreed to (#1254)", async () => {
	const ok = deps();
	const r = await runJob(job, ok.deps);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(ok.calls, [["prepare", "web"], ["collect", "web"]]);
	assert.deepEqual(r.roadmapUpdate, { project: "web", outcome: "applied", reason: null, applied: 1 });
	for (const [why, over, data] of [
		["the live file names another project", { checkRoadmapFlag: () => "api" }, {}],
		["the live file no longer flags it", { checkRoadmapFlag: () => null }, {}],
		["the check throws", { checkRoadmapFlag: () => { throw new Error("x"); } }, {}],
		["a chained child", {}, { parentJobId: "p", chainDepth: 1 }],
		["a manual run", {}, { trigger: undefined }],
	]) {
		const d = deps(over);
		const got = await runJob({ ...job, ...data }, d.deps);
		assert.deepEqual(d.calls, [["prepare", null]], why);
		assert.equal("roadmapUpdate" in got, false, why);
	}
	// Prepare did not write the snapshot (no builder wired): nothing is collected.
	const unagreed = deps({ prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", outboxDir: "/j/outbox" }) });
	const got = await runJob(job, unagreed.deps);
	assert.deepEqual(unagreed.calls, []);
	assert.equal("roadmapUpdate" in got, false);
});

test("what an update may not change alone goes to the project's council once the update is kept, and nothing else of a run does (#1242)", async () => {
	const asked = [];
	const councilRuntime = { afterRoadmap: async (about) => { asked.push(about); return 1; } };
	const update = (over) => async ({ project }) => ({ project, outcome: "applied", reason: null, applied: 1, requests: 2, ...over });
	const r = await runJob(job, deps({ councilRuntime, collectRoadmap: update({}) }).deps);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(asked.map((a) => [a.project, a.job.trigger]), [["web", TRIGGER]], "with the roadmap's own run as the one that asked");
	for (const [why, over] of [["nothing waits", { requests: 0 }], ["it was refused", { outcome: "refused", reason: "plan-stale" }], ["a person applies the whole of it", { outcome: "proposed" }]]) {
		await runJob(job, deps({ councilRuntime, collectRoadmap: update(over) }).deps);
		assert.equal(asked.length, 1, why);
	}
	// A worker with no council runtime, and one of a release whose runtime knows no roadmap, end the run as before.
	for (const runtime of [undefined, {}]) assert.equal((await runJob(job, deps({ councilRuntime: runtime, collectRoadmap: update({}) }).deps)).outcome, "completed");
});

test("BY SHAPE: the roadmap's GitHub reads are each bounded, as the other forges' are (#1254)", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
  const at = src.indexOf("const forgeRoadmapRequest = async (kind, repo, { repos = undefined } = {}) => {");
  assert.ok(at > 0, "the roadmap's request builder is found");
  const body = src.slice(at, src.indexOf("\n\t};", at));
  assert.match(body, /if \(kind === "github"\) \{[\s\S]*signal: AbortSignal\.timeout\(ROADMAP_READ_MS\)/);
  for (const make of ["makeForgejoRequest", "makeGitLabRoadmapRequest", "makeAzureRequest"]) assert.match(body, new RegExp(`${make}\\(\\{[^}]*timeoutMs: ROADMAP_READ_MS`), make);
});
