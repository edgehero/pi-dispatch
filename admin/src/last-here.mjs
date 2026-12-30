/**
 * When each person was last here (issue #1724, `INT-LAST-HERE-KEY`): Home opens Today on the time since then, and what works again keeps its line in Needs a look until that
 * person has seen it.
 *
 * A VISIT ends once somebody opened no page for `VISIT_GAP_MS`. The next page they open begins one, and `before` is when the last one ended: it stays the same for the whole
 * visit, so a page that is opened twice says the same twice. `any` is every page, `look` the two pages that show what is wrong (Home and System).
 *
 * ONLY A PAGE SOMEBODY OPENS COUNTS. A tab that is left open and draws itself again is nobody who is here, so the live hub reads and never writes. A read or a write that Valkey
 * does not answer in time says that it is not known, and the page is as it is without it.
 */
import { workItemOfRun } from "./work-view.mjs";
export const LAST_HERE_KEY = "console:here:";
export const LAST_HERE_PLACES = Object.freeze(["any", "look"]);
export const VISIT_GAP_MS = 30 * 60_000;
export const LAST_HERE_TTL_MS = 60 * 86_400_000;
export const LAST_HERE_COMMAND_MS = 1_000;

/** KEYS: the person's hash. ARGV: now, the gap, the TTL, and the places to visit. A clock that runs behind another console's moves nothing back. */
export const VISIT = `-- last-here-visit
local now = tonumber(ARGV[1])
for i = 4, #ARGV do
 local at = ARGV[i]
 local last = tonumber(redis.call('HGET', KEYS[1], at .. ':last') or '')
 if last == nil or now - last > tonumber(ARGV[2]) then
  redis.call('HSET', KEYS[1], at .. ':before', last == nil and '' or string.format('%.0f', last), at .. ':began', ARGV[1])
 end
 if last == nil or now > last then redis.call('HSET', KEYS[1], at .. ':last', ARGV[1]) end
end
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return redis.call('HGETALL', KEYS[1])`;

const time = (v) => (/^\d{1,15}$/.test(v ?? "") ? Number(v) : null);
/** `{ any, look }`, each `{ before, began }`, `before` null for a first visit; null where the person was never here. */
export function hereOf(flat) {
  const got = Array.isArray(flat) ? Object.fromEntries(Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2], flat[i * 2 + 1]])) : flat ?? {};
  const at = (place) => { const began = time(got[`${place}:began`]); return began === null ? null : { before: time(got[`${place}:before`]), began }; };
  const out = Object.fromEntries(LAST_HERE_PLACES.map((place) => [place, at(place)]));
  return Object.values(out).every((v) => v === null) ? null : out;
}

export function makeLastHere({ redis, now = () => Date.now(), commandMs = LAST_HERE_COMMAND_MS }) {
  const bounded = async (run) => {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, commandMs, null); });
    try { return await Promise.race([Promise.resolve().then(run).catch(() => null), late]); } finally { clearTimeout(timer); }
  };
  const named = (name) => typeof name === "string" && name !== "" && name.length <= 128;
  return {
    /** A page this person opened; `look` where it shows what is wrong. */
    visit: (name, { look = false } = {}) => (named(name) ? bounded(async () => hereOf(await redis.eval(VISIT, 1, `${LAST_HERE_KEY}${name}`, String(now()), String(VISIT_GAP_MS), String(LAST_HERE_TTL_MS), "any", ...(look ? ["look"] : [])))) : Promise.resolve(null)),
    read: (name) => (named(name) ? bounded(async () => hereOf(await redis.hgetall(`${LAST_HERE_KEY}${name}`))) : Promise.resolve(null)),
  };
}

