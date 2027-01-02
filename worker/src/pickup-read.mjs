/**
 * What the pickup's model step would answer a job now, as a READ (issue #1325, `REQ-WHAT-APPLIES`): which model it would run
 * on or what would stop it there, its model gates, its provider's key, and what it would then hold in dollars.
 *
 * NO DECISION OF ITS OWN. Every answer is the worker's function, handed facts somebody else read in place of a live store:
 * `pickupModelPrecheck`, `pickupModelRoles` with `makeRoleHolds` and `makeRoleLimited`, `selectRandomModelJob` or
 * `selectFailoverJob`, the subscription runtime's `check`, `pickupModelGates`, `hostCredentialProviders` and
 * `reserveVerdict`, in the order index.mjs and processor.mjs ask them for a new job. REJECTED: the same rules written again
 * over published facts, which this replaced. A copy said a job would start in twelve states the worker refuses or holds it
 * in: a plan beside a key, a list whose first model decides the billing, a role of one model. What is left to this module is
 * that order of calls, and admin/test/applies-worker.test.mjs holds it to the running pickup.
 *
 * NOTHING IS WRITTEN OR CLAIMED. The store answers GETs from the facts. The pool draw records its choice through one script,
 * which is told yes and keeps nothing. A quota admission is a preview, which claims no trial. No endpoint slot is taken.
 *
 * WHAT IS OPEN STAYS OPEN. A pool draws at random, a fleet's hosts differ, a label rule's repository comes with its event and
 * a model server's slots are taken as a run starts. So the step is asked once for each way those can fall
 * (`readModelWorlds`), and `dependsOnOf` names what an answer turns on. A fact that was not read makes its world `unread`,
 * whatever the step would have said without it.
 */
import { withoutHelpers } from "./optional-helpers.mjs";
import { dayKey, monthKey, weekKey } from "./budget.mjs";
import { MODEL_COOLDOWN_MAX_MS, loginCooldownsKey, modelCooldownKey } from "./model-cooldowns.mjs";
import { builtinModel as catalogModel, checkModelsKnown, isTransientOverlayRead, pickupModelGates } from "./model-catalog.mjs";
import { effectiveJobOf } from "./effective-job.mjs";
import { choiceBy } from "./login-limits.mjs";
import { modelsAsked, nextPublished } from "./login-next.mjs";
import { pickPaidLast } from "./what-pays.mjs";
import { resolveModelPool } from "./model-pools.mjs";
import { AGENT_LACKS, jobShortfall, leftForNeeds, poolAgentRoom } from "./agent-needs.mjs";
import { DEFAULT_AGENT, agentAnswerOf, agentOpen } from "./agents.mjs";
import { AGENT_NOT_ALLOWED, agentJobGoesOn, agentOfJob, closedModels, closedOnGoing, linesOf, piAlone } from "./model-agents.mjs";
import { loginOf, loginsAtPickup, withLogins } from "./job-logins.mjs";
import { mainModelEndpoints } from "./model-endpoints.mjs";
import { checkFailoverCandidate, planPaysHere, selectFailoverJob } from "./model-failover.mjs";
import { modelPickedLater, pickupModelPrecheck, pickupModelRoles, roleEntriesFor, roleRefsOf, scopeHasCandidates } from "./model-roles.mjs";
import { selectRandomModelJob } from "./model-selection.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { modelSelectionKey } from "./model-selection-state.mjs";
import { hostCredentialProviders } from "./provider-key.mjs";
import { providerKeyNames } from "./provider-key-names.mjs";
import { publishedCredits } from "./plan-credit-runtime.mjs";
import { billedModelRows, candidateWindowReservation, notionalProvidersOf, paidByCredit, reserveVerdict } from "./reserve-estimate.mjs";
import { makeRoleHolds, makeRoleLimited } from "./role-holds.mjs";
import { modelDollarRows } from "./scoped-limits.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";
import { makeSubscriptionRuntime } from "./subscription-runtime.mjs";
import { publishedConnection, publishedDefaults, publishedSubscriptions } from "./subscription-status.mjs";

