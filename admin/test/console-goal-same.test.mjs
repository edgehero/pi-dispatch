// A task of a goal that looks like one there is (issue #1698, `REQ-SAME-TASK`, the WorkGoalTasksCalm card's `p-wgn-same`): the lines the server draws for one, what its
// preview says and keeps, and what the page's script asks and when. What is found is stood in: it has tests of its own (same-task-view.test.mjs).
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CAME_BACK_DONE } from "@edgehero/pi-dispatch/came-back";
import { triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { doneWhenPlace, issueLinesOf } from "@edgehero/pi-dispatch/finish-line";
import { planOf } from "@edgehero/pi-dispatch/goal-plan";
import { GOAL_ACTIONS, GOAL_WRITE_RULES } from "../src/console/goal-actions.mjs";
import { goalSaid } from "../src/console/goal-said.mjs";
import { GOAL_SAME_WORDS, goalBackAnswer, goalSameAnswer, goalUseAnswer } from "../src/console/panels/same-tasks.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { makeSameTaskService, sameQuestionOf } from "../src/same-task-view.mjs";
import { GOAL_DRAW, GOAL_PROJECTS, GOAL_TRIGGERS, roadmapRead } from "./helpers/goal-goldens.mjs";
import { drawNewTask, goalSameFound } from "./helpers/new-task-goldens.mjs";
import { Event, fakeStorage, fakeTimers, runConsoleScript } from "./helpers/script-dom.mjs";
import { TASKS_NOW } from "./helpers/task-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const DAY = 86_400_000;
const API = "github:acme/api";
const found = (over = {}) => ({ ref: `${API}#142`, item: `${API}#142`, title: "Mail when a report is ready", state: "open", known: true, both: { files: [], words: ["mail", "link"], score: 4 }, ...over });
const FIXED = found({ ref: `${API}#97`, item: `${API}#97`, title: "Exports that run twice", state: "fixed", at: TASKS_NOW - 60 * DAY, pr: 101, both: { files: ["src/due.mjs"], words: ["hour", "exports"], score: 3 } });
const answer = (rows, more = {}) => goalSameAnswer({ rows, unread: [], azure: false, left: 0, ...more }, { now: TASKS_NOW, member: API });

// ---- the server's lines ----------------------------------------------------------------------------------------------------------

test("each line names the task it is about by a number the page puts in, and offers one thing: an open one of its own repository takes its place, a fixed one came back", () => {
  const { rows, note } = answer([found(), FIXED, found({ ref: "github:acme/api-docs#9", item: "github:acme/api-docs#9", both: { files: [], words: [], title: true, score: 100 } }), found({ state: "not-planned", by: "sam" })]);
  assert.equal(note, null);
  assert.deepEqual(rows.map((r) => [r.ref, r.score, r.open]), [[`${API}#142`, 4, true], [`${API}#97`, 3, false], ["github:acme/api-docs#9", 100, true], [`${API}#142`, 4, false]]);
  const [open, fixed, other, closed] = rows.map((r) => r.html);
  assert.match(open, /api#142, open\. Task <span data-goal-no><\/span> says mail and link too\.<\/small>/);
  assert.match(open, /<button type="button" class="btn btn--sm" data-goal-use="github:acme\/api#142">.*Use api#142<\/button>/);
  assert.match(fixed, /fixed 2 months ago in pull request #101\. Task <span data-goal-no><\/span> names src\/due\.mjs too\./);
  assert.match(fixed, /data-goal-back="\{&quot;ref&quot;:&quot;github:acme\/api#97&quot;/);
  assert.ok(!/data-goal-use|data-goal-back|type="submit"/.test(other) && /Open it/.test(other), "one of another repository cannot take the task's place: it is only led to");
  assert.match(other, /Task <span data-goal-no><\/span> has the same title\./);
  assert.ok(!/data-goal-use|data-goal-back/.test(closed));
  assert.match(answer([found({ title: "<b>x</b>" })]).rows[0].html, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(answer([], { unread: [{ member: API, why: "no-host" }] }).note, /GitHub could not be asked/);
  assert.deepEqual(goalSameAnswer(null, { member: API }), { rows: [], note: null });
});

test("once chosen its line says where the task goes, or how often it came back", () => {
  assert.match(goalUseAnswer(`${API}#142`).rows[0].html, /<b data-goal-called><\/b><small>Task <span data-goal-no><\/span> goes to api#142 as a comment, and no issue opens for it\.<\/small><\/span><button type="button" class="btn btn--sm" data-goal-new>Make it new<\/button>/);
  const tried = (n) => Array.from({ length: n }, (_, i) => ({ ref: `${API}#${i + 1}`, title: "T", at: TASKS_NOW - (9 - i) * DAY, pr: 50 + i }));
  assert.match(goalBackAnswer(tried(1), { now: TASKS_NOW }).rows[0].html, /<\/span> came back once since \d+ \w+\. What was tried goes along\.<\/small>.*data-goal-new>Make it without/);
  assert.match(goalBackAnswer(tried(2), { now: TASKS_NOW }).rows[0].html, /came back twice since .* What was tried goes along, and pi looks for the cause first\./);
});

test("a question about a task of a goal names its repository, and the forge is asked for that one alone", async () => {
  const base = { project: "api", repository: API, title: "Mail a link", body: "One mail" };
  assert.equal(sameQuestionOf({ ...base, goal: true }).goal, true);
  assert.equal(sameQuestionOf({ project: "api", repository: API, goal: true, use: `${API}#142` }).use, `${API}#142`);
  for (const bad of [{ project: "api", goal: true }, { ...base, use: `${API}#142` }, { ...base, goal: "yes" }, { ...base, goal: true, use: "142" }, { ...base, goal: true, use: `${API}#142`, back: { ref: `${API}#97`, title: "T" } }]) assert.match(sameQuestionOf(bad).refusal, /Nothing was looked for/, JSON.stringify(bad));
  const asked = [];
  const service = makeSameTaskService({ redis: { mget: async (...keys) => keys.map(() => null), zrevrange: async () => [] }, folderTasks: null, asks: { ask: async (q) => { asked.push(q.members); return { found: [], unread: [] }; } } });
  const project = { id: "api", members: [API, "github:acme/api-docs", "gitlab:acme/ui"] };
  const words = { project, repository: "github:acme/api-docs", title: "Document the scheduled exports", body: "One page about schedules and mail", forge: true };
  await service.look({ ...words, goal: true });
  await service.look(words);
  assert.deepEqual(asked, [["github:acme/api-docs"], ["github:acme/api-docs", API, "gitlab:acme/ui"]]);
});

// ---- the preview -----------------------------------------------------------------------------------------------------------------

const create = GOAL_ACTIONS.find((a) => a.name === "plan-create");
const COMMENTS = { name: "Answer", on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, maxCostUsd: "2.00" } };
/** An action's world: what a plan would be kept as, over tasks this deployment knows. */
function world({ known = [found()], tried = null, pictures = null, triggers = GOAL_TRIGGERS, read = roadmapRead(), projects = GOAL_PROJECTS } = {}) {
  const triggersPath = join(tempDir("goal-same-"), "triggers.json");
  const text = JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers });
  writeFileSync(triggersPath, text);
  const kept = [];
  return { kept, ctx: { now: () => TASKS_NOW, session: { name: "ops", role: "operator" }, fs: { readFileSync: () => text }, a: {
    env: {}, paths: { triggersPath, projectsFile: "/projects.json" }, rm: { readProjects: () => ({ projects }) },
    roadmap: { read: async () => read, plan: async () => ({ none: true }), addPlan: async (project, plan) => { kept.push(plan); return { outcome: "added", plan }; } },
    sameTasks: { named: async (_p, items) => { if (known === null) throw new Error("away"); return known.filter((k) => items.includes(k.item)); }, cameBack: async (_p, one) => (tried === "away" ? { error: "away" } : tried === "none" ? null : { tried: [...(tried ?? []), { at: null, ...one }] }) },
    taskPictures: pictures,
  } } };
}
const BACK = { ref: `${API}#97`, title: "Exports that run twice", at: TASKS_NOW - 60 * DAY, pr: 101, change: "Lock the schedule" };
const body = (over = {}) => ({ project: "api", goal: "A customer gets a scheduled export by mail.", title1: "Mail a link when an export is done", repository1: API, text1: "One mail, a link for 7 days.", title2: "Run the exports that are due", repository2: API, text2: "Every hour.\n\nDone when\n- One that is due runs.", "needs2-1": true, ...over });

test("a task that an issue takes the place of opens none: the preview says where its words go, the plan keeps it, and the button counts it apart", async () => {
  const w = world();
  const p = await create.preview(body({ use1: `${API}#142`, same: [`${API}#142`, `${API}#160`] }), w.ctx);
  assert.equal(p.refusal, undefined);
  assert.deepEqual(p.summary.slice(0, 5), ["Create 1 issue and 1 comment in api, and place them", '"A customer gets a scheduled export by mail."', "Opens 1 issue in acme/api, in this order, with pi-dispatch's own GitHub account", "Task 1 goes to api#142, Mail when a report is ready, as a comment with pi-dispatch's own GitHub account: no issue opens for it, and nothing starts from the comment", p.summary[4]]);
  assert.ok(p.summary.includes("Nearly the same and open: api#160"), "one that was used is no second one");
  assert.match(String(p.diff), /1\. Mail a link when an export is done \(api#142, as a comment\)/);
  assert.equal(GOAL_WRITE_RULES["plan-create"].confirmLabel(p), "Create 1 issue and 1 comment");
  assert.equal(GOAL_WRITE_RULES["plan-create"].done(p), "Asked the machine that keeps api's roadmap to make 1 issue and 1 comment and place them");
  assert.equal((await create.apply({ payload: p.payload }, w.ctx)).ok, true);
  const plan = planOf(JSON.stringify(w.kept[0]));
  assert.deepEqual(plan.tasks.map((t) => [t.use, t.needs]), [[`${API}#142`, []], [undefined, [1]]]);
  const all = await create.preview(body({ use1: `${API}#142`, use2: `${API}#160` }), w.ctx);
  assert.ok(all.summary.includes("Opens no issue: each task goes to one that is there"));
  assert.equal(GOAL_WRITE_RULES["plan-create"].confirmLabel(all), "Create 2 comments");
});

test("a used issue is refused where it could not take the place, before anything is kept", async () => {
  const refused = async (over, more) => (await create.preview(body(over), world(more).ctx)).refusal;
  assert.match(await refused({ use1: "github:acme/api-docs#9" }), /the issue for task 1 is not one of acme\/api/);
  assert.match(await refused({ use1: "github:evil/x#9" }), /is not one of acme\/api/);
  assert.match(await refused({ use1: `${API}#142`, use2: `${API}#142` }), /one issue takes the place of Task 2 and of task 1/);
  assert.match(await refused({ use1: `${API}#142`, back1: BACK }), /not both/);
  assert.match(await refused({ use1: `${API}#142` }, { known: [found({ state: "closed" })] }), /api#142 is closed since/);
  assert.match(await refused({ use1: `${API}#142` }, { known: null }), /Valkey did not answer/);
  assert.match(await refused({ use1: `${API}#142`, text1: "Ask @pi to do it" }, { triggers: [...GOAL_TRIGGERS, COMMENTS] }), /the words of task 1 hold @pi, which starts Answer/);
  assert.equal(await refused({ text1: "Ask @pi to do it" }, { triggers: [...GOAL_TRIGGERS, COMMENTS] }), undefined, "a new issue is no comment");
});

test("one that came back has what was tried over its Done when, as links alone, and says so; a third time under real starts says how to hold it back", async () => {
  const w = world();
  const p = await create.preview(body({ back2: BACK }), w.ctx);
  assert.ok(p.summary.includes("Task 2 came back once since 1 Nov: api#97 goes along as a link, and pi reads first what was changed then") || p.summary.some((l) => /^Task 2 came back once since \d+ \w+: api#97 goes along as a link/.test(l)), p.summary.join("\n"));
  const { tasks } = p.payload.plan;
  assert.match(tasks[1].text, /^Every hour\.\n\n## It came back\n\nThis was solved before.*\n\n- #97, closed on [^\n]+ with pull request #101\n\nDone when\n- One that is due runs\.$/s);
  assert.ok(!/run twice|Lock the schedule/.test(tasks[1].text), "no title of an old one is in a text a model reads");
  assert.deepEqual(tasks[1].back.map((t) => t.ref), [`${API}#97`]);
  const earlier = [1, 2].map((n) => ({ ref: `${API}#${n}`, title: "T", at: TASKS_NOW - 90 * DAY, pr: 10 + n }));
  const drive = { read: roadmapRead({ real: { on: true, by: "ops", at: new Date(TASKS_NOW).toISOString() } }), projects: GOAL_PROJECTS.map((x) => (x.id === "api" ? { ...x, roadmap: { ...x.roadmap, mode: "drive" } } : x)) };
  const third = await create.preview(body({ back2: BACK }), world({ tried: earlier, ...drive }).ctx);
  assert.ok(third.summary.includes("Task 2 came back 3 times, and drive starts it as the others: to have the issue alone, take it out and make it as one task"), third.summary.join("\n"));
  assert.ok(!(await create.preview(body({ back2: BACK }), world({ tried: earlier }).ctx)).summary.some((l) => /drive starts it as the others/.test(l)));
  assert.match((await create.preview(body({ back2: BACK }), world({ tried: "none" }).ctx)).refusal, /^Task 2: the task that came back is of no repository/);
  assert.equal((await create.preview(body({ back2: BACK }), world({ tried: "away" }).ctx)).status, 503);
  assert.match((await create.preview(body({ back2: BACK, text2: "x".repeat(3_990) }), w.ctx)).refusal, /Task 2's text with what was tried must be at most 4000 characters/);
});

test("the form's own words count a used one apart, on the server and in the browser alike", () => {
  const S = { room: 2, now: 3, limit: 5, today: "2026-10-31", labels: ["pi:fix"] };
  const T = (title, use = "", repo = "acme/api") => ({ title, repo, needs: [], days: null, use });
  const say = (...tasks) => { const s = goalSaid(S, tasks, ""); return [s.steps[0].title, s.steps[0].small, s.create, s.rows.map((r) => r.small)]; };
  assert.deepEqual(say(T("a"), T("b", "api#142"), T("c")), ["2 issues open", "in acme/api, 1 goes to api#142", "Create 2 issues, use 1", ["acme/api", "goes to api#142", "acme/api"]]);
  assert.deepEqual(say(T("a", "api#142")), ["No new issue opens", "it goes to api#142", "Use 1 issue", ["goes to api#142"]]);
  assert.deepEqual(say(T("a", "api#1"), T("b", "api#2")), ["No new issue opens", "2 go to issues you have", "Use 2 issues", ["goes to api#1", "goes to api#2"]]);
  assert.deepEqual(say(T("a"), T("b")).slice(0, 3), ["2 issues open", "in acme/api", "Create 2 issues"]);
});

// ---- the page's script -----------------------------------------------------------------------------------------------------------

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const row = (ref, over = {}) => found({ ref, item: ref, ...over });
/** The goal's form in a tab; `rows(body)` what is found for a task's words, `null` where the console says nothing. */
async function open({ tasks = 3, rows = () => [], storage = fakeStorage(), refuse = () => null, away = false } = {}) {
  const query = `goal=1&project=api&tasks=${tasks}`;
  const page = await drawNewTask({ query, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS, roadmap: roadmapRead() });
  const looks = [], sent = [], timers = fakeTimers();
  const fetchFn = async (path, init) => {
    const asked = JSON.parse(init?.body ?? "null");
    const is = (status, json) => ({ status, ok: status === 200, json: async () => json, headers: { get: () => null } });
    if (path !== "/api/same-tasks") { sent.push(asked); return is(200, { ticket: "t", title: "Previewing", html: "" }); }
    looks.push({ ...asked, signal: init.signal });
    const no = refuse(asked);
    if (no !== null) return is(no, { error: "no" });
    if (asked.use !== undefined) return is(200, goalUseAnswer(asked.use));
    if (asked.back !== undefined) return is(200, goalBackAnswer([asked.back], { now: TASKS_NOW }));
    return is(200, answer(await rows(asked), away && asked.forge ? { unread: [{ member: asked.repository, why: "away" }] } : {}));
  };
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: `/tasks/new?${query}`, sessionStorage: storage, timers, fetch: fetchFn });
  const { document } = w;
  const form = document.querySelector("form[data-goal]");
  const part = document.querySelector("[data-goal-same]");
  const p = {
    w, document, looks, storage, part, form, timers,
    field: (name) => form.querySelector(`[name="${name}"]`),
    async type(name, value) { w.type(p.field(name), value); p.field(name).dispatchEvent(new Event("input", { bubbles: true })); await settle(); },
    async after(ms) { timers.tick(ms); for (let i = 0; i < 12; i += 1) await settle(); },
    async press(el) { el.focus(); el.dispatchEvent(new Event("click", { bubbles: true })); for (let i = 0; i < 6; i += 1) await settle(); },
    op: (n, op) => p.press(document.querySelector(`li[data-goal-task="${n}"] [data-goal-op="${op}"]`)),
    lines: () => (part.hidden ? null : part.querySelectorAll("li").map((li) => li.querySelector("small").textContent)),
    head: () => part.querySelector("h2").textContent,
    button: (words) => part.querySelectorAll("button").find((b) => b.textContent.trim() === words),
    async send() { w.submit(form, form.querySelector("[data-enter]")); for (let i = 0; i < 6; i += 1) await settle(); return sent.at(-1); },
  };
  return p;
}
const THREE = { "Mail a link": [row(`${API}#142`)], "Run the exports": [FIXED], "Document it": [] };
const threeRows = ({ title }) => THREE[title] ?? [];
async function filled(more = {}) {
  const p = await open({ rows: threeRows, ...more });
  for (const [i, title] of Object.keys(THREE).entries()) await p.type(`title${i + 1}`, title);
  await p.after(500);
  return p;
}

test("each task is looked at once for the words it has, here first and then with the forge of its own repository, and a changed one alone again", async () => {
  const p = await filled();
  assert.deepEqual(p.looks.map((l) => [l.title, l.forge, l.repository, l.goal]), [["Mail a link", false, API, true], ["Run the exports", false, API, true], ["Document it", false, API, true], ["Mail a link", true, API, true], ["Run the exports", true, API, true], ["Document it", true, API, true]]);
  assert.equal(p.head(), GOAL_SAME_WORDS.some);
  assert.deepEqual(p.lines(), ["api#142, open. Task 1 says mail and link too.", "api#97, fixed 2 months ago in pull request #101. Task 2 names src/due.mjs too."]);
  assert.equal(p.part.querySelector("[data-goal-same-note]").textContent, GOAL_SAME_WORDS.used);
  // The words of one change: that one alone is asked again. One that moves asks nobody, and its line has its new number.
  const before = p.looks.length;
  await p.type("title3", "Document the exports");
  await p.after(500);
  assert.deepEqual(p.looks.slice(before).map((l) => [l.title, l.forge]), [["Document the exports", false], ["Document the exports", true]]);
  const then = p.looks.length;
  await p.op(1, "down");
  await p.after(0);
  assert.equal(p.looks.length, then);
  assert.deepEqual(p.lines(), ["api#97, fixed 2 months ago in pull request #101. Task 1 names src/due.mjs too.", "api#142, open. Task 2 says mail and link too."]);
});

test("with nothing written it asks nothing, and with nothing found the part is not there", async () => {
  const p = await open();
  await p.after(2_000);
  assert.deepEqual([p.looks.length, p.part.hidden], [0, true]);
  await p.type("title1", "Something new");
  await p.after(499);
  assert.equal(p.looks.length, 0);
  await p.after(1);
  assert.deepEqual([p.looks.length, p.part.hidden], [2, true]);
});

test("Use takes the task's place: its row and the count say so, the form sends it, and Make it new gives it back without asking again", async () => {
  const p = await filled();
  assert.deepEqual((await p.send()).same, [`${API}#142`], "the open ones it shows go along for the preview");
  await p.press(p.button("Use api#142"));
  assert.deepEqual([p.lines()[0], p.part.querySelector("li b").textContent, p.head()], ["Task 1 goes to api#142 as a comment, and no issue opens for it.", "Mail a link", GOAL_SAME_WORDS.one]);
  assert.equal(p.document.activeElement.tagName, "H2", "its button went: the head of the part has the focus, and no other button");
  assert.equal(p.document.querySelector('li[data-goal-task="1"] [data-goal-small]').textContent, "goes to api#142");
  assert.equal(p.document.querySelector("[data-goal-create]").textContent, "Create 2 issues, use 1");
  const sent = await p.send();
  assert.deepEqual([sent.use1, sent.use2, sent.back1, sent.same, sent.title1], [`${API}#142`, undefined, undefined, undefined, "Mail a link"]);
  // Its title follows what is typed, and its choice the task as it moves and as the tab is read again.
  await p.type("title1", "Mail the link");
  assert.equal(p.part.querySelector("li b").textContent, "Mail the link");
  await p.op(1, "down");
  assert.deepEqual([(await p.send()).use2, (await p.send()).use1, p.lines()[0]], [`${API}#142`, undefined, "Task 2 goes to api#142 as a comment, and no issue opens for it."]);
  const again = await open({ rows: threeRows, storage: p.storage });
  await again.after(0);
  assert.equal((await again.send()).use2, `${API}#142`);
  await p.type("title2", "Mail a link");
  const before = p.looks.length;
  await p.press(p.button(GOAL_SAME_WORDS.makeNew));
  assert.deepEqual([p.looks.length, (await p.send()).use2, p.button("Use api#142") !== undefined], [before, undefined, true]);
});

test("It came back takes what was tried along with one line under the text's Done when, and Make it without takes both away", async () => {
  const p = await filled();
  await p.type("text2", "Every hour.\n\nDone when\n- One that is due runs.\n\nNot the old ones.");
  await p.after(500);
  await p.press(p.button("It came back"));
  assert.equal(p.field("text2").value, `Every hour.\n\nDone when\n- One that is due runs.\n- ${CAME_BACK_DONE}\n\nNot the old ones.`);
  assert.match(p.lines()[0], /^Task 2 came back once since \d+ \w+\. What was tried goes along\.$/);
  const { back2, use2 } = await p.send();
  assert.deepEqual([back2, use2], [{ ref: `${API}#97`, title: "Exports that run twice", at: FIXED.at, pr: 101 }, undefined]);
  await p.press(p.button("Make it without"));
  assert.deepEqual([p.field("text2").value, (await p.send()).back2], ["Every hour.\n\nDone when\n- One that is due runs.\n\nNot the old ones.", undefined]);
  // A text with no such list gets one, and loses it again.
  await p.type("text2", "Every hour.");
  await p.after(500);
  await p.press(p.button("It came back"));
  assert.equal(p.field("text2").value, `Every hour.\n\nDone when\n- ${CAME_BACK_DONE}`);
  await p.press(p.button("Make it without"));
  assert.equal(p.field("text2").value, "Every hour.");
});

test("a Done when that the person wrote without marks, or over two lines, stays whole beside the line of It came back, and is read as one list", async () => {
  for (const [text, lines] of [
    ["Done when\nOne that is due runs.\nIt runs once.\n\nNot the old ones.", ["One that is due runs.", "It runs once.", CAME_BACK_DONE]],
    ["Every hour.\n\n## Done when\n\nOne that is due runs.\n## Notes\nNone.", ["One that is due runs.", CAME_BACK_DONE]],
    ["Done when\n- One that is due\nruns.\n- It runs\n  once.\n\nNot the old ones.", ["One that is due runs.", "It runs once.", CAME_BACK_DONE]],
    ["Done when\n1. One that is due runs.\n\n2. It runs once.", ["One that is due runs.", "It runs once.", CAME_BACK_DONE]],
    ["Every hour.\n\nDone when", [CAME_BACK_DONE]],
    ["Done when\nAll of these hold:\n- One that is due runs.\n- It runs once.", ["One that is due runs.", "It runs once.", CAME_BACK_DONE]],
    ["Done when\n\nAll of these hold:\n\n* One that is due runs.\n\nNot the old ones.", ["One that is due runs.", CAME_BACK_DONE]],
    ["Done when\nOne that is due runs.\n\nLook at:\n- the log", ["One that is due runs.", CAME_BACK_DONE]],
    ["Done when\nOne that is due runs.\n- It runs once.", ["One that is due runs.", "It runs once.", CAME_BACK_DONE]],
    ["# Acceptance criteria\nSee below.\n\n# Done when\n- One that is due runs.\n\nNot the old ones.", ["One that is due runs.", CAME_BACK_DONE]],
    ["The form now:\n\n```\nDone when\n- the old words\n```\n\nDone when\n- One that is due runs.", null],
  ]) {
    const p = await filled();
    await p.type("text2", text);
    await p.after(500);
    await p.press(p.button("It came back"));
    // A list in a code block is no part of the text: the line goes under the text's own, and the block stays as it was.
    if (lines === null) assert.equal(p.field("text2").value, `${text}\n- ${CAME_BACK_DONE}`);
    else assert.deepEqual(issueLinesOf(p.field("text2").value), lines, p.field("text2").value);
    for (const rest of ["Not the old ones.", "## Notes\nNone."]) if (text.includes(rest)) assert.ok(p.field("text2").value.endsWith(rest), rest);
  }
});

test("the line of It came back is read as the finish line beside a quoted list too, and goes again without a trace (issue #1837)", async () => {
  const F = "```", ran = "- One that is due runs.";
  for (const [text, lines, whole] of [
    // The quoted list is not the text's own, so the text gets one of its own under it.
    [`The form now:\n\n${F}md\nDone when\n- the old words\n${F}`, [CAME_BACK_DONE], `The form now:\n\n${F}md\nDone when\n- the old words\n${F}\n\nDone when\n- ${CAME_BACK_DONE}`],
    [`~~~\nDone when\n- the old words\n~~~\n\nDone when\n${ran}`, ["One that is due runs.", CAME_BACK_DONE]],
    [`${F}\n${F}js\nDone when\n- the old words\n${F}\n\nDone when\n${ran}`, ["One that is due runs.", CAME_BACK_DONE]],
    [`<!--\nDone when\n- the old words\n-->\nDone when\n${ran}`, ["One that is due runs.", CAME_BACK_DONE]],
    // One that is left open would take the line in.
    [`The log:\n${F}\nstarted`, [CAME_BACK_DONE], `The log:\n${F}\nstarted\n${F}\n\nDone when\n- ${CAME_BACK_DONE}`],
    [`Done when\n${ran}\n${F}\n- a log`, [`One that is due runs. ${F} a log ${F}`, CAME_BACK_DONE], `Done when\n${ran}\n  ${F}\n  - a log\n  ${F}\n- ${CAME_BACK_DONE}`],
    // A block goes with the entry it stands under, and one that stands apart is none of the list's.
    [`Done when\n1. It prints\n${F}\n- ok\n\n- done\n${F}\n2. It ends.`, [`It prints ${F} ok done ${F}`, "It ends.", CAME_BACK_DONE]],
    [`Done when\nIt prints\n${F}\nok\n${F}\nIt ends.`, [`It prints ${F} ok ${F}`, "It ends.", CAME_BACK_DONE]],
    [`Done when\n${F}\n- ok\n${F}\n${ran}`, ["One that is due runs.", CAME_BACK_DONE]],
    [`Done when\n${F}\n- ok\n${F}`, [CAME_BACK_DONE]],
    [`Done when\n${ran}\n\n${F}\n- a log\n${F}`, ["One that is due runs.", CAME_BACK_DONE], `Done when\n${ran}\n- ${CAME_BACK_DONE}\n\n${F}\n- a log\n${F}`],
    [`Done when\n${ran} <!-- not\n- this -->\n\nEnd.`, ["One that is due runs.", CAME_BACK_DONE]],
  ]) {
    const p = await filled();
    await p.type("text2", text);
    await p.after(500);
    await p.press(p.button("It came back"));
    const now = p.field("text2").value;
    assert.deepEqual(issueLinesOf(now), lines, now);
    if (whole !== undefined) assert.equal(now, whole);
    // What a block holds is in it still, and the worker writes what it adds in the same place.
    for (const row of text.split("\n")) assert.ok(now.includes(row), row);
    assert.equal(now.split("\n")[doneWhenPlace(now).end], `- ${CAME_BACK_DONE}`, now);
  }
});

test("with nothing found and a forge that did not answer the note stands alone: no title says that something looks the same", async () => {
  const p = await open({ tasks: 1, rows: () => [], away: true });
  await p.type("title1", "Mail a link");
  await p.after(500);
  assert.deepEqual([p.part.hidden, p.part.querySelector("[data-goal-same-head]").hidden, p.head()], [false, true, ""]);
  assert.match(p.part.querySelector("[data-goal-same-note]").textContent, /^GitHub could not be asked, so only the tasks of the last 35 days were looked through\.$/);
});

test("one that a task goes to, or came back from, is offered to no other task", async () => {
  const p = await open({ tasks: 2, rows: ({ title }) => (title === "" ? [] : [row(`${API}#142`), row(`${API}#7`)]) });
  await p.type("title1", "Mail a link");
  await p.type("title2", "Mail the link");
  await p.after(500);
  await p.press(p.button("Use api#142"));
  assert.deepEqual(p.lines().map((l) => /^(Task \d goes to api#\d+|api#\d+)/.exec(l)[1]), ["Task 1 goes to api#142", "api#7"]);
});

test("three lines at most, the closest of each task and each found one once; Not the same takes them away and what is next comes, asked of nobody", async () => {
  const p = await open({ tasks: 5, rows: ({ title }) => ({ a: [row(`${API}#1`, { both: { files: [], words: ["w"], score: 9 } }), row(`${API}#9`)], b: [row(`${API}#1`, { both: { files: [], words: ["w"], score: 2 } })], c: [row(`${API}#3`, { both: { files: [], words: ["w"], score: 1 } })], d: [row(`${API}#4`, { both: { files: [], words: ["w"], score: 7 } })], e: [row(`${API}#5`, { both: { files: [], words: ["w"], score: 8 } })] }[title] ?? []) });
  for (const [i, title] of ["a", "b", "c", "d", "e"].entries()) await p.type(`title${i + 1}`, title);
  await p.after(500);
  assert.deepEqual(p.lines().map((l) => /^(api#\d).*(Task \d)/.exec(l).slice(1)), [["api#1", "Task 1"], ["api#4", "Task 4"], ["api#5", "Task 5"]]);
  const before = p.looks.length;
  await p.press(p.button("Not the same"));
  assert.deepEqual(p.lines().map((l) => /^(api#\d).*(Task \d)/.exec(l).slice(1)), [["api#9", "Task 1"], ["api#3", "Task 3"]]);
  assert.equal(p.looks.length, before);
  await p.press(p.button("Not the same"));
  assert.equal(p.part.hidden, true);
  assert.equal(p.document.activeElement.tagName, "SUMMARY", "the part went: the first task's own pencil has the focus");
});

test("what stands stays until the forge has answered, a look for words that went ends, and one the forge did not answer keeps what is known here", async () => {
  let let_ = null;
  const p = await open({ tasks: 1, rows: ({ forge, title }) => (forge && title === "Mail the link" ? new Promise((resolve) => { let_ = () => resolve([row(`${API}#7`)]); }) : [row(`${API}#142`)].filter(() => !(title === "Mail the link" && !forge))) });
  await p.type("title1", "Mail a link");
  await p.after(500);
  assert.match(p.lines()[0], /^api#142/);
  await p.type("title1", "Mail the link");
  await p.after(500);
  assert.match(p.lines()[0], /^api#142/, "it stays while the forge is asked");
  const look = p.looks.at(-1);
  await p.type("title1", "Mail a link");
  await p.after(500);
  assert.deepEqual([look.signal.aborted, p.lines()[0].slice(0, 7)], [true, "api#142"]);
  let_();
  await p.after(0);
  assert.match(p.lines()[0], /^api#142/, "a late answer to other words is dropped");
  const q = await open({ tasks: 1, rows: () => [row(`${API}#142`)], refuse: ({ forge }) => (forge ? 503 : null) });
  await q.type("title1", "Mail a link");
  await q.after(500);
  assert.deepEqual([q.looks.length, q.lines().length], [2, 1]);
});

test("a choice that is of another repository since goes by itself, and one that could not be read stays and is asked again with the next word", async () => {
  let no = null;
  const p = await filled({ refuse: ({ use }) => (use === undefined ? null : no) });
  no = 503;
  await p.press(p.button("Use api#142"));
  assert.equal((await p.send()).use1, `${API}#142`, "it stands");
  assert.equal(p.looks.filter((l) => l.use !== undefined).length, 1);
  no = 400;
  await p.type("text1", "x");
  await p.after(500);
  assert.equal(p.looks.filter((l) => l.use !== undefined).length, 2);
  assert.equal((await p.send()).use1, undefined);
});

test("issue #1838: the two recorded pages stay as they were recorded once their own script asks again, with what the width check's server answers", async () => {
  for (const [state, lines] of [["plan-draft-same.operator", 2], ["plan-draft-same-chosen.operator", 2]]) {
    const page = await GOAL_DRAW[state]();
    const looks = [], timers = fakeTimers();
    const fetchFn = async (path, init) => { const asked = JSON.parse(init.body); looks.push(asked); return { status: 200, ok: true, json: async () => (asked.goal === true ? goalSameFound(asked) : assert.fail(path)), headers: { get: () => null } }; };
    const part = (d) => { const p = d.querySelector("[data-goal-same]"); return { lines: p.querySelectorAll("li").map((li) => [li.getAttribute("data-goal-of"), li.textContent]), title: p.querySelector("[data-goal-same-title]").textContent, note: p.querySelector("[data-goal-same-note]").textContent, not: p.querySelector("[data-goal-not]").hidden, hidden: p.hidden }; };
    const { document } = runConsoleScript("", page, { url: "/tasks/new?goal=1&project=api" });
    const recorded = part(document);
    assert.equal(recorded.lines.length, lines, state);
    const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/tasks/new?goal=1&project=api", sessionStorage: fakeStorage(), timers, fetch: fetchFn });
    for (let round = 0; round < 6; round += 1) { timers.tick(600); for (let i = 0; i < 24; i += 1) await settle(); }
    assert.ok(looks.length >= 4, `${state}: its script asked again, ${looks.length} times`);
    assert.deepEqual(part(w.document), recorded, state);
  }
});
