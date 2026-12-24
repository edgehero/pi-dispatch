/**
 * The jobs that wait for their machine (issue #1422, host-outage.mjs), as they are stored: the keys, the closed shape of a
 * row, and the two things a program outside that machine's worker does with one: read it, and cancel it. Apart from the
 * rest, so the CLI and the console load no worker.
 *
 * A JOB IS ITS ID AND THE MOMENT IT WAS QUEUED. An id comes back (a delivery sent again by hand, a queue that was lost), and
 * what the first job left behind, its one retry and its run slot, is not the second one's. Not its queue: a machine that is renamed or
 * retired gives its jobs to other queues with their id and their date, and a job that had its one extra run has had it there too.
 */
export const HOST_FAULT_CAUSES = Object.freeze(["runtime-not-answering", "disk-full"]);
/** The jobs that wait for `host`, a hash of rows by `lostField`. */
export const hostRetryKey = (host) => `host:retry:${host}`;
/** The machines that ever had one, a set, so that a reader that is not that machine finds its rows too. */
export const HOST_RETRY_HOSTS_KEY = "host:retry-hosts";
/** When this machine was last seen not well, for the worker that starts after the one that saw it. */
export const faultKey = (host) => `host:fault:${host}`;
const bornOf = (job) => (Number.isSafeInteger(job?.timestamp) ? job.timestamp : 0);
/** A job, on whatever queue it is by now: the end of its three keys. */
export const jobBorn = (job) => `${job.id}:${bornOf(job)}`;
/** The same on its queue: its row's field. A machine with a row is neither renamed nor retired, so the queue there stays right. */
export const lostField = (queue, job) => `${queue}:${jobBorn(job)}`;
/** A job's one claim: it holds the row it was filed with, so whoever knows the job knows the machine it waits for. */
export const lostClaimKey = (job) => `host:retried:${jobBorn(job)}`;

/** One waiting job as filed, through its closed shape, or null. */
export function parseLost(raw) {
	let v;
	try { v = JSON.parse(raw); } catch { return null; }
	const text = (s, max = 200) => typeof s === "string" && s !== "" && s.length <= max;
	if (v === null || typeof v !== "object" || v.v !== 1 || !text(v.host) || !text(v.queue) || !text(v.id) || !HOST_FAULT_CAUSES.includes(v.cause)) return null;
	if (![v.attemptsMade, v.at, v.born, v.began].every(Number.isSafeInteger) || !text(v.container) || !text(v.venue, 64)) return null;
	const flag = (name) => (v[name] === true ? { [name]: true } : {});
	return {
		v: 1, host: v.host, queue: v.queue, id: v.id, born: v.born, attemptsMade: v.attemptsMade, at: v.at, began: v.began, cause: v.cause, container: v.container, venue: v.venue,
		reason: typeof v.reason === "string" ? v.reason : null, ...flag("slotKept"), ...flag("proven"), ...flag("going"), ...flag("cancelled"),
	};
}

// One row replaced by what it became, only while it is still what was read.
const REPLACE = "if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end return 1";
/** `raw` becomes `next` (null removes it): true where it was still `raw`. */
export const replaceLost = async (redis, host, field, raw, next) => Number(await redis.eval(REPLACE, 1, hostRetryKey(host), field, raw, next === null ? "" : JSON.stringify(next))) === 1;

/** `job`'s row where it still waits for its machine, `{ host, field, raw, row }`, or null. */
export async function lostWaitOf({ redis, queue, job }) {
	const claim = parseLost(await redis.get(lostClaimKey(job)));
	if (claim === null) return null;
	const field = lostField(queue, job);
	const raw = await redis.hget(hostRetryKey(claim.host), field);
	const row = parseLost(raw);
	return row === null ? null : { host: claim.host, field, raw, row };
}

/**
 * BullMQ's state of `job`, with a failed job that waits for its machine said as `waiting`: whoever asks whether a run of
 * somebody's work is over must not take that one for ended. `queue` is the job's BullMQ queue.
 */
export async function jobStateNow(queue, job) {
	const state = await job.getState();
	if (state !== "failed") return state;
	const redis = await queue.client;
	return redis && (await lostWaitOf({ redis, queue: queue.name, job })) !== null ? "waiting" : state;
}

/** Every waiting job's row, of every machine: `[{ host, field, raw, row }]`. */
export async function lostRows(redis) {
	const out = [];
	for (const host of await redis.smembers(HOST_RETRY_HOSTS_KEY)) for (const [field, raw] of Object.entries(await redis.hgetall(hostRetryKey(host)))) {
		const row = parseLost(raw);
		if (row !== null) out.push({ host, field, raw, row });
	}
	return out;
}

const UNDER_WAY = new Set(["waiting", "active", "delayed", "prioritized", "paused", "waiting-children"]);
/**
 * IS THIS WORK STILL UNDER WAY: asked before anything starts a run of the same work (a dated start, drive, a follow-up, a
 * repeating start, what holds an approval's or a wait's place). `jobIsLive` for one job, and `lostJobsOf` beside every read of
 * the jobs in line, since a job that waits for its machine is in none of those lists and runs once more. One a person
 * cancelled does not, so it keeps nothing back.
 */
export async function jobIsLive(queue, job) {
	const state = await job.getState();
	if (state !== "failed") return UNDER_WAY.has(state);
	const redis = await queue.client;
	const wait = redis ? await lostWaitOf({ redis, queue: queue.name, job }) : null;
	return wait !== null && !wait.row.cancelled;
}
export async function lostJobsOf(queue) {
	const redis = await queue.client;
	if (!redis) return [];
	const out = [];
	for (const { row } of await lostRows(redis)) {
		if (row.queue !== queue.name || row.cancelled) continue;
		const job = await queue.getJob(row.id);
		if (job && bornOf(job) === row.born) out.push(job);
	}
	return out;
}

/**
 * A person cancels `job`, which failed and waits for its machine: `cancelled`, and its machine's worker ends it in words at its
 * next turn, without a run whatever that machine does; `going`, it is being given back this moment; null, it does not wait.
 */
export async function cancelLost({ redis, queue, job }) {
	for (let i = 0; i < 3; i++) {
		const wait = await lostWaitOf({ redis, queue, job });
		if (wait === null) return null;
		if (wait.row.cancelled) return "cancelled";
		if (wait.row.going) return "going";
		if (await replaceLost(redis, wait.host, wait.field, wait.raw, { ...wait.row, cancelled: true })) return "cancelled";
	}
	return "going";
}
