import assert from "node:assert/strict";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { LIVE_LINE_MAX, makeLiveTranscriptOpener } from "../src/live-transcript.mjs";
import { makeRedactor } from "../src/redact-secrets.mjs";
import { sanitizeJobId } from "../src/run-history.mjs";
import { PROGRESS_ID_MAX, PROGRESS_OPEN_MAX } from "../src/run-progress.mjs";
import { SKILL_USED_TYPE, SKILLS_REPORTED_TYPE } from "../src/live-transcript.mjs";
import {
	makeToolLog,
	TOOL_LOG_SKILLS_MAX,
	TOOL_LOG_CALL_MAX_BYTES,
	TOOL_LOG_FAILED_MAX,
	TOOL_LOG_ID_MAX,
	TOOL_LOG_KEY_PREFIX,
	TOOL_LOG_LINE_MAX,
	TOOL_LOG_OPEN_MAX,
	TOOL_LOG_VERSION,
	toolLogKeyFor,
	writeToolLog,
} from "../src/run-tool-log.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1201: a run's tool log, the last failed calls kept beside the record. The reducer needs nothing; the write is
// tested on a fake client, and the opener end to end on a temp transcript file and a fake client.

const AT = Date.parse("2026-12-03T10:00:00.000Z");
const call = (id, name, args) => ({ type: "toolCall", id, name, arguments: args });
const turn = (...calls) => ({ type: "message", message: { role: "assistant", content: calls, stopReason: "toolUse" } });
const result = (id, name, text, isError = true) => ({ type: "message", message: { role: "toolResult", toolCallId: id, toolName: name, isError, content: [{ type: "text", text }] } });

test("the key and the bounds: the stream's and progress's, held equal", () => {
	assert.equal(TOOL_LOG_KEY_PREFIX, "run:tools:");
	assert.equal(toolLogKeyFor("repeat:abc:17"), `run:tools:${sanitizeJobId("repeat:abc:17")}`);
	assert.equal(TOOL_LOG_OPEN_MAX, PROGRESS_OPEN_MAX);
	assert.equal(TOOL_LOG_ID_MAX, PROGRESS_ID_MAX);
	assert.equal(TOOL_LOG_LINE_MAX, LIVE_LINE_MAX);
	assert.equal(TOOL_LOG_FAILED_MAX, 10, "the owner's number");
	assert.equal(TOOL_LOG_CALL_MAX_BYTES, 1024, "the owner's number");
});

test("a failed call is kept with what it asked; a call that worked is not; parallel results pair by id, not order", () => {
	const t = makeToolLog();
	t.consume(turn(call("a", "bash", { command: "npm test" }), call("b", "read", { path: "src/a.mjs" }), call("c", "grep", { pattern: "TODO", path: "src" })), 1);
	t.consume(result("c", "grep", "no match"), AT + 3);
	t.consume(result("b", "read", "contents", false), AT + 2);
	t.consume(result("a", "bash", "exit 1"), AT + 1);
	assert.deepEqual(t.summary(), {
		v: TOOL_LOG_VERSION,
		failed: 2,
		calls: [
			{ tool: "grep", line: "TODO in src", error: "no match", at: AT + 3 },
			{ tool: "bash", line: "npm test", error: "exit 1", at: AT + 1 },
		],
		skills: [],
		skillsReported: false,
	});
});

test("the newest ten are kept, the count says how many failed", () => {
	const t = makeToolLog();
	for (let i = 0; i < 12; i++) {
		t.consume(turn(call(`c${i}`, "bash", { command: `step ${i}` })), AT);
		t.consume(result(`c${i}`, "bash", `failed ${i}`), AT + i);
	}
	const s = t.summary();
	assert.equal(s.failed, 12);
	assert.equal(s.calls.length, TOOL_LOG_FAILED_MAX);
	assert.deepEqual(s.calls.map((c) => c.line), Array.from({ length: 10 }, (_, i) => `step ${i + 2}`), "oldest first, the first two dropped");
});

