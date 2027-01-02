/**
 * A resident's Valkey state beside its lease (issue #1136, `INT-RESIDENT-RUNTIME-CONTRACT`, "Keys"; the lease and the
 * generation are `resident-lease.mjs`'s):
 *
 *   `resident:paused`               a hash, name -> `{"by","at","kind"}`, `kind` `person`, `exit-2` or `crash-loop`; no
 *                                   expiry; BACKED UP, since losing it restarts a resident a person paused. A person's
 *                                   pause (the CLI, the console) is set-if-absent and its resume a compare-and-clear,
 *                                   both unfenced; the supervisor's `exit-2` and `crash-loop` go through its lease
 *                                   (`setResidentPaused` with a `lease`). The fleet
 *                                   kill switch is never stored here: it is read from the queues.
 *   `resident:status:<name>`        JSON, the supervisor's every tick, fenced, 1 day; derived, so not backed up. Its
 *                                   `egress` fact (issue #1152) says a running resident's grant has not held since a
 *                                   check found it so, until a later check writes it again; its `egressUnread` fact
 *                                   (issue #1158) that no check could read the proxy since a first one, until one does.
 *   `resident:segments:<name>`      a list of the newest 20 segment summaries, fenced `LPUSH` and `LTRIM`, 35 days;
 *                                   derived (the records on the resident's host hold the same facts), not backed up.
 *   `resident:budget-days:<name>`   a set of UTC days whose ledger hash still holds a `held` hold, 35 days; ordered by the
 *                                   lease and the ledger's own compare-and-set, so not fenced; BACKED UP, the boot
 *                                   settlement walks it.
 *   `resident:budget:<name>:<day>`  the run budget ledger's hash under a key prefix (`RESIDENT_BUDGET_PREFIX`), written by
 *                                   the spend build through `makeRunBudgetLedger`; BACKED UP, as `run:budget:*` is.
 *   `resident:page:<name>`          a hash, the resident's living page (issue #1164): `page` (its JSON, judged and cleaned,
 *                                   resident-page.mjs), `head` (tone, summary, its time and counts, what a live state
 *                                   reads), `readAt` (when the worker first read this page), `sha` (its digest) and, after a
 *                                   refusal, `refusal` (`{ reason, at }`) beside the last good page; fenced, 35 days on
 *                                   each write, deleted behind the fence when the entry or its `pages` goes; derived (the
 *                                   resident writes it again into `/pages`), not backed up.
 *   `resident:elsewhere:<name>`     JSON, the duplicate-name note (issue #1153): written by a supervisor that finds the
 *                                   lease held under its own worker name with another token, every tick while it does,
 *                                   with how long it has seen that token (its monotonic clock), outside the fence (it
 *                                   holds no lease) and set-only, 60 s; ephemeral, not backed up.
 *   `resident:restart:<name>`       JSON `{"by","at"}`, a person's restart (issue #1191): the CLI and the console set it
 *                                   only if absent, for 2 minutes (`RESIDENT_RESTART_TTL_MS`); the supervisor that holds
 *                                   the lease takes it behind its fence on its next tick and stops and starts the resident
 *                                   at once (segment reason `restart-asked`, no restart counted, no backoff). Ephemeral,
 *                                   not backed up: a lapsed ask restarts nothing.
 *
 * WHERE A RESIDENT RUNS ELSEWHERE is said from the lease, never from a status row (issue #1153): a worker without the
 * lease writes no status, so `elsewhere` is the supervisor's own word for its slot, and no row carries it. One rule,
 * `residentElsewhereOf`, for doctor, `pi-dispatch resident list` and the console: a lease another worker name holds, or
 * a lease whose host name two live workers carry, which only the note can show (`residentTwinOf`).
 *
 * Every read is bounded and answers what it could not read rather than throwing, for the CLI and the console. Every write
 * takes its clock from the caller.
 */

