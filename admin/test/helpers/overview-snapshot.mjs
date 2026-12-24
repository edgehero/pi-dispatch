import { DEFER_BUCKETS } from "@edgehero/pi-dispatch/defer-reasons";

/**
 * One snapshot of a deployment at a fixed instant, as the fleet's reader gives it, for the tests that call a panel of Home, the
 * overview or System (issue #1360) with a canned view: three hosts, eleven waiting jobs (one of each reason the readers know),
 * the day's runs and caps. Nothing here reads a Valkey or the wall clock.
 */
export const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
export const M = 60_000;
export const H = 60 * M;
export const at = (hh, mm) => Date.UTC(2026, 9, 8, hh, mm, 0);

export const RUNS = [
  { jobId: "gh-f0c2", kind: "github", target: "acme/web#433", project: "web", host: "mini1", outcome: "failed", reason: null, startedAt: at(15, 6), endedAt: at(15, 10), parentJobId: null },
  { jobId: "gh-2f6a", kind: "github", target: "acme/api#12", project: "api", host: "mini1", outcome: "completed", reason: "awaiting-input", startedAt: at(14, 52), endedAt: at(15, 13), parentJobId: null },
  { jobId: "gh-5d10", kind: "github", target: "acme/api#9", project: "api", host: "mini2", outcome: "failed", reason: null, startedAt: at(14, 40), endedAt: at(14, 49), parentJobId: null },
  { jobId: "gh-9575", kind: "github", target: "acme/web#490", project: "web", host: "mini1", outcome: "completed", reason: null, startedAt: at(14, 35), endedAt: at(14, 57), parentJobId: null },
];

export function row(o) {
  return { queue: "pi-jobs", state: "delayed", why: null, known: false, dueAt: NOW + M, queuedAt: NOW - 10 * M, recordedAt: null, untilAt: null, project: null, projectFrom: null, host: null, holder: null, endpoint: null, budgetWhy: null, trigger: null, attempt: null, attempts: null, attemptsMade: 0, stalled: 0, kind: "github", recovery: false, schedulerNext: false, held: null, ...o };
}

export const WAITING = [
  row({ jobId: "gh-c9e1", bucket: "slot", why: "host-slot", known: true, project: "billing", host: "build3", queuedAt: NOW - 40 * M }),
  row({ jobId: "gh-d4f0", bucket: "run", why: "chained", known: true, project: "web", holder: "gh-b3d7" }),
  row({ jobId: "gh-77c1", bucket: "check", why: "wait-after", known: true, project: "web", untilAt: Date.UTC(2026, 9, 9, 7, 0), dueAt: Date.UTC(2026, 9, 9, 7, 0), queuedAt: NOW - (2 * H + 14 * M), trigger: 2, held: { since: NOW - (2 * H + 14 * M), label: "after x + ci", checks: 4, after: null, answers: [{ profile: "ci-green", answer: "hold", at: NOW - 3 * M }] } }),
  row({ jobId: "gh-71b2", bucket: "retry", why: "retry", known: true, project: "api", attempt: 2, attempts: 3, attemptsMade: 1, untilAt: NOW + 4 * M }),
  row({ jobId: "local-aa01", bucket: "pause", why: "pause-window", known: true, project: "ops", untilAt: at(20, 0) }),
  row({ jobId: "gh-bb02", bucket: "ready", why: "podman-restart", known: true, host: "build3" }),
  row({ jobId: "gh-cc03", bucket: "paused", state: "paused", queue: "pi-jobs@mini2" }),
  row({ jobId: "gh-ff06", bucket: "due", why: "host-slot", known: true, host: "build3", project: "api", dueAt: NOW - 3 * M }),
  row({ jobId: `repeat:nightly-tidy:${at(15, 30)}`, bucket: "due", kind: "local", schedulerNext: true, dueAt: at(15, 30), queuedAt: at(15, 30) }),
  row({ jobId: "gh-ee05", bucket: "unknown", why: "brand-new-why", known: false }),
  row({ jobId: "gh-dd04", bucket: "none" }),
];

export function waitingOf(rows, extra = {}) {
  const byBucket = Object.fromEntries(DEFER_BUCKETS.map((b) => [b, rows.filter((r) => r.bucket === b).length]));
  return { at: NOW, rows, scheduled: [], byBucket, byQueue: [{ queue: "pi-jobs", inLine: rows.length, scheduled: 0, truncated: false }], truncated: false, ...extra };
}

