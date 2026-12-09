import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
import {
	RESIDENT_MESSAGE_EXPIRY_MS,
	RESIDENT_MESSAGE_REFUSALS,
	RESIDENT_MESSAGE_RESULTS,
	RESIDENT_MESSAGE_TTL_MS,
	RESIDENT_MESSAGES_KEPT,
	RESIDENT_MESSAGES_PEOPLE_OPEN_MAX,
	RESIDENT_MESSAGES_RATE_TTL_MS,
	RESIDENT_MESSAGES_READ_MAX,
	makeResidentMessages,
	residentMessageKey,
	residentMessagesOrderKey,
	residentMessagesRateKey,
	residentMessagesVersionKey,
	residentOutboxKey,
} from "../src/resident-messages.mjs";

// The resident message store (issue #1266, INT-RESIDENT-MESSAGES-KEY) against a real Valkey, where its one script runs:
// every word it answers, the caps (16 open from people, 8 KiB, 30 an hour per sender and 10 per pair), the fences of the
// real resident lease, one reply per message, the trim to 200, both threads' counters, expiry at 7 days on an injected
// clock, and the keys' lives. Gated on VALKEY_TEST_URL (required in CI); every name here is new and every key removed.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-messages.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

const AT = Date.parse("2026-12-09T10:00:00.000Z");
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
let redis;
const names = [];
const ids = new Set();
const leases = [];
/** Every word an answer carried, so the last test can say each closed word was met. */
const seen = new Set();

async function world() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		// Database 0, the suite's shared never-flushed one: every name here is unique and its keys are removed after.
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, set: (v) => { at = v; }, tick: (ms = 1000) => { at += ms; } };
	const store = makeResidentMessages({ redis, now: clock.now });
	const name = () => {
		const n = `m${randomBytes(5).toString("hex")}`;
		names.push(n);
		return n;
	};
	/** The store's methods, each answer's word kept and each record's id noted for the cleanup; the clock moves a second. */
	const s = new Proxy(store, {
		get: (target, key) => async (...args) => {
			const out = await target[key](...args);
			clock.tick();
			for (const r of [out.record, out.original, ...(out.records ?? [])]) if (r?.id) ids.add(r.id);
			if (typeof out.result === "string") seen.add(out.result);
			if (typeof out.refused === "string") seen.add(out.refused);
			return out;
		},
	});
	const lease = async (n, host = "mini2") => {
		const l = makeResidentLease({ redis, name: n, host, now: clock.now });
		assert.equal((await l.acquire()).held, true);
		leases.push(l);
		return l;
	};
	const fence = (l) => ({ key: l.key, value: l.value() });
	const version = async (n) => (await store.version(n)).version;
	return { s, store, clock, name, lease, fence, version };
}

test.after(async () => {
	if (!redis) return;
	for (const l of leases) await l.release();
	for (const n of names) {
		const thread = await redis.zrange(residentMessagesOrderKey(n), 0, -1);
		for (const id of thread) ids.add(id);
		await redis.del(residentMessagesOrderKey(n), residentMessagesVersionKey(n), residentOutboxKey(n), residentLeaseKey(n), residentGenKey(n));
		let cursor = "0";
		do {
			const [next, found] = await redis.scan(cursor, "MATCH", `resident:msgs:rate:${n}:*`, "COUNT", 500);
			if (found.length) await redis.del(...found);
			cursor = next;
		} while (cursor !== "0");
	}
	for (const id of ids) await redis.del(residentMessageKey(id));
	await redis.quit();
});

test("push: a person's message queued, refused for its text (8 KiB, never cut), an unknown replyTo or 16 already open; withdraw says whether it was delivered (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, name, lease, fence, version } = await world();
	const a = name();
	const first = await s.push({ to: a, by: "ops", text: "Please look at acme/app#140 first.\r\n" });
	assert.equal(first.result, "queued");
	assert.deepEqual({ ...first.record, id: "x" }, { v: 1, id: "x", to: a, from: { kind: "person", by: "ops" }, replyTo: null, at: AT, state: "queued", text: "Please look at acme/app#140 first.\n", digest: sha("Please look at acme/app#140 first.\n") });
	assert.match(first.record.id, /^[0-9a-f]{32}$/);
	assert.equal(await version(a), 1, "the push raised the thread's counter");
	// Its text: scrubbed as a steer message is, at most 8 KiB after it, refused past it and never cut, and nothing written.
	const full = await s.push({ to: a, by: "ops", text: "x".repeat(8192) });
	assert.equal(full.result, "queued");
	assert.equal(full.record.text.length, 8192);
	for (const [text, word] of [["x".repeat(8193), "text-too-long"], [`${"é".repeat(4096)}x`, "text-too-long"], [" \u0000\t\u200b ", "text-empty"], ["half \ud800", "text-invalid"], [42, "text-invalid"]]) {
		assert.deepEqual(await s.push({ to: a, by: "ops", text }), { refused: word }, JSON.stringify(text).slice(0, 40));
	}
	for (const bad of [{ to: "pi-x", by: "ops", text: "t" }, { to: a, by: "Ops Rob", text: "t" }, { to: a, by: "ops@example.com", text: "t" }, { to: a, by: "ops", text: "t", replyTo: "nope" }]) assert.deepEqual(await s.push(bad), { refused: "invalid" }, JSON.stringify(bad));
	assert.deepEqual(await s.push({ to: a, by: "ops", text: "t", replyTo: "f".repeat(32) }), { refused: "unknown" }, "a replyTo that is not on its thread");
	assert.equal(await version(a), 2, "no refusal wrote anything");
	assert.equal((await s.push({ to: a, by: "ann", text: "and this", replyTo: first.record.id })).record.replyTo, first.record.id);
	// Sixteen open from people at once: the seventeenth is refused, and one withdrawn makes room.
	for (let i = 3; i < RESIDENT_MESSAGES_PEOPLE_OPEN_MAX; i++) assert.equal((await s.push({ to: a, by: "ops", text: `n${i}` })).result, "queued");
	assert.equal((await s.openFromPeople(a)).records.length, 16);
	assert.deepEqual(await s.push({ to: a, by: "ops", text: "one too many" }), { refused: "messages-full" });
	const withdrawn = await s.withdraw({ id: full.record.id });
	assert.deepEqual([withdrawn.result, withdrawn.record.state, withdrawn.delivered], ["withdrawn", "withdrawn", false], "it never reached its inbox");
	assert.equal((await s.push({ to: a, by: "ops", text: "room again" })).result, "queued");
	// A delivered one may have been read: withdraw says so.
	const l = await lease(a);
	assert.equal((await s.deliver({ name: a, id: first.record.id, seq: 1, host: "mini2", declared: true, fence: fence(l) })).result, "delivered");
	const late = await s.withdraw({ id: first.record.id });
	assert.deepEqual([late.result, late.delivered], ["withdrawn", true]);
	assert.equal(late.record.host, undefined, "the console wrote its last state, so no worker is named");
	assert.deepEqual(await s.withdraw({ id: first.record.id }), { refused: "not-open" });
	assert.deepEqual(await s.withdraw({ id: "e".repeat(32) }), { refused: "unknown" });
	assert.deepEqual(await s.withdraw({ id: "e" }), { refused: "invalid" });
});

