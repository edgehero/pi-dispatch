/**
 * A resident's Valkey state beside its lease (issue #1136, `INT-RESIDENT-RUNTIME-CONTRACT`, "Keys"; the lease and the
 * generation are `resident-lease.mjs`'s):
 *
 *   `resident:paused`               a hash, name -> `{"by","at","kind"}`, `kind` `person`, `exit-2` or `crash-loop`; no
 *                                   expiry; BACKED UP, since losing it restarts a resident a person paused. A person's
 *                                   pause and resume (the CLI, the console) are plain writes; the supervisor's `exit-2`
 *                                   and `crash-loop` go through its lease (`setResidentPaused` with a `lease`). The fleet
 *                                   kill switch is never stored here: it is read from the queues.
 *   `resident:status:<name>`        JSON, the supervisor's every tick, fenced, 1 day; derived, so not backed up. Its
 *                                   `egress` fact (issue #1152) says a running resident's grant has not held since a
 *                                   check found it so, until a later check writes it again.
 *   `resident:segments:<name>`      a list of the newest 20 segment summaries, fenced `LPUSH` and `LTRIM`, 35 days;
 *                                   derived (the records on the resident's host hold the same facts), not backed up.
 *   `resident:budget-days:<name>`   a set of UTC days whose ledger hash still holds a `held` hold, 35 days; ordered by the
 *                                   lease and the ledger's own compare-and-set, so not fenced; BACKED UP, the boot
 *                                   settlement walks it.
 *   `resident:budget:<name>:<day>`  the run budget ledger's hash under a key prefix (`RESIDENT_BUDGET_PREFIX`), written by
 *                                   the spend build through `makeRunBudgetLedger`; BACKED UP, as `run:budget:*` is.
 *
 * Every read is bounded and answers what it could not read rather than throwing, for the CLI and the console. Every write
 * takes its clock from the caller.
 */

import { residentNameProblem } from "./container-names.mjs";
import { DETACH_STAYED_STATES, REATTACH_LOST_REASONS } from "./endpoint-grants.mjs";
import { readResidentLease } from "./resident-lease.mjs";
import { RESIDENT_HOLD_BASES, RESIDENT_SEGMENT_REASONS } from "./resident-records.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const RESIDENT_PAUSED_KEY = "resident:paused";
export const RESIDENT_STATUS_PREFIX = "resident:status:";
export const RESIDENT_SEGMENTS_PREFIX = "resident:segments:";
export const RESIDENT_BUDGET_DAYS_PREFIX = "resident:budget-days:";
export const RESIDENT_BUDGET_PREFIX = "resident:budget:";

/** The status key's life: the next tick writes it again, and a resident nobody supervises drops out within a day. */
export const RESIDENT_STATUS_TTL_MS = 86_400_000;
/**
 * How old a status row may be before a reader shows it as what its worker last said, not as now (issue #1136, the
 * console). The supervisor writes it at the end of every resident's step, once a tick (`RESIDENT_TICK_MS`, 5 s), and a
 * step may hold the next one back by its longest wait (a stop's 30 s grace, then a settlement's bounded calls). A minute
 * is twelve ticks: past that, at least three writes are missed even behind the longest step, so the worker or its Valkey
 * link is gone, and a heartbeat age or an uptime read from the row would be a frozen number. A test pins it to the tick.
 */
export const RESIDENT_STATUS_STALE_MS = 60_000;
/** How many segment summaries the list keeps. */
export const RESIDENT_SEGMENTS_MAX = 20;
/** The segments' and the budget days' life: the run budget ledger's 35 days (`RUN_BUDGET_TTL_MS`), so neither outlives the hash it describes. */
export const RESIDENT_STATE_TTL_MS = 35 * 86_400_000;
/** The bound on one read or write. */
export const RESIDENT_STATE_BOUND_MS = 2_000;

