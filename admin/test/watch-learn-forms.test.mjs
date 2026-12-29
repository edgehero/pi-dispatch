import { test } from "node:test";
import assert from "node:assert/strict";
import { DISPATCHER_FORM_FIELDS, FORMAT_WORDS, FORM_DRAFT_KEYS, WATCH_FORM_FIELDS, dispatcherFormValues, dispatcherFromForm, formDraftRefusal, watchFormValues, watchFromForm } from "../src/watch-learn-forms.mjs";
import { draftOf } from "../src/console/panels/automation-edit.mjs";
import { fillHrefOf } from "../src/console/chat-parts.mjs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { editOf } from "./helpers/edit-lines.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { fileFormValueDigest } from "../src/file-form-fields.mjs";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { FILE_FORM_ACTIONS } from "../src/console/file-form-actions.mjs";
import { WORKFLOWS_STOP_LINE } from "../src/watch-learn-forms.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { triggerRequestRefusal } from "../src/write-plans.mjs";
import { DISPATCHERS, WATCH_DRAFT, WATCH_FILE, WATCH_ROW, WATCH_RULES, WATCH_SOURCES, drawAutomation, drawNew } from "./helpers/automation-page-goldens.mjs";

// Issue #1359 row 6: a watch and a learning automation as the WorkAutomationEdit card's forms (`p-wae-watch`, `p-wae-learn`).

const DOC = Object.freeze({ watchSources: WATCH_SOURCES, triggers: WATCH_RULES, dispatchers: DISPATCHERS });
const [SHOP, DEPLOYS] = WATCH_RULES;
const panelOf = (page, id) => {
  const at = page.indexOf(`<section id="${id}"`);
  return at < 0 ? "" : page.slice(at, page.indexOf("</form>", at) + 1 || undefined);
};

