import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { test } from "node:test";
import { RUN_BUDGET_TTL_MS } from "../src/run-budget-ledger.mjs";
import { RESIDENT_LEASE_RENEW_MS, RESIDENT_LEASE_TTL_MS, makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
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
	RESIDENT_ELSEWHERE_PREFIX,
	RESIDENT_ELSEWHERE_TTL_MS,
	RESIDENT_TWIN_AFTER_MS,
	parseResidentElsewhereNote,
	residentEgressLostText,
	residentElsewhereKey,
	residentElsewhereOf,
	residentTwinOf,
	residentStatusRow,
	setResidentPaused,
	writeResidentElsewhereNote,
	writeResidentStatus,
	RESIDENT_PAGE_PREFIX,
	clearResidentPage,
	readResidentPage,
	refuseResidentPage,
	residentPageKey,
	RESIDENT_RESTART_PREFIX,
	RESIDENT_RESTART_TTL_MS,
	askResidentRestart,
	parseNewLimitRow,
	parseRestartRow,
	readResidentRestart,
	readResidentRestarts,
	residentRestartKey,
	takeResidentRestart,
	writeResidentPage,
} from "../src/resident-state.mjs";
import { judgeResidentPage } from "../src/resident-page.mjs";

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

test("a status row's messages (#1266): { people } only while the entry declares them, read back as written, absent otherwise, an inner key it does not know dropped and a wrong value refused", () => {
	assert.deepEqual(residentStatusRow(status({ messages: { people: true } })).messages, { people: true });
	assert.deepEqual(residentStatusRow(status({ messages: { people: false } })).messages, { people: false }, "a pair alone: this worker still delivers");
	assert.equal("messages" in residentStatusRow(status()), false, "a worker that delivers none says nothing, the shape an older reader wrote");
	assert.equal("messages" in residentStatusRow(status({ messages: null })), false);
	assert.deepEqual(residentStatusRow(status({ messages: { people: true, items: true } })).messages, { people: true }, "a later key inside it is dropped, never refused");
	for (const messages of [{ people: "yes" }, {}, true, []]) assert.throws(() => residentStatusRow(status({ messages })), /messages must be/, JSON.stringify(messages));
	const row = residentStatusRow(status({ messages: { people: true } }));
	assert.deepEqual(parseResidentStatus(JSON.stringify(row)), row);
	assert.equal(row.v, 1, "an older reader builds the row from what it knows and drops it, so v stays 1");
});

