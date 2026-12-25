import { governedDollars, neutralState } from "@edgehero/pi-dispatch/allocation";
import { dollarLedgers, dollarWindowFits, dollarWindowPlan } from "@edgehero/pi-dispatch/dollar-budget";
import { modelPickedLater, pickupModelRoles, scopeHasCandidates } from "@edgehero/pi-dispatch/model-roles";
import { memberScopeOf, projectOf } from "@edgehero/pi-dispatch/projects";
import { billedModelRows } from "@edgehero/pi-dispatch/reserve-estimate";
import { dollarCapsFor, modelDollarRows, projectDollarCapsFor } from "@edgehero/pi-dispatch/scoped-limits";
import { formatMicros } from "@edgehero/pi-dispatch/money";

/**
 * What the dollar limits have left for a run nobody confirmed yet (issue #1603): how much of the tightest one is used or held,
 * and whether the run would fit now. Every rule is the WORKER's, imported: which limits a job is held to (`dollarCapsFor`,
 * `projectDollarCapsFor`, `governedDollars`, `modelDollarRows`), their keys and their windows (`dollarLedgers`,
 * `dollarWindowPlan`) and what fits (`dollarWindowFits`). It reads counters and reserves nothing: the worker decides when it
 * takes the job, so the words say "now".
 *
 * A limit is named by its kind and never by its scope: a folder's is a path of this host.
 */

/**
 * The queue data of the job a planner's answer would start, with its `kind`: a planner names the forge beside its job (`forge`) and
 * the queue adds it, and every limit of a repository or a folder is matched by it. A cron trigger's job is its schedule's. Null
 * where the answer holds none.
 */
export function plannedJob({ job = null, schedule = null, forge = null } = {}) {
  const data = job ?? schedule?.data ?? null;
  return data === null ? null : { ...data, kind: data.kind ?? forge ?? "local" };
}

/**
 * The split of the budget a job is held to, as the worker's pickup reads it (`reconcile`), or null where this console cannot
 * say: a split made for another envelope, one a newer release wrote, or one that does not read. A plan that ran out, or whose delegation is off, gives
 * way to the envelope's own weights, and so does no split at all.
 */
export function splitInForce({ envelope, digest, state, now }) {
  if (state === null) return neutralState(envelope, digest, now);
  if (state.envelopeDigest !== digest) return null;
  const over = (state.planId !== null && !envelope.delegation?.enabled) || (state.validUntil && Date.parse(state.validUntil) <= now.getTime());
  return over ? neutralState(envelope, digest, now) : state;
}

/**
 * `jobs` with the models whose limits each is held to: `models`, null for any model, and `later`, true where the pickup still picks one.
 * The worker's own role step says it (`pickupModelRoles`), since a role's model joins a job's list there and is held with it. A job
 * whose model is picked holds that model and its auxiliary ones, as `candidateJob` has them, so here the auxiliary ones and the model
 * already drawn. A role of candidates turns on what a machine holds, and a job the step refuses starts nothing: both are left open.
 * `read()` is `{ settings, modelRoles }`, asked only where some model has a limit.
 */
export async function withRoles(jobs, { limits, projects, allowedModels }, read) {
  if (modelDollarRows(limits, null).length === 0) return jobs;
  const { settings, modelRoles } = read();
  return Promise.all(jobs.map(async (j) => {
    if (j.data === null || j.data === undefined) return j;
    const aux = j.data.auxiliaryModels ?? [];
    if (j.reserve.drawn) return { ...j, models: [j.reserve.drawn.ref, ...aux], later: false };
    if (j.reserve.pool !== undefined || modelPickedLater(j.data)) return { ...j, models: aux, later: true };
    const project = projectOf(j.data, projects);
    if (scopeHasCandidates(modelRoles, project)) return { ...j, models: j.data.models ?? [], later: true };
    const step = await pickupModelRoles(j.data, { settings, allowedModels, readRoles: () => modelRoles, project });
    if (step.refused) return { ...j, models: [], later: true };
    return modelPickedLater(step.job) ? { ...j, models: aux, later: true } : { ...j, models: step.job.models ?? null, later: false };
  }));
}

/**
 * The windows `jobs` would be held in, each once with what they add to it together: `[{ kind, model, window, key, capMicros,
 * addMicros }]`, and `later`, true where a model's own limit may apply that only the pickup can name. A job is `{ data, reserve }`:
 * its queue data and its `estimateReserve`, which holds dollars (the reader leaves out one that holds none). With no `data` (an act that starts no job of its
 * own) only the deployment's limits, or a split's whole, are known to apply, and `partial` says so. `models` and `later` are `withRoles`'s.
 */
