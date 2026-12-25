import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { clearNameKeys } from "../src/machine-names.mjs";
import { RESIDENT_AUDIT_COPY_BEAT_MS, RESIDENT_AUDIT_COPY_ROWS_MAX, RESIDENT_AUDIT_COPY_STALE_MS, RESIDENT_AUDIT_HOSTS_KEY, makeResidentAuditCopy, readResidentAuditCopy, readResidentAuditHosts, residentAuditCopyDays, residentAuditCopyKey } from "../src/resident-audit-copy.mjs";
import { makeResidentAudit, residentAuditDir } from "../src/resident-records.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const valkeyUrl = process.env.VALKEY_TEST_URL;
if (!valkeyUrl && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-audit-copy tests REQUIRE VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const live = valkeyUrl ? false : "VALKEY_TEST_URL not set; the copy needs a real Valkey";
const T0 = Date.UTC(2026, 11, 24, 12);
const DAY = 86_400_000;

// Database 10, shared with other files: this one's machines have names of their own, and only their keys and fields go.
let made = null;
const names = new Set();
async function client() {
	if (made === null) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const url = new URL(valkeyUrl);
		url.pathname = "/10";
		made = makeRedisClient(url.toString());
		made.on("error", () => {});
	}
	return made;
}
const machine = (name) => (names.add(`rac-${process.pid}-${name}`), `rac-${process.pid}-${name}`);
test.after(async () => {
	if (made === null) return;
	for (const name of names) await made.del(residentAuditCopyKey(name));
	if (names.size > 0) await made.hdel(RESIDENT_AUDIT_HOSTS_KEY, ...names);
	await made.quit();
});

const setUp = async (name, over = {}) => {
	const redis = await client();
	const logsDir = tempDir("pi-audit-copy-");
	const host = machine(name);
	const clock = { ms: T0 };
	const now = () => clock.ms;
	const logs = [];
	const log = (event, fields) => logs.push([event, fields]);
	const copier = (more = {}) => makeResidentAuditCopy({ redis, logsDir, host, now, log, ...over, ...more });
	return { redis, logsDir, host, clock, logs, copier, audit: makeResidentAudit({ logsDir, host, now }), read: (o) => readResidentAuditCopy(redis, host, o) };
};
const events = (got) => got.rows.map((r) => r.row.event);

test("the copy keeps 35 days, or the logs' own retention where that is shorter", () => {
	assert.deepEqual([0, 400, 35, 7, null].map(residentAuditCopyDays), [35, 35, 35, 7, 35]);
});

test("every row goes over once, in the file's order, another process's rows too, and a second copier of the same file doubles nothing", { skip: live }, async () => {
	const { audit, copier, read, clock, host, logsDir, redis } = await setUp("once");
	audit.append({ event: "start", name: "triage", segment: 1 });
	audit.append({ event: "message-sent", name: "triage", peer: "release", kind: "resident", message: "a".repeat(32), digest: "b".repeat(64) });
	const copy = copier();
	assert.deepEqual(await copy.pass(), { copied: 2 });
	assert.deepEqual(events(await read()), ["message-sent", "start"], "one millisecond, the later line first");
	assert.deepEqual(await copy.pass(), { copied: 0 });
	clock.ms += 1000;
	makeResidentAudit({ logsDir, host, now: () => clock.ms }).append({ event: "pause", name: "triage", by: "cli@x", kind: "operator" });
	// A line still being written is left until it is whole.
	const file = join(residentAuditDir(logsDir), "2026-12.jsonl");
	appendFileSync(file, `{"at":"2026-12-24T12:00:02.000Z","host":"${host}",`);
	assert.deepEqual(await copy.pass(), { copied: 1 });
	appendFileSync(file, `"event":"resume","name":"triage"}\nnot a row\n`);
	assert.deepEqual(await copy.pass(), { copied: 1 });
	// A restart starts at the beginning of the file again.
	assert.deepEqual(await copier().pass(), { copied: 4 });
	assert.deepEqual(events(await read()), ["resume", "pause", "message-sent", "start"]);
	assert.equal(await redis.zcard(residentAuditCopyKey(host)), 4);
	assert.ok((await redis.pttl(residentAuditCopyKey(host))) > 34 * DAY);
});