/** A person's pause, an exit 2's stop and a crash loop's stop: the three stored kinds. */
export const RESIDENT_PAUSE_KINDS = Object.freeze(["person", "exit-2", "crash-loop"]);
/** A resident's closed states (`DES-RESIDENT-SUPERVISOR`). */
export const RESIDENT_STATES = Object.freeze(["starting", "running", "restarting", "paused", "crash-loop", "stopped", "refused", "elsewhere"]);

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const WORD = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NAME = /^[A-Za-z0-9._-]{1,64}$/;
const counted = (v) => Number.isSafeInteger(v) && v >= 0;
const nullableCount = (v) => v === null || counted(v);
const isPlainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function keyFor(prefix, name) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	return `${prefix}${name}`;
}
export const residentStatusKey = (name) => keyFor(RESIDENT_STATUS_PREFIX, name);
export const residentSegmentsKey = (name) => keyFor(RESIDENT_SEGMENTS_PREFIX, name);
export const residentBudgetDaysKey = (name) => keyFor(RESIDENT_BUDGET_DAYS_PREFIX, name);

/** `resident:budget:<name>:<YYYY-MM-DD>`, one ledger hash per resident per UTC day. */
export function residentBudgetKey(name, day) {
	if (typeof day !== "string" || !DAY.test(day)) throw new TypeError("a budget day is YYYY-MM-DD");
	return `${keyFor(RESIDENT_BUDGET_PREFIX, name)}:${day}`;
}

function bounded(promise, ms) {
	let timer;
	return Promise.race([
		Promise.resolve(promise).finally(() => clearTimeout(timer)),
		new Promise((_resolve, reject) => {
			timer = setTimeout(() => reject(Object.assign(new Error(`no answer in ${ms} ms`), { code: "ETIMEDOUT" })), ms);
		}),
	]);
}
const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");

// ── the pause hash ──────────────────────────────────────────────────────────────────────────────────────────────────

/** A pause row, checked: `{ by, at, kind }`, or null for anything that is not one. */
export function parsePausedRow(value) {
	let raw = value;
	try {
		if (typeof value === "string") raw = JSON.parse(value);
	} catch {
		return null;
	}
	if (!isPlainObject(raw) || !RESIDENT_PAUSE_KINDS.includes(raw.kind) || typeof raw.at !== "string" || !ISO.test(raw.at) || typeof raw.by !== "string" || raw.by === "" || raw.by.length > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(raw.by)) return null;
	return { by: raw.by, at: raw.at, kind: raw.kind };
}

/**
 * Stop `name` with a stored pause: `{ by, kind }` at `now()`. With `lease` (the supervisor's `exit-2` and `crash-loop`),
 * the write runs behind its fence and a holder that lost its lease writes nothing (`{ ok: false, fenced: true }`).
 * Without one (a person's pause, the CLI's and the console's), a plain `HSET`, or with `ifAbsent` an `HSETNX` (the
 * console's): a pause already stored, a crash loop's written since the caller read the hash among them, is never written
 * over, and the answer says so (`{ ok: false, exists: true }`). Returns `{ ok: true, row }`, or `{ ok: false, ... }`
 * saying why; never throws for Valkey.
 */
export async function setResidentPaused(redis, name, { by, kind, lease = null, ifAbsent = false, now = () => Date.now(), boundMs = RESIDENT_STATE_BOUND_MS }) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	const row = parsePausedRow({ by, kind, at: new Date(now()).toISOString() });
	if (row === null) throw new TypeError("a pause is { by, kind } with kind one of RESIDENT_PAUSE_KINDS");
	const text = JSON.stringify(row);
	if (lease !== null) {
		const out = await lease.fenced("return redis.call('HSET', KEYS[2], ARGV[2], ARGV[3])", [RESIDENT_PAUSED_KEY], [name, text]);
		return out.ok ? { ok: true, row } : out;
	}
	try {
		if (ifAbsent) return Number(await bounded(redis.hsetnx(RESIDENT_PAUSED_KEY, name, text), boundMs)) === 1 ? { ok: true, row } : { ok: false, exists: true };
		await bounded(redis.hset(RESIDENT_PAUSED_KEY, name, text), boundMs);
		return { ok: true, row };
	} catch (error) {
		return { ok: false, unreadable: codeOf(error) };
	}
}

