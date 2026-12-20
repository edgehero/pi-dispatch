/**
 * A dispatcher's durable state in Valkey (issue #1097, INT-DISPATCHER-STATE): its journal of events, its UTC-day counts
 * and holds, and its pause. Every transition is one script, and every one after admission is a compare-and-set on the
 * event's own bytes, so two workers can never both hold, settle or reconcile the same event.
 *
 * Phases of an event: `admitted` (journaled, its reference queued), `dispatching` (its day hold taken, a container may
 * be calling), then one of `answered`, `review-needed` and `uncertain` (a decision that ran, its hold settled), or
 * `capped`, `paused`, `refused`, `lost` (no paid call, nothing held). An `uncertain` event keeps its whole hold: there
 * is no proof the paid call was not made. Nothing here calls a model, a forge or a clock but the injected `now`.
 */
import { createHash } from "node:crypto";
import { DISPATCHER_ID_RE } from "./dispatcher-contract.mjs";

/** The bounds of the state (INT-DISPATCHER-STATE). */
export const DISPATCHER_STATE_LIMITS = Object.freeze({
	journal: 1000,
	open: 64,
	eventTtlMs: 30 * 24 * 60 * 60 * 1000,
	dayTtlMs: 8 * 24 * 60 * 60 * 1000,
	eventBytes: 16384,
});

/** The closed phases (see the header). */
export const DISPATCHER_PHASES = Object.freeze(["admitted", "dispatching", "answered", "review-needed", "uncertain", "capped", "paused", "refused", "lost"]);
const OPEN_PHASES = new Set(["admitted", "dispatching"]);

/** The day counters a dispatcher keeps (the `would:<option>` counters beside them are per option). */
export const DISPATCHER_DAY_FIELDS = Object.freeze(["admitted", "decisions", "heldMicros", "settledMicros", "answered", "reviewNeeded", "uncertain", "capped", "paused", "refused", "lost"]);

/** An event's id: the dispatcher and the watch rule's event it decides (its id in the watch store), hashed, so a replay of the same pair is the same event. */
export const dispatcherEventId = (dispatcherId, findingId) => createHash("sha256").update(`${dispatcherId}\0${findingId}`).digest("hex");

/** The UTC day of an instant, the day key's suffix. */
export const utcDay = (at) => new Date(at).toISOString().slice(0, 10);

/** The watch store's id rule (`watch-store.mjs` validId): an id it keeps a finding under. */
export const FINDING_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
/** `{ findingId }` for an id of the watch store's shape, else nothing: an event or a workflow names the finding it came from (issue #1359). */
export const findingOf = (findingId) => (typeof findingId === "string" && FINDING_ID_RE.test(findingId) ? { findingId } : {});

const EVENT_ID_RE = /^[a-f0-9]{64}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const checkId = (id) => {
	if (typeof id !== "string" || !DISPATCHER_ID_RE.test(id)) throw new Error("invalid dispatcher id");
	return id;
};
const checkEvent = (eventId) => {
	if (typeof eventId !== "string" || !EVENT_ID_RE.test(eventId)) throw new Error("invalid dispatcher event id");
	return eventId;
};
const parse = (raw) => {
	if (typeof raw !== "string") return null;
	try { return JSON.parse(raw); } catch { return null; }
};

// Admission: once per event (a replay finds the key), never past the open bound, and as `paused` while paused.
const ADMIT_SCRIPT = `
if redis.call('EXISTS', KEYS[1]) == 1 then return 'replay' end
local outcome = 'admitted'
local body = ARGV[1]
if redis.call('EXISTS', KEYS[5]) == 1 then outcome = 'paused'; body = ARGV[2]
elseif redis.call('SCARD', KEYS[3]) >= tonumber(ARGV[6]) then outcome = 'refused'; body = ARGV[3] end
redis.call('SET', KEYS[1], body, 'PX', ARGV[5])
redis.call('ZADD', KEYS[2], ARGV[4], ARGV[7])
redis.call('ZREMRANGEBYRANK', KEYS[2], 0, -(tonumber(ARGV[9]) + 1))
redis.call('PEXPIRE', KEYS[2], ARGV[5])
if outcome == 'admitted' then redis.call('SADD', KEYS[3], ARGV[7]); redis.call('PEXPIRE', KEYS[3], ARGV[5]) end
redis.call('HINCRBY', KEYS[4], outcome, 1)
redis.call('PEXPIRE', KEYS[4], ARGV[8])
return outcome`;

