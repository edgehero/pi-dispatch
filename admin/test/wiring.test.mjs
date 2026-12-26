import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Wiring discipline for the admin extension: it registers exactly the dispatch command, reaches ONLY the
 * USED_API members of `pi` (a recording Proxy throws on any other), routes structured views through the
 * `pi-dispatch-admin` channel with `triggerTurn` never set, and -- the load-bearing invariant -- routes
 * raw `.log` output ONLY through the overlay viewer, never through `sendMessage`.
 *
 * Loaded through pi's own jiti, the production extension loader. PI_LOGS_DIR points at an empty temp dir
 * so the fs-backed paths (`runs`, `logs`) resolve offline; the network-backed paths (status/budget/
 * triggers) are covered in read-model.test.mjs, not here.
 */
process.env.PI_LOGS_DIR = tempDir("admin-wiring-");
// Hermeticity for the setup detection/nudge paths: pointerPath() and the nudge marker derive from
// PI_CODING_AGENT_DIR, and no test run may ever read (or write!) the real ~/.pi/agent.
process.env.PI_CODING_AGENT_DIR = tempDir("admin-wiring-agent-");

const piRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
const { createJiti } = piRequire("jiti");
const jiti = createJiti(import.meta.url);
const sharedIndex = await jiti.import(fileURLToPath(new URL("../src/index.ts", import.meta.url)));
sharedIndex.setToolReadDepsForTest({ held: async () => ({ heldMicros: 0, heldJobs: 0, unknownHosts: [] }) });
const indexPath = fileURLToPath(new URL("../src/index.ts", import.meta.url));
// The wizard module through the SAME loader, for its exported pins (the skew notice compares against
// RUNTIME_VERSION, and a test restating the literal would drift from it).
const wizard = await jiti.import(fileURLToPath(new URL("../src/setup-wizard.ts", import.meta.url)));

/**
 * A recording `pi` whose get-trap throws on any function member NOT in USED_API, so a handler that reached
 * for `appendEntry`, `sendUserMessage`, etc. fails the test loudly. registerCommand/registerTool/sendMessage
 * record.
 */
function recordingPi(used) {
  const usedSet = new Set(used);
  const calls = { registerCommand: [], registerTool: [], sendMessage: [] };
  const pi = new Proxy(
    {},
    {
      get(_target, key) {
        if (typeof key !== "string") return undefined;
        if (key === "registerCommand") return (name, def) => calls.registerCommand.push([name, def]);
        if (key === "registerTool") return (tool) => calls.registerTool.push(tool);
        if (key === "sendMessage") return (message, options) => calls.sendMessage.push([message, options]);
        if (usedSet.has(key)) return () => {};
        throw new Error(`admin extension reached a non-USED_API pi member: ${key}`);
      },
    },
  );
  return { pi, calls };
}

/** The registered tool whose `name` matches, or undefined. */
function toolByName(calls, name) {
  return calls.registerTool.find((t) => t.name === name);
}

function fakeCtx({ withCustom = true } = {}) {
  const notes = [];
  const customCalls = [];
  const ui = { notify: (message, type) => notes.push([message, type]) };
  if (withCustom) {
    ui.custom = async (factory, options) => {
      customCalls.push([factory, options]);
      return undefined;
    };
  }
  return { ctx: { ui }, notes, customCalls };
}

async function loadRegistered() {
  const mod = await jiti.import(indexPath);
  const { pi, calls } = recordingPi(mod.USED_API);
  mod.default(pi);
  return { mod, calls, def: calls.registerCommand[0][1] };
}

test("registers exactly the dispatch command with a handler and completions", async () => {
  const { calls, def } = await loadRegistered();
  assert.equal(calls.registerCommand.length, 1, "exactly one registration");
  assert.equal(calls.registerCommand[0][0], "dispatch");
  assert.equal(typeof def.handler, "function");
  assert.equal(typeof def.getArgumentCompletions, "function");
});

test("the logs viewer gates the file's own bytes, honours its width, and survives a NaN one (#382)", async () => {
  // THE MOST UNTRUSTED CONTENT THIS EXTENSION RENDERS, and it went to the terminal raw. LIVE_TAIL has gated
  // the same bytes since issue #367; this viewer is the other half of the same content and was missed: no
  // control-byte gate, no width clip, and the title interpolating an id that arrives from the COMMAND LINE
  // (whose `\s+` split keeps an ESC or a BEL) and a `host` read back off a run record.
  const { calls, def } = await loadRegistered();
  const dir = tempDir("pi-admin-logs-");
  const jobId = "job-1";
  writeFileSync(join(dir, `${jobId}.log`), "line one\u001b[31m red\u0007\nline two\u009bCSI\n" + "x".repeat(200) + "\n");
  const view = fakeCtx({ withCustom: true });
  // THROUGH `process.env`, and this is the repair of a test that proved nothing. `dispatch` resolves its
  // paths from `process.env` (index.ts, through `deploymentEnv()` since #471) and never reads `ctx.env`, so the first version of
  // this test -- which passed only `ctx.env` -- landed on the NO-LOG branch every time: the `.log` written
  // above was never opened, and every per-line assertion below ran against a missing-file title and an
  // empty string. Two mutants that push the file's own lines raw survived the whole suite because of it.
  const had = Object.prototype.hasOwnProperty.call(process.env, "PI_LOGS_DIR");
  const before = process.env.PI_LOGS_DIR;
  process.env.PI_LOGS_DIR = dir;
  try {
    await def.handler(`logs ${jobId}`, view.ctx);
  } finally {
    if (had) process.env.PI_LOGS_DIR = before;
    else delete process.env.PI_LOGS_DIR;
  }
  const factory = view.customCalls.at(-1)?.[0];
  assert.equal(typeof factory, "function", "the viewer was opened");
  const component = factory({}, {}, {}, () => {});
  // THE ANTI-VACUITY CLAIM, asserted rather than assumed: the lines below are the FILE's, so this test can
  // never again pass by rendering a missing-log title. The escape run is substituted, not deleted, so its
  // bracket text survives as inert characters.
  const wide = component.render(400).join("\n");
  assert.match(wide, /line one \[31m red/, "the viewer opened the .log and gated its first line");
  assert.match(wide, /line two CSI/, "and its second, whose C1 introducer became a space rather than a CSI");
  for (const width of [40, 80, NaN, 0, undefined]) {
    const out = component.render(width);
    assert.ok(Array.isArray(out) && out.length > 0, `width ${width}: the viewer renders something`);
    for (const line of out) {
      assert.doesNotMatch(String(line), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, `width ${width}: no control byte reaches the terminal`);
      // A non-finite or zero width must not blank the pane: `clip(x, NaN)` returns "", so an unguarded
      // width would render a viewer with nothing in it.
      if (Number.isFinite(width) && width > 0) assert.ok(String(line).length <= width, `width ${width}: no line is wider than the pane`);
    }
    assert.ok(out.some((l) => String(l).trim() !== ""), `width ${width}: and it is not blank`);
  }
});

test("a dirty job id from the command line does not reach the viewer's title (#382)", async () => {
  // The id is split off the argument string with `\s+`, which keeps every control byte that is not
  // whitespace, and it is interpolated into the title of every branch including the two missing ones.
  const { def } = await loadRegistered();
  const view = fakeCtx({ withCustom: true });
  // Through `process.env`, like the test above: `ctx.env` is not read by the handler, so passing the
  // directory there is an inert fixture field that makes the test look like it chose its branch when it
  // was only ever landing on whatever the ambient environment gave it.
  const had = Object.prototype.hasOwnProperty.call(process.env, "PI_LOGS_DIR");
  const before = process.env.PI_LOGS_DIR;
  process.env.PI_LOGS_DIR = tempDir("pi-admin-logs-none-");
  try {
    await def.handler("logs job\u0007-\u001b[31mid", view.ctx);
  } finally {
    if (had) process.env.PI_LOGS_DIR = before;
    else delete process.env.PI_LOGS_DIR;
  }
  const factory = view.customCalls.at(-1)?.[0];
  assert.equal(typeof factory, "function", "a missing log still opens the viewer, which is the branch that says so");
  for (const line of factory({}, {}, {}, () => {}).render(60)) {
    assert.doesNotMatch(String(line), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, "the title is gated on the missing branch too");
  }
});

test("USED_API is exactly the members the extension reaches", async () => {
  const { mod } = await loadRegistered();
  // `on` joins the set: the extension advertises its bundled skill via the `resources_discover` event.
  assert.deepEqual([...mod.USED_API].sort(), ["on", "registerCommand", "registerTool", "sendMessage"]);
});

test("the bare command opens the dashboard overlay and never touches the model channel", async () => {
  const { calls, def } = await loadRegistered();
  const view = fakeCtx({ withCustom: true });
  await def.handler("", view.ctx);
  assert.equal(view.customCalls.length, 1, "bare /dispatch opens the dashboard overlay");
  assert.equal(view.customCalls[0][1]?.overlay, true, "as an overlay");
  assert.equal(calls.sendMessage.length, 0, "the dashboard never sends into model context");
});

test("the bare command without overlay support degrades to a usage note, never the model channel", async () => {
  const { calls, def } = await loadRegistered();
  const noCustom = fakeCtx({ withCustom: false });
  await def.handler("", noCustom.ctx);
  assert.equal(noCustom.customCalls.length, 0);
  assert.equal(noCustom.notes.length, 1, "fails to a note, not a silent no-op");
  assert.match(noCustom.notes[0][0], /usage|dashboard/);
  assert.equal(calls.sendMessage.length, 0);
});

test("an unknown subcommand notifies and never touches the model channel", async () => {
  const { calls, def } = await loadRegistered();
  const unknown = fakeCtx();
  await def.handler("bogus", unknown.ctx);
  assert.match(unknown.notes[0][0], /unknown subcommand/);
  assert.equal(calls.sendMessage.length, 0, "usage paths must not send into model context");
});

test("setup with a ctx lacking dialogs degrades to a notice, never the model channel", async () => {
  const { calls, def } = await loadRegistered();
  const ctx = fakeCtx({ withCustom: true }); // notify + custom, but no input/select/confirm
  await def.handler("setup", ctx.ctx);
  assert.ok(ctx.notes.some(([m]) => /dialogs|newer pi/.test(m)), "the missing-dialog notice is shown");
  assert.equal(ctx.customCalls.length, 0, "no overlay opens for a wizard that cannot ask anything");
  assert.equal(calls.sendMessage.length, 0);
});

/**
 * The bare command on a host with NOTHING configured (issue #92): no pointer (agent dir is a pinned
 * empty tmpdir), none of the path env vars, no cwd scaffold (the test runs from admin/), and a queue
 * probe pinned to a dead port -- port 1 refuses immediately on every host, so the probe can never find
 * a REAL dev Valkey on 6379 and go green under the test's feet.
 *
 * That state now lands the operator IN the wizard, not in front of a confirm asking whether they want
 * one: the wizard's own first select IS the consent, and it offers browser setup and the panel as real alternatives.
 * The load-bearing part is what a "Cancel" costs -- nothing: no spawn, no write, no overlay. recordingPi
 * still enforces USED_API throughout, so the direct-entry path cannot quietly grow a new pi member.
 */
test("bare /dispatch with nothing configured lands in the wizard select; Cancel spawns nothing", async () => {
  const keys = ["PI_LOGS_DIR", "PI_SETTINGS_FILE", "PI_TRIGGERS_FILE", "PI_PAUSE_WINDOWS_FILE", "PI_SUBSCRIPTIONS_FILE", "VALKEY_URL"];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) delete process.env[k];
  process.env.VALKEY_URL = "redis://127.0.0.1:1";
  // The two path keys MUST stay deleted: ENV_PATH_KEYS (from POINTER_ENV_ALLOWLIST) includes both, so
  // setting them makes detectDeployment report state "env" and this test loses the very branch it exists
  // for. But since issue #290 their defaults are durable (~/.pi-dispatch), so an unset pair now resolves
  // into the DEVELOPER'S OWN run history rather than the empty temp path it used to. Redirect HOME
  // instead, which os.homedir() honours: unset stays unset, and the default resolves inside scratch.
  const savedHome = process.env.HOME;
  process.env.HOME = tempDir("pi-wiring-home-");
  const agentDirBefore = readdirSync(process.env.PI_CODING_AGENT_DIR);
  try {
    const { calls, def } = await loadRegistered();
    const view = fakeCtx({ withCustom: true });
    const selects = [];
    const confirms = [];
    const inputs = [];
    view.ctx.ui.select = async (title, options) => {
      selects.push([title, options]);
      return "Cancel";
    };
    view.ctx.ui.confirm = async (title, message) => {
      confirms.push([title, message]);
      return false;
    };
    view.ctx.ui.input = async (title, placeholder) => {
      inputs.push([title, placeholder]);
      return undefined;
    };
    await def.handler("", view.ctx);
    assert.equal(selects.length, 1, "exactly one dialog: the wizard's own intent select");
    assert.match(selects[0][0], /pi-dispatch setup/, "and it is the wizard's, not an offer confirm");
    assert.deepEqual(selects[0][1], ["Finish setup in browser", "Guided setup", "Open the panel anyway", "Cancel"], "browser first, with guided setup and the panel preserved");
    assert.equal(confirms.length, 0, "no confirm asks permission to ask");
    assert.equal(inputs.length, 0, "Cancel stops before the deployment-dir input");
    assert.equal(view.customCalls.length, 0, "Cancel: no dashboard overlay, no attached spawn");
    assert.equal(calls.sendMessage.length, 0, "the direct-entry path never touches the model channel");
    assert.deepEqual(readdirSync(process.env.PI_CODING_AGENT_DIR), agentDirBefore, "and wrote nothing (no pointer, no marker)");

    // Same state, a pi build with no dialog primitives: the degrade is the WIZARD's own capability gate,
    // said exactly once. The bare branch deliberately adds no second notice -- two notices for one
    // degrade reads like two separate failures.
    const noDialogs = fakeCtx({ withCustom: true }); // notify + custom only
    await def.handler("", noDialogs.ctx);
    assert.equal(noDialogs.notes.length, 1, "exactly one notice, not two");
    assert.match(noDialogs.notes[0][0], /dialogs|newer pi/);
    assert.equal(noDialogs.customCalls.length, 0, "and no overlay for a wizard that cannot ask anything");
    assert.equal(calls.sendMessage.length, 0);
  } finally {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    if (savedHome === undefined) delete process.env.HOME;
    else process.env.HOME = savedHome;
  }
});

