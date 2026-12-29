/**
 * A machine's own queue, given up without losing a job or running one twice (issue #1361, DES-MACHINE-LEAVES-NOTHING-UNREAD).
 *
 * EACH STEP IS ONE SCRIPT, so no crash and no sender comes between its check and its act: a job is on one queue or on the other and
 * never on both (added first and removed after, one that ran and passed its retention before the removal was made ran twice), and a
 * queue goes only in the moment nothing is in it. A job takes its whole record along: its id, attempts and stall mark. It goes on as
 * a delayed one that is due when it was due, or now, and BullMQ's own next look puts it in line, by its priority and paused or not.
 * Its duplicate window goes along, unless another job has one there. One whose delivery has ended there already is dropped, as BullMQ
 * itself does not take an id it knows: it would be paid for twice. The word that a job waited paused for an answer goes in the same
 * step as its job (question-pause-store.mjs `pausedRunKey`), for a word on another job of that id would end that one, lost, on this
 * one's question, and its failure would be told to nobody.
 *
 * The keys and fields are BullMQ's (bullmq-internals.mjs, pinned against the installed one by machine-queue's test).
 */
import { DELAYED_SCORE_SHIFT, JOB_CAME_FROM, JOB_FIELD, JOB_WENT_TO, QUEUE_KEY, isSchedulerJobId, queueKey, semanticWindowKeyOf } from "./bullmq-internals.mjs";
import { pausedRunKey } from "./question-pause-store.mjs";

/** A queue's keys all begin with its key of no type. */
const NO_TYPE = "";
/** What a duplicate window's key has after that, before its id. */
const WINDOW = semanticWindowKeyOf({ toKey: (type) => type }, "");
/** What a queue holds beside its jobs, as BullMQ's obliterate removes it. */
const REST = ["events", "delay", "stalled-check", "stalled", "id", "pc", "marker", "meta", "limiter", "metrics:completed", "metrics:completed:data", "metrics:failed", "metrics:failed:data"];
/** How long BullMQ refuses to remove an id that a job left behind: whoever read the job there before it went removes nothing by it. */
const LEFT_HELD_MS = 60_000;
const JOB_REST = [":logs", ":dependencies", ":processed", ":failed", ":unsuccessful"];

