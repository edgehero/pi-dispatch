import assert from "node:assert/strict";
import { test } from "node:test";
import { renderPage, loadPageData, pagePanels, parsePageQuery } from "../src/console/pages.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { TODO_TITLE_MAX, makeTodoTaskService, todoFieldOf, todoForForm, todoTaskFor, todoWords } from "../src/todo-task-view.mjs";
import { readParkedRuns } from "../src/read-model.mjs";
import { ASK, DRAFTED, FORM_TODO, NEW_TASK_MANY, drawNewTask, fromTodo, newTaskData } from "./helpers/new-task-goldens.mjs";
import { drawResidentTodo } from "./helpers/residents-goldens.mjs";
import { tasksData } from "./helpers/task-goldens.mjs";
import { needsData } from "./helpers/needs-goldens.mjs";
import { DOCS93, MADE_TASKS, TODO_ID, drawTodo, inList, onBoard, onHome, todoFleet, todoRecord, todoRow, todoSnapshot, todoTexts } from "./helpers/todo-acts-goldens.mjs";
import { Event, fakeStorage, runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1860 (REQ-LOOK-FIRST, DES-LOOK-FIRST, the WorkTodoCalm and WorkNewTaskCalm cards): a To do becomes a task from New task, and its own page and the list say
// which one. What the three ways to make one send is console-actions.test.mjs's, and what the worker writes new-task.integration.test.mjs's.

const WAY = /\/tasks\/new\?todo=/;
const SAYS = /[Mm]ade into|[Aa]dded to (?:<a|docs)/;
const made = (tasks) => ({ todoTasks: { of: async () => (tasks === null ? null : { [TODO_ID]: tasks }) } });

// ---- what came of it ---------------------------------------------------------------------------------------------------------

test("a To do that became a task, or words on one, says which one on its own page and in the list, each a link there; one nothing came of says nothing new", async () => {
  const page = await drawTodo(todoRecord(), { over: made(MADE_TASKS) });
  assert.match(page, /Made into <a class="link" href="\/tasks\/github%3Aacme%2Fdocs%23171">docs#171<\/a>\. Added to <a class="link" href="\/tasks\/github%3Aacme%2Fdocs%23166">docs#166<\/a>\./);
  const list = await inList(todoRecord(), { over: made(MADE_TASKS) });
  assert.match(list, /<small>[^]*?by Tue 13 Oct, made into docs#171, added to docs#166/, "its row, which is itself the link to it");
  assert.match(list, /Made into <a class="link" href="[^"]+">docs#171<\/a>/, "and open beside it");
  for (const plain of [await drawTodo(todoRecord()), await inList(todoRecord())]) assert.ok(!SAYS.test(plain));
  // And nowhere else, whatever a read there holds: the board, Home, another task's page.
  const over = made(MADE_TASKS);
  const snapshot = await todoSnapshot(todoRecord());
  for (const [where, html] of Object.entries({ board: await onBoard(todoRecord(), { fleet: todoFleet(snapshot, todoRecord(), [], over), query: `open=${encodeURIComponent(DOCS93)}` }), home: await onHome(todoRecord()) })) assert.ok(!SAYS.test(html) && !WAY.test(html), `${where} names none, so it offers none either`);
  // More than a page names, and a read that failed.
  const many = await drawTodo(todoRecord(), { over: made(Array.from({ length: 7 }, (_, i) => ({ how: "made", item: `github:acme/docs#${201 + i}` }))) });
  assert.match(many, /Made into <a [^>]*>docs#203<\/a>, [^]*and <a [^>]*>docs#207<\/a>\. And 2 more\./);
  assert.match(await drawTodo(todoRecord(), { over: made(null) }), /Which tasks were made of it could not be read\./);
});

test("the way to it is an operator's, of an open To do with a project, on a console that takes changes; no viewer, agent or kept page has it or what came of it", async () => {
  const over = made(MADE_TASKS);
  assert.match(await drawTodo(todoRecord(), { over }), WAY);
  for (const [who, html] of Object.entries({
    viewer: await drawTodo(todoRecord(), { over, role: "viewer" }), "a viewer's list": await inList(todoRecord(), { over, role: "viewer" }),
    "read-only": await drawTodo(todoRecord(), { over, readOnly: true }),
    reported: await drawTodo(todoRecord(), { over, row: { answering: "gh-console-0123456789abcdef", answeringBy: "ops" } }),
    "no project": await drawTodo(todoRecord(), { over, row: { project: null } }),
    "words not read": await drawTodo(todoRecord(), { over: { ...over, requestTexts: async () => ({ unreachable: true }) } }),
  })) assert.ok(!WAY.test(html), who);
  for (const role of ["viewer", "agent"]) {
    const snapshot = await todoSnapshot(todoRecord());
    const { data } = await needsData({ snapshot, role, query: "kind=do", fleet: todoFleet(snapshot, todoRecord(), [], { todoTasks: { of: async () => assert.fail("nobody reads it for them") } }) });
    assert.equal(data.todoTasks, undefined, role);
  }
  // The chat's model reads none of it, and an agent's copy of any data leaves it out.
  const snapshot = await todoSnapshot(todoRecord());
  const chat = await needsData({ snapshot, chat: true, query: "kind=do", fleet: todoFleet(snapshot, todoRecord(), [], { todoTasks: { of: async () => assert.fail("nor for the chat's model") } }) });
  assert.equal(chat.data.todoTasks, undefined);
  assert.ok(!JSON.stringify(agentReadProjection({ snapshot, todoTasks: { [TODO_ID]: MADE_TASKS } })).includes("docs#171"));
});

test("a To do keeps its tasks while pi asks the same again, and another To do under its name has none of them", async () => {
  const asked = { ...todoRecord(), generation: 5 };
  const service = (record, list, more = {}) => makeTodoTaskService({ redis: null, notes: { on: async () => new Map([[TODO_ID, list]]), ...more }, questions: { readMany: async (ids) => ({ ok: true, records: ids.map((id) => [id, record]) }), read: async () => ({ ok: true, record }) } });
  const list = [{ how: "added", item: "github:acme/docs#166", generation: 3 }, { how: "made", item: "github:acme/docs#171", generation: 4 }, { how: "added", item: "github:acme/docs#171", generation: 5 }, { how: "made", item: "github:acme/docs#180", generation: 5 }];
  assert.deepEqual(await service({ ...asked, same: { from: 4, to: 5 } }, list).of([TODO_ID]), { [TODO_ID]: [{ how: "made", item: "github:acme/docs#171" }, { how: "made", item: "github:acme/docs#180" }] }, "one it made is made, however often words were added to it");
  assert.deepEqual(await service(asked, list.slice(0, 2)).of([TODO_ID]), {});
  assert.deepEqual(await service(null, list).of([TODO_ID]), {});
  assert.deepEqual([await service({ ...asked, same: { from: 4, to: 5 } }, []).stands({ id: TODO_ID, generation: 4 }), await service(asked, []).stands({ id: TODO_ID, generation: 4 }), await service({ ...asked, state: "answered" }, []).stands({ id: TODO_ID, generation: 5 }), await service({ ...asked, options: undefined, cue: "question" }, []).stands({ id: TODO_ID, generation: 5 })], [true, false, false, false]);
  const away = makeTodoTaskService({ redis: null, notes: { on: async () => { throw new Error("redis://secret@host"); } }, questions: { read: async () => ({ ok: false }) } });
  assert.deepEqual([await away.of([TODO_ID]), await away.stands({ id: TODO_ID, generation: 1 })], [null, { unreadable: true }]);
  for (const bad of [undefined, "", "x:1", `${TODO_ID}:01`, `${TODO_ID}:-1`, `${TODO_ID.toUpperCase().replace(/9/g, "A")}:1`]) assert.equal(todoFieldOf(bad), null);
  assert.equal(await todoTaskFor(undefined, { a: {} }), null);
  assert.equal((await todoTaskFor(`${TODO_ID}:1`, { a: {} })).status, 503, "a console with no such service makes none that it could not link");
});

// ---- New task, filled from it --------------------------------------------------------------------------------------------------

test("a To do's words become a title and a text, with the steps that are still to do, and nothing that is only the To do's", () => {
  assert.deepEqual(todoWords({ text: "Rotate the key.", todo: {} }), { title: "Rotate the key", body: "" });
  assert.deepEqual(todoWords({ text: "Is v1.2 out? Then\n rotate the key", todo: { steps: [{ text: "a", done: true }, { text: "b\n c" }, { text: "" }, null] } }), { title: "Is v1.2 out?", body: "Is v1.2 out? Then\n rotate the key\n\n- b c" });
  const long = todoWords({ text: `${"word ".repeat(60)}end`, todo: {} });
  assert.ok([...long.title].length <= TODO_TITLE_MAX && long.title.endsWith("word…") && long.body.endsWith("end"));
  assert.ok(!/\ud83d$/.test(todoWords({ text: "😀".repeat(200), todo: {} }).title.slice(0, -1)), "no half of a character");
  assert.deepEqual(todoWords({}), { title: "", body: "" });
  const row = todoRow(FORM_TODO), words = todoTexts(FORM_TODO, null)[TODO_ID];
  const form = todoForForm(row, words);
  assert.deepEqual([form.id, form.generation, form.project, form.item], [TODO_ID, 1, "web", "github:acme/web#534"]);
  for (const only of ["batteries.example", "opens a pull request", "order number", "Buy 2 batteries"]) assert.ok(!JSON.stringify(form).includes(only), only);
  assert.deepEqual([todoForForm(null, words), todoForForm({ ...row, question: { ...row.question, state: "answered" } }, words), todoForForm({ ...row, project: null }, words), todoForForm({ ...row, question: { ...row.question, options: "free-text", cue: "question" } }, words)], Array.from({ length: 4 }, () => ({ gone: true })));
  assert.deepEqual([todoForForm(row, null), todoForForm(row, { text: "x" })], [{ unread: true }, { unread: true }]);
});

test("the address names it by its id alone, and the form is its own project's, on its own repository", async () => {
  const q = (qs) => parsePageQuery("task-new", new URLSearchParams(qs));
  assert.deepEqual(q(`todo=${TODO_ID}`).query, { todo: TODO_ID });
  for (const bad of ["todo=x", `todo=${TODO_ID}&goal=1`, `todo=${TODO_ID}&todo=${TODO_ID}`]) assert.ok(q(bad).refusal, bad);
  const record = { ...FORM_TODO, repo: "acme/billing-ui", kind: "gitlab" };
  const on = { snapshot: { parked: [{ ...todoRow(record), kind: "gitlab", project: "billing" }] }, fleet: { requestTexts: async (ask) => (assert.deepEqual(ask, { questions: [TODO_ID] }), { texts: todoTexts(record, null) }) }, triggers: NEW_TASK_MANY, projects: [{ id: "web", members: ["github:acme/web"] }, { id: "billing", members: ["github:acme/billing", "gitlab:acme/billing-ui"] }] };
  const got = (await newTaskData({ query: `todo=${TODO_ID}`, ...on })).data.newTask;
  assert.deepEqual([got.project.id, got.repository.member, got.todo.title], ["billing", "gitlab:acme/billing-ui", "The UPS battery is worn out: it holds mini1 for 4 minutes, not 20"]);
  // Another project the person picked: the task is still made of it, and none of its words are drawn into that one.
  const other = await drawNewTask({ query: `project=web&todo=${TODO_ID}`, ...on });
  const form = /<form [^>]*data-new-task[^]*?<\/form>/.exec(other)[0];
  assert.ok(!/UPS battery/.test(form) && form.includes(`name="todo" value="${TODO_ID}:1"`) && form.includes('name="project" value="web"'));
  // Gone, not read, and for anybody who may not read its words.
  const none = await drawNewTask({ query: `project=web&todo=${TODO_ID}` });
  assert.ok(/That To do does not ask this any more/.test(none) && !/name="todo"/.test(none));
  assert.ok(/That To do could not be read/.test(await drawNewTask({ ...fromTodo(FORM_TODO, { texts: {} }), query: `project=web&todo=${TODO_ID}` })));
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", readOnly: true }, { role: "operator", chat: true }]) {
    const { data } = await newTaskData({ ...fromTodo(), who: { readOnly: false, ...who }, fleet: { requestTexts: async () => assert.fail("nobody reads its words for them") } });
    assert.ok(!data.newTask?.todo, JSON.stringify(who));
  }
});

test("a To do of a project of one folder fills in the form of a task on that folder", async () => {
  const on = { snapshot: { parked: [todoRow(FORM_TODO, { project: "ops" })] }, fleet: { requestTexts: async () => ({ texts: todoTexts(FORM_TODO, null) }) } };
  const page = await drawNewTask({ query: `project=ops&todo=${TODO_ID}`, ...on });
  const form = /<form [^>]*data-action="folder-task-create"[^]*?<\/form>/.exec(page)[0];
  assert.ok(/UPS battery is worn out/.test(form) && form.includes(`name="todo" value="${TODO_ID}:1"`), form.slice(0, 400));
});

test("a To do of an always-on automation, which names no project itself, is in its automation's, or in that of the task it asks about", async () => {
  const record = { id: TODO_ID, state: "open", mode: "page", resident: "inbox-desk", cue: "action", options: "todo", generation: 3, askCount: 1, askedRunId: "d".repeat(64), askedAt: 1, text: "Buy", todo: {} };
  const projects = [{ id: "web", members: ["github:acme/web"] }, { id: "ops", members: ["github:acme/ops"] }];
  const [row] = readParkedRuns({ runs: [], now: 2, unansweredOnly: true, questions: { unreachable: null, records: new Map([[TODO_ID, record]]), open: [record], more: 0 }, projects: { projects } });
  assert.equal(row.project, null);
  const words = { text: "Buy two batteries.", item: "github:acme/web#7", todo: {} };
  const snapshot = (project) => ({ projects: { projects }, residents: { rows: [{ name: "inbox-desk", entry: { project } }] } });
  const filled = { id: TODO_ID, generation: 3, since: 3, item: "github:acme/web#7", title: "Buy two batteries", body: "" };
  assert.deepEqual(todoForForm(row, words, snapshot("ops")), { ...filled, project: "ops" });
  assert.deepEqual(todoForForm(row, words, snapshot(null)), { ...filled, project: "web" });
  assert.deepEqual(todoForForm(row, { ...words, item: undefined }, snapshot(null)), { gone: true });
  // Its page and Needs you, drawn from such a row: the way, and what came of it.
  for (const page of ["resident", "parked"]) {
    const html = await drawResidentTodo({ page });
    assert.ok(WAY.test(html) && /Made into <a [^>]*>web#171<\/a>/.test(html), page);
  }
});

test("the page's stream asks for the place the form was drawn for, so its steps stay there when the To do is reported meanwhile, and no read of it asks for a word", async () => {
  const fix = [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix" } }], projects = [{ id: "web", members: ["github:acme/web", "github:acme/api"] }];
  const record = { ...FORM_TODO, repo: "acme/api", kind: "github" };
  const on = { triggers: fix, projects, snapshot: { parked: [todoRow(record, { kind: "github", project: "web" })] }, fleet: { requestTexts: async () => ({ texts: todoTexts(record, null) }) } };
  const asks = (page) => /data-query="([^"]*)"/.exec(page)[1].replaceAll("&amp;", "&");
  const query = asks(await drawNewTask({ query: `todo=${TODO_ID}`, ...on }));
  assert.match(query, /repository=github%3Aacme%2Fapi/);
  const silent = { requestTexts: async () => assert.fail("a live read asks for no words") };
  const live = async (over) => {
    const got = await newTaskData({ ...on, query, fleet: silent, who: {}, ...over });
    return (await pagePanels("task-new", { query: got.query, session: { name: "ops", role: "operator" }, data: got.data, readOnly: false, theme: null, flash: null, maxStreams: 4 })).find(({ id }) => id === "p-wntc-steps").html;
  };
  for (const over of [{}, { snapshot: { parked: [] } }]) assert.deepEqual([...new Set((await live(over)).match(/An issue in [^<]+/g))], ["An issue in acme/api"]);
  // Where the person picks the place still, there are no steps yet.
  assert.equal(await live({ query: `todo=${TODO_ID}` }), "");
});

test("a folder's To do stays on its folder, and where it is not known which, the person picks and no repository on a forge stands there", async () => {
  const both = { id: "web", members: ["github:acme/web", "/srv/site"] };
  const at = async (members, target) => {
    const row = { ...todoRow(FORM_TODO), kind: "local", project: "web", target };
    const nt = (await newTaskData({ query: `todo=${TODO_ID}`, projects: [{ id: "web", members }], snapshot: { parked: [row] }, fleet: { requestTexts: async () => ({ texts: todoTexts(FORM_TODO, null) }) } })).data.newTask;
    return [nt.folder?.name ?? null, nt.repository?.member ?? null];
  };
  assert.deepEqual(await at(both.members, "local:web#3"), ["site", null]);
  assert.deepEqual(await at(["/srv/a", "/srv/site"], "/srv/site"), ["site", null]);
  assert.deepEqual(await at(["/srv/a", "/srv/site", "github:acme/web"], "local:web#3"), [null, null]);
});

test("pi's draft stands over the To do's words, its links keep the To do, and what became of the task leads back to the same form", async () => {
  const page = await drawNewTask(fromTodo());
  const form = /<form [^>]*data-new-task[^]*?<\/form>/.exec(page)[0];
  assert.match(form, new RegExp(`data-nt-todo="${TODO_ID}"`));
  assert.match(page, new RegExp(`<form id="wn-add"[^]*?name="todo" value="${TODO_ID}:1"`), "Add this to it names it too");
  assert.ok(!/data-nt-start="/.test(form), "what to start from is the To do");
  for (const [state, mode] of [["refused", "start"], ["refused", "add"]]) {
    const after = await drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, state, mode, why: "forge-refused", status: 403, settledAt: ASK.at, ref: "github:acme/web#528", todo: { id: TODO_ID, generation: 1 } } });
    assert.match(after, new RegExp(`href="/tasks/new\\?[^"]*todo=${TODO_ID}`), mode);
  }
});

// ---- the tab -----------------------------------------------------------------------------------------------------------------

const KEY = "pd-new-task";
const open = (markup, url, sessionStorage, opts = {}) => runConsoleScript(CONSOLE_SCRIPT, markup, { url, sessionStorage, ...opts });
const field = (w, name) => w.document.querySelector(`form[data-new-task] [name="${name}"]`);
const type = (w, name, value) => { w.type(field(w, name), value); field(w, name).dispatchEvent(new Event("input", { bubbles: true })); };
const TODO_URL = `/tasks/new?todo=${TODO_ID}`, PLAIN_URL = "/tasks/new?project=web";
const TITLE = "The UPS battery is worn out: it holds mini1 for 4 minutes, not 20";

test("what the person was writing is put by for a To do's form, said there, and comes back: at the press, on Cancel, once the task is there", async () => {
  const plain = await drawNewTask({ query: "project=web" }), filled = await drawNewTask(fromTodo());
  const started = (tab) => { const w = open(plain, PLAIN_URL, tab); type(w, "title", "Mine"); type(w, "body", "My own words"); return tab; };
  const form = (tab) => open(filled, TODO_URL, tab);
  // Nothing was there: nothing is said.
  assert.equal(form(fakeStorage()).document.querySelector("[data-nt-aside]").hidden, true);
  const tab = started(fakeStorage());
  const w = form(tab);
  assert.deepEqual([field(w, "title").value, /^The UPS battery/.test(field(w, "body").value), w.document.querySelector("[data-nt-aside]").hidden], [TITLE, true, false]);
  type(w, "title", "Two new batteries for mini1");
  assert.equal(field(form(tab), "title").value, "Two new batteries for mini1", "what was changed in it stands, on a reload too");
  // Once it is made: the page that says so puts the person's own words back, and reading that page again does not take them.
  const done = await drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, state: "started", ref: "github:acme/web#530", settledAt: ASK.at, jobId: "gh-console-task-0123456789abcdef", todo: { id: TODO_ID, generation: 1 } } });
  await creates(filled, TODO_URL, tab, SENT);
  for (let i = 0; i < 2; i += 1) open(done, ASKED_AT(SENT), tab);
  const again = open(plain, PLAIN_URL, tab);
  assert.deepEqual([field(again, "title").value, field(again, "body").value], ["Mine", "My own words"]);
  // The button puts them back at once.
  const second = started(fakeStorage());
  const at = form(second);
  at.document.querySelector("[data-nt-aside-back]").click();
  assert.equal(JSON.parse(second.getItem(KEY)).fields.title, "Mine");
  assert.ok(at.location.assigned.length === 1 && !at.location.assigned[0].includes("todo="), JSON.stringify(at.location.assigned));
  // And so does Cancel, whose link leaves the page.
  const third = started(fakeStorage());
  const left = form(third);
  left.document.querySelector("[data-new-task-drop]").click();
  const back = open(plain, PLAIN_URL, third);
  assert.deepEqual([field(back, "title").value, field(back, "body").value], ["Mine", "My own words"]);
});

