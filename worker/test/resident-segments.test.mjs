import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { FLOOR_COUNTERS, SETTLE_SCRIPT } from "../src/dollar-budget.mjs";
import { RESIDENT_REFUSAL_REASONS } from "../src/residents.mjs";
import { RESIDENT_BUDGET_UNREADABLE, RESIDENT_DOLLAR_CAP_REASON, RESIDENT_FLOOR_RULES, makeResidentSegments, readResidentDaySpend, residentDayCrashed, residentDayOf, residentDaySpendOf, residentModelSettlement, residentSettlement } from "../src/resident-segments.mjs";
import { RESIDENT_HOLD_BASES, RESIDENT_HOLD_STATES } from "../src/resident-records.mjs";
import { RESIDENT_BUDGET_PREFIX, addResidentBudgetDay, residentBudgetDaysKey, residentBudgetKey } from "../src/resident-state.mjs";
import { makeRunBudgetLedger } from "../src/run-budget-ledger.mjs";
import { makeResidentSupervisor } from "../src/resident-supervisor.mjs";
import { validateResidents } from "../src/residents.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// A resident's spend in segments (issue #1136, DES-RESIDENT-SUPERVISOR "Segments" and "Settlement"): the settlement's
// arithmetic, pure, on both branches, the cap and every floor counter; then the reserve, the settle, the window
// rollover, the crashed settlement and the boot walk against a real Valkey.

const R = 1_000_000;
/** A verified, metered line with every counter at 0: C 300, U 0, I 0. */
const line = (over = {}) => ({ metered: true, cost: 0.0003, costCapMicros: R, costChargedMicros: 300, unansweredBoundMicros: 0, inflightBoundMicros: 0, childProcesses: 0, calls: 1, ...Object.fromEntries(FLOOR_COUNTERS.map((k) => [k, 0])), ...over });
const settle = (over, verified = true) => residentSettlement({ tokens: line(over), reservedMicros: R, verified });

test("the per-call branch: max(C, min(R, C + U + I)), never below the metered cost (#1136)", () => {
	assert.deepEqual(settle({}), { settledMicros: 300, basis: "per-call", state: "settled", why: null });
	assert.equal(settle({ costUnanswered: 1, unansweredBoundMicros: 5_000 }).settledMicros, 5_300, "an unanswered call adds the rest of its bound");
	assert.equal(settle({ unresolved: 2, inflightBoundMicros: 7_000 }).settledMicros, 7_300, "calls in flight at the stop add their bounds");
	assert.equal(settle({ costUnanswered: 1, unansweredBoundMicros: 600_000, unresolved: 1, inflightBoundMicros: 600_000 }).settledMicros, R, "the bounds are capped at the reservation");
	assert.equal(settle({ cost: 0.0009 }).settledMicros, 900, "never below meteredMicros(cost)");
	assert.equal(settle({ unresolved: 0, inflightBoundMicros: undefined }).settledMicros, 300, "no call in flight and no I: nothing to add");
	assert.equal(settle({ costUnanswered: 0, unansweredBoundMicros: undefined }).settledMicros, 300);
});

test("a session on the Google AI Ultra plan settles its day by its calls at the Gemini API list price: the line's cost is the twin's figure, all of it notional, none of it charged (#1397)", () => {
	// The runner counts a plan call at google/<id>'s price (usage-meter.mjs NOTIONAL TWINS): $0.1365 here, in `cost` and
	// `costNotional` alike, while the cap charged nothing. The day's ledger moves by the metered cost, so the hold shrinks
	// by what the work would have cost on the Gemini API, never by pi's $0 for the plan.
	const plan = { costChargedMicros: 0, cost: 0.1365, costNotional: 0.1365 };
	assert.deepEqual(settle(plan), { settledMicros: 136_500, basis: "per-call", state: "settled", why: null });
	assert.equal(residentModelSettlement({ ref: "google-ai-ultra/gemini-4-hydrogen", settledMicros: 136_500, basis: "per-call", tokens: line(plan), usage: { v: 1, truncated: 0, models: [{ provider: "google-ai-ultra", model: "gemini-4-hydrogen", calls: 1, cost: 0.1365 }] } }), 136_500, "its model's window too, were one set");
	// Before the twin a plan call settled at 0, and the hold bounded none of them.
	assert.equal(settle({ costChargedMicros: 0, cost: 0, costNotional: 0 }).settledMicros, 0);
});

test("the reservation branch: no verified line is settled-crashed at R, and so is a line that is not metered or ran under a wider cap (#1136)", () => {
	const crashed = { settledMicros: R, basis: "reservation", state: "settled-crashed", why: "unverified" };
	assert.deepEqual(settle({}, false), crashed);
	assert.deepEqual(residentSettlement({ tokens: null, reservedMicros: R, verified: true }), crashed);
	assert.deepEqual(settle({ metered: false }), crashed);
	assert.deepEqual(settle({ costCapMicros: R + 1 }), crashed, "a cap wider than the reservation was not bounded by it");
	assert.deepEqual(settle({ costCapMicros: undefined }), crashed);
	assert.deepEqual(settle({ costChargedMicros: undefined }), { settledMicros: R, basis: "reservation", state: "settled", why: "no-charge" }, "a line without C settles at R");
	assert.deepEqual(settle({ cost: "x" }), { settledMicros: R, basis: "reservation", state: "settled", why: "cost-unread" });
	assert.throws(() => residentSettlement({ tokens: line(), reservedMicros: -1, verified: true }), /reservedMicros/);
});

test("a rule for every FLOOR_COUNTERS member, each on both sides, and an absent counter means unknown, never 0 (#1136)", () => {
	assert.deepEqual(Object.keys(RESIDENT_FLOOR_RULES).sort(), [...FLOOR_COUNTERS].sort(), "every counter has its resident rule");
	// unresolved: through I, R when I is absent and the counter is above 0.
	assert.equal(settle({ unresolved: 1, inflightBoundMicros: 50 }).settledMicros, 350);
	assert.equal(settle({ unresolved: 1, inflightBoundMicros: undefined }).why, "unresolved");
	// unpriced: through C, R with child processes or when the line cannot say how many.
	assert.equal(settle({ unpriced: 1, costChargedMicros: 502 }).settledMicros, 502, "a failed classify was charged its whole bound in C");
	assert.equal(settle({ unpriced: 1, childProcesses: 1 }).settledMicros, R);
	assert.equal(settle({ unpriced: 1, childProcesses: undefined }).why, "unpriced");
	// boundExceeded and longContext: C stands, even above R.
	assert.deepEqual(settle({ boundExceeded: 1, costChargedMicros: 1_200_000, cost: 1.1 }), { settledMicros: 1_200_000, basis: "per-call", state: "settled", why: null });
	assert.equal(settle({ longContext: 1, costChargedMicros: 1_500_000, cost: 1 }).settledMicros, 1_500_000);
	// costUnjudged and unmeteredChildren: R.
	assert.equal(settle({ costUnjudged: 1 }).why, "costUnjudged");
	assert.equal(settle({ unmeteredChildren: 1 }).settledMicros, R);
	// costUnanswered: C + U, R when U is absent.
	assert.equal(settle({ costUnanswered: 2, unansweredBoundMicros: 40 }).settledMicros, 340);
	assert.equal(settle({ costUnanswered: 1, unansweredBoundMicros: undefined }).why, "costUnanswered");
	// costUnreported: C, R with child processes.
	assert.equal(settle({ costUnreported: 1, costChargedMicros: 800 }).settledMicros, 800);
	assert.equal(settle({ costUnreported: 1, childProcesses: 2 }).why, "costUnreported");
	for (const key of FLOOR_COUNTERS) {
		assert.equal(settle({ [key]: undefined }).why, key, `${key} absent`);
		assert.equal(settle({ [key]: -1 }).settledMicros, R, `${key} not a count`);
	}
	// R never undercuts what was charged: a floored line with C above R keeps C.
	assert.equal(settle({ costUnjudged: 1, boundExceeded: 1, costChargedMicros: 1_300_000, cost: 1.2 }).settledMicros, 1_300_000);
	assert.ok(RESIDENT_HOLD_BASES.includes("per-call") && RESIDENT_HOLD_BASES.includes("reservation") && RESIDENT_HOLD_STATES.includes("settled-crashed"));
});

