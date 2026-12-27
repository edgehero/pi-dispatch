import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyFaults, endTry, faultOfJob, FAULT_LIMITS, letGo, noteEnd, openFaults, takeTry } from "../src/fault-judge.mjs";
import { faultOf } from "../src/fault-reasons.mjs";

/** Issue #1580 (DES-ONE-FAULT-ONE-REQUEST): when stopped runs are one fault, over the plain value. */

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = 1_800_000_000_000;

/** The three that say it of one machine, as a worker does (fault-hold.mjs `factsOf`). */
const here = (facts) => ({ ...facts, ...Object.fromEntries(["automation", "provider", "forge"].filter((dim) => facts[dim] !== undefined).map((dim) => [`${dim}Here`, `${facts.machine}|${facts[dim]}`])) });

/** A night: every step is a run's end, a minute after the one before unless it says when. */
function night({ runs = 3 } = {}) {
	let n = 0;
	const w = { state: emptyFaults(), at: T0, did: null };
	const end = (more) => {
		w.at = more.at ?? w.at + MIN;
		const facts = here({ machine: "mini1", payer: "key-a", provider: "anthropic", image: "mini1|pi", automation: "fix", forge: "github.com", ...more.facts });
		const one = { startedAt: w.at - 30_000, run: `run-${++n}`, task: `task-${n}`, fault: null, reason: null, good: false, ...more, at: w.at, facts };
		const before = JSON.stringify(w.state);
		const next = noteEnd(w.state, one, { runs, firstMs: 30 * MIN, everyMs: HOUR, newId: () => `f${++n}` });
		if (next.state !== w.state) assert.notEqual(before, JSON.stringify(next.state));
		w.state = JSON.parse(JSON.stringify(next.state));
		return (w.did = next.did);
	};
	w.stop = (facts = {}, more = {}, reason = "container-infra-exit") => end({ facts, reason, fault: faultOf({ reason }), ...more });
	w.good = (facts = {}, more = {}) => end({ facts, good: true, ...more });
	w.other = (facts = {}, more = {}) => end({ facts, reason: "over-budget", ...more });
	w.open = () => openFaults(w.state);
	w.holds = (facts) => faultOfJob(w.state, here({ machine: "mini1", payer: "key-a", provider: "anthropic", image: "mini1|pi", automation: "fix", forge: "github.com", ...facts })) !== null;
	return w;
}

test("three stops of two tasks are one fault, two are not, and one task that stops three times is not", () => {
	const w = night();
	assert.equal(w.stop().opened, null);
	assert.equal(w.stop().opened, null);
	assert.ok(w.stop().opened);
	const [fault] = w.open();
	assert.deepEqual(fault.shared, { machine: "mini1", payer: "key-a", provider: "anthropic", providerHere: "mini1|anthropic" }, "what a provider's fault can be about, and not the automation");
	assert.deepEqual([fault.since, fault.openedAt, fault.nextTryAt], [T0 + MIN, T0 + 3 * MIN, T0 + 33 * MIN]);
	assert.equal(fault.runs.length, 3);
	const one = night();
	for (let i = 0; i < 5; i++) assert.equal(one.stop({}, { task: "same" }).opened, null);
	assert.ok(one.stop({}, { task: "another" }).opened);
	const off = night({ runs: 0 });
	for (let i = 0; i < 5; i++) off.stop();
	assert.deepEqual(off.state, emptyFaults(), "off: nothing is judged and nothing is kept");
	const again = night();
	again.stop({}, { run: "r1" });
	again.stop({}, { run: "r1" });
	assert.equal(again.stop({}, { run: "r2" }).opened, null, "one job counts once, however often it stopped");
});

test("a completed run in between clears what it used, and one that shares nothing clears nothing", () => {
	const w = night();
	w.stop();
	w.stop();
	w.good();
	assert.equal(w.stop().opened, null, "a run that shares it all: in a row starts again");
	w.stop();
	assert.ok(w.stop().opened);
	const other = night();
	other.stop();
	other.good({ machine: "mini2", payer: "key-b", provider: "openai" });
	other.stop();
	assert.ok(other.stop().opened);
	const half = night();
	half.stop();
	half.good({ payer: "key-b", provider: "openai" });
	half.stop();
	half.stop();
	assert.deepEqual(half.open()[0].shared, { payer: "key-a", provider: "anthropic", providerHere: "mini1|anthropic" }, "the machine works, so it is the key, or the way to it from there");
	assert.equal(half.holds({ machine: "mini2" }), false, "nobody has tried it from another machine yet");
	half.stop({ machine: "mini2" });
	assert.deepEqual([half.open()[0].shared, half.holds({ machine: "mini3" })], [{ payer: "key-a", provider: "anthropic" }, true], "it is the key");
	assert.equal(half.holds({ payer: "key-b", provider: "openai" }), false);
	const refused = night();
	refused.stop();
	refused.other();
	refused.stop();
	assert.ok(refused.stop().opened, "a job refused at a limit says nothing about the fault");
});