export function snapshot(over = {}) {
  return {
    queue: { pausedState: false, pausedPartial: false, counts: { waiting: 1, active: 4, delayed: 8, failed: 1 }, workers: 3, queues: 4, fleetDegraded: null },
    queueCounts: [
      { queue: "pi-jobs", paused: false, counts: { waiting: 1, delayed: 8 } },
      { queue: "pi-jobs@build3", paused: false, counts: { active: 1 } },
      { queue: "pi-jobs@mini1", paused: false, counts: { active: 2 } },
      { queue: "pi-jobs@mini2", paused: true, counts: { active: 1, paused: 1 } },
    ],
    hostBudgets: [
      { name: "build3", concurrency: "3", jobs: [{ id: "gh-4a7e", p: "billing", at: at(10, 30), o: true }, { id: "gh-e802", p: "billing", at: at(13, 39), o: false }], jobsMore: 0, staleMs: 10_000, ttlAgeMs: 5_000, skewMs: 5_000, noExpiry: false, backends: { blessed: ["podman"] } },
      { name: "mini1", concurrency: "4", jobs: [{ id: "gh-c41f", p: "web", at: at(14, 50), o: false }, { id: "gh-b3d7", p: "web", at: at(15, 27), o: false }], jobsMore: 0, staleMs: 22_000, ttlAgeMs: 8_000, skewMs: 14_000, noExpiry: false, backends: { blessed: ["local"] } },
      { name: "mini2", concurrency: "2", jobs: [{ id: "local-9e20", p: "ops", at: at(15, 33), o: false }], jobsMore: 0, staleMs: 22_000, ttlAgeMs: null, skewMs: null, noExpiry: false, backends: { blessed: ["local", "openshell"] } },
    ],
    active: [
      { jobId: "gh-e802", queue: "pi-jobs@build3", startedAt: at(13, 39), host: "build3" },
      { jobId: "gh-c41f", queue: "pi-jobs@mini1", startedAt: at(14, 50), host: "mini1" },
      { jobId: "gh-b3d7", queue: "pi-jobs@mini1", startedAt: at(15, 27), host: "mini1" },
      { jobId: "local-9e20", queue: "pi-jobs@mini2", startedAt: at(15, 33), host: "mini2" },
    ],
    budget: { day: 25, week: 165, month: 168, tokensToday: 3_120_000 },
    settings: { overlay: { dailyCap: 40, weeklyCap: 200, monthlyCap: 600, dailyTokenCap: 8_000_000, softHoldPct: 80 } },
    dollars: { rows: [
      { ledger: "deployment", name: null, window: "day", capMicros: 25_000_000, counterMicros: 15_040_000, full: false },
      { ledger: "scope", name: "project:web", window: "week", capMicros: 40_000_000, counterMicros: 10_400_000, full: false },
      { ledger: "model", name: "claude-sonnet-5-5", window: "week", capMicros: 60_000_000, counterMicros: 24_600_000, full: false },
    ] },
    spendByHour: { hours: Array.from({ length: 24 }, (_, i) => (i > 15 ? null : i >= 9 ? 400_000 * (i - 8) : 0)), unpriced: 1, floor: false, partial: false },
    softHoldToday: { count: 3, floor: false, partial: false },
    parked: [{ target: "acme/api#12", kind: "github", jobId: "gh-2f6a", parkedAt: at(15, 13), ageMs: NOW - at(15, 13), answered: false, chainCount: null, answering: false }],
    parkedUnreachable: null,
    failures24h: 2,
    refusals24h: { count: 1, top: [{ reason: "scope-cap", count: 1 }] },
    failures24hFloor: false,
    failed: { rows: [{ jobId: "gh-5d10", attemptsMade: 3, failedReason: "REASON-TEXT <b>", queue: "pi-jobs", endedAt: NOW - 50 * M, reason: null }], more: 0 },
    doctor: { hosts: [
      { name: "build3", ageMs: 72 * H, at: NOW - 72 * H, version: "4.3.1", openshell: false, every: 24, by: { uid: 1001, worker: true }, counts: { ok: 30, warn: 0, fail: 1 }, checks: [{ id: "docker.3", level: "fail", label: "Docker daemon unreachable" }], more: 0 },
      { name: "mini1", ageMs: 3 * H, at: NOW - 3 * H, version: "4.3.1", openshell: false, every: 24, by: { uid: 1001, worker: true }, counts: { ok: 40, warn: 1, fail: 0 }, checks: [{ id: "valkey.2", level: "warn", label: "another account also listens" }], more: 0 },
    ], more: 0 },
    runsDay: { runs: RUNS, floor: false, partial: false },
    runs: RUNS.map((r) => ({ ...r, startedAt: new Date(r.startedAt).toISOString(), endedAt: new Date(r.endedAt).toISOString() })),
    waiting: waitingOf(WAITING),
    schedulers: [{ key: "nightly-tidy", name: "local", pattern: "0 3 * * *", next: Date.UTC(2026, 9, 9, 3, 0), overdueMs: 0 }],
    triggers: { triggers: [{ type: "cron", id: "nightly-tidy", folder: "/srv/site", index: 0 }, { type: "label", forge: "github", index: 1 }] },
    ...over,
  };
}

export const viewOf = (snap, { role = "operator", readOnly = false, query = {}, pages = undefined, deployment = { folder: "pi-dispatch" } } = {}) => ({ page: "overview", data: { now: NOW, snapshot: snap, deployment }, role, readOnly, query, env: {}, now: NOW, ...(pages === undefined ? {} : { pages }) });
export const draw = (render, snap, opts) => String(render(viewOf(snap, opts)));

/** A sentence as a page holds it: `html` escapes its quote. */
export const esc = (text) => text.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
