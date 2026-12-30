import assert from "node:assert/strict";
import { makeResidentInboxSeq } from "../src/resident-seq.mjs";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeResidentForgeRead, RESIDENT_READ_REUSE_MS } from "../src/resident-forge-read.mjs";
import { makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
import { makeResidentMessageFlow, RESIDENT_OUTBOX_FILE } from "../src/resident-message-flow.mjs";
import { makeResidentMessages, RESIDENT_READS_HOUR_MAX, RESIDENT_READS_TTL_MS, residentOutboxKey, residentReadsKey } from "../src/resident-messages.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1263: an item read for a resident over the real message store's script and the real resident lease on the
// suite's Valkey: the outbox's `read` entry taken, counted in the hour and settled once its file is written, the ten
// minutes' reuse counted toward nothing, the hour's bound, and no item text anywhere in Valkey or a log line. A stub forge
// stands in for every forge: no connection leaves the machine. Gated on VALKEY_TEST_URL (required in CI); every name is
// new and every key removed.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-forge-read.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = url ? false : "needs VALKEY_TEST_URL";

const AT = Date.parse("2026-12-10T10:00:00.000Z");
const MARK = "ITEMTEXT-7f3a";
const settle = () => new Promise((resolve) => setImmediate(resolve));
let redis;
const names = [];
const leases = [];

async function world() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	let at = AT;
	const clock = { now: () => at, tick: (ms) => { at += ms; } };
	const name = `fr${randomBytes(4).toString("hex")}`;
	names.push(name);
	const residentsDir = tempDir("resident-forge-read-int-");
	const rows = [];
	const logs = [];
	const audit = { append: (row) => rows.push(row) };
	const log = (event, fields) => logs.push(JSON.stringify([event, fields]));
	const store = makeResidentMessages({ redis, now: clock.now });
	const calls = [];
	const forge = { configured: () => true, read: async (args) => (calls.push(args), { title: `${MARK} title`, body: `${MARK} body`, state: "open", comments: [{ author: `${MARK}-author`, at: null, body: `${MARK} comment` }] }) };
	const reads = makeResidentForgeRead({ store, residentsDir, audit, host: "mini2", forge, now: clock.now, log });
	const flow = makeResidentMessageFlow({ store, seqs: makeResidentInboxSeq({ redis }), residentsDir, audit, host: "mini2", reads, now: clock.now, log });
	const lease = makeResidentLease({ redis, name, host: "mini2", now: clock.now });
	assert.equal((await lease.acquire()).held, true);
	leases.push(lease);
	const entry = { forgeRead: true, reads: { triggers: [], repos: ["github:acme/api"], folders: [] }, pages: {} };
	const feed = (numbers) => {
		const dir = join(residentsDir, name, "feed");
		fs.mkdirSync(dir, { recursive: true });
		for (const number of numbers) fs.appendFileSync(join(dir, `${new Date(at).toISOString().slice(0, 10)}.jsonl`), `${JSON.stringify({ v: 1, ts: new Date(at - 60_000).toISOString(), event: "ended", writer: "worker", host: "mini2", jobId: null, recoveryOf: null, outcome: "completed", reason: null, budgetReservedMicros: 0, costMicros: 0, settledMicros: 0, trigger: 0, target: { repo: "github:acme/api", type: "issue", number } })}\n`);
	};
	const outbox = (out) => {
		const pages = join(residentsDir, name, "pages");
		fs.mkdirSync(pages, { recursive: true });
		const tmp = join(pages, `.o${randomBytes(3).toString("hex")}`);
		fs.writeFileSync(tmp, JSON.stringify({ version: 1, out }));
		fs.renameSync(tmp, join(pages, RESIDENT_OUTBOX_FILE));
	};
	const answer = () => JSON.parse(fs.readFileSync(join(residentsDir, name, "inbox", RESIDENT_OUTBOX_FILE), "utf8"));
	const item = (id) => JSON.parse(fs.readFileSync(join(residentsDir, name, "inbox", "items", `${id}.json`), "utf8"));
	return { name, clock, store, reads, flow, lease, entry, block: () => ({ [name]: entry }), feed, outbox, answer, item, rows, logs, calls, residentsDir };
}

