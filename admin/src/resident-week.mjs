/**
 * An always-on automation's day in counts and its last seven days in lines (issue #1712): "What it does" and "Its week".
 * Pure, over what its page already reads: its segments, its worker's audit rows, its feed copy and its questions.
 *
 * WHAT WAS NOT READ IS null, never a 0: a list the caller could not read is passed as null, and each number that comes from it
 * is null. Its feed copy is on its own machine alone, so on another machine's console the runs it hears of are not known.
 *
 * A DAY IS A UTC DAY, as its money is: a segment ends by midnight UTC, so it lies in one day.
 */

const DAY_MS = 86_400_000;
/**
 * Why a segment ended that is a crash to whoever reads its week: its container ended on its own (`restart`), gave no beat in time, wrote
 * no exit line (`crashed`), or did so once too often (`RESIDENT_SEGMENT_REASONS`).
 */
export const CRASH_REASONS = Object.freeze(["crashed", "restart", "missed-heartbeat", "crash-loop"]);
/** Why a segment ended after which it stands still until a person or the fleet lets it go on. */
export const HELD_REASONS = Object.freeze(["paused", "kill-switch", "exit-2", "crash-loop"]);
/** The days "Its week" draws at most, today first. */
export const RESIDENT_WEEK_DAYS = 7;

const list = (v) => (Array.isArray(v) ? v : []);
const msOf = (v) => { const n = typeof v === "string" ? Date.parse(v) : v; return Number.isFinite(n) ? n : null; };
const dayOf = (ms) => Math.floor(ms / DAY_MS) * DAY_MS;

/**
 * Today's counts (UTC), as its worker recorded them: `{ hears: { items, runs, messages }, sets: { peers, asks }, atLeast: { audit, feed } }`. `items` is
 * the issues whose text it read, each once; `runs` the jobs its feed says ended, each once; `messages` what reached its inbox;
 * `peers` how many messages went to each automation, the most first; `asks` its questions that are open now, whenever asked.
 *
 * `atLeast` says that a read stopped at its bound inside today, so the counts from it are floors: `auditMax` and `feedMax` are
 * how many rows the caller asked for, and a list that long whose every row is of today may have left some out. `auditShort` is the caller's
 * own word that a machine's rows are missing from it. A row of the audit is dated by `at` and a line of the feed by `ts`, as their writers do.
 */
export function residentToday({ audit = null, feed = null, questions = null, auditMax = Infinity, auditShort = false, feedMax = Infinity, now }) {
  const from = dayOf(now);
  const today = (rows, key = "at") => list(rows).filter((r) => { const at = msOf(r?.[key]); return at !== null && at >= from && at <= now; });
  const rows = today(audit);
  const short = (all, max, key = "at") => list(all).length >= max && list(all).every((r) => (msOf(r?.[key]) ?? 0) >= from);
  const distinct = (values) => new Set(values.filter((v) => typeof v === "string")).size;
  const peers = new Map();
  for (const r of rows) if (r.event === "message-sent" && typeof r.peer === "string") peers.set(r.peer, (peers.get(r.peer) ?? 0) + 1);
  return {
    hears: {
      items: audit === null ? null : distinct(rows.filter((r) => r.event === "item-read").map((r) => r.item)),
      runs: feed === null ? null : distinct(today(feed, "ts").filter((l) => l.event === "ended").map((l) => l.jobId)),
      messages: audit === null ? null : rows.filter((r) => r.event === "message-delivered").length,
    },
    sets: {
      peers: audit === null ? null : [...peers].map(([peer, count]) => ({ peer, count })).sort((a, b) => b.count - a.count || a.peer.localeCompare(b.peer)),
      asks: questions === null ? null : list(questions).filter((q) => q?.state === "open").length,
    },
    atLeast: { audit: audit !== null && (auditShort || short(audit, auditMax)), feed: short(feed, feedMax, "ts") },
  };
}

/** A question's mark by its state (`claimed` is an answer it took off its page): one that expired or was withdrawn has none. */
const ASKED_KINDS = Object.freeze({ open: "asks", answered: "answered", claimed: "answered" });

/**
 * When it stood still, as `[from, to]`: from the end of a segment a pause or a stop ended until its next start, or now. Its segments say
 * so for the whole week, where a page reads its newest audit rows alone. An audited `resume` before that start ends it sooner.
 */
