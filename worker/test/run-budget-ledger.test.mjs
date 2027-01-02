import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { DAY_TTL_SECONDS, MONTH_TTL_SECONDS, WEEK_TTL_SECONDS } from "../src/budget.mjs";
import { DOLLAR_KEY_PREFIX, dollarLedgers, dollarWindowPlan, holdDeltas, reserveDollars } from "../src/dollar-budget.mjs";
import { MAX_ALLOWED_MODELS } from "../src/model-ref.mjs";
import { RESIDENT_MODELS_MAX } from "../src/residents.mjs";
import { sanitizeJobId } from "../src/run-history.mjs";
import {
	RUN_BUDGET_KEY_PREFIX,
	RUN_BUDGET_MAX_KEYS,
	RUN_BUDGET_STATES,
	RUN_BUDGET_TOO_MANY_WINDOWS,
	RUN_BUDGET_TTL_MS,
	makeRunBudgetLedger,
	runBudgetKeyFor,
	validHold,
} from "../src/run-budget-ledger.mjs";

// Issue #645: the per-run budget ledger. The shape checks and the error paths need no server (a fake client); every
// transition is tested against a real Valkey, because the atomicity of the scripts is the whole argument. DATABASE 5,
// flushed first: the worker and admin Valkey tests already use 0, 2, 7, 8, 9 and 11 to 15, and 5 was free when this
// file was written (grep `pathname = "/N"` and `/N\`` under worker/test and admin/test before taking another).

const AT_MS = Date.parse("2026-10-17T10:00:00.000Z");
const clock = () => AT_MS;

const SCOPE = "budget:usd:s:0123456789abcdef";
const MODEL = "budget:usd:mdl:fedcba9876543210";
const HOLD = Object.freeze({
	amountMicros: 2_000_000,
	keys: ["budget:usd:2026-10-17", `${SCOPE}:2026-10-17`, `${MODEL}:m:2026-10`],
	ledgers: [
		{ keyPrefix: "budget:usd", keys: ["budget:usd:2026-10-17"] },
		{ keyPrefix: SCOPE, keys: [`${SCOPE}:2026-10-17`] },
		{ keyPrefix: MODEL, keys: [`${MODEL}:m:2026-10`] },
	],
});

/** A hold with no window: what the scripts write to the ledger, apart from any window (issue #1156). */
const BARE = Object.freeze({ amountMicros: 2_000_000, keys: [] });

/**
 * Issue #1156: a settle or a release moves the hold and its windows in one script. The tests of the hold's own states
 * settle HOLD with a delta of 0 on each key (its windows keep the reservation, as a settle at the floor leaves them) and
 * release it as BARE, since a release gives every window of the hold it names back, and HOLD's deployment day is a window
 * another test of this file reserves in. Each reads the answer as the move it reports.
 */
const asMove = (answer) => (answer?.moved === true ? "moved" : answer);
const settle = async (l, id, seq, { hold = HOLD, ...opts } = {}) => asMove(await l.settleHold(id, seq, hold, { deltas: hold.keys.map(() => 0), ...opts }));
const release = async (l, id, seq, hold = HOLD) => asMove(await l.releaseHold(id, seq, hold));

/**
 * A held record of HOLD's amount, reserved in no window: since issue #1181 the ledger records a hold only as it reserves
 * it, and the tests of the hold's own states record one without moving any window. Answers `{ ok: true }` when it
 * recorded, else the reserve's own answer (`{ error: "exists" }` for a seq that already has a record).
 */
const held = async (l, id, seq) => {
	const answer = await l.reserveHold(id, seq, { ledgers: [], amountMicros: HOLD.amountMicros, now: new Date(AT_MS) });
	return answer.allowed === true ? { ok: true } : answer;
};

// --- shape and constants (no server) ---------------------------------------------------------------------------

test("the key is the run mirror's sanitized id under run:budget:, and the constants readers share", () => {
	assert.equal(RUN_BUDGET_KEY_PREFIX, "run:budget:");
	assert.equal(runBudgetKeyFor("repeat:abc:17"), `run:budget:${sanitizeJobId("repeat:abc:17")}`);
	assert.equal(runBudgetKeyFor("repeat:abc:17"), "run:budget:repeat_abc_17");
	assert.equal(RUN_BUDGET_TTL_MS, 35 * 24 * 3600 * 1000);
	assert.equal(RUN_BUDGET_MAX_KEYS, 60, "issue #1163: three windows for each of four job-cost ledgers and sixteen model rows");
	assert.deepEqual([...RUN_BUDGET_STATES], ["held", "settled", "released", "settled-crashed"]);
});

/** A ledger of every window, under a prefix of its own. */
const everyWindow = (keyPrefix) => ({ keyPrefix, caps: { day: 9_000_000, week: 9_000_000, month: 9_000_000 } });
const modelRows = (n) => Array.from({ length: n }, (_, i) => everyWindow(`budget:usd:mdl:${String(i).padStart(16, "0")}`));

test("the ledger records a hold only as it reserves it: no method records one a caller reserved itself (#1181)", () => {
	// `recordHold` did, and nothing in the worker called it after #1149; a caller that reserves first and records second
	// leaves a reservation no record names if it dies in between. A method added to the ledger is named here on purpose.
	const l = makeRunBudgetLedger({ redis: {}, now: clock });
	assert.deepEqual(Object.keys(l).sort(), ["claimSlot", "nextSeq", "read", "releaseHold", "remove", "renewDay", "reserveHold", "settleCrashed", "settleHold"]);
});

test("the bound is measured, not guessed: the most windows a job with a model list or a resident can reserve in fit it, and one model row more than a list takes does not (#1163)", () => {
	const plan = (ledgers) => dollarWindowPlan({ ledgers, amountMicros: 1, now: new Date(AT_MS) }).windows.length;
	// A job: the four ledgers that settle to its cost, each with every window, and a model row per listed model.
	const job = dollarLedgers(everyWindow(DOLLAR_KEY_PREFIX).caps, { scope: everyWindow("budget:usd:s:0000000000000001"), project: everyWindow("budget:usd:s:0000000000000002"), other: everyWindow("budget:usd:s:0000000000000003"), models: modelRows(MAX_ALLOWED_MODELS) });
	assert.equal(plan(job), RUN_BUDGET_MAX_KEYS, "a job with the longest model list and every window set fills it exactly");
	// A resident: no `_other` ledger (residents are outside an envelope's split), and at most six model rows.
	const resident = dollarLedgers(everyWindow(DOLLAR_KEY_PREFIX).caps, { scope: everyWindow("budget:usd:s:0000000000000001"), project: everyWindow("budget:usd:s:0000000000000002"), models: modelRows(RESIDENT_MODELS_MAX) });
	assert.equal(plan(resident), 27);
	assert.ok(plan(resident) <= RUN_BUDGET_MAX_KEYS, "every resident fits");
	assert.ok(plan(dollarLedgers(everyWindow(DOLLAR_KEY_PREFIX).caps, { scope: everyWindow("budget:usd:s:0000000000000001"), project: everyWindow("budget:usd:s:0000000000000002"), models: modelRows(4) })) > 16, "the premise: the old bound of 16 refused a resident with four model rows");
	// A job with no list reserves in every model row the file has: one more than a list takes passes the bound.
	assert.ok(plan([...job, ...modelRows(MAX_ALLOWED_MODELS + 1).slice(MAX_ALLOWED_MODELS)]) > RUN_BUDGET_MAX_KEYS);
});

test("reserveHold refuses more windows than a record carries by its own word, before Valkey is asked, and never as bad-hold (#1163)", async () => {
	let asked = 0;
	const l = makeRunBudgetLedger({ redis: { eval: async () => (asked++, [1]) }, now: clock });
	const wide = [everyWindow(DOLLAR_KEY_PREFIX), ...modelRows(20)];
	assert.deepEqual(await l.reserveHold("r", 1, { ledgers: wide, amountMicros: 1, now: new Date(AT_MS) }), { error: RUN_BUDGET_TOO_MANY_WINDOWS, windows: 63 });
	assert.equal(RUN_BUDGET_TOO_MANY_WINDOWS, "too-many-windows");
	assert.equal(asked, 0, "nothing reserved and nothing recorded");
	const fits = [everyWindow(DOLLAR_KEY_PREFIX), ...modelRows(19)];
	assert.equal((await l.reserveHold("r", 1, { ledgers: fits, amountMicros: 1, now: new Date(AT_MS) })).allowed, true, "60 windows reach the script");
	assert.equal(asked, 1);
});

