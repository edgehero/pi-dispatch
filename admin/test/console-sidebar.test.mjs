import assert from "node:assert/strict";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { errorPage } from "../src/console/error-pages.mjs";
import { PAGES, countNeeds, loadPageData, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { systemProblems } from "../src/console/panels/system.mjs";
import { healthOf, sideOf } from "../src/console/panels/overview.mjs";
import { NAV_HEALTH_ID, NAV_HEALTH_UNREAD, NAV_PROJECTS_ID, NAV_PROJECTS_UNREAD, navHealthHtml, navPanels, navProjectsHtml, navSideOf } from "../src/console/shell.mjs";
import { boardOf, openTasksOf } from "../src/console/task-board.mjs";
import { NEEDS_COUNT_KEEP_MS, NEEDS_COUNT_SHOWN_MS, createFleetReader } from "../src/read-model.mjs";
import { raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { TASKS_NOW, tasksFleet, tasksSnapshot } from "./helpers/task-goldens.mjs";

// The sidebar's projects and its health dot (issue #1449): each project of the projects file with its open tasks, the machines'
// problems beside System, both from the one read the Tasks badge stands on, on every page.

const HOSTILE = `<img src=x onerror=alert(1)>"'`;
const textOf = (markup) => String(markup).replace(/<span aria-hidden="true">[^<]*<\/span>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const shownOf = (markup) => [...String(markup).matchAll(/<span aria-hidden="true">([^<]*)<\/span>/g)].map((m) => m[1]);
const pageOf = async (name, data, { role = "operator", query = "" } = {}) => String((await renderPage(name, { query: parsePageQuery(name, query).query, session: { name: "ops", role }, data: { now: TASKS_NOW, env: {}, ...data }, readOnly: false, theme: null, flash: null, maxStreams: 4 })).html);
const panel = (page, id, tag) => new RegExp(`<${tag} id="${id}" data-panel>([^]*?)</${tag}>(?:</div>|<a href="/automation"|<div class="wf-nav wf-nav--sys")`).exec(page)?.[1] ?? null;
/** A fleet whose machines have problems, with the lanes of the Tasks card. */
const unwell = async (over = {}) => ({ ...(await raisedSnapshot()), ...over });

test("each project of the projects file is listed in its order, by its colour, with the open tasks its own page says", async () => {
  const s = await tasksSnapshot();
  const side = sideOf(s, TASKS_NOW);
  const flight = (project) => { const board = boardOf(s, { project, all: "done", now: TASKS_NOW }); return board.total - board.lanes.done.total; };
  assert.deepEqual(side.projects.map((p) => p.id), s.projects.projects.map((p) => p.id), "every one, in the file's order");
  assert.deepEqual(side.projects.map((p) => p.slot), [1, 2, 3, 4, null], "the first four have a colour of their own");
  for (const p of side.projects) assert.deepEqual([p.open, p.atLeast], [flight(p.id), false], `${p.id}: the tasks on its own board before Done`);
  assert.ok(side.projects.some((p) => p.open > 1) && s.work.cards.done.length > 0, "and a done task is not an open one");
  // One with no task at all is listed, with a 0 that was read; a task of a project the file does not name adds no row.
  const more = sideOf({ ...s, projects: { projects: [{ id: "quiet" }, { id: "web" }] } }, TASKS_NOW).projects;
  assert.deepEqual(more.map((p) => [p.id, p.open]), [["quiet", 0], ["web", side.projects.find((p) => p.id === "web").open]]);
  assert.equal(openTasksOf({ work: { read: "unreadable", cards: null } }), null);
  assert.equal(openTasksOf(null), null);
});

test("the list says what it does not know: a floor over lanes read in part, a question mark over lanes not read, a line for the projects file", async () => {
  const s = await tasksSnapshot();
  const drawn = (over) => navProjectsHtml(sideOf({ ...s, ...over }, TASKS_NOW));
  const whole = drawn({});
  assert.match(String(whole), /^<div class="wf-projs"><a href="\/projects\/api" title="api"><span class="wf-pdot wf-pdot--1" aria-hidden="true"><\/span><span>api<\/span><small><span aria-hidden="true">\d+<\/span><span class="sr">\d+ open tasks<\/span><\/small><\/a>/);
  assert.match(String(whole), /<a href="\/projects\/ops" title="ops"><span class="wf-pdot" aria-hidden="true">/, "the fifth keeps the plain dot");
  const partial = drawn({ work: { ...s.work, read: "partial" } });
  assert.ok(shownOf(partial).every((n) => /^\d+\+$/.test(n)) && /api at least \d+ open tasks/.test(textOf(partial)), textOf(partial));
  const unread = drawn({ work: { read: "unreadable", lanes: null, items: [] } });
  assert.deepEqual(shownOf(unread), ["?", "?", "?", "?", "?"]);
  assert.match(textOf(unread), /^api open tasks not known web/);
  for (const projects of [{ invalid: "x" }, { unreadable: "EACCES" }]) assert.equal(String(drawn({ projects })), `<div class="wf-projs"><a href="/projects">${NAV_PROJECTS_UNREAD}</a></div>`);
  for (const projects of [undefined, { missing: true }, { projects: [] }]) assert.equal(String(drawn({ projects })), "", "a deployment without projects lists none");
  assert.match(String(navProjectsHtml({ projects: [{ id: "web", slot: 1, open: 0, atLeast: false }, { id: "api", slot: 2, open: 1, atLeast: false }, { id: "ops", slot: 3, open: 1204, atLeast: false }], problems: null })), /no open tasks[^]*1 open task<[^]*1,204 open tasks</);
  // An id no projects file may hold is not drawn at all.
  assert.deepEqual(sideOf({ ...s, projects: { projects: [{ id: HOSTILE }, { id: "../x" }, { id: 4 }, null, { id: "web" }] } }, TASKS_NOW).projects.map((p) => p.id), ["web"]);
});

test("the health dot is the number System lists, opens it, and shows only while there is a problem or one may be missing", async () => {
  const s = await unwell();
  const view = (role) => ({ page: "overview", role, readOnly: false, query: {}, env: {}, now: TASKS_NOW, pages: PAGES, data: { now: TASKS_NOW, snapshot: s } });
  const n = sideOf(s, TASKS_NOW).problems.count;
  assert.ok(n >= 3, `the fleet has problems (${n})`);
  for (const role of ["operator", "viewer"]) {
    assert.equal(healthOf(s, view(role)).problems.length, n, `${role}: the rule reads no role`);
    assert.match(textOf(systemProblems(view(role))), new RegExp(`^\\s*Needs a look\\s+${n}\\b`), `${role}: System says the same number`);
  }
  assert.equal(String(navHealthHtml(sideOf(s, TASKS_NOW), "viewer")), `<a class="wf-health tone-attention" href="/system"><span class="dot"></span>${n} problems</a>`);
  const said = (problems, role = "operator") => textOf(navHealthHtml({ projects: [], problems }, role));
  assert.deepEqual([[0, false], [1, false], [2, true], [0, true]].map(([count, atLeast]) => said({ count, atLeast })), ["", "1 problem", "at least 2 problems", NAV_HEALTH_UNREAD]);
  assert.match(String(navHealthHtml({ projects: [], problems: { count: 1, atLeast: true } }, "viewer")), /<span aria-hidden="true">1\+ problems<\/span><span class="sr">at least 1 problem<\/span>/);
  assert.ok(String(navHealthHtml({ projects: [], problems: null }, "viewer")).includes(`<span aria-hidden="true">Not known</span><span class="sr">${NAV_HEALTH_UNREAD}</span>`), "short, so that it stays on the heading's line");
  assert.equal(said(null), NAV_HEALTH_UNREAD, "nothing read at all is not a fleet that is well");
  // A read that was not made leaves the number a floor, and no worker online is a problem.
  assert.deepEqual(sideOf({ ...s, doctor: { unreachable: "x" } }, TASKS_NOW).problems.atLeast, true);
  const well = await tasksSnapshot();
  const idle = sideOf({ ...well, hostBudgets: [], hosts: [] }, TASKS_NOW).problems;
  assert.equal(idle.count, healthOf({ ...well, hostBudgets: [], hosts: [] }, view("viewer")).problems.length);
});

test("every page says the same: from its own read, from the kept one, and on the stream; a page that asked for neither says nothing", async () => {
  const s = await unwell();
  const kept = countNeeds(s, TASKS_NOW);
  const own = navPanels({ now: TASKS_NOW, snapshot: s }, "operator").map((p) => String(p.html));
  assert.deepEqual(navPanels({ now: TASKS_NOW, parkedCount: kept }, "operator").map((p) => String(p.html)), own);
  assert.ok(own.every((p) => p !== ""), "all three are drawn");
  for (const [name, data, query] of [["tasks", { snapshot: s }, ""], ["runs", { parkedCount: kept }, ""], ["insights", { parkedCount: kept }, ""], ["run", { parkedCount: kept, run: { missing: true } }, "id=gh-1"]]) {
    for (const role of ["operator", "viewer"]) {
      const page = await pageOf(name, data, { role, query });
      assert.ok(page.includes(`<div id="${NAV_PROJECTS_ID}" data-panel>${own[1]}</div>`), `${name}.${role}: the projects`);
      assert.ok(page.includes(`<span id="${NAV_HEALTH_ID}" data-panel>${own[2]}</span></div><div class="wf-nav wf-nav--sys">`), `${name}.${role}: the dot beside System`);
      assert.ok(page.indexOf(`id="${NAV_PROJECTS_ID}"`) > page.indexOf('<a href="/projects"') && page.indexOf(`id="${NAV_PROJECTS_ID}"`) < page.indexOf('<a href="/automation"'), "the projects stand under Projects");
      if (PAGES[name].live) assert.deepEqual((await pagePanels(name, { query: parsePageQuery(name, query).query, session: { name: "a", role }, data: { now: TASKS_NOW, env: {}, ...data } })).filter((p) => [NAV_PROJECTS_ID, NAV_HEALTH_ID].includes(p.id)).map((p) => p.html), own.slice(1), `${name}.${role}: the stream's`);
    }
  }
  // A live page holds both panels for the stream to fill; one drawn once holds none that say nothing.
  assert.ok((await pageOf("runs", { parkedCount: 3 })).includes(`<div id="${NAV_PROJECTS_ID}" data-panel></div>`));
  assert.ok(!(await pageOf("insights", { parkedCount: 3 })).includes(NAV_PROJECTS_ID));
  // A read that failed is said, on every page that asked.
  for (const data of [{ snapshot: null }, { parkedCount: null }]) {
    const drawn = navPanels(data, "viewer").map((p) => textOf(p.html));
    assert.deepEqual(drawn, ["", NAV_PROJECTS_UNREAD, NAV_HEALTH_UNREAD], JSON.stringify(data));
  }
});

test("no title and no problem's words are in what is kept, and an agent is handed neither the projects nor the dot, on any page", async () => {
  const s = await unwell();
  const kept = countNeeds(s, TASKS_NOW);
  assert.deepEqual(Object.keys(kept.side).sort(), ["problems", "projects"]);
  assert.deepEqual([...new Set(kept.side.projects.flatMap((p) => Object.keys(p)))].sort(), ["atLeast", "id", "open", "slot"]);
  assert.deepEqual(Object.keys(kept.side.problems).sort(), ["atLeast", "count"]);
  const copy = agentReadProjection({ parkedCount: kept }).parkedCount;
  assert.ok(copy.count === kept.count && !Object.hasOwn(copy, "side"));
  for (const data of [{ parkedCount: copy }, { parkedCount: kept }, { now: TASKS_NOW, snapshot: s }, { snapshot: null }]) for (const role of ["agent", null, "nobody"]) assert.equal(navSideOf(data, role), null);
});

test("without the questions there is no number, and the projects and the dot still say what was read", async () => {
  const s = { ...(await unwell()), parkedUnreachable: "timeout" };
  const got = countNeeds(s, TASKS_NOW);
  assert.deepEqual([got.count, got.atLeast, got.side], [null, true, sideOf(s, TASKS_NOW)]);
  const data = await loadPageData("devices", {}, { now: () => TASKS_NOW, fleet: { parkedCount: async () => got } }, { role: "operator" });
  assert.deepEqual(data.parkedCount, got);
  const [badge, projects, health] = navPanels(data, "operator").map((p) => String(p.html));
  assert.ok(badge === "" && projects !== "" && health !== "");
  assert.equal(countNeeds(null, TASKS_NOW), null);
});

test("the kept number for a refusal's page: what was last known, a minute long, dropped with a change, and never a read", async () => {
  let t = TASKS_NOW;
  let reads = 0;
  let answer = { count: 2, atLeast: false, side: { projects: [], problems: { count: 0, atLeast: false } } };
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-1449" }, { countNeedsFn: () => (reads++, answer), nowFn: () => t, makeQueueFn: () => ({ name: "pi-jobs", async close() {} }), parseConnectionFn: () => ({}), redisFn: () => ({ on() {}, async quit() {}, disconnect() {} }) });
  assert.equal(reader.keptCount(), null, "nothing was known yet, and nothing is asked");
  assert.equal(reads, 0);
  reader.noteNeeds({ work: { cards: {} }, waiting: { rows: [] } });
  assert.deepEqual([reader.keptCount(), reads], [answer, 1]);
  t += NEEDS_COUNT_KEEP_MS + 1;
  assert.equal(reader.keptCount(), answer, "past the time every page's number is kept");
  t = TASKS_NOW + NEEDS_COUNT_SHOWN_MS;
  assert.equal(reader.keptCount(), null, "and not past a minute");
  // One without a number is no number to draw: the last known stays.
  t = TASKS_NOW + 1_000;
  answer = { count: null, atLeast: true, side: answer.side };
  reader.noteNeeds({ work: { cards: {} }, waiting: { rows: [] } });
  assert.equal(reader.keptCount()?.count, 2);
  assert.equal(reads, 2, "none of it read anything");
  reader.forgetNeeds();
  assert.equal(reader.keptCount(), null, "a change made here drops it: the number before it is not the number now");
  // A page whose read began before a change hands on nothing; one begun after it does.
  const before = reader.needsMark();
  reader.forgetNeeds();
  answer = { count: 3, atLeast: false, side: answer.side };
  reader.noteNeeds({ work: { cards: {} }, waiting: { rows: [] } }, before);
  assert.equal(reader.keptCount(), null, "it would put back a project that is gone");
  reader.noteNeeds({ work: { cards: {} }, waiting: { rows: [] } }, reader.needsMark());
  assert.equal(reader.keptCount()?.count, 3);
});

test("a page takes its mark before it reads, so a change made while it reads leaves nothing of it in the sidebar", async () => {
  let epoch = 0;
  const noted = [];
  const s = await tasksSnapshot();
  const fleet = { ...tasksFleet(s), needsMark: () => epoch, noteNeeds: (_s, asOf) => noted.push(asOf), snapshot: async () => { epoch += 1; return s; } };
  await loadPageData("tasks", {}, { now: () => TASKS_NOW, fleet }, { role: "operator" });
  assert.deepEqual(noted, [0]);
});

test("an error page keeps the sidebar's numbers where the console has them, and its links alone where it has none", async () => {
  const kept = countNeeds(await unwell(), TASKS_NOW);
  const draw = (over) => String(errorPage({ kind: "no-page", session: { name: "ops", role: "viewer" }, ...over }).html);
  const page = draw({ data: { parkedCount: kept } });
  for (const { id, html } of navPanels({ parkedCount: kept }, "viewer")) assert.ok(page.includes(` id="${id}" data-panel>${html}</`), id);
  for (const over of [{}, { data: null }]) assert.ok(!/p-nav-|wf-projs|wf-health/.test(draw(over)));
  assert.ok(!/p-nav-|wf-projs|wf-health/.test(draw({ session: null, data: { parkedCount: kept } })), "nobody signed in is told none of it");
  assert.ok(!/p-nav-|wf-projs|wf-health/.test(String(errorPage({ kind: "failed", session: { name: "ops", role: "viewer" }, data: { parkedCount: kept } }).html)), "and a page with no sidebar has none");
  // A run that is not there: the page's own load has the number.
  const missing = await renderPage("project-home", { query: { id: "nope" }, session: { name: "ops", role: "viewer" }, data: { now: TASKS_NOW, env: {}, projectView: { state: "missing" }, parkedCount: kept }, readOnly: false });
  assert.equal(missing.status, 404);
  assert.ok(String(missing.html).includes("wf-projs"));
});