function pausesOf(closed, starts, audit, now) {
  const resumed = list(audit).filter((r) => r?.event === "resume").map((r) => msOf(r.at)).filter((at) => at !== null);
  const ends = [...starts, ...resumed, now];
  return closed.filter((s) => HELD_REASONS.includes(s.reason)).map((s) => [s.to, Math.min(...ends.filter((at) => at >= s.to))]).filter(([from, to]) => to > from);
}

/** Whether a segment ran without its model keys: it held no money, on an automation that calls models. */
const keyless = (s, side) => side === "model" && s.reservedMicros === null && s.settledMicros === null;

/**
 * Its last `RESIDENT_WEEK_DAYS` days, today first: `{ days, paidMicros, starts, crashes, atLeast }`, or null where its segments
 * were not read. A day is `{ dayMs, parts: [{ from, to, kind }], events: [{ at, kind }], paidMicros }`: `kind` of a part is
 * `ran`, `keyless` or `paused`, and of an event `crash`, `asks` or `answered`. `paidMicros` is null for a day with a segment
 * whose cost is not settled, and so is the week's.
 *
 * `segments` are the closed ones and `running` the one at work (`{ startedAt, keyless }`) or null; `todayMicros` is what today
 * settled so far, null where not known. `full` says the store holds as many segments as it can: a day before the oldest of
 * them is then not drawn, the oldest one's own day may be short, and `atLeast` says that every sum is a floor. A day before
 * its first segment has no line.
 */
export function residentWeek({ segments = null, running = null, audit = null, questions = null, side = "model", todayMicros = null, full = false, now }) {
  if (segments === null) return null;
  const today = dayOf(now);
  const first = today - (RESIDENT_WEEK_DAYS - 1) * DAY_MS;
  const closed = list(segments).map((s) => ({ ...s, from: msOf(s?.startedAt), to: msOf(s?.endedAt) })).filter((s) => s.from !== null && s.to !== null && s.to >= s.from);
  const began = msOf(running?.startedAt);
  const spans = [...closed.map((s) => ({ from: s.from, to: s.to, kind: keyless(s, side) ? "keyless" : "ran" })), ...(began === null || began > now ? [] : [{ from: began, to: now, kind: running.keyless === true ? "keyless" : "ran" }])];
  if (spans.length === 0) return { days: [], paidMicros: 0, starts: 0, crashes: 0, atLeast: false };
  const oldest = Math.min(...spans.map((s) => s.from));
  const pauses = pausesOf(closed, spans.map((s) => s.from), audit, now).map(([from, to]) => ({ from, to, kind: "paused" }));
  const asked = list(questions).flatMap((q) => { const at = msOf(q?.askedAt); const kind = ASKED_KINDS[q?.state]; return at === null || at > now || kind === undefined ? [] : [{ at, kind }]; });
  const crashed = closed.filter((s) => CRASH_REASONS.includes(s.reason)).map((s) => ({ at: s.to, kind: "crash", reason: s.reason }));
  const days = [];
  for (let day = today; day >= Math.max(first, dayOf(oldest)); day -= DAY_MS) {
    const end = Math.min(day + DAY_MS, now);
    const within = (list_) => list_.filter((p) => p.from < end && p.to > day).map((p) => ({ ...p, from: Math.max(p.from, day), to: Math.min(p.to, end) }));
    const mine = closed.filter((s) => dayOf(s.from) === day);
    const settled = mine.every((s) => Number.isSafeInteger(s.settledMicros) || keyless(s, side) || side !== "model") ? mine.reduce((n, s) => n + (s.settledMicros ?? 0), 0) : null;
    days.push({
      dayMs: day,
      parts: [...within(spans), ...within(pauses)].sort((a, b) => a.from - b.from),
      events: [...crashed, ...asked].filter((e) => e.at >= day && e.at <= end && dayOf(e.at) === day).sort((a, b) => a.at - b.at),
      paidMicros: day === today && side === "model" ? todayMicros : settled,
    });
  }
  const inWeek = closed.filter((s) => s.from >= first);
  return {
    days,
    paidMicros: days.some((d) => d.paidMicros === null) ? null : days.reduce((n, d) => n + d.paidMicros, 0),
    starts: inWeek.length + (began !== null && began >= first && began <= now ? 1 : 0),
    // A viewer's segments do not say why they ended, so how many crashed is not known to them.
    crashes: inWeek.some((s) => typeof s.reason !== "string") ? null : inWeek.filter((s) => CRASH_REASONS.includes(s.reason)).length,
    atLeast: full === true && oldest >= first,
  };
}
