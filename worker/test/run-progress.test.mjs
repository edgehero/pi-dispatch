import assert from "node:assert/strict";
import { test } from "node:test";
import {
	COMMENT_ID_RE,
	PROGRESS_HEARTBEAT_MS,
	PROGRESS_ID_MAX,
	PROGRESS_KEY_PREFIX,
	PROGRESS_MAX_BYTES,
	PROGRESS_OPEN_MAX,
	PROGRESS_PHASES_MAX,
	PROGRESS_RECENT_MAX,
	PROGRESS_RUNNING_MAX,
	makeProgress,
	makeProgressSink,
	makeProgressWriter,
	parseStepsKey,
	PROGRESS_NOTE_MAX,
	progressKeyFor,
	recordToolOf,
	serializeProgress,
	STEPS_KEY_MAX_BYTES,
	STEPS_KEY_VERSION,
	stepsKeyFor,
} from "../src/run-progress.mjs";
import { makeRedactor } from "../src/redact-secrets.mjs";
import { PROGRESS_RECORD_TOOLS, buildRecord, recordedProgress } from "../src/run-history.mjs";
import { makeStatusCommenter } from "../src/status-comment.mjs";

// Issue #644: the progress reducer, fed pi 1.2.0-shaped session entries (pi-agent-core dist/agent-loop.js
// `createToolResultMessage`: a toolResult carries toolCallId, toolName, isError and, when the tool ran, durationMs).
// The key writer against a real Valkey is in live-transcript.test.mjs, which owns database 14.

const T0 = Date.parse("2026-10-16T10:00:00.000Z");
const clock = (start = T0) => {
	let t = start;
	const now = () => t;
	now.advance = (ms) => (t += ms);
	return now;
};
const call = (id, name, args = {}) => ({ type: "toolCall", id, name, arguments: args });
const asst = (...calls) => ({ type: "message", message: { role: "assistant", content: [{ type: "text", text: "thinking aloud" }, ...calls], stopReason: calls.length ? "toolUse" : "stop" } });
const result = (id, name, { isError = false, durationMs } = {}) => ({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text: "out" }], isError, ...(durationMs === undefined ? {} : { durationMs }) } });

test("the key and the constants readers share (#644)", () => {
	assert.equal(PROGRESS_KEY_PREFIX, "run:progress:");
	assert.equal(progressKeyFor("repeat:abc:17"), "run:progress:repeat_abc_17");
	assert.equal(PROGRESS_MAX_BYTES, 16 * 1024);
	assert.deepEqual([PROGRESS_OPEN_MAX, PROGRESS_RECENT_MAX, PROGRESS_RUNNING_MAX, PROGRESS_PHASES_MAX], [256, 20, 8, 32]);
	assert.ok(COMMENT_ID_RE.test("123:456") && !COMMENT_ID_RE.test("a b") && !COMMENT_ID_RE.test(""));
	assert.deepEqual([...PROGRESS_RECORD_TOOLS], ["read", "bash", "edit", "write", "grep", "find", "ls", "await_human_input", "report_progress"]);
	assert.equal(recordToolOf("bash"), "bash");
	assert.equal(recordToolOf("Bash"), "other");
	assert.equal(recordToolOf({ toString: () => "bash" }), "other", "compared, never coerced");
});

test("turns and steps: one turn per assistant message, a step per call, closed by its result (#644)", () => {
	const now = clock();
	const p = makeProgress({ jobId: "j", now });
	p.consume({ type: "session", id: "s" }, T0);
	p.consume(asst(), T0 + 1);
	p.consume(asst(call("a", "read", { path: "x" })), T0 + 2);
	let s = p.snapshot();
	assert.equal(s.turn, 2);
	assert.deepEqual(s.running, [{ tool: "read", since: T0 + 2 }]);
	p.consume(result("a", "read", { durationMs: 40 }), T0 + 50);
	p.consume(asst(call("b", "bash")), T0 + 60);
	p.consume(result("b", "bash", { isError: true, durationMs: 7 }), T0 + 70);
	s = p.snapshot();
	assert.deepEqual([s.v, s.turn, s.steps, s.failed, s.interrupted, s.ended, s.outcome, s.prior, s.phase, s.note], [1, 3, 2, 1, 0, false, null, null, null, null]);
	assert.deepEqual(s.running, []);
	assert.deepEqual(s.recent, [
		{ tool: "read", status: "ok", durationMs: 40, at: T0 + 50 },
		{ tool: "bash", status: "error", durationMs: 7, at: T0 + 70 },
	]);
	assert.equal(s.startedAt, T0);
	assert.deepEqual(p.summary(), { turns: 3, steps: 2, failed: 1, toolMs: 47, longestStepMs: 40, tools: { read: 1, bash: 1 } });
});

test("a parallel batch: durations come from durationMs, never from the results' shared timestamp (#644)", () => {
	const p = makeProgress({ now: clock() });
	p.consume(asst(call("1", "read"), call("2", "grep"), call("3", "bash")), T0);
	assert.equal(p.snapshot().running.length, 3);
	// pi saves the whole batch's results together, after the slowest one.
	for (const [id, name, ms] of [["1", "read", 5], ["2", "grep", 9], ["3", "bash", 3000]]) p.consume(result(id, name, { durationMs: ms }), T0 + 3001);
	const s = p.snapshot();
	assert.deepEqual(s.recent.map((r) => r.durationMs), [5, 9, 3000]);
	assert.deepEqual(p.summary(), { turns: 1, steps: 3, toolMs: 3014, longestStepMs: 3000, tools: { read: 1, bash: 1, grep: 1 } });
});

test("a result with no durationMs (failed before it ran) has a null duration, and junk durations count as none (#644)", () => {
	const p = makeProgress({ now: clock() });
	p.consume(asst(call("1", "nope"), call("2", "read"), call("3", "read")), T0);
	p.consume(result("1", "nope", { isError: true }), T0 + 1);
	p.consume(result("2", "read", { durationMs: -5 }), T0 + 1);
	p.consume(result("3", "read", { durationMs: "9" }), T0 + 1);
	assert.deepEqual(p.snapshot().recent.map((r) => r.durationMs), [null, null, null]);
	assert.deepEqual(p.summary(), { turns: 1, steps: 3, failed: 1, tools: { read: 2, other: 1 } });
});

test("an unknown or hostile tool name shows as ?, counts as other, and a name redaction would change is ? too (#644)", () => {
	const token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
	const p = makeProgress({ now: clock(), redact: makeRedactor({ values: [token] }) });
	p.consume(asst(call("1", "<script>x</script>"), call("2", token), call("3", "my_tool"), call("4", 42)), T0);
	assert.deepEqual(p.snapshot().running.map((r) => r.tool), ["?", "?", "my_tool", "?"]);
	for (const id of ["1", "2", "3", "4"]) p.consume(result(id, "x", { durationMs: 1 }), T0 + 1);
	assert.deepEqual(p.summary().tools, { other: 4 });
	assert.ok(!JSON.stringify(p.snapshot()).includes(token));
});

test("duplicate and unknown result ids, and a reused call id, are anomalies and change nothing (#644)", () => {
	const p = makeProgress({ now: clock() });
	p.consume(asst(call("1", "read")), T0);
	p.consume(result("1", "read", { durationMs: 1 }), T0 + 1);
	const before = JSON.stringify(p.snapshot());
	p.consume(result("1", "read", { durationMs: 99 }), T0 + 2); // duplicate
	p.consume(result("zz", "bash", { durationMs: 99 }), T0 + 2); // unknown
	p.consume({ type: "message", message: { role: "toolResult", toolName: "read" } }, T0 + 2); // no id
	assert.equal(JSON.stringify(p.snapshot()), before);
	p.consume(asst(call("2", "read"), call("2", "bash"), call("", "ls")), T0 + 3);
	assert.deepEqual(p.snapshot().running.map((r) => r.tool), ["read"], "the second call with the same id is not opened");
	assert.equal(p.stats().anomalies, 5);
	assert.equal(p.summary().steps, 1);
});

