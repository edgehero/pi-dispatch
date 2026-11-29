/**
 * The resident supervisor (issue #1136, `DES-RESIDENT-SUPERVISOR`): one per worker, for the entries of the `residents`
 * block whose `worker` is this worker's name, and for no other. A resident is never a queue job: no BullMQ job, no
 * processor, no slot, no folder lock. It is started, watched, restarted, stopped and recorded here, outside the job
 * slots, under its own lease.
 *
 * THE STATES are closed (`RESIDENT_STATES`): `starting`, `running`, `restarting` (inside a backoff), `paused` (a person's
 * pause, an exit 2, or the fleet kill switch, which is read from the queues and never stored), `crash-loop`, `stopped`,
 * `refused` (with a closed reason, `RESIDENT_REFUSAL_REASONS`) and `elsewhere` (another holder has the lease).
 *
 * THE TICK, every 5 s, never two at once (a tick that comes while one runs is skipped): read the kill switch
 * (`isPaused`, which FAILS CLOSED: a flag that could not be read starts nothing) and the stored pauses, renew every lease
 * this worker holds, then take one step per resident. The steps run side by side, one at a time per resident, and a step
 * still running (a 30-second stop) never holds back another resident's step or any lease's renewal: the tick renews
 * before it steps, and a resident whose previous step is still running is passed over until it ends. STARTS are one at a
 * time (`tryStart`), so each start's host budget check sees what the start before it reserved.
 *
 * THE RESERVATION (`reserves`, `residentReservationsOf`): a resident counts in the host budget from the moment it passes
 * `residentFits` (starting, running, restarting in a backoff), and while another process on THIS host holds its lease
 * (`elsewhere` here: that container runs on this host); never from boot alone, and never while refused, paused, stopped
 * as a crash loop, stopped, or held by another host.
 *
 * ONE STOP ORDER for every stop path (`stopRun`): withdraw the credential (nothing to withdraw while residents hold none),
 * stop the container (SIGTERM, 30 s grace), remove its grant, remove its network, write its record and segment summary
 * and audit row, and release the lease where the resident leaves this worker (removed, moved, the worker stopping). The
 * SELF-FENCE (`selfFence`) after 15 s without a renew stops in the same order, with a 5 s grace so the container is gone
 * before the lease can lapse to a successor (15 s, plus at most one 5 s tick, plus 5 s, under the 30 s TTL), and writes
 * NOTHING after the network: no record, no summary, no status, no audit, since a successor may already hold the lease.
 * The next holder records that segment `crashed` when it takes the lease (`settleOpen`). An audit row that cannot be
 * written refuses a START; a stop never waits on one. Once the worker is stopping, nothing is started or restarted: an
 * exit seen then is recorded `worker-stop`.
 *
 * THE BOOT SWEEP (`sweepVenue`), from the first tick, before any lease is taken, whether or not this worker serves a
 * resident: every container and network in the resident namespace on each venue (anchored, so no `pi-job-` or
 * `pi-sandbox-` name). A container lives on ONE host's runtime, so a name whose lease another process on THIS host holds
 * is left (a live twin of the same worker name, or this host's own dead process whose lease is about to lapse) and looked
 * at again every tick until its lease is gone or no longer this host's; every other one (no lease, or a lease another
 * host holds, whose container runs on that host's runtime) is stopped, its network and grant removed, and its open local
 * segment recorded `crashed`. A venue whose listing fails is listed again every tick, and no resident starts there until
 * one succeeds. A host whose triggers file declares no resident and that never kept a resident's folders asks nothing.
 * RIGHT AFTER AN ACQUIRE (`clearOrphan`), a container of the resident's name still on its venue is a lapsed holder's: it
 * is stopped, its network and grant removed and its segment recorded `crashed` before the resident starts.
 *
 * Everything outside this module comes in through its arguments, so a test drives it with fakes and an ordered call log.
 */

import * as nodeFs from "node:fs";
import { residentContainerName, residentNameProblem } from "./container-names.mjs";
import { residentReservationsOf } from "./host-budget.mjs";
import { RESIDENT_SEGMENT_BACKSTOP_REASON } from "./resident-container.mjs";
import { parseLeaseValue } from "./resident-lease.mjs";
import { residentEntryDigest, residentPaths } from "./residents.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

/** How often the supervisor ticks. */
export const RESIDENT_TICK_MS = 5_000;
/** The restart backoff: from 5 s, doubling, to at most 300 s. */
export const RESIDENT_BACKOFF_MIN_MS = 5_000;
export const RESIDENT_BACKOFF_MAX_MS = 300_000;
/** A container that ran this long before it failed starts the backoff over: ten healthy minutes. */
export const RESIDENT_HEALTHY_RESET_MS = 600_000;
/** How often a running resident's proxy attachment is checked (`egress-reattached`). */
export const RESIDENT_EGRESS_CHECK_MS = 30_000;
/** The backoff of a refused start, so a refusal that costs a runtime call is not asked every tick: from 5 s to 60 s. */
export const RESIDENT_REFUSAL_BACKOFF_MAX_MS = 60_000;
/** The grace of the stop at the worker's own stop, shorter so several residents' stops fit the unit's stop timeout. */
export const RESIDENT_WORKER_STOP_GRACE_S = 10;
/** How long a stop waits for the attached client to end after the runtime's stop answered, before it kills the client. */
export const RESIDENT_CLIENT_WAIT_MS = 10_000;
/**
 * The grace of the self-fence's stop, in seconds: short, so a holder that lost its lease has its container gone before
 * the lease can lapse to a successor. The fence starts at most `RESIDENT_SELF_FENCE_MS` plus one tick after the last
 * renew, and this grace after that is still inside `RESIDENT_LEASE_TTL_MS` (resident-lease.mjs; a test pins the sum).
 */
