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
import { allowedModelsFrom, modelFrom, providerFrom } from "@edgehero/pi-dispatch/config";
import { effectiveJobOf } from "@edgehero/pi-dispatch/effective-job";
import { creditCouldPay, heldToItsMachine, mayTakeNext, modelsAsked } from "@edgehero/pi-dispatch/login-next";
import { subscriptionRoutes } from "@edgehero/pi-dispatch/model-ref";
import { automationScope } from "@edgehero/pi-dispatch/never-takes-effect";
import { CREDIT_PROVIDERS, creditOpenTo, creditSaid, saidVerdict } from "@edgehero/pi-dispatch/plan-credit";
import { formatMicros, parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { projectOf } from "@edgehero/pi-dispatch/projects";
import { publishedAdmission } from "@edgehero/pi-dispatch/subscription-quota";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { quotaReserveBlock } from "@edgehero/pi-dispatch/subscription-runtime";
import { isNoLimit } from "./no-limit-words.mjs";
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
 * What a job on a login's plan meets now, over the login as `subscriptionAuthView` gives it: `{ stop, pays, upTo }`. `stop` is null where it
 * starts there, else `{ code, text, until? }`. `pays` is then "plan", "extra-usage" for a used-up plan whose owner lets a job go on past it on
 * the provider's bill, up to `upTo` a job, or "trial" for the one job that tries a plan whose reset nobody knows.
 *
 * THE ANSWER IS THE PICKUP'S OWN (`quotaAdmission`, then `quotaReserveBlock`), and no rule of a quota is written again here. `next` asks for a login that would
 * stand in for a job's own: it goes no further than its plan. `marked` is whether the automation may use the last percent, `modelRef` the model
 * where it is known. Only `plan-window-full` is a plan a credit takes the place of.
 */
export function planPaysOf(conn, { now, marked = false, next = false, modelRef = null }) {
  const stopped = (code, text, more = {}) => ({ stop: { code, text, ...more }, pays: null, upTo: null });
  if (!conn) return { stop: null, pays: "plan", upTo: null };
  if (conn.expired === true) return stopped(...STATE_STOPS["reauth-required"]);
  if (Object.hasOwn(STATE_STOPS, conn.state)) return stopped(...STATE_STOPS[conn.state]);
  if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(conn.provider)) return { stop: null, pays: "plan", upTo: null };
  const { quota } = subscriptionRoute(conn.provider), upTo = extraUsageOf(conn);
  const got = publishedAdmission(conn.quota, { provider: conn.provider, at: now, modelRef, allowExtraUsage: upTo !== null, extraUsagePastLimit: !next, maxCreditMicros: upTo, requireExtraUsageKnownDisabled: quota.extraUsage });
  const full = got.status.windows.some((row) => row.state === "exhausted"), on = got.status.extraUsage.enabled;
  // Refused, and neither its plan nor its credit pays. Where a job reads the plan before it starts, that answers it, so nothing is known to stop it.
  const refused = got.reason === "subscription-extra-usage";
  if (refused && (on === true || full || got.status.fresh === true)) return stopped("plan-extra-usage", on === true ? "Extra usage is on and not allowed here" : "Whether extra usage is on is not known");
  if (got.ok !== true && !refused) return stopped("plan-window-full", "Plan window full", { until: got.until ?? got.status.until ?? null });
  const held = quota.reserve && !marked ? quotaReserveBlock(got.status, conn.reservePercent, now) : null;
  if (held !== null) return { ...stopped("plan-reserve", "Plan quota reserve reached", { until: held.resetAt }), ...(full && upTo !== null ? { upTo } : {}) };
  if (got.reason === "subscription-trial") return { stop: null, pays: "trial", upTo: null };
  return full ? { stop: null, pays: "extra-usage", upTo } : { stop: null, pays: "plan", upTo: null };
}
/** Up to what a job of this published login goes on past its full plan on paid extra usage, micro-dollars, or null where it does not. */
export const pastPlan = (row) => (row?.quota?.extraUsage?.enabled === true ? extraUsageOf(row) : null);
/** What stops a job there, or null (`planPaysOf`). */
export const planStopOf = (conn, options) => planPaysOf(conn, options).stop;

/** An automation as a page's row holds it, in the file's own shape, as far as this asks. */
export const automationOfRow = (t) => ({ on: { type: t.type }, run: { ...t, kind: t.runKind ?? t.forge ?? (t.type === "cron" ? "local" : undefined) } });

/**
 * What a job runs on where its automation names no model or no list of allowed ones, as a pickup takes them: `{ provider, model, allowedModels }`
 * from the deployment's `.env` and its settings, or null where that does not load, which is no answer about any job.
 */
