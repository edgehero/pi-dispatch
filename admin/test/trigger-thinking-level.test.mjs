import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { createFileFormActions, TRIGGER_RUN_PERSON_KEYS } from "../src/file-forms.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { normalizeTriggerForDisplay, readTriggers } from "../src/read-model.mjs";
import { triggerListOf } from "../src/trigger-list.mjs";
import { randomRerunFields } from "../src/job-actions.mjs";
import { HAND_FIELDS } from "../src/console/panels/trigger.mjs";
import { automationSettings } from "../src/console/panels/automation-fields.mjs";
import { runFieldsLines } from "../src/console/actions.mjs";
import { planRunFork } from "../src/run-fork.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1409: a trigger's `run.thinkingLevel` on the console. Its page says the level where the file sets one and nothing
// where it does not; a person sets it with the other keys of Set by a person here, and a raise is said on its own line in
// the preview; a re-run's preview names it; a fork of the trigger's run does not take it as its own strict choice.

const ENTRY = { on: { type: "label", any: ["pi:build"] }, run: { kind: "github", flow: "build", thinkingLevel: "xhigh" } };
const textOf = (markup) => String(markup?.strings ? markup.strings.join("") : markup).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
// Issue #1359: Every field, at the automation's Edit tab's foot, lists it with the other fields only a person sets.
const pageOf = (entry) => textOf(automationSettings({ role: "operator", data: { triggerDetail: { trigger: { index: 0, ...normalizeTriggerForDisplay(entry) } } }, query: { index: 0 }, pages: {} }));

test("the trigger page says the level where the file sets one, and not set where it does not", () => {
  assert.ok(HAND_FIELDS.includes("thinkingLevel") && TRIGGER_RUN_PERSON_KEYS.includes("thinkingLevel"), "set by a person here, with the other run keys");
  assert.equal(normalizeTriggerForDisplay(ENTRY).thinkingLevel, "xhigh");
  assert.equal(Object.hasOwn(normalizeTriggerForDisplay({ on: ENTRY.on, run: { kind: "github", flow: "build" } }), "thinkingLevel"), false, "a trigger that sets none keeps exactly its keys");
  assert.equal(Object.hasOwn(normalizeTriggerForDisplay({ on: ENTRY.on, run: { kind: "github", flow: "build", thinkingLevel: "ultra" } }), "thinkingLevel"), false, "never a word outside pi's seven");
  assert.match(pageOf(ENTRY), /run\.thinkingLevel xhigh /);
  assert.match(pageOf({ on: ENTRY.on, run: { kind: "github", flow: "build" } }), /run\.thinkingLevel not set /);
});

test("Change another field: a raise is said as spend on its own line, a lowering is not, and a level outside pi's seven is the loader's refusal", () => {
  const dir = tempDir("pd-1409-form-");
  const triggersPath = join(dir, "triggers.json");
  const write = (entry) => writeFileSync(triggersPath, triggersFileText([entry], { triggers: [entry] }));
  const forms = createFileFormActions({ paths: { triggersPath, auditLogPath: join(dir, "audit.jsonl") }, now: () => NOW });
  const who = { surface: "console", role: "operator" };
  const widens = (preview) => (preview.summary ?? []).filter((line) => line.startsWith("This widens what its jobs may do."));
  const tail = ", jobs already queued without a level too, which is more tokens on every call (each model runs at the nearest level it has).";
  const plain = { on: ENTRY.on, run: { kind: "github", flow: "build" } };
  write(plain);
  const raised = forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(plain), key: "thinkingLevel", value: "xhigh" }, who);
  assert.ok(Array.isArray(raised.summary), JSON.stringify(raised));
  assert.deepEqual(widens(raised), [`This widens what its jobs may do. Spend: its jobs think at xhigh, where they used pi's default, medium${tail}`]);
  assert.deepEqual(widens(forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(plain), key: "thinkingLevel", value: "low" }, who)), [], "below pi's default narrows");
  assert.deepEqual(widens(forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(plain), key: "thinkingLevel", value: "medium" }, who)), [], "pi's default, written out, changes nothing");
  write(ENTRY);
  const body = { index: 0, pageDigest: triggerEntryDigest(ENTRY), key: "thinkingLevel" };
  assert.deepEqual(widens(forms.preview("trigger-run-set", { ...body, value: "max" }, who)), [`This widens what its jobs may do. Spend: its jobs think at max, where they thought at xhigh${tail}`]);
  assert.deepEqual(widens(forms.preview("trigger-run-set", { ...body, value: "high" }, who)), [], "a lowering narrows");
  assert.deepEqual(widens(forms.preview("trigger-run-set", body, who)), [], "removing xhigh goes back to medium, which narrows");
  assert.match(forms.preview("trigger-run-set", { ...body, value: "ultra" }, who).refusal ?? "", /run\.thinkingLevel must be one of off, minimal, low, medium, high, xhigh, max/);
  // Removing a level BELOW pi's default raises the jobs to it: absent is medium on both sides, never "below every level".
  const low = { on: ENTRY.on, run: { kind: "github", flow: "build", thinkingLevel: "low" } };
  write(low);
  assert.deepEqual(widens(forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(low), key: "thinkingLevel" }, who)), [`This widens what its jobs may do. Spend: its jobs think at pi's default, medium, where they thought at low${tail}`]);
});