// KEYS: from's base, to's base, the word that this job waited paused on each. ARGV: id, data ("" as it is), why it ends ("" where it goes on), now, "1" where the same id is the same run,
// "1" where `from` goes on and its id stays known there.
const MOVE = `-- machine-move
local from, to, id = KEYS[1], KEYS[2], ARGV[1]
local job, there = from .. id, to .. id
if redis.call('EXISTS', job) == 0 then return 'gone' end
if redis.call('EXISTS', job .. ':lock') == 1 then return 'locked' end
local same = redis.call('EXISTS', there) == 1
local born = redis.call('HGET', job, '${JOB_FIELD.timestamp}') == redis.call('HGET', there, '${JOB_FIELD.timestamp}')
if same and ARGV[5] ~= '1' then
  local over = redis.call('HEXISTS', there, '${JOB_FIELD.finished}') == 1
  if not over and not born then return 'taken' end
  -- Its own id, made known there by a retirement that stopped, and a person has it run again since.
  if over and born then
    redis.call('DEL', there)
    redis.call('ZREM', to .. '${QUEUE_KEY.completed}', id)
    redis.call('DEL', there .. ':lock')
    same = false
  end
end
local score = redis.call('ZSCORE', from .. '${QUEUE_KEY.delayed}', id)
local n = redis.call('LREM', from .. '${QUEUE_KEY.wait}', 0, id) + redis.call('LREM', from .. '${QUEUE_KEY.paused}', 0, id) + redis.call('ZREM', from .. '${QUEUE_KEY.prioritized}', id) + redis.call('ZREM', from .. '${QUEUE_KEY.delayed}', id)
local begun = redis.call('LREM', from .. 'active', 0, id)
if n + begun == 0 then return 'ended' end
redis.call('SREM', from .. 'stalled', id)
local rest = { '${JOB_REST.join("', '")}' }
local window = redis.call('HGET', job, '${JOB_FIELD.dedupId}')
local function known()
  if ARGV[6] ~= '1' then return end
  redis.call('HSET', job, '${JOB_FIELD.name}', redis.call('HGET', there, '${JOB_FIELD.name}') or '', '${JOB_FIELD.data}', '{}', 'opts', '{}', '${JOB_FIELD.timestamp}', redis.call('HGET', there, '${JOB_FIELD.timestamp}') or ARGV[4], '${JOB_FIELD.finished}', ARGV[4])
  -- A receiver finds this id by its window. It follows the word of where the job went; one of an earlier release reads a job that is over.
  redis.call('HSET', job, '${JOB_WENT_TO}', to)
  if window then redis.call('HSET', job, '${JOB_FIELD.dedupId}', window, '${JOB_FIELD.result}', 'null') end
  redis.call('SET', job .. ':lock', 'moved', 'PX', ${LEFT_HELD_MS})
  redis.call('ZADD', from .. '${QUEUE_KEY.completed}', ARGV[4], id)
end
if same then
  redis.call('DEL', job)
  for _, r in ipairs(rest) do redis.call('DEL', job .. r) end
  redis.call('DEL', KEYS[3])
  known()
  return 'moved'
end
redis.call('RENAME', job, there)
if redis.call('EXISTS', KEYS[3]) == 1 then redis.call('RENAME', KEYS[3], KEYS[4]) end
for _, r in ipairs(rest) do if redis.call('EXISTS', job .. r) == 1 then redis.call('RENAME', job .. r, there .. r) end end
redis.call('HDEL', there, '${JOB_FIELD.schedulerKey}')
local came = redis.call('HGET', there, '${JOB_CAME_FROM}')
-- The ids it left on its way name the queue it is on now.
for left in string.gmatch(came or '', '%S+') do
  if left ~= to and redis.call('HEXISTS', left .. id, '${JOB_WENT_TO}') == 1 then redis.call('HSET', left .. id, '${JOB_WENT_TO}', to) end
end
-- Whoever stays known on this queue is told of every later step, also when no window is open any more: a dated job waits longer than one.
if ARGV[6] == '1' and not string.find(' ' .. (came or '') .. ' ', ' ' .. from .. ' ', 1, true) then
  redis.call('HSET', there, '${JOB_CAME_FROM}', (came and came .. ' ' or '') .. from)
end
if window and redis.call('GET', from .. '${WINDOW}' .. window) == id then
  local ttl = redis.call('PTTL', from .. '${WINDOW}' .. window)
  if ARGV[6] == '1' and ttl > 0 then
    -- The receiver goes on placing the same issue there: another event for it joins this job, which knows by the ids it left which windows end with it.
    redis.call('SET', to .. '${WINDOW}' .. window, id, 'PX', ttl, 'NX')
  else
    redis.call('RENAMENX', from .. '${WINDOW}' .. window, to .. '${WINDOW}' .. window)
  end
end
if ARGV[2] ~= '' then redis.call('HSET', there, '${JOB_FIELD.data}', ARGV[2]) end
if begun > 0 and redis.call('HEXISTS', there, '${JOB_FIELD.deferredFailure}') == 0 then redis.call('HSET', there, '${JOB_FIELD.deferredFailure}', ARGV[3], '${JOB_FIELD.stalls}', '1') end
if not score then score = math.min(tonumber(ARGV[4]), tonumber(redis.call('HGET', there, '${JOB_FIELD.timestamp}')) or 0) * ${DELAYED_SCORE_SHIFT} end
redis.call('ZADD', to .. '${QUEUE_KEY.delayed}', score, id)
local first = redis.call('ZRANGE', to .. '${QUEUE_KEY.delayed}', 0, 0, 'WITHSCORES')
redis.call('ZADD', to .. 'marker', tonumber(first[2]) / ${DELAYED_SCORE_SHIFT}, '1')
known()
return 'moved'`;

const FREE = `-- machine-windows
for i = 1, #KEYS do if redis.call('GET', KEYS[i]) == ARGV[1] then redis.call('DEL', KEYS[i]) end end`;