test("validHold keeps reserveDollars' shape and refuses everything else", () => {
	assert.deepEqual(validHold(HOLD), { amountMicros: HOLD.amountMicros, keys: HOLD.keys, ledgers: HOLD.ledgers });
	assert.deepEqual(validHold({ amountMicros: 0, keys: [] }), { amountMicros: 0, keys: [] }, "the zero hold carries no ledgers");
	assert.deepEqual(validHold({ amountMicros: 0, keys: [], extra: "x", note: { a: 1 } }), { amountMicros: 0, keys: [] }, "unknown fields are dropped from a hold without ledgers too");
	assert.deepEqual(Object.keys(validHold({ amountMicros: 3, keys: ["budget:usd:2026-10-17"], extra: "x" })), ["amountMicros", "keys"]);
	assert.deepEqual(validHold({ amountMicros: 5, keys: [], ledgers: [] }), { amountMicros: 5, keys: [], ledgers: [] }, "no active window");
	assert.deepEqual(validHold({ ...HOLD, extra: "x" }), { amountMicros: HOLD.amountMicros, keys: HOLD.keys, ledgers: HOLD.ledgers }, "unknown fields are dropped, not stored");
	const many = Array.from({ length: RUN_BUDGET_MAX_KEYS + 1 }, (_, i) => `budget:usd:s:${String(i).padStart(16, "0")}:2026-10-17`);
	assert.deepEqual(validHold({ amountMicros: 1, keys: many.slice(1) })?.keys.length, RUN_BUDGET_MAX_KEYS, "issue #1163: as many keys as the bound are a hold");
	for (const [why, bad] of [
		["null", null],
		["an array", []],
		["a float", { ...HOLD, amountMicros: 1.5 }],
		["negative", { ...HOLD, amountMicros: -1 }],
		["unsafe", { ...HOLD, amountMicros: 2 ** 53 }],
		["a string amount", { ...HOLD, amountMicros: "2000000" }],
		["keys not an array", { ...HOLD, keys: "budget:usd:2026-10-17" }],
		["a key outside the dollar prefix", { amountMicros: 1, keys: ["budget:2026-10-17"] }],
		["a look-alike prefix", { amountMicros: 1, keys: ["budget:usdx:2026-10-17"] }],
		["a bare prefix", { amountMicros: 1, keys: ["budget:usd:"] }],
		["a non-string key", { amountMicros: 1, keys: [7] }],
		["a duplicate key", { amountMicros: 1, keys: ["budget:usd:2026-10-17", "budget:usd:2026-10-17"] }],
		["one key more than the bound", { amountMicros: 1, keys: many }],
		["ledgers not flattening to keys", { ...HOLD, ledgers: HOLD.ledgers.slice(1) }],
		["ledgers out of order", { ...HOLD, ledgers: [...HOLD.ledgers].reverse() }],
		["a ledger key under another prefix", { amountMicros: 1, keys: [`${SCOPE}:2026-10-17`], ledgers: [{ keyPrefix: MODEL, keys: [`${SCOPE}:2026-10-17`] }] }],
		["a ledger prefix outside the dollar prefix", { amountMicros: 1, keys: ["budget:usd:2026-10-17"], ledgers: [{ keyPrefix: "budget", keys: ["budget:usd:2026-10-17"] }] }],
		["an empty ledger", { amountMicros: 1, keys: [], ledgers: [{ keyPrefix: "budget:usd", keys: [] }] }],
	]) assert.equal(validHold(bad), null, why);
});

test("a ttlMs that is not a positive integer is a wiring defect and throws at construction", () => {
	for (const ttlMs of [0, -1, 1.5, "1000", Number.NaN]) assert.throws(() => makeRunBudgetLedger({ redis: {}, now: clock, ttlMs }), TypeError, String(ttlMs));
});

// --- the resident key family (issue #1136) ----------------------------------------------------------------------

/** A fake client that answers 1 and records every call's command, key and arguments. */
function recorder() {
	const calls = [];
	// The ledger is a script's last key (issue #1156: the hold's windows come first); a move of a hold answers moved.
	return { calls, redis: { eval: async (script, n, ...rest) => (calls.push({ script, key: rest[n - 1], keys: rest.slice(0, n), args: rest.slice(n) }), script.includes("settle_key(") ? [1] : 1), hgetall: async (key) => (calls.push({ key }), {}), del: async (key) => (calls.push({ key }), 1) } };
}

test("a job's ledger keys are byte for byte what they were: run:budget:<sanitized id>, the same scripts and arguments; a settle without an amount writes no amount (#1136)", async () => {
	const { calls, redis } = recorder();
	const l = makeRunBudgetLedger({ redis, now: clock });
	await l.claimSlot("repeat:abc:17");
	await l.nextSeq("repeat:abc:17");
	await held(l, "repeat:abc:17", 1);
	await l.settleHold("repeat:abc:17", 1, HOLD, { deltas: [-1_500_000, -1_500_000, 0] });
	await l.releaseHold("repeat:abc:17", 2, HOLD);
	await l.settleCrashed("repeat:abc:17", 3);
	await l.read("repeat:abc:17");
	await l.remove("repeat:abc:17");
	assert.deepEqual(new Set(calls.map((c) => c.key)), new Set(["run:budget:repeat_abc_17"]));
	// Issue #1156: a settle and a release take the hold's windows first and the ledger last, as the reserve does.
	const [settled, released] = [calls[3], calls[4]];
	assert.deepEqual([settled.keys, released.keys], [[...HOLD.keys, "run:budget:repeat_abc_17"], [...HOLD.keys, "run:budget:repeat_abc_17"]]);
	assert.deepEqual(settled.args, ["1", "settled", String(RUN_BUDGET_TTL_MS), String(AT_MS), "", "0", "-1500000", "-1500000", "0"], "the move script's own arguments, no amount and no mark, then a delta per window");
	assert.deepEqual(released.args, ["2", "released", String(RUN_BUDGET_TTL_MS), String(AT_MS), "", "0", "-2000000", "-2000000", "-2000000"], "a release gives every window the whole hold back");
});

test("under a key prefix the id is used as written: resident:budget:<name>:<day>, never sanitized; a bad prefix throws at construction and a bad id is refused (#1136)", async () => {
	const { calls, redis } = recorder();
	const l = makeRunBudgetLedger({ redis, now: clock, keyPrefix: "resident:budget:" });
	await l.nextSeq("triage:2026-11-30");
	await l.read("triage:2026-11-30");
	assert.deepEqual(calls.map((c) => c.key), ["resident:budget:triage:2026-11-30", "resident:budget:triage:2026-11-30"]);
	for (const id of ["", "a b", "x/y", null, "-x", "x".repeat(201)]) assert.deepEqual(await l.nextSeq(id), { error: "bad-id" }, String(id));
	assert.equal(calls.length, 2, "a refused id asks nothing");
	for (const keyPrefix of ["run:budget:x:", "resident:budget", "", "Resident:", 7]) assert.throws(() => makeRunBudgetLedger({ redis, now: clock, keyPrefix }), TypeError, String(keyPrefix));
	assert.equal(typeof makeRunBudgetLedger({ redis, now: clock, keyPrefix: RUN_BUDGET_KEY_PREFIX }).settleHold, "function", "the runs' own prefix is the default spelled out");
});