test("expiry at 7 days, read from an injected clock: a person's open message reads expired everywhere, and no script delivers, withdraws or answers it (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, clock, name, lease, fence } = await world();
	const a = name();
	const l = await lease(a);
	const queued = await s.push({ to: a, by: "ops", text: "queued and never delivered" });
	const delivered = await s.push({ to: a, by: "ops", text: "delivered and never answered" });
	await s.deliver({ name: a, id: delivered.record.id, seq: 1, host: "mini2", declared: true, fence: fence(l) });
	const just = queued.record.at + RESIDENT_MESSAGE_EXPIRY_MS - 1;
	assert.equal((await s.thread(a, { now: just })).records.filter((r) => r.state === "expired").length, 0, "a millisecond before its 7 days");
	clock.set(queued.record.at + RESIDENT_MESSAGE_EXPIRY_MS + 5000);
	const thread = await s.thread(a);
	assert.deepEqual(thread.records.map((r) => r.state), ["expired", "expired"], "both read expired, the stored state left as it was");
	assert.equal((await s.read(queued.record.id)).record.state, "queued");
	assert.deepEqual((await s.openFromPeople(a)).records, [], "and neither counts as open");
	assert.deepEqual((await s.queued(a)).records, []);
	assert.deepEqual(await s.deliver({ name: a, id: queued.record.id, seq: 2, host: "mini2", declared: true, fence: fence(l) }), { refused: "expired" });
	assert.deepEqual(await s.withdraw({ id: delivered.record.id }), { refused: "expired" });
	const answered = await s.reply({ name: a, replyTo: delivered.record.id, text: "too late", host: "mini2", fence: fence(l) });
	assert.equal(answered.refused, "expired");
	assert.deepEqual([answered.record.state, answered.record.reason, answered.record.to], ["refused", "expired", { kind: "person", by: "ops" }], "recorded on the replier's thread");
});

