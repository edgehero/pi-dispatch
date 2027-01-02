import { withOperatorDiagnosis } from "./helpers/tool-diagnosis.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { tempDir } from "./helpers/temp-dir.mjs";
import { KNOWN_KEYS, writeProjects, writeScopedLimits, writeTriggers } from "../src/read-model.mjs";
import * as plans from "../src/write-plans.mjs";

// The pre-confirm half of every panel and tool write, moved out of index.ts so the operator console (a process that
// never loads pi) refuses with the same words (issue #642). Two things are held here: the module stays pi-free, and
// each plan says exactly what the tool says, refusal and confirm alike, because the tools now run these plans.
const piRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
const { createJiti } = piRequire("jiti");
const indexMod = await createJiti(import.meta.url).import(fileURLToPath(new URL("../src/index.ts", import.meta.url)));
// Every tool write below is audited as the panel; keep those rows out of the account's own logs directory.
process.env.PI_LOGS_DIR = tempDir("pd-642-plans-logs-");

/** Every file a bundle of `entry` reaches, by esbuild's own resolution (insights-assembly.test.mjs' walk). */
async function reached(entry) {
  const res = await build({
    stdin: { contents: `import ${JSON.stringify(entry)};`, resolveDir: fileURLToPath(new URL("../src/", import.meta.url)), loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "node",
    metafile: true,
    outfile: "unused.mjs",
    external: ["bullmq", "ioredis"],
    logLevel: "silent",
  });
  return Object.keys(res.metafile.inputs);
}
const PI_OR_TYPEBOX = /node_modules\/(?:@earendil-works\/pi-coding-agent|typebox)\//;

test("write-plans.mjs and audited-write.mjs reach neither the pi runtime nor typebox, and the walk would see them", async () => {
  for (const entry of ["./write-plans.mjs", "./audited-write.mjs"]) {
    const files = await reached(entry);
    assert.ok(files.length > 1, `${entry}: the walk followed the module's imports`);
    assert.deepEqual(files.filter((f) => PI_OR_TYPEBOX.test(f)), [], entry);
  }
  assert.ok((await reached("./write-plans.mjs")).some((f) => f.endsWith("src/read-model.mjs")));
  // The control: index.ts, which these left, does reach typebox, so a regression that imports it here turns this red.
  assert.ok((await reached("./index.ts")).some((f) => PI_OR_TYPEBOX.test(f)), "the walk finds typebox where it is");
});

function tools() {
  const list = [];
  const pi = new Proxy({}, { get: (_t, k) => (k === "registerTool" ? (t) => list.push(t) : () => {}) });
  indexMod.default(pi);
  return Object.fromEntries(list.map((t) => [t.name, withOperatorDiagnosis(t)]));
}
/** A ctx whose confirm records what it was shown and declines, so a tool shows its confirm and writes nothing. */
function recordingCtx() {
  const shown = [];
  return { shown, ctx: { hasUI: true, ui: { confirm: async (title, message) => { shown.push({ title, message }); return false; } } } };
}
/** What a tool does with `params`: `{ refusal }` (its thrown message) or `{ title, message }` (its confirm). */
async function toolSays(tool, params) {
  const { shown, ctx } = recordingCtx();
  try {
    await tool.execute("id", params, undefined, undefined, ctx);
  } catch (e) {
    return { refusal: e.message };
  }
  if (shown[0]) {
    assert.match(shown[0].message, /\nUndo: .+$/, "the shared action adds its concrete Undo sentence");
    return { ...shown[0], message: shown[0].message.replace(/\nUndo: [\s\S]*$/, "") };
  }
  return {};
}
/** What a plan says, in the same shape. */
function planSays(res) {
  return res.refusal !== undefined ? { refusal: res.refusal } : { title: res.plan.title, message: res.plan.message };
}

function deployment(env = {}) {
  const dir = tempDir("pd-642-plans-");
  const paths = {
    triggersPath: join(dir, "triggers.json"),
    settingsFile: join(dir, "settings.json"),
    pauseWindowsPath: join(dir, "pause-windows.json"),
    scopedLimitsPath: join(dir, "scoped-limits.json"),
    projectsFile: join(dir, "projects.json"),
    envelopeFile: null,
    logsDir: join(dir, "logs"),
    valkeyUrl: "not-a-url",
  };
  writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["bug"] }, run: { kind: "github", flow: "fix" } }] }));
  writeFileSync(paths.pauseWindowsPath, JSON.stringify({ windows: [{ scope: "acme/web", from: "22:00", to: "06:00" }] }));
  writeFileSync(paths.scopedLimitsPath, JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 5 }] }));
  const saved = {};
  const set = { PI_TRIGGERS_FILE: paths.triggersPath, PI_SETTINGS_FILE: paths.settingsFile, PI_PAUSE_WINDOWS_FILE: paths.pauseWindowsPath, PI_SCOPED_LIMITS_FILE: paths.scopedLimitsPath, PI_PROJECTS_FILE: paths.projectsFile, ...env };
  for (const [k, v] of Object.entries(set)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  };
  return { paths, restore };
}