test.after(async () => {
	if (!redis) return;
	for (const l of leases) await l.release();
	for (const n of names) {
		await redis.del(residentOutboxKey(n), residentLeaseKey(n), residentGenKey(n));
		let cursor = "0";
		do {
			const [next, found] = await redis.scan(cursor, "MATCH", `resident:*${n}*`, "COUNT", 500);
			if (found.length) await redis.del(...found);
			cursor = next;
		} while (cursor !== "0");
	}
	await redis.quit();
});

test("through the outbox: a read entry taken and counted, its file written, then settled read and answered; the same item within ten minutes answered from that file and counted toward nothing (#1263)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	w.feed([12]);
	const target = { repo: "github:acme/api", type: "issue", number: 12 };
	w.outbox([{ id: "first", read: target }]);
	assert.deepEqual(await w.flow.outbox({ name: w.name, block: w.block(), lease: w.lease }), { sent: 0, refused: 0, failed: 0 });
	await settle();
	await settle();
	assert.equal(w.calls.length, 1);
	assert.equal(await redis.get(residentReadsKey(w.name, AT)), "1");
	const ttl = await redis.pttl(residentReadsKey(w.name, AT));
	assert.ok(ttl > 0 && ttl <= RESIDENT_READS_TTL_MS);
	const file = w.item("first");
	assert.equal(file.state, "read");
	assert.ok(file.framed.includes(`${MARK} body`));
	assert.deepEqual(JSON.parse(await redis.hget(residentOutboxKey(w.name), "first")), { state: "read" }, "settled read in the same hash a message's entry is");
	// The read's answer had the outbox read again.
	assert.deepEqual(await w.flow.outbox({ name: w.name, block: w.block(), lease: w.lease }), { sent: 0, refused: 0, failed: 0 });
	assert.deepEqual(w.answer().out, [{ id: "first", state: "read" }]);
	// Asked again under a new id five minutes on: the same file, the forge not asked, the hour not counted.
	w.clock.tick(5 * 60_000);
	w.outbox([{ id: "first", read: target }, { id: "again", read: target }]);
	assert.deepEqual(await w.flow.outbox({ name: w.name, block: w.block(), lease: w.lease }), { sent: 0, refused: 0, failed: 0, read: 1 });
	assert.equal(w.calls.length, 1, "the forge asked once");
	assert.equal(await redis.get(residentReadsKey(w.name, AT)), "1", "the reuse is not counted");
	assert.equal(w.item("again").framed, file.framed);
	assert.equal(w.item("again").at, file.at, "the item as it was at its read");
	assert.deepEqual(w.answer().out, [{ id: "first", state: "read" }, { id: "again", state: "read" }]);
	assert.deepEqual(w.rows.map((r) => [r.event, r.item, r.reason ?? null]), [["item-read", "github:acme/api#12", null], ["item-read", "github:acme/api#12", "reused"]]);
	// Past ten minutes, a new read.
	w.clock.tick(RESIDENT_READ_REUSE_MS);
	w.outbox([{ id: "later", read: target }]);
	await w.flow.outbox({ name: w.name, block: w.block(), lease: w.lease });
	await settle();
	await settle();
	assert.equal(w.calls.length, 2);
	assert.equal(await redis.get(residentReadsKey(w.name, w.clock.now())), "2");
});

