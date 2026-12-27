import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { parseTriggersDocument, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { dispatchersBlockVersion } from "../src/dispatcher-contract.mjs";
import { startDigestOf } from "../src/dispatcher-start.mjs";
import { dispatcherStartOf, startEndOf, startOfRun } from "../src/dispatcher-start-job.mjs";
import { workflowConfigDigest, workflowFileOf } from "../src/dispatcher-workflow-runtime.mjs";
import { makeWatchRuntime } from "../src/watch-runtime.mjs";
import { enqueueForgeJob, enqueueStartedInvestigation } from "../src/queue.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { runJob } from "../src/processor.mjs";

// Issue #1268: the parts of a learning automation's start that need no Valkey: the list a person writes, the job, its pickup and its record.
const folder = tempDir("pi-dispatcher-starts-contract-");
const ID = "release-watch";
const watch = (id, run = {}, on = {}) => ({ on: { type: "watch", id, source: "prod", fingerprint: ["service"], minCount: 1, window: "10m", cooldown: "1h", maxPerDay: 10, ...on }, run: { kind: "local", mode: "investigate", folder, flow: "triage", task: "Investigate", maxCostUsd: "0.40", ...run } });
const label = (name, run = {}, on = {}) => ({ name, on: { type: "label", any: [name], ...on }, run: { kind: "github", flow: "fix", maxCostUsd: "2.00", ...run } });
const TRIGGERS = [
	watch("deploys", { issue: { kind: "github", repo: "acme/web" } }), watch("no-issue"), watch("deep-look"), watch("dear", { maxCostUsd: "3.00" }), { on: watch("files-issue").on, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/web" } } },
	label("fix-it"), label("no-cap", { maxCostUsd: undefined }), label("lifted", { maxCostUsd: "none" }), label("many", { replicas: 2 }), label("on-gitlab", { kind: "gitlab" }), label("twin"), label("twin"),
	{ name: "nightly", on: { type: "cron", id: "nightly", pattern: "0 6 * * *" }, run: { kind: "local", folder, flow: "x", task: "x", maxCostUsd: "1.00" } },
];
const workflow = (changes = {}) => ({ step: { task: "Decide.", model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.10", maxTurns: 6, maxMinutes: 10 }, wake: { minMinutes: 5, maxMinutes: 60, events: ["deploys"] }, limits: { maxUsdPerWorkflow: "1.00" }, ...changes });
const file = (changes, { inputs = ["deploys"], triggers = TRIGGERS } = {}) => ({ version: TRIGGERS_FILE_VERSION, watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } }, triggers, dispatchers: { [ID]: { purpose: "Follow a deployment.", mode: "workflow", inputs: inputs.map((watchRule) => ({ watchRule })), workflow: workflow(changes) } } });
const load = (...args) => parseTriggersDocument(JSON.stringify(file(...args)), "triggers.json");

test("issue #1268: a list of starts loads by name, and every one that could never start, or never stop, refuses the file", () => {
	const doc = load({ starts: [{ watchRule: "deep-look" }, { automation: "fix-it", maxPerDay: 2 }], proposes: true });
	assert.deepEqual(doc.dispatchers[ID].workflow.starts, [{ kind: "investigation", name: "deep-look", maxPerDay: 4 }, { kind: "automation", name: "fix-it", maxPerDay: 2 }]);
	const refused = (starts, pattern, opts) => assert.throws(() => load({ starts }, opts), (error) => error.piDispatchConfig === true && pattern.test(error.message), JSON.stringify(starts));
	refused([], /must list 1 to 8/);
	refused(Array(9).fill({ automation: "fix-it" }), /must list 1 to 8/);
	refused(["fix-it"], /must be \{ "watchRule"/);
	refused([{ automation: "fix-it", watchRule: "deep-look" }], /must be \{ "watchRule"/);
	refused([{ automation: "fix-it", issue: 7 }], /must be \{ "watchRule"/);
	refused([{ automation: "fix-it", maxPerDay: 0 }], /maxPerDay must be 1 to 24/);
	refused([{ automation: "fix-it" }, { automation: "fix-it" }], /names "fix-it" twice/);
	refused([{ watchRule: "nope" }], /no watch rule in this file/);
	refused([{ watchRule: "files-issue" }], /starts no investigation/);
	refused([{ watchRule: "deploys" }], /one of its inputs/);
	refused([{ watchRule: "dear" }], /maxUsdPerWorkflow/);
	refused([{ automation: "nope" }], /no automation in this file has that name/);
	refused([{ automation: "twin" }], /2 automations have that name/);
	refused([{ automation: "nightly" }], /is no label automation/);
	refused([{ automation: "no-cap" }], /no dollar cap/);
	refused([{ automation: "lifted" }], /no dollar cap/);
	refused([{ automation: "many" }], /replicas/);
	refused([{ automation: "on-gitlab" }], /no watch rule among its inputs keeps one there/);
	assert.throws(() => load({ starts: [{ automation: "fix-it" }], wake: { minMinutes: 5, maxMinutes: 60 } }, { inputs: ["no-issue"] }), /no watch rule among its inputs keeps one there/);
	assert.throws(() => load({ proposes: "yes" }), /proposes/);
	for (const sameFields of [[], ["a", "b", "c", "d", "e"], ["service", "service"], ["samples"], ["count"]]) assert.throws(() => load({ wake: { ...workflow().wake, sameFields } }), /sameFields/, JSON.stringify(sameFields));
	assert.throws(() => load({ wake: { minMinutes: 5, maxMinutes: 60, sameFields: ["service"] } }), /sameFields/, "it needs events to match");
});

test("issue #1268: a workflow without the new fields is what it was, and one with them needs file version 26", () => {
	const plain = load({}).dispatchers[ID];
	const more = load({ starts: [{ automation: "fix-it" }], proposes: true }).dispatchers[ID];
	assert.deepEqual(Object.keys(plain.workflow).sort(), ["checkpoint", "limits", "step", "wake"]);
	assert.equal(workflowConfigDigest(plain), workflowConfigDigest(more), "a changed list refuses no workflow that waits");
	assert.notEqual(workflowConfigDigest(plain), workflowConfigDigest(load({ wake: { ...workflow().wake, sameFields: ["service"] } }).dispatchers[ID]));
	assert.deepEqual([workflowFileOf(plain).version, workflowFileOf(more).version], [1, 2]);
	for (const [changes, version] of [[{}, 17], [{ starts: [{ automation: "fix-it" }] }, 26], [{ proposes: true }, 26], [{ wake: { ...workflow().wake, sameFields: ["service"] } }, 26]]) assert.equal(dispatchersBlockVersion(file(changes).dispatchers), version);
});

test("issue #1268: what a person let start is held to the instruction, the model, the list and the automation, and to nothing else", () => {
	const starts = [{ automation: "fix-it" }];
	const digest = (changes = { starts }, opts) => { const doc = load(changes, opts); return startDigestOf(doc, doc.dispatchers[ID], "fix-it"); };
	const is = digest();
	assert.match(is, /^[a-f0-9]{64}$/);
	const step = workflow().step;
	for (const [what, changes, opts] of [
		["instruction", { starts, step: { ...step, task: "Fix all." } }],
		["model", { starts, step: { ...step, model: "openrouter/typesafe/jev-1.13:free" } }],
		["list", { starts: [...starts, { watchRule: "deep-look" }] }],
		["daily limit", { starts: [{ automation: "fix-it", maxPerDay: 9 }] }],
		["automation", { starts }, { triggers: TRIGGERS.map((t) => (t.name === "fix-it" ? { ...t, run: { ...t.run, flow: "other" } } : t)) }],
	]) {
		let next;
		try { next = digest(changes, opts); } catch (error) { if (what !== "model") throw error; continue; }
		assert.notEqual(next, is, what);
	}
	assert.equal(digest({ starts, limits: { maxUsdPerWorkflow: "2.00" } }), is, "a limit a person raises keeps it on");
	assert.equal(digest({ starts }, { triggers: [...TRIGGERS, label("another")] }), is, "and so does another automation");
	const doc = load({ starts });
	assert.equal(startDigestOf(doc, doc.dispatchers[ID], "gone"), null);
});

const START = { dispatcher: ID, workflow: "0".repeat(32), step: 1, id: "1".repeat(32) };
const FIELDS = { repo: "acme/web", target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "fix", provider: "openai", model: "gpt-x", maxTurns: 8, trigger: { event: "issues", action: "dispatcher", deliveryId: `dispatcher-${START.id}`, sender: {}, matched: { index: 0, type: "label" } }, startedBy: "dispatcher", dispatcherStart: START };
const queueOf = () => { const added = []; return { added, add: async (name, data, opts) => { added.push({ name, data, opts }); return { id: opts.jobId, data }; }, getJob: async () => undefined }; };

test("issue #1268: a started job is on an issue, in an automation's own flow, one run, and waits for a worker that knows it", async () => {
	const queue = queueOf();
	await enqueueForgeJob(queue, "github", FIELDS);
	const [{ data }] = queue.added;
	assert.deepEqual([data.startedBy, data.dispatcherStart, data.dataVersion], ["dispatcher", START, 29]);
	for (const bad of [
		{ dispatcherStart: undefined }, { startedBy: undefined }, { startedBy: "roadmap-drive" }, { dispatcherStart: { ...START, issue: 8 } }, { dispatcherStart: { ...START, id: "x" } }, { dispatcherStart: { ...START, dispatcher: "Bad Name" } },
		{ target: { type: "pull_request", number: 7 } }, { command: "npm test", flow: undefined }, { replicas: 2 },
	]) await assert.rejects(enqueueForgeJob(queueOf(), "github", { ...FIELDS, ...bad }), TypeError, JSON.stringify(bad));
	assert.equal(dispatcherStartOf({ ...START, step: 0 }), null);

	const other = queueOf();
	const { step: _step, ...ref } = START;
	assert.equal(await enqueueStartedInvestigation(other, { findingId: "a".repeat(64), ruleId: "deep-look", start: ref }), `watch-start-${START.id}`);
	assert.deepEqual(other.added[0].data, { kind: "watch", watch: { findingId: "a".repeat(64), ruleId: "deep-look", phase: "start", start: ref } });
	assert.equal(other.added[0].opts.attempts, 1);
	await assert.rejects(enqueueStartedInvestigation(other, { findingId: "a", ruleId: "deep-look", start: ref }));
	await assert.rejects(enqueueStartedInvestigation(other, { findingId: "a".repeat(64), ruleId: "deep-look", start: { ...ref, id: "../x" } }));
});

test("issue #1268: a started run is asked for again at its pickup, before any spend, and one that goes on is not", async () => {
	const job = { kind: "github", ...FIELDS };
	let ran = 0;
	const deps = (check) => ({
		redis: { incr: async () => 1, decr: async () => 0, incrby: async () => 1, decrby: async () => 0, eval: async () => [0, 0], expire: async () => {}, get: async () => null },
		caps: { day: 10, week: null, month: null }, softHoldPct: null, scopedLedgers: [], mintToken: async () => "tok", isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }), runContainer: async () => ((ran += 1), { code: 0, aborted: false }), collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {}, comment: async () => {}, log: () => {}, now: new Date("2030-01-15T12:00:00Z"), ...(check !== undefined && { checkDispatcherStart: check }),
	});
	assert.deepEqual([(await runJob(job, deps(async () => false))).reason, ran], ["dispatcher-start-off", 0]);
	assert.deepEqual([(await runJob(job, deps(async () => { throw new Error("x"); }))).reason, ran], ["dispatcher-start-off", 0], "a read that fails is a no");
	assert.deepEqual([(await runJob(job, deps())).reason, ran], ["dispatcher-start-off", 0], "unwired: none starts");
	assert.equal((await runJob(job, deps(async () => true))).outcome, "completed");
	const { startedBy: _by, dispatcherStart: _start, ...person } = job;
	assert.equal((await runJob(person, deps(async () => false))).outcome, "completed", "a person's label job is never asked");
	assert.equal(ran, 2);
	assert.equal((await runJob({ ...job, recoveryOf: "run-1" }, deps(async () => false))).reason === "dispatcher-start-off", false, "a run that goes on was started already");
});

test("issue #1268: a run's record says which learning automation started it, and what it came to settles the hold", () => {
	const at = { startedAt: "2030-01-15T12:00:00.000Z", endedAt: "2030-01-15T12:01:00.000Z", result: { outcome: "completed" } };
	const code = buildRecord({ job: { id: "gh-1", name: "github", data: { kind: "github", ...FIELDS } }, ...at });
	assert.deepEqual([code.startedBy, code.dispatcherStart], ["dispatcher", START]);
	const { step: _step, ...ref } = START;
	const look = buildRecord({ job: { id: `watch-start-${START.id}`, name: "watch", data: { kind: "watch", watch: { findingId: "a".repeat(64), ruleId: "deep-look", phase: "start", start: ref } } }, ...at });
	assert.deepEqual([look.startedBy, look.dispatcherStart], ["dispatcher", ref]);
	const plain = buildRecord({ job: { id: "watch-1", name: "watch", data: { kind: "watch", watch: { findingId: "a".repeat(64), ruleId: "deep-look", phase: "dispatch" } } }, ...at });
	assert.equal("startedBy" in plain || "dispatcherStart" in plain, false);
	assert.equal(startOfRun({ startedBy: "dispatcher", dispatcherStart: { ...START, id: "x" } }), null);

	assert.deepEqual(startEndOf({ outcome: "completed", exitCode: 0, tokens: { metered: true, cost: 0.1200001 } }), { ran: true, ok: true, costMicros: 120_001, reason: null });
	assert.deepEqual(startEndOf({ outcome: "failed", exitCode: 1, tokens: { metered: false, cost: 0 }, reason: "agent-failed" }), { ran: true, ok: false, costMicros: null, reason: "agent-failed" }, "nobody metered it: its whole cap stays spent");
	assert.deepEqual(startEndOf({ outcome: "policy", exitCode: null, tokens: null, reason: "budget" }), { ran: false, ok: false, costMicros: null, reason: "budget" });
	assert.equal(startEndOf({ outcome: "failed", exitCode: null, tokens: null, reason: "timeout" }).ran, true, "a run whose end is not known did run");
});

test("issue #1268: a started investigation reads the event and takes nothing of it", async () => {
	const findingId = "a".repeat(64);
	const path = join(folder, "watch-start.json");
	writeFileSync(path, JSON.stringify(file({ starts: [{ watchRule: "deep-look" }] })));
	const finding = { id: findingId, ruleId: "deploys", source: "prod", fingerprint: "f".repeat(64), severity: "error", count: 3, fields: {}, samples: ["private sample"], status: "investigating" };
	const calls = [];
	const store = new Proxy({ readFinding: async () => finding, readBoard: async () => ({ version: 1, blocks: [] }) }, { get: (has, key) => has[key] ?? (key === "then" ? undefined : async (...args) => { calls.push([key, ...args]); return { status: "ready", finding }; }) });
	const admitted = [];
	const make = (checkStart) => makeWatchRuntime({ store, triggersPath: path, enqueue: async (...args) => calls.push(["enqueue", ...args]), publishIssue: async () => calls.push(["issue"]), getSettings: () => ({}), dispatchers: { admitEvents: async (e) => admitted.push(e) }, checkStart });
	const { step: _step, ...start } = START;
	const ref = { kind: "watch", watch: { findingId, ruleId: "deep-look", phase: "start", start } };
	assert.equal((await make(async () => false).resolve(ref, "run-1")).result.reason, "dispatcher-start-off");
	assert.equal((await make(async () => { throw new Error("x"); }).resolve(ref, "run-1")).result.reason, "dispatcher-start-off");
	assert.equal((await make().resolve(ref, "run-1")).result.reason, "dispatcher-start-off", "unwired: none starts");
	const runtime = make(async () => true);
	const { data } = await runtime.resolve(ref, "run-1");
	assert.deepEqual([data.kind, data.github, data.maxCostUsd, data.task, data.watch.stage, data.watch.ruleId, data.issue, data.mode], ["local", false, "0.40", "Investigate", "investigate", "deep-look", undefined, undefined]);
	for (const tool of ["edit", "write", "bash"]) assert.ok(data.excludeTools.includes(tool), `read-only: ${tool}`);
	assert.equal(JSON.stringify(data).includes("private sample"), false);
	const outboxDir = join(tempDir("pi-watch-start-"), "outbox");
	mkdirSync(outboxDir);
	await runtime.collect({ job: data, prepared: { outboxDir }, completed: true, usage: { costUsd: 0.1 } });
	assert.deepEqual([calls, admitted], [[], []], "no finding taken or written, no decision, no issue, and no learning automation hears of it");
	assert.equal((await runtime.resolve({ kind: "watch", watch: { ...ref.watch, ruleId: "gone" } }, "run-1")).result.outcome, "policy");
});