/** What an answer can turn on, in the order a page names them. */
export const PICKUP_OPEN = Object.freeze(["repository", "machine", "model", "server"]);
/** The facts a world can miss (`missing`). */
export const PICKUP_FACTS = Object.freeze(["settings", "plans", "usage", "keys", "cooldowns", "windows", "models-file", "agents"]);

class NotRead extends Error {}
const READ_ID = "a read of the pickup";

/** Every model the step may look up a cooldown for: a pool's, in each version its jobs can meet, a list's, and the candidates of the roles in scope. */
export function pickupCooldownRefs(data, { settings = null, modelRoles = {}, modelPools = {}, projects = [null] } = {}) {
	const refs = projects.flatMap((project) => resolveModelPool(data, modelPools, project).data?.modelSelection?.candidates ?? []);
	if (data.fallbackModels !== undefined) refs.push(`${data.provider ?? settings?.provider}/${data.model ?? settings?.model}`, ...data.fallbackModels);
	for (const project of projects) {
		const entries = Object.values(roleEntriesFor(modelRoles, project));
		if (scopeHasCandidates(modelRoles, project)) refs.push(...entries.flatMap(roleRefsOf));
		for (const entry of entries) if (Array.isArray(entry?.fallbackModels)) refs.push(...roleRefsOf(entry), ...entry.fallbackModels);
	}
	return [...new Set(refs.filter((ref) => !ref.includes("/role:")))];
}

/** The step's store over the facts: GETs alone, and the one script a pool draw runs is answered and kept nowhere. */
function storeOf({ now, limits, cooldowns, loginCooldowns, spentOf }, unread) {
	const at = new Date(now);
	const answers = new Map([[modelSelectionKey(READ_ID), () => null]]);
	const cooling = (until) => {
		if (until !== null && !(Number.isSafeInteger(until) && until <= now + 2 * MODEL_COOLDOWN_MAX_MS)) return unread("cooldowns");
		return until === null ? null : JSON.stringify({ kind: "rate-limited", until });
	};
	for (const [ref, until] of cooldowns ?? []) answers.set(modelCooldownKey(ref), () => cooling(until));
	// Issue #1605: a login's own, by its id.
	const byLogin = new Map([...(loginCooldowns ?? [])].map(([ref, rows]) => [loginCooldownsKey(ref), rows]));
	for (const row of modelDollarRows(limits, null)) {
		for (const [window, keyOf] of [["day", dayKey], ["week", weekKey], ["month", monthKey]]) {
			answers.set(keyOf(at, row.keyPrefix), () => {
				const spent = spentOf(row.ref, window);
				return Number.isSafeInteger(spent) ? String(spent) : unread("windows");
			});
		}
	}
	return {
		get: async (key) => (answers.get(key) ?? (() => unread("cooldowns")))(),
		hget: async (key, login) => (byLogin.has(key) ? cooling(byLogin.get(key).get(login) ?? null) : unread("cooldowns")),
		eval: async () => 1,
	};
}

