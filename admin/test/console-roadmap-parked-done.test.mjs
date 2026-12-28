import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, doneItems, itemStatuses, refOfItem } from "../src/console/roadmap-status.mjs";
import { agentRoadmap } from "../src/agent-read.mjs";
import { roadmapDoneRows, roadmapModel, roadmapTimelineRows } from "../src/console/panels/roadmap.mjs";
import { FLEET_BAND_ROWS } from "../src/console/panels/roadmap-gantt.mjs";

// The owner's question of 7 Dec, on the Timeline: "why can't I see what is parked and what is already done?" An item a
// resident's open question names is parked (an operator's to see, since which item is the resident's words); an item the
// flow's update says waits for a person is drawn as a parked one from that day, and what is after it says so; and what
// the project closed in the last 14 days is drawn as finished bars under the lanes, a not-planned close told apart.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 9, 8, 12);
const R = (n) => `github:acme/web#${n}`;
const QID = "c".repeat(64);
const QID2 = "d".repeat(64);
const asked = (id, extra = {}) => ({ target: null, kind: null, jobId: null, resident: "planner", project: null, parkedAt: NOW - 3 * DAY, ageMs: 3 * DAY, answered: false, question: { id, state: "open", mode: "page", cue: "owner-decision", cueWords: "Awaiting owner decision" }, chainCount: null, ...extra });
const ROADMAP = { version: 1, project: "web", lanes: { now: [R(1)], next: [R(2), R(3)], later: [R(5)], notPlanned: [{ ref: R(4), why: "x" }] }, why: {}, forecast: {}, dependsOn: { [R(3)]: [R(2)] } };
const facts = (extra = {}) => ({ at: "2026-10-08T10:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read", done: "read" }], items: [1, 2, 3, 4, 5].map((n) => ({ ref: R(n), member: "github:acme/web", kind: "issue", blockedBy: [], blocks: [], closes: [] })), ...extra });
const DONE = [
  { ref: R(7), member: "github:acme/web", kind: "issue", createdAt: NOW - 40 * DAY, closedAt: NOW - 2 * DAY, reason: "completed", entered: NOW - 9 * DAY },
  { ref: "github:acme/web#8", member: "github:acme/web", kind: "pr", createdAt: NOW - 5 * DAY, closedAt: NOW - DAY, reason: "merged", entered: null },
  { ref: R(9), member: "github:acme/web", kind: "issue", createdAt: NOW - 90 * DAY, closedAt: NOW - 3 * DAY, reason: "not-planned", entered: null },
  { ref: R(10), member: "github:acme/web", kind: "issue", createdAt: NOW - 30 * DAY, closedAt: NOW - 20 * DAY, reason: "completed", entered: null },
];
const data = ({ parked = [], residentItems, roadmap = ROADMAP, done = DONE } = {}) => ({
  now: NOW,
  snapshot: { projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep", nowLimit: 1, movesPerUpdate: 3, alone: [] } }] }, triggers: { triggers: [] }, parked },
  roadmap: { current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap }, proposal: null, pins: {}, last: null, log: [], facts: facts({ done }) },
  ...(residentItems !== undefined && { residentItems }),
});
async function page(qs, d, role = "operator") {
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams(qs));
  assert.ok(parsed.query, parsed.refusal);
  return String((await renderPage("project-roadmap", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: d, readOnly: false, theme: null, maxStreams: 4 })).html);
}
/**
 * Issue #1363: a project's timeline is drawn by the server from these rows (`roadmap-gantt.mjs`): each bar of Now, Next and
 * Later, then each done bar, as the page's model makes them for the reader.
 */
function barsOf(qs, d, role = "operator") {
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams(qs));
  assert.ok(parsed.query, parsed.refusal);
  const m = roadmapModel({ query: parsed.query, role, readOnly: false, data: d, now: d.now });
  return { rows: [...roadmapTimelineRows(m, d.now), ...roadmapDoneRows(m).map((r) => ({ ...r, done: r.reason }))] };
}
/** The timeline's drawing in a page. */
const svgOf = (html) => /<svg class="gt"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? "";

