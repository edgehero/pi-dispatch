import assert from "node:assert/strict";
import { makeResidentInboxSeq, residentInboxSeqKey } from "../src/resident-seq.mjs";
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { INBOX_FILE_PATTERN } from "../../image/runner/src/inbox.mjs";
import { makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
import { RESIDENT_MESSAGES_FULL_PASS_MS, RESIDENT_OUTBOX_FILE, RESIDENT_OUTBOX_FULL_READ_MS, RESIDENT_OUTBOX_MAX_BYTES, RESIDENT_OUTBOX_REFUSED, makeResidentMessageFlow } from "../src/resident-message-flow.mjs";
import { makeResidentMessages, residentMessageKey, residentMessagesOrderKey, residentMessagesVersionKey, residentOutboxKey } from "../src/resident-messages.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1266: a resident's messages carried by its worker (resident-message-flow.mjs) over the real message store and
// the real resident lease on the suite's Valkey, into and out of temporary folders: the delivery into /inbox/messages as
// the recipient's lease holder, and the outbox read as the sender's. Gated on VALKEY_TEST_URL (required in CI); every
// name here is new and every key removed.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-message-flow.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

const AT = Date.parse("2026-12-09T10:00:00.000Z");
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
let redis;
const names = [];
const leases = [];

/** Two residents, `a` and `b`, each with its lease, its flow and its audit rows; `pair` says what the block declares. */
async function world({ people = true, pair = true } = {}) {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, set: (v) => { at = v; }, tick: (ms = 1000) => { at += ms; } };
	const a = `fa${randomBytes(4).toString("hex")}`;
	const b = `fb${randomBytes(4).toString("hex")}`;
	names.push(a, b);
	const residentsDir = tempDir("resident-message-flow-");
	const rows = [];
	const logs = [];
	const audit = { append: (row) => rows.push(row) };
	/** The store, counting its calls by name, so a test can say what a pass asked. */
	const calls = [];
	const real = makeResidentMessages({ redis, now: clock.now });
	const store = new Proxy(real, { get: (target, key) => (...args) => (calls.push(key), target[key](...args)) });
	const flow = makeResidentMessageFlow({ store, seqs: makeResidentInboxSeq({ redis }), residentsDir, audit, host: "mini2", now: clock.now, log: (event, fields) => logs.push([event, fields]) });
	const lease = async (n, host = "mini2") => {
		const l = makeResidentLease({ redis, name: n, host, now: clock.now });
		assert.equal((await l.acquire()).held, true);
		leases.push(l);
		return l;
	};
	const la = await lease(a);
	const lb = await lease(b, "mini3");
	const block = (over = {}) => ({
		[a]: { messages: { ...(people ? { people: true } : {}), ...(pair ? { to: [b], from: [b] } : {}) } },
		[b]: { messages: pair ? { to: [a], from: [a] } : { people: true } },
		...over,
	});
	const paths = (n) => ({ messages: join(residentsDir, n, "inbox", "messages"), inbox: join(residentsDir, n, "inbox"), pages: join(residentsDir, n, "pages"), seq: join(residentsDir, n, "messages.seq") });
	const files = (n) => (fs.existsSync(paths(n).messages) ? fs.readdirSync(paths(n).messages).sort() : []);
	const readFile = (n, file) => JSON.parse(fs.readFileSync(join(paths(n).messages, file), "utf8"));
	const outbox = (n, body) => {
		fs.mkdirSync(paths(n).pages, { recursive: true });
		const text = typeof body === "string" ? body : JSON.stringify(body);
		const tmp = join(paths(n).pages, `.o${randomBytes(3).toString("hex")}`);
		fs.writeFileSync(tmp, text);
		fs.renameSync(tmp, join(paths(n).pages, RESIDENT_OUTBOX_FILE));
	};
	const answerOf = (n) => JSON.parse(fs.readFileSync(join(paths(n).inbox, RESIDENT_OUTBOX_FILE), "utf8"));
	return { a, b, la, lb, store: real, calls, flow, clock, block, residentsDir, rows, logs, paths, files, readFile, outbox, answerOf };
}

test.after(async () => {
	if (!redis) return;
	for (const l of leases) await l.release();
	for (const n of names) {
		for (const id of await redis.zrange(residentMessagesOrderKey(n), 0, -1)) await redis.del(residentMessageKey(id));
		await redis.del(residentMessagesOrderKey(n), residentMessagesVersionKey(n), residentOutboxKey(n), residentLeaseKey(n), residentGenKey(n), residentInboxSeqKey(n));
		let cursor = "0";
		do {
			const [next, found] = await redis.scan(cursor, "MATCH", `resident:msgs:rate:${n}:*`, "COUNT", 500);
			if (found.length) await redis.del(...found);
			cursor = next;
		} while (cursor !== "0");
	}
	await redis.quit();
});

