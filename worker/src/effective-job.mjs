import { effectiveAllowanceMicros, effectiveCostCapMicros } from "./money.mjs";
import { turnLimitOf } from "./no-limit.mjs";

/**
 * The job runJob is handed: `job.data > overlay > env` precedence, field by field (INT-CONFIG-OVERLAY-CONTRACT).
 * ONE function for its readers (the model role step at pickup, `pickupModelRoles`, the endpoint gate and the runJob
 * call), so the gate can never lease for a model other than the one the container is started with. In a module of its
 * own (issue #1145) so the console's model role edit preview asks the role step with the same fill.
 */
export function effectiveJobOf(data, settings, allowedModels = null, log = () => {}) {
	// Issue #502: the allowed-model list is the trigger's, else the deployment's PI_ALLOWED_MODELS, else none. The
	// env list arrives as its own argument and never through `settings`, which the overlay (and so `dispatch_set`)
	// writes. Absent stays absent, so an unrestricted job's effective job has no `models` key at all.
	const models = data.models ?? allowedModels ?? null;
	// Issue #1008: `maxSubscriptionMicros` is this function's answer and never the queued data's, so a stray key of that
	// name on the data is dropped here rather than spread into the job the container env is built from.
	// Issue #1605: `logins` likewise, and issue #1606: `payers`. Which login a job uses and what pays there is the worker's to say
	// (job-logins.mjs), never the queue's.
	const { maxSubscriptionMicros: _stray, logins: _queuedLogins, payers: _queuedPayers, ...fields } = data;
	const allowance = effectiveAllowanceMicros(data.maxSubscriptionUsd, (key) => log("job_subscription_allowance_malformed", { key }));
	return {
		...fields,
		...(data.modelSelection === undefined ? { provider: data.provider ?? settings.provider, model: data.model ?? settings.model } : {}),
		// Issue #1456: "none" (no turn limit) passes through as the word, which the record keeps, and becomes a number only in
		// the container's environment (env-allowlist.mjs). A job no person asked for keeps a number (`turnLimitOf`).
		maxTurns: turnLimitOf(data, settings.maxTurns),
		maxTokens: data.maxTokens ?? settings.maxTokens, // optional per-job token budget (issue #25); null => runner meter only
		...(models !== null ? { models } : {}),
		// Issue #501: the per-job dollar cap in integer micro-dollars, or null for none. NOT `??` like the fields
		// above: a trigger's `run.maxCostUsd` may only NARROW, so this is the smaller of the trigger's and the
		// deployment's, each counted only when set (`effectiveCostCapMicros` says why a trigger-only cap applies, what a
		// malformed job value reads as, and that a trigger's "none" lifts its own cap and never the deployment's).
		// buildContainerEnv sends it as PI_MAX_COST_MICROS, and the image preflight requires `costCap` of any job that
		// carries one.
		// A malformed queued value is logged by KEY only (`job_cost_cap_malformed`), never by value.
		maxCostMicros: effectiveCostCapMicros(data.maxCostUsd, settings.maxCostUsd, (key) => log("job_cost_cap_malformed", { key })),
		// Issue #1008: the list-price allowance for the job's subscription calls in integer micro-dollars, the trigger's
		// `run.maxSubscriptionUsd` alone (no deployment value narrows or supplies it), and only when the job carries one,
		// so a job without it is the effective job it always was. A malformed queued value fails closed to 0
		// (`effectiveAllowanceMicros`, logged `job_subscription_allowance_malformed` by key), which refuses the job's first
		// subscription call. buildContainerEnv sends it as PI_SUBSCRIPTION_ALLOWANCE_MICROS, and the image preflight
		// requires `subscriptionAllowance` of any job that carries one.
		...(allowance !== null ? { maxSubscriptionMicros: allowance } : {}),
	};
}
