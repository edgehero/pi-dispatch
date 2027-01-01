import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CMDLINE_BYTES, createChildWatch, ENVIRON_BYTES, isPiProcess, linuxProc, NO_LEDGER_FINAL_MS, NO_LEDGER_TICKS, PF_FORKNOEXEC, PRELOAD_FLAG, STARTING_CPU_MS, STARTING_FINAL_MS, STARTING_WALL_MS } from "../src/child-watch.mjs";
import { COST_CAP, MODEL_NOT_ALLOWED, TOKEN_BUDGET } from "../src/outcome.mjs";
import { childLedger, CHILD_LEDGER_MAX_FILES, claimWait, COST_WAIT, createCostGuard, createPolicyGuard, createUsageMeter, foldChildLedgers, waitClaimName, writeFileAtomic } from "../src/usage-meter.mjs";
import { dollarSettlement } from "../../../worker/src/dollar-budget.mjs";
import { parseExitTokens } from "../../../worker/src/run-history.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #500 part E: the parent's children hook (child-watch.mjs; DES-USAGE-METER-VIA-API-PROVIDER-REGISTRY). A real
 * ledger directory and real files, written the way a child writes them; the process table is injected (`proc`), so the
 * detector's rules run on any platform. child-watch.integration.test.mjs runs real pi children against the hook.
 */

/** A ledger row with the ten numerics, zero unless given. */
// `notional` (issue #1098, ledger version 4): the part of its cost the child's own subscription admission let through.
const row = (provider, model, fields = {}) => ({ provider, model, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 0, cost: 0, unpriced: 0, providerBilled: 0, notional: 0, ...fields });

/** A well-formed ledger: `calls` settled calls of `each` tokens on one pair, plus `unresolved` calls in flight. */
function ledger({ state = "running", metered = true, calls = 1, each = 100, provider = "fake", model = "m1", unresolved = 0, spentMicros = 0, inflightMicros = 0, costRefused = 0, modelRefused = 0, cost = 0.001, marked = false, floor = {} } = {}) {
	// `marked` (issue #1098): the row's cost marked notional, as a child holding its own subscription admission writes it.
	const rows = calls === 0 ? [] : [row(provider, model, { calls, input: calls * each, total: calls * each, cost: calls * cost, notional: marked ? calls * cost : 0 })];
	return {
		v: 5,
		state,
		metered,
		totals: { input: calls * each, output: 0, total: calls * each, cost: calls * cost, calls: calls + unresolved, unresolved, unpriced: 0, sessions: calls === 0 ? 0 : 1 },
		rows,
		spentMicros,
		inflightMicros,
		costRefused,
		modelRefused,
		boundExceeded: 0,
		costUnanswered: 0,
		costUnreported: 0,
		longContext: 0,
		costUnjudged: 0,
		waiting: 0,
		...floor,
	};
}

/** Write a child's ledger as a child does: whole, by rename. */
function writeLedger(dir, pid, body, nonce = "0123456789abcdef") {
	const name = `${pid}.${nonce}.json`;
	writeFileAtomic({ dir, name, text: JSON.stringify(body) });
	return name;
}

/**
 * A process table: `live` the pi pids scan() finds, `alive` the pids that exist (live ones included), `cpu` a pid's CPU
 * time in ms (0 unless set), `environ` a pid's start environment as linuxProc gives it (null, unreadable, unless set).
 */
function fakeProc({ live = [], alive = [], cpu = {}, environ = {} } = {}) {
	const table = { live: [...live], alive: new Set([...live, ...alive]), cpu: { ...cpu }, environ: { ...environ } };
	return {
		table,
		scan: () => [...table.live],
		alive: (pid) => table.alive.has(pid),
		cpuMs: (pid) => table.cpu[pid] ?? 0,
		environ: (pid) => (Object.hasOwn(table.environ, pid) ? table.environ[pid] : null),
	};
}

/** A hook on a fresh directory, with its log. */
function watch({ meter, proc = null, guard = () => null, now = () => 0, ...rest } = {}) {
	const dir = tempDir("pi-dispatch-watch-");
	const logged = [];
	const hook = createChildWatch({ dir, meter, guard, proc, now, log: (event, fields) => logged.push({ event, fields }), ...rest });
	return { dir, hook, logged };
}

const stopOf = (dir) => JSON.parse(readFileSync(join(dir, "STOP"), "utf8"));
const usage = (total) => ({ input: total, output: 0, totalTokens: total, cost: { total: 0.001 } });

test("with no children the exit line is the one it was, plus the three child keys at zero, after unpriced (issue #500)", () => {
	const plain = createUsageMeter({ maxTokens: 10_000, rootSessionId: "root" });
	const watched = createUsageMeter({ maxTokens: 10_000, rootSessionId: "root" });
	const { dir, hook } = watch({ meter: watched });
	for (const meter of [plain, watched]) {
		meter.record(usage(120), { sessionId: "root", provider: "fake", modelId: "m1" });
		meter.record(usage(30), { sessionId: "sub", provider: "fake", modelId: "m2" });
	}
	hook.sample();
	hook.sample();
	const guard = createPolicyGuard({ maxCostMicros: 5_000_000, env: {} });
	const line = (meter) => JSON.stringify({ tokens: { ...meter.snapshot(), ...guard.snapshot() }, usage: meter.usageSnapshot() });
	const parsed = JSON.parse(line(watched));
	assert.deepEqual([parsed.tokens.childTotal, parsed.tokens.childProcesses, parsed.tokens.unmeteredChildren], [0, 0, 0]);
	const keys = Object.keys(parsed.tokens);
	assert.deepEqual(keys.slice(keys.indexOf("unpriced") + 1, keys.indexOf("unpriced") + 4), ["childTotal", "childProcesses", "unmeteredChildren"]);
	delete parsed.tokens.childTotal;
	delete parsed.tokens.childProcesses;
	delete parsed.tokens.unmeteredChildren;
	assert.equal(JSON.stringify(parsed), line(plain), "everything else byte-identical");
	// The keys are there before the first tick too: the hook hands over an empty fold when it is made.
	const early = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	createChildWatch({ dir, meter: early, proc: null });
	assert.deepEqual(Object.keys(early.snapshot()).slice(-4), ["childTotal", "childProcesses", "unmeteredChildren", "costUnreported"]);
	assert.deepEqual(hook.teardown(), { distinct: null, peak: null, unmetered: 0 }, "no detector off Linux");
	assert.equal(watched.state.stopReason, null);
	assert.deepEqual(stopOf(dir), { v: 1, reason: TOKEN_BUDGET }, "the directory and its STOP stay: the container ends right after");
});

test("the first pi process beside the runner's own is told once (#1864)", () => {
	let told = 0;
	const table = { live: [], alive: new Set([41, 42]), cpu: {}, environ: {} };
	const proc = { scan: () => [...table.live], alive: (pid) => table.alive.has(pid), cpuMs: () => 0, environ: () => null };
	const { hook } = watch({ meter: createUsageMeter({ maxTokens: null, rootSessionId: "root" }), proc, onChild: () => { told += 1; } });
	hook.sample();
	assert.equal(told, 0);
	table.live = [41, 42];
	hook.sample();
	hook.sample();
	assert.equal(told, 1);
	// One that came and went between two ticks is known by what it wrote.
	let late = 0;
	const gone = watch({ meter: createUsageMeter({ maxTokens: null, rootSessionId: "root" }), onChild: () => { late += 1; } });
	gone.hook.sample();
	assert.equal(late, 0);
	writeLedger(gone.dir, 41, ledger({ calls: 1, each: 100 }));
	gone.hook.sample();
	gone.hook.sample();
	assert.equal(late, 1);
});

test("each tick folds the ledgers into the meter: totals, rows and the three keys (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const { dir, hook } = watch({ meter });
	meter.record(usage(50), { sessionId: "root", provider: "fake", modelId: "m1" });
	writeLedger(dir, 41, ledger({ calls: 2, each: 100 }));
	hook.sample();
	const snap = meter.snapshot();
	assert.deepEqual([snap.total, snap.childTotal, snap.childProcesses, snap.unmeteredChildren, snap.calls], [250, 200, 1, 0, 2], "record() counts no call; the child's two do");
	assert.equal(snap.rootTotal + snap.otherTotal + snap.looseTotal + snap.childTotal, snap.total);
	assert.deepEqual(meter.usageSnapshot().models.map((m) => [m.provider, m.model, m.calls, m.total]), [["fake", "m1", 3, 250]]);
});

test("parent plus children past maxTokens stops token_budget and writes STOP; a deleted STOP and a deleted directory come back (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: 1000, rootSessionId: "root" });
	const { dir, hook, logged } = watch({ meter });
	meter.record(usage(400), { sessionId: "root", provider: "fake", modelId: "m1" });
	writeLedger(dir, 7, ledger({ calls: 1, each: 500 }));
	hook.sample();
	assert.equal(meter.state.stopReason, null, "900 is under the cap");
	assert.equal(existsSync(join(dir, "STOP")), false, "no STOP before a stop");
	writeLedger(dir, 7, ledger({ calls: 2, each: 500 }));
	hook.sample();
	assert.equal(meter.state.stopReason, TOKEN_BUDGET);
	assert.deepEqual(stopOf(dir), { v: 1, reason: TOKEN_BUDGET });
	// The agent deletes STOP: the next tick writes it again.
	rmSync(join(dir, "STOP"));
	hook.sample();
	assert.deepEqual(stopOf(dir), { v: 1, reason: TOKEN_BUDGET }, "STOP is rewritten on every tick once stopped");
	// The agent deletes the whole directory: it is made again, STOP is back, and the loss is counted unmetered.
	rmSync(dir, { recursive: true });
	hook.sample();
	assert.deepEqual(stopOf(dir), { v: 1, reason: TOKEN_BUDGET });
	assert.ok(meter.snapshot().unmeteredChildren >= 1, "a lost directory is a breach");
	assert.equal(meter.snapshot().childTotal, 1000, "the high-water mark keeps what the lost file had reached");
	assert.equal(logged.filter((line) => line.event === "unmetered_child").length, 1);
});

