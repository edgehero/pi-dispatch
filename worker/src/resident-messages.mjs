/**
 * A resident's messages (issue #1266, `INT-RESIDENT-MESSAGES-KEY`, `DES-RESIDENT-MESSAGES-VIA-THE-WORKER`): the store a
 * person's message to a resident, a resident's message to another and a reply go through, in Valkey, so a pair works
 * across workers and every message is a record its worker can audit. A library: the supervisor's delivery and outbox
 * (resident-message-flow.mjs) and the console's panel are its callers. Exported as
 * `@edgehero/pi-dispatch/resident-messages`.
 *
 * KEYS (a name by the resident name rule, an id 32 lower-case hex, an hour `YYYYMMDDHH` in UTC):
 *   resident:msg:<id>                            one record, JSON, `RESIDENT_MESSAGE_TTL_MS` (35 days) from its last write
 *   resident:msgs:order:<name>                   a sorted set, id -> the record's `at`, of the records on the resident's
 *                                                thread: a message is in its sender's set and its recipient's where each
 *                                                is a resident; the newest `RESIDENT_MESSAGES_KEPT` (200), 35 days from
 *                                                its last write
 *   resident:msgs:v:<name>                       a counter raised by every write that touches the thread, so a console
 *                                                reads the records again only when it moved; 35 days from its last write
 *   resident:msgs:rate:<name>:<hour>             the resident's messages to other residents that hour, 2 hours
 *   resident:msgs:rate:<from>:<to>:<hour>        the pair's, 2 hours
 *   resident:outbox:<name>                       a hash, outbox entry id -> what its worker settled it as (JSON,
 *                                                `{ state, message?, reason? }`), so an entry read again is never sent
 *                                                twice; written in the same script as the send, reply or refusal it
 *                                                settles, pruned to the ids its outbox still lists;
 *                                                no time to live (at most 16 ids), gone with its last id
 *   resident:reads:<name>:<hour>                 the item reads its worker took for it that hour, an outbox `read` it
 *                                                refused before any forge call counted among them (issue #1263), at
 *                                                most `RESIDENT_READS_HOUR_MAX` (30), 2 hours
 *
 * THE RECORD, `{ v: 1, id, to, from, replyTo, at, state, reason?, text, digest, seq?, deliveredAt?, answeredAt?,
 * answerId?, host? }`: `to` a resident's name, or on a reply to a person's message `{ kind: "person", by }`, the shape of
 * that message's `from`, so a thread reads each record as from and to without looking another up; `from`
 * `{ kind: "person", by }` (a console session's name, never an email) or `{ kind: "resident", name }`; `replyTo` the id
 * it answers, or null; `at` when it was written (ms); `state` one of `RESIDENT_MESSAGE_STATES`; `reason` a refused
 * record's word; `text` scrubbed as a steer message is (`scrubSteerText`) and at most 8 KiB, refused past it and never
 * cut, `""` on a record refused for its text; `digest` the sha256 of `text`; `seq` the inbox file's number its delivery
 * wrote; `host` the worker that wrote its last state, absent where a console did.
 *
 * EVERY WRITE IS ONE SCRIPT, answering a closed word: `RESIDENT_MESSAGE_RESULTS` when it wrote, `RESIDENT_MESSAGE_REFUSALS`
 * when it did not (or, for a resident's send or reply, when it wrote the attempt as a `refused` record on the sender's
 * thread, which the answer carries). A resident's writes run behind its lease (`fence`, the lease's `key` and `value()`,
 * `fenceOf`'s rule as the question store takes it): `deliver` the recipient's, `reply` the replier's, `send` and `refuse`
 * the sender's, the lease's value compared in the same script as the write, so a holder that lost its lease writes
 * nothing however late its write arrives. A fence for another resident's lease is no fence. A person's `push` and
 * `withdraw` are the console's, unfenced.
 *
 *   push        a person's message to a resident, `queued`; refused while 16 from people are open for it
 *               (`messages-full`), and for its text (`text-empty`, `text-too-long`, `text-invalid`)
 *   withdraw    a person's `queued` or `delivered` message, `withdrawn`, by any person at the console, as the steer
 *               inbox's withdraw is; says whether it had been delivered, since a delivered one may have been read
 *   deliver     `queued` to `delivered`, with `deliveredAt` and the inbox file's `seq`; the same `seq` again answers
 *               `delivered` and writes nothing (a delivery retried after a crash). A message goes only where the caller
 *               says the way it came is still declared (`declared`): for a resident's, both entries still name the pair;
 *               for a person's, the recipient's entry still says `messages.people`. Else it is refused `not-declared`
 *   reply       one answer to a message addressed to the replier, `queued` for a resident (its worker delivers it, and
 *               only where the pair is still declared) and `delivered` for a person (the console shows it; nothing
 *               carries it further), the original `answered`
 *   send        a resident's message to another, `queued` on both threads, at most 30 an hour per sender and 10 per pair
 *               (`rate`), and only where the caller says both entries declare the pair (`not-declared`)
 *   refuse      an outbox entry its worker refused, recorded where it names a recipient (`to`, or `replyTo` a message
 *               addressed to the sender)
 *   settle      an outbox entry its worker refused that names no recipient at all: its settlement alone
 *   prune       the outbox's settlements of the ids its file no longer lists
 *   read-take   (issue #1263) an outbox `read` entry: counted in the resident's hour and left unsettled for its worker's
 *               forge call, or, refused before any forge call, settled and counted; past the hour settled refused
 *   read-settle (issue #1263) an outbox `read` entry settled `read` or `refused` once its answer file is written
 *
 * THE OUTBOX'S SETTLEMENT (issue #1266). `send`, `reply` and `refuse` take the outbox entry's own id (`outbox`, the
 * resident's, `RESIDENT_OUTBOX_ID_RE`) and settle it in `resident:outbox:<sender>` in the same script as the write, on
 * every answer past the fence: `{ state: "sent", message }` for a message written, `{ state: "refused", message?,
 * reason }` for one refused (`message` where the attempt was kept). An entry already settled answers `settled` with its
 * settlement and writes nothing. In one script, so a worker that dies between the write and the settlement cannot
 * exist: an outbox read again by the next holder never sends an entry twice. A settlement is kept while its entry is in
 * the outbox; once the file no longer lists it, `prune` drops it, so the hash holds what one file can list and no more.
 * It has no time to live: an outbox may list an entry for as long as its resident is quiet, a week or a month, and a
 * settlement that lapsed under it would let the next read send the entry again. Its worker prunes it empty (the key
 * then goes) when the outbox file is gone, when the entry no longer declares `messages`, and when the entry is removed.
 * A refusal that keeps no record (no recipient could be named, `settle`, or none could be read) counts toward the
 * sender's hour as a kept refusal does; a refusal past that hour is answered with `over: true`, so its worker writes one
 * row for the hour rather than one for each.
 *
 * A reply to a resident counts toward the same hourly caps as a send: two residents that answer each other's answers
 * stop at the pair's cap, where one reply per message alone would let them go on. A refused attempt is on its sender's
 * thread only, never its recipient's, and counts toward its sender's hour as a send does; once the sender is past its
 * hour's count an attempt is refused and kept nowhere, answered with its word and `over: true`. So refusals fill a thread no
 * faster than sends do. A new record never takes an id already kept (`invalid`).
 *
 * EXPIRY IS READ, NOT WRITTEN. A person's message still `queued` or `delivered` 7 days after its `at` reads as `expired`
 * (`residentMessageExpired`), in every reader here and in every script, judged against the same injected clock; its
 * stored state stays as it was. No sweep has to run on some host for a message to expire, and a script that meets one
 * refuses it (`expired`) rather than delivering, withdrawing or answering it.
 *
 * THE TRIM. A thread keeps its newest 200 ids, oldest trimmed first, but never one still owed: a message `queued` for
 * delivery (on its recipient's thread and its sender's), and a person's message still open (which the cap counts, and
 * which its person may withdraw or be answered on). A thread holds more than 200 only while more are owed. An id trimmed
 * off one thread whose record is on no other is deleted at once, so what a resident keeps in Valkey is bounded by its
 * threads and what it is still owed, not by 35 days of what it was sent. What the trim does take is a resident's
 * message already delivered and every closed record: past the newest 200 its record may go, and a reply to it then
 * answers `unknown` (`OQ-062`). Every write that touches a thread renews its life and its counter's.
 *
 * Never throws: a Valkey fault is `{ error: code }`, which names no key or value.
 */