test("a resident's open question that names an item parks that item, on the lanes and the timeline, with the way to the question on its page", async () => {
  const d = data({ parked: [asked(QID)], residentItems: { items: { [QID]: "github:Acme/Web#2" } } });
  const lanes = await page("id=web&view=timeline", d);
  assert.match(lanes, /resident planner asks: awaiting owner decision/, "the cue's own words");
  assert.match(lanes, new RegExp(`<b>Answer planner about web#2</b> <small>awaiting owner decision\\. <a class="link" href="/automation/residents/planner\\?question=${QID}#lp-q-${QID.slice(0, 12)}">Read and answer it on its page</a>`), "the question on its resident's page, where its answer is given");
  assert.match(svgOf(lanes), /<text class="gt-note gt-note--parked"[^>]*>resident planner: awaiting owner decision<\/text>/, "the timeline says it beside the bar");
  const seed = barsOf("id=web", d);
  const row = seed.rows.find((r) => r.ref === R(2));
  assert.deepEqual([row.status, row.parkedBy, row.parkedWords, row.parkedResident, row.waiting], ["parked", "resident", "awaiting owner decision", "planner", true]);
  assert.equal(row.start, Date.UTC(2026, 9, 5), "drawn from the day it was asked, as a parked run");
  assert.deepEqual(seed.rows.find((r) => r.ref === R(3)).afterWaits, { ref: R(2), who: "you" }, "what is after it says it waits for you");
  // The member's spelling wins, ignoring case; an item of no member keeps its own; an Azure work item is its project's.
  assert.equal(refOfItem("github:Acme/Web#2", ["github:acme/web"]), R(2));
  assert.equal(refOfItem("github:other/repo#2", ["github:acme/web"]), "github:other/repo#2");
  assert.equal(refOfItem("azure:Proj/repo#7", []), "azure:Proj#7");
  for (const bad of ["github:acme/web!2", "local:x#1", "github:acme#2", null]) assert.equal(refOfItem(bad, []), null, String(bad));
});

test("the mark goes when the question does, and needs the operator's read of its item: a viewer, an agent and a failed read mark nothing", async () => {
  const statuses = (parked, items) => [...itemStatuses({ parked }, ["github:acme/web"], "web", items).keys()];
  assert.deepEqual(statuses([asked(QID)], { [QID]: R(2) }), [R(2)]);
  assert.deepEqual(statuses([], { [QID]: R(2) }), [], "answered, withdrawn or expired: its row is gone, and so is the mark");
  assert.deepEqual(statuses([asked(QID, { question: { id: QID, state: "answered" } })], { [QID]: R(2) }), [], "a row whose question is no longer open");
  assert.deepEqual(statuses([asked(QID, { answered: true })], { [QID]: R(2) }), []);
  assert.deepEqual(statuses([asked(QID)], null), [], "no item read: nothing marked");
  assert.deepEqual(statuses([asked(QID2)], { [QID]: R(2) }), [], "a question whose item was not read");
  const viewer = await page("id=web&view=timeline", data({ parked: [asked(QID)] }), "viewer");
  assert.ok(!barsOf("id=web", data({ parked: [asked(QID)] }), "viewer").rows.some((r) => r.parkedBy === "resident"), "a viewer's load holds no item, so nothing is marked");
  assert.doesNotMatch(viewer, /planner/);
  const unread = await page("id=web&view=timeline", data({ parked: [asked(QID)], residentItems: { unreachable: true } }));
  assert.doesNotMatch(unread, /awaiting owner decision/);

  // The load reads the items for an operator alone, on any console, and only where the snapshot lists such a question.
  const calls = [];
  const snapshot = data({ parked: [asked(QID), asked("e".repeat(64), { question: { id: "e".repeat(64), state: "answered" } })] }).snapshot;
  const deps = { fleet: { snapshot: async () => snapshot, residentQuestionItems: async (ids) => (calls.push(ids), { items: { [QID]: R(2) } }) }, roadmap: { read: async () => ({ current: null }), readAll: async () => ({ rows: [] }), waiting: async () => ({ rows: [] }) } };
  const load = (who, name = "project-roadmap", qs = "id=web") => loadPageData(name, parsePageQuery(name, new URLSearchParams(qs)).query, deps, who);
  assert.deepEqual((await load({ role: "operator" })).residentItems, { items: { [QID]: R(2) } });
  assert.deepEqual(calls, [[QID]], "the open question's id alone");
  assert.equal((await load({ role: "operator", readOnly: true })).residentItems?.items?.[QID], R(2), "a read-only console's operator reads it, as its resident's page does");
  for (const role of ["viewer", "agent"]) assert.equal((await load({ role })).residentItems, undefined, role);
  assert.equal(calls.length, 2, "never for a viewer or an agent");
  for (const [name, qs] of [["project-home", "id=web"], ["projects-timeline", ""]]) assert.ok((await load({ role: "operator" }, name, qs)).residentItems, name);
  assert.equal((await load({ role: "operator" }, "parked", "")).residentItems, undefined, "Parked reads the words its own way");
});

