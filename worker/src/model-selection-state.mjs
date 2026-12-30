/** Worker-owned random choice. The queue payload carries intent, never execution or replay authority. */
import { createHash } from "node:crypto";
import { billingValid, classOf } from "./billing-class.mjs";
import { agentsOfProvider } from "./model-agent-names.mjs";
import { MODEL_POOL_NAME_RE, modelSelectionProblem, splitModelEntry } from "./model-ref.mjs";
import { modelSelectionGenerationOf, modelSelectionGenerationValid } from "./model-selection-generation.mjs";
import { MODEL_ATTEMPT_FINISHED_TTL_MS } from "./retention.mjs";
import { dropKey } from "./model-attempts.mjs";

export const MODEL_SELECTION_STATE_VERSION = 1;
export const MODEL_SELECTION_KEY_PREFIX = "dispatch:model-selection:v1:";
const digest = (value) => createHash("sha256").update(value).digest("hex");
export const modelSelectionKey = (id) => `${MODEL_SELECTION_KEY_PREFIX}${digest(id)}`;
export const modelSelectionPolicyDigest = (candidates) => digest(JSON.stringify([...candidates].sort()));
const rawState = Symbol("stored model selection");
const phases = ["selected", "execution-possible", "quota-reselectable", "finished"];
// `pool` and `weights` (issue #1683) are a shared pool's name and weights as they were at the draw. No version moves with them: the job that
// names a pool is stamped, so only a build that knows both reads its state.
// `ran` (true) says that a container of this job ran before its choice was drawn anew: what paid for it stays, whatever the pool says.
// `agent` and `agents` (issue #1778): the agent drawn, where it is not pi, and a shared pool's split as it stood. Only a job stamped for a build that knows them has either.
const fields = new Set(["version", "agent", "agents", "identityDigest", "policyDigest", "candidates", "pool", "weights", "ran", "ref", "modelWhy", "previous", "revision", "attempt", "phase", "phaseBeforeFinish", "selectedAt", "billing", "binding"]);
const positive = (value) => Number.isSafeInteger(value) && value > 0;

/** Timestamp distinguishes scheduler occurrences; generation distinguishes a new enqueue reusing an id at that instant. */
export function identityForModelSelection(job, { queueName = null } = {}) {
	const queue = job?.queueName ?? queueName;
	if (!modelSelectionGenerationValid(job?.data?.modelSelectionGeneration) || typeof queue !== "string" || !queue || typeof job?.id !== "string" || !job.id || !Number.isSafeInteger(job.timestamp) || job.timestamp < 0) return null;
	return JSON.stringify([queue, job.id, job.data.modelSelectionGeneration, job.timestamp]);
}

/**
 * The identity under which a job that is leaving the queue may have a choice stored, or null (issue #1683). A merge gate's review is in
 * line as a reference that says nothing of a pool, and gets its generation at pickup, so it is worked out here as it is there.
 */
export function storedSelectionIdentityOf(job, { queueName = null } = {}) {
	if (job?.data?.modelSelection) return identityForModelSelection(job, { queueName });
	if (job?.data?.kind !== "merge-review") return null;
	return identityForModelSelection({ id: job.id, timestamp: job.timestamp, queueName: job.queueName, data: { modelSelectionGeneration: modelSelectionGenerationOf(job.id) } }, { queueName });
}

function validState(row, id) {
	return row && typeof row === "object" && !Array.isArray(row) && Object.keys(row).every((key) => fields.has(key))
		&& row.version === MODEL_SELECTION_STATE_VERSION && row.identityDigest === digest(id)
		&& modelSelectionProblem({ strategy: "random", candidates: row.candidates, ...(row.pool !== undefined && row.weights !== undefined ? { weights: row.weights } : {}), ...(row.agents !== undefined ? { agents: row.agents } : {}) }) === null
		&& (row.agents === undefined || row.pool !== undefined) && (row.agent === undefined || agentsOfProvider(splitModelEntry(row.ref)?.provider).slice(1).includes(row.agent))
		&& (row.ran === undefined || row.ran === true && row.pool !== undefined)
		&& (row.pool === undefined ? row.weights === undefined : typeof row.pool === "string" && MODEL_POOL_NAME_RE.test(row.pool))
		&& row.policyDigest === modelSelectionPolicyDigest(row.candidates) && row.candidates.includes(row.ref)
		&& ["random", "random-subscription-limit"].includes(row.modelWhy)
		&& billingValid(row.billing, row.binding)
		&& (row.previous === undefined || !!splitModelEntry(row.previous)) && positive(row.revision) && positive(row.attempt)
		&& phases.includes(row.phase) && (row.phase === "finished" ? phases.slice(0, 3).includes(row.phaseBeforeFinish) : row.phaseBeforeFinish === undefined)
		&& Number.isSafeInteger(row.selectedAt) && row.selectedAt >= 0;
}

