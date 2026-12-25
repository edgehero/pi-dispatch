/** `run.proposeViews` (issue #1328) on the trigger's page: a person sets it, the file takes the version an older release refuses, and it goes back. */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createFileFormActions } from "../src/file-forms.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const WHO = Object.freeze({ surface: "console", role: "operator" });

test("run.proposeViews is a person's key of the trigger's page, widens nothing, needs file version 24 and has a way back", () => {
  const triggersPath = join(tempDir("pd-propose-views-"), "triggers.json");
  writeFileSync(triggersPath, `${JSON.stringify({ version: 1, triggers: [{ on: { type: "label", any: ["pi-fix"] }, run: { kind: "github", flow: "fix" } }] }, null, 2)}\n`);
  const forms = createFileFormActions({ paths: { triggersPath } });
  const read = () => JSON.parse(readFileSync(triggersPath, "utf8"));
  const preview = (value) => forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(read().triggers[0]), key: "proposeViews", value }, WHO);
  assert.ok(preview("yes").refusal, "true or false, by the loader's own rule");
  const out = preview(true);
  assert.equal(out.refusal, undefined, out.refusal);
  assert.ok(!out.summary.some((l) => l.startsWith("This widens")), out.summary.join(" | "));
  assert.match(out.summary.join(" | "), /They need a job image that has the tool; an older image refuses its jobs until it is rebuilt/);
  assert.equal(forms.apply("trigger-run-set", out, WHO).ok, true);
  assert.equal(read().triggers[0].run.proposeViews, true);
  assert.equal(read().version, 24);
  const back = preview(undefined);
  assert.equal(back.refusal, undefined, back.refusal);
  assert.ok(!back.summary.some((l) => l.includes("job image")), "off needs nothing");
  assert.equal(forms.apply("trigger-run-set", back, WHO).ok, true);
  assert.ok(!("proposeViews" in read().triggers[0].run));
});
