// The person's change to what a trigger's jobs get (issue #800): the real planner against a real triggers file, its bytes read
// back after each write. Nothing here hand-writes a plan or a file the writer did not write, because a shape written by hand
// can hide the defect it stands in for.
import { CONSOLE_AUDIT_FIELD_MAX } from "@edgehero/pi-dispatch/console-audit";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeMcpCheck } from "@edgehero/pi-dispatch/mcp-preflight";
import { checkFailoverCandidate, markModelCooldown, selectFailoverJob } from "@edgehero/pi-dispatch/model-failover";
import { deploymentServiceEnv } from "@edgehero/pi-dispatch/service-env";
import { readEnvAssignments } from "@edgehero/pi-dispatch/env-file";
import { loadSchedules } from "@edgehero/pi-dispatch/schedules";
import { resolveModelRoles } from "@edgehero/pi-dispatch/model-roles";
import { makeCheckWaitSkew } from "@edgehero/pi-dispatch/triggers-file";
import { makeCheckModelSelectionPolicy } from "@edgehero/pi-dispatch/model-selection-policy";
import { entryQuestionDigest, makePickupFileGates } from "@edgehero/pi-dispatch/pickup-file-gates";
import { FIRST_CALL_SHORT_TASK_BYTES, builtinModel, checkModelsKnown, firstCallFloorMicros } from "@edgehero/pi-dispatch/model-catalog";
import { modelOnList } from "@edgehero/pi-dispatch/model-ref";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { createCostGuard } from "../../image/runner/src/usage-meter.mjs";
import { DEFAULT_ON_TOOL_NAMES, EXCLUDABLE_TOOL_NAMES, TRIGGERS_FILE_VERSION, parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { createFleetReader, readHosts, readTriggerSkew } from "../src/read-model.mjs";
import { readHostLoadsView } from "../src/host-loads-view.mjs";
import { TRIGGER_GETS_WORDS } from "../src/trigger-gets-view.mjs";
import { CARD_FIELDS, triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { BUNDLE_WIDENS, PERSON_GRANT_KEYS, RECOVER_WIDENS, createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import { TRIGGER_RUN_PERSON_KEYS } from "../src/file-form-fields.mjs";
import { NO_LIMIT_WORDS } from "../src/no-limit-words.mjs";
import { doneBannerHtml } from "../src/console/confirm-view.mjs";

const NOW = Date.parse("2026-11-04T12:00:00Z");
const operator = { surface: "console", role: "operator", name: "ops" };
const HAIKU = "anthropic/claude-haiku-4-5"; // a short task's first call: $0.343574 at the pin
const SONNET = "anthropic/claude-sonnet-5-5"; // $1.327148
const OPUS = "anthropic/claude-opus-5-5"; // $2.654295, and its floor $2.62144
/** pi's default prompt and tools at the pin, about: `worker/test/first-call-bytes.pinned.test.mjs` measures them. */
const DEFAULT_CONTEXT_BYTES = 5100;

const comment = (run = {}) => ({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", ...run } });
const cron = { on: { type: "cron", id: "daily", pattern: "0 6 * * *" }, run: { kind: "local", folder: "/nowhere", flow: "tidy", task: "PRIVATE TASK" } };
const text = (doc) => `${JSON.stringify(doc, null, 2)}\n`;

/** A real overlay's servers, and what lets each be judged clean: egress off, and the one key linear reads forwarded with a value. */
const MCP_JSON = { mcpServers: { linear: { url: "https://mcp.example.com/mcp", description: "Linear", headers: { Authorization: "Bearer ${LINEAR_API_KEY}" } }, docs: { url: "https://docs.example.com/mcp", description: "Docs" }, x: { url: "https://x.example.com/mcp", description: "X" } } };
const HOST_ENV = { PI_EGRESS: "0", PI_FORWARD_ENV: "LINEAR_API_KEY", LINEAR_API_KEY: "a value" };

function fixture({ run = {}, doc = null, settings = {}, env = {}, overlay = null, mcpJson = MCP_JSON, deps = {} } = {}) {
  const dir = tempDir("pd-800-env-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), projectsFile: null, globalPiDir: join(dir, "overlay") };
  const original = doc ?? { retained: { kept: true }, triggers: [cron, comment(run)] };
  nodeFs.writeFileSync(paths.triggersPath, text(original));
  nodeFs.writeFileSync(paths.settingsFile, JSON.stringify(settings));
  nodeFs.mkdirSync(paths.globalPiDir);
  if (overlay) nodeFs.writeFileSync(join(paths.globalPiDir, "models.json"), JSON.stringify(overlay));
  if (mcpJson !== null) nodeFs.writeFileSync(join(paths.globalPiDir, "mcp.json"), typeof mcpJson === "string" ? mcpJson : JSON.stringify(mcpJson));
  const service = createTriggerEnvironmentActions({ paths, env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-haiku-4-5", ...HOST_ENV, ...env }, now: () => NOW, deploymentDir: dir, ...deps });
  const read = () => nodeFs.readFileSync(paths.triggersPath, "utf8");
  const entry = (index = 1) => JSON.parse(read()).triggers[index];
  const digest = (index = 1) => triggerEntryDigest(entry(index));
  return { dir, paths, service, read, entry, digest, original };
}
const ask = (f, change, index = 1) => ({ index, pageDigest: f.digest(index), ...change });
/** Preview, then the Confirm's half, as the ticket would hold it: what `previewAction` stores is what `apply` gets. */
async function write(f, change, index = 1) {
  const out = await f.service.preview(ask(f, change, index), operator);
  assert.ok(out.plan, JSON.stringify(out));
  const res = await f.service.apply(out, operator);
  assert.deepEqual(res, { ok: true });
  return out;
}
const refusal = async (f, change, index = 1) => {
  const out = await f.service.preview(ask(f, change, index), operator);
  assert.ok(out.refusal, JSON.stringify(out?.summary ?? out));
  return out;
};
/** A preview that stands and warns: the person can still Confirm, and the warnings as one text. */
const warned = async (f, change, index = 1) => {
  const out = await f.service.preview(ask(f, change, index), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.ok(out.plan.warnings.length > 0, JSON.stringify(out.summary));
  for (const line of out.plan.warnings) assert.ok(out.summary.includes(line), line);
  return out.plan.warnings.join(" ");
};
/** A preview that stands and has nothing to warn of. */
const quiet = async (f, change, index = 1) => {
  const out = await f.service.preview(ask(f, change, index), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.warnings, []);
  return out;
};
/** The Undo button's own round trip: the form the banner draws, read back the way `script.mjs` `bodyOf` reads each input. */
function undoBody(inverse) {
  const form = String(doneBannerHtml({ summary: "Changed", by: "ops", auditSeq: 1, count: 1, undo: "Put it back", inverse }));
  const unescape = (s) => s.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
  const body = {};
  for (const [, attrs] of form.matchAll(/<input type="hidden"([^>]*)>/g)) {
    const name = /name="([^"]*)"/.exec(attrs)[1];
    const value = unescape(/value="([^"]*)"/.exec(attrs)[1]);
    const type = /data-type="([^"]*)"/.exec(attrs)?.[1];
    body[name] = type === "int" ? Number(value) : type === "json" ? JSON.parse(value) : value;
  }
  return body;
}

// ---- the file ---------------------------------------------------------------------------------------------------------

test("CARD_FIELDS are the thirteen the card edits, named once; image, secrets and skillsDir are not among them", () => {
  assert.deepEqual([...CARD_FIELDS], ["flow", "provider", "model", "maxCostUsd", "maxSubscriptionUsd", "models", "fallbackModels", "modelSelection", "mcp", "packages", "excludeTools", "excludeExtensions", "excludeExtensionTools"]);
  assert.ok(Object.isFrozen(CARD_FIELDS));
  for (const key of ["image", "secrets", "secretsProfile", "skillsDir", "backend", "maxTurns"]) assert.ok(!CARD_FIELDS.includes(key), key);
});

test("a preview writes nothing, and leaves no lock or temporary file beside the triggers file", async () => {
  const f = fixture();
  const before = f.read();
  const out = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
  assert.ok(out.plan);
  assert.equal(f.read(), before);
  assert.deepEqual(nodeFs.readdirSync(f.dir).sort(), ["overlay", "settings.json", "triggers.json"]);
  assert.equal(out.beforeText, before);
  assert.notEqual(out.afterText, before);
});

// ---- a read that fails ------------------------------------------------------------------------------------------------

/** A real fs whose `target`-th read, of any file, fails once: every read before and after it succeeds. Stats and listings count. */
function failingOnce(target) {
  let n = 0;
  const failAt = (name) => (...args) => {
    n += 1;
    if (n === target) throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" });
    return nodeFs[name](...args);
  };
  return { ...nodeFs, readFileSync: failAt("readFileSync"), statSync: failAt("statSync"), lstatSync: failAt("lstatSync"), readdirSync: failAt("readdirSync"), existsSync: nodeFs.existsSync, get count() { return n; } };
}
/** One planner over one real file, its `fs` swapped per call: what the service holds is what the worker's writer gets. */
function failingFixture() {
  let current = nodeFs;
  const fs = new Proxy({}, { get: (_, key) => current[key] });
  const f = fixture({ deps: { fs } });
  return { ...f, use: (next) => { current = next; } };
}

test("the Confirm: every read failing once leaves the file whole or exactly as previewed, and never empties it", async () => {
  const f = failingFixture();
  const before = f.read();
  const planned = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
  assert.ok(planned.plan);
  const counting = failingOnce(0);
  f.use(counting);
  assert.deepEqual(await f.service.apply(planned, operator), { ok: true });
  const reads = counting.count;
  const landed = f.read();
  assert.notEqual(landed, before);
  assert.ok(reads >= 3, `the judgement, the dry run and the write each read the file (${reads} reads)`);
  let refused = 0;
  for (let target = 1; target <= reads; target += 1) {
    nodeFs.writeFileSync(f.paths.triggersPath, before);
    f.use(failingOnce(target));
    const res = await f.service.apply(planned, operator);
    const now = f.read();
    if (res.ok === true) assert.equal(now, landed, `read ${target} failed, and the write that landed is the one previewed`);
    else {
      refused += 1;
      assert.equal(typeof res.invalid, "string", `read ${target}: ${JSON.stringify(res)}`);
      assert.equal(now, before, `read ${target} failed: refused, with every trigger still in the file`);
    }
    assert.deepEqual(nodeFs.readdirSync(f.dir).sort(), ["overlay", "settings.json", "triggers.json"], `read ${target}: no lock and no tmp file`);
  }
  assert.ok(refused >= 3, `the file's own reads each refuse (${refused})`);
});

test("the Confirm, its own write's read failing: the writer's words, nothing written", async () => {
  const f = failingFixture();
  const before = f.read();
  const planned = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
  // The apply's reads of the triggers file, the last but one of which is the writer's (the last is its re-check).
  const seen = [];
  f.use({ ...nodeFs, readFileSync: (p, ...rest) => { if (p === f.paths.triggersPath) seen.push(p); return nodeFs.readFileSync(p, ...rest); } });
  assert.deepEqual(await f.service.apply(planned, operator), { ok: true });
  nodeFs.writeFileSync(f.paths.triggersPath, before);
  let n = 0;
  f.use({ ...nodeFs, readFileSync: (p, ...rest) => {
    if (p === f.paths.triggersPath && ++n === seen.length - 1) throw Object.assign(new Error("EIO"), { code: "EIO" });
    return nodeFs.readFileSync(p, ...rest);
  } });
  const res = await f.service.apply(planned, operator);
  assert.equal(res.invalid, `the triggers file ${f.paths.triggersPath} could not be read (EIO), so its triggers cannot be kept; nothing was written`);
  assert.equal(f.read(), before);
});

test("the preview: every read failing once answers, and writes nothing; the file's own say this page could not read it", async () => {
  const f = failingFixture();
  const before = f.read();
  const body = ask(f, { mcp: ["docs"] });
  const counting = failingOnce(0);
  f.use(counting);
  assert.ok((await f.service.preview(body, operator)).plan);
  const reads = counting.count;
  const words = new Set();
  for (let target = 1; target <= reads; target += 1) {
    f.use(failingOnce(target));
    // No throw: a throw here is a page saying its log has the reason, for a failed read that has one sentence.
    const out = await f.service.preview(body, operator);
    assert.ok(out.plan || out.refusal, `read ${target}: ${JSON.stringify(out)}`);
    if (out.refusal) words.add(out.refusal);
    assert.equal(f.read(), before, `read ${target}`);
    assert.deepEqual(nodeFs.readdirSync(f.dir).sort(), ["overlay", "settings.json", "triggers.json"], `read ${target}`);
  }
  assert.ok(words.has("The triggers file could not be read, so this change could not be judged. Nothing is written over a file this page cannot read."), [...words].join(" | "));
});

for (const change of [{ model: "claude-sonnet-5-5", maxCostUsd: "5" }, { models: [HAIKU, "local/own"] }, { fallbackModels: [SONNET] }, { excludeTools: ["write"] }, { flow: "review" }]) {
  test(`the preview of ${JSON.stringify(change)}: a read failing anywhere, with an overlay to read, answers and writes nothing`, async () => {
    let current = nodeFs;
    const fs = new Proxy({}, { get: (_, key) => current[key] });
    const f = fixture({ run: { mcp: ["docs"] }, overlay: { providers: { local: { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "none", models: [{ id: "own" }] } } }, deps: { fs } });
    const before = f.read();
    const body = ask(f, change);
    const counting = failingOnce(0);
    current = counting;
    const clean = await f.service.preview(body, operator);
    assert.ok(clean.plan, JSON.stringify(clean));
    for (let target = 1, reads = counting.count; target <= reads; target += 1) {
      current = failingOnce(target);
      const out = await f.service.preview(body, operator);
      assert.ok(out.plan || out.refusal, `read ${target}: ${JSON.stringify(out)}`);
      assert.equal(f.read(), before, `read ${target}`);
    }
  });
}

test("the preview, the dry run's own read failing: the same sentence, by the same state, not a broken page", async () => {
  const f = failingFixture();
  const body = ask(f, { mcp: ["docs"] });
  // Reads of the triggers file in a preview: the snapshot, the judgement's, then the funnel's and its re-check.
  let n = 0;
  f.use({ ...nodeFs, readFileSync: (p, ...rest) => {
    if (p === f.paths.triggersPath && ++n === 3) throw Object.assign(new Error("EIO"), { code: "EIO" });
    return nodeFs.readFileSync(p, ...rest);
  } });
  const out = await f.service.preview(body, operator);
  assert.equal(n >= 3, true);
  assert.deepEqual([out.refusal, out.status, out.state], ["The triggers file could not be read, so this change could not be judged. Nothing is written over a file this page cannot read.", 409, "changed"]);
});

for (const [what, method, code] of [["the tmp file's write", "writeFileSync", "ENOSPC"], ["the rename", "renameSync", "EIO"]]) {
  test(`the Confirm, ${what} failing: it throws for the pipeline's own sentence, and the old file is whole`, async () => {
    const f = failingFixture();
    const before = f.read();
    const planned = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
    f.use({ ...nodeFs, [method]: () => { throw Object.assign(new Error(code), { code }); } });
    await assert.rejects(f.service.apply(planned, operator), (e) => e.code === code);
    assert.equal(f.read(), before);
    assert.deepEqual(nodeFs.readdirSync(f.dir).sort(), ["overlay", "settings.json", "triggers.json"]);
  });
}

// One row per field the card writes: what is sent, and the entry's `run` it must leave, every other byte of the file the same.
const EVERY_FIELD = {
  kind: "github", flow: "fix", provider: "anthropic", model: "claude-haiku-4-5", steer: true, models: [HAIKU, SONNET], instructions: "Use pnpm", fallbackModels: [SONNET], mcp: ["docs", "forge"], packages: false, secrets: { T: "op://v/r" }, excludeTools: ["bash", "write"], maxCostUsd: "2.50", progress: true,
};
const edits = [
  ["flow", { flow: "review" }, { ...EVERY_FIELD, flow: "review" }],
  ["provider", { provider: "anthropic" }, null],
  ["model", { model: "claude-sonnet-5-5" }, { ...EVERY_FIELD, model: "claude-sonnet-5-5" }],
  ["maxCostUsd", { maxCostUsd: "1.75" }, { ...EVERY_FIELD, maxCostUsd: "1.75" }],
  ["models", { models: [SONNET, HAIKU] }, { ...EVERY_FIELD, models: [SONNET, HAIKU] }],
  ["fallbackModels", { fallbackModels: [HAIKU] }, { ...EVERY_FIELD, fallbackModels: [HAIKU] }],
  ["mcp", { mcp: ["forge"] }, { ...EVERY_FIELD, mcp: ["forge"] }],
  ["packages", { packages: true }, { ...EVERY_FIELD, packages: true }],
  ["excludeTools", { excludeTools: ["write", "read"] }, { ...EVERY_FIELD, excludeTools: ["write", "read"] }],
];
for (const [what, change, wantRun] of edits) {
  test(`${what}: only that key's bytes move, in place, in the whole file`, async () => {
    const f = fixture({ run: EVERY_FIELD, env: { PI_MAX_COST_USD: "5" } });
    const before = f.read();
    const out = await f.service.preview(ask(f, change), operator);
    if (wantRun === null) {
      assert.match(out.unchanged, /trigger row 2 already says this/);
      assert.equal(f.read(), before);
      return;
    }
    assert.ok(out.plan, JSON.stringify(out));
    assert.deepEqual(await f.service.apply(out, operator), { ok: true });
    assert.equal(f.read(), text({ retained: { kept: true }, triggers: [cron, { on: comment().on, run: wantRun }] }));
  });
}

test("null deletes a key, a sent key is added at the end, and every key not sent keeps its bytes and its place", async () => {
  const f = fixture({ run: EVERY_FIELD, env: { PI_MAX_COST_USD: "5" } });
  await write(f, { excludeTools: null, fallbackModels: null, provider: null, model: null, models: null, mcp: null, packages: null, maxCostUsd: null });
  assert.equal(f.read(), text({ retained: { kept: true }, triggers: [cron, { on: comment().on, run: { kind: "github", flow: "fix", steer: true, instructions: "Use pnpm", secrets: { T: "op://v/r" }, progress: true } }] }));
  const g = fixture({ run: { resume: true } });
  await write(g, { packages: false, mcp: ["docs"] });
  assert.deepEqual(Object.keys(g.entry().run), ["kind", "flow", "resume", "mcp", "packages"], "added in CARD_FIELDS' order, after the keys it had");
});

test("the other triggers, and every top-level key, are the same bytes after a write", async () => {
  const f = fixture({ run: { resume: true } });
  const before = JSON.parse(f.read());
  await write(f, { packages: false });
  const after = JSON.parse(f.read());
  assert.deepEqual(after.retained, before.retained);
  assert.deepEqual(after.triggers[0], before.triggers[0]);
  assert.deepEqual(Object.keys(after), Object.keys(before));
  assert.equal(after.version, undefined, "file version 1 is written as nothing, the file stays what it was");
});

test("the funnel's parser has the last word, in its own sentence", async () => {
  const f = fixture();
  assert.match((await refusal(f, { excludeTools: ["bsh"] })).refusal, /^rejected: .*run\.excludeTools\[0\] "bsh" is not a tool the pinned pi knows/);
  assert.match((await refusal(f, { excludeTools: [] })).refusal, /run\.excludeTools must be a non-empty array/);
  assert.match((await refusal(f, { mcp: ["Not A Name"] })).refusal, /run\.mcp\[0\] must name a server/);
  assert.match((await refusal(f, { mcp: [] })).refusal, /run\.mcp must be a non-empty array/);
  assert.match((await refusal(f, { maxCostUsd: "lots" })).refusal, /run\.maxCostUsd/);
  assert.match((await refusal(f, { models: ["nope"] })).refusal, /run\.models/);
  // A cron job holds no forge token of its own: refused by the kind the entry is, which only the loader knows.
  assert.match((await refusal(f, { mcp: ["forge"] }, 0)).refusal, /run\.mcp names "forge"/);
});

test("a body the form could not have sent refuses before anything is read, by name and never by value", async () => {
  const f = fixture();
  const digest = f.digest();
  const cases = [
    [null, /must be an object/],
    [[], /must be an object/],
    [{ index: 1, pageDigest: digest, image: "evil:latest" }, /takes .* only; image is not one of them/],
    [{ index: 1, pageDigest: digest, skillsDir: "/x" }, /skillsDir is not one of them/],
    [{ index: 1, pageDigest: digest, secrets: {} }, /secrets is not one of them/],
    [{ index: -1, pageDigest: digest, flow: "x" }, /index must be a whole number/],
    [{ index: 1.5, pageDigest: digest, flow: "x" }, /index must be a whole number/],
    [{ index: 1, flow: "x" }, /did not say what it saw/],
    [{ index: 1, pageDigest: "abc", flow: "x" }, /did not say what it saw/],
    [{ index: 1, pageDigest: digest, flow: null }, /flow cannot be removed/],
    [{ index: 1, pageDigest: digest, flow: 7 }, /flow must be a string/],
    [{ index: 1, pageDigest: digest, provider: "" }, /provider must be a non-empty string, or null/],
    [{ index: 1, pageDigest: digest, model: "   " }, /model must be a non-empty string, or null/],
    [{ index: 1, pageDigest: digest, model: 7 }, /model must be a non-empty string, or null/],
    [{ index: 1, pageDigest: digest, maxCostUsd: true }, /^rejected: .*run\.maxCostUsd/],
    [{ index: 1, pageDigest: digest, mcp: "linear" }, /mcp must be a list of names/],
    [{ index: 1, pageDigest: digest, models: [1] }, /models must be a list of names/],
    [{ index: 1, pageDigest: digest, fallbackModels: {} }, /fallbackModels must be a list of names/],
    [{ index: 1, pageDigest: digest, excludeTools: "bash" }, /excludeTools must be a list of names/],
    [{ index: 1, pageDigest: digest, packages: "false" }, /^rejected: .*run\.packages must be true or false/],
    [{ index: 1, pageDigest: digest, packages: false, keyOrder: "kind" }, /keyOrder must be a list/],
    [{ index: 1, pageDigest: digest, packages: false, keyOrder: [1] }, /keyOrder must be a list/],
  ];
  const before = f.read();
  for (const [body, want] of cases) {
    const out = await f.service.preview(body, operator);
    assert.match(out.refusal, want, JSON.stringify(body));
    assert.equal(out.status, 400, JSON.stringify(body));
  }
  assert.equal(f.read(), before);
});

test("a digit string reads as the row a hidden control sent", async () => {
  const f = fixture();
  const out = await f.service.preview({ index: "1", pageDigest: f.digest(), packages: false }, operator);
  assert.equal(out.plan.index, 1);
  assert.equal(out.payload.body.index, 1);
});

test("a file it cannot read, a file from a newer release and a row that is gone each refuse, and write nothing", async () => {
  const f = fixture();
  const digest = f.digest();
  nodeFs.writeFileSync(f.paths.triggersPath, "{ not json");
  assert.deepEqual(await f.service.preview({ index: 1, pageDigest: digest, packages: false }, operator), { refusal: "The triggers file could not be read, so this change could not be judged. Nothing is written over a file this page cannot read.", status: 409, state: "changed" });
  assert.equal(nodeFs.readFileSync(f.paths.triggersPath, "utf8"), "{ not json");

  const newer = fixture({ doc: { version: 999, triggers: [cron, comment()] } });
  const said = await newer.service.preview({ index: 1, pageDigest: newer.digest(), packages: false }, operator);
  assert.equal(said.status, 409);
  assert.match(said.refusal, /nothing was written and nothing in it was lost; change it with that release/);
  // The same words for the trigger edit's own fields, whose body reads a file like this as holding no triggers at all.
  assert.deepEqual(await newer.service.preview({ index: 1, pageDigest: newer.digest(), flow: "review" }, operator), said);

  const gone = fixture();
  const past = await gone.service.preview({ index: 9, pageDigest: gone.digest(), packages: false }, operator);
  assert.deepEqual(past, { refusal: "There is no usable trigger at row 10. Reload the page; if it stays, correct that row in the file.", status: 409, state: "changed" });
  // A row that is there and holds no usable `run`: the same sentence, because a reload alone changes nothing for it.
  for (const row of [{ on: { type: "comment", phrase: "@pi" } }, { on: { type: "comment", phrase: "@pi" }, run: 3 }]) {
    const held = fixture({ doc: { triggers: [cron, row] } });
    assert.deepEqual(await held.service.preview(ask(held, { packages: false }), operator), { refusal: "There is no usable trigger at row 2. Reload the page; if it stays, correct that row in the file.", status: 409, state: "changed" });
  }
});

test("what the trigger edit's own body refuses is said in its words, and judged against the rest of the same edit", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] } });
  assert.deepEqual(await f.service.preview(ask(f, { flow: "   " }), operator), { refusal: "flow must be non-empty", status: 400 });
  assert.match((await refusal(f, { provider: "No Spaces Allowed" })).refusal, /^trigger row 2: run\.provider /);
  assert.match((await refusal(f, { model: "claude-sonnet-5-5" })).refusal, /run\.models does not list this trigger's own run\.provider\/run\.model/, "off the list the file still holds");
  // The new model is on the list this same edit writes: judged against that list, it passes.
  const moved = await f.service.preview(ask(f, { model: "claude-sonnet-5-5", models: [SONNET] }), operator);
  assert.ok(moved.plan, JSON.stringify(moved));
  assert.deepEqual(await f.service.apply(moved, operator), { ok: true });
  assert.deepEqual(f.entry().run, { kind: "github", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", models: [SONNET] });
  // And a removed list leaves nothing the new model must be on.
  const off = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] } });
  assert.ok((await off.service.preview(ask(off, { model: "claude-sonnet-5-5", models: null }), operator)).plan);
});

test("a file with a duplicate key is the funnel's refusal, never a silent rewrite", async () => {
  const f = fixture();
  const digest = f.digest();
  const doubled = `{"triggers": [${JSON.stringify(cron)}, ${JSON.stringify(comment())}], "triggers": [${JSON.stringify(cron)}, ${JSON.stringify(comment())}]}\n`;
  nodeFs.writeFileSync(f.paths.triggersPath, doubled);
  const out = await f.service.preview({ index: 1, pageDigest: digest, packages: false }, operator);
  assert.match(out.refusal, /duplicate key/);
  assert.equal(nodeFs.readFileSync(f.paths.triggersPath, "utf8"), doubled);
});

test("a console that names no triggers file says so", async () => {
  const service = createTriggerEnvironmentActions({ paths: {}, now: () => NOW });
  assert.deepEqual(await service.preview({ index: 0, pageDigest: "a".repeat(64), packages: false }, operator), { refusal: "This console does not name its triggers file.", status: 409 });
});

// ---- the digest -------------------------------------------------------------------------------------------------------

test("the page's digest: a stale entry refuses with 409 at the preview, and nothing else's edit does", async () => {
  const f = fixture();
  const seen = f.digest();

  // Another trigger moves under the page: this one's entry is the same, so the person is not sent back.
  const other = JSON.parse(f.read());
  other.triggers[0].run.flow = "elsewhere";
  nodeFs.writeFileSync(f.paths.triggersPath, text(other));
  assert.ok((await f.service.preview({ index: 1, pageDigest: seen, packages: false }, operator)).plan);

  // This one moves: refused, with the bar that reloads, and the file as it was.
  const moved = JSON.parse(f.read());
  moved.triggers[1].run.flow = "review";
  nodeFs.writeFileSync(f.paths.triggersPath, text(moved));
  const before = f.read();
  assert.deepEqual(await f.service.preview({ index: 1, pageDigest: seen, packages: false }, operator), { refusal: "This trigger changed since the page drew it, so nothing was changed. Reload the page and make the change again.", status: 409, state: "changed" });
  assert.equal(f.read(), before);
  // Rows swapped by hand: the digest belongs to the entry, so an index alone proves nothing.
  const swapped = fixture();
  const first = swapped.digest(1);
  nodeFs.writeFileSync(swapped.paths.triggersPath, text({ retained: { kept: true }, triggers: [comment(), cron] }));
  assert.equal((await swapped.service.preview({ index: 1, pageDigest: first, packages: false }, operator)).status, 409);
});

test("the digest moves with any key of the entry, a disarm or a key order included", () => {
  const entry = comment({ model: "m" });
  const base = triggerEntryDigest(entry);
  assert.match(base, /^[a-f0-9]{64}$/);
  assert.notEqual(triggerEntryDigest({ ...entry, on: { ...entry.on, disarmed: { at: "t" } } }), base);
  assert.notEqual(triggerEntryDigest({ on: entry.on, run: { model: "m", kind: "github", flow: "fix" } }), base);
  assert.equal(triggerEntryDigest(JSON.parse(JSON.stringify(entry))), base, "a parse and a stringify are not a change");
});

test("expect still covers preview to confirm, whichever trigger moved in between", async () => {
  const f = fixture();
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  const other = JSON.parse(f.read());
  other.triggers[0].run.flow = "elsewhere";
  nodeFs.writeFileSync(f.paths.triggersPath, text(other));
  const after = f.read();
  const res = await f.service.apply(out, operator);
  assert.ok(res.invalid, JSON.stringify(res));
  assert.equal(res.ok, undefined);
  assert.equal(f.read(), after);
});

test("a change that changed the same trigger after the preview is refused at the confirm by its digest", async () => {
  const f = fixture();
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  const moved = JSON.parse(f.read());
  moved.triggers[1].run.flow = "review";
  nodeFs.writeFileSync(f.paths.triggersPath, text(moved));
  const after = f.read();
  assert.deepEqual(await f.service.apply(out, operator), { invalid: "This trigger changed since the page drew it, so nothing was changed. Reload the page and make the change again." });
  assert.equal(f.read(), after);
});

test("the Confirm re-judges a cap the deployment moved after the preview", async () => {
  const f = fixture({ settings: { maxCostUsd: "5" } });
  const out = await f.service.preview(ask(f, { provider: "anthropic", model: "claude-opus-5-5" }), operator);
  assert.ok(out.plan);
  nodeFs.writeFileSync(f.paths.settingsFile, JSON.stringify({ maxCostUsd: "2" }));
  const before = f.read();
  const res = await f.service.apply(out, operator);
  assert.match(res.invalid, /claude-opus-5-5 needs at least \$2\.654295/);
  assert.equal(f.read(), before);
});

test("an apply with nothing to apply refuses, and one that has become no change says so", async () => {
  const f = fixture();
  assert.deepEqual(await f.service.apply({}, operator), { invalid: "This confirmation holds no change; preview it again." });
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  await f.service.apply(out, operator);
  // The same ticket's body against the file it wrote: its digest is stale first, and no second write happens.
  const before = f.read();
  assert.match((await f.service.apply(out, operator)).invalid, /changed since the page drew it/);
  assert.equal(f.read(), before);
});

// ---- the undo ---------------------------------------------------------------------------------------------------------

for (const [what, start, change] of [
  ["an added key", { resume: true }, { mcp: ["docs"] }],
  ["two added keys and a list", { resume: true }, { packages: false, excludeTools: ["bash", "write"], mcp: ["docs"] }],
  ["a changed list", { resume: true, mcp: ["docs", "linear"], progress: true }, { mcp: ["linear"] }],
  ["a list in a new order", { resume: true, mcp: ["docs", "linear"], progress: true }, { mcp: ["linear", "docs"] }],
  ["a deleted key from the middle", { resume: true, packages: false, progress: true }, { packages: null }],
  ["a deleted list from the middle", { resume: true, excludeTools: ["bash", "write"], progress: true }, { excludeTools: null }],
  ["a delete and an add together", { excludeTools: ["bash"], resume: true }, { excludeTools: null, mcp: ["docs"] }],
  ["a cap written as a string with its zeros", { maxCostUsd: "2.50", resume: true }, { maxCostUsd: "1.5" }],
  ["a cap written as a number", { maxCostUsd: 2.5, resume: true }, { maxCostUsd: "1.5" }],
  ["a whole-number cap", { maxCostUsd: 2, resume: true }, { maxCostUsd: "1.5" }],
  ["packages true", { packages: true, resume: true }, { packages: false }],
  ["a flow", { resume: true }, { flow: "review" }],
  ["a model and its provider", { provider: "anthropic", model: "claude-haiku-4-5", resume: true }, { provider: null, model: "claude-sonnet-5-5" }],
  ["a list and the model on it", { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU], fallbackModels: [HAIKU], resume: true }, { model: "claude-sonnet-5-5", models: [SONNET], fallbackModels: null }],
]) {
  test(`an Undo puts the file's bytes back for ${what}, through the banner's own form`, async () => {
    const f = fixture({ run: start, settings: { maxCostUsd: "5" } });
    const before = f.read();
    const out = await write(f, change);
    assert.notEqual(f.read(), before);
    assert.equal(out.plan.undo, "Put trigger row 2 back as it was");
    assert.equal(out.plan.inverse.action, "trigger-environment-edit");
    const body = undoBody(out.plan.inverse);
    assert.deepEqual(body, out.plan.inverse.body, "the form reads back what the inverse names, null and lists included");
    assert.equal(body.pageDigest, f.digest(), "it names the entry the write left");
    const back = await f.service.preview(body, operator);
    assert.ok(back.plan, JSON.stringify(back));
    assert.deepEqual(await f.service.apply(back, operator), { ok: true });
    assert.equal(f.read(), before);
    // And the Undo has a way back of its own.
    const again = await f.service.preview(back.plan.inverse.body, operator);
    assert.ok(again.plan, JSON.stringify(again));
  });
}

