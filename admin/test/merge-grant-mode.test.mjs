import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createMergeGrantModeActions } from "../src/merge-grant-mode.mjs";
import { ACTIONS, PAGE_ASKABLE_ACTIONS } from "../src/console/actions.mjs";
import { evaluateAgentAction } from "../src/action-policy.mjs";
import { readMergeGrantFile } from "../src/merge-gate-view.mjs";
import { grantRecordDigest } from "@edgehero/pi-dispatch/merge-grant";
import { entriesAsWritten, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { normalizeTriggerForDisplay } from "../src/read-model.mjs";

// Issue #834: a person switches a merge grant between shadow and merging on its trigger's page; nothing else.
const GRANT = { mode: "shadow", paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
const CRON = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "Fix broken links.", mergeGrant: GRANT } };
const PLAIN = { on: { type: "cron", id: "other", pattern: "0 4 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "x" } };
const person = { surface: "console", role: "operator" };

// Issue #1315: where a class's record stands, by what the test says of it; `ended` the grants no longer counted as from before the bar.
const MET = { compared: 10, same: 9, met: true };
function standing(of = () => MET) {
	const ended = [];
	return { ended, asked: [], async barOf(digest, cls) { this.asked.push(cls); return of(cls, digest); }, async endBefore(digest) { ended.push(digest); } };
}
function setup(triggers = [CRON, PLAIN], { bars = standing(), version = 17, projects } = {}) {
	const triggersPath = join(tempDir("merge-grant-mode-"), "triggers.json");
	writeFileSync(triggersPath, `${JSON.stringify({ version, triggers }, null, 2)}\n`);
	const projectsFile = join(triggersPath, "..", "projects.json");
	if (projects !== undefined) writeFileSync(projectsFile, typeof projects === "string" ? projects : JSON.stringify({ version: 6, projects }));
	return { triggersPath, projectsFile, bars, actions: createMergeGrantModeActions({ paths: { triggersPath, projectsFile }, bars, now: () => 1 }) };
}
const fileOf = (path) => JSON.parse(readFileSync(path, "utf8"));
// The digest of the entry the page drew, as the page sends it.
const drawn = (path, index) => ({ index, pageDigest: triggerEntryDigest(fileOf(path).triggers[index]) });

test("turning shadow off previews what the worker will do, writes only the mode, and back to shadow undoes it", async () => {
	const { triggersPath, actions } = setup();
	const preview = await actions.preview("merge-grant-on", drawn(triggersPath, 0), person);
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
	assert.ok((await actions.apply("merge-grant-on", preview, person)).ok);
	const after = fileOf(triggersPath).triggers;
	assert.deepEqual(after[0].run.mergeGrant, { ...GRANT, mode: "merge" }, "the grant's other fields are untouched");
	assert.deepEqual(after[0].on, CRON.on);
	assert.deepEqual(after[1], PLAIN);
	const back = await actions.preview("merge-grant-shadow", { index: 0, pageDigest: preview.plan.inverseDigest }, person);
	assert.match(back.summary[0], /merges nothing/);
	assert.ok((await actions.apply("merge-grant-shadow", back, person)).ok);
	assert.equal(fileOf(triggersPath).triggers[0].run.mergeGrant.mode, "shadow");
	const handWritten = setup([CRON]);
	writeFileSync(handWritten.triggersPath, JSON.stringify({ version: 17, triggers: [CRON] }));
	const whole = await handWritten.actions.preview("merge-grant-on", drawn(handWritten.triggersPath, 0), person);
	assert.match(whole.summary.join("\n"), /not in the writer's layout, so this write also rewrites all of it/, "a hand-written file is said to be rewritten whole");
});

test("only a person signed in as an operator, only a trigger that holds a grant, and never a change already made", async () => {
	const { triggersPath, actions } = setup();
	const zero = drawn(triggersPath, 0);
	assert.equal((await actions.preview("merge-grant-on", zero, { surface: "tool", role: "operator" })).status, 403);
	assert.equal((await actions.preview("merge-grant-on", zero, { surface: "console", role: "viewer" })).status, 403);
	assert.equal((await actions.preview("merge-grant-on", drawn(triggersPath, 1), person)).status, 404, "a grant is never created here");
	assert.equal((await actions.preview("merge-grant-on", { ...zero, index: 7 }, person)).status, 404);
	assert.equal((await actions.preview("merge-grant-on", { ...zero, index: -1 }, person)).status, 400);
	assert.equal((await actions.preview("merge-grant-on", { index: 0 }, person)).status, 400, "no digest of the drawn entry: no switch");
	assert.equal((await actions.preview("merge-grant-on", { index: 0, pageDigest: drawn(triggersPath, 1).pageDigest }, person)).status, 409, "the page drew another entry at that position");
	assert.match((await actions.preview("merge-grant-shadow", zero, person)).unchanged, /already in shadow mode/);
	assert.equal((await actions.preview("merge-grant-sideways", zero, person)).status, 400);
});

test("a confirm writes against the bytes its preview read: a file changed between them is refused, and a confirm without that read is refused", async () => {
	const { triggersPath, actions } = setup();
	const preview = await actions.preview("merge-grant-on", drawn(triggersPath, 0), person);
	const doc = fileOf(triggersPath);
	writeFileSync(triggersPath, `${JSON.stringify({ ...doc, triggers: [{ ...doc.triggers[0], run: { ...doc.triggers[0].run, flow: "edited-by-hand" } }, doc.triggers[1]] }, null, 2)}\n`);
	const moved = await actions.apply("merge-grant-on", preview, person);
	assert.ok(!moved.ok, JSON.stringify(moved));
	assert.equal(fileOf(triggersPath).triggers[0].run.mergeGrant.mode, "shadow", "nothing was written over the person's edit");
	const fresh = setup();
	const asked = await fresh.actions.preview("merge-grant-on", drawn(fresh.triggersPath, 0), person);
	assert.match((await fresh.actions.apply("merge-grant-on", { payload: asked.payload }, person)).invalid, /no read of the triggers file/);
	assert.match((await fresh.actions.apply("merge-grant-on", asked, { surface: "tool", role: "operator" })).invalid, /only a person/);
	// Someone else switched it between the preview and this confirm: nothing written, and the confirm does not read as done.
	const other = await fresh.actions.preview("merge-grant-on", drawn(fresh.triggersPath, 0), person);
	assert.ok((await fresh.actions.apply("merge-grant-on", other, person)).ok);
	assert.match((await fresh.actions.apply("merge-grant-on", { ...asked, payload: { ...asked.payload, pageDigest: other.plan.inverseDigest } }, person)).invalid, /switched since this preview, and nothing was written/);
});

const SORTED = { ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, classes: { low: ["docs/notes/**"] } } } };

test("issue #1315: merging is switched on a class at a time, only once its record meets the bar, and is asked again at the Confirm", async () => {
	const below = { compared: 8, same: 7, met: false };
	let low = below;
	let normal = { compared: 0, same: 0, met: false };
	const { triggersPath, actions, bars } = setup([SORTED, PLAIN], { version: 25, bars: standing((cls) => (cls === "low" ? low : normal)) });
	const mode = () => fileOf(triggersPath).triggers[0].run.mergeGrant.mode;
	const ask = (name, cls) => actions.preview(name, { ...drawn(triggersPath, 0), ...(cls && { class: cls }) }, person);
	const early = await ask("merge-grant-on", "low");
	assert.deepEqual([early.status, early.refusal], [409, "the low changes of trigger row 1 cannot merge yet: 7 of the last 8 agreed: 2 more pull requests to the bar. Until then it stays in shadow; nothing was changed"]);
	low = MET;
	assert.match((await ask("merge-grant-on")).refusal, /the normal changes of trigger row 1 cannot merge yet: no pull request compared yet/, "the whole grant is every class of it");
	const on = await ask("merge-grant-on", "low");
	assert.match(on.summary[0], /^Turn shadow off for the low changes of trigger row 1: /);
	low = below;
	assert.match((await actions.apply("merge-grant-on", on, person)).invalid, /cannot merge yet/, "a record that fell since the preview");
	assert.equal(mode(), "shadow");
	low = { unread: true };
	assert.deepEqual([(await ask("merge-grant-on", "low")).status, (await actions.apply("merge-grant-on", on, person)).ok], [503, undefined], "a record nobody can read is not the bar met");
	assert.equal((await createMergeGrantModeActions({ paths: { triggersPath } }).preview("merge-grant-on", drawn(triggersPath, 0), person)).status, 503);
	low = MET;
	assert.ok((await actions.apply("merge-grant-on", on, person)).ok);
	assert.deepEqual(mode(), { low: "merge", normal: "shadow" });
	assert.match((await ask("merge-grant-on", "low")).unchanged, /the low changes of trigger row 1 are already in merge mode/);
	bars.asked.length = 0;
	const off = await ask("merge-grant-shadow", "low");
	assert.ok((await actions.apply("merge-grant-shadow", off, person)).ok);
	assert.deepEqual([mode(), bars.asked, bars.ended.length], ["shadow", [], 1], "putting back asks for no record, and ends what stood from before the bar");
	for (const cls of ["low", "normal"]) await actions.apply("merge-grant-on", await (async () => { low = MET; normal = MET; return ask("merge-grant-on", cls); })(), person);
	assert.equal(mode(), "merge", "one word where every class has the same");
	bars.ended.length = 0;
	await actions.apply("merge-grant-shadow", await ask("merge-grant-shadow", "normal"), person);
	assert.deepEqual([mode(), bars.ended.length], [{ low: "merge", normal: "shadow" }, 0], "a class that still merges keeps what stood from before the bar");
	for (const cls of ["person", "high"]) assert.match((await ask("merge-grant-on", cls)).refusal, /has no class/);
	const plain = setup();
	assert.match((await plain.actions.preview("merge-grant-on", { ...drawn(plain.triggersPath, 0), class: "low" }, person)).refusal, /has no class low to switch/);
});

// Issue #1315: an agent puts merging back in shadow by itself, and nothing else.
test("an agent puts a grant or one class back in shadow without a page, never turns shadow off, and a project can keep it for a person", async () => {
	const TOOL = { surface: "tool" }, AGENT = { surface: "console", role: "agent" };
	const merging = { ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, mode: "merge" } } };
	const read = { index: 0, grantDigest: normalizeTriggerForDisplay(merging).mergeGrant.digest };
	// The rows moved since it read them, or somebody edited the grant: another one is never switched.
	const two = { ...merging, name: "Another", on: { ...merging.on, id: "deps" } };
	for (const now of [[two, merging], [{ ...merging, run: { ...merging.run, mergeGrant: { ...merging.run.mergeGrant, maxFiles: 3 } } }]]) {
		const moved = setup(now);
		assert.equal((await moved.actions.preview("merge-grant-shadow", read, TOOL)).status, 409);
	}
	assert.equal(normalizeTriggerForDisplay({ ...merging, run: { ...merging.run, secrets: { K: "op://a/b/c" } } }).mergeGrant.digest, read.grantDigest, "it covers nothing an agent may not read");
	for (const who of [TOOL, AGENT]) {
		const { triggersPath, actions } = setup([merging, PLAIN]);
		assert.equal((await actions.preview("merge-grant-on", { index: 0 }, who)).status, 403, "never the other way");
		for (const digest of [{}, { grantDigest: "x" }]) assert.equal((await actions.preview("merge-grant-shadow", { index: 0, ...digest }, who)).status, 400, "it says which grant it read");
		const back = await actions.preview("merge-grant-shadow", read, who);
		assert.equal(back.refusal, undefined);
		assert.equal(evaluateAgentAction("merge-grant-shadow", { ...back.policyEvidence, plan: back.plan, payload: back.payload }).mode, "unattended");
		assert.ok((await actions.apply("merge-grant-shadow", back, who)).ok);
		assert.equal(fileOf(triggersPath).triggers[0].run.mergeGrant.mode, "shadow");
	}
	for (const who of [{ surface: "console", role: "viewer" }, { surface: "page" }, undefined]) assert.equal((await setup([merging]).actions.preview("merge-grant-shadow", { index: 0 }, who)).status, 403);
	assert.match((await setup([merging]).actions.preview("merge-grant-shadow", { index: 0 }, person)).refusal ?? "", /./, "a person's page still says which entry it drew");
	// A project that keeps it, one that does not, and a file nobody can read.
	const web = { id: "shop", members: ["github:acme/web"] };
	const kept = setup([merging], { projects: [{ ...web, optOut: ["merge-shadow"] }] });
	const refused = await kept.actions.preview("merge-grant-shadow", read, TOOL);
	assert.deepEqual([refused.status, /project shop keeps Back to shadow for a person/.test(refused.refusal)], [403, true]);
	assert.equal((await kept.actions.preview("merge-grant-shadow", drawn(kept.triggersPath, 0), person)).refusal, undefined, "a person still does it");
	assert.equal((await setup([merging], { projects: [web] }).actions.preview("merge-grant-shadow", read, TOOL)).refusal, undefined);
	assert.equal((await setup([merging], { projects: "{" }).actions.preview("merge-grant-shadow", read, TOOL)).status, 503);
	// The switch set between the preview and the write refuses the write.
	const late = setup([merging], { projects: [web] });
	const asked = await late.actions.preview("merge-grant-shadow", read, TOOL);
	writeFileSync(late.projectsFile, JSON.stringify({ version: 6, projects: [{ ...web, optOut: ["merge-shadow"] }] }));
	assert.notEqual((await late.actions.apply("merge-grant-shadow", asked, TOOL)).ok, true);
	assert.equal(fileOf(late.triggersPath).triggers[0].run.mergeGrant.mode, "merge");
});