test("an emptied Valkey is filled again from the file at the next minute", { skip: live }, async () => {
	const { audit, copier, read, clock, host, redis } = await setUp("emptied");
	audit.append({ event: "start", name: "triage", segment: 1 });
	const copy = copier();
	await copy.pass();
	await redis.del(residentAuditCopyKey(host));
	await redis.hdel(RESIDENT_AUDIT_HOSTS_KEY, host);
	clock.ms += 61_000;
	assert.deepEqual(await copy.pass(), { copied: 1 });
	assert.deepEqual(events(await read()), ["start"]);
});

test("an emptied Valkey is filled again at the first row after it, not a minute later, and a machine that is never quiet notices too", { skip: live }, async () => {
	const { audit, copier, read, clock, host, redis } = await setUp("emptied-busy");
	for (let segment = 1; segment <= 3; segment += 1) audit.append({ event: "start", name: "triage", segment });
	const copy = copier();
	await copy.pass();
	for (let round = 1; round <= 3; round += 1) {
		await redis.del(residentAuditCopyKey(host));
		await redis.hdel(RESIDENT_AUDIT_HOSTS_KEY, host);
		clock.ms += 5_000;
		audit.append({ event: "pause", name: "triage" });
		await copy.pass();
		assert.equal((await read()).rows.length, 3 + round, "the rows from before it too");
	}
});

test("a machine that was renamed or retired keeps its rows and is gone, not silent; one that takes the name again is there (#1382)", { skip: live }, async () => {
	const { audit, copier, read, host, redis, clock } = await setUp("gone");
	audit.append({ event: "start", name: "triage" });
	await copier().pass();
	const one = async () => (await readResidentAuditHosts(redis, { now: () => clock.ms })).machines.find((m) => m.machine === host);
	clock.ms += 3 * 3_600_000;
	assert.equal((await one()).silent, true);
	await clearNameKeys(redis, host);
	assert.deepEqual([(await one()).gone, (await one()).copiedBy, (await one()).silent, events(await read())], [true, undefined, false, ["start"]]);
	await copier().pass();
	assert.deepEqual([(await one()).gone, (await one()).silent, events(await read())], [undefined, false, ["start"]]);
	await clearNameKeys(redis, `${host}-never`);
	assert.equal(await redis.hget(RESIDENT_AUDIT_HOSTS_KEY, `${host}-never`), null, "a machine that copied nothing gets no field");
});

test("a renamed machine's earlier rows are copied under the name they were written with, by the worker of the new one, which says so: in a rename's own order, on an emptied Valkey, and with no field from before (#1382)", { skip: live }, async () => {
	const { audit, copier, read, host, redis, clock, logsDir } = await setUp("renamed");
	const now = machine("renamed-now");
	audit.append({ event: "start", name: "triage" });
	await copier().pass();
	audit.append({ event: "stop", name: "triage", segment: 1 });
	const after = copier({ host: now });
	const field = async (name) => (await readResidentAuditHosts(redis, { now: () => clock.ms })).machines.find((m) => m.machine === name);
	const newest = clock.ms;
	const holds = async () => {
		assert.deepEqual([await field(host), (await field(now)).gone, events(await read())], [{ machine: host, at: newest, days: 35, gone: true, copiedBy: now, silent: false }, undefined, ["stop", "start"]]);
	};
	// The new name's worker reads the files first, and the old name is let go some seconds later (machine-rename.mjs).
	await after.pass();
	clock.ms += 6_000;
	await clearNameKeys(redis, host, { to: now });
	clock.ms += RESIDENT_AUDIT_COPY_BEAT_MS;
	await after.pass();
	await holds();
	await redis.del(RESIDENT_AUDIT_HOSTS_KEY, `resident:audit:${host}`, `resident:audit:${now}`);
	clock.ms += RESIDENT_AUDIT_COPY_BEAT_MS;
	await after.pass();
	await holds();
	// A machine that shares the folder and speaks for itself keeps its own field.
	const both = copier();
	await both.pass();
	makeResidentAudit({ logsDir, host, now: () => clock.ms }).append({ event: "pause", name: "triage", by: "cli@x", kind: "operator" });
	clock.ms += RESIDENT_AUDIT_COPY_BEAT_MS;
	await after.pass();
	assert.deepEqual([(await field(host)).gone, events(await read())[0]], [undefined, "pause"]);
	// Its rows past their days, nobody speaks for the name any more, and it leaves.
	await clearNameKeys(redis, host);
	const last = clock.ms;
	for (let day = 1; day <= 36; day += 1) {
		clock.ms = last + day * DAY;
		await after.pass();
		if (day === 34) assert.equal((await field(host)).copiedBy, now);
	}
	assert.equal(await field(host), undefined, "not kept for another 35 days by the beats");
});

