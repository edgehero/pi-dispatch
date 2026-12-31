/**
 * pi's draft of a task as the console reads and plans it (issue #1358 part 2, `DES-TASK-DRAFT`): what one may spend, which model
 * the words go to, what a press asks for and where each draft stands. The page, the preview and the confirm read this one module.
 *
 * The console keeps the person's words and queues one job that names them; a worker does the rest
 * (`@edgehero/pi-dispatch/task-draft`, whose rules these are).
 */
import { DEFAULT_MODEL, DEFAULT_PROVIDER } from "@edgehero/pi-dispatch/config";
import { publishRedactor, secretValuesIn } from "@edgehero/pi-dispatch/doctor-results";
import { MICROS_PER_USD, formatMicros } from "@edgehero/pi-dispatch/money";
import { TASK_DRAFT_CAP_MAX_MICROS, draftWordsOf, goalsLookCap, isTaskDraftId, makeTaskDrafts, redactAsRead, taskDraftCap, taskDraftPicturesCap } from "@edgehero/pi-dispatch/task-draft";
import { draftModelOf, draftNeedsMicros, draftRequestBytes } from "@edgehero/pi-dispatch/task-draft-cost";
import { memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { draftLoginSaid } from "./draft-login.mjs";
import { folderName, foldersOf } from "./folder-task-view.mjs";
import { trackedWrite } from "./job-actions.mjs";
import { TaskRefused } from "./new-task-view.mjs";
import { notionalBoundProviders } from "./subscription-auth-view.mjs";

/**
 * What a draft is made with here, as the deployment's settings have it now: `{ capMicros, provider, model }`, `capMicros` 0 where
 * drafts are off and null where the setting does not read, so none is offered. Of a task's own draft also `picturesCapMicros` (issue #1697), what one
 * may spend whose task has pictures: more, since a picture is more to read than all of the words, unless the deployment set its own amount.
 */
export const draftTermsOf = (from) => ({ ...capTermsOf(taskDraftCap, from), picturesCapMicros: capTermsOf(taskDraftPicturesCap, from).capMicros });
/** The same of a look at the goals (issue #1674), which has a cap of its own: `setting` and `noun` what `draftShortSaid` calls it. */
export const goalsTermsOf = (from) => ({ ...capTermsOf(goalsLookCap, from), setting: "PI_GOALS_LOOK_COST_USD", noun: "look" });
/** The same with `capOf(env)` as what one may spend. */
export function capTermsOf(capOf, { env = {}, overlay = {} } = {}) {
  let capMicros;
  try {
    capMicros = capOf(env);
  } catch {
    capMicros = null;
  }
  return { capMicros, provider: overlay?.provider ?? env?.PI_PROVIDER ?? DEFAULT_PROVIDER, model: overlay?.model ?? env?.PI_MODEL ?? DEFAULT_MODEL };
}

/**
 * What one draft needs at least, as `(terms, input) => micros`: the most the call that writes it can cost on the deployment's model, from
 * the words and the automations it holds (`draftNeedsMicros`, held equal to the runner's own bound). Null where the model's price is not
 * known here, so nothing is said of it (`input.request` stands for the bytes of a request that is no draft of a task, `input.maxTokens` for the most it may answer), and Infinity where no call to it can be bounded. `readOverlay()` the overlay's `models.json`.
 */
export function makeDraftNeeds({ readOverlay = () => null, builtinModel, builtinChatModels }) {
  return (terms, input = {}) => {
    try {
      const model = draftModelOf(terms, { overlay: readOverlay(), builtinModel, builtinChatModels });
      return model === null ? null : draftNeedsMicros(model, input.request ?? draftRequestBytes(input), input.maxTokens);
    } catch {
      return null;
    }
  };
}
/**
 * Whether the deployment's model can look at a picture, as `(terms) => true | false | null` (issue #1697): null where that is not known here, and then
 * the draft says it itself. One that cannot is told of no more to spend.
 */
export function makeDraftSees({ readOverlay = () => null, builtinModel, builtinChatModels }) {
  return (terms) => {
    try {
      const input = draftModelOf(terms, { overlay: readOverlay(), builtinModel, builtinChatModels })?.input;
      return Array.isArray(input) ? input.includes("image") : null;
    } catch {
      return null;
    }
  };
}
/** The terms with what that says: a draft with a model that cannot look costs what any draft costs. */
export const draftTermsSeen = (terms, sees) => (sees === false ? { ...terms, sees, picturesCapMicros: terms.capMicros } : { ...terms, ...(sees === true && { sees }) });
/** Whether the cap has no room for even that: never on a subscription, whose calls it does not judge (`notional`, the providers bound to one). */
export const draftShort = ({ capMicros, provider }, needsMicros, notional = new Set()) => needsMicros !== null && needsMicros !== undefined && needsMicros > capMicros && !notional.has(provider);
/** The cap that would be enough, in whole cents and never less than is needed, or null where none a draft may have is. */
export function draftCapFor(needsMicros) {
  const cent = MICROS_PER_USD / 100;
  const enough = Number.isFinite(needsMicros) ? Math.ceil(needsMicros / cent) * cent : Infinity;
  return enough > TASK_DRAFT_CAP_MAX_MICROS ? null : enough;
}
/** Why the model can write no draft here and what to do about it, two sentences, for the page and for the preview. */
export function draftShortSaid({ capMicros, provider, model, setting = "PI_TASK_DRAFT_COST_USD", noun = "draft" }, needsMicros) {
  const enough = draftCapFor(needsMicros);
  const what = `${provider}/${model}`;
  const other = "Choose another default model on Settings";
  if (!Number.isFinite(needsMicros)) return [`What a ${noun} with ${what} costs cannot be held to a cap: its server may ignore one.`, `${other}.`];
  if (enough === null) return [`One ${noun} with ${what} can cost more than any ${noun} may spend, $${formatMicros(TASK_DRAFT_CAP_MAX_MICROS)}.`, `${other}.`];
  return [`One ${noun} with ${what} can cost up to $${formatMicros(enough)}, and a ${noun} may spend $${formatMicros(capMicros)} here.`, `${other}, or set ${setting} to at least ${formatMicros(enough)}.`];
}

/**
 * Why pi can write nothing with the deployment's model, or null where nothing is known against it: no login can carry it (issue #1840), else the cap has no room.
 * `{ login, why, way, open }`: `login` whether it is the first, `why` and `way` a sentence each, `open` the page of the way with what its button says. `view` is a page's own; `terms` what
 * one is made with, `needsMicros` what it can cost.
 */
export function draftStopSaid(terms, needsMicros, { data, now }) {
  const { subscriptionAuth = null, hostBudgets = null } = data?.snapshot ?? {};
  const held = draftLoginSaid(terms, { subscriptionAuth, hosts: hostBudgets, now });
  if (held !== null) return { login: true, ...held };
  if (!draftShort(terms, needsMicros, notionalBoundProviders(subscriptionAuth, { now }))) return null;
  const [why, way] = draftShortSaid(terms, needsMicros);
  return { login: false, why, way, open: { page: "config", label: "Open Settings" } };
}

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/**
 * The drafts over the console's held client. Every answer is an object: `{ unreadable }` where Valkey did not give one, with `mayStand`
 * for a stop that was sent (`trackedWrite`, issue #1614).
 */
export function makeTaskDraftService({ redis, drafts = makeTaskDrafts({ redis }), draftsOver = redis ? (client) => makeTaskDrafts({ redis: client }) : () => drafts }) {
  const guarded = async (fn) => {
    try {
      return await fn();
    } catch (error) {
      return { unreadable: codeOf(error), ...(error?.mayStand === true ? { mayStand: true } : {}) };
    }
  };
  return {
    add: (fields, opts) => guarded(() => drafts.add(fields, opts)),
    sameAs: (fields) => guarded(async () => ({ id: await drafts.sameAs(fields) })),
    read: (id) => guarded(async () => ({ draft: await drafts.read(id) })),
    stop: (id) => guarded(() => trackedWrite(redis ?? {}, async (client) => ({ stopped: await draftsOver(client).stop(id) }))),
    /** A draft whose job was never queued: nothing was bought, so its words may be asked for again at once. */
    unqueued: (id) => guarded(async () => ({ ended: await drafts.end(id, { state: "failed", why: "stopped", costMicros: 0 }) })),
  };
}

const refuse = (sentence) => { throw new TaskRefused(sentence); };

/** A folder's draft as a page has it: the folder by its place in its project now (`at`, null once it left) and its name, and no path. */
export function draftOnFolder({ member, ...draft }, place) {
  return { ...draft, folder: { at: place?.at ?? null, name: folderName(member) } };
}

/**
 * A press of Draft against projects.json and the settings as they are now (`termsNow()`, `draftTermsOf`): `{ fields, again, place }`,
 * `place` the repository (`{ kind, repo }`) or the folder (`foldersOf`'s), and `fields` what is kept for the worker, with `pictures` the task's own (issue #1697). Throws `TaskRefused` with the sentence a person reads; nothing is written and no one is asked.
 */
export function planTaskDraft(body, { projects, termsNow, env = {}, pictures = null }) {
  const { project, repository, folder, words, again } = body ?? {};
  const terms = termsNow();
  if (terms.capMicros === 0) refuse("drafts by pi are turned off here (PI_TASK_DRAFT_COST_USD is 0): write the task yourself, which is free. Nothing was asked");
  // The words under a picture go to the same model, so they are held to the same rule.
  const saidUnder = (pictures ?? []).map((p) => p.says ?? "").join("\n");
  if (terms.capMicros === null) refuse("what a draft may spend (PI_TASK_DRAFT_COST_USD) does not read, so none is asked for. Nothing was asked");
  if (!Array.isArray(projects)) refuse("the projects file could not be read, so which repository this is for is not known. Nothing was asked");
  if (again !== undefined && !isTaskDraftId(again)) refuse("again must be the id of a draft. Nothing was asked");
  const entry = typeof project === "string" ? projects.find((p) => p?.id === project) : undefined;
  if (entry === undefined) refuse("pick one of the projects this deployment has. Nothing was asked");
  const on = folder === undefined ? null : foldersOf(entry).find((f) => f.at === folder);
  if (on === undefined) refuse(`say which folder of ${project} this is for. Nothing was asked`);
  const place = on ?? memberRepo(repository);
  if (on !== null ? repository !== undefined : place === null || !(Array.isArray(entry.members) ? entry.members : []).includes(repository)) refuse(`say which repository of ${project} this is for. Nothing was asked`);
  const said = draftWordsOf(words);
  if (said.refusal) refuse(`${said.refusal}. Nothing was asked`);
  // Before they leave this machine for a provider: a key of this deployment's, or anything shaped like a token.
  // A character nobody sees in the middle of a key hides nothing: it was refused above, and the worker reads the kept words without one.
  const redact = publishRedactor(secretValuesIn(env));
  if (redactAsRead(saidUnder, redact) !== saidUnder) refuse("what you wrote under a picture holds what looks like a key or a token, and it would go to a model: take it out, or write the task yourself. Nothing was asked");
  if (redactAsRead(said.words, redact) !== said.words) refuse("your words hold what looks like a key or a token, and they would go to a model: take it out, or write the task yourself. Nothing was asked");
  return { fields: { project, member: on?.folder ?? repository, provider: terms.provider, model: terms.model, capMicros: pictures === null ? terms.capMicros : terms.picturesCapMicros ?? terms.capMicros, words: said.words, ...(pictures !== null && { pictures }) }, again: again ?? null, place };
}