/**
 * The step in ONE world: `at` is `{ host, project, first, agent, slots }`, the machine that takes the job, its project, the pool
 * candidate drawn first (null without a pool), with which of its agents where it has a line for more than one (issue #1843) and whether a model server's slot is free. `data` is a new job's data as its
 * trigger makes it. `facts` are the deployment's:
 *   - `now`, `settings` (effective), `allowedModels`, `modelRoles`, `modelPools` (issue #1683), `limits` (null when unread), `quotaReserve`
 *     (`run.quotaReserve`), `optionalModels` (`run.optionalModels`, null for none, issue #1847), `planCredit` (`run.planCredit`, issue #1606);
 *   - `endpoints`, and `overlay()`, the overlay models.json (a throw is its own answer, as at a pickup);
 *   - `status`, the published subscriptions; `cooldowns`, ref to its end or null, null when unread, for an API key, and
 *     `loginCooldowns`, ref to a map of a login's id to its end (issue #1605); `spentOf(ref, window)`,
 *     a model window's micro-dollars, undefined when unread; `lookup`, the builtin catalog;
 *   - `jobLogins(data, { project })` (issue #1605), the logins the job uses, as the pickup asks for them (index.mjs), null
 *     for each host's default, awaited. Never `data`'s own. `movable` false where no list moves such a job (issue #1778). `jobLimits(data, { project })` (issue #1778) what holds it to some logins,
 *     `{ allowed }` or `{ refused }` (login-limits.mjs `chooseLogins`).
 * `host` is `{ name, venue, credProviders, reservePercent, optionalModels, agentJobs }`, `credProviders` and `agentJobs` (issue #1843, how it stands with each agent that is not pi) null where it says nothing.
 *
 * Answers `{ at, state, ... , left, servers }`: `state` `go` with `job` and `checked`, `holds` with `why` and `until`
 * (and `credit`, why the credit of a full plan does not help, plan-credit.mjs `CREDIT_WHYS`), `refuses` with `reason`, or `unread` with `missing`. `left` is each model the walk passed over with the worker's reason.
 * `usage` is missing where the plan's own reading is the fact that is old. A job that goes on also has `gate` (its model gates' refusal or null), `keyless` (the providers it holds no key for,
 * null where the host does not say), `agent` and `lacks` where another agent than pi runs it, `lacks` what it can't do of what the job asks, and `reserve`: `{ billed, amountMicros, rows }`, the model windows it would hold in. One of its `plans`
 * says `credit: true` where that login's credit would pay, and then it holds in none.
 */
