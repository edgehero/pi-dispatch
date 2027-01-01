import { AGENT_WAITS } from "./agents.mjs";

/**
 * A job whose login a person must sign in to again (issue #1605): it waits, names that login and goes on by itself after the sign-in, for
 * the host's default as for one that was chosen. The two reasons say so of a stored sign-in: there is none or its provider ended it, or
 * its renewal was cut short and may not be repeated. Looked at again every minute.
 *
 * NOT FOR EVER: after `LOGIN_SIGN_IN_MAX_MS` of waiting for a sign-in the job ends (`LOGIN_SIGN_IN_EXPIRED`), at no cost. Counted as
 * the wait for a plan's usage is (subscription-usage-wait.mjs): each look adds the time since the last one, at most ten minutes of it.
 * So only the time in this wait counts: another wait before it takes nothing away, and neither does a worker that was off. A login that
 * is signed in ends the count. A recovery never ends here: its own deadline bounds it, with its checkpoint.
 */
export const LOGIN_SIGNED_OUT_WAIT = "login-signed-out";
export const SIGN_IN_NEEDED = Object.freeze(["auth-reauth-required", "auth-refresh-uncertain"]);
export const signedOutWait = (reason, connection, now) => ({ ok: false, managed: true, wait: LOGIN_SIGNED_OUT_WAIT, reason, connection, until: now + 60_000 });

export const LOGIN_SIGN_IN_MAX_MS = 7 * 24 * 60 * 60_000;
export const LOGIN_SIGN_IN_STEP_MS = 10 * 60_000;
export function signInHold({ held, last, now, recovery = false }) {
	const known = [held, last].every((value) => Number.isSafeInteger(value) && value >= 0);
	const heldMs = known ? held + Math.min(LOGIN_SIGN_IN_STEP_MS, Math.max(0, now - last)) : 0;
	return { expired: !recovery && heldMs >= LOGIN_SIGN_IN_MAX_MS, heldMs };
}

/** Host-only control flow for a determinate, free subscription admission delay. Never queued authority. */
export class SubscriptionWait extends Error {
	constructor({ wait, until, status = null, auxiliary = false, resetAt = null, connection = null, credit = null }) {
		if (!["subscription-auth", "subscription-quota", "subscription-owner", "subscription-reserve", "subscription-usage", LOGIN_SIGNED_OUT_WAIT, ...AGENT_WAITS].includes(wait) || !Number.isSafeInteger(until) || until < 0 || until > 253_402_300_799_999) throw new TypeError("invalid subscription admission wait");
		super("subscription admission must wait");
		this.name = "SubscriptionWait";
		this.wait = wait;
		this.until = until;
		// Issue #1008: the quota reserve names the latest reset of the windows that hold it (its status is not exhausted,
		// so the status has none); an exhausted status names its own.
		this.resetAt = Number.isSafeInteger(resetAt) ? resetAt : Number.isSafeInteger(status?.until) ? status.until : null;
		this.budgetReserved = false;
		this.quotaConfirmed = wait === "subscription-quota" && status?.state === "exhausted" && status.bindingValid !== false;
		// A panel provider's exhaustion cannot grant the selected root a fresh random draw.
		this.auxiliary = auxiliary === true;
		// Issue #1298: the subscription connection's id, which the wait's record names (the record's rule judges it).
		this.connection = typeof connection === "string" ? connection : null;
		// Issue #1606: why the credit that comes with the full plan does not help, a closed word (plan-credit.mjs `CREDIT_WHYS`).
		this.credit = typeof credit === "string" ? credit : null;
	}
}
