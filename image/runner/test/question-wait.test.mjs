import assert from "node:assert/strict";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AWAIT_INPUT_PAUSE_WORDS, AWAIT_INPUT_TOOL, createAwaitInput } from "../src/await-input.mjs";
import { parseRunnerEnv } from "../src/config.mjs";
import { freshDispatcher } from "../src/env-proxy.mjs";
import { createExitWriter, EXIT_LINE_LOADED_MAX_BYTES, exitLineMac } from "../src/exit-line.mjs";
import { findOrphans } from "../src/recover.mjs";
import { ANSWER_FILE_MAX_BYTES, ANSWERED_EVENT, answerSleptCall, assertPauseReady, createQuestionWait, onlyCallOfItsMessage, parseAnswerFile, readAnswerFile, WAITING_EVENT, WAKE_PROMPT } from "../src/question-wait.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Issue #1567 (INT-QUESTION-WAIT-CONTRACT): the runner's half of a question that waits inside its own call. */
const WAIT = "ab".repeat(16);
const ANSWER = { v: 1, wait: WAIT, waitedMs: 5, text: "go left" };

test("issue #1567: an answer's file is taken whole or not at all, never through a link, and never above its bound", () => {
	assert.deepEqual(parseAnswerFile(JSON.stringify(ANSWER)), { wait: WAIT, waitedMs: 5, text: "go left", settled: null });
	assert.deepEqual(parseAnswerFile(JSON.stringify({ ...ANSWER, settled: [] })).settled, []);
	for (const bad of [{ v: 2 }, { wait: "x" }, { waitedMs: -1 }, { waitedMs: 1.5 }, { text: " " }, { text: 5 }, { settled: {} }]) assert.equal(parseAnswerFile(JSON.stringify({ ...ANSWER, ...bad })), null, JSON.stringify(bad));
	for (const bad of ["", "{", "null", "[]"]) assert.equal(parseAnswerFile(bad), null);
	const dir = tempDir("question-wait-");
	assert.equal(readAnswerFile(dir), null);
	const path = join(dir, "answer.json");
	writeFileSync(path, JSON.stringify(ANSWER));
	assert.equal(readAnswerFile(dir).text, "go left");
	writeFileSync(path, JSON.stringify({ ...ANSWER, text: "x".repeat(ANSWER_FILE_MAX_BYTES) }));
	assert.equal(readAnswerFile(dir), null);
	const linked = tempDir("question-wait-");
	writeFileSync(join(linked, "real"), JSON.stringify(ANSWER));
	symlinkSync(join(linked, "real"), join(linked, "answer.json"));
	assert.equal(readAnswerFile(linked), null);
});

test("issue #1567: a job that may wait has a key to sign with and a folder for its answer, or it refuses before it spends", () => {
	const dir = tempDir("question-wait-");
	assert.doesNotThrow(() => assertPauseReady({ pause: false, exitKey: null, dir: "/nowhere" }));
	assert.doesNotThrow(() => assertPauseReady({ pause: true, exitKey: "k", dir }));
	assert.throws(() => assertPauseReady({ pause: true, exitKey: null, dir }), /no exit key/);
	assert.throws(() => assertPauseReady({ pause: true, exitKey: "k", dir: join(dir, "gone") }), /answer mount/);
	writeFileSync(join(dir, "file"), "");
	assert.throws(() => assertPauseReady({ pause: true, exitKey: "k", dir: join(dir, "file") }), /answer mount/);
	if (process.getuid?.() !== 0) {
		mkdirSync(join(dir, "closed"));
		chmodSync(join(dir, "closed"), 0);
		assert.throws(() => assertPauseReady({ pause: true, exitKey: "k", dir: join(dir, "closed") }), /answer mount/);
		chmodSync(join(dir, "closed"), 0o700);
	}
});

test("issue #1567: the two settings: off when absent, exactly 1 to arm, and refused where a wait could never end", () => {
	const base = { PI_PROVIDER: "anthropic", PI_MODEL: "claude-x", PI_MAX_TURNS: "20" };
	const read = (env) => (({ questionPause, waking }) => ({ questionPause, waking }))(parseRunnerEnv({ ...base, ...env }));
	assert.deepEqual(read({}), { questionPause: false, waking: false });
	const ask = { PI_AWAIT_INPUT: "1", PI_ASK_MODE: "fresh", PI_SESSION_FILE: "/session/current.jsonl" };
	assert.deepEqual(read({ ...ask, PI_QUESTION_PAUSE: "1" }), { questionPause: true, waking: false });
	assert.deepEqual(read({ ...ask, PI_QUESTION_PAUSE: "1", PI_WAKE: "1" }), { questionPause: true, waking: true });
	assert.throws(() => read({ PI_QUESTION_PAUSE: "1" }), /not armed to ask/);
	assert.throws(() => read({ ...ask, PI_QUESTION_PAUSE: "yes" }), /PI_QUESTION_PAUSE/);
	assert.throws(() => read({ ...ask, PI_WAKE: "1" }), /only a job that may wait can have slept/);
	assert.throws(() => read({ ...ask, PI_QUESTION_PAUSE: "1", PI_WAKE: "1", PI_RECOVER: "1", PI_RECOVERING: "1" }), /never both|PI_RECOVER/);
});

