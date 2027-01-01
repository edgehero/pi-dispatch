/**
 * Which logins an automation's jobs can run on, and so which included credits they can spend (issues #1605 and #1606): the one answer
 * that the Edit tab's switch, its two previews and a login's own preview are drawn from. Pure: it reads what the machines published and
 * what the files say, and asks nothing.
 *
 * AS THE WORKER DECIDES IT. The automation's own choice, else its project's, else the default of a machine (login-source.mjs); then,
 * where the machine that keeps that login has a list with it, the others of that list in its order (login-next.mjs). Each condition is the
 * worker's own function and none is written again here: whether a credit is open to a job (`creditOpenTo`), whether one login's could pay
 * for all it may call (`creditCouldPay`), whether a list moves it at all (`mayTakeNext`), and whether to another machine
 * (`heldToItsMachine`). `admin/test/login-reach-worker.test.mjs` holds the answer to what the worker's pickup does. An automation whose
 * repository is known only when an event comes can be any project's, so each project's choice counts.
 *
 * WHAT NO MACHINE SAID IS NOT "NONE": a credit whose machine is away or does not say is `unsaid`, and a file or a list that could not be
 * read is named, for the words to say so.
 */
import { oneOf } from "./login-how.mjs";
import { allowedModelsFrom, modelFrom, providerFrom } from "@edgehero/pi-dispatch/config";
import { effectiveJobOf } from "@edgehero/pi-dispatch/effective-job";
import { chooseLogins } from "@edgehero/pi-dispatch/login-limits";
import { creditCouldPay, heldToItsMachine, mayTakeNext, modelsAsked } from "@edgehero/pi-dispatch/login-next";
import { subscriptionRoutes } from "@edgehero/pi-dispatch/model-ref";
import { CREDIT_PROVIDERS, creditOpenTo, creditSaid, saidVerdict } from "@edgehero/pi-dispatch/plan-credit";
import { effectiveCostCapMicros, formatMicros } from "@edgehero/pi-dispatch/money";
import { publishedAdmission } from "@edgehero/pi-dispatch/subscription-quota";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { quotaReserveBlock } from "@edgehero/pi-dispatch/subscription-runtime";
import { whatPaysNow } from "@edgehero/pi-dispatch/what-pays";
import { projectsOfEntry } from "./login-holds.mjs";
import { listed } from "./words.mjs";

const own = (value, key) => (value !== null && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key) ? value[key] : undefined);
const rowsOf = (value) => (Array.isArray(value) ? value : []);

/** What a published row says of its login's credit: `{ credit, unsaid }`, `unsaid` "away" or "silent" where nobody can say there is none. */
export function creditOfRow(row, hosts) {
  if (!CREDIT_PROVIDERS.includes(row?.provider)) return { credit: null, unsaid: null };
  if (row.state === "other-host") return { credit: null, unsaid: own(hosts, row.ownerHost) === undefined ? "away" : "silent" };
  const credit = creditSaid(row.credit ?? null);
  return { credit, unsaid: credit === null && row.credit !== null ? "silent" : null };
}
/** Why a credit is not known, after its login's name. */
export const unsaidWords = ({ host, unsaid }) => (unsaid === "away" ? `${host} is away` : `${host} does not say`);

const STATE_STOPS = Object.freeze({
  "reauth-required": ["plan-reauth", "Plan needs signing in again"], disconnected: ["plan-disconnected", "Plan disconnected"],
  "refresh-uncertain": ["plan-refresh", "Plan refresh uncertain"], "adapter-unavailable": ["plan-adapter", "Plan adapter unavailable"],
});
/** What a job may cost at most on a login's paid extra usage, micro-dollars, or null where a person allowed none. */
export const extraUsageOf = (conn) => (Number.isSafeInteger(conn?.extraUsageCreditMicros) && conn.extraUsageCreditMicros > 0 ? conn.extraUsageCreditMicros : null);
/**
 * What a job on a login's plan meets now, over the login as `subscriptionAuthView` gives it: `{ stop, pays, past }`. `stop` is null where it
 * starts there, else `{ code, text, until? }`. `pays` is then "plan", or "trial" for the one job that tries a plan whose reset nobody knows.
 * `past` is of a full plan whose owner lets a job go on past it on the provider's bill: `{ upTo, held }`, up to what a job, and `held` the
 * reserve's own stop where only marked work may. That is the last of what pays (`paysOf`), so a full plan is a full one first.
 *
 * THE ANSWER IS THE PICKUP'S OWN (`quotaAdmission`, then `quotaReserveBlock`), and no rule of a quota is written again here. `next` asks for a login that would
 * stand in for a job's own: it goes past no plan's end. `marked` is whether the automation may use the last percent, `modelRef` the model
 * where it is known. Only `plan-window-full` is a plan a credit takes the place of.
 */