const [SENT, LATER] = ["0123456789abcdef", "1123456789abcdef"];
const ASKED_AT = (id) => `/tasks/new?ask=${id}`;
const madePage = (id) => drawNewTask({ query: `ask=${id}`, asked: { ...ASK, id, state: "started", ref: "github:acme/web#530", settledAt: ASK.at, jobId: `gh-console-task-${id}` } });
/** Create task and its Confirm pressed on `page`, whose ask is then `id`. */
async function creates(page, url, tab, id) {
  let body = { ticket: "t".repeat(43), html: '<div class="confirm"><button type="button" data-confirm>Create task</button></div>', confirmLabel: "Create task" };
  const w = open(page, url, tab, { fetch: () => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve(body), headers: { get: () => null } }) });
  const turns = async () => { for (let i = 0; i < 4; i += 1) await new Promise((done) => setImmediate(done)); };
  w.submit(w.document.querySelector("form[data-new-task]"));
  await turns();
  body = { ok: true, taskAsk: id, html: "", change: { summary: "x" } };
  w.document.querySelector("[data-confirm]").click();
  await turns();
  assert.deepEqual(w.location.assigned, [ASKED_AT(id)]);
}

test("only the words that were sent as a task go once that task is there: what the person wrote meanwhile, and what was put by, stay", async () => {
  const plain = await drawNewTask({ query: "project=web" }), filled = await drawNewTask(fromTodo()), [first, second] = [await madePage(SENT), await madePage(LATER)];
  const other = filled.replaceAll(TODO_ID, "e".repeat(64)), OTHER_URL = `/tasks/new?todo=${"e".repeat(64)}`;
  const mine = () => { const tab = fakeStorage(); type(open(plain, PLAIN_URL, tab), "title", "Mine"); return tab; };
  const titled = (tab, page = plain, url = PLAIN_URL) => field(open(page, url, tab), "title").value;
  // The ask waits for a machine, and New task is opened meanwhile.
  const waits = mine();
  await creates(filled, TODO_URL, waits, SENT);
  assert.equal(titled(waits), "Mine");
  open(first, ASKED_AT(SENT), waits);
  assert.equal(titled(waits), "Mine");
  // Another To do is half-written when the first one's task is there.
  const two = mine();
  await creates(filled, TODO_URL, two, SENT);
  type(open(other, OTHER_URL, two), "title", "The second, changed");
  open(first, ASKED_AT(SENT), two);
  assert.equal(titled(two, other, OTHER_URL), "The second, changed");
  // Both made, and each page read again, in any order.
  await creates(other, OTHER_URL, two, LATER);
  for (const [page, id] of [[second, LATER], [first, SENT], [second, LATER]]) open(page, ASKED_AT(id), two);
  assert.equal(titled(two), "Mine");
  // Changed after it was sent: what stands now was not sent.
  const on = mine();
  await creates(plain, PLAIN_URL, on, SENT);
  type(open(plain, PLAIN_URL, on), "title", "Mine, the next one");
  open(first, ASKED_AT(SENT), on);
  assert.equal(titled(on), "Mine, the next one");
  // The same words again: the preview leads to the ask there is, and these are that one's.
  const twice = mine(), w = open(plain, PLAIN_URL, twice), slot = w.document.querySelector("#confirm-slot");
  slot.innerHTML = `<p>You asked for this same task a moment ago: <a class="link" href="${ASKED_AT(SENT)}">see it</a></p>`;
  slot.querySelector("a").click();
  open(first, ASKED_AT(SENT), twice);
  assert.equal(twice.getItem(KEY), null);
  // Unchanged, they are gone with it, from under a To do's too.
  const under = mine();
  await creates(plain, PLAIN_URL, under, SENT);
  type(open(filled, TODO_URL, under), "title", "Two new batteries");
  open(first, ASKED_AT(SENT), under);
  assert.equal(JSON.parse(under.getItem(KEY)).aside, undefined);
  assert.equal(titled(under, filled, TODO_URL), "Two new batteries");
});

