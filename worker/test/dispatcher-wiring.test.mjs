import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enqueueDispatcherDecisionJob, dispatcherDecisionJobId } from "../src/queue.mjs";
import { isDispatcherDecision } from "../src/dispatcher-runtime.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { REASONS } from "../src/reason-catalog.mjs";
import { DISPATCHER_REASONS } from "../src/dispatcher-runtime.mjs";
import { WORKFLOW_REASONS } from "../src/dispatcher-workflow-runtime.mjs";

// Issue #1097: how a dispatcher decision is queued, picked up, recorded and wired at start.
const ref = { dispatcherId: "infra-dispatch", eventId: "a".repeat(64) };
const at = { startedAt: "2030-01-15T10:00:00.000Z", endedAt: "2030-01-15T10:00:02.000Z" };

test("issue #1097: a decision is a reference only, queued once per event under the event's own id, with one attempt", async () => {
	const added = [];
	const queue = { add: async (...args) => added.push(args) };
	assert.equal(await enqueueDispatcherDecisionJob(queue, ref), dispatcherDecisionJobId(ref.eventId));
	assert.deepEqual(added[0][1], { kind: "dispatcher-decision", dispatcherDecision: ref });
	assert.equal(added[0][2].jobId, `dispatcher-decision-${ref.eventId}`);
	assert.equal(added[0][2].attempts, 1);
	for (const bad of [{ ...ref, dispatcherId: "Bad" }, { ...ref, eventId: "short" }, { dispatcherId: "x" }]) await assert.rejects(enqueueDispatcherDecisionJob(queue, bad), JSON.stringify(bad));
	assert.equal(added.length, 1);
	assert.ok(isDispatcherDecision({ kind: "dispatcher-decision" }) && isDispatcherDecision({ kind: "local", dispatcherDecision: ref }) && !isDispatcherDecision({ kind: "local" }));
});

test("issue #1097: a decision's record names its dispatcher alone, out of workload rates, its pickup refusals included", () => {
	const ran = buildRecord({ job: { id: dispatcherDecisionJobId(ref.eventId), data: { kind: "local", purpose: "dispatcher-decision", provider: "anthropic", model: "claude-haiku-4-5", dispatcherDecision: ref } }, result: { outcome: "completed", exitCode: 0 }, ...at });
	assert.equal(ran.purpose, "dispatcher-decision");
	assert.deepEqual(ran.dispatcherDecision, { dispatcherId: "infra-dispatch" }, "the event is the journal's, never the record's");
	const refused = buildRecord({ job: { id: dispatcherDecisionJobId(ref.eventId), data: { kind: "dispatcher-decision", dispatcherDecision: ref } }, result: { outcome: "policy", reason: "dispatcher-day-limit" }, ...at });
	assert.equal(refused.kind, null, "a reference is no forge or local kind");
	assert.equal(refused.purpose, "dispatcher-decision");
	assert.equal(refused.reason, "dispatcher-day-limit");
	assert.ok(!JSON.stringify({ ...refused, jobId: null }).includes(ref.eventId), "the event's hash rides only in the job id");
	for (const reason of DISPATCHER_REASONS) assert.ok(REASONS[reason], `${reason} is in the catalog`);
	// Issue #789: and every reason a workflow step records.
	for (const reason of WORKFLOW_REASONS) assert.ok(REASONS[reason], `${reason} is in the catalog`);
});