export async function readModelStep(queued, facts, at) {
	// Issue #1683: the shared pool the job names, as it stands and in this world's project, where the pickup asks for it (index.mjs).
	const pooled = resolveModelPool(queued, facts.modelPools ?? {}, at.project);
	const data = pooled.data ?? queued;
	const { now, settings, allowedModels = null, modelRoles = {}, endpoints = [], lookup = catalogModel, status = null, quotaReserve = false, optionalModels = null, planCredit = null } = facts;
	const creditMarked = async () => (typeof planCredit === "boolean" ? planCredit : null);
	const limits = facts.limits ?? [];
	const { host } = at;
	// As the pickup resolves them: the ones it chose, and for every other provider the host's default by its id.
	const own = loginsAtPickup((await facts.jobLogins?.(data, { project: at.project })) ?? null, publishedDefaults(status, host.name));
	// Issue #1778: what its project and its automation hold it to. A choice they do not agree on refuses it, before its model.
	const held = (await facts.jobLimits?.(data, { project: at.project })) ?? {};
	if (held.refused) return { at, state: "refuses", reason: held.refused, left: [], servers: [] };
	// Where a person's list lets a job go on with the next login (login-next.mjs), a new job would.
	const base = settings === null || settings === undefined ? null : effectiveJobOf(data, settings, allowedModels);
	const asks = base === null ? null : modelsAsked(base, { modelRoles, project: at.project });
	const nextOf = (part) => nextPublished({ logins: own, allowed: held.allowed, ...choiceBy(held.prefer), status, host: host.name, base, asked: asks, part, now: () => now, lookup, reserveGranted: async () => quotaReserve, creditMarked,
		cools: async (refs, id) => refs.every((ref) => (facts.loginCooldowns?.get?.(ref)?.get?.(id) ?? 0) > now) });
	// One that goes on with a pull request's conversation is moved by no list (`mayTakeNext`), which its trigger says and its data here does not.
	const { logins, how } = at.moved !== undefined ? { logins: at.moved, how: at.how ?? {} } : base === null || facts.movable === false ? { logins: own, how: choiceBy(held.prefer).how } : await nextOf(false);
	const missing = new Set();
	const left = new Map();
	const servers = new Set();
	let drawnFrom = null;
	const unread = (what) => {
		missing.add(what);
		throw new NotRead(what);
	};
	const answer = (fields) => (missing.size > 0 ? { at, state: "unread", missing: [...missing], left: [...left.values()], servers: [...servers] } : { at, ...fields, left: [...left.values()], servers: [...servers] });
	if (settings === null || settings === undefined) return { at, state: "unread", missing: ["settings"], left: [], servers: [] };
	const overlay = () => {
		try {
			return facts.overlay?.() ?? null;
		} catch (error) {
			if (unusable(error)) throw error;
			return unread("models-file");
		}
	};
	const clock = () => now;
	const log = (event, fields) => {
		// Issue #1843: an agent that can't start here leaves its lines out, and a model with no other line is passed over for it.
		if (event === "model_agent_skipped") for (const ref of drawnFrom?.modelSelection?.candidates ?? []) if (!left.has(ref) && linesOf(drawnFrom.modelSelection, ref, { job: drawnFrom, choice: facts.modelAgents ?? {} }).every((line) => line.agent === fields.agent)) left.set(ref, { ref, reason: fields.reason, freeAt: null });
		if (event === "model_candidate_skipped" && typeof fields?.model === "string" && !left.has(fields.model)) left.set(fields.model, { ref: fields.model, reason: fields.reason, freeAt: null });
	};
	try {
		const redis = storeOf({ ...facts, limits }, unread);
		const published = publishedSubscriptions(status, host.name, { now: clock, unread });
		const runtime = makeSubscriptionRuntime({
			...published, credits: publishedCredits({ viewOf: (id) => status?.connections?.find((row) => row.id === id && row.ownerHost === host.name)?.credit ?? null, marked: creditMarked }), now: clock, lookup, defaultBackend: host.venue ?? "local", quotaReservePercent: host.reservePercent ?? null, reserveGranted: async () => quotaReserve, optionalModels: host.optionalModels ?? null, optionalNamed: async () => optionalModels,
			// A connected row's adapter is the verified one its host loaded (auth-connections.mjs `safe`).
			packageRootFor: () => ({ root: "published" }),
		});
		// Issue #1843: another agent than pi brings its own sign-in and its own limits, and its machine says how it stands with it. pi's login or key is nothing to it.
		const isOthers = (j) => j.agent !== undefined && j.agent !== DEFAULT_AGENT && agentOpen(j.agent);
		const agentRoom = (j) => agentAnswerOf(host.agentJobs, j.agent, j.backend ?? host.venue ?? "local", { image: j.image !== undefined && j.image !== null }) ?? unread("agents");
		const subscriptionCheck = (candidate) => (isOthers(candidate) ? agentRoom(candidate) : runtime.check(candidate));
		// The key gate's answer for one provider: null where the host does not say which it holds.
		const keyHeld = async (job) => {
			const checked = await published.auth.check(job.provider, { login: loginOf(job, job.provider) });
			if (checked.managed) return checked.ok;
			const own = hostCredentialProviders({ provider: job.provider, secrets: job.secrets, secretFiles: job.secretFiles }, { candidatesOf: providerKeyNames });
			return own.length === 0 || (Array.isArray(host.credProviders) ? host.credProviders.includes(job.provider) : null);
		};
		const credential = async (job) => ({ ok: (await keyHeld(job)) ?? unread("keys") });

		// A pick looks at each model's dollar window, so a limits file that was not read leaves it open.
		const needLimits = () => (facts.limits === null ? unread("windows") : undefined);
		const precheck = pickupModelPrecheck(data);
		if (precheck.refused) return answer({ state: "refuses", reason: precheck.refused });
		if (pooled.refused) return answer({ state: "refuses", reason: pooled.refused });
		if (scopeHasCandidates(modelRoles, at.project)) needLimits();
		const roles = await pickupModelRoles(data, {
			settings, allowedModels, readRoles: () => modelRoles, project: at.project, log,
			holds: makeRoleHolds({ job: withLogins(base === null ? data : { ...data, maxCostMicros: base.maxCostMicros, ...(base.models === undefined ? {} : { models: base.models }) }, logins, { payers: {} }), models: overlay, endpoints, credential, subscriptionCheck, lookup }),
			limited: makeRoleLimited({ redis, limits, now: clock, logins, endpoints, overlay, builtinModel: lookup }),
		});
		if (roles.refused) return answer({ state: "refuses", reason: roles.refused });
		let job = withLogins(roles.job, logins, { payers: {} });
		// Issue #1778: the agent comes with the model, and one whose jobs do not run refuses first (index.mjs).
		const listed = job.modelSelection === undefined ? [`${job.provider}/${job.model}`, ...(job.fallbackModels ?? [])] : [], goesOn = agentJobGoesOn(data), closed = goesOn && listed.length > 0 ? await closedOnGoing(job, listed, { choice: facts.modelAgents ?? {}, ...(data.agent === undefined ? { allowed: piAlone } : {}), onPlan: subscriptionCheck ? planPaysHere(job, subscriptionCheck) : null }) : closedModels(job, listed, { choice: facts.modelAgents ?? {} });
		if (listed.length > 0 && closed.length === listed.length) return answer({ state: "refuses", reason: AGENT_NOT_ALLOWED });
		const agentOf = (ref) => { const own = agentOfJob(job, splitModelEntry(ref)?.provider, { choice: goesOn ? {} : facts.modelAgents ?? {} }); return own === DEFAULT_AGENT && data.agent === undefined ? undefined : own; };
		if (listed.length === 1 && (isOthers({ agent: agentOf(listed[0]) }) || isOthers(job))) job = { ...job, agent: agentOf(listed[0]) };
		if (modelPickedLater(job)) {
			needLimits();
			const models = overlay();
			const random = job.modelSelection !== undefined;
			// The candidate this world draws first, and then the others in their own order: an unweighted shuffle that swaps
			// nothing, and a weighted one that always takes the first left.
			const asked = random ? { ...job, modelSelection: { ...job.modelSelection, candidates: [at.first, ...job.modelSelection.candidates.filter((ref) => ref !== at.first)], ...(at.agent === undefined ? {} : { agents: { ...job.modelSelection.agents, [at.first]: { [at.agent]: job.modelSelection.agents[at.first][at.agent], ...job.modelSelection.agents[at.first] } } }) } } : job;
			drawnFrom = asked;
			const leftOut = leftForNeeds(job, { choice: facts.modelAgents ?? {}, packages: facts.packages === true, agentOf });
			const picked = await pickPaidLast((subscriptionCheck) => (random ? selectRandomModelJob : selectFailoverJob)(asked, {
				redis, id: READ_ID, models, limits, now: clock, log, subscriptionCheck,
				...(random ? { agentChoice: facts.modelAgents ?? {}, goesOn, agentRoom: poolAgentRoom(leftOut, agentRoom) } : { closed, agentOf }), randomInt: job.modelSelection?.weights === undefined && job.modelSelection?.agents === undefined ? (n) => n - 1 : () => 0,
				subscriptionPolicyCheck: (candidate) => runtime.inspectPolicy(candidate),
				reservationFor: (candidate, checked = null) => isOthers(candidate) ? 0 : candidateWindowReservation(candidate, checked, { modelEndpoints: { endpoints, models, set: [] }, builtinModel: lookup }),
				checkCandidate: async (candidate) => isOthers(candidate) ? (leftOut(candidate) ? AGENT_LACKS : null) : checkFailoverCandidate(candidate, { models, endpoints, credential, lookup }),
				acquireEndpoints: async (candidate) => {
					const set = mainModelEndpoints({ models, job: candidate, endpoints });
					for (const endpoint of set) servers.add(endpoint.id);
					return set.length === 0 || at.slots !== false;
				},
			}), subscriptionCheck);
			for (const { ref, freeAt } of picked.models ?? []) if (left.has(ref)) left.get(ref).freeAt = freeAt;
			if (picked.refused) return answer({ state: "refuses", reason: picked.refused });
			if (picked.wait) return answer({ state: "holds", why: picked.wait, until: soonest([picked.resetAt, ...(picked.models ?? []).map((m) => m.freeAt)], now) });
			job = picked.job;
		} else if (endpoints.length > 0) for (const endpoint of mainModelEndpoints({ models: overlay(), job, endpoints })) servers.add(endpoint.id);

		const ref = `${job.provider}/${job.model}`;
		const checked = await subscriptionCheck(job);
		if (!checked.ok) {
			const until = checked.wait ? soonest([checked.status?.until, checked.resetAt], now) : null;
			left.set(ref, { ref, reason: checked.wait ?? checked.reason, freeAt: until });
			return answer(checked.wait ? { state: "holds", why: checked.wait, until, ...(checked.credit === undefined ? {} : { credit: checked.credit }) } : { state: "refuses", reason: checked.reason });
		}
		// Issue #1847: the helpers it would start without, which everything from here on no longer counts.
		job = withoutHelpers(job, checked.omitted);
		// Before paid extra usage a next login with room for a model that is full here has the job (login-next.mjs `beforePaid`).
		if (base !== null && at.moved === undefined && facts.movable !== false && (checked.managed ?? []).some((row) => row.onExtraUsage === true)) {
			const moved = await nextOf(true);
			if (moved.logins !== own) { const got = await readModelStep(queued, facts, { ...at, moved: moved.logins, how: moved.how }); return { ...got, at }; }
		}
		const others = isOthers(job);
		const gates = await pickupModelGates(job, { checkModelsKnown: (refs) => checkModelsKnown(refs, { readOverlay: overlay }) });
		if (gates.unavailable) return unread("models-file");
		// Asked of the chosen model alone, so a host that says nothing of its keys leaves this one answer open and no other.
		let keyless = [];
		for (const provider of others ? [] : hostCredentialProviders(job, { candidatesOf: providerKeyNames })) {
			const held = await keyHeld({ ...job, provider });
			if (held === null) { keyless = null; break; }
			if (!held) keyless.push(provider);
		}
		// A plan whose use was last read too long ago, or never, is read again before its container starts (the runtime's
		// `prepare`), and that reading may hold the job or refuse it. Its model gates and its key are asked before it, so what
		// they refuse stays certain.
		const reread = (Array.isArray(checked.managed) ? checked.managed : []).filter((row) => row.needsUsage === true);
		if (reread.length > 0 && !gates.refused && !(keyless?.length > 0)) return unread("usage");
		const notional = notionalProvidersOf(checked);
		const onCredit = paidByCredit(checked);
		const lacks = others ? jobShortfall(job, { packages: facts.packages === true }) : [];
		const billed = !others && !onCredit && reserveVerdict(job, { notional, modelEndpoints: { endpoints, models: endpoints.length > 0 ? overlay() : null }, builtinModel: lookup }).reserve === "cap";
		return answer({
			state: "go", job, ref, ...(checked.omitted ? { omitted: checked.omitted } : {}), plans: (Array.isArray(checked.managed) ? checked.managed : []).map((row) => ({ id: row.connectionId, provider: row.provider, ...(row.onCredit === true ? { credit: true } : {}), ...(how[row.provider] === undefined ? {} : { how: how[row.provider] }) })),
			...(others ? { agent: job.agent, lacks: lacks.map(({ guarantee, from }) => ({ guarantee, from })) } : {}),
			gate: gates.refused ? { reason: gates.refused, why: gates.why ?? null } : null, keyless,
			reserve: { billed, amountMicros: job.maxCostMicros ?? null, rows: onCredit || others ? [] : billedModelRows(modelDollarRows(limits, job.models ?? null), notional) },
		});
	} catch (error) {
		if (missing.size > 0) return answer({});
		// An overlay pi could not load leaves nothing to choose from: the pickup's own answer to it (index.mjs).
		if (unusable(error)) return answer({ state: "refuses", reason: data.modelSelection ? "model-selection-no-candidate" : "model-failover-no-candidate" });
		throw error;
	}
}

