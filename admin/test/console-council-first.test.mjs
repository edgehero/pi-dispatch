import assert from "node:assert/strict";
import { test } from "node:test";
import { QUESTION_TODO_OPTIONS } from "@edgehero/pi-dispatch/question-contract";
import { needParts, needsAcross } from "../src/console/project-needs.mjs";
import { itemStatuses, statusWordOf } from "../src/console/roadmap-status.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { homeNext } from "../src/console/panels/home.mjs";
import { needsCountOf, needsItemsOf, needsOf, projectsByJob } from "../src/console/panels/overview.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { projectsForChat } from "../src/chat-reads.mjs";
import { hex } from "./helpers/council-goldens.mjs";
import { drawProjectPage, everythingOver, PAGES_NOW, projectDeps } from "./helpers/project-page-goldens.mjs";
import { LISTS_NOW, drawLists, listsData } from "./helpers/list-goldens.mjs";
import { drawNeeds, needsSnapshot, raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { ROADMAP_DRAW } from "./helpers/roadmap-goldens.mjs";
import { TIMELINE_DRAW } from "./helpers/timeline-goldens.mjs";
import { projectViewCard } from "../src/console/project-view-draw.mjs";
import { VIEW_SPECS, viewDeps, viewOf } from "./helpers/project-view-goldens.mjs";

// Issue #1363, the owner's two decisions of 25 December: Across projects on the Projects list counts everything that needs a person, the
// one number Needs you and the sidebar say; and an item whose request its council looks at first has a state of its own, "with its
// council", wherever a page draws an item's state.

const textOf = (markup) => String(markup).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
const panel = (page, id) => { const at = page.indexOf(`id="${id}"`); assert.ok(at >= 0, `the page has ${id}`); return page.slice(at, page.indexOf("</section>", at)); };
const across = async (opts) => textOf(panel((await drawProjectPage("projects", opts)).html, "p-wps-across"));
const sum = (list) => list.reduce((n, k) => n + k, 0);
/** A council's record as a parked row carries it, whole enough that the agent's copy keeps it. */
const councilOf = (over = {}) => ({ id: hex("c1"), state: "queued", outcomes: [], at: PAGES_NOW - 20_000, startedAt: null, endedAt: null, deadlineAt: null, ...over });
const queued = (at) => councilOf({ at: at - 20_000 });

// ---- what needs a person, over every project --------------------------------------------------------------------------------------------

test("Across projects says the number Needs you and the sidebar say for the same data, for an operator, a viewer and an agent's token", async () => {
  for (const [name, over] of [["the story", await everythingOver()], ["raised", { ...(await raisedSnapshot()), projects: undefined, triggers: undefined }], ["the failed jobs not read", await everythingOver({ failed: { rows: [], more: 0, unreachable: "timeout" } })]]) {
    const given = Object.fromEntries(Object.entries(over).filter(([, v]) => v !== undefined));
    for (const role of ["operator", "viewer", "agent"]) {
      const { html, data } = await drawProjectPage("projects", { role, over: given, ...(role === "agent" ? { live: true } : {}) });
      const [, floor, n] = /(At least )?(\d+) requests wait for (?:you|a person)/.exec(textOf(panel(html, "p-wps-across")));
      const [, plus, badge] = /<span class="wf-badge">[^]*?<span class="sr">(at least )?(\d+) needs? you</.exec(html);
      assert.deepEqual([badge, plus !== undefined], [n, floor !== undefined], `${name}, ${role}: the sidebar's`);
      const page = await drawNeeds({ role, snapshot: data.snapshot, ...(role === "agent" ? { live: true } : {}) });
      const said = /(at least )?(\d+) requests/.exec(textOf(panel(page, "p-wrq-needs")));
      assert.deepEqual([said[2], said[1] !== undefined], [n, floor !== undefined], `${name}, ${role}: Needs you's`);
    }
  }
});

test("what the number is made of adds up to it, and names every kind Needs you has", async () => {
  for (const snapshot of [await everythingOver(), await raisedSnapshot(), await needsSnapshot()]) {
    const need = needsOf(snapshot, { now: PAGES_NOW });
    const items = needsItemsOf(need, { data: { snapshot }, now: PAGES_NOW }, projectsByJob(snapshot));
    const parts = needParts(items);
    assert.equal(sum(parts.map((words) => Number(/^\d+/.exec(words)[0]))), needsCountOf(need).count, parts.join(", "));
  }
  assert.match(await across({ over: await everythingOver() }), /10 requests wait for you.* 3 questions, 1 approval, 1 roadmap to decide, 1 failed job and 4 more to fix\./);
  // A To do is no question and no approval, and what no row was drawn for is in the part it is of.
  const rows = [{ kind: "question", request: { question: { options: QUESTION_TODO_OPTIONS } } }, { kind: "question", request: { question: {} } }, { kind: "failed" }];
  assert.deepEqual(needParts(rows), ["1 question", "1 To do", "1 failed job"]);
  assert.deepEqual(needParts(rows, { questions: 2, failed: 3 }), ["3 questions", "1 To do", "4 failed jobs"]);
});

test("the cards and what belongs to no project add up to the number, and what they cannot say is said in words", async () => {
  const over = await everythingOver();
  const { html } = await drawProjectPage("projects", { over });
  const said = textOf(panel(html, "p-wps-across"));
  const cards = panel(html, "p-wps-grid").split('<article class="pc">').slice(1).map(textOf);
  // A card's own: the tasks that need a person, and what is on none of its tasks.
  const own = cards.map((c) => sum([...c.matchAll(/(\d+) needs? you/g)].map((m) => Number(m[1]))) + sum((/Not on its board: ([^]*?) for you/.exec(c)?.[1] ?? "").split(/, | and /).map((p) => Number(/^\d+/.exec(p.trim())?.[0] ?? 0))));
  const [, lone] = /(\d+) requests belong to no project/.exec(said);
  assert.equal(sum(own) + Number(lone), 10, own.join(" "));
  assert.match(said, /api 2, web 1, docs 1, billing 1, and 5 of no project\./);
  assert.match(said, /5 requests belong to no project an always-on automation, a subscription and a machine are no project's/);
  assert.doesNotMatch(said, /A card counts its tasks/);
  // Two requests on one task are one task on the card, so the page says why the cards say one less.
  const ask = (jobId, more = {}) => ({ project: "api", jobId, kind: "github", target: "acme/api#131", askedAt: PAGES_NOW - 60_000, reason: "awaiting-input", question: { id: jobId, text: "Which one?" }, ...more });
  assert.match(await across({ tasks: { running: [], waiting: [], parked: [ask("gh-1"), ask("gh-2")] } }), /3 requests wait for you.*api 2, and billing 1\. A card counts its tasks, so a task with two of them is one there\./);
});

test("Nothing needs you is said only where every part was read, and a part that was not is at least or not known", async () => {
  const none = { tasks: { list: [], running: [], waiting: [], parked: [] } };
  assert.match(await across(none), /Nothing needs you Needs you/);
  assert.match(await across({ ...none, role: "viewer" }), /Nothing needs a person/);
  for (const [over, part] of [[{ failed: { rows: [], more: 0, unreachable: "timeout" } }, "the failed jobs"], [{ roadmapsWaiting: { rows: [], unreadable: "timeout" } }, "the roadmaps"], [{ residents: { state: "file-unreadable" } }, "the residents"]]) {
    const said = await across({ ...none, over });
    assert.match(said, /What needs you is not all known/, part);
    assert.ok(said.includes(part), `${part}: ${said}`);
    assert.doesNotMatch(said, /Nothing needs you|\b0 requests/);
  }
  const some = await across({ over: await everythingOver({ failed: { rows: [], more: 0, unreachable: "timeout" } }) });
  assert.match(some, /At least 9 requests wait for you.*Not read: the failed jobs, so more may wait for you\./);
  // The live pill is Not live for each, as on Needs you; and councils nobody could read are said.
  for (const over of [{ failed: { rows: [], more: 0, unreachable: "timeout" } }, { roadmapsWaiting: { rows: [], unreadable: "timeout" } }, { councilsUnreachable: true }]) {
    for (const page of ["projects", "parked"]) assert.equal(dataUnread({ page, snapshot: { ...(await everythingOver()), ...over } }, page), true, `${page}: ${Object.keys(over)}`);
  }
  assert.equal(dataUnread((await drawProjectPage("projects", none)).data, "projects"), false);
  assert.match(await across({ over: await everythingOver({ councilsUnreachable: true }) }), /Whether a council looked at these could not be read\./);
  const unread = await across({ ...none, over: { parked: [], parkedUnreachable: "timeout" } });
  assert.match(unread, /How many requests wait is not known/);
  assert.doesNotMatch(unread, /Nothing needs|\d+ requests? wait/);
});

test("the items are grouped once for the whole page, each by the project Needs you gives it", async () => {
  const snapshot = { ...(await everythingOver()), projects: { projects: [{ id: "api", members: [] }] } };
  const view = { data: { snapshot }, now: PAGES_NOW };
  const got = needsAcross(view);
  assert.equal(needsAcross(view), got);
  assert.deepEqual([...got.by.keys()], ["api"]);
  assert.equal(sum([...got.by.values()].map((items) => items.length)) + got.lone.length + got.unlisted, got.number.count);
});

// ---- an item with its council ------------------------------------------------------------------------------------------------------------

test("an item's request is its council's only while that council has it: finished, unread or being answered it is a person's", () => {
  const ref = "github:acme/api#131";
  const row = (over) => ({ kind: "github", target: "acme/api#131", jobId: "gh-1", answered: false, question: { state: "open" }, parkedAt: PAGES_NOW - 60_000, ...over });
  const word = (rows, snapshot = {}) => statusWordOf(itemStatuses({ parked: rows, ...snapshot }, ["github:acme/api"], null, null, PAGES_NOW).get(ref));
  assert.equal(word([row({ council: queued(PAGES_NOW) })]), "council");
  assert.equal(word([row({ council: councilOf({ state: "voting", at: PAGES_NOW - 50_000, startedAt: PAGES_NOW - 40_000, deadlineAt: PAGES_NOW + 60_000 }) })]), "council");
  assert.equal(word([row({ council: councilOf({ state: "voting", at: PAGES_NOW - 30 * 60_000, startedAt: PAGES_NOW - 29 * 60_000, deadlineAt: PAGES_NOW - 19 * 60_000 }) })]), "parked", "past its deadline");
  for (const outcome of ["split", "failed", "advised", "thin"]) assert.equal(word([row({ council: councilOf({ state: "finished", outcomes: [outcome], at: PAGES_NOW - 50_000, startedAt: PAGES_NOW - 40_000, endedAt: PAGES_NOW - 10_000 }) })]), "parked", `it ended ${outcome}`);
  // A request a person answered, whose run has not gone on yet, asks nobody: that run is what is said, with or without a council.
  for (const council of [undefined, queued(PAGES_NOW)]) {
    const status = itemStatuses({ parked: [row({ council, answering: "gh-9" })], active: [{ kind: "github", target: "acme/api#131", jobId: "gh-9" }] }, ["github:acme/api"], null, null, PAGES_NOW).get(ref);
    assert.deepEqual([status.parked, status.council, status.running], [[], [], [{ jobId: "gh-9" }]]);
    assert.equal(word([row({ council, answering: "gh-9" })]), "running");
  }
  assert.equal(word([row({})], { councilsUnreachable: true }), "parked", "the councils not read");
  // Another request on the item is a person's now, so the item is.
  assert.equal(word([row({ council: queued(PAGES_NOW) }), row({ jobId: "gh-2" })]), "parked");
});

test("a job whose sandbox waits for an answer is not running: its item waits for that answer, and nothing says it is worked on", () => {
  const ref = "github:acme/api#131";
  const row = (over) => ({ kind: "github", target: "acme/api#131", jobId: "gh-1", answered: false, question: { state: "open", mode: "fresh" }, parkedAt: PAGES_NOW - 60_000, ...over });
  const active = (jobId) => [{ kind: "github", target: "acme/api#131", jobId }];
  const of = (snapshot) => { const { running, parked, council, held } = itemStatuses(snapshot, ["github:acme/api"], null, null, PAGES_NOW).get(ref); return [running.map((r) => r.jobId), parked.map((p) => p.jobId), council.map((c) => c.jobId), held.length]; };
  // The run itself, and one that a recovery goes on with (`.r1`), both still active in their queue.
  for (const id of ["gh-1", "gh-1.r1"]) assert.deepEqual(of({ parked: [row()], active: active(id) }), [[], ["gh-1"], [], 0], id);
  assert.deepEqual(of({ parked: [row({ council: queued(PAGES_NOW) })], active: active("gh-1") }), [[], [], ["gh-1"], 0], "with its council it is not worked on either");
  // Answered, or its answer being worked on: it runs. Another run on the same item runs beside a question.
  assert.deepEqual(of({ parked: [row({ answered: true })], active: active("gh-1") }), [["gh-1"], [], [], 0]);
  assert.deepEqual(of({ parked: [row({ answering: "gh-1" })], active: active("gh-1") }), [["gh-1"], [], [], 0]);
  assert.deepEqual(of({ parked: [row()], active: active("gh-2") }), [["gh-2"], ["gh-1"], [], 0]);
  // Its machine says it waits and the question's row is not there: it waits all the same.
  const machine = [{ name: "mini1", jobs: [{ id: "gh-1", w: true }] }];
  assert.deepEqual(of({ parked: [], active: active("gh-1"), hostBudgets: machine }), [[], ["gh-1"], [], 0]);
  assert.deepEqual(of({ parked: [row({ answered: true })], active: active("gh-1"), hostBudgets: machine }), [["gh-1"], [], [], 0], "a machine's beat is older than the answer");
});

test("a job for a machine that is gone is in line and no request, on Needs you, in Across projects and on its project's card alike (#1361)", async () => {
  const base = await everythingOver();
  const left = { ...base.waiting.rows[0], jobId: "gh-left", queue: "pi-jobs@mini4", goneHost: "mini4", project: "api", bucket: "check", why: "subscription-used", known: true, connection: "team", dueAt: null, untilAt: null };
  const over = { ...base, waiting: { ...base.waiting, rows: [...base.waiting.rows, left] } };
  const need = (s) => needsCountOf(needsOf(s, { now: PAGES_NOW })).count;
  assert.equal(need(over), need(base), "Needs you's rule");
  const got = needsAcross({ data: { snapshot: over }, now: PAGES_NOW });
  assert.equal(got.number.count, need(base));
  for (const role of ["operator", "viewer"]) {
    const [before, after] = [await across({ role, over: base }), await across({ role, over })];
    const n = (words) => Number(/(\d+) jobs? in line over every project/.exec(words)[1]);
    assert.equal(n(after), n(before) + 1, role);
    assert.match(after, /1 of them is for a machine that is gone\. Fleet says what to do\./, role);
    assert.doesNotMatch(before, /machine that is gone/);
  }
});

test("the timeline draws an item with its council in a grey bar of its own, counts it nowhere as a person's, and says what it holds up", async () => {
  for (const [role, asks] of [["operator", "with its council: gh-2f6a asks"], ["viewer", "with its council"]]) {
    const page = await TIMELINE_DRAW[`projects-timeline-council.${role}`]();
    const chart = panel(page, "p-wtl-chart");
    assert.match(chart, /<rect class="gt-b gt-b--council[ "]/, role);
    assert.ok(chart.includes(`>${asks}<`), role);
    assert.match(textOf(chart), /with its council first/, "the legend");
    assert.match(textOf(chart), /An item with its council is no person's yet, so its bar is grey\./);
    const parked = panel(page, "p-wtl-parked");
    assert.match(parked, new RegExp(`<span class="wf-card__sub">${role === "operator" ? 3 : 2}</span>`), "it is in no count");
    const row = parked.slice(parked.indexOf("api#131"));
    assert.match(textOf(row), /^api#131: with its council holds up api#140, billing#270, and the path to [^.]+\. No person has to decide it yet\. Its council$/);
    assert.match(row, /href="\/parked#p-wrq-council"/);
    assert.doesNotMatch(row, /Decide</);
    assert.match(textOf(panel(page, "p-wtl-blocked")), /api#140 by api#131, with its council/);
    assert.match(textOf(panel(page, "p-wtl-path")), /api#131 \(with its council\)/);
    assert.doesNotMatch(textOf(panel(page, "p-wtl-path")), /api#131 \(needs/);
  }
});

test("a council nobody could read hides no request: on the timeline it is a person's, first of all that hold something up", async () => {
  const page = await TIMELINE_DRAW["projects-timeline-council-unread.operator"]();
  const parked = panel(page, "p-wtl-parked");
  assert.match(parked, /<span class="wf-card__sub">4<\/span>/);
  assert.match(textOf(parked), /4 api#131: waits for your answer holds up api#140, billing#270, and the path to Billing launch Decide/);
  assert.match(textOf(panel(page, "p-wtl-blocked")), /api#140 by api#131, waiting 9 days/);
  assert.match(textOf(panel(page, "p-wtl-path")), /api#131 \(needs you\)/);
  assert.doesNotMatch(page.slice(page.indexOf("<main")), /gt-b--council|with its council: /);
  assert.match(textOf(parked), /Whether a council looked at these could not be read\./);
});

test("a project's Roadmap tab says With the council on the item, and in what waits only that nobody has to decide it", async () => {
  for (const role of ["operator", "viewer"]) {
    const page = await ROADMAP_DRAW[`roadmap-with-council.${role}`]();
    const waiting = textOf(panel(page, "p-wrm-waiting"));
    assert.match(waiting, /web#15 is with its council No person has to decide it yet\. Its council/, role);
    const at = page.indexOf('title="github:acme/web#15">acme/web#15</a>');
    const item = page.slice(at, page.indexOf("</li>", at));
    assert.match(item, /<span class="badge tone-idle"><svg[^]*?<\/svg>With the council<\/span>/, role);
    assert.doesNotMatch(textOf(item), /waits for (you|a person|your)|Needs (you|a person)/);
  }
  assert.match(await ROADMAP_DRAW["roadmap-gantt-council.operator"](), /<rect class="gt-b gt-b--council[ "]/);
});

test("a central list, a project's view and Home call it the same, and none says that it waits for you", async () => {
  const data = listsData();
  const parked = data.snapshot.parked.map((p) => ({ ...p, council: queued(LISTS_NOW) }));
  const list = panel(await drawLists({ data: { ...data, snapshot: { ...data.snapshot, parked } } }), "p-wl-board");
  const item = (html) => { const at = html.indexOf('title="github:acme/web#12"'); return html.slice(at, html.indexOf("</li>", at)); };
  assert.match(textOf(item(list)), /with its council/);
  assert.doesNotMatch(item(list), /mk--ask/);
  assert.doesNotMatch(textOf(item(panel(await drawLists({ data }), "p-wl-board"))), /with its council/);

  const table = async (council) => {
    const asks = [{ kind: "github", target: "acme/web#520", jobId: "gh-v", project: "web", answered: false, reason: "awaiting-input", question: { state: "open" }, parkedAt: PAGES_NOW - 60_000, ...(council ? { council: queued(PAGES_NOW) } : {}) }];
    const [plan] = VIEW_SPECS.roadmap.filter((v) => v.id === "plan-table");
    const deps = await viewDeps({ snapshot: { running: [], waiting: [], parked: asks } });
    return textOf(projectViewCard(plan, await viewOf("operator", [plan.spec], { deps })));
  };
  assert.match(await table(true), /With its council/);
  assert.doesNotMatch(await table(true), /Waits for a person/);
  assert.match(await table(false), /Waits for a person/);

  const { data: home } = await drawProjectPage("projects");
  assert.equal(home.snapshot.work.byItem["github:acme/api#131"], "you");
  const next = async (council) => {
    const s = home.snapshot;
    const of = s.parked.map((p) => (p.target === "acme/api#131" ? { ...p, ...(council ? { council: queued(PAGES_NOW) } : {}) } : p));
    return textOf(homeNext({ data: { roadmapNow: { rows: [{ project: "api", now: ["github:acme/api#131"], next: [] }] }, snapshot: { ...s, parked: of } }, now: PAGES_NOW, role: "operator", query: {} }));
  };
  assert.match(await next(true), /api#131[^]{0,80}with its council/);
  assert.match(await next(false), /api#131[^]{0,80}waits for you/);
});

// ---- one task, two numbers ---------------------------------------------------------------------------------------------------------------

/** api#131 with a council on its own request, and a request of a run on its pull request, api#412, which a person must decide. */
async function twoNumbers({ council = "gh-2f6a", answering } = {}) {
  const base = (await drawProjectPage("projects")).data.snapshot;
  const mine = base.parked.find((p) => p.jobId === "gh-2f6a");
  assert.equal(mine.target, "acme/api#131");
  const parked = [...base.parked.filter((p) => p !== mine), mine, { ...mine, jobId: "gh-pr1", target: "acme/api#412", question: { ...mine.question, id: hex("q-pr") }, ...(answering ? { answering } : {}) }].map((p) => (p.jobId === council ? { ...p, council: queued(PAGES_NOW) } : p));
  const cards = { ...base.work.cards, you: base.work.cards.you.map((c) => (c.item === "github:acme/api#131" ? { ...c, asks: ["gh-2f6a", ...(answering ? [] : ["gh-pr1"])], waits: answering ? [answering] : [] } : c)) };
  return { ...base, parked, work: { ...base.work, cards } };
}
/** `name` drawn over `snapshot`, for `role`; each from the load its own token is served. */
async function pageOver(name, snapshot, { role = "operator", query = "" } = {}) {
  const { query: q } = parsePageQuery(name, new URLSearchParams(query));
  const deps = await projectDeps({});
  deps.roadmap.decisions ??= async () => ({ rows: [] });
  deps.roadmap.nowOf ??= async (ids) => ({ rows: ids.map((project) => ({ project, now: project === "api" ? ["github:acme/api#131"] : [], next: [] })) });
  deps.fleet = { ...deps.fleet, snapshot: async () => snapshot };
  const data = await loadPageData(name, q, deps, { role, readOnly: false });
  const page = await renderPage(name, { query: q, session: { name: role, role }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 });
  assert.equal(page.status, 200);
  return String(page.html);
}

test("a request on a task's pull request is the task's: a person's request there is never hidden by the council the issue's own request is with", async () => {
  const s = await twoNumbers();
  const of = (snapshot, holds = null) => itemStatuses(snapshot, ["github:acme/api"], null, null, PAGES_NOW, holds);
  assert.deepEqual([...of(s).get("github:acme/api#131").parked].map((p) => p.jobId), ["gh-pr1"]);
  assert.equal(statusWordOf(of(s).get("github:acme/api#131")), "parked");
  assert.equal(of(s).has("github:acme/api#412"), false, "one task is marked once");
  // The other way round: the council has the pull request's, and the issue's own is a person's.
  assert.equal(statusWordOf(of(await twoNumbers({ council: "gh-pr1" })).get("github:acme/api#131")), "parked");
  // Cards the page did not read, and a roadmap that holds the pull request and not the issue: its own number.
  assert.equal(statusWordOf(of({ ...s, work: undefined }).get("github:acme/api#412")), "parked");
  assert.equal(statusWordOf(of(s, (ref) => ref === "github:acme/api#412").get("github:acme/api#412")), "parked");
  // The member's own spelling is the roadmap's.
  assert.equal(statusWordOf(itemStatuses(s, ["github:Acme/API"], null, null, PAGES_NOW).get("github:Acme/API#131")), "parked");
  // Answered: the run that took the answer is the task's, so the council's request alone is left.
  assert.deepEqual(of(await twoNumbers({ answering: "gh-next" })).get("github:acme/api#131").running.map((r) => r.jobId), ["gh-next"]);

  for (const role of ["operator", "viewer", "agent"]) {
    const you = role === "operator" ? "you" : "a person";
    const tab = await pageOver("project-roadmap", s, { role, query: "id=api" });
    const at = tab.indexOf('title="github:acme/api#131"');
    const item = textOf(tab.slice(at, tab.indexOf("</li>", at)));
    assert.match(item, /Needs you|Needs a person/, `${role}: the tab's badge`);
    assert.doesNotMatch(item, /[Ww]ith (?:the|its) council/, role);
    const line = textOf(panel(await pageOver("projects-timeline", s, { role }), "p-wtl-parked"));
    assert.match(line, role === "operator" ? /api#131: waits for your answer/ : /api#131: waits for a person/, `${role}: the timeline`);
    assert.doesNotMatch(line, /with its council|No person has to decide it yet/, role);
    const home = textOf(await pageOver("project-home", s, { role, query: "id=api" }));
    if (role !== "agent") assert.match(home, new RegExp(`On its path: api#131 \\(waits for ${you}\\)`), `${role}: the goal's line`);
    const next = textOf(homeNext({ data: { roadmapNow: { rows: [{ project: "api", now: ["github:acme/api#131"], next: [] }] }, snapshot: role === "agent" ? agentReadProjection({ snapshot: s }).snapshot : s }, now: PAGES_NOW, role, query: {} }));
    assert.match(next, /api#131[^]{0,60}waits for (?:you|a person)/, `${role}: Home`);
    assert.doesNotMatch(next, /with its council/, role);
  }
});

test("a task another run works on is Working on the tab and on Home, whatever its council has", async () => {
  const s = await twoNumbers({ council: "gh-2f6a" });
  const [card] = s.work.cards.you.filter((c) => c.item === "github:acme/api#131");
  const only = { ...s, parked: s.parked.filter((p) => p.jobId !== "gh-pr1"), work: { ...s.work, byItem: { ...s.work.byItem, "github:acme/api#131": "work" }, cards: { ...s.work.cards, you: s.work.cards.you.filter((c) => c !== card), work: [...s.work.cards.work, { ...card, lane: "work", asks: ["gh-2f6a"] }] } } };
  const tab = await pageOver("project-roadmap", only, { query: "id=api" });
  const at = tab.indexOf('title="github:acme/api#131"');
  const badge = tab.slice(at, tab.indexOf("</li>", at));
  assert.match(textOf(badge), /Working/);
  assert.doesNotMatch(textOf(badge), /With the council/);
  const next = textOf(homeNext({ data: { roadmapNow: { rows: [{ project: "api", now: ["github:acme/api#131"], next: [] }] }, snapshot: only }, now: PAGES_NOW, role: "operator", query: {} }));
  assert.doesNotMatch(next, /with its council/);
});

// ---- what an agent's token reads of it ---------------------------------------------------------------------------------------------------

test("an agent's token reads what is blocked and held up as a viewer does, and what its copy lacks as not known, never as none", async () => {
  const snapshot = { ...(await drawProjectPage("projects")).data.snapshot };
  const read = async (role, name, panelId, query = "") => textOf(panel(await pageOver(name, snapshot, { role, query }), panelId));
  const chips = (said) => said.match(/none blocked|\d+ blocked|blocked not known/g);
  const cards = await read("viewer", "projects", "p-wps-grid");
  assert.ok(chips(cards).some((words) => /^\d/.test(words)), cards);
  const agent = await read("agent", "projects", "p-wps-grid");
  assert.deepEqual(chips(agent), chips(cards));
  assert.equal(agent.match(/ Now /g)?.length, cards.match(/ Now /g)?.length, "and what each works on next");
  const held = /hold up \d+ items?|holds up \d+ items?/;
  assert.equal(held.exec(await read("agent", "projects", "p-wps-across"))[0], held.exec(await read("viewer", "projects", "p-wps-across"))[0]);
  assert.equal(await read("agent", "projects-timeline", "p-wtl-blocked"), await read("viewer", "projects-timeline", "p-wtl-blocked"));
  // A goal's name is a person's words, so which projects share it, its path and its slack are not worked out: said, not left out.
  assert.match(agent, /Its goal, 25 Oct · slack not known/);
  const overview = await read("agent", "project-home", "p-wp-goal", "id=api");
  assert.match(overview, /Slack not known\. Which projects share this goal is not known here, so its slack and its path are not worked out\./);
  assert.match(await read("agent", "projects-timeline", "p-wtl-parked"), /web#415: waits for a person holds up nothing; whether its goal waits on it is not known/);
  assert.doesNotMatch(await read("viewer", "projects-timeline", "p-wtl-parked"), /not known/);
  assert.match(await read("agent", "project-home", "p-wp-settings", "id=api"), /Its runs load not known/);
});

test("an agent's own page says the operator's number, where a job in line stands is not known there, and an older machine may hold an approval", async () => {
  const over = await everythingOver();
  const count = async (role) => /(\d+) requests wait for/.exec(await across({ role, over }))[1];
  assert.equal(await count("agent"), await count("operator"));
  const grid = async (role) => textOf(panel((await drawProjectPage("projects", { role, over })).html, "p-wps-grid"));
  assert.match(await grid("agent"), /Not on its board: 1 roadmap to decide for a person\. Whether 1 job in line is on its board is not known here\./);
  assert.match(await grid("viewer"), /Not on its board: 1 roadmap to decide for a person\. /);
  assert.doesNotMatch(await grid("viewer"), /not known here/);

  const tasks = { list: [], running: [], waiting: [], parked: [] };
  const old = { tasks, over: { olderWorkers: ["mini2"] } };
  // How many, and no name: in the copy its page is drawn from, in a bare copy, and in a copy of that.
  const { data } = await drawProjectPage("projects", { ...old, role: "agent" });
  assert.deepEqual(data.snapshot.olderWorkers, [null]);
  const bare = agentReadProjection({ olderWorkers: ["mini2"] });
  assert.deepEqual([bare, agentReadProjection(bare)], [{ olderWorkers: [null] }, { olderWorkers: [null] }]);
  for (const live of [false, true]) {
    const said = await across({ ...old, role: "agent", live });
    assert.match(said, /What needs a person is not all known An approval that an older machine asked for may be missing here\./);
    assert.doesNotMatch(said, /Nothing needs|mini2/);
  }
  assert.match(await across({ tasks, role: "agent", over: { olderWorkers: [] } }), /Nothing needs a person/);
});

test("what waits past the rows that were read is in the number, and said to be of no known project", async () => {
  const said = await across({ over: await everythingOver({ parkedQuestionsMore: 40 }) });
  assert.match(said, /50 requests wait for you/);
  assert.match(said, /40 past the ones read, whose project is not known/);
});

test("dispatch_projects counts no run whose request was answered", async () => {
  const parkedOf = async (snapshot) => {
    const deps = await projectDeps({});
    deps.fleet = { ...deps.fleet, snapshot: async () => snapshot };
    const answer = await projectsForChat({}, { pages: { loadPageData }, pageDeps: deps, fleet: deps.fleet }, { role: "viewer" });
    return answer.projects.find((p) => p.id === "api").parkedRuns;
  };
  assert.ok((await parkedOf(await twoNumbers())).includes("gh-pr1"));
  assert.ok(!(await parkedOf(await twoNumbers({ answering: "gh-next" }))).includes("gh-pr1"));
});
