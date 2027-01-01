/**
 * Start it (issue #1724, decided by the owner on 28 Dec; the WorkTaskCalm card): one automation, on an issue that is there and that nothing started. It
 * names a trigger of the reviewed file by its place and its digest, so it starts nothing that its label on that issue would not
 * (`CONST-TRIGGER-AUTHOR-GATE`, "AN OPERATOR START"). A signed-in operator's alone, behind a preview with the most it may cost.
 *
 * The confirm keeps an ask and answers at once. A machine that holds the repository reads the issue as it is then, puts the run in line and adds the
 * label last (new-task-taker.mjs `startItem`). What became of it is on the task's page.
 */
import { NEW_TASKS_IN_HAND_MAX, workedOn } from "@edgehero/pi-dispatch/new-task";
import { WORK_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { FORGE_WORDS, automationName, projectsRead, readTaskTriggers, taskMergeWords } from "../new-task-view.mjs";
import { taskMergeOf } from "@edgehero/pi-dispatch/new-task";
import { roleEntriesFor, roleRefsOf } from "@edgehero/pi-dispatch/model-roles";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { plannedOf, startKey, startsOf, TASK_START_ACTION } from "../task-start-view.mjs";
import { turnsText } from "../no-limit-words.mjs";
import { poolTitleOf } from "../pool-names.mjs";
import { modelOf } from "./new-task-actions.mjs";
import { byOf } from "./roadmap-actions.mjs";
import { shortRef } from "../words.mjs";

export { TASK_START_ACTION };
const WITH_RE = /^(\d{1,4})\.([a-f0-9]{64})$/;
const refuse = (refusal, status = 409) => ({ refusal: `${refusal}. Nothing was started`, status });
const labelsText = (labels) => `the ${labels.length === 1 ? "label" : "labels"} ${labels.join(" and ")}`;
/** The models of a run's role, by the triggers file's own list for its project, or null where it names none or none is set: a role's name says nothing to who did not write the file. */
const roleModelsOf = (run, roles, project) => { const refs = typeof run.model === "string" && run.model.startsWith("role:") ? roleRefsOf(roleEntriesFor(roles ?? {}, project)[run.model.slice(5)]) : []; return refs.length > 0 ? refs.join(" or ") : null; };
/** The models a run draws from, as its preview says them. `at` is `{ roles, project }`, the file's model roles and the project of the run. */
export const startModels = (run, env, overlay = null, at = {}) => (run.modelSelection === undefined ? `with ${roleModelsOf(run, at.roles, at.project) ?? modelOf(run, env, overlay)}` : typeof run.modelSelection.pool === "string" ? `with models from ${poolTitleOf(run.modelSelection.pool)}` : `with a model of its own list: ${run.modelSelection.candidates.join(" or ")}`);

export const TASK_START_ACTIONS = Object.freeze([{
  name: TASK_START_ACTION, kind: TASK_START_ACTION, paid: true, bulk: false, movesTask: true, needs: Object.freeze(["rm", "paths", "newTask"]),
  async preview(body, ctx) {
    const { with: chosen } = body ?? {};
    // Every record of a task is kept by its name in lower case, whoever wrote this one.
    const item = typeof body?.item === "string" ? body.item.toLowerCase() : null;
    if (item === null || !WORK_ITEM_RE.test(item)) return refuse("item must name a task, such as github:owner/repo#12", 400);
    const key = WITH_RE.exec(typeof chosen === "string" ? chosen : "");
    if (key === null) return refuse("with must name the automation that takes it", 400);
    const projects = projectsRead(ctx.a.rm.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) }));
    const triggers = readTaskTriggers({ path: ctx.a.paths.triggersPath, fs: ctx.fs });
    const got = startsOf(item, { projects, triggers });
    if (projects === null || got?.unread) return refuse(`the ${projects === null ? "projects" : "triggers"} file could not be read`, 503);
    if (got === null) return refuse(`${shortRef(item)} is no issue of a project's repository`);
    const offer = got.offers.find((o) => o.automation.index === Number(key[1]));
    if (offer === undefined || offer.automation.digest !== key[2]) return refuse("this automation changed since the page was drawn: reload the page and look at it again");
    const { member, automation } = offer;
    const { kind, repo } = memberRepo(member);
    const { run } = automation.entry;
    const settings = projects.find((p) => p.id === got.project)?.roadmap ?? null;
    const read = settings === null || settings.mode === "off" ? null : await ctx.a.roadmap?.read?.(got.project);
    const plan = plannedOf(item, read, settings?.nowLimit ?? null);
    if (plan.pull) return refuse(`${shortRef(item)} is a pull request, and only an issue is started here`);
    const [last, ...works] = await Promise.all([ctx.a.newTask.startOf(item), ...got.names.map((name) => ctx.a.work.ofItem(name))]);
    // A page that was drawn before a run of it began offers the button still.
    if (works.some((work) => workedOn(work?.record))) return refuse(`a run worked on ${shortRef(item)} already: what goes on with it is on its page`);
    if (last?.unreadable || works.some((work) => work?.unread || work?.error || work?.newer)) return { ...refuse("the deployment's Valkey did not answer", 503), state: "valkey" };
    if (["pending", "taken", "made"].includes(last?.ask?.state)) return refuse(`${last.ask.by} started it a moment ago`);
    const reserve = ctx.a.rm.estimateReserve?.({ ...run, kind, repo }, ctx.reserveInputs()) ?? null;
    if (reserve?.invalid) return refuse(reserve.invalid);
    const name = automationName(automation), models = startModels(run, ctx.a.env, null, { roles: triggers.modelRoles, project: got.project });
    return {
      target: item,
      payload: { ask: { mode: "item", project: got.project, member, ref: item, automation: { index: automation.index, ...(automation.name !== undefined && { name: automation.name }), digest: automation.digest, flow: automation.flow, labels: automation.labels, ...(taskMergeOf(run) !== null && { merge: taskMergeOf(run) }) }, options: {} } },
      plan: { item, automation: name, labels: automation.labels, models, ...(plan.full && { full: plan.full }), ...(plan.waitsOn.length > 0 && { waitsOn: plan.waitsOn.map((ref) => shortRef(ref)) }) },
      reserve,
      holds: [{ data: { ...run, kind, repo }, reserve }],
      summary: [
        `Start ${name} on ${shortRef(item)}`,
        `It runs ${models}; ${run.maxTurns === undefined ? "the deployment's turns" : turnsText(run.maxTurns)}`,
        `The issue gets ${labelsText(automation.labels)} on ${FORGE_WORDS[kind]}, once its run is in line`,
        "pi reads the issue as it is when a machine takes it; a label on it that keeps this automation away, or that starts another one first, holds here too",
        ...(plan.waitsOn.length === 0 ? [] : [`It waits for ${plan.waitsOn.map((ref) => shortRef(ref)).join(", ")}, still open: it starts all the same`]),
        ...(plan.full ? [`Now is full, ${plan.full.now} of ${plan.full.limit}: it starts all the same, and stays where it is on the roadmap`] : []),
        `Its pull request lands in In review. ${taskMergeWords(taskMergeOf(run), false)}`,
        "A machine that holds this project takes it within 5 minutes, or nothing starts",
      ],
    };
  },
  async apply(entry, ctx) {
    const out = await ctx.a.newTask.ask({ ...entry.payload.ask, by: byOf(ctx) });
    if (out?.unreadable) return { invalid: `Valkey did not answer keeping this (${out.unreadable}), so it may or may not start: look at the task before you ask again`, partial: true };
    if (out?.outcome === "same") return { invalid: "somebody started it a moment ago, so it is not started twice" };
    if (out?.outcome === "full") return { invalid: `${NEW_TASKS_IN_HAND_MAX} tasks wait for a machine to take them already, so this one was not started: try again once some are` };
    return out?.outcome === "added" ? { ok: true } : { invalid: "this was not kept, so nothing was started: try again" };
  },
}]);

export const taskStartWriteRules = (paidLabel) => Object.freeze({
  [TASK_START_ACTION]: {
    fields: ["item", "with"], danger: false,
    undo: () => "Take it out of line on its task; the label stays on the issue until you take it off there.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Start it", out.reserve),
    done: (out) => `Asked a machine to start ${out.plan.automation} on ${shortRef(out.plan.item)}`,
  },
});
