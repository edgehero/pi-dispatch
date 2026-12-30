/**
 * When each machine was last seen (issue #1734, REQ-HOST-AWAY-IS-SAID): its row (`host:h:<name>`, host-registry.mjs) ends 90 seconds
 * after its last beat, and with it all that says that it was there. This record stays, so a page can say since when a machine does
 * not answer and what was on it, and another machine can send a message.
 *
 *   host:seen          a set of the machines' names
 *   host:seen:<name>   a hash, written with each beat, 30 days:
 *                        at     the last beat, a time in ms on Valkey's clock
 *                        jobs   what it ran then, as its row publishes it (live-jobs.mjs)
 *                        from, back, lost   the last time it was away for two minutes or more: its last beat before, its first after,
 *                                           and what it ran before
 *                        all    `1` where no machine was heard from in that time: Valkey itself may have been away then
 *   host:heard         a hash: `at`, the last beat of any machine, and `from` and `to`, the last time none came for two minutes or more
 *   host:away          a hash: field a machine's name, value `<last beat> <tasks>` (and `unsaid` where the switch was off), what a message was sent for, until the one that it is back
 *
 * ONE CLOCK. Every time here is Valkey's, and how long ago a beat was is read off the key's own expiry: two machines whose clocks differ
 * agree on it. A CLEAN STOP LEAVES IT TOO: a worker that somebody stopped by hand does not answer either, and what waits for it waits.
 *
 * NOTHING HERE DECIDES WHERE A JOB RUNS. It is what a person is told, so a fault costs a line on a page and never a beat or a job.
 */
import { STALLED_FAILED_REASON } from "./bullmq-internals.mjs";
import { HOST_TTL_MS, hostKey } from "./host-registry.mjs";
import { LIVE_JOBS_MAX_BYTES, parseLiveJobs } from "./live-jobs.mjs";
import { normalizeHost, readCheckpointPointer } from "./run-checkpoint.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

export const SEEN_SET = "host:seen";
export const seenKey = (name) => `host:seen:${name}`;
export const HEARD_KEY = "host:heard";
export const AWAY_KEY = "host:away";
export const SEEN_TTL_MS = 30 * 86_400_000;
/** No beat for this long, four of them, and a page says that the machine does not answer. A worker that starts again is back before it. */
export const AWAY_SHOWN_MS = 60_000;
/** And this long, with work that waits for it, sends the message. */
export const AWAY_TOLD_MS = 10 * 60_000;
export const AWAY_LOOK_MS = 60_000;
/** An absence shorter than this is a restart, and nothing to tell once it is over. */
export const AWAY_KEPT_MS = 2 * 60_000;
const COMMAND_MS = 5_000;
const NAMES_MAX = 200;

const BEAT = `-- host-seen-beat
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local last = redis.call('HMGET', KEYS[1], 'at', 'jobs')
local left = redis.call('PTTL', KEYS[1])
local kept = tonumber(ARGV[3])
local heard = redis.call('HMGET', KEYS[3], 'at', 'from', 'to')
local from, to = tonumber(heard[2] or ''), tonumber(heard[3] or '')
if heard[1] and now - tonumber(heard[1]) >= kept then
  from, to = tonumber(heard[1]), now
  redis.call('HSET', KEYS[3], 'from', from, 'to', to)
end
redis.call('HSET', KEYS[3], 'at', now)
redis.call('PEXPIRE', KEYS[3], ARGV[2])
if last[1] and left >= 0 and tonumber(ARGV[2]) - left >= kept then
  local all = from and to and tonumber(last[1]) >= from - kept and now <= to + kept
  redis.call('HSET', KEYS[1], 'from', last[1], 'back', now, 'lost', last[2] or '', 'all', all and '1' or '0')
end
redis.call('HSET', KEYS[1], 'at', now, 'jobs', ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
redis.call('SADD', KEYS[2], ARGV[4])
redis.call('HDEL', KEYS[1], 'older')
for i = 5, #ARGV do
  local seen, row = KEYS[2 * i - 6], KEYS[2 * i - 5]
  local ttl = redis.call('PTTL', seen)
  if ttl >= 0 and tonumber(ARGV[2]) - ttl >= OLDER_AFTER then
    if redis.call('EXISTS', row) == 0 then redis.call('HDEL', seen, 'older')
    else
      local since = tonumber(redis.call('HGET', seen, 'older') or '')
      if not since then redis.call('HSET', seen, 'older', now)
      elseif now - since >= kept then redis.call('DEL', seen) redis.call('SREM', KEYS[2], ARGV[i]) end
    end
  end
end
return now`.replace("OLDER_AFTER", String(HOST_TTL_MS));