test("open steps at the end are interrupted; nothing is consumed after the end (#644)", () => {
	const now = clock();
	const p = makeProgress({ now });
	p.consume(asst(call("1", "bash"), call("2", "read")), T0);
	p.consume(result("2", "read", { durationMs: 3 }), T0 + 5);
	now.advance(1000);
	const s = p.finalSnapshot("policy");
	assert.deepEqual([s.ended, s.outcome, s.interrupted, s.steps, s.running.length], [true, "policy", 1, 1, 0]);
	assert.deepEqual(s.recent.at(-1), { tool: "bash", status: "interrupted", durationMs: null, at: T0 + 1000 });
	p.consume(asst(call("3", "ls")), T0 + 2000);
	assert.equal(p.snapshot().turn, 1, "ignored after the end");
	assert.equal(p.finalSnapshot("completed").outcome, "policy", "the end is taken once");
	assert.deepEqual(p.summary(), { turns: 1, steps: 1, interrupted: 1, toolMs: 3, longestStepMs: 3, longestInterruptedMs: 1000, tools: { read: 1 } }, "interrupted steps are not closed steps in tools");
	assert.equal(makeProgress({ now }).finalSnapshot("weird").outcome, "unknown");
});

test("the resume baseline: prior lines seed prior counts and the phases, never this attempt's counters (#644)", () => {
	const p = makeProgress({ now: clock(), phasesEnabled: true });
	const prior = { prior: true };
	p.consume({ type: "session" }, T0, prior);
	p.consume(asst(call("p1", "report_progress", { phase: "plan", total: 3, done: 1 })), T0, prior);
	p.consume(result("p1", "report_progress", { durationMs: 1 }), T0, prior);
	p.consume(asst(call("p2", "report_progress", { phase: "build" })), T0, prior);
	p.consume(result("p2", "report_progress", { durationMs: 1 }), T0, prior);
	p.consume(asst(call("p3", "bash")), T0, prior); // left open by the earlier run
	let s = p.snapshot();
	assert.deepEqual([s.turn, s.steps, s.running.length], [0, 0, 0], "nothing counted for this attempt");
	assert.deepEqual(s.prior, { turns: 3, steps: 2 });
	assert.deepEqual(s.phases, ["plan", "build"]);
	assert.deepEqual(s.phase, { index: 1, done: null, total: null });
	// This attempt continues the phases.
	p.consume(asst(call("n1", "report_progress", { phase: "plan", done: 3, total: 3 })), T0 + 1);
	p.consume(result("n1", "report_progress", { durationMs: 1 }), T0 + 2);
	p.consume(result("p3", "bash", { durationMs: 1 }), T0 + 3); // the earlier run's open call: unknown here
	s = p.snapshot();
	assert.deepEqual([s.turn, s.steps], [1, 1]);
	assert.deepEqual(s.phase, { index: 0, done: 3, total: 3 });
	assert.equal(p.finalSnapshot("completed").interrupted, 0, "an earlier run's open call is not this attempt's to interrupt");
	assert.deepEqual(p.summary(), { turns: 1, steps: 1, toolMs: 1, longestStepMs: 1, phasesDeclared: 2, lastPhaseIndex: 0, tools: { report_progress: 1 } });
});

test("a call id longer than 128 units is an anomaly: a forged megabyte id pins nothing, live or prior (#644)", () => {
	assert.equal(PROGRESS_ID_MAX, 128);
	const p = makeProgress({ now: clock(), phasesEnabled: true });
	// One line just under a mebibyte, one id filling it: refused, so `open` holds nothing.
	const big = `${"x".repeat(1024 * 1024 - 200)}`;
	const line = JSON.stringify(asst(call(big, "bash")));
	assert.ok(Buffer.byteLength(line) < 1024 * 1024);
	p.consume(JSON.parse(line), T0);
	assert.equal(p.stats().open, 0);
	assert.equal(p.stats().anomalies, 1);
	// The edge: 128 units is a step, 129 is not, and a result naming a long id is an anomaly too.
	p.consume(asst(call("a".repeat(128), "read"), call("b".repeat(129), "read")), T0);
	assert.equal(p.stats().open, 1);
	p.consume(result(big, "bash", { durationMs: 1 }), T0);
	assert.equal(p.stats().anomalies, 3);
	assert.equal(p.summary().steps, undefined);
	// The prior path keeps no long id either: its result finds nothing to apply, so no phase is set.
	const q = makeProgress({ now: clock(), phasesEnabled: true });
	q.consume(asst(call(big, "report_progress", { phase: "plan" })), T0, { prior: true });
	q.consume(result(big, "report_progress", { durationMs: 1 }), T0, { prior: true });
	assert.deepEqual([q.snapshot().phase, q.snapshot().phases, q.snapshot().prior], [null, [], { turns: 1, steps: 1 }]);
});

test("a message that ended in a provider error or an abort opens no steps; an error is not a turn, an abort is (#644)", () => {
	// pi-agent-core's agent loop returns on stopReason "error" or "aborted" before it runs a tool, and an auto-retry asks
	// again with new ids, so the first message's half-streamed calls would read as running for good.
	const now = clock();
	const p = makeProgress({ now, phasesEnabled: true });
	const ended = (stopReason, ...calls) => ({ type: "message", message: { role: "assistant", content: calls, stopReason } });
	p.consume(ended("error", call("c1", "bash")), T0);
	p.consume(asst(call("c2", "bash")), T0 + 1);
	p.consume(result("c2", "bash", { durationMs: 5 }), T0 + 2);
	p.consume(ended("aborted", call("c3", "read"), call("c4", "report_progress", { phase: "x" })), T0 + 3);
	const s = p.snapshot();
	assert.deepEqual([s.turn, s.steps, s.running.length, s.phases.length], [2, 1, 0, 0], "the retry and the abort are turns, the error is not");
	assert.equal(p.stats().anomalies, 3, "each call pi never ran is counted");
	now.advance(60_000);
	assert.equal(p.finalSnapshot("completed").interrupted, 0, "nothing reads as interrupted either");
	// The prior lines count turns the same way, and a report in an errored message is no phase.
	const q = makeProgress({ now: clock(), phasesEnabled: true });
	q.consume(ended("error", call("p1", "report_progress", { phase: "plan" })), T0, { prior: true });
	q.consume(result("p1", "report_progress", { durationMs: 1 }), T0, { prior: true });
	q.consume(asst(), T0, { prior: true });
	assert.deepEqual([q.snapshot().prior, q.snapshot().phase], [{ turns: 1, steps: 1 }, null]);
});

test("a report_progress the runner refused in the prior lines does not set the resumed run's phase (#644)", () => {
	const p = makeProgress({ now: clock(), phasesEnabled: true });
	const prior = { prior: true };
	p.consume(asst(call("p1", "report_progress", { phase: "plan" })), T0, prior);
	p.consume(result("p1", "report_progress", { isError: true, durationMs: 1 }), T0, prior);
	assert.deepEqual([p.snapshot().phase, p.snapshot().phases], [null, []]);
	p.consume(asst(call("p2", "report_progress", { phase: "build" })), T0, prior);
	p.consume(result("p2", "report_progress", { durationMs: 1 }), T0, prior);
	assert.deepEqual([p.snapshot().phase, p.snapshot().phases], [{ index: 0, done: null, total: null }, ["build"]], "an accepted one does");
});