export function planPaysOf(conn, { now, marked = false, next = false, modelRef = null }) {
  const stopped = (code, text, more = {}) => ({ stop: { code, text, ...more }, pays: null, past: null });
  if (!conn) return { stop: null, pays: "plan", past: null };
  if (conn.expired === true) return stopped(...STATE_STOPS["reauth-required"]);
  if (Object.hasOwn(STATE_STOPS, conn.state)) return stopped(...STATE_STOPS[conn.state]);
  if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(conn.provider)) return { stop: null, pays: "plan", past: null };
  const { quota } = subscriptionRoute(conn.provider), upTo = extraUsageOf(conn);
  const ask = (extraUsagePastLimit) => publishedAdmission(conn.quota, { provider: conn.provider, at: now, modelRef, allowExtraUsage: upTo !== null, extraUsagePastLimit, maxCreditMicros: upTo, requireExtraUsageKnownDisabled: quota.extraUsage });
  const got = ask(false);
  const full = got.status.windows.some((row) => row.state === "exhausted"), on = got.status.extraUsage.enabled;
  // Refused, and neither its plan nor its credit pays. Where a job reads the plan before it starts, that answers it, so nothing is known to stop it.
  const refused = got.reason === "subscription-extra-usage";
  if (refused && (on === true || full || got.status.fresh === true)) return stopped("plan-extra-usage", on === true ? "Extra usage is on and not allowed here" : "Whether extra usage is on is not known");
  const reserve = quota.reserve && !marked ? quotaReserveBlock(got.status, conn.reservePercent, now) : null;
  const held = reserve === null ? null : stopped("plan-reserve", "Plan quota reserve reached", { until: reserve.resetAt });
  if (got.ok !== true && !refused) return { ...stopped("plan-window-full", "Plan window full", { until: got.until ?? got.status.until ?? null }), past: !next && upTo !== null && ask(true).ok === true ? { upTo, held: held?.stop ?? null } : null };
  if (held !== null) return held;
  return { stop: null, pays: got.reason === "subscription-trial" ? "trial" : "plan", past: null };
}
/** Up to what a job of this published login goes on past its full plan on paid extra usage, micro-dollars, or null where it does not. */
export const pastPlan = (row) => (row?.quota?.extraUsage?.enabled === true ? extraUsageOf(row) : null);
/**
 * What pays for the next job over the logins it can run on, by the worker's one order (what-pays.mjs): `{ by, at, pays, upTo }`, or null where it
 * waits. `by` is the step, `at` the login and `pays` "plan", "trial", "credit" or "extra-usage". `logins` are `{ next, plan, credit }`: its own first
 * and then those of its list, each with `planPaysOf`'s answer and whether its credit could pay. The list is opened by a full plan alone, and a plan that one job may only try takes no other login's work.
 */
export function paysOf(logins) {
  const own = logins.filter((one) => !one.next), more = logins.filter((one) => one.next), full = (one) => one.plan.stop?.code === "plan-window-full";
  const first = (rows, pays) => { for (const one of rows) { const got = pays(one); if (got !== null) return got; } return null; };
  const plan = (one) => (one.plan.stop === null ? { at: one, pays: one.plan.pays, upTo: null } : null), credit = (one) => (full(one) && one.credit === true ? { at: one, pays: "credit", upTo: null } : null);
  const got = whatPaysNow({
    plan: () => first(own, plan), credit: () => first(own, credit),
    next: () => (own.length > 0 && !own.some(full) ? null : first(more, (one) => whatPaysNow({ plan: () => (one.plan.pays === "trial" ? null : plan(one)), credit: () => credit(one) })?.got ?? null)),
    extra: () => first(own, (one) => (full(one) && one.plan.past !== null && one.plan.past.held === null ? { at: one, pays: "extra-usage", upTo: one.plan.past.upTo } : null)),
  });
  return got === null ? null : { by: got.by, ...got.got };
}
/** What stops a job there, or null (`planPaysOf`). */
export const planStopOf = (conn, options) => planPaysOf(conn, options).stop;

/** An automation as a page's row holds it, in the file's own shape, as far as this asks. */
export const automationOfRow = (t) => ({ on: { type: t.type }, run: { ...t, kind: t.runKind ?? t.forge ?? (t.type === "cron" ? "local" : undefined) } });

/**
 * What a job runs on where its automation names no model or no list of allowed ones, as a pickup takes them: `{ provider, model, allowedModels }`
 * and `maxCostUsd`, what it lets any run cost, null for no such limit, from the deployment's `.env` and its settings, or null where that does not load, which is no answer about any job.
 */
export function deploymentModelsOf(env, overlay = {}) {
  try { return { provider: overlay?.provider ?? providerFrom(env ?? {}), model: overlay?.model ?? modelFrom(env ?? {}), allowedModels: allowedModelsFrom(env ?? {}), maxCostUsd: overlay?.maxCostUsd ?? (env?.PI_MAX_COST_USD || null) }; } catch { return null; }
}

const MODEL_FIELDS = Object.freeze(["provider", "model", "models", "fallbackModels", "modelSelection", "auxiliaryModels"]);
const nameOf = (provider) => (SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) ? subscriptionRoute(provider).name : provider);

/**
 * The models its jobs may call, by the worker's own reading of a job: `only` the providers a login is asked for, null where a role or a
 * default nobody read may choose any; `calls(provider)` whether a job may call a model of it at all; `pays(provider)` whether that provider's
 * credit could pay for a whole job; `held` whether a job stays with its machine's logins; `names` every provider it may call; and `unread` whether it runs on
 * the deployment's own models, which could not be read.
 */
function modelsOf(run, deployment) {
  const job = effectiveJobOf(Object.fromEntries(MODEL_FIELDS.filter((field) => run?.[field] !== undefined && run[field] !== null).map((field) => [field, run[field]])), deployment ?? {}, deployment?.allowedModels ?? null);
  const open = job.modelSelection === undefined && (typeof job.provider !== "string" || typeof job.model !== "string" || job.model.startsWith("role:"));
  if (open) delete job.provider;
  const asked = modelsAsked(job), mains = open ? new Map() : asked.mains;
  const called = [...new Set([...mains.keys(), ...asked.aux.keys(), ...subscriptionRoutes(job).map((ref) => ref.provider)])];
  // A role's or a default's model that nobody read is one of the allowed list, where there is one.
  const only = open ? (job.models === undefined ? null : called) : [...new Set([...mains.keys(), ...asked.aux.keys()])];
  return { only, calls: (provider) => only === null || called.includes(provider), pays: (provider) => creditCouldPay(job, provider, asked), held: heldToItsMachine({ mains, aux: asked.aux }), names: called.map(nameOf), unread: open && (deployment ?? null) === null };
}