test("each kept call is at most 1 KiB as JSON, its error's head and tail kept, also in multi-byte text", () => {
	const t = makeToolLog();
	t.consume(turn(call("a", "bash", { command: `echo ${"x".repeat(5000)}` })), AT);
	t.consume(result("a", "bash", `START${"e".repeat(100_000)}THE END`), AT);
	t.consume(turn(call("b", "bash", { command: "😀".repeat(3000) })), AT);
	t.consume(result("b", "bash", `${"😀".repeat(5000)}fin`), AT);
	const [first, second] = t.summary().calls;
	for (const c of [first, second]) assert.ok(Buffer.byteLength(JSON.stringify(c)) <= TOOL_LOG_CALL_MAX_BYTES, `${Buffer.byteLength(JSON.stringify(c))} bytes`);
	assert.ok(first.error.startsWith("START") && first.error.endsWith("THE END") && first.error.includes("characters left out"), "head, marker and tail");
	assert.ok(first.line.startsWith("echo xxx"));
	assert.ok(second.error === null || second.error.endsWith("fin"), "a cut that still fits keeps the end");
});

test("text is redacted whole before any cut, the tool name is checked, and a throwing redactor keeps no text", () => {
	const secret = "SECRETVALUE0123456789";
	const t = makeToolLog({ redact: makeRedactor({ values: [secret] }) });
	t.consume(turn(call("a", "bash", { command: `curl -H "x: ${secret}" ${"u".repeat(300)}` })), AT);
	// The secret straddles where the error's tail starts: no part of it may stand.
	t.consume(result("a", "bash", `${"e".repeat(5000)}${secret}${"z".repeat(150)}`), AT);
	t.consume(turn(call("b", "bad name!", {}), call("c", secret, {})), AT);
	t.consume(result("b", "bad name!", "x"), AT);
	t.consume(result("c", secret, "x"), AT);
	const s = JSON.stringify(t.summary());
	assert.ok(!s.includes("SECRET") && !s.includes("ECRETVALUE"), s.slice(0, 200));
	assert.deepEqual(t.summary().calls.map((c) => c.tool), ["bash", "?", "?"]);
	const thrower = makeToolLog({ redact: () => { throw new Error("no"); } });
	thrower.consume(turn(call("a", "bash", { command: "x" })), AT);
	thrower.consume(result("a", "bash", "boom"), AT);
	assert.deepEqual(thrower.summary().calls, [{ tool: "?", line: null, error: null, at: AT }], "nothing raw is kept");
});

test("prior lines are an earlier run's; a replayed call is not opened again, and a replayed result counts only when its call is open", () => {
	const t = makeToolLog();
	t.consume(turn(call("old", "bash", { command: "earlier" })), AT, { prior: true });
	t.consume(result("old", "bash", "earlier failure"), AT, { prior: true });
	t.consume(turn(call("a", "bash", { command: "this run" })), AT);
	t.consume(result("a", "bash", "first"), AT);
	// The file is rewritten: its lines come again as replay.
	t.consume(turn(call("a", "bash", { command: "this run" }), call("b", "read", { path: "x" })), AT, { replay: true });
	t.consume(result("a", "bash", "first"), AT, { replay: true });
	t.consume(turn(call("c", "edit", { path: "y" })), AT);
	t.consume(result("c", "edit", "closed in the rewrite"), AT, { replay: true });
	const s = t.summary();
	assert.deepEqual(s.calls.map((c) => [c.line, c.error]), [["this run", "first"], ["y", "closed in the rewrite"]]);
	assert.equal(s.failed, 2);
});

test("a result whose call is not open is kept by its own tool name; open calls are bounded; an errored turn opens none; junk is ignored", () => {
	const t = makeToolLog();
	t.consume(result("unknown", "bash", "orphan"), AT);
	for (let i = 0; i < TOOL_LOG_OPEN_MAX + 5; i++) t.consume(turn(call(`o${i}`, "bash", { command: `open ${i}` })), AT);
	t.consume(result("o0", "bash", "the oldest was dropped"), AT);
	t.consume(result(`o${TOOL_LOG_OPEN_MAX + 4}`, "bash", "the newest is held"), AT);
	t.consume({ type: "message", message: { role: "assistant", content: [call("e", "bash", { command: "never ran" })], stopReason: "error" } }, AT);
	t.consume(result("e", "bash", "x"), AT);
	t.consume(result("i".repeat(TOOL_LOG_ID_MAX + 1), "bash", "an id too long"), AT);
	for (const junk of [null, 7, "x", {}, { type: "message" }, { type: "message", message: null }, { type: "message", message: { role: "toolResult" } }, turn(null, 7, call(7, "bash", {}))]) t.consume(junk, AT);
	assert.deepEqual(t.summary().calls.map((c) => c.line), [null, null, `open ${TOOL_LOG_OPEN_MAX + 4}`, null, null]);
	assert.equal(t.summary().failed, 5);
});

