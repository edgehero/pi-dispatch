import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { roadmapModel, roadmapTimelineRows } from "../src/console/panels/roadmap.mjs";

// Issue #1254: the Roadmap tab's timeline: its forecasts drawn from references, lanes and dates alone, over a table of the same
// facts; since issue #1363 drawn by the server as the WorkRoadmap card draws it, beside the lanes on one page.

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

/** Issue #1363: the timeline's rows as the server draws them (`roadmap-gantt.mjs`), from the page's own model. */
function barsOf(qs, d, role = "operator") {
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams(qs));
  const m = roadmapModel({ query: parsed.query, role, readOnly: false, data: d, now: d.now });
  return roadmapTimelineRows(m, d.now);
}
const svgOf = (html) => /<svg class="gt"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? "";

test("the timeline: references, lanes and dates alone, every item a bar (its forecast, or an estimate after what it depends on), and a table that holds them all", async () => {
  const html = await page("id=web&view=timeline");
  const rows = barsOf("id=web", data());
  assert.deepEqual(rows.map((r) => [r.ref, r.lane, r.after, r.estimated]), [[R(1), "now", [], false], [R(2), "next", [R(1)], false], [R(3), "next", [], true]]);
  assert.equal(rows[0].end - rows[0].start, 3 * 86_400_000);
  assert.ok(rows[2].start >= Date.UTC(2026, 9, 8), "an estimate starts no earlier than today");
  const svg = svgOf(html);
  assert.ok(svg, "the server draws it on the page itself");
  assert.equal([...svg.matchAll(/<text class="gt-ref"/g)].length, 3, "a row each");
  assert.match(svg, /<rect class="gt-b gt-b--later"/, "an estimate, dashed and grey");
  assert.match(svg, /<rect class="gt-b gt-b--plan"/, "a forecast, dashed in the running tint");
  // Nothing the flow or the person wrote: references, lanes and dates. The flow's reason is the lane's, an operator's.
  for (const secret of ["secret drop reason", "secret goals", "secret flow reason"]) assert.ok(!svg.includes(secret), `${secret} never reaches the timeline`);
  assert.match(html, /<td data-l="Until">\d+ \w{3} \(estimated\)<\/td>/, "an item with no forecast is drawn as an estimate, and the table says so");
  assert.ok(/<\/nav>\s*<section id="p-wptc-chart" data-panel><div class="wf-card">/.test(html), "a tab of its own (#1674), its bars first (#1792)");
  for (const bad of ["view=gantt", "view=Timeline"]) assert.match(parsePageQuery("project-roadmap", new URLSearchParams(`id=web&${bad}`)).refusal, /view must be lanes or timeline/);
  for (const bad of ["range=1w", "range=All"]) assert.match(parsePageQuery("project-roadmap", new URLSearchParams(`id=web&${bad}`)).refusal, /range must be 2w or all/);
});

test("the timeline on its tab: the open pull request beside its item, the repository filter keeping the view, Update now and when the roadmap was kept", async () => {
  const base = data();
  const two = { ...base.snapshot, projects: { projects: [{ ...base.snapshot.projects.projects[0], members: ["github:acme/web", "github:acme/api"] }] }, triggers: { triggers: [{ index: 0, id: "keeper", roadmap: "web" }] } };
  const facts = { items: [{ ref: "github:acme/web!40", kind: "pr", member: "github:acme/web", closes: [R(2)] }, { ref: R(1), kind: "issue", member: "github:acme/web", closes: [] }], repos: [{ member: "github:acme/web", state: "read" }] };
  const d = { ...base, snapshot: two, roadmap: { ...base.roadmap, facts } };
  const render = async (qs, role = "operator") => {
    const parsed = parsePageQuery("project-roadmap", new URLSearchParams(qs));
    return String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role }, data: d, readOnly: false, theme: null, maxStreams: 4 })).html);
  };
  const html = await render("id=web&view=timeline");
  assert.deepEqual(barsOf("id=web", d).map((r) => [r.ref, r.pull]), [[R(1), null], [R(2), "github:acme/web!40"], [R(3), null]], "the pull request that closes it, by reference");
  assert.match(html, /href="\/projects\/web\/roadmap\?repo=github%3Aacme%2Fapi&amp;view=timeline"/, "the filter keeps the view the address names");
  assert.match(await render("id=web&view=lanes"), /href="\/projects\/web\/roadmap\?repo=github%3Aacme%2Fapi&amp;view=lanes"/, "whatever the default");
  assert.match(html, /<div class="wf-head__end"><form class="act" data-action="roadmap-update-now"/, "Update now at the head's end, as the card draws it");
  assert.match(html, /<b>Last update<\/b><small><time datetime="2026-10-08T10:00:00\.000Z"[^>]*>[^<]+<\/time><\/small>/, "when the roadmap was kept");
  assert.doesNotMatch(await render("id=web&view=timeline", "viewer"), /roadmap-update-now/, "a viewer starts nothing");
});