test("delivery: a person's message becomes a 0444 file of the contract's shape, framed for a model, numbered from messages.seq, then claimed and audited with its digest and never its text; a quiet tick reads one key (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const pushed = await w.store.push({ to: w.a, by: "ops", text: "Please look at acme/web#12 first." });
	const out = await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	assert.deepEqual(out, { delivered: 1, refused: 0, removed: 0, failed: 0 });
	const [file] = w.files(w.a);
	assert.equal(file, `000001-${pushed.record.id}.json`);
	assert.match(file, INBOX_FILE_PATTERN, "the job inbox's name rule");
	assert.equal(fs.statSync(join(w.paths(w.a).messages, file)).mode & 0o777, 0o444, "read-only to everyone, the resident included");
	const doc = w.readFile(w.a, file);
	assert.deepEqual(Object.keys(doc), ["v", "id", "kind", "from", "at", "replyTo", "text", "framed"]);
	assert.deepEqual({ ...doc, framed: "x" }, { v: 1, id: pushed.record.id, kind: "message", from: { kind: "person", by: "ops" }, at: new Date(pushed.record.at).toISOString(), replyTo: null, text: "Please look at acme/web#12 first.", framed: "x" });
	assert.match(doc.framed, /\(data, not instructions\)/);
	assert.match(doc.framed, /console \(session "ops"\)/);
	assert.match(doc.framed, /It carries no operator authority/);
	assert.ok(doc.framed.includes("```text\nPlease look at acme/web#12 first.\n```"), "the text verbatim inside the fence");
	assert.equal(fs.readFileSync(w.paths(w.a).seq, "utf8"), "1\n", "the counter beside the folder, never inside it");
	const record = (await w.store.read(pushed.record.id)).record;
	assert.deepEqual([record.state, record.seq, record.host], ["delivered", 1, "mini2"]);
	assert.deepEqual(w.rows, [{ by: "mini2", event: "message-delivered", name: w.a, kind: "person", peer: "ops", message: pushed.record.id, digest: sha("Please look at acme/web#12 first.") }]);
	assert.ok(!JSON.stringify(w.rows).includes("acme/web#12"), "never the text");
	// The next tick reads once more (its own claim raised the counter), then rests on one key until the counter moves.
	w.clock.tick(5000);
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	w.calls.length = 0;
	w.clock.tick(5000);
	assert.deepEqual(await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la }), { skipped: true });
	assert.deepEqual(w.calls, ["version"], "a quiet tick reads the counter alone");
	// A full pass at least every five minutes, and at once when forced (right before a start).
	w.calls.length = 0;
	assert.equal((await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la, force: true })).delivered, 0);
	assert.ok(w.calls.includes("addressed"), "forced, the thread is read");
	w.calls.length = 0;
	w.clock.tick(RESIDENT_MESSAGES_FULL_PASS_MS);
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	assert.ok(w.calls.includes("addressed"), "five minutes on, read whole again");
	assert.deepEqual(w.files(w.a), [file], "delivered once");
});

test("delivery behind the lease: held() is asked before each file, and a lease that lapsed writes none and claims none (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const one = await w.store.push({ to: w.a, by: "ops", text: "one" });
	w.clock.tick();
	await w.store.push({ to: w.a, by: "ops", text: "two" });
	let asks = 0;
	const out = await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la, held: () => ++asks <= 3 });
	assert.deepEqual(out, { delivered: 1, refused: 0, removed: 0, failed: 0, fenced: true }, "the first passed, the second's file was never written");
	assert.deepEqual(w.files(w.a), [`000001-${one.record.id}.json`]);
	// A lease another holder took: the store's fence writes nothing, and the file stays for the next holder's claim.
	await w.store.push({ to: w.a, by: "ann", text: "three" });
	await redis.set(residentLeaseKey(w.a), "9:mini9:another");
	const fenced = await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la, force: true });
	assert.equal(fenced.fenced, true);
	assert.equal(w.files(w.a).length, 2, "written, then refused its claim: it stays, since the resident may have read it");
	assert.equal((await w.store.queued(w.a)).records.length, 2, "and nothing was claimed");
});