// The same id again is the same delivery: it stays known for as long as it would have been, by the time it ended.
const CARRY = `-- machine-carry
local carried = 0
for i = 1, #ARGV do
  local set, id = string.match(ARGV[i], '^(%a+) (.+)$')
  local score = redis.call('ZSCORE', KEYS[1] .. set, id)
  if score and redis.call('EXISTS', KEYS[2] .. id) == 0 and redis.call('EXISTS', KEYS[1] .. id) == 1 then
    redis.call('RENAME', KEYS[1] .. id, KEYS[2] .. id)
    if redis.call('EXISTS', KEYS[1] .. id .. ':logs') == 1 then redis.call('RENAME', KEYS[1] .. id .. ':logs', KEYS[2] .. id .. ':logs') end
    redis.call('ZADD', KEYS[2] .. set, score, id)
    redis.call('ZREM', KEYS[1] .. set, id)
    -- A finished job may still hold a window where it came from: the ids it left there name the queue it is on now.
    local came = redis.call('HGET', KEYS[2] .. id, '${JOB_CAME_FROM}')
    for left in string.gmatch(came or '', '%S+') do
      if left ~= KEYS[2] and redis.call('HEXISTS', left .. id, '${JOB_WENT_TO}') == 1 then redis.call('HSET', left .. id, '${JOB_WENT_TO}', KEYS[2]) end
    end
    -- An id a job left here goes along too: the job, wherever it is, knows this queue by its new name from now on.
    local went = redis.call('HGET', KEYS[2] .. id, '${JOB_WENT_TO}')
    local knows = went and redis.call('HGET', went .. id, '${JOB_CAME_FROM}')
    if knows then
      local names = {}
      for left in string.gmatch(knows, '%S+') do names[#names + 1] = left == KEYS[1] and KEYS[2] or left end
      redis.call('HSET', went .. id, '${JOB_CAME_FROM}', table.concat(names, ' '))
    end
    carried = carried + 1
  end
end
return carried`;

// The id of a delivery that is over, as a completed job of BullMQ's own with nothing in it: a second delivery is not taken.
const KNOWN = `-- machine-known
for i = 1, #ARGV do
  local id = ARGV[i]
  local job, there = KEYS[1] .. id, KEYS[2] .. id
  local ended = redis.call('HGET', job, '${JOB_FIELD.finished}')
  if ended and redis.call('EXISTS', there) == 0 then
    redis.call('HSET', there, '${JOB_FIELD.name}', redis.call('HGET', job, '${JOB_FIELD.name}') or '', '${JOB_FIELD.data}', '{}', 'opts', '{}', '${JOB_FIELD.timestamp}', redis.call('HGET', job, '${JOB_FIELD.timestamp}') or ended, '${JOB_FIELD.finished}', ended)
    redis.call('ZADD', KEYS[2] .. '${QUEUE_KEY.completed}', ended, id)
  end
end`;

const REMOVE = `-- machine-queue-remove
local q = KEYS[1]
local left = redis.call('LLEN', q .. '${QUEUE_KEY.wait}') + redis.call('LLEN', q .. '${QUEUE_KEY.paused}') + redis.call('LLEN', q .. 'active') + redis.call('ZCARD', q .. '${QUEUE_KEY.prioritized}') + redis.call('ZCARD', q .. '${QUEUE_KEY.delayed}') + redis.call('ZCARD', q .. '${QUEUE_KEY.repeat}')
if left > 0 then return left end
for _, set in ipairs({ '${QUEUE_KEY.completed}', '${QUEUE_KEY.failed}' }) do
  for _, id in ipairs(redis.call('ZRANGE', q .. set, 0, -1)) do
    redis.call('DEL', q .. id)
    for _, r in ipairs({ '${JOB_REST.join("', '")}' }) do redis.call('DEL', q .. id .. r) end
  end
  redis.call('DEL', q .. set)
end
for _, k in ipairs({ '${REST.join("', '")}' }) do redis.call('DEL', q .. k) end
return 0`;

const base = (queue) => (typeof queue?.toKey === "function" ? queue.toKey(NO_TYPE) : queueKey(queue?.name, NO_TYPE));

/**
 * One job in line, or one whose worker is gone, from `from` to `to`: `moved`, `gone`, `ended`, `locked` (somebody runs it) or `taken`.
 * `known` where `from` stays in use (issue #1715): the receiver chooses that same queue for the same delivery sent again, so its id stays
 * known there, as `KNOWN` makes one of a queue that goes, and in the one step that takes the job away. `leftBehind` (bullmq-internals.mjs) tells one apart.
 */