test("settle with an amount records it in the same step as the move; an amount that is not micro-dollars, or deltas that are not one safe integer per window, move nothing (#1136, #1156)", async () => {
	const { calls, redis } = recorder();
	const l = makeRunBudgetLedger({ redis, now: clock, keyPrefix: "resident:budget:" });
	assert.deepEqual(await l.settleHold("triage:2026-11-30", 2, BARE, { deltas: [], settledMicros: 2_300 }), { moved: true, statuses: [] });
	assert.match(calls[0].script, /if ARGV\[5\] ~= '' then redis\.call\('HSET', ledger, 'c' \.\. ARGV\[1\], ARGV\[5\]\) end/);
	assert.deepEqual(calls[0].args, ["2", "settled", String(RUN_BUDGET_TTL_MS), String(AT_MS), "2300", "0"]);
	for (const settledMicros of [-1, 1.5, "10", null, Number.NaN]) assert.deepEqual(await l.settleHold("triage:2026-11-30", 2, BARE, { deltas: [], settledMicros }), { error: "bad-amount" }, String(settledMicros));
	for (const deltas of [undefined, [0, 0], [0, 0, 1.5], [0, 0, "1"], [0, 0, 2 ** 53], [0, 0, Number.NaN]]) assert.deepEqual(await l.settleHold("triage:2026-11-30", 2, HOLD, { deltas }), { error: "bad-deltas" }, String(deltas));
	assert.equal(calls.length, 1);
});

test("a settle of a segment that spent its hold writes the day's spent mark in the same step; any other settle passes nothing more (#1136)", async () => {
	const { calls, redis } = recorder();
	const l = makeRunBudgetLedger({ redis, now: clock, keyPrefix: "resident:budget:" });
	assert.deepEqual(await l.settleHold("triage:2026-11-30", 3, BARE, { deltas: [], settledMicros: 900, spent: true }), { moved: true, statuses: [] });
	assert.match(calls[0].script, /if ARGV\[6\] == '1' then redis\.call\('HSET', ledger, 'spent', ARGV\[1\]\) end/);
	assert.deepEqual(calls[0].args, ["3", "settled", String(RUN_BUDGET_TTL_MS), String(AT_MS), "900", "1"]);
	await l.settleHold("triage:2026-11-30", 4, BARE, { deltas: [], settledMicros: 900 });
	assert.deepEqual(calls[1].args, ["4", "settled", String(RUN_BUDGET_TTL_MS), String(AT_MS), "900", "0"], "no mark");
	await l.settleHold("triage:2026-11-30", 5, BARE, { deltas: [], settledMicros: 900, spent: "yes" });
	assert.equal(calls[2].args[5], "0", "only true marks the day");
	await l.settleHold("triage:2026-11-30", 6, BARE, { deltas: [], spent: true });
	assert.deepEqual(calls[3].args.slice(4), ["", "0"], "and only with an amount");
});

// --- error paths (fake clients) ---------------------------------------------------------------------------------

test("a Valkey fault returns { error } with the code and never throws, from every method, sync or async", async () => {
	const failing = (mode) => {
		const fail = (...args) => {
			if (mode === "sync") throw Object.assign(new Error("boom"), { code: "ECONNREFUSED" });
			return Promise.reject(Object.assign(new Error("boom"), { code: "ECONNREFUSED" }));
		};
		return { eval: fail, hgetall: fail, del: fail };
	};
	for (const mode of ["sync", "async"]) {
		const logs = [];
		const l = makeRunBudgetLedger({ redis: failing(mode), now: clock, log: (e, f) => logs.push([e, f]) });
		assert.deepEqual(await l.claimSlot("r"), { error: "ECONNREFUSED" }, mode);
		assert.deepEqual(await l.settleHold("r", 1, HOLD, { deltas: [0, 0, 0] }), { error: "ECONNREFUSED" }, mode);
		assert.deepEqual(await l.releaseHold("r", 1, HOLD), { error: "ECONNREFUSED" }, mode);
		assert.deepEqual(await l.settleCrashed("r", 2), { error: "ECONNREFUSED" }, mode);
		assert.deepEqual(await l.nextSeq("r"), { error: "ECONNREFUSED" }, mode);
		assert.deepEqual(await l.read("r"), { error: "ECONNREFUSED" }, mode);
		assert.deepEqual(await l.remove("r"), { error: "ECONNREFUSED" }, mode);
		assert.deepEqual(await l.renewDay("r", 1), { error: "ECONNREFUSED" }, mode);
		// Issue #1149: the reserve may have run before the fault, so its answer carries the hold for the caller to release.
		const planned = dollarWindowPlan({ ledgers: [{ keyPrefix: SCOPE, caps: { day: 5_000_000, week: null, month: null } }], amountMicros: 1_000_000, now: new Date(AT_MS) }).hold;
		assert.deepEqual(await l.reserveHold("r", 1, { ledgers: [{ keyPrefix: SCOPE, caps: { day: 5_000_000, week: null, month: null } }], amountMicros: 1_000_000, now: new Date(AT_MS) }), { error: "ECONNREFUSED", hold: planned }, mode);
		assert.deepEqual(logs, ["claimSlot", "settleHold", "releaseHold", "settleCrashed", "nextSeq", "read", "remove", "renewDay", "reserveHold"].map((op) => ["run_budget_ledger_error", { op, code: "ECONNREFUSED" }]), "exactly { op, code }, nothing more");
		assert.ok(!JSON.stringify(logs).includes("run:budget") && !JSON.stringify(logs).includes("budget:usd"), "no key and no value in a log line");
	}
	const noCode = makeRunBudgetLedger({ redis: { eval: () => Promise.reject(new Error("x")) }, now: clock });
	assert.deepEqual(await noCode.nextSeq("r"), { error: "valkey" }, "an error with no code still reads as a fault");
});

test("bad arguments are refused before Valkey is asked, as { error }, never thrown", async () => {
	let asked = 0;
	const l = makeRunBudgetLedger({ redis: { eval: async () => (asked++, 1) }, now: clock });
	for (const seq of [0, -1, 1.5, "1", null, Number.NaN]) {
		assert.deepEqual(await l.settleHold("r", seq, HOLD, { deltas: [0, 0, 0] }), { error: "bad-seq" }, String(seq));
		assert.deepEqual(await l.releaseHold("r", seq, HOLD), { error: "bad-seq" }, String(seq));
		assert.deepEqual(await l.settleCrashed("r", seq), { error: "bad-seq" }, String(seq));
	}
	// Issue #1156: a settle or a release takes the hold it moves the windows of, held to the recorded shape.
	for (const hold of [null, { amountMicros: -1, keys: [] }, { ...HOLD, keys: ["budget:9999"] }]) {
		assert.deepEqual(await l.settleHold("r", 1, hold, { deltas: [] }), { error: "bad-hold" }, JSON.stringify(hold));
		assert.deepEqual(await l.releaseHold("r", 1, hold), { error: "bad-hold" }, JSON.stringify(hold));
	}
	// Issue #1149: a reserve refused on its arguments reserved and recorded nothing, so its answer carries no hold.
	const dayCap = [{ keyPrefix: SCOPE, caps: { day: 5_000_000, week: null, month: null } }];
	for (const seq of [0, 1.5, "1"]) assert.deepEqual(await l.reserveHold("r", seq, { ledgers: dayCap, amountMicros: 1 }), { error: "bad-seq" }, String(seq));
	for (const amountMicros of [-1, 1.5, "1", undefined, 2 ** 53]) assert.deepEqual(await l.reserveHold("r", 1, { ledgers: dayCap, amountMicros }), { error: "bad-amount" }, String(amountMicros));
	assert.deepEqual(await l.reserveHold("r", 1, { ledgers: dayCap, amountMicros: 1, now: new Date(Number.NaN) }), { error: "bad-plan" });
	assert.deepEqual(await l.reserveHold("r", 1, { ledgers: [{ keyPrefix: "budget:tokens", caps: { day: 5 } }], amountMicros: 1, now: new Date(AT_MS) }), { error: "bad-hold" }, "a window outside budget:usd is no dollar hold");
	assert.equal(asked, 0);
	const odd = makeRunBudgetLedger({ redis: { eval: async () => "nope" }, now: clock });
	assert.deepEqual(await odd.nextSeq("r"), { error: "bad-reply" }, "a reply that is not a container number is not handed out");
});

// --- against a real Valkey --------------------------------------------------------------------------------------

