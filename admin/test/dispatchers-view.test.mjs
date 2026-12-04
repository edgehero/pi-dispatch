import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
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
  await store.admit({ dispatcherId: "infra-dispatch", eventId, ruleId: "checkout-errors", source: "prod", count: 37, state: { service: "checkout" } });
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
  assert.deepEqual(await service.pauseOf("infra-dispatch"), { row: null });
  assert.deepEqual(await service.setPause("infra-dispatch", "ops"), { ok: true });
  assert.equal((await service.pauseOf("infra-dispatch")).row.by, "ops");
  assert.equal((await service.list("viewer")).rows[0].paused.by, null, "a viewer is not told who paused it");
  assert.equal((await service.list("operator")).rows[0].paused.by, "ops");
  assert.deepEqual(await service.clearPause("infra-dispatch"), { ok: true });
  assert.deepEqual(await service.clearPause("infra-dispatch"), { ok: false });
  // No triggers file: no dispatcher, never an error; a broken one does not load.
  assert.deepEqual((await makeDispatchersService({ redis, triggersPath: join(tempDir("pd-1097-none-"), "triggers.json"), prefix }).list("viewer")).rows, []);
  const broken = join(tempDir("pd-1097-broken-"), "triggers.json");
  writeFileSync(broken, "{ not json");
  assert.equal((await makeDispatchersService({ redis, triggersPath: broken, prefix }).list("viewer")).invalid, true);
});