test("deliver and reply behind the recipient's and the replier's leases: a stale or another's fence writes nothing, and one reply per message (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, name, lease, fence, version } = await world();
	const a = name();
	const b = name();
	const la = await lease(a);
	const lb = await lease(b, "mini3");
	const asked = await s.push({ to: a, by: "ops", text: "Which queue for #140?" });
	const id = asked.record.id;
	// The fence: no fence, another resident's lease, and a stale value of its own lease, each refused before any write.
	const before = await version(a);
	assert.deepEqual(await s.deliver({ name: a, id, seq: 1, host: "mini2" }), { refused: "fenced" });
	assert.deepEqual(await s.deliver({ name: a, id, seq: 1, host: "mini2", fence: fence(lb) }), { refused: "fenced" });
	assert.deepEqual(await s.deliver({ name: a, id, seq: 1, host: "mini2", fence: { key: la.key, value: `${la.value()}0` } }), { refused: "fenced" });
	const stale = fence(la);
	await la.release();
	assert.equal((await la.acquire()).held, true, "a new holder of the same lease, with a new value");
	assert.deepEqual(await s.deliver({ name: a, id, seq: 1, host: "mini2", fence: stale }), { refused: "fenced" }, "the old holder's fence");
	assert.equal(await version(a), before, "nothing was written");
	assert.equal((await s.read(id)).record.state, "queued");
	// Delivered, and again with its seq after a crash (nothing written), never under another seq.
	const delivered = await s.deliver({ name: a, id, seq: 7, host: "mini2", declared: true, fence: fence(la) });
	assert.equal(delivered.result, "delivered");
	assert.deepEqual([delivered.record.state, delivered.record.seq, delivered.record.host, typeof delivered.record.deliveredAt], ["delivered", 7, "mini2", "number"]);
	const v = await version(a);
	assert.equal((await s.deliver({ name: a, id, seq: 7, host: "mini2", declared: true, fence: fence(la) })).result, "delivered");
	assert.equal(await version(a), v, "the same delivery again writes nothing");
	assert.deepEqual(await s.deliver({ name: a, id, seq: 8, host: "mini2", declared: true, fence: fence(la) }), { refused: "not-queued" });
	assert.deepEqual(await s.deliver({ name: b, id, seq: 1, host: "mini3", fence: fence(lb) }), { refused: "not-addressed" });
	assert.deepEqual(await s.deliver({ name: a, id: "d".repeat(32), seq: 1, host: "mini2", fence: fence(la) }), { refused: "unknown" });
	for (const bad of [{ seq: 0 }, { seq: 1_000_000 }, { host: "a:b" }, { id: "x" }]) assert.deepEqual(await s.deliver({ name: a, id, seq: 1, host: "mini2", fence: fence(la), ...bad }), { refused: "invalid" }, JSON.stringify(bad));
	// The reply: behind the replier's lease, addressed back to the person in the person's shape, read as delivered.
	assert.deepEqual(await s.reply({ name: a, replyTo: id, text: "fix", host: "mini2", fence: stale }), { refused: "fenced" });
	assert.deepEqual(await s.reply({ name: b, replyTo: id, text: "not mine", host: "mini3", fence: fence(lb) }), { refused: "not-addressed" }, "and nothing recorded");
	assert.deepEqual(await s.reply({ name: a, replyTo: "c".repeat(32), text: "?", host: "mini2", fence: fence(la) }), { refused: "unknown" });
	const answered = await s.reply({ name: a, replyTo: id, text: "Queue a fix.", host: "mini2", fence: fence(la) });
	assert.equal(answered.result, "answered");
	assert.deepEqual({ ...answered.record, id: "x", at: 0, deliveredAt: 0 }, { v: 1, id: "x", to: { kind: "person", by: "ops" }, from: { kind: "resident", name: a }, replyTo: id, at: 0, state: "delivered", deliveredAt: 0, text: "Queue a fix.", digest: sha("Queue a fix."), host: "mini2" });
	assert.deepEqual([answered.original.state, answered.original.answerId, answered.original.host], ["answered", answered.record.id, "mini2"]);
	// One reply per message: the second is refused and recorded on the replier's thread, and the original keeps its answer.
	const again = await s.reply({ name: a, replyTo: id, text: "Actually, a review.", host: "mini2", fence: fence(la) });
	assert.equal(again.refused, "already-answered");
	assert.deepEqual([again.record.state, again.record.reason, again.record.text], ["refused", "already-answered", "Actually, a review."]);
	assert.equal((await s.read(id)).record.answerId, answered.record.id);
	// A reply's own text is held to the message's rules: refused for it, and recorded with no text.
	const other = await s.push({ to: a, by: "ann", text: "Anything for me?" });
	const long = await s.reply({ name: a, replyTo: other.record.id, text: "y".repeat(8193), host: "mini2", fence: fence(la) });
	assert.deepEqual([long.refused, long.record.text, long.record.digest], ["text-too-long", "", sha("")]);
	assert.equal((await s.read(other.record.id)).record.state, "queued", "a refused reply answers nothing");
	// A withdrawn message takes no reply.
	await s.withdraw({ id: other.record.id });
	assert.equal((await s.reply({ name: a, replyTo: other.record.id, text: "ok", host: "mini2", fence: fence(la) })).refused, "not-open");
	const thread = (await s.thread(a)).records;
	assert.deepEqual(thread.slice(0, 4).map((r) => [r.state, r.reason ?? null]), [["refused", "not-open"], ["refused", "text-too-long"], ["withdrawn", null], ["refused", "already-answered"]], "newest written first, each where it was made, whatever its state now");
});

