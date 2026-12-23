/**
 * A job lost to its machine runs again, once (issue #1422, REQ-HOST-FAULT-RUNS-AGAIN-ONCE, DES-HOST-FAULT-IS-NOT-THE-TASKS):
 * one that ended for good as `stalled`, as `worker-error` or as another infrastructure failure while Docker did not answer
 * or the disk had no room goes back in line when the machine is well again.
 *
 * CONST-RETRY-INFRA-ONLY, kept four ways:
 *   - only a failure the queue already retries (`InfraRetry`, a throw with no reason, a stall), of a job whose queue
 *     options allow a second attempt, never a returned refusal, and never one a signed provider failure explains;
 *   - only with the machine's fault SEEN by this worker as the attempt ended: a daemon that did not answer, or a disk with
 *     no room at all (the disk hold alone is not one: a job that fails while there is still 4% free failed by itself);
 *   - once for a job, whatever happens next: one script takes the claim and files the job, and the claim outlives the job;
 *   - and only once its container is proven gone on the machine that ran it. Where that is another machine's, or not
 *     known, the job fails as it always did.
 *
 * CONST-BUDGET-BEFORE-TOKENS. The next attempt passes every gate again. Its place in the run count is the one the lost
 * attempt still holds (`slotKept`), so one job is not counted twice; a slot not known to be held is reserved anew, the safe
 * side. The lost attempt's dollars stay charged and the next attempt reserves its own: what a lost container spent is
 * unknown, so nothing is given back (the floor a durable run's crashed hold has too).
 *
 * WHERE A WIDER RULE ATTACHES (issue #1580, one fault and one request): `adopt` is the one place a failure is judged the
 * machine's, with `cause` one closed word, and `host:retry:<host>` the one list of the jobs that wait for it.
 */
import { isForgeKind } from "./forges.mjs";
import { STALLED_FAILED_REASON } from "./index.mjs";
import { CONTAINER_EXIT_UNKNOWN, CONTAINER_INFRA_EXIT, RECORD_REASON_RE, WORKER_ERROR } from "./record-reason.mjs";

export const HOST_FAULT_CAUSES = Object.freeze(["docker-not-answering", "disk-full"]);
export const HOST_RETRY_TTL_S = 35 * 86_400;
export const HOST_RETRY_GIVE_UP_MS = 24 * 3_600_000;
/** The machine must have been well this long: a daemon that comes and goes gets no job back between. */
export const HOST_WELL_MS = 30_000;
/** How far back a fault explains a stall, whose own start is not known: the queue notices one within minutes. */
export const STALL_LOOK_BACK_MS = 15 * 60_000;
/** How long before its end a fault still explains any other failure. */
export const END_LOOK_BACK_MS = 60_000;
export const HOST_RETRY_LIST_MAX = 200;
export const hostRetryKey = (host) => `host:retry:${host}`;
/** When this machine was last seen not well, for the worker that starts after the one that saw it. */
const faultKey = (host) => `host:fault:${host}`;
const claimKey = (queue, id) => `host:retried:${queue}:${id}`;
const ranKey = (queue, id) => `host:ran:${queue}:${id}`;
const RAN_TTL_S = 2 * 86_400;
const SECOND_LOOK_MS = 3_000;
const NEVER_STARTED = "container-never-started";
const REASONS = new Set([CONTAINER_INFRA_EXIT, CONTAINER_EXIT_UNKNOWN, NEVER_STARTED, WORKER_ERROR]);
/** A failure's reason as the run record has it: a throw with no reason token of its own is `worker-error`. */
const reasonOf = (err) => (typeof err?.reason === "string" && RECORD_REASON_RE.test(err.reason) ? err.reason : WORKER_ERROR);

// The claim and the job's place in the list, together or not at all: a claim alone would lose the job.
const ADOPT = "if redis.call('EXISTS', KEYS[1]) == 1 or redis.call('HLEN', KEYS[2]) >= tonumber(ARGV[4]) then return 0 end redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3]) redis.call('HSET', KEYS[2], ARGV[2], ARGV[1]) return 1";

const idOf = (job) => `${job.queueName} ${job.id}`;

/** One waiting job as filed, through its closed shape, or null. */
export function parseLost(raw) {
	let v;
	try { v = JSON.parse(raw); } catch { return null; }
	const text = (s, max = 200) => typeof s === "string" && s !== "" && s.length <= max;
	if (v === null || typeof v !== "object" || v.v !== 1 || !text(v.queue) || !text(v.id) || !Number.isSafeInteger(v.attemptsMade) || !Number.isSafeInteger(v.at) || !HOST_FAULT_CAUSES.includes(v.cause)) return null;
	if (!(v.container === null || text(v.container)) || !(v.venue === null || text(v.venue, 64)) || typeof v.slotKept !== "boolean") return null;
	return { v: 1, queue: v.queue, id: v.id, attemptsMade: v.attemptsMade, at: v.at, cause: v.cause, container: v.container, venue: v.venue, slotKept: v.slotKept, reason: typeof v.reason === "string" ? v.reason : null };
}