const valkeyUrl = process.env.VALKEY_TEST_URL;
if (!valkeyUrl && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("run-budget-ledger tests REQUIRE VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const live = valkeyUrl ? false : "VALKEY_TEST_URL not set; the scripts need a real Valkey";

const clients = [];
let flushed = false;
async function client() {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const url = new URL(valkeyUrl);
	url.pathname = "/5";
	const r = makeRedisClient(url.toString());
	r.on("error", () => {});
	clients.push(r);
	if (!flushed) {
		flushed = true;
		await r.flushdb();
	}
	return r;
}
test.after(async () => {
	await Promise.all(clients.map((r) => r.quit().catch(() => {})));
});

let runs = 0;
const runId = (name) => `${name}:${++runs}`;

test("live Valkey: a resident's day hash under its prefix holds the same fields and states; a settle with an amount records c<seq>, which read returns and a run's read never carries (#1136)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock, keyPrefix: "resident:budget:" });
	const id = `triage${++runs}:2026-11-30`;
	assert.equal(await l.nextSeq(id), 1);
	assert.deepEqual(await held(l, id, 1), { ok: true });
	assert.equal(await settle(l, id, 1, { settledMicros: 700_000 }), "moved");
	assert.equal(await settle(l, id, 1, { settledMicros: 1 }), "not-held", "settled once");
	const hash = await r.hgetall(`resident:budget:${id}`);
	assert.deepEqual([hash.s1, hash.c1, hash.seq], ["settled", "700000", "1"]);
	assert.deepEqual((await l.read(id)).holds, [{ seq: 1, state: "settled", amountMicros: 2_000_000, settledMicros: 700_000 }]);
	assert.ok((await r.ttl(`resident:budget:${id}`)) > 34 * 24 * 3600, "the same 35-day TTL");
	const job = makeRunBudgetLedger({ redis: r, now: clock });
	const run = runId("amount");
	await job.nextSeq(run);
	await held(job, run, 1);
	await settle(job, run, 1);
	assert.deepEqual((await job.read(run)).holds, [{ seq: 1, state: "settled", amountMicros: 2_000_000 }], "a run's hold reads as it always did");
	assert.equal(await r.exists(`run:budget:${sanitizeJobId(id)}`), 0, "a resident's day never lands under run:budget:");
});

test("live Valkey: a day is renewed in one step that looks at it as it is then: never while a hold is held, never one marked spent, never a day that is not there, and only upward (#1906)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock, keyPrefix: "resident:budget:" });
	const id = `renew${++runs}:2026-11-30`, key = `resident:budget:${id}`;
	assert.equal(await l.renewDay(id, 700_000), "not-renewed");
	assert.equal(await r.exists(key), 0, "asking makes no day");
	await l.nextSeq(id);
	await held(l, id, 1);
	assert.equal(await l.renewDay(id, 700_000), "not-renewed", "a segment that runs still spends under the old count");
	await settle(l, id, 1, { settledMicros: 700_000 });
	assert.deepEqual(await l.renewDay(id, 700_000), { renewed: true });
	for (const again of [700_000, 699_999]) assert.equal(await l.renewDay(id, again), "not-renewed", "the same ask twice gives one limit");
	assert.deepEqual([(await l.read(id)).moreMicros, (await l.read(id)).moreSeq], [700_000, 1], "and the newest hold of that moment, since only a later crash takes the day again");
	assert.ok((await r.ttl(key)) > 34 * 24 * 3600);
	for (const bad of [0, -1, 1.5, "5"]) assert.deepEqual(await l.renewDay(id, bad), { error: "bad-amount" });
	await r.hset(key, "spent", "1");
	assert.equal(await l.renewDay(id, 900_000), "not-renewed", "a day that was used up is never bought back");
	assert.equal(await r.hget(key, "more"), "700000");
	await r.hset(key, "more", "1e9");
	assert.equal((await l.read(id)).moreMicros, undefined, "one that does not parse adds nothing");
});

test("live Valkey: the spent mark is written only by the settle that moved the hold, and read back as spent: true; a day without it reads as before (#1136)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock, keyPrefix: "resident:budget:" });
	const id = `spent${++runs}:2026-11-30`;
	await l.nextSeq(id);
	await held(l, id, 1);
	assert.equal((await l.read(id)).spent, undefined, "no mark before");
	assert.equal(await settle(l, id, 1, { settledMicros: 1_950_000, spent: true }), "moved");
	assert.equal((await r.hgetall(`resident:budget:${id}`)).spent, "1", "the seq that spent the day");
	assert.equal((await l.read(id)).spent, true);
	const other = `spent${++runs}:2026-11-30`;
	await l.nextSeq(other);
	await held(l, other, 1);
	await settle(l, other, 1, { settledMicros: 5 });
	assert.equal(await settle(l, other, 1, { settledMicros: 5, spent: true }), "not-held", "a hold already settled moves nothing");
	assert.equal((await r.hgetall(`resident:budget:${other}`)).spent, undefined, "and marks nothing");
	assert.equal(Object.hasOwn(await l.read(other), "spent"), false);
});

test("claimSlot is new once, then carried for every later call of the same run", { skip: live }, async () => {
	const l = makeRunBudgetLedger({ redis: await client(), now: clock });
	const id = runId("claim");
	assert.equal(await l.claimSlot(id), "new");
	assert.equal(await l.claimSlot(id), "carried");
	assert.equal(await l.claimSlot(id), "carried");
	assert.equal(await l.claimSlot(runId("claim-other")), "new", "another run's slot is its own");
	assert.deepEqual(await l.read(id), { slot: "held", seq: 0, at: AT_MS, holds: [] });
});

test("two recoveries claiming at once: exactly one reserves the job-count slots", { skip: live }, async () => {
	const [a, b] = [await client(), await client()];
	const id = runId("claim-race");
	const got = await Promise.all([makeRunBudgetLedger({ redis: a, now: clock }).claimSlot(id), makeRunBudgetLedger({ redis: b, now: clock }).claimSlot(id)]);
	assert.deepEqual(got.sort(), ["carried", "new"]);
});

test("settleHold and releaseHold move a hold only from held; the second call is not-held", { skip: live }, async () => {
	const l = makeRunBudgetLedger({ redis: await client(), now: clock });
	const id = runId("move");
	assert.equal(await settle(l, id, 1), "not-held", "no record");
	assert.equal(await release(l, id, 1, BARE), "not-held", "no record");
	assert.deepEqual(await l.read(id), { absent: true }, "a refused move on a missing ledger does not create it");
	for (const seq of [1, 2]) assert.deepEqual(await held(l, id, seq), { ok: true });
	assert.equal(await settle(l, id, 1), "moved");
	assert.equal(await settle(l, id, 1), "not-held");
	assert.equal(await release(l, id, 1, BARE), "not-held", "a settled hold is never released");
	assert.equal(await release(l, id, 2, BARE), "moved");
	assert.equal(await release(l, id, 2, BARE), "not-held", "never released twice");
	assert.equal(await settle(l, id, 2), "not-held");
	assert.equal((await l.settleCrashed(id, 99)).settled.length, 0, "terminal holds are not crash-settled either");
	assert.deepEqual((await l.read(id)).holds.map((h) => [h.seq, h.state]), [[1, "settled"], [2, "released"]]);
});