test("send: a declared pair on both threads with both counters raised, 30 an hour per sender and 10 per pair, and every refusal recorded on the sender's thread only (live Valkey)", { skip, timeout: 60_000 }, async () => {
	const { s, clock, name, lease, fence, version } = await world();
	const [a, b, c, d, e] = [name(), name(), name(), name(), name()];
	const la = await lease(a);
	const lb = await lease(b, "mini3");
	const sent = await s.send({ from: a, to: b, text: "triage done: #140 is a bug", declared: true, host: "mini2", fence: fence(la) });
	assert.equal(sent.result, "queued");
	assert.deepEqual([sent.record.from, sent.record.to, sent.record.state, sent.record.host], [{ kind: "resident", name: a }, b, "queued", "mini2"]);
	assert.deepEqual([await version(a), await version(b)], [1, 1], "the counter of both threads");
	assert.deepEqual((await s.thread(a)).records.map((r) => r.id), [sent.record.id]);
	assert.deepEqual((await s.thread(b)).records.map((r) => r.id), [sent.record.id]);
	assert.deepEqual((await s.queued(b)).records.map((r) => r.id), [sent.record.id], "what b's worker delivers next");
	assert.deepEqual((await s.queued(a)).records, [], "a's own message is not a's to deliver");
	// Not declared on both sides: refused, and recorded on the sender's thread alone, so b's thread and counter stay.
	const undeclared = await s.send({ from: a, to: b, text: "psst", declared: false, host: "mini2", fence: fence(la) });
	assert.deepEqual([undeclared.refused, undeclared.record.state, undeclared.record.reason], ["not-declared", "refused", "not-declared"]);
	assert.deepEqual([await version(a), await version(b)], [2, 1]);
	assert.equal((await s.thread(b)).records.length, 1);
	assert.equal((await s.send({ from: a, to: a, text: "self", declared: true, host: "mini2", fence: fence(la) })).refused, "not-declared", "a resident never declares itself");
	const long = await s.send({ from: a, to: b, text: "z".repeat(8193), declared: true, host: "mini2", fence: fence(la) });
	assert.deepEqual([long.refused, long.record.text, long.record.digest], ["text-too-long", "", sha("")], "refused, not cut, and its text not kept");
	assert.deepEqual(await s.send({ from: a, to: b, text: "t", declared: true, host: "mini2", fence: fence(lb) }), { refused: "fenced" }, "the sender's lease, not the recipient's");
	assert.equal(await redis.get(residentMessagesRateKey(a, null, clock.now())), "4", "every refusal past the fence counts toward the sender's hour, as a send does");
	// The next UTC hour, its own counts. Ten to one resident, and the eleventh refused for the pair, kept and counted.
	clock.set(Date.parse("2026-12-09T11:00:00.000Z"));
	for (let i = 0; i < 10; i++) assert.equal((await s.send({ from: a, to: b, text: `b${i}`, declared: true, host: "mini2", fence: fence(la) })).result, "queued");
	const pairCapped = await s.send({ from: a, to: b, text: "b10", declared: true, host: "mini2", fence: fence(la) });
	assert.deepEqual([pairCapped.refused, pairCapped.record.reason], ["rate", "rate"]);
	assert.equal(await redis.get(residentMessagesRateKey(a, b, clock.now())), "10");
	// Thirty an hour in all, refusals counted: eleven so far, ten to c, nine to d, and then nothing more is kept.
	for (let i = 0; i < 10; i++) assert.equal((await s.send({ from: a, to: c, text: `c${i}`, declared: true, host: "mini2", fence: fence(la) })).result, "queued");
	for (let i = 0; i < 9; i++) assert.equal((await s.send({ from: a, to: d, text: `d${i}`, declared: true, host: "mini2", fence: fence(la) })).result, "queued");
	assert.equal(await redis.get(residentMessagesRateKey(a, null, clock.now())), "30");
	const threadBefore = await redis.zcard(residentMessagesOrderKey(a));
	assert.deepEqual(await s.send({ from: a, to: e, text: "e0", declared: true, host: "mini2", fence: fence(la) }), { refused: "rate", over: true }, "past its hour: refused, kept nowhere, and said to be past it");
	assert.deepEqual(await s.send({ from: a, to: e, text: "psst", declared: false, host: "mini2", fence: fence(la) }), { refused: "not-declared", over: true }, "a refusal past its hour is its word alone, said to be past it");
	assert.deepEqual(await s.send({ from: a, to: e, text: "", declared: true, host: "mini2", fence: fence(la) }), { refused: "text-empty", over: true });
	assert.equal(await redis.zcard(residentMessagesOrderKey(a)), threadBefore, "so refusals fill a thread no faster than sends");
	assert.equal(await redis.get(residentMessagesRateKey(a, null, clock.now())), "30");
	// The next UTC hour opens new counters.
	clock.set(Date.parse("2026-12-09T12:00:00.000Z"));
	assert.equal((await s.send({ from: a, to: e, text: "e1", declared: true, host: "mini2", fence: fence(la) })).result, "queued");
	assert.equal((await s.send({ from: a, to: b, text: "b11", declared: true, host: "mini2", fence: fence(la) })).result, "queued");
	// A resident's message is never a person's to withdraw.
	assert.deepEqual(await s.withdraw({ id: sent.record.id }), { refused: "not-person" });
	// b answers a's first message: back on a's thread, queued for a's worker, counted toward b's own caps.
	const answered = await s.reply({ name: b, replyTo: sent.record.id, text: "labeled", declared: true, host: "mini3", fence: fence(lb) });
	assert.deepEqual([answered.result, answered.record.to, answered.record.state, answered.original.state], ["answered", a, "queued", "answered"]);
	assert.equal((await s.queued(a)).records.at(-1).id, answered.record.id);
	assert.equal(await redis.get(residentMessagesRateKey(b, a, clock.now())), "1");
	// refuse: an outbox entry its worker refused, recorded where it names its recipient, by `to` or by the message it answers.
	const recorded = await s.refuse({ from: a, to: b, reason: "outbox-invalid", text: "half an entry", host: "mini2", fence: fence(la) });
	assert.deepEqual([recorded.result, recorded.record.state, recorded.record.reason, recorded.record.to, recorded.record.text], ["recorded", "refused", "outbox-invalid", b, "half an entry"]);
	const back = await s.refuse({ from: a, replyTo: answered.record.id, reason: "text-too-long", host: "mini2", fence: fence(la) });
	assert.deepEqual([back.result, back.record.to], ["recorded", b], "the sender of the message it answers");
	assert.deepEqual(await s.refuse({ from: a, replyTo: "b".repeat(32), reason: "outbox-invalid", host: "mini2", fence: fence(la) }), { refused: "unknown" });
	assert.deepEqual(await s.refuse({ from: a, replyTo: sent.record.id, reason: "outbox-invalid", host: "mini2", fence: fence(la) }), { refused: "unknown" }, "a message a sent is not one it answers");
	for (const bad of [{ reason: "fenced" }, { reason: "made-up" }, { to: null, replyTo: null }]) assert.deepEqual(await s.refuse({ from: a, to: b, reason: "outbox-invalid", host: "mini2", fence: fence(la), ...bad }), { refused: "invalid" }, JSON.stringify(bad));
	assert.equal(await redis.get(residentMessagesRateKey(a, null, clock.now())), "6", "two sends, two recorded refusals and (issue #1266) two refusals that named nobody, each counted as a kept one is");
	for (let i = 0; i < 26; i++) await s.refuse({ from: a, to: b, reason: "outbox-invalid", host: "mini2", fence: fence(la) });
	assert.deepEqual(await s.refuse({ from: a, to: b, reason: "outbox-invalid", host: "mini2", fence: fence(la) }), { refused: "rate", over: true }, "and past the hour a refused entry is kept nowhere either");
	assert.equal((await s.thread(b)).records.some((r) => r.state === "refused"), false, "no refused attempt ever reaches the recipient's thread");
});

