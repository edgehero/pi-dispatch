import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_TTL_SECONDS, MONTH_TTL_SECONDS, WEEK_TTL_SECONDS } from "../src/budget.mjs";
import { DOLLAR_BASIS, DOLLAR_KEY_PREFIX, FLOOR_COUNTERS, SETTLE_KEY_LUA, SETTLE_SCRIPT, holdDeltas, logSettledKeys, dollarLedgers, dollarSettlement, dollarWindowCaps, dollarWindowPlan, dollarsRecord, holdPart, meteredMicros, modelDollarSettlement, releaseDollars, reserveDollars, settleDollars } from "../src/dollar-budget.mjs";

/**
 * A keyed fake of the ioredis calls dollar-budget.mjs makes. Each call awaits once before it acts, so parallel
 * callers interleave between commands the way they would against a server, and each command is atomic, as INCRBY is.
 * `failOn` makes the Nth call of a command reject, to drive the fault paths.
 */
function keyedRedis({ failOn = {} } = {}) {
	const store = new Map();
	const ttls = new Map();
	const calls = [];
	const counts = {};
	const step = async (op) => {
		await Promise.resolve();
		counts[op] = (counts[op] ?? 0) + 1;
		if (failOn[op] === counts[op]) throw Object.assign(new Error(`${op} refused`), { code: "ECONNRESET" });
	};
	const redis = {
		store,
		ttls,
		calls,
		async incrby(key, n) {
			await step("incrby");
			assert.ok(Number.isSafeInteger(n), `INCRBY takes integers only, got ${n}`);
			calls.push(["incrby", key, n]);
			const v = (store.get(key) ?? 0) + n;
			store.set(key, v);
			return v;
		},
		async decrby(key, n) {
			await step("decrby");
			assert.ok(Number.isSafeInteger(n), `DECRBY takes integers only, got ${n}`);
			calls.push(["decrby", key, n]);
			const v = (store.get(key) ?? 0) - n;
			store.set(key, v);
			return v;
		},
		// SETTLE_SCRIPT's semantics, one atomic step: a missing key is skipped, a result below 0 is clamped back to 0.
		async eval(script, numKeys, key, arg) {
			await step("eval");
			assert.equal(script, SETTLE_SCRIPT);
			assert.equal(numKeys, 1);
			const delta = Number(arg);
			assert.ok(Number.isSafeInteger(delta), `the settle delta is an integer, got ${arg}`);
			calls.push(["settle", key, delta]);
			if (!store.has(key)) return [1, 0];
			const v = store.get(key) + delta;
			if (v < 0) {
				store.set(key, 0);
				return [2, 0];
			}
			store.set(key, v);
			return [0, v];
		},
		async expire(key, s) {
			await step("expire");
			calls.push(["expire", key, s]);
			ttls.set(key, s);
			return 1;
		},
	};
	return redis;
}

const USD = 1_000_000;
const NOW = new Date("2026-10-07T12:00:00Z"); // a Wednesday; its Monday is 2026-10-05
const caps = (day = null, week = null, month = null) => ({ day, week, month });

test("the keys are budget:usd:<day>, budget:usd:w:<Monday> and budget:usd:m:<month>, on budget.mjs's UTC boundaries and TTLs", async () => {
	const redis = keyedRedis();
	const res = await reserveDollars(redis, { ledgers: dollarLedgers(caps(10 * USD, 50 * USD, 100 * USD)), amountMicros: 2 * USD, now: NOW });
	assert.equal(res.allowed, true);
	assert.deepEqual(res.hold, {
		amountMicros: 2 * USD,
		keys: ["budget:usd:2026-10-07", "budget:usd:w:2026-10-05", "budget:usd:m:2026-10"],
		ledgers: [{ keyPrefix: "budget:usd", keys: ["budget:usd:2026-10-07", "budget:usd:w:2026-10-05", "budget:usd:m:2026-10"] }],
	});
	assert.deepEqual([...redis.ttls.entries()], [["budget:usd:2026-10-07", DAY_TTL_SECONDS], ["budget:usd:w:2026-10-05", WEEK_TTL_SECONDS], ["budget:usd:m:2026-10", MONTH_TTL_SECONDS]]);
	assert.deepEqual([...redis.store.entries()], [["budget:usd:2026-10-07", 2 * USD], ["budget:usd:w:2026-10-05", 2 * USD], ["budget:usd:m:2026-10", 2 * USD]]);
	assert.equal(DOLLAR_KEY_PREFIX, "budget:usd");
	// Issue #499 part B withdrew the `budget:usd:p:` reservation: a project's keys come from its row scope.
	assert.ok(![...redis.store.keys()].some((k) => k.startsWith("budget:usd:p:")), "no key under the withdrawn project prefix");
});

