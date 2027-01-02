/**
 * Add this to it (issue #1698, the WorkNewTaskCalm card): `task-add`, on an issue that looks like the task a person was about to make. Their words go on it as
 * a comment, by the account pi-dispatch comments with, in place of a second task about the same.
 *
 * WHAT IT MAY START (`CONST-TRIGGER-AUTHOR-GATE`, "AN OPERATOR START"). A comment pi-dispatch writes itself starts nothing, whoever's words are in it, so the
 * worker starts the run a comment of a person's own would have started: the forge's one comment automation, where the reviewed triggers file has it for that
 * repository, and nothing else. A signed-in operator's alone, behind a preview that shows the comment whole and the most its run may cost.
 *
 * Where pi works on it already, or somebody is asked something on it, only the comment is added, and the preview says so before and the page after.
 */
import { issueLinesOf } from "@edgehero/pi-dispatch/finish-line";
import { ITEM_COMMENT_AZURE_UNTESTED } from "@edgehero/pi-dispatch/roadmap-asks";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { draftMarks } from "@edgehero/pi-dispatch/task-draft";
import { NEW_TASKS_IN_HAND_MAX, addedWordsOf, commentAutomationOf } from "@edgehero/pi-dispatch/new-task";
import { TASK_PICTURES_MAX } from "@edgehero/pi-dispatch/task-pictures";
import { FORGE_WORDS, automationName, projectsRead, readTaskTriggers } from "../new-task-view.mjs";
import { turnsText } from "../no-limit-words.mjs";
import { memberIssueOf } from "../same-task-view.mjs";
import { PICTURES_ON_ISSUE, picturesOfForm } from "../task-picture-view.mjs";
import { escapeInterpreted } from "../panel.mjs";
import { shortRef } from "../words.mjs";
import { todoTaskFor } from "../todo-task-view.mjs";
import { textHtml } from "./confirm-view.mjs";
import { byOf } from "./roadmap-actions.mjs";
import { startModels } from "./task-start-actions.mjs";
import { html } from "./html.mjs";

export const TASK_ADD_ACTION = "task-add";
/** What becomes of a Done when that is added: the reviews go on by the task's own. */
export const ADDED_DONE_WHEN = "The task's own Done when stays as it is: pi reads the one you add with it, and no review goes by it";
const refuse = (refusal, status = 409) => ({ refusal: `${refusal}. Nothing was added`, status });
/** Why a comment alone is added, the rest of the preview's line and of the page's, or null where its automation starts. */
export const aloneBecause = (heard, lane, member) => {
  if (heard === null) return `no automation of ${member} starts on a comment`;
  if (heard.not === "off") return `${automationName(heard)}, which starts on a comment, is switched off`;
  if (heard.not !== null) return `${automationName(heard)}, which starts on a comment, ${heard.not === "command" ? "runs a command of pi's" : "starts several runs at once"}`;
  if (lane === "line" || lane === "work") return lane === "work" ? "pi works on it now" : "a run of it is in line already";
  return lane === "you" ? "it waits for a person's answer, and this is none" : null;
};