test("a retired machine's days are not cut short by a worker of the same folder that keeps fewer (#1382)", { skip: live }, async () => {
	const { audit, copier, host, redis, clock } = await setUp("shared-days");
	audit.append({ event: "start", name: "triage" });
	await copier().pass();
	await clearNameKeys(redis, host);
	await copier({ host: machine("shared-week"), retentionDays: 7 }).pass();
	const kept = (await readResidentAuditHosts(redis, { now: () => clock.ms })).machines.find((m) => m.machine === host);
	assert.deepEqual([kept.days, kept.copiedBy], [35, machine("shared-week")]);
});

test("two machines of one folder that keep other numbers of days leave each other's rows alone", { skip: live }, async () => {
	const long = await setUp("days-long");
	const short = machine("days-short");
	const line = (host, ms, segment) => `${JSON.stringify({ at: new Date(ms).toISOString(), host, event: "start", name: "triage", segment })}\n`;
	const dir = residentAuditDir(long.logsDir);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "2026-12.jsonl"), [20, 10, 1].map((d) => line(long.host, T0 - d * DAY, d) + line(short, T0 - d * DAY, d)).join(""));
	const a = long.copier();
	const b = makeResidentAuditCopy({ redis: long.redis, logsDir: long.logsDir, host: short, retentionDays: 7, now: () => long.clock.ms });
	await a.pass();
	await b.pass();
	assert.deepEqual((await long.read()).rows.map((r) => r.row.segment), [1, 10, 20], "the one with seven days cut nothing of the other's");
	assert.ok((await long.redis.pttl(residentAuditCopyKey(long.host))) > 34 * DAY);
	assert.deepEqual((await readResidentAuditCopy(long.redis, short)).rows.map((r) => r.row.segment), [1]);
});

test("a month's file that cannot be read stops no other month's rows, and the machine then reads as silent", { skip: live }, async () => {
	const { copier, read, host, logsDir, logs, redis } = await setUp("bad-month");
	const dir = residentAuditDir(logsDir);
	mkdirSync(join(dir, "2026-11.jsonl"), { recursive: true });
	writeFileSync(join(dir, "2026-12.jsonl"), `${JSON.stringify({ at: new Date(T0).toISOString(), host, event: "start", name: "triage", segment: 1 })}\n`);
	assert.ok((await copier().pass()).error);
	assert.deepEqual(events(await read()), ["start"]);
	assert.equal(await redis.hget(RESIDENT_AUDIT_HOSTS_KEY, host), null);
	assert.equal(logs[0][0], "resident_audit_copy_failed");
});

test("a worker's stop waits on a Valkey that does not answer no longer than on one answer", async () => {
	const stuck = { zremrangebyscore: () => stuck, hget: () => stuck, hset: () => stuck, exec: () => new Promise(() => {}) };
	const copy = makeResidentAuditCopy({ redis: { multi: () => stuck }, logsDir: tempDir("pi-audit-copy-stop-"), host: "m1", now: () => T0, opTimeoutMs: 50 });
	void copy.pass();
	const began = Date.now();
	await copy.close();
	assert.ok(Date.now() - began < 95, "one bound, not one for each pass");
});

