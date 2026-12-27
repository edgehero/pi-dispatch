/**
 * A subscription's limit met while a job runs (issue #1592, `CONST-RETRY-INFRA-ONLY`): which refusals are one, and when a
 * second start of the job could do its work twice. A LEAF: the runtime reads the provider's side (`observe`), index.mjs
 * asks this of the attempt's own answer, and neither trusts a field the container wrote for the decision itself.
 */

/** The kinds of a signed `providerFailure` that say an account's limit may be reached. */
export const SUBSCRIPTION_LIMIT_KINDS = Object.freeze(["quota-exhausted", "rate-limited"]);

/**
 * The jobs whose container runs no agent session, so no tool: a council's votes, a draft of a task and a model pool
 * check (the runner answers for them with calls of its own, image/runner/run-job.mjs). Their exit line says
 * `toolsStarted: 0`, which the worker reads as no answer, so what they are is asked of the job this host built.
 */
export const hasNoTools = (job) => Boolean(job?.council || job?.taskDraft || job?.fixDraft || job?.modelPoolCheck);

/**
 * Whether an attempt on the credit that comes with a plan (issue #1606) is shown to have used no tool, however it ended: only then may
 * another start of the job spend that credit. The line must be the runner's own; an attempt with none proves nothing.
 */
export const noToolRan = (job, result) => hasNoTools(job) || (result?.exitAuth === "verified" && result.exitLineCode === result.code && result.aborted !== true && result.toolsStarted === false);

/**
 * Whether another start of this job could repeat what its tools did, over a refusal that may be a limit. `toolsStarted`
 * must say `false`: an image that does not sign it, or a line that lost it, proves nothing. The caller has checked the line
 * itself (verified, its code the container's own, 1, not aborted).
 */
export function limitMayRepeatTools(job, result) {
	return SUBSCRIPTION_LIMIT_KINDS.includes(result?.providerFailure?.kind) && result.toolsStarted !== false && !hasNoTools(job);
}