/** Whether an automation starts no run that calls a model: a watch rule, a command, and a test of main that the repository's own checks prove (issue #1581). */
export const runsNoModel = ({ on, run } = {}) => on?.type === "watch" || typeof run?.command === "string" || run?.hasCommand === true || (on?.type === "after_merge" && run?.main?.proof === "checks");
/** Whether a job of an automation may call a model of a provider at all, where `deployment` is what it runs on without one of its own; true where that was not read. */
export const mayCall = (run, deployment, provider) => modelsOf(run, deployment).calls(provider);

/** What one run may cost, micro-dollars, as a pickup takes it: the lower of the automation's limit and the deployment's, `Infinity` for none at all, or null where that is not known. */
function capOf(run, deployment = null) {
  const said = deployment?.maxCostUsd !== undefined;
  if (!said && (run?.maxCostUsd === undefined || run.maxCostUsd === null)) return null;
  try { return effectiveCostCapMicros(run?.maxCostUsd ?? null, deployment?.maxCostUsd ?? null) ?? Infinity; } catch { return null; }
}
/**
 * The logins of `ids` on which a job of `run` is refused before it starts (`auth-credit-cap-required`, subscription-runtime.mjs): one run may cost more than the paid extra usage
 * allowed there. Nothing is said where the deployment's limit was not read, since a lower one would let the job start. `[{ id, hosts }]`, `hosts` null where that is so on every machine that keeps it. No list moves such a job, and no credit pays for it.
 */
export function refusedOn(status, { provider, ids, run = null, deployment = null }) {
  const cap = run === null ? null : capOf(run, deployment), worker = typeof run?.worker === "string" ? run.worker : null;
  if (cap === null || deployment?.maxCostUsd === undefined || !Array.isArray(status?.connections)) return [];
  return [...new Set(ids)].flatMap((id) => {
    const rows = status.connections.filter((row) => row?.provider === provider && row.id === id && (worker === null || row.ownerHost === worker)), over = rows.filter((row) => cap > (extraUsageOf(row) ?? Infinity));
    return over.length === 0 ? [] : [{ id, hosts: over.length === rows.length ? null : over.map((row) => row.ownerHost) }];
  });
}
/** Whether a list moves any job of this automation. A comment may be on an issue or on a pull request, so it counts as an issue's, which one moves. */
export const listMoves = (on, run) => mayTakeNext({ data: { ...(run?.resume === true ? { resume: true } : {}), target: { type: on?.type === "pull_request" ? "pull_request" : "issue" } } }, {});

/**
 * The next logins that jobs on `row` go on with, as the machine that keeps it lists them: `null` where that machine says nothing. `moves` and
 * `held` are the automation's (`listMoves`, `modelsOf`), and `cap` what a run of it may cost (`capOf`): a login with paid extra usage takes only a job that
 * may spend no more than that allows, also where the job would stay in its plan. `may` is every login the work is held to, in its order, or null for
 * no such limit (`onlyLogins`, login-limits.mjs): a list goes on with those of them it has, and opens no other.
 */
function listFrom(row, { status, worker = null, moves = true, held = false, cap = null }, may = null) {
  // A job that may spend more than its own login allows beside the plan is refused there, so no list ever moves it.
  if (!moves || (cap !== null && cap > (extraUsageOf(row) ?? Infinity))) return [];
  const keeper = own(status.hosts, row.ownerHost);
  if (row.state === "other-host" || keeper === undefined || keeper === null) return null;
  const ids = own(keeper.next, row.provider);
  if (!Array.isArray(ids) || !ids.includes(row.id)) return [];
  return (may === null ? ids : may.filter((id) => ids.includes(id))).filter((id) => id !== row.id).flatMap((id) => {
    const ownerHost = own(keeper.logins, id)?.ownerHost;
    // A job on one machine's own queue is met by no other, so it goes on with that machine's logins alone.
    if (ownerHost === undefined || (worker !== null && ownerHost !== worker) || (held && ownerHost !== row.ownerHost)) return [];
    const next = status.connections.find((one) => one?.provider === row.provider && one.id === id && one.ownerHost === ownerHost);
    return cap !== null && cap > (extraUsageOf(next) ?? Infinity) ? [] : [{ id, provider: row.provider, ownerHost, row: next }];
  });
}

/**
 * On which machines the room of a group's logins is compared (issue #1778): `[{ host, ids }]` for each machine that keeps `login`, `ids` those of `may` its list has together with it for this work,
 * `login` alone where that is none, and `dear` those of them this work's dollar limit is too high for: one of them stops the whole comparison. `[]` where no job of it is moved by a list, and null where no machine says it.
 */
