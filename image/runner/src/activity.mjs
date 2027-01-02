import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { readCgroupCpuUsec } from "./cgroup-usage.mjs";
import { configError } from "./outcome.mjs";

/**
 * The activity watch (issue #888, `REQ-JOB-ACTIVITY-LIMITS`, `DES-JOB-ACTIVITY-WATCH`): a job is stopped when it is IDLE
 * or STALLED, never because it is old.
 *
 * TWO KINDS OF PROGRESS, because "the agent is doing something" and "the container is doing something" are different
 * questions and each limit needs a different one.
 *   - A STEP is the agent itself moving: any event on the root session's bus other than a tool's output update (a turn
 *     starting or ending, the model streaming, a tool call starting or ending, pi's own retry and compaction), and a
 *     change in what the process-wide meter has counted (`meterSignature`), which is how an in-process subagent session
 *     and a child pi process (folded in by child-watch.mjs) show up: neither reaches the root bus.
 *   - ACTIVITY is anything the agent may be WAITING ON: a running tool's output (`tool_execution_update`; pi's bash tool
 *     streams output as it comes), CPU used in the container by any process other than this runner, and bytes moved on
 *     the container's network interfaces. A test suite that prints nothing, a build the agent started in the background
 *     and then waits on with a silent `sleep`, `gh run watch` polling a remote CI: each is activity.
 *
 * TWO LIMITS:
 *   - IDLE (`PI_JOB_IDLE_MS`): no step and not enough activity for that long. Nothing is happening and nothing is being
 *     waited on, so the slot is held for nothing: a hung tool (a prompt waiting on stdin, a deadlock, a silent sleep
 *     with nothing behind it), a provider that never answers.
 *   - STALLED (`PI_JOB_STALL_MS`): no STEP for that long, however busy the container is. Off by default: a long build
 *     and an endless loop can both stay busy without a step, so activity alone keeps a regular job alive. An operator
 *     may set a stall limit for a workload whose steps are known to finish sooner.
 * Spend is bounded elsewhere, as before (the turn budget, the token and cost caps), and a wall-clock ceiling, when an
 * operator sets one, is the worker's own timer.
 *
 * ENOUGH OF IT, NOT ONE SIGN OF IT (issue #1634). A step or a tool's output restarts the idle limit at once. CPU and network
 * traffic in the background do not: one burst of 4 KiB used to restart the whole limit, and a headless Chrome that an earlier
 * call left behind sends one every few minutes, so a frozen job outlived its limit and held its slot. Each kind restarts the
 * limit only when there was enough of it inside one limit's length:
 *   - CPU: the busy samples add up to 2% of a core over the limit, and to 15 s at least (24 s for 20 minutes), or 4% where
 *     that is less, so that the slowest work that counts can be enough under a limit of a few minutes too;
 *   - network: busy in 30% of the limit's minutes and, for a limit of ten and more, one more, marks at least a minute apart
 *     (7 for 20 minutes).
 * COUNTED ANEW after a pause (`ACTIVITY_PAUSE_MS`) in a kind that had restarted the limit: with a long build still inside the
 * window, one small peak after it bought almost a whole limit more. Counted anew after every restart instead, a job whose real
 * work ended had less than its limit of silence left. A step or an output starts both counts anew.
 * Replayed on the traffic of leftover Chromes (blank page and loaded, both architectures; it crowds in the first minutes and
 * then thins out): the busiest is busy in 5 of 15 minutes and 6 of 20, so the one more keeps it from a restart; under a limit
 * of ten and less its first minutes may earn one. A check every two minutes is enough under every limit of five minutes and
 * more; two more to reach (the first draft) stopped it under a limit of 12. MINUTES and not samples, because the crowd at
 * Chrome's start is 9 samples but 6 minutes.
 * WORK THAT HAS ONLY JUST BEGUN had no time to show enough, so a stop also waits until the last sign is
 * `ACTIVITY_GRACE_MS` old: a build that starts in the limit's last minute goes on, one burst buys a minute and a half. Not for
 * ever: a peak in every minute and a half would hold the job without ever being enough, so the wait ends when the slowest steady
 * work that counts at all would have shown enough (`graceEndsMs`, 9.5 minutes for a limit of 20).
 * NEVER LATER THAN BEFORE: only a sample that restarted the limit before #1634 can count here, and a limit's length without
 * any sign still stops the job at once.
 * REJECTED: counting only the running call's own processes. A build an earlier call started looks exactly like a leftover
 * browser there, and that build is what #888 protects. What cannot be told apart is a silent check every few minutes: it is
 * stopped (docs/job-limits.md says what to do instead).
 *
 * REJECTED: events only. The agent waiting on a background build with a silent `sleep 1200` makes no event for twenty
 * minutes while the build it waits on runs at full CPU; killing it is exactly the "stopped while working" #888 is about.
 * REJECTED: CPU only. A tool hung on a remote that answers slowly uses none, and the runner's own event loop is CPU too,
 * which is why the runner's own use (`process.cpuUsage`) is subtracted from the cgroup's total rather than counted.
 * REJECTED: judging from outside, by the worker alone. It cannot see pi's events, and on Docker Desktop the container's
 * cgroup lives in a VM the worker does not read. The worker is the BACKSTOP instead (counters, below).
 *
 * THE COUNTERS, for the worker (`INT-JOB-ACTIVITY-FILE`): `{ v: 1, steps, active, by? }`, two integers that only grow.
 * `steps` grows on every sample that saw a step, `active` on every sample that saw a step or any sign of activity, enough of
 * it or not: the worker's backstop is for a runner that no longer judges, never a second judgement. `by` (issue #1634) says
 * what keeps a job without a step going (`ACTIVITY_KINDS`), and is absent after a step. No time is
 * written: the worker stamps each change with its OWN clock, so no container clock is ever trusted. They are written
 * to `activity.json` beside the session file (a writable bind on every binding venue) and, on a copying venue, sent as
 * a signed stderr record (transcript-mirror.mjs). The agent shares this process's uid and can write the file too: a
 * forged counter can only keep the WORKER's backstop from firing, and only for a runner that has also stopped judging
 * for itself, which is the residual `INT-JOB-ACTIVITY-FILE` names. The runner's own judgement, here, reads nothing the
 * agent can write.
 *
 * WHAT SUSPENDS THE CLOCKS. pi's auto-retry back-off (`auto_retry_start` carries `delayMs`): the job is waiting on a
 * provider by pi's own bounded rule, not idling. And a FREEZE: a sample that arrives more than FREEZE_GAP_TICKS late
 * (a checkpoint pauses the container, issue #645; an event loop held by synchronous work) shifts both clocks by the gap,
 * because a frozen process did nothing it could be blamed for; a runner frozen for good stops writing its counters and
 * meets the worker's backstop instead.
 */

