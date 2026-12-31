import assert from "node:assert/strict";
import { test } from "node:test";
import { goalSaid } from "../src/console/goal-said.mjs";
import { pagePanels } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { GOAL_DRAFT, GOAL_DRAFTED, GOAL_DRAFT_ID, GOAL_DRAW, GOAL_PROJECTS, GOAL_TRIGGERS, roadmapRead } from "./helpers/goal-goldens.mjs";
import { NEW_TASK_GOALS, drawNewTask, newTaskData } from "./helpers/new-task-goldens.mjs";
import { Event, fakeStorage, runConsoleScript } from "./helpers/script-dom.mjs";

// The form of a goal, as several tasks (issue #1707, REQ-NEW-TASK, INT-PLAN-DRAFTS): what it says of the tasks as they stand, in one function for the page and
// for the browser, and pi's draft in it, which never costs a person a word of their own.

const S = { room: 2, now: 3, limit: 5, today: "2026-11-07", drive: false, labels: ["pi:fix"], review: false };
const T = (title, needs = [], days, repo = "acme/api") => ({ title, repo, needs, days });
const FOUR = [T("Keep a schedule", [], 3), T("Mail it", [], 2), T("Run what is due", [1, 2], 3), T("Say how", [3], 1, "acme/api-docs")];

test("the order follows from what needs what, and its end from the days pi guessed: left over, just in time, late, past, or a day alone where one has no guess", () => {
  const { order, rows } = goalSaid(S, FOUR, "2026-11-20");
  assert.deepEqual(order.columns.map((c) => c.map((x) => x.n)), [[1, 2], [3], [4]]);
  assert.deepEqual(rows.map((r) => [r.lane, r.small]), [["Now", "acme/api"], ["Now", "acme/api"], ["Next", "acme/api, after 1 and 2"], ["Next", "acme/api-docs, after 3"]]);
  // The longest way through is 3 + 3 + 1 days; the two that go side by side are not added up.
  const end = (by, tasks = FOUR) => goalSaid(S, tasks, by).order.end;
  assert.deepEqual([end("2026-11-20").say, end("2026-11-20").late], ["6 days left over", false]);
  assert.deepEqual([end("2026-11-14").say, end("2026-11-14").late], ["just in time", false]);
  assert.deepEqual([end("2026-11-13").say, end("2026-11-13").late], ["1 day late", true]);
  assert.deepEqual([end("2026-11-06").say, end("2026-11-06").late], ["1 day ago", true]);
  const unknown = FOUR.map((t, i) => (i === 1 ? { ...t, days: undefined } : t));
  assert.deepEqual([end("2026-11-20", unknown).say, end("2026-11-08", unknown).late], ["13 days from now", false], "a sum with a hole says nothing");
  assert.deepEqual([end("2020-01-01").day, end("2026-11-20").day, end("2027-01-15").day, end("2028-01-15").day], ["1 Jan 2020", "20 Nov", "15 Jan", "15 Jan 2028"], "with its year where the day alone would mislead");
  assert.equal(goalSaid(S, FOUR, "").order.end, null);
  for (const few of [[T("One")], [T("One"), T(" ")]]) assert.equal(goalSaid(S, few, "2026-11-20").order, null, "nothing to draw with fewer than two titles");
});

test("what happens says who starts, how many go into Now, what it may cost and who merges, and never a thing that is not known", () => {
  const steps = (over, tasks = FOUR) => goalSaid({ ...S, ...over }, tasks, "").steps.map((s) => [s.title, s.small]);
  assert.deepEqual(steps({}), [["4 issues open", "3 in acme/api, 1 in acme/api-docs"], ["1 and 2 go into Now", "3 and 4 follow by themselves"], ["You start each one", "with Start it, on its page"], ["A pull request, then your merge", null]]);
  assert.deepEqual(steps({ drive: true, most: 2_000_000, review: true, merge: "gate" }).slice(2), [["pi starts 1 and 2", "by itself, up to $8.00 in all"], ["A review, then pi may merge it", null]]);
  assert.equal(steps({ drive: true })[2][1], "by itself, with no limit in dollars");
  assert.deepEqual(steps({ room: 0, now: 5 })[1], ["All go into Next", "Now is full: it holds 5 of its 5"]);
  assert.deepEqual(steps({ room: 5, now: undefined })[1], ["1, 2, 3 and 4 go into Now", "how full it is is not known"]);
  assert.deepEqual(steps({ labels: undefined }).slice(2), [["Nothing starts", "no automation here starts on a label"]]);
  assert.deepEqual([goalSaid(S, [T("One")], "").create, goalSaid({ ...S, drive: true }, FOUR, "").create, goalSaid(S, [T("One")], "").texts], ["Create 1 issue", "Create 4 issues and start", "Read its text"]);
});