test("what the flow says an item waits for: drawn as a parked one from that day, whom for in the reader's words, and what is after it says so", async () => {
  const roadmap = { ...ROADMAP, waitsFor: { [R(2)]: { who: "owner", since: "2026-10-03", why: "secret wait reason" }, [R(5)]: { who: "the billing team", since: "2026-10-06" }, [R(4)]: { who: "owner", since: "2026-10-01" } } };
  const op = await page("id=web&view=timeline", data({ roadmap }));
  assert.match(op, /waits for you since 3 Oct/);
  assert.match(op, /waits for the billing team since 6 Oct/, "an operator reads the flow's own label");
  assert.match(op, /<b>web#2 waits for you<\/b> <small>the flow's update says so, since 3 Oct\. <svg class="ic ic--sm" aria-hidden="true"><use href="#i-edit"><\/use><\/svg><span class="sr">The flow's reason: <\/span>secret wait reason<\/small>/, "and its why, with the flow's mark, under Waiting for you");
  const viewer = await page("id=web&view=timeline", data({ roadmap }), "viewer");
  assert.match(viewer, /waits for a person since 3 Oct/);
  assert.match(viewer, /waits for a person since 6 Oct/);
  for (const secret of ["secret wait reason", "billing team"]) assert.ok(!viewer.includes(secret), `a viewer never reads ${secret}`);
  const html = await page("id=web&view=timeline", data({ roadmap }));
  const seed = barsOf("id=web", data({ roadmap }));
  const of = (ref) => seed.rows.find((r) => r.ref === ref);
  assert.deepEqual([of(R(2)).parkedBy, of(R(2)).parkedWho, of(R(2)).parkedSince, of(R(2)).waiting, of(R(2)).start], ["wait", "you", Date.UTC(2026, 9, 3), true, Date.UTC(2026, 9, 3)]);
  assert.equal(of(R(2)).end, Date.UTC(2026, 9, 8) + 3 * DAY, "to the estimate after today: no Now slot starts it");
  assert.deepEqual(of(R(3)).afterWaits, { ref: R(2), who: "you" });
  assert.ok(of(R(3)).start >= of(R(2)).end, "never before what it waits on");
  assert.ok(!seed.rows.some((r) => r.ref === R(4)), "a dropped item is no bar, wait or not");
  assert.match(html, /waits for you<\/td>|waits for you</);
  assert.match(html, /2026-10-03 \(waiting since\)/);
  const vseed = barsOf("id=web", data({ roadmap }), "viewer");
  assert.match(svgOf(await page("id=web&view=timeline", data({ roadmap }), "viewer")), /waits for a person since 6 Oct/, "the timeline's note in the viewer's words");
  assert.equal(vseed.rows.find((r) => r.ref === R(5)).parkedWho, "a person", "the flow's label is an operator's");
  assert.ok(!JSON.stringify(vseed).includes("secret wait reason"));
  // A wait that is not one (a bad day, a label too long) is no wait.
  const odd = barsOf("id=web", data({ roadmap: { ...ROADMAP, waitsFor: { [R(2)]: { who: "owner", since: "3 Oct" }, [R(5)]: { who: "x".repeat(41), since: "2026-10-01" } } } }));
  assert.ok(odd.rows.every((r) => r.parkedBy !== "wait"));
  // An agent reads whom for as a closed word and since when: never the label or the why.
  const agent = agentRoadmap({ current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap }, proposal: null, pins: {}, last: null, log: [], facts: null });
  assert.deepEqual(agent.current.roadmap.waitsFor, { [R(2)]: { who: "owner", since: "2026-10-03" }, [R(5)]: { who: "other", since: "2026-10-06" }, [R(4)]: { who: "owner", since: "2026-10-01" } });
});