export const RESIDENT_FENCE_GRACE_S = 5;
/** How often a failed boot listing of a venue is said: at most once a minute, while it is asked again every tick. */
export const RESIDENT_SWEEP_SAY_MS = 60_000;
/** The bound on the kill switch's read: an answer later than this reads as unreadable, and nothing starts. */
export const RESIDENT_KILL_SWITCH_BOUND_MS = 2_000;
/**
 * The verified exit line's reason for a planned end the runner makes on its own (`INT-RUNNER-EXIT-CODE-PROTOCOL`): a spent
 * hold (code 2, the spend build's), never a crash or an `exit-2` stop.
 */
export const RESIDENT_HOLD_SPENT_REASON = "resident-hold-spent";

const iso = (ms) => new Date(ms).toISOString();
const codeOf = (err) => (typeof err?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(err.code) ? err.code : "error");
/** An error's class as a log word (`TypeError`, `RangeError`), never its message: what a step that threw says. */
const classOf = (err) => (typeof err?.name === "string" && /^[A-Za-z][A-Za-z0-9]{0,47}$/.test(err.name) ? err.name : "unknown");
/** The states in which a resident that passed `residentFits` keeps its reservation. */
const RESERVING_STATES = Object.freeze(["starting", "running", "restarting"]);

/** The next 00:00:00.000 UTC strictly after `t`: where a segment that starts at `t` ends at the latest. */
export function nextUtcMidnight(t) {
	const d = new Date(t);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/**
 * Whether a resident's heartbeat is missed at `t` (`DES-RESIDENT-SUPERVISOR` "Heartbeat"): the beat file `lstat`ed, its
 * mtime alone read, never its content. Only a regular file is a beat: a symlink, a folder or anything else is none. The
 * beat's age counts from the later of its mtime and this container's start, so the first beat is counted from the start
 * and a beat a previous container left never counts for this one; missed when that age is past `missedAfterSeconds`.
 * `heartbeat: false` is never missed and has no age. The age is a whole number of milliseconds (floored): an mtime has a
 * fraction after any plain write on APFS, ext4 or xfs, and the status row holds counts.
 */
export function heartbeatState({ beatPath, heartbeat, startedAt, t, fs = nodeFs }) {
	if (heartbeat === false) return { missed: false, ageMs: null };
	const windowMs = heartbeat.missedAfterSeconds * 1000;
	let since = startedAt;
	try {
		const st = fs.lstatSync(beatPath);
		if (st.isFile() && st.mtimeMs > since) since = st.mtimeMs;
	} catch {
		// no beat yet: counted from the start
	}
	const age = Math.max(0, t - since);
	return { missed: age > windowMs, ageMs: Math.floor(age) };
}

/**
 * The fleet kill switch for residents (the `recovery-queue.mjs` precedent): `async () => boolean`, whether any of
 * `queues` (`pi-jobs`, and this worker's own host queue) is paused, so a fleet pause and a pause of this host both stop
 * every resident here. FAILS CLOSED: an answer that is not a boolean for every queue, or none within `boundMs`, is a
 * throw, which the supervisor reads as unreadable and starts nothing on.
 */
export function residentKillSwitch(queues, { boundMs = RESIDENT_KILL_SWITCH_BOUND_MS } = {}) {
	return async () => {
		let timer;
		const answers = await Promise.race([
			Promise.all(queues.map((q) => q.isPaused())),
			new Promise((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error("no answer")), boundMs);
			}),
		]).finally(() => clearTimeout(timer));
		if (!Array.isArray(answers) || answers.length !== queues.length || !answers.every((a) => typeof a === "boolean")) throw new Error("not a pause flag");
		return answers.includes(true);
	};
}

/**
 * `() => entries | null`: the `residents` block of the worker's own triggers file, read through the loader's one rule
 * (`parseTriggersDocument`) and kept by mtime and size, so an edited file reaches the supervisor on its next tick
 * without a restart. A file missing holds none. A file that cannot be read or does not validate NOW is answered from the
 * last version that did, said once per failure (`residents_last_good`); a process that never had a good read answers
 * null, and the supervisor then starts nothing. A file a newer release wrote is that kind of failure too.
 */
export function makeResidentEntriesReader({ triggersPath, fs = nodeFs, log = () => {} }) {
	let cache = null;
	let lastGood = null;
	let failing = null;
	const fail = (why) => {
		cache = null;
		if (failing !== why) {
			failing = why;
			log("residents_last_good", { why, kept: lastGood !== null });
		}
		return lastGood;
	};
	const good = (entries, st) => {
		lastGood = entries;
		failing = null;
		cache = st ? { mtimeMs: st.mtimeMs, size: st.size } : null;
		return entries;
	};
	return function residentEntriesNow() {
		if (typeof triggersPath !== "string" || triggersPath === "") return good({}, null);
		let st;
		try {
			st = fs.statSync(triggersPath);
		} catch (error) {
			if (error?.code === "ENOENT") return good({}, null);
			return fail(codeOf(error));
		}
		if (cache && lastGood && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return lastGood;
		try {
			return good(parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath).residents ?? {}, st);
		} catch (error) {
			if (error?.code === "ENOENT") return good({}, null);
			return fail(error?.newer === true ? "newer" : "invalid");
		}
	};
}