test("longestInterruptedMs: an open step's time from its call to the end, beside toolMs as a sum (#644)", () => {
	const now = clock();
	const p = makeProgress({ now });
	p.consume(asst(call("a", "bash"), call("b", "bash"), call("c", "bash")), T0);
	for (const id of ["a", "b", "c"]) p.consume(result(id, "bash", { durationMs: 60_000 }), T0 + 61_000);
	p.consume(asst(call("h", "bash"), call("i", "read")), T0 + 62_000);
	p.consume(asst(call("j", "ls")), T0 + 100_000);
	now.advance(62_000 + 29 * 60_000);
	p.finalSnapshot("policy");
	const sum = p.summary();
	assert.equal(sum.toolMs, 180_000, "a parallel batch adds each step's duration");
	assert.equal(sum.longestStepMs, 60_000);
	assert.equal(sum.longestInterruptedMs, 29 * 60_000, "the hung step, from its call to the end");
	assert.equal(recordedProgress(sum).longestInterruptedMs, 29 * 60_000, "and the record keeps it");
	assert.equal(recordedProgress({ longestInterruptedMs: 1.5 }).longestInterruptedMs, undefined, "integers only");
	// A forged call time past the end clamps to 0, never a negative.
	const q = makeProgress({ now: clock() });
	q.consume(asst(call("f", "bash")), T0 + 3_600_000);
	q.finalSnapshot("failed");
	assert.equal(q.summary().longestInterruptedMs, undefined);
});

test("a reset keeps the counts seen; replayed lines count nothing except a result closing a step still open (#644)", () => {
	const p = makeProgress({ now: clock(), phasesEnabled: true });
	p.consume(asst(call("1", "read")), T0);
	p.consume(result("1", "read", { durationMs: 2 }), T0 + 1);
	p.consume(asst(call("2", "bash")), T0 + 2);
	p.reset();
	const replay = { prior: false, replay: true };
	p.consume(asst(call("1", "read")), T0, replay);
	p.consume(result("1", "read", { durationMs: 2 }), T0 + 1, replay);
	p.consume(asst(call("2", "bash")), T0 + 2, replay);
	p.consume(asst(call("r", "report_progress", { phase: "x" })), T0 + 2, replay);
	p.consume(result("r", "report_progress", { durationMs: 1 }), T0 + 2, replay);
	p.consume(result("2", "bash", { durationMs: 9 }), T0 + 3, replay); // the open step's result, inside the rewrite
	let s = p.snapshot();
	assert.deepEqual([s.turn, s.steps, s.phases.length, s.prior], [2, 2, 0, null]);
	assert.equal(p.stats().anomalies, 0, "a replayed duplicate is not an anomaly");
	assert.equal(p.stats().resets, 1);
	p.consume(asst(call("3", "ls")), T0 + 4);
	p.consume(result("3", "ls", { durationMs: 1 }), T0 + 5);
	s = p.snapshot();
	assert.deepEqual([s.turn, s.steps], [3, 3], "lines after the rewrite count as usual");
});

test("memory is bounded: 256 open steps, 20 recent, 8 running, 32 phases (#644)", () => {
	const p = makeProgress({ now: clock(), phasesEnabled: true });
	const many = Array.from({ length: PROGRESS_OPEN_MAX + 10 }, (_, i) => call(`c${i}`, "read"));
	p.consume(asst(...many), T0);
	assert.equal(p.stats().open, PROGRESS_OPEN_MAX);
	assert.equal(p.stats().evicted, 10);
	assert.equal(p.snapshot().running.length, PROGRESS_RUNNING_MAX);
	assert.equal(p.snapshot().running.at(-1).since, T0, "newest last");
	p.consume(result("c0", "read", { durationMs: 1 }), T0 + 1);
	assert.equal(p.snapshot().steps, 0, "an evicted step's result is unknown");
	for (let i = 10; i < 50; i += 1) p.consume(result(`c${i}`, "read", { durationMs: i }), T0 + i);
	assert.equal(p.snapshot().recent.length, PROGRESS_RECENT_MAX);
	assert.equal(p.snapshot().recent.at(-1).durationMs, 49, "the newest kept");
	for (let i = 0; i < PROGRESS_PHASES_MAX + 5; i += 1) {
		p.consume(asst(call(`ph${i}`, "report_progress", { phase: `phase ${i}` })), T0);
		p.consume(result(`ph${i}`, "report_progress", { durationMs: 1 }), T0);
	}
	const s = p.snapshot();
	assert.equal(s.phases.length, PROGRESS_PHASES_MAX);
	assert.equal(s.phase.index, PROGRESS_PHASES_MAX - 1, "a new name past the cap leaves the current phase");
	assert.equal(p.stats().phaseRefused, 5);
});

test("phases: ignored without run.progress, applied on an ok result only, and invalid arguments ignored whole (#644)", () => {
	const off = makeProgress({ now: clock(), phasesEnabled: false });
	off.consume(asst(call("1", "report_progress", { phase: "plan" })), T0);
	off.consume(result("1", "report_progress", { durationMs: 1 }), T0);
	assert.deepEqual([off.snapshot().phases, off.snapshot().phase], [[], null]);
	assert.deepEqual(off.summary().tools, { report_progress: 1 }, "still a step");

	const on = makeProgress({ now: clock(), phasesEnabled: true });
	on.consume(asst(call("e", "report_progress", { phase: "plan" })), T0);
	on.consume(result("e", "report_progress", { isError: true, durationMs: 1 }), T0);
	assert.deepEqual(on.snapshot().phases, [], "the runner refused it: an error result is not a report");
	const bad = [
		{ phase: "" },
		{ phase: "   " },
		{ phase: "x".repeat(65) },
		{ phase: 7 },
		{ phase: "a", done: 4, total: 3 },
		{ phase: "a", total: 0 },
		{ phase: "a", done: -1 },
		{ phase: "a", done: 1.5 },
		{ phase: "a", total: 1_000_001 },
		{ phase: "a", note: "n".repeat(201) },
		{ phase: "a", note: 5 },
		"phase=a",
		null,
	];
	bad.forEach((args, i) => {
		on.consume(asst(call(`b${i}`, "report_progress", args)), T0);
		on.consume(result(`b${i}`, "report_progress", { durationMs: 1 }), T0);
	});
	assert.deepEqual(on.snapshot().phases, [], "none of them");
	assert.equal(on.stats().phaseRefused, bad.length);
	on.consume(asst(call("g", "report_progress", { phase: "x".repeat(64), done: 0, total: 1_000_000, note: "half" })), T0);
	assert.deepEqual(on.snapshot().phases, [], "not before its result");
	on.consume(result("g", "report_progress", { durationMs: 1 }), T0);
	assert.deepEqual(on.snapshot().phase, { index: 0, done: 0, total: 1_000_000 });
	assert.equal(on.snapshot().note, "half");
	on.consume(asst(call("h", "report_progress", { phase: "x".repeat(64) })), T0);
	on.consume(result("h", "report_progress", { durationMs: 1 }), T0);
	assert.deepEqual([on.snapshot().phases.length, on.snapshot().note], [1, null], "a known name keeps its index; a report with no note clears it");
});