export function comparedOn(status, { provider, login, may, on = null, run = null, deployment = null }) {
  if (run !== null && !listMoves(on, run)) return [];
  const worker = typeof run?.worker === "string" ? run.worker : null, held = run !== null && modelsOf(run, deployment).held;
  const rows = !Array.isArray(status?.connections) || !status.hosts ? [] : status.connections.filter((row) => row?.provider === provider && row.id === login && (worker === null || row.ownerHost === worker));
  const got = rows.map((row) => ({ host: row.ownerHost, to: listFrom(row, { status, worker, held }, may) }));
  return got.length === 0 || got.some(({ to }) => to === null) ? null : got.map(({ host, to }) => {
    const at = [{ id: login, row: rows.find((row) => row.ownerHost === host) }, ...to], cap = run === null ? null : capOf(run, deployment);
    return { host, ids: may.filter((id) => at.some((one) => one.id === id)), dear: cap === null ? [] : at.filter(({ row }) => cap > (extraUsageOf(row) ?? Infinity)).map(({ id }) => id) };
  });
}

/** What one level says of `provider` alone, as `chooseLogins` takes it: another provider's limit answers nothing here. */
const levelOf = (one, provider) => { const at = (map) => (own(map, provider) === undefined ? undefined : { [provider]: map[provider] }); return { logins: at(one?.logins), onlyLogins: at(one?.onlyLogins) }; };

/** The groups of logins of a triggers file as this file takes them: null where they could not be read, so that a group nobody read is not taken for one that is not there. */
export const groupsRead = (triggers) => (triggers?.loginGroupsUnread === true ? null : triggers?.loginGroups ?? {});

/** What the worker chooses for a job of `run` in the project `one`, over every provider at once. */
const choiceOf = (run, one, groups) => chooseLogins({ automation: { logins: run?.logins, onlyLogins: run?.onlyLogins }, project: one, groups: groups ?? {} });

/**
 * The logins of `provider` that new work of `run` starts on: `{ mine, lost, refused, projectsUnread }`, `mine` each published row with `may`, every login that
 * work is held to (null for none), `lost` the ids a person chose that no machine says it keeps, and `refused` why some of it starts on none. The worker's
 * own rule says which (`chooseLogins`), over the automation and each project its work can be in; without a choice it is each machine's default. `groups` is the
 * triggers file's `loginGroups`.
 */
function startsOn(provider, { status, on, run, projects, worker, groups }) {
  const rows = status.connections.filter((row) => row?.provider === provider);
  // Only its own machine takes a job of that machine's queue, so a login another one keeps never pays for it.
  const kept = (id) => rows.filter((row) => row.id === id && (worker === null || row.ownerHost === worker));
  // A status from before the reader said what each machine has: its default is the row that is active.
  const defaults = () => (status.hosts === undefined ? rows.filter((row) => row.active === true && (worker === null || row.ownerHost === worker))
    : Object.entries(status.hosts ?? {}).filter(([host]) => worker === null || host === worker).map(([, host]) => own(host?.bound, provider)).filter(Boolean).flatMap((at) => kept(at.id).filter((row) => row.ownerHost === at.ownerHost)));
  const mine = new Map(), lost = new Set(), refused = [];
  const add = (row, may) => { const key = `${row.ownerHost}:${row.id}`, had = mine.get(key); mine.set(key, { row, may: had === undefined ? may : had.may === null || may === null ? null : [...new Set([...had.may, ...may])] }); };
  // `bare` that some of its work chose no login where no machine has a default, and `free` that some of it chose none.
  let chosen = false, bare = false, free = false;
  // A project whose limits leave no login for another provider has no job that starts (`workRefused`), so nothing of it is paid here either. Where that is all of them, that is said elsewhere.
  // Which those are is not known while the groups were not read.
  const reached = projectsOfEntry({ on, run }, rowsOf(projects)), starts = groups === null ? reached : reached.filter((one) => { const got = choiceOf(run, one, groups); return got.refused === undefined || got.provider === provider; });
  const among = starts.length > 0 ? starts : reached;
  for (const one of among) {
    const got = chooseLogins({ automation: levelOf(run, provider), project: levelOf(one, provider), groups: groups ?? {} });
    if (got.refused !== undefined) { refused.push({ reason: got.refused, project: one?.id ?? null, group: got.group ?? null }); continue; }
    const id = own(got.logins, provider), may = own(got.allowed, provider) ?? null;
    if (id === undefined) { const at = defaults(); free = true; if (at.length === 0) bare = true; for (const row of at) add(row, null); continue; }
    if (got.by[provider] === "automation") chosen = true;
    if (kept(id).length === 0) lost.add(id);
    for (const row of kept(id)) add(row, may);
  }
  return { mine: [...mine.values()], lost: [...lost], refused, shut: refused.length === among.length, bare, free, projectsUnread: projects === null && !chosen };
}

/**
 * That a pickup refuses every job of `{ on, run }` for its logins, whichever model it would run: `{ provider, reason, group }`, or null. One provider whose limits leave no login is enough, also where the job never calls
 * it, since the worker chooses all of its logins at once (`chooseLogins`). Null too where the groups or the projects were not read: such a job waits.
 */
export function workRefused({ on, run, projects, groups }) {
  if (groups === null || projects === null) return null;
  const got = projectsOfEntry({ on, run }, rowsOf(projects)).map((one) => choiceOf(run, one, groups));
  return got.every((one) => one.refused !== undefined) ? { provider: got[0].provider, reason: got[0].refused, group: got[0].group ?? null } : null;
}

/**
 * Every login of `provider` the jobs of `{ on, run }` can run on, for a page that says which of its models can run now: `{ logins, unsure,
 * lost, refused, shut }`, or null where the logins were not read. `logins` is `{ id, host, next }`, its own first and then those its lists go on with; none
 * and nothing `lost` is work an API key pays for. `unsure` is that another one may be used that nothing here could read, and `refused` why
 * some of the work starts on none (`startsOn`), `shut` that none of it does: no key pays for that either. `bare` is that a key pays for some of it, and `free` that some of it takes its machine's default.
 */