test("only a job that needs all they share is held, and a job that needs less shows which it is", () => {
	const w = night();
	for (let i = 0; i < 3; i++) w.stop();
	assert.equal(w.holds({}), true);
	assert.equal(w.holds({ automation: "another" }), true);
	assert.equal(w.holds({ machine: "mini2" }), false, "another machine goes on");
	assert.equal(w.holds({ payer: "key-b" }), false, "another key goes on");
	assert.equal(w.holds({ payer: undefined }), false, "a fact nobody knows is no match");
	assert.equal(w.good({ machine: "mini2" }).closed, null);
	assert.deepEqual([w.open()[0].shared, w.open()[0].cleared], [{ machine: "mini1", providerHere: "mini1|anthropic" }, { payer: "key-a", provider: "anthropic" }], "the key works on mini2, so it is something of mini1");
	assert.equal(w.holds({ payer: "key-b", provider: "openai" }), false, "another provider there goes on, and shows whether it is all of mini1");
	w.stop({ payer: "key-b", provider: "openai" });
	assert.deepEqual([w.open()[0].shared, w.holds({ payer: "key-c", provider: "xai" })], [{ machine: "mini1" }, true], "it is");
	const wider = night();
	for (let i = 0; i < 3; i++) wider.stop();
	assert.ok(wider.stop({ machine: "mini2" }).joined);
	assert.deepEqual(wider.open()[0].shared, { payer: "key-a", provider: "anthropic" }, "it stops on mini2 too, so it is the key");
});

test("issue #1605: a login that is broken keeps no job of the provider's other login, nor of its own included credit, and a good run there leaves the login alone as the fault", () => {
	const w = night();
	const on = (login) => ({ payer: `mini1|anthropic|${login}` });
	for (let i = 0; i < 3; i++) w.stop(on("team"), {}, "auth-reauth-required");
	assert.equal(w.open().length, 1);
	assert.deepEqual(["team", "own", "credit:team"].map((login) => w.holds(on(login))), [true, false, false]);
	assert.equal(w.good(on("own")).closed, null);
	assert.deepEqual(w.open()[0].shared, on("team"), "the provider and the way to it from there work");
	assert.equal(w.holds(on("team")), true);
	assert.ok(w.good(on("team")).closed);
	// One that was stored before there were logins names the machine and the provider, and no job on a login has that payer.
	const before = night();
	for (let i = 0; i < 3; i++) before.stop({ payer: "mini1|anthropic" }, {}, "auth-reauth-required");
	assert.deepEqual([before.open().length, before.holds({ payer: "mini1|anthropic" }), before.holds(on("team"))], [1, true, false]);
});

test("a setup refusal is its own fault per reason and never blames the machine alone while one automation asks for it", () => {
	const w = night();
	for (let i = 0; i < 2; i++) w.stop({}, {}, "job-image-steer-unsupported");
	w.stop({}, {}, "mcp-server-unknown");
	assert.equal(w.open().length, 0);
	w.stop({}, {}, "job-image-steer-unsupported");
	assert.deepEqual(w.open()[0].shared, { automationHere: "mini1|fix" });
	assert.equal(w.holds({ automation: "another" }), false);
	assert.equal(w.good({ machine: "mini2" }).closed, null, "good on another machine");
	assert.equal(w.holds({ automation: "another" }), false, "and still nothing else here is held for it");
	const turns = night();
	for (const automation of ["a", "b", "a", "b"]) turns.stop({ automation }, {}, "mcp-sign-in-ended");
	assert.equal(turns.open().length, 0, "two automations share the machine alone, which it is not");
	turns.stop({ automation: "a" }, {}, "mcp-sign-in-ended");
	assert.deepEqual([turns.holds({ automation: "a" }), turns.holds({ automation: "b" }), turns.holds({ automation: "c" })], [true, false, false]);
	const all = night();
	for (const automation of ["a", "b", "c"]) all.stop({ automation }, {}, "settings-overlay-invalid");
	assert.deepEqual([all.open()[0].shared, all.holds({ automation: "d" }), all.holds({ automation: "d", machine: "mini2" })], [{ machine: "mini1" }, true, false], "a broken settings file stops every job there");
});

