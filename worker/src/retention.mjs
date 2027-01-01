/**
 * How long the queue keeps a finished job, and how many runs the shared run index holds (issue #761). A LEAF with no
 * imports: the worker, the receiver and the admin read the same values from here, so a value changed in one place
 * cannot leave another reading the old one.
 *
 * `FORGE_JOB_RETENTION_*` is the dedup window of `REQ-DEDUP-BY-DELIVERY-GUID`: a forge job's id is the delivery's own
 * id, and BullMQ's dedup is only "does the job key still exist", so the time a finished job is kept IS how long a
 * redelivery is refused. 31 days is comfortably longer than any forge's redelivery window: GitHub documents "You can
 * redeliver webhook deliveries that occurred in the past 3 days" and "GitHub does not automatically redeliver failed
 * deliveries". Every marker that stands in for a job key once it is gone (a steered delivery's marker, the poller's
 * cursor, the approval's finished mark, the console trail's claim) is derived from it, so shortening it shortens all of
 * them together, and lengthening it cannot leave one of them shorter than the job it guards. So is the life of a finished
 * job's model attempt key (`MODEL_ATTEMPT_FINISHED_TTL_MS`, below), which must outlive the finished job itself.
 *
 * BullMQ's `removeOnComplete.age` / `removeOnFail.age` are in SECONDS and a Valkey `PX` is in milliseconds, so both are
 * exported and each site takes the one its call wants, never a conversion of its own.
 */

/** The forge job retention in days: the delivery dedup window (`REQ-DEDUP-BY-DELIVERY-GUID`). */
export const FORGE_JOB_RETENTION_DAYS = 31;
/** The same, in seconds: BullMQ's `removeOnComplete.age` / `removeOnFail.age`, a Valkey `EX`. */
export const FORGE_JOB_RETENTION_S = FORGE_JOB_RETENTION_DAYS * 86_400;
/** The same, in milliseconds: a Valkey `PX`, an age compared with `Date.now()`. */
export const FORGE_JOB_RETENTION_MS = FORGE_JOB_RETENTION_S * 1000;

/**
 * How long a finished job's model attempt key is kept, in MILLISECONDS (the `PEXPIRE` of model-attempts.mjs, issue #812):
 * a day past a forge job's retention, the longest age the queue keeps a finished job for, so the key outlives every
 * finished job a console retry can still bring back to read it.
 */
export const MODEL_ATTEMPT_FINISHED_TTL_MS = FORGE_JOB_RETENTION_MS + 86_400_000;

/**
 * How long an item's work record is kept after its last write, in MILLISECONDS (a Valkey `PX`, issue #1309,
 * `INT-WORK-RECORD`): 35 days, the merge gate's own decision life, so the record of a run and the gate's decision on
 * it go together. Every run and every look writes the record again, so an item still being worked on keeps it; one
 * that closed, or that nothing touched, lets it go 35 days later.
 */
export const WORK_KEPT_MS = 35 * 86_400_000;

/**
 * How long what the last finished tasks of an automation took is kept (`work:took:*`, task-clock.mjs, issue #1699), in MILLISECONDS after the last of
 * them ended: half a year, so an automation that finishes one a month still says about how long the next one takes.
 */
export const TOOK_KEPT_MS = 180 * 86_400_000;
/**
 * What a task that came back was before (issue #1698, `work:back:*`): a year, since a fault comes back after months, long after its own record is gone. References,
 * times and titles, and nothing that anything waits for.
 */
export const CAME_BACK_KEPT_MS = 366 * 86_400_000;
/**
 * Which tasks were made from a To do (issue #1860, `todo:tasks:*`), in MILLISECONDS after the last of them: a year, since a To do may wait for months, and its page names
 * them for as long as it is there. References and times alone.
 */
export const TODO_TASKS_KEPT_MS = 366 * 86_400_000;

/**
 * How long it is kept that a person was told of the end of a sign-in, in MILLISECONDS (`needs:told:*`, needs-person.mjs, issue #1756). A login that
 * nobody signs in to again stays out for as long as they like, and `WORK_KEPT_MS` later its one message would come a second time.
 */
export const SIGN_IN_TOLD_KEPT_MS = 400 * 86_400_000;

/**
 * How long the time a request joined a waiting job is kept (`wait:asked:<jobId>`, ask-time.mjs, issue #1309), in
 * MILLISECONDS, past the moment the job is known to wait for: a forge job's retention. A job held longer than that for a
 * reason with no known end (a pause) is judged by its own queue time again.
 */
export const ASKED_KEPT_MS = FORGE_JOB_RETENTION_MS;
/** The most a moment a job waits for adds to that: a year, far past `PI_DEFERRED_START_MAX_MS`'s 60 days. */
export const ASKED_UNTIL_MAX_MS = 366 * 86_400_000;

/**
 * A local or cron job's retention, in seconds. Local jobs are not redelivered, so their window only has to cover a
 * repeated `pi-dispatch run` and the console's re-run, not a forge's redelivery. Named here so the console can say how
 * long a re-run's data is kept by the same values the queue uses.
 */