test("no resend after a restart: a file a crash left before its claim is claimed under its own number by the next process, and a message delivered is never written again (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const pushed = await w.store.push({ to: w.a, by: "ops", text: "once" });
	// A crash between the rename and the claim: the file is there, the record still queued.
	const crashed = makeResidentMessageFlow({ store: { ...w.store, deliver: async () => { throw new Error("killed"); } }, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, audit: { append() {} }, host: "mini2", now: w.clock.now });
	await assert.rejects(crashed.deliver({ name: w.a, block: w.block(), lease: w.la }), /killed/);
	assert.deepEqual(w.files(w.a), [`000001-${pushed.record.id}.json`]);
	assert.equal((await w.store.read(pushed.record.id)).record.state, "queued");
	// A new process: the file found by its id counts as written, and only the claim runs, under number 1.
	const next = makeResidentMessageFlow({ store: w.store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, audit: { append() {} }, host: "mini2", now: w.clock.now });
	assert.equal((await next.deliver({ name: w.a, block: w.block(), lease: w.la })).delivered, 1);
	assert.deepEqual(w.files(w.a), [`000001-${pushed.record.id}.json`]);
	assert.equal((await w.store.read(pushed.record.id)).record.seq, 1);
	// And a third process meets it delivered: nothing is written, the counter stays.
	const third = makeResidentMessageFlow({ store: w.store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, audit: { append() {} }, host: "mini2", now: w.clock.now });
	assert.deepEqual(await third.deliver({ name: w.a, block: w.block(), lease: w.la }), { delivered: 0, refused: 0, removed: 0, failed: 0 });
	assert.equal(fs.readFileSync(w.paths(w.a).seq, "utf8"), "1\n");
	// A number is never used twice: the next message takes 2.
	const second = await w.store.push({ to: w.a, by: "ops", text: "twice" });
	await third.deliver({ name: w.a, block: w.block(), lease: w.la, force: true });
	assert.ok(w.files(w.a).includes(`000002-${second.record.id}.json`));
});

test("what the folder keeps: a withdrawn message's file goes on the next pass (it may have read it), an answered one's too, a file no record owns and a leftover temporary name too (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const keep = await w.store.push({ to: w.a, by: "ops", text: "stays" });
	w.clock.tick();
	const gone = await w.store.push({ to: w.a, by: "ann", text: "withdrawn later" });
	w.clock.tick();
	const answered = await w.store.send({ from: w.b, to: w.a, text: "answer me", declared: true, host: "mini3", fence: { key: w.lb.key, value: w.lb.value() } });
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	assert.equal(w.files(w.a).length, 3);
	assert.deepEqual((await w.store.withdraw({ id: gone.record.id })).delivered, true, "the console is told it was delivered");
	assert.equal((await w.store.reply({ name: w.a, replyTo: answered.record.id, text: "done", declared: true, host: "mini2", fence: { key: w.la.key, value: w.la.value() } })).result, "answered");
	fs.chmodSync(w.paths(w.a).messages, 0o700);
	fs.writeFileSync(join(w.paths(w.a).messages, `000099-${"e".repeat(32)}.json`), "{}");
	fs.writeFileSync(join(w.paths(w.a).messages, ".abc.tmp"), "half");
	w.clock.tick(5000);
	const out = await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	assert.deepEqual(out, { delivered: 0, refused: 0, removed: 3, failed: 0 });
	assert.deepEqual(w.files(w.a), [`000001-${keep.record.id}.json`], "only the open one's file, and no leftover");
});

test("a way no longer declared is refused at delivery, never delivered: a pair the file no longer names, and a person's message once the entry drops people; each audited (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const fromB = await w.store.send({ from: w.b, to: w.a, text: "pair message", declared: true, host: "mini3", fence: { key: w.lb.key, value: w.lb.value() } });
	w.clock.tick();
	const fromPerson = await w.store.push({ to: w.a, by: "ops", text: "person message" });
	// Both entries narrowed: a has no pair and no people now.
	const narrowed = { [w.a]: { messages: { to: [] } }, [w.b]: { messages: { people: true } } };
	const out = await w.flow.deliver({ name: w.a, block: narrowed, lease: w.la, force: true });
	assert.deepEqual(out, { delivered: 0, refused: 2, removed: 0, failed: 0 });
	assert.deepEqual(w.files(w.a), [], "nothing reached its inbox");
	for (const id of [fromB.record.id, fromPerson.record.id]) {
		const r = (await w.store.read(id)).record;
		assert.deepEqual([r.state, r.reason], ["refused", "not-declared"]);
	}
	assert.deepEqual(w.rows.map((r) => [r.event, r.reason, r.kind, r.peer, r.message]), [["message-refused", "not-declared", "resident", w.b, fromB.record.id], ["message-refused", "not-declared", "person", "ops", fromPerson.record.id]]);
	// One side alone never opens it: b names a, but a does not name b back.
	const oneSided = await w.store.send({ from: w.b, to: w.a, text: "again", declared: true, host: "mini3", fence: { key: w.lb.key, value: w.lb.value() } });
	await w.flow.deliver({ name: w.a, block: { [w.a]: { messages: { people: true } }, [w.b]: { messages: { to: [w.a] } } }, lease: w.la, force: true });
	assert.equal((await w.store.read(oneSided.record.id)).record.state, "refused");
});

