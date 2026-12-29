/**
 * The runs of a window the snapshot does not hold (issue #1721): seven days, or a time of a person's own on Home > Timeline. The snapshot keeps
 * the last day's runs; what is older is read from the retained history of every machine, the reader the browser of the whole history pages
 * through (`history-api.mjs`), here page after page until it is whole or its bounds are met.
 *
 * EVERY MACHINE IN TURN: each is asked for a page before any is asked for a second, so a machine that ran thousands never leaves another out,
 * and one that does not answer holds up its own place in the line alone. A machine reads its folder in no order, so what is cut is of any
 * day, and the page says so rather than name the oldest. The mirror comes last, for the runs of machines that did not answer or are gone.
 *
 * BOUNDED: the first page of each machine, `WINDOW_PAGES` more in all, as many of the mirror, and `WINDOW_MS` of time for each of the two, for a
 * window which is then kept `WINDOW_KEPT_MS`, for every reader alike: a page that is left open draws every two seconds, and older runs do not
 * change. A window that was cut short says so (`capped`), and one a machine did not answer for says that (`partial`); neither is ever drawn as
 * all there was.
 */
import { HISTORY_TOKEN_RE } from "@edgehero/pi-dispatch/history-reader";
import { historyRows } from "./history-api.mjs";

const DAY = 86_400_000;
/** The most a history query may span (`historyQuery`), so a longer window is read in parts. */
const QUERY_MAX_MS = 7 * DAY;
export const WINDOW_PAGES = 20;
export const WINDOW_MS = 3_000;
export const WINDOW_KEPT_MS = 5 * 60_000;
export const WINDOW_KEPT_MAX = 16;
/** A window that follows now starts on a step of this, so the pages open on one ask for the same. */
const STEP_MS = 5 * 60_000;
const MIRROR = "@mirror";
/** How many machines are asked at once: each holds a connection of its own while it answers. */
const AT_ONCE = 8;

/** `read({ start, end })` answers `{ runs, partial, capped }`, or `{ unread: true }`; it never throws. `clock` measures the time a read takes. */
export function makeWindowReader({ fleet, now = () => Date.now(), clock = () => Date.now() }) {
  const kept = new Map();
  /** One page of one machine, and whether it could not say all of it. `next` is its cursor, null once it is read whole. */
  async function pageOf(track, excludeHosts) {
    const query = { ...track.parts[0], project: null };
    const got = await Promise.resolve(fleet.historyPage({ query, cursor: track.cursor, host: track.host, excludeHosts })).catch(() => ({ error: "unread" }));
    if (!got || got.error) return { runs: [], next: null, partial: true, failed: true };
    const runs = historyRows(got.runs, query), odd = got.next != null && !HISTORY_TOKEN_RE.test(got.next);
    let next = typeof got.next === "string" && !odd ? got.next : null;
    // The mirror pages from the newest on, its cursor the time it stands at: what is older than the window is not asked for.
    if (next !== null && track.host === MIRROR && Number(BigInt(`0x${next.slice(0, 16)}`)) < query.start) next = null;
    return { runs, next, partial: got.partial === true || odd || runs.length !== (got.runs?.length ?? 0), failed: false };
  }
  async function whole(start, end) {
    const runs = new Map(), read = new Set();
    let partial = false, capped = false;
    /** Every track to its end or its bounds, `AT_ONCE` at a time. One line for all: a track with more to read goes to its end. */
    async function drain(tracks) {
      const line = tracks.map((t) => ({ ...t, cursor: null, asked: false })), began = clock();
      let more = 0;
      const turn = async () => {
        while (line.length > 0) {
          const t = line.shift();
          // One the time ran out for was cut short where it had begun, and not read at all where it had not.
          if (clock() - began > WINDOW_MS) { if (t.asked) capped = true; else partial = true; continue; }
          if (t.cursor !== null && (more += 1) > WINDOW_PAGES) { capped = true; continue; }
          const got = await pageOf(t, [...read]);
          for (const r of got.runs) runs.set(`${r.jobId}|${r.host ?? ""}`, r);
          partial ||= got.partial;
          // One that stopped answering is the mirror's again: a run it gave already is not drawn twice.
          if (got.failed) { read.delete(t.name); continue; }
          // It answered, so the mirror's copy of it is not needed, also where it ran nothing in these days.
          if (typeof t.name === "string") read.add(t.name);
          t.asked = true;
          t.cursor = got.next;
          if (t.cursor === null) t.parts = t.parts.slice(1);
          if (t.parts.length > 0) line.push(t);
        }
      };
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, line.length) }, turn));
    }
    const sources = await fleet.historySources(), parts = [];
    partial = Boolean(sources.partial);
    for (let to = end; to > start; to -= QUERY_MAX_MS) parts.push({ start: Math.max(start, to - QUERY_MAX_MS), end: to });
    await drain([{ host: null, name: sources.self ?? null, parts }, ...(sources.hosts ?? []).map((host) => ({ host, name: host, parts }))]);
    await drain([{ host: MIRROR, parts: [{ start, end }] }]);
    return { runs: [...runs.values()], partial, capped };
  }
  return async function read({ start, end }) {
    const from = Math.max(0, Math.floor(start / STEP_MS) * STEP_MS), last = Math.min(Math.ceil(end / STEP_MS) * STEP_MS, Math.ceil(now() / STEP_MS) * STEP_MS);
    // Seven days up to now, on their steps, are a little more than one query takes. The minutes over are the snapshot's own day, so nobody is asked twice for them.
    // `end` is when the page began to load, so the clock is a little past it by now.
    const to = end >= now() - STEP_MS && last - from <= QUERY_MAX_MS + 2 * STEP_MS ? Math.min(last, from + QUERY_MAX_MS) : last;
    if (!(to > from)) return { runs: [], partial: false, capped: false };
    const key = `${from}-${to}`, had = kept.get(key);
    if (had !== undefined && now() - had.at < WINDOW_KEPT_MS) return had.got;
    // The promise is what is kept, so pages that ask at once read once; a read that failed is not kept.
    const got = whole(from, to).catch(() => ({ unread: true }));
    kept.delete(key);
    kept.set(key, { at: now(), got });
    while (kept.size > WINDOW_KEPT_MAX) kept.delete(kept.keys().next().value);
    const answer = await got;
    if (answer.unread && kept.get(key)?.got === got) kept.delete(key);
    return answer;
  };
}

const readers = new WeakMap();
/** The one reader of a fleet, or null for a console whose fleet keeps no history to read. */
export function windowReaderOf(fleet, now) {
  if (typeof fleet?.historyPage !== "function" || typeof fleet?.historySources !== "function") return null;
  if (!readers.has(fleet)) readers.set(fleet, makeWindowReader({ fleet, now }));
  return readers.get(fleet);
}
