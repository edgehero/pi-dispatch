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
 * another start of the job spend that credit. The line must be the runner's own; an attempt with none proves nothing, and neither does one
 * in which another session than the root may have used tools (`replaySafe: false`, issue #1845).
 */
export const noToolRan = (job, result) => hasNoTools(job) || (result?.exitAuth === "verified" && result.exitLineCode === result.code && result.aborted !== true && result.toolsStarted === false && result.replaySafe !== false);

/**
 * ChatGPT's refusal of a full plan in words alone (issue #1846): it came with no code, so the runner signed no `providerFailure`. Matched
 * whole, and as the message of the job's own last call, since any other wording may say something else.
 */
export const CHATGPT_LIMIT_SENTENCE = "The ChatGPT user has reached their Subscription Sharing usage limit. Ask the user to try again after their usage limit resets or use an API key instead.";
/** How long the plan rests after it where nothing says when its limit resets. */
export const CHATGPT_LIMIT_REST_MS = 60 * 60_000;
/**
 * The `providerFailure` that sentence stands for, without its reset, or null. Only for a job whose own model runs on a ChatGPT login, and
 * only off the line the runner signed for the exit the container had. It is the refusal a code would have named, so what follows is the same.
 */
export function limitInWords(job, result, snapshots) {
	if (result?.exitAuth !== "verified" || result.code !== 1 || result.exitLineCode !== 1 || result.aborted === true || result.providerFailure) return null;
	if (job?.provider !== "openai" || !snapshots.some((row) => row.provider === "openai") || result.providerMessage !== CHATGPT_LIMIT_SENTENCE) return null;
	return { kind: "quota-exhausted", subscriptionProvider: "openai", subscriptionCode: "usage_limit_reached" };
}
/** Whether a signed line proves that the run was paid nothing and made nothing: metered, no tokens, no cost. */
export const spentNothing = (result) => result?.tokens?.metered === true && result.tokens.total === 0 && result.tokens.cost === 0;

/**
 * Whether a signed refusal is a limit of a subscription the attempt ran on (issue #1845), whatever a reading says of the plan after it. One
 * that names no connection is the job's own model's, whose last call met it.
 */
export const limitOfSubscription = (job, failure, snapshots) => SUBSCRIPTION_LIMIT_KINDS.includes(failure?.kind) && snapshots.some((row) => row.provider === (failure.subscriptionProvider ?? job.provider));

/**
 * Whether another start of this job could repeat what its tools did, over a refusal that may be a limit. `toolsStarted`
 * must say `false`: an image that does not sign it, or a line that lost it, proves nothing. It speaks for the root session
 * alone, so `replaySafe: false` counts too (issue #1845): another session may have used tools. The caller has checked the line
 * itself (verified, its code the container's own, 1, not aborted).
 */
export function limitMayRepeatTools(job, result) {
	return SUBSCRIPTION_LIMIT_KINDS.includes(result?.providerFailure?.kind) && (result.toolsStarted !== false || result.replaySafe === false) && !hasNoTools(job);
}
