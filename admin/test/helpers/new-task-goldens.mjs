import { goalsDeps } from "./goal-reads.mjs";
import assert from "node:assert/strict";
import { triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { readTaskTriggers, taskPlaces, withFolderLook } from "../../src/new-task-view.mjs";
import { goalPlaces } from "../../src/goal-view.mjs";
import { taskAutomationsOf } from "@edgehero/pi-dispatch/new-task";
import { TASK_DRAFT_WHY } from "@edgehero/pi-dispatch/task-draft";
import { GOAL_SAME_WORDS, backAnswer, goalBackAnswer, goalSameAnswer, goalUseAnswer, sameTasksAnswer } from "../../src/console/panels/same-tasks.mjs";
import { TASKS_NOW, tasksFleet, tasksSnapshot } from "./task-goldens.mjs";
import { BARE, TODO_ID, todoRecord, todoRow, todoTexts } from "./todo-acts-goldens.mjs";

// New task (issue #1358, the WorkNewTaskCalm card) in each of its states: the form on the card's own project; one with every
// choice a form can have; each thing that stands in its place; and every end an ask has. Each is drawn by the page's own load
// over the Tasks board's canned fleet, its choices by the real planner over a triggers file and projects, so what the page
// offers here is what its preview takes.

const PATH = "/etc/pi/triggers.json";
const label = (any, run, on = {}) => ({ on: { type: "label", any, ...on }, run: { kind: "github", flow: "fix", ...run } });
export const NEW_TASK_TRIGGERS = Object.freeze([
  { on: { type: "cron", id: "nightly-tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "Tidy." } },
  label(["pi:frontend"], { flow: "frontend-fix", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 60, image: "pi-job:5.6.1", maxCostUsd: "2.00", resume: true }),
  { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
]);
/** Four automations on a label, of which two are offered; GitLab's and Azure DevOps' own. */
export const NEW_TASK_MANY = Object.freeze([
  ...NEW_TASK_TRIGGERS,
  label(["pi:fix"], { flow: "fix" }, { all: ["team", "small"] }),
  label(["pi:review"], { flow: undefined, command: "review" }),
  label(["pi:race"], { flow: "fix", replicas: 3 }),
  label(["pi:ui"], { kind: "gitlab", flow: "ui" }),
  label(["pi:ops"], { kind: "azure", flow: "ops", repository: "runbooks", modelSelection: { strategy: "random", candidates: ["openai/gpt-x", "openai/gpt-y"] }, models: ["openai/gpt-x", "openai/gpt-y"], maxCostUsd: "1.00" }),
]);
/** One automation a merge grant merges for, one whose own run may, and one whose grant only watches (shadow mode). */
export const NEW_TASK_MERGES = Object.freeze([
  label(["pi:gate"], { flow: "gate-fix", mergeGrant: { mode: "merge", from: ["label"], paths: ["src/**"], maxFiles: 5, maxLines: 200 }, maxCostUsd: "2.00" }),
  label(["pi:self"], { flow: "self-fix", mayMerge: true, maxCostUsd: "2.00" }),
  label(["pi:shadow"], { flow: "shadow-fix", mergeGrant: { mode: "shadow", from: ["label"], paths: ["src/**"], maxFiles: 5, maxLines: 200 } }),
]);
const PROJECTS = Object.freeze([{ id: "api", members: ["github:acme/api"] }, { id: "web", members: ["github:acme/web"] }, { id: "billing", members: ["github:acme/billing", "gitlab:acme/billing-ui"] }, { id: "docs", members: ["github:acme/docs"] }, { id: "ops", members: ["/srv/site"] }]);
const LONG = "a-repository-whose-name-goes-on-for-as-long-as-a-forge-allows-one-to-go-on-for-and-then-a-little-more-100";
const WIDE = Object.freeze([{ id: "a-project-of-thirty-two-letters1", members: [`github:acme/${LONG}`, "azure:Platform and operations/runbooks"] }, ...PROJECTS, { id: "mobile", members: ["forgejo:acme/mobile"] }, { id: "platform", members: [] }]);

const reserveOf = (run) => (run.maxCostUsd === undefined ? { capMicros: null, dollarsMicros: null } : { capMicros: Math.round(Number(run.maxCostUsd) * 1e6), dollarsMicros: Math.round(Number(run.maxCostUsd) * 1e6) });
const DAY = Object.freeze({ dollars: { rows: [{ ledger: "deployment", window: "day", capMicros: 25_000_000, counterMicros: 15_040_000 }] } });

/** An ask as the worker left it. */
export const ASK = Object.freeze({ v: 1, id: "0123456789abcdef", at: new Date(TASKS_NOW - 40_000).toISOString(), by: "ops", mode: "start", project: "web", member: "github:acme/web", same: "a".repeat(64), automation: { index: 1, digest: "b".repeat(64), flow: "frontend-fix", labels: ["pi:frontend"] }, options: {} });
const at = (ms) => new Date(TASKS_NOW - ms).toISOString();
const taken = { host: "mini1", takenAt: at(30_000) };
const made = { ...taken, ref: "github:acme/web#530", madeAt: at(20_000) };
const settled = { settledAt: at(5_000) };

/** What a draft is made with on this deployment, and one as its worker left it (issue #1358 part 2). */
export const DRAFTER = Object.freeze({ capMicros: 50_000, picturesCapMicros: 150_000, sees: true, provider: "anthropic", model: "claude-sonnet-5-5", needsMicros: 31_300 });
const DRAFT_ID = "fedcba9876543210";
export const DRAFT = Object.freeze({ v: 1, id: DRAFT_ID, at: at(40_000), by: "ops", state: "pending", project: "web", member: "github:acme/web", same: "c".repeat(64), provider: "anthropic", model: "claude-sonnet-5-5", capMicros: 50_000, words: "The export button can be clicked twice while an export runs. Show that it is busy and ignore the second click." });
const begun = { host: "mini1", startedAt: at(30_000) };
/** The automation pi was shown, as the file has it, by its own digest. */
const suggested = (row, entries = NEW_TASK_TRIGGERS, member = "github:acme/web") => { const { index, digest } = taskAutomationsOf(entries, member).find((a) => a.index === row); return { index, digest }; };
const done = {
  ...begun, ...{ endedAt: at(5_000) }, state: "drafted", costMicros: 12_000, title: "Export button: show it is busy, and ignore a second click",
  body: "src/export/ExportButton.tsx starts a new export on every click, so a double click makes two files. Show that an export runs, and take no click until it ends.",
  doneWhen: ["The button shows a spinner while an export runs.", "A second click does nothing until the export ends.", "A test covers both."],
};

/** What a folder's machine says of it: a git folder with two skills that may be started from here, and one that may not. */
export const WORK = Object.freeze({ count: 3, files: [{ path: "index.html" }, { path: "img/new.png" }, { path: "notes/old plan.md", gone: true }], filesMore: 0, left: [{ path: ".env", why: "secret" }, { path: "current", why: "link" }, { path: "config/local.php", why: "hidden", committed: true }], leftMore: 0, over: false, digest: "a".repeat(64) });
export const LOOK = Object.freeze({ host: "mini1", git: "ok", starts: "ok", work: WORK, skills: [{ name: "tidy", may: true }, { name: "fix", may: true }, { name: "deploy", may: false }] });
const CLEAN = Object.freeze({ count: 0, files: [], filesMore: 0, left: [], leftMore: 0, over: false });
const MANY = Object.freeze({ count: 5_200, files: Array.from({ length: 50 }, (_, i) => ({ path: `assets/generated/a-rather-long-name-of-a-file-${String(i).padStart(4, "0")}.json` })), filesMore: 5_150, left: [], leftMore: 0, over: true });

/** The page's data, as a load for an operator reads it. */
export async function newTaskData({ goals = null, taskStart = null, query = "", triggers = NEW_TASK_TRIGGERS, projects = PROJECTS, snapshot = {}, asked = null, drafted = null, drafter = DRAFTER, look = LOOK, role = "operator", readOnly = false, env = {}, who = { role, readOnly }, roadmap = { unreadable: "none" }, titles = {}, chatState = null, work = {}, fleet = {} } = {}) {
  const parsed = parsePageQuery("task-new", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const s = await tasksSnapshot({ over: { ...DAY, ...(projects === null ? {} : { projects: { projects } }), ...snapshot } });
  const fs = { readFileSync: () => { if (triggers === null) throw Object.assign(new Error("x"), { code: "EACCES" }); return JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers }); } };
  const deps = {
    fleet: { ...tasksFleet(s), ...fleet, newTask: { read: async () => (asked === "unread" ? { unreadable: "ETIMEDOUT" } : { ask: asked }) }, ...Object.fromEntries(["taskDrafts", "planDrafts"].map((of) => [of, { read: async () => (drafted === "unread" ? { unreadable: "ETIMEDOUT" } : { draft: drafted }) }])) }, now: () => TASKS_NOW, deployment: { folder: "pi-dispatch" }, env,
    // Issue #1310: a work record of an item, by its item (`work`), as the plan page reads whether each of its issues started.
    work: { ofItem: async (item) => (work[item] === "unread" ? { unread: true } : work[item] ? { record: work[item] } : { none: true, item }) },
    roadmap: { placeOf: async () => ({ lane: null }) },
    newTask: async (q) => ({ drafter, ...await withFolderLook(taskPlaces({ projects, triggers: readTaskTriggers({ path: PATH, fs }), query: q, reserveOf }), { projects, look: async () => look }) }),
    // Issue #1310: a goal's form and its plan, over the same files, a roadmap's read and the titles of its issues.
    goal: async (q) => { const places = goalPlaces({ projects, entries: readTaskTriggers({ path: PATH, fs }).entries ?? null, env, query: q }); return places?.members?.length > 0 ? { ...places, drafter } : places; },
    fleetChat: chatState === null ? null : { state: async () => chatState },
  };
  deps.fleet.roadmap = { ...deps.fleet.roadmap, read: async () => roadmap };
  if (taskStart !== null) deps.taskStart = taskStart;
  if (goals !== null) deps.goals = goalsDeps({ now: TASKS_NOW, projects: [], goals });
  const board = deps.fleet.workTitles;
  deps.fleet.workTitles = async (items) => {
    const got = typeof board === "function" ? await board(items) : { titles: {}, openedBy: {} };
    return { ...got, titles: { ...got.titles, ...titles } };
  };
  if (triggers !== null) assert.equal(readTaskTriggers({ path: PATH, fs }).unread, undefined, "the sample triggers file loads");
  return { query: parsed.query, data: await loadPageData("task-new", parsed.query, deps, who) };
}

/** Two goals, of which one names the project web. */
export const NEW_TASK_GOALS = Object.freeze(["Exports are stable", "Customers can sign in"].map((name, i) => ({ v: 1, id: `g${String(i + 1).padStart(12, "0")}`, name, helps: [], projects: i === 0 ? ["web"] : [], parts: [], made: { at: TASKS_NOW - 86_400_000, by: "sam", role: "person" } })));

export async function drawNewTask(opts = {}) {
  const { role = "operator", readOnly = false, flash = null } = opts;
  const { query, data } = await newTaskData(opts);
  const ctx = { query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, flash, maxStreams: 4 };
  const page = await renderPage("task-new", ctx);
  assert.equal(page.status, role === "operator" ? 200 : 403);
  if (role === "operator") for (const { id, html } of await pagePanels("task-new", ctx)) if (id.startsWith("p-wn")) assert.ok(html === "" || String(page.html).includes(`id="${id}" data-panel>${html}</`), `task-new: panel ${id}`);
  return String(page.html);
}
const drafting = (over, more = {}) => () => drawNewTask({ query: `draft=${DRAFT_ID}`, drafted: { ...DRAFT, ...over }, ...more });
const ended = { ...begun, endedAt: at(5_000) };
/** The same on a folder of a project, which its own machine reads: as the page gets it, by its path. */
const onFolder = (over, more = {}) => drafting({ project: "ops", member: "/srv/site", words: "The images of the home page are far too large.", ...over }, more);
const doneThere = Object.freeze({
  ...done, skill: "fix", title: "Shrink the images on the home page", body: "img/hero.jpg is 4.2 MB and the page loads it whole. Make every image on index.html smaller, and load the ones further down when they are reached.",
  doneWhen: ["No image on the home page is over 500 KB.", "The logo stays as it is."],
});
const BOTH = [...PROJECTS, { id: "both", members: ["github:acme/site", "/srv/site-assets", "/srv/site-docs"] }];
const after = (over, flash = null) => () => drawNewTask({ query: "ask=0123456789abcdef", asked: { ...ASK, ...over }, flash });
/** The done banner the confirm leaves for the next page, which is this one. */
const DONE = Object.freeze({ kind: "task-create", target: "github:acme/web", at: TASKS_NOW - 40_000, by: "ops", auditSeq: 14, summary: "Asked a machine to open an issue on github:acme/web and start its run", undo: "The issue stays on its forge, where nothing is deleted from here; cancel its run on its task.", inverse: null });

// ---- Looks like one you have (issue #1698): the card's two, one closed as not planned, and a long one that only its forge knows ----
/** pi's draft as it is there, for a test that opens it. */
export const DRAFTED = { draft: { query: `draft=${DRAFT_ID}`, drafted: { ...DRAFT, ...done, automation: suggested(1) } }, url: `/tasks/new?draft=${DRAFT_ID}` };
const DAY_MS = 86_400_000;
const sameRow = (ref, title, over) => ({ ref, item: ref.toLowerCase(), title, both: { files: [], words: ["export", "button", "files"], score: 5 }, known: true, ...over });
export const SAME_FOUND = Object.freeze({
  rows: [
    sameRow("github:acme/web#498", "Export makes two files", { state: "fixed", at: TASKS_NOW - 18 * DAY_MS, pr: 503 }),
    sameRow("github:acme/web#528", "Show progress while an export runs", { state: "open", lane: "work", both: { files: ["src/export/ExportButton.tsx"], words: ["export"], score: 4 } }),
    sameRow(`github:acme/${LONG}#1234567`, "An export of everything that a customer has ever asked for in one file, with a name that goes on for longer than a row of this part can hold", { state: "not-planned", at: TASKS_NOW - 95 * DAY_MS, by: "mona", why: "Nobody but one customer asked for it, and they have moved on to another way of doing this since.", known: false }),
  ],
  unread: [{ member: "gitlab:acme/billing-ui", why: "no-answer" }], azure: false,
});
/** The part as the page's script puts it there: into its empty place, from the console's own answer. Also what the width check's server answers a page that asks. */
export const sameFound = (got = SAME_FOUND, { short = false } = {}) => sameTasksAnswer(got, { now: TASKS_NOW, short });
/** `answer` in the part's place, or what it answers a page that says much already. */
const placed = (page, answer) => {
  const [hold] = /<div id="wn-same" data-nt-same(?: data-nt-short)? hidden><\/div>/.exec(page) ?? assert.fail("a place for it");
  assert.equal(page.split(hold).length, 2, "one place for it");
  const { html } = typeof answer === "function" ? answer({ short: hold.includes("data-nt-short") }) : answer;
  return page.replace(hold, () => `${hold.replace(" hidden></div>", ">")}${html}</div>`);
};
const withSame = (page, got) => placed(page, (more) => sameFound(got, more));
/** What was tried of a task that came back a second time, and one of a folder. */
const TRIED = Object.freeze([
  { ref: "github:acme/web#441", title: "The export button makes two files", at: TASKS_NOW - 88 * DAY_MS, pr: 447, change: "Hold the button until the file is there" },
  { ref: "github:acme/web#498", title: "Export makes two files", at: TASKS_NOW - 18 * DAY_MS, pr: 503, change: "Ask the server once for each press, also where the press came twice" },
]);
const GOAL_API = "github:acme/api";
export const GOAL_SAME_FOUND = Object.freeze({ unread: [], azure: false, rows: [
  sameRow(`${GOAL_API}#142`, "Mail when a report is ready", { state: "open", both: { files: [], words: ["mail", "link"], score: 5 } }),
  sameRow(`${GOAL_API}#97`, "Exports that run twice", { state: "fixed", at: TASKS_NOW - 61 * DAY_MS, pr: 101, both: { files: ["src/exports/due.mjs"], words: ["hour"], score: 4 } }),
] });
/** What each task of pi's draft looks like, by its title: the second and the third one there is, the first and the last nothing (issue #1838). */
const GOAL_SAME_BY = Object.freeze({ "Keep an export schedule for each account": [], "Mail a link when an export is done": [0], "Run the exports that are due, every hour": [1], "Document scheduled exports": [] });
/**
 * What the width check's server answers a goal's form for one task: what was found for it, or what was chosen. A task of the draft gets what its recorded page has for
 * it, so that page is measured as it was recorded, though its script asks again; any other task gets all of it.
 */
export const goalSameFound = ({ use, back, title } = {}) => (use !== undefined ? goalUseAnswer(use) : back !== undefined ? goalBackAnswer([back], { now: TASKS_NOW })
  : goalSameAnswer({ ...GOAL_SAME_FOUND, rows: (Object.hasOwn(GOAL_SAME_BY, title ?? "") ? GOAL_SAME_BY[title] : [0, 1]).map((i) => GOAL_SAME_FOUND.rows[i]) }, { now: TASKS_NOW, member: GOAL_API }));
/** A goal's form as the page's script fills its part: `lines` of what was found and of what was chosen, each with the number of its task, and a chosen one with its title and
 * with what its task's row then holds (`use` or `back`), by which the script knows it again. */
export function withGoalSame(page, lines, { title, note = "", not = true }) {
  const put = (text, from, to) => { assert.equal(text.split(from).length, 2, `one place for ${from}`); return text.replace(from, () => to); };
  const html = lines.map(({ n, called = "", html: line }) => line.replace("<li>", `<li data-goal-of="${n}">`).replace("<span data-goal-no></span>", `<span data-goal-no>${n}</span>`).replace("<b data-goal-called></b>", `<b data-goal-called>${called}</b>`)).join("");
  let out = put(page, ' aria-labelledby="wgn-same-h" hidden>', ' aria-labelledby="wgn-same-h">');
  for (const { n, use, back } of lines) {
    if (use !== undefined) out = put(out, `<li data-goal-task="${n}"`, `<li data-goal-task="${n}" data-use="${use}"`);
    if (back !== undefined) out = put(out, `<li data-goal-task="${n}"`, `<li data-goal-task="${n}" data-back="${JSON.stringify(back).replace(/"/g, "&quot;")}"`);
  }
  out = put(out, "data-goal-same-title></h2>", `data-goal-same-title>${title}</h2>`);
  out = put(out, "data-goal-same-rows></ul>", `data-goal-same-rows>${html}</ul>`);
  out = put(out, "data-goal-same-note></p>", note === "" ? "data-goal-same-note hidden></p>" : `data-goal-same-note>${note}</p>`);
  return not ? out : put(out, "data-goal-not>", "data-goal-not hidden>");
}
export const goalFoundLines = () => goalSameFound().rows.map(({ html }, i) => ({ n: i + 2, html }));
const GOAL_BACK = Object.freeze({ ref: `${GOAL_API}#97`, title: "Exports that run twice", at: TASKS_NOW - 61 * DAY_MS, pr: 101 });
export const goalChosenLines = () => [
  { n: 2, called: "Mail a link when an export is done", use: `${GOAL_API}#142`, html: goalUseAnswer(`${GOAL_API}#142`).rows[0].html },
  { n: 3, called: "Run the exports that are due, every hour", back: GOAL_BACK, html: goalBackAnswer([GOAL_BACK], { now: TASKS_NOW }).rows[0].html },
];
export { GOAL_SAME_WORDS };
/** What became of words that were added to an issue that is there. */
const ADDED = { mode: "add", ref: "github:acme/web#528", automation: { index: 2, name: "On a comment", digest: "a".repeat(64), flow: "fix" }, options: undefined };

/** Issue #1860: a To do on acme/web of the card's words, whose first step is done, and the page as it is made from it. */
export const FORM_TODO = todoRecord({ repo: "acme/web", target: { type: "issue", number: 534 }, askedRunId: "gh-2d7f", flow: "fix", ticks: [{ step: 1, at: TASKS_NOW - 14 * 60_000, by: "ops" }] });
export const fromTodo = (record = FORM_TODO, { row = {}, texts = todoTexts(record, null), ...opts } = {}) => ({ query: `todo=${record.id}`, snapshot: { parked: [todoRow(record, row)] }, fleet: { requestTexts: async () => ({ texts }) }, ...opts });

export const NEW_TASK_DRAW = Object.freeze({
  "task-new.operator": () => drawNewTask({ query: "project=web" }),
  // Issue #1674: the goal it is for, filled in where one fits, and to pick where none does.
  "task-new-for-goal.operator": () => drawNewTask({ query: "project=web", goals: NEW_TASK_GOALS }), "task-new-for-none.operator": () => drawNewTask({ query: "project=web", goals: NEW_TASK_GOALS.slice(1) }),
  "task-new.viewer": () => drawNewTask({ role: "viewer" }),
  "task-new-read-only.operator": () => drawNewTask({ readOnly: true }),
  // Issue #1860: made from a To do: its words and the steps that are left, one whose sentence is all it has, and one that is not open any more.
  "task-new-todo.operator": () => drawNewTask(fromTodo()), "task-new-todo-bare.operator": () => drawNewTask(fromTodo(BARE)), "task-new-todo-gone.operator": () => drawNewTask({ query: `project=web&todo=${TODO_ID}` }),
  // Two repositories, two automations, one it does not offer for each reason; a second one is a pick of the first's.
  "task-new-choices.operator": () => drawNewTask({ query: "project=billing&automation=4", triggers: NEW_TASK_MANY, snapshot: { hostBudgets: [] } }),
  "task-new-azure.operator": () => drawNewTask({ query: "project=a-project-of-thirty-two-letters1&repository=azure%3APlatform+and+operations%2Frunbooks", triggers: NEW_TASK_MANY, projects: WIDE }),
  "task-new-long.operator": () => drawNewTask({ triggers: [label(["a-label-of-many-letters-that-goes-on-for-a-while-longer-than-a-row"], { flow: "a-flow-with-the-longest-name-that-a-skill-may-have-of-sixty-four", maxCostUsd: "12345.67" })], projects: WIDE, snapshot: { queueCounts: [{ queue: "pi-jobs", paused: true }] } }),
  // An automation whose pull requests pi-dispatch may merge: the form, and a task on its way, as it is and with an option.
  "task-new-merge.operator": () => drawNewTask({ query: "project=web&automation=1", triggers: NEW_TASK_MERGES }),
  "task-new-merge-started.operator": after({ state: "started", ...made, ...settled, automation: { ...ASK.automation, merge: "gate" }, jobId: "gh-console-task-0123456789abcdef" }),
  "task-new-merge-own.operator": after({ state: "started", ...made, ...settled, automation: { ...ASK.automation, merge: "gate" }, options: { maxTurns: 40 }, jobId: "gh-console-task-0123456789abcdef" }),
  "task-new-none.operator": () => drawNewTask({ query: "project=docs", triggers: [] }),
  "task-new-triggers-unread.operator": () => drawNewTask({ query: "project=web", triggers: null }),
  // A project with no forge: on its folder, with one skill and nothing uncommitted, with no machine that answered, and each reason no run starts there.
  "task-new-folder.operator": () => drawNewTask({ query: "project=ops" }),
  "task-new-folder-clean.operator": () => drawNewTask({ query: "project=ops", look: { ...LOOK, work: CLEAN, skills: [{ name: "tidy", may: true }] } }),
  // What is not committed: none of it may go along, more than a copy takes, and what could not be listed.
  "task-new-folder-all-stays.operator": () => drawNewTask({ query: "project=ops", look: { ...LOOK, work: { ...CLEAN, left: WORK.left } } }),
  "task-new-folder-too-much.operator": () => drawNewTask({ query: "project=ops", look: { ...LOOK, work: MANY } }),
  "task-new-folder-unlisted.operator": () => drawNewTask({ query: "project=ops", look: { ...LOOK, work: null } }),
  "task-new-folder-silent.operator": () => drawNewTask({ query: "project=ops", look: { error: "host-unavailable" } }),
  "task-new-folder-no-repo.operator": () => drawNewTask({ query: "project=ops", look: { ...LOOK, git: "no-repo", work: null, skills: [] } }),
  "task-new-folder-no-commit.operator": () => drawNewTask({ query: "project=ops", look: { ...LOOK, git: "no-commit", work: null, skills: [] } }),
  "task-new-folder-roots.operator": () => drawNewTask({ query: "project=ops", look: { ...LOOK, starts: "run-roots" } }),
  "task-new-folder-no-skill.operator": () => drawNewTask({ query: "project=ops", look: { ...LOOK, skills: [{ name: "deploy", may: false }] } }),
  // A folder the project does not have, in one with nothing else to pick than its folders.
  "task-new-folder-gone.operator": () => drawNewTask({ query: "project=ops&folder=7" }),
  // A project on a forge with a folder beside it.
  "task-new-folder-beside.operator": () => drawNewTask({ query: "project=both&folder=1", projects: BOTH }),
  "task-new-no-project.operator": () => drawNewTask({ projects: [] }),
  "task-new-projects-unread.operator": () => drawNewTask({ projects: null }),
  "task-new-other-project.operator": () => drawNewTask({ query: "project=gone" }),
  "task-new-other-repository.operator": () => drawNewTask({ query: "project=billing&repository=github%3Aacme%2Fgone" }),
  // What became of one, in every state it can be in.
  "task-new-pending.operator": after({ state: "pending" }, DONE),
  "task-new-taken.operator": after({ state: "taken", ...taken }),
  "task-new-made.operator": after({ state: "made", ...made }),
  "task-new-started.operator": after({ state: "started", ...made, ...settled, jobId: "gh-console-task-0123456789abcdef" }),
  "task-new-theirs.operator": after({ state: "started", ...made, ...settled, jobId: "gh-4f0e", theirs: true }),
  "task-new-unlabelled.operator": after({ state: "started", ...made, ...settled, jobId: "gh-console-task-0123456789abcdef", why: "label-failed", status: 403 }),
  "task-new-opened.operator": after({ state: "opened", ...made, ...settled, mode: "open", automation: undefined }),
  "task-new-unstarted.operator": after({ state: "unstarted", ...made, ...settled, why: "not-finished" }),
  "task-new-refused.operator": after({ state: "refused", ...taken, ...settled, why: "forge-refused", status: 403 }),
  "task-new-changed.operator": after({ state: "refused", ...settled, why: "automation-changed" }),
  "task-new-unknown.operator": after({ state: "unknown", ...taken, ...settled, why: "no-answer" }),
  "task-new-expired.operator": after({ state: "expired", ...settled, why: "no-host" }),
  "task-new-gone.operator": () => drawNewTask({ query: "ask=0123456789abcdef" }),
  "task-new-unread.operator": () => drawNewTask({ query: "ask=0123456789abcdef", asked: "unread" }),
  // pi's draft (part 2), wherever it can stand, over a form that stays a person's own until the draft is there.
  "task-draft-pending.operator": drafting({}),
  "task-draft-running.operator": drafting({ state: "running", ...begun }),
  "task-draft-done.operator": drafting({ ...done, automation: suggested(1) }),
  // Two repositories and several automations: the second is pi's pick, and the text would close something and name someone.
  "task-draft-marked.operator": drafting({ ...done, project: "billing", member: "github:acme/billing", automation: suggested(3, NEW_TASK_MANY, "github:acme/billing"), body: "The button starts two exports. Closes #512, as @mona and @acme/web-team asked.", costMicros: undefined }, { triggers: NEW_TASK_MANY }),
  // Options set while pi worked, on an automation nobody picked, where pi suggests another; and something like a key was kept from it.
  "task-draft-options-for.operator": () => drawNewTask({ query: `draft=${DRAFT_ID}&options=2`, triggers: NEW_TASK_MANY, drafted: { ...DRAFT, ...done, project: "billing", member: "github:acme/billing", automation: suggested(3, NEW_TASK_MANY, "github:acme/billing"), heldBack: true } }),
  "task-draft-none-fits.operator": drafting({ ...done, body: "", doneWhen: [] }),
  "task-draft-stale.operator": drafting({ ...done, automation: { index: 1, digest: "d".repeat(64) } }),
  ...Object.fromEntries(TASK_DRAFT_WHY.map((why) => [`task-draft-failed-${why}.operator`, drafting({ ...(["budget", "changed", "secret"].includes(why) ? { endedAt: at(5_000), costMicros: 0 } : { ...ended, ...(why === "stopped" ? {} : { costMicros: ["image", "repository"].includes(why) ? 0 : 41_000 }) }), state: "failed", why })])),
  // On a folder: waiting for its own machine, at it, done with a skill, with one that is gone and with none, over, and for another folder than the form's.
  "task-draft-folder-pending.operator": onFolder({}),
  "task-draft-folder-running.operator": onFolder({ state: "running", ...begun }),
  "task-draft-folder-done.operator": onFolder(doneThere),
  "task-draft-folder-held-back.operator": onFolder({ ...doneThere, heldBack: true, skill: "gone", body: "Closes #512, as @mona said." }),
  "task-draft-folder-none-fits.operator": onFolder({ ...doneThere, skill: undefined }),
  "task-draft-folder-silent.operator": onFolder(doneThere, { look: { error: "host-unavailable" } }),
  "task-draft-folder-failed-repository.operator": onFolder({ state: "failed", why: "repository", endedAt: at(5_000), host: "mini1", costMicros: 0 }),
  "task-draft-folder-failed-changed.operator": onFolder({ state: "failed", why: "changed", endedAt: at(5_000), costMicros: 0 }),
  "task-draft-folder-expired.operator": onFolder({ state: "expired", endedAt: at(5_000) }),
  "task-draft-folder-elsewhere.operator": () => drawNewTask({ query: `draft=${DRAFT_ID}&project=both&folder=1`, projects: BOTH, drafted: { ...DRAFT, ...begun, state: "running", project: "both", member: "/srv/site-docs" } }),
  "task-draft-folder-left.operator": () => drawNewTask({ query: `draft=${DRAFT_ID}`, projects: BOTH, drafted: { ...DRAFT, ...doneThere, project: "both", member: "/srv/gone" } }),
  "task-draft-stopped.operator": drafting({ state: "stopped", endedAt: at(5_000) }),
  "task-draft-expired.operator": drafting({ state: "expired", endedAt: at(5_000) }),
  "task-draft-lost.operator": drafting({ state: "lost", ...ended }),
  "task-draft-gone.operator": () => drawNewTask({ query: `draft=${DRAFT_ID}` }),
  "task-draft-unread.operator": () => drawNewTask({ query: `draft=${DRAFT_ID}`, drafted: "unread" }),
  // Issue #1697: a draft of a task with four pictures, of which the cap had room for three.
  "task-draft-pictures.operator": drafting({ ...done, capMicros: 150_000, costMicros: 121_000, saw: 3, sawWhy: "cost", pictures: [1, 2, 3, 4].map((n) => ({ id: `task-${String(n).repeat(32)}`, digest: String(n).repeat(64), type: "image/png", width: 460, height: 180, bytes: 21_000, ...(n === 1 && { says: "Two files from one double click" }) })) }),
  // Issue #1698: with tasks that look the same, on a repository and on a folder, and with a forge that was not asked and nothing found.
  "task-draft-same.operator": async () => withSame(await drafting({ ...done, automation: suggested(1) })()),
  // It came back: what was tried and what goes along, and the line that stays once it is used.
  "task-draft-back.operator": async () => placed(await drafting({ ...done, automation: suggested(1) })(), backAnswer(TRIED, { now: TASKS_NOW })),
  "task-draft-back-used.operator": async () => placed(await drafting({ ...done, automation: suggested(1) })(), backAnswer(TRIED, { used: true, now: TASKS_NOW })),
  // Used on a folder whose draft is on its way, where the page is full: one line. Without `data-nt-same`, by which the script finds the part: it would ask again here.
  "task-draft-folder-back-used.operator": async () => placed(await onFolder({ state: "running", ...begun })(), backAnswer([{ ref: "local:ops#4", title: "Shrink the images on the home page", at: TASKS_NOW - 3 * DAY_MS }], { used: true, short: true, now: TASKS_NOW })).replace(" data-nt-same data-nt-short", ""),
  "task-draft-same-none.operator": async () => withSame(await drafting({ ...done, automation: suggested(1) })(), { rows: [], unread: [{ member: "github:acme/web", why: "no-host" }], azure: false }),
  "task-draft-folder-same.operator": async () => withSame(await onFolder(doneThere)(), { rows: [sameRow("local:ops#4", "Shrink the images on the home page", { state: "open" }), sameRow("local:ops#2", "Smaller images", { state: "applied", at: TASKS_NOW - 3 * DAY_MS })], unread: [], azure: false }),
  "task-new-added-waiting.operator": after({ ...ADDED, state: "pending" }),
  "task-new-added.operator": after({ ...ADDED, state: "started", ...taken, madeAt: at(20_000), ...settled, jobId: "gh-console-0123456789abcdef" }),
  "task-new-added-alone.operator": after({ ...ADDED, state: "opened", automation: undefined, ...taken, madeAt: at(20_000), ...settled }),
  "task-new-added-busy.operator": after({ ...ADDED, state: "unstarted", ...taken, madeAt: at(20_000), ...settled, why: "busy" }),
  "task-new-added-closed.operator": after({ ...ADDED, state: "refused", ...taken, ...settled, why: "not-open" }),
  "task-new-added-unknown.operator": after({ ...ADDED, state: "unknown", ...taken, ...settled, why: "no-answer" }),
  // Drafts turned off, and a cap that does not read: a task by hand, and no button.
  "task-draft-off.operator": () => drawNewTask({ query: "project=web", drafter: { ...DRAFTER, capMicros: 0 } }),
  "task-draft-unset.operator": () => drawNewTask({ query: "project=web", drafter: { ...DRAFTER, capMicros: null } }),
  // A model no draft fits inside the cap, and a draft whose person picked another repository meanwhile.
  "task-draft-short.operator": () => drawNewTask({ query: "project=web", drafter: { ...DRAFTER, model: "claude-opus-5-5", needsMicros: 62_535 } }),
  "task-draft-elsewhere.operator": () => drawNewTask({ query: `draft=${DRAFT_ID}&project=api&repository=github%3Aacme%2Fapi`, drafted: { ...DRAFT, state: "running", ...begun } }),
  // Its repository left the project since: the person picks another.
  "task-draft-moved.operator": drafting({ ...done, project: "docs", member: "github:acme/gone" }),
});
export const NEW_TASK_PANEL_STATES = Object.freeze(Object.keys(NEW_TASK_DRAW));