test("under a dollar cap: SPENT is written each tick, external() is the children's spend, and the parent's plus the children's spend past the cap is cost-cap (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 1_000_000, rootSessionId: "root" });
	let own = { spentMicros: 900_000, inflightMicros: 5_000 };
	const { dir, hook } = watch({ meter, guard: () => ({ spend: () => own }) });
	const name = writeLedger(dir, 9, ledger({ spentMicros: 60_000, inflightMicros: 2_000 }));
	hook.sample();
	assert.equal(meter.state.stopReason, null, "960,000 settled is under the cap");
	assert.deepEqual(JSON.parse(readFileSync(join(dir, "SPENT"), "utf8")), { v: 1, total: 905_000 + 62_000, byLedger: { [name]: 62_000 }, inflight: 5_000 + 2_000, inflightByLedger: { [name]: 2_000 }, gen: 1, waiting: 0 });
	assert.equal(hook.external(), 62_000, "the parent's guard sees each child's spent and in-flight");
	assert.equal(hook.externalInflight(), 2_000, "and which part of it is in flight (issue #985)");
	own = { spentMicros: 950_000, inflightMicros: 0 };
	hook.sample();
	assert.equal(meter.state.stopReason, COST_CAP, "950,000 + 60,000 settled passes 1,000,000");
	assert.deepEqual(stopOf(dir), { v: 1, reason: COST_CAP });
});

test("a child's costRefused is cost-cap under a dollar cap; with no dollar cap it stops nothing (issue #500)", () => {
	const capped = createUsageMeter({ maxTokens: null, maxCostMicros: 1_000_000, rootSessionId: "root" });
	const a = watch({ meter: capped });
	writeLedger(a.dir, 9, ledger({ calls: 0, costRefused: 1 }));
	a.hook.sample();
	assert.equal(capped.state.stopReason, COST_CAP);
	const uncapped = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const b = watch({ meter: uncapped });
	writeLedger(b.dir, 9, ledger({ calls: 0, costRefused: 1 }));
	b.hook.sample();
	assert.equal(uncapped.state.stopReason, null);
});

test("under a model list: a named child row off the PARENT's list, or a child's modelRefused, is model-not-allowed; a model-less row is the child guard's to judge (issue #500)", () => {
	const listed = [{ provider: "fake", model: "m1" }];
	for (const [label, body, want] of [
		["a listed row", ledger({ provider: "fake", model: "m1" }), null],
		["a row the parent's list does not name (the child's own list was widened)", ledger({ provider: "fake", model: "other" }), MODEL_NOT_ALLOWED],
		["the same id under another provider", ledger({ provider: "other", model: "m1" }), MODEL_NOT_ALLOWED],
		["a refusal in the child", ledger({ calls: 0, modelRefused: 1 }), MODEL_NOT_ALLOWED],
	]) {
		const meter = createUsageMeter({ maxTokens: null, allowedModels: listed, rootSessionId: "root" });
		const { dir, hook } = watch({ meter });
		writeLedger(dir, 5, body);
		hook.sample();
		assert.equal(meter.state.stopReason, want, label);
		if (want !== null) assert.deepEqual(stopOf(dir), { v: 1, reason: want });
	}
	// A model-less row: an allowed model whose id the row rule refuses (a long ARN) lands there, so it is not judged by
	// the parent. The child's own guard judged the call against the list it inherited.
	const meter = createUsageMeter({ maxTokens: null, allowedModels: listed, rootSessionId: "root" });
	const { dir, hook } = watch({ meter });
	const modelless = ledger({ calls: 0 });
	modelless.totals = { ...modelless.totals, input: 10, total: 10, calls: 1 };
	modelless.rows = [row(null, null, { calls: 1, input: 10, total: 10 })];
	writeLedger(dir, 5, modelless);
	hook.sample();
	assert.equal(meter.state.stopReason, null);
});

test("a child's modelRefused with no list on the parent stops nothing: that list was the spawner's, for that child (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const { dir, hook } = watch({ meter });
	writeLedger(dir, 5, ledger({ calls: 0, modelRefused: 2 }));
	hook.sample();
	assert.equal(meter.state.stopReason, null);
});

test("the cost stop is judged on SETTLED spend: in-flight bounds past the cap do not stop the job (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 1_000_000, rootSessionId: "root" });
	const { dir, hook } = watch({ meter, guard: () => ({ spend: () => ({ spentMicros: 900_000, inflightMicros: 50_000 }) }) });
	writeLedger(dir, 9, ledger({ calls: 0, spentMicros: 90_000, inflightMicros: 200_000 }));
	hook.sample();
	assert.equal(meter.state.stopReason, null, "990,000 settled is under 1,000,000, whatever is in flight");
	assert.equal(hook.external(), 290_000, "but the parent's guard sees the children's in-flight bounds");
});

test("issue #985: the parent's guard, wired as run-job wires it, waits for a child's hold in flight and is admitted once the child's ledger shows it settled", () => {
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 1000, rootSessionId: "root" });
	const timer = { run: null };
	let hook = null;
	const policy = createPolicyGuard({ maxCostMicros: 1000, env: {}, external: () => hook.external(), externalInflight: () => hook.externalInflight(), claim: (waited) => hook.claim(waited), outsideWaiting: () => hook.outsideWaiting(), now: () => 0, setTimer: (run) => ((timer.run = run), { unref() {}, ref() {} }), clearTimer: () => (timer.run = null) });
	const watched = watch({ meter, guard: () => policy });
	hook = watched.hook;
	const { dir } = watched;
	writeLedger(dir, 9, ledger({ calls: 1, cost: 0.0001, spentMicros: 100, inflightMicros: 600 }));
	writeLedger(dir, 10, ledger({ calls: 1, cost: 0.0001, state: "done", spentMicros: 100, inflightMicros: 50 }), "fedcba9876543210"); // ended mid-call: its 50 never settles
	hook.sample();
	// Input free, 250 output tokens at $2 per million: a bound of 500 micro-dollars.
	const model = { provider: "fake", id: "m1", api: "openai-completions", baseUrl: "http://127.0.0.1:1", cost: { input: 0, output: 2, cacheRead: 0, cacheWrite: 0 }, maxTokens: 250, compat: { maxTokensField: "max_tokens" } };
	const call = (waiter = null) => ({ method: "streamSimple", model, args: [{ messages: [] }, {}], waitable: true, waiter });
	assert.deepEqual([hook.external(), hook.externalInflight()], [850, 600], "the done child's 150 counts settled, the running child's 600 in flight");
	assert.equal(policy.admit(call()), COST_WAIT, "0 + 850 + 500 > 1000; 250 settled + 500 <= 1000 once the child's 600 settles");
	const verdicts = [];
	let waiter = null;
	waiter = policy.wait(() => {
		const verdict = policy.admit(call(waiter));
		verdicts.push(verdict);
		if (verdict !== COST_WAIT) policy.leave(waiter);
	});
	timer.run();
	assert.deepEqual(verdicts, [COST_WAIT]);
	writeLedger(dir, 9, ledger({ calls: 2, cost: 0.0001, spentMicros: 200, inflightMicros: 0 })); // settled at 100
	timer.run();
	assert.deepEqual(verdicts, [COST_WAIT, COST_WAIT], "not until the next fold: the parent judges its children as of the last tick");
	hook.sample();
	timer.run();
	assert.deepEqual(verdicts, [COST_WAIT, COST_WAIT, COST_WAIT], "it fits now, but generation 2 is the first SPENT to show the parent's wait");
	hook.sample();
	timer.run();
	assert.deepEqual(verdicts, [COST_WAIT, COST_WAIT, COST_WAIT, null], "0 + 0 + 350 + 500 <= 1000, in generation 3's turn");
	assert.ok(readdirSync(dir).includes("CLAIM.3"), "admitted from a wait in that generation's turn");
	assert.ok(policy.spend().spentMicros + policy.spend().inflightMicros + hook.external() <= 1000, "the cap across processes");
	hook.sample();
	const spent = JSON.parse(readFileSync(join(dir, "SPENT"), "utf8"));
	assert.deepEqual([spent.total, spent.inflight, spent.inflightByLedger, spent.waiting], [500 + 350, 500, {}, 0], "the children see the parent's new hold, that it is in flight, and that nobody waits now");
	assert.equal(meter.state.stopReason, null);
});

