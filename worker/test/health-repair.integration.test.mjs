import assert from "node:assert/strict";
import { test } from "node:test";
import { HEALTH_REPAIR_REASONS, readHealthRepair } from "../src/health-repair.mjs";
import { parseTriggersDocument } from "../src/triggers.mjs";
import { readHealth } from "../src/health-view.mjs";
import { readFileSync } from "node:fs";
import { MIN, healthWorld, repairOf, ruleOf, skip, sourceOf, targetOf } from "./helpers/health-world.mjs";

const off = () => ({ value: 3 });
const REF = "github:acme/web#1";
const opened = async (t, options = {}) => {
	const w = await healthWorld(t, { triggers: [ruleOf(), repairOf()], db: 10, ...options });
	w.answer = off;
	await w.pass(66);
	return w;
};
const start = (w, patch = {}, id = "job-1") => ({ id, timestamp: w.clock, data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 1 }, trigger: { matched: { type: "label", index: 1 } }, ...patch } });
const last = async (w) => (await w.repairStore.journalRows("web"))[0];

test("each check of drive's says no in its own word, a check that could not be made says unread, and only a change is written", { skip }, async (t) => {
	const w = await opened(t);
	assert.deepEqual({ ...(await last(w)), at: null }, { at: null, issue: REF, source: "web-health", target: "sec", would: REF, reason: "would-start", trigger: 1 });
	const steps = [
		["being-worked", () => { w.busy = new Set([REF]); }],
		["open-pull-request", () => { w.busy = new Set(); w.items.items = [{ kind: "pr", closes: [REF] }]; }],
		["day-cap", () => { w.items.items = []; w.capped = true; }],
		["unread", () => { w.capped = false; w.busy = null; }],
		["would-start", () => { w.busy = new Set(); }],
		["unread", () => { w.items.repos = [{ member: "github:acme/web", state: "unread" }]; }],
		["no-trigger", () => { w.write({ "web-health": sourceOf() }, [ruleOf(), repairOf({ kind: "gitlab" })]); }],
	];
	for (const [reason, change] of steps) {
		change();
		await w.pass(60);
		const row = await last(w);
		assert.equal(row.reason, reason);
		assert.equal(row.would, reason === "would-start" ? REF : null, `${reason} would start nothing`);
	}
	const rows = await w.repairStore.journalRows("web");
	assert.equal(rows.length, steps.length + 1, "one row a change, however often it looks");
	assert.ok(rows.every((r) => HEALTH_REPAIR_REASONS.includes(r.reason)));
});

test("an issue whose target is not off is judged by nobody, and neither is a project with no trigger that opts in", { skip }, async (t) => {
	const w = await opened(t);
	const before = (await w.repairStore.journalRows("web")).length;
	w.answer = () => new Error("down");
	await w.pass(30);
	assert.equal((await w.state()).state, "unknown");
	w.busy = new Set([REF]);
	await w.pass(60);
	assert.equal((await w.repairStore.journalRows("web")).length, before, "an unknown target is no reason to repair");
	const plain = await opened(t, { triggers: [ruleOf()] });
	assert.deepEqual([await plain.repairStore.journalRows("web"), plain.itemReads], [[], undefined], "and nothing is read for it");
});