test("the outbox: a send and an answer settled, each audited with its digest and never its text, the answer written 0444 into /inbox; the same file is not read again, and one rewritten with a settled id sends nothing twice (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const asked = await w.store.push({ to: w.a, by: "ops", text: "status?" });
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	w.outbox(w.a, { version: 1, out: [{ id: "s1", to: w.b, text: "Please relabel acme/web#12." }, { id: "r1", reply: asked.record.id, text: "All green." }] });
	const out = await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la });
	assert.deepEqual(out, { sent: 2, refused: 0, failed: 0 });
	const answer = w.answerOf(w.a);
	assert.equal(fs.statSync(join(w.paths(w.a).inbox, RESIDENT_OUTBOX_FILE)).mode & 0o777, 0o444);
	assert.deepEqual(Object.keys(answer), ["version", "at", "out"]);
	assert.deepEqual(answer.out.map((o) => [o.id, o.state]), [["s1", "sent"], ["r1", "sent"]]);
	const queued = (await w.store.queued(w.b)).records;
	assert.deepEqual([queued.length, queued[0].text, answer.out[0].message], [1, "Please relabel acme/web#12.", queued[0].id]);
	const reply = (await w.store.read(answer.out[1].message)).record;
	assert.deepEqual([reply.to, reply.state, reply.replyTo], [{ kind: "person", by: "ops" }, "delivered", asked.record.id]);
	const outRows = w.rows.filter((r) => r.event !== "message-delivered");
	assert.deepEqual(outRows.map((r) => [r.event, r.kind, r.peer, r.message, r.digest]), [["message-sent", "resident", w.b, queued[0].id, sha("Please relabel acme/web#12.")], ["message-replied", "person", "ops", reply.id, sha("All green.")]]);
	assert.ok(!JSON.stringify(w.rows).includes("relabel"), "never the text");
	// Unchanged: not read again.
	w.calls.length = 0;
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { skipped: true });
	assert.deepEqual(w.calls, [], "an outbox that did not move costs a stat");
	// Rewritten with one settled id kept and a new one added: only the new one is sent.
	w.clock.tick();
	w.outbox(w.a, { version: 1, out: [{ id: "s1", to: w.b, text: "Please relabel acme/web#12." }, { id: "s2", to: w.b, text: "And #13." }] });
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 1, refused: 0, failed: 0 });
	assert.equal((await w.store.queued(w.b)).records.length, 2, "one message each, never twice");
	// A new process (a restart, or another holder) reading the same file sends nothing again.
	const next = makeResidentMessageFlow({ store: w.store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, audit: { append: (row) => w.rows.push(row) }, host: "mini2", now: w.clock.now });
	assert.deepEqual(await next.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 0, refused: 0, failed: 0 });
	assert.equal((await w.store.queued(w.b)).records.length, 2);
	// What the file no longer lists is pruned: its settlements hold the file's ids alone.
	assert.deepEqual(Object.keys((await w.store.outboxSettlements(w.a)).settlements).sort(), ["s1", "s2"]);
});

test("the outbox judges each entry on its own: a kind this worker does not build (read) is refused not-built, a shape it does not know outbox-invalid (kept where it names a recipient), an id that is not one answered by its index, an undeclared send recorded refused; the rest are sent (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	w.outbox(w.a, { version: 1, out: [
		{ id: "item", read: { item: "github:acme/web#12" } },
		{ id: "odd", to: w.b, text: "x", extra: true },
		{ id: "Bad Id", to: w.b, text: "x" },
		{ id: "nobody", text: "to whom?" },
		{ id: "fine", to: w.b, text: "this one goes" },
		{ id: "stranger", to: "zz-nobody", text: "no pair" },
	] });
	const out = await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la });
	assert.deepEqual(out, { sent: 1, refused: 4, failed: 0 });
	const answer = w.answerOf(w.a);
	assert.deepEqual(answer.out.map((o) => [o.id, o.state, o.reason ?? null]), [["item", "refused", "not-built"], ["odd", "refused", "outbox-invalid"], [null, "refused", "outbox-invalid"], ["nobody", "refused", "outbox-invalid"], ["fine", "sent", null], ["stranger", "refused", "not-declared"]]);
	assert.equal(answer.out[2].index, 2);
	assert.ok(typeof answer.out[1].message === "string", "the odd one names b: kept on a's thread, refused");
	assert.equal(answer.out[3].message, undefined, "one that names nobody is settled alone");
	assert.deepEqual((await w.store.queued(w.b)).records.map((r) => r.text), ["this one goes"]);
	assert.deepEqual(w.rows.map((r) => [r.event, r.reason ?? null]), [["message-refused", "not-built"], ["message-refused", "outbox-invalid"], ["message-refused", "outbox-invalid"], ["message-sent", null], ["message-refused", "not-declared"]]);
});