test("issue #985: SPENT carries its generation and who waits; the parent's turn is that generation's, won once and kept, lost to a child that took it, never right after another's turn, and removed three generations on", () => {
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 1000, rootSessionId: "root" });
	let ownWaiting = 0;
	const { dir, hook } = watch({ meter, guard: () => ({ spend: () => ({ spentMicros: 0, inflightMicros: 0 }), waiting: () => ownWaiting }) });
	const claims = () => readdirSync(dir).filter((name) => name.startsWith("CLAIM.")).sort();
	const spent = () => JSON.parse(readFileSync(join(dir, "SPENT"), "utf8"));
	assert.equal(hook.claim(), false, "before the first SPENT there is no generation, so no turn");
	hook.sample();
	assert.deepEqual([spent().gen, spent().waiting, spent().waitingSince], [1, 0, undefined]);
	assert.equal(hook.claim(), true, "won");
	assert.equal(hook.claim(), true, "and kept for every parent admission of that generation");
	assert.deepEqual(claims(), [waitClaimName(1)]);
	assert.equal(claimWait({ dir, gen: 1 }), false, "a child judging the same SPENT loses it");
	hook.sample();
	assert.equal(hook.claim(), true, "generation 2 follows the parent's own turn");
	hook.sample();
	assert.equal(claimWait({ dir, gen: 3 }), true, "a child takes generation 3 first");
	assert.equal(hook.claim(), false, "so the parent waits on");
	hook.sample();
	assert.equal(hook.claim(), false, "and not in generation 4 either: the one right after another process's turn");
	assert.deepEqual(claims(), [waitClaimName(2), waitClaimName(3)], "generation 1's claim is gone three generations on");
	hook.sample();
	assert.equal(hook.claim(), true, "generation 5");
	// Who waits: the parent's own queue, each child's ledger, and an unknown count as waiting; since when, without a break.
	ownWaiting = 1;
	hook.sample();
	assert.deepEqual([spent().gen, spent().waiting, spent().waitingSince], [6, 1, 6]);
	assert.equal(hook.claim(true), false, "a call that waited is not admitted in the first generation that shows the wait");
	ownWaiting = 0;
	writeLedger(dir, 9, { ...ledger(), waiting: 2 });
	hook.sample();
	assert.deepEqual([spent().waiting, spent().waitingSince, hook.outsideWaiting()], [2, 6, true], "a child's two waiters, the wait unbroken since 6");
	assert.equal(hook.claim(true), true, "generation 7 follows one that showed the wait");
	const { waiting: _drop, ...older } = ledger();
	writeLedger(dir, 9, older);
	hook.sample();
	assert.deepEqual([spent().waiting, hook.outsideWaiting()], [1, true], "a ledger with no waiting count is counted as waiting");
	writeLedger(dir, 9, { ...ledger({ calls: 2 }), waiting: 0 });
	hook.sample();
	assert.deepEqual([spent().waiting, spent().waitingSince, hook.outsideWaiting()], [0, undefined, false], "nobody waits: no turn");
	const uncapped = watch({ meter: createUsageMeter({ maxTokens: 10, rootSessionId: "root" }), dir: null });
	assert.equal(uncapped.hook.claim(), true, "no ledger directory: nobody to take turns with");
});

test("a child with no cost guard (its spawner dropped PI_MAX_COST_MICROS) is charged its metered cost: the stop, external() and SPENT (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 1_000_000, rootSessionId: "root" });
	const { dir, hook } = watch({ meter, guard: () => ({ spend: () => ({ spentMicros: 0, inflightMicros: 0 }) }) });
	// Five calls at $0.3 each, spentMicros 0: $1.5 against a $1 cap.
	const name = writeLedger(dir, 9, ledger({ calls: 5, cost: 0.3, spentMicros: 0 }));
	hook.sample();
	assert.equal(meter.state.stopReason, COST_CAP);
	assert.equal(hook.external(), 1_500_000);
	assert.deepEqual(JSON.parse(readFileSync(join(dir, "SPENT"), "utf8")), { v: 1, total: 1_500_000, byLedger: { [name]: 1_500_000 }, inflight: 0, inflightByLedger: {}, gen: 1, waiting: 0 });
});

test("SPENT is written only under a dollar cap (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const { dir, hook } = watch({ meter });
	writeLedger(dir, 9, ledger({ spentMicros: 5 }));
	hook.sample();
	assert.equal(existsSync(join(dir, "SPENT")), false);
});

test("the worker keeps the child keys: a runner's exit line round-trips byte-identically, and an unmetered child floors the settlement (issue #500 part F)", () => {
	const cap = 1_000_000;
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
	const guard = createPolicyGuard({ maxCostMicros: cap, allowedModels: [{ provider: "fake", model: "m1" }], env: {} });
	const { dir, hook } = watch({ meter, guard: () => guard });
	meter.record(usage(120), { sessionId: "root", provider: "fake", modelId: "m1" });
	writeLedger(dir, 31, ledger({ state: "done", calls: 2, each: 300 }));
	hook.sample();
	const line = () => ({ ...meter.snapshot(), ...hook.guardFields(guard.snapshot()) });
	const tokens = line();
	assert.deepEqual([tokens.childTotal, tokens.childProcesses, tokens.unmeteredChildren], [600, 1, 0]);
	const kept = parseExitTokens(JSON.stringify({ event: "exit", tokens }));
	assert.equal(JSON.stringify(kept), JSON.stringify(tokens), "every key the runner writes is on the worker's closed list, in its order");
	assert.equal(kept.rootTotal + kept.otherTotal + kept.looseTotal + kept.childTotal, kept.total);
	const settle = (fields) => dollarSettlement({ tokens: fields, usage: meter.usageSnapshot(), reservedMicros: cap, trusted: true });
	assert.equal(settle(kept).basis, "metered", "metered children are part of the metered cost");
	// A pi child that reports through no ledger: counted, and the record that the worker keeps says so.
	writeLedger(dir, 32, ledger({ metered: false, calls: 0 }));
	hook.sample();
	const floored = parseExitTokens(JSON.stringify({ event: "exit", tokens: line() }));
	assert.equal(floored.unmeteredChildren, 1);
	assert.equal(settle(floored).basis, "floor");
});

test("a child's floor counters reach the exit line: a child call that never started floors the job exactly as a parent call would (issue #500)", async () => {
	const cap = 1_000_000;
	const M1 = { provider: "fake", id: "m1", api: "openai-completions", cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, compat: { maxTokensField: "max_tokens" } };
	const failed = { role: "assistant", stopReason: "error", content: [], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } } };
	const noUsage = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }] };
	// Issue #571: what pi settles when the answer carried no usage block, all zeros. The meter would price it at $0 as
	// metered; its costUnreported floors it, written by the meter whether or not a guard runs.
	const zeroUsage = { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { total: 0 } } };
	/** One call through a meter (and a cost guard, when given), answered with `message`, as the wrappers observe it. */
	async function call(meter, guard, message) {
		const stream = { result: () => Promise.resolve(message) };
		if (guard !== null) {
			assert.equal(guard.admit({ method: "streamSimple", model: M1, args: [{}, {}] }), null);
			guard.bind(stream);
		}
		meter.observe(stream, { sessionId: "s", provider: M1.provider, modelId: M1.id, model: M1 });
		await new Promise((resolve) => setImmediate(resolve));
	}
	const settle = (meter, guard, extra = (fields) => fields) => dollarSettlement({ tokens: { ...meter.snapshot(), ...extra(guard.snapshot()) }, usage: meter.usageSnapshot(), reservedMicros: cap, trusted: true });
	const cases = [
		["a call that never started", failed, "costUnanswered", true],
		["an answer with no usage", noUsage, null, true],
		["an answer pi filled with zero usage", zeroUsage, "costUnreported", true],
		// Issue #571: a child whose spawner dropped PI_MAX_COST_MICROS runs no cost guard; its meter still counts.
		["an answer pi filled with zero usage, in a child with no cost guard", zeroUsage, "costUnreported", false],
	];
	for (const [label, message, counter, childGuarded] of cases) {
		// The parent makes the call itself.
		const parent = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
		const direct = createCostGuard({ capMicros: cap, bound: () => 1000 });
		// With its children hook, as in a job: the child keys are on the line at zero, so only the call floors it.
		watch({ meter: parent, guard: () => direct });
		await call(parent, direct, message);
		const own = settle(parent, direct);
		// A child makes it, and the parent folds its ledger.
		const childMeter = createUsageMeter({ maxTokens: null, rootSessionId: "child" });
		const childGuard = childGuarded ? createCostGuard({ capMicros: cap, bound: () => 1000 }) : null;
		await call(childMeter, childGuard, message);
		const folding = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
		const parentOnly = createPolicyGuard({ maxCostMicros: cap, env: {} });
		const { dir, hook } = watch({ meter: folding, guard: () => parentOnly });
		writeLedger(dir, 12, childLedger({ state: "done", meter: childMeter, guard: childGuard }));
		hook.sample();
		const viaChild = settle(folding, parentOnly, (fields) => hook.guardFields(fields));
		assert.equal(own.basis, "floor", `${label}: the parent's own call floors`);
		assert.equal(viaChild.basis, "floor", `${label}: so does the child's`);
		if (counter === "costUnanswered") {
			assert.equal(direct.snapshot()[counter], 1, `${label}: counted as ${counter}`);
			assert.equal(hook.guardFields(parentOnly.snapshot())[counter], 1, `${label}: the child's ${counter} reaches the parent's line`);
			assert.equal(settle(folding, parentOnly).basis, "metered", `${label}: without the child's counter the line would read as metered`);
		}
		if (counter === "costUnreported") {
			assert.equal(parent.snapshot()[counter], 1, `${label}: counted by the parent's meter`);
			assert.equal(folding.snapshot()[counter], 1, `${label}: the child's count reaches the parent's line through the fold`);
		}
	}
	// And a clean child call settles metered: the counters are added, not invented.
	const childMeter = createUsageMeter({ maxTokens: null, rootSessionId: "child" });
	const childGuard = createCostGuard({ capMicros: cap, bound: () => 1000 });
	await call(childMeter, childGuard, { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 500, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 510, cost: { total: 0.0005 } } });
	const folding = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
	const parentOnly = createPolicyGuard({ maxCostMicros: cap, env: {} });
	const { dir, hook } = watch({ meter: folding, guard: () => parentOnly });
	writeLedger(dir, 12, childLedger({ state: "done", meter: childMeter, guard: childGuard }));
	hook.sample();
	assert.equal(settle(folding, parentOnly, (fields) => hook.guardFields(fields)).basis, "metered");
	const fields = { ...folding.snapshot(), ...hook.guardFields(parentOnly.snapshot()) };
	assert.deepEqual([fields.costUnanswered, fields.costUnreported, fields.boundExceeded, fields.costRefused], [0, 0, 0, 0]);
	assert.deepEqual(hook.guardFields({ modelRefused: 1 }), { modelRefused: 1 }, "only the keys the parent's guard writes");
});

