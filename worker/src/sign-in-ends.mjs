/**
 * Until when a login is signed in (issue #1756, `REQ-WORK-LOGINS`), and from when a person is told that it ends. A leaf, so the worker that
 * keeps the login, the message it sends and the console all judge by the one table.
 *
 *   Claude            30 days after the sign-in, however often it is used, and up to 3 days sooner. `said` where Anthropic named the day at
 *                     the sign-in or a renewal, `expected` where only the day of the sign-in is known.
 *   ChatGPT           30 days after the last renewal, and each renewal gives 30 new ones (`renews`): the machine renews it itself.
 *   Google AI Ultra   7 days after the sign-in (OQ-064), always `expected`: Google publishes no day.
 *
 * A DAY IS NEVER MADE UP. A login signed in before this release has no day of its sign-in: `unknown`, until its next sign-in or until its
 * provider names one. The provider decides when it ends, and nothing here ends or refuses anything.
 */
const DAY = 24 * 3_600_000;
const MAX_INSTANT = 253_402_300_799_999;
export const SIGN_IN_BASES = Object.freeze(["said", "expected", "renews", "unknown"]);
/** A machine renews a ChatGPT sign-in that no job renewed for this long: a week leaves three more before its 30 days are over. */
export const SIGN_IN_IDLE_MS = 7 * DAY;
/**
 * `days` it lasts, `sooner` how many of them the provider may take off its end, `warn` how many days before the first day it can end a
 * person is told. `renews` for one that each renewal gives its days again.
 */
export const SIGN_IN_LASTS = Object.freeze({
	anthropic: Object.freeze({ days: 30, sooner: 3, warn: 3, renews: false }),
	openai: Object.freeze({ days: 30, sooner: 0, warn: 3, renews: true }),
	"google-ai-ultra": Object.freeze({ days: 7, sooner: 0, warn: 1, renews: false }),
});
const instant = (value) => Number.isSafeInteger(value) && value > 0 && value <= MAX_INSTANT;
const UNKNOWN = Object.freeze({ basis: "unknown", from: null, to: null });

/** `{ basis, from, to }` of a sign-in made at `at`, last renewed at `renewedAt`, whose provider named `endsAt`: it ends between `from` and `to`. */
export function signInEndOf(provider, { at = null, renewedAt = null, endsAt = null } = {}) {
	const lasts = Object.hasOwn(SIGN_IN_LASTS, provider) ? SIGN_IN_LASTS[provider] : null;
	if (lasts === null) return UNKNOWN;
	const start = lasts.renews ? renewedAt : at;
	const to = instant(endsAt) ? endsAt : instant(start) ? start + lasts.days * DAY : null;
	if (!instant(to)) return UNKNOWN;
	return { basis: lasts.renews ? "renews" : instant(endsAt) ? "said" : "expected", from: to - lasts.sooner * DAY, to };
}

/** A published end read back, or null for what is none: another worker, or anyone with Valkey's address, wrote it. */
export function signInEndSaid(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !SIGN_IN_BASES.includes(value.basis)) return null;
	if (value.basis === "unknown") return UNKNOWN;
	return instant(value.from) && instant(value.to) && value.from <= value.to ? { basis: value.basis, from: value.from, to: value.to } : null;
}

/** From when a person is told that it ends, or null where no day is known. */
export const signInWarnsAt = (provider, end) => (end?.from == null || !Object.hasOwn(SIGN_IN_LASTS, provider) ? null : end.from - SIGN_IN_LASTS[provider].warn * DAY);
/** Whether it ends soon, or may have ended without its machine having noticed yet. */
export const signInEndsSoon = (provider, end, now) => { const at = signInWarnsAt(provider, end); return at !== null && now >= at; };
