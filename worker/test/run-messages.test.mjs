import assert from "node:assert/strict";
import { test } from "node:test";
import { messageAuthorOf, messagesOfInbox, parseRunMessages, RUN_MESSAGES_MAX_BYTES, runMessagesKeyFor, writeRunMessages } from "../src/run-messages.mjs";
import { settleInbox } from "../src/inbox-settle.mjs";
import { STEER_MAX_MESSAGES } from "../src/steer-inbox.mjs";

const T0 = 1_800_000_000_000;
const id = (n) => n.toString(16).padStart(32, "0");
const entry = (n, over = {}) => ({ v: 1, id: id(n), mode: "steer", source: "console", author: { kind: "operator", by: "ops" }, text: "a word of mine", at: T0 + n, ...over });
const row = (n, over = {}) => ({ id: id(n), author: { kind: "operator", by: "ops" }, mode: "steer", source: "console", state: "delivered", at: T0 + n, bytes: 14, ...over });

test("a closed inbox becomes rows: who, when, how big and how it ended, never a word of the text", () => {
	const rows = messagesOfInbox({ entries: [entry(1), entry(2, { source: "forge", author: { kind: "forge", id: 42, association: "MEMBER" } }), entry(3)], state: { [id(1)]: "delivered", [id(2)]: "late" }, readAt: { [id(1)]: T0 + 9, [id(2)]: T0 + 9 } });
	assert.deepEqual(rows, [row(1, { readAt: T0 + 9 }), row(2, { source: "forge", author: { kind: "forge", id: 42, association: "MEMBER" }, state: "late" })], "a message with no state is no row, and only a delivered one was read");
	assert.ok(!JSON.stringify(rows).includes("word"));
});

test("a value read back is rebuilt by name: a text, a name outside its charset and a newer shape never ride along", () => {
	const good = JSON.stringify({ v: 1, messages: [{ ...row(1, { readAt: T0 }), text: "leaked" }, row(2, { author: { kind: "operator", by: "<b>" } }), { id: "x" }, null] });
	assert.deepEqual(parseRunMessages(good), { messages: [row(1, { readAt: T0 }), row(2, { author: null })] });
	for (const bad of [null, "", "{", "[]", JSON.stringify({ v: 2, messages: [] }), JSON.stringify({ v: 1 }), " ".repeat(RUN_MESSAGES_MAX_BYTES + 1)]) assert.ok(parseRunMessages(bad).invalid, String(bad).slice(0, 20));
	assert.equal(messageAuthorOf({ kind: "forge", id: 4, association: "member" }), null);
});

test("sixteen rows at every bound fit the value", () => {
	const wide = Array.from({ length: STEER_MAX_MESSAGES }, (_, n) => row(n + 1, { source: "forge", mode: "followUp", author: { kind: "forge", id: "0".repeat(8) + "-0000-0000-0000-" + "0".repeat(12), association: "A".repeat(40) }, bytes: 8192, readAt: Number.MAX_SAFE_INTEGER, at: Number.MAX_SAFE_INTEGER }));
	const raw = JSON.stringify({ v: 1, messages: wide });
	assert.ok(Buffer.byteLength(raw) < RUN_MESSAGES_MAX_BYTES / 2);
	assert.equal(parseRunMessages(raw).messages.length, STEER_MAX_MESSAGES);
});

test("written for the record's window by the run's id; a run that got none clears an earlier one's, and a fault costs the rows alone", async () => {
	const calls = [], logs = [];
	const redis = { set: async (...a) => (calls.push(["set", ...a]), "OK"), del: async (...a) => calls.push(["del", ...a]) };
	assert.deepEqual(await writeRunMessages(redis, "repeat:x:1", [row(1)], { ttlMs: 5000 }), { written: "set" });
	assert.deepEqual([calls[0][1], calls[0].slice(3)], ["run:messages:repeat_x_1", ["PX", 5000]]);
	assert.deepEqual(await writeRunMessages(redis, "r", [], { ttlMs: 5000 }), { written: "deleted" });
	assert.deepEqual(calls[1], ["del", runMessagesKeyFor("r")]);
	assert.deepEqual(await writeRunMessages(redis, "r", [row(1)], { ttlMs: null }), { written: "skipped" });
	assert.equal(calls.length, 2);
	const hangs = { set: () => new Promise(() => {}) };
	assert.deepEqual(await writeRunMessages(hangs, "r", [row(1)], { ttlMs: 5, timeoutMs: 5, log: (event, f) => logs.push([event, f]) }), { written: "failed" });
	assert.deepEqual(logs, [["run_messages_write_failed", { runId: "r" }]]);
});

test("the settle keeps them beside its counts, and an unwritable key changes neither the counts nor the late answer", async () => {
	const job = { id: "r1", attemptsMade: 0, opts: { attempts: 1 }, data: { kind: "local", folder: "/x", steer: true } };
	const inbox = { closeInbox: async () => ({ entries: [entry(1)], state: { [id(1)]: "delivered" }, readAt: { [id(1)]: T0 }, first: true }) };
	const sets = [];
	let late = 0;
	const settle = (redis) => settleInbox({ redis, job, result: { outcome: "completed" }, inbox, messagesTtlMs: 1000, onLateForge: async () => void late++ });
	assert.deepEqual(await settle({ set: async (k, v) => (sets.push([k, JSON.parse(v)]), "OK") }), { delivered: 1, late: 0, withdrawn: 0 });
	assert.deepEqual(sets, [["run:messages:r1", { v: 1, messages: [row(1, { readAt: T0 })] }]]);
	assert.deepEqual(await settle({ set: async () => { throw new Error("READONLY"); } }), { delivered: 1, late: 0, withdrawn: 0 });
	assert.equal(late, 2);
});