test("a re-run's preview names the level only when the trigger sets one", () => {
  assert.match(runFieldsLines({ flow: "build", model: null, models: null, maxCostUsd: null, thinkingLevel: "xhigh" }, "It runs as its trigger says now")[0], /; thinking xhigh, or the nearest level each model has/);
  assert.doesNotMatch(runFieldsLines({ flow: "build", model: null, models: null, maxCostUsd: null }, "It runs as its trigger says now")[0], /thinking/);
});

test("a fork of a trigger's run does not take the trigger's level as its own choice: only a level the person picks rides it", async () => {
  const deps = {
    env: {},
    policyDigestFn: async () => ({ ok: true, digest: "policy-digest" }),
    readSource: async () => ({ ok: true, manifest: { sourceDigest: "b".repeat(64), sessionKey: "c".repeat(32) } }),
    planRerunFn: async () => ({ plan: { kind: "forge", forge: "github", queue: "pi-jobs", job: { repo: "owner/repo", target: { type: "issue", number: 7 }, flow: "build", provider: "test", model: "small", models: ["test/small"], thinkingLevel: "xhigh", trigger: { matched: { index: 0 } } }, runFields: { flow: "build", model: "test/small", thinkingLevel: "xhigh" }, reserve: { slots: 1, dollarsMicros: 0, capMicros: null, zeroRated: true } } }),
    random: () => Buffer.from("a".repeat(32), "hex"),
  };
  const request = { jobId: "source-job", entry: "entry01", position: "before" };
  const inherited = await planRunFork({ ...request, ...deps });
  assert.equal(Object.hasOwn(inherited.plan.job, "thinkingLevel"), false, "with none picked, the fork continues at its transcript's level");
  assert.equal(Object.hasOwn(inherited.plan.runFields, "thinkingLevel"), false, "and its preview does not say the trigger's");
  const chosen = await planRunFork({ ...request, ...deps, thinking: "low" });
  assert.equal(chosen.plan.job.thinkingLevel, "low", "a level the person picks is the fork's, checked strictly against its model");
});

test("the trigger list chips the level and the read-only trigger read carries it; a folder re-run keeps a level its job carried", () => {
  const row = (run) => triggerListOf({ snapshot: { readAt: NOW, triggers: { triggers: [{ index: 0, ...normalizeTriggerForDisplay({ on: ENTRY.on, run }) }] } }, now: NOW });
  const chipsOf = (list) => (list.rows ?? list.triggers ?? list.lanes?.flatMap((l) => l.rows ?? []) ?? []).flatMap((r) => r.chips ?? []);
  assert.ok(chipsOf(row(ENTRY.run)).some((c) => c.kind === "costs-more" && c.text === "thinks at xhigh"), JSON.stringify(row(ENTRY.run)).slice(0, 400));
  assert.ok(chipsOf(row({ ...ENTRY.run, thinkingLevel: "low" })).some((c) => c.kind === "narrows" && c.text === "thinks at low"));
  assert.ok(chipsOf(row({ ...ENTRY.run, thinkingLevel: "medium" })).some((c) => c.kind === "option" && c.text === "thinks at medium"), "pi's default neither costs more nor narrows");
  assert.equal(chipsOf(row({ kind: "github", flow: "build" })).some((c) => /thinks at/.test(c.text)), false, "none where the file sets none");
  // dispatch_triggers lists readTriggers' rows (read-model's display normalizer), so the level is there by name.
  const dir = tempDir("pd-1409-read-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, triggersFileText([ENTRY], { triggers: [ENTRY] }));
  assert.equal(readTriggers({ triggersPath }).triggers[0].thinkingLevel, "xhigh");
  // A folder run's re-run (a chained child's, say) keeps the level its job carried; a fork's chosen level is not kept.
  assert.equal(randomRerunFields({ folder: "/srv/a", flow: "fix", thinkingLevel: "xhigh", chainDepth: 1 }).thinkingLevel, "xhigh");
  assert.equal(randomRerunFields({ folder: "/srv/a", flow: "fix", thinkingLevel: "xhigh", modelSelection: { strategy: "random", candidates: ["a/b"] } }).thinkingLevel, "xhigh", "beside a pool's grants too");
  assert.equal(Object.hasOwn(randomRerunFields({ folder: "/srv/a", flow: "fix" }), "thinkingLevel"), false);
  assert.equal(Object.hasOwn(randomRerunFields({ folder: "/srv/a", flow: "fix", thinkingLevel: "high", fork: { id: "b".repeat(32) } }), "thinkingLevel"), false);
});