test("a model window on the per-call branch: its own rows plus U, I and the part of C the rows do not carry, never above the segment's settlement (#1136)", () => {
	const tokens = line({ costChargedMicros: 1_000, cost: 0.0008, unansweredBoundMicros: 30, inflightBoundMicros: 20 });
	const usage = { truncated: 0, models: [{ provider: "openrouter", model: "nace-ai/drex-max-v2", cost: 0.0005 }, { provider: "anthropic", model: "claude-sonnet-5-5", cost: 0.0003 }] };
	// drex: 500 own + 30 + 20 + (1000 - 800).
	assert.equal(residentModelSettlement({ ref: "openrouter/nace-ai/drex-max-v2", settledMicros: 1_050, basis: "per-call", tokens, usage }), 750);
	assert.equal(residentModelSettlement({ ref: "anthropic/claude-sonnet-5-5", settledMicros: 1_050, basis: "per-call", tokens, usage }), 550);
	assert.equal(residentModelSettlement({ ref: "anthropic/claude-sonnet-5-5", settledMicros: 400, basis: "per-call", tokens, usage }), 400, "never above the segment's settlement");
	assert.equal(residentModelSettlement({ ref: "x/y", settledMicros: R, basis: "reservation", tokens, usage }), R, "the reservation branch keeps the segment's settlement");
	assert.equal(residentModelSettlement({ ref: "anthropic/claude-sonnet-5-5", settledMicros: 1_050, basis: "per-call", tokens, usage: { ...usage, truncated: 1 } }), 1_050, "folded rows cannot split");
	assert.equal(residentModelSettlement({ ref: "anthropic/claude-sonnet-5-5", settledMicros: 1_050, basis: "per-call", tokens, usage: null }), 1_050, "no ledger while calls were made");
	assert.equal(residentModelSettlement({ ref: "anthropic/claude-sonnet-5-5", settledMicros: 1_050, basis: "per-call", tokens, usage: { truncated: 0, models: [...usage.models, { provider: "other", model: "other", cost: 0.0001 }] } }), 1_050);
});

test("a day's spend from its ledger: held at its reservation, settled at what it settled, crashed at its reservation, released at nothing, an unreadable amount unknown (#1136)", () => {
	assert.deepEqual(residentDaySpendOf({ absent: true }), { settledMicros: 0, heldMicros: 0, crashedMicros: 0 });
	assert.deepEqual(residentDaySpendOf({ holds: [{ seq: 1, state: "settled", amountMicros: 900, settledMicros: 300 }, { seq: 2, state: "settled-crashed", amountMicros: 700 }, { seq: 3, state: "released", amountMicros: 600 }, { seq: 4, state: "held", amountMicros: 500 }, { seq: 5, state: "settled", amountMicros: 400 }] }), { settledMicros: 300 + 700 + 400, heldMicros: 500, crashedMicros: 700 });
	assert.deepEqual(residentDaySpendOf({ holds: [{ seq: 1, state: "held", amountMicros: null }] }), { unknown: true });
	assert.equal(residentDayOf(Date.parse("2026-11-29T23:59:59.999Z")), "2026-11-29");
	assert.equal(residentDayOf(Date.parse("2026-11-30T00:00:00.000Z")), "2026-11-30");
	for (const reason of [RESIDENT_DOLLAR_CAP_REASON, RESIDENT_BUDGET_UNREADABLE]) assert.ok(RESIDENT_REFUSAL_REASONS.includes(reason), reason);
});

test("a day gone to a crash is told apart from a day used up, and from one with something left or still held (#1889)", () => {
	const H = 4_000_000;
	const day = (over) => ({ day: "2026-11-29", settledMicros: H, heldMicros: 0, crashedMicros: 3_000_000, spent: false, ...over });
	assert.equal(residentDayCrashed(day(), H), true);
	assert.equal(residentDayCrashed(day({ spent: true }), H), false, "used up after an earlier crash");
	assert.equal(residentDayCrashed(day({ crashedMicros: 0 }), H), false);
	assert.equal(residentDayCrashed(day({ settledMicros: 3_000_000 }), H), false, "some of it is left: the next segment has its key");
	assert.equal(residentDayCrashed(day({ settledMicros: 3_000_000, heldMicros: 1_000_000 }), H), false, "a segment holds its key");
	for (const unread of [null, undefined, { day: "2026-11-29", unreadable: "ETIMEDOUT" }, { day: "2026-11-29", unknown: true, spent: false }]) assert.equal(residentDayCrashed(unread, H), false);
});

// ── live Valkey ──────────────────────────────────────────────────────────────────────────────────────────────────────

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-segments tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the ledger's scripts need real Valkey";
let redis;
const touched = new Set();
async function live() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		// Database 0 is the suite's shared never-flushed database: every name and window prefix here is unique, and every key
		// written is removed after.
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	return redis;
}
test.after(async () => {
	if (!redis) return;
	if (touched.size > 0) await redis.del(...touched);
	await redis.quit();
});