import { residentNameProblem } from "./container-names.mjs";
import { DETACH_STAYED_STATES, REATTACH_LOST_REASONS } from "./endpoint-grants.mjs";
import { RESIDENT_LEASE_RENEW_MS, RESIDENT_LEASE_TTL_MS, readResidentLease } from "./resident-lease.mjs";
import { judgeResidentPage, RESIDENT_PAGE_REFUSALS, RESIDENT_PAGE_TONES } from "./resident-page.mjs";
import { RESIDENT_HOLD_BASES, RESIDENT_SEGMENT_REASONS } from "./resident-records.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const RESIDENT_PAUSED_KEY = "resident:paused";
export const RESIDENT_STATUS_PREFIX = "resident:status:";
export const RESIDENT_SEGMENTS_PREFIX = "resident:segments:";
export const RESIDENT_BUDGET_DAYS_PREFIX = "resident:budget-days:";
export const RESIDENT_BUDGET_PREFIX = "resident:budget:";
export const RESIDENT_ELSEWHERE_PREFIX = "resident:elsewhere:";
export const RESIDENT_PAGE_PREFIX = "resident:page:";
export const RESIDENT_RESTART_PREFIX = "resident:restart:";
/** Issue #1906: a person's ask for a new limit for today, `{ by, at, day, micros }`, beside the restart and with its life. */
export const RESIDENT_NEW_LIMIT_PREFIX = "resident:new-limit:";
/**
 * A restart request's life (issue #1191): its worker takes it on its next tick (5 s), or on the tick after a step that
 * waited its longest (a stop's 30 s grace); two minutes covers both several times over. Past that the worker that should
 * have taken it is not running it, and a restart that waited for its return would restart a resident hours later for a
 * request nobody remembers.
 */
export const RESIDENT_RESTART_TTL_MS = 120_000;
/**
 * The duplicate-name note's life: a supervisor that keeps finding its own worker name on another token's lease writes it
 * again every tick (5 s), so a note outlives its last write by a minute and then goes, whoever wrote it.
 */
export const RESIDENT_ELSEWHERE_TTL_MS = 60_000;
/**
 * How long the note must have seen one holder token before two workers are said to carry its name (issue #1153). A
 * worker's own restart finds its old lease under its own name too, but that lease is renewed by nobody and lapses at
 * most the lease's TTL after its last renew; only a live process renewing it keeps the same token past the TTL. One
 * renew interval more covers a note written a tick late. Timed on the noting worker's monotonic clock, so a step of its
 * wall clock can neither make a restart read as two workers nor stop the note.
 */
export const RESIDENT_TWIN_AFTER_MS = RESIDENT_LEASE_TTL_MS + RESIDENT_LEASE_RENEW_MS;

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
export const residentElsewhereKey = (name) => keyFor(RESIDENT_ELSEWHERE_PREFIX, name);
export const residentPageKey = (name) => keyFor(RESIDENT_PAGE_PREFIX, name);
export const residentRestartKey = (name) => keyFor(RESIDENT_RESTART_PREFIX, name);
export const residentNewLimitKey = (name) => keyFor(RESIDENT_NEW_LIMIT_PREFIX, name);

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

/** A name a pause row holds, `by`'s and `for`'s: one line of at most 128 characters, no control character. */
const pauseName = (value) => typeof value === "string" && value !== "" && value.length <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);

/**
 * Issue #1234: the `by` of a pause the fleet chat made on its own (the console's actor name for it). Its kind stays
 * `person`: an older worker reads a kind it does not know as no pause at all, and would start the resident.
 */
export const FLEET_CHAT_PAUSE_BY = "fleet-chat";

/**
 * A pause row, checked: `{ by, at, kind }`, with `for` (issue #1234) when the fleet chat paused for a person: whom, as its
 * audit row's `for` names them. Null for anything that is not a pause; a `for` that is not a name is left out, never the
 * pause. An older reader rebuilds `{ by, at, kind }` and ignores `for`.
 */
export function parsePausedRow(value) {
	let raw = value;
	try {
		if (typeof value === "string") raw = JSON.parse(value);
	} catch {
		return null;
	}
	if (!isPlainObject(raw) || !RESIDENT_PAUSE_KINDS.includes(raw.kind) || typeof raw.at !== "string" || !ISO.test(raw.at) || !pauseName(raw.by)) return null;
	return { by: raw.by, at: raw.at, kind: raw.kind, ...(pauseName(raw.for) ? { for: raw.for } : {}) };
}

/** The words for a stored pause's kind (the console's and the CLI's). */
export function residentPauseKindWords(kind) {
	if (kind === "person") return "a person's pause";
	if (kind === "exit-2") return "it exited 2, a refusal a restart would not change";
	if (kind === "crash-loop") return "a crash loop: it failed more often than its restart window allows";
	return "a pause of a kind this console does not know";
}

/**
 * Issue #1234: who stopped a resident with a stored pause, in words that fit: the fleet chat, for whom it acted; a person,
 * by name; or its worker after an exit 2 or a crash loop, by the name the row holds. `names: false` leaves every name
 * out (a viewer's page): the fleet chat is then still named, a person is not. `forName: false` leaves out only whom the
 * fleet chat acted for, a person's name a sentence on the tool path would hand a model where it never named one before.
 */
export function residentPauseWords(row, { names = true, forName = names } = {}) {
	if (row?.kind === "person" && row.by === FLEET_CHAT_PAUSE_BY) return `the Assistant's pause${forName && pauseName(row.for) ? `, for ${row.for}` : ""}`;
	return `${residentPauseKindWords(row?.kind)}${names && pauseName(row?.by) ? `, by ${row.by}` : ""}`;
}