export const moveOne = (redis, from, to, id, { data = null, over = "", now = Date.now(), sameRun = false, known = false } = {}) => redis.eval(MOVE, 4, base(from), base(to), pausedRunKey(from.name, id), pausedRunKey(to.name, id), id, data === null ? "" : JSON.stringify(data), over, String(now), sameRun ? "1" : "0", known ? "1" : "0");

/**
 * For a job that is taken out of line: `await windowsLeft(redis, queue, job)` before it goes, and the function it answers after. BullMQ frees the
 * duplicate window on the queue a job is on; one that was moved here left the same window on the queue it came from (`moveOne`), where the next
 * event for that issue would join a job that is no more. Never throws: at the worst that window ends by itself, within its ten minutes.
 */
export async function windowsLeft(redis, queue, job) {
	const none = async () => {};
	if (typeof job?.deduplicationId !== "string" || typeof redis?.hget !== "function" || typeof redis.eval !== "function") return none;
	try {
		const came = await redis.hget(base(queue) + job.id, JOB_CAME_FROM);
		if (typeof came !== "string" || came === "") return none;
		const keys = came.split(" ").map((from) => from + WINDOW + job.deduplicationId);
		return () => Promise.resolve().then(() => redis.eval(FREE, keys.length, ...keys, job.id)).then(() => {}, () => {});
	} catch { return none; }
}

/** The schedules of a queue nobody reads any more, each with its next run. */
export async function endSchedules(queue) {
	for (const { key } of await queue.getJobSchedulers(0, -1, true)) await queue.removeJobScheduler(key);
}

/**
 * The ids of the deliveries that are over on a queue that goes, made known where `placeOf(job)` says each would go now: the same
 * delivery sent again starts nothing. The id and when it ended, none of its data, for as long as BullMQ keeps a finished job there. A
 * failed one is known as a completed one is: it can be started again from its run record, and no longer from a queue. In steps of `IDS_AT_ONCE`.
 */
const IDS_AT_ONCE = 200;
export async function carryIds(redis, from, placeOf) {
	for (const set of [QUEUE_KEY.completed, QUEUE_KEY.failed]) {
		for (let at = 0; ; at += IDS_AT_ONCE) {
			const ids = await redis.zrange(base(from) + set, at, at + IDS_AT_ONCE - 1);
			if (ids.length === 0) break;
			const read = redis.pipeline();
			for (const id of ids) read.hget(base(from) + id, JOB_FIELD.data);
			const rows = await read.exec();
			const by = new Map();
			for (const [i, id] of ids.entries()) {
				if (rows[i][0]) throw rows[i][0];
				if (isSchedulerJobId(id)) continue; // a schedule's run has its own time in its id, and nobody sends it again
				let data = {};
				try { data = JSON.parse(rows[i][1]) ?? {}; } catch { /* the shared queue, as for a job that asks nothing */ }
				const to = base(await placeOf({ id, data }));
				if (!by.has(to)) by.set(to, []);
				by.get(to).push(id);
			}
			for (const [to, some] of by) await redis.eval(KNOWN, 2, base(from), to, ...some);
		}
	}
}

async function* windows(redis, queue) {
	let cursor = "0";
	do {
		const [next, keys] = await redis.scan(cursor, "MATCH", `${base(queue)}${WINDOW}*`, "COUNT", 1000);
		cursor = next;
		yield* keys;
	} while (cursor !== "0");
}

/** The jobs that are over and the duplicate windows, for a queue that goes on under another name: each ends when it would have. */
export async function carryFinished(redis, from, to) {
	for (const set of [QUEUE_KEY.completed, QUEUE_KEY.failed]) {
		const ids = await redis.zrange(base(from) + set, 0, -1);
		for (let i = 0; i < ids.length; i += 500) await redis.eval(CARRY, 2, base(from), base(to), ...ids.slice(i, i + 500).map((id) => `${set} ${id}`));
	}
	for await (const key of windows(redis, from)) await redis.renamenx(key, base(to) + key.slice(base(from).length)).catch((error) => { if (!/no such key/i.test(String(error?.message))) throw error; });
}

/** Remove a queue in the one moment nothing is in line, held back or running on it: how many are, 0 where it is gone. */
export async function removeIdle(redis, queue) {
	const left = Number(await redis.eval(REMOVE, 1, base(queue)));
	if (left === 0) for await (const key of windows(redis, queue)) await redis.del(key);
	return left;
}
