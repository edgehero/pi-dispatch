import { gateConsumer, observeConsumer } from "./bullmq-internals.mjs";
import { CONSUMER_HEALTH_VERSION, CONSUMER_ROLES } from "./consumer-health.mjs";

/** Why a worker takes no new job while its machine is retired, or given another name (machine-wiring.mjs): each ends this process. */
export const RETIRE_HOLD = "machine-retire";
export const RENAME_HOLD = "machine-rename";

/** All consumers share one fatal callback; a socket close that will reconnect is not a fatal event. */
export function makeConsumerSupervisor({ onFatal = () => {}, now = Date.now, monotonic = () => performance.now() } = {}) {
	const entries = new Map();
	let stopping = false;
	let failed = false;
	// Issue #1422: why this worker takes no new job now, by the caller's own word (`disk`). A worker's own hold: it never
	// pauses a queue, which is every host's, and it is no person's pause, so neither ends the other.
	const holds = new Set();
	function fail(entry, reason) {
		if (stopping || entry.closing || failed) return;
		entry.state = "failed";
		failed = true;
		// Defer until the constructor's caller has its worker and teardown closure, also for an already-ended client.
		queueMicrotask(() => { if (!stopping) onFatal({ role: entry.role, reason }); });
	}
	return {
		attach(worker, role) {
			if (!CONSUMER_ROLES.includes(role) || entries.has(role)) throw new Error("invalid consumer role");
			const entry = { role, worker, state: "starting", active: 0, waiting: new Set(), closing: stopping, lastFetchAt: null, lastSuccessAt: null, lastTakenAt: null, fetchMono: null, successMono: null };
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
		/**
		 * When this worker runs no job any more under `reason`'s hold: true, or false where the hold ended first. Ends nothing. One that
		 * waits paused is not waited for (issue #1567); one that works again without a slot is, which the gate knows nothing of (`active`).
		 */
		async idle(reason, { everyMs = 250, wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms).unref?.(); }) } = {}) {
			for (;;) {
				if (!holds.has(reason)) return false;
				if ([...entries.values()].every((entry) => entry.gate.busy() === 0 && (entry.role === "sandbox" || entry.active <= 0))) return true;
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
		wakesHeld: () => stopping || holds.has(RETIRE_HOLD) || holds.has(RENAME_HOLD),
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
				connection: e.observer.connection(), active: e.active, rateLimited: e.observer.rateLimited(),
				lastFetchAt: e.lastFetchAt, lastSuccessAt: e.lastSuccessAt, lastTakenAt: e.lastTakenAt,
				fetchAgeMs: age(e.fetchMono), successAgeMs: age(e.successMono),
			})) });
		},
	};
}

/** A broken queue may never finish close(). Bound the whole failure drain, not just its individual steps. */
export const CONSUMER_SHUTDOWN_MS = 30_000;
export function makeConsumerFailureShutdown({ stop, exit = (code) => process.exit(code), log = () => {}, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, timeoutMs = CONSUMER_SHUTDOWN_MS }) {
	let task;
	return (fault) => task ??= (async () => {
		log("consumer_failed", fault);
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
