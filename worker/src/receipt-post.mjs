/**
 * Issue #1522: a label job's receipt (`INT-FORGE-TERMINAL-RECEIPT`, `INT-FORGE-ENDED-RECEIPT`) is the one comment a
 * consumer binds its request to the job by. It was posted once, and a short forge outage (the App token mint answered
 * 500 for about two minutes) lost it: the consumer cannot tell a lost receipt from a job that is still queued or
 * running, so it waited the whole time such a job may take, and the item sat still. A failed post is tried again here,
 * a few times over about twenty minutes, from the worker process that ended the job.
 *
 * Why in this process and not a durable outbox in Valkey: an outbox is a new key family with its own retention, backup
 * row and upgrade path, to cover the rarer case of a worker that stops inside the twenty minutes. Such a worker logs
 * each receipt it still held (`receipt_lost`, why `shutdown`), and that receipt stays unknown to consumers, as every
 * failed receipt was before.
 *
 * Why each try first asks whether the end still stands (`stands`): an operator can run a failed job again under the
 * same id, and its later end posts a receipt of its own. The newest receipt for a job id is that job's end, so an
 * older receipt posted late would contradict the newer one. A `stands` that answers false drops the receipt
 * (`receipt_lost`, why `superseded`); one that cannot answer (it throws) counts as a failed try, never as a yes.
 *
 * Only the receipt goes through here. The comment that says why a job ended stays posted once: it is written for a
 * person, and a late copy of it says nothing new, while the receipt is what a consumer waits for.
 *
 * The log lines carry the job id, the try and a closed word, never the text (CONST: no payload text in logs).
 */
export const RECEIPT_RETRY_DELAYS_MS = Object.freeze([60_000, 5 * 60_000, 15 * 60_000]);

/**
 * `post({ jobId, send, stands })` sends the receipt at once and resolves true when it landed. When it did not, it
 * resolves false and tries again after each of `delays` in turn, each time only while `stands()` answers true.
 * `send` resolves true when the forge took the comment (the comment adapter's word); a send that throws is a failed
 * try. `close()` drops every pending try and logs each one. Timers are unref'd: a pending try never keeps a stopping
 * process alive.
 */
export function makeReceiptPoster({ log = () => {}, setTimer = setTimeout, clearTimer = clearTimeout, delays = RECEIPT_RETRY_DELAYS_MS } = {}) {
	const pending = new Map();
	let closed = false;
	const sent = async (send) => {
		try {
			return (await send()) === true;
		} catch {
			return false;
		}
	};
	// A stopped poster still says what it drops: a first post that failed after the stop (the failed listener posts the
	// receipt only once the failure comment is out, which can be after the worker's closers ran), and a try that was
	// reading the job's state when the stop came.
	const dropped = (jobId) => log("receipt_lost", { jobId, why: "shutdown" });
	const later = (jobId, attempt, send, stands) => {
		if (closed) {
			dropped(jobId);
			return;
		}
		if (attempt > delays.length) {
			log("receipt_lost", { jobId, why: "attempts", attempts: attempt });
			return;
		}
		const timer = setTimer(async () => {
			pending.delete(timer);
			if (closed) return;
			let still;
			try {
				still = await stands();
			} catch {
				still = null;
			}
			if (closed) {
				dropped(jobId);
				return;
			}
			if (still === false) {
				log("receipt_lost", { jobId, why: "superseded", attempts: attempt });
				return;
			}
			if (still === true && await sent(send)) {
				log("receipt_posted", { jobId, attempt });
				return;
			}
			log("receipt_post_failed", { jobId, attempt, why: still === true ? "post" : "state-unread" });
			later(jobId, attempt + 1, send, stands);
		}, delays[attempt - 1]);
		timer?.unref?.();
		pending.set(timer, jobId);
	};
	return {
		async post({ jobId, send, stands }) {
			if (await sent(send)) return true;
			later(jobId, 1, send, stands);
			return false;
		},
		/** How many receipts wait for a later try, a try already running left out (for a test). */
		pending: () => pending.size,
		close() {
			closed = true;
			for (const [timer, jobId] of pending) {
				clearTimer(timer);
				dropped(jobId);
			}
			pending.clear();
		},
	};
}

/**
 * Whether a receipt still says the job's end (`stands` for `makeReceiptPoster`): the job, read again from its own queue
 * by the queue's public getters, is in `state` (`completed` or `failed`) at the same `finishedOn` as the end the receipt
 * reports. A job no longer in the queue (removed after its end) cannot be run again, so its receipt stands. A read that
 * throws is left to throw: the poster counts it as a failed try, never as a yes.
 */
export async function receiptStands(queue, job, state) {
	const fresh = await queue.getJob(job.id);
	if (!fresh) return true;
	return (await fresh.getState()) === state && fresh.finishedOn === job.finishedOn;
}