test("issue #1097: pickup resolves a decision before any slot, gives a hold back after a refusal, and start wires the engine into the watch runtime", () => {
	const index = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	assert.match(index, /if \(isDispatcherDecision\(job\.data\)\) \{\n\t+if \(!deps\.dispatcherRuntime\) return \{ outcome: "policy", reason: "dispatcher-unavailable", budgetReserved: false \};/);
	const pickup = index.indexOf("if (isDispatcherDecision(job.data))");
	assert.ok(pickup > 0 && pickup < index.indexOf("const sandboxBoundary = await deps.checkSandboxWorkspace"), "resolved before the boundaries, the slot and the pickup");
	assert.equal([...index.matchAll(/if \(job\.data\?\.dispatcherDecision && result\?\.outcome !== "completed"\) await deps\.dispatcherRuntime\?\.refused\(job\.data, result\)\.catch\(\(\) => \{\}\);/g)].length, 2, "both pickup paths, with and without the host budget");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	// Issue #789: and to the workflow dispatchers, after the shadow ones.
	assert.match(start, /makeWatchRuntime\(\{[^\n]*dispatchers: \{ admitEvents: async \(args\) => \{ await dispatcherRuntime\.admitEvents\(args\); await workflowRuntime\.admitEvents\(args\); \} \} \}\);/);
	assert.match(start, /enqueue: \(fields\) => enqueueDispatcherDecisionJob\(runtimeQueue, fields\)/, "the shared queue: an empty workspace runs on any host");
	assert.match(start, /\n\t\t\tdispatcherRuntime,\n/, "handed to the pickup");
	assert.match(start, /void dispatcherRuntime\.reconcile\(/, "settled at boot");
});

test("issue #1097: a local job that names no folder skips the folder gate, and a decision model on another provider gets its key", async () => {
	const index = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8");
	assert.match(index, /if \(job\.data\?\.kind === "local" && typeof job\.data\.folder === "string" && folderTaskOfJob\(job\.data\) === null && deps\?\.localWorkspaceIdentity\) \{/, "a grouping, a pool check or a decision names no folder: reading the identity of none threw");
	const { credentialRoutes } = await import("../src/provider-key.mjs");
	const job = { provider: "anthropic", model: "claude-haiku-4-5", dispatcherDecision: ref, dispatcherDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" } };
	assert.deepEqual(credentialRoutes(job).roles, [{ provider: "openrouter", model: "typesafe/jev-1.13" }], "the pickup's credential gate asks the decision model's provider");
	assert.deepEqual(credentialRoutes({ ...job, dispatcherDecisionModel: { provider: "anthropic", id: "x" } }).roles, [], "the job's own provider is asked once");
	const container = readFileSync(new URL("../src/run-container.mjs", import.meta.url), "utf8");
	assert.match(container, /secondaryProvider: roleModelOf\(job\)\?\.provider \?\? null,/, "the container gets that provider's key");
	const { roleModelOf } = await import("../src/job-providers.mjs");
	assert.equal(roleModelOf(job), job.dispatcherDecisionModel);
	assert.equal(roleModelOf({ ...job, dispatcherDecision: undefined }), null, "only a decision's job");
});

test("#1226's read: a decision's and a workflow step's collect give a hold back only when no container can have run, and a resident's unreadable binding is taken as bound at the image check", () => {
	const processor = readFileSync(new URL("../src/processor.mjs", import.meta.url), "utf8");
	assert.match(processor, /containerAsked = true;\n\t\tconst \{ canaryLoad: canaryLoadOfRun/, "set before the container is asked for");
	assert.match(processor, /provedNotStarted = isNeverStartedRetry\(e\) \|\| \(e\?\.piDispatchConfig === true && !containerRan\);/);
	assert.equal((processor.match(/containerRan: containerRan \|\| \(containerAsked && !provedNotStarted\)/g) ?? []).length, 4, "all four collects, a council's (issue #1240) and a folder task's (issue #1358) with them");
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	// Issue #1397: the bound providers ride along (a Google AI Ultra plan asks its own capability); an unreadable binding
	// still reads as bound, naming every subscription provider of the entry's models.
	assert.match(start, /const bound = await residentBoundProviders\(entry\)\.catch\(\(\) => null\);\n\t\tif \(bound\?\.length === 0\) return \{ image: entry\.image, resident: entry \};/);
	assert.match(start, /const providers = bound \?\? \[\.\.\.new Set\(\(entry\?\.models \?\? \[\]\)\.map\(\(ref\) => splitModelEntry\(ref\)\?\.provider\)\.filter\(\(p\) => SUBSCRIPTION_ROUTE_PROVIDERS\.includes\(p\)\)\)\];\n\t\treturn \{ image: entry\.image, resident: \{ \.\.\.entry, subscribed: true, subscriptionProviders: providers \} \};/);
});