/** The overlay errors no second read changes, as the pickup tells them from a moment's (index.mjs). */
const unusable = (error) => Boolean(error?.piDispatchConfig || error?.overlayLink || error?.overlayNotAFile || (typeof error?.code === "string" && !isTransientOverlayRead(error.code)));

const soonest = (times, now) => {
	const known = times.filter((ms) => Number.isSafeInteger(ms) && ms > now);
	return known.length === 0 ? null : Math.min(...known);
};

/** Hosts that answer the step alike, each once, with every name it stands for: a fleet is mostly one set of facts. */
function situationsOf(hosts, status, logins) {
	const byFacts = new Map();
	for (const host of hosts) {
		const plans = SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => {
			const row = publishedConnection(status, host.name, provider, { login: loginOf({ logins }, provider) });
			return row === null ? null : [row.managed, row.ok, row.reason ?? null, row.connectionId ?? null];
		});
		const key = JSON.stringify([host.venue ?? null, host.credProviders ?? null, host.reservePercent ?? null, host.optionalModels ?? null, plans, ...(host.agentJobs === undefined ? [] : [host.agentJobs])]);
		if (byFacts.has(key)) byFacts.get(key).names.push(host.name);
		else byFacts.set(key, { ...host, names: [host.name] });
	}
	return [...byFacts.values()];
}