test("the policy takes an agent's Back to shadow for what it is: any other difference in the file is a person's", () => {
	const doc = (grant, more = {}) => ({ version: 25, triggers: [{ ...CRON, run: { ...CRON.run, mergeGrant: { ...GRANT, ...grant }, ...more } }, PLAIN] });
	const mode = (before, after, index = 0) => evaluateAgentAction("merge-grant-shadow", { before, after, plan: { index }, payload: { index } }).mode;
	const was = doc({ mode: "merge" });
	assert.equal(mode(was, doc({ mode: "shadow" })), "unattended");
	assert.equal(mode(doc({ mode: { low: "merge", normal: "merge" } }), doc({ mode: { low: "merge", normal: "shadow" } })), "unattended");
	for (const [why, before, after, index] of [
		["merging turned on", doc({ mode: "shadow" }), was],
		["one class off and another on", doc({ mode: { low: "merge", normal: "shadow" } }), doc({ mode: { low: "shadow", normal: "merge" } })],
		["another field of the grant", was, doc({ mode: "shadow", maxLines: 9000 })],
		["another field of the run", was, doc({ mode: "shadow" }, { maxTurns: 5 })],
		["another entry", was, { ...doc({ mode: "shadow" }), triggers: [doc({ mode: "shadow" }).triggers[0], CRON] }],
		["the floor", was, { ...doc({ mode: "shadow" }), mergeFloor: ["x"] }],
		["the wrong row", was, doc({ mode: "shadow" }), 1],
		["nothing to judge by", undefined, undefined],
	]) assert.equal(mode(before, after, index), "person", why);
});

