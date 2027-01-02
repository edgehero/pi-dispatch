import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { approvalConfigDigest, approvalRequestId, makeCheckApprovalPolicy } from "../src/approval-policy.mjs";
import { approvalPolicyOf, decideApprovalPickup, makeApprovalRuntime } from "../src/approval-runtime.mjs";
import { APPROVAL_DUE_KEY, approvalDueKey, approvalTargetKey, makeApprovalStore } from "../src/approval-state.mjs";
import { makeCheckMergePolicy, mergePolicyDigest } from "../src/merge-policy.mjs";
import { makeCheckModelSelectionPolicy } from "../src/model-selection-policy.mjs";
import { isTriggersJob, makeParkedApprovalJudge, makePickupFileGates, PICKUP_FILE_GATES, PICKUP_FILE_REFUSALS } from "../src/pickup-file-gates.mjs";
import { makeQuestionStore } from "../src/question-record.mjs";
import { continuationFields, decideQuestionPickup, makeCheckQuestionPolicy, makeQuestionRuntime, questionConfigDigest, questionContinuationJobId } from "../src/question-runtime.mjs";
import { queuedByOf } from "../src/trigger-identity.mjs";
import { makeCheckAutomationGone, makeCheckOnceSpent, makeCheckPrivateEndpoints, makeCheckWaitSkew, makeFindLocks } from "../src/triggers-file.mjs";
import { isFreshAskRun, parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issues #1140 and #1141: the pickup checks that read the triggers file, as the trigger edit preview asks them
 * (`makePickupFileGates`), against the real pickup: the model selection and `runJob` of `makeProcessor`, wired with the
 * same check factories over the same proposed file, and the real question and approval runtimes and stores on the suite's
 * Valkey. For each kind of queued job and each edit, `judge` answers what the worker records: the reason it refuses with,
 * a job it settles at a gate, or a job it runs. Then the order: a job two adjacent gates refuse is recorded by the
 * earlier gate's reason; and the list holds every check of the worker's that reads the file.
 */

let makeProcessor;
let importError;
try {
	({ makeProcessor } = await import("../src/index.mjs"));
} catch (error) {
	importError = error;
}
if (!makeProcessor && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`pickup gate tests are REQUIRED here but the worker could not import.\n${importError}`);
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("pickup gate tests REQUIRE VALKEY_TEST_URL");
const skip = !makeProcessor ? `worker dependencies unavailable (node ${process.version}); CI runs these` : url ? false : "VALKEY_TEST_URL not set; the question record needs real Valkey";

const AT = Date.parse("2026-11-29T12:00:00Z");
const PREFIX = `run:question-gates-${randomBytes(6).toString("hex")}:`;
const POOL = ["openai/gpt-a", "google/gemini-b"];
const RANDOM = { strategy: "random", candidates: POOL };
const GENERATION = "12345678-1234-4234-8234-123456789abc";

// The approval store has no key prefix of its own: the keys each test made, by name, removed after the file, and the ids
// of the requests with a deadline taken out of the shared deadline indexes.
const APPROVAL_KEYS = new Set();
const DUE_IDS = new Set();
let redis;
async function client() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		redis = makeRedisClient(url);
		redis.on("error", () => {});
	}
	return redis;
}
test.after(async () => {
	if (!redis) return;
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	if (APPROVAL_KEYS.size) await redis.del(...APPROVAL_KEYS);
	if (DUE_IDS.size) for (const key of [APPROVAL_DUE_KEY, approvalDueKey("host-1")]) await redis.zrem(key, ...DUE_IDS);
	await redis.quit();
});

/**
 * The deployment's triggers as the file holds them before any edit: 0 asks in fresh mode, 1 is GitHub's comment rule, 2 is
 * GitLab's comment rule with a random pool, 3 a schedule with a pool, 4 a pooled trigger that asks in fresh mode; 5 a
 * gated Forgejo label rule and 9 its gated comment rule (a reply's own policy is checked too), 6 a rule that may merge,
 * 7 a one-shot, 8 a rule with a private endpoint, and 10 to 12 the pairs: a gated one-shot, a one-shot that may merge,
 * and a rule that may merge with a private endpoint.
 */