test("hostile phase text is redacted then escaped and cut, and a secret in a note is redacted (#644)", () => {
	const secret = "sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
	const p = makeProgress({ now: clock(), phasesEnabled: true, redact: makeRedactor({ values: [secret] }) });
	const phase = "ok‮evil\u0007\n<b>";
	p.consume(asst(call("1", "report_progress", { phase, note: `key ${secret} here\u001b[2J` })), T0);
	p.consume(result("1", "report_progress", { durationMs: 1 }), T0);
	const s = p.snapshot();
	assert.equal(s.phases[0], "ok\\u{202E}evil\\u{0007}\\u{000A}<b>");
	assert.ok(!s.note.includes(secret), "redacted");
	assert.ok(!/[\u0000-\u001f‮]/.test(s.note + s.phases[0]), "no control or bidi character survives");
	// A phase of 64 control characters escapes to far more than 64 code points, and is cut whole-escape.
	p.consume(asst(call("2", "report_progress", { phase: "\u0007".repeat(64) })), T0);
	p.consume(result("2", "report_progress", { durationMs: 1 }), T0);
	const cut = p.snapshot().phases[1];
	assert.ok([...cut].length <= 64);
	assert.match(cut, /^(\\u\{0007\})+$/);
	// A redactor that throws: the phase is dropped, never its raw text.
	const throwing = makeProgress({ now: clock(), phasesEnabled: true, redact: () => { throw new Error("x"); } });
	throwing.consume(asst(call("1", "report_progress", { phase: "raw" })), T0);
	throwing.consume(result("1", "report_progress", { durationMs: 1 }), T0);
	assert.deepEqual(throwing.snapshot().phases, []);
	assert.deepEqual(throwing.snapshot().recent.map((r) => r.tool), ["?"], "and the tool name is ? when the redactor throws");
});

test("the serialized snapshot fits 16 KiB: recent first, then phases from the tail, then the note (#644)", () => {
	const big = (n) => "\u{1F600}".repeat(n);
	const snap = {
		v: 1,
		turn: 1,
		steps: 1,
		failed: 0,
		interrupted: 0,
		running: [],
		// Past what the reducer's caps produce, so every cut is reached: serializeProgress is the last bound, not the only one.
		recent: Array.from({ length: 20 }, (_, i) => ({ tool: "x".repeat(400), status: "ok", durationMs: i, at: T0 })),
		phase: { index: 31, done: null, total: null },
		phases: Array.from({ length: 32 }, (_, i) => `${i}${big(200)}`),
		note: big(200),
		prior: null,
		startedAt: T0,
		updatedAt: T0,
		ended: false,
		outcome: null,
		commentId: null,
	};
	const json = serializeProgress(snap);
	assert.ok(Buffer.byteLength(json) <= PROGRESS_MAX_BYTES, `${Buffer.byteLength(json)} bytes`);
	const back = JSON.parse(json);
	assert.equal(back.recent.length, 0, "recent went first");
	assert.ok(back.phases.length < 32 && back.phases.length > 0, "then the tail of phases");
	assert.equal(back.phases[0], snap.phases[0], "the head kept");
	assert.equal(snap.recent.length, 20, "the input is not changed");
	const tiny = JSON.parse(serializeProgress(snap, 300));
	assert.deepEqual([tiny.recent.length, tiny.phases.length, tiny.note], [0, 0, null], "and the note last");
});

// --- the run record --------------------------------------------------------------------------------------------

const JOB = { id: "42", name: "github", data: { kind: "github", repo: "o/r", target: { type: "issue", number: 1 } }, attemptsMade: 0 };
const rec = (progress) => buildRecord({ job: JOB, result: { outcome: "completed", exitCode: 0, ...(progress === undefined ? {} : { progress }) }, startedAt: "a", endedAt: "b" });

test("the record's progress: integers and closed keys at the tail, absent when the reducer did not run (#644)", () => {
	const without = rec(undefined);
	assert.equal("progress" in without, false, "absent, so a record without it is byte-identical to before");
	assert.equal("progress" in rec(null), false);
	const p = makeProgress({ now: clock(), phasesEnabled: true });
	p.consume(asst(call("1", "report_progress", { phase: "one" }), call("2", "edit")), T0);
	p.consume(result("1", "report_progress", { durationMs: 2 }), T0);
	p.consume(asst(call("3", "bash")), T0);
	p.finalSnapshot("completed");
	const r = rec(p.summary());
	assert.deepEqual(Object.keys(r).slice(-3), ["stalledRepick", "progress", "v"], "the tail, after stalledRepick and before the record's version (#761)");
	assert.deepEqual(Object.keys(r).filter((k) => k !== "progress"), Object.keys(without), "every other key where it was");
	assert.deepEqual(r.progress, { turns: 2, steps: 1, interrupted: 2, toolMs: 2, longestStepMs: 2, phasesDeclared: 1, lastPhaseIndex: 0, tools: { report_progress: 1 } });
	assert.deepEqual(rec({}).progress, {}, "the reducer ran and saw nothing: present and empty");
});

test("make-it-lie: a tool call named like a secret or markup leaves no string from it in the record (#644)", () => {
	const hostile = ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "<img src=x onerror=alert(1)>", "../../etc/passwd", "bash ", "__proto__", "constructor", "toString"];
	const p = makeProgress({ now: clock(), phasesEnabled: true });
	p.consume(asst(...hostile.map((name, i) => call(`h${i}`, name)), call("ph", "report_progress", { phase: "SECRET-PHASE-NAME", note: "SECRET-NOTE" })), T0);
	hostile.forEach((name, i) => p.consume(result(`h${i}`, name, { durationMs: 1 }), T0));
	p.consume(result("ph", "report_progress", { durationMs: 1 }), T0);
	assert.ok(JSON.stringify(p.snapshot()).includes("SECRET-PHASE-NAME"), "the key does carry it (operators only)");
	const json = JSON.stringify(rec(p.summary()).progress);
	for (const s of [...hostile.map((h) => h.trim()), "SECRET", "img", "etc"]) assert.ok(!json.includes(s), `no ${s} in ${json}`);
	assert.deepEqual(rec(p.summary()).progress.tools, { report_progress: 1, other: hostile.length });
	// And a forged summary handed straight to the record: unknown keys, strings and junk numbers are dropped.
	const forged = { turns: "7", steps: 2.5, failed: -1, toolMs: 3, evil: "<b>", lastPhaseIndex: 4, tools: { bash: 1, "<b>": 9, other: "x", __proto__: { read: 5 } } };
	assert.deepEqual(recordedProgress(forged), { toolMs: 3, tools: { bash: 1 } }, "lastPhaseIndex only beside declared phases");
	assert.equal(recordedProgress([1]), undefined);
	assert.equal(recordedProgress("x"), undefined);
});

// --- the writer and the sink, with hand-rolled fakes ------------------------------------------------------------

function fakeRedis({ old = null, status = "ready" } = {}) {
	const sets = [];
	return {
		status,
		sets,
		get: async () => old,
		set: async (key, value, px, ttl) => (sets.push({ key, value: JSON.parse(value), px, ttl }), "OK"),
	};
}
function fakeTimers() {
	const timers = [];
	return {
		timers,
		setTimer: (fn, ms) => {
			const t = { fn, ms, cleared: false };
			timers.push(t);
			return t;
		},
		clearTimer: (t) => {
			if (t) t.cleared = true;
		},
		// The pending timer due soonest (the shortest delay; the first made on a tie), so a 30 s heartbeat waits behind a
		// trailing write.
		fire: async () => {
			const t = timers.filter((x) => !x.cleared && !x.fired).sort((a, b) => a.ms - b.ms)[0];
			if (!t) return false;
			t.fired = true;
			t.fn();
			await new Promise((r) => setImmediate(r));
			return true;
		},
	};
}
const settle = () => new Promise((r) => setImmediate(r));

