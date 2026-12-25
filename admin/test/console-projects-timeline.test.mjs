import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { FLEET_BAND_ROWS, FLEET_ROWS_MAX } from "../src/console/panels/roadmap-gantt.mjs";
import { TIMELINE_WORDS } from "../src/console/panels/projects-timeline.mjs";
import { TIMELINE_DRAW } from "./helpers/timeline-goldens.mjs";

// Issue #1363: Projects > Timeline as the WorkTimeline card draws it: every project on one timeline drawn by the server, what waits
// on what across projects, what each item a person is waited on for holds up and where to decide it, what is blocked and for how
// long, and the project filter, Only what is blocked or parked and the range, each a link.

const NOW = Date.UTC(2026, 9, 8, 12);
const DAY = 86_400_000;
const A = (n) => `github:acme/api#${n}`;
const B = (n) => `github:acme/web#${n}`;
const fact = (ref, extra = {}) => ({ ref, member: ref.slice(0, ref.indexOf("#")), kind: "issue", draft: false, updatedAt: NOW, blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });
const read = (project, lanes, items, extra = {}) => ({ current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { version: 1, project, lanes: { notPlanned: [], ...lanes }, why: {}, forecast: {}, dependsOn: extra.dependsOn ?? {}, ...(extra.waitsFor ? { waitsFor: extra.waitsFor } : {}) } }, proposal: null, pins: {}, last: null, log: [], facts: { at: "2026-10-08T10:00:00.000Z", cut: false, repos: [], items, done: extra.done ?? [] } });
const projects = ["api", "web"].map((id) => ({ id, members: [`github:acme/${id}`], roadmap: { mode: "keep", nowLimit: 2 } }));
// api#1 waits for an answer since three days and blocks api#2 on the forge; web#5 is blocked by api#2 across projects; web#6 comes
// after api#3 in web's flow, and the forge names api#99 as its blocker, which no roadmap read holds open (closed, or never read);
// web#7 waits for the owner, as web's update says, since five days.
const roadmaps = () => ({ rows: [
  { project: "api", read: read("api", { now: [A(1), A(2)], next: [A(3)], later: [] }, [fact(A(1)), fact(A(2), { blockedBy: [A(1)] }), fact(A(3))], { done: [{ ref: A(9), member: "github:acme/api", kind: "issue", createdAt: NOW - 5 * DAY, closedAt: NOW - DAY, reason: "completed", entered: null }] }) },
  { project: "web", read: read("web", { now: [B(5), B(7)], next: [B(6)], later: [] }, [fact(B(5), { blockedBy: [A(2)] }), fact(B(6), { blockedBy: [A(99)] }), fact(B(7))], { dependsOn: { [B(6)]: [A(3)] }, waitsFor: { [B(7)]: { who: "owner", since: "2026-10-03", why: "x" } } }) },
] });
const snapshot = () => ({ projects: { projects }, triggers: { triggers: [] }, parked: [{ kind: "github", target: "acme/api#1", jobId: "gh-1", answered: false, question: { state: "open" }, parkedAt: NOW - 3 * DAY }] });

async function page(qs = "", { role = "operator", readOnly = false, data = {} } = {}) {
  const parsed = parsePageQuery("projects-timeline", new URLSearchParams(qs));
  assert.ok(parsed.query, parsed.refusal);
  const result = await renderPage("projects-timeline", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { now: NOW, snapshot: snapshot(), roadmaps: roadmaps(), ...data }, readOnly, theme: null, maxStreams: 4 });
  return String(result.html);
}
const svgOf = (html) => /<svg class="gt" id="wtl-gt"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? "";
const panelOf = (html, id) => html.slice(html.indexOf(`<section id="${id}"`), html.indexOf("</section>", html.indexOf(`<section id="${id}"`)));
/** A row of the drawing by its reference, in band `band` (its words): its markup, from its label to the end of its group. */
function rowOf(svg, ref, band = null) {
  const bands = [...svg.matchAll(/<text class="gt-grp" x="10" y="([\d.]+)">([^<]+)<\/text>/g)].map((m) => [m[2], Number(m[1])]);
  const rows = [...svg.matchAll(/<g class="gt-row"><text class="gt-ref" x="10" y="([\d.]+)"><title>([^<]+)<\/title>[\s\S]*?<\/g>/g)].map((m) => ({ ref: m[2], y: Number(m[1]), html: m[0], band: bands.filter(([, y]) => y < Number(m[1])).at(-1)?.[0] }));
  return rows.find((r) => r.ref === ref && (band === null || r.band === band)) ?? null;
}

