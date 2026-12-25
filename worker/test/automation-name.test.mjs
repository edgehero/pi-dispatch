import assert from "node:assert/strict";
import { test } from "node:test";
import { AUTOMATION_NAME_MAX, automationLabel, automationName, automationNameProblem } from "../src/automation-name.mjs";
import { asWritten, parseTriggers, triggersFileVersionFor } from "../src/triggers.mjs";

// Issue #1359: what a person calls an automation, held by the loader and said by one function everywhere.

const LABEL = { on: { type: "label", any: ["pi:triage"] }, run: { kind: "github", flow: "triage" } };
const CRON = { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/docs", flow: "docs", task: "t" } };
const SPENT = { on: { type: "issue", action: ["closed"], number: 40, once: true, disarmed: { at: "2026-12-01T00:00:00.000Z" } }, run: { kind: "github", flow: "deploy" } };
const load = (entry) => parseTriggers(JSON.stringify({ version: triggersFileVersionFor({ triggers: [entry] }), triggers: [entry] }), "/t.json")[0];

test("the loader keeps a name on the entry, trimmed, whether it is on, off or spent, and no entry without one gains a key", () => {
	for (const entry of [LABEL, CRON, SPENT, { ...LABEL, off: true }]) {
		assert.equal(load({ name: "  Nightly triage ", ...entry }).name, "Nightly triage");
		assert.ok(!Object.hasOwn(load(entry), "name"));
	}
	assert.equal(asWritten(load({ name: "Nightly triage", ...LABEL, off: true })).name, "Nightly triage", "and on the entry as written");
	assert.doesNotThrow(() => parseTriggers(JSON.stringify({ triggers: [{ name: "Same", ...LABEL }, { name: "Same", ...CRON }] }), "/t.json"), "two may share one");
});

test("a name is one line of 1 to 60 characters a reader counts, with nothing in it nobody sees, and a bad one refuses the file and is never repeated", () => {
	for (const good of ["x", "é".repeat(AUTOMATION_NAME_MAX), "\u{1F680}".repeat(AUTOMATION_NAME_MAX), "Nightly triage: acme/web (docs)", " padded "]) assert.equal(automationNameProblem(good), null, good);
	for (const [bad, why] of [
		["", /must be text of 1 to 60 characters \(leave it out to have none\)/],
		["   ", /leave it out to have none/],
		["x".repeat(61), /and this one has 61/],
		[7, /must be text/],
		[null, /must be text/],
		[["a"], /must be text/],
		["secret-canary\ntwo", /must be on one line/],
		["secret-canary two", /must be on one line/],
		["secret-canary​", /holds /],
		["secret-canary‮", /holds /],
		["secret-canary\u0007", /holds /],
		["secret-canary\ufffe", /holds a character nobody sees \(U\+FFFE\)/],
	]) {
		assert.match(automationNameProblem(bad), why);
		assert.throws(() => load({ name: bad, ...LABEL }), (e) => {
			assert.match(e.message, /^trigger row 1 \(index 0\): name /);
			assert.ok(!e.message.includes("secret-canary"), e.message);
			return true;
		});
	}
});

test("one function names an automation: its name, else its skill and its row, else its row, counted from 1", () => {
	assert.equal(automationName({ name: "Nightly triage", ...LABEL }, 2), "Nightly triage");
	assert.equal(automationName(LABEL, 2), "triage (Trigger 3)", "an entry of the file");
	assert.equal(automationName({ flow: "triage", type: "label" }, 2), "triage (Trigger 3)", "a display row");
	assert.equal(automationName({ run: { command: "tidy" } }, 0), "Trigger 1");
	assert.equal(automationName(undefined, 0), "Trigger 1");
	assert.equal(automationName({ name: "x​", ...LABEL }, 0), "triage (Trigger 1)", "what the loader would refuse is no name");
	assert.equal(automationName(LABEL, 0, () => "this one"), "this one", "a surface's own words for one with no name");
	assert.deepEqual([automationLabel({ name: "Docs", ...CRON }, 3), automationLabel(CRON, 3), automationLabel(LABEL, 3)], ['"Docs" (trigger #4)', 'cron "nightly"', "label trigger #4"]);
});
