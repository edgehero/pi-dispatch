import { randomInt as cryptoRandomInt } from "node:crypto";
import { samePoolDraw } from "./model-pools.mjs";
import { AGENT_NOT_ALLOWED, drawnAgent, openPool, staysWithPi } from "./model-agents.mjs";
import { DEFAULT_AGENT, agentOpen } from "./agents.mjs";
import { drawnModels, modelSelectionProblem, modelSelectionWeight, modelListProblem, modelOnList, splitModelEntry } from "./model-ref.mjs";
import { modelWindowHasRoom, payerCooled } from "./model-failover.mjs";
import { modelDollarRows } from "./scoped-limits.mjs";
import { billingValid, classOf } from "./billing-class.mjs";
import { heldLogin, payerOf } from "./job-logins.mjs";
import { MODEL_RECHECK_MS, readModelCooldown } from "./model-cooldowns.mjs";
import { LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH } from "./private-store-boundary.mjs";
import { effectiveCostCapMicros } from "./money.mjs";
import { isNoLimit, keepsDollarCap } from "./no-limit.mjs";
import { readModelSelection, commitModelSelection, redrawModelSelection, unstartedChoice, reuseModelSelection, allowModelSelectionQuotaReselection, modelSelectionPolicyDigest } from "./model-selection-state.mjs";

/** An unbiased permutation makes the first eligible entry uniform without giving authored order a priority. */
export function shuffledModels(candidates, randomInt = cryptoRandomInt) {
	const order = [...candidates];
	for (let i = order.length - 1; i > 0; i--) {
		const j = randomInt(i + 1);
		if (!Number.isSafeInteger(j) || j < 0 || j > i) throw new Error("invalid random model draw");
		[order[i], order[j]] = [order[j], order[i]];
	}
	return order;
}

/**
 * Issue #996: a weighted pool's order, a weighted shuffle without replacement over the same `randomInt`. Each step draws
 * `randomInt(the remaining weights' sum)`, takes the candidate whose cumulative weight span holds the draw, and removes
 * it, so the first eligible candidate of the order is each eligible candidate with its weight over the eligible weights:
 * one passed over at pickup leaves the draw, and the others keep their relative shares. The same holds within a billing
 * class when a quota reselection passes over the other class (issue #968). It draws once per position but the last, as
 * the unweighted shuffle does, so a pool makes as many random draws weighted or not. A draw outside 0 to the sum less
 * one throws a RangeError, and the walk over the spans is bounded by the candidates left, so no draw can keep it going.
 */
export function weightedModels(selection, randomInt = cryptoRandomInt) {
	const left = [...selection.candidates];
	const order = [];
	while (left.length > 1) {
		const total = left.reduce((sum, ref) => sum + modelSelectionWeight(selection, ref), 0);
		let draw = randomInt(total);
		if (!Number.isSafeInteger(draw) || draw < 0 || draw >= total) throw new RangeError("invalid random model draw");
		let i = 0;
		for (; i < left.length; i++) {
			const weight = modelSelectionWeight(selection, left[i]);
			if (draw < weight) break;
			draw -= weight;
		}
		if (i === left.length) throw new RangeError("invalid random model draw");
		order.push(...left.splice(i, 1));
	}
	return [...order, ...left];
}

const managed = (result) => result?.rootManaged ?? (result?.managed === true || Array.isArray(result?.managed) && result.managed.length > 0);
const candidateJob = (job, ref) => {
	const { provider, model } = splitModelEntry(ref);
	return { ...job, provider, model, models: drawnModels(ref, job.auxiliaryModels) };
};

/**
 * Issue #968: the trigger's OWN positive cap, the one a pool mixing billing classes needs. The deployment's cap alone
 * does not count: it is not a decision about this pool, and a trigger that drew API candidates under a deployment
 * default only would spend an API key nobody chose a bound for. `maxCostUsd` is the trigger's value as queued (a
 * malformed one reads as 0, `effectiveCostCapMicros`, so it fails closed), and `maxCostMicros` the cap the job runs
 * under, which must be a positive integer too.
 *
 * `"none"` (issue #1456) stands in for it: a person wrote that this trigger's pool may spend an API key with no cap of the
 * trigger's, which is the decision #968 asks for, and the field left out is not one. The job then runs under the
 * deployment's cap where that is set (`maxCostMicros`), and under none where it is not. Never for a job that keeps its
 * limits: such a job is never built with the word, so one that carries it is not one this build made.
 */