import { createHash, randomBytes } from "node:crypto";
import { ANSWER_TEXT_MAX_BYTES } from "./console-answer.mjs";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { residentNameProblem } from "./container-names.mjs";
import { fenceOf } from "./question-record.mjs";
import { residentLeaseKey } from "./resident-lease.mjs";
import { scrubSteerText } from "./steer-inbox.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/** The record's own version (`DES-STORE-VERSION-WHEN-NEEDED`): a reader shows a newer one as newer, never as broken. */
export const RESIDENT_MESSAGE_VERSION = 1;
export const RESIDENT_MESSAGE_PREFIX = "resident:msg:";
export const RESIDENT_MESSAGES_ORDER_PREFIX = "resident:msgs:order:";
export const RESIDENT_MESSAGES_VERSION_PREFIX = "resident:msgs:v:";
export const RESIDENT_MESSAGES_RATE_PREFIX = "resident:msgs:rate:";
export const RESIDENT_OUTBOX_PREFIX = "resident:outbox:";
export const RESIDENT_READS_PREFIX = "resident:reads:";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** A record's, a thread's and its counter's life from their last write: a resident's segments' 35 days. */
export const RESIDENT_MESSAGE_TTL_MS = 35 * DAY_MS;
/** The ids one thread keeps. */
export const RESIDENT_MESSAGES_KEPT = 200;
/** The messages from people one resident may have open (`queued` or `delivered`) at once. */
export const RESIDENT_MESSAGES_PEOPLE_OPEN_MAX = 16;
/** How long a person's message may stay open before it reads as `expired`. */
export const RESIDENT_MESSAGE_EXPIRY_MS = 7 * DAY_MS;
/** A message's text after the scrub, in UTF-8 bytes: the console answer's and the steer inbox's one bound. */
export const RESIDENT_MESSAGE_TEXT_MAX_BYTES = ANSWER_TEXT_MAX_BYTES;
/** A resident's messages to other residents in one UTC hour, in all and to one of them. */
export const RESIDENT_MESSAGES_SENDER_HOUR_MAX = 30;
export const RESIDENT_MESSAGES_PAIR_HOUR_MAX = 10;
/** An hour's counters outlive their hour by one, so a write at its last instant still finds its count. */
export const RESIDENT_MESSAGES_RATE_TTL_MS = 2 * HOUR_MS;
export const RESIDENT_READS_TTL_MS = 2 * HOUR_MS;
/**
 * Issue #1263: the item reads one resident's worker takes for it in one UTC hour, an outbox `read` it refused before
 * any forge call counted among them (as a message's refusals count toward its sender's hour); a read answered from the
 * same item's file of the last ten minutes is not counted.
 */
export const RESIDENT_READS_HOUR_MAX = 30;
/** An outbox entry's own id, the resident's (issue #1266): 1 to 40 of `[a-z0-9_-]`. */
export const RESIDENT_OUTBOX_ID_RE = /^[a-z0-9_-]{1,40}$/;
/** The most entries one outbox file may list, and so the most settlements its hash keeps after a prune. */
export const RESIDENT_OUTBOX_ENTRIES_MAX = 16;
/** How many ids of a thread one `addressed` read takes, oldest first: past it the read says it is not complete. */
export const RESIDENT_MESSAGES_READ_MAX = 2 * RESIDENT_MESSAGES_KEPT;

export const RESIDENT_MESSAGE_STATES = Object.freeze(["queued", "delivered", "answered", "withdrawn", "refused", "expired"]);
/** The words a write answers when it wrote what it was asked to. */
export const RESIDENT_MESSAGE_RESULTS = Object.freeze(["queued", "withdrawn", "delivered", "answered", "recorded"]);
/**
 * The words a write answers when it did not; a resident's send or reply may have recorded the attempt (its `record`).
 * `settled` (issue #1266): the outbox entry it was asked for is settled already, and its settlement is the answer.
 */
export const RESIDENT_MESSAGE_REFUSALS = Object.freeze(["invalid", "text-empty", "text-too-long", "text-invalid", "messages-full", "unknown", "not-person", "not-open", "not-queued", "expired", "not-addressed", "already-answered", "not-declared", "rate", "fenced", "state-invalid", "newer", "settled"]);
/** An outbox entry's settled states: a message written (`sent`), the entry refused, or (issue #1263) an item read. */
export const RESIDENT_OUTBOX_STATES = Object.freeze(["sent", "refused", "read"]);
/** The words a `refused` record may carry as its `reason`: an outbox entry's own, and every refusal a send or reply records. */
export const RESIDENT_MESSAGE_RECORD_REASONS = Object.freeze(["outbox-invalid", "text-empty", "text-too-long", "text-invalid", "unknown", "not-addressed", "not-open", "expired", "already-answered", "not-declared", "rate"]);

const ID_RE = /^[0-9a-f]{32}$/;
const DIGEST_RE = /^[0-9a-f]{64}$/;
const SEQ_MAX = 999_999;
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const sha256 = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const instant = (v) => Number.isSafeInteger(v) && v >= 0;
const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(error.code) ? error.code : "valkey");
/** Whether a string holds an unpaired surrogate: malformed text, refused rather than replaced (`boundSteerText`'s rule). */
const malformed = (s) => (typeof s.isWellFormed === "function" ? !s.isWellFormed() : /\p{Surrogate}/u.test(s));

const named = (name, what) => {
	if (residentNameProblem(name) !== null) throw new TypeError(`${what}: not a resident name`);
	return name;
};
/** `resident:msg:<id>`. */
export function residentMessageKey(id) {
	if (typeof id !== "string" || !ID_RE.test(id)) throw new TypeError("residentMessageKey: not a message id");
	return `${RESIDENT_MESSAGE_PREFIX}${id}`;
}
/** `resident:msgs:order:<name>`, the resident's thread. */
export const residentMessagesOrderKey = (name) => `${RESIDENT_MESSAGES_ORDER_PREFIX}${named(name, "residentMessagesOrderKey")}`;
/** `resident:msgs:v:<name>`, the thread's counter. */
export const residentMessagesVersionKey = (name) => `${RESIDENT_MESSAGES_VERSION_PREFIX}${named(name, "residentMessagesVersionKey")}`;
/** `resident:outbox:<name>`, its outbox entries' settlements. */
export const residentOutboxKey = (name) => `${RESIDENT_OUTBOX_PREFIX}${named(name, "residentOutboxKey")}`;

