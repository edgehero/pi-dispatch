/**
 * A subscription plan's usage could not be read before a job started (issue #1593): which answers are passing, and how
 * long the job waits for a better one. A passing fault is the provider's or the network's, so it says nothing of the job
 * and costs it no attempt. PURE: index.mjs turns the answer into a `SubscriptionWait` and keeps the count on the job.
 *
 * NEVER A START WITHOUT THE READING: the job waits or ends, since whether the plan or its paid extra usage would pay is
 * what the reading says.
 */

/** The wait's word, in `defer:job:<id>` and in the console. */
export const SUBSCRIPTION_USAGE_WAIT = "subscription-usage";

/** The first look again, the slowest pace, and how long a job waits in all. */
export const SUBSCRIPTION_USAGE_RECHECK_MS = 60_000;
export const SUBSCRIPTION_USAGE_RECHECK_MAX_MS = 5 * 60_000;
export const SUBSCRIPTION_USAGE_HOLD_MAX_MS = 6 * 60 * 60_000;

/**
 * The reading's own words (`why`) that pass by themselves: nothing named (`unavailable`: the reading was taken and could
 * not be kept, with no reason), the provider or the network not answering, an answer that could not be read, and a write
 * that lost to another one on the same record, each time.
 *
 * A closed list, so a word this build does not know keeps the result it had. Left out on purpose:
 *  - a sign-in a person must see to: `auth-reauth-required`, `auth-refresh-uncertain`, `auth-provider-refused`,
 *    `auth-connection-inactive`, `auth-connection-missing`;
 *  - a binding that is another one by now: `auth-binding-changed`, `subscription-stale-binding`;
 *  - an adapter with no usage read, or one this host cannot use: `auth-usage-unsupported`, `auth-adapter-*`,
 *    `auth-capability-unsupported`, `auth-owner-host`;
 *  - this host's own files: `auth-store-*`, `auth-state-unavailable`, `auth-policy-*`;
 *  - a credential with too little time left: `auth-snapshot-too-short`, `auth-refresh-too-early`.
 */
export const PASSING_USAGE_WHYS = Object.freeze(["unavailable", "auth-usage-unavailable", "auth-network-unavailable", "auth-response-invalid", "subscription-stale-state", "subscription-stale-evidence"]);

/** Whether prepare's ANSWER is a usage reading that failed for a passing reason. */
export function passingUsageAnswer(answer) {
	return answer?.ok === false && answer.unavailable === true && answer.reason === "auth-usage-unavailable" && PASSING_USAGE_WHYS.includes(answer.why);
}

/**
 * Whether what prepare THREW is passing: an error that says so itself (`transient`: no answer, a timeout, a 429, a 5xx), or
 * a usage reading whose answer could not be read (`usageOf`, which prepare puts on the error of a reading: the same code
 * from a credential's renewal says that the renewal is uncertain, which is no passing matter).
 */
export function passingUsageError(error) {
	return error?.transient === true || (error?.code === "auth-response-invalid" && typeof error.usageOf === "string");
}

const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/**
 * The hold on a job at one more look that read nothing: `{ expired, heldMs, until }`. The job keeps the time held and its
 * last look (`subscriptionUsageHeldMs`, `subscriptionUsageLastMs`), and each look adds the time since the last one, at
 * most ten minutes of it. So looks that a busy queue makes late still reach the end, and a worker that was off for a day
 * adds ten minutes and not a day, since nobody asked in that time. Only a usage that was read ends the count
 * (`usageRead`). A pair that is no count starts at nothing, and a last look ahead of the clock adds nothing.
 *
 * `recovery`: a job that goes on from a checkpoint has work behind it, so it never ends here. Its own deadline bounds it
 * (recovery-queue.mjs), and its checkpoint stays until then.
 *
 * The pace is a quarter of the time held, between one minute and five, and the last look falls on the end.
 */
export function usageHold({ held, last, now, recovery = false }) {
	const [before, at] = [count(held), count(last)];
	const heldMs = before === null || at === null ? 0 : before + Math.min(2 * SUBSCRIPTION_USAGE_RECHECK_MAX_MS, Math.max(0, now - at));
	const pace = Math.min(SUBSCRIPTION_USAGE_RECHECK_MAX_MS, Math.max(SUBSCRIPTION_USAGE_RECHECK_MS, Math.floor(heldMs / 4)));
	return { expired: !recovery && heldMs >= SUBSCRIPTION_USAGE_HOLD_MAX_MS, heldMs, until: now + (recovery ? pace : Math.min(pace, SUBSCRIPTION_USAGE_HOLD_MAX_MS - heldMs)) };
}

/** Whether a check's or a prepare's answer says that the plan's usage was read: the job may start, or waits on what it says. */
export function usageRead(answer) {
	return answer?.ok === true || ["subscription-quota", "subscription-reserve"].includes(answer?.wait);
}
