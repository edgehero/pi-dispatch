import { gateConsumer, observeConsumer } from "./bullmq-internals.mjs";
import { CONSUMER_HEALTH_VERSION, CONSUMER_ROLES } from "./consumer-health.mjs";
import { scrubCredentials } from "./redact.mjs";

/** Why a worker takes no new job while its machine is retired, or given another name (machine-wiring.mjs): each ends this process. */
export const RETIRE_HOLD = "machine-retire";
export const RENAME_HOLD = "machine-rename";
/** The same while the jobs of a worker whose consumer died finish, before it restarts (issue #1595). */
export const FAILED_HOLD = "consumer-failed";

/**
 * A side consumer that died is replaced this often in this period, and a worker whose side consumer dies more often restarts
 * (issue #1595). What it was still doing gets `REPLACE_REST_MS`: two of one role never run beside each other.
 */
export const REPLACE_MAX = 3;
export const REPLACE_PERIOD_MS = 10 * 60_000;
export const REPLACE_REST_MS = 10 * 60_000;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); });

/**
 * All consumers share one fatal callback; a socket close that will reconnect is not a fatal event. Nor is the death of a consumer
 * attached with a `replace` (issue #1595), until it dies more than `REPLACE_MAX` times in `REPLACE_PERIOD_MS`: that one takes no
 * job, so the jobs of the others go on.
 */