export function deploymentModelsOf(env, overlay = {}) {
  try { return { provider: overlay?.provider ?? providerFrom(env ?? {}), model: overlay?.model ?? modelFrom(env ?? {}), allowedModels: allowedModelsFrom(env ?? {}) }; } catch { return null; }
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

/** What one run may cost by its automation's own limit, micro-dollars, `Infinity` for none at all, or null where the deployment's counts. */
function capOf(run) {
  if (run?.maxCostUsd === undefined || run.maxCostUsd === null) return null;
  if (isNoLimit(run.maxCostUsd)) return Infinity;
  try { return parseUsdMicros(run.maxCostUsd, "maxCostUsd"); } catch { return null; }
}
/** Whether a list moves any job of this automation. A comment may be on an issue or on a pull request, so it counts as an issue's, which one moves. */
const listMoves = (on, run) => mayTakeNext({ data: { ...(run?.resume === true ? { resume: true } : {}), target: { type: on?.type === "pull_request" ? "pull_request" : "issue" } } }, {});

/**
 * The next logins that jobs on `row` go on with, as the machine that keeps it lists them: `null` where that machine says nothing. `moves` and
 * `held` are the automation's (`listMoves`, `modelsOf`), and `cap` what a run of it may cost (`capOf`): a login with paid extra usage takes only a job that
 * may spend no more than that allows, also where the job would stay in its plan.
 */
function listFrom(row, { status, worker = null, moves = true, held = false, cap = null }) {
  // Past its plan on paid extra usage a job is on its own login, which is then never full to it, so no list moves it.
  if (!moves || pastPlan(row) !== null) return [];
  const keeper = own(status.hosts, row.ownerHost);
  if (row.state === "other-host" || keeper === undefined || keeper === null) return null;
  const ids = own(keeper.next, row.provider);
  if (!Array.isArray(ids) || !ids.includes(row.id)) return [];
  return ids.filter((id) => id !== row.id).flatMap((id) => {
    const ownerHost = own(keeper.logins, id)?.ownerHost;
    // A job on one machine's own queue is met by no other, so it goes on with that machine's logins alone.
    if (ownerHost === undefined || (worker !== null && ownerHost !== worker) || (held && ownerHost !== row.ownerHost)) return [];
    const next = status.connections.find((one) => one?.provider === row.provider && one.id === id && one.ownerHost === ownerHost);
    return cap !== null && cap > (extraUsageOf(next) ?? Infinity) ? [] : [{ id, provider: row.provider, ownerHost, row: next }];
  });
}

/**
 * The logins of `provider` that new work of `run` starts on: `{ mine, lost, projectsUnread }`, `mine` the published rows and `lost` the ids a
 * person chose that no machine says it keeps. The automation's own choice, else its project's, else each machine's default.
 */
function startsOn(provider, { status, run, projects, scope, worker }) {
  const rows = status.connections.filter((row) => row?.provider === provider);
  // Only its own machine takes a job of that machine's queue, so a login another one keeps never pays for it.
  const kept = (id) => rows.filter((row) => row.id === id && (worker === null || row.ownerHost === worker));
  // A status from before the reader said what each machine has: its default is the row that is active.
  const defaults = () => (status.hosts === undefined ? rows.filter((row) => row.active === true && (worker === null || row.ownerHost === worker))
    : Object.entries(status.hosts ?? {}).filter(([host]) => worker === null || host === worker).map(([, host]) => own(host?.bound, provider)).filter(Boolean).flatMap((at) => kept(at.id).filter((row) => row.ownerHost === at.ownerHost)));
  const chosen = own(run?.logins, provider);
  if (chosen !== undefined) { const mine = kept(chosen); return { mine, lost: mine.length === 0 ? [chosen] : [], projectsUnread: false }; }
  const project = scope === null || projects === null ? null : projectOf(scope, projects);
  const said = rowsOf(projects).filter((one) => (scope === null || one.id === project) && own(one.logins, provider) !== undefined).map((one) => one.logins[provider]);
  return { mine: [...(scope !== null && said.length > 0 ? [] : defaults()), ...said.flatMap(kept)], lost: said.filter((id) => kept(id).length === 0), projectsUnread: projects === null };
}

/**
 * Every login of `provider` the jobs of `{ on, run }` can run on, for a page that says which of its models can run now: `{ logins, unsure,
 * lost }`, or null where the logins were not read. `logins` is `{ id, host, next }`, its own first and then those its lists go on with; none
 * and nothing `lost` is work an API key pays for. `unsure` is that another one may be used that nothing here could read.
 */
export function loginsOfWork({ status, on, run, projects, deployment = null }, provider) {
  if (!Array.isArray(status?.connections) || status.state === "unavailable") return null;
  const worker = typeof run?.worker === "string" ? run.worker : null, asked = { status, worker, moves: listMoves(on, run), held: modelsOf(run, deployment).held, cap: capOf(run) };
  const { mine, lost, projectsUnread } = startsOn(provider, { status, run, projects, scope: automationScope({ on, run }), worker });
  const out = new Map(mine.map((row) => [`${row.ownerHost}:${row.id}`, { id: row.id, host: row.ownerHost, next: false }]));
  let unsure = projectsUnread || (status.partial === true && lost.length > 0);
  for (const row of mine) {
    const to = listFrom(row, asked);
    if (to === null) unsure = true;
    for (const at of to ?? []) if (!out.has(`${at.ownerHost}:${at.id}`)) out.set(`${at.ownerHost}:${at.id}`, { id: at.id, host: at.ownerHost, next: true });
  }
  return { logins: [...out.values()], unsure, lost };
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
  return saidVerdict(credit, { job: { maxCostUsd: run?.maxCostUsd, maxCostMicros: capMicros }, provider, routes: [{ provider, ref }], marked: run?.planCredit === true, priced });
}

/**
 * `{ credits, extra, apart, uses, lists, listUnread, projectsUnread, modelsUnread, lost }` for the automation `{ on, run }`, or null where the logins were not read. `credits`
 * is each login of a plan that can bring one, its own first and then those of the lists in their order: `{ provider, id, host, next,
 * credit, unsaid, open }`, `open` where it is spent with no mark. `extra` are the logins its jobs start on whose paid extra usage goes on past a full plan, each with `credit` and `upTo`
 * a job: while that is on, no credit of theirs is spent, but where a list goes on with one, that is of its plan and its credit alone. `apart` are those no job of it can spend, since what it may call is not
 * all of that provider, and `uses` names the providers it may call. `lists` is each list it can go on with, `{ provider, host, from, to }`.
 * `deployment` is `deploymentModelsOf`'s, null where it was not read. `projects` is null where that file could not be read; `lost` the chosen logins no machine has said it keeps while not every one was read.
 */
export function loginReach({ status, on, run, projects, deployment = null }) {
  if (!Array.isArray(status?.connections) || status.state === "unavailable") return null;
  const { only, pays, held, names, unread } = modelsOf(run, deployment);
  const asked = { status, worker: typeof run?.worker === "string" ? run.worker : null, moves: listMoves(on, run), held, cap: capOf(run) };
  const scope = automationScope({ on, run });
  const reach = { credits: [], extra: [], apart: [], uses: names, lists: [], listUnread: false, projectsUnread: false, modelsUnread: unread, lost: [] };
  const seen = new Set();
  const add = (at, row, next) => {
    const key = `${at.ownerHost}:${at.id}`;
    const upTo = next ? null : pastPlan(row);
    if (upTo !== null) { reach.extra.push({ provider: at.provider, id: at.id, host: at.ownerHost, upTo, credit: creditOfRow(row, status.hosts).credit }); return; }
    if (seen.has(key)) return;
    seen.add(key);
    const { credit, unsaid } = row === undefined ? { credit: null, unsaid: "silent" } : creditOfRow(row, status.hosts);
    (pays(at.provider) ? reach.credits : reach.apart).push({ provider: at.provider, id: at.id, host: at.ownerHost, next, credit, unsaid, open: credit !== null && creditOpenTo(credit) });
  };
  for (const provider of CREDIT_PROVIDERS.filter((one) => only === null || only.includes(one))) {
    const { mine, lost, projectsUnread } = startsOn(provider, { status, run, projects, scope, worker: asked.worker });
    if (projectsUnread) reach.projectsUnread = true;
    if (status.partial === true) reach.lost.push(...lost.map((id) => ({ provider, id })));
    for (const row of mine) add(row, row, false);
    for (const row of mine) {
      const to = listFrom(row, asked);
      if (to === null) reach.listUnread = true;
      else if (to.length > 0) {
        reach.lists.push({ provider, host: row.ownerHost, from: row.id, to: to.map(({ id, ownerHost }) => ({ id, host: ownerHost })) });
        for (const at of to) add(at, at.row, true);
      }
    }
  }
  return reach;
}

/** What the paid extra usage of a login does for a job on it, after its name: before every word of a credit, which is not used while that is on. */
export const pastPlanWords = ({ upTo }) => `paid extra usage pays when the plan is full, on your bill, up to $${formatMicros(upTo)} a job. A job that may spend more is refused, and its included credit is not used while extra usage is on`;

// ---- in words, by the logins' ids ----------------------------------------------------------------------------------------------

/** A login by its id, with its machine where two of `all` have that id. */
const nameIn = (all) => (at) => (all.some((one) => one.id === at.id && one.host !== at.host) ? `${at.id} on ${at.host}` : at.id);
const many = (items, one, more) => (items.length === 1 ? one : more);
const CHANGE = "Who may use a credit is changed on Connections";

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

/** In which order the plans and the credits of `credits` go, or where that is not known, that a list may be on. */
function orderLines({ lists, listUnread, credits, projectsUnread, lost }, name, used) {
  const lines = lists.flatMap((list) => {
    const paid = [{ id: list.from, host: list.host }, ...list.to].filter((at) => used.some((one) => one.provider === list.provider && one.id === at.id && one.host === at.host));
    return paid.length === 0 ? [] : [`A list of next logins is on for ${subscriptionRoute(list.provider).name} on ${list.host}: every plan in it goes first, then the ${many(paid, "credit", "credits")} of ${listed(paid.map(name))}${paid.length > 1 ? ", in this order" : ""}`];
  });
  if (listUnread) return [...lines, "Where a list of next logins is on, every plan in it goes first, then their included credits"];
  return lists.length === 0 && credits.length > 0 && used.length > 0 && !projectsUnread && lost.length === 0 ? ["It spends no other login's credit"] : lines;
}

/** The logins its jobs start on that go past a full plan on paid extra usage, a line each. */
const pastPlanLines = ({ credits, extra }) => { const name = nameIn([...credits, ...extra]); return extra.map((one) => `On ${name(one)}, ${pastPlanWords(one)}`); };

/**
 * What a switch of the mark does to the credits of `reach`, in the previews' words. `limited` is whether a run has dollars of its own to
 * set aside: without them nothing is spent of any credit, whoever it is open to.
 */
export function creditMarkLines(reach, on, { limited = true } = {}) {
  if (reach === null) return [on ? "Which logins have an included credit could not be read just now" : "Which credits are open to every automation could not be read just now. Its jobs still go on with those"];
  const extra = pastPlanLines(reach);
  if (!limited) return [...extra, ...(extra.length > 0 ? ["A run of it has no dollar limit of its own, so it spends no credit"] : ["When its login's plan is full, its jobs wait. A run of it has no dollar limit, so it spends no credit"])];
  const name = nameIn([...reach.credits, ...reach.extra]), set = reach.credits.filter((one) => one.credit !== null), open = set.filter((one) => one.open), marked = set.filter((one) => !one.open), unsaid = reach.credits.filter((one) => one.unsaid !== null);
  const names = (items) => listed(items.map(name));
  const doubt = [
    ...unsaid.map((one) => `Whether ${name(one)} has a credit${on ? "" : " that is open to every automation"} is not known: ${unsaidWords(one)}`),
    ...reach.lost.map(({ id }) => `No machine that could be read has ${id}, so whether it has a credit is not known`),
    ...(reach.projectsUnread ? ["Its project may have chosen another login: the projects file could not be read"] : []),
    ...(reach.modelsUnread ? [MODELS_UNREAD] : []),
  ];
  const apart = apartWords(reach), unsure = doubt.length > 0;
  if (apart !== null && set.length === 0) return [...extra, apart, ...doubt];
  if (apart !== null) doubt.unshift(apart);
  if (on) {
    if (set.length === 0) return extra.length + doubt.length > 0 ? [...extra, ...doubt] : ["No login it can run on has an included credit, so nothing changes until one is set up on Connections"];
    return [
      ...extra,
      ...(marked.length > 0 ? [`It may then go on with the ${many(marked, "credit", "credits")} of ${names(marked)}`] : []),
      ...(open.length > 0 ? [`The ${many(open, "credit", "credits")} of ${names(open)} ${many(open, "is", "are")} open to every automation, so its jobs use ${many(open, "it", "them")} already${marked.length === 0 && !unsure ? ", and nothing changes now" : ""}. ${CHANGE}`] : []),
      ...orderLines(reach, name, set), ...doubt,
    ];
  }
  return [
    ...extra,
    ...(marked.length > 0 ? [`Its jobs go on no more with the ${many(marked, "credit", "credits")} of ${names(marked)}`] : []),
    ...(open.length > 0 ? [`Its jobs still go on with the ${many(open, "credit", "credits")} of ${names(open)} when the plan is full: ${many(open, "it is", "they are")} open to every automation, whatever this says. ${CHANGE}`, ...orderLines(reach, name, open)]
      : !unsure && !(extra.length > 0 && reach.credits.length === 0) ? [reach.lists.length > 0 ? "When no login in its list has room in its plan, its jobs wait for one that has" : "When its login's plan is full, its jobs wait for the plan"] : []),
    ...doubt,
  ];
}

/**
 * What may take the place of the login `id`, once work runs on it, for the preview that chooses it: `on` and `run` the automation's, or
 * absent for a project, whose automations are not known here.
 */
export function takesItsPlaceLines(status, { provider, login, on = null, run = null, deployment = null }) {
  const models = run === null ? null : modelsOf(run, deployment), held = models?.held ?? false;
  if (models !== null && !models.calls(provider)) return [`It uses no model of ${nameOf(provider)} now, so its jobs use this login only once it does`];
  const resumes = run !== null && !listMoves(on, run), moves = !resumes && (models === null || models.only === null || models.only.includes(provider));
  const UNKNOWN = "No other login takes its place, unless a list of next logins is on for it. Then every plan in the list goes first, then their included credits";
  const KEEPS = "No other login takes its place, and no list does: a job on a pull request goes on with its conversation, so it stays on its login";
  if (!Array.isArray(status?.connections) || !status.hosts) return resumes ? [KEEPS] : moves ? [UNKNOWN] : ["No other login takes its place"];
  const worker = typeof run?.worker === "string" ? run.worker : null;
  const reach = loginReach({ status, on: on ?? { type: "cron" }, run: { ...run, logins: { ...run?.logins, [provider]: login } }, projects: [], deployment });
  const rows = status.connections.filter((row) => row?.provider === provider && row.id === login && (worker === null || row.ownerHost === worker));
  const lists = rows.map((row) => ({ row, to: listFrom(row, { status, worker, moves, held, cap: capOf(run) }) }));
  if (moves && (rows.length === 0 || lists.some(({ to }) => to === null))) return [UNKNOWN];
  const every = lists.flatMap(({ row, to }) => [{ id: row.id, host: row.ownerHost }, ...to.map(({ id, ownerHost }) => ({ id, host: ownerHost }))]), name = nameIn(every);
  const ofRow = (at) => reach.credits.find((one) => one.provider === provider && one.id === at.id && one.host === at.host);
  const lines = lists.flatMap(({ row, to }) => {
    const chain = [{ id: row.id, host: row.ownerHost }, ...to.map(({ id, ownerHost }) => ({ id, host: ownerHost }))];
    const paid = chain.filter((at) => (ofRow(at)?.credit ?? null) !== null), unsaid = chain.map(ofRow).filter((one) => (one?.unsaid ?? null) !== null);
    const where = rows.length > 1 ? ` on ${row.ownerHost}` : "";
    // A list that is on and gives this automation less than its other logins says why, or it would read as if it were off.
    const some = moves ? listFrom(row, { status, worker, held }) : to, dear = some.filter((at) => !to.some((one) => one.id === at.id && one.ownerHost === at.ownerHost));
    const less = [
      moves && held && listFrom(row, { status, worker }).length > some.length ? ". Its jobs use models of more than one provider, so they go on with no login of another machine" : "",
      dear.length > 0 ? `. ${listed(dear.map(({ id }) => id))} ${dear.length === 1 ? "takes" : "take"} only a run whose dollar limit is within the paid extra usage allowed there` : "",
    ].join("");
    return [
      ...(resumes ? [] : to.length === 0 ? [`No other login takes its place${where}${less}`] : [`A list of next logins is on for it on ${row.ownerHost}: when its plan is full, new jobs go on with ${listed(to.map(({ id, ownerHost }) => name({ id, host: ownerHost })))}${to.length > 1 ? ", in this order" : ""}${less}`]),
      ...(paid.length === 0 ? [] : [`Work that may use an included credit goes on with ${listed(paid.map(name))}'s once ${to.length === 0 ? "the plan is" : "every plan in the list is"} full${paid.length > 1 ? ", in this order" : ""}`]),
      ...unsaid.map((one) => `Whether ${name(one)} has an included credit is not known: ${unsaidWords(one)}`),
    ];
  });
  const extra = pastPlanLines({ ...reach, extra: reach.extra.filter((one) => one.provider === provider) });
  const apart = reach.apart.some((one) => one.provider === provider) ? apartWords(reach) : null;
  const some = run === null && lists.some(({ to }) => to.length > 0) ? ["A job that resumes a pull request's conversation stays on its login all the same, and one with models of more than one provider goes on with that machine's logins alone"] : [];
  return [...(resumes ? [KEEPS] : []), ...extra, ...lines, ...some, ...(apart === null ? [] : [apart])];
}