test("rows past the window stay behind, the newest 5,000 are kept, and the reader says from when", { skip: live }, async () => {
	const { copier, read, host, logsDir, clock, redis } = await setUp("bounds", { retentionDays: 30 });
	const dir = residentAuditDir(logsDir);
	mkdirSync(dir, { recursive: true });
	const line = (ms, segment) => `${JSON.stringify({ at: new Date(ms).toISOString(), host, event: "start", name: "triage", segment })}\n`;
	writeFileSync(join(dir, "2026-11.jsonl"), line(T0 - 31 * DAY, 1) + line(T0 - 29 * DAY, 2));
	const copy = copier();
	await copy.pass();
	assert.deepEqual((await read()).rows.map((r) => r.row.segment), [2]);
	assert.equal((await read()).from, null, "not full: nothing was let go");
	const total = RESIDENT_AUDIT_COPY_ROWS_MAX + 1;
	writeFileSync(join(dir, "2026-12.jsonl"), Array.from({ length: total }, (_, n) => line(T0 - total + n, n + 10)).join(""));
	assert.deepEqual(await copy.pass(), { copied: total });
	const got = await read({ limit: 3 });
	assert.deepEqual([await redis.zcard(residentAuditCopyKey(host)), got.from, got.more], [RESIDENT_AUDIT_COPY_ROWS_MAX, T0 - total + 1, true]);
	assert.deepEqual(got.rows.map((r) => r.row.segment), [total + 9, total + 8, total + 7]);
	assert.deepEqual((await read({ limit: 2, match: (row) => row.segment % 1000 === 0 })).rows.map((r) => r.row.segment), [5000, 4000], "a filter picks before the limit counts");
	// A quiet machine's rows leave with their window too, with no new row to push them out.
	clock.ms += 31 * DAY;
	await copy.pass();
	assert.deepEqual((await read()).rows, []);
});

test("a page goes on below the last row shown, also inside one millisecond", { skip: live }, async () => {
	const { audit, copier, read, clock } = await setUp("pages");
	for (let n = 1; n <= 5; n += 1) {
		if (n === 4) clock.ms += 1;
		audit.append({ event: "start", name: n === 3 ? "release" : "triage", segment: n });
	}
	await copier().pass();
	const seen = [];
	let before = null;
	for (;;) {
		const got = await read({ limit: 2, before });
		seen.push(...got.rows.map((r) => r.row.segment));
		if (!got.more) break;
		before = { at: Date.parse(got.rows.at(-1).row.at), place: got.rows.at(-1).place };
	}
	assert.deepEqual(seen, [5, 4, 3, 2, 1]);
	assert.deepEqual((await read({ match: (row) => row.name === "release" })).rows.map((r) => r.row.segment), [3]);
});

test("a file cut by hand is copied again from what it holds, a link is not opened, and two hosts of one folder stay apart", { skip: live }, async () => {
	const { audit, copier, read, logsDir, logs, redis } = await setUp("cut");
	const other = machine("cut-2");
	audit.append({ event: "start", name: "triage", segment: 1 });
	audit.append({ event: "stop", name: "triage", segment: 1, reason: "paused" });
	makeResidentAudit({ logsDir, host: other, now: () => T0 }).append({ event: "start", name: "release", segment: 7 });
	const copy = copier();
	await copy.pass();
	assert.deepEqual(events(await readResidentAuditCopy(redis, other)), ["start"]);
	assert.deepEqual(events(await read()), ["stop", "start"], "another host's row is that host's");
	const dir = residentAuditDir(logsDir);
	rmSync(join(dir, "2026-12.jsonl"));
	audit.append({ event: "resume", name: "triage" });
	await copy.pass();
	assert.deepEqual(events(await read()), ["resume"]);
	assert.ok(logs.some(([event]) => event === "resident_audit_copy_file_shrank"));
	rmSync(join(dir, "2026-12.jsonl"));
	symlinkSync("/etc/hosts", join(dir, "2026-12.jsonl"));
	assert.deepEqual(await copy.pass(), { error: "ELOOP" });
});