test("what was done in the last 14 days: finished bars under the lanes from where the roadmap first held each, a not-planned close told apart, and gone after 14 days", async () => {
  const html = await page("id=web&view=timeline", data());
  const seed = barsOf("id=web", data());
  const done = seed.rows.filter((r) => r.lane === "done");
  assert.deepEqual(done.map((r) => [r.ref, r.done]), [["github:acme/web#8", "merged"], [R(7), "completed"], [R(9), "not-planned"]], "the most recently closed first; one closed 20 days ago is gone");
  const of = (ref) => done.find((r) => r.ref === ref);
  assert.equal(of(R(7)).start, NOW - 9 * DAY, "from its entry into a lane");
  assert.equal(of(R(7)).end, NOW - 2 * DAY, "to its close");
  assert.equal(of("github:acme/web#8").start, NOW - 5 * DAY, "else from its creation");
  assert.equal(of(R(9)).start, Date.UTC(2026, 9, 8) - 28 * DAY, "held to the chart's window");
  assert.equal(of(R(9)).capped, true);
  for (const r of done) assert.deepEqual(Object.keys(r).sort(), ["began", "capped", "done", "end", "from", "kind", "label", "lane", "reason", "ref", "start"], "references, dates and closed words");
  assert.equal(of(R(7)).label, "web#7", "its label short by the project's one member (#1291)");
  assert.match(html, /Done \(14 days\)/);
  assert.match(html, /closed: not planned/, "the table tells a not-planned close apart");
  assert.match(html, /2026-09-29 \(entered the roadmap\)/);
  // The timeline's own band, as the WorkRoadmap card draws it: a check for a done item, a cross for a not-planned one, every role's.
  const lanes = svgOf(await page("id=web&view=timeline", data(), "viewer"));
  assert.match(lanes, /<text class="gt-grp" x="10" y="[\d.]+">Done \(14 days\)<\/text>/);
  assert.match(lanes, /<rect class="gt-b gt-b--fin"[^>]*\/><text class="gt-note gt-note--fin"[^>]*>\u2713 merged 7 Oct<\/text>/);
  assert.match(lanes, /<rect class="gt-b gt-b--np"[^>]*\/><text class="gt-note gt-note--fin"[^>]*>\u2715 closed: not planned 5 Oct<\/text>/);
  // Gone 14 days after it closed: the same facts read later draw none of it.
  assert.deepEqual(doneItems(facts({ done: DONE }), { now: NOW + 13 * DAY }).map((d) => d.ref), ["github:acme/web#8"]);
  assert.deepEqual(doneItems(facts({ done: DONE }), { now: NOW + 14 * DAY }), []);
  // An agent token reads what was done as references, closed words and times.
  const agent = agentRoadmap({ current: null, proposal: null, pins: {}, last: null, log: [], facts: facts({ done: [...DONE, { ref: R(11), member: "github:acme/web", kind: "issue", closedAt: NOW, reason: "won't fix <b>" }] }) });
  assert.deepEqual(agent.facts.done.map((d) => [d.ref, d.reason]), [[R(7), "completed"], ["github:acme/web#8", "merged"], [R(9), "not-planned"], [R(10), "completed"], [R(11), null]], "a reason outside the closed words is none");
  assert.deepEqual(agent.facts.repos[0], { member: "github:acme/web", state: "read", done: "read" });
  // Under the repository filter, only its own.
  const other = data({ done: [...DONE, { ref: "github:acme/api#1", member: "github:acme/api", kind: "issue", closedAt: NOW - DAY, reason: "completed" }] });
  other.snapshot.projects.projects[0].members.push("github:acme/api");
  assert.ok(!barsOf("id=web&repo=github%3Aacme%2Fweb", other).rows.some((r) => r.ref === "github:acme/api#1"));
});

