import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createMergeGrantModeActions } from "../src/merge-grant-mode.mjs";
import { ACTIONS, PAGE_ASKABLE_ACTIONS } from "../src/console/actions.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";

// Issue #834: a person switches a merge grant between shadow and merging on its trigger's page; nothing else.
const GRANT = { mode: "shadow", paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
const CRON = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "Fix broken links.", mergeGrant: GRANT } };
const PLAIN = { on: { type: "cron", id: "other", pattern: "0 4 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "x" } };
const person = { surface: "console", role: "operator" };

function setup(triggers = [CRON, PLAIN]) {
	const triggersPath = join(tempDir("merge-grant-mode-"), "triggers.json");
	writeFileSync(triggersPath, `${JSON.stringify({ version: 17, triggers }, null, 2)}\n`);
	return { triggersPath, actions: createMergeGrantModeActions({ paths: { triggersPath }, now: () => 1 }) };
}
const fileOf = (path) => JSON.parse(readFileSync(path, "utf8"));
// The digest of the entry the page drew, as the page sends it.
const drawn = (path, index) => ({ index, pageDigest: triggerEntryDigest(fileOf(path).triggers[index]) });

test("turning shadow off previews what the worker will do, writes only the mode, and back to shadow undoes it", () => {
	const { triggersPath, actions } = setup();
	const preview = actions.preview("merge-grant-on", drawn(triggersPath, 0), person);
	assert.deepEqual(preview.payload, { index: 0, mode: "merge", pageDigest: drawn(triggersPath, 0).pageDigest });
	assert.equal(preview.plan.row, "trigger row 1", "named as the page names it");
	assert.match(preview.summary[0], /approves that commit and merges it with the merge identity/);
	assert.match(preview.summary.join("\n"), /pi-dispatch doctor on each worker says whether it has one/, "it never guesses at the workers' identity from the console's env");
	assert.match(preview.summary.join("\n"), /a fleet whose hosts keep their own copies needs the switch on each/);
	assert.match(preview.summary.join("\n"), /Audited as merge-grant-on/);
	assert.doesNotMatch(preview.summary.join("\n"), /not in the writer's layout/, "a file in the writer's layout is not said to be rewritten");
	assert.match(preview.beforeDigest, /^[0-9a-f]{64}$/);
	assert.notEqual(preview.beforeDigest, preview.afterDigest);
	assert.match(preview.afterText, /"mode": "merge"/);
	assert.deepEqual(fileOf(triggersPath).triggers[0].run.mergeGrant.mode, "shadow", "a preview writes nothing");
	assert.ok(actions.apply("merge-grant-on", preview, person).ok);
	const after = fileOf(triggersPath).triggers;
	assert.deepEqual(after[0].run.mergeGrant, { ...GRANT, mode: "merge" }, "the grant's other fields are untouched");
	assert.deepEqual(after[0].on, CRON.on);
	assert.deepEqual(after[1], PLAIN);
	const back = actions.preview("merge-grant-shadow", { index: 0, pageDigest: preview.plan.inverseDigest }, person);
	assert.match(back.summary[0], /merges nothing/);
	assert.ok(actions.apply("merge-grant-shadow", back, person).ok);
	assert.equal(fileOf(triggersPath).triggers[0].run.mergeGrant.mode, "shadow");
	const handWritten = setup([CRON]);
	writeFileSync(handWritten.triggersPath, JSON.stringify({ version: 17, triggers: [CRON] }));
	const whole = handWritten.actions.preview("merge-grant-on", drawn(handWritten.triggersPath, 0), person);
	assert.match(whole.summary.join("\n"), /not in the writer's layout, so this write also rewrites all of it/, "a hand-written file is said to be rewritten whole");
});

test("only a person signed in as an operator, only a trigger that holds a grant, and never a change already made", () => {
	const { triggersPath, actions } = setup();
	const zero = drawn(triggersPath, 0);
	assert.equal(actions.preview("merge-grant-on", zero, { surface: "tool", role: "operator" }).status, 403);
	assert.equal(actions.preview("merge-grant-on", zero, { surface: "console", role: "viewer" }).status, 403);
	assert.equal(actions.preview("merge-grant-on", drawn(triggersPath, 1), person).status, 404, "a grant is never created here");
	assert.equal(actions.preview("merge-grant-on", { ...zero, index: 7 }, person).status, 404);
	assert.equal(actions.preview("merge-grant-on", { ...zero, index: -1 }, person).status, 400);
	assert.equal(actions.preview("merge-grant-on", { index: 0 }, person).status, 400, "no digest of the drawn entry: no switch");
	assert.equal(actions.preview("merge-grant-on", { index: 0, pageDigest: drawn(triggersPath, 1).pageDigest }, person).status, 409, "the page drew another entry at that position");
	assert.match(actions.preview("merge-grant-shadow", zero, person).unchanged, /already in shadow mode/);
	assert.equal(actions.preview("merge-grant-sideways", zero, person).status, 400);
});

test("a confirm writes against the bytes its preview read: a file changed between them is refused, and a confirm without that read is refused", () => {
	const { triggersPath, actions } = setup();
	const preview = actions.preview("merge-grant-on", drawn(triggersPath, 0), person);
	const doc = fileOf(triggersPath);
	writeFileSync(triggersPath, `${JSON.stringify({ ...doc, triggers: [{ ...doc.triggers[0], run: { ...doc.triggers[0].run, flow: "edited-by-hand" } }, doc.triggers[1]] }, null, 2)}\n`);
	const moved = actions.apply("merge-grant-on", preview, person);
	assert.ok(!moved.ok, JSON.stringify(moved));
	assert.equal(fileOf(triggersPath).triggers[0].run.mergeGrant.mode, "shadow", "nothing was written over the person's edit");
	const fresh = setup();
	const asked = fresh.actions.preview("merge-grant-on", drawn(fresh.triggersPath, 0), person);
	assert.match(fresh.actions.apply("merge-grant-on", { payload: asked.payload }, person).invalid, /no read of the triggers file/);
	assert.match(fresh.actions.apply("merge-grant-on", asked, { surface: "tool", role: "operator" }).invalid, /only a person/);
	// Someone else switched it between the preview and this confirm: nothing written, and the confirm does not read as done.
	const other = fresh.actions.preview("merge-grant-on", drawn(fresh.triggersPath, 0), person);
	assert.ok(fresh.actions.apply("merge-grant-on", other, person).ok);
	assert.match(fresh.actions.apply("merge-grant-on", { ...asked, payload: { ...asked.payload, pageDigest: other.plan.inverseDigest } }, person).invalid, /switched since this preview, and nothing was written/);
});

test("both actions are a person's in the console's one table, take the row alone, and only turning shadow off is destructive", () => {
	const on = ACTIONS.find((a) => a.name === "merge-grant-on");
	const shadow = ACTIONS.find((a) => a.name === "merge-grant-shadow");
	assert.deepEqual([on.agent.mode, shadow.agent.mode], ["person", "person"]);
	assert.deepEqual([on.danger, shadow.danger], [true, false]);
	assert.deepEqual([...on.fields], ["index", "pageDigest"]);
	assert.deepEqual([...shadow.fields], ["index", "pageDigest"]);
	assert.equal(PAGE_ASKABLE_ACTIONS.some((name) => name.startsWith("merge-grant-")), false, "a page a job wrote can ask for neither");
	assert.equal(PAGE_ASKABLE_ACTIONS.includes("merge-gate-resume"), false, "nor for resuming merging (issue #1228)");
	assert.equal(PAGE_ASKABLE_ACTIONS.includes("merge-gate-stop"), true, "stopping only prevents harm");
	assert.deepEqual([...on.needs], ["mergeGrantMode"], "a tool's context never carries it");
});

test("the console builds the planner itself and hands it to the actions; a tool's context never does", () => {
	const cli = readFileSync(new URL("../src/console/cli.mjs", import.meta.url), "utf8");
	assert.match(cli, /const mergeGrantMode = m\.mergeGrantModePlans\?\.createMergeGrantModeActions\(\{ paths: side\.paths, fs, now \}\);/);
	assert.match(cli, /\n {4}triggerEnvironment,\n {4}mergeGrantMode,\n/);
	const tools = readFileSync(new URL("../src/tool-actions.mjs", import.meta.url), "utf8");
	assert.doesNotMatch(tools, /merge-grant-mode|mergeGrantMode/, "no tool's import graph reaches it");
});