test("a pair no longer declared carries nothing more: deliver refuses what it left queued, and an answer to the other resident is refused (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, name, lease, fence, version } = await world();
	const a = name();
	const b = name();
	const la = await lease(a);
	const lb = await lease(b, "mini3");
	const first = await s.send({ from: a, to: b, text: "one", declared: true, host: "mini2", fence: fence(la) });
	const second = await s.send({ from: a, to: b, text: "two", declared: true, host: "mini2", fence: fence(la) });
	// Its entry narrowed before the delivery: refused, never delivered, and off the recipient's thread.
	const va = await version(a);
	const refused = await s.deliver({ name: b, id: first.record.id, seq: 1, host: "mini3", fence: fence(lb) });
	assert.equal(refused.refused, "not-declared");
	assert.deepEqual([refused.record.state, refused.record.reason, refused.record.host, refused.record.seq], ["refused", "not-declared", "mini3", undefined]);
	assert.deepEqual((await s.thread(b)).records.map((r) => r.id), [second.record.id], "only the sender's thread keeps it");
	assert.ok((await s.thread(a)).records.some((r) => r.id === first.record.id && r.state === "refused"));
	assert.ok((await version(a)) > va, "and the sender's thread is told");
	assert.deepEqual((await s.queued(b)).records.map((r) => r.id), [second.record.id]);
	assert.deepEqual(await s.deliver({ name: b, id: first.record.id, seq: 1, host: "mini3", declared: true, fence: fence(lb) }), { refused: "not-queued" }, "refused for good");
	// Declared again: the other one goes.
	assert.equal((await s.deliver({ name: b, id: second.record.id, seq: 2, host: "mini3", declared: true, fence: fence(lb) })).result, "delivered");
	// An answer to a resident goes only while the pair is declared; one to a person never needs it.
	const noPair = await s.reply({ name: b, replyTo: second.record.id, text: "ack", host: "mini3", fence: fence(lb) });
	assert.deepEqual([noPair.refused, noPair.record.state, noPair.record.to], ["not-declared", "refused", a]);
	assert.equal((await s.read(second.record.id)).record.state, "delivered", "a refused answer answers nothing");
	assert.equal((await s.reply({ name: b, replyTo: second.record.id, text: "ack", declared: true, host: "mini3", fence: fence(lb) })).result, "answered");
	const asked = await s.push({ to: b, by: "ops", text: "status?" });
	assert.equal((await s.deliver({ name: b, id: asked.record.id, seq: 3, host: "mini3", declared: true, fence: fence(lb) })).result, "delivered", "a person's message needs no pair, only its own way in");
	assert.equal((await s.reply({ name: b, replyTo: asked.record.id, text: "fine", host: "mini3", fence: fence(lb) })).result, "answered", "and an answer to a person needs nothing declared");
	// Issue #1266: an entry that no longer says messages.people (the delivery's reading, `declared`) refuses a person's
	// message it left queued, kept on the recipient's thread, where a person reads it, never delivered.
	const vb = await version(b);
	const late = await s.push({ to: b, by: "ann", text: "anyone?" });
	const shut = await s.deliver({ name: b, id: late.record.id, seq: 4, host: "mini3", fence: fence(lb) });
	assert.deepEqual([shut.refused, shut.record.state, shut.record.reason, shut.record.seq], ["not-declared", "refused", "not-declared", undefined]);
	assert.ok((await s.thread(b)).records.some((r) => r.id === late.record.id && r.state === "refused"), "on the recipient's thread");
	assert.ok((await version(b)) > vb + 1, "which is told");
	assert.deepEqual((await s.openFromPeople(b)).records.map((r) => r.id), [], "and it holds no place among the open ones");
});

test("an answer past the hourly caps is refused: kept while its sender is inside its hour, its word alone past it (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, clock, name, lease, fence } = await world();
	const [a, b, c, d] = [name(), name(), name(), name()];
	const la = await lease(a);
	const lb = await lease(b, "mini3");
	const m1 = await s.send({ from: a, to: b, text: "m1", declared: true, host: "mini2", fence: fence(la) });
	const m2 = await s.send({ from: a, to: b, text: "m2", declared: true, host: "mini2", fence: fence(la) });
	// b's ten to a this hour fill the pair: the answer to m1 is refused for it, kept on b's thread and counted.
	for (let i = 0; i < 10; i++) assert.equal((await s.send({ from: b, to: a, text: `a${i}`, declared: true, host: "mini3", fence: fence(lb) })).result, "queued");
	const pair = await s.reply({ name: b, replyTo: m1.record.id, text: "seen", declared: true, host: "mini3", fence: fence(lb) });
	assert.deepEqual([pair.refused, pair.record.reason], ["rate", "rate"]);
	assert.equal((await s.read(m1.record.id)).record.state, "queued", "nothing answered");
	// Thirty in all: eleven counted, ten to c and nine to d, then the answer to m2 is refused and kept nowhere.
	for (let i = 0; i < 10; i++) await s.send({ from: b, to: c, text: `c${i}`, declared: true, host: "mini3", fence: fence(lb) });
	for (let i = 0; i < 9; i++) await s.send({ from: b, to: d, text: `d${i}`, declared: true, host: "mini3", fence: fence(lb) });
	assert.equal(await redis.get(residentMessagesRateKey(b, null, clock.now())), "30");
	assert.deepEqual(await s.reply({ name: b, replyTo: m2.record.id, text: "seen", declared: true, host: "mini3", fence: fence(lb) }), { refused: "rate", over: true });
	clock.set(Date.parse("2026-12-09T11:00:00.000Z"));
	assert.equal((await s.reply({ name: b, replyTo: m2.record.id, text: "seen", declared: true, host: "mini3", fence: fence(lb) })).result, "answered", "the next hour takes it");
});

