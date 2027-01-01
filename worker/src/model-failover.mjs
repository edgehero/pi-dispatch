import { resolveBackendName } from "./backend-registry.mjs";
import { MODEL_WHY, providerFailureOf } from "./model-failover-protocol.mjs";
import { failoverListUsable, modelListProblem, modelOnList, splitModelEntry } from "./model-ref.mjs";
import { DEFAULT_AGENT } from "./agents.mjs";
import { AGENT_NOT_ALLOWED, onlyPlanPays } from "./model-agents.mjs";
import { modelDollarRows } from "./scoped-limits.mjs";
import { dayKey, weekKey, monthKey } from "./budget.mjs";
import { dollarWindowFits } from "./dollar-budget.mjs";
import { builtinModel, checkModelsKnown } from "./model-catalog.mjs";
import { egressRefusalFor } from "./egress-allowlist.mjs";
import { LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH } from "./private-store-boundary.mjs";

export { MODEL_WHY, PROVIDER_FAILURE_KINDS, providerFailureOf } from "./model-failover-protocol.mjs";

export function failoverEgressRequired(job, { egress = false, defaultBackend = "local" } = {}) {
	return egress || ["openshell", "openshell-bind"].includes(resolveBackendName(job, defaultBackend));
}

import { MODEL_COOLDOWN_MAX_MS, MODEL_RECHECK_MS, loginCooldownsKey, modelCooldownKey, readModelCooldown, readModelCooldowns } from "./model-cooldowns.mjs";
import { heldLogin, pinLogins } from "./job-logins.mjs";
import { paidByCredit } from "./reserve-estimate.mjs";
import { FAILOVER_PRICED_APIS, failoverModelView, failoverPriceEligible } from "./model-status.mjs";
export { MODEL_COOLDOWN_MAX_MS, MODEL_RECHECK_MS, modelCooldownKey, readModelCooldown, readModelCooldowns };
export { FAILOVER_PRICED_APIS, failoverModelView };
// The key and its life live in model-attempts.mjs (issue #812); re-exported, so an import of it from here keeps working.
import { modelAttemptKey } from "./model-attempts.mjs";
export { modelAttemptKey };

/** A login's: the later end wins as for a key, what has passed is taken out, and the hash lives as long as its last field. */
const LOGIN_COOLDOWN_LUA = `local at = tonumber(ARGV[5]); for _, id in ipairs(redis.call('HKEYS', KEYS[1])) do local ok, row = pcall(cjson.decode, redis.call('HGET', KEYS[1], id)); if ok and type(row) == 'table' and type(row['until']) == 'number' then if id == ARGV[4] and row['until'] > tonumber(ARGV[1]) then return 0 end; if row['until'] <= at then redis.call('HDEL', KEYS[1], id) end end end; redis.call('HSET', KEYS[1], ARGV[4], ARGV[2]); if redis.call('PTTL', KEYS[1]) < tonumber(ARGV[3]) then redis.call('PEXPIRE', KEYS[1], ARGV[3]) end; return 1`;

/** Say that the provider refused `ref` for the payer: `login` the id of the login the call ran on, null for an API key (issue #1605). */
export async function markModelCooldown(redis, ref, failure, { now = () => Date.now(), login = null } = {}) {
	const signal = providerFailureOf(failure);
	if (!signal || signal.kind === "context-overflow") return null;
	const at = now();
	const delay = signal.resetAt === undefined ? (signal.kind === "quota-exhausted" ? MODEL_COOLDOWN_MAX_MS : MODEL_RECHECK_MS) : Math.max(1000, signal.resetAt - at);
	const ttl = Math.min(MODEL_COOLDOWN_MAX_MS, delay);
	const row = { kind: signal.kind, until: at + ttl };
	if (login !== null) {
		await redis.eval(LOGIN_COOLDOWN_LUA, 1, loginCooldownsKey(ref), row.until, JSON.stringify(row), ttl, login, at);
		return { ref, ...row, login };
	}
	// Concurrent observations must never shorten an already published provider reset. One atomic script also
	// prevents two workers from both reading an old reset and then overwriting the longer one in reverse order.
	await redis.eval(`local old = redis.call('GET', KEYS[1]); if old then local ok, row = pcall(cjson.decode, old); if ok and type(row['until']) == 'number' and row['until'] > tonumber(ARGV[1]) then return 0 end end; redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3]); return 1`, 1, modelCooldownKey(ref), row.until, JSON.stringify(row), ttl);
	return { ref, ...row };
}

