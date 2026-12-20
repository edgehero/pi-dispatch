import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makeDispatcherStore, dispatcherEventId } from "@edgehero/pi-dispatch/dispatcher-store";
import { dispatcherIdRefusal, eventForRole, makeDispatchersService, shortResponseId } from "../src/dispatchers-view.mjs";

// Issue #1097: the console's read of the dispatchers, the triggers file's block joined with its state in a LIVE Valkey
// (VALKEY_TEST_URL, required in CI), under a random prefix deleted after. The clock is injected.
const URL = process.env.VALKEY_TEST_URL;
const NOW = Date.UTC(2030, 0, 15, 12, 0, 0);

function triggersFile() {
  const dir = tempDir("pd-1097-view-");
  const path = join(dir, "triggers.json");
  writeFileSync(path, JSON.stringify({
    watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } },
    triggers: [{ on: { type: "watch", id: "checkout-errors", source: "prod", fingerprint: ["service"], minCount: 5, window: "10m", cooldown: "6h", maxPerDay: 4 }, run: { kind: "local", mode: "investigate", folder: dir, flow: "triage", task: "Investigate", maxCostUsd: "0.40" } }],
    dispatchers: { "infra-dispatch": { purpose: "Decide each event; journal only.", mode: "shadow", inputs: [{ watchRule: "checkout-errors" }], decide: { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", questions: { act: { type: "choice", criteria: { investigate: "Worth a look.", ignore: "Noise." } } }, act: { investigate: 0.7 }, fields: ["service"] }, would: { investigate: "start triage-incident, read-only" }, limits: { decisionsPerDay: 5, maxUsdPerDay: "0.01" } } },
  }));
  return path;
}

test("issue #1097: shortResponseId, the id rule and an event's projection by role", () => {
  assert.equal(shortResponseId("gen-1733-7c1e9f"), "gen-…1e9f");
  assert.equal(shortResponseId("short"), "short");
  assert.equal(shortResponseId("has space"), null);
  assert.equal(shortResponseId(7), null);
  assert.equal(dispatcherIdRefusal("infra-dispatch"), null);
  assert.match(dispatcherIdRefusal("Bad"), /lowercase/);
  const event = { eventId: "e", ruleId: "checkout-errors", phase: "answered", would: "investigate", probability: 0.8, proof: "answered", responseId: "gen-1733-7c1e9f", state: { service: "checkout" }, chargeMicros: 400 };
  const viewer = eventForRole(event, "viewer");
  assert.equal(viewer.responseId, undefined);
  assert.equal(viewer.state, undefined);
  assert.equal(viewer.would, "investigate");
  const operator = eventForRole(event, "operator");
  assert.equal(operator.responseId, "gen-…1e9f");
  assert.deepEqual(operator.state, { service: "checkout" });
});

test("issue #1097: the service reads the block and today's state, projects by role, and pauses and resumes on a live Valkey", { skip: URL ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async (t) => {
  const redis = makeRedisClient(URL);
  const prefix = `test1097view:${randomBytes(6).toString("hex")}`;
  t.after(async () => {
    let cursor = "0";
    do { const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 500); cursor = next; for (const key of keys) await redis.del(key); } while (cursor !== "0");
    await redis.quit();
  });
  const triggersPath = triggersFile();
  const store = makeDispatcherStore(redis, { prefix, now: () => NOW });
  const eventId = dispatcherEventId("infra-dispatch", "f".repeat(64));
  await store.admit({ dispatcherId: "infra-dispatch", eventId, findingId: "f".repeat(64), ruleId: "checkout-errors", source: "prod", count: 37, state: { service: "checkout" } });
  await store.hold({ dispatcherId: "infra-dispatch", eventId, decisionsPerDay: 5, maxUsdPerDayMicros: 10_000, capMicros: 1000 });
  await store.settle({ dispatcherId: "infra-dispatch", eventId, phase: "answered", chargeMicros: 400, fields: { would: "investigate", probability: 0.8, proof: "answered", responseId: "gen-1733-7c1e9f" }, would: "investigate" });
  const service = makeDispatchersService({ redis, triggersPath, now: () => NOW, prefix });
  const list = await service.list("viewer");
  assert.equal(list.rows.length, 1);
  assert.deepEqual([list.rows[0].id, list.rows[0].today.admitted, list.rows[0].today.decisions, list.rows[0].today.answered, list.rows[0].today.would], ["infra-dispatch", 1, 1, 1, { investigate: 1 }]);
  assert.equal(list.rows[0].journal, undefined, "the list reads no journal");
  const viewer = await service.one("infra-dispatch", "viewer");
  assert.equal(viewer.row.journal.length, 1);
  assert.equal(viewer.row.journal[0].responseId, undefined);
  assert.equal(viewer.row.journal[0].state, undefined);
  const operator = await service.one("infra-dispatch", "operator");
  assert.equal(operator.row.journal[0].responseId, "gen-…1e9f");
  assert.deepEqual(operator.row.journal[0].state, { service: "checkout" });
  assert.deepEqual(await service.one("billing", "viewer"), { missing: true });
  assert.deepEqual(await service.one("constructor", "viewer"), { missing: true }, "an inherited name is no dispatcher");
  assert.match((await service.one("Bad", "viewer")).refusal, /lowercase/);
  assert.deepEqual(await service.pauseOf("infra-dispatch"), { row: null, raw: null });
  assert.deepEqual(await service.setPause("infra-dispatch", "ops"), { ok: true });
  assert.equal((await service.pauseOf("infra-dispatch")).row.by, "ops");
  // Issue #1359: a second pause writes nothing over the first, and a resume clears only the pause its preview read.
  assert.deepEqual(await service.setPause("infra-dispatch", "ann"), { exists: true });
  const seen = await service.pauseOf("infra-dispatch");
  assert.equal(seen.row.by, "ops");
  assert.equal((await service.list("viewer")).rows[0].paused.by, null, "a viewer is not told who paused it");
  assert.equal((await service.list("operator")).rows[0].paused.by, "ops");
  assert.deepEqual(await service.clearPause("infra-dispatch", { expect: seen.raw.replace("ops", "ann") }), { ok: false }, "a pause other than the one previewed stays");
  assert.deepEqual(await service.clearPause("infra-dispatch", { expect: seen.raw }), { ok: true });
  assert.deepEqual(await service.clearPause("infra-dispatch"), { ok: false });
  // Issue #1359: the overview reads today's events, the deployment's day cap and the events several took, as the role reads them.
  const overview = await makeDispatchersService({ redis, triggersPath, now: () => NOW, prefix, dayCap: () => ({ capMicros: 25_000_000 }) }).overview("viewer");
  assert.deepEqual([overview.rows[0].journal.length, overview.rows[0].journal[0].findingId, overview.rows[0].journal[0].state, overview.dayCap, overview.meet, overview.now], [1, "f".repeat(64), undefined, { capMicros: 25_000_000 }, [], NOW]);
  const failing = await makeDispatchersService({ redis, triggersPath, now: () => NOW, prefix, dayCap: () => { throw new Error("no settings"); } }).overview("viewer");
  assert.deepEqual(failing.dayCap, { unread: true }, "a day cap that could not be read is not known, never none");
  // No triggers file: no dispatcher, never an error; a broken one does not load.
  assert.deepEqual((await makeDispatchersService({ redis, triggersPath: join(tempDir("pd-1097-none-"), "triggers.json"), prefix }).list("viewer")).rows, []);
  const broken = join(tempDir("pd-1097-broken-"), "triggers.json");
  writeFileSync(broken, "{ not json");
  assert.equal((await makeDispatchersService({ redis, triggersPath: broken, prefix }).list("viewer")).invalid, true);
});

test("issue #789: a workflow dispatcher's page: its last workflows, one workflow's steps and checkpoint size, by role; its checkpoint's words are never read; a person's controls", { skip: URL ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async (t) => {
  const { makeWorkflowStore, workflowIdOf } = await import("@edgehero/pi-dispatch/dispatcher-workflow-store");
  const { workflowConfigDigest } = await import("@edgehero/pi-dispatch/dispatcher-workflow-runtime");
  const { parseTriggersDocument } = await import("@edgehero/pi-dispatch/triggers");
  const { readFileSync } = await import("node:fs");
  const raw = makeRedisClient(URL);
  const prefix = `test789view:${randomBytes(6).toString("hex")}`;
  const workflowPrefix = `${prefix}:wf`;
  t.after(async () => {
    let cursor = "0";
    do { const [next, keys] = await raw.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 500); cursor = next; for (const key of keys) await raw.del(key); } while (cursor !== "0");
    await raw.quit();
  });
  const gets = [];
  const redis = new Proxy(raw, { get(target, name) { const v = Reflect.get(target, name); if (name === "get") return (key, ...rest) => { gets.push(key); return v.call(target, key, ...rest); }; return typeof v === "function" ? v.bind(target) : v; } });
  const dir = tempDir("pd-789-view-");
  const triggersPath = join(dir, "triggers.json");
  const watch = (id) => ({ on: { type: "watch", id, source: "prod", fingerprint: ["service"], minCount: 1, window: "10m", cooldown: "1h", maxPerDay: 10 }, run: { kind: "local", mode: "investigate", folder: dir, flow: "triage", task: "Investigate", maxCostUsd: "0.40" } });
  writeFileSync(triggersPath, JSON.stringify({ version: 17, watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } }, triggers: [watch("deploys"), watch("checkout-errors")], dispatchers: { "release-watch": { purpose: "Follow a deployment until it settles.", mode: "workflow", inputs: [{ watchRule: "deploys" }, { watchRule: "checkout-errors" }], workflow: { step: { task: "Private task words.", model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.10", maxTurns: 6, maxMinutes: 10 }, wake: { minMinutes: 5, maxMinutes: 60, events: ["checkout-errors"] }, checkpoint: { maxBytes: 1024 }, limits: { maxActive: 2, maxSteps: 4, maxAgeHours: 24, maxWakesPerHour: 6, maxUsdPerWorkflow: "0.25" } } } } }));
  const declaration = parseTriggersDocument(readFileSync(triggersPath, "utf8"), triggersPath).dispatchers["release-watch"];
  const store = makeWorkflowStore({ redis: raw, now: () => NOW, prefix: workflowPrefix });
  const wfId = workflowIdOf("release-watch", "f-1");
  const record = { phase: "waiting", step: 1, startedAt: NOW - 600_000, configDigest: workflowConfigDigest(declaration), pending: [{ ruleId: "checkout-errors", count: 7, at: NOW, findingId: "f-9", state: { service: "checkout" } }], wakeEvents: ["checkout-errors"], wakes: [], spentMicros: 30_000, heldMicros: 0, wakeAt: NOW + 1_800_000, steps: [{ n: 1, startedAt: NOW - 120_000, endedAt: NOW - 60_000, attempt: 2, next: "wait", costMicros: 30_000, minutes: 30 }, { n: 0, endedAt: NOW, attempt: 0 }], checkpointStep: 1, startedBy: "deploys", findingId: "f-1" };
  assert.equal(await store.transition("release-watch", wfId, 0, record, { checkpoint: { notes: "PRIVATE-CHECKPOINT-WORDS" } }), "ok");
  const service = makeDispatchersService({ redis, triggersPath, now: () => NOW, prefix, workflowPrefix });
  const list = await service.list("viewer");
  assert.deepEqual([list.rows[0].mode, list.rows[0].open, list.rows[0].model, list.rows[0].workflow.wake.events], ["workflow", 1, "openrouter/typesafe/jev-1.13", ["checkout-errors"]]);
  assert.equal(JSON.stringify(list).includes("Private task words"), false, "a step's task words stay in the file");
  const page = await service.one("release-watch", "viewer");
  assert.deepEqual(page.row.workflows.map((w) => [w.wfId, w.phase, w.step, w.spentMicros, w.waiting]), [[wfId, "waiting", 1, 30_000, 1]]);
  assert.equal(page.row.workflows[0].events, undefined, "a viewer is not shown the events that wait");
  assert.equal(page.row.selected, undefined);
  const one = await service.one("release-watch", "operator", { wf: wfId });
  assert.deepEqual([one.row.selected.checkpointStep, one.row.selected.checkpointBytes > 20, one.row.selected.events], [1, true, [{ ruleId: "checkout-errors", count: 7, at: NOW }]]);
  // Issue #1359: a step names the run its job was, from its attempt (`workflowStepJobId`), and when it started; a step with no valid
  // number names none. The workflow says what started it.
  assert.deepEqual(one.row.selected.steps[0], { n: 1, startedAt: NOW - 120_000, endedAt: NOW - 60_000, next: "wait", costMicros: 30_000, minutes: 30, runId: `dispatcher-step-${wfId}-1-2` });
  assert.equal(one.row.selected.steps[1].runId, undefined);
  assert.deepEqual([one.row.selected.startedBy, one.row.selected.findingId], ["deploys", "f-1"]);
  assert.equal(JSON.stringify(one).includes("PRIVATE-CHECKPOINT-WORDS"), false);
  assert.equal(gets.some((key) => key.includes(":ckpt:")), false, "the console never reads a checkpoint's words");
  assert.deepEqual((await service.one("release-watch", "viewer", { wf: "c".repeat(32) })).wfMissing, true);
  assert.match((await service.one("release-watch", "viewer", { wf: "nope" })).refusal, /32 lowercase hex/);
  assert.deepEqual(await service.controlWorkflow(declaration, wfId, "pause"), { ok: true, phase: "paused", from: "waiting" });
  assert.deepEqual(await service.controlWorkflow(declaration, wfId, "cancel"), { ok: true, phase: "cancelled", from: "paused" });
  assert.equal((await service.one("release-watch", "viewer", { wf: wfId })).row.selected.checkpointBytes, 0, "a cancel deleted it");
  assert.equal((await service.list("viewer")).rows[0].open, 0);
});

test("issue #789: the console's view module asks the workflow store for no checkpoint", () => {
  const source = readFileSync(new globalThis.URL("../src/dispatchers-view.mjs", import.meta.url), "utf8");
  assert.equal(/readCheckpoint|workflowCheckpointKey|:ckpt:/.test(source), false);
});

test("issue #1359: the events several dispatchers took today, from what each journaled or started, never one alone or yesterday's", async () => {
  const { meetingsOf } = await import("../src/dispatchers-view.mjs");
  const ev = (findingId, at, extra = {}) => ({ eventId: findingId.padEnd(64, "0"), findingId, ruleId: "deploys", at, phase: "answered", would: "ignore", probability: 0.95, ...extra });
  const rows = [
    { id: "infra-dispatch", mode: "shadow", journal: [ev("f-both", NOW - 60_000), ev("f-alone", NOW - 120_000), ev("f-old", NOW - 13 * 3_600_000)] },
    { id: "night", mode: "shadow", journal: [ev("f-old", NOW - 13 * 3_600_000)] },
    { id: "release-watch", mode: "workflow", workflows: [{ wfId: "a".repeat(32), findingId: "f-both", startedBy: "deploys", startedAt: NOW - 30_000 }, { wfId: "b".repeat(32), startedAt: NOW }] },
  ];
  const met = meetingsOf(rows, { now: NOW });
  assert.deepEqual(met.map((m) => [m.findingId, m.ruleId, m.at, m.took.map((t) => [t.id, t.mode])]), [["f-both", "deploys", NOW - 30_000, [["infra-dispatch", "shadow"], ["release-watch", "workflow"]]]]);
  assert.deepEqual(meetingsOf([rows[0], { id: "infra-dispatch-2", mode: "shadow", journal: [ev("f-alone", NOW - 60_000)] }], { now: NOW }).map((m) => m.findingId), ["f-alone"], "two shadow dispatchers that took one event");
  // Acted on is decided: an event written down as paused or capped made no call, so it meets nothing.
  assert.deepEqual(meetingsOf([rows[0], { id: "infra-dispatch-2", mode: "shadow", journal: [ev("f-alone", NOW - 60_000, { phase: "paused", would: undefined }), ev("f-both", NOW - 50_000, { phase: "capped", would: undefined })] }], { now: NOW }), []);
  // An event of today a worker of an earlier release wrote names no finding: whether another took it is not known, and said so.
  const { meetingsRead } = await import("../src/dispatchers-view.mjs");
  const older = meetingsRead([{ id: "infra-dispatch", mode: "shadow", journal: [ev("f-x", NOW - 60_000, { findingId: undefined })] }, { id: "night", mode: "shadow", journal: [] }], { now: NOW });
  assert.deepEqual(older, { met: [], unnamed: 1 });
});

test("issue #1359: an agent token's copy of the dispatchers is ids, numbers and closed words: no purpose, no file words, no event field, no response id, no who", async () => {
  const { agentDispatchers } = await import("../src/dispatchers-view.mjs");
  const event = { eventId: "e".repeat(64), findingId: "f-1", ruleId: "shop-5xx", source: "prod", count: 37, at: NOW, phase: "answered", would: "investigate", probability: 0.81, proof: "answered", responseId: "gen-…7c1e", state: { service: "checkout" }, chargeMicros: 400, reason: "decision-below-threshold" };
  const row = { id: "infra-dispatch", purpose: "Private purpose words.", mode: "shadow", inputs: ["shop-5xx"], model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", sees: ["service"], options: ["investigate", "ignore"], thresholds: { investigate: 0.7 }, would: { investigate: "start triage-incident, private words" }, limits: { decisionsPerDay: 8, maxUsdPerDay: "0.02", maxUsdPerDayMicros: 20_000 }, capMicros: 1000, today: { admitted: 9, decisions: 8, would: { investigate: 3 } }, open: 0, paused: { by: "ops", at: NOW }, journal: [event] };
  const wf = { wfId: "a".repeat(32), phase: "waiting", step: 2, startedAt: NOW, wakeEvents: ["deploys"], steps: [{ n: 1, endedAt: NOW, next: "wait", runId: "dispatcher-step-x-1-0" }], events: [{ ruleId: "deploys", count: 1, at: NOW }], findingId: "f-2", startedBy: "deploys" };
  const flow = { id: "release-watch", purpose: "Also private.", mode: "workflow", inputs: ["deploys"], workflow: { maxTurns: 20, wake: { minMinutes: 5, maxMinutes: 60, events: ["deploys"] }, limits: { maxActive: 4, maxUsdPerWorkflow: "1.00" } }, workflows: [wf], selected: wf };
  const out = agentDispatchers({ list: { rows: [row, flow], now: NOW, dayCap: { capMicros: 25_000_000 }, meet: [] }, one: { row: flow, wfMissing: true } });
  const text = JSON.stringify(out);
  for (const secret of ["Private purpose", "private words", "Also private", "gen-", "checkout", "ops"]) assert.equal(text.includes(secret), false, `an agent never reads ${secret}`);
  assert.deepEqual(out.list.rows[0].journal[0], { eventId: "e".repeat(64), findingId: "f-1", ruleId: "shop-5xx", source: "prod", count: 37, at: NOW, phase: "answered", would: "investigate", probability: 0.81, proof: "answered", chargeMicros: 400, reason: "decision-below-threshold" });
  assert.deepEqual([out.list.rows[0].paused, out.list.rows[0].options, out.list.rows[0].acting, out.list.rows[0].today], [{ by: null, at: NOW }, ["investigate", "ignore"], ["investigate"], { admitted: 9, decisions: 8, would: { investigate: 3 } }]);
  assert.equal(out.one.row.selected.events, undefined, "what waits for a step is an operator's");
  assert.deepEqual([out.one.row.selected.steps[0].runId, out.one.wfMissing, out.list.dayCap], ["dispatcher-step-x-1-0", true, { capMicros: 25_000_000 }]);
  // The page's own projection reaches it: an agent's page data holds this copy.
  const { agentReadProjection } = await import("../src/agent-read.mjs");
  assert.deepEqual(agentReadProjection({ dispatchers: { list: { rows: [row] }, one: null } }).dispatchers.list.rows[0].journal[0].phase, "answered");
});

test("issue #1359: the deployment's day cap the overview reads: the settings over the environment, never none for one nobody could read", async () => {
  const { dispatcherDayCap } = await import("../src/dispatchers-view.mjs");
  assert.deepEqual(dispatcherDayCap({ overlay: { dailyCostUsd: "25.00", maxCostUsd: "2" } }, {}), { capMicros: 25_000_000 });
  assert.deepEqual(dispatcherDayCap({ overlay: {} }, { PI_DAILY_COST_USD: "10" }), { capMicros: 10_000_000 }, "the environment where the settings set none");
  assert.deepEqual(dispatcherDayCap({ overlay: { dailyCostUsd: "4" } }, { PI_DAILY_COST_USD: "10" }), { capMicros: 4_000_000 }, "the settings over it");
  assert.deepEqual(dispatcherDayCap({ overlay: {} }, {}), { unset: true });
  assert.deepEqual(dispatcherDayCap({ overlay: { dailyCostUsd: "lots" } }, {}), { invalid: true });
  assert.deepEqual(dispatcherDayCap({ invalid: "settings file is not valid JSON" }, {}), { unread: true });
  assert.deepEqual(dispatcherDayCap(null, {}), { unread: true });
});
