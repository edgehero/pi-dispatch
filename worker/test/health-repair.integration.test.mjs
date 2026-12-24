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
	assert.equal(rows.length, steps.length + 1, "two looks an hour, one row a change");
	assert.ok(rows.every((r) => HEALTH_REPAIR_REASONS.includes(r.reason)));
});

test("an issue whose target is not off is judged by nobody, and neither is a project with no trigger that opts in", { skip }, async (t) => {
	const w = await opened(t);
	const before = (await w.repairStore.journalRows("web")).length;
	w.answer = () => new Error("down");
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
