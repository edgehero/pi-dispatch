import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { RUN_BUDGET_TTL_MS } from "../src/run-budget-ledger.mjs";
import { makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
import { RESIDENT_TICK_MS } from "../src/resident-supervisor.mjs";
import {
	RESIDENT_BUDGET_DAYS_PREFIX,
	RESIDENT_BUDGET_PREFIX,
	RESIDENT_PAUSED_KEY,
	RESIDENT_PAUSE_KINDS,
	RESIDENT_SEGMENTS_MAX,
	RESIDENT_SEGMENTS_PREFIX,
	RESIDENT_STATES,
	RESIDENT_STATE_TTL_MS,
	RESIDENT_STATUS_PREFIX,
	RESIDENT_STATUS_STALE_MS,
	RESIDENT_STATUS_TTL_MS,
	addResidentBudgetDay,
	clearResidentPaused,
	listResidentBudgetDays,
	parsePausedRow,
	parseResidentStatus,
	pushResidentSegment,
	readResidentPauses,
	readResidentSegments,
	readResidents,
	removeResidentBudgetDay,
	residentBudgetDaysKey,
	residentBudgetKey,
	residentSegmentSummary,
	residentSegmentsKey,
	residentStatusKey,
	residentEgressLostText,
	residentStatusRow,
	setResidentPaused,
	writeResidentStatus,
} from "../src/resident-state.mjs";

// A resident's Valkey state (issue #1136, INT-RESIDENT-RUNTIME-CONTRACT "Keys"): the pause hash, the fenced status and
// segments, the budget days, and the one read the CLI and the console share. The shapes are pure; the scripts run on
// live Valkey, where a lost lease's write is seen to land nowhere.

const T0 = Date.parse("2026-11-29T12:00:00.000Z");
const status = (over = {}) => ({ state: "running", reason: null, host: "mini2", at: "2026-11-29T12:00:00.000Z", segment: { number: 3, startedAt: "2026-11-29T00:00:01.000Z" }, heartbeatAgeMs: 4_000, restarts: 1, spend: null, credentials: [], exchange: "labeler", ...over });
const summary = (over = {}) => ({ segment: 3, host: "mini2", startedAt: "2026-11-29T00:00:01.000Z", stoppedAt: "2026-11-29T12:00:00.000Z", reason: "paused", ...over });

test("the key families: a name the rule admits only, the budget day a real date, and the ledger's 35 days (#1136)", () => {
	assert.equal(RESIDENT_PAUSED_KEY, "resident:paused");
	assert.equal(residentStatusKey("triage"), `${RESIDENT_STATUS_PREFIX}triage`);
	assert.equal(residentSegmentsKey("triage"), `${RESIDENT_SEGMENTS_PREFIX}triage`);
	assert.equal(residentBudgetDaysKey("triage"), `${RESIDENT_BUDGET_DAYS_PREFIX}triage`);
	assert.equal(residentBudgetKey("triage", "2026-11-29"), `${RESIDENT_BUDGET_PREFIX}triage:2026-11-29`);
	for (const bad of ["pi-x", "../x", ""]) assert.throws(() => residentStatusKey(bad), /not a resident name/);
	assert.throws(() => residentBudgetKey("triage", "2026-1-2"), /YYYY-MM-DD/);
	assert.equal(RESIDENT_STATE_TTL_MS, RUN_BUDGET_TTL_MS, "the days set never outlives the ledger hash it describes");
	assert.equal(RESIDENT_STATUS_TTL_MS, 86_400_000);
	assert.equal(RESIDENT_SEGMENTS_MAX, 20);
	// A status row is "last said" past at least three missed writes, behind the longest step (a 30 s stop) too.
	assert.equal(RESIDENT_STATUS_STALE_MS % RESIDENT_TICK_MS, 0);
	assert.ok(RESIDENT_STATUS_STALE_MS >= 30_000 + 3 * RESIDENT_TICK_MS, String(RESIDENT_STATUS_STALE_MS));
	assert.ok(RESIDENT_STATUS_STALE_MS < RESIDENT_STATUS_TTL_MS);
	assert.deepEqual([...RESIDENT_PAUSE_KINDS], ["person", "exit-2", "crash-loop"]);
	assert.deepEqual([...RESIDENT_STATES], ["starting", "running", "restarting", "paused", "crash-loop", "stopped", "refused", "elsewhere"]);
});

test("a pause row, a status row and a segment summary are held to their shapes, both ways (#1136)", () => {
	assert.deepEqual(parsePausedRow('{"by":"cli@mini2","at":"2026-11-29T12:00:00.000Z","kind":"person"}'), { by: "cli@mini2", at: "2026-11-29T12:00:00.000Z", kind: "person" });
	for (const bad of ['{"by":"x","at":"2026-11-29T12:00:00.000Z","kind":"fleet"}', '{"by":"","at":"2026-11-29T12:00:00.000Z","kind":"person"}', '{"by":"x","at":"yesterday","kind":"person"}', "not json", '{"by":"a\\nb","at":"2026-11-29T12:00:00.000Z","kind":"person"}']) assert.equal(parsePausedRow(bad), null, bad);
	assert.deepEqual(parseResidentStatus(JSON.stringify(residentStatusRow(status()))), residentStatusRow(status()));
	for (const [over, why] of [[{ state: "dead" }, /state/], [{ reason: "Not A Word" }, /reason/], [{ host: "a:b" }, /host/], [{ segment: { number: 0, startedAt: "x" } }, /segment/], [{ restarts: -1 }, /counts/], [{ spend: { todayMicros: 1 } }, /spend/], [{ credentials: ["sk-live value"] }, /names only/], [{ exchange: "pi-x" }, /exchange/]]) {
		assert.throws(() => residentStatusRow(status(over)), why, JSON.stringify(over));
	}
	assert.equal(parseResidentStatus('{"v":2,"state":"running"}'), null);
	assert.equal(parseResidentStatus("{"), null);
	assert.deepEqual(residentSegmentSummary(summary({ reservedMicros: 4_000_000, settledMicros: 1_250_000, basis: "per-call" })), { ...summary(), reservedMicros: 4_000_000, settledMicros: 1_250_000, basis: "per-call" });
	for (const [over, why] of [[{ reason: "lease-lost" }, /reason/], [{ basis: "metered" }, /basis/], [{ segment: 0 }, /segment/], [{ stoppedAt: null }, /stoppedAt/], [{ settledMicros: -1 }, /micro-dollars/]]) assert.throws(() => residentSegmentSummary(summary(over)), why, JSON.stringify(over));
});

test("a status row's egress fact: lost since its first instant, why, and the detach that left the proxy on the network, or none; a row an older worker wrote reads as none (#1152)", () => {
	const lost = { at: "2026-11-29T12:00:30.000Z", why: "grant-unreadable", detach: "blocked" };
	assert.deepEqual(residentStatusRow(status({ egress: { lost } })).egress, { lost });
	assert.deepEqual(residentStatusRow(status({ egress: { lost: { at: lost.at, why: "connect" } } })).egress, { lost: { at: lost.at, why: "connect" } }, "taken off, or never put back: no detach to say");
	assert.equal(residentStatusRow(status()).egress, null);
	assert.deepEqual(parseResidentStatus(JSON.stringify(residentStatusRow(status({ egress: { lost } })))), residentStatusRow(status({ egress: { lost } })));
	const older = residentStatusRow(status());
	delete older.egress;
	assert.equal(parseResidentStatus(JSON.stringify(older)).egress, null, "an older worker's row holds no egress fact");
	for (const bad of [{ lost: { at: "now", why: "connect" } }, { lost: { at: lost.at, why: "proxy-unread" } }, { lost: { at: lost.at, why: "connect", detach: "gone" } }, { lost: { at: lost.at, why: "connect" }, unread: { at: lost.at } }, { lost: null }, "lost"]) {
		assert.throws(() => residentStatusRow(status({ egress: bad })), /egress/, JSON.stringify(bad));
	}
});

test("a lost egress fact in words, the same for doctor, the CLI and the console: what failed, what the resident reaches meanwhile, and that its container keeps running (#1152)", () => {
	const at = "2026-11-29T12:00:30.000Z";
	assert.equal(residentEgressLostText({ at, why: "grant-unreadable" }), "the proxy's grant helper did not confirm its grant, and the proxy was taken off its network, so it reaches no host until a check writes its grant again; its container keeps running");
	assert.equal(residentEgressLostText({ at, why: "connect" }), "the proxy could not be connected to its network again, so it reaches no host until a check writes its grant again; its container keeps running");
	assert.equal(residentEgressLostText({ at, why: "grant-unwritable", detach: "blocked" }), "its grant could not be written again, and the detach gate refused to take the proxy off its network, so its requests pass as a job's do (the egress allowlist's hosts, none of its private endpoints) until a check writes its grant again; its container keeps running");
	assert.equal(residentEgressLostText({ at, why: "grant-unreadable", detach: "failed" }), "the proxy's grant helper did not confirm its grant, and the proxy's disconnect from its network failed, so its requests pass as a job's do (the egress allowlist's hosts, none of its private endpoints) until a check writes its grant again; its container keeps running");
	assert.equal(residentEgressLostText({ at, why: "stale-grant-unremovable", detach: "blocked" }), "a grant left at the proxy's new address could not be removed, and the detach gate refused to take the proxy off its network, so it may reach what that grant names until a check writes its grant again; its container keeps running");
	for (const why of ["connect", "grant-folder-unreadable", "proxy-address-unread", "stale-grant-unremovable", "grant-unwritable", "grant-unreadable"]) assert.match(residentEgressLostText({ at, why }), /^[a-z]/, why);
});

// ── live Valkey ──────────────────────────────────────────────────────────────────────────────────────────────────────

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-state tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the state scripts need real Valkey";
let redis;
const names = [];
async function live() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		// Database 0 is the suite's shared never-flushed database: every name here is unique and every key removed after.
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	const name = `s${randomBytes(8).toString("hex")}`;
	names.push(name);
	return name;
}
test.after(async () => {
	if (!redis) return;
	for (const name of names) {
		await redis.del(residentLeaseKey(name), residentGenKey(name), residentStatusKey(name), residentSegmentsKey(name), residentBudgetDaysKey(name));
		await redis.hdel(RESIDENT_PAUSED_KEY, name);
	}
	await redis.quit();
});