test("the sink: the commenter starts with the earlier attempt's comment id, is fed each write, and finishes with the outcome (#644)", async () => {
	const now = clock();
	const redis = fakeRedis({ old: JSON.stringify({ v: 1, commentId: "c-41" }) });
	const timers = fakeTimers();
	const seen = [];
	const commenter = {
		start: (s) => seen.push(["start", s.commentId, s.turn]),
		update: (s) => seen.push(["update", s.turn]),
		finish: async (s, outcome) => seen.push(["finish", outcome, s.ended, s.commentId]),
	};
	const made = [];
	const sink = makeProgressSink({ redis, jobId: "j:1", now, phasesEnabled: false, makeCommenter: (o) => (made.push(o), commenter), writer: { setTimer: timers.setTimer, clearTimer: timers.clearTimer } });
	await sink.start();
	assert.equal(made[0].commentId, "c-41");
	assert.equal(made[0].jobId, "j:1");
	assert.deepEqual(seen[0], ["start", "c-41", 0]);
	await settle();
	sink.consume(asst(call("1", "read")), T0);
	sink.consume(asst(), T0);
	await settle();
	assert.ok(timers.timers.length >= 1, "a burst inside the second waits for the trailing write");
	now.advance(1000);
	await timers.fire();
	await settle();
	assert.equal(redis.sets.at(-1).value.turn, 2, "the trailing write carries the latest");
	assert.equal(redis.sets.at(-1).value.commentId, "c-41", "the comment id rides every write");
	assert.ok(seen.some((e) => e[0] === "update" && e[1] === 2));
	await sink.finish("failed");
	assert.deepEqual(seen.at(-1), ["finish", "failed", true, "c-41"]);
	assert.equal(redis.sets.at(-1).value.ended, true);
	assert.equal(redis.sets.at(-1).value.interrupted, 1);
	const writes = redis.sets.length;
	sink.consume(asst(), T0);
	await settle();
	assert.equal(redis.sets.length, writes, "nothing written after the final write");
	assert.deepEqual(sink.summary(), { turns: 2, interrupted: 1, longestInterruptedMs: 1000 });
});

test("the sink with no commenter, a throwing one, and a commenter id posted later (#644)", async () => {
	const redis = fakeRedis();
	const plain = makeProgressSink({ redis, jobId: "a", now: clock() });
	await plain.start();
	await plain.finish("completed");
	assert.equal(redis.sets.at(-1).value.commentId, null);
	assert.equal(redis.sets.at(-1).value.outcome, "completed");

	const r2 = fakeRedis();
	const throwing = makeProgressSink({ redis: r2, jobId: "b", now: clock(), makeCommenter: () => { throw new Error("x"); } });
	await throwing.start();
	await throwing.finish("completed");
	assert.equal(r2.sets.at(-1).value.ended, true, "a commenter that throws costs the comment, never the key");

	const r3 = fakeRedis();
	let onId;
	const posting = makeProgressSink({ redis: r3, jobId: "c", now: clock(), makeCommenter: (o) => ((onId = o.onId), { start() {}, update() {}, finish: async () => {} }) });
	await posting.start();
	onId("not valid!");
	onId("9001");
	await posting.finish("completed");
	assert.equal(r3.sets.at(-1).value.commentId, "9001", "the posted id lands in the key, a malformed one never");
});

test("the writer never throws: a client that is not ready, rejects or hangs is counted and logged once (#644)", async () => {
	const logs = [];
	const notReady = makeProgressWriter({ redis: { status: "connecting", get: async () => null, set: async () => "OK" }, jobId: "x", log: (e) => logs.push(e) });
	notReady.update({ v: 1 });
	await notReady.final({ v: 1, ended: true });
	assert.equal(notReady.stats().failed, 1);
	const rejecting = makeProgressWriter({ redis: { get: async () => { throw new Error("down"); }, set: async () => { throw new Error("down"); } }, jobId: "y", log: (e) => logs.push(e) });
	assert.equal(await rejecting.init(), null);
	await rejecting.final({ v: 1 });
	const hanging = makeProgressWriter({ redis: { get: () => new Promise(() => {}), set: () => new Promise(() => {}) }, jobId: "z", timeoutMs: 20 });
	const t = Date.now();
	await hanging.final({ v: 1 });
	assert.ok(Date.now() - t < 1000, "bounded");
	assert.deepEqual(logs, ["run_progress_write_failed", "run_progress_write_failed"]);
});

test("the writer stamps updatedAt with each write's time and rewrites the snapshot every 30 s until the end (#644)", async () => {
	assert.equal(PROGRESS_HEARTBEAT_MS, 30_000);
	const now = clock();
	const redis = fakeRedis();
	const timers = fakeTimers();
	const w = makeProgressWriter({ redis, jobId: "hb", now, setTimer: timers.setTimer, clearTimer: timers.clearTimer });
	w.update({ v: 1, turn: 1, updatedAt: 1, ended: false });
	await settle();
	assert.equal(redis.sets.length, 1);
	assert.equal(redis.sets[0].value.updatedAt, T0, "the write's own time, not the snapshot's");
	for (let i = 1; i <= 3; i++) {
		const beat = timers.timers.filter((t) => !t.cleared && !t.fired).at(-1);
		assert.equal(beat?.ms, PROGRESS_HEARTBEAT_MS, "a heartbeat armed after every write");
		now.advance(PROGRESS_HEARTBEAT_MS);
		await timers.fire();
		await settle();
		assert.equal(redis.sets.length, 1 + i);
		assert.deepEqual([redis.sets.at(-1).value.turn, redis.sets.at(-1).value.updatedAt], [1, T0 + i * PROGRESS_HEARTBEAT_MS], "the same snapshot, fresh updatedAt");
	}
	await w.final({ v: 1, turn: 1, ended: true });
	assert.equal(timers.timers.filter((t) => !t.cleared && !t.fired).length, 0, "no heartbeat after the final write");
	assert.equal(redis.sets.at(-1).value.ended, true);
});

test("the heartbeat never outlives the key's 7-day window: it stops for good, and no write sets a TTL under a second (#644)", async () => {
	const WEEK = 7 * 24 * 3600 * 1000;
	const now = clock();
	const redis = fakeRedis();
	const timers = fakeTimers();
	const logs = [];
	// A finish that never comes: only the heartbeat keeps writing.
	const w = makeProgressWriter({ redis, jobId: "wk", now, setTimer: timers.setTimer, clearTimer: timers.clearTimer, log: (e) => logs.push(e) });
	w.update({ v: 1, turn: 1, ended: false });
	await settle();
	assert.equal(redis.sets[0].ttl, WEEK);
	now.advance(WEEK - 1_500);
	await timers.fire();
	await settle();
	assert.equal(redis.sets.length, 2);
	assert.ok(redis.sets[1].ttl >= 1_000, "a write still made sets at least a second");
	now.advance(PROGRESS_HEARTBEAT_MS);
	await timers.fire();
	await settle();
	assert.equal(redis.sets.length, 2, "past the window nothing is written");
	assert.equal(timers.timers.filter((t) => !t.cleared && !t.fired).length, 0, "and no heartbeat is armed again");
	assert.deepEqual(logs, ["run_progress_expired"]);
	w.update({ v: 1, turn: 2, ended: false });
	await settle();
	assert.equal(redis.sets.length, 2, "an update after it writes nothing either");
	await w.final({ v: 1, turn: 2, ended: true });
	assert.equal(redis.sets.at(-1).value.ended, true, "the final write still ends the key");
	assert.ok(redis.sets.every((x) => x.ttl > 1), "never PX 1 or less");
});

/** A Valkey fake that keeps the key, so a second attempt reads what the first left. */
function keepingRedis() {
	const store = new Map();
	const sets = [];
	return {
		status: "ready",
		sets,
		get: async (k) => store.get(k) ?? null,
		set: async (k, v) => (store.set(k, v), sets.push(JSON.parse(v)), "OK"),
	};
}

test("the sink writes the empty snapshot at start, replacing the previous attempt's final one at once (#644)", async () => {
	const redis = keepingRedis();
	const first = makeProgressSink({ redis, jobId: "r", now: clock() });
	await first.start();
	first.consume(asst(), T0);
	await settle();
	await first.finish("failed");
	assert.equal(redis.sets.at(-1).ended, true);
	const second = makeProgressSink({ redis, jobId: "r", now: clock() });
	await second.start();
	await settle();
	assert.deepEqual([redis.sets.at(-1).ended, redis.sets.at(-1).turn, redis.sets.at(-1).outcome], [false, 0, null], "no transcript line was needed");
});

