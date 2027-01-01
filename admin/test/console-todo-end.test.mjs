import assert from "node:assert/strict";
import { test } from "node:test";
import { TOOL_HOSTS, withTools } from "../src/tool-hosts.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { todoClosedSites } from "../src/console/todo-part.mjs";
import { parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";
import { TASKS_NOW, tasksSnapshot } from "./helpers/task-goldens.mjs";
import { drawTask, gh, taskFleet } from "./helpers/task-page-goldens.mjs";
import { RUN_TODO } from "./helpers/panel-goldens.mjs";
import { RESIDENTS_DRAW } from "./helpers/residents-goldens.mjs";
import { BARE, CARRIER, ORDERED, TODO_ACTS_DRAW, RETURNED, TICKED, drawTodo, inList, onBoard, onHome, todoRecord, todoRow, todoTexts } from "./helpers/todo-acts-goldens.mjs";
import { ABOUT, KEEPER, MAIL, PRINT, inNeeds, keyOf, onItsTask, onTasks } from "./helpers/todo-anywhere-goldens.mjs";

/**
 * Issue #1872: a To do ends where its last step ends, wherever a person reads it. Each test is a line of the issue's table "What it should do", read from the pages
 * the server draws; the press itself is held over a real store in `network-wired` and `console-todo`.
 */
const MIN = 60_000;
const runs = (node) => (node.nodeType === 3 ? [node.data] : node.childNodes.flatMap(runs));
const textOf = (el) => runs(el).join(" ").replace(/\s+/g, " ").replace(/ ([.,:;?…])/g, "$1").trim();
const ends = (page) => parseDocument(page).querySelectorAll("[data-todo-end]");
const lines = (page) => parseDocument(page).querySelectorAll(".do-tr li");
const buttonOf = (li) => { const b = li.querySelector("button[type=submit], a.btn"); return b === null ? null : textOf(b); };
const ticks = (n) => Array.from({ length: n }, (_, i) => ({ step: i + 1, at: TASKS_NOW - (9 - i) * MIN, by: "ops" }));
// Its day is near, so it stands among the first on Home too, which draws only those.
const ALL = todoRecord({ ticks: ticks(3), todo: { ...todoRecord().todo, neededBy: { date: "2026-10-08", why: "the next storm is then" } } });
const WEB = ["pi-web-access@0.49.0"];
const closed = (host, over = {}) => ({ host, count: 4, runs: 2, at: TASKS_NOW - 62 * MIN, reason: "unlisted", from: { kind: "file", path: "docs/shipping.md", line: 12 }, ...over });
const STRANGE = { kind: "issue", by: "somebody", writes: false };
const withSites = (...closedSites) => CARRIER({ closedSites });
/** acme/web#556 with its To do and others' beside it, over a deployment whose jobs load `packages` and whose openings are `opened`. */
async function onTask(record, { packages = [], opened = {}, also = [] } = {}) {
  const all = [{ ...record, closedSites: withTools(record.closedSites ?? [], () => packages) }, ...also];
  const snapshot = await tasksSnapshot({ parked: all.map((r) => todoRow(r)) });
  return drawTask(gh("web", 556), { snapshot, fleet: (s) => ({ ...taskFleet(s, { texts: Object.assign({}, ...all.map((r) => todoTexts(r, null))) }), todoCheck: async () => ({ ok: true, limitMicros: 1_000_000 }) }), beside: { sitesOpened: { read: async () => ({ rows: opened }) } } });
}

/** The page of the run that asked `record`, as its own load reads it. */
async function onRun(record, beside = {}) {
  const { rec, question, requestTexts } = RUN_TODO(record);
  const run = { ...rec, question: { ...rec.question, id: record.id } };
  const fleet = {
    runById: async () => ({ record: run }), jobStatus: async () => ({ found: false }), transcriptMeta: async () => ({ exists: true, ended: true, outcome: "completed" }), parkedCount: async () => 1,
    question: async () => ({ question: { ...question.question, todoWords: requestTexts.texts[record.id].todo } }), requestTexts: async () => requestTexts, todoCheck: async () => ({ ok: true, limitMicros: 1_000_000 }),
  };
  const { query } = parsePageQuery("run", `id=${run.jobId}`);
  const data = await loadPageData("run", query, { fleet, now: () => TASKS_NOW, ...beside }, { role: "operator" });
  return String((await renderPage("run", { query, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, flash: null, maxStreams: 4 })).html);
}

/**
 * Every page that draws a To do's steps in full for an operator has its end right after them. A page that is added draws them through `todoStepsHtml`
 * (`data-todo-steps`), so the rule is asked of whatever a page drew and not of a list of pages.
 */
function endsUnderSteps(page, where) {
  const steps = parseDocument(page).querySelectorAll("[data-todo-steps]");
  assert.ok(steps.length > 0, `${where}: it draws steps`);
  for (const step of steps) {
    const next = step.nextElementSibling;
    assert.ok(next?.hasAttribute("data-todo-end"), `${where}: the end stands right under the last step`);
    assert.equal(next.getAttribute("data-todo-end"), step.getAttribute("data-todo-steps"), `${where}: and it is that To do's own`);
    assert.equal(next.querySelectorAll("button[type=submit]").length, 1, `${where}: with one button`);
  }
}

test("every page that draws the steps of a To do has its end right under the last one, whoever asked", async () => {
  const pages = {
    "its task": () => drawTodo(todoRecord()),
    "its task, one of a pull request": () => drawTodo(todoRecord({ target: { type: "pull_request", number: 93 } })),
    "the list, opened": () => inList(todoRecord()),
    "beside the board": () => onBoard(todoRecord(), { query: `open=${encodeURIComponent(gh("docs", 93))}` }),
    "Needs you, always on": () => inNeeds([MAIL, PRINT], { query: `pick=${keyOf(PRINT)}` }),
    "the task it is about": () => onItsTask([PRINT]),
    "both on one task": () => onItsTask([MAIL, PRINT]),
    "Tasks, always on": () => onTasks([PRINT], { query: `open=${encodeURIComponent(ABOUT)}` }),
    "the automation's own page": () => RESIDENTS_DRAW["resident-page-todo.operator"](),
    "the page of the run that asked": () => onRun(todoRecord()),
  };
  for (const [where, draw] of Object.entries(pages)) endsUnderSteps(await draw(), where);
});

test("with a step open: when both are done, what comes of it, the most it may cost and the button, which is never off", async () => {
  const two = todoRecord({ todo: { ...todoRecord().todo, steps: ["Buy two batteries", "Put them in the UPS"] } });
  const [end] = ends(await drawTodo(two));
  assert.equal(textOf(end.querySelector("[data-end-says]")), "When both are done");
  assert.ok(textOf(end).includes(`${two.todo.effects.done}. At most $1.00.`));
  const button = end.querySelector("button[type=submit]");
  assert.deepEqual([textOf(button), button.hasAttribute("aria-disabled")], ["Done, tell pi", false]);
  // Drawn off for a browser without the script, as every button that sends something; the script arms it with a step open too.
  const w = await runConsoleScript(CONSOLE_SCRIPT, await drawTodo(two), { url: `/tasks/${encodeURIComponent(gh("docs", 93))}` });
  assert.equal(w.document.querySelector("[data-todo-end] button[type=submit]").disabled, false);
  assert.ok(!end.classList.contains("do-e--now") && !button.classList.contains("btn--answer"), "nothing is purple before the last step");
});

test("with all ticked it is purple, says that pi doesn't know it yet, and its button is the one filled button of the page", async () => {
  const page = await drawTodo(ALL);
  const [end] = ends(page);
  assert.equal(textOf(end.querySelector("[data-end-says]")), "All 3 are ticked, and pi doesn't know it yet");
  assert.ok(end.classList.contains("do-e--now"));
  assert.deepEqual(parseDocument(page).querySelectorAll(".btn--answer").map(textOf), ["Done, tell pi"]);
  // Where pi may read a site, that is the filled one until nothing is left to tick.
  const site = { closedSites: [closed("parcels.example")], version: 7 };
  const solid = async (record) => parseDocument(await drawTodo(record)).querySelectorAll(".btn--answer").map(textOf);
  assert.deepEqual(await solid(todoRecord({ ...site, ticks: TICKED })), ["Let pi read it"]);
  assert.deepEqual(await solid(todoRecord({ ...site, ticks: ticks(3) })), ["Done, tell pi"]);
});

test("all ticked and the person left: Home, Needs you, the board and the task each say so and have the press; one that is held, reported or sent back has none", async () => {
  const said = /all 3 ticked, pi doesn't know it yet/i;
  for (const [where, page] of [["Home", await onHome(ALL)], ["Needs you", await inList(ALL)], ["the board", await onBoard(ALL)]]) {
    assert.match(textOf(parseDocument(page)), said, where);
    assert.ok(parseDocument(page).querySelectorAll("button, a.btn").some((b) => textOf(b) === "Done, tell pi"), `${where}: with its press`);
  }
  for (const [what, over] of [["a step open", { ticks: ticks(2) }], ["held", { ticks: ticks(3), hold: ORDERED }], ["sent back", { ticks: ticks(3), returned: RETURNED }]]) assert.doesNotMatch(textOf(parseDocument(await onHome(todoRecord(over)))), said, what);
  assert.doesNotMatch(await onHome(ALL, { role: "viewer" }), /data-action="todo-report"/);
});

test("one step has no box to tick anywhere, and the button under it is enough", async () => {
  for (const [where, page] of [["its task", await drawTodo(CARRIER())], ["Needs you", await inNeeds([MAIL], { query: `pick=${keyOf(MAIL)}` })], ["the task it is about", await onItsTask([MAIL])]]) {
    endsUnderSteps(page, where);
    assert.equal(parseDocument(page).querySelectorAll('[data-action="todo-tick"]').length, 0, where);
    assert.doesNotMatch(textOf(parseDocument(page)), /0 of 1|1 of 1/, where);
  }
});

test("an always-on automation that asks is told by its own name on every page, and no run starts", async () => {
  for (const [where, page] of [["Needs you", await inNeeds([PRINT], { query: `pick=${keyOf(PRINT)}` })], ["Tasks", await onTasks([PRINT], { query: `open=${encodeURIComponent(ABOUT)}` })], ["the task", await onItsTask([PRINT])]]) {
    const [end] = ends(page);
    assert.equal(textOf(end.querySelector("button[type=submit]")), `Done, tell ${KEEPER}`, where);
    assert.match(textOf(end), /No run starts\./, where);
  }
});

test("what pi asked to have back stands above the button by pi's own name for it, and the answer to a message as a box to paste it in", async () => {
  const [end] = ends(await drawTodo(todoRecord({ todo: { ...todoRecord().todo, report: { reference: "the order number", photo: "the label" } } })));
  const words = textOf(end);
  for (const name of ["The order number", "The label"]) assert.ok(words.toLowerCase().includes(name.toLowerCase()) && words.toLowerCase().indexOf(name.toLowerCase()) < words.indexOf("Done, tell pi"), name);
  const [mail] = ends(await drawTodo(CARRIER({}, { report: { note: true } })));
  assert.equal(mail.querySelector("textarea[name=note]").getAttribute("aria-label"), "Paste what they write");
  assert.equal(mail.querySelector("details"), null, "the box stands open");
  // A To do with none of it has the note behind a press.
  assert.equal(textOf(ends(await drawTodo(BARE))[0].querySelector("summary")), "Add a note");
});

/** One line of What pi tried first for each way a site can stand, as an operator reads it on its task: what it says, whether it is no work, its button. */
const CASES = {
  "on no list": [closed("parcels.example"), /^It could not open parcels\.example .*It is on no list\. 4 times, in 2 runs/, true, "Let pi read it"],
  "pi's own search": [closed(TOOL_HOSTS[0].host, { from: null }), /^It could not search the web .*Its search, mcp\.exa\.ai, is on no list/, true, "Let pi search"],
  "a stranger's name": [closed("evil.example", { from: STRANGE }), /^It could not open evil\.example It is on no list.*somebody/, false, "Check this site"],
  "nobody knows whose": [closed("evil.example", { from: null }), /Who wrote this name is not known/, false, "Check this site"],
  "blocked for everyone": [closed("ads.example", { reason: "blocked-everyone" }), /^It could not open ads\.example You block it, for everyone/, false, "Open that list"],
  "blocked for its project": [closed("ads.example", { reason: "blocked-project" }), /You block it, for web/, false, "Open that list"],
  "its search is blocked": [closed(TOOL_HOSTS[0].host, { reason: "blocked-everyone" }), /^It could not search the web You block its search, mcp\.exa\.ai, for everyone/, false, "Open that list"],
  "open by now": [closed("parcels.example", { open: { level: "project", project: "web" } }), /^parcels\.example is open now .*pi has not looked since/, false, "Let pi look again"],
};

test("each closed site has its button on its own line, by what stopped it and who wrote its name", async () => {
  for (const [what, [site, says, free, button]] of Object.entries(CASES)) {
    const [line] = lines(await onTask(withSites(site), { packages: WEB }));
    assert.match(textOf(line), says, what);
    assert.equal(textOf(line).includes("no work for you"), free, what);
    assert.equal(buttonOf(line), button, what);
  }
  const list = (page) => lines(page)[0].querySelector("a.btn").getAttribute("href");
  assert.equal(list(await drawTodo(withSites(CASES["blocked for everyone"][0]))), "/fleet/network?list=everyone");
  assert.equal(list(await drawTodo(withSites(CASES["blocked for its project"][0]))), "/fleet/network?list=project-web");
});

test("the same buttons stand in Needs you and on the task's page for an always-on automation", async () => {
  for (const [what, [site, says, , button]] of Object.entries(CASES)) {
    if (what.includes("search")) continue;
    const asks = { ...MAIL, closedSites: [site] };
    for (const page of [await inNeeds([asks], { query: `pick=${keyOf(asks)}` }), await onItsTask([asks])]) assert.deepEqual([buttonOf(lines(page)[0]), says.test(textOf(lines(page)[0]))], [button, true], what);
  }
});

test("its search is a site like any other where no job loads that package, and a stranger's name is then checked first", async () => {
  const [line] = lines(await onTask(withSites(closed(TOOL_HOSTS[0].host, { from: null })), { packages: ["other@1.0.0"] }));
  assert.match(textOf(line), /^It could not open mcp\.exa\.ai/);
  assert.equal(buttonOf(line), "Check this site");
});

test("a site that is open by now says who opened it where the list that holds it is the one they put it on, and one press is for every To do that met it", async () => {
  const open = closed("parcels.example", { open: { level: "project", project: "web" } });
  const first = withSites(open);
  const second = { ...withSites(open), id: "95".repeat(32), target: { type: "issue", number: 268 }, repo: "acme/billing" };
  const page = (opened, also = []) => onTask(first, { opened, also });
  const row = { level: "project", of: "web", by: "sam", at: TASKS_NOW - 20 * MIN };
  assert.match(textOf(lines(await page({ "parcels.example": row }))[0]), /By sam at .*pi has not looked since/);
  for (const rows of [{}, { "parcels.example": { ...row, level: "everyone", of: null } }, { "parcels.example": { ...row, of: "shop" } }]) assert.doesNotMatch(textOf(lines(await page(rows))[0]), /sam/);
  const both = lines(await page({}, [second]))[0];
  assert.match(textOf(both), /1 more To do met it, at most \$1\.00 each/);
  assert.equal(buttonOf(both), "Let pi look again for all 2");
  const form = both.querySelector("form");
  assert.equal(form.getAttribute("data-action"), "todo-look");
  assert.deepEqual(JSON.parse(form.querySelector("[name=questions]").getAttribute("value")), [[first.id, 1, "project"], [second.id, 1, "project"]]);
  assert.equal(form.querySelector("[name=host]").getAttribute("value"), "parcels.example");
});

test("more To dos met an open site than one press takes: the line has the real number, and the button how many it takes", async () => {
  const open = closed("parcels.example", { open: { level: "project", project: "web" } });
  const first = withSites(open);
  const also = Array.from({ length: 24 }, (_, i) => ({ ...withSites(open), id: String(i).padStart(2, "0").repeat(32), target: { type: "issue", number: 300 + i }, repo: "acme/billing" }));
  const [line] = lines(await onTask(first, { also }));
  assert.match(textOf(line), /24 more To dos met it, at most \$1\.00 each\. One press takes 20/);
  assert.equal(buttonOf(line), "Let pi look again for 20");
  assert.equal(JSON.parse(line.querySelector("[name=questions]").getAttribute("value")).length, 20);
  // Only the first 40 that are open are read, so past them the number is the least it can be.
  const many = Array.from({ length: 50 }, (_, i) => ({ ...also[0], id: String(i).padStart(2, "0").repeat(32), target: { type: "issue", number: 300 + i } }));
  assert.match(textOf(lines(await onTask(first, { also: many }))[0]), /At least \d+ more To dos met it/);
});

test("sent, the page names the tasks that waited for it, whoever asked", async () => {
  const own = textOf(parseDocument(await TODO_ACTS_DRAW["task-todo-reported.operator"]()));
  assert.match(own, /web#534 it waited for this/);
  const theirs = textOf(parseDocument(await RESIDENTS_DRAW["resident-page-todo-reported.operator"]()));
  assert.match(theirs, /web#533 waited for this/);
});

test("the list of what was closed to its task says of a site that is open by now that it is, and where", () => {
  const said = (open) => String(todoClosedSites({ closedSites: [closed("parcels.example", open)] }, { project: "web" }).html).replace(/<[^>]+>/g, "").replaceAll("&#39;", "'");
  assert.match(said({ open: { level: "everyone" } }), /It is open now\. On everyone's list\./);
  assert.match(said({ open: { level: "project", project: "web" } }), /It is open now\. On the list of web\./);
  assert.doesNotMatch(said({}), /is open now/);
});

test("a run's page says too who opened a site that is open by now", async () => {
  const site = closed("parcels.example", { open: { level: "project", project: "web" } });
  const page = (rows) => onRun(withSites(site), { sitesOpened: { read: async () => ({ rows }) } });
  const [line] = lines(await page({ "parcels.example": { level: "project", of: "web", by: "sam", at: TASKS_NOW - 20 * MIN } }));
  assert.match(textOf(line), /By sam at/);
  assert.equal(buttonOf(line), "Let pi look again");
  assert.match(textOf(lines(await page({}))[0]), /^parcels\.example is open now On the list of web\. pi has not looked since/);
});

test("Home keeps a line for the first To do that is all ticked, whatever stands before it", async () => {
  const before = Array.from({ length: 4 }, (_, i) => ({ ...CARRIER({}), id: `8${i}`.repeat(32), priority: "high", todo: { ...CARRIER({}).todo, neededBy: { date: "2026-10-07", why: "it is late" } }, target: { type: "issue", number: 400 + i } }));
  const late = { ...ALL, todo: { ...ALL.todo, neededBy: undefined } };
  const page = textOf(parseDocument(await onHome(late, { also: before })));
  assert.match(page, /all 3 ticked, pi doesn't know it yet/);
});

test("a task that waits for a To do says so and leads to it, and the To do's own task does not", async () => {
  const snapshot = await tasksSnapshot({ parked: [todoRow(CARRIER())] });
  const at = (item, refs, over = {}) => drawTask(item, { ...over, snapshot, fleet: (s) => ({ ...taskFleet(s, { texts: todoTexts(CARRIER(), null) }), requestBlocks: async () => ({ blocks: { [CARRIER().id]: refs.map((ref) => ({ ref })) } }) }) });
  const SAYS = "It waits for something to do";
  const waits = parseDocument(await at(gh("web", 520), ["#520"]));
  const link = waits.querySelectorAll("a.btn").find((a) => textOf(a) === "Open the To do");
  assert.ok(textOf(waits).includes(SAYS) && link, "what it waits for, with the way there");
  assert.match(link.getAttribute("href"), new RegExp(`^/tasks/${encodeURIComponent(gh("web", 556))}#todo-${CARRIER().id.slice(0, 12)}$`));
  assert.ok(!textOf(waits).includes("parcel arrives"), "and no word of it");
  assert.ok(!(await at(gh("web", 556), ["#520"])).includes(SAYS), "its own task");
  assert.ok(!(await at(gh("web", 520), ["#521"])).includes(SAYS), "another task waits for it");
  assert.ok(!(await at(gh("web", 520), ["another/repo#520"])).includes(SAYS), "nor one of the same number elsewhere");
  // A live page's data is read for whoever watches it, so who draws it decides.
  for (const live of [false, true]) assert.ok(!(await at(gh("web", 520), ["#520"], { role: "viewer", live })).includes(SAYS), `a viewer, live ${live}`);
});