test("a machine says that it copies, a silent one is told from a quiet one, and a field of a later release is left alone", { skip: live }, async () => {
	const { copier, clock, host, redis } = await setUp("beats");
	const later = machine("later"), old = machine("old"), gone = machine("gone");
	const mark = "0".repeat(16);
	await redis.hset(RESIDENT_AUDIT_HOSTS_KEY, later, JSON.stringify({ v: 2 }), old, JSON.stringify({ v: 1, at: T0 - RESIDENT_AUDIT_COPY_STALE_MS - 1, days: 7, mark }), gone, JSON.stringify({ v: 1, at: T0 - 36 * DAY, days: 35, mark }));
	await copier().pass();
	const mine = async () => (await readResidentAuditHosts(redis, { now: () => clock.ms })).machines.filter((m) => [host, later, old, gone].includes(m.machine));
	assert.deepEqual(await mine(), [{ machine: host, at: T0, days: 35, silent: false }, { machine: old, at: T0 - RESIDENT_AUDIT_COPY_STALE_MS - 1, days: 7, silent: true }].sort((a, b) => (a.machine < b.machine ? -1 : 1)));
	assert.equal(await redis.hexists(RESIDENT_AUDIT_HOSTS_KEY, later), 1);
	assert.equal(await redis.hexists(RESIDENT_AUDIT_HOSTS_KEY, gone), 0);
});

test("a value in Valkey that is not this machine's row is never shown", { skip: live }, async () => {
	const { audit, copier, read, host, redis } = await setUp("forged");
	audit.append({ event: "start", name: "triage", segment: 1 });
	await copier().pass();
	const row = { at: new Date(T0).toISOString(), host, event: "start", name: "triage" };
	const put = (n, value) => [T0 + n, `2026-12:${String(n).padStart(12, "0")} ${JSON.stringify(value)}`];
	await redis.zadd(residentAuditCopyKey(host), ...put(1, { ...row, text: "words" }), ...put(2, { ...row, host: "elsewhere" }), ...put(3, { ...row, event: "said" }), T0, "junk");
	assert.deepEqual((await read()).rows.map((r) => r.row.segment), [1]);
});

test("a copy that fails is said once, stops nothing and goes on where it was", async () => {
	const logsDir = tempDir("pi-audit-copy-down-");
	const logs = [];
	let up = false;
	const sent = [];
	const chain = { zadd: (_k, ...args) => (sent.push(args.length / 2), chain), zremrangebyscore: () => chain, zremrangebyrank: () => chain, pexpire: () => chain, hget: () => chain, hset: () => chain, exec: async () => (up ? [[null, 1]] : Promise.reject(Object.assign(new Error("down"), { code: "ECONNREFUSED" }))) };
	const redis = { multi: () => chain, hget: async () => null, hset: async () => 1, zremrangebyscore: async () => 0, hgetall: async () => ({}) };
	const copy = makeResidentAuditCopy({ redis, logsDir, host: "m1", now: () => T0, log: (event, fields) => logs.push([event, fields]) });
	const audit = makeResidentAudit({ logsDir, host: "m1", now: () => T0 });
	audit.append({ event: "start", name: "triage" });
	assert.deepEqual(await copy.pass(), { error: "ECONNREFUSED" });
	assert.deepEqual(await copy.pass(), { error: "ECONNREFUSED" });
	audit.append({ event: "pause", name: "triage" });
	up = true;
	assert.deepEqual(await copy.pass(), { copied: 2 });
	assert.deepEqual(logs, [["resident_audit_copy_failed", { code: "ECONNREFUSED" }], ["resident_audit_copy_recovered", {}]]);
	// A write Valkey answered with an error inside the transaction is a failure too.
	audit.append({ event: "resume", name: "triage" });
	chain.exec = async () => [[Object.assign(new Error("OOM"), {}), null]];
	assert.deepEqual(await copy.pass(), { error: "error" });
	const stuck = { zremrangebyscore: () => stuck, hget: () => stuck, hset: () => stuck, exec: () => new Promise(() => {}) };
	const never = makeResidentAuditCopy({ redis: { multi: () => stuck }, logsDir: tempDir("pi-audit-copy-hang-"), host: "m1", now: () => T0, opTimeoutMs: 5 });
	assert.deepEqual(await never.pass(), { error: "ETIMEDOUT" });
	assert.deepEqual(await readResidentAuditHosts({ hgetall: () => new Promise(() => {}) }, { timeoutMs: 5 }), { unreadable: "ETIMEDOUT" });
	assert.deepEqual(await readResidentAuditCopy({ zcard: async () => { throw new Error("x"); }, zrange: async () => [] }, "m1"), { rows: null, unreadable: "error" });
});
