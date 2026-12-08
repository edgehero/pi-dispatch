/**
 * Issue #1298: a pause window a person edits or deletes lets the jobs it held go at once. The processor defers a paused
 * job to the end of the window that holds it (`pause-window`, `INT-DEFER-REASON-KEY`), so on its own a job held by a
 * window that no longer exists would sleep to that window's old end. When the worker reloads a pause windows file whose
 * windows changed (start.mjs's watch), it asks every job its own queues hold delayed on a pause window to come back:
 * each is promoted, the pause gate judges it again by the windows as they are now, and a job a window still holds is
 * deferred again to that window's end, under the reason it had. Nothing else is woken: the reason is the worker's own
 * record of why it deferred the job, read by the job's id, never the job's data.
 *
 * Bounded and failing open: at most `PAUSE_RELEASE_MAX` delayed jobs a queue, the LATEST due first (a paused job is due
 * at its window's end, so it sits at the far end of a set that also holds the soonest-due scheduler runs, retries and
 * scope re-checks), and a read or a promote that fails leaves that job asleep to the end it had, as before this change.
 * A record counts only where it describes the job's present wait (`recordMatchesDue` against the delayed set's score,
 * as every reader holds it): a record left from an earlier deferral of a job now delayed for another reason is not
 * this one. Promoting a job another worker already promoted is a no-op (`getState` first, and its rejection caught),
 * so two workers that drain one queue and both see the change cannot disturb each other.
 *
 * A pickup that judged the old windows can land its deferral just after a release read the delayed set; the worker
 * therefore runs the release a second time, `PAUSE_RELEASE_AGAIN_MS` later (start.mjs), past the record write's bound.
 */
import { QUEUE_KEY, queueKeyOf } from "./bullmq-internals.mjs";
import { deferKey, dueOfScore, parseDefer, recordMatchesDue } from "./defer-reasons.mjs";

/** The most delayed jobs one release looks at per queue. */
export const PAUSE_RELEASE_MAX = 5000;

/**
 * When the worker runs the release a second time after a change: past `DEFER_WRITE_TIMEOUT_MS` (2 s), the longest a
 * pickup that judged the old windows takes to land its deferral, with room.
 */
export const PAUSE_RELEASE_AGAIN_MS = 5_000;

/**
 * Promote every delayed job of `queues` whose record says a pause window holds it. `queues` are BullMQ queues (each
 * once, by name); `redis` a client for the reads. Answers `{ promoted, looked, cut }` and logs `pause_windows_released`
 * with the same fields. Never throws.
 */
export async function releasePausedJobs({ queues, redis, log = () => {}, max = PAUSE_RELEASE_MAX } = {}) {
	let promoted = 0;
	let looked = 0;
	let cut = false;
	const seen = new Set();
	for (const queue of Array.isArray(queues) ? queues : []) {
		if (!queue || typeof queue.name !== "string" || seen.has(queue.name)) continue;
		seen.add(queue.name);
		let raw;
		try {
			raw = await redis.zrevrange(queueKeyOf(queue, QUEUE_KEY.delayed), 0, max, "WITHSCORES");
		} catch {
			continue;
		}
		if (!Array.isArray(raw)) continue;
		const entries = [];
		for (let i = 0; i + 1 < raw.length; i += 2) if (typeof raw[i] === "string") entries.push({ id: raw[i], due: dueOfScore(raw[i + 1]) });
		if (entries.length > max) {
			cut = true;
			entries.length = max;
		}
		looked += entries.length;
		// `why`, `at` and `until`, in the leaf's field order, so `parseDefer` judges them as every reader does.
		const records = await Promise.all(entries.map(({ id }) => Promise.resolve().then(() => redis.hmget(deferKey(id), "why", "at", "until")).catch(() => null)));
		for (const [i, { id, due }] of entries.entries()) {
			const record = Array.isArray(records[i]) ? parseDefer(records[i]) : null;
			if (record?.why !== "pause-window" || due === null || !recordMatchesDue(record, due)) continue;
			try {
				const job = await queue.getJob(id);
				if (!job || (await job.getState()) !== "delayed") continue;
				await job.promote();
				promoted += 1;
			} catch {
				// Another worker promoted it first, or the queue could not be asked: it keeps the end it had.
			}
		}
	}
	const fields = { promoted, looked, ...(cut ? { cut: true } : {}) };
	try {
		log("pause_windows_released", fields);
	} catch {
		// The line is lost; the release stands.
	}
	return { promoted, looked, cut };
}