test("a secret's fault is of its profile, or of the automation that names it, and a job without secrets never waits for it", () => {
	const w = night();
	for (const [automation, secrets] of [["a", "p1"], ["b", "p2"], ["a", "p1"], ["b", "p2"]]) w.stop({ automation, secrets: `mini1|${secrets}` }, {}, "secret-unresolved");
	assert.equal(w.open().length, 0, "two profiles");
	w.stop({ automation: "c", secrets: "mini1|p1" }, {}, "secret-unresolved");
	assert.deepEqual([w.open()[0].shared, w.holds({ automation: "d", secrets: "mini1|p1" }), w.holds({ automation: "d" })], [{ secrets: "mini1|p1" }, true, false]);
	const bundled = night();
	for (const automation of ["a", "b", "c"]) bundled.stop({ automation, bundle: "mini1|vault" }, {}, "secret-unresolved");
	assert.deepEqual(bundled.open()[0].shared, { bundle: "mini1|vault" }, "what a project gives its jobs is one source too");
});

test("a job that uses no forge neither waits for one nor clears it, and what is left of two machines and two forges is the one from the other", () => {
	const forge = night();
	const stop = (facts = {}) => forge.stop(facts, { fault: { cause: "forge", group: "forge" } }, "worker-error");
	stop();
	forge.good({ forge: undefined });
	for (let i = 0; i < 2; i++) stop();
	assert.deepEqual(forge.open()[0].shared, { machine: "mini1", forge: "github.com", forgeHere: "mini1|github.com" });
	assert.equal(forge.holds({ forge: undefined }), false);
	forge.good({ forge: undefined });
	assert.deepEqual(Object.keys(forge.open()[0].shared), ["machine", "forge", "forgeHere"], "a folder's run asked no forge");
	forge.good({ machine: "mini2" });
	assert.equal(forge.good({ forge: "gitlab.com" }).closed, null);
	assert.deepEqual(forge.open()[0].shared, { forgeHere: "mini1|github.com" });
	assert.deepEqual([forge.holds({}), forge.holds({ machine: "mini2" }), forge.holds({ forge: "gitlab.com" })], [true, false, false]);
});

test("two faults at once are two", () => {
	const w = night();
	for (let i = 0; i < 3; i++) {
		w.stop();
		w.stop({ machine: "mini2" }, {}, "egress-proxy-stopped");
	}
	assert.deepEqual(w.open().map((f) => [f.cause, f.shared.machine]), [["provider", "mini1"], ["network", "mini2"]]);
	const same = night();
	for (let i = 0; i < 3; i++) {
		same.stop({ machine: "mini1" }, {}, "egress-proxy-stopped");
		same.stop({ machine: "mini2" }, {}, "egress-proxy-stopped");
	}
	assert.deepEqual(same.open().map((f) => f.shared.machine), ["mini1", "mini2"], "one of each machine, stopping by turns");
});

test("stops more than a day apart are not in a row", () => {
	const w = night();
	w.stop();
	w.stop();
	assert.equal(w.stop({}, { at: T0 + 26 * HOUR }).opened, null);
});

test("a good run that began after it opened closes it, one under way at the time does not, and it reopens as itself within a day", () => {
	const w = night();
	for (let i = 0; i < 3; i++) w.stop();
	const { id } = w.open()[0];
	assert.equal(w.good({}, { startedAt: T0 }).closed, null, "it had begun before");
	assert.equal(w.other().closed, null);
	assert.equal(w.good().closed, id);
	assert.equal(w.open().length, 0);
	for (let i = 0; i < 2; i++) assert.equal(w.stop().opened, null, "the stops before it closed count no more");
	assert.equal(w.stop().opened, id);
	assert.deepEqual([w.open()[0].again, w.state.faults.length], [1, 1]);
	w.good();
	w.at += 25 * HOUR;
	for (let i = 0; i < 3; i++) w.stop();
	assert.notEqual(w.open()[0].id, id, "a day later it is another fault");
});

