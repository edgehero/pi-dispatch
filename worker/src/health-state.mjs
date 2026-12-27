/**
 * What is kept of each health target between two measurements (issue #1316, `INT-HEALTH-TARGETS`), and the one rule that
 * moves it (`nextHealthState`). A target is `met`, `off` or `unknown`. Unknown is never met: a forge that did not answer, a
 * probe that failed or a worker that was off says nothing about the target, so the last value stays beside it, with its time.
 *
 * THE CLOCK OF A RED BRANCH is `redSince`, kept here and not worked out from the branch, so a worker that restarts goes on
 * counting and a new commit does not start it again: the tip that is red now may be the fifth since the first failure. It starts
 * at the first look that finds the tip failed, moved back to when the forge says the first of its failed checks ended where
 * that is earlier, never to before the last look that found it green. Only a tip whose checks all passed ends it. A tip
 * whose checks are still running, or that has none, is neither: a red branch stays red and its hours go on, and a green one
 * keeps its last answer for `HEALTH_WAITING_MS`, after which nobody knows.
 *
 * WHAT CLOSES AN ISSUE is `metMs`: the time between two neighbouring looks that both met the target, added up. One look between
 * them that finds the checks still running does not part them, or a branch that is pushed to all day would never have been green.
 * Two or more of those in a row do: the time around them does not count, and what was counted before stays. An unknown, an off, or two looks more than one and a
 * half interval apart, so one is missing between them, start the count again at nothing.
 *
 * Keys: `health:state:<source>` (a hash, a target's id to its JSON, 35 days after its last write),
 * `health:claim:<hash>` (one target's one interval, taken by one worker) and `health:able:<hash>` (a worker that can run this
 * target's probe is alive, for `HEALTH_ABLE_MS` after it last said so). Ids, numbers, times and closed words; never a
 * label, a probe's path or what a probe printed.
 */
import { createHash } from "node:crypto";

export const HEALTH_STATES = Object.freeze(["met", "off", "unknown"]);
/**
 * Why a target is unknown. The first four are what a measurement can answer; then a label the repository does not have, a label
 * with nothing open that could not be looked for to the end, a list longer than the pages read, a tip whose checks are running or that has none, a repository the project does not hold, and a target
 * nothing measured in its time.
 */
export const HEALTH_UNKNOWN_REASONS = Object.freeze(["forge-unreadable", "probe-timeout", "probe-invalid", "probe-unknown", "no-label", "label-unread", "count-cut", "checks-pending", "no-checks", "not-in-project", "not-measured"]);
export const HEALTH_STATE_TTL_MS = 35 * 86_400_000;
/** How long a green branch keeps its answer while its tip's checks run or it has none. */
export const HEALTH_WAITING_MS = 3 * 3_600_000;
/** How long a worker that said it can run a probe is taken to be alive. It says so every minute, also in the middle of a turn. */
export const HEALTH_ABLE_MS = 3 * 60_000;
const HOUR_MS = 3_600_000;

/** The longest two measurements of one source may lie apart and still be neighbours. */
export const healthGapMs = (intervalMinutes) => intervalMinutes * 90_000;

const digest = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
/** What a target measures, which its memory belongs to, and its limit, which its answer belongs to. */
const measuredOf = (t) => digest([t.measure, t.repo ?? null, t.label ?? null, t.probe ?? null]);
const boundOf = (t) => (t.max !== undefined ? `max ${t.max}` : `min ${t.min}`);

/** What a value says of its limit. One that is only a least number can prove a target off by its `max`, and never that it is met. */
export function judgeHealth(target, value, atLeast = false) {
	if (atLeast) return target.max !== undefined && value > target.max ? "off" : "unknown";
	return (target.max !== undefined ? value <= target.max : value >= target.min) ? "met" : "off";
}

/**
 * The state after one measurement. `prev` is the state before it or null, `measured` what `health-reads.mjs` or a probe
 * answered, `now` the clock. Pure.
 */
