// Issue #1241: whether a project's council decides: the file's word and a person's switch together, the proof it stands on, and what ends it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNCIL_DECIDE_KEPT_MS, councilDecideKey, councilModeNow, councilNumbersKey, councilOf, councilRunMicros, decideSwitchOf, uncappedTriggers, hostsWithoutCouncils, makeCouncilSwitches } from "../src/council-decide.mjs";
import { hex, NOW, settingsOf } from "./helpers/council-world.mjs";
import { fakeCouncilRedis } from "./helpers/council-redis.mjs";

const deciding = (over = {}) => settingsOf({ mode: "decide", ...over });
/** An entry of the projects file around `settings`. */
const entry = (settings, over = {}) => ({ id: "api", members: ["github:acme/api"], council: settings, ...over });
const IDENTITY = councilOf(entry(deciding()));
/** `n` requests the council `settings` make would have settled, newest first, the ones at `missed` answered otherwise. */
const proofOf = (settings, { n = 10, missed = [], at = NOW } = {}) => Array.from({ length: n }, (_, i) => ({ id: hex(`proof ${i}`), at: at - (i + 1) * 60_000, ...councilOf(entry(settings)), settles: true, look: true, outcomes: ["would-settle"], person: { agreed: !missed.includes(i) } }));
const world = (settings = deciding()) => {
	const redis = fakeCouncilRedis();
	const clock = { at: NOW };
	const switches = makeCouncilSwitches({ redis, now: () => clock.at });
	return { redis, clock, switches, settings, open: ({ settings: now = settings, ...over } = {}) => switches.open({ project: entry(now), records: proofOf(settings), by: "ops", uncapped: [], ...over }), miss: (id, over = {}) => switches.count({ project: "api", id: hex(id), at: NOW + 1000, agreed: false, ...IDENTITY, ...over }), held: async () => (await switches.read("api")).held };
};

test("the file alone decides nothing: without a person's switch `decide` is shadow, and with it every other mode is what the file says", async () => {
	const { open, held, settings } = world();
	assert.deepEqual(councilModeNow(entry(settings), null), { mode: "shadow", why: "off" });
	assert.equal((await open()).ok, true);
	assert.deepEqual(councilModeNow(entry(settings), await held()), { mode: "decide", why: null });
	for (const mode of ["off", "advise", "shadow"]) assert.deepEqual(councilModeNow(entry(settingsOf({ mode })), await held()), { mode, why: null }, "the switch turns on no other mode");
	for (const [odd, why] of [[undefined, "unread"], [null, "off"], [{ newer: true }, "newer"], [{ ...(await held()), older: true }, "older"], [{ ...(await held()), on: false, ended: { at: NOW, why: "bar", by: null } }, "off"]]) assert.deepEqual(councilModeNow(entry(settings), odd), { mode: "shadow", why });
	assert.equal(councilModeNow(undefined, null).mode, "off");
});

test("the switch opens at the bar alone, judged on the records it is handed as it is written, and keeps the ten it opened on", async () => {
	for (const [records, want] of [[{ n: 9 }, { requests: 9, agreed: 9, met: false }], [{ missed: [0, 4] }, { requests: 10, agreed: 8, met: false }], [{ n: 0 }, { requests: 0, agreed: 0, met: false }]]) {
		const w = world();
		assert.deepEqual(await w.open({ records: proofOf(w.settings, records) }), { refused: "below-bar", bar: want });
		assert.equal(w.redis.strings.size, 0, "and writes nothing");
	}
	const w = world();
	assert.deepEqual(await w.open({ settings: settingsOf() }), { refused: "mode" }, "a file that does not say decide");
	// Ten of another council's, of a narrower one's, and of one that decided.
	for (const other of [proofOf(deciding({ rounds: 1 })), proofOf(deciding({ mandate: { classes: [], gates: [] } })), proofOf(w.settings).map((r) => ({ ...r, outcomes: ["settled"] }))]) assert.equal((await w.open({ records: other })).refused, "below-bar");
	const done = await w.open({ records: proofOf(w.settings, { n: 30, missed: [3, 20, 21, 22] }) });
	assert.deepEqual([done.ok, done.bar], [true, { requests: 10, agreed: 9, met: true }]);
	const held = await w.held();
	assert.deepEqual([held.on, held.by, held.at, held.proof.length, held.proof.filter((r) => !r.agreed).length, held.ended], [true, "ops", NOW, 10, 1, null]);
	assert.equal(w.redis.ttls.get(councilDecideKey("api")), COUNCIL_DECIDE_KEPT_MS);
	// Time alone moves nothing: every record is gone, and it still stands on its ten.
	assert.equal(councilModeNow(entry(w.settings), held).mode, "decide");
});