test("an Undo of an edit that stamped the file's version takes the stamp back with it, byte for byte", async () => {
  const f = fixture({ run: { steer: true }, deps: { versionTables: { triggers: { supported: 2, runTable: { packages: 2 } }, jobData: { table: {} } }, readHosts: async () => ({ hosts: [{ name: "a", triggersVersion: "2" }] }) } });
  const before = f.read();
  const out = await write(f, { packages: false });
  assert.equal(JSON.parse(f.read()).version, 2);
  const back = await f.service.preview(out.plan.inverse.body, operator);
  assert.deepEqual(await f.service.apply(back, operator), { ok: true });
  assert.equal(f.read(), before);
});

test("a file the writer did not write comes out in its form, as every writer of this file leaves it, and no Undo restores that", async () => {
  const f = fixture();
  // A layout of its own, a `version` of 1, and a number written with its zeros: each legal, and none of them what the writer writes.
  const hand = `{"version": 1, "triggers": [{"on": {"type": "comment", "phrase": "@pi"}, "run": {"kind": "github", "flow": "fix", "steer": true, "maxCostUsd": 2.50}}]}`;
  nodeFs.writeFileSync(f.paths.triggersPath, hand);
  const seen = comment({ steer: true, maxCostUsd: 2.5 });
  const out = await f.service.preview({ index: 0, pageDigest: triggerEntryDigest(JSON.parse(hand).triggers[0]), packages: false }, operator);
  assert.equal(out.beforeText, hand);
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  const written = text({ triggers: [{ on: seen.on, run: { ...seen.run, packages: false } }] });
  assert.equal(f.read(), written, "no version key, 2.5, and the writer's layout");
  assert.ok(!f.read().includes("version") && f.read().includes("2.5") && !f.read().includes("2.50"));
  // The Undo puts back what it touched, and only that: the file does not become what it was.
  const back = await f.service.preview(out.plan.inverse.body, operator);
  assert.deepEqual(await f.service.apply(back, operator), { ok: true });
  assert.equal(f.read(), text({ triggers: [seen] }));
  assert.notEqual(f.read(), hand);
  const again = await f.service.preview({ index: 0, pageDigest: f.digest(0), excludeTools: null }, operator);
  assert.deepEqual(again, { unchanged: "trigger row 1 already says this." }, "formatting alone is not a change, so it asks no Confirm");
});

test("the undo's shape: null for an added key, a list as itself, keyOrder only where it is needed", async () => {
  const added = fixture({ run: { resume: true } });
  const planned = await write(added, { mcp: ["docs"], packages: false });
  assert.deepEqual(planned.plan.inverse.body, { index: 1, pageDigest: added.digest(), mcp: null, packages: null });

  const listed = fixture({ run: { mcp: ["docs", "linear"], resume: true } });
  const list = await write(listed, { mcp: ["linear"] });
  assert.deepEqual(list.plan.inverse.body, { index: 1, pageDigest: listed.digest(), mcp: ["docs", "linear"] });

  const middle = fixture({ run: { packages: false, resume: true } });
  const removed = await write(middle, { packages: null });
  assert.deepEqual(removed.plan.inverse.body, { index: 1, pageDigest: middle.digest(), packages: false, keyOrder: ["kind", "flow", "packages", "resume"] });

  // A key at the end comes back at the end on its own, so no order is sent.
  const last = fixture({ run: { resume: true, packages: false } });
  const ended = await write(last, { packages: null });
  assert.deepEqual(ended.plan.inverse.body, { index: 1, pageDigest: last.digest(), packages: false });
});

test("the undo touches only what the edit changed: a key sent with the value it had is not put back", async () => {
  const f = fixture({ run: { mcp: ["docs"], resume: true } });
  const out = await write(f, { mcp: ["docs"], packages: false });
  assert.deepEqual(out.plan.inverse.body, { index: 1, pageDigest: f.digest(), packages: null });
  assert.deepEqual(out.plan.changes.map((change) => change.key), ["packages"]);
});

test("an Undo over a later change refuses by its digest, and writes nothing", async () => {
  const f = fixture();
  const out = await write(f, { packages: false });
  const moved = JSON.parse(f.read());
  moved.triggers[1].run.flow = "review";
  nodeFs.writeFileSync(f.paths.triggersPath, text(moved));
  const before = f.read();
  const back = await f.service.preview(out.plan.inverse.body, operator);
  assert.equal(back.status, 409);
  assert.equal(f.read(), before);
});

test("a key order that is not the entry's keys refuses: it reorders, and can never add or drop one", async () => {
  const f = fixture({ run: { resume: true } });
  const before = f.read();
  for (const keyOrder of [["kind", "flow"], ["kind", "flow", "resume", "packages", "extra"], ["kind", "kind", "flow", "resume"]]) {
    assert.deepEqual(await f.service.preview(ask(f, { packages: false, keyOrder }), operator), { refusal: "This trigger's keys changed since the edit being undone. Reload the page and make the change again.", status: 409, state: "changed" }, JSON.stringify(keyOrder));
  }
  assert.equal(f.read(), before);
  const fine = await f.service.preview(ask(f, { packages: false, keyOrder: ["packages", "flow", "kind", "resume"] }), operator);
  assert.ok(fine.plan);
  assert.deepEqual(await f.service.apply(fine, operator), { ok: true });
  assert.deepEqual(Object.keys(f.entry().run), ["packages", "flow", "kind", "resume"]);
});

test("a key the file held as null has no button back: null means delete, so its Undo says by hand", async () => {
  const f = fixture({ run: { model: null, provider: null, resume: true } });
  const out = await write(f, { model: "claude-sonnet-5-5", provider: "anthropic" });
  assert.equal(out.plan.inverse, null);
  assert.equal(out.plan.undo, "Edit trigger row 2 back by hand: the file held run.provider as null, which this page cannot write");
});

test("a trigger this page would refuse today has no button back: its Undo says why, by hand", async () => {
  // The file holds a cap below the model's first call, written by hand. The person fixes it by choosing a cheaper model.
  const f = fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "2" } });
  const out = await write(f, { model: "claude-haiku-4-5" });
  assert.equal(out.plan.inverse, null);
  assert.match(out.plan.undo, /^Edit trigger row 2 back by hand: this page would refuse what it said before\. anthropic\/claude-opus-5-5 needs at least \$2\.654295/);
});

test("an edit no change would not judge the state it leaves behind: an Undo of the flow keeps its button", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "2" } });
  const out = await write(f, { flow: "review" });
  assert.deepEqual(out.plan.inverse.body, { index: 1, pageDigest: f.digest(), flow: "fix" });
});

test("the widest undo a person can make still fits the session's flash, so its button is not silently dropped", async () => {
  const models = Array.from({ length: 16 }, (_, i) => `anthropic/model-${"x".repeat(180)}-${i}`);
  const f = fixture({ run: { models, fallbackModels: models, mcp: Array.from({ length: 8 }, (_, i) => `server-${"y".repeat(20)}-${i}`), excludeTools: ["bash", "read", "write", "edit", "grep", "find", "ls", "powershell"], packages: false, resume: true }, deps: { checkModelsKnown: () => ({ ok: true }) } });
  const out = await write(f, { models: null, fallbackModels: null, mcp: null, excludeTools: null, packages: null });
  assert.ok(Buffer.byteLength(JSON.stringify(out.plan.inverse)) < 16384);
});

// ---- the first call ---------------------------------------------------------------------------------------------------

test("a cap below what any call needs refuses with a short task's amount, naming the trigger's own cap", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, settings: { maxCostUsd: "5" } });
  const before = f.read();
  const out = await refusal(f, { model: "claude-opus-5-5", maxCostUsd: "2" });
  assert.equal(out.refusal, "anthropic/claude-opus-5-5 needs at least $2.654295 for a short task's first call, above this trigger's $2.00 job cap, so the runner would refuse every call to it before it is sent. Choose another model, or a job cap of at least $2.654295; a repository's context files and a longer task need more.");
  assert.equal(out.status, 400);
  assert.equal(f.read(), before);
});

/** The hosts' published subscription status (issue #1008) with one Claude connection, bound or not, with or without paid overage. */
const claudeStatus = ({ active = true, extraUsageCreditMicros = null } = {}) => ({ state: "ready", partial: false, connections: [{ id: "claude-main", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini2", active, state: "connected", compatibility: "verified", extraUsageCreditMicros }] });

test("a limit taken off an automation whose pool mixes a plan with a key is warned about, since its jobs are refused without one (issue #1683)", async () => {
  const candidates = ["anthropic/claude-haiku-4-5", "openai/gpt-5"], deps = { readSubscriptionStatus: async () => claudeStatus(), readHosts: async () => ({ hosts: [] }) };
  const pool = { model: undefined, provider: undefined, modelSelection: { strategy: "random", candidates }, models: candidates, maxCostUsd: "5" };
  const mixed = fixture({ run: pool, deps }), gone = await mixed.service.preview(ask(mixed, { maxCostUsd: null }), operator);
  assert.ok(gone.summary, JSON.stringify(gone));
  assert.match(gone.summary.join(" "), /beside models an API key pays for, and without a limit of its own these jobs are refused \(auth-route-unbounded\)/);
  const lower = await mixed.service.preview(ask(mixed, { maxCostUsd: "4" }), operator);
  assert.doesNotMatch(lower.summary.join(" "), /auth-route-unbounded/);
  const keys = fixture({ run: pool, deps: { ...deps, readSubscriptionStatus: async () => claudeStatus({ active: false }) } });
  assert.doesNotMatch((await keys.service.preview(ask(keys, { maxCostUsd: null }), operator)).summary.join(" "), /auth-route-unbounded/, "every one of them is paid by a key");
});

test("issue #1008: a model the published status binds to a subscription with no paid extra usage is not judged against the cap", async () => {
  const reads = [];
  const bound = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, settings: { maxCostUsd: "5" }, deps: { readSubscriptionStatus: async () => (reads.push(1), claudeStatus()) } });
  const out = await bound.service.preview(ask(bound, { model: "claude-opus-5-5", maxCostUsd: "2" }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.doesNotMatch(out.summary.join(" "), /needs at least/);
  assert.equal(reads.length, 1, "read once for the change and its Undo");
  // Paid overage: its calls may be billed and count against the cap, so the cap is judged as before.
  const paid = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, settings: { maxCostUsd: "5" }, deps: { readSubscriptionStatus: async () => claudeStatus({ extraUsageCreditMicros: 5_000_000 }) } });
  assert.match((await refusal(paid, { model: "claude-opus-5-5", maxCostUsd: "2" })).refusal, /needs at least \$2\.654295/);
  // Not bound, a status that cannot be read, or none: as before.
  for (const readSubscriptionStatus of [async () => claudeStatus({ active: false }), async () => { throw new Error("down"); }, async () => null]) {
    const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, settings: { maxCostUsd: "5" }, deps: { readSubscriptionStatus } });
    assert.match((await refusal(f, { model: "claude-opus-5-5", maxCostUsd: "2" })).refusal, /needs at least \$2\.654295/);
  }
});

test("issue #1008: a published status that never answers is waited for only the jobs read's bound, and then names nothing", { timeout: 20_000 }, async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, settings: { maxCostUsd: "5" }, deps: { jobsReadMs: 50, readSubscriptionStatus: () => new Promise(() => {}) } });
  assert.match((await refusal(f, { model: "claude-opus-5-5", maxCostUsd: "2" })).refusal, /needs at least \$2\.654295/);
});

test("under the deployment's cap the way out is another model or its settings, never this page, and never raising it here", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, settings: { maxCostUsd: "2" } });
  const out = await refusal(f, { model: "claude-opus-5-5" });
  assert.equal(out.refusal, "anthropic/claude-opus-5-5 needs at least $2.654295 for a short task's first call, above the deployment's $2.00 job cap, so the runner would refuse every call to it before it is sent. A trigger can only lower the deployment's job cap: choose another model. The deployment's own cap belongs to its settings, not to this page.");
  assert.doesNotMatch(out.refusal, /raise/i);
  // A trigger cap below that deployment cap reads the same, since no cap this trigger could set would let the call through.
  const lower = await refusal(f, { model: "claude-opus-5-5", maxCostUsd: "1" });
  assert.match(lower.refusal, /above the deployment's \$2\.00 job cap/);
});

const contextOf = (bytes) => ({ systemPrompt: "x".repeat(bytes - JSON.stringify({ systemPrompt: "" }).length) });
const admits = (capMicros, model, bytes) => createCostGuard({ capMicros, env: {}, log: () => {} }).admit({ method: "streamSimple", model, args: [contextOf(bytes), {}] }) === null;

for (const [provider, id] of [["anthropic", "claude-opus-5-5"], ["anthropic", "claude-sonnet-5-5"], ["anthropic", "claude-haiku-4-5"], ["openai", "gpt-5.5"]]) {
  test(`the amount offered for ${provider}/${id} admits a short task's first call on the real guard, and a cap at it reads clean`, async () => {
    const f = fixture();
    const out = await refusal(f, { provider, model: id, maxCostUsd: "0.01" });
    const printed = /a job cap of at least \$([0-9.]+);/.exec(out.refusal)[1];
    const model = builtinModel(provider, id);
    const cap = parseUsdMicros(printed, "printed");
    assert.equal(admits(cap, model, FIRST_CALL_SHORT_TASK_BYTES), true, "the amount a person is told admits the request");
    assert.equal(admits(cap, model, DEFAULT_CONTEXT_BYTES), true);
    assert.equal(admits(cap - 1, model, FIRST_CALL_SHORT_TASK_BYTES), false, "and it is the least that does");
    const clean = await f.service.preview(ask(f, { provider, model: id, maxCostUsd: printed }), operator);
    assert.ok(clean.plan, JSON.stringify(clean));
    assert.ok(!clean.summary.some((line) => line.includes("only for the smallest first call")), clean.summary.join("\n"));
    // Why the floor is no answer: it admits a request smaller than any job sends, and neither of the two a job does.
    const floor = firstCallFloorMicros(model);
    assert.equal(admits(floor, model, 4096), true);
    assert.equal(admits(floor, model, DEFAULT_CONTEXT_BYTES), false, "a job's smallest first call");
    assert.equal(admits(floor, model, FIRST_CALL_SHORT_TASK_BYTES), false, "a short task's");
  });
}

test("a cap that clears the floor and not a short task previews, with a warning that most jobs would be refused before they spend", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-opus-5-5" } });
  const out = await f.service.preview(ask(f, { maxCostUsd: "2.62144" }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.ok(out.summary.includes("anthropic/claude-opus-5-5 clears this $2.62144 job cap only for the smallest first call: a short task's needs $2.654295, so most jobs that call it would be refused before they spend. Choose another model, or a job cap of at least $2.654295; a repository's context files and a longer task need more."), out.summary.join("\n"));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true }, "a warning, not a refusal: the person has read it");
  // Under a deployment's cap no value here clears it, and the warning says so instead of offering one.
  const held = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, settings: { maxCostUsd: "2.63" } });
  const said = await held.service.preview(ask(held, { model: "claude-opus-5-5" }), operator);
  assert.ok(said.summary.includes("anthropic/claude-opus-5-5 clears this $2.63 job cap only for the smallest first call: a short task's needs $2.654295, so most jobs that call it would be refused before they spend. A trigger can only lower the deployment's job cap: choose another model. The deployment's own cap belongs to its settings, not to this page."), said.summary.join("\n"));
  // A listed model that only just fits is said too, and one that fits is not.
  const listed = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" } });
  const both = await listed.service.preview(ask(listed, { models: [HAIKU, OPUS], maxCostUsd: "2.63" }), operator);
  assert.deepEqual(both.summary.filter((line) => line.includes("only for the smallest first call")).map((line) => line.split(" ")[0]), [OPUS]);
});

test("maxCostUsd none is said in words and always as a widening, written as it is under version 21, and goes back to an amount (issue #1456)", async () => {
  const widening = (out) => out.summary.filter((line) => line.startsWith("This widens what each job may spend"));
  // Under the deployment's cap, beside this trigger's own lower one.
  const live = (triggersVersion, jobDataVersion) => ({ readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion, jobDataVersion }] }) });
  const under = fixture({ run: { maxCostUsd: "2" }, settings: { maxCostUsd: "5" }, deps: live("21", "26") });
  const a = await write(under, { maxCostUsd: "none" });
  assert.ok(a.summary.includes("Job cap: $2.00 to no limit; its jobs run under the deployment's $5.00."), JSON.stringify(a.summary));
  assert.deepEqual(widening(a), ["This widens what each job may spend: no cap of its own, up to the deployment's $5.00."]);
  assert.deepEqual([under.entry().run.maxCostUsd, JSON.parse(under.read()).version], ["none", 21]);
  // Where none was set and the deployment sets none: no number moves, and it is still a widening.
  const open = fixture({ deps: live("21", "26") });
  const b = await write(open, { maxCostUsd: "none" });
  assert.ok(b.summary.includes("Job cap: no limit, where this trigger set none; the deployment sets none, so its jobs have no cap."), JSON.stringify(b.summary));
  assert.deepEqual(widening(b), ["This widens what each job may spend: no cap at all."]);
  // Back to an amount: no widening, and the file keeps no version nothing in it needs.
  const c = await write(open, { maxCostUsd: "1.50" });
  assert.ok(c.summary.includes("Job cap: no limit to $1.50."), JSON.stringify(c.summary));
  assert.deepEqual(widening(c), []);
  assert.equal(JSON.parse(open.read()).version, undefined);
  for (const line of [...a.summary, ...b.summary, ...c.summary]) assert.doesNotMatch(line, /\$none|\$NaN/);
  // A live host of the release before would refuse the file as newer, so the page names it and writes nothing.
  const mixed = fixture({ deps: live("20", "25") });
  assert.match((await refusal(mixed, { maxCostUsd: "none" })).refusal, /mini1/);
  // Any other word is the loader's refusal, as before.
  for (const bad of ["None", "unlimited", "0", ""]) assert.match((await refusal(open, { maxCostUsd: bad })).refusal, /run\.maxCostUsd/, bad);
});

test("a raise above the deployment's cap refuses in words that say a trigger can only lower it", async () => {
  const f = fixture({ settings: { maxCostUsd: "5" } });
  const out = await refusal(f, { maxCostUsd: "7" });
  assert.equal(out.refusal, "A trigger's job cap can only lower the deployment's: $7.00 is above its $5.00. Set $5.00 or less here, or remove this trigger's cap to run under the deployment's. The deployment's own cap belongs to its settings, not to this page.");
  assert.doesNotMatch(out.refusal, /raise/i);
  assert.ok((await f.service.preview(ask(f, { maxCostUsd: "5" }), operator)).plan, "exactly the deployment's is not above it");
  // Issue #1456: "none" is above nothing. It lifts this trigger's own cap, and the deployment's still holds its jobs.
  const none = fixture({ settings: { maxCostUsd: "5" }, deps: { readHosts: async () => ({ hosts: [] }) } });
  assert.ok((await none.service.preview(ask(none, { maxCostUsd: "none" }), operator)).plan, "none is no raise of the deployment's");
  // What the specs promise: it may offer this trigger's own cap, below the deployment's, and never to move the deployment's.
  const below = fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "1" }, settings: { maxCostUsd: "5" } });
  assert.match((await refusal(below, { maxCostUsd: "0.5" })).refusal, /a job cap of at least \$2\.654295/);

});

test("the env's cap counts too: a file above it stops at the worker's load, whatever the overlay says", async () => {
  const f = fixture({ settings: { maxCostUsd: "10" }, env: { PI_MAX_COST_USD: "5" } });
  assert.match((await refusal(f, { maxCostUsd: "7" })).refusal, /\$7\.00 is above its \$5\.00/);
  const lowerOverlay = fixture({ settings: { maxCostUsd: "3" }, env: { PI_MAX_COST_USD: "5" } });
  assert.match((await refusal(lowerOverlay, { maxCostUsd: "4" })).refusal, /\$4\.00 is above its \$3\.00/);
  const envOnly = fixture({ env: { PI_MAX_COST_USD: "5" } });
  assert.match((await refusal(envOnly, { maxCostUsd: "6" })).refusal, /\$6\.00 is above its \$5\.00/);
});

test("a cap set only in the env is the deployment's cap for a job's first call and for its words", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", maxCostUsd: "1" }, env: { PI_MAX_COST_USD: "2" } });
  assert.match((await refusal(f, { model: "claude-opus-5-5", maxCostUsd: null })).refusal, /above the deployment's \$2\.00 job cap/);
  const removed = await f.service.preview(ask(f, { maxCostUsd: null }), operator);
  assert.equal(removed.plan.changes[0].line, "Job cap: $1.00 removed; its jobs run under the deployment's $2.00.");
});

test("with no deployment cap a trigger's is a narrowing of nothing: any amount is taken, and the first call is judged against it", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-opus-5-5" } });
  assert.ok((await f.service.preview(ask(f, { maxCostUsd: "900" }), operator)).plan);
  assert.ok((await f.service.preview(ask(f, { maxCostUsd: "2.62144" }), operator)).plan, "exactly the floor is not refused");
  assert.match((await refusal(f, { maxCostUsd: "2.62143" })).refusal, /needs at least \$2\.654295/, "a micro-dollar under it is");
});

test("the bound is judged only when the edit sends a model field or the cap", async () => {
  // A hand-written pairing the runner refuses. An edit of something else is no reason to refuse the person.
  const run = { provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "2" };
  for (const change of [{ flow: "review" }, { mcp: ["docs"] }, { packages: false }, { excludeTools: ["bash"] }]) {
    const f = fixture({ run });
    assert.ok((await f.service.preview(ask(f, change), operator)).plan, JSON.stringify(change));
  }
  for (const change of [{ model: "claude-opus-5-5", maxCostUsd: "1" }, { maxCostUsd: "1" }, { models: [OPUS] }, { fallbackModels: [OPUS], models: [OPUS, HAIKU] }, { provider: "anthropic", model: "claude-opus-5-5" }]) {
    const f = fixture({ run: { ...run, maxCostUsd: "1" } });
    const out = await f.service.preview(ask(f, change), operator);
    assert.match(out.refusal ?? out.unchanged ?? "", /needs at least \$2\.654295|already says this/, JSON.stringify(change));
  }
  const bad = fixture({ run: { model: "claude-opus-5-5", maxCostUsd: "2" } });
  assert.match((await refusal(bad, { provider: "anthropic" })).refusal, /needs at least/, "the provider alone is a model field");
});

test("a model a job does not start on warns by name above the cap, and says only that a job cannot use it under this cap", async () => {
  const opusUnder = "anthropic/claude-opus-5-5 needs at least $2.654295 for a short task's first call, so a job cannot use it under this cap.";
  const listed = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, settings: { maxCostUsd: "2" } });
  assert.equal(await warned(listed, { models: [HAIKU, OPUS] }), opusUnder);
  const listedSummary = (await listed.service.preview(ask(listed, { models: [HAIKU, OPUS] }), operator)).summary.join(" ");
  assert.ok(!listedSummary.includes("clears this"), "said once: a model that cannot clear the cap is not also one that barely does");
  const fallback = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, OPUS] }, settings: { maxCostUsd: "5" } });
  assert.equal(await warned(fallback, { fallbackModels: [OPUS], maxCostUsd: "2" }), opusUnder);
  // A fallback this trigger names off the deployment's list counts as named, though no list of its own holds it.
  const envFallback = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: `${HAIKU},${OPUS}` } });
  assert.equal(await warned(envFallback, { fallbackModels: [OPUS], maxCostUsd: "2" }), opusUnder);
  // What the runtime does with such a cap, on the real guard: the job's main model gets its first call, and the listed one is refused it.
  const cap = parseUsdMicros("2", "cap");
  assert.equal(admits(cap, builtinModel("anthropic", "claude-haiku-4-5"), FIRST_CALL_SHORT_TASK_BYTES), true);
  assert.equal(admits(cap, builtinModel("anthropic", "claude-opus-5-5"), FIRST_CALL_SHORT_TASK_BYTES), false);
  // And it can be confirmed: nothing about a model a job may never call stops a person.
  const planned = await listed.service.preview(ask(listed, { models: [HAIKU, OPUS] }), operator);
  assert.deepEqual(await listed.service.apply(planned, operator), { ok: true });
  assert.deepEqual(listed.entry().run.models, [HAIKU, OPUS]);
  // The main model above it is a job that cannot start, and that still refuses.
  assert.match((await refusal(fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", models: [HAIKU, OPUS] } }), { maxCostUsd: "1" })).refusal, /^anthropic\/claude-opus-5-5 needs at least/);
  // The deployment allows a dear model this trigger never named: lowering this trigger's cap is no fault of that model's.
  const envList = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: `${HAIKU},${OPUS}` } });
  await quiet(envList, { maxCostUsd: "1" });
  const roles = fixture({ doc: { modelRoles: { default: { architect: OPUS } }, triggers: [cron, comment({ provider: "anthropic", model: "claude-haiku-4-5" })] } });
  await quiet(roles, { maxCostUsd: "1" });
});

test("a listed model no cap can bound warns too, where one a job starts on refuses", async () => {
  const overlay = { providers: { ollama: { baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions", apiKey: "x", models: [{ id: "local", cost: { input: 100000, output: 100000, cacheRead: 0, cacheWrite: 0 }, maxTokens: 100, contextWindow: 1000 }] } } };
  const run = { provider: "anthropic", model: "claude-haiku-4-5" };
  assert.equal(await warned(fixture({ overlay, run, settings: { maxCostUsd: "5" } }), { models: [HAIKU, "ollama/local"] }), "ollama/local's output cap travels as max_completion_tokens to a server that may ignore it, so a job cannot use it under this cap.");
  const radius = await warned(fixture({ run, settings: { maxCostUsd: "5" } }), { models: [HAIKU, "radius/deepseek-v4.1-flash"] });
  assert.match(radius, /^radius\/deepseek-v4\.1-flash: Radius \(pi-messages\) has no verified local cost bound.*, so a job cannot use it under this cap\.$/);
  // One the catalog does not hold, on a cap edit that asks nothing of the catalog: a provider's own rule, and not one this page could not judge.
  const radiusFixture = fixture({ run: { ...run, models: [HAIKU, "radius/not-in-its-catalog"] }, settings: { maxCostUsd: "5" } });
  assert.match(await warned(radiusFixture, { maxCostUsd: "4" }), /^radius\/not-in-its-catalog: Radius \(pi-messages\) has no verified local cost bound/);
  assert.ok(!(await radiusFixture.service.preview(ask(radiusFixture, { maxCostUsd: "4" }), operator)).summary.join(" ").includes("could not be bounded"));
});

test("an overlay models.json that cannot be read stays unread for every model the edit names: none is priced or judged without it", async () => {
  const overlay = { providers: { anthropic: { models: [{ id: "claude-opus-5-5", cost: { input: 0.01, output: 0.01, cacheRead: 0, cacheWrite: 0 }, maxTokens: 100, contextWindow: 1000 }] } } };
  let armed = false;
  const fs = { ...nodeFs, readFileSync: (path, ...rest) => {
    if (armed && String(path).endsWith("models.json")) throw Object.assign(new Error("EIO"), { code: "EIO" });
    return nodeFs.readFileSync(path, ...rest);
  } };
  const run = { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] };
  const f = fixture({ run, overlay, deps: { fs } });
  armed = true;
  const out = await f.service.preview(ask(f, { maxCostUsd: "1", models: [HAIKU, SONNET, OPUS] }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  for (const name of [SONNET, OPUS]) assert.ok(out.plan.warnings.includes(`The overlay's models.json could not be read just now, so whether this deployment knows ${name} could not be judged here; a pickup asks again.`), out.plan.warnings.join(" | "));
  // Under a $1 cap the builtin table would say opus cannot clear it: with the file unread no amount is claimed, in either direction,
  // and the file is what is said, not a bound the runner is left to judge.
  assert.ok(!out.summary.join(" ").includes("$2.654295"), out.summary.join("\n"));
  assert.ok(!out.summary.join(" ").includes("could not be bounded"), out.summary.join("\n"));
  // One failed read, and the next would have answered: the judgement holds to what it read, for the second model as for the first.
  let failures = 1;
  const once = { ...nodeFs, readFileSync: (path, ...rest) => {
    if (String(path).endsWith("models.json") && failures > 0) {
      failures -= 1;
      throw Object.assign(new Error("EIO"), { code: "EIO" });
    }
    return nodeFs.readFileSync(path, ...rest);
  } };
  const g = fixture({ run, overlay, deps: { fs: once } });
  const onceOut = await g.service.preview(ask(g, { models: [HAIKU, SONNET, OPUS] }), operator);
  for (const name of [SONNET, OPUS]) assert.ok(onceOut.plan.warnings.includes(`The overlay's models.json could not be read just now, so whether this deployment knows ${name} could not be judged here; a pickup asks again.`), onceOut.plan.warnings.join(" | "));
});

// The real reader over a real file, as the console's own wiring reads it (`cli.mjs`): the shell never reaches this.
const envFile = (f, text, platform = "darwin") => {
  nodeFs.writeFileSync(join(f.dir, ".env"), text, { mode: 0o600 });
  return (keys) => {
    // One loader's reading, whichever machine runs this: a line can be a hazard to one service's loader and plain to another's.
    const read = deploymentServiceEnv({ env: {}, dir: f.dir, keys, fs: nodeFs, platform });
    if (read.unreadable || read.untrusted) throw new Error("no");
    return { env: read.env, unread: [...read.unread.map((row) => row.key), ...read.hazardSkipped], hazardLine: read.shellRunsLine ?? (read.hazardSkipped.length > 0 ? read.hazard?.line ?? null : null) };
  };
};
const withEnvFile = (run, text, env = {}, platform = "darwin") => {
  const base = fixture({ run, env });
  const readHostEnv = envFile(base, text, platform);
  return { ...base, service: createTriggerEnvironmentActions({ paths: base.paths, env: { PI_MAX_COST_USD: "9", PI_PROVIDER: "anthropic", PI_MODEL: "claude-opus-5-5", ...env }, now: () => NOW, deploymentDir: base.dir, readHostEnv }) };
};

test("a deployment's cap and model come from its file: a console started from a shell that says otherwise changes nothing", async () => {
  // The shell (the console's own environment) says $9 and the file $2, so a worker's loader refuses a $5 trigger cap, and the whole file with it.
  const f = withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, "PI_MAX_COST_USD=2\nPI_PROVIDER=anthropic\nPI_MODEL=claude-haiku-4-5\n");
  assert.match((await refusal(f, { maxCostUsd: "5" })).refusal, /^A trigger's job cap can only lower the deployment's: \$5\.00 is above its \$2\.00\./);
  await quiet(f, { maxCostUsd: "1.50" });
  // The other way round: the file says nothing of a cap, so the shell's lower one does not refuse anything.
  const open = withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, "PI_PROVIDER=anthropic\n", { PI_MAX_COST_USD: "1" });
  await quiet(open, { maxCostUsd: "4" });
  // The list is the file's too.
  const listed = withEnvFile({ provider: "anthropic", model: "claude-sonnet-5-5" }, `PI_ALLOWED_MODELS=${SONNET}\n`);
  assert.match(await warned(listed, { model: "claude-haiku-4-5" }), /refused as model-not-allowed/);
  // And the job's main model: the shell's opus could not clear a $1 cap, and the file's haiku does.
  await quiet(withEnvFile({}, "PI_PROVIDER=anthropic\nPI_MODEL=claude-haiku-4-5\n"), { maxCostUsd: "1" });
});

test("a cap the loader would refuse, beside a line it cannot vouch for: under a sourcing shell it warns of the whole file, and where the reader can take the key it refuses", async () => {
  const run = { provider: "anthropic", model: "claude-haiku-4-5" };
  const text = "PI_MAX_COST_USD=2\nOTHER=ab cd\n";
  const shell = withEnvFile(run, text);
  const words = await warned(shell, { maxCostUsd: "5" });
  assert.equal(words, "Line 2 of this host's .env could not be read as the worker reads it, so the deployment's job cap and its list of models could not be judged here. A trigger's cap above what the worker reads makes it refuse the whole file.");
  // It stays a warning: the file alone does not decide this, and the worker's own line may read otherwise on the host that runs it.
  const planned = await shell.service.preview(ask(shell, { maxCostUsd: "5" }), operator);
  assert.deepEqual(await shell.service.apply(planned, operator), { ok: true });
  // What that write meets, in the worker's own loader, at the value this shape really sources to.
  assert.throws(() => loadSchedules({ triggersFile: shell.paths.triggersPath, maxCostUsd: "2" }), /run\.maxCostUsd is above this deployment's PI_MAX_COST_USD/);
  // To systemd `OTHER=ab cd` is one key's value it cannot vouch for, and no hazard: the cap's own line is read, and judged.
  assert.match((await refusal(withEnvFile(run, text, {}, "linux"), { maxCostUsd: "5" })).refusal, /^A trigger's job cap can only lower the deployment's: \$5\.00 is above its \$2\.00\./);
});

test("why a plain line is not believed beside one a sourcing shell runs: each of these reads $2 by its own line and sources otherwise", (t) => {
  if (!nodeFs.existsSync("/bin/sh")) return t.skip("no /bin/sh here");
  const dir = tempDir("pd-800-env-source-");
  const sourced = (text) => {
    nodeFs.writeFileSync(join(dir, ".env"), text);
    return execFileSync("/bin/sh", ["-c", 'set -a; . ./.env; set +a; printf %s "${PI_MAX_COST_USD-unset}"'], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  };
  assert.equal(sourced("PI_MAX_COST_USD=2\nOTHER=ab cd\n"), "2", "the shape met: this one happens to leave it");
  assert.equal(sourced("PI_MAX_COST_USD=2\nOTHER=ab export PI_MAX_COST_USD=9\n"), "9");
  assert.equal(sourced("PI_MAX_COST_USD=2\nunset PI_MAX_COST_USD\n"), "unset");
  assert.equal(sourced("exit 0\nPI_MAX_COST_USD=2\n"), "", "the shell ended on that line, so nothing after the sourcing ran");
  const read = (text) => readEnvAssignments(text, ["PI_MAX_COST_USD"], { loader: "shell" }).PI_MAX_COST_USD;
  for (const text of ["PI_MAX_COST_USD=2\nOTHER=ab export PI_MAX_COST_USD=9\n", "PI_MAX_COST_USD=2\nunset PI_MAX_COST_USD\n", "exit 0\nPI_MAX_COST_USD=2\n"]) {
    const line = read(text);
    assert.deepEqual([line.plain, line.value, line.vouched], [true, "2", false], "its own line reads plain, and the reader does not vouch for it");
  }
  // An open quote above takes the key into its own value. The reader sees that one itself, so there is no plain line to believe.
  const quoted = "OTHER='ab\nPI_MAX_COST_USD=2\nMORE=cd'\n";
  assert.equal(sourced(quoted), "unset");
  assert.deepEqual([read(quoted).plain, read(quoted).value, read(quoted).vouched], [false, null, false]);
});

/** What the shipped wrapper hands a worker, run the way a rendered unit runs it: the deployment folder as its directory, the command as its arguments. */
const WRAPPER = join(dirname(fileURLToPath(import.meta.url)), "../../deploy/worker-env-wrapper.sh");
const wrapperReads = (dir) => execFileSync("/bin/sh", [WRAPPER, process.execPath, "-e", 'process.stdout.write(process.env.PI_MAX_COST_USD ?? "unset")'], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH }, stdio: ["ignore", "pipe", "ignore"] });

for (const [what, line, reads] of [
  ["a file it sources with a dot", ". ./more.env", ["2"]],
  ["a file it sources by name", "source ./more.env", ["2", "unset"]], // `source` is bash's: /bin/sh on macOS has it, dash does not, and that is its own way to differ
  ["an eval", 'eval "$(cat more.env)"', ["2"]],
  ["a command", "true", ["unset"]],
]) {
  test(`a line of a sourced .env that spells no key, ${what}: it is named, because the wrapper may read a cap this preview cannot`, async (t) => {
    if (!nodeFs.existsSync("/bin/sh")) return t.skip("no /bin/sh here");
    const f = withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, `OTHER=one\n${line}\n`);
    nodeFs.writeFileSync(join(f.dir, "more.env"), "PI_MAX_COST_USD=2\n");
    const read = wrapperReads(f.dir);
    assert.ok(reads.includes(read), read);
    const out = await f.service.preview(ask(f, { maxCostUsd: "5" }), operator);
    assert.deepEqual(out.plan.warnings, ["Line 2 of this host's .env could not be read as the worker reads it, so the deployment's job cap and its list of models could not be judged here. A trigger's cap above what the worker reads makes it refuse the whole file."]);
    assert.deepEqual(await f.service.apply(out, operator), { ok: true });
    if (read === "2") assert.throws(() => loadSchedules({ triggersFile: f.paths.triggersPath, maxCostUsd: read }), /run\.maxCostUsd is above this deployment's PI_MAX_COST_USD/);
  });
}

for (const [what, text] of [
  ["an export", "export PI_MAX_COST_USD=2\n"],
  ["an export beside a plain line", "PI_MAX_COST_USD=2\nexport OTHER=a\n"],
  ["a comment and a blank line", "# the deployment's cap\n\nexport PI_MAX_COST_USD=2\n"],
  ["a quoted value", 'PI_MAX_COST_USD="2"\nOTHER=\'a b\'\n'],
]) {
  test(`${what} in a sourced .env is an assignment like any other: nothing warns, and the cap is judged at what the wrapper reads`, async (t) => {
    if (!nodeFs.existsSync("/bin/sh")) return t.skip("no /bin/sh here");
    const f = withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, text);
    assert.equal(wrapperReads(f.dir), "2");
    assert.match((await refusal(f, { maxCostUsd: "5" })).refusal, /^A trigger's job cap can only lower the deployment's: \$5\.00 is above its \$2\.00\./);
    await quiet(f, { maxCostUsd: "1" });
  });
}

test("a carriage return on a comment line is no line a shell runs, so a file that spells no key there says nothing", async () => {
  const f = withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, "# a note\r\nOTHER=a\n");
  await quiet(f, { maxCostUsd: "1" });
});

