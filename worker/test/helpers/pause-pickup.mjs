import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { queueKey } from "../../src/bullmq-internals.mjs";
import { hostBudgetSettings, makeHostBudget } from "../../src/host-budget.mjs";
import { askDigestOf, questionFileText } from "../../src/question-contract.mjs";
import { makePauseBoard } from "../../src/question-pause.mjs";
import { makeQuestionPauseStore } from "../../src/question-pause-store.mjs";
import { makeQuestionStore, questionId } from "../../src/question-record.mjs";
import { makeQuestionRuntime, questionContinuationJobId } from "../../src/question-runtime.mjs";
import { tempDir } from "./temp-dir.mjs";

/**
 * Issue #1567 (DES-QUESTION-PAUSE): one pickup of a job whose sandbox waits, through the real pickup, processor and host budget. The question
 * and the wait are real, on the suite's Valkey; the container is a stand-in that asks, freezes and thaws.
 */
let makeProcessor;
let importError;
try {
	({ makeProcessor } = await import("../../src/index.mjs"));
} catch (error) {
	importError = error;
}
if (!makeProcessor && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`question pause tests are REQUIRED here but the worker could not import.\n${importError}`);
const url = process.env.VALKEY_TEST_URL;
export const skip = !makeProcessor ? `worker dependencies unavailable (node ${process.version}); CI runs these` : url ? false : "VALKEY_TEST_URL not set; the question record needs real Valkey";

/** The suite's Valkey, its first database. */
export function valkeyUrl() {
	const live = new URL(url);
	live.pathname = "/0";
	return live.toString();
}

const PREFIX = `run:question-wiring-${randomBytes(6).toString("hex")}:`;
const SIZE = { memMiB: 1024, cpuCenti: 100 };
const ENTRY = { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "review", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true, pauseHours: 1 } };
export let valkey;
/** A client of the same Valkey at `to`, for a test that stands between. */
export async function clientAt(to) {
	const { makeRedisClient } = await import("../../src/connection.mjs");
	const client = makeRedisClient(to);
	client.on("error", () => {});
	return client;
}
const jobs = [];
/** Where the questions of the pickup `id` are kept, for a world beside it that reads them. */
export const questionsOf = (id) => `${PREFIX}${id}:`;
test.before(async () => {
	if (skip) return;
	valkey = await clientAt(valkeyUrl());
});
test.after(async () => {
	if (!valkey) return;
	for (let cursor = "0", found; ; ) {
		[cursor, found] = await valkey.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await valkey.del(...found);
		if (cursor === "0") break;
	}
	for (const key of jobs) await valkey.del(key);
	await valkey.quit();
});

export const until = async (what, ready) => {
	for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (await ready()) return;
	throw new Error(`never: ${what}`);
};

/**
 * One pickup of a job that asks. `budget: false` is a host whose budget is off. The clock is the real one, moved on by `w.ahead`. `redis` is
 * the Valkey this worker sees, `over` what its store, its pauses or its runtime answer instead, and `w.second` what the container after a sleep
 * does. `councilBack` is its runtime's, `ask` what it asks and `job` its data over the one here, on the item `repo`; `ahead` moves the clock from the start. The job stands in Valkey as BullMQ keeps it, over once this pickup is.
 */