export function makeConsumerSupervisor({ onFatal = () => {}, onReplaced = () => {}, now = Date.now, monotonic = () => performance.now(), wait = pause } = {}) {
	const entries = new Map();
	const replacedAt = new Map();
	let stopping = false;
	let failed = false;
	// Issue #1422: why this worker takes no new job now, by the caller's own word (`disk`). A worker's own hold: it never
	// pauses a queue, which is every host's, and it is no person's pause, so neither ends the other.
	const holds = new Set();
	function fail(entry, reason) {
		if (stopping || entry.closing || entry.replacing || failed) return;
		const ended = reason === "connection-ended" ? entry.observer?.ended() : null;
		const fault = { role: entry.role, reason, ...(ended ? { client: ended.client, lastError: ended.lastError === null ? null : scrubCredentials(ended.lastError) } : {}) };
		if (entry.replace !== null && mayReplace(entry.role)) {
			entry.replacing = true;
			void replaceDead(entry, fault);
			return;
		}
		fatal(entry, fault);
	}
	function fatal(entry, fault) {
		if (stopping || failed) return;
		entry.state = "failed";
		entry.replacing = false;
		failed = true;
		// Defer until the constructor's caller has its worker and teardown closure, also for an already-ended client.
		queueMicrotask(() => { if (!stopping) onFatal(fault); });
	}
	function mayReplace(role) {
		const at = monotonic();
		const recent = (replacedAt.get(role) ?? []).filter((then) => at - then < REPLACE_PERIOD_MS);
		if (recent.length >= REPLACE_MAX) return false;
		replacedAt.set(role, [...recent, at]);
		return true;
	}
	/** A new consumer in the place of `entry`, once what the dead one still did has ended. What cannot be replaced is fatal after all. */
	async function replaceDead(entry, fault) {
		const from = monotonic();
		while (entry.active > 0 && monotonic() - from < REPLACE_REST_MS && !stopping) await wait(250);
		if (stopping || failed || entry.closing) return;
		if (entry.active > 0) return fatal(entry, fault);
		entry.closing = true;
		entry.observer.close();
		entries.delete(entry.role);
		void Promise.resolve().then(() => entry.worker.close()).catch(() => {});
		try {
			entry.replace();
			if (!entries.has(entry.role)) throw new Error("no consumer took the role");
		} catch {
			// Its row stays, as failed: a role that is simply gone would read as unknown.
			if (!entries.has(entry.role)) entries.set(entry.role, entry);
			return fatal(entry, fault);
		}
		onReplaced({ ...fault, replaced: replacedAt.get(entry.role).length });
	}
	const atRest = () => [...entries.values()].every((entry) => entry.gate.busy() === 0 && (entry.role === "sandbox" || entry.active <= 0));
	return {
		/** `replace` makes and attaches a new consumer of `role`: only for one that takes no job. */
		attach(worker, role, { replace = null } = {}) {
			if (!CONSUMER_ROLES.includes(role) || entries.has(role)) throw new Error("invalid consumer role");
			const entry = { role, replace, replacing: false, worker, state: "starting", active: 0, waiting: new Set(), closing: stopping, lastFetchAt: null, lastSuccessAt: null, lastTakenAt: null, fetchMono: null, successMono: null };
			const success = () => { entry.lastSuccessAt = now(); entry.successMono = monotonic(); };
			const observer = observeConsumer(worker, {
				fetch: () => { entry.lastFetchAt = now(); entry.fetchMono = monotonic(); },
				success,
				taken: () => { entry.active++; entry.lastTakenAt = now(); success(); },
				// Issue #1567: a job that waits paused was taken off the count as it began to (`waits`), and its end takes off nothing.
				finished: (jobId) => { if (!entry.waiting.delete(jobId)) entry.active--; },
				connection: () => { if (observer.connection() === "ended") fail(entry, "connection-ended"); },
			});
			entry.observer = observer;
			// Outside the observer's wrappers, so a fetch held at the gate counts as no fetch. The sandbox consumer takes a
			// person's requests to open a kept run, never a job, so no hold shuts it.
			entry.gate = role === "sandbox" ? { shut() {}, open() {}, isShut: () => false, busy: () => 0, end() {} } : gateConsumer(worker);
			if (holds.size > 0) entry.gate.shut();
			entries.set(role, entry);
			const close = worker.close.bind(worker);
			worker.close = (...args) => { entry.closing = true; observer.close(); entry.gate.end(); return close(...args); };
			if (observer.connection() === "ended") fail(entry, "connection-ended");
			// Explicit run after listeners exist. The promise covers both an unexpected return and a rejection.
			const run = worker.run.bind(worker);
			// Resume invokes run again inside BullMQ. Supervise every invocation, not only the boot promise.
			worker.run = () => Promise.resolve().then(() => {
				if (entry.closing || stopping) return;
				entry.state = "running";
				return run();
			}).then(() => {
				if (!worker.isPaused?.()) fail(entry, "loop-ended");
			}, () => fail(entry, "loop-rejected"));
			entry.run = worker.run();
			return worker;
		},
		/** Take no new job, for `reason`, until `release(reason)`; running jobs go on. Nothing once this worker stops. */
		hold(reason) {
			if (stopping || holds.has(reason)) return false;
			holds.add(reason);
			for (const entry of entries.values()) entry.gate.shut();
			return true;
		},
		/** The end of `reason`'s hold: pickup goes on at once where no other reason holds it. */
		release(reason) {
			if (!holds.delete(reason)) return false;
			if (holds.size === 0) for (const entry of entries.values()) entry.gate.open();
			return true;
		},
		holds: () => [...holds],
		/** Whether this worker runs no job now, one that waits paused left out, as `idle` says. */
		atRest,
		/**
		 * When this worker runs no job any more under `reason`'s hold: true, or false where the hold ended first. Ends nothing. One that
		 * waits paused is not waited for (issue #1567); one that works again without a slot is, which the gate knows nothing of (`active`).
		 */
		async idle(reason, { everyMs = 250, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); }) } = {}) {
			for (;;) {
				if (!holds.has(reason)) return false;
				if (atRest()) return true;
				await wait(everyMs);
			}
		},
		/** Issue #1567: whether the job `jobId` of `role` waits paused (`detachableJobs`), and so is no active one for a reader of this row, or works again. */
		waits(role, jobId, waits) {
			const entry = entries.get(role);
			if (!entry || entry.waiting.has(jobId) === waits) return;
			if (waits) entry.waiting.add(jobId);
			else entry.waiting.delete(jobId);
			entry.active += waits ? -1 : 1;
		},
		/** Whether this process takes no job any more. */
		stopping: () => stopping,
		/** Whether a job that waits paused may not go on here (issue #1567): this process ends, or a hold is on that ends it once nothing runs. */
		wakesHeld: () => stopping || holds.has(RETIRE_HOLD) || holds.has(RENAME_HOLD) || holds.has(FAILED_HOLD),
		/** Whether a job runs here whose lock nothing renews any more: another worker marks it as failed, so it must not go on (issue #1595). */
		locksLost: () => [...entries.values()].some((entry) => entry.role !== "sandbox" && (entry.active > 0 || entry.gate.busy() > 0) && entry.observer.locksLost()),
		stop() {
			stopping = true;
			for (const entry of entries.values()) {
				entry.closing = true;
				entry.observer.close();
				entry.gate.end();
				// Local pause sets the pickup flag before its first await; it never pauses another host's queue.
				try { void Promise.resolve(entry.worker.pause?.(true)).catch(() => {}); } catch {}
			}
		},
		snapshot(startedAt) {
			const at = monotonic();
			const age = (value) => value === null ? null : Math.max(0, Math.floor(at - value));
			return JSON.stringify({ v: CONSUMER_HEALTH_VERSION, startedAt: Number(startedAt), rows: [...entries.values()].map((e) => ({
				role: e.role, state: e.state === "failed" ? "failed" : e.closing ? "closing" : e.worker.isPaused?.() || e.gate.isShut() ? "paused" : e.state,
				connection: e.replacing ? "reconnecting" : e.observer.connection(), active: e.active, rateLimited: e.observer.rateLimited(),
				lastFetchAt: e.lastFetchAt, lastSuccessAt: e.lastSuccessAt, lastTakenAt: e.lastTakenAt,
				fetchAgeMs: age(e.fetchMono), successAgeMs: age(e.successMono),
			})) });
		},
	};
}