test("to systemd a line it cannot parse is inert, so the same file spelling no key is read and judged as it is", async () => {
  const f = withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, "OTHER=one\n. ./more.env\n", {}, "linux");
  await quiet(f, { maxCostUsd: "5" });
});

test("a deployment's file it cannot vouch for leaves the cap unjudged, says so, and stops nobody", async () => {
  const note = (head) => `${head} so the deployment's job cap and its list of models could not be judged here. A trigger's cap above what the worker reads makes it refuse the whole file.`;
  const unread = withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, "PI_MAX_COST_USD=ab$cd\n");
  assert.equal(await warned(unread, { maxCostUsd: "5" }), note("This host's .env holds PI_MAX_COST_USD in a line that could not be read as the worker reads it,"));
  const untrusted = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, deps: { readHostEnv: () => { throw new Error("untrusted"); } } });
  assert.equal(await warned(untrusted, { maxCostUsd: "5" }), note("This host's .env could not be read as the worker reads it,"));
  const planned = await untrusted.service.preview(ask(untrusted, { maxCostUsd: "5" }), operator);
  assert.deepEqual(await untrusted.service.apply(planned, operator), { ok: true });
  // A value the file holds that the worker refuses is the file saying something, and that still refuses.
  assert.match((await refusal(withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, "PI_MAX_COST_USD=lots\n"), { maxCostUsd: "1" })).refusal, /The deployment's job cap could not be read/);
});

// ---- what a preview says of a trigger's fallbacks, held to the worker's own selection -------------------------------------------

/** The worker's real selection, on the job as a pickup hands it over, and what it passed over. A key, an egress entry or a cooldown is what a test gives it. */
const realSelection = async (job, { overlay = null, cooldowns = new Map(), credential, egress = false, allowlist = [] } = {}) => {
  const skipped = [];
  const out = await selectFailoverJob(job, {
    redis: { get: async (key) => cooldowns.get(key) ?? null },
    id: "gh-1",
    models: overlay,
    log: (event, row) => {
      if (event === "model_candidate_skipped") skipped.push(row);
    },
    checkCandidate: (candidate) => checkFailoverCandidate(candidate, { models: overlay, credential, egress, allowlist }),
  });
  return { ...out, skipped };
};
const FABLE = "anthropic/claude-fable-5"; // declares server-side fallbacks, which a job moved to it on a list of its own does not name
const TYPO = "anthropic/claude-typo";
const GPT = "openai/gpt-5.5";
const noOpenAiKey = async (job) => ({ ok: job.provider !== "openai" });
/** A main on cooldown, as `markModelCooldown` writes it. */
const coolingDown = async (ref) => {
  const cooldowns = new Map();
  await markModelCooldown({ eval: async (_script, _keys, key, _until, value) => { cooldowns.set(key, value); } }, ref, { kind: "rate-limited" }, { now: () => Date.now() });
  return cooldowns;
};

for (const [what, run, env, change, model, why] of [
  ["a main this host does not know", { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET], fallbackModels: [SONNET] }, {}, { model: "claude-typo", models: [TYPO, SONNET] }, TYPO, "model-unknown"],
  ["a main off this host's list", { provider: "anthropic", model: "claude-haiku-4-5", fallbackModels: [SONNET] }, { PI_ALLOWED_MODELS: SONNET }, { model: "claude-opus-5-5" }, OPUS, "model-not-allowed"],
  ["a fallback the worker will not price", { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] }, {}, { models: [HAIKU, "radius/deepseek-v4.1-flash"], fallbackModels: ["radius/deepseek-v4.1-flash"] }, "radius/deepseek-v4.1-flash", "model-unpriced"],
  ["a fallback this host does not know", { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] }, {}, { models: [HAIKU, TYPO], fallbackModels: [TYPO] }, TYPO, "model-unknown"],
  ["a fallback whose own fallbacks a job's list of one does not name", { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] }, {}, { models: [HAIKU, FABLE], fallbackModels: [FABLE] }, FABLE, "model-not-allowed"],
]) {
  test(`${what}, on a trigger with fallbacks: a job cannot use it, whatever else the job has, and no sentence says what the job does instead`, async () => {
    const f = fixture({ run, env });
    const out = await f.service.preview(ask(f, change), operator);
    assert.deepEqual(out.plan.warnings, [`On this host a job cannot use ${model} (${why}).`]);
    assert.ok(!/\bstarts on\b|\bskips\b|\bmoved to\b/.test(out.summary.join(" ")), out.summary.join(" | "));
    assert.deepEqual(await f.service.apply(out, operator), { ok: true });
    // Whatever the other candidates are and whatever this preview cannot see of them, the worker never hands a job this model, and where
    // its selection reaches the model the reason is the one the sentence gives.
    const [provider, ...rest] = model.split("/");
    const onList = !Object.hasOwn(env, "PI_ALLOWED_MODELS");
    const [mainOf] = [provider, rest.join("/")];
    const job = (first, others) => {
      const [p, ...m] = first.split("/");
      const candidates = [first, ...others];
      return { provider: p, model: m.join("/"), models: candidates.filter((ref) => onList || ref !== model), fallbackModels: others };
    };
    const cooldowns = await coolingDown(HAIKU);
    for (const others of [[HAIKU], [GPT], [HAIKU, GPT], ["anthropic/claude-nope"], [SONNET, HAIKU]]) {
      for (const context of [{}, { credential: noOpenAiKey }, { cooldowns }, { egress: true, allowlist: [] }]) {
        const first = await realSelection(job(model, others), context);
        assert.notEqual(first.ref, model, `${mainOf}: first, beside ${others}`);
        assert.deepEqual(first.skipped.find((row) => row.model === model), { model, reason: why }, "the reason the sentence gives");
        const [next, ...more] = others;
        const behind = await realSelection(job(next, [...more, model]), context);
        assert.notEqual(behind.ref, model, `behind ${others}`);
        const reached = behind.skipped.find((row) => row.model === model);
        if (reached) assert.deepEqual(reached, { model, reason: why });
      }
    }
  });
}

test("what the preview cannot see is why it names no model a job starts on: each of these has nothing against it here and is refused or passed over there", async () => {
  // An unknown fallback behind a main with nothing against it is never reached at all.
  assert.deepEqual(await realSelection({ provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, TYPO], fallbackModels: [TYPO] }), { job: (await realSelection({ provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, TYPO], fallbackModels: [TYPO] })).job, ref: HAIKU, skipped: [] });
  // The next candidate holds no key this preview can read.
  const keyless = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, GPT], fallbackModels: [GPT] } });
  assert.deepEqual((await keyless.service.preview(ask(keyless, { model: "claude-typo", models: [TYPO, GPT] }), operator)).plan.warnings, [`On this host a job cannot use ${TYPO} (model-unknown).`]);
  const noKey = await realSelection({ provider: "anthropic", model: "claude-typo", models: [TYPO, GPT], fallbackModels: [GPT] }, { credential: noOpenAiKey });
  assert.equal(noKey.refused, "model-failover-no-candidate");
  assert.deepEqual(noKey.skipped, [{ model: TYPO, reason: "model-unknown" }, { model: GPT, reason: "provider-unconfigured" }]);
  // The next candidate's host is not on an egress allowlist this preview does not read for a model.
  const overlay = { providers: { ollama: { baseUrl: "https://models.example.com/v1", api: "openai-completions", apiKey: "x", models: [{ id: "local", cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, compat: { maxTokensField: "max_tokens" }, maxTokens: 100, contextWindow: 1000 }] } } };
  const hostless = fixture({ overlay, run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, "ollama/local"], fallbackModels: ["ollama/local"] } });
  assert.deepEqual((await hostless.service.preview(ask(hostless, { model: "claude-typo", models: [TYPO, "ollama/local"] }), operator)).plan.warnings, [`On this host a job cannot use ${TYPO} (model-unknown).`]);
  const noHost = await realSelection({ provider: "anthropic", model: "claude-typo", models: [TYPO, "ollama/local"], fallbackModels: ["ollama/local"] }, { overlay, egress: true, allowlist: [] });
  assert.deepEqual(noHost.skipped, [{ model: TYPO, reason: "model-unknown" }, { model: "ollama/local", reason: "model-host-unlisted" }]);
});

test("no model of a trigger with fallbacks that a job can use on what the file and this host decide: the worker's refusal, by each one's reason", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: `${TYPO},anthropic/claude-nope` } });
  assert.equal(await warned(f, { model: "claude-typo", fallbackModels: ["anthropic/claude-nope"] }), `On this host this trigger's jobs would be refused as model-failover-no-candidate, before they spend: a job cannot use ${TYPO} (model-unknown) and anthropic/claude-nope (model-unknown), and has no model left.`);
  assert.equal((await realSelection({ provider: "anthropic", model: "claude-typo", models: [TYPO, "anthropic/claude-nope"], fallbackModels: ["anthropic/claude-nope"] })).refused, "model-failover-no-candidate");
  // A fallback off the list ends the selection before it looks at a model at all, and the sentence for that stands.
  const off = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: HAIKU } });
  const offWords = await warned(off, { fallbackModels: [SONNET] });
  assert.match(offWords, /refused as model-failover-no-candidate, before they spend: every fallback must be on the allowed list/);
  assert.ok(!offWords.includes("has no model left"), offWords);
  assert.equal((await realSelection({ provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU], fallbackModels: [SONNET] })).refused, "model-failover-no-candidate");
});

test("an edit of any model field judges the entry as it will be; an edit of none speaks of no model", async () => {
  // The main is off this host's list already. Adding a fallback says so, since the entry it writes has that main.
  assert.equal(await warned(fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", fallbackModels: [SONNET] }, env: { PI_ALLOWED_MODELS: `${SONNET},${HAIKU}` } }), { fallbackModels: [SONNET, HAIKU] }), `On this host a job cannot use ${OPUS} (model-not-allowed).`);
  await quiet(fixture({ run: { provider: "anthropic", model: "claude-typo", models: [TYPO, SONNET], fallbackModels: [SONNET] } }), { flow: "review" });
  // A cap edit moves no model, though a fallback is on no list.
  await quiet(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", fallbackModels: [HAIKU] } }), { maxCostUsd: "1" });
  // Nor though none of this trigger's qualifies.
  await quiet(fixture({ run: { provider: "anthropic", model: "claude-typo", models: [TYPO, "anthropic/claude-nope"], fallbackModels: ["anthropic/claude-nope"] } }), { maxCostUsd: "1" });
});

test("taking a row's fallbacks off, or moving its main, says what the worker then does, as a row with no fallbacks says it", async () => {
  // A main off the list, which selection passed over, is now the only model: pickup's own question, and its answer.
  const off = fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", fallbackModels: [SONNET] }, env: { PI_ALLOWED_MODELS: SONNET } });
  assert.equal(await warned(off, { fallbackModels: null }), `On this host this trigger's jobs would be refused as model-not-allowed, before they spend: ${OPUS} is not on the models they may call here. Add it to the list, or choose another model.`);
  assert.equal(modelOnList([SONNET], "anthropic", "claude-opus-5-5"), false);
  // An unknown main.
  const unknown = fixture({ run: { provider: "anthropic", model: "claude-typo", models: [TYPO, SONNET], fallbackModels: [SONNET] } });
  assert.equal(await warned(unknown, { fallbackModels: null }), `On this host this trigger's jobs would be refused as model-unknown, before they spend: ${TYPO} is a model this deployment does not know (not-in-catalog). Choose one from the catalog, or declare it in the overlay's models.json.`);
  assert.equal(checkModelsKnown([{ provider: "anthropic", id: "claude-typo", main: true }]).why, "not-in-catalog");
  // Moving the main of a row with no list its fallbacks can be on: selection refuses before it looks at either model.
  const noList = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", fallbackModels: [SONNET] } });
  assert.equal(await warned(noList, { model: "claude-sonnet-5-5" }), `On this host this trigger's jobs would be refused as model-failover-no-candidate, before they spend: every fallback must be on the allowed list (run.models, or PI_ALLOWED_MODELS when the trigger has none), and ${SONNET} is not.`);
  const real = await realSelection({ provider: "anthropic", model: "claude-sonnet-5-5", fallbackModels: [SONNET] });
  assert.deepEqual([real.refused, real.skipped], ["model-failover-no-candidate", []]);
  // A main the cap cannot clear, once no fallback stands in front of a person's edit: a job would start on it, so that refuses.
  const dear = fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", models: [OPUS, HAIKU], fallbackModels: [HAIKU], maxCostUsd: "1" } });
  assert.match((await refusal(dear, { fallbackModels: null })).refusal, /^anthropic\/claude-opus-5-5 needs at least \$2\.654295/);
  // The list as it will be: a model whose own fallbacks it does not name, on a row a person moved the main of.
  const listed = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET, FABLE] } });
  assert.match(await warned(listed, { model: "claude-sonnet-5-5" }), /refused as model-not-allowed, before they spend: anthropic\/claude-fable-5 declares fallback models the allowed list does not name/);
});

test("a bound that cannot be computed is not said of a model a job cannot use, and a model it does not start on gets no amount: two sentences of one model do not disagree", async () => {
  const typoWords = `On this host this trigger's jobs would be refused as model-unknown, before they spend: ${TYPO} is a model this deployment does not know (not-in-catalog). Choose one from the catalog, or declare it in the overlay's models.json.`;
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" } });
  const out = await f.service.preview(ask(f, { model: "claude-typo", maxCostUsd: "1" }), operator);
  assert.deepEqual(out.plan.warnings, [typoWords]);
  assert.ok(!out.summary.join(" ").includes("could not be bounded"), out.summary.join(" | "));
  // On a trigger with fallbacks, by selection's reason.
  const failover = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET], fallbackModels: [SONNET] } });
  const failoverOut = await failover.service.preview(ask(failover, { model: "claude-typo", models: [TYPO, SONNET], maxCostUsd: "5" }), operator);
  assert.deepEqual(failoverOut.plan.warnings, [`On this host a job cannot use ${TYPO} (model-unknown).`]);
  assert.ok(!failoverOut.summary.join(" ").includes("could not be bounded"), failoverOut.summary.join(" | "));
  // A fallback a job cannot use, under a cap it could not clear either: no amount beside that, and no refusal.
  const fallbackOut = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] } });
  const said = await fallbackOut.service.preview(ask(fallbackOut, { models: [HAIKU, FABLE], fallbackModels: [FABLE], maxCostUsd: "0.5" }), operator);
  assert.deepEqual(said.plan.warnings, [`On this host a job cannot use ${FABLE} (model-not-allowed).`]);
  // Nor between its floor and a short task's amount, where a model with nothing said of it hears "clears this".
  const band = String(firstCallFloorMicros(builtinModel("anthropic", "claude-fable-5")) / 1_000_000);
  const bandHost = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] } });
  const bandOut = await bandHost.service.preview(ask(bandHost, { models: [HAIKU, FABLE], fallbackModels: [FABLE], maxCostUsd: band }), operator);
  assert.deepEqual(bandOut.plan.warnings, [`On this host a job cannot use ${FABLE} (model-not-allowed).`]);
  assert.ok(!bandOut.summary.join(" ").includes("clears this"), bandOut.summary.join(" | "));
  // Said as a model whose own fallbacks the list leaves out: no amount either.
  const declared = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] } });
  assert.deepEqual((await declared.service.preview(ask(declared, { models: [HAIKU, FABLE], maxCostUsd: "0.5" }), operator)).plan.warnings, [`On this host this trigger's jobs would be refused as model-not-allowed, before they spend: ${FABLE} declares fallback models the allowed list does not name. Add them to the list, or remove it.`]);
  // A model with nothing said of it is still judged, in the same edit.
  const other = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] } });
  assert.deepEqual((await other.service.preview(ask(other, { models: [HAIKU, OPUS, TYPO], fallbackModels: [TYPO], maxCostUsd: "1" }), operator)).plan.warnings, [`On this host a job cannot use ${TYPO} (model-unknown).`, `${OPUS} needs at least $2.654295 for a short task's first call, so a job cannot use it under this cap.`]);
});

test("a known main off this host's list, under a cap below its first call, refuses: another host's list may hold it, and a job there pays for a container and stops at that call", async () => {
  const run = { provider: "anthropic", model: "claude-haiku-4-5" };
  const change = { model: "claude-opus-5-5", maxCostUsd: "1" };
  const opusRefused = /^anthropic\/claude-opus-5-5 needs at least \$2\.654295 for a short task's first call, above this trigger's \$1\.00 job cap/;
  // This host's list leaves it off, and the host whose list holds it answers the same.
  assert.match((await refusal(fixture({ run, env: { PI_ALLOWED_MODELS: HAIKU } }), change)).refusal, opusRefused);
  assert.match((await refusal(fixture({ run, env: { PI_ALLOWED_MODELS: `${HAIKU},${OPUS}` } }), change)).refusal, opusRefused);
  // What a job on that host meets: its list lets the model through, and the real guard admits no call at this cap, the smallest included.
  assert.equal(modelOnList([HAIKU, OPUS], "anthropic", "claude-opus-5-5"), true);
  const opus = builtinModel("anthropic", "claude-opus-5-5");
  assert.ok(firstCallFloorMicros(opus) > 1_000_000);
  assert.equal(admits(1_000_000, opus, FIRST_CALL_SHORT_TASK_BYTES), false);
  assert.equal(admits(1_000_000, opus, DEFAULT_CONTEXT_BYTES), false);
  // Taking a row's fallbacks off leaves it the model a job starts on.
  assert.match((await refusal(fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", fallbackModels: [SONNET], maxCostUsd: "1" }, env: { PI_ALLOWED_MODELS: SONNET } }), { fallbackModels: null })).refusal, opusRefused);
  // With every candidate held against, the main is what another host's job starts on, and this host's `model-failover-no-candidate` does not stand in for it.
  assert.match((await refusal(fixture({ run: { ...run, fallbackModels: ["radius/deepseek-v4.1-flash"] }, env: { PI_ALLOWED_MODELS: "radius/deepseek-v4.1-flash" } }), change)).refusal, opusRefused);
  // No cap can bound it either, and the catalog or the overlay says so whatever the list says.
  assert.match((await refusal(fixture({ run, env: { PI_ALLOWED_MODELS: HAIKU } }), { provider: "radius", model: "deepseek-v4.1-flash", maxCostUsd: "5" })).refusal, /^radius\/deepseek-v4\.1-flash: Radius \(pi-messages\) has no verified local cost bound/);
  const overlay = { providers: { ollama: { baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions", apiKey: "x", models: [{ id: "local", cost: { input: 100000, output: 100000, cacheRead: 0, cacheWrite: 0 }, maxTokens: 100, contextWindow: 1000 }] } } };
  assert.match((await refusal(fixture({ overlay, run, env: { PI_ALLOWED_MODELS: HAIKU } }), { provider: "ollama", model: "local", maxCostUsd: "5" })).refusal, /^ollama\/local's output cap travels as max_completion_tokens/);
  // Between the floor and a short task's amount it previews, as a host whose list holds it does, and says both.
  const thin = fixture({ run, env: { PI_ALLOWED_MODELS: HAIKU } });
  const thinOut = await thin.service.preview(ask(thin, { model: "claude-opus-5-5", maxCostUsd: "2.62144" }), operator);
  assert.deepEqual(thinOut.plan.warnings, [`On this host this trigger's jobs would be refused as model-not-allowed, before they spend: ${OPUS} is not on the models they may call here. Add it to the list, or choose another model.`]);
  assert.ok(thinOut.summary.some((line) => line.startsWith(`${OPUS} clears this $2.62144 job cap only for the smallest first call`)), thinOut.summary.join(" | "));
  // A cap it clears, off the list: only the list speaks.
  const clears = fixture({ run, env: { PI_ALLOWED_MODELS: HAIKU } });
  assert.equal(await warned(clears, { model: "claude-opus-5-5", maxCostUsd: "3" }), `On this host this trigger's jobs would be refused as model-not-allowed, before they spend: ${OPUS} is not on the models they may call here. Add it to the list, or choose another model.`);
});

test("one rule for a main, fallbacks or not: a row at one cap refuses on the host without the model on its list as on the host with it", async () => {
  const run = { provider: "anthropic", model: "claude-opus-5-5", fallbackModels: [HAIKU] };
  const change = { maxCostUsd: "0.5" };
  const opusRefused = /^anthropic\/claude-opus-5-5 needs at least \$2\.654295 for a short task's first call, above this trigger's \$0\.50 job cap/;
  assert.match((await refusal(fixture({ run, env: { PI_ALLOWED_MODELS: HAIKU } }), change)).refusal, opusRefused);
  assert.match((await refusal(fixture({ run, env: { PI_ALLOWED_MODELS: `${HAIKU},${OPUS}` } }), change)).refusal, opusRefused);
  // Why: on the host whose list holds it, the worker's selection starts on opus and its guard refuses that first call.
  const real = await realSelection({ ...run, models: [HAIKU, OPUS] });
  assert.deepEqual([real.ref, real.job.modelWhy], [OPUS, "primary"]);
  assert.equal(admits(500_000, builtinModel("anthropic", "claude-opus-5-5"), FIRST_CALL_SHORT_TASK_BYTES), false);
  // A model edit says the same as a cap edit does.
  assert.match((await refusal(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", fallbackModels: [HAIKU], maxCostUsd: "0.5" }, env: { PI_ALLOWED_MODELS: HAIKU } }), { model: "claude-opus-5-5" })).refusal, opusRefused);
  // A main this cap clears, with a fallback it does not: that fallback warns, and the row stands.
  assert.equal(await warned(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, OPUS], fallbackModels: [OPUS] } }), change), `${OPUS} needs at least $2.654295 for a short task's first call, so a job cannot use it under this cap.`);
  // A main this cap clears, passed over on this host: the fallback a job starts on here cannot clear it, so that refuses.
  assert.match((await refusal(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", fallbackModels: [OPUS] }, env: { PI_ALLOWED_MODELS: OPUS } }), { maxCostUsd: "1" })).refusal, /^anthropic\/claude-opus-5-5 needs at least \$2\.654295/);
  assert.equal((await realSelection({ provider: "anthropic", model: "claude-haiku-4-5", models: [OPUS], fallbackModels: [OPUS] })).ref, OPUS);
});

test("a main no cap can bound stays a warning with fallbacks, since selection answers model-unpriced and no container starts on it, and refuses without", async () => {
  const overlay = { providers: { ollama: { baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions", apiKey: "x", models: [{ id: "local", cost: { input: 100000, output: 100000, cacheRead: 0, cacheWrite: 0 }, maxTokens: 100, contextWindow: 1000 }] } } };
  for (const [ref, provider, model, opening] of [["radius/deepseek-v4.1-flash", "radius", "deepseek-v4.1-flash", /^radius\/deepseek-v4\.1-flash: Radius \(pi-messages\) has no verified local cost bound.*, so a job cannot use it under this cap\.$/], ["ollama/local", "ollama", "local", /^ollama\/local's output cap travels as max_completion_tokens to a server that may ignore it, so a job cannot use it under this cap\.$/]]) {
    const held = { provider, model, models: [ref, HAIKU], fallbackModels: [HAIKU] };
    // A cap edit speaks of the cap, in the sentence about the model.
    assert.match(await warned(fixture({ overlay, run: held }), { maxCostUsd: "5" }), opening);
    // An edit of a model field has said it already, and says it once.
    const moved = fixture({ overlay, run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, ref], fallbackModels: [HAIKU] } });
    const out = await moved.service.preview(ask(moved, { provider, model, models: [ref, HAIKU], maxCostUsd: "5" }), operator);
    assert.deepEqual(out.plan.warnings, [`On this host a job cannot use ${ref} (model-unpriced).`]);
    const real = await realSelection(held, { overlay });
    assert.deepEqual([real.ref, real.skipped], [HAIKU, [{ model: ref, reason: "model-unpriced" }]]);
    // With every candidate held against, still no container starts on it, and that is the worker's refusal, not this cap's.
    const none = fixture({ overlay, run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, TYPO], fallbackModels: [TYPO] } });
    const noneOut = await none.service.preview(ask(none, { provider, model, models: [ref, TYPO], maxCostUsd: "5" }), operator);
    assert.deepEqual(noneOut.plan.warnings, [`On this host this trigger's jobs would be refused as model-failover-no-candidate, before they spend: a job cannot use ${ref} (model-unpriced) and ${TYPO} (model-unknown), and has no model left.`]);
    // Without fallbacks a job starts on it, and that refuses.
    assert.ok((await refusal(fixture({ overlay, run: { provider, model } }), { maxCostUsd: "5" })).refusal.startsWith(ref));
  }
});

test("of pickup's refusals a job with no fallbacks is told only the first, in pickup's order", async () => {
  const typoWords = `On this host this trigger's jobs would be refused as model-unknown, before they spend: ${TYPO} is a model this deployment does not know (not-in-catalog). Choose one from the catalog, or declare it in the overlay's models.json.`;
  const offWords = `On this host this trigger's jobs would be refused as model-not-allowed, before they spend: ${SONNET} is not on the models they may call here. Add it to the list, or choose another model.`;
  // A typo main off the list.
  assert.equal(await warned(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: HAIKU } }), { model: "claude-typo" }), typoWords);
  assert.equal(checkModelsKnown([{ provider: "anthropic", id: "claude-typo", main: true }]).why, "not-in-catalog", "what pickup asks first");
  assert.equal(modelOnList([HAIKU], "anthropic", "claude-typo"), false, "and what it would have asked next");
  // A known main off the list, with nothing unknown: that one.
  assert.equal(await warned(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: HAIKU } }), { model: "claude-sonnet-5-5" }), offWords);
  // A main off the list, on a list holding a model whose own fallbacks it leaves out: the main is asked first.
  assert.equal(await warned(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: `${HAIKU},${FABLE}` } }), { model: "claude-sonnet-5-5" }), offWords);
});

test("under the cap, a job cannot use the model: true of each shape the worker treats differently, on its own selection and its own guard", async () => {
  const stillTrue = (words) => assert.ok(!/stops the job|paid container|moved to it|still starts/.test(words), words);
  // Selection asks nothing of the cap, so a cooldown can move a job to a model the guard then refuses every call to.
  const moved = await realSelection({ provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, OPUS], fallbackModels: [OPUS], maxCostMicros: 1_000_000 }, { cooldowns: await coolingDown(HAIKU) });
  assert.deepEqual([moved.ref, moved.job.models, moved.job.modelWhy], [OPUS, [OPUS], "fallback-cooldown"]);
  assert.equal(admits(1_000_000, builtinModel("anthropic", "claude-opus-5-5"), FIRST_CALL_SHORT_TASK_BYTES), false, "its first call never leaves the container");
  const movable = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, OPUS] } });
  const movableWords = await warned(movable, { fallbackModels: [OPUS], maxCostUsd: "1" });
  assert.equal(movableWords, `${OPUS} needs at least $2.654295 for a short task's first call, so a job cannot use it under this cap.`);
  // A fallback selection answers `model-not-allowed`, on the job's list of one: no job is moved to it, and no call is made.
  const single = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, FABLE], fallbackModels: [FABLE] } });
  const singleWords = await warned(single, { maxCostUsd: "0.5" });
  assert.match(singleWords, /^anthropic\/claude-fable-5 needs at least \$[\d.]+ for a short task's first call, so a job cannot use it under this cap\.$/);
  stillTrue(singleWords);
  assert.deepEqual((await realSelection({ provider: "anthropic", model: "claude-typo", models: [TYPO, FABLE], fallbackModels: [FABLE] })).skipped.at(-1), { model: FABLE, reason: "model-not-allowed" });
  // A listed model on a job with fallbacks: selection tries the main and the fallbacks alone, and the job it hands over lists one model.
  const listedOnly = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET, OPUS], fallbackModels: [SONNET] } });
  const listedWords = await warned(listedOnly, { maxCostUsd: "2" });
  assert.equal(listedWords, `${OPUS} needs at least $2.654295 for a short task's first call, so a job cannot use it under this cap.`);
  assert.deepEqual((await realSelection({ provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET, OPUS], fallbackModels: [SONNET] })).job.models, [HAIKU]);
  // A fallback no cap can bound, Radius or a local server: selection answers `model-unpriced`, so no job is moved to it either.
  const radius = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, "radius/deepseek-v4.1-flash"], fallbackModels: ["radius/deepseek-v4.1-flash"] } });
  const radiusWords = await warned(radius, { maxCostUsd: "1" });
  assert.match(radiusWords, /^radius\/deepseek-v4\.1-flash: Radius \(pi-messages\) has no verified local cost bound.*, so a job cannot use it under this cap\.$/);
  stillTrue(radiusWords);
  assert.deepEqual((await realSelection({ provider: "anthropic", model: "claude-typo", models: [TYPO, "radius/deepseek-v4.1-flash"], fallbackModels: ["radius/deepseek-v4.1-flash"] })).skipped.at(-1), { model: "radius/deepseek-v4.1-flash", reason: "model-unpriced" });
  const overlay = { providers: { ollama: { baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions", apiKey: "x", models: [{ id: "local", cost: { input: 100000, output: 100000, cacheRead: 0, cacheWrite: 0 }, maxTokens: 100, contextWindow: 1000 }] } } };
  const unboundable = fixture({ overlay, run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, "ollama/local"], fallbackModels: ["ollama/local"] } });
  const unboundableWords = await warned(unboundable, { maxCostUsd: "1" });
  assert.equal(unboundableWords, "ollama/local's output cap travels as max_completion_tokens to a server that may ignore it, so a job cannot use it under this cap.");
  assert.deepEqual((await realSelection({ provider: "anthropic", model: "claude-typo", models: [TYPO, "ollama/local"], fallbackModels: ["ollama/local"] }, { overlay })).skipped.at(-1), { model: "ollama/local", reason: "model-unpriced" });
});