export const makeSameTaskActions = ({ snapshotOf }) => Object.freeze([{
  name: TASK_ADD_ACTION, kind: TASK_ADD_ACTION, paid: true, bulk: false, mayBeFree: true, movesTask: true, needs: Object.freeze(["rm", "paths", "newTask"]),
  async preview(body, ctx) {
    const { project: id, ref: named, title, body: text, doneWhen, pictures, todo } = body ?? {};
    const projects = projectsRead(ctx.a.rm.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) }));
    if (projects === null) return refuse("the projects file could not be read", 503);
    const project = typeof id === "string" ? projects.find((p) => p?.id === id) : undefined;
    const at = memberIssueOf(named, project);
    if (at === null) return refuse("ref must name an issue of this project, such as github:owner/repo#12", 400);
    const { member, ref, item } = at;
    const { kind, repo } = memberRepo(member);
    // Issue #1860: the To do these words come from, which names the task once they are on it.
    const from = await todoTaskFor(todo, ctx);
    if (from?.refusal) return { ...from, refusal: from.refusal.replace("Nothing was made", "Nothing was added") };
    const words = addedWordsOf({ title, body: text, doneWhen, member });
    if (words.refusal) return refuse(words.refusal, 400);
    const triggers = readTaskTriggers({ path: ctx.a.paths.triggersPath, fs: ctx.fs });
    if (triggers.unread) return refuse("the triggers file could not be read, so what a comment starts is not known", 503);
    const heard = commentAutomationOf(triggers.entries, member);
    // With a person's own token as pi-dispatch's credential the forge says the comment is theirs, and the phrase would then start a second run.
    if (heard?.phrase && words.body.includes(heard.phrase)) return refuse(`your words hold ${heard.phrase}, which starts ${automationName(heard)} wherever it is written: leave it out, and the run starts from here`, 400);
    const [came, there, found, snapshot] = await Promise.all([
      picturesOfForm(pictures, ctx.a.taskPictures, { nothing: "Nothing was added" }),
      Array.isArray(pictures) && pictures.length > 0 ? ctx.a.taskPictures?.listOf?.(item) ?? { error: "unavailable" } : { pictures: [] },
      Promise.resolve().then(() => ctx.a.sameTasks?.named?.(project, [item]) ?? []).catch(() => null),
      snapshotOf(ctx, { work: true }),
    ]);
    if (came.refusal) return came;
    if (there.error || found === null) return { ...refuse("the deployment's Valkey did not answer", 503), state: "valkey" };
    if (there.newer) return refuse(`the pictures of ${shortRef(ref)} were kept by a later release: add these from a console of that release`);
    if (there.pictures.length + (came.pictures?.length ?? 0) > TASK_PICTURES_MAX) return refuse(`${shortRef(ref)} has ${there.pictures.length === 1 ? "1 picture" : `${there.pictures.length} pictures`} already, and a task takes ${TASK_PICTURES_MAX}: take some of these away`);
    const known = found[0] ?? null;
    if (known !== null && known.state !== "open" && known.state !== null) return refuse(`${shortRef(ref)} is closed since: reload the page and look at it again`);
    const lane = snapshot.snapshot?.work?.byItem?.[item] ?? null;
    const why = aloneBecause(heard, lane, repo);
    const { run } = heard?.entry ?? {};
    const ask = { mode: "add", project: project.id, member, ref, body: words.body, ...(why === null && { automation: { index: heard.index, ...(heard.name !== undefined && { name: heard.name }), digest: heard.digest, flow: heard.flow } }), ...(came.pictures !== null && { pictures: came.pictures }), ...(from?.from && { todo: from.from }) };
    const same = await ctx.a.newTask.sameAs(ask);
    if (same?.unreadable) return { ...refuse("the deployment's Valkey did not answer, so whether this was added already is not known", 503), state: "valkey" };
    if (same?.id) return { ...refuse(`you added these same words a moment ago: see what became of it at /tasks/new?ask=${same.id}`), refusalHtml: html`You added these same words a moment ago: <a class="link" href="${`/tasks/new?ask=${same.id}`}">see what became of it</a>.` };
    const reserve = why === null ? ctx.a.rm.estimateReserve?.({ ...run, kind, repo }, ctx.reserveInputs()) ?? null : null;
    if (reserve?.invalid) return refuse(reserve.invalid);
    const name = why === null ? automationName(heard) : null;
    const { mentions } = draftMarks({ title: "", body: words.body });
    const models = why === null ? startModels(run, ctx.a.env, null, { roles: triggers.modelRoles, project: project.id }) : null;
    const lines = [
      `The comment above goes by pi-dispatch's own ${FORGE_WORDS[kind]} account, and is recorded as yours`,
      ...(came.line === null ? [] : [came.line, PICTURES_ON_ISSUE]),
      ...(kind === "azure" ? [ITEM_COMMENT_AZURE_UNTESTED] : []),
      ...(issueLinesOf(words.body) === null ? [] : [ADDED_DONE_WHEN]),
      ...(mentions.length === 0 ? [] : [`It names ${mentions.join(", ")}, whom ${FORGE_WORDS[kind]} tells`]),
      why === null ? `Then ${name} starts on it: ${models}; ${run.maxTurns === undefined ? "the deployment's turns" : turnsText(run.maxTurns)}` : `Nothing starts from it: ${why}`,
      ...(why === null && snapshot.refusal !== undefined ? ["What runs now could not be read: where something works on it already, only the comment is added"] : []),
      ...(from === null ? [] : [from.said]),
      "A machine that holds this project takes it within 5 minutes, or nothing is added",
    ];
    return {
      target: item,
      payload: { ask },
      plan: { item, automation: name, models, ...(why !== null && { alone: why }) },
      free: why !== null,
      reserve,
      ...(why === null ? { holds: [{ data: { ...run, kind, repo }, reserve }] } : {}),
      summary: [`Add this to ${shortRef(ref)}${known === null ? "" : `, ${escapeInterpreted(known.title)}`}`, ...lines],
      // The words that go to the forge stand in front of the person, whole, and not under Every detail (CONST-TRIGGER-AUTHOR-GATE).
      look: html`<h3 class="wf-h3">The comment</h3>${textHtml(words.body)}`,
    };
  },
  async apply(entry, ctx) {
    const out = await ctx.a.newTask.ask({ ...entry.payload.ask, by: byOf(ctx) });
    if (out?.unreadable) return { invalid: `Valkey did not answer keeping this (${out.unreadable}), so it may or may not be added: look at ${shortRef(entry.payload.ask.ref)} before you ask again`, partial: true };
    if (out?.outcome === "same") return { invalid: `these same words were added a moment ago: see what became of it at /tasks/new?ask=${out.id}` };
    if (out?.outcome === "full") return { invalid: `${NEW_TASKS_IN_HAND_MAX} tasks wait for a machine to take them already, so this one was not added: try again once some are` };
    return out?.outcome === "added" ? { ok: true, taskAsk: out.ask.id } : { invalid: "this was not kept, so nothing was added: try again" };
  },
}]);

export const sameTaskWriteRules = (paidLabel) => Object.freeze({
  [TASK_ADD_ACTION]: {
    fields: ["project", "ref", "title", "body", "doneWhen", "pictures", "todo"], danger: false,
    undo: (out) => (out.free ? "The comment stays on its forge, where nothing is deleted from here: take it away there." : "The comment stays on its forge, where nothing is deleted from here; cancel its run on its task."),
    inverse: () => null,
    confirmLabel: (out) => (out.free ? "Add the comment" : paidLabel("Add it and start", out.reserve)),
    done: (out) => `Asked a machine to add this to ${shortRef(out.plan.item)}${out.free ? "" : ` and start ${out.plan.automation}`}`,
  },
});