test("a person's start is compared with the last word before it, once a run, and drive's bar is shown", { skip }, async (t) => {
	const w = await opened(t);
	await w.repair.noteStart(start(w), "web");
	await w.repair.noteStart(start(w), "web");
	w.capped = true;
	await w.pass(60);
	await w.repair.noteStart(start(w, {}, "job-2"), "web");
	// What is no person's choice of what to work on is not compared.
	for (const patch of [{ startedBy: "roadmap-drive" }, { followUp: { cause: "checks" } }, { replica: 2 }, { trigger: { matched: { index: 0 } } }, { target: { type: "issue", number: 77 } }, { target: { type: "pull_request", number: 1 } }]) await w.repair.noteStart(start(w, patch, "job-x"), "web");
	const seen = await readHealthRepair(w.repairStore, "web");
	assert.deepEqual(seen.compared.map(({ jobId, started, would, same }) => ({ jobId, started, would, same })), [{ jobId: "job-2", started: REF, would: null, same: false }, { jobId: "job-1", started: REF, would: REF, same: true }]);
	assert.deepEqual([seen.count, seen.matched, seen.bar], [2, 1, { compared: 10, same: 9, met: false }]);
	assert.deepEqual(seen.verdicts.map((v) => [v.issue, v.would, v.reason]), [[REF, false, "day-cap"]]);
	// Ten of which nine matched meets the bar, and the eleventh looks at the last ten alone.
	w.capped = false;
	await w.pass(60);
	for (let i = 3; i < 13; i += 1) await w.repair.noteStart(start(w, {}, `job-${i}`), "web");
	const ten = await readHealthRepair(w.repairStore, "web");
	assert.deepEqual([ten.count, ten.matched, ten.bar.met], [10, 10, true]);
	await w.pass(60);
	assert.equal(w.queue.length, 0, "a met bar starts nothing");
	assert.equal(w.forge.get(1).state, "open");
});

test("the reader: every target with its state, issue and rules, unknown beside met and never in it, and a path for an operator alone", { skip }, async (t) => {
	const targets = [targetOf(), targetOf({ id: "bugs", label: "bug" }), { id: "coverage", measure: "probe", probe: "coverage", min: 85 }];
	const w = await healthWorld(t, { sources: { "web-health": sourceOf(targets), other: sourceOf([targetOf()], { project: "api" }) }, triggers: [ruleOf(), repairOf()], probes: { coverage: "/private/coverage" }, runProbe: async () => ({ unknown: "probe-timeout" }), db: 10 });
	w.answer = (target) => ({ value: target.id === "sec" ? 3 : 0 });
	await w.pass(66);
	const doc = parseTriggersDocument(readFileSync(w.path, "utf8"), w.path);
	const read = (options = {}) => readHealth({ redis: w.redis, doc, project: "web", now: () => w.clock, ...options });
	const seen = await read();
	assert.equal(seen.sources.length, 1);
	const [sec, bugs, coverage] = seen.sources[0].targets;
	assert.deepEqual(seen.sources[0].counts, { met: 1, off: 1, unknown: 1 });
	assert.deepEqual([sec.state, sec.value, sec.max, sec.rules, sec.issues, sec.unknown], ["off", 3, 0, ["web-rule"], [{ ruleId: "web-rule", repo: "github:acme/web", number: 1, state: "open", closeAfterMs: 120 * MIN }], null]);
	assert.ok(sec.offSince > 0);
	assert.deepEqual([bugs.state, bugs.issues, coverage.state, coverage.value, coverage.unknown.reason], ["met", [], "unknown", null, "probe-timeout"]);
	assert.deepEqual(seen.projects.web.repair.triggers, [1]);
	assert.doesNotMatch(JSON.stringify(seen), /\/private/);
	assert.equal("probePath" in coverage, false);
	const operator = await read({ probePaths: { coverage: "/private/coverage" } });
	assert.equal(operator.sources[0].targets[2].probePath, "/private/coverage");
	assert.equal((await read({ project: "api" })).projects.api.repair, null);
	assert.deepEqual((await read({ project: null })).sources.map((s) => s.source), ["web-health", "other"]);
	assert.deepEqual((await readHealth({ redis: w.redis, doc: { triggers: [], watchSources: {} }, now: () => w.clock })), { sources: [], projects: {} });
});

/** Looks once a minute until the target's issue is there. */
const untilOpened = async (w) => { for (let i = 0; i < 90 && w.forge.size === 0; i += 1) await w.pass(1, { step: 1 }); assert.equal(w.forge.size, 1); };

