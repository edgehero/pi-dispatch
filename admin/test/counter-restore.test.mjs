import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { deploymentWindowsAt } from "@edgehero/pi-dispatch/dollar-budget";
import { makeCounterRestore, restoreHolders } from "../src/counter-restore.mjs";
import { SPEND_ACTIONS, SPEND_ACTION_NAMES } from "../src/console/spend-actions.mjs";
import { PAGE_ASKABLE_ACTIONS } from "../src/console/actions.mjs";
import { actionAgentPolicy } from "../src/action-policy.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: the button that raises a lost spend counter. It adds up every machine's own runs, never lowers, and refuses by name
// where one is missing or could not read some of its runs.

const NOW = Date.parse("2026-12-24T10:00:00.000Z");
const H = 3_600_000;
const restore = SPEND_ACTIONS.find((a) => a.name === "dollar-counter-restore");
const usd = (n) => Math.round(n * 1e6);

/** A fleet in memory: machines with what each settled and holds, the counters, and the clock, all of which a test may move. */
function fleet({ caps = { day: usd(10), week: usd(50), month: null } } = {}) {
  const w = {
    now: NOW, counters: {}, machines: {}, rows: [], records: [], triggers: [], mirror: {}, hosts: {}, writes: [], asked: [],
    add(name, { settled = 0, held = 0, runs = 1, short = [], uncounted = 0, hosts = [], hostsMore = 0, live = true, version = "5.9.0", answer = null, clock = 0 } = {}) {
      w.machines[name] = { settled, held, runs, short, uncounted, hosts, hostsMore, answer, clock };
      if (live) w.rows.push({ name, version });
      return w;
    },
    key: (window) => deploymentWindowsAt(w.now)[window].key,
  };
  const rm = {
    deploymentCaps: () => { if (caps === "bad") throw new Error("bad"); return caps; },
    readRawCounter: async ({ key }) => { if (w.valkeyDown) throw new Error("down"); return w.counters[key] ?? null; },
    readHosts: async () => ({ hosts: w.rows, ...w.hosts }),
    readFleetRecords: async () => { if (w.recordsThrow) throw new Error("no"); return { records: w.records, unread: false, ...w.mirror }; },
    beginCounterRestore: async () => { if (w.valkeyDown) throw new Error("down"); w.begun = (w.begun ?? 0) + 1; return "a".repeat(32); },
    async raiseCounter({ window, held, toMicros, token }) {
      assert.equal(token, "a".repeat(32), "the write goes under the token this Confirm put");
      if ((w.counters[window.key] ?? null) !== held) return { invalid: "moved" };
      if (toMicros <= Number(held ?? 0)) return { invalid: "enough" };
      w.writes.push([window.key, toMicros, window.ttlSeconds]);
      w.counters[window.key] = String(toMicros);
      return { ok: true };
    },
  };
  const hostRequests = {
    async askHost({ host, op, phase, input }) {
      w.asked.push(host);
      assert.deepEqual([op, phase, input], ["counted-dollars", "plan", {}]);
      const m = w.machines[host];
      w.onAsk?.(host);
      if (m.answer) return m.answer;
      const at = deploymentWindowsAt(w.now + m.clock);
      const windows = Object.fromEntries(["day", "week", "month"].map((k) => [k, { bucket: at[k].bucket, settledMicros: usd(m.settled), runs: m.runs, heldMicros: usd(m.held), uncounted: m.uncounted, short: m.short }]));
      return { state: "planned", reason: "ready", digest: "d".repeat(64), plan: { valkey: "0".repeat(16), windows, hosts: m.hosts, hostsMore: m.hostsMore } };
    },
  };
  const fs = { readFileSync: () => { if (w.triggers === null) return "{ torn"; return JSON.stringify({ version: 5, triggers: w.triggers }); } };
  const counterRestore = makeCounterRestore({ rm, paths: { valkeyUrl: "redis://x", settingsFile: "s" }, env: {}, hostRequests, triggersPath: "/t.json", fs, now: () => w.now });
  const ctx = { session: { role: "operator", name: "rob" }, a: { counterRestore } };
  return Object.assign(w, { ctx, preview: (window = "day", c = ctx) => restore.preview({ window }, c), confirm: (out) => restore.apply(out, ctx) });
}

