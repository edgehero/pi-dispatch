/**
 * Create a task (issue #1358, the WorkNewTaskCalm card): `task-create`, an entry of the console's one action table, previewed and
 * confirmed through its one pipeline (`actions.mjs`), each confirm audited before the ask is kept for a worker.
 *
 * A THIRD KIND OF OPERATOR START (`CONST-TRIGGER-AUTHOR-GATE`, "AN OPERATOR START"). It names a project, one of its
 * repositories and one automation the reviewed triggers file has for it, so it starts nothing a label on that repository
 * could not, and only for a signed-in operator who read the preview. Policy `person`: no agent token, no tool and no fleet
 * chat card makes one, and a kept page never asks for it (`PAGE_UNASKABLE`).
 *
 * The confirm keeps an ask and answers at once. What became of it is the page's (`/tasks/new?ask=`): the console reaches no
 * forge, so it never says an issue was made that it did not read of the worker that made it.
 */
import { ASKED_FIRST, timesText } from "@edgehero/pi-dispatch/came-back";
import { NEW_TASKS_IN_HAND_MAX } from "@edgehero/pi-dispatch/new-task";
import { ITEM_MAKE_AZURE_UNTESTED } from "@edgehero/pi-dispatch/roadmap-asks";
import { draftMarks } from "@edgehero/pi-dispatch/task-draft";
import { FORGE_WORDS, TaskRefused, automationName, planNewTask, projectsRead, readTaskTriggers, taskMergeWords } from "../new-task-view.mjs";
import { isEnded } from "@edgehero/pi-dispatch/goals";
import { turnsText } from "../no-limit-words.mjs";
import { poolTitleOf } from "../pool-names.mjs";
import { cameBackFor, nearlySameLines } from "../same-task-view.mjs";
import { PICTURES_ON_ISSUE, picturesOfForm } from "../task-picture-view.mjs";
import { todoTaskFor } from "../todo-task-view.mjs";
import { escapeInterpreted } from "../panel.mjs";
import { textHtml } from "./confirm-view.mjs";
import { html } from "./html.mjs";
import { byOf } from "./roadmap-actions.mjs";

const bytes = (text) => Buffer.byteLength(text, "utf8");
export const modelOf = (run, env, overlay) => `${run.provider ?? overlay?.provider ?? env?.PI_PROVIDER ?? "the deployment's provider"}/${run.model ?? overlay?.model ?? env?.PI_MODEL ?? "its model"}`;

const ALREADY = (id) => `you asked for this same task a moment ago, so it is not made again: see what became of it at /tasks/new?ask=${id}, or change its words`;

/** Whether this host's catalog or its own models file knows the model, and so its price; null where neither can be asked. */
export function modelKnown(ctx, provider, model) {
  if (typeof ctx.a.builtinModel !== "function") return null;
  if (ctx.a.builtinModel(provider, model)) return true;
  try {
    const own = ctx.a.modelEndpoints?.()?.models?.providers?.[provider];
    return Array.isArray(own?.models) && own.models.some((m) => m?.id === model);
  } catch {
    return null;
  }
}

/** A line of the preview: as the summary has it, plain text, and as the confirm bar draws it. */
const line = (text, bar = text) => ({ text, bar });

/** What a run of this task is, as the preview says it: its skill, its model, its turns and its image, each chosen one marked. */
function runLine(plan, ctx) {
  const { run } = plan.entry;
  const parts = [
    ["flow", "skill ", run.flow],
    // An automation with a pool has no one model, and a task does not choose one for it.
    ["model", "model ", run.modelSelection === undefined ? modelOf(run, ctx.a.env, null) : (typeof run.modelSelection.pool === "string" ? `drawn from ${poolTitleOf(run.modelSelection.pool)}` : `drawn from its pool: ${run.modelSelection.candidates.join(" or ")}`)],
    ["maxTurns", "", run.maxTurns === undefined ? "the deployment's turns" : turnsText(run.maxTurns)],
    run.image === undefined ? ["image", "", "the deployment's image"] : ["image", "image ", run.image],
  ].map(([name, before, value], i) => {
    const own = plan.options[name] === undefined ? "" : ", for this task alone";
    const sep = i === 0 ? "" : "; ";
    return line(`${sep}${before}${value}${own}`, html`${sep}${before}${own === "" ? value : html`<b>${value}</b>`}${own}`);
  });
  return line(`Its run: ${parts.map((p) => p.text).join("")}`, html`Its run: ${parts.map((p) => p.bar)}`);
}