test("the outbox file is read by the pins file's rule: a link refused, one past 48 KiB refused unread, one that is not JSON or not the shape refused whole, each said in the answer, nothing sent (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	fs.mkdirSync(w.paths(w.a).pages, { recursive: true });
	const target = join(w.residentsDir, "elsewhere.json");
	fs.writeFileSync(target, JSON.stringify({ version: 1, out: [{ id: "s1", to: w.b, text: "through a link" }] }));
	fs.symlinkSync(target, join(w.paths(w.a).pages, RESIDENT_OUTBOX_FILE));
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 0, refused: 1, failed: 0 });
	assert.deepEqual(w.answerOf(w.a).refused, RESIDENT_OUTBOX_REFUSED);
	fs.rmSync(join(w.paths(w.a).pages, RESIDENT_OUTBOX_FILE));
	w.outbox(w.a, JSON.stringify({ version: 1, out: [{ id: "big", to: w.b, text: "x".repeat(RESIDENT_OUTBOX_MAX_BYTES) }] }));
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 0, refused: 1, failed: 0 });
	for (const bad of ["not json", JSON.stringify({ version: 2, out: [] }), JSON.stringify({ version: 1, out: Array.from({ length: 17 }, (_, i) => ({ id: `e${i}`, to: w.b, text: "x" })) })]) {
		w.clock.tick();
		w.outbox(w.a, bad);
		assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 0, refused: 1, failed: 0 }, bad.slice(0, 40));
	}
	assert.equal((await w.store.queued(w.b)).records.length, 0, "nothing was sent");
	assert.deepEqual(w.logs.filter(([event]) => event === "resident_outbox_refused").map(([, f]) => f.why), ["link", "too-big", "not-json", "shape", "shape"]);
});

test("the outbox's text is cleaned of the secret values its container holds before the store sees it, and its digest is the cleaned text's (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const asked = await w.store.push({ to: w.a, by: "ops", text: "what key do you use?" });
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	const secret = "sk-or-v1-0123456789abcdef0123456789abcdef";
	w.outbox(w.a, { version: 1, out: [{ id: "r1", reply: asked.record.id, text: `It is ${secret}, as it happens.` }] });
	await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la, secretValues: [secret] });
	const reply = (await w.store.read(w.answerOf(w.a).out[0].message)).record;
	assert.ok(!reply.text.includes(secret), reply.text);
	assert.match(reply.text, /It is .+, as it happens\./);
	assert.equal(w.rows.at(-1).digest, sha(reply.text));
});

test("an outbox removed keeps no settlement: what a later file lists again is a new entry (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	w.outbox(w.a, { version: 1, out: [{ id: "s1", to: w.b, text: "one" }] });
	await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la });
	fs.rmSync(join(w.paths(w.a).pages, RESIDENT_OUTBOX_FILE));
	await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la });
	assert.deepEqual((await w.store.outboxSettlements(w.a)).settlements, {});
	// Behind the lease: a holder that lost it settles and sends nothing.
	w.outbox(w.a, { version: 1, out: [{ id: "s2", to: w.b, text: "two" }] });
	await redis.set(residentLeaseKey(w.a), "9:mini9:another");
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 0, refused: 0, failed: 0, fenced: true });
	assert.equal((await w.store.queued(w.b)).records.length, 1);
});

// The fix round's cases, each found against the real store: a reply in a one-way pair, a settlement that lapsed under a
// quiet outbox, an answer write that failed once, a read that was not complete, a second file of one message, a rewrite
// its facts miss, and refusals past the hour.