/**
 * A bare `/dispatch` against a POINTED-AT deployment whose installed runtime is not the version this
 * console pins: worth exactly one line, once per process, naming setup as the fix (its install step is a
 * no-op when the pin already matches, so the advice converges). The pointer file is written into a temp
 * PI_DISPATCH_DEPLOYMENT_FILE rather than the shared agent dir so no later test inherits a pointer.
 *
 * The two silences are the interesting half: a MATCHING version says nothing, and an ABSENT/unreadable
 * one says nothing either -- an operator running the worker from a clone has no installed package to
 * read and must not be nagged for it every session.
 */
test("bare /dispatch on a pointed-at deployment: version skew notifies once, silence otherwise", async () => {
  const { def } = await loadRegistered();
  const pinned = wizard.RUNTIME_VERSION;
  const prev = process.env.PI_DISPATCH_DEPLOYMENT_FILE;
  const home = tempDir("admin-skew-");
  const pointerFile = join(home, "pointer.json");
  const deploymentDir = join(home, "deploy");
  const runtimeDir = join(deploymentDir, "node_modules", "@edgehero", "pi-dispatch");
  // An empty pointer `env` on purpose: this test is about the version read, and layering paths into
  // process.env would change what the OTHER tests in this file resolve.
  writeFileSync(pointerFile, JSON.stringify({ version: 1, deploymentDir, env: {} }));
  process.env.PI_DISPATCH_DEPLOYMENT_FILE = pointerFile;
  const skews = (notes) => notes.filter(([m]) => /run \/dispatch setup to upgrade/.test(m));
  try {
    // 1. No installed runtime at all: silence (a clone-run worker is a deliberate choice, not a defect).
    mkdirSync(deploymentDir, { recursive: true });
    const absent = fakeCtx({ withCustom: true });
    await def.handler("", absent.ctx);
    assert.equal(skews(absent.notes).length, 0, "an absent version is silent");

    // 2. The pinned version: nothing to say.
    mkdirSync(runtimeDir, { recursive: true });
    writeFileSync(join(runtimeDir, "package.json"), JSON.stringify({ version: pinned }));
    const same = fakeCtx({ withCustom: true });
    await def.handler("", same.ctx);
    assert.equal(skews(same.notes).length, 0, "a matching version is silent");

    // 3. An older deployment: one warning naming both versions and the fix.
    writeFileSync(join(runtimeDir, "package.json"), JSON.stringify({ version: "0.0.1" }));
    const older = fakeCtx({ withCustom: true });
    await def.handler("", older.ctx);
    const [[message, type]] = skews(older.notes);
    assert.equal(skews(older.notes).length, 1, "exactly one line");
    assert.match(message, /deployment runtime 0\.0\.1/, "names the deployment's version");
    assert.match(message, new RegExp(`this console pins ${pinned.replace(/\./g, "\\.")}`), "and the pinned one");
    assert.equal(type, "warning");

    // 4. Once per PROCESS: the latch keeps the second /dispatch quiet (the advisory latch's twin).
    const second = fakeCtx({ withCustom: true });
    await def.handler("", second.ctx);
    assert.equal(skews(second.notes).length, 0, "the latch holds for the rest of the process");
  } finally {
    if (prev === undefined) delete process.env.PI_DISPATCH_DEPLOYMENT_FILE;
    else process.env.PI_DISPATCH_DEPLOYMENT_FILE = prev;
  }
});

/**
 * The model-facing control surface (DES-ADMIN-VIA-PI-EXTENSION, amended): the reads
 * (`dispatch_status`/`_runs`/`_costs`/`_capacity`/`_triggers`/`_pauses`/`_limits`/`_waits`/`_projects`/`_allocations`), the on/off
 * controls (`_pause`/`_resume`), the gated PAID enqueue (`_run`), the confirm-gated writes (`_set`, the trigger,
 * pause-window, scoped-limit and project CRUD, `_wait_cancel` and `_envelope_set`), and the one write with no confirm,
 * `_priorities_set` (issue #504, bounded by the envelope's arithmetic; crud.test.mjs proves it shows no dialog). No
 * count words: the arrays below are
 * the inventory, and a number beside them would be the second unchecked claim that caused issue #280 --
 * in this very comment, which said "eleven" while the array three lines down said twenty-one. Two
 * invariants are locked here: there
 * is still NO raw-log tool (no name contains "log"), and every WRITE tool is `sequential` so two writes
 * cannot interleave. This test is the deliberate record that model-callable writes were added on purpose
 * -- gated by an operator confirm (behaviour proven in crud.test.mjs), not tool absence.
 *
 * This comment described ELEVEN tools for as long as the array below said twenty-one, three lines apart,
 * and the two spec entries that carry the same enumeration had drifted identically (issue #280). That is
 * why the spec scan below exists rather than a fourth hand-maintained copy.
 */
const WRITE_TOOLS = ["dispatch_merge_stop", "dispatch_merge_shadow", "dispatch_trigger_fire", "dispatch_set", "dispatch_trigger_add", "dispatch_trigger_edit", "dispatch_trigger_delete", "dispatch_trigger_off", "dispatch_trigger_on", "dispatch_trigger_name", "dispatch_pause_add", "dispatch_pause_edit", "dispatch_pause_delete", "dispatch_limit_add", "dispatch_limit_edit", "dispatch_limit_delete", "dispatch_wait_cancel", "dispatch_project_add", "dispatch_project_edit", "dispatch_project_delete", "dispatch_priorities_set", "dispatch_envelope_set"];
test("registers exactly the read/control/enqueue/write tools, and never a raw-log tool", async () => {
  const { calls } = await loadRegistered();
  const names = calls.registerTool.map((t) => t.name).sort();
  assert.equal(calls.registerTool.length, 53, "all fifty-three documented tools");
  assert.deepEqual(names, [
    "dispatch_allocation_revert",
    "dispatch_allocations",
    "dispatch_artifact_pin",
    "dispatch_artifact_unpin",
    "dispatch_cancel",
    "dispatch_capacity",
    "dispatch_connections",
    "dispatch_costs",
    "dispatch_envelope_set",
    "dispatch_failed",
    "dispatch_hosts",
    "dispatch_limit_add",
    "dispatch_limit_delete",
    "dispatch_limit_edit",
    "dispatch_limits",
    "dispatch_merge_shadow",
    "dispatch_merge_stop",
    "dispatch_models",
    "dispatch_pause",
    "dispatch_pause_add",
    "dispatch_pause_delete",
    "dispatch_pause_edit",
    "dispatch_pauses",
    "dispatch_priorities_set",
    "dispatch_project_add",
    "dispatch_project_delete",
    "dispatch_project_edit",
    "dispatch_projects",
    "dispatch_remove_failed",
    "dispatch_rerun",
    "dispatch_resident_pause",
    "dispatch_resident_restart",
    "dispatch_resident_resume",
    "dispatch_resume",
    "dispatch_retry_failed",
    "dispatch_run",
    "dispatch_runs",
    "dispatch_secrets",
    "dispatch_set",
    "dispatch_setup",
    "dispatch_status",
    "dispatch_trigger_add",
    "dispatch_trigger_delete",
    "dispatch_trigger_edit",
    "dispatch_trigger_fire",
    "dispatch_trigger_name",
    "dispatch_trigger_off",
    "dispatch_trigger_on",
    "dispatch_triggers",
    "dispatch_wait_cancel",
    "dispatch_waiting",
    "dispatch_waits",
    "dispatch_work",
  ]);
  for (const name of names) {
    assert.ok(!/log/.test(name), `no raw-log tool: ${name}`);
  }
  for (const name of WRITE_TOOLS) {
    assert.equal(toolByName(calls, name).executionMode, "sequential", `${name} is sequential`);
  }
  for (const tool of calls.registerTool) {
    assert.equal(typeof tool.execute, "function", `${tool.name}.execute is a function`);
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.parameters && tool.parameters.type === "object", `${tool.name} has an object param schema`);
  }
});

test("dispatch_capacity is a read: not sequential, a window and a host its only params, and a window it does not offer is an error (#599)", async () => {
  const { calls } = await loadRegistered();
  const tool = toolByName(calls, "dispatch_capacity");
  assert.equal(tool.executionMode, undefined, "a read tool, never sequential");
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), ["host", "window"]);
  assert.match(tool.description, /^Read-only\./);
  assert.match(tool.description, /a machine busy with other work reads as idle/);
  await assert.rejects(() => tool.execute("call-1", { window: "1y" }), /window must be one of 24h, 7d, 30d/);
});

/**
 * `dispatch_run` is the one PAID, model-callable enqueue. Its description must flag the paid, gated,
 * no-undo nature (an operator or a model reading it should see the risk), and it is sequential so two
 * enqueues cannot interleave. Its params are the three job inputs ONLY -- no spend knob.
 */
test("dispatch_run advertises PAID/ai-trigger/no-force, is sequential, and takes no spend knob", async () => {
  const { calls } = await loadRegistered();
  const run = toolByName(calls, "dispatch_run");
  assert.match(run.description, /PAID/, "flags that the run is paid");
  assert.match(run.description, /ai-trigger/, "names the committed opt-in gate");
  assert.match(run.description, /no force/, "states there is no force option for a dirty tree");
  assert.match(run.description, /run\.command/, "says commands (issue #189) are never AI-triggerable via this tool");
  assert.equal(run.executionMode, "sequential");
  const props = run.parameters.properties ?? {};
  // Exactly {folder, flow, task}: the command exclusion (issue #189) is STRUCTURAL here -- there is no
  // `command` param to misuse, and the slash-leading-flow refusal in enqueueDispatchRun is only the
  // backstop for a command smuggled into the flow field.
  assert.deepEqual(Object.keys(props).sort(), ["flow", "folder", "task"], "exactly the three job inputs");
  assert.ok(!("command" in props), "no command param: commands stay structurally out of dispatch_run's reach");
  for (const knob of ["model", "maxTurns", "dailyCap", "weeklyCap", "monthlyCap", "concurrency", "softHoldPct"]) {
    assert.ok(!(knob in props), `no spend-knob param: ${knob}`);
  }
});

test("pause/resume are sequential; the reads leave executionMode default", async () => {
  const { calls } = await loadRegistered();
  assert.equal(toolByName(calls, "dispatch_pause").executionMode, "sequential");
  assert.equal(toolByName(calls, "dispatch_resume").executionMode, "sequential");
  assert.equal(toolByName(calls, "dispatch_status").executionMode, undefined);
  assert.equal(toolByName(calls, "dispatch_runs").executionMode, undefined);
});

test("dispatch_runs advertises that raw logs are off-limits, and its params are optional", async () => {
  const { calls } = await loadRegistered();
  const runs = toolByName(calls, "dispatch_runs");
  assert.match(runs.description, /not available to tools/);
  const props = runs.parameters.properties ?? {};
  assert.ok(props.limit && props.jobId, "limit and jobId are declared");
  const required = runs.parameters.required ?? [];
  assert.ok(!required.includes("limit") && !required.includes("jobId"), "both are optional");
});

/**
 * dispatch_runs.execute reads the durable history off disk (self-closing one-shot, offline-testable via a
 * temp logsDir). The load-bearing assertion: even with a `.log` sitting beside the `.json`, the returned
 * text carries only the PII-free record and never a byte of the raw log.
 */
