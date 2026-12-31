/**
 * A goal as several tasks, as the console reads and plans it (issue #1310, the WorkGoalTasksCalm card, `REQ-NEW-TASK` "A goal"): which
 * projects take one, the automation that would work on its issues, the form's fields and what a confirm asks of the host that
 * keeps the project's roadmap. Everything here is config the operator wrote (projects.json, the triggers file, the env), the
 * roadmap's own read and the plan records: no forge is reached from the console, and nothing is written but the plan, which is
 * the host's to carry out (`@edgehero/pi-dispatch/goal-plan`, whose rules these are).
 */
import { PLAN_ISSUE_MAX_BYTES, PLAN_LINK_FORGES, PLAN_MOVING_MS, PLAN_TASKS_MAX, goalOf, linkedBetween, planLanes } from "@edgehero/pi-dispatch/goal-plan";
import { ITEM_COMMENT_AZURE_UNTESTED, ITEM_MAKE_AZURE_UNTESTED } from "@edgehero/pi-dispatch/roadmap-asks";
import { ASKED_FIRST, timesText } from "@edgehero/pi-dispatch/came-back";
import { followUpPolicyOf } from "@edgehero/pi-dispatch/follow-up";
import { grantMerges } from "@edgehero/pi-dispatch/merge-grant";
import { labelsThatStart, taskMergeOf } from "@edgehero/pi-dispatch/new-task";
import { ROADMAP_DEFAULTS } from "@edgehero/pi-dispatch/projects";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { asWritten, isOff } from "@edgehero/pi-dispatch/triggers";
import { GOAL_LEVELS_MAX, GOAL_SUBGOALS_MAX, isEnded, isGoalId, linksProblem, planGoalId, planGoalName } from "@edgehero/pi-dispatch/goals";
import { formatMicros, parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { FORGE_WORDS, automationName, readTaskTriggers } from "./new-task-view.mjs";
import { escapeInterpreted } from "./panel.mjs";
import { NEARLY_SAME, cameBackFor, nearlySameLines, usedIssue } from "./same-task-view.mjs";
import { PICTURES_ON_ISSUE, picturesOfForm } from "./task-picture-view.mjs";
import { shortRef } from "./words.mjs";

/** The form's fields, flat, so the console's one form reader sends them: the goal, its project and date, then each task's. */
export const GOAL_TASK_FIELDS = Object.freeze(["title", "repository", "text"]);
/** Issue #1697: the pictures of task n, `[{ id, says? }]`. A task of a picture alone is one without a title, and is refused as that. */
const picturesField = (n) => `pictures${n}`;
/** Issue #1698: the issue that takes the place of task n, by its reference, and the task n came back from, as its line names it (`triedOf`). Neither makes a task by itself. */
const useField = (n) => `use${n}`;
const backField = (n) => `back${n}`;
export const GOAL_FIELDS = Object.freeze([
  "project", "goal", "by",
  // Issue #1707: the goal its tasks are for, where there is one already, or the one that this new goal helps.
  "aim", "helps",
  // Issue #1698: the open tasks the form showed as nearly the same, which the preview names.
  "same",
  ...Array.from({ length: PLAN_TASKS_MAX }, (_, i) => [...GOAL_TASK_FIELDS.map((f) => `${f}${i + 1}`), picturesField(i + 1), useField(i + 1), backField(i + 1)]).flat(),
  // `needs3-1`: task 3 needs task 1. A box for each earlier task.
  ...Array.from({ length: PLAN_TASKS_MAX }, (_, i) => Array.from({ length: i }, (_, j) => `needs${i + 1}-${j + 1}`)).flat(),
]);

const given = (v) => typeof v === "string" && v.trim() !== "";

/**
 * The tasks a form's body names, in order: task n is there where any of its fields is, and the tasks are numbered from 1 with
 * none left out between. `{ project, goal, by, tasks: [{ title, member, needs, text, pictures?, use?, back? }], same }` or `{ refusal }`.
 */
export function goalBodyOf(body) {
  const b = body ?? {};
  const tasks = [];
  let gap = false;
  for (let n = 1; n <= PLAN_TASKS_MAX; n += 1) {
    const shown = b[picturesField(n)];
    const pictured = shown !== undefined && shown !== null && !(Array.isArray(shown) && shown.length === 0);
    const use = b[useField(n)];
    const back = b[backField(n)];
    const there = pictured || GOAL_TASK_FIELDS.some((f) => given(b[`${f}${n}`]));
    if (!there) {
      gap = true;
      continue;
    }
    if (gap) return { refusal: `task ${n} comes after one that is empty: number the tasks from 1, with none left out` };
    const needs = [];
    for (let k = 1; k < n; k += 1) if (b[`needs${n}-${k}`] === true || b[`needs${n}-${k}`] === "on") needs.push(k);
    tasks.push({ title: typeof b[`title${n}`] === "string" ? b[`title${n}`] : "", member: typeof b[`repository${n}`] === "string" ? b[`repository${n}`] : "", needs, text: typeof b[`text${n}`] === "string" ? b[`text${n}`] : "", ...(pictured && { pictures: shown }), ...(given(use) && { use }), ...(back !== undefined && back !== null && { back }) });
  }
  return { project: typeof b.project === "string" ? b.project : null, goal: b.goal, by: typeof b.by === "string" && b.by !== "" ? b.by : null, tasks, ...(given(b.aim) && { aim: b.aim }), ...(given(b.helps) && b.helps !== "none" && { helps: b.helps }), same: b.same };
}

/** A plan's goal and tasks as the form's flat body: what the fleet chat's card binds and nothing else. */
export function goalFlatOf({ project, goal, by = null, tasks }) {
  const out = { project, goal, ...(by ? { by } : {}) };
  tasks.forEach((t, i) => {
    const n = i + 1;
    out[`title${n}`] = t.title;
    out[`repository${n}`] = t.member;
    if (t.text) out[`text${n}`] = t.text;
    for (const k of t.needs ?? []) out[`needs${n}-${k}`] = true;
  });
  return out;
}

/** A project's repositories on a forge, as projects.json spells them. */
export const forgeMembersOf = (project) => (Array.isArray(project?.members) ? project.members : []).filter((m) => memberRepo(m) !== null);

/**
 * Why no host would take a goal of `project`, a closed word, or null where one may: `off` (its roadmap is off or there is none),
 * `none` (no schedule keeps it, `run.roadmap`), `switched-off` (that schedule is off), `unread` (the triggers file could not be
 * read). Only the host that serves the project's roadmap schedule opens its issues (roadmap-cadence.mjs).
 */
export function goalKeeperOf(project, entries) {
  if (!project?.roadmap || project.roadmap.mode === "off") return "off";
  if (!Array.isArray(entries)) return "unread";
  // As written, so one switched off is still found, and said to be off.
  const keepers = entries.filter((t) => asWritten(t)?.on?.type === "cron" && asWritten(t)?.run?.roadmap?.project === project.id);
  if (keepers.length === 0) return "none";
  if (keepers.every((t) => isOff(t))) return "switched-off";
  return null;
}

/**
 * The automation that works on a goal's issues, once started: the label automation that drives `project`'s roadmap
 * (`run.roadmapDrive`), else the first label automation of its repositories' forges that is on. Null for none. Its own fields say
 * what it does with each: its review (its merge grant's), its follow-ups, who merges, and one run's limit.
 */
export function goalAutomationOf(project, entries) {
  const kinds = new Set(forgeMembersOf(project).map((m) => memberRepo(m).kind));
  const rows = (Array.isArray(entries) ? entries : []).map((entry, index) => ({ entry: asWritten(entry), index, off: isOff(entry) })).filter(({ entry, off }) => !off && entry?.on?.type === "label" && kinds.has(entry.run?.kind) && typeof entry.run?.flow === "string" && entry.run?.command === undefined);
  const found = rows.find(({ entry }) => entry.run.roadmapDrive?.project === project?.id) ?? rows[0];
  if (found === undefined) return null;
  const { entry, index } = found;
  const run = entry.run;
  let follow = null;
  try { follow = followUpPolicyOf(entry); } catch { follow = null; }
  const review = run.mergeGrant?.review && typeof run.mergeGrant.review === "object" ? { flow: run.mergeGrant.review.flow ?? null, maxCostUsd: run.mergeGrant.review.maxCostUsd ?? null } : null;
  return {
    index, ...(entry.name !== undefined && { name: entry.name }), flow: run.flow, labels: labelsThatStart(entry.on), drives: run.roadmapDrive?.project === project?.id,
    merge: taskMergeOf(run), grant: run.mergeGrant ? { mode: grantMerges(run.mergeGrant) ? "merge" : "shadow" } : null, review,
    follow: follow === null ? null : { mode: follow.mode, maxTries: follow.maxTries, capMicros: follow.capMicros, maxItemMicros: follow.maxItemMicros },
    capMicros: run.maxCostUsd === undefined || isNoLimit(run.maxCostUsd) ? null : parseUsdMicros(String(run.maxCostUsd), "maxCostUsd"),
  };
}

/**
 * The most one task of a goal may cost where drive starts it by itself (the card's rule): a task's own limit with its last
 * review, where follow-ups bound it by `maxItemUsd`; else a run and each round, with a review after each; null where a run has no
 * limit at all, and then no amount is named.
 */
export function goalTaskMostMicros(a) {
  if (a === null || a.capMicros === null) return null;
  const review = a.review?.maxCostUsd ? parseUsdMicros(String(a.review.maxCostUsd), "maxCostUsd") : 0;
  const tries = a.follow?.mode === "on" ? a.follow.maxTries : 0;
  if (a.follow?.mode === "on" && a.follow.maxItemMicros !== null) return a.follow.maxItemMicros + review;
  return (a.capMicros + review) * (1 + tries) + (a.follow?.mode === "on" && a.follow.capMicros !== null ? (a.follow.capMicros - a.capMicros) * tries : 0);
}

/** Whether pi-dispatch opens GitHub's issues as a GitHub App: one that may write nothing by a merge grant's author rule. */
export const githubIsApp = (env) => (env?.GITHUB_AUTH_SOURCE ?? "gh") === "app";

/**
 * Whether a merge grant on the automation would leave every issue of a goal to a person (`author-not-writer`): it holds one, and
 * pi-dispatch opens GitHub's issues as its App, which by the grant's rule may not write. A token's account, or the jobs' account
 * on Forgejo or GitLab, can have write access, and then nothing is refused.
 */
export function grantRefuses(automation, members, env) {
  return automation?.grant !== null && automation?.grant !== undefined && githubIsApp(env) && members.some((m) => memberRepo(m)?.kind === "github");
}

/** Whether drive starts the goal's tasks by itself: the project drives, its real starts are on, and nothing stopped them. */
export const driveStartsOf = (project, drive) => project?.roadmap?.mode === "drive" && drive?.real?.on === true && !drive?.stopped;

/** The Now limit of a project's roadmap, and how many items its Now holds, from the roadmap's read: `{ limit, count }`. */
export function nowOf(project, read) {
  const limit = project?.roadmap?.nowLimit ?? ROADMAP_DEFAULTS.nowLimit;
  const count = Array.isArray(read?.current?.roadmap?.lanes?.now) ? read.current.roadmap.lanes.now.length : null;
  return { limit, count, set: project?.roadmap?.nowLimit !== undefined };
}

/** Where each task goes, from the roadmap's read: Now while it has room, then Next (`planLanes`). */
export const goalLanesOf = (count, now) => planLanes(count, { nowCount: now.count ?? 0, nowLimit: now.limit });

/** A goal's words judged for a project as projects.json has it: `goalOf`'s answer, and the issue's whole text kept to what a forge takes. */
export function goalOfProject(parsed, project) {
  const got = goalOf({ goal: parsed.goal, by: parsed.by, tasks: parsed.tasks }, { members: forgeMembersOf(project) });
  if (got.refusal) return got;
  // Its text with what it needs under it, which a forge takes up to 8 KiB of: room is kept for the line that names them.
  const over = got.tasks.find((t) => Buffer.byteLength(t.text, "utf8") > PLAN_ISSUE_MAX_BYTES - 1024);
  if (over) return { refusal: `Task ${over.n}'s text is ${Buffer.byteLength(over.text, "utf8")} bytes; with what it needs under it, it may be ${PLAN_ISSUE_MAX_BYTES - 1024}` };
  return got;
}

/** Each forge's repositories as a sentence: "3 issues in acme/api and 1 in acme/api-docs". */
export function opensWords(tasks) {
  const by = new Map();
  for (const t of tasks) by.set(t.member, (by.get(t.member) ?? 0) + 1);
  const parts = [...by.entries()].map(([member, n], i) => `${n}${i === 0 ? ` ${n === 1 ? "issue" : "issues"}` : ""} in ${memberRepo(member).repo}`);
  return parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** The account that opens them, in words: pi-dispatch's own on each forge it uses. */
export function accountWords(tasks, env) {
  const kinds = [...new Set(tasks.map((t) => memberRepo(t.member).kind))];
  if (kinds.length === 1 && kinds[0] === "github" && githubIsApp(env)) return "pi-dispatch's own account, the GitHub App";
  return `pi-dispatch's own ${kinds.map((k) => (k === "github" && githubIsApp(env) ? "GitHub App" : `${FORGE_WORDS[k]} account`)).join(" and ")}`;
}

/** "1 and 2", "1, 2 and 3". */
export const numbersWords = (ns) => (ns.length < 2 ? ns.join("") : `${ns.slice(0, -1).join(", ")} and ${ns.at(-1)}`);

/** What waits on what, in words: "task 3 is blocked by 1 and 2, task 4 by 3"; null where nothing does. */
export function linksWords(tasks) {
  const with_ = tasks.filter((t) => t.needs.length > 0);
  if (with_.length === 0) return null;
  return with_.map((t, i) => `task ${t.n} ${i === 0 ? "is blocked by" : "by"} ${numbersWords(t.needs)}`).join(", ");
}

/**
 * Where what waits on what is words in the issue's text, not a link: GitLab, Azure DevOps, between two forges, and between two
 * GitHub repositories until the App's token is measured there (`linkedBetween`, the host's own rule).
 */
export function textNeeds(tasks) {
  return tasks.filter((t) => t.needs.some((k) => !linkedBetween(t.member, tasks[k - 1].member))).map((t) => t.n);
}

/**
 * Whether some task of a project whose forge members are `members` may need another in words (`linkedBetween`): a forge with no
 * link here, two forges, or two GitHub repositories. The goal's form then says where a need stands in its text.
 */
export const needsMayBeText = (members) => members.some((a) => members.some((b) => !linkedBetween(a, b)));

/** Whether a goal has a GitHub need on another GitHub repository, which stands in its text while GitHub's link is written. */
const githubAcross = (tasks) => PLAN_LINK_FORGES.includes("github") && tasks.some((t) => memberRepo(t.member).kind === "github" && t.needs.some((k) => memberRepo(tasks[k - 1].member).kind === "github" && !linkedBetween(t.member, tasks[k - 1].member)));

export const moneyWords = (micros) => formatMicros(micros);
export { automationName };

/**
 * What the goal's form is drawn from, by the files as they are now: `{ projects, project, members, keeper, keeperIndex, automation,
 * grant }`. `projects` every project with a repository on a forge (a goal opens issues); `project` the one the address
 * names, or the only one there is, else null; `keeper` why no machine would take one (`goalKeeperOf`); `grant` whether a merge grant
 * would leave every task to a person. `projects` null where projects.json could not be read.
 */
export function goalPlaces({ projects, entries, env = {}, query = {} }) {
  if (!Array.isArray(projects)) return null;
  const rows = projects.filter((p) => typeof p?.id === "string" && forgeMembersOf(p).length > 0);
  const named = typeof query.project === "string" ? projects.find((p) => p?.id === query.project) ?? null : rows.length === 1 ? rows[0] : null;
  if (named === null) return { projects: rows, project: null };
  const members = forgeMembersOf(named);
  const keeper = goalKeeperOf(named, entries);
  const keeperIndex = Array.isArray(entries) ? entries.findIndex((t) => asWritten(t)?.on?.type === "cron" && asWritten(t)?.run?.roadmap?.project === named.id) : -1;
  const automation = goalAutomationOf(named, entries);
  return {
    projects: rows, project: { id: named.id, roadmap: named.roadmap ?? null, ...(named.progress !== undefined && { progress: named.progress }) }, members, keeper, keeperIndex: keeperIndex < 0 ? null : keeperIndex, automation,
    grant: grantRefuses(automation, members, env),
  };
}

/** The refusals a goal meets, each in the card's words (`p-wgn-refused`). Each ends with what was made: nothing. */
export const GOAL_REFUSALS = Object.freeze({
  off: (p) => `${p} has no roadmap, so there is no Now or Next to place tasks in. Turn one on in its Settings, or add one task at a time. Nothing was made`,
  none: (p) => `no automation keeps ${p}'s roadmap (a schedule with run.roadmap for it), and the machine that runs one opens a goal's issues, so no machine can. Add one first. Nothing was made`,
  "switched-off": (p) => `the machine that runs a project's roadmap automation opens its issues. On ${p} that automation is off, so no machine can. Turn it on first. Nothing was made`,
  unread: (p) => `the triggers file could not be read, so which machine keeps ${p}'s roadmap is not known. Nothing was made`,
  grant: (a) => `${a} holds a merge grant, which merges only where the person who opened the issue may write to the repository. pi-dispatch opens these issues as a GitHub App, which may not, so it would leave each of them to you. Nothing was made. With a token's account that may write, nothing is refused`,
});

const projectsOf = (ctx) => {
  const got = ctx.a.rm?.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
  return Array.isArray(got?.projects) ? got.projects : null;
};
const entriesOf = (ctx) => readTaskTriggers({ path: ctx.a.paths.triggersPath, fs: ctx.fs }).entries ?? null;
/** The action's clock: the console's own, which a test passes. */
export const clock = (ctx) => (typeof ctx.now === "function" ? ctx.now() : Date.now());
export const dateWords = (iso) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const tasksWord = (ns) => `${ns.length === 1 ? "task" : "tasks"} ${numbersWords(ns)}`;
const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
/**
 * Why what a task needs stands in its text, by the forges a goal's issues go to. GitHub's link is written since it was measured on
 * github.com (`GITHUB_BLOCKED_BY_MEASURED`); its sentence stays for a build that has it off, so the preview never says a link it
 * does not write.
 */
const linkWhy = (kinds, tasks) => {
  const why = [kinds.has("github") && !PLAN_LINK_FORGES.includes("github") ? `GitHub's "blocked by" link waits until it is measured on github.com` : null, githubAcross(tasks) ? "GitHub's link to another repository waits until the GitHub App's token is measured there" : null, kinds.has("gitlab") || kinds.has("azure") ? "GitLab's and Azure DevOps' wait for their labs (#1661, #1253)" : null, kinds.size > 1 ? "between two forges it is always the text" : null].filter(Boolean);
  return why.length === 0 ? "" : `${upper(why.join("; "))}.`;
};

/**
 * The goal a plan is for (`aim`) or helps (`helps`), as the goals are now: `{ aim, helps, line }`, or `{ refusal, status? }`. One that helps another is held
 * to the rules of which goals may help which, as any goal is, before anything is made.
 */
async function goalsOfPlan({ aim = null, helps = null }, goal, entry, ctx) {
  const id = aim ?? helps;
  if (id === null) return { aim, helps, line: null };
  if (!isGoalId(id)) return { refusal: "the goal must be one of Goals, by its id; nothing was made" };
  const got = await ctx.a.goals?.over?.((read) => {
    const it = read.goals.get(id) ?? null;
    if (it === null || isEnded(it)) return { none: true };
    const mine = { id: planGoalId("0".repeat(16)), name: planGoalName(goal.goal), helps: [id], projects: [entry.id], parts: [] };
    return { name: it.name, problem: aim !== null ? null : linksProblem(new Map([...read.goals, [mine.id, mine]]), [mine.id]) };
  }, { fresh: true });
  if (got === undefined || got.unreadable) return { refusal: "the goals could not be read, so whether this one is still there is not known; nothing was made", status: 503, state: "valkey" };
  if (got.none) return { refusal: "the goal you picked is not there any more: reload the page and pick another. Nothing was made" };
  if (got.problem) return { refusal: `${got.problem.why === "many" ? `${escapeInterpreted(got.name)} has ${GOAL_SUBGOALS_MAX} goals under it already, the most one has` : `${escapeInterpreted(got.name)} stands ${GOAL_LEVELS_MAX} levels deep already, the most there are`}: pick another. Nothing was made` };
  return { aim, helps: aim === null ? helps : null, line: aim === null ? `It is a goal of its own, which helps ${escapeInterpreted(got.name)}` : `They belong to the goal ${escapeInterpreted(got.name)}, and no new goal is made` };
}

/**
 * What a person chose for a task that looks like one they have (issue #1698): `{ goal, lines }`, the goal with `use`, the issue that takes the task's place, or `back`, what
 * was tried of one that came back, on its tasks, and the preview's lines of them. Or a refusal, `{ refusal, status? }`.
 */
async function chosenOf(goal, parsed, project, ctx) {
  const asked = goal.tasks.map((task, i) => ({ task, use: parsed.tasks[i].use, back: parsed.tasks[i].back }));
  if (asked.every(({ use, back }) => use === undefined && back === undefined)) return { goal, lines: [] };
  const entries = entriesOf(ctx) ?? [];
  const tasks = [];
  const lines = [];
  for (const { task, use, back } of asked) {
    if (use !== undefined && back !== undefined) return { refusal: `task ${task.n} goes to an issue you have or came back, not both; nothing was made` };
    if (use !== undefined) {
      const at = await usedIssue(use, { task, project, entries }, ctx);
      if (at.refusal) return at;
      tasks.push({ ...task, use: at.ref });
      lines.push(`Task ${task.n} goes to ${shortRef(at.ref)}${at.title === null ? "" : `, ${escapeInterpreted(at.title)}`}, as a comment with pi-dispatch's own ${FORGE_WORDS[memberRepo(task.member).kind]} account: no issue opens for it, and nothing starts from the comment`);
      continue;
    }
    const again = await cameBackFor(back, { title: task.title, body: task.text, member: task.member, project }, ctx);
    if (again?.refusal) return { ...again, refusal: `Task ${task.n}: ${again.refusal}` };
    tasks.push(again === null ? task : { ...task, text: again.body, back: again.tried });
    if (again !== null) lines.push(`Task ${task.n} came${again.said.slice("Came".length)}`);
  }
  const held = goalOfProject({ goal: goal.goal, by: goal.by, tasks }, project);
  return held.refusal ? { refusal: `${held.refusal.replace("'s text ", "'s text with what was tried ")}; nothing was made` } : { goal: held, lines };
}

/**
 * What a goal comes to, judged now (the preview and the fleet chat's card take the same): `{ project, entry, goal, automation,
 * lanes, now, drive, lines, note, most }` or `{ refusal, status? }`.
 */
export async function planGoal(body, ctx) {
  const parsed = goalBodyOf(body);
  if (parsed.refusal) return { refusal: `${parsed.refusal}; nothing was made` };
  const projects = projectsOf(ctx);
  if (projects === null) return { refusal: "the projects file could not be read, so where these tasks would go is not known; nothing was made" };
  const entry = projects.find((p) => p?.id === parsed.project);
  if (entry === undefined) return { refusal: "pick one of the projects this deployment has; nothing was made" };
  // Issue #1697: the pictures of each task as they are kept now.
  for (const [i, task] of parsed.tasks.entries()) {
    if (task.pictures === undefined) continue;
    const came = await picturesOfForm(task.pictures, ctx.a.taskPictures);
    if (came.refusal) return { ...came, refusal: `Task ${i + 1}: ${came.refusal}` };
    task.pictures = came.pictures;
  }
  if (new Set(parsed.tasks.flatMap((t) => (t.pictures ?? []).map((p) => p.id))).size !== parsed.tasks.reduce((n, t) => n + (t.pictures ?? []).length, 0)) return { refusal: "one picture stands with two tasks: add it to each; nothing was made" };
  const plain = goalOfProject({ ...parsed, tasks: parsed.tasks.map(({ use, back, ...task }) => task) }, entry);
  if (plain.refusal) return { refusal: `${plain.refusal}; nothing was made` };
  const chosen = await chosenOf(plain, parsed, entry, ctx);
  if (chosen.refusal) return chosen;
  const { goal } = chosen;
  const linked_ = await goalsOfPlan(parsed, goal, entry, ctx);
  if (linked_.refusal) return linked_;
  const entries = entriesOf(ctx);
  const keeper = goalKeeperOf(entry, entries);
  if (keeper !== null) return { refusal: GOAL_REFUSALS[keeper](entry.id) };
  const automation = goalAutomationOf(entry, entries);
  if (grantRefuses(automation, goal.tasks.map((t) => t.member), ctx.a.env)) return { refusal: GOAL_REFUSALS.grant(automationName(automation)) };
  const read = await ctx.a.roadmap.read(entry.id);
  if (read.unreadable) return { refusal: "the deployment's Valkey did not answer the read of this roadmap, so where these tasks would go is not known; nothing was made: try again", status: 503, state: "valkey" };
  if (read.current?.corrupt) return { refusal: `${entry.id}'s stored roadmap does not decode; nothing was made: look at it with pi-dispatch doctor` };
  const now = nowOf(entry, read);
  const lanes = goalLanesOf(goal.tasks.length, now);
  const into = (lane) => goal.tasks.filter((_, i) => lanes[i] === lane).map((t) => t.n);
  const inNow = into("now");
  const inNext = into("next");
  const drive = driveStartsOf(entry, read.drive);
  const until = dateWords(clock(ctx) + PLAN_MOVING_MS);
  const p = entry.id;
  const label = automation === null ? null : automation.labels.join(" or ");
  const kinds = new Set(goal.tasks.map((t) => memberRepo(t.member).kind));
  const fresh = goal.tasks.filter((t) => t.use === undefined);
  const linked = linksWords(goal.tasks);
  const worded = textNeeds(goal.tasks);
  const most = drive ? goalTaskMostMicros(automation) : null;
  const lines = [
    ...(fresh.length === 0 ? ["Opens no issue: each task goes to one that is there"] : [`Opens ${opensWords(fresh)}, in this order, with ${accountWords(fresh, ctx.a.env)}`]),
    ...chosen.lines,
    inNow.length === 0 ? `Puts every task into Next, in order, after what is there: Now is full (${now.count ?? "?"} of ${now.limit})` : `Puts ${tasksWord(inNow)} into Now, which then holds ${(now.count ?? 0) + inNow.length} of its ${now.limit}${inNext.length === 0 ? "" : `, and ${tasksWord(inNext)} into Next`}`,
    ...(linked === null ? [] : [worded.length === goal.tasks.filter((t) => t.needs.length > 0).length ? `Says what waits on what in the issues' own text, "Needs #12": ${linked}. ${linkWhy(kinds, goal.tasks)}`.trim() : `Links what waits on what: ${linked}${worded.length === 0 ? "" : `. For ${tasksWord(worded)} it stands in the issue's own text, "Needs #12". ${linkWhy(kinds, goal.tasks)}`}`.trim()]),
    ...(inNext.length === 0 ? [] : [drive ? `${upper(tasksWord(inNext))} ${inNext.length === 1 ? "goes" : "go"} into Now by ${inNext.length === 1 ? "itself" : "themselves"}, and drive starts each once what it needs has closed: until ${until} at the latest, or until you close the plan` : `${upper(tasksWord(inNext))} then ${inNext.length === 1 ? "goes" : "go"} into Now by ${inNext.length === 1 ? "itself" : "themselves"}, one each time an issue of the plan closes and Now has room: until ${until} at the latest, or until you close the plan`]),
    drive
      ? `Drive starts ${inNow.length === 0 ? "each" : tasksWord(inNow)} by itself, one at each update of the roadmap, with ${automationName(automation)}. No label is added`
      : `Starts nothing and adds no label. ${automation === null ? `No automation here starts on a label, so each issue says that none takes it yet` : `${p}'s drive is ${entry.roadmap?.mode === "drive" ? "in shadow" : "not on"}: start one with its label, ${label}. If a person turns its real starts on later, drive starts what stands in Now, these too, each once what it needs has closed`}`,
    ...(linked_.line === null ? [] : [linked_.line]),
    ...(goal.tasks.some((t) => t.pictures !== undefined) ? [`Pictures go with ${tasksWord(goal.tasks.filter((t) => t.pictures !== undefined).map((t) => t.n))}: pi gets them as files in each run of that task, so its model may see them`, PICTURES_ON_ISSUE] : []),
    `${p}'s own goals, on its Roadmap, stay as they are`,
    "Audited as plan-create, one row an issue, with your name",
    `A machine that keeps ${p}'s roadmap takes it within 15 minutes, or nothing is made`,
    ...(fresh.some((t) => memberRepo(t.member).kind === "azure") ? [ITEM_MAKE_AZURE_UNTESTED] : []),
    ...(goal.tasks.some((t) => t.use !== undefined && memberRepo(t.member).kind === "azure") ? [ITEM_COMMENT_AZURE_UNTESTED] : []),
    // Issue #1698: what the form showed as nearly the same and open and nobody used, so that nobody makes a second one without having read of it.
    ...(await nearlySameLines((Array.isArray(parsed.same) ? parsed.same : []).filter((ref) => !goal.tasks.some((t) => t.use !== undefined && typeof ref === "string" && t.use.toLowerCase() === ref.toLowerCase())), entry, ctx)),
    ...(drive ? goal.tasks.filter((t) => (t.back?.length ?? 0) >= ASKED_FIRST).map((t) => `Task ${t.n} came back ${timesText(t.back)}, and drive starts it as the others: to have the issue alone, take it out and make it as one task`) : []),
  ];
  const each = automation?.capMicros ?? null;
  const note = !drive
    ? "Making and placing them costs nothing. A run you start holds its own limit then."
    : most === null
      ? `No dollar amount limits them: ${automation?.capMicros === null ? "its runs have no limit of their own" : "a run's limit is all there is"}, and each run's turn limit and its idle limit still end it. A start lost to a crash may cost that again. Nothing is held before a run starts. To stop it: Switch real starts off, or Close plan for the ones not in Now yet.`
      : `Each run holds 1 job slot and up to $${moneyWords(each)} when it starts. With its follow-ups and reviews one task may cost up to $${moneyWords(most)}: $${moneyWords(most * goal.tasks.length)} for the ${goal.tasks.length}. A start lost to a crash may cost that again. Nothing is held before a run starts. To stop it: Switch real starts off, or Close plan for the ones not in Now yet.`;
  return { project: entry, goal: { ...goal, aim: linked_.aim, helps: linked_.helps }, automation, lanes, now, drive, lines, note, most: most === null ? null : most * goal.tasks.length, forges: [...kinds] };
}

/**
 * The fleet chat's card of a goal (issue #1310, WorkGoalTasksCalm's `p-wgn-chat`), from what `planGoal` judged: each task with its repository,
 * where it goes and what it needs, its text under it, then what its Confirm does, as the preview says it. At most 12 rows: the eight
 * tasks and four of what it does.
 */
export function planCardOf(planned) {
  const { project, goal, lanes } = planned;
  // A row's name is short and a label's (the card draws it small): the task's number; its title leads its words.
  const tasks = goal.tasks.map((t, i) => [`Task ${t.n}`, `${t.title}\n${memberRepo(t.member).repo}, ${lanes[i] === "now" ? "Now" : "Next"}${t.needs.length === 0 ? "" : `, after ${numbersWords(t.needs.map((k) => `task ${k}`))}`}\n${t.text === "" ? "(no text)" : t.text.slice(0, 2150)}`]);
  const [opens, places, ...rest] = planned.lines;
  const links = rest.find((l) => l.startsWith("Links ") || l.startsWith("Says what waits"));
  const starts = rest.find((l) => l.startsWith("Starts nothing") || l.startsWith("Drive starts"));
  const same = rest.find((l) => l.startsWith(NEARLY_SAME));
  return {
    title: `A plan for ${project.id}, ${goal.tasks.length} ${goal.tasks.length === 1 ? "task" : "tasks"}: ${goal.goal}`.slice(0, 200),
    rows: [...tasks, ["Opens and places", `${opens}. ${places}${same ? `. ${same}` : ""}`], ...(links ? [["Links", links]] : []), ["Starts", starts ?? ""], ["Audited", "an issue a row, with your name, through the Assistant"]].filter(([, v]) => v !== "").slice(0, 12),
    foot: "Nothing is made until you confirm.",
  };
}

/**
 * The project whose goals the automation at `index` works on (issue #1310, its chain's Plan): one with a roadmap that is on, whose
 * goal automation (`goalAutomationOf`) it is. Null where it works on no project's goals.
 */
export function chainProjectOf({ projects, entries, index }) {
  if (!Array.isArray(projects) || !Array.isArray(entries)) return null;
  return projects.find((p) => p?.roadmap && p.roadmap.mode !== "off" && goalAutomationOf(p, entries)?.index === index)?.id ?? null;
}

/** Plans over 30 days at `now`: the open ones, and those confirmed or ended within them. */
export const plansWithin = (plans, now) => (Array.isArray(plans) ? plans : []).filter((p) => p.state !== "expired" && (["asked", "making", "open"].includes(p.state) || Math.max(Date.parse(p.at), Date.parse(p.endedAt ?? p.at)) >= now - 30 * 86_400_000));