/** The two env-internal limits, in milliseconds, written only by the worker into the job's closed env map. */
export const ACTIVITY_IDLE_ENV = "PI_JOB_IDLE_MS";
export const ACTIVITY_STALL_ENV = "PI_JOB_STALL_MS";
/** The longest limit read: 31 days. A worker never asks for more; anything past it is a broken value, refused. */
const ACTIVITY_LIMIT_MAX_MS = 31 * 24 * 60 * 60 * 1000;
/** The shortest: one second. The worker's settings are whole minutes; tests use seconds. */
const ACTIVITY_LIMIT_MIN_MS = 1000;
/** How often the watch samples, at most. Shorter for a short limit (a quarter of it), never below 250 ms. */
export const ACTIVITY_SAMPLE_MS = 15_000;
const ACTIVITY_SAMPLE_MIN_MS = 250;
/** A sample this many intervals late is a freeze, not idleness. */
export const FREEZE_GAP_TICKS = 3;
/** Other processes' CPU that counts as activity: 5% of one core over the sample. An idle file watcher or MCP server stays under it. */
export const ACTIVITY_CPU_FLOOR = 0.05;
/** Network bytes that count as activity in one sample: 4 KiB. An idle keep-alive connection moves none. */
export const ACTIVITY_NET_FLOOR_BYTES = 4096;
/** What can keep a job without a step from being idle, as `by` names it (issue #1634). */
export const ACTIVITY_OUTPUT = "output";
export const ACTIVITY_CPU = "cpu";
export const ACTIVITY_NETWORK = "network";
export const ACTIVITY_KINDS = Object.freeze([ACTIVITY_OUTPUT, ACTIVITY_CPU, ACTIVITY_NETWORK]);
/** How long after the last sign of activity an idle stop still waits: work that has just begun could not show enough yet. */
export const ACTIVITY_GRACE_MS = 90_000;
const MINUTE_MS = 60_000;
/** A gap this long between two signs of a kind is a pause: the mean gap between just enough busy minutes (30%), so no steady work that is enough has one. */
export const ACTIVITY_PAUSE_MS = 200_000;
/** How much background activity inside one idle limit restarts it: CPU time in ms, and busy minutes on the network. */
export const enoughCpuMs = (idleMs) => Math.max(Math.min(15_000, idleMs * 0.04), idleMs * 0.02);
export const enoughNetMinutes = (idleMs) => Math.ceil((idleMs / MINUTE_MS) * 0.3) + (idleMs >= 10 * MINUTE_MS ? 1 : 0);
/** How far past the limit signs that are not enough can put a stop off: what the slowest steady CPU use that counts needs to be enough, and the grace. */
export const graceEndsMs = (idleMs) => enoughCpuMs(idleMs) / ACTIVITY_CPU_FLOOR + ACTIVITY_GRACE_MS;
/**
 * How long a stopped job's abort may take to settle before the runner writes its exit line and exits anyway: a minute,
 * or the shortest limit when that is shorter (never below 5 s), so a job with a short limit is not held past it.
 */
