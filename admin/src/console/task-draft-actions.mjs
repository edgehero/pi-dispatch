/**
 * pi's draft of a task (issue #1358 part 2, the WorkNewTaskCalm card): `task-draft`, which buys one, and `task-draft-stop`, entries of
 * the console's one action table.
 *
 * IT SPENDS MONEY ON A PRESS, so it is previewed and confirmed as every paid action is, and the preview says what no later step can
 * take back: how much, and to which model the person's words go. Policy `person`: no agent token, no tool, no fleet chat card
 * and no kept page asks for one. What is confirmed is kept once per words (`makeTaskDrafts`), so a second press, a second tab
 * and a lost answer lead to the draft there is, and only a person who saw one end buys another (`again`).
 *
 * The confirm answers with the draft's id, and the page at that id says the rest: the console makes no draft and reads no
 * repository.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { TASK_DRAFTS_DAY, TASK_DRAFTS_IN_HAND, TASK_DRAFT_KEEP_MS, TASK_DRAFT_WAIT_MS, isTaskDraftId, taskDraftJobId } from "@edgehero/pi-dispatch/task-draft";
import { taskAutomationsOf } from "@edgehero/pi-dispatch/new-task";
import { folderLookRefusal } from "../folder-task-view.mjs";
import { FORGE_WORDS, TaskRefused, projectsRead, readTaskTriggers } from "../new-task-view.mjs";
import { writeUnanswered } from "../job-actions.mjs";
import { draftShort, draftShortSaid, draftTermsOf, draftTermsSeen, planTaskDraft } from "../task-draft-view.mjs";
import { picturesSaid } from "@edgehero/pi-dispatch/task-pictures";
import { picturesOfForm } from "../task-picture-view.mjs";
import { textHtml } from "./confirm-view.mjs";
import { html } from "./html.mjs";
import { draftLoginLive } from "./draft-login-live.mjs";
import { modelKnown } from "./new-task-actions.mjs";
import { byOf } from "./roadmap-actions.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const pageOf = (id) => `/tasks/new?draft=${id}`;
const UNREAD = "the deployment's Valkey did not answer, so whether these words have a draft already is not known. Nothing was asked";
const FULL = Object.freeze({
  busy: `${TASK_DRAFTS_IN_HAND} drafts wait or run at this moment, which is the most at once: try again when one is done, or write the task yourself`,
  day: `${TASK_DRAFTS_DAY} drafts were asked for today, which is the most in a day (UTC): write the task yourself, which is free`,
  full: "no room is left to keep another draft: try again in a moment",
});

const termsIn = (ctx) => { const terms = draftTermsOf({ env: ctx.a.env ?? {}, overlay: ctx.reserveInputs().overlay ?? {} }); return draftTermsSeen(terms, ctx.a.draftSees?.(terms) ?? null); };

/** Why the cap has no room for a draft from these words on the deployment's model, as a refusal, or null where it has. */
async function shortFor({ fields, place, look }, ctx) {
  const read = look === null ? readTaskTriggers({ path: ctx.a.paths?.triggersPath, fs: ctx.fs }) : null;
  const offered = look !== null ? (look.skills ?? []).filter((s) => s.may).map((s) => ({ flow: s.name })) : read.unread ? [] : taskAutomationsOf(read.entries, fields.member).filter((a) => a.not === null);
  const automations = offered.slice(0, 20);
  const needs = (words) => ctx.a.draftNeeds?.(fields, { repo: place.repo ?? place.name, words, automations }) ?? null;
  const all = needs(fields.words);
  if (!draftShort(fields, all) || !draftShort(fields, all, (await ctx.reserveInputsLive()).notional)) return null;
  const [why, way] = draftShortSaid(fields, all);
  // The model is fine for a sentence: these words are what is too long for it.
  return draftShort(fields, needs("")) ? `${why} ${way} Nothing was asked` : `With words this long: ${why} Shorten them, or ${way[0].toLowerCase()}${way.slice(1)} Nothing was asked`;
}

