/**
 * Who a request was passed to (issue #1706, REQ-CONSOLE-PULSE-UI, "Pass it to someone"): a name beside a request that waits for a person,
 * so two operators do not both take it, or neither. It gives no rights: any operator still answers it, and nobody is told.
 *
 * THE KEY. `needs:passed`, a hash: field the id the request is held by (a question's id, or an approval's), value `{ v: 1, to, by, at }`,
 * two names of the tokens file and a time in ms. No word of the request. A request that is over leaves its field behind, which nothing
 * reads any more: the next pass drops every one of `PASSED_KEPT_MS`, and the hash goes that long after its last pass.
 *
 * ONE WRITE, IN LUA, against what the preview read: a request someone else passed on meanwhile is refused, not passed again.
 */
import { TOKEN_NAME_RE } from "@edgehero/pi-dispatch/console-tokens";

export const NEEDS_PASSED_KEY = "needs:passed";
export const PASSED_KEPT_MS = 90 * 24 * 60 * 60 * 1000;
export const PASSED_COMMAND_MS = 3_000;
/** The id a request is held by, as the worker writes one: a question's, or an approval's. */
export const HELD_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;

const PASS = `
if (redis.call('HGET', KEYS[1], ARGV[1]) or '') ~= ARGV[2] then return 'changed' end
if ARGV[3] == '' then redis.call('HDEL', KEYS[1], ARGV[1]) else redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) end
for i = 5, #ARGV do redis.call('HDEL', KEYS[1], ARGV[i]) end
if redis.call('EXISTS', KEYS[1]) == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[4]) end
return 'ok'`;

/** A stored value as `{ to, by, at }`, or null for one this console did not write. */
export function parsePassed(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (raw === null || typeof raw !== "object" || raw.v !== 1 || !TOKEN_NAME_RE.test(raw.to ?? "") || !TOKEN_NAME_RE.test(raw.by ?? "") || !Number.isSafeInteger(raw.at) || raw.at <= 0) return null;
  return { to: raw.to, by: raw.by, at: raw.at };
}

function bounded(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("valkey did not answer"), { code: "ETIMEDOUT" })), ms); })]).finally(() => clearTimeout(timer));
}

/**
 * `redis` is the console's held client, `readTokens` its one read of the tokens file (`{ file }` or `{ refusal }`), whose operators are the
 * people a request can go to. `read()` answers `{ rows: { [id]: { to, by, at } }, people }`, or `{ unread }`; it never throws.
 */
export function makePassedService({ redis, readTokens, now = Date.now, commandMs = PASSED_COMMAND_MS }) {
  const people = () => {
    let read = null;
    try { read = readTokens(); } catch { /* a file that cannot be read names nobody */ }
    return (Array.isArray(read?.file?.tokens) ? read.file.tokens : []).filter((t) => t.role === "operator").map((t) => t.name).sort();
  };
  const stored = async () => (await bounded(redis.hgetall(NEEDS_PASSED_KEY), commandMs)) ?? {};
  return {
    people,
    async read() {
      try {
        const rows = {};
        for (const [id, text] of Object.entries(await stored())) { const passed = parsePassed(text); if (passed !== null) rows[id] = passed; }
        return { rows, people: people() };
      } catch (error) {
        return { unread: typeof error?.code === "string" ? error.code : "error" };
      }
    },
    /** Passes `id` to `to`, or to nobody (null), where it still stands as `was` says; `ok` or `changed`. Throws only where Valkey did not answer. */
    async pass(id, { to, by, was }) {
      const at = now();
      const held = await stored();
      const old = Object.entries(held).filter(([field, text]) => field !== id && !((parsePassed(text)?.at ?? 0) > at - PASSED_KEPT_MS)).map(([field]) => field);
      const text = (p) => (p === null ? "" : JSON.stringify({ v: 1, to: p.to, by: p.by, at: p.at }));
      return String(await bounded(redis.eval(PASS, 1, NEEDS_PASSED_KEY, id, text(was), to === null ? "" : text({ to, by, at }), String(PASSED_KEPT_MS), ...old), commandMs));
    },
  };
}