export function nextHealthState(prev, target, measured, { now, intervalMinutes }) {
	const gap = healthGapMs(intervalMinutes);
	const what = measuredOf(target);
	const bound = boundOf(target);
	// Another repository, label or probe under the same id is another target; another limit keeps what was read and asks anew.
	const same = prev !== null && prev?.what === what;
	const old = same ? prev : {};
	const sameBound = same && prev.bound === bound;
	const kept = {
		what, bound, at: now,
		value: old.value ?? null, valueAt: old.valueAt ?? null, ...(old.atLeast === true && { atLeast: true }),
		redSince: old.redSince ?? null, greenAt: old.greenAt ?? null,
		offSince: sameBound ? old.offSince ?? null : null,
		metMs: 0, metUntil: null, reason: null, unknownSince: null, waitingSince: null, waitingLooks: 0,
	};
	const unknown = (reason) => ({ ...kept, state: "unknown", reason, unknownSince: old.state === "unknown" ? old.unknownSince ?? now : now });
	/** `seen`: whether this look itself read the answer, or a red clock ran on while the checks were running. */
	const judged = (value, { atLeast = false, seen = true, redSince = kept.redSince, greenAt = kept.greenAt } = {}) => {
		const state = judgeHealth(target, value, atLeast);
		const now_ = { ...kept, value, valueAt: now, redSince, greenAt };
		delete now_.atLeast;
		if (atLeast) now_.atLeast = true;
		if (state === "unknown") return { ...unknown("count-cut"), value, valueAt: now, atLeast: true };
		if (state === "off") return { ...now_, state, offSince: kept.offSince ?? now };
		const neighbour = sameBound && old.state === "met" && Number.isFinite(old.at) && now - old.at <= gap;
		const { metMs = 0, metUntil = null, waitingSince = null, waitingLooks = 0 } = neighbour ? old : {};
		if (!seen) return { ...now_, state, offSince: null, metMs, metUntil, waitingSince: waitingSince ?? now, waitingLooks: waitingLooks + 1 };
		// The time since the last look that met it, unless more than one that said nothing lies between.
		const since = metUntil === null || waitingLooks > 1 ? 0 : Math.max(0, now - metUntil);
		return { ...now_, state, offSince: null, metMs: metMs + since, metUntil: now };
	};
	if (measured.unknown !== undefined) return unknown(measured.unknown);
	if (measured.red === false) return judged(0, { redSince: null, greenAt: now });
	if (measured.red === true) {
		const said = Number.isFinite(measured.since) && measured.since > 0 ? Math.min(now, Math.max(measured.since, kept.greenAt ?? 0)) : now;
		const redSince = kept.redSince ?? said;
		return judged(Math.floor(((now - redSince) / HOUR_MS) * 100) / 100, { redSince });
	}
	if (measured.waiting !== undefined) {
		if (kept.redSince !== null) return judged(Math.floor(((now - kept.redSince) / HOUR_MS) * 100) / 100, { seen: false });
		const waitingSince = old.waitingSince ?? now;
		// A green branch, or one a `min` finds off at zero, keeps its answer for a while; with none to keep, nobody knows.
		if (sameBound && old.state !== "unknown" && kept.greenAt !== null && now - old.at <= gap && now - waitingSince <= HEALTH_WAITING_MS) return { ...old, at: now, waitingSince, waitingLooks: (old.waitingLooks ?? 0) + 1 };
		return unknown(measured.waiting);
	}
	return judged(measured.value, { atLeast: measured.atLeast === true });
}

/**
 * How long the target was measured as met without an unknown, an off or a missing look between: 0 when it is not met, when the last
 * look is older than a neighbour may be (nothing measures it any more), or when there is no state at all.
 */
