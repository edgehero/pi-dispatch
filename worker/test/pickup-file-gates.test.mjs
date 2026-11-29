import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeCheckModelSelectionPolicy } from "../src/model-selection-policy.mjs";
import { makePickupFileGates, PICKUP_FILE_GATES, PICKUP_FILE_REFUSALS } from "../src/pickup-file-gates.mjs";
import { makeQuestionStore } from "../src/question-record.mjs";
import { continuationFields, decideQuestionPickup, makeCheckQuestionPolicy, makeQuestionRuntime, questionConfigDigest, questionContinuationJobId } from "../src/question-runtime.mjs";
import { makeCheckWaitSkew } from "../src/triggers-file.mjs";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";
import { modelSelectionRedis } from "./helpers/model-selection-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1140: the pickup checks that read the triggers file, as the trigger edit preview asks them (`makePickupFileGates`),
 * against the real pickup: the model selection and `runJob` of `makeProcessor`, wired with the same check factories over
 * the same proposed file, and the real question runtime and store on the suite's Valkey. For each kind of queued job and
 * each edit, `judge` answers what the worker records: the reason it refuses with, a job it settles at the question check,
 * or a job it runs. Then the order: a job two adjacent gates refuse is recorded by the earlier gate's reason.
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
	await redis.quit();
});

/**
 * The deployment's triggers as the file holds them before any edit: 0 asks in fresh mode, 1 is GitHub's comment rule, 2 is
 * GitLab's comment rule with a random pool, 3 a schedule with a pool, 4 a pooled trigger that asks in fresh mode.
 */
