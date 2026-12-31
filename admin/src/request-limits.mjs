/**
 * How much an agent's session sent for a person today (issue #1736): its answers, and the most the runs they start may cost. Counted in
 * Valkey, in one step before anything is sent, so two calls at once never both take the last one, and given back where nothing was
 * sent. A Valkey that does not answer lets nothing through. The day is UTC's, as every daily limit's is.
 *
 * Counted by the token's name: a grant given again on the same day, or a token made anew under the name, begins no new day.
 */
import { utcDay } from "./request-words.mjs";

export const GRANT_DAY_PREFIX = "requests:day:";
const KEEP_MS = 3 * 86_400_000;
const MICROS = 1_000_000;
const TAKE = `
local a = tonumber(redis.call('HGET', KEYS[1], 'answers') or '0')
local m = tonumber(redis.call('HGET', KEYS[1], 'micros') or '0')
if not a or not m or a < 0 or m < 0 then return {'unread', 0, 0} end
if a + 1 > tonumber(ARGV[1]) then return {'answers', a, m} end
if m + tonumber(ARGV[3]) > tonumber(ARGV[2]) then return {'dollars', a, m} end
redis.call('HSET', KEYS[1], 'answers', string.format('%d', a + 1), 'micros', string.format('%d', m + tonumber(ARGV[3])))
redis.call('PEXPIRE', KEYS[1], ARGV[4])
return {'ok', a + 1, m + tonumber(ARGV[3])}`;
const GIVE_BACK = `
local a = tonumber(redis.call('HGET', KEYS[1], 'answers') or '')
local m = tonumber(redis.call('HGET', KEYS[1], 'micros') or '')
if not a or not m or a < 1 then return 0 end
redis.call('HSET', KEYS[1], 'answers', string.format('%d', a - 1), 'micros', string.format('%d', math.max(0, m - tonumber(ARGV[1]))))
return 1`;

export const microsOf = (usd) => Math.round(usd * MICROS);
/**
 * What a preview's reserve counts for: `{ micros }`, or `{ refusal }`. 0 only for a run that can bill nothing whatever it calls (`billsNothing`,
 * reserve-estimate.mjs); every other counts for its maximum. One with no maximum, or whose cost nobody can tell, is a person's to start.
 */
export function countedCost(reserve) {
  if (reserve === null || typeof reserve !== "object" || reserve.unknown === true || reserve.invalid !== undefined) return { refusal: "What the run this starts may cost could not be told, so a person has to send it." };
  if (reserve.billsNothing === true && reserve.onCredit === undefined) return { micros: 0 };
  // An automation that says No limit holds the deployment's, which it does not stop at. A login's credit is somebody's money all the same.
  if (reserve.noLimit !== true && Number.isSafeInteger(reserve.capMicros) && reserve.capMicros >= 0) return { micros: reserve.capMicros };
  return { refusal: `The run this starts ${reserve.onCredit !== undefined ? "is paid from a login's credit" : "may call a paid model"} and has no maximum cost, so a person has to send it.` };
}

export function makeRequestLimits({ redis, now = Date.now }) {
  const keyOf = (name, day) => `${GRANT_DAY_PREFIX}${day}:${name}`;
  return {
    /** Count one answer of at most `micros`: `{ ok: true, answers, micros, day }`, `{ over: "answers" | "dollars", answers, micros }`, or `{ unread: true }`. */
    async take({ name, micros, answersADay, usdADay }) {
      const day = utcDay(now());
      try {
        const [word, a, m] = await redis.eval(TAKE, 1, keyOf(name, day), String(answersADay), String(microsOf(usdADay)), String(micros), String(KEEP_MS));
        if (word === "ok") return { ok: true, answers: Number(a), micros: Number(m), day };
        return word === "unread" ? { unread: true } : { over: word, answers: Number(a), micros: Number(m) };
      } catch { return { unread: true }; }
    },
    /** Nothing was sent after all. One that can't be given back stays counted, which only makes the day shorter. */
    async giveBack({ name, day, micros }) {
      try { await redis.eval(GIVE_BACK, 1, keyOf(name, day), String(micros)); } catch { /* counted */ }
    },
    /** What each of `names` sent today, `Map(name -> { answers, micros })`, or null where it could not be read. */
    async today(names) {
      if (names.length === 0) return new Map();
      try {
        const day = utcDay(now());
        const got = await Promise.all(names.map((name) => redis.hmget(keyOf(name, day), "answers", "micros")));
        const whole = (v) => (/^\d{1,15}$/.test(v ?? "0") ? Number(v ?? "0") : null);
        const read = got.map(([a, m]) => ({ answers: whole(a), micros: whole(m) }));
        return read.some((r) => r.answers === null || r.micros === null) ? null : new Map(names.map((name, i) => [name, read[i]]));
      } catch { return null; }
    },
  };
}