const T = Date.parse("2026-11-29T10:00:00.000Z");
/** One resident with its own scope and model window prefixes, so no other test's counter is ever read or written. */
function resident({ holdMicros = 4_000_000, dayCap = 10_000_000, modelCap = 10_000_000 } = {}) {
	const tag = randomBytes(8).toString("hex");
	const name = `r${tag}`;
	const scope = { scope: `/srv/${name}`, keyPrefix: `budget:usd:s:${tag}`, caps: { day: dayCap, week: null, month: null } };
	const model = { ref: "openrouter/nace-ai/drex-max-v2", keyPrefix: `budget:usd:mdl:${tag}`, caps: { day: modelCap, week: null, month: null } };
	const entry = { name, dayHoldMicros: holdMicros, models: ["openrouter/nace-ai/drex-max-v2"] };
	const days = ["2026-11-29", "2026-11-30"];
	for (const d of days) {
		touched.add(residentBudgetKey(name, d));
		touched.add(`${scope.keyPrefix}:${d}`);
		touched.add(`${model.keyPrefix}:${d}`);
	}
	touched.add(residentBudgetDaysKey(name));
	return { name, entry, scope, model, dollarInputs: () => ({ caps: null, scope, project: null, other: null, models: [model] }) };
}
const verifiedLine = (over = {}) => ({ line: { event: "exit", code: 143, tokens: { total: 10, ...line({ costCapMicros: over.costCapMicros ?? 4_000_000, ...over }) }, usage: { v: 1, truncated: 0, models: [{ provider: "openrouter", model: "nace-ai/drex-max-v2", calls: 1, input: 1, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 1, cost: 0.0003 }] } }, verified: true });
const num = async (key) => Number((await redis.get(key)) ?? 0);
/** A model-side entry of `name`, as the loader gives it, for a supervisor over the live segments. */
const validEntry = (name) => validateResidents({ [name]: { purpose: "triage the inbox", image: `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`, command: "/triage", folder: `/srv/${name}`, worker: "mini2", venue: "local", heartbeat: false, models: ["openrouter/nace-ai/drex-max-v2"], dayHoldUsd: "4", secrets: { OPENROUTER_API_KEY: "op://vault/openrouter" } } }, "triggers.json")[name];
/** A container handle the test ends by hand (`finish(code, line)`), its line verified. */
function handleOf() {
	let resolve;
	const done = new Promise((r) => (resolve = r));
	return { done, kill() {}, finish: (code, line) => resolve({ code, line, verified: true, error: null }) };
}

test("live Valkey: a reserve before the start records the hold in the resident's own day hash, lists the day and charges the job's windows; a per-call settlement moves each window to its own share (#1136)", { skip }, async () => {
	await live();
	const r = resident();
	const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T });
	const opened = await segs.open(r.entry, T);
	assert.equal(opened.cap, 4_000_000, "the whole day hold, nothing spent yet");
	assert.equal(opened.hold.seq, 1);
	assert.deepEqual(await redis.hgetall(residentBudgetKey(r.name, "2026-11-29")).then((h) => [h.s1, JSON.parse(h.h1).amountMicros]), ["held", 4_000_000], "resident:budget:<name>:<day>, never run:budget:");
	assert.deepEqual(await redis.smembers(residentBudgetDaysKey(r.name)), ["2026-11-29"]);
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 4_000_000, "the scoped row is charged like a job's");
	assert.equal(await num(`${r.model.keyPrefix}:2026-11-29`), 4_000_000, "and the model row");
	const out = await segs.settle(r.name, opened.hold, verifiedLine({ costChargedMicros: 300, costUnanswered: 1, unansweredBoundMicros: 2_000 }));
	assert.deepEqual([out.settledMicros, out.basis, out.state], [2_300, "per-call", "settled"]);
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 2_300);
	assert.equal(await num(`${r.model.keyPrefix}:2026-11-29`), 2_300, "300 own + 2000 unanswered");
	assert.equal((await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"))).c1, "2300", "the settled amount is recorded by the call that moved the hold");
	assert.deepEqual(await redis.smembers(residentBudgetDaysKey(r.name)), [], "a day with nothing held is unlisted");
	// The next segment of the same day reserves the day hold less what the first settled.
	const second = await segs.open(r.entry, T + 60_000);
	assert.equal(second.cap, 4_000_000 - 2_300);
	assert.equal(second.hold.seq, 2);
	assert.equal(second.todayMicros, 4_000_000);
});

test("live Valkey: window rollover with an injected clock: a segment opened at 23:59:59 UTC settles into its own day, and the next day reserves its whole hold (#1136)", { skip }, async () => {
	await live();
	const r = resident();
	const late = Date.parse("2026-11-29T23:59:59.000Z");
	const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => late });
	const opened = await segs.open(r.entry, late);
	const out = await segs.settle(r.name, opened.hold, verifiedLine({ costChargedMicros: 900 }));
	assert.equal(out.day, "2026-11-29");
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 900, "into the keys captured at the reserve");
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-30`), 0, "nothing in the next day's window");
	const morning = Date.parse("2026-11-30T00:00:05.000Z");
	const next = await segs.open(r.entry, morning);
	assert.equal(next.cap, 4_000_000, "a new UTC day opens a new day hold");
	assert.equal(next.hold.day, "2026-11-30");
	assert.equal(next.hold.seq, 1, "each day's hash numbers its own containers");
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-30`), 4_000_000);
});

test("live Valkey: no verified line settles at the reservation as settled-crashed, every window keeping it; the boot walk floors every hold still held on a listed day (#1136)", { skip }, async () => {
	await live();
	const r = resident();
	const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T });
	const a = await segs.open(r.entry, T);
	const crashed = await segs.settle(r.name, a.hold, null);
	assert.deepEqual([crashed.settledMicros, crashed.basis, crashed.state], [4_000_000, "reservation", "settled-crashed"]);
	assert.equal((await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"))).s1, "settled-crashed", "the ledger's own state, by settleCrashed");
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 4_000_000, "bookkeeping only: the window keeps the whole reservation");
	const keyless = await segs.open(r.entry, T + 1);
	assert.deepEqual(keyless, { keyless: true, todayMicros: 4_000_000 }, "nothing left of the day hold: a keyless start, nothing reserved");
	// A worker that died before settling, on two days: the next holder's walk floors both.
	const r2 = resident();
	const segs2 = makeResidentSegments({ redis, dollarInputs: r2.dollarInputs, now: () => T });
	const d1 = await segs2.open(r2.entry, T);
	const d2 = await segs2.open({ ...r2.entry }, Date.parse("2026-11-30T09:00:00.000Z"));
	assert.equal(d2.hold.day, "2026-11-30");
	assert.deepEqual(await redis.smembers(residentBudgetDaysKey(r2.name)), ["2026-11-30"], "the earlier day's leftover was floored by the next reserve, and that day unlisted once nothing was held");
	// A hold left held on an earlier day by a holder that died before 00:00 UTC, listed beside today's.
	const ledger = makeRunBudgetLedger({ redis, keyPrefix: RESIDENT_BUDGET_PREFIX, now: () => T });
	touched.add(residentBudgetKey(r2.name, "2026-11-28"));
	await ledger.nextSeq(`${r2.name}:2026-11-28`);
	await ledger.reserveHold(`${r2.name}:2026-11-28`, 1, { ledgers: [], amountMicros: 5, now: new Date(T) });
	await addResidentBudgetDay(redis, r2.name, "2026-11-28");
	const walked = await segs2.walk(r2.name);
	assert.deepEqual(walked.settled.map((s) => s.day), ["2026-11-28", "2026-11-30"], "every listed day's held hold is floored by the walk, today's included");
	assert.equal((await redis.hgetall(residentBudgetKey(r2.name, "2026-11-28"))).s1, "settled-crashed");
	assert.equal((await redis.hgetall(residentBudgetKey(r2.name, "2026-11-29"))).s1, "settled-crashed", "the first day's, floored before the second reserve");
	assert.equal((await redis.hgetall(residentBudgetKey(r2.name, "2026-11-30"))).s1, "settled-crashed");
	assert.deepEqual(await redis.smembers(residentBudgetDaysKey(r2.name)), [], "and every day is unlisted");
	assert.equal(d1.hold.seq, 1);
	// A late settlement of a hold the walk floored moves nothing and reads as it was finished.
	const late = await segs2.settle(r2.name, d2.hold, verifiedLine({ costChargedMicros: 10 }));
	assert.deepEqual([late.settledMicros, late.basis, late.state], [d2.hold.reservedMicros, "reservation", "settled-crashed"]);
});