test("a status comment post slower than the final write still lands its id, so the retry edits it (#644)", async () => {
	const redis = keepingRedis();
	const posts = [];
	const edits = [];
	const attempt = async (postMs) => {
		const sink = makeProgressSink({
			redis,
			jobId: "slow",
			now: clock(),
			makeCommenter: ({ commentId, onId }) =>
				makeStatusCommenter({
					jobId: "slow",
					commentId,
					onId,
					post: (text) => new Promise((resolve) => setTimeout(() => (posts.push(text), resolve({ id: "c-9" })), postMs)),
					edit: async (id, text) => (edits.push([id, text]), { ok: true }),
				}),
		});
		await sink.start();
		// The run ends while the post is still in flight.
		await sink.finish("completed");
	};
	await attempt(50);
	assert.equal(posts.length, 1);
	assert.equal(redis.sets.at(-1).commentId, "c-9", "the final write carries the id the post brought");
	await attempt(0);
	assert.equal(posts.length, 1, "one post across both attempts");
	assert.ok(edits.length >= 1 && edits.every(([id]) => id === "c-9"), "the retry edits the first comment");
});

// Issue #645: a recovered run's runner answers the crashed attempt's orphaned calls with marked synthetic results.
const recovered = (id, mark, name = "bash") => ({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text: "x" }], isError: mark !== "replayed", details: { piDispatchRecovery: mark } } });

test("recovery marks: interrupted and not-started count as interrupted, replayed as replayed, none as a step (#645)", () => {
	const p = makeProgress({ now: clock() });
	// The crashed attempt's calls are prior lines: they opened no step in this attempt.
	p.consume(asst(call("a", "bash"), call("b", "edit"), call("c", "read")), T0, { prior: true });
	p.consume(recovered("a", "interrupted"), T0 + 1);
	p.consume(recovered("b", "not-started", "edit"), T0 + 2);
	p.consume(recovered("c", "replayed", "read"), T0 + 3);
	const s = p.snapshot();
	assert.deepEqual([s.steps, s.failed, s.interrupted, s.replayed], [0, 0, 2, 1]);
	assert.deepEqual(s.recent.map((r) => [r.tool, r.status]), [["bash", "interrupted"], ["edit", "interrupted"]]);
	assert.equal(p.stats().anomalies, 0, "a marked result is not an unknown one");
	assert.deepEqual(p.summary(), { interrupted: 2, replayed: 1, recoveryInterrupted: 1, recoveryNotStarted: 1 });
	const rec = buildRecord({ job: { id: "j", data: {} }, result: { outcome: "completed", progress: p.summary() } });
	assert.deepEqual(rec.progress, { interrupted: 2, replayed: 1 }, "the split counts never reach the record's progress (#662)");
	for (const k of ["recoveryInterrupted", "recoveryNotStarted"]) assert.equal(Object.hasOwn(s, k), false, `${k} is never in the key's snapshot`);
});

test("recovery marks of an earlier attempt (prior lines) count nothing toward this attempt's split counts (#662)", () => {
	const p = makeProgress({ now: clock() });
	// A recovery of a recovery: the first recovery's marks are in the file before the baseline.
	p.consume(asst(call("a", "bash"), call("b", "bash")), T0, { prior: true });
	p.consume(recovered("a", "interrupted"), T0 + 1, { prior: true });
	p.consume(recovered("b", "not-started"), T0 + 2, { prior: true });
	p.consume(asst(call("c", "read")), T0 + 3, { prior: true });
	p.consume(recovered("c", "not-started", "read"), T0 + 4);
	const sum = p.summary();
	assert.deepEqual([sum.recoveryInterrupted ?? 0, sum.recoveryNotStarted, sum.interrupted, sum.replayed ?? 0], [0, 1, 1, 0]);
	// Nothing open at the end: finalSnapshot's own interrupted steps are not recovery marks.
	const q = makeProgress({ now: clock() });
	q.consume(asst(call("x", "bash")), T0);
	q.finalSnapshot("failed");
	assert.deepEqual(q.summary().interrupted, 1);
	assert.equal(Object.hasOwn(q.summary(), "recoveryInterrupted"), false);
});

test("a marked result closes a step still open under its id without counting a step; an unknown mark is an ordinary result (#645)", () => {
	const p = makeProgress({ now: clock() });
	p.consume(asst(call("a", "bash"), call("b", "bash")), T0);
	p.consume(recovered("a", "interrupted"), T0 + 5);
	const forged = result("b", "bash", { durationMs: 3 });
	forged.message.details = { piDispatchRecovery: "invented" };
	p.consume(forged, T0 + 6);
	const s = p.snapshot();
	assert.deepEqual([s.steps, s.interrupted, s.running.length], [1, 1, 0]);
	assert.equal(Object.hasOwn(s, "replayed"), false, "no replayed key unless something was replayed: the key's field set is unchanged");
	const f = p.finalSnapshot("completed");
	assert.equal(f.interrupted, 1, "nothing left open to interrupt again");
});

test("on a replay pass, a marked result for a call not open counts nothing (#645)", () => {
	const p = makeProgress({ now: clock() });
	p.consume(recovered("z", "replayed"), T0, { replay: true });
	p.consume(recovered("y", "interrupted"), T0, { replay: true });
	assert.deepEqual([p.snapshot().interrupted, p.snapshot().replayed ?? 0], [0, 0]);
});

// ---- declared steps (issue #1355) --------------------------------------------------------------------------------------

const DECLARED = { skill: "fix", source: "repository", commit: "a".repeat(40), steps: [{ id: "read", name: "Read the issue and the code" }, { id: "reproduce", name: "Reproduce it in a browser" }, { id: "fix", name: "Change the code" }, { id: "check", name: "Run the browser tests", uses: "playwright-check" }, { id: "open-pr", name: "Open the pull request" }], reported: true };
const reporter = (p) => {
	let n = 0;
	return (args, { isError = false, flags } = {}) => {
		const id = `s${n++}`;
		p.consume(asst(call(id, "report_progress", args)), T0 + n, flags);
		p.consume(result(id, "report_progress", { isError, durationMs: 1 }), T0 + n, flags);
	};
};

test("a step is looked up in the declared list: the name is the file's, the place its own, skipped and repeated steps as they came (#1355)", () => {
	const p = makeProgress({ jobId: "j", phasesEnabled: true, skillSteps: DECLARED, now: clock() });
	const report = reporter(p);
	assert.deepEqual([p.snapshot().phase, p.snapshot().phases, p.skillSteps()], [null, [], { ...DECLARED, reached: [] }], "nothing reported yet is no step, and not the first one");
	report({ step: "read" });
	report({ step: "fix", done: 1, total: 3, note: "two files left" });
	assert.deepEqual(p.snapshot().phase, { index: 2, done: 1, total: 3 });
	assert.deepEqual(p.snapshot().phases, DECLARED.steps.map((s) => s.name));
	assert.equal(p.snapshot().note, "two files left");
	assert.deepEqual(p.skillSteps(), { ...DECLARED, reached: [0, 2], last: 2, took: [1, null, null, null, null] }, "the second step was skipped and is not called done");
	report({ step: "read" });
	assert.deepEqual(p.skillSteps(), { ...DECLARED, reached: [0, 2], last: 0, took: [1, null, 1, null, null] }, "and a step gone back to is the one it is on");
	assert.deepEqual([p.summary().phasesDeclared, p.summary().lastPhaseIndex], [5, 0], "the record's phase count and place, for a reader of before the steps");
});