test("the record is read under the digest the worker writes it under, whatever the file leaves out", async () => {
	const asked = [];
	const bars = { ended: [], async barOf(digest) { asked.push(digest); return MET; }, async endBefore(digest) { this.ended.push(digest); } };
	for (const entry of [CRON, { ...CRON, name: "Docs", off: true }, { on: { type: "label", any: ["pi:docs"] }, run: { kind: "github", flow: "docs", mergeGrant: { ...GRANT, from: ["label"] } } }]) {
		const { triggersPath, actions } = setup([entry], { bars, version: 25 });
		const written = grantRecordDigest(entriesAsWritten(parseTriggersDocument(readFileSync(triggersPath, "utf8"), triggersPath).triggers)[0]);
		assert.notEqual(written, grantRecordDigest(entry), "the loader fills in what the file leaves out");
		assert.equal((await actions.preview("merge-grant-on", drawn(triggersPath, 0), person)).refusal, undefined);
		assert.equal(asked.pop(), written);
		assert.equal(readMergeGrantFile({ triggersPath, index: 0 }).digest, written, "and the Merging tab reads the same one");
	}
	const broken = setup([CRON, { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: {} }], { bars });
	assert.match((await broken.actions.preview("merge-grant-on", drawn(broken.triggersPath, 0), person)).refusal, /could not be read/, "a file the worker refuses has no record to read");
});

