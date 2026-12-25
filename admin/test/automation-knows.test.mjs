/**
 * An automation's What it knows and proposes (issues #1316, #1317, #1328, the WorkAutomationEdit card's `p-wae-knows`): run.knowledge,
 * run.proposeNotes, run.proposeViews and run.healthRepair on its Edit tab, each by its own preview, and why one cannot be had where it cannot.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { EDIT_WORDS, knowsLine, knowsNotOffered } from "../src/console/panels/automation-edit.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { drawAutomation, KNOWS_RUN } from "./helpers/automation-page-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const WHO = Object.freeze({ surface: "console", role: "operator" });
const partOf = (page) => { const at = page.indexOf('id="p-wae-knows"'); return at < 0 ? null : page.slice(at, page.indexOf('data-entry-part="', at)); };
const draw = async (over = {}) => partOf(await drawAutomation({ page: "trigger-edit", ...over, file: { grant: null, ...(over.file ?? {}) } }));
const formOf = (part, key) => part.match(new RegExp(`<form class="act" data-action="trigger-run-set"(?:(?!</form>).)*name="key" value="${key}".*?</form>`, "s"))?.[0] ?? null;
const KEYS = ["knowledge", "proposeNotes", "proposeViews", "healthRepair"];

test("each of the four has its own form and preview, drawn as the file holds it", async () => {
  const [off, on] = [await draw(), await draw({ file: { run: KNOWS_RUN } })];
  for (const key of KEYS) {
    assert.ok(formOf(off, key) !== null && formOf(on, key) !== null, key);
    assert.match(formOf(on, key), /name="pageDigest" value="[0-9a-f]{64}"/, key);
    if (key !== "healthRepair") { assert.ok(!/ checked/.test(formOf(off, key)), key); assert.match(formOf(on, key), / checked/, key); }
  }
  assert.match(formOf(on, "healthRepair"), /<option value="\{&quot;project&quot;:&quot;web&quot;\}" selected>web<\/option>/);
  assert.match(formOf(off, "healthRepair"), /<option value="">no project<\/option>/);
  assert.match(on, /told what its project knows; may propose notes and a view; repairs web&#39;s health targets/);
  assert.match(off, /told nothing of its project&#39;s answers; proposes nothing; repairs no health target/);
});

test("a project it repairs for that is there no more is still shown as chosen, and said so", async () => {
  const part = await draw({ file: { run: { healthRepair: { project: "gone-shop" } } } });
  assert.match(part, /selected>gone-shop, which is no project any more<\/option>/);
});

test("where one cannot be had its place says why, in the loader's own cases", async () => {
  const label = { type: "label" };
  assert.deepEqual(KEYS.map((k) => knowsNotOffered(label, k)), [null, null, null, null]);
  assert.match(knowsNotOffered({ type: "cron" }, "healthRepair"), /only an issue's label/);
  assert.match(knowsNotOffered({ ...label, replicas: 3 }, "healthRepair"), /starts several/);
  for (const key of KEYS) assert.notEqual(knowsNotOffered({ type: "cron", command: "make" }, key), null, key);
  // The schedule of the story: three it can have, and the fourth says why it has no form.
  const schedule = await draw({ index: 0 });
  assert.ok(formOf(schedule, "knowledge") !== null && formOf(schedule, "healthRepair") === null);
  assert.match(schedule, /Not here: only an issue&#39;s label starts a repair\./);
  // One a hand-written file holds all the same, which the worker refuses, keeps its form: switching it off is what mends the file.
  const held = await draw({ file: { run: { replicas: 3, healthRepair: { project: "web" } } } });
  assert.match(held, /<option value="[^"]*" selected>web<\/option>/);
  assert.match(await draw({ file: { run: { command: "make", flow: undefined, knowledge: true } } }), /name="key" value="knowledge".*? checked/s);
  // The loader refuses what the page does not offer.
  const refused = (entry) => assert.throws(() => parseTriggersDocument(JSON.stringify({ version: 24, triggers: [entry] }), "t.json"));
  refused({ on: { type: "cron", id: "n", pattern: "0 4 * * *" }, run: { kind: "local", folder: "/srv/web", flow: "tidy", healthRepair: { project: "web" } } });
  refused({ on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", replicas: 3, healthRepair: { project: "web" } } });
  refused({ on: { type: "cron", id: "n", pattern: "0 4 * * *" }, run: { kind: "local", folder: "/srv/web", command: "make", knowledge: true } });
});

test("an operator alone changes them: no form for a viewer, an agent or a read-only console", async () => {
  const run = KNOWS_RUN;
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) {
    const page = await drawAutomation({ page: "trigger-edit", ...over, file: { grant: null, run } });
    assert.ok(!page.includes('value="proposeViews"') && partOf(page) === null, JSON.stringify(over));
    assert.ok(page.includes("run.proposeViews"), "Every field still says what the file holds");
  }
});

test("what each form sends writes that one key, says what it lets a job do, and the worker loads the file", () => {
  const entry = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix" } };
  const triggersPath = join(tempDir("pd-knows-"), "triggers.json");
  writeFileSync(triggersPath, `${JSON.stringify({ version: 1, triggers: [entry] })}\n`);
  const forms = createFileFormActions({ paths: { triggersPath } });
  const read = () => JSON.parse(readFileSync(triggersPath, "utf8"));
  const press = (key, value) => {
    // An unticked box and the empty choice send no value at all, as the page's script reads a form.
    const out = forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(read().triggers[0]), key, ...(value === undefined ? {} : { value }) }, WHO);
    assert.equal(out.refusal ?? out.unchanged, undefined, JSON.stringify(out));
    const done = forms.apply("trigger-run-set", out, WHO);
    assert.equal(done.ok, true, JSON.stringify(done));
    return out.summary.join(" | ");
  };
  assert.match(press("knowledge", true), /Reads: its jobs get what the project knows/);
  assert.match(press("proposeNotes", true), /up to 3 notes for the project\. Only a person adopts one/);
  // A view shows nothing until a person adopts it, so this one lets a job do no more than before (project-view-trigger-form.test.mjs).
  assert.doesNotMatch(press("proposeViews", true), /This widens/);
  press("healthRepair", { project: "web" });
  assert.deepEqual(read().triggers[0].run, { ...entry.run, ...KNOWS_RUN });
  const loaded = parseTriggersDocument(readFileSync(triggersPath, "utf8"), triggersPath);
  assert.equal(loaded.triggers[0].run.healthRepair.project, "web");
  for (const key of KEYS) assert.ok(!/This widens/.test(press(key, undefined)), `${key} off widens nothing`);
  assert.deepEqual(read().triggers[0].run, entry.run);
});

test("the line of the part says each of the four and nothing it was not told", () => {
  assert.equal(knowsLine({ knowledge: true, proposeNotes: true }), "told what its project knows; may propose notes; repairs no health target");
  assert.ok(EDIT_WORDS.toldSub.includes("run.knowledge"));
});