export function loginsOfWork({ status, on, run, projects, deployment = null, groups = null }, provider) {
  if (!Array.isArray(status?.connections) || status.state === "unavailable") return null;
  const worker = typeof run?.worker === "string" ? run.worker : null, asked = { status, worker, moves: listMoves(on, run), held: modelsOf(run, deployment).held, cap: capOf(run, deployment) };
  const { mine, lost, refused, shut, bare, free, projectsUnread } = startsOn(provider, { status, on, run, projects, worker, groups });
  const out = new Map(mine.map(({ row }) => [`${row.ownerHost}:${row.id}`, { id: row.id, host: row.ownerHost, next: false }]));
  let unsure = projectsUnread || (status.partial === true && lost.length > 0);
  for (const { row, may } of mine) {
    const to = listFrom(row, asked, may);
    if (to === null) unsure = true;
    for (const at of to ?? []) if (!out.has(`${at.ownerHost}:${at.id}`)) out.set(`${at.ownerHost}:${at.id}`, { id: at.id, host: at.ownerHost, next: true });
  }
  return { logins: [...out.values()], unsure, lost, refused, shut, bare, free };
}

/** Whether a plan is all that can pay for a provider's models: pi has no key variable for it, as for Google AI Ultra. */
export const onlyPlanPays = (provider) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && subscriptionRoute(provider).keyEnv.length === 0;

/**
 * What pays for the calls of `{ on, run }` to `provider` (issue #1844): `["plan"]`, `["key"]`, or both, where one of its projects has a login and another has none, or where one machine that takes it has a default and
 * another signs in with its key. Null where that is not known. `hosts` are the machines that are there, as they say which keys they hold (`credProviders`).
 */
export function payersOfWork({ status, on, run, projects, deployment = null, groups = null, hosts = null }, provider) {
  if (onlyPlanPays(provider)) return ["plan"];
  const work = loginsOfWork({ status, on, run, projects, deployment, groups }, provider);
  if (work === null) return null;
  // With no login of it anywhere a key pays, whatever a file that was not read would say.
  if (work.unsure && work.logins.length === 0) return status.partial !== true && work.lost.length === 0 && !work.shut && !rowsOf(status.connections).some((row) => row?.provider === provider) ? ["key"] : null;
  // A machine nobody could read may have a default of its own, so that no other has one is no sign of a key.
  if (status.partial === true && work.bare) return null;
  const worker = typeof run?.worker === "string" ? run.worker : null;
  const keyed = work.free && status.hosts !== undefined && rowsOf(hosts).some((host) => (worker === null || host?.name === worker) && Array.isArray(host?.credProviders) && host.credProviders.includes(provider) && own(own(status.hosts, host.name)?.bound, provider) === undefined);
  return [...(work.logins.length > 0 || work.lost.length > 0 || work.shut ? ["plan"] : []), ...(work.bare || keyed ? ["key"] : [])];
}

/**
 * Whether a job of `run` that drew `ref` could start on the credit of the login `at` once its plan is full, by the engine's own rule over what
 * that login's machine published: `creditVerdict`'s answer, or one with `unsaid` (`creditOfRow`) where nobody can say. `capMicros` is the run's whole limit, and `priced`
 * whether the model has a price.
 */
export function creditOfDraw({ status, run, deployment = null, at, provider, ref, capMicros, priced }) {
  const { credit, unsaid } = creditOfRow(rowsOf(status?.connections).find((row) => row?.provider === provider && row.id === at.id && row.ownerHost === at.host), status?.hosts);
  if (unsaid !== null) return { ok: false, why: null, until: null, unsaid };
  if (credit !== null && !modelsOf(run, deployment).pays(provider)) return { ok: false, why: "other-provider", until: null };
  return saidVerdict(credit, { job: { maxCostUsd: run?.maxCostUsd, maxCostMicros: capMicros }, provider, routes: [{ provider, ref }], marked: typeof run?.planCredit === "boolean" ? run.planCredit : null, priced });
}

/**
 * `{ credits, extra, apart, uses, lists, listUnread, projectsUnread, modelsUnread, lost }` for the automation `{ on, run }`, or null where the logins were not read. `credits`
 * is each login of a plan that can bring one, its own first and then those of the lists in their order: `{ provider, id, host, next,
 * credit, unsaid, open }`, `open` where it is spent with no word of the automation. `extra` are the logins its jobs start on whose paid extra usage goes on past a full plan, each with `upTo`
 * a job: that is after every credit and every login of a list (`paysOf`). `apart` are those no job of it can spend, since what it may call is not
 * all of that provider, and `uses` names the providers it may call. `lists` is each list it can go on with, `{ provider, host, from, to }`.
 * `deployment` is `deploymentModelsOf`'s, null where it was not read. `projects` is null where that file could not be read; `lost` the chosen logins no machine has said it keeps while not every one was read.
 */