const GATES = ["deploy:staging"];
const LIVE = () => [
	{ on: { type: "pull_request", action: ["opened", "synchronize"] }, run: { kind: "github", flow: "review", awaitInput: true } },
	{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
	{ on: { type: "comment", phrase: "@pi" }, run: { kind: "gitlab", flow: "fix", awaitInput: true, models: [...POOL], modelSelection: structuredClone(RANDOM) } },
	{ on: { type: "cron", id: "nightly", pattern: "0 0 * * *" }, run: { kind: "local", folder: "/p", flow: "tidy", task: "tidy up", models: [...POOL], modelSelection: structuredClone(RANDOM) } },
	{ on: { type: "pull_request", action: ["reopened"] }, run: { kind: "github", flow: "plan", awaitInput: true, models: [...POOL], modelSelection: structuredClone(RANDOM) } },
	{ on: { type: "label", any: ["pi:gate"] }, run: { kind: "forgejo", flow: "deploy", resume: true, gates: [...GATES], maxCostUsd: 1 } },
	{ on: { type: "label", any: ["pi:merge"] }, run: { kind: "github", flow: "land", mayMerge: true } },
	{ on: { type: "issue", action: ["closed"], number: 42, once: true }, run: { kind: "github", flow: "follow-up" } },
	{ on: { type: "label", any: ["pi:hil"] }, run: { kind: "github", flow: "bench", privateEndpoints: ["dev-board"] } },
	{ on: { type: "comment", phrase: "@pi" }, run: { kind: "forgejo", flow: "deploy", resume: true, gates: [...GATES], maxCostUsd: 1 } },
	{ on: { type: "issue", action: ["closed"], number: 43, once: true }, run: { kind: "forgejo", flow: "deploy", resume: true, gates: [...GATES], maxCostUsd: 1 } },
	{ on: { type: "issue", action: ["closed"], number: 44, once: true }, run: { kind: "github", flow: "land", mayMerge: true } },
	{ on: { type: "label", any: ["pi:hil-merge"] }, run: { kind: "github", flow: "land", mayMerge: true, privateEndpoints: ["dev-board"] } },
	// Issue #1394: a rule that names a lock, so every job of this matrix is judged in a deployment that names one: the real
	// pickup reads the locks of each (`findLocks` below), and none may be refused or held for a lock it never named.
	{ on: { type: "label", any: ["pi:deploy-check"] }, run: { kind: "github", flow: "deploy", locks: ["test-stack"] } },
];
/** The loader's entry `index` of the live file, which a merge permission's digest is taken over. */
const loaded = (index) => parseTriggers(fileText(LIVE()), "/t")[index];

/**
 * The edits, each to one entry (`run`, `entry`): the card's fields (flow, a narrowing cap, a model, a server, the pool),
 * and what only the file can say (a one-shot spent by another job or by this one, a private endpoint withdrawn, a trigger
 * that stops asking).
 */
const EDITS = {
	none: () => {},
	flow: (run) => { run.flow = "triage"; },
	maxCostUsd: (run) => { run.maxCostUsd = 2; },
	model: (run) => { run.provider = "openai"; run.model = "gpt-b"; },
	mcp: (run) => { run.mcp = ["docs"]; },
	disarm: (_run, entry) => { entry.on.disarmed = { at: "2026-11-29T12:00:00.000Z", jobId: "gh-someone-else" }; },
	disarmOwn: (_run, entry, { jobId }) => { entry.on.disarmed = { at: "2026-11-29T12:00:00.000Z", jobId }; },
	withdraw: (run) => { delete run.privateEndpoints; },
	// A candidate taken off a pool, or a pool given to a trigger that had none.
	pool: (run) => {
		if (run.modelSelection) run.modelSelection = { strategy: "random", candidates: [POOL[0]] };
		else Object.assign(run, { models: [...POOL], modelSelection: structuredClone(RANDOM) });
	},
	// A `models` list, judged where the deployment's own list is set.
	models: (run) => { run.models = [...POOL]; },
	// A trigger that stops asking, which the question check reads and the pool and skew checks do not.
	unasked: (run) => { delete run.awaitInput; },
	// Issue #1542: the entry deleted, and one of another kind on its row: one of the same kind there would read as an edit.
	deleted: (_run, entry) => { entry.on = { type: "cron", id: "other", pattern: "0 4 * * *" }; entry.run = { kind: "local", folder: "/p", flow: "other", task: "other" }; delete entry.name; },
};
/** The job as today's receivers queue it: with the entry that queued it, on a forge job (issue #1542). */
const queuedByNow = (job) => job.data.trigger?.matched === undefined ? job : { ...job, data: { ...job.data, queuedBy: queuedByOf(loaded(job.data.trigger.matched.index)) } };

function fileText(entries) {
	return `${JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: entries }, null, 2)}\n`;
}
const actor = { event: "issue_comment", action: "created", sender: { id: 42 } };
const item = (number) => ({ type: "pull_request", number, title: "t", body: "b" });

/**
 * One deployment on its own key prefix: the file at `triggersPath`, the question store, and a pickup that is the worker's
 * own (`makeProcessor`) with every check that reads the file built from the same factories the worker's start wires.
 */
async function deployment() {
	const valkey = await client();
	const dir = tempDir("pickup-file-gates-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileText(LIVE()));
	// The questions open at AT, the jobs are queued after it, and the pickup is later still.
	const now = () => AT + 600_000;
	const store = makeQuestionStore({ redis: valkey, now: () => AT, prefix: `${PREFIX}${randomBytes(4).toString("hex")}:` });
	const repo = `org/gates-${randomBytes(4).toString("hex")}`;
	const approvalStore = makeApprovalStore({ redis: valkey, now: () => AT });
	// The proposed file: the live entries with `edits` (names of `EDITS`) made to entry `index`, `ctx` the queue job's id.
	const write = (index, edits = [], ctx = {}) => {
		const entries = LIVE();
		for (const edit of [edits].flat()) EDITS[edit](entries[index].run, entries[index], ctx);
		writeFileSync(triggersPath, fileText(entries));
	};
	const judge = (job, allowedModels = null) => makePickupFileGates({ triggersPath, allowedModels, parseTriggers, questionStore: store, approvalStore, now })(job.data, { queueJobId: job.id, queuedAt: job.timestamp });
	const pickup = async (job, allowedModels = null) => {
		const seen = [];
		const processor = makeProcessor({
			redis: modelSelectionRedis(), cancelJob: () => {}, stopContainer: () => {}, now,
			getSettings: () => ({ provider: "openai", model: "gpt-a", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
			modelEndpoints: () => [], overlayModels: () => null, recordRun: () => {},
			// Issue #1394: the named lock read the worker wires, and a store that grants every lock, so a locked job meets the
			// later gates.
			findLocks: makeFindLocks({ triggersPath }), lockStore: { take: async () => ({ granted: true, since: now(), hold: { release: async () => {}, refresh: async () => true } }), leave: async () => {} },
			// This host declares the private endpoint the rules grant, so a job keeps its grant here and meets the later gates.
			privateEndpoints: () => [{ id: "dev-board", host: "192.0.2.1", ports: [443] }], hostName: "host-1",
			deps: {
				allowedModels,
				checkModelSelectionPolicy: makeCheckModelSelectionPolicy({ triggersPath, allowedModels }),
				checkWaitSkew: makeCheckWaitSkew({ triggersPath }),
				checkOnceSpent: makeCheckOnceSpent({ triggersPath }),
				checkAutomationGone: makeCheckAutomationGone({ triggersPath }),
				checkMergePolicy: makeCheckMergePolicy({ triggersPath }),
				checkPrivateEndpoints: makeCheckPrivateEndpoints({ triggersPath }),
				questionRuntime: makeQuestionRuntime({ store, checkPolicy: makeCheckQuestionPolicy({ triggersPath, parseTriggers }), now, enqueueContinuation: async (record) => ({ jobId: questionContinuationJobId(record) }) }),
				approvalRuntime: makeApprovalRuntime({ store: approvalStore, checkPolicy: makeCheckApprovalPolicy({ triggersPath, parseTriggers }), now, host: "host-1", requireSessionDigest: true, enqueueExpiry: async () => ({ ok: true }) }),
				imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "modelPolicy", "modelFailover", "costCap", "awaitInput", "questions", "approvalGates", "mergePolicy", "privateEndpoints"] }),
				now: new Date(now()), checkFailoverCandidate: async () => null, randomInt: (max) => max - 1,
				sessionsDir: "/sessions",
				mintToken: async () => (seen.push("mint"), "token"), isDefaultBranchProtected: async () => true,
				prepareWorkspace: async (j) => (seen.push("prepare"), { workspaceDir: "/w", jobDir: "/j", ...(j.resume === true ? { session: { key: "session-1", resume: true } } : {}) }), cleanup: async () => {},
				promoteSession: () => ({ promoted: true }), collectChain: async () => ({ enqueued: 0, refused: 0 }), parkedLabel: async () => {}, releaseParkedWindow: async () => {}, takeHeldReplies: async () => null,
				comment: async () => {}, recordTouch: async () => {}, log: () => {},
				runContainer: async () => (seen.push("container"), { code: 0, aborted: false, exitAuth: "verified" }),
			},
		});
		try {
			const result = await processor({ queueName: "pi-jobs", attemptsMade: 0, name: job.data.kind, moveToDelayed: async () => {}, ...job }, "lock", new AbortController().signal);
			return { result, ran: seen.includes("container") };
		} catch (error) {
			return { thrown: error?.name ?? "Error", message: error?.message };
		}
	};
	const ask = async (number, { kind = "github", options = "approve-decline", index = 0, flow = "review", type = "pull_request", job = {} } = {}) => {
		const published = await store.publish({ kind, repo, target: { type: "pull_request", number }, flow, key: "owner-decision", cue: options === "approve-decline" ? "owner-decision" : "information", options, mode: "fresh", runId: `gh-ask-${number}`, at: AT, text: "Merge it?", triggerIndex: index, configDigest: questionConfigDigest({ type, kind, flow, mode: "fresh" }), continueJob: { kind, repo, target: item(number), flow, awaitInput: true, trigger: { event: "pull_request", action: "opened", deliveryId: `pr-${number}`, sender: { id: 7 }, matched: { index, type } }, ...job }, queue: "pi-jobs" });
		assert.ok(published.ok, JSON.stringify(published));
		return published.record;
	};
	// A parked approval request on `number`, as the worker's `afterPark` publishes one: the gated job it continues
	// (`resumeJob`), the digest of the live trigger, and a session digest, which this worker requires.
	const park = async (number, { index = 5, kind = "forgejo", job = {}, createdAt = AT, expiresAt } = {}) => {
		const resumeJob = { kind, repo, target: { type: "issue", number }, flow: "deploy", resume: true, awaitInput: true, gates: [...GATES], maxCostUsd: 1, trigger: { event: "issues", action: "labeled", deliveryId: `fj-${number}`, sender: { id: 7 }, matched: { index, type: "label", label: "pi:gate" } }, ...job };
		// The run id is this deployment's own, so no two tests' requests share an id.
		const runId = `fj-park-${number}-${repo.slice(-8)}`;
		const requestId = approvalRequestId(runId, "call-1");
		const published = await approvalStore.publish({ requestId, runId, kind, repo, target: { type: "issue", number }, action: GATES[0], toolCallId: "call-1", configDigest: approvalConfigDigest(loaded(index).run), sessionKey: "session-1", host: "host-1", sessionDigest: "d".repeat(64), createdAt, ...(expiresAt !== undefined ? { expiresAt } : {}), resumeJob });
		assert.ok(published.ok, JSON.stringify(published));
		APPROVAL_KEYS.add(`run:approval:request:${requestId}`).add(approvalTargetKey(published.request));
		if (expiresAt !== undefined) DUE_IDS.add(requestId);
		return published.request;
	};
	return { store, approvalStore, repo, triggersPath, write, judge, pickup, ask, park };
}

/** A reply on `number` that approves `request`, queued by the gated comment rule and bound to the request. */
const replyTo = (d, request, number) => ({ id: `fj-c-${number}`, timestamp: AT + 60_000, data: { kind: "forgejo", repo: d.repo, target: { type: "issue", number }, flow: "deploy", resume: true, awaitInput: true, gates: [...GATES], maxCostUsd: 1, approvalRequestId: request.requestId, trigger: { ...actor, deliveryId: `fj-c-${number}`, matched: { index: 9, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } } });

/** The kinds of job in line, each built on a deployment, with the trigger an edit of its own touches. */
const KINDS = {
	// An answer queued its continuation: the asking trigger's job, carrying the asker's matched index.
	async continuation(d) {
		const asked = await d.ask(1360);
		const answered = await d.store.answer({ id: asked.id, generation: 1, decisionId: "gh-c-answer", actor: { kind: "forge", id: "x" }, decision: "approved", text: "/approve", continuation: questionContinuationJobId(asked) });
		assert.ok(answered.ok, JSON.stringify(answered));
		return { index: 0, job: { id: questionContinuationJobId(answered.record), timestamp: AT + 120_000, data: continuationFields(answered.record) } };
	},
	// A comment that answers an open fresh question on its item: bound at the question check.
	async forgeAnswer(d) {
		await d.ask(1361, { options: "free-text" });
		return { index: 1, job: { id: "gh-c-1361", timestamp: AT + 60_000, data: { kind: "github", repo: d.repo, target: item(1361), flow: "fix", trigger: { ...actor, deliveryId: "c-1361", matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "@pi use the staging bucket" } } } } };
	},
	// A comment on an item with an open approve-or-decline question that decides nothing: it runs as it would have.
	async forgeNonAnswer(d) {
		await d.ask(1362);
		return { index: 1, job: { id: "gh-c-1362", timestamp: AT + 60_000, data: { kind: "github", repo: d.repo, target: item(1362), flow: "fix", trigger: { ...actor, deliveryId: "c-1362", matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "@pi also fix the typo" } } } } };
	},
	// A comment job on an item nobody asked anything on.
	async plainComment(d) {
		return { index: 1, job: { id: "gh-c-1363", timestamp: AT + 60_000, data: { kind: "github", repo: d.repo, target: item(1363), flow: "fix", trigger: { ...actor, deliveryId: "c-1363", matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "@pi fix it" } } } } };
	},
	// The continuation of a question a pooled trigger asked: it carries the asker's pool, which the model selection reads first.
	async pooledContinuation(d) {
		const asked = await d.ask(1370, { index: 4, flow: "plan", job: { models: [...POOL], modelSelection: structuredClone(RANDOM), modelSelectionGeneration: GENERATION } });
		const answered = await d.store.answer({ id: asked.id, generation: 1, decisionId: "gh-c-answer-4", actor: { kind: "forge", id: "x" }, decision: "approved", text: "/approve", continuation: questionContinuationJobId(asked) });
		assert.ok(answered.ok, JSON.stringify(answered));
		return { index: 4, job: { id: questionContinuationJobId(answered.record), timestamp: AT + 120_000, data: continuationFields(answered.record) } };
	},
	// A forge answer on a trigger with a random pool: the model selection reads the pool before the question check.
	async pooledAnswer(d) {
		await d.ask(7, { kind: "gitlab", index: 2, flow: "fix", type: "comment" });
		return { index: 2, job: { id: "gl-n-7", timestamp: AT + 60_000, data: { kind: "gitlab", repo: d.repo, target: item(7), flow: "fix", models: [...POOL], modelSelection: structuredClone(RANDOM), modelSelectionGeneration: GENERATION, trigger: { ...actor, event: "note", deliveryId: "n-7", matched: { index: 2, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } } } };
	},
	// A gated job queued by the label rule, before it parks: the approval check reads its policy against the live entry.
	async gatedJob(d) {
		return { index: 5, job: { id: "fj-500", timestamp: AT + 60_000, data: { kind: "forgejo", repo: d.repo, target: { type: "issue", number: 500 }, flow: "deploy", resume: true, awaitInput: true, gates: [...GATES], maxCostUsd: 1, trigger: { event: "issues", action: "labeled", deliveryId: "fj-500", sender: { id: 7 }, matched: { index: 5, type: "label", label: "pi:gate" } } } } };
	},
	// A reply that approves a request the label rule's job parked, queued by the gated comment rule and bound to the request.
	async approvalReply(d) {
		const request = await d.park(501);
		return { index: 5, job: { id: "fj-c-501", timestamp: AT + 60_000, data: { kind: "forgejo", repo: d.repo, target: { type: "issue", number: 501 }, flow: "deploy", resume: true, awaitInput: true, gates: [...GATES], maxCostUsd: 1, approvalRequestId: request.requestId, trigger: { ...actor, deliveryId: "fj-c-501", matched: { index: 9, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } } } };
	},
	// A reply whose comment named a flow no rule routes to: once it decides, the processor runs it as the parked job's flow,
	// so the later checks find its own comment rule by that flow, where by its own they would find no rule at all.
	async approvalReplyOtherFlow(d) {
		const { job } = await KINDS.approvalReply(d);
		return { index: 9, job: { ...job, data: { ...job.data, flow: "unrouted" } } };
	},
	// A reply bound while the request was pending, after another reply decided it first: the store refuses its decision.
	async replyAfterAnotherDecided(d) {
		const request = await d.park(910);
		const other = await d.approvalStore.decide({ requestId: request.requestId, decisionId: "fj-c-910-other", decision: "approved", actor: { kind: "forge", id: "someone" }, text: "" });
		assert.ok(other.ok, JSON.stringify(other));
		return { index: 9, job: replyTo(d, request, 910) };
	},
	// A reply to a request whose deadline passed before the sweep declined it: the store writes the deadline's decline.
	async replyPastDeadline(d) {
		const request = await d.park(911, { createdAt: AT - 2000, expiresAt: AT - 1000 });
		return { index: 9, job: replyTo(d, request, 911) };
	},
	// A job of the rule that may merge, carrying the digest of the entry it was queued under.
	async mergeJob(d) {
		return { index: 6, job: { id: "gh-merge-600", timestamp: AT + 60_000, data: { kind: "github", repo: d.repo, target: item(600), flow: "land", mayMerge: true, mayMergePolicy: mergePolicyDigest(loaded(6)), trigger: { event: "pull_request", action: "labeled", deliveryId: "pr-600", sender: { id: 7 }, matched: { index: 6, type: "label", label: "pi:merge" } } } } };
	},
	// A one-shot's job: the close that fired it.
	async oneShot(d) {
		return { index: 7, job: { id: "gh-close-42", timestamp: AT + 60_000, data: { kind: "github", repo: d.repo, target: { type: "issue", number: 42 }, flow: "follow-up", trigger: { event: "issues", action: "closed", deliveryId: "close-42", sender: { id: 7 }, matched: { index: 7, type: "issue", action: "closed", once: true } } } } };
	},
	// A job its rule grants a private endpoint.
	async privateJob(d) {
		return { index: 8, job: { id: "gh-hil-800", timestamp: AT + 60_000, data: { kind: "github", repo: d.repo, target: { type: "issue", number: 800 }, flow: "bench", privateEndpoints: ["dev-board"], trigger: { event: "issues", action: "labeled", deliveryId: "hil-800", sender: { id: 7 }, matched: { index: 8, type: "label", label: "pi:hil" } } } } };
	},
	// `pi-dispatch run`: no trigger at all.
	async cli() {
		return { index: 3, job: { id: "manual-cli-1", timestamp: AT + 60_000, data: { kind: "local", folder: "/p", flow: "tidy", task: "tidy up" } } };
	},
	// A schedule's tick: its id and no matched index, so the pool check finds its entry by that id.
	async schedule() {
		return { index: 3, job: { id: "repeat:nightly:1", timestamp: AT + 60_000, data: { kind: "local", folder: "/p", flow: "tidy", task: "tidy up", models: [...POOL], modelSelection: structuredClone(RANDOM), modelSelectionGeneration: GENERATION, trigger: { id: "nightly", pattern: "0 0 * * *" } } } };
	},
};

const QUESTION_SETTLES = ["question-answered", "question-superseded", "question-already-answered", "question-state-unavailable"];
// The approval check's ends that are no reason of the file's: a decision the store refuses, a deadline's decline, and the rest.
const APPROVAL_SETTLES = ["approval-state-conflict", "approval-expired", "approval-pending", "approval-request-stale", "approval-request-unbound", "approval-host-mismatch", "approval-session-unavailable", "approval-config-invalid", "approval-author-missing", "approval-job-id-missing", "approval-expiry-invalid"];
const FILE_REASONS = Object.values(PICKUP_FILE_REFUSALS).flat();
/** What the real pickup did, in the preview's words: a file reason, a question it settled, a run, or what else it did. */
function workerSaid({ result, ran, thrown, message }) {
	if (thrown) return `held:${thrown}:${message}`;
	if (FILE_REASONS.includes(result.reason)) return result.reason;
	if (QUESTION_SETTLES.includes(result.reason)) return "settled:question";
	if (APPROVAL_SETTLES.includes(result.reason)) return "settled:approval";
	if (result.outcome === "completed" && result.reason === undefined && ran) return "run";
	return `other:${result.outcome}:${result.reason}`;
}
const judgeSaid = (said) => (said.pass ? "run" : typeof said.refused === "string" ? said.refused : said.settled ? `settled:${said.gate}` : said.newer ? "held:newer" : "unknown");

/**
 * What each kind meets under each edit of its own trigger. `models` is a `models` list added where the deployment's own
 * list is set: the skew check reads the `models` a job arrived with, never the ones the pickup fills from that list.
 */
const MATRIX = {
	continuation: { none: "run", deleted: "question-policy-changed", flow: "question-policy-changed", maxCostUsd: "trigger-skew", pool: "trigger-skew", models: "trigger-skew", unasked: "question-policy-changed" },
	// A pull request trigger's flow is part of who it is, so the pool check refuses the continuation before the question check.
	pooledContinuation: { none: "run", flow: "model-selection-policy-changed", maxCostUsd: "trigger-skew", pool: "model-selection-policy-changed", unasked: "question-policy-changed" },
	forgeAnswer: { none: "settled:question", deleted: "settled:question", flow: "settled:question", maxCostUsd: "settled:question", pool: "settled:question", models: "settled:question" },
	forgeNonAnswer: { none: "run", deleted: "automation-gone", flow: "run", maxCostUsd: "trigger-skew", pool: "trigger-skew", models: "trigger-skew" },
	plainComment: { none: "run", deleted: "automation-gone", flow: "run", maxCostUsd: "trigger-skew", pool: "trigger-skew", models: "trigger-skew" },
	// A comment rule's job may name another forge trigger's flow, so a flow edit leaves its pool's authority whole, and the rule
	// is still the one that asked: its questions are found by what it matched, as its jobs are.
	pooledAnswer: { none: "settled:question", deleted: "automation-gone", flow: "settled:question", maxCostUsd: "settled:question", pool: "model-selection-policy-changed" },
	cli: { none: "run", deleted: "run", flow: "run", maxCostUsd: "run", pool: "run" },
	schedule: { none: "run", deleted: "automation-gone", flow: "model-selection-policy-changed", maxCostUsd: "run", pool: "model-selection-policy-changed" },
	// The job cap is part of the approval digest; a model, a server and a flow are not, and only the server is narrowing.
	gatedJob: { none: "run", deleted: "approval-policy-changed", maxCostUsd: "approval-policy-changed", model: "run", mcp: "trigger-skew", flow: "run" },
	// A reply is checked against the parked job's trigger as well as its own, and goes on as that job's flow.
	approvalReply: { none: "run", maxCostUsd: "approval-policy-changed", model: "run", mcp: "run", flow: "run" },
	approvalReplyOtherFlow: { none: "run", mcp: "trigger-skew" },
	// The store will refuse the decision: the job ends at the approval check, whatever a later check would say.
	replyAfterAnotherDecided: { none: "settled:approval", mcp: "settled:approval" },
	replyPastDeadline: { none: "settled:approval", mcp: "settled:approval" },
	// The merge digest is the whole entry: any card edit withdraws the permission.
	mergeJob: { none: "run", deleted: "automation-gone", maxCostUsd: "merge-policy-changed", model: "merge-policy-changed", mcp: "merge-policy-changed", flow: "merge-policy-changed" },
	oneShot: { none: "run", deleted: "automation-gone", disarm: "once-already-spent", disarmOwn: "run", maxCostUsd: "trigger-skew" },
	// A flow edit makes the entry another rule's, which grants nothing.
	privateJob: { none: "run", deleted: "automation-gone", withdraw: "private-endpoint-withdrawn", flow: "private-endpoint-withdrawn", maxCostUsd: "trigger-skew" },
};

test("the matrix holds every kind of job in line", () => {
	assert.deepEqual(Object.keys(MATRIX).sort(), Object.keys(KINDS).sort());
});

for (const [kind, edits] of Object.entries(MATRIX)) {
	for (const [edit, expected] of Object.entries(edits)) {
		test(`${kind} under a ${edit} edit: the preview's gates answer ${expected}, the reason the real pickup records`, { skip }, async () => {
			const d = await deployment();
			const built = await KINDS[kind](d);
			const { index } = built;
			const job = queuedByNow(built.job);
			const allowedModels = edit === "models" ? [...POOL] : null;
			// The preview reads the job as the job in line of the trigger this edit touches (`isTriggersJob`): one it queued,
			// a schedule's, or a reply to an approval it parked (approvalReply: queued by the comment rule, 9, read at 5).
			assert.equal(await isTriggersJob(job.data, { index, cronId: index === 3 ? "nightly" : null, approvalStore: d.approvalStore }), kind !== "cli", "the edited trigger's job in line");
			d.write(index, edit, { jobId: job.id });
			// The preview first: the pickup's own writes (a bind, a claim, a withdraw) would change what it reads.
			const previewed = judgeSaid(await d.judge(job, allowedModels));
			const recorded = workerSaid(await d.pickup(job, allowedModels));
			assert.equal(recorded, expected, "what the real pickup records");
			assert.equal(previewed, recorded, "what the preview's gates say of it");
		});
	}
}

// A retried forge answer (a rebind): its first attempt bound the question, and its retry ends answered, never a row, also
// where the edit adds a field the skew check covers.
test("a retried forge answer is settled at the question check, as the real pickup's retry ends it, under an edit the skew check would name", { skip }, async () => {
	const d = await deployment();
	const { index, job } = await KINDS.forgeAnswer(d);
	assert.equal(workerSaid(await d.pickup(job)), "settled:question", "its first attempt binds the question");
	d.write(index, "maxCostUsd", { jobId: job.id });
	const previewed = judgeSaid(await d.judge(job));
	const recorded = workerSaid(await d.pickup({ ...job, attemptsMade: 1 }));
	assert.equal(recorded, "settled:question", "what the real pickup records for the retry");
	assert.equal(previewed, recorded, "what the preview's gates say of it");
});

/**
 * For each adjacent pair of the worker's gates, three cases: a job the later gate alone refuses, a job the earlier alone
 * refuses, and a job both refuse, which the real pickup must record as the earlier gate's (and the preview name so). Each
 * case is a kind of job, the edits to its trigger and, where the pair needs one, a change to the job's own data. For the
 * last case `later` asks the later gate's own check of that job and file, so "both refuse" is shown, not assumed.
 */
const PAIRS = {
	"pool>question": { cases: [{ kind: "pooledContinuation", edits: ["unasked"], gate: "question" }, { kind: "pooledContinuation", edits: ["pool"], gate: "pool" }, { kind: "pooledContinuation", edits: ["pool", "unasked"], gate: "pool" }],
		later: (triggersPath) => makeCheckQuestionPolicy({ triggersPath, parseTriggers })({ triggerIndex: 4, configDigest: questionConfigDigest({ type: "pull_request", kind: "github", flow: "plan", mode: "fresh" }) }).refused === "question-policy-changed" },
	// No job meets both: see the test of this pair below.
	"question>approval": null,
	// A disarm makes the entry the loader's disarmed type, which the approval check reads as a changed trigger: a gated
	// one-shot's spent job is refused by both, and a one-shot without gates (which the approval check does not read) by the
	// one-shot check alone.
	"approval>once-spent": { cases: [{ kind: "oneShot", edits: ["disarm"], gate: "once-spent" }, { kind: "gatedOneShot", edits: ["maxCostUsd"], gate: "approval" }, { kind: "gatedOneShot", edits: ["disarm"], gate: "approval" }],
		later: async (triggersPath, job) => Boolean((await makeCheckOnceSpent({ triggersPath })(job.data, { queueJobId: job.id })).refused) },
	// A one-shot's row that another automation took is no spent one-shot, so the two meet in a file no edit makes: the order is held
	// by the reader list below.
	"once-spent>gone": null,
	"gone>merge": { cases: [{ kind: "mergeOneShot", edits: ["maxCostUsd"], gate: "merge" }, { kind: "oneShot", edits: ["deleted"], gate: "gone" }, { kind: "mergeOneShot", edits: ["deleted"], gate: "gone" }],
		later: (triggersPath, job) => makeCheckMergePolicy({ triggersPath })(job.data, { queueJobId: job.id }).refused === "merge-policy-changed" },
	// The merge digest is the whole entry, so an entry that stops granting the endpoint changes it too: the grant alone is
	// withdrawn for a job that names an endpoint the unchanged entry never granted.
	"merge>private-endpoints": { cases: [{ kind: "mergePrivate", edits: [], extraEndpoint: true, gate: "private-endpoints" }, { kind: "mergePrivate", edits: ["flow"], gate: "merge" }, { kind: "mergePrivate", edits: ["flow"], extraEndpoint: true, gate: "merge" }],
		later: (triggersPath, job) => makeCheckPrivateEndpoints({ triggersPath })(job.data, { queueJobId: job.id }).refused === "private-endpoint-withdrawn" },
	"private-endpoints>skew": { cases: [{ kind: "privateJob", edits: ["maxCostUsd"], gate: "skew" }, { kind: "privateJob", edits: ["withdraw"], gate: "private-endpoints" }, { kind: "privateJob", edits: ["withdraw", "maxCostUsd"], gate: "private-endpoints" }],
		later: async (triggersPath, job) => (await makeCheckWaitSkew({ triggersPath })(job.data)).skewed === true },
};
const GATE_REASON = { pool: "model-selection-policy-changed", question: "question-policy-changed", approval: "approval-policy-changed", "once-spent": "once-already-spent", gone: "automation-gone", merge: "merge-policy-changed", "private-endpoints": "private-endpoint-withdrawn", skew: "trigger-skew" };
/** The pairs' own kinds of job: a gated one-shot (10), a one-shot that may merge (11), a rule that may merge with an endpoint (12). */
const PAIR_KINDS = {
	async gatedOneShot(d) {
		return { index: 10, job: { id: "fj-close-43", timestamp: AT + 60_000, data: { kind: "forgejo", repo: d.repo, target: { type: "issue", number: 43 }, flow: "deploy", resume: true, awaitInput: true, gates: [...GATES], maxCostUsd: 1, trigger: { event: "issues", action: "closed", deliveryId: "close-43", sender: { id: 7 }, matched: { index: 10, type: "issue", action: "closed", once: true } } } } };
	},
	async mergeOneShot(d) {
		return { index: 11, job: { id: "gh-close-44", timestamp: AT + 60_000, data: { kind: "github", repo: d.repo, target: { type: "issue", number: 44 }, flow: "land", mayMerge: true, mayMergePolicy: mergePolicyDigest(loaded(11)), trigger: { event: "issues", action: "closed", deliveryId: "close-44", sender: { id: 7 }, matched: { index: 11, type: "issue", action: "closed", once: true } } } } };
	},
	async mergePrivate(d) {
		return { index: 12, job: { id: "gh-hil-1200", timestamp: AT + 60_000, data: { kind: "github", repo: d.repo, target: item(1200), flow: "land", mayMerge: true, mayMergePolicy: mergePolicyDigest(loaded(12)), privateEndpoints: ["dev-board"], trigger: { event: "pull_request", action: "labeled", deliveryId: "hil-1200", sender: { id: 7 }, matched: { index: 12, type: "label", label: "pi:hil-merge" } } } } };
	},
};

test("the drift guard holds every adjacent pair of the worker's gates, in its order, and every gate's refusals", () => {
	assert.deepEqual(Object.keys(PAIRS), PICKUP_FILE_GATES.slice(1).map((gate, i) => `${PICKUP_FILE_GATES[i]}>${gate}`));
	assert.deepEqual(Object.keys(PICKUP_FILE_REFUSALS), [...PICKUP_FILE_GATES]);
	for (const gate of PICKUP_FILE_GATES) assert.ok(PICKUP_FILE_REFUSALS[gate].includes(GATE_REASON[gate]), gate);
	for (const [pair, held] of Object.entries(PAIRS)) if (held !== null) assert.deepEqual(held.cases.map((c) => c.gate), [pair.split(">")[1], pair.split(">")[0], pair.split(">")[0]], pair);
});

for (const [pair, held] of Object.entries(PAIRS)) {
	if (held === null) continue;
	const [first, second] = pair.split(">");
	test(`a job the ${first} and ${second} gates both refuse is recorded by the real pickup as the ${first} gate's reason, and the preview names it so`, { skip }, async () => {
		for (const [n, { kind, edits, extraEndpoint, gate }] of held.cases.entries()) {
			const d = await deployment();
			const built = await (KINDS[kind] ?? PAIR_KINDS[kind])(d);
			const made = queuedByNow(built.job);
			const job = extraEndpoint ? { ...made, data: { ...made.data, privateEndpoints: [...made.data.privateEndpoints, "other-device"] } } : made;
			d.write(built.index, edits, { jobId: job.id });
			const previewed = judgeSaid(await d.judge(job));
			const recorded = workerSaid(await d.pickup(job));
			const said = `${edits.join(" and ") || "no edit"}${extraEndpoint ? ", an endpoint never granted" : ""}`;
			assert.equal(recorded, GATE_REASON[gate], `${said}: what the real pickup records`);
			assert.equal(previewed, recorded, `${said}: what the preview's gates say of it`);
			if (n === 2) assert.equal(await held.later(d.triggersPath, job), true, `${said}: the ${second} gate's own check refuses it too`);
		}
	});
}

test("no job meets both the question and the approval refusal: a question's continuation is fresh mode, and a gated trigger is never", () => {
	// The question check refuses only a continuation for the file (question-policy-changed), and a continuation exists only
	// for a question asked in fresh mode. A gated trigger must resume, so it never asks in fresh mode, and the approval check
	// reads a job by `gates`, `approvalRequestId` or `resume`, none of which a fresh asker's continuation carries.
	const asking = { on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review", awaitInput: true } };
	assert.throws(() => parseTriggers(fileText([{ ...asking, run: { ...asking.run, gates: [...GATES] } }]), "/t"), /resumable/);
	const gated = parseTriggers(fileText([{ ...asking, run: { ...asking.run, gates: [...GATES], resume: true } }]), "/t")[0];
	assert.equal(isFreshAskRun(gated.run), false);
	const record = { id: "a".repeat(64), generation: 1, kind: "github", continueJob: { kind: "github", flow: "review", awaitInput: true, approvalRequestId: "stray", trigger: { deliveryId: "pr-1", matched: { index: 0, type: "pull_request" } } } };
	const fields = continuationFields(record);
	assert.deepEqual([fields.gates, fields.approvalRequestId, fields.resume], [undefined, undefined, undefined]);
});

/**
 * Every reader the worker's start hands the triggers file (`onceTriggersFile` in start.mjs), by the factory it calls, and
 * what that reader is to a queued job at pickup: a gate of `PICKUP_FILE_GATES` (its call found in the worker in the list's
 * order), a check the processor asks only after the skew check (its call found after the skew check's), or why it refuses
 * no trigger's job in line before the skew check. A reader added to start.mjs fails the test until it is placed here, one
 * removed fails it as well, and each call is looked for, so neither an empty scan nor a moved check passes.
 */
const FILE_READERS = {
	makeFindLocks: { not: "the named locks a job waits for (issue #1394): a job whose trigger is not as it was takes the locks it carries, so no edit of the file refuses a job in line" },
	makeFindThinkingLevel: { not: "the thinking level a job runs at (issue #1409): a job that carries none takes its trigger's live level, one that carries one keeps it, and an unreadable file leaves the job as it arrived, so no edit of the file refuses a job in line" },
	makeFindKnowledge: { not: "whether a job is told what its project knows and may propose notes (issue #1317): an unreadable file or a trigger that is not as it was gives it neither, and no edit of the file refuses a job in line" },
	makeKnowledgeCheck: { not: "the daily look at the files standing answers rest on (issue #1317), which reads no trigger entry and no job" },
	makeFindAgent: { not: "the agent an automation is held to (issue #1778): a job that carries none takes its trigger's live word, and what refuses it is the choice of agent for its model, never an edit of the automation" },
	makeFindRequires: { not: "the machine labels a job requires (issue #1321): what it carries and what its trigger's live entry names together, held against this machine and never against the file, so no edit of the file makes a job in line a refusal its next machine would not give" },
	makeFindTriggerSize: { not: "the size a job's trigger sets (issue #1610): a trigger that is not as it was, or cannot be asked, leaves the job its project's size, so an edit moves the size of a job in line and never its identity; a size that fits no machine is refused by the host's budget, whatever set it" },
	makeFindPlanCredit: { not: "whether a job's trigger lets it spend the credit that comes with its plan (issue #1606): a trigger that is not as it was, or cannot be asked, opens no credit, so the job waits for its plan as it did, and no edit of the file refuses a job in line" },
	makeCheckModelSelectionPolicy: { gate: "pool", call: ["index.mjs", "deps.checkModelSelectionPolicy(job.data"] },
	makeCheckQuestionPolicy: { gate: "question", call: ["processor.mjs", "deps.questionRuntime.before("] },
	makeFindQuestionPause: { not: "how long a question's sandbox may wait paused (issue #1567), read once a run asks: it judges a run that lives, never a job in line, and a wait it does not allow is a run that ends as it always did" },
	makeCheckApprovalPolicy: { gate: "approval", call: ["processor.mjs", "deps.approvalRuntime.before("] },
	makeCheckOnceSpent: { gate: "once-spent", call: ["processor.mjs", "checkOnceSpent(job)"] },
	makeCheckAutomationGone: { gate: "gone", call: ["processor.mjs", "checkAutomationGone(job)"] },
	makeCheckMergePolicy: { gate: "merge", call: ["processor.mjs", "checkMergePolicy(job,"] },
	makeCheckPrivateEndpoints: { gate: "private-endpoints", call: ["processor.mjs", "checkPrivateEndpoints(job,"] },
	makeCheckWaitSkew: { gate: "skew", call: ["processor.mjs", "checkWaitSkew(job)"] },
	makeCheckOnlyWhenOff: { not: "whether the health target of a job's own schedule is off (issue #1626): what refuses it is the target being met when its hour came, which no edit of the file tells" },
	makeDispatcherStarter: { after: "checkDispatcherStart(job)" },
	makeCheckPortfolioFlag: { after: "checkPortfolioFlag(job)" },
	makeCheckRoadmapFlag: { after: "checkRoadmapFlag(job)" },
	makeDriveTriggers: { not: "a roadmap's drive trigger (issue #1254), read for its shadow's journal and comparisons only: nothing it reads starts, holds or changes a job in line" },
	makeCheckForkPolicy: { after: "checkForkPolicy(job)" },
	makeFindSecretBundle: { after: ".then(() => findSecretBundle(job" },
	makeLastValidTriggers: { not: "the last valid copy of the whole file, for the pools and for the check of an automation that names one (issue #1683)" },
	makeReadModelAgents: { not: "which agent runs a provider's models (issue #1778), of the whole file and no trigger: it refuses a job by a reason of its own, `agent-not-allowed`, whatever the job's trigger says" },
	makeReadModelPools: { not: "the file's modelPools block, never a trigger entry: a job that names a pool draws from it as it stands (issue #1683)" },
	makeReadModelRoles: { not: "the file's modelRoles block, never a trigger entry: no trigger edit moves what it answers" },
	makeCheckCouncilOff: { not: "whether a trigger leaves its project's council out of a request its run already made (issue #1242), after the run: it holds and refuses no job" },
	makeLoginDeps: { not: "which login a job runs on (issue #1605): a job in line takes an edit of it. One whose automation is gone or no longer its own is refused by it as `login-automation-changed` where a login was named, and by the skew check in every other case, so the preview counts the same jobs and says the skew check's word" },
	makeCheckQuotaReserve: { not: "a subscription's quota reserve, which holds a job (a wait), never refuses one" },
	makeFindOptionalModels: { not: "which helpers a job may go without (issue #1847): it leaves a model out of an attempt, and holds and refuses no job" },
	makeDisarmOnce: { not: "a one-shot's disarm, written after its run" },
	makeSwitchedOffSince: { not: "when an automation was switched off (issue #1359), which refuses only a start an earlier release's receiver made after it: no edit the preview judges switches one" },
	watchSwitches: { not: "the look at the file as it changes (issue #1359), so that moment is known for each row where PI_TRIGGERS_FILE is not set; it judges no job" },
	makeLocalEventRuntime: { not: "a local event's own jobs, which carry no matched index or schedule id, so no trigger's job in line" },
	makeAnswerDraftRuntimeFn: { not: "answer draft jobs, which no trigger queues as its job in line" },
	makeQuestionGroupRuntimeFn: { not: "question grouping jobs, which no trigger queues as its job in line" },
	makeFixDraftRuntime: { not: "pi's draft of a fix (issue #1314), which a person asks for and which its own digest of the automation refuses when that changed; no trigger queues it as its job in line" },
	makeModelPoolCheckRuntime: { not: "a model pool check, which a person queues against a row and the row's digest refuses when it changed; no trigger queues it as its job in line" },
	makeWatchRuntime: { not: "a watch rule's findings, whose jobs the preview does not read (a watch rule has no skew check)" },
	makeMergeReview: { not: "a merge grant's review (issue #834), which reads its trigger's grant when it resolves at pickup and admits no other job" },
	makeMergeGate: { not: "the merge gate (issue #834), a step after a run that reads its trigger's grant when it runs and admits no job" },
	makeWorkflowRuntime: { not: "a workflow dispatcher's steps (issue #789), which its own configuration digest and the file read at pickup refuse when it changed; no trigger queues one as its job in line" },
	makeDispatcherRuntime: { not: "a dispatcher's decisions (issue #1097), which its own config digest and the file read at pickup refuse when it changed; no trigger queues one as its job in line" },
	makeEgressWiringFn: { not: "the hosts an automation allows, read for as long as its job runs, which refuses no job: the refusal of a proxy that does not hold them is the host's" },
	makeCheckRetainSandbox: { not: "whether a finished run's sandbox is kept, after its run" },
	declaredLocks: { not: "the lock names the boot sweep clears this host's own claims of (issue #1394), before any job" },
	createSandboxPreparerFn: { not: "a sandbox's preparation, a queue of its own" },
	makeWatchClosePolicy: { not: "a watch issue's quiet close, long after its run" },
	makeTaskClock: { not: "how long each task is worked on, by its automation (issue #1699), looked at once a minute, and no job in line waits for it" },
	makeMainStore: { not: "how a repository's default branch stands after a merge (issue #1581), which the worker's own loop and the merge gate read, and no job in line waits for" },
	parseTriggersDocument: { count: 11, not: "the skills that review here (issue #1884), by which the console marks a kept run as a review: it starts, holds and refuses no job; the phrase that starts an automation by a comment (issue #1835), which pi-dispatch's own comment about a finding may not hold: it starts, holds and refuses no job; the After a merge automations, whose test the worker queues by itself and whose pickup asks the file again (issue #1581); the files this deployment keeps for a person (`mergeFloor`, issue #1315), which decide what a job may propose and what a gate merges, and start or hold no job; the To do a review asks for on the task of a change it judged (issue #1573), as a run that nobody parked would ask it, after the review; what a reply comes to on an issue a council settled a request of (issue #1241), for the words of its one comment, after the settle; the question capture switch, after a run, a resident's folder check before it starts, the skills folders a Skills page asks of (#1355), the standing answers a council's members read (#1240), and the follow-ups (issue #1309), whose look and pickup ask whether the trigger still sends them: a job the worker queued by itself, which an edit may end, and no trigger queues as its job in line" },
	makeHealthIssues: { not: "the words and the quiet spell of a health target's issue (issue #1316), long after its run" },
	makeHealthMeasurer: { not: "the health sources to measure (issue #1316), whose findings are a watch rule's: it holds and refuses no job" },
	makeHealthRepairStore: { not: "which label triggers record a health target's repair (issue #1316), a record only: nothing it reads starts, holds or changes a job in line" },
	parseTriggers: { count: 2, not: "whether to start the approval sweep at boot, and the automations' names a week of a project sorts its tasks by (issue #1572)" },
	makeNewTaskTaker: { not: "a person's new task (issue #1358), whose trigger is held to the digest they confirmed before its job is queued; that job is a trigger's in line like any other, and meets every gate above" },
	makeTaskDraftRuntime: { not: "pi's draft of a task (issue #1358), which is offered the repository's automations by name and starts none; no trigger queues it as its job in line" },
	makeLabelJob: { not: "the job of a label that joined a given-up new task (issue #1358), built from the file as it is at that pickup; it is a trigger's job in line like any other, and meets every gate above at its own" },
	makeResidentDirectories: { not: "the residents block, never a trigger entry: a local job's folder against the residents' folders, which no trigger edit moves" },
	makeResidentEntriesReader: { not: "the residents block, which the resident supervisor reads each tick, never a job in line" },
	dirname: { not: "the file's folder, which a resident's folder may not be or hold; the file itself is not read" },
	makeDiskKeepingFn: { not: "the images the file names (issue #1422), read before one is removed, so that none of them goes; no job is judged by it" },
	machinesPath: { not: "the list beside the file of the machines that have a password of their own (issue #1762); the file itself is not read" },
	startersDirOf: { not: "the starters folder beside the file (issue #1193), whose desk/ folders a desk mounts; the file itself is not read" },
};

test("every reader of the triggers file the worker wires is a gate of the list, asked after the skew check, or named for why not", () => {
	const src = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
	const lines = src("start.mjs").split("\n");
	const callee = (text) => [...text.matchAll(/\b(make\w+|create\w+|watch\w+|parseTriggers(?:Document)?|declaredLocks)\(/g)].map((m) => m[1]).at(-1) ?? null;
	const found = {};
	lines.forEach((line, i) => {
		const at = line.search(/\bonceTriggersFile\b/);
		if (at < 0 || /const onceTriggersFile =/.test(line) || /^\s*\/\//.test(line)) return;
		// The factory nearest before the path on its line, or the line above's where the path stands alone in its options.
		const name = /\bdirname\(onceTriggersFile\)/.test(line) ? "dirname" : /\bstartersDirOf\(onceTriggersFile\)/.test(line) ? "startersDirOf" : /\bmachinesPath\(onceTriggersFile\)/.test(line) ? "machinesPath" : callee(line.slice(0, at)) ?? callee(lines[i - 1] ?? "");
		found[name] = (found[name] ?? 0) + 1;
	});
	assert.deepEqual(Object.fromEntries(Object.entries(found).sort()), Object.fromEntries(Object.entries(FILE_READERS).map(([name, row]) => [name, row.count ?? 1]).sort()));
	// The list's gates are its readers, and their calls stand in the worker in the list's order.
	assert.deepEqual(Object.values(FILE_READERS).filter((row) => row.gate).map((row) => row.gate), [...PICKUP_FILE_GATES]);
	const processor = src("processor.mjs");
	const index = src("index.mjs");
	const gates = Object.values(FILE_READERS).filter((row) => row.gate);
	for (const { gate, call: [file, token] } of gates) assert.equal(src(file).split(token).length, 2, `${gate}: one call, ${token}`);
	assert.ok(index.indexOf(gates[0].call[1]) < index.indexOf("await runJob(effectiveJob"), "the pool check before runJob");
	const positions = gates.slice(1).map(({ call: [, token] }) => processor.indexOf(token));
	assert.deepEqual(positions, [...positions].sort((a, b) => a - b), "runJob's gates in the list's order");
	for (const [name, row] of Object.entries(FILE_READERS).filter(([, row]) => row.after)) {
		assert.equal(processor.split(row.after).length, 2, `${name}: one call, ${row.after}`);
		assert.ok(processor.indexOf(row.after) > processor.indexOf("checkWaitSkew(job)"), `${name}: asked after the skew check`);
	}
});

const WRITES = ["publish", "answer", "claim", "resumed", "withdraw", "close", "expire", "checked", "claimChecks"];
/** The real store's reads, and every write method a throw that is also counted: the decision must call none of them. */
function readsOnly(store) {
	const writes = [];
	const double = { read: store.read, answeredBy: store.answeredBy, openOnItem: store.openOnItem };
	for (const name of WRITES) double[name] = async () => { writes.push(name); throw new Error(`${name} is a write`); };
	return { double, writes };
}

test("the question decision reads and never writes: a bind, a retry's rebind, a withdraw, a claim, a pass and a refusal", { skip }, async () => {
	const d = await deployment();
	const { double, writes } = readsOnly(d.store);
	const decide = (job, checkPolicy = makeCheckQuestionPolicy({ triggersPath: d.triggersPath, parseTriggers })) => decideQuestionPickup({ ...job.data, id: job.id }, { queuedAt: job.timestamp, store: double, checkPolicy, now: () => AT });
	const answer = (await KINDS.forgeAnswer(d)).job;
	const bound = await decide(answer);
	assert.equal(bound.bind?.id !== undefined && bound.answer?.jobId === answer.id, true, JSON.stringify(bound));
	// The real runtime binds it, so the same job's retry finds its own answer.
	await d.pickup(answer);
	assert.equal((await decide(answer)).rebind?.state, "answered");
	const cont = (await KINDS.continuation(d)).job;
	assert.equal((await decide(cont)).claim?.state, "answered");
	assert.deepEqual(Object.keys(await decide(cont, () => ({ refused: "question-policy-changed" }))).sort(), ["refused", "withdraw"]);
	assert.deepEqual(await decide((await KINDS.plainComment(d)).job), { pass: true });
	assert.equal((await decide({ ...cont, data: { ...cont.data, questionContinuation: { ...cont.data.questionContinuation, generation: 9 } } })).refused, "question-superseded");
	// Issue #1601: an answer to a saved conversation that names its question, judged with the same three reads.
	const saved = (named) => ({ id: "gh-saved-1", timestamp: AT, data: { ...answer.data, parkedReply: true, console: { by: "rob", question: named } } });
	assert.equal((await decide(saved({ id: bound.bind.id, generation: 1 }))).refused, "question-already-answered");
	assert.equal((await decide(saved({ id: "0".repeat(64), generation: 1 }))).refused, "question-superseded");
	assert.deepEqual(writes, [], "no write was asked for");
});

test("the gates hand the question check the store's three reads alone, so a write could only fail, never change anything", async () => {
	const seen = [];
	const store = {
		read: async function read() { seen.push(Object.keys(this).sort()); return { ok: true, record: null }; },
		answeredBy: async function answeredBy() { seen.push(Object.keys(this).sort()); return { ok: true, record: null }; },
		openOnItem: async function openOnItem() { seen.push(Object.keys(this).sort()); return { ok: true, records: [] }; },
		...Object.fromEntries(WRITES.map((name) => [name, async () => { throw new Error(`${name} is a write`); }])),
	};
	const dir = tempDir("pickup-file-gates-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileText(LIVE()));
	const judge = makePickupFileGates({ triggersPath, allowedModels: null, questionStore: store, now: () => AT });
	const comment = { kind: "github", repo: "org/r", target: item(1), flow: "fix", trigger: { ...actor, deliveryId: "c-1", matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "@pi fix it" } } };
	assert.deepEqual(await judge(comment, { queueJobId: "gh-c-1", queuedAt: AT }), { pass: true });
	assert.deepEqual(await judge({ ...comment, questionContinuation: { id: "a".repeat(64), generation: 1 } }, { queueJobId: "gh-question-aaaaaaaaaaaa-1", queuedAt: AT }), { settled: true, gate: "question" }, "a record gone is question-state-unavailable, the worker's end of the job");
	// Issue #1601: the preview of a trigger edit judges a console's answer to a saved conversation as the pickup will.
	assert.deepEqual(await judge({ ...comment, parkedReply: true, console: { by: "rob", question: { id: "a".repeat(64), generation: 1 } } }, { queueJobId: "gh-saved-1", queuedAt: AT }), { settled: true, gate: "question" });
	assert.ok(seen.length >= 3);
	for (const keys of seen) assert.deepEqual(keys, ["answeredBy", "openOnItem", "read"]);
});

test("a gate that cannot answer names no reason: a store that does not answer or is missing, a newer record or file, an unread list or policy", async () => {
	const dir = tempDir("pickup-file-gates-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileText(LIVE()));
	const comment = { kind: "github", repo: "org/r", target: item(1), flow: "fix", trigger: { ...actor, deliveryId: "c-1", matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "@pi fix it" } } };
	const cont = { kind: "github", repo: "org/r", target: item(1), flow: "review", awaitInput: true, trigger: { deliveryId: "question-aaaaaaaaaaaa-1", matched: { index: 0, type: "pull_request" } }, questionContinuation: { id: "a".repeat(64), generation: 1 } };
	const at = { queueJobId: "gh-question-aaaaaaaaaaaa-1", queuedAt: AT };
	const gates = (over = {}) => makePickupFileGates({ triggersPath, allowedModels: null, now: () => AT, ...over });
	// No store: a question job is not judged; a job the question check does not read is.
	assert.deepEqual(await gates()(cont, at), { unknown: true });
	assert.deepEqual(await gates()({ ...comment, trigger: { ...comment.trigger, comment: undefined } }, at), { pass: true });
	const answering = { read: async () => ({ error: "ECONNRESET" }), answeredBy: async () => ({ error: "ECONNRESET" }), openOnItem: async () => ({ error: "ECONNRESET" }) };
	assert.deepEqual(await gates({ questionStore: answering })(comment, at), { unknown: true });
	assert.deepEqual(await gates({ questionStore: answering })(cont, at), { unknown: true });
	const newer = { read: async () => ({ ok: true, newer: true, record: null }), answeredBy: async () => ({ refused: "question-newer" }), openOnItem: async () => ({ ok: true, records: [] }) };
	assert.deepEqual(await gates({ questionStore: newer })(cont, at), { newer: true });
	assert.deepEqual(await gates({ questionStore: newer })(comment, { ...at, queueJobId: "gh-c-1" }), { newer: true });
	// The record is the continuation's, and the policy check cannot read the file: retried by the worker, unknown here.
	const record = { id: "a".repeat(64), state: "answered", generation: 1, triggerIndex: 0, configDigest: questionConfigDigest({ type: "pull_request", kind: "github", flow: "review", mode: "fresh" }), answer: { continuation: at.queueJobId } };
	const holding = { read: async () => ({ ok: true, record }), answeredBy: async () => ({ ok: true, record: null }), openOnItem: async () => ({ ok: true, records: [] }) };
	assert.equal((await gates({ questionStore: holding })(cont, at)).pass, true, "the control: the live file keeps the asker");
	assert.deepEqual(await gates({ questionStore: holding, triggersPath: join(dir, "missing.json") })(cont, at), { unknown: true });
	// A file a newer release wrote: held by the pool check for a pooled job, by the skew check for any other job.
	writeFileSync(join(dir, "newer.json"), JSON.stringify({ version: TRIGGERS_FILE_VERSION + 1, triggers: LIVE() }));
	const pooled = { kind: "local", folder: "/p", flow: "tidy", task: "tidy up", models: [...POOL], modelSelection: structuredClone(RANDOM), trigger: { id: "nightly", pattern: "0 0 * * *" } };
	assert.deepEqual(await gates({ triggersPath: join(dir, "newer.json") })(pooled, at), { newer: true });
	assert.deepEqual(await gates({ triggersPath: join(dir, "newer.json") })({ ...comment, trigger: { ...comment.trigger, comment: undefined } }, at), { newer: true });
	// A newer file at the merge permission and at the endpoint grant: held, never a refusal.
	const merging = { kind: "github", repo: "org/r", target: item(6), flow: "land", mayMerge: true, mayMergePolicy: mergePolicyDigest(loaded(6)), trigger: { event: "pull_request", action: "labeled", deliveryId: "pr-6", matched: { index: 6, type: "label", label: "pi:merge" } } };
	assert.deepEqual(await gates({ triggersPath: join(dir, "newer.json") })(merging, at), { newer: true });
	const granted = { kind: "github", repo: "org/r", target: { type: "issue", number: 8 }, flow: "bench", privateEndpoints: ["dev-board"], trigger: { event: "issues", action: "labeled", deliveryId: "hil-8", matched: { index: 8, type: "label", label: "pi:hil" } } };
	assert.deepEqual(await gates({ triggersPath: join(dir, "newer.json") })(granted, at), { newer: true });
	// The deployment's list unread: a pooled job is not judged, a fixed one is.
	assert.deepEqual(await gates({ allowedModels: undefined })(pooled, at), { unknown: true });
	assert.deepEqual(await gates({ allowedModels: undefined })({ ...comment, trigger: { ...comment.trigger, comment: undefined } }, at), { pass: true });
	assert.deepEqual(await gates()(null, at), { unknown: true });
});

const APPROVAL_WRITES = ["publish", "decide", "claim", "finish", "cancel", "expire"];
/** The real approval store's reads, and every write a counted throw: the approval decision must call none of them. */
function approvalReadsOnly(store) {
	const writes = [];
	const double = { find: store.find, read: store.read };
	for (const name of APPROVAL_WRITES) double[name] = async () => { writes.push(name); throw new Error(`${name} is a write`); };
	return { double, writes };
}

test("the approval decision reads and never writes: a gated job's policy, a reply that decides, a reply its policy change cancels, the expiry's", { skip }, async () => {
	const d = await deployment();
	const { double, writes } = approvalReadsOnly(d.approvalStore);
	const decide = (job, host = "host-1") => decideApprovalPickup({ ...job.data, id: job.id }, { store: double, policy: approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath: d.triggersPath, parseTriggers })), host, requireSessionDigest: true });
	const gated = (await KINDS.gatedJob(d)).job;
	assert.equal((await decide(gated)).ok, true);
	const reply = (await KINDS.approvalReply(d)).job;
	const decided = await decide(reply);
	assert.deepEqual([decided.decide?.state, decided.reply?.decision, decided.actor?.kind], ["pending", "approved", "forge"]);
	assert.equal((await decide(reply, "host-2")).refused, "approval-host-mismatch", "the worker's host is asked where one is named");
	d.write(5, ["maxCostUsd"]);
	assert.deepEqual(Object.keys(await decide(reply)).sort(), ["cancel", "refused"]);
	// The request's own expiry job, over a decline the deadline wrote (a store double: the deadline is the store's to write).
	const declined = { ...decided.decide, state: "decided", decision: { decisionId: `expiry-${decided.decide.requestId}`, decision: "declined", actor: { kind: "system", id: "expiry" }, text: "", at: AT } };
	const expiring = { find: async () => ({ ok: true, request: declined }), read: double.read };
	d.write(5, []);
	const expiryJob = { ...reply.data, id: `approval-expiry-${declined.requestId}`, trigger: { ...reply.data.trigger, deliveryId: `expiry-${declined.requestId}` } };
	assert.equal((await decideApprovalPickup(expiryJob, { store: expiring, policy: approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath: d.triggersPath, parseTriggers })), host: "host-1", requireSessionDigest: true })).expiry?.requestId, declined.requestId);
	assert.equal((await decideApprovalPickup({ ...reply.data, id: reply.id }, { store: expiring, policy: approvalPolicyOf(makeCheckApprovalPolicy({ triggersPath: d.triggersPath, parseTriggers })), host: "host-1", requireSessionDigest: true })).expired?.requestId, declined.requestId);
	assert.deepEqual(writes, [], "no write was asked for");
	assert.equal((await d.approvalStore.read(decided.decide.requestId)).request.state, "pending", "the request is as it was parked");
});

