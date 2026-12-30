import assert from "node:assert/strict";
import { test } from "node:test";
import { doneGoals, goalOfTasks } from "../src/console/goal-part.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { FLEET_BAND_ROWS, FLEET_ROWS_MAX } from "../src/console/panels/roadmap-gantt.mjs";
import { PROJECT_ROWS, TIMELINE_WORDS } from "../src/console/panels/projects-timeline.mjs";
import { panelOf } from "./helpers/panel-of.mjs";
import { TIMELINE_DRAW, timelineDraw, timelineMade } from "./helpers/timeline-goldens.mjs";

// Issue #1363, calm since #1720 (the WorkTimelineCalm card): Projects > Timeline. A few tasks of every project by title over the weeks, each
// with what it waits for; what a person's answer moves; whether the goals make it; and under The rest of it the drawing with every arrow,
// the filters and the tables. Drawn by the server, each filter a link.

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
const text = (html) => html.replace(/<svg class="gt"[\s\S]*?<\/svg>/g, " ").replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const say = (html, id) => text(panelOf(html, id));
/** The chart's rows, `project: title, what its bar says`, as a screen reader has them. */
const barsOf = (html) => [...panelOf(html, "p-wtlc-chart").matchAll(/<section class="tl9-p">[\s\S]*?<\/section>/g)].flatMap(([group]) => [...group.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1].replace(/&#39;/g, "'")));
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
  assert.match(html, /<a href="\/projects\/timeline\?project=api&amp;only=stuck">To the end<\/a>/);
  assert.match(html, /<div class="seg" role="group" aria-label="Show"><a href="\/projects\/timeline\?project=api&amp;range=2w[^"]*">Every task<\/a><a href="[^"]+" aria-current="page">Only what is blocked or parked<\/a><\/div>/);
  assert.match(html, /href="\/projects\/timeline\?project=web&amp;only=stuck&amp;range=2w"/, "One project alone, the others kept");
  // And what the page leaves out is said where it does, with the way back.
  assert.match(html, /Only api, and of it what is blocked or parked\. <a class="link" href="\/projects\/timeline\?range=2w">Show every project<\/a>/);
  assert.doesNotMatch(say(await page(), "p-wtlc-chart"), /Only|Show every/);
});

test("the head, the crumbs and the panels in the card's order: the chart, then what an answer moves beside the goals, then the rest of it", async () => {
  const html = await page();
  assert.match(html, /<h1>Timeline<\/h1>/);
  assert.match(html, /<nav class="wf-crumbs" aria-label="Where you are"><a href="\/projects">Projects<\/a> <span aria-hidden="true">\/<\/span> <span aria-current="page">Timeline<\/span><\/nav>/);
  const at = ["chart", "you", "goals", "rest"].map((id) => html.indexOf(`<section id="p-wtlc-${id}" data-panel>`));
  assert.ok(at.every((place, i) => place > (at[i - 1] ?? 0)), String(at));
  assert.doesNotMatch(html, /data-roadmap-seed|style=/, "drawn by the server, every position an attribute");
  // No goal: said, with the way to them. Not read: said too, and never as none.
  assert.match(say(await page("", { data: { goals: { goals: [] } } }), "p-wtlc-goals"), new RegExp(TIMELINE_WORDS.goalsNone.replace(/[.?]/g, "\\$&")));
  assert.match(say(html, "p-wtlc-goals"), /The goals could not be read just now\./);
  assert.doesNotMatch(html, /days? of slack/);
});

