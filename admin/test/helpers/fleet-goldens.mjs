/** #748: exceptional Fleet, host and venue states, rendered by the production page table. */
import { ownProbes } from "../../src/health-view.mjs";
import assert from "node:assert/strict";
import { DEFER_BUCKETS, DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { parseHostBackends } from "@edgehero/pi-dispatch/backends";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { noSnapshotFleet, RUNS_PAGE_IN_OUTAGE } from "./no-snapshot.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;
const host = (over = {}) => ({
  name: "build3", version: "4.3.1", startedAt: String(NOW - 5 * HOUR), pid: "4242", concurrency: "3",
  image: "ghcr.io/edgehero/pi-dispatch-job:4.3.1", imageDigest: `sha256:${"a".repeat(64)}`, piVersion: "1.5.0", tz: "UTC",
  fpCron: "a".repeat(16), fpUsd: "b".repeat(16), fpProjects: "c".repeat(16), fpEnvelope: "none",
  caps: ["s:github", "w:ci-green"], staleMs: 2000, ttlAgeMs: 2000, skewMs: 0, noExpiry: false, routes: "true",
  jobs: [{ id: "gh-e802", p: "web", m: 8192, c: 400, at: NOW - 12 * MIN, o: false }, { id: "gh-4a7e", p: "billing", m: 8192, c: 400, at: NOW - 18 * MIN, o: true, v: "podman", s: NOW - 7 * MIN }], jobsMore: 0,
  budgetMemMiB: "24576", budgetCpuCenti: "1200", usedMemMiB: "16384", usedCpuCenti: "800", heldMemMiB: "8192", heldCpuCenti: "400", budgetRunning: "2", budgetOrphans: "1", budgetHolds: "1", waiters: "1", budgetSeed: "listed",
  budgetFrom: { memMode: "auto", cpuMode: "auto", memTotalMiB: 28672, memReserveMiB: 4096, memFloored: false, cpuTotalCenti: 1300, cpuReserveCenti: 100, cpuFloored: false },
  cpuReserve: [{ venue: "podman", status: "held", wantCenti: 1200, quotaCenti: 1200 }],
  backends: parseHostBackends("blessed=podman,openshell,openshell-bind;floor=nonRoot:enforced;os=podman:local"),
  sandboxes: [{ id: "gh-9575", v: "podman", until: NOW + 6 * HOUR, pin: false }, { id: "gh-pinned", v: "local", until: NOW - HOUR, pin: true }, { id: "gh-no-shell", v: "openshell", until: NOW + HOUR, pin: false }], sandboxesMore: 0, sandboxRetentionHours: 24,
  // Issue #1293: a worker of this release answers host requests and runs the settings its `.env` says.
  hostRequests: 1, restartNeeded: [],
  ...over,
});
const wait = (over = {}) => ({ jobId: "gh-budget", queue: "pi-jobs@build3", state: "delayed", bucket: "slot", why: "host-budget", known: true, project: "web", host: "build3", size: { memMiB: 4096, cpuCenti: 200 }, budgetWhy: "memory", queuedAt: NOW - 9 * MIN, dueAt: NOW + 9000, untilAt: NOW + 9000, recordedAt: NOW, attemptsMade: 0, stalled: 0, held: null, ...over });
const waiting = (rows, over = {}) => ({ at: NOW, rows, scheduled: [], byBucket: Object.fromEntries(DEFER_BUCKETS.map((b) => [b, rows.filter((r) => r.bucket === b).length])), byQueue: [{ queue: "pi-jobs@build3", inLine: rows.length, scheduled: 0, truncated: false }], truncated: false, ...over });
const doctor = ({ ageMs = HOUR, ...over } = {}) => ({ name: "build3", at: NOW - ageMs, ageMs, version: "4.3.1", every: 24, by: { uid: 1001, worker: true }, counts: { ok: 40, warn: 1, fail: 1 }, checks: [{ id: "docker.39", level: "fail", label: "The job image is missing on this host", fix: "Pull the job image on this host, then run doctor again." }, { id: "docker.40", level: "warn", label: "The CPU reserve is not held", fix: "Set the host CPU quota, then run doctor again." }, { id: "provider.key", level: "ok" }], more: 0, ...over });
const snapshot = (over = {}) => ({
  now: NOW, hostsReadAt: NOW - 2000, valkey: "redis://valkey:6379",
  // Issue #1356: the lanes of work in flight, read whole and empty (only Home draws them).
  work: { read: "whole", lanes: Object.fromEntries(["line", "work", "you", "review", "merge", "done"].map((lane) => [lane, { count: 0, refs: [], oldestSince: null, spentMicros: null }])), items: [], projects: 0, byItem: {} },
  queue: { pausedState: false, pausedPartial: false, counts: { waiting: 2, active: 4, delayed: 3, paused: 0, failed: 3 }, workers: 3, queues: 4 },
  queueCounts: [{ queue: "pi-jobs", paused: false, counts: { waiting: 1, active: 0, delayed: 1, paused: 0, failed: 3 } }, { queue: "pi-jobs@build3", paused: false, counts: { waiting: 1, active: 1, delayed: 2, paused: 0, failed: 0 } }, { queue: "pi-jobs@mini1", paused: false, counts: { waiting: 0, active: 2, delayed: 1, paused: 0, failed: 0 } }, { queue: "pi-jobs@mini2", paused: false, counts: { waiting: 0, active: 1, delayed: 0, paused: 0, failed: 0 } }],
  hostBudgets: [host(), host({ name: "mini1", concurrency: "4", jobs: [{ id: "gh-b3d7", p: "web", m: 4096, c: 200, at: NOW - 12 * MIN, o: false }, { id: "gh-c41f", p: "web", m: 2048, c: 100, at: NOW - 41 * MIN, o: false }], budgetMemMiB: "16384", budgetCpuCenti: "800", usedMemMiB: "6144", usedCpuCenti: "300", budgetRunning: "2", budgetOrphans: "0", budgetHolds: "0", heldMemMiB: "0", heldCpuCenti: "0", waiters: "0", backends: parseHostBackends("blessed=local"), sandboxes: [], cpuReserve: [{ venue: "local", status: "held", wantCenti: 800, quotaCenti: 800 }] }), host({ name: "mini2", concurrency: "2", jobs: [{ id: "local-9e20", p: "ops", at: NOW - 6 * MIN, o: false }], budgetMemMiB: "off", budgetCpuCenti: "off", usedMemMiB: "0", usedCpuCenti: "0", budgetRunning: "1", budgetOrphans: "0", heldMemMiB: "0", heldCpuCenti: "0", waiters: "0", backends: parseHostBackends("blessed=local,openshell,openshell-bind;os=docker:local"), sandboxes: [] })], active: [{ jobId: "gh-e802", queue: "pi-jobs@build3", host: "build3", project: "web", size: { memMiB: 8192, cpuCenti: 400 }, startedAt: NOW - 12 * MIN, progress: { turn: 7, phase: { index: 1, count: 3 } } }, { jobId: "gh-b3d7", queue: "pi-jobs@mini1", host: "mini1", project: "web", startedAt: NOW - 12 * MIN, progress: { turn: 7, phase: { index: 1, count: 4 } } }, { jobId: "gh-c41f", queue: "pi-jobs@mini1", host: "mini1", project: "web", startedAt: NOW - 41 * MIN, progress: { absent: true } }, { jobId: "local-9e20", queue: "pi-jobs@mini2", host: "mini2", project: "ops", startedAt: NOW - 6 * MIN, progress: { absent: true } }],
  waiting: waiting([wait()]),
  held: { rows: [{ jobId: "gh-held", project: "web", target: "acme/web#88", label: "after 2026-10-09T03:00:00Z + ci-green", waitedMs: 25 * MIN, checks: 14, after: NOW + 3 * HOUR, answers: [{ profile: "ci-green", answer: "hold", at: NOW - MIN }] }], more: 0 },
  failed: { rows: [{ jobId: "gh-failed", queue: "pi-jobs", hasRecord: true, reason: "job-image-missing", outcome: "policy", target: "acme/web#90", attemptsMade: 3, attempts: 3, endedAt: NOW - HOUR, failedReason: "The job image is missing" }, { jobId: "gh-no-reason", queue: "pi-jobs", hasRecord: true, outcome: "failed", reason: null, target: "acme/api#12", attemptsMade: 3, attempts: 3, endedAt: NOW - 2 * HOUR }, { jobId: "gh-no-record", queue: "pi-jobs", hasRecord: false, reason: null, attemptsMade: 1, attempts: 3, endedAt: NOW - 3 * HOUR }], more: 0 },
  schedulers: [{ key: "nightly-tidy", name: "local", pattern: "0 3 * * *", next: NOW + 3 * HOUR, overdueMs: 0, project: "web" }, { key: "pm-weekly", name: "local", pattern: "0 6 * * 1", next: NOW + 3 * 24 * HOUR, overdueMs: 0, project: "ops" }], schedulerStalls: {}, schedulerStallMax: 3,
  doctor: { hosts: [doctor(), doctor({ name: "mini1", ageMs: 72 * HOUR, counts: { ok: 41, warn: 1, fail: 0 }, checks: [{ id: "env.1", level: "warn", label: "This doctor result is older than two intervals", fix: "Run doctor again on this host." }] }), doctor({ name: "mini2", counts: { ok: 43, warn: 0, fail: 0 }, checks: [{ id: "image.1", level: "ok" }] })], more: 0 }, scopedLimits: { limits: [{ scope: "project:web", hostShare: 50, minJobs: 1 }] }, projects: { projects: [{ id: "web", hostShare: 50, minJobs: 1, members: ["github:acme/web"] }] },
  triggers: { triggers: [{ type: "cron", id: "nightly-tidy", folder: "/srv/web", project: "web" }] }, parked: [], settings: { overlay: {} }, ...over,
});

export const FLEET_CARD_SNAPSHOT = snapshot;

const capacity = () => ({ window: { fromMs: NOW - 7 * 24 * HOUR, toMs: NOW, bucketMs: HOUR }, truncated: false, coverage: ["History from the fleet run mirror"], hosts: [{ name: "build3", slots: 3, fromMs: NOW - 6 * 24 * HOUR, truncated: false, facts: { busy: "64%", idle: "36%", missing: "14%", avg: "1.4", peak: 3, slots: 3, full: "21%", wait: "p50 9s, p95 1m (12 runs)", memory: "memory 60% of the 24 GiB budget", cpu: "CPU 58% of the 12 core budget", cpuUsed: "42% of the host's 13 CPUs", projects: ["web 32h", "billing 14h"] }, caveats: ["1 orphaned container counted as busy"], notes: "Jobs only, not a machine utilization measurement", buckets: Array.from({ length: 168 }, (_, i) => ({ fromMs: NOW - (168 - i) * HOUR, coveredMs: i < 24 ? 0 : HOUR, busyMs: i < 24 ? 0 : 35 * MIN, fullMs: i % 9 ? 0 : 10 * MIN, peak: i < 24 ? 0 : 1 + i % 3, avgMilli: i < 24 ? 0 : 500 + i % 4 * 500 })) }] });

/** Issue #1316: build3 is this console's machine here, and its row advertises two probes: one it declares, one its worker has from before. */
const PROBED = () => snapshot({ doctorSelf: "build3", hostBudgets: [host({ caps: ["b:local", "h:error-rate", "h:old-count"], capsSeen: true })] });
/** Its settings file as an operator reads it: the probe its worker has, and one added since it started. */
const PROBES = Object.freeze({ state: "read", probes: [{ name: "error-rate", path: "/srv/pi/probes/error-rate.sh" }, { name: "coverage", path: "/srv/pi/probes/coverage.sh" }] });

async function draw(page, { role = "operator", name = "build3", snap = snapshot(), plan = null, history = [], readOnly = false, cap = capacity(), fleet = null, asks = [], consoleVersion = null, zones = null, elsewhere = null, probes = null, granted = true } = {}) {
  const parsed = parsePageQuery(page, page === "fleet" ? "" : new URLSearchParams({ name }));
  assert.ok(parsed.query, parsed.refusal);
  const data = await loadPageData(page, parsed.query, { now: () => NOW, fleet: fleet ?? { snapshot: async () => snap, runsPage: async () => ({ runs: history, mirror: "ok", next: null }), parkedCount: async () => 0, ...(probes === null ? {} : { healthProbes: () => ({ host: "build3", ...probes }) }) }, ...(probes === null ? {} : { setupGranted: () => granted }), killSwitchPlan: () => plan, hostCapacity: async () => cap, hostAsks: () => asks, ...(consoleVersion ? { consoleVersion } : {}), ...(zones === null ? {} : { scheduleZones: async () => zones }), ...(elsewhere === null ? {} : { elsewhereAsks: async () => elsewhere }) }, probes === null ? {} : { role });
  const result = await renderPage(page, { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200, `${page}/${name}`);
  return String(result.html);
}
/**
 * Issue #1359 (row 11), the WorkJobs card's part: schedules that do not fire here. Held: build3's triggers file differs from mini1's,
 * this console's machine, so every schedule is held and Copy goes to build3. Apart: the machines agree, docs-nightly is installed
 * nowhere (its folder on no machine that is up) and pm-weekly is build3's, whose Fire now its worker takes.
 */
const HELD_HOSTS = () => snapshot().hostBudgets.map((h) => (h.name === "build3" ? { ...h, fpCron: "b".repeat(16) } : h));
const APART_TRIGGERS = Object.freeze({ triggers: [{ type: "cron", id: "nightly-tidy", index: 0, name: "Nightly tidy", folder: "/srv/web", project: "web" }, { type: "cron", id: "pm-weekly", index: 1, name: "Weekly report", folder: "/srv/ops", project: "ops" }, { type: "cron", id: "docs-nightly", index: 2, name: "Docs nightly", folder: "/srv/docs", project: "docs" }] });
const ZONES = Object.freeze({ "nightly-tidy": { zone: "UTC", hosts: ["build3", "mini1"] }, "pm-weekly": { zone: "UTC", hosts: ["build3"] }, "docs-nightly": { zone: null, hosts: [] } });
const states = {
  "fleet-schedules-held.operator": () => draw("fleet", { snap: snapshot({ hostBudgets: HELD_HOSTS(), doctorSelf: "mini1", triggers: APART_TRIGGERS }), zones: ZONES, elsewhere: [] }),
  "fleet-schedules-held.viewer": () => draw("fleet", { role: "viewer", snap: snapshot({ hostBudgets: HELD_HOSTS(), doctorSelf: "mini1", triggers: APART_TRIGGERS }), zones: ZONES }),
  "fleet-schedules-apart.operator": () => draw("fleet", { snap: snapshot({ doctorSelf: "mini1", triggers: APART_TRIGGERS }), zones: ZONES, elsewhere: [] }),
  // build3's triggers file is still a copy a console made, its own kept: Put back on Fleet's schedules too.
  "fleet-schedules-put-back.operator": () => draw("fleet", { snap: snapshot({ doctorSelf: "mini1", triggers: APART_TRIGGERS, hostBudgets: snapshot().hostBudgets.map((h) => (h.name === "build3" ? { ...h, putBack: { before: "a3".repeat(32), copy: "c4".repeat(32) } } : h)) }), zones: ZONES, elsewhere: [] }),
  "fleet-running.operator": () => draw("fleet"),
  "fleet-running.viewer": () => draw("fleet", { role: "viewer" }),
  "fleet-read-only.operator": () => draw("fleet", { readOnly: true }),
  "fleet-part-paused.operator": () => draw("fleet", { snap: snapshot({ queue: { ...snapshot().queue, pausedPartial: true }, queueCounts: snapshot().queueCounts.map((q, i) => i ? { ...q, paused: true, counts: { ...q.counts, waiting: 0, paused: 1 } } : q) }) }),
  "fleet-paused.operator": () => draw("fleet", { snap: snapshot({ queue: { ...snapshot().queue, pausedState: true }, queueCounts: snapshot().queueCounts.map((q) => ({ ...q, paused: true })) }) }),
  "fleet-two-valkeys.operator": () => draw("fleet", { plan: { disagreement: "Two Valkeys disagree: a pause reaches both; resume reaches neither until they agree.", refused: "Nothing was changed. One queue can still be resumed on the Valkey this console read it from.", resumeCommand: "pi-dispatch resume --valkey-url 'redis://deployment:6379'", resumeArgv: ["pi-dispatch", "resume", "--valkey-url", "redis://deployment:6379"], deploymentShown: "redis://deployment:6379", otherShown: "redis://valkey:6379" } }),
  "fleet-empty.viewer": () => draw("fleet", { role: "viewer", snap: snapshot({ hostBudgets: [], active: [], held: { rows: [], more: 0 }, failed: { rows: [], more: 0 }, schedulers: [], waiting: waiting([]), doctor: { hosts: [], more: 0 }, queue: { ...snapshot().queue, counts: { waiting: 0, active: 0, delayed: 0, failed: 0 } } }) }),
  "fleet-registry-unreadable.operator": () => draw("fleet", { snap: snapshot({ queue: { ...snapshot().queue, fleetDegraded: "registry" }, hostsReadAt: NOW - HOUR }) }),
  // Issue #962: a registry that was never read, as the reader answers it (`read-model-progress.test.mjs` holds the
  // shape): no host row, the shared queue alone asked and counted, so the active list is not whole
  // (`activeUnreachable`), no doctor result for no named host; and the stall counters unread. Not a fleet with no host,
  // not "Nothing is running.", not 0 stalls. Then no snapshot at all.
  "fleet-registry-never-read.operator": () => draw("fleet", { snap: snapshot({ hostBudgets: [], queue: { ...snapshot().queue, counts: { ...snapshot().queueCounts[0].counts }, queues: 1, fleetDegraded: "registry" }, queueCounts: [snapshot().queueCounts[0]], hostsReadAt: null, doctor: { hosts: [], more: 0 }, active: [], activeUnreachable: true, waiting: waiting([], { byQueue: [{ queue: "pi-jobs", inLine: 0, scheduled: 0, truncated: false }] }), schedulerStalls: { "nightly-tidy": null, "pm-weekly": null } }) }),
  "fleet-no-snapshot.viewer": () => draw("fleet", { role: "viewer", fleet: noSnapshotFleet() }),
  // Issue #1035: the same page for an operator, who gets the kill switch's two forms under the unread sentence, the one
  // change a page that read nothing offers; the viewer's above has none.
  "fleet-no-snapshot.operator": () => draw("fleet", { fleet: noSnapshotFleet({}, { pinned: false }) }),
  "fleet-truncated.operator": () => draw("fleet", { snap: snapshot({ waiting: waiting([wait()], { truncated: true }), held: { ...snapshot().held, more: 14 }, failed: { ...snapshot().failed, more: 8 } }) }),
  "fleet-all-reasons.operator": () => draw("fleet", { snap: snapshot({ waiting: waiting(Object.entries(DEFER_WHYS).map(([why, spec], i) => wait({ jobId: `gh-wait-${i}`, why, bucket: spec.bucket, budgetWhy: "memory" }))) }) }),
  "fleet-no-progress.operator": () => draw("fleet", { snap: snapshot({ active: snapshot().active.map((j) => ({ ...j, progress: { absent: true } })) }) }),
  // Issue #1293: a host whose worker runs older settings than its `.env` says (names only), on Fleet and on its page; a
  // doctor run asked from the console whose result is not published yet; a restart asked that the worker has not come
  // back from; and a worker from before host requests, whose buttons give way to a line and the folded command.
  "fleet-restart-needed.operator": () => draw("fleet", { snap: snapshot({ hostBudgets: [host({ restartNeeded: ["PI_CONCURRENCY", "PI_JOB_IMAGE"] }), ...snapshot().hostBudgets.slice(1)] }) }),
  "host-restart-needed.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ restartNeeded: ["PI_CONCURRENCY", "PI_JOB_IMAGE"] })] }) }),
  "host-restart-needed.viewer": () => draw("host", { role: "viewer", snap: snapshot({ hostBudgets: [host({ restartNeeded: ["PI_CONCURRENCY", "PI_JOB_IMAGE"] })] }) }),
  "host-doctor-pending.operator": () => draw("host", { asks: [{ host: "build3", op: "doctor", at: NOW - 20_000 }] }),
  "fleet-doctor-pending.operator": () => draw("fleet", { asks: [{ host: "mini2", op: "doctor", at: NOW - 20_000 }] }),
  "host-restart-asked.operator": () => draw("host", { asks: [{ host: "build3", op: "worker-restart", at: NOW - 40_000, startedAt: NOW - 5 * HOUR }] }),
  "host-no-requests.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ hostRequests: null, version: "4.3.1" })] }) }),
  "fleet-no-requests.operator": () => draw("fleet", { snap: snapshot({ hostBudgets: snapshot().hostBudgets.map((h) => ({ ...h, hostRequests: null })) }) }),
  // Issue #1293, PR 8 (and #1339): this console runs 5.7.0 and every host 4.3.1, so each host row offers Upgrade with
  // its commands folded below, a newer-release wait row's lever is "Upgrade build3 to 5.7.0", and the host's page fills
  // the release in; a viewer reads the line alone; an upgrade asked and not back yet is said; and a worker from before
  // host requests gets the line and the folded commands in the button's place.
  "fleet-upgrade.operator": () => draw("fleet", { consoleVersion: "5.7.0", snap: snapshot({ waiting: waiting([wait(), wait({ jobId: "gh-newer", why: "newer-release", bucket: "ready", newer: "job-data", declared: 17, reads: 16, release: "4.3.1", budgetWhy: undefined, size: undefined })]) }) }),
  "fleet-upgrade.viewer": () => draw("fleet", { role: "viewer", consoleVersion: "5.7.0" }),
  "fleet-upgrade-no-requests.operator": () => draw("fleet", { consoleVersion: "5.7.0", snap: snapshot({ hostBudgets: snapshot().hostBudgets.map((h) => ({ ...h, hostRequests: null })) }) }),
  "host-upgrade.operator": () => draw("host", { consoleVersion: "5.7.0" }),
  "host-upgrade-asked.operator": () => draw("host", { consoleVersion: "5.7.0", asks: [{ host: "build3", op: "upgrade", at: NOW - 90_000, startedAt: NOW - 5 * HOUR, to: "5.7.0" }] }),
  // Issue #1316: the machine's health probes, on this console's own machine and on another, and a value its worker refuses.
  "host-probes.operator": () => draw("host", { snap: PROBED(), probes: PROBES }),
  "host-probes.viewer": () => draw("host", { snap: PROBED(), probes: PROBES, role: "viewer" }),
  "host-probes-read-only.operator": () => draw("host", { snap: PROBED(), probes: PROBES, readOnly: true }),
  "host-probes-no-grant.operator": () => draw("host", { snap: PROBED(), probes: PROBES, granted: false }),
  "host-probes-elsewhere.operator": () => draw("host", { snap: { ...PROBED(), doctorSelf: "mini9" } }),
  "host-probes-unread.operator": () => draw("host", { snap: PROBED() }),
  "host-probes-refused.operator": () => draw("host", { snap: PROBED(), probes: ownProbes({ PI_HEALTH_PROBES: "error-rate:probes/error-rate.sh" }) }),
  "host-fresh.operator": () => draw("host"),
  // Issue #1321: the labels it holds, its venues in their own row, and what a person wrote about it, escaped.
  "host-labels.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ caps: ["b:local", "b:podman", "l:arch:arm64", "l:gpu", "s:prod"], capsSeen: true })], hostDescriptions: { build3: "Mac mini in the hall, <b>not</b> on the UPS" } }) }),
  "host-consumer-failed.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ consumerHealth: { state: "failed", rows: [{ role: "host", verdict: "failed", lastFetchAt: NOW - MIN, lastTakenAt: NOW - HOUR }] } })] }) }),
  "host-consumer-idle.viewer": () => draw("host", { role: "viewer", snap: snapshot({ hostBudgets: [host({ consumerHealth: { state: "healthy", rows: [{ role: "shared", verdict: "idle", lastFetchAt: NOW - 5000, lastTakenAt: null }] } })] }) }),
  "fleet-consumer-failed.operator": () => draw("fleet", { snap: snapshot({ hostBudgets: [host({ consumerHealth: { state: "failed", rows: [] } })] }) }),

  "host-capacity-missing.operator": () => draw("host", { cap: { window: { fromMs: NOW - 7 * 24 * HOUR, toMs: NOW, bucketMs: HOUR }, hosts: [], coverage: [], sourcesRead: true } }),
  "host-capacity-truncated.operator": () => draw("host", { cap: { ...capacity(), truncated: true } }),
  // Issue #1610: what each waiting job is short of, in words, at the size its automation sets; and one whose automation is not known.
  "host-waits-size.operator": () => draw("host", { snap: snapshot({ waiting: waiting([wait({ jobId: "gh-review", size: { memMiB: 6144, cpuCenti: 200 }, budgetWhy: "count" }), wait({ jobId: "gh-build", size: { memMiB: 10240, cpuCenti: 400 }, budgetWhy: "share" }), wait({ jobId: "gh-new", why: "host-slot", budgetWhy: null, size: { memMiB: 10240, cpuCenti: 400 }, sizeUnsure: true })]) }) }),
  "host-budget-off.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ budgetMemMiB: "off", budgetCpuCenti: "off" })] }) }),
  "host-budget-unknown.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ budgetMemMiB: "", budgetCpuCenti: "", budgetFrom: null, jobsUnreadable: true, jobs: null })] }) }),
  "host-budget-unseeded.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ budgetSeed: "unlisted:podman" })] }) }),
  "host-fresh.viewer": () => draw("host", { role: "viewer" }),
  "host-stale.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ staleMs: 3 * MIN, ttlAgeMs: 3 * MIN, skewMs: 40_000, noExpiry: true })] }) }),
  "host-gone.operator": () => draw("host", { snap: snapshot({ hostBudgets: [] }), history: [{ jobId: "gh-last", host: "build3", endedAt: new Date(NOW - HOUR).toISOString(), outcome: "completed" }] }),
  // Issue #844: nothing read about the hosts is not a host that has gone. No snapshot at all, then a snapshot whose
  // registry was never read; `host-gone` and `host-unknown` above are reads that showed no row.
  "host-no-snapshot.operator": () => draw("host", { fleet: noSnapshotFleet(), cap: null }),
  // The outage as the real reader answers it: the snapshot rejects, the runs page answers no run and an unreached mirror.
  "host-outage.viewer": () => draw("host", { role: "viewer", fleet: noSnapshotFleet({ runsPage: async () => ({ ...RUNS_PAGE_IN_OUTAGE }) }), cap: null }),
  "host-registry-never-read.viewer": () => draw("host", { role: "viewer", snap: snapshot({ hostBudgets: [], queue: { ...snapshot().queue, fleetDegraded: "registry" }, hostsReadAt: null, doctor: { unreachable: "registry" } }) }),
  "venue-no-snapshot.operator": () => draw("venue", { name: "openshell", fleet: noSnapshotFleet() }),
  // Issue #1073: a venue over a registry this read could not read after one that answered: its hosts are the last read's,
  // and said so ("as the registry was last read"), never "no live host".
  "venue-registry-unreadable.operator": () => draw("venue", { name: "openshell", snap: snapshot({ queue: { ...snapshot().queue, fleetDegraded: "registry" }, hostsReadAt: NOW - HOUR }) }),
  "host-unknown.viewer": () => draw("host", { role: "viewer", name: "unknown", snap: snapshot({ hostBudgets: [], doctor: { hosts: [], more: 0 } }) }),
  "host-retention-off.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ sandboxes: [], sandboxRetentionHours: 0 })] }) }),
  "host-sandboxes-unreadable.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ sandboxes: null, sandboxesMore: null })] }) }),
  "host-sandboxes-more.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ sandboxesMore: 12 })] }) }),
  "host-orphan-digest.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ jobs: [{ ...host().jobs[1], id: "sha256:0123456789abcdef" }] })] }) }),
  "host-orphan-legacy.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ jobs: [{ ...host().jobs[1], id: "container:pi-job-old" }] })] }) }),
  "host-orphan-no-venue.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ jobs: [{ ...host().jobs[1], v: undefined, s: undefined }] })] }) }),
  ...Object.fromEntries(["local", "podman", "openshell", "openshell-bind"].map((v) => [`host-orphan-${v}.operator`, () => draw("host", { snap: snapshot({ hostBudgets: [host({ jobs: [{ ...host().jobs[1], v }] })] }) })])),
  ...Object.fromEntries(["held", "no-parent", "unmanaged", "budget-unknown", "unreadable", "unset", "differs"].map((status) => [`host-reserve-${status}.operator`, () => draw("host", { snap: snapshot({ hostBudgets: [host({ cpuReserve: [{ venue: "podman", status, wantCenti: 1200, quotaCenti: status === "differs" ? 800 : null }] })] }) })])),
  ...Object.fromEntries(["local", "podman", "openshell", "openshell-bind"].flatMap((name) => ["operator", "viewer"].map((role) => [`venue-${name}.${role}`, () => draw("venue", { name, role })]))),
  ...Object.fromEntries(["local", "remote", "unknown"].map((word) => [`venue-gateway-${word}.operator`, () => draw("venue", { name: "openshell", snap: snapshot({ hostBudgets: [host({ backends: parseHostBackends(`blessed=openshell,openshell-bind;floor=nonRoot:enforced;os=podman:${word}`) })] }) })])),
  "venue-unpublished.operator": () => draw("venue", { name: "openshell", snap: snapshot({ hostBudgets: [host({ backends: null })] }) }),
  ...Object.fromEntries(Object.entries({ stale: doctor({ ageMs: 72 * HOUR }), manual: doctor({ by: { worker: false, uid: 1002 }, workerRun: { uid: 1001, at: NOW - 2 * HOUR } }), more: doctor({ more: 12 }), passing: doctor({ counts: { ok: 43, warn: 0, fail: 0 }, checks: [{ id: "docker.1", level: "ok" }] }), unreadable: { name: "build3", unreadable: true }, missing: null }).map(([key, d]) => [`host-doctor-${key}.operator`, () => draw("host", { snap: snapshot({ doctor: { hosts: d ? [d] : [], more: 0 } }) })])),
};
export const FLEET_PANEL_STATES = Object.freeze(Object.keys(states));
export const FLEET_DRAW = Object.freeze(states);