// Clears one resident's field only while it still holds the row the person was shown: a pause written between the read
// and the confirm is never cleared by a resume that did not see it.
const CLEAR_PAUSED = "if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then return redis.call('HDEL', KEYS[1], ARGV[1]) else return -1 end";

/**
 * Resume `name`: clear its pause field, whatever its kind, but only while it still holds `expect` (the row as read before
 * the person confirmed, `readResidentPauses`' row or its JSON). `{ ok: true }` when cleared; `{ ok: false, changed: true }`
 * when the field holds something else now (nothing cleared); `{ ok: false, unreadable }` when Valkey did not answer.
 */
export async function clearResidentPaused(redis, name, { expect, boundMs = RESIDENT_STATE_BOUND_MS }) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	const expected = typeof expect === "string" ? expect : JSON.stringify(parsePausedRow(expect));
	try {
		const reply = Number(await bounded(redis.eval(CLEAR_PAUSED, 1, RESIDENT_PAUSED_KEY, name, expected), boundMs));
		return reply === 1 ? { ok: true } : { ok: false, changed: true };
	} catch (error) {
		return { ok: false, unreadable: codeOf(error) };
	}
}

/**
 * Every stored pause: `{ pauses: { name: { by, at, kind, raw } }, unreadable: null }`, `raw` the stored JSON (what a
 * resume compares). A field whose name or row is not one is left out, never guessed. On a read Valkey did not answer:
 * `{ pauses: null, unreadable: code }`.
 */
export async function readResidentPauses(redis, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	let raw;
	try {
		raw = (await bounded(redis.hgetall(RESIDENT_PAUSED_KEY), boundMs)) ?? {};
	} catch (error) {
		return { pauses: null, unreadable: codeOf(error) };
	}
	const pauses = {};
	for (const [name, text] of Object.entries(raw)) {
		const row = residentNameProblem(name) === null ? parsePausedRow(text) : null;
		if (row !== null) Object.defineProperty(pauses, name, { value: { ...row, raw: text }, enumerable: true });
	}
	return { pauses, unreadable: null };
}