const bounded = (promise, ms = COMMAND_MS) => {
	let timer;
	return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("valkey did not answer"), { code: "ETIMEDOUT" })), ms); timer.unref?.(); })]).finally(() => clearTimeout(timer));
};
const time = (v) => { const n = Number(v); return typeof v === "string" && v !== "" && Number.isSafeInteger(n) && n > 0 ? n : null; };
const jobsOf = (raw) => parseLiveJobs(raw).jobs ?? [];

/**
 * One beat of `name`, with what it runs (`liveJobsFields`' text). It also lets go of the record of a machine whose registry row has stood beside an old record for two
 * minutes: a release that keeps none runs there, and once it stops the old record says nothing true. A worker that has just come back writes its row a moment before its record.
 * Throws where Valkey did not answer.
 */
export async function markSeen(redis, name, jobs, { timeoutMs } = {}) {
	const text = typeof jobs === "string" && jobs.length <= LIVE_JOBS_MAX_BYTES ? jobs : "";
	const others = (await bounded(redis.smembers(SEEN_SET), timeoutMs)).filter((one) => typeof one === "string" && WORKER_NAME_RE.test(one) && one !== name).slice(0, NAMES_MAX);
	return Number(await bounded(redis.eval(BEAT, 3 + 2 * others.length, seenKey(name), SEEN_SET, HEARD_KEY, ...others.flatMap((one) => [seenKey(one), hostKey(one)]), text, String(SEEN_TTL_MS), String(AWAY_KEPT_MS), name, ...others), timeoutMs));
}

/**
 * Every machine that was here in the last 30 days, by name: `{ name, at, ageMs, away, jobs, back }`. `ageMs` is how long ago its last beat
 * was, `away` whether that is long enough to say so, `jobs` what it ran then, and `back` `{ from, at, jobs, all }`, its last absence, or null; `all`
 * where no machine was heard from then, and one of those that cost no run is none.
 *
 * A machine whose worker was put back on a release that keeps no such record is not away: its registry row outlived the record's last beat.
 * Throws where Valkey did not answer: nobody is called away, nor here, over a read that failed.
 */
export async function readSeen(redis, { timeoutMs } = {}) {
	const names = (await bounded(redis.smembers(SEEN_SET), timeoutMs)).filter((name) => typeof name === "string" && WORKER_NAME_RE.test(name)).sort().slice(0, NAMES_MAX);
	const rows = await Promise.all(names.map(async (name) => {
		const [row, left] = await bounded(Promise.all([redis.hgetall(seenKey(name)), redis.pttl(seenKey(name))]), timeoutMs);
		const at = time(row?.at);
		if (at === null || !(left >= 0)) return null;
		const ageMs = Math.max(0, SEEN_TTL_MS - Number(left)), from = time(row.from), back = time(row.back);
		const older = ageMs >= HOST_TTL_MS && (await bounded(redis.exists(hostKey(name)), timeoutMs)) === 1;
		const lost = jobsOf(row.lost), all = row.all === "1";
		return { name, at, ageMs, away: ageMs >= AWAY_SHOWN_MS && !older, jobs: jobsOf(row.jobs), back: from !== null && back !== null && back > from && !(all && lost.length === 0) ? { from, at: back, jobs: lost, all } : null };
	}));
	return rows.filter((row) => row !== null);
}

/**
 * Whether the queue took `job` from a machine that stopped and did not end it yet: it stands in line again, and whoever picks it up ends it. With every
 * other machine full that takes as long as their work does, and in line it looks like a job that any machine may run.
 */
