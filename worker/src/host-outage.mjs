/**
 * A job lost to its machine runs again, once (issue #1422, REQ-HOST-FAULT-RUNS-AGAIN-ONCE, DES-HOST-FAULT-IS-NOT-THE-TASKS):
 * one whose last attempt was cut short, or never started, because its container runtime did not answer or a disk had no
 * room goes back in line when the machine is well again.
 *
 * NO PROOF, NO RETRY. A container that a dead daemon left behind may finish its work, and push it, with nobody looking
 * (measured: `kill -9` of dockerd). So the fault is only the reason to look; what decides is that the container was cut short:
 *   - it never started (`container-never-started`, the verdict the refund trusts, or a throw before it was asked for);
 *   - its client saw it end by a signal (exit 137 or 143);
 *   - or, once the runtime answers, it is found still running and is removed, or the runtime says that it ended by one
 *     (`cutShort`, disk-docker.mjs).
 * Anything else, a runner that ended itself (`container-infra-exit`) before all, is no proof: the job ends in words, and a
 * person decides.
 *
 * CONST-RETRY-INFRA-ONLY, kept besides:
 *   - only a failure the queue already retries (`InfraRetry`, a stall), of a job whose queue options allow a second attempt,
 *     never a returned refusal, and never one a signed provider failure explains;
 *   - only with the fault SEEN by this worker, on the job's own venue, after this attempt began and as it ended (the disk
 *     hold alone is not one: a job that fails while there is still 4% free failed by itself);
 *   - once for a job, whatever happens next: one script takes the claim and files the job, and the claim outlives the job;
 *   - and only once its container is proven gone on the machine that ran it.
 *
 * CONST-BUDGET-BEFORE-TOKENS. The next attempt passes every gate again. Its place in the run count is the one the lost
 * attempt still holds (`slotKept`), so one job is not counted twice; a slot not known to be held is reserved anew, the safe
 * side. The lost attempt's dollars stay charged and the next attempt reserves its own: what a lost container spent is
 * unknown, so nothing is given back (the floor a durable run's crashed hold has too).
 *
 * THE JOB HAS NOT ENDED WHILE IT WAITS. The processor asks (`judge`) BEFORE it records its last attempt, so nothing that a
 * job's end does is done: its folder's task, its work record, its status comment and its inbox stay as the queue's own retry
 * leaves them. A job that then does not run again ends through `giveUp`, with the word for why.
 *
 * WHERE A WIDER RULE ATTACHES (issue #1580, one fault and one request): `judge` is the one place a failure is held to be the
 * machine's, with `cause` one closed word, and `host:retry:<host>` the one list of the jobs that wait for it.
 */
import { CUT_SHORT_EXITS } from "./disk-docker.mjs";
import { isForgeKind } from "./forges.mjs";
import { HOST_FAULT_CAUSES, HOST_RETRY_HOSTS_KEY, hostRetryKey, lostClaimKey, lostField, lostRows, parseLost, replaceLost } from "./host-lost.mjs";
import { STALLED_FAILED_REASON } from "./index.mjs";
import { CONTAINER_EXIT_UNKNOWN, RECORD_REASON_RE, WORKER_ERROR } from "./record-reason.mjs";

export { HOST_FAULT_CAUSES, hostRetryKey, parseLost } from "./host-lost.mjs";
export const HOST_RETRY_TTL_S = 35 * 86_400;
export const HOST_RETRY_GIVE_UP_MS = 24 * 3_600_000;
/** How long past that day a job's own machine has it to itself; then any worker ends it. */
export const HOST_RETRY_OTHERS_MS = 5 * 60_000;
/** The machine must have been well this long: a daemon that comes and goes gets no job back between. */
export const HOST_WELL_MS = 30_000;
/** How far back a fault explains a stall: the queue notices one within minutes. */
export const STALL_LOOK_BACK_MS = 15 * 60_000;
/** How long before its end a fault still explains any other failure. */
export const END_LOOK_BACK_MS = 60_000;
export const HOST_RETRY_LIST_MAX = 200;
/** Why a job that waited does not run again: its day is over, nothing shows that it was cut short, or a person said so. */
export const HOST_WAIT_ENDS = Object.freeze(["host-wait-expired", "host-cut-unproven", "operator-cancel"]);
const [NOT_ANSWERING, DISK_FULL] = HOST_FAULT_CAUSES;
/** When this machine was last seen not well, for the worker that starts after the one that saw it. */
const faultKey = (host) => `host:fault:${host}`;
const ranKey = (job) => `host:ran:${lostField(job.queueName, job)}`;
const slotKey = (job) => `host:retry-slot:${lostField(job.queueName, job)}`;
const RAN_TTL_S = 2 * 86_400;
const SECOND_LOOK_MS = 3_000;
const VALKEY_READ_MS = 2_000;
const SLOTS_KEPT = 1_000;
const NEVER_STARTED = "container-never-started";
/** A `docker run` that lost its daemon while the container went on (processor.mjs): what a killed daemon looks like. */
const DETACHED = "container-detached";
const REASONS = new Set([CONTAINER_EXIT_UNKNOWN, DETACHED, NEVER_STARTED, WORKER_ERROR]);
/** The venues whose runtime can be asked what became of a container. */
const VENUES = new Set(["local", "podman"]);
/** A failure's reason as the run record has it: a throw with no reason token of its own is `worker-error`. */
const reasonOf = (err) => (typeof err?.reason === "string" && RECORD_REASON_RE.test(err.reason) ? err.reason : WORKER_ERROR);