function triggerCapped(job) {
	if (isNoLimit(job.maxCostUsd)) return !keepsDollarCap(job) && (job.maxCostMicros === null || (Number.isSafeInteger(job.maxCostMicros) && job.maxCostMicros > 0));
	return effectiveCostCapMicros(job.maxCostUsd, null) > 0 && Number.isSafeInteger(job.maxCostMicros) && job.maxCostMicros > 0;
}

/**
 * Polling is bounded independently of reset evidence: an unknown provider reset must never become a fabricated time.
 * Issue #1298: `models` is each candidate the walk looked at, in its order, with what held it and when that frees up
 * (`DEFER_MODEL_BLOCKERS`), so the wait's record names every model and not only the first one's reason.
 */
function waiting(blockers, at, states = []) {
	const known = blockers.map((blocker) => blocker.resetAt).filter((value) => Number.isSafeInteger(value) && value > at);
	// An unknown alternative may clear earlier, but cannot erase another candidate's observed reset.
	const resetAt = known.length ? Math.min(...known) : null;
	// The connection of the subscription whose check named the wait, so the record says which account holds the job.
	return { wait: blockers[0].wait, until: Math.min(at + MODEL_RECHECK_MS, ...known), resetAt, strategy: "random", models: states, ...(typeof blockers[0].connection === "string" ? { connection: blockers[0].connection } : {}), ...(blockers[0].credit === undefined ? {} : { credit: blockers[0].credit }) };
}

/** Issue #1298: the reasons a drawn model's own limit lets its never-armed choice move to another candidate. */
const REDRAW_ON = Object.freeze(["cooldown", "window", "endpoint"]);