const AT = `/tasks/new?goal=1&project=api&draft=${GOAL_DRAFT_ID}`;
const open = (page, url, opts = {}) => runConsoleScript(CONSOLE_SCRIPT, page, { url, ...opts });
const draw = (query, more = {}) => drawNewTask({ query, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS, roadmap: roadmapRead(), goals: NEW_TASK_GOALS, ...more });
const form = (w) => w.document.querySelector("form[data-goal]");
const field = (w, name) => form(w).querySelector(`[name="${name}"]`);
const typed = (w, name, value) => { w.type(field(w, name), value); field(w, name).dispatchEvent(new Event("input", { bubbles: true })); };
const click = (w, el) => el.dispatchEvent(new Event("click", { bubbles: true }));
const titles = (w) => w.document.querySelectorAll("li[data-goal-task]").filter((li) => !li.hidden).map((li) => li.querySelector(`[name="title${li.getAttribute("data-goal-task")}"]`).value);
const panelOf = (page) => /<section id="p-wntc-drafts" data-panel>([^]*?)<\/section>/.exec(page)[1];
const settle = async (n = 4) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };

test("the page and the browser say the same of the same tasks: the script's first look at a drawn form changes no word", async () => {
  for (const state of ["task-new-goal", "plan-draft-done", "plan-draft-late", "task-new-goal-drive", "task-new-goal-full"]) {
    const page = await GOAL_DRAW[`${state}.operator`]();
    const w = open(page, AT);
    const drawn = runConsoleScript("", page, { url: AT });
    const said = (x) => ["[data-goal-steps]", "[data-goal-count]", "[data-goal-create]", "[data-goal-order]"].map((q) => x.document.querySelector(q)?.textContent.replace(/\s+/g, " ").trim());
    assert.deepEqual(said(w), said(drawn), state);
  }
});

