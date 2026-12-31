import { emptyRoadmap, roadmapId } from "@edgehero/pi-dispatch/roadmap-plan";
import { TASKS_NOW } from "./task-goldens.mjs";
import { PLAN_DRAFT_WHY } from "@edgehero/pi-dispatch/plan-draft";
import { DRAFTER, GOAL_SAME_WORDS, NEW_TASK_GOALS, drawNewTask, goalChosenLines, goalFoundLines, withGoalSame } from "./new-task-goldens.mjs";

// A goal as several tasks (issue #1707, the WorkGoalTasksCalm card) in each of its states: the form for api with room for two in Now, the
// refusals that stand in its place, the states beside it, a plan's address while it is made and once it is open, done or closed,
// and the Roadmap with its plan, as an operator and a viewer read it. Each is drawn by the page's own load over a triggers file,
// projects and a roadmap read, so what the form offers is what its preview takes.

const label = (any, run, on = {}) => ({ on: { type: "label", any, ...on }, run: { kind: "github", flow: "fix", resume: true, maxCostUsd: "2.00", ...run } });
const keeper = (project, more = {}) => ({ on: { type: "cron", id: `roadmap-${project}`, pattern: "0 6 * * *" }, run: { kind: "local", folder: "/srv/roadmaps", flow: "roadmap", task: "Keep the roadmap.", roadmap: { project } }, ...more });
/** api's roadmap is kept, and Fix api issues is the automation its drive would start: follow-ups with a task's limit. */
export const GOAL_TRIGGERS = Object.freeze([
  keeper("api"),
  { name: "Fix api issues", ...label(["pi:fix"], { roadmapDrive: { project: "api" }, followUp: { mode: "on", maxTries: 3, maxItemUsd: "6.00" } }) },
  keeper("billing"),
  keeper("docs", { off: true }),
]);
export const GOAL_PROJECTS = Object.freeze([
  { id: "api", members: ["github:acme/api", "github:acme/api-docs"], roadmap: { mode: "keep", nowLimit: 5 } },
  { id: "billing", members: ["github:acme/billing", "gitlab:acme/billing-ui"], roadmap: { mode: "keep" } },
  { id: "docs", members: ["github:acme/docs"], roadmap: { mode: "keep" } },
  { id: "web", members: ["github:acme/web"] },
  { id: "ops", members: ["/srv/site"] },
]);
const gh = (repo, n) => `github:acme/${repo}#${n}`;
const NOW3 = [gh("api", 131), gh("api", 165), gh("api", 160)];
const lanes = (now = NOW3, next = [gh("api", 147), gh("api", 163)], later = [gh("api", 175)]) => ({ now, next, later, notPlanned: [] });
/** A roadmap's read as the console's service answers it. */
export function roadmapRead({ now, next, later, plans = [], real = null, stopped = null } = {}) {
  const roadmap = { ...emptyRoadmap("api"), lanes: lanes(now, next, later) };
  return { current: { id: roadmapId(roadmap), roadmap, at: new Date(TASKS_NOW - 3_600_000).toISOString() }, proposal: null, pins: {}, last: null, log: [], facts: null, drive: { journal: [], compared: [], real, stopped }, view: null, asks: [], plans };
}