/** The UTC hour of `ms` as the hourly keys spell it, `YYYYMMDDHH`. */
export function residentMessagesHour(ms) {
	if (!instant(ms)) throw new TypeError("residentMessagesHour: not an instant");
	return new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, "");
}
/** `resident:msgs:rate:<from>:<hour>`, or with `to` the pair's `resident:msgs:rate:<from>:<to>:<hour>`. */
export function residentMessagesRateKey(from, to, ms) {
	const pair = to === null || to === undefined ? "" : `${named(to, "residentMessagesRateKey")}:`;
	return `${RESIDENT_MESSAGES_RATE_PREFIX}${named(from, "residentMessagesRateKey")}:${pair}${residentMessagesHour(ms)}`;
}
/** `resident:reads:<name>:<hour>`, the items its worker read for it that hour. */
export const residentReadsKey = (name, ms) => `${RESIDENT_READS_PREFIX}${named(name, "residentReadsKey")}:${residentMessagesHour(ms)}`;

/**
 * Issue #1263: the item reads `name`'s worker took for it in the UTC hour of `now` (`resident:reads:<name>:<hour>`), for
 * a console's "N of 30 this hour": `{ count }` (0 where the hour has none yet), or `{ unreadable: code }` where Valkey did
 * not answer or the value is not a count, which a reader shows as not known, never as 0. Never throws.
 */
export async function readResidentReadsThisHour(redis, name, { now = Date.now() } = {}) {
	try {
		const raw = await redis.get(residentReadsKey(name, now));
		const count = raw === null || raw === undefined ? 0 : Number(raw);
		return Number.isSafeInteger(count) && count >= 0 ? { count } : { unreadable: "state-invalid" };
	} catch (error) {
		return { unreadable: codeOf(error) };
	}
}

/** Whether `record` is a person's message still open past `RESIDENT_MESSAGE_EXPIRY_MS` at `at`: it reads as `expired`. */
export function residentMessageExpired(record, at) {
	return record?.from?.kind === "person" && (record.state === "queued" || record.state === "delivered") && instant(at) && at - record.at >= RESIDENT_MESSAGE_EXPIRY_MS;
}

/** A record as a reader shows it at `at`: `expired` where `residentMessageExpired` says so, else as stored. */
export function residentMessageView(record, at) {
	return residentMessageExpired(record, at) ? { ...record, state: "expired" } : record;
}

const partyOk = (p) => isPlain(p) && ((p.kind === "person" && typeof p.by === "string" && TOKEN_NAME_RE.test(p.by)) || (p.kind === "resident" && residentNameProblem(p.name) === null));
const partyOf = (p) => (p.kind === "person" ? { kind: "person", by: p.by } : { kind: "resident", name: p.name });

/**
 * A stored record read back (a JSON string or its object): the record with its known fields only, `{ newer: true }` for
 * a version above this build's, or null for anything that is not one. `to` is a resident's name, or a person only on a
 * resident's reply.
 */
export function residentMessageOf(raw) {
	let r;
	try {
		r = typeof raw === "string" ? JSON.parse(raw) : raw;
	} catch {
		return null;
	}
	if (!isPlain(r)) return null;
	if (Number.isSafeInteger(r.v) && r.v > RESIDENT_MESSAGE_VERSION) return { newer: true };
	if (r.v !== RESIDENT_MESSAGE_VERSION || typeof r.id !== "string" || !ID_RE.test(r.id) || !partyOk(r.from) || !instant(r.at) || !RESIDENT_MESSAGE_STATES.includes(r.state)) return null;
	const toResident = typeof r.to === "string" && residentNameProblem(r.to) === null;
	const toPerson = isPlain(r.to) && r.to.kind === "person" && partyOk(r.to) && r.from.kind === "resident";
	if (!toResident && !toPerson) return null;
	if (!(r.replyTo === null || (typeof r.replyTo === "string" && ID_RE.test(r.replyTo))) || typeof r.text !== "string" || typeof r.digest !== "string" || !DIGEST_RE.test(r.digest)) return null;
	if (r.state === "refused" && !RESIDENT_MESSAGE_RECORD_REASONS.includes(r.reason)) return null;
	const out = { v: r.v, id: r.id, to: toResident ? r.to : partyOf(r.to), from: partyOf(r.from), replyTo: r.replyTo, at: r.at, state: r.state, text: r.text, digest: r.digest };
	if (r.state === "refused") out.reason = r.reason;
	if (Number.isSafeInteger(r.seq) && r.seq >= 1 && r.seq <= SEQ_MAX) out.seq = r.seq;
	for (const field of ["deliveredAt", "answeredAt"]) if (instant(r[field])) out[field] = r[field];
	if (typeof r.answerId === "string" && ID_RE.test(r.answerId)) out.answerId = r.answerId;
	if (typeof r.host === "string" && WORKER_NAME_RE.test(r.host)) out.host = r.host;
	return out;
}

const WORD_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/**
 * An outbox entry's settlement read back (a JSON string or its object): `{ state, message?, reason? }`, `state` one of
 * `RESIDENT_OUTBOX_STATES`, `message` a record's id, `reason` a closed word; null for anything else.
 */
export function residentOutboxSettlementOf(raw) {
	let s;
	try {
		s = typeof raw === "string" ? JSON.parse(raw) : raw;
	} catch {
		return null;
	}
	if (!isPlain(s) || !RESIDENT_OUTBOX_STATES.includes(s.state)) return null;
	if (s.message !== undefined && (typeof s.message !== "string" || !ID_RE.test(s.message))) return null;
	if (s.reason !== undefined && (typeof s.reason !== "string" || s.reason.length > 64 || !WORD_RE.test(s.reason))) return null;
	if (s.state === "refused" && s.reason === undefined) return null;
	return { state: s.state, ...(s.message !== undefined ? { message: s.message } : {}), ...(s.reason !== undefined ? { reason: s.reason } : {}) };
}

/** A text as a message carries it: `{ text }` scrubbed and within the bound, or `{ refusal }`, never cut. */
export function residentMessageText(raw) {
	if (typeof raw !== "string" || malformed(raw)) return { refusal: "text-invalid" };
	const text = scrubSteerText(raw);
	if (text.trim() === "") return { refusal: "text-empty" };
	if (Buffer.byteLength(text, "utf8") > RESIDENT_MESSAGE_TEXT_MAX_BYTES) return { refusal: "text-too-long" };
	return { text };
}

