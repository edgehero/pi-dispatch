import { test } from "node:test";
import assert from "node:assert/strict";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { FLEET_CARD_SNAPSHOT } from "./helpers/fleet-goldens.mjs";

// Issue #1359 (row 11): the requests of work on other machines this console sent, a log's lines among them, are loaded for an
// operator's page alone: never a viewer's, an agent's, a read-only console's or a page read for the fleet chat, whose loads
// carry no log line whatever the page.

const LOG_ASK = Object.freeze({ host: "build3", op: "resident-log", key: "triage:current", id: "b2".repeat(16), at: NOW - 40_000, by: "ops", state: "applied", reason: "ready", plan: { name: "triage", segments: [], more: 0, current: 42, shown: { segment: 42, lines: ["LOG-LINE-CANARY"], size: 20, cut: false, dropped: 0, long: 0 } } });

async function loaded({ page = "jobs", ...who }) {
  let calls = 0;
  const deps = {
    now: () => NOW,
    fleet: { snapshot: async () => FLEET_CARD_SNAPSHOT(), runsPage: async () => ({ runs: [], mirror: "ok", next: null }), parkedCount: async () => 0 },
    killSwitchPlan: () => null,
    hostCapacity: async () => null,
    hostAsks: () => [],
    elsewhereAsks: async () => { calls += 1; return [LOG_ASK]; },
  };
  const parsed = parsePageQuery(page, "");
  const data = await loadPageData(page, parsed.query, deps, who);
  return { calls, carries: JSON.stringify(data).includes("LOG-LINE-CANARY") };
}

test("an operator's page loads the requests it sent; a viewer's, an agent's, a read-only console's and the fleet chat's never do", async () => {
  assert.deepEqual(await loaded({ role: "operator" }), { calls: 1, carries: true });
  assert.deepEqual(await loaded({ live: true }), { calls: 1, carries: true }, "the live hub's load an operator's stream shows");
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }, { role: "operator", readOnly: true }, { live: true, role: "viewer" }, { role: "operator", page: "fleet" }]) {
    assert.deepEqual(await loaded(who), { calls: 0, carries: false }, JSON.stringify(who));
  }
});