test("another draft of pi's opened, Home's own sentence and the way back each keep what the person changed of a To do's words, also where nothing is typed", async () => {
  const plain = await drawNewTask({ query: "project=web" }), filled = await drawNewTask(fromTodo()), draft = await drawNewTask(DRAFTED.draft);
  const start = () => { const tab = fakeStorage(); type(open(plain, PLAIN_URL, tab), "title", "Mine"); type(open(filled, TODO_URL, tab), "title", "Two new batteries"); return tab; };
  const title = (tab) => field(open(filled, TODO_URL, tab), "title").value;
  const cancelled = start();
  const d = open(draft, DRAFTED.url, cancelled);
  assert.equal(d.document.querySelector("[data-nt-aside]").hidden, false, "it says so there");
  d.document.querySelector("[data-new-task-drop]").click();
  assert.equal(title(cancelled), "Two new batteries");
  const made = start();
  await creates(draft, DRAFTED.url, made, SENT);
  open(await madePage(SENT), ASKED_AT(SENT), made);
  assert.equal(title(made), "Two new batteries");
  // Home: the sentence is New task's, and the words under it wait.
  const home = start(), w = open(await onHome(todoRecord()), "/", home);
  w.document.querySelector("form[data-new-task-from] [data-nt-said]").value = "Fix the button";
  w.submit(w.document.querySelector("form[data-new-task-from]"));
  const next = open(plain, PLAIN_URL, home);
  assert.deepEqual([field(next, "body").value, next.document.querySelector("[data-nt-aside]").hidden], ["Fix the button", false]);
  // The way back and forth loses neither.
  next.document.querySelector("[data-nt-aside-back]").click();
  assert.equal(title(home), "Two new batteries");
  open(filled, TODO_URL, home).document.querySelector("[data-nt-aside-back]").click();
  assert.equal(field(open(plain, PLAIN_URL, home), "title").value, "Mine");
  const kept = [];
  for (let at = JSON.parse(home.getItem(KEY)); at; at = at.aside) kept.push(at.fields.title ?? at.fields.body);
  assert.deepEqual(kept.toSorted(), ["Fix the button", "Mine", "Two new batteries"]);
});

