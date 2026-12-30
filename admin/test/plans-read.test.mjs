/**
 * What the pages say of the plans (issue #1361), over what the machines really published: the worker's own reader makes each
 * state here from the keys as Valkey holds them. A live machine that publishes nothing has no connections file, which is no
 * failure and nothing missing; only a status that did not arrive whole may hide a plan; and what was read is always drawn.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { readSubscriptionStatus } from "@edgehero/pi-dispatch/subscription-status";
import { connectionsSubscriptionAuth } from "../src/console/panels/logins.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { subscriptionAuthForAgent, subscriptionAuthView } from "../src/subscription-auth-view.mjs";
import { drawFleetPage, fleetSnapshot } from "./helpers/fleet-goldens.mjs";
import { quietQueue } from "./helpers/fleet-reader-fakes.mjs";
import { drawModels } from "./helpers/models-goldens.mjs";
import { drawSpend } from "./helpers/spend-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const NOW = Date.UTC(2026, 6, 19, 12, 0);
const HOSTS = ["mini1", "build3", "gpu1"];
const UNREAD = "What the plans have left could not be read."; const UNREAD_SPEND = "What the plans and the credit they include have left could not be read.";
const MISSING = "What a machine says of its plans was not read whole, so one may be missing here.";
const PLAN = Object.freeze({
  id: "claude-work", provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", ownerHost: "mini1", active: true, compatibility: "verified", state: "connected", extraUsage: "disabled",
  quota: { observedAt: NOW - 60_000, fresh: true, state: "available", windows: [{ id: "five-hour", window: "five-hour", scope: "account", usedPercent: 41, resetAt: null, state: "available" }] },
});
const says = (...connections) => JSON.stringify({ state: "ready", partial: false, connections });
/** The status as the reader answers it, of `keys`, a machine's name to what its key holds; a name without one published nothing. */
const statusOf = (keys, hosts = HOSTS) => readSubscriptionStatus({ get: async (key) => keys[key.split(":").at(-1)] ?? null }, hosts);
const wordsOf = (page) => String(page).replace(/<script[^]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

/** Each page that draws the plans, over one status: Spend, Models, Models in full, Connections and mini1's settings, their words. */
async function pagesOver(status) {
  const view = subscriptionAuthView(status, { now: NOW });
  return {
    spend: wordsOf(await drawSpend("insights", { plans: status })),
    models: wordsOf(await drawModels("models", { change: (m) => { m.subscriptionAuth = view; m.keyReads = []; } })),
    full: wordsOf(await drawModels("models-all", { change: (m) => { m.subscriptionAuth = view; m.keyReads = []; } })),
    connections: wordsOf(connectionsSubscriptionAuth({ now: NOW, role: "viewer", data: { connections: { subscriptionAuth: view } } })),
    settings: wordsOf(await drawFleetPage("host-settings", { name: "mini1", snap: fleetSnapshot({ subscriptionAuth: status }) })),
  };
}
const holds = (pages, sentence) => Object.entries(pages).filter(([, text]) => text.includes(sentence)).map(([name]) => name);

test("no machine publishes a plan: nothing failed and nothing is missing, and no page says more than that none was said", async () => {
  const status = await statusOf({});
  assert.deepEqual([status.partial, status.missing, status.silent], [true, false, true]);
  const pages = await pagesOver(status);
  assert.deepEqual([holds(pages, UNREAD), holds(pages, MISSING)], [[], []]);
  assert.deepEqual(holds(pages, "No machine says that a plan is signed in."), ["spend", "models", "full"]);
  assert.deepEqual(holds(pages, "No machine reports a subscription connection."), ["connections"]);
  assert.match(pages.settings, /Subscriptions it owns none that it reports/);
  assert.doesNotMatch(pages.spend, /No plan is signed in/, "a machine that says nothing did not say that");
});

test("one machine of three has a plan: it is drawn with what it has left, and the two without one are nothing missing", async () => {
  const status = await statusOf({ mini1: says(PLAN) });
  assert.deepEqual([status.partial, status.missing, status.silent], [true, false, true]);
  const pages = await pagesOver(status);
  assert.deepEqual([holds(pages, UNREAD), holds(pages, MISSING), holds(pages, "Partial subscription observations")], [[], [], []]);
  assert.deepEqual(holds(pages, "41%"), ["spend", "models", "full", "connections"]);
  assert.deepEqual(holds(pages, "claude-work"), ["full", "connections", "settings"], "Models in full names it with until when it is signed in (issue #1756)");
  assert.match(pages.settings, /Subscriptions it owns claude-work (?!, and maybe)/);
});

test("all three machines say what they hold: the plan alone, or that none is signed in", async () => {
  const all = await statusOf({ mini1: says(PLAN), build3: says(), gpu1: says() });
  assert.deepEqual([all.state, all.partial, all.missing, all.silent], ["ready", false, false, false]);
  const pages = await pagesOver(all);
  assert.deepEqual([holds(pages, UNREAD), holds(pages, MISSING), holds(pages, "41%")], [[], [], ["spend", "models", "full", "connections"]]);
  const none = await pagesOver(await statusOf({ mini1: says(), build3: says(), gpu1: says() }));
  assert.deepEqual(holds(none, "No plan is signed in"), ["spend", "models", "full"]);
  assert.deepEqual(holds(none, "No subscription connection is configured."), ["connections"]);
});

test("a status that was damaged or cut may hide a plan, which is said beside what was read", async () => {
  const many = Array.from({ length: 65 }, (_, i) => `m${i}`);
  for (const [what, status] of [
    ["damaged", await statusOf({ mini1: says(PLAN), build3: "{" })],
    ["calls itself partial", await statusOf({ mini1: says(PLAN), build3: JSON.stringify({ state: "ready", partial: true, connections: [] }) })],
    ["a row that names no owner", await statusOf({ mini1: says(PLAN), build3: says({ id: "x" }) })],
    ["a machine past the bound", await statusOf({ m0: says({ ...PLAN, ownerHost: "m0" }) }, many)],
    ["its owner did not say", await statusOf({ build3: says(PLAN) })],
  ]) {
    assert.equal(status.missing, true, what);
    const pages = await pagesOver(status);
    assert.deepEqual([holds(pages, UNREAD), holds(pages, MISSING), holds(pages, "Partial subscription observations")], [[], ["spend", "models", "full"], ["connections"]], what);
    if (what !== "its owner did not say") assert.deepEqual(holds(pages, "41%"), ["spend", "models", "full", "connections"], what);
  }
  const damaged = await statusOf({ build3: "{" });
  const alone = await pagesOver(damaged);
  assert.deepEqual(holds(alone, MISSING), ["spend", "models", "full", "connections"]);
  assert.doesNotMatch(alone.spend, /No plan is signed in|No machine says/);
  const edit = wordsOf(await drawModels("models-edit", { change: (m) => { m.subscriptionAuth = subscriptionAuthView(damaged, { now: NOW }); } }));
  assert.match(edit, /What a machine says of its plans was not read whole, so one may be missing here/);
  for (const page of [edit, alone.connections]) assert.doesNotMatch(page, /status not published/);
  assert.match(alone.settings, /Subscriptions it owns none that it reports/, "another machine's damaged status says nothing of this one's");
  assert.match((await pagesOver(await statusOf({ mini1: "{" }))).settings, /Subscriptions it owns not known: what it says of them was not read/);
});

test("a status nobody read says so, and says nothing of what is signed in", async () => {
  const pages = await pagesOver({ state: "unavailable", partial: true, connections: [] });
  // Spend says it of the credit too (issue #1606).
  assert.deepEqual([holds(pages, UNREAD), holds(pages, UNREAD_SPEND)], [["models", "full"], ["spend"]]);
  assert.deepEqual(holds(pages, "Subscription status not known"), ["connections"]);
  assert.match(pages.settings, /Subscriptions it owns not known/);
  assert.deepEqual([holds(pages, MISSING), holds(pages, "plan is signed in")], [[], []]);
  assert.ok((wordsOf(await drawSpend("insights", { plans: null }))).includes(UNREAD_SPEND));
});

test("an agent's copy keeps what the status did not say", async () => {
  for (const [keys, marks] of [[{}, ["ready", false, true]], [{ mini1: "{" }, ["ready", true, true]], [{ mini1: says(PLAN), build3: says(), gpu1: says() }, ["ready", false, undefined]]]) {
    const copy = subscriptionAuthForAgent(subscriptionAuthView(await statusOf(keys), { now: NOW }));
    assert.deepEqual([copy.state, copy.partial, copy.silent], marks);
  }
});

test("a registry that was not read is no fleet without plans, and one read in part may lack a machine with one", async () => {
  const logsDir = tempDir("pd-1361-plans-");
  let answer = { unreachable: "timed out" };
  const row = { name: "mini1", routes: "true", beatAt: "1", startedAt: "5", staleMs: 1_000 };
  const redis = { on() {}, disconnect() {}, async get(key) { return key.endsWith("subscription-status:mini1") ? says(PLAN) : null; }, async mget(...keys) { return keys.map(() => null); } };
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 }, { makeQueueFn: quietQueue(), parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => answer });
  const marks = async () => { const got = await reader.subscriptionAuth(); return [got.state, got.missing, got.connections.length]; };
  try {
    assert.deepEqual(await marks(), ["unavailable", undefined, 0], "which machines to ask was not known");
    answer = { hosts: [row], incomplete: "1 of 2 host rows not read" };
    assert.deepEqual(await marks(), ["partial", true, 1]);
    answer = { hosts: [row] };
    assert.deepEqual(await marks(), ["ready", false, 1]);
    answer = { hosts: [] };
    assert.deepEqual(await marks(), ["partial", false, 0], "no machine is on: none says anything");
  } finally {
    await reader.dispose();
  }
});