/** A wait on a hand-turned clock: `look()` is one poll. */
function waiter(over = {}) {
	const w = { did: [], logs: [], found: null, timers: [] };
	w.q = createQuestionWait({
		announce: (id) => w.did.push(`announce:${id}`), read: () => w.found, said: (id) => w.did.push(`said:${id}`), onWait: () => w.did.push("hold"), onAnswer: ({ waitedMs }) => w.did.push(`release:${waitedMs}`),
		newId: () => WAIT, log: (event, fields) => w.logs.push([event, fields.reason ?? fields.waitedMs ?? fields.code]), setTimer: (fn) => w.timers.push(fn), clearTimer: () => (w.timers = []), ...over,
	});
	w.look = () => w.timers.shift()();
	return w;
}

test("issue #1567: a call that waits hands its question over once, holds the clocks, takes the answer to this very wait and no other, and gives the text back", async () => {
	const w = waiter();
	const done = w.q.wait({ toolCallId: "c" });
	assert.deepEqual([w.did, w.q.state.waiting], [[`announce:${WAIT}`, "hold"], true]);
	w.found = { wait: "cd".repeat(16), waitedMs: 1, text: "an older one", settled: null };
	w.look();
	assert.equal(w.timers.length, 1, "it looks again");
	w.found = { wait: WAIT, waitedMs: 7, text: "go left", settled: null };
	w.look();
	assert.deepEqual(await done, { text: "go left" });
	assert.deepEqual(w.did.slice(2), [`said:${WAIT}`, "release:7"], "that it read it is said before anything goes on with it");
	assert.deepEqual([w.q.state.waits, w.q.state.waiting, w.timers.length], [1, false, 0]);
	const mute = waiter({ said: () => { throw new Error("no line"); } });
	const unsaid = mute.q.wait({ toolCallId: "c" });
	mute.found = w.found;
	mute.look();
	await assert.rejects(unsaid, /no line/, "an answer nobody would know was used is not used");
	assert.deepEqual(mute.did, [`announce:${WAIT}`, "hold"]);
});

test("issue #1567: a call that is not the one thing the run does, or whose question could not be handed over, ends the run as ever and says why", async () => {
	const busy = waiter({ blockedBy: (id) => (id === "c" ? "other-calls" : null) });
	assert.deepEqual(await busy.q.wait({ toolCallId: "c" }), { skipped: "other-calls" });
	const unwritten = waiter({ announce: () => { throw Object.assign(new Error("x"), { code: "ENOSPC" }); } });
	assert.deepEqual(await unwritten.q.wait({ toolCallId: "d" }), { skipped: "file-unwritten" });
	assert.deepEqual([busy.did, unwritten.did, unwritten.q.state.waits], [[], [], 0], "nothing held, nothing announced");
	assert.deepEqual(unwritten.logs, [["question_file_unwritten", "ENOSPC"], ["question_pause_skipped", "file-unwritten"]]);
	const calls = (...ids) => [{ role: "assistant", content: [{ type: "text" }, ...ids.map((id) => ({ type: "toolCall", id }))] }, { role: "toolResult" }];
	assert.deepEqual([onlyCallOfItsMessage(calls("c"), "c"), onlyCallOfItsMessage(calls("c", "d"), "c"), onlyCallOfItsMessage(calls("d"), "c"), onlyCallOfItsMessage(null, "c")], [true, false, false, false]);
});

test("issue #1567: a stopped run stops waiting", async () => {
	const w = waiter();
	const stop = new AbortController();
	const done = w.q.wait({ toolCallId: "c", signal: stop.signal });
	stop.abort();
	await assert.rejects(done, /stopped/);
	assert.deepEqual([w.timers.length, w.q.state.waiting], [0, false]);
	await assert.rejects(waiter().q.wait({ toolCallId: "c", signal: stop.signal }), /stopped/);
});

test("issue #1567: the ask tool waits where it may: answered, the question is behind the run; skipped, it ends as before with the reason", async () => {
	const tool = (pause) => {
		const made = createAwaitInput({ mode: "fresh", pause });
		let spec;
		made.factories[0].factory({ on: () => {}, registerTool: (t) => (spec ??= t) });
		return { spec, state: made.state };
	};
	const args = { question: "Which way?", key: "way" };
	const answered = tool(async () => ({ text: "go left" }));
	assert.ok(answered.spec.description.includes(AWAIT_INPUT_PAUSE_WORDS));
	const result = await answered.spec.execute("c", args);
	assert.deepEqual(result.content, [{ type: "text", text: "go left" }]);
	assert.equal(result.terminate, undefined, "the run goes on");
	assert.deepEqual(answered.state, { called: false, questionRefDigest: null, ask: null, withdraw: [], pauseSkipped: null });
	const skipped = tool(async () => ({ skipped: "other-calls" }));
	const ended = await skipped.spec.execute("c", args);
	assert.equal(ended.terminate, true);
	assert.deepEqual([skipped.state.called, skipped.state.ask.key, skipped.state.pauseSkipped], [true, "way", "other-calls"]);
	const plain = tool(null);
	assert.ok(!plain.spec.description.includes(AWAIT_INPUT_PAUSE_WORDS));
	assert.equal((await plain.spec.execute("c", args)).terminate, true);
});

