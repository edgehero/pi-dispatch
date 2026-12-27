import assert from "node:assert/strict";
import { test } from "node:test";
import { createExitWriter } from "../../image/runner/src/exit-line.mjs";
import { SPENT_FIELDS } from "../../image/runner/src/spent.mjs";
import { dollarSettlement, FLOOR_COUNTERS } from "../src/dollar-budget.mjs";
import { openRunSpent, parseRunSpent, readRunSpent, RUN_SPENT_TTL_MS, runSpentKeyFor, spentLine, spentOf } from "../src/run-spent.mjs";

const T0 = 1_800_000_000_000;
const KEY = "5e".repeat(32);
const signed = (tokens, key = KEY) => {
	let line = "";
	createExitWriter({ key, jobId: "j", write: (text) => (line = text), exit: () => {} }).writeSpent(tokens);
	return line.trim();
};
const store = (held = new Map()) => ({ held, sets: [], async del(k) { return held.delete(k) ? 1 : 0; }, async get(k) { return held.get(k) ?? null; }, async set(k, v, ...rest) { this.sets.push([k, JSON.parse(v), ...rest]); held.set(k, v); return "OK"; } });

test("the amounts are the settlement's own reading of the same numbers", () => {
	const full = { metered: true, cost: 0.1 + 0.2, costNotional: 0.1, unpriced: 0, unpricedNotional: 0, costUnreported: 0, costUnreportedNotional: 0, unmeteredChildren: 0 };
	const spent = spentOf(full);
	assert.deepEqual(spent, { billedMicros: 200_001, planMicros: 100_000, atLeast: false, planAtLeast: false });
	const exit = { ...full, costCapMicros: 1_000_000, calls: 2, unresolved: 0, boundExceeded: 0, longContext: 0, costUnjudged: 0, costUnanswered: 0 };
	assert.equal(dollarSettlement({ tokens: exit, usage: {}, reservedMicros: 1_000_000, trusted: true }).settledMicros, spent.billedMicros);
	for (const key of FLOOR_COUNTERS.filter((k) => k !== "unresolved")) assert.equal(spentOf({ ...full, [key]: 1 }).atLeast, true, key);
	// A call on a plan whose price is not known takes nothing from the cap; a part that is no part of its count does.
	for (const more of [{ unpriced: 1, unpricedNotional: 1 }, { costUnreported: 2, costUnreportedNotional: 2 }, { unpriced: 2, unpricedNotional: 1 }, { unpriced: 1, unpricedNotional: 2 }]) {
		const { basis } = dollarSettlement({ tokens: { ...exit, ...more }, usage: {}, reservedMicros: 1_000_000, trusted: true });
		assert.equal(spentOf({ ...full, ...more }).atLeast, basis === "floor", JSON.stringify(more));
	}
	assert.deepEqual([{}, { unpriced: 1 }, { unpriced: 1, unpricedNotional: 1 }, { costUnreported: 1, costUnreportedNotional: 1 }].map((more) => spentOf({ ...full, ...more })).map((s) => [s.atLeast, s.planAtLeast]), [[false, false], [true, false], [false, true], [false, true]], "each amount says it of itself");
	for (const bad of [null, {}, { cost: 1 }, { metered: true }, { metered: true, cost: -1 }, { metered: true, cost: 0.1, costNotional: 0.2 }, { metered: true, cost: "1" }, { metered: true, cost: Infinity }]) assert.equal(spentOf(bad), null, JSON.stringify(bad));
	assert.equal(spentOf({ ...full, unresolved: 1 }).atLeast, false, "a call under way is what 'so far' says");
	assert.deepEqual([...Object.keys(full), ...FLOOR_COUNTERS].filter((key) => key !== "unresolved" && !SPENT_FIELDS.includes(key)), [], "the runner says every field this reads");
});

test("only a line this attempt's key signed is an amount: a tool's own line, another key's and another event's are none", () => {
	const tokens = { metered: true, cost: 0.42 };
	assert.deepEqual(spentLine(signed(tokens), KEY), { billedMicros: 420_000, planMicros: 0, atLeast: false, planAtLeast: false });
	assert.equal(spentLine(signed(tokens, "a7".repeat(32)), KEY), null);
	assert.equal(spentLine(JSON.stringify({ event: "spent", jobId: "j", tokens }), KEY), null);
	assert.equal(spentLine(signed(tokens).replace("0.42", "0.01"), KEY), null, "a changed amount");
	assert.equal(spentLine(signed(tokens).replace('"spent"', '"exit"'), KEY), null);
	assert.equal(spentLine(signed({ metered: true }), KEY), null);
});