test("no roadmap page loads the timeline library: a project's own timeline and every project's are the server's (#1363)", () => {
  // The library is the run timeline's alone now: the one place the script loads it is that page's.
  assert.equal(CONSOLE_SCRIPT.split('"/static/timeline.js"').length - 1, 1, "loaded in one place");
  // Issue #1721: in one function, which nothing but that page's own block calls, once its line is open.
  assert.equal(CONSOLE_SCRIPT.split("mountRunTimeline()").length - 1, 3, "the function and its two calls");
  assert.match(CONSOLE_SCRIPT, /function mountRunTimeline\(\) \{[\s\S]{0,1600}timelineJs\.src = "\/static\/timeline\.js"/);
  assert.match(CONSOLE_SCRIPT, /\n  if \(page === "timeline" && [^\n]*\{\n(?:[^\n]*\n){0,3}[^\n]*mountRunTimeline\(\);[^\n]*\n(?:[^\n]*\n){0,3}[^\n]*mountRunTimeline\(\);\n  \}/, "the run timeline's");
  assert.doesNotMatch(CONSOLE_SCRIPT, /piDispatchRoadmapTimeline|data-roadmap-seed|data-roadmap-move/, "no roadmap chart is mounted");
  // The board's line still speaks for a project's timeline drawn with draggable rows.
  assert.match(CONSOLE_SCRIPT, /document\.querySelector\("\[data-board-menu\]"\) \|\| document\.querySelector\("svg\[data-roadmap-rows\]"\)\)\) boardLine\(\);/);
});

