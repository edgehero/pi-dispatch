/**
 * What the console reads of how long tasks take (issue #1699, `INT-TASK-CLOCK-KEYS`): the clock a worker keeps for a task, the last finished tasks of the
 * automation it goes by, and whether its one message went out. Reads alone; `when-done.mjs` says it in words. No title and no text is in any of it.
 */
import { NEEDS_LATE_KEY, autoNow, clockOf, lateAskOf, taskClockKey, tookKey, tookOf } from "@edgehero/pi-dispatch/task-times";

export const TIMES_COMMAND_MS = 3_000;
/** The most tasks one page asks for: what the board draws, and the one open beside it. */
export const TIMES_ITEMS_MAX = 100;

function bounded(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("valkey did not answer"), { code: "ETIMEDOUT" })), ms); })]).finally(() => clearTimeout(timer));
}

/** `redis` is the console's held client. `of(items)` answers `{ byItem: { [item]: { clock, rows, told } } }`, a task with no clock in none of it, or `{ unread }`; it never throws. */
export function makeTaskTimes({ redis, commandMs = TIMES_COMMAND_MS }) {
  return {
    async of(items) {
      const asked = [...new Set(items)].slice(0, TIMES_ITEMS_MAX);
      if (asked.length === 0) return { byItem: {} };
      try {
        const [texts, late] = await bounded(Promise.all([redis.mget(...asked.map(taskClockKey)), redis.hmget(NEEDS_LATE_KEY, ...asked)]), commandMs);
        const clocks = asked.map((item, i) => ({ item, clock: clockOf(texts[i]), told: lateAskOf(late[i])?.said ?? null })).filter((row) => row.clock?.item === row.item);
        const marks = [...new Set(clocks.map((row) => autoNow(row.clock)?.mark).filter((mark) => mark !== undefined))];
        const took = new Map(await bounded(Promise.all(marks.map(async (mark) => [mark, tookOf(await redis.hgetall(tookKey(mark)))])), commandMs));
        return { byItem: Object.fromEntries(clocks.map(({ item, clock, told }) => [item, { clock, told, rows: took.get(autoNow(clock)?.mark) ?? [] }])) };
      } catch {
        return { unread: true };
      }
    },
  };
}