const LIVE = () => [
	{ on: { type: "pull_request", action: ["opened", "synchronize"] }, run: { kind: "github", flow: "review", awaitInput: true } },
	{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
	{ on: { type: "comment", phrase: "@pi" }, run: { kind: "gitlab", flow: "fix", models: [...POOL], modelSelection: structuredClone(RANDOM) } },
	{ on: { type: "cron", id: "nightly", pattern: "0 0 * * *" }, run: { kind: "local", folder: "/p", flow: "tidy", task: "tidy up", models: [...POOL], modelSelection: structuredClone(RANDOM) } },
	{ on: { type: "pull_request", action: ["reopened"] }, run: { kind: "github", flow: "plan", awaitInput: true, models: [...POOL], modelSelection: structuredClone(RANDOM) } },
];

/** The edits, each to one entry's `run`: the card's flow, a narrowing field the skew check covers, the pool, and none. */
const EDITS = {
	none: () => {},
	flow: (run) => { run.flow = "triage"; },
	maxCostUsd: (run) => { run.maxCostUsd = 2; },
	// A candidate taken off a pool, or a pool given to a trigger that had none.
	pool: (run) => {
		if (run.modelSelection) run.modelSelection = { strategy: "random", candidates: [POOL[0]] };
		else Object.assign(run, { models: [...POOL], modelSelection: structuredClone(RANDOM) });
	},
	// A `models` list, judged where the deployment's own list is set.
	models: (run) => { run.models = [...POOL]; },
	// A trigger that stops asking, which the question check reads and the pool and skew checks do not.
	unasked: (run) => { delete run.awaitInput; },
};

const fileText = (entries) => `${JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: entries }, null, 2)}\n`;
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
	// The proposed file: the live entries with `edits` (names of `EDITS`) made to entry `index`.
	const write = (index, ...edits) => {
		const entries = LIVE();
		for (const edit of edits) EDITS[edit](entries[index].run);
		writeFileSync(triggersPath, fileText(entries));
	};
	const judge = (job, allowedModels = null) => makePickupFileGates({ triggersPath, allowedModels, parseTriggers, questionStore: store, now })(job.data, { queueJobId: job.id, queuedAt: job.timestamp });
	const pickup = async (job, allowedModels = null) => {
		const seen = [];
		const processor = makeProcessor({
			redis: modelSelectionRedis(), cancelJob: () => {}, stopContainer: () => {}, now,
			getSettings: () => ({ provider: "openai", model: "gpt-a", maxTurns: 5, dailyCap: 10, concurrency: 3, softHoldPct: null }),
			modelEndpoints: () => [], overlayModels: () => null, recordRun: () => {},
			deps: {
				allowedModels,
				checkModelSelectionPolicy: makeCheckModelSelectionPolicy({ triggersPath, allowedModels }),
				checkWaitSkew: makeCheckWaitSkew({ triggersPath }),
				questionRuntime: makeQuestionRuntime({ store, checkPolicy: makeCheckQuestionPolicy({ triggersPath, parseTriggers }), now, enqueueContinuation: async (record) => ({ jobId: questionContinuationJobId(record) }) }),
				imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "modelPolicy", "modelFailover", "costCap", "awaitInput", "questions"] }),
				now: new Date(now()), checkFailoverCandidate: async () => null, randomInt: (max) => max - 1,
				mintToken: async () => (seen.push("mint"), "token"), isDefaultBranchProtected: async () => true,
				prepareWorkspace: async () => (seen.push("prepare"), { workspaceDir: "/w", jobDir: "/j" }), cleanup: async () => {},
				comment: async () => {}, recordTouch: async () => {}, log: () => {},
				runContainer: async () => (seen.push("container"), { code: 0, aborted: false }),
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
	return { store, repo, triggersPath, write, judge, pickup, ask };
}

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
const FILE_REASONS = Object.values(PICKUP_FILE_REFUSALS).flat();
/** What the real pickup did, in the preview's words: a file reason, a question it settled, a run, or what else it did. */
function workerSaid({ result, ran, thrown, message }) {
	if (thrown) return `held:${thrown}:${message}`;
	if (FILE_REASONS.includes(result.reason)) return result.reason;
	if (QUESTION_SETTLES.includes(result.reason)) return "settled:question";
	if (result.outcome === "completed" && result.reason === undefined && ran) return "run";
	return `other:${result.outcome}:${result.reason}`;
}
const judgeSaid = (said) => (said.pass ? "run" : typeof said.refused === "string" ? said.refused : said.settled ? `settled:${said.gate}` : said.newer ? "held:newer" : "unknown");

/**
 * What each kind meets under each edit of its own trigger. `models` is a `models` list added where the deployment's own
 * list is set: the skew check reads the `models` a job arrived with, never the ones the pickup fills from that list.
 */
const MATRIX = {
	continuation: { none: "run", flow: "question-policy-changed", maxCostUsd: "trigger-skew", pool: "trigger-skew", models: "trigger-skew", unasked: "question-policy-changed" },
	// A pull request trigger's flow is part of who it is, so the pool check refuses the continuation before the question check.
	pooledContinuation: { none: "run", flow: "model-selection-policy-changed", maxCostUsd: "trigger-skew", pool: "model-selection-policy-changed", unasked: "question-policy-changed" },
	forgeAnswer: { none: "settled:question", flow: "settled:question", maxCostUsd: "settled:question", pool: "settled:question", models: "settled:question" },
	forgeNonAnswer: { none: "run", flow: "run", maxCostUsd: "trigger-skew", pool: "trigger-skew", models: "trigger-skew" },
	plainComment: { none: "run", flow: "run", maxCostUsd: "trigger-skew", pool: "trigger-skew", models: "trigger-skew" },
	// A comment rule's job may name another forge trigger's flow, so a flow edit leaves its pool's authority whole.
	pooledAnswer: { none: "settled:question", flow: "settled:question", maxCostUsd: "settled:question", pool: "model-selection-policy-changed" },
	cli: { none: "run", flow: "run", maxCostUsd: "run", pool: "run" },
	schedule: { none: "run", flow: "model-selection-policy-changed", maxCostUsd: "run", pool: "model-selection-policy-changed" },
};

test("the matrix holds every kind of job in line", () => {
	assert.deepEqual(Object.keys(MATRIX).sort(), Object.keys(KINDS).sort());
});

for (const [kind, edits] of Object.entries(MATRIX)) {
	for (const [edit, expected] of Object.entries(edits)) {
		test(`${kind} under a ${edit} edit: the preview's gates answer ${expected}, the reason the real pickup records`, { skip }, async () => {
			const d = await deployment();
			const { index, job } = await KINDS[kind](d);
			const allowedModels = edit === "models" ? [...POOL] : null;
			d.write(index, edit);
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
	d.write(index, "maxCostUsd");
	const previewed = judgeSaid(await d.judge(job));
	const recorded = workerSaid(await d.pickup({ ...job, attemptsMade: 1 }));
	assert.equal(recorded, "settled:question", "what the real pickup records for the retry");
	assert.equal(previewed, recorded, "what the preview's gates say of it");
});

/** For each adjacent pair of the worker's gates, a job and two edits, each of which one gate alone refuses it for. */
const PAIRS = {
	"pool>question": { kind: "pooledContinuation", earlier: "pool", later: "unasked" },
	"question>skew": { kind: "continuation", earlier: "unasked", later: "maxCostUsd" },
};
const GATE_REASON = { pool: "model-selection-policy-changed", question: "question-policy-changed", skew: "trigger-skew" };

test("the drift guard holds every adjacent pair of the worker's gates, in its order, and every gate's refusals", () => {
	assert.deepEqual(Object.keys(PAIRS), PICKUP_FILE_GATES.slice(1).map((gate, i) => `${PICKUP_FILE_GATES[i]}>${gate}`));
	assert.deepEqual(Object.keys(PICKUP_FILE_REFUSALS), [...PICKUP_FILE_GATES]);
	for (const gate of PICKUP_FILE_GATES) assert.ok(PICKUP_FILE_REFUSALS[gate].includes(GATE_REASON[gate]), gate);
});

for (const [pair, { kind, earlier, later }] of Object.entries(PAIRS)) {
	const [first, second] = pair.split(">");
	test(`a job the ${first} and ${second} gates both refuse is recorded by the real pickup as the ${first} gate's reason, and the preview names it so`, { skip }, async () => {
		for (const [edits, gate] of [[[later], second], [[earlier], first], [[earlier, later], first]]) {
			const d = await deployment();
			const { index, job } = await KINDS[kind](d);
			d.write(index, ...edits);
			const previewed = judgeSaid(await d.judge(job));
			const recorded = workerSaid(await d.pickup(job));
			assert.equal(recorded, GATE_REASON[gate], `${edits.join(" and ")}: what the real pickup records`);
			assert.equal(previewed, recorded, `${edits.join(" and ")}: what the preview's gates say of it`);
		}
	});
}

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
	// The deployment's list unread: a pooled job is not judged, a fixed one is.
	assert.deepEqual(await gates({ allowedModels: undefined })(pooled, at), { unknown: true });
	assert.deepEqual(await gates({ allowedModels: undefined })({ ...comment, trigger: { ...comment.trigger, comment: undefined } }, at), { pass: true });
	assert.deepEqual(await gates()(null, at), { unknown: true });
});