export function loginReach({ status, on, run, projects, deployment = null, groups = null }) {
  if (!Array.isArray(status?.connections) || status.state === "unavailable") return null;
  const { only, pays, held, names, unread } = modelsOf(run, deployment);
  const asked = { status, worker: typeof run?.worker === "string" ? run.worker : null, moves: listMoves(on, run), held, cap: capOf(run, deployment) };
  const reach = { credits: [], extra: [], apart: [], uses: names, lists: [], listUnread: false, projectsUnread: false, modelsUnread: unread, lost: [] };
  const seen = new Set();
  const add = (at, row, next) => {
    const key = `${at.ownerHost}:${at.id}`;
    const upTo = next ? null : pastPlan(row);
    if (seen.has(key)) return;
    seen.add(key);
    if (upTo !== null) reach.extra.push({ provider: at.provider, id: at.id, host: at.ownerHost, upTo });
    const { credit, unsaid } = row === undefined ? { credit: null, unsaid: "silent" } : creditOfRow(row, status.hosts);
    (pays(at.provider) ? reach.credits : reach.apart).push({ provider: at.provider, id: at.id, host: at.ownerHost, next, credit, unsaid, open: credit !== null && creditOpenTo(credit) });
  };
  for (const provider of CREDIT_PROVIDERS.filter((one) => only === null || only.includes(one))) {
    const { mine, lost, projectsUnread } = startsOn(provider, { status, on, run, projects, worker: asked.worker, groups });
    if (projectsUnread) reach.projectsUnread = true;
    if (status.partial === true) reach.lost.push(...lost.map((id) => ({ provider, id })));
    for (const { row } of mine) add(row, row, false);
    for (const { row, may } of mine) {
      const to = listFrom(row, asked, may);
      if (to === null) reach.listUnread = true;
      else if (to.length > 0) {
        reach.lists.push({ provider, host: row.ownerHost, from: row.id, to: to.map(({ id, ownerHost }) => ({ id, host: ownerHost })) });
        for (const at of to) add(at, at.row, true);
      }
    }
  }
  return reach;
}

/** The credits of `reach` that its jobs spend now, by what the automation says of them (`run.planCredit`): all it is marked for, those open to every automation, or none. */
export const creditsUsed = (reach, planCredit, { limited = true } = {}) => (!limited || planCredit === false ? [] : reach.credits.filter((one) => one.credit !== null && (planCredit === true || one.open)));

/** What the paid extra usage of a login does for a job on it, after its name: after every word of a credit, since it is the last that pays. */
export const pastPlanWords = ({ upTo }, { list = false } = {}) => `paid extra usage goes last, only for a job that ${list ? "neither its plan, nor a credit, nor a next login can carry" : "neither its plan nor a credit can carry"}. It is on your bill, up to $${formatMicros(upTo)} a job. A job that may spend more is refused`;

/** The name `takesItsPlaceLines` gives the logins it is told, as a group nobody can write: its colon is in no group's name. */
const HELD = "held:to";
const heldTo = (run, provider, login, may) => { const without = (map) => Object.fromEntries(Object.entries(map ?? {}).filter(([key]) => key !== provider)); return may === null ? { logins: { ...run?.logins, [provider]: login }, onlyLogins: without(run?.onlyLogins) } : { logins: without(run?.logins), onlyLogins: { ...without(run?.onlyLogins), [provider]: HELD } }; };

// ---- in words, by the logins' ids ----------------------------------------------------------------------------------------------

/** A login by its id, with its machine where two of `all` have that id. */
const nameIn = (all) => (at) => (all.some((one) => one.id === at.id && one.host !== at.host) ? `${at.id} on ${at.host}` : at.id);
const many = (items, one, more) => (items.length === 1 ? one : more);

/**
 * Why its jobs spend no credit of the logins in `apart`, or null where none of those has one: a credit pays for a whole job or not at all, and the
 * key of one provider pays for no other's models.
 */
export function apartWords({ credits, apart, uses, lists }) {
  if (!apart.some((one) => one.credit !== null || one.unsaid === "away")) return null;
  const room = lists.length > 0 ? "a plan in its list with room" : "the plan";
  return credits.length > 0
    ? `A job of it on ${listed([...new Set(apart.map((one) => nameOf(one.provider)))])} may call another provider's models too, and a credit pays for one provider alone. So that job spends none, and waits for ${room}`
    : `It uses models of ${listed(uses)}, and a credit pays for one provider alone. So its jobs spend none, and wait for ${room}`;
}

/** An automation that names no model runs on the deployment's, and that one was not read, so its logins above are all it may be. */
export const MODELS_UNREAD = "Which models it uses is not known: it takes this deployment's, and the .env or the settings they stand in could not be read";

const ORDER = "each login's credit goes before the plan of the next";
/** In which order the plans and the credits of `credits` go, or where that is not known, that a list may be on. */
function orderLines({ lists, listUnread, credits, projectsUnread, lost }, name, used) {
  const lines = lists.flatMap((list) => {
    const chain = [{ id: list.from, host: list.host }, ...list.to], paid = chain.filter((at) => used.some((one) => one.provider === list.provider && one.id === at.id && one.host === at.host));
    return paid.length === 0 ? [] : [`A list of next logins is on for ${subscriptionRoute(list.provider).name} on ${list.host}: ${listed(chain.map(name))}, in this order, and ${ORDER}`];
  });
  if (listUnread) return [...lines, `Where a list of next logins is on, ${ORDER}`];
  return lists.length === 0 && credits.length > 0 && used.length > 0 && !projectsUnread && lost.length === 0 ? ["It spends no other login's credit"] : lines;
}

/** The logins its jobs start on that go past a full plan on paid extra usage, a line each. */
const pastPlanLines = ({ credits, extra, lists }) => { const name = nameIn([...credits, ...extra]); return extra.map((one) => `On ${name(one)}, ${pastPlanWords(one, { list: lists.some((list) => list.provider === one.provider && list.from === one.id && list.host === one.host) })}`); };

/**
 * What the switch does to the credits of `reach`, in the previews' words: on is `run.planCredit: true`, `null` no word of its own, and off `false`, which keeps every credit
 * from its jobs, whoever that is for. `was` is what the automation says now, and `limited` whether a run has dollars of its own to set aside: without them
 * nothing is spent of any credit, whoever it is open to.
 */
