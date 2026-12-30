/**
 * Spend > Capacity's report (issue #599, REQ-CAPACITY-INSIGHTS, DES-CAPACITY-FROM-RECORDS): `normCapacity` reads the slice
 * `insights-assembly.mjs` hands the page through an allowlist, and `layoutCapacityChart` lays one machine's chart out as
 * plain coordinates. The page's own marks are drawn from them in `console/panels/capacity-pulse.mjs`.
 *
 * The assembler hands over the report's buckets with every sentence and headline number already in the command's words.
 * Pure: no clock, no randomness, nothing of the worker's loaded. What is restated of the worker is held to it by
 * `capacity-chart.test.mjs`.
 */
import { escapeInterpreted } from "./panel.mjs";
import { cmpStr } from "./slice-values.mjs";
import { clip } from "./text-fit.mjs";

const DAY_MS = 24 * 60 * 60 * 1000;

// The worker's own rule for a machine's name (worker-name.mjs `WORKER_NAME_RE`), and the capacity command's last line.
export const INSIGHTS_CAPACITY_HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export const INSIGHTS_CAPACITY_JOBS_ONLY = "Jobs only: a machine busy with other work reads as idle.";
const CAPACITY_HOSTS_MAX = 20;

// The page's windows give at most 31 x 4 = 124 buckets (index.ts `INSIGHTS_CAPACITY_BUCKET_MS`) or 7 x 24 = 168; one
// more for a window that does not end on a bucket edge. A window split finer than this, or into buckets that are not
// whole minutes, is not one the page reads.
const CAPACITY_BUCKETS_MAX = 200;

const CAPACITY_COVERAGE_MAX = 12; // coverage clauses, each its own line
const CAPACITY_PROJECTS_MAX = 6; // the report's top 5, then the rest summed as one
const CAPACITY_TEXT_MAX = 400;
const CAP_W = 920;
const CAP_H = 96;
const CAP_ML = 46;
const CAP_MR = 10;
const CAP_MT = 10;
const CAP_MB = 16;

/** Part of whole as a per-mille, rounded half up; 0 when there is no whole (capacity-cli `share`, restated). */
export function capShare(part, whole) {
  return whole > 0 ? Math.floor((part * 2000 + whole) / (whole * 2)) : 0;
}

/** A sentence from the assembler: escaped where a terminal or a page would act on a character, and clipped. */
function capText(v, max = CAPACITY_TEXT_MAX) {
  return typeof v === "string" && v !== "" ? clip(escapeInterpreted(v), max) : null;
}

function capInt(v) {
  return Number.isSafeInteger(v) && v >= 0 ? v : null;
}

/** One bucket, or null when any of its numbers is not one the report can give (it is then drawn as no data). */
function normCapBucket(b, win) {
  if (b === null || typeof b !== "object") return null;
  const fromMs = Number.isSafeInteger(b.fromMs) ? b.fromMs : null;
  if (fromMs === null || fromMs < win.fromMs || fromMs >= win.toMs) return null;
  const len = Math.min(win.bucketMs, win.toMs - fromMs);
  const coveredMs = capInt(b.coveredMs);
  const busyMs = capInt(b.busyMs);
  const peak = capInt(b.peak);
  if (coveredMs === null || coveredMs > len || busyMs === null || busyMs > coveredMs || peak === null || peak > 100_000) return null;
  const fullMs = b.fullMs === null ? null : capInt(b.fullMs);
  if (b.fullMs !== null && (fullMs === null || fullMs > coveredMs)) return null;
  const avgMilli = b.avgMilli === null ? null : capInt(b.avgMilli);
  if (b.avgMilli !== null && avgMilli === null) return null;
  return { fromMs, coveredMs, busyMs, fullMs, peak, avgMilli: coveredMs > 0 ? Math.min(avgMilli ?? 0, peak * 1000) : null };
}

