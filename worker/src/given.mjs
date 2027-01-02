/**
 * What a person gave pi (issue #1895, `DES-GIVEN-THINGS`, `INT-GIVEN-THINGS`): the record of each thing, and the way its files take from a console to
 * the disk of a machine. A leaf the console and the worker both read: no forge client, no file system. The disk is given-files.mjs'.
 *
 *   given:of:<subject>    HASH    thing id -> that thing, JSON `{ v: 1, id, at, by, from, text, files, runs, reads }`
 *   given:f:<file>        HASH    one file: `state` (sending, kept, refused), `host`, `by`, `at`, `shown`, `size`, `pieces`, `sent`, `taken`, then
 *                                 `name`, `sha256`, `type` and `store` (the id of the one it stands on) once it is kept, `why` where it is refused, and `of` once a thing has it
 *   given:p:<file>:<n>    STRING  a piece on its way, gone as soon as the machine wrote it
 *   given:in              HASH    file -> its bytes that are on their way
 *   given:look:<host>     SET     the files that machine has something to do for
 *   given:gone:<host>     SET     the files it is to delete
 *   given:store:<host>    STRING  the store that machine has, its id and how many files it kept, `<id> <n>`, which its `.store` says too
 *   given:by:<person>     SET     the files that person sent and gave to nothing yet, at most `GIVEN_LOOSE_MAX`
 *   given:all             SET     every subject that was given something, so that what it has can live as long as its task's record (`tend`)
 *
 * ON DISK, AND NOT HERE (the owner's decision of 1 January). Valkey holds all it has in memory. So a file passes through in pieces of 1 MB, each
 * deleted once it is written, and all that is on its way together is at most `GIVEN_TRANSIT_MAX`: a console that is ahead of the disk waits.
 *
 * A THING IS WHOLE OR NOT THERE. Its files are on the disk before it is written, each held to the digest of what the machine wrote, so no run starts
 * on half of one. What was sent and never given to anything goes within the hour.
 *
 * WHO MAY SEE ONE: an operator, and pi in the runs of what it was given to. Everybody else reads how many there are.
 */
import { randomBytes } from "node:crypto";
import { ARTIFACT_NAME_RE, ARTIFACT_TYPES } from "./artifacts-record.mjs";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { GIVEN_SOMEBODY, GIVEN_TEXT_MAX, givenFromOf, givenShownName } from "./given-text.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";
import { WORK_ITEM_RE } from "./work-record.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const GIVEN_PREFIX = "given:";
export const GIVEN_VERSION = 1;
/** One file, and the files of one thing together: what one file and one run may keep by default (`PI_ARTIFACTS_MAX_FILE_MB`, `PI_ARTIFACTS_MAX_RUN_MB`). */
export const GIVEN_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const GIVEN_THING_MAX_BYTES = 25 * 1024 * 1024;
export const GIVEN_FILES_MAX = 10;
/** All a subject was given together, since each of its runs gets all of it: two full things, and 40 in number. */
export const GIVEN_SUBJECT_MAX_BYTES = 2 * GIVEN_THING_MAX_BYTES;
export const GIVEN_THINGS_MAX = 40;
export const GIVEN_PIECE_BYTES = 1024 * 1024;
/** What may be on its way at once, over all consoles. */
export const GIVEN_TRANSIT_MAX = 50 * 1024 * 1024;
/** How long a piece waits for its machine, and a file for the thing it belongs to. Both are under the hour the issue allows. */
export const GIVEN_PIECE_MS = 15 * 60_000;
export const GIVEN_LOOSE_MS = 45 * 60_000;
/** The most files one person may have that belong to nothing yet: two full boxes. */
export const GIVEN_LOOSE_MAX = 2 * GIVEN_FILES_MAX;
/** How many of the runs that read a thing are named; `reads` counts them all. */
export const GIVEN_RUNS_MAX = 20;
/** Why a machine did not keep a file it was sent: closed words, each with a sentence in the console. */
export const GIVEN_FILE_WHYS = Object.freeze(["disk-full", "disk", "interrupted", "picture", "secret", "off"]);

const ID_RE = /^[a-f0-9]{32}$/;
const DIGEST_RE = /^[a-f0-9]{64}$/;
const RUN_RE = /^[A-Za-z0-9._:-]{1,200}$/;
export const isGivenId = (v) => typeof v === "string" && ID_RE.test(v);
/** Whether `v` names what can be given something: a task, by its item. */
export const isGivenSubject = (v) => typeof v === "string" && WORK_ITEM_RE.test(v);
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const whole = (v, max) => Number.isSafeInteger(v) && v >= 0 && v <= max;