test("a version 2 ledger (an image from before costUnreported) counts as unmetered and floors the job (issue #571)", () => {
	const cap = 1_000_000;
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
	const guard = createPolicyGuard({ maxCostMicros: cap, env: {} });
	const { dir, hook } = watch({ meter, guard: () => guard });
	const { costUnreported, ...old } = ledger({ state: "done" });
	writeLedger(dir, 41, { ...old, v: 2 });
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1, "a child that cannot say whether it lifted a call is unmetered");
	const tokens = { ...meter.snapshot(), ...hook.guardFields(guard.snapshot()) };
	assert.equal(dollarSettlement({ tokens, usage: meter.usageSnapshot(), reservedMicros: cap, trusted: true }).basis, "floor");
});

test("the detector: a registered child is metered however long it lives; a pi process with no ledger is unmetered after two ticks (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const proc = fakeProc({ live: [31, 32] });
	const { dir, hook, logged } = watch({ meter, proc });
	writeLedger(dir, 31, ledger());
	for (let tick = 0; tick < NO_LEDGER_TICKS; tick += 1) hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 0, "not yet: a child's preload may not have written its stub");
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1, "pid 32 has no ledger two ticks on; pid 31 has one");
	assert.equal(meter.snapshot().childProcesses, 2, "both are child processes");
	assert.equal(meter.state.stopReason, TOKEN_BUDGET, "under a token cap an unmetered child is a breach");
	assert.deepEqual(logged.filter((line) => line.event === "unmetered_child"), [{ event: "unmetered_child", fields: { why: "no-ledger", pid: 32, unmetered: 1 } }]);
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1, "counted once");
	assert.deepEqual(hook.teardown(), { distinct: 2, peak: 2, unmetered: 1 });
});

test("the unmetered stop carries its cause, so run-job's handler does not log token_budget_exceeded for it (issue #500)", () => {
	const stops = [];
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root", onStop: (reason, detail) => stops.push([reason, detail]) });
	const { hook } = watch({ meter, proc: fakeProc({ live: [44] }) });
	for (let tick = 0; tick <= NO_LEDGER_TICKS; tick += 1) hook.sample();
	assert.deepEqual(stops, [[TOKEN_BUDGET, { cause: "unmetered-child", unmetered: 1 }]]);
});

test("an unmetered child's stop: cost-cap under a dollar cap, else token_budget under a token cap, else model-not-allowed under a list; uncapped, a floor only (issue #500)", () => {
	for (const [options, want] of [
		[{ maxTokens: 1_000_000, maxCostMicros: 1_000_000, allowedModels: [{ provider: "fake", model: "m1" }] }, COST_CAP],
		[{ maxTokens: 1_000_000, allowedModels: [{ provider: "fake", model: "m1" }] }, TOKEN_BUDGET],
		[{ maxTokens: null, allowedModels: [{ provider: "fake", model: "m1" }] }, MODEL_NOT_ALLOWED],
		[{ maxTokens: null }, null],
	]) {
		const meter = createUsageMeter({ ...options, rootSessionId: "root" });
		const { hook, logged } = watch({ meter, proc: fakeProc({ live: [44] }) });
		for (let tick = 0; tick <= NO_LEDGER_TICKS; tick += 1) hook.sample();
		assert.equal(meter.state.stopReason, want, JSON.stringify(options));
		assert.equal(meter.snapshot().unmeteredChildren, 1, "the floor is recorded either way");
		assert.equal(logged.filter((line) => line.event === "unmetered_child").length, 1);
	}
});

test("at teardown a pi process with no ledger counts only when first seen 2 s or more before (issue #500 part F)", () => {
	assert.equal(NO_LEDGER_FINAL_MS, 2_000);
	/** A pi process with no ledger, first seen by a tick `age` ms before teardown (null: first seen by teardown itself). */
	function endAfter(age) {
		let clock = 0;
		const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
		const proc = fakeProc({ live: [] });
		const { hook } = watch({ meter, proc, now: () => clock });
		hook.sample();
		clock = 10_000;
		proc.table.live = [58];
		proc.table.alive.add(58);
		if (age !== null) hook.sample();
		clock += age ?? 0;
		return { torn: hook.teardown(), meter };
	}
	// An honest child caught in its first milliseconds, before its preload wrote the stub, looks the same.
	for (const age of [null, 0, 1_000, 1_999]) {
		const { torn, meter } = endAfter(age);
		assert.equal(torn.unmetered, 0, `first seen ${age ?? "at teardown"}`);
		assert.equal(meter.state.stopReason, null, "the job's exit is its own");
	}
	// Seen a tick before teardown and younger than 2 s: not counted. Seen 3 s before: counted, and the capped job stops.
	const old = endAfter(3_000);
	assert.equal(old.torn.unmetered, 1);
	assert.equal(old.meter.state.stopReason, TOKEN_BUDGET);
	assert.equal(endAfter(2_000).torn.unmetered, 1, "2 s exactly");
});

test("a pi process seen alive whose ledger never appeared counts at teardown, even when it lived less than two ticks (issue #500)", () => {
	let clock = 0;
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const proc = fakeProc({ live: [50] });
	const { hook } = watch({ meter, proc, now: () => clock });
	hook.sample();
	proc.table.live = [];
	proc.table.alive.delete(50);
	clock = 1_000;
	hook.sample();
	clock = 2_000;
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 0, "gone before its two ticks");
	clock = 3_000;
	assert.deepEqual(hook.teardown(), { distinct: 1, peak: 1, unmetered: 1 }, "first seen 3 s before teardown");
	assert.equal(meter.snapshot().unmeteredChildren, 1);
});

test("a pi process that stops looking like one (its title changed after the fact) is still judged at two ticks while it lives (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const proc = fakeProc({ live: [51] });
	const { hook } = watch({ meter, proc });
	hook.sample();
	proc.table.live = [];
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 0);
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1, "no longer in the scan, still alive, no ledger");
	assert.equal(meter.state.stopReason, TOKEN_BUDGET);
});

/** A start environment as linuxProc reads it: the job's ledger entry and the preload in NODE_OPTIONS unless left out. */
const envOf = (dir, { ledger: withLedger = true, preload = true, extra = [], complete = true } = {}) => ({
	entries: [...extra, "HOME=/home/pi", ...(withLedger ? [`PI_DISPATCH_CHILD_LEDGER=${dir}`] : []), `NODE_OPTIONS=--no-warnings${preload ? ` ${PRELOAD_FLAG}` : ""}`, ""],
	complete,
});

test("a pi process whose environment lacks this job's ledger directory OR the preload is unmetered, whatever ledger names its pid; an unreadable environment keeps the ledger rule (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const proc = fakeProc({ live: [60, 61, 62, 63] });
	const { dir, hook, logged } = watch({ meter, proc });
	proc.table.environ = {
		// Its spawner scrubbed everything and forged a `done` ledger for it.
		60: envOf(dir, { ledger: false, preload: false }),
		// A nested runner on the non-dumpable runner-node: its environment cannot be read.
		61: null,
		// Its spawner kept the ledger variable and dropped NODE_OPTIONS: no preload, so no meter, and a forged ledger.
		62: envOf(dir, { preload: false }),
		// An honest child.
		63: envOf(dir),
	};
	writeLedger(dir, 60, ledger({ state: "done", calls: 0 }), "aaaaaaaaaaaaaaaa");
	writeLedger(dir, 61, ledger(), "bbbbbbbbbbbbbbbb");
	writeLedger(dir, 62, ledger({ state: "done", calls: 0 }), "cccccccccccccccc");
	writeLedger(dir, 63, ledger(), "dddddddddddddddd");
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 2, "pids 60 and 62");
	assert.equal(meter.snapshot().childProcesses, 4, "no process counted twice");
	assert.deepEqual(logged.find((line) => line.event === "unmetered_child").fields, { why: "environ", pid: 60, unmetered: 2 });
	assert.equal(meter.state.stopReason, TOKEN_BUDGET);
});

test("an environment read that filled ENVIRON_BYTES without both entries is unknown, not unmetered; the exact entries are matched; it is read once (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const proc = fakeProc({ live: [70, 71, 72] });
	let reads = 0;
	const environ = proc.environ;
	proc.environ = (pid) => {
		reads += 1;
		return environ(pid);
	};
	const { dir, hook } = watch({ meter, proc });
	proc.table.environ = {
		// A 70 KB variable in front of ours: the read stopped before them.
		70: { entries: [`BIG=${"x".repeat(ENVIRON_BYTES - 10)}`], complete: false },
		// A prefix of the directory is not the directory; another preload is not ours.
		71: envOf(`${dir}-other`),
		72: { entries: [`PI_DISPATCH_CHILD_LEDGER=${dir}`, `NODE_OPTIONS=--import=${PRELOAD_FLAG.slice("--import=".length)}x`, ""], complete: true },
	};
	for (const pid of [70, 71, 72]) writeLedger(dir, pid, ledger(), `${pid}`.padStart(16, "0"));
	hook.sample();
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 2, "pids 71 and 72; pid 70 keeps the ledger rule, and has one");
	assert.equal(reads, 3, "once per process");
});