test("settleCrashed settles only the holds still held below the seq, once", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	const id = runId("crashed");
	assert.equal(await l.claimSlot(id), "new");
	for (let seq = 1; seq <= 5; seq++) assert.deepEqual(await held(l, id, seq), { ok: true });
	assert.equal(await release(l, id, 2, BARE), "moved");
	assert.deepEqual(await l.settleCrashed(id, 4), { settled: [1, 3] }, "2 is released, 4 and 5 are not below");
	assert.deepEqual(await l.settleCrashed(id, 4), { settled: [] }, "a second call finds none");
	assert.deepEqual((await l.read(id)).holds.map((h) => [h.seq, h.state]), [[1, "settled-crashed"], [2, "released"], [3, "settled-crashed"], [4, "held"], [5, "held"]]);
	assert.equal(await settle(l, id, 1), "not-held", "a crash-settled hold is never settled again");
	assert.equal(await release(l, id, 3, BARE), "not-held", "nor released");
	assert.equal((await l.read(id)).slot, "held", "slot and seq are not holds, though they start with s");
	// An absent (never written, or expired) ledger stays absent: no `at`, no TTL, no key. The same id is used for the
	// call and the checks (runId() hands out a new id on every call).
	const none = runId("crashed-none");
	assert.deepEqual(await l.settleCrashed(none, 10), { settled: [] }, "no ledger at all");
	assert.equal(await r.exists(runBudgetKeyFor(none)), 0, "and none is created");
	assert.equal(await r.pttl(runBudgetKeyFor(none)), -2, "nor a TTL set on it");
	assert.deepEqual(await l.read(none), { absent: true });
	// An expired ledger: written, then gone by its own TTL, then crash-settled.
	const expired = runId("crashed-expired");
	await held(l, expired, 1);
	await r.pexpire(runBudgetKeyFor(expired), 1);
	while ((await r.exists(runBudgetKeyFor(expired))) === 1) await new Promise((res) => setTimeout(res, 5));
	assert.deepEqual(await l.settleCrashed(expired, 10), { settled: [] }, "an expired ledger has no holds to settle");
	assert.equal(await r.exists(runBudgetKeyFor(expired)), 0, "and is not revived");
	// A live ledger with nothing held: settleCrashed writes nothing, so neither the TTL nor `at` moves.
	const idle = runId("crashed-idle");
	const later = makeRunBudgetLedger({ redis: r, now: () => AT_MS + 60_000 });
	await held(l, idle, 1);
	await settle(l, idle, 1);
	await r.pexpire(runBudgetKeyFor(idle), 10_000);
	assert.deepEqual(await later.settleCrashed(idle, 10), { settled: [] });
	assert.ok((await r.pttl(runBudgetKeyFor(idle))) <= 10_000, "the TTL is not refreshed when nothing moved");
	assert.equal(Number(await r.hget(runBudgetKeyFor(idle), "at")), AT_MS, "nor is `at` stamped");
	// Ten holds: the comparison is numeric, never lexical ("10" < "4" as text).
	const big = runId("crashed-numeric");
	for (let seq = 1; seq <= 11; seq++) await held(l, big, seq);
	assert.deepEqual(await l.settleCrashed(big, 10), { settled: [1, 2, 3, 4, 5, 6, 7, 8, 9] });
});

test("two settleCrashed calls racing on two clients settle each hold exactly once between them", { skip: live }, async () => {
	const [a, b] = [makeRunBudgetLedger({ redis: await client(), now: clock }), makeRunBudgetLedger({ redis: await client(), now: clock })];
	for (let round = 0; round < 20; round++) {
		const id = runId("crashed-race");
		for (let seq = 1; seq <= 6; seq++) await held(a, id, seq);
		const [x, y] = await Promise.all([a.settleCrashed(id, 6), b.settleCrashed(id, 6)]);
		assert.deepEqual([...x.settled, ...y.settled].sort((p, q) => p - q), [1, 2, 3, 4, 5], `round ${round}: every hold once, none twice`);
		assert.ok(x.settled.length === 0 || y.settled.length === 0, "one script ran first and took them all");
	}
});

test("nextSeq numbers the run's containers 1, 2, 3 and never hands one out twice", { skip: live }, async () => {
	const [a, b] = [makeRunBudgetLedger({ redis: await client(), now: clock }), makeRunBudgetLedger({ redis: await client(), now: clock })];
	const id = runId("seq");
	assert.equal(await a.nextSeq(id), 1);
	assert.equal(await a.nextSeq(id), 2);
	const raced = await Promise.all([a.nextSeq(id), b.nextSeq(id), a.nextSeq(id), b.nextSeq(id)]);
	assert.deepEqual(raced.sort((p, q) => p - q), [3, 4, 5, 6]);
	assert.equal((await a.read(id)).seq, 6);
	assert.equal(await a.nextSeq(runId("seq-other")), 1);
});

test("every write sets the TTL and refreshes it; a refused write does not revive an absent ledger", { skip: live }, async () => {
	const r = await client();
	const ttlMs = 60_000;
	let t = AT_MS;
	const l = makeRunBudgetLedger({ redis: r, now: () => t, ttlMs });
	const id = runId("ttl");
	const key = runBudgetKeyFor(id);
	const fresh = async (why) => {
		const pttl = await r.pttl(key);
		assert.ok(pttl > ttlMs - 5_000 && pttl <= ttlMs, `${why}: pttl ${pttl}`);
	};
	const shorten = () => r.pexpire(key, 1_000);
	assert.equal(await l.claimSlot(id), "new");
	await fresh("claimSlot");
	for (const [why, write] of [
		["claimSlot carried", () => l.claimSlot(id)],
		["nextSeq", () => l.nextSeq(id)],
		["a held record", () => held(l, id, 1)],
		["settleHold", () => settle(l, id, 1)],
		["a held record 2", () => held(l, id, 2)],
		["releaseHold", () => release(l, id, 2, BARE)],
		["a held record 3", () => held(l, id, 3)],
		["settleCrashed", () => l.settleCrashed(id, 4)],
	]) {
		await shorten();
		t += 1_000;
		await write();
		await fresh(why);
		assert.equal(Number(await r.hget(key, "at")), t, `${why} stamps the injected clock`);
	}
	const absent = runId("ttl-absent");
	assert.equal(await settle(l, absent, 1), "not-held");
	assert.equal(await r.exists(runBudgetKeyFor(absent)), 0);
	const def = makeRunBudgetLedger({ redis: r, now: clock });
	const other = runId("ttl-default");
	await def.claimSlot(other);
	const pttl = await r.pttl(runBudgetKeyFor(other));
	assert.ok(pttl > RUN_BUDGET_TTL_MS - 5_000 && pttl <= RUN_BUDGET_TTL_MS, `the default is 35 days: ${pttl}`);
});

test("remove deletes the ledger at the run's end", { skip: live }, async () => {
	const l = makeRunBudgetLedger({ redis: await client(), now: clock });
	const id = runId("remove");
	await l.claimSlot(id);
	await held(l, id, 1);
	assert.deepEqual(await l.remove(id), { ok: true });
	assert.deepEqual(await l.read(id), { absent: true });
	assert.deepEqual(await l.remove(id), { ok: true }, "removing an absent ledger is fine");
});

test("read reports an unparseable hold record as an unknown amount rather than guessing", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	const id = runId("read-bad");
	await r.hset(runBudgetKeyFor(id), "s1", "held", "h1", "{not json");
	assert.deepEqual(await l.read(id), { slot: null, seq: 0, at: null, holds: [{ seq: 1, state: "held", amountMicros: null }] });
});

/** mulberry32: a seeded generator, so a failing interleaving is reproducible from the seed in the message. */
function rng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let x = s;
		x = Math.imul(x ^ (x >>> 15), x | 1);
		x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
		return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
	};
}

test("property: over random interleavings on two clients, no hold leaves a terminal state and none moves twice", { skip: live, timeout: 60_000 }, async () => {
	const ledgers = [makeRunBudgetLedger({ redis: await client(), now: clock }), makeRunBudgetLedger({ redis: await client(), now: clock })];
	const SEQS = 4;
	for (let trial = 0; trial < 40; trial++) {
		const seed = 0x645 + trial;
		const rand = rng(seed);
		const pick = (n) => Math.floor(rand() * n);
		const id = runId("property");
		const recorded = new Map(); // seq -> number of successful records
		const moves = new Map(); // seq -> the terminal states the transitions that succeeded named
		const seen = new Map(); // seq -> the terminal state last read
		const note = (seq, state) => moves.set(seq, [...(moves.get(seq) ?? []), state]);
		for (let step = 0; step < 12; step++) {
			const batch = Array.from({ length: 1 + pick(3) }, () => {
				const l = ledgers[pick(2)];
				const seq = 1 + pick(SEQS);
				switch (pick(4)) {
					case 0:
						return held(l, id, seq).then((r) => r.ok && recorded.set(seq, (recorded.get(seq) ?? 0) + 1));
					case 1:
						return settle(l, id, seq).then((r) => r === "moved" && note(seq, "settled"));
					case 2:
						return release(l, id, seq, BARE).then((r) => r === "moved" && note(seq, "released"));
					default:
						return l.settleCrashed(id, 1 + pick(SEQS + 1)).then((r) => r.settled.forEach((s) => note(s, "settled-crashed")));
				}
			});
			await Promise.all(batch);
			const state = await ledgers[0].read(id);
			for (const h of state.holds ?? []) {
				const before = seen.get(h.seq);
				if (before) assert.equal(h.state, before, `seed ${seed}: hold ${h.seq} left its terminal state ${before}`);
				if (h.state !== "held") seen.set(h.seq, h.state);
			}
		}
		const final = await ledgers[0].read(id);
		const states = new Map((final.holds ?? []).map((h) => [h.seq, h.state]));
		for (let seq = 1; seq <= SEQS; seq++) {
			const m = moves.get(seq) ?? [];
			assert.ok((recorded.get(seq) ?? 0) <= 1, `seed ${seed}: hold ${seq} recorded twice`);
			assert.ok(m.length <= 1, `seed ${seed}: hold ${seq} moved ${m.length} times (${m.join(", ")})`);
			if (m.length === 1) {
				assert.equal(recorded.get(seq), 1, `seed ${seed}: hold ${seq} moved without a record`);
				assert.equal(states.get(seq), m[0], `seed ${seed}: hold ${seq} ends where its one move put it`);
			} else if (recorded.get(seq)) assert.equal(states.get(seq), "held", `seed ${seed}: hold ${seq} is still held`);
			else assert.equal(states.has(seq), false, `seed ${seed}: hold ${seq} was never recorded`);
		}
	}
});