test("the newest amount stands under the run's id with the run's cap, and amounts that come faster than Valkey answers leave the last", async () => {
	const redis = store();
	const teller = openRunSpent({ redis, runId: "repeat:x:1", capMicros: 5_000_000, now: () => T0 });
	for (const billedMicros of [1, 2, 3]) teller.said({ billedMicros, planMicros: 0, atLeast: false, planAtLeast: false });
	await teller.idle();
	assert.deepEqual(redis.sets, [["run:spent:repeat_x_1", { v: 1, at: T0, billedMicros: 3, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: 5_000_000 }, "PX", RUN_SPENT_TTL_MS]]);
	assert.deepEqual(await readRunSpent(redis, "repeat:x:1", { sinceMs: T0 }), { at: T0, billedMicros: 3, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: 5_000_000 });
	assert.deepEqual(await readRunSpent(redis, "repeat:x:1", { sinceMs: T0 + 1 }), { absent: true }, "an earlier attempt's");
	assert.deepEqual(await readRunSpent(redis, "other"), { absent: true });
	assert.deepEqual(await readRunSpent({ get: () => new Promise(() => {}) }, "x", { timeoutMs: 5 }), { unreadable: true });
});

test("issue #1606: what the credit of a plan pays says so in every amount, also after a sleep, and an amount of a run it does not pay says nothing", async () => {
	const redis = store();
	const first = openRunSpent({ redis, runId: "r", capMicros: 5_000_000, credit: true, now: () => T0 });
	first.said({ billedMicros: 700_000, planMicros: 0, atLeast: false, planAtLeast: false });
	await first.idle();
	assert.deepEqual(await readRunSpent(redis, "r"), { at: T0, billedMicros: 700_000, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: 5_000_000, credit: true });
	const woken = openRunSpent({ redis, runId: "r", goesOn: true, credit: true, now: () => T0 + 1 });
	await woken.idle();
	assert.equal((await readRunSpent(redis, "r")).credit, true);
	const retried = openRunSpent({ redis, runId: "r", now: () => T0 + 2 });
	retried.said({ billedMicros: 1, planMicros: 0, atLeast: false, planAtLeast: false });
	await retried.idle();
	assert.equal(Object.hasOwn(await readRunSpent(redis, "r"), "credit"), false);
	assert.equal(Object.hasOwn(parseRunSpent(JSON.stringify({ v: 1, at: T0, billedMicros: 1, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: null, credit: "yes" })), "credit"), false);
});

test("a run that goes on in a new container adds to what came before and keeps the cap it began with; a new attempt starts at nothing", async () => {
	const redis = store();
	const first = openRunSpent({ redis, runId: "r", capMicros: 5_000_000, now: () => T0 });
	first.said({ billedMicros: 700_000, planMicros: 10, atLeast: false, planAtLeast: false });
	await first.idle();
	const woken = openRunSpent({ redis, runId: "r", goesOn: true, capMicros: 4_300_000, now: () => T0 + 9 });
	await woken.idle();
	assert.deepEqual((await readRunSpent(redis, "r", { sinceMs: T0 + 9 })).billedMicros, 700_000, "said again at once, as this container's");
	woken.said({ billedMicros: 100_000, planMicros: 5, atLeast: true, planAtLeast: true });
	await woken.idle();
	assert.deepEqual(await readRunSpent(redis, "r"), { at: T0 + 9, billedMicros: 800_000, planMicros: 15, atLeast: true, planAtLeast: true, capMicros: 5_000_000 });
	const third = openRunSpent({ redis, runId: "r", goesOn: true, now: () => T0 + 12 });
	third.said({ billedMicros: 1, planMicros: 1, atLeast: false, planAtLeast: false });
	await third.idle();
	assert.deepEqual(await readRunSpent(redis, "r"), { at: T0 + 12, billedMicros: 800_001, planMicros: 16, atLeast: true, planAtLeast: true, capMicros: 5_000_000 });
	const retried = openRunSpent({ redis, runId: "r", capMicros: 5_000_000, now: () => T0 + 20 });
	retried.said({ billedMicros: 1, planMicros: 0, atLeast: false, planAtLeast: false });
	await retried.idle();
	assert.equal((await readRunSpent(redis, "r")).billedMicros, 1);
	const lost = openRunSpent({ redis: store(), runId: "r", goesOn: true, now: () => T0 });
	lost.said({ billedMicros: 1, planMicros: 0, atLeast: false, planAtLeast: false });
	await lost.idle();
	const empty = store();
	const after = openRunSpent({ redis: empty, runId: "r", goesOn: true, now: () => T0 });
	after.said({ billedMicros: 1, planMicros: 0, atLeast: false, planAtLeast: false });
	await after.idle();
	assert.equal(empty.sets[0][1].atLeast, true, "what came before is gone, so this much at least");
});