// ── the status key ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A status row from its fields, checked (a TypeError names what is wrong: a caller passing one is a defect):
 *
 *   state           one of `RESIDENT_STATES`
 *   reason          a closed word or null (a refusal's `RESIDENT_REFUSAL_REASONS` member, a stop's segment reason)
 *   host            the worker that wrote it
 *   at              when, an ISO UTC time
 *   segment         `{ number, startedAt }` of the running segment, or null
 *   heartbeatAgeMs  the beat file's age when read, or null (no heartbeat, or none yet)
 *   restarts        the restarts inside the crash-loop window
 *   spend           `{ todayMicros, holdMicros }`, today's spend against the day hold, or null without models;
 *                   `todayMicros` is null while the day's spend is unknown (none read yet, or unreadable), never 0
 *   credentials     the names of what it holds (variables or a profile), never a value
 *   exchange        the partner's name, or null
 *   egress          null, or `{ lost: { at, why, detach? } }` (issue #1152, the job record's `egressProxy.lost` words):
 *                   from `at`, the first check that found it so, the running segment's grant did not hold
 *                   (`REATTACH_LOST_REASONS`), and no later check has written it again; `detach` (`blocked` or `failed`)
 *                   where the proxy could not be taken off its network, so it stayed there without the grant. Its
 *                   container keeps running (`residentEgressLostText` says what it reaches meanwhile). A row an older
 *                   worker wrote has none, and an older reader drops it.
 */
export function residentStatusRow({ state, reason = null, host, at, segment = null, heartbeatAgeMs = null, restarts = 0, spend = null, credentials = [], exchange = null, egress = null }) {
	if (!RESIDENT_STATES.includes(state)) throw new TypeError("state must be one of RESIDENT_STATES");
	if (reason !== null && (typeof reason !== "string" || reason.length > 64 || !WORD.test(reason))) throw new TypeError("reason must be a closed word or null");
	if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) throw new TypeError("host must be a worker name");
	if (typeof at !== "string" || !ISO.test(at)) throw new TypeError("at must be an ISO UTC time");
	if (segment !== null && (!isPlainObject(segment) || !Number.isSafeInteger(segment.number) || segment.number < 1 || typeof segment.startedAt !== "string" || !ISO.test(segment.startedAt))) throw new TypeError("segment must be { number, startedAt } or null");
	if (!nullableCount(heartbeatAgeMs) || !counted(restarts)) throw new TypeError("heartbeatAgeMs and restarts are counts");
	if (spend !== null && (!isPlainObject(spend) || !nullableCount(spend.todayMicros) || !counted(spend.holdMicros))) throw new TypeError("spend must be { todayMicros, holdMicros } or null");
	if (!Array.isArray(credentials) || credentials.length > 16 || credentials.some((c) => typeof c !== "string" || !NAME.test(c))) throw new TypeError("credentials must be names only");
	if (exchange !== null && residentNameProblem(exchange) !== null) throw new TypeError("exchange must be a resident's name or null");
	const lost = egress?.lost;
	if (egress !== null && (!isPlainObject(egress) || Object.keys(egress).some((k) => k !== "lost") || !isPlainObject(lost) || typeof lost.at !== "string" || !ISO.test(lost.at) || !REATTACH_LOST_REASONS.includes(lost.why) || (lost.detach !== undefined && !DETACH_STAYED_STATES.includes(lost.detach)))) {
		throw new TypeError("egress must be { lost: { at, why, detach? } } or null");
	}
	return { v: 1, state, reason, host, at, segment: segment === null ? null : { number: segment.number, startedAt: segment.startedAt }, heartbeatAgeMs, restarts, spend: spend === null ? null : { todayMicros: spend.todayMicros, holdMicros: spend.holdMicros }, credentials: [...credentials], exchange, egress: egress === null ? null : { lost: { at: lost.at, why: lost.why, ...(lost.detach !== undefined ? { detach: lost.detach } : {}) } } };
}

/** What failed, for each `egress.lost.why`, in the words a person reads. */
const EGRESS_LOST_CAUSE = Object.freeze({
	connect: "the proxy could not be connected to its network again",
	"grant-folder-unreadable": "the worker could not list its grant folder",
	"proxy-address-unread": "the proxy showed no address on its network",
	"stale-grant-unremovable": "a grant left at the proxy's new address could not be removed",
	"grant-unwritable": "its grant could not be written again",
	"grant-unreadable": "the proxy's grant helper did not confirm its grant",
});

/**
 * A status row's `egress.lost` in words (issue #1152), one sentence doctor, `pi-dispatch resident list` and the console
 * each put after their own "since <at>": what failed, what the resident reaches until a check writes its grant again, and
 * that its container keeps running. Taken off its network (or never put back) it reaches no host. A proxy the detach gate
 * kept on the network, or whose disconnect failed, holds no grant for it, so its requests pass as a job's do: the egress
 * allowlist's hosts and none of its private endpoints, or, where a grant left at that address could not be removed, what
 * that grant names.
 */
export function residentEgressLostText(lost) {
	const cause = EGRESS_LOST_CAUSE[lost?.why] ?? "its grant did not hold";
	if (DETACH_STAYED_STATES.includes(lost?.detach)) {
		const stayed = lost.detach === "blocked" ? "the detach gate refused to take the proxy off its network" : "the proxy's disconnect from its network failed";
		const reach = lost.why === "stale-grant-unremovable" ? "it may reach what that grant names" : "its requests pass as a job's do (the egress allowlist's hosts, none of its private endpoints)";
		return `${cause}, and ${stayed}, so ${reach} until a check writes its grant again; its container keeps running`;
	}
	return `${cause}${lost?.why === "connect" ? "" : ", and the proxy was taken off its network"}, so it reaches no host until a check writes its grant again; its container keeps running`;
}

