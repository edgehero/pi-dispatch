/**
 * The worker's own doctor runs (issue #712, `DES-DOCTOR-RESULTS-PUBLISHED`).
 *
 * `pi-dispatch doctor` publishes what it found to Valkey (`doctor-results.mjs`), so the console and the `/dispatch`
 * panel can say WHY a host is unhealthy instead of "run pi-dispatch doctor for the reason". An operator runs doctor by
 * hand when something is already wrong, and a host nobody looked at would then publish nothing at all, so the worker
 * runs it too: once shortly after boot and then every `PI_DOCTOR_INTERVAL_HOURS` (24 by default, 0 = never).
 *
 * A CHILD PROCESS, the same CLI entry an operator types (`process.execPath <cli.mjs> doctor --publish`), and never the
 * doctor module called in-process. REJECTED: importing `runDoctor` here. Doctor is ten thousand lines of synchronous
 * file reads, `docker`/`podman` spawns and its own Valkey clients; inside the worker its stalls would land on the event
 * loop that renews BullMQ's job locks (`index.mjs` sets `maxStalledCount: 0`, so a loop blocked past the lock fails a
 * paid job), and a doctor fault would be the worker's fault. A child has its own loop, its own crash, and a kill.
 * It also judges exactly what an operator's run judges: one code path, one set of labels, one record shape.
 *
 * WHAT THE CHILD IS NOT GIVEN: `--live` (it starts real containers to read declarations back), `--secrets` (it runs
 * every bundle resolver against the operator's secret manager) and `--fix` (it changes the host). A plain doctor run
 * reads, and where the egress policy is armed it starts the egress canary's short-lived probe, which every plain
 * `pi-dispatch doctor` already does; nothing the worker runs here costs a provider call.
 *
 * The interval idiom is `retention-sweep.mjs`'s, down to the injected timer seams and the posture of `close()`:
 * unref'd so it never holds the process open, closed through `extraClosers` so a clean shutdown clears it. Three
 * divergences, marked at their sites: the first run is DELAYED rather than immediate, a run in flight is KILLED on
 * close rather than drained, and a run killed at its bound is followed by one extra run (`retryAfterKillMs`, issue
 * #1021) rather than left to the next interval.
 */
import { spawn as nodeSpawn } from "node:child_process";

/** The default cadence, as `SWEEP_INTERVAL_HOURS` is the sweep's. */
export const DOCTOR_INTERVAL_HOURS = 24;

/** The ceiling, for `SWEEP_INTERVAL_MAX_HOURS`'s reason: `setInterval` clamps a delay past 2^31-1 ms to 1 ms. */
export const DOCTOR_INTERVAL_MAX_HOURS = 168;

/**
 * How long one doctor run may take before the child is killed. A plain run on a healthy host takes seconds; its
 * slowest steps are bounded by doctor itself (30 s per runtime command, 5 s per Valkey connect, the egress canary's own
 * step bounds), so two minutes is a run that is wedged, not a run that is slow.
 *
 * THE KILL IS SIGKILL TO THE WHOLE GROUP, so doctor's own `finally` cleanups never run, and that is a documented
 * residual (issue #978), not an oversight. A slow VM-backed daemon right after a restart is exactly when a run reaches
 * the bound, and what such a run leaves is bounded and named: at most its CPU-reserve read helper, named after its pid
 * since issue #1040 (`pi-dispatch-cpu-reserve-doctor-<hex8>-<pid>`), which `afterKill` hands to the worker right after
 * the kill, for one bounded `rm -f` of that name on any daemon (the worker's doctor passes it; not called for a run
 * `close()` killed); what that misses (a create the daemon lands after it) the next doctor's CPU-reserve step removes
 * once that pid is dead, on a daemon this host owns, and the worker's leftover pass on any daemon once it has sat
 * `created` for ten minutes, while that pass still runs after a start, or else after the next start (no other doctor's
 * read can remove it, nor it another doctor's); its pid-named egress canary network and probes, which the next doctor's
 * canary sweep removes by name once that pid is dead, on a daemon this host owns, whether the egress policy is armed or
 * not (issue #1021: an operator who turns it off after a killed run still has them removed, and the sweep prints only
 * what it removed or could not remove; this child never passes `--live`, so on the podman venue it starts no canary at
 * all); and its in-image gh probe, which the next doctor's gh probe step removes right before its own probe, wherever
 * that probe may run (the policy off and the podman venue included). The next doctor is the retry this spawner starts
 * `DOCTOR_RETRY_AFTER_KILL_MS` later (issue #1021), not a whole interval later. REJECTED: a SIGTERM grace before the
 * kill, which needs a signal handler in a twelve thousand line CLI that knows, at whichever step the signal lands, what
 * that run has made and removes it (on the same slow daemon that caused the kill); and skipping the first run after
 * boot while the daemon is busy, which would delay the first published result by a whole interval.
 */