function fakeClient({ fail = false, hang = false } = {}) {
	const c = { sets: [], dels: [] };
	c.set = async (key, value, px, ms) => {
		if (hang) return new Promise(() => {});
		if (fail) throw new Error("connect ECONNREFUSED 10.0.0.1:6379");
		c.sets.push({ key, value: JSON.parse(value), px, ms });
		return "OK";
	};
	c.del = async (key) => {
		if (hang) return new Promise(() => {});
		if (fail) throw new Error("down");
		c.dels.push(key);
		return 1;
	};
	return c;
}

test("the write: SET with the lifetime when a call was kept, DEL when none, bounded, never throwing, logging no content", async () => {
	const redis = fakeClient();
	const summary = { v: 1, failed: 1, calls: [{ tool: "bash", line: "npm test", error: "secret words", at: AT }] };
	assert.deepEqual(await writeToolLog(redis, "gh:1", summary, { ttlMs: 5000 }), { written: "set" });
	assert.deepEqual(redis.sets, [{ key: toolLogKeyFor("gh:1"), value: summary, px: "PX", ms: 5000 }]);
	assert.deepEqual(await writeToolLog(redis, "gh:1", { v: 1, failed: 0, calls: [] }, { ttlMs: 5000 }), { written: "deleted" });
	assert.deepEqual(redis.dels, [toolLogKeyFor("gh:1")], "a later attempt that kept nothing clears an earlier attempt's");
	assert.deepEqual(await writeToolLog(null, "gh:1", summary, { ttlMs: 5000 }), { written: "skipped" });
	assert.deepEqual(await writeToolLog(redis, "gh:1", summary, { ttlMs: 0 }), { written: "skipped" });
	const logs = [];
	assert.deepEqual(await writeToolLog(fakeClient({ fail: true }), "gh:1", summary, { ttlMs: 5000, log: (e, f) => logs.push({ e, f }) }), { written: "failed" });
	assert.ok(!JSON.stringify(logs).includes("secret words") && !JSON.stringify(logs).includes("10.0.0.1"), JSON.stringify(logs));
	const t0 = Date.now();
	assert.deepEqual(await writeToolLog(fakeClient({ hang: true }), "gh:1", summary, { ttlMs: 5000, timeoutMs: 50 }), { written: "failed" });
	assert.ok(Date.now() - t0 < 2000, "a hung client is bounded");
});

const header = `${JSON.stringify({ type: "session", version: 3, id: "s1", timestamp: "2026-12-03T10:00:00.000Z", cwd: "/workspace" })}\n`;
const line = (entry) => `${JSON.stringify({ id: "e", parentId: null, timestamp: "2026-12-03T10:00:01.000Z", ...entry })}\n`;

function streamClient() {
	const c = fakeClient();
	c.multi = () => {
		const tx = { del: () => tx, xadd: () => tx, pexpire: () => tx, exec: async () => [] };
		return tx;
	};
	return c;
}