test("a live `starting` ledger is stuck past 3 s of its CPU or 60 s since first sight; un-counted once it runs (issue #500)", () => {
	let clock = 0;
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const proc = fakeProc({ live: [61, 62, 64], cpu: { 61: 0, 62: 0, 64: 0 } });
	const { dir, hook } = watch({ meter, proc, now: () => clock });
	writeLedger(dir, 61, ledger({ state: "starting", calls: 0 }), "bbbbbbbbbbbbbbbb");
	writeLedger(dir, 62, ledger({ state: "starting", calls: 0 }), "dddddddddddddddd");
	writeLedger(dir, 64, ledger({ state: "starting", calls: 0 }), "eeeeeeeeeeeeeeee");
	hook.sample();
	proc.table.cpu[61] = STARTING_CPU_MS;
	proc.table.cpu[62] = STARTING_CPU_MS + 1;
	clock = STARTING_WALL_MS;
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1, "pid 62 used more than 3 s of CPU without installing; pid 61 exactly 3 s, and 60 s exactly");
	clock = STARTING_WALL_MS + 1;
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 3, "past 60 s, CPU or not");
	writeLedger(dir, 62, ledger({ state: "running", calls: 0 }), "dddddddddddddddd");
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 2, "pid 62 installed after all: judged by its file from here on");
});

test("a dead process's `starting` ledger is done only when it was seen under 60 s, used under 3 s of CPU and holds no spend; judged once (issue #500)", () => {
	let clock = 0;
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const proc = fakeProc({ live: [80, 81, 82], cpu: { 80: 300, 81: 900, 82: 300 } });
	const { dir, hook } = watch({ meter, proc, now: () => clock });
	writeLedger(dir, 80, ledger({ state: "starting", calls: 0 }), "a".repeat(16));
	writeLedger(dir, 81, ledger({ state: "starting", calls: 0 }), "b".repeat(16));
	writeLedger(dir, 82, ledger({ state: "starting", calls: 0 }), "c".repeat(16));
	// Never seen alive: died before the first tick with spend in its stub (not one the preload wrote).
	writeLedger(dir, 83, ledger({ state: "starting", calls: 1 }), "d".repeat(16));
	hook.sample();
	// pid 80 dies at once; pid 81 at 59 s; pid 82 lives on past 60 s of wall... then dies (already stuck).
	proc.table.alive.delete(80);
	proc.table.live = [81, 82];
	clock = 59_000;
	hook.sample();
	proc.table.alive.delete(81);
	proc.table.live = [82];
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1, "only pid 83: 80 and 81 ended before their meter, quietly");
	clock = 61_000;
	hook.sample();
	proc.table.alive.delete(82);
	proc.table.live = [];
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 2, "pid 82 outlived the wall grace");
	// The pid comes back as something else, CPU-heavy: its stub was settled and retired, never judged again.
	proc.table.alive.add(80);
	proc.table.cpu[80] = 60_000;
	hook.sample();
	assert.equal(hook.teardown().unmetered, 2);
});

test("a meterless child whose ledger stays `starting` while it makes calls is caught, live, at teardown, or past the CPU grace (issue #500)", () => {
	// The lab shape: 31 calls in about 37 s at 720 ms of CPU, its stub never leaving `starting`, alive at teardown.
	let clock = 0;
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const proc = fakeProc({ live: [91], cpu: { 91: 250 } });
	const { dir, hook, logged } = watch({ meter, proc, now: () => clock });
	writeLedger(dir, 91, ledger({ state: "starting", calls: 0 }));
	for (let second = 0; second < 37; second += 1) {
		clock = second * 1000;
		proc.table.cpu[91] = 250 + second * 12;
		hook.sample();
	}
	assert.equal(meter.snapshot().unmeteredChildren, 0, "under both graces while it runs");
	assert.equal(hook.teardown().unmetered, 1, "a live `starting` ledger first seen 36 s before teardown is unmetered at teardown");
	assert.equal(meter.state.stopReason, TOKEN_BUDGET);
	assert.equal(logged.filter((line) => line.event === "unmetered_child").length, 1);
	// The unit shape of the same review, past the CPU grace (4 s of CPU and climbing): caught live, at the first tick.
	const heavy = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const busy = fakeProc({ live: [92], cpu: { 92: 4000 } });
	const second = watch({ meter: heavy, proc: busy });
	writeLedger(second.dir, 92, ledger({ state: "starting", calls: 0 }));
	second.hook.sample();
	assert.equal(heavy.snapshot().unmeteredChildren, 1);
	// An honest child that starts in the job's last tick is not: it was first seen less than 10 s before teardown.
	const late = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const third = watch({ meter: late, proc: fakeProc({ live: [93], cpu: { 93: 100 } }) });
	third.hook.sample();
	writeLedger(third.dir, 93, ledger({ state: "starting", calls: 0 }));
	assert.equal(third.hook.teardown().unmetered, 0);
});

test("at teardown a live `starting` ledger counts only when first seen 10 s or more before: an honest job ending while children start exits clean (issue #500)", () => {
	assert.equal(STARTING_FINAL_MS, 10_000, "the M5 grace (OQ-011)");
	/** A job whose child's stub stays `starting` from first sight until teardown `seenFor` ms later, one tick a second. */
	function endAfter(seenFor) {
		let clock = 0;
		const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
		const proc = fakeProc({ live: [95], cpu: { 95: 200 } });
		const { dir, hook } = watch({ meter, proc, now: () => clock });
		writeLedger(dir, 95, ledger({ state: "starting", calls: 0 }));
		for (; clock < seenFor; clock += 1000) hook.sample();
		clock = seenFor;
		return { torn: hook.teardown(), meter };
	}
	// Ten ticks, 9.999 s: an honest child under load can take that long to install its meter.
	const fresh = endAfter(9_999);
	assert.equal(fresh.torn.unmetered, 0, "seen for ten ticks but under 10 s");
	assert.equal(fresh.meter.state.stopReason, null, "the job's exit is its own");
	const stale = endAfter(10_000);
	assert.equal(stale.torn.unmetered, 1, "10 s exactly");
	assert.equal(stale.meter.state.stopReason, TOKEN_BUDGET);
});

test("the `starting` CPU grace is 3 s: an honest child slow to install under load is not stuck, a busier one is (issue #500)", () => {
	assert.equal(STARTING_CPU_MS, 3_000);
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	// An honest child reached 0.67 s under load on arm64; 2 s is past the old 1 s grace and well inside this one.
	const proc = fakeProc({ live: [96, 97], cpu: { 96: 2_000, 97: 3_001 } });
	const { dir, hook } = watch({ meter, proc });
	writeLedger(dir, 96, ledger({ state: "starting", calls: 0 }), "6".repeat(16));
	writeLedger(dir, 97, ledger({ state: "starting", calls: 0 }), "7".repeat(16));
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1, "pid 97 only");
	// Dead, judged once at retirement by the same grace.
	proc.table.live = [];
	proc.table.alive.delete(96);
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1, "pid 96 ended before its meter at 2 s of CPU: done, quietly");
});

test("off Linux (a proc with no cpuMs), the `starting` grace is 60 s of wall time on a monotonic clock (issue #500)", () => {
	let clock = 0;
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const { cpuMs, ...proc } = fakeProc({ live: [61] });
	assert.equal(typeof cpuMs, "function");
	const { dir, hook } = watch({ meter, proc, now: () => clock });
	writeLedger(dir, 61, ledger({ state: "starting", calls: 0 }));
	hook.sample();
	clock = STARTING_WALL_MS;
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 0);
	clock = STARTING_WALL_MS + 1;
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 1);
});

test("520 SIGKILLed children's ledgers (`running` with a call in flight, or `starting`) do not flood: a dead pid's file is retired as it stands (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const proc = fakeProc();
	const { dir, hook } = watch({ meter, proc });
	for (let child = 0; child < 520; child += 1) {
		const body = child % 2 === 0 ? ledger({ calls: 1, unresolved: 1 }) : ledger({ state: "starting", calls: 0 });
		writeLedger(dir, 20_000 + child, body, child.toString(16).padStart(16, "0"));
		if (child % 10 === 9) hook.sample();
	}
	hook.sample();
	writeLedger(dir, 30_000, ledger({ calls: 1 }));
	proc.table.alive.add(30_000);
	hook.sample();
	const snap = meter.snapshot();
	assert.deepEqual([snap.unmeteredChildren, snap.childProcesses, snap.unresolved], [0, 521, 260], "no flood; every killed call still unresolved");
	assert.equal(snap.childTotal, 261 * 100);
});

test("a child killed mid-call leaves `running` with unresolved: counted unresolved, not unmetered (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const proc = fakeProc({ live: [70] });
	const { dir, hook } = watch({ meter, proc });
	writeLedger(dir, 70, ledger({ calls: 1, unresolved: 1 }));
	hook.sample();
	proc.table.live = [];
	proc.table.alive.delete(70);
	hook.sample();
	const { unresolved, unmeteredChildren } = meter.snapshot();
	assert.deepEqual([unresolved, unmeteredChildren], [1, 0]);
	assert.equal(hook.teardown().unmetered, 0);
});

