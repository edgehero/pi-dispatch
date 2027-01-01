/** #748: exceptional Fleet, host and venue states, rendered by the production page table. */
import { relayRow } from "./relay-row.mjs";
import { ownProbes } from "../../src/health-view.mjs";
import { readerOf } from "./draw-as.mjs";
import assert from "node:assert/strict";
import { DEFER_BUCKETS, DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { parseHostBackends } from "@edgehero/pi-dispatch/backends";
import { CANNOT_WORDS } from "../../src/join-lines.mjs";
import { withGoneHosts } from "../../src/read-model.mjs";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { bound, fleetChanges, overRecord, retired, upgradeRead, upgradeRecord, valkeyAt } from "./fleet-change-fixture.mjs";
import { DISK, FULL_DISK, IMAGES, LOG, NO_IMAGE_DISK, machineReads } from "./machine-fixture.mjs";
import { loginsFixture, loginsWork } from "./logins-fixture.mjs";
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
  // Issue #1311: its model relay answers, and its GitHub jobs get the App's token.
  modelRelay: relayRow(), githubLogin: "app",
  // Issue #1632: and says the four plain settings it runs with.
  plainSettings: { PI_SANDBOX_IDLE_MINUTES: 45, PI_LOG_RETENTION_DAYS: 30, PI_EGRESS: true, PI_GLOBAL_ALLOW_EXTENSIONS: true },
  ...over,
});
const wait = (over = {}) => ({ jobId: "gh-budget", queue: "pi-jobs@build3", state: "delayed", bucket: "slot", why: "host-budget", known: true, project: "web", host: "build3", size: { memMiB: 4096, cpuCenti: 200 }, budgetWhy: "memory", queuedAt: NOW - 9 * MIN, dueAt: NOW + 9000, untilAt: NOW + 9000, recordedAt: NOW, attemptsMade: 0, stalled: 0, held: null, ...over });
const waiting = (rows, over = {}) => ({ at: NOW, rows, scheduled: [], byBucket: Object.fromEntries(DEFER_BUCKETS.map((b) => [b, rows.filter((r) => r.bucket === b).length])), byQueue: [{ queue: "pi-jobs@build3", inLine: rows.length, scheduled: 0, truncated: false }], truncated: false, ...over });
const HELD_WAIT = () => wait({ jobId: "gh-held", queue: "pi-jobs", bucket: "check", why: "wait-hold", host: null, budgetWhy: undefined, size: undefined, held: true });
const doctor = ({ ageMs = HOUR, ...over } = {}) => ({ name: "build3", at: NOW - ageMs, ageMs, version: "4.3.1", every: 24, by: { uid: 1001, worker: true }, counts: { ok: 40, warn: 1, fail: 1 }, checks: [{ id: "docker.39", level: "fail", label: "The job image is missing on this host", fix: "Pull the job image on this host, then run doctor again." }, { id: "docker.40", level: "warn", label: "The CPU reserve is not held", fix: "Set the host CPU quota, then run doctor again." }, { id: "provider.key", level: "ok" }], more: 0, ...over });
const snapshot = (over = {}) => ({
  now: NOW, hostsReadAt: NOW - 2000, valkey: "redis://valkey:6379",
  // Issue #1356: the lanes of work in flight, read whole and empty (only Home draws them).
  work: { read: "whole", lanes: Object.fromEntries(["line", "work", "you", "review", "merge", "done"].map((lane) => [lane, { count: 0, refs: [], oldestSince: null, spentMicros: null }])), items: [], projects: 0, byItem: {} },
  queue: { pausedState: false, pausedPartial: false, counts: { waiting: 2, active: 4, delayed: 3, paused: 0, failed: 3 }, workers: 3, queues: 4 },
  queueCounts: [{ queue: "pi-jobs", paused: false, counts: { waiting: 1, active: 0, delayed: 1, paused: 0, failed: 3 } }, { queue: "pi-jobs@build3", paused: false, counts: { waiting: 1, active: 1, delayed: 2, paused: 0, failed: 0 } }, { queue: "pi-jobs@mini1", paused: false, counts: { waiting: 0, active: 2, delayed: 1, paused: 0, failed: 0 } }, { queue: "pi-jobs@mini2", paused: false, counts: { waiting: 0, active: 1, delayed: 0, paused: 0, failed: 0 } }],
  hostBudgets: [host(), host({ name: "mini1", agentJobs: { antigravity: { state: "ready", venue: "local" } }, concurrency: "4", jobs: [{ id: "gh-b3d7", p: "web", m: 4096, c: 200, at: NOW - 12 * MIN, o: false }, { id: "gh-c41f", p: "web", m: 2048, c: 100, at: NOW - 41 * MIN, o: false }], budgetMemMiB: "16384", budgetCpuCenti: "800", usedMemMiB: "6144", usedCpuCenti: "300", budgetRunning: "2", budgetOrphans: "0", budgetHolds: "0", heldMemMiB: "0", heldCpuCenti: "0", waiters: "0", backends: parseHostBackends("blessed=local"), sandboxes: [], cpuReserve: [{ venue: "local", status: "held", wantCenti: 800, quotaCenti: 800 }] }), host({ name: "mini2", agentJobs: { antigravity: { state: "signed-out", venue: "local" } }, concurrency: "2", jobs: [{ id: "local-9e20", p: "ops", at: NOW - 6 * MIN, o: false }], budgetMemMiB: "off", budgetCpuCenti: "off", usedMemMiB: "0", usedCpuCenti: "0", budgetRunning: "1", budgetOrphans: "0", heldMemMiB: "0", heldCpuCenti: "0", waiters: "0", backends: parseHostBackends("blessed=local,openshell,openshell-bind;os=docker:local"), sandboxes: [] })], active: [{ jobId: "gh-e802", queue: "pi-jobs@build3", host: "build3", project: "web", size: { memMiB: 8192, cpuCenti: 400 }, startedAt: NOW - 12 * MIN, progress: { turn: 7, phase: { index: 1, count: 3 } } }, { jobId: "gh-b3d7", queue: "pi-jobs@mini1", host: "mini1", project: "web", startedAt: NOW - 12 * MIN, progress: { turn: 7, phase: { index: 1, count: 4 } } }, { jobId: "gh-c41f", queue: "pi-jobs@mini1", host: "mini1", project: "web", startedAt: NOW - 41 * MIN, progress: { absent: true } }, { jobId: "local-9e20", queue: "pi-jobs@mini2", host: "mini2", project: "ops", startedAt: NOW - 6 * MIN, progress: { absent: true } }],
  // The held job stands in its queue's line too, as the reader answers it.
  waiting: waiting([wait(), HELD_WAIT()]),
  held: { rows: [{ jobId: "gh-held", project: "web", target: "acme/web#88", label: "after 2026-10-09T03:00:00Z + ci-green", waitedMs: 25 * MIN, checks: 14, after: NOW + 3 * HOUR, answers: [{ profile: "ci-green", answer: "hold", at: NOW - MIN }] }], more: 0 },
  failed: { rows: [{ jobId: "gh-failed", queue: "pi-jobs", hasRecord: true, reason: "job-image-missing", outcome: "policy", target: "acme/web#90", attemptsMade: 3, attempts: 3, endedAt: NOW - HOUR, failedReason: "The job image is missing" }, { jobId: "gh-no-reason", queue: "pi-jobs", hasRecord: true, outcome: "failed", reason: null, target: "acme/api#12", attemptsMade: 3, attempts: 3, endedAt: NOW - 2 * HOUR }, { jobId: "gh-no-record", queue: "pi-jobs", hasRecord: false, reason: null, attemptsMade: 1, attempts: 3, endedAt: NOW - 3 * HOUR }], more: 0 },
  schedulers: [{ key: "nightly-tidy", name: "local", pattern: "0 3 * * *", next: NOW + 3 * HOUR, overdueMs: 0, project: "web" }, { key: "pm-weekly", name: "local", pattern: "0 6 * * 1", next: NOW + 3 * 24 * HOUR, overdueMs: 0, project: "ops" }], schedulerStalls: {}, schedulerStallMax: 3,
  doctor: { hosts: [doctor(), doctor({ name: "mini1", ageMs: 72 * HOUR, counts: { ok: 41, warn: 1, fail: 0 }, checks: [{ id: "env.1", level: "warn", label: "This doctor result is older than two intervals", fix: "Run doctor again on this host." }] }), doctor({ name: "mini2", counts: { ok: 43, warn: 0, fail: 0 }, checks: [{ id: "image.1", level: "ok" }] })], more: 0 }, scopedLimits: { limits: [{ scope: "project:web", hostShare: 50, minJobs: 1 }] }, projects: { projects: [{ id: "web", hostShare: 50, minJobs: 1, members: ["github:acme/web"] }] },
  triggers: { triggers: [{ type: "cron", id: "nightly-tidy", folder: "/srv/web", project: "web" }] }, parked: [], settings: { overlay: {} }, ...over,
});