test("a read that failed says which file it was, and no more than is true of it", async () => {
  const failing = (tail, code) => ({ ...nodeFs, readFileSync: (path, ...rest) => {
    if (String(path).endsWith(tail)) throw Object.assign(new Error(code), { code });
    return nodeFs.readFileSync(path, ...rest);
  } });
  const settingsWords = "The deployment's settings file could not be read, or is invalid; correct that before changing a trigger's model or cap.";
  // A failed read and a file that does not hold are one answer from `readOverlay`, so one sentence holds of both.
  assert.equal((await refusal(fixture({ deps: { fs: failing("settings.json", "EIO") } }), { maxCostUsd: "1" })).refusal, settingsWords);
  const invalid = fixture();
  nodeFs.writeFileSync(invalid.paths.settingsFile, "{ not json");
  assert.equal((await refusal(invalid, { maxCostUsd: "1" })).refusal, settingsWords);
  // The allowlist is no overlay file, and a read of it that may pass names it.
  const allowlistHost = fixture({ env: { PI_EGRESS: "1" }, deps: { fs: failing("egress-allowlist.conf", "EIO") } });
  const allowlist = await warned(allowlistHost, { mcp: ["docs"] });
  assert.ok(allowlist.includes("This host's egress allowlist could not be read just now, so the worker's pickup check could not judge docs; a pickup asks again."), allowlist);
  assert.ok(!allowlist.includes("An overlay file"), allowlist);
  // An overlay file that fails the same way keeps its own words.
  const overlayHost = fixture({ deps: { fs: failing("mcp.json", "EIO") } });
  assert.ok((await warned(overlayHost, { mcp: ["docs"] })).includes("An overlay file the worker's pickup check reads could not be read just now, so it could not judge docs; a pickup asks again."));
  // And which read failed is one check's: an allowlist that failed for one server does not take the blame for the overlay failing for the next.
  let mcpReads = 0;
  const thenOverlay = { ...nodeFs, readFileSync: (path, ...rest) => {
    if (String(path).endsWith("egress-allowlist.conf")) throw Object.assign(new Error("EIO"), { code: "EIO" });
    if (String(path).endsWith("mcp.json") && (mcpReads += 1) > 1) throw Object.assign(new Error("EIO"), { code: "EIO" });
    return nodeFs.readFileSync(path, ...rest);
  } };
  const both = await warned(fixture({ env: { PI_EGRESS: "1" }, deps: { fs: thenOverlay } }), { mcp: ["docs", "x"] });
  assert.ok(both.includes("This host's egress allowlist could not be read just now, so the worker's pickup check could not judge docs; a pickup asks again."), both);
  assert.ok(both.includes("An overlay file the worker's pickup check reads could not be read just now, so it could not judge x; a pickup asks again."), both);
  // A cap edit with models.json at a mode this host cannot read: the file, in the model edit's sentence, and no bound left to a runner.
  const run = { provider: "anthropic", model: "claude-haiku-4-5" };
  const denied = fixture({ run, overlay: { providers: {} }, deps: { fs: failing("models.json", "EACCES") } });
  const capOut = await denied.service.preview(ask(denied, { maxCostUsd: "1" }), operator);
  const modelOut = await denied.service.preview(ask(denied, { model: "claude-haiku-4-5", provider: "anthropic", models: [HAIKU] }), operator);
  const deniedWords = `The overlay's models.json could not be read or used for ${HAIKU} (overlay-unreadable), so this host cannot run it. Fix that file, since another model may be refused the same way.`;
  assert.deepEqual(capOut.plan.warnings, [deniedWords]);
  assert.ok(modelOut.plan.warnings.includes(deniedWords), modelOut.plan.warnings.join(" | "));
  assert.ok(!capOut.summary.join(" ").includes("could not be bounded"), capOut.summary.join(" | "));
  const moment = fixture({ run, overlay: { providers: {} }, deps: { fs: failing("models.json", "EIO") } });
  assert.deepEqual((await moment.service.preview(ask(moment, { maxCostUsd: "1" }), operator)).plan.warnings, [`The overlay's models.json could not be read just now, so whether this deployment knows ${HAIKU} could not be judged here; a pickup asks again.`]);
});

test("a models.json this host cannot read is said as that, and another model is no way out", async () => {
  const unreadable = { ...nodeFs, readFileSync: (path, ...rest) => {
    if (String(path).endsWith("models.json")) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    return nodeFs.readFileSync(path, ...rest);
  } };
  const overlay = { providers: {} };
  const sentence = (name, why) => `The overlay's models.json could not be read or used for ${name} (${why}), so this host cannot run it. Fix that file, since another model may be refused the same way.`;
  for (const model of ["claude-typo", "claude-sonnet-5-5"]) {
    const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, overlay, deps: { fs: unreadable } });
    assert.equal(await warned(f, { model }), sentence(`anthropic/${model}`, "overlay-unreadable"));
  }
  // The file that does not parse, and the entry pi would drop: the same way out, and neither says to choose from the catalog.
  const broken = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" } });
  nodeFs.writeFileSync(join(broken.paths.globalPiDir, "models.json"), "{ not json");
  const brokenWords = await warned(broken, { model: "claude-sonnet-5-5" });
  assert.ok(brokenWords.includes("could not be read or used for anthropic/claude-sonnet-5-5"), brokenWords);
  assert.ok(!brokenWords.includes("Choose one from the catalog"), brokenWords);
  // The same on a trigger with fallbacks: no selection is claimed without the file.
  const withFallback = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET], fallbackModels: [SONNET] }, overlay, deps: { fs: unreadable } });
  const failover = await withFallback.service.preview(ask(withFallback, { model: "claude-sonnet-5-5" }), operator);
  assert.deepEqual(failover.plan.warnings, [sentence(SONNET, "overlay-unreadable"), sentence(HAIKU, "overlay-unreadable")]);
  // A fallback the entry names on the deployment's list alone is asked of too.
  const envFallback = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", fallbackModels: [SONNET] }, env: { PI_ALLOWED_MODELS: `${HAIKU},${SONNET}` }, overlay, deps: { fs: unreadable } });
  assert.ok((await warned(envFallback, { model: "claude-haiku-4-5", provider: "anthropic", fallbackModels: [SONNET, HAIKU] })).includes(sentence(SONNET, "overlay-unreadable")));
  // A model simply not in the catalog keeps its own way out.
  assert.match(await warned(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" } }), { model: "claude-typo" }), /Choose one from the catalog/);
});

test("a job's main model is a chat model: an image model is one the catalog holds that no job starts on, and on a list it is known", async () => {
  const { getBuiltinImageModels } = await import("@earendil-works/pi-ai/providers/all");
  const image = getBuiltinImageModels("openrouter")[0];
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" } });
  assert.match(await warned(f, { provider: "openrouter", model: image.id }), /refused as model-unknown, before they spend/);
  await quiet(f, { models: [HAIKU, `openrouter/${image.id}`] });
});

test("a role resolves first: the bound and the catalog judge the model it names", async () => {
  const doc = { modelRoles: { default: { editor: OPUS, cheap: HAIKU } }, triggers: [cron, comment({ model: "role:cheap" })] };
  const f = fixture({ doc });
  assert.ok((await f.service.preview(ask(f, { maxCostUsd: "1" }), operator)).plan);
  assert.match((await refusal(f, { model: "role:editor", maxCostUsd: "1" })).refusal, /^anthropic\/claude-opus-5-5 needs at least/);
  assert.match((await refusal(f, { model: "role:nobody" })).refusal, /could not be resolved \(model-role-unknown\): every job would be refused before it spends/);
});

test("a model this host does not know, or that its own list leaves off, is a warning in the reason a job would get, and can still be confirmed", async () => {
  const run = { provider: "anthropic", model: "claude-haiku-4-5" };
  const f = fixture({ run });
  assert.match(await warned(f, { model: "claude-typo" }), /^On this host this trigger's jobs would be refused as model-unknown, before they spend: anthropic\/claude-typo is a model this deployment does not know \(not-in-catalog\)\. Choose one from the catalog, or declare it in the overlay's models\.json\./);
  assert.match(await warned(f, { models: [HAIKU, "anthropic/claude-typo"] }), /claude-typo is a model this deployment does not know/);
  // Another host's overlay may declare it, and that host's pickup is free: the page does not stand in the way.
  const planned = await f.service.preview(ask(f, { model: "claude-typo" }), operator);
  assert.deepEqual(await f.service.apply(planned, operator), { ok: true });
  assert.equal(f.entry().run.model, "claude-typo");

  // A list from this host's PI_ALLOWED_MODELS, where another host's may hold the model.
  const offEnvList = fixture({ run: { provider: "anthropic", model: "claude-sonnet-5-5" }, env: { PI_ALLOWED_MODELS: SONNET } });
  assert.match(await warned(offEnvList, { model: "claude-haiku-4-5" }), /refused as model-not-allowed, before they spend: anthropic\/claude-haiku-4-5 is not on the models they may call here/);
  const noList = fixture({ run });
  assert.match(await warned(noList, { fallbackModels: [SONNET] }), /refused as model-failover-no-candidate, before they spend: every fallback must be on the allowed list .* and anthropic\/claude-sonnet-5-5 is not/);
  assert.match(await warned(fixture({ run, env: { PI_ALLOWED_MODELS: HAIKU } }), { fallbackModels: [SONNET] }), /anthropic\/claude-sonnet-5-5 is not/);
  await quiet(fixture({ run, env: { PI_ALLOWED_MODELS: `${HAIKU},${SONNET}` } }), { fallbackModels: [SONNET] });
  assert.match(await warned(fixture({ run: { provider: "anthropic", model: "claude-fable-5" } }), { models: ["anthropic/claude-fable-5"] }), /refused as model-not-allowed.*claude-fable-5 declares fallback models the allowed list does not name/);
});

test("a list the file itself contradicts is the loader's to refuse, since that holds on every host", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" } });
  assert.match((await refusal(f, { models: [SONNET] })).refusal, /^rejected: trigger row 2 \(index 1\): run\.models does not list this trigger's own run\.provider\/run\.model, so every job it starts would be refused/, "the loader's own words, from the funnel");
  const listed = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] } });
  assert.match((await refusal(listed, { fallbackModels: [SONNET] })).refusal, /^rejected: trigger row 2 \(index 1\): run\.models does not list a run\.fallbackModels entry/);
  await quiet(fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET] } }), { fallbackModels: [SONNET] });
});

test("an edit of no model field asks nothing of a model, and a cap edit says nothing of the catalog", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-typo" } });
  assert.deepEqual((await f.service.preview(ask(f, { flow: "review" }), operator)).plan.warnings, []);
  const capped = await f.service.preview(ask(f, { maxCostUsd: "1" }), operator);
  assert.ok(!capped.summary.join(" ").includes("model-unknown"), capped.summary.join(" | "));
  // Nor of a list: a main off this host's list on a cap edit is the model edit's to say.
  await quiet(fixture({ run: { provider: "anthropic", model: "claude-sonnet-5-5" }, env: { PI_ALLOWED_MODELS: HAIKU } }), { maxCostUsd: "5" });
  // An opus that a $1 cap cannot pay for is this edit's business when the edit touches the cap or any model field: that entry is what a job runs on.
  const opus = fixture({ run: { provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "1", models: [OPUS, HAIKU, SONNET] } });
  await quiet(opus, { flow: "review" });
  // The form sends the model it drew: a model field that says the same is no change, and this edit moved only the flow.
  await quiet(opus, { flow: "review", provider: "anthropic", model: "claude-opus-5-5" });
  assert.match((await refusal(opus, { models: [OPUS, HAIKU] })).refusal, /needs at least \$2\.654295 for a short task's first call/);
  assert.match((await refusal(opus, { maxCostUsd: "0.99" })).refusal, /needs at least \$2\.654295 for a short task's first call/);
  // A cap this edit did not touch stays out of it, though the deployment's is lower: a person changing the model is not told to fix it.
  const above = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", maxCostUsd: "9" }, env: { PI_MAX_COST_USD: "5" } });
  await quiet(above, { model: "claude-sonnet-5-5" });
  assert.match((await refusal(above, { maxCostUsd: "8" })).refusal, /can only lower the deployment's/);
});

test("a role only one project declares warns of those jobs by their project, and a role no job resolves refuses", async () => {
  const doc = { modelRoles: { web: { oai: "openai/gpt-4o" } }, triggers: [cron, comment({ model: "role:oai" })] };
  const nobody = fixture({ doc });
  assert.match((await refusal(nobody, { flow: "review", maxCostUsd: "1" })).refusal, /This trigger's model could not be resolved \(model-role-unknown\): every job would be refused before it spends/);
  const some = fixture({ doc });
  some.paths.projectsFile = join(some.dir, "projects.json");
  nodeFs.writeFileSync(some.paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }, { id: "api", members: ["github:acme/api"] }] }));
  const words = await warned(some, { flow: "review", maxCostUsd: "5" });
  assert.ok(words.includes("In project api this trigger's model could not be resolved (model-role-unknown), so those jobs would be refused before they spend."), words);
  assert.ok(words.includes("In no project this trigger's model could not be resolved (model-role-unknown)"), words);
});

