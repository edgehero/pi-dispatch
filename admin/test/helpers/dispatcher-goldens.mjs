import assert from "node:assert/strict";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { watchStoreFixture } from "./watch-fixture.mjs";
import { dispatchersDocument, dispatchersFixture, RELEASE_FINDING, startsDocument, startsFixture, WORKFLOW_ID } from "./dispatcher-fixture.mjs";

// Issue #1359: Learning, the WorkWatchCalm card's dispatchers, in the states the card names beside the three pages the page harness
// draws: each through the page's own loader and the console's own read (`makeDispatchersService`) over the card's day, so a golden
// says what the read would answer.

const OPERATOR = Object.freeze({ id: "s-dispatcher-goldens-operator", name: "ops", role: "operator" });
const VIEWER = Object.freeze({ id: "s-dispatcher-goldens-viewer", name: "watcher", role: "viewer" });
const AGENT = Object.freeze({ id: "s-dispatcher-goldens-agent", name: "helper", role: "agent" });
const MIN = 60_000;
const H = 60 * MIN;
const at = (hh, mm) => Date.UTC(new Date(NOW).getUTCFullYear(), new Date(NOW).getUTCMonth(), new Date(NOW).getUTCDate(), hh, mm);

/** Watch, which lists every dispatcher (`qs` empty), or one dispatcher's page at `qs`, over `fixture` (a `dispatchersFixture` answer), for `role`, on a console that takes changes unless `readOnly`. */
export async function drawDispatchers(qs, fixture = dispatchersFixture(NOW), { role = "operator", readOnly = false } = {}) {
  const name = qs === "" ? "watch" : "dispatchers";
  const parsed = parsePageQuery(name, new URLSearchParams(qs));
  assert.ok(parsed.query, parsed.refusal);
  const data = await loadPageData(name, parsed.query, { dispatchers: fixture.service, ...(name === "watch" ? { watch: watchStoreFixture(NOW) } : {}), now: () => NOW }, { role, ...(readOnly ? { readOnly } : {}) });
  const result = await renderPage(name, { query: parsed.query, session: role === "operator" ? OPERATOR : role === "agent" ? AGENT : VIEWER, data, readOnly });
  assert.equal(result.status, 200);
  return String(result.html);
}

const workflowPage = (workflow, { role = "operator", more = [] } = {}) => drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, dispatchersFixture(NOW, { over: { workflow, more } }), { role });
const startsPage = (options = {}, who = {}) => drawDispatchers(`id=release-watch&wf=${WORKFLOW_ID}`, startsFixture(NOW, options), who);
const LONG_ID = "nightly-release-and-error-budget-watch-dispatch";
const LONG_RULE = "checkout-payments-and-refunds-timeouts-in-every-region-of-the-sh";