test("a status row's egress fact: lost since its first instant, why, and the detach that left the proxy on the network, or none; a row an older worker wrote reads as none (#1152)", () => {
	const lost = { at: "2026-11-29T12:00:30.000Z", why: "grant-unreadable", detach: "blocked" };
	assert.deepEqual(residentStatusRow(status({ egress: { lost } })).egress, { lost });
	// Issue #1218: a segment's model login, kept only when present, and judged.
	assert.deepEqual(residentStatusRow(status({ login: { providers: ["anthropic"], notional: true } })).login, { providers: ["anthropic"], notional: true });
	assert.equal("login" in residentStatusRow(status()), false, "a row without one keeps the shape an older reader wrote");
	for (const login of [{ providers: [], notional: true }, { providers: ["Anthropic"], notional: true }, { providers: ["a"], notional: "yes" }, { providers: ["a"], notional: true, connection: "x" }]) assert.throws(() => residentStatusRow(status({ login })), /login must be/, JSON.stringify(login));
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

test("a status row's egressUnread: since the first check that could not read the proxy, beside a lost grant or alone, or none; a row an older worker wrote reads as none, and a top-level field or a key inside egressUnread a reader does not know is dropped, never the row (#1158)", () => {
	const since = "2026-11-29T12:00:30.000Z";
	const lost = { at: "2026-11-29T11:59:00.000Z", why: "grant-unreadable" };
	assert.deepEqual(residentStatusRow(status({ egressUnread: { since } })).egressUnread, { since });
	assert.equal(residentStatusRow(status()).egressUnread, null);
	const both = residentStatusRow(status({ egress: { lost }, egressUnread: { since } }));
	assert.deepEqual([both.egress, both.egressUnread], [{ lost }, { since }], "a lost grant stays as it was while no check reads the proxy");
	assert.deepEqual(parseResidentStatus(JSON.stringify(both)), both);
	const older = residentStatusRow(status());
	delete older.egressUnread;
	assert.equal(parseResidentStatus(JSON.stringify(older)).egressUnread, null, "an older worker's row holds no such fact");
	for (const bad of [{ since: "now" }, { at: since }, { since: null }, "since", []]) {
		assert.throws(() => residentStatusRow(status({ egressUnread: bad })), /egressUnread/, JSON.stringify(bad));
	}
	// `since` is checked and kept alone: a key a later release adds inside it is dropped by the writer and the reader,
	// never a refusal that would read the whole row as no status.
	assert.deepEqual(residentStatusRow(status({ egressUnread: { since, why: "proxy-unread" } })).egressUnread, { since });
	assert.deepEqual(parseResidentStatus(JSON.stringify({ ...both, egressUnread: { since, why: "proxy-unread", checks: 3 } })), both);
	// Why `v` stays 1: a reader builds the row from the fields it knows, so a later field is dropped and the rest is read,
	// as a reader of 5.5.0 drops this one. Inside `egress` it would have refused the whole row.
	assert.deepEqual(parseResidentStatus(JSON.stringify({ ...both, egressLater: { since } })), both);
	assert.equal(parseResidentStatus(JSON.stringify({ ...both, egress: { lost, unread: { since } } })), null);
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

const iso = (ms) => new Date(ms).toISOString();
const note = (over = {}) => ({ host: "mini2", holder: "t-old", seenMs: 5_000, at: iso(T0 + 5_000), writer: "w-1", ...over });

test("where a resident runs elsewhere, one rule for doctor, the CLI and the console: a lease another worker holds, or one whose host name two workers carry; never a status row (#1153)", () => {
	const entry = { name: "triage", worker: "mini2" };
	assert.equal(residentElsewhereOf({ entry, lease: null }), null, "no holder: it runs nowhere, which is no elsewhere");
	assert.equal(residentElsewhereOf({ entry, lease: { generation: 4, host: "mini2" } }), null, "its own worker holds it");
	assert.deepEqual(residentElsewhereOf({ entry, lease: { generation: 4, host: "mini3" } }), { host: "mini3", why: "lease", said: false });
	assert.deepEqual(residentElsewhereOf({ entry, lease: { generation: 4, host: "mini2", twin: true } }), { host: "mini2", why: "twin", said: false });
	assert.deepEqual(residentElsewhereOf({ entry, lease: { generation: 4, host: "mini3", twin: true } }), { host: "mini3", why: "lease", said: false }, "held by another name first");
	assert.equal(residentElsewhereOf({ entry: null, lease: { generation: 4, host: "mini3" } }), null, "no entry to say whose it is");
	// The holder writes the status, since it holds the lease: where it has, that status is the resident's state.
	const held = { generation: 4, host: "mini3" };
	const by = (host, at) => residentStatusRow(status({ host, at: new Date(at).toISOString() }));
	assert.equal(residentElsewhereOf({ entry, lease: held, status: by("mini3", T0) }).said, true, "the holder's own, no age judged");
	assert.equal(residentElsewhereOf({ entry, lease: held, status: by("mini3", T0), now: T0 + RESIDENT_STATUS_STALE_MS }).said, true);
	assert.equal(residentElsewhereOf({ entry, lease: held, status: by("mini3", T0), now: T0 + RESIDENT_STATUS_STALE_MS + 1 }).said, false, "past its worker's cadence: said nothing now");
	assert.equal(residentElsewhereOf({ entry, lease: held, status: by("mini2", T0), now: T0 }).said, false, "a row an earlier holder wrote");
	assert.equal(residentElsewhereOf({ entry, lease: { ...held, host: "mini2", twin: true }, status: by("mini2", T0), now: T0 }).said, true);
	// The supervisor's own word: a worker without the lease writes no status, so no row ever says it.
	assert.ok(RESIDENT_STATES.includes("elsewhere"));
	assert.throws(() => residentStatusRow(status({ state: "elsewhere" })), /elsewhere/);
	assert.equal(parseResidentStatus(JSON.stringify({ ...residentStatusRow(status()), state: "elsewhere" })), null);
});

test("the duplicate-name note: two workers carry the lease's host name only once that host's holder token has held past the lease's TTL since the noting worker first saw it, by its monotonic clock, so a restart's stale lease never reads as one (#1153)", () => {
	assert.equal(RESIDENT_TWIN_AFTER_MS, RESIDENT_LEASE_TTL_MS + RESIDENT_LEASE_RENEW_MS, "past the TTL, and one renew more");
	assert.ok(RESIDENT_ELSEWHERE_TTL_MS >= RESIDENT_TWIN_AFTER_MS + RESIDENT_LEASE_RENEW_MS && RESIDENT_ELSEWHERE_TTL_MS <= 60_000, "a short note, refreshed every tick, that outlives the judgement it carries");
	assert.equal(residentElsewhereKey("triage"), `${RESIDENT_ELSEWHERE_PREFIX}triage`);
	const lease = { generation: 4, host: "mini2", token: "t-old" };
	// A restart: its old lease lapses at most the TTL after its last renew, so the same token is never seen past it.
	assert.equal(residentTwinOf({ lease, note: note({ seenMs: RESIDENT_LEASE_TTL_MS - 1 }) }), false);
	assert.equal(residentTwinOf({ lease, note: note({ seenMs: RESIDENT_TWIN_AFTER_MS - 1 }) }), false);
	// A second live worker of that name: its holder keeps renewing the same token.
	assert.equal(residentTwinOf({ lease, note: note({ seenMs: RESIDENT_TWIN_AFTER_MS }) }), true);
	// The note's wall-clock instant is a person's to read: no step of it, either way, changes the judgement.
	assert.equal(residentTwinOf({ lease, note: note({ seenMs: RESIDENT_TWIN_AFTER_MS - 1, at: iso(T0 + 3_600_000) }) }), false);
	assert.equal(residentTwinOf({ lease, note: note({ seenMs: RESIDENT_TWIN_AFTER_MS, at: iso(T0 - 3_600_000) }) }), true);
	// The note names another holder (the restarted worker took the lease since), another host, or nothing.
	assert.equal(residentTwinOf({ lease: { ...lease, token: "t-new" }, note: note({ seenMs: 60_000 }) }), false);
	assert.equal(residentTwinOf({ lease: { ...lease, host: "mini3" }, note: note({ seenMs: 60_000 }) }), false);
	assert.equal(residentTwinOf({ lease, note: null }), false);
	assert.equal(residentTwinOf({ lease: null, note: note({ seenMs: 60_000 }) }), false);
	assert.deepEqual(parseResidentElsewhereNote(JSON.stringify({ v: 1, ...note() })), note());
	for (const bad of [{ ...note(), host: "a:b" }, { ...note(), seenMs: -1 }, { ...note(), seenMs: 1.5 }, { ...note(), holder: "" }, { ...note(), at: "now" }, { ...note(), writer: "a b" }]) assert.equal(parseResidentElsewhereNote(JSON.stringify({ v: 1, ...bad })), null, JSON.stringify(bad));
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
		await redis.del(residentLeaseKey(name), residentGenKey(name), residentStatusKey(name), residentSegmentsKey(name), residentBudgetDaysKey(name), residentElsewhereKey(name), residentPageKey(name), residentRestartKey(name));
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

test("an ask for a new limit names its day, its amount and what the day had counted, and one without any of them is none (#1906)", () => {
	const row = { by: "ops", at: "2026-12-04T10:00:00.000Z", day: "2026-12-04", micros: 4_000_000, settled: 4_000_000 };
	assert.deepEqual(parseNewLimitRow(row), row);
	for (const over of [{ day: "today" }, { micros: 0 }, { micros: 1.5 }, { settled: undefined }, { settled: 0 }, { settled: "4000000" }, { by: "" }]) assert.equal(parseNewLimitRow({ ...row, ...over }), null, JSON.stringify(over));
});

test("a restart ask is { by, at } and nothing else, its key the name rule's, and it lives 2 minutes (#1191)", () => {
	assert.equal(residentRestartKey("triage"), `${RESIDENT_RESTART_PREFIX}triage`);
	assert.throws(() => residentRestartKey("../x"), /not a resident name/);
	assert.deepEqual(parseRestartRow(JSON.stringify({ by: "ops", at: "2026-12-04T10:00:00.000Z" })), { by: "ops", at: "2026-12-04T10:00:00.000Z" });
	for (const bad of ["garbage", JSON.stringify({ by: "", at: "2026-12-04T10:00:00.000Z" }), JSON.stringify({ by: "ops", at: "today" }), JSON.stringify({ by: "a\u0007b", at: "2026-12-04T10:00:00.000Z" }), JSON.stringify(["ops"])]) assert.equal(parseRestartRow(bad), null, bad);
	// Long enough that a worker behind a stop's 30 s grace still takes it, short enough that a lapsed ask restarts nothing
	// hours later.
	assert.ok(RESIDENT_RESTART_TTL_MS >= 4 * RESIDENT_TICK_MS + 30_000 && RESIDENT_RESTART_TTL_MS <= 5 * 60_000);
});

test("live Valkey: a restart ask is set only if absent and lapses; the holder takes it behind its fence, only the ask it read (#1191)", { skip }, async () => {
	const name = await live();
	const now = () => T0;
	assert.deepEqual(await readResidentRestart(redis, name), { row: null, raw: null });
	const asked = await askResidentRestart(redis, name, { by: "ops", now });
	assert.deepEqual(asked, { ok: true, row: { by: "ops", at: "2026-11-29T12:00:00.000Z" } });
	const ttl = await redis.pttl(residentRestartKey(name));
	assert.ok(ttl > RESIDENT_RESTART_TTL_MS - 5_000 && ttl <= RESIDENT_RESTART_TTL_MS, `it lives ${RESIDENT_RESTART_TTL_MS} ms (${ttl})`);
	// A second ask while one waits is never written over it.
	assert.deepEqual(await askResidentRestart(redis, name, { by: "cli@mini2", now }), { ok: false, exists: true });
	assert.equal((await readResidentRestart(redis, name)).row.by, "ops");
	const read = await readResidentRestarts(redis, [name, "nobody-asked", "../bad"]);
	assert.equal(read.unreadable, null);
	assert.deepEqual(Object.keys(read.restarts), [name], "a name with no ask, and one that is not a name, are left out");
	const raw = read.restarts[name].raw;
	// A holder takes only the ask it read: a newer one written since is left for the next tick.
	const lease = makeResidentLease({ redis, name, host: "mini2", now: () => T0 });
	await lease.acquire();
	await redis.set(residentRestartKey(name), JSON.stringify({ by: "someone-else", at: "2026-11-29T12:00:01.000Z" }));
	assert.deepEqual(await takeResidentRestart(lease, name, raw), { ok: true, taken: false });
	assert.equal((await readResidentRestart(redis, name)).row.by, "someone-else", "the newer ask stands");
	const newer = (await readResidentRestarts(redis, [name])).restarts[name].raw;
	assert.deepEqual(await takeResidentRestart(lease, name, newer), { ok: true, taken: true });
	assert.equal(await redis.get(residentRestartKey(name)), null);
	assert.deepEqual(await takeResidentRestart(lease, name, newer), { ok: true, taken: false }, "taken once");
	// A worker that lost its lease takes nothing: the ask waits for the holder.
	assert.equal((await askResidentRestart(redis, name, { by: "ops", now })).ok, true);
	const kept = (await readResidentRestart(redis, name)).raw;
	await lease.release();
	assert.deepEqual(await takeResidentRestart(lease, name, kept), { ok: false, fenced: true });
	assert.equal(await redis.get(residentRestartKey(name)), kept);
	// A value this release cannot read is no ask.
	await redis.set(residentRestartKey(name), "garbage");
	assert.deepEqual(await readResidentRestart(redis, name), { row: null, raw: "garbage" });
	assert.deepEqual((await readResidentRestarts(redis, [name])).restarts, {});
});

test("a restart read or ask Valkey does not answer is said, never thrown (#1191)", async () => {
	const down = { set: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); }, get: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); }, mget: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); } };
	assert.deepEqual(await askResidentRestart(down, "triage", { by: "ops" }), { ok: false, unreadable: "ECONNREFUSED" });
	assert.deepEqual(await readResidentRestart(down, "triage"), { unreadable: "ECONNREFUSED" });
	assert.deepEqual(await readResidentRestarts(down, ["triage"]), { restarts: null, unreadable: "ECONNREFUSED" });
	assert.deepEqual(await readResidentRestarts(down, []), { restarts: {}, unreadable: null }, "no names, no read");
});