export function windowsOf(jobs, { caps, limits, projects, split = null, envelope = null, notional = null, now }) {
  const at = new Map();
  let later = false, partial = false;
  for (const { data, reserve, models: list = null, later: open = false } of jobs) {
    const amount = reserve?.dollarsMicros;
    const known = data !== null && data !== undefined;
    const project = known ? projectOf(data, projects) : null;
    const operator = { dollarCaps: caps, scopedDollars: known ? dollarCapsFor(data, limits) : null, projectDollars: known ? projectDollarCapsFor(limits, project) : null };
    const governed = envelope === null ? operator : governedDollars({ envelope, state: split, member: project === null ? null : { id: project, member: memberScopeOf(data) }, operator });
    const held = known ? governed : { dollarCaps: governed.dollarCaps, scopedDollars: null, projectDollars: null, otherDollars: null };
    const models = known ? billedModelRows(modelDollarRows(limits, list), notional) : [];
    if (open) later = true;
    if (!known) partial = true;
    const kindOf = new Map([[held.scopedDollars?.keyPrefix, data?.kind === "local" ? "folder" : "repository"], [held.projectDollars?.keyPrefix, "project"], [held.otherDollars?.keyPrefix, "other"], ...models.map((m) => [m.keyPrefix, "model"])]);
    const refOf = new Map(models.map((m) => [m.keyPrefix, m.ref]));
    for (const w of dollarWindowPlan({ ledgers: dollarLedgers(held.dollarCaps, { scope: held.scopedDollars, project: held.projectDollars, other: held.otherDollars, models }), amountMicros: amount, now }).windows) {
      const row = at.get(w.key) ?? { kind: kindOf.get(w.ledger) ?? "deployment", model: refOf.get(w.ledger) ?? null, window: w.window, key: w.key, capMicros: w.cap, addMicros: 0 };
      row.addMicros += amount;
      at.set(w.key, row);
    }
  }
  return { windows: [...at.values()], later, partial };
}

/**
 * The tightest of `windows` over their `counters` (`{ [key]: micros }`, an absent key an honest 0): `{ kind, model, window,
 * capMicros, usedMicros, addMicros, fits }`, the one with the least room once the run is held in it, or null with none.
 */
export function tightestOf(windows, counters) {
  const rows = windows.map((w) => ({ ...w, usedMicros: counters[w.key] ?? 0 }));
  if (rows.some((w) => !Number.isSafeInteger(w.usedMicros) || w.usedMicros < 0)) return { unread: "counter" };
  const room = (w) => w.capMicros - w.usedMicros - w.addMicros;
  const least = rows.reduce((a, b) => (a === null || room(b) < room(a) ? b : a), null);
  if (least === null) return null;
  const { key: _key, ...row } = least;
  return { ...row, fits: dollarWindowFits(least.usedMicros + least.addMicros, least.capMicros) };
}

const PERIOD = Object.freeze({ day: "today's", week: "this week's", month: "this month's" });
const WHOSE = Object.freeze({
  deployment: "for the whole deployment", folder: "for its folder", repository: "for its repository", project: "for its project",
  other: "for work in no project of the budget split",
});
/** What a page says where the limits' use cannot be read: never that a run fits. */
export const LEFT_UNREAD = "What the dollar limits have left now is not known: it could not be read.";

/** `left` in words, or null where no dollar limit applies. `count` is how many runs it is of. */
export function leftText(left, count = 1) {
  if (left === null || left === undefined) return null;
  if (left.unread) return LEFT_UNREAD;
  const whose = left.kind === "model" ? `for the model ${left.model}` : WHOSE[left.kind];
  const it = count > 1 ? "they fit together" : "it fits", not = count > 1 ? "they do not all fit: the worker would refuse what is over" : "it does not fit: the worker would refuse it";
  // Some of several runs hold an amount nobody could work out: what the others hold may be too much, and is never said to be enough.
  if (left.unknown > 0 && left.fits) return `Now $${formatMicros(left.usedMicros)} of ${PERIOD[left.window]} $${formatMicros(left.capMicros)} ${whose} is used or held. Whether they fit together is not known, since what ${left.unknown} of them ${left.unknown === 1 ? "holds" : "hold"} is not.`;
  const tail = left.partial ? " A limit of its own project, repository or model, or its share of a budget split, is not looked at here." : left.later ? " The model it picks may have a limit of its own." : "";
  return `Now $${formatMicros(left.usedMicros)} of ${PERIOD[left.window]} $${formatMicros(left.capMicros)} ${whose} is used or held, so ${left.fits ? it : not}.${tail}`;
}