test("one try at a time: not before its hour, the same run again is the same try, and a dead worker's ends by itself", () => {
	const w = night();
	for (let i = 0; i < 3; i++) w.stop();
	const [{ id, openedAt }] = w.open();
	const ask = (run, at, more = {}) => takeTry(w.state, id, { run, at, untilMs: 5 * MIN, ...more });
	assert.equal(ask("a", openedAt + 29 * MIN), null);
	assert.ok(ask("a", openedAt + 1, { now: true }), "a person's press waits for no hour");
	w.state = ask("a", openedAt + 30 * MIN);
	assert.equal(ask("b", openedAt + 31 * MIN), null);
	assert.equal(ask("b", openedAt + 31 * MIN, { now: true }), null, "a press neither");
	assert.equal(ask("a", openedAt + 34 * MIN).faults[0].trying.until, openedAt + 39 * MIN);
	assert.ok(ask("b", openedAt + 35 * MIN), "its worker died");
	assert.equal(takeTry(w.state, "gone", { run: "a", at: openedAt + HOUR, untilMs: MIN }), null);
	assert.deepEqual(w.stop({}, { run: "a", at: openedAt + 40 * MIN }).joined, id);
	assert.deepEqual(w.open()[0].tries.map((t) => t.said), ["fault"]);
	assert.equal(w.open()[0].nextTryAt, openedAt + 100 * MIN);
	w.state = ask("c", openedAt + 100 * MIN);
	assert.equal(w.good({}, { run: "c", startedAt: openedAt + 100 * MIN, at: openedAt + 110 * MIN }).closed, id);
	assert.deepEqual(w.state.faults[0].tries.map((t) => t.said), ["fault", "good"]);
});

test("what the night was outlives its tries: a run's id is its job's, so a try takes its row, and when each first stopped, how often, and what all of them cost stays", () => {
	const w = night();
	for (const n of [1, 2, 3]) w.stop({}, { run: `r${n}`, cost: 10 });
	const id = w.open()[0].id;
	const attempt = (run, as) => { w.at += HOUR; w.state = takeTry(w.state, id, { run, at: w.at, untilMs: MIN, now: true }); as({}, { run, cost: 100 }); };
	for (const run of ["r1", "r2", "r1"]) attempt(run, w.stop);
	attempt("r3", w.other);
	const [fault] = w.open();
	assert.deepEqual(fault.firsts, [T0 + MIN, T0 + 2 * MIN, T0 + 3 * MIN]);
	assert.deepEqual(Object.fromEntries(fault.runs.map((run) => [run.run, [run.first - T0, run.times]])), { r1: [MIN, 3], r2: [2 * MIN, 2], r3: [3 * MIN, 1] });
	assert.deepEqual(fault.spent, { runs: 7, micros: 430 }, "three stops, three tries it stopped, and one that ended another way");
	attempt("r3", w.good);
	assert.deepEqual([w.open().length, w.state.faults[0].spent], [0, { runs: 8, micros: 530 }], "and the one that got through");
});

test("a try refused at a limit says nothing, one that could not start gives its turn back, and after a day it is tried every six hours", () => {
	const w = night();
	for (let i = 0; i < 3; i++) w.stop();
	const [{ id, openedAt }] = w.open();
	w.state = takeTry(w.state, id, { run: "a", at: openedAt + 30 * MIN, untilMs: MIN });
	assert.equal(endTry(w.state, id, { run: "b", at: openedAt + 31 * MIN, said: "waited", everyMs: HOUR }), null, "not another run's to end");
	assert.equal(w.other({}, { run: "a", at: openedAt + 31 * MIN }).closed, null);
	assert.deepEqual([w.open()[0].tries[0].said, w.open()[0].trying], ["unclear", null]);
	w.state = endTry(w.state, id, { at: openedAt + 25 * HOUR, said: "doctor", everyMs: HOUR });
	assert.equal(w.open()[0].nextTryAt, openedAt + 31 * HOUR);
	w.state = letGo(w.state, id, { at: openedAt + 26 * HOUR, by: "alice" });
	assert.deepEqual([w.open().length, w.state.faults[0].closedBy], [0, { why: "person", by: "alice" }]);
	assert.equal(letGo(w.state, id, { at: 0, by: "bob" }), null);
});

test("a person lets them go on: what stopped before the press counts no more, and it opens again after three more", () => {
	const w = night();
	for (let i = 0; i < 4; i++) w.stop();
	const [{ id }] = w.open();
	w.state = letGo(w.state, id, { at: w.at + 1, by: "alice" });
	assert.equal(w.holds({}), false);
	assert.deepEqual([w.stop().opened, w.stop().opened, w.stop().opened], [null, null, id]);
});

test("the same end told twice is told once, and nothing grows without a bound", () => {
	const w = night();
	const one = { at: T0, startedAt: T0, run: "r", task: "t", fault: faultOf({ reason: "worker-error" }), reason: "worker-error", good: false, facts: { machine: "m" } };
	const opts = { runs: 3, firstMs: 1, everyMs: 1, newId: () => "x" };
	const first = noteEnd(w.state, { ...one }, opts).state;
	assert.equal(noteEnd(first, { ...one }, opts).state, first);
	for (let i = 0; i < FAULT_LIMITS.ends + 50; i++) w.stop();
	assert.ok(w.state.ends.length <= FAULT_LIMITS.ends && w.open()[0].runs.length <= FAULT_LIMITS.runs);
});