/** The headline words, each a string or null; the projects a list. Nothing else is read. */
function normCapFacts(f) {
  if (f === null || typeof f !== "object") return null;
  const busy = capText(f.busy, 12);
  const idle = capText(f.idle, 12);
  const avg = capText(f.avg, 16);
  if (busy === null || idle === null || avg === null) return null;
  return {
    busy,
    idle,
    missing: capText(f.missing, 12),
    avg,
    slots: Number.isSafeInteger(f.slots) && f.slots >= 1 ? f.slots : null,
    peak: capInt(f.peak) ?? 0,
    full: capText(f.full, 12),
    memory: capText(f.memory, 120),
    cpu: capText(f.cpu, 120),
    cpuUsed: capText(f.cpuUsed, 120),
    wait: capText(f.wait, 120),
    projects: (Array.isArray(f.projects) ? f.projects : []).slice(0, CAPACITY_PROJECTS_MAX).map((p) => capText(p, 80)).filter((p) => p !== null),
  };
}

/**
 * The capacity slice, allowlisted: the window (three integers), at most CAPACITY_HOSTS_MAX hosts by name (the worker
 * name rule; anything else dropped and counted), each with its buckets, its words, its caveats and its state (history
 * not shared, no history, or numbers), and the coverage sentence. Null for a payload without the slice (no section),
 * `{ unreachable }` for a read that failed or a window that is not one.
 *
 * `factsOf` (issue #1759) is for a copy that has a machine's hours and not its words, an agent's: given a machine and the window it answers the
 * words that follow from the hours, or null where there are none. Such a machine has no history here, unless its copy says that it has none.
 */
export function normCapacity(v, { factsOf = null } = {}) {
  if (v === null || v === undefined || typeof v !== "object") return null;
  if (typeof v.unreachable === "string") return { unreachable: capText(v.unreachable, 240) ?? "unknown" };
  if (v.noTime === true) return { noTime: true, fromMs: Number.isSafeInteger(v.fromMs) && Math.abs(v.fromMs) <= 8.64e15 ? v.fromMs : null };
  const w = v.window !== null && typeof v.window === "object" ? v.window : {};
  const win = { fromMs: w.fromMs, toMs: w.toMs, bucketMs: w.bucketMs };
  if (![win.fromMs, win.toMs, win.bucketMs].every(Number.isSafeInteger) || win.fromMs >= win.toMs || Math.abs(win.fromMs) > 8.64e15 || Math.abs(win.toMs) > 8.64e15) return { unreachable: "the report's window is not readable" };
  // whole minutes, and few enough buckets to draw: a "0m" bucket, or ten thousand slivers, is not a chart
  if (win.bucketMs < 60_000 || win.bucketMs % 60_000 !== 0 || Math.ceil((win.toMs - win.fromMs) / win.bucketMs) > CAPACITY_BUCKETS_MAX) return { unreachable: "the report's buckets are not readable" };
  const all = Array.isArray(v.hosts) ? v.hosts : [];
  const valid = all.filter((h) => h !== null && typeof h === "object" && typeof h.name === "string" && INSIGHTS_CAPACITY_HOST_NAME.test(h.name));
  // A name the slice holds twice (a report never does) is drawn neither time: which one to believe cannot be told.
  const times = new Map();
  for (const h of valid) times.set(h.name, (times.get(h.name) ?? 0) + 1);
  const unique = valid.filter((h) => times.get(h.name) === 1);
  const normed = unique.map((h) => {
    const buckets = (Array.isArray(h.buckets) ? h.buckets : []).map((b) => normCapBucket(b, win)).filter((b) => b !== null).sort((a, b) => a.fromMs - b.fromMs);
    const kept = [];
    for (const b of buckets) if (kept.length < CAPACITY_BUCKETS_MAX && (kept.length === 0 || kept[kept.length - 1].fromMs !== b.fromMs)) kept.push(b);
    const base = {
      name: h.name,
      fromMs: Number.isSafeInteger(h.fromMs) ? h.fromMs : null,
      truncated: h.truncated === true,
      slots: Number.isSafeInteger(h.slots) && h.slots >= 1 && h.slots <= 100_000 ? h.slots : null,
      buckets: kept,
    };
    const notShared = capText(h.notShared);
    if (notShared !== null) return { ...base, state: "not-shared", notShared };
    const facts = normCapFacts(h.facts);
    if (h.empty !== true && facts === null && factsOf !== null) {
      const own = factsOf(base, win);
      return own === null ? { ...base, state: "not-shared", notShared: null } : { ...base, state: "numbers", facts: own, caveats: [], notes: null, fromHours: true };
    }
    if (h.empty === true || facts === null) return { ...base, state: "empty" };
    const caveats = (Array.isArray(h.caveats) ? h.caveats : []).slice(0, 12).map((c) => capText(c)).filter((c) => c !== null);
    return { ...base, state: "numbers", facts, caveats, notes: capText(h.notes, 600) };
  });
  // The hosts with numbers first, then those with none here, then those whose history is not here, each by name: the
  // cap must never hide the one host that ran something behind twenty that did not. What it leaves out is counted by kind.
  const rank = { numbers: 0, empty: 1, "not-shared": 2 };
  normed.sort((a, b) => rank[a.state] - rank[b.state] || cmpStr(a.name, b.name));
  const hosts = normed.slice(0, CAPACITY_HOSTS_MAX);
  const left = normed.slice(CAPACITY_HOSTS_MAX);
  const notDrawn = { numbers: 0, empty: 0, "not-shared": 0, unnamed: all.length - valid.length, repeated: [...times.values()].filter((n) => n > 1).length };
  for (const h of left) notDrawn[h.state]++;
  const coverage = (Array.isArray(v.coverage) ? v.coverage : [v.coverage]).slice(0, CAPACITY_COVERAGE_MAX).map((c) => capText(c)).filter((c) => c !== null);
  return { window: win, truncated: v.truncated === true, coverage, hosts, notDrawn, noRun: capText(v.noRun) ?? "no host ran a job in this window" };
}

