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

test("the Timeline view: a seed of references, lanes and dates alone, every item a bar (its forecast, or an estimate after what it depends on), and a table that holds them all", async () => {
  const html = await page("id=web&view=timeline");
  const raw = /data-roadmap-seed="([^"]+)"/.exec(html)?.[1];
  assert.ok(raw, "the chart's seed");
  const seed = JSON.parse(decodeURIComponent(raw));
  assert.deepEqual(seed.rows.map((r) => [r.ref, r.lane, r.after, r.estimated]), [[R(1), "now", [], false], [R(2), "next", [R(1)], false], [R(3), "next", [], true]]);
  assert.equal(seed.rows[0].end - seed.rows[0].start, 3 * 86_400_000);
  assert.ok(seed.rows[2].start >= Date.UTC(2026, 9, 8), "an estimate starts no earlier than today");
  assert.equal(seed.now, NOW);
  for (const secret of ["secret drop reason", "secret goals"]) assert.ok(!decodeURIComponent(raw).includes(secret), `${secret} never reaches the seed`);
  // The flow's one-line reason sits beside its row as the RoadmapGantt card draws it: an operator's to read (set as text by
  // the chart), never in a viewer's seed.
  assert.ok(decodeURIComponent(raw).includes("secret flow reason"), "an operator's seed holds the flow's reason");
  const viewerRaw = /data-roadmap-seed="([^"]+)"/.exec(await page("id=web&view=timeline", "viewer"))?.[1];
  assert.ok(!decodeURIComponent(viewerRaw).includes("secret flow reason"), "a viewer's never does");
  assert.match(html, /\d{4}-\d\d-\d\d \(estimated\)/, "an item with no forecast is drawn as an estimate, and the table says so");
  assert.doesNotMatch(html, /id="p-roadmap-lanes"[^>]*>\s*<div class="card/, "the lanes give way to the timeline");
  assert.match(await page("id=web"), /aria-label="Roadmap view"/, "Lanes or Timeline on the lanes too");
  for (const bad of ["view=gantt", "view=Timeline"]) assert.match(parsePageQuery("project-roadmap", new URLSearchParams(`id=web&${bad}`)).refusal, /view must be lanes or timeline/);
});

test("the Timeline card as the RoadmapGantt card draws it: the open pull request beside its item, the repository filter keeping the view, Update now and when the roadmap was kept", async () => {
  const base = data();
  const two = { ...base.snapshot, projects: { projects: [{ ...base.snapshot.projects.projects[0], members: ["github:acme/web", "github:acme/api"] }] }, triggers: { triggers: [{ index: 0, id: "keeper", roadmap: "web" }] } };
  const facts = { items: [{ ref: "github:acme/web!40", kind: "pr", member: "github:acme/web", closes: [R(2)] }, { ref: R(1), kind: "issue", member: "github:acme/web", closes: [] }], repos: [{ member: "github:acme/web", state: "read" }] };
  const render = async (qs, role = "operator") => {
    const parsed = parsePageQuery("project-roadmap", new URLSearchParams(qs));
    return String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role }, data: { ...base, snapshot: two, roadmap: { ...base.roadmap, facts } }, readOnly: false, theme: null, maxStreams: 4 })).html);
  };
  const html = await render("id=web&view=timeline");
  const seed = JSON.parse(decodeURIComponent(/data-roadmap-seed="([^"]+)"/.exec(html)[1]));
  assert.deepEqual(seed.rows.map((r) => [r.ref, r.pull]), [[R(1), null], [R(2), "github:acme/web!40"], [R(3), null]], "the pull request that closes it, by reference");
  assert.match(html, /href="\/projects\/web\/roadmap\?repo=github%3Aacme%2Fapi&amp;view=timeline"/, "the filter keeps the Timeline");
  assert.match(await render("id=web&view=lanes"), /href="\/projects\/web\/roadmap\?repo=github%3Aacme%2Fapi&amp;view=lanes"/, "and the Lanes, whatever the default");
  assert.match(html, /data-action="roadmap-update-now"|name="action" value="roadmap-update-now"|roadmap-update-now/, "Update now on the Timeline card");
  assert.match(html, /kept <time datetime="2026-10-08T10:00:00\.000Z" title="2026-10-08 10:00 UTC">[^<]+<\/time>, /, "when the roadmap was kept");
  assert.doesNotMatch(await render("id=web&view=timeline", "viewer"), /roadmap-update-now/, "a viewer starts nothing");
});