test("each trigger plan says what its tool says: every refusal and the confirm, byte for byte", async () => {
  const t = tools();
  const { paths, restore } = deployment({ PI_BACKENDS: "local" });
  try {
    const env = process.env;
    const addCases = [
      { kind: "label", flow: "fix", labels: ["bug"] },
      { kind: "label", flow: "fix", labels: ["bug"], maxCostUsd: "1" },
      { kind: "label", flow: "fix", labels: ["bug"], run: { max_cost_usd: "1" } },
      { kind: "label", flow: "fix", labels: ["bug"], backend: "podman" },
      { kind: "label", flow: "fix", labels: ["bug"], provider: "anthropic" },
      { kind: "cron", flow: "fix", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", maxTurns: 0 },
      { kind: "cron", flow: "fix", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", maxTurns: "none" },
      { kind: "label", flow: "fix", labels: ["bug"], maxTurns: "none" },
      { kind: "label", flow: "fix", labels: ["bug"], maxTurns: "None" },
      { kind: "label", flow: "fix", labels: ["bug"], maxCostUsd: "none" },
      { kind: "telepathy", flow: "fix" },
      { kind: "label", flow: "fix", labels: ["bug"], progress: true, statusComment: true },
      { kind: "cron", flow: "fix", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", statusComment: true },
      { kind: "label", flow: "fix", labels: ["bug"], recover: true },
      { kind: "cron", flow: "fix", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", recover: true },
      { kind: "label", flow: "fix", labels: ["bug"], steer: true },
      { kind: "cron", flow: "fix", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", steer: true },
      { kind: "label", flow: "fix", labels: ["bug"], steer: "yes" },
      // Issue #737: a field the kind does not take is refused by name, a field the pull_request arm used to drop
      // (`repository`) among them, and reviewState is carried into the confirm's entry.
      { kind: "label", flow: "fix", labels: ["bug"], colour: "red" },
      { kind: "pull_request", flow: "fix", action: ["opened"], repository: "web" },
      { kind: "pull_request", flow: "fix", action: ["review_submitted"], reviewState: ["approved"] },
    ];
    for (const params of addCases) {
      assert.deepEqual(planSays(plans.planTriggerAdd({ params, paths, env })), await toolSays(t.dispatch_trigger_add, params), JSON.stringify(params));
    }
    const editCases = [{ index: 0, flow: "review", maxTurns: 17 }, { index: 0, flow: "review", maxTurns: 0 }, { index: 0, flow: "review", maxTurns: 1.5 }, { index: 0, flow: "review" }, { index: 0, flow: "review", backend: "local", model: "m1", provider: "openai" }, { index: 3, flow: "x" }, { index: 0, flow: "  " }, { index: 0, flow: "x", backend: "vapour" }, { index: 0, flow: "x", models: ["a/b"] }, { index: 0, flow: "x", progress: true, statusComment: false }, { index: 0, flow: "x", recover: true }, { index: 0, flow: "x", recover: "yes" }, { index: 0, flow: "x", steer: true }, { index: 0, flow: "x", steer: "yes" }];
    for (const params of editCases) {
      assert.deepEqual(planSays(plans.planTriggerEdit({ params, paths, env })), await toolSays(t.dispatch_trigger_edit, params), JSON.stringify(params));
    }
    // Issue #1359 row 4: the tool deletes nothing; a person deletes an automation on its History tab, and the tool says so.
    for (const index of [0, 9]) assert.match((await toolSays(t.dispatch_trigger_delete, { index })).refusal, /^trigger-delete is person: A person deletes an automation on its History tab/);
    // Under an EMPTY blessed set, refused too (#227).
    assert.equal(plans.planTriggerAdd({ params: { kind: "label", flow: "f", labels: ["b"], backend: "local" }, paths, env: { PI_BACKENDS: "vapour" } }).refusal, "this deployment blesses no backends, so run.backend cannot be set (see PI_BACKENDS)");
  } finally {
    restore();
  }
});

/** The keys `buildTriggerEntry`'s arm for `kind` reads from its field bag, through a recording Proxy that answers `value(key)`. */
function armReads(kind, value) {
  const reads = new Set();
  const f = new Proxy({}, { get: (_t, k) => (typeof k === "string" ? (reads.add(k), value(k)) : undefined) });
  plans.buildTriggerEntry(kind, f);
  return reads;
}

// Issue #737: the add takes exactly what each arm reads, so a field it would drop in silence is refused instead.
test("TRIGGER_ADD_FIELDS is each buildTriggerEntry arm's own reads plus kind, derived through a Proxy, both ways", () => {
  assert.deepEqual(Object.keys(plans.TRIGGER_ADD_FIELDS).sort(), ["comment", "cron", "issue", "label", "pull_request"], "one list per kind the arms build");
  for (const [kind, takes] of Object.entries(plans.TRIGGER_ADD_FIELDS)) {
    assert.ok(Object.isFrozen(takes), `${kind}: frozen`);
    // Every key unset (a `??` reads its right side), then every key set (a branch taken only on a value): the union is
    // every key the arm can read.
    const reads = new Set([...armReads(kind, () => undefined), ...armReads(kind, () => "x"), ...armReads(kind, () => ["x"])]);
    assert.deepEqual([...reads, "kind"].sort(), [...takes].sort(), `${kind}: the table is what the arm reads`);
  }
  // The finding the derivation made visible: a pull request names its own repository, so its arm never read one.
  assert.ok(!plans.TRIGGER_ADD_FIELDS.pull_request.includes("repository") && !plans.TRIGGER_ADD_FIELDS.issue.includes("repository"));
  assert.ok(plans.TRIGGER_ADD_FIELDS.pull_request.includes("reviewState"), "reviewState is carried");
});

test("the trigger add judges, in order, the tool-proof fields, the kind, then any field the kind does not take, by name and never its value", () => {
  const { paths, restore } = deployment({ PI_BACKENDS: "local" });
  try {
    const env = process.env;
    const say = (params) => plans.planTriggerAdd({ params, paths, env }).refusal ?? null;
    const label = { kind: "label", flow: "fix", labels: ["bug"] };
    // The widening sweep stays first: a near miss of a cap is refused as the widening it is.
    assert.match(say({ ...label, run: { maxCostUsd: "9" }, colour: "red" }), /^dispatch_trigger_add cannot set run\.maxCostUsd/);
    // The kind before its fields (the fields depend on it).
    // The kinds it takes are named; the kind it was sent never is (issue #737: a caller's bytes stay out of the sentence).
    const kinds = "unknown trigger kind: kind must be one of cron, label, comment, pull_request, issue";
    assert.equal(say({ kind: "telepathy", flow: "fix", colour: "red" }), kinds);
    assert.equal(say({ flow: "fix" }), kinds);
    assert.equal(say({ kind: "__proto__", flow: "fix" }), kinds);
    assert.equal(say({ kind: "<img src=x>kind-canary", flow: "fix" }), kinds);
    // A field before every other judgement (here, a backend this deployment does not bless).
    assert.match(say({ ...label, backend: "vapour", colour: "red" }), /^dispatch_trigger_add does not take colour for a label trigger; it takes kind, flow, /);
    // A nested object that is not tool-proof is not taken either: the add writes no `run` or `on` of the caller's.
    assert.match(say({ ...label, run: { flow: "x" } }), /^dispatch_trigger_add does not take run for a label trigger/);
    // A key that is not a plain identifier is never printed, nor is any value.
    for (const key of ["a b", "x".repeat(41), "__proto__", "c\u202eolour", "<img>"]) {
      const got = say(JSON.parse(JSON.stringify({ ...label, [key]: "value-canary" })));
      assert.ok(got.startsWith("dispatch_trigger_add does not take a field it was sent for a label trigger; it takes "), `${JSON.stringify(key)}: ${got}`);
      assert.ok(!got.includes("value-canary") && !got.includes(key), `${JSON.stringify(key)} is not echoed`);
    }
    // Each kind's own list: a cron field on a comment trigger, a comment field on a cron trigger.
    assert.match(say({ kind: "comment", flow: "fix", phrase: "@pi", task: "t" }), /^dispatch_trigger_add does not take task for a comment trigger; it takes kind, phrase, flow, forge, repository, backend, model, provider, maxTurns, memory, cpus, progress, statusComment, recover, steer\. Nothing was changed$/);
    assert.match(say({ kind: "cron", flow: "fix", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", phrase: "@pi" }), /does not take phrase for a cron trigger/);
    // A caller names itself (`tool`): the console's trigger form passes "this form" (console-actions.test.mjs holds that
    // it does), so a person there is never told a pi tool's name. And a key with no value was not sent.
    assert.match(plans.planTriggerAdd({ params: { ...label, colour: 1 }, paths, env, tool: "this form" }).refusal, /^this form does not take colour/);
    assert.equal(say({ ...label, colour: undefined }), null, "an undefined value is a field not sent");
  } finally {
    restore();
  }
});

// Issue #737: the description has offered reviewState since #66; the arm dropped it until now.
test("reviewState rides a pull_request add as sent, after action, and the loader judges it at the write", () => {
  const { paths, restore } = deployment();
  try {
    const env = {};
    const pr = { kind: "pull_request", flow: "fix", action: ["review_submitted"] };
    const entry = plans.planTriggerAdd({ params: { ...pr, reviewState: ["approved", "commented"] }, paths, env }).plan.entry;
    assert.deepEqual(Object.keys(entry.on), ["type", "action", "reviewState"], "the loader's own key order");
    assert.deepEqual(entry.on.reviewState, ["approved", "commented"]);
    assert.ok(!("reviewState" in plans.planTriggerAdd({ params: pr, paths, env }).plan.entry.on), "absent, no key: an entry that names none is byte-identical");
    const write = (params) => writeTriggers({ triggersPath: paths.triggersPath, mutate: plans.planTriggerAdd({ params, paths, env }).plan.mutate, expect: null });
    const before = readFileSync(paths.triggersPath, "utf8");
    // The loader's own refusals, by name: another forge, an action it cannot narrow, a verdict it does not know, a non-list.
    assert.match(write({ ...pr, forge: "gitlab", action: ["approved"], reviewState: ["approved"] }).invalid, /on\.reviewState is github-only/);
    assert.match(write({ ...pr, action: ["opened"], reviewState: ["approved"] }).invalid, /on\.reviewState requires on\.action to include "review_submitted"/);
    assert.match(write({ ...pr, reviewState: ["lgtm"] }).invalid, /on\.reviewState has an unsupported review state "lgtm"/);
    assert.match(write({ ...pr, reviewState: "approved" }).invalid, /on\.reviewState must be a non-empty array/, "a value that is not a list is passed through to be refused, never dropped");
    assert.equal(readFileSync(paths.triggersPath, "utf8"), before, "no refused write touched the file");
    assert.ok(write({ ...pr, reviewState: ["changes_requested"] }).ok);
    assert.deepEqual(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[1].on.reviewState, ["changes_requested"]);
  } finally {
    restore();
  }
});

test("a trigger plan's mutate and expect drive the read-model funnel to the entry the confirm showed", () => {
  const { paths, restore } = deployment();
  try {
    const add = plans.planTriggerAdd({ params: { kind: "comment", flow: "fix", phrase: "@pi" }, paths, env: {} }).plan;
    assert.deepEqual(add.summary, add.message.split("\n"));
    assert.equal(add.target, paths.triggersPath);
    assert.deepEqual(add.expect, [{ path: paths.triggersPath, text: readFileSync(paths.triggersPath, "utf8") }], "the file as the plan was built from it");
    const res = writeTriggers({ triggersPath: paths.triggersPath, mutate: add.mutate });
    assert.ok(res.ok, JSON.stringify(res));
    assert.deepEqual(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[1], add.entry);
    const edit = plans.planTriggerEdit({ params: { index: 1, flow: "review" }, paths, env: {} }).plan;
    // The change in words (issue #737): "to", never an arrow; the console draws the same pairs in bold.
    assert.equal(edit.message, "trigger #2 (comment) flow: fix to review");
    assert.deepEqual([edit.row, edit.type, edit.changes], ["trigger #2", "comment", [["flow", "fix", "review"]]]);
    assert.equal(plans.changeText(edit.changes), "flow: fix to review");
    // The console's surface names the row by its index; the tool's counts from 1.
    const consoleEdit = plans.planTriggerEdit({ params: { index: 1, flow: "review" }, paths, env: {}, surface: "console" }).plan;
    assert.deepEqual([consoleEdit.title, consoleEdit.message], ["Edit trigger row 2", "trigger row 2 (comment) flow: fix to review"]);
    assert.deepEqual([plans.planTriggerDelete({ index: 1, paths }).plan.title, plans.planTriggerDelete({ index: 1, paths, surface: "console" }).plan.title], ["Delete trigger #2", "Delete trigger row 2"]);
    // A venue the edit sets is a pair of its own, after the flow: the pi panel's confirm and the console's
    // bar both say it, and the write sets it.
    const venue = plans.planTriggerEdit({ params: { index: 0, flow: "review", backend: "local" }, paths, env: { PI_BACKENDS: "local" } }).plan;
    assert.deepEqual([venue.message, venue.changes], ["trigger #1 (label) flow: fix to review, backend: - to local", [["flow", "fix", "review"], ["backend", "-", "local"]]]);
    // A delete names its row as the edit does, in words.
    assert.equal(plans.planTriggerDelete({ index: 1, paths }).plan.message, "Remove trigger #2 (comment) flow: fix");
    writeTriggers({ triggersPath: paths.triggersPath, mutate: edit.mutate });
    assert.equal(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[1].run.flow, "review");
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: venue.mutate }).ok);
    assert.equal(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[0].run.backend, "local");
  } finally {
    restore();
  }
});

test("run.progress and run.statusComment (issue #644): carried only as booleans, judged by the loader before the confirm, merged only when sent", () => {
  const { paths, restore } = deployment();
  try {
    // The add: carried on every webhook kind and on cron, each only when a boolean, so an entry naming neither is unchanged.
    for (const kind of ["label", "comment", "pull_request", "issue"]) {
      const entry = plans.buildTriggerEntry(kind, { flow: "fix", labels: ["bug"], phrase: "@pi", action: ["opened"], progress: true, statusComment: false });
      assert.equal(entry.run.progress, true, kind);
      assert.equal(entry.run.statusComment, false, kind);
      const plain = plans.buildTriggerEntry(kind, { flow: "fix", labels: ["bug"], phrase: "@pi", action: ["opened"] });
      assert.equal("progress" in plain.run, false, kind);
      assert.equal("statusComment" in plain.run, false, kind);
    }
    assert.equal(plans.buildTriggerEntry("cron", { id: "n", pattern: "0 3 * * *", folder: "/srv", flow: "f", task: "t", progress: true }).run.progress, true);
    // A non-boolean, and a status comment on cron, refused with the loader's own words before the operator is asked.
    assert.match(plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["bug"], progress: "yes" }, paths, env: {} }).refusal, /run\.progress must be true or false/);
    assert.match(plans.planTriggerAdd({ params: { kind: "cron", flow: "f", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", statusComment: true }, paths, env: {} }).refusal, /run\.statusComment is only available on a forge trigger/);
    const add = plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["go"], progress: true, statusComment: true }, paths, env: {} }).plan;
    assert.match(add.message, /"progress":true,"statusComment":true/, "the confirm shows what is armed");
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: add.mutate }).ok);
    // The edit: merged only when sent, the before and after on the confirm, and refused on cron by the entry's own type.
    const edit = plans.planTriggerEdit({ params: { index: 0, flow: "fix", statusComment: true }, paths, env: {} }).plan;
    assert.equal(edit.message, "trigger #1 (label) flow: fix to fix, statusComment: - to true");
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: edit.mutate }).ok);
    const after = JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers;
    assert.deepEqual(after[0].run, { kind: "github", flow: "fix", statusComment: true });
    assert.equal(after[1].run.progress, true);
    const flowOnly = plans.planTriggerEdit({ params: { index: 1, flow: "review" }, paths, env: {} }).plan;
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: flowOnly.mutate }).ok);
    assert.deepEqual(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[1].run, { kind: "github", flow: "review", progress: true, statusComment: true, secretBundle: false }, "an edit that sends neither keeps both (and the add tool's bundle opt-out, #704)");
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv", flow: "f", task: "t" } }] }));
    assert.match(plans.planTriggerEdit({ params: { index: 0, flow: "f", statusComment: true }, paths, env: {} }).refusal, /run\.statusComment is only available on a forge trigger/);
    assert.equal(plans.planTriggerEdit({ params: { index: 0, flow: "f", progress: true }, paths, env: {} }).plan.message, "trigger #1 (cron) flow: f to f, progress: - to true");
  } finally {
    restore();
  }
});

test("run.recover (issue #645): carried only as a boolean, refused on cron and beside a command by the loader before the confirm, merged only when sent", () => {
  const { paths, restore } = deployment();
  try {
    for (const kind of ["label", "comment", "pull_request", "issue"]) {
      assert.equal(plans.buildTriggerEntry(kind, { flow: "fix", labels: ["bug"], phrase: "@pi", action: ["opened"], recover: true }).run.recover, true, kind);
      assert.equal(plans.buildTriggerEntry(kind, { flow: "fix", labels: ["bug"], phrase: "@pi", action: ["opened"], recover: false }).run.recover, false, kind);
      assert.equal("recover" in plans.buildTriggerEntry(kind, { flow: "fix", labels: ["bug"], phrase: "@pi", action: ["opened"], recover: "yes" }).run, false, `${kind}: only a boolean is carried`);
      assert.equal("recover" in plans.buildTriggerEntry(kind, { flow: "fix", labels: ["bug"], phrase: "@pi", action: ["opened"] }).run, false, kind);
    }
    assert.match(plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["bug"], recover: "yes" }, paths, env: {} }).refusal, /run\.recover must be true or false/);
    assert.match(plans.planTriggerAdd({ params: { kind: "cron", flow: "f", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", recover: true }, paths, env: {} }).refusal, /run\.recover is only available on a forge trigger/);
    const add = plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["go"], recover: true }, paths, env: {} }).plan;
    assert.match(add.message, /"recover":true/, "the confirm shows what is armed");
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: add.mutate }).ok);
    const edit = plans.planTriggerEdit({ params: { index: 0, flow: "fix", recover: true }, paths, env: {} }).plan;
    assert.equal(edit.message, "trigger #1 (label) flow: fix to fix, recover: - to true");
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: edit.mutate }).ok);
    assert.deepEqual(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[0].run, { kind: "github", flow: "fix", recover: true });
    const flowOnly = plans.planTriggerEdit({ params: { index: 1, flow: "review" }, paths, env: {} }).plan;
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: flowOnly.mutate }).ok);
    assert.equal(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[1].run.recover, true, "an edit that does not send it keeps it");
    // Judged against the entry's own type and its own command, so neither refusal reaches the operator's confirm.
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [
      { on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv", flow: "f", task: "t" } },
      { on: { type: "label", any: ["go"] }, run: { kind: "github", command: "wf run" } },
    ] }));
    assert.match(plans.planTriggerEdit({ params: { index: 0, flow: "f", recover: true }, paths, env: {} }).refusal, /run\.recover is only available on a forge trigger/);
    assert.match(plans.planTriggerEdit({ params: { index: 1, flow: "f", recover: true }, paths, env: {} }).refusal, /run\.recover cannot be set beside run\.command/);
    assert.equal(plans.planTriggerEdit({ params: { index: 0, flow: "f", recover: false }, paths, env: {} }).plan.message, "trigger #1 (cron) flow: f to f, recover: - to false");
  } finally {
    restore();
  }
});

test("run.steer (issue #646): carried only as a boolean, allowed on cron, refused beside a command by the loader before the confirm, merged only when sent", () => {
  const { paths, restore } = deployment();
  try {
    for (const kind of ["label", "comment", "pull_request", "issue", "cron"]) {
      const f = { flow: "fix", labels: ["bug"], phrase: "@pi", action: ["opened"], id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t" };
      assert.equal(plans.buildTriggerEntry(kind, { ...f, steer: true }).run.steer, true, kind);
      assert.equal(plans.buildTriggerEntry(kind, { ...f, steer: false }).run.steer, false, kind);
      assert.equal("steer" in plans.buildTriggerEntry(kind, { ...f, steer: "yes" }).run, false, `${kind}: only a boolean is carried`);
      assert.equal("steer" in plans.buildTriggerEntry(kind, f).run, false, kind);
    }
    assert.match(plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["bug"], steer: "yes" }, paths, env: {} }).refusal, /run\.steer must be true or false/);
    const cron = plans.planTriggerAdd({ params: { kind: "cron", flow: "f", id: "n", pattern: "0 3 * * *", folder: "/srv", task: "t", steer: true }, paths, env: {} });
    assert.equal(cron.refusal, undefined, "allowed on cron, unlike recover");
    assert.match(cron.plan.message, /"steer":true/);
    const add = plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["go"], steer: true }, paths, env: {} }).plan;
    assert.match(add.message, /"steer":true/, "the confirm shows what is armed");
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: add.mutate }).ok);
    const edit = plans.planTriggerEdit({ params: { index: 0, flow: "fix", steer: true }, paths, env: {} }).plan;
    assert.equal(edit.message, "trigger #1 (label) flow: fix to fix, steer: - to true");
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: edit.mutate }).ok);
    assert.deepEqual(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[0].run, { kind: "github", flow: "fix", steer: true });
    const flowOnly = plans.planTriggerEdit({ params: { index: 1, flow: "review" }, paths, env: {} }).plan;
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: flowOnly.mutate }).ok);
    assert.equal(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[1].run.steer, true, "an edit that does not send it keeps it");
    // Judged against the entry's own command, so the refusal never reaches the operator's confirm; cron is allowed.
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [
      { on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv", flow: "f", task: "t" } },
      { on: { type: "label", any: ["go"] }, run: { kind: "github", command: "wf run" } },
    ] }));
    assert.equal(plans.planTriggerEdit({ params: { index: 0, flow: "f", steer: true }, paths, env: {} }).plan.message, "trigger #1 (cron) flow: f to f, steer: - to true");
    assert.match(plans.planTriggerEdit({ params: { index: 1, flow: "f", steer: true }, paths, env: {} }).refusal, /run\.steer cannot be set beside run\.command/);
  } finally {
    restore();
  }
});