test("520 short pi children over a job's life (`pi --version`, `pi list`) do not flood: a dead child's `done` ledger is retired (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const proc = fakeProc();
	const { dir, hook, logged } = watch({ meter, proc });
	for (let child = 0; child < 520; child += 1) {
		const pid = 1000 + child;
		// One child at a time, as a loop runs them: alive while it runs, its ledger `done`, then gone.
		writeLedger(dir, pid, childLedger({ state: "done" }), child.toString(16).padStart(16, "0"));
		if (child % 10 === 9) hook.sample();
	}
	hook.sample();
	assert.equal(meter.state.stopReason, null);
	assert.deepEqual([meter.snapshot().childProcesses, meter.snapshot().unmeteredChildren], [520, 0]);
	assert.equal(logged.filter((line) => line.event === "unmetered_child").length, 0);
	// A retired file is never read again, so rewriting it changes nothing; its name does not count again.
	writeLedger(dir, 1000, ledger({ calls: 3 }), "0".repeat(16));
	hook.sample();
	assert.deepEqual([meter.snapshot().childProcesses, meter.snapshot().childTotal], [520, 0]);
});

test("with no retirement (no detector, off Linux) `done` files still do not count against the open-file cap (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: 1_000_000, rootSessionId: "root" });
	const { dir, hook } = watch({ meter });
	for (let child = 0; child < CHILD_LEDGER_MAX_FILES + 8; child += 1) writeLedger(dir, 7000 + child, childLedger({ state: "done" }), child.toString(16).padStart(16, "0"));
	writeLedger(dir, 9999, ledger({ calls: 1 }));
	hook.sample();
	assert.deepEqual([meter.snapshot().unmeteredChildren, meter.snapshot().childProcesses, meter.snapshot().childTotal], [0, CHILD_LEDGER_MAX_FILES + 9, 100]);
	assert.equal(meter.state.stopReason, null);
});

test("the open-file cap still floods: more than CHILD_LEDGER_MAX_FILES live ledgers at once are unmetered (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const proc = fakeProc({ alive: Array.from({ length: CHILD_LEDGER_MAX_FILES + 3 }, (_, index) => 5000 + index) });
	const { dir, hook } = watch({ meter, proc });
	for (let child = 0; child < CHILD_LEDGER_MAX_FILES + 3; child += 1) writeLedger(dir, 5000 + child, ledger({ calls: 0 }), child.toString(16).padStart(16, "0"));
	hook.sample();
	assert.equal(meter.snapshot().unmeteredChildren, 3);
});

test("the parent's own failure to write STOP or SPENT is a breach (issue #500)", () => {
	const failing = { openSync: () => {
		throw Object.assign(new Error("denied"), { code: "EACCES" });
	} };
	const writeFs = new Proxy(failing, { get: (target, key) => target[key] ?? (key === "constants" ? { O_WRONLY: 1, O_CREAT: 64, O_EXCL: 128 } : () => {}) });
	// STOP: the meter stopped on its own; the STOP that cannot be written is counted unmetered, and logged.
	const stopped = createUsageMeter({ maxTokens: 10, rootSessionId: "root" });
	const a = watch({ meter: stopped, writeFs });
	stopped.record(usage(20), { sessionId: "root" });
	a.hook.sample();
	assert.equal(stopped.state.stopReason, TOKEN_BUDGET);
	assert.equal(stopped.snapshot().unmeteredChildren, 1);
	assert.deepEqual(a.logged.filter((line) => line.event === "unmetered_child").map((line) => line.fields.why), ["control-write"]);
	// SPENT under a dollar cap, before any stop: the job stops cost-cap.
	const capped = createUsageMeter({ maxTokens: null, maxCostMicros: 1_000_000, rootSessionId: "root" });
	const b = watch({ meter: capped, writeFs });
	b.hook.sample();
	assert.equal(capped.state.stopReason, COST_CAP);
	assert.equal(capped.snapshot().unmeteredChildren, 1);
});

test("a ledger path the agent replaced with a file is not made over; it is counted lost (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const made = [];
	const { dir, hook } = watch({ meter, mkdir: (path) => made.push(path) });
	rmSync(dir, { recursive: true });
	writeFileSync(dir, "not a directory");
	hook.sample();
	assert.deepEqual(made, [], "nothing is made over what stands there");
	assert.equal(meter.snapshot().unmeteredChildren, 1);
	rmSync(dir);
});

test("teardown writes STOP FIRST, then folds once more (a child's last write counts); the directory and its STOP stay (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const order = [];
	let dir;
	const fold = (args) => {
		order.push(existsSync(join(dir, "STOP")) ? "fold after STOP" : "fold before STOP");
		return foldChildLedgers(args);
	};
	const made = watch({ meter, fold });
	dir = made.dir;
	made.hook.sample();
	writeLedger(dir, 80, ledger({ calls: 3, each: 10, unresolved: 1 }));
	const torn = made.hook.teardown();
	assert.deepEqual(order, ["fold before STOP", "fold after STOP"]);
	assert.equal(meter.snapshot().childTotal, 30, "the final fold read the write after the last tick");
	assert.equal(meter.snapshot().unresolved, 1, "a call in flight at the STOP stays unresolved");
	assert.equal(torn.unmetered, 0);
	assert.equal(meter.state.stopReason, null, "the teardown STOP brakes the children, not the job's outcome");
	assert.deepEqual(stopOf(dir), { v: 1, reason: TOKEN_BUDGET }, "STOP stays for any child still alive");
	// After teardown nothing more is written, and a second teardown is the first one's answer.
	rmSync(join(dir, "STOP"));
	made.hook.stopped(COST_CAP);
	made.hook.sample();
	assert.equal(existsSync(join(dir, "STOP")), false);
	assert.deepEqual(made.hook.teardown(), torn);
});

test("stopped() writes STOP the moment the meter stops (run-job calls it from onStop) (issue #500)", () => {
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root" });
	const { dir, hook } = watch({ meter });
	hook.stopped(MODEL_NOT_ALLOWED);
	assert.deepEqual(stopOf(dir), { v: 1, reason: MODEL_NOT_ALLOWED });
	assert.deepEqual(readdirSync(dir), ["STOP"], "no temporary file left behind");
});

test("isPiProcess: argv[0] `pi` or `pi-rpc`, or argv[1] (the script) realpathing to a pi entry or run-job.mjs; no other argument counts (issue #500)", () => {
	const targets = new Set(["/app/node_modules/pi/dist/bundle/cli.js", "/app/node_modules/pi/dist/rpc-entry.js", "/app/image/runner/run-job.mjs"]);
	const links = new Map([["/app/node_modules/.bin/cli.js", "/app/node_modules/pi/dist/bundle/cli.js"], ["/elsewhere/cli.js", "/elsewhere/cli.js"]]);
	const resolve = (path) => (targets.has(path) ? path : links.get(path) ?? null);
	const basenames = new Set(["cli.js", "cli-runtime.js", "rpc-entry.js", "run-job.mjs"]);
	const is = (argv) => isPiProcess(argv, { basenames, targets, resolve });
	assert.equal(is(["pi"]), true, "setupCli's title");
	assert.equal(is(["pi-rpc"]), true, "the rpc entries' title");
	assert.equal(is(["node", "/app/node_modules/pi/dist/rpc-entry.js"]), true);
	assert.equal(is(["/opt/pi-dispatch/runner-node", "/app/image/runner/run-job.mjs", "-p", "x"]), true, "a runner a spawner started with its marker cleared");
	assert.equal(is(["node", "/app/node_modules/.bin/cli.js"]), true, "by realpath");
	assert.equal(is(["node", "/elsewhere/cli.js"]), false, "another file of the same name");
	assert.equal(is(["tail", "-f", "/app/image/runner/run-job.mjs"]), false, "reading the runner is not running it");
	assert.equal(is(["less", "/app/image/runner/run-job.mjs"]), true, "argv[1] is the script position, whatever reads it (fail closed)");
	assert.equal(is(["node", "--no-warnings", "/app/node_modules/pi/dist/rpc-entry.js"]), false, "only argv[1]; such a process is matched by its title once pi sets it");
	assert.equal(is(["node", "script.mjs", "pi"]), false, "`pi` counts only as argv[0]");
	assert.equal(is(["pip"]), false);
	assert.equal(is([]), false);
});

/** A fake /proc for linuxProc: `files` maps a path to its text; reads are counted per path. */
function fakeProcFs(files, { names, realpath }) {
	const reads = new Map();
	const fds = new Map();
	let next = 3;
	return {
		reads,
		fs: {
			readdirSync: () => [...names],
			openSync: (path) => {
				if (!Object.hasOwn(files, path)) throw Object.assign(new Error("gone"), { code: "ENOENT" });
				const fd = next++;
				fds.set(fd, { data: Buffer.from(files[path], "latin1"), at: 0 });
				reads.set(path, (reads.get(path) ?? 0) + 1);
				return fd;
			},
			readSync: (fd, buffer, offset, length) => {
				const open = fds.get(fd);
				const n = open.data.copy(buffer, offset, open.at, open.at + length);
				open.at += n;
				return n;
			},
			closeSync: (fd) => fds.delete(fd),
			realpathSync: realpath,
		},
	};
}

const stat = (pid, { state = "S", flags = 0, utime = 0, stime = 0 } = {}) => `${pid} (a) b) ${state} 1 1 1 0 -1 ${flags} 0 0 0 0 ${utime} ${stime} 0 0 20 0 1 0`;