test("a Valkey that does not answer is said once and stops nothing; a stored value that is not one is none", async () => {
	const logs = [];
	const teller = openRunSpent({ redis: { set: () => new Promise(() => {}) }, runId: "r", now: () => T0, timeoutMs: 5, log: (event) => logs.push(event) });
	for (let i = 0; i < 3; i += 1) {
		teller.said({ billedMicros: i, planMicros: 0, atLeast: false, planAtLeast: false });
		await teller.idle();
	}
	assert.deepEqual(logs, ["run_spent_unavailable"]);
	const good = { v: 1, at: T0, billedMicros: 1, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: null };
	assert.ok(parseRunSpent(JSON.stringify(good)));
	for (const bad of [{ v: 2 }, { at: 0 }, { billedMicros: -1 }, { planMicros: 0.5 }, { atLeast: "no" }, { planAtLeast: undefined }, { capMicros: 0 }]) assert.equal(parseRunSpent(JSON.stringify({ ...good, ...bad })), null, JSON.stringify(bad));
	assert.equal(parseRunSpent("nonsense"), null);
	assert.equal(runSpentKeyFor("a/b"), "run:spent:a_b");
});

test("an amount only grows: a signed line a tool wrote again is passed over, and a call of no known price stays said", async () => {
	const redis = store();
	const teller = openRunSpent({ redis, runId: "r", now: () => T0 });
	for (const said of [{ billedMicros: 10_000, planMicros: 0, atLeast: true, planAtLeast: true }, { billedMicros: 4_200_000, planMicros: 0, atLeast: true, planAtLeast: false }, { billedMicros: 4_200_000, planMicros: 0, atLeast: false, planAtLeast: false }, { billedMicros: 10_000, planMicros: 0, atLeast: false, planAtLeast: false }]) {
		teller.said(said);
		await teller.idle();
	}
	const { billedMicros, atLeast, planAtLeast } = await readRunSpent(redis, "r");
	assert.deepEqual({ billedMicros, atLeast, planAtLeast }, { billedMicros: 4_200_000, atLeast: true, planAtLeast: true });
});

test("a recovery of a new attempt that said nothing yet never takes the failed attempt's amount for its own", async () => {
	const redis = store();
	const failed = openRunSpent({ redis, runId: "r", now: () => T0 });
	failed.said({ billedMicros: 3_000_000, planMicros: 0, atLeast: false, planAtLeast: false });
	await failed.idle();
	await openRunSpent({ redis, runId: "r", now: () => T0 + 1 }).idle();
	const recovery = openRunSpent({ redis, runId: "r", goesOn: true, now: () => T0 + 2 });
	recovery.said({ billedMicros: 100_000, planMicros: 0, atLeast: false, planAtLeast: false });
	await recovery.idle();
	const { billedMicros, atLeast } = await readRunSpent(redis, "r");
	assert.deepEqual({ billedMicros, atLeast }, { billedMicros: 100_000, atLeast: true }, "what the lost container spent is not known");
});

test("an amount is never written before what came before it was read, or cleared by a new attempt", async () => {
	const failing = (op, times) => {
		const redis = store();
		const real = redis[op].bind(redis);
		let left = times;
		redis[op] = async (...args) => {
			if (left-- > 0) throw new Error("no answer");
			return real(...args);
		};
		return redis;
	};
	const held = JSON.stringify({ v: 1, at: T0, billedMicros: 3_000_000, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: 5_000_000 });
	const said = (billedMicros) => ({ billedMicros, planMicros: 0, atLeast: false, planAtLeast: false });
	const reads = failing("get", 2);
	reads.held.set("run:spent:r", held);
	const woken = openRunSpent({ redis: reads, runId: "r", goesOn: true, capMicros: 2_000_000, now: () => T0 + 1 });
	await woken.idle();
	woken.said(said(100_000));
	await woken.idle();
	assert.equal(reads.held.get("run:spent:r"), held, "nothing was written over what could not be read");
	woken.said(said(200_000));
	await woken.idle();
	assert.deepEqual(await readRunSpent(reads, "r"), { at: T0 + 1, billedMicros: 3_200_000, planMicros: 0, atLeast: false, planAtLeast: false, capMicros: 5_000_000 });
	woken.said(said(300_000));
	await woken.idle();
	assert.equal((await readRunSpent(reads, "r")).billedMicros, 3_300_000, "what came before is read once");
	const clears = failing("del", 1);
	clears.held.set("run:spent:r", held);
	const again = openRunSpent({ redis: clears, runId: "r", now: () => T0 + 2 });
	await again.idle();
	again.said(said(1));
	await again.idle();
	assert.equal(clears.held.size, 1);
	assert.equal((await readRunSpent(clears, "r")).billedMicros, 1);
});

test("a line packed with anchors costs one signature, and a genuine line glued behind one is still found", () => {
	const packed = `${'{"event":"spent"'.repeat(16_000)},"auth":"${"ab".repeat(32)}"}`;
	const began = process.hrtime.bigint();
	assert.equal(spentLine(packed, KEY), null);
	assert.ok(Number(process.hrtime.bigint() - began) / 1e6 < 100, "a quarter megabyte of them took over a second");
	assert.equal(spentLine(`{"event":"spent"${signed({ metered: true, cost: 0.42 })}`, KEY).billedMicros, 420_000);
});
