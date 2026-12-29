import assert from "node:assert/strict";
import { test } from "node:test";
import { folderTaskFacts } from "@edgehero/pi-dispatch/folder-tasks";
import { agentReadProjection } from "../src/agent-read.mjs";
import { CHAT_TOOLS } from "../src/chat-service.mjs";
import { FOLDER_WHY_WORDS, folderFacts, folderNeed, folderSaid, folderWords } from "../src/console/panels/folder-task.mjs";
import { PAGES, pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { foldersOf, folderLookRefusal, makeFolderTaskService } from "../src/folder-task-view.mjs";
import { readWorkTool } from "../src/tool-reads.mjs";
import { shortRef, wholeRef } from "../src/words.mjs";
import { makeWorkService, workItemOfRun } from "../src/work-view.mjs";
import { CHANGE, FOLDER_TASK_DRAW, ITEM, SEEN, drawFolderTask, task } from "./helpers/folder-task-goldens.mjs";
import { DRAFT, LOOK, NEW_TASK_DRAW, NEW_TASK_MANY, drawNewTask, newTaskData } from "./helpers/new-task-goldens.mjs";
import { Event, fakeStorage, runConsoleScript } from "./helpers/script-dom.mjs";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { doneBannerHtml } from "../src/console/confirm-view.mjs";
import { html } from "../src/console/html.mjs";
import { homeYou } from "../src/console/panels/home.mjs";
import { queueOf } from "../src/console/panels/needs.mjs";
import { needsCountOf, needsOf } from "../src/console/panels/overview.mjs";
import { endedHtml, tasksBoard } from "../src/console/panels/tasks.mjs";
import { navParkedCount } from "../src/console/shell.mjs";
import { needsData } from "./helpers/needs-goldens.mjs";
import { panelOf } from "./helpers/panel-of.mjs";
import { TASKS_NOW, drawTasks, tasksSnapshot, waitRow } from "./helpers/task-goldens.mjs";
import { taskData } from "./helpers/task-page-goldens.mjs";

// A task with no forge on the pages and in every reader (issue #1358, REQ-FOLDER-TASK): what each role is told of it, and what the browser does.

const texts = (html) => html.replace(/<template[^]*?<\/template>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const main = (page) => texts(page.slice(page.indexOf('id="p-wkc-states"')));
const settle = async (n = 6) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
/** Everything of the task only an operator may read. */
const PRIVATE = ["Shrink the images", "home page", "/srv/site", ">site<", "index.html", "hero.jpg", "loaded them later"];

test("a reference is written short and leads to its own page, and no page of one says a forge's name, a dead link or undefined", async () => {
  assert.deepEqual([shortRef(ITEM), wholeRef(ITEM), shortRef("github:acme/web#12"), wholeRef("github:acme/web#12"), shortRef("local:site")], ["ops-15", "ops-15", "web#12", "acme/web#12", "local:site"]);
  assert.deepEqual([workItemOfRun({ kind: "local", target: ITEM }), workItemOfRun({ kind: "local", target: "local:site" }), workItemOfRun({ kind: "local", target: "local:ops#15/" })], [ITEM, null, null]);
  for (const [name, draw] of Object.entries(FOLDER_TASK_DRAW)) {
    const page = await draw();
    assert.ok(!/undefined|\[object|NaN/.test(page), name);
    assert.ok(!/Open on |On GitHub|its forge|local:ops#15|Pull request|Looked at/.test(main(page)), name);
    assert.ok(!/href="https?:\/\/(?!github\.com\/edgehero)/.test(page.slice(page.indexOf('id="p-wkc-states"'))), `${name}: no link to a forge`);
    if (name !== "task-folder-gone.operator") assert.match(page, />ops-15</, name);
  }
});

test("a viewer and an agent read its number, its lane, its steps and their times, and no word of the person's, of pi's or of a file, also where the load is shared", async () => {
  for (const [name, draw] of Object.entries(FOLDER_TASK_DRAW)) if (name.endsWith(".viewer")) for (const word of PRIVATE) assert.ok(!(await draw()).includes(word), `${name}: ${word}`);
  for (const role of ["viewer", "agent"]) {
    const data = (await taskData(ITEM, { role, snapshot: await tasksSnapshot({ folder: [{ item: ITEM, task: task() }], parked: [] }), folderTasks: { read: async () => assert.fail("the task is read for an operator alone"), change: async () => assert.fail("and the folder") }, query: "change=1" })).data;
    assert.deepEqual([data.folderTask, data.folderChange], [undefined, undefined], role);
  }
  // The live stream's load names no role: what it holds reaches the operator's panels alone.
  const seen = [];
  const live = await taskData(ITEM, { live: true, snapshot: await tasksSnapshot({ folder: [{ item: ITEM, task: task() }], parked: [] }), query: "change=1", folderTasks: { read: async () => ({ task: task() }), change: async () => { seen.push(1); return SEEN; } } });
  assert.equal(seen.length, 0, "a live tick never asks the folder's machine for the change");
  const { pagePanels } = await import("../src/console/pages.mjs");
  const drawn = async (role) => (await pagePanels("task", { query: live.query, session: { name: "x", role }, data: live.data, readOnly: false })).map((p) => p.html).join("");
  assert.ok((await drawn("operator")).includes("loaded them later"));
  for (const word of PRIVATE) assert.ok(!(await drawn("viewer")).includes(word), word);
  for (const role of ["viewer", "agent", undefined]) assert.deepEqual([folderFacts({ role, data: live.data }), String(folderWords({ role, data: live.data }) ?? "")], [[], ""], `${role}: each part of itself, whoever calls it`);
  for (const word of PRIVATE) assert.ok(!JSON.stringify(agentReadProjection(live.data)).includes(word), word);
});

test("no page of one is drawn with a form open, so an untouched tab goes on being told; and Apply is the solid button only where the change is known to fit", async () => {
  for (const [name, draw] of Object.entries(FOLDER_TASK_DRAW)) assert.ok(!/<details[^>]* open>(?:(?!<\/details>)[^])*<form/.test(await draw()), name);
  const buttons = (page) => [...page.matchAll(/<form[^>]*data-action="folder-task-apply"[^]*?<button class="([^"]*)"/g)].map((m) => m[1].includes("btn--primary"));
  const of = async (name) => buttons(await FOLDER_TASK_DRAW[`task-folder-${name}.operator`]());
  // Read: one button, where the change is, solid where it fits. Not read: solid, unless the last try said that it did not.
  assert.deepEqual([await of("change"), await of("seen"), await of("misfit"), await of("undone"), await of("unseen"), await of("blocked")], [[true], [true], [false], [false], [], []]);
  // The change opened while an Apply was on its way, and the try that came to nothing: the live part has the button again, and there is one.
  const tried = task({ change: { ...CHANGE, undone: { at: CHANGE.at, why: "changed", path: "index.html" } } });
  assert.deepEqual([buttons(await drawFolderTask(task({ change: { ...CHANGE, state: "asked", expected: "e".repeat(64), by: "ops", stateAt: CHANGE.at } }), { query: "change=1" })), buttons(await drawFolderTask(tried, { query: "change=1" }))], [[], [false]]);
  assert.match(await drawFolderTask(tried, { query: "change=1" }), /id="p-wkc-ask"[^]*folder-task-apply[^]*id="p-wt-change"/);
});

test("a task that asks draws the question first and what pi did so far below it, says where a new run starts, and names the photo a To do asks for; a viewer reads that something is asked", async () => {
  const page = async (name) => main(await FOLDER_TASK_DRAW[`task-folder-${name}`]());
  const asks = await page("asks.operator");
  assert.match(asks, /Needs you 1 \? ops pi asks 2 questions[^]*Which battery does the UPS take\?[^]*Where a new run starts from what pi changed so far Start from the folder as it is[^]*What pi did so far 1 file changed\. Your folder is as you left it\. You can apply it once the question is answered or withdrawn\.[^]*See the change Drop it/);
  assert.doesNotMatch(asks, /Apply to the folder|Run it again|comment/);
  const lost = await page("asks-lost.operator");
  assert.match(lost, /Where a new run starts from the folder as it is Copy the folder[^]*on a new copy of the folder&#39;s last commit\.[^]*What it changed could not be kept on mini1, so no run goes on from it\. Drop it/);
  assert.doesNotMatch(lost, /from what pi changed so far/);
  const todo = await FOLDER_TASK_DRAW["task-folder-todo.operator"]();
  assert.match(main(todo), /the label on the new batteries/i);
  assert.match(todo, /<input[^>]*type="file"[^>]*accept="image\/\*"/);
  assert.doesNotMatch(await FOLDER_TASK_DRAW["task-folder-todo-read-only.operator"](), /type="file"/);
  assert.match(await page("todo-ordered.operator"), /Ordered/);
  const viewer = await page("asks.viewer");
  assert.match(viewer, /Question A person decides this\. Only an operator sees the rest\. The request 2 questions/);
  assert.doesNotMatch(viewer, /Which battery|12 V|What pi did so far|machines\/mini1|What pi changed/);
});

test("what a machine was asked for is no green banner over what came of it; a change made here is", () => {
  const tone = (kind) => /banner[^"]*tone-([a-z]+)/.exec(String(doneBannerHtml({ kind, summary: "x", by: "ops", auditSeq: 1, count: 1, done: 1 })))[1];
  assert.deepEqual([tone("folder-task-apply"), tone("folder-task-put-back"), tone("folder-task-drop")], [tone("folder-task-apply"), tone("folder-task-apply"), tone("limit-edit")]);
  assert.notEqual(tone("folder-task-apply"), tone("folder-task-drop"));
});

test("In review and Done speak of a change where a task has no forge, and of pull requests where one has", async () => {
  const hint = async (folder, list) => { const snapshot = await tasksSnapshot({ ...(list && { list }), running: [], waiting: [], parked: [], folder: folder.map((own) => ({ item: ITEM, task: own })) }); const { data } = await needsData({ snapshot }); const page = String(tasksBoard({ page: "tasks", role: "operator", readOnly: false, query: {}, env: {}, now: TASKS_NOW, pages: PAGES, data: { ...data, snapshot } })); return ["review", "done"].map((lane) => new RegExp(`id="lane-${lane}"[^]*?<p class="ln__hint">([^<]*)`).exec(page)?.[1]); };
  const done = task({ change: { ...CHANGE, state: "applied", by: "ops", stateAt: CHANGE.at }, closed: { how: "applied", at: CHANGE.at, by: "ops" } });
  assert.deepEqual([(await hint([task()], []))[0], (await hint([done], []))[1]], ["A change waits for a person", "Applied or dropped today"]);
  assert.deepEqual([(await hint([task()]))[0], (await hint([done]))[1]], ["A pull request is open, or a change waits", "Merged, applied or closed today"]);
  assert.deepEqual(await hint([]), ["A pull request is open", "Merged or closed today"]);
});

test("a dropped task says what is still kept of the person's, and until when; that it went, once it did; and nothing of how the folder stands where nobody knows", async () => {
  const page = async (name) => main(await FOLDER_TASK_DRAW[`task-folder-${name}.operator`]());
  const left = await page("dropped-left");
  assert.match(left, /Dropped , by ops\. The folder is as it was\.[^]*Something newer stands in the place of 2 files of yours What you saved there meanwhile, or put there, was not touched\. What they held before is kept on mini1, until \d+ [A-Z][a-z]+ : index\.html , img\/hero\.jpg/);
  // What was saved through a file that was still open is not what stands in the folder, so it is said the other way round.
  assert.match(await page("late"), /1 file of yours was saved at the last moment It was still open in a program, which wrote after it was replaced\. The folder has the new one\. What the program wrote is kept on mini1, until \d+ [A-Z][a-z]+ : logs\/site\.log/);
  const lost = await page("dropped-lost");
  assert.match(lost, /Not known how the folder stands mini1 began the Apply and was not heard of since\. Once it is back it puts the folder as it was, or says here that all of it is in\. What it copied of your files first stays there for 7 days\./);
  assert.ok(!/The folder is as it was\./.test(lost), lost);
  const gone = await page("left-gone");
  assert.match(gone, /What 2 files of yours held before an Apply was kept until \d+ [A-Z][a-z]+ \./);
  assert.ok(!/is kept on|folder-changes/.test(gone), gone);
});

test("the one number counts a task whose run is over with no change, on Home, in the badge, on the board and in Needs you alike, and none that waits for its machine, its turn or an Apply", async () => {
  const run = { n: 1, at: task().at, by: "ops", on: "folder" };
  const over = (more) => task({ run: { ...run, jobId: "folder-task-ops-15-1", queuedAt: task().at, ...more }, change: null, said: undefined });
  const line = waitRow({ jobId: "folder-task-ops-15-1", queue: "pi-jobs@mini1", item: ITEM, project: "ops", kind: "local", state: "waiting", bucket: "slot", queuedAt: TASKS_NOW - 60_000 });
  for (const [what, own, waiting, count] of [
    ["asked", task({ run: { ...run, state: "asked" }, change: null, said: undefined }), [], 0],
    ["in line", over({ state: "queued" }), [line], 0],
    ["its change waits", task(), [], 0],
    ["its change cannot be applied from here", task({ change: { ...CHANGE, blocked: [{ path: "current", why: "link" }] } }), [], 0],
    ["an Apply that came to nothing", task({ change: { ...CHANGE, undone: { at: CHANGE.at, why: "changed", path: "index.html" } } }), [], 0],
    ["pi changed nothing", over({ state: "ended", endedAt: CHANGE.at, outcome: "completed", reason: "stop", ran: true }), [], 1],
    ["its run did not finish", over({ state: "ended", endedAt: CHANGE.at, outcome: "failed", reason: "container-exit", ran: true }), [], 1],
    ["no machine took it", task({ run: { ...run, state: "ended", endedAt: CHANGE.at, why: "no-host" }, change: null, said: undefined }), [], 1],
    ["applied", task({ change: { ...CHANGE, state: "applied" }, closed: { how: "applied", at: CHANGE.at, by: "ops" } }), [], 0],
  ]) {
    const snapshot = await tasksSnapshot({ list: [], running: [], waiting, parked: [], folder: [{ item: ITEM, task: own }] });
    const { data } = await needsData({ snapshot });
    const view = { page: "parked", role: "operator", readOnly: false, query: {}, env: {}, now: TASKS_NOW, pages: PAGES, data: { ...data, snapshot } };
    const rows = queueOf(view).items;
    assert.deepEqual([needsCountOf(needsOf(snapshot, { now: TASKS_NOW })), navParkedCount({ snapshot, now: TASKS_NOW }), rows.map((row) => row.kind)], [{ count, atLeast: false, kinds: { decide: 0, do: count, change: 0 } }, { count, atLeast: false }, Array(count).fill("folder-ended")], what);
    const you = panelOf(await drawTasks({ snapshot }), "p-wtc-you");
    assert.equal(you.includes("ops-15"), count === 1, `${what}: Needs you on Tasks`);
    const home = texts(String(homeYou({ ...view, page: "overview" })));
    assert.equal(home.includes("ops-15"), count === 1, `${what}: Home`);
  }
});

test("after Put them back every place says so: its card, its page for each role, its story and an agent's answer; and none says that it stands applied", async () => {
  const kept = { id: "fedcba9876543210", files: 4, paths: ["index.html"], bytes: 900, at: CHANGE.at, state: "back", by: "kim", stateAt: new Date(Date.parse(CHANGE.at) + 60_000).toISOString() };
  const over = { change: { ...CHANGE, state: "applied", by: "ops", stateAt: CHANGE.at }, closed: { how: "applied", at: CHANGE.at, by: "ops" } };
  const back = task({ ...over, kept });
  const facts = folderTaskFacts(back);
  assert.deepEqual([facts.back, facts.kept], [{ files: 4, at: Date.parse(kept.stateAt) }, 0], "a count and a time, and nothing that says files are kept still");
  const card = { folder: facts, closedAt: Date.parse(CHANGE.at) };
  const at = new Date(kept.stateAt).toISOString().slice(11, 16);
  assert.equal(texts(String(endedHtml(card, { now: Date.parse(kept.stateAt) + 60_000 }, true))), "Applied, then put back 1m ago");
  const page = await FOLDER_TASK_DRAW["task-folder-back.operator"]();
  assert.match(main(page), /Done The folder is what it was before the Apply : 4 files of yours were put back, by ops\. It had been applied before that: 12 files, by ops\./);
  assert.match(texts(page), /A person applied its change to the folder[^]*A person had their files put back as they were before the Apply|A person had their files put back as they were before the Apply[^]*A person applied its change to the folder/);
  const viewer = main(await FOLDER_TASK_DRAW["task-folder-back.viewer"]());
  assert.match(viewer, /It was applied, then put back\./);
  assert.ok(!/were kept/.test(viewer), viewer);
  const fleet = { work: makeWorkService({ redis: { get: async () => null, mget: async (...keys) => keys.map(() => null), hgetall: async () => ({}) }, folderTask: async () => back }) };
  const got = await readWorkTool(ITEM, { fleet });
  assert.deepEqual([got.stands.state, got.stands.back, got.says.stands], ["closed", { files: 4, at: Date.parse(kept.stateAt) }, "It is done: a person applied its change, and then had their files put back as they were before it."]);
  const plain = await readWorkTool(ITEM, { fleet: { work: makeWorkService({ redis: { get: async () => null, mget: async (...keys) => keys.map(() => null), hgetall: async () => ({}) }, folderTask: async () => task(over) }) } });
  assert.deepEqual([plain.stands.back, plain.says.stands.includes("put back")], [undefined, false]);
});

test("what was kept is named on the applied page, the first of it, with its size where that is much; copies of an Apply that did not go in are said until their day; and a way back on the page is an Undo, not none", async () => {
  const page = async (name) => main(await FOLDER_TASK_DRAW[`task-folder-${name}.operator`]()).replace(/ ([.,:])/g, "$1");
  assert.match(await page("kept"), /4 files of yours were kept on mini1, until \d+ [A-Z][a-z]+, with the work in them that was not committed: index\.html, img\/hero\.jpg, img\/team\.jpg, run\.sh\./);
  const large = await page("kept-large");
  assert.match(large, /40 files of yours were kept on mini1 \(431 MB\), until/);
  assert.equal((large.match(/IMG_\d+\.tif/g) ?? []).length, 11, "twelve with the first, whose name has nowhere to break");
  assert.match(large, /IMG_4110\.tif, and 28 more\./);
  assert.match(await page("copies"), /It was not applied img\/hero\.jpg could not be written[^]*mini1 copied 3 files \(312 MB\) before the Apply that did not go in\. The copies stay until \d+ [A-Z][a-z]+, in ?\.folder-changes\/\.kept\/ops-15\/0123456789abcdef/);
  // One kept by a release that wrote no names is said as it is, with no empty list.
  const old = main(await drawFolderTask(task({ change: { ...CHANGE, state: "applied" }, closed: { how: "applied", at: CHANGE.at, by: "ops" }, kept: { id: "fedcba9876543210", files: 1, at: CHANGE.at, state: "kept" } }))).replace(/ ([.,:])/g, "$1");
  assert.match(old, /1 file of yours was kept on mini1, until \d+ [A-Z][a-z]+, with the work in it that was not committed\./);
  const banner = (more) => texts(String(doneBannerHtml({ kind: "folder-task-apply", summary: "x", by: "ops", auditSeq: 1, count: 1, done: 1, undo: "Put them back, on this page", ...more })));
  assert.match(banner({ undoElsewhere: true }), / Undo: Put them back, on this page\.$/);
  assert.match(banner({}), / No undo: Put them back, on this page\.$/);
  assert.ok(!/<form/.test(String(doneBannerHtml({ kind: "folder-task-apply", summary: "x", by: "ops", auditSeq: 1, undo: "y", undoElsewhere: true }))), "the act is the page's, never the banner's");
});

test("a card of one that is done says how it ended, and never that it was merged", () => {
  const card = (how) => ({ folder: folderTaskFacts(task({ closed: { how, at: task().at, by: "ops" } })), closedAt: Date.parse(task().at) });
  assert.deepEqual(["applied", "dropped"].map((how) => texts(String(endedHtml(card(how), { now: Date.parse(task().at) }, true)))), ["Applied to its folder now", "Dropped now"]);
  assert.match(texts(String(endedHtml({ pr: { state: "merged" }, closedAt: 0 }, { now: 1 }))), /^merged/);
});

test("the lanes hold a task from its first second, where its own record puts it, and say so where the tasks were not read", async () => {
  const of = async (own, over = {}) => { const { work } = await tasksSnapshot({ list: [], running: [], waiting: [], parked: [], folder: own === null ? null : [{ item: ITEM, task: own }], ...over }); return [work.read, Object.entries(work.lanes).filter(([, l]) => l.count > 0).map(([lane, l]) => [lane, l.refs[0].item])]; };
  const run = { n: 1, state: "asked", at: task().at, by: "ops", on: "folder" };
  assert.deepEqual(await of(task({ run, change: null })), ["whole", [["line", ITEM]]]);
  assert.deepEqual(await of(task()), ["whole", [["review", ITEM]]]);
  assert.deepEqual(await of(task({ run: { ...run, state: "ended", endedAt: task().at, why: "gone" }, change: null })), ["whole", [["you", ITEM]]]);
  assert.deepEqual(await of(task({ change: { ...CHANGE, state: "applied" }, closed: { how: "applied", at: CHANGE.at, by: "ops" } })), ["whole", [["done", ITEM]]]);
  assert.deepEqual(await of(task({ change: { ...CHANGE, state: "applied" }, closed: { how: "applied", at: new Date(Date.parse(CHANGE.at) - 25 * 3_600_000).toISOString(), by: "ops" } })), ["whole", []]);
  assert.deepEqual(await of(null), ["partial", []], "a read that failed is never taken for no task");
  const { work } = await tasksSnapshot({ list: [], running: [], waiting: [], parked: [], folder: [{ item: ITEM, task: task() }] });
  const block = JSON.stringify(work);
  for (const word of PRIVATE) assert.ok(!block.includes(word), `${word}: the lanes are read by every role`);
});

test("dispatch_work answers one by its reference for an agent and the Assistant alike: where it stands, in closed words, and nothing of it", async () => {
  const redis = { get: async () => null, mget: async (...keys) => keys.map(() => null), hgetall: async () => ({}) };
  const fleet = { work: makeWorkService({ redis, folderTask: async (item) => (item === ITEM ? task() : null) }) };
  const tool = CHAT_TOOLS.find((t) => t.name === "dispatch_work");
  for (const got of [await readWorkTool(ITEM, { fleet }), await tool.read({ item: " LOCAL:ops#15 " }, { fleet })]) {
    assert.deepEqual([got.item, got.work, got.stands.state, got.stands.run, got.stands.change, got.says.stands], [ITEM, null, "change", 1, { state: "waiting", blocked: false, partial: false }, "What its run changed waits for a person to apply it to the folder or to drop it."]);
    for (const word of PRIVATE) assert.ok(!JSON.stringify(got).includes(word), word);
  }
  assert.deepEqual(await readWorkTool("local:ops#99", { fleet }), { item: "local:ops#99", work: null, none: true, stands: null, says: { stands: null } });
  const down = { work: makeWorkService({ redis, folderTask: async () => { throw new Error("x"); } }) };
  assert.deepEqual(await readWorkTool(ITEM, { fleet: down }), { item: ITEM, work: null, unread: true });
  assert.match((await readWorkTool("ops-15", { fleet })).refusal, /local:project#15/);
  const copy = agentReadProjection({ work: { none: true, item: ITEM, stands: { ...folderTaskFacts(task()), title: "Shrink" } } });
  assert.ok(!JSON.stringify(copy).includes("Shrink"), "rebuilt, never passed");
});

test("New task on a folder: its name and never its path, what its machine says, one of the skills that may be started, and the count of what would be copied", async () => {
  assert.deepEqual(parsePageQuery("task-new", new URLSearchParams("project=ops&folder=2")).query, { project: "ops", folder: 1 });
  assert.equal(pageQueryString("task-new", { project: "ops", folder: 1 }), "project=ops&folder=2");
  for (const bad of ["0", "x", "/srv/site", "1&folder=2"]) assert.ok(parsePageQuery("task-new", new URLSearchParams(`folder=${bad}`)).refusal, bad);
  const page = await NEW_TASK_DRAW["task-new-folder.operator"]();
  assert.match(page, /data-action="folder-task-create"/);
  assert.match(texts(page), /ops kept here [^]*What happens A task kept here [^]*on a copy of the folder site on mini1, in about a minute [^]*Kept as the next number of ops Done by the skill tidy tidy fix 1 skill of it does not let itself be started from here\. Runs on a copy, from its last commit/);
  assert.match(texts(page), /Copy its uncommitted work in too: 3 changed files/);
  assert.match(page, /name="folder" value="0" data-type="int"/);
  assert.ok(!page.includes("/srv/site") && !/Only open the issue|Let pi start right away/.test(page) && /Draft it, up to/.test(page), "no path, no issue, and a draft where one is wanted");
  const { data } = await newTaskData({ query: "project=ops" });
  assert.ok(!JSON.stringify(data.newTask).includes("/srv/site"), "and none in what the page is drawn from");
  const drafted = (await newTaskData({ query: `draft=${DRAFT.id}`, drafted: { ...DRAFT, project: "ops", member: "/srv/site" } })).data.newTask;
  assert.deepEqual([drafted.drafted.draft.folder, JSON.stringify(drafted).includes("/srv/site")], [{ at: 0, name: "site" }, false], "nor where pi drafts one on it");
  assert.ok(!/name="uncommitted"/.test(await NEW_TASK_DRAW["task-new-folder-clean.operator"]()), "nothing to copy, nothing to tick");
  for (const [state, says] of [["no-repo", /Not a git folder The folder site is not a git folder, so there is nothing to copy/], ["no-commit", /No commit yet/], ["roots", /PI_DISPATCH_RUN_ROOTS/], ["no-skill", /ai-trigger: allow/]]) {
    const no = await NEW_TASK_DRAW[`task-new-folder-${state}.operator`]();
    assert.match(texts(no), says, state);
    assert.ok(!/>Create task</.test(no), `${state}: no button that could not work`);
  }
  const silent = await NEW_TASK_DRAW["task-new-folder-silent.operator"]();
  assert.match(silent, /<input class="input"[^>]* name="flow"|<input[^>]*name="flow"/);
  assert.match(silent, />Create task</);
  assert.ok(!/name="uncommitted"/.test(silent) && /What is not committed there cannot be shown now, so none of it can go along/.test(texts(silent)), "nothing is ticked that nobody can show");
  assert.match(texts(page), /Stays out: \.env holds secrets by its name, current is a symbolic link\. What you changed stays out: config\/local\.php is one git was told not to look at\. The copy has the last committed version, as in every run\./);
  // Where a project has both, its folders are in the list of its repositories, by their place.
  const beside = await NEW_TASK_DRAW["task-new-folder-beside.operator"]();
  assert.match(beside, /data-new-task-go="repository"[^>]*aria-label="Repository or folder">[^]*?<option value="github:acme\/site">acme\/site<\/option><option value="folder:1" selected>the folder site-assets<\/option><option value="folder:2">the folder site-docs/);
  assert.equal(foldersOf({ members: ["github:acme/a", "/srv/a", "relative", "/srv/b/", "gitlab:x/y"] }).map((f) => `${f.at} ${f.name}`).join(), "0 a,1 b");
  assert.ok(!/folder-task-create/.test(await drawNewTask({ query: "project=ops", role: "viewer" })));
});

test("why no run would start is one sentence for each reason, and a machine that said nothing is no reason", () => {
  const said = [["no-repo", {}], ["no-commit", {}], ["ok", { starts: "run-roots" }], ["ok", { starts: "allowance" }], ["ok", { skills: [] }]].map(([git, over]) => folderLookRefusal({ ...LOOK, git, ...over }, { name: "site" }));
  assert.equal(new Set(said).size, 5);
  for (const s of said) assert.ok(typeof s === "string" && !/undefined/.test(s), s);
  assert.deepEqual([folderLookRefusal(LOOK), folderLookRefusal({ error: "host-unavailable" }), folderLookRefusal(LOOK, { flow: "tidy" })], [null, null, null]);
  assert.match(folderLookRefusal(LOOK, { flow: "deploy" }), /does not let itself be started/);
});

test("each way a task stands is said in words of its own, on its card and on its page", async () => {
  const facts = (over) => ({ folder: { ...folderTaskFacts(task()), ...over }, lane: "you", asks: [], waits: [], jobs: [] });
  // How a run ended is one word on its page, its card and in Needs you, and an operator reads why in each.
  const ended = (run, over = {}) => task({ run: { n: 1, state: "ended", at: task().at, by: "ops", on: "folder", jobId: "folder-task-ops-15-1", endedAt: CHANGE.at, ...run }, change: null, said: undefined, ...over });
  for (const [own, title, why] of [
    [ended({ outcome: "completed", reason: "stop", ran: true }), "pi changed nothing", null],
    [ended({ outcome: "completed", reason: "stop", ran: true, unkept: true }), "What pi changed was not kept", null],
    [ended({ outcome: "failed", reason: "worker-abort", ran: true }), "Its run did not finish", "worker-abort"],
    [ended({ outcome: "failed", reason: "from-a-newer-release", ran: true }), "Its run did not finish", "Its run record says from-a-newer-release."],
    [ended({ outcome: "policy", reason: "folder-work-changed" }), "Its run did not start", "folder-work-changed"],
    [ended({ why: "no-host" }), "Its run did not start", FOLDER_WHY_WORDS["no-host"]],
  ]) {
    const card = { ...facts(folderTaskFacts(own)), folder: folderTaskFacts(own), last: { runId: own.run.jobId, reason: own.run.reason } };
    const page = main(await drawFolderTask(own, { records: {} }));
    const row = texts(String(html`${folderNeed(card, { role: "operator" }, null).lead} ${folderNeed(card, { role: "operator" }, null).detail}`));
    assert.ok(page.includes(` ${title} `), page.slice(0, 300));
    assert.deepEqual([folderSaid(card).text, row.startsWith(`${title}.`)], [title, true]);
    const sentence = why === null ? null : (explainReason(why)?.known ? explainReason(why).sentence : why).replaceAll("`", "");
    if (sentence !== null) for (const place of [page, row]) assert.ok(place.replace(/ ([.,:;)])/g, "$1").includes(sentence.slice(0, 60)), `${title}: ${place.slice(0, 400)}`);
    assert.equal(folderNeed(card, { role: "viewer" }, null).detail, null, "the reason is an operator's, as on a run's page");
  }
  assert.deepEqual([{ state: "asked" }, { state: "waiting", undone: true }, { state: "waiting", blocked: true }, { state: "waiting", partial: true }, { state: "waiting" }].map((change) => folderSaid({ ...facts({ state: "change", change }), lane: "review" }).text).length, 5);
  assert.equal(folderNeed(facts({ state: "unchanged", end: "unchanged" }), { role: "viewer" }, "/tasks/x").acts, null);
  const pages = new Set();
  for (const why of Object.keys(FOLDER_WHY_WORDS)) pages.add(main(await drawFolderTask(task({ run: { n: 1, state: "ended", at: task().at, by: "ops", on: "folder", endedAt: CHANGE.at, why }, change: null, said: undefined }), { records: {} })).slice(0, 220));
  assert.equal(pages.size, Object.keys(FOLDER_WHY_WORDS).length);
  assert.equal(folderTaskFacts(task({ run: { ...task().run, unkept: true, changed: undefined }, change: null })).state, "stopped");
  const kept = main(await drawFolderTask(task({ run: { ...task().run, unkept: true, changed: undefined }, change: null })));
  assert.match(kept, /What it changed could not be kept on mini1/);
});

test("the change is shown as text, with what cannot be seen as its number, and what is against it named", async () => {
  const hostile = { change: { ...SEEN.change, files: [{ path: '"><img src=x>', how: "changed", was: 1, now: 2, added: 1, removed: 0, lines: [["add", "<script>alert(1)</script>"]] }] } };
  const page = await drawFolderTask(task({ said: "<b>done</b>" }), { query: "change=1", seen: hostile });
  assert.ok(!/<img src=x>|<script>alert|<b>done/.test(page) && page.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.match(main(await FOLDER_TASK_DRAW["task-folder-misfit.operator"]()), /It does not fit the folder any more 1 file is not as pi found it\. Nothing is written until it fits\./);
  const blocked = await FOLDER_TASK_DRAW["task-folder-blocked.operator"]();
  assert.ok(!/data-action="folder-task-apply"/.test(blocked) && /current<\/span> is a symbolic link/.test(blocked), "what may never be applied has no button for it");
  assert.ok(!/data-action="folder-task/.test(await FOLDER_TASK_DRAW["task-folder-change-read-only.operator"]()));
  for (const state of ["applying", "asked", "working", "applied"]) assert.ok(!/folder-task-(?:apply|drop|again)"/.test(await FOLDER_TASK_DRAW[`task-folder-${state}.operator`]()), state);
});

test("the browser takes a folder to the address by its place, and follows the task it made to its own page, once its words are there", async () => {
  const beside = await NEW_TASK_DRAW["task-new-folder-beside.operator"]();
  const tab = fakeStorage();
  const sent = [];
  let answer = { status: 200, body: { ticket: "t".repeat(43), html: '<button type="button" data-confirm>Create task</button>' } };
  const fetch = async (url, init) => { sent.push([url, JSON.parse(init.body)]); const now = answer; return { status: now.status, ok: now.status === 200, headers: { get: () => null }, json: async () => now.body, text: async () => JSON.stringify(now.body) }; };
  const world = runConsoleScript(CONSOLE_SCRIPT, beside, { url: "/tasks/new?project=both&folder=1", sessionStorage: tab, fetch });
  const form = world.document.querySelector("form[data-new-task]");
  const list = form.querySelector('[data-new-task-go="repository"]');
  const go = (value) => { list.value = value; list.dispatchEvent(new Event("change", { bubbles: true })); return world.location.assigned.at(-1); };
  assert.equal(go("folder:2"), "/tasks/new?project=both&folder=2");
  assert.equal(go("github:acme/site"), "/tasks/new?project=both&repository=github%3Aacme%2Fsite");
  world.type(form.querySelector('[name="title"]'), "Shrink it");
  world.type(form.querySelector('[name="body"]'), "All of them");
  form.querySelector('[name="title"]').dispatchEvent(new Event("input", { bubbles: true }));
  form.querySelector('[name="uncommitted"]').checked = true;
  assert.ok(tab.getItem("pd-new-task"));
  world.submit(form, form.querySelector(".btn--primary"));
  await settle();
  assert.deepEqual(sent[0], ["/api/act/folder-task-create/preview", { project: "both", folder: 0, title: "Shrink it", body: "All of them", flow: "tidy", pauseHours: 1, uncommitted: true }]);
  answer = { status: 200, body: { ok: true, folderTask: ITEM, html: "" } };
  world.document.querySelector("[data-confirm]").dispatchEvent(new Event("click", { bubbles: true }));
  await settle();
  assert.equal(world.location.assigned.at(-1), "/tasks/local%3Aops%2315");
  assert.equal(tab.getItem("pd-new-task"), null, "the words are the task's now");
});

test("a Valkey that does not answer is said for every step, and the hosts asked are the ones that live, by name, and the one that has none", async () => {
  const no = () => Object.assign(new Error("x"), { code: "ETIMEDOUT" });
  const broken = new Proxy({}, { get: (_, name) => (name === "duplicate" ? () => { throw no(); } : async () => { throw no(); }) });
  const service = makeFolderTaskService({ redis: broken });
  for (const got of [await service.read(ITEM), await service.sameAs({ folder: "/a", title: "t" }), await service.again(ITEM, 1, {}), await service.apply(ITEM, {}), await service.drop(ITEM, "ops")]) assert.ok(got.unreadable, JSON.stringify(got));
  await assert.rejects(service.rows());
  assert.deepEqual(await service.look("/srv/site"), { error: "host-unavailable" });
  assert.deepEqual(await service.change({ change: null }), { error: "missing" });
  void NEW_TASK_MANY;
});