// The day hold: on the event's bytes as read, under the day's decision and dollar limits, never while paused.
const HOLD_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'changed' end
if redis.call('EXISTS', KEYS[4]) == 1 then
	redis.call('SET', KEYS[1], ARGV[3], 'KEEPTTL'); redis.call('SREM', KEYS[3], ARGV[8])
	redis.call('HINCRBY', KEYS[2], 'paused', 1); redis.call('PEXPIRE', KEYS[2], ARGV[9]); return 'paused'
end
local decisions = tonumber(redis.call('HGET', KEYS[2], 'decisions') or '0')
local held = tonumber(redis.call('HGET', KEYS[2], 'heldMicros') or '0')
local settled = tonumber(redis.call('HGET', KEYS[2], 'settledMicros') or '0')
local cap = tonumber(ARGV[7])
if decisions + 1 > tonumber(ARGV[5]) or held + settled + cap > tonumber(ARGV[6]) then
	redis.call('SET', KEYS[1], ARGV[4], 'KEEPTTL'); redis.call('SREM', KEYS[3], ARGV[8])
	redis.call('HINCRBY', KEYS[2], 'capped', 1); redis.call('PEXPIRE', KEYS[2], ARGV[9]); return 'capped'
end
redis.call('HINCRBY', KEYS[2], 'decisions', 1)
redis.call('HINCRBY', KEYS[2], 'heldMicros', cap)
redis.call('PEXPIRE', KEYS[2], ARGV[9])
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
return 'held'`;

// The settle: on the event's bytes as read, against the day key the hold used, so midnight moves nothing.
const SETTLE_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 'changed' end
redis.call('SET', KEYS[1], ARGV[2], 'KEEPTTL')
redis.call('SREM', KEYS[3], ARGV[7])
if redis.call('EXISTS', KEYS[2]) == 1 then
	if tonumber(ARGV[8]) ~= 0 then redis.call('HINCRBY', KEYS[2], 'decisions', tonumber(ARGV[8])) end
	redis.call('HINCRBY', KEYS[2], 'heldMicros', -tonumber(ARGV[3]))
	redis.call('HINCRBY', KEYS[2], 'settledMicros', tonumber(ARGV[4]))
	if ARGV[5] ~= '' then redis.call('HINCRBY', KEYS[2], ARGV[5], 1) end
	if ARGV[6] ~= '' then redis.call('HINCRBY', KEYS[2], ARGV[6], 1) end
end
return 'settled'`;

// A resume's clear (issue #1359): the pause the preview read, and no other.
const CLEAR_PAUSE_SCRIPT = `
if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])`;

/**
 * The store. `redis` is an ioredis client (or a fake with `eval`, `get`, `mget`, `set`, `del`, `exists`, `hgetall`,
 * `smembers`, `scard`, `zrevrange`).
 */