function token(row, raw = JSON.stringify(row)) {
	return Object.defineProperty(row, rawState, { value: raw });
}

export async function readModelSelection(redis, id) {
	if (typeof id !== "string" || !id) return { invalid: true };
	const raw = await redis.get(modelSelectionKey(id));
	if (raw === null || raw === undefined) return null;
	let row;
	try { row = JSON.parse(raw); } catch { return { invalid: true }; }
	if (Number.isSafeInteger(row?.version) && row.version > MODEL_SELECTION_STATE_VERSION) return { newer: true };
	return validState(row, id) ? token(row, raw) : { invalid: true };
}

// Compare the complete stored bytes, not just revision: no stale owner can rewrite or expire a newer choice.
const CAS = `local old = redis.call('GET', KEYS[1]); if ARGV[1] == '' then if old then return 0 end elseif old ~= ARGV[1] then return 0 end; redis.call('SET', KEYS[1], ARGV[2]); if tonumber(ARGV[3]) > 0 then redis.call('PEXPIRE', KEYS[1], ARGV[3]) end; return 1`;
async function replace(redis, id, expected, next, ttl = 0) {
	if (!validState(next, id) || expected && !expected[rawState]) return { ok: false };
	const raw = JSON.stringify(next);
	const changed = await redis.eval(CAS, 1, modelSelectionKey(id), expected?.[rawState] ?? "", raw, ttl);
	return Number(changed) === 1 ? { ok: true, state: token(next, raw) } : { ok: false, conflict: true };
}

/** Whether no container ever ran on this choice, nor on one before it: drawn, or drawn and found at its limit before its start. */
export const unstartedChoice = (state) => state?.ran !== true && ["selected", "quota-reselectable"].includes(state?.phase === "finished" ? state.phaseBeforeFinish : state?.phase);

/**
 * `fresh` (issue #1683): `expected` is a choice no run could have started on, drawn from a shared pool that changed since. It is drawn again
 * from the pool as it stands, of whatever class, as if nothing had been drawn.
 */
export async function commitModelSelection(redis, id, { expected = null, fresh = false, ref, candidates, pool = null, weights = undefined, agents = undefined, agent = "pi", modelWhy = "random", previous = null, attempt = 1, billing = null, binding = null, now = Date.now } = {}) {
	if (typeof id !== "string" || !id || expected && (fresh ? !unstartedChoice(expected) : expected.phase !== "quota-reselectable")) return { ok: false };
	return replace(redis, id, expected, { version: MODEL_SELECTION_STATE_VERSION, identityDigest: digest(id), policyDigest: modelSelectionPolicyDigest(candidates), candidates: [...candidates], ...(pool === null ? {} : { pool, ...(weights === undefined ? {} : { weights: { ...weights } }), ...(agents === undefined ? {} : { agents: structuredClone(agents) }), ...(expected?.ran === true ? { ran: true } : {}) }), ref, ...(agent === "pi" ? {} : { agent }), modelWhy, ...(previous ? { previous } : {}), revision: (expected?.revision ?? 0) + 1, attempt, phase: "selected", selectedAt: now(), billing, binding });
}

/**
 * Issue #1298: a choice that was never armed (phase `selected`: no run could have started on it) moves to another
 * candidate of the SAME billing class when its own model became limited (a cooldown, a full dollar window, every
 * endpoint slot taken) after it was drawn, so the pool's other models pick up the slack instead of the job waiting on
 * the one it drew first. One compare-and-swap from that exact state; the shape is the one every build reads
 * (`modelWhy` "random", the drawn model as `previous`), so an older worker reads it as an ordinary choice. Never after
 * arming, never across class, never to the same model or one outside the pool.
 */
export async function redrawModelSelection(redis, id, state, { ref, agent = "pi", billing = state?.billing ?? null, binding = null, now = Date.now } = {}) {
	if (!state?.[rawState] || state.phase !== "selected" || typeof ref !== "string" || ref === state.ref || !state.candidates.includes(ref) || billing !== state.billing) return { ok: false };
	const { agent: _was, ...rest } = state;
	return replace(redis, id, state, { ...rest, ref, ...(agent === "pi" ? {} : { agent }), modelWhy: "random", previous: state.ref, revision: state.revision + 1, selectedAt: now(), billing, binding });
}