test("the counter is raised to what every machine's runs settled and hold, and the preview says who and how much", async () => {
  const w = fleet().add("ada", { settled: 4.8, runs: 3 }).add("bob", { settled: 2.4, held: 1, runs: 1, uncounted: 2 });
  w.counters[w.key("day")] = "1200000";
  const out = await w.preview();
  assert.deepEqual(out.plan, { window: "day", key: "budget:usd:2026-12-24", from: usd(1.2), to: usd(4.8 + 2.4 + 1) });
  assert.equal(out.summary[0], "Raise today's spend counter from $1.20 to $8.20");
  assert.equal(out.summary[1], "ada: $4.80 from 3 runs");
  assert.equal(out.summary[2], "bob: $2.40 from 1 run, and $1.00 of jobs that run, or that ended with no record of it");
  assert.equal(out.summary[3], "The daily cap of $10.00 then has $1.80 left until 2026-12-25 00:00 UTC.");
  assert.match(out.summary[4], /^This is the least that was spent\./);
  assert.match(out.summary[5], /^2 runs with a cost are not in it either/);
  assert.deepEqual(await w.confirm(out), { ok: true });
  assert.deepEqual(w.writes, [["budget:usd:2026-12-24", usd(8.2), 172800]]);
});

test("two clicks: the second Confirm of the same preview, and a new preview, both write nothing", async () => {
  const w = fleet().add("ada", { settled: 4 });
  const [one, two] = [await w.preview(), await w.preview()];
  assert.deepEqual(await w.confirm(one), { ok: true });
  assert.match((await w.confirm(two)).invalid, /The spend moved since this preview/);
  assert.match((await w.preview()).unchanged, /^Today's counter holds \$4\.00, and the machines' runs come to \$4\.00, so there is nothing to put back/);
  assert.equal(w.writes.length, 1);
});

test("it never lowers: a counter above the sum is left as it is", async () => {
  const w = fleet().add("ada", { settled: 4 });
  w.counters[w.key("day")] = String(usd(9));
  assert.match((await w.preview()).unchanged, /nothing to put back/);
  assert.equal(w.writes.length, 0);
});

test("a run that ends, or a job that reserves, between the preview and the Confirm writes nothing", async () => {
  const ended = fleet().add("ada", { settled: 4, held: 2 });
  const a = await ended.preview();
  Object.assign(ended.machines.ada, { settled: 4.5, held: 0, runs: 2 });
  assert.match((await ended.confirm(a)).invalid, /a run ended/);
  const reserved = fleet().add("ada", { settled: 4 });
  const b = await reserved.preview();
  reserved.counters[reserved.key("day")] = "500000";
  assert.match((await reserved.confirm(b)).invalid, /The spend moved/);
  // And while the machines answer: the counter was read first, so the write finds another value than it expects.
  const during = fleet().add("ada", { settled: 4 });
  const c = await during.preview();
  during.onAsk = () => { during.counters[during.key("day")] = "500000"; };
  assert.deepEqual(await during.confirm(c), { invalid: "moved" });
  assert.deepEqual([ended.writes, reserved.writes, during.writes], [[], [], []]);
});

test("midnight: yesterday's preview raises nothing today, nor does a day that ends while the machines answer", async () => {
  const w = fleet().add("ada", { settled: 4 });
  w.now = Date.parse("2026-12-24T23:59:59.000Z");
  const out = await w.preview();
  w.now += 2_000;
  assert.match((await w.confirm(out)).invalid, /The spend moved/);
  w.now = Date.parse("2026-12-24T23:59:59.000Z");
  w.onAsk = () => { w.now = Date.parse("2026-12-25T00:00:01.000Z"); };
  assert.match((await w.preview()).refusal, /A new day began while the machines were asked\. Nothing was changed/);
  assert.deepEqual(w.writes, []);
  const skewed = fleet().add("ada", { settled: 4 }).add("bob", { settled: 1, clock: 20 * H });
  assert.match((await skewed.preview()).refusal, /bob's clock is in another day than this console's/);
});

test("a machine whose runs are missing refuses by its name, however the console knows of it", async () => {
  const record = (host, agoH) => ({ host, endedAt: new Date(NOW - agoH * H).toISOString() });
  const base = () => fleet().add("ada", { settled: 4 });
  const seen = base(); seen.records = [record("attic", 2)];
  assert.match((await seen.preview()).refusal, /The counter is not raised, because the sum would be too low: attic is off or not connected, and only its own worker can read its runs\. Nothing was changed/);
  const pinned = base(); pinned.triggers = [{ version: 5, on: { type: "cron", id: "night", pattern: "0 0 1 * *" }, run: { kind: "local", worker: "attic", folder: "/srv/shop", command: "go" } }];
  assert.match((await pinned.preview()).refusal, /attic is off/);
  const told = fleet().add("ada", { settled: 4, hosts: [{ name: "attic", lastMs: NOW - H }] });
  assert.match((await told.preview()).refusal, /attic is off/);
  // Its last run was before the window: nothing of it is in today's counter, though it is in the week's.
  const early = base(); early.records = [record("attic", 30)];
  assert.equal((await early.preview("day")).plan.to, usd(4));
  assert.match((await early.preview("week")).refusal, /attic is off/);
  for (const w of [seen, pinned, told, early]) assert.deepEqual(w.writes, []);
});