/** A broken queue may never finish close(). Bound the whole failure drain, not just its individual steps. */
export const CONSUMER_SHUTDOWN_MS = 30_000;
/** The most the jobs that run get to finish, once the consumer that took them died (issue #1595). The worker takes no new one meanwhile. */
export const FAILED_DRAIN_MS = 60 * 60_000;

/**
 * Let what runs finish before the restart a dead consumer leads to: `idle`, `limit`, or `locks-lost` where a job's lock is renewed
 * no more, since another worker then takes that job for lost, and a recovery of it could run beside it. `stopped` says that this
 * process ends already. That the pickup alone stopped (`supervisor.stopping`) is no reason to end what runs: a restart a person asked
 * for once the jobs are done stops the pickup first and waits for the same jobs.
 */
export async function drainFailedConsumer(supervisor, { stopped = () => false, limitMs = FAILED_DRAIN_MS, everyMs = 250, monotonic = () => performance.now(), wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) } = {}) {
	supervisor.hold(FAILED_HOLD);
	const from = monotonic();
	for (;;) {
		if (supervisor.atRest()) return "idle";
		if (stopped()) return "stopped";
		if (supervisor.locksLost()) return "locks-lost";
		if (monotonic() - from >= limitMs) return "limit";
		await wait(everyMs);
	}
}

export function makeConsumerFailureShutdown({ stop, drain = null, exit = (code) => process.exit(code), log = () => {}, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, timeoutMs = CONSUMER_SHUTDOWN_MS }) {
	let task;
	return (fault) => task ??= (async () => {
		log("consumer_failed", fault);
		if (drain !== null) {
			const from = Date.now();
			const ended = await Promise.resolve().then(drain).catch(() => "failed");
			log("consumer_failed_drained", { ended, waitedMs: Date.now() - from });
		}
		let timer;
		const expired = Symbol("expired");
		const result = await Promise.race([
			Promise.resolve().then(stop).catch(() => {}),
			new Promise((resolve) => { timer = setTimeoutFn(() => resolve(expired), timeoutMs); }),
		]);
		clearTimeoutFn(timer);
		if (result === expired) log("consumer_shutdown_timeout", { ms: timeoutMs });
		exit(1);
	})();
}