export function coveredMs(state, { now, intervalMinutes }) {
	if (state?.state !== "met" || !Number.isFinite(state.metMs) || !(now - state.at <= healthGapMs(intervalMinutes))) return 0;
	return Math.max(0, state.metMs);
}

/**
 * What a page reads: the kept state, or `unknown` for a target with none, another target's or another limit's, or whose last
 * measurement is older than a neighbour may be. The last value and its time stay beside an unknown one.
 */
export function readHealthState(state, target, { now, intervalMinutes }) {
	const mine = state !== null && state !== undefined && state.what === measuredOf(target);
	const value = mine && Number.isFinite(state.value) ? state.value : null;
	const shown = { value, atLeast: value !== null && state.atLeast === true, valueAt: value === null ? null : state.valueAt ?? null, at: mine ? state.at ?? null : null };
	if (!mine || state.bound !== boundOf(target)) return { ...shown, state: "unknown", reason: "not-measured", unknownSince: null, offSince: null };
	const offSince = state.offSince ?? null;
	if (!HEALTH_STATES.includes(state.state)) return { ...shown, state: "unknown", reason: "not-measured", unknownSince: null, offSince };
	if (state.state === "unknown") return { ...shown, state: "unknown", reason: HEALTH_UNKNOWN_REASONS.includes(state.reason) ? state.reason : "not-measured", unknownSince: state.unknownSince ?? null, offSince };
	if (!(now - state.at <= healthGapMs(intervalMinutes))) return { ...shown, state: "unknown", reason: "not-measured", unknownSince: state.at ?? null, offSince };
	return { ...shown, state: state.state, reason: null, unknownSince: null, offSince: state.state === "off" ? offSince : null };
}

export const healthStateKey = (source) => `health:state:${source}`;

/** One kept hash as `hgetall` answers it (an object, or a pipeline's flat list), as a Map of a target's id to its state. */
export function healthStatesOf(reply) {
	const rows = Array.isArray(reply) ? reply.flatMap((id, i) => (i % 2 === 0 ? [[id, reply[i + 1]]] : [])) : Object.entries(reply ?? {});
	const parse = (text) => {
		try {
			const value = JSON.parse(text);
			return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
		} catch {
			return null;
		}
	};
	return new Map(rows.map(([id, text]) => [id, parse(text)]).filter(([, state]) => state !== null));
}

/** The kept states and the claims, over one Valkey client. */
export function makeHealthStore(redis, { ttlMs = HEALTH_STATE_TTL_MS } = {}) {
	return {
		/** One interval of one target, for one worker. An edited source is another claim, so a new target waits for no interval. */
		async claim(source, declared, id, slot) {
			const interval = declared.health.intervalMinutes * 60_000;
			return (await redis.set(`health:claim:${digest([source, declared, id, slot])}`, "1", "PX", interval * 2, "NX")) === "OK";
		},
		/** Says that this worker is alive and can run the probes of `targets` (`[source, declared, id]`). */
		async markAble(targets) {
			await Promise.all(targets.map((target) => redis.set(`health:able:${digest(target)}`, "1", "PX", HEALTH_ABLE_MS)));
		},
		isAble: async (source, declared, id) => (await redis.exists(`health:able:${digest([source, declared, id])}`)) === 1,
		/** The kept state of each target, by id. */
		async read(source) {
			return healthStatesOf(await redis.hgetall(healthStateKey(source)));
		},
		async write(source, id, state) {
			const key = healthStateKey(source);
			await redis.multi().hset(key, { [id]: JSON.stringify(state) }).pexpire(key, ttlMs).exec();
		},
		/** Drops the state of every target of `source` that `keep` does not name. */
		async prune(source, keep) {
			const key = healthStateKey(source);
			const gone = (await redis.hkeys(key)).filter((id) => !keep.includes(id));
			if (gone.length > 0) await redis.hdel(key, ...gone);
			return gone;
		},
		drop: (source) => redis.del(healthStateKey(source)),
	};
}
