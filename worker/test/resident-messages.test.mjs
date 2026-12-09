import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { residentLeaseKey } from "../src/resident-lease.mjs";
import {
	RESIDENT_MESSAGE_EXPIRY_MS,
	RESIDENT_MESSAGE_RECORD_REASONS,
	RESIDENT_MESSAGE_REFUSALS,
	RESIDENT_MESSAGE_RESULTS,
	RESIDENT_MESSAGE_STATES,
	RESIDENT_MESSAGE_TEXT_MAX_BYTES,
	makeResidentMessages,
	residentMessageExpired,
	residentMessageKey,
	residentMessageOf,
	residentMessageText,
	residentMessageView,
	residentMessagesHour,
	residentMessagesOrderKey,
	residentMessagesRateKey,
	residentMessagesVersionKey,
	residentOutboxKey,
	residentReadsKey,
} from "../src/resident-messages.mjs";

// The resident message store's pure half (issue #1266, INT-RESIDENT-MESSAGES-KEY): the keys, the hour, the text's rules,
// the expiry a reader applies, the record reader, and every refusal decided before Valkey is asked. The scripts run in
// resident-messages.integration.test.mjs, against a real Valkey.

const AT = Date.parse("2026-12-09T10:59:59.999Z");
const ID = "0123456789abcdef0123456789abcdef";
const DIGEST = "e".repeat(64);
const record = (over = {}) => ({ v: 1, id: ID, to: "triage", from: { kind: "person", by: "ops" }, replyTo: null, at: AT, state: "queued", text: "hi", digest: DIGEST, ...over });
/** A client that fails the test if any write or read reaches it. */
const untouched = { eval: () => assert.fail("no script may run"), get: () => assert.fail("no read"), mget: () => assert.fail("no read"), zrange: () => assert.fail("no read"), zrevrange: () => assert.fail("no read") };

test("the keys: by the resident name rule and a 32-hex id only, the hour in UTC as YYYYMMDDHH", () => {
	assert.equal(residentMessageKey(ID), `resident:msg:${ID}`);
	assert.equal(residentMessagesOrderKey("triage"), "resident:msgs:order:triage");
	assert.equal(residentMessagesVersionKey("triage"), "resident:msgs:v:triage");
	assert.equal(residentOutboxKey("triage"), "resident:outbox:triage");
	assert.equal(residentMessagesHour(AT), "2026120910");
	assert.equal(residentMessagesHour(AT + 1), "2026120911");
	assert.equal(residentMessagesRateKey("triage", null, AT), "resident:msgs:rate:triage:2026120910");
	assert.equal(residentMessagesRateKey("triage", "labeler", AT), "resident:msgs:rate:triage:labeler:2026120910");
	assert.equal(residentReadsKey("triage", AT), "resident:reads:triage:2026120910");
	for (const bad of ["pi-x", "../x", "", null, "Triage"]) {
		assert.throws(() => residentMessagesOrderKey(bad), /not a resident name/, String(bad));
		assert.throws(() => residentMessagesRateKey("triage", bad === null ? "x" : bad, AT), /not a resident name/, String(bad));
	}
	assert.throws(() => residentMessageKey("x".repeat(32)), /not a message id/);
	assert.throws(() => residentMessagesHour(-1), /not an instant/);
});

test("the text: scrubbed as a steer message is, refused when empty, malformed or past 8 KiB after the scrub, never cut", () => {
	assert.deepEqual(residentMessageText("a\r\nb\u2028c\td\u200b"), { text: "a\nb\nc d" });
	assert.deepEqual(residentMessageText("x".repeat(RESIDENT_MESSAGE_TEXT_MAX_BYTES)), { text: "x".repeat(8192) });
	assert.deepEqual(residentMessageText("x".repeat(8193)), { refusal: "text-too-long" });
	assert.deepEqual(residentMessageText(`${"x".repeat(8192)}\u200b\u0000`), { text: "x".repeat(8192) }, "measured after the scrub");
	for (const raw of ["", "  \n ", "\u0000\u200b"]) assert.deepEqual(residentMessageText(raw), { refusal: "text-empty" }, JSON.stringify(raw));
	for (const raw of ["\ud800", null, 7, {}]) assert.deepEqual(residentMessageText(raw), { refusal: "text-invalid" }, String(raw));
	assert.equal(RESIDENT_MESSAGE_TEXT_MAX_BYTES, 8192);
});

test("expiry is a read: a person's queued or delivered message 7 days on reads expired, a resident's never, and the stored record is not touched", () => {
	const at = AT + RESIDENT_MESSAGE_EXPIRY_MS;
	assert.equal(residentMessageExpired(record(), at - 1), false);
	assert.equal(residentMessageExpired(record(), at), true);
	assert.equal(residentMessageExpired(record({ state: "delivered" }), at), true);
	for (const state of ["answered", "withdrawn", "refused"]) assert.equal(residentMessageExpired(record({ state }), at + 1), false, state);
	assert.equal(residentMessageExpired(record({ from: { kind: "resident", name: "labeler" } }), at + 1), false);
	const stored = record();
	assert.equal(residentMessageView(stored, at).state, "expired");
	assert.equal(stored.state, "queued");
	assert.equal(residentMessageView(stored, at - 1), stored);
	assert.equal(RESIDENT_MESSAGE_EXPIRY_MS, 7 * 86_400_000);
});

