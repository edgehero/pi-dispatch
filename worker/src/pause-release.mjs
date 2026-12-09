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
import { DEFER_FIELDS, deferKey, dueOfScore, parseDefer, recordMatchesDue } from "./defer-reasons.mjs";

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
	return await releaseDeferredJobs({ queues, redis, max, fields: ["why", "at", "until"], matches: (record) => record.why === "pause-window", log, event: "pause_windows_released" });
}

/**
 * Issue #1337: promote every delayed job of `queues` whose record names model `ref` held by its cooldown (`models`, a
 * model wait's `ref|cooldown|freeAt`), whatever its reason: a person cleared that cooldown, so each asks for its model
 * again now, and one another model still holds is deferred again under the reason it had. Called by the operator
 * console right after it deleted the cooldown's key, since no worker watches that key; the reads, the bound and the
 * failing open are `releasePausedJobs`', and a job any worker release picks up is judged by the model gates as they
 * are, so an older worker runs it as it would at its own wake. Logs nothing (`log` is the caller's). Never throws.
 */
export async function releaseCooldownJobs({ queues, redis, ref, max = PAUSE_RELEASE_MAX } = {}) {
	if (typeof ref !== "string" || ref === "") return { promoted: 0, looked: 0, cut: false };
	return await releaseDeferredJobs({ queues, redis, max, fields: ["why", "at", "until", "models"], matches: (record) => Array.isArray(record.models) && record.models.some((m) => m.ref === ref && m.blocker === "cooldown") });
}

/**
 * The one release: every delayed job of `queues` (at most `max` a queue, the latest due first) whose record, read by
 * `fields` (names of `DEFER_FIELDS`) and judged by `parseDefer`, describes its present wait (`recordMatchesDue`) and
 * `matches(record)`, is promoted. `{ promoted, looked, cut }`, logged as `event` when one is named. Never throws.
 */
async function releaseDeferredJobs({ queues, redis, fields, matches, log = () => {}, event = null, max = PAUSE_RELEASE_MAX }) {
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
		// The fields asked for, put back in the leaf's field order, so `parseDefer` judges them as every reader does.
		const records = await Promise.all(entries.map(({ id }) => Promise.resolve().then(() => redis.hmget(deferKey(id), ...fields)).catch(() => null)));
		for (const [i, { id, due }] of entries.entries()) {
			const record = Array.isArray(records[i]) ? parseDefer(DEFER_FIELDS.map((field) => (fields.includes(field) ? records[i][fields.indexOf(field)] ?? null : null))) : null;
			if (record === null || due === null || !recordMatchesDue(record, due) || !matches(record)) continue;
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
	const said = { promoted, looked, ...(cut ? { cut: true } : {}) };
	try {
		if (event !== null) log(event, said);
	} catch {
		// The line is lost; the release stands.
	}
	return { promoted, looked, cut };
}