test("the hour: 30 reads, the free refusals counted among them; past it each read is refused rate and each refusal its own word, with one row for the rest of the hour (#1263)", { skip, timeout: 60_000 }, async () => {
	const w = await world();
	w.feed(Array.from({ length: RESIDENT_READS_HOUR_MAX + 2 }, (_, i) => i + 1));
	const take = (id, read) => w.reads.take({ name: w.name, id, read, entry: w.entry, lease: w.lease });
	// Two free refusals first: counted.
	assert.deepEqual(await take("bad", { repo: "github:acme/api" }), { answered: "refused" });
	assert.deepEqual(await take("nofeed", { repo: "github:acme/api", type: "issue", number: 999 }), { answered: "refused" });
	for (let i = 1; i <= RESIDENT_READS_HOUR_MAX - 2; i++) {
		assert.deepEqual(await take(`r${i}`, { repo: "github:acme/api", type: "issue", number: i }), { pending: true }, String(i));
		await settle();
		await settle();
	}
	assert.equal(await redis.get(residentReadsKey(w.name, AT)), String(RESIDENT_READS_HOUR_MAX));
	const before = w.calls.length;
	assert.deepEqual(await take("over1", { repo: "github:acme/api", type: "issue", number: 29 }), { answered: "refused" });
	assert.deepEqual(await take("over2", { repo: "github:acme/api", type: "issue", number: 998 }), { answered: "refused" });
	assert.equal(w.calls.length, before, "no forge call past the hour");
	assert.equal(w.item("over1").reason, "rate");
	assert.equal(w.item("over2").reason, "not-in-feed", "a free refusal keeps its own word");
	assert.deepEqual(JSON.parse(await redis.hget(residentOutboxKey(w.name), "over1")), { state: "refused", reason: "rate" });
	assert.equal(await redis.get(residentReadsKey(w.name, AT)), String(RESIDENT_READS_HOUR_MAX), "counted no more");
	const refusedRows = w.rows.filter((r) => r.event === "item-read-refused");
	assert.deepEqual(refusedRows.map((r) => r.reason), ["outbox-invalid", "not-in-feed", "rate"], "one row for the rest of the hour");
	assert.equal(refusedRows.at(-1).item, undefined);
	// The next hour starts at 0.
	w.clock.tick(3_600_000);
	assert.deepEqual(await take("next", { repo: "github:acme/api", type: "issue", number: 30 }), { pending: true });
	assert.equal(await redis.get(residentReadsKey(w.name, w.clock.now())), "1");
	await settle();
	await settle();
	assert.equal(w.item("next").state, "read");
});

test("no item text in Valkey or a log line: every key of the resident read whole, and the log scanned (#1263)", { skip, timeout: 30_000 }, async () => {
	const w = await world();
	w.feed([5]);
	w.outbox([{ id: "one", read: { repo: "github:acme/api", type: "issue", number: 5 } }, { id: "two", read: { repo: "github:acme/api", type: "issue", number: 6 } }]);
	await w.flow.outbox({ name: w.name, block: w.block(), lease: w.lease });
	await settle();
	await settle();
	await w.flow.outbox({ name: w.name, block: w.block(), lease: w.lease });
	assert.ok(w.item("one").framed.includes(MARK), "the text is in the file, where it belongs");
	const keys = (await redis.keys("*")).filter((k) => k.includes(w.name));
	assert.ok(keys.includes(residentReadsKey(w.name, AT)) && keys.includes(residentOutboxKey(w.name)));
	for (const key of keys) {
		const type = await redis.type(key);
		const value = type === "string" ? await redis.get(key) : type === "hash" ? JSON.stringify(await redis.hgetall(key)) : type === "zset" ? JSON.stringify(await redis.zrange(key, 0, -1)) : type === "list" ? JSON.stringify(await redis.lrange(key, 0, -1)) : JSON.stringify(await redis.smembers(key));
		assert.ok(!`${key} ${value}`.includes(MARK), key);
	}
	assert.ok(!w.logs.join("\n").includes(MARK), "no log line holds it");
	assert.ok(!JSON.stringify(w.rows).includes(MARK), "nor an audit row");
});