/**
 * `billing` (issue #1606) is what this attempt is paid by, written with the arming since its container may start from here on: a
 * login's plan, or `credit` for the credit that comes with it, which only a build that knows the word goes on from.
 */
export async function armModelSelection(redis, id, state, { attempt = state?.attempt, billing = state?.billing ?? null } = {}) {
	if (!state || !["selected", "execution-possible"].includes(state.phase) || !positive(attempt) || attempt < state.attempt || classOf(billing) !== classOf(state.billing)) return { ok: false };
	return replace(redis, id, state, { ...state, revision: state.revision + 1, attempt, phase: "execution-possible", billing });
}

/** A queue retry claims its attempt without changing the physical choice or replay permission. */
export async function reuseModelSelection(redis, id, state, { attempt = state?.attempt, locked = false } = {}) {
	if (!state?.[rawState] || !positive(attempt) || attempt < state.attempt) return { ok: false };
	const prior = state.phase === "finished" ? state.phaseBeforeFinish : state.phase;
	const phase = locked && prior === "quota-reselectable" ? "selected" : prior;
	if (attempt === state.attempt && phase === state.phase) return { ok: true, state };
	const next = { ...state, revision: state.revision + 1, attempt, phase };
	delete next.phaseBeforeFinish;
	return replace(redis, id, state, next);
}

/**
 * Signed terminal proof AND a successfully persisted authoritative quota observation are required after spawn.
 *
 * Issue #968: only a subscription choice has an allowance to run out, so a choice committed as "api" (a random pool may
 * draw an API-key candidate beside subscription ones) is never made reselectable, whatever proof arrives. Every caller
 * already asks only on a subscription's quota, so this holds the rule where the state lives: an API draw keeps its class
 * and its candidate for the whole run. Nor is one a container started on the credit of a plan (issue #1606): what refused it was the
 * credit, and a run never changes what pays for it.
 */
export async function allowModelSelectionQuotaReselection(redis, id, state, { beforeStart = false, result = null, quotaConfirmed = false } = {}) {
	if (!state || quotaConfirmed !== true || ["api", "credit"].includes(state.billing)) return { ok: false };
	const terminal = result?.code === 1 && result.exitLineCode === result.code && result.exitAuth === "verified" && result.aborted !== true && result.lingering !== true && result.toolsStarted === false && result.replaySafe === true && ["quota-exhausted", "rate-limited"].includes(result.providerFailure?.kind) && result.providerFailure?.subscriptionProvider === splitModelEntry(state.ref)?.provider;
	if (!(beforeStart === true && state.phase === "selected") && !(beforeStart !== true && state.phase === "execution-possible" && terminal)) return { ok: false };
	return replace(redis, id, state, { ...state, revision: state.revision + 1, phase: "quota-reselectable", ...(state.pool !== undefined && beforeStart !== true ? { ran: true } : {}) });
}

/** Only the host boundary can prove that an armed attempt did not start a container. */
export async function markModelSelectionNeverStarted(redis, id, state, { proven = false } = {}) {
	if (proven !== true || state?.phase !== "execution-possible") return { ok: false };
	return replace(redis, id, state, { ...state, revision: state.revision + 1, phase: "selected", billing: classOf(state.billing) });
}

export async function finishModelSelection(redis, id, { attempt, expectedRevision = null } = {}) {
	const state = await readModelSelection(redis, id);
	if (!state?.[rawState] || !positive(attempt) || state.attempt !== attempt || expectedRevision !== null && state.revision !== expectedRevision) return false;
	const finished = state.phase === "finished" ? state : { ...state, revision: state.revision + 1, phase: "finished", phaseBeforeFinish: state.phase };
	return (await replace(redis, id, state, finished, MODEL_ATTEMPT_FINISHED_TTL_MS)).ok;
}

export async function keepModelSelection(redis, id) {
	const state = await readModelSelection(redis, id);
	if (!state?.[rawState]) return false;
	// A worker may already have picked up a console retry. Active states already have no TTL; changing their
	// revision here would invalidate the worker's spawn token after the console had released the queue job.
	if (state.phase !== "finished") return true;
	const next = { ...state, revision: state.revision + 1, phase: state.phase === "finished" ? state.phaseBeforeFinish : state.phase };
	delete next.phaseBeforeFinish;
	return (await replace(redis, id, state, next)).ok;
}

export function dropModelSelection(redis, id, timeoutMs = 2_000) {
	if (typeof id !== "string" || !id) return;
	return dropKey(redis, modelSelectionKey(id), timeoutMs);
}
