import { REASONS } from "./reason-catalog.mjs";
import { createHash } from "node:crypto";
/** Host-only orchestration. Private snapshots never become job data, run records or telemetry. */
import { COMMUNITY_AUTH_ADAPTERS } from "./community-auth-metadata.mjs";
import { builtinModel } from "./model-catalog.mjs";
import { auxiliaryModelsProblem, subscriptionRoutes } from "./model-ref.mjs";
import { CREDIT_PROVIDERS } from "./plan-credit.mjs";
import { notionalConnection } from "./reserve-estimate.mjs";
import { PLAN_USE_NORMALIZERS } from "./plan-use.mjs";
import { normalizeSubscriptionQuotaError, SUBSCRIPTION_QUOTA_LIMITS, SUBSCRIPTION_QUOTA_NORMALIZERS, statusForModel } from "./subscription-quota.mjs";
import { SUBSCRIPTION_LIMIT_KINDS } from "./subscription-limit.mjs";
import { subscriptionRoute } from "./subscription-routes.mjs";
import { whatPays } from "./what-pays.mjs";
import { SIGN_IN_NEEDED, signedOutWait } from "./subscription-wait.mjs";
import { loginOf, onPlanOnly, payerOf, pinLogins, snapshotLogin } from "./job-logins.mjs";
import { missingHelperWhy, optionalHelpersOf, withoutHelpers } from "./optional-helpers.mjs";
import { LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH } from "./private-store-boundary.mjs";
import { RECORD_REASON_RE } from "./record-reason.mjs";

/**
 * Issue #1008: how soon a job the quota reserve holds asks again. A reading's freshness bound, so a fresh reading over
 * the reserve with no reset is asked about again as it goes stale (a stale one with no reset no longer holds, and
 * `prepare` reads usage before it admits), and a trigger marked `run.quotaReserve` meanwhile starts its waiting jobs
 * within it. A known reset sooner than this ends the wait instead.
 */
export const QUOTA_RESERVE_RECHECK_MS = SUBSCRIPTION_QUOTA_LIMITS.freshMs;

/**
 * Issue #1008, the deployment quota reserve: the windows of a quota `status` that stand at or above `percent`, with the
 * latest reset among them (null when one has none), or null when no window does. `status` is the one admission judged,
 * already narrowed to the windows that count for the route (`statusForModel`), so the reserve counts exactly the windows
 * admission counts, monitoring preferences aside as they are there.
 *
 * Only a measured percent counts: unknown usage is not usage, and the reserve holds work back on evidence, never on a
 * guess. Usage only grows inside a window until it resets, so a reading over the reserve stays true until its reset: a
 * stale one with its reset still ahead counts. A window with no reset counts only on a fresh reading, since nothing
 * says when a stale one stopped being true; such a reading passes here and `prepare` reads usage again before it
 * admits (`needsUsage`). A reset already passed opens a new window and counts nothing.
 */
export function quotaReserveBlock(status, percent, at) {
	if (!Number.isInteger(percent) || percent < 1 || percent > 99 || !Array.isArray(status?.windows)) return null;
	const over = status.windows.filter((row) => typeof row?.usedPercent === "number" && row.usedPercent >= percent && (Number.isSafeInteger(row.resetAt) ? row.resetAt > at : row.fresh === true));
	if (over.length === 0) return null;
	return { windows: over, resetAt: over.every((row) => Number.isSafeInteger(row.resetAt)) ? Math.max(...over.map((row) => row.resetAt)) : null };
}

/**
 * How much of a plan is left for new work (issue #1778), in percent of its tightest limit that counts for the route, the part its owner keeps back (`percent`)
 * taken off, 0 at the least. Null where it can't be compared: a limit nobody measured, a reading that is not new, or one whose limit began again since.
 */
export function roomLeft(status, percent, at) {
	if (!Array.isArray(status?.windows) || status.windows.length === 0 || status.fresh !== true) return null;
	if (!status.windows.every((row) => typeof row?.usedPercent === "number" && (row.resetAt === null || row.resetAt > at))) return null;
	return Math.max(0, (Number.isInteger(percent) ? percent : 100) - Math.max(...status.windows.map((row) => row.usedPercent)));
}

/**
 * Whether an admission found the plan FULL: its own limit, read and standing, under the sign-in it was read for. The one meaning of the
 * word for the list of next logins (login-next.mjs) and for the credit that comes with a plan (issue #1606): not a plan that is not
 * read, not the part its owner keeps back, and not a retest that is due. Paid extra usage does not make it less full: that comes after both.
 */
export const planIsFull = (answer) => answer?.ok !== true && answer?.wait === "subscription-quota" && answer.status?.state === "exhausted" && answer.status.bindingValid !== false;

// Lifecycle errors remain precise on the host terminal; run records use the closed operator catalog.
function recordRefusal(value) {
	if (!value?.reason?.startsWith("auth-") || Object.hasOwn(REASONS, value.reason)) return value;
	const reason = value.reason.startsWith("auth-adapter-") ? "auth-adapter-unavailable" : value.reason.startsWith("auth-store-") ? "auth-store-unavailable" : value.reason.startsWith("auth-policy-") ? "auth-policy-invalid" : "auth-reauth-required";
	return { ...value, reason };
}