test("only ACTIVE windows are counted: a null cap is no window, and no window at all is an empty hold", async () => {
	const redis = keyedRedis();
	const res = await reserveDollars(redis, { ledgers: dollarLedgers(caps(null, 50 * USD, null)), amountMicros: USD, now: NOW });
	assert.deepEqual(res.hold.keys, ["budget:usd:w:2026-10-05"]);
	const none = await reserveDollars(keyedRedis(), { ledgers: [], amountMicros: USD, now: NOW });
	assert.deepEqual(none, { allowed: true, hold: { amountMicros: USD, keys: [], ledgers: [] } });
});

test("dollarWindowCaps: null with no window set (the off switch), micro-dollars otherwise", () => {
	assert.equal(dollarWindowCaps({}), null);
	assert.equal(dollarWindowCaps({ maxCostUsd: "2", dailyCostUsd: null, weeklyCostUsd: undefined, monthlyCostUsd: null }), null, "a per-job cap alone reserves nothing");
	assert.deepEqual(dollarWindowCaps({ dailyCostUsd: "10", weeklyCostUsd: 25.5, monthlyCostUsd: null }), { day: 10 * USD, week: 25_500_000, month: null });
	assert.deepEqual(dollarLedgers(null), []);
});

test("reserving across several ledgers, with the TTL set on the FIRST write only", async () => {
	const redis = keyedRedis();
	const ledgers = [
		{ keyPrefix: "budget:usd", caps: caps(10 * USD) },
		{ keyPrefix: "budget:usd:s:abcdef0123456789", caps: caps(5 * USD, null, 20 * USD) },
	];
	const first = await reserveDollars(redis, { ledgers, amountMicros: USD, now: NOW });
	assert.deepEqual(first.hold.keys, ["budget:usd:2026-10-07", "budget:usd:s:abcdef0123456789:2026-10-07", "budget:usd:s:abcdef0123456789:m:2026-10"]);
	assert.equal(redis.calls.filter((c) => c[0] === "expire").length, 3, "each new key gets its TTL");
	await reserveDollars(redis, { ledgers, amountMicros: USD, now: NOW });
	assert.equal(redis.calls.filter((c) => c[0] === "expire").length, 3, "a second reservation does not push the expiry forward");
	assert.equal(redis.store.get("budget:usd:s:abcdef0123456789:2026-10-07"), 2 * USD);
});

test("a refusal gives back EVERY key it touched, the refusing one included, and names the ledger and window", async () => {
	const redis = keyedRedis();
	redis.store.set("budget:usd:w:2026-10-05", 49 * USD); // the week has $1 of room
	const ledgers = dollarLedgers(caps(10 * USD, 50 * USD, 100 * USD));
	const res = await reserveDollars(redis, { ledgers, amountMicros: 2 * USD, now: NOW });
	assert.deepEqual(res, { allowed: false, reason: "dollar-cap", ledger: "budget:usd", window: "week", reservedMicros: 51 * USD, capMicros: 50 * USD, stranded: 0 });
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 0, "the day it added to is given back");
	assert.equal(redis.store.get("budget:usd:w:2026-10-05"), 49 * USD, "the refusing week is given back too");
	assert.equal(redis.store.has("budget:usd:m:2026-10"), false, "the month after it was never touched");
});

test("a total EQUAL to the cap fits; one micro-dollar over refuses", async () => {
	const redis = keyedRedis();
	const ledgers = dollarLedgers(caps(10 * USD));
	for (let i = 0; i < 5; i++) assert.equal((await reserveDollars(redis, { ledgers, amountMicros: 2 * USD, now: NOW })).allowed, true, `job ${i + 1}`);
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 10 * USD);
	assert.equal((await reserveDollars(redis, { ledgers, amountMicros: 1, now: NOW })).allowed, false);
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 10 * USD, "refused and given back");
});

test("20 parallel $2 reservations against a $10 window admit at most 5, and after settling the counter is the sum settled (fake)", async () => {
	const redis = keyedRedis();
	const ledgers = dollarLedgers(caps(10 * USD));
	const results = await Promise.all(Array.from({ length: 20 }, () => reserveDollars(redis, { ledgers, amountMicros: 2 * USD, now: NOW })));
	const admitted = results.filter((r) => r.allowed);
	assert.ok(admitted.length <= 5, `admitted ${admitted.length}`);
	assert.ok(admitted.length >= 1);
	assert.ok(redis.store.get("budget:usd:2026-10-07") <= 10 * USD);
	const settled = admitted.map((_, i) => 300_001 * (i + 1));
	await Promise.all(admitted.map((r, i) => settleDollars(redis, r.hold, settled[i])));
	assert.equal(redis.store.get("budget:usd:2026-10-07"), settled.reduce((a, b) => a + b, 0));
});