test("the settings plans: the tool surface says what dispatch_set says, the command surface what /dispatch set says", async () => {
  const t = tools();
  const { paths, restore } = deployment();
  try {
    const env = process.env;
    for (const params of [{ key: "dailyCap", value: "7" }, { key: "nope", value: "1" }, { key: "dailyCostUsd", value: "1e3" }, { key: "dailyCap" }, { key: "model", value: " " }]) {
      assert.deepEqual(planSays(plans.planSettingChange({ key: params.key, value: params.value, paths, env })), await toolSays(t.dispatch_set, params), JSON.stringify(params));
    }
    assert.equal(plans.planSettingSet({ key: "nope", value: "1", paths, env }).refusal, "unknown key 'nope'. valid keys: " + plans.planSettingSet({ key: "nope", value: "1", paths, env }).refusal.split("valid keys: ")[1]);
    assert.match(plans.planSettingSet({ key: "nope", valueTokens: ["1"], paths, env, surface: "command" }).refusal, /^set: unknown key 'nope'\. valid keys: /);
    assert.match(plans.planSettingUnset({ key: "nope", paths, env, surface: "command" }).refusal, /^unset: unknown key 'nope'\. valid keys: /);
    assert.equal(plans.planSettingSet({ key: "model", valueTokens: ["a", "b"], paths, env, surface: "command" }).refusal, "set: model takes exactly one value");
    const set = plans.planSettingSet({ key: "dailyCap", value: "7", paths, env }).plan;
    assert.deepEqual(set.mutate({ model: "m" }), { model: "m", dailyCap: 7 });
    // The change in words, before and after (issue #737), and as the pair the console draws in bold.
    assert.deepEqual([set.message, set.changes], ["dailyCap: (unset) to 7", [["dailyCap", "(unset)", "7"]]]);
    assert.equal(set.unset, false);
    const unset = plans.planSettingUnset({ key: "model", paths, env }).plan;
    assert.deepEqual(unset.mutate({ model: "m", dailyCap: 7 }), { dailyCap: 7 });
    const dollar = plans.planSettingSet({ key: "dailyCostUsd", valueTokens: ["2.50"], paths, env, shown: { deploymentDir: "/d" }, surface: "command" }).plan;
    assert.deepEqual(dollar.mutate({}), { dailyCostUsd: "2.50" }, "a dollar key keeps the typed text");
    assert.deepEqual(dollar.writeArgs, { dollarEnv: env, deploymentDir: "/d" }, "and its write warns over the merged values");
    // An invalid file is refused on the tool surface BEFORE the confirm.
    writeFileSync(paths.settingsFile, "{ not json");
    assert.deepEqual(planSays(plans.planSettingChange({ key: "dailyCap", value: "3", paths, env })), await toolSays(t.dispatch_set, { key: "dailyCap", value: "3" }));
    assert.match(plans.planSettingChange({ key: "dailyCap", value: "3", paths, env }).refusal, /^rejected: the settings file is invalid/);
  } finally {
    restore();
  }
});

test("the pause-window and scoped-limit plans say what their tools say", async () => {
  const t = tools();
  const { paths, restore } = deployment();
  try {
    const env = process.env;
    const fields = { scope: "*", from: "01:00", to: "02:00", days: ["mon"] };
    assert.deepEqual(planSays(plans.planPauseWindowAdd({ fields, paths })), await toolSays(t.dispatch_pause_add, fields));
    for (const p of [{ index: 0, to: "07:00" }, { index: 4 }]) assert.deepEqual(planSays(plans.planPauseWindowEdit({ index: p.index, fields: p, paths })), await toolSays(t.dispatch_pause_edit, p), JSON.stringify(p));
    for (const index of [0, 4]) assert.deepEqual(planSays(plans.planPauseWindowDelete({ index, paths })), await toolSays(t.dispatch_pause_delete, { index }));
    for (const p of [{ scope: "acme/api", day: 3 }, { scope: "acme/api" }, { scope: "acme/api", dayUsd: "1e-9" }, { scope: "acme/api", memory: "12q" }]) {
      assert.deepEqual(planSays(plans.planLimitAdd({ params: p, paths, env })), await toolSays(t.dispatch_limit_add, p), JSON.stringify(p));
    }
    for (const p of [{ index: 0, week: 9 }, { index: 0, scope: "github:acme/web" }, { index: 2, day: 1 }, { index: 0, weekUsd: "x" }]) {
      assert.deepEqual(planSays(plans.planLimitEdit({ params: p, paths, env })), await toolSays(t.dispatch_limit_edit, p), JSON.stringify(p));
    }
    for (const index of [0, 5]) assert.deepEqual(planSays(plans.planLimitDelete({ index, paths, env })), await toolSays(t.dispatch_limit_delete, { index }));
    // An edit says its row before and after in words, never an arrow (issue #737); the console's surface by index.
    assert.equal(plans.planLimitEdit({ params: { index: 0, week: 9 }, paths, env }).plan.message, 'scoped limit #1:\n{"scope":"acme/web","day":5}\nto {"scope":"acme/web","day":5,"week":9}');
    assert.equal(plans.planLimitEdit({ params: { index: 0, week: 9 }, paths, env, surface: "console" }).plan.title, "Edit scoped limit row 1");
    assert.equal(plans.planPauseWindowEdit({ index: 0, fields: { to: "07:00" }, paths }).plan.message, 'pause window #1:\n{"scope":"acme/web","from":"22:00","to":"06:00","tz":"UTC"}\nto {"scope":"acme/web","from":"22:00","to":"07:00","tz":"UTC"}');
    assert.match(plans.planLimitEdit({ params: { index: 0, scope: "github:acme/web" }, paths, env }).plan.message, /starts a new count under a new key/);
    // The plan's writeArgs ARE the funnel's arguments, expect included: a concurrent change after the plan refuses.
    const add = plans.planLimitAdd({ params: { scope: "acme/api", day: 3 }, paths, env }).plan;
    writeFileSync(paths.scopedLimitsPath, JSON.stringify({ version: 1, limits: [] }));
    assert.ok(writeScopedLimits(add.writeArgs).invalid, "the file changed after the plan, so the write refuses");
    const fresh = plans.planLimitAdd({ params: { scope: "acme/api", day: 3 }, paths, env }).plan;
    assert.ok(writeScopedLimits(fresh.writeArgs).ok);
    assert.deepEqual(JSON.parse(readFileSync(paths.scopedLimitsPath, "utf8")).limits, [{ scope: "acme/api", day: 3 }]);
  } finally {
    restore();
  }
});

