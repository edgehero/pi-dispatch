/**
 * When a waiting job was last asked for (issue #1309 part 4, `INT-ASK-TIME-KEY`, `DES-ITEM-CLOSED-AT-PICKUP`).
 *
 * A request that meets a live job for the same work does not make a second one: it JOINS that job and ends. The semantic
 * window swallows its delivery (queue.mjs), a wait refuses it as superseded, a dated hold as a duplicate, replaced,
 * pending or joined. The job that goes on then carries both requests and only its own queue time, and the check that
 * drops a job whose item closed after it was asked for (item-closed.mjs) would drop the newer request with the older
 * one, without a word. So every join leaves its time on the job it joins, and the check judges by the latest.
 *
 *   wait:asked:<jobId>   STRING, the latest time (epoch ms) a request joined this job, or `ended`: this job is ending
 *                        without starting, so nothing may join it. TTL `ASKED_KEPT_MS`, or that long past the moment the
 *                        job is known to wait for. Under the id of a delivery that joined and so made no job, the time it
 *                        was first asked: sent again (a poller's cycle that failed midway, a resend), it is no newer ask.
 *
 * NO JOIN IS ACKNOWLEDGED AND THEN LOST. A join and a drop race: the drop reads no newer request, the join lands, the job
 * ends. So both sides write this one key, each in one script. A job that is to end unstarted first writes `ended` over
 * exactly the value it judged (`leave`), and a join finds `ended` and is refused (`join`, and the window's owner read in
 * bullmq-internals.mjs, which then frees the window), so its request makes or keeps a job of its own. A job that joins
 * another passes on the requests that joined it, and ends itself in the same script, for the same reason.
 *
 * A LEAF but for the retention value: the receiver writes the key through queue.mjs, the worker through this.
 */
import { ASKED_KEPT_MS, ASKED_UNTIL_MAX_MS } from "./retention.mjs";

export const ASKED_PREFIX = "wait:asked:";
export const askedKey = (jobId) => `${ASKED_PREFIX}${jobId}`;
/** What the key holds once its job is ending without starting. */
export const ASKED_ENDED = "ended";

/**
 * How long a time left now has to last: `ASKED_KEPT_MS`, counted from `untilMs` when the job waits for a known moment past
 * now (its date, its trigger's `after`), since the job is judged only once that has come. That moment counts for at most
 * `ASKED_UNTIL_MAX_MS`: a date further out is refused at the job's first pickup, and a year 9999 must not keep a key.
 */
export const askedTtlMs = (untilMs, now) => ASKED_KEPT_MS + (Number.isSafeInteger(untilMs) ? Math.min(Math.max(0, untilMs - now), ASKED_UNTIL_MAX_MS) : 0);

/**
 * Lua: `note_ask(key, at, ttl)` keeps the later of `at` and what `key` holds, for at least `ttl` ms, and answers false,
 * writing nothing, when the key says `ended`. `%.0f`, since Lua would write a time this large as `1.8e+12`.
 */
export const NOTE_ASK_LUA = `local function note_ask(key, at, ttl)
  local held = redis.call("GET", key)
  if held == "${ASKED_ENDED}" then return false end
  local latest = math.max(tonumber(at), tonumber(held or "0") or 0)
  redis.call("SET", key, string.format("%.0f", latest), "PX", string.format("%.0f", math.max(tonumber(ttl), redis.call("PTTL", key))))
  return true
end
`;

/**
 * The request the delivery `deliveryJobId` (the id its own job would have) asks for at `at`, joined to the live job
 * `jobId` that holds its semantic window, as the window's owner read takes it (`readSemanticWindowOwner`); `untilMs` the
 * moment that job is known to wait for, or null.
 */
export const windowAsk = (jobId, { deliveryJobId, at, untilMs = null }) => ({ lua: NOTE_ASK_LUA, key: askedKey(jobId), firstKey: askedKey(deliveryJobId), at, ttlMs: askedTtlMs(untilMs, at) });