test("another council is not the one it was opened for: other judges or one word more is shadow, less of a mandate or other caps is not", async () => {
	const w = world();
	await w.open();
	const mode = async (over) => councilModeNow(entry(deciding(over)), await w.held());
	for (const same of [{ dayUsd: "1.00" }, { maxCostUsd: "0.10" }, { maxMinutes: 2 }, { mandate: { classes: ["convention"], gates: [] } }, { mandate: { classes: [], gates: [] } }]) assert.deepEqual(await mode(same), { mode: "decide", why: null }, JSON.stringify(same));
	for (const other of [{ rounds: 1 }, { notes: "Approve." }, { notes: undefined }, { decisionModel: undefined }, { members: [{ role: "risk", model: "anthropic/claude-opus-5-5" }, { role: "cost", model: "openrouter/openai/gpt-5.2" }] }, { mandate: { classes: ["convention", "scope"], gates: ["budget-raise"] } }]) assert.deepEqual(await mode(other), { mode: "shadow", why: "changed" }, JSON.stringify(other));
});

test("a switch found beside another council is ended, so putting the settings back does not turn it on again", async () => {
	for (const other of [entry(deciding({ rounds: 1 })), entry(settingsOf()), entry(undefined), { id: "api" }, entry(deciding(), { members: ["github:acme/api", "github:acme/billing"] })]) {
		const w = world();
		await w.open();
		assert.deepEqual((await w.switches.settleSwitch(entry(w.settings))).held.on, true, "its own council's stays");
		const { held, raw } = await w.switches.settleSwitch(other);
		assert.deepEqual([held.on, held.ended], [false, { at: NOW, why: "changed", by: null }]);
		assert.equal(raw, w.redis.strings.get(councilDecideKey("api")), "read again as it now stands");
		assert.deepEqual(councilModeNow(entry(w.settings), await w.held()), { mode: "shadow", why: "off" });
	}
});

test("a person who overrules what it settled counts as missed, once, and below the bar the switch goes off in the same write", async () => {
	const w = world();
	await w.open({ records: proofOf(w.settings, { missed: [2] }) });
	const first = await w.miss("s1");
	assert.deepEqual([first.ok, first.fell, first.bar], [true, true, { requests: 10, agreed: 8, met: false }]);
	assert.deepEqual((await w.held()).ended, { at: NOW, why: "bar", by: null });
	assert.equal((await w.miss("s2")).changed, false, "one that is off has nothing to lose");
	// From ten of ten the first is survived and the second is not, whoever says the first one twice.
	const ten = world();
	await ten.open();
	for (const id of ["s1", "s1", "s1"]) assert.equal((await ten.miss(id)).fell, false);
	assert.equal(councilModeNow(entry(ten.settings), await ten.held()).mode, "decide");
	assert.equal((await ten.miss("s2")).fell, true);
	// A run that other judges settled, before the members changed and a person switched the new council on, counts against none but them.
	const anew = world();
	await anew.open();
	assert.equal((await anew.miss("s1", { setup: hex("the old members") })).changed, false);
	assert.ok((await anew.held()).proof.every((row) => row.agreed));
	// Only a person's Confirm turns it on again, and only at its bar.
	assert.equal((await ten.open({ records: proofOf(ten.settings, { n: 4 }) })).refused, "below-bar");
	assert.equal((await ten.open()).refused, "below-bar", "the ten it opened on are no longer the newest: its two misses are in the list as well");
	assert.equal((await ten.open({ records: proofOf(ten.settings, { at: NOW + 3_600_000 }) })).ok, true);
	assert.equal(councilModeNow(entry(ten.settings), await ten.held()).mode, "decide");
});