test("dispatch_runs.execute returns run records as JSON and never any .log content", async () => {
  const prevLogsDir = process.env.PI_LOGS_DIR;
  // The run list also reads the deployment's mirror in Valkey. Name one no client can be built for, so that read fails
  // at once and the list says so (issue #1121): left unset, it dialled redis://127.0.0.1:6379, a developer's own Redis.
  const prevValkeyUrl = process.env.VALKEY_URL;
  process.env.VALKEY_URL = "not-a-url";
  const dir = tempDir("admin-runtool-");
  const record = {
    jobId: "j-log",
    target: "o/r#1",
    flow: "fix",
    outcome: "completed",
    reason: null,
    turns: 3,
    endedAt: "2026-07-21T00:00:00.000Z",
  };
  writeFileSync(join(dir, "j-log.json"), JSON.stringify(record));
  writeFileSync(join(dir, "j-log.log"), "SECRET_LOG_MARKER raw container bytes");
  process.env.PI_LOGS_DIR = dir;

  try {
    const { calls } = await loadRegistered();
    const runs = toolByName(calls, "dispatch_runs");

    const list = await runs.execute("call-1", {});
    const listText = list.content[0].text;
    const parsed = JSON.parse(listText);
    // `{runs, hosts, mirror}` since issue #57, deliberately, not a bare array. This surface's own doctrine
    // is the reason: typed dollars carry their `class` so a model cannot launder an estimate into a fact by
    // dropping the label, and a bare array holding an unstated fraction of a fleet's runs is that same
    // laundering. `mirror` is how a consumer knows whether the list is the whole deployment.
    assert.ok(Array.isArray(parsed.runs) && parsed.runs.some((r) => r.jobId === "j-log"), "returns the record");
    assert.deepEqual(parsed.hosts, [], "a pre-#57 record names no host and none is invented");
    assert.equal(typeof parsed.mirror, "string", "and the completeness of the list is always stated");
    assert.match(parsed.mirror, /^unreachable/, "the mirror read reached no Valkey");
    // THE LOAD-BEARING ASSERTION, unchanged: not one byte of the raw .log reaches a tool result.
    assert.ok(!listText.includes("SECRET_LOG_MARKER"), "list path never carries raw .log bytes");

    const one = await runs.execute("call-2", { jobId: "j-log" });
    const oneText = one.content[0].text;
    assert.equal(JSON.parse(oneText).jobId, "j-log", "jobId path returns the single record");
    assert.ok(!oneText.includes("SECRET_LOG_MARKER"), "jobId path never carries raw .log bytes");
  } finally {
    process.env.PI_LOGS_DIR = prevLogsDir;
    if (prevValkeyUrl === undefined) delete process.env.VALKEY_URL; else process.env.VALKEY_URL = prevValkeyUrl;
  }
});

/**
 * pause/resume.execute route into setQueuePaused, whose pause/resume/unreachable outcomes are covered live
 * in read-model.test.mjs against a fake queue. They are not injectable at the tool boundary (execute reads
 * process.env and constructs its own connection), so here we assert only the registration shape and defer
 * the live behaviour to the read-model tests -- exercising them here would depend on a running Valkey.
 */
test("pause/resume tools expose an execute function (behaviour lives in read-model tests)", async () => {
  const { calls } = await loadRegistered();
  assert.equal(typeof toolByName(calls, "dispatch_pause").execute, "function");
  assert.equal(typeof toolByName(calls, "dispatch_resume").execute, "function");
});

test("runs renders into the pi-dispatch-admin channel with triggerTurn unset", async () => {
  const { calls, def } = await loadRegistered();
  await def.handler("runs", fakeCtx().ctx);
  assert.equal(calls.sendMessage.length, 1);
  const [message, options] = calls.sendMessage[0];
  assert.equal(message.customType, "pi-dispatch-admin");
  assert.equal(message.display, true);
  assert.equal(typeof message.content, "string");
  assert.ok(!options || !options.triggerTurn, "must never trigger a paid turn to observe state");
});

