/**
 * What an automation is told and may propose (issues #1316, #1317, #1328), on two lines of its Edit tab (#1710): run.knowledge,
 * run.proposeNotes, run.proposeViews and run.healthRepair on its Edit tab, each by its own preview, and why one cannot be had where it cannot.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { EDIT_WORDS, knowsNotOffered } from "../src/console/panels/automation-edit.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { drawAutomation, KNOWS_RUN } from "./helpers/automation-page-goldens.mjs";
import { lineOf } from "./helpers/edit-lines.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const WHO = Object.freeze({ surface: "console", role: "operator" });
const partOf = (page) => `${lineOf(page, "knows") ?? ""}${lineOf(page, "propose") ?? ""}`;
const value = (page, name) => /data-setting-value>([^]*?)<\/(?:b|small)>/.exec(lineOf(page, name))[1].replace(/&#39;/g, "'");
const draw = async (over = {}) => partOf(await drawAutomation({ page: "trigger-edit", ...over, file: { grant: null, ...(over.file ?? {}) } }));
const formOf = (part, key) => part.match(new RegExp(`<form class="act wae-own" data-action="trigger-run-set"(?:(?!</form>).)*name="key" value="${key}".*?</form>`, "s"))?.[0] ?? null;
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
  assert.deepEqual([value(on, "knows"), value(on, "propose")], ["told", "notes, a view and repairs for web"]);
  assert.deepEqual([value(off, "knows"), value(off, "propose")], ["not told", "nothing"]);
});

test("a project it repairs for that is there no more is still shown as chosen, and said so", async () => {
  const part = await draw({ file: { run: { healthRepair: { project: "gone-shop" } } } });
  assert.match(part, /selected>gone-shop, which is no project any more<\/option>/);
});

test("one that cannot be had is not offered, in the loader's own cases", async () => {
  const label = { type: "label" };
  assert.deepEqual(KEYS.map((k) => knowsNotOffered(label, k)), [null, null, null, null]);
  assert.match(knowsNotOffered({ type: "cron" }, "healthRepair"), /only an issue's label/);
  assert.match(knowsNotOffered({ ...label, replicas: 3 }, "healthRepair"), /starts several/);
  for (const key of KEYS) assert.notEqual(knowsNotOffered({ type: "cron", command: "make" }, key), null, key);
  // The schedule of the story: three it can have, and no word of the fourth.
  const schedule = await draw({ index: 0 });
  assert.ok(formOf(schedule, "knowledge") !== null && formOf(schedule, "healthRepair") === null);
  assert.ok(!schedule.includes(EDIT_WORDS.repairs));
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
    assert.ok(!page.includes('value="proposeViews"') && !/<form|<input/.test(partOf(page)), JSON.stringify(over));
    // An agent token's read has no project of a repair, and the line says that something is missing rather than less.
    assert.equal(value(page, "propose"), over.role === "agent" ? "notes and a view, part not shown" : "notes, a view and repairs for web", "its line still says what the file holds");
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

test("each line says what its file holds and nothing it was not told", async () => {
  const page = await drawAutomation({ page: "trigger-edit", file: { grant: null, run: { knowledge: true, proposeNotes: true } } });
  assert.deepEqual([value(page, "knows"), value(page, "propose")], ["told", "notes"]);
  assert.ok(partOf(page).includes(EDIT_WORDS.told) && partOf(page).includes(EDIT_WORDS.notes));
});