// --- issue #1149: reserve and record in one script -------------------------------------------------------------------

/** A scope ledger of its own per call, so the windows this file's tests reserve in never meet. */
const freshScope = () => `budget:usd:s:${randomBytes(8).toString("hex")}`;
const NOW_DATE = new Date(AT_MS);
const windowsOf = (r, keys) => Promise.all(keys.map(async (k) => [await r.get(k), await r.ttl(k)]));

test("live Valkey: reserveHold reserves every window and records the hold in one step, the windows, TTLs and hold reserveDollars gives (#1149)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	const [a, b] = [freshScope(), freshScope()];
	const caps = { day: 10_000_000, week: 10_000_000, month: 10_000_000 };
	const plain = await reserveDollars(r, { ledgers: [{ keyPrefix: a, caps }], amountMicros: 1_500_000, now: NOW_DATE });
	const id = runId("reserve");
	const got = await l.reserveHold(id, 1, { ledgers: [{ keyPrefix: b, caps }], amountMicros: 1_500_000, now: NOW_DATE });
	assert.equal(got.allowed, true);
	assert.deepEqual(JSON.parse(JSON.stringify(got.hold).replaceAll(b, a)), plain.hold, "the hold reserveDollars gives for the same windows");
	assert.deepEqual(got.hold.keys, [`${b}:2026-10-17`, `${b}:w:2026-10-12`, `${b}:m:2026-10`]);
	const after = await windowsOf(r, got.hold.keys);
	assert.deepEqual(after.map(([v]) => v), ["1500000", "1500000", "1500000"]);
	for (const [[, ttl], max] of after.map((w, i) => [w, [DAY_TTL_SECONDS, WEEK_TTL_SECONDS, MONTH_TTL_SECONDS][i]])) assert.ok(ttl > max - 10 && ttl <= max, `a TTL set on the first write: ${ttl} of ${max}`);
	const hash = await r.hgetall(runBudgetKeyFor(id));
	assert.deepEqual([JSON.parse(hash.h1), hash.s1, hash.at], [got.hold, "held", String(AT_MS)]);
	assert.ok((await r.pttl(runBudgetKeyFor(id))) > RUN_BUDGET_TTL_MS - 60_000, "the ledger's TTL, as every ledger write sets it");
	// A second container of the run adds again, and leaves a window's TTL as it was (set once, never pushed forward).
	await r.expire(got.hold.keys[0], 100);
	assert.equal((await l.reserveHold(id, 2, { ledgers: [{ keyPrefix: b, caps }], amountMicros: 1_500_000, now: NOW_DATE })).allowed, true);
	assert.deepEqual(await windowsOf(r, [got.hold.keys[0]]).then(([[v, ttl]]) => [v, ttl <= 100]), ["3000000", true]);
	assert.deepEqual((await l.read(id)).holds.map((h) => [h.seq, h.state, h.amountMicros]), [[1, "held", 1_500_000], [2, "held", 1_500_000]]);
	// Issue #1156: the release of such a hold gives its windows back in the move's own script.
	assert.deepEqual(await l.releaseHold(id, 2, got.hold), { moved: true, statuses: [0, 0, 0] });
	assert.deepEqual((await windowsOf(r, got.hold.keys)).map(([v]) => v), ["1500000", "1500000", "1500000"]);
});

test("live Valkey: a decision pool's segment, six model rows of three windows beside the folder's and the project's, reserves and records its 24 keys in one step (27 with the deployment's), and settles each ledger to its own amount (#1163)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock, keyPrefix: "resident:budget:" });
	const fresh = () => ({ keyPrefix: freshScope(), caps: { day: 9_000_000, week: 9_000_000, month: 9_000_000 } });
	const models = Array.from({ length: RESIDENT_MODELS_MAX }, () => ({ ...fresh(), keyPrefix: `budget:usd:mdl:${randomBytes(8).toString("hex")}` }));
	const [scope, project] = [fresh(), fresh()];
	// The deployment's own windows are shared by the whole database, so this test gives it none and counts its keys apart.
	const ledgers = dollarLedgers(null, { scope, project, models });
	const id = `pool${++runs}:2026-10-17`;
	const got = await l.reserveHold(id, 1, { ledgers, amountMicros: 2_000_000, now: NOW_DATE });
	assert.equal(got.allowed, true, JSON.stringify(got));
	assert.equal(got.hold.keys.length, 24, "eight ledgers of three windows");
	assert.deepEqual((await windowsOf(r, got.hold.keys)).map(([v]) => v), Array(24).fill("2000000"));
	assert.deepEqual(JSON.parse((await r.hgetall(`resident:budget:${id}`)).h1), got.hold, "the record carries every key");
	// With the deployment's three windows too, a 27-key hold is recorded as well (validHold holds the stored shape).
	assert.deepEqual(validHold({ amountMicros: 1, keys: [...got.hold.keys, "budget:usd:2026-10-17", "budget:usd:w:2026-10-12", "budget:usd:m:2026-10"] })?.keys.length, 27);
	// The settle (issue #1156): the ledger's move, the job-cost part to the segment's cost and each model row to its own,
	// in one script, each window by its own delta.
	const jobCost = new Set([scope.keyPrefix, project.keyPrefix]);
	const called = models[0].keyPrefix;
	const deltas = holdDeltas(got.hold, (p) => (jobCost.has(p) || p === called ? 500_000 : 0));
	assert.deepEqual(deltas, [...Array(9).fill(-1_500_000), ...Array(15).fill(-2_000_000)]);
	assert.deepEqual(await l.settleHold(id, 1, got.hold, { deltas, settledMicros: 500_000 }), { moved: true, statuses: Array(24).fill(0) });
	const after = (await windowsOf(r, got.hold.keys)).map(([v]) => v);
	assert.deepEqual(after.slice(0, 6), Array(6).fill("500000"), "the folder's and the project's windows hold the segment's cost");
	assert.deepEqual(after.slice(6, 9), Array(3).fill("500000"), "the model that was called holds its own");
	assert.deepEqual(after.slice(9), Array(15).fill("0"), "the pool's other members, never called, hold nothing");
	assert.deepEqual((await l.read(id)).holds, [{ seq: 1, state: "settled", amountMicros: 2_000_000, settledMicros: 500_000 }]);
});

test("live Valkey: a refused reserve writes nothing, a later window's refusal included, and answers reserveDollars' refusal with nothing stranded (#1149)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	const [a, b] = [freshScope(), freshScope()];
	const caps = { day: 10_000_000, week: 3_000_000, month: null };
	for (const p of [a, b]) {
		await r.set(`${p}:2026-10-17`, "1000000", "EX", 500);
		await r.set(`${p}:w:2026-10-12`, "2000000", "EX", 600);
	}
	const plain = await reserveDollars(r, { ledgers: [{ keyPrefix: a, caps }], amountMicros: 1_500_000, now: NOW_DATE });
	const id = runId("refused");
	const before = await windowsOf(r, [`${b}:2026-10-17`, `${b}:w:2026-10-12`]);
	const got = await l.reserveHold(id, 1, { ledgers: [{ keyPrefix: b, caps }], amountMicros: 1_500_000, now: NOW_DATE });
	assert.deepEqual(got, { ...plain, ledger: b, stranded: 0 });
	assert.deepEqual(got, { allowed: false, reason: "dollar-cap", ledger: b, window: "week", reservedMicros: 3_500_000, capMicros: 3_000_000, stranded: 0 });
	assert.deepEqual(await windowsOf(r, [`${b}:2026-10-17`, `${b}:w:2026-10-12`]), before, "the day that fitted was never incremented, so nothing is given back");
	assert.equal(await r.exists(runBudgetKeyFor(id)), 0, "and no record");
	// A total EQUAL to the cap fits, as in reserveDollars.
	assert.equal((await l.reserveHold(id, 1, { ledgers: [{ keyPrefix: b, caps }], amountMicros: 1_000_000, now: NOW_DATE })).allowed, true);
	assert.equal(await r.get(`${b}:w:2026-10-12`), "3000000");
});

