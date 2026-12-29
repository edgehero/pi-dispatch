/**
 * pi's new steps for a To do, as the console reads and asks for them (issue #1743, `REQ-QUESTION-LIFECYCLE`, `INT-STEPS-DRAFTS`): the asks over the held client, and a press held
 * against the request and the settings as they are. The console queues one job that names the request; a worker does the rest
 * (`@edgehero/pi-dispatch/steps-draft`, whose rules these are) and writes the steps into it, so what a page shows of an ask is only where it stands.
 */
import { questionTodoOf } from "@edgehero/pi-dispatch/question-record";
import { requestStepAsked } from "@edgehero/pi-dispatch/request-contract";
import { isStepsDraftId, makeStepsDrafts, stepsDraftMember, stepsWanted } from "@edgehero/pi-dispatch/steps-draft";
import { stepsDraftCap } from "@edgehero/pi-dispatch/task-draft";
import { STEPS_DRAFT_MAX_TOKENS, stepsDraftRequestBytes } from "@edgehero/pi-dispatch/task-draft-cost";
import { capTermsOf, makeTaskDraftService } from "./task-draft-view.mjs";

/** What one is made with here (`draftTermsOf`), its cap its own. */
export const stepsTermsOf = (from) => ({ ...capTermsOf(stepsDraftCap, from), noun: "run" });

/** The asks over the console's held client, answered as a task's drafts are, and `latest`, the newest one of a request as it asks now: `{ draft }`, null for none. */
export function makeStepsDraftService({ redis, drafts = makeStepsDrafts({ redis }), draftsOver = redis ? (client) => makeStepsDrafts({ redis: client }) : () => drafts }) {
  const service = makeTaskDraftService({ redis, drafts, draftsOver });
  return {
    ...service,
    latest: async ({ question, generation }) => {
      const same = await service.sameAs({ question, generation });
      return same.unreadable !== undefined ? same : same.id === null ? { draft: null } : service.read(same.id);
    },
  };
}

/** Whether pi can be asked for the steps of a To do, in the words an operator reads (`questionTodoOf`): it has one that holds nothing to do, and stands in a repository. */
export const stepsAskable = (todo) => stepsDraftMember(todo) !== null && stepsWanted(todo).length > 0;

/** Where pi's new steps for one To do stand, for an operator who may ask: `{ capMicros, draft }`, null for a draft that is not there, or `{ unread: true }`. `reader` is `{ latest, terms }`. */
export async function stepsAskedOf({ id, generation }, reader) {
  const got = await Promise.resolve().then(() => reader.latest({ question: id, generation })).catch(() => ({ unreadable: "error" }));
  if (got.unreadable !== undefined) return { unread: true };
  const d = got.draft;
  return { capMicros: reader.terms().capMicros, draft: d === null ? null : { id: d.id, state: d.state, provider: d.provider, model: d.model, capMicros: d.capMicros, ...Object.fromEntries(["why", "reason", "host", "costMicros"].filter((k) => d[k] !== undefined).map((k) => [k, d[k]])) } };
}

/** `words` (question id to what a page reads of it, its To do in `todo`) with that beside each To do that can have new steps (`todo.asking`); `generationOf(id)` as the page shows it. The words as they were where there is no reader. */
export async function withStepsAsked(words, generationOf, reader) {
  if (typeof reader?.latest !== "function" || words === null || typeof words !== "object") return words;
  return Object.fromEntries(await Promise.all(Object.entries(words).map(async ([id, w]) => {
    const generation = stepsAskable(w?.todo) ? generationOf(id) : null;
    return [id, Number.isSafeInteger(generation) ? { ...w, todo: { ...w.todo, asking: await stepsAskedOf({ id, generation }, reader) } } : w];
  })));
}

/** A press of Ask pi for the steps on the open To do `record`: `{ fields, again, wanted, weighed }`, `fields` what is kept for the worker, or `{ refusal }`. */
export function planStepsDraft({ record, again, terms }) {
  if (again !== undefined && !isStepsDraftId(again)) return { refusal: "again must be the id of an earlier ask. Nothing was asked" };
  if (terms.capMicros === 0) return { refusal: "short runs like this one are turned off here (PI_TASK_DRAFT_COST_USD is 0). Nothing was asked" };
  if (terms.capMicros === null) return { refusal: "what such a run may spend (PI_TASK_DRAFT_COST_USD) does not read, so none is asked for. Nothing was asked" };
  const todo = questionTodoOf(record);
  const member = stepsDraftMember(todo);
  if (member === null) return { refusal: "this To do stands in no repository on a forge, so pi has nothing to read its steps from. Nothing was asked" };
  const wanted = stepsWanted(todo);
  if (wanted.length === 0) return { refusal: "every step of this To do says what to do already: reload the page to see them. Nothing was asked" };
  return {
    fields: { question: record.id, generation: record.generation, member, provider: terms.provider, model: terms.model, capMicros: terms.capMicros }, again: again ?? null, wanted, of: record.todo.steps.length,
    weighed: { request: stepsDraftRequestBytes({ steps: record.todo.steps.map(requestStepAsked) }), maxTokens: STEPS_DRAFT_MAX_TOKENS },
  };
}
