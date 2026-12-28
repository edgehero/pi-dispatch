/**
 * The open plans as Home names them (issue #1645, the WorkHome card's Coming up and greeting): a person's goal as several tasks
 * (issue #1310, `goal-plan.mjs`), in the few facts one line holds. Pure: the read is `roadmap-view.mjs`'s `openPlans`.
 *
 * WHICH ONES. A plan that still moves (`planMoving`). One that ended, or whose days ran out, is never named, whatever its date says.
 *
 * SLACK is counted as a goal's is (`goal-path.mjs`): the days between the last forecast of what is still open and the plan's date, by
 * forecasts the roadmap holds. One open task without a usable forecast, or whose issue is not made, and it is not known; it never leaves
 * that task out and gives the kinder number.
 */
import { planCounts, planMoving } from "@edgehero/pi-dispatch/goal-plan";
import { forecastEnd } from "@edgehero/pi-dispatch/goal-path";
import { planGoalId } from "@edgehero/pi-dispatch/goals";
import { dayNumberOf } from "@edgehero/pi-dispatch/project-goal";

const DAY_MS = 86_400_000;

/** The slack of `left`, the tasks still open, against `by`, in `goalPath`'s states: `reached`, `past`, `unknown`, `late` or `slack`. */
function slackOf(left, by, roadmap, today) {
  const date = dayNumberOf(by);
  if (left.length === 0) return { state: "reached", days: null };
  if (today > date) return { state: "past", days: today - date };
  const ends = left.map((t) => (t.state === "made" ? forecastEnd(roadmap?.forecast?.[t.ref]) : null));
  // A forecast that ended with its task still open is no forecast any more.
  if (ends.some((end) => end === null || end <= today)) return { state: "unknown", days: null };
  const days = date + 1 - Math.max(...ends);
  return days < 0 ? { state: "late", days: -days } : { state: "slack", days };
}

/**
 * One plan as Home names it, or null for one that no longer moves: `{ id, project, goal, by, done, tasks, refs, first, slack }`. `refs` the
 * issues it made, `first` its first task that is not done (`{ n, state, ref }`, `ref` null where its issue is not made, or null where
 * every one is done) and `slack` null for a plan without a date.
 */
export function openPlanOf(plan, roadmap, at) {
  if (!planMoving(plan, at)) return null;
  const { done, tasks } = planCounts(plan);
  const left = plan.tasks.filter((t) => !(t.state === "made" && t.closedAt));
  const first = left[0] ?? null;
  return {
    id: planGoalId(plan.id), project: plan.project, goal: plan.goal, by: plan.by, done, tasks,
    refs: plan.tasks.filter((t) => t.state === "made").map((t) => t.ref),
    first: first === null ? null : { n: first.n, state: first.state, ref: first.state === "made" ? first.ref : null },
    slack: plan.by === null ? null : slackOf(left, plan.by, roadmap, Math.floor(at / DAY_MS)),
  };
}

/**
 * Issue #1674: a plan is a goal, and the goal is what counts: its name, its day and its slack, as its own page says them, and a plan whose goal is ended or reached is named
 * no more. `goals` what the page read of them; a plan whose goal is not in it yet stays as the plan says it.
 */
export function plansAsGoals(plans, goals) {
  const by = new Map((Array.isArray(goals?.goals) ? goals.goals : []).map((g) => [g.id, g]));
  return plans.flatMap((plan) => {
    const g = by.get(plan.id);
    if (g === undefined) return [plan];
    if (g.ended !== undefined || g.state === "reached") return [];
    return [{ ...plan, goal: g.name ?? plan.goal, by: g.day, slack: g.day === null ? null : { state: g.slack.word, days: g.slack.days === null ? null : Math.abs(g.slack.days) } }];
  });
}

/** The nearest date first, then by project; the plans without a date after them. */
export const nearestFirst = (plans) => [...plans].sort((a, b) => (a.by === null) - (b.by === null) || String(a.by).localeCompare(String(b.by)) || a.project.localeCompare(b.project));

/** What a viewer, the fleet chat and an agent read of them: of each with a date, its project and its counts; no word, no day, no reference. */
export const countsAlone = (read) => ({ ...read, plans: read.plans.filter((p) => p.by !== null).map(({ project, done, tasks }) => ({ project, done, tasks })) });

const ITEM_RE = /^(github|gitlab|forgejo|azure):(.+)[#!][1-9][0-9]*$/;
/**
 * Where each forge has an issue, or a pull request and a tab of it, by the addresses `forgeRefKind` takes. Each `[pattern, how the item is named
 * after its project or repository]`. A GitLab served under a path of its own (`https://host/gitlab`) has that path in the name, since its
 * groups nest and nothing here says where they begin: such an address is then no task of a plan, and never one of another project.
 */
const PAIRED = Object.freeze([[/([^/]+\/[^/]+)\/(?:issues|pulls?)\/([1-9][0-9]*)(?:\/[a-z-]{1,20})?$/, (path, n) => `${path}#${n}`]]);
const ADDRESSES = Object.freeze({
  github: PAIRED,
  forgejo: PAIRED,
  gitlab: Object.freeze([
    [/^\/(.+?)\/-\/(?:issues|work_items)\/([1-9][0-9]*)$/, (path, n) => `${path}#${n}`],
    [/^\/(.+?)\/-\/merge_requests\/([1-9][0-9]*)(?:\/[a-z-]{1,20})?$/, (path, n) => `${path}!${n}`],
  ]),
  azure: Object.freeze([
    [/([^/]+)\/_workitems\/edit\/([1-9][0-9]*)$/, (path, n) => `${path}#${n}`],
    [/([^/]+\/_git\/[^/]+)\/pullrequest\/([1-9][0-9]*)$/, (path, n) => `${path.replace("/_git/", "/")}!${n}`],
  ]),
});
const SHORT_RE = /^([^#!\s]*)([#!])([1-9][0-9]{0,9})$/;

/**
 * What a request says it blocks, as pi-dispatch names an item (`github:acme/api#140`), read beside the item the request is on (`on`),
 * or null where that is not known. A reference is as the run wrote it (`forgeRefKind`): `#140`, a repository of the same forge before
 * it, or an address on that forge.
 */
export function blockedItemOf(ref, on) {
  const own = ITEM_RE.exec(typeof on === "string" ? on : "");
  if (own === null || typeof ref !== "string") return null;
  const [, kind, path] = own;
  const short = SHORT_RE.exec(ref);
  if (short !== null) {
    // An Azure DevOps work item belongs to its project, the first part of a repository's name.
    const repo = short[1] !== "" ? short[1] : kind === "azure" && short[2] === "#" ? path.split("/")[0] : path;
    return `${kind}:${repo}${short[2]}${short[3]}`;
  }
  let address;
  try {
    address = decodeURIComponent(new URL(ref).pathname).replace(/\/+$/, "");
  } catch {
    return null;
  }
  for (const [pattern, named] of ADDRESSES[kind]) {
    const found = pattern.exec(address);
    if (found !== null) return `${kind}:${named(found[1], found[2])}`;
  }
  return null;
}