/**
 * The step in every world that is still open: `hosts` that may take the job, the `projects` its repository may be in (null
 * for none), each candidate of its pool drawn first, and a model server full or not. A full model server's wait is left out,
 * since it is asked when a run starts. `handedOver` leaves out a second answer.
 */
export async function readModelWorlds(data, facts, { hosts, projects = [null] }) {
	const worlds = [];
	for (const project of projects) {
		for (const host of situationsOf(hosts, facts.status, (await facts.jobLogins?.(data, { project })) ?? null)) {
			const pool = resolveModelPool(data, facts.modelPools ?? {}, project).data?.modelSelection;
			for (const first of pool?.candidates ?? [null]) {
				const lines = first === null ? [] : linesOf(pool, first, { job: data, choice: facts.modelAgents ?? {} });
				for (const { agent } of lines.length > 1 ? lines : [{}]) {
					const at = { project, host, first, ...(agent === undefined ? {} : { agent }) };
					const free = await readModelStep(data, facts, { ...at, slots: true });
					worlds.push(free);
					if (free.servers.length === 0) continue;
					const full = await readModelStep(data, facts, { ...at, slots: false });
					if (full.why !== "endpoint") worlds.push(full);
				}
			}
		}
	}
	return worlds;
}

/**
 * The worlds less those of a machine that hands the job to its plan's owner while another machine answers otherwise: what the
 * models themselves allow. Whether the machine that is left can run the job is asked of that machine, never of these.
 */
