import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeProbeRunner } from "../src/health-probe.mjs";
import { watchFingerprint } from "../src/watch-contract.mjs";
import { makeWatchIssuePublisher } from "../src/watch-issue.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { healthFinding, healthSlot, HEALTH_PROBE_GRACE_MS } from "../src/health-measurer.mjs";
import { HEALTH_ABLE_MS } from "../src/health-state.mjs";
import { MIN, healthWorld, ruleOf, skip, sourceOf, targetOf } from "./helpers/health-world.mjs";

const off = () => ({ value: 3 });
const met = () => ({ value: 0 });
const down = () => Object.assign(new Error("502"), { status: 502 });

test("red opens one issue, unknown keeps it open however long, green closes it after closeAfter, and red opens it again", { skip }, async (t) => {
	const w = await healthWorld(t);
	w.answer = off;
	await w.pass(180);
	assert.equal(w.forge.size, 1, "one target, one issue");
	assert.equal(w.issue().state, "open");
	assert.equal(w.issue().title, "[health] web-health sec");
	assert.match(w.issue().body, /Target: sec\nMeasures: open issues and pull requests with the target's label\nValue: 3\nLimit: at most 0\nOff since: 2026-12-01T/);
	assert.doesNotMatch(w.issue().body, /security|acme/, "no label and no repository");

	w.answer = down;
	await w.pass(3 * 1440, { step: 10 });
	assert.deepEqual([(await w.state()).state, (await w.state()).reason, w.issue().state], ["unknown", "forge-unreadable", "open"], "three days without an answer closes nothing");

	w.answer = met;
	await w.pass(118);
	assert.equal(w.issue().state, "open", "met, and not for two hours yet");
	await w.pass(70);
	assert.equal(w.issue().state, "closed");
	assert.deepEqual(w.wrote.filter((x) => x === "close").length, 1);

	w.answer = off;
	await w.pass(40);
	assert.deepEqual([w.forge.size, w.issue().state], [1, "open"], "the same issue, open again");
});

test("an unknown between two met measurements starts the whole spell again, and so does a gap with none", { skip }, async (t) => {
	const w = await healthWorld(t);
	w.answer = off;
	await w.pass(60);
	w.answer = met;
	await w.pass(100);
	w.answer = down;
	await w.pass(30);
	w.answer = met;
	await w.pass(110);
	assert.equal(w.issue().state, "open", "100 minutes met before the unknown count for nothing");
	await w.pass(90, { measure: false });
	assert.equal(w.issue().state, "open", "a worker that was off measured nothing, so nothing was quiet");
	await w.pass(100);
	assert.equal(w.issue().state, "open");
	await w.pass(60);
	assert.equal(w.issue().state, "closed");
});

test("a worker that was off for a week closes nothing at its first look", { skip }, async (t) => {
	const w = await healthWorld(t);
	w.answer = off;
	await w.pass(60);
	w.answer = met;
	await w.pass(60);
	w.clock += 7 * 1440 * MIN;
	await w.runtime.drain();
	await w.pass(2);
	assert.equal(w.issue().state, "open");
	await w.pass(150);
	assert.equal(w.issue().state, "closed");
});

test("a target that goes red while its issue closes has it open again", { skip }, async (t) => {
	const w = await healthWorld(t);
	w.answer = off;
	await w.pass(60);
	w.answer = met;
	const issue = { target: ruleOf().run.issue, source: "web-health", ruleId: "web-rule" };
	w.onClose = async () => {
		const { watchFingerprint } = await import("../src/watch-contract.mjs");
		await w.watchStore.noteIssueActivity({ ...issue, fingerprint: watchFingerprint("web-health", ruleOf().on, { fields: { target: "sec" } }) });
	};
	await w.pass(200);
	assert.ok(w.closes.some((c) => c.reason === "watch-issue-close-raced"));
	assert.equal(w.issue().state, "open");
});

test("a target or a source taken out of the file leaves its issue to a person, and its state goes", { skip }, async (t) => {
	const w = await healthWorld(t, { sources: { "web-health": sourceOf([targetOf(), targetOf({ id: "bugs", label: "bug" })]) } });
	w.answer = off;
	await w.pass(60);
	assert.equal(w.forge.size, 2);
	w.write({ "web-health": sourceOf([targetOf({ id: "bugs", label: "bug" })]) }, [ruleOf()]);
	w.answer = met;
	await w.pass(400);
	const byTarget = Object.fromEntries([...w.forge.values()].map((i) => [i.title, i.state]));
	assert.deepEqual(byTarget, { "[health] web-health sec": "open", "[health] web-health bugs": "closed" });
	assert.equal(await w.state("sec"), null);
	assert.ok(w.closes.some((c) => c.reason === "watch-issue-close-policy-changed"));
	w.write({}, []);
	await w.pass(2);
	assert.equal(await w.redis.exists("health:state:web-health"), 0);
	// Put back, it is measured from nothing and its open issue is this one's to close again.
	w.write({ "web-health": sourceOf() }, [ruleOf()]);
	await w.pass(200);
	assert.equal([...w.forge.values()].find((i) => i.title.endsWith(" sec")).state, "closed");
	assert.equal(w.forge.size, 2);
});

test("a changed closeAfter is the one a met target's issue closes by", { skip }, async (t) => {
	const w = await healthWorld(t);
	w.answer = off;
	await w.pass(60);
	w.answer = met;
	await w.pass(40);
	w.write({ "web-health": sourceOf() }, [ruleOf({ closeAfter: "8h" })]);
	await w.pass(300);
	assert.equal(w.issue().state, "open");
	await w.pass(240);
	assert.equal(w.issue().state, "closed");
});

test("one worker an interval measures a source, and an edited source waits for no interval", { skip }, async (t) => {
	const w = await healthWorld(t);
	const workers = Array.from({ length: 5 }, () => w.measurer());
	for (let i = 0; i < 60; i += 1) { w.clock += MIN; await Promise.all(workers.map((m) => m.tick())); }
	assert.ok(w.reads === 2 || w.reads === 3, `${w.reads} measurements in an hour of 30 minutes`);
	const before = w.reads;
	w.write({ "web-health": sourceOf([targetOf({ max: 9 })]) }, [ruleOf()]);
	await Promise.all(workers.map((m) => m.tick()));
	assert.equal(w.reads, before + 1);
});

test("the caps, the cooldown and an off rule hold for a measured finding as for any other", { skip }, async (t) => {
	const w = await healthWorld(t, { triggers: [ruleOf({}, { cooldown: "6h" })] });
	w.answer = off;
	await w.pass(300);
	assert.equal(w.wrote.length, 1, "five hours off inside a six hour cooldown is one write");
	const w2 = { ...ruleOf(), off: true };
	w.write({ "web-health": sourceOf() }, [w2]);
	await w.pass(500);
	assert.equal(w.wrote.length, 1, "a rule that is off admits nothing");
	assert.equal((await w.state()).state, "off", "and the target is still measured");
});

test("an investigate rule starts its paid job by the same admission", { skip }, async (t) => {
	const rule = ruleOf();
	rule.run = { kind: "local", mode: "investigate", folder: "/srv/web", flow: "look", task: "look", maxCostUsd: "1.00" };
	const w = await healthWorld(t, { triggers: [rule] });
	w.answer = off;
	await w.pass(60);
	assert.equal(w.lastResult.data.kind, "local");
	assert.equal(w.lastResult.data.watch.ruleId, "web-rule");
	assert.equal(w.forge.size, 0);
});

test("a repository the project does not hold is not read at all", { skip }, async (t) => {
	const w = await healthWorld(t);
	w.projects = [{ id: "web", members: ["github:acme/other"] }];
	await w.pass(2);
	assert.deepEqual([w.reads, (await w.state()).reason], [0, "not-in-project"]);
	w.projects = [];
	await w.pass(40);
	assert.equal((await w.state()).reason, "not-in-project");
});

test("a host without the probe leaves the turn to one that has it, and says probe-unknown where none does", { skip }, async (t) => {
	const probe = { id: "coverage", measure: "probe", probe: "coverage", min: 85 };
	const w = await healthWorld(t, { sources: { "web-health": sourceOf([probe]) } });
	const without = w.measurer({ probes: {}, runProbe: async () => ({ unknown: "probe-unknown" }) });
	const has = w.measurer({ probes: { coverage: "/x" }, runProbe: async (name, args) => { assert.deepEqual([name, args.project, args.target], ["coverage", "web", "coverage"]); return { value: 91 }; } });
	await without.tick();
	assert.equal(await w.state("coverage"), null);
	await has.tick();
	assert.deepEqual([(await w.state("coverage")).state, (await w.state("coverage")).value], ["met", 91]);
	w.clock += 31 * MIN;
	await without.tick();
	assert.equal((await w.state("coverage")).value, 91);
	assert.equal((await w.state("coverage")).state, "met");
	await w.hostsGone();
	for (let waited = 0; waited <= 2 * HEALTH_PROBE_GRACE_MS; waited += MIN) { w.clock += MIN; await without.tick(); }
	assert.equal((await w.state("coverage")).reason, "probe-unknown");
});

test("a worker that stops in the middle writes nothing, and a file that does not load changes nothing", { skip }, async (t) => {
	const w = await healthWorld(t);
	let release;
	const m = w.measurer({ readTarget: () => new Promise((resolve) => { release = () => resolve({ value: 9 }); }) });
	const going = m.tick();
	while (release === undefined) await new Promise((r) => setImmediate(r));
	m.close();
	release();
	await going;
	assert.equal(await w.state(), null);
	await w.pass(31);
	const kept = await w.state();
	w.write("nope", []);
	await w.pass(60);
	assert.deepEqual(await w.state(), kept);
	assert.equal(w.logs.filter((l) => l.event === "health_triggers_unread").length, 1, "said once");
});

test("no log line, state or finding holds a label, a probe's path or what a probe printed", { skip }, async (t) => {
	const w = await healthWorld(t, { sources: { "web-health": sourceOf([targetOf({ label: "very-private-label" }), { id: "p", measure: "probe", probe: "cov", max: 1 }]) }, probes: { cov: "/private/place/cov" } });
	w.answer = off;
	await w.pass(60);
	const keys = await w.redis.keys("*");
	const all = await Promise.all(keys.map(async (k) => { const type = await w.redis.type(k); return type === "string" ? w.redis.get(k) : type === "hash" ? JSON.stringify(await w.redis.hgetall(k)) : type === "zset" ? JSON.stringify(await w.redis.zrange(k, 0, -1)) : JSON.stringify(await w.redis.lrange(k, 0, -1)); }));
	assert.doesNotMatch(`${JSON.stringify(w.logs)}${all.join("\n")}${keys.join("\n")}${JSON.stringify([...w.forge.values()])}`, /very-private-label|\/private\/place/);
	assert.ok(keys.some((k) => k === "health:state:web-health"));
});

test("a slot is the source's own, and a finding says three fields and no more", () => {
	const half = 30 * MIN;
	const edges = new Set(["a", "b", "c", "d"].map((source) => { let at = 0; while (healthSlot(source, 30, at) === healthSlot(source, 30, at + MIN)) at += MIN; return at; }));
	assert.ok(edges.size > 1, "sources that share an interval do not share its start");
	assert.equal(healthSlot("a", 30, 5 * half) + 1, healthSlot("a", 30, 6 * half));
	assert.deepEqual(healthFinding(targetOf(), { value: 1000, atLeast: true }, 0).fields, { target: "sec", value: ">=1000", bound: "max 0" });
});

/** The issue a script's signed findings opened under the same source, rule and target, before pi-dispatch measured it itself. */
async function sentIssue(w) {
	const publish = makeWatchIssuePublisher({ redis: w.redis, adapter: w.adapter, now: () => w.clock });
	const fingerprint = watchFingerprint("web-health", ruleOf().on, { fields: { target: "sec" }, severity: "warning" });
	await publish({ source: "web-health", ruleId: "web-rule", fingerprint, finding: { count: 1, severity: "warning", fields: { target: "sec" } }, target: ruleOf().run.issue });
	assert.equal(w.issue().state, "open");
}

test("an issue a signed source opened closes on measurements alone once the source is measured here", { skip }, async (t) => {
	const w = await healthWorld(t);
	await sentIssue(w);
	w.answer = down;
	await w.pass(200);
	w.clock += 3 * 60 * MIN;
	await w.runtime.drain();
	assert.equal(w.issue().state, "open", "every read failed, and then no worker ran");
	w.answer = met;
	await w.pass(30);
	w.clock += 3 * 60 * MIN;
	await w.runtime.drain();
	assert.equal(w.issue().state, "open", "met for half an hour, and then no worker ran");
	await w.pass(100);
	assert.equal(w.issue().state, "open");
	await w.pass(80);
	assert.equal(w.issue().state, "closed", "met over the whole of closeAfter");
});

test("one never measured at all, or in a file that does not load, is not quiet either", { skip }, async (t) => {
	const w = await healthWorld(t);
	await sentIssue(w);
	await w.pass(600, { measure: false, step: 10 });
	assert.equal(w.issue().state, "open");
	w.write("nope", []);
	await w.pass(300, { measure: false, step: 10 });
	w.write({ "web-health": sourceOf() }, [ruleOf()]);
	await w.pass(10, { measure: false });
	assert.equal(w.issue().state, "open");
});

test("a target that becomes unknown while its issue closes has it open again", { skip }, async (t) => {
	const w = await healthWorld(t);
	w.answer = off;
	await w.pass(60);
	w.answer = met;
	const other = w.measurer();
	w.onClose = async () => {
		w.onClose = undefined;
		w.answer = down;
		w.clock += 31 * MIN;
		await other.tick();
		assert.equal((await w.state()).state, "unknown");
	};
	await w.pass(200);
	assert.ok(w.closes.some((c) => c.reason === "watch-issue-close-raced"));
	assert.equal(w.issue().state, "open");
});

test("a kept state that cannot be read is no quiet time", { skip }, async (t) => {
	const w = await healthWorld(t);
	w.answer = off;
	await w.pass(60);
	await w.redis.del("health:state:web-health");
	await w.redis.set("health:state:web-health", "not a hash");
	await w.pass(600, { measure: false, step: 10 });
	assert.equal(w.issue().state, "open");
});

test("a target whose first issue the forge refused has one once the forge is back, and one alone", { skip }, async (t) => {
	const w = await healthWorld(t);
	const create = w.adapter.createIssue;
	w.mayFail = true;
	w.adapter.createIssue = async () => { throw new Error("502"); };
	w.answer = off;
	await w.pass(60);
	assert.equal(w.forge.size, 0);
	w.adapter.createIssue = create;
	await w.pass(180);
	assert.deepEqual([w.forge.size, w.issue()?.state, w.wrote.filter((x) => x === "create").length], [1, "open", 1]);
});

const probeOf = (id, probe) => ({ id, measure: "probe", probe, min: 1 });
/** How many minutes each target spent in each state while `workers` look once a minute. */
async function minutesOf(w, workers, minutes, ids) {
	const seen = Object.fromEntries(ids.map((id) => [id, {}]));
	for (let i = 0; i < minutes; i += 1) {
		w.clock += MIN;
		for (const m of workers) await m.tick();
		for (const id of ids) { const s = await w.state(id); if (s !== null) seen[id][s.state] = (seen[id][s.state] ?? 0) + 1; }
	}
	return seen;
}

test("two machines with one probe each measure one source's targets, each once an interval", { skip }, async (t) => {
	const w = await healthWorld(t, { sources: { "web-health": sourceOf([targetOf(), probeOf("a", "pa"), probeOf("b", "pb")]) } });
	const ran = [];
	const machine = (name) => w.measurer({ probes: { [name]: "/x" }, runProbe: async (probe) => { ran.push(probe); return probe === name ? { value: 5 } : { unknown: "probe-unknown" }; } });
	const seen = await minutesOf(w, [machine("pa"), machine("pb")], 600, ["a", "b", "sec"]);
	for (const id of ["a", "b", "sec"]) assert.deepEqual(Object.keys(seen[id]), ["met"], `${id}: ${JSON.stringify(seen[id])}`);
	const times = (name) => ran.filter((probe) => probe === name).length;
	for (const n of [times("pa"), times("pb"), w.reads]) assert.ok(n === 20 || n === 21, `${n} measurements in 600 minutes of 30`);
});

test("a target is left to a live machine that has its probe, however long that one is busy, and is probe-unknown once it is gone", { skip }, async (t) => {
	const ids = ["a", "b", "c", "d", "e", "f"];
	const w = await healthWorld(t, { sources: { "web-health": sourceOf(ids.map((id) => probeOf(id, "pa"))) } });
	const out = [];
	const has = w.measurer({ probes: { pa: "/x" }, runProbe: (name, { target }) => new Promise((resolve) => out.push({ target, resolve })) });
	const taken = [];
	const without = w.measurer({ runProbe: async (name, { target }) => { taken.push(target); return { unknown: "probe-unknown" }; } });
	await without.tick();
	const turn = has.tick();
	while (out.length < 4) await new Promise((r) => setImmediate(r));
	assert.equal((await w.marks()).length, ids.length, "said before the first target is taken");
	for (const key of await w.marks()) { const left = await w.redis.pttl(key); assert.ok(left > 0 && left <= HEALTH_ABLE_MS, `${left}`); }
	// Four probes that hang, two targets behind them: twenty minutes, and every mark from before is gone each minute.
	for (let minute = 0; minute < 20; minute += 1) {
		w.clock += MIN;
		await w.hostsGone();
		void has.tick();
		for (let i = 0; i < 500 && (await w.marks()).length < ids.length; i += 1) await new Promise((r) => setTimeout(r, 2));
		assert.equal((await w.marks()).length, ids.length, "said again in the middle of the turn");
		await without.tick();
	}
	assert.deepEqual([taken, out.length], [[], 4], "nothing was taken from the machine that has it");
	await w.hostsGone();
	await without.tick();
	assert.deepEqual([taken.includes("e"), taken.includes("f"), (await w.state("e")).reason], [true, true, "probe-unknown"]);
	has.close();
	for (const { resolve } of out) resolve({ aborted: true });
	await turn;
});

test("a machine whose declared script is not there leaves it to the one that has it", { skip }, async (t) => {
	const w = await healthWorld(t, { sources: { "web-health": sourceOf([probeOf("a", "pa")]) } });
	const script = join(tempDir("pd-1316-probe-"), "one");
	writeFileSync(script, '#!/bin/sh\necho \'{"value":5}\'\n');
	chmodSync(script, 0o755);
	const machine = (path) => w.measurer({ probes: { pa: path }, runProbe: makeProbeRunner({ probes: { pa: path } }) });
	const [missing, has] = [machine("/nope/x"), machine(script)];
	const seen = await minutesOf(w, [missing, has], 100, ["a"]);
	assert.deepEqual(Object.keys(seen.a), ["met"], JSON.stringify(seen));
	await w.hostsGone();
	await minutesOf(w, [missing], 40, ["a"]);
	assert.equal((await w.state("a")).reason, "probe-unknown", "with nobody that has it, a person is told so");
});
