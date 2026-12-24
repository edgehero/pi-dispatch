import { QUEUE_KEY, removeOwnAged } from "./bullmq-internals.mjs";
import { FORGE_JOB_RETENTION_S } from "./retention.mjs";

/** How often the worker looks, and how much of each set one look reads: 1,000 finished jobs a minute, in steps of 250. */
export const FINISHED_JOBS_SWEEP_MS = 60_000;
export const FINISHED_JOBS_PAGE = 250;
export const FINISHED_JOBS_PAGES = 4;

/**
 * Removes the finished jobs that are kept for less than a forge job (`finishedJobKept`, retention.mjs, issue #1594): a
 * local or scheduled job a day after it completed and a week after it failed, a watch's after a week. BullMQ can only
 * remove by the whole set, which is what forgot the deliveries, so the worker removes each such job by its own id and
 * its own time.
 *
 * It keeps no list of them: it walks each queue's completed and failed set from the oldest, a bounded number a tick, and
 * Valkey judges each job by the options stored on it (`removeOwnAged`). So a job queued before the upgrade needs nothing,
 * a stop in the middle loses nothing, and two workers walking one queue only find less to do. Rejected: a list of what is
 * to be removed when, written as a job ends. It is one more key to hold right, and a job that ended without its line (a
 * worker killed there, an older worker) would stay for 31 days with nobody the wiser.
 *
 * `names` are the queues this worker serves, the shared one and its own. The first look comes one interval after the
 * start. A failed look is said once, until one works again, and is made again at the next tick.
 */
export function startFinishedJobSweep({ redis, names, now = Date.now, log = () => {}, intervalMs = FINISHED_JOBS_SWEEP_MS, page = FINISHED_JOBS_PAGE, pages = FINISHED_JOBS_PAGES }) {
	const walks = names.flatMap((name) => [QUEUE_KEY.completed, QUEUE_KEY.failed].map((type) => ({ name, type, from: 0 })));
	let closed = false;
	let running = null;
	let failed = false;

	async function sweep() {
		let removed = 0;
		for (const walk of walks) {
			for (let n = 0; n < pages && !closed; n++) {
				const step = await removeOwnAged(redis, walk.name, walk.type, { from: walk.from, count: page, now: now(), belowS: FORGE_JOB_RETENTION_S });
				removed += step.removed;
				// A short page is the end of the set: the next look starts at the oldest again. What was removed moved the rest down.
				walk.from = step.seen < page ? 0 : walk.from + step.seen - step.removed;
				if (step.seen < page) break;
			}
		}
		return removed;
	}

	/** One look; the count it removed, or null when it failed, is closed, or one is still going. */
	const tick = () => {
		if (closed || running) return Promise.resolve(null);
		running = sweep().then((removed) => {
			failed = false;
			return removed;
		}, (error) => {
			if (!failed && !closed) log("finished_jobs_sweep_failed", { code: typeof error?.code === "string" ? error.code : "error" });
			failed = true;
			return null;
		}).finally(() => { running = null; });
		return running;
	};
	const timer = setInterval(() => void tick(), intervalMs);
	timer.unref?.();
	// Nothing to wait for: each step is one script, whole or not at all.
	return { tick, async close() { closed = true; clearInterval(timer); } };
}