test("the chart: at most a few tasks of a project by title, the ones that need a person first, each with what it waits for in words", async () => {
  assert.deepEqual(barsOf(await page()), [
    "api#1: needs you, 5 Oct to 10 Oct", "api#2: after api#1, 11 Oct to 13 Oct", "api#3: an estimate, no forecast yet, 8 Oct to 10 Oct",
    "web#7: needs you, 3 Oct to 10 Oct", "web#5: after api#2, 8 Oct to 10 Oct", "web#6: an estimate, no forecast yet, after api#3, 8 Oct to 10 Oct",
  ]);
  assert.match(panelOf(await page(), "p-wtlc-chart"), /<a href="\/projects\/api\/roadmap\/github%3Aacme%2Fapi%231">/, "each the way to its own page");
  assert.ok(barsOf(await page("", { role: "viewer" }))[0].startsWith("api#1: needs a person"));
  // Titles are an operator's, whatever data a viewer's page was handed: a live load is one for both.
  const titled = { roadmapTitles: { titles: { [A(1)]: "Export limit" } } };
  const bars = barsOf(await page("", { data: titled }));
  assert.deepEqual([bars[0], bars[1]], ["Export limit: needs you, 5 Oct to 10 Oct", "api#2: after Export limit, 11 Oct to 13 Oct"]);
  assert.doesNotMatch(await page("", { role: "viewer", data: titled }), /Export limit/);
  // Of many, the first few, and how many more there are, each the way to them.
  const many = Array.from({ length: 9 }, (_, i) => A(20 + i));
  const long = await page("", { data: { roadmaps: { rows: [{ project: "api", read: read("api", { now: many, next: [], later: [] }, many.map((ref) => fact(ref))) }, roadmaps().rows[1]] } } });
  assert.equal(barsOf(long).filter((bar) => bar.startsWith("api#")).length, PROJECT_ROWS);
  assert.match(panelOf(long, "p-wtlc-chart"), new RegExp(`<a class="cl-more" href="/projects/timeline\\?project=api">${9 - PROJECT_ROWS} more</a>`));
  assert.equal(barsOf(await page("project=api", { data: { roadmaps: { rows: [{ project: "api", read: read("api", { now: many, next: [], later: [] }, many.map((ref) => fact(ref))) }] } } })).length, 9, "alone it has room for all of them");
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

test("Your answer moves these: each task a person is waited on for, what it holds up down every arrow and across projects, the most first, each the way to its answer", async () => {
  const html = await page();
  assert.equal(say(html, "p-wtlc-you"), "Your answer moves these ? api#1 waits for your answer, holds up 2 tasks, for 3 days api ? web#7 waits for you, holds up nothing else, for 5 days web");
  // Most held up first, whatever order the projects are read in.
  const reversed = say(await page("", { data: { roadmaps: { rows: [...roadmaps().rows].reverse() } } }), "p-wtlc-you");
  assert.ok(reversed.indexOf("api#1") < reversed.indexOf("web#7"), "api#1 holds up two, web#7 none");
  assert.match(panelOf(html, "p-wtlc-you"), /href="\/tasks\/github%3Aacme%2Fapi%231"/, "to the task's own page, where it is answered");
  assert.match(say(await page("", { role: "viewer" }), "p-wtlc-you"), /^A person's answer moves these \? api#1 waits for a person, holds up 2 tasks/);
  // A resident's question about a task: the resident's page, for an operator alone (only an operator's load reads which task).
  const golden = await TIMELINE_DRAW["projects-timeline-working.operator"]();
  assert.match(panelOf(golden, "p-wtlc-you"), /href="\/automation\/residents\/planner\?question=7cc2c4f1d096e4e25f5ded0aed31c3606cc2c4f1d096e4e25f5ded0aed31c360#lp-q-7cc2c4f1d096"/);
  assert.doesNotMatch(await TIMELINE_DRAW["projects-timeline-working.viewer"](), /planner/);
  const none = await page("", { data: { roadmaps: { rows: [{ project: "web", read: read("web", { now: [B(6)], next: [], later: [] }, [fact(B(6))]) }] } } });
  assert.match(say(none, "p-wtlc-you"), new RegExp(TIMELINE_WORDS.youNone.replace(/\./g, "\\.")));
});

test("what an operator is asked stands in a request's own words, which no viewer's page has, whatever data it was handed", async () => {
  const id = "ab".repeat(32), parked = [{ kind: "github", target: "acme/api#1", jobId: "gh-1", answered: false, question: { id, state: "open" }, parkedAt: NOW - 3 * DAY }];
  const data = { snapshot: { ...snapshot(), parked }, requestTexts: { texts: { [id]: { text: "Which limit does the export get?" } } } };
  assert.match(say(await page("", { data }), "p-wtlc-you"), /Which limit does the export get\? holds up 2 tasks, for 3 days/);
  assert.doesNotMatch(await page("", { data, role: "viewer" }), /Which limit/);
});

test("what waits that was not read is said, and never that nothing does", async () => {
  const none = { roadmaps: { rows: [{ project: "web", read: read("web", { now: [B(6)], next: [], later: [] }, [fact(B(6))]) }] } };
  const lost = { ...snapshot(), parked: [], parkedUnreachable: "timeout" };
  for (const role of ["operator", "viewer"]) {
    const said = say(await page("", { role, data: { ...none, snapshot: lost } }), "p-wtlc-you");
    assert.match(said, /What waits for a person could not be read, so it is not known\./, role);
    assert.doesNotMatch(said, /Nothing on these roadmaps/, role);
  }
  assert.match(say(await page("", { data: { snapshot: { ...snapshot(), parkedUnreachable: "timeout" } } }), "p-wtlc-you"), /api#1[^]*What waits could not be read whole, so more may wait\./);
});

test("its load reads the words of the requests that park a task of these roadmaps, of no other one, and none of their images", async () => {
  const id = (n) => String(n).padStart(2, "0").repeat(32);
  const asks = (n, target, over = {}) => ({ kind: "github", target, jobId: `gh-${n}`, answered: false, question: { id: id(n), state: "open" }, parkedAt: NOW - (40 - n) * DAY, ...over });
  // Six older requests of the deployment that are on no roadmap, then one of api#1, one of web#6 answered, and an approval of api#3.
  const parked = [...[2, 3, 4, 5, 6, 7].map((n) => asks(n, `acme/other#${n}`)), asks(1, "acme/api#1"), asks(8, "acme/web#6", { answered: true }), { kind: "github", target: "acme/api#3", jobId: "gh-9", reason: "awaiting-approval", approval: { requestId: id(9), action: "deploy" }, parkedAt: NOW - DAY }];
  const asked = { texts: [], images: 0, passed: 0 };
  const deps = {
    fleet: { snapshot: async () => ({ ...snapshot(), parked }), requestTexts: async (ids) => (asked.texts.push(ids), { texts: { [id(1)]: { text: "Which limit?", details: [{ images: { shown: ["a.png"] } }] } } }), requestImages: async () => (asked.images++, {}) },
    roadmap: { readAll: async () => roadmaps() },
    passed: { read: async () => (asked.passed++, {}) },
    now: () => NOW,
  };
  const query = parsePageQuery("projects-timeline", new URLSearchParams("")).query;
  const got = await loadPageData("projects-timeline", query, deps, { role: "operator" });
  assert.deepEqual(asked.texts, [{ questions: [id(1)], approvals: [id(9)] }]);
  assert.equal(got.requestTexts.texts[id(1)].text, "Which limit?");
  assert.deepEqual([asked.images, asked.passed], [0, 0], "the page draws no image of one, and not who it was passed to");
  // A viewer's, an agent's and the fleet chat's load hold none of the words.
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) assert.equal((await loadPageData("projects-timeline", query, deps, who)).requestTexts, undefined, JSON.stringify(who));
  assert.equal(asked.texts.length, 1);
});

test("the filters narrow the page: one project alone in the chart, the lines and the drawing; only what is blocked or parked, with no Done; nothing stuck said so", async () => {
  const one = await page("project=web");
  assert.deepEqual(barsOf(one).map((bar) => bar.split(":")[0]), ["web#7", "web#5", "web#6"]);
  assert.deepEqual([...svgOf(one).matchAll(/<text class="gt-grp" x="10" y="[\d.]+">([^<]+)<\/text>/g)].map((m) => m[1]), ["web"], "web's band alone, and no Done of api's");
  assert.doesNotMatch(say(one, "p-wtlc-you"), /api#1/);
  assert.match(say(one, "p-wtlc-you"), /web#7/);
  const stuck = await page("only=stuck");
  assert.deepEqual([...svgOf(stuck).matchAll(/<title>(github:[^<]+)<\/title>/g)].map((m) => m[1]), [A(1), A(2), B(5), B(7)], "the parked and the blocked alone");
  assert.deepEqual(barsOf(stuck).map((bar) => bar.split(":")[0]), ["api#1", "api#2", "web#7", "web#5"]);
  assert.doesNotMatch(stuck, /Done \(14 days\)|Done in 14 days/);
  // The notes and the table say what the drawing draws: the same rows, under the same filter.
  assert.match(stuck, /<b>The same, as a table<\/b><span>4 rows<\/span>/);
  assert.match(stuck, /<p class="wf-sys__l">2 items have no forecast yet:/, "api#2 and web#5 of what is drawn");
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
    assert.match(say(html, "p-wtlc-chart"), new RegExp(TIMELINE_WORDS.unreadable.replace(/\./g, "\\.")));
    for (const id of ["you", "goals", "rest"]) assert.match(html, new RegExp(`<section id="p-wtlc-${id}" data-panel></section>`), "nothing said of what waits where nothing was read");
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
  const whole = panelOf(await page("", { data: { roadmaps: both } }), "p-wtlc-rest");
  assert.match(whole, /The timeline draws 16 weeks, 28 Sep to 18 Jan 2027: 1 bar runs on past them, cut at their edge; the table below says where it ends\./, "nothing lies wholly outside, and the cut is said");
  const two = panelOf(await page("range=2w", { data: { roadmaps: both } }), "p-wtlc-rest");
  assert.match(two, /The timeline draws the weeks from 28 Sep to 26 Oct: 1 item outside them is in the table below\./);
  assert.doesNotMatch(two, /at most 12 items a band/, "an item outside the weeks is not one past the bounds");
  // Every row outside two weeks: the range is named, never "nothing on a roadmap", and the table still holds the row.
  const far = await page("range=2w", { data: { roadmaps: one({ now: [], next: [A(2)], later: [] }) } });
  assert.match(say(far, "p-wtlc-chart"), /Nothing in these weeks 1 task stands outside 28 Sep to 25 Oct\./);
  assert.doesNotMatch(far, /Nothing on a roadmap yet/);
  assert.match(panelOf(far, "p-wtlc-rest"), /<b>The same, as a table<\/b><span>1 row<\/span>/);
  // The chart itself says where it ends, and where the rest is.
  assert.match(say(await page("", { data: { roadmaps: both } }), "p-wtlc-chart"), /The chart ends on 17 Jan 2027, after 16 weeks\. What is planned later is under Every link between tasks\./);
});

test("a goal that is completed or proven, and whose goal each task is (issue #1723): the days for every reader, a goal's name for an operator alone", async () => {
  const drawn = Object.fromEntries(await Promise.all(["operator", "viewer"].map(async (role) => [role, await TIMELINE_DRAW[`projects-timeline-ended.${role}`]()])));
  const goals = say(drawn.operator, "p-wtlc-goals");
  assert.match(goals, /Exports are stable 11 days of slack Billing launch 7 days of slack The API is safe to build on completed, proven from 13 Oct Customers can sign in proven since 5 Oct/, "what is open first");
  const chart = panelOf(drawn.operator, "p-wtlc-chart");
  assert.equal(chart.match(/class="tl9-ok"/g).length, 1, "a check on the day it was completed, and no more than three goals over the chart");
  assert.match(chart, /Goals<a class="cl-more" href="\/goals">1 more/);
  // The words behind the bar while a person points at it, and the same for whoever reads the page aloud.
  const says = [...chart.matchAll(/<text class="tl9-t tl9-f[^>]*>([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual([...new Set(says)], ["Exports are stable, 24 Oct", "no goal of its own", "no goal", "Billing launch, 1 Nov"]);
  assert.match(chart, /aria-label="Export limit: per key or per account: needs you, [^"]*, for Exports are stable, 24 Oct"/);
  // What stays: a task's own goal and what that one helps; and a goal keeps its number wherever it stands.
  const [, stays, number] = /<li class="gof-u ([^"]*)"><a class="gof-o(\d+)" href="\/projects\/api\/roadmap\/github%3Aacme%2Fapi%23131"/.exec(chart);
  assert.ok(stays.split(" ").includes(`gof-k${number}`));
  assert.match(chart, new RegExp(`<li class="tl9-goal gof-u [^"]*gof-k${number}[^"]*"><a class="gof-o\\d+" href="[^"]+"><span>Billing launch`), "the goal it helps stays too");
  const other = drawn.viewer;
  for (const name of ["Billing launch", "Exports are stable", "The API is safe to build on", "Customers can sign in"]) assert.ok(!other.includes(name), name);
  assert.match(say(other, "p-wtlc-goals"), /A goal completed on 6 Oct completed, proven from 13 Oct/);
  assert.match(say(other, "p-wtlc-goals"), /takes one from the goal on 24 Oct\./);
  assert.match(panelOf(other, "p-wtlc-chart"), />a goal, 24 Oct</);
  // Where the goals were not read nothing is said of one, and nothing steps back.
  const unread = panelOf(await page(), "p-wtlc-chart");
  assert.doesNotMatch(unread, /tl9-f|gof-o/);
});

test("whose goal a task is, over what the goals' read holds: its own, the one of the issue it closes, the one that counts all of its project's Now and Next, or none (issue #1723)", () => {
  const goal = (id, more = {}) => ({ id, state: "work", named: [], ...more });
  const [a, b, over] = [goal("a", { named: ["api"] }), goal("b"), goal("c", { state: "completed", named: ["web"] })];
  const of = (goals) => goalOfTasks(goals);
  const task = (n, more = {}) => ({ ref: `github:acme/api#${n}`, project: "api", lane: "now", closes: [], ...more });
  const read = { goals: [a, b, over], sorted: [], tasks: { "github:Acme/api#1": { goal: "b" }, "github:acme/api#2": { goal: null, over: "c" } } };
  assert.equal(of(read)(task(1)), b, "whatever the letters of its reference");
  assert.equal(of(read)(task(2)), over, "one whose goal is over still says it");
  assert.equal(of(read)(task(7, { closes: ["github:acme/api#1"] })), b, "a pull request is for the goal of the issue it closes");
  assert.equal(of(read)(task(8)), a, "the one goal of the project counts all of Now and Next");
  assert.equal(of(read)(task(8, { lane: "later" })), null);
  assert.equal(of({ ...read, sorted: ["api"] })(task(8)), null, "not where a person or pi gave its tasks to goals");
  assert.equal(of({ ...read, goals: [a, { ...b, named: ["api"] }, over] })(task(8)), null, "nor where two goals name it");
  assert.equal(of(read)(task(8, { project: "web" })), null, "nor for a goal that is over");
  for (const unread of [null, { unreadable: true }, { goals: [a, b, over], sorted: [] }]) assert.equal(of(unread)(task(1)), undefined, "and nothing is said where it was not read, as in an agent's copy");
});

test("which goals stand as done: every completed one, and a proven one for its days, never one a person ended (issue #1723)", () => {
  const goal = (id, state, completed, proven = null, more = {}) => ({ id, name: id, projects: [], state, steps: { completed: { at: completed }, ...(proven !== null && { proven: { at: proven } }) }, ...more });
  const goals = { goals: [goal("old", "completed", NOW - 90 * DAY), goal("edge", "proven", NOW - 30 * DAY, NOW - 14 * DAY), goal("past", "proven", NOW - 29 * DAY, NOW - 14 * DAY - 1), goal("new", "completed", NOW - DAY), goal("ended", "completed", NOW - DAY, null, { ended: NOW }), { id: "open", name: "open", projects: [], state: "work" }] };
  assert.deepEqual(doneGoals(goals, NOW, 14).map((g) => g.id), ["new", "edge", "old"]);
  assert.deepEqual(doneGoals(null, NOW, 14), []);
});

test("a completed goal whose days are over waits for a test, a long name keeps its day in sight, two goals say so, and one project's page has its own goals alone (issue #1723)", async () => {
  const sample = timelineMade();
  const [, exports, safe] = sample.sample.goals;
  exports.name = "Every customer of the northwind platform can export every table";
  sample.sample.kept[safe.id].steps = { ...sample.sample.kept[safe.id].steps, completed: { at: NOW - 9 * DAY, on: "api/safe" }, from: NOW - 9 * DAY, tested: null };
  sample.sample.parts["api/safe"] = { state: "works", since: NOW - 9 * DAY, works: NOW - 9 * DAY };
  const html = await timelineDraw(sample);
  assert.match(say(html, "p-wtlc-goals"), /The API is safe to build on completed, waits for a test/);
  assert.match(say(html, "p-wtlc-goals"), /takes one from Every customer of the northwind platform/, "what is completed loses no day, so the goal is named");
  const chart = panelOf(html, "p-wtlc-chart");
  assert.match(chart, />Every customer of the northwind platform…, 24 Oct</);
  for (const [, words] of chart.matchAll(/<text class="tl9-t tl9-f[^>]*>([^<]*)</g)) assert.ok(words.length <= 56, words);
  const web = await timelineDraw({ ...timelineMade(), query: "project=web" });
  assert.doesNotMatch(say(web, "p-wtlc-goals"), /The API is safe to build on/); assert.match(say(web, "p-wtlc-goals"), /Customers can sign in proven since 5 Oct/);
  // Given to neither of two goals that claim it, until a person says which.
  const two = await page("", { data: { goals: { today: NOW / DAY | 0, sorted: [], goals: [], tasks: { [A(1)]: { goal: null, two: ["g1", "g2"] } } } } });
  assert.match(panelOf(two, "p-wtlc-chart"), /aria-label="api#1: [^"]*, for two goals"/);
});
