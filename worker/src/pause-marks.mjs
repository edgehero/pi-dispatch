/**
 * Until when a pause window over everything held a job (issue #1604). A merge review is given up six hours after it was asked, and a
 * council six hours after its request came in. A window longer than that would end both unread, so a job that such a window
 * puts back is marked with the window's end, and its clock starts there.
 *
 * The wait's own record (`defer-reasons.mjs`) cannot say it: it lives a minute past the wait, and the clock is read hours later.
 * A mark is only ever set by the pause gate, so a job that waits for a slot alone has none, and a job that is lost keeps the last
 * one it had and is given up six hours after it.
 */
import { DEFER_ID_RE } from "./defer-reasons.mjs";

export const PAUSE_MARK_KEY = "pause:held:";
export const pauseMarkKey = (jobId) => `${PAUSE_MARK_KEY}${jobId}`;
/** How long a mark is read after the window's end: past both clocks, with the looks that read them. */
export const PAUSE_MARK_AFTER_MS = 24 * 60 * 60_000;

export function makePauseMarks({ redis, now = Date.now }) {
	return {
		/** `untilMs` the end of the window that holds the job now. A later window's end replaces it. */
		async mark(jobId, untilMs) {
			if (typeof jobId !== "string" || !DEFER_ID_RE.test(jobId) || !Number.isSafeInteger(untilMs) || untilMs <= 0) return;
			await redis.set(pauseMarkKey(jobId), String(untilMs), "PX", Math.max(1, untilMs - now()) + PAUSE_MARK_AFTER_MS);
		},
		/** The job goes on now. Where its window ended sooner than its mark says (the file was changed), its clock starts here. */
		async started(jobId) {
			const until = await this.heldUntil(jobId);
			if (until !== null && until > now()) await this.mark(jobId, Math.floor(now()));
		},
		/** The end of the last window that held the job, or null. Throws where it cannot be read: the reader looks again. */
		async heldUntil(jobId) {
			if (typeof jobId !== "string" || !DEFER_ID_RE.test(jobId)) return null;
			const raw = await redis.get(pauseMarkKey(jobId));
			const at = typeof raw === "string" && /^[0-9]{1,15}$/.test(raw) ? Number(raw) : null;
			return Number.isSafeInteger(at) && at > 0 ? at : null;
		},
	};
}