// The claim and the job's place in the list, together or not at all: a claim alone would lose the job.
const ADOPT = "if redis.call('EXISTS', KEYS[1]) == 1 or redis.call('HLEN', KEYS[2]) >= tonumber(ARGV[4]) then return 0 end redis.call('SADD', KEYS[3], ARGV[5]) redis.call('EXPIRE', KEYS[3], ARGV[3]) redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3]) redis.call('HSET', KEYS[2], ARGV[2], ARGV[1]) return 1";

const idOf = (job) => lostField(job.queueName, job);

export function makeHostOutage({
	redis,
	host,
	// Whether the runtime of a venue answers now: `async (venue, container) => boolean`.
	answers,
	// Whether a disk of this machine has no room now.
	diskFull = () => false,
	// `(job) => { name, venue }` of the job's container; the venue's own gone-check, `(name, venue, { force })`; and whether the
	// container that began at `since` was cut short, `(name, venue, since)`: each true, false or null (not known yet).
	containerOf,
	containerGone,
	cutShort = async () => false,
	// `(name) => Queue`.
	queueOf,
	// What a retry keeps for the job, after BullMQ took it back (its model attempt's record).
	afterRetry = async () => {},
	// `(job) => {}`: tell the job's item. `(job, entry, why) => {}`: end the job as any failure ends, `why` of HOST_WAIT_ENDS.
	tell = async () => {},
	giveUp = () => {},
	log = () => {},
	now = () => Date.now(),
	sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	readMs = VALKEY_READ_MS,
}) {
	// A Docker that is down may have taken Valkey with it, and a job's end waits for no read of it.
	const read = (key) => new Promise((resolve) => {
		const timer = setTimeout(() => resolve(null), readMs);
		Promise.resolve().then(() => redis.get(key)).catch(() => null).then((v) => { clearTimeout(timer); resolve(v ?? null); });
	});
	// When each part of the machine (a venue's runtime, or `disk`) was last seen not well, and since when each venue is.
	const faults = new Map(), wellSince = new Map();
	let draining = null;
	// Jobs of this process whose earlier attempt still holds its run slot.
	const slots = new Set();

	/** Ask the machine now, for one venue, and remember a fault. */
	async function look(venue = "local", container = null) {
		const at = now();
		const up = (await Promise.resolve().then(() => answers(venue, container)).catch(() => false)) === true;
		const why = !up ? NOT_ANSWERING : diskFull() ? DISK_FULL : null;
		if (why === null) { if (!wellSince.has(venue)) wellSince.set(venue, at); return null; }
		const part = why === DISK_FULL ? "disk" : venue;
		faults.set(part, at);
		if (part === "disk") wellSince.clear();
		else wellSince.delete(venue);
		void Promise.resolve().then(() => redis.set(faultKey(host), JSON.stringify({ at, part }), "PX", STALL_LOOK_BACK_MS)).catch(() => {});
		return why;
	}

	/** The same, twice where it answers: a daemon that goes down stops its containers before it stops answering. */
	async function probe(venue, container) {
		if ((await look(venue, container)) !== null) return;
		await sleep(SECOND_LOOK_MS);
		await look(venue, container);
	}

	/** Whether `job`'s failure is one this module may give back: pure, so the listener stays synchronous for every other. */
	function candidate(job, err, { stalled = false } = {}) {
		const d = job?.data;
		if (!job?.id || typeof job.queueName !== "string" || !d || !(d.kind === "local" || isForgeKind(d.kind))) return false;
		if (!(Number(job.opts?.attempts) > 1) || d.recoveryOf !== undefined || d.localEvent) return false;
		// A stall is the one failure the queue says of itself.
		return stalled || (err?.name === "InfraRetry" && !err.piDispatchConfig && !err.providerFailure && REASONS.has(reasonOf(err)));
	}

	/** A failed attempt the queue tries again by itself: its fault and its kept slot are remembered for the last one. */
	async function note(job, err) {
		if (err?.budgetReserved === true && job?.id) {
			slots.add(idOf(job));
			if (slots.size > SLOTS_KEPT) slots.delete(slots.values().next().value);
		}
		const at = candidate(job, err) ? containerOf(job) : null;
		if (at) await probe(at.venue, at.name);
	}
	/** The job ended, and nothing here gives it back. */
	const ended = (job) => void (job?.id && slots.delete(idOf(job)));

	/** This machine starts `job`, or its run slot was taken or given back: the mark a later stall is judged by, by whom it ran and since when. */
	function ran(job, slot = false) {
		if (!job?.id) return;
		const at = Number.isSafeInteger(job.processedOn) ? job.processedOn : now();
		void Promise.resolve().then(() => redis.set(ranKey(job), JSON.stringify({ host, slot, at }), "EX", RAN_TTL_S)).catch(() => {});
	}
	async function lastRun(job) {
		try {
			const v = JSON.parse(await read(ranKey(job)));
			return v?.host === host && Number.isSafeInteger(v.at) ? { slot: v.slot === true, at: v.at } : null;
		} catch { return null; }
	}

	/** The fault seen since `since` that a job of `venue` can have met, or null; a worker that died with the machine left its own. */
	async function faultSince(since, venue, container, stalled) {
		const known = () => (faults.get(venue) >= since ? NOT_ANSWERING : faults.get("disk") >= since ? DISK_FULL : null);
		if (known() === null && stalled) try {
			const seen = JSON.parse(await read(faultKey(host)));
			if (Number.isSafeInteger(seen?.at) && seen.at <= now() && ["disk", ...VENUES].includes(seen.part) && !(faults.get(seen.part) >= seen.at)) faults.set(seen.part, seen.at);
		} catch { /* asked below */ }
		if (known() === null) await probe(venue, container);
		return known();
	}

	/**
	 * Whether a last attempt's failure is the machine's: the row it would wait by, or null. `asked`: whether a container was
	 * asked for at all; `cause`: the fault, where the attempt's own record already names it. It files nothing.
	 */
	async function judge(job, err, { stalled = false, asked = true, cause = null } = {}) {
		if (!candidate(job, err, { stalled })) return null;
		const at = containerOf(job);
		if (!at || !VENUES.has(at.venue)) return null;
		// A stalled one must have run on this machine: another's container cannot be proven gone from here.
		const mine = stalled || cause !== null ? await lastRun(job) : { slot: false, at: Number.isSafeInteger(job.processedOn) ? job.processedOn : now() };
		if (mine === null) return null;
		if ((await read(lostClaimKey(job.queueName, job))) !== null) return null;
		const reason = stalled ? "stalled" : reasonOf(err), signalled = !stalled && CUT_SHORT_EXITS.includes(err?.exitCode);
		// A client that lost its container is the fault itself, however soon the runtime was back. A signal is the machine's only
		// where the runtime goes down with it, NOW: a person's kill, a timeout or a kill for memory sends the same one.
		const since = signalled ? now() : Math.max(now() - (stalled ? STALL_LOOK_BACK_MS : END_LOOK_BACK_MS), mine.at);
		const fault = cause ?? (reason === DETACHED ? NOT_ANSWERING : await faultSince(since, at.venue, at.name, stalled));
		if (!HOST_FAULT_CAUSES.includes(fault) || (signalled && fault !== NOT_ANSWERING)) return null;
		return {
			v: 1, host, queue: job.queueName, id: String(job.id), born: Number.isSafeInteger(job.timestamp) ? job.timestamp : 0, attemptsMade: job.attemptsMade, at: now(), began: mine.at, cause: fault, container: at.name, venue: at.venue, reason,
			slotKept: slots.has(idOf(job)) || err?.budgetReserved === true || mine.slot,
			// Podman says nothing of a container that is gone; Docker does, and its word stands.
			proven: !stalled && (reason === NEVER_STARTED || !asked || signalled || (err?.cutShort === true && at.venue !== "local")),
		};
	}

	/** A job that ended for good: true where it waits here for the machine to be well, and then nothing else says that it ended. */
	async function adopt(job, err, options = {}) {
		// What the processor judged stands, in both directions: its record was written by it.
		const judged = err?.hostWait === undefined ? await judge(job, err, options) : err.hostWait;
		if (!judged) return false;
		const entry = { ...judged, attemptsMade: job.attemptsMade, at: now() };
		let took = 0;
		try {
			took = await redis.eval(ADOPT, 3, lostClaimKey(entry.queue, job), hostRetryKey(host), HOST_RETRY_HOSTS_KEY, JSON.stringify(entry), lostField(entry.queue, job), String(HOST_RETRY_TTL_S), String(HOST_RETRY_LIST_MAX), host);
		} catch {
			return false;
		}
		if (Number(took) !== 1) return false;
		ended(job);
		log("job_waits_for_machine", { jobId: entry.id, cause: entry.cause, reason: entry.reason });
		await Promise.resolve().then(() => tell(job)).catch(() => {});
		return true;
	}

	/** One row's turn. `of`: another machine's, only ever one whose promised day is over, which is anybody's to end. */
	async function turnOf(field, raw, states, of = host) {
		const entry = parseLost(raw);
		const become = (next) => replaceLost(redis, of, field, raw, next);
		if (entry === null) return void (await become(null));
		const queue = queueOf(entry.queue);
		// The job as it failed, or somebody else has dealt with it: a person's retry, a removal, a later attempt.
		const same = async () => {
			const job = await queue.getJob(entry.id);
			return job && job.timestamp === entry.born && job.attemptsMade === entry.attemptsMade && (await job.getState()) === "failed" ? job : null;
		};
		const job = await same();
		if (job === null) return void (await become(null));
		const end = async (why) => {
			if (!(await become(null))) return;
			log("job_wait_ended", { jobId: entry.id, cause: entry.cause, reason: why });
			return giveUp(job, entry, why);
		};
		// A person's word and the promised day come first: neither waits for a machine that never answers again.
		if (entry.cancelled) return end("operator-cancel");
		if (now() - entry.at > HOST_RETRY_GIVE_UP_MS) return end("host-wait-expired");
		if (!states.has(entry.venue)) states.set(entry.venue, await look(entry.venue, entry.container));
		const state = states.get(entry.venue);
		if (state === NOT_ANSWERING) return;
		if (!entry.proven) {
			// At once, not after `HOST_WELL_MS`: one that still runs would finish meanwhile, and a daemon forgets its events.
			const cut = await cutShort(entry.container, entry.venue, entry.began);
			if (cut === null) return;
			if (cut !== true) return end("host-cut-unproven");
			return void (await become({ ...entry, proven: true }));
		}
		if (state !== null || now() - wellSince.get(entry.venue) < HOST_WELL_MS) return;
		// PROVEN GONE, on this machine, which ran it: `force` removes one that still runs, since its job has ended.
		if ((await containerGone(entry.container, entry.venue, { force: true })) !== true) return;
		// Marked first, so that a cancel either stops the retry or is told that it comes too late.
		if (!(await become({ ...entry, going: true }))) return;
		const drop = () => redis.hdel(hostRetryKey(host), field);
		const again = await same();
		if (again === null) return void (await drop());
		if (entry.slotKept) await redis.set(slotKey({ queueName: entry.queue, id: entry.id, timestamp: entry.born }), String(entry.attemptsMade), "EX", HOST_RETRY_TTL_S);
		await again.retry("failed");
		await drop();
		log("job_runs_again", { jobId: entry.id, cause: entry.cause });
		await afterRetry(again);
	}

	/** The waiting jobs, one after another: given back once the machine has been well for `HOST_WELL_MS`, or ended. */
	function drain() {
		return (draining ??= (async () => {
			const states = new Map();
			const turn = async (field, raw, of) => {
				try { await turnOf(field, raw, states, of); } catch (error) { log("job_give_back_failed", { code: typeof error?.code === "string" ? error.code : "error" }); }
			};
			for (const [field, raw] of Object.entries(await redis.hgetall(hostRetryKey(host)))) await turn(field, raw, host);
			// A machine that is gone, or that has another name since, ends none of its own. The row goes to one of them alone.
			for (const { host: of, field, raw, row } of await lostRows(redis)) if (of !== host && now() - row.at > HOST_RETRY_GIVE_UP_MS + HOST_RETRY_OTHERS_MS) await turn(field, raw, of);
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
		look, candidate, judge, note, ran, adopt, ended, drain, stopLost,
		/** Whether this very attempt of `job` goes on under the run slot its lost one holds. */
		async slotKept(job) {
			try { return Number(await redis.get(slotKey(job)) ?? NaN) === job.attemptsMade; } catch { return false; }
		},
	};
}