test("live Valkey: a person's pause, the supervisor's fenced one, and a resume that clears only the row it was shown (#1136)", { skip }, async () => {
	const name = await live();
	const now = () => T0;
	assert.deepEqual(await setResidentPaused(redis, name, { by: "cli@mini2", kind: "person", now }), { ok: true, row: { by: "cli@mini2", at: "2026-11-29T12:00:00.000Z", kind: "person" } });
	const read = await readResidentPauses(redis);
	assert.equal(read.unreadable, null);
	const row = read.pauses[name];
	assert.deepEqual({ by: row.by, kind: row.kind }, { by: "cli@mini2", kind: "person" });
	// The supervisor's crash-loop stop, behind its lease; a resume holding the person's row then clears nothing.
	const lease = makeResidentLease({ redis, name, host: "mini2", now: () => T0 });
	await lease.acquire();
	assert.equal((await setResidentPaused(redis, name, { by: "mini2", kind: "crash-loop", lease, now: () => T0 + 1 })).ok, true);
	assert.deepEqual(await clearResidentPaused(redis, name, { expect: row.raw }), { ok: false, changed: true });
	assert.equal((await readResidentPauses(redis)).pauses[name].kind, "crash-loop", "the newer stop stands");
	const shown = (await readResidentPauses(redis)).pauses[name];
	assert.deepEqual(await clearResidentPaused(redis, name, { expect: shown }), { ok: true }, "a row object compares as its JSON");
	assert.equal((await readResidentPauses(redis)).pauses[name], undefined);
	// A lost lease's pause lands nowhere.
	await lease.release();
	assert.deepEqual(await setResidentPaused(redis, name, { by: "mini2", kind: "exit-2", lease }), { ok: false, fenced: true });
	assert.equal(await redis.hget(RESIDENT_PAUSED_KEY, name), null);
	// The console's pause is set-if-absent: it writes where nothing is stored, and never over a stop written since it read.
	assert.equal((await setResidentPaused(redis, name, { by: "ops", kind: "person", ifAbsent: true, now })).ok, true);
	await redis.hset(RESIDENT_PAUSED_KEY, name, JSON.stringify({ by: "mini2", at: "2026-11-29T12:00:01.000Z", kind: "crash-loop" }));
	assert.deepEqual(await setResidentPaused(redis, name, { by: "ops", kind: "person", ifAbsent: true, now }), { ok: false, exists: true });
	assert.equal((await readResidentPauses(redis)).pauses[name].kind, "crash-loop", "the crash loop's row stands");
	await redis.hdel(RESIDENT_PAUSED_KEY, name);
	// A field whose row or name is not one is left out of the read.
	await redis.hset(RESIDENT_PAUSED_KEY, name, "garbage");
	assert.equal((await readResidentPauses(redis)).pauses[name], undefined);
	await assert.rejects(() => setResidentPaused(redis, name, { by: "x", kind: "fleet" }), /kind one of/);
});

