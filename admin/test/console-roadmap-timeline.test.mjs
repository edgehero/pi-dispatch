import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { TIMELINE_SCRIPT } from "../src/console/timeline-assets.generated.mjs";

// Issue #1254: the Roadmap tab's Timeline view: its forecasts drawn by the console's timeline library from a seed of
// references, lanes and dates alone, over a table of the same facts.

const NOW = Date.UTC(2026, 9, 8, 12);
const R = (n) => `github:acme/web#${n}`;
const data = (extra = {}) => ({
  now: NOW,
  snapshot: { projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep", goals: "secret goals", nowLimit: 2, movesPerUpdate: 3, alone: ["reorder"] } }] }, triggers: { triggers: [] }, parked: [] },
  roadmap: { current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { version: 1, project: "web", lanes: { now: [R(1)], next: [R(2), R(3)], later: [], notPlanned: [{ ref: R(4), why: "secret drop reason" }] }, why: { [R(1)]: "secret flow reason <b>" }, forecast: { [R(1)]: { start: "2026-10-07", days: 3 }, [R(2)]: { start: "2026-10-10", days: 2 } }, dependsOn: { [R(2)]: [R(1)] } } }, proposal: null, pins: {}, last: null, log: [], facts: null },
  ...extra,
});

async function page(qs, role = "operator") {
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams(qs));
  assert.ok(parsed.query, parsed.refusal);
  return String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role }, data: data(), readOnly: false, theme: null, maxStreams: 4 })).html);
}

test("the Timeline view: a seed of references, lanes and dates alone, and a table that holds every item, forecast or not", async () => {
  const html = await page("id=web&view=timeline");
  const raw = /data-roadmap-seed="([^"]+)"/.exec(html)?.[1];
  assert.ok(raw, "the chart's seed");
  const seed = JSON.parse(decodeURIComponent(raw));
  assert.deepEqual(seed.rows.map((r) => [r.ref, r.lane, r.after]), [[R(1), "now", []], [R(2), "next", [R(1)]]]);
  assert.equal(seed.rows[0].end - seed.rows[0].start, 3 * 86_400_000);
  assert.equal(seed.now, NOW);
  for (const secret of ["secret flow reason", "secret drop reason", "secret goals"]) assert.ok(!decodeURIComponent(raw).includes(secret), `${secret} never reaches the seed`);
  assert.match(html, /no forecast/, "an item with no forecast is in the table");
  assert.doesNotMatch(html, /id="p-roadmap-lanes"[^>]*>\s*<div class="card/, "the lanes give way to the timeline");
  assert.match(await page("id=web"), /aria-label="Roadmap view"/, "Lanes or Timeline on the lanes too");
  for (const bad of ["view=gantt", "view=Timeline"]) assert.match(parsePageQuery("project-roadmap", new URLSearchParams(`id=web&${bad}`)).refusal, /view must be lanes or timeline/);
});

test("the console's script loads the timeline library on the roadmap's own page alone, and the bundle mounts the roadmap's chart", () => {
  assert.match(CONSOLE_SCRIPT, /page === "project-roadmap"[\s\S]{0,400}p-roadmap-timeline/);
  assert.match(CONSOLE_SCRIPT, /piDispatchRoadmapTimeline\(\{ panel: roadmapPanel \}\)/);
  assert.match(TIMELINE_SCRIPT, /piDispatchRoadmapTimeline/);
  // Text only: the roadmap's chart sets every reference with textContent (`element`), never innerHTML. The bundle is
  // its source's (console-timeline-library.test holds it to a fresh build), so the source is what is read.
  const source = readFileSync(new URL("../src/console/timeline-client.mjs", import.meta.url), "utf8");
  const mount = source.slice(source.indexOf("export function mountRoadmapTimeline"), source.indexOf("window.piDispatchRoadmapTimeline"));
  assert.ok(mount.length > 500);
  assert.doesNotMatch(mount, /innerHTML|insertAdjacentHTML|setAttribute\("style"/);
});