// One script for every write, by `op`, as the question store's is. KEYS[1] is the record the op is about (an op that
// makes one: the new record's), KEYS[2] the lease a resident's write runs behind, or KEYS[1] again for a person's. The
// keys a stored record names (its threads, its counters, an answered original) are built here from the prefixes, as
// the question store builds its own: they are known only once the record is read.
const SCRIPT = `local op = ARGV[1]; local now = tonumber(ARGV[2]); local p = cjson.decode(ARGV[3])
local MSG = ARGV[4]; local ORDER = ARGV[5]; local V = ARGV[6]; local RATE = ARGV[7]
local ttl = tonumber(ARGV[8]); local kept = tonumber(ARGV[9]); local expiry = tonumber(ARGV[10])
local peopleMax = tonumber(ARGV[11]); local senderMax = tonumber(ARGV[12]); local pairMax = tonumber(ARGV[13]); local rateTtl = tonumber(ARGV[14])
local OUTBOX = ARGV[15]; local READS = ARGV[16]; local readsMax = tonumber(ARGV[17]); local readsTtl = tonumber(ARGV[18])
local fenced = op == 'deliver' or op == 'reply' or op == 'send' or op == 'refuse' or op == 'settle' or op == 'prune' or op == 'read-take' or op == 'read-settle'
-- The fence first: a holder that lost its lease writes nothing, however late its write arrives.
if fenced and (type(p.lease) ~= 'string' or redis.call('GET', KEYS[2]) ~= p.lease) then return {'fenced'} end
-- An outbox entry's settlement (issue #1266), written by the script that writes what it caused, so no crash falls
-- between the two. The sender is the writing resident: a send's and a refusal's record's, a reply's replier.
local outboxOf = nil
if type(p.outbox) == 'string' then
 if op == 'send' or op == 'refuse' then outboxOf = p.record.from.name elseif op == 'reply' or op == 'settle' or op == 'read-take' or op == 'read-settle' then outboxOf = p.name end
end
local function settle(state, id, reason)
 if outboxOf == nil then return end
 local s = {state = state}
 if id then s.message = id end
 if reason then s.reason = reason end
 -- No time to live: a settlement lasts while its outbox may still list the id, which prune bounds (at most 16), so a
 -- quiet resident's last entries are never sent again by a worker that reads them after a week. Persisted, in case a
 -- life was set on the key by any earlier write.
 redis.call('HSET', OUTBOX .. outboxOf, p.outbox, cjson.encode(s)); redis.call('PERSIST', OUTBOX .. outboxOf)
end
-- An entry settled already writes nothing more: its settlement is the answer.
if outboxOf ~= nil then
 local s = redis.call('HGET', OUTBOX .. outboxOf, p.outbox)
 if s then return {'settled', s} end
end
local function decode(raw)
 if not raw then return nil, nil end
 local valid, r = pcall(cjson.decode, raw)
 if not valid or type(r) ~= 'table' then return nil, 'state-invalid' end
 if type(r.v) == 'number' and r.v > ${RESIDENT_MESSAGE_VERSION} then return nil, 'newer' end
 if r.v ~= ${RESIDENT_MESSAGE_VERSION} or type(r.id) ~= 'string' or type(r.at) ~= 'number' or type(r.state) ~= 'string' or type(r.from) ~= 'table' then return nil, 'state-invalid' end
 if not ((r.from.kind == 'person' and type(r.from.by) == 'string') or (r.from.kind == 'resident' and type(r.from.name) == 'string')) then return nil, 'state-invalid' end
 return r, nil
end
local function person(r) return r.from.kind == 'person' end
local function expired(r) return person(r) and (r.state == 'queued' or r.state == 'delivered') and now - r.at >= expiry end
-- What a trim never takes: a message still owed its delivery (queued), on its recipient's thread and its sender's,
-- and a person's message still open, which the cap counts and the person may withdraw or be answered on.
local function stays(r)
 if expired(r) then return false end
 return r.state == 'queued' or (person(r) and r.state == 'delivered')
end
-- The residents whose threads hold a record: its recipient and its sender where each is a resident; a refused attempt
-- its sender's alone.
local function parties(r)
 if r.state == 'refused' then
  if r.from.kind == 'resident' then return {r.from.name} end
  return {}
 end
 local out = {}
 if type(r.to) == 'string' then table.insert(out, r.to) end
 if r.from.kind == 'resident' and r.from.name ~= r.to then table.insert(out, r.from.name) end
 return out
end
-- Every write that touches a thread raises its counter and renews the thread's and the counter's lives.
local function touch(name)
 redis.call('INCR', V .. name); redis.call('PEXPIRE', V .. name, ttl)
 if redis.call('EXISTS', ORDER .. name) == 1 then redis.call('PEXPIRE', ORDER .. name, ttl) end
end
local function save(r)
 redis.call('SET', MSG .. r.id, cjson.encode(r), 'PX', ttl)
end
-- A thread keeps its newest ids, oldest trimmed first; one that stays (above) is skipped, so a thread holds more than
-- its count only while that many are owed. An id trimmed off whose record is on no other thread goes with it. A record
-- this build cannot read stays too, since whether it is owed cannot be told; one already gone leaves its id.
local function trim(name)
 local key = ORDER .. name
 local over = redis.call('ZCARD', key) - kept
 if over <= 0 then return end
 for _, id in ipairs(redis.call('ZRANGE', key, 0, -1)) do
  if over <= 0 then return end
  local raw = redis.call('GET', MSG .. id)
  local r, bad = decode(raw)
  if not bad and not (r and stays(r)) then
   redis.call('ZREM', key, id); over = over - 1
   local held = false
   if r then for _, other in ipairs(parties(r)) do if other ~= name and redis.call('ZSCORE', ORDER .. other, id) then held = true end end end
   if raw and not held then redis.call('DEL', MSG .. id) end
  end
 end
end
local function index(r)
 for _, name in ipairs(parties(r)) do
  redis.call('ZADD', ORDER .. name, r.at, r.id)
  trim(name)
  touch(name)
 end
end
local function touchAll(r) for _, name in ipairs(parties(r)) do touch(name) end end
local function senderKey(from) return RATE .. from .. ':' .. p.hour end
local function pairKey(from, to) return RATE .. from .. ':' .. to .. ':' .. p.hour end
local function count(key) redis.call('INCR', key); redis.call('PEXPIRE', key, rateTtl) end
local function senderOver(from) return (tonumber(redis.call('GET', senderKey(from))) or 0) >= senderMax end
local function pairOver(from, to) return (tonumber(redis.call('GET', pairKey(from, to))) or 0) >= pairMax end
-- A resident's attempt refused: kept on its sender's thread as refused, counted toward its sender's hour, so refusals
-- fill no thread faster than sends do. Once the sender is past its hour's count the attempt is not kept: its word alone
-- answers, for the caller's audit row.
-- Past its hour, the answer says so ('over' third), so its worker writes no audit row for each such refusal.
local function refused(r, why)
 if senderOver(r.from.name) then settle('refused', nil, why); return {why, '', 'over'} end
 count(senderKey(r.from.name))
 r.state = 'refused'; r.reason = why
 save(r); index(r)
 settle('refused', r.id, why)
 return {why, cjson.encode(r)}
end
-- An outbox refusal that keeps no record (no recipient could be named, or none could be read), settled with its reason:
-- counted toward its sender's hour as a kept refusal is, so refused entries fill neither a thread nor its worker's audit
-- faster than sends do; past the hour it is still settled, answered with 'over' and counted no more.
local function alone(sender, reason, word)
 settle('refused', nil, reason)
 if senderOver(sender) then return {word, '', 'over'} end
 count(senderKey(sender))
 return {word}
end
-- Who a reply or a refused reply goes back to: the original's sender, a resident by name, a person in its own shape.
local function senderOf(orig)
 if orig.from.kind == 'resident' then return orig.from.name end
 return {kind = 'person', by = orig.from.by}
end
-- A new record's id is new: a write never takes over an id already kept.
if (op == 'push' or op == 'send' or op == 'refuse' or op == 'reply') and type(p.record) == 'table' and redis.call('EXISTS', MSG .. tostring(p.record.id)) == 1 then return {'invalid'} end

if op == 'push' then
 local r = p.record
 local thread = ORDER .. r.to
 if type(r.replyTo) == 'string' and not redis.call('ZSCORE', thread, r.replyTo) then return {'unknown'} end
 local open = 0
 for _, id in ipairs(redis.call('ZRANGE', thread, 0, -1)) do
  local m = decode(redis.call('GET', MSG .. id))
  if m and person(m) and m.to == r.to and (m.state == 'queued' or m.state == 'delivered') and not expired(m) then open = open + 1 end
 end
 if open >= peopleMax then return {'messages-full'} end
 save(r); index(r)
 return {'queued', cjson.encode(r)}
end

if op == 'withdraw' then
 local r, bad = decode(redis.call('GET', KEYS[1]))
 if bad then return {bad} end
 if not r then return {'unknown'} end
 if not person(r) then return {'not-person'} end
 if expired(r) then return {'expired'} end
 if r.state ~= 'queued' and r.state ~= 'delivered' then return {'not-open'} end
 local was = r.state
 r.state = 'withdrawn'; r.host = nil
 save(r); touchAll(r)
 return {'withdrawn', cjson.encode(r), was == 'delivered' and '1' or '0'}
end

if op == 'deliver' then
 local r, bad = decode(redis.call('GET', KEYS[1]))
 if bad then return {bad} end
 if not r then return {'unknown'} end
 if r.to ~= p.name then return {'not-addressed'} end
 if expired(r) then return {'expired'} end
 if r.state == 'delivered' and r.seq == p.seq then return {'delivered', cjson.encode(r)} end
 if r.state ~= 'queued' then return {'not-queued'} end
 -- A way in no longer declared carries nothing more: what it left queued is refused, never delivered. A pair either
 -- entry no longer names: the record leaves the recipient's thread for its sender's alone. An entry that no longer says
 -- messages.people (issue #1266, the delivery's own reading): a person's record stays on the recipient's thread, the one
 -- a person reads, refused.
 if p.declared ~= true then
  r.state = 'refused'; r.reason = 'not-declared'; r.host = p.host
  save(r)
  if r.from.kind == 'resident' then
   redis.call('ZREM', ORDER .. r.to, r.id)
   touch(r.to); touch(r.from.name)
  else
   touch(r.to)
  end
  return {'not-declared', cjson.encode(r)}
 end
 r.state = 'delivered'; r.deliveredAt = now; r.seq = p.seq; r.host = p.host
 save(r); touchAll(r)
 return {'delivered', cjson.encode(r)}
end

if op == 'reply' then
 local orig, bad = decode(redis.call('GET', KEYS[1]))
 -- A record this build cannot read settles nothing: a later build may read it, and the entry is asked again then.
 if bad then return {bad} end
 if not orig then return alone(p.name, 'unknown', 'unknown') end
 if orig.to ~= p.name then return alone(p.name, 'not-addressed', 'not-addressed') end
 local r = p.record
 r.to = senderOf(orig)
 if type(p.refuse) == 'string' then return refused(r, p.refuse) end
 -- One reply per message, whatever state the original went on to.
 if orig.state == 'answered' or type(orig.answerId) == 'string' then return refused(r, 'already-answered') end
 if expired(orig) then return refused(r, 'expired') end
 if orig.state ~= 'queued' and orig.state ~= 'delivered' then return refused(r, 'not-open') end
 if type(r.to) == 'string' then
  if p.declared ~= true then return refused(r, 'not-declared') end
  if senderOver(r.from.name) or pairOver(r.from.name, r.to) then return refused(r, 'rate') end
  count(senderKey(r.from.name)); count(pairKey(r.from.name, r.to))
 else
  -- A person reads a reply on the console: nothing carries it further, so it is delivered as it is written.
  r.state = 'delivered'; r.deliveredAt = now
 end
 save(r); index(r)
 orig.state = 'answered'; orig.answeredAt = now; orig.answerId = r.id; orig.host = p.host
 save(orig); touchAll(orig)
 settle('sent', r.id, nil)
 return {'answered', cjson.encode(r), cjson.encode(orig)}
end

if op == 'send' then
 local r = p.record
 if type(p.refuse) == 'string' then return refused(r, p.refuse) end
 if p.declared ~= true then return refused(r, 'not-declared') end
 if senderOver(r.from.name) or pairOver(r.from.name, r.to) then return refused(r, 'rate') end
 count(senderKey(r.from.name)); count(pairKey(r.from.name, r.to))
 save(r); index(r)
 settle('sent', r.id, nil)
 return {'queued', cjson.encode(r)}
end

if op == 'refuse' then
 local r = p.record
 if type(r.to) ~= 'string' then
  local orig = nil
  if type(r.replyTo) == 'string' then orig = decode(redis.call('GET', MSG .. r.replyTo)) end
  if not orig or orig.to ~= r.from.name then return alone(r.from.name, r.reason, 'unknown') end
  r.to = senderOf(orig)
 end
 -- Kept and counted as any refused attempt is; past the sender's hour, answered rate and not kept.
 if senderOver(r.from.name) then settle('refused', nil, r.reason); return {'rate', '', 'over'} end
 count(senderKey(r.from.name))
 save(r); index(r)
 settle('refused', r.id, r.reason)
 return {'recorded', cjson.encode(r)}
end

-- Issue #1266: an outbox entry refused before any recipient could be named (its kind not built here, its shape): its
-- settlement alone, so the next read of the same file skips it. Checked above: one settled already answered settled.
if op == 'settle' then
 local out = alone(p.name, p.reason, 'recorded')
 return out
end

-- Issue #1266: the settlements of the ids the outbox no longer lists, dropped, so the hash holds one file's worth.
if op == 'prune' then
 local keep = {}
 for _, id in ipairs(p.keep) do keep[id] = true end
 local dropped = 0
 for _, id in ipairs(redis.call('HKEYS', OUTBOX .. p.name)) do
  if not keep[id] then redis.call('HDEL', OUTBOX .. p.name, id); dropped = dropped + 1 end
 end
 return {'recorded', tostring(dropped)}
end
-- Issue #1263: an item read its outbox asked, behind its lease. A read the worker will ask its forge for is counted in
-- the resident's hour here and NOT settled: its settlement comes once its file is written (read-settle), so a worker
-- that dies in between leaves the entry to be taken again rather than answered with no file. A refusal its worker made
-- before any forge call (its shape, an entry without forgeRead, a repository or an item it may not read) is settled
-- here and counted too, as an outbox refusal of a message is, so refusals fill the hour no faster than reads do. Past
-- the hour's count either is settled refused (a read as rate, a refusal with its own word) and answered with 'over'.
if op == 'read-take' then
 local key = READS .. p.name .. ':' .. p.hour
 if (tonumber(redis.call('GET', key)) or 0) >= readsMax then
  if type(p.refuse) == 'string' then settle('refused', nil, p.refuse) else settle('refused', nil, 'rate') end
  return {type(p.refuse) == 'string' and p.refuse or 'rate', '', 'over'}
 end
 local n = redis.call('INCR', key); redis.call('PEXPIRE', key, readsTtl)
 if type(p.refuse) == 'string' then settle('refused', nil, p.refuse); return {'recorded'} end
 return {'counted', tostring(n)}
end
-- Issue #1263: a read its worker answered, with its file written first (the item's text, the same item's file of the
-- last ten minutes, or the forge's refusal): settled alone, counted toward nothing more.
if op == 'read-settle' then
 if p.state == 'read' then settle('read', nil, nil) else settle('refused', nil, p.reason) end
 return {'recorded'}
end
return {'invalid'}`;