/** A status read back, held to the same rules, or null. */
export function parseResidentStatus(text) {
	try {
		const raw = typeof text === "string" ? JSON.parse(text) : text;
		return raw?.v === 1 ? residentStatusRow(raw) : null;
	} catch {
		return null;
	}
}

/**
 * The supervisor's status write, behind `lease`'s fence: `SET resident:status:<name> <json> PX 1 day`. Returns
 * `{ ok: true, row }`, or the fence's `{ ok: false, fenced | unreadable }`: a holder that lost its lease writes nothing.
 */
export async function writeResidentStatus(lease, name, fields) {
	const row = residentStatusRow(fields);
	const out = await lease.fenced("return redis.call('SET', KEYS[2], ARGV[2], 'PX', ARGV[3])", [residentStatusKey(name)], [JSON.stringify(row), String(RESIDENT_STATUS_TTL_MS)]);
	return out.ok ? { ok: true, row } : out;
}

// ── the segments list ───────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A segment summary, checked: `{ segment, host, startedAt, stoppedAt, reason, reservedMicros, settledMicros, basis }`,
 * the record's facts a console on another host shows (`reason` one of `RESIDENT_SEGMENT_REASONS`, the money fields null
 * for a segment that held no dollars, `basis` per-call or reservation or null).
 */
export function residentSegmentSummary({ segment, host, startedAt, stoppedAt, reason, reservedMicros = null, settledMicros = null, basis = null }) {
	if (!Number.isSafeInteger(segment) || segment < 1) throw new TypeError("segment must be a whole number from 1");
	if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) throw new TypeError("host must be a worker name");
	for (const [field, value] of [["startedAt", startedAt], ["stoppedAt", stoppedAt]]) if (typeof value !== "string" || !ISO.test(value)) throw new TypeError(`${field} must be an ISO UTC time`);
	if (!RESIDENT_SEGMENT_REASONS.includes(reason)) throw new TypeError("reason must be one of RESIDENT_SEGMENT_REASONS");
	if (!nullableCount(reservedMicros) || !nullableCount(settledMicros)) throw new TypeError("the money fields are micro-dollars or null");
	if (basis !== null && !RESIDENT_HOLD_BASES.includes(basis)) throw new TypeError("basis must be per-call, reservation or null");
	return { segment, host, startedAt, stoppedAt, reason, reservedMicros, settledMicros, basis };
}

/**
 * Push one summary behind `lease`'s fence: `LPUSH`, `LTRIM` to the newest 20, `PEXPIRE` 35 days, one script. Called when
 * a segment closes, and by the next holder for a crashed one. `{ ok: true }` or the fence's refusal.
 */
export async function pushResidentSegment(lease, name, fields) {
	const summary = residentSegmentSummary(fields);
	const body = "redis.call('LPUSH', KEYS[2], ARGV[2])\nredis.call('LTRIM', KEYS[2], 0, tonumber(ARGV[3]) - 1)\nreturn redis.call('PEXPIRE', KEYS[2], ARGV[4])";
	const out = await lease.fenced(body, [residentSegmentsKey(name)], [JSON.stringify(summary), String(RESIDENT_SEGMENTS_MAX), String(RESIDENT_STATE_TTL_MS)]);
	return out.ok ? { ok: true } : out;
}

/** The summaries, newest first, each checked (a malformed one left out), or `{ unreadable }`. */
export async function readResidentSegments(redis, name, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	try {
		const raw = (await bounded(redis.lrange(residentSegmentsKey(name), 0, RESIDENT_SEGMENTS_MAX - 1), boundMs)) ?? [];
		const segments = [];
		for (const text of raw) {
			try {
				segments.push(residentSegmentSummary(JSON.parse(text)));
			} catch {
				// a summary that is not one is left out
			}
		}
		return { segments, unreadable: null };
	} catch (error) {
		return { segments: null, unreadable: codeOf(error) };
	}
}

// ── the budget days ─────────────────────────────────────────────────────────────────────────────────────────────────