export const givenKey = (subject, prefix = GIVEN_PREFIX) => `${prefix}of:${subject}`;
export const givenFileKey = (id, prefix = GIVEN_PREFIX) => `${prefix}f:${id}`;
export const givenPieceKey = (id, n, prefix = GIVEN_PREFIX) => `${prefix}p:${id}:${n}`;
export const givenLookKey = (host, prefix = GIVEN_PREFIX) => `${prefix}look:${host}`;
export const givenGoneKey = (host, prefix = GIVEN_PREFIX) => `${prefix}gone:${host}`;
export const givenStoreKey = (host, prefix = GIVEN_PREFIX) => `${prefix}store:${host}`;
const transitKey = (prefix) => `${prefix}in`;
const looseKey = (by, prefix) => `${prefix}by:${by}`;
const allKey = (prefix) => `${prefix}all`;
export const givenPieces = (size) => Math.max(1, Math.ceil(size / GIVEN_PIECE_BYTES));

/** One file of a thing REBUILT from its closed fields, or null. */
function fileOf(f) {
	if (!isObject(f) || !isGivenId(f.id) || typeof f.name !== "string" || !ARTIFACT_NAME_RE.test(f.name) || typeof f.shown !== "string" || f.shown !== givenShownName(f.shown)) return null;
	if (!whole(f.size, GIVEN_FILE_MAX_BYTES) || !DIGEST_RE.test(f.sha256 ?? "") || !ARTIFACT_TYPES.includes(f.type) || !WORKER_NAME_RE.test(f.host ?? "")) return null;
	return { id: f.id, name: f.name, shown: f.shown, size: f.size, sha256: f.sha256, type: f.type, host: f.host, ...(isGivenId(f.store) && { store: f.store }) };
}

