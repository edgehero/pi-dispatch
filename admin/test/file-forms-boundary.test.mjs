// What keeps a model's call away from the triggers file's person-only forms (issue #1293, PR 7, the owner's decision of
// 2026-12-09: "no agent tool gets any of it"): the planner is reached by the console's own command alone, no tool names
// one of its actions, each action is a person's, and a tool's context does not carry what it needs. Tried from the tool's
// side, with esbuild's own resolution, so a change that opens a way through turns this red whichever way it goes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { PERSON_MODES, actionAgentPolicy } from "../src/action-policy.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { FILE_FORM_ACTION_NAMES } from "../src/console/file-form-actions.mjs";
import { TOOL_ACTIONS } from "../src/tool-actions.mjs";
import * as plans from "../src/write-plans.mjs";

/** Every file a bundle of `entry` reaches, dynamic imports too (trigger-environment-boundary.test.mjs' walk). */
async function reached(entry) {
  const res = await build({
    stdin: { contents: `import ${JSON.stringify(entry)};`, resolveDir: fileURLToPath(new URL("../src/", import.meta.url)), loader: "js" },
    bundle: true, write: false, format: "esm", platform: "node", metafile: true, outfile: "unused.mjs", external: ["bullmq", "ioredis"], logLevel: "silent",
  });
  return Object.keys(res.metafile.inputs);
}
const isPlanner = (file) => file.endsWith("src/file-forms.mjs");

test("the import graph of every tool never reaches the forms' planner, and the walk would see it", async () => {
  for (const entry of ["./tool-actions.mjs", "./index.ts", "./write-plans.mjs", "./console/actions.mjs", "./console/pages.mjs"]) {
    const files = await reached(entry);
    assert.ok(files.length > 1, `${entry}: the walk followed its imports`);
    assert.deepEqual(files.filter(isPlanner), [], entry);
  }
  // The control: the console's own command does reach it.
  assert.ok((await reached("./console/cli.mjs")).some(isPlanner));
  assert.match(readFileSync(new URL("../src/console/cli.mjs", import.meta.url), "utf8"), /const fileForms = m\.fileFormPlans\?\.createFileFormActions\(\{ paths: side\.paths, fs, now \}\) \?\? null;/);
});

test("each form is a person's: no tool names it, its policy is person with no tool, and a tool's context lacks what it needs", () => {
  const named = new Set(Object.values(TOOL_ACTIONS));
  for (const name of FILE_FORM_ACTION_NAMES) {
    assert.ok(!named.has(name), `${name}: no tool reaches it`);
    const policy = actionAgentPolicy(name);
    assert.ok(PERSON_MODES.includes(policy.mode) && policy.mode === "person", `${name}: a person's`);
    assert.deepEqual([...policy.tools], [], `${name}: no tool is named for it`);
    const action = actionNamed(name);
    assert.ok(action, `${name}: in the action table`);
    if (name !== "envelope-rebase") assert.deepEqual([...action.needs], ["fileForms"], `${name}: what only the console's own command wires`);
  }
  // write-plans hands a tool every export: none of these is among them.
  for (const key of Object.keys(plans)) assert.doesNotMatch(key, /fileForm|triggerRunSet|answerRule|watchRule|watchSource|rebase/i, key);
});