test("the page's query: one project, only what is blocked or parked, two weeks; anything else refused, and the page's own address keeps each", async () => {
  assert.deepEqual({ ...parsePageQuery("projects-timeline", new URLSearchParams("project=api&only=stuck&range=2w")).query }, { project: "api", only: "stuck", range: "2w" });
  assert.deepEqual({ ...parsePageQuery("projects-timeline", new URLSearchParams("")).query }, {});
  for (const [qs, words] of [["project=API", /project must be a project id/], ["only=parked", /only must be stuck or left out/], ["range=1w", /range must be 2w or all/], ["zoom=24h", /./]]) assert.match(parsePageQuery("projects-timeline", new URLSearchParams(qs)).refusal ?? "", words, qs);
  const html = await page("project=api&only=stuck&range=2w");
  assert.match(html, /<a class="btn btn--sm btn--ghost" href="\/projects\/timeline\?project=api&amp;only=stuck&amp;range=2w">[\s\S]{0,120}Reload<\/a>/, "Reload keeps every filter");
  // Each choice keeps the others: the filters are links, so nothing needs a script.
  assert.match(html, /<a href="\/projects\/timeline\?only=stuck&amp;range=2w">All 2 projects<\/a>/);
  assert.match(html, /<a href="\/projects\/timeline\?project=api&amp;range=2w">Every item<\/a>/);
  assert.match(html, /<a href="\/projects\/timeline\?project=api&amp;only=stuck">To the end<\/a>/);
  assert.match(html, /<div class="seg" role="group" aria-label="Show"><a href="[^"]+">Every item<\/a><a href="[^"]+" aria-current="page">Only what is blocked or parked<\/a><\/div>/);
});