test("live Valkey: the status and segment writes are fenced, kept a day and 35 days, and the list keeps the newest 20 (#1136)", { skip }, async () => {
	const name = await live();
	const lease = makeResidentLease({ redis, name, host: "mini2", ttlMs: 300, now: () => T0 });
	await lease.acquire();
	assert.equal((await writeResidentStatus(lease, name, status())).ok, true);
	assert.deepEqual(parseResidentStatus(await redis.get(residentStatusKey(name))), residentStatusRow(status()));
	const statusTtl = await redis.pttl(residentStatusKey(name));
	assert.ok(statusTtl > RESIDENT_STATUS_TTL_MS - 60_000 && statusTtl <= RESIDENT_STATUS_TTL_MS, String(statusTtl));
	for (let n = 1; n <= 23; n++) assert.deepEqual(await pushResidentSegment(lease, name, summary({ segment: n })), { ok: true });
	const read = await readResidentSegments(redis, name);
	assert.deepEqual(read.segments.map((s) => s.segment), [23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4], "newest first, 20 kept");
	assert.equal(await redis.llen(residentSegmentsKey(name)), 20, "the list itself holds 20, not only the read");
	const segmentsTtl = await redis.pttl(residentSegmentsKey(name));
	assert.ok(segmentsTtl > RESIDENT_STATE_TTL_MS - 60_000, String(segmentsTtl));
	// Expired and taken by another holder: the old holder's writes land nowhere.
	await new Promise((resolve) => setTimeout(resolve, 450));
	const next = makeResidentLease({ redis, name, host: "mini3", now: () => T0 });
	assert.equal((await next.acquire()).held, true);
	assert.deepEqual(await writeResidentStatus(lease, name, status({ state: "stopped" })), { ok: false, fenced: true });
	assert.deepEqual(await pushResidentSegment(lease, name, summary({ segment: 24 })), { ok: false, fenced: true });
	assert.equal(parseResidentStatus(await redis.get(residentStatusKey(name))).state, "running");
	assert.equal((await readResidentSegments(redis, name)).segments[0].segment, 23);
	// The new holder records the crashed segment.
	assert.deepEqual(await pushResidentSegment(next, name, summary({ segment: 24, host: "mini3", reason: "crashed", reservedMicros: 0, settledMicros: 0, basis: "reservation" })), { ok: true });
	assert.equal((await readResidentSegments(redis, name)).segments[0].reason, "crashed");
	await next.release();
});