export const LOCAL_JOB_KEPT_COMPLETED_S = 24 * 3600;
export const LOCAL_JOB_KEPT_FAILED_S = 7 * 24 * 3600;
/** A watch's queue job, however it ends (`enqueueWatchJob`), in seconds: a reference, whose finding has a store of its own. */
export const WATCH_JOB_KEPT_S = 7 * 24 * 3600;

/**
 * The `removeOnComplete` / `removeOnFail` of a job that is kept for less than a forge job (issue #1594), `ownS` its own time
 * in seconds. BullMQ applies the rule of the job that FINISHES to the whole completed or failed set, never to that job
 * alone: an `age` of a day there removed every delivery's job older than a day, and with it the only thing that refuses
 * the delivery a second time (`REQ-DEDUP-BY-DELIVERY-GUID`). So `age` is the forge retention on every job, and the job's
 * own time is `own`, which BullMQ stores and does not read: the worker removes that one job by it (finished-jobs.mjs). A
 * `count` is the same mistake, the newest n of the WHOLE set, so no job on a `pi-jobs` queue carries one.
 */
export const finishedJobKept = (ownS) => ({ age: FORGE_JOB_RETENTION_S, own: ownS });

/**
 * The rule a job finishes with, from the one it was queued with: what the worker reads at every pickup, so a job, a
 * schedule or a stalled job queued before issue #1594 (`{ age: 86400 }`, or a `count`), or by an older release beside
 * this one, cannot remove another's. A shorter `age` becomes that job's `own`. What touches no other job is left as it
 * is: `true` and a count of 0 (this job goes as it ends), `false`, a negative count and no rule at all (it stays).
 */
export function finishedJobRule(rule) {
	if (typeof rule === "number") return rule > 0 ? { age: FORGE_JOB_RETENTION_S } : rule;
	if (rule === null || typeof rule !== "object" || rule.count === 0) return rule;
	const age = rule.age > 0 ? rule.age : FORGE_JOB_RETENTION_S;
	const own = rule.own ?? (age < FORGE_JOB_RETENTION_S ? age : undefined);
	return { age: Math.max(age, FORGE_JOB_RETENTION_S), ...(own !== undefined && { own }) };
}

/**
 * The shared run index's member cap (`PI_RUN_MIRROR_MAX_RUNS`). Every writer trims the index to its OWN cap, so in a
 * fleet the lowest setting wins, and each trim raises the horizon, so a reader sees a cut rather than idle time.
 * The floor is the console's widest read (1,000 runs): a smaller index would cut that read short. The ceiling bounds the
 * portfolio snapshot's single read of the whole index.
 */
export const RUN_MIRROR_MAX_RUNS_DEFAULT = 5_000;
export const RUN_MIRROR_MAX_RUNS_MIN = 1_000;
export const RUN_MIRROR_MAX_RUNS_MAX = 20_000;

/**
 * A forge job's artifacts (issue #920, `PI_ARTIFACTS_RETENTION_DAYS`): how many days a run's kept files stay, 0 keeping
 * them for as long as the run history's own retention allows, the log retention's sentinel. Its own setting, apart from
 * the sandbox store's day: these are the evidence a reviewer opens, not a workspace a person reopens. Here so the
 * console can say it beside a run whose files are gone.
 */
export const ARTIFACTS_RETENTION_DAYS_DEFAULT = 14;

/**
 * `PI_RUN_MIRROR_MAX_RUNS` read leniently, for a reader that must not throw (the admin's paths): unset or empty is the
 * default; a value outside the bounds, or not a plain integer, is the default with `problem` naming why. The worker
 * reads the same key strictly (`config.mjs`) and refuses to start on a bad value, so a lenient reader only ever meets
 * one the worker already refused.
 */
export function runMirrorMaxRunsOf(raw) {
	if (raw === undefined || raw === null || raw === "") return { value: RUN_MIRROR_MAX_RUNS_DEFAULT };
	// The worker's own rule (`boundedInt`): a plain integer as written, so "05000" or "1e4" is refused there and the
	// default here, never two answers to one value.
	const text = String(raw).trim();
	const n = /^\d+$/.test(text) ? Number(text) : Number.NaN;
	if (!Number.isSafeInteger(n) || String(n) !== text || n < RUN_MIRROR_MAX_RUNS_MIN || n > RUN_MIRROR_MAX_RUNS_MAX) {
		return { value: RUN_MIRROR_MAX_RUNS_DEFAULT, problem: `not an integer ${RUN_MIRROR_MAX_RUNS_MIN}-${RUN_MIRROR_MAX_RUNS_MAX}` };
	}
	return { value: n };
}

/** How long a host keeps its run records where `PI_LOG_RETENTION_DAYS` is not set, in days. */
export const LOG_RETENTION_DAYS_DEFAULT = 30;
/**
 * `PI_LOG_RETENTION_DAYS` as the worker reads it (config.mjs `boundedInt`, which refuses to start on what is null here), for a
 * reader that says how far back the records go: unset or empty the default, a whole number of days from 0 (kept for ever), and null
 * for anything else (issue #1361). A test holds the two together.
 */
export function logRetentionDaysOf(raw) {
	if (raw === undefined || raw === "") return LOG_RETENTION_DAYS_DEFAULT;
	const n = Number.parseInt(raw, 10);
	return Number.isInteger(n) && n >= 0 && String(n) === String(raw).trim() ? n : null;
}
