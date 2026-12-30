import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { readConfigTool } from "../src/config-tools.mjs";
import { datedGoals, goalSharers, missingWords, slackWords } from "../src/console/goal-part.mjs";
import { stateOf } from "../src/console/live.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { ROADMAP_DRAW } from "./helpers/roadmap-goldens.mjs";
import { TIMELINE_DRAW } from "./helpers/timeline-goldens.mjs";
import { panelOf } from "./helpers/panel-of.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { goalsData, goalsDeps } from "./helpers/goal-reads.mjs";

// Issue #1363: a project's goal drawn: its day, the path of items it still needs and the days of slack, on Projects > Timeline
// (`p-wtlc-goals`, the day over the chart, the path under Every link between tasks, the diamonds, what an answer moves) and on the project's own timeline (its diamond). A project's Roadmap has it as a row (console-roadmap-goals.test.mjs, #1674). What each number is
// from is the worker's (`goal-path.test.mjs`); here is what a person reads, and that nobody but an operator reads a goal's name.

const NOW = Date.UTC(2026, 9, 8, 12);
const A = (n) => `github:acme/api#${n}`;
const W = (n) => `github:acme/web#${n}`;
const NAME = "Billing launch";
const fact = (ref, extra = {}) => ({ ref, member: ref.slice(0, ref.indexOf("#")), kind: "issue", draft: false, updatedAt: NOW, blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });
const read = (project, { now = [], next = [], later = [], forecast = {}, items }) => ({
  current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { version: 1, project, lanes: { now, next, later, notPlanned: [] }, why: {}, forecast, dependsOn: {} } },
  proposal: null, pins: {}, last: null, log: [],
  facts: { at: "2026-10-08T10:00:00.000Z", cut: false, repos: [{ member: `github:acme/${project}`, state: "read", done: "read" }], items, done: [] },
});
const days = (start, count) => ({ start, days: count });
const project = (id, goal = null) => ({ id, members: [`github:acme/${id}`], roadmap: { mode: "keep", nowLimit: 2 }, ...(goal === null ? {} : { goal }) });
// api#1 blocks web#5 on the forge; each is forecast, the last day of the last the 19th of October.
const API = (forecast = { [A(1)]: days("2026-10-08", 4) }) => read("api", { now: [A(1)], forecast, items: [fact(A(1), { blocks: [W(5)] })] });
const WEB = (forecast = { [W(5)]: days("2026-10-12", 8) }) => read("web", { now: [W(5)], later: [W(9)], forecast, items: [fact(W(5), { blockedBy: [A(1)] }), fact(W(9))] });
const GOAL = (date = "2026-10-27") => ({ name: NAME, date });