export const ACTIVITY_STOP_SETTLE_MS = 60_000;
export function activitySettleMs({ idleMs = null, stallMs = null } = {}) {
	const shortest = Math.min(idleMs ?? Infinity, stallMs ?? Infinity);
	return Math.min(ACTIVITY_STOP_SETTLE_MS, Math.max(5000, shortest));
}
/** The two reasons a stop gives, on the exit line and the record (`INT-RUNNER-EXIT-CODE-PROTOCOL`). */
export const ACTIVITY_IDLE = "idle";
export const ACTIVITY_STALLED = "stalled";
/** The counters file, beside the session file. */
export const ACTIVITY_FILE = "activity.json";
/** The counters' format version. */
export const ACTIVITY_FILE_VERSION = 1;

function limitOf(raw, name) {
	if (raw === undefined || raw === "") return null;
	if (typeof raw !== "string" || !/^\d{1,11}$/.test(raw)) throw configError(`invalid ${name}`);
	const ms = Number(raw);
	if (ms < ACTIVITY_LIMIT_MIN_MS || ms > ACTIVITY_LIMIT_MAX_MS) throw configError(`invalid ${name}`);
	return ms;
}

/**
 * The limits the worker asked for: `{ idleMs, stallMs }`, each a whole number of milliseconds or null (not asked).
 * Both null is a worker that predates issue #888 or a run without the watch, and the watch is then not started at all,
 * so such a run is byte-identical to before. A value that is not a decimal integer in range is refused as a config
 * error (exit 2, before anything spends): the worker never writes one, so it is a fault to say, never to guess around.
 * Each name leaves the environment once read, so no tool or child sees it.
 */
