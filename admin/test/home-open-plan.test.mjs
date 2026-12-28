import { test } from "node:test";
import assert from "node:assert/strict";
import { plansKey } from "@edgehero/pi-dispatch/goal-plan";
import { QUESTION_TODO_OPTIONS } from "@edgehero/pi-dispatch/question-contract";
import { emptyRoadmap } from "@edgehero/pi-dispatch/roadmap-plan";
import { roadmapKeys } from "@edgehero/pi-dispatch/roadmap-store";
import { agentReadProjection } from "../src/agent-read.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { HOME_PLAN_WORDS_MAX, HOME_WORDS, homeNext } from "../src/console/panels/home.mjs";
import { needsItemsOf, needsOf, overviewHeadline } from "../src/console/panels/overview.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { blockedItemOf, countsAlone, nearestFirst, openPlanOf } from "../src/open-plans.mjs";
import { ROADMAP_NOW_KEEP_MS, ROADMAP_WAITING_MAX, makeRoadmapService } from "../src/roadmap-view.mjs";
import { NOW, snapshot, viewOf } from "./helpers/overview-snapshot.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1645: a plan a person made in New task (issue #1310) that has a date stands on Home, and the greeting names it where the
// first request holds one of its tasks up.

const DAY = 86_400_000;
const day = (n) => new Date(NOW + n * DAY).toISOString().slice(0, 10);
const API = (n) => `github:acme/api#${n}`;
const task = (n, more = {}) => ({ n, title: `Task ${n}`, member: "github:acme/api", needs: n === 1 ? [] : [n - 1], state: "made", ref: API(175 + n), ...more });
const planOf = (more = {}) => ({
  v: 1, id: "16450000000000aa", project: "api", goal: "A customer can schedule an export, and gets it by mail.", by: day(30),
  who: { by: "alice", via: "new-task" }, at: new Date(NOW - DAY).toISOString(), until: new Date(NOW + 29 * DAY).toISOString(), state: "open",
  tasks: [task(1), task(2)], moved: [], ...more,
});
const roadmapOf = (forecast) => ({ ...emptyRoadmap("api"), lanes: { now: [], next: Object.keys(forecast), later: [], notPlanned: [] }, forecast });
const FORECAST = { [API(176)]: { start: day(1), days: 5 }, [API(177)]: { start: day(6), days: 10 } };
const textOf = (html) => String(html).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/ ([.,:])/g, "$1").trim();

test("a plan in the facts Home's line holds: counts, its first task that is not done, and its slack by the last forecast still open", () => {
  const of = (more, forecast = FORECAST) => openPlanOf(planOf(more), roadmapOf(forecast), NOW);
  assert.deepEqual(of(), { id: "p16450000000000aa", project: "api", goal: planOf().goal, by: day(30), done: 0, tasks: 2, refs: [API(176), API(177)], first: { n: 1, state: "made", ref: API(176) }, slack: { state: "slack", days: 15 } });
  const closed = { closedAt: new Date(NOW - DAY).toISOString() };
  assert.deepEqual([of({ tasks: [task(1, closed), task(2)] }).done, of({ tasks: [task(1, closed), task(2)] }).first.ref], [1, API(177)]);
  assert.deepEqual(of({ tasks: [task(1, closed), task(2, closed)] }).slack, { state: "reached", days: null });
  assert.deepEqual(of({ by: day(10) }).slack, { state: "late", days: 5 });
  assert.deepEqual(of({ by: day(-2) }).slack, { state: "past", days: 2 });
  // One open task without a forecast that still counts, and the slack is not known: never the kinder number.
  for (const forecast of [{}, { [API(176)]: FORECAST[API(176)] }, { ...FORECAST, [API(177)]: { start: day(-9), days: 3 } }, { ...FORECAST, [API(177)]: { start: "soon", days: 3 } }]) assert.deepEqual(of({}, forecast).slack, { state: "unknown", days: null }, JSON.stringify(forecast));
  assert.deepEqual(openPlanOf(planOf(), null, NOW).slack, { state: "unknown", days: null }, "a roadmap nobody could read");
  const asked = of({ tasks: [task(1, { state: "asked", ref: undefined }), task(2)] });
  assert.deepEqual([asked.first, asked.refs, asked.slack.state], [{ n: 1, state: "asked", ref: null }, [API(177)], "unknown"]);
  assert.equal(of({ by: null }).slack, null);
  // Closed before its date, ended, or its days ran out: not named.
  for (const state of ["done", "closed"]) assert.equal(of({ state }), null, state);
  assert.equal(of({ until: new Date(NOW - 1).toISOString() }), null);
});