async function draw(page, { projects, roadmaps, query, role = "operator", now = NOW, readOnly = false, parked = [] }) {
  const parsed = parsePageQuery(page, new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const own = roadmaps[0];
  const goals = goalsData({ projects, roadmaps: { rows: roadmaps }, now }, role === "operator");
  const data = { now, goals: role === "agent" ? agentReadProjection({ goals }).goals : goals, snapshot: { projects: { projects }, triggers: { triggers: [] }, parked }, ...(page === "projects-timeline" ? { roadmaps: { rows: roadmaps } } : { roadmap: own.read, goalRoadmaps: { rows: roadmaps.slice(1) } }) };
  return String((await renderPage(page, { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, maxStreams: 4 })).html);
}
const both = (goalA, goalW, api = API(), web = WEB()) => ({ projects: [project("web", goalW), project("api", goalA)], roadmaps: [{ project: "web", read: web }, { project: "api", read: api }] });
const panel = (html, id) => html.slice(html.indexOf(`<section id="${id}"`), html.indexOf("</section>", html.indexOf(`<section id="${id}"`)));
const said = (html) => html.replace(/<title>[\s\S]*?<\/title>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const timeline = async (input) => draw("projects-timeline", { query: "", ...input });
/** The path to a goal, whole, as Every link between tasks has it. */
const pathOf = (html) => { const rest = panelOf(html, "p-wtlc-rest"), at = rest.indexOf("<b>The path to "); return at < 0 ? "" : rest.slice(at, rest.indexOf("<b>The same, as a table</b>")); };
const path = async (input) => pathOf(await timeline(input));

test("a goal's path says the goal and its day, the slack and the items across the projects that share it, in one line", async () => {
  const html = await path(both(GOAL(), GOAL()));
  assert.match(html, /<b>The path to Billing launch<\/b>/);
  assert.match(said(html), /8 days of slack\. api#1, web#5, then Billing launch on 27 Oct\./);
  assert.match(said(html), /Its last day[^]*api#1 api 11 Oct -[^]*web#5 web 19 Oct api#1/, "the whole path says each item's last day, not the day after it");
  assert.match(html, /<b>The whole path<\/b><span>2 items<\/span>/);
  assert.doesNotMatch(said(html), /web#9/, "what stands in Later and nothing waits for is not on it");
  // A name differing in case and spaces is the same goal; another name is another goal, so api's items are web's no more.
  assert.match(said(await path(both({ ...GOAL(), name: "billing  LAUNCH" }, GOAL()))), /8 days of slack\. api#1, web#5, then Billing launch on 27 Oct\./);
  // An item of another goal's project that the goal waits for is on its path too (#1674).
  assert.match(said(await path(both({ ...GOAL(), name: "Another" }, GOAL()))), /8 days of slack\. api#1, web#5, then Billing launch on 27 Oct/);
});

test("late, past its day, no slack left and not known are four different sentences, and only the last names what is missing", async () => {
  const of = async (date, over = {}) => said(await path({ ...both(GOAL(date), GOAL(date), over.api, over.web), ...over.input }));
  assert.match(await of("2026-10-20"), /1 day of slack\. api#1, web#5, then/);
  assert.match(await of("2026-10-19"), /No slack left\. api#1, web#5, then/, "work to the goal's own day is in time");
  assert.match(await of("2026-10-18"), /1 day late\. The last forecast on its path ends after 18 Oct\./);
  assert.match(await of("2026-10-17"), /2 days late\. The last forecast on its path ends after 17 Oct\. api#1, web#5, then/);
  assert.match(await of("2026-10-06"), /2 days late\. 6 Oct went by with 2 items still open\./);
  const unknown = await of("2026-10-27", { web: WEB({}) });
  assert.match(unknown, /The slack is not known\. api#1, web#5, then Billing launch on 27 Oct\. web#5 has no forecast\./);
  assert.doesNotMatch(unknown, /days? of slack|days? late/, "no number is made up, though the timeline draws web#5 with its estimate of three days");
  // An unread link says which item's, and never counts as no link.
  const web = WEB();
  web.facts.items[0] = fact(W(5), { linksUnread: true });
  assert.match(await of("2026-10-27", { web }), /The slack is not known\.[^]*What blocks web#5 was not read whole\./);
  // Another project of the goal whose roadmap did not read is named; its items are never taken for none.
  assert.match(said(await path({ projects: both(GOAL(), GOAL()).projects, roadmaps: [{ project: "web", read: WEB() }, { project: "api", read: { unreadable: "timeout" } }] })), /The roadmap of api could not be read\./);
});

test("nothing in Now or Next is no \"nothing left to do\", and a repository not read whole is named", async () => {
  const alone = async (read, role) => said(await path({ projects: [project("web", GOAL())], roadmaps: [{ project: "web", read }], role }));
  const later = read("web", { later: [W(9), W(5)], items: [fact(W(5)), fact(W(9))] });
  for (const role of ["operator", "viewer"]) assert.match(await alone(later, role), /Nothing in Now or Next\. No slack is counted until a task of it stands there\./);
  assert.match(await alone(read("web", { items: [fact(W(5))] })), /Nothing in Now or Next\./, "on no lane at all");
  assert.match(await alone(read("web", { items: [] })), /Nothing in Now or Next\./);
  const unread = read("web", { items: [] });
  unread.facts.repos.push({ member: "github:acme/docs", state: "unread" });
  assert.match(await alone(unread), /The slack is not known\. The open items of web were not read whole, so what is left there is not known\./);
  for (const got of [later, unread]) assert.doesNotMatch(await alone(got), /Nothing left to do/i);
  // The timeline's diamond says the same words.
  const html = await timeline({ projects: [project("web", GOAL())], roadmaps: [{ project: "web", read: later }] });
  assert.match(html, />27 Oct: nothing in Now or Next<\/text>/);
});

test("a goal of today still has its day, tomorrow it is late; a clock that changes on the way moves no day", async () => {
  const today = both(GOAL("2026-10-08"), GOAL("2026-10-08"), API({ [A(1)]: days("2026-10-07", 1) }), WEB({ [W(5)]: days("2026-10-07", 1) }));
  // The console's day is the UTC day, to its last millisecond.
  for (const [now, words] of [[Date.UTC(2026, 9, 8), /The slack is not known\./], [Date.UTC(2026, 9, 8, 23, 59, 59, 999), /The slack is not known\./], [Date.UTC(2026, 9, 9), /1 day late\. 8 Oct went by/]]) assert.match(said(await path({ ...today, now })), words, new Date(now).toISOString());
  // Europe's clocks go back on 25 October 2026 and forward on 28 March 2027: whole days, whatever zone the machine is in.
  const zone = process.env.TZ;
  const ends = (last) => both(GOAL("2026-10-08"), GOAL("2026-10-08"), API({ [A(1)]: days("2026-10-08", 1) }), WEB({ [W(5)]: days("2026-10-08", last) }));
  try {
    for (const tz of ["Europe/Amsterdam", "America/New_York", "Pacific/Pago_Pago", "Pacific/Kiritimati"]) {
      process.env.TZ = tz;
      // The goal's own day, its work ending that day: in time from the day's first moment to its last, one day late on the next.
      for (const now of [Date.UTC(2026, 9, 8), Date.UTC(2026, 9, 8, 23, 59, 59, 999)]) {
        assert.match(said(await path({ ...ends(1), now })), /No slack left\./, `${tz} ${now}`);
        assert.match(said(await path({ ...ends(2), now })), /1 day late\. The last forecast on its path ends after 8 Oct\./, `${tz} ${now}`);
      }
      assert.match(said(await path({ ...ends(1), now: Date.UTC(2026, 9, 9) })), /1 day late\. 8 Oct went by with 2 items still open\./, tz);
      assert.match(said(await path(both(GOAL("2026-10-27"), GOAL("2026-10-27")))), /8 days of slack/, tz);
      assert.match(said(await path({ ...both(GOAL("2027-03-29"), GOAL("2027-03-29"), API({ [A(1)]: days("2027-03-20", 4) }), WEB({ [W(5)]: days("2027-03-24", 3) })), now: Date.UTC(2027, 2, 19, 12) })), /3 days of slack/, tz);
    }
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test("two days for one shared goal: both are said, and none is picked", async () => {
  const input = both(GOAL("2026-11-03"), GOAL("2026-10-27"));
  const goal = said(await path(input));
  assert.match(goal, /The path to Billing launch/);
  assert.match(goal, /No one day\. Its two projects say 27 Oct and 3 Nov, so no slack is counted until they say the same\./);
  const html = await timeline(input);
  assert.equal(html.split('class="gt-ms"').length, 3, "a diamond at each day");
  assert.match(html, />27 Oct and 3 Nov: no one day<\/text>/);
  assert.equal(html.split("gt-dep--crit").length, 2, "one link of the path, api#1 to web#5, and no arrow that says which day it is");
  assert.doesNotMatch(said(pathOf(html)), /days? of slack|days? late/);
});

test("Projects > Timeline: a diamond under the last of the goal's projects, its path outlined, and Needs you says which parked item is on it", async () => {
  const parked = [{ kind: "github", target: "acme/api#1", jobId: "gh-1", answered: false, question: { state: "open" }, parkedAt: NOW - 86_400_000 }];
  const html = await timeline({ ...both(GOAL(), GOAL()), parked });
  const svg = /<svg class="gt" id="wtl-gt"[\s\S]*?<\/svg>/.exec(html)[0];
  assert.equal(svg.split('class="gt-ms"').length, 2, "one goal, one diamond, whichever of its projects is drawn");
  assert.match(svg, /<text class="gt-ttl gt-ttl--ms"[^>]*>Billing launch<\/text>/);
  assert.match(svg, />27 Oct: 8 days of slack<\/text>/);
  assert.equal(svg.split("gt-dep--crit").length, 3, "the link between its two items, and the arrow from the last to its day");
  const rowOf = (ref) => svg.slice(svg.indexOf(`<title>${ref}</title>`), svg.indexOf("</g>", svg.indexOf(`<title>${ref}</title>`)));
  assert.match(rowOf(A(1)), /gt-b--crit/);
  assert.match(rowOf(W(5)), /gt-b--crit/);
  assert.doesNotMatch(rowOf(W(9)), /gt-b--crit/);
  assert.match(html, /on the path to a goal date/);
  assert.match(html, /aria-current="page">To the last goal<\/a>/);
  const path = pathOf(html);
  assert.match(path, /<b>The path to Billing launch<\/b>/);
  assert.match(said(path), /8 days of slack\. api#1 \(needs you\), web#5, then Billing launch on 27 Oct\./);
  assert.match(said(panel(html, "p-wtlc-you")), /api#1 waits for your answer, holds up web#5 and Billing launch, for 1 day/);
  // The two cards that lead: the goal over the chart with its day, and whether it makes it.
  assert.match(panel(html, "p-wtlc-chart"), /<li class="tl9-goal[^"]*"><a[^>]* href="\/goals\/[^"]+"><span>Billing launch<\/span>/);
  assert.match(said(panel(html, "p-wtlc-goals")), /Billing launch 8 days of slack Each day that api#1 waits takes one from it\./);
  // Where no goal is on it, neither the flag nor the marks: an item off the path holds up what waits for it alone.
  const none = await timeline({ ...both(null, null), parked });
  assert.match(said(panel(none, "p-wtlc-you")), /holds up web#5, for 1 day/);
  assert.equal(pathOf(none), "");
  assert.doesNotMatch(none, /gt-ms|gt-b--crit|gt-k--ms|To the goal/);
});

test("a wait costs a goal a day only where the goal's last day hangs on that task now", async () => {
  const parked = [{ kind: "github", target: "acme/api#1", jobId: "gh-1", answered: false, question: { state: "open" }, parkedAt: NOW - 86_400_000 }];
  const goals = async (api, web = WEB(), date = "2026-11-20") => said(panel(await timeline({ ...both(GOAL(date), GOAL(date), api, web), parked }), "p-wtlc-goals"));
  const costs = /Each day that/;
  // web#5 comes after api#1 and after api#2, which takes longer: api#1 can take 1, 5 or 9 days and the goal ends the same day.
  const beside = (count) => read("api", { now: [A(1), A(2)], forecast: { [A(1)]: days("2026-10-08", count), [A(2)]: days("2026-10-08", 10) }, items: [fact(A(1), { blocks: [W(5)] }), fact(A(2), { blocks: [W(5)] })] });
  const last = read("web", { now: [W(5)], forecast: { [W(5)]: days("2026-10-18", 8) }, items: [fact(W(5), { blockedBy: [A(1), A(2)] })] });
  for (const count of [1, 5, 9]) assert.match(await goals(beside(count), last), /26 days of slack$/, String(count));
  // The moment it ends as late as the longer one, the last day hangs on it too.
  assert.match(await goals(beside(10), last), /Each day that api#1 waits takes one from it\./);
  // Room between its end and what comes after it, a forecast that has not begun, and a day gone by: no day is lost by waiting.
  assert.doesNotMatch(await goals(API({ [A(1)]: days("2026-10-08", 3) })), costs, "a day of room");
  assert.match(await goals(API({ [A(1)]: days("2026-10-08", 4) })), costs, "none");
  assert.doesNotMatch(await goals(API({ [A(1)]: days("2026-10-09", 3) })), costs, "it begins tomorrow");
  assert.doesNotMatch(await goals(API(), WEB(), "2026-10-07"), costs, "its day went by");
  // Two that end last: either one moves the goal's last day, also the one the path names second.
  const ends = read("api", { now: [A(2), A(1)], forecast: { [A(1)]: days("2026-10-08", 14), [A(2)]: days("2026-10-08", 14) }, items: [fact(A(1)), fact(A(2))] });
  const apart = read("web", { now: [W(5)], forecast: { [W(5)]: days("2026-10-12", 8) }, items: [fact(W(5))] });
  for (const lanes of [[A(2), A(1)], [A(1), A(2)]]) { ends.current.roadmap.lanes.now = lanes; assert.match(await goals(ends, apart), costs, lanes.join()); }
});

test("two weeks of the timeline that do not reach the goal's day draw no diamond, and say so", async () => {
  const input = both(GOAL(), GOAL());
  const own = panel(await draw("project-roadmap", { ...input, query: "id=web&view=timeline&range=2w" }), "p-wrm-timeline");
  assert.match(own, /<svg class="gt"/);
  assert.doesNotMatch(own, /class="gt-ms"/);
  assert.match(said(own), /The goal's day, 27 Oct, lies outside the weeks drawn\./);
  const whole = panel(await draw("project-roadmap", { ...input, query: "id=web&view=timeline" }), "p-wrm-timeline");
  assert.equal(whole.split('class="gt-ms"').length, 2, "the whole roadmap reaches it");
  assert.doesNotMatch(said(whole), /lies outside the weeks drawn/);
  const every = await timeline({ ...input, query: "range=2w" });
  assert.doesNotMatch(every, /class="gt-ms"/);
  assert.match(said(every), /1 goal has its day outside the weeks drawn/);
});

test("a viewer reads a goal's day, slack and path, and its name nowhere on either page; an agent's copy holds what a viewer reads", async () => {
  const input = both(GOAL(), GOAL());
  const goal = await path({ ...input, role: "viewer" });
  assert.match(goal, /<b>The path to the goal on 27 Oct<\/b>/);
  assert.match(said(goal), /8 days of slack\. api#1, web#5, then the goal on 27 Oct\./);
  for (const html of [await draw("project-roadmap", { query: "id=web", ...input, role: "viewer" }), await timeline({ ...input, role: "viewer" }), await ROADMAP_DRAW["roadmap-goal.viewer"](), await ROADMAP_DRAW["roadmap-goal-unknown.viewer"](), await TIMELINE_DRAW["projects-timeline-goals.viewer"]()]) {
    assert.doesNotMatch(html, /Billing launch|New checkout(?! tests)/i);
    assert.doesNotMatch(html, /project-goal/, "nor any form of it");
  }
  assert.match(await timeline({ ...input, role: "viewer" }), /<b>The path to the goal on 27 Oct<\/b>/);
  // An operator whose console takes no changes reads it and has no form.
  const closed = await path({ ...input, readOnly: true });
  assert.match(closed, /The path to Billing launch/);
  assert.doesNotMatch(closed, /form=new/);
  // An agent's copy has the day of a project's goal alone, and of the goals the days, the slack and the path, by reference (#1674).
  const copy = agentReadProjection({ projects: { projects: input.projects } });
  assert.deepEqual(copy.projects.projects.map((p) => p.goal), [{ date: "2026-10-27" }, { date: "2026-10-27" }]);
  const seen = await path({ ...input, role: "agent" });
  assert.match(said(seen), /8 days of slack\. api#1, web#5, then the goal on 27 Oct\./);
  assert.doesNotMatch(seen, /Billing launch/i);
  // The live state every open page reads holds no goal for anybody.
  for (const role of ["operator", "viewer", "agent"]) assert.doesNotMatch(JSON.stringify(stateOf({ projects: { projects: input.projects } }, role, { now: NOW })), /Billing launch|2026-10-27/, role);
});

test("the terminal's project list, which a model reads, holds no goal's name", async () => {
  const dir = tempDir("goal-dates-");
  const projectsFile = join(dir, "projects.json");
  writeFileSync(projectsFile, JSON.stringify({ version: 5, projects: [{ id: "web", members: ["github:acme/web"], goal: GOAL() }] }));
  const fleet = () => ({ snapshot: async () => ({ projects: { projects: [project("web", GOAL())] } }), close: async () => {}, dispose: async () => {} });
  const got = JSON.stringify(await readConfigTool("projects", { paths: { projectsFile, scopedLimitsPath: join(dir, "scoped-limits.json"), triggersPath: join(dir, "triggers.json") }, deploymentDir: dir, now: NOW, reads: { fleet } }));
  assert.match(got, /"web"/);
  assert.doesNotMatch(got, /Billing launch/);
});

test("a project's Roadmap reads the roadmaps of the projects that share its goal, and of no other", async () => {
  const projects = [project("web", GOAL()), project("api", { ...GOAL(), name: "BILLING LAUNCH" }), project("docs", { ...GOAL(), name: "Other" }), { ...project("off", GOAL()), roadmap: { mode: "off" } }, project("none")];
  const goals = goalsData({ projects, now: NOW });
  assert.deepEqual(goalSharers(projects, goals, "web"), ["api"]);
  assert.deepEqual(goalSharers(projects, goals, "none"), []);
  const asked = [];
  const deps = (rows) => ({ now: () => NOW, goals: goalsDeps({ projects: rows, now: NOW }), fleet: { snapshot: async () => ({ projects: { projects: rows }, triggers: { triggers: [] }, parked: [] }) }, roadmap: { read: async () => WEB(), readAll: async (ids) => (asked.push(ids), { rows: ids.map((id) => ({ project: id, read: API() })) }) } });
  const load = (rows, page = "project-roadmap") => loadPageData(page, parsePageQuery(page, new URLSearchParams("id=web")).query, deps(rows), { role: "operator" });
  assert.deepEqual((await load(projects)).goalRoadmaps.rows.map((r) => r.project), ["api"]);
  assert.equal(Object.hasOwn(await load([project("web", GOAL()), project("api")]), "goalRoadmaps"), false, "a goal nobody shares reads nothing more");
  assert.deepEqual(asked, [["api"]]);
});

test("a goal drawn from no read at all is not known, and its words name each reason once", () => {
  const goalsAt = (projects) => datedGoals(goalsData({ projects, now: NOW }));
  const [g] = goalsAt([project("web", GOAL()), project("api", GOAL())]);
  assert.equal(slackWords(g), "slack not known");
  assert.deepEqual(missingWords(g, (ref) => ref), ["The roadmap of web and api could not be read."]);
  const [off] = goalsAt([{ ...project("web", GOAL()), roadmap: { mode: "off" } }]);
  assert.deepEqual(missingWords(off, (ref) => ref), ["web keeps no roadmap, so what the goal needs there is not known."]);
  // Goals nobody could read draw nothing and stop nothing.
  for (const none of [null, undefined, { unreadable: "timeout" }, { goals: 4 }]) assert.deepEqual(datedGoals(none), []);
});