export function handedOver(worlds) {
	const same = (a, b) => a.at.project === b.at.project && drawnAt(a.at) === drawnAt(b.at) && a.at.slots === b.at.slots;
	return worlds.filter((world) => world.why !== "subscription-owner" || !worlds.some((other) => same(world, other) && other.why !== "subscription-owner"));
}

/** What a pool gave first in a world: the model, and its agent where the pool shares it between two. */
export const drawnAt = (at) => (at.agent === undefined ? at.first : `${at.first} ${at.agent}`);

/** Which of `PICKUP_OPEN` an answer turns on: two worlds that differ in it alone and that `answerOf` tells apart. */
export function dependsOnOf(worlds, answerOf) {
	const axes = { repository: (at) => at.project, machine: (at) => at.host.name, model: drawnAt, server: (at) => at.slots };
	return PICKUP_OPEN.filter((open) => {
		const others = PICKUP_OPEN.filter((other) => other !== open).map((other) => axes[other]);
		const said = new Map();
		return worlds.some((world) => {
			const rest = JSON.stringify(others.map((axis) => axis(world.at)));
			const answer = JSON.stringify(answerOf(world));
			if (said.has(rest) && said.get(rest) !== answer) return true;
			said.set(rest, answer);
			return false;
		});
	});
}