test("the bounds hold: at most 50 done bars, the fleet's too, and no done item reaches the open lanes", async () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ ref: R(100 + i), member: "github:acme/web", kind: "pr", closedAt: NOW - i * 60_000, reason: "merged" }));
  const seed = barsOf("id=web", data({ done: many }));
  assert.equal(seed.rows.filter((r) => r.lane === "done").length, ROADMAP_DONE_MAX);
  assert.equal(seed.rows.filter((r) => r.lane !== "done").length, 4, "the lanes' own bars, as they were");
  assert.equal(ROADMAP_DONE_DAYS, 14);
  // The fleet's timeline: every project's done items in one Done group at the bottom, the newest 50.
  const projects = ["a", "b"].map((id) => ({ id, members: ["github:acme/web"], roadmap: { mode: "keep", nowLimit: 2 } }));
  const read = (p) => ({ current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { ...ROADMAP, project: p } }, proposal: null, pins: {}, last: null, log: [], facts: facts({ done: many }) });
  const parsed = parsePageQuery("projects-timeline", new URLSearchParams(""));
  const html = String((await renderPage("projects-timeline", { query: parsed.query, session: { name: "ops", role: "operator" }, data: { now: NOW, snapshot: { projects: { projects }, triggers: { triggers: [] }, parked: [] }, roadmaps: { rows: [{ project: "a", read: read("a") }, { project: "b", read: read("b") }] } }, readOnly: false, theme: null, maxStreams: 4 })).html);
  // Issue #1363: drawn by the server, Done its own band at the foot, its first rows drawn and the 50 in the table under it.
  const svg = /<svg class="gt" id="wtl-gt"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? "";
  assert.deepEqual([...svg.matchAll(/<text class="gt-grp" x="10" y="[\d.]+">([^<]+)<\/text>/g)].map((m) => m[1]), ["a", "b", "Done (14 days)"]);
  assert.equal([...svg.matchAll(/<rect class="gt-b gt-b--fin"/g)].length, FLEET_BAND_ROWS, "a band draws its first rows");
  const table = html.slice(html.indexOf('aria-label="Every project&#39;s roadmap"'));
  assert.equal([...table.matchAll(/<td data-l="Lane">Done \(14 days\)<\/td>/g)].length, ROADMAP_DONE_MAX, "the table holds the newest 50");
  assert.ok([...table.matchAll(/<td data-l="Project"><a class="link" href="\/projects\/(a|b)\/roadmap\?view=timeline">\1<\/a><\/td><td data-l="Item"><span class="code">[^<]+<\/span><\/td><td data-l="Lane">Done/g)].length === ROADMAP_DONE_MAX, "each named by its project");
  assert.match(html, /may be missing/, "and says the rest were cut");
  assert.match(html, /: \d+ more items are in the table below\./, "and that the drawing leaves some to the table");
});

