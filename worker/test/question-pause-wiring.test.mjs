import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hostBudgetSettings, makeHostBudget } from "../src/host-budget.mjs";
import { askDigestOf, questionFileText } from "../src/question-contract.mjs";
import { makePauseBoard } from "../src/question-pause.mjs";
import { makeQuestionPauseStore } from "../src/question-pause-store.mjs";
import { makeQuestionStore, questionId } from "../src/question-record.mjs";
import { makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1567 (DES-QUESTION-PAUSE) through the real pickup, processor and host budget: what the worker's own wiring does with a job whose
 * sandbox waits. The question and the wait are real, on the suite's Valkey; the container is a stand-in that asks, freezes and thaws.
 */
let makeProcessor;
let importError;
try {
	({ makeProcessor } = await import("../src/index.mjs"));
} catch (error) {
	importError = error;
}
if (!makeProcessor && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`question pause wiring tests are REQUIRED here but the worker could not import.\n${importError}`);
const url = process.env.VALKEY_TEST_URL;
const skip = !makeProcessor ? `worker dependencies unavailable (node ${process.version}); CI runs these` : url ? false : "VALKEY_TEST_URL not set; the question record needs real Valkey";

const PREFIX = `run:question-wiring-${randomBytes(6).toString("hex")}:`;
const SIZE = { memMiB: 1024, cpuCenti: 100 };
const ENTRY = { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "review", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true, pauseHours: 1 } };
let valkey;
test.before(async () => {
	if (skip) return;
	const { makeRedisClient } = await import("../src/connection.mjs");
	const live = new URL(url);
	live.pathname = "/0";
	valkey = makeRedisClient(live.toString());
	valkey.on("error", () => {});
});
test.after(async () => {
	if (!valkey) return;
	for (let cursor = "0", found; ; ) {
		[cursor, found] = await valkey.scan(cursor, "MATCH", `${PREFIX}*`, "COUNT", 500);
		if (found.length) await valkey.del(...found);
		if (cursor === "0") break;
	}
	await valkey.quit();
});

const until = async (what, ready) => {
	for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 20))) if (await ready()) return;
	throw new Error(`never: ${what}`);
};

/** One pickup of a job that asks. `budget: false` is a host whose budget is off. The clock is the real one, moved on by `w.ahead`. */
async function pickup({ budget = true, timeoutMs = 60_000, settings = {} } = {}) {
	const repo = `org/wiring-${randomBytes(6).toString("hex")}`;
	const id = `gh-${randomBytes(6).toString("hex")}`;
	const w = { ahead: 0, did: [], stops: [], left: [], enqueued: [], controller: new AbortController(), settings: { provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 1, softHoldPct: null, ...settings } };
	const now = () => Date.now() + w.ahead;
	const store = makeQuestionStore({ redis: valkey, now, prefix: PREFIX });
	const pauses = makeQuestionPauseStore({ redis: valkey, now });
	const runtime = makeQuestionRuntime({
		store, now, host: "h", pauses, checkPolicy: () => ({ ok: true, entry: ENTRY, index: 0 }), comment: async () => {},
		enqueueContinuation: async (record, fields) => (w.enqueued.push(fields), { jobId: questionContinuationJobId(record) }),
	});
	const kept = new Map();
	const add = (key, by) => (kept.set(key, (kept.get(key) ?? 0) + by), kept.get(key));
	const redis = {
		multi: () => new Proxy({}, { get: (_t, name) => (name === "exec" ? async () => [] : () => redis.multi()) }),
		incr: async (key) => add(key, 1), decr: async (key) => add(key, -1), incrby: async (key, by) => add(key, by), decrby: async (key, by) => add(key, -by),
		expire: async () => 1, get: async (key) => kept.get(key) ?? null, set: async () => "OK", del: async () => 0, eval: async () => [0, 0], zcard: async () => 0,
	};
	const hostBudget = budget ? makeHostBudget({ settings: hostBudgetSettings({ PI_HOST_MEMORY_BUDGET: "4g", PI_HOST_CPU_BUDGET: "4" }, SIZE), jobDefault: SIZE, countLimit: () => 1 }) : null;
	await hostBudget?.ready;
	const data = { kind: "github", repo, target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "review", provider: "anthropic", model: "m", maxTurns: 20, awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "d", sender: { id: 7 }, matched: { index: 0, type: "label", label: "x" } } };
	const jobDir = tempDir("question-wiring-");
	mkdirSync(join(jobDir, "session"), { recursive: true });
	const processor = makeProcessor({
		redis, now, hostBudget, timeoutMs, abortGraceMs: 50, getSettings: () => ({ ...w.settings }),
		leaveSlot: (jobId) => void w.left.push(jobId),
		cancelJob: (_id, reason) => w.controller.abort(reason),
		stopContainer: async (name) => void w.stops.push(name),
		deps: {
			log: () => {}, now: new Date(), comment: async () => {}, cleanup: async () => {}, collectChain: async () => ({ enqueued: 0, refused: 0 }),
			mintToken: async () => "tok", isDefaultBranchProtected: async () => true,
			imagePreflight: async () => ({ ok: true, piVersion: "1.7.0", capabilities: ["exitAuth", "awaitInput", "questions", "questionPause"] }),
			prepareWorkspace: async () => ({ workspaceDir: join(jobDir, "ws"), workspace: join(jobDir, "ws"), jobDir, live: { hostDir: join(jobDir, "session") } }),
			questionRuntime: runtime,
			questionPauses: { find: () => ({ hours: 1, locks: {} }), store: pauses, board: makePauseBoard(), tip: async () => null, moved: async () => undefined },
			runContainer: ({ prepared, pausing }) => {
				const text = questionFileText({ ask: { key: "way", cue: "decision", options: "free-text", question: "Which way?" }, withdraw: [] });
				writeFileSync(join(prepared.live.hostDir, "question.json"), text);
				const facts = { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", turns: 1, askDigest: askDigestOf(text) };
				w.did.push("start");
				if (!pausing) return Promise.resolve(facts);
				return new Promise((resolve) => pausing.onWaiting({ wait: "a".repeat(32), facts }, {
					freeze: async () => (w.did.push("freeze"), true),
					thaw: async ({ last }) => {
						if (!(await last())) return "failed";
						w.did.push("thaw");
						w.end = (over = {}) => resolve({ code: 0, aborted: false, exitAuth: "verified", exitReason: null, turns: 2, ...over });
						return null;
					},
					kill: async () => void (w.did.push("kill"), resolve(facts)),
				}));
			},
		},
	});
	w.id = questionId({ ...data, key: "way" });
	w.hostBudget = hostBudget;
	w.record = async () => (await store.read(w.id)).record;
	w.view = () => pauses.read(w.id);
	w.waits = () => until("it waits", async () => (await w.view())?.state === "paused" && w.left.length === 1);
	w.answer = () => runtime.before({ ...data, id: `gh-c-${randomBytes(4).toString("hex")}`, flow: "fix", trigger: { event: "issue_comment", action: "created", deliveryId: "c", sender: { id: 42 }, matched: { type: "comment", phrase: "@pi" }, comment: { body: "@pi go left" } } }, { queuedAt: now() });
	const job = { id, name: "github", queueName: "q", attemptsMade: 0, opts: { attempts: 1 }, timestamp: Date.now(), data, getState: async () => "active", moveToDelayed: async () => {} };
	w.result = processor(job, "token", w.controller.signal);
	w.result.catch(() => {});
	return w;
}