test("live Valkey: settleCrashed floors only the earlier held seqs of one day; a release gives a hold back whole; a full window refuses the reserve with dollar-cap (#1136)", { skip }, async () => {
	await live();
	const r = resident({ holdMicros: 3_000_000 });
	const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T });
	const a = await segs.open(r.entry, T);
	await segs.release(r.name, a.hold);
	assert.equal((await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"))).s1, "released");
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 0, "given back whole");
	const b = await segs.open(r.entry, T + 1);
	assert.equal(b.cap, 3_000_000, "a released hold counts nothing against the day");
	// Two holds left held by hand (a seq above b's), then floored below b's own seq + 1.
	assert.deepEqual(await segs.settleCrashed(r.name, "2026-11-29", b.hold.seq), { settled: [] }, "nothing held below it");
	assert.deepEqual(await segs.settleCrashed(r.name, "2026-11-29", b.hold.seq + 1), { settled: [b.hold.seq] });
	const tight = resident({ dayCap: 1_000_000 });
	const capped = makeResidentSegments({ redis, dollarInputs: tight.dollarInputs, now: () => T });
	assert.deepEqual(await capped.open(tight.entry, T), { refused: "dollar-cap" }, "a window that would go over refuses, and gives every key back");
	assert.equal(await num(`${tight.scope.keyPrefix}:2026-11-29`), 0);
	assert.deepEqual(await redis.smembers(residentBudgetDaysKey(tight.name)), []);
});

/**
 * `redis` seen through a watch: `check(label)` runs before and after every command `open` sends, as a worker that died
 * just before or just after it would leave Valkey (issue #1149).
 */
function watched(check) {
	let n = 0;
	return new Proxy(redis, {
		get(target, prop) {
			const value = Reflect.get(target, prop, target);
			if (typeof value !== "function") return value;
			return async (...args) => {
				const k = ++n;
				await check(`before ${k} ${String(prop)}`);
				const out = await value.apply(target, args);
				await check(`after ${k} ${String(prop)}`);
				return out;
			};
		},
	});
}
/** What the held holds of `name`'s day name, in micro-dollars: every settle path starts from one. */
async function heldOn(name, day) {
	const hash = await redis.hgetall(residentBudgetKey(name, day));
	return Object.keys(hash).filter((f) => /^s\d+$/.test(f) && hash[f] === "held").reduce((sum, f) => sum + JSON.parse(hash[`h${f.slice(1)}`]).amountMicros, 0);
}

test("live Valkey: a reserve stopped at any command leaves each window holding exactly what the day's held records name (#1149)", { skip }, async () => {
	await live();
	const r = resident();
	const windows = [`${r.scope.keyPrefix}:2026-11-29`, `${r.model.keyPrefix}:2026-11-29`];
	const gaps = [];
	const check = async (at) => {
		const held = await heldOn(r.name, "2026-11-29");
		for (const key of windows) {
			const counted = await num(key);
			if (counted !== held) gaps.push(`${at}: a window holds ${counted}, the held records ${held}`);
		}
	};
	const segs = makeResidentSegments({ redis: watched(check), dollarInputs: r.dollarInputs, now: () => T });
	const opened = await segs.open(r.entry, T);
	assert.equal(opened.cap, 4_000_000);
	assert.deepEqual(gaps, [], "a worker that died there would leave a reservation no record names, which nothing settles");
});

/**
 * `redis` with the reserve script's reply handled by `how` (issue #1149): "lost" runs it and answers after the bound, as a
 * Valkey that ran the command and answered late; "unsent" rejects it without sending it. `releaseHangs`: the ledger's
 * release that follows is never sent and never answers. Every other command goes through.
 */
function lossy(how, { releaseHangs = false } = {}) {
	return new Proxy(redis, {
		get(target, prop) {
			const value = Reflect.get(target, prop, target);
			if (prop !== "eval") return typeof value === "function" ? value.bind(target) : value;
			return async (...args) => {
				const reserve = String(args[0]).includes("HEXISTS") && String(args[0]).includes("INCRBY");
				if (reserve && how === "unsent") throw Object.assign(new Error("connection reset"), { code: "ECONNRESET" });
				if (reserve && how === "lost") {
					const out = await target.eval(...args);
					await new Promise((resolve) => setTimeout(resolve, 600));
					return out;
				}
				if (releaseHangs && args.includes("released")) return new Promise(() => {});
				return target.eval(...args);
			};
		},
	});
}

test("live Valkey: an open whose reserve did not answer within the bound releases through the ledger: windows given back if it ran, untouched if it did not (#1149)", { skip, timeout: 10_000 }, async () => {
	await live();
	for (const how of ["lost", "unsent"]) {
		const r = resident();
		// Spend the windows already hold, another reservation's, which no give-back of this open's may touch.
		await redis.set(`${r.scope.keyPrefix}:2026-11-29`, "1000000");
		await redis.set(`${r.model.keyPrefix}:2026-11-29`, "1000000");
		const logged = [];
		const segs = makeResidentSegments({ redis: lossy(how), dollarInputs: r.dollarInputs, now: () => T, boundMs: 200, log: (event, fields) => logged.push([event, fields]) });
		assert.deepEqual(await segs.open(r.entry, T), { refused: "budget-unreadable" }, how);
		assert.deepEqual(logged.find(([event]) => event === "resident_reserve_unreadable")?.[1], { name: r.name, op: "reserve", code: how === "lost" ? "ETIMEDOUT" : "ECONNRESET" });
		assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 1_000_000, `${how}: the scoped window as it was`);
		assert.equal(await num(`${r.model.keyPrefix}:2026-11-29`), 1_000_000, `${how}: and the model window`);
		assert.equal((await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"))).s1 ?? null, how === "lost" ? "released" : null, "the script ran and its release moved it, or it never ran");
		// The next open reserves the whole hold: nothing of the failed one counts against the day.
		const next = await makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T }).open(r.entry, T + 1);
		assert.deepEqual([next.cap, next.hold.seq], [4_000_000, 2], how);
		assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 5_000_000);
	}
});