export const isLost = (job) => job?.deferredFailure === STALLED_FAILED_REASON;
/** How many of `jobs`, what machine `name` ran, stand in the shared line like that with a checkpoint on it: they go on there, and only there. */
export async function lostInLine({ redis, queue, name, jobs }) {
	const kept = await Promise.all(jobs.map(async ({ id }) => isLost(await queue.getJob(id)) && (await readCheckpointPointer({ redis, runId: id }))?.host === normalizeHost(name)));
	return kept.filter(Boolean).length;
}

const markOf = (text) => { const m = /^(\d{1,16}) (\d{1,9})( unsaid)?$/.exec(text ?? ""); return m === null ? null : { from: Number(m[1]), tasks: Number(m[2]), said: m[3] === undefined }; };
/** Takes the mark away where it still is the one that was read. */
const UNMARK = "-- host-away-unmark\nif redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then return redis.call('HDEL', KEYS[1], ARGV[1]) end return 0";

/**
 * The look of a worker with the operator's script, each minute: a machine that has not answered for 10 minutes while work waits for it is told
 * once, and once more when it is back. `self` is never told of: a machine that is away cannot say so, and one that looks is there. With one
 * machine there is no message. `off()` answers whether the switch of these messages is off: then the first one was not heard, so nobody is told that
 * the machine is back either, whatever the switch says by then.
 *
 * TWO LOOKS. Where Valkey itself was away, every machine's last beat is old for the moment before its next one. So one is told of only when
 * the look before saw it away as well, by the same beat.
 *
 * `waitsFor(name, jobs)` answers how many tasks wait for that machine alone, `jobs` what it ran. A run that goes on from its checkpoint is on that machine's
 * own queue by then, or in the shared line while no other machine has a slot (`lostInLine`), and any other has ended: that is its own failure, told as one. `tell(asked)` is `makeNeedsPerson`'s, which claims a message across
 * machines and asks the switch of this kind (`INT-NOTIFY-SWITCH`), over the machine and the beat it was last seen with.
 */
export function makeAwayLook({ redis, self, waitsFor, tell, off = async () => false, log = () => {}, setIntervalFn = setInterval, clearIntervalFn = clearInterval }) {
	const note = (error) => { try { log("needs_person_unavailable", { what: "machine", code: typeof error?.code === "string" ? error.code : "error" }); } catch { /* nothing */ } };
	const say = (cue, name, from, tasks) => tell({ event: "machine", cue, jobId: name, id: `${name}:${cue}`, generation: from, tasks });
	let looking = false;
	let before = new Map();
	async function look() {
		if (looking) return;
		looking = true;
		try {
			const [rows, told] = await Promise.all([readSeen(redis), bounded(redis.hgetall(AWAY_KEY))]);
			const here = new Map(rows.map((row) => [row.name, row])), last = before;
			before = new Map(rows.filter((row) => row.away).map((row) => [row.name, row.at]));
			for (const row of rows) {
				if (row.name === self || row.ageMs < AWAY_TOLD_MS || last.get(row.name) !== row.at || markOf(told?.[row.name])?.from === row.at) continue;
				const tasks = await waitsFor(row.name, row.jobs);
				if (tasks === 0) continue;
				const unsaid = await Promise.resolve(off()).catch(() => false);
				await say("away", row.name, row.at, tasks);
				await bounded(redis.hset(AWAY_KEY, row.name, `${row.at} ${tasks}${unsaid ? " unsaid" : ""}`));
			}
			for (const [name, text] of Object.entries(told ?? {})) {
				const row = here.get(name), mark = markOf(text);
				if (row?.away === true && mark !== null) continue;
				// One that was retired, or that nobody saw for a month, is not coming back.
				if (row !== undefined && mark?.said === true) await say("back", name, mark.from, mark.tasks);
				await bounded(redis.eval(UNMARK, 1, AWAY_KEY, name, text));
			}
		} catch (error) { note(error); }
		finally { looking = false; }
	}
	let timer = null;
	return {
		look,
		start() { if (timer === null) { timer = setIntervalFn(() => void look(), AWAY_LOOK_MS); timer?.unref?.(); void look(); } },
		close() { if (timer !== null) clearIntervalFn(timer); timer = null; },
	};
}
