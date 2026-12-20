// Issue #1359: the dispatchers the WorkWatchLearn card draws, as the console's own read (`makeDispatchersService`) answers them
// over a Valkey that holds the card's day: infra-dispatch decides in shadow (ten events today, eight decided, one over its day
// limit, one while it was paused), release-watch follows each release in steps (one waiting after two steps, one refused on wake
// yesterday, one finished). The service and its projections are the real ones; only Valkey is this in-memory map, which answers
// the reads the service makes, a pause's write and the one script a resume's confirm runs.
import { dispatcherEventId } from "@edgehero/pi-dispatch/dispatcher-store";
import { workflowIdOf } from "@edgehero/pi-dispatch/dispatcher-workflow-store";
import { workflowConfigDigest } from "@edgehero/pi-dispatch/dispatcher-workflow-runtime";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { makeDispatchersService } from "../../src/dispatchers-view.mjs";

const MIN = 60_000;
const H = 60 * MIN;
/** The release whose event both dispatchers took at 15:12: release-watch started a workflow, infra-dispatch ignored it. */
export const RELEASE_FINDING = "release-api-9c3e";
export const WORKFLOW_ID = workflowIdOf("release-watch", RELEASE_FINDING);

const watchRule = (id, source, extra = {}) => ({ on: { type: "watch", id, source, fingerprint: ["service"], minCount: 1, window: "10m", cooldown: "1h", maxPerDay: 12 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } }, ...extra });

