import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { nextHealthState } from "../src/health-state.mjs";
import { judgeOnlyWhenOff } from "../src/only-when-off.mjs";
import { TRIGGERS_FILE_VERSION, parseTriggersDocument } from "../src/triggers.mjs";
import { makeCheckOnlyWhenOff, triggersFileText } from "../src/triggers-file.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1626: a schedule that only runs while one of the file's health targets is off, judged at its pickup.
const NOW = Date.parse("2026-12-26T07:00:00.000Z");
const GREEN = { id: "main-green", measure: "ci-red-hours", repo: "github:acme/web", max: 24 };
const HEALTH = { "web-health": { project: "web", health: { intervalMinutes: 60, targets: [GREEN] } } };
const COND = { source: "web-health", target: "main-green" };
const onRepo = (over = {}, on = {}) => ({ on: { type: "cron", id: "triage", pattern: "0 7 * * *", ...on }, run: { kind: "github", repository: "acme/web", flow: "ci-triage", task: "Sort.", onlyWhenOff: COND, ...over } });
const inFolder = (over = {}) => ({ on: { type: "cron", id: "tidy", pattern: "0 7 * * *" }, run: { kind: "local", folder: "/srv/web", flow: "tidy", task: "Tidy.", onlyWhenOff: COND, ...over } });
const doc = (triggers, extra = {}) => ({ version: TRIGGERS_FILE_VERSION, triggers, watchSources: HEALTH, ...extra });
const load = (d) => parseTriggersDocument(JSON.stringify(d), "triggers.json");
const refusal = (d) => { try { load(d); return null; } catch (error) { return error.message; } };
const measured = (answer, at = NOW - 60_000) => new Map([["main-green", nextHealthState(null, GREEN, answer, { now: at, intervalMinutes: 60 })]]);
const MET = { red: false };
const OFF = { red: true, since: NOW - 30 * 3_600_000 };
const file = (d) => { const path = join(tempDir("only-when-off-"), "triggers.json"); writeFileSync(path, typeof d === "string" ? d : JSON.stringify(d)); return path; };
const RUN = { kind: "github", repo: "acme/web", cron: true, flow: "ci-triage", trigger: { id: "triage", deliveryId: "d" } };
const FIRED = { queueJobId: `repeat:triage:${NOW}` };

test("a schedule keeps its condition, on a repository and in a folder", () => {
	assert.deepEqual(load(doc([onRepo(), inFolder()])).triggers.map((t) => t.run.onlyWhenOff), [COND, COND]);
	assert.equal(Object.hasOwn(load(doc([onRepo({ onlyWhenOff: undefined })])).triggers[0].run, "onlyWhenOff"), false, "one without it reads as it did");
});