/** A thing REBUILT from what is stored, `{ newer: true }` for one a later release wrote, or null for anything else. */
export function givenThingOf(raw) {
	let t;
	try { t = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { return null; }
	if (!isObject(t)) return null;
	if (Number.isSafeInteger(t.v) && t.v > GIVEN_VERSION) return { newer: true };
	if (t.v !== GIVEN_VERSION || !isGivenId(t.id) || !Number.isSafeInteger(t.at) || t.at <= 0 || !TOKEN_NAME_RE.test(t.by ?? "")) return null;
	if (t.text !== null && (typeof t.text !== "string" || t.text === "" || [...t.text].length > GIVEN_TEXT_MAX)) return null;
	// Lua writes an empty list as an empty object.
	const list = (v) => (Array.isArray(v) ? v : isObject(v) && Object.keys(v).length === 0 ? [] : null);
	const files = list(t.files)?.map(fileOf) ?? [null];
	const runs = list(t.runs) ?? [null];
	if (files.length > GIVEN_FILES_MAX || files.includes(null) || (files.length === 0 && t.text === null)) return null;
	if (runs.length > GIVEN_RUNS_MAX || !runs.every((run) => typeof run === "string" && RUN_RE.test(run)) || !whole(t.reads, Number.MAX_SAFE_INTEGER)) return null;
	// Null is the one who added it, and nobody else ever is: a name that does not read as one is somebody all the same.
	if (t.from !== null && (typeof t.from !== "string" || t.from === "")) return null;
	const from = t.from === null ? null : givenFromOf(t.from).from ?? GIVEN_SOMEBODY;
	return { id: t.id, at: t.at, by: t.by, from, text: t.text, files, runs, reads: t.reads };
}

/** The bytes of a thing's files. */
export const givenBytes = (files) => files.reduce((sum, f) => sum + f.size, 0);

// KEYS: the file, what its sender has that belongs to nothing, its machine's look. ARGV: host, by, at, shown, size, pieces, how long it stays, its id, the
// file prefix, the most such files, and "" or what a pasted text is to be cleaned by (`words`, `whole`).
const BEGIN_SCRIPT = `-- given-begin
local loose = 0
for _, id in ipairs(redis.call('SMEMBERS', KEYS[2])) do
  local f = redis.call('HMGET', ARGV[9] .. id, 'state', 'of')
  if not f[1] or f[2] or f[1] == 'refused' then redis.call('SREM', KEYS[2], id) else loose = loose + 1 end
end
if loose >= tonumber(ARGV[10]) then return 'many' end
redis.call('SADD', KEYS[2], ARGV[8])
redis.call('PEXPIRE', KEYS[2], 86400000)
if ARGV[11] ~= '' then redis.call('HSET', KEYS[1], 'paste', ARGV[11]) end
redis.call('HSET', KEYS[1], 'state', 'sending', 'host', ARGV[1], 'by', ARGV[2], 'at', ARGV[3], 'shown', ARGV[4], 'size', ARGV[5], 'pieces', ARGV[6], 'sent', '0', 'taken', '0')
redis.call('PEXPIRE', KEYS[1], ARGV[7])
redis.call('SADD', KEYS[3], ARGV[8])
redis.call('PEXPIRE', KEYS[3], 86400000)
return 'ok'`;

// KEYS: the file, what is on its way, the piece. ARGV: its place, its bytes, the most on its way, how long it waits, the file's id, the file prefix, how long the file stays, who sends it.
// A place that was sent before answers ok and writes nothing, so a console that did not hear the first answer may send it again. A file counts while
// its newest piece is there, since pieces lapse before their file does: a machine that went off must not keep everybody waiting.
const PIECE_SCRIPT = `-- given-piece
local f = redis.call('HMGET', KEYS[1], 'state', 'sent', 'pieces', 'size', 'by')
if not f[1] then return 'gone' end
if f[5] ~= ARGV[8] then return 'gone' end
if f[1] ~= 'sending' then return f[1] end
local n, sent, pieces = tonumber(ARGV[1]), tonumber(f[2]), tonumber(f[3])
if n < sent then return 'ok' end
if n ~= sent or n >= pieces then return 'order' end
local size = #ARGV[2]
local want = ${GIVEN_PIECE_BYTES}
if n == pieces - 1 then want = tonumber(f[4]) - n * ${GIVEN_PIECE_BYTES} end
if size ~= want then return 'size' end
local sum = size
local way = redis.call('HGETALL', KEYS[2])
for i = 1, #way, 2 do
  local last = redis.call('HGET', ARGV[6] .. way[i], 'sent')
  if last and redis.call('EXISTS', ARGV[9] .. way[i] .. ':' .. (tonumber(last) - 1)) == 1 then sum = sum + (tonumber(way[i + 1]) or 0) else redis.call('HDEL', KEYS[2], way[i]) end
end
if sum > tonumber(ARGV[3]) then return 'wait' end
redis.call('SET', KEYS[3], ARGV[2], 'PX', ARGV[4])
redis.call('HINCRBY', KEYS[2], ARGV[5], size)
redis.call('HINCRBY', KEYS[1], 'sent', 1)
redis.call('PEXPIRE', KEYS[1], ARGV[7])
redis.call('PEXPIRE', KEYS[2], 86400000)
return 'ok'`;

// KEYS: the file, what is on its way, the piece. ARGV: its place, its bytes, the file's id. The machine wrote it.
const TOOK_SCRIPT = `-- given-took
if redis.call('HGET', KEYS[1], 'taken') ~= ARGV[1] then return 0 end
redis.call('DEL', KEYS[3])
redis.call('HINCRBY', KEYS[1], 'taken', 1)
if redis.call('HINCRBY', KEYS[2], ARGV[3], -tonumber(ARGV[2])) <= 0 then redis.call('HDEL', KEYS[2], ARGV[3]) end
return 1`;

// What of a file is still on its way goes with it.
const PIECES_GO = `local function pieces(file, prefix)
  local f = redis.call('HMGET', file, 'taken', 'sent')
  for n = tonumber(f[1] or 0) or 0, (tonumber(f[2] or 0) or 0) - 1 do redis.call('DEL', prefix .. n) end
end`;

// KEYS: the file, what is on its way, its machine's look. ARGV: its id, how long it stays, the prefix of its pieces, then the fields to write. Only while it is being sent.
const SETTLE_SCRIPT = `-- given-settle
${PIECES_GO}
redis.call('SREM', KEYS[3], ARGV[1])
redis.call('HDEL', KEYS[2], ARGV[1])
if redis.call('HGET', KEYS[1], 'state') ~= 'sending' then return 0 end
pieces(KEYS[1], ARGV[3])
for i = 4, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`;

// KEYS: the file, what is on its way, its machine's look, what that machine deletes, what its sender has. ARGV: its id, who asks, the prefix of its pieces. Judged and done in one
// step: a file that a thing took a moment before stays.
const DROP_SCRIPT = `-- given-drop
${PIECES_GO}
local f = redis.call('HMGET', KEYS[1], 'state', 'by', 'of')
if not f[1] or f[2] ~= ARGV[2] or f[3] then return 0 end
pieces(KEYS[1], ARGV[3])
redis.call('DEL', KEYS[1])
redis.call('HDEL', KEYS[2], ARGV[1])
redis.call('SREM', KEYS[3], ARGV[1])
redis.call('SREM', KEYS[5], ARGV[1])
redis.call('SADD', KEYS[4], ARGV[1])
redis.call('PEXPIRE', KEYS[4], ${WORK_KEPT_MS})
return 1`;

// KEYS: a pull request's things, its issue's, every subject. ARGV: the issue, the pull request, how long they stay, the file prefix. What the pull request was given is its issue's
// once the two are one task. Done again it changes nothing. It may take the issue past its most, which then takes nothing more: what a person gave is never left behind.
const JOIN_SCRIPT = `-- given-join
local all = redis.call('HGETALL', KEYS[1])
if #all == 0 then return 0 end
for i = 1, #all, 2 do
  redis.call('HSETNX', KEYS[2], all[i], all[i + 1])
  local ok, t = pcall(cjson.decode, all[i + 1])
  if ok and type(t) == 'table' and type(t.files) == 'table' then
    for _, f in ipairs(t.files) do if type(f.id) == 'string' and redis.call('EXISTS', ARGV[4] .. f.id) == 1 then redis.call('HSET', ARGV[4] .. f.id, 'of', ARGV[1]); redis.call('PEXPIRE', ARGV[4] .. f.id, ARGV[3]) end end
  end
end
redis.call('PEXPIRE', KEYS[2], ARGV[3])
redis.call('DEL', KEYS[1])
redis.call('SREM', KEYS[3], ARGV[2])
redis.call('SADD', KEYS[3], ARGV[1])
return #all / 2`;

// KEYS: the subject, every subject, what its giver has that belongs to nothing, then its files. ARGV: the thing without its files, how long it stays, the most things, the most bytes of all, of one thing, the subject, who gives it, the file prefix.
// The files of the other things live on with these. The files are taken from what their machine said of each, and never from who gives them.
const GIVE_SCRIPT = `-- given-give
local thing = cjson.decode(ARGV[1])
local had = redis.call('HGET', KEYS[1], thing.id)
if had then return {'ok', had} end
local files, mine = {}, 0
for i = 4, #KEYS do
  local f = redis.call('HMGET', KEYS[i], 'state', 'name', 'shown', 'size', 'sha256', 'type', 'host', 'of', 'by', 'store')
  if f[1] ~= 'kept' or f[8] or f[9] ~= ARGV[7] then return {'file', tostring(i - 3)} end
  mine = mine + tonumber(f[4])
  files[#files + 1] = {id = string.sub(KEYS[i], -32), name = f[2], shown = f[3], size = tonumber(f[4]), sha256 = f[5], type = f[6], host = f[7], store = f[10] or nil}
end
if mine > tonumber(ARGV[5]) then return {'thing-full'} end
local sum, count = mine, 0
for _, raw in ipairs(redis.call('HVALS', KEYS[1])) do
  count = count + 1
  local ok, t = pcall(cjson.decode, raw)
  if ok and type(t) == 'table' and type(t.files) == 'table' then for _, f in ipairs(t.files) do sum = sum + (tonumber(f.size) or 0) end end
end
if count >= tonumber(ARGV[3]) then return {'many'} end
if sum > tonumber(ARGV[4]) then return {'full'} end
thing.files = files
local out = cjson.encode(thing)
redis.call('HSET', KEYS[1], thing.id, out)
redis.call('PEXPIRE', KEYS[1], ARGV[2])
redis.call('SADD', KEYS[2], ARGV[6])
for i = 4, #KEYS do redis.call('HSET', KEYS[i], 'of', ARGV[6]); redis.call('SREM', KEYS[3], string.sub(KEYS[i], -32)) end
for _, raw in ipairs(redis.call('HVALS', KEYS[1])) do
  local ok, t = pcall(cjson.decode, raw)
  if ok and type(t) == 'table' and type(t.files) == 'table' then for _, f in ipairs(t.files) do if type(f.id) == 'string' then redis.call('PEXPIRE', ARGV[8] .. f.id, ARGV[2]) end end end
end
return {'ok', out}`;

// KEYS: the subject. ARGV: how long it stays, the file prefix, the run ("" for none), the most runs named, then the things that run reads. Never shortens a life.
const HOLD_SCRIPT = `-- given-hold
local function longer(key) if redis.call('PTTL', key) < tonumber(ARGV[1]) and redis.call('EXISTS', key) == 1 then redis.call('PEXPIRE', key, ARGV[1]) end end
longer(KEYS[1])
local reads = {}
for i = 5, #ARGV do reads[ARGV[i]] = true end
local all = redis.call('HGETALL', KEYS[1])
for i = 1, #all, 2 do
  local ok, t = pcall(cjson.decode, all[i + 1])
  if ok and type(t) == 'table' and type(t.files) == 'table' then
    for _, f in ipairs(t.files) do if type(f.id) == 'string' then longer(ARGV[2] .. f.id) end end
    if t.v == ${GIVEN_VERSION} and reads[all[i]] and type(t.runs) == 'table' then
      local known = false
      for _, run in ipairs(t.runs) do if run == ARGV[3] then known = true end end
      if not known then
        t.runs[#t.runs + 1] = ARGV[3]
        if #t.runs > tonumber(ARGV[4]) then table.remove(t.runs, 1) end
        t.reads = (tonumber(t.reads) or 0) + 1
        redis.call('HSET', KEYS[1], all[i], cjson.encode(t))
      end
    end
  end
end
return 1`;

// KEYS: the subject. ARGV: the thing, the file prefix, the prefix of a machine's list of what goes. The thing goes now, and each machine is told.
const TAKE_AWAY_SCRIPT = `-- given-take-away
local raw = redis.call('HGET', KEYS[1], ARGV[1])
if not raw then return false end
redis.call('HDEL', KEYS[1], ARGV[1])
local ok, t = pcall(cjson.decode, raw)
if ok and type(t) == 'table' and type(t.files) == 'table' then
  for _, f in ipairs(t.files) do
    if type(f.id) == 'string' and type(f.host) == 'string' then
      redis.call('DEL', ARGV[2] .. f.id)
      redis.call('SADD', ARGV[3] .. f.host, f.id)
      redis.call('PEXPIRE', ARGV[3] .. f.host, ${WORK_KEPT_MS})
    end
  end
end
return raw`;

// KEYS: the subject. ARGV: a machine's old name, its new one, the file prefix.
const RENAME_SCRIPT = `-- given-rename
local all = redis.call('HGETALL', KEYS[1])
local moved = 0
for i = 1, #all, 2 do
  local ok, t = pcall(cjson.decode, all[i + 1])
  if ok and type(t) == 'table' and type(t.files) == 'table' then
    local here = false
    for _, f in ipairs(t.files) do
      if f.host == ARGV[1] then
        f.host = ARGV[2]
        here = true
        if redis.call('EXISTS', ARGV[3] .. f.id) == 1 then redis.call('HSET', ARGV[3] .. f.id, 'host', ARGV[2]) end
      end
    end
    if here then redis.call('HSET', KEYS[1], all[i], cjson.encode(t)); moved = moved + 1 end
  end
end
return moved`;

// KEYS: the subject, every subject. ARGV: the subject. Judged and done in one step: one that was given something a moment before stays.
const FORGET_SCRIPT = `-- given-forget
if redis.call('EXISTS', KEYS[1]) == 1 then return 0 end
return redis.call('SREM', KEYS[2], ARGV[1])`;

/** A machine took another name (machine-names.mjs): the files it keeps are found under the new one, also those on their way and in an open box. May run again. */
export async function moveGiven(redis, from, to, { prefix = GIVEN_PREFIX } = {}) {
	let moved = 0, at = "0";
	do {
		const [next, keys] = await redis.scan(at, "MATCH", `${prefix}f:*`, "COUNT", 500);
		for (const key of keys) await redis.eval("-- given-host\nif redis.call('HGET', KEYS[1], 'host') == ARGV[1] then redis.call('HSET', KEYS[1], 'host', ARGV[2]) end", 1, key, from, to);
		at = next;
	} while (at !== "0");
	// Its store is the one of before. What it began under the new name while that disk was away is none.
	if (await redis.exists(givenStoreKey(from, prefix)) === 1) await redis.rename(givenStoreKey(from, prefix), givenStoreKey(to, prefix));
	// What it still has to do under the old name, also where it did something under the new one already.
	for (const of of [givenLookKey, givenGoneKey]) if (await redis.exists(of(from, prefix)) === 1) { await redis.sunionstore(of(to, prefix), of(to, prefix), of(from, prefix)); await redis.pexpire(of(to, prefix), WORK_KEPT_MS); }
	for (const subject of await redis.smembers(allKey(prefix))) moved += Number(await redis.eval(RENAME_SCRIPT, 1, givenKey(subject, prefix), from, to, `${prefix}f:`));
	return moved;
}

const failed = (error) => ({ error: typeof error?.code === "string" ? error.code : "valkey" });

/**
 * The things over one Valkey client. Every answer is an object, `{ error }` where Valkey gave none.
 *   `begin({ shown, size, host, by, paste })`   a file is about to be sent to `host`: `{ file: { id, pieces } }`, or `{ refused: "many" }`. `paste` is a pasted text too long for a
 *                                        record, which its machine cleans as the console does a shorter one: "words", or "whole" to leave nothing out
 *   `piece({ id, n, data, by })`         its next piece: `{ state }`, "ok", "wait" (too much is on its way: send it again), or why not
 *   `fileState(id, by)`                  `{ file }` as the one who sent it reads it, null where it is gone
 *   `drop(id, by)`                       one that was sent and given to nothing goes
 *   `give({ subject, id, text, from, files, by })`  write a thing; `files` the ids of kept files. Given again under its `id` it is the same one.
 *   `listOf(subject)`                    `{ things, newer, own }`, the oldest first. A pull request that was joined to an issue (`aliasOf`) has the issue's, `own`
 *   `hold(subject, { run, read })`       keep them as long as their task's record, and say that `run` reads `read`
 *   `takeAway({ subject, id })`          `{ thing }`, null where it is not there
 *   `join(pullRequest, item)`            what the pull request was given is the issue's
 *   `filesOf(host)`                      every file somebody has on that machine, one in an open box and one of a newer release too: `{ files: [{ id, of }] }`, `of` the task or null
 *   `storeOf(host)`                      `{ store }`, `<id> <n>` of the store that machine has, null for none; `setStore(host, store, was)` says another, where it is still `was`: `{ set }`
 *   `storeOfFile(id)`                    `{ store }`, the id of the store that file stands on, null where nobody knows
 *   `tend(lifeOf)`                       what a task was given lives as long as its record: `lifeOf(subject)` says how long that is, in milliseconds
 * and for the machine that keeps the files: `waiting(host)`, `next(id)`, `took(id, n, bytes)`, `settle(id, host, fields)`, `going(host)`, `went(host, ids)`, `known(ids)`.
 */
export function makeGiven({ redis, now = Date.now, newId = () => randomBytes(16).toString("hex"), prefix = GIVEN_PREFIX, aliasOf = async () => null }) {
	const guarded = async (fn) => { try { return await fn(); } catch (error) { return failed(error); } };
	const fileKey = (id) => givenFileKey(id, prefix);
	const pieceOf = (id) => `${prefix}p:${id}:`;
	const join = (pullRequest, item) => redis.eval(JOIN_SCRIPT, 3, givenKey(pullRequest, prefix), givenKey(item, prefix), allKey(prefix), item, pullRequest, String(WORK_KEPT_MS), `${prefix}f:`);
	// A worker that stopped between the join of the two and the move of this: the next that asks moves it.
	const ownOf = async (subject) => {
		const own = (await aliasOf(subject)) ?? subject;
		if (own !== subject) await join(subject, own);
		return own;
	};
	const fileNow = async (id) => {
		const f = await redis.hgetall(fileKey(id));
		if (!f || f.state === undefined) return null;
		const n = (v) => Number(v);
		return { id, state: f.state, host: f.host, by: f.by, at: n(f.at), shown: f.shown, size: n(f.size), pieces: n(f.pieces), sent: n(f.sent), taken: n(f.taken), name: f.name ?? null, sha256: f.sha256 ?? null, type: f.type ?? null, paste: f.paste ?? null, writer: f.writer ?? null, left: f.left ?? null, why: GIVEN_FILE_WHYS.includes(f.why) ? f.why : null, of: f.of ?? null };
	};
	return {
		begin: ({ shown, size, host, by, paste = null }) => guarded(async () => {
			if (![null, "words", "whole"].includes(paste) || !whole(size, GIVEN_FILE_MAX_BYTES) || size === 0 || !WORKER_NAME_RE.test(host ?? "") || !TOKEN_NAME_RE.test(by ?? "")) return { error: "invalid" };
			const id = newId();
			const pieces = givenPieces(size);
			const said = await redis.eval(BEGIN_SCRIPT, 3, fileKey(id), looseKey(by, prefix), givenLookKey(host, prefix), host, by, String(now()), givenShownName(shown), String(size), String(pieces), String(GIVEN_LOOSE_MS), id, `${prefix}f:`, String(GIVEN_LOOSE_MAX), paste ?? "");
			return String(said) === "many" ? { refused: "many" } : { file: { id, pieces } };
		}),
		piece: ({ id, n, data, by }) => guarded(async () => {
			if (!isGivenId(id) || !whole(n, givenPieces(GIVEN_FILE_MAX_BYTES)) || !Buffer.isBuffer(data) || data.length > GIVEN_PIECE_BYTES) return { error: "invalid" };
			return { state: String(await redis.eval(PIECE_SCRIPT, 3, fileKey(id), transitKey(prefix), givenPieceKey(id, n, prefix), String(n), data, String(GIVEN_TRANSIT_MAX), String(GIVEN_PIECE_MS), id, `${prefix}f:`, String(GIVEN_LOOSE_MS), by ?? "", `${prefix}p:`)) };
		}),
		fileState: (id, by) => guarded(async () => {
			const file = isGivenId(id) ? await fileNow(id) : null;
			return { file: file?.by === by ? file : null };
		}),
		drop: (id, by) => guarded(async () => {
			const file = isGivenId(id) ? await fileNow(id) : null;
			if (file === null || file.by !== by || file.of !== null) return { dropped: false };
			return { dropped: Number(await redis.eval(DROP_SCRIPT, 5, fileKey(id), transitKey(prefix), givenLookKey(file.host, prefix), givenGoneKey(file.host, prefix), looseKey(by, prefix), id, by, pieceOf(id))) === 1 };
		}),
		give: ({ subject, id, text = null, from = null, files = [], by }) => guarded(async () => {
			const words = typeof text === "string" && text !== "" ? text : null;
			const writer = from === null || from === "" ? null : from;
			// Who it is from is written as it was shown, or not at all: made into nobody, somebody else's words would be the operator's own.
			if (writer !== null && givenFromOf(writer).from !== writer) return { error: "invalid" };
			const ids = Array.isArray(files) ? files : [];
			const bare = { v: GIVEN_VERSION, id, at: now(), by, from: writer, text: words, files: [], runs: [], reads: 0 };
			if (!isGivenSubject(subject) || !ids.every(isGivenId) || new Set(ids).size !== ids.length || ids.length > GIVEN_FILES_MAX) return { error: "invalid" };
			// Judged as a thing of words, so what is written is what a reader takes; its files are judged by their machine's own account of them.
			if (givenThingOf({ ...bare, text: words ?? "x" }) === null || (words === null && ids.length === 0)) return { error: "invalid" };
			const own = await ownOf(subject);
			const [said, more] = await redis.eval(GIVE_SCRIPT, 3 + ids.length, givenKey(own, prefix), allKey(prefix), looseKey(by, prefix), ...ids.map(fileKey), JSON.stringify(bare), String(WORK_KEPT_MS), String(GIVEN_THINGS_MAX), String(GIVEN_SUBJECT_MAX_BYTES), String(GIVEN_THING_MAX_BYTES), own, by, `${prefix}f:`);
			if (String(said) !== "ok") return { refused: String(said), ...(more !== undefined && { place: Number(more) }) };
			// Joined to its issue since it was asked: it goes along. Each of the two looks after it wrote, so one of them sees the other.
			await ownOf(own);
			return { thing: givenThingOf(String(more)) };
		}),
		listOf: (subject) => guarded(async () => {
			if (!isGivenSubject(subject)) return { things: [], newer: 0, own: null };
			const own = await ownOf(subject);
			const all = (await redis.hvals(givenKey(own, prefix))).map(givenThingOf).filter((t) => t !== null);
			return { things: all.filter((t) => t.newer !== true).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)), newer: all.filter((t) => t.newer === true).length, own };
		}),
		hold: (subject, { ms = WORK_KEPT_MS, run = null, read = [] } = {}) => guarded(async () => {
			if (!isGivenSubject(subject) || (run !== null && !RUN_RE.test(run)) || !read.every(isGivenId)) return { error: "invalid" };
			await redis.eval(HOLD_SCRIPT, 1, givenKey(await ownOf(subject), prefix), String(ms), `${prefix}f:`, run ?? "", String(GIVEN_RUNS_MAX), ...(run === null ? [] : read));
			return { held: true };
		}),
		takeAway: ({ subject, id }) => guarded(async () => {
			if (!isGivenSubject(subject) || !isGivenId(id)) return { error: "invalid" };
			const raw = await redis.eval(TAKE_AWAY_SCRIPT, 1, givenKey(await ownOf(subject), prefix), id, `${prefix}f:`, `${prefix}gone:`);
			return { thing: typeof raw === "string" ? givenThingOf(raw) : null };
		}),
		join: (pullRequest, item) => guarded(async () => (isGivenSubject(pullRequest) && isGivenSubject(item) && pullRequest !== item ? { moved: Number(await join(pullRequest, item)) } : { error: "invalid" })),
		tend: (lifeOf) => guarded(async () => {
			let longer = 0;
			for (const subject of await redis.smembers(allKey(prefix))) {
				const left = Number(await redis.pttl(givenKey(subject, prefix)));
				if (left < 0) { await redis.eval(FORGET_SCRIPT, 2, givenKey(subject, prefix), allKey(prefix), subject); continue; }
				const ms = await lifeOf(subject);
				if (!Number.isSafeInteger(ms) || ms <= left) continue;
				await redis.eval(HOLD_SCRIPT, 1, givenKey(subject, prefix), String(ms), `${prefix}f:`, "", String(GIVEN_RUNS_MAX));
				longer += 1;
			}
			return { longer };
		}),
		waiting: (host) => guarded(async () => {
			const files = [];
			for (const id of (await redis.smembers(givenLookKey(host, prefix))).filter(isGivenId)) {
				const file = await fileNow(id);
				if (file?.state !== "sending") await redis.srem(givenLookKey(host, prefix), id);
				// One of another name is this machine's too while a rename is halfway.
				else if (file.host === host) files.push(file);
			}
			return { files };
		}),
		next: (id, n) => guarded(async () => ({ data: (await redis.getBuffer(givenPieceKey(id, n, prefix))) ?? null })),
		took: (id, n, bytes) => guarded(async () => ({ took: Number(await redis.eval(TOOK_SCRIPT, 3, fileKey(id), transitKey(prefix), givenPieceKey(id, n, prefix), String(n), String(bytes), id)) === 1 })),
		settle: (id, host, fields) => guarded(async () => ({ settled: Number(await redis.eval(SETTLE_SCRIPT, 3, fileKey(id), transitKey(prefix), givenLookKey(host, prefix), id, String(GIVEN_LOOSE_MS), pieceOf(id), ...Object.entries(fields).flatMap(([k, v]) => [k, String(v)]))) === 1 })),
		going: (host) => guarded(async () => ({ ids: (await redis.smembers(givenGoneKey(host, prefix))).filter(isGivenId) })),
		went: (host, ids) => guarded(async () => { if (ids.length > 0) await redis.srem(givenGoneKey(host, prefix), ...ids); return { went: ids.length }; }),
		filesOf: (host) => guarded(async () => {
			const files = new Map();
			for (const subject of (await redis.smembers(allKey(prefix))).sort()) for (const raw of await redis.hvals(givenKey(subject, prefix))) {
				// Whatever release wrote it: only whose disk it needs is asked.
				let all = [];
				try { all = JSON.parse(raw)?.files ?? []; } catch {}
				if (Array.isArray(all)) for (const file of all) if (file?.host === host && isGivenId(file.id)) files.set(file.id, { id: file.id, of: subject });
			}
			let at = "0";
			do {
				const [next, keys] = await redis.scan(at, "MATCH", `${prefix}f:*`, "COUNT", 500);
				for (const key of keys) {
					const id = key.slice(-32), [state, on] = await redis.hmget(key, "state", "host");
					if (state === "kept" && on === host && isGivenId(id) && !files.has(id)) files.set(id, { id, of: null });
				}
				at = next;
			} while (at !== "0");
			return { files: [...files.values()] };
		}),
		storeOf: (host) => guarded(async () => ({ store: (await redis.get(givenStoreKey(host, prefix))) ?? null })),
		storeOfFile: (id) => guarded(async () => ({ store: isGivenId(id) ? (await redis.hget(fileKey(id), "store")) ?? null : null })),
		setStore: (host, id, was) => guarded(async () => ({ set: Number(await redis.eval("-- given-store\nif (redis.call('GET', KEYS[1]) or '') ~= ARGV[2] then return 0 end\nredis.call('SET', KEYS[1], ARGV[1])\nreturn 1", 1, givenStoreKey(host, prefix), id, was ?? "")) === 1 })),
		/** Which of `ids` are still somebody's: `Map` id -> "loose" or "given", nothing for one that is gone. */
		known: (ids) => guarded(async () => {
			const out = new Map();
			for (const id of ids) {
				const [state, of] = await redis.hmget(fileKey(id), "state", "of");
				if (state !== null && state !== undefined) out.set(id, of ? "given" : "loose");
			}
			return { known: out };
		}),
	};
}