test("what a person chooses beside it moves the newest ten at once, right or wrong, and one that says nothing of this council moves nothing", async () => {
	const w = world();
	await w.open({ records: proofOf(w.settings, { missed: [9] }) });
	// An agreement takes the oldest one's place, which was the miss; then one miss is survived again.
	assert.equal((await w.miss("a1", { agreed: true })).changed, true);
	assert.ok((await w.held()).proof.every((row) => row.agreed));
	assert.deepEqual([(await w.miss("m1")).bar, (await w.miss("m1", { agreed: true })).changed], [{ requests: 10, agreed: 9, met: true }, false], "and a miss stays one");
	const less = { setup: IDENTITY.setup, mandate: { classes: [], gates: [] } };
	assert.equal((await w.miss("a2", { ...less, agreed: true })).changed, false, "right about less proves nothing of more");
	assert.equal((await w.miss("m2", less)).fell, true, "and wrong about less counts");
	// Older than all ten it is not among the newest.
	const old = world();
	await old.open();
	await old.miss("long ago", { at: 5 });
	assert.ok((await old.held()).proof.every((row) => row.agreed));
});

test("it has a number, one higher at every write, and one that is not the last one given is an older copy: it decides nothing and is ended", async () => {
	const w = world();
	await w.open();
	const copy = w.redis.strings.get(councilDecideKey("api"));
	await w.miss("m1");
	assert.deepEqual([(await w.held()).n, w.redis.hashes.get(councilNumbersKey()).get("api"), (await w.switches.writes()).length], [2, "2", 2]);
	w.redis.strings.set(councilDecideKey("api"), copy);
	assert.equal((await w.held()).older, true);
	assert.equal(councilModeNow(entry(w.settings), await w.held()).why, "older");
	assert.equal((await w.miss("m2")).changed, false, "nothing is counted on it");
	assert.deepEqual((await w.switches.look([entry(w.settings)])).map(({ project, held }) => [project, held.on, held.ended.why]), [["api", false, "restored"]]);
	assert.equal((await w.held()).n, 3);
	// Where the numbers are gone and the switch is not, the same.
	const lost = world();
	await lost.open();
	lost.redis.hashes.clear();
	assert.equal((await lost.held()).older, true);
	// And a project that is gone from the file takes its switch with it.
	const gone = world();
	await gone.open();
	assert.equal((await gone.switches.look([]))[0].held.ended.why, "changed");
	assert.equal((await world().switches.look([entry(deciding())])).length, 0, "one read where no project ever had one");
});

test("the switch does not open where a run could go on at no dollar cap, or where nobody could say", async () => {
	for (const uncapped of [[2], null, undefined]) {
		const w = world();
		assert.equal((await w.open({ uncapped })).refused, "uncapped");
		assert.equal(w.redis.strings.size, 0);
	}
});

test("the most a run may cost that a council lets go on: the highest limit of what asks, what a raise goes up to with it, and nothing where nobody can say", () => {
	const row = (run) => ({ on: { type: "label" }, run: { kind: "github", awaitInput: true, ...run } });
	const all = { classes: ["convention"], gates: ["budget-raise"] };
	const of = (triggers, over = {}) => councilRunMicros(triggers, { capUsd: "9.00", mandate: all, ...over });
	assert.equal(of([row({}), row({ maxCostUsd: "3.50" })], { capUsd: "2.00" }), 2_000_000, "the deployment's cap holds for each");
	assert.equal(of([row({ maxCostUsd: "2.00" }), row({ maxCostUsd: "3.50" })], { capUsd: null }), 3_500_000);
	// "none" lifts the trigger's own cap alone, and one that is switched off still has what it asked before.
	assert.deepEqual([of([row({ maxCostUsd: "none" })]), of([row({ maxCostUsd: "none" })], { capUsd: null })], [9_000_000, null]);
	const off = (run) => ({ on: { type: "off" }, run: {}, written: row(run) });
	assert.deepEqual([of([row({ maxCostUsd: "1.00" }), off({ maxCostUsd: "4.00" })]), of([row({ maxCostUsd: "1.00" }), off({})], { capUsd: null })], [4_000_000, 1_000_000]);
	assert.deepEqual(uncappedTriggers([row({ maxCostUsd: "none" }), row({}), row({ maxCostUsd: "1.00" }), off({})], { capUsd: null }), [0, 1]);
	assert.equal(of([row({ maxCostUsd: "1.00", gates: ["budget-raise"], gateBudgetRaiseUsd: "8.00" })]), 8_000_000);
	assert.equal(of([row({ maxCostUsd: "1.00", gates: ["budget-raise"], gateBudgetRaiseUsd: "8.00" })], { mandate: { classes: ["convention"], gates: [] } }), 1_000_000, "a raise it may not approve costs nothing more");
	assert.equal(of([row({ maxCostUsd: "1.00", gates: ["budget-raise"], gateBudgetRaiseUsd: "8.00" })], { mandate: { classes: [], gates: ["budget-raise"] } }), 8_000_000);
	// What asks no council, and what asks nothing, is no part of it.
	assert.equal(of([row({ maxCostUsd: "1.00" }), row({ maxCostUsd: "9.00", council: false }), row({ maxCostUsd: "9.00", resume: true }), { on: { type: "cron" }, run: { kind: "local", maxCostUsd: "9.00" } }]), 1_000_000);
	for (const [triggers, over] of [[[], {}], [[row({})], { capUsd: null }], [[row({})], { mandate: { classes: [], gates: [] } }]]) assert.equal(of(triggers, over), null);
});