test("pi's tasks fill the form: each with its text, its repository, its needs and its days, and the person reads them before anything is made", async () => {
  const w = open(await GOAL_DRAW["plan-draft-done.operator"](), AT, { sessionStorage: fakeStorage() });
  assert.deepEqual(titles(w), GOAL_DRAFTED.tasks.map((t) => t.title));
  assert.deepEqual([field(w, "text1").value, field(w, "repository4").value, field(w, "needs3-1").checked, field(w, "needs3-2").checked, field(w, "needs4-1").checked], [GOAL_DRAFTED.tasks[0].text, "github:acme/api-docs", true, true, false]);
  assert.equal(field(w, "goal").value, GOAL_DRAFTED.goal);
  assert.equal(w.document.querySelector("[data-goal-mine]").hidden, true, "nothing was written before, so nothing is put by");
  const hostile = await draw(`goal=1&project=api&draft=${GOAL_DRAFT_ID}`, { drafted: { ...GOAL_DRAFTED, tasks: [{ title: '"><img src=x>', member: "github:acme/api", needs: [], text: "</textarea><script>x</script>" }] } });
  assert.ok(!/<img src=x|<script>x/.test(hostile) && hostile.includes("&lt;/textarea&gt;&lt;script&gt;"));
  const marked = await GOAL_DRAW["plan-draft-marked.operator"]();
  assert.match(marked, /Closes #512/);
  assert.match(marked, /@mona[^]*GitHub tells/);
});

test("tasks a person wrote before pi's came are put by and come back whole with Put mine back, also after the page is read again", async () => {
  const tab = fakeStorage();
  const before = open(await draw("goal=1&project=api&tasks=2"), "/tasks/new?goal=1&project=api&tasks=2", { sessionStorage: tab });
  typed(before, "goal", "My goal");
  typed(before, "title1", "Mine first");
  typed(before, "text1", "In my words");
  typed(before, "title2", "Mine second");
  field(before, "needs2-1").checked = true;
  field(before, "needs2-1").dispatchEvent(new Event("input", { bubbles: true }));
  const done = await GOAL_DRAW["plan-draft-done.operator"]();
  open(done, AT, { sessionStorage: tab });
  const w = open(done, AT, { sessionStorage: tab });
  assert.deepEqual(titles(w), GOAL_DRAFTED.tasks.map((t) => t.title));
  const mine = w.document.querySelector("[data-goal-mine]");
  assert.equal(mine.hidden, false);
  click(w, mine.querySelector('[data-goal-op="back"]'));
  assert.deepEqual([titles(w), field(w, "text1").value, field(w, "needs2-1").checked, mine.hidden], [["Mine first", "Mine second"], "In my words", true, true]);
  // What was changed on pi's tasks is kept too, for the same draft alone.
  typed(w, "title1", "Mine, changed");
  assert.equal(titles(open(done, AT, { sessionStorage: tab }))[0], "Mine, changed");
  assert.deepEqual(titles(open(await draw("goal=1&project=api"), "/tasks/new?goal=1&project=api", { sessionStorage: fakeStorage() })), [""]);
});

test("a goal's words are the person's who wrote them: gone after a sign-out, and never shown to another who signs in on the tab", async () => {
  const page = await draw("goal=1&project=api"), at = "/tasks/new?goal=1&project=api";
  const tab = fakeStorage();
  const w = open(page, at, { sessionStorage: tab });
  typed(w, "goal", "My goal");
  typed(w, "title1", "Mine");
  const kept = tab.getItem("pd-goal");
  assert.deepEqual([JSON.parse(kept).person, titles(open(page, at, { sessionStorage: tab }))], ["ops.operator", ["Mine"]]);
  w.document.getElementById("logout").click();
  assert.ok(tab.getItem("pd-goal"), "not before the console says so");
  await w.fetch.open("/logout").answer(200, { ok: true });
  assert.equal(tab.getItem("pd-goal"), null);
  for (const person of ["someone.operator", undefined]) {
    tab.setItem("pd-goal", JSON.stringify({ ...JSON.parse(kept), person }));
    const other = open(page, at, { sessionStorage: tab });
    assert.deepEqual([field(other, "goal").value, titles(other), tab.getItem("pd-goal")], ["", [""], null], String(person));
  }
});

test("a draft that arrives opens by itself only where nothing was written meanwhile; else it waits for a press, and the words stay", async () => {
  const running = await GOAL_DRAW["plan-draft-running.operator"](), done = await GOAL_DRAW["plan-draft-done.operator"]();
  const arrives = async (w) => { w.streams[0].emit("panel", { id: "p-wntc-drafts", html: panelOf(done) }); await settle(); };
  assert.ok(/data-goal-ready/.test(panelOf(done)) && !/<textarea|<input class/.test(panelOf(running)), "the stream draws the panel alone, never the form it stands over");
  const quiet = open(running, AT, { sessionStorage: fakeStorage() });
  await arrives(quiet);
  assert.equal(quiet.location.reloads, 1);
  const busy = open(running, AT, { sessionStorage: fakeStorage() });
  typed(busy, "title1", "Mine");
  await arrives(busy);
  assert.deepEqual([busy.location.reloads, titles(busy)[0]], [0, "Mine"]);
  assert.ok(busy.document.querySelectorAll("[data-goal-use]").length > 0, "the way to pi's tasks is there");
});

test("another project picked while pi is at it keeps the draft named, with its Stop, and takes the goal along", async () => {
  const tab = fakeStorage();
  const w = open(await GOAL_DRAW["plan-draft-running.operator"](), AT, { sessionStorage: tab });
  typed(w, "goal", "Said better");
  const list = w.document.querySelector('[data-goal-go="project"]');
  list.value = "billing";
  list.dispatchEvent(new Event("change", { bubbles: true }));
  assert.deepEqual(w.location.assigned, [`/tasks/new?goal=1&project=billing&draft=${GOAL_DRAFT_ID}`]);
  assert.equal(JSON.parse(tab.getItem("pd-goal")).goal, "Said better");
  const there = await GOAL_DRAW["plan-draft-elsewhere.operator"]();
  assert.match(there, /pi is drafting its tasks for api/);
  assert.match(there, /data-action="plan-draft-stop"/);
});

test("the draft is an operator's on a console that takes changes: no viewer, no agent and no read-only console reads or asks for one", async () => {
  const query = `goal=1&project=api&draft=${GOAL_DRAFT_ID}`;
  for (const over of [{ role: "viewer" }, { readOnly: true }]) assert.ok(!/wgn-ask|plan-draft/.test(await draw(query, { drafted: GOAL_DRAFT, ...over })), JSON.stringify(over));
  for (const role of ["viewer", "agent"]) assert.equal((await newTaskData({ query, drafted: GOAL_DRAFT, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS, who: { role, readOnly: false, live: true } })).data.goal, undefined, role);
  const { query: q, data } = await newTaskData({ query, drafted: GOAL_DRAFT, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS, roadmap: roadmapRead(), who: { live: true, readOnly: false } });
  const panel = (await pagePanels("task-new", { query: q, session: { name: "ops", role: "operator" }, data, readOnly: false })).find((p) => p.id === "p-wntc-drafts");
  assert.ok((await draw(query, { drafted: GOAL_DRAFT })).includes(panel.html), "the stream draws what the page drew");
});