test("the timeline draws a done bar with its mark, a wait and a resident's question as a parked bar, what is after a wait as after it, and every word as text", async () => {
  // Issue #1363: the browser's chart (timeline-client.mjs) drew these until every roadmap's timeline became the server's
  // (`roadmap-gantt.mjs`), and the chart's code went; the same claims, held to the drawing the page now serves.
  const roadmap = { ...ROADMAP, waitsFor: { [R(2)]: { who: "<b>ops</b>", since: "2026-10-03" } } };
  const svg = svgOf(await page("id=web&view=timeline", data({ roadmap })));
  assert.match(svg, /<text class="gt-grp" x="10" y="[\d.]+">Done \(14 days\)<\/text>/);
  assert.match(svg, /<text class="gt-note gt-note--fin"[^>]*>✕ closed: not planned 5 Oct<\/text>/);
  assert.match(svg, /<text class="gt-note gt-note--parked"[^>]*>waits for &lt;b&gt;ops&lt;\/b&gt; since 3 Oct<\/text>/, "the flow's label, an operator's, as text");
  // #3 comes after #2 in the flow's order and #2 waits for a person: its note says so, never that it starts when a slot frees.
  assert.match(svg, /<text class="gt-note gt-note--plan"[^>]*>after web#2 \(waits for &lt;b&gt;ops&lt;\/b&gt;\)<\/text>/);
  assert.doesNotMatch(svg, /<b>ops<\/b>|starts when a Now slot frees/);
  const resident = svgOf(await page("id=web&view=timeline", data({ parked: [asked(QID)], residentItems: { items: { [QID]: R(2) } } })));
  assert.match(resident, /<text class="gt-note gt-note--parked"[^>]*>resident planner: awaiting owner decision<\/text>/);
});

test("an item a lane still holds is shown there as closed on the forge, never also as a finished bar: the chart's rows stay one per item", async () => {
  // #2 is on Next and closed yesterday; the flow has not moved it since.
  const facts2 = { ...DONE[0], ref: R(2), closedAt: NOW - DAY, entered: NOW - 8 * DAY };
  const d = { ...data({ done: [facts2, ...DONE] }) };
  d.roadmap.facts.items = d.roadmap.facts.items.filter((i) => i.ref !== R(2));
  const rows = barsOf("id=web", d).rows;
  assert.equal(rows.filter((r) => r.ref === R(2)).length, 1, "one row for #2");
  assert.equal(rows.find((r) => r.ref === R(2)).lane, "next", "on its lane, closed");
  const lanes = await page("id=web&view=timeline", d);
  assert.match(lanes, new RegExp(`title="${R(2)}"><i class="gl-m gl-m--line tone-ok" role="img" aria-label="Closed on the forge"[^]*?<b class="sr">More about ${R(2)}</b></summary><div class="wf-fold__b"><span class="tk__acts"><span class="badge tone-ok">`), "drawn on its lane, done");
  assert.equal(svgOf(lanes).split(`<title>${R(2)}</title>`).length, 2, "and one row of the timeline");
});

test("which item a resident's question names is an operator's alone, whatever data a viewer's page is handed", async () => {
  const d = data({ parked: [asked(QID)], residentItems: { items: { [QID]: R(2) } } });
  const viewer = await page("id=web&view=timeline", d, "viewer");
  assert.doesNotMatch(viewer, /planner/);
  assert.doesNotMatch(viewer, /awaiting owner decision/i);
});

test("a repository whose closed lists did not answer is said so, not called cut", async () => {
  const d = data();
  d.roadmap.facts.repos = [{ member: "github:acme/web", state: "read", done: "unread" }];
  const lanes = await page("id=web&view=timeline", d);
  assert.match(lanes, /The closed lists of 1 repository did not answer at the last read, so what it closed is not shown\./);
  assert.doesNotMatch(lanes, /were cut at their bound/);
  assert.equal(lanes.split("The closed lists of 1 repository").length, 2, "said once, under the timeline");
});