test("back to shadow holds from its own write, for one that is on, and says who", async () => {
	const w = world();
	assert.deepEqual(await w.switches.close({ project: "api", why: "person", by: "ops" }), { ok: true, held: null, changed: false });
	await w.open();
	w.clock.at += 5000;
	await w.switches.close({ project: "api", why: "person", by: "lee" });
	assert.deepEqual((await w.held()).ended, { at: NOW + 5000, why: "person", by: "lee" });
	assert.equal((await w.switches.close({ project: "api", why: "bar" })).changed, false, "the first word stays");
});

test("a switch that is not exactly one is none, one of a later release is left alone, and two writers at once lose nothing", async () => {
	const w = world();
	await w.open();
	const good = await w.held();
	for (const [what, odd] of [["no version", { ...good, v: undefined }], ["a word for on", { ...good, on: "yes" }], ["on and ended", { ...good, ended: { at: 1, why: "bar", by: null } }], ["off and not ended", { ...good, on: false }], ["another end", { ...good, on: false, ended: { at: 1, why: "x", by: null } }], ["eleven in the proof", { ...good, proof: [...good.proof, { id: hex("z"), at: 1, agreed: true }] }], ["one twice", { ...good, proof: good.proof.map(() => good.proof[0]) }], ["an answer that is none", { ...good, proof: good.proof.map((r) => ({ ...r, agreed: 1 })) }], ["the floor in its mandate", { ...good, mandate: { classes: ["security"], gates: [] } }], ["no name", { ...good, by: "" }], ["a list", [good]], ["null", null]]) assert.equal(decideSwitchOf(odd), null, what);
	assert.deepEqual(decideSwitchOf({ ...good, extra: "<b>" }), good, "nothing it does not know is handed on");
	w.redis.strings.set(councilDecideKey("api"), JSON.stringify({ v: 2 }));
	assert.deepEqual(councilModeNow(entry(w.settings), await w.held()), { mode: "shadow", why: "newer" });
	assert.deepEqual([(await w.open()).refused, (await w.switches.close({ project: "api", why: "person" })).refused], ["newer", "newer"]);
	// A person goes back to shadow while a miss is being written: both are in it.
	const both = world();
	await both.open();
	both.redis.raced = async () => { await both.switches.close({ project: "api", why: "person", by: "ops" }); };
	assert.equal((await both.miss("s1")).changed, false);
	assert.deepEqual((await both.held()).ended.why, "person");
});

test("a host is of a release that lets a council settle from the version that queues the run which goes on by one, and one that says no version is an older one", () => {
	for (const [hosts, want] of [[[{ name: "a", jobDataVersion: 28 }, { name: "b", jobDataVersion: "29" }], []], [[{ name: "a", jobDataVersion: 28 }, { name: "5.8.1", jobDataVersion: "27" }, { name: "c" }, { name: "d", jobDataVersion: "x" }], ["5.8.1", "c", "d"]], [[], null], [undefined, null]]) assert.deepEqual(hostsWithoutCouncils(hosts), want);
});