/** Run `fn` with `vars` set in process.env (undefined deletes), restoring every one after. */
async function withEnv(vars, fn) {
  const prev = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(vars)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("bare insights prints the console's spend screen address for the window, says how to start it, and writes and sends nothing", async () => {
  // The insights move to the console: the command is a pointer now. Nothing reaches model context, nothing is written
  // (no graph dir exists to write to), and no browser is spawned.
  await withEnv({ PI_CONSOLE_LISTEN: undefined, PI_CONSOLE_BIND_PUBLIC: undefined, PI_GRAPH_DIR: "/must/not/be/used" }, async () => {
    const { calls, def } = await loadRegistered();
    const view = fakeCtx({ withCustom: true });
    await def.handler("insights", view.ctx);
    assert.equal(calls.sendMessage.length, 0, "nothing goes into model context");
    assert.equal(view.notes.length, 1);
    const [text, level] = view.notes[0];
    assert.equal(level, "info");
    assert.deepEqual(text.split("\n"), [
      "insights are on the operator console's spend screen:",
      "http://pi-dispatch.localhost:4790/spend?range=30d",
      "PI_CONSOLE_LISTEN is not set, so that is the console's default address; if the console is not running, start it with pi-dispatch-console serve, or keep it running with pi-dispatch service install --console (docs/console.md)",
    ], "the default window is 30d, the page's own");
    const seven = fakeCtx({ withCustom: true });
    await def.handler("insights 7d", seven.ctx);
    assert.match(seven.notes[0][0], /\nhttp:\/\/pi-dispatch\.localhost:4790\/spend\?range=7d\n/);
  });
  await withEnv({ PI_CONSOLE_LISTEN: "[::1]:4811" }, async () => {
    const { def } = await loadRegistered();
    const view = fakeCtx({ withCustom: true });
    await def.handler("insights mtd", view.ctx);
    assert.deepEqual(view.notes[0][0].split("\n").slice(1), ["http://pi-dispatch.localhost:4811/spend?range=mtd", "if the console is not running, start it with pi-dispatch-console serve, or keep it running with pi-dispatch service install --console (docs/console.md)"], "the deployment's own port, at localhost, which names ::1 too (issue #882)");
  });
});

test("insights whatif prints the console's what-if address; a unix socket gets the tunnel, a refused address the fix", async () => {
  const { mod } = await loadRegistered();
  const notesOf = (tokens, env) => {
    const notes = [];
    mod.insightsLink(tokens, (m, l) => notes.push([m, l]), env);
    return notes;
  };
  const [what] = notesOf(["insights", "whatif", "anthropic/claude-sonnet-4-5", "--flow", "tidy"], { PI_CONSOLE_LISTEN: "127.0.0.1:4790" });
  assert.equal(what[0].split("\n")[1], "http://pi-dispatch.localhost:4790/spend/breakdown?range=30d&whatif=anthropic%2Fclaude-sonnet-4-5&flow=tidy");
  // A model id may hold a slash after the provider's (an OpenRouter id): the target splits on the first one.
  assert.match(notesOf(["insights", "whatif", "openrouter/anthropic/claude-x", "--flow", "fix"], {})[0][0], /whatif=openrouter%2Fanthropic%2Fclaude-x&flow=fix/);
  const [unix] = notesOf(["insights"], { PI_CONSOLE_LISTEN: "unix:/run/pd/console.sock" });
  assert.equal(unix[0].split("\n")[1], "the console listens on the unix socket /run/pd/console.sock: ssh -L 4790:/run/pd/console.sock <this host>, then open http://pi-dispatch.localhost:4790/spend?range=30d");
  const [bad] = notesOf(["insights"], { PI_CONSOLE_LISTEN: "0.0.0.0:4790" });
  assert.match(bad[0], /the console's address is not usable: /);
  assert.match(bad[0], /fix PI_CONSOLE_LISTEN in the deployment's \.env, start the console with pi-dispatch-console serve, and open \/spend\?range=30d/);
  // A socket path is one shell word in the pasted ssh line, whatever it holds; a control byte is refused, not quoted.
  const tunnel = (path) => notesOf(["insights"], { PI_CONSOLE_LISTEN: `unix:${path}` })[0][0].split("\n")[1];
  assert.match(tunnel("/run/my pd/c;$(id)'x.sock"), / ssh -L 4790:'\/run\/my pd\/c;\$\(id\)'\\''x\.sock' <this host>, then open /);
  assert.match(tunnel("/run/pd/a\u001b[2Jb.sock"), /^the console's address is not usable: PI_CONSOLE_LISTEN unix socket path holds a control character/);
  // Port 0 is a port only the running console knows, and an any-address bind is no address to open: neither is printed.
  const [zero] = notesOf(["insights"], { PI_CONSOLE_LISTEN: "127.0.0.1:0" });
  assert.equal(zero[0].split("\n")[1], "the console listens on a port the OS picks (PI_CONSOLE_LISTEN port 0), so its address is not known here: pi-dispatch-console serve prints it; open /spend?range=30d there");
  assert.ok(!zero[0].includes(":0/"), "no :0 URL");
  for (const listen of ["0.0.0.0:4790", "[::]:4790", "[0:0:0:0:0:0:0:0]:4790"]) {
    const lines = notesOf(["insights"], { PI_CONSOLE_LISTEN: listen, PI_CONSOLE_BIND_PUBLIC: "1" })[0][0].split("\n");
    assert.deepEqual(lines.slice(1), ["http://<this host>:4790/spend?range=30d", "the console binds every address of this host, so open it by this host's name or address; if the console is not running, start it with pi-dispatch-console serve, or keep it running with pi-dispatch service install --console (docs/console.md)"], listen);
  }
  assert.match(notesOf(["insights"], { PI_CONSOLE_LISTEN: "192.168.1.5:4790", PI_CONSOLE_BIND_PUBLIC: "1" })[0][0], /\nhttp:\/\/192\.168\.1\.5:4790\/spend\?range=30d\n/, "a named public address is printed as it is");
  // A target or flow the console page would refuse 400 is never printed as a URL: the usage line instead.
  for (const tokens of [["insights", "whatif", "noslash", "--flow", "tidy"], ["insights", "whatif", "a/b", "--flow", "Bad Flow"], ["insights", "whatif", "a/b", "--flow"], ["insights", "whatif", "a/b", "tidy"], ["insights", "whatif", "a/<b>", "--flow", "tidy"], ["insights", "whatif", "a/b", "--flow", "tidy", "extra"]]) {
    const n = notesOf(tokens, {});
    assert.equal(n.length, 1, tokens.join(" "));
    assert.equal(n[0][1], "warning", tokens.join(" "));
    assert.match(n[0][0], /^usage: \/dispatch insights/, tokens.join(" "));
  }
});

test("the dashboard's i key shows the console's insights address between overlays", async () => {
  const { mod } = await loadRegistered();
  await withEnv({ PI_CONSOLE_LISTEN: "127.0.0.1:4799" }, async () => {
    const notes = [];
    await mod.handleDashboardAction({ action: "openInsights" }, {}, { ui: { notify: (m, l) => notes.push([m, l]) } });
    assert.equal(notes.length, 1);
    assert.equal(notes[0][1], "info");
    assert.equal(notes[0][0].split("\n")[1], "http://pi-dispatch.localhost:4799/spend?range=30d");
  });
});

test("/dispatch console --link: the link reaches notify alone, never the model, and no tool carries it (issue #708)", async () => {
  // A real console stand-in on a unix socket (answers /healthz as the console does), a real tokens file, the real
  // audit log and code drop: the whole command as the operator types it. A socket listener never opens a browser.
  const { createServer } = await import("node:http");
  const { addToken } = await import("@edgehero/pi-dispatch/console-tokens");
  const dir = tempDir("admin-wiring-console-");
  const socketPath = join(dir, "c.sock");
  const tokensPath = join(dir, "console-tokens.json");
  const added = addToken({ path: tokensPath, name: "alice", role: "operator" });
  assert.ok(added.token, JSON.stringify(added));
  const server = createServer((req, res) => {
    res.writeHead(req.url === "/healthz" ? 200 : 404);
    res.end(req.url === "/healthz" ? "ok" : "");
  });
  await new Promise((r) => server.listen(socketPath, r));
  try {
    await withEnv({ PI_CONSOLE_LISTEN: `unix:${socketPath}`, PI_CONSOLE_TOKENS_FILE: tokensPath }, async () => {
      const { calls, def } = await loadRegistered();
      const view = fakeCtx({ withCustom: true });
      view.ctx.hasUI = true;
      view.ctx.mode = "tui";
      await def.handler("console runs --link", view.ctx);
      assert.equal(calls.sendMessage.length, 0, "nothing goes into model context");
      assert.equal(view.notes.length, 1);
      const [text, level] = view.notes[0];
      assert.equal(level, "info");
      assert.match(text, /the console: running/);
      const m = /sign-in link for "alice" \(through that tunnel; it works once, within 60 seconds\): (http:\/\/pi-dispatch\.localhost:4790\/login\/code#([A-Za-z0-9_-]{43})&next=\/runs)$/m.exec(text);
      assert.ok(m, text);
      assert.ok(!text.includes(added.token), "the token is never shown");
      // Issue #882: an asked-for --link makes a code to type beside the link, for the sign-in page through the same tunnel.
      const typed = /^or type the sign-in code ([0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}) at http:\/\/pi-dispatch\.localhost:4790\/login\?next=\/runs \(it works once, within 5 minutes\)$/m.exec(text);
      assert.ok(typed, text);
      assert.deepEqual(readdirSync(join(dir, "console-login-codes")).filter((f) => f.endsWith(".json")).length, 2, "two codes in the drop: the link's and the one to type");
      assert.ok(readdirSync(join(dir, "console-login-codes")).includes(".short-code-salt"), "and the drop's salt for short codes");
      const auditDir = join(process.env.PI_LOGS_DIR, "console-audit");
      const rows = readdirSync(auditDir).filter((f) => f.endsWith(".jsonl")).flatMap((f) => readFileSync(join(auditDir, f), "utf8").trim().split("\n").map((l) => JSON.parse(l)));
      const row = rows.findLast((r) => r.action === "login-code");
      assert.deepEqual([row.actor.role, row.kind, row.target, row.outcome], ["panel", "link-and-short-code", "alice", "ok"]);
      assert.ok(!JSON.stringify(rows).includes(m[2]), "the audit row never holds the code");
      assert.ok(!JSON.stringify(rows).includes(typed[1]) && !JSON.stringify(rows).includes(typed[1].replace("-", "")), "nor the code to type");
      assert.ok(!calls.registerTool.some((t) => /console|link|login/.test(t.name)), "no tool exposes the command");

      // Without pi's UI (print mode) it refuses, and nothing more is minted.
      const headless = fakeCtx({ withCustom: false });
      await def.handler("console --link", headless.ctx);
      assert.match(headless.notes[0][0], /needs pi's interactive UI/);
      assert.equal(readdirSync(join(dir, "console-login-codes")).filter((f) => f.endsWith(".json")).length, 2);
      assert.equal(calls.sendMessage.length, 0);
    });
  } finally {
    await new Promise((r) => server.close(r));
  }
});

test("completions offer console, its page words and its flags", async () => {
  const { def } = await loadRegistered();
  assert.ok(def.getArgumentCompletions("con").some((i) => i.value === "console"));
  assert.deepEqual(def.getArgumentCompletions("console r").map((i) => i.value), ["console runs"]);
  assert.deepEqual(def.getArgumentCompletions("console runs --").map((i) => i.value), ["console runs --link", "console runs --no-link", "console runs --no-open"]);
  assert.deepEqual(def.getArgumentCompletions("console runs --link --").map((i) => i.value), ["console runs --link --no-open"], "--no-link contradicts --link");
  assert.deepEqual(def.getArgumentCompletions("console runs --no-link --").map((i) => i.value), ["console runs --no-link --no-open"]);
});

test("/dispatch console hands its default link the check of one deployment: the tokens file's folder against the address (issue #849)", () => {
  // Source-read: driving the real handler would probe a console, and the default address is a real one. The check
  // itself is console-command.test.mjs's; this holds that index.ts asks it of the folder the tokens file comes from.
  const src = readFileSync(fileURLToPath(new URL("../src/index.ts", import.meta.url)), "utf8");
  const block = /case "console": \{([\s\S]*?)\n {6}return;\n {4}\}/.exec(src)?.[1];
  assert.ok(block, "the console case must stay one block");
  assert.match(block, /const tokensPath = consoleTokensPathFor\(env, dir\);/);
  assert.match(block, /const exported = \(key: string\) => typeof process\.env\[key\] === "string" && !pointerState\(\)\.owned\.includes\(key\);/, "pi's own export, an empty one too, never a value the pointer layered in");
  assert.match(block, /const base = typeof dir === "string" && dir !== "" \? dir : tokensPath !== null \? process\.cwd\(\) : null;/, "the pointer's folder, else the one pi started in, as consoleTokensPathFor reads");
  assert.match(block, /const folder = base !== null && tokensPath !== null && inside\(base, tokensPath\) \? base : null;/, "a folder only for a tokens file inside it");
  assert.match(block, /tokensPath,\n/, "the same tokens path the check's folder was taken from");
  assert.match(block, /deployment: consoleDeploymentCheck\(\{ env, folder, exported: exported\("PI_CONSOLE_LISTEN"\) \}\),/);
});

test("USAGE and KNOWN_SUBCOMMANDS agree, member for member, in order", () => {
  // Two copies of one list (the string is what an operator reads, the array is what completion
  // offers), and until now nothing pinned them together -- the exact drift class this suite exists
  // for. Source-read because neither is exported, deliberately.
  const src = readFileSync(fileURLToPath(new URL("../src/index.ts", import.meta.url)), "utf8");
  const usage = /usage: \/dispatch <([^>]+)>/.exec(src);
  assert.ok(usage, "the USAGE string must keep its <a|b|c> shape");
  const fromUsage = usage[1].split("|");
  const arr = /const KNOWN_SUBCOMMANDS = \[([^\]]+)\]/s.exec(src);
  assert.ok(arr, "KNOWN_SUBCOMMANDS must stay a literal array");
  const fromArray = [...arr[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(fromUsage, fromArray, "a subcommand added to one list must be added to the other, in the same position");
});

/**
 * dispatch_costs.execute folds the on-disk history against the declared subscriptions with the REAL
 * pricing façade and returns TYPED dollars: every money value carries its `class`, so a model reading the
 * JSON cannot launder an estimate into a fact by dropping the label. Driven fully offline: a temp logs dir
 * holding one canned ledgered record, and a canned subscriptions file via PI_SUBSCRIPTIONS_FILE.
 */
test("dispatch_costs.execute returns the typed fold as JSON, class on every dollar, flow-filterable", async () => {
  const prevLogsDir = process.env.PI_LOGS_DIR;
  const prevSubs = process.env.PI_SUBSCRIPTIONS_FILE;
  const dir = tempDir("admin-coststool-");
  // One metered, ledgered run an hour ago -- inside any window, and no UTC-month-boundary hazard because
  // the test asks for the 7d window.
  const endedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  writeFileSync(
    join(dir, "cost-1.json"),
    JSON.stringify({
      jobId: "cost-1",
      target: "local:repo",
      flow: "fix",
      outcome: "completed",
      endedAt,
      provider: "anthropic",
      model: "claude-sonnet-4",
      tokens: { input: 1000, output: 500, total: 1500, cost: 0.5, metered: true, calls: 2, unpriced: 0, unresolved: 0 },
      usage: {
        v: 1,
        piAi: "1.2.3",
        truncated: 0,
        models: [{ provider: "anthropic", model: "claude-sonnet-4", calls: 2, input: 1000, output: 500, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, total: 1500, cost: 0.5 }],
      },
    }),
  );
  const subsFile = join(dir, "subscriptions.json");
  writeFileSync(
    subsFile,
    JSON.stringify({
      version: 1,
      subscriptions: [{ id: "kimi", vendor: "Moonshot AI", provider: "kimi-coding", models: ["*"], price: { amount: 90, currency: "USD", per: "month" } }],
    }),
  );
  process.env.PI_LOGS_DIR = dir;
  process.env.PI_SUBSCRIPTIONS_FILE = subsFile;

  try {
    const { calls } = await loadRegistered();
    const costs = toolByName(calls, "dispatch_costs");
    assert.equal(costs.executionMode, undefined, "a read tool, never sequential");

    const res = await costs.execute("call-1", { window: "7d" });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.window, "7d");
    assert.equal(parsed.fold.provenance.runsTotal, 1);
    assert.equal(parsed.fold.provenance.total.class, "metered", "the window total carries its class");
    assert.equal(parsed.fold.provenance.total.usd, 0.5);
    assert.equal(parsed.fold.byFlow[0].cost.class, "metered", "per-flow money is typed too");
    assert.equal(parsed.fold.byModel[0].cost.class, "metered", "per-model money is typed too");
    assert.equal(parsed.fold.plans[0].id, "kimi", "the declared subscription was read and scored");

    const filtered = await costs.execute("call-2", { window: "7d", flow: "other" });
    assert.equal(JSON.parse(filtered.content[0].text).fold.provenance.runsTotal, 0, "flow filters the fold's input records");

    // The repo filter (issue #242) applies at the same records level, so EVERY fold arm scopes. The
    // fixture's target is "local:repo", whose byRepo key is the repoOfTarget grammar's "local:repo".
    const repoHit = await costs.execute("call-3", { window: "7d", repo: "local:repo" });
    assert.equal(JSON.parse(repoHit.content[0].text).fold.provenance.runsTotal, 1, "the matching repo keeps its run");
    const repoMiss = await costs.execute("call-4", { window: "7d", repo: "acme/other" });
    const missFold = JSON.parse(repoMiss.content[0].text).fold;
    assert.equal(missFold.provenance.runsTotal, 0, "an unknown repo folds to empty");
    assert.deepEqual(missFold.byFlow, [], "every arm scopes -- no unfiltered sibling table");
  } finally {
    process.env.PI_LOGS_DIR = prevLogsDir;
    if (prevSubs === undefined) delete process.env.PI_SUBSCRIPTIONS_FILE;
    else process.env.PI_SUBSCRIPTIONS_FILE = prevSubs;
  }
});

test("issue #498: dispatch_costs.execute's repo filter: a bare repo folds every forge's runs, a qualified one only that forge's", async () => {
  const prevLogsDir = process.env.PI_LOGS_DIR;
  const prevSubs = process.env.PI_SUBSCRIPTIONS_FILE;
  const dir = tempDir("admin-costsrepo-");
  const endedAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  for (const [jobId, kind] of [["gh-1", "github"], ["fj-1", "forgejo"]]) {
    writeFileSync(join(dir, `${jobId}.json`), JSON.stringify({ jobId, kind, target: "acme/web#1", flow: "fix", outcome: "completed", endedAt, provider: "anthropic", model: "claude-sonnet-4", tokens: { input: 10, output: 5, total: 15, cost: 0.25, metered: true, calls: 1, unpriced: 0, unresolved: 0 } }));
  }
  process.env.PI_LOGS_DIR = dir;
  process.env.PI_SUBSCRIPTIONS_FILE = join(dir, "absent-subscriptions.json");
  try {
    const { calls } = await loadRegistered();
    const costs = toolByName(calls, "dispatch_costs");
    const runs = async (repo) => JSON.parse((await costs.execute("call", { window: "7d", repo })).content[0].text).fold.provenance.runsTotal;
    assert.equal(await runs("acme/web"), 2, "bare: the repo on every forge, today's result");
    assert.equal(await runs("github:acme/web"), 1, "qualified: one forge");
    assert.equal(await runs("forgejo:acme/web"), 1);
    assert.equal(await runs("gitlab:acme/web"), 0);
    const fold = JSON.parse((await costs.execute("call", { window: "7d" })).content[0].text).fold;
    assert.deepEqual(fold.byRepo.map((r) => r.key).sort(), ["forgejo:acme/web", "github:acme/web"], "the byRepo key is the qualified filter's spelling");
  } finally {
    if (prevLogsDir === undefined) delete process.env.PI_LOGS_DIR;
    else process.env.PI_LOGS_DIR = prevLogsDir;
    if (prevSubs === undefined) delete process.env.PI_SUBSCRIPTIONS_FILE;
    else process.env.PI_SUBSCRIPTIONS_FILE = prevSubs;
  }
});

test("logs renders in the overlay viewer and NEVER via sendMessage", async () => {
  const { calls, def } = await loadRegistered();
  const view = fakeCtx({ withCustom: true });
  await def.handler("logs some-job", view.ctx);
  assert.equal(view.customCalls.length, 1, "opened the overlay viewer");
  assert.equal(view.customCalls[0][1]?.overlay, true, "as an overlay");
  assert.equal(calls.sendMessage.length, 0, "raw logs must never enter model context");
});

test("logs with no overlay support fails loud and still never calls sendMessage", async () => {
  const { calls, def } = await loadRegistered();
  const noCustom = fakeCtx({ withCustom: false });
  await def.handler("logs some-job", noCustom.ctx);
  assert.equal(noCustom.customCalls.length, 0);
  assert.equal(calls.sendMessage.length, 0, "must not fall back to the model channel");
  assert.equal(noCustom.notes.length, 1, "must fail loud, not silently no-op");
  assert.equal(noCustom.notes[0][1], "error");
  assert.match(noCustom.notes[0][0], /never sent to the model|unavailable/);
});

test("logs without a jobId notifies usage without opening a viewer", async () => {
  const { calls, def } = await loadRegistered();
  const view = fakeCtx({ withCustom: true });
  await def.handler("logs", view.ctx);
  assert.equal(view.customCalls.length, 0);
  assert.equal(calls.sendMessage.length, 0);
  assert.match(view.notes[0][0], /usage/);
});

test("argument completion offers subcommands then run ids", async () => {
  const { def } = await loadRegistered();
  const subs = await def.getArgumentCompletions("s");
  assert.ok(Array.isArray(subs) && subs.some((i) => i.value === "status" || i.value === "settings"));
  assert.ok(subs.some((i) => i.value === "setup"), "setup completes as a first token");
  assert.deepEqual(await def.getArgumentCompletions("setu"), [{ value: "setup", label: "setup" }]);
  assert.deepEqual(await def.getArgumentCompletions("insi"), [{ value: "insights", label: "insights" }], "insights completes as a first token (issue #181)");
  // Completeness does not depend on another test's last history fixture.
  const prior = process.env.PI_LOGS_DIR;
  process.env.PI_LOGS_DIR = tempDir("admin-completion-empty-");
  try { assert.equal(await def.getArgumentCompletions("logs "), null); }
  finally { if (prior === undefined) delete process.env.PI_LOGS_DIR; else process.env.PI_LOGS_DIR = prior; }
  // No subcommand matches -> null.
  assert.equal(await def.getArgumentCompletions("zzz"), null);
});

test("argument completion offers the insights windows, whatif, then the priced catalog", async () => {
  const { def } = await loadRegistered();
  const all = await def.getArgumentCompletions("insights ");
  assert.deepEqual(all.map((i) => i.value), ["insights 7d", "insights 30d", "insights mtd", "insights whatif"]);
  const m = await def.getArgumentCompletions("insights m");
  assert.deepEqual(m, [{ value: "insights mtd", label: "mtd" }]);
  assert.equal(await def.getArgumentCompletions("insights zzz"), null);
  // The third level is the priced catalog -- the long-tail model picker now that no interactive
  // filter exists. The catalog is pi-ai's, so pin only the shape of one known-stable prefix hit.
  const targets = await def.getArgumentCompletions("insights whatif anthropic/");
  assert.ok(Array.isArray(targets) && targets.length > 0, "the catalog completes provider/id targets");
  assert.ok(targets.every((i) => /^insights whatif anthropic\//.test(i.value)), "prefix-filtered on the typed provider");
});

test("junk insights arguments answer usage with zero side effects; the removed verbs stay removed", async () => {
  // The new-grammar teaching path: a bad window, a bare whatif, a whatif with no --flow, the removed `html` verb and
  // the retired flags of the static export all answer INSIGHTS_USAGE and neither write nor send. And the removed
  // subcommands are unknown at the router, not silent aliases.
  const { calls, def } = await loadRegistered();
  for (const line of ["insights 12d", "insights whatif", "insights whatif foo/bar", "insights html", "insights --no-open", "insights 30d --full-paths"]) {
    const view = fakeCtx({ withCustom: true });
    await def.handler(line, view.ctx);
    assert.match(view.notes[0][0], /usage: \/dispatch insights/, `${line} answers the insights usage`);
    assert.equal(calls.sendMessage.length, 0, `${line} sends nothing`);
  }
  for (const line of ["costs", "graph"]) {
    const view = fakeCtx({ withCustom: true });
    await def.handler(line, view.ctx);
    assert.match(view.notes[0][0], /unknown subcommand/, `${line} is gone from the router`);
  }
});

test("argument completion offers the known settings keys for `set`/`unset`", async () => {
  const { def } = await loadRegistered();
  // "da" prefixes dailyCap, dailyTokenCap and (issue #501) dailyCostUsd, in KNOWN_KEYS order.
  const set = await def.getArgumentCompletions("set da");
  assert.deepEqual(set, [
    { value: "set dailyCap", label: "dailyCap" },
    { value: "set dailyTokenCap", label: "dailyTokenCap" },
    { value: "set dailyCostUsd", label: "dailyCostUsd" },
  ]);
  const unset = await def.getArgumentCompletions("unset con");
  assert.deepEqual(unset, [{ value: "unset concurrency", label: "concurrency" }]);
  // No key matches -> null.
  assert.equal(await def.getArgumentCompletions("set zzz"), null);
});

/**
 * `set`/`unset` write the overlay through the read-model against a real temp file (writeOverlay is battle-
 * tested; a real fs keeps these honest). pause/resume at the handler level are NOT retested here: they route
 * straight into `setQueuePaused`, whose pause/resume/unreachable outcomes are covered in read-model.test.mjs,
 * and exercising them here would depend on a live Valkey.
 */
function withSettingsFile() {
  const file = join(tempDir("admin-settings-"), "settings.json");
  process.env.PI_SETTINGS_FILE = file;
  return file;
}

test("set with an unknown key (wrong case) errors and never writes the file", async () => {
  const { calls, def } = await loadRegistered();
  const file = withSettingsFile();
  const ctx = fakeCtx();
  await def.handler("set dailycap 5", ctx.ctx);
  assert.equal(ctx.notes[0][1], "error");
  assert.match(ctx.notes[0][0], /unknown key/);
  assert.equal(existsSync(file), false, "an unknown-key set touches no file");
  assert.equal(calls.sendMessage.length, 0, "write acks go to notify, never the model channel");
});

test("set concurrency 11 is rejected by the validator and writes nothing", async () => {
  const { def } = await loadRegistered();
  const file = withSettingsFile();
  const ctx = fakeCtx();
  await def.handler("set concurrency 11", ctx.ctx);
  assert.equal(ctx.notes[0][1], "error");
  assert.match(ctx.notes[0][0], /concurrency/);
  assert.equal(existsSync(file), false);
});

test("set dailyCap abc is rejected (NaN coercion) and writes nothing", async () => {
  const { def } = await loadRegistered();
  const file = withSettingsFile();
  const ctx = fakeCtx();
  await def.handler("set dailyCap abc", ctx.ctx);
  assert.equal(ctx.notes[0][1], "error");
  assert.match(ctx.notes[0][0], /dailyCap/);
  assert.equal(existsSync(file), false);
});

test("set dailyCap 5 coerces the numeric string, persists it, and acks via notify", async () => {
  const { calls, def } = await loadRegistered();
  const file = withSettingsFile();
  const ctx = fakeCtx();
  await def.handler("set dailyCap 5", ctx.ctx);
  assert.equal(ctx.notes[0][1], "info");
  assert.match(ctx.notes[0][0], /set dailyCap = 5/);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { dailyCap: 5 }, "coerced to a JSON number");
  assert.equal(calls.sendMessage.length, 0);
});

test("set maxCostUsd keeps the typed dollar text, refuses a widened spelling, and a dollar window is written as typed (#501)", async () => {
  const { def } = await loadRegistered();
  const file = withSettingsFile();
  const ok = fakeCtx();
  await def.handler("set maxCostUsd 2.50", ok.ctx);
  assert.equal(ok.notes[0][1], "info");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { maxCostUsd: "2.50" }, "as typed, never Number()'d");
  for (const [line, why] of [["set maxCostUsd 1e3", /maxCostUsd must be a dollar amount/], ["set maxCostUsd 0x10", /maxCostUsd must be a dollar amount/], ["set dailyCostUsd 1.1234567", /dailyCostUsd must be a dollar amount/]]) {
    const ctx = fakeCtx();
    await def.handler(line, ctx.ctx);
    assert.equal(ctx.notes[0][1], "error", line);
    assert.match(ctx.notes[0][0], why, line);
  }
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { maxCostUsd: "2.50" }, "the refused writes left the file alone");
  // The windows are enforced (issue #501, part 3), so a valid one is written like any other dollar key, as typed.
  const win = fakeCtx();
  await def.handler("set dailyCostUsd 25.00", win.ctx);
  assert.equal(win.notes[0][1], "info");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { maxCostUsd: "2.50", dailyCostUsd: "25.00" });
});

test("unset removes a key, leaving a valid empty overlay", async () => {
  const { def } = await loadRegistered();
  const file = withSettingsFile();
  await def.handler("set model claude-x", fakeCtx().ctx);
  const ctx = fakeCtx();
  await def.handler("unset model", ctx.ctx);
  assert.equal(ctx.notes[0][1], "info");
  assert.match(ctx.notes[0][0], /unset model/);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), {}, "empty overlay is a valid written state");
});

/**
 * The runtime version advisory (issue #96): a pi that differs from the tested pin loads normally
 * and says so ONCE, at "info" -- a heads-up, not a warning, and never a refusal. The comparison is
 * the exported pure computePiVersionAdvisory (unit-testable without faking a pi install); the drain
 * lives in dispatch() before the sub switch, so any subcommand passes it. Under the pinned devDep
 * pi VERSION === SUPPORTED_PI_VERSION and the natural advisory is unset, so the drain is armed via
 * the obviously-test-only setter (deployment-pointer's resetForTests precedent).
 */
test("the version advisory: pure comparison, and the drain fires once per process at info", async () => {
  const { mod, def } = await loadRegistered();

  assert.equal(mod.computePiVersionAdvisory("0.99.1", "0.99.1"), undefined, "equal versions: nothing to say");
  assert.equal(
    mod.computePiVersionAdvisory("0.0.0", "0.99.1"),
    undefined,
    "pi's own unreadable-package fallback means UNKNOWN, not different -- no bogus mismatch",
  );
  const msg = mod.computePiVersionAdvisory("1.0.0", "0.99.1");
  assert.match(msg, /running on pi 1\.0\.0/, "names the runtime version");
  assert.match(msg, /tested with pi 0\.99\.1/, "names the tested version");
  assert.match(msg, /things should work/, "reassures rather than scares");
  assert.match(msg, /@edgehero\/pi-dispatch-admin/, "points at the upgrade that resolves it");

  mod._setPiVersionAdvisoryForTests("canned version advisory");
  const first = fakeCtx();
  await def.handler("runs", first.ctx);
  const drained = first.notes.filter(([m]) => m === "canned version advisory");
  assert.equal(drained.length, 1, "surfaced exactly once");
  assert.equal(drained[0][1], "info", "an advisory, not a warning");
  const second = fakeCtx();
  await def.handler("runs", second.ctx);
  assert.equal(
    second.notes.filter(([m]) => m === "canned version advisory").length,
    0,
    "once per process: the second /dispatch stays quiet",
  );
});

/**
 * The CI canary (.github/scripts/admin-pi-canary.mjs) keeps its OWN copies of the pinned-api needle
 * list and the USED_API member list -- pinned-extension-api.test.mjs asserts the PIN and cannot be
 * imported by a CI script without becoming one. This test is the anti-drift bolt both directions:
 * the canary's members must deepEqual the real USED_API export, and its needles must deepEqual the
 * literals in pinned-extension-api.test.mjs (parsed from the test's own source -- reading it is
 * fine, editing it is not) AND still appear in the pinned types.d.ts. A stale canary list fails the
 * suite here instead of silently probing the wrong surface in CI.
 */
test("the canary's needle/member lists cannot drift from the pinned test or USED_API", async () => {
  const { mod } = await loadRegistered();
  const canary = await import(new URL("../../.github/scripts/admin-pi-canary.mjs", import.meta.url));

  assert.deepEqual(
    [...canary.USED_API_MEMBERS].sort(),
    [...mod.USED_API].sort(),
    "the canary's USED_API_MEMBERS drifted from the real USED_API export",
  );

  const pinnedTestSrc = readFileSync(fileURLToPath(new URL("./pinned-extension-api.test.mjs", import.meta.url)), "utf8");
  const needleBlock = pinnedTestSrc.match(/const needles = \[([\s\S]*?)\];/);
  assert.ok(needleBlock, "could not find the needles literal in pinned-extension-api.test.mjs");
  const pinnedNeedles = [...needleBlock[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(pinnedNeedles.length > 0, "expected at least one pinned needle");
  assert.deepEqual(
    [...canary.NEEDLES].sort(),
    [...pinnedNeedles].sort(),
    "the canary's NEEDLES drifted from pinned-extension-api.test.mjs's list",
  );

  const typesSrc = readFileSync(
    fileURLToPath(new URL("../../node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts", import.meta.url)),
    "utf8",
  );
  for (const needle of canary.NEEDLES) {
    assert.ok(typesSrc.includes(needle), `canary needle "${needle}" is not in the PINNED types.d.ts`);
  }
});

test("no write tool exposes a `replicas` parameter -- a spend multiplier stays a reviewed file edit", async () => {
  // docs/replicas.md and INT-TRIGGERS-FILE-CONTRACT both assert this and nothing tested it. It mattered
  // less while replicas were github-only and the loader refused three of the four forges outright; since
  // #187 the field is legal on every webhook trigger the model can author, so the ONLY thing keeping a
  // spend multiplier off the model-callable surface is the absence of the parameter. Structural, like
  // dispatch_run's missing `command` param above.
  const { calls } = await loadRegistered();
  for (const name of ["dispatch_trigger_add", "dispatch_trigger_edit"]) {
    const tool = toolByName(calls, name);
    const keys = Object.keys(tool.parameters.properties ?? {});
    assert.equal(keys.includes("replicas"), false, `${name} must expose no replicas parameter (got ${keys.join(", ")})`);
    assert.equal(keys.includes("replica"), false, `${name} must expose no replica parameter either`);
  }
});

test("dispatch_trigger_add can actually SEND every field buildTriggerEntry reads", async () => {
  // `repository` was read by buildTriggerEntry and stripped by the schema, so an azure label/comment
  // trigger was unauthorable by the model: refused at the write for want of a field it had no way to send.
  // Found while widening the tool's forge description for #187.
  const { calls } = await loadRegistered();
  const keys = Object.keys(toolByName(calls, "dispatch_trigger_add").parameters.properties ?? {});
  assert.ok(keys.includes("repository"), "an azure label/comment trigger needs run.repository");
  assert.ok(keys.includes("forge"), "and the forge that makes it required");
});

// Issue #737: the add tool's fields are its arms' (write-plans.mjs TRIGGER_ADD_FIELDS, derived from buildTriggerEntry).
test("dispatch_trigger_add's schema offers only fields some kind takes, every one but `any`, and reviewState as a list", async () => {
  const { TRIGGER_ADD_FIELDS } = await import("../src/write-plans.mjs");
  const { calls } = await loadRegistered();
  const props = toolByName(calls, "dispatch_trigger_add").parameters.properties ?? {};
  const keys = Object.keys(props);
  const taken = new Set(Object.values(TRIGGER_ADD_FIELDS).flat());
  assert.deepEqual(keys.filter((k) => !taken.has(k)), [], "no schema field is one no kind takes (it would be refused on every call)");
  // `any` is the triggers file's own spelling of `labels`, which the arms read as a fallback; the schema offers the
  // model one name for the field, `labels`, so this one difference is by design.
  assert.deepEqual([...taken].filter((k) => !keys.includes(k)), ["any"]);
  assert.deepEqual(props.reviewState, { type: "array", items: { type: "string" } }, "a list of verdicts, judged by the loader at the write");
});

test("dispatch_trigger_add refuses a field its kind does not take before the operator is asked, and carries reviewState into the confirm", async () => {
  const { calls } = await loadRegistered();
  const tool = toolByName(calls, "dispatch_trigger_add");
  // A triggers file of this test's own, so the plan reads no deployment's real one.
  const triggers = join(tempDir("admin-trigger-add-"), "triggers.json");
  writeFileSync(triggers, JSON.stringify({ triggers: [] }));
  process.env.PI_TRIGGERS_FILE = triggers;
  const asked = [];
  const ctx = { hasUI: true, ui: { confirm: async (title, message) => (asked.push({ title, message }), false), notify() {} } };
  await assert.rejects(() => tool.execute("id", { kind: "pull_request", flow: "fix", action: ["opened"], repository: "web" }, undefined, undefined, ctx), /^Error: dispatch_trigger_add does not take repository for a pull_request trigger; it takes kind, action, reviewState, /);
  await assert.rejects(() => tool.execute("id", { kind: "label", flow: "fix", labels: ["bug"], "colour name": "red" }, undefined, undefined, ctx), /does not take a field it was sent for a label trigger/);
  assert.deepEqual(asked, [], "no confirm was shown for a refused call");
  await tool.execute("id", { kind: "pull_request", flow: "fix", action: ["review_submitted"], reviewState: ["approved"] }, undefined, undefined, ctx);
  assert.equal(asked.length, 1);
  assert.match(asked[0].message, /"reviewState":\["approved"\]/, "the operator approves the narrowing they were asked for");
  assert.deepEqual(JSON.parse(readFileSync(triggers, "utf8")), { triggers: [] }, "a declined confirm writes nothing");
});

test("NO tool exposes a secrets parameter, and none can reach the overlay key either (#225)", async () => {
  // Two doors, and both have to stay shut.
  //
  // The first is the trigger writers. `run.secrets` binds live vault credentials to a job, which is the
  // plainest possible "capability the model would GAIN" -- the test index.ts already applies to run.image
  // and run.resume. Structural, like the replicas absence above.
  //
  // A `secretsProfile` parameter is absent too, and for a reason worth writing down rather than treating
  // as an oversight: parseTriggers refuses a profile that resolves nothing, and no tool can write
  // `run.secrets`, so a model-callable profile picker could not produce a valid trigger even once. It
  // would be a control that looks like a grant and is only ever an error.
  const { calls } = await loadRegistered();
  for (const tool of calls.registerTool) {
    const keys = Object.keys(tool.parameters?.properties ?? {});
    for (const forbidden of ["secrets", "secretsProfile", "secretProfiles"]) {
      assert.equal(keys.includes(forbidden), false, `${tool.name} must expose no ${forbidden} parameter (got ${keys.join(", ")})`);
    }
  }

  // The second door is `dispatch_set`, whose `key` is an open string narrowed at runtime against
  // KNOWN_KEYS. `secretProfiles` maps a name to an absolute path the worker EXECUTES, so its absence from
  // that array is the only thing between the model and a host exec path. OPERATOR_ONLY_KEYS exists so the
  // omission has a name; this asserts the two sets never overlap.
  const { KNOWN_KEYS, OPERATOR_ONLY_KEYS } = await import("@edgehero/pi-dispatch/runtime-settings");
  assert.ok(OPERATOR_ONLY_KEYS.includes("secretProfiles"));
  for (const key of OPERATOR_ONLY_KEYS) {
    assert.equal(KNOWN_KEYS.includes(key), false, `${key} must stay out of KNOWN_KEYS, or dispatch_set can set it`);
  }

  // And the tool's own description must not advertise it either: the description is what the model reads.
  const set = toolByName(calls, "dispatch_set");
  assert.equal(/secretProfiles/.test(set.description ?? ""), false);
});

test("run.portfolio is reviewed-file-only: no tool parameter, and buildTriggerEntry cannot produce it on any kind (#505)", async () => {
  // Budget authority, `run.secrets`' reasoning one field over: a model-callable writer that could flag a cron trigger
  // would let the model grant itself the plan channel. Two doors again. The schema door: no tool takes a `portfolio`
  // parameter. The builder door: even a call that sends one anyway (top level or inside `run`, as an extra field the
  // schema would strip) gets an entry with no `portfolio` key, because every arm writes fixed keys.
  const { calls, mod } = await loadRegistered();
  for (const tool of calls.registerTool) {
    const keys = Object.keys(tool.parameters?.properties ?? {});
    assert.equal(keys.includes("portfolio"), false, `${tool.name} must expose no portfolio parameter (got ${keys.join(", ")})`);
  }
  const { buildTriggerEntry } = mod;
  const cases = [
    ["cron", { id: "n", pattern: "0 3 * * *", folder: "/p", flow: "f", task: "t" }],
    ["label", { labels: ["pi"], flow: "f" }],
    ["comment", { phrase: "@pi", flow: "f" }],
    ["pull_request", { action: ["opened"], flow: "f" }],
    ["issue", { action: ["closed"], flow: "f" }],
  ];
  for (const [kind, params] of cases) {
    const entry = buildTriggerEntry(kind, { ...params, portfolio: true, run: { portfolio: true } });
    assert.equal("portfolio" in entry.run, false, `${kind} must not carry run.portfolio`);
    assert.equal("portfolio" in entry, false);
    assert.equal(JSON.stringify(entry).includes("portfolio"), false, `${kind}: no portfolio key anywhere in the entry`);
  }
});

test("buildTriggerEntry carries run.backend on EVERY kind it is offered for (#227)", async () => {
  // The bug this pins: `forgeRun` was extended with `backend`, but the `pull_request` and `issue` arms do
  // not use `forgeRun` -- they build `run` inline. So the tool VALIDATED the name against PI_BACKENDS,
  // accepted it, and then discarded it, writing an entry the operator approved without the venue they
  // picked. A validated choice dropped in silence is the shape this whole issue exists to prevent.
  const { mod } = await loadRegistered();
  const { buildTriggerEntry } = mod;
  const cases = [
    ["cron", { id: "n", pattern: "0 3 * * *", folder: "/p", flow: "f", task: "t", backend: "local" }],
    ["label", { labels: ["pi"], flow: "f", backend: "local" }],
    ["comment", { phrase: "@pi", flow: "f", backend: "local" }],
    ["pull_request", { action: ["opened"], flow: "f", backend: "local" }],
    ["issue", { action: ["closed"], flow: "f", backend: "local" }],
  ];
  for (const [kind, params] of cases) {
    assert.equal(buildTriggerEntry(kind, params).run.backend, "local", `${kind} must carry the venue`);
  }
  // And omitted, no key at all, so every pre-#227 call site writes a byte-identical entry.
  for (const [kind, params] of cases) {
    const { backend, ...without } = params;
    assert.equal("backend" in buildTriggerEntry(kind, without).run, false, `${kind} must add no key when unset`);
  }
});

test("buildTriggerEntry carries provider, model and maxTurns on EVERY kind, and adds no key when unset (#502)", async () => {
  // The #227 bug one field over: the tool's schema offered model/provider/maxTurns on every kind while the
  // webhook arms dropped them, so an approved entry silently ran on the deployment default.
  const { mod } = await loadRegistered();
  const { buildTriggerEntry } = mod;
  const ref = { provider: "openai", model: "gpt-5.4", maxTurns: 4 };
  const cases = [
    ["cron", { id: "n", pattern: "0 3 * * *", folder: "/p", flow: "f", task: "t" }],
    ["label", { labels: ["pi"], flow: "f" }],
    ["comment", { phrase: "@pi", flow: "f" }],
    ["pull_request", { action: ["opened"], flow: "f" }],
    ["issue", { action: ["closed"], flow: "f" }],
  ];
  for (const [kind, params] of cases) {
    const run = buildTriggerEntry(kind, { ...params, ...ref }).run;
    for (const [k, v] of Object.entries(ref)) assert.equal(run[k], v, `${kind} must carry ${k}`);
    const bare = buildTriggerEntry(kind, params).run;
    for (const k of Object.keys(ref)) assert.equal(k in bare, false, `${kind} must add no ${k} key when unset`);
  }
});

test("dispatch_trigger_edit can send provider and model, and says so (#502)", async () => {
  const { calls } = await loadRegistered();
  const tool = toolByName(calls, "dispatch_trigger_edit");
  const keys = Object.keys(tool.parameters.properties ?? {});
  for (const k of ["provider", "model"]) assert.ok(keys.includes(k), `dispatch_trigger_edit must be able to send ${k}`);
  assert.match(tool.description, /provider/);
  assert.match(tool.description, /model/);
  // Not a widening by the back door: the later list and cost-cap fields stay off both writers.
  for (const name of ["dispatch_trigger_add", "dispatch_trigger_edit"]) {
    const ks = Object.keys(toolByName(calls, name).parameters.properties ?? {});
    for (const forbidden of ["models", "maxCostUsd"]) assert.equal(ks.includes(forbidden), false, `${name} must expose no ${forbidden}`);
  }
});

test("both trigger writers expose a backend picker, and it is not a schema enum (#227)", async () => {
  // A schema enum would be frozen at registration while PI_BACKENDS is read per call, so the allowlist is
  // checked in `execute`. What the schema must do is let the model SEND the field at all -- the exact
  // defect the `repository` test above records.
  const { calls } = await loadRegistered();
  for (const name of ["dispatch_trigger_add", "dispatch_trigger_edit"]) {
    const keys = Object.keys(toolByName(calls, name).parameters.properties ?? {});
    assert.ok(keys.includes("backend"), `${name} must be able to send run.backend`);
  }
  // And the model is told the parameter exists: a schema-visible, undescribed field is one it never sends.
  assert.match(toolByName(calls, "dispatch_trigger_add").description, /backend/);
  assert.match(toolByName(calls, "dispatch_trigger_edit").description, /backend/);
});

test("the panel reads PI_BACKENDS through the WORKER's parser, not a private copy (#227)", async () => {
  // A hand-rolled comma split here did not dedupe, did not refuse an unknown name, and returned [] for an
  // unset value while the worker returns ["local"] -- so on the DEFAULT deployment the picker told an
  // operator "this deployment blesses no backends" about one that blesses exactly one.
  const { mod } = await loadRegistered();
  const { blessedBackends } = mod;
  assert.deepEqual(blessedBackends({}), ["local"], "unset must agree with the worker, not contradict it");
  assert.deepEqual(blessedBackends({ PI_BACKENDS: "local" }), ["local"]);
  assert.deepEqual(blessedBackends({ PI_BACKENDS: " local , local " }), ["local"], "deduped, like the worker");
  assert.deepEqual(blessedBackends({ PI_BACKENDS: "vapour" }), [], "a value the worker refuses to boot on offers nothing");
});

/**
 * The spec entries that enumerate the model-callable surface ARE the pin (issue #280).
 *
 * Both `REQ-ADMIN-VIA-PI-EXTENSION` and `DES-ADMIN-VIA-PI-EXTENSION` carry the enumeration, both said
 * ELEVEN while twenty-one shipped, and the count was never the load-bearing half: seven of the ten
 * missing are CONFIRM-GATED WRITES, so the sentence the prompt-injection argument rests on -- "what can a
 * compromised operator model reach" -- was answered by a list two thirds complete. Prose discipline had
 * four independent chances to catch that in one feature area and caught none of them, which is the
 * argument for a mechanism.
 *
 * The region is delimited by the entries' OWN structure -- the heading, then the first `- **Statement**:`
 * / `- **Decision**:` line, to the next `- **Field**:` -- rather than by marker comments. `specs/` holds
 * no HTML comments at all, and a marker pair would be a second thing to keep true, which is the failure
 * being fixed. It fails loudly when a region cannot be found: a restructured entry must break this test,
 * never silently scan an empty string and pass.
 *
 * An elision like `_trigger_add`/`_edit` therefore FAILS, and that is the feature rather than a
 * limitation: an elision is exactly how `dispatch_pause_edit` came to appear in no spec file at all. A
 * tool discussed as REJECTED belongs in `Why` / `Rejected`, which this scan does not read.
 *
 * Neither region contains a code fence today, so none is stripped, and that assumption is recorded here
 * rather than silently relied upon.
 */
const SPEC_ENUMERATIONS = [
  { file: "requirements.md", heading: "## REQ-ADMIN-VIA-PI-EXTENSION", field: "- **Statement**:" },
  { file: "design.md", heading: "## DES-ADMIN-VIA-PI-EXTENSION", field: "- **Decision**:" },
];

function specEnumerationRegion({ file, heading, field }) {
  const path = fileURLToPath(new URL(`../../specs/${file}`, import.meta.url));
  const lines = readFileSync(path, "utf8").split("\n");
  const start = lines.indexOf(heading);
  assert.notEqual(start, -1, `${file}: the heading ${heading} is gone -- this scan cannot find its subject`);
  // Bounded by the NEXT `## ` heading, not just by "after this one". An unbounded search walks into the
  // following entry when this one's field is renamed away, and then reports a content failure -- telling a
  // maintainer to add twenty-one names to an entry that already has them. Structural breakage has to be
  // diagnosed as structural.
  let entryEnd = lines.findIndex((l, i) => i > start && l.startsWith("## "));
  if (entryEnd === -1) entryEnd = lines.length;
  const fieldAt = lines.findIndex((l, i) => i > start && i < entryEnd && l.startsWith(field));
  assert.notEqual(fieldAt, -1, `${file}: ${heading} no longer has a ${field} line -- this scan reads that field and cannot find it`);
  let end = lines.findIndex((l, i) => i > fieldAt && i < entryEnd && l.startsWith("- **"));
  if (end === -1) end = entryEnd;
  const region = lines.slice(fieldAt, end).join("\n");
  assert.ok(region.trim().length > 0, `${file}: the ${field} region under ${heading} is empty`);
  return region;
}

test("the REQ/DES admin entries name every registered tool and no other -- the spec entry IS the pin", async () => {
  const { calls } = await loadRegistered();
  const registered = new Set(calls.registerTool.map((t) => t.name));
  for (const entry of SPEC_ENUMERATIONS) {
    const named = new Set(specEnumerationRegion(entry).match(/dispatch_[a-z_]+/g) ?? []);
    const missing = [...registered].filter((n) => !named.has(n)).sort();
    const extra = [...named].filter((n) => !registered.has(n)).sort();
    assert.deepEqual(
      missing,
      [],
      `${entry.file}: registered but not named in ${entry.heading}. That entry IS the model-callable surface's spec, so a tool absent from it is a confirm gate no reviewer of this requirement knows exists. Spell every name in full -- \`_edit\` shorthand does not count.`,
    );
    assert.deepEqual(
      extra,
      [],
      `${entry.file}: named in ${entry.heading} but registered nowhere. Discuss a removed or rejected tool in Why/Rejected, which this scan does not read.`,
    );
  }
});

/**
 * The trigger vocabularies the admin re-states, against the loader tables that own them.
 *
 * These are the surface a MODEL authors triggers through, so both drift directions are silent and both
 * are expensive. A widened loader table that does not reach `PR_ACTION_VOCAB` means the model is told the
 * word does not exist and never writes it -- a capability lost with no error anywhere. A narrowed one
 * means the model proposes an entry, the operator approves a confirm dialog, and `writeTriggers` rejects
 * it: a wasted human approval.
 *
 * `FORGE_PROMPT`'s own header already records this failure once, in the words of the person who
 * hand-wrote it: "an operator offered 'github or gitlab' cannot discover that two more exist -- which is
 * a different failure from being refused: they simply never try."
 *
 * These pins are written BEFORE the derive that replaces the literals, deliberately. A pin authored in
 * the same commit as the change it guards only prevents the NEXT drift; it proves nothing about the
 * moment of change, which is the moment most likely to introduce one.
 */
const { FORGE_KINDS, ISSUE_ACTIONS, ON_TYPES, PR_ACTIONS, REVIEW_STATES } = await import("@edgehero/pi-dispatch/triggers");

test("FORGE_PROMPT offers every forge the loader accepts", async () => {
  const { mod } = await loadRegistered();
  for (const kind of FORGE_KINDS) {
    assert.match(mod.FORGE_PROMPT, new RegExp(`\\b${kind}\\b`), `an operator cannot pick ${kind} if the prompt never names it`);
  }
});

test("PR_ACTION_VOCAB's hints are the loader's per-forge action words, in the loader's order", async () => {
  const { mod } = await loadRegistered();
  for (const kind of FORGE_KINDS) {
    assert.equal(
      mod.PR_ACTION_VOCAB[kind].hint,
      [...PR_ACTIONS[kind]].join(" "),
      `${kind}: the hint must be the loader's vocabulary, or the model is told the wrong words`,
    );
  }
  // `dflt` is deliberately NOT pinned to the set: gitlab's is `update`, which is not its set's first
  // member. It answers "what does an operator usually want", not "what does the loader accept", and
  // pinning it would manufacture a relation that does not exist.
  // ...but it must still COVER every forge. The keys are derived now, so a fifth forge gets a correct
  // hint and an undefined default -- and because the key exists, the `?? PR_ACTION_VOCAB.github`
  // fallback at the dialog no longer fires, turning "wrong default" into "no default".
  for (const kind of FORGE_KINDS) {
    assert.ok(mod.PR_ACTION_VOCAB[kind].dflt, `${kind} has no default action`);
    assert.ok(PR_ACTIONS[kind].has(mod.PR_ACTION_VOCAB[kind].dflt), `${kind}'s default must be an action the loader accepts`);
  }
  assert.equal(mod.PR_ACTION_VOCAB.gitlab.dflt, "update");
  assert.notEqual(mod.PR_ACTION_VOCAB.gitlab.dflt, [...PR_ACTIONS.gitlab][0], "the default is an editorial choice, not the set's head");
});

test("ISSUE_CLOSE_WORD is ISSUE_ACTIONS' single word per forge, and azure is absent from both", async () => {
  const { mod } = await loadRegistered();
  for (const [kind, actions] of Object.entries(ISSUE_ACTIONS)) {
    // The premise a `[...set][0]` derive rests on. Without this, a second issue action would silently
    // make the admin's close word a coin flip on insertion order.
    assert.equal(actions.size, 1, `${kind}: ISSUE_CLOSE_WORD assumes exactly one issue action per forge`);
    assert.equal(mod.ISSUE_CLOSE_WORD[kind], [...actions][0], `${kind}: the close word must be the loader's`);
  }
  assert.equal(mod.ISSUE_CLOSE_WORD.azure, undefined, "azure has no issue close word, and the validator refuses the kind there");
  assert.equal(Object.hasOwn(ISSUE_ACTIONS, "azure"), false, "and the loader agrees -- the absence is shared, not a local omission");
});

test("the dispatch_trigger_add description states each forge's vocabulary exactly as the loader spells it", async () => {
  const { calls } = await loadRegistered();
  const { description } = toolByName(calls, "dispatch_trigger_add");
  for (const kind of FORGE_KINDS) {
    assert.ok(
      description.includes(`${kind} is ${[...PR_ACTIONS[kind]].join("|")}`),
      `${kind}: the model reads this description as the closed list of actions it may write`,
    );
  }
  assert.ok(description.includes([...REVIEW_STATES].join("|")), "reviewState's vocabulary is stated too");
  // Against the `kind` = ... clause specifically, NOT the whole description. A bare word search here is
  // vacuous: all five kinds occur incidentally in the surrounding prose ("issue fires when an ISSUE
  // closes", "label needs labels[]+flow"), so deleting the entire enumeration left a `\bkind\b` scan
  // green. Verified by deleting it.
  const kindClause = description.match(/`kind` = ([a-z|_]+)/);
  assert.ok(kindClause, "the description must state the kinds as a `kind` = a|b|c clause for this pin to read");
  assert.deepEqual(kindClause[1].split("|").sort(), [...ON_TYPES].sort(), "the model is told exactly the kinds the loader accepts");
});

test("NO tool exposes a tool-scoping parameter -- excludeTools stays a reviewed file edit (#291)", async () => {
  // run.image's question ("is it a capability the model would GAIN?") on its sharpest instance yet: a
  // model-writable exclusion list is a permission surface, and its widening direction -- a name
  // quietly dropped from the array -- would read as harmless in any confirm prompt. Structural, like
  // the secrets sweep above; the near-miss spellings and pi's own option names ride along so a future
  // parameter cannot dodge the sweep by one letter or by borrowing the upstream vocabulary.
  const { calls } = await loadRegistered();
  for (const tool of calls.registerTool) {
    const keys = Object.keys(tool.parameters?.properties ?? {});
    for (const forbidden of ["excludeTools", "excludeTool", "excludedTools", "tools", "noTools"]) {
      assert.equal(keys.includes(forbidden), false, `${tool.name} must expose no ${forbidden} parameter (got ${keys.join(", ")})`);
    }
  }
  // And the write tools' descriptions must not advertise the field either: the description is what
  // the model reads, and an advertised-but-absent parameter is an invitation to improvise one.
  for (const name of ["dispatch_trigger_add", "dispatch_trigger_edit"]) {
    const tool = toolByName(calls, name);
    assert.equal(/excludeTools/.test(tool.description ?? ""), false, `${name} must not advertise excludeTools`);
  }
});

test("the MODEL-visible channel is gated too, which neither pane gate reaches (#382)", async () => {
  // `/dispatch settings`, `triggers` and `budget` answer through `sendMessage`, not through the overlay, so
  // the two gates in the render path never see them -- and the plain renderers scrub nothing of their own.
  // An adversarial pass got raw CSI, OSC-8 and OSC-52 into both the terminal and MODEL CONTEXT that way,
  // while the overlay showing the same values was clean.
  //
  // THROUGH `settings` AND NOT `triggers`, deliberately. `triggers` also reads the SCHEDULERS, which opens a
  // queue client: with no Valkey reachable the client's rejection surfaces as an unhandled rejection and
  // fails the file, which is exactly what it did on CI's release job while passing locally against a
  // listener on another port. The claim here is about `send`, the one funnel every one of those
  // subcommands goes through, so the subcommand that needs no queue is the one that should make it.
  const { calls, def } = await loadRegistered();
  const dir = tempDir("pi-admin-settings-");
  const payload = "\u001b[2J\u001b]52;c;cm0=\u0007\u009b2J";
  // The file IS the overlay -- `readOverlay` validates the parsed object directly, so a `{ overlay: ... }`
  // wrapper reads as ten unset keys and the assertion below would have nothing to look at.
  // The payload rides the file's PATH, which the view prints as given. It rode `model` and `provider` until issue
  // #673, which holds both to the model-id and provider-id shape, so a file carrying a control byte there is now an
  // invalid overlay whose reason echoes no value; no known key can carry one any more, and the path still can.
  const file = join(dir, `settings${payload}.json`);
  writeFileSync(file, JSON.stringify({ model: "claude-x", provider: "anthropic" }));
  const had = Object.prototype.hasOwnProperty.call(process.env, "PI_SETTINGS_FILE");
  const before = process.env.PI_SETTINGS_FILE;
  process.env.PI_SETTINGS_FILE = file;
  try {
    await def.handler("settings", fakeCtx({}).ctx);
  } finally {
    if (had) process.env.PI_SETTINGS_FILE = before;
    else delete process.env.PI_SETTINGS_FILE;
  }
  const sent = calls.sendMessage.map(([m]) => String(m?.content ?? "")).join("\n");
  assert.ok(sent.length > 0, "the channel was used");
  assert.match(sent, /claude-x/, "and it rendered the file, so this is not asserting about an empty answer");
  assert.match(sent, /settings[^\n]*\.json/, "with the path the payload rides in");
  for (const line of sent.split("\n")) {
    assert.doesNotMatch(line, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, "no control byte reaches model context");
  }
});

test("the TOOL door is gated too, and it is the model-reachable one (#404)", async () => {
  // A tool's `execute` gets its own `ctx` STRAIGHT FROM PI and never passes through the command handler, so
  // the gate there does not reach it. A first version of this change called the whole class "not
  // model-reachable" in three places including a spec row; `dispatch_trigger_edit`'s confirm body
  // interpolates the MODEL's own `flow` parameter, and this one interpolates a stored `scope`. Every tool
  // that confirms does it through `executeToolAction`, which is the door.
  const { calls } = await loadRegistered();
  const tool = calls.registerTool.map((entry) => (Array.isArray(entry) ? entry[0] : entry)).find((t) => t?.name === "dispatch_pause_delete");
  assert.ok(tool, "the tool is registered");
  const payload = "\u001b[2J\u001b]52;c;cm0=\u0007";
  const dir = tempDir("pi-tool-gate-");
  const pauseWindowsPath = join(dir, "pause-windows.json");
  writeFileSync(pauseWindowsPath, JSON.stringify({ windows: [{ scope: `acme/web${payload}`, from: "22:00", to: "06:00", tz: "UTC" }] }));
  const seen = [];
  const ctx = {
    hasUI: true,
    ui: {
      confirm: async (title, message) => {
        seen.push(String(title), String(message));
        return false; // refuse: the strings are already built, and nothing should be written
      },
    },
  };
  const had = Object.prototype.hasOwnProperty.call(process.env, "PI_PAUSE_WINDOWS_FILE");
  const before = process.env.PI_PAUSE_WINDOWS_FILE;
  process.env.PI_PAUSE_WINDOWS_FILE = pauseWindowsPath;
  try {
    await tool.execute("id", { index: 0 }, undefined, () => {}, ctx);
  } catch {
    // a refused confirm throws, which is the tool's own contract and not what this test is about
  } finally {
    if (had) process.env.PI_PAUSE_WINDOWS_FILE = before;
    else delete process.env.PI_PAUSE_WINDOWS_FILE;
  }
  assert.ok(seen.some((t) => t.includes("acme/web")), "the stored scope reached the confirm, so this is not asserting about an empty dialog");
  for (const text of seen) {
    assert.doesNotMatch(text, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, `a confirm string carried a control byte: ${JSON.stringify(text)}`);
  }
});

test("every door that takes a pi `ctx` gates it (#404)", async () => {
  // BY SHAPE, and the limit is stated: this sees a CALL, not an effect. What it catches is the thing that
  // actually went wrong twice in this round -- a door that exists and was not wrapped. The command handler,
  // the exported dashboard action, the tool funnel, the secrets command and the setup wizard are five
  // separate places a `ctx` enters this extension from pi, and a gate on some of them is the
  // covered-on-one-path shape #382's render gates were refuted for.
  const sources = {
    "tool-actions.mjs": readFileSync(new URL("../src/tool-actions.mjs", import.meta.url), "utf8"),
    "index.ts": readFileSync(new URL("../src/index.ts", import.meta.url), "utf8"),
    "secrets-command.ts": readFileSync(new URL("../src/secrets-command.ts", import.meta.url), "utf8"),
    "setup-wizard.ts": readFileSync(new URL("../src/setup-wizard.ts", import.meta.url), "utf8"),
  };
  // NOT A HEAD COUNT, which is how the first version of this got it wrong: it asserted index.ts had exactly
  // three, so adding a sixth door and GATING it turned the test red -- a pin that punishes the fix. The rule
  // is the convention instead: a door names its parameter `rawCtx`, and every `rawCtx` must be gated.
  for (const door of ["dispatch", "handleDashboardAction", "executeToolAction", "runSecretsCommand", "runSetupWizard", "session_start"]) {
    assert.ok(Object.values(sources).some((src) => src.includes(door)), `${door} is still a door`);
  }
  // THE RULE ITSELF: a door names its parameter `rawCtx`, so every one of them must be matched by a
  // `gateDialogs(rawCtx)`. Counting rather than locating, because several signatures span lines and a
  // window-based match measures the comment above the call rather than the call.
  //
  // ITS LIMIT, stated because it is the way a seventh door would slip past: a handler that names its
  // parameter `ctx` and reads `.ui` off it is invisible here. That is why the convention is the pin -- the
  // naming is what makes a missing gate visible when reading the function head -- and it is also why the
  // second assertion below exists, which refuses a `.ui` read off a rawCtx.
  for (const [file, src] of Object.entries(sources)) {
    const params = (src.match(/\brawCtx\b\s*[:,]/g) ?? []).length;
    const gated = (src.match(/gateDialogs\(rawCtx\)/g) ?? []).length;
    assert.equal(gated, params, `${file}: ${params} door(s) take a rawCtx and ${gated} gate it`);
    // And none of them reaches the dialogs directly: a `rawCtx.ui` anywhere means a door gated its ctx and
    // then used the ungated one, which reads as covered and is not.
    assert.doesNotMatch(src, /rawCtx\??\.ui/, `${file}: a door reads .ui off its RAW ctx`);
  }
});

test("a dirty subcommand cannot reach `notify` raw either (#404)", async () => {
  // `notify` is the fourth dialog and the one with no round-trip, so it is easy to leave unwrapped: three
  // mutations removing its wrapper survived the first version of this change. The reachable input is the
  // COMMAND LINE -- the `\s+` split keeps every control byte that is not whitespace -- and the unknown
  // subcommand notice quotes it back.
  const { def } = await loadRegistered();
  const view = fakeCtx({});
  await def.handler("\u001b[2Jbogus\u0007", view.ctx);
  const said = view.notes.map((n) => String(n.message ?? n.m ?? n)).join("\n");
  assert.match(said, /unknown subcommand/, "the notice fired, so this is not asserting about silence");
  assert.match(said, /bogus/, "and it quotes the subcommand back, which is why the bytes matter");
  for (const line of said.split("\n")) {
    assert.doesNotMatch(line, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, `notify carried a control byte: ${JSON.stringify(line)}`);
  }
});

test("the gate scrubs EVERY line of a dialog body, and keeps the context lazy (#404)", async () => {
  // TWO MUTATIONS THAT SURVIVED the first repair, both on its own headline decisions.
  //
  // (1) PER LINE means every line. Scrubbing only the first left every multi-line confirm body unguarded
  // below it, and that is production-reachable: the secrets command's "declare a resolver" body
  // interpolates a stored resolver path on its eighth line.
  //
  // (2) THE CONTEXT IS COPIED BY DESCRIPTOR, not spread. pi builds its command context from guarded
  // getters and its own source forbids the spread, because it reads them once and freezes the values --
  // which also bypasses the stale-instance check those getters carry. Every test ctx is a plain object, so
  // nothing noticed; this one is pi-shaped.
  const { gateDialogs } = await import("../src/dialog-gate.mjs");

  const bodies = [];
  let reads = 0;
  const raw = {
    hasUI: true,
    get ui() {
      reads += 1;
      return { confirm: async (_t, message) => (bodies.push(String(message)), true) };
    },
  };
  const gated = gateDialogs(raw);
  // IT READS THROUGH, every time. A first version closed over the wrapper it built at construction, so it
  // never consulted `ctx.ui` again -- behaving exactly like the frozen value its own comment said it fixed,
  // and its test asserted the reads did NOT happen, which pinned the defect rather than the rule.
  const before = reads;
  void gated.ui;
  void gated.ui;
  assert.equal(reads, before + 2, "each read of the gated ctx reaches pi's own getter");
  assert.equal(typeof Object.getOwnPropertyDescriptor(gated, "ui")?.get, "function", "the gated `ui` is a getter");

  await gated.ui.confirm("t", `clean first line\nsecond line carries \u001b[2J\nthird \u0007`);
  assert.equal(bodies.length, 1);
  for (const [i, line] of bodies[0].split("\n").entries()) {
    assert.doesNotMatch(line, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, `line ${i + 1} of the body still carries a control byte`);
  }
  assert.equal(bodies[0].split("\n").length, 3, "and the newlines survive, so the body is still three lines");
});

test("the gated context follows pi when it swaps or invalidates its ui (#404)", async () => {
  // WHY READING THROUGH MATTERS, as behaviour rather than as a property descriptor. pi's command context
  // exposes `ui` as a GUARDED getter: it throws once the context is stale, and pi can rebind the ui context
  // mid-session. A wrapper that captured the ui once would keep answering for a context pi has abandoned --
  // which is the failure `runner.js`'s own anti-spread comment describes, one property along.
  const { gateDialogs } = await import("../src/dialog-gate.mjs");
  let stale = false;
  let current = { notify: () => "first" };
  const raw = {
    get ui() {
      if (stale) throw new Error("this context is no longer active");
      return current;
    },
  };
  const gated = gateDialogs(raw);
  assert.equal(gated.ui.notify(), "first");

  // A REBIND is followed, not remembered.
  current = { notify: () => "second" };
  assert.equal(gated.ui.notify(), "second", "the gate follows pi's new ui context");

  // And a STALE context throws through the gate, exactly as it does on the original.
  stale = true;
  assert.throws(() => gated.ui, /no longer active/, "the guard is preserved, not swallowed");
});

// Issue #471: every path the panel resolves, and the host-routing name, go through the deployment's .env resolution
// (`deploymentEnv`, the worker's shared resolver), never through pi's environment alone.
test("index.ts resolves paths and the worker name only through deploymentEnv (#471)", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8").replace(/^\s*(\/\/|\*).*$/gm, "");
  const calls = [...src.matchAll(/\bresolvePaths\(/g)].map((m) => src.slice(m.index, m.index + 30));
  assert.deepEqual(calls.filter((c) => !c.startsWith("resolvePaths(deploymentEnv())")), ["resolvePaths(env);\n        ret", "resolvePaths(env), env }))); }", "resolvePaths(env) }))); },\n  }", "resolvePaths(env), env, deploy", "resolvePaths(env);\n    await c"], "the three shared tool adapters, the work read (issue #1309) and browser setup opener use the captured deployment environment");
  assert.match(src, /const env = deploymentEnv\(\);\n\s*const paths = resolvePaths\(env\);/);
  assert.match(src, /const env = deploymentEnv\(\); return toolText/);
  // Two fewer since the rebase over issue #468: the pause and resume tools resolve their Valkeys through `killSwitchSet`
  // (the CLI's rule over the pointer's `.env`, read by this issue's one reader), not through resolvePaths.
  assert.ok(calls.length > 18, "and there are still the call sites there were");
  assert.equal([...src.matchAll(/await killSwitchSet\(\{ paused/g)].length, 1, "operator-typed pause/resume uses the shared kill switch directly; model tools use ACTIONS");
  const adapter = readFileSync(new URL("../src/tool-actions.mjs", import.meta.url), "utf8");
  assert.match(adapter, /killSwitchPlan\(\{ paused, env \}\)/);
  assert.doesNotMatch(src, /process\.env\.PI_WORKER_NAME/);
  assert.match(src, /enqueueDispatchRun\(\{ folder, flow, task, aiInvoked: false, env: deploymentEnv\(\) \}\)/);
  // Issue #961: a run that was sent and not confirmed (`{ invalid, partial }`) is said in the funnel's words BEFORE the
  // line that prints "queued <id>", which it has no id for, and its audit row is a failed one.
  const runCase = src.slice(src.indexOf('case "run": {'), src.indexOf('case "logs":'));
  assert.ok(runCase.indexOf('typeof res.invalid === "string"') > 0 && runCase.indexOf('typeof res.invalid === "string"') < runCase.indexOf("queued ${res.jobId}"), "the partial answer has its own branch, ahead of queued");
  assert.match(runCase, /res\.invalid\.replace\(LOOK_FIRST, "Look at \/dispatch status before running it again"\)/, "the command has no preview, so its line does not send a person to one");
  assert.match(src, /function enqueueFailure\(res: any\): string \| null \{[\s\S]{0,400}typeof res\?\.invalid === "string" && res\.invalid !== ""\) return res\.invalid;/);
  // A budget write Valkey took and did not answer is said as may or may not, in the command's line and the panel's note.
  assert.match(src, /priorities: \$\{scrubControls\(String\(err\?\.message \?\? err\)\)\}\$\{err\?\.valkeyMayStillRun === true \? "; Valkey did not confirm the plan, so it may or may not have been applied\. Look at \/dispatch priorities once Valkey answers" : ""\}/);
  const dashboard = readFileSync(new URL("../src/dashboard.ts", import.meta.url), "utf8");
  assert.match(dashboard, /allocNote = err\?\.valkeyMayStillRun === true \? "revert not confirmed: Valkey took it and did not answer, so it may or may not have been made" : `revert failed: /);
  const tools = readFileSync(new URL("../src/tool-actions.mjs", import.meta.url), "utf8");
  assert.match(tools, /r\?\.ok === true \? null : r\?\.partial === true \? "action-unconfirmed" : "action-refused"/, "a tool's audit row does not call a write that may have landed refused");
  const actions = readFileSync(new URL("../src/console/actions.mjs", import.meta.url), "utf8");
  assert.match(actions, /checkDispatchRun\(\{ folder, flow, env, aiInvoked: true,/);
  assert.match(src, /executeToolAction\(definition.name, params, ctx, \{ paths, env, grantsEnv, granted: grantsEnv.PI_DISPATCH_AGENT_WRITES === "1", deploymentDir: pointerState\(\)\.deploymentDir/);
});

test("console set dailyCostUsd / unset maxCostUsd with no cap anywhere WRITE and WARN, never refuse (#501, PR #542)", async () => {
  // No deployment pointer in this file: the env seen is this session's, not the worker's.
  const saved = process.env.PI_MAX_COST_USD;
  delete process.env.PI_MAX_COST_USD;
  try {
    const { def } = await loadRegistered();
    const file = withSettingsFile();
    const set = fakeCtx();
    await def.handler("set dailyCostUsd 10", set.ctx);
    const setNote = set.notes.find(([m]) => /^set dailyCostUsd = 10/.test(m));
    assert.ok(setNote, JSON.stringify(set.notes));
    assert.equal(setNote[1], "warning");
    assert.match(setNote[0], /warning: dailyCostUsd needs maxCostUsd.*this session's environment \(not the worker's\).*not visible here/);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { dailyCostUsd: "10" }, "written");
    await def.handler("set maxCostUsd 2", fakeCtx().ctx);
    const unset = fakeCtx();
    await def.handler("unset maxCostUsd", unset.ctx);
    const unsetNote = unset.notes.find(([m]) => /^unset maxCostUsd/.test(m));
    assert.equal(unsetNote[1], "warning");
    assert.match(unsetNote[0], /warning: dailyCostUsd needs maxCostUsd/);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { dailyCostUsd: "10" }, "unset written");
    // A dollar write that keeps the invariant says nothing extra.
    const ok = fakeCtx();
    await def.handler("set maxCostUsd 3", ok.ctx);
    assert.deepEqual(ok.notes.find(([m]) => /^set maxCostUsd/.test(m)), ["set maxCostUsd = 3", "info"]);
  } finally {
    if (saved !== undefined) process.env.PI_MAX_COST_USD = saved;
  }
});