export function creditMarkLines(reach, on, { limited = true, was = null } = {}) {
  if (reach === null) return [on ? "Which logins have an included credit could not be read just now" : "Which credits its jobs use now could not be read just now. They use none after this"];
  const extra = pastPlanLines(reach);
  if (!limited) return ["A run of it has no dollar limit of its own, so it spends no credit", ...extra];
  const name = nameIn([...reach.credits, ...reach.extra]), set = creditsUsed(reach, true), now = creditsUsed(reach, was), unsaid = reach.credits.filter((one) => one.unsaid !== null);
  const names = (items) => listed(items.map(name));
  const doubt = [
    ...unsaid.map((one) => `Whether ${name(one)} has a credit is not known: ${unsaidWords(one)}`),
    ...reach.lost.map(({ id }) => `No machine that could be read has ${id}, so whether it has a credit is not known`),
    ...(reach.projectsUnread ? ["Its project may have chosen another login: the projects file could not be read"] : []),
    ...(reach.modelsUnread ? [MODELS_UNREAD] : []),
  ];
  const apart = apartWords(reach), unsure = doubt.length > 0;
  if (apart !== null && set.length === 0) return [apart, ...doubt, ...extra];
  if (apart !== null) doubt.unshift(apart);
  if (on === null) { const then = creditsUsed(reach, null); return [then.length > 0 ? `It may go on with the ${many(then, "credit", "credits")} of ${names(then)}, for every automation` : "No credit that is known is for every automation, so its jobs use none", ...orderLines(reach, name, then), ...doubt, ...extra]; }
  if (on) {
    if (set.length === 0) return doubt.length > 0 ? [...doubt, ...extra] : ["No login it can run on has an included credit, so nothing changes until one is set up on Connections", ...extra];
    return [`It may then go on with the ${many(set, "credit", "credits")} of ${names(set)}`, ...orderLines(reach, name, set), ...doubt, ...extra];
  }
  const rest = extra.length > 0 ? [] : [reach.lists.length > 0 ? "When its login's plan is full, its jobs go on with the plan of the next login in its list that has room, or wait" : "When its login's plan is full, its jobs wait for the plan"];
  return [...(now.length > 0 ? [`Its jobs go on no more with the ${many(now, "credit", "credits")} of ${names(now)}`, "Off here keeps the credit for the others"] : unsure ? [] : ["Its jobs use no included credit now, and none after this"]), ...(unsure && now.length === 0 ? [] : rest), ...doubt, ...extra];
}

/**
 * What pays where nothing is chosen, for the preview that takes a choice or a hold away: on each machine its default login, and every one its list
 * of next logins goes on with, by the rules a chosen login has (`takesItsPlaceLines`). `on` and `run` the automation's as it becomes, absent for a project.
 */
export function noChoiceLines(status, { provider, on = null, run = null, deployment = null }) {
  const models = run === null ? null : modelsOf(run, deployment), worker = typeof run?.worker === "string" ? run.worker : null;
  if (models !== null && !models.calls(provider)) return [`It uses no model of ${nameOf(provider)} now, so no job of it changes`];
  const hosts = Object.entries(status?.hosts ?? {}).filter(([host, said]) => said !== null && typeof said === "object" && (worker === null || host === worker));
  if (hosts.length === 0) return [worker === null ? "Which login is each machine's default, and which come next, could not be read just now" : `Which login is the default on ${worker}, and which come next, could not be read just now`];
  const resumes = run !== null && !listMoves(on, run), moves = !resumes && (models === null || models.only === null || models.only.includes(provider));
  const lines = hosts.map(([host, said]) => {
    if (said.bound === null || typeof said.bound !== "object") return `Which login is the default on ${host} could not be read just now`;
    const first = own(said.bound, provider);
    if (typeof first?.id !== "string") return `On ${host} no login of ${nameOf(provider)} is the default, so an API key pays there`;
    if (resumes) return `On ${host} ${first.id} pays, and no other login takes its place: a job on a pull request goes on with its conversation`;
    const row = (Array.isArray(status.connections) ? status.connections : []).find((one) => one?.provider === provider && one.id === first.id && one.ownerHost === first.ownerHost);
    const next = row === undefined ? null : listFrom(row, { status, worker, moves, held: models?.held ?? false, cap: run === null ? null : capOf(run, deployment) });
    return next === null ? `On ${host} ${first.id} pays. Which login comes next there could not be read just now` : next.length === 0 ? `On ${host} ${first.id} pays, and no other login takes its place` : `On ${host} ${first.id} pays. When its plan is full, new jobs go on with ${next.map(({ id }) => id).join(", then ")}`;
  });
  return lines.length > 5 ? [...lines.slice(0, 4), `${lines.length - 4} more machines each use their own default, and their own list of next logins`] : lines;
}

/**
 * What may take the place of the login `id`, once work runs on it, for the preview that chooses it: `on` and `run` the automation's, or
 * absent for a project, whose automations are not known here. `may` is every login that work is held to then, in its order, or null for no such limit.
 */
