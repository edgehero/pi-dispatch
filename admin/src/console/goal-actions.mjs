/**
 * A goal as several tasks (issue #1310, the WorkGoalTasksCalm card, `REQ-NEW-TASK` "A goal"): `plan-create`, `plan-close` and
 * `plan-task-again`, entries of the console's one action table, previewed and confirmed through its one pipeline
 * (`actions.mjs`), each confirm audited before anything is kept.
 *
 * WHAT A CONFIRM DOES. It keeps the plan for the host that keeps the project's roadmap, which opens its issues with its own forge
 * identity, one after the other, links what waits on what and places each as the confirming person's move (goal-plan-taker.mjs).
 * The console reaches no forge, so what became of each is the plan's page, as the host writes it. Nothing starts and no label is
 * added (the owner's decisions of 15 Dec): the roadmap's drive or a person starts each, as for any item a person put in Now.
 *
 * WHO. `plan-create` is a person's, from New task or the fleet chat's card, which they confirm in their own session with the
 * very body the card binds (policy `chat-card`): no agent token and no tool makes one, since its issues are recorded as that
 * person's (`openedFor`) and later items enter Now as their placement. `plan-close` is a person's too: it only stops what would
 * still move by itself, and the plan is theirs. `plan-task-again` is the person's Try this one again of a refused task, after its
 * own preview.
 */
import { PLAN_ENDED, PLAN_SAME_MS, askedPlan, endedPlan, isPlanId, planDigest, planIdOf, planIssues } from "@edgehero/pi-dispatch/goal-plan";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { GOAL_FIELDS, GOAL_REFUSALS, clock, dateWords, forgeMembersOf, moneyWords, numbersWords, planCardOf, planGoal } from "../goal-view.mjs";
import { FORGE_WORDS } from "../new-task-view.mjs";
import { plural, shortRef } from "../words.mjs";
import { textHtml } from "./confirm-view.mjs";
import { html } from "./html.mjs";
import { byOf, roleOf } from "./roadmap-actions.mjs";

/** Its preview's diff: each task's text as it opens, under its number and title. */
const textsHtml = (goal) => textHtml(goal.tasks.map((t) => `${t.n}. ${t.title} (${t.use === undefined ? memberRepo(t.member).repo : `${shortRef(t.use)}, as a comment`})${t.needs.length === 0 ? "" : `, after ${numbersWords(t.needs)}`}\n\n${t.text === "" ? "(no text)" : t.text}`).join("\n\n----\n\n"));

/** What a goal makes, in words: "3 issues", "3 issues and 1 comment" where an issue that is there takes the place of a task (issue #1698), "2 comments" where each does. */
const makesWords = ({ n, uses = 0 }) => [...(n > uses ? [plural(n - uses, "issue")] : []), ...(uses > 0 ? [plural(uses, "comment")] : [])].join(" and ");

/** A plan by its project and id, read for a preview: `{ row }` or `{ refusal, status? }`. */
async function planRead(ctx, project, id) {
  if (typeof project !== "string" || !isPlanId(id)) return { refusal: "name a plan by its project and its id; nothing was changed" };
  const got = await ctx.a.roadmap.plan(project, id);
  if (got.unreadable) return { refusal: "the deployment's Valkey did not answer, so this plan could not be read; nothing was changed: try again", status: 503, state: "valkey" };
  if (got.none || got.plan === null) return { refusal: `${project} has no such plan now; nothing was changed` };
  return { row: got };
}