test("the nearest date is named first, one without a date last, and without the words only the plans with a date are counted", () => {
  const p = (project, by) => ({ project, by, goal: "words", done: 1, tasks: 3, refs: [API(1)], first: null, slack: null });
  assert.deepEqual(nearestFirst([p("d", null), p("c", "2027-02-01"), p("b", "2027-01-15"), p("a", "2027-01-15")]).map((x) => x.project), ["a", "b", "c", "d"]);
  assert.deepEqual(countsAlone({ plans: [p("a", "2027-01-15"), p("d", null)], unread: ["web"] }), { plans: [{ project: "a", done: 1, tasks: 3 }], unread: ["web"] });
});

test("an item a request says it blocks is read as pi-dispatch names it, beside the item the request is on", () => {
  for (const [ref, on, item] of [
    ["#140", API(131), API(140)], ["acme/billing#270", API(131), "github:acme/billing#270"], ["https://github.com/acme/api/issues/140", API(131), API(140)],
    ["https://github.com/acme/api/pull/9", API(131), API(9)], ["https://github.com/acme/api/pull/9/files", API(131), API(9)], ["https://git.test/base/acme/api/pulls/9", "forgejo:acme/api#1", "forgejo:acme/api#9"],
    ["https://github.com/acme/api/actions/runs/9", API(131), null], ["https://gitlab.test/acme/sub/web/-/merge_requests/4/diffs", "gitlab:acme/sub/web#3", "gitlab:acme/sub/web!4"], ["https://gitlab.test/acme/sub/web/-/pipelines/4", "gitlab:acme/sub/web#3", null],
    ["https://dev.azure.com/org/Shop/_workitems/edit/12", "azure:Shop/web!5", "azure:Shop#12"], ["https://dev.azure.com/org/Shop%20A/_git/web/pullrequest/6", "azure:Shop/web!5", "azure:Shop A/web!6"], ["!7", "gitlab:acme/sub/web#3", "gitlab:acme/sub/web!7"], ["https://gitlab.test/acme/sub/web/-/issues/4", "gitlab:acme/sub/web#3", "gitlab:acme/sub/web#4"],
    ["https://gitlab.test/acme/sub/web/-/merge_requests/4", "gitlab:acme/sub/web#3", "gitlab:acme/sub/web!4"], ["#12", "azure:Shop/web!5", "azure:Shop#12"], ["!6", "azure:Shop/web!5", "azure:Shop/web!6"],
    ["#140", null, null], ["the export", API(131), null], [null, API(131), null], ["https://example.test/x", API(131), null], ["https://%", API(131), null],
  ]) assert.equal(blockedItemOf(ref, on), item, `${ref} beside ${on}`);
});

/** The roadmap service over a Valkey that holds these plans (`{ project: [plan or raw text] }`) and roadmaps. */
function service(plans, { roadmaps = { api: roadmapOf(FORECAST) }, down = [], clock = { at: NOW } } = {}) {
  const asked = [];
  const redis = {
    async hgetall(key) { asked.push(key); if (down.some((p) => key === plansKey(p))) throw new Error("ECONNREFUSED"); const p = Object.keys(plans).find((id) => plansKey(id) === key); return Object.fromEntries((plans[p] ?? []).map((plan, i) => [String(i), typeof plan === "string" ? plan : JSON.stringify(plan)])); },
    async eval(_script, _n, key, id, _raw, next) { const p = Object.keys(plans).find((x) => plansKey(x) === key); if (id === "0" && plans[p].length > 0) plans[p] = [JSON.parse(next)]; else plans[p] = [...plans[p], JSON.parse(next)]; return 1; },
    async get(key) { asked.push(key); const p = Object.keys(roadmaps).find((id) => roadmapKeys(id).roadmap === key); return p === undefined ? null : typeof roadmaps[p] === "string" ? roadmaps[p] : JSON.stringify({ id: "r1", at: new Date(NOW - DAY).toISOString(), writer: { kind: "flow" }, roadmap: roadmaps[p] }); },
  };
  return { asked, clock, roadmap: makeRoadmapService({ redis, logsDir: tempDir("home-open-plan-"), now: () => clock.at }) };
}