test("Home's sentence takes the place of an ordinary task's words alone: what was put by for a To do nobody changed stays", async () => {
  const plain = await drawNewTask({ query: "project=web" }), filled = await drawNewTask(fromTodo()), page = await onHome(todoRecord());
  const says = (tab) => { const w = open(page, "/", tab); w.document.querySelector("form[data-new-task-from] [data-nt-said]").value = "Fix the button"; w.submit(w.document.querySelector("form[data-new-task-from]")); return JSON.parse(tab.getItem(KEY)); };
  const tab = fakeStorage();
  type(open(plain, PLAIN_URL, tab), "title", "Mine");
  open(filled, TODO_URL, tab);
  assert.deepEqual([says(tab).fields, says(tab).aside.fields.title], [{ body: "Fix the button" }, "Mine"], "twice: the first sentence made room for the second");
  const own = fakeStorage();
  type(open(plain, PLAIN_URL, own), "title", "Mine");
  assert.equal(says(own).aside, undefined);
});

test("two To dos written in turn each have their own changed words, once, however often the person goes from one to the other", async () => {
  const filled = await drawNewTask(fromTodo()), other = filled.replaceAll(TODO_ID, "e".repeat(64)), OTHER_URL = `/tasks/new?todo=${"e".repeat(64)}`, tab = fakeStorage();
  type(open(await drawNewTask({ query: "project=web" }), PLAIN_URL, tab), "title", "Mine");
  for (let i = 0; i < 4; i += 1) for (const [page, url, name] of [[filled, TODO_URL, "first"], [other, OTHER_URL, "second"]]) {
    const w = open(page, url, tab);
    if (i > 0) assert.equal(field(w, "title").value, `The ${name}, ${i - 1}`);
    type(w, "title", `The ${name}, ${i}`);
  }
  const kept = [];
  for (let at = JSON.parse(tab.getItem(KEY)); at; at = at.aside) kept.push(at.fields.title);
  assert.deepEqual(kept, ["The second, 3", "The first, 3", "Mine"]);
  // What was set beside the words of the one (It came back, Not the same, pi's draft of it) is not the other's.
  const top = JSON.parse(tab.getItem(KEY)), marks = { back: { one: "github:acme/web#498", of: "" }, not: ["github:acme/web#499"], asked: "0123456789abcdef", left: { fields: { title: "x" } } };
  tab.setItem(KEY, JSON.stringify({ ...top, ...marks }));
  const first = open(filled, TODO_URL, tab);
  assert.equal(field(first, "doneWhen").value, "");
  type(first, "title", "The first, 4");
  const now = JSON.parse(tab.getItem(KEY));
  assert.deepEqual(Object.keys(marks).filter((name) => name in now), []);
  assert.deepEqual(Object.keys(marks).filter((name) => name in now.aside), Object.keys(marks), "and the other keeps them");
});