test("live Valkey: a seq that already has a record reserves nothing, and a window that is not an integer stops the script before any write (#1149)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	const scope = freshScope();
	const ledgers = [{ keyPrefix: scope, caps: { day: 10_000_000, week: null, month: null } }];
	const id = runId("taken");
	const first = await l.reserveHold(id, 1, { ledgers, amountMicros: 2_000_000, now: NOW_DATE });
	assert.equal(first.allowed, true);
	assert.equal(await settle(l, id, 1, { hold: first.hold }), "moved");
	assert.deepEqual(await l.reserveHold(id, 1, { ledgers, amountMicros: 2_000_000, now: NOW_DATE }), { error: "exists" }, "no hold: nothing ran that a release could find");
	assert.equal(await r.get(`${scope}:2026-10-17`), "2000000", "not reserved twice");
	assert.equal((await l.read(id)).holds[0].state, "settled", "a terminal hold is never put back to held");
	const odd = freshScope();
	await r.set(`${odd}:m:2026-10`, "twelve");
	const bad = await l.reserveHold(runId("odd"), 1, { ledgers: [{ keyPrefix: scope, caps: { day: 10_000_000, week: null, month: null } }, { keyPrefix: odd, caps: { day: null, week: null, month: 10_000_000 } }], amountMicros: 1, now: NOW_DATE });
	assert.equal(typeof bad.error, "string");
	assert.equal(await r.get(`${scope}:2026-10-17`), "2000000", "the window before it untouched");
	// The zero hold: no window, the record only, as reserveDollars gives it.
	const zero = runId("zero");
	assert.deepEqual(await l.reserveHold(zero, 1, { ledgers, amountMicros: 0, now: NOW_DATE }), { allowed: true, hold: { amountMicros: 0, keys: [] } });
	assert.equal(await r.hget(runBudgetKeyFor(zero), "h1"), JSON.stringify({ amountMicros: 0, keys: [] }));
});

test("live Valkey: a window value INCRBY would refuse (a leading zero, -0, past the signed 64-bit range) errors before any window moves; Redis's own extremes still reserve or refuse as INCRBY would (#1149)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	for (const odd of ["007", "-0", "12345678901234567890", "9223372036854775808", "-9223372036854775809", "+5", "0x10"]) {
		const [first, second] = [freshScope(), freshScope()];
		await r.set(`${second}:2026-10-17`, odd);
		const id = runId("odd");
		const got = await l.reserveHold(id, 1, { ledgers: [{ keyPrefix: first, caps: { day: 10_000_000, week: null, month: null } }, { keyPrefix: second, caps: { day: 10_000_000, week: null, month: null } }], amountMicros: 2_000_000, now: NOW_DATE });
		assert.equal(typeof got.error, "string", odd);
		assert.equal(await r.get(`${first}:2026-10-17`), null, `${odd}: the window before it never moved`);
		assert.equal(await r.get(`${second}:2026-10-17`), odd, `${odd}: nor the odd one`);
		assert.equal(await r.exists(runBudgetKeyFor(id)), 0, `${odd}: and no record`);
		assert.equal(await release(l, id, 1, got.hold), "not-held", `${odd}: so a release after the error finds nothing to give back, and nothing was taken`);
		assert.equal(await r.get(`${first}:2026-10-17`), null, `${odd}: and gives nothing back`);
	}
	// The grammar is INCRBY's own, not narrower: its least value takes an increment, and its greatest is over any cap.
	const low = freshScope();
	await r.set(`${low}:2026-10-17`, "-9223372036854775808");
	assert.equal((await l.reserveHold(runId("low"), 1, { ledgers: [{ keyPrefix: low, caps: { day: 10_000_000, week: null, month: null } }], amountMicros: 2_000_000, now: NOW_DATE })).allowed, true);
	assert.equal(await r.get(`${low}:2026-10-17`), "-9223372036852775808");
	const high = freshScope();
	await r.set(`${high}:2026-10-17`, "9223372036854775807");
	assert.equal((await l.reserveHold(runId("high"), 1, { ledgers: [{ keyPrefix: high, caps: { day: 10_000_000, week: null, month: null } }], amountMicros: 2_000_000, now: NOW_DATE })).reason, "dollar-cap");
	assert.equal(await r.get(`${high}:2026-10-17`), "9223372036854775807");
	for (const zero of ["0", "-1", "1"]) {
		const ok = freshScope();
		await r.set(`${ok}:2026-10-17`, zero);
		assert.equal((await l.reserveHold(runId("ok"), 1, { ledgers: [{ keyPrefix: ok, caps: { day: 10_000_000, week: null, month: null } }], amountMicros: 2_000_000, now: NOW_DATE })).allowed, true, zero);
	}
});

test("live Valkey: a reserve whose reply is lost, followed by the ledger's release, comes out even whether or not the script ran (#1149, #1156)", { skip: live }, async () => {
	const r = await client();
	for (const ran of [true, false]) {
		const scope = freshScope();
		const ledgers = [{ keyPrefix: scope, caps: { day: 10_000_000, week: null, month: 10_000_000 } }];
		const keys = [`${scope}:2026-10-17`, `${scope}:m:2026-10`];
		// The same connection: the script goes out (or not), the reply never comes back, and the release follows it.
		const lossy = { hgetall: (...a) => r.hgetall(...a), del: (...a) => r.del(...a), eval: async (...a) => {
			if (lossy.lose) {
				lossy.lose = false;
				if (ran) await r.eval(...a);
				throw Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT" });
			}
			return r.eval(...a);
		} };
		lossy.lose = true;
		const l = makeRunBudgetLedger({ redis: lossy, now: clock });
		const id = runId("lost");
		const got = await l.reserveHold(id, 1, { ledgers, amountMicros: 2_000_000, now: NOW_DATE });
		assert.equal(got.error, "ETIMEDOUT");
		assert.deepEqual(got.hold.keys, keys, "the hold the script would have recorded");
		assert.deepEqual(await r.mget(keys), ran ? ["2000000", "2000000"] : [null, null]);
		assert.equal(await release(l, id, 1, got.hold), ran ? "moved" : "not-held");
		assert.deepEqual((await r.mget(keys)).map((v) => Number(v ?? 0)), [0, 0], ran ? "given back in the release's own step" : "never reserved, nothing given back");
		assert.deepEqual(await r.mget(keys), ran ? ["0", "0"] : [null, null], "a window the reserve never wrote is not created by the release");
		assert.equal((await l.read(id)).holds?.[0]?.state ?? null, ran ? "released" : null);
	}
});

test("live Valkey: reserves racing at a window's last room on four clients: exactly the ones that fit are reserved and recorded (#1149)", { skip: live, timeout: 30_000 }, async () => {
	const raw = await client();
	const ledgerOn = await Promise.all([1, 2, 3, 4].map(async () => makeRunBudgetLedger({ redis: await client(), now: clock })));
	for (const [cap, racers] of [[3_000_000, 2], [10_000_000, 9], [4_000_000, 8]]) {
		for (let round = 0; round < 5; round++) {
			const scope = freshScope();
			const ledgers = [{ keyPrefix: scope, caps: { day: cap, week: null, month: null } }];
			const ids = Array.from({ length: racers }, () => runId("race"));
			const got = await Promise.all(ids.map((id, i) => ledgerOn[i % 4].reserveHold(id, 1, { ledgers, amountMicros: 2_000_000, now: NOW_DATE })));
			const fits = Math.min(racers, Math.floor(cap / 2_000_000));
			assert.equal(got.filter((g) => g.allowed === true).length, fits, `cap ${cap}, ${racers} racers`);
			assert.ok(got.every((g) => g.allowed === true || g.reason === "dollar-cap"), JSON.stringify(got));
			assert.equal(Number(await raw.get(`${scope}:2026-10-17`)), fits * 2_000_000, "the window holds exactly the reserves that fit");
			const recorded = (await Promise.all(ids.map((id) => ledgerOn[0].read(id)))).filter((h) => h.holds?.[0]?.state === "held").length;
			assert.equal(recorded, fits, "each one that fits is recorded, and none that did not");
		}
	}
});