export const DISPATCHER_DRAW = {
  // No dispatcher in the triggers file: the page says what one reads, and how to add one.
  "dispatchers-none.operator": () => drawDispatchers("", dispatchersFixture(NOW, { document: () => JSON.stringify({ ...dispatchersDocument(), dispatchers: {} }) })),
  // Valkey did not answer: each dispatcher's counts and day are not known, which is no empty list.
  "dispatchers-unread.viewer": async () => {
    const down = async () => { throw new Error("valkey did not answer"); };
    const redis = { get: down, mget: down, hgetall: down, smembers: down, scard: down, zrevrange: down, strlen: down };
    return drawDispatchers("", dispatchersFixture(NOW, { redis }), { role: "viewer" });
  },
  // The triggers file does not load: its dispatchers are not shown, which is no empty list.
  "dispatchers-file.operator": () => drawDispatchers("", dispatchersFixture(NOW, { document: () => "{ not json" })),
  // Every dispatcher on a read-only console: no Pause, no Resume.
  "dispatchers-read-only.operator": () => drawDispatchers("", dispatchersFixture(NOW), { readOnly: true }),
  // A dispatcher paused by ops at 07:10: its banner, its lane's pause, and Resume, which previews what it may spend.
  "dispatchers-paused.operator": () => drawDispatchers("", dispatchersFixture(NOW, { over: { paused: { by: "ops", at: at(7, 10) } } })),
  "dispatcher-paused.operator": () => drawDispatchers("id=infra-dispatch", dispatchersFixture(NOW, { over: { paused: { by: "ops", at: at(7, 10) } } })),
  // At its dollar limit before its decision limit: four events over it, nothing called for them.
  "dispatcher-capped.operator": () => drawDispatchers("id=infra-dispatch", dispatchersFixture(NOW, { over: { day: { decisions: "6", settledMicros: "20000", capped: "4", answered: "5", reviewNeeded: "0" } } })),
  // A workflow in each of its states (waiting is the page harness's `dispatcher-workflow`).
  "workflow-running.operator": () => workflowPage({ phase: "running", step: 3, heldMicros: 100_000, stepStartedAt: at(15, 36), wakes: [at(15, 28), at(15, 36)], wakeAt: null, wokenBy: null }),
  "workflow-review.operator": () => workflowPage({ phase: "review", wakeAt: null, updatedAt: at(15, 31), steps: [{ n: 1, startedAt: at(15, 14), endedAt: at(15, 18), attempt: 0, next: "wait", costMicros: 50_000, minutes: 10 }, { n: 2, startedAt: at(15, 28), endedAt: at(15, 31), attempt: 0, next: "review", costMicros: 40_000 }] }),
  "workflow-paused.operator": () => workflowPage({ phase: "paused", pausedFrom: "waiting", wakeAt: null, updatedAt: at(15, 35) }),
  "workflow-refused.viewer": () => workflowPage({ phase: "refused", reason: "dispatcher-config-changed", wakeAt: null, updatedAt: at(15, 46) }, { role: "viewer" }),
  "workflow-finished.viewer": () => workflowPage({ phase: "finished", wakeAt: null, updatedAt: at(15, 38), steps: [{ n: 1, startedAt: at(15, 14), endedAt: at(15, 18), attempt: 0, next: "wait", costMicros: 50_000, minutes: 10 }, { n: 2, startedAt: at(15, 28), endedAt: at(15, 31), attempt: 0, next: "wait", costMicros: 40_000, minutes: 5 }, { n: 3, startedAt: at(15, 36), endedAt: at(15, 38), attempt: 0, next: "finish", costMicros: 30_000 }], step: 3, spentMicros: 120_000, checkpointStep: 3 }, { role: "viewer" }),
  "workflow-expired.viewer": () => workflowPage({ phase: "expired", reason: "workflow-expired", wakeAt: null, startedAt: NOW - 25 * H, updatedAt: NOW - H, wakes: [] }, { role: "viewer" }),
  "workflow-cancelled.viewer": () => workflowPage({ phase: "cancelled", reason: "workflow-cancelled", wakeAt: null, updatedAt: at(15, 36) }, { role: "viewer" }),
  // A workflow the store keeps no more: it never started, or ended more than 15 days ago.
  "workflow-gone.viewer": () => drawDispatchers(`id=release-watch&wf=${"c".repeat(32)}`, dispatchersFixture(NOW), { role: "viewer" }),
  // Issue #1268: what it may start, what it started and what it suggests, on its own page and in the count of every one.
  "dispatchers-suggest.operator": () => drawDispatchers("", startsFixture(NOW)),
  "dispatcher-starts.operator": () => startsPage(),
  "dispatcher-starts.viewer": () => startsPage({}, { role: "viewer" }),
  "dispatcher-starts-agent.viewer": () => startsPage({}, { role: "agent" }),
  // A person emptied its list since: what it had started stands.
  "dispatcher-starts-emptied.operator": () => drawDispatchers("id=release-watch", dispatchersFixture(NOW, { redis: startsFixture(NOW).redis, document: () => JSON.stringify(startsDocument(({ starts, proposes, ...rest }) => rest)) })),
  "dispatcher-starts-read-only.operator": () => startsPage({}, { readOnly: true }),
  // A person let upgrade start by itself, and somebody stopped every start since.
  "dispatcher-starts-stopped.operator": () => startsPage({ starts: { on: { name: "upgrade", by: "sam", at: at(9, 0) }, stopped: { by: "ops", role: "person", at: at(7, 10) } } }),
  // Nothing was asked for yet, and nothing is suggested.
  "dispatcher-starts-new.operator": () => startsPage({ starts: { none: true } }),
  // Its list is empty: its steps only read.
  "dispatcher-starts-none.viewer": () => startsPage({ document: startsDocument(({ starts, proposes, ...rest }) => rest), starts: { none: true } }, { role: "viewer" }),
  // Valkey did not answer what it started: said, and never an empty list.
  "dispatcher-starts-unread.operator": () => {
    const f = startsFixture(NOW);
    const read = f.redis.hgetall;
    f.redis.hgetall = async (k) => { if (k.startsWith("dispatcher:start:")) throw new Error("valkey did not answer"); return read(k); };
    return drawDispatchers("id=release-watch", f);
  },
  // The longest names the file takes: a dispatcher's id of 48 characters and a rule's of 64, wrapped in their places.
  "dispatchers-long.operator": () => {
    const doc = dispatchersDocument();
    const long = { ...doc.dispatchers["infra-dispatch"], inputs: [{ watchRule: LONG_RULE }, { watchRule: "deploys" }] };
    const rule = { ...doc.triggers[0], on: { ...doc.triggers[0].on, id: LONG_RULE } };
    const text = JSON.stringify({ ...doc, triggers: [rule, doc.triggers[1]], dispatchers: { [LONG_ID]: long, "release-watch": doc.dispatchers["release-watch"] } });
    return drawDispatchers("", dispatchersFixture(NOW, { document: () => text }));
  },
};
export const DISPATCHER_PANEL_STATES = Object.freeze(Object.keys(DISPATCHER_DRAW));
export { RELEASE_FINDING };