test("the read: every project's open plans, the nearest date first, and what did not read is named, never taken for no plan", async () => {
  const w = service({ api: [planOf(), planOf({ id: "16450000000000ab", state: "done" })], web: [planOf({ id: "16450000000000ac", project: "web", by: day(9), tasks: [task(1, { member: "github:acme/web", ref: "github:acme/web#5" })] })], docs: [] });
  const got = await w.roadmap.nearestPlans(["api", "web", "docs"], { words: true });
  assert.deepEqual([got.plans.map((p) => [p.project, p.slack.state]), got.unread], [[["web", "unknown"], ["api", "slack"]], []]);
  // Without the words nothing of them leaves the read, though the same kept value answers both.
  const before = w.asked.length;
  assert.deepEqual((await w.roadmap.nearestPlans(["api", "web", "docs"])).plans, [{ project: "web", done: 0, tasks: 1 }, { project: "api", done: 0, tasks: 2 }]);
  assert.equal(w.asked.length, before, "kept for a moment");
  w.clock.at += ROADMAP_NOW_KEEP_MS;
  await w.roadmap.nearestPlans(["api", "web", "docs"]);
  assert.ok(w.asked.length > before, "and read again after it");

  const part = service({ api: [planOf()], web: [] }, { down: ["web"] });
  assert.deepEqual((await part.roadmap.nearestPlans(["api", "web"])).unread, ["web"]);
  const again = part.asked.length;
  await part.roadmap.nearestPlans(["api", "web"]);
  assert.ok(part.asked.length > again, "a read Valkey did not answer is not kept");
  assert.deepEqual(await service({ api: ["{\"v\":99}"] }).roadmap.nearestPlans(["api"], { words: true }), { plans: [], unread: ["api"] }, "a plan of a later release");
  const corrupt = await service({ api: [planOf()] }, { roadmaps: { api: "{" } }).roadmap.nearestPlans(["api"], { words: true });
  assert.deepEqual([corrupt.plans[0].slack.state, corrupt.unread], ["unknown", []], "its plans read, its forecasts did not");

  // However many projects there are, none is left out without a word.
  const many = Array.from({ length: ROADMAP_WAITING_MAX + 1 }, (_, i) => `p${i}`);
  assert.deepEqual((await service({ [many.at(-1)]: [planOf({ project: many.at(-1) })] }).roadmap.nearestPlans(many)).plans, [{ project: many.at(-1), done: 0, tasks: 2 }]);
});

test("a plan a person closes, changes or makes here is on Home at once, also where Home was being read at that moment", async () => {
  const plans = { api: [planOf()] };
  const w = service(plans);
  const named = async () => (await w.roadmap.nearestPlans(["api"])).plans.length;
  assert.equal(await named(), 1);
  const raw = JSON.stringify(plans.api[0]);
  assert.deepEqual(await w.roadmap.swapPlan("api", "0", raw, { ...plans.api[0], state: "closed" }), { outcome: "swapped" });
  assert.equal(await named(), 0, "closed");
  plans.api = [];
  assert.equal(await named(), 0);
  await w.roadmap.addPlan("api", planOf());
  assert.equal(await named(), 1, "made");
  // A read under way while a plan is closed answers what it read, and is not kept.
  w.clock.at += ROADMAP_NOW_KEEP_MS;
  const during = named();
  await w.roadmap.swapPlan("api", "0", JSON.stringify(plans.api[0]), { ...plans.api[0], state: "closed" });
  await during;
  assert.equal(await named(), 0);
});