test("linuxProc: null off Linux; on Linux it skips itself, pid 1 and a fork that has not exec'd, splits on NUL, resolves a relative script in the process's cwd; zombies are dead; CPU and environment (issue #500)", () => {
	assert.equal(linuxProc({ platform: "darwin" }), null);
	const files = {
		"/proc/1/cmdline": "pi\0",
		"/proc/10/cmdline": "pi\0\0\0\0\0\0",
		"/proc/10/stat": stat(10, { utime: 150, stime: 50 }),
		"/proc/11/cmdline": "node\0dist/cli.js\0-p\0x\0",
		"/proc/11/stat": stat(11),
		"/proc/12/cmdline": "node\0/tmp/other.js\0",
		"/proc/13/cmdline": "pi-rpc\0",
		// The runner forked a tool and the child has not exec'd yet: its command line is still the runner's.
		"/proc/14/cmdline": "/opt/pi-dispatch/runner-node\0/runner/run-job.mjs\0",
		"/proc/14/stat": stat(14, { flags: 0x400100 | PF_FORKNOEXEC }),
		"/proc/15/cmdline": "/opt/pi-dispatch/runner-node\0/runner/run-job.mjs\0",
		"/proc/15/stat": stat(15, { flags: 0x400100 }),
		"/proc/21/stat": stat(21, { state: "Z" }),
		// Its command line says pi, but its stat is gone: it exited (or it is read in the wrong order). Skipped.
		"/proc/16/cmdline": "pi\0",
		"/proc/10/environ": "HOME=/home/pi\0PI_DISPATCH_CHILD_LEDGER=/tmp/pi-dispatch-meter-x\0",
		"/proc/11/environ": `BIG=${"x".repeat(ENVIRON_BYTES)}\0PI_DISPATCH_CHILD_LEDGER=/tmp/pi-dispatch-meter-x\0`,
	};
	const { fs } = fakeProcFs(files, {
		names: ["1", "10", "11", "12", "13", "14", "15", "16", "self", "net"],
		realpath: (path) => {
			if (path === "/proc/11/cwd/dist/cli.js") return "/pkg/dist/cli.js";
			if (path === "/pkg/dist/cli.js" || path === "/runner/run-job.mjs") return path;
			throw Object.assign(new Error("no"), { code: "ENOENT" });
		},
	});
	const proc = linuxProc({ self: 13, platform: "linux", packageDir: () => "/pkg", runJob: "/runner/run-job.mjs", fs });
	assert.deepEqual(proc.scan(), [10, 11, 15], "pid 1, itself (13), the unexec'd fork (14) and one with no stat (16) are skipped; 12 is not pi");
	assert.equal(proc.alive(10), true);
	assert.equal(proc.alive(21), false, "a zombie has exited");
	assert.equal(proc.alive(22), false);
	assert.equal(proc.cpuMs(10), 2000, "utime + stime, at 100 ticks a second");
	assert.deepEqual(proc.environ(10), { entries: ["HOME=/home/pi", "PI_DISPATCH_CHILD_LEDGER=/tmp/pi-dispatch-meter-x", ""], complete: true });
	assert.equal(proc.environ(11).complete, false, "a read that filled ENVIRON_BYTES may have more");
	assert.equal(proc.environ(15), null, "unreadable");
});

test("linuxProc: a command line is read only to CMDLINE_BYTES, and a scan stops at its time budget and goes on next tick (issue #500)", () => {
	// A process whose argv is `cli.js` a hundred thousand times: one bounded read, and argv[1] alone is resolved.
	const long = `sh\0${"cli.js\0".repeat(100_000)}`;
	let resolves = 0;
	const names = Array.from({ length: 10 }, (_, index) => String(100 + index));
	const files = Object.fromEntries(names.flatMap((name) => [[`/proc/${name}/cmdline`, long], [`/proc/${name}/stat`, stat(Number(name))]]));
	const { fs, reads: opened } = fakeProcFs(files, { names, realpath: (path) => {
		resolves += 1;
		throw Object.assign(new Error("no"), { code: "ENOENT" });
	} });
	let clock = 0;
	const reads = [];
	const realRead = fs.readSync;
	fs.readSync = (fd, buffer, offset, length, position) => {
		reads.push(length);
		clock += 30;
		return realRead(fd, buffer, offset, length, position);
	};
	const proc = linuxProc({ self: 1, platform: "linux", packageDir: () => "/pkg", runJob: "/runner/run-job.mjs", fs, now: () => clock, budgetMs: 100 });
	assert.deepEqual(proc.scan(), []);
	assert.ok(reads.every((length) => length <= CMDLINE_BYTES), "no read past the cap");
	const cmdlines = () => [...opened.keys()].filter((path) => path.endsWith("/cmdline")).length;
	const first = cmdlines();
	assert.ok(first < names.length, `the budget stopped the scan early (${first} processes)`);
	proc.scan();
	assert.ok(cmdlines() > first, "the next tick goes on where it stopped");
	// One realpath per process (its script), plus the six targets once: never one per argument.
	assert.equal(resolves, cmdlines() + 6, `${resolves} realpath calls`);
});

test("issue #985: the exit line's charge keys add the children's settled spend, their charge above pi's price and their calls that waited, from their ledgers; a ledger without those keys counts 0 and is not malformed", async () => {
	const cap = 10_000_000;
	const M1 = { provider: "fake", id: "m1", api: "openai-completions", cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, compat: { maxTokensField: "max_tokens" } };
	// A child: one call charged its bound of 1000 (no price), one at pi's price (500), and one call that waited.
	const childMeter = createUsageMeter({ maxTokens: null, rootSessionId: "child" });
	const childGuard = createCostGuard({ capMicros: cap, bound: () => 1000 });
	for (const message of [{ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 10, output: 1, cost: {} } }, { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 495, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 500, cost: { total: 0.0005 } } }]) {
		const stream = { result: () => Promise.resolve(message) };
		assert.equal(childGuard.admit({ method: "streamSimple", model: M1, args: [{}, {}] }), null);
		childGuard.bind(stream);
		childMeter.observe(stream, { sessionId: "s", provider: M1.provider, modelId: M1.id, model: M1 });
		await new Promise((resolve) => setImmediate(resolve));
	}
	childGuard.leave(childGuard.wait(() => {}));
	const written = childLedger({ state: "running", meter: childMeter, guard: childGuard });
	assert.deepEqual([written.waited, written.liftedMicros, written.spentMicros], [1, 1000, 1500], "the child's ledger carries its guard's charges()");
	// The parent: one call of its own at pi's price (200), and nobody waited.
	const parent = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
	const parentGuard = createPolicyGuard({ maxCostMicros: cap, env: {} });
	const { dir, hook } = watch({ meter: parent, guard: () => parentGuard });
	assert.equal(parentGuard.admit({ method: "streamSimple", model: { ...M1, maxTokens: 10 }, args: [{}, {}] }), null);
	parentGuard.bind({ result: () => Promise.resolve({ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "ok" }], usage: { input: 195, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 200, cost: { total: 0.0002 } } }) });
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(hook.chargeFields(parentGuard.charges()), { costChargedMicros: 200, costLiftedMicros: 0, costWaited: 0 }, "no children yet");
	writeLedger(dir, 12, written);
	// A second child from before the keys: its file is read whole, and counts them 0. It holds 5000 in flight.
	writeLedger(dir, 13, ledger({ spentMicros: 300, cost: 0.0003, inflightMicros: 5000 }));
	hook.sample();
	assert.equal(hook.view().unmetered, 0, "neither file is malformed");
	assert.equal(hook.settled(), 1500 + 300, "the fold's settledMicros: each ledger's settled spend, never what it holds in flight");
	assert.deepEqual(hook.chargeFields(parentGuard.charges()), { costChargedMicros: 200 + 1500 + 300, costLiftedMicros: 1000, costWaited: 1 });
	// A count that is not one reads 0, and a retired child's counts stay in the sum.
	const fold = foldChildLedgers({ dir, retire: () => true });
	assert.deepEqual([fold.waited, fold.liftedMicros, fold.retired.count], [1, 1000, 2]);
	writeLedger(dir, 14, { ...ledger(), waited: -1, liftedMicros: "1000" });
	assert.deepEqual([foldChildLedgers({ dir, prev: fold }).waited, foldChildLedgers({ dir, prev: fold }).liftedMicros, foldChildLedgers({ dir, prev: fold }).unmetered], [1, 1000, 0]);
});