test("picking in a list changes no word, and the address of another To do, which is over, leaves the words with their own", async () => {
  const filled = await drawNewTask(fromTodo()), plain = await drawNewTask({ query: "project=web" });
  const tab = fakeStorage(), w = open(filled, TODO_URL, tab);
  w.document.querySelector("[data-new-task-go]").dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(field(open(plain, PLAIN_URL, tab), "title").value, "");
  const other = fakeStorage();
  type(open(filled, TODO_URL, other), "title", "Two new batteries");
  const gone = `project=web&todo=${"e".repeat(64)}`;
  const g = open(await drawNewTask({ query: gone }), `/tasks/new?${gone}`, other);
  assert.deepEqual(g.location.replaced, [`/tasks/new?todo=${TODO_ID}`]);
  assert.equal(field(open(filled, TODO_URL, other), "title").value, "Two new batteries");
});

test("asked the same again is the same asking, and a draft pi made of what a To do asked before goes to none once it asks something else", async () => {
  const at = (generation, same) => fromTodo(todoRecord({ ...FORM_TODO, generation, ...(same === undefined ? {} : { same: { from: same, to: generation } }) }));
  const first = await drawNewTask(at(1)), again = await drawNewTask(at(3, 1)), anew = await drawNewTask(at(3));
  const tab = fakeStorage();
  type(open(first, TODO_URL, tab), "title", "Two new batteries");
  const w = open(again, TODO_URL, tab);
  assert.deepEqual([field(w, "title").value, field(w, "todo").value], ["Two new batteries", `${TODO_ID}:3`]);
  assert.equal(field(open(anew, TODO_URL, tab), "title").value, TITLE);
  // The draft's address says which asking it was made of.
  const drafted = (base, asked) => drawNewTask({ ...base, ...DRAFTED.draft, query: `${DRAFTED.draft.query}&todo=${TODO_ID}:${asked}` });
  const sends = (page) => /name="todo" value="([^"]*)"/.exec(page)?.[1] ?? null;
  assert.equal(sends(await drafted(at(1), 1)), `${TODO_ID}:1`);
  assert.equal(sends(await drafted(at(3, 1), 1)), `${TODO_ID}:3`);
  const late = await drafted(at(3), 1);
  assert.equal(sends(late), null);
  assert.match(late, /That To do does not ask this any more/);
  assert.ok(CONSOLE_SCRIPT.includes(`"&todo=" + newTaskAsking()`));
  for (const bad of [`${TODO_ID}:0`, `${TODO_ID}:x`, `${TODO_ID}:`, "x:1"]) assert.ok(parsePageQuery("task-new", new URLSearchParams({ todo: bad })).refusal, bad);
});