/** Issue #1734, as `away-reads.mjs` gives them: build3 stopped 42 minutes ago with a run that has a checkpoint. */
export const awayWork = (over) => ({ jobId: over.runId, was: true, what: "unknown", item: null, project: "billing", keptAt: null, by: null, ...over });
export const AWAY_ROW = Object.freeze({
  name: "build3", at: NOW - 42 * 60_000, ageMs: 42 * 60_000, away: true, back: null, work: [
    awayWork({ runId: "gh-a1", jobId: "gh-a1.r1", what: "kept", keptAt: NOW - 43 * 60_000, item: "github:acme/billing#259" }),
    awayWork({ runId: "gh-a2", what: "line", was: false, moves: true, item: "github:acme/billing#261" }),
    awayWork({ runId: "gh-a3", what: "taken", item: "github:acme/api#131", project: "api", by: "mini1" }),
  ],
});
const AWAY_SNAPSHOT = (row = {}) => snapshot({ hostBudgets: snapshot().hostBudgets.filter((h) => h.name !== "build3"), away: { rows: [{ ...AWAY_ROW, ...row }] } });
const BACK_ROW = Object.freeze({
  ...AWAY_ROW, ageMs: 5_000, at: NOW - 5_000, away: false, back: { from: NOW - 62 * 60_000, at: NOW - 20 * 60_000 },
  work: [awayWork({ runId: "gh-a1", what: "on", keptAt: NOW - 63 * 60_000, item: "github:acme/billing#259" }), awayWork({ runId: "gh-a3", what: "taken", item: "github:acme/api#131", project: "api", by: "mini1" })],
});

/** Two jobs in the queue of mini4, which the registry no longer names, beside one of build3's, marked as the reader marks them. */
export const GONE_SNAPSHOT = () => snapshot({
  waiting: withGoneHosts(waiting([
    wait(), HELD_WAIT(), wait({ jobId: "gh-left", queue: "pi-jobs@mini4", state: "waiting", why: null, known: false, host: null, budgetWhy: null, dueAt: null, untilAt: null, queuedAt: NOW - 26 * HOUR }),
    wait({ jobId: "gh-left-held", queue: "pi-jobs@mini4", bucket: "check", why: "wait-hold", host: "mini4", budgetWhy: null, queuedAt: NOW - 27 * HOUR }),
  ], { byQueue: [["pi-jobs", 1], ["pi-jobs@build3", 1], ["pi-jobs@mini4", 2]].map(([queue, inLine]) => ({ queue, inLine, scheduled: 0, truncated: false })) }), { hosts: snapshot().hostBudgets }),
});

/** The same for the other pages' states, without the held job in its line. */
export const FLEET_CARD_SNAPSHOT = (over = {}) => snapshot({ waiting: waiting([wait()]), ...over });

const capacity = () => ({ window: { fromMs: NOW - 7 * 24 * HOUR, toMs: NOW, bucketMs: HOUR }, truncated: false, coverage: ["History from the fleet run mirror"], hosts: [{ name: "build3", slots: 3, fromMs: NOW - 6 * 24 * HOUR, truncated: false, facts: { busy: "64%", idle: "36%", missing: "14%", avg: "1.4", peak: 3, slots: 3, full: "21%", wait: "p50 9s, p95 1m (12 runs)", memory: "memory 60% of the 24 GiB budget", cpu: "CPU 58% of the 12 core budget", cpuUsed: "42% of the host's 13 CPUs", projects: ["web 32h", "billing 14h"] }, projectMs: [{ project: "web", runMs: 32 * HOUR }, { project: "billing", runMs: 14 * HOUR }], caveats: ["1 orphaned container counted as busy"], notes: "Jobs only, not a machine utilization measurement", buckets: Array.from({ length: 168 }, (_, i) => ({ fromMs: NOW - (168 - i) * HOUR, coveredMs: i < 24 ? 0 : HOUR, busyMs: i < 24 ? 0 : 35 * MIN, fullMs: i % 9 ? 0 : 10 * MIN, peak: i < 24 ? 0 : 1 + i % 3, avgMilli: i < 24 ? 0 : 500 + i % 4 * 500 })) }] });

/** Issue #1316: build3 is this console's machine here, and its row advertises two probes: one it declares, one its worker has from before. */
const PROBED = () => snapshot({ doctorSelf: "build3", hostBudgets: [host({ caps: ["b:local", "h:error-rate", "h:old-count"], capsSeen: true })] });
/** Its settings file as an operator reads it: the probe its worker has, and one added since it started. */
const PROBES = Object.freeze({ state: "read", probes: [{ name: "error-rate", path: "/srv/pi/probes/error-rate.sh" }, { name: "coverage", path: "/srv/pi/probes/coverage.sh" }] });

/** Issue #1762: what Add a machine reads of its lines (`join-lines.mjs` `view`). */
export const joins = (over = {}) => ({ cannot: null, words: null, address: "10.0.0.5", addresses: [], waiting: [], opened: [], came: [], undone: null, own: {}, sendable: [], sendUnread: false, sent: {}, ...over });
export const LINE = (over = {}) => ({ user: "machine-00000001", at: NOW - 20_000, until: NOW + 59 * MIN, code: "K7QX-9M2D-4TFA", ...over });
export const SENDS = [{ id: "provider:openrouter", kind: "provider", name: "openrouter" }, { id: "forge:gitlab", kind: "forge", name: "gitlab" }];

