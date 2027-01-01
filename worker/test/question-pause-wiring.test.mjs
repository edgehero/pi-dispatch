import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { queueKey } from "../src/bullmq-internals.mjs";
import { makeQuestionStore } from "../src/question-record.mjs";
import { makeQuestionRuntime, questionContinuationJobId } from "../src/question-runtime.mjs";
import { makeInFlight } from "../src/scoped-limits.mjs";
import { pickup, questionsOf, skip, until, valkey } from "./helpers/pause-pickup.mjs";

/** Issue #1567 (DES-QUESTION-PAUSE) through the real pickup, processor and host budget: what the worker's own wiring does with a job whose sandbox waits. */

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

test("issue #1567: a worker that is about to restart lets no answer go on, says so, and counts a job as working from the step it took its room in", { skip }, async () => {
	const w = await pickup();
	w.restarting = true;
	await w.waits();
	assert.deepEqual(w.waiting, [true]);
	await w.answer();
	await until("it stands in line", async () => (await w.view()).hold === "restart");
	assert.deepEqual([w.waiting.at(-1), (await w.record()).state], [true, "answered"]);
	w.restarting = false;
	await until("it goes on", () => w.end !== undefined);
	assert.equal(w.waiting.at(-1), false);
	w.end();
	await w.result;
	// It began to restart after the first question about it was answered: asked again in the step that takes the room.
	let asked = 0;
	const late = await pickup({ worker: { wakesHeld: () => (asked += 1) >= 2 } });
	await late.waits();
	await late.answer();
	await until("it stands in line", async () => (await late.view()).hold === "restart");
	assert.deepEqual([late.waiting.includes(false), late.hostBudget.entries()[0].paused], [false, true]);
	late.controller.abort("shutdown");
	await late.result;
});

test("issue #1567: while a canary has the machine an answer waits its turn, and where nobody can say whether one has", { skip }, async () => {
	let busy = async () => false;
	const w = await pickup({ deps: { canaryBusy: () => busy() } });
	await w.waits();
	busy = async () => true;
	await w.answer();
	await until("it stands in line", async () => (await w.view()).state === "turn");
	busy = async () => { throw new Error("down"); };
	await new Promise((resolve) => setTimeout(resolve, 5_500));
	assert.deepEqual([(await w.record()).state, w.did], ["answered", ["start", "freeze"]]);
	busy = async () => false;
	await until("it goes on", () => w.end !== undefined);
	w.end();
	await w.result;
});

test("issue #1567: a limit that was lowered while it waited holds for its answer, as for any job that starts", { skip }, async () => {
	let limits = [];
	const inFlight = makeInFlight();
	const w = await pickup({ worker: { inFlight, scopedLimits: () => limits } });
	await w.waits();
	limits = [{ scope: w.repo, concurrent: 1 }];
	assert.equal(inFlight.tryAcquire(w.repo, 1), true, "another job of its repository runs");
	await w.answer();
	await until("it stands in line", async () => (await w.view()).state === "turn");
	assert.equal(w.end, undefined);
	inFlight.release(w.repo);
	await until("it goes on", () => w.end !== undefined);
	assert.equal(inFlight.tryAcquire(w.repo, 1), false, "and holds the one there is");
	w.end();
	await w.result;
	assert.equal(inFlight.tryAcquire(w.repo, 1), true);
});

test("BY SHAPE: a stop waits for the jobs that gave their slot back, each worker's, once it cancelled them and before it closes", () => {
	const src = readFileSync(new URL("../src/index.mjs", import.meta.url), "utf8").replace(/\/\/[^\n]*/g, "");
	const body = src.slice(src.indexOf("export function createWorker("));
	assert.match(body, /slots = detachableJobs\(worker, [^;]*;\s*detachable\.push\(slots\);/);
	assert.match(body, /w\.cancelAllJobs\?\.\("shutdown"\)[^;]*;\s*await Promise\.all\(detachable\.map\(\(slots\) => slots\.idle\(\)\)\);\s*for \(const w of workers\) await w\.close\(\)/);
});

test("issue #1857: a run that may wait finds an answer another run works on: it waits for nothing, ends, and its question stands behind that answer", { skip }, async () => {
	for (const started of [false, true]) {
		const id = `gh-${randomBytes(6).toString("hex")}`, repo = `org/wiring-${randomBytes(6).toString("hex")}`, enqueued = [];
		const store = makeQuestionStore({ redis: valkey, prefix: questionsOf(id) });
		const runtime = makeQuestionRuntime({ store, host: "h", checkPolicy: () => ({ ok: true }), comment: async () => {}, enqueueContinuation: async (record, fields) => (enqueued.push({ ...fields, id: questionContinuationJobId(record) }), {}) });
		const job = { kind: "github", repo, target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "review", provider: "anthropic", model: "m", awaitInput: true, trigger: { event: "issues", action: "labeled", deliveryId: "d0", sender: { id: 7 }, matched: { index: 0, type: "label", label: "pi:review" } } };
		await runtime.afterRun({ job, runId: "run-1", startedAt: Date.now() - 60_000, handoff: { ask: { key: "way", cue: "decision", options: "free-text", question: "An earlier question?" }, withdraw: [] }, parked: true });
		const { answered } = await runtime.before({ ...job, id: "gh-c-1", flow: "fix", trigger: { deliveryId: "c", sender: { id: 42 }, matched: { type: "comment", phrase: "@pi" }, comment: { body: "@pi yes" } } }, { queuedAt: Date.now() + 1_000 }); // Later than the ask for sure: one written in the same millisecond answers nothing.
		const key = queueKey("pi-jobs", answered.continuation);
		try {
			await valkey.hset(key, { data: "{}" });
			if (started) await runtime.started((await runtime.before(enqueued[0])).continuation);
			await new Promise((resolve) => setTimeout(resolve, 30));
			const w = await pickup({ id, repo });
			const out = await w.result;
			const record = await w.record();
			assert.deepEqual([out.outcome, out.question.generation, record.state, record.text, record.next], ["completed", 2, started ? "claimed" : "answered", "An earlier question?", true]);
			assert.equal((await w.view())?.state, undefined, "and it writes no line where that answer's own sandbox may say that it waits");
		} finally {
			await valkey.del(key);
		}
	}
});