export const subscriptionIdentity = (row) => ({ connectionId: row.connectionId ?? row.id, owner: row.ownerHost, accountDigest: row.accountGroup, bucket: `${row.provider}:subscription`, generation: row.generation });
/** Credential refresh may change generation; another account, connection or authored binding is a different route. */
export function subscriptionBindingDigest(row) {
	const parts = [row.connectionId ?? row.id, row.provider, row.ownerHost, row.accountGroup, row.adapter, row.bindingSignature ?? null];
	if (parts.slice(0, 5).some((part) => typeof part !== "string" || !part)) return null;
	return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
// Every route a job may call (model-ref.mjs since issue #1008, re-exported for its callers here).
export { subscriptionRoutes };

/**
 * Issue #1397: the providers of `job`'s routes this host binds to a subscription, each once, in route order, as the
 * connection check (`check(provider, { login })`, `auth.check`) answers `managed` for the job's own login (issue #1605,
 * job-logins.mjs `loginOf`). The pickup's image gate reads it twice
 * (start.mjs): whether any is bound (`subscriptionAuthRequired`) and which (`subscriptionProviders`), since a route's
 * token mode may need a capability of its own (a Google AI Ultra plan's `googleAiUltraAuth`, image-preflight.mjs
 * `subscriptionHeaderTokens`). One reader for both, so neither can drift from the other.
 */
export async function boundSubscriptionProviders(job, check) {
	const out = [];
	for (const ref of subscriptionRoutes(job)) if (!out.includes(ref.provider) && (await check(ref.provider, { login: loginOf(job, ref.provider) })).managed) out.push(ref.provider);
	return out;
}

// Auxiliary authority never changes a root candidate's billing class, even when an operator also lists
// that candidate as an auxiliary model. The latter is useful for panels that include the chosen root.
// Issue #968: once a random pool has drawn (the job carries the drawn provider and model), the drawn ref is its only
// root. A candidate it did not draw is not a route of the attempt at all unless it is also listed as an auxiliary model,
// and then it is admitted as an auxiliary is: it can neither refuse the attempt for its other class nor become a root.
// Before the draw (no provider yet) every candidate is a root, which is how the whole pool gets classified.
function auxiliaryRoute(job, ref) {
	const key = `${ref.provider}/${ref.id}`;
	const drawn = job.modelSelection !== undefined && job.modelSelection !== null && typeof job.provider === "string" && job.provider !== "" && typeof job.model === "string" && job.model !== "";
	const roots = [`${job.provider}/${job.model}`, ...(job.fallbackModels ?? []), ...(drawn ? [] : job.modelSelection?.candidates ?? [])];
	for (const role of [job.watchDecisionModel, job.questionGroupModel, job.answerDecisionModel]) if (role) roots.push(`${role.provider}/${role.id}`);
	return Array.isArray(job.auxiliaryModels) && job.auxiliaryModels.includes(key) && !roots.includes(key);
}

/**
 * `quotaReservePercent` is this host's `PI_QUOTA_RESERVE_PERCENT` (issue #1008), null for none; `reserveGranted(job)`
 * answers whether the job's trigger sets `run.quotaReserve: true` (triggers-file.mjs `makeCheckQuotaReserve`, a read of
 * the reviewed file), asked only for a job the reserve would hold. Its default grants nothing, so an unwired caller
 * holds every job above the reserve, the direction that spends nothing.
 *
 * `optionalModels` is this host's `PI_OPTIONAL_MODELS` (issue #1847), null for none, and `optionalNamed(job)` the `run.optionalModels` of the job's
 * own trigger, null where it has none of its own: the helpers a job may go without (optional-helpers.mjs).
 *
 * `credits` answers for the credit that comes with a login's plan (issue #1606, plan-credit-runtime.mjs): `look`, and what the start,
 * the settlement and a refusal by the provider need of it. Null by default: then no job of this runtime ever goes on with one.
 */
export function makeSubscriptionRuntime({ auth, quota, credits = null, now = Date.now, lookup = builtinModel, packageRootFor = () => null, defaultBackend = "local", isPrivateStoreExposed = () => false, quotaReservePercent = null, reserveGranted = () => false, optionalModels = null, optionalNamed = () => null } = {}) {
	/**
	 * Issue #1605: the connection check of one look at a job, `checkRef(ref)`: the job's own login for each provider, and one
	 * login a provider for the whole look. Several routes of a job share a provider, and a default that moves between two of
	 * them must not put them on two logins.
	 */
	function oneLoginEach(job) {
		const logins = new Map();
		return async (ref, options = {}) => {
			const model = lookup(ref.provider, ref.id);
			const row = await auth.check(ref.provider, { login: logins.get(ref.provider) ?? loginOf(job, ref.provider), model: ref.id, api: model?.api, baseUrl: model?.baseUrl, ...options });
			if (row.ok && row.managed && typeof row.connectionId === "string") logins.set(ref.provider, row.connectionId);
			return row;
		};
	}
	/**
	 * Issue #1605: the wait of a job whose login for `provider` needs a person's sign-in, or null for any other `reason`. It names the
	 * login: the job's own, or this host's default.
	 */
	async function signedOutOf(job, provider, reason) {
		if (!SIGN_IN_NEEDED.includes(reason)) return null;
		const id = loginOf(job, provider) ?? (await Promise.resolve(auth.defaults?.()).catch(() => null))?.[provider];
		return signedOutWait(reason, typeof id === "string" && id !== "" ? id : null, now());
	}
	/** The same of a login that did not give what a start needs of it, by asking it again: its own words may be the renewal's or the provider's. */
	const signedOutNow = async (job, row) => signedOutOf(job, row.provider, (await auth.check(row.provider, { login: row.connectionId ?? row.id })).reason);
	/**
	 * Whole-pool billing classification cannot return early on a quota wait and hide a paid alternative.
	 *
	 * Issue #968: `classes` names every root route's own class, "subscription" for a provider bound to a connection
	 * (also one that cannot authorize now: `auth.check` answers `managed: true` for a broken binding, so a failing
	 * subscription never reads as an API-key route) and "api" otherwise. A random pool may hold both, each draw then
	 * billing its own candidate's class under the trigger's cap (model-selection.mjs); every other route set refuses a
	 * mix as before. The whole-pool gates above stay whole-pool: an unbounded auxiliary grant, an exposed private store
	 * and an unavailable row refuse or retry whatever the draw would have been.
	 */
	async function inspectPolicy(job) {
		if (job.auxiliaryModels !== undefined && (auxiliaryModelsProblem(job.auxiliaryModels, job.models) !== null || !Number.isSafeInteger(job.maxCostMicros) || job.maxCostMicros <= 0)) return { ok: false, managed: true, reason: "auth-route-unbounded" };
		try {
			if (await isPrivateStoreExposed(job)) return { ok: false, managed: true, reason: LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH };
		} catch (error) {
			return { ok: false, managed: true, reason: "auth-store-unavailable", unavailable: error?.transient !== false };
		}
		let managed = false;
		let unmanaged = false;
		const bindings = {};
		const classes = {};
		const checkRef = oneLoginEach(job);
		for (const ref of subscriptionRoutes(job)) {
			const row = await checkRef(ref, { readOnly: true });
			if (row.unavailable) return recordRefusal(row);
			if (!auxiliaryRoute(job, ref)) {
				classes[`${ref.provider}/${ref.id}`] = row.managed ? "subscription" : "api";
				if (row.managed) managed = true; else unmanaged = true;
			}
			if (row.ok) bindings[`${ref.provider}/${ref.id}`] = row.managed ? subscriptionBindingDigest(row) : null;
		}
		return managed && unmanaged && !job.modelSelection ? { ok: false, managed: true, reason: "auth-mixed-billing" } : { ok: true, managed, bindings, classes };
	}
	/**
	 * Whether `job` may start now, and on what: `{ ok: true, managed }`, one row a login, or the wait or refusal that keeps it.
	 *
	 * What pays is asked in the order of what-pays.mjs (issue #1751), over the job's login as it is now; the next login is a move, which
	 * login-next.mjs makes before this. So first the plan alone. Only where that was found full (`planIsFull`):
	 *
	 * - `credit` (issue #1606, `REQ-PLAN-CREDIT`): THE one place the credit that comes with a plan is asked for, and only of a job that may
	 *   use one at all (`payerOf`). The job is judged again as a job on the credit: by everything this check asks but the plan's room, and
	 *   by `creditVerdict`, over every model it may call. Its row then says `onCredit: true`, with `planUntil` when the plan has room again.
	 * - `extra`: paid extra usage, where the login's owner turned it on and its provider says that it is on. Its row says `onExtraUsage: true`.
	 *
	 * A helper the job may go without (issue #1847) is left out before either of the two: nobody pays for what a run can do without. The answer then has
	 * `omitted`, `[{ model, why }]`, and is about the job without them (`withoutHelpers`), which is the one to start, and `mayMiss`, the models of
	 * every helper it may go without, for its runner. Where the job itself goes past its plan, its helpers are still held to theirs (`onPlan`), and on
	 * the credit, which is a key of its own, none of that login comes along.
	 *
	 * Else the plan's wait stands, and `credit` in it says why the credit does not help. A run that started on the credit is held to it, and one
	 * that started on its plan never takes the credit.
	 */
	async function check(job, options = {}) {
		const held = subscriptionRoutes(job).map((ref) => ref.provider).find((provider) => payerOf(job, provider) === "credit");
		const first = held !== undefined ? await onCreditWithout(job, options, held) : await admittedWithout(job, options, { planAlone: true });
		const onPlan = first.answer;
		if (held !== undefined || !planIsFull(onPlan)) return first.said(onPlan);
		const whole = job;
		job = first.job;
		const payer = payerOf(job, onPlan.provider);
		let wait = onPlan;
		const paid = await whatPays({
			credit: async () => {
				if (payer === null || credits === null) return null;
				const next = payer === "plan" ? null : await onCreditWithout(whole, options, onPlan.provider, first.omitted);
				const onCredit = next === null ? await creditLook(job, onPlan.provider, onPlan.connection) : next.said(next.answer);
				if (payer === "plan") { wait = { ...onPlan, credit: onCredit.why === "none" ? "none" : "held-to-plan" }; return null; }
				if (onCredit.ok) return { ...onCredit, managed: onCredit.managed.map((row) => (row.onCredit === true ? { ...row, planUntil: Number.isSafeInteger(onPlan.status.until) ? onPlan.status.until : null } : row)) };
				// What stopped it was the credit, and the plan's own wait is what ends it; anything else is this job's, whoever pays.
				if (onCredit.credit === undefined) return onCredit;
				wait = { ...onPlan, credit: onCredit.credit, until: onCredit.set ? Math.min(onPlan.until, now() + QUOTA_RESERVE_RECHECK_MS) : onPlan.until };
				return null;
			},
			// The same login once more, now past its plan. Whatever stops it there is what this job waits for, but a limit is the plan's own wait.
			extra: async () => {
				if (onPlan.extraUsage !== true) return null;
				const next = await admittedWithout(whole, options, {}, first.omitted);
				return planIsFull(next.answer) ? null : next.said(next.answer);
			},
		});
		return paid?.got ?? wait;
	}
	/** The helpers `job` may go without (issue #1847). A job with no helpers asks nobody. */
	const optionalOf = async (job) => (Array.isArray(job.auxiliaryModels) ? optionalHelpersOf(job, (await optionalNamed(job)) ?? optionalModels, (ref) => auxiliaryRoute(job, { provider: ref.slice(0, ref.indexOf("/")), id: ref.slice(ref.indexOf("/") + 1) })) : []);
	/** `admitted`, again without each optional helper whose login stops it: `{ answer, job, said }`, `job` without them and `said` what puts their names in an answer that lets it start. */
	async function admittedWithout(job, options, how, known = []) {
		const optional = await optionalOf(job);
		const omitted = [...known];
		const said = (answer) => (optional.length > 0 && answer.ok === true ? { ...answer, ...(omitted.length > 0 ? { omitted } : {}), mayMiss: optional } : answer);
		if (optional.length === 0) return { answer: await admitted(job, options, how), job, said, omitted };
		job = withoutHelpers(job, omitted);
		for (;;) {
			let at = null;
			const answer = await admitted(job, options, { ...how, onPlan: (ref) => optional.includes(`${ref.provider}/${ref.id}`), onRoute: (ref) => (at = `${ref.provider}/${ref.id}`) });
			const why = missingHelperWhy(answer);
			if (why === null || !optional.includes(at) || omitted.some(({ model }) => model === at)) return { answer, job, said, omitted };
			omitted.push({ model: at, why });
			job = withoutHelpers(job, [{ model: at }]);
		}
	}
	/** `admittedWithout` for a job on the credit of `provider`, which is asked for every model it may call: its helpers on that login stay out from the start. */
	async function onCreditWithout(job, options, provider, known = []) {
		const sharing = (await optionalOf(job)).filter((ref) => ref.startsWith(`${provider}/`) && !known.some(({ model }) => model === ref));
		return admittedWithout(job, options, { credit: provider }, [...known, ...sharing.map((model) => ({ model, why: "credit" }))]);
	}
	const creditLook = (job, provider, id) => credits === null ? { ok: false, why: "none", until: null, set: false } : credits.look({ job, provider, routes: subscriptionRoutes(job), id });
	/** The admission of `check`: `credit` the provider whose calls the credit of its login pays for, `planAlone` no login past its plan, `onPlan(ref)` the models that never go past theirs. */
	async function admitted(job, { attemptId = null, consumeTrial = false, onLogin = () => {} } = {}, { credit = null, planAlone = false, onPlan = () => false, onRoute = () => {} } = {}) {
		if (job.auxiliaryModels !== undefined && (auxiliaryModelsProblem(job.auxiliaryModels, job.models) !== null || !Number.isSafeInteger(job.maxCostMicros) || job.maxCostMicros <= 0)) return { ok: false, managed: true, reason: "auth-route-unbounded" };
		try {
			if (await isPrivateStoreExposed(job)) return { ok: false, managed: true, reason: LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH };
		} catch (error) {
			return { ok: false, managed: true, reason: "auth-store-unavailable", unavailable: error?.transient !== false };
		}
		const managed = [];
		let unmanaged = false;
		let rootManaged = false;
		const withRoot = (result) => job.auxiliaryModels === undefined ? result : { ...result, rootManaged };
		const checkRef = oneLoginEach(job);
		for (const ref of subscriptionRoutes(job)) {
			const model = lookup(ref.provider, ref.id);
			onRoute(ref);
			const row = await checkRef(ref);
			const primary = ref.provider === job.provider && ref.id === job.model;
			if (primary) rootManaged = row.managed === true;
			if ((primary || job.auxiliaryModels === undefined) && (job.modelSelectionBilling === "subscription" && !row.managed || job.modelSelectionBilling === "api" && row.managed || job.modelSelectionBinding && row.ok && subscriptionBindingDigest(row) !== job.modelSelectionBinding)) return withRoot({ ok: false, managed: true, reason: "auth-binding-changed" });
			if (!row.managed) { if (!auxiliaryRoute(job, ref)) unmanaged = true; continue; }
			if (!row.ok) return withRoot(row.reason === "auth-owner-host" ? { ok: false, managed: true, wait: "subscription-owner", until: now() + 60_000 } : (await signedOutOf(job, ref.provider, row.reason)) ?? recordRefusal(row));
			if (!model?.api || !model?.baseUrl) return withRoot({ ok: false, managed: true, reason: "auth-model-unverified" });
			// A finite list fences tools, child sessions and compaction as well as the root call. An unrestricted
			// subscription job could otherwise switch to an unadmitted provider after this free gate.
			if (!Array.isArray(job.models) || job.models.length === 0) return withRoot({ ok: false, managed: true, reason: "auth-route-unbounded" });
			// What differs between providers is the route's (subscription-routes.mjs, issue #1397): a bound provider has one.
			const route = subscriptionRoute(ref.provider);
			if (!route.decisions && [job.watchDecisionModel, job.questionGroupModel, job.answerDecisionModel].some((role) => role?.provider === ref.provider)) return withRoot({ ok: false, managed: true, reason: "auth-capability-unsupported" });
			if (["openshell", "openshell-bind"].includes(job.backend ?? defaultBackend) || job.canary === true) return withRoot({ ok: false, managed: true, reason: "auth-venue-unsupported" });
			if (!route.native) {
				// Excluded by name too (issue #800): the adapter is a staged package, and left out of PI_PACKAGES it would stop the job at its load, inside a started
				// container with its budget held. `row.adapter` is the policy's key, `pi-anthropic-oauth@0.3.6`, which the loader refuses as an extension's name; a trigger
				// names the package, as the worker omits it (run-container.mjs) and `isSubscriptionAdapter` reads it, so the key's `package` is what compares.
				// `packages: false` alone does not leave it out (issue #1840, the owner's word): what a job withholds is the operator's staged packages, and the one its login signs
				// in with comes without them (`loginPackagesOf`). pi's own small jobs all withhold them, so a deployment on a Claude login had none of those.
				if (Array.isArray(job.excludeExtensions) && job.excludeExtensions.includes(COMMUNITY_AUTH_ADAPTERS[row.adapter]?.package)) return withRoot({ ok: false, managed: true, reason: "auth-adapter-disabled" });
				const staged = packageRootFor(row.adapter, row.connectionId);
				if (!staged) return withRoot({ ok: false, managed: true, reason: "auth-adapter-unavailable" });
				if (staged.refused) return withRoot({ ok: false, managed: true, reason: staged.refused });
			}
			// Issue #1606: the credit pays, on an API key of its own. The plan is neither asked nor tried, and nothing of it is spent.
			if (credit === ref.provider) {
				if (managed.some((entry) => entry.provider === row.provider)) continue;
				const look = await creditLook(job, ref.provider, row.connectionId);
				if (look.ok) { managed.push({ ...row, needsUsage: false, onCredit: true }); continue; }
				return withRoot({ ok: false, managed: true, wait: "subscription-quota", credit: look.why, set: look.set, provider: ref.provider, connection: row.connectionId ?? null, until: now() + QUOTA_RESERVE_RECHECK_MS, resetAt: look.until });
			}
			const paid = Number.isSafeInteger(row.extraUsageCreditMicros) && row.extraUsageCreditMicros > 0;
			if (paid && (!Number.isSafeInteger(job.maxCostMicros) || job.maxCostMicros > row.extraUsageCreditMicros)) return withRoot({ ok: false, managed: true, reason: "auth-credit-cap-required" });
			// Named before the quota is asked, since the asking is what claims a trial: whoever gives it back knows whose it was.
			if (consumeTrial) onLogin({ provider: ref.provider, connectionId: row.connectionId });
			const available = await quota.admit(subscriptionIdentity(row), { modelRef: `${ref.provider}/${ref.id}`, attemptId, consumeTrial, windows: row.quotaWindows ?? ["five-hour", "seven-day"], allowExtraUsage: paid, ...(planAlone || onPlan(ref) || onPlanOnly(job, ref.provider) ? { extraUsagePastLimit: false } : {}), maxCreditMicros: row.extraUsageCreditMicros, requireExtraUsageKnownDisabled: route.quota.extraUsage });
			const needsUsage = route.quota.needsUsage && (available.requiresUsage === true || available.status?.fresh === false && available.status?.state !== "exhausted");
			if (!available.ok && !(consumeTrial === false && needsUsage && available.reason === "subscription-extra-usage" && available.status?.extraUsage?.enabled === null)) return withRoot(available.reason === "subscription-quota" ? { ...available, managed: true, ...(job.auxiliaryModels === undefined ? {} : { auxiliary: !primary }), wait: "subscription-quota", until: available.until ?? now() + 60_000, connection: row.connectionId ?? null, ...(payerOf(job, ref.provider) === null ? {} : { provider: ref.provider }), ...(paid && !onPlanOnly(job, ref.provider) && available.status?.extraUsage?.enabled === true ? { extraUsage: true } : {}) } : { ...available, managed: true });
			// Issue #1008, the deployment quota reserve: AFTER admission, so an exhausted window keeps its own wait and its
			// reselection rule, and only on a route whose windows carry percentages (`quota.reserve`: Claude's; a ChatGPT
			// reading has none to judge).
			// A WAIT, never a refusal: the window drops at its reset, and holding a job costs nothing, where refusing it
			// would lose a delivery the owner wants run later. Its auxiliary attribution is the quota wait's, so a panel
			// member held here never grants the selected root a fresh random draw.
			let keptBack = null;
			if (route.quota.reserve && quotaReservePercent !== null) {
				const at = now();
				const held = quotaReserveBlock(available.status, quotaReservePercent, at);
				// Asked of a login below its reserve too: how much is left (`room`) is compared with one above it.
				const granted = (held !== null || roomLeft(available.status, null, at) !== null) && (await reserveGranted(job)) === true;
				if (!granted) keptBack = quotaReservePercent;
				if (held !== null && !granted) return withRoot({ ok: false, managed: true, ...(job.auxiliaryModels === undefined ? {} : { auxiliary: !primary }), wait: "subscription-reserve", until: held.resetAt === null ? at + QUOTA_RESERVE_RECHECK_MS : Math.min(held.resetAt, at + QUOTA_RESERVE_RECHECK_MS), resetAt: held.resetAt, status: available.status, connection: row.connectionId ?? null });
			}
			if (!managed.some((entry) => entry.provider === row.provider)) managed.push({ ...row, needsUsage, room: route.quota.usage ? roomLeft(available.status, keptBack, now()) : null, ...(available.reason === "subscription-trial" ? { trial: true } : paid && available.status?.state === "exhausted" ? { onExtraUsage: true, planUntil: available.status.until ?? null } : {}) });
		}
		const rootSubscriptions = managed.filter(row => subscriptionRoutes(job).some(ref => ref.provider === row.provider && !auxiliaryRoute(job, ref)));
		if (rootSubscriptions.length && unmanaged) return withRoot({ ok: false, managed: true, reason: "auth-mixed-billing" });
		const rootConnection = job.auxiliaryModels === undefined ? (managed.length === 1 ? managed[0] : null) : managed.find(row => row.provider === job.provider);
		return withRoot({ ok: true, managed, ...(job.modelSelection ? { binding: rootConnection ? subscriptionBindingDigest(rootConnection) : null } : {}) });
	}
	// `trial: false` (issue #1218): a resident never claims a blocked connection's retest trial, which its segment would
	// hold until it exits near midnight, refusing every job on that connection meanwhile; such a block is a wait for it.
	// `extraKnown` (issue #1751): the providers the pickup knew to start on paid extra usage, after it asked everything that goes before it. A plan
	// that turned out full only here was asked none of that, so the job is put back for a second and the next pickup walks the whole order.
	// Null for a caller for which nothing goes before it: a resident uses no credit and no next login.
	// `onLogin({ provider, connectionId })` (issue #1605) names each login just before this attempt may claim its trial, for
	// `releaseUnstartedTrial`, also where what follows refuses or throws.
	// Issue #1847: a helper that had room at the pickup has none now. The job's models were decided there, so it is taken up again, without it.
	const takenUpAgain = () => ({ ok: false, managed: true, wait: "subscription-quota", until: now() + 1_000 });
	const onlyOptional = async (job, provider) => {
		const optional = await optionalOf(job);
		return optional.length > 0 && subscriptionRoutes(job).every((ref) => ref.provider !== provider || optional.includes(`${ref.provider}/${ref.id}`));
	};
	async function prepare(job, { deadlineAt, signal, attemptId, renewable = false, trial = true, onLogin, extraKnown = null } = {}) {
		const preview = await check(job);
		if (!preview.ok) return preview;
		if (preview.omitted) return takenUpAgain();
		// Issue #1605: the usage read, the claim and the token below are of the logins this look found, whatever becomes of the
		// host's default between them. A caller that admitted the job before this names them itself (index.mjs).
		job = pinLogins(job, preview.managed);
		for (const row of preview.managed) if (row.needsUsage) {
			let result;
			try { result = await usage(row.connectionId ?? row.id, { signal }); }
			catch (error) {
				// Issue #1593: which connection's reading it was, for the wait's words, and that it was a reading at all.
				if (error !== null && typeof error === "object" && Object.isExtensible(error)) error.usageOf = row.connectionId ?? row.id;
				throw error;
			}
			// Issue #1172: `why` says which answer it was for the processor's retry message: the record's refusal,
			// `auth-binding-changed`, or the adapter's own reason or kind. A token only, so no adapter text reaches a log.
			if (result.kind !== "observation") return (await signedOutNow(job, row)) ?? { ok: false, managed: true, reason: "auth-usage-unavailable", unavailable: true, connection: row.id, why: [result.reason, result.kind].find((value) => typeof value === "string" && RECORD_REASON_RE.test(value)) ?? "unknown" };
		}
		const checked = await check(job, { attemptId, consumeTrial: trial !== false, onLogin });
		if (!checked.ok) return checked;
		if (checked.omitted) {
			// Another helper's or the job's own retest may just have been claimed: kept, it would hold the next pickup.
			await releaseUnstartedTrial(job, { attemptId }).catch(() => {});
			return takenUpAgain();
		}
		const extra = extraKnown === null ? undefined : checked.managed.find((row) => row.onExtraUsage === true && !extraKnown.includes(row.provider));
		if (extra !== undefined) return { ok: false, managed: true, wait: "subscription-quota", until: now() + 1_000, resetAt: extra.planUntil, connection: extra.connectionId ?? extra.id };
		job = pinLogins(job, checked.managed);
		const snapshots = [];
		let credit = null;
		for (const row of checked.managed) {
			// Issue #1606: nothing of the plan goes with a job on the credit. Its key is read right before its container (plan-credit-start.mjs).
			if (row.onCredit === true) { credit = { provider: row.provider, connectionId: row.connectionId ?? row.id }; continue; }
			const prepared = await auth.prepareSnapshot(row.provider, { login: loginOf(job, row.provider), deadlineAt, signal, renewable });
			if (!prepared.ok) return (await signedOutNow(job, row)) ?? recordRefusal(prepared);
			if (!prepared.snapshot) return { ok: false, managed: true, reason: "auth-binding-changed" };
			// A provider rebound between quota admission and snapshot preparation needs fresh admission. Ordinary
			// access-token refresh may change generation, which the stable binding digest deliberately excludes.
			if (job.auxiliaryModels !== undefined && (!subscriptionBindingDigest(row) || subscriptionBindingDigest({ ...prepared.snapshot, ownerHost: row.ownerHost }) !== subscriptionBindingDigest(row))) return { ok: false, managed: true, reason: "auth-binding-changed" };
			if (job.modelSelectionBinding && (row.provider === job.provider || job.auxiliaryModels === undefined) && subscriptionBindingDigest({ ...prepared.snapshot, ownerHost: row.ownerHost }) !== job.modelSelectionBinding) return { ok: false, managed: true, reason: "auth-binding-changed" };
			const snapshot = { ...prepared.snapshot, ownerHost: row.ownerHost, ...packageRootFor(row.adapter, prepared.snapshot.connectionId) };
			// Issue #1008: `notional: true` for a connection with no paid extra usage (reserve-estimate.mjs
			// `notionalConnection`): the runner then admits its calls without charging the cost cap. Decided here only, so
			// nothing spread above can set it. A connection with paid extra usage gets no marker, and its calls count.
			// The credit is read off the check's row, so the marker is set only when the snapshot was prepared from that
			// very row: its `bindingSignature` hashes the whole connection, credit included, and a credit set between the
			// check and the snapshot changes it. On a mismatch the snapshot simply carries no marker, so every call counts,
			// as it did before issue #1008. REJECTED: refusing as `auth-binding-changed`, the rule auxiliary and random-pool
			// jobs follow above: an ordinary job never compared its binding here, and a policy edit is no reason to refuse
			// it, only a reason not to trust a stale "no paid extra usage".
			delete snapshot.notional;
			delete snapshot.optional;
			// Issue #1847: a lease that only helpers the job may go without use, which ends without ending the job (credential-refresh.mjs).
			if (await onlyOptional(job, row.provider)) snapshot.optional = true;
			if (notionalConnection(row) && typeof row.bindingSignature === "string" && prepared.snapshot.bindingSignature === row.bindingSignature) snapshot.notional = true;
			snapshots.push(snapshot);
		}
		return { ok: true, snapshots, ...(credit === null ? {} : { credit }) };
	}
	/**
	 * Whether each snapshot is still the stored credential, right before the container. The sign-in is not compared: the
	 * check compares the generation itself, which every sign-in raises (`validateSnapshot`), and that is stricter.
	 */
	async function validate(snapshots) {
		for (const snapshot of snapshots) {
			if (!(await auth.validateSnapshot(snapshot))) return false;
			if (!subscriptionRoute(snapshot.provider).native) {
				const staged = packageRootFor(snapshot.adapter, snapshotLogin(snapshot));
				if (!staged || staged.refused || staged.root !== snapshot.root || staged.digest !== snapshot.digest) return false;
			}
		}
		return true;
	}
	/** Of the logins `validate` found changed, the id of the first that needs a person's sign-in now, or null (issue #1605). */
	async function signedOut(snapshots) {
		for (const snapshot of snapshots) if ((await signedOutNow({}, snapshot)) !== null) return snapshotLogin(snapshot);
		return null;
	}
	/**
	 * When the limit of the job's own plan is known to reset, off what is stored of it, or null (issue #1846): for a refusal in words, which
	 * names no time. Of several full windows the last one, since the plan is shut until then.
	 */
	async function knownReset(job, snapshots) {
		const snapshot = snapshots.find((row) => row.provider === job.provider);
		if (!snapshot) return null;
		const status = await quota.read(subscriptionIdentity(snapshot));
		const resets = (status?.windows ?? []).filter((row) => row.state === "exhausted" && row.resetAt > now()).map((row) => row.resetAt);
		return resets.length === 0 ? null : Math.max(...resets);
	}
	/**
	 * Records what a verified refusal says of a connection the attempt ran on, and answers what became of its limit:
	 * - `{ quotaExhausted: true }`: the root's limit is confirmed, which may also grant a random draw another candidate;
	 * - `{ limitStands: true }` (issue #1592): a limit of a connection of this attempt that is confirmed on an auxiliary, or
	 *   that nothing here rules out (another binding by now, a reading that names no state, a refusal that could not be
	 *   recorded). It never grants a draw;
	 * - nothing: no such limit, or a fresh reading that shows room, which makes the refusal a passing throttle.
	 * None of them says whether the job may be started again after its tools ran: since issue #1845 no limit of a
	 * subscription lets it (subscription-limit.mjs `limitOfSubscription`), whatever the plan shows now.
	 * The reading is judged for the models the attempt could call, as admission judges it (`statusForModel`): a week that
	 * counts for another model alone is no limit of this job. The root's own model alone confirms the root's limit.
	 * A read or a write that fails throws, and the caller reads that as not ruled out.
	 */
	async function observe(job, result, snapshots) {
		if (result?.exitAuth !== "verified" || result?.code !== 1 || result?.exitLineCode !== result?.code || result?.aborted === true) return;
		const limited = SUBSCRIPTION_LIMIT_KINDS.includes(result.providerFailure?.kind);
		const stands = limited ? { limitStands: true } : undefined;
		const snapshot = snapshots.find((row) => row.provider === result.providerFailure?.subscriptionProvider);
		if (!snapshot) {
			// A used-up quota the runner read from the provider's words, or from a refusal with no code it knows, names no
			// connection. The root's own last call met it, so it is the root's connection's where the root runs on one.
			return result.providerFailure?.kind === "quota-exhausted" && result.providerFailure.subscriptionProvider === undefined && snapshots.some((row) => row.provider === job.provider) ? stands : undefined;
		}
		const route = job.auxiliaryModels === undefined ? { provider: snapshot.provider, id: job.model } : subscriptionRoutes(job).find((ref) => ref.provider === snapshot.provider);
		if (!route) return stands;
		const model = lookup(route.provider, route.id);
		const bound = await auth.check(snapshot.provider, { login: snapshotLogin(snapshot), model: route.id, api: model?.api, baseUrl: model?.baseUrl });
		// Another connection, sign-in, account, owner, adapter or policy row: its plan says nothing of the one that refused. A
		// token renewed while the job ran is the same sign-in, so everything below reads and writes under it as it is now.
		if (!bound.ok || !bound.managed || !sameBinding(bound, snapshot)) return stands;
		// A route whose quota is its usage read reads it again after a throttle; another records the refusal's code below.
		if (subscriptionRoute(snapshot.provider).quota.usage && limited) {
			await quota.invalidate(subscriptionIdentity(bound), { observedAt: now() });
			const refreshed = await usage(snapshot.connectionId, { signal: AbortSignal.timeout(15_000), expectedBinding: snapshot });
			if (refreshed.kind !== "observation") throw new Error("subscription usage unavailable after throttling");
			if (!refreshed.quota || refreshed.quota.bindingValid === false) return stands;
			const stateFor = (ref) => statusForModel(refreshed.quota, `${ref.provider}/${ref.id}`).state;
			if (snapshot.provider === job.provider && stateFor({ provider: job.provider, id: job.model }) === "exhausted") return { quotaExhausted: true };
			return subscriptionRoutes(job).filter((ref) => ref.provider === snapshot.provider).every((ref) => stateFor(ref) === "available") ? undefined : stands;
		}
		// A generic throttle on a route with no usage read is no limit: such a route's limits all arrive as a used-up quota.
		if (result.providerFailure?.kind !== "quota-exhausted") return;
		if (!result.providerFailure.subscriptionCode) return stands;
		const observation = normalizeSubscriptionQuotaError({ provider: snapshot.provider, code: result.providerFailure.subscriptionCode, status: 429, resetAt: result.providerFailure.resetAt }, { observedAt: now() });
		if (observation) {
			const written = await quota.record(subscriptionIdentity(bound), observation);
			if (written.ok && written.status?.state === "exhausted" && written.status?.bindingValid !== false && (job.auxiliaryModels === undefined || snapshot.provider === job.provider)) return { quotaExhausted: true };
		}
		return stands;
	}
	/**
	 * Issue #960: settles a connection's trial after a verified exit line whose code matches the container's (0, 1 or 2)
	 * and was not aborted, for the attempt holding it (subscription-quota.mjs holds the trial and claim-time guards).
	 * - A rate or quota failure, on any provider (a quota read from prose names none), settles nothing here: `observe`
	 *   records that refusal and the trial with it.
	 * - A metered call on this connection's provider that returned output clears the refusals (`clearTrialEvidence`):
	 *   the provider answered, so the limit is open, whatever ended the run after (an overload later, a policy stop).
	 * - A run that provably never called that provider gives the trial back (`releaseTrial`): it proved nothing about the
	 *   limit. Proof is the rule the dollar settlement trusts (dollar-budget.mjs `modelDollarSettlement`): no ledger on a
	 *   line that counted no calls, or a ledger whose `truncated` is exactly 0, with no `other/other` row that made calls
	 *   (folded overflow and model-less calls land there) and no call in a row of that provider.
	 * - Anything else (calls that returned no output, a ledger that cannot rule the provider out) leaves the trial used,
	 *   and the next retest comes six hours after its claim. Only a row named for that provider counts as its answer,
	 *   never `other/other`.
	 * The usage ledger names calls by provider, not by session, and every call to that provider in the job used this
	 * connection: a provider is either the job's subscription or not (`auth-mixed-billing`). Only a snapshot whose binding
	 * still holds is settled, as `observe` records only for one, and under the sign-in as it is now: a token renewed during
	 * the run left the trial used, so a plan that had just answered stayed shut until its next retest (issue #1592). After
	 * another sign-in nothing is settled: that account answered nothing. Each connection apart; a refused settlement is no
	 * error.
	 */
	async function settleTrial(job, result, snapshots, { attemptId } = {}) {
		if (result?.exitAuth !== "verified" || ![0, 1, 2].includes(result?.code) || result?.exitLineCode !== result?.code || result?.aborted === true || typeof attemptId !== "string") return [];
		if (SUBSCRIPTION_LIMIT_KINDS.includes(result.providerFailure?.kind) || result.tokens?.metered !== true) return [];
		const models = Array.isArray(result.usage?.models) ? result.usage.models : null;
		const settled = [];
		for (const snapshot of snapshots) {
			const rows = models?.filter((row) => row?.provider === snapshot.provider) ?? [];
			const answered = rows.some((row) => row.calls > 0 && row.output > 0);
			const unasked = models === null ? result.tokens.calls === 0 : result.usage.truncated === 0 && !models.some((row) => row?.provider === "other" && row?.model === "other" && row.calls > 0) && !rows.some((row) => row.calls > 0);
			if (!answered && !unasked) continue;
			const route = job.auxiliaryModels === undefined ? { provider: snapshot.provider, id: job.model } : subscriptionRoutes(job).find((ref) => ref.provider === snapshot.provider);
			if (!route) continue;
			const model = lookup(route.provider, route.id);
			const bound = await auth.check(snapshot.provider, { login: snapshotLogin(snapshot), model: route.id, api: model?.api, baseUrl: model?.baseUrl });
			if (!bound.ok || !bound.managed || !sameBinding(bound, snapshot)) continue;
			const identity = subscriptionIdentity(bound);
			const written = answered ? await quota.clearTrialEvidence(identity, { attemptId, observedAt: now() }) : await quota.releaseTrial(identity, { attemptId });
			if (written.ok) settled.push({ provider: snapshot.provider, trial: answered ? "cleared" : "released" });
		}
		return settled;
	}
	/**
	 * Issue #1046: gives back a trial this attempt claimed when the attempt provably never reached the provider, because
	 * its container never started (index.mjs calls this on the runtime's `container-never-started` verdict, the one the
	 * dollar and slot refunds trust) or because it was refused after admission and before any container was asked for.
	 * Without it the claim stood, so the attempt's retry was deferred and every other job on the connection refused until
	 * six hours after the claim: one infrastructure failure at retest time made a six-hour block twelve.
	 *
	 * The login is the job's own (issue #1605): the caller names the one the claim was made on (`prepare`'s `onLogin`), since
	 * the host's default may have moved meanwhile. The rows come from `auth.check`, never from `check(job)`: a preview
	 * refuses while the trial is held, so it would name no connection to release. `releaseTrial` is guarded by the holder (subscription-quota.mjs `heldTrialRefusal`), so a
	 * trial another attempt holds, or none, is a refused no-op and calling this twice is harmless. No binding is compared
	 * as `settleTrial` does: that one records what a run said about the limit, under the account that ran it, while this
	 * only undoes the attempt's own claim, which names its connection's current identity, also after another sign-in. Each connection apart; a refused
	 * release is no error.
	 */
	async function releaseUnstartedTrial(job, { attemptId } = {}) {
		if (typeof attemptId !== "string") return [];
		const released = [];
		const seen = new Set();
		for (const ref of subscriptionRoutes(job)) {
			if (seen.has(ref.provider)) continue;
			seen.add(ref.provider);
			const model = lookup(ref.provider, ref.id);
			const login = loginOf(job, ref.provider);
			let row = await auth.check(ref.provider, { login, model: ref.id, api: model?.api, baseUrl: model?.baseUrl });
			// Issue #1605: a login signed out since the claim is refused here, and still has the account its retest is kept by.
			if (login && SIGN_IN_NEEDED.includes(row?.reason)) row = { ...(await auth.status({ only: login })).find((one) => one.id === login), ok: true, managed: true };
			if (!row?.ok || !row.managed || !row.accountGroup) continue;
			const written = await quota.releaseTrial(subscriptionIdentity(row), { attemptId });
			if (written.ok) released.push({ provider: row.provider, trial: "released" });
		}
		return released;
	}
	/**
	 * Whether what is said of this connection now is said of the login its container was started under: the same sign-in (issue
	 * #1592, auth-connections.mjs `signInIdOf`) of the same connection. No id on either side is a credential of an older
	 * release, taken as the same; an id on one side alone is not. Never the generation, which a renewal raises too.
	 */
	function sameBinding(row, snapshot) {
		return (row.signInId ?? null) === (snapshot.signInId ?? null) && (row.connectionId ?? row.id) === snapshot.connectionId && row.provider === snapshot.provider && row.ownerHost === snapshot.ownerHost && row.accountGroup === snapshot.accountGroup && row.adapter === snapshot.adapter && (row.bindingSignature === undefined || row.bindingSignature === snapshot.bindingSignature);
	}
	/** Reads and records a login's own usage: of any login this host holds, the default or not (issue #1605). */
	async function usage(id, { expectedBinding = null, ...options } = {}) {
		const before = (await auth.status({ only: id })).find((entry) => entry.id === id);
		if (!before?.accountGroup || expectedBinding && !sameBinding(before, expectedBinding)) return { kind: "unavailable", reason: "auth-binding-changed" };
		const version = (await quota.read(subscriptionIdentity(before))).version;
		const result = await auth.usage(id, options);
		if (result.kind !== "observation") return result;
		const row = (await auth.status({ only: id })).find((entry) => entry.id === id);
		if (!row || row.provider !== result.provider || row.ownerHost !== result.ownerHost || row.accountGroup !== result.accountGroup || row.generation !== result.generation || expectedBinding && !sameBinding(row, expectedBinding)) return { kind: "unavailable", reason: "auth-binding-changed" };
		// Issue #1746: a number that is only shown (plan-use.mjs) is handed back and recorded nowhere admission reads.
		const { shown } = subscriptionRoute(row.provider).quota;
		if (shown !== null) {
			const reading = PLAN_USE_NORMALIZERS[shown](result.payload, { observedAt: result.observedAt });
			return { kind: "observation", reason: null, shown: reading, quota: { observedAt: reading.observedAt, fresh: true, state: reading.windows[0]?.state ?? "unknown", windows: reading.windows } };
		}
		const observation = SUBSCRIPTION_QUOTA_NORMALIZERS[subscriptionRoute(row.provider).quota.normalizer](result.payload, { observedAt: result.observedAt });
		let written = await quota.record(subscriptionIdentity(row), observation, { expectedVersion: version });
		// Issue #1172: a write that lost to another write on the record (another usage read on the connection, a trial
		// claim) says nothing of the connection. When the record holds a fresh reading, that one answers and nothing is
		// written: admission asked for a fresh reading, and `check` judges the record, which it reads again. Else the same
		// reading is written ONCE more on the version that won, never with a second fetch, and never over a probe: a probe
		// set during the fetch (a provider's refusal, `observe`) is cleared only by a reading whose fetch started from it,
		// and only the version says so when both carry the same millisecond. Anything else stays unavailable.
		const lost = (answer) => !answer.ok && (answer.reason === "subscription-stale-state" || answer.reason === "subscription-stale-evidence");
		if (lost(written) && written.status?.fresh !== true && written.status?.probeRequired === false && Number.isSafeInteger(written.status.version)) written = await quota.record(subscriptionIdentity(row), observation, { expectedVersion: written.status.version });
		if (lost(written) && written.status?.fresh === true) return { kind: "observation", reason: written.reason, quota: written.status };
		return { kind: written.ok ? "observation" : "unavailable", reason: written.reason ?? null, quota: written.status };
	}
	/**
	 * Issue #1606: the credit of a login this host keeps, as everybody may see it (`view`: amounts, days and closed words, never where its key
	 * is). `null` says that there is none; where nothing can be said there is no field, as from a worker before this one.
	 */
	const creditSaid = async (row) => {
		if (credits === null || row.state === "other-host" || !CREDIT_PROVIDERS.includes(row.provider)) return {};
		const said = await credits.view(row.connectionId ?? row.id);
		return said === undefined ? {} : { credit: said };
	};
	async function status() {
		const rows = await auth.status();
		// Issue #1008: the reserve on each connection this host owns whose route it holds (`quota.reserve`, Claude's), the
		// one host whose reserve holds its jobs. A connection another host owns is held by that host's reserve, which that
		// host publishes.
		const reserved = (row) => quotaReservePercent !== null && subscriptionRoute(row.provider).quota.reserve && row.state !== "other-host";
		const next = typeof auth.next === "function" ? Object.entries(await auth.next()).map(([provider, { logins }]) => [provider, logins]) : [];
		return { state: "ready", partial: false, ...(next.length === 0 ? {} : { next: Object.fromEntries(next) }), connections: await Promise.all(rows.map(async (row) => ({ ...row, ...(row.accountGroup ? { quota: await quota.read(subscriptionIdentity(row)) } : {}), ...(reserved(row) ? { reservePercent: quotaReservePercent } : {}), ...(optionalModels !== null && row.state !== "other-host" ? { optionalModels } : {}), ...(await creditSaid(row)) }))) };
	}
	/**
	 * Issue #888, part 3: a running job's snapshot renewed, its deadline moved to `deadlineAt` (the credential
	 * refreshed first when eligible, or a renewable lease clipped to expiry), an eligibility wait, or null. ONLY the
	 * same connection under the same binding as the snapshot the job started with: a binding changed since (another
	 * account, another adapter) is never handed to a job that started under the old one. A new sign-in on the same
	 * connection is handed on, by `current` too: it is the remedy where a renewal was refused, and a resident always
	 * runs. Another account's has a group of its own where its provider says whose it is, and is not handed on (issue #1756). Where it does not,
	 * nothing here can tell, so `observe` and `settleTrial` compare the sign-in its container was started under (issue #1592). No quota admission and no trial: the job was admitted at
	 * its pickup.
	 */
	async function extend(snapshot, { deadlineAt, signal } = {}) {
		if (!snapshot || typeof snapshot.provider !== "string") return null;
		const prepared = await auth.prepareSnapshot(snapshot.provider, { login: snapshotLogin(snapshot), deadlineAt, signal, renewable: snapshot.renewable === true, extending: true });
		if (!prepared?.ok || !prepared.snapshot) return prepared?.wait === "subscription-auth" ? { wait: true, until: prepared.until } : null;
		const next = prepared.snapshot;
		if (next.provider !== snapshot.provider || next.connectionId !== snapshot.connectionId || next.bindingSignature !== snapshot.bindingSignature || next.adapter !== snapshot.adapter || next.accountGroup !== snapshot.accountGroup) return null;
		if (snapshot.renewable === true && next.deadlineAt === snapshot.deadlineAt && next.generation === snapshot.generation) return { wait: true, until: Math.max(now() + 60_000, next.refreshAt ?? 0) };
		return { ...snapshot, ...next };
	}
	async function current(snapshot, { signal } = {}) {
		if (!snapshot || snapshot.deadlineAt <= now() || typeof auth.readSnapshot !== "function") return null;
		const prepared = await auth.readSnapshot(snapshot.provider, { login: snapshotLogin(snapshot), deadlineAt: snapshot.deadlineAt, signal, renewable: snapshot.renewable === true, extending: true });
		const next = prepared?.snapshot;
		if (!prepared?.ok || !next || next.generation <= snapshot.generation || next.deadlineAt !== snapshot.deadlineAt) return null;
		if (next.provider !== snapshot.provider || next.connectionId !== snapshot.connectionId || next.bindingSignature !== snapshot.bindingSignature || next.adapter !== snapshot.adapter || next.accountGroup !== snapshot.accountGroup) return null;
		return { ...snapshot, ...next };
	}
	/**
	 * Issue #1605: this host's default logins as they are now, for a pickup to hold its job to (`loginsAtPickup`). Null where they
	 * cannot be read: the check that follows then meets the same file and answers why, as it always did.
	 */
	const defaults = async () => { try { return await auth.defaults(); } catch { return null; } };
	return { defaults, check, inspectPolicy, prepare, validate, signedOut, observe, knownReset, settleTrial, releaseUnstartedTrial, usage, status, extend, current, watch: (snapshot, changed) => auth.watch?.(snapshot.connectionId, changed) };
}