/** Read-only admission precedes endpoint leases and the durable CAS; a losing pickup releases its own leases. */
export async function selectRandomModelJob(job, { redis, id, retry = false, retryNeverStarted = false, lockedModel = null, recoveryModel = null, attempt = 1, agentChoice = {}, agentAllowed = agentOpen, goesOn = false, limits = [], now = Date.now, randomInt = cryptoRandomInt, checkCandidate, subscriptionCheck = null, subscriptionPolicyCheck = null, reservationFor = (candidate) => candidate.maxCostMicros, acquireEndpoints = async () => true, releaseEndpoints = async () => {}, loginTurns = false, log = () => {} } = {}) {
	// Internal decision jobs and canaries have independently reviewed fixed routes, not this ordinary-flow policy.
	if (staysWithPi(job)) return { refused: "model-selection-no-candidate" };
	if (modelSelectionProblem(job?.modelSelection) !== null || modelListProblem(job.models) !== null) return { refused: "model-selection-no-candidate" };
	if (typeof id !== "string" || !id) return { refused: "model-selection-state-unavailable" };
	const candidates = job.modelSelection.candidates;
	// Issue #1683: the shared pool these models are, by its name; null for a pool of the automation's own.
	const shared = job.modelPool?.name ?? null;
	const locked = lockedModel ?? recoveryModel;
	const continuity = job.modelSelectionContinuation ?? job.modelSelectionRecovery ?? null;
	// The complete ceiling is checked before any random draw, including candidates that happen to be unavailable.
	for (const ref of candidates) {
		const split = splitModelEntry(ref);
		if (!modelOnList(job.models, split.provider, split.model)) return { refused: "model-selection-policy-changed" };
	}
	if (locked && !candidates.includes(locked)) return { refused: "model-selection-policy-changed" };
	const subscriptions = new Map();
	// Issue #968: the billing class is each candidate's own (`classes[ref]`, "subscription" or "api"), decided by the
	// draw, never one class for the whole pool. A candidate bound to a connection that cannot authorize right now
	// (signed out, exhausted, unreadable) still classifies "subscription", so a failing subscription never reads as an
	// API-key route. No entry means an unwired seam, which pins nothing, as an unwired pool's null billing did.
	let classes = {};
	let bindings = {};
	if (subscriptionPolicyCheck) {
		const policy = await subscriptionPolicyCheck({ ...job, provider: undefined, model: undefined, models: [...new Set([...candidates, ...(job.auxiliaryModels ?? [])])] });
		if (policy.unavailable) throw new Error("subscription state unavailable");
		if (!policy.ok) return { refused: policy.reason ?? "model-selection-no-candidate" };
		classes = policy.classes ?? {};
		bindings = policy.bindings ?? {};
	} else if (subscriptionCheck) {
		// The fallback seam is useful for embedders/tests, and still inspects every route before choosing an order.
		for (const ref of candidates) {
			const checked = await subscriptionCheck(candidateJob(job, ref));
			if (checked.unavailable) throw new Error("subscription state unavailable");
			if (checked.reason === LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH || checked.reason === "auth-mixed-billing") return { refused: checked.reason };
			classes[ref] = managed(checked) ? "subscription" : "api";
			subscriptions.set(ref, checked);
			bindings[ref] = checked.binding ?? null;
		}
	}
	// Issue #968: a pool whose candidates fall in BOTH classes on this host may draw an API-key candidate, so it needs the
	// trigger's own positive cap, decided here, before continuity, the state, the shuffle, a lease or a commit, so it
	// costs nothing and refuses the same whatever a draw would have been. The loader cannot decide it: a candidate's
	// class depends on this host's connections, and the receiver and the poller load the same file without them. A
	// continuation and a recovery are refused alike, since their pool is the same pool. A pool of one class, API keys
	// alone included, needs no cap, as before.
	if (new Set(candidates.map((ref) => classes[ref]).filter((value) => value !== undefined)).size > 1 && !triggerCapped(job)) return { refused: "auth-route-unbounded" };
	if (continuity) {
		if (continuity.ref !== locked || !billingValid(continuity.billing, continuity.binding) || classOf(continuity.billing) !== (classes[locked] ?? null)) return { refused: "model-selection-continuation-unavailable" };
		if (Object.hasOwn(bindings, locked) && bindings[locked] !== continuity.binding) return { refused: "auth-binding-changed" };
		// Issue #1606: what was stored with the model and what the run's own logins say paid for it are one fact. Where they differ nobody
		// can tell which key it ran on.
		const payer = payerOf(job, splitModelEntry(locked).provider);
		if (classOf(continuity.billing) === "subscription" && (payer === "credit") !== (continuity.billing === "credit")) return { refused: "model-selection-continuation-unavailable" };
	}
	for (let pass = 0; pass < 4; pass++) {
		let state = await readModelSelection(redis, id);
		// Issue #1683: a choice of a shared pool that changed since, on which no run could have started. It is drawn again (`replaced`).
		let replaced = null;
		if (state?.newer) return { newer: true };
		if (state?.invalid || !state && retry && !retryNeverStarted && !locked) return { refused: "model-selection-state-unavailable" };
		if (state && locked && state.ref !== locked) return { refused: "model-selection-policy-changed" };
		if (state && shared === null && (state.policyDigest !== modelSelectionPolicyDigest(candidates) || !candidates.includes(state.ref))) return { refused: "model-selection-policy-changed" };
		// A shared pool may change under a job. One that ran keeps its model while the pool still has it. One whose choice nothing ran on draws
		// from the pool as it is now, and so does one whose plan was full before it started. One whose plan ran out as it began draws again as it always did, in its class.
		if (state && shared !== null) {
			const phase = state.phase === "finished" ? state.phaseBeforeFinish : state.phase;
			if (!locked && !continuity && unstartedChoice(state) && (state.pool !== shared || !samePoolDraw(state, job.modelSelection))) {
				const claimed = await reuseModelSelection(redis, id, state, { attempt });
				if (!claimed.ok) continue;
				replaced = claimed.state;
				state = null;
			} else if (!candidates.includes(state.ref) && !(phase === "quota-reselectable" && !locked)) return { refused: "model-selection-policy-changed" };
		}
		// Issue #1778: the hours of a group turned, so another login pays now. A choice nothing ran on is drawn again for that one; the clock alone ends no job.
		if (state && loginTurns && !locked && !continuity && unstartedChoice(state) && state.binding && Object.hasOwn(bindings, state.ref) && bindings[state.ref] !== state.binding) {
			const claimed = await reuseModelSelection(redis, id, state, { attempt });
			if (!claimed.ok) continue;
			replaced = claimed.state;
			state = null;
		}
		// The committed ref's CURRENT class against the one it was drawn under: a class change of a candidate the run never
		// drew is nothing to this run, and does not refuse it.
		if (state && candidates.includes(state.ref) && (state.billing !== null && (classes[state.ref] ?? null) !== classOf(state.billing) || state.binding && Object.hasOwn(bindings, state.ref) && bindings[state.ref] !== state.binding)) return { refused: "auth-binding-changed" };
		if (state && continuity && (classOf(state.billing) !== classOf(continuity.billing) || state.binding !== continuity.binding)) return { refused: "model-selection-continuation-unavailable" };
		// Issue #1778: the model a job worked on, or goes on with, keeps the agent it had there, which is in its stored choice, and pi where that names none. Every other model has the
		// lines that are open now, also for a job that was tried before: that pi worked on one model says nothing of the next. A choice nothing ran on follows the file as every job in
		// line does: one whose line closed since is drawn again. One whose plan ran out as it began did nothing there, but it was billed as its class is: its next draw follows the file
		// and stays in that class (`reselect`), so work a plan was to pay for never goes to a key by this. Only a shared pool stores that a run started (`ran`), so of an own pool a retry says it.
		const inPhase = state?.phase === "finished" ? state.phaseBeforeFinish : state?.phase;
		const worked = locked ?? (state && !["selected", "quota-reselectable"].includes(inPhase) ? state.ref : null), kept = worked === null ? null : { ref: worked, agent: state?.agent ?? job.agent ?? DEFAULT_AGENT };
		if (locked && !agentAllowed(kept.agent)) return { refused: AGENT_NOT_ALLOWED };
		const lines = { choice: agentChoice, allowed: agentAllowed, kept };
		let pool = openPool(job.modelSelection, { job, ...lines });
		// One that goes on with no model named worked on one of these with pi, so where all of them are closed since, it has pi's part of them.
		if (goesOn && pool.open.size === 0 && job.agent === undefined) pool = openPool(job.modelSelection, { job: { ...job, agent: DEFAULT_AGENT }, ...lines });
		const began = inPhase === "quota-reselectable" && shared === null && retry && !retryNeverStarted;
		if (state && kept === null && !continuity && unstartedChoice(state) && !began && !pool.open.has(state.ref)) {
			const claimed = await reuseModelSelection(redis, id, state, { attempt });
			if (!claimed.ok) continue;
			replaced = claimed.state;
			state = null;
		}
		if (state) {
			const reused = await reuseModelSelection(redis, id, state, { attempt, locked: !!locked });
			if (!reused.ok) continue;
			state = reused.state;
			// A prior run record cannot clear a newer armed token. The host's positive never-started result
			// resets only its own exact token at the failure boundary (markModelSelectionNeverStarted).
		}
		const reselect = state?.phase === "quota-reselectable" && !locked;
		// Issue #1778: a line whose agent takes no jobs is not drawn, and its model leaves the draw where it has no other line.
		if (state && !reselect && (!agentAllowed(state.agent ?? DEFAULT_AGENT) || !locked && !pool.open.has(state.ref) && candidates.includes(state.ref))) return { refused: AGENT_NOT_ALLOWED };
		const drawn = (ref) => (ref === kept?.ref ? kept.agent : drawnAgent(pool.open.get(ref), randomInt));
		if (!locked && (!state || reselect)) for (const ref of pool.shut) log("model_candidate_skipped", { model: ref, reason: AGENT_NOT_ALLOWED });
		if (!locked && (!state || reselect) && pool.open.size === 0) return { refused: AGENT_NOT_ALLOWED };
		// Nothing of its class is open: no wait ends that.
		const inClass = (ref) => state.billing === null || classes[ref] === classOf(state.billing);
		if (reselect && pool.shut.some(inClass) && ![...pool.open.keys()].some(inClass)) return { refused: AGENT_NOT_ALLOWED };
		// A pool without weights keeps the unweighted shuffle, draw for draw (issue #996).
		const order = locked ? [locked] : state && !reselect ? [state.ref] : pool.selection.weights === undefined ? shuffledModels(pool.selection.candidates, randomInt) : weightedModels(pool.selection, randomInt);
		// Issue #1298: a committed choice that was never armed may move to another candidate when its own model is limited
		// (`REDRAW_ON`), never for a recovery, a continuation or a locked model, and only within its billing class: an API
		// key to an API key, a subscription to a subscription, a zero-rated model to a zero-rated one. The others are
		// drawn (in the pool's own way, weights included) only once the drawn model is found limited, so a pickup whose
		// choice is free makes no extra draw.
		const redraw = Boolean(state && !reselect && !locked && !continuity && state.phase === "selected");
		// Judged on the candidate ALONE: an auxiliary paid model would make every candidate "not free" and so put a
		// zero-rated draw in the paid class (a free model never moves to a paid key).
		const freeOf = (ref) => (classes[ref] ?? null) !== "subscription" && reservationFor({ ...candidateJob(job, ref), models: [ref] }, null) === 0;
		let redrawn = false;
		const redrawOthers = (why) => {
			if (!redraw || redrawn || !REDRAW_ON.includes(why)) return;
			redrawn = true;
			const others = pool.selection.candidates.filter((ref) => ref !== state.ref && (classes[ref] ?? null) === classOf(state.billing) && freeOf(ref) === freeOf(state.ref));
			if (others.length === 0) return;
			order.push(...(pool.selection.weights === undefined ? shuffledModels(others, randomInt) : weightedModels({ ...pool.selection, candidates: others }, randomInt)));
		};
		const blockers = [];
		// Issue #1298: what held each candidate the walk looked at, for the wait's record.
		const states = [];
		const held = (ref, blocker, freeAt = null) => {
			states.push({ ref, blocker, freeAt: Number.isSafeInteger(freeAt) ? freeAt : null });
			if (state && ref === state.ref) redrawOthers(blocker);
		};
		let conflicted = false;
		for (const ref of order) {
			// Issue #968: a quota reselection stays in the class the first draw billed. A candidate of the other class is
			// passed over before any auth read of it, keeping the permutation (and so the number of random draws) as it
			// was, and in a weighted pool the class's own weights decide among its candidates (issue #996); when every
			// same-class candidate is blocked the job waits, and never crosses to the other class.
			if (reselect && state.billing !== null && classes[ref] !== classOf(state.billing)) { held(ref, "other-class"); log("model_candidate_skipped", { model: ref, reason: "auth-mixed-billing" }); continue; }
			// The class this attempt is pinned to: a continuation's, the committed choice's, or (a first draw or a
			// reselection) the candidate's own. `pinned` falls back to the candidate's class only for a choice an unwired
			// pickup committed with no class, as the whole pool's class did before.
			const expected = classOf(continuity ? continuity.billing : state && !reselect ? state.billing : classes[ref] ?? null);
			const pinned = expected ?? classes[ref] ?? null;
			const candidate = { ...candidateJob(job, ref), modelSelectionBilling: expected, modelSelectionBinding: bindings[ref] ?? null };
			if (continuity) candidate.modelSelectionBinding = continuity.binding;
			// A redraw's candidate (issue #1298) carries its own binding; the committed model keeps the one it was drawn under.
			if (state && !reselect && ref === state.ref) candidate.modelSelectionBinding = state.binding;
			// The candidate's own subscription check, handed to `reservationFor` (issue #1008): null without one.
			let checked = null;
			if (subscriptionCheck) {
				const subscription = subscriptions.get(ref) ?? await subscriptionCheck(candidate);
				checked = subscription;
				if (subscription.unavailable) throw new Error("subscription state unavailable");
				// A live class other than the pinned one is a race with a binding change since the inspection, never a skip.
				if (pinned !== null && (managed(subscription) ? "subscription" : "api") !== pinned || candidate.modelSelectionBinding && subscription.ok && subscription.binding !== undefined && subscription.binding !== candidate.modelSelectionBinding) return { refused: "auth-binding-changed" };
				if ([LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH, "auth-mixed-billing", "auth-binding-changed"].includes(subscription.reason)) return { refused: subscription.reason };
				if (!subscription.ok) {
					if (subscription.wait) {
						const resetAt = subscription.status?.until ?? subscription.resetAt ?? null;
						const cooldown = await readModelCooldown(redis, ref, { now, login: heldLogin(candidate, candidate.provider) });
						blockers.push({ wait: subscription.wait, resetAt: resetAt === null ? null : Math.max(resetAt, cooldown?.until ?? 0), connection: subscription.connection ?? null, credit: subscription.credit });
						held(ref, subscription.wait, resetAt === null ? null : Math.max(resetAt, cooldown?.until ?? 0));
					} else held(ref, "unavailable");
					log("model_candidate_skipped", { model: ref, reason: subscription.wait ?? subscription.reason ?? "auth-unavailable" });
					// Only the committed model's own exhaustion makes the choice reselectable (a redraw's candidate is not the choice).
					if (!locked && state?.phase === "selected" && ref === state.ref && subscription.wait === "subscription-quota" && subscription.auxiliary !== true && subscription.status?.state === "exhausted" && subscription.status?.bindingValid !== false) {
						const allowed = await allowModelSelectionQuotaReselection(redis, id, state, { beforeStart: true, quotaConfirmed: true });
						if (allowed.ok || allowed.conflict) { conflicted = true; break; }
					}
					continue;
				}
				// A refresh-in-progress policy read may know the billing class before it can read the binding.
				// Once that candidate is ready, persist its authoritative identity with the first choice.
				if ((!state || reselect || ref !== state.ref) && candidate.modelSelectionBinding === null && typeof subscription.binding === "string") candidate.modelSelectionBinding = subscription.binding;
			}
			if (pinned === "subscription" && !(typeof candidate.modelSelectionBinding === "string" && /^[a-f0-9]{64}$/.test(candidate.modelSelectionBinding))) return { refused: "auth-binding-changed" };
			const bad = await checkCandidate(candidate);
			if (bad) { held(ref, "unavailable"); log("model_candidate_skipped", { model: ref, reason: bad }); continue; }
			const cooldown = await readModelCooldown(redis, ref, { now, login: payerCooled(candidate, checked) });
			if (cooldown) { blockers.push({ wait: "model-cooldown", resetAt: cooldown.until }); held(ref, "cooldown", cooldown.until); log("model_candidate_skipped", { model: ref, reason: "cooldown" }); continue; }
			const reservationJob = { ...candidate, maxCostMicros: reservationFor(candidate, checked) };
			if (modelDollarRows(limits, [ref]).length > 0 && !Number.isSafeInteger(reservationJob.maxCostMicros)) { held(ref, "unavailable"); log("model_candidate_skipped", { model: ref, reason: "model-cost-cap-missing" }); continue; }
			if (!(await modelWindowHasRoom(redis, ref, reservationJob, limits, now()))) { blockers.push({ wait: "model-window", resetAt: null }); held(ref, "window"); log("model_candidate_skipped", { model: ref, reason: "model-window" }); continue; }
			let acquired = false;
			try {
				acquired = await acquireEndpoints(candidate);
				if (!acquired) { await releaseEndpoints(candidate); blockers.push({ wait: "endpoint", resetAt: null }); held(ref, "endpoint"); log("model_candidate_skipped", { model: ref, reason: "endpoint-busy" }); continue; }
				if (!state || reselect) {
					const committed = await commitModelSelection(redis, id, { expected: replaced ?? state, fresh: replaced !== null, ref, candidates, pool: shared, weights: job.modelSelection.weights, agents: job.modelSelection.agents, agent: drawn(ref), modelWhy: reselect ? "random-subscription-limit" : "random", previous: reselect ? state.ref : null, attempt, billing: candidate.modelSelectionBilling, binding: candidate.modelSelectionBinding, now });
					if (!committed.ok) { await releaseEndpoints(candidate); acquired = false; conflicted = true; break; }
					state = committed.state;
				} else if (ref !== state.ref) {
					// Issue #1298: the drawn model is limited and this one of its class is free: the choice moves to it.
					const from = state.ref;
					const committed = await redrawModelSelection(redis, id, state, { ref, agent: drawn(ref), billing: candidate.modelSelectionBilling, binding: candidate.modelSelectionBinding, now });
					if (!committed.ok) { await releaseEndpoints(candidate); acquired = false; conflicted = true; break; }
					state = committed.state;
					log("model_redrawn", { from, to: ref, why: states.find((s) => s.ref === from)?.blocker ?? null });
				}
				const info = { strategy: "random", candidates: [...state.candidates], ...(state.previous ? { previous: state.previous } : {}), ...(state.pool === undefined ? {} : { pool: state.pool, ...(state.weights === undefined && state.agents === undefined ? {} : { weights: Object.fromEntries((state.agents === undefined ? Object.keys(state.weights) : state.candidates).map((one) => [one, modelSelectionWeight(state, one)])) }) }) };
				const agent = state.agent ?? DEFAULT_AGENT;
				return { job: { ...candidate, ...(agent === DEFAULT_AGENT ? {} : { agent }), modelWhy: state.modelWhy, modelSelectionInfo: info }, ref, selection: state };
			} catch (error) {
				// Acquisition can fail after a partial hold; the owner seam releases everything it accumulated.
				await releaseEndpoints(candidate);
				throw error;
			}
		}
		if (conflicted) continue;
		return blockers.length ? waiting(blockers, now(), states) : { refused: "model-selection-no-candidate" };
	}
	return { wait: "model-selection", until: now() + MODEL_RECHECK_MS, resetAt: null };
}