test("live Valkey: a hold wider than its record carries is refused by its own word, dollar-windows-too-many, with nothing reserved and the day unlisted, never as Valkey not answering (#1163)", { skip, timeout: 10_000 }, async () => {
	await live();
	const r = resident();
	const every = { day: 9_000_000, week: 9_000_000, month: 9_000_000 };
	// More model rows than a resident can hold (six at most): only a ledger kind added later could reach this many windows.
	const models = Array.from({ length: 20 }, (_, i) => ({ ref: `openrouter/m${i}`, keyPrefix: `budget:usd:mdl:${randomBytes(8).toString("hex")}`, caps: every }));
	const logged = [];
	const segs = makeResidentSegments({ redis, dollarInputs: () => ({ caps: null, scope: { ...r.scope, caps: every }, project: null, other: null, models }), now: () => T, log: (event, fields) => logged.push([event, fields]) });
	assert.deepEqual(await segs.open(r.entry, T), { refused: "dollar-windows-too-many" });
	assert.ok(RESIDENT_REFUSAL_REASONS.includes("dollar-windows-too-many"));
	assert.deepEqual(logged.find(([event]) => event === "resident_reserve_too_wide")?.[1], { name: r.name, windows: 63 });
	assert.equal(logged.some(([event]) => event === "resident_reserve_unreadable"), false, "not read as Valkey failing");
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 0, "nothing reserved");
	assert.equal((await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"))).s1, undefined, "nothing recorded");
	assert.deepEqual(await redis.smembers(residentBudgetDaysKey(r.name)), [], "and the day is not left listed");
});

test("live Valkey: a reserve and its release that both go unanswered leave the hold held and listed, and the next open floors it, the record naming what the windows keep (#1149)", { skip, timeout: 10_000 }, async () => {
	await live();
	const r = resident();
	const segs = makeResidentSegments({ redis: lossy("lost", { releaseHangs: true }), dollarInputs: r.dollarInputs, now: () => T, boundMs: 200 });
	assert.deepEqual(await segs.open(r.entry, T), { refused: "budget-unreadable" });
	assert.equal(await heldOn(r.name, "2026-11-29"), 4_000_000, "recorded with the reserve");
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 4_000_000, "never given back without a moved release");
	assert.deepEqual(await redis.smembers(residentBudgetDaysKey(r.name)), ["2026-11-29"], "listed, so the walk or the next open finds it");
	const next = await makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T }).open(r.entry, T + 1);
	assert.deepEqual(next, { keyless: true, todayMicros: 4_000_000 }, "floored at its reservation, which the windows hold: the day is used up");
	assert.equal((await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"))).s1, "settled-crashed");
});

/**
 * Issue #1156: `redis` with every window settlement of its own (`SETTLE_SCRIPT`, one key a call) failing, as a worker that
 * died after the ledger moved a hold and before it gave the windows back. Every other command goes through.
 */
function diesBeforeTheWindows() {
	return new Proxy(redis, {
		get(target, prop) {
			const value = Reflect.get(target, prop, target);
			if (prop !== "eval") return typeof value === "function" ? value.bind(target) : value;
			return async (...args) => {
				if (args[0] === SETTLE_SCRIPT) throw Object.assign(new Error("the worker is gone"), { code: "ECONNRESET" });
				return target.eval(...args);
			};
		},
	});
}

test("live Valkey: a release or a settle moves its hold and its windows in one step, so no worker gone between two steps leaves a finished hold whose windows keep the reservation (#1156)", { skip }, async () => {
	await live();
	const r = resident();
	const opened = await makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T }).open(r.entry, T);
	await makeResidentSegments({ redis: diesBeforeTheWindows(), dollarInputs: r.dollarInputs, now: () => T }).release(r.name, opened.hold);
	assert.deepEqual([(await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"))).s1, await num(`${r.scope.keyPrefix}:2026-11-29`), await num(`${r.model.keyPrefix}:2026-11-29`)], ["released", 0, 0], "released, and given back with it");
	const q = resident();
	const held = await makeResidentSegments({ redis, dollarInputs: q.dollarInputs, now: () => T }).open(q.entry, T);
	const out = await makeResidentSegments({ redis: diesBeforeTheWindows(), dollarInputs: q.dollarInputs, now: () => T }).settle(q.name, held.hold, verifiedLine({ costChargedMicros: 300, costUnanswered: 1, unansweredBoundMicros: 2_000 }));
	assert.deepEqual([out.settledMicros, out.state], [2_300, "settled"]);
	assert.deepEqual([(await redis.hgetall(residentBudgetKey(q.name, "2026-11-29"))).c1, await num(`${q.scope.keyPrefix}:2026-11-29`), await num(`${q.model.keyPrefix}:2026-11-29`)], ["2300", 2_300, 2_300], "settled, and each window moved to its share with it");
});

test("live Valkey: a segment's model window settles to that model's own share of the line, the folder's window to the segment's settlement, in the one script (#1156)", { skip }, async () => {
	await live();
	const r = resident();
	const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T });
	const opened = await segs.open(r.entry, T);
	// C 1000 and a metered cost of 1000: the segment settles at 1000, of which the line's rows give drex-max 400.
	const row = (provider, model, cost) => ({ provider, model, calls: 1, input: 1, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 1, cost });
	const out = await segs.settle(r.name, opened.hold, { line: { event: "exit", code: 143, tokens: { total: 10, ...line({ costCapMicros: 4_000_000, costChargedMicros: 1_000, cost: 0.001 }) }, usage: { v: 1, truncated: 0, models: [row("openrouter", "nace-ai/drex-max-v2", 0.0004), row("anthropic", "claude-sonnet-5-5", 0.0006)] } }, verified: true });
	assert.deepEqual([out.settledMicros, out.basis, out.state], [1_000, "per-call", "settled"]);
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 1_000, "the folder's window: the segment's settlement");
	assert.equal(await num(`${r.model.keyPrefix}:2026-11-29`), 400, "the model's window: its own row, never the segment's whole settlement");
});

/**
 * Issue #1156: `redis` whose ledger release (a call naming "released") is held unsent until `send()`: the bounded client
 * gives up on it first, as on a Valkey that answers past the bound, and `send()` then runs it late.
 */
function lateRelease() {
	let held = null;
	const proxy = new Proxy(redis, {
		get(target, prop) {
			const value = Reflect.get(target, prop, target);
			if (prop !== "eval") return typeof value === "function" ? value.bind(target) : value;
			return (...args) => (args.includes("released") ? new Promise((resolve, reject) => (held = () => target.eval(...args).then(resolve, reject))) : target.eval(...args));
		},
	});
	return { proxy, send: () => held() };
}

test("live Valkey: a resident's release whose reply is lost under the bound and that runs later comes out even, the hold released and its windows given back together (#1156)", { skip, timeout: 10_000 }, async () => {
	await live();
	const r = resident();
	const opened = await makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T }).open(r.entry, T);
	const late = lateRelease();
	await makeResidentSegments({ redis: late.proxy, dollarInputs: r.dollarInputs, now: () => T, boundMs: 5 }).release(r.name, opened.hold);
	const windows = async () => [(await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"))).s1, await num(`${r.scope.keyPrefix}:2026-11-29`), await num(`${r.model.keyPrefix}:2026-11-29`)];
	assert.deepEqual(await windows(), ["held", 4_000_000, 4_000_000], "not run yet: held, and the windows hold it, for the walk to floor");
	await late.send();
	assert.deepEqual(await windows(), ["released", 0, 0], "run late: released, and given back in the same step");
});

