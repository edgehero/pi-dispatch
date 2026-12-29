import assert from "node:assert/strict";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { watchStoreFixture } from "./watch-fixture.mjs";
import { dispatchersFixture } from "./dispatcher-fixture.mjs";

// Issue #1359: Watch and a rule's board (the WorkWatchCalm card's watch half) in the states the card names beside the two pages the
// page harness draws: each through the page's own loader over the fixture's store, so the golden says what a store would answer.

const OPERATOR = Object.freeze({ id: "s-watch-goldens-operator", name: "ops", role: "operator" });
const VIEWER = Object.freeze({ id: "s-watch-goldens-viewer", name: "watcher", role: "viewer" });

/** A page of Watch (`watch` or `watch-board`) over `store`, for `role`; `data` is laid over what the loader read. */
export async function drawWatch(name, qs, store, { role = "operator", readOnly = false, data = {} } = {}) {
  const parsed = parsePageQuery(name, new URLSearchParams(qs));
  assert.ok(parsed.query, parsed.refusal);
  const read = await loadPageData(name, parsed.query, { watch: store, ...(name === "watch" ? { dispatchers: dispatchersFixture(NOW).service } : {}), now: () => NOW }, { role, ...(readOnly ? { readOnly } : {}) });
  const result = await renderPage(name, { query: parsed.query, session: role === "operator" ? OPERATOR : VIEWER, data: { ...read, ...data }, readOnly });
  assert.equal(result.status, 200);
  return String(result.html);
}

const fixture = (over = {}) => watchStoreFixture(NOW, over);
const LONG = "checkout-payments-and-refunds-timeouts-in-every-region-of-the-sh";
const SOURCE_LONG = "prod-alerts-from-the-collector-in-the-eu-west-and-us-east-region";
/** A rule of the fixture with `over` laid on it. */
async function rulesWith(over) {
  const [shop, deploys] = await fixture().listRules();
  return [{ ...shop, ...over }, deploys];
}

export const WATCH_DRAW = {
  // The whole page with one rule opened, and as a viewer reads it.
  "watch-rule.operator": () => drawWatch("watch", "rule=shop-5xx", fixture()),
  "watch-all.viewer": () => drawWatch("watch", "", fixture(), { role: "viewer" }),
  // No source and no rule: the page says what a watch is for, and offers the first source's form.
  "watch-none.operator": () => drawWatch("watch", "", fixture({ listSources: async () => [], listRules: async () => [] }), { data: { fileForms: { watchRules: [], watchSources: [] } } }),
  // Its rules and sources, before the first finding.
  "watch-first.viewer": () => drawWatch("watch", "rule=shop-5xx", fixture({ listFindings: async () => [], ruleCounts: async () => ({ today: 0, cooling: 0, coolingUntil: null }) }), { role: "viewer" }),
  // The store could not be read, and the triggers file that does not load: neither is an empty list.
  "watch-unread.viewer": () => drawWatch("watch", "rule=shop-5xx", fixture({ listRules: async () => { throw new Error("valkey did not answer"); } }), { role: "viewer" }),
  "watch-file.operator": () => drawWatch("watch", "rule=shop-5xx", fixture({ listRules: async () => { throw Object.assign(new Error("watch configuration does not load"), { watchConfiguration: "invalid" }); } })),
  // A vendor's own alerts (issue #1323): what each is checked by, and the alerts of one delivery past the 100 it may bring.
  "watch-vendors.operator": async () => {
    const [shop] = await rulesWith({ source: "alerts" });
    return drawWatch("watch", "rule=shop-5xx", fixture({ listSources: async () => [{ id: "alerts", verify: "bearer", format: "alertmanager", maxPerDay: 1000, leftOut: 57 }, { id: "errors", verify: "sentry", format: "sentry", maxPerDay: 1000 }], listRules: async () => [shop] }));
  },
  // Long names and more findings than the list shows: each wraps in its cell, and the list says it is cut.
  "watch-long.operator": async () => {
    const [shop] = await rulesWith({ id: LONG, source: SOURCE_LONG, flow: "triage-incident-with-the-longest-flow-name-a-file-allows" });
    const base = await fixture().listFindings("shop-5xx");
    const many = Array.from({ length: 25 }, (_, i) => ({ ...base[i % base.length], id: `finding-long-${i}`, ruleId: LONG, source: SOURCE_LONG, createdAt: base[i % base.length].createdAt - i * 60_000 }));
    return drawWatch("watch", `rule=${LONG}`, fixture({ listSources: async () => [{ id: SOURCE_LONG, verify: "hmac-sha256" }], listRules: async () => [shop], listFindings: async () => many, ruleCounts: async () => ({ today: 25, cooling: 12, coolingUntil: NOW + 5 * 3_600_000 }) }));
  },
  // A board nothing was adopted on yet, with no finding opened: its issue and its decision models stand.
  "watch-board-none.operator": () => drawWatch("watch-board", "rule=shop-5xx", fixture({ readBoard: async () => ({ ruleId: "shop-5xx", version: 0, frozen: false, blocks: [], versions: [], proposals: [] }) })),
  // A frozen board: Unfreeze stands in Freeze's place, and nothing is adopted.
  "watch-board-frozen.operator": async () => {
    const board = await fixture().readBoard();
    return drawWatch("watch-board", "rule=shop-5xx", fixture({ readBoard: async () => ({ ...board, frozen: true }) }));
  },
  // The board on a read-only console: every block, no button.
  "watch-board-read-only.operator": () => drawWatch("watch-board", "rule=shop-5xx&finding=finding-1", fixture(), { readOnly: true }),
  // The rule's last close was not answered: its issue may not have closed.
  "watch-issue-uncertain.viewer": async () => drawWatch("watch-board", "rule=shop-5xx", fixture({ listRules: async () => rulesWith({ summary: { suppressed: "24", lastIssueStatus: "uncertain", lastIssueReason: "watch-issue-close-uncertain", lastDeliveryAt: String(NOW - 12 * 60_000) } }) }), { role: "viewer" }),
  // A rule that keeps no issue: a finding that is looked into, or ignored, has none.
  "watch-issue-none.viewer": async () => drawWatch("watch-board", "rule=shop-5xx&finding=finding-1", fixture({ listRules: async () => rulesWith({ issue: undefined }) }), { role: "viewer" }),
  // The board's store could not be read.
  "watch-board-unread.viewer": () => drawWatch("watch-board", "rule=shop-5xx", fixture({ readBoard: async () => { throw new Error("valkey did not answer"); } }), { role: "viewer" }),
};
export const WATCH_PANEL_STATES = Object.freeze(Object.keys(WATCH_DRAW));