test("the trim: a thread keeps its newest 200 but never a message still owed, and an id trimmed off goes with its record unless another thread holds it (live Valkey)", { skip, timeout: 120_000 }, async () => {
	const { s, clock, name, lease, fence } = await world();
	const a = name();
	const b = name();
	const la = await lease(a);
	const lb = await lease(b, "mini3");
	// What a owes and is owed: a person's message, b's message to a, a's own message queued for b, and one delivered.
	const person = await s.push({ to: a, by: "ops", text: "P" });
	const fromB = await s.send({ from: b, to: a, text: "M", declared: true, host: "mini3", fence: fence(lb) });
	const toB = await s.send({ from: a, to: b, text: "Q", declared: true, host: "mini2", fence: fence(la) });
	const seen = await s.send({ from: b, to: a, text: "S", declared: true, host: "mini3", fence: fence(lb) });
	assert.equal((await s.deliver({ name: a, id: seen.record.id, seq: 1, host: "mini2", declared: true, fence: fence(la) })).result, "delivered");
	// Two hundred and ten refused sends of a's, thirty an hour (its hour's count): enough to trim its thread past them all.
	const refused = [];
	let hour = Date.parse("2026-12-09T11:00:00.000Z");
	for (let i = 0; i < 210; i++) {
		if (i % 29 === 0) {
			clock.set(hour);
			hour += 3_600_000;
		}
		const out = await s.send({ from: a, to: b, text: `r${i}`, declared: false, host: "mini2", fence: fence(la) });
		assert.equal(out.record?.state, "refused", `r${i}`);
		refused.push(out.record.id);
	}
	assert.equal(await redis.zcard(residentMessagesOrderKey(a)), RESIDENT_MESSAGES_KEPT);
	// Every message still owed stayed, on a's thread and in Valkey; a's queue is whole.
	for (const owed of [person, fromB, toB]) assert.ok(await redis.zscore(residentMessagesOrderKey(a), owed.record.id), owed.record.text);
	assert.deepEqual((await s.queued(a)).records.map((r) => r.text), ["P", "M"]);
	assert.deepEqual((await s.openFromPeople(a)).records.map((r) => r.text), ["P"]);
	// The delivered one went off a's thread, and stays while b's thread holds it.
	assert.equal(await redis.zscore(residentMessagesOrderKey(a), seen.record.id), null);
	assert.equal((await s.read(seen.record.id)).record.text, "S");
	// The oldest refusals, on no other thread, went with their ids; the newest stayed.
	assert.deepEqual(await s.read(refused[0]), { ok: true, record: null });
	assert.equal((await s.read(refused.at(-1))).record.id, refused.at(-1));
	const thread = await s.thread(a, { limit: RESIDENT_MESSAGES_KEPT });
	assert.equal(thread.records.length, RESIDENT_MESSAGES_KEPT);
	assert.equal(thread.records[0].text, "r209", "newest first");
	for (const limit of [0, RESIDENT_MESSAGES_KEPT + 1, 1.5]) assert.deepEqual(await s.thread(a, { limit }), { refused: "invalid" }, String(limit));
	// The owed messages still go: M delivered, and P answered.
	assert.equal((await s.deliver({ name: a, id: fromB.record.id, seq: 2, host: "mini2", declared: true, fence: fence(la) })).result, "delivered");
	assert.equal((await s.reply({ name: a, replyTo: person.record.id, text: "on it", host: "mini2", fence: fence(la) })).result, "answered");
});

test("a new record never takes an id already kept: send, reply and refuse refuse it as push does (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const a = w.name();
	const b = w.name();
	const la = await w.lease(a);
	const taken = await w.s.push({ to: a, by: "ops", text: "first" });
	const again = makeResidentMessages({ redis, now: w.clock.now, newId: () => taken.record.id });
	assert.deepEqual(await again.push({ to: a, by: "ops", text: "second" }), { refused: "invalid" });
	assert.deepEqual(await again.send({ from: a, to: b, text: "x", declared: true, host: "mini2", fence: w.fence(la) }), { refused: "invalid" });
	assert.deepEqual(await again.reply({ name: a, replyTo: taken.record.id, text: "x", host: "mini2", fence: w.fence(la) }), { refused: "invalid" });
	assert.deepEqual(await again.refuse({ from: a, to: b, reason: "outbox-invalid", host: "mini2", fence: w.fence(la) }), { refused: "invalid" });
	assert.deepEqual((await w.s.read(taken.record.id)).record.text, "first", "the kept record is as it was");
	assert.equal((await w.s.read(taken.record.id)).record.state, "queued");
});

test("the keys' lives: a record, a thread and its counter 35 days from their last write, an hour's counters 2 hours (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, clock, name, lease, fence } = await world();
	const a = name();
	const b = name();
	const la = await lease(a);
	const sent = await s.send({ from: a, to: b, text: "ttl", declared: true, host: "mini2", fence: fence(la) });
	const within = (ms, max) => ms > max - 60_000 && ms <= max;
	for (const key of [residentMessageKey(sent.record.id), residentMessagesOrderKey(a), residentMessagesOrderKey(b), residentMessagesVersionKey(a), residentMessagesVersionKey(b)]) {
		const ttl = Number(await redis.pttl(key));
		assert.ok(within(ttl, RESIDENT_MESSAGE_TTL_MS), `${key}: ${ttl}`);
	}
	for (const key of [residentMessagesRateKey(a, null, sent.record.at), residentMessagesRateKey(a, b, sent.record.at)]) {
		const ttl = Number(await redis.pttl(key));
		assert.ok(within(ttl, RESIDENT_MESSAGES_RATE_TTL_MS), `${key}: ${ttl}`);
	}
	// A record's later write renews its life, and so the lives of the threads and counters it touches: a delivery's,
	// and a withdrawal's.
	for (const key of [residentMessageKey(sent.record.id), residentMessagesOrderKey(a), residentMessagesOrderKey(b), residentMessagesVersionKey(b)]) await redis.pexpire(key, 60_000);
	const lb = await lease(b, "mini3");
	clock.tick();
	assert.equal((await s.deliver({ name: b, id: sent.record.id, seq: 1, host: "mini3", declared: true, fence: fence(lb) })).result, "delivered");
	for (const key of [residentMessageKey(sent.record.id), residentMessagesOrderKey(a), residentMessagesOrderKey(b), residentMessagesVersionKey(b)]) assert.ok(within(Number(await redis.pttl(key)), RESIDENT_MESSAGE_TTL_MS), `${key} renewed by the delivery`);
	const asked = await s.push({ to: b, by: "ops", text: "ttl" });
	await redis.pexpire(residentMessagesOrderKey(b), 60_000);
	assert.equal((await s.withdraw({ id: asked.record.id })).result, "withdrawn");
	assert.ok(within(Number(await redis.pttl(residentMessagesOrderKey(b))), RESIDENT_MESSAGE_TTL_MS), "renewed by the withdrawal");
});