test("settle applies ONE INCRBY of (settled - reserved) per held key, an overshoot is charged in full, and equal is a no-op", async () => {
	const redis = keyedRedis();
	const ledgers = dollarLedgers(caps(10 * USD, 50 * USD));
	const { hold } = await reserveDollars(redis, { ledgers, amountMicros: 2 * USD, now: NOW });
	redis.calls.length = 0;
	assert.deepEqual(await settleDollars(redis, hold, 350_000), { applied: 2, of: 2 });
	assert.deepEqual(redis.calls, [["settle", "budget:usd:2026-10-07", 350_000 - 2 * USD], ["settle", "budget:usd:w:2026-10-05", 350_000 - 2 * USD]]);
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 350_000);

	const over = await reserveDollars(redis, { ledgers, amountMicros: 2 * USD, now: NOW });
	await settleDollars(redis, over.hold, 2_400_000);
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 350_000 + 2_400_000, "above the reservation: charged in full, never capped");

	const same = await reserveDollars(redis, { ledgers, amountMicros: USD, now: NOW });
	redis.calls.length = 0;
	await settleDollars(redis, same.hold, USD);
	assert.deepEqual(redis.calls, [], "nothing to apply");
});

test("a reservation at 23:59:59 UTC settles into ITS day after midnight: the hold's keys, never the clock's", async () => {
	const redis = keyedRedis();
	const ledgers = dollarLedgers(caps(10 * USD, 50 * USD, 100 * USD));
	// Sunday 2026-10-11 23:59:59, the last second of a day, a week and (not) a month.
	const { hold } = await reserveDollars(redis, { ledgers, amountMicros: 2 * USD, now: new Date("2026-10-11T23:59:59Z") });
	// The settle takes no clock at all; a job that ends at 00:05 the next day touches only the reservation's keys.
	await settleDollars(redis, hold, 500_000);
	assert.equal(redis.store.get("budget:usd:2026-10-11"), 500_000);
	assert.equal(redis.store.get("budget:usd:w:2026-10-05"), 500_000);
	assert.equal(redis.store.has("budget:usd:2026-10-12"), false, "the next day is untouched");
	assert.equal(redis.store.has("budget:usd:w:2026-10-12"), false, "and the next week");
});

test("settle and release NEVER throw: a fault logs dollar_settle_error / dollar_release_error and leaves the rest standing", async () => {
	const redis = keyedRedis({ failOn: { eval: 1 } });
	const ledgers = dollarLedgers(caps(10 * USD, 50 * USD));
	const { hold } = await reserveDollars(redis, { ledgers, amountMicros: 2 * USD, now: NOW });
	const logged = [];
	const res = await settleDollars(redis, hold, 0, { log: (event, fields) => logged.push([event, fields]) }); // the first settle step fails
	assert.deepEqual(res, { applied: 0, of: 2 });
	assert.deepEqual(logged, [["dollar_settle_error", { code: "ECONNRESET", applied: 0, of: 2 }]]);
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 2 * USD, "the reservation stands: overcounting, the safe side");

	const r2 = keyedRedis({ failOn: { eval: 2 } });
	const h2 = (await reserveDollars(r2, { ledgers, amountMicros: 2 * USD, now: NOW })).hold;
	const l2 = [];
	assert.deepEqual(await releaseDollars(r2, h2, { log: (e, f) => l2.push([e, f]) }), { applied: 1, of: 2 });
	assert.deepEqual(l2, [["dollar_release_error", { code: "ECONNRESET", applied: 1, of: 2 }]]);
	assert.equal(r2.store.get("budget:usd:2026-10-07"), 0);
	assert.equal(r2.store.get("budget:usd:w:2026-10-05"), 2 * USD);
});

test("settle refuses a settled amount that is not integer micro-dollars (a float, NaN, negative) and keeps the reservation", async () => {
	const redis = keyedRedis();
	const { hold } = await reserveDollars(redis, { ledgers: dollarLedgers(caps(10 * USD)), amountMicros: 2 * USD, now: NOW });
	for (const bad of [0.5, 1234.5, Number.NaN, -1, Infinity, "100"]) {
		const logged = [];
		assert.deepEqual(await settleDollars(redis, hold, bad, { log: (e, f) => logged.push([e, f]) }), { applied: 0, of: 1 }, String(bad));
		assert.deepEqual(logged, [["dollar_settle_error", { code: "not-micros", applied: 0, of: 1 }]]);
	}
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 2 * USD);
});

test("reserve refuses a float or negative amount before touching Valkey, and an amount of 0 reserves nothing", async () => {
	const redis = keyedRedis();
	assert.deepEqual(await reserveDollars(redis, { ledgers: dollarLedgers(caps(10 * USD)), amountMicros: 0, now: NOW }), { allowed: true, hold: { amountMicros: 0, keys: [] } }, "a cap of 0 has nothing to hold, and is never a TypeError retried for ever");
	for (const bad of [1.5, -1, Number.NaN, "2000000"]) {
		await assert.rejects(reserveDollars(redis, { ledgers: dollarLedgers(caps(10 * USD)), amountMicros: bad, now: NOW }), TypeError, String(bad));
	}
	assert.deepEqual(redis.calls, []);
});

test("a Valkey fault part-way through a reservation gives back what it added, then rethrows", async () => {
	const redis = keyedRedis({ failOn: { incrby: 2 } });
	await assert.rejects(reserveDollars(redis, { ledgers: dollarLedgers(caps(10 * USD, 50 * USD)), amountMicros: 2 * USD, now: NOW }), /incrby refused/);
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 0, "the day it added to is given back");
});