test("a model no cap can bound refuses under any cap, and a cap-free job is not asked", async () => {
  const overlay = { providers: { ollama: { baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions", apiKey: "x", models: [{ id: "local", cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, maxTokens: 100, contextWindow: 1000 }] } } };
  const unbound = fixture({ overlay, run: { resume: true }, settings: { maxCostUsd: "5" } });
  assert.match((await refusal(unbound, { provider: "ollama", model: "local" })).refusal, /^ollama\/local's output cap travels as max_completion_tokens to a server that may ignore it, so the runner counts every call to it unboundable/);
  const free = fixture({ overlay, run: { resume: true } });
  assert.ok((await free.service.preview(ask(free, { provider: "ollama", model: "local" }), operator)).plan);
  const radius = fixture({ run: { resume: true }, settings: { maxCostUsd: "5" } });
  const said = await refusal(radius, { provider: "radius", model: "deepseek-v4.1-flash" });
  assert.match(said.refusal, /^radius\/deepseek-v4\.1-flash: Radius \(pi-messages\) has no verified local cost bound/);
});

test("a first call this page cannot bound fails open and says which, on a line of the preview", async () => {
  const overlay = { providers: { ollama: { baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions", apiKey: "x", models: [{ id: "free", compat: { maxTokensField: "max_tokens" }, maxTokens: 100, contextWindow: 1000 }] } } };
  // A model pi composes from the overlay with no table this reads as a price: judged by nothing, and the sentence says so.
  const f = fixture({ overlay, run: { resume: true }, settings: { maxCostUsd: "5" } });
  const out = await f.service.preview(ask(f, { provider: "ollama", model: "free" }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.ok(out.summary.includes("The first call on ollama/free could not be bounded here."), out.summary.join("\n"));
  // A cap edit on a row holding a typo says the same, and no runner judges a model pickup refuses.
  const typo = fixture({ run: { provider: "anthropic", model: "claude-typo" } });
  const typoOut = await typo.service.preview(ask(typo, { maxCostUsd: "1" }), operator);
  assert.ok(typoOut.summary.includes("The first call on anthropic/claude-typo could not be bounded here."), typoOut.summary.join("\n"));
  assert.ok(!typoOut.summary.join(" ").includes("runner judges"), typoOut.summary.join("\n"));
});

test("settings or a list it cannot read refuse a model or cap edit, and leave every other edit alone", async () => {
  const bad = fixture({ env: { PI_ALLOWED_MODELS: "not a list!" } });
  assert.match((await refusal(bad, { maxCostUsd: "1" })).refusal, /PI_ALLOWED_MODELS is invalid/);
  assert.ok((await bad.service.preview(ask(bad, { packages: false }), operator)).plan);

  const badCap = fixture({ env: { PI_MAX_COST_USD: "lots" } });
  assert.match((await refusal(badCap, { maxCostUsd: "1" })).refusal, /The deployment's job cap could not be read/);

  const invalid = fixture();
  nodeFs.writeFileSync(invalid.paths.settingsFile, "{ not json");
  assert.match((await refusal(invalid, { maxCostUsd: "1" })).refusal, /settings file could not be read, or is invalid/);
  assert.ok((await invalid.service.preview(ask(invalid, { flow: "review" }), operator)).plan);

  const unknownProjects = fixture();
  unknownProjects.paths.projectsFile = join(unknownProjects.dir, "projects.json");
  nodeFs.writeFileSync(unknownProjects.paths.projectsFile, "{ not json");
  assert.match((await refusal(unknownProjects, { maxCostUsd: "1" })).refusal, /project or role policy could not be read/);

  // A read that may pass on a second try, and a catalog that answers nothing, are no reason to stop a person: a pickup asks again.
  const down = fixture({ deps: { checkModelsKnown: () => ({ unavailable: "EIO" }) } });
  assert.match(await warned(down, { model: "claude-sonnet-5-5" }), /^The overlay's models\.json could not be read just now, so whether this deployment knows anthropic\/claude-sonnet-5-5 could not be judged here; a pickup asks again\.$/);
  const silent = fixture({ deps: { checkModelsKnown: () => ({}) } });
  assert.match(await warned(silent, { model: "claude-sonnet-5-5" }), /^The model catalog could not judge anthropic\/claude-sonnet-5-5 here; a pickup asks again\.$/);
});

// ---- the worker's own pickup check --------------------------------------------------------------------------------------

const HELD = { secrets: { LINEAR_API_KEY: "op://vault/linear" } };
/** The real check, as the worker's wiring builds it, for a job with this `run`: what the next job of the trigger would meet. */
const pickup = (f, job, { egress = false, forwardEnv = [], hostEnv = {} } = {}) => makeMcpCheck({ globalPiDir: f.paths.globalPiDir, forwardEnv, hostEnv, egress })({ kind: "github", provider: "anthropic", ...job });

const TAIL = "This reads this host's .env and overlay; what the worker's own service environment sets cannot be seen from here.";

test("a server whose key this host does not hold warns, in the worker's own reason, says what to do, and can still be confirmed", async () => {
  const f = fixture({ env: { PI_FORWARD_ENV: "" } });
  assert.equal(pickup(f, { mcp: ["linear"] }).refused, "mcp-secret-unmapped", "what the real check says of the next job");
  const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
  assert.deepEqual(out.plan.warnings, [
    "On this host this trigger's jobs would be refused as mcp-secret-unmapped, before they spend. linear: it references LINEAR_API_KEY, which the trigger does not pass (run.secrets, or a PI_FORWARD_ENV name the worker holds a value for). Pass the credential the server needs in the trigger's `run.secrets`. `run.secrets` is set in the triggers file, not on this page.",
    TAIL,
  ]);
  assert.equal(out.plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to linear.", "true beside a warning: this one stops at pickup, and so does not reach one");
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.deepEqual(f.entry().run.mcp, ["linear"]);
});

test("a server this host does not offer warns, and the host that has it is named beside it", async () => {
  const f = fixture({ mcpJson: { mcpServers: {} }, deps: { readHostLoads: async () => ({ hosts: [{ name: "mini2", state: "current", mcp: [{ name: "docs", enabled: true, where: "docs.example.com", keys: [] }], unread: [], more: {} }] }) } });
  const out = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
  assert.match(out.plan.warnings[0], /^On this host this trigger's jobs would be refused as mcp-server-unknown, before they spend\. docs: the overlay does not offer it\./);
  assert.ok(out.summary.some((line) => line.endsWith("mini2 has it.")), out.summary.join(" | "));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
});

test("what passes the real check is quiet: a key the trigger passes, or one forwarded with a value on this host", async () => {
  await quiet(fixture({ run: HELD, env: { PI_FORWARD_ENV: "" } }), { mcp: ["linear"] });
  await quiet(fixture({ env: { PI_FORWARD_ENV: "LINEAR_API_KEY", LINEAR_API_KEY: "a value" } }), { mcp: ["linear"] });
  // Named in PI_FORWARD_ENV with no value here: the worker's rule, since `buildContainerEnv` forwards only what it holds.
  assert.match(await warned(fixture({ env: { PI_FORWARD_ENV: "LINEAR_API_KEY", LINEAR_API_KEY: "" } }), { mcp: ["linear"] }), /refused as mcp-secret-unmapped/);
});

test("the file alone cuts a server off: refused, on every host, whichever of the two the edit sent", async () => {
  const excluded = ["mcp__linear__*", "read_mcp_resource"];
  const f = fixture({ run: { ...HELD, mcp: ["linear"] } });
  assert.equal(pickup(f, { ...HELD, mcp: ["linear"], excludeTools: excluded }).refused, "mcp-excluded");
  const out = await refusal(f, { excludeTools: excluded });
  assert.equal(out.refusal, "On every host this trigger's jobs would be refused as mcp-excluded, before they spend. linear: run.excludeTools removes every tool that reaches it (its own, the discovery tools that reach them, and read_mcp_resource). Remove the server from `run.mcp`, or keep a tool that reaches it out of `run.excludeTools`.");
  // The server added to a trigger whose exclusions already leave it no way in, sent with the list it needs.
  assert.match((await refusal(fixture({ run: HELD }), { mcp: ["linear"], excludeTools: excluded })).refusal, /^On every host .* mcp-excluded/);
  // A server the overlay does not even hold: it is the file that leaves it no way in.
  assert.match((await refusal(fixture({ run: HELD, mcpJson: { mcpServers: {} } }), { mcp: ["linear"], excludeTools: excluded })).refusal, /^On every host/);
});

test("a cut only this host's routing makes warns, and one that was there before the edit says nothing", async () => {
  // The own tools left, but no discovery tool to find them with: a host that exposes the server directly still reaches it.
  const excluded = ["codemode", "tool_search", "read_mcp_resource"];
  const f = fixture({ run: { ...HELD, mcp: ["linear"] } });
  assert.equal(pickup(f, { ...HELD, mcp: ["linear"], excludeTools: excluded }).refused, "mcp-excluded");
  const words = await warned(f, { excludeTools: excluded });
  assert.match(words, /^On this host this trigger's jobs would be refused as mcp-excluded, before they spend\. linear: run\.excludeTools removes every tool that reaches it .* Another host's overlay may route it another way\./);
  const planned = await f.service.preview(ask(f, { excludeTools: excluded }), operator);
  assert.deepEqual(await f.service.apply(planned, operator), { ok: true });
  // Already cut before this edit: an edit that adds one more exclusion speaks only of what it moved, which is nothing here.
  await quiet(fixture({ run: { ...HELD, mcp: ["linear"], excludeTools: excluded } }), { excludeTools: [...excluded, "write"] });
  // One way left in is a way in, as the check says.
  await quiet(fixture({ run: { ...HELD, mcp: ["linear"] } }), { excludeTools: ["mcp__linear__*"] });
  // A server added with the list that cuts it: said once, by the route, and not again by the server's own check.
  const added = await warned(fixture({ run: HELD }), { mcp: ["linear"], excludeTools: excluded });
  assert.equal(added.split("refused as mcp-excluded").length - 1, 1, added);
});

test("each of the check's other answers is said, by the reason it would refuse with, only of a server the edit adds", async () => {
  const f = fixture({ env: {} });
  assert.match(await warned(f, { mcp: ["nobody"] }), /^On this host this trigger's jobs would be refused as mcp-server-unknown, before they spend\. nobody: the overlay does not offer it\. Declare the server in the overlay `mcp\.json`, or fix the name in `run\.mcp`\./);
  const off = fixture({ mcpJson: { mcpServers: { docs: { url: "https://docs.example.com/mcp", description: "Docs", enabled: false } } } });
  assert.match(await warned(off, { mcp: ["docs"] }), /refused as mcp-server-unknown.*docs: the overlay turns it off/);
  const none = fixture({ mcpJson: null });
  assert.match(await warned(none, { mcp: ["docs"] }), /refused as mcp-config-invalid.*The list: the overlay holds no mcp\.json/);
  const broken = fixture({ mcpJson: "{ not json" });
  assert.match(await warned(broken, { mcp: ["docs"] }), /refused as mcp-config-invalid.*cannot be read whole/);
  await quiet(none, { mcp: ["forge"] });
  const reserved = fixture({ mcpJson: { mcpServers: { k: { url: "https://k.example.com/mcp", description: "K", headers: { Authorization: "Bearer ${ANTHROPIC_API_KEY}" } } } }, run: { secrets: { ANTHROPIC_API_KEY: "op://v/r" } } });
  assert.match(await warned(reserved, { mcp: ["k"] }), /refused as mcp-secret-reserved.*k: it references ANTHROPIC_API_KEY, which this deployment uses for the job's own credentials or settings\. Give the server a variable of its own, not one the job keeps\./);
  // Issue #1619: a pool's job runs on a model it drew, so what counts is each of their providers' names and never the deployment's.
  const drawn = (candidates) => fixture({ settings: { provider: "anthropic", model: "claude-opus-4-5" }, mcpJson: { mcpServers: { a: { url: "https://k.example.com/mcp", description: "A", headers: { Authorization: "Bearer ${ANTHROPIC_API_KEY}" } }, o: { url: "https://k.example.com/mcp", description: "O", headers: { Authorization: "Bearer ${OPENAI_API_KEY}" } } } }, run: { provider: undefined, model: undefined, models: candidates, modelSelection: { strategy: "random", candidates }, maxCostUsd: "1", secrets: { ANTHROPIC_API_KEY: "op://v/r", OPENAI_API_KEY: "op://v/o" } }, deps: { readHosts: async () => ({ hosts: [] }) } });
  const said1619 = async (candidates, name) => { const f = drawn(candidates); const out = await f.service.preview(ask(f, { mcp: [name] }), operator); assert.ok(out.plan, JSON.stringify(out)); return /mcp-secret-reserved/.test(out.plan.warnings.join(" ")); };
  assert.deepEqual([await said1619(["openai/gpt-5-mini", "mistral/mistral-small-latest"], "a"), await said1619(["mistral/mistral-small-latest", "openai/gpt-5-mini"], "o"), await said1619(["anthropic/claude-haiku-4-5", "openai/gpt-5-mini"], "a")], [false, true, true]);
  // Issue #1683: a shared pool's models are asked the same way, where the entry holds its name alone.
  const shared = async (candidates, name) => {
    const servers = { a: "ANTHROPIC_API_KEY", o: "OPENAI_API_KEY" };
    const f = fixture({ settings: { provider: "anthropic", model: "claude-opus-4-5" }, mcpJson: { mcpServers: Object.fromEntries(Object.entries(servers).map(([id, key]) => [id, { url: "https://k.example.com/mcp", description: id, headers: { Authorization: `Bearer \${${key}}` } }])) },
      doc: { version: 27, modelPools: { default: { strong: { candidates } } }, triggers: [cron, comment({ provider: undefined, model: undefined, models: undefined, modelSelection: { strategy: "random", pool: "strong" }, maxCostUsd: "1", secrets: { ANTHROPIC_API_KEY: "op://v/r", OPENAI_API_KEY: "op://v/o" } })] }, deps: { readHosts: async () => ({ hosts: [] }) } });
    const out = await f.service.preview(ask(f, { mcp: [name] }), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.doesNotMatch(out.plan.warnings.join(" "), /could not judge/);
    return /mcp-secret-reserved/.test(out.plan.warnings.join(" "));
  };
  assert.deepEqual([await shared(["openai/gpt-5-mini", "mistral/mistral-small-latest"], "a"), await shared(["mistral/mistral-small-latest", "openai/gpt-5-mini"], "o")], [false, true]);
  // A server already on the trigger that this host refuses neither speaks nor hides the one being added.
  const both = fixture({ run: { mcp: ["linear"] }, env: { PI_FORWARD_ENV: "" } });
  const said = await quiet(both, { mcp: ["linear", "docs"] });
  assert.ok(!said.summary.join(" ").includes("mcp-secret-unmapped"), said.summary.join(" | "));
});

test("servers whose sign-ins are kept on different hosts are said when an edit brings them together (#1264)", async () => {
  const at = (name, host) => ({ type: "http", url: `https://${name}.example.com/mcp`, description: name, signIn: { host } });
  const mcpJson = { mcpServers: { notion: at("notion", "mini1"), sentry: at("sentry", "mini2"), tracker: at("tracker", "mini1") } };
  const f = fixture({ mcpJson, run: { mcp: ["notion"] } });
  assert.match(await warned(f, { mcp: ["notion", "sentry"] }), /^On this host this trigger's jobs would be refused as mcp-sign-in-split, before they spend\. The list: their sign-ins are kept on mini1 and mini2, /);
  await quiet(f, { mcp: ["notion", "tracker"] });
});

test("the egress rules are this host's: its PI_EGRESS, its allowlist file and its declared endpoints", async () => {
  const armed = { env: { PI_EGRESS: "" } };
  const f = fixture(armed);
  assert.match(await warned(f, { mcp: ["docs"] }), /refused as mcp-egress-unreachable.*docs: /);
  nodeFs.writeFileSync(join(f.dir, "egress-allowlist.conf"), "docs.example.com\n");
  await quiet(f, { mcp: ["docs"] });
  // A declared endpoint at the server's own host and port is the other way through the proxy.
  await quiet(fixture({ ...armed, deps: { readEndpoints: () => [{ id: "docs", host: "docs.example.com", port: 443 }] } }), { mcp: ["docs"] });
  assert.match(await warned(fixture({ ...armed, deps: { readEndpoints: () => [{ id: "other", host: "other.example.com", port: 443 }] } }), { mcp: ["docs"] }), /refused as mcp-egress-unreachable/);
  const runner = fixture({ env: { PI_EGRESS: "" }, mcpJson: { mcpServers: { r: { command: "npx", args: ["-y", "some-server@1.0.0"], allowPackageRunner: true, description: "R" } } } });
  assert.match(await warned(runner, { mcp: ["r"] }), /refused as mcp-package-runner.*r: it fetches its server from /);
});

test("what could not be read says which, and what follows from that: never a refusal", async () => {
  const notRead = "This host's .env could not be read as the worker reads it, so the worker's pickup check could not be run.";
  const cases = [
    [{ deps: { readHostEnv: () => { throw new Error("untrusted"); } } }, notRead],
    [{ env: { PI_EGRESS: "banana" } }, "This host's PI_EGRESS or PI_FORWARD_ENV is one the worker refuses, so the worker's pickup check could not be run."],
    [{ env: { PI_FORWARD_ENV: "GITHUB_TOKEN" } }, "This host's PI_EGRESS or PI_FORWARD_ENV is one the worker refuses, so the worker's pickup check could not be run."],
    [{ env: { PI_EGRESS: "" }, deps: { readEndpoints: () => { throw new Error("no"); } } }, "This host's model endpoints could not be read, so the worker's pickup check could not judge docs."],
    [{ deps: { readHostEnv: () => ({ env: { PI_EGRESS: "0" }, unread: ["PI_FORWARD_ENV"] }) } }, "This host's .env holds PI_FORWARD_ENV in a line that could not be read as the worker reads it, so the worker's pickup check could not be run."],
  ];
  for (const [options, sentence] of cases) {
    const f = fixture(options);
    const out = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
    assert.deepEqual(out.plan?.warnings, [sentence, TAIL], JSON.stringify(out));
    assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  }
  // The allowlist, by its own name: the worker's own check turns an unreadable list into a refusal of its own.
  const dir = fixture({ env: { PI_EGRESS: "" } });
  nodeFs.mkdirSync(join(dir.dir, "egress-allowlist.conf"));
  assert.match(await warned(dir, { mcp: ["docs"] }), /refused as mcp-egress-unreachable.*egress-allowlist\.conf cannot be read \(EISDIR\)/);
});

test("a key's .env line the reader cannot vouch for is unknown: neither absent nor held, and the sentence says so", async () => {
  const hostEnv = (keys) => ({ env: { PI_EGRESS: "0", PI_FORWARD_ENV: "LINEAR_API_KEY" }, unread: keys.includes("LINEAR_API_KEY") ? ["LINEAR_API_KEY"] : [] });
  const f = fixture({ deps: { readHostEnv: hostEnv } });
  const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
  assert.deepEqual(out.plan.warnings, ["LINEAR_API_KEY is forwarded by this host, and its line in the .env could not be read as the worker reads it, so whether linear gets that key could not be judged here.", TAIL]);
  // A key the trigger passes itself needs no line: nothing to say.
  await quiet(fixture({ run: HELD, deps: { readHostEnv: hostEnv } }), { mcp: ["linear"] });
  // A server that reads no such key is not told about it.
  await quiet(fixture({ deps: { readHostEnv: hostEnv } }), { mcp: ["docs"] });
});

test("a read that may pass on a second try says so as a warning, and a pickup asks again", async () => {
  const f = fixture();
  const flaky = { ...nodeFs, readFileSync: (path, ...rest) => { if (String(path).endsWith("mcp.json")) throw Object.assign(new Error("busy"), { code: "EIO" }); return nodeFs.readFileSync(path, ...rest); } };
  const service = createTriggerEnvironmentActions({ paths: f.paths, env: HOST_ENV, fs: flaky, now: () => NOW });
  const out = await service.preview(ask(f, { mcp: ["docs"] }), operator);
  assert.deepEqual(out.plan.warnings, ["An overlay file the worker's pickup check reads could not be read just now, so it could not judge docs; a pickup asks again.", TAIL]);
  const tools = fixture({ run: { mcp: ["docs"] } });
  const toolsService = createTriggerEnvironmentActions({ paths: tools.paths, env: HOST_ENV, fs: flaky, now: () => NOW });
  assert.deepEqual((await toolsService.preview(ask(tools, { excludeTools: ["write"] }), operator)).plan.warnings, ["This host's overlay mcp.json could not be read, so whether these tools still reach a server could not be judged here.", TAIL]);
});

test("the check runs only for an edit of the servers or the exclusions, and speaks only of what that edit touched", async () => {
  const run = { provider: "anthropic", model: "claude-haiku-4-5", mcp: ["linear"] };
  const noKey = { env: { PI_FORWARD_ENV: "" } };
  // The file already says something the check would refuse. None of these touches it, and none is told about it.
  for (const change of [{ flow: "review" }, { packages: false }, { maxCostUsd: "1" }, { model: "claude-sonnet-5-5" }, { provider: "anthropic", model: "claude-sonnet-5-5" }, { provider: "openai" }, { models: [HAIKU] }, { excludeTools: ["write"] }]) {
    const f = fixture({ run, ...noKey });
    const out = await f.service.preview(ask(f, change), operator);
    assert.ok(out.plan, JSON.stringify([change, out]));
    assert.ok(!out.summary.join(" ").includes("linear:"), JSON.stringify([change, out.summary]));
    assert.ok(!out.summary.join(" ").includes("mcp-secret-unmapped"), JSON.stringify(change));
  }
  // The job as the worker resolves it: a role's model reaches its provider's key, though the file names neither.
  const mcpJson = { mcpServers: { k: { url: "https://k.example.com/mcp", description: "K", headers: { Authorization: "Bearer ${OPENAI_API_KEY}" } } } };
  const roles = fixture({ mcpJson, doc: { modelRoles: { default: { oai: "openai/gpt-4o" } }, triggers: [cron, comment({ model: "role:oai", secrets: { OPENAI_API_KEY: "op://v/r" } })] }, env: { PI_ALLOWED_MODELS: HAIKU } });
  assert.match(await warned(roles, { mcp: ["k"] }), /^On this host this trigger's jobs would be refused as mcp-secret-reserved/);
  // Removing the servers leaves nothing to check.
  await quiet(fixture({ run, ...noKey }), { mcp: null });
  // The overlay moved between the two: a warning is no reason to stop a person who was told nothing, and the file alone still decides.
  const later = fixture({ run: HELD });
  const planned = await later.service.preview(ask(later, { mcp: ["linear"] }), operator);
  assert.ok(planned.plan);
  nodeFs.writeFileSync(join(later.paths.globalPiDir, "mcp.json"), JSON.stringify({ mcpServers: {} }));
  assert.deepEqual(await later.service.apply(planned, operator), { ok: true });
});

test("settings or a project's list it cannot read warn on an edit of the servers, in words about that check and not a model or a cap", async () => {
  const unsettled = fixture();
  nodeFs.writeFileSync(unsettled.paths.settingsFile, "{ not json");
  const settings = await warned(unsettled, { mcp: ["docs"] });
  assert.equal(settings, `The deployment's settings could not be read as the worker reads them, so the worker's pickup check could not be run. ${TAIL}`);
  const projects = fixture();
  projects.paths.projectsFile = join(projects.dir, "projects.json");
  nodeFs.writeFileSync(projects.paths.projectsFile, "{ not json");
  assert.equal(await warned(projects, { mcp: ["docs"] }), `The trigger's project or role policy could not be read, so the worker's pickup check could not be run. ${TAIL}`);
});

test("a project whose role takes a key warns of that project's jobs alone, since another project's run clean", async () => {
  const mcpJson = { mcpServers: { k: { url: "https://k.example.com/mcp", description: "K", headers: { Authorization: "Bearer ${OPENAI_API_KEY}" } } } };
  const doc = { modelRoles: { default: { main: HAIKU }, web: { main: "openai/gpt-4o" } }, triggers: [cron, comment({ model: "role:main", secrets: { OPENAI_API_KEY: "op://v/r" } })] };
  const f = fixture({ mcpJson, doc });
  f.paths.projectsFile = join(f.dir, "projects.json");
  nodeFs.writeFileSync(f.paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }, { id: "api", members: ["github:acme/api"] }] }));
  const words = await warned(f, { mcp: ["k"] });
  assert.match(words, /^On this host this trigger's jobs in project web would be refused as mcp-secret-reserved, before they spend\. k: it references OPENAI_API_KEY/);
  assert.ok(!words.includes("every job"), words);
});

test("what the file alone would refuse has no Undo button; what this host only warns of can be put back", async () => {
  const f = fixture({ run: { mcp: ["linear"] }, env: { PI_FORWARD_ENV: "" } });
  const warnedBack = await write(f, { mcp: null });
  assert.deepEqual(warnedBack.plan.inverse.body.mcp, ["linear"], "the way back warns, and a warning is no refusal");
  const excluded = ["mcp__linear__*", "read_mcp_resource"];
  const cut = fixture({ run: { ...HELD, mcp: ["linear"], excludeTools: excluded } });
  const out = await write(cut, { excludeTools: null });
  assert.equal(out.plan.inverse, null);
  assert.match(out.plan.undo, /^Edit trigger row 2 back by hand: this page would refuse what it said before\. On every host this trigger's jobs would be refused as mcp-excluded/);
  const fine = fixture({ run: { ...HELD, mcp: ["linear"] } });
  assert.deepEqual((await write(fine, { mcp: null })).plan.inverse.body.mcp, ["linear"]);
});

// ---- the words --------------------------------------------------------------------------------------------------------

const WORDS = [
  ["flow", { resume: true }, { flow: "review" }, ["Flow: fix to review."]],
  ["a provider set", { resume: true }, { provider: "anthropic" }, ["Provider: the deployment's to anthropic."]],
  ["a provider changed", { provider: "anthropic", model: "claude-haiku-4-5" }, { provider: "openai", model: "gpt-4o" }, ["Provider: anthropic to openai.", "Model: claude-haiku-4-5 to gpt-4o."]],
  ["a model removed", { model: "claude-sonnet-5-5" }, { model: null }, ["Model: claude-sonnet-5-5 removed, so its jobs use the deployment's."]],
  ["a provider removed", { provider: "anthropic" }, { provider: null }, ["Provider: anthropic removed, so its jobs use the deployment's."]],
  ["a cap added", { resume: true }, { maxCostUsd: "2" }, ["Job cap: $2.00, where this trigger set none."]],
  ["a cap lowered", { maxCostUsd: "2.50" }, { maxCostUsd: "1" }, ["Job cap: $2.50 to $1.00."]],
  ["a cap raised is a widening", { maxCostUsd: "1" }, { maxCostUsd: "2" }, ["Job cap: $1.00 to $2.00.", "This widens what each job may spend: up to $2.00."]],
  ["a cap removed with no deployment cap", { maxCostUsd: "1" }, { maxCostUsd: null }, ["Job cap: $1.00 removed; the deployment sets none, so its jobs have no cap.", "This widens what each job may spend: no cap at all."]],
  ["a list added with no deployment list", { resume: true }, { models: [HAIKU] }, [`Allowed models: ${HAIKU}, where this trigger listed none.`]],
  ["a list member added", { models: [HAIKU] }, { models: [HAIKU, SONNET] }, [`Allowed models: ${SONNET} added.`, `This widens which models its jobs may call: ${SONNET}.`]],
  ["a list member removed", { models: [HAIKU, SONNET] }, { models: [HAIKU] }, [`Allowed models: ${SONNET} removed.`]],
  ["a list swapped", { models: [HAIKU, SONNET] }, { models: [HAIKU, OPUS] }, [`Allowed models: ${OPUS} added, ${SONNET} removed.`, `This widens which models its jobs may call: ${OPUS}.`]],
  ["a list reordered", { models: [HAIKU, SONNET] }, { models: [SONNET, HAIKU] }, ["Allowed models: the same models in a new order."]],
  ["a list removed", { models: [HAIKU] }, { models: null }, ["Allowed models: the list removed.", "This widens which models its jobs may call: any model."]],
  ["a fallback added says no widening: it must already be allowed", { models: [HAIKU, SONNET] }, { fallbackModels: [SONNET] }, [`Fallback models: ${SONNET}, where this trigger listed none.`]],
  ["a fallback changed", { models: [HAIKU, SONNET, OPUS], fallbackModels: [SONNET] }, { fallbackModels: [OPUS] }, [`Fallback models: ${OPUS} added, ${SONNET} removed.`]],
  ["fallbacks reordered", { models: [HAIKU, SONNET, OPUS], fallbackModels: [SONNET, OPUS] }, { fallbackModels: [OPUS, SONNET] }, ["Fallback models: the same models in a new order."]],
  ["fallbacks removed", { models: [HAIKU, SONNET], fallbackModels: [SONNET] }, { fallbackModels: null }, ["Fallback models: the list removed."]],
  ["an MCP server off", { mcp: ["docs", "linear"] }, { mcp: ["docs"] }, ["MCP: linear off."]],
  ["every MCP server off", { mcp: ["docs"] }, { mcp: null }, ["MCP: docs off."]],
  ["MCP reordered", { mcp: ["docs", "linear"] }, { mcp: ["linear", "docs"] }, ["MCP: the same servers in a new order."]],
  ["packages off", { resume: true }, { packages: false }, ["Staged packages: off."]],
  ["packages back on by null", { packages: false }, { packages: null }, ["Staged packages: on.", "This widens what its jobs load: every package staged on the host that runs them."]],
  ["packages back on by true", { packages: false }, { packages: true }, ["Staged packages: on.", "This widens what its jobs load: every package staged on the host that runs them."]],
  ["a tool off", { resume: true }, { excludeTools: ["bash"] }, ["Tools: bash off."]],
  ["a tool back on", { excludeTools: ["bash", "write"] }, { excludeTools: ["write"] }, ["Tools: bash on.", "This widens what its jobs can do: bash back on."]],
  ["every removal gone", { excludeTools: ["bash"] }, { excludeTools: null }, ["Tools: bash on.", "This widens what its jobs can do: bash back on."]],
  ["tools reordered", { excludeTools: ["bash", "write"] }, { excludeTools: ["write", "bash"] }, ["Tools: the same removals in a new order."]],
];
for (const [what, run, change, want] of WORDS) {
  test(`in words, never an arrow: ${what}`, async () => {
    const f = fixture({ run });
    const out = await f.service.preview(ask(f, change), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.equal(out.summary[0], "Change trigger row 2");
    assert.deepEqual(out.plan.changes.flatMap((c) => [c.line, ...(c.widening ? [c.widening] : [])]), want);
    assert.deepEqual(out.summary.slice(1, 1 + want.length), want, "the lines lead with the change, each widening beside it");
    for (const line of out.summary) assert.doesNotMatch(line, /->|→|=>/);
  });
}

test("a key held as null reads as absent, in the loader's rule, so no sentence quotes it and deleting it is no change", async () => {
  for (const [held, change] of [[{ model: null }, { model: null }], [{ provider: null }, { provider: null }], [{ maxCostUsd: null }, { maxCostUsd: null }], [{ models: null }, { models: null }], [{ fallbackModels: null }, { fallbackModels: null }], [{ mcp: null }, { mcp: null }], [{ excludeTools: null }, { excludeTools: null }]]) {
    const f = fixture({ run: held });
    const before = f.read();
    assert.deepEqual(await f.service.preview(ask(f, change), operator), { unchanged: "trigger row 2 already says this." }, JSON.stringify(held));
    assert.equal(f.read(), before, "and writes nothing");
  }
  for (const [held, change, line] of [
    [{ maxCostUsd: null }, { maxCostUsd: "1" }, "Job cap: $1.00, where this trigger set none."],
    [{ model: null }, { model: "claude-sonnet-5-5" }, "Model: the deployment's to claude-sonnet-5-5."],
    [{ provider: null }, { provider: "anthropic" }, "Provider: the deployment's to anthropic."],
    [{ models: null }, { models: [HAIKU] }, `Allowed models: ${HAIKU}, where this trigger listed none.`],
    [{ models: [HAIKU], fallbackModels: null }, { fallbackModels: [HAIKU] }, `Fallback models: ${HAIKU}, where this trigger listed none.`],
    [{ mcp: null }, { mcp: ["docs"] }, "MCP: docs on."],
    [{ excludeTools: null }, { excludeTools: ["bash"] }, "Tools: bash off."],
  ]) {
    const f = fixture({ run: held });
    const out = await f.service.preview(ask(f, change), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.equal(out.plan.changes[0].line, line);
    assert.doesNotMatch(out.summary.join("\n"), /\bnull\b/, JSON.stringify(held));
  }
});

test("two spellings of one amount are no change: nothing to say, write or undo, and the file keeps the one it had", async () => {
  for (const [held, sent] of [[1.5, "1.50"], ["1.50", 1.5], ["2", "2.00"], [2, "2"]]) {
    const f = fixture({ run: { maxCostUsd: held } });
    const before = f.read();
    assert.deepEqual(await f.service.preview(ask(f, { maxCostUsd: sent }), operator), { unchanged: "trigger row 2 already says this." }, JSON.stringify([held, sent]));
    assert.equal(f.read(), before);
  }
  const f = fixture({ run: { maxCostUsd: 1.5 } });
  const out = await write(f, { maxCostUsd: "1.50", packages: false });
  assert.deepEqual(out.plan.changes.map((change) => change.key), ["packages"]);
  assert.equal(f.entry().run.maxCostUsd, 1.5, "beside a real change, the same amount is still not written");
  assert.deepEqual(Object.keys(out.plan.inverse.body).sort(), ["index", "packages", "pageDigest"]);
  // A different amount is a change, and a bad one is the funnel's.
  const g = fixture({ run: { maxCostUsd: 1.5 } });
  assert.equal((await g.service.preview(ask(g, { maxCostUsd: "1.51" }), operator)).plan.changes[0].line, "Job cap: $1.50 to $1.51.");
  assert.match((await refusal(g, { maxCostUsd: "lots" })).refusal, /^rejected: /);
  // Two values neither of which parses are not one amount: the funnel names what is wrong, and no sentence says it is fine.
  const bad = fixture({ doc: { triggers: [cron, comment({ maxCostUsd: "lots" })] } });
  assert.match((await bad.service.preview(ask(bad, { maxCostUsd: "heaps" }), operator)).refusal, /^rejected: /);
});

test("no packages key and `true` load the same packages and are not one file: each can be cleared and put back, and says what moves", async () => {
  // What a job does, from the file each one leaves: the loader keeps `true` and `requiring` counts it, and nothing else reads it.
  const stays = /^Staged packages: stay on, /;
  const off = fixture({ run: { packages: true, resume: true } });
  const before = off.read();
  const cleared = await off.service.preview(ask(off, { packages: null }), operator);
  assert.deepEqual(cleared.plan.changes, [{ key: "packages", line: "Staged packages: stay on, and the file no longer says this flow needs them." }], "no widening: a job loads what it loaded");
  assert.match(cleared.plan.changes[0].line, stays);
  assert.deepEqual(await off.service.apply(cleared, operator), { ok: true });
  assert.equal(Object.hasOwn(off.entry().run, "packages"), false, "the key is gone from the file");
  assert.equal(parseTriggers(off.read(), off.paths.triggersPath)[1].run.packages, undefined);
  // Of this row alone, since doctor counts them all: a second row's `true` keeps its check failing, and the sentence does not say it stops.
  const other = fixture({ doc: { triggers: [cron, comment({ packages: true }), { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix", packages: true } }] } });
  const one = await other.service.preview(ask(other, { packages: null }), operator);
  assert.doesNotMatch(one.summary.join(" "), /doctor/);
  assert.deepEqual(await other.service.apply(one, operator), { ok: true });
  assert.equal(parseTriggers(other.read(), other.paths.triggersPath).filter((t) => t.run.packages === true).length, 1, "doctor's `requiring`, by its own filter, still counts the other row");
  // Its Undo writes it back, in its place, byte for byte.
  const back = await off.service.preview(undoBody(cleared.plan.inverse), operator);
  assert.ok(back.plan, JSON.stringify(back));
  assert.deepEqual(back.plan.changes, [{ key: "packages", line: "Staged packages: stay on, and the file now says this flow needs them, so doctor fails a host with none staged." }]);
  assert.deepEqual(await off.service.apply(back, operator), { ok: true });
  assert.equal(off.read(), before);
  // What the file already says, either way, is still no change.
  for (const [run, change] of [[{ packages: true }, { packages: true }], [{}, { packages: null }], [{ packages: false }, { packages: false }]]) {
    const f = fixture({ run });
    const held = f.read();
    assert.deepEqual(await f.service.preview(ask(f, change), operator), { unchanged: "trigger row 2 already says this." }, JSON.stringify([run, change]));
    assert.equal(f.read(), held);
  }
  // A real switch: `false` to on widens by either way of saying it, and neither is what `true` to on says.
  for (const on of [null, true]) {
    const f = fixture({ run: { packages: false } });
    const out = await f.service.preview(ask(f, { packages: on }), operator);
    assert.deepEqual(out.plan.changes[0], { key: "packages", line: "Staged packages: on.", widening: "This widens what its jobs load: every package staged on the host that runs them." });
  }
});

test("what a widening reads against: the job's cap and list, not the trigger's own", async () => {
  // Above the deployment's it would refuse; here the cap moves within it, and it runs under the deployment's when removed.
  const f = fixture({ run: { maxCostUsd: "1" }, settings: { maxCostUsd: "5" } });
  const removed = await f.service.preview(ask(f, { maxCostUsd: null }), operator);
  assert.deepEqual(removed.plan.changes[0], { key: "maxCostUsd", line: "Job cap: $1.00 removed; its jobs run under the deployment's $5.00.", widening: "This widens what each job may spend: up to $5.00." });
  // A cap at the deployment's, removed: the job's cap does not move, so no widening is said.
  const same = fixture({ run: { maxCostUsd: "5" }, settings: { maxCostUsd: "5" } });
  const none = await same.service.preview(ask(same, { maxCostUsd: null }), operator);
  assert.equal(none.plan.changes[0].widening, undefined);

  // run.models replaces PI_ALLOWED_MODELS (`effectiveJobOf`), so a list where there was none can widen.
  const env = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: HAIKU } });
  const wider = await env.service.preview(ask(env, { models: [HAIKU, SONNET] }), operator);
  assert.deepEqual(wider.plan.changes[0], { key: "models", line: `Allowed models: ${HAIKU}, ${SONNET}, where this trigger listed none.`, widening: `This widens which models its jobs may call: ${SONNET}.` });
  const narrower = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" }, env: { PI_ALLOWED_MODELS: `${HAIKU},${SONNET}` } });
  assert.equal((await narrower.service.preview(ask(narrower, { models: [HAIKU] }), operator)).plan.changes[0].widening, undefined);
  // Removing a list where the deployment has a narrower one: nothing becomes callable.
  const back = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET] }, env: { PI_ALLOWED_MODELS: HAIKU } });
  assert.deepEqual((await back.service.preview(ask(back, { models: null }), operator)).plan.changes[0], { key: "models", line: "Allowed models: the list removed." });
  const wide = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU] }, env: { PI_ALLOWED_MODELS: `${HAIKU},${SONNET}` } });
  assert.equal((await wide.service.preview(ask(wide, { models: null }), operator)).plan.changes[0].widening, `This widens which models its jobs may call: ${SONNET}.`);
});

test("a widening under a role map is the real resolver's before and after, naming what becomes callable", async () => {
  const roles = { default: { editor: SONNET } };
  const doc = (run) => ({ modelRoles: roles, triggers: [cron, comment({ provider: "anthropic", model: "claude-haiku-4-5", ...run })] });
  const job = { provider: "anthropic", model: "claude-haiku-4-5" };
  assert.deepEqual(resolveModelRoles(job, roles, null).models, [HAIKU, SONNET], "what a job may call today");
  assert.deepEqual(resolveModelRoles({ ...job, models: [HAIKU, OPUS] }, roles, null).models, [HAIKU, OPUS, SONNET], "and with the list");

  const added = fixture({ doc: doc({}) });
  const widened = await added.service.preview(ask(added, { models: [HAIKU, OPUS] }), operator);
  assert.deepEqual(widened.plan.changes[0], { key: "models", line: `Allowed models: ${HAIKU}, ${OPUS}, where this trigger listed none.`, widening: `This widens which models its jobs may call: ${OPUS}.` });

  // The same list taken away: the real list stays, so "any model" would be false, and nothing widens.
  assert.deepEqual(resolveModelRoles(job, roles, null).models, [HAIKU, SONNET]);
  const removed = fixture({ doc: doc({ models: [HAIKU, OPUS] }) });
  const narrowed = await removed.service.preview(ask(removed, { models: null }), operator);
  assert.deepEqual(narrowed.plan.changes[0], { key: "models", line: "Allowed models: the list removed." });
  assert.ok(!narrowed.summary.some((line) => line.includes("any model")));

  // A model edit alone can widen too: the resolver unions the main model into the list, and no key named a list.
  const moved = fixture({ doc: doc({}) });
  const dearer = await moved.service.preview(ask(moved, { model: "claude-opus-5-5" }), operator);
  assert.deepEqual(dearer.plan.changes.at(-1), { key: "model", line: "Model: claude-haiku-4-5 to claude-opus-5-5.", widening: `This widens which models its jobs may call: ${OPUS}.` });
  // Back on a model a role already names: nothing new.
  const toRole = fixture({ doc: doc({}) });
  assert.equal((await toRole.service.preview(ask(toRole, { model: "claude-sonnet-5-5" }), operator)).plan.changes.at(-1).widening, undefined);
  // No role map and no list on either side: a job could call anything already, so a model edit widens nothing.
  const plain = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5" } });
  assert.equal((await plain.service.preview(ask(plain, { model: "claude-opus-5-5" }), operator)).plan.changes.at(-1).widening, undefined);
  // A cap edit moves no list, and has no model line to hang one on.
  const capped = fixture({ doc: doc({}) });
  assert.deepEqual((await capped.service.preview(ask(capped, { maxCostUsd: "5" }), operator)).plan.changes, [{ key: "maxCostUsd", line: "Job cap: $5.00, where this trigger set none." }]);
});

test("a role a project declares is judged per project: a model only one project's jobs gain is still said", async () => {
  // A job in project web may already call opus through its role, and a job in no project may not: the edit widens the second.
  const doc = { modelRoles: { default: { editor: SONNET }, web: { architect: OPUS } }, triggers: [cron, comment({ provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU, SONNET] })] };
  const f = fixture({ doc });
  f.paths.projectsFile = join(f.dir, "projects.json");
  nodeFs.writeFileSync(f.paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }] }));
  const out = await f.service.preview(ask(f, { models: [HAIKU, SONNET, OPUS] }), operator);
  assert.equal(out.plan.changes[0].widening, `This widens which models its jobs may call: ${OPUS}.`);
  // And a change that gives no project's jobs anything new says nothing, though one project's list holds more than another's.
  assert.equal((await f.service.preview(ask(f, { models: [SONNET, HAIKU] }), operator)).plan.changes[0].widening, undefined);
});

const LOADS = {
  hosts: [
    { name: "mini1", state: "current", mcp: [{ name: "linear", enabled: true, where: "mcp.example.com", keys: ["LINEAR_API_KEY"] }, { name: "docs", enabled: false, where: "docs.example.com", keys: [] }], unread: [], more: {} },
    { name: "build3", state: "old", mcp: [{ name: "linear", enabled: true, where: "mcp.example.com", keys: ["LINEAR_API_KEY"] }], unread: [], more: {} },
    { name: "mini2", state: "unknown", why: "absent" },
    { name: "cut", state: "current", mcp: [], unread: [], more: { mcp: 3 } },
    { name: "unread", state: "current", mcp: [], unread: ["mcp"], more: {} },
    { name: "bare", state: "current", mcp: [], unread: [], more: {} },
  ],
};
test("a server turned on is a widening that names where it connects and with which key, and what a host without it does", async () => {
  const f = fixture({ deps: { readHostLoads: async () => LOADS } });
  const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
  assert.deepEqual(out.plan.changes[0], { key: "mcp", line: "MCP: linear on.", widening: "This widens what its jobs reach: a job that reaches its container connects to mcp.example.com, with LINEAR_API_KEY by name." });
  assert.ok(out.summary.includes("A job on a host without linear, or with it off, is refused as mcp-server-unknown, before it spends; a host with no overlay or no mcp.json refuses it as mcp-config-invalid. mini1 has it; bare does not; build3, cut, mini2 and unread read unknown."), out.summary.join("\n"));
});

test("a server off on a host reads as lacking, and a server hosts disagree about names no host", async () => {
  const f = fixture({ deps: { readHostLoads: async () => LOADS } });
  const out = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
  assert.match(out.summary.find((line) => line.startsWith("A job on a host")), /bare and mini1 do not; build3, cut, mini2 and unread read unknown\.$/);
  // No host has docs on, so where it connects is known to none.
  assert.equal(out.plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to docs.");

  const differ = fixture({ deps: { readHostLoads: async () => ({ hosts: [{ name: "a", state: "current", mcp: [{ name: "x", enabled: true, where: "one.example", keys: [] }], unread: [], more: {} }, { name: "b", state: "current", mcp: [{ name: "x", enabled: true, where: "two.example", keys: [] }], unread: [], more: {} }] }) } });
  const two = await differ.service.preview(ask(differ, { mcp: ["x"] }), operator);
  assert.equal(two.plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to x.");
  const bare = fixture({ deps: { readHostLoads: async () => ({ hosts: [{ name: "a", state: "current", mcp: [{ name: "x", enabled: true, where: "one.example", keys: [] }], unread: [], more: {} }] }) } });
  assert.equal((await bare.service.preview(ask(bare, { mcp: ["x"] }), operator)).plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to one.example.");
  const noWhere = fixture({ deps: { readHostLoads: async () => ({ hosts: [{ name: "a", state: "current", mcp: [{ name: "x", enabled: true, where: null, keys: [] }], unread: [], more: {} }] }) } });
  assert.equal((await noWhere.service.preview(ask(noWhere, { mcp: ["x"] }), operator)).plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to x.");
});

test("an old publication says nothing of where a server connects, as it says nothing of whether a host has it", async () => {
  const held = fixture({ run: HELD, deps: { readHostLoads: async () => ({ hosts: [{ name: "old1", state: "old", mcp: [{ name: "linear", enabled: true, where: "stale.example", keys: ["K"] }], unread: [], more: {} }] }) } });
  const said = await held.service.preview(ask(held, { mcp: ["linear"] }), operator);
  assert.equal(said.plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to linear.");
  assert.ok(said.summary.some((line) => line.endsWith("old1 reads unknown.")), said.summary.join("\n"));
  assert.ok(!said.summary.join(" ").includes("old1 has it"));
});

test("no host's publication says that, and is never read as lacking the server", async () => {
  const f = fixture({ deps: { readHostLoads: async () => ({ hosts: [] }) } });
  const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
  assert.ok(out.summary.some((line) => line.endsWith("No host has published which servers it has.")), out.summary.join("\n"));
  assert.equal(out.plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to linear.");
});

test("a read of the publications that failed says that it failed, and not that no host has published", async () => {
  const failed = " What the hosts published could not be read, so which of them have it is unknown.";
  // Valkey down, through the real view, as the console reads it.
  const down = () => readHostLoadsView({}, { readHosts: async () => { throw new Error("down"); }, readLoads: async () => { throw new Error("down"); } });
  for (const readHostLoads of [down, async () => ({ unreachable: true }), async () => ({ unreachable: true, hosts: [] }), async () => { throw new Error("down"); }, async () => null]) {
    const f = fixture({ deps: { readHostLoads } });
    const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
    const line = out.summary.find((one) => one.startsWith("A job on a host"));
    assert.ok(line.endsWith(failed), line);
    assert.ok(!out.summary.join(" ").includes("No host has published"));
    assert.equal(out.plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to linear.");
    assert.deepEqual(out.plan.warnings, [], "an edit of a server says it on that server's line, and no flow is in question");
  }
  // Live hosts it can name, whose publications it could not read: each reads unknown, by name.
  const named = fixture({ deps: { readHostLoads: () => readHostLoadsView({}, { readHosts: async () => ({ hosts: [{ name: "mini1" }, { name: "build3" }] }), readLoads: async () => { throw new Error("down"); } }) } });
  const out = await named.service.preview(ask(named, { mcp: ["linear"] }), operator);
  assert.ok(out.summary.some((line) => line.endsWith("build3 and mini1 read unknown.")), out.summary.join("\n"));
});

test("the one sentence on where a job connects is true beside every warning: it stays, and says it of a job that gets that far", async () => {
  const hosts = { readHostLoads: async () => ({ hosts: [{ name: "mini1", state: "current", mcp: [{ name: "linear", enabled: true, where: "mcp.example.com", keys: ["LINEAR_API_KEY"] }], unread: [], more: {} }] }) };
  const sentence = "This widens what its jobs reach: a job that reaches its container connects to mcp.example.com, with LINEAR_API_KEY by name.";
  for (const [what, run, env, change, warning] of [
    ["an unknown model", {}, {}, { model: "no-such-model-9" }, /model-unknown/],
    ["no failover candidate", { provider: "anthropic", model: "claude-haiku-4-5" }, {}, { fallbackModels: [SONNET] }, /model-failover-no-candidate/],
    ["a key this host does not hold", {}, { PI_FORWARD_ENV: "" }, {}, /mcp-secret-unmapped/],
    ["nothing at all", { secrets: { LINEAR_API_KEY: "op://v/l" } }, {}, {}, null],
  ]) {
    const f = fixture({ run, env, deps: hosts });
    const out = await f.service.preview(ask(f, { mcp: ["linear"], ...change }), operator);
    assert.ok(out.plan, JSON.stringify([what, out]));
    assert.equal(out.plan.changes.find((one) => one.key === "mcp").widening, sentence, what);
    if (warning) assert.match(out.plan.warnings.join(" "), warning, what);
  }
  // A thin cap, the third way a job may stop before it connects.
  const thin = fixture({ run: HELD, deps: hosts });
  const out = await thin.service.preview(ask(thin, { mcp: ["linear"], provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "2.62144" }), operator);
  assert.ok(out.summary.some((line) => line.includes("clears this $2.62144 job cap")), out.summary.join("\n"));
  assert.equal(out.plan.changes.find((one) => one.key === "mcp").widening, sentence);
});

const LOADED_HOST = (name, over = {}) => ({ name, state: "current", at: NOW, skills: ["triage"], extensions: [], mcp: [], packages: [], flows: [], unread: [], more: {}, ...over });
const flowFixture = (hosts, run = {}) => fixture({ run, deps: { readHostLoads: async () => (Array.isArray(hosts) ? { hosts } : hosts) } });

test("a flow the hosts that answered do not hold warns, names them, and leaves the Confirm: a repository can gain it", async () => {
  const f = flowFixture([LOADED_HOST("mini1"), LOADED_HOST("build3")]);
  const out = await f.service.preview(ask(f, { flow: "no-such-flow" }), operator);
  assert.deepEqual(out.plan.warnings, ["build3 and mini1 have no skill named no-such-flow in their overlay. A job there runs without its flow unless something else it loads holds it, such as its repository."]);
  assert.ok(out.summary.includes(out.plan.warnings[0]));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.equal(f.entry().run.flow, "no-such-flow");
  assert.equal(await warned(flowFixture([LOADED_HOST("mini1")]), { flow: "no-such-flow" }), "mini1 has no skill named no-such-flow in its overlay. A job there runs without its flow unless something else it loads holds it, such as its repository.");
});

test("a flow says nothing of a host that holds it, and only the hosts without it are named", async () => {
  await quiet(flowFixture([LOADED_HOST("mini1", { skills: ["review"] })]), { flow: "review" });
  await quiet(flowFixture([LOADED_HOST("mini1", { flows: [{ trigger: 0, flow: "review", tier: "overlay", package: null, repo: "absent" }] })]), { flow: "review" });
  await quiet(flowFixture([LOADED_HOST("mini1", { flows: [{ trigger: 0, flow: "review", tier: "package", package: "pkg", repo: "absent" }] })]), { flow: "review" });
  assert.match(await warned(flowFixture([LOADED_HOST("mini1", { skills: ["review"] }), LOADED_HOST("build3")]), { flow: "review" }), /^build3 has no skill named review/);
  // On a row that withholds the packages, no sentence offers one as where a job may find it.
  assert.doesNotMatch(await warned(flowFixture([LOADED_HOST("mini1")], { packages: false }), { flow: "review" }), /package/);
  // A package this trigger withholds is no skill it gets, and another trigger's repository or skills folder is not its own.
  assert.match(await warned(flowFixture([LOADED_HOST("mini1", { flows: [{ trigger: 0, flow: "review", tier: "package", package: "pkg", repo: "absent" }] })], { packages: false }), { flow: "review" }), /^mini1 has no skill named review/);
  for (const tier of ["repository", "trigger"]) assert.match(await warned(flowFixture([LOADED_HOST("mini1", { flows: [{ trigger: 0, flow: "review", tier, package: null, repo: "present" }] })]), { flow: "review" }), /^mini1 has no skill named review/);
});

test("a flow claims no host's answer when none answered: no publication, an old one, a cut or unread list, or a read that failed", async () => {
  for (const hosts of [
    [],
    [LOADED_HOST("mini1", { state: "old" })],
    [{ name: "mini1", state: "unknown", why: "absent" }],
    [LOADED_HOST("mini1", { unread: ["skills"] })],
    [LOADED_HOST("mini1", { more: { skills: 3 } })],
  ]) await quiet(flowFixture(hosts), { flow: "no-such-flow" });
  // A read that failed says so, as it does of a server: "What the hosts published could not be read".
  for (const readHostLoads of [async () => ({ unreachable: true, hosts: [] }), async () => { throw new Error("down"); }, async () => null, () => readHostLoadsView({}, { readHosts: async () => { throw new Error("down"); }, readLoads: async () => { throw new Error("down"); } })]) {
    const f = fixture({ deps: { readHostLoads } });
    const out = await f.service.preview(ask(f, { flow: "no-such-flow" }), operator);
    assert.deepEqual(out.plan.warnings, ["What the hosts published could not be read, so which of them have no-such-flow is unknown."]);
    assert.ok(out.summary.includes(out.plan.warnings[0]));
  }
  // A flow it did not touch reads no host at all.
  let reads = 0;
  const f = fixture({ deps: { readHostLoads: async () => { reads += 1; return { hosts: [LOADED_HOST("mini1")] }; } } });
  await quiet(f, { packages: false });
  assert.deepEqual(await f.service.preview(ask(f, { flow: "fix" }), operator), { unchanged: "trigger row 2 already says this." });
  assert.equal(reads, 0);
});

test("a .env line the worker's loader reads differently is named by its line, and the keys it hides are not blamed for it", async () => {
  const f = withEnvFile({}, "PI_EGRESS=0\nPI_FORWARD_ENV=LINEAR_API_KEY\nLINEAR_API_KEY=ab cd\n");
  const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
  assert.deepEqual(out.plan.warnings, ["Line 3 of this host's .env could not be read as the worker reads it, so the worker's pickup check could not be run.", TAIL]);
  assert.doesNotMatch(out.summary.join(" "), /PI_FORWARD_ENV/);
  const cap = withEnvFile({ provider: "anthropic", model: "claude-haiku-4-5" }, "PI_MAX_COST_USD=2\nOTHER=ab cd\n");
  assert.equal(await warned(cap, { maxCostUsd: "5" }), "Line 2 of this host's .env could not be read as the worker reads it, so the deployment's job cap and its list of models could not be judged here. A trigger's cap above what the worker reads makes it refuse the whole file.");
});

test("the forge server is no host's to lack, and a server taken away reads no host at all", async () => {
  let reads = 0;
  const f = fixture({ deps: { readHostLoads: async () => { reads++; return LOADS; } } });
  const forge = await f.service.preview(ask(f, { mcp: ["forge"] }), operator);
  assert.equal(forge.plan.changes[0].widening, "This widens what its jobs reach: a job that reaches its container connects to the job's own forge server.");
  assert.ok(!forge.summary.some((line) => line.startsWith("A job on a host")));
  assert.equal(reads, 0);
  const both = await f.service.preview(ask(f, { mcp: ["linear", "forge"] }), operator);
  assert.match(both.plan.changes[0].widening, /connects to mcp\.example\.com, with LINEAR_API_KEY by name and the job's own forge server\.$/);
  assert.equal(reads, 1);
  const off = fixture({ run: { mcp: ["linear"] }, deps: { readHostLoads: async () => { reads++; return LOADS; } } });
  assert.equal((await off.service.preview(ask(off, { mcp: null }), operator)).plan.changes[0].widening, undefined);
  assert.equal(reads, 1);
});

test("when a change takes effect is said of this file on this host, of the jobs in line, of running jobs and of other hosts", async () => {
  const f = fixture();
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  for (const line of [
    "The services reading this file use it from their next reload, for the jobs they queue after that.",
    "A job already in line keeps what it was queued with and runs without this change, unless it is named below as refused. A running job is not touched.",
    "A host with its own copy of this file keeps what it has until that copy changes.",
  ]) assert.ok(out.summary.includes(line), line);
  assert.ok(!out.summary.some((line) => /New deliveries use this|start after this/.test(line)), "nothing says this reaches every host, or a job already in line");
  // Divergent files freeze cron (docs/multi-host.md, trap 2), so a schedule's change waits for the copies to agree, this host's included.
  const schedule = await f.service.preview(ask(f, { packages: false }, 0), operator);
  assert.ok(schedule.summary.includes("While hosts' copies differ on a schedule, no host installs a change to one, so this one moves when they agree."), schedule.summary.join("\n"));
  assert.ok(!out.summary.some((line) => line.startsWith("While hosts' copies differ")), "a webhook trigger has no schedule to freeze");
});

// ---- a tool taken back, and a file as the loader reads it --------------------------------------------------------------------

test("a tool taken out of the list widens only if a job would really have it: pi's defaults, and not what stays off without an extension", async () => {
  for (const name of EXCLUDABLE_TOOL_NAMES) {
    const f = fixture({ run: { excludeTools: [name, "grep"].filter((tool, at, all) => all.indexOf(tool) === at) } });
    const kept = name === "grep" ? ["bash"] : ["grep"];
    const out = await f.service.preview(ask(f, { excludeTools: kept }), operator);
    const change = out.plan.changes[0];
    if (DEFAULT_ON_TOOL_NAMES.has(name)) {
      assert.equal(change.widening, `This widens what its jobs can do: ${name} back on.`, name);
      assert.ok(change.line.includes(`${name} on`), change.line);
    } else {
      assert.equal(change.widening, undefined, name);
      assert.ok(change.line.includes(`${name} no longer removed, and off unless an extension turns it on`), change.line);
    }
  }
  // What the card's Tools row says stays off is this same set, and the pin holds it.
  const off = [...EXCLUDABLE_TOOL_NAMES].filter((name) => !DEFAULT_ON_TOOL_NAMES.has(name));
  assert.ok(off.length > 0);
  for (const name of off) assert.ok(TRIGGER_GETS_WORDS.toolsOn.includes(name), name);
  // A server's own tools come back with it: there is no default to compare them with, and the server is named.
  const server = fixture({ run: { ...HELD, mcp: ["linear"], excludeTools: ["mcp__linear__*"] } });
  assert.equal((await server.service.preview(ask(server, { excludeTools: null }), operator)).plan.changes[0].widening, "This widens what its jobs can do: mcp__linear__* back on.");
});

const WATCH_ENTRY = (run = {}) => ({ on: { type: "watch", id: "errors", source: "prod", fingerprint: ["service", "error.type"], window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", folder: "/nowhere", flow: "triage", task: "look", maxCostUsd: "1", ...run } });
const WATCH_DOC = (run) => ({ watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } }, triggers: [WATCH_ENTRY(run)] });

test("a watch rule's jobs never get edit, write, bash or powershell, whatever the file's list says, so taking one out widens nothing", async () => {
  const f = fixture({ doc: WATCH_DOC({ excludeTools: ["bash", "read"] }) });
  const out = await f.service.preview(ask(f, { excludeTools: ["read"] }, 0), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.changes, [{ key: "excludeTools", line: "Tools: the file's list no longer names bash, and what its jobs lack does not change." }]);
  // A tool the loader does not hold back is a real change, and says so.
  const back = await f.service.preview(ask(f, { excludeTools: ["bash"] }, 0), operator);
  assert.equal(back.plan.changes[0].widening, "This widens what its jobs can do: read back on.");
  // And a preview of one speaks of neither a queue nor a refusal: no job of it carries an index.
  assert.ok(!out.summary.some((line) => /trigger-skew|named below/.test(line)), out.summary.join("\n"));
});

test("a watch rule takes no mcp, packages or fallback models: the funnel refuses each in the loader's words, and nothing is written", async () => {
  for (const change of [{ mcp: ["docs"] }, { packages: false }, { fallbackModels: [SONNET] }]) {
    const f = fixture({ doc: WATCH_DOC({}) });
    const before = f.read();
    const out = await refusal(f, change, 0);
    assert.match(out.refusal, /^rejected: .*watch: unsupported run field/, JSON.stringify(change));
    assert.equal(f.read(), before);
  }
  const f = fixture({ doc: WATCH_DOC({}) });
  const fine = await f.service.preview(ask(f, { model: "claude-haiku-4-5", provider: "anthropic" }, 0), operator);
  assert.ok(fine.plan, JSON.stringify(fine));
});

test("a file the loader refused as it was: a true line for what moved, and no way back that this page would refuse", async () => {
  for (const [held, change, line] of [
    [{ excludeTools: [] }, { excludeTools: null }, "Tools: the empty list the file held removed."],
    [{ mcp: [] }, { mcp: null }, "MCP: the empty list the file held removed."],
    [{ models: [] }, { models: null }, "Allowed models: the list removed."],
    [{ maxCostUsd: 0 }, { maxCostUsd: null }, null],
  ]) {
    const f = fixture({ doc: { triggers: [cron, comment(held)] } });
    assert.throws(() => parseTriggers(f.read(), f.paths.triggersPath), JSON.stringify(held));
    const out = await f.service.preview(ask(f, change), operator);
    assert.ok(out.plan, JSON.stringify([held, out]));
    if (line !== null) assert.equal(out.plan.changes[0].line, line);
    assert.doesNotMatch(out.summary.join(" "), /: \.|project or role policy/, JSON.stringify(out.summary));
    assert.equal(out.plan.inverse, null, JSON.stringify(held));
    assert.equal(out.plan.undo, "Edit trigger row 2 back by hand: the file did not load as it was, and this page will not write that back");
    assert.deepEqual(await f.service.apply(out, operator), { ok: true });
    assert.doesNotThrow(() => parseTriggers(f.read(), f.paths.triggersPath));
  }
});

test("a body that changes nothing reads as no change, whichever way it got here: nothing sent, or what the file holds", async () => {
  const f = fixture({ run: { models: [HAIKU] } });
  const before = f.read();
  assert.deepEqual(await f.service.preview({ index: 1, pageDigest: f.digest() }, operator), { unchanged: "trigger row 2 already says this." });
  assert.deepEqual(await f.service.preview(ask(f, { models: [HAIKU] }), operator), { unchanged: "trigger row 2 already says this." });
  assert.equal(f.read(), before);
  // What it saw is still asked first: a page out of date is told so, and not that nothing changed.
  assert.equal((await f.service.preview({ index: 1, pageDigest: "a".repeat(64) }, operator)).state, "changed");
  assert.deepEqual(await f.service.apply({ payload: { body: { index: 1, pageDigest: f.digest() } } }, operator), { invalid: "trigger row 2 already says this." });
});

test("a hand-written file: the first write rewrites all of it, the Confirm says so, and the Undo says what it restores", async () => {
  const f = fixture();
  const written = f.read();
  // The writer's own layout: nothing else moves, and the way back is the bytes.
  const same = await f.service.preview(ask(f, { packages: false }), operator);
  assert.equal(same.plan.undo, "Put trigger row 2 back as it was");
  assert.ok(!same.summary.some((line) => line.includes("the writer's layout")), same.summary.join("\n"));

  const hand = fixture();
  nodeFs.writeFileSync(hand.paths.triggersPath, JSON.stringify(JSON.parse(written)).replace('"triggers":', '"triggers" : '));
  const handBytes = hand.read();
  const out = await hand.service.preview(ask(hand, { packages: false }), operator);
  const sentence = "This file is not in the writer's layout, so this write also rewrites all of it: spacing and line breaks move in lines this change does not touch, and what each key says does not. Undo puts the values back, not that layout.";
  assert.ok(out.summary.includes(sentence), out.summary.join("\n"));
  assert.equal(out.plan.undo, "Put trigger row 2's values back; the file stays in the form the writer gives it");
  assert.deepEqual(await hand.service.apply(out, operator), { ok: true });
  const undone = await hand.service.preview(undoBody(out.plan.inverse), operator);
  assert.ok(undone.plan, JSON.stringify(undone));
  assert.equal(undone.plan.undo, "Put trigger row 2 back as it was", "the writer's own layout from here");
  assert.deepEqual(await hand.service.apply(undone, operator), { ok: true });
  assert.deepEqual(JSON.parse(hand.read()), JSON.parse(handBytes), "every value back");
  assert.notEqual(hand.read(), handBytes, "and not the bytes, as the page said");
});

test("host names read in order, whatever order the registry answers in", async () => {
  const hosts = [{ name: "mini1", state: "current", mcp: [{ name: "linear", enabled: true, where: "mcp.example.com", keys: [] }], unread: [], more: {} }, { name: "build3", state: "current", mcp: [{ name: "linear", enabled: true, where: "mcp.example.com", keys: [] }], unread: [], more: {} }];
  const f = fixture({ run: HELD, deps: { readHostLoads: async () => ({ hosts }) } });
  const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
  assert.ok(out.summary.some((line) => line.endsWith("build3 and mini1 have it.")), out.summary.join("\n"));
});

test("the audit line and the file it writes are said, by the person who is asking", async () => {
  const f = fixture();
  const out = await f.service.preview(ask(f, { packages: false }), { ...operator, name: "alice" });
  assert.equal(out.summary.at(-1), "Written to triggers.json on this host and audited as trigger-edit, by alice at the console.");
  assert.equal(out.target, f.paths.triggersPath);
  assert.match(out.beforeDigest, /^[a-f0-9]{64}$/);
  assert.match(out.afterDigest, /^[a-f0-9]{64}$/);
  const unnamed = await f.service.preview(ask(f, { packages: false }), { surface: "console", role: "operator" });
  assert.equal(unnamed.summary.at(-1), "Written to triggers.json on this host and audited as trigger-edit, by the operator at the console.");
});

test("the audit row's digests are the file's own, so a reader can tie the row to the bytes", async () => {
  const { createHash } = await import("node:crypto");
  const f = fixture();
  const before = f.read();
  const out = await write(f, { packages: false });
  const sha = (s) => createHash("sha256").update(s).digest("hex");
  assert.equal(out.beforeDigest, sha(before));
  assert.equal(out.afterDigest, sha(f.read()));
});

// ---- the jobs in line -------------------------------------------------------------------------------------------------

/** Real jobs, read through the worker's real check, on whatever file the planner hands it. */
function skewFixture(jobs, options = {}) {
  const waiting = { rows: jobs.map((job) => ({ jobId: job.id, queue: "pi-jobs" })) };
  const seen = [];
  const f = fixture({
    ...options,
    deps: {
      ...options.deps,
      readSkew: (index, dry) => {
        seen.push(dry);
        return readTriggerSkew({ index, waiting, triggersPath: f.paths.triggersPath, fs: dry, lookupJob: async (_q, id) => ({ data: jobs.find((job) => job.id === id).data }) });
      },
    },
  });
  return { f, seen };
}
const queued = (id, extra = {}) => ({ id, data: { kind: "github", flow: "fix", trigger: { matched: { index: 1, type: "comment" } }, ...extra } });

test("jobs in line are judged on the PROPOSED entry: the job the new key refuses is named, and the file on disk would not refuse it", async () => {
  const { f, seen } = skewFixture([queued("gh-c9e1")]);
  const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
  assert.deepEqual(out.plan.skew, { rows: [{ jobId: "gh-c9e1", queue: "pi-jobs", field: "mcp" }], incomplete: false });
  assert.ok(out.summary.includes("With this change, a host reading this file refuses 1 of this trigger's jobs in line, before it spends: gh-c9e1 as trigger-skew (run.mcp)."), out.summary.join("\n"));
  // The control, the same job against the file as it stands: nothing refuses it.
  const today = await readTriggerSkew({ index: 1, waiting: { rows: [{ jobId: "gh-c9e1", queue: "pi-jobs" }] }, triggersPath: f.paths.triggersPath, lookupJob: async () => ({ data: queued("gh-c9e1").data }) });
  assert.deepEqual(today.rows, []);
  // What the planner handed over holds the proposed file, and the disk does not.
  assert.equal(JSON.parse(seen[0].readFileSync(f.paths.triggersPath, "utf8")).triggers[1].run.mcp[0], "linear");
  assert.equal(f.entry().run.mcp, undefined);
});

test("a job that already carries the field, one of another trigger, and one of another flow are not refused", async () => {
  const { f } = skewFixture([queued("has", { mcp: ["linear"] }), { id: "other", data: { kind: "github", flow: "fix", trigger: { matched: { index: 0, type: "cron" } } } }]);
  const out = await f.service.preview(ask(f, { mcp: ["linear"] }), operator);
  assert.deepEqual(out.plan.skew, { rows: [], incomplete: false });
  assert.ok(!out.summary.some((line) => line.includes("a host reading this file refuses")));

  // An edit of the flow: the entry no longer names the job's flow, so its identity fails and "unknown" runs (`makeCheckWaitSkew`).
  const flow = skewFixture([queued("a")], { run: { mcp: ["docs"] } });
  const moved = await flow.f.service.preview(ask(flow.f, { flow: "review" }), operator);
  assert.deepEqual(moved.plan.skew.rows, []);
});

// The sentence says a job in line runs without this change unless it is named. So every field the card writes, each with what the
// real check says of the file that write leaves: a field that is not narrowing refuses nobody, and saying otherwise was false.
const IN_LINE = [
  [{ flow: "review" }, null],
  [{ provider: "openai", model: "gpt-4o" }, null],
  [{ model: "claude-sonnet-5-5" }, null],
  [{ maxCostUsd: "2" }, "maxCostUsd"],
  [{ maxSubscriptionUsd: "5" }, "maxSubscriptionUsd"],
  [{ models: [HAIKU] }, "models"],
  [{ fallbackModels: [SONNET] }, "fallbackModels"],
  [{ modelSelection: { strategy: "random", candidates: [HAIKU, SONNET] } }, "modelSelection"],
  [{ mcp: ["docs"] }, "mcp"],
  [{ packages: false }, null],
  [{ excludeTools: ["bash"] }, null],
  [{ excludeExtensions: ["pi-lint"] }, "excludeExtensions"],
  [{ excludeExtensionTools: ["lint_run"] }, "excludeExtensionTools"],
];
test("the rows below hold every field the card writes", () => {
  assert.deepEqual(new Set(IN_LINE.flatMap(([change]) => Object.keys(change))), new Set(CARD_FIELDS));
});
for (const [change, field] of IN_LINE) {
  test(`a job in line under ${JSON.stringify(change)}: ${field === null ? "runs, and no sentence names it" : `refused, as run.${field}`}, as the worker's own check says of the written file`, async () => {
    // A job that carries the list, so the one thing it lacks is what this row adds.
    const carried = "fallbackModels" in change || "modelSelection" in change ? { models: [HAIKU, SONNET] } : {};
    // A narrowing that needs version 2 asks each live host, and this one reads it (the allowance, issue #1008, needs 11 and 12).
    const { f } = skewFixture([queued("gh-1", carried)], { run: { provider: "anthropic", model: "claude-haiku-4-5", ...carried, ...(change.fallbackModels ? { models: [HAIKU, SONNET] } : {}) }, deps: { readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion: "11", jobDataVersion: "12" }] }), readHostLoads: async () => ({ hosts: [{ name: "mini1", state: "current", packages: [{ name: "pi-lint", version: "1.4.2" }], extensions: [], unread: [], more: {} }] }) } });
    const out = await f.service.preview(ask(f, change), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.deepEqual(out.plan.skew.rows, field === null ? [] : [{ jobId: "gh-1", queue: "pi-jobs", field }], JSON.stringify(change));
    assert.equal(out.summary.some((line) => line.includes("gh-1 as trigger-skew")), field !== null);
    assert.deepEqual(await f.service.apply(out, operator), { ok: true });
    const answer = await makeCheckWaitSkew({ triggersPath: f.paths.triggersPath })(queued("gh-1", carried).data);
    assert.deepEqual(answer, field === null ? { ok: true } : { skewed: true, field });
  });
}

test("a schedule's jobs carry no index the check can compare, so nothing reads them and no sentence speaks of refusing them", async () => {
  let reads = 0;
  const f = fixture({ deps: { readSkew: async () => { reads += 1; return { rows: [], incomplete: true }; } } });
  const out = await f.service.preview(ask(f, { maxCostUsd: "2" }, 0), operator);
  assert.equal(reads, 0);
  assert.deepEqual(out.plan.skew, { rows: [], incomplete: false });
  assert.ok(out.summary.includes("A job already in line keeps what it was queued with and runs without this change. A running job is not touched."), out.summary.join("\n"));
  assert.ok(!out.summary.some((line) => /trigger-skew|named below/.test(line)), out.summary.join("\n"));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  const answer = await makeCheckWaitSkew({ triggersPath: f.paths.triggersPath })({ kind: "local", flow: "tidy", trigger: { id: "daily" } });
  assert.deepEqual(answer, { ok: true }, "the worker's own check, on the file with its new cap");
});

test("the sentence about jobs refused stops at their names: a /command's job is not re-run from a page", async () => {
  const { f } = skewFixture([queued("gh-1")]);
  const out = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
  assert.ok(!out.summary.join(" ").includes("Re-run"), out.summary.join("\n"));
});

test("a job waiting on conditions it lost reads as wait-skew, and many jobs are counted and named up to a bound", async () => {
  const f = fixture({ deps: { readSkew: async () => ({ rows: [{ jobId: "w", queue: "q", conditions: 2 }], incomplete: false }) } });
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  assert.ok(out.summary.includes("With this change, a host reading this file refuses 1 of this trigger's jobs in line, before it spends: w as wait-skew (its wait conditions)."));
  const rows = Array.from({ length: 7 }, (_, i) => ({ jobId: `gh-${i}`, queue: "q", field: "mcp" }));
  const many = fixture({ deps: { readSkew: async () => ({ rows, incomplete: false }) } });
  const said = await many.service.preview(ask(many, { packages: false }), operator);
  assert.ok(said.summary.includes("With this change, a host reading this file refuses 7 of this trigger's jobs in line, before they spend: gh-0 as trigger-skew (run.mcp), gh-1 as trigger-skew (run.mcp), gh-2 as trigger-skew (run.mcp), gh-3 as trigger-skew (run.mcp), gh-4 as trigger-skew (run.mcp) and 2 more."), said.summary.join("\n"));
});

test("a queue it could not read whole says so and refuses nothing: a free refusal at pickup is no reason to stop a person", async () => {
  const cut = "The jobs in line could not all be read, so any of them may also be refused as trigger-skew.";
  for (const readSkew of [async () => ({ rows: [], incomplete: true }), async () => { throw new Error("down"); }, async () => null, () => new Promise(() => {})]) {
    const f = fixture({ deps: { readSkew, jobsReadMs: 5 } });
    const out = await f.service.preview(ask(f, { packages: false }), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.equal(out.plan.skew.incomplete, true);
    assert.ok(out.summary.includes(cut), out.summary.join("\n"));
  }
  const both = fixture({ deps: { readSkew: async () => ({ rows: [{ jobId: "gh-1", queue: "q", field: "mcp" }], incomplete: true }) } });
  const out = await both.service.preview(ask(both, { packages: false }), operator);
  assert.ok(out.summary.includes(cut));
  assert.ok(out.summary.some((line) => line.includes("gh-1 as trigger-skew")));
});

test("the fleet reader judges the file it is handed, and its own by default", async () => {
  const f = fixture({ run: { mcp: ["docs"] } });
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-800-logs-"), triggersPath: f.paths.triggersPath }, { makeQueueFn: () => ({ close: async () => {} }) });
  // An empty line asks for no job: what differs is which file the read could open.
  const noFile = { readFileSync: () => { throw new Error("no such file"); } };
  assert.deepEqual(await reader.triggerSkew(1, { rows: [] }), { rows: [], queued: [], incomplete: false });
  assert.deepEqual(await reader.triggerSkew(1, { rows: [] }, { fs: noFile }), { rows: [], incomplete: true });
  await reader.dispose?.();
});

test("the worker's check reads through the dry run: it sees the proposed bytes, by stat and by read", async () => {
  // The seam `readTriggerSkew` depends on, against the real dry run rather than a stub of one.
  const f = fixture();
  let dry = null;
  const svc = createTriggerEnvironmentActions({ paths: f.paths, env: HOST_ENV, now: () => NOW, readSkew: async (_i, fs) => { dry = fs; return { rows: [], incomplete: false }; } });
  await svc.preview(ask(f, { mcp: ["linear"] }), operator);
  const check = makeCheckWaitSkew({ triggersPath: f.paths.triggersPath, fs: dry });
  assert.deepEqual(await check({ kind: "github", flow: "fix", trigger: { matched: { index: 1, type: "comment" } } }), { skewed: true, field: "mcp" });
});

// ---- the jobs in line a pool edit refuses (issue #1078) -----------------------------------------------------------------

const POOL = Object.freeze({ strategy: "random", candidates: [HAIKU, SONNET] });
const POOL_LIST = Object.freeze([HAIKU, SONNET, OPUS]);
const poolDoc = () => ({ version: 6, triggers: [cron, comment({ models: [...POOL_LIST], modelSelection: POOL })] });
/** A job of row 2 queued under that pool. It carries what its trigger authored, so the skew check has nothing to name. */
const pooled = (id, extra = {}) => queued(id, { models: [...POOL_LIST], modelSelection: POOL, ...extra });
const poolRow = (jobId, queue = "pi-jobs") => ({ jobId, queue, reason: "model-selection-policy-changed" });
const poolSaid = (jobId) => `With this change, a host reading this file refuses 1 of this trigger's jobs in line, before it spends: ${jobId} as model-selection-policy-changed (its model pool).`;
/** Real jobs read through the worker's two real checks on the file the planner hands over, with the deployment's list as the worker reads it. */
function poolFixture(jobs, { doc = poolDoc(), allowedModels = null, env = {}, deps = {} } = {}) {
  const waiting = { rows: jobs.map((job) => ({ jobId: job.id, queue: "pi-jobs" })) };
  const seen = [];
  const f = fixture({
    doc,
    env,
    deps: {
      readHosts: async () => ({ hosts: [] }),
      ...deps,
      readSkew: (index, dry) => {
        seen.push(dry);
        return readTriggerSkew({ index, waiting, triggersPath: f.paths.triggersPath, fs: dry, allowedModels, lookupJob: async (_q, id) => ({ data: jobs.find((job) => job.id === id).data }) });
      },
    },
  });
  return { f, seen, waiting };
}

test("a pool edit names the jobs in line it refuses, a candidate added or one taken off, judged on the proposed file as the worker's own check judges the written one", async () => {
  for (const candidates of [[HAIKU, SONNET, OPUS], [HAIKU]]) {
    const { f, seen, waiting } = poolFixture([pooled("gh-1")]);
    const out = await f.service.preview(ask(f, { modelSelection: { strategy: "random", candidates } }), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.deepEqual(out.plan.skew, { rows: [poolRow("gh-1")], incomplete: false }, JSON.stringify(candidates));
    assert.ok(out.summary.includes(poolSaid("gh-1")), out.summary.join("\n"));
    // The file read is the dry run's: the same job against the file on disk is refused by nothing.
    assert.deepEqual(JSON.parse(seen[0].readFileSync(f.paths.triggersPath, "utf8")).triggers[1].run.modelSelection.candidates, candidates);
    const today = await readTriggerSkew({ index: 1, waiting, triggersPath: f.paths.triggersPath, allowedModels: null, lookupJob: async () => ({ data: pooled("gh-1").data }) });
    assert.deepEqual(today.rows, []);
    assert.deepEqual(await f.service.apply(out, operator), { ok: true });
    const check = makeCheckModelSelectionPolicy({ triggersPath: f.paths.triggersPath, allowedModels: null });
    assert.deepEqual(check(pooled("gh-1").data, { queueJobId: "gh-1" }), { refused: "model-selection-policy-changed" }, "the worker's own answer, on the written file");
  }
});

test("taking run.models off a pool where the deployment's list leaves a candidate out names the jobs in line, by that list as the worker reads it", async () => {
  // The planner reads PI_ALLOWED_MODELS from the deployment's .env (`readHostEnv`), and the fleet reader the same file (`workerAllowedModelsOf`).
  const { f } = poolFixture([pooled("gh-1")], { allowedModels: [HAIKU, OPUS], env: { PI_ALLOWED_MODELS: `${HAIKU},${OPUS}` } });
  const out = await f.service.preview(ask(f, { models: null }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.skew, { rows: [poolRow("gh-1")], incomplete: false });
  assert.ok(out.summary.includes(poolSaid("gh-1")), out.summary.join("\n"));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.deepEqual(makeCheckModelSelectionPolicy({ triggersPath: f.paths.triggersPath, allowedModels: [HAIKU, OPUS] })(pooled("gh-1").data, { queueJobId: "gh-1" }), { refused: "model-selection-policy-changed" });
});

test("a pool put in another order, its weights alone changed, or an edit that leaves the pool alone, refuses no job in line and says nothing of one", async () => {
  for (const change of [{ modelSelection: { strategy: "random", candidates: [SONNET, HAIKU] } }, { modelSelection: { strategy: "random", candidates: [HAIKU, SONNET], weights: { [HAIKU]: 3 } } }, { packages: false }]) {
    const { f } = poolFixture([pooled("gh-1")]);
    const out = await f.service.preview(ask(f, change), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.deepEqual(out.plan.skew, { rows: [], incomplete: false }, JSON.stringify(change));
    assert.ok(!out.summary.some((line) => line.includes("a host reading this file refuses")), out.summary.join("\n"));
    assert.deepEqual(await f.service.apply(out, operator), { ok: true });
    assert.deepEqual(makeCheckModelSelectionPolicy({ triggersPath: f.paths.triggersPath, allowedModels: null })(pooled("gh-1").data, { queueJobId: "gh-1" }), { ok: true });
  }
});

test("a job both checks refuse is named once, by the pool check, which the worker asks first", async () => {
  // The edit adds a cap the job lacks and changes its pool: the skew check alone would name it as trigger-skew (run.maxCostUsd).
  const { f } = poolFixture([pooled("gh-1")]);
  const out = await f.service.preview(ask(f, { maxCostUsd: "5", modelSelection: { strategy: "random", candidates: [HAIKU] } }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.skew, { rows: [poolRow("gh-1")], incomplete: false });
  assert.ok(out.summary.includes(poolSaid("gh-1")), out.summary.join("\n"));
  assert.ok(!out.summary.some((line) => line.includes("trigger-skew (run.")), out.summary.join("\n"));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.deepEqual(await makeCheckWaitSkew({ triggersPath: f.paths.triggersPath })(pooled("gh-1").data), { skewed: true, field: "maxCostUsd" }, "the skew check would refuse it too");
});

test("a schedule with a pool reads its jobs in line by its id, and names the ones its pool edit refuses", async () => {
  const pooledCron = { ...cron, run: { ...cron.run, models: [...POOL_LIST], modelSelection: POOL } };
  const job = { id: "cron-1", data: { kind: "local", folder: "/nowhere", flow: "tidy", task: "PRIVATE TASK", models: [...POOL_LIST], modelSelection: POOL, trigger: { id: "daily", pattern: cron.on.pattern } } };
  const { f } = poolFixture([job], { doc: { version: 6, triggers: [pooledCron, comment()] } });
  const out = await f.service.preview(ask(f, { modelSelection: { strategy: "random", candidates: [HAIKU] } }, 0), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.skew, { rows: [poolRow("cron-1")], incomplete: false });
  assert.ok(out.summary.includes(poolSaid("cron-1")), out.summary.join("\n"));
  assert.ok(out.summary.includes("A job already in line keeps what it was queued with and runs without this change, unless it is named below as refused. A running job is not touched."), out.summary.join("\n"));
  assert.doesNotMatch(JSON.stringify(out.plan.skew), /PRIVATE/);
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.deepEqual(makeCheckModelSelectionPolicy({ triggersPath: f.paths.triggersPath, allowedModels: null })(job.data, { queueJobId: "cron-1" }), { refused: "model-selection-policy-changed" });
});

test("a line not read whole names the pool refusal beside the skew one where the trigger has a pool, and only it on a schedule", async () => {
  const read = async () => ({ rows: [], incomplete: true });
  const forge = fixture({ doc: poolDoc(), deps: { readHosts: async () => ({ hosts: [] }), readSkew: read } });
  const forgeOut = await forge.service.preview(ask(forge, { packages: false }), operator);
  assert.ok(forgeOut.summary.includes("The jobs in line could not all be read, so any of them may also be refused as trigger-skew or model-selection-policy-changed."), forgeOut.summary.join("\n"));
  const pooledCron = { ...cron, run: { ...cron.run, models: [...POOL_LIST], modelSelection: POOL } };
  const schedule = fixture({ doc: { version: 6, triggers: [pooledCron, comment()] }, deps: { readHosts: async () => ({ hosts: [] }), readSkew: read } });
  const scheduleOut = await schedule.service.preview(ask(schedule, { packages: false }, 0), operator);
  assert.ok(scheduleOut.summary.includes("The jobs in line could not all be read, so any of them may also be refused as model-selection-policy-changed."), scheduleOut.summary.join("\n"));
  // No pool before or after: the sentence it said before, and a schedule reads nothing.
  const plain = fixture({ deps: { readSkew: read } });
  assert.ok((await plain.service.preview(ask(plain, { packages: false }), operator)).summary.includes("The jobs in line could not all be read, so any of them may also be refused as trigger-skew."));
});

test("a pool taken off names the jobs in line queued under it, on a forge trigger and on a schedule, and a line not read whole names the pool refusal", async () => {
  const refused = { refused: "model-selection-policy-changed" };
  // A forge trigger: the pool check refuses a job whose pool the entry no longer holds.
  const forge = poolFixture([pooled("gh-1")]);
  const out = await forge.f.service.preview(ask(forge.f, { modelSelection: null }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.skew, { rows: [poolRow("gh-1")], incomplete: false });
  assert.ok(out.summary.includes(poolSaid("gh-1")), out.summary.join("\n"));
  assert.deepEqual(await forge.f.service.apply(out, operator), { ok: true });
  assert.deepEqual(makeCheckModelSelectionPolicy({ triggersPath: forge.f.paths.triggersPath, allowedModels: null })(pooled("gh-1").data, { queueJobId: "gh-1" }), refused);
  // A schedule: only the pool it had before the change makes the preview read its jobs in line at all.
  const pooledCron = { ...cron, run: { ...cron.run, models: [...POOL_LIST], modelSelection: POOL } };
  const scheduleDoc = () => ({ version: 6, triggers: [pooledCron, comment()] });
  const job = { id: "cron-1", data: { kind: "local", folder: "/nowhere", flow: "tidy", task: "PRIVATE TASK", models: [...POOL_LIST], modelSelection: POOL, trigger: { id: "daily", pattern: cron.on.pattern } } };
  const schedule = poolFixture([job], { doc: scheduleDoc() });
  const scheduleOut = await schedule.f.service.preview(ask(schedule.f, { modelSelection: null }, 0), operator);
  assert.ok(scheduleOut.plan, JSON.stringify(scheduleOut));
  assert.deepEqual(scheduleOut.plan.skew, { rows: [poolRow("cron-1")], incomplete: false });
  assert.ok(scheduleOut.summary.includes(poolSaid("cron-1")), scheduleOut.summary.join("\n"));
  assert.ok(scheduleOut.summary.includes("A job already in line keeps what it was queued with and runs without this change, unless it is named below as refused. A running job is not touched."), scheduleOut.summary.join("\n"));
  assert.deepEqual(await schedule.f.service.apply(scheduleOut, operator), { ok: true });
  assert.deepEqual(makeCheckModelSelectionPolicy({ triggersPath: schedule.f.paths.triggersPath, allowedModels: null })(job.data, { queueJobId: "cron-1" }), refused);
  // A line not read whole, after the pool is taken off: the pool refusal is still one a job in it may meet.
  const read = async () => ({ rows: [], incomplete: true });
  for (const [doc, index, sentence] of [[poolDoc(), 1, "The jobs in line could not all be read, so any of them may also be refused as trigger-skew or model-selection-policy-changed."], [scheduleDoc(), 0, "The jobs in line could not all be read, so any of them may also be refused as model-selection-policy-changed."]]) {
    const g = fixture({ doc, deps: { readHosts: async () => ({ hosts: [] }), readSkew: read } });
    const said = await g.service.preview(ask(g, { modelSelection: null }, index), operator);
    assert.ok(said.plan, JSON.stringify(said));
    assert.ok(said.summary.includes(sentence), said.summary.join("\n"));
  }
});

// ---- the question check (issue #1140) ---------------------------------------------------------------------------------

const asker = (run = {}) => ({ on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review", awaitInput: true, ...run } });
const askerDoc = (run = {}) => ({ version: TRIGGERS_FILE_VERSION, triggers: [cron, comment(), asker(run)] });
const QID = "c".repeat(64);
const CONTINUATION = "gh-question-cccccccccccc-1";
/** A question store's three reads: the record `QID`, answered with the continuation `CONTINUATION`, and an item's open questions. */
const questionStore = ({ digest = entryQuestionDigest(asker()), open = [] } = {}) => ({
  read: async (id) => ({ ok: true, record: id === QID ? { id: QID, state: "answered", mode: "fresh", options: "approve-decline", generation: 1, askedAt: NOW, openedAt: NOW, triggerIndex: 2, configDigest: digest, answer: { decisionId: "gh-c-answer", continuation: CONTINUATION } } : null }),
  answeredBy: async () => ({ ok: true, record: null }),
  openOnItem: async () => ({ ok: true, records: open }),
});
const continued = { id: CONTINUATION, timestamp: NOW, data: { kind: "github", repo: "acme/web", target: { type: "pull_request", number: 7 }, flow: "review", awaitInput: true, trigger: { deliveryId: "question-cccccccccccc-1", matched: { index: 2, type: "pull_request" } }, questionContinuation: { id: QID, generation: 1 } } };
/** The real read on whatever file the planner hands it, over the question store, and the open questions the edit withdraws. */
function questionFixture(jobs, { doc = askerDoc(), store = questionStore(), asked = async () => ({ count: 0, complete: true }), deps = {} } = {}) {
  const calls = [];
  const waiting = { rows: jobs.map((job) => ({ jobId: job.id, queue: "pi-jobs" })) };
  const f = fixture({ doc, deps: { readHosts: async () => ({ hosts: [] }), readSkew: (index, dry) => readTriggerSkew({ index, waiting, triggersPath: f.paths.triggersPath, fs: dry, allowedModels: null, questionStore: store, lookupJob: async (_q, id) => jobs.find((job) => job.id === id) }), readQuestionsAsked: async (...args) => { calls.push(args); return asked(...args); }, ...deps } });
  return { f, calls };
}
const WITHDRAWS_TWO = "This change withdraws 2 open questions this trigger asked, each at its next check; each item gets a comment saying so.";

test("a flow edit on a trigger that asks names its continuation in line by the question check's reason, and the open questions it withdraws", async () => {
  const { f, calls } = questionFixture([continued], { asked: async () => ({ count: 2, complete: true }) });
  const out = await f.service.preview(ask(f, { flow: "triage" }, 2), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.skew, { rows: [{ jobId: CONTINUATION, queue: "pi-jobs", reason: "question-policy-changed" }], incomplete: false });
  assert.ok(out.summary.includes(`With this change, a host reading this file refuses 1 of this trigger's jobs in line, before it spends: ${CONTINUATION} as question-policy-changed (the trigger that asked its question).`), out.summary.join("\n"));
  assert.ok(out.summary.includes(WITHDRAWS_TWO), out.summary.join("\n"));
  // Asked of the trigger and the digest its questions hold now, which the edit moves.
  assert.deepEqual(calls, [[2, entryQuestionDigest(asker())]]);
  // The worker's own gates on the file the Confirm writes say the same.
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.deepEqual(await makePickupFileGates({ triggersPath: f.paths.triggersPath, allowedModels: null, questionStore: questionStore(), now: () => NOW })(continued.data, { queueJobId: CONTINUATION, queuedAt: NOW }), { refused: "question-policy-changed", gate: "question" });
});

test("an answer the question check binds is no row, where the skew check alone would have named it for a field the edit adds", async () => {
  const open = [{ id: QID, state: "open", mode: "fresh", options: "approve-decline", generation: 1, askedAt: NOW - 60_000, openedAt: NOW - 60_000, kind: "github", repo: "acme/web", target: { type: "pull_request", number: 7 }, triggerIndex: 2, configDigest: entryQuestionDigest(asker()) }];
  const answer = { id: "gh-c-1", timestamp: NOW, data: { kind: "github", repo: "acme/web", target: { type: "pull_request", number: 7 }, flow: "fix", trigger: { event: "issue_comment", deliveryId: "c-1", sender: { id: 42 }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } } };
  const { f } = questionFixture([answer], { store: questionStore({ open }) });
  const out = await f.service.preview(ask(f, { maxCostUsd: "2" }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.skew, { rows: [], incomplete: false });
  assert.ok(!out.summary.some((line) => line.includes("a host reading this file refuses")), out.summary.join("\n"));
  // The control: with no open question on the item the same comment is an ordinary job, which the skew check names.
  const plain = questionFixture([answer]);
  const plainOut = await plain.f.service.preview(ask(plain.f, { maxCostUsd: "2" }), operator);
  assert.deepEqual(plainOut.plan.skew.rows, [{ jobId: "gh-c-1", queue: "pi-jobs", field: "maxCostUsd" }]);
});

test("the open questions an edit withdraws are a count, a floor, or not known, and nothing where the edit moves no question's digest", async () => {
  const said = async (asked, change = { flow: "triage" }, index = 2) => {
    const { f, calls } = questionFixture([], { asked, deps: { jobsReadMs: 5 } });
    const out = await f.service.preview(ask(f, change, index), operator);
    assert.ok(out.plan, JSON.stringify(out));
    return { lines: out.summary.filter((line) => /open question/.test(line)), calls };
  };
  assert.deepEqual((await said(async () => ({ count: 1, complete: true }))).lines, ["This change withdraws 1 open question this trigger asked, at its next check; each item gets a comment saying so."]);
  assert.deepEqual((await said(async () => ({ count: 0, complete: true }))).lines, []);
  assert.deepEqual((await said(async () => ({ count: 3, complete: false }))).lines, ["This change withdraws at least 3 open questions this trigger asked, each at its next check; each item gets a comment saying so."]);
  assert.deepEqual((await said(async () => ({ count: 0, complete: false }))).lines, ["Not every open question could be read, so this change may withdraw some that this trigger asked: any it does is withdrawn at its next check, with a comment on its item."]);
  const unknown = "The open questions could not be read, so whether this change withdraws any that this trigger asked is not known: any it does is withdrawn at its next check, with a comment on its item.";
  for (const asked of [async () => ({ unreachable: true }), async () => { throw new Error("down"); }, async () => null, () => new Promise(() => {}), async () => ({ count: -1, complete: true })]) assert.deepEqual((await said(asked)).lines, [unknown]);
  // A cap moves no question's digest, and a flow edit of a trigger that asks nothing has no question to withdraw: nothing is read.
  for (const [change, index] of [[{ maxCostUsd: "2" }, 2], [{ flow: "triage" }, 1]]) {
    const { lines, calls } = await said(async () => ({ count: 2, complete: true }), change, index);
    assert.deepEqual([lines, calls], [[], []], JSON.stringify(change));
  }
});

test("a line not read whole names the question refusal where the trigger asks in fresh mode before or after the change", async () => {
  const read = async () => ({ rows: [], incomplete: true });
  const cut = (reasons) => `The jobs in line could not all be read, so any of them may also be refused as ${reasons}.`;
  for (const [doc, change, index, reasons] of [
    [askerDoc(), { packages: false }, 2, "trigger-skew or question-policy-changed"],
    [askerDoc({ models: [...POOL_LIST], modelSelection: POOL }), { packages: false }, 2, "trigger-skew, model-selection-policy-changed or question-policy-changed"],
    // Resume mode asks too, but its answer resumes the asking run: no continuation is queued for the question check.
    [askerDoc({ resume: true }), { packages: false }, 2, "trigger-skew"],
    [{ version: TRIGGERS_FILE_VERSION, triggers: [cron, comment()] }, { packages: false }, 1, "trigger-skew"],
  ]) {
    const f = fixture({ doc, deps: { readHosts: async () => ({ hosts: [] }), readSkew: read } });
    const out = await f.service.preview(ask(f, change, index), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.ok(out.summary.includes(cut(reasons)), out.summary.join("\n"));
  }
});

// ---- the approval, one-shot, merge and private endpoint checks (issue #1141) ---------------------------------------------

const gatedRule = (run = {}) => ({ on: { type: "label", any: ["pi:gate"] }, run: { kind: "github", flow: "deploy", resume: true, gates: ["deploy:staging"], maxCostUsd: "1", ...run } });
const gatedDoc = (run = {}) => ({ version: TRIGGERS_FILE_VERSION, triggers: [cron, comment(), gatedRule(run)] });

test("each check's refusal is named by the worker's reason and why, in one sentence", async () => {
  const rows = [["gh-1", "approval-policy-changed"], ["gh-2", "once-already-spent"], ["gh-3", "merge-policy-changed"], ["gh-4", "private-endpoint-withdrawn"]].map(([jobId, reason]) => ({ jobId, queue: "pi-jobs", reason }));
  const f = fixture({ deps: { readSkew: async () => ({ rows, incomplete: false }) } });
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  assert.ok(out.summary.includes("With this change, a host reading this file refuses 4 of this trigger's jobs in line, before they spend: gh-1 as approval-policy-changed (its approval policy), gh-2 as once-already-spent (a one-shot already spent), gh-3 as merge-policy-changed (its merge permission), gh-4 as private-endpoint-withdrawn (its private endpoints)."), out.summary.join("\n"));
});

test("a cap edit of a gated trigger counts the parked approvals it cancels, asked of the proposed file", async () => {
  const calls = [];
  let triggersPath = null;
  const said = async (answer, change = { maxCostUsd: "2" }, doc = gatedDoc()) => {
    const f = fixture({ doc, deps: { readHosts: async () => ({ hosts: [] }), jobsReadMs: 5, readParkedApprovals: (...args) => { calls.push(args); return typeof answer === "function" ? answer() : answer; } } });
    triggersPath = f.paths.triggersPath;
    const out = await f.service.preview(ask(f, change, 2), operator);
    assert.ok(out.plan, JSON.stringify(out));
    return out.summary.filter((line) => /parked approval/.test(line));
  };
  assert.deepEqual(await said({ count: 1, complete: true }), ["This change cancels 1 parked approval of this trigger when it is answered or reaches its deadline."]);
  assert.equal(calls[0][0], 2);
  assert.equal(JSON.parse(calls[0][1].readFileSync(triggersPath, "utf8")).triggers[2].run.maxCostUsd, "2", "the dry run's file, with the change");
  assert.deepEqual(await said({ count: 3, complete: true }), ["This change cancels 3 parked approvals of this trigger, each when it is answered or reaches its deadline."]);
  assert.deepEqual(await said({ count: 3, complete: false }), ["This change cancels at least 3 parked approvals of this trigger, each when it is answered or reaches its deadline."]);
  assert.deepEqual(await said({ count: 0, complete: true }), []);
  assert.deepEqual(await said({ count: 0, complete: false }), ["Not every parked approval could be read, so this change may cancel some of this trigger's: any it does is cancelled when it is answered or reaches its deadline."]);
  const unknown = "The parked approvals could not be read, so whether this change cancels any of this trigger's is not known: any it does is cancelled when it is answered or reaches its deadline.";
  for (const answer of [{ unreachable: true }, () => { throw new Error("down"); }, null, () => new Promise(() => {}), { count: 1.5, complete: true }]) assert.deepEqual(await said(answer), [unknown], JSON.stringify(answer));
  // A trigger whose approvals carry no deadline is counted off the parked runs the console read: the sentence says so.
  const unseen = "Its approvals have no deadline, so any parked under its current policy before those runs is not seen here, and this change cancels it when it is answered.";
  assert.deepEqual(await said({ count: 1, complete: false, kept: true }), [`This change cancels at least 1 parked approval of this trigger, when it is answered: the ones the parked runs this console read name. ${unseen}`]);
  assert.deepEqual(await said({ count: 2, complete: false, kept: true }), [`This change cancels at least 2 parked approvals of this trigger, each when answered: the ones the parked runs this console read name. ${unseen}`]);
  assert.deepEqual(await said({ count: 0, complete: false, kept: true }), [`The parked runs this console read name no parked approval of this trigger that this change cancels. ${unseen}`]);
  // A model is not in the approval digest, and a trigger with no gates parks no approval: neither is read.
  calls.length = 0;
  assert.deepEqual(await said({ count: 2, complete: true }, { flow: "review" }), []);
  assert.deepEqual(await said({ count: 2, complete: true }, { maxCostUsd: "2" }, { version: TRIGGERS_FILE_VERSION, triggers: [cron, comment(), { ...gatedRule(), run: { kind: "github", flow: "deploy", maxCostUsd: "1" } }] }), []);
  assert.deepEqual(calls, []);
});

test("the jobs in line and the parked approvals are read at once, each within its own bound", async () => {
  // Each read answers only once the other has been asked: one after the other, the first would wait out its bound.
  let release;
  const both = new Promise((resolve) => { release = resolve; });
  let asked = 0;
  const answering = (answer) => async () => { asked += 1; if (asked === 2) release(); await both; return answer; };
  const f = fixture({ doc: gatedDoc(), deps: { readHosts: async () => ({ hosts: [] }), jobsReadMs: 200, readSkew: answering({ rows: [{ jobId: "gh-1", queue: "pi-jobs", reason: "approval-policy-changed" }], incomplete: false }), readParkedApprovals: answering({ count: 1, complete: true }) } });
  const out = await f.service.preview(ask(f, { maxCostUsd: "2" }, 2), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.skew, { rows: [{ jobId: "gh-1", queue: "pi-jobs", reason: "approval-policy-changed" }], incomplete: false });
  assert.ok(out.summary.includes("This change cancels 1 parked approval of this trigger when it is answered or reaches its deadline."), out.summary.join("\n"));
});

test("a line not read whole names each check that reads what this trigger declares: gates, a one-shot, merge permission, private endpoints", async () => {
  const read = async () => ({ rows: [], incomplete: true });
  const cut = (reasons) => `The jobs in line could not all be read, so any of them may also be refused as ${reasons}.`;
  const rule = (on, run) => ({ on, run: { kind: "github", flow: "fix", ...run } });
  for (const [entry, reasons] of [
    [gatedRule(), "trigger-skew or approval-policy-changed"],
    [rule({ type: "issue", action: ["closed"], number: 42, once: true }, {}), "trigger-skew or once-already-spent"],
    [rule({ type: "label", any: ["pi:merge"] }, { mayMerge: true }), "trigger-skew or merge-policy-changed"],
    [rule({ type: "label", any: ["pi:hil"] }, { privateEndpoints: ["dev-board"] }), "trigger-skew or private-endpoint-withdrawn"],
  ]) {
    const f = fixture({ doc: { version: TRIGGERS_FILE_VERSION, triggers: [cron, comment(), entry] }, deps: { readHosts: async () => ({ hosts: [] }), readSkew: read } });
    const out = await f.service.preview(ask(f, { packages: false }, 2), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.ok(out.summary.includes(cut(reasons)), out.summary.join("\n"));
  }
});

// ---- each host's release ----------------------------------------------------------------------------------------------

// ---- the version gate, on this build's own tables (#800): run.excludeExtensions and run.excludeExtensionTools make a file need version 2

const narrowed = comment({ excludeExtensions: ["pi-lint"], excludeExtensionTools: ["lint_run"] });
const needingTwo = { version: 2, triggers: [cron, narrowed] };
const reads = (name, version = "2") => ({ name, triggersVersion: version, jobDataVersion: "3" });

test("this build's own tables: an edit beside a real version 2 field reads the live hosts, and goes through when each reads it", async () => {
  const f = fixture({ doc: needingTwo, deps: { readHosts: async () => ({ hosts: [reads("mini1")] }) } });
  const out = await f.service.preview(ask(f, { flow: "review" }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.need, { triggersVersion: 2, jobDataVersion: 3 }, "the file's own fields need it, whichever field this edit touches");
  assert.ok(out.summary.includes("mini1 reads what this change needs."), JSON.stringify(out.summary));
  // The edit's own part goes through planTriggerEditCore, which reads with this build's constant: at 2 a version 2 file is one it reads, and it keeps both keys.
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  const after = JSON.parse(f.read());
  assert.equal(after.version, 2);
  assert.deepEqual([after.triggers[1].run.flow, after.triggers[1].run.excludeExtensions, after.triggers[1].run.excludeExtensionTools], ["review", ["pi-lint"], ["lint_run"]]);
});

test("this build's own tables: a live host that reads less, or says nothing, refuses a file that needs version 2, with nothing written", async () => {
  const f = fixture({ doc: needingTwo, deps: { readHosts: async () => ({ hosts: [reads("mini1"), reads("mini2", "1"), { name: "old" }] }) } });
  const before = f.read();
  const refused = await f.service.preview(ask(f, { flow: "review" }), operator);
  assert.equal(refused.status, 409);
  assert.match(refused.refusal, /This change needs the triggers file at version 2/);
  assert.match(refused.refusal, /mini2 reads less/);
  assert.match(refused.refusal, /old/);
  assert.equal(f.read(), before);
  const unread = fixture({ doc: needingTwo, deps: { readHosts: async () => { throw new Error("valkey down"); } } });
  assert.match((await unread.service.preview(ask(unread, { flow: "review" }), operator)).refusal, /could not be read/);
});

test("this build's own tables: a file above what it reads is refused, and an edit that needs nothing reads no host", async () => {
  const f = fixture({ doc: { version: TRIGGERS_FILE_VERSION + 1, triggers: [cron, comment()] }, deps: { readHosts: async () => assert.fail("no host is read") } });
  const out = await f.service.preview(ask(f, { flow: "review" }), operator);
  assert.equal(out.status, 409);
  assert.match(out.refusal, new RegExp(`written by a newer pi-dispatch \\(version ${TRIGGERS_FILE_VERSION + 1}; this build understands ${TRIGGERS_FILE_VERSION}\\)`));
  const plain = fixture({ deps: { readHosts: async () => assert.fail("no host is read while the need is 1") } });
  const fine = await plain.service.preview(ask(plain, { flow: "review" }), operator);
  assert.deepEqual(fine.plan.need, { triggersVersion: 1, jobDataVersion: 1 });
});

const tables = { triggers: { supported: 2, runTable: { packages: 2 } }, jobData: { table: {} } };
const jobTables = { triggers: {}, jobData: { table: { mcp: 2 } } };

test("while the need is 1 nothing reads a host, and a registry that cannot answer refuses nothing", async () => {
  let reads = 0;
  const f = fixture({ deps: { readHosts: async () => { reads++; throw new Error("down"); } } });
  const out = await f.service.preview(ask(f, { packages: false, mcp: ["docs"], excludeTools: ["bash"], flow: "review", maxCostUsd: "1", provider: "anthropic", model: "claude-haiku-4-5", models: [HAIKU], fallbackModels: [HAIKU] }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.need, { triggersVersion: 1, jobDataVersion: 1 }, "every field but the two exclusions is version 1");
  assert.equal(reads, 0);
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.equal(reads, 0);
  assert.equal(JSON.parse(f.read()).version, undefined);
  assert.ok(!out.summary.some((line) => /Stamps the file|reads what this change needs|each read what/.test(line)));
});

const host = (name, triggersVersion, jobDataVersion = 1) => ({ name, ...(triggersVersion === undefined ? {} : { triggersVersion }), ...(jobDataVersion === undefined ? {} : { jobDataVersion }) });

test("a proposed file needing version 2 refuses a host on a lower version, naming it and what it would do", async () => {
  const f = fixture({ deps: { versionTables: tables, readHosts: async () => ({ hosts: [host("mini1", "2"), host("mini2", "1")] }) } });
  const before = f.read();
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  assert.equal(out.refusal, "This change needs the triggers file at version 2. mini2 reads less, and would hold every job this file touches. Upgrade that host first.");
  assert.equal(out.status, 409);
  assert.equal(f.read(), before);
});

test("a host that publishes no version refuses too: it would drop the key and run the job wider", async () => {
  for (const missing of [undefined, null, ""]) {
    const f = fixture({ deps: { versionTables: tables, readHosts: async () => ({ hosts: [host("mini1", "2"), { name: "old1", jobDataVersion: "2", triggersVersion: missing }, { name: "old2" }] }) } });
    const out = await f.service.preview(ask(f, { packages: false }), operator);
    assert.equal(out.refusal, "This change needs the triggers file at version 2. old1 and old2 publish no version, and would drop what they do not know, which can run a job wider on a clean record. Upgrade those hosts first.", String(missing));
  }
  const both = fixture({ deps: { versionTables: tables, readHosts: async () => ({ hosts: [host("a", "1"), { name: "b" }] }) } });
  assert.equal((await both.service.preview(ask(both, { packages: false }), operator)).refusal, "This change needs the triggers file at version 2. a reads less, and would hold every job this file touches; b publishes no version, and would drop what it does not know, which can run a job wider on a clean record. Upgrade those hosts first.");
  const junk = fixture({ deps: { versionTables: tables, readHosts: async () => ({ hosts: [host("a", "banana")] }) } });
  assert.match((await junk.service.preview(ask(junk, { packages: false }), operator)).refusal, /a reads less/);
});

test("an unreadable registry refuses, since unknown is not every host", async () => {
  for (const readHosts of [async () => ({ unreachable: "timed out" }), async () => { throw new Error("down"); }, async () => null, async () => ({})]) {
    const f = fixture({ deps: { versionTables: tables, readHosts } });
    const out = await f.service.preview(ask(f, { packages: false }), operator);
    assert.equal(out.refusal, "The live hosts could not be read, so nothing says each reads what this change needs. Nothing was written; try again.");
    assert.equal(out.status, 503);
  }
  const unwired = fixture({ deps: { versionTables: tables } });
  assert.equal((await unwired.service.preview(ask(unwired, { packages: false }), operator)).status, 503, "wired to nothing fails closed");
  // Issue #1062: a listing whose rows were not all read in time is unknown too: a host whose row was not read may
  // read less.
  const partial = fixture({ deps: { versionTables: tables, readHosts: async () => ({ hosts: [host("a", "2")], incomplete: "1 of 2 host rows not read" }) } });
  const cut = await partial.service.preview(ask(partial, { packages: false }), operator);
  assert.deepEqual([cut.refusal, cut.status], ["Not every live host could be read (1 of 2 host rows not read), so nothing says each reads what this change needs. Nothing was written; try again.", 503]);
  // Issue #1036: a row Valkey answers with an error is named by its key and the reply's code, and what the refusal
  // tells a person is the code's class's. Through the real registry read, over a client that answers that row's read
  // with each kind of reply. A key of another type and a permission last, so each is a conflict that says what to put
  // right first and never to try again; a Valkey that could not serve the read then is a read to repeat; any other
  // code is said as it is.
  const reply = (message) => Promise.reject(Object.assign(new Error(message), { name: "ReplyError" }));
  const client = { on() {}, disconnect() {}, smembers: async () => ["a", "hostw"], hgetall: (key) => (key === "host:h:hostw" ? reply("WRONGTYPE Operation against a key holding the wrong kind of value") : Promise.resolve({ name: "a", triggersVersion: "2", jobDataVersion: "1" })) };
  const gateOver = async (c, opts = {}) => {
    const f = fixture({ deps: { versionTables: tables, readHosts: () => readHosts({ url: "redis://127.0.0.1:1", redisFn: () => c, ...opts }) } });
    const out = await f.service.preview(ask(f, { packages: false }), operator);
    return [out.refusal, out.status];
  };
  const rowAnswers = (message) => ({ ...client, hgetall: (key) => (key === "host:h:hostw" ? reply(message) : client.hgetall(key)) });
  assert.deepEqual(await gateOver(client), ["Not every live host could be read: Valkey answers host:h:hostw with WRONGTYPE. Remove or repair that key first. Nothing was written.", 409]);
  assert.deepEqual(await gateOver(rowAnswers("NOPERM this user has no permissions to run the 'hgetall' command")), ["Not every live host could be read: Valkey answers host:h:hostw with NOPERM. Fix this Valkey user's ACL first. Nothing was written.", 409]);
  assert.deepEqual(await gateOver(rowAnswers("BUSY Valkey is busy running a script. You can only call SCRIPT KILL or SHUTDOWN NOSAVE.")), ["Not every live host could be read: Valkey answers host:h:hostw with BUSY. Nothing was written; try again.", 503]);
  assert.deepEqual(await gateOver(rowAnswers("ERR something this table does not name")), ["Not every live host could be read: Valkey answers host:h:hostw with ERR. Nothing was written.", 503]);
  // Two rows, one that passes and one that lasts: the one that needs a hand is the one named.
  const two = { ...client, smembers: async () => ["a", "busy1", "hostw"], hgetall: (key) => (key === "host:h:busy1" ? reply("LOADING Valkey is loading the dataset in memory") : client.hgetall(key)) };
  assert.deepEqual(await gateOver(two), ["Not every live host could be read: Valkey answers host:h:hostw with WRONGTYPE. Remove or repair that key first. Nothing was written.", 409]);
  // The index itself answered with an error (it said "try again" for every one): the same classes, of `host:live`.
  const indexAnswers = (message) => ({ ...client, smembers: () => reply(message) });
  assert.deepEqual(await gateOver(indexAnswers("WRONGTYPE Operation against a key holding the wrong kind of value")), ["The live hosts could not be read: Valkey answers host:live with WRONGTYPE. Remove or repair that key first. Nothing was written.", 409]);
  assert.deepEqual(await gateOver(indexAnswers("NOAUTH Authentication required.")), ["The live hosts could not be read: Valkey answers host:live with NOAUTH. Fix the Valkey user and password first. Nothing was written.", 409]);
  assert.deepEqual(await gateOver(indexAnswers("LOADING Valkey is loading the dataset in memory")), ["The live hosts could not be read: Valkey answers host:live with LOADING. Nothing was written; try again.", 503]);
  // An audit row keeps 200 code points of a refusal, and the sentence this replaced had 339: its remedy was what the
  // row lost. With the longest name a worker can have and the longest code, each refusal fits whole.
  const long = `h${"x".repeat(63)}`;
  const longest = (message) => ({ ...client, smembers: async () => ["a", long], hgetall: (key) => (key === `host:h:${long}` ? reply(message) : client.hgetall(key)) });
  for (const message of ["WRONGTYPE x", "WRONGPASS x", "CLUSTERDOWN x", `${"E".repeat(32)} x`]) {
    const [refusal] = await gateOver(longest(message));
    assert.ok([...refusal].length <= CONSOLE_AUDIT_FIELD_MAX && refusal.includes(`host:h:${long}`) && refusal.endsWith("."), `${[...refusal].length}: ${refusal}`);
  }
  // The same row answering nothing in time is a read to repeat, as before.
  const silent = { ...client, hgetall: (key) => (key === "host:h:hostw" ? new Promise(() => {}) : client.hgetall(key)) };
  assert.deepEqual(await gateOver(silent, { timeoutMs: 300 }), ["Not every live host could be read (1 of 2 host rows not read), so nothing says each reads what this change needs. Nothing was written; try again.", 503]);
});

test("every host at or above the need passes, with the stamp said out loud and written", async () => {
  const f = fixture({ deps: { versionTables: tables, readHosts: async () => ({ hosts: [host("mini1", "2"), host("mini2", 3), host("build3", "2")] }) } });
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.need, { triggersVersion: 2, jobDataVersion: 1 });
  assert.ok(out.summary.includes("Stamps the file version 2: a host from before 5.0.0 ignores that and runs this trigger's jobs wider, and a later host that reads less waits on every trigger's jobs."));
  assert.ok(out.summary.includes("build3, mini1 and mini2 each read what this change needs."));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.equal(JSON.parse(f.read()).version, 2);
});

test("a file already at the version is not stamped again, and still needs each host to read it", async () => {
  const f = fixture({ doc: { version: 2, triggers: [cron, comment({ packages: false })] }, deps: { versionTables: tables, readHosts: async () => ({ hosts: [host("one", "2")] }) } });
  const out = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.ok(!out.summary.some((line) => line.startsWith("Stamps the file")));
  assert.ok(out.summary.includes("one reads what this change needs."));
  const older = fixture({ doc: { version: 2, triggers: [cron, comment({ packages: false })] }, deps: { versionTables: tables, readHosts: async () => ({ hosts: [host("one", "1")] }) } });
  assert.match((await older.service.preview(ask(older, { mcp: ["docs"] }), operator)).refusal, /one reads less/);
});

test("no live host passes and says none could be checked", async () => {
  const f = fixture({ deps: { versionTables: tables, readHosts: async () => ({ hosts: [{ noName: true }] }) } });
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  assert.ok(out.plan);
  assert.ok(out.summary.includes("No host is live right now, so no host's release could be checked."));
});

test("the job data's own need is judged by its own field, beside or without the file's", async () => {
  const f = fixture({ deps: { versionTables: jobTables, readHosts: async () => ({ hosts: [host("a", "1", "1")] }) } });
  const out = await f.service.preview(ask(f, { mcp: ["docs"] }), operator);
  assert.equal(out.refusal, "This change needs the job data at version 2. a reads less, and would hold every job this file touches. Upgrade that host first.");
  const fine = fixture({ deps: { versionTables: jobTables, readHosts: async () => ({ hosts: [host("a", "1", "2")] }) } });
  assert.ok((await fine.service.preview(ask(fine, { mcp: ["docs"] }), operator)).plan);
  const two = fixture({ deps: { versionTables: { triggers: { supported: 2, runTable: { mcp: 2 } }, jobData: { table: { mcp: 2 } } }, readHosts: async () => ({ hosts: [host("a", "1", "1")] }) } });
  assert.match((await two.service.preview(ask(two, { mcp: ["docs"] }), operator)).refusal, /^This change needs the triggers file at version 2 and the job data at version 2\./);
});

test("a run key the loader drops reaches no job, so it needs no version, as doctor counts it", async () => {
  // `packageCanary` is a real row of the job data's own table, and a trigger cannot set it: the loader keeps no such key.
  let reads = 0;
  const f = fixture({ run: { packageCanary: { name: "x", version: "1.0.0" } }, deps: { readHosts: async () => { reads++; return { hosts: [] }; } } });
  const out = await f.service.preview(ask(f, { flow: "review" }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.need, { triggersVersion: 1, jobDataVersion: 1 });
  assert.equal(reads, 0);
});

test("the Confirm asks the hosts again: one that left the fleet's release after the preview stops the write", async () => {
  let hosts = [host("a", "2")];
  const f = fixture({ deps: { versionTables: tables, readHosts: async () => ({ hosts }) } });
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  assert.ok(out.plan);
  hosts = [host("a", "2"), host("b", "1")];
  const before = f.read();
  assert.match((await f.service.apply(out, operator)).invalid, /b reads less/);
  assert.equal(f.read(), before);
});

// ---- authority --------------------------------------------------------------------------------------------------------

test("a person at the operator console alone: refused at the preview and at the apply, before any file is read", async () => {
  const f = fixture();
  const out = await f.service.preview(ask(f, { packages: false }), operator);
  const before = f.read();
  const noRead = { readFileSync() { assert.fail("private read"); }, lstatSync() { assert.fail("private read"); } };
  const service = createTriggerEnvironmentActions({ paths: f.paths, fs: noRead, now: () => NOW });
  for (const ctx of [undefined, {}, { surface: "tool", role: "operator" }, { surface: "console", role: "viewer" }, { surface: "console", role: "agent" }, { surface: "api", role: "operator" }, { surface: "console" }]) {
    assert.deepEqual(await service.preview(ask(f, { packages: false }), ctx), { refusal: "Only a person in the operator console can change what a trigger's jobs get.", status: 403 }, JSON.stringify(ctx));
    assert.deepEqual(await service.apply(out, ctx), { invalid: "Only a person in the operator console can change what a trigger's jobs get." }, JSON.stringify(ctx));
  }
  assert.equal(f.read(), before);
});

test("random mode previews removal of a fixed primary and fallback order, confirms, and undoes exactly", async () => {
  const f = fixture({ run: { provider: "anthropic", model: "claude-haiku-4-5", fallbackModels: [SONNET], models: [HAIKU, SONNET] }, deps: { readHosts: async () => ({ hosts: [] }) } });
  const before = f.read();
  const out = await f.service.preview(ask(f, { modelSelection: { strategy: "random", candidates: [HAIKU, SONNET] } }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.equal(f.read(), before, "preview writes nothing and chooses nothing");
  assert.ok(out.summary.join(" ").includes("one eligible model"));
  assert.ok(!out.summary.join(" ").includes("so its jobs use the deployment's"));
  const livePolicy = "Random jobs recheck this trigger's current pool and allowed-model list before starting. A changed pool or a candidate no longer allowed refuses the old queued policy.";
  assert.ok(out.summary.includes(livePolicy));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.deepEqual(f.entry().run.modelSelection, { strategy: "random", candidates: [HAIKU, SONNET] });
  for (const key of ["provider", "model", "fallbackModels"]) assert.ok(!Object.hasOwn(f.entry().run, key));
  assert.deepEqual(f.entry().run.models, [HAIKU, SONNET]);
  const undo = await f.service.preview(out.plan.inverse.body, operator);
  assert.ok(undo.plan, JSON.stringify(undo));
  assert.ok(undo.summary.includes(livePolicy), "leaving random mode also names the old queued jobs' live-policy check");
  assert.deepEqual(await f.service.apply(undo, operator), { ok: true });
  assert.equal(f.read(), before);
});

test("random candidate pool is person-only and invalid or off-list candidates refuse before confirmation", async () => {
  const f = fixture({ run: { models: [HAIKU] }, deps: { readHosts: async () => ({ hosts: [] }) } });
  const before = f.read();
  for (const candidates of [[], [HAIKU, HAIKU.toUpperCase()], ["role:planner"], [SONNET]]) {
    const out = await f.service.preview(ask(f, { modelSelection: { strategy: "random", candidates } }), operator);
    assert.ok(out.refusal, JSON.stringify(out));
  }
  for (const ctx of [{ surface: "tool", role: "operator" }, { surface: "console", role: "agent" }, { surface: "console", role: "viewer" }]) {
    assert.equal((await f.service.preview(ask(f, { modelSelection: { strategy: "random", candidates: [HAIKU] } }), ctx)).status, 403);
  }
  assert.equal(f.read(), before);
});


test("a random pool cannot grant its own authority when both allowed-model ceilings are absent", async () => {
  const f = fixture({ deps: { readHosts: async () => ({ hosts: [] }) } });
  const out = await f.service.preview(ask(f, { modelSelection: { strategy: "random", candidates: [HAIKU] } }), operator);
  assert.match(out.refusal, /random pool needs an explicit allowed-model list/);
  const allowed = await f.service.preview(ask(f, { modelSelection: { strategy: "random", candidates: [HAIKU] }, models: [HAIKU] }), operator);
  assert.ok(allowed.plan, JSON.stringify(allowed));
});

// ---- issue #996: a weighted pool through the card, and the version gate through the new value rules -------------------------

const WEIGHTED = Object.freeze({ strategy: "random", candidates: [HAIKU, SONNET, OPUS], weights: { [HAIKU]: 3, [OPUS]: 2 } });
const weightedDoc = () => ({ version: 12, triggers: [cron, comment({ models: [HAIKU, SONNET, OPUS], modelSelection: WEIGHTED })] });

test("a pool edit that keeps a weighted candidate needs the triggers file at 12 and the job data at 13, and a live host that reads less refuses it (#996)", async () => {
  // What the browser sends once OPUS is taken off: the candidates that stay, and the weight of the one weighted candidate that stays.
  const change = { modelSelection: { strategy: "random", candidates: [HAIKU, SONNET], weights: { [HAIKU]: 3 } } };
  for (const [hosts, refused] of [[[{ name: "old1", triggersVersion: "11", jobDataVersion: "12" }], /^This change needs the triggers file at version 12 and the job data at version 13\. old1 reads less, and would hold every job this file touches\. Upgrade that host first\.$/], [[{ name: "mini1", triggersVersion: "12", jobDataVersion: "12" }], /needs the triggers file at version 12 and the job data at version 13\. mini1 reads less/], [[{ name: "silent" }], /silent publishes no version/]]) {
    const f = fixture({ doc: weightedDoc(), deps: { readHosts: async () => ({ hosts }) } });
    const before = f.read();
    const out = await f.service.preview(ask(f, change), operator);
    assert.equal(out.status, 409, JSON.stringify(out));
    assert.match(out.refusal, refused);
    assert.equal(f.read(), before);
  }
  const f = fixture({ doc: weightedDoc(), deps: { readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion: "12", jobDataVersion: "13" }] }) } });
  const out = await f.service.preview(ask(f, change), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.need, { triggersVersion: 12, jobDataVersion: 13 });
  assert.ok(out.summary.includes(`Random selection: one eligible model from ${HAIKU}, ${SONNET}, weighted to these shares of the pool: ${HAIKU} 75%, ${SONNET} 25%, chosen once per new run. No primary or fallback order applies.`), JSON.stringify(out.summary));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  const after = JSON.parse(f.read());
  assert.equal(after.version, 12);
  assert.deepEqual(after.triggers[1].run.modelSelection, change.modelSelection);
});

test("a pool edit that takes off every weighted candidate drops the weights, and the file and its jobs need no more than before weights (#996)", async () => {
  const f = fixture({ doc: weightedDoc(), deps: { readHosts: async () => ({ hosts: [{ name: "old1", triggersVersion: "11", jobDataVersion: "12" }] }) } });
  const out = await f.service.preview(ask(f, { modelSelection: { strategy: "random", candidates: [SONNET] } }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.need, { triggersVersion: 6, jobDataVersion: 7 });
  assert.ok(out.summary.includes(`Random selection: one eligible model from ${SONNET}, chosen once per new run. No primary or fallback order applies.`), JSON.stringify(out.summary));
  assert.ok(out.summary.includes("The file no longer needs version 12, so this write takes the stamp off."), JSON.stringify(out.summary));
  assert.deepEqual(await f.service.apply(out, operator), { ok: true });
  assert.deepEqual(JSON.parse(f.read()).triggers[1].run.modelSelection, { strategy: "random", candidates: [SONNET] });
});

// ---- issue #1008: the subscription allowance on the card ----------------------------------------------------------------

/** A live host that reads the allowance: the triggers file at 11 and the job data at 12. */
const READS_ALLOWANCE = Object.freeze({ readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion: "11", jobDataVersion: "12" }] }) });

const ALLOWANCE_WORDS = [
  ["an allowance added", { resume: true }, { maxSubscriptionUsd: "12.50" }, ["Subscription allowance: $12.50 at list price, where this trigger set none."]],
  ["an allowance lowered", { maxSubscriptionUsd: "12.50" }, { maxSubscriptionUsd: "5" }, ["Subscription allowance: $12.50 to $5.00."]],
  ["an allowance raised is a widening", { maxSubscriptionUsd: "5" }, { maxSubscriptionUsd: "12.50" }, ["Subscription allowance: $5.00 to $12.50.", "This widens what each job's subscription calls may use: up to $12.50 at list price."]],
  ["an allowance removed is a widening: nothing stands behind it", { maxSubscriptionUsd: "5" }, { maxSubscriptionUsd: null }, ["Subscription allowance: $5.00 removed; its jobs' subscription calls have no dollar limit.", "This widens what each job's subscription calls may use: no allowance at all."]],
];
for (const [what, run, change, want] of ALLOWANCE_WORDS) {
  test(`in words, never an arrow: ${what} (#1008)`, async () => {
    const f = fixture({ doc: { version: 11, triggers: [cron, comment(run)] }, deps: READS_ALLOWANCE });
    const out = await f.service.preview(ask(f, change), operator);
    assert.ok(out.plan, JSON.stringify(out));
    assert.deepEqual(out.plan.changes.flatMap((c) => [c.line, ...(c.widening ? [c.widening] : [])]), want);
    assert.deepEqual(out.summary.slice(1, 1 + want.length), want, "the lines lead with the change, each widening beside it");
  });
}

test("the allowance is written as typed, the file stamped 11, and two spellings of one amount are no change (#1008)", async () => {
  const f = fixture({ doc: { version: 11, triggers: [cron, comment()] }, deps: READS_ALLOWANCE });
  await write(f, { maxSubscriptionUsd: "12.50" });
  assert.equal(f.entry().run.maxSubscriptionUsd, "12.50");
  assert.equal(JSON.parse(f.read()).version, 11);
  for (const sent of ["12.5", 12.5, "12.500000"]) assert.deepEqual(await f.service.preview(ask(f, { maxSubscriptionUsd: sent }), operator), { unchanged: "trigger row 2 already says this." }, JSON.stringify(sent));
  // A value the loader refuses is refused in its words, and nothing is written.
  const before = f.read();
  assert.match((await refusal(f, { maxSubscriptionUsd: "lots" })).refusal, /run\.maxSubscriptionUsd must be a dollar amount above 0/);
  assert.equal(f.read(), before);
});

test("a host that reads an older triggers file or job data refuses the allowance's edit before anything is written (#1008)", async () => {
  const f = fixture({ doc: { version: 11, triggers: [cron, comment()] }, deps: { readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion: "10", jobDataVersion: "11" }] }) } });
  const before = f.read();
  assert.match((await refusal(f, { maxSubscriptionUsd: "12.50" })).refusal, /^This change needs the triggers file at version 11 and the job data at version 12\. mini1 reads less/);
  assert.equal(f.read(), before);
});

test("issue #1309: raising a label trigger's job cap says what its follow-ups may then cost, and a trigger that keeps no session says nothing of them", async () => {
  const raised = async (run) => (await (async (f) => f.service.preview(ask(f, { maxCostUsd: "1.50" }), operator))(fixture({ doc: { triggers: [cron, { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", maxCostUsd: "1.00", ...run } }] } }))).summary?.join("\n") ?? "";
  const said = await raised({ resume: true });
  assert.match(said, /Its follow-ups, paid runs that start by themselves, may each cost up to \$1\.50 too, where it was \$1\.00: at most \$4\.50 for 3 rounds a task\./);
  assert.doesNotMatch(await raised({}), /follow-ups/);
});

// ---- issue #1359: the Edit tab's one form, and New automation (the WorkAutomationEdit card) -----------------------------------

test("issue #1610: the Edit tab sets its jobs' own size, says what it takes, refuses a bad one under its box, and gives it back to the project", async () => {
  const f = fixture({ deps: { readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion: "24", jobDataVersion: "28" }] }) } });
  const out = await write(f, { memory: "6144m", cpus: 2 });
  assert.deepEqual([f.entry().run.memory, f.entry().run.cpus], ["6g", 2], "in the file's one spelling");
  assert.equal(JSON.parse(f.read()).version, 24, "a release that cannot read it refuses the file instead of running at another size");
  assert.match(out.summary.join("\n"), /Memory a job: its project's to 6g\./);
  // The worker reads a size at pickup, so of all a trigger says it alone reaches the jobs in line.
  assert.match(out.summary.join("\n"), /The job size also counts for its jobs already in line: each takes it as it starts\./);
  assert.doesNotMatch(out.summary.join("\n"), /keeps what it was queued with|for the jobs they queue after that/);
  const more = await write(f, { memory: "10g" });
  assert.match(more.summary.join("\n"), /This takes more room: each of its jobs holds 10g of its machine while it runs, where it held 6g/);
  assert.equal(f.entry().run.cpus, 2, "what was not sent stays");
  const mixed = (await write(f, { memory: "8g", maxTurns: 9 })).summary.join("\n");
  assert.match(mixed, /The job size also counts for its jobs already in line/);
  assert.match(mixed, /for the jobs they queue after that\.\n.*\nApart from its size, a job already in line keeps what it was queued with/);
  for (const [change, field] of [[{ memory: "6 GB" }, "memory"], [{ memory: "" }, "memory"], [{ cpus: 0.1 }, "cpus"]]) assert.equal((await refusal(f, change)).field, field, JSON.stringify(change));
  await write(f, { memory: null, cpus: null });
  assert.ok(!Object.hasOwn(f.entry().run, "memory") && !Object.hasOwn(f.entry().run, "cpus"));
});

test("the Edit tab's one form names it, sets its venue, its turns and its run options in one preview, and Undo puts them back as they were", async () => {
  const f = fixture({ env: { PI_BACKENDS: "local,podman" } });
  const out = await write(f, { name: "Answer in comments", backend: "podman", maxTurns: 60, progress: true, steer: true });
  assert.equal(f.entry().name, "Answer in comments");
  assert.deepEqual(Object.keys(f.entry()), ["name", "on", "run"], "a name is written first, as the writer puts it");
  assert.deepEqual({ backend: f.entry().run.backend, maxTurns: f.entry().run.maxTurns, progress: f.entry().run.progress, steer: f.entry().run.steer }, { backend: "podman", maxTurns: 60, progress: true, steer: true });
  const said = out.summary.join("\n");
  for (const line of ["Called: Answer in comments, where it had no name.", "Venue: the deployment's to podman.", "Turns: the deployment's 30 to 60.", "Say its steps (run.progress): the deployment's to on.", "Take messages (run.steer): the deployment's to on."]) assert.ok(said.includes(line), line);
  assert.match(said, /This widens what a run may do: turns go from 30 to 60\./);
  // Undo, as the banner sends it: the name taken off again and every run key gone, in its place.
  const back = await f.service.preview(undoBody(out.plan.inverse), operator);
  assert.ok(back.plan, JSON.stringify(back));
  assert.deepEqual(await f.service.apply(back, operator), { ok: true });
  assert.equal(f.read(), text(f.original));
});

test("No limit on turns is a widening said on its own line, with what still stops a run, and an agent's proposal of it waits for a person", async () => {
  const f = fixture({ run: { maxTurns: 60 }, env: { PI_MAX_COST_USD: "10.00", PI_DAILY_CAP: "200", PI_DAILY_COST_USD: "25.00" }, deps: { readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion: "99", jobDataVersion: "99" }] }) } });
  const out = await write(f, { maxTurns: "none" });
  assert.equal(f.entry().run.maxTurns, "none");
  const said = out.summary.join("\n");
  assert.match(said, /Turns: 60 to no limit\./);
  assert.match(said, /This widens what a run may do: turns go from 60 to no limit\. Idle, a full plan, its limits and Stop still end one\./);
  assert.match(said, /Turns: no limit\. A run goes on until it is done, idle for 15 minutes, or stopped\. No stall limit and no time limit is set\./);
  assert.match(said, /No further run starts past the day's windows: 200 jobs, \$25\.00\./);
  assert.match(said, /an agent's proposal of No limit waits for a person/);
});

test("No limit on dollars lifts the automation's own cap and says the deployment's still applies", async () => {
  const f = fixture({ run: { maxCostUsd: "5.00" }, env: { PI_MAX_COST_USD: "10.00" }, deps: { readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion: "99", jobDataVersion: "99" }] }) } });
  const out = await f.service.preview(ask(f, { maxCostUsd: "none" }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.match(out.summary.join("\n"), /Dollars: no limit of its own\. The deployment's \$10\.00 a run still applies \(PI_MAX_COST_USD\)\./);
});

test("a refusal names the control it is about, and 0, a word it does not know and a venue not blessed here are refused before anything is written", async () => {
  const f = fixture({ env: { PI_BACKENDS: "local" } });
  for (const [change, field] of [[{ maxTurns: 0 }, "maxTurns"], [{ maxTurns: "unlimited" }, "maxTurns"], [{ maxTurns: -1 }, "maxTurns"], [{ backend: "podman" }, "backend"], [{ statusComment: "yes" }, "statusComment"], [{ name: "x".repeat(200) }, "name"]]) {
    const out = await refusal(f, change);
    assert.equal(out.field, field, JSON.stringify(change));
  }
  assert.equal((await refusal(f, { maxTurns: 0 })).refusal, "Refused: turns is a whole number of 1 or more, or No limit");
  // A schedule takes no status comment: the loader's own words, said under that switch.
  assert.equal((await refusal(f, { statusComment: true }, 0)).field, "statusComment");
  assert.equal(f.read(), text(f.original));
});

test("a page out of date is refused, whatever the Edit tab sends", async () => {
  const f = fixture();
  const out = await f.service.preview({ index: 1, pageDigest: "0".repeat(64), maxTurns: 40 }, operator);
  assert.equal(out.state, "changed");
  assert.match(out.refusal, /changed since the page drew it/);
});

/** Every host reads all this release writes: New automation's version gate passes. */
const CURRENT_HOSTS = { readHosts: async () => ({ hosts: [{ name: "mini1", triggersVersion: "99", jobDataVersion: "99" }] }) };

test("New automation: the form's fields go through the add tool's own planner, with its name and its limits a person's, and Undo deletes it", async () => {
  const f = fixture({ env: { PI_MAX_COST_USD: "10.00" }, deps: CURRENT_HOSTS });
  const body = { trigger: { kind: "label", forge: "github", labels: ["pi:fix-refund"], flow: "fix", name: "Fix refund issues", maxCostUsd: "$3.00", maxTurnsNone: true, progress: true } };
  const out = await f.service.add.preview(body, operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.deepEqual(out.plan.entry, { name: "Fix refund issues", on: { type: "label", any: ["pi:fix-refund"] }, run: { kind: "github", flow: "fix", maxTurns: "none", progress: true, secretBundle: false, maxCostUsd: "3.00" } });
  const said = out.summary.join("\n");
  assert.match(said, /1 automation added, as row 3: an issue labelled pi:fix-refund starts it\./);
  assert.match(said, /This widens what a run may do: turns go from 30 to no limit\./);
  assert.match(said, /Only a person lifts a limit/);
  assert.equal(out.widens, true, "the yellow Confirm");
  // The audit line once: the bar adds none of its own beside a line that starts with it.
  assert.equal(out.summary.filter((line) => /audited as/i.test(line)).length, 1);
  assert.match(said, /^Audited as trigger-add, with your name, and written to triggers\.json on this host\. Undo deletes it again\.$/m);
  assert.deepEqual(out.plan.inverse, { action: "automation-delete", body: { index: 2, pageDigest: triggerEntryDigest(out.plan.entry) } });
  assert.deepEqual(await f.service.add.apply(out, operator), { ok: true, automationRow: 3 }, "with the row its page has");
  assert.deepEqual(f.entry(2), out.plan.entry);
});

test("New automation refuses what the add tool refuses, under its field, and a person only", async () => {
  const f = fixture({ env: { PI_BACKENDS: "local" } });
  assert.equal((await f.service.add.preview({ trigger: { kind: "label", labels: ["pi:x"], flow: "fix", maxTurns: 0 } }, operator)).field, "maxTurns");
  assert.equal((await f.service.add.preview({ trigger: { kind: "label", labels: ["pi:x"], flow: "fix", backend: "podman" } }, operator)).refusal.includes("not blessed"), true);
  assert.equal((await f.service.add.preview({ trigger: { kind: "label", labels: ["pi:x"], flow: "fix" } }, { surface: "console", role: "agent" })).status, 403);
  assert.equal(f.read(), text(f.original));
});

test("lines pasted back, a Delete's, are previewed whole, each grant only a person sets said as a widening", async () => {
  const f = fixture({ deps: CURRENT_HOSTS });
  const entry = { name: "Fix frontend issues", on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix", resume: true, mayMerge: true, instructions: "Use pnpm." } };
  const out = await f.service.add.preview({ entry }, operator);
  assert.ok(out.plan, JSON.stringify(out));
  // Written opted out of its project's bundle, as the form's entry is: the lines do not name it.
  assert.deepEqual(out.plan.entry, { ...entry, run: { ...entry.run, secretBundle: false } });
  for (const key of ["resume", "instructions", "mayMerge"]) assert.ok(out.summary.includes(`This widens what its jobs may do: the lines set run.${key}, which only a person sets.`), key);
  assert.match(out.summary.join("\n"), /Pasted lines make it again with a new record/);
  const bad = await f.service.add.preview({ entry: { on: { type: "label" } } }, operator);
  assert.equal(bad.field, "entry");
  const refusedByLoader = await f.service.add.preview({ entry: { on: { type: "label", any: [] }, run: { kind: "github", flow: "x" } } }, operator);
  assert.ok(refusedByLoader.refusal, "the loader's own words");
});

// ---- New automation is judged as the Edit tab judges (issue #1359, the row's review) ------------------------------------------

const labelForm = (more = {}) => ({ trigger: { kind: "label", forge: "github", labels: ["pi:fix-refund"], flow: "fix", ...more } });
const labelLines = (run = {}) => ({ entry: { on: { type: "label", any: ["pi:fix-refund"] }, run: { kind: "github", flow: "fix", ...run } } });

test("New automation waits on a host that reads less, at the preview and at the Confirm, as the Edit tab does", async () => {
  const old = { readHosts: async () => ({ hosts: [{ name: "old1", triggersVersion: "5", jobDataVersion: "5" }] }) };
  const f = fixture({ deps: old });
  const out = await f.service.add.preview(labelForm({ maxTurnsNone: true }), operator);
  assert.equal(out.status, 409, JSON.stringify(out));
  assert.match(out.refusal, /old1 reads less/);
  // A Confirm whose hosts went older since its preview is refused too, and writes nothing.
  const fresh = fixture({ deps: { readHosts: async () => (fresh.older ? old.readHosts() : CURRENT_HOSTS.readHosts()) } });
  const previewed = await fresh.service.add.preview(labelForm({ maxTurnsNone: true }), operator);
  assert.ok(previewed.plan, JSON.stringify(previewed));
  fresh.older = true;
  assert.match((await fresh.service.add.apply(previewed, operator)).invalid, /old1 reads less/);
  assert.equal(fresh.read(), text(fresh.original));
});

test("New automation refuses a cap above the deployment's under its field, from the form and from pasted lines", async () => {
  const f = fixture({ env: { PI_MAX_COST_USD: "10.00" }, deps: CURRENT_HOSTS });
  const form = await f.service.add.preview(labelForm({ maxCostUsd: "500" }), operator);
  assert.equal(form.field, "maxCostUsd", JSON.stringify(form));
  assert.match(form.refusal, /can only lower the deployment's: \$500\.00 is above its \$10\.00/);
  const pasted = await f.service.add.preview(labelLines({ maxCostUsd: "500" }), operator);
  assert.equal(pasted.field, "entry");
  assert.match(pasted.refusal, /can only lower the deployment's/);
  assert.equal(f.read(), text(f.original));
});

test("New automation refuses a model whose first call does not fit its cap, and says a server no host may have", async () => {
  const f = fixture({ env: { PI_MAX_COST_USD: "10.00" }, deps: CURRENT_HOSTS });
  const tight = await f.service.add.preview(labelForm({ provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "0.01" }), operator);
  assert.ok(tight.refusal, JSON.stringify(tight.summary));
  assert.match(tight.refusal, /first call/);
  assert.equal(tight.field, "model");
  const unknown = await f.service.add.preview(labelLines({ mcp: ["nope"] }), operator);
  assert.ok(unknown.plan, JSON.stringify(unknown));
  assert.ok(unknown.summary.some((line) => /nope/.test(line) && /mcp-server-unknown|refused/.test(line)), unknown.summary.join("\n"));
});

test("pasted lines are written with secretBundle false unless they name it, and naming it true is a widening of its own", async () => {
  const f = fixture({ deps: CURRENT_HOSTS });
  const quietly = await f.service.add.preview(labelLines(), operator);
  assert.equal(quietly.plan.entry.run.secretBundle, false);
  assert.ok(!quietly.summary.includes(BUNDLE_WIDENS));
  const named = await f.service.add.preview(labelLines({ secretBundle: true }), operator);
  assert.equal(named.plan.entry.run.secretBundle, true);
  assert.ok(named.summary.includes(BUNDLE_WIDENS), named.summary.join("\n"));
  const kept = await f.service.add.preview(labelLines({ secretBundle: false }), operator);
  assert.ok(!kept.summary.includes(BUNDLE_WIDENS));
});

test("every key only a person sets is said on a line of its own when pasted: the person's keys and the card's", async () => {
  for (const key of TRIGGER_RUN_PERSON_KEYS.filter((k) => k !== "secretBundle")) assert.ok(PERSON_GRANT_KEYS.includes(key), key);
  for (const key of ["models", "fallbackModels", "modelSelection", "mcp", "packages", "excludeTools", "excludeExtensions", "excludeExtensionTools", "followUp", "quotaReserve", "planCredit", "egress"]) assert.ok(PERSON_GRANT_KEYS.includes(key), key);
  for (const key of ["flow", "provider", "model"]) assert.ok(!PERSON_GRANT_KEYS.includes(key), key);
  const f = fixture({ deps: CURRENT_HOSTS });
  const grant = { mode: "shadow", from: ["label"], paths: ["docs/**"], maxFiles: 10, maxLines: 300 };
  const out = await f.service.add.preview(labelLines({ mergeGrant: grant, privateEndpoints: ["db"], idleTimeoutMinutes: 5, skillsDir: "/srv/skills" }), operator);
  assert.ok(out.plan, JSON.stringify(out));
  for (const key of ["mergeGrant", "privateEndpoints", "idleTimeoutMinutes", "skillsDir"]) assert.ok(out.summary.includes(`This widens what its jobs may do: the lines set run.${key}, which only a person sets.`), `${key}: ${out.summary.join("\n")}`);
});

test("a pasted venue this deployment does not bless is refused, and so is a recovery where its venue cannot serve one", async () => {
  const local = fixture({ env: { PI_BACKENDS: "local" }, deps: CURRENT_HOSTS });
  const podman = await local.service.add.preview(labelLines({ backend: "podman" }), operator);
  assert.equal(podman.field, "entry");
  assert.match(podman.refusal, /not blessed/);
  const shell = fixture({ env: { PI_BACKENDS: "openshell,local" }, deps: CURRENT_HOSTS });
  const lost = await shell.service.add.preview(labelLines({ recover: true }), operator);
  assert.equal(lost.field, "entry", JSON.stringify(lost));
  assert.match(lost.refusal, /run\.recover cannot be armed/);
});

test("a higher turn limit on New is the widening the Edit tab says, against the deployment's", async () => {
  const f = fixture({ deps: CURRENT_HOSTS });
  const out = await f.service.add.preview(labelForm({ maxTurns: 5000 }), operator);
  assert.ok(out.summary.includes("This widens what a run may do: turns go from 30 to 5000."), out.summary.join("\n"));
  assert.equal(out.widens, undefined, "a number is no No limit");
  const lower = await f.service.add.preview(labelForm({ maxTurns: 10 }), operator);
  assert.ok(!lower.summary.some((line) => line.startsWith("This widens what a run may do")));
});

test("New's refusals stand under their field and never name this host's path to the file", async () => {
  const f = fixture({ deps: CURRENT_HOSTS });
  const amount = await f.service.add.preview(labelForm({ maxSubscriptionUsd: "lots" }), operator);
  assert.equal(amount.field, "maxSubscriptionUsd", JSON.stringify(amount));
  // The file's words name `on.any`; the form's box is Labels.
  assert.equal((await f.service.add.preview(labelForm({ labels: [] }), operator)).field, "labels");
  assert.equal((await f.service.add.preview({ trigger: { kind: "comment", forge: "github", phrase: "", flow: "fix" } }, operator)).field, "phrase");
  for (const out of [amount, await f.service.add.preview(labelLines({ flow: 7 }), operator)]) assert.ok(!out.refusal.includes(f.dir), out.refusal);
  const named = await f.service.add.preview(labelForm({ name: "x".repeat(400) }), operator);
  assert.equal(named.field, "name");
  assert.match(named.refusal, /^Refused: its name /);
});

test("No limit on dollars with no cap anywhere and a dollar row is refused, on New and on the Edit tab", async () => {
  const f = fixture({ deps: CURRENT_HOSTS });
  f.paths.scopedLimitsPath = join(f.dir, "scoped-limits.json");
  nodeFs.writeFileSync(f.paths.scopedLimitsPath, JSON.stringify({ version: 2, limits: [{ scope: "acme/web", dayUsd: "10" }] }));
  const added = await f.service.add.preview(labelForm({ maxCostUsdNone: true }), operator);
  assert.equal(added.field, "maxCostUsd", JSON.stringify(added));
  assert.equal(added.refusal, NO_LIMIT_WORDS.noCapWindow);
  const edited = await f.service.preview(ask(f, { maxCostUsd: "none" }), operator);
  assert.equal(edited.field, "maxCostUsd", JSON.stringify(edited));
  assert.equal(edited.refusal, NO_LIMIT_WORDS.noCapWindow);
  // With the deployment's cap there is one to hold, and with no row there is nothing that needs one.
  const capped = fixture({ env: { PI_MAX_COST_USD: "10.00" }, deps: CURRENT_HOSTS });
  capped.paths.scopedLimitsPath = f.paths.scopedLimitsPath;
  assert.ok((await capped.service.add.preview(labelForm({ maxCostUsdNone: true }), operator)).plan);
  assert.ok((await fixture({ deps: CURRENT_HOSTS }).service.add.preview(labelForm({ maxCostUsdNone: true }), operator)).plan);
});

test("New's Confirm is a person's, and holds the file to what its preview read", async () => {
  const f = fixture({ deps: CURRENT_HOSTS });
  const out = await f.service.add.preview(labelForm(), operator);
  assert.ok(out.plan, JSON.stringify(out));
  assert.equal((await f.service.add.apply(out, { surface: "console", role: "agent" })).invalid, "Only a person in the operator console can change what a trigger's jobs get.");
  assert.equal(f.read(), text(f.original));
  // The file moved between the preview and the Confirm: the preview's snapshot refuses it, and nothing is appended.
  nodeFs.writeFileSync(f.paths.triggersPath, text({ ...f.original, triggers: [...f.original.triggers, { on: { type: "label", any: ["pi:other"] }, run: { kind: "github", flow: "tidy" } }] }));
  const moved = f.read();
  // What the file now holds is one the add would take: only the preview's snapshot stands in the way.
  assert.ok((await f.service.add.preview(labelForm(), operator)).plan);
  const res = await f.service.add.apply(out, operator);
  assert.ok(res.invalid || res.changed || res.conflict, JSON.stringify(res));
  assert.equal(f.read(), moved);
});

test("New says a run with no dollar cap of its own, and the stops a run then still has", async () => {
  const f = fixture({ env: { PI_MAX_COST_USD: "10.00" }, deps: CURRENT_HOSTS });
  const out = await f.service.add.preview(labelForm({ maxCostUsdNone: true }), operator);
  assert.ok(out.summary.includes("This widens what a run may spend: no dollar cap of its own."), out.summary.join("\n"));
  assert.ok(out.summary.includes("Dollars: no limit of its own. The deployment's $10.00 a run still applies (PI_MAX_COST_USD)."));
  assert.equal(out.widens, true);
});

test("the Edit tab: an automation's own idle limit stands in the stops list, and a deployment of No limit lifts a removed number", async () => {
  const own = fixture({ run: { idleTimeoutMinutes: 7 }, deps: CURRENT_HOSTS });
  const lifted = await own.service.preview(ask(own, { maxTurns: "none" }), operator);
  assert.ok(lifted.plan, JSON.stringify(lifted));
  assert.ok(lifted.summary.some((line) => line.startsWith("Turns: no limit. A run goes on until it is done, idle for 7 minutes, or stopped.")), lifted.summary.join("\n"));
  const none = fixture({ run: { maxTurns: 40 }, env: { PI_MAX_TURNS: "none" }, deps: CURRENT_HOSTS });
  const removed = await none.service.preview(ask(none, { maxTurns: null }), operator);
  assert.ok(removed.plan, JSON.stringify(removed));
  assert.ok(removed.summary.some((line) => line.startsWith("Turns: no limit.")), removed.summary.join("\n"));
  assert.ok(removed.summary.includes("Only a person lifts a limit: an agent's proposal of No limit waits for a person."));
  assert.equal(removed.widens, true);
});

test("the Edit tab refuses a venue not blessed and a recovery its venue cannot serve, each under its field; recover on is a widening", async () => {
  const local = fixture({ env: { PI_BACKENDS: "local" }, deps: CURRENT_HOSTS });
  const venue = await local.service.preview(ask(local, { backend: "podman" }), operator);
  assert.equal(venue.field, "backend");
  const shell = fixture({ env: { PI_BACKENDS: "openshell,local" }, deps: CURRENT_HOSTS });
  const lost = await shell.service.preview(ask(shell, { recover: true }), operator);
  assert.equal(lost.field, "recover", JSON.stringify(lost));
  const docker = fixture({ env: { PI_BACKENDS: "docker" }, deps: CURRENT_HOSTS });
  const armed = await docker.service.preview(ask(docker, { recover: true }), operator);
  assert.ok(armed.plan, JSON.stringify(armed));
  assert.ok(armed.summary.includes(RECOVER_WIDENS), armed.summary.join("\n"));
});

test("Undo of a name taken away puts it back where it stood among the entry's keys", async () => {
  const doc = { triggers: [cron, { on: { type: "comment", phrase: "@pi" }, name: "Fix it", run: { kind: "github", flow: "fix" } }] };
  const f = fixture({ doc });
  const out = await write(f, { name: null });
  assert.deepEqual(Object.keys(f.entry()), ["on", "run"]);
  const back = await f.service.preview(out.plan.inverse.body, operator);
  assert.ok(back.plan, JSON.stringify(back));
  assert.deepEqual(await f.service.apply(back, operator), { ok: true });
  assert.deepEqual(Object.keys(f.entry()), ["on", "name", "run"]);
  assert.equal(f.read(), text(doc));
});