/** `day` as `YYYY-MM-DD` of a real calendar date, or a TypeError. */
function dayChecked(day) {
	if (typeof day !== "string" || !DAY.test(day) || new Date(`${day}T00:00:00.000Z`).toISOString().slice(0, 10) !== day) throw new TypeError("a budget day is a UTC date, YYYY-MM-DD");
	return day;
}

/** Add a UTC day whose ledger hash holds a `held` hold, and keep the set 35 days. Throws for Valkey: a reserve that cannot record its day must not start. */
export async function addResidentBudgetDay(redis, name, day, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	const key = residentBudgetDaysKey(name);
	await bounded(redis.eval("redis.call('SADD', KEYS[1], ARGV[1])\nreturn redis.call('PEXPIRE', KEYS[1], ARGV[2])", 1, key, dayChecked(day), String(RESIDENT_STATE_TTL_MS)), boundMs);
}

/** Remove a day once its hash holds no `held` hold. Throws for Valkey; a day left in the set is walked again, which costs a read. */
export async function removeResidentBudgetDay(redis, name, day, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	await bounded(redis.srem(residentBudgetDaysKey(name), dayChecked(day)), boundMs);
}

/** The listed days, oldest first, each a real date (anything else left out). Throws for Valkey: the boot settlement retries. */
export async function listResidentBudgetDays(redis, name, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	const days = (await bounded(redis.smembers(residentBudgetDaysKey(name)), boundMs)) ?? [];
	return days.filter((day) => {
		try {
			dayChecked(day);
			return true;
		} catch {
			return false;
		}
	}).sort();
}

// ── one read for the CLI and the console ────────────────────────────────────────────────────────────────────────────

/**
 * What the CLI and the console show of `names`: `{ residents: [{ name, paused, status, lease, segments, spend? }],
 * unreadable }`. `paused` is the stored pause row or null, `status` the last status row or null (none in a day, or none
 * yet), `lease` the holder (`{ generation, host }`) or null, `segments` the newest summaries. `unreadable` names the
 * first read Valkey did not answer (the rows it could read are still given, the rest null), or is null. Never throws for
 * Valkey.
 *
 * Issue #1136, spend: each name in `spendFor` (the model-side residents: only they hold a day ledger) also gets `spend`,
 * its UTC day of `now` read from the ledger itself (`readResidentDaySpend`): `{ day, settledMicros, heldMicros }`,
 * `{ day, unknown: true }` or `{ day, unreadable }`. The ledger, not the status row, so a resident whose worker has not
 * reported in a while still shows what its day holds. Loaded on first use: resident-segments.mjs reads this module's keys.
 */
export async function readResidents(redis, names, { boundMs = RESIDENT_STATE_BOUND_MS, spendFor = [], now = Date.now() } = {}) {
	const valid = [...new Set(names)].filter((name) => residentNameProblem(name) === null);
	let unreadable = null;
	const note = (code) => {
		if (unreadable === null && code) unreadable = code;
	};
	const pauses = await readResidentPauses(redis, { boundMs });
	note(pauses.unreadable);
	const residents = [];
	for (const name of valid) {
		let status = null;
		try {
			status = parseResidentStatus(await bounded(redis.get(residentStatusKey(name)), boundMs));
		} catch (error) {
			note(codeOf(error));
		}
		const holder = await readResidentLease(redis, name, { boundMs });
		if (holder?.unreadable) note(holder.unreadable);
		const segments = await readResidentSegments(redis, name, { boundMs });
		note(segments.unreadable);
		const paused = pauses.pauses?.[name] ?? null;
		const row = { name, paused: paused === null ? null : { by: paused.by, at: paused.at, kind: paused.kind }, status, lease: holder === null || holder.unreadable ? null : { generation: holder.generation, host: holder.host }, segments: segments.segments ?? [] };
		if (spendFor.includes(name)) {
			const { readResidentDaySpend } = await import("./resident-segments.mjs");
			row.spend = await readResidentDaySpend(redis, name, { now, boundMs });
			note(row.spend.unreadable);
		}
		residents.push(row);
	}
	return { residents, unreadable };
}