test("a row of the project's own timeline is dragged within its lane by an operator who may move it: the drawing names each row's item and lane, the board's script mounts on it, and a viewer or a console that takes no changes gets none", async () => {
  const draw = async (role, readOnly = false) => {
    const parsed = parsePageQuery("project-roadmap", new URLSearchParams("id=web&view=timeline"));
    return svgOf(String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role }, data: data(), readOnly, theme: null, maxStreams: 4 })).html));
  };
  const svg = await draw("operator");
  assert.match(svg, /<svg class="gt" [^>]*data-roadmap-rows="web">/, "the drawing names the project whose rows move");
  assert.deepEqual([...svg.matchAll(/<g class="gt-row" data-ref="([^"]+)" data-lane="(\w+)">/g)].map((m) => [m[1], m[2]]), [[R(1), "now"], [R(2), "next"], [R(3), "next"]], "each row of Now, Next and Later, in the lane's order");
  assert.equal([...svg.matchAll(/<rect class="gt-hit" x="0" y="[\d.]+" width="246" height="30"\/>/g)].length, 3, "a band under each label to take hold of");
  for (const [role, readOnly] of [["viewer", false], ["operator", true]]) {
    const other = await draw(role, readOnly);
    assert.ok(other.includes('<g class="gt-row">'), `${role}${readOnly ? ", read-only" : ""}: the rows are drawn`);
    assert.doesNotMatch(other, /data-roadmap-rows|data-ref=|gt-hit/, `${role}${readOnly ? ", read-only" : ""}: nothing moves`);
  }
  // A Done row never moves (the working golden holds three), nor an item closed on the forge (the last read holds no #2).
  const golden = svgOf(readFileSync(new URL("./fixtures/console/panels/roadmap-gantt.operator.html", import.meta.url), "utf8"));
  assert.equal([...golden.matchAll(/<g class="gt-row">/g)].length, 3, "the three Done rows name no item");
  const d = data();
  d.roadmap.facts = { at: "2026-10-08T10:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read" }], items: [R(1), R(3)].map((ref) => ({ ref, member: "github:acme/web", kind: "issue", draft: false, updatedAt: NOW, blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) };
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams("id=web&view=timeline"));
  const closed = svgOf(String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role: "operator" }, data: d, readOnly: false, theme: null, maxStreams: 4 })).html));
  assert.deepEqual([...closed.matchAll(/<g class="gt-row" data-ref="([^"]+)" data-lane="\w+"( data-fixed)?>/g)].map((m) => [m[1], m[2] !== undefined]), [[R(1), false], [R(2), true], [R(3), false]], "closed on the forge: fixed where it is");
  // The board's script mounts the drag where the drawing is, and loads where only the drawing is.
  assert.match(CONSOLE_SCRIPT, /var rows = typeof document\.querySelector === "function" \? document\.querySelector\("svg\[data-roadmap-rows\]"\) : null;\s+if \(rows && slot && typeof window\.piDispatchTimelineRows === "function"\) \{\s+try \{ rowsHandle = window\.piDispatchTimelineRows\(\{ root: rows, move: boardMove \}\);/);
  assert.match(CONSOLE_SCRIPT, /document\.querySelector\("\[data-roadmap-board\]"\) \|\| document\.querySelector\("svg\[data-roadmap-rows\]"\)\)\) \{\s+var boardJs/);
  // Its drop is the board's body, and it moves nothing but by attributes: no markup, no style.
  const source = readFileSync(new URL("../src/console/board-client.mjs", import.meta.url), "utf8");
  const mount = source.slice(source.indexOf("export function mountTimelineRows"), source.indexOf("window.piDispatchBoard ="));
  assert.match(mount, /move\(\{ project, ref: g\.getAttribute\("data-ref"\), lane, \.\.\.\(at \+ 1 < refs\.length \? \{ above: refs\[at \+ 1\] \} : \{ below: refs\[at - 1\] \}\) \}\)/);
  assert.match(mount, /if \(!moved \|\| at === from\) return;/, "a row let go where it was sends nothing");
  assert.doesNotMatch(mount, /innerHTML|insertAdjacentHTML|\.style\b|setAttribute\("style"/);
});

test("a long roadmap's timeline: at most 16 weeks from at most four back, a week's day only where it does not run into the next, and the rest said to be in the table", async () => {
  const refs = Array.from({ length: 101 }, (_, i) => R(100 + i));
  const d = data();
  d.snapshot.projects.projects[0].roadmap.nowLimit = 1;
  d.roadmap.current.roadmap = { ...d.roadmap.current.roadmap, lanes: { now: refs.slice(0, 1), next: refs.slice(1, 31), later: refs.slice(31), notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams("id=web&view=timeline"));
  const html = String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role: "operator" }, data: d, readOnly: false, theme: null, maxStreams: 4 })).html);
  const svg = svgOf(html);
  const rows = [...svg.matchAll(/<g class="gt-row" data-ref="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(rows.length > 20 && rows.length < 60, `a part drawn: ${rows.length}`);
  assert.deepEqual(rows, refs.slice(0, rows.length), "the first in the roadmap's order");
  const outside = 101 - rows.length;
  assert.ok(html.includes(`The timeline draws 16 weeks, to `) && html.includes(`: ${outside} items after that are in the table.`), "the rest said, with where the timeline ends");
  assert.match(html, /<b>The same, as a table<\/b><small>101 tasks<\/small>/, "the table holds every one");
  // Sixteen weeks: a day every other week, each at least its own width and a gap from the next.
  const weeks = [...svg.matchAll(/<text class="gt-wk" x="([\d.]+)" y="22">([^<]+)<\/text>/g)].map((m) => [Number(m[1]), m[2]]);
  assert.ok(weeks.length >= 6 && weeks.length <= 9, `${weeks.length} days written`);
  for (let i = 1; i < weeks.length; i++) assert.ok(weeks[i][0] - weeks[i - 1][0] >= weeks[i - 1][1].length * 6.8 + 12, `${weeks[i - 1][1]} and ${weeks[i][1]} stand apart`);
  // Every bar a reader can see.
  for (const m of svg.matchAll(/<rect class="gt-b [^"]+" x="[\d.]+" y="[\d.]+" width="([\d.]+)"/g)) assert.ok(Number(m[1]) >= 15, `a bar ${m[1]} wide`);
  // Two weeks: what lies outside is said too.
  const two = String((await renderPage("project-roadmap", { query: parsePageQuery("project-roadmap", new URLSearchParams("id=web&view=timeline&range=2w")).query, session: { name: "ops", role: "operator" }, data: d, readOnly: false, theme: null, maxStreams: 4 })).html);
  assert.match(two, /\d+ items outside these weeks are in the table\./);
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
    [R(1)]: { running: [{ jobId: "gh-1" }], parked: [], council: [], held: [] },
    [R(2)]: { running: [], parked: [{ by: "question", jobId: "gh-3", since: null }], council: [], held: [] },
    [R(3)]: { running: [], parked: [{ by: "approval", action: "deploy:prod", jobId: "gh-4", since: null }], council: [], held: [] },
    [R(4)]: { running: [], parked: [], council: [], held: [{ until: NOW, jobId: "gh-5" }] },
  });
  // Two at a time from today; #3 waits for #1, its dependency, and a cycle falls back to the lanes' order.
  const day = 86_400_000;
  const bars = scheduleRoadmap([{ ref: R(1), lane: "now" }, { ref: R(2), lane: "now" }, { ref: R(3), lane: "next", after: [R(1)] }, { ref: R(4), lane: "later" }, { ref: R(5), lane: "later", after: [R(6)] }, { ref: R(6), lane: "later", after: [R(5)] }], { now: NOW, slots: 2 });
  const today = Date.UTC(2026, 9, 8);
  assert.deepEqual(bars.map((b) => [b.ref, (b.start - today) / day, (b.end - today) / day]), [[R(1), 0, 3], [R(2), 0, 3], [R(3), 3, 6], [R(4), 3, 6], [R(5), 6, 9], [R(6), 9, 12]]);
  assert.ok(bars.every((b) => b.estimated));
});