test("a key that expired or was evicted before the settle is SKIPPED, never recreated negative; a result below 0 is clamped", async () => {
	const redis = keyedRedis();
	const { hold } = await reserveDollars(redis, { ledgers: dollarLedgers(caps(10 * USD, 50 * USD)), amountMicros: 2 * USD, now: NOW });
	redis.store.delete("budget:usd:2026-10-07");
	redis.store.set("budget:usd:w:2026-10-05", 300_000); // an edit left less than this hold in the week
	const logged = [];
	assert.deepEqual(await settleDollars(redis, hold, 300_000, { log: (e, f) => logged.push([e, f]) }), { applied: 2, of: 2 });
	assert.equal(redis.store.has("budget:usd:2026-10-07"), false, "not recreated");
	assert.equal(redis.store.get("budget:usd:w:2026-10-05"), 0, "clamped at 0, never negative");
	assert.deepEqual(logged, [["dollar_settle_key_missing", { key: "budget:usd:2026-10-07" }], ["dollar_settle_clamped", { key: "budget:usd:w:2026-10-05" }]]);
});

test("SETTLE_SCRIPT is one atomic step that skips a missing key and clamps at 0, by the one per-key rule every settling script carries (the text the live test runs, issue #1156)", () => {
	assert.ok(SETTLE_SCRIPT.startsWith(SETTLE_KEY_LUA), "the rule, then its call on KEYS[1]");
	assert.match(SETTLE_KEY_LUA, /if delta == '0' then return 0 end/);
	assert.match(SETTLE_KEY_LUA, /if redis.call\('EXISTS', key\) == 0 then return 1 end/);
	assert.match(SETTLE_KEY_LUA, /if total < 0 then redis.call\('INCRBY', key, -total\) return 2 end/);
	assert.match(SETTLE_SCRIPT, /local status, total = settle_key\(KEYS\[1\], ARGV\[1\]\)\nreturn \{status, total or 0\}$/);
});

test("holdDeltas: one delta per key in key order, each ledger to its own target less the reservation, 0 where no target settles it (issue #1156)", () => {
	const hold = { amountMicros: 2 * USD, keys: ["budget:usd:2026-10-07", "budget:usd:s:aa:2026-10-07", "budget:usd:mdl:bb:2026-10-07", "budget:usd:mdl:cc:2026-10-07"], ledgers: [{ keyPrefix: "budget:usd", keys: ["budget:usd:2026-10-07"] }, { keyPrefix: "budget:usd:s:aa", keys: ["budget:usd:s:aa:2026-10-07"] }, { keyPrefix: "budget:usd:mdl:bb", keys: ["budget:usd:mdl:bb:2026-10-07"] }, { keyPrefix: "budget:usd:mdl:cc", keys: ["budget:usd:mdl:cc:2026-10-07"] }] };
	const targets = { "budget:usd": 500_000, "budget:usd:s:aa": 500_000, "budget:usd:mdl:bb": 3 * USD };
	assert.deepEqual(holdDeltas(hold, (prefix) => targets[prefix] ?? null), [-1_500_000, -1_500_000, USD, 0], "the job's cost, a model above the reservation charged in full, a ledger no rule settles kept");
	assert.deepEqual(holdDeltas(hold, () => 0), Array(4).fill(-2 * USD), "a release: every key gives the whole hold back");
	assert.deepEqual(holdDeltas(hold, () => 1.5), Array(4).fill(0), "a target that is no micro-dollars settles nothing, as settleDollars refuses it");
	assert.deepEqual(holdDeltas({ amountMicros: 2 * USD, keys: ["budget:usd:2026-10-07"] }, () => 0), [0], "a hold with no ledgers has no parts, so its keys keep the reservation");
	assert.deepEqual(holdDeltas({ amountMicros: 0, keys: [] }, () => 0), [], "the zero hold");
});

test("logSettledKeys names each key a settlement skipped or clamped, by its key, and nothing else (issue #1156)", () => {
	const logged = [];
	logSettledKeys(["a", "b", "c", "d"], [0, 1, 2, "2"], (event, fields) => logged.push([event, fields]));
	assert.deepEqual(logged, [["dollar_settle_key_missing", { key: "b" }], ["dollar_settle_clamped", { key: "c" }], ["dollar_settle_clamped", { key: "d" }]]);
	logSettledKeys(["a"], undefined, () => assert.fail("no statuses, nothing to say"));
});

test("the give-back on refusal is best effort PER KEY: a failing DECRBY is logged and every other key is still given back", async () => {
	const redis = keyedRedis({ failOn: { decrby: 1 } });
	redis.store.set("budget:usd:m:2026-10", 99 * USD);
	const logged = [];
	const res = await reserveDollars(redis, { ledgers: dollarLedgers(caps(10 * USD, 50 * USD, 100 * USD)), amountMicros: 2 * USD, now: NOW, log: (e, f) => logged.push([e, f]) });
	assert.equal(res.allowed, false);
	assert.equal(res.stranded, 1);
	assert.equal(redis.store.get("budget:usd:2026-10-07"), 2 * USD, "the day's give-back failed and is logged");
	assert.equal(redis.store.get("budget:usd:w:2026-10-05"), 0, "the week was still given back");
	assert.equal(redis.store.get("budget:usd:m:2026-10"), 99 * USD, "and the refusing month");
	assert.deepEqual(logged, [["dollar_giveback_error", { code: "ECONNRESET", key: "budget:usd:2026-10-07" }]]);
});

