/**
 * pi's proposal of a project's parts, as the console reads and asks for it (issue #1668, `REQ-PROJECT-PROGRESS`, `INT-PARTS-DRAFTS`): the drafts over
 * the held client, a press held against projects.json as it is, and what a page may show of the newest one.
 *
 * A proposal belongs to the project as it was asked for. What is still of use of it later is what the project does not have by now
 * (`partsDraftShown`), so a person who named one part by hand meanwhile keeps the others that were paid for.
 */
import { partsDraftAsk, partsDraftDigest, isPartsDraftId, makePartsDrafts } from "@edgehero/pi-dispatch/parts-draft";
import { PARTS_MAX, partNameKey, partsOf } from "@edgehero/pi-dispatch/project-parts";
import { partsDraftRequestBytes } from "@edgehero/pi-dispatch/task-draft-cost";
import { makeTaskDraftService } from "./task-draft-view.mjs";

/** The proposals over the console's held client, answered as a task's drafts are, and `latest(project)`, the one its page speaks of (`project` its entry of projects.json). */
export function makePartsDraftService({ redis, drafts = makePartsDrafts({ redis }), draftsOver = redis ? (client) => makePartsDrafts({ redis: client }) : () => drafts }) {
  return {
    ...makeTaskDraftService({ redis, drafts, draftsOver }),
    async latest(project) {
      try {
        const its = (await drafts.all()).filter((d) => d.project === project.id);
        const same = partsDraftDigest(partsDraftAsk(project));
        // One that may still spend, else the one a press would be told of, else the newest: a project that is again what it was has its own back.
        return { draft: its.find((d) => d.state === "pending" || d.state === "running") ?? its.find((d) => d.same === same) ?? its[0] ?? null };
      } catch { return { unreadable: "error" }; }
    },
  };
}

/** What `makeDraftNeeds` weighs for a proposal of `project`: the least request its runner can make. */
export const partsDraftWeighed = (project) => ({ request: partsDraftRequestBytes({ project: project.name ?? project.id, repositories: partsDraftAsk(project).members.map((m) => m.slice(m.indexOf(":") + 1)), taken: partsOf(project).map((p) => p.name) }) });

/** Why pi can propose nothing for `project` as it is, one closed word, or null: no repository on a forge, or no room for a part. */
export const partsDraftNot = (project) => (partsDraftAsk(project).members.length === 0 ? "forge" : partsOf(project).length >= PARTS_MAX ? "full" : null);

const REFUSED = Object.freeze({
  forge: "it has no repository on a forge, and pi reads those alone: a folder has no labels, and its machine may be away. Name the parts yourself",
  full: `it has ${PARTS_MAX} parts, the most it may. Take one out first`,
});

/**
 * A press of Let pi propose parts, `{ fields, again }`, `fields` what is kept for the worker, or `{ refusal }`. `project` is the entry of projects.json
 * as it is now and `terms` what a draft is made with here (`draftTermsOf`).
 */
export function planPartsDraft({ project, again, terms }) {
  if (again !== undefined && !isPartsDraftId(again)) return { refusal: "again must be the id of a proposal. Nothing was asked" };
  if (terms.capMicros === 0) return { refusal: "drafts by pi are turned off here (PI_TASK_DRAFT_COST_USD is 0): name the parts yourself, which is free. Nothing was asked" };
  if (terms.capMicros === null) return { refusal: "what a draft may spend (PI_TASK_DRAFT_COST_USD) does not read, so none is asked for. Nothing was asked" };
  const not = partsDraftNot(project);
  if (not !== null) return { refusal: `pi can propose no parts for ${project.id}: ${REFUSED[not]}. Nothing was asked` };
  return { fields: { ...partsDraftAsk(project), provider: terms.provider, model: terms.model, capMicros: terms.capMicros }, again };
}

/**
 * What a page shows of the newest proposal, or null: where it stands, and with one that is done the parts of it the project does not have. An end that
 * brought nothing is of the project as it was, so it goes once that is another.
 */
export function partsDraftShown(draft, project) {
  if (draft === null) return null;
  const same = partsDraftDigest(partsDraftAsk(project)) === draft.same;
  const { id, state, provider, model, capMicros, host = null, costMicros = null, why = null, reason = null } = draft;
  const shown = { id, state, provider, model, capMicros, host, costMicros, why, reason, same };
  if (state === "pending" || state === "running") return shown;
  if (state !== "drafted") return same ? shown : null;
  const had = partsOf(project);
  // By its label or a path too: a part that got another name in the form is the one that was proposed.
  const alike = (p, q) => (p.label !== undefined && p.label === q.label) || (p.files ?? []).some((file) => (q.files ?? []).includes(file));
  const used = (p) => had.some((q) => partNameKey(q.name) === partNameKey(p.name) || (alike(p, q) && (p.repo === undefined || q.repo === undefined || p.repo === q.repo)));
  const parts = draft.proposed.filter((p) => !used(p) && (p.repo === undefined || project.members.includes(p.repo))).slice(0, PARTS_MAX - had.length);
  // Every one of them is there already: said while the project is as it was asked for, since a press is told of it.
  return parts.length === 0 && !same ? null : { ...shown, parts, read: [...draft.read] };
}
