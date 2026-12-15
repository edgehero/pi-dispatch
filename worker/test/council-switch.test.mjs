import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseTriggers, TRIGGERS_FILE_VERSION, triggersFileVersionFor } from "../src/triggers.mjs";
import { makeCheckCouncilOff } from "../src/triggers-file.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1242: `run.council: false`, a trigger's way to leave its project's council out of its runs. The loader's rule, and the worker's
// own read of it over real files: of the job that parked, of a job its run started, and of a question by its entry.

const flag = (value) => (value === undefined ? {} : { council: value });
const label = (value, more = {}) => ({ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", ...flag(value), ...more } });
const cron = (value, more = {}) => ({ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/docs", flow: "docs", task: "Update the docs", ...flag(value), ...more } });
const load = (entry, extra = {}) => parseTriggers(JSON.stringify({ version: TRIGGERS_FILE_VERSION, ...extra, triggers: [entry] }), "/t.json");
const file = (triggers) => { const path = join(tempDir("council-switch-"), "triggers.json"); writeFileSync(path, typeof triggers === "string" ? triggers : JSON.stringify({ triggers })); return path; };
const labelJob = (index, over = {}) => ({ kind: "github", repo: "acme/api", flow: "fix", trigger: { type: "label", matched: { index, label: "pi" } }, ...over });
const cronJob = (over = {}) => ({ kind: "local", folder: "/srv/docs", flow: "docs", task: "Update the docs", trigger: { type: "cron", id: "nightly" }, ...over });

test("run.council is a strict boolean, refused where no run asks a person anything, and needs no version of the file", () => {
	for (const entry of [label, cron]) {
		for (const value of [true, false]) {
			assert.deepEqual(load(entry(value)), load(entry()), "read live, never part of what a trigger is normalized to");
			assert.equal(triggersFileVersionFor({ triggers: [entry(value)] }), triggersFileVersionFor({ triggers: [entry()] }));
		}
		for (const value of ["false", 0, null, {}]) assert.throws(() => load(entry(value)), /trigger row 1 \(index 0\): run\.council must be true or false/, JSON.stringify(value));
	}
	assert.throws(() => load({ on: { type: "cron", id: "sync", pattern: "*/5 * * * *" }, run: { kind: "local", folder: "/srv", command: "sync", council: false } }), /run\.council is not available with run\.command/);
	const watch = { on: { type: "watch", id: "errors", source: "prod", fingerprint: ["service"], minCount: 1, window: "1s", cooldown: "1m", maxPerDay: 1 }, run: { kind: "local", folder: "/srv", flow: "look", council: false } };
	assert.throws(() => load(watch, { watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } } }), /run\.council is not available on a watch rule/);
});

test("a run's request is the council's unless its own trigger says otherwise, and a run it started counts as its own", () => {
	const off = makeCheckCouncilOff({ triggersPath: file([label(undefined), label(false, { flow: "docs-fix" }), cron(false)]) });
	assert.equal(off({ job: labelJob(0) }), false);
	assert.equal(off({ job: labelJob(1, { flow: "docs-fix" }) }), true);
	assert.equal(off({ job: cronJob() }), true);
	// A chained job runs a flow of its own, which no entry names: its trigger's word holds for it.
	assert.equal(off({ job: labelJob(1, { flow: "another", parentJobId: "gh-1", chainDepth: 1 }) }), true);
	assert.equal(off({ job: cronJob({ flow: "another", task: "x", parentJobId: "cron-1" }) }), true);
	assert.equal(off({ triggerIndex: 1 }), true);
	assert.equal(off({ triggerIndex: 0 }), false);
	// A roadmap's requests wait for no run, so they ask by their project, of the trigger that keeps it.
	const keeper = (value) => ({ on: { type: "cron", id: "roadmap", pattern: "0 6 * * *" }, run: { kind: "local", folder: "/srv/docs", flow: "roadmap", task: "Keep it", roadmap: { project: "api" }, ...flag(value) } });
	assert.equal(makeCheckCouncilOff({ triggersPath: file([label(false), keeper(undefined)]) })({ roadmap: "api" }), false);
	const kept = makeCheckCouncilOff({ triggersPath: file([label(undefined), keeper(false)]) });
	assert.deepEqual([kept({ roadmap: "api" }), kept({ roadmap: "web" })], [true, false]);
});

test("where nothing can be read the council is not called off, and an edit is seen at once", () => {
	const broken = [undefined, "", join(tempDir("council-switch-"), "none.json"), file("{"), file([label("false")]), file({})];
	for (const path of broken) assert.equal(makeCheckCouncilOff({ triggersPath: path })({ job: labelJob(0) }), false, String(path));
	const path = file([label(false)]);
	const off = makeCheckCouncilOff({ triggersPath: path });
	for (const job of [null, undefined, {}, { kind: "local", folder: "/srv" }, labelJob(7), labelJob(-1)]) assert.equal(off({ job }), false, JSON.stringify(job));
	assert.equal(off(), false);
	assert.equal(off({ job: labelJob(0) }), true);
	writeFileSync(path, JSON.stringify({ triggers: [label(true, { instructions: "Be brief." })] }));
	assert.equal(off({ job: labelJob(0) }), false);
});