test("the opener: with the stream on and a lifetime, an attempt's failed calls are written at its finish; off without either", async () => {
	const redis = streamClient();
	const dir = tempDir("pi-tool-log-");
	const file = join(dir, "current.jsonl");
	writeFileSync(file, "");
	const open = makeLiveTranscriptOpener({ redis, transcripts: true, progress: false, pollMs: 3_600_000, now: () => AT, toolLogTtlMs: 7 * 86_400_000 });
	const pub = open({ file, jobId: "gh:tools-1", redact: (t) => String(t) });
	pub.start();
	appendFileSync(file, header + line(turn(call("a", "bash", { command: "npm test" }))) + line(result("a", "bash", "exit 1")));
	await pub.poll();
	await pub.finish("failed");
	assert.equal(redis.sets.length, 1);
	assert.equal(redis.sets[0].key, toolLogKeyFor("gh:tools-1"));
	assert.equal(redis.sets[0].ms, 7 * 86_400_000);
	assert.deepEqual(redis.sets[0].value.calls.map((c) => [c.tool, c.line, c.error]), [["bash", "npm test", "exit 1"]]);
	assert.equal(pub.toolLogSummary().failed, 1);
	const off = makeLiveTranscriptOpener({ redis, transcripts: false, progress: true, pollMs: 3_600_000, toolLogTtlMs: 1000 })({ file, jobId: "gh:tools-2", redact: (t) => String(t) });
	assert.equal(off.toolLogSummary(), null, "the transcript off: nothing of its text is kept");
	const noTtl = makeLiveTranscriptOpener({ redis, transcripts: true, pollMs: 3_600_000 })({ file, jobId: "gh:tools-3", redact: (t) => String(t) });
	assert.equal(noTtl.toolLogSummary(), null, "no lifetime given: no log");
});

const skillNote = (name, tier) => ({ type: "custom", customType: SKILL_USED_TYPE, data: { name, tier } });

test("the skills a run used: each kept once with how often it was noted; the marker says the runner reports them", () => {
	const t = makeToolLog();
	assert.equal(t.summary().skillsReported, false, "an image that says nothing");
	t.consume({ type: "custom", customType: SKILLS_REPORTED_TYPE, data: { reporting: true } }, AT);
	assert.deepEqual([t.summary().skills, t.summary().skillsReported], [[], true], "used none, and said so");
	t.consume(skillNote("fix", "repository"), AT);
	t.consume(skillNote("deploy", "overlay"), AT);
	t.consume(skillNote("fix", "repository"), AT);
	t.consume(skillNote("fix", "package"), AT);
	t.consume(skillNote("bad name!", "nowhere"), AT);
	t.consume(skillNote("old", "repository"), AT, { prior: true });
	t.consume(skillNote("deploy", "overlay"), AT, { replay: true });
	assert.deepEqual(t.summary().skills, [
		{ name: "fix", tier: "repository", count: 2 },
		{ name: "deploy", tier: "overlay", count: 1 },
		{ name: "fix", tier: "package", count: 1 },
		{ name: "?", tier: "other", count: 1 },
	]);
	const many = makeToolLog();
	for (let i = 0; i < TOOL_LOG_SKILLS_MAX + 5; i++) many.consume(skillNote(`s${i}`, "repository"), AT);
	assert.equal(many.summary().skills.length, TOOL_LOG_SKILLS_MAX);
	assert.equal(many.summary().skillsReported, true, "a note alone says the runner reports");
});

test("the write keeps a log that only says which skills were used, or that none were", async () => {
	const redis = fakeClient();
	assert.deepEqual(await writeToolLog(redis, "gh:s", { v: 1, failed: 0, calls: [], skills: [], skillsReported: true }, { ttlMs: 5000 }), { written: "set" }, "used none is worth saying");
	assert.deepEqual(await writeToolLog(redis, "gh:s", { v: 1, failed: 0, calls: [], skills: [{ name: "fix", tier: "repository", count: 1 }], skillsReported: true }, { ttlMs: 5000 }), { written: "set" });
	assert.deepEqual(await writeToolLog(redis, "gh:s", { v: 1, failed: 0, calls: [], skills: [], skillsReported: false }, { ttlMs: 5000 }), { written: "deleted" }, "an older image: nothing to say");
});

test("a kept short line is taken after the whole field is redacted, and a call waiting for its result holds only that", () => {
	const secret = "first-line-of-a-key\nsecond-line-of-a-key";
	const t = makeToolLog({ redact: makeRedactor({ values: [secret] }) });
	t.consume(turn(call("a", "bash", { command: `echo '${secret}'\n${"x".repeat(2_000_000)}` })), AT);
	t.consume(result("a", "bash", "no"), AT);
	const [kept] = t.summary().calls;
	assert.equal(kept.line, "echo '[redacted]' (1 more line)");
	assert.ok(!JSON.stringify(t.summary()).includes("first-line-of-a-key"));
});