test("the Roadmap tab opens with the project's default first, the lanes or the timeline, and an address that names one wins", async () => {
  const render = async (qs, view, role = "operator") => {
    const parsed = parsePageQuery("project-roadmap", new URLSearchParams(qs));
    const d = data();
    return String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role }, data: { ...d, roadmap: { ...d.roadmap, view } }, readOnly: false, theme: null, maxStreams: 4 })).html);
  };
  const first = (html) => (/<\/nav>\s*<section id="p-wptc-chart"/.test(html) ? "timeline" : "lanes");
  assert.equal(first(await render("id=web", "timeline")), "timeline", "the default is the timeline: it opens on it");
  assert.equal(first(await render("id=web&view=lanes", "timeline")), "lanes", "an address that names the lanes wins");
  assert.equal(first(await render("id=web&view=timeline", "lanes")), "timeline");
  assert.equal(first(await render("id=web", "lanes")), "lanes", "by goal");
  // Which tab is marked, and that the other leads to the other view, whatever the project opens on (#1674).
  const tabs = (html) => [.../<a href="([^"]+)"( aria-current="page")?>(?:<svg[^>]*><use[^>]*><\/use><\/svg>)?(Roadmap|Timeline)<\/a>/g[Symbol.matchAll](html)].map((m) => [m[3], m[1], m[2] !== undefined]);
  assert.deepEqual(tabs(await render("id=web", "lanes")), [["Roadmap", "/projects/web/roadmap", true], ["Timeline", "/projects/web/roadmap?view=timeline", false]]);
  assert.deepEqual(tabs(await render("id=web", "timeline")), [["Roadmap", "/projects/web/roadmap?view=lanes", false], ["Timeline", "/projects/web/roadmap?view=timeline", true]]);
  assert.deepEqual(tabs(await render("id=web&view=lanes", "timeline")).map((t) => t[2]), [true, false]);
  // A line of The rest of it: which it opens on, and the press that makes it the other (an operator's on a console that takes changes).
  const lanes = await render("id=web&view=timeline", "lanes");
  assert.match(lanes, /<b>What opens first<\/b><small>now it opens on the lanes<\/small><\/span><\/summary><div class="ways__b"><form class="act" data-action="roadmap-view" autocomplete="off"><input type="hidden" name="project" value="web"><input type="hidden" name="view" value="timeline"><button class="btn btn--sm btn--ghost" type="submit">Open it on the timeline first<\/button><\/form>/);
  assert.match(await render("id=web", "timeline"), /now it opens on the timeline<\/small><\/span><\/summary><div class="ways__b"><form class="act" data-action="roadmap-view"[^]*?name="view" value="lanes"/);
  assert.doesNotMatch(await render("id=web&view=timeline", "lanes", "viewer"), /data-action="roadmap-view"/, "a viewer reads it and changes nothing");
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
  // Issue #1363: drawn by the server, a band a project, the item in each project's own band.
  const svg = /<svg class="gt" id="wtl-gt"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? "";
  const bands = [...svg.matchAll(/<text class="gt-grp" x="10" y="([\d.]+)">([^<]+)<\/text>/g)].map((m) => [m[2], Number(m[1])]);
  assert.deepEqual(bands.map(([words]) => words), ["a", "b"], "a band a project");
  const rows = [...svg.matchAll(/<text class="gt-ref" x="10" y="([\d.]+)"><title>azure:Proj#77<\/title>/g)].map((m) => Number(m[1]));
  assert.equal(rows.length, 2, "one bar per project");
  assert.ok(rows[0] > bands[0][1] && rows[0] < bands[1][1] && rows[1] > bands[1][1], "each in its own project's band");
  assert.match(html, /c: the roadmap could not be read/);
  assert.match(html, /2 more projects with a roadmap are not drawn/);
  assert.match(html, /aria-label="[^"]*"[^>]*>[\s\S]{0,400}Projects[\s\S]{0,300}Timeline/, "the Projects section's tabs");
  assert.match(await page({ unreadable: "snapshot" }, null), /The roadmaps could not be read/);
});