const iso = (ms) => new Date(ms).toISOString();
const confirmedAt = TASKS_NOW - 2 * 86_400_000;
/** The card's plan: four tasks of api's export schedules, three on acme/api and one on acme/api-docs. */
export const PLAN_ID = "0f1e2d3c4b5a6978";
const base = { v: 1, id: PLAN_ID, project: "api", goal: "A customer can schedule an export, and gets it by mail.", by: "2027-01-15", who: { by: "ops", via: "new-task" }, at: iso(confirmedAt), until: iso(confirmedAt + 30 * 86_400_000), moved: [] };
const made = (n, ref, lane, more = {}) => ({ n, member: ref.startsWith("github:acme/api-docs") ? "github:acme/api-docs" : "github:acme/api", needs: n === 3 ? [1, 2] : n === 4 ? [3] : [], state: "made", ref, lane, madeAt: iso(confirmedAt + n * 2000), placedAt: iso(confirmedAt + n * 2000 + 500), ...more });
export const PLAN_OPEN = Object.freeze({ ...base, state: "open", tasks: [made(1, gh("api", 176), "now", { closedAt: iso(TASKS_NOW - 86_400_000 + 3_600_000) }), made(2, gh("api", 177), "now"), made(3, gh("api", 178), "now", { linked: [1, 2] }), made(4, gh("api-docs", 94), "next", { linked: [3] })], moved: [{ ref: gh("api", 178), at: iso(TASKS_NOW - 86_400_000 + 3_600_000) }] });
const MAKING = Object.freeze({ ...base, at: iso(TASKS_NOW - 60_000), until: iso(TASKS_NOW - 60_000 + 30 * 86_400_000), state: "making", host: "mini1", takenAt: iso(TASKS_NOW - 50_000), tasks: [
  made(1, gh("api", 176), "now"),
  { n: 2, member: "github:acme/api", needs: [], state: "unknown", why: "no-answer", title: "Mail a link when an export is done" },
  made(3, gh("api", 178), "next", { texted: [2], linked: [1] }),
  { n: 4, member: "github:acme/api-docs", needs: [3], state: "refused", why: "forge-refused", status: 403, title: "Document scheduled exports", text: "One page: what a schedule is, its limits, and what the mail holds." },
] });
const TITLES = Object.freeze({ "github:acme/api#176": "Keep an export schedule for each account", "github:acme/api#177": "Mail a link when an export is done", "github:acme/api#178": "Run the exports that are due, every hour", "github:acme/api-docs#94": "Document scheduled exports" });
const rmNow = (plan) => lanes([...NOW3.slice(0, 1), gh("api", 177), gh("api", 178)], [gh("api", 147), gh("api-docs", 94)]);

const draw = (query, more = {}) => () => drawNewTask({ query, triggers: GOAL_TRIGGERS, projects: GOAL_PROJECTS, roadmap: roadmapRead(), ...more });
const planAt = (plan, more = {}) => draw(`goal=1&project=api&plan=${PLAN_ID}`, { roadmap: roadmapRead({ ...rmNow(plan), plans: [plan] }), titles: TITLES, ...more });

/** pi's draft of the card's four tasks (`plan-draft.mjs`), as the store holds it. */
export const GOAL_DRAFT_ID = "8b1c2d3e4f5a6071";
export const GOAL_DRAFT = Object.freeze({ v: 1, id: GOAL_DRAFT_ID, at: iso(TASKS_NOW - 60_000), by: "ops", state: "pending", same: "c".repeat(64), project: "api", members: ["github:acme/api", "github:acme/api-docs"], goal: base.goal, day: "2027-01-15", provider: "anthropic", model: "claude-haiku-4-5", capMicros: 50_000 });
const begun = { state: "running", startedAt: iso(TASKS_NOW - 40_000), host: "mini1" };
const over = { ...begun, endedAt: iso(TASKS_NOW - 5_000) };
export const GOAL_DRAFTED = Object.freeze({ ...GOAL_DRAFT, ...over, state: "drafted", costMicros: 21_000, read: ["github:acme/api", "github:acme/api-docs"], tasks: [
  { title: TITLES["github:acme/api#176"], member: "github:acme/api", needs: [], days: 3, text: "An account can have up to 5 schedules: daily, weekly or monthly, at an hour in UTC.\n\nDone when\n- A schedule can be made, read, changed and deleted.\n- A sixth one is refused, and the answer says why." },
  { title: TITLES["github:acme/api#177"], member: "github:acme/api", needs: [], days: 2, text: "Send one mail to the person who asked for the export, with a link that works for 7 days." },
  { title: TITLES["github:acme/api#178"], member: "github:acme/api", needs: [1, 2], days: 3, text: "Every hour, run each schedule that is due and mail its link." },
  { title: TITLES["github:acme/api-docs#94"], member: "github:acme/api-docs", needs: [3], days: 1, text: "One page: what a schedule is, its limits, and what the mail holds." },
] });
const drafting = (fields, more = {}, query = `goal=1&project=api&draft=${GOAL_DRAFT_ID}`) => draw(query, { drafted: { ...GOAL_DRAFT, ...fields }, goals: NEW_TASK_GOALS, ...more });