test("the console's script loads the timeline library on the roadmap's own page alone, and the bundle mounts the roadmap's chart", () => {
  assert.match(CONSOLE_SCRIPT, /roadmapChartPanelId = page === "projects-timeline" \? "p-projects-timeline" : "p-roadmap-timeline"[\s\S]{0,2000}if \(page === "project-roadmap" \|\| page === "projects-timeline"\)/);
  // Issue #1294: a project's own Gantt, for an operator on a console that takes changes, reorders a row in its lane.
  assert.match(CONSOLE_SCRIPT, /piDispatchRoadmapTimeline\(\{ panel: panel, move: slot && panel\.querySelector\("\[data-roadmap-move\]"\) \? boardMove : null \}\)/);
  assert.match(TIMELINE_SCRIPT, /piDispatchRoadmapTimeline/);
  // Text only: the roadmap's chart sets every reference with textContent (`element`), never innerHTML. The bundle is
  // its source's (console-timeline-library.test holds it to a fresh build), so the source is what is read.
  const source = readFileSync(new URL("../src/console/timeline-client.mjs", import.meta.url), "utf8");
  const mount = source.slice(source.indexOf("export function mountRoadmapTimeline"), source.indexOf("window.piDispatchRoadmapTimeline"));
  assert.ok(mount.length > 500);
  assert.doesNotMatch(mount, /innerHTML|insertAdjacentHTML|setAttribute\("style"/);
  // Its arrows (timeline-arrows) carry no title: the add-on writes a title as markup.
  assert.doesNotMatch(mount, /title:/);
});

test("what an item is doing and what depends on what: its parked, held and running runs from the snapshot, by reference, and the scheduler's order", async () => {
  const { itemStatuses, refOfTarget, scheduleRoadmap } = await import("../src/console/roadmap-status.mjs");
  assert.equal(refOfTarget("github", "acme/web#12"), R(12));
  assert.equal(refOfTarget("gitlab", "acme/sub/web!3"), "gitlab:acme/sub/web!3");
  assert.equal(refOfTarget("azure", "Fabrikam/web#77"), "azure:Fabrikam#77", "a work item belongs to its Azure project");
  assert.equal(refOfTarget("local", "local:x"), null);
  const statuses = itemStatuses({
    active: [{ jobId: "gh-1", kind: "github", target: "acme/web#1" }, { jobId: "gh-2" }],
    parked: [{ kind: "github", target: "acme/web#2", jobId: "gh-3", answered: false }, { kind: "github", target: "acme/web#3", jobId: "gh-4", answered: false, reason: "awaiting-approval", approval: { action: "deploy:prod" } }, { kind: "github", target: "acme/web#5", answered: true }],
    held: { rows: [{ jobId: "gh-5", target: "acme/web#4", after: NOW }, { jobId: "gh-6", target: "other/repo#4", after: NOW }] },
  }, ["github:acme/web"]);
  assert.deepEqual(Object.fromEntries([...statuses].map(([ref, s]) => [ref, s])), {
    [R(1)]: { running: [{ jobId: "gh-1" }], parked: [], held: [] },
    [R(2)]: { running: [], parked: [{ by: "question", jobId: "gh-3", since: null }], held: [] },
    [R(3)]: { running: [], parked: [{ by: "approval", action: "deploy:prod", jobId: "gh-4", since: null }], held: [] },
    [R(4)]: { running: [], parked: [], held: [{ until: NOW, jobId: "gh-5" }] },
  });
  // Two at a time from today; #3 waits for #1, its dependency, and a cycle falls back to the lanes' order.
  const day = 86_400_000;
  const bars = scheduleRoadmap([{ ref: R(1), lane: "now" }, { ref: R(2), lane: "now" }, { ref: R(3), lane: "next", after: [R(1)] }, { ref: R(4), lane: "later" }, { ref: R(5), lane: "later", after: [R(6)] }, { ref: R(6), lane: "later", after: [R(5)] }], { now: NOW, slots: 2 });
  const today = Date.UTC(2026, 9, 8);
  assert.deepEqual(bars.map((b) => [b.ref, (b.start - today) / day, (b.end - today) / day]), [[R(1), 0, 3], [R(2), 0, 3], [R(3), 3, 6], [R(4), 3, 6], [R(5), 6, 9], [R(6), 9, 12]]);
  assert.ok(bars.every((b) => b.estimated));
});

test("the Roadmap tab opens in the project's default view, and an address that names one wins", async () => {
  const render = async (qs, view) => {
    const parsed = parsePageQuery("project-roadmap", new URLSearchParams(qs));
    const d = data();
    return String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role: "operator" }, data: { ...d, roadmap: { ...d.roadmap, view } }, readOnly: false, theme: null, maxStreams: 4 })).html);
  };
  assert.match(await render("id=web", "timeline"), /data-roadmap-seed/, "the default is the Gantt: it opens as one");
  assert.doesNotMatch(await render("id=web&view=lanes", "timeline"), /data-roadmap-seed/, "an address that names Lanes wins");
  assert.match(await render("id=web&view=timeline", "lanes"), /data-roadmap-seed/);
  assert.match(await render("id=web&view=timeline", "lanes"), /data-action="roadmap-view"/, "a view other than the default offers to become it");
  assert.doesNotMatch(await render("id=web", "timeline"), /data-action="roadmap-view"/, "the default offers nothing");
  assert.match(await render("id=web", "lanes"), /href="\/projects\/web\/roadmap\?view=timeline"/, "the switch names its view, so a default never hides the other");
});