test("issue #1567: the waiting line is signed with its event inside the signed bytes, keeps the run going, and is refused where it would not be read whole", () => {
	const key = "e".repeat(64);
	const lines = [];
	const mores = [];
	const out = createExitWriter({ key, jobId: "j", write: (line, options) => (lines.push(line), mores.push(options)), exit: () => assert.fail("no exit") });
	out.writeWaiting(WAITING_EVENT, WAIT, { code: 0, reason: "awaiting-input" });
	const { auth, ...body } = JSON.parse(lines[0]);
	assert.deepEqual(body, { event: "waiting", jobId: "j", wait: WAIT, code: 0, reason: "awaiting-input" });
	assert.equal(auth, exitLineMac(key, lines[0].trim().replace(/,"auth":"[0-9a-f]+"/, "")));
	assert.deepEqual(mores, [{ more: true }]);
	assert.equal(out.written(), false);
	assert.throws(() => out.writeWaiting(WAITING_EVENT, WAIT, { why: "x".repeat(9000) }), /does not fit/);
	assert.equal(lines.length, 1);
	out.note({ loaded: { v: 1, overlay: { loaded: ["x".repeat(EXIT_LINE_LOADED_MAX_BYTES)] } } });
	out.writeWaiting(WAITING_EVENT, WAIT, { code: 0, reason: "awaiting-input" });
	assert.ok(Buffer.byteLength(lines[1]) <= EXIT_LINE_LOADED_MAX_BYTES, "what it loaded gives way first");
	assert.equal(JSON.parse(lines[1]).wait, WAIT);
	lines.length = 0;
	out.writeAnswered(ANSWERED_EVENT, WAIT);
	const { auth: mac, ...said } = JSON.parse(lines[0]);
	assert.deepEqual(said, { event: "answered", jobId: "j", wait: WAIT }, "and the line that it read its answer, with nothing of the answer on it");
	assert.equal(mac, exitLineMac(key, lines[0].trim().replace(/,"auth":"[0-9a-f]+"/, "")));
	assert.equal(out.written(), false);
	out.writeExit({ code: 0 });
	assert.throws(() => out.writeWaiting(WAITING_EVENT, WAIT, {}), /ended/);
	assert.throws(() => out.writeAnswered(ANSWERED_EVENT, WAIT), /ended/);
});

test("issue #1567: after a wait the next request opens a new connection, under the same kind of dispatcher, and the old one is closed", () => {
	for (const env of [{}, { NODE_USE_ENV_PROXY: "1" }]) {
		const did = [];
		class Agent {}
		class EnvHttpProxyAgent {}
		let now = { close: async () => did.push("closed") };
		freshDispatcher({ env, loadUndici: () => ({ Agent, EnvHttpProxyAgent, getGlobalDispatcher: () => now, setGlobalDispatcher: (next) => (now = next) }) });
		assert.ok(now instanceof (env.NODE_USE_ENV_PROXY ? EnvHttpProxyAgent : Agent));
		assert.deepEqual(did, ["closed"]);
	}
	let set = 0;
	freshDispatcher({ env: {}, loadUndici: () => ({ Agent: class {}, getGlobalDispatcher: () => ({ close: async () => { throw new Error("busy"); } }), setGlobalDispatcher: () => (set += 1) }) });
	assert.equal(set, 1);
});

test("issue #1567: a run that slept goes on from the one call it waited in, and from nothing else", () => {
	const message = (...names) => ({ role: "assistant", content: names.map((name, i) => ({ type: "toolCall", id: `c${i}`, name, arguments: {} })) });
	const sessionOf = (messages) => ({ session: { agent: { state: { messages } } }, sessionManager: { kept: [], appendMessage(m) { this.kept.push(m); } } });
	const s = sessionOf([message(AWAIT_INPUT_TOOL)]);
	answerSleptCall({ ...s, findOrphans, answer: { text: "go left" }, now: () => 5 });
	const [kept] = s.sessionManager.kept;
	assert.deepEqual([kept.role, kept.toolCallId, kept.content[0].text, kept.isError], ["toolResult", "c0", "go left", false]);
	assert.equal(s.session.agent.state.messages.at(-1), kept);
	for (const [messages, answer] of [[[message("bash")], { text: "x" }], [[message(AWAIT_INPUT_TOOL, "bash")], { text: "x" }], [[{ role: "user", content: "x" }], { text: "x" }], [[message(AWAIT_INPUT_TOOL)], null]]) {
		const bad = sessionOf(messages);
		assert.throws(() => answerSleptCall({ ...bad, findOrphans, answer }), /PI_WAKE/);
		assert.deepEqual(bad.sessionManager.kept, []);
	}
	assert.match(WAKE_PROMPT, /new container/);
});