test("issue #1567: a job that waits gives its slot back, holds no place in the host's count and is not run out by its own clocks, and its answer sends the same run on", { skip }, async () => {
	const w = await pickup({ timeoutMs: 2_000 });
	await w.waits();
	assert.equal(w.hostBudget.entries()[0].paused, true);
	await new Promise((resolve) => setTimeout(resolve, 2_500));
	assert.equal(w.controller.signal.aborted, false, "the time it waits is none of its own");
	assert.equal((await w.answer()).answered.record.state, "answered");
	await until("it goes on", () => w.end !== undefined);
	assert.notEqual(w.hostBudget.entries()[0].paused, true);
	w.end();
	const out = await w.result;
	assert.deepEqual([out.outcome, out.turns, w.did], ["completed", 2, ["start", "freeze", "thaw"]]);
	assert.equal((await w.view()).state, "woken");
});

test("issue #1567: the clocks go on from where they stood, so a run that hangs after its answer is ended", { skip }, async () => {
	const w = await pickup({ timeoutMs: 2_500 });
	await w.waits();
	await w.answer();
	await until("it goes on", () => w.end !== undefined);
	await until("its time limit ends it", () => w.controller.signal.aborted);
	assert.equal(w.stops.length, 1, "it runs, so it is asked to stop");
	w.end({ code: 137, aborted: true });
	await w.result.catch(() => {});
});

test("issue #1567: a cancel or a stop while it is frozen kills it and never asks it to stop, and its question stays open", { skip }, async () => {
	const w = await pickup();
	await w.waits();
	w.controller.abort("shutdown");
	await w.result;
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual([w.did, w.stops], [["start", "freeze", "kill"], []]);
	assert.deepEqual([(await w.record()).state, (await w.view()).why], ["open", "stopped"]);
});

test("issue #1567: a cap that changed while it waited is judged by the answer's own run: this one is closed, and the answer is there for that one", { skip }, async () => {
	const w = await pickup();
	await w.waits();
	w.settings.dailyTokenCap = 5;
	await w.answer();
	assert.equal((await w.result).outcome, "completed");
	assert.deepEqual([w.did, (await w.view()).why, (await w.record()).state, w.enqueued.length], [["start", "freeze", "kill"], "settings", "answered", 1]);
});

test("issue #1567: on a host that counts nothing a sandbox does not wait, and the page says so", { skip }, async () => {
	const w = await pickup({ budget: false });
	assert.equal((await w.result).outcome, "completed");
	assert.deepEqual([w.did, w.left], [["start"], []]);
	const view = await w.view();
	assert.deepEqual([view.state, view.why, (await w.record()).state], ["none", "host", "open"]);
});

test("BY SHAPE: a stop waits for the jobs that gave their slot back, each worker's, once it cancelled them and before it closes", () => {
	const src = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8").replace(/\/\/[^\n]*/g, "");
	const body = src.slice(src.indexOf("export function createWorker("));
	assert.match(body, /slots = detachableJobs\(worker, [^;]*;\s*detachable\.push\(slots\);/);
	assert.match(body, /w\.cancelAllJobs\?\.\("shutdown"\)[^;]*;\s*await Promise\.all\(detachable\.map\(\(slots\) => slots\.idle\(\)\)\);\s*for \(const w of workers\) await w\.close\(\)/);
});