test("the record reader: its known fields only, a reply to a person in the person's shape, a newer version as newer, anything else null", () => {
	assert.deepEqual(residentMessageOf(JSON.stringify(record({ extra: "dropped" }))), record());
	const reply = record({ to: { kind: "person", by: "ops", x: 1 }, from: { kind: "resident", name: "triage" }, state: "delivered", deliveredAt: AT, host: "mini2", replyTo: ID });
	assert.deepEqual(residentMessageOf(reply).to, { kind: "person", by: "ops" });
	assert.deepEqual(residentMessageOf({ v: 2 }), { newer: true });
	assert.deepEqual(residentMessageOf(record({ state: "refused", reason: "rate", from: { kind: "resident", name: "labeler" } })).reason, "rate");
	for (const bad of [
		"{",
		null,
		record({ v: 0 }),
		record({ id: "x" }),
		record({ to: "pi-x" }),
		record({ to: { kind: "person", by: "ops" } }),
		record({ from: { kind: "person", by: "ops@example.com" } }),
		record({ state: "sent" }),
		record({ state: "refused" }),
		record({ state: "refused", reason: "fenced" }),
		record({ digest: "x" }),
		record({ replyTo: "x" }),
		record({ text: 1 }),
		record({ at: -1 }),
	]) assert.equal(residentMessageOf(bad), null, JSON.stringify(bad));
	for (const state of RESIDENT_MESSAGE_STATES) assert.ok(["queued", "delivered", "answered", "withdrawn", "refused", "expired"].includes(state));
	for (const reason of RESIDENT_MESSAGE_RECORD_REASONS) assert.ok(reason === "outbox-invalid" || RESIDENT_MESSAGE_REFUSALS.includes(reason), `${reason} is a refusal a send or reply records, or the outbox's own`);
	assert.deepEqual(RESIDENT_MESSAGE_RESULTS, ["queued", "withdrawn", "delivered", "answered", "recorded"]);
});

test("what is refused before Valkey is asked: a bad name, id, host, seq or reason, a person's name that is not a session's, and a fence that is not the resident's own lease", async () => {
	const s = makeResidentMessages({ redis: untouched, now: () => AT });
	const fence = { key: residentLeaseKey("triage"), value: "3:mini2:abc" };
	assert.deepEqual(await s.push({ to: "triage", by: "rob@example.com", text: "hi" }), { refused: "invalid" }, "never an email");
	assert.deepEqual(await s.push({ to: "triage", by: "ops", text: "" }), { refused: "text-empty" });
	assert.deepEqual(await s.withdraw({ id: "nope" }), { refused: "invalid" });
	assert.deepEqual(await s.deliver({ name: "triage", id: ID, seq: 1, host: "mini2", fence: { key: residentLeaseKey("labeler"), value: "3:mini2:abc" } }), { refused: "fenced" }, "another resident's lease is no fence");
	assert.deepEqual(await s.deliver({ name: "triage", id: ID, seq: 1, host: "mini2", fence: { key: residentLeaseKey("triage"), value: "" } }), { refused: "fenced" });
	assert.deepEqual(await s.deliver({ name: "triage", id: ID, seq: 1, host: "mini2", fence: null }), { refused: "fenced" });
	assert.deepEqual(await s.reply({ name: "triage", replyTo: ID, text: "x", host: "mini 2", fence }), { refused: "invalid" });
	assert.deepEqual(await s.send({ from: "triage", to: "Labeler", text: "x", declared: true, host: "mini2", fence }), { refused: "invalid" });
	assert.deepEqual(await s.send({ from: "triage", to: "labeler", text: "x", declared: true, host: "mini2", fence: { key: residentLeaseKey("labeler"), value: "1:mini3:x" } }), { refused: "fenced" }, "the sender's lease, never the recipient's");
	assert.deepEqual(await s.refuse({ from: "triage", to: "labeler", reason: "rate-ish", host: "mini2", fence }), { refused: "invalid" });
	assert.deepEqual(await s.thread("triage", { limit: 201 }), { refused: "invalid" });
	assert.deepEqual(await s.thread("triage", { now: -5 }), { refused: "invalid" });
	assert.deepEqual(await s.version("pi-x"), { refused: "invalid" });
	assert.throws(() => makeResidentMessages({ redis: {} }), /needs a Valkey client/);
	// A clock or an id source that is not one refuses rather than writing a record no reader takes.
	assert.deepEqual(await makeResidentMessages({ redis: untouched, now: () => Number.NaN }).push({ to: "triage", by: "ops", text: "hi" }), { refused: "invalid" });
	assert.deepEqual(await makeResidentMessages({ redis: untouched, now: () => AT, newId: () => "short" }).push({ to: "triage", by: "ops", text: "hi" }), { refused: "invalid" });
});

test("a Valkey fault is an error code naming no key or value, and a word outside the closed lists is no answer", async () => {
	const down = makeResidentMessages({ redis: { eval: async () => { throw Object.assign(new Error("resident:msg:secret"), { code: "ECONNREFUSED" }); } }, now: () => AT });
	assert.deepEqual(await down.push({ to: "triage", by: "ops", text: "hi" }), { error: "ECONNREFUSED" });
	const odd = makeResidentMessages({ redis: { eval: async () => ["sent", JSON.stringify(record())] }, now: () => AT });
	assert.deepEqual(await odd.push({ to: "triage", by: "ops", text: "hi" }), { error: "state-invalid" });
	const broken = makeResidentMessages({ redis: { eval: async () => ["queued", "{"] }, now: () => AT });
	assert.deepEqual(await broken.push({ to: "triage", by: "ops", text: "hi" }), { refused: "state-invalid" }, "a written word with no record it can read");
});

test("published as @edgehero/pi-dispatch/resident-messages, for the console's panel", () => {
	const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	assert.equal(pkg.exports["./resident-messages"], "./src/resident-messages.mjs");
});