export function makeHostOutage({
	redis,
	host,
	// Whether this machine's runtime answers now: `async () => boolean`.
	answers,
	// Whether a disk of this machine has no room now.
	diskFull = () => false,
	// `(job) => { name, venue }` of the job's container, and the venue's own gone-check, `(name, venue, { force })`: true, false or null.
	containerOf,
	containerGone,
	// `(name) => Queue`.
	queueOf,
	// What a retry keeps for the job, after BullMQ took it back (its model attempt's record).
	afterRetry = async () => {},
	// `(job) => {}`: tell the job's item, and end the job as any failure ends where it waited a day.
	tell = async () => {},
	giveUp = () => {},
	log = () => {},
	now = () => Date.now(),
	sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
	// When the machine was last seen not well, and since when it is.
	let lastFault = -Infinity, cause = null, wellSince = null, draining = null;
	// Jobs of this process whose earlier attempt still holds its run slot.
	const slots = new Set();

	/** Ask the machine now, and remember a fault. */
	async function look(answered = null) {
		const at = now();
		const up = answered ?? (await Promise.resolve().then(answers).catch(() => false)) === true;
		const why = !up ? "docker-not-answering" : diskFull() ? "disk-full" : null;
		if (why === null) wellSince ??= at;
		else {
			lastFault = at; cause = why; wellSince = null;
			void Promise.resolve().then(() => redis.set(faultKey(host), JSON.stringify({ at, cause }), "PX", STALL_LOOK_BACK_MS)).catch(() => {});
		}
		return why;
	}

	/** The same, twice where it answers: a daemon that goes down stops its containers before it stops answering. */
	async function probe() {
		if ((await look()) !== null) return;
		await sleep(SECOND_LOOK_MS);
		await look();
	}

	/** Whether `job`'s failure is one this module may give back: pure, so the listener stays synchronous for every other. */
	function candidate(job, err, { stalled = false } = {}) {
		const d = job?.data;
		if (!job?.id || typeof job.queueName !== "string" || !d || !(d.kind === "local" || isForgeKind(d.kind))) return false;
		if (!(Number(job.opts?.attempts) > 1) || d.recoveryOf !== undefined || d.localEvent) return false;
		// `UnrecoverableError` is the queue's word for a failure nothing retries; a stall is the one it says of itself.
		return stalled || (err?.name !== "UnrecoverableError" && !err?.piDispatchConfig && !err?.providerFailure && REASONS.has(reasonOf(err)));
	}

	/** A failed attempt the queue tries again by itself: its fault and its kept slot are remembered for the last one. */
	async function note(job, err) {
		if (err?.budgetReserved === true && job?.id) slots.add(idOf(job));
		if (candidate(job, err)) await probe();
	}
	/** The job ended, and nothing here gives it back. */
	const ended = (job) => void slots.delete(idOf(job ?? {}));

	/** This machine starts `job`, or its run slot was taken or given back: the mark a later stall is judged by, by whom it ran. */
	function ran(job, slot = false) {
		if (!job?.id) return;
		void Promise.resolve().then(() => redis.set(ranKey(job.queueName, job.id), JSON.stringify({ host, slot }), "EX", RAN_TTL_S)).catch(() => {});
	}
	async function lastRun(job) {
		try {
			const v = JSON.parse(await redis.get(ranKey(job.queueName, job.id)));
			return v?.host === host ? { slot: v.slot === true } : null;
		} catch { return null; }
	}

	/**
	 * A job that ended for good: true where it waits here for the machine to be well, and then nothing else says that it
	 * ended. A stalled one must have run on this machine: another's container cannot be proven gone from here.
	 */
	async function adopt(job, err, { stalled = false } = {}) {
		if (!candidate(job, err, { stalled })) return false;
		const mine = stalled ? await lastRun(job) : { slot: false };
		if (mine === null) return false;
		const since = stalled ? now() - STALL_LOOK_BACK_MS : Math.max(now() - END_LOOK_BACK_MS, Number.isFinite(job.processedOn) ? job.processedOn : now());
		if (stalled && lastFault < since) try {
			// A worker that died with the machine: what it saw, for the one that started since.
			const seen = JSON.parse(await redis.get(faultKey(host)));
			if (Number.isSafeInteger(seen?.at) && seen.at <= now() && seen.at > lastFault && HOST_FAULT_CAUSES.includes(seen.cause)) { lastFault = seen.at; cause = seen.cause; }
		} catch { /* asked below */ }
		if (lastFault < since) await probe();
		if (lastFault < since) return false;
		const at = containerOf(job);
		if (!at) return false;
		const entry = { v: 1, queue: job.queueName, id: String(job.id), attemptsMade: job.attemptsMade, at: now(), cause, container: at.name, venue: at.venue, slotKept: slots.has(idOf(job)) || err?.budgetReserved === true || mine.slot, reason: stalled ? "stalled" : reasonOf(err) };
		let took = 0;
		try {
			took = await redis.eval(ADOPT, 2, claimKey(entry.queue, entry.id), hostRetryKey(host), JSON.stringify(entry), `${entry.queue} ${entry.id}`, String(HOST_RETRY_TTL_S), String(HOST_RETRY_LIST_MAX));
		} catch {
			return false;
		}
		if (Number(took) !== 1) return false;
		ended(job);
		log("job_waits_for_machine", { jobId: entry.id, cause: entry.cause, reason: entry.reason });
		await Promise.resolve().then(() => tell(job)).catch(() => {});
		return true;
	}

	async function giveBack(field, raw) {
		const entry = parseLost(raw);
		const drop = () => redis.hdel(hostRetryKey(host), field);
		if (entry === null) return void (await drop());
		const queue = queueOf(entry.queue);
		// The job as it failed, or somebody else has dealt with it: a person's retry, a removal, a later attempt.
		const same = async () => {
			const job = await queue.getJob(entry.id);
			return job && job.attemptsMade === entry.attemptsMade && (await job.getState()) === "failed" ? job : null;
		};
		const job = await same();
		if (job === null) return void (await drop());
		if (now() - entry.at > HOST_RETRY_GIVE_UP_MS) {
			await drop();
			log("job_wait_given_up", { jobId: entry.id, cause: entry.cause });
			return giveUp(job, entry);
		}
		// PROVEN GONE, on this machine, which ran it: `force` removes one that still runs, since its job has ended.
		if ((await containerGone(entry.container, entry.venue, { force: true })) !== true) return;
		const again = await same();
		if (again === null) return void (await drop());
		if (entry.slotKept) await redis.set(slotKey(entry.queue, entry.id), String(entry.attemptsMade), "EX", HOST_RETRY_TTL_S);
		await again.retry("failed");
		await drop();
		log("job_runs_again", { jobId: entry.id, cause: entry.cause });
		await afterRetry(again);
	}

	/** Give the waiting jobs back, one after another, once the machine has been well for `HOST_WELL_MS`. */
	function drain() {
		return (draining ??= (async () => {
			const rows = await redis.hgetall(hostRetryKey(host));
			if (Object.keys(rows).length === 0 || (await look()) !== null || now() - wellSince < HOST_WELL_MS) return;
			for (const [field, raw] of Object.entries(rows)) {
				try { await giveBack(field, raw); } catch (error) { log("job_give_back_failed", { code: typeof error?.code === "string" ? error.code : "error" }); }
			}
		})().catch(() => {}).finally(() => { draining = null; }));
	}

	/**
	 * What a failed job left running on this machine is stopped (the issue's 08:47 case): a job another worker's queue
	 * failed as stalled while its processor still works here. Its owner has read that it failed, so it writes nothing more.
	 * One this worker saw stall itself (`seenHere`) is let finish: what it does is what its item is told.
	 */
	async function stopLost(live, seenHere = () => false) {
		for (const { job, attempt } of live) {
			if (seenHere(job)) continue;
			try {
				const kept = await queueOf(job.queueName).getJob(job.id);
				if (!kept?.finishedOn || kept.timestamp !== job.timestamp || !(kept.attemptsMade >= attempt) || kept.failedReason !== STALLED_FAILED_REASON) continue;
				const at = containerOf(job);
				if (at && (await containerGone(at.name, at.venue, { force: true })) === true) log("job_container_stopped", { jobId: String(job.id), reason: "failed-elsewhere" });
			} catch { /* the next turn */ }
		}
	}

	return {
		look, candidate, note, ran, adopt, ended, drain, stopLost,
		/** Whether this very attempt of `job` goes on under the run slot its lost one holds. */
		async slotKept(job) {
			try { return Number(await redis.get(slotKey(job.queueName, job.id)) ?? NaN) === job.attemptsMade; } catch { return false; }
		},
	};
}
function slotKey(queue, id) {
	return `host:retry-slot:${queue}:${id}`;
}
