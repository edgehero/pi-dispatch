/** Home over a deployment with health targets (issue #1316): the console's own load and draw, with the health read stood in for. */
import assert from "node:assert/strict";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";

const HOUR = 3_600_000;
const target = (over) => ({ id: "issues", measure: "open-items", repo: "github:acme/api", max: 10, state: "off", value: 14, atLeast: false, at: NOW - 60_000, valueAt: NOW - 60_000, offSince: NOW - 2 * HOUR, unknown: null, issues: [], ...over });
/** One target off, one met, and one its forge did not answer for a moment ago. */
export const HOME_HEALTH = Object.freeze({ sources: [{ project: "api", intervalMinutes: 60, targets: [target(), target({ id: "ci", measure: "ci-red-hours", max: 2, state: "met", value: 0, offSince: null })] }, { project: "web", intervalMinutes: 60, targets: [target({ id: "old", measure: "oldest-open-days", state: "unknown", value: null, offSince: null, unknown: { reason: "forge-timeout", since: NOW - HOUR } })] }], projects: {} });

export const drawHomeHealth = (opts = {}) => drawHomeWith({ health: async () => HOME_HEALTH, ...opts });
/** Home over `snapshot` with these reads beside it; a read left out is one this console has not. */
export async function drawHomeWith({ role = "operator", snapshot = null, health, deps = {} } = {}) {
  const held = typeof snapshot === "function" ? await snapshot() : snapshot;
  const parsed = parsePageQuery("overview", new URLSearchParams());
  const fleet = { snapshot: async () => held ?? { readAt: NOW, work: { read: "whole", projects: 0, lanes: {}, cards: {} } }, ...(health === undefined ? {} : { health }) };
  const data = await loadPageData("overview", parsed.query, { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" }, ...deps }, { role });
  const drawn = await renderPage("overview", { query: parsed.query, session: { name: "ops", role }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 });
  assert.equal(drawn.status, 200);
  return String(drawn.html);
}