// ---- the settlement basis ----

const COMPLETE = { input: 10, output: 5, total: 15, cost: 0.123456, metered: true, unresolved: 0, unpriced: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0, costCapMicros: 2 * USD, costRefused: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0, costUnreported: 0 };
const LEDGER = { v: 1, piAi: null, truncated: 0, models: [] };

test("metered only when the count is complete: metered, under the cap, every floor counter present and 0, a ledger", () => {
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: COMPLETE, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 123_456, basis: "metered" });
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, cost: 0 }, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 0, basis: "metered" }, "a complete count of $0");
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, cost: 2.5 }, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 2_500_000, basis: "metered" }, "an overshoot is returned whole");
	assert.deepEqual(FLOOR_COUNTERS, ["unresolved", "unpriced", "boundExceeded", "longContext", "costUnjudged", "costUnanswered", "costUnreported", "unmeteredChildren"]);
	assert.deepEqual(DOLLAR_BASIS, ["metered", "floor", "refunded", "unreserved"]);
});

test("a real 401 before any answer (one call, no content, costUnanswered 1, cost 0) settles at the FLOOR: the auth label is text, not a status", () => {
	// What the runner writes for a provider's 401 (lab542 step 3): the call was counted, it never started, so it is
	// costUnanswered, and its metered cost is 0. provider-auth-refused is classified from the error TEXT (outcome.mjs),
	// and a container-written label must not lower what a window is charged, so the floor stands.
	const tokens = { ...COMPLETE, calls: 1, cost: 0, costUnanswered: 1 };
	assert.deepEqual(dollarSettlement({ trusted: true, tokens, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 2 * USD, basis: "floor" });
});

test("a call whose answer reported no usage (costUnreported 1) settles at the FLOOR, and so does an image that predates the key (issue #571)", () => {
	const floor = { settledMicros: 2 * USD, basis: "floor" };
	// pi records the call at $0, so the metered cost is short: the reservation, not the reported cost.
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, calls: 1, cost: 0, costUnreported: 1 }, usage: LEDGER, reservedMicros: 2 * USD }), floor);
	// A runner from before issue #571 never writes the key: the floor, the costUnjudged precedent. Upgrade the image first.
	const { costUnreported: _r, ...older } = COMPLETE;
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: older, usage: LEDGER, reservedMicros: 2 * USD }), floor);
});

test("a run that made NO provider call (no ledger, calls 0, cost 0, every counter 0) settles metered at 0, costRefused allowed", () => {
	const none = { ...COMPLETE, calls: 0, cost: 0 };
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: none, usage: null, reservedMicros: 2 * USD }), { settledMicros: 0, basis: "metered" }, "a command job or an early exit");
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...none, costRefused: 1 }, usage: null, reservedMicros: 2 * USD }), { settledMicros: 0, basis: "metered" }, "the guard refused the first call: a refused call is never sent");
	const floor = { settledMicros: 2 * USD, basis: "floor" };
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...none, calls: 1 }, usage: null, reservedMicros: 2 * USD }), floor, "a call without a ledger is not complete");
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...none, cost: 0.000001 }, usage: null, reservedMicros: 2 * USD }), floor, "a cost with no call is not complete");
	const { calls: _, ...noCalls } = none;
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: noCalls, usage: null, reservedMicros: 2 * USD }), floor, "an absent call count is not 0");
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...none, costUnanswered: 1 }, usage: null, reservedMicros: 2 * USD }), floor, "every floor counter still applies");
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...none, metered: false }, usage: null, reservedMicros: 2 * USD }), floor, "the fallback meter never");
});

test("an unmetered pi child floors the settlement, and so does an image that predates the key (issue #500 part F)", () => {
	const floor = { settledMicros: 2 * USD, basis: "floor" };
	// Children that were metered are part of the metered cost: complete, metered.
	const metered = { ...COMPLETE, childTotal: 900, childProcesses: 2, unmeteredChildren: 0 };
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: metered, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 123_456, basis: "metered" });
	// One child the runner could not count: its spend is not in `cost`.
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...metered, unmeteredChildren: 1 }, usage: LEDGER, reservedMicros: 2 * USD }), floor);
	// A runner from before part E writes none of the three keys: the floor, the costUnjudged precedent.
	const { childTotal: _t, childProcesses: _p, unmeteredChildren: _u, ...older } = COMPLETE;
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: older, usage: LEDGER, reservedMicros: 2 * USD }), floor);
	// Even a run that made no provider call: an unmetered child may have.
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, calls: 0, cost: 0, unmeteredChildren: 1 }, usage: null, reservedMicros: 2 * USD }), floor);
});

