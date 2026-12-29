import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createExitWriter } from "../../image/runner/src/exit-line.mjs";
import { ANSWER_DIR, ANSWERED_EVENT, parseAnswerFile, WAITING_EVENT } from "../../image/runner/src/question-wait.mjs";
import { CONTAINER_ANSWER_DIR } from "../src/container-spec.mjs";
import { makeLogSink, waitingLine } from "../src/run-history.mjs";
import { containerEnvOf } from "./helpers/container-env.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Issue #1567 (INT-QUESTION-WAIT-CONTRACT): what the wait does to one attempt's container, with the runner's own writer on the other end of the pipe. */

let mod;
let importError;
try {
	mod = await import("../src/run-container.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`run-container pause tests are REQUIRED here but pi-ai could not import.\n${importError}`);
const skip = mod ? false : `pi-ai not installed (node ${process.version} < 22.19.0); CI runs these`;

const JOB = { kind: "github", repo: "o/r", target: { type: "issue", number: 7 }, provider: "anthropic", model: "m", maxTurns: 5, awaitInput: true };
const WAIT = "ab".repeat(16);
const FACTS = { code: 0, reason: "awaiting-input", turns: 3, askDigest: "c".repeat(64), replaySafe: false };

function attempt({ over = {}, pausing = {}, bag = {}, kills = 0, session = null } = {}) {
	const dir = tempDir("run-container-pause-");
	const jobDir = join(dir, "job-x1");
	mkdirSync(join(jobDir, "session"), { recursive: true });
	mkdirSync(join(jobDir, "ws"));
	writeFileSync(join(jobDir, "session", "current.jsonl"), "");
	const w = { did: [], logs: [], skipped: [], answered: [], answerDir: `${jobDir}.answer` };
	w.waits = new Promise((resolve) => (w.heard = resolve));
	const spawnFn = (_cmd, args, opts) => {
		const c = new EventEmitter();
		Object.assign(c, { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => w.did.push("client-kill") });
		if (args[0] === "run") {
			c.stdin = { on() {}, end: (v) => {
				w.key = String(v).trim();
				w.ready();
			} };
			Object.assign(w, { args, opts, child: c, folderAtStart: existsSync(w.answerDir), answerAtStart: existsSync(join(w.answerDir, "answer.json")) ? readFileSync(join(w.answerDir, "answer.json"), "utf8") : null });
		} else {
			w.did.push(args.join(" "));
			setImmediate(() => {
				c.emit("close", kills);
				if (args[0] === "kill" && kills === 0) w.child.emit("close", 137);
			});
		}
		return c;
	};
	const started = new Promise((resolve) => (w.ready = resolve));
	const verb = (name) => async () => (w.did.push(name), w[`${name}Says`] ?? { ok: true });
	const run = mod.makeRunContainer({ image: "pi-job:x", hostEnv: { ANTHROPIC_API_KEY: "sk-real" }, spawnFn, log: (event, fields) => w.logs.push([event, fields?.reason]), openJobLog: makeLogSink({ logsDir: join(dir, "logs"), enabled: false }), checkpointStopTimeoutMs: 50, ...over });
	w.result = run({
		job: JOB, prepared: { workspace: join(jobDir, "ws"), jobDir, live: { hostDir: join(jobDir, "session") }, ...(session === null ? {} : { session: { hostDir: join(jobDir, "session"), ...session } }) }, name: "pi-job-x1", signal: new AbortController().signal, jobId: "x1", exitAuth: true, binds: true,
		pause: verb("pause"), unpause: verb("unpause"),
		pausing: pausing === null ? null : { expiring: false, onAnswered: (wait) => w.answered.push(wait), onWaiting: (line, box) => w.heard({ line, box }), skipped: (why) => w.skipped.push(why), ...pausing }, ...bag,
	});
	w.result.catch(() => {});
	w.started = Promise.race([started, w.result.then(() => {})]);
	w.started.catch(() => {});
	w.say = (text) => w.child.stdout.emit("data", text);
	w.writer = () => createExitWriter({ jobId: "x1", exit: () => {}, key: w.key, write: (line) => w.say(line) });
	return w;
}

test("issue #1567: the two halves agree on the folder and on the line's event", () => {
	assert.equal(CONTAINER_ANSWER_DIR, ANSWER_DIR);
	assert.deepEqual([WAITING_EVENT, ANSWERED_EVENT], ["waiting", "answered"]);
});

test("issue #1567: a signed waiting line hands over one wait; the container is frozen, answered and thawed in that order, and its own exit is the run's", { skip }, async () => {
	const w = attempt();
	await w.started;
	assert.equal(w.folderAtStart, true);
	assert.ok(w.args.includes(`${w.answerDir}:${ANSWER_DIR}:ro`), "read-only to the job");
	assert.equal(containerEnvOf(w.args, w.opts).PI_QUESTION_PAUSE, "1");
	assert.equal(containerEnvOf(w.args, w.opts).PI_WAKE, undefined);
	const out = w.writer();
	out.writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const { line, box } = await w.waits;
	assert.deepEqual([line.wait, line.facts.turns, line.facts.askDigest], [WAIT, 3, FACTS.askDigest]);
	assert.equal(await box.freeze(), true);
	assert.equal(await box.thaw({ waitedMs: 5, text: "go left", settled: null, last: async () => {
		assert.deepEqual(parseAnswerFile(readFileSync(join(w.answerDir, "answer.json"), "utf8")), { wait: WAIT, waitedMs: 5, text: "go left", settled: null }, "the runner reads what the worker wrote, before anything runs");
		assert.deepEqual(w.did, ["pause"]);
		return w.did.push("last");
	} }), null);
	assert.deepEqual(w.did, ["pause", "last", "unpause"]);
	for (const key of [null, "d".repeat(64)]) createExitWriter({ jobId: "x1", exit: () => {}, key, write: (line) => w.say(line) }).writeAnswered(ANSWERED_EVENT, WAIT);
	assert.deepEqual(w.answered, [], "what the job prints itself says nothing");
	out.writeAnswered(ANSWERED_EVENT, WAIT);
	out.writeAnswered(ANSWERED_EVENT, WAIT);
	assert.deepEqual(w.answered, [WAIT], "said once");
	out.writeExit({ code: 0, reason: "completed", turns: 6 });
	w.child.emit("close", 0);
	const result = await w.result;
	assert.deepEqual([result.code, result.turns, result.askDigest, result.exitAuth], [0, 6, undefined, "verified"]);
	assert.equal(existsSync(w.answerDir), false);
});

test("issue #1634: a run whose container is frozen on its question is no longer said to take no step", { skip }, async () => {
	const said = [];
	const w = attempt({ bag: { activityWatch: { idleMs: 900_000, stallMs: null, keepWallClock: false, why: null }, requestStop: () => {}, noteNoStep: (facts) => said.push(facts) } });
	await w.started;
	w.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const { box } = await w.waits;
	const before = said.filter((facts) => facts === null).length;
	await box.freeze();
	assert.deepEqual([before, said.at(-1)], [0, null]);
	await box.kill({ asleep: false });
	await w.result;
});

test("issue #1567: closed while it waits, the container is killed and never stopped, and the attempt is the run its signed line describes", { skip }, async () => {
	for (const asleep of [false, true]) {
		const w = attempt();
		await w.started;
		w.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
		const { box } = await w.waits;
		await box.freeze();
		await box.kill({ asleep });
		const result = await w.result;
		assert.deepEqual(w.did, ["pause", "kill pi-job-x1"], "a stop's SIGTERM would be the first thing a thaw runs");
		assert.deepEqual([result.code, result.aborted, result.turns, result.exitReason, result.askDigest, result.asleep], [0, false, 3, "awaiting-input", FACTS.askDigest, asleep]);
	}
});

test("issue #1567: a container that ends by itself while frozen ended on its question; one that ends after its thaw ended as it says", { skip }, async () => {
	const w = attempt();
	await w.started;
	w.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const { box } = await w.waits;
	await box.freeze();
	w.child.emit("close", 137);
	assert.deepEqual([(await w.result).code, (await w.result).askDigest], [0, FACTS.askDigest]);
	const later = attempt();
	await later.started;
	later.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const got = await later.waits;
	await got.box.freeze();
	await got.box.thaw({ waitedMs: 1, text: "x", settled: null });
	later.writer().writeAnswered(ANSWERED_EVENT, WAIT);
	later.child.emit("close", 137);
	const settled = await later.result.then((r) => ({ code: r.code, askDigest: r.askDigest }), (error) => ({ reason: error.reason }));
	assert.notEqual(settled.code, 0, "a crash after the answer is a crash");
	assert.equal(settled.askDigest, undefined);
	const between = attempt();
	await between.started;
	between.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const box2 = (await between.waits).box;
	await box2.freeze();
	assert.equal(await box2.thaw({ waitedMs: 1, text: "x", settled: null }), null);
	between.child.emit("close", 137);
	assert.deepEqual([(await between.result).code, (await between.result).askDigest], [0, FACTS.askDigest], "one that never said it read the answer did nothing with it");
});

test("issue #1567: a container that cannot be frozen, answered or thawed says so and runs nothing it was not told", { skip }, async () => {
	const w = attempt();
	await w.started;
	w.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const { box } = await w.waits;
	w.pauseSays = { ok: false, reason: "cgroup" };
	assert.equal(await box.freeze(), false);
	assert.deepEqual(w.skipped, ["venue"], "and the page says that this venue is why");
	w.unpauseSays = { ok: false };
	let last = 0;
	assert.equal(await box.thaw({ waitedMs: 1, text: "x".repeat(300_000), settled: null, last: async () => (last += 1) }), "answer-unwritten");
	assert.equal(last, 0, "nothing is marked as under way for an answer that never landed");
	assert.equal(await box.thaw({ waitedMs: 1, text: "x", settled: null }), "thaw-failed");
	assert.equal(w.did.filter((d) => d === "unpause").length, 2);
	w.writer().writeAnswered(ANSWERED_EVENT, WAIT);
	assert.equal(await box.thaw({ waitedMs: 1, text: "x", settled: null }), null, "a thaw nobody confirmed took, as the run says itself");
	await box.kill();
	await w.result;
});

test("issue #1567: a checkpoint in flight ends before the freeze, and nothing is thawed without good credentials or without the word that its answer is used", { skip }, async () => {
	let done;
	const checkpoint = { close: async () => ({}), exit: async () => ({}), stats: () => ({}), pending: () => new Promise((resolve) => (done = resolve)) };
	const busy = attempt({ over: { openLiveTranscript: () => ({ start() {}, async finish() {}, checkpoint }) } });
	await busy.started;
	busy.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const { box } = await busy.waits;
	const freezing = box.freeze();
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.deepEqual(busy.did, [], "its own freeze would be undone by this one's thaw, or undo it");
	done();
	assert.equal(await freezing, true);
	assert.equal(await box.thaw({ waitedMs: 1, text: "x", settled: null, last: async () => false }), "failed");
	assert.deepEqual(busy.did, ["pause"]);
	await box.kill();
	await busy.result;

	let now = Date.now();
	const lease = { provider: "openai", connectionId: "chatgpt", adapter: "openai-chatgpt", generation: 1, renewable: true, expiresAt: now + 3_600_000, deadlineAt: now + 1_800_000, env: { OPENAI_API_KEY: "opaque.original.access.value" } };
	const spent = attempt({ over: { activityClock: () => now }, pausing: { expiring: true }, bag: { subscriptionAuth: [lease], credentialRefresh: { subscriptions: [lease], extend: async () => null }, activityWatch: { idleMs: 3_600_000, stallMs: null, keepWallClock: true }, requestStop: () => {} } });
	await spent.started;
	spent.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const got = await spent.waits;
	assert.equal(await got.box.freeze(), true);
	now += 1_800_000;
	assert.equal(await got.box.thaw({ waitedMs: 1, text: "x", settled: null, last: async () => assert.fail("nothing is used up for it") }), "credential");
	assert.deepEqual([spent.did, existsSync(join(spent.answerDir, "answer.json"))], [["pause"], false]);
	await got.box.kill();
	await spent.result;
});

test("issue #1567: a line nobody signed, another run's, one said twice and one in pieces: only a whole signed line begins a wait, and once", { skip }, async () => {
	const heard = [];
	const w = attempt({ pausing: { onWaiting: (line, box) => heard.push([line.wait, box]) } });
	await w.started;
	const forged = (key, event = WAITING_EVENT) => {
		let text;
		createExitWriter({ jobId: "x1", exit: () => {}, key, write: (line) => (text = line) }).writeWaiting(event, WAIT, FACTS);
		return text;
	};
	w.say(forged(null));
	w.say(forged("d".repeat(64)));
	w.say(forged(w.key, "exit"));
	w.say(forged(w.key).replace('"turns":3', '"turns":0'));
	assert.equal(heard.length, 0);
	const real = forged(w.key);
	w.say(real.slice(0, 40));
	w.say(real.slice(40, -1));
	assert.equal(heard.length, 0, "not before its last byte");
	w.say("\n");
	w.say(real);
	assert.deepEqual(heard.map(([wait]) => wait), [WAIT]);
	w.say("x".repeat(600_000));
	w.say("\n");
	await heard[0][1].kill();
	await w.result;
});

test("issue #1567: the waiting line is no exit line and no exit line is a wait, and only one that ends on its question is taken", () => {
	const key = "e".repeat(64);
	const lines = [];
	const out = createExitWriter({ jobId: "x", exit: () => {}, key, write: (line) => lines.push(line) });
	out.writeWaiting(WAITING_EVENT, WAIT, FACTS);
	out.writeWaiting(WAITING_EVENT, WAIT, { ...FACTS, reason: "completed" });
	out.writeWaiting(WAITING_EVENT, WAIT, { ...FACTS, code: 2 });
	out.writeWaiting(WAITING_EVENT, "short", FACTS);
	out.writeExit({ code: 0, reason: "awaiting-input", turns: 3 });
	assert.deepEqual(lines.map((line) => waitingLine(line, key) !== null), [true, false, false, false, false]);
	assert.throws(() => out.writeWaiting(WAITING_EVENT, WAIT, FACTS), /ended/);
});

test("issue #1567: where a part is missing nothing waits, the reason is said, and the run is the one of every job before", { skip }, async () => {
	for (const [why, options] of [["venue", { bag: { unpause: undefined } }], ["image", { bag: { exitAuth: false } }], ["credential", { pausing: { expiring: true } }]]) {
		const w = attempt(options);
		if (why !== "image") await w.started;
		else await new Promise((resolve) => setImmediate(resolve));
		assert.deepEqual(w.skipped, [why]);
		assert.equal(w.folderAtStart, false);
		assert.equal(containerEnvOf(w.args, w.opts).PI_QUESTION_PAUSE, undefined);
		w.child.emit("close", 0);
		await w.result.catch(() => {});
	}
	const plain = attempt({ pausing: null });
	await plain.started;
	assert.ok(!plain.args.some((arg) => String(arg).includes(".answer")));
	assert.deepEqual(plain.skipped, []);
	plain.child.emit("close", 0);
	await plain.result.catch(() => {});
});

test("issue #1567: a woken container finds its answer before its first instruction, and is not started where that cannot be", { skip }, async () => {
	const waking = { wait: WAIT, waitedMs: 9, text: "go left", settled: [] };
	const w = attempt({ bag: { waking } });
	await w.started;
	assert.deepEqual(parseAnswerFile(w.answerAtStart), waking);
	const env = containerEnvOf(w.args, w.opts);
	assert.deepEqual([env.PI_QUESTION_PAUSE, env.PI_WAKE], ["1", "1"]);
	w.child.emit("close", 0);
	await w.result.catch(() => {});
	// Issue #1713: what stood in its session before it woke is its run's own, or an earlier run's too where it goes on from a session.
	for (const [resume, priorOf] of [[false, "own"], [true, "either"]]) { // the setting alone finds no session
		let opened = null;
		const again = attempt({ over: { openLiveTranscript: (options) => ((opened = options), { start() {}, finish: async () => {} }) }, bag: { waking, job: { ...JOB, resume: true } }, session: { resume } });
		await again.started;
		assert.equal(opened.priorOf, priorOf);
		again.child.emit("close", 0);
		await again.result.catch(() => {});
	}
	const never = attempt({ bag: { waking: { ...waking, text: "x".repeat(300_000) } } });
	await assert.rejects(never.result, { reason: "container-never-started" });
	const nowhere = attempt({ bag: { waking, unpause: undefined } });
	await assert.rejects(nowhere.result, { reason: "container-never-started" });
	assert.equal(nowhere.args, undefined, "no container");
});

test("issue #1603: what a run has spent is handed over from its signed lines alone, split chunks and all, with or without a question that may wait", { skip }, async () => {
	for (const pausing of [{}, null]) {
		const opened = [], said = [];
		const w = attempt({ pausing, over: { openRunSpent: (args) => (opened.push(args), { said: (amounts) => said.push(amounts.billedMicros) }) }, bag: { job: { ...JOB, maxCostMicros: 5_000_000 } } });
		await w.started;
		assert.deepEqual(opened, [{ runId: "x1", goesOn: false, capMicros: 5_000_000 }]);
		let line = "";
		createExitWriter({ jobId: "x1", exit: () => {}, key: w.key, write: (text) => (line = text) }).writeSpent({ metered: true, cost: 0.25 });
		w.say(line.slice(0, 30));
		w.say(line.slice(30));
		createExitWriter({ jobId: "x1", exit: () => {}, key: "d".repeat(64), write: (text) => w.say(text) }).writeSpent({ metered: true, cost: 9 });
		w.say('{"event":"spent","jobId":"x1","tokens":{"metered":true,"cost":9}}\n');
		assert.deepEqual(said, [250_000]);
		if (pausing !== null) {
			// The line a wait begins with carries the meter too, so a container put to sleep on it leaves nothing unsaid.
			w.writer().writeWaiting(WAITING_EVENT, WAIT, { ...FACTS, tokens: { input: 1, output: 1, total: 2, cost: 0.3, metered: true } });
			await w.waits;
			assert.deepEqual(said, [250_000, 300_000]);
		}
		w.writer().writeExit({ code: 0, reason: "completed", turns: 1 });
		w.child.emit("close", 0);
		assert.equal((await w.result).code, 0);
	}
});

test("issue #1622: the run takes no message from before its question is out until its container works again, and one that could not freeze goes on taking them", { skip }, async () => {
	const armed = (pauseSays) => {
		const said = [];
		const w = attempt({ bag: { job: { ...JOB, steer: true } }, over: {
			openLiveTranscript: () => ({ start() {}, finish: async () => {}, stop: async () => {} }),
			openInboxRelay: () => ({ start: async () => {}, afterBaseline() {}, delivered: async () => {}, stop: async () => {}, pause: async () => void said.push(["pause", [...w.did]]), resume: async () => void said.push(["resume", [...w.did]]) }),
		} });
		w.pauseSays = pauseSays;
		return { w, said };
	};
	const { w, said } = armed();
	await w.started;
	w.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const { box } = await w.waits;
	assert.equal(await box.freeze(), true);
	assert.deepEqual(said, [["pause", ["pause"]]], "said before the freeze answers, so before anything is published");
	assert.equal(await box.thaw({ waitedMs: 5, text: "go left", settled: null, last: async () => true }), null);
	assert.deepEqual(said.at(-1), ["resume", ["pause", "unpause"]]);
	w.child.emit("close", 0);
	await w.result;
	// A run that takes no messages has no relay, and the pickup says it for it.
	const told = [];
	const unarmed = attempt({ pausing: { asks: (on) => void told.push([on, [...unarmed.did]]) } });
	await unarmed.started;
	unarmed.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	const own = (await unarmed.waits).box;
	assert.equal(await own.freeze(), true);
	assert.equal(await own.thaw({ waitedMs: 5, text: "go left", settled: null, last: async () => true }), null);
	assert.deepEqual(told, [[true, ["pause"]], [false, ["pause", "unpause"]]]);
	unarmed.child.emit("close", 0);
	await unarmed.result;
	const stuck = armed({ ok: false });
	await stuck.w.started;
	stuck.w.writer().writeWaiting(WAITING_EVENT, WAIT, FACTS);
	assert.equal(await (await stuck.w.waits).box.freeze(), false);
	assert.deepEqual(stuck.said, []);
	stuck.w.child.emit("close", 0);
	await stuck.w.result;
});