test("the code check's cases: Azure pull requests, an ambiguous or another project's held row, a forecast out of bounds, a cycle beside its dependant", async () => {
  const { itemStatuses, refOfTarget, scheduleRoadmap } = await import("../src/console/roadmap-status.mjs");
  assert.equal(refOfTarget("azure", "Proj/repo!5"), "azure:Proj/repo!5", "an Azure pull request keeps its repository");
  const held = (rows, members, project) => [...itemStatuses({ held: { rows } }, members, project).keys()];
  assert.deepEqual(held([{ target: "acme/web#3", after: NOW }], ["github:acme/web", "forgejo:acme/web"]), [], "two forges share the path: neither is guessed");
  assert.deepEqual(held([{ target: "acme/web#3", after: NOW, project: "other" }], ["github:acme/web"], "web"), [], "another project's held row");
  assert.deepEqual(held([{ target: "acme/web#3", after: NOW, project: "web" }], ["github:acme/web"], "web"), ["github:acme/web#3"]);
  const day = 86_400_000;
  const [huge] = scheduleRoadmap([{ ref: R(1), lane: "now", forecast: { start: "2026-01-01", days: 100_000_000 } }], { now: NOW, slots: 2 });
  assert.equal(huge.estimated, true, "a forecast past its bound is drawn as an estimate, never a date past the calendar");
  assert.ok(Number.isFinite(new Date(huge.end).getTime()));
  // A after C; B and C after each other. C (on the cycle) goes first, so A never starts before C ends.
  const bars = scheduleRoadmap([{ ref: R(1), lane: "now", after: [R(3)] }, { ref: R(2), lane: "next", after: [R(3)] }, { ref: R(3), lane: "next", after: [R(2)] }], { now: NOW, slots: 2 });
  const of = (ref) => bars.find((b) => b.ref === ref);
  assert.ok(of(R(1)).start >= of(R(3)).end, `A ${of(R(1)).start} after C ${of(R(3)).end}`);
  void day;
});

test("the fleet's timeline: a bar per project for an item two projects hold, an unread or corrupt roadmap named, no snapshot never an empty fleet, and the Projects tabs", async () => {
  const { parsePageQuery: q, renderPage: render } = await import("../src/console/pages.mjs");
  const projects = [{ id: "a", members: ["azure:Proj/web"], roadmap: { mode: "keep", nowLimit: 2 } }, { id: "b", members: ["azure:Proj/api"], roadmap: { mode: "keep", nowLimit: 2 } }, { id: "c", members: ["github:acme/c"], roadmap: { mode: "keep" } }];
  const kept = (p) => ({ current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { version: 1, project: p, lanes: { now: ["azure:Proj#77"], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} } }, proposal: null, pins: {}, last: null, log: [], facts: null });
  const page = async (roadmaps, snapshot = { projects: { projects }, triggers: { triggers: [] }, parked: [] }) => String((await render("projects-timeline", { query: q("projects-timeline", new URLSearchParams("")).query, session: { name: "ops", role: "operator" }, data: { now: NOW, snapshot, roadmaps }, readOnly: false, theme: null, maxStreams: 4 })).html);
  const html = await page({ rows: [{ project: "a", read: kept("a") }, { project: "b", read: kept("b") }, { project: "c", read: { current: { corrupt: true }, proposal: null, pins: {}, last: null, log: [], facts: null } }], more: 2 });
  const seed = JSON.parse(decodeURIComponent(/data-roadmap-seed="([^"]+)"/.exec(html)[1]));
  assert.deepEqual(seed.rows.map((r) => r.id), ["a azure:Proj#77", "b azure:Proj#77"], "one bar per project, each its own id");
  assert.match(html, /c: the roadmap could not be read/);
  assert.match(html, /2 more projects with a roadmap are not drawn/);
  assert.match(html, /aria-label="[^"]*"[^>]*>[\s\S]{0,400}All projects[\s\S]{0,300}Timeline/, "the Projects section's tabs");
  assert.match(await page({ unreadable: "snapshot" }, null), /The roadmaps could not be read/);
});