test("an unknown id, a phase where steps are declared and a call the runner refused change nothing (#1355)", () => {
	const p = makeProgress({ jobId: "j", phasesEnabled: true, skillSteps: DECLARED, now: clock() });
	const report = reporter(p);
	report({ step: "read" });
	const before = p.skillSteps();
	report({ step: "deploy" }, { isError: true });
	report({ step: "deploy" }); // forged: the session file is the agent's to write, and it says the runner took it
	report({ step: "Read the issue and the code" });
	report({ phase: "my own words" });
	report({ step: "fix" }, { isError: true });
	report({ step: "fix", done: 4, total: 3 });
	assert.deepEqual(p.skillSteps(), before);
	assert.deepEqual(p.snapshot().phase, { index: 0, done: null, total: null });
	assert.doesNotMatch(JSON.stringify([p.snapshot(), p.skillSteps()]), /my own words|deploy/);
});

test("each step keeps the agent's last note on it, bounded and redacted as a note is, for the steps key alone (#1355)", () => {
	const p = makeProgress({ jobId: "j", phasesEnabled: true, skillSteps: DECLARED, now: clock(), redact: (text) => text.replaceAll("sk-secret", "[redacted]") });
	const report = reporter(p);
	assert.deepEqual(p.stepNotes(), []);
	report({ step: "fix", note: "first words" });
	report({ step: "read", note: "the key is sk-secret\u202e" });
	report({ step: "fix", note: `${"y".repeat(150)}${"\u202e".repeat(50)}` }); // 200 characters, and more once they are written out
	report({ step: "fix", done: 1, total: 2 }); // no note: the step keeps the one it had
	report({ step: "check", note: "refused words" }, { isError: true });
	const notes = p.stepNotes();
	assert.deepEqual(notes.map((n) => n.step), [0, 2], "in the list's order, and a refused call leaves none");
	assert.match(notes[0].note, /^the key is \[redacted\]/);
	assert.doesNotMatch(notes[0].note, /\u202e/);
	assert.match(notes[1].note, /^y{150}/);
	assert.ok([...notes[1].note].length <= PROGRESS_NOTE_MAX);
	assert.equal(p.snapshot().note, null, "the newest report's note is as it was");
	// Never where the record is built from, and never an earlier run's: a recovery carries the steps and not the words.
	assert.doesNotMatch(JSON.stringify([p.skillSteps(), p.summary()]), /redacted|yyy/);
	for (const carrySteps of [false, true]) {
		const q = makeProgress({ jobId: "j", phasesEnabled: true, skillSteps: DECLARED, carrySteps, now: clock() });
		reporter(q)({ step: "fix", note: "earlier" }, { flags: { prior: true } });
		assert.deepEqual(q.stepNotes(), []);
	}
	const old = makeProgress({ jobId: "j", phasesEnabled: true, skillSteps: { ...DECLARED, reported: false, why: "image" }, now: clock() });
	reporter(old)({ phase: "plan", note: "n" });
	assert.deepEqual(old.stepNotes(), [], "a phase's note is no step's");
});

test("without declared steps, or on an image that does not take them, the reducer is the one it was: phases, and a step is no report (#1355)", () => {
	const lines = (p) => {
		const report = reporter(p);
		report({ phase: "plan", done: 1, total: 2, note: "n" });
		report({ step: "read" });
		report({ phase: "build" });
		return [serializeProgress(p.snapshot()), p.summary()];
	};
	const plain = lines(makeProgress({ jobId: "j", phasesEnabled: true, now: clock() }));
	const old = makeProgress({ jobId: "j", phasesEnabled: true, skillSteps: { ...DECLARED, reported: false, why: "image" }, now: clock() });
	assert.deepEqual(lines(old), plain);
	assert.deepEqual(old.skillSteps(), { ...DECLARED, reported: false, why: "image" }, "the facts stand, with nothing reached");
	assert.equal(makeProgress({ jobId: "j", now: clock() }).skillSteps(), null);
});

test("a resumed session's earlier reports are an earlier run's; a recovery's are this run's own (#1355)", () => {
	const run = (opts) => {
		const p = makeProgress({ jobId: "j", phasesEnabled: true, skillSteps: DECLARED, now: clock(), ...opts });
		const report = reporter(p);
		report({ step: "fix", note: "earlier" }, { flags: { prior: true } });
		return p;
	};
	assert.deepEqual(run({}).skillSteps(), { ...DECLARED, reached: [] });
	assert.equal(run({}).snapshot().phase, null);
	const carried = run({ carrySteps: true });
	assert.deepEqual(carried.skillSteps(), { ...DECLARED, reached: [2], last: 2 });
	assert.equal(carried.snapshot().note, null, "its note is not this attempt's, as a phase's is not");
});

// --- issue #1603: how long each step took ---------------------------------------------------------------------------

/** A run told as minutes: `at(min).report(step)`, `.ask()`, `.answer()`, each line with its own time, `flags` for a prior one. */
const timed = (opts = {}) => {
	let time = T0;
	let n = 0;
	const p = makeProgress({ jobId: "j", phasesEnabled: true, skillSteps: DECLARED, now: () => time, ...opts });
	const at = (minutes, flags) => {
		time = T0 + minutes * 60_000;
		return {
			report(step) {
				const id = `t${n++}`;
				p.consume(asst(call(id, "report_progress", { step })), time, flags);
				p.consume(result(id, "report_progress"), time, flags);
			},
			ask: () => p.consume(asst(call("q", "await_human_input", {})), time, flags),
			answer: () => p.consume(result("q", "await_human_input"), time, flags),
			line: () => p.consume(asst(call(`l${n++}`, "bash")), time, flags),
			end: (outcome = "completed") => p.finalSnapshot(outcome),
		};
	};
	return { p, at, took: () => p.skillSteps().took?.map((ms) => (ms === null ? null : ms / 60_000)) };
};

test("a step takes from its report to the next one's, the last one to the end, and a step gone back to adds up (#1603)", () => {
	const { at, took } = timed();
	at(1).report("read");
	assert.equal(took(), undefined, "the step at work has no time yet");
	at(3).report("reproduce");
	at(4).report("reproduce");
	at(10).report("fix");
	at(12).report("reproduce");
	at(15).report("fix");
	assert.deepEqual(took(), [2, 10, 2, null, null]);
	at(20).end();
	assert.deepEqual(took(), [2, 10, 7, null, null]);
});

test("the time a question waited is no step's, answered or not, and a clock that runs back takes nothing away (#1603)", () => {
	const { at, took } = timed();
	at(0).report("read");
	at(5).ask();
	at(65).answer();
	at(70).report("fix");
	at(71).ask();
	at(200).end();
	assert.deepEqual(took(), [10, null, 1, null, null]);
	const back = timed();
	back.at(5).report("read");
	back.at(4).report("fix");
	back.at(6).end();
	assert.deepEqual(back.took(), [0, null, 2, null, null]);
});

test("a run that slept on its question goes on with the step it left; one whose machine was lost knows that step's time no more (#1603)", () => {
	const prior = { prior: true };
	const slept = timed({ carrySteps: true });
	slept.at(0, prior).report("read");
	slept.at(4, prior).report("fix");
	slept.at(6, prior).ask();
	slept.at(600).answer();
	slept.at(603).report("check");
	slept.at(604).end();
	assert.deepEqual(slept.took(), [4, null, 5, 1, null]);
	const lost = timed({ carrySteps: true });
	lost.at(0, prior).report("read");
	lost.at(4, prior).report("fix");
	lost.at(90).line();
	lost.at(91).report("check");
	lost.at(93).report("fix");
	lost.at(95).end();
	assert.deepEqual(lost.took(), [4, null, null, 2, null], "part of it is not known, so none of it is said");
	const resumed = timed();
	resumed.at(0, prior).report("read");
	resumed.at(9).report("fix");
	resumed.at(10).end();
	assert.deepEqual(resumed.took(), [null, null, 1, null, null], "an earlier run's step is not this one's");
});