test("a Valkey that does not answer: every call is bounded, so a reserve is a refused start (budget-unreadable) and a settle leaves the hold held, logged, never a hang or a throw (#1136)", { timeout: 5_000 }, async () => {
	// A client whose every command waits for ever, as the worker's own client does against an unreachable server
	// (`maxRetriesPerRequest: null`, the offline queue).
	const never = () => new Promise(() => {});
	const down = { eval: never, hgetall: never, smembers: never, srem: never, incrby: never, expire: never, decrby: never, del: never };
	const logged = [];
	const segs = makeResidentSegments({ redis: down, now: () => T, boundMs: 30, log: (event, fields) => logged.push([event, fields]) });
	const began = performance.now();
	assert.deepEqual(await segs.open({ name: "triage", dayHoldMicros: 1_000 }, T), { refused: "budget-unreadable" });
	assert.deepEqual(logged.find(([event]) => event === "resident_reserve_unreadable"), ["resident_reserve_unreadable", { name: "triage", op: "seq", code: "ETIMEDOUT" }]);
	assert.deepEqual(await segs.walk("triage"), { error: "ETIMEDOUT" }, "the walk says it could not, and the start is refused budget-unreadable");
	const hold = { day: "2026-11-29", seq: 3, reservedMicros: 1_000, dollarHold: { amountMicros: 1_000, keys: [], ledgers: [] }, jobCost: [], models: [] };
	const out = await segs.settle("triage", hold, { line: { event: "exit", code: 143, tokens: { total: 1, ...line({ costCapMicros: 1_000 }) } }, verified: true });
	assert.deepEqual([out.settledMicros, out.basis, out.state, out.todayMicros], [null, null, "held", null], "left held, for the walk or the next open to floor");
	assert.ok(logged.some(([event, fields]) => event === "run_budget_ledger_error" && fields.op === "settleHold" && fields.code === "ETIMEDOUT"), "the settle that did not answer is logged");
	assert.deepEqual(logged.find(([event]) => event === "resident_segment_settled")?.[1].state, "held");
	assert.ok(performance.now() - began < 2_000, "each call gave up at its bound");
	// A rejection at once is the same refusal.
	const refusing = { eval: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); }, hgetall: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); }, smembers: async () => [], srem: async () => 0 };
	assert.deepEqual(await makeResidentSegments({ redis: refusing, now: () => T }).open({ name: "triage", dayHoldMicros: 1_000 }, T), { refused: "budget-unreadable" });
	assert.deepEqual(await makeResidentSegments({ redis: refusing, now: () => T }).walk("triage"), { settled: [] }, "no listed day, nothing to floor");
});

test("live Valkey: a settle that ended on a spent hold marks its day, and every later reserve of that day is keyless, a fresh supervisor's and fresh segments' included; the next day reserves its whole hold with its keys (#1136)", { skip }, async () => {
	await live();
	const r = resident();
	const day = "2026-11-29";
	// The spent segment: C 3,950,000 of a 4,000,000 hold, a call of bound 100,000 refused. Without the mark the next
	// reserve would hold 50,000 and hand the key back.
	const spentLine = { event: "exit", code: 2, reason: "resident-hold-spent", why: "over-cap", tokens: { total: 10, ...line({ costCapMicros: 4_000_000, costChargedMicros: 3_950_000, cost: 3.95, costRefused: 1 }) } };
	const runs = [];
	const supervisorAt = (t) => {
		const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => t });
		const handles = [];
		const sup = makeResidentSupervisor({
			entries: () => ({ [r.name]: { ...validEntry(r.name), dayHoldMicros: r.entry.dayHoldMicros } }),
			workerName: "mini2",
			venues: { local: { options: async () => ({}), run: (args) => (runs.push({ t, maxCostMicros: args.maxCostMicros, keys: args.keys, keyless: args.keyless === true, sessionModel: args.sessionModel }), handles.push(handleOf()), handles.at(-1)), stop: async () => ({}), listContainers: async () => [], listNetworks: async () => [] } },
			leaseFor: () => ({ acquire: async () => ({ held: true, value: "1:mini2:u", generation: 1 }), renew: async () => ({ ok: true }), release: async () => ({ ok: true }), heldFor: () => true, generation: () => 1, value: () => "1:mini2:u" }),
			state: { readPauses: async () => ({ pauses: {}, unreadable: null }), writeStatus: async () => ({ ok: true }), pushSegment: async () => ({ ok: true }), setPaused: async () => ({ ok: true }) },
			egress: { armed: true, ready: async () => ({ ok: true }), open: async () => ({ ok: true }), close: async () => {}, reattach: async () => ({ ok: true }) },
			records: { open: () => ({ segment: 1 }), close: () => {}, current: () => null, read: () => null, discard: () => true },
			audit: { append: () => {} },
			isPaused: async () => false,
			withdraw: async () => {},
			spend: segs,
			models: { prepare: async (entry, { keys }) => ({ keys: keys ? { OPENROUTER_API_KEY: "sk-test-live" } : {}, names: keys ? ["OPENROUTER_API_KEY"] : [], sessionModel: null, modelsFile: null }) },
			residentsDir: tempDir("resident-spent-"),
			maxTurns: 30,
			now: () => t,
			timers: { setInterval: () => null, clearInterval: () => {} },
		});
		return { sup, handles };
	};
	const first = supervisorAt(T);
	await first.sup.boot();
	assert.deepEqual([runs[0].maxCostMicros, runs[0].keys, runs[0].keyless], [4_000_000, { OPENROUTER_API_KEY: "sk-test-live" }, false]);
	first.handles[0].finish(2, spentLine);
	await new Promise((resolve) => setImmediate(resolve));
	await first.sup.tick();
	assert.equal((await redis.hgetall(residentBudgetKey(r.name, day))).spent, "1", "the settle marked the day in the same step");
	assert.equal((await redis.hgetall(residentBudgetKey(r.name, day))).c1, "3950000");
	await first.sup.stop();
	// A worker restarted, or the lease taken by another host, on the same UTC day: nothing in memory says the hold was
	// spent, and 50,000 of it is left, yet the start is keyless.
	const again = supervisorAt(T + 3_600_000);
	await again.sup.boot();
	assert.deepEqual([runs.at(-1).maxCostMicros, runs.at(-1).keys, runs.at(-1).keyless, runs.at(-1).sessionModel], [0, {}, true, null], "keyless: no key, cap 0, told so");
	await again.sup.stop();
	assert.deepEqual(await makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T }).open(r.entry, T + 7_200_000), { keyless: true, todayMicros: 3_950_000 }, "fresh segments alone answer the same");
	// The next UTC day has no mark: its whole hold, with its keys.
	const morning = supervisorAt(Date.parse("2026-11-30T00:00:05.000Z"));
	await morning.sup.boot();
	assert.deepEqual([runs.at(-1).maxCostMicros, runs.at(-1).keys, runs.at(-1).keyless], [4_000_000, { OPENROUTER_API_KEY: "sk-test-live" }, false]);
	await morning.sup.stop();
});