async function draw(page, { role = "operator", name = page === "venues" ? null : "build3", q = null, locks = null, snap = snapshot(), plan = null, history = [], readOnly = false, cap = capacity(), fleet = null, over = {}, asks = [], consoleVersion = null, zones = null, elsewhere = null, setupGranted = false, machine = {}, sandboxHosts = null, changes = null, probes = null, granted = true, loginText = null, joinLines = null } = {}) {
  role = readerOf(page, role);
  const parsed = parsePageQuery(page, new URLSearchParams(q ?? (name === null || ["fleet", "jobs", "locks", "upgrade"].includes(page) ? "" : { name })));
  assert.ok(parsed.query, parsed.refusal);
  const data = await loadPageData(page, parsed.query, { now: () => NOW, fleet: fleet ?? { snapshot: async () => snap, runsPage: async () => ({ runs: history, mirror: "ok", next: null }), parkedCount: async () => 0, ...(probes === null ? {} : { healthProbes: () => ({ host: "build3", ...probes }) }), ...(locks === null ? {} : { locks: async () => locks }), ...over }, killSwitchPlan: () => plan, hostCapacity: async () => cap, hostAsks: () => asks, setupGranted: () => setupGranted || (probes !== null && granted), ...(machine === null ? {} : { machine: machineReads(machine) }), ...(sandboxHosts === null ? {} : { sandboxes: { hosts: () => ({ config: { hosts: sandboxHosts } }) } }), ...(consoleVersion ? { consoleVersion } : {}), ...(changes === null ? {} : { fleetChanges: fleetChanges(changes) }), ...(loginText === null ? {} : { loginText }), ...(joinLines === null ? {} : { joinLines: { words: CANNOT_WORDS, view: async () => joinLines, machines: async () => joinLines } }), ...(zones === null ? {} : { scheduleZones: async () => zones }), ...(elsewhere === null ? {} : { elsewhereAsks: async () => elsewhere }) }, { role, readOnly });
  const result = await renderPage(page, { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200, `${page}/${q ?? name}`);
  return String(result.html);
}
/**
 * Issue #1359 (row 11), the WorkJobsCalm card's part: schedules that do not fire here. Held: build3's triggers file differs from mini1's,
 * this console's machine, so every schedule is held and Copy goes to build3. Apart: the machines agree, docs-nightly is installed
 * nowhere (its folder on no machine that is up) and pm-weekly is build3's, whose Fire now its worker takes.
 */
const HELD_HOSTS = () => snapshot().hostBudgets.map((h) => (h.name === "build3" ? { ...h, fpCron: "b".repeat(16) } : h));
const APART_TRIGGERS = Object.freeze({ triggers: [{ type: "cron", id: "nightly-tidy", index: 0, name: "Nightly tidy", folder: "/srv/web", project: "web" }, { type: "cron", id: "pm-weekly", index: 1, name: "Weekly report", folder: "/srv/ops", project: "ops" }, { type: "cron", id: "docs-nightly", index: 2, name: "Docs nightly", folder: "/srv/docs", project: "docs" }] });
const ZONES = Object.freeze({ "nightly-tidy": { zone: "UTC", hosts: ["build3", "mini1"] }, "pm-weekly": { zone: "UTC", hosts: ["build3"] }, "docs-nightly": { zone: null, hosts: [] } });
/** Issue #1361: five machines, one in each state the card's tiles name, and an automation whose label none of them has. */
const STATES_SNAPSHOT = () => {
  const plain = { jobs: [], budgetOrphans: "0", budgetHolds: "0", heldMemMiB: "0", heldCpuCenti: "0", usedMemMiB: "0", usedCpuCenti: "0", budgetRunning: "0", waiters: "0", sandboxes: [], capsSeen: true };
  const fine = (name) => doctor({ name, counts: { ok: 43, warn: 0, fail: 0 }, checks: [] });
  return snapshot({
    hostBudgets: [
      host({ ...plain, name: "build3", staleMs: 3 * MIN, ttlAgeMs: 3 * MIN, caps: ["b:local", "l:arch:amd64"] }),
      host({ ...plain, name: "gpu1", caps: ["b:local", "l:gpu", "l:arch:arm64"], consumerHealth: { state: "healthy", rows: [], hold: { text: "Docker's disk /var/lib/docker has 9 GiB left and jobs start again at 15 GiB", since: NOW - 20 * MIN } } }),
      // Issue #1311: its GitHub jobs are handed a person's own login; and one whose jobs wait for a relay that is away.
      host({ ...plain, name: "mini1", caps: ["b:local"], githubLogin: "gh" }),
      host({ ...plain, name: "mini5", caps: ["b:local"], githubLogin: "gh" }),
      host({ ...plain, name: "mini6", caps: ["b:local"], modelRelay: relayRow({ state: "down", release: null }) }),
      host({ ...plain, name: "mini2", caps: ["b:local"], routes: "false" }),
      host({ ...plain, name: "mini3", caps: ["b:local", "l:gpu"], consumerHealth: { state: "failed", rows: [] } }),
    ],
    hostDescriptions: { gpu1: "Under the desk, <b>loud</b>" },
    queueCounts: ["pi-jobs", "pi-jobs@build3", "pi-jobs@gpu1", "pi-jobs@mini1", "pi-jobs@mini3"].map((queue) => ({ queue, paused: queue === "pi-jobs@mini1", counts: { waiting: queue === "pi-jobs@mini1" ? 0 : 1, active: 0, delayed: 0, paused: queue === "pi-jobs@mini1" ? 1 : 0, failed: 0 } })),
    queue: { ...snapshot().queue, pausedPartial: true, queues: 5 },
    active: [],
    waiting: waiting([wait({ jobId: "gh-disk", queue: "pi-jobs@gpu1", host: "gpu1", why: "host-slot", project: "web" }), wait({ jobId: "gh-paused", queue: "pi-jobs@mini1", host: null, state: "paused", why: "queue-paused", bucket: "paused", project: "web" })]),
    triggers: { triggers: [{ type: "issue", index: 1, id: null, name: "Triage", project: "web", forge: "github" }, { type: "label", index: 0, id: null, name: "Train the model", folder: "/srv/web", project: "web", requires: ["cuda", "arch:arm64"] }] },
    doctorSelf: "mini2",
    doctor: { hosts: [doctor({ ageMs: 72 * HOUR, counts: { ok: 43, warn: 0, fail: 0 }, checks: [] }), ...["gpu1", "mini1", "mini2", "mini3", "mini5", "mini6"].map(fine)], more: 0 },
  });
};
/** Names as long as each field takes them, and more rows than a page shows at once. */
const LONG = "a-machine-in-the-third-rack-of-the-old-hall-with-a-long-name-001";
const LONG_SNAPSHOT = () => snapshot({
  hostBudgets: Array.from({ length: 24 }, (_, i) => host({ name: i === 0 ? LONG : `mini${String(i).padStart(2, "0")}`, caps: ["b:local", ...Array.from({ length: i === 0 ? 8 : 1 }, (_v, n) => `l:a-label-of-thirty-two-letters-${n}`)], jobs: [], budgetOrphans: "0" })),
  waiting: waiting(Array.from({ length: 60 }, (_, i) => wait({ jobId: `gh-an-id-that-is-as-long-as-a-delivery-id-can-be-0123456789-${i}`, queue: `pi-jobs@${LONG}`, host: LONG, project: "a-project-whose-id-nobody-shortened-in-time" })), { truncated: true }),
  failed: { rows: Array.from({ length: 30 }, (_, i) => ({ ...snapshot().failed.rows[0], jobId: `gh-an-id-that-is-as-long-as-a-delivery-id-can-be-0123456789-${i}`, target: "an-organisation-with-a-long-name/a-repository-with-a-longer-one#123456" })), more: 8 },
  held: { rows: Array.from({ length: 8 }, (_, i) => ({ ...snapshot().held.rows[0], jobId: `gh-held-as-long-as-a-delivery-id-can-be-0123456789-${i}`, target: "an-organisation-with-a-long-name/a-repository-with-a-longer-one#123456" })), more: 12 },
});
const lock = (over = {}) => ({ name: "billing", triggers: [{ index: 1, type: "label" }], holder: null, holderOdd: false, claimLeftMs: null, waiting: 0, line: [], ...over });
const LOCKS = () => ({ unread: false, unreachable: false, locks: [lock(), lock({ name: "web-test-stack", triggers: [{ index: 0, type: "label" }], holder: { host: "build3", jobId: "gh-578" }, claimLeftMs: 31 * MIN, waiting: 2, line: [{ jobId: "gh-580", machine: null }, { jobId: "gh-581", machine: "mini1" }] })] });
const LONG_LOCKS = () => ({ unread: false, unreachable: false, locks: Array.from({ length: 40 }, (_, i) => lock({ name: `a-lock-with-the-longest-name-${String(i).padStart(2, "0")}` })) });

/**
 * Issue #1361 over #1567: jobs at work that run nothing, since their sandbox waits paused for an answer. gh-c41f on mini1 keeps its
 * memory and, for nine minutes more, the lock `web-test-stack`; gh-b3d7 beside it sleeps on disk; and local-9e20 waits by its
 * machine's row alone, its question not among the ones read. The fleet's four pages draw the same three.
 */
export const ASKING = "c4".repeat(32);
export const ASLEEP = "b3".repeat(32);
const asked = (id, jobId, target) => ({ target, project: "web", kind: "github", jobId, answered: false, chainCount: 0, pendingScan: { jobId: null }, answering: false, reason: "awaiting-input", parkedAt: new Date(NOW - 26 * MIN).toISOString(), ageMs: 26 * MIN, question: { id, state: "open", mode: "fresh", cue: "decision", cueWords: "Needs a decision", options: "free-text", generation: 1, askCount: 1 }, request: null });
export const PAUSE_WORDS = () => ({
  [ASKING]: { generation: 1, state: "lock", live: true, runId: "gh-c41f", host: "mini1", since: NOW - 6 * MIN, until: NOW + 9 * MIN, most: NOW + 47 * HOUR, keep: false, lock: { name: "web-test-stack", waiting: 2 }, hold: null },
  [ASLEEP]: { generation: 1, state: "asleep", live: true, runId: "gh-b3d7", host: "mini1", since: NOW - 26 * MIN, until: NOW + 19 * HOUR, most: NOW + 47 * HOUR, keep: false, lock: null, hold: null },
});
export const asksSnapshot = (over = {}) => {
  const waits = { "gh-c41f": { w: true }, "gh-b3d7": { w: true, m: null }, "local-9e20": { w: true, m: 4096 } };
  return snapshot({
    hostBudgets: snapshot().hostBudgets.map((h) => ({ ...h, jobs: h.jobs.map((j) => ({ ...j, ...waits[j.id] })) })),
    parked: [asked(ASKING, "gh-c41f", "acme/web#12"), asked(ASLEEP, "gh-b3d7", "acme/web#14")],
    ...over,
  });
};
export const asksReads = (words = PAUSE_WORDS()) => ({
  questionPause: { read: async (id) => (words === null ? { unread: true } : { pause: words[id] ?? null }), ofRun: async () => ({ pause: null }) },
  requestTexts: async ({ questions }) => ({ texts: Object.fromEntries(questions.map((id) => [id, { text: id === ASKING ? "Keep the old <b>webhook</b> while the new one is tried?\nThe rest of the question." : "Which of the two?" }])) }),
});
export const asksLocks = (over = {}) => ({ unread: false, unreachable: false, locks: [lock(), lock({ name: "web-test-stack", triggers: [{ index: 0, type: "label" }], holder: { host: "mini1", jobId: "gh-c41f" }, claimLeftMs: 31 * MIN, waiting: 2, line: [{ jobId: "gh-budget", madeAt: NOW - 40 * MIN, since: NOW - 4 * MIN }, { jobId: "gh-b3d7", madeAt: NOW - 12 * MIN, since: NOW - 2 * MIN }], ...over })] });
export const drawAsks = (page, { over, words, ...opts } = {}) => draw(page, { snap: asksSnapshot(over), over: asksReads(words), ...(page === "locks" ? { locks: asksLocks() } : {}), ...opts });

/** The four logins of logins-fixture.mjs on mini1 and mini2, `up` the machines that report, as `draw`'s options. */
function loginsThere(change = () => {}, up = ["mini1", "mini2"]) {
  const { status, text } = loginsFixture(NOW, change), snap = snapshot();
  loginsWork(snap);
  Object.assign(snap, { subscriptionAuth: status, hostBudgets: up.map((name) => host({ name, sandboxes: [], jobs: [] })) });
  return { snap, loginText: async () => text };
}
/** Issue #1762: machines by the name each signs in to Valkey under. */
const OWN_PASSWORDS = (users) => snapshot({ doctorSelf: "build3", hostBudgets: Object.entries(users).map(([name, valkeyUser]) => host({ name, valkeyUser })) });
/** Issue #1762: build4 came by a line: the logins of the others are not on it, and it has the settings of the machine that made it. */
export const CAME = (over = {}) => { const got = loginsThere(() => {}, ["mini1", "build4"]); Object.assign(got.snap.hostBudgets.find((h) => h.name === "build4"), { concurrency: 4, credProviders: [], valkeyUser: "machine-00000003" }, over); return got; };
/** Issue #1762: a page of Add a machine over what the lines say (`j`), on a console whose queue listens at 10.0.0.5. */
export const drawJoin = (j = {}, more = {}) => draw("host-add", { q: {}, consoleVersion: "5.9.0", changes: { valkey: valkeyAt({ listen: "10.0.0.5" }) }, joinLines: joins(j), ...more });
export const BUILD4 = Object.freeze({ user: "machine-00000003", name: "build4", at: NOW - 40_000, line: NOW - 4 * MIN });
const LIVING = () => ({ state: "read", unreadable: null, rows: [{ name: "labeler", worker: "build3", host: "build3", state: "running" }] });
const CHANGES = () => ({ changing: [{ host: "build3", op: "rename" }, { host: "mini2", op: "retire" }], ended: [retired(), retired({ host: "mini5", steps: retired().steps.map((s) => (s.step === "proxy" ? { ...s, state: "failed" } : s)) }), retired({ host: "mini1", done: false, steps: [], off: "machine-bound" }), retired({ host: "mini6", done: false })] });
const states = {
  "jobs-asks.operator": () => drawAsks("jobs"),
  "jobs-asks.viewer": () => drawAsks("jobs", { role: "viewer" }),
  "fleet-asks.operator": () => drawAsks("fleet"),
  "locks-asks.operator": () => drawAsks("locks"),
  "locks-asks.viewer": () => drawAsks("locks", { role: "viewer" }),
  // The question's word not read: the machine's row still says that the job waits, so its lock is not drawn as a running job's.
  "locks-asks-unread.operator": () => drawAsks("locks", { words: null }),
  // Valkey answered the claim with an error: who holds the lock is not known, and it is never drawn free.
  "locks-claim-unread.operator": () => draw("locks", { q: { lock: "billing" }, locks: { ...LOCKS(), locks: LOCKS().locks.map((l) => (l.name === "billing" ? { ...l, claimUnread: true, waiting: null } : l)) } }),
  "jobs-schedules-held.operator": () => draw("jobs", { snap: snapshot({ hostBudgets: HELD_HOSTS(), doctorSelf: "mini1", triggers: APART_TRIGGERS }), zones: ZONES, elsewhere: [] }),
  "jobs-schedules-held.viewer": () => draw("jobs", { role: "viewer", snap: snapshot({ hostBudgets: HELD_HOSTS(), doctorSelf: "mini1", triggers: APART_TRIGGERS }), zones: ZONES }),
  "jobs-schedules-apart.operator": () => draw("jobs", { snap: snapshot({ doctorSelf: "mini1", triggers: APART_TRIGGERS }), zones: ZONES, elsewhere: [] }),
  // build3's triggers file is still a copy a console made, its own kept: Put back on Jobs' schedules too.
  "jobs-schedules-put-back.operator": () => draw("jobs", { snap: snapshot({ doctorSelf: "mini1", triggers: APART_TRIGGERS, hostBudgets: snapshot().hostBudgets.map((h) => (h.name === "build3" ? { ...h, putBack: { before: "a3".repeat(32), copy: "c4".repeat(32) } } : h)) }), zones: ZONES, elsewhere: [] }),
  "fleet-running.operator": () => draw("fleet"),
  "jobs-running.operator": () => draw("jobs"),
  "fleet-running.viewer": () => draw("fleet", { role: "viewer" }),
  "jobs-running.viewer": () => draw("jobs", { role: "viewer" }),
  "fleet-read-only.operator": () => draw("fleet", { readOnly: true }),
  "jobs-read-only.operator": () => draw("jobs", { readOnly: true }),
  "fleet-part-paused.operator": () => draw("fleet", { snap: snapshot({ queue: { ...snapshot().queue, pausedPartial: true }, queueCounts: snapshot().queueCounts.map((q, i) => i ? { ...q, paused: true, counts: { ...q.counts, waiting: 0, paused: 1 } } : q) }) }),
  "jobs-part-paused.operator": () => draw("jobs", { snap: snapshot({ queue: { ...snapshot().queue, pausedPartial: true }, queueCounts: snapshot().queueCounts.map((q, i) => i ? { ...q, paused: true, counts: { ...q.counts, waiting: 0, paused: 1 } } : q) }) }),
  "fleet-paused.operator": () => draw("fleet", { snap: snapshot({ queue: { ...snapshot().queue, pausedState: true }, queueCounts: snapshot().queueCounts.map((q) => ({ ...q, paused: true })) }) }),
  "jobs-paused.operator": () => draw("jobs", { snap: snapshot({ queue: { ...snapshot().queue, pausedState: true }, queueCounts: snapshot().queueCounts.map((q) => ({ ...q, paused: true })) }) }),
  "fleet-two-valkeys.operator": () => draw("fleet", { plan: { disagreement: "Two Valkeys disagree: a pause reaches both; resume reaches neither until they agree.", refused: "Nothing was changed. One queue can still be resumed on the Valkey this console read it from.", resumeCommand: "pi-dispatch resume --valkey-url 'redis://deployment:6379'", resumeArgv: ["pi-dispatch", "resume", "--valkey-url", "redis://deployment:6379"], deploymentShown: "redis://deployment:6379", otherShown: "redis://valkey:6379" } }),
  "jobs-two-valkeys.operator": () => draw("jobs", { plan: { disagreement: "Two Valkeys disagree: a pause reaches both; resume reaches neither until they agree.", refused: "Nothing was changed. One queue can still be resumed on the Valkey this console read it from.", resumeCommand: "pi-dispatch resume --valkey-url 'redis://deployment:6379'", resumeArgv: ["pi-dispatch", "resume", "--valkey-url", "redis://deployment:6379"], deploymentShown: "redis://deployment:6379", otherShown: "redis://valkey:6379" } }),
  "fleet-empty.viewer": () => draw("fleet", { role: "viewer", snap: snapshot({ hostBudgets: [], active: [], held: { rows: [], more: 0 }, failed: { rows: [], more: 0 }, schedulers: [], waiting: waiting([]), doctor: { hosts: [], more: 0 }, queue: { ...snapshot().queue, counts: { waiting: 0, active: 0, delayed: 0, failed: 0 } } }) }),
  "jobs-empty.viewer": () => draw("jobs", { role: "viewer", snap: snapshot({ hostBudgets: [], active: [], held: { rows: [], more: 0 }, failed: { rows: [], more: 0 }, schedulers: [], waiting: waiting([]), doctor: { hosts: [], more: 0 }, queue: { ...snapshot().queue, counts: { waiting: 0, active: 0, delayed: 0, failed: 0 } } }) }),
  "fleet-registry-unreadable.operator": () => draw("fleet", { snap: snapshot({ queue: { ...snapshot().queue, fleetDegraded: "registry" }, hostsReadAt: NOW - HOUR }) }),
  "jobs-registry-unreadable.operator": () => draw("jobs", { snap: snapshot({ queue: { ...snapshot().queue, fleetDegraded: "registry" }, hostsReadAt: NOW - HOUR }) }),
  // Issue #962: a registry that was never read, as the reader answers it (`read-model-progress.test.mjs` holds the
  // shape): no host row, the shared queue alone asked and counted, so the active list is not whole
  // (`activeUnreachable`), no doctor result for no named host; and the stall counters unread. Not a fleet with no host,
  // not "Nothing is running.", not 0 stalls. Then no snapshot at all.
  "fleet-registry-never-read.operator": () => draw("fleet", { snap: snapshot({ hostBudgets: [], queue: { ...snapshot().queue, counts: { ...snapshot().queueCounts[0].counts }, queues: 1, fleetDegraded: "registry" }, queueCounts: [snapshot().queueCounts[0]], hostsReadAt: null, doctor: { hosts: [], more: 0 }, active: [], activeUnreachable: true, waiting: waiting([], { byQueue: [{ queue: "pi-jobs", inLine: 0, scheduled: 0, truncated: false }] }), schedulerStalls: { "nightly-tidy": null, "pm-weekly": null } }) }),
  "jobs-registry-never-read.operator": () => draw("jobs", { snap: snapshot({ hostBudgets: [], queue: { ...snapshot().queue, counts: { ...snapshot().queueCounts[0].counts }, queues: 1, fleetDegraded: "registry" }, queueCounts: [snapshot().queueCounts[0]], hostsReadAt: null, doctor: { hosts: [], more: 0 }, active: [], activeUnreachable: true, waiting: waiting([], { byQueue: [{ queue: "pi-jobs", inLine: 0, scheduled: 0, truncated: false }] }), schedulerStalls: { "nightly-tidy": null, "pm-weekly": null } }) }),
  "fleet-no-snapshot.viewer": () => draw("fleet", { role: "viewer", fleet: noSnapshotFleet() }),
  "jobs-no-snapshot.viewer": () => draw("jobs", { role: "viewer", fleet: noSnapshotFleet() }),
  // Issue #1035: the same page for an operator, who gets the kill switch's two forms under the unread sentence, the one
  // change a page that read nothing offers; the viewer's above has none.
  "fleet-no-snapshot.operator": () => draw("fleet", { fleet: noSnapshotFleet({}, { pinned: false }) }),
  "jobs-no-snapshot.operator": () => draw("jobs", { fleet: noSnapshotFleet({}, { pinned: false }) }),
  "fleet-truncated.operator": () => draw("fleet", { snap: snapshot({ waiting: waiting([wait()], { truncated: true }), held: { ...snapshot().held, more: 14 }, failed: { ...snapshot().failed, more: 8 } }) }),
  "jobs-truncated.operator": () => draw("jobs", { snap: snapshot({ waiting: waiting([wait()], { truncated: true }), held: { ...snapshot().held, more: 14 }, failed: { ...snapshot().failed, more: 8 } }) }),
  "jobs-all-reasons.operator": () => draw("jobs", { snap: snapshot({ waiting: waiting(Object.entries(DEFER_WHYS).map(([why, spec], i) => wait({ jobId: `gh-wait-${i}`, why, bucket: spec.bucket, budgetWhy: "memory" }))) }) }),
  // Issue #1361: two jobs for mini4 alone, which is gone: neither waits for a slot, and its queue stands among the others.
  "jobs-gone-machine.operator": () => draw("jobs", { snap: GONE_SNAPSHOT() }),
  "jobs-gone-machine.viewer": () => draw("jobs", { role: "viewer", snap: GONE_SNAPSHOT() }),
  "fleet-gone-machine.operator": () => draw("fleet", { snap: GONE_SNAPSHOT() }),
  // Issue #1734: a machine that does not answer, with every kind of work that was on it, for both roles; one with nothing; and one that is back.
  "host-away.operator": () => draw("host", { snap: AWAY_SNAPSHOT() }),
  "host-away.viewer": () => draw("host", { role: "viewer", snap: AWAY_SNAPSHOT() }),
  "host-away-idle.operator": () => draw("host", { snap: AWAY_SNAPSHOT({ work: [] }) }),
  "host-back.operator": () => draw("host", { snap: snapshot({ away: { rows: [BACK_ROW] } }) }),
  "host-back.viewer": () => draw("host", { role: "viewer", snap: snapshot({ away: { rows: [BACK_ROW] } }) }),
  "host-gone-machine.operator": () => draw("host", { name: "mini4", snap: GONE_SNAPSHOT() }),
  "jobs-no-progress.operator": () => draw("jobs", { snap: snapshot({ active: snapshot().active.map((j) => ({ ...j, progress: { absent: true } })) }) }),
  // Issue #1293: a host whose worker runs older settings than its `.env` says (names only), on Fleet and on its page; a
  // doctor run asked from the console whose result is not published yet; a restart asked that the worker has not come
  // back from; and a worker from before host requests, whose buttons give way to a line and the folded command.
  "fleet-restart-needed.operator": () => draw("fleet", { snap: snapshot({ hostBudgets: [host({ restartNeeded: ["PI_CONCURRENCY", "PI_JOB_IMAGE"] }), ...snapshot().hostBudgets.slice(1)] }) }),
  "host-restart-needed.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ restartNeeded: ["PI_CONCURRENCY", "PI_JOB_IMAGE"] })] }) }),
  "host-restart-needed.viewer": () => draw("host", { role: "viewer", snap: snapshot({ hostBudgets: [host({ restartNeeded: ["PI_CONCURRENCY", "PI_JOB_IMAGE"] })] }) }),
  "host-doctor-pending.operator": () => draw("host", { asks: [{ host: "build3", op: "doctor", at: NOW - 20_000 }] }),
  "fleet-doctor-pending.operator": () => draw("fleet", { asks: [{ host: "mini1", op: "doctor", at: NOW - 20_000 }] }),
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
  "venues-no-snapshot.operator": () => draw("venues", { name: "openshell", fleet: noSnapshotFleet() }),
  // Issue #1073: a venue over a registry this read could not read after one that answered: its hosts are the last read's,
  // and said so ("as the registry was last read"), never "no live host".
  "venues-registry-unreadable.operator": () => draw("venues", { name: "openshell", snap: snapshot({ queue: { ...snapshot().queue, fleetDegraded: "registry" }, hostsReadAt: NOW - HOUR }) }),
  "host-unknown.viewer": () => draw("host", { role: "viewer", name: "unknown", snap: snapshot({ hostBudgets: [], doctor: { hosts: [], more: 0 } }) }),
  "host-retention-off.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ sandboxes: [], sandboxRetentionHours: 0 })] }) }),
  "host-sandboxes-unreadable.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ sandboxes: null, sandboxesMore: null })] }) }),
  "host-sandboxes-more.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ sandboxesMore: 12 })] }) }),
  "host-orphan-digest.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ jobs: [{ ...host().jobs[1], id: "sha256:0123456789abcdef" }] })] }) }),
  "host-orphan-legacy.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ jobs: [{ ...host().jobs[1], id: "container:pi-job-old" }] })] }) }),
  "host-orphan-no-venue.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ jobs: [{ ...host().jobs[1], v: undefined, s: undefined }] })] }) }),
  ...Object.fromEntries(["local", "podman", "openshell", "openshell-bind"].map((v) => [`host-orphan-${v}.operator`, () => draw("host", { snap: snapshot({ hostBudgets: [host({ jobs: [{ ...host().jobs[1], v }] })] }) })])),
  ...Object.fromEntries(["held", "no-parent", "unmanaged", "budget-unknown", "unreadable", "unset", "differs"].map((status) => [`host-reserve-${status}.operator`, () => draw("host", { snap: snapshot({ hostBudgets: [host({ cpuReserve: [{ venue: "podman", status, wantCenti: 1200, quotaCenti: status === "differs" ? 800 : null }] })] }) })])),
  ...Object.fromEntries(["local", "podman", "openshell", "openshell-bind"].flatMap((name) => ["operator", "viewer"].map((role) => [`venues-${name}.${role}`, () => draw("venues", { name, role })]))),
  ...Object.fromEntries(["local", "remote", "unknown"].map((word) => [`venues-gateway-${word}.operator`, () => draw("venues", { name: "openshell", snap: snapshot({ hostBudgets: [host({ backends: parseHostBackends(`blessed=openshell,openshell-bind;floor=nonRoot:enforced;os=podman:${word}`) })] }) })])),
  "venues-unpublished.operator": () => draw("venues", { name: "openshell", snap: snapshot({ hostBudgets: [host({ backends: null })] }) }),
  ...Object.fromEntries(Object.entries({ stale: doctor({ ageMs: 72 * HOUR }), manual: doctor({ by: { worker: false, uid: 1002 }, workerRun: { uid: 1001, at: NOW - 2 * HOUR } }), more: doctor({ more: 12 }), passing: doctor({ counts: { ok: 43, warn: 0, fail: 0 }, checks: [{ id: "docker.1", level: "ok" }] }), unreadable: { name: "build3", unreadable: true }, missing: null }).map(([key, d]) => [`host-doctor-${key}.operator`, () => draw("host", { snap: snapshot({ doctor: { hosts: d ? [d] : [], more: 0 } }) })])),
  // Issue #1361: what the WorkFleetCalm card's state tiles say, each on the machine it holds for: late, held by its disk guard, its
  // own queue paused, no name of its own, and a job no machine can run.
  "fleet-states.operator": () => draw("fleet", { snap: STATES_SNAPSHOT(), setupGranted: true }),
  "fleet-states.viewer": () => draw("fleet", { role: "viewer", snap: STATES_SNAPSHOT(), setupGranted: true }),
  "fleet-filtered.operator": () => draw("fleet", { snap: STATES_SNAPSHOT(), q: { label: "gpu", state: "held" } }),
  "fleet-none-match.operator": () => draw("fleet", { snap: STATES_SNAPSHOT(), q: { label: "gpu", venue: "openshell-bind", state: "healthy" } }),
  "fleet-long.operator": () => draw("fleet", { snap: LONG_SNAPSHOT() }),
  "jobs-long.operator": () => draw("jobs", { snap: LONG_SNAPSHOT() }),
  "jobs-states.operator": () => draw("jobs", { snap: STATES_SNAPSHOT() }),
  "venues.operator": () => draw("venues"),
  "venues.viewer": () => draw("venues", { role: "viewer" }),
  "venues-empty.operator": () => draw("venues", { snap: snapshot({ hostBudgets: [] }) }),
  // Issue #1361: a machine's own page as the WorkHost card's tiles say, and its Settings, the WorkHostSettings card.
  "host-disk-full.operator": () => draw("host", { machine: { disk: FULL_DISK() }, snap: snapshot({ hostBudgets: [host({ consumerHealth: { state: "healthy", rows: [], hold: { cause: "disk", text: "Docker's disk /var/lib/docker has 8 GB left and jobs start again at 13 GB", since: NOW - 20 * MIN } } })] }) }),
  "host-disk-full.viewer": () => draw("host", { role: "viewer", machine: { disk: FULL_DISK() }, snap: snapshot({ hostBudgets: [host({ consumerHealth: { state: "healthy", rows: [], hold: { cause: "disk", text: "Docker's disk /var/lib/docker has 8 GB left and jobs start again at 13 GB", since: NOW - 20 * MIN } } })] }) }),
  "host-disk-no-image.operator": () => draw("host", { machine: { disk: NO_IMAGE_DISK() }, snap: snapshot({ hostBudgets: [host({ consumerHealth: { state: "healthy", rows: [], hold: { cause: "disk", text: "Docker's disk could not be measured", since: NOW - 20 * MIN } } })] }) }),
  // Docker did not answer, so its disk was not read: no engine without an image, and no pull. And one without an image that says no release.
  "host-disk-held-unread.operator": () => draw("host", { machine: { disk: { ...NO_IMAGE_DISK(), volumes: [NO_IMAGE_DISK().volumes[0], { id: "docker", read: false, free: null, total: null }] } }, snap: snapshot({ hostBudgets: [host({ consumerHealth: { state: "healthy", rows: [], hold: { cause: "disk", text: "Docker's disk could not be measured", since: NOW - 20 * MIN } } })] }) }),
  "host-no-release.operator": () => draw("host", { machine: { disk: NO_IMAGE_DISK() }, snap: snapshot({ hostBudgets: [host({ version: null, consumerHealth: { state: "healthy", rows: [], hold: { cause: "disk", text: "Docker's disk could not be measured", since: NOW - 20 * MIN } } })] }) }),
  "host-settings-no-release.operator": () => draw("host-settings", { snap: snapshot({ hostBudgets: [host({ version: null })] }) }),
  // Issue #1715: the disk's own page, in each case its record can be in.
  "machine-disk.operator": () => draw("host-disk"),
  "machine-disk.viewer": () => draw("host-disk", { role: "viewer" }),
  "machine-disk-full.operator": () => draw("host-disk", { machine: { disk: FULL_DISK() } }),
  "machine-disk-no-image.operator": () => draw("host-disk", { machine: { disk: NO_IMAGE_DISK() } }),
  "machine-disk-unread.operator": () => draw("host-disk", { machine: { down: true } }),
  "machine-disk-unpublished.operator": () => draw("host-disk", { machine: { disk: null } }),
  "machine-disk-part.operator": () => draw("host-disk", { machine: { disk: DISK({ usage: DISK().usage.map((r) => (r.id === "job-images" ? { ...r, bytes: null, removable: null } : r)) }) } }),
  "machine-disk-nothing-left.operator": () => draw("host-disk", { machine: { disk: { ...DISK(), state: "nothing-left", usage: DISK().usage.map((r) => ({ ...r, removable: r.removable === null ? null : 0 })) } } }),
  "machine-disk-off.operator": () => draw("host-disk", { machine: { disk: DISK({ settings: { ...DISK().settings, low: 0, critical: 0 } }) } }),
  "machine-disk-read-only.operator": () => draw("host-disk", { readOnly: true }),
  "host-disk-unread.operator": () => draw("host", { machine: { down: true } }),
  "host-disk-unpublished.operator": () => draw("host", { machine: { disk: null } }),
  "host-disk-part.operator": () => draw("host", { machine: { disk: DISK({ usage: DISK().usage.map((r) => (r.id === "job-images" ? { ...r, bytes: null, removable: null } : r)) }) } }),
  "host-asks.operator": () => drawAsks("host", { name: "mini1" }),
  "host-asks.viewer": () => drawAsks("host", { name: "mini1", role: "viewer" }),
  "host-read-only.operator": () => draw("host", { readOnly: true }),
  "host-row-part.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ notRead: true, staleMs: null, ttlAgeMs: null, consumerHealth: { state: "unknown", rows: [] } })], queue: { ...snapshot().queue, fleetDegraded: "registry", registryPartial: true, registryUnread: ["build3"], registryLastSeen: ["build3"] } }) }),
  "host-retired.operator": () => draw("host", { machine: { retired: { v: 1, host: "build3", at: NOW - 48 * HOUR, by: "ops", from: "machine", done: true, steps: [{ step: "worker", state: "done" }, { step: "proxy", state: "failed" }] } }, snap: snapshot({ hostBudgets: [], doctor: { hosts: [], more: 0 } }) }),
  "host-long.operator": () => draw("host", { name: LONG, snap: LONG_SNAPSHOT() }),
  // Issue #1762: a machine on the shared password, one with its own, one whose worker has yet to start with it, and Valkey's own once no other is on it.
  "host-settings-shared.operator": () => draw("host-settings", { name: "mini1", snap: OWN_PASSWORDS({ mini1: "" }), joinLines: { cannot: null, words: null, own: {} } }),
  "host-settings-shared-elsewhere.operator": () => draw("host-settings", { name: "mini1", snap: OWN_PASSWORDS({ mini1: "" }), joinLines: { cannot: "elsewhere", words: CANNOT_WORDS.elsewhere, own: {} } }),
  "host-settings-own-waits.operator": () => draw("host-settings", { name: "mini1", snap: OWN_PASSWORDS({ mini1: "" }), joinLines: { cannot: null, words: null, own: { mini1: "machine-00000001" } } }),
  "host-settings-own.operator": () => draw("host-settings", { name: "mini1", snap: OWN_PASSWORDS({ mini1: "machine-00000001" }), joinLines: { cannot: null, words: null, own: { mini1: "machine-00000001" } } }),
  "host-settings-shared-ends.operator": () => draw("host-settings", { machine: { self: "build3" }, snap: OWN_PASSWORDS({ build3: "", mini1: "machine-00000001", mini2: "machine-00000002" }), setupGranted: true, joinLines: { cannot: null, words: null, own: {} } }),
  "host-settings.operator": () => draw("host-settings", { machine: { self: "build3", log: LOG(), images: IMAGES() }, snap: snapshot({ doctorSelf: "build3", hostDescriptions: { build3: "Linux build box in the office" } }), setupGranted: true, sandboxHosts: { build3: { target: "ops@build3", deployment: "/srv/pi", nodePath: "/usr/bin/node", cliPath: "/srv/pi/cli.mjs", shell: "posix" } } }),
  // Issue #1361: the pages that change the fleet itself.
  "host-retire.operator": () => draw("host-retire", { changes: { leaving: bound() }, snap: snapshot({ residents: LIVING(), subscriptionAuth: { state: "ready", partial: false, connections: [{ id: "claude-one", ownerHost: "build3" }] }, hostBudgets: [host({ mcpSignIns: [] }), host({ name: "mini1" })] }) }),
  "host-retire-free.operator": () => draw("host-retire", { name: "mini1", changes: { valkey: valkeyAt({ self: "build3" }) }, snap: snapshot({ residents: { state: "none", rows: [] }, subscriptionAuth: { state: "ready", partial: false, connections: [] }, hostBudgets: [host(), host({ name: "mini1", jobs: [], sandboxes: [], mcpSignIns: [] })] }) }),
  "host-retire-valkey.operator": () => draw("host-retire", { name: "mini1", changes: {} }),
  "host-retire-changing.operator": () => draw("host-retire", { changes: { leaving: bound({ changing: "retire" }) } }),
  "host-retire-renaming.operator": () => draw("host-retire", { changes: { leaving: bound({ changing: "rename" }) } }),
  "host-retire-upgrading.operator": () => draw("host-retire", { changes: { upgrade: upgradeRead(upgradeRecord()) } }),
  "host-retire-restarting.operator": () => draw("host-retire", { name: "mini4", changes: { leaving: { live: false, bound: [], cut: [], failed: 0, upgrading: false, changing: "rename", awayMs: 10_000 } } }),
  "host-retire-half-way.operator": () => draw("host-retire", { name: "mini4", changes: { leaving: { live: false, bound: [], cut: ["gh-d"], failed: 0, upgrading: false, changing: "retire", awayMs: 10 * MIN } }, machine: { disk: null, retired: retired({ done: false, steps: [] }) } }),
  "host-retire-renamed.operator": () => draw("host-retire", { name: "mini4", changes: { leaving: { unknown: true, changing: null } }, machine: { disk: null, renamed: { v: 1, to: "attic", at: NOW - 2 * HOUR } } }),
  "host-renamed.operator": () => draw("host", { name: "mini4", machine: { disk: null, renamed: { v: 1, to: "attic", at: NOW - 2 * HOUR } } }),
  "host-add-long.operator": () => draw("host-add", { name: LONG, consoleVersion: "5.9.0", elsewhere: [], changes: { valkey: valkeyAt({ listen: "10.0.0.5" }) }, snap: LONG_SNAPSHOT() }),
  "host-retire-called-off.operator": () => draw("host-retire", { changes: {}, machine: { retired: retired({ host: "build3", done: false, steps: [], off: "deadline" }) } }),
  // Issues #1605 and #1606: the logins it keeps, with the work that uses each and what is left of its credit; and those of one that is gone.
  "host-retire-logins.operator": () => draw("host-retire", { name: "mini1", changes: { leaving: bound(), valkey: valkeyAt({ self: "build3" }) }, ...loginsThere() }),
  "host-retire-logins-gone.operator": () => draw("host-retire", { name: "mini2", changes: { leaving: { live: false, bound: [], cut: [], failed: 0, upgrading: false, changing: null } }, machine: { disk: null }, ...loginsThere((s) => { s.hosts.mini1.logins["claude-own"] = { provider: "anthropic", ownerHost: "mini2" }; delete s.hosts.mini2; Object.assign(s.connections[1], { state: "other-host", quota: undefined, credit: undefined }); }, ["mini1"]) }),
  "host-retire-gone.operator": () => draw("host-retire", { name: "mini4", history: [{ id: "gh-last", endedAt: new Date(NOW - 27 * HOUR).toISOString() }], changes: { leaving: { live: false, bound: [{ what: "queued", count: 2, names: ["gh-a", "gh-b"] }, { what: "recovery", count: 1, names: ["gh-c"] }], cut: ["gh-d"], failed: 1, upgrading: false, changing: null } }, machine: { disk: null } }),
  "host-retire-retired.operator": () => draw("host-retire", { name: "mini4", changes: { leaving: { unknown: true, changing: null } }, machine: { disk: null, retired: retired({ steps: retired().steps.map((s) => (s.step === "proxy" ? { ...s, state: "failed" } : s)) }) } }),
  "host-retire-late.operator": () => draw("host-retire", { changes: {}, snap: snapshot({ hostBudgets: [host({ staleMs: 80_000, ttlAgeMs: 80_000 })] }) }),
  "host-retire-no-name.operator": () => draw("host-retire", { changes: {}, snap: snapshot({ hostBudgets: [host({ routes: "false" })] }) }),
  "host-retire-older.operator": () => draw("host-retire", { changes: {}, snap: snapshot({ hostBudgets: [host({ hostRequests: null })] }) }),
  "host-retire-unread.operator": () => draw("host-retire", { machine: { down: true }, changes: { leaving: { unread: true } } }),
  "host-retire-read-only.operator": () => draw("host-retire", { readOnly: true, changes: { leaving: bound() } }),
  "host-retire-no-snapshot.operator": () => draw("host-retire", { fleet: noSnapshotFleet(), changes: { leaving: { unread: true }, upgrade: { unread: true } } }),
  "host-retire-long.operator": () => draw("host-retire", { name: LONG, snap: LONG_SNAPSHOT(), changes: { leaving: bound({ bound: [{ what: "queued", count: 60, names: Array.from({ length: 5 }, (_, i) => `gh-an-id-that-is-as-long-as-a-delivery-id-can-be-0123456789-${i}`) }] }) } }),
  // Issue #1762: one line. The first time, a line that waits, one that took long, the machine that came, and why no line is made here.
  "host-add.operator": () => drawJoin({ waiting: [LINE()] }),
  "host-add-make.operator": () => drawJoin(),
  "host-add-let.operator": () => drawJoin({ address: null, addresses: ["10.0.0.5", "192.168.1.20"] }, { changes: {} }),
  "host-add-let-none.operator": () => drawJoin({ address: null }, { changes: {} }),
  "host-add-slow.operator": () => drawJoin({ waiting: [LINE({ at: NOW - 6 * MIN, until: NOW + 54 * MIN })] }),
  "host-add-lines.operator": () => drawJoin({ waiting: [LINE(), LINE({ user: "machine-00000002", at: NOW - 2 * MIN, until: NOW + 58 * MIN, code: null }), LINE({ user: "machine-00000006", at: NOW - 9 * MIN, until: NOW + 51 * MIN, code: "HT4N-2RBW-8YCE" })] }),
  "host-add-lost.operator": () => drawJoin({ waiting: [LINE({ code: null })] }),
  "host-add-undone.operator": () => drawJoin({ undone: NOW - 12 * MIN }),
  "host-add-came.operator": () => drawJoin({ came: [BUILD4], sendable: SENDS }, CAME()),
  "host-add-came-more.operator": () => drawJoin({ waiting: [LINE()], opened: [{ user: "machine-00000004", name: null, at: NOW - 20_000, line: NOW - 3 * MIN }], came: [BUILD4, { user: "machine-00000005", name: "build3", at: NOW - 15 * MIN, line: NOW - 20 * MIN }] }, CAME()),
  "host-add-came-part.operator": () => { const got = CAME({ tz: "Europe/Amsterdam" }); Object.assign(got.snap.subscriptionAuth, { state: "unavailable", connections: [], hosts: undefined }); return drawJoin({ came: [BUILD4], sendUnread: true }, got); },
  "host-add-starts.operator": () => drawJoin({ opened: [{ user: "machine-00000004", name: "build9", at: NOW - 20_000, line: NOW - 3 * MIN }] }),
  "host-add-silent.operator": () => drawJoin({ opened: [{ user: "machine-00000004", name: "build9", at: NOW - 3 * HOUR, line: NOW - 4 * HOUR }] }),
  "host-add-off.operator": () => drawJoin({ came: [{ user: "machine-00000004", name: "build9", at: NOW - 3 * HOUR, line: NOW - 4 * HOUR }] }),
  "host-add-for.operator": () => drawJoin({ sendable: SENDS, sent: { build4: ["forge:gitlab"] } }, { q: { for: "build4" }, ...CAME() }),
  "host-add-refused.operator": () => draw("host-add", { q: {}, consoleVersion: "5.9.0", changes: { valkey: valkeyAt({ local: false, here: false, host: "valkey.lan" }) }, joinLines: joins({ cannot: "elsewhere", words: CANNOT_WORDS.elsewhere }) }),
  "host-add-line-read-only.operator": () => draw("host-add", { q: {}, readOnly: true, consoleVersion: "5.9.0", changes: { valkey: valkeyAt({ listen: "10.0.0.5" }) }, joinLines: joins({ cannot: "read-only", words: CANNOT_WORDS["read-only"] }) }),
  "host-add-hand.operator": () => draw("host-add", { q: { by: "hand" }, consoleVersion: "5.9.0", changes: {} }),
  "host-add-step.operator": () => draw("host-add", { name: "build4", consoleVersion: "5.9.0", changes: { valkey: valkeyAt({ listen: "10.0.0.5" }) } }),
  "host-add-joined.operator": () => draw("host-add", { name: "build3", consoleVersion: "5.9.0", elsewhere: [], changes: { valkey: valkeyAt({ listen: "10.0.0.5" }) }, snap: snapshot({ doctorSelf: "mini1", hostBudgets: [host({ fpCron: "d".repeat(16), tz: "UTC", credProviders: ["anthropic"], imageDigest: `sha256:${"b".repeat(64)}` }), host({ name: "mini1", credProviders: ["anthropic", "openai"] }), host({ name: "mini2", fpUsd: null, credProviders: null })] }) }),
  "host-add-elsewhere.operator": () => draw("host-add", { name: "build4", consoleVersion: "5.9.0", changes: { valkey: valkeyAt({ scheme: "valkeys", host: "valkey.lan", port: 6399, db: "2", local: false, encrypted: true, inUrl: true, here: false }) } }),
  "host-add-no-setup.operator": () => draw("host-add", { name: "build4", consoleVersion: "5.9.0", changes: { valkey: valkeyAt({ hostSetup: false }) } }),
  "host-add-closed.operator": () => draw("host-add", { q: { by: "hand" }, consoleVersion: "5.9.0", changes: { valkey: valkeyAt({ listen: "10.0.0.5", finished: "closed" }) } }),
  "host-add-unread.operator": () => draw("host-add", { name: "build4", consoleVersion: "5.9.0", changes: { valkey: { unread: true } }, snap: snapshot({ hostBudgets: [], queue: { ...snapshot().queue, fleetDegraded: "registry" }, hostsReadAt: null }) }),
  "host-add-read-only.operator": () => draw("host-add", { name: "build4", readOnly: true, consoleVersion: "5.9.0", changes: {} }),
  "upgrade-none.operator": () => draw("upgrade", { changes: {} }),
  "upgrade-running.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(upgradeRecord()) } }),
  "upgrade-waiting.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(upgradeRecord({ phase: "wait", waits: { why: "jobs", about: ["pi-jobs@build3"], since: NOW - 6 * MIN } }, { mini2: { state: "waiting", step: "image" }, build3: { state: "waiting", step: "image" } })) } }),
  "upgrade-stopped.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(upgradeRecord({ state: "stopped", reason: "doctor-failed" }, { build3: { step: "doctor", state: "going", found: ["The job <b>image</b> is missing"] } })) } }),
  "upgrade-stranded.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(upgradeRecord(), { stranded: true }) } }),
  "upgrade-back.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(upgradeRecord({}, { build3: { back: true, step: "image", state: "going" } })) } }),
  "upgrade-silent.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(upgradeRecord({}, { build3: { asked: NOW - 6 * MIN, silent: NOW - 4 * MIN, console: true } }), { self: "mini9" }) }, snap: snapshot({ hostBudgets: [host({ name: "mini1" }), host({ name: "mini2" })] }) }),
  "upgrade-put-back.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead({ ...overRecord(), machines: overRecord().machines.map((m) => (m.name === "build3" ? { ...m, back: true } : m)) }, { left: { runs: [], claimed: 0, short: false } }) } }),
  "upgrade-done.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(overRecord({}, { mini2: ["image-custom"], build3: ["console-by-hand", "receiver-by-hand", "doctor-silent"] }), { left: { runs: ["gh-s1", "gh-s2", "gh-s3"], claimed: 1, short: false } }) } , snap: snapshot({ hostBudgets: ["build3", "mini1", "mini2"].map((name) => host({ name, version: "5.9.0" })) }) }),
  "upgrade-ended.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(upgradeRecord({ state: "ended", resumedAt: NOW - HOUR, endedAt: NOW - HOUR }), { left: { unread: true } }) } }),
  "upgrade-unread.operator": () => draw("upgrade", { changes: { upgrade: { unread: true }, changes: { unread: true } } }),
  "upgrade-newer-console.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(null, { unreadable: true }) } }),
  "upgrade-busy.operator": () => draw("upgrade", { changes: { changes: { changing: [{ host: "build3", op: "rename" }], ended: [] } } }),
  "upgrade-read-only.operator": () => draw("upgrade", { readOnly: true, changes: { upgrade: upgradeRead(upgradeRecord({ state: "stopped", reason: "asked" })) } }),
  "upgrade-terminal.operator": () => draw("upgrade", { changes: { upgrade: upgradeRead(null, { managed: false }) }, snap: snapshot({ hostBudgets: [host({ version: null }), host({ name: "mini1" }), host({ name: "mini2", version: "5.9.0" }), host({ name: "mini3", hostRequests: null })] }) }),
  "upgrade-no-snapshot.operator": () => draw("upgrade", { fleet: noSnapshotFleet(), changes: { upgrade: { unread: true }, changes: { unread: true } } }),
  "fleet-changing.operator": () => draw("fleet", { changes: { upgrade: upgradeRead(upgradeRecord({ state: "stopped", reason: "units-by-hand" }, { build3: { step: "units" } })), changes: CHANGES() } }),
  "fleet-changing.viewer": () => draw("fleet", { role: "viewer", changes: { upgrade: upgradeRead(upgradeRecord({ state: "stopped", reason: "units-by-hand" }, { build3: { step: "units" } })), changes: CHANGES() } }),
  "fleet-changes-unread.operator": () => draw("fleet", { changes: { upgrade: { unread: true }, changes: { unread: true } } }),
  "host-settings-other.operator": () => draw("host-settings", { name: "mini1" }),
  "host-settings-read-only.operator": () => draw("host-settings", { readOnly: true, machine: { self: "build3", images: IMAGES() }, snap: snapshot({ doctorSelf: "build3" }) }),
  "host-settings-relay-absent.operator": () => draw("host-settings", { snap: snapshot({ hostBudgets: [host({ modelRelay: relayRow({ state: "not-set-up", due: false, runs: 0, release: null }) })] }) }),
  "host-relay-down.operator": () => draw("host", { snap: snapshot({ hostBudgets: [host({ modelRelay: relayRow({ state: "down", release: null }), jobs: [], budgetOrphans: "0" })], doctor: { hosts: [doctor({ counts: { ok: 42, warn: 0, fail: 0 }, checks: [] })], more: 0 } }) }),
  "host-settings-no-requests.operator": () => draw("host-settings", { snap: snapshot({ hostBudgets: [host({ hostRequests: null, credProviders: undefined })] }) }),
  "host-settings-unread.operator": () => draw("host-settings", { machine: { down: true, self: "build3", unread: ["PI_EGRESS", "PI_VALKEY_LISTEN"] }, snap: snapshot({ doctorSelf: "build3", subscriptionAuth: { state: "unavailable", partial: true, connections: [] } }) }),
  "host-settings-console-only.operator": () => draw("host-settings", { name: "laptop", machine: { self: "laptop", disk: null, requests: { rows: [], more: false }, managed: false }, snap: snapshot({ doctorSelf: "laptop" }) }),
  "host-settings-valkey-closed.operator": () => draw("host-settings", { machine: { self: "build3", finished: "closed" }, snap: snapshot({ doctorSelf: "build3" }) }),
  "host-settings-older.operator": () => draw("host-settings", { consoleVersion: "5.7.0", machine: { metrics: true }, snap: snapshot({ hostBudgets: [host({ restartNeeded: ["PI_EGRESS", "PI_BACKENDS"], plainSettings: undefined, jobs: null, jobsUnreadable: true })], doctor: { hosts: [doctor({ checks: [{ id: "budget.1", level: "warn", label: "concurrency 3 is above this host's slot budget of 2", fix: "Lower it" }] })], more: 0 } }) }),
  "host-settings-no-snapshot.operator": () => draw("host-settings", { fleet: noSnapshotFleet() }),
  "locks-one.operator": () => draw("locks", { q: { lock: "web-test-stack" }, locks: LOCKS() }),
  "locks-one.viewer": () => draw("locks", { role: "viewer", q: { lock: "web-test-stack" }, locks: LOCKS() }),
  "locks-none.operator": () => draw("locks", { locks: { locks: [], unread: false, unreachable: false } }),
  "locks-unreachable.operator": () => draw("locks", { locks: { locks: LOCKS().locks.map((l) => ({ ...l, holder: null, waiting: null, line: [], claimLeftMs: null })), unread: false, unreachable: true } }),
  "locks-unread.operator": () => draw("locks", { locks: { locks: LOCKS().locks, unread: true, unreachable: false } }),
  "locks-long.operator": () => draw("locks", { locks: LONG_LOCKS() }),
};
export const FLEET_PANEL_STATES = Object.freeze(Object.keys(states));
export const FLEET_DRAW = Object.freeze(states);
/** For the pages' own tests: the same drawing over a snapshot of their own. */
export { draw as drawFleetPage, snapshot as fleetSnapshot, host as machineRow, doctor as doctorRow };