test("the floor is AT LEAST the reservation and never less than a reported metered cost", () => {
	for (const key of FLOOR_COUNTERS) {
		assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, cost: 5, [key]: 1 }, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 5 * USD, basis: "floor" }, key);
	}
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, cost: 5, metered: false }, usage: null, reservedMicros: 2 * USD }), { settledMicros: 5 * USD, basis: "floor" }, "the fallback meter's number too");
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, cost: 0.5, boundExceeded: 1 }, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 2 * USD, basis: "floor" }, "below the reservation: the reservation");
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, cost: Number.NaN, boundExceeded: 1 }, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 2 * USD, basis: "floor" }, "no valid cost: the reservation");
});

test("a runner cap WIDER than the reservation settles at the floor: the run was not bounded by what was held", () => {
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, costCapMicros: 2 * USD + 1 }, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 2 * USD, basis: "floor" });
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, costCapMicros: USD }, usage: LEDGER, reservedMicros: 2 * USD }).basis, "metered", "a narrower cap is fine");
});

test("tokens: null (no exit line, a job killed before it wrote one) settles at the floor", () => {
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: null, usage: null, reservedMicros: 2 * USD }), { settledMicros: 2 * USD, basis: "floor" });
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: undefined, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 2 * USD, basis: "floor" });
});

test("each floor counter, non-zero, forces the floor", () => {
	for (const key of FLOOR_COUNTERS) {
		assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, [key]: 1 }, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 2 * USD, basis: "floor" }, key);
	}
});

test("each floor counter, ABSENT, forces the floor: an unmeasured number is not an honest zero", () => {
	for (const key of FLOOR_COUNTERS) {
		const { [key]: _, ...tokens } = COMPLETE;
		assert.deepEqual(dollarSettlement({ trusted: true, tokens, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 2 * USD, basis: "floor" }, key);
	}
});

test("the fallback meter, no costCapMicros, no ledger, or a cost that does not convert: the floor", () => {
	const floor = { settledMicros: 2 * USD, basis: "floor" };
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, metered: false }, usage: LEDGER, reservedMicros: 2 * USD }), floor);
	const { costCapMicros: _, ...noCap } = COMPLETE;
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: noCap, usage: LEDGER, reservedMicros: 2 * USD }), floor);
	assert.deepEqual(dollarSettlement({ trusted: true, tokens: COMPLETE, usage: null, reservedMicros: 2 * USD }), floor);
	for (const cost of [undefined, -0.1, Number.NaN, Infinity, "0.1", 1e300]) assert.deepEqual(dollarSettlement({ trusted: true, tokens: { ...COMPLETE, cost }, usage: LEDGER, reservedMicros: 2 * USD }), floor, String(cost));
});

test("the metered float becomes integer micro-dollars ROUNDED UP: Math.ceil(cost x 1e6), never Math.round", () => {
	assert.equal(meteredMicros(0.0000014), 2, "1.4 micro-dollars charges 2 (round would say 1)");
	assert.equal(meteredMicros(0.000001), 1);
	assert.equal(meteredMicros(0.25), 250_000);
	assert.equal(meteredMicros(0.1 + 0.2), 300_001, "float noise reads at most one micro-dollar high, never low");
	assert.equal(meteredMicros(0), 0);
	for (const v of [0.0000014, 0.123456789, 0.1 + 0.2, 12.3456785]) assert.ok(Number.isSafeInteger(meteredMicros(v)) && meteredMicros(v) >= v * USD, String(v));
	assert.equal(meteredMicros(-1), null);
	assert.equal(meteredMicros(1e300), null);
	assert.equal(meteredMicros("1"), null);
});

test("dollarsRecord: the four-key literal; modelBasis null with no model window, else one fixed token", () => {
	assert.deepEqual(dollarsRecord({ reservedMicros: 1, settledMicros: 2, basis: "metered" }), { reservedMicros: 1, settledMicros: 2, basis: "metered", modelBasis: null });
	for (const t of ["metered", "floor", "refunded"]) assert.equal(dollarsRecord({ reservedMicros: 1, settledMicros: 2, basis: "floor", modelBasis: t }).modelBasis, t);
	assert.equal(dollarsRecord({ reservedMicros: 1, settledMicros: 2, basis: "floor", modelBasis: "/Users/x" }).modelBasis, null);
});

// ── model windows (#502 part 6): each settles from its OWN usage row; every floor condition ──────────────────────

const ROW = (provider, model, cost, extra = {}) => ({ provider, model, calls: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 2, cost, unpriced: 0, ...extra });
const TWO = { v: 1, piAi: null, truncated: 0, models: [ROW("openai", "gpt-x", 0.25), ROW("anthropic", "claude-x", 1.5)] };