test("turning shadow off is a person's in the console's one table and the only destructive one; back to shadow an agent may do (#1315)", () => {
	const on = ACTIONS.find((a) => a.name === "merge-grant-on");
	const shadow = ACTIONS.find((a) => a.name === "merge-grant-shadow");
	assert.deepEqual([on.agent.mode, shadow.agent.mode, [...shadow.agent.tools]], ["person", "unattended", ["dispatch_merge_shadow"]]);
	assert.deepEqual([on.danger, shadow.danger], [true, false]);
	assert.deepEqual([...on.fields], ["index", "pageDigest", "class"]);
	assert.deepEqual([...shadow.fields], ["index", "pageDigest", "grantDigest", "class"]);
	assert.equal(PAGE_ASKABLE_ACTIONS.some((name) => name.startsWith("merge-grant-")), false, "a page a job wrote can ask for neither");
	assert.equal(PAGE_ASKABLE_ACTIONS.includes("merge-gate-resume"), false, "nor for resuming merging (issue #1228)");
	assert.equal(PAGE_ASKABLE_ACTIONS.includes("merge-gate-stop"), true, "stopping only prevents harm");
	assert.deepEqual([...on.needs], ["mergeGrantMode"]);
});

test("the console builds the planner itself and hands it to the actions; a tool's context builds it for Back to shadow alone", () => {
	const cli = readFileSync(new URL("../src/console/cli.mjs", import.meta.url), "utf8");
	assert.match(cli, /const mergeGrantMode = m\.mergeGrantModePlans\?\.createMergeGrantModeActions\(\{ paths: side\.paths, bars: fleet\.mergeGate, fs, now \}\);/);
	assert.match(cli, /\n {4}triggerEnvironment,\n {4}mergeGrantMode,\n/);
	const tools = readFileSync(new URL("../src/tool-actions.mjs", import.meta.url), "utf8");
	assert.match(tools, /const mergeGrantMode = action\.needs\?\.includes\("mergeGrantMode"\) \? createMergeGrantModeActions\(\{ paths, bars: mergeGate, fs: files, now \}\) : null;/);
	assert.deepEqual(ACTIONS.filter((a) => a.needs?.includes("mergeGrantMode") && a.agent.tools.length > 0).map((a) => a.name), ["merge-grant-shadow"]);
});