test("a To do nobody changed a word of leaves nothing behind in the tab, and its changed words lead back to it and to no other task", async () => {
  const plain = await drawNewTask({ query: "project=web" }), filled = await drawNewTask(fromTodo());
  const tab = fakeStorage();
  open(filled, TODO_URL, tab);
  const w = open(plain, PLAIN_URL, tab);
  assert.deepEqual([field(w, "title").value, field(w, "body").value, w.location.assigned.length], ["", "", 0], "New task is empty, as it would have been");
  // Changed, then New task opened by itself: back to the form that names the To do.
  const changed = fakeStorage();
  type(open(filled, TODO_URL, changed), "title", "Two new batteries");
  const back = open(plain, PLAIN_URL, changed);
  assert.match(String(back.location.replaced?.at(-1) ?? back.location.assigned.at(-1)), new RegExp(`todo=${TODO_ID}`));
});

test("signing out leaves no word in the tab, and a person who empties a field of a To do's finds it empty after a reload", async () => {
  const plain = await drawNewTask({ query: "project=web" }), filled = await drawNewTask(fromTodo());
  const tab = fakeStorage();
  type(open(plain, PLAIN_URL, tab), "body", "My own words");
  const w = open(filled, TODO_URL, tab);
  type(w, "body", "");
  assert.equal(field(open(filled, TODO_URL, tab), "body").value, "");
  w.document.querySelector("#logout").click();
  await w.fetch.open("/logout").answer(200, { ok: true });
  assert.equal(tab.getItem(KEY), null);
});