/**
 * Pure geometry for one host's row of the capacity chart, exported so its invariants are testable as numbers: a fixed
 * time axis from the window's start to `nowMs` (so a quiet week is visible, never compressed), one bar per bucket over
 * the part of it the history covers (a bucket's covered part is its end, from the host's history start on), its height
 * the jobs running there at once on average, a tick at its peak, the host's slot count as a line; and NO DATA, every
 * stretch of the axis no bucket vouches for, as its own rectangles, each of a kind: `before` the host's history starts
 * (`host.fromMs`), `after` the report was read (`toMs`, when `nowMs` is later), and `dropped` (a bucket the page could
 * not read). No data is never a bar of zero: an idle stretch has no bar and no hatch, a stretch without data is hatched.
 * A bucket past `nowMs` (a report read after the page's instant) is cut at it, never drawn over earlier time. The x
 * labels sit at UTC midnights, every day or every few days so at most eight show.
 */
export function layoutCapacityChart(host, { fromMs, toMs, bucketMs, nowMs, width, height } = {}) {
  const w = Number.isFinite(width) && width > 100 ? width : CAP_W;
  const h = Number.isFinite(height) && height > 40 ? height : CAP_H;
  const plot = { x: CAP_ML, y: CAP_MT, w: w - CAP_ML - CAP_MR, h: h - CAP_MT - CAP_MB };
  const start = Number.isFinite(fromMs) ? fromMs : 0;
  const end = Number.isFinite(nowMs) && nowMs > start ? nowMs : Number.isFinite(toMs) && toMs > start ? toMs : start + 1;
  const readEnd = Number.isFinite(toMs) ? toMs : end;
  const step = Number.isFinite(bucketMs) && bucketMs > 0 ? bucketMs : end - start;
  const xOf = (t) => plot.x + ((Math.min(end, Math.max(start, t)) - start) / (end - start)) * plot.w;
  const buckets = Array.isArray(host?.buckets) ? host.buckets : [];
  const slots = Number.isSafeInteger(host?.slots) && host.slots >= 1 ? host.slots : null;
  const covStart = Number.isFinite(host?.fromMs) ? Math.max(start, host.fromMs) : start;
  const covered = [];
  const drawn = [];
  for (const b of buckets) {
    if (!(b.coveredMs > 0)) continue;
    // the bucket's covered part in its OWN time: its last `coveredMs`, up to the read; then cut to the axis
    const own = Math.min(b.fromMs + step, readEnd);
    const lo = Math.max(start, own - b.coveredMs);
    const hi = Math.min(own, end);
    if (!(hi > lo)) continue;
    covered.push([lo, hi]);
    drawn.push({ b, lo, hi, partial: hi - lo < Math.min(step, readEnd - b.fromMs) });
  }
  let top = Math.max(slots ?? 0, 1);
  for (const d of drawn) top = Math.max(top, d.b.peak, Math.ceil((d.b.avgMilli ?? 0) / 1000));
  const scaleMax = top;
  const yOf = (n) => plot.y + plot.h - (Math.min(n, scaleMax) / scaleMax) * plot.h;
  const bars = drawn.map(({ b, lo, hi, partial }) => {
    const x = xOf(lo);
    const y = yOf((b.avgMilli ?? 0) / 1000);
    return { x, w: xOf(hi) - x, y, h: plot.y + plot.h - y, peakY: b.peak > 0 ? yOf(b.peak) : null, bucket: b, partial };
  });
  covered.sort((a, b) => a[0] - b[0]);
  const holes = [];
  let at = start;
  for (const [lo, hi] of covered) {
    if (lo > at) holes.push([at, lo]);
    at = Math.max(at, hi);
  }
  if (at < end) holes.push([at, end]);
  // each hole cut at the history's start and at the read, so every piece is of one kind
  const gaps = [];
  for (const [lo, hi] of holes) {
    const cuts = [lo, ...[covStart, readEnd].filter((t) => t > lo && t < hi).sort((a, b) => a - b), hi];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [a, z] = [cuts[k], cuts[k + 1]];
      const kind = z <= covStart ? "before" : a >= readEnd ? "after" : "dropped";
      if (xOf(z) - xOf(a) > 0) gaps.push({ fromMs: a, toMs: z, kind, x: xOf(a), w: xOf(z) - xOf(a) });
    }
  }
  const limit = slots !== null ? { y: yOf(slots), label: `${slots} slot${slots === 1 ? "" : "s"}` } : null;
  const yTicks = slots === scaleMax ? [] : [{ y: yOf(scaleMax), label: String(scaleMax) }];
  // UTC midnights inside the axis, every `every` days (counted from the epoch, so a page reloaded later keeps its ticks)
  const days = (end - start) / DAY_MS;
  const every = [1, 2, 7, 14, 28].find((d) => days / d <= 8) ?? Math.ceil(days / 8);
  const xLabels = [];
  for (let t = Math.ceil(start / DAY_MS) * DAY_MS; t <= end && xLabels.length < 64; t += DAY_MS) {
    if (Math.round(t / DAY_MS) % every === 0) xLabels.push({ x: xOf(t), at: t, label: utcDateStr(t).slice(5) });
  }
  return { plot, bars, gaps, limit, yTicks, xLabels, scaleMax, width: w, height: h };
}

function utcDateStr(ms) {
  // toISOString throws outside the representable range, and a junk payload must not be able to
  // reach a throw through a date field.
  if (!Number.isFinite(ms) || Math.abs(ms) > 8.64e15) return "?";
  return new Date(ms).toISOString().slice(0, 10);
}