test("live Valkey: doctor's read of a resident's day: settled and held amounts from its day hash, and the day it read (#1136)", { skip }, async () => {
	await live();
	const r = resident();
	const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T });
	const a = await segs.open(r.entry, T);
	await segs.settle(r.name, a.hold, verifiedLine({ costChargedMicros: 700 }));
	await segs.open(r.entry, T + 1);
	// A segment that holds its key reserves the rest of the hold: settled plus held is the hold, and the day is not spent.
	assert.deepEqual(await readResidentDaySpend(redis, r.name, { now: T + 2 }), { day: "2026-11-29", settledMicros: 700, heldMicros: 4_000_000 - 700, crashedMicros: 0, spent: false });
	assert.deepEqual(await readResidentDaySpend(redis, r.name, { now: Date.parse("2026-11-30T01:00:00.000Z") }), { day: "2026-11-30", settledMicros: 0, heldMicros: 0, crashedMicros: 0, spent: false });
	const hung = { hgetall: () => new Promise(() => {}) };
	assert.deepEqual(await readResidentDaySpend(hung, r.name, { now: T, boundMs: 20 }), { day: "2026-11-29", unreadable: "ETIMEDOUT" });
	// A segment that ended on a spent hold and settled below its reservation: the day's mark says spent, with money left
	// over in the amounts, so a reader takes "spent" from the mark and never from settled plus held.
	const s = resident();
	const segsS = makeResidentSegments({ redis, dollarInputs: s.dollarInputs, now: () => T });
	const opened = await segsS.open(s.entry, T);
	await segsS.settle(s.name, opened.hold, { line: { event: "exit", code: 2, reason: "resident-hold-spent", why: "over-cap", tokens: { total: 10, ...line({ costCapMicros: 4_000_000, costChargedMicros: 3_950_000, cost: 3.95 }) } }, verified: true });
	const spent = await readResidentDaySpend(redis, s.name, { now: T + 2 });
	assert.deepEqual({ day: spent.day, spent: spent.spent, heldMicros: spent.heldMicros }, { day: "2026-11-29", spent: true, heldMicros: 0 });
	assert.ok(spent.settledMicros < 4_000_000, `money left over on a spent day: ${spent.settledMicros}`);
});

/** A supervisor over the live day ledger and the live lease, whose container ends with `lines()` at each stop. */
function livingOn(r, { runs, lines, at, leases, host = "mini2" }) {
	const handles = [];
	const open = {};
	let segment = 0;
	return makeResidentSupervisor({
		entries: () => ({ [r.name]: { ...validEntry(r.name), dayHoldMicros: r.entry.dayHoldMicros } }),
		workerName: "mini2",
		venues: { local: { options: async () => ({}), run: (args) => (runs.push({ host, maxCostMicros: args.maxCostMicros, keyless: args.keyless === true }), handles.push(handleOf()), handles.at(-1)), stop: async () => (handles.at(-1)?.finish(143, lines()), {}), listContainers: async () => [], listNetworks: async () => [] } },
		leaseFor: () => leases.make(host),
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }), writeStatus: async () => ({ ok: true }), pushSegment: async () => ({ ok: true }), setPaused: async () => ({ ok: true }) },
		egress: { armed: true, ready: async () => ({ ok: true }), open: async () => ({ ok: true }), close: async () => {}, reattach: async () => ({ ok: true }) },
		records: {
			open: (fields) => ((segment += 1), (open[segment] = { segment, startedAt: fields.startedAt, stoppedAt: null, hold: fields.hold ?? null }), { segment }),
			close: (name, n, fields) => Object.assign(open[n], fields),
			current: () => (segment === 0 ? null : segment),
			read: (name, n) => open[n] ?? null,
			discard: () => true,
		},
		audit: { append: () => {} },
		isPaused: async () => false,
		withdraw: async () => {},
		spend: makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => at.t }),
		models: { prepare: async (entry, { keys }) => ({ keys: keys ? { OPENROUTER_API_KEY: "sk-test-live" } : {}, names: [], sessionModel: null, modelsFile: null }) },
		residentsDir: tempDir("resident-lease-"),
		maxTurns: 30,
		now: () => at.t,
		monotonic: () => at.t,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
}
/** One lease shared by the hosts of a test: `gone` lets it lapse under its holder, as an outage longer than its life does. */
function sharedLease() {
	const s = { holder: null, n: 0 };
	s.gone = () => (s.holder = null);
	s.make = (host) => {
		let mine = null;
		return {
			acquire: async () => (s.holder !== null ? { held: false, holder: { generation: s.n, host: s.holder.host, token: "x" } } : ((mine = s.holder = { host }), (s.n += 1), { held: true, generation: s.n })),
			renew: async () => (s.holder === mine ? { ok: true } : { ok: false, lost: true }),
			release: async () => (s.holder === mine && (s.holder = null), { ok: true }),
			heldFor: () => mine !== null,
			generation: () => s.n,
		};
	};
	return s;
}

test("live Valkey: a lease lost and taken again the same day settles at what the segment used, so its models stay on; and the day hold still bounds the day over several losses (#1889)", { skip }, async () => {
	await live();
	const r = resident();
	const runs = [];
	const at = { t: T };
	const leases = sharedLease();
	let used = 0;
	const sup = livingOn(r, { runs, at, leases, lines: () => verifiedLine({ costChargedMicros: used, cost: used / 1e6, costCapMicros: runs.at(-1).maxCostMicros }).line });
	const lose = async () => {
		leases.gone();
		at.t += 5_000;
		await sup.tick();
		at.t += 5_000;
		await sup.tick();
	};
	await sup.boot();
	assert.equal(runs[0].maxCostMicros, 4_000_000);
	await lose();
	assert.deepEqual(runs.at(-1), { host: "mini2", maxCostMicros: 4_000_000, keyless: false }, "nothing was spent, so the whole day is still there");
	used = 1_500_000;
	await lose();
	assert.deepEqual(runs.at(-1), { host: "mini2", maxCostMicros: 2_500_000, keyless: false });
	await lose();
	assert.deepEqual(runs.at(-1), { host: "mini2", maxCostMicros: 1_000_000, keyless: false });
	used = 1_000_000;
	await lose();
	assert.deepEqual(runs.at(-1), { host: "mini2", maxCostMicros: 0, keyless: true }, "the day's hold is used: no loss gives it back");
	assert.deepEqual(await readResidentDaySpend(redis, r.name, { now: at.t }), { day: "2026-11-29", settledMicros: 4_000_000, heldMicros: 0, crashedMicros: 0, spent: false });
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 4_000_000, "the folder's window holds what was used, once");
	await sup.stop();
});