test("unchanged words are the To do's as it is now, changed ones stand for the asking they were read at, and for another they are put by", async () => {
  const filled = await drawNewTask(fromTodo());
  const later = filled.replaceAll(`data-nt-todo-at="1"`, `data-nt-todo-at="2"`).replaceAll(`data-nt-todo-from="1"`, `data-nt-todo-from="2"`).replaceAll(TITLE, "Another thing entirely");
  assert.notEqual(later, filled);
  const untouched = fakeStorage();
  open(filled, TODO_URL, untouched);
  assert.equal(field(open(later, TODO_URL, untouched), "title").value, "Another thing entirely");
  const ticked = filled.replaceAll(TITLE, "The same, one step further");
  assert.equal(field(open(ticked, TODO_URL, untouched), "title").value, "The same, one step further");
  const changed = fakeStorage();
  type(open(filled, TODO_URL, changed), "title", "Two new batteries");
  const w = open(later, TODO_URL, changed);
  assert.deepEqual([field(w, "title").value, w.document.querySelector("[data-nt-aside]").hidden], ["Another thing entirely", false]);
  w.document.querySelector("[data-new-task-drop]").click();
  const back = open(await drawNewTask({ query: "project=web" }), PLAIN_URL, changed);
  assert.deepEqual([field(back, "title").value, back.location.replaced?.length ?? 0], ["Two new batteries", 0], "an ordinary task's from then on");
});