const PROJECTS = { projects: [{ id: "api", members: ["github:acme/api", "github:acme/billing"], roadmap: { mode: "keep" } }] };
const lineOf = (openPlans, { role = "operator", work } = {}) => {
  const view = viewOf(snapshot({ projects: PROJECTS, ...(work === undefined ? {} : { work }) }), { role });
  return textOf(homeNext({ ...view, data: { ...view.data, openPlans } }));
};
const read = (more = {}, forecast = FORECAST) => ({ plans: [openPlanOf(planOf(more), roadmapOf(forecast), NOW)].filter(Boolean), unread: [] });

test("Coming up names the open plan with the nearest date to an operator: its words, its date, its counts, its slack and its first task", () => {
  const said = lineOf(read(), { work: { read: "whole", cards: {}, byItem: {} } });
  assert.match(said, /api's plan, by [^:]+: A customer can schedule an export, and gets it by mail\. 0 of 2 done, 15 days of slack\. First: api#176, not started\. Its roadmap/);
  assert.match(String(homeNext({ ...viewOf(snapshot()), data: { ...viewOf(snapshot()).data, openPlans: read() } })), /<p class="wf-goal">[^]*href="\/projects\/api\/roadmap"/);
  assert.match(lineOf(read()), /First: api#176, whether it started is not known\./, "the lanes were not read whole");
  assert.match(lineOf(read({}, {})), /0 of 2 done, slack not known\./);
  assert.match(lineOf(read({ tasks: [task(1, { state: "asked", ref: undefined }), task(2)] })), /First: task 1, its issue is not made yet\./);
  const long = lineOf(read({ goal: `${"word ".repeat(60)}end` }));
  assert.ok(long.includes("…") && !long.includes("end 0 of"), "cut, and the roadmap has it whole");
  assert.ok(/: (word[^…]*…)/.exec(long)[1].length <= HOME_PLAN_WORDS_MAX);
});

test("no open plan with a date, no line; a failed read is said, and never as no plan", () => {
  for (const none of [undefined, { plans: [], unread: [] }, read({ by: null }), read({ state: "closed" })]) assert.doesNotMatch(lineOf(none), /plan/i);
  for (const role of ["operator", "viewer"]) {
    assert.ok(lineOf({ unreadable: "timeout" }, { role }).includes(HOME_WORDS.plansUnread), role);
    assert.match(lineOf({ plans: [], unread: ["web"] }, { role }), /web: the plans could not all be read, so whether one is open is not known\./);
    assert.match(lineOf({ ...(role === "operator" ? read() : countsAlone(read())), unread: ["a", "b", "c", "d"] }, { role }), /0 of 2 done.*The plans of 4 projects could not all be read, so one with a nearer date may be missing\./);
  }
  for (const [openPlans, unread] of [[{ unreadable: "timeout" }, true], [{ plans: [], unread: ["web"] }, true], [{ plans: [], unread: [] }, false], [undefined, false]]) {
    const mark = (data) => dataUnread(data, "overview", "operator");
    const data = { ...viewOf(snapshot()).data };
    assert.equal(Boolean(mark({ ...data, openPlans })) && !Boolean(mark(data)), unread && !Boolean(mark(data)), JSON.stringify(openPlans));
  }
});

test("a viewer reads how many tasks are done, and no word of the plan nor its date, also where a load held them; an agent reads the counts", () => {
  for (const openPlans of [read(), countsAlone(read())]) {
    const said = lineOf(openPlans, { role: "viewer" });
    assert.match(said, /api's plan: 0 of 2 done\. Its roadmap/);
    assert.doesNotMatch(said, /customer|by mail|slack|api#176|First/);
  }
  const agent = agentReadProjection({ snapshot: snapshot(), openPlans: read() }).openPlans;
  assert.deepEqual(agent, { plans: [{ project: "api", done: 0, tasks: 2 }], unread: [] });
  assert.deepEqual(agentReadProjection({ snapshot: snapshot(), openPlans: { unreadable: "secret detail" } }).openPlans, { unreadable: "unread" });
});

test("only an operator's load asks for the words: a viewer's, the fleet chat's and an agent's ask for the counts, of the projects with a roadmap", async () => {
  const asked = async (who, projects = { projects: [{ id: "api", roadmap: { mode: "keep" } }, { id: "off", roadmap: { mode: "off" } }, { id: "bare" }] }) => {
    const calls = [];
    const deps = { now: () => NOW, fleet: { snapshot: async () => snapshot({ projects }) }, roadmap: { nowOf: async () => ({ rows: [] }), decisions: async () => ({ rows: [] }), nearestPlans: async (ids, { words }) => { calls.push([ids, words]); return { plans: [], unread: [] }; } } };
    const data = await loadPageData("overview", {}, deps, who);
    return { calls, openPlans: data.openPlans };
  };
  assert.deepEqual((await asked({ role: "operator" })).calls, [[["api"], true]]);
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }, undefined]) assert.deepEqual((await asked(who)).calls, [[["api"], false]], JSON.stringify(who));
  const none = await asked({ role: "operator" }, { projects: [{ id: "bare" }] });
  assert.deepEqual([none.calls, none.openPlans], [[], undefined]);
  assert.deepEqual((await asked({ role: "operator" }, { unreadable: "invalid" })).openPlans, { unreadable: "projects" }, "a projects file that did not read is no \"no plan\"");
});

test("the greeting says what the first request blocks, and names the plan where that is one of its tasks", () => {
  const ask = { target: "acme/api#131", kind: "github", jobId: "gh-2f6a", project: "api", parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, chainCount: null, answering: false, question: { id: "q1", cue: "input" } };
  const said = (blocks, { role = "operator", openPlans = read(), parked = [ask] } = {}) => {
    const view = viewOf(snapshot({ parked }), { role });
    return textOf(overviewHeadline({ ...view, data: { ...view.data, openPlans, requestTexts: { texts: { q1: { text: "Which one?", request: { blocks: blocks.map((ref) => ({ ref, why: "x" })) } } } } } }));
  };
  assert.match(said(["#176"]), /The first request blocks api#176, a task of api's plan, by [A-Z0-9][^.]*\. /);
  assert.match(said(["acme/billing#270"]), /The first request blocks billing#270\. /);
  assert.match(said(["#176", "acme/billing#270"]), /The first request blocks api#176 and billing#270\. api#176 is a task of api's plan, by /);
  assert.match(said(["#176", "#177"]), /api#176 and api#177 are tasks of api's plan, by /);
  assert.match(said(["#176"], { openPlans: read({ by: null }) }), /a task of api's plan\. /, "a plan without a date");
  assert.match(said(["#1", "#2", "#3", "#4", "#5"]), /blocks api#1, api#2, api#3 and 2 more\. /);
  assert.match(said(["#176"], { openPlans: { unreadable: "timeout" } }), /The first request blocks api#176\. /, "no plan is claimed or denied");
  assert.doesNotMatch(said([]), /blocks/);
  assert.doesNotMatch(said(["#176"], { role: "viewer" }), /blocks|plan/);
  assert.doesNotMatch(said(["#176"], { parked: [] }), /blocks/);
  // An older To do is on another tab, whose words this page did not read: the first question still says what it holds up.
  const todo = { ...ask, target: "acme/api#90", jobId: "gh-todo", parkedAt: NOW - 9 * DAY, ageMs: 9 * DAY, question: { id: "q0", cue: "input", options: QUESTION_TODO_OPTIONS } };
  assert.match(said(["#176"], { parked: [todo, ask] }), /The first request blocks api#176, a task of api's plan/);
});

test("what an always-on automation's question holds up is read beside the task its question is on", () => {
  const id = "a".repeat(64);
  const row = { resident: "triage", jobId: null, project: "api", parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, question: { id, cue: "input", state: "open" } };
  const work = { read: "whole", byItem: {}, cards: { you: [{ item: API(131), project: "api", questions: [id] }] } };
  const view = viewOf(snapshot({ parked: [row], work }));
  const item = needsItemsOf(needsOf(view.data.snapshot, { now: NOW }), { ...view, data: { ...view.data, questionChoices: { words: { [id]: { text: "Which one?", request: { blocks: [{ ref: "#176", why: "x" }] } } } } } }, new Map()).find((it) => it.kind === "resident-question");
  assert.deepEqual([item.blocked, item.blockedOn], [["#176"], API(131)]);
});