export async function readModelAttempt(redis, id) {
	const raw = await redis.get(modelAttemptKey(id));
	if (raw === null || raw === undefined) return null;
	let row;
	try { row = JSON.parse(raw); } catch { throw new Error("invalid model attempt"); }
	if (!splitModelEntry(row?.ref) || typeof row.safe !== "boolean" || (row.safe && !providerFailureOf(row.failure))) throw new Error("invalid model attempt");
	return { ref: row.ref, safe: row.safe && providerFailureOf(row.failure) !== null, failure: providerFailureOf(row.failure), ...(MODEL_WHY.includes(row.modelWhy) ? { modelWhy: row.modelWhy } : {}), ...(row.onPlan === true ? { onPlan: true } : {}), ...(typeof row.worked === "boolean" ? { worked: row.worked } : {}) };
}

/**
 * `onPlan` (issue #1869): a plan was to pay for this try, whichever model of its list it took, so no later try of the job is a key's. `worked`: a container of this job, in this try or one before it,
 * may have done some of the work. It is written as that container is asked for and taken back where none started or the try surely did nothing, so a try that fails before its model is looked at loses nothing of it.
 * `false` is a word too: no container of this job did any. A mark of a release before this one has none, and is judged by the record of its try.
 * A pool's job has it too, for its next draw, and so has one of a single model that another agent can run, for who had its work.
 */
export async function writeModelAttempt(redis, id, { ref, safe = false, failure = null, modelWhy = null, onPlan = false, worked = false }) {
	if (!splitModelEntry(ref)) throw new Error("invalid model attempt ref");
	await redis.set(modelAttemptKey(id), JSON.stringify({ ref, safe: safe === true, failure: providerFailureOf(failure), ...(MODEL_WHY.includes(modelWhy) ? { modelWhy } : {}), ...(onPlan === true ? { onPlan: true } : {}), worked: worked === true }));
}

export async function checkFailoverCandidate(job, { models = null, endpoints = [], credential, egress = false, allowlist = [], siteOpen = null, lookup = builtinModel } = {}) {
	// The second ref makes the existing declared-provider-fallback check enforce this attempt's singleton too.
	const known = checkModelsKnown([{ provider: job.provider, id: job.model, main: true }, { provider: job.provider, id: job.model }], { readOverlay: () => models });
	if (known.unavailable) throw new Error("model catalog unavailable");
	if (known.unknown) return "model-unknown";
	if (known.fallbackUnlisted) return "model-not-allowed";
	const view = failoverModelView(`${job.provider}/${job.model}`, { models, lookup });
	if (!failoverPriceEligible(view)) return "model-unpriced";
	if (credential) {
		const checked = await credential(job, { modelEndpoints: { models, endpoints } });
		if (checked.unavailable) throw new Error("provider credential unavailable");
		if (!checked.ok) return "provider-unconfigured";
	}
	if (egress && egressRefusalFor(view.baseUrl, { allowlist, endpoints, siteOpen }) !== null) return "model-host-unlisted";
	return null;
}

export async function modelWindowHasRoom(redis, ref, job, limits, at) {
	if (job.maxCostMicros === 0) return true;
	for (const row of modelDollarRows(limits, [ref])) {
		// reserveDollars remains the atomic authority. This read chooses a candidate without acquiring money;
		// its later reservation may lose a race, which must refuse rather than run with an uncovered window.
		if (!Number.isSafeInteger(job.maxCostMicros)) return false;
		for (const [window, key] of [["day", dayKey(new Date(at), row.keyPrefix)], ["week", weekKey(new Date(at), row.keyPrefix)], ["month", monthKey(new Date(at), row.keyPrefix)]]) {
			const cap = row.caps?.[window];
			if (cap === null || cap === undefined) continue;
			const raw = await redis.get(key);
			const spent = raw === null || raw === undefined ? 0 : Number(raw);
			if (!Number.isSafeInteger(spent) || spent < 0) throw new Error("invalid model window");
			if (!dollarWindowFits(spent + job.maxCostMicros, cap)) return false;
		}
	}
	return true;
}

