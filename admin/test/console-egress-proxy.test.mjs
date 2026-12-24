import { test } from "node:test";
import assert from "node:assert/strict";
import { pagePanels } from "../src/console/pages.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

/**
 * Issue #1147: the run page says what the running job's egress check did (the record's `egressProxy`), so a run whose
 * proxy left its network and was not put back is not read as the agent's own network failure. No row for a run without it.
 */

const AT = Date.parse("2026-11-30T12:00:00Z");
const ctxOf = (record) => ({ query: { id: "gh-1" }, session: { name: "operator", role: "operator" }, data: { now: AT, env: {}, run: { record: { jobId: "gh-1", kind: "github", target: "acme/web#1", backend: "local", outcome: "failed", ...record }, source: "local" } }, readOnly: false });
async function row(record) {
  const page = (await pagePanels("run", ctxOf(record))).map((p) => p.html).join("");
  const fact = [...parseDocument(`<html><body>${page}</body></html>`).querySelectorAll("dt")].filter((dt) => dt.textContent === "Egress proxy");
  assert.ok(fact.length < 2, "said once");
  return fact.length === 1 ? fact[0].nextElementSibling.textContent : null;
}

test("the run page: each fact said as far as it is known, and nothing for a run whose check did nothing", async () => {
  const at = "2026-11-30T11:42:00.000Z";
  assert.equal(await row({ egressProxy: { reattached: 1 } }), "Put back on this job's network, or granted again, once.");
  assert.equal(await row({ egressProxy: { reattached: 3 } }), "Put back on this job's network, or granted again, 3 times.");
  assert.equal(await row({ egressProxy: { reattached: 0, lost: { at, why: "connect" } } }), "Left this job's network at 2026-11-30 11:42 UTC and could not be put back: the proxy could not be connected to the job's network again. The run's network errors from then on are not the agent's own.");
  assert.equal(await row({ egressProxy: { reattached: 2, lost: { at, why: "grant-unreadable" } } }), "Put back on this job's network, or granted again, twice. Left this job's network at 2026-11-30 11:42 UTC and could not be put back: the job's private endpoint grant did not read back through the proxy. The run's network errors from then on are not the agent's own.");
  // A proxy that could not be read is never said to have left.
  assert.equal(await row({ egressProxy: { reattached: 0, unread: { at } } }), "The egress check could not read the proxy from 2026-11-30 11:42 UTC (removed, or not answering), so it could not confirm or restore this job's network; network errors from then on may be the proxy's.");
  // A grant that did not hold where the proxy could not be taken off: what the job could still reach.
  assert.equal(await row({ egressProxy: { reattached: 0, lost: { at, why: "grant-unreadable", detach: "blocked" } } }), "At 2026-11-30 11:42 UTC its grant on this job's network did not hold: the job's private endpoint grant did not read back through the proxy, and the proxy stayed on the network (the detach gate refused to take it off), so the job kept the allowlist's reach without its private endpoints.");
  assert.equal(await row({ egressProxy: { reattached: 0, lost: { at, why: "stale-grant-unremovable", detach: "failed" } } }), "At 2026-11-30 11:42 UTC its grant on this job's network did not hold: a grant left at the proxy's new address could not be removed, and the proxy stayed on the network (its disconnect failed), so the job may have reached what that grant names.");
  assert.equal(await row({}), null);
  assert.equal(await row({ egressProxy: { reattached: 0, lost: { at, why: "<b>said</b>" } } }), null, "a word outside the closed list is no row");
});

test("/api/run carries the same fact, rebuilt, and nothing for a run without it", async () => {
  const { safeRunOf } = await import("../src/console/run-api.mjs");
  const lost = { jobId: "gh-1", egressProxy: { reattached: 1, lost: { at: "2026-11-30T11:42:00.000Z", why: "connect" }, extra: "x" } };
  assert.deepEqual(safeRunOf("gh-1", lost).egressProxy, { reattached: 1, lost: { at: "2026-11-30T11:42:00.000Z", why: "connect" } });
  assert.equal(Object.hasOwn(safeRunOf("gh-1", { jobId: "gh-1" }), "egressProxy"), false);
});