test("the project, envelope, secret-profile and priorities plans", async () => {
  const t = tools();
  const { paths, restore } = deployment();
  try {
    const env = process.env;
    // No projects file yet: the add plans through the parser; edit and delete name the missing id as the tools do.
    for (const p of [{ id: "web", members: ["github:acme/web"] }, { id: "BAD", members: ["github:acme/web"] }, { id: "web", members: ["acme/web"] }]) {
      assert.deepEqual(planSays(plans.planProjectAdd({ params: p, paths, env })), await toolSays(t.dispatch_project_add, p), JSON.stringify(p));
    }
    assert.deepEqual(planSays(plans.planProjectEdit({ params: { id: "web", name: "W" }, paths, env })), await toolSays(t.dispatch_project_edit, { id: "web", name: "W" }));
    assert.deepEqual(planSays(plans.planProjectDelete({ id: "web", paths, env })), await toolSays(t.dispatch_project_delete, { id: "web" }));
    assert.deepEqual(planSays(plans.planEnvelope({ params: {}, paths, env })), await toolSays(t.dispatch_envelope_set, {}));
    // Secret profiles: the command's own sentences.
    assert.match(plans.planSecretProfileAdd({ name: "pro,d", path: "/x", profiles: {}, settingsFile: "/s" }).refusal, /^a profile name may use letters, digits, dot, dash and underscore only \u2014 PI_SECRET_PROFILES/);
    assert.equal(plans.planSecretProfileAdd({ name: "prod", path: "rel/x", profiles: {}, settingsFile: "/s" }).refusal, "the resolver needs an absolute path: a service manager's working directory is not your shell's");
    const add = plans.planSecretProfileAdd({ name: "prod", path: "/opt/r.sh", profiles: { dev: "/opt/d.sh" }, settingsFile: "/s/settings.json" }).plan;
    assert.equal(add.title, "Declare a secret resolver");
    assert.match(add.message, /^\/s\/settings\.json gets:\n\{\n {2}"secretProfiles": \{\n {4}"dev": "\/opt\/d\.sh",\n {4}"prod": "\/opt\/r\.sh"/);
    assert.deepEqual(add.mutate({ model: "m" }), { model: "m", secretProfiles: { dev: "/opt/d.sh", prod: "/opt/r.sh" } });
    assert.equal(plans.planSecretProfileRemove({ name: "gone", profiles: {}, settingsFile: "/s" }).refusal, "no such profile. No resolver profiles are declared in the settings overlay.");
    assert.deepEqual(plans.planSecretProfileRemove({ name: "dev", profiles: { dev: "/d", x: "/x" }, settingsFile: "/s" }).plan.mutate({}), { secretProfiles: { x: "/x" } });
    // Bundle resolvers (issue #704): the validator's `{ path, format }` shape, a replace said, and the stranded bundles named.
    const badd = plans.planSecretBundleAdd({ name: "op-shop", path: "/opt/b2.mjs", format: "dotenv", bundles: { "op-shop": { path: "/opt/b.mjs", format: "json" } }, settingsFile: "/s/settings.json" }).plan;
    assert.equal(badd.title, "Declare a secret bundle resolver");
    assert.deepEqual(badd.mutate({ secretProfiles: { a: "/a" } }), { secretProfiles: { a: "/a" }, secretBundles: { "op-shop": { path: "/opt/b2.mjs", format: "dotenv" } } });
    // Sentence case, no all-caps (issue #737): the console's bar shows this text too.
    assert.match(badd.message, /\n\nThis replaces the current resolver, op-shop: \/opt\/b\.mjs \(json\)\n\nThe worker executes/);
    assert.match(badd.message, /The worker executes this script, as the account it runs as, once per job start of every project a bundle in triggers\.json binds to it, and hands that job every variable it prints \(dotenv\)/);
    assert.match(plans.planSecretProfileAdd({ name: "dev", path: "/opt/d2.sh", profiles: { dev: "/opt/d.sh" }, settingsFile: "/s" }).plan.message, /\n\nThis replaces the current resolver, dev: \/opt\/d\.sh\n\nThe worker executes this script/);
    assert.equal(plans.planSecretProfileRemove({ name: "dev", profiles: { dev: "/d" }, settingsFile: "/s" }).plan.message, "dev: /d\n\nEvery trigger naming it is refused before spend after this, rather than running without its secrets. The triggers file could not be read, so its users cannot be named.\nThe resolver script stays on disk; only the declaration goes.");
    for (const plan of [badd, add]) assert.doesNotMatch(plan.message, /\b(?:REPLACES|EXECUTES|EVERY|PRE-SPEND|AMBIGUOUS|ABSOLUTE)\b/);
    const brm = plans.planSecretBundleRemove({ name: "op-shop", bundles: { "op-shop": { path: "/opt/b.mjs", format: "json" } }, bound: ["shop", "web"], settingsFile: "/s" }).plan;
    assert.deepEqual(brm.mutate({}), { secretBundles: {} });
    assert.match(brm.message, /The jobs of bundles shop, web are refused pre-spend .*, or on a multi-host worker's shared queue held for a host that declares it/);
    const one = { "op-shop": { path: "/b", format: "json" } };
    assert.match(plans.planSecretBundleRemove({ name: "op-shop", bundles: one, bound: null, settingsFile: "/s" }).plan.message, /The triggers file could not be read, so the jobs of any bundle naming it are refused/);
    assert.match(plans.planSecretBundleRemove({ name: "op-shop", bundles: one, bound: [], settingsFile: "/s" }).plan.message, /No bundle in triggers\.json names it, so no project's jobs depend on it\.\nThe resolver script stays on disk; only the declaration goes\.$/);
    assert.match(plans.planSecretBundleRemove({ name: "op-shop", bundles: one, bound: ["shop"], envBundles: { "op-shop": { path: "/e", format: "json" } }, settingsFile: "/s" }).plan.message, /PI_SECRET_BUNDLES also declares op-shop, so removing it here resolves the ambiguity/);
    // Any colliding name makes EVERY bundle ambiguous (mergeSecretProfiles), so another collision left keeps it so.
    const two = { "op-shop": { path: "/b", format: "json" }, "op-web": { path: "/w", format: "json" } };
    const env2 = { "op-shop": { path: "/e", format: "json" }, "op-web": { path: "/f", format: "json" } };
    assert.match(plans.planSecretBundleRemove({ name: "op-shop", bundles: two, bound: [], envBundles: env2, settingsFile: "/s" }).plan.message, /so this removes one collision\. Still ambiguous after this: op-web also collides with PI_SECRET_BUNDLES/);
    assert.match(plans.planSecretBundleRemove({ name: "op-shop", bundles: two, bound: [], envBundles: { "op-web": { path: "/f", format: "json" } }, settingsFile: "/s" }).plan.message, /removing op-shop does not change that\. Still ambiguous after this: op-web also collides/);
    // A bundle resolver the overlay holds with no format is named so, in the removal's first line and in the add that
    // replaces it, never with an empty bracket or as a profile (which declares none).
    const formatless = { "op-shop": { path: "/opt/b.mjs" } };
    assert.match(plans.planSecretBundleRemove({ name: "op-shop", bundles: formatless, bound: [], settingsFile: "/s" }).plan.message, /^op-shop: \/opt\/b\.mjs \(no format\)\n\n/);
    assert.match(plans.planSecretBundleAdd({ name: "op-shop", path: "/opt/b2.mjs", format: "json", bundles: formatless, settingsFile: "/s" }).plan.message, /\n\nThis replaces the current resolver, op-shop: \/opt\/b\.mjs \(no format\)\n\nThe worker executes/);
    // Priorities: the plan applyPriorities takes, validUntil from the injected clock.
    const now = new Date(Date.UTC(2026, 9, 15, 0, 0, 0));
    assert.deepEqual(plans.planPriorities({ projects: [{ id: "web", weight: 3, reason: "r" }], validDays: 2, now }).plan.plan, { validUntil: "2026-10-17T00:00:00.000Z", projects: [{ id: "web", weight: 3, reason: "r" }] });
    assert.deepEqual(plans.planPriorities({ projects: [{ id: "a", weight: 1 }], now }).plan.plan, { projects: [{ id: "a", weight: 1 }] });
  } finally {
    restore();
  }
});

// ---- the refusal sentences themselves (issue #642's review) ----
//
// The plan-against-tool comparisons above cannot see a sentence change: the tools call these same planners, so both
// sides move together. Here every refusal sentence is asserted LITERALLY, and a source scan lists every refusal literal
// in write-plans.mjs (`refusal:`, `unchanged:`, a thrown template, and the strings the `*Refusal` helpers return) and
// requires each to be produced, and asserted, by one row of the table below. A new refusal sentence with no row fails.

// With the module the trigger edit's body moved to (issue #800): its sentences are this module's refusals, and stay held here.
const PLANS_SRC = ["../src/write-plans.mjs", "../src/trigger-edit-core.mjs"].map((file) => readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8")).join("\n");

/** Read one JS string or template literal starting at `src[i]` (a quote or backtick): `{ parts, end }`, holes as null. */
function readLiteral(src, i) {
  const q = src[i];
  const parts = [];
  let cur = "";
  let j = i + 1;
  while (j < src.length) {
    const c = src[j];
    if (c === "\\") {
      cur += src.slice(j, j + 2);
      j += 2;
      continue;
    }
    if (c === q) break;
    if (q === "`" && c === "$" && src[j + 1] === "{") {
      parts.push(cur, null);
      cur = "";
      let depth = 1;
      j += 2;
      while (depth > 0) {
        if (src[j] === "{") depth += 1;
        else if (src[j] === "}") depth -= 1;
        j += 1;
      }
      continue;
    }
    cur += c;
    j += 1;
  }
  parts.push(cur);
  // The static text's escapes (`\u2014`) decoded the way the module's own string would hold them.
  return { parts: parts.map((p) => (p === null ? null : JSON.parse(`"${p.replace(/"/g, '\\"')}"`))), end: j + 1 };
}
/** Every refusal literal in the module, as `{ line, parts }`. */
function refusalLiterals() {
  const found = [];
  const at = (idx) => PLANS_SRC.slice(0, idx).split("\n").length;
  for (const m of PLANS_SRC.matchAll(/(?:refusal|unchanged): (?=["`])|throw new Error\((?=`)/g)) {
    const idx = m.index + m[0].length;
    found.push({ line: at(idx), parts: readLiteral(PLANS_SRC, idx).parts });
  }
  // The `*Refusal` helpers return their sentences: every literal of 25 characters or more inside their bodies.
  for (const m of PLANS_SRC.matchAll(/^export function \w+Refusal\([^)]*\) \{\n([\s\S]*?)^\}/gm)) {
    const bodyAt = m.index + m[0].indexOf(m[1]);
    let consumed = 0; // a quote inside a literal already read (its closing quote first of all) opens nothing
    for (const q of m[1].matchAll(/["`]/g)) {
      const idx = bodyAt + q.index;
      if (idx < consumed) continue;
      const lit = readLiteral(PLANS_SRC, idx);
      consumed = lit.end;
      if (lit.parts.join("").length >= 25) found.push({ line: at(idx), parts: lit.parts });
    }
  }
  return found;
}
const literalRe = (parts) => new RegExp(`^${parts.map((p) => (p === null ? "[\\s\\S]*?" : p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("")}$`);

// The display list drops an entry it cannot use, so its position and the file's differ. Each plan writes by the file's position,
// and each of its sentences must name that row and no other.
test("an edit and a delete name the row the file holds at that position, where an unusable entry above moves the display list", () => {
  const dir = tempDir("pd-raw-index-");
  const triggersPath = join(dir, "triggers.json");
  const row = (flow) => ({ on: { type: "label", any: ["x"] }, run: { kind: "github", flow } });
  writeFileSync(triggersPath, `${JSON.stringify({ triggers: [null, row("one"), row("two")] }, null, 2)}\n`);
  const paths = { triggersPath };
  const edit = plans.planTriggerEdit({ params: { index: 1, flow: "next" }, paths, env: {} });
  assert.deepEqual(edit.plan.changes, [["flow", "one", "next"]]);
  assert.match(plans.planTriggerDelete({ index: 1, paths, surface: "console" }).plan.summary.join(" "), /flow: one/);
  // The entry it cannot use is no row to change, and no count: the file holds three here, and the list two.
  assert.equal(plans.planTriggerEdit({ params: { index: 0, flow: "next" }, paths, env: {} }).refusal, "trigger #1 is not one this can change: the file's entry there is not a usable trigger; nothing was changed");
  assert.equal(plans.planTriggerDelete({ index: 0, paths, surface: "console" }).refusal, "trigger row 1 is not one this can change: the file's entry there is not a usable trigger; nothing was changed");
  // Past the end of the file, what the file holds.
  assert.equal(plans.planTriggerDelete({ index: 9, paths, surface: "console" }).refusal, "no trigger at row 10 (have 3)");
  assert.equal(plans.planTriggerEdit({ params: { index: 9, flow: "next" }, paths, env: {} }).refusal, "no trigger at index 9 (have 3)");
  assert.ok(!/have 2/.test(JSON.stringify([plans.planTriggerDelete({ index: 0, paths, surface: "console" }), plans.planTriggerDelete({ index: 9, paths, surface: "console" })])), "two rows is the list's count, and false of the file");
});

test("every refusal sentence in write-plans.mjs is asserted word for word, and a scan finds each one in the table", () => {
  const { paths, restore } = deployment();
  try {
    const env = process.env;
    const dir = tempDir("pd-642-plans-lit-");
    const projectsFile = join(dir, "projects.json");
    writeFileSync(projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
    const envelopeFile = join(dir, "envelope.json");
    const envelope = { version: 1, window: "week", totalUsd: "100", floorsUsd: { shop: "10", _other: "0" }, defaultWeights: { shop: 1, _other: 0 }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } };
    writeFileSync(envelopeFile, JSON.stringify(envelope));
    const settingsFile = join(dir, "settings.json");
    writeFileSync(settingsFile, JSON.stringify({ maxCostUsd: "2" }));
    const alloc = { ...paths, projectsFile, envelopeFile, settingsFile, scopedLimitsPath: join(dir, "none.json") };
    const ruled = { ...alloc, projectsFile: join(dir, "ruled-projects.json") };
    writeFileSync(ruled.projectsFile, JSON.stringify({ version: 7, projects: [{ id: "ruled", members: ["github:acme/ruled"], taskKinds: Array.from({ length: 50 }, (_, i) => ({ kind: "product", label: `l${i}` })) }] }));
    const badProjects = join(dir, "bad-projects.json");
    const watchTriggers = join(dir, "watch-triggers.json");
    writeFileSync(watchTriggers, JSON.stringify({ watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } }, triggers: [{ on: { type: "watch", id: "errors", source: "prod", fingerprint: ["service"], minCount: 1, window: "1s", cooldown: "1m", maxPerDay: 1 }, run: { kind: "local", folder: "/srv/w", flow: "triage", task: "look" } }] }));
    writeFileSync(badProjects, "{ not json");
    // Issue #834: a triggers file whose one trigger holds a merge grant.
    const grantedTriggers = join(dir, "granted-triggers.json");
    writeFileSync(grantedTriggers, JSON.stringify({ version: 17, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", mergeGrant: { from: ["label"], paths: ["docs/**"], maxFiles: 5, maxLines: 50 } } }] }));
    const keys = KNOWN_KEYS.join(", ");
    const thrown = (fn) => {
      try {
        fn();
      } catch (e) {
        return e.message;
      }
      return null;
    };
    // [what, the sentence the planner returned, the sentence it must be (a string is exact; { prefix } where the rest
    // is another module's words, already pinned there)].
    const rows = [
      ["operator answer fields", plans.wideningFieldRefusal({ answerRules: [] }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set answerRules: answer rules are hand-written and standing answers are adopted only by a person in the console"],
      ["reviewed merge permission", plans.wideningFieldRefusal({ mayMerge: true }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.mayMerge or its policy reference: merge permission is set by hand in the reviewed triggers file, never by a tool"],
      ["a granted trigger's edit", plans.planTriggerEdit({ params: { index: 0, flow: "other" }, paths: { ...paths, triggersPath: grantedTriggers }, env }).refusal, "dispatch_trigger_edit cannot change trigger #1: it holds a merge grant, so it is changed by hand in the reviewed triggers file, never by a tool"],
      ["merge grant", plans.wideningFieldRefusal({ run: { mergeGrant: {} } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.mergeGrant: a merge grant is written by hand in the reviewed triggers file, never by a tool"],
      ...["followUp", "follow_up", "FollowUps"].map((key) => [`follow-ups as ${key}`, plans.wideningFieldRefusal({ run: { [key]: { mode: "off" } } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.followUp: the paid follow-ups a trigger's pull requests get are set by a person in the reviewed triggers file, never by a tool"]),
      // Issue #1310: an automation's own review, its spellings at any depth, to take one away too.
      ...["review", "Reviews", "reviewer"].map((key) => [`a review as ${key}`, plans.wideningFieldRefusal({ run: { [key]: null } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.review: a second agent's review of each head is paid with nobody asking, so whether an automation has one and what it may cost is set by a person, on its Edit tab or in the reviewed triggers file, never by a tool"]),
      ["private endpoint grant", plans.wideningFieldRefusal({ run: { privateEndpoints: ["dev-board"] } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.privateEndpoints (sent as run.privateEndpoints): which private endpoints a trigger's jobs may reach is set by hand in the reviewed triggers file, never by a tool"],
      ...["onlyLogins", "loginGroups", "onlyLogin"].map((key) => [key, plans.wideningFieldRefusal({ run: { [key]: { openai: true } } }, "dispatch_trigger_edit"), `dispatch_trigger_edit cannot set logins (sent as run.${key}): which login pays for work is a person's to say, on the console or in the reviewed files, never a tool's`]),
      ["egress lists", plans.wideningFieldRefusal({ run: { egress: { allow: ["a.example"] } } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set egress (sent as run.egress): which hosts jobs may reach is a person's to say, on the console or in the reviewed files, never a tool's"],
      // Issue #1605: who pays, in any spelling of it and at any depth.
      ...["logins", "login", "Logins"].map((key) => [`the logins as ${key}`, plans.wideningFieldRefusal({ run: { [key]: { openai: "work" } } }, "dispatch_trigger_edit"), `dispatch_trigger_edit cannot set logins (sent as run.${key}): which login pays for work is a person's to say, on the console or in the reviewed files, never a tool's`]),
      ["residents block", plans.wideningFieldRefusal({ run: { residents: { triage: {} } } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set residents (sent as run.residents): a resident is created or widened by hand in the reviewed triggers file, never by a tool"],
      ["plan credit mark", plans.wideningFieldRefusal({ run: { planCredit: true } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.planCredit (sent as run.planCredit): whether an automation's jobs may spend a plan's included credit is a person's to say, in the reviewed triggers file, never a tool's"],
      ["a spelling of it", plans.wideningFieldRefusal({ deep: [{ use_plan_credit: false }] }, "dispatch_trigger_add"), "dispatch_trigger_add cannot set run.planCredit (sent as deep.0.use_plan_credit): whether an automation's jobs may spend a plan's included credit is a person's to say, in the reviewed triggers file, never a tool's"],
      ["quota reserve flag", plans.wideningFieldRefusal({ run: { quotaReserve: true } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.quotaReserve (sent as run.quotaReserve): whether a trigger's jobs may use the subscription quota reserve is set by hand in the reviewed triggers file, never by a tool"],
      ["what runs a model", plans.wideningFieldRefusal({ modelAgents: {} }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set modelAgents: what runs a model is chosen by a person on the Models page or in the reviewed triggers file, never by a tool"],
      ["a shared pool", plans.wideningFieldRefusal({ modelPools: {} }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set modelPools: a shared model pool is changed by a person on the Models page or in the reviewed triggers file, never by a tool"],
      ["a shared pool, misspelled and nested", plans.wideningFieldRefusal({ run: { model_pools: {} } }, "dispatch_trigger_add"), "dispatch_trigger_add cannot set modelPools: a shared model pool is changed by a person on the Models page or in the reviewed triggers file, never by a tool"],
      ["reviewed role map", plans.wideningFieldRefusal({ modelRoles: {} }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set modelRoles: the role map is a reviewed operator file edit, never a tool write"],
      ["unknown trigger kind", plans.planTriggerAdd({ params: { kind: "telepathy", flow: "fix" }, paths, env }).refusal, "unknown trigger kind: kind must be one of cron, label, comment, pull_request, issue"],
      // Issue #1359 row 6: a watch and a learning automation are a person's forms, said with where they are.
      ["a watch or learning kind", plans.planTriggerAdd({ params: { kind: "watch", flow: "fix" }, paths, env }).refusal, "dispatch_trigger_add does not add a watch: a person adds one on New automation (/automation/triggers/new?starts=watch), and the Assistant may propose its form. Nothing was changed"],
      ["unknown trigger field", plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["bug"], colour: "red" }, paths, env }).refusal, "dispatch_trigger_add does not take colour for a label trigger; it takes kind, flow, forge, repository, labels, any, backend, model, provider, maxTurns, memory, cpus, progress, statusComment, recover, steer. Nothing was changed"],
      ["a size on a watch rule", plans.planTriggerEdit({ params: { index: 0, memory: "6g" }, paths: { ...paths, triggersPath: watchTriggers }, env }).refusal, "trigger #1 is a watch rule, whose jobs run at their project's size: set memory and cpus on the project's row in the scoped limits"],
      ["a new trigger's job size", plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["bug"], cpus: 0 }, paths, env }).refusal, "the new trigger: run.cpus: a CPU size must be at least 0.25 (got 0)"],
      ["trigger edit index", plans.planTriggerEdit({ params: { index: 3, flow: "x" }, paths, env }).refusal, "no trigger at index 3 (have 1)"],
      ["no trigger field", plans.planTriggerEdit({ params: { index: 0 }, paths, env }).refusal, "send at least one trigger field to edit"],
      ["blank flow", plans.planTriggerEdit({ params: { index: 0, flow: "  " }, paths, env }).refusal, "flow must be non-empty"],
      ["trigger delete index", plans.planTriggerDelete({ index: 9, paths }).refusal, "no trigger at index 9 (have 1)"],
      ["an entry it cannot use", plans.planTriggerDelete({ index: 0, paths, fs: { readFileSync: () => JSON.stringify({ triggers: [null] }) } }).refusal, "trigger #1 is not one this can change: the file's entry there is not a usable trigger; nothing was changed"],
      // Issue #1359: the switch and the name of one automation.
      ["switch index", plans.planTriggerSwitch({ index: 9, off: true, paths }).refusal, "no trigger at index 9 (have 1)"],
      ["switch, the page's entry is gone", plans.planTriggerSwitch({ index: 0, off: true, pageDigest: "0".repeat(64), paths }).refusal, "trigger #1 changed since its page was drawn, or the file was reordered; reload the trigger's page and look again. Nothing was changed"],
      ["switched on already", plans.planTriggerSwitch({ index: 0, off: false, paths }).unchanged, "trigger #1 is switched on already; nothing was changed"],
      ["a name that is none", plans.planTriggerName({ index: 0, name: "x".repeat(61), paths }).refusal, "name must be text of 1 to 60 characters, and this one has 61; nothing was changed"],
      ["no name already", plans.planTriggerName({ index: 0, name: " ", paths }).unchanged, "trigger #1 has no name already; nothing was changed"],
      ["triggers file unread", plans.planTriggerDelete({ index: 0, paths, fs: { readFileSync: () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } } }).refusal, "the triggers file could not be read (EACCES); nothing was changed"],
      ["triggers file broken", plans.planTriggerDelete({ index: 0, paths, fs: { readFileSync: () => "{ not json" } }).refusal, "the triggers file does not load (triggers file is not valid JSON); nothing was changed"],
      ["tool unknown key", plans.planSettingChange({ key: "nope", value: "1", paths, env }).refusal, `unknown key 'nope'. valid keys: ${keys}`],
      ["command unknown key (set)", plans.planSettingSet({ key: "nope", valueTokens: ["1"], paths, env, surface: "command" }).refusal, `set: unknown key 'nope'. valid keys: ${keys}`],
      ["command unknown key (unset)", plans.planSettingUnset({ key: "nope", paths, env, surface: "command" }).refusal, `unset: unknown key 'nope'. valid keys: ${keys}`],
      ["one value", plans.planSettingSet({ key: "model", valueTokens: ["a", "b"], paths, env, surface: "command" }).refusal, "set: model takes exactly one value"],
      ["a value is needed", plans.planSettingSet({ key: "model", value: " ", paths, env }).refusal, "a value is needed to set a key; unset it instead"],
      ["tool envelope break", plans.planSettingChange({ key: "maxCostUsd", paths: alloc, env: {} }).refusal, { prefix: "rejected: this change would leave the allocation envelope invalid" }],
      ["command envelope break", plans.planSettingUnset({ key: "maxCostUsd", paths: alloc, env: {}, surface: "command" }).refusal, { prefix: "unset: this change would leave the allocation envelope invalid" }],
      ["pause window index", plans.planPauseWindowEdit({ index: 4, fields: {}, paths }).refusal, "no pause window at index 4 (have 1)"],
      ["pause window delete index", plans.planPauseWindowDelete({ index: 4, paths }).refusal, "no pause window at index 4 (have 1)"],
      ["scoped limit index", plans.planLimitEdit({ params: { index: 2, day: 1 }, paths, env }).refusal, "no scoped limit at index 2 (have 1)"],
      ["projects unset", plans.projectAt({ ...paths, projectsFile: null }, "shop").refusal, "PI_PROJECTS_FILE is unset, so the worker reads no projects; set it in the deployment's .env (pi-dispatch up does) and restart the worker"],
      ["projects invalid", plans.projectAt({ ...paths, projectsFile: badProjects }, "shop").refusal, { prefix: "the projects file does not load: " }],
      ["projects unreadable", plans.projectAt({ ...paths, projectsFile: dir }, "shop").refusal, { prefix: `the projects file ${dir} could not be read (` }],
      ["no such project", plans.projectAt(alloc, "nope").refusal, "no project with id \"nope\" (dispatch_projects lists them)"],
      ["no such project, thrown", thrown(() => plans.currentProject(alloc, "nope")), "no project with id \"nope\" (dispatch_projects lists them)"],
      ["project merge shadow unchanged", plans.planProjectMergeShadow({ params: { id: "shop", on: true }, paths: alloc, env }).unchanged, "An agent may already put merging back in shadow for shop; nothing was changed"],
      ["project model relay unchanged", plans.planProjectModelRelay({ params: { id: "shop", on: true }, paths: alloc, env }).unchanged, "The jobs of shop use the model relay already; nothing was changed"],
      ["project custom views unchanged", plans.planProjectCustomViews({ params: { id: "shop", on: true }, paths: alloc, env }).unchanged, "Custom views are on for shop already; nothing was changed"],
      ["project task kinds unchanged", plans.planProjectTaskKinds({ params: { id: "shop", kind: "none", by: { label: "x" } }, paths: alloc, env }).unchanged, "shop has no rule for this label; nothing was changed"],
      ["project task kinds by two", plans.planProjectTaskKinds({ params: { id: "shop", kind: "product", by: { label: "x", automation: "y" } }, paths: alloc, env }).refusal, "name a label or an automation, one of the two; nothing was changed"],
      ["project task kinds of another word", plans.planProjectTaskKinds({ params: { id: "shop", kind: "feature", by: { label: "x" } }, paths: alloc, env }).refusal, "kind must be product, upkeep, self, or none to take the rule out; nothing was changed"],
      ["project task kinds by no label", plans.planProjectTaskKinds({ params: { id: "shop", kind: "product", by: { label: " " } }, paths: alloc, env }).refusal, "the label must be a label of 1 to 255 characters; nothing was changed"],
      ["project task kinds as they are", plans.planProjectTaskKinds({ params: { id: "ruled", kind: "product", by: { label: "l0" } }, paths: ruled, env }).unchanged, "This label says that already for ruled; nothing was changed"],
      ["project task kinds full", plans.planProjectTaskKinds({ params: { id: "ruled", kind: "product", by: { label: "x" } }, paths: ruled, env }).refusal, "ruled has 50 rules, the most it may; nothing was changed"],
      ["project follow-ups unchanged", plans.planProjectFollowUps({ params: { id: "shop", on: true }, paths: alloc, env }).unchanged, "Follow-ups are on for shop already; nothing was changed"],
      ["project drafted fixes unchanged", plans.planProjectFixDrafts({ params: { id: "shop", on: true }, paths: alloc, env }).unchanged, "Drafted fixes are on for shop already; nothing was changed"],
      ["project add refused", plans.planProjectAdd({ params: { id: "BAD", members: ["github:acme/web"] }, paths, env }).refusal, { prefix: "rejected: " }],
      ["project id timeline", plans.planProjectAdd({ params: { id: "timeline", members: ["github:acme/web"] }, paths, env }).refusal, "timeline is the address of the Projects section's Timeline tab (/projects/timeline); give the project another id"],
      ["project id lists", plans.planProjectAdd({ params: { id: "lists", members: ["github:acme/web"] }, paths, env }).refusal, "lists is the address of the Projects section's Lists tab (/projects/lists); give the project another id"],
      ["nothing to change", plans.planEnvelope({ params: {}, paths, env }).refusal, "nothing to change: name at least one of window, totalUsd, floorsUsd, defaultWeights, enabled, writers, maxStepPct, minIntervalHours, maxPlanDays"],
      ["envelope refused", plans.planEnvelope({ params: { totalUsd: "x" }, paths: alloc, env: {} }).refusal, { prefix: "rejected: " }],
      ["envelope unchanged", plans.planEnvelope({ params: { totalUsd: "100" }, paths: alloc, env: {} }).unchanged, "no change: the envelope already says this"],
      ["file secret grant", plans.wideningFieldRefusal({ secretFiles: {} }, "dispatch_trigger_add"), "dispatch_trigger_add cannot set run.secretFiles (sent as secretFiles): file secret grants are set by hand in the triggers file, never by a tool."],
      ["no such profile", plans.planSecretProfileRemove({ name: "gone", profiles: {}, settingsFile: "/s" }).refusal, "no such profile. No resolver profiles are declared in the settings overlay."],
      ["no such profile, with some", plans.planSecretProfileRemove({ name: "gone", profiles: { dev: "/d" }, settingsFile: "/s" }).refusal, "no such profile. Resolver profiles (settings overlay):\n  dev: /d"],
      ["profile name", plans.planSecretProfileAdd({ name: "pro d", path: "/x", profiles: {}, settingsFile: "/s" }).refusal, "a profile name may use letters, digits, dot, dash and underscore only \u2014 PI_SECRET_PROFILES is a comma-separated list of name:path pairs"],
      ["resolver path", plans.planSecretProfileAdd({ name: "prod", path: "rel/x", profiles: {}, settingsFile: "/s" }).refusal, "the resolver needs an absolute path: a service manager's working directory is not your shell's"],
      // Issue #704: the bundle resolvers' own sentences.
      ["bundle profile name", plans.planSecretBundleAdd({ name: "op shop", path: "/x", format: "json", bundles: {}, settingsFile: "/s" }).refusal, "a bundle profile name may use letters, digits, dot, dash and underscore only \u2014 PI_SECRET_BUNDLES is a comma-separated list of name:path:format entries"],
      ["bundle format", plans.planSecretBundleAdd({ name: "op-shop", path: "/x", format: "yaml", bundles: {}, settingsFile: "/s" }).refusal, "the format is dotenv or json: what the resolver prints, declared, because the worker never guesses it from the output"],
      ["bundle name in PI_SECRET_BUNDLES", plans.planSecretBundleAdd({ name: "op-shop", path: "/x", format: "json", bundles: {}, envBundles: { "op-shop": { path: "/y", format: "json" } }, settingsFile: "/s" }).refusal, "PI_SECRET_BUNDLES already declares op-shop on this deployment; the worker reads a name declared in both places as ambiguous and refuses every bundled job, so pick another name or change the .env"],
      ["no such bundle resolver", plans.planSecretBundleRemove({ name: "gone", bundles: {}, settingsFile: "/s" }).refusal, "no such bundle resolver. No bundle resolvers are declared in the settings overlay."],
      // Issue #712: an env-declared profile name, and a resolver outside the roots, refused before the confirm.
      ["profile name in PI_SECRET_PROFILES", plans.planSecretProfileAdd({ name: "prod", path: "/opt/pi/r", profiles: {}, envProfiles: { prod: "/opt/pi/x" }, settingsFile: "/s" }).refusal, "PI_SECRET_PROFILES already declares prod on this deployment; the worker reads a name declared in both places as ambiguous and refuses every secrets job, so pick another name or change the .env"],
      ["resolver outside the roots", plans.planSecretProfileAdd({ name: "prod", path: "/tmp/r", profiles: {}, env: { PI_SECRET_RESOLVER_ROOTS: "/opt/pi" }, settingsFile: "/s", fs: { realpathSync: (p) => p } }).refusal, "/tmp/r is outside PI_SECRET_RESOLVER_ROOTS (/opt/pi), so the worker would refuse it on every job; put the resolver inside one of them, or add its directory to PI_SECRET_RESOLVER_ROOTS"],
      ["resolver under a root written through a link", plans.resolverRootsRefusal("/tmp/pi/r", { PI_SECRET_RESOLVER_ROOTS: "/tmp/pi" }, "/private/tmp/pi/r", "/private/tmp/pi"), "/tmp/pi/r (it resolves to /private/tmp/pi/r) is outside PI_SECRET_RESOLVER_ROOTS (/tmp/pi), so the worker would refuse it on every job; put the resolver inside one of them, or add its directory to PI_SECRET_RESOLVER_ROOTS, or write the root as its real path (/private/tmp/pi)"],
      ["roots set and empty", plans.resolverRootsJudgement("/opt/pi/r", { PI_SECRET_RESOLVER_ROOTS: "" }).refusal, "PI_SECRET_RESOLVER_ROOTS is set and empty on this deployment, so the worker refuses every resolver the settings overlay declares; set it to the directory your resolvers live in first"],
      ["run.recover on a venue that does not recover", plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["go"], recover: true }, paths, env: { PI_BACKENDS: "openshell" } }).refusal, { prefix: "run.recover cannot be armed on a trigger whose jobs run in the openshell venue" }],
      ["no backends", plans.backendRefusal("local", { PI_BACKENDS: "vapour" }), "this deployment blesses no backends, so run.backend cannot be set (see PI_BACKENDS)"],
      ["backend not blessed", plans.backendRefusal("podman", { PI_BACKENDS: "local" }), "backend 'podman' is not blessed by this deployment (PI_BACKENDS: local)"],
      ["tool-proof dollar cap", plans.wideningFieldRefusal({ maxCostUsd: "1" }, "dispatch_trigger_add"), "dispatch_trigger_add cannot set run.maxCostUsd (sent as maxCostUsd): a trigger's per-job dollar cap is set by a person on that trigger's page, never by a tool."],
      ["tool-proof model list", plans.wideningFieldRefusal({ run: { models: ["a/b"] } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.models (sent as run.models): a trigger's allowed-model list is set by a person on that trigger's page, never by a tool."],
      ["tool-proof mcp", plans.wideningFieldRefusal({ mcp: [] }, "dispatch_trigger_add"), "dispatch_trigger_add cannot set run.mcp (sent as mcp): a trigger's list of MCP servers is set by a person on that trigger's page, never by a tool."],
      ["tool-proof random selection", plans.wideningFieldRefusal({ modelSelection: { strategy: "random", candidates: ["a/b"] } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.modelSelection (sent as modelSelection): a random model pool, its own or a shared one, is set by a person on that trigger's page, never by a tool."],
      ["tool-proof auxiliary grant", plans.wideningFieldRefusal({ auxiliaryModels: ["a/b"] }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.auxiliaryModels (sent as auxiliaryModels): an auxiliary-model grant is set by hand in the triggers file, never by a tool."],
      ["tool-proof fallback list", plans.wideningFieldRefusal({ fallbackModels: [] }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.fallbackModels (sent as fallbackModels): a trigger's fallback-model list is set by a person on that trigger's page, never by a tool."],
      ["tool-proof exclusions", plans.wideningFieldRefusal({ excludeTools: ["bash"] }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.excludeTools (sent as excludeTools): a trigger's list of removed tools is set by a person on that trigger's page, never by a tool."],
      ["tool-proof packages", plans.wideningFieldRefusal({ run: { packages: false } }, "dispatch_trigger_edit"), "dispatch_trigger_edit cannot set run.packages (sent as run.packages): a trigger's staged-package switch is set by a person on that trigger's page, never by a tool."],
      ["memory size", thrown(() => plans.sizeFieldsOf({ memory: "12q" })), { prefix: "memory: " }],
      ["cpus size", thrown(() => plans.sizeFieldsOf({ cpus: "lots" })), { prefix: "cpus: " }],
    ];
    for (const [what, got, want] of rows) {
      if (typeof want === "string") assert.equal(got, want, what);
      else {
        assert.equal(typeof got, "string", `${what}: a sentence came back`);
        assert.ok(got.startsWith(want.prefix) && got.length > want.prefix.length, `${what}: ${JSON.stringify(got)}`);
      }
    }
    const literals = refusalLiterals();
    assert.ok(literals.length >= 25, `the scan found the module's refusal literals (${literals.length})`);
    for (const lit of literals) {
      const re = literalRe(lit.parts);
      assert.ok(rows.some(([, got]) => typeof got === "string" && re.test(got)), `write-plans.mjs:${lit.line} ${JSON.stringify(lit.parts.map((p) => p ?? "${...}").join(""))} has no row in the table`);
    }
  } finally {
    restore();
  }
});


// Issue #704: a model-callable tool can never widen a project secret bundle's grant.
test("a trigger the add tool writes opts out of its project's bundle, and no tool call can carry secretBundle (#704)", () => {
  const { paths, restore } = deployment();
  try {
    const add = plans.planTriggerAdd({ params: { kind: "cron", id: "n", pattern: "0 3 * * *", folder: "/srv", flow: "f", task: "t" }, paths, env: {} }).plan;
    assert.equal(add.entry.run.secretBundle, false, "the tool path writes the opt-out");
    assert.match(add.message, /"secretBundle":false/, "and the confirm shows it");
    const console = plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["go"] }, paths, env: {}, surface: "console" }).plan;
    assert.equal(console.entry.run.secretBundle, false, "console add has the same bundle opt-out as the tool (#750)");
    for (const params of [{ kind: "label", flow: "fix", labels: ["go"], secretBundle: true }, { kind: "label", flow: "fix", labels: ["go"], run: { secret_bundle: true } }, { kind: "label", flow: "fix", labels: ["go"], SecretBundles: false }]) {
      assert.match(plans.planTriggerAdd({ params, paths, env: {} }).refusal, /cannot set run\.secretBundle/, JSON.stringify(params));
    }
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: add.mutate }).ok);
    assert.match(plans.planTriggerEdit({ params: { index: 1, flow: "f", secretBundle: true }, paths, env: {} }).refusal, /cannot set run\.secretBundle/);
    const edit = plans.planTriggerEdit({ params: { index: 1, flow: "g" }, paths, env: {} }).plan;
    assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: edit.mutate }).ok);
    assert.equal(JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers[1].run.secretBundle, false, "an edit keeps the opt-out");
  } finally {
    restore();
  }
});

test("every write of the projects file keeps a project's opt-out of follow-ups, of the project it edits and of every other (#1309)", () => {
  const { paths, restore } = deployment();
  try {
    const roadmap = { mode: "advise" };
    writeFileSync(paths.projectsFile, JSON.stringify({ version: 3, projects: [{ id: "shop", members: ["github:acme/shop"], roadmap, followUps: false }, { id: "tools", members: ["github:acme/tools"] }] }));
    const file = () => JSON.parse(readFileSync(paths.projectsFile, "utf8"));
    const steps = [
      () => plans.planProjectEdit({ params: { id: "shop", name: "Shop" }, paths, env: {} }),
      () => plans.planProjectEdit({ params: { id: "tools", members: ["github:acme/tools", "github:acme/web"] }, paths, env: {} }),
      () => plans.planProjectAdd({ params: { id: "docs", members: ["github:acme/docs"] }, paths, env: {} }),
      () => plans.planRoadmapSettings({ params: { id: "shop", mode: "off" }, paths, env: {} }),
      () => plans.planProjectDelete({ id: "tools", paths, env: {} }),
    ];
    for (const step of steps) {
      const made = step();
      assert.ok(made.plan, made.refusal);
      assert.ok(writeProjects({ ...made.plan.writeArgs, expect: null }).ok);
      assert.equal(file().projects.find((p) => p.id === "shop").followUps, false);
      assert.equal(file().version, 3, "an older console refuses the file rather than drop the field");
    }
    assert.ok(writeProjects({ ...plans.planProjectDelete({ id: "shop", paths, env: {} }).plan.writeArgs, expect: null }).ok);
    assert.equal(file().version, 1, "and no file keeps a version it no longer needs");
  } finally {
    restore();
  }
});

test("every write of the projects file keeps a project's council whole, its notes and caps among them (#1240)", () => {
  const { paths, restore } = deployment();
  try {
    const council = { mode: "shadow", members: [{ role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what cannot be undone" }, { role: "cost", model: "openrouter/openai/gpt-5.2" }], rounds: 2, maxCostUsd: "0.25", dayUsd: "2.00", maxMinutes: 4, mandate: { classes: ["convention"], gates: ["budget-raise"] }, notes: "Keep it documented.", decisionModel: "openrouter/typesafe/jev-1.13" };
    writeFileSync(paths.projectsFile, JSON.stringify({ version: 5, projects: [{ id: "shop", members: ["github:acme/shop"], council }, { id: "tools", members: ["github:acme/tools"] }] }));
    const file = () => JSON.parse(readFileSync(paths.projectsFile, "utf8"));
    const steps = [
      () => plans.planProjectEdit({ params: { id: "shop", name: "Shop", council: { mode: "off" } }, paths, env: {} }),
      () => plans.planProjectEdit({ params: { id: "tools", members: ["github:acme/tools", "github:acme/web"] }, paths, env: {} }),
      () => plans.planProjectAdd({ params: { id: "docs", members: ["github:acme/docs"], council }, paths, env: {} }),
      () => plans.planRoadmapSettings({ params: { id: "shop", mode: "advise" }, paths, env: {} }),
      // Issue #1309: the follow-ups' switch, either way.
      () => plans.planProjectFollowUps({ params: { id: "shop", on: false }, paths, env: {} }),
      () => plans.planProjectFollowUps({ params: { id: "shop", on: true }, paths, env: {} }),
      () => plans.planProjectDelete({ id: "tools", paths, env: {} }),
    ];
    for (const step of steps) {
      const made = step();
      assert.ok(made.plan, made.refusal);
      assert.ok(writeProjects({ ...made.plan.writeArgs, expect: null }).ok);
      assert.deepEqual(file().projects.find((p) => p.id === "shop").council, council);
      assert.equal(file().version, 4, "an older console refuses the file rather than drop the block");
    }
    assert.equal(file().projects.find((p) => p.id === "docs").council, undefined, "and no project tool sets a council");
    // Issue #1315: what the project keeps for a person, which needs version 6 while it stands, and which every other write keeps.
    for (const [step, version, optOut] of [
      [() => plans.planProjectMergeShadow({ params: { id: "shop", on: false }, paths, env: {} }), 6, ["merge-shadow"]],
      [() => plans.planProjectEdit({ params: { id: "shop", name: "The shop" }, paths, env: {} }), 6, ["merge-shadow"]],
      // Issue #1311: the second word, and each switch leaves the other's alone.
      [() => plans.planProjectModelRelay({ params: { id: "shop", on: false }, paths, env: {} }), 7, ["merge-shadow", "model-relay"]],
      [() => plans.planProjectMergeShadow({ params: { id: "shop", on: true }, paths, env: {} }), 7, ["model-relay"]],
      [() => plans.planProjectModelRelay({ params: { id: "shop", on: true }, paths, env: {} }), 4, undefined],
      [() => plans.planProjectMergeShadow({ params: { id: "shop", on: false }, paths, env: {} }), 6, ["merge-shadow"]],
      [() => plans.planProjectCustomViews({ params: { id: "shop", on: false }, paths, env: {} }), 7, ["merge-shadow", "custom-views"]],
      [() => plans.planProjectCustomViews({ params: { id: "shop", on: true }, paths, env: {} }), 6, ["merge-shadow"]],
      [() => plans.planProjectTaskKinds({ params: { id: "shop", kind: "product", by: { label: "customer" } }, paths, env: {} }), 7, ["merge-shadow"]],
      [() => plans.planProjectEdit({ params: { id: "shop", name: "Our shop" }, paths, env: {} }), 7, ["merge-shadow"]],
      [() => plans.planProjectTaskKinds({ params: { id: "shop", kind: "none", by: { label: "customer" } }, paths, env: {} }), 6, ["merge-shadow"]],
      [() => plans.planProjectMergeShadow({ params: { id: "shop", on: true }, paths, env: {} }), 4, undefined],
    ]) {
      const made = step();
      assert.ok(made.plan, made.refusal);
      assert.ok(writeProjects({ ...made.plan.writeArgs, expect: null }).ok);
      const shop = file().projects.find((p) => p.id === "shop");
      assert.deepEqual([file().version, shop.optOut, shop.council], [version, optOut, council]);
    }
  } finally {
    restore();
  }
});

test("the project tools refuse to change a bundled project's members, before the confirm and again at the write (#704)", () => {
  const { paths, restore } = deployment();
  try {
    writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/shop"] }, { id: "tools", members: ["github:acme/tools"] }] }));
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [], secretBundles: { env: { profile: "p", ref: "r", project: "shop" } } }));
    const why = /secretBundles "env" \(project shop\) .* names this project.*change the bundle in triggers\.json first\. Nothing was written/;
    assert.match(plans.planProjectEdit({ params: { id: "shop", members: ["github:acme/shop", "github:acme/web"] }, paths, env: {} }).refusal, why);
    assert.match(plans.planProjectDelete({ id: "shop", paths, env: {} }).refusal, why);
    assert.ok(plans.planProjectEdit({ params: { id: "shop", name: "Shop" }, paths, env: {} }).plan, "a rename leaves membership, and the grant, as it is");
    // Before and after in words, never an arrow (issue #737).
    assert.equal(plans.planProjectEdit({ params: { id: "shop", name: "Shop" }, paths, env: {} }).plan.message, 'project shop:\n{"id":"shop","name":null,"members":["github:acme/shop"]}\nto {"id":"shop","name":"Shop","members":["github:acme/shop"]}');
    assert.ok(plans.planProjectEdit({ params: { id: "tools", members: ["github:acme/tools", "github:acme/web"] }, paths, env: {} }).plan, "an unbundled project is edited as before");
    // A project created under a bundled id would start the bundle applying to its members.
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [], secretBundles: { env: { profile: "p", ref: "r", project: "ghost" } } }));
    assert.match(plans.planProjectAdd({ params: { id: "ghost", members: ["github:acme/web"] }, paths, env: {} }).refusal, /project ghost/);
    // After the confirm: the bundle appears between the plan and the write, and the write judges the file as it is then.
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [] }));
    const plan = plans.planProjectEdit({ params: { id: "shop", members: ["github:acme/web"] }, paths, env: {} }).plan;
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [], secretBundles: { env: { profile: "p", ref: "r", project: "shop" } } }));
    assert.ok(writeProjects({ ...plan.writeArgs, expect: null }).invalid, "writeProjects refuses after the confirm too");
    // An unreadable/invalid triggers file cannot rule a bundle out.
    writeFileSync(paths.triggersPath, "{ nope");
    assert.match(plans.planProjectEdit({ params: { id: "tools", members: ["github:acme/x"] }, paths, env: {} }).refusal, /cannot be ruled out/);
  } finally {
    restore();
  }
});

// ---- issue #712 --------------------------------------------------------------------------------------------------------

test("run.recover is refused before the confirm on a venue that does not serve recovery: named, or PI_BACKENDS[0] when none is (#712)", async () => {
  const { recoverVenueProblem } = await import("../../worker/src/triggers.mjs");
  const { paths, restore } = deployment();
  try {
    const add = (params, env) => plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["go"], ...params }, paths, env });
    assert.equal(add({ recover: true, backend: "openshell" }, { PI_BACKENDS: "local,openshell" }).refusal, recoverVenueProblem("openshell"), "an explicit venue: the loader's own sentence");
    assert.equal(add({ recover: true }, { PI_BACKENDS: "openshell,local" }).refusal, recoverVenueProblem("openshell"), "no venue named: the deployment default, which the loader cannot see");
    assert.ok(add({ recover: true }, { PI_BACKENDS: "local,openshell" }).plan, "the default serves it");
    assert.ok(add({ recover: true, backend: "openshell-bind" }, { PI_BACKENDS: "openshell-bind" }).plan, "bind mode serves it");
    assert.ok(add({ recover: false, backend: "openshell" }, { PI_BACKENDS: "openshell" }).plan, "false arms nothing");
    // The edit judges the entry as it would be after it, and only when it sends `recover` or a venue.
    const edit = (params, env) => plans.planTriggerEdit({ params: { index: 0, flow: "fix", ...params }, paths, env });
    assert.equal(edit({ recover: true }, { PI_BACKENDS: "openshell" }).refusal, recoverVenueProblem("openshell"));
    writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["bug"] }, run: { kind: "github", flow: "fix", recover: true } }] }));
    assert.equal(edit({ backend: "openshell" }, { PI_BACKENDS: "local,openshell" }).refusal, recoverVenueProblem("openshell"), "moving a recovering trigger onto the venue");
    assert.ok(edit({}, { PI_BACKENDS: "openshell" }).plan, "an edit of the flow alone is not refused over a pairing it did not touch");
    assert.ok(edit({ recover: false }, { PI_BACKENDS: "openshell" }).plan, "and turning recovery off is the fix, so it passes");
  } finally {
    restore();
  }
});

test("the profile list names PI_SECRET_PROFILES' profiles beside the overlay's, and a name in both is marked ambiguous (#712)", async () => {
  const { envSecretProfiles } = await import("../src/read-model.mjs");
  assert.deepEqual(envSecretProfiles(undefined), { profiles: {}, malformed: false, seen: false });
  assert.deepEqual(envSecretProfiles("prod:/opt/pi/p.sh"), { profiles: { prod: "/opt/pi/p.sh" }, malformed: false, seen: true });
  assert.deepEqual(envSecretProfiles("prod:relative"), { profiles: {}, malformed: true, seen: true }, "the worker's parser refuses it, so nothing half-parsed is shown");
  assert.equal(plans.renderProfiles({ dev: "/d" }, envSecretProfiles(undefined)), "Resolver profiles (settings overlay):\n  dev: /d", "not visible: the overlay's own list, as before");
  assert.equal(plans.renderProfiles({}, envSecretProfiles("prod:/opt/pi/p.sh")), "No resolver profiles are declared in the settings overlay.\nResolver profiles (PI_SECRET_PROFILES):\n  prod: /opt/pi/p.sh");
  assert.match(plans.renderProfiles({ prod: "/o" }, envSecretProfiles("prod:/opt/pi/p.sh")), /prod: \/opt\/pi\/p\.sh \(ambiguous: also in the settings overlay, so the worker refuses every secrets job\)/);
  assert.match(plans.renderProfiles({}, envSecretProfiles("x:rel")), /PI_SECRET_PROFILES does not parse/);
  // The roots: judged only where visible, on this host's realpath, fail-closed on an empty value (the realpath cases
  // are the next test).
  const asWritten = { realpathSync: (p) => p };
  const add = (path, env) => plans.planSecretProfileAdd({ name: "prod", path, profiles: {}, env, settingsFile: "/s", fs: asWritten });
  assert.ok(add("/tmp/r", null).plan, "roots not visible: not judged, and the confirm says the worker checks");
  assert.ok(add("/opt/pi/r", { PI_SECRET_RESOLVER_ROOTS: `/srv${delimiter}/opt/pi` }).plan);
  assert.match(add("/opt/pi-evil/r", { PI_SECRET_RESOLVER_ROOTS: "/opt/pi" }).refusal, /outside PI_SECRET_RESOLVER_ROOTS/, "a separator boundary, the worker's withinRoots");
  assert.match(plans.planSecretBundleAdd({ name: "b", path: "/tmp/b", format: "json", bundles: {}, env: { PI_SECRET_RESOLVER_ROOTS: "/opt/pi" }, settingsFile: "/s", fs: asWritten }).refusal, /outside PI_SECRET_RESOLVER_ROOTS/, "the bundle resolvers by the same rule");
});

test("the resolver roots are judged on this host's realpath, as the worker judges them: a symlink either way, and a path this host cannot resolve (#712)", () => {
  const dir = realpathSync(tempDir("pd-712-roots-"));
  const roots = join(dir, "roots");
  const outside = join(dir, "outside");
  mkdirSync(roots);
  mkdirSync(outside);
  writeFileSync(join(roots, "real.sh"), "#!/bin/sh\n");
  writeFileSync(join(outside, "real.sh"), "#!/bin/sh\n");
  symlinkSync(join(outside, "real.sh"), join(roots, "to-outside.sh"));
  symlinkSync(join(roots, "real.sh"), join(outside, "to-inside.sh"));
  // A root spelled through a symlink (macOS writes /tmp as /private/tmp): the worker never resolves a root, so it holds
  // nothing whose real path is under the target, and the refusal says to write the root as its real path.
  symlinkSync(roots, join(dir, "roots-link"));
  const env = { PI_SECRET_RESOLVER_ROOTS: roots };
  const add = (path, e = env) => plans.planSecretProfileAdd({ name: "prod", path, profiles: {}, env: e, settingsFile: "/s" });
  assert.ok(add(join(roots, "real.sh")).plan);
  assert.equal(add(join(roots, "to-outside.sh")).refusal, `${join(roots, "to-outside.sh")} (it resolves to ${join(outside, "real.sh")}) is outside PI_SECRET_RESOLVER_ROOTS (${roots}), so the worker would refuse it on every job; put the resolver inside one of them, or add its directory to PI_SECRET_RESOLVER_ROOTS`, "inside as written, outside on the real path: refused, as the worker would");
  assert.ok(add(join(outside, "to-inside.sh")).plan, "outside as written, inside on the real path: admitted, as the worker would");
  const viaLink = add(join(roots, "real.sh"), { PI_SECRET_RESOLVER_ROOTS: join(dir, "roots-link") });
  assert.equal(viaLink.refusal, `${join(roots, "real.sh")} is outside PI_SECRET_RESOLVER_ROOTS (${join(dir, "roots-link")}), so the worker would refuse it on every job; put the resolver inside one of them, or add its directory to PI_SECRET_RESOLVER_ROOTS, or write the root as its real path (${roots})`, "the roots are compared as written, as the worker compares them");
  assert.match(add(join(dir, "roots-link", "real.sh"), { PI_SECRET_RESOLVER_ROOTS: join(dir, "roots-link") }).refusal, /it resolves to .*write the root as its real path/, "the resolver's own path through the link is resolved too");
  // Only an error with a code means "cannot be resolved here"; anything else is a fault, never a pass.
  const broken = { realpathSync: () => { throw new TypeError("not a path"); } };
  assert.throws(() => plans.resolverRootsJudgement("/x", env, broken), TypeError);
  assert.ok(plans.resolverRootsJudgement("/x", env, { realpathSync: () => { throw Object.assign(new Error("gone"), { code: "ENOENT" }); } }).warning, "a coded error is a note");
  const missing = add(join(dir, "nowhere", "r.sh"));
  assert.ok(missing.plan, "a path this host cannot resolve is not refused");
  assert.match(missing.plan.message, /Note: .*nowhere\/r\.sh cannot be resolved on this host, so whether its real path sits inside PI_SECRET_RESOLVER_ROOTS .* is checked only by the worker, where it runs/);
  assert.ok(!add(join(roots, "real.sh")).plan.message.includes("Note:"), "a resolved path adds no note");
});

/**
 * An arrow, ASCII or Unicode (issue #737): the Arrows block, the dingbat arrows, Supplemental Arrows A and B and
 * the arrows of Miscellaneous Symbols and Arrows, and `->`, `<-`, `=>` typed.
 */
const ARROW_RE = /->|<-|=>|[\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2bff]/;

/**
 * The planners whose confirm still draws an arrow, and why, a ratchet that only shrinks: each must still hold one (so
 * the entry goes once it is fixed), and every other planner must hold none.
 */
const ARROW_PENDING = Object.freeze({});

// Issue #737: requirements say a confirm's lines are words, never an arrow, and every plan's title, message and
// summary is what the pi panel's confirm dialog and the console's bar show. Every planner this module exports is in the
// table (derived from the exports, both ways), each with cases that reach every sentence an arrow stood in, on both
// surfaces where it has two.
test("no confirm a planner builds says a change or a mapping with an arrow, on the pi panel's surface or the console's", () => {
  const { paths, restore } = deployment({ PI_BACKENDS: "local" });
  try {
    const env = process.env;
    const dir = paths.triggersPath.replace(/\/triggers\.json$/, "");
    paths.envelopeFile = join(dir, "envelope.json");
    writeFileSync(paths.settingsFile, JSON.stringify({ maxTurns: 30, maxCostUsd: "2" }));
    writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }, { id: "spare", members: ["github:acme/spare"] }] }));
    writeFileSync(paths.envelopeFile, JSON.stringify({ version: 1, window: "week", totalUsd: "100", floorsUsd: { shop: "10", _other: "0" }, defaultWeights: { shop: 1, _other: 0 }, delegation: { enabled: true, writers: ["operator-session"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 } }));
    const profiles = { dev: "/opt/d.sh" };
    const bundles = { "op-shop": { path: "/opt/b.mjs", format: "json" } };
    const both = (fn) => ["tool", "console"].map((surface) => fn(surface));
    const CASES = {
      planTriggerAdd: () => [plans.planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["bug"], backend: "local" }, paths, env })],
      planTriggerEdit: () => both((surface) => plans.planTriggerEdit({ params: { index: 0, flow: "review", backend: "local", model: "m1", progress: true }, paths, env, surface })),
      planTriggerDelete: () => both((surface) => plans.planTriggerDelete({ index: 0, paths, surface })),
      planTriggerSwitch: () => both((surface) => plans.planTriggerSwitch({ index: 0, off: true, paths, surface })),
      planTriggerName: () => both((surface) => plans.planTriggerName({ index: 0, name: "Nightly triage", paths, surface })),
      planSettingSet: () => [plans.planSettingSet({ key: "maxTurns", value: "40", paths, env }), plans.planSettingSet({ key: "dailyCostUsd", value: "5", paths, env: {} }), plans.planSettingSet({ key: "maxTurns", valueTokens: ["40"], paths, env, surface: "command" })],
      planSettingUnset: () => [plans.planSettingUnset({ key: "maxTurns", paths, env }), plans.planSettingUnset({ key: "maxTurns", paths, env, surface: "command" })],
      planSettingChange: () => [plans.planSettingChange({ key: "maxTurns", value: "40", paths, env })],
      planPauseWindowAdd: () => [plans.planPauseWindowAdd({ fields: { scope: "*", from: "01:00", to: "02:00" }, paths })],
      planPauseWindowEdit: () => both((surface) => plans.planPauseWindowEdit({ index: 0, fields: { to: "07:00" }, paths, surface })),
      planPauseWindowDelete: () => both((surface) => plans.planPauseWindowDelete({ index: 0, paths, surface })),
      planLimitAdd: () => [plans.planLimitAdd({ params: { scope: "acme/api", day: 3 }, paths, env })],
      planLimitEdit: () => both((surface) => plans.planLimitEdit({ params: { index: 0, week: 9, scope: "github:acme/web" }, paths, env, surface })),
      planLimitDelete: () => both((surface) => plans.planLimitDelete({ index: 0, paths, env, surface })),
      planProjectAdd: () => [plans.planProjectAdd({ params: { id: "web", members: ["github:acme/api"] }, paths, env })],
      planProjectEdit: () => [plans.planProjectEdit({ params: { id: "shop", name: "Shop" }, paths, env })],
      planProjectDelete: () => [plans.planProjectDelete({ id: "spare", paths, env })],
      planRoadmapSettings: () => [plans.planRoadmapSettings({ params: { id: "shop", mode: "keep", goals: "Ship the checkout", alone: ["reorder"] }, paths, env })],
      planProjectModelRelay: () => [false].map((on) => plans.planProjectModelRelay({ params: { id: "shop", on }, paths, env })),
      planProjectMergeShadow: () => [false].map((on) => plans.planProjectMergeShadow({ params: { id: "shop", on }, paths, env })),
      planProjectCustomViews: () => [false].map((on) => plans.planProjectCustomViews({ params: { id: "shop", on }, paths, env })),
      planProjectTaskKinds: () => [plans.planProjectTaskKinds({ params: { id: "shop", kind: "upkeep", by: { label: "deps" } }, paths, env })],
      planProjectFollowUps: () => [plans.planProjectFollowUps({ params: { id: "shop", on: false }, paths, env })],
      planProjectFixDrafts: () => [plans.planProjectFixDrafts({ params: { id: "shop", on: false }, paths, env })],
      planEnvelope: () => [plans.planEnvelope({ params: { minIntervalHours: 0, totalUsd: "120" }, paths, env })],
      // A priorities plan has no confirm: the worker applies it with no keypress (REQ-DELEGATED-ALLOCATION).
      planPriorities: () => [plans.planPriorities({ projects: [{ id: "shop", weight: 2 }], validDays: 1, now: new Date(Date.UTC(2026, 9, 15)) })],
      planSecretProfileAdd: () => [plans.planSecretProfileAdd({ name: "dev", path: "/opt/d2.sh", profiles, settingsFile: "/s" }), plans.planSecretProfileAdd({ name: "prod", path: "/opt/p.sh", profiles, settingsFile: "/s" })],
      planSecretProfileRemove: () => [plans.planSecretProfileRemove({ name: "dev", profiles, settingsFile: "/s" })],
      planSecretBundleAdd: () => [plans.planSecretBundleAdd({ name: "op-shop", path: "/opt/b2.mjs", format: "dotenv", bundles, settingsFile: "/s" }), plans.planSecretBundleAdd({ name: "op-web", path: "/opt/w.mjs", format: "json", bundles, settingsFile: "/s" })],
      planSecretBundleRemove: () => [plans.planSecretBundleRemove({ name: "op-shop", bundles, bound: ["shop"], settingsFile: "/s" }), plans.planSecretBundleRemove({ name: "op-shop", bundles: { "op-shop": { path: "/b" } }, bound: [], settingsFile: "/s" })],
    };
    const exported = Object.keys(plans).filter((k) => /^plan[A-Z]/.test(k) && typeof plans[k] === "function").sort();
    assert.deepEqual(Object.keys(CASES).sort(), exported, "every exported planner has its cases, and no case names a planner that is gone");
    for (const [name, cases] of Object.entries(CASES)) {
      const said = cases().flatMap((res) => {
        assert.ok(res.plan, `${name}: a case that plans, not ${res.refusal ?? JSON.stringify(res)}`);
        return [res.plan.title, res.plan.message, ...(Array.isArray(res.plan.summary) ? res.plan.summary : [])].filter((x) => typeof x === "string");
      });
      if (Object.hasOwn(ARROW_PENDING, name)) {
        assert.ok(said.some((t) => ARROW_RE.test(t)), `${name} draws no arrow any more: take it out of ARROW_PENDING`);
        continue;
      }
      for (const text of said) assert.doesNotMatch(text, ARROW_RE, `${name}: words, never an arrow`);
    }
    // The control: the pattern sees each spelling an arrow had here, so a clean sweep is not a blind one.
    for (const arrow of ["dev -> /d", "a \u2192 b", "x => y", "\u27f6"]) assert.match(arrow, ARROW_RE);
  } finally {
    restore();
  }
});

test("no trigger tool can carry fallbackModels or its near misses, even to clear it (#716)", () => {
  for (const tool of ["dispatch_trigger_add", "dispatch_trigger_edit"]) {
    for (const key of ["fallbackModels", "FallbackModels", "fallback_models", "fallbackModel", "fallbackModelIds", "fallback_model_names", "fallbackM\u043Edels"]) {
      for (const value of [["openai/x"], [], null, undefined]) {
        for (const params of [{ [key]: value }, { run: { [key]: value } }, { on: { [key]: value } }]) {
          assert.match(plans.wideningFieldRefusal(params, tool), /cannot set run\.fallbackModels/);
        }
      }
    }
  }
});


test("trigger edit merges maxTurns and explicit false flags, preserves omitted fields and refuses invalid turns before confirmation (#750)", () => {
  const { paths, restore } = deployment({ PI_BACKENDS: "local" });
  try {
    const before = { on: { type: "label", any: ["bug"] }, run: { kind: "github", flow: "fix", mayMerge: true, maxTurns: 30, progress: true, statusComment: true, recover: true, steer: true, model: "kept", secretsProfile: "private" } };
    writeFileSync(paths.triggersPath, JSON.stringify({ version: 4, triggers: [before] }));
    const params = { index: 0, flow: "review", maxTurns: 12, progress: false, statusComment: false, recover: false, steer: false };
    const { plan } = plans.planTriggerEdit({ params, paths, env: process.env });
    assert.ok(plan);
    const after = plan.mutate([before])[0];
    assert.deepEqual(after.run, { ...before.run, flow: "review", maxTurns: 12, progress: false, statusComment: false, recover: false, steer: false });
    assert.ok(plan.changes.some(([k, a, b]) => k === "maxTurns" && a === "30" && b === "12"));
    const unchangedTurns = plans.planTriggerEdit({ params: { index: 0, flow: "review" }, paths, env: process.env }).plan.mutate([before])[0];
    assert.equal(unchangedTurns.run.maxTurns, 30);
    assert.equal(unchangedTurns.run.steer, true);
    for (const maxTurns of [0, -1, 1.5, "12", NaN]) assert.match(plans.planTriggerEdit({ params: { index: 0, flow: "fix", maxTurns }, paths, env: process.env }).refusal, /maxTurns/);
  } finally { restore(); }
});

test("a tool-proof refusal carries its own stop, so a tool reads a whole sentence and a page adds none", async () => {
  const { wideningFieldRefusal } = await import("../src/write-plans.mjs");
  for (const [what, params] of [["a field on the card", { maxCostUsd: "1" }], ["one that is not", { secretBundle: false }]]) {
    const said = wideningFieldRefusal(params, "this form");
    assert.match(said, /^this form cannot set /, what);
    assert.match(said, /[^.]\.$/, `${what}: ${said}`);
  }
});

test("a pause-windows file that cannot be read is not a file with no windows, for changing one of them", () => {
  const paths = { pauseWindowsPath: "/nowhere/pause-windows.json" };
  const fs = { readFileSync: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } };
  for (const planned of [plans.planPauseWindowDelete({ index: 0, paths, fs }), plans.planPauseWindowEdit({ index: 0, fields: {}, paths, fs })]) {
    assert.match(planned.refusal, /^the pause-windows file does not load, so one window of it cannot be changed/);
  }
});


test("a private endpoint grant cannot be supplied by a tool, under its name or a near miss the loader refuses, at any nesting (#918)", async () => {
  const { wideningFieldRefusal } = await import("../src/write-plans.mjs");
  for (const key of ["privateEndpoints", "private_endpoints", "privateEndpoint", "endpoints", "Endpoint", "PRIVATE-ENDPOINTS"]) {
    for (const value of [["dev-board"], [], null, "dev-board"]) {
      for (const params of [{ [key]: value }, { run: { [key]: value } }, { on: { [key]: value } }, { extra: [{ deep: { [key]: value } }] }]) {
        assert.match(wideningFieldRefusal(params, "dispatch_trigger_edit"), /^dispatch_trigger_edit cannot set run\.privateEndpoints \(sent as [^)]*\): which private endpoints a trigger's jobs may reach is set by hand/, JSON.stringify(params));
      }
    }
  }
  assert.equal(wideningFieldRefusal({ run: { flow: "fix" } }, "dispatch_trigger_edit"), null, "a call without one is untouched");
});

test("merge permission and its policy reference cannot be supplied by a tool at any nesting", async () => {
  const { wideningFieldRefusal } = await import("../src/write-plans.mjs");
  for (const key of ["mayMerge", "may_merge", "May-Merge", "mayMergePolicy", "may_merge_policy"]) {
    for (const value of [true, false, null, "a".repeat(64)]) {
      for (const params of [{ [key]: value }, { run: { [key]: value } }, { extra: [{ deep: { [key]: value } }] }]) assert.match(wideningFieldRefusal(params, "dispatch_trigger_edit"), /cannot set run.mayMerge/);
    }
  }
});


test("job previews show enabled merge permission without exposing its reference", async () => {
  const { runFieldsLines } = await import("../src/console/actions.mjs");
  assert.match(runFieldsLines({ mayMerge: true, mayMergePolicy: "a".repeat(64) }, "It runs")[0], /may merge through the forge’s checks and approvals/);
  assert.doesNotMatch(runFieldsLines({ mayMerge: true, mayMergePolicy: "a".repeat(64) }, "It runs")[0], /a{64}/);
  for (const mayMerge of [undefined, false, "true"]) assert.doesNotMatch(runFieldsLines({ mayMerge }, "It runs")[0], /may merge/);
});

test("auxiliary billing grants and their near misses remain hand-authored, including nested tool data", () => {
  for (const tool of ["dispatch_trigger_add", "dispatch_trigger_edit"]) {
    for (const key of ["auxiliaryModels", "AuxiliaryModels", "auxiliary_models", "auxiliaryModel", "auxiliaryModelIds", "auxiliaryM\u043Edels"]) {
      for (const value of [["openrouter/google/gemini-4-neon"], [], null, undefined]) {
        for (const params of [{ [key]: value }, { run: { [key]: value } }, { on: { [key]: value } }, { unknown: { nested: { [key]: value } } }]) assert.match(plans.wideningFieldRefusal(params, tool), /cannot set run\.auxiliaryModels.*set by hand/);
      }
    }
  }
});

test("every write of the projects file keeps the command a person let write a roadmap, and no roadmap settings set one (#1848)", () => {
  const { paths, restore } = deployment();
  try {
    writeFileSync(paths.projectsFile, JSON.stringify({ version: 11, projects: [{ id: "shop", members: ["github:acme/shop"], roadmap: { mode: "keep", command: "plan" } }, { id: "tools", members: ["github:acme/tools"], roadmap: { mode: "keep" } }] }));
    const roadmaps = () => { const doc = JSON.parse(readFileSync(paths.projectsFile, "utf8")); return [doc.version, ...doc.projects.map((p) => p.roadmap.command)]; };
    for (const step of [
      () => plans.planProjectEdit({ params: { id: "shop", name: "Shop" }, paths, env: {} }),
      () => plans.planRoadmapSettings({ params: { id: "shop", mode: "advise" }, paths, env: {} }),
      () => plans.planRoadmapSettings({ params: { id: "tools", mode: "advise", command: "plan" }, paths, env: {} }),
    ]) {
      const made = step();
      assert.ok(made.plan, made.refusal);
      assert.ok(writeProjects({ ...made.plan.writeArgs, expect: null }).ok);
      assert.deepEqual(roadmaps(), [11, "plan", undefined]);
    }
  } finally {
    restore();
  }
});