export const TASK_DRAFT_ACTIONS = [
  {
    name: "task-draft",
    kind: "task-draft",
    paid: true,
    bulk: false,
    needs: Object.freeze(["rm", "paths", "taskDrafts"]),
    async preview(body, ctx) {
      let plan, terms;
      const came = await picturesOfForm(body?.pictures, ctx.a.taskPictures, { nothing: "Nothing was asked" });
      if (came.refusal) return came;
      try {
        const read = ctx.a.rm.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
        plan = planTaskDraft(body, { projects: projectsRead(read), termsNow: () => (terms = termsIn(ctx)), env: ctx.a.env ?? {}, pictures: came.pictures });
      } catch (error) {
        if (error instanceof TaskRefused) return { refusal: error.message };
        throw error;
      }
      const { fields, again, place } = plan;
      const model = `${fields.provider}/${fields.model}`;
      if (modelKnown(ctx, fields.provider, fields.model) === false) return { refusal: `no price is known here for ${model}, the deployment's model, and a draft needs one: pick another on Settings, or write the task yourself. Nothing was asked` };
      const same = await ctx.a.taskDrafts.sameAs(fields);
      if (same?.unreadable) return { refusal: UNREAD, status: 503, state: "valkey" };
      if (same?.id && same.id !== again) return { refusal: `these words have a draft already: see it at ${pageOf(same.id)}, or change them. Nothing was asked`, refusalHtml: html`These words have a draft already: <a class="link" href="${pageOf(same.id)}">see it</a>, or change them. Nothing was asked.` };
      // A folder is read by its own machine alone, so it says first whether a draft can start there.
      const look = place.folder === undefined ? null : await ctx.a.folderTasks?.look(place.folder) ?? { error: "host-unavailable" };
      const nowhere = look === null ? null : folderLookRefusal(look, { name: place.name });
      if (nowhere !== null) return { refusal: `${nowhere}. Nothing was asked` };
      const held = await draftLoginLive(ctx, terms);
      if (held) return held;
      const short = await shortFor({ ...plan, look }, ctx);
      if (short !== null) return { refusal: short };
      const reserve = ctx.a.rm.estimateReserve?.({ kind: "local", taskDraft: {}, provider: fields.provider, model: fields.model, models: [model], maxCostUsd: formatMicros(fields.capMicros) }, ctx.reserveInputs()) ?? null;
      if (reserve?.invalid) return { refusal: `${reserve.invalid}. Nothing was asked` };
      const name = place.repo ?? `the folder ${place.name}`;
      const lines = [
        ...(look === null ? [
          `Your words go to ${model}, with what it looks up in the files of ${name}: its newest commit on ${FORGE_WORDS[place.kind]}, read only`,
          "pi writes a title, a text, what is then true, and picks one of this repository's automations. Nothing is opened, started or written on the forge",
        ] : [
          `Your words go to ${model}, with what it looks up in the files of ${name}: its last commit, read only`,
          "What is not committed in the folder is not read",
          "pi writes a title, a text, what is then true, and picks one of the folder's skills. Nothing is started, and nothing is written in the folder",
          `${look.error ? "No machine that has the folder answered just now: the draft waits for one" : `${look.host} takes it`} within ${TASK_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent`,
        ]),
        ...(fields.pictures === undefined ? [] : [terms.sees === false
          ? `${picturesSaid(fields.pictures.length)} ${fields.pictures.length === 1 ? "stays" : "stay"} here: ${model} cannot look at one. pi drafts from your words and what you wrote under each`
          : `${picturesSaid(fields.pictures.length)} ${fields.pictures.length === 1 ? "goes" : "go"} to ${model} too, with what you wrote under each: as many as fit in ${usd(fields.capMicros)}, and the draft says how many`]),
        `It stops at ${usd(fields.capMicros)} at most, held before it starts. If its machine stops halfway, the whole of that counts as spent`,
        `It counts on ${fields.project} and ${name} as a run of theirs does: on their dollars, and as one of their runs today and of this deployment's`,
        "You read the draft, change what you like, and create the task yourself",
      ];
      return {
        // The audit's word for where: a folder's path is in no row of it.
        target: look === null ? fields.member : fields.project,
        payload: { fields, again, ...(look !== null && { folder: true }) },
        reserve,
        holds: [{ data: { kind: place.folder === undefined ? place.kind : "local", repo: place.repo, folder: place.folder, provider: fields.provider, model: fields.model, models: [model] }, reserve }],
        summary: [`Let pi draft this task, for up to ${usd(fields.capMicros)}`, ...lines],
        barLines: lines,
        diff: textHtml(fields.words),
      };
    },
    async apply(entry, ctx) {
      const { fields, again, folder } = entry.payload;
      const out = await ctx.a.taskDrafts.add({ ...fields, by: byOf(ctx) }, { again });
      if (out?.unreadable) return { invalid: "Valkey did not answer keeping these words, so a draft may or may not be on its way: ask again and you are shown the one there is", partial: true };
      // Its pictures stay as long as the draft does: a person who comes back to it hours later makes the task with them. Where Valkey does not say, they
      // stay their hour, and the form names one that is gone.
      if (fields.pictures !== undefined && (out?.outcome === "same" || out?.outcome === "added")) await ctx.a.taskPictures.hold(fields.pictures, TASK_DRAFT_KEEP_MS);
      // Pressed twice, in two tabs, or after an answer that was lost: the one there is, and nothing is bought for this one.
      if (out?.outcome === "same") return { ok: true, taskDraft: out.id };
      if (Object.hasOwn(FULL, out?.outcome ?? "")) return { invalid: `${FULL[out.outcome]}. Nothing was asked` };
      if (out?.outcome !== "added") return { invalid: "your words were not kept, so nothing was asked: try again" };
      const { id } = out.draft;
      // The machine that has the folder puts its draft in line itself (folder-task-taker.mjs): no other may take the job.
      if (folder === true) return { ok: true, taskDraft: id, jobId: taskDraftJobId(id) };
      const queued = await ctx.a.rm.enqueueTaskDraft(id, { url: ctx.a.paths.valkeyUrl, ...(fields.pictures !== undefined && { pictures: true }) });
      if (queued?.unreachable) {
        const ended = await ctx.a.taskDrafts.unqueued(id);
        // Issue #1614: the words were kept a moment ago, and stay where even their end was not answered.
        return ended?.unreadable ? { invalid: "Valkey stopped answering: your words are kept, and no draft of them is on its way. Nothing is spent. Ask with the same words and you are shown the one there is: after 10 minutes its page lets you ask again", partial: true } : { unreachable: true };
      }
      // Queued, or perhaps queued: the page follows it either way, and one that never was expires there with nothing spent.
      return { ok: true, taskDraft: id, jobId: taskDraftJobId(id) };
    },
  },
  {
    name: "task-draft-stop",
    kind: "task-draft-stop",
    paid: false,
    bulk: false,
    needs: Object.freeze(["taskDrafts", "fleet"]),
    async preview(body, ctx) {
      const id = body?.draft;
      if (!isTaskDraftId(id)) return { refusal: "draft must be the id of a draft" };
      const got = await ctx.a.taskDrafts.read(id);
      if (got?.unreadable) return { refusal: "the deployment's Valkey did not answer, so where the draft stands is not known", status: 503, state: "valkey" };
      if (got?.draft?.state !== "pending" && got?.draft?.state !== "running") return { refusal: "this draft is over already: reload the page to see it" };
      const began = got.draft.state === "running";
      return {
        target: taskDraftJobId(id), payload: { id },
        summary: ["Stop pi's draft", began ? "pi is at it: its machine is asked to stop it, and what it used until then is spent" : "It has not begun, so it never will, and nothing is spent", "Your words stay where they are"],
      };
    },
    async apply(entry, ctx) {
      const { id } = entry.payload;
      const got = await ctx.a.taskDrafts.stop(id);
      if (got?.unreadable) return writeUnanswered(got, { what: "The draft", done: "stopped", asked: "the stop", next: "Reload the page to see where it stands." });
      if (got?.stopped === "stopped") return { ok: true, jobId: taskDraftJobId(id) };
      if (got?.stopped !== "running") return { invalid: "this draft was over by then: reload the page to see it" };
      const res = await ctx.a.fleet.cancelActive({ jobId: taskDraftJobId(id) });
      if (res?.note) return { invalid: res.note };
      if (res?.ack !== undefined) return { ok: true, jobId: taskDraftJobId(id) };
      return { invalid: "its machine did not answer, so it may still be at it: the page says how it ends" };
    },
  },
];

/** Their write rules; `paidLabel` is the table's own, so this paid confirm names its cost as every other one does. */
export const taskDraftWriteRules = (paidLabel) => ({
  "task-draft": {
    fields: ["project", "repository", "folder", "words", "pictures", "again"],
    danger: false,
    undo: () => "What a draft spent is spent. It opens nothing and starts nothing, and it goes from here after a day.",
    inverse: () => null,
    confirmLabel: (out) => paidLabel("Draft it", out.reserve),
    done: (out) => `Asked pi to draft a task for ${out.target}`,
  },
  "task-draft-stop": {
    fields: ["draft"],
    danger: false,
    undo: () => "Ask for another draft on New task.",
    inverse: () => null,
    confirmLabel: () => "Stop the draft",
    done: () => "Stopped pi's draft",
  },
});