test("a machine that is on and cannot say it all refuses with its reason", async () => {
  const refused = async (over) => (await fleet().add("ada", { settled: 4 }).add("bob", { settled: 1, ...over }).preview()).refusal;
  assert.match(await refused({ answer: { state: "refused", reason: "unsupported" }, version: "5.8.1" }), /bob's worker \(version 5\.8\.1\) is from before the console could ask this/);
  assert.match(await refused({ answer: { state: "refused", reason: "logs-unreadable" } }), /bob's worker could not read its run records/);
  assert.match(await refused({ answer: { state: "unknown", reason: "host-did-not-answer" } }), /bob's worker did not answer/);
  assert.match(await refused({ short: ["runs-removed"] }), /bob removes its run records sooner than today began \(PI_LOG_RETENTION_DAYS\)/);
  assert.match(await refused({ short: ["runs-unread"] }), /bob has files of its runs and what they cost that it could not read or write/);
  assert.match(await refused({ short: ["residents"] }), /bob has an always-on automation that may hold money in this counter, and no run record says how much\. Lower the cap until it resets, or raise the counter by hand, as docs\/costs\.md says under When a counter resets/);
  assert.match(await refused({ short: ["holds-unknown"] }), /a job on bob is taking or settling money right now, or what one left in this counter is not known/);
  assert.match(await refused({ short: ["tries-unsaid"] }), /did not write down each try, .* is not known\. That ends when this counter resets\. Lower the cap until it resets, or raise the counter by hand/);
  assert.match(await refused({ hostsMore: 2 }), /holds runs of more machines than it can name/);
  // A machine that goes off between the preview and the Confirm: not a smaller sum.
  const w = fleet().add("ada", { settled: 4 }).add("bob", { settled: 1 });
  w.records = [{ host: "bob", endedAt: new Date(NOW - H).toISOString() }];
  const out = await w.preview();
  w.rows = w.rows.filter((r) => r.name !== "bob");
  assert.match((await w.confirm(out)).invalid, /bob is off/);
  assert.deepEqual(w.writes, []);
});

test("what could not be read refuses, and is never taken for nothing", async () => {
  const make = (over) => Object.assign(fleet().add("ada", { settled: 4 }), over);
  for (const [w, re] of [
    [make({ hosts: { incomplete: "timed out" } }), /list of machines could not be read in full/],
    [make({ hosts: { hosts: undefined, unreachable: "down" } }), /list of machines could not be read in full/],
    [make({ mirror: { unread: true } }), /run records could not be read in full/],
    [make({ recordsThrow: true }), /run records could not be read in full/],
    [make({ valkeyDown: true }), /Valkey did not answer/],
    [make({ triggers: null }), /triggers file does not read/],
    [Object.assign(fleet({ caps: "bad" }), {}).add("ada"), /caps could not be read/],
    [fleet(), /no machine is connected/],
  ]) {
    assert.match((await w.preview()).refusal, re);
    assert.deepEqual(w.writes, []);
  }
  const odd = make({}); odd.counters[odd.key("day")] = "12.5";
  assert.match((await odd.preview()).refusal, /does not hold a whole number/);
  assert.match((await make({}).preview("month")).refusal, /There is no monthly cap in the settings/);
  assert.match((await make({}).preview("year")).refusal, /window must be day, week or month/);
});

test("raising a counter is a person's: an agent, a viewer and a page a job wrote ask nobody", async () => {
  const w = fleet().add("ada", { settled: 4 });
  for (const role of ["agent", "viewer", undefined]) assert.equal((await w.preview("day", { ...w.ctx, session: { role } })).status, 403);
  assert.deepEqual(w.asked, []);
  for (const name of SPEND_ACTION_NAMES) {
    assert.ok(!PAGE_ASKABLE_ACTIONS.includes(name));
    assert.equal(actionAgentPolicy(name).mode, "person");
  }
});

test("which always-on automations keep the button away: any with a day hold, off the triggers file, and not known where it does not read", () => {
  const dir = tempDir("restore-holders-");
  const triggersPath = join(dir, "triggers.json");
  assert.deepEqual(restoreHolders({ triggersPath }), [], "no file is no automation");
  const entry = { purpose: "Sort", image: `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`, command: "/triage --watch", folder: "/srv/residents/triage", worker: "mini2", venue: "local", egress: ["openrouter.ai"] };
  const spends = { ...entry, models: ["openrouter/qwen3-coder"], secrets: { OPENROUTER_API_KEY: "op://ci/openrouter/key" }, dayHoldUsd: "4.00" };
  writeFileSync(triggersPath, JSON.stringify({ version: 15, triggers: [], residents: { quiet: entry, triage: spends } }));
  assert.deepEqual(restoreHolders({ triggersPath }), [{ name: "triage", worker: "mini2" }]);
  writeFileSync(triggersPath, "{ not json");
  assert.equal(restoreHolders({ triggersPath }), null);
});