/**
 * Issue #1674: the goal a new task is for, by its name as it is now: `{ name }`, null where it needs none (`goal` null), undefined where nothing was said,
 * or a refusal, `{ refusal, status? }`. Shared by a task on a forge and one on a folder.
 */
export async function goalNamed(goal, ctx) {
  if (typeof goal !== "string") return goal;
  const got = await ctx.a.goals?.over?.((read) => ({ goal: read.goals.get(goal) ?? null }), { fresh: true });
  if (got === undefined || got.unreadable) return { refusal: "the goals could not be read, so whether this one is still there is not known. Nothing was made", status: 503, state: "valkey" };
  if (got.goal === null || isEnded(got.goal)) return { refusal: "the goal you picked is not there any more: reload the page and pick another. Nothing was made" };
  return { name: got.goal.name };
}
/** The same as the preview's line, none where nothing was said of a goal. */
export const goalLines = (goal) => (goal === undefined ? [] : [goal === null ? line("It needs no goal") : line(`It belongs to the goal ${escapeInterpreted(goal.name)}`, html`It belongs to the goal <b>${goal.name}</b>`)]);

export const NEW_TASK_ACTIONS = [
  {
    name: "task-create",
    kind: "task-create",
    paid: true,
    bulk: false,
    // Only open the issue starts nothing and holds nothing (`free`).
    mayBeFree: true,
    movesTask: true,
    needs: Object.freeze(["rm", "paths", "newTask"]),
    async preview(body, ctx) {
      const { pictures, same: shown, back, third, todo } = body ?? {};
      // The third time a person says on the spot whether pi starts at all (the owner's decision of 30 Dec): asked of a start alone.
      const wants = body?.only !== "open" && body?.start === true;
      let plan, projects;
      try {
        const read = ctx.a.rm.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
        projects = projectsRead(read);
        plan = planNewTask(wants && third === "open" ? { ...body, only: "open" } : body, { projects, triggers: readTaskTriggers({ path: ctx.a.paths.triggersPath, fs: ctx.fs }) });
      } catch (error) {
        if (error instanceof TaskRefused) return { refusal: error.message };
        throw error;
      }
      if (third !== undefined && !["cause", "open"].includes(third)) return { refusal: "third must be cause, to let pi look for the cause, or open, to open the issue alone; nothing was made" };
      const { place } = plan;
      const again = await cameBackFor(back, { ...plan.words, member: place.member, project: projects.find((p) => p?.id === plan.ask.project) }, ctx);
      if (again?.refusal) return again;
      // Issue #1860: the To do it is made from, which names it once it is there.
      const from = await todoTaskFor(todo, ctx);
      if (from?.refusal) return from;
      const words = again === null ? plan.words : { ...plan.words, body: again.body };
      // Issue #1697: what came with it, as it is kept now. Before anything is asked of it, since other pictures make another task.
      const came = await picturesOfForm(pictures, ctx.a.taskPictures);
      if (came.refusal) return came;
      const ask = { ...plan.ask, ...(again !== null && { body: again.body, back: again.tried }), ...(came.pictures !== null && { pictures: came.pictures }), ...(from?.from && { todo: from.from }) };
      const starts = ask.mode === "start";
      const forge = FORGE_WORDS[place.kind];
      if (starts && plan.options.model !== undefined && modelKnown(ctx, plan.options.provider, plan.options.model) === false) return { refusal: `no price is known here for ${plan.options.provider}/${plan.options.model}, and a run needs one: pick a model on Models, or leave it to the automation. Nothing was made` };
      // Said before it is asked again, and held once more at the confirm, where two tabs may both have come this far.
      const same = await ctx.a.newTask.sameAs(ask);
      if (same?.unreadable) return { refusal: "the deployment's Valkey did not answer, so whether this task was asked for already is not known. Nothing was made", status: 503, state: "valkey" };
      if (same?.id) return { refusal: ALREADY(same.id), refusalHtml: html`You asked for this same task a moment ago, so it is not made again: <a class="link" href="${`/tasks/new?ask=${same.id}`}">see what became of it</a>, or change its words.` };
      const forGoal = await goalNamed(ask.goal, ctx);
      if (forGoal?.refusal) return forGoal;
      const reserve = starts ? ctx.a.rm.estimateReserve?.({ ...plan.entry.run, kind: place.kind, repo: place.repo }, ctx.reserveInputs()) ?? null : null;
      if (reserve?.invalid) return { refusal: `${reserve.invalid}. Nothing was made` };
      const own = Object.keys(plan.options).length > 0;
      const marks = draftMarks({ title: words.title, body: words.body ?? "" });
      const lines = [
        line(`Title: ${words.title}`, html`Title: <b>${words.title}</b>`),
        line(words.body === null ? "No text" : `Text: as below, ${bytes(words.body)} bytes, as you wrote it${again === null ? "" : ", with what was tried before"}`),
        ...(again === null ? [] : [line(again.said)]),
        ...(came.line === null ? [] : [line(came.line), line(PICTURES_ON_ISSUE)]),
        line(`Opened on ${place.repo} with pi-dispatch's own ${forge} account, and recorded as yours`),
        ...(place.kind === "azure" ? [line(ITEM_MAKE_AZURE_UNTESTED)] : []),
        ...goalLines(forGoal),
        ...(starts ? [
          line(`Then ${automationName(plan.automation)} is put in line on it, as ${plan.automation.labels.length === 1 ? `the label ${plan.automation.labels[0]}` : `the labels ${plan.automation.labels.join(" and ")}`} would, and the label goes on last`),
          runLine(plan, ctx),
          line(`Its pull request lands in In review. ${taskMergeWords(plan.ask.automation.merge, own)}${own ? " It gets no follow-ups." : ""}`),
        ] : [line("Nothing starts, and no label goes on it")]),
        // What the text would do by itself once it is there, whoever wrote it: pi may have (issue #1358 part 2).
        ...(marks.closing.length === 0 ? [] : [line(`It says ${marks.closing.join(", ")}: a pull request that repeats it closes that once it is merged`)]),
        ...(marks.mentions.length === 0 ? [] : [line(`It names ${marks.mentions.join(", ")}, whom ${forge} tells`)]),
        // Issue #1698: what the form showed as nearly the same and open, so that nobody makes a second one without having read of it.
        ...(await nearlySameLines(shown, projects.find((p) => p?.id === ask.project), ctx)).map((text) => line(text)),
        ...(from === null ? [] : [line(from.said)]),
        line("A machine that holds this project takes it within 5 minutes, or nothing is made"),
      ];
      return {
        target: place.member,
        payload: { ask },
        free: !starts,
        reserve,
        ...(starts ? { holds: [{ data: { ...plan.entry.run, kind: place.kind, repo: place.repo }, reserve }] } : {}),
        summary: [starts ? `Open an issue on ${place.repo} and start ${automationName(plan.automation)} on it` : `Open an issue on ${place.repo}, and start nothing`, ...lines.map((l) => l.text)],
        barLines: lines.map((l) => l.bar),
        ...(words.body !== null && { diff: textHtml(words.body) }),
        ...(wants && again !== null && again.tried.length >= ASKED_FIRST && { choices: { name: "third", title: `It came back ${timesText(again.tried)}. What now?`, picked: starts ? "cause" : "open", rows: [
          { value: "cause", label: "Let pi look for the cause", small: "it says why each fix did not hold" },
          { value: "open", label: "Only open the issue", small: "nothing starts, and you look first" },
        ] } }),
      };
    },
    async apply(entry, ctx) {
      const out = await ctx.a.newTask.ask({ ...entry.payload.ask, by: byOf(ctx) });
      const { member } = entry.payload.ask;
      if (out?.unreadable) return { invalid: `Valkey did not answer keeping this task (${out.unreadable}), so it may or may not be made: look on New task's page and on ${member} before asking again`, partial: true };
      if (out?.outcome === "same") return { invalid: ALREADY(out.id) };
      if (out?.outcome === "full") return { invalid: `${NEW_TASKS_IN_HAND_MAX} tasks wait for a machine to take them already, so this one was not made: try again once some are` };
      if (out?.outcome !== "added") return { invalid: "this task was not kept, so nothing was made: try again" };
      return { ok: true, taskAsk: out.ask.id };
    },
  },
];

/** Its write rules; `paidLabel` is the table's own, so this paid confirm names its cost as every other one does. */
export const newTaskWriteRules = (paidLabel) => ({
  "task-create": {
    fields: ["project", "repository", "automation", "digest", "title", "body", "doneWhen", "pictures", "same", "back", "third", "todo", "goal", "start", "only", "flow", "model", "maxTurns", "image"],
    danger: false,
    undo: (out) => (out.free ? "The issue stays on its forge, where nothing is deleted from here: close it there." : "The issue stays on its forge, where nothing is deleted from here; cancel its run on its task."),
    inverse: () => null,
    confirmLabel: (out) => (out.free ? "Open the issue" : paidLabel("Create task", out.reserve)),
    done: (out) => (out.free ? `Asked a machine to open an issue on ${out.target}` : `Asked a machine to open an issue on ${out.target} and start its run`),
  },
});