/** The triggers file the card's two dispatchers stand in, `over` laid on its dispatchers block. */
export function dispatchersDocument(over = {}) {
  return {
    version: 21,
    watchSources: { "prod-alerts": { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" }, "release-hook": { verify: "hmac-sha256", secretEnv: "WATCH_RELEASE_SECRET" } },
    triggers: [watchRule("shop-5xx", "prod-alerts"), watchRule("deploys", "release-hook")],
    dispatchers: {
      "infra-dispatch": { purpose: "Decides each event its watch rules admit, and writes down what it would have done.", mode: "shadow", inputs: [{ watchRule: "shop-5xx" }, { watchRule: "deploys" }], decide: { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", questions: { act: { type: "choice", criteria: { investigate: "Worth a look by a read-only job.", ignore: "Noise." } } }, act: { investigate: 0.7, ignore: 0.9 }, fields: ["service"] }, would: { investigate: "start triage-incident, read-only" }, limits: { decisionsPerDay: 8, maxUsdPerDay: "0.02" } },
      "release-watch": { purpose: "After a release, looks at its errors in short steps until they settle.", mode: "workflow", inputs: [{ watchRule: "deploys" }], workflow: { step: { task: "Look at the release's errors and decide when to look again.", model: "openrouter/deepseek/deepseek-v3.2", maxCostUsd: "0.10", maxTurns: 20, maxMinutes: 10 }, wake: { minMinutes: 5, maxMinutes: 60, events: ["deploys"] }, checkpoint: { maxBytes: 16384 }, limits: { maxActive: 4, maxSteps: 6, maxAgeHours: 24, maxWakesPerHour: 4, maxUsdPerWorkflow: "1.00" } } },
      ...over,
    },
  };
}

/** A Valkey of plain maps: the reads the console's dispatcher read makes, a pause's `SET`/`SET NX`/`DEL`, and a resume's compare-and-delete. */
export function fakeValkey() {
  const kv = new Map();
  const hashes = new Map();
  const sets = new Map();
  const zsets = new Map();
  return {
    kv, hashes, sets, zsets,
    get: async (k) => kv.get(k) ?? null,
    mget: async (...ks) => ks.map((k) => kv.get(k) ?? null),
    set: async (k, v, nx) => { if (nx === "NX" && kv.has(k)) return null; kv.set(k, v); return "OK"; },
    del: async (k) => (kv.delete(k) ? 1 : 0),
    strlen: async (k) => (kv.get(k) ?? "").length,
    hgetall: async (k) => ({ ...(hashes.get(k) ?? {}) }),
    smembers: async (k) => [...(sets.get(k) ?? [])],
    scard: async (k) => (sets.get(k)?.size ?? 0),
    srem: async (k, ...members) => { let n = 0; for (const m of members) if (sets.get(k)?.delete(m)) n += 1; return n; },
    zrevrange: async (k, start, stop) => [...(zsets.get(k) ?? new Map())].sort((a, b) => b[1] - a[1]).map(([m]) => m).slice(start, stop + 1),
    // The resume's compare-and-delete (`dispatcher-store.mjs`, CLEAR_PAUSE_SCRIPT), and no other script.
    eval: async (script, keys, key, expect) => {
      if (keys !== 1 || !/redis\.call\('DEL', KEYS\[1\]\)/.test(script)) throw new Error("the fixture Valkey runs the resume's script alone");
      if (kv.get(key) !== expect) return 0;
      kv.delete(key);
      return 1;
    },
  };
}

/**
 * The card's day at `now`, written into `redis`: `over` changes it (`paused`, a pause `{ by, at }` of infra-dispatch; `workflow`,
 * fields laid on the waiting workflow; `capped`, infra-dispatch's day at its limit; `releasePaused` a pause of release-watch; `events`,
 * more of infra-dispatch's events, as the card's are written; `more`, more of release-watch's workflows).
 */
export function seedDispatchers(redis, now, over = {}) {
  const at = (hh, mm) => Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate(), hh, mm);
  const doc = parseTriggersDocument(JSON.stringify(dispatchersDocument()), "triggers.json");
  // infra-dispatch's ten events of today, the card's journal and lane.
  const events = [
    ["f-shop-0630", "shop-5xx", 6, 30, 7, "checkout", { phase: "answered", would: "ignore", probability: 0.93, proof: "answered", responseId: "gen-1791-0630", chargeMicros: 400 }],
    ["f-shop-0741", "shop-5xx", 7, 41, 5, "cart", { phase: "paused", reason: "dispatcher-paused" }],
    ["f-shop-0902", "shop-5xx", 9, 2, 6, "search", { phase: "answered", would: "ignore", probability: 0.91, proof: "answered", responseId: "gen-1791-0902", chargeMicros: 400 }],
    ["f-shop-1004", "shop-5xx", 10, 4, 22, "checkout", { phase: "answered", would: "investigate", probability: 0.77, proof: "answered", responseId: "gen-1791-1004", chargeMicros: 400 }],
    ["f-shop-1131", "shop-5xx", 11, 31, 18, "payments", { phase: "answered", would: "investigate", probability: 0.74, proof: "answered", responseId: "gen-1791-1131", chargeMicros: 400 }],
    ["f-shop-1244", "shop-5xx", 12, 44, 9, "checkout", { phase: "uncertain", would: "investigate", probability: 0.72, proof: "uncertain", chargeMicros: 1000 }],
    ["f-shop-1305", "shop-5xx", 13, 5, 7, "cart", { phase: "review-needed", proof: "answered", responseId: "gen-1791-19a4", reason: "decision-below-threshold", chargeMicros: 400 }],
    ["f-shop-1410", "shop-5xx", 14, 10, 37, "checkout", { phase: "answered", would: "investigate", probability: 0.81, proof: "answered", responseId: "gen-1791-7c1e", chargeMicros: 400 }],
    [RELEASE_FINDING, "deploys", 15, 12, 1, "api", { phase: "answered", would: "ignore", probability: 0.95, proof: "answered", responseId: "gen-1791-b302", chargeMicros: 400 }],
    ["f-shop-1527", "shop-5xx", 15, 27, 6, "search", { phase: "capped", reason: "dispatcher-day-limit" }],
    ...(over.events ?? []),
  ];
  const journal = new Map();
  for (const [findingId, ruleId, hh, mm, count, service, fields] of events) {
    const eventId = dispatcherEventId("infra-dispatch", findingId);
    const time = at(hh, mm);
    redis.kv.set(`dispatcher:event:infra-dispatch:${eventId}`, JSON.stringify({ v: 1, eventId, dispatcherId: "infra-dispatch", findingId, ruleId, source: ruleId === "deploys" ? "release-hook" : "prod-alerts", count, at: time, state: { severity: ruleId === "deploys" ? "info" : "error", count, service }, ...fields }));
    journal.set(eventId, time);
  }
  redis.zsets.set("dispatcher:journal:infra-dispatch", journal);
  const day = new Date(now).toISOString().slice(0, 10);
  redis.hashes.set(`dispatcher:day:infra-dispatch:${day}`, { admitted: "9", decisions: "8", heldMicros: "0", settledMicros: "3800", answered: "6", reviewNeeded: "1", uncertain: "1", capped: "1", paused: "1", refused: "0", lost: "0", "would:investigate": "3", "would:ignore": "3", ...(over.day ?? {}) });
  if (over.paused) redis.kv.set("dispatcher:pause:infra-dispatch", JSON.stringify(over.paused));
  if (over.releasePaused) redis.kv.set("dispatcher:pause:release-watch", JSON.stringify(over.releasePaused));
  // release-watch's three workflows: one waiting after two steps, one refused on wake yesterday, one finished yesterday.
  const digest = workflowConfigDigest(doc.dispatchers["release-watch"]);
  const yesterday = (hh, mm) => at(hh, mm) - 24 * H;
  const waiting = { v: 1, id: "release-watch", wfId: WORKFLOW_ID, gen: 6, phase: "waiting", step: 2, attempt: 0, startedAt: at(15, 12), updatedAt: at(15, 31), configDigest: digest, pending: [], wakeEvents: ["deploys"], wakeAt: at(15, 46), wokenBy: null, wakes: [at(15, 28)], heldMicros: 0, spentMicros: 90_000, startedBy: "deploys", findingId: RELEASE_FINDING, checkpointStep: 2, reason: null,
    steps: [{ n: 1, startedAt: at(15, 14), endedAt: at(15, 18), attempt: 0, next: "wait", costMicros: 50_000, minutes: 10 }, { n: 2, startedAt: at(15, 28), endedAt: at(15, 31), attempt: 0, next: "wait", costMicros: 40_000, minutes: 15 }], ...(over.workflow ?? {}) };
  const refused = { v: 1, id: "release-watch", wfId: workflowIdOf("release-watch", "release-api-2f07"), gen: 9, phase: "refused", reason: "dispatcher-config-changed", step: 4, attempt: 0, startedAt: yesterday(14, 2), updatedAt: yesterday(18, 20), configDigest: "0".repeat(64), pending: [], wakeEvents: [], wakes: [], heldMicros: 0, spentMicros: 210_000, startedBy: "deploys", steps: [1, 2, 3, 4].map((k) => ({ n: k, startedAt: yesterday(14 + k, 0), endedAt: yesterday(14 + k, 4), attempt: 0, next: "wait", costMicros: 52_500, minutes: 30 })) };
  const finished = { v: 1, id: "release-watch", wfId: workflowIdOf("release-watch", "release-api-29d4"), gen: 7, phase: "finished", step: 3, attempt: 0, startedAt: yesterday(9, 40), updatedAt: yesterday(11, 2), configDigest: digest, pending: [], wakeEvents: [], wakes: [], heldMicros: 0, spentMicros: 140_000, startedBy: "deploys", checkpointStep: 3, steps: [{ n: 1, startedAt: yesterday(9, 42), endedAt: yesterday(9, 46), attempt: 0, next: "wait", costMicros: 45_000, minutes: 30 }, { n: 2, startedAt: yesterday(10, 16), endedAt: yesterday(10, 20), attempt: 0, next: "wait", costMicros: 47_000, minutes: 40 }, { n: 3, startedAt: yesterday(10, 58), endedAt: yesterday(11, 2), attempt: 0, next: "finish", costMicros: 48_000 }] };
  const recent = new Map();
  for (const record of [waiting, refused, finished, ...(over.more ?? [])]) {
    redis.kv.set(`dispatcher:wf:release-watch:${record.wfId}`, JSON.stringify(record));
    recent.set(record.wfId, record.updatedAt);
    if (!["finished", "expired", "cancelled", "refused"].includes(record.phase)) {
      if (!redis.sets.has("dispatcher:wf:active:release-watch")) redis.sets.set("dispatcher:wf:active:release-watch", new Set());
      redis.sets.get("dispatcher:wf:active:release-watch").add(record.wfId);
    }
  }
  redis.zsets.set("dispatcher:wf:recent:release-watch", recent);
  // The waiting workflow's checkpoint: 1.2 KB of a model's words, which the console measures and never reads.
  if (!["expired", "cancelled", "refused"].includes(waiting.phase)) redis.kv.set(`dispatcher:wf:ckpt:release-watch:${WORKFLOW_ID}`, JSON.stringify({ notes: "x".repeat(1200) }));
  return redis;
}

/**
 * The console's read of the card's dispatchers at `now`, as serve wires it (`read-model.mjs`), with the deployment's $25.00 a day:
 * `{ service, redis }`. `document` stands in for the triggers file (a function of nothing, or a value a test replaces).
 */
export function dispatchersFixture(now, { over = {}, document = () => JSON.stringify(dispatchersDocument()), dayCap = () => ({ capMicros: 25_000_000 }), redis = null } = {}) {
  const valkey = redis ?? seedDispatchers(fakeValkey(), now, over);
  const service = makeDispatchersService({ redis: valkey, triggersPath: "/fixture/triggers.json", now: () => now, readFile: () => document(), dayCap });
  return { service, redis: valkey };
}