test("live Valkey: another holder that took the lease first has the word: its floor stands, and the line kept here moves nothing (#1889)", { skip }, async () => {
	await live();
	const r = resident();
	const runs = [];
	const at = { t: T };
	const leases = sharedLease();
	const lines = () => verifiedLine({ costChargedMicros: 500, costCapMicros: 4_000_000 }).line;
	const here = livingOn(r, { runs, at, leases, lines });
	const there = livingOn(r, { runs, at, leases, lines, host: "mini3" });
	await here.boot();
	leases.gone();
	at.t += 5_000;
	await here.tick();
	await there.boot();
	assert.deepEqual(runs.at(-1), { host: "mini3", maxCostMicros: 0, keyless: true }, "a holder without the line counts the whole reservation");
	leases.gone();
	at.t += 5_000;
	await there.tick();
	at.t += 5_000;
	await here.tick();
	assert.deepEqual(runs.at(-1), { host: "mini2", maxCostMicros: 0, keyless: true });
	const day = await readResidentDaySpend(redis, r.name, { now: at.t });
	assert.deepEqual(day, { day: "2026-11-29", settledMicros: 4_000_000, heldMicros: 0, crashedMicros: 4_000_000, spent: false });
	assert.equal(residentDayCrashed(day, r.entry.dayHoldMicros), true);
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 4_000_000);
	await here.stop();
	await there.stop();
});

test("live Valkey: a new limit after a crash took the day is exactly the day hold, and no crash, segment or second ask after it can take more (#1906)", { skip }, async () => {
	await live();
	const r = resident({ dayCap: 20_000_000, modelCap: 20_000_000 });
	const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T });
	const ask = { amountMicros: 4_000_000, settledMicros: 4_000_000, keyless: true };
	const today = () => readResidentDaySpend(redis, r.name, { now: T });
	for (const settledMicros of [0, 4_000_000]) assert.ok((await segs.renew(r.entry, T, { ...ask, settledMicros })).refused, "a day nobody opened");
	const first = await segs.open(r.entry, T);
	assert.deepEqual(await segs.renew(r.entry, T, { ...ask, settledMicros: 0 }), { refused: "not-crashed" }, "its segment still holds it");
	await segs.settle(r.name, first.hold, null);
	assert.equal(residentDayCrashed(await today(), 4_000_000), true);
	assert.equal((await segs.open(r.entry, T)).keyless, true);
	assert.deepEqual(await segs.renew(r.entry, T, { ...ask, amountMicros: 3_000_000 }), { refused: "changed" }, "not the amount its entry has now");
	assert.deepEqual(await segs.renew(r.entry, T, { ...ask, settledMicros: 3_999_999 }), { refused: "changed" }, "not what the day had counted");
	assert.deepEqual(await segs.renew(r.entry, T, ask), { renewed: true });
	assert.deepEqual(await segs.renew(r.entry, T, { ...ask, keyless: false }), { refused: "not-crashed" }, "asked twice, given once");
	assert.deepEqual(await segs.renew(r.entry, T, ask), { renewed: true }, "written, and its answer lost: the one that still waits for it gets that limit, and no second");
	assert.equal((await today()).moreMicros, 4_000_000);
	assert.equal(residentDayCrashed(await today(), 4_000_000), false);
	// What can be spent after it: a segment that settles some leaves the rest, and a crash of that takes the day again.
	const second = await segs.open(r.entry, T);
	assert.equal(second.cap, 4_000_000);
	await segs.settle(r.name, second.hold, verifiedLine({ costChargedMicros: 1_000_000 }));
	const third = await segs.open(r.entry, T);
	assert.equal(third.cap, 3_000_000);
	await segs.settle(r.name, third.hold, null);
	assert.equal((await segs.open(r.entry, T)).keyless, true);
	assert.deepEqual(await today(), { day: "2026-11-29", settledMicros: 8_000_000, heldMicros: 0, crashedMicros: 3_000_000, moreMicros: 4_000_000, spent: false });
	assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 8_000_000, "and every window holds both");
	// An ask made for the first crash and left over never pays for this one. A person may ask again, and a day that was then used up stays used up.
	assert.deepEqual(await segs.renew(r.entry, T, ask), { refused: "changed" });
	assert.deepEqual(await segs.renew(r.entry, T, { ...ask, settledMicros: 8_000_000 }), { renewed: true });
	const last = await segs.open(r.entry, T);
	assert.equal(last.cap, 4_000_000);
	const spent = verifiedLine({ costChargedMicros: 3_900_000, costRefused: 1 });
	await segs.settle(r.name, last.hold, { ...spent, line: { ...spent.line, code: 2, reason: "resident-hold-spent" } });
	assert.deepEqual(await segs.renew(r.entry, T, { ...ask, settledMicros: (await today()).settledMicros }), { refused: "not-crashed" });
	assert.equal((await segs.open(r.entry, T)).keyless, true);
	assert.equal((await segs.open(r.entry, Date.parse("2026-11-30T00:00:05.000Z"))).cap, 4_000_000, "the next day is a day like any other");
});

test("live Valkey: a day used up to its last cent after its new limit is used up, whatever crashed before it (#1906)", { skip }, async () => {
	await live();
	const r = resident({ dayCap: 20_000_000, modelCap: 20_000_000 });
	const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T });
	await segs.settle(r.name, (await segs.open(r.entry, T)).hold, null);
	assert.deepEqual(await segs.renew(r.entry, T, { amountMicros: 4_000_000, settledMicros: 4_000_000 }), { renewed: true });
	await segs.settle(r.name, (await segs.open(r.entry, T)).hold, verifiedLine({ costChargedMicros: 4_000_000 }));
	const day = await readResidentDaySpend(redis, r.name, { now: T });
	assert.deepEqual([day.settledMicros, day.crashedMicros, day.spent, residentDayCrashed(day, 4_000_000)], [8_000_000, 0, false, false]);
	for (const keyless of [true, false]) assert.deepEqual(await segs.renew(r.entry, T, { amountMicros: 4_000_000, settledMicros: 8_000_000, keyless }), { refused: "not-crashed" });
});

test("live Valkey: a new limit no dollar window has room for is refused and writes nothing, one that just fits is given, and an unpaid session asks no window (#1906)", { skip }, async () => {
	await live();
	for (const [dayCap, notional, want] of [[7_999_999, false, { refused: "dollar-cap" }], [8_000_000, false, { renewed: true }], [4_000_000, true, { renewed: true }]]) {
		const r = resident({ dayCap });
		const segs = makeResidentSegments({ redis, dollarInputs: r.dollarInputs, now: () => T });
		await segs.settle(r.name, (await segs.open(r.entry, T)).hold, null);
		const before = await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"));
		assert.deepEqual(await segs.renew(r.entry, T, { amountMicros: 4_000_000, settledMicros: 4_000_000, notional }), want, String(dayCap));
		const after = await redis.hgetall(residentBudgetKey(r.name, "2026-11-29"));
		assert.equal(after.more, want.renewed ? "4000000" : undefined);
		if (want.refused) assert.deepEqual(after, before);
		assert.equal(await num(`${r.scope.keyPrefix}:2026-11-29`), 4_000_000, "asking reserves nothing");
	}
	const down = makeResidentSegments({ redis: { ...redis, hgetall: async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); } }, now: () => T });
	assert.deepEqual(await down.renew(resident().entry, T, { amountMicros: 4_000_000 }), { refused: RESIDENT_BUDGET_UNREADABLE });
});