test("the head, the crumbs and the panels in the card's order: the chart, then the path, what needs you and what is blocked in a row of three", async () => {
  const html = await page();
  assert.match(html, /<h1>Projects<\/h1><p class="wf-sub">Every project on one timeline: what waits on what, across projects\.<\/p>/);
  assert.match(html, /<nav class="wf-crumbs" aria-label="Where you are"><a href="\/projects">Projects<\/a> <span aria-hidden="true">\/<\/span> <span aria-current="page">Timeline<\/span><\/nav>/);
  const at = (id) => html.indexOf(`<section id="${id}" data-panel>`);
  assert.ok(at("p-wtl-chart") > 0 && at("p-wtl-chart") < html.indexOf('<div class="gt-row3">'));
  assert.ok(html.indexOf('<div class="gt-row3">') < at("p-wtl-path") && at("p-wtl-path") < at("p-wtl-parked") && at("p-wtl-parked") < at("p-wtl-blocked"));
  // No project here has a goal with a day: said, and no number made up.
  assert.match(panelOf(html, "p-wtl-path"), /<h2>The path to a goal<\/h2>[\s\S]*No project here has a goal with a day\. One is set on a project&#39;s Roadmap, under Goal\./);
  assert.doesNotMatch(html, /gt-ms|gt-b--crit|slack/);
  assert.doesNotMatch(html, /data-roadmap-seed|style=/, "drawn by the server, every position an attribute");
});

test("what waits on what across projects: a forge link from another project's item blocks, hatched, said short; a flow's dashed; a stuck one amber", async () => {
  const svg = svgOf(await page());
  const web5 = rowOf(svg, B(5), "web");
  assert.match(web5.html, /<rect class="gt-b gt-b--blocked"[^>]* fill="url\(#wtl-gt-hatch\)"\/>/, "blocked by api#2, open in api's facts");
  assert.match(web5.html, /<text class="gt-note gt-note--blocked"[^>]*>blocked by api#2<\/text>/, "named as api draws it");
  const mid = (ref, band) => rowOf(svg, ref, band).y - 4;
  const arrow = (to) => [...svg.matchAll(/<path class="([^"]+)" d="M[\d.]+,([\d.]+) H[\d.]+ V([\d.]+) H[\d.]+" marker-end="url\(#wtl-gt-(arr2?)\)"\/>/g)].filter((m) => Number(m[3]) === to).map((m) => ({ cls: m[1], from: Number(m[2]), head: m[4] }));
  assert.deepEqual(arrow(mid(B(5), "web")), [{ cls: "gt-dep gt-dep--stuck", from: mid(A(2), "api"), head: "arr2" }], "from api#2, stuck behind api#1, solid and amber");
  assert.deepEqual(arrow(mid(B(6), "web")), [{ cls: "gt-dep gt-dep--flow", from: mid(A(3), "api"), head: "arr" }], "from api#3, the flow's, dashed");
  // A blocker in another project that no roadmap read holds open blocks nothing: web#6 is not hatched, and Blocked does not list it.
  assert.doesNotMatch(rowOf(svg, B(6), "web").html, /gt-b--blocked|blocked by/);
  assert.doesNotMatch(panelOf(await page(), "p-wtl-blocked"), /web#6/);
  assert.deepEqual(arrow(mid(A(2), "api")), [{ cls: "gt-dep gt-dep--stuck", from: mid(A(1), "api"), head: "arr2" }]);
  // What closed in 14 days at the foot, with its check; the flow's wait drawn from when it began.
  assert.match(rowOf(svg, A(9), "Done (14 days)").html, /<rect class="gt-b gt-b--fin"[\s\S]*✓ done 7 Oct/);
  assert.match(rowOf(svg, B(7), "web").html, /<rect class="gt-b gt-b--parked"[\s\S]*waits for you since 3 Oct/);
});

test("Needs you: each item a person is waited on for, what it holds up down every arrow and across projects, the most first, and Decide where the console takes the answer", async () => {
  const parked = panelOf(await page(), "p-wtl-parked");
  const rows = [...parked.matchAll(/<li>[\s\S]*?<\/li>/g)].map((m) => m[0].replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
  assert.deepEqual(rows, ["api#1: waits for your answer holds up api#2, web#5 Decide", "web#7: waits for you since 3 Oct holds up nothing"]);
  // Most held up first, whatever order the projects are read in.
  const reversed = panelOf(await page("", { data: { roadmaps: { rows: [...roadmaps().rows].reverse() } } }), "p-wtl-parked");
  assert.ok(reversed.indexOf("api#1:") < reversed.indexOf("web#7:"), "api#1 holds up two, web#7 none");
  assert.match(parked, /<a class="btn btn--sm" href="\/tasks\/github%3Aacme%2Fapi%231">[\s\S]{0,140}Decide<\/a>/, "to the task's own page, where it is answered");
  for (const [who, opts] of [["a viewer", { role: "viewer" }], ["a console that takes no changes", { readOnly: true }]]) assert.doesNotMatch(panelOf(await page("", opts), "p-wtl-parked"), /Decide/, who);
  assert.match(panelOf(await page("", { role: "viewer" }), "p-wtl-parked"), /api#1: waits for a person/);
  // A resident's question about an item: the resident's page, for an operator alone (only an operator's load reads which item).
  const golden = await TIMELINE_DRAW["projects-timeline-working.operator"]();
  assert.match(panelOf(golden, "p-wtl-parked"), /web#527: planner asks: awaiting owner decision[\s\S]{0,200}href="\/automation\/residents\/planner\?question=7cc2c4f1d096e4e25f5ded0aed31c3606cc2c4f1d096e4e25f5ded0aed31c360#lp-q-7cc2c4f1d096"/);
  assert.doesNotMatch(await TIMELINE_DRAW["projects-timeline-working.viewer"](), /planner/);
});

test("Blocked: what the forge says is blocked by an open item, by what, and how long the person up its chain has waited, the longest first", async () => {
  const rows = [...panelOf(await page(), "p-wtl-blocked").matchAll(/<b>([^<]+)<\/b> <small>([^<]+)<\/small>/g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual(rows, ["api#2 by api#1, waiting 3 days", "web#5 by api#2, waiting 3 days"], "web#5 waits as long as api#1, which api#2 is behind");
  const none = await page("", { data: { roadmaps: { rows: [{ project: "web", read: read("web", { now: [B(6)], next: [], later: [] }, [fact(B(6))]) }] } } });
  assert.match(panelOf(none, "p-wtl-blocked"), new RegExp(TIMELINE_WORDS.blockedNone.replace(/\./g, "\\.")));
  assert.match(panelOf(none, "p-wtl-parked"), new RegExp(TIMELINE_WORDS.parkedNone.replace(/\./g, "\\.")));
});

test("the filters narrow the page: one project's band and its own panels' rows; only what is blocked or parked, with no Done; nothing stuck said so", async () => {
  const one = await page("project=web");
  const svg = svgOf(one);
  assert.deepEqual([...svg.matchAll(/<text class="gt-grp" x="10" y="[\d.]+">([^<]+)<\/text>/g)].map((m) => m[1]), ["web"], "web's band alone, and no Done of api's");
  assert.deepEqual([...panelOf(one, "p-wtl-blocked").matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]), ["web#5"]);
  assert.match(panelOf(one, "p-wtl-parked"), /web#7/);
  assert.doesNotMatch(panelOf(one, "p-wtl-parked"), /api#1:/);
  assert.match(one, /aria-label="Projects"><a href="\/projects\/timeline">All 2 projects<\/a><a href="\/projects\/timeline\?project=api">api<\/a><a href="\/projects\/timeline\?project=web" aria-current="page">web<\/a>/);
  const stuck = svgOf(await page("only=stuck"));
  assert.deepEqual([...stuck.matchAll(/<title>(github:[^<]+)<\/title>/g)].map((m) => m[1]), [A(1), A(2), B(5), B(7)], "the parked and the blocked alone");
  assert.doesNotMatch(stuck, /Done \(14 days\)/);
  // The notes and the table say what the drawing draws: the same rows, under the same filter.
  const stuckPage = await page("only=stuck");
  assert.match(stuckPage, /<b>The same, as a table<\/b><span>4 rows<\/span>/);
  assert.match(stuckPage, /<p class="wf-sys__l">2 items have no forecast yet:/, "api#2 and web#5 of what is drawn");
  assert.match(await page(), /<p class="wf-sys__l">4 items have no forecast yet:/, "and api#3 and web#6 too, where every item is drawn");
  const calm = await page("only=stuck", { data: { snapshot: { projects: { projects }, triggers: { triggers: [] }, parked: [] }, roadmaps: { rows: [{ project: "web", read: read("web", { now: [B(6)], next: [], later: [] }, [fact(B(6))]) }] } } });
  assert.match(calm, new RegExp(TIMELINE_WORDS.noneStuck));
  // A project with no roadmap drawn here is said, never drawn as one with nothing on it.
  assert.match(await page("project=docs"), /docs keeps no roadmap drawn here/);
});

test("a long fleet: each band draws its first rows and the drawing at most its whole, and the page says how many are in the table", async () => {
  const html = await TIMELINE_DRAW["projects-timeline-many.operator"]();
  const svg = svgOf(html);
  const bands = [...svg.matchAll(/<text class="gt-grp" x="10" y="[\d.]+">([^<]+)<\/text>/g)].map((m) => m[1]);
  const rows = [...svg.matchAll(/<g class="gt-row">/g)].length;
  assert.equal(rows, FLEET_ROWS_MAX, "the drawing stops at its whole");
  assert.equal(bands.length, FLEET_ROWS_MAX / FLEET_BAND_ROWS, "each band its first rows, until the whole is drawn");
  assert.match(html, new RegExp(`It draws at most ${FLEET_BAND_ROWS} items a band and ${FLEET_ROWS_MAX} in all: ${12 * 15 - FLEET_ROWS_MAX} more items are in the table below\\.`));
  assert.match(html, /<b>The same, as a table<\/b><span>180 rows<\/span>/, "the table holds every one");
});

test("states: roadmaps not read, none kept yet, and an operator's titles of the items read for an operator's page alone", async () => {
  for (const roadmaps of [{ unreadable: "timeout" }, { unreadable: "snapshot" }]) {
    const html = await page("", { data: { roadmaps } });
    assert.match(panelOf(html, "p-wtl-chart"), /The roadmaps could not be read; nothing is drawn rather than an empty timeline\./);
    assert.match(html, /<section id="p-wtl-parked" data-panel><\/section>/, "nothing said of what is parked where nothing was read");
  }
  assert.match(await page("", { data: { roadmaps: { rows: [] } } }), /Nothing on a roadmap yet/);
  // The titles: the load reads them for every roadmap's items and what closed, for an operator's page and nobody else's.
  const asked = [];
  const deps = { now: () => NOW, roadmap: { readAll: async () => roadmaps(), lists: { all: async () => ({ lists: [] }) } }, fleet: { snapshot: async () => snapshot(), workTitles: async (items) => { asked.push(items); return { titles: { [A(1)]: "A title" }, openedBy: {} }; } } };
  const { query } = parsePageQuery("projects-timeline", new URLSearchParams(""));
  const data = await loadPageData("projects-timeline", query, deps, { role: "operator" });
  assert.deepEqual(asked, [[A(1), A(2), A(3), A(9), B(5), B(7), B(6)]]);
  assert.match(String((await renderPage("projects-timeline", { query, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, maxStreams: 4 })).html), /<text class="gt-ttl"[^>]*>A title<\/text>/);
  for (const who of [{ role: "viewer" }, { role: "operator", chat: true }]) {
    asked.length = 0;
    assert.equal((await loadPageData("projects-timeline", query, deps, who)).roadmapTitles, undefined, JSON.stringify(who));
    assert.deepEqual(asked, []);
  }
  // And a viewer's page draws none, whatever data it was handed; an operator's the same data draws.
  const titled = { roadmapTitles: { titles: { [A(1)]: "Export limit" } } };
  assert.match(await page("", { data: titled }), /<text class="gt-ttl"[^>]*>Export limit<\/text>/);
  assert.doesNotMatch(await page("", { role: "viewer", data: titled }), /Export limit/);
});

test("what the drawing leaves out is always said: a bar cut at the 16th week, items outside two weeks (never blamed on the bounds), and a range with nothing in it named", async () => {
  // api#1 runs from two days back for 20 days; api#2 starts 95 days on and lasts 60, past the 16 weeks the whole roadmap draws.
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const forecast = { [A(1)]: { start: day(NOW - 2 * DAY), days: 20 }, [A(2)]: { start: day(NOW + 95 * DAY), days: 60 } };
  const one = (lanes) => ({ rows: [{ project: "api", read: { ...read("api", lanes, [fact(A(1)), fact(A(2))]), current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { version: 1, project: "api", lanes: { notPlanned: [], ...lanes }, why: {}, forecast, dependsOn: {} } } } }] });
  const both = one({ now: [A(1)], next: [A(2)], later: [] });
  const whole = panelOf(await page("", { data: { roadmaps: both } }), "p-wtl-chart");
  assert.match(whole, /The timeline draws 16 weeks, 28 Sep to 18 Jan 2027: 1 bar runs on past them, cut at their edge; the table below says where it ends\./, "nothing lies wholly outside, and the cut is said");
  const two = panelOf(await page("range=2w", { data: { roadmaps: both } }), "p-wtl-chart");
  assert.match(two, /The timeline draws the weeks from 28 Sep to 26 Oct: 1 item outside them is in the table below\./);
  assert.doesNotMatch(two, /at most 12 items a band/, "an item outside the weeks is not one past the bounds");
  // Every row outside two weeks: the range is named, never "nothing on a roadmap", and the table still holds the row.
  const none = panelOf(await page("range=2w", { data: { roadmaps: one({ now: [], next: [A(2)], later: [] }) } }), "p-wtl-chart");
  assert.match(none, /<div class="empty">[\s\S]*?<b>Nothing in these weeks<\/b>/);
  assert.match(none, /1 item lies outside them, 28 Sep to 26 Oct, and is in the table below; To the end draws every roadmap whole\./);
  assert.doesNotMatch(none, /Nothing on a roadmap yet/);
  assert.match(none, /<b>The same, as a table<\/b><span>1 row<\/span>/);
});
