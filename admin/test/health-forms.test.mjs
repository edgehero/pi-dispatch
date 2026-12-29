/** Health targets in the console (issue #1316): the target's form and its planner, the reader and its roles, and the words Watch says of a health source. */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileFormValueDigest } from "../src/file-form-fields.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { HEALTH_FORM_FIELDS, healthFormValues, healthFromForm } from "../src/health-forms.mjs";
import { planAutomationDelete } from "../src/automation-delete.mjs";
import { declaredProbes, makeHealthReads } from "../src/health-view.mjs";
import { watchFormValues, watchFromForm } from "../src/watch-learn-forms.mjs";
import { watchRulesCalm } from "../src/console/panels/watch-calm.mjs";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { triggerEntryDigest as digestOf } from "../src/trigger-edit-core.mjs";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { tempDir } from "./helpers/temp-dir.mjs";

const WHO = Object.freeze({ surface: "console", role: "operator" });
const SEC = { id: "sec", measure: "open-items", repo: "github:acme/web", label: "security", max: 0 };
const CI = { id: "ci", measure: "ci-red-hours", repo: "github:acme/web", max: 2 };
const RULE = { on: { type: "watch", id: "web-off", source: "web-health", fingerprint: ["target"], window: "1m", cooldown: "60m", maxPerDay: 500 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/web", closeAfter: "6h" } } };
const source = (targets = [SEC, CI], over = {}) => ({ project: "web", maxPerDay: 3000, health: { intervalMinutes: 60, targets }, ...over });
const FIX = { on: { type: "label", any: ["pi-fix"] }, run: { kind: "github", flow: "fix" } };
const NEW = { sourceId: "web-health", project: "web", every: "60", target: "sec", measure: "open-items", forge: "github", repo: "acme/web", label: "security", probe: "", bound: "max", limit: "0", ruleId: "web-off", issueForge: "github", issueRepo: "acme/web", closeAfter: "6h" };

function world(doc) {
  const triggersPath = join(tempDir("pd-health-forms-"), "triggers.json");
  writeFileSync(triggersPath, `${JSON.stringify(doc, null, 2)}\n`);
  const forms = createFileFormActions({ paths: { triggersPath } });
  const read = () => JSON.parse(readFileSync(triggersPath, "utf8"));
  const press = (body) => {
    const out = forms.preview("health-set", body, WHO);
    assert.equal(out.refusal ?? out.unchanged, undefined, JSON.stringify(out));
    const done = forms.apply("health-set", out, WHO);
    assert.equal(done.ok, true, JSON.stringify(done));
    return { out, done, file: read() };
  };
  return { triggersPath, forms, read, press };
}
const drawn = (doc, target, over = {}) => ({ ...healthFormValues({ sourceId: "web-health", source: doc.watchSources["web-health"], target, rule: doc.triggers.find((t) => t.on.id === "web-off") }), sourceDigest: fileFormValueDigest(doc.watchSources["web-health"]), ruleDigest: fileFormValueDigest(doc.triggers.find((t) => t.on.id === "web-off")), ...over });
const HELD = () => ({ version: 24, watchSources: { "web-health": source() }, triggers: [FIX, structuredClone(RULE)] });

test("a new target: its source and the rule that keeps its issue in one write the worker loads, and its Undo takes both away", () => {
  const w = world({ version: 1, triggers: [FIX] });
  const { out, file } = w.press(NEW);
  assert.deepEqual(file.watchSources, { "web-health": { project: "web", health: { intervalMinutes: 60, targets: [SEC] } } });
  assert.deepEqual(file.triggers[1], { on: { type: "watch", id: "web-off", source: "web-health", fingerprint: ["target"], window: "1m", cooldown: "60m", maxPerDay: 500 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/web", closeAfter: "6h" } } });
  assert.equal(file.version, 24, "a build before health targets refuses the file, never drops the source");
  assert.doesNotThrow(() => parseTriggersDocument(readFileSync(w.triggersPath, "utf8"), w.triggersPath));
  assert.ok(out.summary.some((l) => l.includes("A read: a worker measures github:acme/web on its forge for web-health, every 60 minutes, with no model and no spend.")), out.summary.join(" | "));
  assert.ok(out.summary.some((l) => l.includes("Health source web-health measures sec (open-items, at most 0)")));
  assert.ok(!out.summary.some((l) => /hmac|signature|secret|undefined/.test(l)), out.summary.join(" | "));
});

test("taking away the last target an automation repairs says by name that it is left with nothing to repair", () => {
  const repair = (over = {}) => ({ name: "Repair the web", on: { type: "label", any: ["pi-fix"] }, run: { kind: "github", flow: "fix", healthRepair: { project: "web" }, ...over } });
  const file = (triggers, targets = [CI]) => ({ version: 24, watchSources: { "web-health": source(targets) }, triggers: [...triggers, structuredClone(RULE)] });
  const left = (doc, body) => world(doc).press(body).out.summary.filter((l) => /nothing to repair/.test(l));
  const said = /^Repair the web is left with nothing to repair: no health target of web opens an issue for it any more\. Its label still starts it/;
  const one = file([repair()]);
  const got = left(one, drawn(one, "ci", { remove: "yes" }));
  assert.equal(got.length, 1);
  assert.match(got[0], said);
  // Not where a target is left, where it repairs another project's or another forge's, or where nothing repairs them.
  const two = file([repair()], [SEC, CI]);
  assert.deepEqual(left(two, drawn(two, "ci", { remove: "yes" })), []);
  for (const other of [repair({ healthRepair: { project: "shop" } }), repair({ kind: "gitlab" }), FIX]) { const d = file([other]); assert.deepEqual(left(d, drawn(d, "ci", { remove: "yes" })), []); }
  // An issue kept on another forge from now on leaves it the same.
  assert.equal(left(one, drawn(one, "ci", { issueForge: "gitlab" })).length, 1);
  // The rule alone taken away, from its own pages: Watch's form, and its History tab's delete, which also names no one where one is left.
  const ruleGone = (doc) => world(doc).forms.preview("watch-rule-set", { id: "web-off", rule: null, expectedDigest: fileFormValueDigest(doc.triggers.at(-1)) }, WHO);
  assert.match(ruleGone(one).summary.find((l) => /nothing to repair/.test(l)), said);
  const deleted = (doc, index) => planAutomationDelete({ index, pageDigest: digestOf(doc.triggers[index]), paths: { triggersPath: world(doc).triggersPath } }).plan.repairs;
  assert.match(deleted(one, 1)[0], said);
  assert.equal(deleted(one, 1).length, 1);
  assert.deepEqual(deleted(one, 0), [], "deleting the repairer itself leaves nobody without work");
  const twice = file([repair(), { ...structuredClone(RULE), on: { ...RULE.on, id: "web-off-2" } }]);
  assert.deepEqual(deleted(twice, 1), [], "another rule still opens the issue");
  assert.deepEqual(deleted({ triggers: [FIX] }, 0), []);
});

test("one target changed keeps the others, the cap and the rule as they are; the interval of a source is all its targets'", () => {
  const w = world(HELD());
  const { out, file } = w.press(drawn(HELD(), "ci", { limit: "4.5", every: "30" }));
  assert.deepEqual(file.watchSources["web-health"], source([SEC, { ...CI, max: 4.5 }], { health: { intervalMinutes: 30, targets: [SEC, { ...CI, max: 4.5 }] } }));
  assert.deepEqual(file.triggers, HELD().triggers);
  assert.ok(out.summary.some((l) => l.includes("More often: web-health is measured every 30 minutes, where it was every 60.")));
  assert.ok(!out.summary.some((l) => l.includes("A read:")), "nothing new is read");
  assert.match(w.forms.preview("health-set", { ...drawn(file, "ci") }, WHO).unchanged, /says what the file holds already/);
  const back = w.press(drawn(file, "sec", { closeAfter: "" }));
  assert.deepEqual(back.file.triggers[1].run.issue, { kind: "github", repo: "acme/web" }, "an empty time never closes it");
  const more = w.press({ ...drawn(back.file, "sec"), target: "cov", measure: "probe", probe: "coverage", bound: "min", limit: "85" });
  assert.deepEqual(more.file.watchSources["web-health"].health.targets.at(-1), { id: "cov", measure: "probe", probe: "coverage", min: 85 }, "the boxes of another measure are left out");
});

test("a target taken away says what happens to its issue; the last one takes its source and its rule", () => {
  const w = world(HELD());
  const one = w.press(drawn(HELD(), "ci", { remove: "yes" }));
  assert.deepEqual(one.file.watchSources["web-health"].health.targets, [SEC]);
  assert.ok(one.out.summary.some((l) => l.includes("ci is measured no more. An issue open for it stays open for a person to close")));
  const last = w.press(drawn(one.file, "sec", { remove: "yes" }));
  assert.equal(last.file.watchSources, undefined);
  assert.deepEqual(last.file.triggers, [FIX]);
  const two = { ...HELD(), watchSources: { "web-health": source([SEC]) }, triggers: [structuredClone(RULE), { ...structuredClone(RULE), on: { ...RULE.on, id: "second" } }] };
  assert.match(world(two).forms.preview("health-set", drawn(two, "sec", { remove: "yes" }), WHO).refusal, /delete web-off, second first/);
});

test("each box is refused under its own name, and a page that is out of date before any", () => {
  const w = world({ version: 1, triggers: [FIX] });
  for (const [field, over] of [
    ["sourceId", { sourceId: "-x" }], ["target", { target: "a b" }], ["measure", { measure: "vibes" }], ["forge", { forge: "azure" }], ["repo", { repo: "acme" }], ["label", { label: "a,b" }], ["label", { label: "" }],
    ["probe", { measure: "probe", probe: "/srv/x.sh" }], ["bound", { bound: "about" }], ["limit", { limit: "few" }], ["limit", { limit: "" }], ["limit", { limit: "1e9" }], ["project", { project: "No Such" }], ["every", { every: "5" }], ["every", { every: "1441" }],
    ["ruleId", { ruleId: "" }], ["issueForge", { issueForge: "azure" }], ["issueRepo", { issueRepo: "x" }], ["closeAfter", { closeAfter: "soon" }], ["every", { every: 60 }],
  ]) {
    const out = w.forms.preview("health-set", { ...NEW, ...over }, WHO);
    assert.equal(out.field, field, `${JSON.stringify(over)}: ${JSON.stringify(out)}`);
  }
  const held = world(HELD());
  assert.equal(held.forms.preview("health-set", NEW, WHO).field, "sourceId", "a taken name is changed from its own form");
  const { ruleDigest: _none, ...withoutRule } = drawn(HELD(), "ci", { limit: "9", closeAfter: "9h" });
  assert.equal(held.forms.preview("health-set", withoutRule, WHO).field, "ruleId", "a rule the page did not draw is never written over");
  assert.equal(held.forms.preview("health-set", drawn(HELD(), "ci", { limit: "9", sourceDigest: "0".repeat(64) }), WHO).status, 409);
  assert.equal(held.forms.preview("health-set", drawn(HELD(), "ci", { limit: "9", ruleDigest: "0".repeat(64) }), WHO).status, 409);
  const full = { ...HELD(), watchSources: { "web-health": source(Array.from({ length: 16 }, (_, i) => ({ ...SEC, id: `t${i}` }))) } };
  assert.equal(world(full).forms.preview("health-set", drawn(full, "t1", { target: "t16" }), WHO).field, "target");
  const signed = { version: 1, watchSources: { "web-health": { verify: "hmac-sha256", secretEnv: "WATCH_X" } }, triggers: [] };
  assert.equal(world(signed).forms.preview("health-set", { ...NEW, sourceDigest: fileFormValueDigest(signed.watchSources["web-health"]) }, WHO).field, "sourceId");
  assert.equal(HEALTH_FORM_FIELDS.includes("path"), false, "no form takes a probe's path");
  for (const role of ["viewer", "agent", undefined]) assert.ok(held.forms.preview("health-set", drawn(HELD(), "ci", { limit: "9" }), { surface: "console", role }).refusal, String(role));
  assert.equal(ACTION_AGENT_POLICIES["health-set"].mode, "person");
});

test("a rule on a health source is changed on its Edit tab without its source; a box of a signed source is refused there", () => {
  const doc = HELD();
  const boxes = { ...watchFormValues({ sourceId: "web-health", source: doc.watchSources["web-health"], rule: doc.triggers[1] }), cooldown: "2h" };
  const got = watchFromForm(boxes, doc, { sourceDrawn: true, ruleDrawn: true });
  assert.deepEqual([got.source, got.rule.on.cooldown], [undefined, "2h"]);
  assert.equal(watchFromForm({ ...boxes, secretEnv: "WATCH_X" }, doc, { sourceDrawn: true, ruleDrawn: true }).field, "sourceId", "never made a signed source");
});

test("run.healthRepair is a person's key of the trigger's page, widens nothing, and has a way back", () => {
  const w = world({ ...HELD(), triggers: [FIX] });
  const out = w.forms.preview("trigger-run-set", { index: 0, pageDigest: digestOf(FIX), key: "healthRepair", value: { project: "web" } }, WHO);
  assert.equal(out.refusal, undefined, out.refusal);
  assert.ok(!out.summary.some((l) => l.startsWith("This widens")), out.summary.join(" | "));
  assert.equal(w.forms.apply("trigger-run-set", out, WHO).ok, true);
  assert.deepEqual(w.read().triggers[0].run.healthRepair, { project: "web" });
  assert.ok(w.forms.preview("trigger-run-set", { index: 0, pageDigest: digestOf(w.read().triggers[0]), key: "healthRepair", value: { project: "web", go: true } }, WHO).refusal);
});

test("the reader: a probe's path for an operator alone, the machines that declare one, and a word for what could not be read", async () => {
  const dir = tempDir("pd-health-reads-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ version: 24, watchSources: { "web-health": source([SEC, { id: "cov", measure: "probe", probe: "coverage", min: 85 }]) }, triggers: [structuredClone(RULE)] }));
  const redis = { hgetall: async () => ({}), get: async () => null, lrange: async () => [], eval: async () => null };
  const reads = (over = {}) => makeHealthReads({ redis, triggersPath, env: () => ({ PI_HEALTH_PROBES: "coverage:/private/probes/coverage" }), hosts: () => [{ name: "b", caps: ["h:coverage", "s:x"] }, { name: "a", caps: ["h:coverage"] }, null], now: () => 0, ...over });
  for (const role of ["viewer", "agent", undefined, "Operator"]) assert.doesNotMatch(JSON.stringify(await reads().read({ role })), /private|probePath/, String(role));
  const operator = await reads().read({ role: "operator", project: "web" });
  assert.equal(operator.sources[0].targets[1].probePath, "/private/probes/coverage");
  assert.deepEqual([operator.sources[0].targets[0].state, operator.sources[0].targets[0].unknown.reason], ["unknown", "not-measured"], "never measured is never met");
  assert.deepEqual(operator.probes, [{ name: "coverage", hosts: ["a", "b"] }]);
  assert.deepEqual(await reads({ redis: { hgetall: async () => { throw new Error("down"); } } }).read(), { unread: "store-unreadable" });
  assert.deepEqual(await reads({ triggersPath: join(dir, "none.json") }).read(), { sources: [], projects: {}, probes: [{ name: "coverage", hosts: ["a", "b"] }] });
  mkdirSync(join(dir, "folder.json"));
  assert.deepEqual(await reads({ triggersPath: join(dir, "folder.json") }).read(), { unread: "file-unreadable" });
  writeFileSync(triggersPath, "{");
  assert.deepEqual(await reads().read(), { unread: "file-invalid" });
  assert.deepEqual(declaredProbes(null), []);
});

test("Watch says a health source is measured here, never that its file entry is gone or that it is signed", () => {
  const html = String(watchRulesCalm({ now: 0, data: { watch: { rules: [], sources: [{ id: "web-health", project: "web", health: { everyMinutes: 60, targets: 1 } }], findings: [] } } }));
  assert.match(html, /measured here, 1 target every 60 minutes/);
  assert.doesNotMatch(html, /not in the triggers file|signed with/);
});