test("the cap on messages from people counts only open ones: sixteen that expired make room for the next (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, clock, name } = await world();
	const a = name();
	for (let i = 0; i < RESIDENT_MESSAGES_PEOPLE_OPEN_MAX; i++) assert.equal((await s.push({ to: a, by: "ops", text: `n${i}` })).result, "queued");
	assert.deepEqual(await s.push({ to: a, by: "ops", text: "full" }), { refused: "messages-full" });
	clock.set(AT + RESIDENT_MESSAGE_EXPIRY_MS + 60_000);
	assert.equal((await s.push({ to: a, by: "ops", text: "a week on" })).result, "queued", "all sixteen read as expired, so none counts");
	assert.equal((await s.openFromPeople(a)).records.length, 1);
});

test("a record this build cannot read: newer is shown as newer, and anything else is refused as invalid state, never rewritten (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, name, lease, fence } = await world();
	const a = name();
	const la = await lease(a);
	const newer = randomBytes(16).toString("hex");
	const broken = randomBytes(16).toString("hex");
	ids.add(newer);
	ids.add(broken);
	await redis.set(residentMessageKey(newer), JSON.stringify({ v: 2, id: newer }), "PX", 60_000);
	await redis.set(residentMessageKey(broken), "{not json", "PX", 60_000);
	assert.deepEqual(await s.read(newer), { refused: "newer" });
	assert.deepEqual(await s.withdraw({ id: newer }), { refused: "newer" });
	assert.deepEqual(await s.deliver({ name: a, id: broken, seq: 1, host: "mini2", fence: fence(la) }), { refused: "state-invalid" });
	assert.deepEqual(await s.read(broken), { refused: "state-invalid" });
	assert.equal(await redis.get(residentMessageKey(broken)), "{not json", "left as it was");
});