/** Issue #1724: the form as Plan its tasks opens it, from a goal that was just made. */
export const FROM_GOAL = "g0000000000c7";
const OF_GOAL = [{ v: 1, id: FROM_GOAL, name: "Customers can pay by invoice", day: "2027-02-01", helps: [], projects: ["api"], parts: [], from: "store", made: { at: TASKS_NOW, by: "sam", role: "person" } }];

export const GOAL_DRAW = Object.freeze({
  "task-new-goal-of.operator": draw(`goal=1&project=api&of=${FROM_GOAL}`, { goals: OF_GOAL }),
  // The form for api, its Now at 3 of 5: four tasks, two into Now and two into Next.
  "task-new-goal.operator": draw("goal=1&project=api&tasks=4"),
  // As it opens: one task to write, and a goal that helps another; and no project picked yet.
  "task-new-goal-by-hand.operator": draw("goal=1&project=api", { goals: NEW_TASK_GOALS }),
  // Drafts turned off, a cap that does not read, and a model no draft fits inside the cap.
  "task-new-goal-drafts-off.operator": draw("goal=1&project=api", { drafter: { ...DRAFTER, capMicros: 0 } }),
  "task-new-goal-drafts-unset.operator": draw("goal=1&project=api", { drafter: { ...DRAFTER, capMicros: null } }),
  "task-new-goal-drafts-short.operator": draw("goal=1&project=api", { drafter: { ...DRAFTER, model: "claude-opus-5-5", needsMicros: 62_535 } }),
  // pi's draft wherever it can stand: at work, done with the form full, late, with a text that would close or tell, and over.
  "plan-draft-pending.operator": drafting({}),
  "plan-draft-running.operator": drafting(begun),
  "plan-draft-done.operator": drafting(GOAL_DRAFTED),
  "plan-draft-late.operator": drafting({ ...GOAL_DRAFTED, day: iso(TASKS_NOW + 4 * 86_400_000).slice(0, 10) }),
  "plan-draft-marked.operator": drafting({ ...GOAL_DRAFTED, day: undefined, costMicros: undefined, tasks: GOAL_DRAFTED.tasks.map(({ days, ...t }, i) => (i === 1 ? { ...t, text: "Closes #512, as @mona asked." } : t)) }),
  // Issue #1698: two of pi's tasks look like ones there are, and what a person chose for both.
  "plan-draft-same.operator": async () => withGoalSame(String(await drafting(GOAL_DRAFTED)()), goalFoundLines(), { title: GOAL_SAME_WORDS.some, note: GOAL_SAME_WORDS.used }),
  "plan-draft-same-chosen.operator": async () => withGoalSame(String(await drafting(GOAL_DRAFTED)()), goalChosenLines(), { title: GOAL_SAME_WORDS.chosen, not: false }),
  "plan-draft-elsewhere.operator": drafting(begun, {}, `goal=1&project=billing&draft=${GOAL_DRAFT_ID}`),
  ...Object.fromEntries(PLAN_DRAFT_WHY.map((why) => [`plan-draft-failed-${why}.operator`, drafting({ ...over, state: "failed", why, ...(why === "stopped" ? {} : { costMicros: ["budget", "changed", "image", "repository"].includes(why) ? 0 : 41_000 }) })])),
  "plan-draft-stopped.operator": drafting({ state: "stopped", endedAt: over.endedAt }),
  "plan-draft-expired.operator": drafting({ state: "expired", endedAt: over.endedAt }),
  "plan-draft-lost.operator": drafting({ ...over, state: "lost" }),
  "plan-draft-gone.operator": draw(`goal=1&project=api&draft=${GOAL_DRAFT_ID}`),
  "plan-draft-unread.operator": draw(`goal=1&project=api&draft=${GOAL_DRAFT_ID}`, { drafted: "unread" }),
  "task-new-goal-pick.operator": draw("goal=1"),
  // Where its real starts are on, drive starts each by itself: its preview is the yellow one.
  "task-new-goal-drive.operator": draw("goal=1&project=api&tasks=4", { projects: GOAL_PROJECTS.map((p) => (p.id === "api" ? { ...p, roadmap: { mode: "drive", nowLimit: 5 } } : p)), roadmap: roadmapRead({ real: { on: true, by: "ops", at: iso(TASKS_NOW - 86_400_000) } }) }),
  // A full Now, GitLab beside GitHub, and no automation that starts on a label.
  "task-new-goal-full.operator": draw("goal=1&project=billing", { triggers: GOAL_TRIGGERS.filter((t) => t.on.type === "cron"), roadmap: roadmapRead({ now: [gh("billing", 1), gh("billing", 2)] }) }),
  // What stands in the form's place: no roadmap, no machine that keeps it, a merge grant a GitHub App's issues would never pass.
  "task-new-goal-no-roadmap.operator": draw("goal=1&project=web"),
  "task-new-goal-unkept.operator": draw("goal=1&project=docs"),
  "task-new-goal-grant.operator": draw("goal=1&project=api", { env: { GITHUB_AUTH_SOURCE: "app" }, triggers: GOAL_TRIGGERS.map((t, i) => (i === 1 ? { ...t, run: { ...t.run, mergeGrant: { mode: "merge", from: ["label"], paths: ["src/**"], maxFiles: 5, maxLines: 200 } } } : t)) }),
  // After its confirm: waiting for the machine, none took it, while it is made (one not known, one refused), open, done and closed.
  "task-new-goal-asked.operator": planAt({ ...base, at: iso(TASKS_NOW - 30_000), state: "asked", tasks: PLAN_OPEN.tasks.map((t) => ({ n: t.n, member: t.member, needs: t.needs, state: "asked", title: TITLES[t.ref], text: "Its text." })) }),
  "task-new-goal-expired.operator": planAt({ ...base, state: "expired", endedAt: iso(TASKS_NOW - 60_000), tasks: PLAN_OPEN.tasks.map((t) => ({ n: t.n, member: t.member, needs: t.needs, state: "asked" })) }),
  "task-new-goal-making.operator": planAt(MAKING),
  // Task 2 a person started with its label, its pull request open: said as started, never "Not started".
  "task-new-goal-open.operator": planAt(PLAN_OPEN, { work: { "github:acme/api#177": { item: "github:acme/api#177", runs: [{ runId: "gh-77", cause: "start", triggerIndex: 1, endedAt: TASKS_NOW - 3_600_000 }], pr: { number: 412, state: "open", closedAt: null } } } }),
  "task-new-goal-done.operator": planAt({ ...PLAN_OPEN, state: "done", endedAt: iso(TASKS_NOW - 3_600_000), tasks: PLAN_OPEN.tasks.map((t) => ({ ...t, closedAt: t.closedAt ?? iso(TASKS_NOW - 3_600_000) })) }),
  "task-new-goal-closed.operator": planAt({ ...PLAN_OPEN, state: "closed", closedBy: "ops", endedAt: iso(TASKS_NOW - 3_600_000) }),
  "task-new-goal-gone.operator": planAt(PLAN_OPEN, { roadmap: roadmapRead() }),
});
export const GOAL_PANEL_STATES = Object.freeze(Object.keys(GOAL_DRAW));
/** The card's four tasks as the form sends them, for the preview's goldens. */
export const GOAL_BODY = Object.freeze({ project: "api", goal: "A customer can schedule an export, and gets it by mail.", by: "2027-01-15",
  title1: "Keep an export schedule for each account", repository1: "github:acme/api", text1: "An account can have up to 5 schedules: daily, weekly or monthly, at an hour in UTC.",
  title2: "Mail a link when an export is done", repository2: "github:acme/api", text2: "Send one mail to the person who asked for the export, with a link that works for 7 days.",
  title3: "Run the exports that are due, every hour", repository3: "github:acme/api", text3: "Every hour, run each schedule that is due and mail its link.", "needs3-1": true, "needs3-2": true,
  title4: "Document scheduled exports", repository4: "github:acme/api-docs", text4: "One page: what a schedule is, its limits, and what the mail holds.", "needs4-3": true });
export { PLAN_OPEN as GOAL_PLAN_OPEN, MAKING as GOAL_PLAN_MAKING, TITLES as GOAL_TITLES, rmNow as goalLanes };
