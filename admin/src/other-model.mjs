/**
 * Another model for one waiting job (issue #1734, the WorkTaskCalm card's `p-wkc-plan` and `p-wkc-out`): a job that waits for a plan with room or for
 * a sign-in may start on a model that a key pays, this one time. PURE: the page offers by it, and the planner and the write in `job-actions.mjs`
 * judge by it. Its automation keeps its own models: only the job's own data changes, never the file, nor a schedule's template.
 */
import { CAP_LOGIN, parseCaps } from "@edgehero/pi-dispatch/capabilities";
import { modelOnList, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";

/** The action's name, here so that a panel can draw its button. */
export const OTHER_MODEL_ACTION = "start-other-model";

/** The waits another model ends: each is for the login the job's own model runs on. */
export const OTHER_MODEL_WHYS = Object.freeze(["subscription-quota", "subscription-reserve", "subscription-auth", "subscription-usage", "login-signed-out", "agent-limit"]);

/** Work that is bound to the model it began on, or that no automation asked for: it keeps the model it has. */
const BOUND_FIELDS = Object.freeze(["recoveryOf", "parkedReply", "approvalRequestId", "command", "canary", "purpose", "watch", "council", "mergeGate", "mergeReview", "taskDraft", "fixDraft", "answerDraft", "modelPoolCheck", "questionGrouping", "packageCanary", "dispatcherDecision"]);
/** What says which model a job runs on. `models`, the list it may use, stays: another model never widens it. */
const CHOICE_FIELDS = Object.freeze(["provider", "model", "modelSelection", "fallbackModels", "modelPool"]);
export const MODELS_MAX = 20;

const list = (value) => (Array.isArray(value) ? value : []);
const providersOf = (refs) => list(refs).map((ref) => splitModelEntry(ref)?.provider).filter((provider) => typeof provider === "string");

export const OTHER_MODEL_REFUSALS = Object.freeze({
  notHeld: "it does not wait in line any more, so nothing was changed",
  unread: "what it waits for could not be read, so nothing was changed",
  reason: "it does not wait for a plan or a sign-in, so nothing was changed",
  changed: "it changed since you looked: look at it again. Nothing was changed",
  moved: "a machine took it meanwhile, or it left the line. Nothing was changed",
  credit: "it began on the credit of its plan and is held to that, so nothing was changed",
  bound: "it goes on with work that is bound to the model it began on, so nothing was changed",
  helpers: "its helper models run on a plan as well, so it would wait again. Nothing was changed",
  model: "that is no model, written as provider/model. Nothing was changed",
  ceiling: "its automation does not allow that model. Nothing was changed",
  plan: "that model runs on a plan too, so it might wait again. Nothing was changed",
});

/**
 * What a waiting job's data becomes on `ref`: `{ data }`, or `{ refusal }`, a key of `OTHER_MODEL_REFUSALS`. `onPlans` holds the providers that a
 * login pays here, `allowed` the deployment's own list of models (null for none), which counts where the job carries none.
 */
export function otherModelOf(data, ref, { onPlans = [], allowed = null } = {}) {
  const split = typeof ref === "string" ? splitModelEntry(ref) : null;
  if (split === null || split === undefined) return { refusal: "model" };
  if (BOUND_FIELDS.some((key) => data?.[key] !== undefined && data[key] !== false && data[key] !== null)) return { refusal: "bound" };
  const plans = new Set(onPlans);
  if (plans.has(split.provider)) return { refusal: "plan" };
  if (!modelOnList(data?.models ?? allowed, split.provider, split.model)) return { refusal: "ceiling" };
  if (providersOf(data?.auxiliaryModels).some((provider) => plans.has(provider))) return { refusal: "helpers" };
  const out = Object.fromEntries(Object.entries(data ?? {}).filter(([key]) => !CHOICE_FIELDS.includes(key)));
  return { data: { ...out, provider: split.provider, model: split.model } };
}

/** The providers a login pays on this deployment, from the published logins; null where they could not be read or part of one did not arrive (`missing`), which is never
 * "none". A machine that publishes nothing (`silent`) mostly keeps no logins, and is no fault. One that keeps some and could not publish just now still says which in its
 * registry row, so `hosts`, the live rows, count too: null where those could not be read. */
export const providersOnPlans = (auth, hosts) => !Array.isArray(hosts) || !Array.isArray(auth?.connections) || auth.missing === true || auth.state === "unavailable" || auth.state === "unknown" ? null : [...new Set([...list(auth?.connections).map((c) => c?.provider), ...hosts.flatMap((h) => [...parseCaps(h?.caps)]).filter((cap) => cap.startsWith(`${CAP_LOGIN}:`)).map((cap) => cap.split(":")[1])].filter((provider) => typeof provider === "string"))];

/**
 * The models a page offers, newest used first: each one ran a job here to its end, is on no login, and is one the automation allows (`trigger`, null
 * where it is not known). A model nobody used is not offered, since nothing says that a key for it is here. The planner judges the job itself.
 */
export function otherModelsFor({ runs = [], trigger = null, auth = null, hosts = null } = {}) {
  const plans = providersOnPlans(auth, hosts);
  if (plans === null) return [];
  const onPlans = new Set(plans);
  if (providersOf(trigger?.auxiliaryModels).some((provider) => onPlans.has(provider))) return [];
  const at = (run) => Date.parse(run?.endedAt ?? "") || 0;
  const used = list(runs).filter((run) => run?.exitCode === 0 && typeof run.provider === "string" && typeof run.model === "string" && !onPlans.has(run.provider) && modelOnList(trigger?.models ?? null, run.provider, run.model));
  return [...new Set(used.sort((a, b) => at(b) - at(a)).map((run) => `${run.provider}/${run.model}`))].filter((ref) => splitModelEntry(ref) !== null).slice(0, MODELS_MAX);
}