test("modelDollarSettlement: metered settles each model to ITS row (ceil micros), 0 for a model with no row, never the job total", () => {
	const at = (ref, usage = TWO) => modelDollarSettlement({ ref, basis: "metered", tokens: { calls: 2, cost: 1.75 }, usage, reservedMicros: 2 * USD, trusted: true });
	assert.deepEqual(at("openai/gpt-x"), { settledMicros: 250_000, basis: "metered" });
	assert.deepEqual(at("anthropic/claude-x"), { settledMicros: 1_500_000, basis: "metered" });
	assert.deepEqual(at("ollama/qwen"), { settledMicros: 0, basis: "metered" }, "no row: it made no call");
	assert.deepEqual(at("openai/gpt-x", { ...TWO, models: [ROW("openai", "gpt-x", 0.1 + 0.2)] }), { settledMicros: 300_001, basis: "metered" }, "rounded UP");
	assert.deepEqual(at("openai/gpt-x", { ...TWO, models: [ROW("openai", "gpt-x", 3)] }), { settledMicros: 3 * USD, basis: "metered" }, "an overshoot is charged in full");
	// The zero-call run: no ledger and calls 0 is metered 0.
	assert.deepEqual(modelDollarSettlement({ ref: "openai/gpt-x", basis: "metered", tokens: { calls: 0, cost: 0 }, usage: null, reservedMicros: 2 * USD, trusted: true }), { settledMicros: 0, basis: "metered" });
});

test("modelDollarSettlement: usage rows that differ only in CASE are one model, and every one is charged (PR #549's review)", () => {
	const split = { v: 1, piAi: null, truncated: 0, models: [ROW("openai", "gpt-x", 1), ROW("OpenAI", "GPT-x", 0.75), ROW("anthropic", "claude-x", 0.5)] };
	assert.deepEqual(modelDollarSettlement({ ref: "openai/gpt-x", basis: "metered", tokens: { calls: 3, cost: 2.25 }, usage: split, reservedMicros: 3 * USD, trusted: true }), { settledMicros: 1_750_000, basis: "metered" });
	// And at the floor, never below the summed cost.
	assert.deepEqual(modelDollarSettlement({ ref: "openai/gpt-x", basis: "floor", tokens: { calls: 3, cost: 2.25 }, usage: split, reservedMicros: USD, trusted: true }), { settledMicros: 1_750_000, basis: "floor" });
});

test("modelDollarSettlement: an ABSENT truncated, as the REAL parser leaves it, floors the model window (PR #549's review)", async () => {
	const { parseExitUsage } = await import("../src/run-history.mjs");
	const usage = parseExitUsage(`${JSON.stringify({ event: "exit", usage: { v: 1, models: [ROW("openai", "gpt-x", 0.25)] } })}\n`);
	assert.equal(usage.truncated, null, "the parser keeps absent distinct");
	assert.deepEqual(modelDollarSettlement({ ref: "openai/gpt-x", basis: "metered", tokens: { calls: 1, cost: 0.25 }, usage, reservedMicros: 2 * USD, trusted: true }), { settledMicros: 2 * USD, basis: "floor" });
	const counted = parseExitUsage(`${JSON.stringify({ event: "exit", usage: { v: 1, truncated: 0, models: [ROW("openai", "gpt-x", 0.25)] } })}\n`);
	assert.equal(modelDollarSettlement({ ref: "openai/gpt-x", basis: "metered", tokens: { calls: 1, cost: 0.25 }, usage: counted, reservedMicros: 2 * USD, trusted: true }).basis, "metered");
});

test("holdPart: a hold with no ledgers has no parts, so nothing is adjusted and the reservation stands", () => {
	assert.deepEqual(holdPart({ amountMicros: USD, keys: ["budget:usd:2026-10-07"] }, () => true), { amountMicros: USD, keys: [], ledgers: [] });
});

test("modelDollarSettlement: the FLOOR when any condition holds, at least the reservation and never below the row's own cost", () => {
	const base = { ref: "anthropic/claude-x", basis: "metered", tokens: { calls: 2, cost: 1.75 }, usage: TWO, reservedMicros: 2 * USD, trusted: true };
	const floor = { settledMicros: 2 * USD, basis: "floor" };
	assert.deepEqual(modelDollarSettlement(base).basis, "metered", "the baseline is metered");
	assert.deepEqual(modelDollarSettlement({ ...base, basis: "floor" }), floor, "the deployment basis is floor");
	assert.deepEqual(modelDollarSettlement({ ...base, trusted: false }), floor, "the exit line is not trusted");
	assert.deepEqual(modelDollarSettlement({ ...base, ref: "x/y", trusted: undefined }), floor, "trusted defaults to false");
	assert.deepEqual(modelDollarSettlement({ ...base, usage: { ...TWO, truncated: 1 } }), floor, "truncated above 0");
	const { truncated: _t, ...noTruncated } = TWO;
	assert.deepEqual(modelDollarSettlement({ ...base, usage: noTruncated }), floor, "an ABSENT truncated is not 0");
	assert.deepEqual(modelDollarSettlement({ ...base, usage: { ...TWO, models: [...TWO.models, ROW("other", "other", 0.01)] } }), floor, "an other/other row with a cost");
	assert.deepEqual(modelDollarSettlement({ ...base, usage: { ...TWO, models: [...TWO.models, ROW("other", "other", 0)] } }).basis, "metered", "an other/other row at 0 is not a floor");
	assert.deepEqual(modelDollarSettlement({ ...base, usage: null }), floor, "usage null while calls were made");
	assert.deepEqual(modelDollarSettlement({ ...base, usage: null, tokens: { cost: 0 } }), floor, "an absent call count is calls made");
	// Never below a cost the row reported.
	const dear = { ...TWO, truncated: 2, models: [ROW("anthropic", "claude-x", 5)] };
	assert.deepEqual(modelDollarSettlement({ ...base, usage: dear }), { settledMicros: 5 * USD, basis: "floor" });
	assert.throws(() => modelDollarSettlement({ ...base, reservedMicros: 1.5 }), /safe integer/);
});

