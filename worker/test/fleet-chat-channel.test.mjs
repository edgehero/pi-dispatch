import assert from "node:assert/strict";
import { test } from "node:test";
import * as runner from "../../image/runner/src/fleet-chat.mjs";
import { CHAT_LINE_MAX_BYTES, CHAT_OUT_TYPES, CHAT_RECORD_MARKER, CHAT_STDIN_BUDGET_BYTES, chatFrameMac, chatRecordMac, createChatFrameWriter, createChatRecordReader, encodeChatFrame } from "../src/fleet-chat-channel.mjs";

// The fleet chat's channel, the worker's half against the runner's (issue #1191, INT-FLEET-CHAT-CHANNEL): each side
// states the format because neither package may import the other, and this file holds them byte for byte.

const KEY = "9c".repeat(32);

test("the two halves agree byte for byte: domains, marker, frame encoding, MACs, record types and the stdin budget (#1191)", () => {
	assert.equal(CHAT_RECORD_MARKER, runner.CHAT_RECORD_MARKER);
	assert.deepEqual(CHAT_OUT_TYPES, runner.CHAT_OUT_TYPES);
	assert.equal(CHAT_STDIN_BUDGET_BYTES, runner.CHAT_STDIN_BUDGET_BYTES);
	assert.ok(CHAT_LINE_MAX_BYTES > (runner.CHAT_RECORD_MAX_BYTES * 4) / 3 + 200, "a record at the runner's cap fits a line");
	for (const payload of [{ t: "setup", instructions: "x", skills: [], docs: [], tools: [] }, { t: "turn", turn: "t0000001", conv: "c0000001", text: "ünïcode\nand a newline" }]) {
		assert.deepEqual(encodeChatFrame(KEY, 7, payload), runner.encodeChatFrame(KEY, 7, payload));
	}
	assert.equal(chatFrameMac(KEY, 3, "{}"), runner.chatFrameMac(KEY, 3, "{}"));
	assert.equal(chatRecordMac(KEY, 3, "done", "e30="), runner.chatRecordMac(KEY, 3, "done", "e30="));
	// What the worker writes, the runner's decoder reads.
	const frames = [];
	const d = runner.createChatFrameDecoder({ key: KEY, onFrame: (f) => frames.push(f) });
	const w = createChatFrameWriter({ key: KEY, write: (b) => d.push(b) });
	w.send({ t: "turn", turn: "t0000001", conv: "c0000001", text: "hi" });
	w.send({ t: "stop", turn: "t0000001" });
	assert.deepEqual(frames.map((f) => [f.seq, f.t]), [[1, "turn"], [2, "stop"]]);
});

test("the frame writer stops at the budget, the key frame's bytes counted, and after close (#1191)", () => {
	const out = [];
	const one = encodeChatFrame(KEY, 1, { t: "stop", turn: "t0000001" }).length;
	const w = createChatFrameWriter({ key: KEY, write: (b) => out.push(b), consumed: 84, budget: 84 + one });
	assert.equal(w.send({ t: "stop", turn: "t0000001" }), true);
	assert.equal(w.send({ t: "stop", turn: "t0000001" }), false, "past the budget: nothing written, the runner would break on it");
	assert.equal(out.length, 1);
	const c = createChatFrameWriter({ key: KEY, write: (b) => out.push(b) });
	c.close();
	assert.equal(c.send({ t: "stop", turn: "t0000001" }), false);
});

test("the record reader: what the runner's recorder writes, cut anywhere, comes out whole and in order; everything else goes to the log untouched (#1191)", () => {
	const lines = [];
	const rec = runner.createChatRecorder({ key: KEY, write: (l) => lines.push(l) });
	rec.send("ready", {});
	rec.send("chunk", { turn: "t0000001", part: { type: "text-delta", id: "1", delta: "two\nruns" } });
	rec.send("done", { turn: "t0000001", conv: "c0000001", message: null, usage: null, saved: true });
	const stream = Buffer.from(`pi starting\n${lines[0]}some log line\n${lines[1]}${lines[2]}tail without newline`);
	const got = [];
	const other = [];
	const drops = [];
	const r = createChatRecordReader({ key: KEY, onRecord: (x) => got.push(x), onOther: (b) => other.push(b.toString()), onDrop: (w) => drops.push(w) });
	for (let i = 0; i < stream.length; i += 5) r.push(stream.subarray(i, i + 5));
	r.end();
	assert.deepEqual(got.map((x) => [x.seq, x.type]), [[1, "ready"], [2, "chunk"], [3, "done"]]);
	assert.equal(got[1].payload.part.delta, "two\nruns");
	assert.equal(other.join(""), "pi starting\nsome log line\ntail without newline", "the log gets the resident's output, and no record");
	assert.deepEqual(drops, []);
});

test("a record that does not verify, skips or repeats a seq, names an unknown type, or runs past the line bound is dropped and said (#1191)", () => {
	const good = (seq, type, payload) => runner.chatRecordLine(KEY, seq, type, payload);
	const forged = runner.chatRecordLine("de".repeat(32), 1, "done", {});
	const b64 = Buffer.from("{}").toString("base64");
	const unknown = `${CHAT_RECORD_MARKER}2 exit ${chatRecordMac(KEY, 2, "exit", b64)} ${b64}\n`;
	const got = [];
	const drops = [];
	const r = createChatRecordReader({ key: KEY, onRecord: (x) => got.push(x.seq), onDrop: (w) => drops.push(w) });
	r.push(Buffer.from(forged + good(1, "ready", {}) + good(1, "ready", {}) + good(3, "chunk", {}) + unknown + good(2, "ready", {})));
	// A replay is dropped; one past a gap is taken and the gap said, so a lost record never silences the rest.
	assert.deepEqual(got, [1, 3]);
	assert.deepEqual(drops, ["mac", "order", "gap", "order", "order"]);
	const long = createChatRecordReader({ key: KEY, onRecord: (x) => got.push(x.seq), onDrop: (w) => drops.push(w), lineMax: 64 });
	long.push(Buffer.from(`${CHAT_RECORD_MARKER}1 chunk ${"a".repeat(64)} ${"b".repeat(200)}`));
	long.push(Buffer.from("more\n"));
	long.push(Buffer.from(good(1, "ready", {}).slice(0, 60)));
	assert.equal(drops.at(-1), "long");
	// Every chunk of an over-long record's line is dropped, none of it reaches the log.
	const logged = [];
	const big = createChatRecordReader({ key: KEY, onOther: (b) => logged.push(b.toString()), onDrop: () => {}, lineMax: 64 });
	big.push(Buffer.from(`${CHAT_RECORD_MARKER}1 chunk ${"a".repeat(80)}`));
	big.push(Buffer.from("b".repeat(80)));
	big.push(Buffer.from("c".repeat(10) + "\nplain line\n"));
	assert.deepEqual(logged, ["plain line\n"]);
});