export function readActivityLimits(env = process.env) {
	// env-internal PI_JOB_IDLE_MS, PI_JOB_STALL_MS: written by the worker into the job's closed env map, removed here once read.
	const idleMs = limitOf(env.PI_JOB_IDLE_MS, ACTIVITY_IDLE_ENV);
	const stallMs = limitOf(env.PI_JOB_STALL_MS, ACTIVITY_STALL_ENV);
	delete env.PI_JOB_IDLE_MS;
	delete env.PI_JOB_STALL_MS;
	return { idleMs, stallMs };
}

/** Bytes moved on every interface but loopback, from `/proc/net/dev`, or null when it cannot be read. Never throws. */
export function readNetBytes({ fs = nodeFs } = {}) {
	try {
		const text = String(fs.readFileSync("/proc/net/dev", "utf8"));
		let total = 0;
		let seen = false;
		for (const line of text.split("\n")) {
			const colon = line.indexOf(":");
			if (colon < 0) continue;
			const name = line.slice(0, colon).trim();
			if (name === "" || name === "lo") continue;
			const fields = line.slice(colon + 1).trim().split(/\s+/);
			// Receive bytes is the first field, transmit bytes the ninth.
			const rx = Number(fields[0]);
			const tx = Number(fields[8]);
			if (!Number.isSafeInteger(rx) || !Number.isSafeInteger(tx)) continue;
			total += rx + tx;
			seen = true;
		}
		return seen && Number.isSafeInteger(total) ? total : null;
	} catch {
		return null;
	}
}

/** This process's own CPU time in microseconds. */
function runnerCpuUsec() {
	const { user, system } = process.cpuUsage();
	return user + system;
}

/**
 * Write the counters to `activity.json` beside the session file, atomically (a temp file renamed over it), never
 * following a link the agent may have planted and never blocking on a FIFO. Returns a writer, or a no-op when there is
 * no session file. Never throws.
 */
export function activityFileWriter(sessionFile, { fs = nodeFs } = {}) {
	if (typeof sessionFile !== "string" || sessionFile === "") return () => {};
	const dir = dirname(sessionFile);
	const target = join(dir, ACTIVITY_FILE);
	const temp = join(dir, `.${ACTIVITY_FILE}.tmp`);
	const flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;
	return ({ steps, active, by }) => {
		let fd = null;
		try {
			fd = fs.openSync(temp, flags, 0o644);
			fs.writeSync(fd, `${JSON.stringify({ v: ACTIVITY_FILE_VERSION, steps, active, by })}\n`);
			fs.closeSync(fd);
			fd = null;
			fs.renameSync(temp, target);
		} catch {
			// A counter that could not be written is one the worker does not see: its backstop then fires a little early
			// (at the idle limit plus its grace from the last counter it read), which is the safe direction to fail.
		} finally {
			if (fd !== null) {
				try {
					fs.closeSync(fd);
				} catch {}
			}
		}
	};
}

/**
 * `createActivityWatch({ limits, onStop, ... })` -> `{ observe(event), start(), stop(), state, fields() }`.
 *
 *   - `observe(event)` is the session bus listener. After a stop it aborts again on every `turn_start`, as the turn
 *     budget does: pi starts a new run with a fresh AbortController, and one abort does not reach it.
 *   - `start()` takes the first sample (the baseline) and samples every `sampleMs` on an unref'd timer.
 *   - `fields()` is the exit line's `activity`: whole seconds since the last step, since the last activity and since the
 *     idle limit last restarted (`sinceRestartS`, issue #1634: a sign too small to count moves the second and not the third),
 *     and whether each probe could read (`cpu`, `net`); a probe that cannot read never counts as activity.
 *   - `state.hung` is what the job waited on as it was stopped (issue #1850, hung.mjs), null until then.
 *   - `state.ended` is the same reading of the one time a hung tool call was ended and the job went on (end-call.mjs), or null.
 *
 * Every seam is injected (`now`, `timers`, the readers, `meterSignature`, `writeCounters`) so a test drives it with a
 * fake clock and fake readers. Nothing here throws once built: a reader that throws reads as unreadable.
 */