test("holdPart: a hold's keys split by LEDGER, never by key text (budget:usd prefixes every dollar key)", async () => {
	const redis = keyedRedis();
	const ledgers = [{ keyPrefix: "budget:usd", caps: { day: 10 * USD, week: null, month: null } }, { keyPrefix: "budget:usd:mdl:abc", caps: { day: 10 * USD, week: 10 * USD, month: null } }];
	const { hold } = await reserveDollars(redis, { ledgers, amountMicros: USD, now: NOW });
	assert.deepEqual(holdPart(hold, (p) => p !== "budget:usd:mdl:abc").keys, ["budget:usd:2026-10-07"]);
	assert.deepEqual(holdPart(hold, (p) => p === "budget:usd:mdl:abc").keys, ["budget:usd:mdl:abc:2026-10-07", "budget:usd:mdl:abc:w:2026-10-05"]);
	assert.equal(holdPart(hold, () => true).amountMicros, USD);
	assert.deepEqual(dollarLedgers(null, { scope: { keyPrefix: "budget:usd:s:x", caps: { day: 1 } }, models: [{ keyPrefix: "budget:usd:mdl:y", caps: { week: 2 } }] }), [{ keyPrefix: "budget:usd:s:x", caps: { day: 1 } }, { keyPrefix: "budget:usd:mdl:y", caps: { week: 2 } }]);
});

test("an exit line that is NOT trusted (the worker stopped the container, or its code is not the container's) settles at the floor, the zero-call rule included", () => {
	const floor = { settledMicros: 2 * USD, basis: "floor" };
	assert.deepEqual(dollarSettlement({ tokens: COMPLETE, usage: LEDGER, reservedMicros: 2 * USD }), floor, "trusted defaults to false: fail closed");
	assert.deepEqual(dollarSettlement({ trusted: false, tokens: COMPLETE, usage: LEDGER, reservedMicros: 2 * USD }), floor);
	assert.deepEqual(dollarSettlement({ trusted: false, tokens: { ...COMPLETE, calls: 0, cost: 0 }, usage: null, reservedMicros: 2 * USD }), floor, "a forged zero-call line");
	assert.deepEqual(dollarSettlement({ trusted: false, tokens: { ...COMPLETE, cost: 5 }, usage: LEDGER, reservedMicros: 2 * USD }), { settledMicros: 5 * USD, basis: "floor" }, "the floor still never charges less than the reported cost");
	assert.deepEqual(dollarSettlement({ trusted: 1, tokens: COMPLETE, usage: LEDGER, reservedMicros: 2 * USD }), floor, "only true trusts");
});

test("issue #1149: the window plan is the one per-window rule: the windows reserveDollars walks, in its order, and the hold it leaves", async () => {
	const now = new Date("2026-10-17T10:00:00Z");
	const scope = "budget:usd:s:0123456789abcdef";
	const ledgers = [{ keyPrefix: DOLLAR_KEY_PREFIX, caps: { day: 10, week: null, month: 30 } }, { keyPrefix: scope, caps: { day: null, week: 20, month: null } }];
	const plan = dollarWindowPlan({ ledgers, amountMicros: 4, now });
	assert.deepEqual(plan.windows, [
		{ ledger: DOLLAR_KEY_PREFIX, window: "day", key: "budget:usd:2026-10-17", cap: 10, ttl: DAY_TTL_SECONDS },
		{ ledger: DOLLAR_KEY_PREFIX, window: "month", key: "budget:usd:m:2026-10", cap: 30, ttl: MONTH_TTL_SECONDS },
		{ ledger: scope, window: "week", key: `${scope}:w:2026-10-12`, cap: 20, ttl: WEEK_TTL_SECONDS },
	]);
	const reserved = await reserveDollars(keyedRedis(), { ledgers, amountMicros: 4, now });
	assert.deepEqual(reserved, { allowed: true, hold: plan.hold }, "reserveDollars' hold is the window plan's hold");
	assert.deepEqual(dollarWindowPlan({ ledgers, amountMicros: 0, now }), { windows: [], hold: { amountMicros: 0, keys: [] } }, "the zero hold, which carries no ledgers");
	assert.throws(() => dollarWindowPlan({ ledgers, amountMicros: 1.5, now }), TypeError);
});