test("the last run's times ride the steps key beside this run's steps, and never the record (#1603)", async () => {
	const lastTook = [240_000, null, 60_000, null, null];
	const redis = fakeRedis();
	const timers = fakeTimers();
	const sink = makeProgressSink({ redis, jobId: "j", now: clock(), phasesEnabled: true, skillSteps: { ...DECLARED, lastTook }, writer: { setTimer: timers.setTimer, clearTimer: timers.clearTimer } });
	await sink.start();
	await sink.finish("completed");
	const raw = redis.sets.filter((s) => s.key === stepsKeyFor("j")).at(-1).value;
	assert.deepEqual(parseStepsKey(JSON.stringify(raw)).lastTook, lastTook);
	assert.equal("lastTook" in sink.skillSteps(), false);
	for (const bad of [[1], [-1, null, null, null, null], "x", [null, null, null, null, null]]) assert.equal("lastTook" in parseStepsKey(JSON.stringify({ ...raw, lastTook: bad })), false, JSON.stringify(bad));
});

test("the steps key is written beside the progress key, with its TTL, only for a run that has steps to show (#1355)", async () => {
	const now = clock();
	const redis = fakeRedis();
	const timers = fakeTimers();
	const sink = makeProgressSink({ redis, jobId: "j:1", now, phasesEnabled: true, skillSteps: DECLARED, writer: { setTimer: timers.setTimer, clearTimer: timers.clearTimer } });
	await sink.start();
	sink.consume(asst(call("a", "report_progress", { step: "read", note: "two tables" })), T0);
	sink.consume(result("a", "report_progress", { durationMs: 1 }), T0);
	await sink.finish("completed");
	assert.doesNotMatch(JSON.stringify(sink.skillSteps()), /two tables/, "what the record is built from");
	const steps = redis.sets.filter((s) => s.key === stepsKeyFor("j:1"));
	const progress = redis.sets.filter((s) => s.key === progressKeyFor("j:1"));
	assert.equal(stepsKeyFor("j:1"), "run:steps:j_1");
	assert.equal(steps.length, progress.length);
	assert.deepEqual(steps.at(-1).value, { v: STEPS_KEY_VERSION, startedAt: T0, skillSteps: { ...DECLARED, reached: [0], last: 0, took: [0, null, null, null, null] }, notes: [{ step: 0, note: "two tables" }] });
	assert.deepEqual(steps[0].value, { v: STEPS_KEY_VERSION, startedAt: T0, skillSteps: { ...DECLARED, reached: [] } }, "no notes, no field");
	assert.deepEqual(steps.map((s) => s.ttl), progress.map((s) => s.ttl));
	assert.deepEqual(parseStepsKey(JSON.stringify(steps.at(-1).value)), { startedAt: T0, skillSteps: { ...DECLARED, reached: [0], last: 0, took: [0, null, null, null, null] }, notes: [{ step: 0, note: "two tables" }] });
	for (const opts of [{ phasesEnabled: true }, { phasesEnabled: false, skillSteps: { ...DECLARED, reported: false, why: "progress-off" } }]) {
		const other = fakeRedis();
		const s = makeProgressSink({ redis: other, jobId: "j:2", now, writer: { setTimer: timers.setTimer, clearTimer: timers.clearTimer }, ...opts });
		await s.start();
		await s.finish("completed");
		assert.deepEqual([...new Set(other.sets.map((x) => x.key))], [progressKeyFor("j:2")]);
	}
});

test("a steps write that fails is said once and costs the progress key nothing (#1355)", async () => {
	for (const steps of [async () => { throw new Error("down"); }, async () => null]) {
		const now = clock();
		const redis = fakeRedis();
		const ok = redis.set;
		redis.set = (key, ...rest) => (key.startsWith("run:steps:") ? steps() : ok(key, ...rest));
		const logs = [];
		const sink = makeProgressSink({ redis, jobId: "j", now, phasesEnabled: true, skillSteps: DECLARED, log: (event) => logs.push(event), writer: { setTimer: fakeTimers().setTimer, clearTimer() {} } });
		await sink.start();
		await sink.finish("completed");
		assert.equal(redis.sets.at(-1).value.ended, true);
		assert.deepEqual(logs, ["run_progress_write_failed"]);
	}
});

test("a steps key that is not the contract's reads as none, and one past its size too (#1355)", () => {
	const good = { v: 1, startedAt: T0, skillSteps: { ...DECLARED, reached: [] } };
	assert.ok(parseStepsKey(JSON.stringify(good)));
	for (const bad of [null, 3, "", "{", "null", JSON.stringify({ ...good, v: 2 }), JSON.stringify({ ...good, startedAt: -1 }), JSON.stringify({ ...good, skillSteps: null }), JSON.stringify({ ...good, pad: "x".repeat(STEPS_KEY_MAX_BYTES) })]) assert.equal(parseStepsKey(bad), null);
	const widest = { ...DECLARED, skill: "f".repeat(64), source: "package", package: `@${"a".repeat(100)}/${"b".repeat(112)}`, file: `${"d".repeat(197)}.md`, steps: Array.from({ length: 12 }, (_, i) => ({ id: `${"s".repeat(30)}${i + 10}`, name: "\u{1F9EA}".repeat(64), uses: "u".repeat(64) })), reached: Array.from({ length: 12 }, (_, i) => i), last: 11 };
	const fullest = JSON.stringify({ ...good, skillSteps: widest, notes: widest.steps.map((_, step) => ({ step, note: "\u{1F9EA}".repeat(PROGRESS_NOTE_MAX) })) });
	assert.equal(parseStepsKey(fullest).notes.length, 12, "twelve steps at every bound fit, each with a note at its own");
	// A note that is not one is left out, and the steps stand.
	const notes = [{ step: 1, note: "kept" }, { step: 5, note: "no such step" }, { step: -1, note: "x" }, { step: 0, note: "" }, { step: 2, note: "z".repeat(PROGRESS_NOTE_MAX + 1) }, { step: 3, note: 4 }, null, "x"];
	assert.deepEqual(parseStepsKey(JSON.stringify({ ...good, notes })), { startedAt: T0, skillSteps: good.skillSteps, notes: [{ step: 1, note: "kept" }] });
	for (const none of ["x", {}, null]) assert.deepEqual(parseStepsKey(JSON.stringify({ ...good, notes: none })).notes, []);
});

test("a session resumed days later and put to sleep: the days between its runs are no step's time (#1603)", () => {
	const { p, at, took } = timed({ carrySteps: true });
	const prior = { prior: true };
	at(0, prior).report("read");
	at(4, prior).report("fix");
	p.consume({ type: "message", message: { role: "user", content: [{ type: "text", text: "go on" }] } }, T0 + 5 * 24 * 60 * 60_000, prior);
	at(5 * 24 * 60 + 10).report("check");
	at(5 * 24 * 60 + 12).end();
	assert.deepEqual(took(), [null, null, null, 2, null], "what this run took alone, and nothing of the five days");
	// The run went on in its first container, slept on a question there and woke: what it did before the sleep is in the session too.
	const woken = timed({ carrySteps: true });
	const day = 24 * 60;
	woken.at(0, prior).report("read");
	woken.p.consume({ type: "message", message: { role: "user", content: [{ type: "text", text: "go on" }] } }, T0 + 5 * day * 60_000, prior);
	woken.at(5 * day + 10, prior).report("fix");
	woken.at(5 * day + 12, prior).ask();
	woken.at(6 * day).answer();
	woken.at(6 * day + 3).report("check");
	woken.at(6 * day + 4).end();
	assert.deepEqual(woken.took(), [null, null, 5, 1, null]);
});