export const DOCTOR_RUN_TIMEOUT_MS = 120_000;

/**
 * How long after a run killed at its bound the worker's doctor runs again (issue #1021), doubled for each killed run in
 * a row and capped at the interval; a run that finishes resets it. Without it a killed run's leftovers waited a whole
 * interval (24 h by default) for the next doctor to remove them, and the host published no doctor result in between.
 * Fifteen minutes, because the slow window issue #978 measured after a restart lasted about that long: a retry much
 * sooner lands in the same window and is killed again. The doubling is for a daemon that stays slow: each retry is one
 * more doctor's worth of runtime commands against it.
 */
export const DOCTOR_RETRY_AFTER_KILL_MS = 15 * 60_000;

/**
 * How long after boot the first run starts. DIVERGENCE from `host-registry.start`, which beats at once, and from the
 * sweep, which waits a whole interval. Not at once, because a worker that crash-loops under its service manager would
 * otherwise start one doctor per restart, each spawning runtime commands beside a boot that is already failing; a
 * minute is past every restart delay the shipped units use. Not a whole interval, because the first published result
 * is the one an operator opening the console after an install is looking for.
 */
export const DOCTOR_BOOT_DELAY_MS = 60_000;

/**
 * The one line doctor writes to stderr when it could not publish (`doctor.mjs`, `publishNote`). The spawner reads the
 * child's stderr for this prefix alone, so its log line can say whether the run reached Valkey without carrying any of
 * doctor's text: the rest of stderr is discarded unread.
 */
export const DOCTOR_PUBLISH_SKIPPED_PREFIX = "doctor: results not published";

/** How much of the child's stderr is kept to look for that prefix. Doctor writes nothing else there on a plain run. */
const STDERR_KEEP_BYTES = 4096;

/** How long `close()` waits for a killed child to be reaped, not unref'd for the registry's reason. */
const CLOSE_REAP_TIMEOUT_MS = 5_000;

/**
 * Build the spawner. `cliPath` is the worker's own `cli.mjs`; `env` and `cwd` are the worker's, so the child reads the
 * deployment the service reads (doctor resolves `.env` in its working directory).
 */