test("a condition that could not hold anything back is refused", () => {
	const at = (cond, extra) => refusal(doc([onRepo({ onlyWhenOff: cond })], extra));
	for (const shape of [null, true, "main-green", [], {}, { source: "web-health" }, { target: "main-green" }, { ...COND, when: "met" }, { source: 1, target: "main-green" }]) assert.match(at(shape), /run\.onlyWhenOff must be \{ "source"/, JSON.stringify(shape));
	assert.match(at({ ...COND, source: "other" }), /"other", which is not a health source/);
	assert.match(at({ ...COND, source: "constructor" }), /not a health source/);
	assert.match(at(COND, { watchSources: undefined }), /not a health source/);
	assert.match(at(COND, { watchSources: { "web-health": { verify: "hmac-sha256", secretEnv: "WEB_SECRET" } } }), /not a health source/);
	assert.match(at({ ...COND, target: "security" }), /"security", which the source web-health does not have/);
	assert.match(refusal(doc([{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", onlyWhenOff: COND } }])), /only available on a cron trigger/);
	assert.match(refusal(doc([{ on: { type: "after_merge", id: "main", paths: ["**"] }, run: { kind: "github", repository: "acme/web", flow: "test", task: "Test.", onlyWhenOff: COND } }])), /only available on a cron trigger/);
	for (const slip of ["onlyIfOff", "only_when_off", "whenOff", "onlyWhen"]) assert.match(refusal(doc([onRepo({ onlyWhenOff: undefined, [slip]: COND })])), /did you mean run\.onlyWhenOff/, slip);
});

test("a file with a condition says the version that knows it, and one without keeps its own", () => {
	assert.match(refusal(doc([onRepo()], { version: 25 })), /run\.onlyWhenOff needs triggers file version 26/);
	assert.equal(JSON.parse(triggersFileText([onRepo()], { watchSources: HEALTH })).version, 26);
	assert.equal(JSON.parse(triggersFileText([JSON.parse(JSON.stringify(onRepo({ onlyWhenOff: undefined })))], { watchSources: HEALTH })).version, 24);
});

test("only a met target stops a run: off and not known both run it", () => {
	const judge = (states, watchSources = HEALTH, now = NOW) => judgeOnlyWhenOff(COND, { watchSources, states, now });
	assert.deepEqual(judge(measured(MET)), { met: true });
	assert.deepEqual(judge(measured({ red: true, since: NOW - 3_600_000 })), { met: true }, "red for an hour is within its limit");
	assert.deepEqual(judge(measured(OFF)), { met: false, state: "off", reason: null });
	assert.deepEqual(judge(measured({ unknown: "forge-unreadable" })), { met: false, state: "unknown", reason: "forge-unreadable" });
	assert.deepEqual(judge(new Map()), { met: false, state: "unknown", reason: "not-measured" }, "never measured");
	assert.deepEqual(judge(measured(MET, NOW - 91 * 60_000)), { met: false, state: "unknown", reason: "not-measured" }, "its last look is older than one missed");
	assert.deepEqual(judge(null), { met: false, state: "unknown", reason: "store-unreadable" });
	const tighter = { "web-health": { project: "web", health: { intervalMinutes: 60, targets: [{ ...GREEN, max: 0 }] } } };
	assert.equal(judge(measured(MET), tighter).met, false, "an answer to another limit is no answer to this one");
	assert.equal(judge(measured(MET), {}).met, false);
});

test("the pickup judges a schedule's own run, by the file and the target as they are then", async () => {
	const check = (path, states = measured(MET), over = {}) => makeCheckOnlyWhenOff({ triggersPath: path, readStates: async () => states, now: () => NOW, ...over });
	const path = file(doc([onRepo(), inFolder()]));
	assert.deepEqual(await check(path)(RUN, FIRED), { refused: true, ...COND });
	assert.deepEqual(await check(path)({ kind: "local", folder: "/srv/web", flow: "tidy", task: "Tidy.", trigger: { id: "tidy" } }, { queueJobId: `repeat:tidy:${NOW}` }), { refused: true, ...COND });
	assert.deepEqual(await check(path, measured(OFF))(RUN, FIRED), { ok: true, target: "main-green", state: "off" });
	assert.deepEqual(await check(path, new Map())(RUN, FIRED), { ok: true, target: "main-green", state: "unknown" });
	assert.deepEqual(await check(path)(RUN, { queueJobId: `manual:triage:${NOW}` }), { ok: true }, "a person asked for this one");
	assert.deepEqual(await check(path)(RUN, {}), { ok: true });
	assert.deepEqual(await check(path)({ ...RUN, trigger: { id: "other" } }, { queueJobId: `repeat:other:${NOW}` }), { ok: true }, "a schedule the file does not have");
	assert.deepEqual(await check(file(doc([onRepo({ onlyWhenOff: undefined })])))(RUN, FIRED), { ok: true }, "taken out since");
});

test("what the pickup cannot read never hides a problem, and a newer file holds the job", async () => {
	const logs = [];
	const down = makeCheckOnlyWhenOff({ triggersPath: file(doc([onRepo()])), readStates: async () => { throw Object.assign(new Error("secret host"), { code: "ECONNREFUSED" }); }, now: () => NOW, log: (event, fields) => logs.push([event, fields]) });
	assert.deepEqual(await down(RUN, FIRED), { ok: true, target: "main-green", state: "unknown" });
	assert.deepEqual(logs, [["only_when_off_unread", { schedule: "triage", code: "ECONNREFUSED" }]]);
	const met = { readStates: async () => measured(MET), now: () => NOW };
	assert.deepEqual(await makeCheckOnlyWhenOff({ triggersPath: file("{"), ...met })(RUN, FIRED), { ok: true });
	assert.deepEqual(await makeCheckOnlyWhenOff({ triggersPath: "/no/such/triggers.json", ...met })(RUN, FIRED), { ok: true });
	assert.deepEqual(await makeCheckOnlyWhenOff({ triggersPath: file(doc([onRepo()], { version: TRIGGERS_FILE_VERSION + 1 })), ...met })(RUN, FIRED), { newer: true });
});