/** Long enough for every write of a test on a busy computer; where a test needs it gone, it deletes the lease. */
const LEASE_MS = 30_000;

test("live Valkey: the status and segment writes are fenced, kept a day and 35 days, and the list keeps the newest 20 (#1136)", { skip }, async () => {
	const name = await live();
	const lease = makeResidentLease({ redis, name, host: "mini2", ttlMs: LEASE_MS, now: () => T0 });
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
	await redis.del(residentLeaseKey(name));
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

test("live Valkey: the duplicate-name note is set-only and short, written outside the fence, and readResidents says two workers carry the holder's name only from a note naming that holder past the TTL (#1153)", { skip }, async () => {
	const name = await live();
	const holder = makeResidentLease({ redis, name, host: "mini2", token: "t-holder", now: () => T0 });
	await holder.acquire();
	// Written by a worker that holds no lease: nothing fences it.
	assert.deepEqual(await writeResidentElsewhereNote(redis, name, note({ holder: "t-holder", writer: "w-a" })), { ok: true, written: true });
	const ttl = await redis.pttl(residentElsewhereKey(name));
	assert.ok(ttl > RESIDENT_ELSEWHERE_TTL_MS - 5_000 && ttl <= RESIDENT_ELSEWHERE_TTL_MS, String(ttl));
	let read = await readResidents(redis, [name]);
	assert.deepEqual(read.residents[0].lease, { generation: 1, host: "mini2" }, "seen 5 s: a restart's stale lease looks the same, so nothing is said");
	// Its own refresh, the same holder past the TTL: two workers carry the name.
	assert.deepEqual(await writeResidentElsewhereNote(redis, name, note({ holder: "t-holder", writer: "w-a", seenMs: RESIDENT_TWIN_AFTER_MS })), { ok: true, written: true });
	read = await readResidents(redis, [name]);
	assert.deepEqual(read.residents[0].lease, { generation: 1, host: "mini2", twin: true });
	assert.equal(JSON.stringify(read).includes("t-holder"), false, "no lease token leaves the read");
	// Another worker's note is never written over: only its own refresh, or the key's end.
	assert.deepEqual(await writeResidentElsewhereNote(redis, name, note({ holder: "t-other", writer: "w-b" })), { ok: true, written: false });
	assert.equal(parseResidentElsewhereNote(await redis.get(residentElsewhereKey(name))).writer, "w-a");
	// The holder gone and another lease taken: the note names a token no lease holds.
	await holder.release();
	const next = makeResidentLease({ redis, name, host: "mini2", token: "t-next", now: () => T0 });
	await next.acquire();
	read = await readResidents(redis, [name]);
	assert.deepEqual(read.residents[0].lease, { generation: 2, host: "mini2" });
	await next.release();
});

const PAGE_TEXT = JSON.stringify({ version: 1, updatedAt: "2026-11-30T09:00:00Z", tone: "attention", summary: "Two wait on you.", blocks: [{ type: "numbers", items: [{ label: "Sorted", value: 18 }] }] });
const pageSha = (page) => createHash("sha256").update(JSON.stringify(page)).digest("hex");

test("live Valkey: a full read handed the digest and page it read before reads only the small fields while the stored digest is the same, and the page with its own digest once it moved (#1166)", { skip }, async () => {
	const name = await live();
	const lease = makeResidentLease({ redis, name, host: "mini2", ttlMs: LEASE_MS, now: () => T0 });
	await lease.acquire();
	const judged = judgeResidentPage(Buffer.from(PAGE_TEXT));
	const sha = pageSha(judged.page);
	await writeResidentPage(lease, name, { ...judged, sha, at: iso(T0) });
	const asked = [];
	const counting = new Proxy(redis, { get: (target, prop) => (prop === "hmget" ? (...a) => (asked.push(a.slice(1)), target.hmget(...a)) : typeof target[prop] === "function" ? target[prop].bind(target) : target[prop]) });
	const first = await readResidentPage(counting, name, { full: true });
	assert.deepEqual([first.sha, first.page], [sha, judged.page]);
	assert.deepEqual(asked, [["head", "readAt", "refusal", "sha"], ["page", "sha"]]);
	asked.length = 0;
	const kept = { sha: first.sha, page: first.page };
	const again = await readResidentPage(counting, name, { full: true, known: kept });
	assert.deepEqual([again.sha, again.page], [sha, judged.page]);
	assert.deepEqual(asked, [["head", "readAt", "refusal", "sha"]], "the same digest: the page is neither read nor judged");
	const changed = judgeResidentPage(Buffer.from(JSON.stringify({ ...JSON.parse(PAGE_TEXT), summary: "One waits." })));
	await writeResidentPage(lease, name, { ...changed, sha: pageSha(changed.page), at: iso(T0 + 60_000) });
	asked.length = 0;
	const moved = await readResidentPage(counting, name, { full: true, known: kept });
	assert.deepEqual([moved.sha, moved.page.summary, asked.length], [pageSha(changed.page), "One waits.", 2]);
	await lease.release();
});

test("live Valkey: the living page is written behind the fence, 35 days on each write; the same page keeps its time, a refusal keeps the last good page, and the key is deleted behind the fence (#1164)", { skip }, async () => {
	const name = await live();
	assert.equal(RESIDENT_PAGE_PREFIX, "resident:page:");
	assert.equal(residentPageKey(name), `resident:page:${name}`);
	const lease = makeResidentLease({ redis, name, host: "mini2", ttlMs: LEASE_MS, now: () => T0 });
	await lease.acquire();
	const judged = judgeResidentPage(Buffer.from(PAGE_TEXT));
	const sha = pageSha(judged.page);
	assert.deepEqual(await readResidentPage(redis, name), { absent: true });
	assert.deepEqual(await writeResidentPage(lease, name, { ...judged, sha, at: iso(T0) }), { ok: true, written: true });
	const ttl = await redis.pttl(residentPageKey(name));
	assert.ok(ttl > RESIDENT_STATE_TTL_MS - 60_000 && ttl <= RESIDENT_STATE_TTL_MS, String(ttl));
	assert.deepEqual(await readResidentPage(redis, name), { head: { tone: "attention", summary: "Two wait on you.", updatedAt: "2026-11-30T09:00:00Z", counts: { blocks: 1, numbers: 1, tables: 0, rows: 0, lists: 0, texts: 0, questions: 0 } }, readAt: iso(T0), refusal: null }, "the head and its time, never the page, unless asked");
	assert.deepEqual((await readResidentPage(redis, name, { full: true })).page, judged.page);
	// The same page again, from a worker that started again: its time is kept, so it never looks fresher than it is.
	assert.deepEqual(await writeResidentPage(lease, name, { ...judged, sha, at: iso(T0 + 600_000) }), { ok: true, written: false });
	assert.equal((await readResidentPage(redis, name)).readAt, iso(T0));
	// A refusal beside the last good page, and cleared by the next good write, even of the same page.
	assert.deepEqual(await refuseResidentPage(lease, name, { reason: "page-invalid", at: iso(T0 + 60_000) }), { ok: true });
	const refused = await readResidentPage(redis, name, { full: true });
	assert.deepEqual([refused.refusal, refused.page], [{ reason: "page-invalid", at: iso(T0 + 60_000) }, judged.page]);
	await writeResidentPage(lease, name, { ...judged, sha, at: iso(T0 + 120_000) });
	assert.equal((await readResidentPage(redis, name)).refusal, null);
	await assert.rejects(() => refuseResidentPage(lease, name, { reason: "dollar-cap", at: iso(T0) }), /closed reason/);
	// Issue #1166: a page its writer took with its questions is read back with them (the writer judged the entry's own
	// `questions`), and a head written before questions counts none.
	const asking = judgeResidentPage(Buffer.from(JSON.stringify({ ...JSON.parse(PAGE_TEXT), blocks: [{ type: "question", key: "route", cue: "input", options: "free-text", question: "Where?" }] })), { questions: true });
	await writeResidentPage(lease, name, { ...asking, sha: pageSha(asking.page), at: iso(T0 + 180_000) });
	assert.deepEqual((await readResidentPage(redis, name, { full: true })).page, asking.page);
	assert.equal((await readResidentPage(redis, name)).head.counts.questions, 1);
	await redis.hset(residentPageKey(name), "head", JSON.stringify({ tone: "ok", summary: "s", updatedAt: "2026-11-30T09:00:00Z", counts: { blocks: 0, numbers: 0, tables: 0, rows: 0, lists: 0, texts: 0 } }));
	assert.equal((await readResidentPage(redis, name)).head.counts.questions, 0);
	// A page a newer release wrote in a shape this one cannot take is not drawn as one.
	await redis.hset(residentPageKey(name), "page", JSON.stringify({ ...JSON.parse(PAGE_TEXT), blocks: [{ type: "chart" }] }));
	assert.deepEqual(await readResidentPage(redis, name, { full: true }).then((r) => [r.page, r.unknown]), [null, true]);
	// Expired and taken by another holder: the old holder's writes land nowhere, its delete included.
	await redis.del(residentLeaseKey(name));
	const next = makeResidentLease({ redis, name, host: "mini3", now: () => T0 });
	assert.equal((await next.acquire()).held, true);
	assert.deepEqual(await writeResidentPage(lease, name, { ...judged, sha: "f".repeat(64), at: iso(T0) }), { ok: false, fenced: true });
	assert.deepEqual(await clearResidentPage(lease, name), { ok: false, fenced: true });
	assert.equal(await redis.exists(residentPageKey(name)), 1);
	assert.deepEqual(await clearResidentPage(next, name), { ok: true });
	assert.equal(await redis.exists(residentPageKey(name)), 0);
	await next.release();
});

test("live Valkey: readResidents carries the page's head for the names it is asked to, and nothing of a page for the rest (#1164)", { skip }, async () => {
	const [a, b] = [await live(), await live()];
	const lease = makeResidentLease({ redis, name: a, host: "mini2", now: () => T0 });
	await lease.acquire();
	const judged = judgeResidentPage(Buffer.from(PAGE_TEXT));
	await writeResidentPage(lease, a, { ...judged, sha: pageSha(judged.page), at: iso(T0) });
	const read = await readResidents(redis, [a, b], { pageFor: [a, b] });
	assert.equal(read.residents[0].page.head.summary, "Two wait on you.");
	assert.equal("page" in read.residents[0].page, false, "the head alone");
	assert.deepEqual(read.residents[1].page, { absent: true });
	assert.equal("page" in (await readResidents(redis, [a])).residents[0], false, "not asked, not read");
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