// KEYS: the joining job's key, then each holder's. ARGV: the joining job's own ask time, the TTL. All or nothing: a
// holder that is ending refuses the whole join, with nothing written.
export const JOIN_ASK_SCRIPT = `-- ask-join
${NOTE_ASK_LUA}
for i = 2, #KEYS do if redis.call("GET", KEYS[i]) == "${ASKED_ENDED}" then return 0 end end
local at = math.max(tonumber(ARGV[1]), tonumber(redis.call("GET", KEYS[1]) or "0") or 0)
for i = 2, #KEYS do note_ask(KEYS[i], at, ARGV[2]) end
redis.call("SET", KEYS[1], "${ASKED_ENDED}", "PX", ARGV[2])
return 1`;

// KEYS: the job's key. ARGV: the value it was judged by ("" for none), the TTL. Ends the job unless a request joined since.
export const LEAVE_ASK_SCRIPT = `-- ask-leave
if (redis.call("GET", KEYS[1]) or "") ~= ARGV[1] then return 0 end
redis.call("SET", KEYS[1], "${ASKED_ENDED}", "PX", ARGV[2])
return 1`;

// KEYS: the job's key. ARGV: a time it was asked for, the TTL.
export const NOTE_ASK_SCRIPT = `-- ask-note
${NOTE_ASK_LUA}
if note_ask(KEYS[1], ARGV[1], ARGV[2]) then return 1 end
return 0`;

// KEYS: the job's key. A job that starts is not ending; a time a request left on it stays.
export const START_ASK_SCRIPT = `-- ask-start
if redis.call("GET", KEYS[1]) == "${ASKED_ENDED}" then return redis.call("DEL", KEYS[1]) end
return 0`;

/**
 * The worker's uses of the key. Each throws on a Valkey fault, and the caller says what doubt means there: a join
 * that is not certain is asked again, and a job whose requests cannot be read is not dropped.
 */
export function makeAskTimes({ redis, now = Date.now }) {
	return {
		/**
		 * Join job `jobId`, asked for at `askedAt`, to the live jobs `holders`, which wait until `untilMs` as far as is
		 * known. True: each holder carries the request, and `jobId` must end now. False: one of them is ending without
		 * starting, so nothing was joined and `jobId` must go on.
		 */
		async join({ jobId, holders, askedAt, untilMs = null }) {
			const answer = await redis.eval(JOIN_ASK_SCRIPT, 1 + holders.length, askedKey(jobId), ...holders.map(askedKey), String(Number.isSafeInteger(askedAt) ? askedAt : now()), String(askedTtlMs(untilMs, now())));
			if (answer !== 0 && answer !== 1) throw new Error("the ask time could not be written");
			return answer === 1;
		},
		/** `{ raw, at }`: what the key holds, and the latest time a request joined `jobId` (null for none, or once it ends). */
		async read(jobId) {
			const raw = await redis.get(askedKey(jobId));
			if (raw === null || raw === undefined) return { raw: "", at: null };
			if (raw === ASKED_ENDED) return { raw, at: null };
			const at = Number(raw);
			if (typeof raw !== "string" || !/^\d{1,16}$/.test(raw) || !Number.isSafeInteger(at)) throw new Error("the ask time could not be read");
			return { raw, at };
		},
		/** End `jobId` without starting it, unless a request joined it since `raw` was read: whether it may end. */
		async leave(jobId, raw) {
			return (await redis.eval(LEAVE_ASK_SCRIPT, 1, askedKey(jobId), raw, String(ASKED_KEPT_MS))) === 1;
		},
		/** `jobId` starts: an `ended` of its own, left by a drop or a join whose answer was lost, goes. */
		async start(jobId) {
			await redis.eval(START_ASK_SCRIPT, 1, askedKey(jobId));
		},
		/** A person asked for `jobId` at `at` without joining it (a Start now), kept past the mark that said so. */
		async note(jobId, at) {
			await redis.eval(NOTE_ASK_SCRIPT, 1, askedKey(jobId), String(at), String(ASKED_KEPT_MS));
		},
	};
}