export const GOAL_ACTIONS = [
  {
    name: "plan-create",
    kind: "plan-create",
    // Free where nothing starts by itself; where drive's real starts are on, this one Confirm lets drive start up to 8 tasks no one
    // presses for, so its preview is the yellow one and names the most they may cost.
    paid: true,
    mayBeFree: true,
    bulk: false,
    needs: Object.freeze(["rm", "paths", "roadmap"]),
    async preview(body, ctx) {
      const planned = await planGoal(body, ctx);
      if (planned.refusal) return planned;
      const { project, goal, lines, note, drive } = planned;
      const n = goal.tasks.length;
      const uses = goal.tasks.filter((t) => t.use !== undefined).length;
      const makes = makesWords({ n, uses });
      const head = `Create ${makes} in ${project.id}, and ${drive ? "let drive start" : "place"} ${n === 1 ? "it" : "them"}`;
      return {
        target: `roadmap:${project.id}:plans`,
        // Through which surface it was confirmed, for the plan's record and its audit row: the fleet chat's card, or New task.
        payload: { project: project.id, plan: { goal: goal.goal, by: goal.by, tasks: goal.tasks, aim: goal.aim, helps: goal.helps }, n, ...(uses > 0 && { uses }), most: planned.most, drive, via: typeof ctx.asked?.chat === "string" ? "chat" : "new-task" },
        free: !drive,
        reserve: null,
        summary: [head, `"${goal.goal}"`, ...lines, note],
        barLines: [html`<i>&#8220;${goal.goal}&#8221;</i>`, ...lines.map((l) => (l.startsWith("Starts nothing") ? html`<b>Starts nothing and adds no label.</b>${l.slice("Starts nothing and adds no label.".length)}` : l)), note],
        diff: textsHtml(goal),
      };
    },
    async apply(entry, ctx) {
      const { project, plan } = entry.payload;
      // The same goal confirmed again within 15 minutes (a second tab, a form sent again) answers with the plan the first made: its id is
      // its words' for that time (`planIdOf`), and the one before it is looked at too, so a turn of the quarter hour makes none twice.
      const at = clock(ctx);
      const digest = planDigest({ project, goal: plan.goal, by: plan.by, tasks: plan.tasks, aim: plan.aim, helps: plan.helps });
      const earlier = await ctx.a.roadmap.plan(project, planIdOf(digest, at - PLAN_SAME_MS));
      if (earlier?.plan && earlier.plan.digest === digest && at - Date.parse(earlier.plan.at) < PLAN_SAME_MS) return { ok: true, goalPlan: `${project}:${earlier.plan.id}`, same: true };
      const record = askedPlan({ id: planIdOf(digest, at), project, goal: plan.goal, by: plan.by, tasks: plan.tasks, aim: plan.aim, helps: plan.helps, who: { by: byOf(ctx), via: entry.payload.via === "chat" ? "chat" : "new-task" }, at, digest });
      const out = await ctx.a.roadmap.addPlan(project, record);
      if (out?.outcome === "same") return { ok: true, goalPlan: `${project}:${out.plan.id}`, same: true };
      if (out?.unreadable) return { invalid: `Valkey did not answer keeping this plan (${out.unreadable}), so it may or may not be kept: look on ${project}'s Roadmap before asking again`, partial: true };
      if (out?.outcome === "full") return { invalid: `${project} keeps 20 plans that have not ended already, so this one was not kept: close one first` };
      if (out?.outcome !== "added") return { invalid: "this plan was not kept, so nothing was made: try again" };
      return { ok: true, goalPlan: `${project}:${record.id}` };
    },
  },
  {
    name: "plan-close",
    kind: "plan-close",
    paid: false,
    bulk: false,
    needs: Object.freeze(["roadmap"]),
    async preview(body, ctx) {
      const got = await planRead(ctx, body?.project, body?.plan);
      if (got.refusal) return got;
      const plan = got.row.plan;
      if (PLAN_ENDED.includes(plan.state)) return { refusal: `this plan is ${plan.state} already; nothing was changed` };
      // While a machine makes its issues, a close would break the write that records the one it is making: wait until it is open.
      if (plan.state === "making") return { refusal: "the machine that keeps the roadmap is making this plan's issues now, so it is not closed: close it once the page says what became of each" };
      const issues = planIssues(plan).filter((i) => !i.closedAt);
      const stay = issues.length === 0 ? "No issue of it is open" : `${issues.map((i) => `${i.ref.split(":")[1].split("/").at(-1)}${i.lane === "now" ? " in Now" : i.lane === "next" ? " in Next" : ""}`).join(", ")} stay where they are: closing moves nothing back`;
      const waiting = planIssues(plan).filter((i) => !i.closedAt && i.lane === "next" && !plan.moved.some((m) => m.ref === i.ref));
      const lines = [
        stay,
        "No issue is closed, no run is stopped and no label is taken off",
        ...(waiting.length === 0 ? [] : [`${waiting.map((i) => i.ref.split(":")[1].split("/").at(-1)).join(" and ")} no longer go${waiting.length === 1 ? "es" : ""} into Now by itself, as ${waiting.length === 1 ? "it" : "they"} would until ${dateWords(plan.until)}: from then on each move is yours`]),
        ...(plan.state === "asked" || plan.state === "making" ? ["Tasks not made yet are not made: the machine that keeps the roadmap leaves them"] : []),
        "Audited as plan-close, with your name",
      ];
      return { target: `roadmap:${plan.project}:plans`, payload: { project: plan.project, plan: plan.id, raw: got.row.raw }, summary: ["Close the plan", ...lines], barLines: lines };
    },
    async apply(entry, ctx) {
      const { project, plan: id, raw } = entry.payload;
      const got = await ctx.a.roadmap.plan(project, id);
      if (got.unreadable) return { invalid: `Valkey did not answer (${got.unreadable}), so the plan may or may not be closed: look again`, partial: true };
      if (got.none || got.plan === null) return { invalid: "the plan is gone, so nothing was changed" };
      if (got.raw !== raw && PLAN_ENDED.includes(got.plan.state)) return { invalid: `the plan is ${got.plan.state} already` };
      if (got.plan.state === "making") return { invalid: "the machine that keeps the roadmap is making this plan's issues now, so it is not closed: close it once the page says what became of each" };
      const next = endedPlan(got.plan, "closed", clock(ctx), { closedBy: byOf(ctx) });
      const out = await ctx.a.roadmap.swapPlan(project, id, got.raw, next);
      if (out?.unreadable) return { invalid: `Valkey did not answer the write (${out.unreadable}), so the plan may or may not be closed: look again`, partial: true };
      if (out?.outcome !== "swapped") return { invalid: "the plan changed while it was closed, so nothing was changed: try again" };
      return { ok: true };
    },
  },
  {
    name: "plan-task-again",
    kind: "plan-task-again",
    paid: false,
    bulk: false,
    needs: Object.freeze(["roadmap"]),
    async preview(body, ctx) {
      const n = Number(body?.task);
      const got = await planRead(ctx, body?.project, body?.plan);
      if (got.refusal) return got;
      const plan = got.row.plan;
      const task = plan.tasks.find((t) => t.n === n);
      if (task === undefined) return { refusal: "name one of the plan's tasks by its number; nothing was asked" };
      if (task.state !== "refused") return { refusal: `task ${n} is not one that was refused, so it is not tried again: ${task.state === "unknown" ? "whether it was made is not known; look on the forge" : "it stands as it is"}; nothing was asked` };
      if (PLAN_ENDED.includes(plan.state)) return { refusal: `this plan is ${plan.state}, so nothing of it is made again; a new goal makes a new plan` };
      if (plan.state === "making") return { refusal: "the machine that keeps the roadmap is making this plan's issues now, so nothing is asked of it: try again once the page says what became of each" };
      const forge = FORGE_WORDS[memberRepo(task.member).kind];
      const lines = [
        task.use === undefined
          ? `Opens task ${n}, "${task.title}", on ${memberRepo(task.member).repo} with pi-dispatch's own ${forge} account, as your confirm of the plan said`
          : `Adds the words of task ${n}, "${task.title}", to ${shortRef(task.use)} as a comment with pi-dispatch's own ${forge} account, as your confirm of the plan said`,
        `${task.needs.length === 0 ? "It needs no task of the plan" : `It needs ${numbersWords(task.needs)}: linked where they were made, else said in its text`}`,
        "Placed in Next, or in Now where it has room and the tasks before it went there, as your move",
        "Starts nothing and adds no label",
        "Asked once: an answer that says nothing is never asked again",
      ];
      return { target: `roadmap:${plan.project}:plans`, payload: { project: plan.project, plan: plan.id, task: n, ...(task.use !== undefined && { uses: 1 }) }, summary: [`Try task ${n} of the plan again`, ...lines], barLines: lines, diff: textHtml(task.text === "" ? "(no text)" : task.text) };
    },
    async apply(entry, ctx) {
      const { project, plan: id, task: n } = entry.payload;
      const got = await ctx.a.roadmap.plan(project, id);
      if (got.unreadable) return { invalid: `Valkey did not answer (${got.unreadable}): try again`, partial: true };
      const plan = got.plan;
      if (got.none || plan === null || PLAN_ENDED.includes(plan.state) || plan.state === "making" || plan.tasks.find((t) => t.n === n)?.state !== "refused") return { invalid: "the plan changed since this preview, so nothing was asked: look again" };
      const next = { ...plan, tasks: plan.tasks.map((t) => (t.n === n ? (({ why, status, ...rest }) => ({ ...rest, state: "asked", again: new Date(clock(ctx)).toISOString() }))(t) : t)) };
      const out = await ctx.a.roadmap.swapPlan(project, id, got.raw, next);
      if (out?.outcome !== "swapped") return { invalid: out?.unreadable ? `Valkey did not answer the write (${out.unreadable}): look again` : "the plan changed meanwhile, so nothing was asked: try again", ...(out?.unreadable && { partial: true }) };
      return { ok: true };
    },
  },
];

