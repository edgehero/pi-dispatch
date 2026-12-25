import assert from "node:assert/strict";
import { test } from "node:test";
import { QUESTION_TODO_OPTIONS } from "@edgehero/pi-dispatch/question-contract";
import { needParts, needsAcross } from "../src/console/project-needs.mjs";
import { itemStatuses, statusWordOf } from "../src/console/roadmap-status.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { homeNext } from "../src/console/panels/home.mjs";
import { needsCountOf, needsItemsOf, needsOf, projectsByJob } from "../src/console/panels/overview.mjs";
import { drawProjectPage, everythingOver, PAGES_NOW } from "./helpers/project-page-goldens.mjs";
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
const queued = (at) => ({ id: "c1", state: "queued", at: at - 20_000 });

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
  assert.equal(word([row({ council: { id: "c1", state: "voting", at: PAGES_NOW - 50_000, startedAt: PAGES_NOW - 40_000, deadlineAt: PAGES_NOW + 60_000 } })]), "council");
  assert.equal(word([row({ council: { id: "c1", state: "voting", at: PAGES_NOW - 30 * 60_000, startedAt: PAGES_NOW - 29 * 60_000, deadlineAt: PAGES_NOW - 19 * 60_000 } })]), "parked", "past its deadline");
  assert.equal(word([row({ council: { id: "c1", state: "done", outcome: "split", at: PAGES_NOW - 50_000 } })]), "parked", "not settled");
  assert.equal(word([row({})], { councilsUnreachable: true }), "parked", "the councils not read");
  // Another request on the item is a person's now, so the item is.
  assert.equal(word([row({ council: queued(PAGES_NOW) }), row({ jobId: "gh-2" })]), "parked");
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
