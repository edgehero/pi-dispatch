// Every path that rewrites triggers.json carries the `residents` block through by value and keeps the file's stamp of
// 14 (issue #1136, INT-RESIDENTS-BLOCK): no console form, model-callable tool or worker path writes the block, and none
// may drop or change it. One test per writer family: the panel's and `/dispatch trigger`'s dialogs, the
// `dispatch_trigger_*` tools, the console's model roles, a trigger's environment, Zero touch's group name and a standing
// answer. The console's own trigger actions are driven in console-actions.test.mjs, the setup wizard's first trigger in
// setup-wizard.test.mjs, and `writeTriggers` and `disarmTrigger` themselves in the worker's triggers-file.test.mjs. Each
// compares the block's whole text, so a reordered, dropped or rewritten key fails, not just a missing one. And no tool
// call may carry the block or a near miss of its name, at any depth.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { withOperatorDiagnosis } from "./helpers/tool-diagnosis.mjs";
import { createModelRoleActions } from "../src/model-role-plans.mjs";
import { createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { applyZeroTouchFilePlan, planZeroTouchName } from "../src/zero-touch-actions.mjs";
import { applyStandingAnswerAdd, planStandingAnswerAdd } from "../src/answerer-actions.mjs";
import { wideningFieldRefusal } from "../src/write-plans.mjs";

const piRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
const { createJiti } = piRequire("jiti");
const jiti = createJiti(import.meta.url);
const indexMod = await jiti.import(fileURLToPath(new URL("../src/index.ts", import.meta.url)));
// Every write below is audited into PI_LOGS_DIR's console-audit chain, so it lands in a directory of its own.
process.env.PI_LOGS_DIR = tempDir("residents-carry-logs-");

/** A block holding both sides and a resident with none, so the whole schema is what has to survive. */
const RESIDENTS = {
  triage: { purpose: "Decides what to queue next", image: `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`, command: "/triage --since 1h", folder: "/srv/triage", worker: "mini2", venue: "local", egress: ["api.github.com"], heartbeat: { missedAfterSeconds: 60 }, models: ["openrouter/nace-ai/drex-max-v2"], dayHoldUsd: "4.00", secrets: { OPENROUTER_API_KEY: "op://ci/openrouter" }, exchange: { with: "labeler", out: "/srv/ex/t2l" } },
  labeler: { purpose: "Labels what triage decides", image: `ghcr.io/acme/labeler@sha256:${"b".repeat(64)}`, command: "/label", folder: "/srv/labeler", worker: "mini2", venue: "podman", memory: "512m", forge: { profile: "acme-labeler-app", host: "github.com" }, exchange: { with: "triage", in: "/srv/ex/t2l" } },
  sweeper: { purpose: "Tidies its own folder", image: `localhost/sweeper:dev@sha256:${"c".repeat(64)}`, command: "/sweep", folder: "/srv/sweeper", worker: "mini3", venue: "local", heartbeat: false, restart: { maxRestarts: 3, withinMinutes: 30 } },
};
const text = (doc) => `${JSON.stringify(doc, null, 2)}\n`;
const comment = (run = {}) => ({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", ...run } });

/** A deployment folder whose triggers file holds the block, stamped 14. */
function seeded(doc = {}) {
  const dir = tempDir("residents-carry-");
  const triggersPath = join(dir, "triggers.json");
  nodeFs.writeFileSync(triggersPath, text({ version: 14, triggers: [comment()], ...doc, residents: RESIDENTS }));
  return { dir, triggersPath, paths: { triggersPath, settingsFile: join(dir, "settings.json"), projectsFile: null, globalPiDir: null } };
}

/** The file after a write: its block is the one it started with, text for text, and its stamp is still 14. */
function carried(triggersPath, label) {
  const after = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8"));
  assert.equal(JSON.stringify(after.residents), JSON.stringify(RESIDENTS), `${label}: the residents block, byte for byte`);
  assert.equal(after.version, 14, `${label}: the stamp`);
  return after;
}

function registeredTools() {
  const tools = [];
  const pi = new Proxy({}, { get: (_t, k) => (k === "registerTool" ? (t) => tools.push(t) : () => {}) });
  indexMod.default(pi);
  return tools;
}
const toolByName = (name) => withOperatorDiagnosis(registeredTools().find((t) => t.name === name));
const toolCtx = () => ({ hasUI: true, ui: { confirm: async () => true } });
function mockUi({ select = [], input = [], confirm = [] } = {}) {
  const sel = [...select];
  const inp = [...input];
  const con = [...confirm];
  return { notes: [], async select() { return sel.shift(); }, async input() { return inp.shift(); }, async confirm() { return con.shift(); }, notify() {} };
}

test("the panel's and /dispatch trigger's add, edit and delete carry the residents block and its stamp (#1136)", async () => {
  const { triggersPath } = seeded();
  await indexMod.handleDashboardAction({ action: "addTrigger" }, { triggersPath }, { ui: mockUi({ select: ["label"], input: ["github", "pi:fix", "frontend-fix"] }) });
  assert.equal(carried(triggersPath, "add").triggers.length, 2);
  await indexMod.handleDashboardAction({ action: "editTrigger", index: 0 }, { triggersPath }, { ui: mockUi({ input: ["review"] }) });
  assert.equal(carried(triggersPath, "edit").triggers[0].run.flow, "review");
  await indexMod.handleDashboardAction({ action: "deleteTrigger", index: 1, confirmed: true }, { triggersPath }, { ui: mockUi() });
  assert.equal(carried(triggersPath, "delete").triggers.length, 1);
});

test("the dispatch_trigger_add and _edit tools carry the residents block and its stamp, and _delete writes nothing (#1136, #1359)", async () => {
  const { triggersPath } = seeded();
  process.env.PI_TRIGGERS_FILE = triggersPath;
  try {
    await toolByName("dispatch_trigger_add").execute("id", { kind: "label", flow: "frontend-fix", labels: ["pi:fix"] }, undefined, undefined, toolCtx());
    assert.equal(carried(triggersPath, "tool add").triggers.length, 2);
    await toolByName("dispatch_trigger_edit").execute("id", { index: 0, flow: "review" }, undefined, undefined, toolCtx());
    assert.equal(carried(triggersPath, "tool edit").triggers[0].run.flow, "review");
    // Issue #1359 row 4: a person deletes an automation on its History tab; the tool says so and leaves the file as it is.
    await assert.rejects(() => toolByName("dispatch_trigger_delete").execute("id", { index: 1 }, undefined, undefined, toolCtx()), /History tab/);
    assert.equal(carried(triggersPath, "tool delete").triggers.length, 2);
  } finally {
    delete process.env.PI_TRIGGERS_FILE;
  }
});

test("the console's model role edit carries the residents block and its stamp, in its preview and its write (#1136)", async () => {
  const { triggersPath, paths } = seeded({ modelRoles: { default: { editor: "openai/old" } }, triggers: [comment({ model: "role:editor" })] });
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  const service = createModelRoleActions({ paths, checkModelsKnown: () => ({ ok: true }), now: () => Date.parse("2026-11-29T12:00:00Z") });
  const operator = { surface: "console", role: "operator" };
  const planned = await service.preview({ scope: "default", role: "editor", model: "openai/new" }, operator);
  assert.ok(planned.plan, JSON.stringify(planned));
  assert.deepEqual(await service.apply(planned, operator), { ok: true });
  assert.equal(carried(triggersPath, "model role").modelRoles.default.editor, "openai/new");
});

test("the console's trigger environment edit carries the residents block and its stamp (#1136)", async () => {
  const { triggersPath, paths, dir } = seeded();
  nodeFs.writeFileSync(paths.settingsFile, "{}");
  // A file stamped 14 is written only where every live host reads 14, so the one live host here says so.
  const readHosts = async () => ({ hosts: [{ name: "mini2", triggersVersion: "14", jobDataVersion: "99" }] });
  const service = createTriggerEnvironmentActions({ paths: { ...paths, globalPiDir: join(dir, "overlay") }, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-haiku-4-5", PI_EGRESS: "0" }, now: () => Date.parse("2026-11-29T12:00:00Z"), deploymentDir: dir, readHosts });
  nodeFs.mkdirSync(join(dir, "overlay"));
  const operator = { surface: "console", role: "operator", name: "ops" };
  const entry = JSON.parse(nodeFs.readFileSync(triggersPath, "utf8")).triggers[0];
  const out = await service.preview({ index: 0, pageDigest: triggerEntryDigest(entry), flow: "review" }, operator);
  assert.ok(out.plan, JSON.stringify(out?.summary ?? out));
  assert.match(out.plan.afterText ?? out.afterText ?? "", /"residents"/, "the preview is the writer's own bytes, the block in them");
  assert.deepEqual(await service.apply(out, operator), { ok: true });
  assert.equal(carried(triggersPath, "environment").triggers[0].run.flow, "review");
});

test("Zero touch's group name carries the residents block and its stamp, in its preview and its write (#1136)", () => {
  const zeroTouch = { capture: true, model: "openai/gpt-5-mini", maxCostUsd: "0.05", confidence: 0.8, names: {} };
  const { triggersPath, paths } = seeded({ zeroTouch });
  const group = "0123456789abcdef0123456789abcdef";
  const planned = planZeroTouchName({ params: { groupId: group, name: "Flaky tests" }, paths });
  assert.ok(planned.plan, JSON.stringify(planned));
  assert.equal(JSON.stringify(JSON.parse(planned.plan.afterText).residents), JSON.stringify(RESIDENTS));
  assert.equal(JSON.parse(planned.plan.afterText).version, 14);
  assert.deepEqual(applyZeroTouchFilePlan({ plan: planned.plan, paths }), { ok: true });
  assert.equal(carried(triggersPath, "zero touch").zeroTouch.names[group], "Flaky tests");
});

test("a standing answer's adoption carries the residents block and its stamp, in its preview and its write (#1136)", () => {
  const { triggersPath, paths } = seeded();
  const planned = planStandingAnswerAdd({ params: { title: "Reviewed convention", text: "Use the existing test helper.", projects: ["api"], repo: "github:acme/api" }, paths });
  assert.ok(planned.plan, JSON.stringify(planned));
  assert.equal(JSON.stringify(JSON.parse(planned.plan.afterText).residents), JSON.stringify(RESIDENTS));
  assert.equal(applyStandingAnswerAdd({ plan: planned.plan, paths }).ok, true);
  assert.equal(carried(triggersPath, "standing answer").standingAnswers.length, 1);
});

test("no tool call may carry the residents block or a near miss of its name, at any depth (#1136)", () => {
  for (const [params, at] of [
    [{ residents: {} }, "residents"],
    [{ run: { residents: { x: {} } } }, "run.residents"],
    [{ trigger: { Residents: [] } }, "trigger.Residents"],
    [{ on: { resident_services: true } }, "on.resident_services"],
    [{ deep: [{ resident: 1 }] }, "deep.0.resident"],
  ]) {
    const refusal = wideningFieldRefusal(params, "dispatch_trigger_add");
    assert.equal(refusal, `dispatch_trigger_add cannot set residents (sent as ${at}): a resident is created or widened by hand in the reviewed triggers file, never by a tool`, at);
  }
  assert.equal(wideningFieldRefusal({ kind: "label", flow: "fix", labels: ["presidents"] }, "dispatch_trigger_add"), null, "a value is not a key");
});