/**
 * Stop `name` with a stored pause: `{ by, kind }` at `now()`, with `for` when the fleet chat paused for a person. With `lease` (the supervisor's `exit-2` and `crash-loop`),
 * the write runs behind its fence and a holder that lost its lease writes nothing (`{ ok: false, fenced: true }`).
 * Without one (a person's pause, the CLI's and the console's), a plain `HSET`, or with `ifAbsent` an `HSETNX` (the
 * console's): a pause already stored, a crash loop's written since the caller read the hash among them, is never written
 * over, and the answer says so (`{ ok: false, exists: true }`). Returns `{ ok: true, row }`, or `{ ok: false, ... }`
 * saying why; never throws for Valkey.
 */
export async function setResidentPaused(redis, name, { by, kind, for: forWhom = null, lease = null, ifAbsent = false, now = () => Date.now(), boundMs = RESIDENT_STATE_BOUND_MS }) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	if (forWhom !== null && !pauseName(forWhom)) throw new TypeError("a pause's for is a name");
	const row = parsePausedRow({ by, kind, at: new Date(now()).toISOString(), ...(forWhom !== null ? { for: forWhom } : {}) });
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

/**
 * One resident's stored pause, read alone (issue #1153, the CLI's pause that lost its set-if-absent): `{ row, raw }`,
 * `raw` the stored text or null for none and `row` its pause, or null for none or for a row this release cannot read; or
 * `{ unreadable: code }` when Valkey did not answer.
 */
