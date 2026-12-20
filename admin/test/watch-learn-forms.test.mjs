import { test } from "node:test";
import assert from "node:assert/strict";
import { DISPATCHER_FORM_FIELDS, FORM_DRAFT_KEYS, WATCH_FORM_FIELDS, dispatcherFormValues, dispatcherFromForm, formDraftRefusal, watchFormValues, watchFromForm } from "../src/watch-learn-forms.mjs";
import { draftOf } from "../src/console/panels/automation-edit.mjs";
import { fillHrefOf } from "../src/console/chat-parts.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { fileFormValueDigest } from "../src/file-form-fields.mjs";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { DISPATCHERS, WATCH_DRAFT, WATCH_FILE, WATCH_ROW, WATCH_RULES, WATCH_SOURCES, drawAutomation, drawNew } from "./helpers/automation-page-goldens.mjs";

// Issue #1359 row 6: a watch and a learning automation as the WorkAutomationEdit card's forms (`p-wae-watch`, `p-wae-learn`).

const DOC = Object.freeze({ watchSources: WATCH_SOURCES, triggers: WATCH_RULES, dispatchers: DISPATCHERS });
const [SHOP, DEPLOYS] = WATCH_RULES;
const panelOf = (page, id) => {
  const at = page.indexOf(`<section id="${id}"`);
  return at < 0 ? "" : page.slice(at, page.indexOf("</form>", at) + 1 || undefined);
};

test("the forms' boxes, by name: the fields each form sends, held here as the planner and the browser read them", () => {
  assert.deepEqual([...WATCH_FORM_FIELDS], ["sourceId", "secretEnv", "maxBodyBytes", "sourcePerDay", "pull", "path", "contains", "unit", "url", "query", "readKey", "every", "says", "ruleId", "match", "fingerprint", "minCount", "window", "cooldown", "perDay", "mode", "forge", "repo", "closeAfter", "flow", "folder", "task", "maxCostUsd", "sourceDigest", "ruleDigest"]);
  const answers = [1, 2, 3, 4].flatMap((n) => [`opt${n}`, `at${n}`, `means${n}`, `would${n}`]);
  assert.deepEqual([...DISPATCHER_FORM_FIELDS], ["id", "purpose", "dmode", "reads", "model", "decisionCap", ...answers, "decisionsPerDay", "paidPerDay", "stepModel", "wfReads", "wakes", "task", "stepCap", "stepTurns", "stepMinutes", "waitMin", "waitMax", "handsOn", "maxSteps", "maxHours", "maxWakes", "maxUsd", "maxActive", "expectedDigest"]);
  // A draft holds the boxes and never a digest, which only a page that drew the file's values carries.
  for (const kind of ["watch", "learning"]) assert.ok(!FORM_DRAFT_KEYS[kind].some((k) => /Digest$/.test(k)), kind);
});

