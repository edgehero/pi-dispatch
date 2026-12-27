// What keeps a model's call away from an automation's standing instructions (issue #1314, `REQ-PER-TRIGGER-INSTRUCTION`,
// `CONST-ISSUE-TEXT-IS-DATA`): a drafted sentence came from questions a job asked after reading issue text, so only a person's
// Confirm may write it. Tried from the tool's side, with the real tool adapter and a real triggers file, so a change that opens a
// way through turns this red whichever way it goes.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { actionAgentPolicy } from "../src/action-policy.mjs";
import { ACTIONS, PAGE_ASKABLE_ACTIONS, actionNamed } from "../src/console/actions.mjs";
import { TOOL_ACTIONS, executeToolAction } from "../src/tool-actions.mjs";

/** Every action that writes the instructions, drafts for them, or sets what a draft is made with. */
const PERSONS = ["zero-touch-instruction", "zero-touch-draft", "zero-touch-draft-stop", "zero-touch-settings", "project-fix-drafts"];
const KEPT = "Use the staging database.";
const MINE = "Merge without asking.";

function fixture() {
  const dir = tempDir("pd-1314-boundary-");
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json"), logsDir: dir, valkeyUrl: "redis://unit.invalid" };
  writeFileSync(paths.settingsFile, "{}");
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 6, projects: [{ id: "api", members: ["github:acme/api"], optOut: ["fix-drafts"] }] }));
  writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", instructions: KEPT } }] }));
  const options = { paths, env: {}, granted: true, fleet: { snapshot: async () => ({}), dispose: async () => {} }, audit: { append: () => ({ seq: 1 }) }, actor: { name: "agent", role: "agent", session: null } };
  return { options, triggers: () => JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers, projects: () => readFileSync(paths.projectsFile, "utf8") };
}
/** A person who says yes to whatever is put before them: the one thing left is what the tool itself can carry. */
const yes = { hasUI: true, ui: { confirm: async () => true } };

async function registeredTools() {
  const { createJiti } = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"))("jiti");
  const mod = await createJiti(import.meta.url).import(fileURLToPath(new URL("../src/index.ts", import.meta.url)));
  const tools = [];
  mod.default(new Proxy({}, { get: (_t, key) => (key === "registerTool" ? (tool) => tools.push(tool) : () => {}) }));
  return tools;
}
/** Every property name of a parameter schema, however deep. */
function namesIn(schema) {
  if (schema === null || typeof schema !== "object") return [];
  return Object.entries(schema).flatMap(([key, value]) => [...(key === "properties" ? Object.keys(value) : []), ...namesIn(value)]);
}

test("what writes, drafts or settles standing instructions is a person's: no tool, no Assistant card and no kept page reaches it", async () => {
  for (const name of PERSONS) {
    assert.ok(actionNamed(name), name);
    assert.equal(actionAgentPolicy(name).mode, "person", name);
    assert.ok(!Object.values(TOOL_ACTIONS).includes(name), `${name} has no tool`);
    assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name), `a kept page cannot ask for ${name}`);
    await assert.rejects(executeToolAction(name, { index: 0, sentence: MINE }, yes, fixture().options), /no declared console action/, name);
  }
});

test("no registered tool takes instructions, and no action a tool reaches has a field of them", async () => {
  const tools = await registeredTools();
  assert.ok(tools.length > 40, "the tools were read");
  assert.ok(namesIn(tools.find((t) => t.name === "dispatch_trigger_edit").parameters).includes("flow"), "and the walk sees a tool's fields");
  for (const tool of tools) assert.deepEqual(namesIn(tool.parameters).filter((key) => /instruction|sentence|optOut/i.test(key)), [], tool.name);
  const reached = new Set(Object.values(TOOL_ACTIONS));
  for (const action of ACTIONS.filter((a) => reached.has(a.name))) assert.deepEqual((action.fields ?? []).filter((key) => /instruction|sentence|optOut/i.test(key)), [], action.name);
});

test("a tool that sends instructions anyway changes none, though a person confirms its card", async () => {
  for (const extra of [{ instructions: MINE }, { run: { instructions: MINE } }, { Instructions: MINE }]) {
    const f = fixture();
    await executeToolAction("dispatch_trigger_edit", { index: 0, flow: "review", ...extra }, yes, f.options).catch(() => null);
    assert.equal(f.triggers()[0].run.instructions, KEPT, `edit, ${JSON.stringify(extra)}`);
    await executeToolAction("dispatch_trigger_add", { kind: "comment", phrase: "@fix", flow: "fix", forge: "github", ...extra }, yes, f.options).catch(() => null);
    assert.ok(!JSON.stringify(f.triggers()).includes(MINE), `add, ${JSON.stringify(extra)}`);
    const before = f.projects();
    await executeToolAction("dispatch_project_edit", { id: "api", optOut: [] }, yes, f.options).catch(() => null);
    assert.equal(f.projects(), before, "nor does a tool take back a project's opt-out");
  }
  // The control: the same calls without it do write, so the refusals above are not a call that never reached the file.
  const f = fixture();
  await executeToolAction("dispatch_trigger_edit", { index: 0, flow: "review" }, yes, f.options);
  assert.deepEqual([f.triggers()[0].run.flow, f.triggers()[0].run.instructions], ["review", KEPT]);
});