test("the outbox's settlement (#1266): written by the same script as the send, the answer or the refusal, an entry settled once answering settled and writing nothing, settle alone for an entry naming nobody, and prune to what the file lists (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, name, lease, fence, version } = await world();
	const a = name();
	const b = name();
	const la = await lease(a);
	const lb = await lease(b, "mini3");
	const sent = await s.send({ from: a, to: b, text: "hello", declared: true, host: "mini2", fence: fence(la), outbox: "hi-1" });
	assert.equal(sent.result, "queued");
	assert.deepEqual((await s.outboxSettlements(a)).settlements, { "hi-1": { state: "sent", message: sent.record.id } });
	assert.equal(await redis.pttl(residentOutboxKey(a)), -1, "no time to live: a settlement lasts while the outbox may list its id");
	// Read again (a crash before its answer file, a new holder): settled, so nothing more is written, whatever it says now.
	const v = await version(b);
	assert.deepEqual(await s.send({ from: a, to: b, text: "hello", declared: true, host: "mini2", fence: fence(la), outbox: "hi-1" }), { refused: "settled", settlement: { state: "sent", message: sent.record.id } });
	assert.deepEqual(await s.send({ from: a, to: b, text: "other words", declared: false, host: "mini2", fence: fence(la), outbox: "hi-1" }), { refused: "settled", settlement: { state: "sent", message: sent.record.id } });
	assert.equal(await version(b), v, "nothing was written");
	assert.equal((await s.queued(b)).records.length, 1, "one message, never two");
	// A refused attempt is settled with its word and, where kept, its record.
	const undeclared = await s.send({ from: a, to: b, text: "no pair", declared: false, host: "mini2", fence: fence(la), outbox: "hi-2" });
	assert.deepEqual((await s.outboxSettlements(a)).settlements["hi-2"], { state: "refused", message: undeclared.record.id, reason: "not-declared" });
	// The answer, behind the replier's lease, settled in the replier's hash; an unknown original settled with no record.
	const delivered = await s.deliver({ name: b, id: sent.record.id, seq: 1, host: "mini3", declared: true, fence: fence(lb) });
	assert.equal(delivered.result, "delivered");
	const answered = await s.reply({ name: b, replyTo: sent.record.id, text: "hi back", declared: true, host: "mini3", fence: fence(lb), outbox: "r1" });
	assert.equal(answered.result, "answered");
	assert.deepEqual(await s.reply({ name: b, replyTo: "c".repeat(32), text: "who?", declared: true, host: "mini3", fence: fence(lb), outbox: "r2" }), { refused: "unknown" });
	assert.deepEqual((await s.outboxSettlements(b)).settlements, { r1: { state: "sent", message: answered.record.id }, r2: { state: "refused", reason: "unknown" } });
	assert.deepEqual((await s.reply({ name: b, replyTo: sent.record.id, text: "again", declared: true, host: "mini3", fence: fence(lb), outbox: "r1" })).refused, "settled");
	// A refusal its worker records: settled with the outbox's own word, and one naming nobody settled alone.
	const recorded = await s.refuse({ from: a, to: b, reason: "outbox-invalid", text: "", host: "mini2", fence: fence(la), outbox: "bad-1" });
	assert.equal(recorded.result, "recorded");
	assert.deepEqual(await s.refuse({ from: a, replyTo: "d".repeat(32), reason: "outbox-invalid", host: "mini2", fence: fence(la), outbox: "bad-2" }), { refused: "unknown" });
	assert.deepEqual(await s.settleOutbox({ name: a, outbox: "read-1", reason: "not-built", fence: fence(la) }), { ok: true, settlement: { state: "refused", reason: "not-built" } });
	assert.deepEqual(await s.settleOutbox({ name: a, outbox: "read-1", reason: "not-built", fence: fence(la) }), { refused: "settled", settlement: { state: "refused", reason: "not-built" } });
	assert.deepEqual(await s.settleOutbox({ name: a, outbox: "read-2", reason: "not-built", fence: fence(lb) }), { refused: "fenced" }, "behind its own lease");
	const settledA = (await s.outboxSettlements(a)).settlements;
	assert.deepEqual(Object.keys(settledA).sort(), ["bad-1", "bad-2", "hi-1", "hi-2", "read-1"]);
	assert.deepEqual([settledA["bad-1"], settledA["bad-2"]], [{ state: "refused", message: recorded.record.id, reason: "outbox-invalid" }, { state: "refused", reason: "outbox-invalid" }]);
	// Pruned to the ids the file still lists: an id it dropped is never read again.
	assert.deepEqual(await s.pruneOutbox({ name: a, keep: ["hi-2", "read-1"], fence: fence(la) }), { ok: true, pruned: 3 });
	assert.deepEqual(Object.keys((await s.outboxSettlements(a)).settlements).sort(), ["hi-2", "read-1"]);
	assert.deepEqual(await s.pruneOutbox({ name: a, keep: [], fence: { key: la.key, value: "stale" } }), { refused: "fenced" });
	assert.deepEqual(await s.pruneOutbox({ name: a, keep: ["Bad Id"], fence: fence(la) }), { refused: "invalid" });
	assert.deepEqual(await s.send({ from: a, to: b, text: "x", declared: true, host: "mini2", fence: fence(la), outbox: "x".repeat(41) }), { refused: "invalid" });
	// Past the sender's hour, an attempt kept nowhere is still settled, with its word alone.
	const counted = Number(await redis.get(residentMessagesRateKey(a, null, sent.record.at)));
	for (let i = counted; i < 30; i++) await s.refuse({ from: a, to: b, reason: "outbox-invalid", host: "mini2", fence: fence(la) });
	assert.deepEqual(await s.send({ from: a, to: b, text: "over", declared: true, host: "mini2", fence: fence(la), outbox: "late" }), { refused: "rate", over: true });
	assert.deepEqual((await s.outboxSettlements(a)).settlements.late, { state: "refused", reason: "rate" });
	// A refusal that keeps no record counts toward the hour as a kept one does, and past it says so: settled all the same.
	assert.deepEqual(await s.settleOutbox({ name: a, outbox: "read-9", reason: "not-built", fence: fence(la) }), { ok: true, settlement: { state: "refused", reason: "not-built" }, over: true });
	assert.deepEqual(await s.reply({ name: a, replyTo: "9".repeat(32), text: "who?", declared: true, host: "mini2", fence: fence(la), outbox: "r-9" }), { refused: "unknown", over: true });
	assert.deepEqual((await s.outboxSettlements(a)).settlements["r-9"], { state: "refused", reason: "unknown" });
});

test("addressed (#1266): every record on a thread addressed to it, oldest first, as read at the clock, and whether the read took the whole thread (live Valkey)", { skip, timeout: 30_000 }, async () => {
	const { s, clock, name, lease, fence } = await world();
	const a = name();
	const b = name();
	const la = await lease(a);
	const lb = await lease(b, "mini3");
	const fromPerson = await s.push({ to: a, by: "ops", text: "one" });
	const fromB = await s.send({ from: b, to: a, text: "two", declared: true, host: "mini3", fence: fence(lb) });
	await s.send({ from: a, to: b, text: "mine, to b", declared: true, host: "mini2", fence: fence(la) });
	const read = await s.addressed(a);
	assert.deepEqual([read.ok, read.complete, read.unreadable], [true, true, 0]);
	assert.deepEqual(read.records.map((r) => r.id), [fromPerson.record.id, fromB.record.id], "only what is addressed to it");
	clock.set(fromPerson.record.at + RESIDENT_MESSAGE_EXPIRY_MS);
	assert.deepEqual((await s.addressed(a)).records.map((r) => r.state), ["expired", "queued"], "as read at the clock");
	// A thread longer than the read: not complete.
	const many = Array.from({ length: RESIDENT_MESSAGES_READ_MAX + 1 }, (_, i) => [String(i), `${String(i).padStart(32, "0")}`]).flat();
	await redis.zadd(residentMessagesOrderKey(b), ...many);
	const long = await s.addressed(b);
	assert.deepEqual([long.ok, long.complete], [true, false]);
	assert.deepEqual(await s.addressed("Bad"), { refused: "invalid" });
});

test("every closed word was answered by some write above (live Valkey)", { skip }, () => {
	assert.deepEqual([...RESIDENT_MESSAGE_RESULTS, ...RESIDENT_MESSAGE_REFUSALS].filter((word) => !seen.has(word)), []);
	assert.deepEqual([...seen].filter((word) => !RESIDENT_MESSAGE_RESULTS.includes(word) && !RESIDENT_MESSAGE_REFUSALS.includes(word)), [], "and no other");
});