test("a box left as the page drew it keeps the file's value, even one its words cannot say; a box changed is read again", () => {
  // A label value with a comma, which the Matches box cannot say: the save that did not touch it keeps it whole.
  const odd = { ...SHOP, decide: { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", act: { investigate: 0.7 } }, on: { ...SHOP.on, match: { labels: { route: ["/a,b"] } } } };
  const doc = { ...DOC, triggers: [odd, DEPLOYS] };
  const drawn = watchFormValues({ sourceId: "prod-alerts", source: WATCH_SOURCES["prod-alerts"], rule: odd });
  const same = watchFromForm(drawn, doc, { sourceDrawn: true, ruleDrawn: true });
  assert.deepEqual([same.source, same.rule], [undefined, undefined], "nothing typed, nothing written");
  const higher = watchFromForm({ ...drawn, perDay: "20" }, doc, { sourceDrawn: true, ruleDrawn: true });
  assert.deepEqual(higher.rule, { ...odd, on: { ...odd.on, maxPerDay: 20 } }, "the match and the decision kept as the file has them");
  assert.deepEqual(watchFromForm({ ...drawn, match: "severity error" }, doc, { sourceDrawn: true, ruleDrawn: true }).rule.on.match, { severity: ["error"] });
  // To an issue: the investigation's boxes and the decision go, as the loader refuses either beside mode issue.
  const issue = watchFromForm({ ...drawn, mode: "issue" }, doc, { sourceDrawn: true, ruleDrawn: true }).rule;
  assert.deepEqual([issue.run, issue.decide], [{ kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop", closeAfter: "6h" } }, undefined]);
  // A rule keeps its source here, and a rule of a name that is taken is changed on its own tab.
  assert.equal(watchFromForm({ ...drawn, sourceId: "release-hook" }, doc, { sourceDrawn: false, ruleDrawn: true }).field, "sourceId");
  assert.equal(watchFromForm({ ...drawn, sourceId: "edge", secretEnv: "EDGE" }, doc).field, "ruleId");
  // A learning automation drawn and sent as it was is no change; a list ticked in another order is the same list.
  const shadow = dispatcherFormValues("infra-dispatch", DISPATCHERS["infra-dispatch"]);
  assert.equal(dispatcherFromForm(shadow, DOC, { drawn: true }).dispatcher, undefined);
  assert.equal(dispatcherFromForm({ ...shadow, reads: ["deploys", "shop-5xx"] }, DOC, { drawn: true }).dispatcher, undefined);
  const steps = dispatcherFormValues("release-watch", DISPATCHERS["release-watch"]);
  assert.equal(dispatcherFromForm(steps, DOC, { drawn: true }).dispatcher, undefined);
  assert.deepEqual(dispatcherFromForm({ ...steps, maxActive: "8" }, DOC, { drawn: true }).dispatcher.workflow.limits, { ...DISPATCHERS["release-watch"].workflow.limits, maxActive: 8 });
});

test("a secret is named, never given: a box that holds anything but a variable's name is refused in words that never repeat it", () => {
  const drawn = { ...watchFormValues({}), sourceId: "edge", ruleId: "" };
  for (const [box, value] of [["secretEnv", "sk-live-0123456789abcdef"], ["readKey", "glsa_0123456789"]]) {
    const form = box === "readKey" ? { ...drawn, secretEnv: "WATCH_EDGE", pull: "loki", url: "https://loki.internal", query: "{a=\"b\"}", says: "a=b", readKey: value } : { ...drawn, secretEnv: value };
    const out = watchFromForm(form, DOC);
    assert.equal(out.field, box);
    assert.ok(!out.refusal.includes(value) && /never written here/.test(out.refusal), out.refusal);
    const why = formDraftRefusal("watch", { [box]: value });
    assert.match(why, new RegExp(`^${box} names an environment variable`));
    assert.ok(!why.includes(value));
  }
  assert.equal(formDraftRefusal("watch", { secretEnv: "WATCH_EDGE", readKey: "" }), null);
});

test("the Assistant's draft of a watch fills New automation's watch form, and its card opens it; a secret's value is no draft", async () => {
  assert.deepEqual(draftOf(WATCH_DRAFT), WATCH_DRAFT);
  assert.equal(draftOf({ ...WATCH_DRAFT, secretEnv: "s3cr3t" }), null, "a link that carries a secret's value opens nothing filled");
  assert.equal(draftOf({ ...WATCH_DRAFT, ruleDigest: "a".repeat(64) }), null, "nor one that claims a page's digest");
  assert.equal(draftOf({ kind: "learning", id: "edge", reads: ["shop-5xx"] }).kind, "learning");
  assert.match(fillHrefOf("trigger-add", { trigger: WATCH_DRAFT }), /^\/automation\/triggers\/new\?draft=/);
  const page = await drawNew({ query: `draft=${encodeURIComponent(JSON.stringify(WATCH_DRAFT))}`, file: WATCH_FILE });
  const form = panelOf(page, "p-wae-watch");
  assert.ok(form.includes('data-action="watch-set"') && form.includes('value="edge-logs"') && form.includes('value="WATCH_EDGE_SECRET"'), "the draft's boxes, filled");
  assert.ok(!form.includes('name="sourceDigest"') && !form.includes('name="ruleDigest"'), "a draft is a new automation's: the page drew nothing of the file to carry");
  assert.ok(/name="mode" data-key="mode" value="issue" checked/.test(form), "its choice, picked");
});

test("who may: an operator's forms carry the digests of what the page drew; a viewer, a read-only console and an agent token draw none", async () => {
  const edit = await drawAutomation({ page: "trigger-edit", index: WATCH_ROW, file: WATCH_FILE });
  const form = panelOf(edit, "p-wae-watch");
  assert.ok(form.includes('data-action="watch-set"') && form.includes('name="sourceDigest"') && form.includes('name="ruleDigest"'));
  assert.ok(/name="ruleId"[^>]*value="shop-5xx"[^>]*readonly/.test(form), "a rule keeps its name on its own tab");
  for (const options of [{ role: "viewer" }, { readOnly: true }, { role: "agent" }]) {
    const page = await drawAutomation({ page: "trigger-edit", index: WATCH_ROW, file: WATCH_FILE, ...options });
    assert.ok(!page.includes('data-action="watch-set"'), JSON.stringify(options));
  }
  const agent = await drawAutomation({ page: "trigger-edit", index: WATCH_ROW, file: WATCH_FILE, role: "agent" });
  assert.match(agent, /id="p-wae-who"/, "an agent token's tab says what it may propose");
  for (const query of ["starts=learning&dispatcher=infra-dispatch", "starts=watch&source=prod-alerts"]) {
    const page = await drawNew({ query, file: WATCH_FILE, readOnly: true });
    assert.ok(!page.includes('data-action="watch-set"') && !page.includes('data-action="dispatcher-set"'), `${query}: read-only`);
  }
  const learn = panelOf(await drawNew({ query: "starts=learning&dispatcher=release-watch", file: WATCH_FILE }), "p-wae-learn");
  assert.ok(learn.includes('name="expectedDigest"') && /id="wae-learn-workflow"[^>]*checked|value="workflow" checked/.test(learn), "a learning automation in steps opens on its own mode, with its digest");
  // An address that names what the file does not hold says so, and draws no form.
  const gone = await drawNew({ query: "starts=watch&source=nowhere", file: WATCH_FILE });
  assert.match(gone, /The triggers file holds no watch source nowhere any more/);
  assert.ok(!gone.includes('data-action="watch-set"'));
});

test("an investigation's dollar limit raised is a widening on its own line, and lowered is not", () => {
  const triggersPath = join(tempDir("pd-watch-forms-"), "triggers.json");
  writeFileSync(triggersPath, triggersFileText(DOC.triggers, DOC));
  const forms = createFileFormActions({ paths: { triggersPath } });
  const who = { surface: "console", role: "operator" };
  const body = (maxCostUsd) => ({ ...watchFormValues({ sourceId: "prod-alerts", source: WATCH_SOURCES["prod-alerts"], rule: SHOP }), maxCostUsd, sourceDigest: fileFormValueDigest(WATCH_SOURCES["prod-alerts"]), ruleDigest: fileFormValueDigest(SHOP) });
  const said = (amount) => forms.preview("watch-set", body(amount), who).summary.filter((line) => line.startsWith("This widens"));
  assert.deepEqual(said("$0.80"), ["This widens what its jobs may do. Starts: each finding it admits may start a paid investigation, up to $0.80 a job."]);
  assert.deepEqual(said("$0.20"), [], "a lower limit narrows");
});