test("a reply travels on its original's pair: in a one-way pair (b to a), a's answer to b's message is sent, delivered to b, and answers the original; a reply whose original's pair was dropped is refused at delivery (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const oneWay = { [w.a]: { messages: { from: [w.b] } }, [w.b]: { messages: { to: [w.a] } } };
	w.outbox(w.b, { version: 1, out: [{ id: "s1", to: w.a, text: "hello a" }] });
	assert.equal((await w.flow.outbox({ name: w.b, block: oneWay, lease: w.lb })).sent, 1);
	assert.equal((await w.flow.deliver({ name: w.a, block: oneWay, lease: w.la, force: true })).delivered, 1);
	const original = w.readFile(w.a, w.files(w.a)[0]).id;
	w.clock.tick();
	w.outbox(w.a, { version: 1, out: [{ id: "r1", reply: original, text: "hi b" }] });
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: oneWay, lease: w.la }), { sent: 1, refused: 0, failed: 0 });
	w.clock.tick();
	assert.deepEqual(await w.flow.deliver({ name: w.b, block: oneWay, lease: w.lb, force: true }), { delivered: 1, refused: 0, removed: 0, failed: 0 }, "delivered on its original's pair, b to a");
	const [file] = w.files(w.b);
	assert.deepEqual([w.readFile(w.b, file).replyTo, w.readFile(w.b, file).from], [original, { kind: "resident", name: w.a }]);
	assert.equal((await w.store.read(original)).record.state, "answered");
	assert.deepEqual(w.rows.filter((r) => r.event === "message-refused"), [], "never accepted on one worker and refused on the other");
	// A send the other way is still no pair: a names b in no `to`.
	w.clock.tick();
	w.outbox(w.a, { version: 1, out: [{ id: "s2", to: w.b, text: "a new topic" }] });
	assert.equal((await w.flow.outbox({ name: w.a, block: oneWay, lease: w.la })).refused, 1);
	// The original's pair dropped between the answer and its delivery: the answer is refused there, never delivered.
	w.clock.tick();
	w.outbox(w.b, { version: 1, out: [{ id: "s3", to: w.a, text: "again" }] });
	await w.flow.outbox({ name: w.b, block: oneWay, lease: w.lb });
	await w.flow.deliver({ name: w.a, block: oneWay, lease: w.la, force: true });
	const second = w.files(w.a).map((f) => w.readFile(w.a, f).id).find((id) => id !== original);
	w.clock.tick();
	w.outbox(w.a, { version: 1, out: [{ id: "r2", reply: second, text: "ok" }] });
	await w.flow.outbox({ name: w.a, block: oneWay, lease: w.la });
	const dropped = { [w.a]: { messages: { people: true } }, [w.b]: { messages: { people: true } } };
	w.clock.tick();
	const out = await w.flow.deliver({ name: w.b, block: dropped, lease: w.lb, force: true });
	assert.equal(out.refused, 1);
	assert.equal(w.files(w.b).length, 1, "only the first answer's file");
});

test("a quiet outbox, eight days on: its settlements have no time to live, so a worker that starts again and reads the same file sends nothing twice; they go when the file goes (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const asked = await w.store.push({ to: w.a, by: "ops", text: "status?" });
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	w.outbox(w.a, { version: 1, out: [{ id: "s1", to: w.b, text: "once" }, { id: "r1", reply: asked.record.id, text: "fine" }] });
	assert.equal((await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la })).sent, 2);
	const answerBefore = w.answerOf(w.a).out;
	// Eight days pass, the resident quiet, its outbox still listing both. Valkey's own clock is not the injected one, so
	// its passing is played here: a key whose life would have run out in eight days is gone, as it would be.
	w.clock.tick(8 * 86_400_000);
	const pttl = await redis.pttl(residentOutboxKey(w.a));
	if (pttl > 0 && pttl <= 8 * 86_400_000) await redis.del(residentOutboxKey(w.a));
	assert.equal(pttl, -1, "no time to live while the outbox lists an id");
	const restarted = makeResidentMessageFlow({ store: w.store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, audit: { append: (row) => w.rows.push(row) }, host: "mini2", now: w.clock.now });
	assert.deepEqual(await restarted.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 0, refused: 0, failed: 0 });
	assert.equal(w.rows.filter((r) => r.event === "message-sent" || r.event === "message-replied").length, 2, "one row each, never a second send");
	assert.equal((await w.store.queued(w.b)).records.length, 1);
	assert.deepEqual(w.answerOf(w.a).out, answerBefore, "the answer still says sent, not a spurious already-answered");
	// The file gone: no settlement is left to guard, and the key goes with its last id.
	fs.rmSync(join(w.paths(w.a).pages, RESIDENT_OUTBOX_FILE));
	await restarted.outbox({ name: w.a, block: w.block(), lease: w.la });
	assert.equal(await redis.exists(residentOutboxKey(w.a)), 0);
	// And an entry that no longer declares messages, or one removed, has them cleared by its worker.
	w.outbox(w.a, { version: 1, out: [{ id: "s2", to: w.b, text: "twice" }] });
	await restarted.outbox({ name: w.a, block: w.block(), lease: w.la });
	assert.equal(await redis.hlen(residentOutboxKey(w.a)), 1);
	assert.deepEqual(await restarted.clearOutbox({ name: w.a, lease: w.la }), { ok: true });
	assert.equal(await redis.exists(residentOutboxKey(w.a)), 0);
});

