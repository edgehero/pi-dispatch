/**
 * The worker restarting itself when a person asked (issue #1293, `INT-HOST-REQUESTS` `worker-restart`,
 * `DES-BROWSER-MANAGED-DEPLOYMENT`). The host request answers `applied` first; this then runs after it:
 *
 *   drained  this process's OWN consumers stop taking jobs (`consumer-supervision.mjs` `stop()`: a LOCAL `pause(true)` of
 *            each BullMQ Worker this process holds, never `queue.pause()`, which would stop every host of the fleet, as
 *            `service restart --drain` does), then it waits for the jobs it is running to finish
 *            (`whenCurrentJobsFinished`), up to the deadline the person chose; past it, it restarts anyway. A run that waited paused
 *            for an answer and went on works without a slot of the queue's loop, and is waited for too (`atRest`, issue #1567). One that
 *            still waits is not: its sandbox closes, and its question stays open.
 *   now      the same without the wait: what runs is interrupted as SIGTERM interrupts it, and durable runs recover.
 *
 * Then it stops as a signal stops it (`stop()`, index.mjs) and exits with `EXIT_WORKER_RESTART` (75), which every shipped
 * unit restarts (exit-code.mjs says why). One at a time: a second request while one is under way is refused by the
 * caller (`underWay()`). A SIGTERM meanwhile takes over as it always does.
 */
import { EXIT_WORKER_RESTART } from "./exit-code.mjs";
import { CONSUMER_SHUTDOWN_MS } from "./consumer-supervision.mjs";

/** How long after the answer the restart begins: the request's result is written first (the consumer's close waits for it too). */
export const RESTART_START_DELAY_MS = 250;

/**
 * The most the stop may take before the worker exits 75 anyway (security review of #1293): a close or a job's Valkey
 * write that never settles, a stalled Valkey being a likely reason to restart, held the worker paused and "restarting"
 * for good. The bound a consumer failure's stop has (`CONSUMER_SHUTDOWN_MS`, 30 s), and the units' `TimeoutStopSec`.
 */
export const RESTART_STOP_BOUND_MS = CONSUMER_SHUTDOWN_MS;

export function makeWorkerRestart({ supervisor, workers = () => [], atRest = async () => {}, stop, exit = (code) => process.exit(code), log = () => {}, now = Date.now, setTimeoutFn = setTimeout, clearTimeoutFn = clearTimeout, startDelayMs = RESTART_START_DELAY_MS, stopBoundMs = RESTART_STOP_BOUND_MS } = {}) {
	let underWay = null;
	const sleep = (ms) => {
		let timer;
		const done = new Promise((resolve) => { timer = setTimeoutFn(resolve, ms); });
		return { done, cancel: () => clearTimeoutFn(timer) };
	};

	async function run({ mode, deadlineMs }) {
		const startedAt = Number(now());
		// Local and at once, for both modes: no new job is taken here, whatever the queue's other consumers do.
		try { supervisor?.stop?.(); } catch { /* a supervisor that throws must not keep the worker taking jobs */ }
		let drained = true;
		if (mode === "drained") {
			const deadline = sleep(Math.max(0, deadlineMs));
			// The loop's jobs first: one of them may go to wait meanwhile, and none that waits goes on any more once the pickup has stopped.
			const finished = Promise.all(workers().filter(Boolean).map((w) => Promise.resolve().then(() => w.whenCurrentJobsFinished?.(false)).catch(() => {}))).then(() => Promise.resolve().then(atRest).catch(() => {})).then(() => "drained");
			drained = (await Promise.race([finished, deadline.done.then(() => "deadline")])) === "drained";
			deadline.cancel();
		}
		log("worker_restarting", { mode, drained, waitedMs: Number(now()) - startedAt, exitCode: EXIT_WORKER_RESTART });
		// The stop, raced against its bound: the exit below is what a restart owes, whatever a closer did or did not do.
		const bound = sleep(Math.max(0, stopBoundMs));
		const ended = await Promise.race([Promise.resolve().then(stop).then(() => "stopped", () => "stopped"), bound.done.then(() => "bound")]);
		bound.cancel();
		log("worker_restart_exit", { endedBy: ended, exitCode: EXIT_WORKER_RESTART });
		exit(EXIT_WORKER_RESTART);
	}

	return {
		underWay: () => underWay !== null,
		/** Schedule one restart; false where one is already under way. Never throws, never awaits the restart. */
		schedule({ mode, deadlineMs = 0 }) {
			if (underWay !== null || (mode !== "drained" && mode !== "now")) return false;
			underWay = { mode, deadlineMs, at: Number(now()) };
			setTimeoutFn(() => { void run({ mode, deadlineMs }).catch(() => exit(EXIT_WORKER_RESTART)); }, startDelayMs);
			return true;
		},
	};
}