test("the verdict comes a minute after the issue, not an interval later, so an early start and a second one are compared", { skip }, async (t) => {
	const w = await healthWorld(t, { triggers: [ruleOf(), repairOf()], db: 10 });
	w.answer = off;
	await untilOpened(w);
	await w.pass(2, { step: 1 });
	assert.equal((await last(w))?.reason, "would-start");
	w.clock += 3 * MIN;
	await w.repair.noteStart(start(w, {}, "early"), "web");
	assert.deepEqual((await w.repairStore.comparedRows("web")).map((r) => [r.jobId, r.same]), [["early", true]]);
	// A run works on it, ends, and a person labels the issue again ten minutes later, inside one interval.
	w.busy = new Set([REF]);
	await w.pass(6, { step: 1 });
	assert.equal((await last(w)).reason, "being-worked");
	w.busy = new Set();
	await w.pass(10, { step: 1 });
	await w.repair.noteStart(start(w, {}, "again"), "web");
	assert.deepEqual((await w.repairStore.comparedRows("web")).map((r) => [r.jobId, r.same]), [["again", true], ["early", true]]);
});

test("what is being worked is read once a look, however many projects the look has", { skip }, async (t) => {
	const names = ["web", "api", "app"];
	const sources = Object.fromEntries(names.map((name) => [`${name}-health`, sourceOf([targetOf({ repo: `github:acme/${name}` })], { project: name })]));
	const rules = names.map((name) => ruleOf({ repo: `acme/${name}` }, { id: `${name}-rule`, source: `${name}-health` }));
	const w = await healthWorld(t, { sources, triggers: [...rules, ...names.map((project) => repairOf({ healthRepair: { project } }))], db: 10 });
	w.projects = names.map((id) => ({ id, members: [`github:acme/${id}`] }));
	w.items = { items: [], repos: names.map((name) => ({ member: `github:acme/${name}`, state: "read" })) };
	w.answer = off;
	await w.pass(60);
	assert.equal(w.forge.size, 3);
	w.busyReads = 0;
	const from = w.itemReads.length;
	await w.pass(10, { step: 1 });
	assert.equal(w.busyReads, 10);
	assert.ok(w.itemReads.length - from >= 6, "while each project's pull requests are its own to read");
	for (const name of names) assert.equal((await w.repairStore.journalRows(name)).length, 1, name);
});

test("looking every minute asks the forge once in five, one worker a minute, and at once when a run on the issue ended", { skip }, async (t) => {
	const w = await healthWorld(t, { triggers: [ruleOf(), repairOf()], db: 10 });
	const others = [w.measurer(), w.measurer()];
	w.answer = off;
	await untilOpened(w);
	const from = (w.itemReads ?? []).length;
	w.busyReads = 0;
	for (let i = 0; i < 60; i += 1) { await w.pass(1, { step: 1 }); await Promise.all(others.map((m) => m.tick())); }
	const asked = w.itemReads.length - from;
	assert.ok(asked >= 11 && asked <= 13, `${asked} reads of the forge in an hour`);
	assert.equal(w.busyReads, 60, "and one look a minute, however many workers there are");
	assert.equal((await w.repairStore.journalRows("web")).length, 1, "and one row, since nothing changed");
	w.busy = new Set([REF]);
	await w.pass(20, { step: 1 });
	const working = w.itemReads.length;
	assert.ok(working - from - asked <= 1, "an issue being worked needs no word of the forge");
	w.busy = new Set();
	await w.pass(1, { step: 1 });
	assert.equal((await last(w)).reason, "would-start");
	// A short run, inside the five minutes: the pull request it left is seen at the next look all the same.
	w.busy = new Set([REF]);
	await w.pass(2, { step: 1 });
	w.busy = new Set();
	w.items.items = [{ kind: "pr", closes: [REF] }];
	await w.pass(1, { step: 1 });
	assert.equal((await last(w)).reason, "open-pull-request");
});