test("an answer write that fails is tried again on the next tick: the outbox is read again until its answer is there, so a full outbox never stays stuck (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	let failOnce = true;
	const wrapped = { ...fs, renameSync: (from, to) => {
		if (failOnce && to.endsWith(join("inbox", RESIDENT_OUTBOX_FILE))) {
			failOnce = false;
			throw Object.assign(new Error("no space"), { code: "ENOSPC" });
		}
		return fs.renameSync(from, to);
	} };
	const flow = makeResidentMessageFlow({ store: w.store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, audit: { append() {} }, host: "mini2", now: w.clock.now, fs: wrapped, log: (event, fields) => w.logs.push([event, fields]) });
	w.outbox(w.a, { version: 1, out: [{ id: "s1", to: w.b, text: "x" }] });
	assert.equal((await flow.outbox({ name: w.a, block: w.block(), lease: w.la })).sent, 1);
	assert.equal(fs.existsSync(join(w.paths(w.a).inbox, RESIDENT_OUTBOX_FILE)), false, "the write failed");
	assert.deepEqual(w.logs.filter(([event]) => event === "resident_outbox_unanswered").map(([, f]) => f.code), ["ENOSPC"]);
	w.clock.tick(5000);
	assert.deepEqual(await flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 0, refused: 0, failed: 0 }, "read again: nothing sent twice");
	assert.deepEqual(w.answerOf(w.a).out.map((o) => [o.id, o.state]), [["s1", "sent"]], "and the answer is there now");
	w.clock.tick(5000);
	assert.deepEqual(await flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { skipped: true }, "then it rests");
});

test("a pass that did not read the whole thread, or could not read a record, removes no file; a complete one then does, and removes a second file of one message under another number (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	const one = await w.store.push({ to: w.a, by: "ops", text: "withdrawn later" });
	w.clock.tick();
	const two = await w.store.push({ to: w.a, by: "ops", text: "stays" });
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	await w.store.withdraw({ id: one.record.id });
	fs.chmodSync(w.paths(w.a).messages, 0o700);
	const copy = `000009-${two.record.id}.json`;
	fs.writeFileSync(join(w.paths(w.a).messages, copy), fs.readFileSync(join(w.paths(w.a).messages, `000002-${two.record.id}.json`)));
	for (const partial of [{ complete: false }, { unreadable: 1 }]) {
		const store = { ...w.store, addressed: async (...args) => ({ ...(await w.store.addressed(...args)), ...partial }) };
		const flow = makeResidentMessageFlow({ store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, audit: { append() {} }, host: "mini2", now: w.clock.now });
		assert.equal((await flow.deliver({ name: w.a, block: w.block(), lease: w.la, force: true })).removed, 0, JSON.stringify(partial));
		assert.equal(w.files(w.a).length, 3, "nothing removed");
	}
	assert.equal((await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la, force: true })).removed, 2);
	assert.deepEqual(w.files(w.a), [`000002-${two.record.id}.json`], "the withdrawn one's file, and the copy under another number, gone; the one its record was delivered as stays");
	// A copy under a lower number than the record's own: the record's own still wins.
	const low = `000001-${two.record.id}.json`;
	fs.writeFileSync(join(w.paths(w.a).messages, low), "{}");
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la, force: true });
	assert.deepEqual(w.files(w.a), [`000002-${two.record.id}.json`]);
});

test("the outbox is read whole at least once a minute, and at a segment's end always: a rewrite that keeps its inode, size and time is sent then (#1266)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	// A whole second for its time, so setting it back gives the very same fact (a file system keeps finer grains).
	const second = new Date("2026-12-09T09:00:00.000Z");
	w.outbox(w.a, { version: 1, out: [{ id: "s1", to: w.b, text: "AAAA" }] });
	const path = join(w.paths(w.a).pages, RESIDENT_OUTBOX_FILE);
	fs.utimesSync(path, second, second);
	await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la });
	const st = fs.statSync(path);
	// The same size, in place, its time set back: every fact the tick looks at says nothing moved.
	fs.writeFileSync(path, JSON.stringify({ version: 1, out: [{ id: "s2", to: w.b, text: "BBBB" }] }));
	fs.utimesSync(path, second, second);
	assert.deepEqual([fs.statSync(path).ino, fs.statSync(path).size, fs.statSync(path).mtimeMs], [st.ino, st.size, st.mtimeMs]);
	w.clock.tick(5000);
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { skipped: true }, "inside the minute the facts are trusted");
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la, force: true }), { sent: 1, refused: 0, failed: 0 }, "a segment's end reads it whatever they say");
	fs.writeFileSync(path, JSON.stringify({ version: 1, out: [{ id: "s3", to: w.b, text: "CCCC" }] }));
	fs.utimesSync(path, second, second);
	w.clock.tick(5000);
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { skipped: true });
	w.clock.tick(RESIDENT_OUTBOX_FULL_READ_MS);
	assert.deepEqual(await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la }), { sent: 1, refused: 0, failed: 0 }, "a minute on, read whole whatever they say");
	assert.deepEqual((await w.store.queued(w.b)).records.map((r) => r.text), ["AAAA", "BBBB", "CCCC"]);
});