/**
 * The supervisor. Arguments:
 *
 *   entries       `() => block | null`, the current `residents` block (`makeResidentEntriesReader`), or the block itself
 *   workerName    this worker's name: the entries whose `worker` it is are served here, and no other
 *   host          the name the lease, the records and the audit carry (the worker's name by default)
 *   venues        venue name -> `makeResidentRunner`'s runner: `options`, `check`, `run`, `stop`, `listContainers`,
 *                 `listNetworks`
 *   leaseFor      `(name) => lease` (`makeResidentLease` bound to the worker's Valkey client)
 *   readLease     `async (name) => holder`: who holds a resident's lease now (`readResidentLease`): `{ host, token }`,
 *                 null for nobody, `{ unreadable }` when Valkey did not answer. What the boot sweep judges a name by
 *   state         `{ readPauses, setPaused, writeStatus, pushSegment }`, `resident-state.mjs`'s, bound to the client
 *   hostBudget    `() => budget | null`: `residentFits(extra)` and `refresh()` (`makeHostBudget`'s)
 *   egress        `makeResidentEgress`'s: `armed`, `ready`, `open`, `close`, `reattach`
 *   records       `makeResidentRecords`'s, with `current(name)`, the newest segment this host holds
 *                 (`currentResidentSegment`); `audit` `makeResidentAudit`'s
 *   feedFilter    `makeResidentFeedFilter`'s, or null
 *   isPaused      `async () => boolean`: whether `pi-jobs` or this worker's host queue is paused; a throw is unreadable
 *                 (`residentKillSwitch`)
 *   preStart      `async (entry) => null | { reason, field? }`: the start refusals that need the deployment and the
 *                 runtime (`credentials-not-built` and the other entry refusals, the folder overlap, the image
 *                 capability), in that order
 *   withdraw      `async (slot) => void`: the credential withdrawal that leads every stop (none to withdraw yet)
 *   residentsDir  `PI_RESIDENTS_DIR`; `maxTurns` the turns bound a resident's container gets
 *   now, timers, fs, log  seams
 *
 * Returns `{ boot, tick, stop, snapshot, reservations }`.
 */