export function makeDoctorSpawner({
	cliPath,
	execPath = process.execPath,
	cwd = process.cwd(),
	env = process.env,
	intervalMs,
	bootDelayMs = DOCTOR_BOOT_DELAY_MS,
	timeoutMs = DOCTOR_RUN_TIMEOUT_MS,
	log = () => {},
	spawnFn = nodeSpawn,
	setIntervalFn = setInterval,
	clearIntervalFn = clearInterval,
	setTimeoutFn = setTimeout,
	clearTimeoutFn = clearTimeout,
	now = Date.now,
	platform = process.platform,
	// Signals a whole process group (`process.kill(-pid, sig)`), a seam so a test sees the group kill without a process.
	killGroup = (pid, sig) => process.kill(-pid, sig),
	// Issue #796: the same idiom for another child of the CLI. Its arguments and its log events, and a free check that says whether to start one at all.
	args = null,
	events = { overlapped: "doctor_overlapped", spawnFailed: "doctor_spawn_failed", finished: "doctor_published" },
	shouldRun = null,
	// Issue #1021: after a run killed at its bound, one extra run this many ms later (doubled per killed run in a row, capped
	// at the interval). Opt-in: the worker's doctor passes `DOCTOR_RETRY_AFTER_KILL_MS`. The issue #796 children do not: a
	// killed `updates look` leaves no runtime object and writes its record only at its end, and the reconcile already runs
	// every two minutes.
	retryAfterKillMs = null,
	// Issue #1040: called as `afterKill(pid, say)` once a run killed at its bound has ended, with that child's pid, so the
	// caller can remove what that process left under its pid; `say(event, data)` is this spawner's log, silent after
	// `close()`. Opt-in: the worker's doctor passes it (its CPU-reserve helper), the issue #796 children start no runtime
	// object. Not called for a run `close()` killed: the worker is stopping, and must not wait on a daemon for it.
	afterKill = null,
}) {
	// The interval in whole hours, handed to the child so its record carries the cadence it really runs at.
	const everyHours = Math.round(intervalMs / 3_600_000);
	// POSIX: the child leads its own process group, so a kill reaches what doctor itself started (a `docker` call, the
	// egress canary's probe) and not doctor alone (review round 1). Windows has no groups to signal: the plain kill.
	const grouped = platform !== "win32";
	const kill = (child) => {
		try {
			if (grouped && Number.isSafeInteger(child.pid) && child.pid > 0) killGroup(child.pid, "SIGKILL");
			else child.kill?.("SIGKILL");
		} catch {
			try {
				child.kill?.("SIGKILL");
			} catch {
				// a child that is already gone needs no kill
			}
		}
	};
	let timer = null;
	let bootTimer = null;
	let closed = false;
	// The run in flight, `{ child, done }`, or null.
	let running = null;
	// Issue #1021: the pending retry after a killed run, and how many runs in a row were killed at the bound.
	let retryTimer = null;
	let killedInARow = 0;
	const clearRetry = () => {
		if (retryTimer) clearTimeoutFn(retryTimer);
		retryTimer = null;
	};
	// Arms the one retry after a run killed at its bound and returns its delay, or null where none is armed: no option, a
	// non-positive interval (the knob at 0 is "never"), or a spawner already closed. Unref'd, like the interval: a pending
	// retry must not hold a stopping worker open. It goes through `runOnce`, so the overlap rule holds for it too.
	const armRetry = () => {
		killedInARow += 1;
		if (closed || !(retryAfterKillMs > 0) || !(intervalMs > 0)) return null;
		const delay = Math.min(retryAfterKillMs * 2 ** (killedInARow - 1), intervalMs);
		clearRetry();
		retryTimer = setTimeoutFn(() => {
			retryTimer = null;
			void runOnce();
		}, delay);
		retryTimer?.unref?.();
		return delay;
	};

	async function runOnce() {
		if (closed) return;
		// A free answer first, where the caller has one: asked before the overlap check would log an overlap for a tick with nothing to do.
		if (shouldRun && !running) {
			let wanted = false;
			try { wanted = await shouldRun(); } catch { /* could not ask: next tick */ }
			if (!wanted || closed) return;
		}
		// No overlap, for the sweep's reason: a short interval against a slow host must not stack doctors that each spawn
		// the same runtime commands and race to publish. Said once per skipped tick, never queued.
		if (running) {
			log(events.overlapped, {});
			return;
		}
		const startedAt = now();
		let child;
		try {
			child = spawnFn(execPath, [cliPath, ...(args ?? ["doctor", "--publish", `--by-worker=${everyHours}`])], { cwd, env, stdio: ["ignore", "ignore", "pipe"], ...(grouped ? { detached: true } : {}) });
		} catch (err) {
			log(events.spawnFailed, { reason: err?.code ?? "spawn threw" });
			return;
		}
		// Issue #1021: a run that starts, from the interval or by hand, supersedes a pending retry; a retry left armed would
		// start a second doctor right after this one finished.
		clearRetry();
		let stderr = "";
		let timedOut = false;
		let settled = false;
		// The TAIL is kept (review round 1): doctor writes its "not published" line last, after anything else a run may
		// put on stderr, so a kept head could miss it.
		child.stderr?.on?.("data", (chunk) => {
			stderr = (stderr + String(chunk)).slice(-STDERR_KEEP_BYTES);
		});
		// The kill timer is NOT unref'd: an unref'd timer does not fire when the hung child is the only thing left, which is
		// the case it exists for. It is cleared the moment the child settles.
		const killTimer = setTimeoutFn(() => {
			timedOut = true;
			kill(child);
		}, timeoutMs);
		const done = new Promise((resolve) => {
			const settle = (fields) => {
				if (settled) return;
				settled = true;
				clearTimeoutFn(killTimer);
				running = null;
				// Gated on `closed`, `host-registry`'s posture: a run that ends after the worker said it stopped must not speak
				// through the boot's log closure.
				if (!closed) log(fields.event, fields.data);
				resolve();
			};
			child.on?.("error", (err) => settle({ event: events.spawnFailed, data: { reason: err?.code ?? "spawn failed" } }));
			child.on?.("close", (code, signal) => {
				const ms = now() - startedAt;
				if (timedOut) {
					// Issue #1040: the process group is dead now, so nothing of that run creates anything more but a request the
					// daemon already holds. Not awaited: a slow daemon must not hold this run's end, its log line or the next run.
					if (typeof afterKill === "function" && !closed && Number.isSafeInteger(child.pid) && child.pid > 0) {
						const say = (event, data) => {
							if (!closed) log(event, data);
						};
						// The hook says its own failures through `say`; the worker's settles every runner answer and never throws.
						Promise.resolve()
							.then(() => afterKill(child.pid, say))
							.catch(() => {});
					}
					// Issue #1021: the line says when the retry is due (`retryMs`), and names none where none was armed.
					const retryMs = armRetry();
					return settle({ event: events.spawnFailed, data: { reason: "timeout", ms, ...(retryMs === null ? {} : { retryMs }) } });
				}
				killedInARow = 0;
				// `code` is doctor's own verdict (0 ready, 1 a check failed) and is reported as it is; whether the run reached
				// Valkey is the one stderr line doctor writes when it did not. No label, no path: names and integers only.
				settle({ event: events.finished, data: { code: code ?? null, signal: signal ?? null, ms, published: !stderr.includes(DOCTOR_PUBLISH_SKIPPED_PREFIX) } });
			});
		});
		running = { child, done };
		// The child must not hold the worker's event loop open either: a shutdown that reaches `process.exit` kills it.
		child.unref?.();
		return done;
	}

	return {
		runOnce,

		/**
		 * Whether a run is in flight (issue #1293): a person's host request to run doctor now answers that one is already
		 * running rather than start a second, and `runOnce` spawns before its first await, so this is true right after it.
		 */
		isRunning: () => running !== null,

		start() {
			if (closed || timer || bootTimer) return; // a second start would leak the first timers
			// A non-positive interval arms NOTHING, the sweep's guard; the caller already gates on the knob being > 0.
			if (!(intervalMs > 0)) return;
			bootTimer = setTimeoutFn(() => {
				bootTimer = null;
				void runOnce();
			}, bootDelayMs);
			bootTimer?.unref?.();
			timer = setIntervalFn(() => void runOnce(), intervalMs);
			timer?.unref?.();
		},

		/**
		 * `closed` first, so a tick already past its check cannot spawn after the closer reported done. DIVERGENCE from the
		 * sweep, which drains: a doctor run in flight is KILLED, because nothing it would still do matters to a worker that
		 * is stopping (its publish is best effort by contract, and a later run republishes), while waiting for it could hold
		 * a shutdown for its whole two-minute bound. The reap is bounded, so a child that ignores SIGKILL cannot hang exit.
		 */
		async close() {
			closed = true;
			if (timer) clearIntervalFn(timer);
			if (bootTimer) clearTimeoutFn(bootTimer);
			timer = null;
			bootTimer = null;
			clearRetry();
			const inFlight = running;
			if (!inFlight) return;
			kill(inFlight.child);
			await new Promise((resolve) => {
				const t = setTimeout(resolve, CLOSE_REAP_TIMEOUT_MS);
				inFlight.done.then(() => {
					clearTimeout(t);
					resolve();
				});
			});
		},
	};
}