// --- issue #1156: a settle or a release moves the hold and its windows in one script --------------------------------

/** A hold of `amountMicros` reserved and recorded under `id` as container 1, over a day and a month of `ledgers` fresh scopes. */
async function reserved(l, id, { scopes = 2, amountMicros = 2_000_000 } = {}) {
	const ledgers = Array.from({ length: scopes }, () => ({ keyPrefix: freshScope(), caps: { day: 10_000_000, week: null, month: 10_000_000 } }));
	const got = await l.reserveHold(id, 1, { ledgers, amountMicros, now: NOW_DATE });
	assert.equal(got.allowed, true, JSON.stringify(got));
	return got.hold;
}

test("live Valkey: a release gives every window back with the move, a settle moves each window by its own delta, and a hold that is not held moves no window (#1156)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	const id = runId("hold-move");
	const hold = await reserved(l, id);
	assert.deepEqual(await l.releaseHold(id, 1, hold), { moved: true, statuses: [0, 0, 0, 0] });
	assert.deepEqual((await windowsOf(r, hold.keys)).map(([v]) => v), ["0", "0", "0", "0"]);
	assert.equal((await l.read(id)).holds[0].state, "released");
	// Once released, neither a second release nor a settle moves a window: either would give the money back twice.
	await r.set(hold.keys[0], "700000", "KEEPTTL");
	assert.equal(await l.releaseHold(id, 1, hold), "not-held");
	assert.equal(await l.settleHold(id, 1, hold, { deltas: hold.keys.map(() => -2_000_000) }), "not-held");
	assert.deepEqual((await windowsOf(r, hold.keys)).map(([v]) => v), ["700000", "0", "0", "0"], "not-held moved nothing");
	// A settle to a different amount per part: the first scope's two windows to its cost, the other's kept, a run's
	// settle writing no amount field.
	const other = runId("hold-settle");
	const held = await reserved(l, other);
	const deltas = holdDeltas(held, (prefix) => (prefix === held.ledgers[0].keyPrefix ? 300_000 : null));
	assert.deepEqual(deltas, [-1_700_000, -1_700_000, 0, 0]);
	assert.deepEqual(await l.settleHold(other, 1, held, { deltas }), { moved: true, statuses: [0, 0, 0, 0] });
	assert.deepEqual((await windowsOf(r, held.keys)).map(([v]) => v), ["300000", "300000", "2000000", "2000000"]);
	assert.deepEqual((await l.read(other)).holds, [{ seq: 1, state: "settled", amountMicros: 2_000_000 }], "no c1 on a run's hold");
	// A settle above the reservation is charged in full.
	const over = runId("hold-over");
	const above = await reserved(l, over, { scopes: 1 });
	assert.deepEqual(await l.settleHold(over, 1, above, { deltas: [500_000, 500_000] }), { moved: true, statuses: [0, 0] });
	assert.deepEqual((await windowsOf(r, above.keys)).map(([v]) => v), ["2500000", "2500000"]);
});

test("live Valkey: each window under the per-key rule: a missing one skipped and never recreated, one below 0 clamped back keeping its TTL, a delta of 0 writing nothing (#1156)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	const id = runId("hold-rule");
	const hold = await reserved(l, id, { scopes: 3 });
	const [gone, low, kept, absent, moved] = hold.keys;
	await r.del(gone);
	await r.del(absent);
	await r.set(low, "500000", "KEEPTTL");
	await r.expire(kept, 100);
	assert.deepEqual(await l.settleHold(id, 1, hold, { deltas: [-1_000_000, -1_000_000, 0, 0, -1_000_000, -1_000_000] }), { moved: true, statuses: [1, 2, 0, 0, 0, 0] });
	assert.equal(await r.exists(gone), 0, "not recreated");
	assert.equal(await r.get(low), "0", "clamped at 0");
	assert.ok((await r.ttl(low)) > 0, "and still expires");
	assert.deepEqual([await r.get(kept), (await r.ttl(kept)) <= 100], ["2000000", true], "a delta of 0 leaves the window as it was");
	assert.equal(await r.exists(absent), 0, "and asks nothing of a window it does not move, not even whether it is there (status 0)");
	assert.equal(await r.get(moved), "1000000");
	assert.equal((await l.read(id)).holds[0].state, "settled");
});

test("live Valkey: a window INCRBY would refuse stops a settle or a release before anything is written, the hold still held and every window as it was (#1156)", { skip: live }, async () => {
	const r = await client();
	const l = makeRunBudgetLedger({ redis: r, now: clock });
	for (const [what, odd] of [["text", async (k) => r.set(k, "twelve")], ["a leading zero", async (k) => r.set(k, "007")], ["nineteen digits", async (k) => r.set(k, "1000000000000000000")], ["a hash", async (k) => (await r.del(k), r.hset(k, "f", "1"))]]) {
		for (const op of ["releaseHold", "settleHold"]) {
			const id = runId("hold-odd");
			const hold = await reserved(l, id);
			await odd(hold.keys[3]);
			const before = await r.hgetall(runBudgetKeyFor(id));
			const got = op === "releaseHold" ? await l.releaseHold(id, 1, hold) : await l.settleHold(id, 1, hold, { deltas: hold.keys.map(() => -1_000_000) });
			assert.equal(typeof got.error, "string", `${what}, ${op}`);
			assert.deepEqual((await windowsOf(r, hold.keys.slice(0, 3))).map(([v]) => v), ["2000000", "2000000", "2000000"], `${what}, ${op}: no window before it moved`);
			assert.deepEqual(await r.hgetall(runBudgetKeyFor(id)), before, `${what}, ${op}: nor the record`);
			assert.equal((await l.read(id)).holds[0].state, "held", `${what}, ${op}: so a recovery floors it, and the windows hold that floor`);
		}
	}
	// Eighteen digits still settles: a delta stays inside INCRBY's range.
	const id = runId("hold-wide");
	const hold = await reserved(l, id, { scopes: 1 });
	await r.set(hold.keys[0], "999999999999999999", "KEEPTTL");
	assert.deepEqual(await l.releaseHold(id, 1, hold), { moved: true, statuses: [0, 0] });
	assert.equal(await r.get(hold.keys[0]), "999999999997999999");
});

test("live Valkey: settles and releases racing on four clients move a hold and its windows exactly once between them (#1156)", { skip: live, timeout: 30_000 }, async () => {
	const ledgerOn = await Promise.all([1, 2, 3, 4].map(async () => makeRunBudgetLedger({ redis: await client(), now: clock })));
	const r = await client();
	for (let round = 0; round < 10; round++) {
		const id = runId("hold-race");
		const hold = await reserved(ledgerOn[0], id);
		const moves = ledgerOn.flatMap((l, i) => [l.settleHold(id, 1, hold, { deltas: hold.keys.map(() => -1_500_000 + i) }), l.releaseHold(id, 1, hold)]);
		const answers = await Promise.all(moves);
		const moved = answers.filter((a) => a?.moved === true);
		assert.equal(moved.length, 1, `round ${round}: one move`);
		assert.equal(answers.filter((a) => a === "not-held").length, answers.length - 1, `round ${round}: every other one moved nothing`);
		const state = (await ledgerOn[0].read(id)).holds[0].state;
		const values = (await windowsOf(r, hold.keys)).map(([v]) => Number(v));
		// The winner is a settle at an even index (ledger i's delta, `-1_500_000 + i`) or a release at an odd one.
		const winner = answers.findIndex((a) => a?.moved === true);
		assert.equal(state, winner % 2 === 0 ? "settled" : "released");
		assert.deepEqual(values, hold.keys.map(() => (winner % 2 === 0 ? 500_000 + winner / 2 : 0)), `round ${round}: the windows moved once, by the winner's deltas`);
	}
});