test("the gates hand the approval check the store's find and read alone, and judge what they cannot read as unknown", async () => {
	const seen = [];
	const store = {
		find: async function find() { seen.push(Object.keys(this).sort()); return { ok: true, request: null }; },
		read: async function read() { seen.push(Object.keys(this).sort()); return { ok: true, request: null }; },
		...Object.fromEntries(APPROVAL_WRITES.map((name) => [name, async () => { throw new Error(`${name} is a write`); }])),
	};
	const dir = tempDir("pickup-file-gates-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileText(LIVE()));
	const gated = { kind: "forgejo", repo: "org/r", target: { type: "issue", number: 5 }, flow: "deploy", resume: true, awaitInput: true, gates: [...GATES], maxCostUsd: 1, trigger: { event: "issues", action: "labeled", deliveryId: "fj-5", sender: { id: 7 }, matched: { index: 5, type: "label", label: "pi:gate" } } };
	const at = { queueJobId: "fj-5", queuedAt: AT };
	const gates = (over = {}) => makePickupFileGates({ triggersPath, allowedModels: null, now: () => AT, ...over });
	assert.deepEqual(await gates({ approvalStore: store })(gated, at), { pass: true });
	for (const keys of seen) assert.deepEqual(keys, ["find", "read"]);
	assert.ok(seen.length >= 1);
	// No store, a store that does not answer: not judged. A resumed job on an item with a pending request it does not
	// name ends at the approval check, for no reason of the file's.
	assert.deepEqual(await gates()(gated, at), { unknown: true });
	assert.deepEqual(await gates({ approvalStore: { find: async () => ({ error: "ECONNRESET" }), read: async () => ({ error: "ECONNRESET" }) } })(gated, at), { unknown: true });
	const pending = { requestId: "r".repeat(64), runId: "fj-park", host: "host-1", sessionDigest: "d".repeat(64), state: "pending", action: GATES[0], configDigest: approvalConfigDigest(loaded(5).run), resumeJob: gated };
	assert.deepEqual(await gates({ approvalStore: { find: async () => ({ ok: true, request: pending }), read: async () => ({ ok: true, request: pending }) } })(gated, at), { settled: true, gate: "approval" });
	// A file the merge permission or the endpoint grant cannot read is retried by the worker: unknown here.
	const eio = { readFileSync: () => { throw Object.assign(new Error("private"), { code: "EIO" }); }, statSync: () => { throw Object.assign(new Error("private"), { code: "EIO" }); } };
	const merging = { kind: "github", repo: "org/r", target: item(6), flow: "land", mayMerge: true, mayMergePolicy: mergePolicyDigest(loaded(6)), trigger: { event: "pull_request", action: "labeled", deliveryId: "pr-6", matched: { index: 6, type: "label", label: "pi:merge" } } };
	assert.deepEqual(await gates({ fs: eio })(merging, at), { unknown: true });
	const granted = { kind: "github", repo: "org/r", target: { type: "issue", number: 8 }, flow: "bench", privateEndpoints: ["dev-board"], trigger: { event: "issues", action: "labeled", deliveryId: "hil-8", matched: { index: 8, type: "label", label: "pi:hil" } } };
	assert.deepEqual(await gates({ fs: eio })(granted, at), { unknown: true });
	// A malformed merge half is the job's own: the worker ends it at the merge check, not for the file.
	assert.deepEqual(await gates()({ ...merging, mayMergePolicy: "not-a-digest" }, at), { settled: true, gate: "merge" });
});

test("a parked approval is this change's to cancel only where the file as it stands keeps it and the proposed one does not", async () => {
	const dir = tempDir("pickup-file-gates-");
	const triggersPath = join(dir, "triggers.json");
	writeFileSync(triggersPath, fileText(LIVE()));
	const proposed = (index, ...edits) => {
		const entries = LIVE();
		for (const edit of edits) EDITS[edit](entries[index].run, entries[index], {});
		const text = fileText(entries);
		return { readFileSync: () => text, statSync: () => ({ mtimeMs: 1, size: text.length }) };
	};
	const resumeJob = { kind: "forgejo", repo: "org/r", target: { type: "issue", number: 5 }, flow: "deploy", resume: true, awaitInput: true, gates: [...GATES], maxCostUsd: 1, trigger: { deliveryId: "fj-5", matched: { index: 5, type: "label", label: "pi:gate" } } };
	const request = { requestId: "r".repeat(64), action: GATES[0], configDigest: approvalConfigDigest(loaded(5).run), resumeJob };
	const judge = (proposedFs, liveFs) => makeParkedApprovalJudge({ triggersPath, proposedFs, ...(liveFs ? { liveFs } : {}) })(request);
	assert.equal(await judge(proposed(5, "maxCostUsd")), "cancels");
	assert.equal(await judge(proposed(5, "model")), "keeps", "a model is not in the approval digest");
	assert.equal(await judge(proposed(5, "maxCostUsd"), proposed(5, "maxCostUsd")), "keeps", "the file as it stands already cancels it");
	assert.equal(await judge(proposed(5, "maxCostUsd"), { readFileSync: () => { throw Object.assign(new Error("private"), { code: "EIO" }); } }), "unknown");
	assert.equal(await judge({ readFileSync: () => JSON.stringify({ version: TRIGGERS_FILE_VERSION + 1, triggers: [] }) }), "unknown", "a newer file is no answer");
});