/** Their write rules. */
export const GOAL_WRITE_RULES = {
  "plan-create": {
    fields: [...GOAL_FIELDS],
    danger: false,
    undo: () => "The issues stay open on their forge, since nothing is deleted there. Close plan stops what would still move by itself, and each issue can be taken off the roadmap.",
    inverse: () => null,
    confirmLabel: (out) => `Create ${makesWords(out.payload)}${out.free ? "" : out.payload.most === null ? `${out.payload.uses ? ", " : " and "}let drive start ${out.payload.n === 1 ? "it" : "them"}` : `, for up to $${moneyWords(out.payload.most)}`}`,
    done: (out) => `Asked the machine that keeps ${out.payload.project}'s roadmap to ${out.payload.uses ? "make" : "open"} ${makesWords(out.payload)} and place ${out.payload.n === 1 ? "it" : "them"}`,
  },
  "plan-close": {
    fields: ["project", "plan"],
    danger: false,
    undo: () => "A closed plan stays closed. Its issues and their places are yours to move, and a new goal makes a new plan.",
    inverse: () => null,
    confirmLabel: () => "Close plan",
    done: (out) => `Closed a plan of ${out.payload.project}`,
  },
  "plan-task-again": {
    fields: ["project", "plan", "task"],
    danger: false,
    undo: (out) => (out.payload.uses ? "Once it is there, the comment stays on its forge." : "Once it is made, the issue stays open on its forge."),
    inverse: () => null,
    confirmLabel: (out) => (out.payload.uses ? `Add task ${out.payload.task}` : `Open task ${out.payload.task}`),
    done: (out) => `Asked the machine that keeps ${out.payload.project}'s roadmap to ${out.payload.uses ? "add" : "open"} task ${out.payload.task} of a plan again`,
  },
};

export { GOAL_REFUSALS, forgeMembersOf, planCardOf, planGoal, roleOf };