export async function readResidentPause(redis, name, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	if (residentNameProblem(name) !== null) throw new TypeError("not a resident name");
	try {
		const raw = (await bounded(redis.hget(RESIDENT_PAUSED_KEY, name), boundMs)) ?? null;
		return { row: raw === null ? null : parsePausedRow(raw), raw };
	} catch (error) {
		return { unreadable: codeOf(error) };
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

// ── a person's restart ──────────────────────────────────────────────────────────────────────────────────────────────

/** A restart request, checked: `{ by, at }`, or null for anything that is not one. */
export function parseRestartRow(value) {
	let raw = value;
	try {
		if (typeof value === "string") raw = JSON.parse(value);
	} catch {
		return null;
	}
	if (!isPlainObject(raw) || typeof raw.at !== "string" || !ISO.test(raw.at) || typeof raw.by !== "string" || raw.by === "" || raw.by.length > 128 || /[\u0000-\u001f\u007f-\u009f]/.test(raw.by)) return null;
	return { by: raw.by, at: raw.at };
}

/**
 * Ask `name`'s worker to restart it (issue #1191): `resident:restart:<name>`, `{ by, at }`, set only if absent and for
 * `RESIDENT_RESTART_TTL_MS`. The supervisor that holds the lease takes it on its next tick (`takeResidentRestart`) and
 * stops and starts the resident at once. Set-if-absent, so a second ask while one waits says so rather than asking twice;
 * a life of its own, so an ask its worker never took (the worker down, the resident moved) lapses instead of restarting
 * the resident whenever that worker comes back. Returns `{ ok: true, row }`, `{ ok: false, exists: true }`, or
 * `{ ok: false, unreadable }`; never throws for Valkey.
 */
export async function askResidentRestart(redis, name, { by, now = () => Date.now(), boundMs = RESIDENT_STATE_BOUND_MS }) {
	const key = residentRestartKey(name);
	const row = parseRestartRow({ by, at: new Date(now()).toISOString() });
	if (row === null) throw new TypeError("a restart is { by } with a short name");
	try {
		const reply = await bounded(redis.set(key, JSON.stringify(row), "PX", RESIDENT_RESTART_TTL_MS, "NX"), boundMs);
		return reply === "OK" ? { ok: true, row } : { ok: false, exists: true };
	} catch (error) {
		return { ok: false, unreadable: codeOf(error) };
	}
}

/**
 * One resident's waiting restart: `{ row, raw }` (`row` null for none, or for a value this release cannot read), or
 * `{ unreadable: code }`.
 */
export async function readResidentRestart(redis, name, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	const key = residentRestartKey(name);
	try {
		const raw = (await bounded(redis.get(key), boundMs)) ?? null;
		return { row: raw === null ? null : parseRestartRow(raw), raw };
	} catch (error) {
		return { unreadable: codeOf(error) };
	}
}

/**
 * The waiting restarts of `names`, in one read (the supervisor's tick): `{ restarts: { name: { by, at, raw } } }`, a
 * name without one (or with a value this release cannot read) left out; `{ restarts: null, unreadable }` when Valkey did
 * not answer, which the supervisor takes as no restart this tick, never as a reason to stop anything.
 */
export async function readResidentRestarts(redis, names, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	const valid = names.filter((name) => residentNameProblem(name) === null);
	if (valid.length === 0) return { restarts: {}, unreadable: null };
	let values;
	try {
		values = await bounded(redis.mget(...valid.map(residentRestartKey)), boundMs);
	} catch (error) {
		return { restarts: null, unreadable: codeOf(error) };
	}
	const restarts = {};
	valid.forEach((name, i) => {
		const raw = values?.[i] ?? null;
		const row = raw === null ? null : parseRestartRow(raw);
		if (row !== null) Object.defineProperty(restarts, name, { value: { ...row, raw }, enumerable: true });
	});
	return { restarts, unreadable: null };
}

// Deletes the request only while it is still the one the tick read: a newer ask written since is left for the next tick.
const TAKE_RESTART = "if redis.call('GET', KEYS[2]) == ARGV[2] then return redis.call('DEL', KEYS[2]) else return 0 end";

/**
 * Take `name`'s waiting restart behind the lease's fence: `{ ok: true, taken: true }` when this holder deleted the very
 * request `raw` it read, `{ ok: true, taken: false }` when the key holds something else now (none, or a newer ask), and
 * the fence's own answer (`{ ok: false, fenced: true }`, `{ ok: false, unreadable }`) otherwise. Only a holder acts on a
 * restart, so only a holder takes one: a worker that lost its lease leaves the request for the one that holds it.
 */
export async function takeResidentRestart(lease, name, raw) {
	const out = await lease.fenced(TAKE_RESTART, [residentRestartKey(name)], [raw]);
	return out.ok ? { ok: true, taken: Number(out.result) === 1 } : out;
}

// ── a new limit for today (issue #1906) ───────────────────────────────────────────────────────────────────────────────

/** An ask for a new limit, checked: `{ by, at, day, micros }`, or null for anything that is not one. */
export function parseNewLimitRow(value) {
	const row = parseRestartRow(value);
	if (row === null) return null;
	const raw = typeof value === "string" ? JSON.parse(value) : value;
	return typeof raw.day === "string" && DAY.test(raw.day) && [raw.micros, raw.settled].every((n) => Number.isSafeInteger(n) && n > 0) ? { ...row, day: raw.day, micros: raw.micros, settled: raw.settled } : null;
}

/**
 * Ask `name`'s worker for a new limit for `day` after a crash took it, of `micros`, the day hold the person was shown, where
 * `settled` is what that day had counted as they read it (so an ask left over never pays for a later crash):
 * set only if absent and for `RESIDENT_RESTART_TTL_MS`, as a restart is asked. The answers are `askResidentRestart`'s.
 */
export async function askResidentNewLimit(redis, name, { by, day, micros, settled, now = () => Date.now(), boundMs = RESIDENT_STATE_BOUND_MS }) {
	const key = residentNewLimitKey(name);
	const row = parseNewLimitRow({ by, at: new Date(now()).toISOString(), day, micros, settled });
	if (row === null) throw new TypeError("a new limit is { by, day, micros, settled }");
	try {
		const reply = await bounded(redis.set(key, JSON.stringify(row), "PX", RESIDENT_RESTART_TTL_MS, "NX"), boundMs);
		return reply === "OK" ? { ok: true, row } : { ok: false, exists: true };
	} catch (error) {
		return { ok: false, unreadable: codeOf(error) };
	}
}

/** One resident's waiting ask: `{ row, raw }` (`row` null for none or one this release cannot read), or `{ unreadable }`. */
export async function readResidentNewLimit(redis, name, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	const key = residentNewLimitKey(name);
	try {
		const raw = (await bounded(redis.get(key), boundMs)) ?? null;
		return { row: raw === null ? null : parseNewLimitRow(raw), raw };
	} catch (error) {
		return { unreadable: codeOf(error) };
	}
}

/** Take `name`'s waiting ask behind the lease's fence; the answers are `takeResidentRestart`'s. */
export async function takeResidentNewLimit(lease, name, raw) {
	const out = await lease.fenced(TAKE_RESTART, [residentNewLimitKey(name)], [raw]);
	return out.ok ? { ok: true, taken: Number(out.result) === 1 } : out;
}

// ── the status key ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A status row from its fields, checked (a TypeError names what is wrong: a caller passing one is a defect):
 *
 *   state           one of `RESIDENT_STATES` but `elsewhere`, which only the supervisor's slot says (issue #1153)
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
 *   newLimit        left out, or `{ at, refused }` (issue #1906): a new limit a person asked for today that its worker did not
 *                   give, and the closed word why; gone once one is given or the day ends
 *   egressUnread    null, or `{ since }` (issue #1158, the job record's `egressProxy.unread` rule): from `since`, the
 *                   first check that could not read the proxy at all (`proxy-unread`: removed, or not answering), no
 *                   check has read it, so none could confirm or restore the running segment's grant; `egress.lost`
 *                   stays as it was meanwhile. Top-level, not inside `egress`, which a 5.5.0 reader refuses with any
 *                   key but `lost`: a reader of 5.5.0 builds the row from the fields it knows and drops this one, so
 *                   `v` stays 1. A row an older worker wrote has none. `since` is checked; any other key inside it is
 *                   dropped, never refused, so a later release that adds one leaves this reader the time and the rest
 *                   of the row, not a row it reads as no status.
 *   messages        absent, or `{ people }` (issue #1266): the entry declares `messages` and this worker delivers them,
 *                   `people` whether a person may send it one. Top-level and only where declared, so a row of a worker
 *                   that delivers none says nothing and a reader takes its absence as no delivery; an older reader
 *                   builds the row from the fields it knows and drops it, so `v` stays 1. `people` is checked; any other
 *                   key inside it is dropped, never refused.
 */
export function residentStatusRow({ state, reason = null, host, at, segment = null, heartbeatAgeMs = null, restarts = 0, spend = null, credentials = [], exchange = null, egress = null, egressUnread = null, newLimit = null, login = null, messages = undefined }) {
	if (!RESIDENT_STATES.includes(state)) throw new TypeError("state must be one of RESIDENT_STATES");
	// Issue #1153: the supervisor's own word for a slot whose lease another holds, which writes no status.
	if (state === "elsewhere") throw new TypeError("a status row never says elsewhere: a worker without the lease writes none");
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
	if (newLimit !== null && (!isPlainObject(newLimit) || typeof newLimit.at !== "string" || !ISO.test(newLimit.at) || typeof newLimit.refused !== "string" || !WORD.test(newLimit.refused))) throw new TypeError("newLimit must be { at, refused } or null");
	if (egressUnread !== null && (!isPlainObject(egressUnread) || typeof egressUnread.since !== "string" || !ISO.test(egressUnread.since))) throw new TypeError("egressUnread must be { since } or null");
	// Issue #1218: the running segment's model login, where it runs on a subscription: its providers and whether every
	// call is notional (no paid extra usage). Null for a key, a local model, or no segment. An older reader drops it.
	if (login !== null && (!isPlainObject(login) || Object.keys(login).some((k) => k !== "providers" && k !== "notional") || !Array.isArray(login.providers) || login.providers.length < 1 || login.providers.length > 4 || login.providers.some((p) => typeof p !== "string" || !WORD.test(p)) || typeof login.notional !== "boolean")) {
		throw new TypeError("login must be { providers, notional } or null");
	}
	if (messages !== undefined && messages !== null && (!isPlainObject(messages) || typeof messages.people !== "boolean")) throw new TypeError("messages must be { people } or absent");
	return { v: 1, state, reason, host, at, segment: segment === null ? null : { number: segment.number, startedAt: segment.startedAt }, heartbeatAgeMs, restarts, spend: spend === null ? null : { todayMicros: spend.todayMicros, holdMicros: spend.holdMicros }, credentials: [...credentials], exchange, egress: egress === null ? null : { lost: { at: lost.at, why: lost.why, ...(lost.detach !== undefined ? { detach: lost.detach } : {}) } }, egressUnread: egressUnread === null ? null : { since: egressUnread.since }, ...(newLimit !== null ? { newLimit: { at: newLimit.at, refused: newLimit.refused } } : {}), ...(login !== null ? { login: { providers: [...login.providers], notional: login.notional } } : {}), ...(isPlainObject(messages) ? { messages: { people: messages.people } } : {}) };
}

/**
 * A status row's `egressUnread` in words (issue #1158), the one sentence doctor, `pi-dispatch resident list` and a
 * resident's card and page in the console each put after their own "since <since>": what the check could not do, what
 * that leaves unknown, and that its container keeps running. The proxy may be gone (the resident then reaches no host)
 * or only not answering (its grant may still hold), and no check can say which until one inspects it. Not "could not be
 * read": the console keeps those words for its own reads, which its live pill answers for, and this is the worker's
 * check, not a read of the console's.
 */
export const RESIDENT_EGRESS_UNREAD_TEXT = "its egress check could not inspect the proxy (removed, or its runtime not answering), so no check can confirm or restore its grant until one inspects the proxy again; its container keeps running";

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

// ── the living page (issue #1164) ──────────────────────────────────────────────────────────────────────────────────

// Write a judged page behind the fence: the same digest as stored keeps the page and its `readAt` (a worker that starts
// again reads the same page as new to it, and must not make it look fresh) and only clears a refusal; another writes the
// page, its head, its time and its digest. The TTL is set again either way.
const PAGE_WRITE = `if redis.call('HGET', KEYS[2], 'sha') == ARGV[2] then
	redis.call('HDEL', KEYS[2], 'refusal')
	redis.call('PEXPIRE', KEYS[2], ARGV[6])
	return 0
end
redis.call('HSET', KEYS[2], 'page', ARGV[3], 'head', ARGV[4], 'readAt', ARGV[5], 'sha', ARGV[2])
redis.call('HDEL', KEYS[2], 'refusal')
redis.call('PEXPIRE', KEYS[2], ARGV[6])
return 1`;

/**
 * Publish `name`'s page behind `lease`'s fence: `{ page, head }` as `judgeResidentPage` answered, `sha` its digest, `at`
 * the worker's time of this read. `{ ok: true, written }` (`written` false where the stored page was this one, whose time
 * is kept), or the fence's refusal. 35 days on each write (`RESIDENT_STATE_TTL_MS`).
 */
export async function writeResidentPage(lease, name, { page, head, sha, at }) {
	if (typeof sha !== "string" || !/^[a-f0-9]{64}$/.test(sha) || typeof at !== "string" || !ISO.test(at)) throw new TypeError("a page is written with its digest and an ISO UTC time");
	const out = await lease.fenced(PAGE_WRITE, [residentPageKey(name)], [sha, JSON.stringify(page), JSON.stringify(head), at, String(RESIDENT_STATE_TTL_MS)]);
	return out.ok ? { ok: true, written: Number(out.result) === 1 } : out;
}

/** Say behind the fence that `name`'s page was refused, `{ reason, at }`, keeping the last good page: `{ ok: true }` or the fence's refusal. */
export async function refuseResidentPage(lease, name, { reason, at }) {
	if (!RESIDENT_PAGE_REFUSALS.includes(reason) || typeof at !== "string" || !ISO.test(at)) throw new TypeError("a refusal is a closed reason and an ISO UTC time");
	const body = "redis.call('HSET', KEYS[2], 'refusal', ARGV[2])\nreturn redis.call('PEXPIRE', KEYS[2], ARGV[3])";
	const out = await lease.fenced(body, [residentPageKey(name)], [JSON.stringify({ reason, at }), String(RESIDENT_STATE_TTL_MS)]);
	return out.ok ? { ok: true } : out;
}

/** Delete `name`'s page behind the fence, when its entry or its `pages` goes: `{ ok: true }` or the fence's refusal. */
export async function clearResidentPage(lease, name) {
	const out = await lease.fenced("return redis.call('DEL', KEYS[2])", [residentPageKey(name)], []);
	return out.ok ? { ok: true } : out;
}

/** A stored head, checked: `{ tone, summary, updatedAt, counts }`, or null. */
function pageHeadOf(text) {
	let raw;
	try { raw = JSON.parse(text); } catch { return null; }
	if (!isPlainObject(raw) || !RESIDENT_PAGE_TONES.includes(raw.tone) || typeof raw.summary !== "string" || typeof raw.updatedAt !== "string" || !isPlainObject(raw.counts)) return null;
	const counts = {};
	for (const key of ["blocks", "numbers", "tables", "rows", "lists", "texts"]) {
		if (!counted(raw.counts[key])) return null;
		counts[key] = raw.counts[key];
	}
	// Issue #1166: the page's questions, a count a head written before questions does not hold (none, then).
	counts.questions = counted(raw.counts.questions) ? raw.counts.questions : 0;
	return { tone: raw.tone, summary: raw.summary, updatedAt: raw.updatedAt, counts };
}

/** A stored refusal, checked: `{ reason, at }`, or null. A reason this release does not know is kept as a word. */
function pageRefusalOf(text) {
	let raw;
	try { raw = JSON.parse(text); } catch { return null; }
	return isPlainObject(raw) && typeof raw.reason === "string" && WORD.test(raw.reason) && typeof raw.at === "string" && ISO.test(raw.at) ? { reason: raw.reason, at: raw.at } : null;
}

/**
 * `name`'s page from Valkey: `{ head, readAt, refusal, page?, sha? }` (`page` and `sha` only with `full`, the resident
 * page's own read, judged again by this release's rules, so a page a newer release wrote in a shape this one cannot take
 * is `page: null` with `unknown: true`), `{ absent: true }` when there is none, or `{ unreadable: code }`. `known` (issue
 * #1166), a full read's `{ sha, page, unknown }` the caller kept: where the stored digest is still its `sha`, its page is
 * handed back and the page itself (up to 464 KiB, which a resident page's live view asks for every two seconds) is
 * neither read nor judged again. Bounded; never throws.
 */
export async function readResidentPage(redis, name, { full = false, boundMs = RESIDENT_STATE_BOUND_MS, known = null } = {}) {
	try {
		const fields = full ? ["head", "readAt", "refusal", "sha"] : ["head", "readAt", "refusal"];
		const got = await bounded(redis.hmget(residentPageKey(name), ...fields), boundMs);
		if (!Array.isArray(got) || got.every((v) => v === null)) return { absent: true };
		const [headText, readAt, refusalText, shaText] = got;
		const head = headText === null ? null : pageHeadOf(headText);
		const refusal = refusalText === null ? null : pageRefusalOf(refusalText);
		const out = { head, readAt: typeof readAt === "string" && ISO.test(readAt) ? readAt : null, refusal };
		if (full) {
			if (typeof shaText === "string" && known !== null && known.sha === shaText) return { ...out, sha: shaText, page: known.page ?? null, ...(known.unknown === true ? { unknown: true } : {}) };
			// The page and its digest in one read, so the digest kept is the page's own.
			const [pageText, sha] = await bounded(redis.hmget(residentPageKey(name), "page", "sha"), boundMs);
			// The writer judged it by its entry's `questions` already (issue #1166), so a stored question block is read as one.
			// Issue #1495: and its question blocks' requests against their items' forges, which this reader need not know (`stored`).
			const judged = typeof pageText === "string" ? judgeResidentPage(Buffer.from(pageText, "utf8"), { questions: true, stored: true }) : null;
			out.page = judged?.page ?? null;
			if (typeof sha === "string") out.sha = sha;
			if (typeof pageText === "string" && !judged?.page) out.unknown = true;
		}
		return out;
	} catch (error) {
		return { unreadable: codeOf(error) };
	}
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

// ── where a resident runs elsewhere ─────────────────────────────────────────────────────────────────────────────────

const TOKEN = /^[A-Za-z0-9-]{1,64}$/;

/**
 * A duplicate-name note, checked: `{ host, holder, seenMs, at, writer }`, or null. `host` is the noting worker's name,
 * which is the lease's (it notes only a lease held under its own name), `holder` the token of the lease it found,
 * `seenMs` how long it has found that token, by its monotonic clock, `at` when it wrote the note (its wall clock, for a
 * person reading the key; nothing is judged by it), `writer` the noting process's own id.
 */
export function parseResidentElsewhereNote(value) {
	let raw = value;
	try {
		if (typeof value === "string") raw = JSON.parse(value);
	} catch {
		return null;
	}
	if (!isPlainObject(raw) || raw.v !== 1) return null;
	const { host, holder, seenMs, at, writer } = raw;
	if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || typeof holder !== "string" || !TOKEN.test(holder) || typeof writer !== "string" || !TOKEN.test(writer)) return null;
	if (!counted(seenMs) || typeof at !== "string" || !ISO.test(at)) return null;
	return { host, holder, seenMs, at, writer };
}

// Set-only: the note is written when there is none, or over this writer's own (its refresh); another writer's stands
// until its key ends. Never deleted.
const NOTE_SCRIPT = `local cur = redis.call('GET', KEYS[1])
if cur then
  local ok, n = pcall(cjson.decode, cur)
  if ok and type(n) == 'table' and n.writer ~= nil and n.writer ~= ARGV[2] then return 0 end
end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[3])
return 1`;

/**
 * The duplicate-name note (issue #1153), written by a supervisor whose acquire found the lease held under its own worker
 * name with another token: `SET resident:elsewhere:<name>`, PX 60 s, outside the fence (it holds no lease), and only
 * where no other writer's note stands. `{ ok: true, written }`, or `{ ok: false, unreadable: code }`; throws only for
 * fields that are not a note.
 */
export async function writeResidentElsewhereNote(redis, name, { host, holder, seenMs, at, writer }, { boundMs = RESIDENT_STATE_BOUND_MS } = {}) {
	const note = parseResidentElsewhereNote({ v: 1, host, holder, seenMs, at, writer });
	if (note === null) throw new TypeError("a duplicate-name note is { host, holder, seenMs, at, writer }");
	try {
		const reply = await bounded(redis.eval(NOTE_SCRIPT, 1, residentElsewhereKey(name), JSON.stringify({ v: 1, ...note }), note.writer, String(RESIDENT_ELSEWHERE_TTL_MS)), boundMs);
		return { ok: true, written: Number(reply) === 1 };
	} catch (error) {
		return { ok: false, unreadable: codeOf(error) };
	}
}

/**
 * Whether two live workers carry the lease holder's name (issue #1153): the note names that host and the very token
 * holding the lease now, and its writer has seen that token hold for `RESIDENT_TWIN_AFTER_MS` or more by its monotonic
 * clock (`seenMs`), which a restart's old lease, renewed by nobody, never does. No clock of the reader's is read. `lease`
 * is `readResidentLease`'s holder (with its token), `note` `parseResidentElsewhereNote`'s.
 */
export function residentTwinOf({ lease, note }) {
	if (!lease || typeof lease.token !== "string" || !note) return false;
	return note.host === lease.host && note.holder === lease.token && note.seenMs >= RESIDENT_TWIN_AFTER_MS;
}

/**
 * Where a resident runs elsewhere (issue #1153), the one rule doctor, `pi-dispatch resident list` and the console judge
 * by, from the entry and its lease as `readResidents` gives it (`{ generation, host, twin? }`): `{ host, why: "lease",
 * said }` when a worker of another name than the entry's `worker` holds it (that worker runs it while its own triggers
 * file names it), `{ host, why: "twin", said }` when its holder's name is one two live workers carry (`residentTwinOf`),
 * else null: no lease (it runs nowhere), its own worker's, or no entry to judge by.
 *
 * `said`: whether `status` is the holder's own, written by the lease's host, and, given `now`, inside
 * `RESIDENT_STATUS_STALE_MS`. The holder holds the lease, so it writes the status, and where it has, that status is the
 * resident's state (a crash loop is still a crash loop), with this fact beside it; only where the holder has said nothing
 * yet is the resident shown as running elsewhere. Without `now` no age is judged (doctor's lines judge none).
 */
export function residentElsewhereOf({ entry, lease, status = null, now = null }) {
	if (!lease || typeof lease.host !== "string" || typeof entry?.worker !== "string") return null;
	const why = lease.host !== entry.worker ? "lease" : lease.twin === true ? "twin" : null;
	if (why === null) return null;
	const at = typeof status?.at === "string" ? Date.parse(status.at) : NaN;
	const said = status?.host === lease.host && (now === null || (Number.isFinite(at) && now - at <= RESIDENT_STATUS_STALE_MS));
	return { host: lease.host, why, said };
}

// ── one read for the CLI and the console ────────────────────────────────────────────────────────────────────────────

/**
 * What the CLI and the console show of `names`: `{ residents: [{ name, paused, status, lease, segments, spend? }],
 * unreadable }`. `paused` is the stored pause row or null, `status` the last status row or null (none in a day, or none
 * yet), `lease` the holder (`{ generation, host }`, with `twin: true` where the duplicate-name note says two live workers
 * carry its name, `residentTwinOf`; never a token) or null, `segments` the newest summaries. `unreadable` names the
 * first read Valkey did not answer (the rows it could read are still given, the rest null), or is null. Never throws for
 * Valkey.
 *
 * Issue #1136, spend: each name in `spendFor` (the model-side residents: only they hold a day ledger) also gets `spend`,
 * its UTC day of `now` read from the ledger itself (`readResidentDaySpend`): `{ day, settledMicros, heldMicros, crashedMicros }`,
 * `{ day, unknown: true }` or `{ day, unreadable }`. The ledger, not the status row, so a resident whose worker has not
 * reported in a while still shows what its day holds. Loaded on first use: resident-segments.mjs reads this module's keys.
 */
export async function readResidents(redis, names, { boundMs = RESIDENT_STATE_BOUND_MS, spendFor = [], pageFor = [], now = Date.now() } = {}) {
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
		// Issue #1153: the duplicate-name note, read only beside a lease it could name.
		let twin = false;
		if (holder !== null && !holder.unreadable) {
			try {
				twin = residentTwinOf({ lease: holder, note: parseResidentElsewhereNote(await bounded(redis.get(residentElsewhereKey(name)), boundMs)) });
			} catch (error) {
				note(codeOf(error));
			}
		}
		const segments = await readResidentSegments(redis, name, { boundMs });
		note(segments.unreadable);
		const paused = pauses.pauses?.[name] ?? null;
		const row = { name, paused: paused === null ? null : { by: paused.by, at: paused.at, kind: paused.kind }, status, lease: holder === null || holder.unreadable ? null : { generation: holder.generation, host: holder.host, ...(twin ? { twin: true } : {}) }, segments: segments.segments ?? [] };
		if (spendFor.includes(name)) {
			const { readResidentDaySpend } = await import("./resident-segments.mjs");
			row.spend = await readResidentDaySpend(redis, name, { now, boundMs });
			note(row.spend.unreadable);
		}
		// Issue #1164: the living page's head, its time and a refusal, for an entry with `pages`; never the page itself.
		if (pageFor.includes(name)) {
			row.page = await readResidentPage(redis, name, { boundMs });
			note(row.page.unreadable);
		}
		residents.push(row);
	}
	return { residents, unreadable };
}