/** The payer whose cooldown holds a candidate: its login's credit where `checked` let it start on that (issue #1606), else its login or key. */
export const payerCooled = (candidate, checked) => heldLogin(paidByCredit(checked) ? pinLogins(candidate, checked.managed) : candidate, candidate.provider);

const planned = (got) => Boolean(got?.rootManaged ?? (got?.managed === true || Array.isArray(got?.managed) && got.managed.length > 0));
/** Whether a plan pays for a model of a job here, as `check` (the subscription runtime's) has it. */
export const planPaysHere = (job, check) => async (ref) => {
	const { provider, model } = splitModelEntry(ref), got = await check({ ...job, provider, model, models: [...new Set([ref, ...(job.auxiliaryModels ?? [])])] });
	const pays = planned(got);
	// A login that can't be read just now still says that a plan pays. One that says nothing is no proof of a key.
	if (got.unavailable && !pays) throw new Error("subscription state unavailable");
	return pays;
};

/** How long a list waits for another of its models before the plan that refused the job has its turn again. */
const TURN_AFTER_MS = 60 * 60_000;

/** Only opt-in jobs enter here. Every candidate keeps its root and declared auxiliaries beneath the reviewed ceiling. */
export async function selectFailoverJob(job, { limitAgain = null, planLeft = true, ...parts } = {}) {
	const got = await walkList(job, parts, limitAgain, planLeft);
	// Issue #1869: its try started no container, and no plan pays for any model of its list since. Nothing was billed to one, so it follows the file as a new job does.
	if (got.noPlanLeft) return selectFailoverJob(job, { ...parts, limitAgain, planLeft: false });
	// Issue #1843: a plan that was full as the last try began has room again, and no other model of the list may take the job over. It is that plan's turn once more.
	return got.again === undefined ? got : selectFailoverJob(job, { ...parts, planLeft, limitAgain: got.again });
}
async function walkList(job, { redis, id, closed = [], agentOf = () => undefined, goesOnPlan = false, retry = false, recoveryModel = null, retryNeverStarted = false, retryIdle = retryNeverStarted, models = null, limits = [], now = () => Date.now(), checkCandidate, subscriptionCheck = null, reservationFor = (candidate) => candidate.maxCostMicros, acquireEndpoints = async () => true, modelView = (ref) => failoverModelView(ref, { models }), log = () => {} }, limitAgain, planLeft) {
	if (!failoverListUsable(job)) return { refused: "model-failover-no-candidate" };
	const primary = `${job.provider}/${job.model}`;
	const previous = retry ? await readModelAttempt(redis, id) : null;
	if (retry && !previous && !retryNeverStarted && !recoveryModel) return { refused: "model-failover-no-candidate" };
	const primaryAuth = subscriptionCheck ? await subscriptionCheck({ ...job, agent: agentOf(primary), models: [...new Set([primary, ...(job.auxiliaryModels ?? [])])] }) : null;
	// Changing models cannot make a local mount stop exposing the host's refresh store.
	if (primaryAuth?.reason === LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH) return { refused: LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH };
	// Issue #1869: a first model that is closed was given to another agent, and a plan is all that pays for those. So none of the others is a key's, also where the job goes on after an answer
	// or an approval and its work is pi's (`closedOnGoing`). Nor where that work was kept to its plans before the answer (`goesOnPlan`) and the first model is one that no key can pay for: it was given back to pi since, without a login.
	let subscriptionPrimary = planned(primaryAuth) || closed.includes(primary) || goesOnPlan && onlyPlanPays(job.provider);
	// Issue #1869: a job whose last try a plan was to pay for stays on a plan, also where somebody changed since what runs or pays for its first model. Who pays for that one now says nothing of it.
	const toPlan = planLeft && previous?.onPlan === true && !subscriptionPrimary;
	if (toPlan) subscriptionPrimary = true;
	// What a try of this job may have done, by its mark. One that an older worker wrote has no word of it, and the record of the last try knows nothing of the one before: what it says is written down here.
	const worked = previous !== null && (previous.worked ?? (previous.safe !== true && !retryIdle)), idle = !worked && (retryIdle || previous?.worked === false && previous.safe !== true);
	if (worked && previous.worked !== true) await writeModelAttempt(redis, id, { ...previous, worked });
	// Issue #1778: a retry of a job of which no container started (`idle`) is not held to a model that is in `closed` now, and takes the list's next. One of which nobody knows what it did stays on its model,
	// and is refused where that is closed: another model would do its work a second time, also where the last try did nothing and one before it may have (issue #1869). Nor is one held to a model that is a
	// key's since, where a plan was to pay.
	const at = previous?.ref ?? primary, locked = recoveryModel ?? (retry && (worked || previous?.safe !== true) && !(idle && (toPlan || closed.includes(at))) ? at : null);
	const needsLarger = !locked && previous?.failure?.kind === "context-overflow";
	const largerThan = needsLarger ? modelView(previous.ref)?.contextWindow : null;
	let why = previous?.failure?.kind === "context-overflow" ? "fallback-context" : "fallback-unavailable";
	let wait = null, again = null;
	let connection = null;
	let credit;
	// The earliest known reset among the candidates a subscription wait blocked (an exhausted window's, or the quota
	// reserve's holding windows', issue #1008), carried to the defer record as the random pool's `waiting` carries it.
	// An alternative with no known reset may clear sooner, but cannot erase another's observed one.
	const resets = [];
	// Issue #1298: what held each candidate the walk looked at, `{ ref, blocker, freeAt }`, for the wait's record.
	const states = [];
	// Issue #1778: whether a model that is open was left out for anything but its billing.
	let otherWhy = false;
	// Issue #1843: whether another model of the list can go within the hour. The plan that refused this job may do so again though its numbers say that it has room, for they run behind, and each of those starts is a try.
	let soon = false;
	const held = (ref, blocker, freeAt = null) => { if (blocker === "endpoint" || Number.isSafeInteger(freeAt) && freeAt - now() <= TURN_AFTER_MS) soon = true; if (splitModelEntry(ref)) states.push({ ref, blocker, freeAt: Number.isSafeInteger(freeAt) ? freeAt : null }); };
	// Whether a plan pays for a model of the list, and whether one was left out because a key does.
	let plans = false, keyLeft = false;
	for (const ref of [...new Set(locked ? [locked] : [primary, ...job.fallbackModels])]) {
		const split = splitModelEntry(ref);
		// Issue #1778: `closed` are the models whose agent takes no jobs. Nothing of theirs is waited for, their login included. They keep their billing: a list that begins on a
		// plan does not go on to a key because its first model was given to another agent (`primaryAuth`).
		if (closed.includes(ref)) { held(ref, "unavailable"); log("model_candidate_skipped", { model: split ? ref : null, reason: AGENT_NOT_ALLOWED }); continue; }
		if (!split || !modelOnList(job.models, split.provider, split.model)) { held(ref, "unavailable"); log("model_candidate_skipped", { model: split ? ref : null, reason: "model-not-allowed" }); continue; }
		// Issue #1843: the agent of this very model, which is the one that is asked whether it has room. pi's is named by nothing.
		const { agent: _agent, ...plain } = job, agent = agentOf(ref);
		const candidate = { ...plain, ...(agent === undefined ? {} : { agent }), provider: split.provider, model: split.model, models: [...new Set([ref, ...(job.auxiliaryModels ?? [])])] };
		// The candidate's own subscription check, handed to `reservationFor` (issue #1008): null without one.
		let checked = null;
		if (subscriptionCheck || toPlan) {
			// A machine with no login and no other agent has keys alone.
			const subscription = subscriptionCheck ? await subscriptionCheck(candidate) : { ok: true, managed: false };
			checked = subscription;
			if (subscription.unavailable) throw new Error("subscription state unavailable");
			if (ref === primary && planned(subscription)) subscriptionPrimary = true;
			if (planned(subscription)) plans = true;
			if (subscriptionPrimary && !planned(subscription)) {
				keyLeft = true;
				held(ref, "other-class");
				log("model_candidate_skipped", { model: ref, reason: "auth-mixed-billing" });
				continue;
			}
			otherWhy = true;
			if (!subscription.ok) {
				const known = subscription.wait ? subscription.status?.until ?? subscription.resetAt : null;
				if (Number.isSafeInteger(known) && known > now()) resets.push(known);
				// Issue #1298: the connection of the subscription whose check names the wait, for the record.
				if (subscription.wait && wait === null) { connection = subscription.connection ?? null; credit = subscription.credit; }
				if (subscription.wait) wait ??= subscription.wait;
				held(ref, subscription.wait ?? "unavailable", subscription.wait ? known : null);
				log("model_candidate_skipped", { model: ref, reason: subscription.wait ?? subscription.reason ?? "auth-unavailable" });
				continue;
			}
		}
		const bad = await checkCandidate(candidate);
		if (bad) { held(ref, "unavailable"); log("model_candidate_skipped", { model: ref, reason: bad }); continue; }
		if (needsLarger && (!Number.isFinite(largerThan) || !(modelView(ref)?.contextWindow > largerThan))) { held(ref, "unavailable"); log("model_candidate_skipped", { model: ref, reason: "context-too-small" }); continue; }
		if (!locked) {
			// Issue #1843: what a provider told pi says nothing of another agent's plan, which its own door has asked for.
			const cooldown = agent === undefined || agent === DEFAULT_AGENT ? await readModelCooldown(redis, ref, { now, login: payerCooled(candidate, checked) }) : null;
			const failedHere = previous?.safe === true && previous.ref === ref && previous.failure?.kind !== "context-overflow" && ref !== limitAgain;
			// Its turn comes again once its plan has room, which a cooldown with no time of the provider's own may say later than the plan does.
			const turns = failedHere && previous.failure?.kind === "quota-exhausted" && planned(checked);
			if (turns && !cooldown) again = ref;
			if (cooldown || failedHere) { if (ref === primary) why = "fallback-cooldown"; if (!failedHere || turns && cooldown) wait ??= "model-cooldown"; held(ref, cooldown ? "cooldown" : "unavailable", cooldown?.until ?? null); log("model_candidate_skipped", { model: ref, reason: failedHere && !(turns && cooldown) ? "previous-attempt" : "cooldown" }); continue; }
		}
		const reservationJob = { ...candidate, maxCostMicros: reservationFor(candidate, checked) };
		if (modelDollarRows(limits, [ref]).length > 0 && !Number.isSafeInteger(reservationJob.maxCostMicros)) { held(ref, "unavailable"); log("model_candidate_skipped", { model: ref, reason: "model-cost-cap-missing" }); continue; }
		if (!(await modelWindowHasRoom(redis, ref, reservationJob, limits, now()))) { if (ref === primary) why = "fallback-window"; wait ??= "model-window"; held(ref, "window"); log("model_candidate_skipped", { model: ref, reason: "model-window" }); continue; }
		if (!(await acquireEndpoints(candidate))) { wait ??= "endpoint"; held(ref, "endpoint"); log("model_candidate_skipped", { model: ref, reason: "endpoint-busy" }); continue; }
		return { job: { ...candidate, modelWhy: ref === primary ? "primary" : locked ? previous?.modelWhy ?? "fallback-unavailable" : why }, ref, ...(subscriptionPrimary ? { onPlan: true } : {}), ...(worked ? { worked } : {}) };
	}
	if (toPlan && idle && !plans) return { noPlanLeft: true };
	// This one can go now, and no other can before long.
	if (again !== null && !(wait && soon)) return { again };
	return wait ? { wait, until: now() + MODEL_RECHECK_MS, ...(resets.length ? { resetAt: Math.min(...resets) } : {}), strategy: "failover", models: states, ...(typeof connection === "string" ? { connection } : {}), ...(credit === undefined ? {} : { credit }) } : { refused: (locked && closed.includes(locked)) || closed.includes(primary) && subscriptionPrimary && !otherWhy ? AGENT_NOT_ALLOWED : toPlan && keyLeft ? "auth-mixed-billing" : "model-failover-no-candidate" };
}