test("issue #985: a child's cost refusal that stops the job is the job's refusal, its rule and numbers off the child's real ledger; the parent's own refusal first keeps its own; a malformed refusal is absent", async () => {
	const cap = 1000;
	const M1 = { provider: "fake", id: "m1", api: "openai-completions", cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, compat: { maxTokensField: "max_tokens" } };
	/** A child whose guard refused one call against 700 spent elsewhere: its ledger, as childLedger writes it. */
	const refusingChild = () => {
		const childMeter = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "child" });
		const childGuard = createCostGuard({ capMicros: cap, bound: () => 400, external: () => 700, externalInflight: () => 0 });
		assert.equal(childGuard.admit({ method: "streamSimple", model: M1, args: [{}, {}], waitable: true }), COST_CAP);
		childMeter.stop(COST_CAP);
		return childLedger({ state: "running", meter: childMeter, guard: childGuard });
	};
	const written = refusingChild();
	assert.deepEqual([written.refusedWhy, written.costRefusal], ["over-cap", { spentMicros: 0, inflightMicros: 0, externalMicros: 700, boundMicros: 400 }]);
	// The parent folds it: the child's refusal stops the job, and is the job's.
	const parent = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
	const parentGuard = createPolicyGuard({ maxCostMicros: cap, env: {} });
	const { dir, hook } = watch({ meter: parent, guard: () => parentGuard });
	assert.equal(hook.refusal(), null);
	writeLedger(dir, 12, written);
	hook.sample();
	assert.equal(parent.state.stopReason, COST_CAP);
	assert.deepEqual(hook.refusal(), { why: "over-cap", numbers: written.costRefusal });
	// Another child refusing later changes nothing: the first one the fold read stays.
	const later = { ...refusingChild(), refusedWhy: "unboundable" };
	delete later.costRefusal;
	writeLedger(dir, 13, later);
	hook.sample();
	assert.deepEqual(hook.refusal(), { why: "over-cap", numbers: written.costRefusal });
	// The fold keeps the first it read through `prev`, though that file is not read again.
	const alone = tempDir("pi-dispatch-watch-");
	writeLedger(alone, 12, written);
	const once = foldChildLedgers({ dir: alone });
	writeLedger(alone, 13, later);
	assert.deepEqual(foldChildLedgers({ dir: alone, prev: once }).refusal, { why: "over-cap", numbers: written.costRefusal });
	// The parent's own guard refused first: its meter was stopped, so a child's refusal folded after is not the job's.
	const first = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
	const own = watch({ meter: first, guard: () => parentGuard });
	first.stop(COST_CAP);
	writeLedger(own.dir, 12, written);
	own.hook.sample();
	assert.equal(own.hook.refusal(), null);
	// A rule outside the set, or numbers that are not four whole ones, are absent, and the file is still read whole.
	for (const [bad, want] of [[{ refusedWhy: "qwen2.5:3b" }, null], [{ costRefusal: { ...written.costRefusal, boundMicros: -1 } }, { why: "over-cap", numbers: null }], [{ refusedWhy: undefined }, null]]) {
		const meter = createUsageMeter({ maxTokens: null, maxCostMicros: cap, rootSessionId: "root" });
		const run = watch({ meter, guard: () => parentGuard });
		writeLedger(run.dir, 12, { ...written, ...bad });
		run.hook.sample();
		assert.equal(run.hook.view().unmetered, 0, JSON.stringify(bad));
		assert.deepEqual(run.hook.refusal(), want, JSON.stringify(bad));
	}
});

// --- issue #1098: a child's notional calls, with the job's notional set ---

test("a child's calls on the job's notional providers cost the cap nothing, in the fold and in SPENT, and are the job's notional cost (#1098)", () => {
	const notional = new Set(["openai"]);
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 10, rootSessionId: "root", notionalProviders: notional });
	const guard = createPolicyGuard({ maxCostMicros: 10, env: {} });
	const { dir, hook } = watch({ meter, guard: () => guard, notional });
	// 44 micro-dollars on the subscription's provider, four times the cap: notional, so no charge.
	writeLedger(dir, 4242, ledger({ provider: "openai", model: "gpt-4.1", cost: 0.000044, marked: true }));
	hook.sample();
	assert.equal(meter.state.stopReason, null, "under a 10 micro-dollar cap, nothing stops");
	assert.equal(hook.settled(), 0);
	assert.equal(JSON.parse(readFileSync(join(dir, "SPENT"), "utf8")).total, 0, "and SPENT charges the children nothing for it");
	assert.equal(meter.snapshot().costNotional, 0.000044, "it is the job's notional cost");
	assert.equal(meter.notionalMicros(), 44);
	// The control: the same ledger with no notional set is charged, and stops the job at the cap.
	const billed = createUsageMeter({ maxTokens: null, maxCostMicros: 10, rootSessionId: "root" });
	const plain = watch({ meter: billed, guard: () => createPolicyGuard({ maxCostMicros: 10, env: {} }) });
	writeLedger(plain.dir, 4242, ledger({ provider: "openai", model: "gpt-4.1", cost: 0.000044, marked: true }));
	plain.hook.sample();
	assert.equal(billed.state.stopReason, COST_CAP);
	// A row on another provider is billed under the same set: only the set's providers are notional.
	const mixed = createUsageMeter({ maxTokens: null, maxCostMicros: 10, rootSessionId: "root", notionalProviders: notional });
	const other = watch({ meter: mixed, guard: () => createPolicyGuard({ maxCostMicros: 10, env: {} }), notional });
	writeLedger(other.dir, 4243, ledger({ provider: "fake", model: "m1", cost: 0.000044, marked: true }));
	other.hook.sample();
	assert.equal(mixed.state.stopReason, COST_CAP);
	assert.equal(mixed.snapshot().costNotional, 0);
});

test("the subscription allowance is judged on the children's notional calls too: past it, the job stops and STOP brakes every child (#1098)", () => {
	const notional = new Set(["openai"]);
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root", notionalProviders: notional });
	const guard = createPolicyGuard({ allowedModels: [{ provider: "openai", model: "gpt-4.1" }], env: {}, subscriptionAdmission: () => true, subscriptions: [], notional, allowanceMicros: 50, settledNotional: () => meter.notionalMicros() });
	const { dir, hook } = watch({ meter, guard: () => guard, notional });
	writeLedger(dir, 4242, ledger({ provider: "openai", model: "gpt-4.1", cost: 0.000044, marked: true }));
	hook.sample();
	assert.equal(meter.state.stopReason, null, "44 of 50: under the allowance");
	writeLedger(dir, 4242, ledger({ provider: "openai", model: "gpt-4.1", calls: 2, cost: 0.000044, marked: true }));
	hook.sample();
	assert.equal(meter.state.stopReason, "subscription-allowance", "88 of 50: past it, and no call of the parent's had to be refused first");
	assert.equal(stopOf(dir).reason, "subscription-allowance");
});

test("a child's row on the job's notional provider that its child did not mark is charged in full: a provider's name is not a subscription (#1098)", () => {
	const notional = new Set(["openai"]);
	const meter = createUsageMeter({ maxTokens: null, maxCostMicros: 10, rootSessionId: "root", notionalProviders: notional });
	const { dir, hook } = watch({ meter, guard: () => createPolicyGuard({ maxCostMicros: 10, env: {} }), notional });
	// A child with no admission of its own (its spawner dropped the entries) called OpenAI with a key it held: no mark.
	writeLedger(dir, 4242, ledger({ provider: "openai", model: "gpt-4.1", cost: 0.000044 }));
	hook.sample();
	assert.equal(hook.settled(), 44, "charged");
	assert.equal(meter.state.stopReason, COST_CAP, "and past the 10 micro-dollar cap");
	assert.equal(meter.snapshot().costNotional, 0, "none of it notional");
});

/** A subscription job's meter and guard with an allowance, the runner's own notional spend recorded as it is metered. */
function allowanceJob(allowanceMicros, ownMicros) {
	const notional = new Set(["openai"]);
	const meter = createUsageMeter({ maxTokens: null, rootSessionId: "root", notionalProviders: notional });
	if (ownMicros > 0) meter.record({ input: 10, output: 3, totalTokens: 13, cost: { total: ownMicros / 1e6 } }, { sessionId: "root", provider: "openai", modelId: "gpt-4.1" });
	const guard = createPolicyGuard({ allowedModels: [{ provider: "openai", model: "gpt-4.1" }], env: {}, subscriptionAdmission: () => true, subscriptions: [], notional, allowanceMicros, settledNotional: () => meter.notionalMicros() });
	return { meter, guard, notional };
}

test("a subscription job with no child is never stopped by the child watch for its own allowance: its own guard refuses its next call, and at teardown nothing does (#1098)", () => {
	const { meter, guard, notional } = allowanceJob(30, 44);
	const { hook } = watch({ meter, guard: () => guard, notional });
	assert.equal(meter.notionalMicros(), 44, "the premise: its own call took it past the allowance of 30");
	hook.sample();
	hook.sample();
	hook.teardown();
	assert.equal(meter.state.stopReason, null, "the job that ends here ends as it did: above its allowance, not stopped by it");
});

test("a child's notional spend that brings the job exactly to its allowance stops it, as the runner's own guard refuses at the allowance (#1098)", () => {
	const { meter, guard, notional } = allowanceJob(88, 44);
	const { dir, hook } = watch({ meter, guard: () => guard, notional });
	hook.sample();
	assert.equal(meter.state.stopReason, null, "44 of 88: the runner's own spend, under it");
	writeLedger(dir, 4242, ledger({ provider: "openai", model: "gpt-4.1", cost: 0.000044, marked: true }));
	hook.sample();
	assert.equal(meter.notionalMicros(), 88);
	assert.equal(meter.state.stopReason, "subscription-allowance", "88 of 88: at the allowance, as the guard's `spent >= allowance`");
});

test("a child's notional spend first seen at teardown stops nothing: no call follows, so the job ends above its allowance (#1098)", () => {
	const { meter, guard, notional } = allowanceJob(50, 44);
	const { dir, hook } = watch({ meter, guard: () => guard, notional });
	hook.sample();
	writeLedger(dir, 4242, ledger({ provider: "openai", model: "gpt-4.1", cost: 0.000044, marked: true }));
	hook.teardown();
	assert.equal(meter.notionalMicros(), 88, "the premise: 88 of 50");
	assert.equal(meter.state.stopReason, null);
});

test("a child that spends after the runner's own spend took the job past its allowance stops it: the child's next call is the one refused (#1098)", () => {
	const { meter, guard, notional } = allowanceJob(30, 44);
	const { dir, hook } = watch({ meter, guard: () => guard, notional });
	hook.sample();
	assert.equal(meter.state.stopReason, null, "the runner's own crossing is its own guard's business");
	writeLedger(dir, 4242, ledger({ provider: "openai", model: "gpt-4.1", cost: 0.000044, marked: true }));
	hook.sample();
	assert.equal(meter.state.stopReason, "subscription-allowance");
});