export async function pickup({ budget = true, timeoutMs = 60_000, settings = {}, redis: seen = valkey, over = () => ({}), deps = {}, rule = {}, worker = {}, councilBack = null, repo = `org/wiring-${randomBytes(6).toString("hex")}`, id = `gh-${randomBytes(6).toString("hex")}`, ask = { key: "way", cue: "decision", options: "free-text", question: "Which way?" }, job: more = {}, ahead = 0 } = {}) {
	const w = { ahead, sent: [], settledFor: [], fleet: false, restarting: false, waiting: [], reads: true, did: [], stops: [], left: [], enqueued: [], comments: [], heard: [], second: () => ({ code: 0, aborted: false, exitAuth: "verified", exitReason: null, turns: 2 }), controller: new AbortController(), settings: { provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 1, softHoldPct: null, ...settings } };
	const now = () => Date.now() + w.ahead;
	const queueName = `q-${id}`;
	const store = makeQuestionStore({ redis: seen, now, prefix: questionsOf(id) });
	const pauses = makeQuestionPauseStore({ redis: seen, now });
	// Its trigger as the file has it: what `job` says of a cap or of steering is the trigger's own word.
	const entry = { ...ENTRY, run: { ...ENTRY.run, ...(more.maxCostUsd !== undefined ? { maxCostUsd: more.maxCostUsd } : {}), ...(more.steer !== undefined ? { steer: more.steer } : {}) } };
	const runtimeOf = (of, waits) => makeQuestionRuntime({
		store: of, now, host: "h", pauses: waits, councilBack, checkPolicy: () => ({ ok: true, entry, index: 0 }), comment: async (_job, said) => void w.comments.push(said),
		enqueueContinuation: async (record, fields) => (w.enqueued.push({ ...fields, id: questionContinuationJobId(record) }), { jobId: questionContinuationJobId(record) }),
	});
	Object.assign(store, over({ store, pauses, w }).store);
	Object.assign(pauses, over({ store, pauses, w }).pauses);
	const runtime = runtimeOf(store, pauses);
	// Another worker's eyes, whose Valkey always answers.
	const others = { store: makeQuestionStore({ redis: valkey, now, prefix: questionsOf(id) }), pauses: makeQuestionPauseStore({ redis: valkey, now }) };
	others.runtime = runtimeOf(others.store, others.pauses);
	const kept = new Map();
	const add = (key, by) => (kept.set(key, (kept.get(key) ?? 0) + by), kept.get(key));
	const redis = {
		multi: () => new Proxy({}, { get: (_t, name) => (name === "exec" ? async () => [] : (...args) => (w.sent.push([name, ...args]), redis.multi())) }),
		incr: async (key) => add(key, 1), decr: async (key) => add(key, -1), incrby: async (key, by) => add(key, by), decrby: async (key, by) => add(key, -by),
		expire: async () => 1, get: async (key) => kept.get(key) ?? null, set: async () => "OK", del: async () => 0, eval: async () => [0, 0], zcard: async () => 0,
	};
	const hostBudget = budget ? makeHostBudget({ settings: hostBudgetSettings({ PI_HOST_MEMORY_BUDGET: "4g", PI_HOST_CPU_BUDGET: "4" }, SIZE), jobDefault: SIZE, countLimit: () => 1 }) : null;
	await hostBudget?.ready;
	const data = { kind: "github", repo, target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "review", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "d", sender: { id: 7 }, matched: { index: 0, type: "label", label: "x" } }, ...more };
	const jobDir = tempDir("question-wiring-");
	mkdirSync(join(jobDir, "session"), { recursive: true });
	const board = makePauseBoard();
	const processor = makeProcessor({
		redis, now, hostBudget, timeoutMs, abortGraceMs: 50, getSettings: () => ({ ...w.settings }),
		leaveSlot: (jobId) => void w.left.push(jobId),
		cancelJob: (_id, reason) => w.controller.abort(reason),
		stopContainer: async (name) => void w.stops.push(name),
		leftSlotWaits: (_id, waits) => void w.waiting.push(waits), wakesHeld: () => w.restarting,
		...worker,
		deps: {
			log: () => {}, now: new Date(), comment: async () => {}, cleanup: async () => {}, collectChain: async () => ({ enqueued: 0, refused: 0 }),
			mintToken: async () => "tok", isDefaultBranchProtected: async () => true,
			imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "questionPause"] }),
			prepareWorkspace: async () => ({ workspaceDir: join(jobDir, "ws"), workspace: join(jobDir, "ws"), jobDir, live: { hostDir: join(jobDir, "session") }, requestForge: { kind: "github", host: "github.com" } }),
			questionRuntime: runtime,
			questionPauses: { find: () => ({ hours: 1, locks: {}, ...rule }), store: pauses, board, fleetPaused: async () => w.fleet, tip: async () => null, moved: async () => undefined },
			runContainer: ({ prepared, pausing, waking = null }) => {
				if (waking !== null) {
					w.did.push("start:woken");
					return Promise.resolve().then(() => w.second({ reads: () => (w.heard.push(waking.text), pausing.onAnswered(waking.wait)) }));
				}
				const text = questionFileText({ ask, withdraw: [] });
				writeFileSync(join(prepared.live.hostDir, "question.json"), text);
				const facts = { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", turns: 1, askDigest: askDigestOf(text) };
				w.did.push("start");
				if (!pausing) return Promise.resolve(facts);
				return new Promise((resolve) => pausing.onWaiting({ wait: "a".repeat(32), facts }, {
					freeze: async () => (w.did.push("freeze"), true),
					thaw: async ({ last, text: told, settled }) => {
						if (w.thaw !== undefined && w.thaw !== "thaw-failed") return w.thaw;
						if (!(await last())) return "failed";
						w.did.push("thaw");
						w.settledFor.push(settled);
						if (w.thaw !== undefined) return w.thaw;
						w.read = () => (w.heard.push(told), pausing.onAnswered("a".repeat(32)));
						if (w.reads) w.read();
						w.end = (over = {}) => resolve({ code: 0, aborted: false, exitAuth: "verified", exitReason: null, turns: 2, ...over });
						return null;
					},
					kill: async ({ asleep = false } = {}) => void (w.did.push(asleep ? "sleep" : "kill"), resolve({ ...facts, asleep })),
				}));
			},
			...deps,
		},
	});
	w.id = questionId({ ...data, key: ask.key });
	w.hostBudget = hostBudget;
	Object.assign(w, { board, runId: null, others, repo });
	w.record = async () => (await others.store.read(w.id)).record;
	w.view = () => others.pauses.read(w.id);
	w.waits = () => until("it waits", async () => (await w.view())?.state === "paused" && w.left.length === 1);
	w.answer = (body = "go left") => others.runtime.before({ ...data, id: `gh-c-${randomBytes(4).toString("hex")}`, flow: "fix", trigger: { event: "issue_comment", action: "created", deliveryId: "c", sender: { id: 42 }, matched: { type: "comment", phrase: "@pi" }, comment: { body: `@pi ${body}` } } }, { queuedAt: now() });
	/** The run queued for its answer, picked up now. */
	w.queued = () => others.runtime.before(w.enqueued.at(-1), {});
	const key = queueKey(queueName, id);
	jobs.push(key);
	await valkey.hset(key, "name", "github");
	w.over = () => valkey.hset(key, "finishedOn", String(Date.now()));
	const job = { id, name: "github", queueName, attemptsMade: 0, opts: { attempts: 1 }, timestamp: Date.now(), data, getState: async () => "active", moveToDelayed: async () => {} };
	w.result = processor(job, "token", w.controller.signal);
	w.job = job;
	w.result = w.result.finally(w.over);
	w.result.catch(() => {});
	return w;
}