export function makeDispatcherStore(redis, { now = Date.now, prefix = "dispatcher" } = {}) {
	const key = (...parts) => [prefix, ...parts].join(":");
	const eventKey = (id, eventId) => key("event", checkId(id), checkEvent(eventId));
	const dayKey = (id, day) => key("day", checkId(id), day);
	const openKey = (id) => key("open", checkId(id));
	const journalKey = (id) => key("journal", checkId(id));
	const pauseKey = (id) => key("pause", checkId(id));
	const encode = (event) => {
		const text = JSON.stringify(event);
		if (Buffer.byteLength(text) > DISPATCHER_STATE_LIMITS.eventBytes) throw new Error("dispatcher event too large");
		return text;
	};
	async function readRaw(id, eventId) {
		const raw = await redis.get(eventKey(id, eventId));
		return { raw, event: parse(raw) };
	}
	return {
		key,
		/**
		 * Journal one event once: `admitted` (queue its reference), `paused`, `refused` (`dispatcher-backlog-full`: as many
		 * events as the open bound wait already) or `replay` (it exists).
		 */
		async admit({ dispatcherId, eventId, findingId = null, ruleId, source, count, state }) {
			const at = now();
			// Issue #1359: the watch store's id for the event, so the dispatchers' page tells which events several of them took
			// (`findingOf`). An id of another shape is left out rather than stored.
			const base = { v: 1, eventId: checkEvent(eventId), dispatcherId: checkId(dispatcherId), ...findingOf(findingId), ruleId, source, count, at, state };
			const result = await redis.eval(ADMIT_SCRIPT, 5, eventKey(dispatcherId, eventId), journalKey(dispatcherId), openKey(dispatcherId), dayKey(dispatcherId, utcDay(at)), pauseKey(dispatcherId),
				encode({ ...base, phase: "admitted" }), encode({ ...base, phase: "paused", reason: "dispatcher-paused" }), encode({ ...base, phase: "refused", reason: "dispatcher-backlog-full" }),
				at, DISPATCHER_STATE_LIMITS.eventTtlMs, DISPATCHER_STATE_LIMITS.open, eventId, DISPATCHER_STATE_LIMITS.dayTtlMs, DISPATCHER_STATE_LIMITS.journal);
			return result;
		},
		async read(dispatcherId, eventId) {
			return (await readRaw(dispatcherId, eventId)).event;
		},
		/**
		 * Take the day hold for an admitted event: `held` (now `dispatching`, the hold on the day it was taken), `capped`,
		 * `paused`, `changed` (another worker moved it) or `missing`/`not-admitted`.
		 */
		async hold({ dispatcherId, eventId, decisionsPerDay, maxUsdPerDayMicros, capMicros }) {
			const { raw, event } = await readRaw(dispatcherId, eventId);
			if (event === null) return "missing";
			if (event.phase !== "admitted") return "not-admitted";
			const at = now();
			const day = utcDay(at);
			return redis.eval(HOLD_SCRIPT, 4, eventKey(dispatcherId, eventId), dayKey(dispatcherId, day), openKey(dispatcherId), pauseKey(dispatcherId),
				raw, encode({ ...event, phase: "dispatching", day, holdMicros: capMicros, heldAt: at }), encode({ ...event, phase: "paused", reason: "dispatcher-paused" }), encode({ ...event, phase: "capped", reason: "dispatcher-day-limit", day }),
				decisionsPerDay, maxUsdPerDayMicros, capMicros, eventId, DISPATCHER_STATE_LIMITS.dayTtlMs);
		},
		/**
		 * Settle a `dispatching` event (or close an `admitted` one) into a terminal phase. `chargeMicros` joins the day's
		 * settled spend and the hold leaves it; `counter` is the day field to count, `would` an option to count. Returns
		 * `settled`, `changed`, `missing` or `not-open`.
		 */
		// `chargeMicros` absent charges the whole hold: only a caller that knows what was paid (an answered call's metered
		// cost) or that nothing was (a refusal before any container, 0) says less.
		// `release`: the hold is given back whole, its decision included (a decision that never reached a container), so
		// the charge is 0 and the day's decision count drops by the one the hold took.
		async settle({ dispatcherId, eventId, phase, chargeMicros = null, fields = {}, would = null, release = false }) {
			if (!DISPATCHER_PHASES.includes(phase) || OPEN_PHASES.has(phase)) throw new Error("invalid terminal phase");
			const { raw, event } = await readRaw(dispatcherId, eventId);
			// An event whose key expired while it was open must not hold a place in the open set for good.
			if (event === null) { await redis.srem(openKey(dispatcherId), checkEvent(eventId)); return "missing"; }
			if (!OPEN_PHASES.has(event.phase)) return "not-open";
			const hold = event.phase === "dispatching" && Number.isSafeInteger(event.holdMicros) ? event.holdMicros : 0;
			const charge = release ? 0 : Math.max(0, Math.min(hold, Number.isSafeInteger(chargeMicros) ? chargeMicros : hold));
			const decisionsDelta = release && event.phase === "dispatching" ? -1 : 0;
			const day = event.phase === "dispatching" && DAY_RE.test(event.day ?? "") ? event.day : utcDay(event.at ?? now());
			const counter = { answered: "answered", "review-needed": "reviewNeeded", uncertain: "uncertain", capped: "capped", paused: "paused", refused: "refused", lost: "lost" }[phase];
			// The event's bounded state stays: it is the operator's evidence of what was asked (INT-DISPATCHER-STATE).
			const next = { ...event, ...fields, phase, settledAt: now(), ...(event.phase === "dispatching" ? { chargeMicros: charge } : {}) };
			return redis.eval(SETTLE_SCRIPT, 3, eventKey(dispatcherId, eventId), dayKey(dispatcherId, day), openKey(dispatcherId),
				raw, encode(next), hold, charge, counter, typeof would === "string" && would ? `would:${would}` : "", eventId, decisionsDelta);
		},
		/** The events still open (admitted or dispatching), for the restart reconciliation. */
		async open(dispatcherId) {
			const ids = await redis.smembers(openKey(dispatcherId));
			return ids.filter((id) => EVENT_ID_RE.test(id));
		},
		/** One UTC day's counters, numbers; `would` per option. */
		async day(dispatcherId, day = utcDay(now())) {
			const raw = (await redis.hgetall(dayKey(dispatcherId, day))) ?? {};
			const out = Object.fromEntries(DISPATCHER_DAY_FIELDS.map((field) => [field, Number.parseInt(raw[field] ?? "0", 10) || 0]));
			out.would = Object.fromEntries(Object.entries(raw).filter(([field]) => field.startsWith("would:")).map(([field, value]) => [field.slice(6), Number.parseInt(value, 10) || 0]));
			return out;
		},
		/** The newest `limit` events, newest first (each whole, the operator's view; a projection strips it for others). */
		async journal(dispatcherId, { limit = 50 } = {}) {
			const ids = await redis.zrevrange(journalKey(dispatcherId), 0, Math.max(0, Math.min(limit, DISPATCHER_STATE_LIMITS.journal) - 1));
			if (!ids.length) return [];
			const raws = await redis.mget(...ids.map((eventId) => eventKey(dispatcherId, eventId)));
			return raws.map(parse).filter((event) => event !== null);
		},
		async openCount(dispatcherId) {
			return Number(await redis.scard(openKey(dispatcherId))) || 0;
		},
		/** The pause, `{ by, at }`, or null. */
		async pause(dispatcherId) {
			return parse(await redis.get(pauseKey(dispatcherId)));
		},
		/**
		 * The pause as stored, `{ row, raw }` (both null for none): `raw` is what a resume previewed, so its confirm clears
		 * that pause and no other (`clearPause`'s `expect`).
		 */
		async pauseRaw(dispatcherId) {
			const raw = await redis.get(pauseKey(dispatcherId));
			return { row: parse(raw), raw: typeof raw === "string" ? raw : null };
		},
		/**
		 * Pause it. `onlyIfNone` (the console's, issue #1359) writes nothing over a pause stored since the preview, whoever made
		 * it, and answers false: a person's pause keeps who made it and when.
		 */
		async setPause(dispatcherId, { by, at = now(), onlyIfNone = false }) {
			if (!onlyIfNone) {
				await redis.set(pauseKey(dispatcherId), JSON.stringify({ by, at }));
				return true;
			}
			return (await redis.set(pauseKey(dispatcherId), JSON.stringify({ by, at }), "NX")) === "OK";
		},
		/**
		 * Clear the pause. With `expect` (the bytes a preview read), only that pause, in one script: a pause stored since the
		 * preview (another person resumed and paused it again) is left, and the answer is false.
		 */
		async clearPause(dispatcherId, { expect = null } = {}) {
			if (typeof expect === "string") return Number(await redis.eval(CLEAR_PAUSE_SCRIPT, 1, pauseKey(dispatcherId), expect)) === 1;
			return Number(await redis.del(pauseKey(dispatcherId))) === 1;
		},
	};
}
