/** `run.onlyWhenOff` (issue #1626) in the console: a person sets it, its page and its table say it, and taking it out is said to cost more. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { appliesFacts, appliesForRole, appliesNeeds, appliesTo } from "../src/applies-view.mjs";
import { startsHtml } from "../src/console/panels/automation.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const WHO = Object.freeze({ surface: "console", role: "operator" });
const COND = { source: "web-health", target: "main-green" };
const DOC = { version: 24, watchSources: { "web-health": { project: "web", health: { intervalMinutes: 60, targets: [{ id: "main-green", measure: "ci-red-hours", repo: "github:acme/web", max: 24 }] } } }, triggers: [{ on: { type: "cron", id: "triage", pattern: "0 7 * * *" }, run: { kind: "github", repository: "acme/web", flow: "ci-triage", task: "Sort." } }] };

test("a person sets the condition on the trigger's page, and the target it names cannot be taken away under it", () => {
  const triggersPath = join(tempDir("pd-only-when-off-"), "triggers.json");
  writeFileSync(triggersPath, `${JSON.stringify(DOC, null, 2)}\n`);
  const forms = createFileFormActions({ paths: { triggersPath } });
  const read = () => JSON.parse(readFileSync(triggersPath, "utf8"));
  const preview = (value) => forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(read().triggers[0]), key: "onlyWhenOff", value }, WHO);
  assert.match(preview({ ...COND, target: "security" }).refusal, /"security", which the source web-health does not have/);
  const set = preview(COND);
  assert.equal(set.refusal, undefined, set.refusal);
  assert.ok(!set.summary.join(" | ").includes("Spend:"), "it only leaves runs out");
  assert.equal(forms.apply("trigger-run-set", set, WHO).ok, true);
  assert.deepEqual([read().triggers[0].run.onlyWhenOff, read().version], [COND, 26]);
  const source = read().watchSources["web-health"];
  const gone = forms.preview("health-set", { sourceId: "web-health", target: "main-green", remove: "yes", sourceDigest: triggerEntryDigest(source) }, WHO);
  assert.match(gone.refusal, /not a health source/, "the schedule names it");
  const out = preview(undefined);
  assert.match(out.summary.join(" | "), /Spend: it no longer ends free on a day the health target main-green is met, so it runs at every hour of its schedule\./);
  assert.equal(forms.apply("trigger-run-set", out, WHO).ok, true);
  assert.equal(Object.hasOwn(read().triggers[0].run, "onlyWhenOff"), false);
});

test("its sentence names the target, and its table keeps the target's name for an operator", async () => {
  assert.equal(String(startsHtml({ type: "cron", pattern: "0 7 * * *", onlyWhenOff: "main-green" }, "UTC")), "<b>Every day at 07:00 UTC</b>, only while <b>main-green</b> is off");
  assert.equal(String(startsHtml({ type: "cron", pattern: "0 7 * * *" }, "UTC")), "<b>Every day at 07:00 UTC</b>");
  const facts = appliesFacts({ triggersPath: "/d/triggers.json", fs: { readFileSync: () => JSON.stringify({ ...DOC, version: 26, triggers: [{ ...DOC.triggers[0], run: { ...DOC.triggers[0].run, onlyWhenOff: COND } }] }) }, env: {}, now: Date.parse("2026-12-26T07:00:00.000Z") });
  assert.equal(appliesNeeds(facts, { index: 0 }).health, "web-health");
  const view = await appliesTo(facts, { index: 0, reads: null });
  const rowFor = (role) => appliesForRole(view, role).rows.find((r) => r.key === "target");
  assert.deepEqual([rowFor("operator").state, rowFor("operator").own], ["unknown", { checks: ["main-green"] }]);
  for (const role of ["viewer", "agent"]) assert.ok(!JSON.stringify(rowFor(role)).includes("main-green"), role);
});