/**
 * The store. `redis` an ioredis-shaped client (`eval`, `get`, `mget`, `zrange`, `zrevrange`); `now` the clock every write
 * and read judges by (a read may pass its own `now`); `newId` a message id's source, 16 random bytes as hex. Writes answer
 * `{ ok: true, result, record, ... }`, `{ refused, record? }` (a `record` where a resident's attempt was recorded) or
 * `{ error }`; reads `{ ok: true, ... }`, `{ refused }` or `{ error }`.
 */
export function makeResidentMessages({ redis, now = () => Date.now(), newId = () => randomBytes(16).toString("hex") } = {}) {
	if (!redis || typeof redis.eval !== "function") throw new TypeError("makeResidentMessages needs a Valkey client");
	const clock = () => {
		const at = now();
		return instant(at) ? at : null;
	};
	const freshId = () => {
		const id = newId();
		return typeof id === "string" && ID_RE.test(id) ? id : null;
	};
	const safe = async (fn) => {
		try {
			return await fn();
		} catch (error) {
			return { error: codeOf(error) };
		}
	};
	const run = (op, keys, payload, at) => redis.eval(SCRIPT, keys.length, ...keys, op, String(at), JSON.stringify(payload), RESIDENT_MESSAGE_PREFIX, RESIDENT_MESSAGES_ORDER_PREFIX, RESIDENT_MESSAGES_VERSION_PREFIX, RESIDENT_MESSAGES_RATE_PREFIX, String(RESIDENT_MESSAGE_TTL_MS), String(RESIDENT_MESSAGES_KEPT), String(RESIDENT_MESSAGE_EXPIRY_MS), String(RESIDENT_MESSAGES_PEOPLE_OPEN_MAX), String(RESIDENT_MESSAGES_SENDER_HOUR_MAX), String(RESIDENT_MESSAGES_PAIR_HOUR_MAX), String(RESIDENT_MESSAGES_RATE_TTL_MS), RESIDENT_OUTBOX_PREFIX, RESIDENT_READS_PREFIX, String(RESIDENT_READS_HOUR_MAX), String(RESIDENT_READS_TTL_MS));
	/** The script's reply as an answer: a closed word, then the record it wrote or refused, then what the op adds. */
	const answer = (reply) => {
		const word = Array.isArray(reply) ? reply[0] : null;
		// Issue #1266: an outbox entry settled already; its settlement is the answer, and nothing was written.
		if (word === "settled") {
			const settlement = residentOutboxSettlementOf(reply[1]);
			return settlement === null ? { error: "state-invalid" } : { refused: "settled", settlement };
		}
		const record = Array.isArray(reply) && typeof reply[1] === "string" ? residentMessageOf(reply[1]) : null;
		if (RESIDENT_MESSAGE_RESULTS.includes(word)) return record && !record.newer ? { ok: true, result: word, record } : { refused: "state-invalid" };
		// Issue #1266: 'over', a refusal past its sender's hour, kept nowhere and audited by no row of its own.
		if (RESIDENT_MESSAGE_REFUSALS.includes(word)) return record && !record.newer ? { refused: word, record } : { refused: word, ...(Array.isArray(reply) && reply[2] === "over" ? { over: true } : {}) };
		return { error: "state-invalid" };
	};
	/** A resident's lease, `{ key, value }`, when `fence` is that resident's own, else null. */
	const leaseOf = (name, fence) => {
		const f = fenceOf(fence);
		return f !== null && f.key === residentLeaseKey(name) ? f : null;
	};
	const hostOk = (host) => typeof host === "string" && WORKER_NAME_RE.test(host);
	/** An outbox entry's id where one is given (issue #1266), or null for a write no outbox asked for. */
	const outboxOk = (outbox) => outbox === null || (typeof outbox === "string" && RESIDENT_OUTBOX_ID_RE.test(outbox));
	/** A resident's new record, from its fields: the text judged, and kept only where it passed. */
	const residentRecord = ({ id, to, from, replyTo, at, text, host }) => {
		const judged = residentMessageText(text);
		const kept = judged.refusal ? "" : judged.text;
		return { judged, record: { v: RESIDENT_MESSAGE_VERSION, id, to, from: { kind: "resident", name: from }, replyTo, at, state: "queued", text: kept, digest: sha256(kept), host } };
	};
	/** The records `ids` name, read in one `MGET`: each as `residentMessageOf` reads it, and how many it could not. */
	const records = async (ids) => {
		if (ids.length === 0) return { list: [], unreadable: 0 };
		const raws = await redis.mget(...ids.map((id) => residentMessageKey(id)));
		const list = [];
		let unreadable = 0;
		for (const raw of raws) {
			if (raw === null) continue; // expired with its key, or trimmed: a gone record is no fault
			const record = residentMessageOf(raw);
			if (record === null || record.newer) unreadable++;
			else list.push(record);
		}
		return { list, unreadable };
	};
	const threadIds = async (name, newestFirst, limit) => (await (newestFirst ? redis.zrevrange(residentMessagesOrderKey(name), 0, limit - 1) : redis.zrange(residentMessagesOrderKey(name), 0, limit - 1))).filter((id) => ID_RE.test(id));
	const readAt = (at) => (at === undefined ? clock() : instant(at) ? at : null);

	return {
		/** A person's message to `to`: `by` the console session's name, `replyTo` a message on `to`'s thread or null. */
		push: ({ to, by, text, replyTo = null } = {}) => safe(async () => {
			if (residentNameProblem(to) !== null || typeof by !== "string" || !TOKEN_NAME_RE.test(by) || !(replyTo === null || (typeof replyTo === "string" && ID_RE.test(replyTo)))) return { refused: "invalid" };
			const judged = residentMessageText(text);
			if (judged.refusal) return { refused: judged.refusal };
			const at = clock();
			const id = freshId();
			if (at === null || id === null) return { refused: "invalid" };
			const record = { v: RESIDENT_MESSAGE_VERSION, id, to, from: { kind: "person", by }, replyTo, at, state: "queued", text: judged.text, digest: sha256(judged.text) };
			return answer(await run("push", [residentMessageKey(id), residentMessageKey(id)], { record }, at));
		}),

		/** A person's open message withdrawn: `{ ok, result: "withdrawn", record, delivered }`, `delivered` whether it had reached its `/inbox`. */
		withdraw: ({ id } = {}) => safe(async () => {
			if (typeof id !== "string" || !ID_RE.test(id)) return { refused: "invalid" };
			const at = clock();
			if (at === null) return { refused: "invalid" };
			const reply = await run("withdraw", [residentMessageKey(id), residentMessageKey(id)], {}, at);
			const out = answer(reply);
			return out.ok ? { ...out, delivered: reply[2] === "1" } : out;
		}),

		/**
		 * A queued message to `name` delivered as its inbox file `seq`, behind `name`'s lease, by its worker `host`. It needs
		 * `declared`, the caller's reading of the triggers file now: for a resident's message, both entries still name the
		 * pair; for a person's (issue #1266), `name`'s entry still says `messages.people`. Without it the message is refused
		 * `not-declared` and never delivered: a resident's is kept on its sender's thread alone, a person's on `name`'s.
		 */
		deliver: ({ name, id, seq, host, declared = false, fence = null } = {}) => safe(async () => {
			if (residentNameProblem(name) !== null || typeof id !== "string" || !ID_RE.test(id) || !Number.isSafeInteger(seq) || seq < 1 || seq > SEQ_MAX || !hostOk(host)) return { refused: "invalid" };
			const lease = leaseOf(name, fence);
			if (lease === null) return { refused: "fenced" };
			const at = clock();
			if (at === null) return { refused: "invalid" };
			return answer(await run("deliver", [residentMessageKey(id), lease.key], { lease: lease.value, name, seq, host, declared: declared === true }, at));
		}),

		/**
		 * `name`'s one answer to the message `replyTo`, behind its lease: `{ ok, result: "answered", record, original }`. An
		 * answer to a resident needs `declared`, as `deliver` does. A refusal after the original was found (its text,
		 * already answered, no longer open, expired, an undeclared pair, the hourly caps) is recorded on `name`'s thread and
		 * answered with that record, while `name` is inside its hour's count; past it, with its word alone.
		 */
		reply: ({ name, replyTo, text, host, declared = false, fence = null, outbox = null } = {}) => safe(async () => {
			if (residentNameProblem(name) !== null || typeof replyTo !== "string" || !ID_RE.test(replyTo) || !hostOk(host) || !outboxOk(outbox)) return { refused: "invalid" };
			const lease = leaseOf(name, fence);
			if (lease === null) return { refused: "fenced" };
			const at = clock();
			const id = freshId();
			if (at === null || id === null) return { refused: "invalid" };
			const { judged, record } = residentRecord({ id, to: null, from: name, replyTo, at, text, host });
			const reply = await run("reply", [residentMessageKey(replyTo), lease.key], { lease: lease.value, name, record, refuse: judged.refusal ?? null, host, declared: declared === true, hour: residentMessagesHour(at), ...(outbox !== null ? { outbox } : {}) }, at);
			const out = answer(reply);
			if (!out.ok) return out;
			const original = residentMessageOf(reply[2]);
			return original && !original.newer ? { ...out, original } : { refused: "state-invalid" };
		}),

		/**
		 * `from`'s message to the resident `to`, behind `from`'s lease. `declared` is the caller's reading of the triggers
		 * file, both entries naming the pair; this store reads no file. A refusal past the fence (its text, an undeclared
		 * pair, the hourly caps) counts toward `from`'s hour and is recorded on `from`'s thread and answered with that
		 * record; once `from` is past its hour's count, it is answered with its word alone and kept nowhere, so the caller
		 * audits it from the word. `outbox` (issue #1266), the outbox entry's own id, is settled in the same script; one
		 * settled already answers `{ refused: "settled", settlement }` and writes nothing. `reply` and `refuse` take it too.
		 */
		send: ({ from, to, text, declared = false, host, fence = null, outbox = null } = {}) => safe(async () => {
			if (residentNameProblem(from) !== null || residentNameProblem(to) !== null || !hostOk(host) || !outboxOk(outbox)) return { refused: "invalid" };
			const lease = leaseOf(from, fence);
			if (lease === null) return { refused: "fenced" };
			const at = clock();
			const id = freshId();
			if (at === null || id === null) return { refused: "invalid" };
			const { judged, record } = residentRecord({ id, to, from, replyTo: null, at, text, host });
			// A resident never declares itself: the loader refuses its own name in `to` and `from`.
			return answer(await run("send", [residentMessageKey(id), lease.key], { lease: lease.value, record, declared: declared === true && from !== to, refuse: judged.refusal ?? null, hour: residentMessagesHour(at), ...(outbox !== null ? { outbox } : {}) }, at));
		}),

		/**
		 * An outbox entry `from`'s worker refused (`reason`, one of `RESIDENT_MESSAGE_RECORD_REASONS`), recorded on `from`'s
		 * thread where it names its recipient: `to` a resident, or `replyTo` a message addressed to `from`, whose sender it
		 * is. `text` is kept where it passes the text's rules. Behind `from`'s lease, and counted toward `from`'s hour as a
		 * refused send is. `{ ok, result: "recorded", record }`, `{ refused: "unknown" }` where no recipient could be named,
		 * or `{ refused: "rate" }`, kept nowhere, once `from` is past its hour's count.
		 */
		refuse: ({ from, to = null, replyTo = null, reason, text = "", host, fence = null, outbox = null } = {}) => safe(async () => {
			if (residentNameProblem(from) !== null || !(to === null || residentNameProblem(to) === null) || !(replyTo === null || (typeof replyTo === "string" && ID_RE.test(replyTo))) || (to === null && replyTo === null) || !RESIDENT_MESSAGE_RECORD_REASONS.includes(reason) || !hostOk(host) || !outboxOk(outbox)) return { refused: "invalid" };
			const lease = leaseOf(from, fence);
			if (lease === null) return { refused: "fenced" };
			const at = clock();
			const id = freshId();
			if (at === null || id === null) return { refused: "invalid" };
			const { record } = residentRecord({ id, to, from, replyTo, at, text, host });
			return answer(await run("refuse", [residentMessageKey(id), lease.key], { lease: lease.value, record: { ...record, state: "refused", reason }, hour: residentMessagesHour(at), ...(outbox !== null ? { outbox } : {}) }, at));
		}),

		/**
		 * Issue #1266: an outbox entry of `name`'s refused for `reason` (a closed word) before any recipient could be named
		 * (a kind this worker does not build, a shape that names nobody), settled alone behind `name`'s lease, so the next
		 * read of the same file skips it. `{ ok: true, settlement }`, or `{ refused: "settled", settlement }` for one
		 * settled already.
		 */
		settleOutbox: ({ name, outbox, reason, fence = null } = {}) => safe(async () => {
			if (residentNameProblem(name) !== null || typeof outbox !== "string" || !RESIDENT_OUTBOX_ID_RE.test(outbox) || typeof reason !== "string" || reason.length > 64 || !WORD_RE.test(reason)) return { refused: "invalid" };
			const lease = leaseOf(name, fence);
			if (lease === null) return { refused: "fenced" };
			const at = clock();
			if (at === null) return { refused: "invalid" };
			const reply = await run("settle", [residentOutboxKey(name), lease.key], { lease: lease.value, name, outbox, reason, hour: residentMessagesHour(at) }, at);
			if (Array.isArray(reply) && reply[0] === "recorded") return { ok: true, settlement: { state: "refused", reason }, ...(reply[2] === "over" ? { over: true } : {}) };
			return answer(reply);
		}),

		/**
		 * Issue #1266: `name`'s settlements of every id but `keep` (the ids its outbox lists now) dropped, behind its lease:
		 * an id the file no longer lists is never read again, so its settlement has nothing left to guard. `{ ok, pruned }`.
		 */
		pruneOutbox: ({ name, keep = [], fence = null } = {}) => safe(async () => {
			if (residentNameProblem(name) !== null || !Array.isArray(keep) || keep.length > RESIDENT_OUTBOX_ENTRIES_MAX || keep.some((id) => typeof id !== "string" || !RESIDENT_OUTBOX_ID_RE.test(id))) return { refused: "invalid" };
			const lease = leaseOf(name, fence);
			if (lease === null) return { refused: "fenced" };
			const at = clock();
			if (at === null) return { refused: "invalid" };
			const reply = await run("prune", [residentOutboxKey(name), lease.key], { lease: lease.value, name, keep }, at);
			if (Array.isArray(reply) && reply[0] === "recorded") return { ok: true, pruned: Number(reply[1]) || 0 };
			return answer(reply);
		}),

		/**
		 * Issue #1263: an outbox `read` entry of `name`'s taken behind its lease. With no `refuse`, the read is counted in
		 * `name`'s UTC hour (`resident:reads:<name>:<hour>`) and left unsettled for `settleRead`, once its file is written:
		 * `{ ok, result: "counted", count }`. With `refuse` (a closed word its worker judged before any forge call), the entry
		 * is settled refused and counted the same: `{ ok, result: "recorded" }`. Past the hour's `RESIDENT_READS_HOUR_MAX`
		 * either is settled refused (a read as `rate`, a refusal with its own word) and counted no more: `{ refused: <word>,
		 * over: true }`. One settled already answers `{ refused: "settled", settlement }` and writes nothing.
		 */
		takeRead: ({ name, outbox, refuse = null, fence = null } = {}) => safe(async () => {
			if (residentNameProblem(name) !== null || typeof outbox !== "string" || !RESIDENT_OUTBOX_ID_RE.test(outbox) || !(refuse === null || (typeof refuse === "string" && refuse.length <= 64 && WORD_RE.test(refuse)))) return { refused: "invalid" };
			const lease = leaseOf(name, fence);
			if (lease === null) return { refused: "fenced" };
			const at = clock();
			if (at === null) return { refused: "invalid" };
			const reply = await run("read-take", [residentReadsKey(name, at), lease.key], { lease: lease.value, name, outbox, hour: residentMessagesHour(at), ...(refuse !== null ? { refuse } : {}) }, at);
			const word = Array.isArray(reply) ? reply[0] : null;
			if (word === "counted") return { ok: true, result: "counted", count: Number(reply[1]) || 0 };
			if (word === "recorded") return { ok: true, result: "recorded" };
			if (Array.isArray(reply) && reply[2] === "over" && typeof word === "string" && WORD_RE.test(word)) return { refused: word, over: true };
			return answer(reply);
		}),

		/**
		 * Issue #1263: an outbox `read` entry of `name`'s settled behind its lease once its answer file is written: `state`
		 * `read`, or `refused` with `reason` (a closed word). Counted toward nothing: `takeRead` counted it. `{ ok: true }`,
		 * or `{ refused: "settled", settlement }` for one settled already.
		 */
		settleRead: ({ name, outbox, state, reason = null, fence = null } = {}) => safe(async () => {
			if (residentNameProblem(name) !== null || typeof outbox !== "string" || !RESIDENT_OUTBOX_ID_RE.test(outbox) || !(state === "read" || (state === "refused" && typeof reason === "string" && reason.length <= 64 && WORD_RE.test(reason)))) return { refused: "invalid" };
			const lease = leaseOf(name, fence);
			if (lease === null) return { refused: "fenced" };
			const at = clock();
			if (at === null) return { refused: "invalid" };
			const reply = await run("read-settle", [residentOutboxKey(name), lease.key], { lease: lease.value, name, outbox, state, ...(reason !== null ? { reason } : {}) }, at);
			if (Array.isArray(reply) && reply[0] === "recorded") return { ok: true };
			return answer(reply);
		}),

		/** Issue #1266: `name`'s outbox settlements, `{ ok, settlements }`, id -> settlement; one that does not read is left out. */
		outboxSettlements: (name) => safe(async () => {
			if (residentNameProblem(name) !== null) return { refused: "invalid" };
			const raw = (await redis.hgetall(residentOutboxKey(name))) ?? {};
			const settlements = {};
			for (const [id, value] of Object.entries(raw)) {
				const settlement = RESIDENT_OUTBOX_ID_RE.test(id) ? residentOutboxSettlementOf(value) : null;
				if (settlement !== null) settlements[id] = settlement;
			}
			return { ok: true, settlements };
		}),

		/** One record by its id: `{ ok, record }`, `record` null where there is none, or `{ refused: "newer" }`. */
		read: (id) => safe(async () => {
			if (typeof id !== "string" || !ID_RE.test(id)) return { refused: "invalid" };
			const raw = await redis.get(residentMessageKey(id));
			if (raw === null) return { ok: true, record: null };
			const record = residentMessageOf(raw);
			if (record === null) return { refused: "state-invalid" };
			return record.newer ? { refused: "newer" } : { ok: true, record };
		}),

		/**
		 * `name`'s thread for the console, newest first, at most `limit` (1 to 200) records as read at `now`
		 * (`residentMessageView`), and how many it could not read: `{ ok, records, unreadable }`.
		 */
		thread: (name, { limit = 50, now: at } = {}) => safe(async () => {
			const when = readAt(at);
			if (residentNameProblem(name) !== null || !Number.isSafeInteger(limit) || limit < 1 || limit > RESIDENT_MESSAGES_KEPT || when === null) return { refused: "invalid" };
			const { list, unreadable } = await records(await threadIds(name, true, limit));
			return { ok: true, records: list.map((r) => residentMessageView(r, when)), unreadable };
		}),

		/** The messages from people open for `name` at `now`, oldest first: what its worker owes it, and what the cap counts. */
		openFromPeople: (name, { now: at } = {}) => safe(async () => {
			const when = readAt(at);
			if (residentNameProblem(name) !== null || when === null) return { refused: "invalid" };
			const { list, unreadable } = await records(await threadIds(name, false, RESIDENT_MESSAGES_KEPT));
			return { ok: true, records: list.filter((r) => r.from.kind === "person" && r.to === name && (r.state === "queued" || r.state === "delivered") && !residentMessageExpired(r, when)), unreadable };
		}),

		/**
		 * Issue #1266: every record on `name`'s thread addressed to it, oldest first, as read at `now`, at most
		 * `RESIDENT_MESSAGES_READ_MAX`: `{ ok, records, unreadable, complete }`, `complete` false where the thread held more,
		 * so a caller that removes what no record owns removes nothing after such a read.
		 */
		addressed: (name, { now: at } = {}) => safe(async () => {
			const when = readAt(at);
			if (residentNameProblem(name) !== null || when === null) return { refused: "invalid" };
			const raw = await redis.zrange(residentMessagesOrderKey(name), 0, RESIDENT_MESSAGES_READ_MAX);
			const complete = raw.length <= RESIDENT_MESSAGES_READ_MAX;
			const taken = raw.slice(0, RESIDENT_MESSAGES_READ_MAX);
			const ids = taken.filter((id) => ID_RE.test(id));
			const { list, unreadable } = await records(ids);
			// A member that is no id is a record this read could not name: counted, so nothing is removed on its account.
			return { ok: true, records: list.filter((r) => r.to === name).map((r) => residentMessageView(r, when)), unreadable: unreadable + taken.length - ids.length, complete };
		}),

		/** The messages to `name` still `queued` at `now`, oldest first: what its worker delivers next. */
		queued: (name, { now: at } = {}) => safe(async () => {
			const when = readAt(at);
			if (residentNameProblem(name) !== null || when === null) return { refused: "invalid" };
			const { list, unreadable } = await records(await threadIds(name, false, RESIDENT_MESSAGES_KEPT));
			return { ok: true, records: list.filter((r) => r.to === name && r.state === "queued" && !residentMessageExpired(r, when)), unreadable };
		}),

		/** `name`'s thread counter, 0 where it has none: `{ ok, version }`. */
		version: (name) => safe(async () => {
			if (residentNameProblem(name) !== null) return { refused: "invalid" };
			const raw = await redis.get(residentMessagesVersionKey(name));
			const version = raw === null || raw === undefined ? 0 : Number(raw);
			return Number.isSafeInteger(version) && version >= 0 ? { ok: true, version } : { refused: "state-invalid" };
		}),
	};
}