export function createActivityWatch({
	limits,
	onStop,
	log = () => {},
	// Monotonic: only differences are read, and a wall clock stepped by NTP must not read as an hour of idleness.
	now = () => performance.now(),
	timers = { setInterval, clearInterval },
	sampleMs = null,
	readCpuUsec = () => readCgroupCpuUsec(),
	readOwnCpuUsec = runnerCpuUsec,
	readNet = () => readNetBytes(),
	meterSignature = () => null,
	writeCounters = () => {},
	// Issue #1850: `{ observe(event), read() }` (hung.mjs), or null for a job whose tools no event of pi's names.
	hung = null,
	// Issue #1850: `(reading) => number`, which ends the tool calls that run now and answers how many; null where nothing can.
	endCalls = null,
}) {
	const idleMs = limits?.idleMs ?? null;
	const stallMs = limits?.stallMs ?? null;
	const shortest = Math.min(idleMs ?? Infinity, stallMs ?? Infinity);
	const interval = sampleMs ?? Math.max(ACTIVITY_SAMPLE_MIN_MS, Math.min(ACTIVITY_SAMPLE_MS, Math.floor(shortest / 4)));
	const safe = (read) => {
		try {
			const value = read();
			return Number.isSafeInteger(value) && value >= 0 ? value : null;
		} catch {
			return null;
		}
	};
	const started = now();
	const state = {
		lastStepAt: started,
		lastActivityAt: started,
		lastRestartAt: started,
		suspendedUntil: 0,
		steps: 0,
		active: 0,
		stopped: null,
		hung: null,
		ended: null,
		cpu: null,
		net: null,
	};
	let stepSeen = false;
	let activitySeen = false;
	let lastTickAt = null;
	let prevCpu = null;
	let prevOwn = null;
	let prevNet = null;
	let prevSignature;
	let timer = null;

	// Issue #1567: while the run waits for a person's answer nothing is judged, and the wait is not idleness afterwards.
	let held = false;

	// Issue #1634: the background activity since the last step, output or pause, inside one idle limit: the busy CPU samples
	// (`{ at, ms }`) and the busy moments on the network, each at least a minute after the one before it (less half a sample,
	// so that a poll every minute is not halved by a timer's jitter).
	let cpuBusy = [];
	let netBusy = [];
	/** Per kind: when it was last seen, and when it last restarted the limit. */
	const seenAt = new Map();
	const restartedAt = new Map();
	/** The kinds that restarted the limit and have not paused since. */
	const earned = new Set();
	const restart = (at) => {
		state.lastRestartAt = at;
		cpuBusy = [];
		netBusy = [];
		earned.clear();
	};

	const markStep = (at) => {
		state.lastStepAt = at;
		state.lastActivityAt = at;
		stepSeen = true;
		activitySeen = true;
		seenAt.clear();
		restartedAt.clear();
		restart(at);
	};
	const markOutput = (at) => {
		state.lastActivityAt = at;
		activitySeen = true;
		seenAt.set(ACTIVITY_OUTPUT, at);
		restartedAt.set(ACTIVITY_OUTPUT, at);
		restart(at);
	};
	/** One busy sample of a background kind: a sign of life always, a restart of the limit only once there was enough. */
	const markBackground = (kind, at, enough) => {
		state.lastActivityAt = at;
		activitySeen = true;
		seenAt.set(kind, at);
		if (!enough) return;
		restartedAt.set(kind, at);
		earned.add(kind);
		state.lastRestartAt = at;
	};
	const within = (at) => (entry) => entry.at > at - idleMs;
	/** Whether `kind` restarted the limit and then paused: what it did before the pause counts no more. Once for each restart, so work in bursts with longer gaps adds up as well. */
	const afterPause = (kind, at) => at - seenAt.get(kind) > ACTIVITY_PAUSE_MS + interval / 2 && earned.delete(kind);
	const cpuSample = (at, ms) => {
		if (idleMs === null) return markBackground(ACTIVITY_CPU, at, true);
		cpuBusy = afterPause(ACTIVITY_CPU, at) ? [] : cpuBusy.filter(within(at));
		cpuBusy.push({ at, ms });
		const enough = cpuBusy.reduce((sum, entry) => sum + entry.ms, 0) >= enoughCpuMs(idleMs);
		markBackground(ACTIVITY_CPU, at, enough);
	};
	const netSample = (at) => {
		if (idleMs === null) return markBackground(ACTIVITY_NETWORK, at, true);
		netBusy = afterPause(ACTIVITY_NETWORK, at) ? [] : netBusy.filter(within(at));
		const last = netBusy.at(-1);
		if (last === undefined || at - last.at >= MINUTE_MS - interval / 2) netBusy.push({ at });
		const enough = netBusy.length >= enoughNetMinutes(idleMs);
		markBackground(ACTIVITY_NETWORK, at, enough);
	};
	/** What keeps a job without a step going: what restarted the limit inside its length, else what was seen just now. */
	const keptBy = (at) => {
		const since = (times, ms) => ACTIVITY_KINDS.filter((kind) => times.has(kind) && at - times.get(kind) < ms);
		const counted = since(restartedAt, idleMs ?? Infinity);
		return counted.length > 0 ? counted : since(seenAt, ACTIVITY_GRACE_MS);
	};

	/** What the job waits on now, or null where nobody can say. Always before what ends it, which kills what this names. */
	const readHung = () => {
		try {
			return hung?.read() ?? null;
		} catch {
			return null;
		}
	};

	/**
	 * Issue #1850: the idle limit with a tool call open ends that call first, and the job goes on. ONCE: a job whose next call hangs as
	 * well is ended by the limit, so the longest a job can hang is two limits. Not at the stall limit, which a busy call reaches.
	 */
	function idleAt(at) {
		if (endCalls === null || state.ended !== null) return stopFor(ACTIVITY_IDLE);
		const reading = readHung();
		let calls = 0;
		try {
			calls = reading === null ? 0 : endCalls(reading);
		} catch {
			calls = 0;
		}
		if (!(calls > 0)) return stopFor(ACTIVITY_IDLE);
		state.ended = reading;
		log("activity_call_ended", { calls, hung: reading });
		markStep(at);
	}

	function stopFor(reason) {
		if (state.stopped !== null) return;
		state.stopped = reason;
		const at = now();
		state.hung = readHung();
		log("activity_stop", { reason, sinceStepS: Math.floor((at - state.lastStepAt) / 1000), sinceActivityS: Math.floor((at - state.lastActivityAt) / 1000), sinceRestartS: Math.floor((at - state.lastRestartAt) / 1000), ...(state.hung === null ? {} : { hung: state.hung }) });
		try {
			onStop?.(reason);
		} catch {
			// the stop is recorded whatever the callback did
		}
	}

	function observe(event) {
		const type = event?.type;
		if (typeof type !== "string") return;
		hung?.observe(event);
		if (state.stopped !== null) {
			if (type === "turn_start") {
				try {
					onStop?.(state.stopped);
				} catch {}
			}
			return;
		}
		const at = now();
		if (type === "tool_execution_update") {
			markOutput(at);
			return;
		}
		markStep(at);
		if (type === "auto_retry_start" && Number.isSafeInteger(event.delayMs) && event.delayMs > 0) {
			state.suspendedUntil = Math.max(state.suspendedUntil, at + event.delayMs);
		}
	}

	function sample() {
		const at = now();
		if (held) return;
		// A FREEZE: the sample came far later than its interval. The time the process could not run is not idleness.
		if (lastTickAt !== null) {
			const late = at - lastTickAt - interval;
			if (late > interval * (FREEZE_GAP_TICKS - 1)) {
				state.lastStepAt += late;
				state.lastActivityAt += late;
				state.lastRestartAt += late;
				for (const entry of [...cpuBusy, ...netBusy]) entry.at += late;
				for (const times of [seenAt, restartedAt]) for (const [kind, when] of times) times.set(kind, when + late);
			}
		}
		const elapsed = lastTickAt === null ? 0 : at - lastTickAt;
		lastTickAt = at;

		const cpu = safe(readCpuUsec);
		const own = safe(readOwnCpuUsec);
		state.cpu = cpu !== null && own !== null;
		if (state.cpu && prevCpu !== null && prevOwn !== null && elapsed > 0) {
			const others = cpu - prevCpu - (own - prevOwn);
			if (others >= ACTIVITY_CPU_FLOOR * elapsed * 1000) cpuSample(at, others / 1000);
		}
		prevCpu = cpu;
		prevOwn = own;

		const net = safe(readNet);
		state.net = net !== null;
		if (net !== null && prevNet !== null && net - prevNet >= ACTIVITY_NET_FLOOR_BYTES) netSample(at);
		prevNet = net;

		let signature = null;
		try {
			signature = meterSignature();
		} catch {
			signature = null;
		}
		if (prevSignature !== undefined && signature !== null && signature !== prevSignature) markStep(at);
		prevSignature = signature;

		if (stepSeen) state.steps += 1;
		if (activitySeen) state.active += 1;
		if (stepSeen || activitySeen) {
			try {
				const by = keptBy(at);
				writeCounters({ steps: state.steps, active: state.active, ...(by.length > 0 ? { by } : {}) });
			} catch {}
		}
		stepSeen = false;
		activitySeen = false;

		if (state.stopped !== null) return;
		const stepAt = Math.max(state.lastStepAt, state.suspendedUntil);
		const activityAt = Math.max(state.lastActivityAt, state.suspendedUntil);
		if (stallMs !== null && at - stepAt >= stallMs) stopFor(ACTIVITY_STALLED);
		else if (idleMs !== null && at - activityAt >= idleMs) idleAt(at);
		// Issue #1634: signs of life there were, and too few of them to have restarted the limit.
		else if (idleMs !== null) {
			const over = at - Math.max(state.lastRestartAt, state.suspendedUntil) - idleMs;
			if (over >= 0 && (at - activityAt >= ACTIVITY_GRACE_MS || over >= graceEndsMs(idleMs))) idleAt(at);
		}
	}

	return {
		state,
		interval,
		observe,
		sample,
		/**
		 * Issue #1567: `hold()` as a question begins to wait, `release()` once it is answered. The freeze rule above cannot do
		 * this: the wait also covers the moments before the worker froze the container and after it thawed it, and a freeze
		 * shorter than FREEZE_GAP_TICKS samples reads as an idle spell. The first reading after a release is a baseline again,
		 * because the counters it would be measured against are from before the wait.
		 */
		hold() {
			held = true;
		},
		release() {
			if (!held) return;
			held = false;
			lastTickAt = null;
			prevCpu = null;
			prevOwn = null;
			prevNet = null;
			markStep(now());
		},
		start() {
			if (timer !== null) return;
			// The baseline: the first counter write tells the worker the watch is running, and the first readings are the
			// ones every later sample is measured against.
			stepSeen = true;
			activitySeen = true;
			sample();
			timer = timers.setInterval(sample, interval);
			timer?.unref?.();
		},
		stop() {
			if (timer !== null) timers.clearInterval(timer);
			timer = null;
		},
		fields() {
			const at = now();
			return {
				sinceStepS: Math.max(0, Math.floor((at - state.lastStepAt) / 1000)),
				sinceActivityS: Math.max(0, Math.floor((at - state.lastActivityAt) / 1000)),
				sinceRestartS: Math.max(0, Math.floor((at - state.lastRestartAt) / 1000)),
				cpu: state.cpu === true,
				net: state.net === true,
			};
		},
	};
}