test("another draft of pi's is no task of the To do, a read that failed gives up nothing, and what was put by is said where the To do is over", async () => {
  const plain = await drawNewTask({ query: "project=web" }), filled = await drawNewTask(fromTodo()), draft = await drawNewTask(DRAFTED.draft);
  const start = () => { const tab = fakeStorage(); type(open(plain, PLAIN_URL, tab), "title", "Mine"); type(open(filled, TODO_URL, tab), "title", "Two new batteries"); return tab; };
  const tab = start();
  const d = open(draft, DRAFTED.url, tab);
  assert.equal(d.location.replaced?.length ?? 0, 0);
  type(d, "title", "pi's, changed");
  d.document.querySelector("[data-new-task-drop]").click();
  assert.equal(field(open(filled, TODO_URL, tab), "title").value, "Two new batteries", "it waited");
  // Not read: the words stay the To do's, and the next reload finds them in its form.
  const unread = await drawNewTask({ ...fromTodo(FORM_TODO, { texts: {} }), query: `project=web&todo=${TODO_ID}` });
  assert.equal(field(open(unread, `/tasks/new?project=web&todo=${TODO_ID}`, tab), "title").value, "Two new batteries");
  assert.equal(field(open(filled, TODO_URL, tab), "title").value, "Two new batteries");
  // Over: its words go on as any other's, and what was put by is still said.
  const gone = await drawNewTask({ query: `project=web&todo=${TODO_ID}` });
  const g = open(gone, `/tasks/new?project=web&todo=${TODO_ID}`, tab);
  assert.deepEqual([field(g, "title").value, g.document.querySelector("[data-nt-aside]").hidden], ["Two new batteries", false]);
});

test("no short word with a dot ends a To do's title", () => {
  for (const title of ["Ask Dr. Smith to sign the form", "Renew the cert, e.g. with certbot, before Monday", "Move J. de Vries to room 12", "Read the page of the host"]) assert.equal(todoWords({ text: `${title}. It waits.`, todo: {} }).title, title);
});

test("a task's page asks what came of its own To dos, and of no other task's", async () => {
  const other = todoRecord({ id: "e".repeat(64), target: { type: "issue", number: 94 }, askedRunId: "gh-5b3f", key: "other" }), read = [];
  const snapshot = await todoSnapshot(todoRecord(), { also: [other] });
  const fleet = todoFleet(snapshot, todoRecord(), [other], { todoTasks: { of: async (ids) => (read.push(ids), {}) } });
  for (const item of [DOCS93, "github:acme/docs#94"]) await tasksData({ page: "task", query: `item=${encodeURIComponent(item)}`, snapshot, fleet });
  assert.deepEqual(read, [[TODO_ID], [other.id]]);
});