const MINUTE_MS = 60_000;
/** How far back each counts: a day for Today, and as long as a closed fault is kept for what works again. */
export const SINCE_QUERY = Object.freeze({ since: 25 * 3_600_000, seen: 8 * 86_400_000 });
export const SINCE_LEAST_MS = 3 * 3_600_000;
export const SINCE_MOST_MS = 24 * 3_600_000;
/** How long after they came back Home opens on the time they were away. After that it is a day like any other. */
export const SINCE_SAID_MS = 3_600_000;
/**
 * What Today opens on: `{ since, whole }`, `since` when this person was last here, `whole` false where that is longer than a day ago and `since` is a day; or null where they were away for less than
 * `SINCE_LEAST_MS`, came back longer ago than `SINCE_SAID_MS`, or were never here before.
 */
export function sinceLastHere(here, now) {
  const { before = null, began = null } = here?.any ?? {};
  if (before === null || began - before < SINCE_LEAST_MS || now - began > SINCE_SAID_MS) return null;
  return before < now - SINCE_MOST_MS ? { since: now - SINCE_MOST_MS, whole: false } : { since: before, whole: true };
}

/**
 * A page's query with what this person has not seen yet: `since` for Today and `seen` for what works again, each a time by the minute. In the page's query, since its live stream draws the
 * same panels again for everybody who asks the same, and knows nobody. An address that gives its own keeps it.
 */
export function withLastHere(name, query, here, now) {
  if (here === null || !LOOK_PAGES.includes(name)) return query;
  const since = name === "overview" && query.window === undefined ? sinceLastHere(here, now)?.since ?? null : null;
  const seen = here.look?.before ?? null;
  const minute = (at) => Math.floor(at / MINUTE_MS) * MINUTE_MS;
  return Object.freeze({ ...query, ...(since !== null && query.since === undefined && { since: minute(since) }), ...(seen !== null && query.seen === undefined && now - seen < SINCE_QUERY.seen && { seen: minute(seen) }) });
}
/** The pages that show what is wrong. */
export const LOOK_PAGES = Object.freeze(["overview", "system"]);
/** Those of an address, `{ since?, seen? }`, or `{ refusal }`. One from a tab that was open for days is no fault: how far back it counts is for who draws it (`SINCE_QUERY`). */
export function lastHereIn(one, keys) {
  const given = keys.map((key) => [key, one(key)]).filter(([, value]) => value !== null);
  const wrong = given.find(([, value]) => !/^\d{13}$/.test(value));
  return wrong !== undefined ? { refusal: `${wrong[0]} must be a time in milliseconds` } : Object.fromEntries(given.map(([key, value]) => [key, Number(value)]));
}

/** The most lines Today opens with for the time somebody was away. */
export const AWAY_LINES = 3;
/** The reasons of a run that ended because its machine stopped, and whose work goes on in a run of its own. */
const HANDED_ON = ["recovery-enqueued", "recovery-superseded"];
/**
 * The tasks whose last run of `runsDay` in the time from `since` failed, `[{ item, run, times }]`, the newest first, or null where the runs were not read. One that failed and was done after is no
 * failure any more, and neither is a run that another one goes on from (`HANDED_ON`): if that one fails, it says so itself. `times` counts the runs of that time that failed. A run of no task stands for itself, with `item` its job id.
 */
export function failedSince(runsDay, since, now) {
  if (!Array.isArray(runsDay?.runs)) return null;
  const byTask = new Map();
  for (const run of runsDay.runs.filter((r) => Number.isFinite(r?.endedAt) && r.endedAt >= since && r.endedAt <= now && !HANDED_ON.includes(r.reason)).sort((a, b) => a.endedAt - b.endedAt)) {
    const key = workItemOfRun(run) ?? run.jobId;
    byTask.set(key, [...(byTask.get(key) ?? []), run]);
  }
  return [...byTask].filter(([, list]) => list.at(-1).outcome === "failed").map(([item, list]) => ({ item, run: list.at(-1), times: list.filter((r) => r.outcome === "failed").length })).sort((a, b) => b.run.endedAt - a.run.endedAt);
}