export function takesItsPlaceLines(status, { provider, login, may = null, on = null, run = null, deployment = null, room = false }) {
  const models = run === null ? null : modelsOf(run, deployment), held = models?.held ?? false;
  if (models !== null && !models.calls(provider)) return [`It uses no model of ${nameOf(provider)} now, so its jobs use this login only once it does`];
  const resumes = run !== null && !listMoves(on, run), moves = !resumes && (models === null || models.only === null || models.only.includes(provider));
  const UNKNOWN = "No other login takes its place, unless a list of next logins is on for it. Then " + ORDER;
  const KEEPS = "No other login takes its place, and no list does: a job on a pull request goes on with its conversation, so it stays on its login";
  const STRICT = `Only ${login} pays for it. When its plan is full, or it can't be used, its jobs wait, and no other login takes its place`;
  if (may !== null && may.length === 1 && (!Array.isArray(status?.connections) || !status.hosts)) return [STRICT];
  if (!Array.isArray(status?.connections) || !status.hosts) return resumes ? [KEEPS] : moves ? [UNKNOWN] : ["No other login takes its place"];
  const worker = typeof run?.worker === "string" ? run.worker : null;
  const reach = loginReach({ status, on: on ?? { type: "cron" }, run: { ...run, ...heldTo(run, provider, login, may) }, projects: [], deployment, groups: may === null ? null : { [HELD]: { provider, logins: may } } });
  const rows = status.connections.filter((row) => row?.provider === provider && row.id === login && (worker === null || row.ownerHost === worker));
  const lists = rows.map((row) => ({ row, to: listFrom(row, { status, worker, moves, held, cap: capOf(run, deployment) }, may) }));
  if (moves && (rows.length === 0 || lists.some(({ to }) => to === null))) return may === null ? [UNKNOWN] : may.length === 1 ? [STRICT] : [`Of the others only ${listed(may.filter((id) => id !== login))} can take its place, and only where the list of next logins of its machine has both`];
  const every = lists.flatMap(({ row, to }) => [{ id: row.id, host: row.ownerHost }, ...to.map(({ id, ownerHost }) => ({ id, host: ownerHost }))]), name = nameIn(every);
  const ofRow = (at) => reach.credits.find((one) => one.provider === provider && one.id === at.id && one.host === at.host);
  const lines = lists.flatMap(({ row, to }) => {
    const chain = [{ id: row.id, host: row.ownerHost }, ...to.map(({ id, ownerHost }) => ({ id, host: ownerHost }))];
    const paid = chain.filter((at) => (ofRow(at)?.credit ?? null) !== null), unsaid = chain.map(ofRow).filter((one) => (one?.unsaid ?? null) !== null);
    const where = rows.length > 1 ? ` on ${row.ownerHost}` : "";
    // A list that is on and gives this automation less than its other logins says why, or it would read as if it were off.
    const some = moves ? listFrom(row, { status, worker, held }, may) : to, dear = to.length === 0 && refusedOn(status, { provider, ids: [row.id], run, deployment }).some(({ hosts }) => hosts === null || hosts.includes(row.ownerHost)) ? [] : some.filter((at) => !to.some((one) => one.id === at.id && one.ownerHost === at.ownerHost));
    const less = [
      moves && held && listFrom(row, { status, worker }, may).length > some.length ? ". Its jobs use models of more than one provider, so they go on with no login of another machine" : "",
      dear.length > 0 ? `. ${listed(dear.map(({ id }) => id))} ${dear.length === 1 ? "takes" : "take"} only a run whose dollar limit is within the paid extra usage allowed there` : "",
    ].join("");
    // A group's logins that the machine's own list has not: they are no way out, whatever the group says.
    const kept = may === null ? [] : may.filter((id) => id !== login && !to.some((at) => at.id === id)), list = own(own(status.hosts, row.ownerHost)?.next, provider);
    const shut = resumes || kept.length === 0 ? [] : kept.filter((id) => !Array.isArray(list) || !list.includes(id) || !list.includes(login));
    return [
      ...(shut.length === 0 ? [] : [`${listed(shut)} can't take its place on ${row.ownerHost}: ${Array.isArray(list) && list.length > 0 ? (list.includes(login) ? `the list of next logins there does not have ${many(shut, "it", "them")}` : `the list of next logins there does not have ${login}`) : "no list of next logins is on there"}. A group opens no login by itself`]),
      ...(resumes ? [] : may !== null && may.length === 1 ? (rows.length > 1 && row !== rows[0] ? [] : [STRICT]) : to.length === 0 ? [`No other login takes its place${where}${less}`] : [`A list of next logins is on for it on ${row.ownerHost}: when its plan is full, new jobs go on with ${room === true && to.length > 1 ? `the one with the most room: ${oneOf(to.map(({ id, ownerHost }) => name({ id, host: ownerHost })))}` : `${listed(to.map(({ id, ownerHost }) => name({ id, host: ownerHost })))}${to.length > 1 && room !== "hours" ? ", in this order" : ""}`}${less}`]),
      ...(paid.length === 0 ? [] : [`Work that may use an included credit goes on with ${to.length === 0 ? `${listed(paid.map(name))}'s once the plan is full` : `that of ${listed(paid.map(name))} too: ${ORDER}`}`]),
      ...unsaid.map((one) => `Whether ${name(one)} has an included credit is not known: ${unsaidWords(one)}`),
    ];
  });
  const extra = pastPlanLines({ ...reach, extra: reach.extra.filter((one) => one.provider === provider) });
  const apart = reach.apart.some((one) => one.provider === provider) ? apartWords(reach) : null;
  const some = run === null && lists.some(({ to }) => to.length > 0) ? ["A job that resumes a pull request's conversation stays on its login all the same, and one with models of more than one provider goes on with that machine's logins alone"] : [];
  return [...(resumes ? [KEEPS] : []), ...lines, ...some, ...(apart === null ? [] : [apart]), ...extra];
}