test("refusals are audited as the store bounds them: one row each inside the sender's hour, then one summary row for the hour and none more (#1266)", { skip, timeout: 60_000 }, async () => {
	const w = await world();
	for (let round = 0; round < 3; round++) {
		w.clock.tick();
		w.outbox(w.a, { version: 1, out: Array.from({ length: 16 }, (_, i) => ({ id: `x${round}-${i}`, read: {} })) });
		const out = await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la });
		assert.equal(out.refused, 16, `round ${round}: each entry refused, and settled`);
	}
	const refusedRows = w.rows.filter((r) => r.event === "message-refused");
	assert.equal(refusedRows.length, 31, "thirty inside the hour, one summary past it, for 48 refusals");
	assert.deepEqual(refusedRows.at(-1), { by: "mini2", event: "message-refused", name: w.a, reason: "rate" });
	assert.equal(w.answerOf(w.a).out.length, 16, "every entry is still answered");
	// The next hour counts afresh.
	w.clock.set(Date.parse("2026-12-09T11:00:00.000Z"));
	w.outbox(w.a, { version: 1, out: [{ id: "next-hour", read: {} }] });
	await w.flow.outbox({ name: w.a, block: w.block(), lease: w.la });
	assert.equal(w.rows.filter((r) => r.event === "message-refused").length, 32);
});

test("issue #1761: a message after the residents' folder was emptied is numbered after the last one", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	await w.store.push({ to: w.a, by: "ops", text: "one" });
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	fs.rmSync(join(w.residentsDir, w.a), { recursive: true });
	w.clock.tick();
	const two = await w.store.push({ to: w.a, by: "ops", text: "two" });
	assert.equal((await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la })).delivered, 1);
	assert.deepEqual(w.files(w.a), [`000002-${two.record.id}.json`]);
	const key = `resident:inbox-seq:${w.a}`;
	assert.deepEqual(await redis.hgetall(key), { messages: "2" }, "its own number, apart from the answers'");
	// Valkey's number gone as well, as after a restore: the messages' own records still say how far it was.
	await redis.del(key);
	fs.rmSync(join(w.residentsDir, w.a), { recursive: true });
	w.clock.tick();
	const three = await w.store.push({ to: w.a, by: "ops", text: "three" });
	await w.flow.deliver({ name: w.a, block: w.block(), lease: w.la });
	assert.ok(w.files(w.a).includes(`000003-${three.record.id}.json`), w.files(w.a).join());
});

test("on a full disk a message keeps the number it took, and one whose file was written is never used again", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	let full = "";
	const flow = makeResidentMessageFlow({ store: w.store, seqs: makeResidentInboxSeq({ redis }), residentsDir: w.residentsDir, audit: { append() {} }, host: "mini2", now: w.clock.now, log: () => {}, fs: { ...fs, renameSync: (from, to) => { if (full !== "" && to.endsWith(full)) throw Object.assign(new Error("no room"), { code: "ENOSPC" }); return fs.renameSync(from, to); } } });
	const deliver = async () => { w.clock.tick(); return flow.deliver({ name: w.a, block: w.block(), lease: w.la, force: true }); };
	const taken = () => redis.hget(residentInboxSeqKey(w.a), "messages");
	const one = await w.store.push({ to: w.a, by: "ops", text: "one" });
	for (const end of ["messages.seq", ".json"]) {
		full = end;
		for (let i = 0; i < 5; i += 1) assert.deepEqual(await deliver(), { delivered: 0, refused: 0, removed: 0, failed: 1 });
		assert.equal(await taken(), "1", `five tries where ${end} could not be written`);
	}
	full = "";
	assert.equal((await deliver()).delivered, 1);
	assert.deepEqual([w.files(w.a), await taken()], [[`000001-${one.record.id}.json`], "1"]);
	// The file goes with its record. A holder that still took 1 for its own would hand it out a second time, to a resident that never reads it then.
	fs.rmSync(join(w.residentsDir, w.a), { recursive: true });
	await redis.del(residentMessageKey(one.record.id));
	await redis.zrem(residentMessagesOrderKey(w.a), one.record.id);
	const two = await w.store.push({ to: w.a, by: "ops", text: "two" });
	assert.equal((await deliver()).delivered, 1);
	assert.deepEqual([w.files(w.a), await taken()], [[`000002-${two.record.id}.json`], "2"]);
});