test("live Valkey: the budget days: add keeps the set 35 days, remove, and the list is real dates oldest first (#1136)", { skip }, async () => {
	const name = await live();
	await addResidentBudgetDay(redis, name, "2026-11-29");
	await addResidentBudgetDay(redis, name, "2026-11-28");
	await addResidentBudgetDay(redis, name, "2026-11-29");
	await redis.sadd(residentBudgetDaysKey(name), "2026-02-30", "junk");
	assert.deepEqual(await listResidentBudgetDays(redis, name), ["2026-11-28", "2026-11-29"]);
	const ttl = await redis.pttl(residentBudgetDaysKey(name));
	assert.ok(ttl > RESIDENT_STATE_TTL_MS - 60_000 && ttl <= RESIDENT_STATE_TTL_MS, String(ttl));
	await removeResidentBudgetDay(redis, name, "2026-11-28");
	assert.deepEqual(await listResidentBudgetDays(redis, name), ["2026-11-29"]);
	await assert.rejects(() => addResidentBudgetDay(redis, name, "2026-02-30"), /UTC date/);
});

test("live Valkey: readResidents gives each name's pause, status, holder and segments in one answer (#1136)", { skip }, async () => {
	const a = await live();
	const b = await live();
	const lease = makeResidentLease({ redis, name: a, host: "mini2", now: () => T0 });
	await lease.acquire();
	await writeResidentStatus(lease, a, status());
	await pushResidentSegment(lease, a, summary());
	await setResidentPaused(redis, b, { by: "cli@mini2", kind: "person" });
	const read = await readResidents(redis, [a, b, "pi-x", a]);
	assert.equal(read.unreadable, null);
	assert.deepEqual(read.residents.map((r) => r.name), [a, b], "names the rule refuses, and repeats, are left out");
	const [ra, rb] = read.residents;
	assert.equal(ra.status.state, "running");
	assert.deepEqual(ra.lease, { generation: 1, host: "mini2" });
	assert.equal(ra.segments.length, 1);
	assert.equal(ra.paused, null);
	assert.deepEqual([rb.status, rb.lease, rb.segments, rb.paused.kind], [null, null, [], "person"]);
	await lease.release();
});

test("readResidents never throws for Valkey: what it could not read is named, the rest is given (#1136)", async () => {
	const down = { hgetall: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); }, get: async () => null, lrange: async () => [] };
	const read = await readResidents(down, ["triage"]);
	assert.equal(read.unreadable, "ECONNREFUSED");
	assert.deepEqual(read.residents, [{ name: "triage", paused: null, status: null, lease: null, segments: [] }]);
	const hung = { hgetall: () => new Promise(() => {}), get: () => new Promise(() => {}), lrange: () => new Promise(() => {}) };
	const slow = await readResidents(hung, ["triage"], { boundMs: 20 });
	assert.equal(slow.unreadable, "ETIMEDOUT");
});
