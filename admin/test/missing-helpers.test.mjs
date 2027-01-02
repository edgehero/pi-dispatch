import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createFileFormActions } from "../src/file-forms.mjs";
import { MISSING_HELPER_WHY } from "@edgehero/pi-dispatch/optional-helpers";
import { missingHelpersOf, withoutText } from "../src/missing-helpers.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1847: what the run's page and the preview say of a helper a job went, or would go, without.

test("a run's missing helpers are said one by one, each with why, and a record without them says nothing", () => {
  const all = [{ model: "a/b", why: "full" }, { model: "c/d", why: "reserve" }, { model: "e/f", why: "signed-out" }, { model: "i/j", why: "credit" }, { model: "g/h", why: "ended", at: 5 }];
  assert.deepEqual(missingHelpersOf({ helpersMissing: all }), [
    { model: "a/b", why: "its plan was full", at: null }, { model: "c/d", why: "its plan was at its reserve", at: null },
    { model: "e/f", why: "it was signed out", at: null }, { model: "i/j", why: "the run was on its plan's credit, which pays for no helper", at: null }, { model: "g/h", why: "its sign-in ended during the run", at: 5 },
  ]);
  for (const record of [null, {}, { helpersMissing: "x" }, { helpersMissing: [{ model: "a/b", why: "constructor" }] }]) assert.deepEqual(missingHelpersOf(record), []);
});

test("the preview says what a start would go without", () => {
  for (const why of MISSING_HELPER_WHY) {
    assert.equal(typeof missingHelpersOf({ helpersMissing: [{ model: "a/b", why }] })[0].why, "string", why);
    assert.equal(withoutText([{ model: "a/b", why }]) !== "", why !== "ended", why);
  }
  assert.equal(withoutText([{ model: "a/b", why: "full" }, { model: "c/d", why: "signed-out" }]), "without a/b, since its plan is full, and without c/d, since it is signed out");
  assert.equal(withoutText(undefined), "");
});

test("a person says which helpers a job may go without, or none of them, and taking either away is said", () => {
  const triggersPath = join(tempDir("pd-helpers-"), "triggers.json"), helper = "anthropic/claude-sonnet-5-5";
  const run = { kind: "github", flow: "fix", maxTurns: 20, maxCostUsd: "2.00", provider: "openrouter", model: "qwen/q", models: ["openrouter/qwen/q", helper], auxiliaryModels: [helper] };
  writeFileSync(triggersPath, `${JSON.stringify({ version: 9, triggers: [{ on: { type: "label", any: ["x"] }, run }] }, null, 2)}\n`);
  const forms = createFileFormActions({ paths: { triggersPath } });
  const read = () => JSON.parse(readFileSync(triggersPath, "utf8")).triggers[0];
  const set = (value) => {
    const who = { surface: "console", role: "operator" };
    const got = forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(read()), key: "optionalModels", value }, who);
    assert.equal(got.refusal, undefined, got.refusal);
    assert.equal(forms.apply("trigger-run-set", got, who).ok, true);
    return [got.summary.join(" | "), read().run.optionalModels];
  };
  const [named, kept] = set([helper]);
  assert.match(named, /go on, without anthropic\/claude-sonnet-5-5 while/);
  assert.deepEqual(kept, [helper]);
  const [none, empty] = set([]);
  assert.ok(!none.includes("Helpers:"), none);
  assert.deepEqual(empty, []);
  const [gone, absent] = set(undefined);
  assert.match(gone, /their machine's PI_OPTIONAL_MODELS names/);
  assert.equal(absent, undefined);
});