export function makeResidentSupervisor({ entries, workerName, host = workerName, venues = {}, leaseFor, readLease = async () => null, state, hostBudget = () => null, egress, records, audit, feedFilter = null, isPaused, preStart = async () => null, withdraw = async () => {}, residentsDir, maxTurns, now = () => Date.now(), timers = { setInterval, clearInterval }, fs = nodeFs, log = () => {} }) {
	const entriesNow = typeof entries === "function" ? entries : () => entries ?? {};
	/** name -> slot: what this worker knows of one resident it serves. */
	const slots = new Map();
	let interval = null;
	let stopping = false;
	let booting = null;
	/** The tick running now, or null: a tick never runs beside another, and a stop waits for the one in flight. */
	let ticking = null;
	/** The chain every start joins, so starts run one at a time (`tryStart`). */
	let startChain = Promise.resolve();
	/** The venues whose boot listing succeeded; a resident starts on no other (`sweepVenue`). */
	const swept = new Set();
	/** venue -> when its failed listing was last said. */
	const sweepSaidAt = new Map();
	/** `<venue> <name>` -> what the sweep left because another process on this host holds its lease, asked every tick. */
	const pending = new Map();

	const slotFor = (name) => {
		let slot = slots.get(name);
		if (!slot) {
			slot = { name, entry: null, digest: null, lease: null, leaseLost: false, orphanChecked: false, state: "stopped", reason: null, fitted: false, elsewhereHere: false, run: null, restarts: [], backoffMs: 0, refusalBackoffMs: 0, notBefore: 0, egressCheckedAt: 0, heartbeatAgeMs: null, pendingPause: null, pauseFresh: false, busy: null };
			slots.set(name, slot);
		}
		return slot;
	};
	const budget = () => {
		try {
			return hostBudget();
		} catch {
			return null;
		}
	};
	const refreshBudget = () => {
		try {
			budget()?.refresh?.();
		} catch {
			// a refresh that throws is the budget's to say; the reservations are read again on its own tick
		}
	};
	/** Whether a resident counts in the host budget now (see THE RESERVATION above). */
	const reserves = (slot) => slot !== undefined && ((slot.fitted && RESERVING_STATES.includes(slot.state)) || (slot.state === "elsewhere" && slot.elsewhereHere));
	/**
	 * The one place a slot's state changes. A state outside `RESERVING_STATES` ends what passing `residentFits` reserved
	 * (`fitted`, which only `{ fitted: true }` sets), and `{ here }` says whether an `elsewhere` holder is on this host. A
	 * change in what the slot reserves refreshes the host budget at once.
	 */
	const set = (slot, stateWord, reason = null, { fitted = false, here = false } = {}) => {
		const before = reserves(slot);
		slot.state = stateWord;
		slot.reason = reason;
		if (fitted) slot.fitted = true;
		else if (!RESERVING_STATES.includes(stateWord)) slot.fitted = false;
		slot.elsewhereHere = stateWord === "elsewhere" && here === true;
		if (reserves(slot) !== before) refreshBudget();
	};
	const auditSafe = (row) => {
		try {
			audit.append(row);
			return true;
		} catch (err) {
			log("resident_audit_unwritable", { name: row.name, event: row.event, code: codeOf(err) });
			return false;
		}
	};
	const held = (slot) => slot.lease !== null && !slot.leaseLost && slot.lease.heldFor();

	/** The client's own end, or null after `ms`. */
	const within = (promise, ms) =>
		new Promise((resolve) => {
			const timer = setTimeout(() => resolve(null), ms);
			timer.unref?.();
			promise.then((value) => {
				clearTimeout(timer);
				resolve(value);
			});
		});

	/** Stop a running container and wait for its client: the first two steps of every stop. */
	const haltContainer = async (slot, run, graceSeconds) => {
		const venue = venues[run.venue];
		try {
			await venue.stop(residentContainerName(slot.name), { graceSeconds });
		} catch (err) {
			log("resident_stop_failed", { name: slot.name, code: codeOf(err) });
		}
		let result = await within(run.handle.done, RESIDENT_CLIENT_WAIT_MS);
		if (result === null) {
			run.handle.kill();
			result = (await within(run.handle.done, 2_000)) ?? { code: null, line: null, verified: false, error: "client-killed" };
		}
		return result;
	};

	/** The record, the segment summary and the audit row of a segment that ended: written only behind a held fence. */
	const closeSegment = async (slot, run, reason, result) => {
		if (!held(slot)) return;
		const stoppedAt = iso(now());
		try {
			records.close(slot.name, run.segment, { stoppedAt, reason, exitAuth: result?.verified === true ? "verified" : "unverified", restarts: slot.restarts.length });
		} catch (err) {
			log("resident_record_unwritable", { name: slot.name, segment: run.segment, code: codeOf(err) });
		}
		const pushed = await state.pushSegment(slot.lease, slot.name, { segment: run.segment, host, startedAt: iso(run.startedAt), stoppedAt, reason, reservedMicros: null, settledMicros: null, basis: null });
		if (!pushed.ok) log("resident_segment_unwritten", { name: slot.name, segment: run.segment, fenced: pushed.fenced === true });
		auditSafe({ event: "stop", name: slot.name, by: host, reason, segment: run.segment, generation: slot.lease.generation() ?? undefined });
	};

	/** Every stop path but the self-fence: withdraw, stop, grant, network, record, in that order. */
	const stopRun = async (slot, reason, { graceSeconds } = {}) => {
		const run = slot.run;
		if (run === null) return;
		run.stopping = reason;
		await withdraw(slot);
		const result = run.exited ?? (await haltContainer(slot, run, graceSeconds));
		await egress.close(run.venue, slot.name);
		await closeSegment(slot, run, reason, result);
		slot.run = null;
	};

	/**
	 * The self-fence: the stop's first four steps, with the short grace (`RESIDENT_FENCE_GRACE_S`) so the container is
	 * gone before the lease can lapse to a successor, and nothing written after them.
	 */
	const selfFence = async (slot) => {
		log("resident_lease_lost", { name: slot.name, generation: slot.lease?.generation?.() ?? null });
		const run = slot.run;
		if (run !== null) {
			run.stopping = "lease-lost";
			await withdraw(slot);
			if (run.exited === null) await haltContainer(slot, run, RESIDENT_FENCE_GRACE_S);
			await egress.close(run.venue, slot.name);
			slot.run = null;
		}
		slot.lease = null;
		slot.leaseLost = false;
		set(slot, "elsewhere", "lease-lost");
	};

	const release = async (slot) => {
		if (slot.lease === null) return;
		const lease = slot.lease;
		slot.lease = null;
		await lease.release();
	};

	/** A segment this host left open (a crash, a lost lease): recorded `crashed` by the next holder, once it holds the lease. */
	const settleOpen = async (slot) => {
		let open = null;
		try {
			const segment = records.current(slot.name);
			const record = segment === null ? null : records.read(slot.name, segment);
			if (record !== null && record.stoppedAt === null) open = record;
		} catch (err) {
			log("resident_record_unread", { name: slot.name, code: codeOf(err) });
			return;
		}
		if (open === null) return;
		await closeSegment(slot, { segment: open.segment, startedAt: Date.parse(open.startedAt) }, "crashed", null);
	};

	/**
	 * A segment this host left open for a resident it no longer serves (removed from the block, or moved to another
	 * worker), closed `crashed` in its local record by the boot sweep: no lease is taken for such a name, so no summary
	 * goes to Valkey, and the record would otherwise stay open. A name this worker serves is left for `settleOpen`, which
	 * runs behind the lease and writes the summary too.
	 */
	const recordCrashedHere = (name) => {
		try {
			const segment = records.current(name);
			const record = segment === null ? null : records.read(name, segment);
			if (record === null || record.stoppedAt !== null) return;
			records.close(name, segment, { reason: "crashed", exitAuth: "unverified" });
			auditSafe({ event: "stop", name, by: host, reason: "crashed", segment });
		} catch (err) {
			log("resident_record_unwritable", { name, code: codeOf(err) });
		}
	};

	/** Hold the lease, or say why not. True when this worker may act for the resident. */
	const takeLease = async (slot) => {
		if (slot.lease !== null) return held(slot);
		// No lease is taken once the worker is stopping: its stop never meets a resident it began after the stop did.
		if (stopping) return false;
		const lease = leaseFor(slot.name);
		const answer = await lease.acquire();
		if (answer.held === true) {
			slot.lease = lease;
			slot.leaseLost = false;
			slot.orphanChecked = false;
			return true;
		}
		if (answer.unreadable) set(slot, "refused", "lease-unreadable");
		// Another process on this host holds it: that container runs on this host, so its room stays reserved here.
		else set(slot, "elsewhere", null, { here: answer.holder?.host === host });
		return false;
	};

	/** Say a venue's failed listing, at most once a minute (`RESIDENT_SWEEP_SAY_MS`). */
	const saySweepFailed = (venueName, step, err) => {
		const t = now();
		const at = sweepSaidAt.get(venueName);
		if (at !== undefined && t - at < RESIDENT_SWEEP_SAY_MS) return;
		sweepSaidAt.set(venueName, t);
		log("resident_boot_sweep_failed", { venue: venueName, step, code: codeOf(err) });
	};

	/**
	 * Right after this worker takes a lease and before anything else (`DES-RESIDENT-SUPERVISOR`, "Boot"): a container of
	 * the resident's name still on the entry's venue belongs to a holder whose lease lapsed (this host's own process that
	 * died, most often), so it is stopped, its network and grant removed, and its segment recorded `crashed`, and only then
	 * does the resident start. This also keeps a `docker run --name` from meeting the old name. False when the venue could
	 * not be listed: nothing starts, and the next tick asks again.
	 */
	const clearOrphan = async (slot, entry) => {
		const venue = venues[entry.venue];
		if (venue) {
			let listed;
			try {
				listed = await venue.listContainers();
			} catch (err) {
				saySweepFailed(entry.venue, "containers", err);
				return false;
			}
			const container = residentContainerName(slot.name);
			if (listed.some((row) => row.container === container)) {
				await withdraw(slot);
				try {
					await venue.stop(container, {});
				} catch (err) {
					log("resident_stop_failed", { name: slot.name, code: codeOf(err) });
				}
				await egress.close(entry.venue, slot.name);
				log("resident_orphan_stopped", { venue: entry.venue, name: slot.name });
			}
		}
		slot.orphanChecked = true;
		await settleOpen(slot);
		return true;
	};

	const refuse = (slot, reason, t) => {
		set(slot, "refused", reason);
		slot.refusalBackoffMs = slot.refusalBackoffMs ? Math.min(slot.refusalBackoffMs * 2, RESIDENT_REFUSAL_BACKOFF_MAX_MS) : RESIDENT_BACKOFF_MIN_MS;
		slot.notBefore = t + slot.refusalBackoffMs;
	};

	/**
	 * A failure that counts as a restart (a crash, an OOM kill, a return, a thrown handler, a missed beat): backoff, or,
	 * when this one would be the `maxRestarts + 1`-th inside `withinMinutes`, a crash loop. Answers the record's reason.
	 */
	const countFailure = (slot, kind, t, ranMs) => {
		const { maxRestarts, withinMinutes } = slot.entry.restart;
		slot.restarts = slot.restarts.filter((at) => t - at < withinMinutes * 60_000);
		if (slot.restarts.length >= maxRestarts) return "crash-loop";
		slot.restarts.push(t);
		slot.backoffMs = ranMs >= RESIDENT_HEALTHY_RESET_MS || slot.backoffMs === 0 ? RESIDENT_BACKOFF_MIN_MS : Math.min(slot.backoffMs * 2, RESIDENT_BACKOFF_MAX_MS);
		slot.notBefore = t + slot.backoffMs;
		return kind;
	};

	/** The state a stored pause of `kind` shows: `crash-loop` its own state, the rest `paused` with the kind as the reason. */
	const showPause = (slot, kind) => set(slot, kind === "crash-loop" ? "crash-loop" : "paused", kind === "person" ? "paused" : kind);

	/**
	 * Store the supervisor's own stop (`exit-2`, `crash-loop`) in `resident:paused`, behind the fence, and audit it. Until
	 * the row is written the resident stays stopped here (`pendingPause`, asked again every tick), so a write Valkey did
	 * not take never turns into a restart; once written, the tick that wrote it starts nothing either (`pauseFresh`), since
	 * the pauses it read were read before.
	 */
	const storePause = async (slot, kind) => {
		slot.pendingPause = kind;
		showPause(slot, kind);
		if (!held(slot)) return;
		const stored = await state.setPaused(slot.name, { by: host, kind, lease: slot.lease });
		if (!stored.ok) {
			log("resident_pause_unwritten", { name: slot.name, kind });
			return;
		}
		slot.pendingPause = null;
		slot.pauseFresh = true;
		auditSafe({ event: "pause", name: slot.name, by: host, kind, generation: slot.lease.generation() ?? undefined });
	};

	/** After a failure's stop: a crash loop is stored and shown, anything else waits out its backoff. */
	const afterFailure = async (slot, reason) => {
		if (reason !== "crash-loop") {
			set(slot, "restarting", reason);
			return;
		}
		await storePause(slot, "crash-loop");
	};

	/** A container that ended without the worker's stop. */
	const onExit = async (slot, t) => {
		const run = slot.run;
		const result = run.exited;
		const code = result.code;
		const reason = result.verified === true ? result.line?.reason : null;
		if (stopping) {
			// The worker is stopping (a signal its unit sent the attached client may have reached the container first): no
			// restart and no stored pause, only the stop the worker was about to make.
			await stopRun(slot, "worker-stop");
			set(slot, "stopped", "worker-stop");
			return;
		}
		if (code === 2 && reason === RESIDENT_HOLD_SPENT_REASON) {
			await stopRun(slot, "hold-spent");
			set(slot, "starting", null);
			return;
		}
		if (code === 2) {
			// Exit 2 is this project's determinate refusal (`RestartPreventExitStatus=2`, DES-SERVICE-ENV-SETUP-SEAM): never
			// restarted until a person resumes it, whether the runner wrote the line or the resident's own code exited 2.
			await stopRun(slot, "exit-2");
			await storePause(slot, "exit-2");
			return;
		}
		if (reason === RESIDENT_SEGMENT_BACKSTOP_REASON) {
			// The runner's own end a minute past midnight: a planned end, not a crash.
			await stopRun(slot, "segment-end");
			set(slot, "starting", null);
			return;
		}
		const recorded = countFailure(slot, "restart", t, t - run.startedAt);
		await stopRun(slot, recorded);
		await afterFailure(slot, recorded);
	};

	/** Start one resident from its current entry, or refuse with a closed reason: one start at a time on this worker. */
	const tryStart = (slot, t) => {
		const next = () => startNow(slot, t);
		const p = startChain.then(next, next);
		startChain = p.catch(() => {});
		return p;
	};

	const startNow = async (slot, t) => {
		if (stopping) return;
		const entry = slot.entry;
		const venue = venues[entry.venue];
		if (!venue) return refuse(slot, "venue-unsupported", t);
		let refusal = null;
		try {
			refusal = await preStart(entry);
		} catch (err) {
			log("resident_prestart_failed", { name: slot.name, code: codeOf(err) });
			refusal = { reason: "runtime-unavailable" };
		}
		if (refusal) return refuse(slot, refusal.reason, t);
		if (!egress.armed) return refuse(slot, "egress-off", t);
		const ready = await egress.ready(entry.venue);
		if (!ready.ok) return refuse(slot, ready.reason ?? "egress-not-ready", t);
		// A resident the reservations already count passes nothing more; one not counted yet passes its size, and counts
		// from the moment it passes, so the next start (they run one at a time) is judged with it.
		const counted = reserves(slot);
		const fits = budget()?.residentFits?.(counted ? null : { memMiB: entry.memMiB, cpuCenti: entry.cpuCenti }) ?? { fits: true };
		if (fits.fits === false) return refuse(slot, "host-budget", t);
		set(slot, "starting", null, { fitted: true });
		let options;
		try {
			options = await venue.options(entry);
		} catch {
			options = { refused: "runtime-unavailable" };
		}
		if (options?.refused) return refuse(slot, options.refused, t);
		const segmentEnd = nextUtcMidnight(t);
		// The argv built once and dropped: an entry this venue cannot run is a refused start, never a failed container.
		if (typeof venue.check === "function") {
			try {
				venue.check({ entry, segmentEndMs: segmentEnd, maxTurns, options });
			} catch (err) {
				log("resident_run_refused", { name: slot.name, error: classOf(err) });
				return refuse(slot, "run-args-refused", t);
			}
		}
		const paths = residentPaths(residentsDir, slot.name);
		try {
			for (const dir of [paths.dir, paths.heartbeat, paths.feed]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			// A beat from the last container never counts for this one.
			fs.rmSync(paths.beat, { force: true });
		} catch {
			return refuse(slot, "residents-dir-unwritable", t);
		}
		feedFilter?.sync(entry);
		const opened = await egress.open(entry.venue, entry);
		if (!opened.ok) return refuse(slot, "egress-not-ready", t);
		let record;
		try {
			record = records.open({ name: slot.name, venue: entry.venue, image: entry.image, restarts: slot.restarts.length, credentials: [], startedAt: iso(t) });
		} catch {
			await egress.close(entry.venue, slot.name);
			return refuse(slot, "history-unwritable", t);
		}
		/** A start given up before its container: its network and grant go, and its record, since nothing ran under it. */
		const abandon = async () => {
			await egress.close(entry.venue, slot.name);
			try {
				records.discard?.(slot.name, record.segment);
			} catch (err) {
				log("resident_record_unwritable", { name: slot.name, segment: record.segment, code: codeOf(err) });
			}
		};
		// The lease and the stop asked once more right before the container: a start never begins behind a fence that
		// lapsed, nor once the worker began to stop.
		if (!held(slot) || stopping) {
			await abandon();
			return;
		}
		// The audit row last, right before the container: a start whose row cannot be written does not happen, and no
		// `start` row is written for a start that any step above refused.
		if (!auditSafe({ event: "start", name: slot.name, by: host, segment: record.segment, generation: slot.lease.generation() ?? undefined })) {
			await abandon();
			return refuse(slot, "history-unwritable", t);
		}
		const run = { venue: entry.venue, segment: record.segment, startedAt: t, segmentEnd, digest: slot.digest, handle: null, exited: null, stopping: null };
		try {
			run.handle = venue.run({ entry, segment: record.segment, segmentEndMs: segmentEnd, maxTurns, options });
		} catch (err) {
			// `check` built this argv already, so what is left is the segment log that could not be opened (a code of the
			// filesystem), or a defect: either way a refused start, never a restart.
			log("resident_run_refused", { name: slot.name, code: codeOf(err), error: classOf(err) });
			await abandon();
			return refuse(slot, typeof err?.code === "string" && /^E[A-Z]+$/.test(err.code) ? "history-unwritable" : "run-args-refused", t);
		}
		slot.run = run;
		run.handle.done.then((result) => {
			if (slot.run === run) run.exited = result;
		});
		slot.refusalBackoffMs = 0;
		slot.egressCheckedAt = t;
		slot.heartbeatAgeMs = entry.heartbeat === false ? null : 0;
		set(slot, "running", null);
	};

	/** One resident's step at `t`, under the tick's reads `ctx`. */
	const step = async (slot, ctx, t) => {
		const entry = ctx.assigned.get(slot.name) ?? null;
		// The fence first: a holder whose lease lapsed acts on nothing else.
		if (slot.lease !== null && (slot.leaseLost || !slot.lease.heldFor())) {
			await selfFence(slot);
			if (entry === null) slots.delete(slot.name);
			return;
		}
		if (entry === null) {
			// Removed from the block, or moved to another worker: stopped, the lease given up, the slot forgotten.
			if (slot.run !== null) await stopRun(slot, "entry-removed");
			await release(slot);
			slots.delete(slot.name);
			refreshBudget();
			return;
		}
		const digest = residentEntryDigest(entry);
		const changed = slot.digest !== null && slot.digest !== digest;
		if (changed) {
			// A changed entry is asked again at once, whatever an earlier refusal's backoff said.
			slot.notBefore = 0;
			slot.refusalBackoffMs = 0;
		}
		slot.entry = entry;
		slot.digest = digest;
		// Its size may be another now, and what it reserves is read from the current entry.
		if (changed && reserves(slot)) refreshBudget();
		if (slot.lease === null && venues[entry.venue] && !swept.has(entry.venue)) {
			// The venue's boot listing has not succeeded yet: no lease is taken (another host carrying this worker's name may
			// run it meanwhile), nothing starts here before it does, and no restart is counted.
			set(slot, "starting", null);
			return;
		}
		if (!(await takeLease(slot))) return;
		if (!slot.orphanChecked && !(await clearOrphan(slot, entry))) {
			if (!stopping) set(slot, "starting", null);
			await writeStatus(slot, t);
			return;
		}
		if (slot.run !== null && slot.run.exited !== null) await onExit(slot, t);
		const pause = ctx.pauses?.[slot.name] ?? null;
		if (slot.run !== null) {
			const run = slot.run;
			if (ctx.kill === "paused") {
				await stopRun(slot, "kill-switch");
				set(slot, "paused", "kill-switch");
			} else if (pause !== null) {
				await stopRun(slot, "paused");
				showPause(slot, pause.kind);
			} else if (run.digest !== digest) {
				// A changed entry restarts from the current configuration at once: a narrowed entry is narrow from its next
				// container, and a planned end counts no restart.
				await stopRun(slot, "entry-changed");
			} else if (t >= run.segmentEnd) {
				await stopRun(slot, "segment-end");
			} else {
				const beat = heartbeatState({ beatPath: residentPaths(residentsDir, slot.name).beat, heartbeat: entry.heartbeat, startedAt: run.startedAt, t, fs });
				slot.heartbeatAgeMs = beat.ageMs;
				if (beat.missed) {
					const recorded = countFailure(slot, "missed-heartbeat", t, t - run.startedAt);
					await stopRun(slot, recorded);
					await afterFailure(slot, recorded);
				} else {
					if (t - slot.egressCheckedAt >= RESIDENT_EGRESS_CHECK_MS) {
						slot.egressCheckedAt = t;
						const answer = await egress.reattach(run.venue, entry);
						if (answer.reattached) auditSafe({ event: "egress-reattached", name: slot.name, by: host, segment: run.segment, generation: slot.lease.generation() ?? undefined });
						else if (!answer.ok) log("resident_egress_unchecked", { name: slot.name, why: answer.why ?? null });
					}
					feedFilter?.sync(entry);
					set(slot, "running", null);
				}
			}
		}
		if (slot.run === null && !stopping) {
			if (slot.pendingPause !== null) {
				await storePause(slot, slot.pendingPause);
			} else if (slot.pauseFresh) {
				slot.pauseFresh = false;
			} else if (ctx.kill === "unreadable" || ctx.pauses === null) {
				// Fail closed: a resident never starts on a pause flag that could not be read.
				set(slot, "refused", "pause-unreadable");
			} else if (ctx.kill === "paused") {
				set(slot, "paused", "kill-switch");
			} else if (pause !== null) {
				showPause(slot, pause.kind);
				// Resumed later, it starts afresh: a new restart window and no backoff.
				slot.restarts = [];
				slot.backoffMs = 0;
				slot.notBefore = 0;
			} else if (t < slot.notBefore) {
				if (slot.state !== "refused") set(slot, "restarting", slot.reason);
			} else {
				await tryStart(slot, t);
			}
		}
		await writeStatus(slot, t);
	};

	const writeStatus = async (slot, t) => {
		if (!held(slot)) return;
		const run = slot.run;
		const out = await state.writeStatus(slot.lease, slot.name, {
			state: slot.state,
			reason: slot.reason,
			host,
			at: iso(t),
			segment: run !== null ? { number: run.segment, startedAt: iso(run.startedAt) } : null,
			heartbeatAgeMs: run !== null ? slot.heartbeatAgeMs : null,
			restarts: slot.restarts.length,
			spend: null,
			credentials: [],
			exchange: slot.entry?.exchange?.with ?? null,
		});
		if (!out.ok && out.fenced) slot.leaseLost = true;
	};

	/** The tick's reads, once for every resident: the kill switch, the stored pauses, the block. */
	const readContext = async () => {
		let kill;
		try {
			kill = (await isPaused()) === true ? "paused" : "clear";
		} catch {
			kill = "unreadable";
		}
		const read = await state.readPauses();
		const block = entriesNow();
		const assigned = new Map();
		if (block !== null) for (const [name, entry] of Object.entries(block)) if (entry?.worker === workerName) assigned.set(name, entry);
		return { kill, pauses: read.pauses, assigned, known: block !== null };
	};

	/** Whether this host ever kept a resident's folders: a resident's name under `PI_RESIDENTS_DIR`. */
	const keptHere = () => {
		try {
			return fs.readdirSync(residentsDir).some((name) => residentNameProblem(name) === null);
		} catch {
			return false;
		}
	};

	/**
	 * One name the sweep found on `venueName`, its container, its network or both (THE BOOT SWEEP above): left, and
	 * remembered in `pending`, while another process on this host holds its lease (or its lease cannot be read); stopped
	 * otherwise, its network and grant removed and, for a name this worker does not serve, its open local segment
	 * recorded `crashed` (`recordCrashedHere`; one it serves is recorded by `settleOpen` once its lease is taken).
	 */
	const sweepName = async (venueName, row, serves) => {
		const key = `${venueName} ${row.name}`;
		let holder;
		try {
			holder = await readLease(row.name);
		} catch (err) {
			holder = { unreadable: codeOf(err) };
		}
		if (holder?.unreadable !== undefined) {
			pending.set(key, row);
			return;
		}
		if (holder !== null && holder.host === host) {
			const mine = slots.get(row.name)?.lease?.value?.() ?? null;
			// This worker's own lease: the check after its acquire (`clearOrphan`) has already taken what was there.
			if (mine !== null && parseLeaseValue(mine)?.token === holder.token) pending.delete(key);
			else pending.set(key, row);
			return;
		}
		pending.delete(key);
		const venue = venues[venueName];
		await withdraw({ name: row.name });
		if (row.container !== null) {
			try {
				await venue.stop(row.container, {});
				log("resident_boot_stopped", { venue: venueName, name: row.name });
			} catch (err) {
				log("resident_stop_failed", { name: row.name, code: codeOf(err) });
			}
		}
		await egress.close(venueName, row.name);
		if (row.network) log("resident_boot_network_removed", { venue: venueName, name: row.name });
		if (!serves(row.name)) recordCrashedHere(row.name);
	};

	/** The boot listing of one venue, containers and networks, each name judged by `sweepName`. Throws nothing. */
	const sweepVenue = async (venueName, venue, serves) => {
		let containers;
		let networks;
		try {
			containers = await venue.listContainers();
		} catch (err) {
			saySweepFailed(venueName, "containers", err);
			return;
		}
		try {
			networks = await venue.listNetworks();
		} catch (err) {
			saySweepFailed(venueName, "networks", err);
			return;
		}
		const rows = new Map();
		for (const { container, name } of containers) rows.set(name, { venue: venueName, name, container, network: false });
		for (const { name } of networks) rows.set(name, { ...(rows.get(name) ?? { venue: venueName, name, container: null }), network: true });
		await Promise.all([...rows.values()].map((row) => sweepName(venueName, row, serves)));
		swept.add(venueName);
		sweepSaidAt.delete(venueName);
	};

	const tick = () => {
		if (stopping || ticking !== null) return Promise.resolve();
		ticking = tickNow().finally(() => {
			ticking = null;
		});
		return ticking;
	};

	const tickNow = async () => {
		const block = entriesNow();
		// The block not read yet (a file that never validated): nothing is started or stopped on a guess.
		if (block === null) return;
		const serves = (name) => block[name]?.worker === workerName;
		// The boot sweep, before any lease is taken, on every venue not listed yet: asked while the file declares a resident
		// for any worker, or this host kept a resident's folders before. A host with neither asks nothing at all.
		const unswept = Object.entries(venues).filter(([venueName]) => !swept.has(venueName));
		if (unswept.length > 0 && (Object.keys(block).length > 0 || keptHere())) for (const [venueName, venue] of unswept) await sweepVenue(venueName, venue, serves);
		// What the sweep left for another process on this host, looked at again: swept once its lease is gone or another host's.
		for (const row of [...pending.values()]) await sweepName(row.venue, row, serves);
		if (stopping) return;
		// A host that serves no resident and holds none reads nothing in Valkey.
		if (slots.size === 0 && !Object.values(block).some((entry) => entry?.worker === workerName)) return;
		const t = now();
		const ctx = await readContext();
		if (!ctx.known) return;
		for (const name of ctx.assigned.keys()) slotFor(name);
		// Every lease is renewed before any step, so a step still running for one resident never ages another's lease.
		await Promise.all(
			[...slots.values()].map(async (slot) => {
				if (slot.lease === null || slot.leaseLost) return;
				const answer = await slot.lease.renew();
				if (!answer.ok && answer.lost) slot.leaseLost = true;
			}),
		);
		const started = [];
		for (const slot of [...slots.values()]) {
			if (slot.busy !== null) continue;
			const p = step(slot, ctx, t)
				.catch((err) => log("resident_step_failed", { name: slot.name, code: codeOf(err), error: classOf(err) }))
				.finally(() => {
					slot.busy = null;
				});
			slot.busy = p;
			started.push(p);
		}
		await Promise.all(started);
	};

	const api = {
		/**
		 * The first tick, then the 5-second timer. The first tick sweeps the resident namespace (`sweepVenue`) before any
		 * lease is taken, then takes the leases and starts each resident fresh. Never throws.
		 */
		boot() {
			booting ??= (async () => {
				try {
					await tick();
				} catch (err) {
					log("resident_tick_failed", { code: codeOf(err) });
				}
				if (!stopping && interval === null) {
					interval = timers.setInterval(() => void tick().catch((err) => log("resident_tick_failed", { code: codeOf(err) })), RESIDENT_TICK_MS);
					interval?.unref?.();
				}
			})();
			return booting;
		},
		tick,
		/**
		 * Stop every resident this worker runs (`worker-stop` unless told otherwise), in the stop order, with the shorter
		 * grace, side by side, and give up every lease. Waits for a tick in flight, and every step and start it began,
		 * first: nothing is started after it, and nothing it stops is started again. Joins the worker's closers.
		 */
		async stop({ reason = "worker-stop" } = {}) {
			stopping = true;
			if (interval !== null) timers.clearInterval(interval);
			interval = null;
			await booting;
			if (ticking !== null) await ticking.catch(() => {});
			await Promise.all([...slots.values()].map((slot) => slot.busy ?? Promise.resolve()));
			await startChain;
			await Promise.all(
				[...slots.values()].map(async (slot) => {
					if (slot.run !== null) {
						if (slot.lease !== null && (slot.leaseLost || !slot.lease.heldFor())) await selfFence(slot);
						else await stopRun(slot, reason, { graceSeconds: RESIDENT_WORKER_STOP_GRACE_S });
					}
					set(slot, "stopped", reason);
					await writeStatus(slot, now());
					await release(slot);
				}),
			);
		},
		/** The worker's closer: `stop` with `worker-stop`. */
		close: () => api.stop({ reason: "worker-stop" }),
		/** What this worker knows of each resident it serves, for doctor and the CLI: words and counts only. */
		snapshot() {
			return [...slots.values()].map((slot) => ({
				name: slot.name,
				state: slot.state,
				reason: slot.reason,
				venue: slot.entry?.venue ?? null,
				segment: slot.run?.segment ?? null,
				startedAt: slot.run ? iso(slot.run.startedAt) : null,
				heartbeatAgeMs: slot.run ? slot.heartbeatAgeMs : null,
				restarts: slot.restarts.length,
				generation: slot.lease?.generation?.() ?? null,
			}));
		},
		/**
		 * What the residents reserve on this host, for the host budget (`residentReservations`, `DES-HOST-BUDGET`): each
		 * entry of the block for this worker whose slot reserves now (THE RESERVATION above, `residentReservationsOf`), at
		 * the entry's current size.
		 */
		reservations() {
			let block = null;
			try {
				block = entriesNow();
			} catch {
				block = null;
			}
			const { memMiB, cpuCenti, count } = residentReservationsOf({ entries: block ?? {}, workerName, counts: (name) => reserves(slots.get(name)) });
			return { memMiB, cpuCenti, count };
		},
	};
	return api;
}
