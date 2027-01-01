/**
 * What a job will hold when the worker reserves for it (issue #642): the figure the operator console shows before a
 * paid action (a re-run, an answer to a parked run) is confirmed. CONST-BUDGET-BEFORE-TOKENS is unchanged: the worker
 * still reserves at pickup, and this only SAYS beforehand what that reserve will be.
 *
 * The rule is the worker's, imported rather than restated, which is the whole point of this module:
 *   - the per-job dollar cap is `effectiveCostCapMicros(trigger's maxCostUsd, deployment's maxCostUsd)` (money.mjs),
 *     the smaller of the two, each counted only when set: exactly what `effectiveJobOf` (index.mjs) gives `runJob`;
 *   - a job that cannot spend reserves nothing: `zeroRatedFor` below is the processor's own test (its reserve step
 *     calls it), a cap of 0 or every callable model served by a declared endpoint and zero-rated (model-endpoints.mjs);
 *   - every job takes one job-count slot in each window that applies.
 * The processor's own reserve step goes one rule further (issue #1008, `reserveVerdict`): a job whose every route is
 * on a subscription with no paid extra usage reserves nothing and keeps its cap. The estimate follows it only when the
 * caller names those providers (`notional`, from the hosts' published status); without them it names the cap, the larger
 * figure, never a smaller one than the worker holds.
 *
 * The deployment's settings resolve as the worker's do, `overlay > env > default` per key (runtime-settings.mjs over
 * config.mjs), with an empty env value unset (`usdSetting`).
 */

import { effectiveCostCapMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { modelSelectionProblem, namedPoolOf, splitModelEntry, subscriptionRoutes } from "./model-ref.mjs";
import { resolveModelPool } from "./model-pools.mjs";
import { resolveModelRoles, roleEntriesFor, roleModelsJoin, roleRefsOf } from "./model-roles.mjs";
import { memberScopeOf, projectOf } from "./projects.mjs";
import { zeroRatedVerdict } from "./model-endpoints.mjs";
import { DEFAULT_MODEL, DEFAULT_PROVIDER, allowedModelsFrom } from "./config.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";

/**
 * The models a job may call (issue #501, #503 part 7), as `{ provider, id }` refs: its main model, and every entry of
 * its effective allowed-model list when it has one. A list entry that does not split is kept as `null`, which the
 * zero-rated check reads as "not zero-rated" (fail closed). Moved here from processor.mjs (issue #642), which imports
 * it, so the estimate and the reserve judge the same refs.
 */
export function callableModelRefs(job) {
	const refs = [{ provider: job.provider, id: job.model }];
	for (const entry of Array.isArray(job.models) ? job.models : []) {
		const ref = splitModelEntry(entry);
		refs.push(ref === null ? null : { provider: ref.provider, id: ref.model });
	}
	return refs;
}

/**
 * Can this EFFECTIVE job (provider, model, models and `maxCostMicros` resolved) spend nothing? `{ zeroRated: true }`
 * for a cap that is already 0 (nothing to reserve), else `zeroRatedVerdict` over its callable models and the pickup's
 * endpoint snapshot `{ models, endpoints }` (null: none, so never zero-rated). The processor's reserve step and the
 * console's estimate both call this, so the two cannot disagree on the rule.
 */
export function zeroRatedFor(job, { modelEndpoints = null, builtinModel = () => null } = {}) {
	if (job.maxCostMicros === 0) return { zeroRated: true };
	return zeroRatedVerdict({ models: modelEndpoints?.models ?? null, endpoints: modelEndpoints?.endpoints ?? [], refs: callableModelRefs(job), builtinModel });
}

/**
 * Issue #1008: whether a subscription connection's calls are NOTIONAL. One with no paid extra usage
 * (`extraUsageCreditMicros` unset: the provider bills no call on it, and for Claude the quota gate admits it only while
 * extra usage is known to be off) spends nothing per call, so its list price is not money. One WITH paid extra usage
 * may bill any call and nothing says which, so its calls are money: they stay under the cost cap and in the dollar
 * windows (`auth-credit-cap-required` still holds its cap to the credit). Anything but a positive safe integer of
 * micro-dollars reads as "none", the auth policy's own rule. The field reads the same on every adapter: Claude paid
 * extra usage, or ChatGPT purchased credits (issue #1057), so a ChatGPT connection without it is notional and one with
 * it counts every call (its admission still waits on an exhausted window: ChatGPT publishes no extra-usage state).
 * The one residual: Claude extra usage turned on at the provider during a running job, with no credit edit, is billed
 * past the quota with no dollar bound. The one rule behind the worker's `notional: true` marker on a job's snapshot
 * (subscription-runtime.mjs `prepare`) and the pickup's skip of a notional candidate's model window
 * (`notionalProvidersOf`).
 */
export function notionalConnection(row) {
	return row !== null && typeof row === "object" && !(Number.isSafeInteger(row.extraUsageCreditMicros) && row.extraUsageCreditMicros > 0);
}

/**
 * The providers whose connections a subscription check admitted (`check`'s `managed` rows) and that are notional, as a
 * Set. Empty for anything else: a refusal, a wait, an API-key route, or no check at all, so a doubt keeps the window.
 */
export function notionalProvidersOf(checked) {
	if (checked?.ok !== true || !Array.isArray(checked.managed)) return new Set();
	return new Set(checked.managed.filter((row) => notionalConnection(row) && typeof row.provider === "string").map((row) => row.provider));
}

/** Whether a subscription check let its job start on the credit that comes with its login's plan (issue #1606): the whole job then, and no window is its. */
export const paidByCredit = (checked) => checked?.ok === true && Array.isArray(checked.managed) && checked.managed.some((row) => row?.onCredit === true);

/**
 * What a pickup candidate's model windows are judged against (index.mjs's `reservationFor`, model-selection.mjs and
 * model-failover.mjs `modelWindowHasRoom`): 0, so no window is checked, for a zero-rated candidate and (issue #1008)
 * for one whose own provider its subscription check admitted on a notional connection, since the reserve step drops
 * that provider's model rows (`billedModelRows`), and (issue #1606) for one the credit that comes with its plan pays for, which has a
 * count of its own (`paidByCredit`); its cap otherwise. `checked` is the candidate's `check` result, or
 * null when no subscription check ran, which keeps the window.
 */
export function candidateWindowReservation(candidate, checked = null, { modelEndpoints = null, builtinModel = () => null } = {}) {
	if (paidByCredit(checked) || notionalProvidersOf(checked).has(candidate?.provider)) return 0;
	return zeroRatedFor(candidate, { modelEndpoints, builtinModel }).zeroRated ? 0 : candidate.maxCostMicros;
}

/** The providers a job's prepared subscription snapshots mark notional (subscription-runtime.mjs `prepare`), as a Set. */
export function notionalSnapshotProviders(snapshots) {
	return new Set((Array.isArray(snapshots) ? snapshots : []).filter((row) => row?.notional === true && typeof row.provider === "string").map((row) => row.provider));
}

/**
 * The model dollar rows (`modelDollarRows`, `{ ref, keyPrefix, caps }`, `ref` lowercased `provider/model`) a job reserves
 * and settles in (issue #1008): every row but those of a notional provider. A subscription call with no paid extra usage
 * bills nothing, so it leaves every dollar window, a model's included.
 */
export function billedModelRows(rows, notional) {
	const list = Array.isArray(rows) ? rows : [];
	if (!(notional instanceof Set) || notional.size === 0) return list;
	return list.filter((row) => !notional.has(String(row?.ref ?? "").split("/")[0]));
}

/**
 * How the worker reserves for an EFFECTIVE job at pickup (issue #1008), the processor's reserve step and the fork check:
 *   - `{ reserve: "none", zeroRated: true }`: the job cannot spend (`zeroRatedFor`). It runs under a per-job cap of 0
 *     and reserves nothing (issue #503 part 7);
 *   - `{ reserve: "none", zeroRated: false }`: the job reaches no BILLED route. Every route it may call (its callable
 *     models, its auxiliary models and its decision roles, `subscriptionRoutes`) is on a provider in `notional` (the
 *     providers its prepared snapshots mark notional, `notionalSnapshotProviders`) or is zero-rated. It reserves
 *     nothing, but KEEPS its real cap: an image from before issue #1008 still counts subscription calls at list price
 *     under it, and a cap of 0 would make such an image refuse every call;
 *   - `{ reserve: "cap", zeroRated: false }`: it reserves its cap, as every job did before.
 * A route whose entry does not split is billed (fail closed), and so is a job with no finite allowed-model list: it may
 * switch to any model mid-run, so its routes are not the ones it names (a subscription job always has one, the
 * subscription check refuses it otherwise). With no notional provider the answer is exactly the zero-rated rule's, so a
 * job without a subscription reserves as it always did.
 */
export function reserveVerdict(job, { notional = null, modelEndpoints = null, builtinModel = () => null } = {}) {
	if (zeroRatedFor(job, { modelEndpoints, builtinModel }).zeroRated) return { reserve: "none", zeroRated: true };
	if (!(notional instanceof Set) || notional.size === 0 || !Array.isArray(job.models) || job.models.length === 0) return { reserve: "cap", zeroRated: false };
	const zeroRated = (ref) => zeroRatedVerdict({ models: modelEndpoints?.models ?? null, endpoints: modelEndpoints?.endpoints ?? [], refs: [ref], builtinModel }).zeroRated;
	const billed = [...callableModelRefs(job), ...subscriptionRoutes(job)].some((ref) => ref === null || (!notional.has(ref.provider) && !zeroRated(ref)));
	return { reserve: billed ? "cap" : "none", zeroRated: false };
}

/** An env dollar value as config.mjs's `usdSetting` reads it: unset or empty is null. Validated by the cap below. */
function envUsd(raw) {
	return raw === undefined || raw === "" ? null : raw;
}

/**
 * The reserve for `jobData` (the job's data as it will be queued), against the deployment's settings overlay and env:
 * `{ slots: 1, dollarsMicros, capMicros, zeroRated }`, or `{ invalid }` when the deployment's own dollar setting does
 * not parse (the worker refuses every job then, `settings-overlay-invalid`).
 *
 *   - `capMicros`: the per-job cap the runner enforces before every priced call, or null for none.
 *   - `dollarsMicros`: what the worker holds in each dollar window that applies (the deployment's, a scoped or model
 *     row's): 0 for a zero-rated job, else the cap; null when there is no cap (then no window can be set either, the
 *     dollar invariant). With no dollar window set the worker holds nothing in dollars, and the runner still stops
 *     the job at `capMicros`.
 *   - `zeroRated`: whether the job can spend nothing at all.
 *   - `onCredit` (issue #1606, only where the caller says it): the id of the login whose included credit the job goes on with. It holds
 *     up to `capMicros` of that and nothing in any dollar window.
 *   - `unreserved` (issue #1008, only when true): the job reaches no billed route, so it holds nothing in any dollar
 *     window (`dollarsMicros` 0) and still runs under `capMicros`, `reserveVerdict`'s "none" for a job that can spend.
 *
 * `modelEndpoints` (`{ models, endpoints }`, the worker's pickup snapshot) and `builtinModel` are the zero-rated
 * check's inputs; without them a job is judged not zero-rated, the fail-closed direction (the estimate then names the
 * larger figure, never a smaller one than the worker holds). `notional` (issue #1008) is the Set of providers the
 * caller knows a subscription with no paid extra usage carries (the console reads them from the hosts' published
 * status); null or empty keeps the cap's figure. The worker decides at pickup from the snapshots it prepared, so a binding
 * that changes in between can move the figure either way; the estimate says what the published status said. `modelPools` and `project`
 * (issue #1683) say which models a shared pool the job names holds; one the caller does not know is `{ unknown: true }`. `pools` is a
 * function that answers `{ modelPools, projects }` in their place, asked only of a job that names a pool, and its project is the job's own.
 */
/** Whether a candidate provider is a plan with no API key (e.g. Google AI Ultra) or bound notional by the caller. */
function isPlanProvider(provider, notional) {
	if (notional instanceof Set && notional.has(provider)) return true;
	return SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && subscriptionRoute(provider).keyEnv.length === 0;
}

/**
 * Classify a random pool's candidates into billed providers, plan providers and zero-rated models (issue #1457).
 * Returns null when `data.modelSelection` is absent or not a valid random pool.
 */
function poolReserveOf(data, job, { notional, modelEndpoints, builtinModel }) {
	const sel = data?.modelSelection;
	if (!sel || sel.strategy !== "random" || modelSelectionProblem(sel) !== null) return null;
	const billedProviders = [];
	const planProviders = [];
	let zeroRatedCount = 0;
	const zeroCheck = (ref) => zeroRatedVerdict({ models: modelEndpoints?.models ?? null, endpoints: modelEndpoints?.endpoints ?? [], refs: [ref], builtinModel }).zeroRated;
	for (const entry of sel.candidates) {
		const parsed = splitModelEntry(entry);
		if (!parsed) continue;
		const ref = { provider: parsed.provider, id: parsed.model };
		if (job.maxCostMicros === 0 || zeroCheck(ref)) {
			zeroRatedCount += 1;
		} else if (isPlanProvider(parsed.provider, notional)) {
			if (!planProviders.includes(parsed.provider)) planProviders.push(parsed.provider);
		} else {
			if (!billedProviders.includes(parsed.provider)) billedProviders.push(parsed.provider);
		}
	}
	const name = typeof data.modelPool?.name === "string" ? data.modelPool.name : typeof data.poolName === "string" && data.poolName !== "" ? data.poolName : typeof data.flow === "string" && data.flow !== "" ? data.flow : null;
	return {
		mixed: billedProviders.length > 0 && planProviders.length > 0,
		billedProviders,
		planProviders,
		zeroRatedCount,
		candidates: sel.candidates.length,
		...(name !== null ? { name } : {}),
	};
}

/**
 * Whether a run of `jobData` can bill nothing, whatever it calls (issue #1736): every model it may reach is on a subscription with no paid
 * extra usage or is free, or its cap is 0. Stricter than the estimate, which says what a window holds: here count its model or the pool it draws
 * from, its list, its fallbacks, its helpers and decision roles, and EVERY model of the deployment's role map and its project's, which the
 * pickup adds to the list (`resolveModelRoles`) and picks from by what the machine then holds. A job with no list may call any model.
 * `pools` is `poolReader`'s, whose answer has the role map (`modelRoles`). False wherever something can't be read or told.
 */
export function billsNothing(jobData, { overlay = {}, env = {}, modelEndpoints = null, builtinModel = () => null, notional = null, drawn = null, pools } = {}) {
	try {
		const { modelRoles, modelPools, projects } = pools();
		if (modelRoles === undefined) return false;
		const project = projectOf(jobData, projects);
		const pooled = resolveModelPool(jobData, modelPools, project);
		if (pooled.refused) return false;
		const data = pooled.data, o = overlay ?? {};
		if (effectiveCostCapMicros(data.maxCostUsd, o.maxCostUsd ?? envUsd(env.PI_MAX_COST_USD)) === 0) return true;
		const draws = data.modelSelection !== undefined;
		if (draws && drawn === null && modelSelectionProblem(data.modelSelection) !== null) return false;
		const list = draws ? drawn !== null ? [`${drawn.provider}/${drawn.model}`] : data.modelSelection.candidates : data.models ?? allowedModelsFrom(env);
		const model = data.model ?? o.model ?? env.PI_MODEL ?? DEFAULT_MODEL, asRole = !draws && model.startsWith("role:");
		// A job that asks for a role and has no list gets one at the pickup: the models of the roles, and no other.
		if (!asRole && (!Array.isArray(list) || list.length === 0)) return false;
		const own = draws || asRole ? [] : [`${data.provider ?? o.provider ?? env.PI_PROVIDER ?? DEFAULT_PROVIDER}/${model}`];
		const entries = roleEntriesFor(modelRoles, project);
		if (asRole && !Object.hasOwn(entries, model.slice(5))) return false;
		const roles = Object.values(entries).flatMap((entry) => [...roleRefsOf(entry), ...(entry?.fallbackModels ?? [])]);
		const named = [...own, ...(list ?? []), ...(data.fallbackModels ?? []), ...(data.auxiliaryModels ?? []), ...roles].map(splitModelEntry).map((ref) => (ref === null ? null : { provider: ref.provider, id: ref.model }));
		const free = (ref) => zeroRatedVerdict({ models: modelEndpoints?.models ?? null, endpoints: modelEndpoints?.endpoints ?? [], refs: [ref], builtinModel }).zeroRated;
		return [...named, ...subscriptionRoutes({ watchDecisionModel: data.watchDecisionModel, questionGroupModel: data.questionGroupModel, answerDecisionModel: data.answerDecisionModel })].every((ref) => ref !== null && ((notional instanceof Set && notional.has(ref.provider)) || free(ref)));
	} catch {
		return false;
	}
}

/**
 * What the roles of the deployment and of the job's project do to an estimate (issue #1859). The pickup adds the models of the role map to
 * what the job may call (`resolveModelRoles`), and the reserve is judged on that list, so the estimate is too. `base` is the estimate of the
 * job as it is written, `read` is `{ modelRoles, project, planned }`, or null where the map could not be read. It answers `base`, or:
 *
 *   - `byRole: [{ role, model }]`, at most three: the job's own models bill nothing, and these, which a role adds, do. It holds its cap.
 *     `own: true` on the one that is the role the job itself runs as.
 *   - `mayBill: true` beside it: whether they join turns on what only the pickup knows, the machine that takes the job (a map with
 *     `candidates`), or (`byProject: true`) on a project this job's data does not name. It holds its cap or nothing, and the larger is said.
 *   - `rolesUnread: true`: nobody could look, so a job that seemed to bill nothing holds its cap here.
 *
 * In a map with `candidates` every role stays in the billing class of the job's own model (`resolveRoleCandidates`): beside a model on a plan
 * none takes an API key. `planned` are the providers a login pays for on any machine; null where nobody can say, and then any may be one.
 * A job the role step refuses starts nothing and keeps `base`.
 */
function withRoleModels(base, data, read, { overlay = {}, env = {}, modelEndpoints = null, builtinModel = () => null, notional = null } = {}) {
	// A cap of 0 lets no call through, whoever asks for it; and a pool's draw, a drawn model and an included credit are judged as the worker does.
	if (base.invalid || base.pool || base.drawn || base.onCredit || base.capMicros === 0) return base;
	let allowed = null;
	try { allowed = allowedModelsFrom(env ?? {}); } catch { return base; }
	const o = overlay ?? {};
	const job = { ...data, provider: data.provider ?? o.provider ?? env?.PI_PROVIDER ?? DEFAULT_PROVIDER, model: data.model ?? o.model ?? env?.PI_MODEL ?? DEFAULT_MODEL, ...((data.models ?? allowed) === null ? {} : { models: data.models ?? allowed }) };
	// Judged as if there were a cap: with none set nothing is held, and a person is told all the same that the run may bill.
	const how = { notional, modelEndpoints, builtinModel };
	const verdict = (j) => reserveVerdict({ ...j, maxCostMicros: base.capMicros ?? 1 }, how);
	const bills = (j) => verdict(j).reserve === "cap";
	const own = bills(job);
	if (read === null) return own ? base : { ...bare(base), dollarsMicros: base.capMicros, rolesUnread: true };
	const requested = job.model.startsWith("role:") ? job.model.slice(5) : null;
	const splits = (entry) => Array.isArray(entry?.candidates);
	const providerOf = (ref) => splitModelEntry(ref)?.provider;
	const billed = (ref) => { const at = splitModelEntry(ref); return at === null || bills({ provider: at.provider, model: at.model, models: [ref] }); };
	const resolve = (roles, scope = null) => resolveModelRoles(job, roles, scope, { authoredProvider: data.provider });
	const paidOf = (entries) => Object.entries(entries).flatMap(([role, entry]) => [...roleRefsOf(entry), ...(entry?.fallbackModels ?? [])].filter(billed).slice(0, 1).map((model) => ({ role, model, ...(role === requested && { own: true }) })));
	const outcomes = [];
	for (const scope of read.project === undefined ? [null, ...Object.keys(read.modelRoles).filter((id) => id !== "default")] : [read.project]) {
		const entries = roleEntriesFor(read.modelRoles, scope);
		if (Object.keys(entries).length === 0) { outcomes.push({ refs: [], sure: own, may: own, roles: [] }); continue; }
		try {
			if (!Object.values(entries).some(splits)) {
				const all = resolve(read.modelRoles, scope);
				outcomes.push({ job: all, sure: bills(all), may: bills(all), roles: paidOf(entries) });
				continue;
			}
			// The models a machine may give the job itself: its own, or each candidate of the role it runs as.
			const mains = requested === null ? [null] : roleRefsOf(entries[requested] ?? []);
			if (mains.length === 0) return base;
			// The next models of every role join on every machine, of one that takes no model there too.
			const always = Object.values(entries).flatMap((entry) => entry?.fallbackModels ?? []);
			const ways = mains.map((main) => {
				const alone = main === null ? job : resolve({ default: { [requested]: main } });
				const onPlan = notional?.has(alone.provider) === true;
				const fits = (ref) => !onPlan || !billed(ref) || read.planned === null || read.planned === undefined || read.planned.has(providerOf(ref));
				const roles = Object.fromEntries(Object.entries(entries).map(([role, entry]) => [role, { fallbackModels: entry?.fallbackModels, candidates: role === requested ? [main] : roleRefsOf(entry).filter(fits) }]));
				const refs = [...Object.values(roles).flatMap((entry) => entry.candidates), ...always];
				return { refs, sure: bills(alone) || always.some(billed), may: bills(alone) || refs.some(billed), roles: paidOf(roles) };
			});
			outcomes.push({ refs: ways.flatMap((way) => way.refs), sure: ways.every((way) => way.sure), may: ways.some((way) => way.may), roles: ways.flatMap((way) => way.roles), machine: true });
		} catch {
			return base;
		}
	}
	if (!outcomes.some((x) => x.may)) {
		if (base.capMicros === null) return base;
		const free = (ref) => { const at = splitModelEntry(ref); return at !== null && verdict({ provider: at.provider, model: at.model, models: [ref] }).zeroRated === true; };
		const ownFree = requested === null ? verdict(job).zeroRated === true : (job.models ?? []).every(free);
		const zero = (x) => (x.job === undefined ? ownFree && x.refs.every(free) : verdict(x.job).zeroRated === true);
		return outcomes.every(zero) ? { ...bare(base), dollarsMicros: 0, zeroRated: true } : { ...bare(base), dollarsMicros: 0, unreserved: true };
	}
	const sure = outcomes.every((x) => x.sure);
	// Its own model bills already, so the roles change nothing a person has to know.
	if (own && sure) return base;
	const byRole = [...new Map(outcomes.flatMap((x) => x.roles).map((row) => [`${row.role} ${row.model}`, row])).values()].slice(0, 3);
	return { ...bare(base), dollarsMicros: base.capMicros, ...(byRole.length > 0 && { byRole }), ...(!sure && { mayBill: true, ...(!outcomes.some((x) => x.machine && x.may && !x.sure) && { byProject: true }) }) };
}
/** An estimate without what it says of a job that bills nothing. */
const bare = ({ unreserved: _unreserved, ...rest }) => ({ ...rest, zeroRated: false });

export function estimateReserve(jobData, { modelPools = {}, project = null, pools = null, ...options } = {}) {
	// Issue #1683: a job that draws from a shared pool holds what that pool, as it stands in its project, asks for. No pool of the name
	// is no figure: such a job is refused at pickup and holds nothing.
	let known = { modelPools, project }, roles;
	const named = namedPoolOf(jobData?.modelSelection) !== null;
	// Issue #1859: and the role map with them, for every job the pickup adds its models to.
	if (typeof pools === "function" && (named || (jobData?.modelSelection === undefined && roleModelsJoin(jobData ?? {})))) {
		try {
			const read = pools();
			const at = typeof jobData.repo !== "string" && typeof jobData.repository === "string" ? { ...jobData, repo: jobData.repository } : jobData;
			known = { modelPools: read.modelPools, project: projectOf(at, read.projects) };
			// A folder's job may come without its kind, and an Azure automation's `repository` names no whole scope: nobody can say its project then.
			const local = at.kind === undefined && typeof at.folder === "string" ? { ...at, kind: "local" } : at;
			const whole = typeof memberScopeOf(local) === "string" && !(local.kind === "azure" && typeof jobData.repo !== "string");
			roles = { modelRoles: read.modelRoles ?? {}, planned: read.planned ?? null, project: projectOf(local, read.projects) ?? (whole ? null : undefined) };
		} catch {
			if (named) return { unknown: true };
			roles = null;
		}
	}
	const pooled = resolveModelPool(jobData ?? {}, known.modelPools, known.project);
	if (pooled.refused) return { unknown: true };
	const written = estimateReserveOf(pooled.data, options);
	const r = roles === undefined ? written : withRoleModels(written, pooled.data, roles, options);
	// Issue #1456: a job whose automation says No limit for dollars holds the deployment's cap, or nothing where none is set, and
	// a Confirm says so in its own words (the WorkConfirmCalm card's No limit), so the estimate carries that it is lifted.
	return isNoLimit(jobData?.maxCostUsd) && r && !r.invalid ? { ...r, noLimit: true } : r;
}

function estimateReserveOf(jobData, { overlay = {}, env = {}, modelEndpoints = null, builtinModel = () => null, notional = null, drawn = null, onCredit = null } = {}) {
	const data = jobData ?? {};
	const o = overlay ?? {};
	// The deployment's allowed-model list (PI_ALLOWED_MODELS, env only, never the overlay), the worker's `effectiveJobOf`
	// fallback when the job names none: with it, every listed model must be zero-rated too, since the job may switch to
	// any of them. An env list the worker would refuse at boot cannot be judged at all, and judging it as "no list" would
	// NARROW the refs to the main model alone (a smaller figure than a list could give), so it is judged not zero-rated:
	// the estimate then names the cap, never less than a worker could hold.
	let allowed = null;
	let allowedInvalid = false;
	try {
		allowed = allowedModelsFrom(env ?? {});
	} catch {
		allowedInvalid = true;
	}
	const models = data.models ?? allowed ?? null;
	let capMicros;
	try {
		capMicros = effectiveCostCapMicros(data.maxCostUsd, o.maxCostUsd ?? envUsd(env?.PI_MAX_COST_USD));
	} catch (e) {
		return { invalid: e?.message ?? String(e) };
	}
	// Issue #1606: held to the credit its first container was asked for on (login-pins.mjs `creditLoginOf`), so whatever it may call, its
	// limit is set aside of that credit and nothing in a dollar window (dollar-budget.mjs).
	if (typeof onCredit === "string") return { slots: 1, dollarsMicros: 0, capMicros, zeroRated: false, onCredit };
	// Issue #1457: a continuation or retry of a pool job that already drew its model evaluates that drawn model and
	// reports it on `drawn`, so Confirm says it keeps its drawn model and shows only that model's billing kind.
	const drawnRef = drawn && typeof drawn.provider === "string" && typeof drawn.model === "string" && splitModelEntry(`${drawn.provider}/${drawn.model}`) !== null
		? { provider: drawn.provider, model: drawn.model, ref: `${drawn.provider}/${drawn.model}` }
		: null;
	const job = {
		...data,
		provider: drawnRef?.provider ?? data.provider ?? o.provider ?? env?.PI_PROVIDER ?? DEFAULT_PROVIDER,
		model: drawnRef?.model ?? data.model ?? o.model ?? env?.PI_MODEL ?? DEFAULT_MODEL,
		...(drawnRef !== null ? { models: [drawnRef.ref] } : models !== null ? { models } : {}),
		maxCostMicros: capMicros,
	};
	// Issue #1457: a random pool job not drawn yet reports its pool composition (`pool`) so no confirm step shows a
	// single "up to $X" before the draw.
	const pool = drawnRef === null ? poolReserveOf(data, job, { notional, modelEndpoints, builtinModel }) : null;
	if (pool !== null) {
		if (pool.zeroRatedCount === pool.candidates) return { slots: 1, dollarsMicros: 0, capMicros, zeroRated: true, pool };
		if (pool.billedProviders.length === 0 && pool.planProviders.length > 0) {
			const auxBilled = subscriptionRoutes(job).some((ref) => ref === null || (!isPlanProvider(ref.provider, notional) && !zeroRatedVerdict({ models: modelEndpoints?.models ?? null, endpoints: modelEndpoints?.endpoints ?? [], refs: [ref], builtinModel }).zeroRated));
			if (!auxBilled) return { slots: 1, dollarsMicros: 0, capMicros, zeroRated: false, unreserved: true, pool };
		}
		if (capMicros === null) return { slots: 1, dollarsMicros: null, capMicros: null, zeroRated: false, pool };
		return { slots: 1, dollarsMicros: capMicros, capMicros, zeroRated: false, pool };
	}
	const drawnPart = drawnRef !== null ? { drawn: drawnRef } : {};
	if (capMicros === null) return { slots: 1, dollarsMicros: null, capMicros: null, zeroRated: false, ...drawnPart };
	const zero = allowedInvalid && (data.models ?? null) === null && drawnRef === null ? { zeroRated: false } : zeroRatedFor(job, { modelEndpoints, builtinModel });
	if (zero.zeroRated) return { slots: 1, dollarsMicros: 0, capMicros, zeroRated: true, ...drawnPart };
	// An env list the worker would refuse names no finite routes, so it reaches the cap's figure through reserveVerdict too.
	const effectiveNotional = drawnRef !== null && isPlanProvider(drawnRef.provider, notional)
		? new Set([...(notional instanceof Set ? notional : []), drawnRef.provider])
		: notional;
	const verdict = allowedInvalid && (data.models ?? null) === null && drawnRef === null ? { reserve: "cap" } : reserveVerdict(job, { notional: effectiveNotional, modelEndpoints, builtinModel });
	if (verdict.reserve === "none") return { slots: 1, dollarsMicros: 0, capMicros, zeroRated: false, unreserved: true, ...drawnPart };
	return { slots: 1, dollarsMicros: capMicros, capMicros, zeroRated: false, ...drawnPart };
}