test("the forms' boxes, by name: the fields each form sends, held here as the planner and the browser read them", () => {
  assert.deepEqual([...WATCH_FORM_FIELDS], ["sourceId", "format", "secretEnv", "maxBodyBytes", "sourcePerDay", "pull", "path", "contains", "unit", "url", "query", "readKey", "every", "says", "ruleId", "match", "fingerprint", "minCount", "window", "cooldown", "perDay", "mode", "forge", "repo", "closeAfter", "flow", "folder", "task", "maxCostUsd", "sourceDigest", "ruleDigest"]);
  const answers = [1, 2, 3, 4].flatMap((n) => [`opt${n}`, `at${n}`, `means${n}`, `would${n}`]);
  assert.deepEqual([...DISPATCHER_FORM_FIELDS], ["id", "purpose", "dmode", "reads", "model", "decisionCap", ...answers, "decisionsPerDay", "paidPerDay", "stepModel", "wfReads", "wakes", "task", "stepCap", "stepTurns", "stepMinutes", "waitMin", "waitMax", "handsOn", "maxSteps", "maxHours", "maxWakes", "maxUsd", "maxActive", "mayLook", "mayStart", "proposes", "sameFields", "expectedDigest"]);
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
  assert.match(editOf(agent), /An agent may propose/, "an agent token's tab says what it may propose");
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

// ---- the review's fixes (row 6) ------------------------------------------------------------------------------------------

const WHO = Object.freeze({ surface: "console", role: "operator" });
/** The planner over a fresh copy of the story's file. */
function planner() {
  const triggersPath = join(tempDir("pd-watch-forms-"), "triggers.json");
  writeFileSync(triggersPath, triggersFileText(DOC.triggers, DOC));
  return createFileFormActions({ paths: { triggersPath } });
}
const SOURCE = WATCH_SOURCES["prod-alerts"];
const drawnRule = (over = {}) => ({ ...watchFormValues({ sourceId: "prod-alerts", source: SOURCE, rule: SHOP }), sourceDigest: fileFormValueDigest(SOURCE), ruleDigest: fileFormValueDigest(SHOP), ...over });
const drawnLearn = (id, over = {}) => ({ ...dispatcherFormValues(id, DISPATCHERS[id]), expectedDigest: fileFormValueDigest(DISPATCHERS[id]), ...over });

test("a change that stops a learning automation's open workflows says so, with how many where the read answers; a limit raised does not", async () => {
  const forms = planner();
  for (const over of [{ stepCap: "$0.20" }, { stepModel: "openrouter/deepseek/deepseek-chat" }, { task: "Look again." }, { waitMax: "90" }, { handsOn: "8192" }, { wfReads: ["deploys", "shop-5xx"] }]) {
    const out = forms.preview("dispatcher-set", drawnLearn("release-watch", over), WHO);
    assert.ok(out.summary?.includes(WORKFLOWS_STOP_LINE), `${JSON.stringify(over)}: ${JSON.stringify(out.summary ?? out)}`);
  }
  const raised = forms.preview("dispatcher-set", drawnLearn("release-watch", { maxActive: "8", maxUsd: "$2.00" }), WHO);
  assert.ok(raised.summary && !raised.summary.includes(WORKFLOWS_STOP_LINE), "a limit is read fresh at each hold, so raising one stops nothing");
  // Out of steps, every open one stops too, and shadow's paid decisions are said as a new one's are.
  const toShadow = forms.preview("dispatcher-set", { ...drawnLearn("release-watch"), dmode: "shadow", reads: ["deploys"], model: "openrouter/typesafe/jev-1.13", decisionCap: "$0.001", opt1: "look", at1: "0.8", means1: "Worth a look.", decisionsPerDay: "10", paidPerDay: "$0.05" }, WHO);
  assert.ok(toShadow.summary.includes(WORKFLOWS_STOP_LINE));
  assert.ok(toShadow.summary.includes("This widens what its jobs may do. Spend: release-watch makes a paid decision of each event its watch rules admit, up to $0.001 each and $0.05 a day."), toShadow.summary.join(" | "));
  // The console's action counts them from the dispatchers' read, and keeps the planner's words where that read does not answer.
  const action = FILE_FORM_ACTIONS.find((a) => a.name === "dispatcher-set");
  const ctx = (one) => ({ session: { role: "operator" }, a: { fileForms: forms, dispatchers: { one } } });
  const counted = await action.preview(drawnLearn("release-watch", { stepCap: "$0.20" }), ctx(async () => ({ row: { open: 2 } })));
  assert.ok(counted.summary.some((line) => line.startsWith("Its 2 open workflows stop for a person at their next step")), counted.summary.join(" | "));
  const unread = await action.preview(drawnLearn("release-watch", { stepCap: "$0.20" }), ctx(async () => { throw new Error("valkey"); }));
  assert.ok(unread.summary.includes(WORKFLOWS_STOP_LINE));
});

test("the review's breaks: a stale part the form did not change, a source's higher cap, another decision model, a rule that keeps its source, a skill", () => {
  const forms = planner();
  // Only the rule changes, and the source the page drew changed since: the page is out of date all the same.
  const stale = forms.preview("watch-set", drawnRule({ perDay: "20", sourceDigest: "0".repeat(64) }), WHO);
  assert.equal(stale.status, 409);
  assert.match(stale.refusal, /^watch source prod-alerts changed since its page was drawn/);
  const higher = forms.preview("watch-set", drawnRule({ sourcePerDay: "5000" }), WHO);
  assert.ok(higher.summary.includes("This widens what its jobs may do. A higher cap: source prod-alerts takes up to 5000 deliveries a day, where it took 1000."), higher.summary.join(" | "));
  const model = forms.preview("dispatcher-set", drawnLearn("infra-dispatch", { model: "openrouter/typesafe/jev-1.14" }), WHO);
  assert.ok(model.summary?.includes("This widens what its jobs may do. A model: its decisions are asked of openrouter/typesafe/jev-1.14, where they were asked of openrouter/typesafe/jev-1.13."), JSON.stringify(model.summary ?? model));
  const moved = watchFromForm({ ...watchFormValues({ sourceId: "release-hook", source: WATCH_SOURCES["release-hook"], rule: SHOP }), sourceId: "release-hook" }, DOC, { sourceDrawn: true, ruleDrawn: true });
  assert.deepEqual(moved, { refusal: "The rule shop-5xx stays on its source here: a rule on another source is a new rule. Nothing was changed.", field: "sourceId" });
  // An investigation's skill is asked under its box, new or switched from an issue.
  assert.equal(watchFromForm({ ...watchFormValues({}), sourceId: "prod-alerts", ruleId: "new-5xx", fingerprint: "service", window: "10m", cooldown: "1h", perDay: "5", folder: "/srv/shop", task: "Look.", maxCostUsd: "$0.10", flow: "" }, DOC).field, "flow");
  const issue = watchFormValues({ sourceId: "release-hook", source: WATCH_SOURCES["release-hook"], rule: DEPLOYS });
  assert.equal(watchFromForm({ ...issue, mode: "investigate", folder: "/srv/shop", task: "Look.", maxCostUsd: "$0.10" }, DOC, { sourceDrawn: true, ruleDrawn: true }).field, "flow");
  // Another folder or skill is a read of its own line.
  const read = forms.preview("watch-set", drawnRule({ folder: "/srv/payments", flow: "triage-payments" }), WHO).summary;
  assert.ok(read.includes("This widens what its jobs may do. A read: its investigations read the folder /srv/payments, where they read /srv/shop."), read.join(" | "));
  assert.ok(read.includes("This widens what its jobs may do. Its skill: its investigations run triage-payments, where they ran triage-incident."));
  // A crafted body's box that is not text is refused under it.
  assert.deepEqual([watchFromForm({ ...watchFormValues({}), sourceId: "edge", secretEnv: 12345 }, DOC).field, watchFromForm({ ...watchFormValues({}), sourceId: "edge", match: ["a"] }, DOC).field, dispatcherFromForm({ id: "edge", reads: "shop-5xx" }, DOC).field], ["secretEnv", "match", "reads"]);
});

test("a change of a source or a learning automation reads as one: its name in the title, no sentence, its Delete; a draft never fills one", async () => {
  const page = await drawNew({ query: "starts=watch&source=prod-alerts", file: WATCH_FILE });
  assert.match(page, /<h1>Change prod-alerts<\/h1>/);
  assert.match(page, /id="p-wanc-say" data-panel(?: hidden)?><\/section>/, "no sentence card");
  assert.match(page, /data-action="watch-source-set"[^]*?name="expectedDigest" value="[0-9a-f]{64}"[^]*?Delete prod-alerts/);
  const learn = await drawNew({ query: "starts=learning&dispatcher=infra-dispatch", file: WATCH_FILE });
  assert.match(learn, /<h1>Change infra-dispatch<\/h1>/);
  const rule = await drawAutomation({ page: "trigger-edit", index: WATCH_ROW, file: WATCH_FILE });
  assert.match(rule, /data-action="watch-rule-set"[^]*?Delete shop-5xx/);
  assert.match(parsePageQuery("trigger-add", new URLSearchParams(`starts=watch&source=prod-alerts&draft=${encodeURIComponent(JSON.stringify({ kind: "watch", sourceId: "x" }))}`)).refusal, /never beside source or dispatcher/);
  // The operator extension's tool says where a person adds one.
  assert.match(triggerRequestRefusal({ kind: "learning" }), /a person adds one on New automation \(\/automation\/triggers\/new\?starts=learning\)/);
});

test("what a source sends picks its one check, both ways: a collector's own, Alertmanager's or Sentry's (#1323)", () => {
  const own = { verify: "hmac-sha256", secretEnv: "S", maxBodyBytes: 4096, project: "shop" };
  const doc = { triggers: [], watchSources: { own, alerts: { format: "alertmanager", verify: "bearer", secretEnv: "S", severityLabel: "level" } } };
  const from = (id, more) => { const source = doc.watchSources[id]; return watchFromForm({ ...watchFormValues({ sourceId: id, source }), ruleId: "", ...more }, doc, { sourceDrawn: true }); };
  assert.equal(watchFormValues({ sourceId: "own", source: own }).format, "finding");
  assert.equal(watchFormValues({ sourceId: "alerts", source: doc.watchSources.alerts }).format, "alertmanager");
  assert.equal(from("own", {}).source, undefined, "left as drawn, nothing is written");
  assert.deepEqual(from("own", { format: "sentry" }).source, { verify: "sentry", secretEnv: "S", project: "shop", format: "sentry" }, "the check goes with it, and the old cap goes");
  assert.deepEqual(from("alerts", { sourcePerDay: "50" }).source, { ...doc.watchSources.alerts, maxPerDay: 50 }, "a key no box draws stays");
  assert.deepEqual(from("alerts", { format: "finding" }).source, { verify: "hmac-sha256", secretEnv: "S" });
  assert.equal(from("alerts", { maxBodyBytes: "1000000" }).source.maxBodyBytes, 1000000);
  assert.equal(from("own", { maxBodyBytes: "1000000" }).field, "maxBodyBytes");
  assert.equal(from("own", { format: "grafana" }).field, "format");
  assert.equal(from("alerts", { pull: "file", path: "/x", says: "a=b" }).field, "pull");
  const fresh = watchFromForm({ sourceId: "new", format: "alertmanager", secretEnv: "AM_TOKEN", ruleId: "" }, doc);
  assert.deepEqual(fresh.source, { verify: "bearer", format: "alertmanager", secretEnv: "AM_TOKEN" });
  for (const words of Object.values(FORMAT_WORDS)) assert.ok(words.pick && words.checked && words.why.endsWith("."));
});
