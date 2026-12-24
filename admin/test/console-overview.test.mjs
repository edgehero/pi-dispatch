import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFER_BUCKETS, DEFER_TIME_MAX_MS, DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { HOST_SKEW_CLAIM_MS } from "@edgehero/pi-dispatch/host-registry";
import {
  COUNT_WINDOWS_UTC_TEXT, DAY_FLOOR_TEXT, FREE_SLOT_TEXT, HOSTS_EMPTY, HOST_NO_EXPIRY_TEXT, NEEDS_EMPTY,
  NEEDS_ROWS_MAX, NEEDS_UNKNOWN_PROJECT_TEXT, NO_DOCTOR_TEXT, NO_WORKER_TEXT, OVERVIEW_LINKS, OVERVIEW_UNREAD_TEXT,
  REGISTRY_UNREAD_TEXT, RUNNING_EMPTY, SOFT_HOLD_REFUSED_TEXT, SOFT_HOLD_TEXT, SPEND_EMPTY, SPEND_HOURS_TEXT,
  STALE_BEATS_TEXT, WAITING_EMPTY, WAITING_MAIN_BUCKETS, WAITING_UNKNOWN_PROJECT_TEXT, WAITLISTS_CALM, WAITLIST_ROWS_MAX,
  hostSkewText, overviewActive, overviewCaps, overviewHeadline, overviewHosts, overviewSetup, supersededText,
  overviewSetupEmpty, overviewSetupPi, overviewTimeline, overviewWaiting, overviewWaitlists,
  JOBS_UNREAD_TEXT, JOBS_UNREAD_WORDS, NOT_BEATING_WORDS, SPEND_SUM_TEXT, WAITING_CUT_TEXT, waitingSentence,
  CAPS_EMPTY_TEXT, LAST_SEEN_WORDS, BEAT_NOT_READ_WORDS, needsItemsOf, needsNotes, needsOf, OLDER_MACHINE_TEXT,
} from "../src/console/panels/overview.mjs";
import { BEAT_FRESH_MS, WAIT_BUCKET_WORDS } from "../src/console/panels/common.mjs";
import { HOME_WORDS, homeActivity, homeFlow, homeNext, homeWeek, homeWork, homeYou } from "../src/console/panels/home.mjs";
import { schedulerRunOf } from "../src/console/kit.mjs";
import { waitingLine } from "../src/console/actions.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { FIRST_RUN_COMMANDS } from "../src/doctor-view.mjs";
import { NO_EXPLANATION } from "../src/words.mjs";

/**
 * The overview's panels (issue #737: the OverviewScreen, OverviewAllClear, OverviewPhone, SetupScreen,
 * TimelineAndWaitlists, Status and CardsAndBanners cards), each renderer called with a canned view at a fixed instant:
 * nothing here reads a Valkey or the wall clock. The kit's marks (`slots`, `capsule`, `spendDots`, `waitBar`, `rowPill`,
 * `actForm`) and the timeline's markup are pinned in their own tests; here, what each panel puts in them and around
 * them, for both roles.
 */

const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const M = 60_000;
const H = 60 * M;
const at = (hh, mm) => Date.UTC(2026, 9, 8, hh, mm, 0);

const RUNS = [
  { jobId: "gh-f0c2", kind: "github", target: "acme/web#433", project: "web", host: "mini1", outcome: "failed", reason: null, startedAt: at(15, 6), endedAt: at(15, 10), parentJobId: null },
  { jobId: "gh-2f6a", kind: "github", target: "acme/api#12", project: "api", host: "mini1", outcome: "completed", reason: "awaiting-input", startedAt: at(14, 52), endedAt: at(15, 13), parentJobId: null },
  { jobId: "gh-5d10", kind: "github", target: "acme/api#9", project: "api", host: "mini2", outcome: "failed", reason: null, startedAt: at(14, 40), endedAt: at(14, 49), parentJobId: null },
  { jobId: "gh-9575", kind: "github", target: "acme/web#490", project: "web", host: "mini1", outcome: "completed", reason: null, startedAt: at(14, 35), endedAt: at(14, 57), parentJobId: null },
];

function row(o) {
  return { queue: "pi-jobs", state: "delayed", why: null, known: false, dueAt: NOW + M, queuedAt: NOW - 10 * M, recordedAt: null, untilAt: null, project: null, projectFrom: null, host: null, holder: null, endpoint: null, budgetWhy: null, trigger: null, attempt: null, attempts: null, attemptsMade: 0, stalled: 0, kind: "github", recovery: false, schedulerNext: false, held: null, ...o };
}

const WAITING = [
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

function waitingOf(rows, extra = {}) {
  const byBucket = Object.fromEntries(DEFER_BUCKETS.map((b) => [b, rows.filter((r) => r.bucket === b).length]));
  return { at: NOW, rows, scheduled: [], byBucket, byQueue: [{ queue: "pi-jobs", inLine: rows.length, scheduled: 0, truncated: false }], truncated: false, ...extra };
}

function snapshot(over = {}) {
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

const viewOf = (snap, { role = "operator", readOnly = false, query = {}, pages = undefined, deployment = { folder: "pi-dispatch" } } = {}) => ({ page: "overview", data: { now: NOW, snapshot: snap, deployment }, role, readOnly, query, env: {}, now: NOW, ...(pages === undefined ? {} : { pages }) });
const draw = (render, snap, opts) => String(render(viewOf(snap, opts)));

/** A sentence as a page holds it: `html` escapes its quote. */
const esc = (text) => text.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Issue #1356: the System page's six (the overview's machinery until then), and Home's panels, which draw Needs you
// and the day's spend (Home's Last 7 days on Today: `spendToday`).
const SIX = [overviewWaiting, overviewActive, overviewTimeline, overviewCaps, overviewWaitlists, overviewHosts];
const HOME = [homeFlow, homeYou, homeWork, homeActivity, homeWeek, homeNext];
const spendToday = (view) => homeWeek({ ...view, query: { ...view.query, week: "today" } });
const SETUP = [overviewSetup, overviewSetupPi, overviewSetupEmpty];

// ---- the frame of the rules -------------------------------------------------------------------------------------------

test("the overview links to its pages by PAGES' names: the copy of their paths is PAGES' own", () => {
  for (const [name, { path }] of Object.entries(OVERVIEW_LINKS)) assert.equal(PAGES[name]?.path, path, name);
});

test("every sentence is plain: no em dash, no emoji, no control byte", () => {
  const all = [COUNT_WINDOWS_UTC_TEXT, DAY_FLOOR_TEXT, FREE_SLOT_TEXT, HOST_NO_EXPIRY_TEXT, NEEDS_UNKNOWN_PROJECT_TEXT, NO_DOCTOR_TEXT, NO_WORKER_TEXT, OVERVIEW_UNREAD_TEXT, REGISTRY_UNREAD_TEXT, SOFT_HOLD_REFUSED_TEXT, SOFT_HOLD_TEXT, SPEND_HOURS_TEXT, SPEND_SUM_TEXT, STALE_BEATS_TEXT, WAITING_CUT_TEXT, WAITING_UNKNOWN_PROJECT_TEXT, WAITLISTS_CALM, JOBS_UNREAD_TEXT, JOBS_UNREAD_WORDS, NOT_BEATING_WORDS, CAPS_EMPTY_TEXT, LAST_SEEN_WORDS, ...[NEEDS_EMPTY, WAITING_EMPTY, RUNNING_EMPTY, SPEND_EMPTY, HOSTS_EMPTY].flatMap((e) => [e.title, e.body])];
  for (const s of all) assert.match(s, /^[\x20-\x7e]+$/, s);
});

test("no snapshot: System's six and Home's panels say the one fixed sentence, the setup draws nothing, and the headline says Valkey was not read", () => {
  for (const render of [...SIX, ...HOME]) assert.ok(draw(render, null).includes(esc(OVERVIEW_UNREAD_TEXT)), render.name);
  for (const render of SETUP) assert.equal(draw(render, null), "");
  assert.match(String(overviewHeadline(viewOf(null))), /^Valkey could not be read/);
});

test("no panel carries inline style, script or a handler, and every one is a card, never a section: the page draws each panel's section", () => {
  for (const role of ["operator", "viewer"]) {
    for (const render of [...SIX, ...HOME]) {
      const out = draw(render, snapshot(), { role });
      assert.doesNotMatch(out, /<script|<style|\sstyle=|\son[a-z]+=|javascript:/i, render.name);
      // Issue #1356: Home's are the WorkHome card's frames.
      assert.match(out, HOME.includes(render) ? /^<div class="wf-card[ "]/ : /^<div class="card">/, render.name);
      assert.doesNotMatch(out, /<section/, render.name);
    }
  }
});

// ---- the headline ----------------------------------------------------------------------------------------------------

/** Nothing needs the person and the day had no failure or refusal: All clear, on the card and in the headline. */
const CALM = { parked: [], failed: { rows: [], more: 0 }, doctor: { hosts: [], more: 0 }, failures24h: 0, refusals24h: { count: 0, top: [] } };

/** Each read Needs you rests on, failed, with a reader's message that names a host (never drawn). */
const LOST = Object.freeze({
  parked: { parked: [], parkedUnreachable: "connect ECONNREFUSED build3.lan:6379" },
  failed: { failed: { unreachable: "build3.lan said no" } },
  doctor: { doctor: { unreachable: "timeout at build3.lan" } },
  // The host registry, with no worker the queue sees connected: whether one is online is not known either.
  registry: { queue: { pausedState: false, pausedPartial: false, counts: {}, workers: 0, queues: 4, fleetDegraded: "registry unreadable at build3.lan" } },
});

/** Needs you's line for the host registry it could not read, with no worker the queue sees connected, and with one. */
const REGISTRY_UNREAD_NO_WORKER = "The machine registry could not be read and the queue sees no worker connected, so failing doctors are not counted and whether a worker is online is not known.";
const REGISTRY_UNREAD_SEEN = "The machine registry could not be read, so failing doctors are not counted.";

test("the headline counts what needs the person, or says All clear, or on a first run how many steps remain", () => {
  assert.equal(String(overviewHeadline(viewOf(snapshot()))), "Needs you: 1 question and 2 to fix. 4 jobs running.");
  const calm = snapshot(CALM);
  // Issue #1298: All clear says what still waits, so a long line is never hidden behind it.
  assert.equal(String(overviewHeadline(viewOf(calm))), "All clear. 4 jobs running, nothing needs you; 11 wait to start, the longest 2h 14m.");
  assert.equal(String(overviewHeadline(viewOf({ ...calm, active: [], waiting: waitingOf([]) }))), "All clear. Nothing is running, nothing needs you.");
  // Nothing to answer or fix, but the day had failures: no All clear, as Needs you draws none over them.
  assert.equal(String(overviewHeadline(viewOf({ ...calm, failures24h: 2 }))), "Nothing needs you. 4 jobs running.");
  // A job to fix and no question: the headline names what is to fix.
  assert.equal(String(overviewHeadline(viewOf({ ...calm, failed: { rows: [{ jobId: "gh-f1", queue: "pi-jobs" }], more: 0 } }))), "Needs you: 1 to fix. 4 jobs running.");
  const fresh = snapshot({ hostBudgets: [], runs: [], runsDay: { runs: [], floor: false, partial: false }, triggers: { triggers: [] }, doctor: { hosts: [], more: 0 }, queue: { counts: {}, workers: 0 } });
  assert.match(String(overviewHeadline(viewOf(fresh))), /^The console is up\. (One|Two|Three) steps? stands? between this deployment and its first job\.$/);
});

test("the headline and Needs you say All clear by one rule: never over the day's failures, refusals, a floor or an unread day", () => {
  const calm = snapshot(CALM);
  const both = (snap) => [String(overviewHeadline(viewOf(snap))), draw(homeYou, snap)];
  const [head, card] = both(calm);
  assert.ok(head.startsWith("All clear.") && card.includes("<b>All clear</b>"));
  for (const day of [{ failures24h: 1 }, { refusals24h: { count: 1, top: [] } }, { failures24hFloor: true }, { failures24h: null, refusals24h: null }]) {
    const [h, c] = both({ ...calm, ...day });
    assert.ok(!h.includes("All clear") && !c.includes("All clear"), JSON.stringify(day));
  }
  // A floor that holds no failure or refusal is the one day with no count to show: the card says why it is no All clear.
  assert.ok(draw(homeYou, { ...calm, failures24hFloor: true }).includes(DAY_FLOOR_TEXT));
});

test("with any read behind Needs you failed, neither the headline nor the card says All clear or 0: each says what was not read", () => {
  const calm = snapshot(CALM);
  // Issue #1356: Home's Needs you draws no two numbers; what was not read is said in its notes, by name, never as 0.
  const cases = [...Object.entries(LOST).map(([key, over]) => [[key], over]), [Object.keys(LOST), Object.assign({}, ...Object.values(LOST))]];
  for (const [keys, over] of cases) {
    for (const role of ["operator", "viewer"]) {
      const snap = { ...calm, ...over };
      const what = `${keys.join(", ")}, ${role}`;
      const head = String(overviewHeadline(viewOf(snap, { role })));
      const card = draw(homeYou, snap, { role });
      assert.ok(!/all clear|nothing needs you/i.test(head), `${what}: ${head}`);
      assert.ok(!card.includes("All clear") && !card.includes(HOME_WORDS.clearSub), `${what}: no All clear and no 0 on the card`);
      assert.match(card, /could not be read/, `${what}: what was not read is said, never 0`);
      assert.ok(!head.includes("build3.lan") && !card.includes("build3.lan"), `${what}: a reader's message is never drawn`);
    }
  }
  // What was read is not said to be unread: the doctor results and the failed jobs were read.
  assert.doesNotMatch(draw(homeYou, { ...calm, ...LOST.parked }), /failed jobs|doctor results/);
  assert.equal(String(overviewHeadline(viewOf({ ...calm, ...LOST.parked }))), "The parked runs could not be read, so what needs you is not known. 4 jobs running.");
  assert.equal(String(overviewHeadline(viewOf({ ...calm, ...LOST.failed, ...LOST.doctor }))), "The failed jobs and the doctor results could not be read, so what needs you is not known. 4 jobs running.");
  assert.equal(String(overviewHeadline(viewOf({ ...calm, ...LOST.parked, ...LOST.failed, ...LOST.doctor }))), "The parked runs, the failed jobs and the doctor results could not be read, so what needs you is not known. 4 jobs running.");
  // What was read is counted, and what was not may add to it: build3's failing doctor is read, the failed jobs are not.
  const part = { ...snapshot(), ...LOST.failed };
  assert.equal(String(overviewHeadline(viewOf(part))), "Needs you: 1 question and 1 to fix. The failed jobs could not be read, so more may need you. 4 jobs running.");
  const partCard = draw(homeYou, part) + draw(homeYou, part, { query: { kind: "do" } });
  assert.ok(partCard.includes('<span class="ny__kind">Question</span>') && partCard.includes('<span class="ny__kind">Doctor failing</span>'), "what was read is drawn");
  assert.match(partCard, /failed jobs could not be read/, "and what may add to it is said");
  const none = draw(homeYou, { ...calm, ...LOST.parked, ...LOST.failed, ...LOST.doctor });
  assert.ok(!none.includes(HOME_WORDS.clearSub) && !none.includes('<li class="ny"'), "nothing drawn as if read");
  assert.match(none, /could not be read/);
  // A snapshot without one of the fields was not read either, never an empty list.
  assert.ok(!draw(homeYou, { ...calm, failed: undefined }).includes("All clear"));
  assert.ok(!String(overviewHeadline(viewOf({ ...calm, doctor: null }))).includes("All clear"));
});

test("no worker online is no All clear: the headline leads with it and Needs you draws no 0 and no All clear beside it", () => {
  // An established deployment (runs on record, a trigger) whose every worker is gone, with jobs in line.
  const quiet = { ...CALM, hostBudgets: snapshot().hostBudgets.map((h) => ({ ...h, staleMs: 5 * M, ttlAgeMs: 5 * M })), queue: { ...snapshot().queue, workers: 0 }, active: [] };
  for (const over of [quiet, { ...quiet, hostBudgets: [] }]) {
    const snap = snapshot(over);
    assert.equal(String(overviewHeadline(viewOf(snap))), `${NO_WORKER_TEXT} Nothing is running.`);
    const card = draw(homeYou, snap);
    assert.ok(!card.includes("All clear") && !card.includes(HOME_WORDS.clearSub) && card.includes(NO_WORKER_TEXT));
  }
  assert.equal(String(overviewHeadline(viewOf(snapshot({ ...quiet, failed: { rows: [{ jobId: "gh-f1", queue: "pi-jobs" }], more: 0 } })))), `${NO_WORKER_TEXT} Needs you: 1 to fix. Nothing is running.`);
  // The queue still sees a worker connected (a clock behind, say): the hosts card's softer note, and All clear may stand.
  assert.ok(String(overviewHeadline(viewOf(snapshot({ ...quiet, queue: { ...snapshot().queue, workers: 1 } })))).startsWith("All clear."));
});

test("a host registry that could not be read is no All clear and no whole to fix, whatever BullMQ sees: the headline names it", () => {
  const blind = { ...snapshot(CALM), ...LOST.registry };
  assert.equal(String(overviewHeadline(viewOf(blind))), "The machine registry could not be read, so what needs you is not known. 4 jobs running.");
  const card = draw(homeYou, blind);
  assert.ok(!card.includes("All clear") && !card.includes(HOME_WORDS.clearSub) && card.includes(REGISTRY_UNREAD_NO_WORKER));
  assert.equal(String(overviewHeadline(viewOf({ ...blind, failed: { rows: [{ jobId: "gh-f1", queue: "pi-jobs" }], more: 0 } }))), "Needs you: 1 to fix. The machine registry could not be read, so more may need you. 4 jobs running.");
  const floor = draw(homeYou, { ...blind, failed: { rows: [{ jobId: "gh-f1", queue: "pi-jobs" }], more: 0 } });
  assert.ok(floor.includes("gh-f1") && floor.includes(REGISTRY_UNREAD_NO_WORKER), "what was read, and that more may need you");
  // BullMQ's own list sees a worker: that one is online is known, and that is all it says. The registry is still not
  // read, so a registered host's failing doctor (mini1's here, the rows last seen) is neither counted nor All clear.
  const doctor = { hosts: [{ name: "mini1", ageMs: H, counts: { ok: 1, warn: 0, fail: 2 }, checks: [{ id: "docker.1", level: "fail", label: "Docker daemon unreachable" }], more: 0 }], more: 0 };
  for (const seen of [{ ...blind, queue: { ...blind.queue, workers: 2 } }, { ...blind, queue: { ...blind.queue, workers: 2 }, doctor }, { ...blind, queue: { ...blind.queue, workers: 3 }, doctor, hostBudgets: [] }]) {
    const head = String(overviewHeadline(viewOf(seen)));
    const seenCard = draw(homeYou, seen);
    assert.equal(head, "The machine registry could not be read, so what needs you is not known. 4 jobs running.");
    assert.ok(!seenCard.includes("All clear") && !seenCard.includes(HOME_WORDS.clearSub), "no All clear and no 0 over the unread registry");
    assert.match(seenCard, /machine registry (was read in part|could not be read)/);
    assert.ok(seenCard.includes(REGISTRY_UNREAD_SEEN) && !seenCard.includes(REGISTRY_UNREAD_NO_WORKER) && !seenCard.includes(NO_WORKER_TEXT), "a worker is online, and only the doctors go uncounted");
    assert.ok(!seenCard.includes("<span>doctor fails</span>"), "no failing host's row drawn from a registry not read");
  }
  // Read again, the same failing doctor is one to fix.
  assert.equal(String(overviewHeadline(viewOf({ ...snapshot(CALM), doctor }))), "Needs you: 1 to fix. 4 jobs running.");
});

test("Needs you counts a failing doctor only of a host in the registry: a gone host's record outlives it", () => {
  const doctor = { hosts: [{ name: "gone1", ageMs: H, counts: { ok: 1, warn: 0, fail: 2 }, checks: [{ id: "docker.1", level: "fail", label: "Docker daemon unreachable" }], more: 0 }], more: 0 };
  const snap = snapshot({ ...CALM, doctor });
  assert.ok(String(overviewHeadline(viewOf(snap))).startsWith("All clear."));
  assert.ok(!draw(homeYou, snap).includes("gone1"));
  const live = snapshot({ ...CALM, doctor: { ...doctor, hosts: [{ ...doctor.hosts[0], name: "mini1" }] } });
  assert.equal(String(overviewHeadline(viewOf(live))), "Needs you: 1 to fix. 4 jobs running.");
});

test("a machine that cannot read everyone's blocked hosts is one to fix, from its own beat, and said once beside its doctor (#1416)", () => {
  const says = "Everyone&#39;s blocked hosts cannot be read";
  const hosts = (word) => [{ ...snapshot().hostBudgets[0], name: "mini1", egressLists: [{ runtime: "docker", word }] }];
  const quiet = snapshot({ ...CALM, hostBudgets: hosts("held") });
  assert.ok(String(overviewHeadline(viewOf(quiet))).startsWith("All clear."));
  const snap = snapshot({ ...CALM, hostBudgets: hosts("unreadable") });
  assert.match(String(overviewHeadline(viewOf(snap))), /^Needs you: 1 to fix\./);
  for (const role of ["operator", "viewer"]) assert.match(draw(homeYou, snap, { role }), new RegExp(`<b class="ny__t">${says} on mini1</b>`), role);
  assert.match(draw(homeYou, snap), /Its jobs run as if no host were blocked for everyone/);
  // Its doctor has said it by now: one item, not two.
  const doctor = { hosts: [{ name: "mini1", at: NOW - 2 * M, ageMs: 2 * M, counts: { ok: 2, warn: 0, fail: 1 }, checks: [{ id: "egress.lists", level: "fail", label: "podman: Everyone's blocked hosts cannot be read: egress-blocklist.conf in this folder is a folder" }], more: 0 }], more: 0 };
  assert.match(String(overviewHeadline(viewOf(snapshot({ ...CALM, hostBudgets: hosts("unreadable"), doctor })))), /^Needs you: 1 to fix\./);
  const other = { hosts: [{ ...doctor.hosts[0], checks: [{ id: "provider.key", level: "fail", label: "Provider key not set" }] }], more: 0 };
  assert.match(String(overviewHeadline(viewOf(snapshot({ ...CALM, hostBudgets: hosts("unreadable"), doctor: other })))), /^Needs you: 2 to fix\./);
});

// ---- Needs you -------------------------------------------------------------------------------------------------------

test("Needs you: questions, failed jobs and failing doctors, each with its project and one action; the day's failures as the foot", () => {
  // Issue #1573: a question is one to decide, a failed job and a doctor are to do: the two tabs together.
  const both = (over = {}) => draw(homeYou, snapshot(), over) + draw(homeYou, snapshot(), { ...over, query: { kind: "do" } });
  const op = both();
  assert.match(op, /<h2>Needs you<\/h2>/);
  // The question (issue #1356, the Needs you item): its project from its record, its item, which leads to its task (#1357), its kind, Answer there.
  assert.match(op, /<span class="wf-ptag">api<\/span><a class="ny__ref" title="acme\/api#12" href="\/tasks\/github%3Aacme%2Fapi%2312">api#12<\/a><span class="ny__kind">Question<\/span>/);
  assert.match(op, /<a class="btn btn--sm" href="\/tasks\/github%3Aacme%2Fapi%2312"><svg[^>]*><use href="#i-comment"><\/use><\/svg>Answer<\/a>/);
  // The failed job: Retry as the card draws it, with the fields the action reads and what its preview says; never
  // BullMQ's text.
  assert.match(op, /<form class="act" data-action="retry-failed" autocomplete="off"><input type="hidden" name="jobId" value="gh-5d10"><input type="hidden" name="queue" value="pi-jobs"><button class="btn btn--sm" type="submit"><svg[^>]*><use href="#i-rerun"><\/use><\/svg>Retry<\/button><\/form>/);
  assert.match(op, /<span class="ny__after">Retry opens a preview first, which says what it holds until it settles\.<\/span>/);
  assert.ok(!op.includes("REASON-TEXT"));
  // The failing doctor: the host, Open on Fleet (no host page yet).
  assert.match(op, /<span class="ny__ref" title="build3">build3<\/span><span class="ny__kind">Doctor failing<\/span>/, "the host's name whole in its title, cut with an ellipsis where it is long");
  assert.match(op, /<b class="ny__t">build3&#39;s doctor fails<\/b>[^]*?href="\/fleet"><svg[^>]*><use href="#i-chev-r"><\/use><\/svg>Open the machine<\/a>/);
  assert.match(op, /Last 24 hours: <a href="\/runs\?outcome=failed">2 failed<\/a> and <a href="\/runs\?outcome=refused">1 refused<\/a>, not counting runs an operator cancelled\./);
  // Issue #1356: the definition of what needs you is behind the card's ?, which #1325 draws; Home draws no two numbers.
  assert.ok(!op.includes("big__n"));
  // A viewer: the same counts and ids, no write, no Answer, and a question's item without a control (the card's viewer
  // row), its reference leading to its task as an operator's does.
  const viewer = both({ role: "viewer" });
  assert.ok(!viewer.includes("data-action") && !viewer.includes(">Answer<"));
  assert.ok(!viewer.includes('href="/run?id=gh-2f6a"'), "no Open on a request's item");
  assert.match(viewer, /<a class="ny__ref" title="acme\/api#12" href="\/tasks\/github%3Aacme%2Fapi%2312">api#12<\/a>/);
  assert.match(viewer, /href="\/run\?id=gh-5d10"><svg[^>]*><use href="#i-chev-r"><\/use><\/svg>Open the run<\/a>/);
  // A read-only console: an operator reads, and writes nothing; a question says where its choices are made, as the
  // card's read-only row does, since its run page's Chat panel takes no answer on a console that takes no change.
  const ro = both({ readOnly: true });
  assert.ok(!ro.includes("data-action") && !ro.includes(">Answer<"));
  assert.match(ro, /<p class="ny__s">This console is read-only: the choices are made on one that takes changes\.<\/p>/);
  // A host page, once PAGES has one, is where the doctor row goes.
  const pages = { ...OVERVIEW_LINKS, host: { path: "/fleet/host" } };
  assert.match(both({ pages }), /href="\/fleet\/host\?name=build3"><svg[^>]*><use href="#i-chev-r"><\/use><\/svg>Open the machine</);
});

test("Needs you: at most five items and the rest counted; one being answered is said, not counted; a floor says at least", () => {
  const parked = ["gh-p1", "gh-p2", "gh-p3", "gh-p4", "gh-p5"].map((jobId, i) => ({ target: `acme/api#${i}`, kind: "github", jobId, parkedAt: NOW - i * M, answered: false, answering: false }));
  parked.push({ target: "acme/api#9", kind: "github", jobId: "gh-p6", parkedAt: NOW, answered: false, answering: "gh-ans" });
  const out = draw(homeYou, snapshot({ parked, failures24hFloor: true }));
  assert.equal((out.match(/<li class="ny"/g) ?? []).length, NEEDS_ROWS_MAX);
  assert.equal(NEEDS_ROWS_MAX, 5, "Home shows the 5 most urgent (the WorkNeedsYou card)");
  assert.match(out, /<span class="wf-card__sub">7 requests, the most urgent first<\/span><span class="wf-card__end"><a class="link" href="\/parked">All on Tasks<\/a><\/span>/, "the one number, and every one to decide is shown");
  assert.match(out, /aria-current="page">Decide <b>5<\/b><\/a><a href="\/\?kind=do">Do <b>2<\/b><\/a><a href="\/\?kind=change">Approve a change <b>0<\/b>/, "each of the three with its count (issue #1573)");
  const six = draw(homeYou, snapshot({ parked: [...parked.slice(0, 5), { ...parked[5], answering: false }] }));
  assert.match(six, />8 requests, 5 of 6 to decide shown</);
  assert.match(out, /1 more question is being answered now\./);
  assert.match(out, />at least 2 failed</);
});

test("Home over a machine on a release that keeps no list of open approvals: every read answered, so nothing says that one failed, and one may be missing", () => {
  const line = (over) => String(overviewHeadline(viewOf(snapshot({ ...CALM, ...over }))));
  assert.equal(line({ olderWorkers: ["mini2"] }), `${OLDER_MACHINE_TEXT} 4 jobs running.`);
  assert.match(line({ olderWorkers: ["mini2"], failed: { rows: [{ jobId: "gh-f1", queue: "pi-jobs" }], more: 0 } }), /^Needs you: 1 to fix\. An approval that an older machine asked for may be missing here\. /);
  assert.match(line({ olderWorkers: ["mini2"], failed: { unreachable: "x" } }), /^The failed jobs could not be read, so what needs you is not known\. An approval that an older machine asked for may be missing here\. /);
});

test("Needs you: the failed jobs past the list's bound count to fix and in the rest", () => {
  const snap = snapshot({ ...CALM, failed: { rows: [{ jobId: "gh-f1", queue: "pi-jobs" }], more: 5 } });
  assert.equal(String(overviewHeadline(viewOf(snap))), "Needs you: 6 to fix. 4 jobs running.");
  const out = draw(homeYou, snap);
  assert.match(out, /6 requests, 1 of 6 to do shown/);
  assert.match(out, /What is to fix past these is in <a class="link" href="\/parked\?kind=do">Needs you<\/a>\./, "Home sends nobody past the list that holds them all");
  assert.ok(!out.includes('href="/fleet">Fleet</a>'), out);
  // Needs you lists every item there is, and says where the failed jobs past the ones it reads are.
  const view = viewOf(snap);
  const need = needsOf(snap, { now: NOW });
  const items = needsItemsOf(need, view, new Map());
  assert.match(String(needsNotes(snap, view, need, items, items.length, { whole: true })), /The failed jobs past these are on <a class="link" href="\/fleet\/jobs#p-wj-failed">Fleet, Jobs<\/a>\./);
});

test("Needs you: a failed job whose work a later run has since done is not to fix, not a row and not in the headline; the card says how many it left out (issue #897)", () => {
  const done = { jobId: "repeat:nightly:1794691800000", queue: "pi-jobs@host-a", supersededBy: "manual:nightly:1794692940000" };
  const open = { jobId: "gh-f1", queue: "pi-jobs" };
  const snap = snapshot({ ...CALM, failed: { rows: [done, { ...done, jobId: "manual:nightly:1794691140000" }, open], more: 0 } });
  assert.equal(String(overviewHeadline(viewOf(snap))), "Needs you: 1 to fix. 4 jobs running.");
  const out = draw(homeYou, snap);
  assert.ok(out.includes("gh-f1") && !out.includes("repeat:nightly:1794691800000") && !out.includes("manual:nightly:1794691140000"), "only the open one is a row");
  assert.ok(out.includes(`<a class="link" href="/fleet/jobs#p-wj-failed">${esc(supersededText(2))}</a>`), "the left-out ones are said once, linked to Fleet's failed jobs");
  assert.equal(supersededText(1), "1 failed job is not counted: the same work ran again later and completed. Fleet still lists it.");
  // Every failed job superseded, and a quiet day: nothing needs the person, and the card can be All clear.
  const quiet = snapshot({ ...CALM, failed: { rows: [done], more: 0 } });
  assert.equal(String(overviewHeadline(viewOf(quiet))), "All clear. 4 jobs running, nothing needs you; 11 wait to start, the longest 2h 14m.");
  assert.ok(draw(homeYou, quiet).includes(esc(supersededText(1))));
  // A null or a value that is not a run id does not hide anything.
  for (const supersededBy of [null, "", "<b>x</b>", 7]) {
    const odd = snapshot({ ...CALM, failed: { rows: [{ ...open, supersededBy }], more: 0 } });
    assert.equal(String(overviewHeadline(viewOf(odd))), "Needs you: 1 to fix. 4 jobs running.", String(supersededBy));
  }
  // The jobs past the rows read were not judged, so they still count.
  const past = snapshot({ ...CALM, failed: { rows: [done], more: 3 } });
  assert.equal(String(overviewHeadline(viewOf(past))), "Needs you: 3 to fix. 4 jobs running.");
});

test("Needs you: a job's row carries its project where a run record names it, and a row without one is said once", () => {
  const out = draw(homeYou, snapshot(), { query: { kind: "do" } });
  assert.match(out, /<span class="wf-ptag">api<\/span><span class="ny__ref" title="gh-5d10">gh-5d10<\/span>/, "a failed job's project from its record");
  assert.ok(!out.includes(NEEDS_UNKNOWN_PROJECT_TEXT), "every row has its tag");
  const failed = { rows: [{ jobId: "gh-zz99", queue: "pi-jobs" }, { jobId: "gh-5d10", queue: "pi-jobs" }], more: 0 };
  for (const role of ["operator", "viewer"]) {
    const untagged = draw(homeYou, snapshot({ failed }), { role, query: { kind: "do" } });
    assert.match(untagged, /<li class="ny" data-slot-here><div class="ny__top"><span class="mk mk--fix"[^>]*>[^]*?<\/span><span class="ny__ref" title="gh-zz99">gh-zz99<\/span>/, "no tag where no record names its project");
    assert.equal(untagged.split(NEEDS_UNKNOWN_PROJECT_TEXT).length, 2, `${role}: said once`);
  }
  // A row past the five shown is not one the line speaks of.
  const parked = ["gh-p1", "gh-p2", "gh-p3", "gh-p4", "gh-p5"].map((jobId) => ({ target: "acme/api#1", kind: "github", jobId, answered: false, answering: false }));
  const runs = parked.map((p) => ({ ...RUNS[1], jobId: p.jobId }));
  assert.ok(!draw(homeYou, snapshot({ parked, runs, failed: { rows: [{ jobId: "gh-zz99", queue: "pi-jobs" }], more: 0 } })).includes(NEEDS_UNKNOWN_PROJECT_TEXT));
});

test("Needs you: all clear only when its sentence is true; a read that failed is a fixed sentence, never its message", () => {
  const calm = snapshot({ parked: [], failed: { rows: [], more: 0 }, doctor: { hosts: [], more: 0 }, failures24h: 0, refusals24h: { count: 0, top: [] } });
  const clear = draw(homeYou, calm);
  // Issue #1356: the WorkHome card's All clear: 0 in the head, the tile with its sentence.
  assert.ok(clear.includes(`<span class="wf-card__sub">${HOME_WORDS.clearSub}</span>`));
  assert.ok(clear.includes(`<b>${HOME_WORDS.clearTitle}</b><p>${HOME_WORDS.clearText}</p>`));
  // Nothing to fix, but the day had a failure: no "All clear" over it.
  const day = draw(homeYou, { ...calm, failures24h: 1 });
  assert.ok(!day.includes("All clear") && day.includes("1 failed"));
  // A park already answered is no question; a doctor result that cannot be read is no failing host, whatever it counts.
  assert.ok(draw(homeYou, { ...calm, parked: [{ target: "acme/api#1", kind: "github", jobId: "gh-p1", answered: true, answering: false }] }).includes("<b>All clear</b>"));
  assert.ok(draw(homeYou, { ...calm, doctor: { hosts: [{ name: "build3", unreadable: true, counts: { fail: 2 } }], more: 0 } }).includes("<b>All clear</b>"));
  // A failed job whose queue is not known gets no Retry (the action reads the queue), and still its run's page.
  const noQueue = draw(homeYou, { ...calm, failed: { rows: [{ jobId: "gh-f1", queue: null }], more: 0 } });
  assert.ok(!noQueue.includes("retry-failed") && /href="\/run\?id=gh-f1"><svg[^>]*><use href="#i-chev-r"><\/use><\/svg>Open the run</.test(noQueue));
  const lost = draw(homeYou, { ...calm, parkedUnreachable: "connect ECONNREFUSED build3.lan:6379", failed: { unreachable: "build3.lan said no" }, doctor: { unreachable: "timeout at build3.lan" } });
  assert.ok(!lost.includes("build3.lan") && !lost.includes("All clear"));
  assert.match(lost, /The parked runs could not be read/);
  assert.match(lost, /The failed jobs could not be read/);
  assert.match(lost, /The doctor results could not be read/);
});

// ---- In line ---------------------------------------------------------------------------------------------------------

test("In line: how many wait, the oldest's age, and the count of each reason, the four main ones always", () => {
  const out = draw(overviewWaiting, snapshot());
  assert.match(out, /<span class="chip">longest 2h 14m<\/span>/);
  assert.match(out, /<p class="kpi"><b>11<\/b><span>jobs waiting to start<\/span><\/p>/);
  // Every bucket with a job, in the leaf's order: the reader's own two (due, unknown) beside the worker's.
  const shorts = [...out.matchAll(/<li class="rowpill">.*?<span>([^<]+)<\/span><span class="end">/g)].map((m) => m[1]);
  assert.deepEqual(shorts, DEFER_BUCKETS.map((b) => WAIT_BUCKET_WORDS[b].short));
  assert.match(out, /<span>Due, not taken<\/span><span class="end"><b>2<\/b><\/span>/);
  assert.match(out, /<span>Unknown reason<\/span><span class="end"><b>1<\/b><\/span>/);
  assert.match(out, /<span>No reason recorded<\/span><span class="end"><b>1<\/b><\/span>/, "a reason recorded is not counted as none");
  // Issue #1298: a row with jobs says what they mostly wait on and links to its group in Waitlists; one with none does not.
  assert.match(out, /<span>Due, not taken<\/span><span class="end"><b>2<\/b><\/span><a class="rowpill__act" href="#wl-due">See why<\/a>/);
  assert.match(out, /<p class="card__sub"><b>Due, not taken<\/b>: 2 due and not taken<\/p>/, "under the rows, what each reason's jobs mostly wait on");
  assert.match(out, /<p class="card__sub">Waiting longest: <a href="\/run\?id=[^"]+">/, "the longest wait has a name and a reason");
  const one = draw(overviewWaiting, snapshot({ waiting: waitingOf([WAITING[3]]) }));
  assert.match(one, /<b>1<\/b><span>job waiting to start<\/span>/);
  for (const b of WAITING_MAIN_BUCKETS) assert.ok(one.includes(`<span>${WAIT_BUCKET_WORDS[b].short}</span>`), b);
  assert.equal((one.match(/See why/g) ?? []).length, 1, "only the row with a job links to its group");
  assert.ok(!one.includes(WAIT_BUCKET_WORDS.pause.short), "a reason with no job is not listed beyond the main four");
  assert.match(draw(overviewWaiting, snapshot({ waiting: waitingOf([]) })), /<b>0<\/b><span>nothing is waiting<\/span>/);
  // A floor is said in the label, the big number a count alone; a cut read that found no job is not "nothing is waiting".
  const floor = draw(overviewWaiting, snapshot({ waiting: waitingOf(WAITING, { truncated: true }) }));
  assert.match(floor, /<p class="kpi"><b>11<\/b><span>or more jobs waiting to start<\/span><\/p>/);
  assert.ok(!floor.includes("at least"));
  // A read cut before it found a job: a dash and "not known", as Needs you writes a number nothing was read for, and why;
  // never "0 or more", which says nothing.
  const cut = draw(overviewWaiting, snapshot({ waiting: waitingOf([], { truncated: true, queuesCut: 2 }) }));
  assert.match(cut, /<p class="kpi"><b>-<\/b><span>jobs waiting: not known<\/span><\/p>/);
  assert.ok(cut.includes(`<p class="card__sub">${WAITING_CUT_TEXT}</p>`) && !cut.includes("or more") && !cut.includes(WAITING_EMPTY.title));
  // Every cut read says why its numbers are floors, in the one cut sentence, whichever the cut was.
  assert.ok(floor.includes(`<p class="card__sub">${WAITING_CUT_TEXT}</p>`), "a cut read that found jobs says the cut too");
  assert.ok(!out.includes(WAITING_CUT_TEXT), "a whole read does not");
  const lost = draw(overviewWaiting, snapshot({ waiting: { unreachable: true } }));
  assert.ok(lost.includes("The waiting jobs could not be read."));
  // A bucket this console does not know is counted under none, so the counts add up to the total.
  assert.match(draw(overviewWaiting, snapshot({ waiting: waitingOf([row({ jobId: "gh-z", bucket: "zzz" })]) })), /<span>No reason recorded<\/span><span class="end"><b>1<\/b><\/span>/);
});

test("In line under a cut read: every number a floor, each reason's count N or more or a dash, never a whole count", () => {
  const ends = (out) => Object.fromEntries([...out.matchAll(/<li class="rowpill">.*?<span>([^<]+)<\/span><span class="end">(.*?)<\/span>(?:<a class="rowpill__act"[^>]*>[^<]*<\/a>)?<\/li>/g)].map((m) => [m[1], m[2]]));
  const short = (b) => WAIT_BUCKET_WORDS[b].short;
  // Found jobs, then cut (at the queue bound, or inside a queue: one rule for both).
  for (const extra of [{ truncated: true, queuesCut: 2 }, { truncated: true, queuesCut: 0 }]) {
    const out = draw(overviewWaiting, snapshot({ waiting: waitingOf([WAITING[0], WAITING[0], WAITING[3]], extra) }));
    const got = ends(out);
    assert.equal(got[short("slot")], "<b>2</b> or more", JSON.stringify(extra));
    assert.equal(got[short("retry")], "<b>1</b> or more");
    for (const b of ["run", "check"]) assert.equal(got[short(b)], "<b>-</b>", `${b}: none found, so not a 0`);
    assert.ok(!Object.values(got).some((e) => /^<b>\d+<\/b>$/.test(e)), "no reason row draws a whole count");
    // The oldest job read has waited 40 minutes; one the read did not reach may have waited longer.
    assert.match(out, /<span class="chip">longest 40m or more<\/span>/);
    // Issue #1298: the reasons under the rows are floors too, and no job is named the longest.
    assert.match(out, /<p class="card__sub"><b>Free slot<\/b>: 2 or more waiting for a job slot<\/p>/);
    assert.ok(!out.includes("Waiting longest:"), "the longest may be a job the read did not reach");
  }
  // Cut before it found any: every row a dash, no chip (no job's age was read), never four whole 0s.
  const none = ends(draw(overviewWaiting, snapshot({ waiting: waitingOf([], { truncated: true, queuesCut: 3 }) })));
  assert.deepEqual(Object.values(none), WAITING_MAIN_BUCKETS.map(() => "<b>-</b>"));
  assert.ok(!draw(overviewWaiting, snapshot({ waiting: waitingOf([], { truncated: true }) })).includes("longest"));
  // A whole read keeps its whole counts, 0 included, and its chip says the age alone.
  const whole = draw(overviewWaiting, snapshot({ waiting: waitingOf([WAITING[0]]) }));
  assert.equal(ends(whole)[short("run")], "<b>0</b>");
  assert.match(whole, /<span class="chip">longest 40m<\/span>/);
});

// ---- Running ---------------------------------------------------------------------------------------------------------

test("Running: the jobs running in the slots used of all, and per host its dots with the held slot called out", () => {
  const out = draw(overviewActive, snapshot());
  assert.match(out, /<span class="chip tone-running">.*live<\/span>/);
  assert.match(out, /<p class="kpi"><b>4<\/b><span>in 5 of 9 slots<\/span><\/p>/);
  assert.match(out, /<b title="build3">build3<\/b><span class="sls" role="img" aria-label="build3: 1 running, 1 held, 1 free">/, "the host's name whole in its title");
  assert.match(out, /<span class="end tinted tone-attention"><b class="tinted">1 held<\/b><\/span>/);
  assert.match(out, /<span class="end faint">2 free<\/span>/);
  const none = draw(overviewActive, snapshot({ hostBudgets: [], active: [] }));
  assert.match(none, /<b>0<\/b><span>nothing is running<\/span>/);
  assert.ok(none.includes(HOSTS_EMPTY.body) && !none.includes("live"));
});

test("Running: the label follows the count of jobs, so jobs with no host row run and say their slots are not published", () => {
  const active = snapshot().active.slice(0, 2);
  const out = draw(overviewActive, snapshot({ hostBudgets: [], active }));
  assert.match(out, /<p class="kpi"><b>2<\/b><span>jobs running, slots not published<\/span><\/p>/);
  assert.ok(!out.includes(RUNNING_EMPTY.title));
  assert.match(draw(overviewActive, snapshot({ hostBudgets: [], active: active.slice(0, 1) })), /<b>1<\/b><span>job running, slots not published<\/span>/);
  // A registry that could not be read holds no row this tick: it says so, never that no host is registered.
  const blind = draw(overviewActive, snapshot({ hostBudgets: [], active, queue: { ...snapshot().queue, fleetDegraded: "registry unreadable" } }));
  assert.ok(blind.includes(REGISTRY_UNREAD_TEXT) && !blind.includes(HOSTS_EMPTY.body));
});

test("Running: a host's jobs past the registry's list count as running slots; one host with no slot count leaves the total unknown", () => {
  const more = draw(overviewActive, snapshot({ hostBudgets: [{ name: "build3", concurrency: "8", jobs: [{ id: "gh-1", at: NOW - M, o: false }], jobsMore: 3, staleMs: 1000 }] }));
  assert.match(more, /in 4 of 8 slots/);
  assert.match(more, /aria-label="build3: 4 running, 0 held, 4 free"/);
  const some = draw(overviewActive, snapshot({ hostBudgets: [{ name: "a", concurrency: "2", jobs: [], staleMs: 1 }, { name: "b", jobs: [{ id: "gh-1", at: NOW, o: false }], staleMs: 1 }] }));
  assert.match(some, /<span>in 1 slot<\/span>/, "no total, never the sum of the hosts that publish one");
  assert.match(some, /<span class="end faint">slots not published<\/span>/);
});

test("a host whose running jobs could not be read has no slot drawn free: no dots, its words, and Running's slots a floor", () => {
  const hosts = snapshot().hostBudgets.map((h) => (h.name === "mini1" ? { ...h, jobs: null, jobsMore: null, jobsUnreadable: true } : h));
  const running = draw(overviewActive, snapshot({ hostBudgets: hosts }));
  assert.match(running, /<b title="mini1">mini1<\/b><span class="sls" role="img" aria-label="mini1: running jobs unreadable"><\/span><span class="end tinted tone-attention"><b class="tinted">running jobs unreadable<\/b><\/span>/);
  assert.match(running, /<p class="kpi"><b>4<\/b><span>in 3 or more slots<\/span><\/p>/, "build3's 2 and mini2's 1, the rest not known, and no total");
  const holding = { ...hosts[0], consumerHealth: { state: "held", rows: [], hold: { cause: "disk", text: "Docker's own disk has 3% free" } } };
  const full = draw(overviewHosts, snapshot({ hostBudgets: [holding] }));
  assert.match(full, /Starts no new job: Docker('|&#39;)s own disk has 3% free/, "issue #1422");
  assert.match(full, />Starts no new job</, "and the card says it where every machine does");
  assert.doesNotMatch(draw(overviewHosts, snapshot({ hostBudgets: [holding, hosts[0]] })), />Starts no new job</);
  const card = draw(overviewHosts, snapshot({ hostBudgets: hosts }));
  assert.ok(card.includes('aria-label="mini1: running jobs unreadable"></span>') && card.includes(JOBS_UNREAD_TEXT));
  assert.ok(!card.includes("mini1: 0 running"));
});

test("Running: a host that has not beaten within the minute has no slot drawn free: no dots, not beating, its slots out of the total", () => {
  const late = snapshot().hostBudgets.map((h) => (h.name === "mini1" ? { ...h, staleMs: BEAT_FRESH_MS + 1, ttlAgeMs: BEAT_FRESH_MS + 1 } : h));
  const out = draw(overviewActive, snapshot({ hostBudgets: late }));
  assert.match(out, /<b title="mini1">mini1<\/b><span class="sls" role="img" aria-label="mini1: not beating"><\/span><span class="end tinted tone-attention"><b class="tinted">not beating<\/b><\/span>/);
  assert.match(out, /<p class="kpi"><b>4<\/b><span>in 3 or more slots<\/span><\/p>/, "build3's 2 and mini2's 1, and no total");
  // A host whose clock runs behind beats when Valkey refreshed its row, whatever its own stamp says: its slots are drawn.
  const skewed = snapshot().hostBudgets.map((h) => (h.name === "mini1" ? { ...h, staleMs: 2 * M, ttlAgeMs: 9_000, skewMs: 111_000 } : h));
  assert.ok(!draw(overviewActive, snapshot({ hostBudgets: skewed })).includes('aria-label="mini1: not beating"'), "a skewed host beats");
  assert.ok(!String(overviewHeadline(viewOf(snapshot({ ...CALM, hostBudgets: skewed.map((h) => (h.name === "mini1" ? h : { ...h, staleMs: 5 * M, ttlAgeMs: 5 * M })) })))).startsWith(NO_WORKER_TEXT), "a skewed host is a worker online");
  // A beat exactly a minute old still beats; a row with no beat readable does not.
  assert.ok(!draw(overviewActive, snapshot({ hostBudgets: snapshot().hostBudgets.map((h) => ({ ...h, staleMs: BEAT_FRESH_MS, ttlAgeMs: BEAT_FRESH_MS })) })).includes(NOT_BEATING_WORDS));
  assert.ok(draw(overviewActive, snapshot({ hostBudgets: snapshot().hostBudgets.map((h, i) => (i === 0 ? { ...h, staleMs: null, ttlAgeMs: null } : h)) })).includes('aria-label="build3: not beating"'));
  // One that does not beat and whose running jobs could not be read: Running says the first, Hosts still says the second.
  const both = snapshot({ hostBudgets: late.map((h) => (h.name === "mini1" ? { ...h, jobs: null, jobsUnreadable: true } : h)) });
  assert.ok(draw(overviewActive, both).includes('aria-label="mini1: not beating"') && draw(overviewHosts, both).includes(JOBS_UNREAD_TEXT));
  // No host beats and the queue sees no worker: the headline says no worker is online, and no card draws a slot free.
  const gone = snapshot({ ...CALM, active: [], queue: { ...snapshot().queue, workers: 0 }, hostBudgets: snapshot().hostBudgets.map((h) => ({ ...h, staleMs: 5 * M, ttlAgeMs: 5 * M })) });
  assert.ok(String(overviewHeadline(viewOf(gone))).startsWith(NO_WORKER_TEXT));
  for (const [what, render] of [["Running", overviewActive], ["Machines", overviewHosts]]) {
    const card = draw(render, gone);
    assert.ok(!/\d+ free/.test(card) && !card.includes('<i class="sl"></i>'), `${what}: no slot free`);
  }
  // A floor of no slot says nothing: the count's own words.
  assert.match(draw(overviewActive, gone), /<b>0<\/b><span>nothing is running<\/span>/);
  assert.match(draw(overviewActive, { ...gone, active: snapshot().active.slice(0, 1) }), /<b>1<\/b><span>job running, slots not known<\/span>/);
  // A host that does not beat has its list of running jobs read all the same: its Hosts row never says that list could
  // not be read, which only a host whose list was not read says.
  const lateHosts = draw(overviewHosts, snapshot({ hostBudgets: late }));
  assert.ok(lateHosts.includes('aria-label="mini1: not beating"') && !lateHosts.includes(JOBS_UNREAD_TEXT), "not beating is not unread");
});

test("Running: the rows of a registry that could not be read are as last seen: no slot drawn free from them, and said so", () => {
  // The rows last read, fresh then (their ages are as old as that read): this tick's registry read failed.
  const blind = snapshot({ queue: { ...snapshot().queue, fleetDegraded: "registry unreadable" } });
  const out = draw(overviewActive, blind);
  for (const name of ["build3", "mini1", "mini2"]) {
    assert.ok(out.includes(`<b title="${name}">${name}</b><span class="sls" role="img" aria-label="${name}: ${LAST_SEEN_WORDS}"></span><span class="end tinted tone-attention"><b class="tinted">${LAST_SEEN_WORDS}</b></span>`), `${name}: no dots, its words`);
  }
  assert.ok(!/\d+ free/.test(out) && !out.includes('<i class="sl"></i>') && !out.includes("held"), "no slot drawn free, and none held");
  assert.match(out, /<p class="kpi"><b>4<\/b><span>jobs running, slots not known<\/span><\/p>/, "the count's own words, no total");
  assert.ok(out.includes(`<p class="card__sub">${REGISTRY_UNREAD_TEXT}</p>`), "the card says the registry was not read");
  // The Hosts card draws the same slots by the same rule, beside its own line.
  const hosts = draw(overviewHosts, blind);
  assert.ok(hosts.includes(`aria-label="build3: ${LAST_SEEN_WORDS}"></span>`) && !/\d+ free/.test(hosts) && hosts.includes(REGISTRY_UNREAD_TEXT));
  // Read again, the same rows draw their slots.
  assert.match(draw(overviewActive, snapshot()), /<span>in 5 of 9 slots<\/span>/);
  assert.ok(!draw(overviewActive, snapshot()).includes(REGISTRY_UNREAD_TEXT));
});

// ---- Spend today -----------------------------------------------------------------------------------------------------

test("Spend today (Home's Last 7 days on Today, issue #1356): the day window's spent and held of its cap, the hours' settled spend as the card's bars, said under them", () => {
  const out = draw(spendToday, snapshot());
  assert.match(out, /<p class="wk__tot"><span><b><span title="\$15\.04">\$15\.04<\/span><\/b> of <span title="\$25\.00">\$25\.00<\/span><\/span><span><b>60%<\/b> of the cap<\/span><\/p>/);
  assert.equal((out.match(/<title>\d\d:00 UTC: /g) ?? []).length, 16, "one bar's place per hour of the UTC day so far");
  assert.ok(out.includes(esc(SPEND_HOURS_TEXT)) && out.includes("1 run today carries no settled amount."));
  const full = draw(spendToday, snapshot({ dollars: { rows: [{ ledger: "deployment", name: null, window: "day", capMicros: 25_000_000, counterMicros: 24_000_000, full: true }] } }));
  assert.match(full, /<span><b>96%<\/b> of the cap<\/span>/);
  const plain = draw(spendToday, snapshot({ dollars: null }));
  assert.match(plain, /<span><b><span title="\$[\d.]+">\$[\d.]+<\/span><\/b> settled today<\/span>/);
  assert.ok(!plain.includes("of the cap"));
  const quiet = draw(spendToday, snapshot({ dollars: null, spendByHour: { hours: Array.from({ length: 24 }, (_, i) => (i > 15 ? null : 0)), unpriced: 0 } }));
  assert.ok(quiet.includes(SPEND_EMPTY.body));
  assert.ok(draw(spendToday, snapshot({ spendByHour: null })).includes("The run records could not be read"));
  assert.ok(draw(spendToday, snapshot({ dollars: { rows: [], unreachable: "build3.lan" } })).includes("The dollar counters could not be read."));
});

test("Spend today with each read behind it failed: the note says where its number comes from, and what could not be read", () => {
  // The day window read: its spent and held, and the note says so.
  const win = draw(spendToday, snapshot());
  assert.ok(win.includes(esc(SPEND_HOURS_TEXT)) && !win.includes(esc(SPEND_SUM_TEXT)));
  // No day window (no day dollar cap): the dots' sum, never "the day window's".
  const sum = draw(spendToday, snapshot({ dollars: { rows: [] } }));
  assert.match(sum, /<\/b> settled today<\/span>/);
  assert.ok(sum.includes(esc(SPEND_SUM_TEXT)) && !sum.includes(esc(SPEND_HOURS_TEXT)));
  // The counters could not be read (the reader's failure, or the day window's counter null): the sum, and the line.
  for (const dollars of [{ rows: [], unreachable: "connect build3.lan" }, { rows: [{ ledger: "deployment", name: null, window: "day", capMicros: 25_000_000, counterMicros: null, full: false }] }]) {
    const out = draw(spendToday, snapshot({ dollars }));
    assert.match(out, /<\/b> settled today<\/span>/, JSON.stringify(dollars));
    assert.ok(out.includes(esc(SPEND_SUM_TEXT)) && out.includes("The dollar counters could not be read.") && !out.includes("of the cap") && !out.includes("build3.lan"), JSON.stringify(dollars));
  }
  // The run records could not be read, and no window either: a dash and "not known", never "no runs".
  const blind = draw(spendToday, snapshot({ dollars: { rows: [] }, spendByHour: null }));
  assert.match(blind, /<p class="wk__tot"><span><b>-<\/b> not known<\/span><\/p>/);
  assert.ok(!blind.includes(SPEND_EMPTY.title) && blind.includes("The run records could not be read"));
  // A day of records not read whole (only the newest, or a side of them): its hours may be short, said.
  for (const over of [{ floor: true }, { partial: true }]) assert.ok(draw(spendToday, snapshot({ spendByHour: { ...snapshot().spendByHour, ...over } })).includes("Not every run record of today was read, so these hours may be missing spend."), JSON.stringify(over));
  assert.ok(!win.includes("Not every run record"));
  // The empty sentence only over the hours read whole: over a day read in part, no settled spend among the records read
  // is not "no run has settled any spend", so the note names its number's source as for any sum.
  const zero = { hours: Array.from({ length: 24 }, (_, i) => (i > 15 ? null : 0)), unpriced: 0, floor: false, partial: false };
  assert.ok(draw(spendToday, snapshot({ dollars: { rows: [] }, spendByHour: zero })).includes(SPEND_EMPTY.body), "read whole: the empty sentence");
  for (const over of [{ floor: true }, { partial: true }]) {
    for (const dollars of [{ rows: [] }, snapshot().dollars]) {
      const out = draw(spendToday, snapshot({ dollars, spendByHour: { ...zero, ...over } }));
      assert.ok(!out.includes(SPEND_EMPTY.body), `${JSON.stringify(over)}: no empty sentence`);
      assert.ok(out.includes(esc(dollars.rows.length > 0 ? SPEND_HOURS_TEXT : SPEND_SUM_TEXT)) && out.includes("Not every run record of today was read"), JSON.stringify(over));
    }
  }
});

// ---- the timeline ----------------------------------------------------------------------------------------------------

test("the timeline card (the Timeline page's since #1356): rows and zoom as links that keep the rest of the query, the project chips with counts", () => {
  const out = draw(overviewTimeline, snapshot());
  // The WorkRunTimeline card's head: the window in UTC, and the runs as a list on the Runs page.
  assert.match(out, /<h2>Runs, 7 Oct 15:39 to 9 Oct 03:39 UTC<\/h2><span class="end"><a class="link" href="\/runs">Runs as a list<\/a><\/span>/);
  assert.match(out, /<div class="seg" role="group" aria-label="Rows"><a href="\/timeline" aria-current="page">Project<\/a><a href="\/timeline\?rows=host">Machine<\/a><\/div>/);
  // 24h is the default (issue #896): its button is the bare page, and the others carry their zoom.
  assert.match(out, /<div class="seg" role="group" aria-label="Zoom"><a href="\/timeline\?zoom=1h">1h<\/a><a href="\/timeline\?zoom=3h">3h<\/a><a href="\/timeline" aria-current="page">24h<\/a><\/div>/);
  assert.match(out, /<div class="projseg" role="group" aria-label="Project"><span class="projseg__l">Project<\/span><a href="\/timeline" aria-current="page">All<b>\d+<\/b><\/a>/);
  assert.match(out, /<a href="\/timeline\?project=web"><span class="ptag">web<\/span><b>\d+<\/b><\/a>/);
  assert.match(out, /class="tl-wrap"/);
  assert.match(out, /class="keyrow"/);
  const host = draw(overviewTimeline, snapshot(), { query: { rows: "host", zoom: "3h", project: "web" } });
  // The window in its title, the grouping in its Rows control, and Runs as a list by the chosen project.
  assert.match(host, /<h2>Runs, [^<]+ UTC<\/h2><span class="end"><a class="link" href="\/runs\?project=web">Runs as a list<\/a>/);
  assert.match(host, /<a href="\/timeline\?zoom=3h&amp;project=web">Project<\/a><a href="\/timeline\?rows=host&amp;zoom=3h&amp;project=web" aria-current="page">Machine<\/a>/);
  assert.match(host, /<a href="\/timeline\?rows=host&amp;zoom=3h"( aria-current="page")?>All<b>/);
  // The default asked for by name is drawn the same and its links leave it out, so one window has one address.
  const named = draw(overviewTimeline, snapshot(), { query: { rows: "host", zoom: "24h", project: "web" } });
  assert.match(named, /<a href="\/timeline\?project=web">Project<\/a><a href="\/timeline\?rows=host&amp;project=web" aria-current="page">Machine<\/a>/);
  assert.match(named, /<a href="\/timeline\?rows=host&amp;project=web" aria-current="page">24h<\/a>/);
  // A value the page parser would refuse never reaches the timeline (it draws the defaults).
  const refused = draw(overviewTimeline, snapshot(), { query: { rows: "<x>", zoom: "9y", project: "NOT A PROJECT" } });
  assert.match(refused, /<h2>Runs, 7 Oct 15:39 to 9 Oct 03:39 UTC<\/h2>/);
  assert.match(refused, /<a href="\/timeline" aria-current="page">Project<\/a>/);
});

test("the timeline card (the Timeline page's since #1356): past the chips it draws, All still counts every project, and the rest are said as more", () => {
  const runs = Array.from({ length: 30 }, (_, i) => ({ ...RUNS[0], jobId: `gh-p${i}`, project: `p${String(i).padStart(2, "0")}` }));
  const out = draw(overviewTimeline, snapshot({ runsDay: { runs, floor: false, partial: false }, runs: [], active: [], hostBudgets: [], waiting: waitingOf([]), parked: [] }));
  const chips = out.match(/<a href="\/timeline\?project=p\d\d"><span class="ptag">/g) ?? [];
  assert.ok(chips.length > 0 && chips.length < 30, `${chips.length} chips drawn`);
  assert.match(out, /aria-current="page">All<b>30<\/b><\/a>/, "All counts the projects not drawn");
  assert.match(out, new RegExp(`<button[^>]+data-history-reveal>\\+${30 - chips.length} more</button></div>`), "the omitted projects can be revealed");
});

test("the timeline card: a day read only to its newest runs says older ones may be missing; a park takes its project from its record", () => {
  assert.ok(draw(overviewTimeline, snapshot({ runsDay: { runs: RUNS, floor: true, partial: false } })).includes("Only the newest runs are read, so older runs in this window may be missing."));
  assert.ok(!draw(overviewTimeline, snapshot()).includes("Only the newest runs are read"));
  // A park older than the day: its record is among the newest runs alone, and its row is that record's project.
  const old = snapshot({ runsDay: { runs: [], floor: false, partial: false }, runs: [{ jobId: "gh-old", project: "legacy", outcome: "completed", reason: "awaiting-input", endedAt: new Date(NOW - 30 * H).toISOString() }], parked: [{ target: "acme/api#1", kind: "github", jobId: "gh-old", parkedAt: NOW - 30 * H, answered: false, answering: false }], active: [], hostBudgets: [], waiting: waitingOf([]) });
  assert.match(draw(overviewTimeline, old), /<span class="ptag">legacy<\/span>/);
});

test("the timeline with each read behind it failed or cut: says which, and its empty sentence only over both reads made whole", () => {
  const EMPTY_SENTENCE = "No run in this window, and nothing in line.";
  // Runs on record, none in the window (the first run's checklist would stand in for the overview otherwise).
  const whole = { active: [], hostBudgets: [], parked: [], runsDay: { runs: [], floor: false, partial: false }, waiting: waitingOf([]) };
  assert.ok(draw(overviewTimeline, snapshot(whole)).includes(EMPTY_SENTENCE), "both read whole, and nothing in either");
  const cases = [
    [{ runsDay: null }, "The run history could not be read, so only what runs and waits is drawn."],
    [{ runsDay: { runs: [], floor: false, partial: true } }, "Some run records could not be read, so runs in this window may be missing."],
    [{ waiting: { unreachable: true } }, "The waiting jobs could not be read."],
    [{ waiting: undefined }, "The waiting jobs could not be read."],
    [{ waiting: waitingOf([], { truncated: true, queuesCut: 3 }) }, "Not every waiting job was read, so jobs in line may be missing here."],
  ];
  for (const [over, said] of cases) {
    for (const role of ["operator", "viewer"]) {
      const out = draw(overviewTimeline, snapshot({ ...whole, ...over }), { role });
      assert.ok(!out.includes(EMPTY_SENTENCE) && out.includes(said), `${JSON.stringify(over)}, ${role}`);
    }
  }
  // A read not made whole is said beside what was drawn, too.
  assert.ok(draw(overviewTimeline, snapshot({ runsDay: { runs: RUNS, floor: false, partial: true } })).includes("Some run records could not be read"));
  // One cut sentence, `WAITING_CUT_TEXT`, for any cut read (at the queue bound, or a queue read in part), in the same
  // words in the timeline and in In line.
  assert.equal(WAITING_CUT_TEXT, "Not every waiting job was read, so jobs in line may be missing here.");
  for (const extra of [{ truncated: true, queuesCut: 3 }, { truncated: true, queuesCut: 0, byQueue: [{ queue: "pi-jobs", inLine: 1, scheduled: 0, truncated: true }] }]) {
    for (const rows of [[], [WAITING[3]]]) {
      const snap = snapshot({ ...whole, waiting: waitingOf(rows, extra) });
      for (const render of [overviewTimeline, overviewWaiting]) assert.equal(draw(render, snap).split(`<p class="card__sub">${WAITING_CUT_TEXT}</p>`).length, 2, `${render.name}: once, ${JSON.stringify(extra)}, ${rows.length} found`);
    }
  }
});

test("the timeline reads no hold's label or answers, so a viewer's carries none of a wait check's profiles", () => {
  const held = row({ jobId: "gh-h1", bucket: "check", why: "wait-after", known: true, project: "web", trigger: 2, untilAt: NOW + H, dueAt: NOW + H, held: { since: NOW - M, label: "after x + secret-profile-label", checks: 2, after: null, answers: [{ profile: "secret-profile-name", answer: "hold", at: NOW - M }] } });
  for (const role of ["viewer", "operator"]) {
    const out = draw(overviewTimeline, snapshot({ waiting: waitingOf([held]) }), { role });
    assert.ok(out.includes("gh-h1"), `${role}: the held job is drawn`);
    assert.ok(!out.includes("secret-profile"), `${role}: no profile name or hold label on the timeline`);
  }
});

test("the timeline shows every role a reason this console has no words for as recorded, never as no reason", () => {
  for (const role of ["operator", "viewer"]) {
    // The job alone in line, so the lanes draw it whatever else waits.
    const out = draw(overviewTimeline, snapshot({ waiting: waitingOf([WAITING.find((r) => r.jobId === "gh-ee05")]) }), { role });
    assert.ok(out.includes("gh-ee05: brand-new-why, no explanation yet"), `${role}: the pill's title names the reason recorded`);
    assert.ok(!/gh-ee05: no reason was recorded/.test(out), role);
  }
});

// ---- Caps ------------------------------------------------------------------------------------------------------------

test("Caps: a capsule per window with a cap, the soft hold on the job windows alone, its words the worker's", () => {
  const out = draw(overviewCaps, snapshot());
  assert.match(out, /<a class="btn btn--sm" href="\/spend">Spend<\/a>/);
  assert.equal((out.match(/<div class="cap"/g) ?? []).length, 7, "three job windows, tokens, three dollar windows");
  assert.equal((out.match(/class="cap__hold"/g) ?? []).length, 3, "the soft hold on the job windows only (budget.mjs)");
  assert.match(out, /title="Jobs week: 82%">[^]*?tone-attention[^]*?<\/div>/, "past the soft hold: attention; a share below the cap is rounded down");
  assert.match(out, /title="Jobs today: 62%">[^]*?tone-ok[^]*?<\/div>/);
  // A window's "$" is joined to its name by a no-break space, so a long name never leaves it alone on a line.
  assert.match(out, /<b>Deploy&nbsp;\$<\/b>today/);
  assert.match(out, /title="Deploy \$ today: \d+%"/, "the title and the image's name keep a plain space");
  assert.match(out, /web \$ is project web; claude-sonnet-5-5 \$ is model claude-sonnet-5-5/);
  const provider = draw(overviewCaps, snapshot({ dollars: { rows: [{ ledger: "model", name: "anthropic/claude-sonnet-5-5", window: "week", capMicros: 10, counterMicros: 1, full: false }] } }));
  assert.match(provider, /<b>claude-sonnet-5-5&nbsp;\$<\/b>week/);
  assert.match(provider, /claude-sonnet-5-5 \$ is model anthropic\/claude-sonnet-5-5/);
  assert.match(out, /Soft hold line \(80%\)/);
  assert.ok(out.includes(SOFT_HOLD_TEXT) && out.includes(COUNT_WINDOWS_UTC_TEXT));
  assert.ok(!out.includes("new jobs wait"), "the design's words, which the worker does not do, are not drawn");
  const noHold = draw(overviewCaps, snapshot({ settings: { overlay: { dailyCap: 40 } }, dollars: null }));
  assert.ok(!noHold.includes(SOFT_HOLD_TEXT) && !noHold.includes("cap__hold") && noHold.includes(COUNT_WINDOWS_UTC_TEXT));
  assert.ok(draw(overviewCaps, snapshot({ settings: { overlay: {} }, dollars: null })).includes(CAPS_EMPTY_TEXT));
});

/** A capsule's tone, by its title's name and window ("Jobs today"). */
const capTone = (out, what) => new RegExp(`title="${what}: \\d+%"><svg class="tone-([a-z]+)"`).exec(out)?.[1] ?? null;

test("Caps: a window's tone is the budget's own band (budget.mjs windowState): amber from the soft hold, full at the cap", () => {
  const caps = (budget, overlay, dollars = { rows: [] }) => draw(overviewCaps, snapshot({ budget, settings: { overlay }, dollars }));
  // The soft hold turns a job window amber where the next start would pass it, floor(cap * pct / 100), and no sooner.
  assert.equal(capTone(caps({ day: 32 }, { dailyCap: 40, softHoldPct: 80 }), "Jobs today"), "attention");
  assert.equal(capTone(caps({ day: 31 }, { dailyCap: 40, softHoldPct: 80 }), "Jobs today"), "ok");
  assert.equal(capTone(caps({ day: 40 }, { dailyCap: 40, softHoldPct: 80 }), "Jobs today"), "failed", "at the cap: full");
  assert.equal(capTone(caps({ day: 39 }, { dailyCap: 40 }), "Jobs today"), "ok", "no soft hold: ok up to the cap");
  // The token window takes no soft hold: past the hold's percent it is still open, and full at its cap.
  assert.equal(capTone(caps({ tokensToday: 90 }, { dailyTokenCap: 100, softHoldPct: 80 }), "Tokens today"), "ok");
  assert.equal(capTone(caps({ tokensToday: 100 }, { dailyTokenCap: 100, softHoldPct: 80 }), "Tokens today"), "failed");
  // A dollar window is full where its counter says so (the worker's own `full`), even short of 100%.
  const dollar = (full) => caps({}, {}, { rows: [{ ledger: "deployment", name: null, window: "day", capMicros: 100, counterMicros: 99, full }] });
  assert.equal(capTone(dollar(true), "Deploy \\$ today"), "failed");
  assert.equal(capTone(dollar(false), "Deploy \\$ today"), "ok");
});

test("Caps: a folder scope is named by its last folder for every role, and no line writes a scope's raw name", () => {
  const dollars = { rows: [
    { ledger: "scope", name: "/home/sam/clients/acme-secret", window: "day", capMicros: 5_000_000, counterMicros: 1_000_000, full: false },
    { ledger: "scope", name: "C:\\Users\\sam\\clients\\winfolder", window: "week", capMicros: 5_000_000, counterMicros: 1, full: false },
    { ledger: "scope", name: "acme/widgets", window: "week", capMicros: 5_000_000, counterMicros: 1, full: false },
    { ledger: "scope", name: "github:acme/api", window: "month", capMicros: 5_000_000, counterMicros: 1, full: false },
  ] };
  for (const role of ["operator", "viewer"]) {
    const out = draw(overviewCaps, snapshot({ dollars }), { role });
    for (const raw of ["/home/sam", "clients/acme-secret", "Users", "rob\\"]) assert.ok(!out.includes(raw), `${role}: ${raw} is nowhere`);
    assert.match(out, /<b>\.\.\.\/acme-secret&nbsp;\$<\/b>today/, `${role}: the folder by its last folder`);
    assert.match(out, /<b>\.\.\.\/winfolder&nbsp;\$<\/b>week/, `${role}: a drive path too`);
    assert.match(out, /<b>acme\/widgets&nbsp;\$<\/b>week/, `${role}: a repo as it is`);
    assert.match(out, /<b>github:acme\/api&nbsp;\$<\/b>month/, `${role}: a forge's repo as it is`);
    assert.ok(!/ \$ is (?!model|project)/.test(out), `${role}: the key names a project or a model, never a scope`);
  }
});

test("Caps with each read behind it failed: a counter not read is said, and the empty sentence only where no window has a cap", () => {
  const counts = "The job or token counters could not be read, so their windows are not drawn.";
  // The dollar counters' read failed, with no count cap: the line, never the empty sentence, never the reader's message.
  const lost = draw(overviewCaps, snapshot({ settings: { overlay: {} }, dollars: { rows: [], unreachable: "connect build3.lan" } }));
  assert.ok(lost.includes("The dollar counters could not be read.") && !lost.includes(CAPS_EMPTY_TEXT) && !lost.includes("build3.lan"));
  // Beside a count window: its capsule, and the line.
  const beside = draw(overviewCaps, snapshot({ settings: { overlay: { dailyCap: 40 } }, dollars: { rows: [], unreachable: "x" } }));
  assert.ok(beside.includes('title="Jobs today: ') && beside.includes("The dollar counters could not be read."));
  // A dollar window whose counter came back null (the counters' one read failed): not drawn, said.
  const nul = draw(overviewCaps, snapshot({ settings: { overlay: {} }, dollars: { rows: [{ ledger: "deployment", name: null, window: "day", capMicros: 25_000_000, counterMicros: null, full: false }] } }));
  assert.ok(nul.includes("The dollar counters could not be read.") && !nul.includes(CAPS_EMPTY_TEXT) && !nul.includes("Deploy"));
  // A job counter that is no number, or no budget read at all.
  for (const budget of [{ day: "junk" }, null, undefined]) {
    const out = draw(overviewCaps, snapshot({ settings: { overlay: { dailyCap: 40 } }, dollars: { rows: [] }, budget }));
    assert.ok(out.includes(counts) && !out.includes(CAPS_EMPTY_TEXT) && !out.includes("Jobs today"), JSON.stringify(budget));
  }
  // Every read made and no window with a cap: the empty sentence, naming the overlay it read, and no line of a read.
  const none = draw(overviewCaps, snapshot({ settings: { overlay: {} }, dollars: { rows: [] } }));
  assert.ok(none.includes(CAPS_EMPTY_TEXT) && !none.includes("could not be read"));
  assert.ok(!none.includes("No cap is set"), "the worker's own caps from its environment are in no read, so never that no cap is set");
  assert.ok(!draw(overviewCaps, snapshot()).includes("could not be read"), "every read made: no line");
});

test("Caps draws the overlay's caps only from a settings read made whole: an invalid or missing overlay is said, never the empty sentence", () => {
  const settingsUnread = "The settings overlay could not be read, so its caps are not drawn.";
  // The reader's answer for an overlay the worker's validator refuses, on which the worker refuses every job; a read
  // with no overlay object; and no settings read at all.
  // One word per case (issue #988): an overlay that was read and is refused does not load; one nobody could read, and
  // a view with no overlay, could not be read.
  const settingsRefused = "The settings overlay does not load, so its caps are not drawn.";
  for (const settings of [{ path: "/srv/pi/settings.json", invalid: "dailyCap: must be a positive integer" }, { path: "/srv/pi/settings.json", invalid: "settings file unreadable (EACCES)" }, { path: "/srv/pi/settings.json", overlay: null }, { path: "/srv/pi/settings.json", overlay: [] }, null, undefined]) {
    const what = JSON.stringify(settings) ?? "undefined";
    const refused = typeof settings?.invalid === "string" && !settings.invalid.startsWith("settings file unreadable");
    const settingsUnread = refused ? settingsRefused : "The settings overlay could not be read, so its caps are not drawn.";
    const out = draw(overviewCaps, snapshot({ settings, dollars: { rows: [] } }));
    assert.ok(out.includes(settingsUnread), `${what}: said`);
    assert.equal(out.includes("could not be read"), !refused, `${what}: its own word, and not the other`);
    assert.ok(!out.includes(CAPS_EMPTY_TEXT) && !out.includes("No cap is set"), `${what}: never the empty sentence`);
    assert.ok(!out.includes("must be a positive") && !out.includes("/srv/pi") && !out.includes("EACCES"), `${what}: never the reader's message or path`);
    // Beside the dollar windows, read on their own: those are drawn, and the overlay's are not.
    const beside = draw(overviewCaps, snapshot({ settings }));
    assert.ok(beside.includes(settingsUnread) && beside.includes('title="Deploy $ today: ') && !beside.includes('title="Jobs ') && !beside.includes("Soft hold"), `${what}: the dollar windows alone`);
  }
  // An invalid read that still carries an overlay's keys draws none of them.
  assert.ok(!draw(overviewCaps, snapshot({ settings: { invalid: "x", overlay: { dailyCap: 40, softHoldPct: 80 } } })).includes('title="Jobs today'));
  // Read whole: its caps, and no such line.
  assert.ok(![settingsUnread, settingsRefused].some((line) => draw(overviewCaps, snapshot()).includes(line)));
});

// ---- Waitlists -------------------------------------------------------------------------------------------------------

test("Waitlists: every reason's jobs in the worker's order, each with its project, id, why and one action", () => {
  const out = draw(overviewWaitlists, snapshot());
  assert.match(out, /<svg class="wbar" height="\d+" role="img" aria-label="In line by reason">/);
  const titles = [...out.matchAll(/<p class="wl__h">.*?<b>([^<]+)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(titles, DEFER_BUCKETS.map((b) => WAIT_BUCKET_WORDS[b].title));
  // A slot a gone job holds: nothing here frees it, so no button says so; a link to the host, on Fleet until the host
  // page exists, and the sentence that says how the slot frees.
  // Issue #1298: the job's id opens its run, and the row says what a person can do (the slots), beside its own button.
  assert.match(out, /<span class="ptag">billing<\/span><a href="\/run\?id=gh-c9e1"><span class="code">gh-c9e1<\/span><\/a><span class="wl__t">build3 has no free job slot\. <span class="code">gh-4a7e<\/span> still holds one of its slots\. What you can do: <span class="wl__do"><a class="link" href="\/settings#cf-settings">Change the slots<\/a><\/span><\/span><a class="btn btn--sm btn--ghost" href="\/fleet">Open Fleet<\/a>/);
  assert.ok(!out.includes("Free slot") && !out.includes("btn--danger\" href"), "no write, and no link drawn as one");
  assert.equal(out.split(esc(FREE_SLOT_TEXT)).length, 2, "said once, under the slot group");
  // Chain: the run it waits for. Edit: its trigger's Edit tab (issue #1359), on the configuration page until that page exists.
  assert.match(out, /Chained after gh-b3d7; starts when its folder is free<\/span><a class="btn btn--sm btn--ghost" href="\/run\?id=gh-b3d7">Chain<\/a>/);
  assert.match(out, /<a class="btn btn--sm btn--ghost" href="\/settings">Edit<\/a>/);
  const pages = { ...OVERVIEW_LINKS, trigger: { path: "/automation/triggers/:index" }, "trigger-edit": { path: "/automation/triggers/:index/edit" }, host: { path: "/fleet/host" } };
  const later = draw(overviewWaitlists, snapshot(), { pages });
  assert.match(later, /href="\/automation\/triggers\/3\/edit">Edit</, "its Edit tab (issue #1359)");
  assert.match(later, /<a class="btn btn--sm btn--ghost" href="\/fleet\/host\?name=build3">Open build3<\/a>/, "the host's page by its name, once it exists");
  // Held: how long, and an operator reads the profiles' last answers.
  assert.match(out, /Held until <time datetime="2026-10-09T07:00:00\.000Z" data-time="exact">2026-10-09 07:00 UTC<\/time>\. Held 2h 14m; last answers: <span class="code">ci-green<\/span> not yet/);
  // A retry has made attempts: no Cancel. A job that never started: Cancel, a destructive write.
  assert.match(out, /Attempt 2 of 3 at <time[^>]*>2026-10-08 15:43 UTC<\/time><\/span><\/li>/);
  assert.match(out, /<span class="code">local-aa01<\/span>.*?<form class="act" data-action="cancel-queued" autocomplete="off"><input type="hidden" name="jobId" value="local-aa01"><input type="hidden" name="queue" value="pi-jobs"><button class="btn btn--sm btn--danger" type="submit">Cancel<\/button><\/form>/);
  // An operator reads an unknown reason's token, in the code face, under its own bucket's title.
  assert.ok(out.includes(`Recorded reason: <span class="code">brand-new-why</span>, ${NO_EXPLANATION}`));
  assert.match(out, /<b>A reason this console does not know<\/b><span class="count">1<\/span><\/p><ul class="wl__l"><li><a href="\/run\?id=gh-ee05"><span class="code">gh-ee05<\/span>/);
  // Past its due with no worker taking it: the reader's sentence, whatever the job recorded. One that never started:
  // Cancel. A scheduler's next run: no Cancel (the queue refuses to remove it), but its cron trigger's Edit, on the
  // configuration page until the trigger page exists.
  // The scheduler's run reads as its trigger and its run time, the raw id in its title.
  const sched = `repeat:nightly-tidy:${at(15, 30)}`;
  const schedId = `<span class="code" title="${sched}">nightly-tidy, <time datetime="2026-10-08T15:30:00.000Z" data-time="exact">2026-10-08 15:30 UTC</time> run</span>`;
  assert.match(out, /<span class="code">gh-ff06<\/span><\/a><span class="wl__t">Due since <time datetime="2026-10-08T15:36:08\.000Z" data-time="exact">2026-10-08 15:36 UTC<\/time>; no worker has taken it\. What you can do: <span class="wl__do"><a class="link" href="\/fleet">Open Fleet<\/a><\/span><\/span><form class="act" data-action="cancel-queued"/);
  assert.ok(out.includes(`${schedId}</a><span class="wl__t">Due since <time datetime="2026-10-08T15:30:00.000Z" data-time="exact">2026-10-08 15:30 UTC</time>; no worker has taken it. What you can do: <span class="wl__do"><a class="link" href="/fleet">Open Fleet</a></span></span><a class="btn btn--sm btn--ghost" href="/settings">Edit</a></li>`));
  assert.ok(!out.includes(`value="${sched}"`), "no Cancel for a scheduler's next run");
  assert.ok(later.includes(schedId) && later.includes('href="/automation/triggers/1/edit">Edit<'), "its trigger by index, once the page exists");
  assert.match(out, /<div class="qrow"><span class="card__sub">Queues<\/span><span class="qp"><b class="code">pi-jobs<\/b>1 waiting, 8 delayed<\/span>/);
  assert.match(out, /<span class="qp"><b class="code">@mini2<\/b>paused, 1 held by the pause<\/span>/);
  assert.match(out, /Scheduled: <span class="code">nightly-tidy<\/span> <time/);
  // A scheduler whose key the reader refused is left out, never named by BullMQ's job name ("local").
  const refused = draw(overviewWaitlists, snapshot({ schedulers: [{ key: null, name: "local", pattern: "0 3 * * *", next: Date.UTC(2026, 9, 9, 3, 0), overdueMs: 0 }] }));
  assert.ok(!refused.includes('<span class="code">local</span>'), "never local");
  assert.match(out, new RegExp(`${SOFT_HOLD_REFUSED_TEXT} <a href="/runs\\?outcome=refused&amp;reason=soft-hold">3 today</a>\\.`));
  assert.ok(out.includes(WAITING_UNKNOWN_PROJECT_TEXT));
});

test("Waitlists: a read cut at its queue bound or inside a queue says the counts are a floor, in one line, for every role", () => {
  const queues = (n, truncated = () => false) => Array.from({ length: n }, (_, i) => ({ queue: i === 0 ? "pi-jobs" : `pi-jobs@h${i}`, inLine: 0, scheduled: 0, truncated: truncated(i) }));
  const floorOf = (extra) => {
    const lines = ["operator", "viewer"].map((role) => [...draw(overviewWaitlists, snapshot({ waiting: waitingOf(WAITING, extra) }), { role }).matchAll(/<p class="card__sub">([^<]*a floor\.)<\/p>/g)].map((m) => m[1]));
    assert.deepEqual(lines[1], lines[0], "a viewer reads what an operator reads");
    return lines[0];
  };
  assert.deepEqual(floorOf({ byQueue: queues(64), queuesCut: 3, truncated: true }), ["Only the first 64 queues were read; 3 more were not, so the counts are a floor."]);
  assert.deepEqual(floorOf({ byQueue: queues(64, (i) => i === 5), queuesCut: 1, truncated: true }), ["Only the first 64 queues were read; 1 more was not, and a queue holds more waiting jobs than are read, so the counts are a floor."]);
  assert.deepEqual(floorOf({ byQueue: queues(4, (i) => i === 2), queuesCut: 0, truncated: true }), ["A queue holds more waiting jobs than are read, so the counts are a floor."]);
  assert.deepEqual(floorOf({ byQueue: queues(4), queuesCut: 0, truncated: false }), []);
});

test("Waitlists with its read failed or cut: says so, and never its calm line", () => {
  const retry = [row({ jobId: "gh-r1", bucket: "retry", why: "retry", known: true, attempt: 2, attempts: 3, attemptsMade: 1, untilAt: NOW + M })];
  assert.ok(draw(overviewWaitlists, snapshot({ waiting: waitingOf(retry) })).includes(`<b>${WAITLISTS_CALM}</b>`), "read whole: calm");
  for (const role of ["operator", "viewer"]) {
    const lost = draw(overviewWaitlists, snapshot({ waiting: { unreachable: true } }), { role });
    assert.ok(lost.includes("The waiting jobs could not be read.") && !lost.includes(WAITLISTS_CALM), role);
    for (const extra of [{ truncated: true, queuesCut: 2 }, { truncated: true, byQueue: [{ queue: "pi-jobs", inLine: 1, scheduled: 0, truncated: true }] }]) {
      const cut = draw(overviewWaitlists, snapshot({ waiting: waitingOf(retry, extra) }), { role });
      assert.ok(!cut.includes(WAITLISTS_CALM) && cut.includes("so the counts are a floor."), `${role}: ${JSON.stringify(extra)}`);
    }
  }
});

test("Waitlists for a viewer: the worker's vocabulary, no action, no profile, no slot sentence", () => {
  const out = draw(overviewWaitlists, snapshot(), { role: "viewer" });
  assert.ok(!out.includes("data-action") && !out.includes("btn--danger") && !out.includes(">Chain<") && !out.includes(">Edit<") && !out.includes("btn--ghost"));
  assert.ok(!out.includes("ci-green") && !out.includes(esc(FREE_SLOT_TEXT)));
  // A reason this console has no words for was recorded: a viewer reads it so, as an operator does, never "No reason
  // was recorded"; a job with no record at all does read that.
  const unknown = `<span class="code">gh-ee05</span></a><span class="wl__t">Recorded reason: <span class="code">brand-new-why</span>, ${NO_EXPLANATION}</span>`;
  assert.ok(out.includes(unknown) && draw(overviewWaitlists, snapshot()).includes(unknown));
  assert.match(out, /<span class="code">gh-dd04<\/span><\/a><span class="wl__t">No reason was recorded<\/span>/);
  // Issue #1298: a viewer, who cannot act, reads where an operator changes it, as links to pages, never a button.
  assert.match(out, /Where an operator changes it: <span class="wl__do"><a class="link" href="\/settings#cf-pause-windows">Edit the pause windows<\/a><\/span>/);
  assert.ok(!out.includes("What you can do"), "never told to do what a viewer cannot");
  assert.match(out, /build3 has no free job slot/, "the worker's own sentences are the vocabulary a viewer reads");
});

test("Waitlists: Cancel only for a job cancel-queued would plan, Edit only where the record names a trigger", () => {
  const job = (o) => row({ jobId: "gh-x", bucket: "slot", ...o });
  const cancels = (r) => draw(overviewWaitlists, snapshot({ waiting: waitingOf([r]) })).includes('data-action="cancel-queued"');
  assert.equal(cancels(job({})), true);
  for (const bad of [{ attemptsMade: 1 }, { attemptsMade: null }, { stalled: 1 }, { stalled: null }, { recovery: true }, { schedulerNext: true }, { jobId: "bad id" }]) assert.equal(cancels(job(bad)), false, JSON.stringify(bad));
  const held = row({ jobId: "gh-h", bucket: "check", held: { since: NOW - M, label: null, checks: 1, after: null, answers: [] } });
  const out = draw(overviewWaitlists, snapshot({ waiting: waitingOf([held]) }));
  assert.ok(!out.includes(">Edit<") && out.includes('data-action="cancel-queued"'), "no trigger: no Edit; it never started: Cancel");
  // A bucket with nothing for a slot, a run or a check says so once; more than the list shows is counted.
  const many = Array.from({ length: WAITLIST_ROWS_MAX + 2 }, (_, i) => row({ jobId: `gh-r${i}`, bucket: "retry", why: "retry", known: true, attempt: 2, attempts: 3, attemptsMade: 1, untilAt: NOW + i * M }));
  const calm = draw(overviewWaitlists, snapshot({ waiting: waitingOf(many) }));
  assert.ok(calm.includes(`<b>${WAITLISTS_CALM}</b>`));
  assert.ok(!draw(overviewWaitlists, snapshot({ waiting: waitingOf([held]) })).includes(WAITLISTS_CALM), "a job held on a check is no calm");
  assert.ok(calm.includes(`And 2 more waiting for this, not listed: this card lists the first ${WAITLIST_ROWS_MAX} of each reason; <a class="link" href="/fleet/jobs#p-wj-held">every one is on Jobs</a>.`), "#748's promise: the rest link to Held and delayed (#1298)");
  const lost = draw(overviewWaitlists, snapshot({ waiting: { unreachable: true } }));
  assert.ok(lost.includes("The waiting jobs could not be read.") && lost.includes('class="qrow"'));
});

test("Waitlists: each action only where its rule holds: the held slot's link, Chain and Edit by bucket, Edit by a cron trigger", () => {
  const orphanHost = [{ name: "build3", concurrency: "2", jobs: [{ id: "gh-4a7e", p: null, at: NOW - H, o: true }], jobsMore: 0, staleMs: 1000 }];
  const list = (rows, over = {}, opts = {}) => draw(overviewWaitlists, snapshot({ waiting: waitingOf(rows), ...over }), opts);
  // A slot row waiting on something a gone job's slot does not free (a size no host fits) is no held slot.
  const size = list([row({ jobId: "gh-x", bucket: "slot", why: "size-never-fits", known: true, host: "build3" })], { hostBudgets: orphanHost });
  assert.ok(!size.includes("still holds one of its slots") && !size.includes(">Open Fleet<") && !size.includes(esc(FREE_SLOT_TEXT)));
  assert.ok(size.includes('data-action="cancel-queued"'));
  for (const why of ["host-slot", "host-budget"]) assert.ok(list([row({ jobId: "gh-x", bucket: "slot", why, known: true, host: "build3" })], { hostBudgets: orphanHost }).includes(">Open Fleet<"), why);
  // Past its due a job waits on nothing its record names: Cancel, never the record's Chain or Edit.
  const due = list([row({ jobId: "gh-x", bucket: "due", why: "chained", known: true, holder: "gh-b3d7", dueAt: NOW - 3 * M }), row({ jobId: "gh-y", bucket: "due", why: "wait-after", known: true, trigger: 2, dueAt: NOW - 3 * M })]);
  assert.ok(!due.includes(">Chain<") && !due.includes(">Edit<"));
  assert.equal((due.match(/data-action="cancel-queued"/g) ?? []).length, 2);
  // A scheduler's run is edited through its cron trigger alone: a label trigger of the same id is not its scheduler.
  const sched = row({ jobId: `repeat:nightly-tidy:${NOW - M}`, bucket: "due", schedulerNext: true, dueAt: NOW - M });
  assert.ok(!list([sched], { triggers: { triggers: [{ type: "label", id: "nightly-tidy", index: 5 }] } }).includes(">Edit<"));
  assert.ok(list([sched]).includes('href="/settings">Edit<'));
  // And by its own id: beside another cron trigger, a scheduler no trigger is named for gets no Edit; the one named for
  // it, its own index.
  const other = row({ jobId: `repeat:hourly-sync:${NOW - M}`, bucket: "due", schedulerNext: true, dueAt: NOW - M });
  assert.ok(!list([other]).includes(">Edit<"), "nightly-tidy's trigger is not hourly-sync's");
  const pages = { ...OVERVIEW_LINKS, trigger: { path: "/automation/triggers/:index" }, "trigger-edit": { path: "/automation/triggers/:index/edit" } };
  const both = { triggers: { triggers: [...snapshot().triggers.triggers, { type: "cron", id: "hourly-sync", index: 3 }] } };
  assert.ok(list([other], both, { pages }).includes('href="/automation/triggers/4/edit">Edit<'));
  assert.ok(list([sched], both, { pages }).includes('href="/automation/triggers/1/edit">Edit<'));
});

test("Waitlists on a read-only console: an operator reads every row and its sentence, and gets no action, link or form", () => {
  const orphanHost = [{ name: "build3", concurrency: "2", jobs: [{ id: "gh-4a7e", p: null, at: NOW - H, o: true }], jobsMore: 0, staleMs: 1000 }];
  const rows = [row({ jobId: "gh-a", bucket: "slot", why: "host-slot", known: true, host: "build3" }), row({ jobId: "gh-b", bucket: "run", why: "chained", known: true, holder: "gh-b3d7" }), row({ jobId: "gh-c", bucket: "check", why: "wait-after", known: true, trigger: 2, untilAt: NOW + H }), row({ jobId: "gh-d", bucket: "pause", why: "pause-window", known: true, untilAt: NOW + H })];
  const out = draw(overviewWaitlists, snapshot({ hostBudgets: orphanHost, waiting: waitingOf(rows) }), { readOnly: true });
  assert.ok(!out.includes("data-action") && !out.includes(">Chain<") && !out.includes(">Edit<") && !out.includes(">Open Fleet<"));
  assert.ok(out.includes("still holds one of its slots") && out.includes(esc(FREE_SLOT_TEXT)), "an operator still reads the held slot's sentences");
});

test("Waitlists' foot: a hold stamped after now says no held time; a fire already past is not scheduled; a floor says at least", () => {
  const future = row({ jobId: "gh-h", bucket: "check", why: "wait-throttled", known: true, held: { since: NOW + 5 * M, label: null, checks: 1, after: null, answers: [] } });
  assert.ok(!draw(overviewWaitlists, snapshot({ waiting: waitingOf([future]) })).includes(". Held"));
  const past = draw(overviewWaitlists, snapshot({ schedulers: [{ key: "old", name: "old", next: NOW - H }, { key: "soon", name: "soon", next: NOW + H }] }));
  assert.ok(past.includes('<span class="code">soon</span>') && !past.includes('<span class="code">old</span>'));
  assert.match(draw(overviewWaitlists, snapshot({ softHoldToday: { count: 2, floor: true } })), />at least 2 today</);
  assert.match(draw(overviewWaitlists, snapshot({ softHoldToday: { count: 2, floor: false } })), />2 today</);
  // With a soft hold set, a day with none says so; with none set and none refused, no line.
  assert.ok(draw(overviewWaitlists, snapshot({ softHoldToday: { count: 0, floor: false } })).includes(`${SOFT_HOLD_REFUSED_TEXT} 0 today.`));
  assert.ok(!draw(overviewWaitlists, snapshot({ softHoldToday: { count: 0, floor: false }, settings: { overlay: { dailyCap: 40 } } })).includes(SOFT_HOLD_REFUSED_TEXT));
  // The next fires, soonest first.
  const order = draw(overviewWaitlists, snapshot({ schedulers: [{ key: "late", name: "late", next: NOW + 2 * H }, { key: "soon", name: "soon", next: NOW + H }] }));
  assert.ok(order.indexOf('<span class="code">soon</span>') < order.indexOf('<span class="code">late</span>'));
});

test("Scheduled names a scheduler by its key alone: one whose key the reader refused is left out, whatever its job name", () => {
  // BullMQ's `name` is the job's ("local" for every cron trigger), so it never stands in for a refused key.
  const schedulers = [
    { key: null, name: "local", pattern: "0 * * * *", every: null, next: NOW + 5 * M, overdueMs: 0 },
    { key: "nightly-tidy", name: "local", pattern: "0 3 * * *", every: null, next: NOW + 9 * M, overdueMs: 0 },
  ];
  const line = /Scheduled: (.*?)<\/p>/.exec(draw(overviewWaitlists, snapshot({ schedulers })))?.[1] ?? "";
  assert.ok(line.includes('<span class="code">nightly-tidy</span>'), "the keyed scheduler is drawn");
  assert.equal((line.match(/<span class="code">/g) ?? []).length, 1, "and only it");
  assert.ok(!line.includes("local") && !line.includes("more"), "the refused one is neither named nor counted");
  // With only the refused one, no Scheduled line at all.
  assert.ok(!draw(overviewWaitlists, snapshot({ schedulers: schedulers.slice(0, 1) })).includes("Scheduled:"));
});

test("a scheduler's run is named by its trigger and its run time wherever a row draws its id, the raw id in its title", () => {
  const id = `repeat:hourly-sync:${at(15, 0)}`;
  assert.deepEqual(schedulerRunOf(id), { scheduler: "hourly-sync", at: at(15, 0) });
  for (const other of ["gh-1", "repeat:x", `repeat::${at(15, 0)}`, `repeat:a b:${at(15, 0)}`, "repeat:x:01", null]) assert.equal(schedulerRunOf(other), null, String(other));
  assert.deepEqual(schedulerRunOf("repeat:x:9999999999999999"), { scheduler: "x", at: null }, "a slot no date can show");
  const shown = `<span class="code" title="${id}">hourly-sync, <time datetime="2026-10-08T15:00:00.000Z" data-time="exact">2026-10-08 15:00 UTC</time> run</span>`;
  const triggers = { triggers: [{ type: "cron", id: "hourly-sync", index: 3 }] };
  assert.ok(draw(overviewWaitlists, snapshot({ triggers, waiting: waitingOf([row({ jobId: id, bucket: "due", schedulerNext: true, dueAt: at(15, 0) })]) })).includes(shown));
  // In Needs you the reference is the item's one cut element, so its time is words, never an element inside it.
  assert.ok(draw(homeYou, snapshot({ failed: { rows: [{ jobId: id, queue: "pi-jobs" }], more: 0 } }), { query: { kind: "do" } }).includes(`<span class="ny__ref" title="${id}">hourly-sync, 2026-10-08 15:00 UTC run</span>`), "a failed scheduler run in Needs you too");
  const far = draw(overviewWaitlists, snapshot({ waiting: waitingOf([row({ jobId: "repeat:x:9999999999999999", bucket: "none" })]) }));
  assert.ok(far.includes('<span class="code">repeat:x:9999999999999999</span>'), "with no date to show, the raw id");
});

test("Waitlists: a job in the queue of a host the registry no longer names says so, and the Queues line lists that queue", () => {
  const stray = row({ jobId: "gh-z1", bucket: "slot", why: "host-slot", known: true, host: "zeta", queue: "pi-jobs@zeta" });
  const waiting = waitingOf([stray], { byQueue: [{ queue: "pi-jobs", inLine: 0, scheduled: 0, truncated: false }, { queue: "pi-jobs@zeta", inLine: 1, scheduled: 0, truncated: false }, { queue: "pi-jobs@old", inLine: 0, scheduled: 0, truncated: false }] });
  for (const role of ["operator", "viewer"]) {
    const out = draw(overviewWaitlists, snapshot({ waiting }), { role });
    assert.ok(out.includes('. It is in <span class="code">pi-jobs@zeta</span>, whose machine is not in the registry'), role);
    assert.ok(out.includes('<span class="qp"><b class="code">@zeta</b>1 in line, its machine not in the registry</span>'), `${role}: the queue the waiting read found it in`);
    assert.ok(!out.includes("@old"), `${role}: a queue with nothing in line is not listed`);
  }
  // A host the registry names is no stray; a registry that could not be read judges none.
  assert.ok(!draw(overviewWaitlists, snapshot({ waiting: waitingOf([{ ...stray, queue: "pi-jobs@mini2" }]) })).includes("not in the registry"));
  assert.ok(!draw(overviewWaitlists, snapshot({ waiting, queue: { ...snapshot().queue, fleetDegraded: "x" } })).includes("whose host is not in the registry"));
});

// ---- why a job waits -------------------------------------------------------------------------------------------------

test("waitingSentence fills the worker's own sentence; a hole, an instant past the clock's range or a missing row says the bucket", () => {
  const fill = { host: "build3", holder: "gh-1", endpoint: "ollama", untilAt: NOW + M, resetAt: NOW + 90 * M, attempt: 2, attempts: 3 };
  for (const [why, { bucket }] of Object.entries(DEFER_WHYS)) {
    const out = String(waitingSentence(row({ bucket, why, known: true, ...fill })));
    assert.doesNotMatch(out, /[{}]|unknown/, why);
  }
  assert.equal(String(waitingSentence(row({ bucket: "slot", why: "host-slot", known: true }))), WAIT_BUCKET_WORDS.slot.title, "no host: the title");
  assert.equal(String(waitingSentence(row({ bucket: "check", why: "wait-after", known: true, untilAt: 9e15, dueAt: null }))), WAIT_BUCKET_WORDS.check.title);
  assert.equal(String(waitingSentence(row({ bucket: "zzz" }))), WAIT_BUCKET_WORDS.none.title);
  assert.equal(waitingSentence(null), null);
  assert.equal(String(waitingSentence(row({ bucket: "slot", why: "<b>new</b>", known: false }))), WAIT_BUCKET_WORDS.slot.title, "a token outside the charset is not one");
  assert.equal(String(waitingSentence(row({ bucket: "none", why: null, known: false }))), WAIT_BUCKET_WORDS.none.title, "no record: no reason was recorded");
  assert.equal(String(waitingSentence(row({ bucket: "unknown", why: "newer-reason", known: false }))), `Recorded reason: <span class="code">newer-reason</span>, ${NO_EXPLANATION}`, "a reason recorded is said so");
  assert.equal(String(waitingSentence(row({ bucket: "due", why: "host-slot", known: true, host: "build3", dueAt: at(15, 30) }))), 'Due since <time datetime="2026-10-08T15:30:00.000Z" data-time="exact">2026-10-08 15:30 UTC</time>; no worker has taken it', "past its due: the reader's own sentence, whatever was recorded");
  assert.equal(String(waitingSentence(row({ bucket: "due", dueAt: null }))), WAIT_BUCKET_WORDS.due.title, "no due instant: the title");
  // The reader's `known` decides: a reason it did not mark either way is no token, and one it marked unknown is.
  assert.equal(String(waitingSentence(row({ bucket: "slot", why: "host-slot", known: null, host: "build3" }))), WAIT_BUCKET_WORDS.slot.title);
  assert.match(String(waitingSentence(row({ bucket: "unknown", why: "host-slot", known: false, host: "build3" }))), /^Recorded reason: <span class="code">host-slot<\/span>/);
});

test("waitingSentence is the cancel preview's line (`actions.mjs` waitingLine), so the two say why alike", () => {
  const rows = [
    ...WAITING,
    row({ bucket: "slot", why: "endpoint", known: true, endpoint: "ollama-1" }),
    row({ bucket: "retry", why: "retry", known: true, attempt: 3, attempts: 5, dueAt: NOW + 2 * M }),
    // Past its due: the due rule first, a reason this console does not know included; no due instant: the title.
    row({ bucket: "due", why: "brand-new-why", known: false, dueAt: NOW - 2 * M }),
    row({ bucket: "due", dueAt: null }),
    // An instant past the year 9999 has no date to show: the record's `until` gives way to the due, then to the title.
    row({ bucket: "check", why: "wait-after", known: true, untilAt: DEFER_TIME_MAX_MS + 1, dueAt: NOW + M }),
    row({ bucket: "check", why: "wait-after", known: true, untilAt: DEFER_TIME_MAX_MS, dueAt: null }),
    row({ bucket: "due", dueAt: DEFER_TIME_MAX_MS + 1 }),
  ];
  for (const r of rows) assert.equal(String(waitingSentence(r)), String(waitingLine(r).bar), r.jobId ?? r.why);
});

// ---- Hosts -----------------------------------------------------------------------------------------------------------

test("hostSkewText: a host's clock against this console's, both ways, only past the claim's bound", () => {
  assert.equal(hostSkewText({ name: "build3", skewMs: 108_000, staleMs: 120_000, ttlAgeMs: 12_000 }), "build3's clock is about 1m 48s behind this console's: its beat says 2m ago, and Valkey last refreshed its row 12s ago.");
  assert.equal(hostSkewText({ name: "mini1", skewMs: -95_000, staleMs: 0, ttlAgeMs: 4_000 }), "mini1's clock is about 1m 35s ahead of this console's: Valkey last refreshed its row 4s ago, and its beat is stamped later than that.");
  assert.equal(hostSkewText({ name: "x", skewMs: HOST_SKEW_CLAIM_MS, staleMs: 40_000, ttlAgeMs: 10_000 }), null, "at the bound: no claim");
  assert.equal(hostSkewText({ name: "x", skewMs: null, staleMs: 40_000, ttlAgeMs: 10_000 }), null);
  assert.equal(hostSkewText({ name: "x", skewMs: 90_000, staleMs: 100_000, ttlAgeMs: null }), null);
});

test("Hosts: each host's beat, venues, slots, doctor, queue and pause; the fleet's state and Pause everything in the head", () => {
  const snap = snapshot();
  snap.hostBudgets[0] = { ...snap.hostBudgets[0], staleMs: 2 * M, skewMs: 108_000, ttlAgeMs: 12_000 };
  snap.hostBudgets[1] = { ...snap.hostBudgets[1], staleMs: 75_000, skewMs: 0, ttlAgeMs: 75_000 };
  snap.hostBudgets[2] = { ...snap.hostBudgets[2], noExpiry: true };
  const out = draw(overviewHosts, snap);
  // mini1 beats late: the head says what it counts, the hosts registered, those beating and BullMQ's connected. build3's
  // clock runs behind, but Valkey refreshed its row 12s ago: it beats, and its beat's age is Valkey's.
  assert.match(out, /<h2>Machines<\/h2><span class="card__sub">3 registered, 2 beating, 3 connected<\/span>/);
  assert.match(out, /aria-label="beating"><\/span><span class="hostrow__n"><b>build3<\/b>[^]*?<span class="hostrow__beat"><svg[^>]*><use href="#i-beat"><\/use><\/svg>12s<\/span>/, "the skewed host beats, 12s ago");
  assert.match(out, /<form class="act" data-action="fleet-pause" autocomplete="off"><button class="btn btn--sm btn--danger" type="submit"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-pause"><\/use><\/svg>Pause everything<\/button><\/form>/);
  assert.match(out, /<span class="hostrow__n"><b>build3<\/b><span>podman<\/span><\/span>/);
  assert.match(out, /<span class="hostrow__beat tone-attention">.*?1m 15s<\/span>|<span class="hostrow__beat tone-attention">.*?1m<\/span>/, "a late beat in the attention ink");
  assert.match(out, /Doctor: Docker daemon unreachable, 3 days old, stale/);
  assert.match(out, /1 doctor warning/);
  assert.ok(out.includes(`<span class="faint">${NO_DOCTOR_TEXT}</span>`));
  assert.match(out, /<span class="code">@build3<\/span> 0 waiting, 1 running/);
  assert.match(out, /<span class="code">@mini2<\/span> paused, 1 waiting, 1 running/);
  // The registry's notes in the attention tone, each with its glyph as the doctor's line has its own: never colour alone.
  const glyph = '<span class="tinted tone-attention"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-attention"></use></svg>';
  assert.ok(out.includes(`${glyph}${esc("build3's clock is about 1m 48s behind this console's")}`));
  assert.ok(out.includes(`${glyph}${HOST_NO_EXPIRY_TEXT}</span>`));
  // Each host's own queue: pause it, or resume it when paused (a paid write); none for a queue the snapshot lacks.
  assert.match(out, /data-action="queue-pause" autocomplete="off"><input type="hidden" name="queue" value="pi-jobs@build3"><button class="btn btn--sm btn--round btn--danger" type="submit" aria-label="Pause build3">/);
  assert.match(out, /data-action="queue-resume" autocomplete="off"><input type="hidden" name="queue" value="pi-jobs@mini2"><button class="btn btn--sm btn--round btn--paid" type="submit" aria-label="Resume mini2">/);
  const noQueue = draw(overviewHosts, snapshot({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }] }));
  assert.ok(!noQueue.includes("queue-pause"));
  // The fleet paused: Resume everything, paid, and no Pause; partly paused: named, with both, as Fleet offers them.
  const paused = draw(overviewHosts, snapshot({ queue: { ...snapshot().queue, pausedState: true } }));
  assert.match(paused, /data-action="fleet-resume".*?btn--paid.*?Resume everything/);
  assert.ok(!paused.includes('data-action="fleet-pause"'));
  const partly = draw(overviewHosts, snapshot({ queue: { ...snapshot().queue, pausedPartial: true } }));
  assert.match(partly, /Partly paused: 1 machine queue</, "how many, never which: the Queues line and the host's row name it");
  assert.match(partly, /<span class="end">.*?data-action="fleet-pause".*?Pause everything<\/button><\/form><form class="act" data-action="fleet-resume" autocomplete="off"><button class="btn btn--sm btn--paid" type="submit">.*?Resume everything<\/button><\/form>/);
  assert.ok(!out.includes('data-action="fleet-resume"'), "nothing paused: no Resume everything");
  // A viewer: no write at all.
  assert.ok(!draw(overviewHosts, snap, { role: "viewer" }).includes("data-action"));
});

test("Hosts: a partial pause says how many queues are paused, never their names, whatever their length", () => {
  const long = `build-${"x".repeat(51)}-gpu-03`;
  const headOf = (queueCounts) => /<div class="card__head">[^]*?<\/div>/.exec(draw(overviewHosts, snapshot({ queue: { ...snapshot().queue, pausedPartial: true }, queueCounts })))?.[0] ?? "";
  const chip = (queueCounts) => /<span class="chip tone-attention"><svg[^]*?<\/svg>([^<]*)<\/span>/.exec(headOf(queueCounts))?.[1] ?? null;
  const qc = snapshot().queueCounts;
  assert.equal(chip(qc), "Partly paused: 1 machine queue");
  const many = [...qc.map((q) => (q.queue === "pi-jobs@build3" ? { ...q, paused: true } : q)), { queue: `pi-jobs@${long}`, paused: true, counts: {} }];
  assert.equal(chip(many), "Partly paused: 3 machine queues");
  assert.ok(!headOf(many).includes(long) && !headOf(many).includes("@"), "no queue named in the head");
  assert.equal(chip(qc.map((q) => ({ ...q, paused: q.queue === "pi-jobs" }))), "Partly paused: the shared queue");
  assert.equal(chip(qc.map((q) => (q.queue === "pi-jobs" ? { ...q, paused: true } : q))), "Partly paused: the shared queue and 1 machine queue");
  assert.equal(chip(qc.map((q) => ({ ...q, paused: false }))), "Partly paused: some queues", "a partial pause no queue count shows");
  // Each paused queue is named where there is room: the Waitlists' Queues line.
  assert.ok(draw(overviewWaitlists, snapshot({ queueCounts: many })).includes(`<span class="qp"><b class="code">@${long}</b>paused</span>`));
});

test("Hosts: the head's count says what it counts: beating hosts, all three where they differ, BullMQ's connected with no row", () => {
  const head = (snap) => /<h2>Machines<\/h2><span class="card__sub">([^<]+)<\/span>/.exec(draw(overviewHosts, snap))?.[1] ?? null;
  assert.equal(head(snapshot()), "3 beating", "every registered host beats, and BullMQ sees no more");
  assert.equal(head(snapshot({ queue: { ...snapshot().queue, workers: 5 } })), "3 registered, 3 beating, 5 connected");
  const late = snapshot().hostBudgets.map((h, i) => (i === 0 ? { ...h, staleMs: BEAT_FRESH_MS + 1, ttlAgeMs: BEAT_FRESH_MS + 1 } : h));
  assert.equal(head(snapshot({ hostBudgets: late, queue: { ...snapshot().queue, workers: 2 } })), "3 registered, 2 beating");
  // No registry row: the workers BullMQ sees, by their own word, never as hosts that beat.
  assert.equal(head(snapshot({ hostBudgets: [], queue: { ...snapshot().queue, workers: 2 } })), "2 connected");
  assert.equal(head(snapshot({ hostBudgets: [], queue: { ...snapshot().queue, workers: "unknown" } })), "none registered");
  assert.equal(head(snapshot({ queue: { ...snapshot().queue, fleetDegraded: "x" } })), "as last seen");
});

test("Hosts: a beat exactly a minute old is fresh; a host's own queue is the one named for it, never a name that ends the same", () => {
  const fresh = draw(overviewHosts, snapshot({ hostBudgets: [{ name: "build3", concurrency: "2", jobs: [], staleMs: BEAT_FRESH_MS }] }));
  assert.ok(fresh.includes('aria-label="beating"') && !fresh.includes("hostrow__beat tone-attention"));
  const named = draw(overviewHosts, snapshot({ hostBudgets: [{ name: "ild3", concurrency: "2", jobs: [], staleMs: 1 }], queueCounts: [{ queue: "pi-jobs@build3", paused: false, counts: {} }, { queue: "pi-jobs@ild3", paused: false, counts: {} }] }));
  assert.match(named, /name="queue" value="pi-jobs@ild3"/);
  assert.ok(!named.includes('value="pi-jobs@build3"'));
});

test("Hosts: no worker online leads; stale beats are the softer note; an unread registry is said, never as empty", () => {
  const none = draw(overviewHosts, snapshot({ queue: { ...snapshot().queue, workers: "unknown" }, hostBudgets: [] }));
  assert.ok(none.includes(NO_WORKER_TEXT) && none.includes(HOSTS_EMPTY.body));
  assert.match(none, /<a class="btn btn--sm" href="\/fleet">Open Fleet<\/a>/);
  const stale = draw(overviewHosts, snapshot({ hostBudgets: snapshot().hostBudgets.map((h) => ({ ...h, staleMs: BEAT_FRESH_MS + 1, ttlAgeMs: BEAT_FRESH_MS + 1 })) }));
  assert.ok(stale.includes(STALE_BEATS_TEXT) && !stale.includes(NO_WORKER_TEXT));
  const blind = draw(overviewHosts, snapshot({ queue: { ...snapshot().queue, fleetDegraded: "registry unreadable at 10.9.9.9" } }));
  assert.ok(blind.includes(REGISTRY_UNREAD_TEXT) && !blind.includes("10.9.9.9") && !blind.includes(NO_WORKER_TEXT));
  assert.match(blind, /<span class="card__sub">as last seen<\/span>/);
  const empty = draw(overviewHosts, snapshot({ hostBudgets: [], queue: { ...snapshot().queue, fleetDegraded: "registry unreadable" } }));
  assert.ok(empty.includes(REGISTRY_UNREAD_TEXT) && !empty.includes(HOSTS_EMPTY.body), "no row read: not known, never no host registered");
});

// Issue #737: the Hosts row follows Running's rule over a registry that could not be read this tick.
test("Hosts over an unread registry: every row's dot judges nothing and its age is as last seen, as Running's slots are", () => {
  const late = snapshot().hostBudgets.map((h, i) => (i === 0 ? { ...h, staleMs: BEAT_FRESH_MS + 15_000, ttlAgeMs: BEAT_FRESH_MS + 15_000 } : h));
  const read = draw(overviewHosts, snapshot({ hostBudgets: late }));
  assert.match(read, /aria-label="beat late"/, "a registry read this tick judges the beat");
  assert.match(read, /hostrow__beat tone-attention/);
  const blind = draw(overviewHosts, snapshot({ hostBudgets: late, queue: { ...snapshot().queue, fleetDegraded: "registry unreadable" } }));
  const rows = blind.match(/<li class="hostrow">[^]*?<\/li>/g) ?? [];
  assert.equal(rows.length, late.length, "the rows last seen are drawn");
  assert.equal(BEAT_NOT_READ_WORDS, "beat not read");
  for (const row of rows) {
    assert.ok(row.startsWith(`<li class="hostrow"><span class="dot tone-idle" role="img" aria-label="${BEAT_NOT_READ_WORDS}"></span>`), row);
    assert.match(row, new RegExp(`<span class="hostrow__beat"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-beat"></use></svg>${LAST_SEEN_WORDS}</span>`), row);
  }
  assert.doesNotMatch(blind, /aria-label="(?:beating|beat late)"|hostrow__beat tone-attention/, "no beat judged fresh or late from a read that did not happen");
  // Running says the same of the same rows.
  assert.ok(draw(overviewActive, snapshot({ hostBudgets: late, queue: { ...snapshot().queue, fleetDegraded: "registry unreadable" } })).includes(`: ${LAST_SEEN_WORDS}`));
});

test("a hostile value from another host is text: a doctor label, a host name and a venue are escaped", () => {
  const evil = "<img src=x onerror=alert(1)>";
  const snap = snapshot({ doctor: { hosts: [{ name: "build3", ageMs: H, counts: { ok: 1, warn: 0, fail: 1 }, checks: [{ id: "docker.1", level: "fail", label: evil }], more: 0 }], more: 0 } });
  snap.hostBudgets[1] = { ...snap.hostBudgets[1], name: "<b>m</b>", backends: { blessed: [evil] } };
  for (const render of [overviewHosts, overviewActive, homeYou]) {
    const out = draw(render, snap);
    assert.ok(!out.includes("<img") && !out.includes("<b>m</b>"), render.name);
  }
});

// ---- the first run ---------------------------------------------------------------------------------------------------

const fresh = (over = {}) => snapshot({ hostBudgets: [], active: [], runs: [], runsDay: { runs: [], floor: false, partial: false }, triggers: { triggers: [] }, queue: { pausedState: false, pausedPartial: false, counts: {}, workers: 0, queues: 1, fleetDegraded: null }, doctor: { hosts: [{ name: "build3", at: NOW - 2 * M, ageMs: 2 * M, counts: { ok: 2, warn: 1, fail: 1 }, checks: [{ id: "egress.proxy", level: "fail", label: "Egress proxy is not on this host (pi-egress-proxy)" }, { id: "provider.key", level: "warn", label: "Provider key not set" }], more: 0 }], more: 0 }, ...over });

test("first run: the checklist leads Home, its panels under it, and gives way as soon as a run is on record", () => {
  // Issue #1356: the System page's six wait on the overview while the checklist stands; Home's panels are drawn under it
  // (the WorkHome card's First run).
  for (const render of SIX) assert.equal(draw(render, fresh()), "", render.name);
  for (const render of HOME) assert.notEqual(draw(render, fresh()), "", render.name);
  for (const render of SETUP) assert.notEqual(draw(render, fresh()), "", render.name);
  const ran = fresh({ runs: [{ jobId: "gh-1", outcome: "completed", endedAt: new Date(NOW - 5 * 86_400_000).toISOString() }] });
  for (const render of SETUP) assert.equal(draw(render, ran), "", render.name);
  for (const render of [...SIX, ...HOME]) assert.notEqual(draw(render, ran), "", render.name);
});

test("first run: the progress, each step's tile, word and sentence, and an operator's commands and the one primary", () => {
  const out = draw(overviewSetup, fresh());
  assert.match(out, /<h2>Getting ready<\/h2><span class="card__sub">from doctor on build3, <time datetime="[^"]+" title="[^"]+">2m ago<\/time><\/span>/);
  assert.match(out, /<p><b class="su-big">3<\/b> of 8 ready<\/p><svg class="su-bar" height="10" role="img" aria-label="3 of 8 ready: 2 not yet, 1 to check, 2 to do">/);
  assert.equal((out.match(/<rect class="su-seg /g) ?? []).length, 8);
  assert.match(out, /<rect class="su-seg tone-ok" x="0\.00%" y="0" width="11\.80%" height="10" rx="5"\/><rect class="su-seg tone-ok" x="12\.60%"/);
  assert.match(out, /<rect class="su-seg tone-idle su-seg--todo" x="88\.20%"/);
  assert.match(out, /Jobs start once a worker runs and its egress proxy is up\. This page updates as each step is done\./);
  assert.match(out, /<li class="su-step su-step--done"><span class="tile tone-ok">.*?<span class="su-n">1<\/span>Deployment found<span class="chip tone-ok">Ready<\/span><\/p><p class="su-step__s">The console reads its files from the deployment in <span class="code">pi-dispatch<\/span>\.<\/p>/);
  assert.match(out, /<span class="su-n">4<\/span>Start a worker<span class="chip tone-failed">Not yet<\/span>/);
  assert.match(out, /<span class="su-n">6<\/span>Provider key<span class="chip tone-attention">Check<\/span>/);
  assert.match(out, /<span class="su-n">8<\/span>Forge credentials<span class="chip tone-idle">Optional<\/span>/);
  // Issue #1293: every command folds below the step's way in ("Or on the host"): Access for the viewer's invitation, a
  // host's own button where one can ask it, and a line that says why where none can.
  assert.match(out, /<p class="su-alt"><a class="link" href="\/settings\/access#p-dev-invite">Invite a viewer on Access<\/a><\/p><details class="fallback">/);
  assert.match(out, /<p class="su-alt">This console has no host setup grant, so this step is done on the machine\.<\/p><details class="fallback">/);
  assert.match(out, /<form class="act" data-action="egress-start" autocomplete="off"><input type="hidden" name="host" value="build3">/);
  assert.ok(!/<div class="cmd">/.test(out.replace(/<details class="fallback">[^]*?<\/details>/g, "")), "no copy line outside a fold");
  for (const argv of [FIRST_RUN_COMMANDS.token, FIRST_RUN_COMMANDS.service, FIRST_RUN_COMMANDS.worker, FIRST_RUN_COMMANDS.up, FIRST_RUN_COMMANDS.doctor]) assert.ok(out.includes(`<span>${argv[1]}</span>`), argv.join(" "));
  assert.ok(out.includes("<span>&#39;&lt;receiver URL&gt;&#39;</span>") || out.includes("<span>'&lt;receiver URL&gt;'</span>"), "the webhook URL is a quoted placeholder");
  assert.match(out, /<div class="su-act"><a class="btn btn--primary" href="\/settings"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-plus"><\/use><\/svg>Add a trigger<\/a><a class="btn btn--ghost" href="https:\/\/github\.com\/edgehero\/pi-dispatch\/blob\/main\/docs\/triggers\.md" rel="noreferrer noopener" target="_blank">What triggers can do<\/a><\/div>/);
  assert.equal((out.match(/btn--primary/g) ?? []).length, 1, "one primary");
  assert.ok(!out.includes("redis://") && !out.includes("6379"), "the queue step names no address");
  // The trigger editor, once PAGES has it, is where Add goes.
  assert.match(draw(overviewSetup, fresh(), { pages: { ...OVERVIEW_LINKS, "trigger-add": { path: "/automation/triggers/new" } } }), /href="\/automation\/triggers\/new">/);
});

test("first run for a viewer: the same steps and states, without a command or the Add button; read-only keeps the commands", () => {
  const viewer = draw(overviewSetup, fresh(), { role: "viewer" });
  assert.ok(!viewer.includes('class="cmd"') && !viewer.includes("Add a trigger") && !viewer.includes("su-alt"));
  assert.match(viewer, /You are signed in as <b>a viewer<\/b>\./);
  assert.match(viewer, /aria-label="3 of 8 ready/);
  assert.ok(!draw(overviewSetupPi, fresh(), { role: "viewer" }).includes('class="cmd"'));
  const ro = draw(overviewSetup, fresh(), { readOnly: true });
  assert.ok(ro.includes('class="cmd"') && !ro.includes("Add a trigger"));
});

test("first run: Do it from pi, and the overview's panels as they will read, in the panels' own words", () => {
  const pi = draw(overviewSetupPi, fresh());
  assert.match(pi, /<h2>Do it from pi<\/h2><\/div><p class="muted su-p">The guided setup in pi walks through every step and asks before each one\. It never asks for the provider key\.<\/p><details class="fallback"><summary>[^]*?Or on the host<\/summary><div class="fallback__b"><div class="cmd"><code><span>\/dispatch<\/span> <span>setup<\/span><\/code>/);
  const empty = draw(overviewSetupEmpty, fresh({ waiting: waitingOf([]) }));
  assert.match(empty, /<h2>Home and System, once it runs<\/h2><span class="card__sub">each panel says what it is waiting for<\/span>/);
  for (const [title, words] of [["Needs you", NEEDS_EMPTY.title], ["In line", WAITING_EMPTY.title], ["Running", RUNNING_EMPTY.title], ["Spend today", SPEND_EMPTY.title], ["Machines", HOSTS_EMPTY.title]]) assert.ok(empty.includes(`<b>${title}</b> ${words}</p>`), title);
  // A host that beats, a job in line or one running before the first record: the preview says so, as step 4 does.
  const some = draw(overviewSetupEmpty, fresh({ hostBudgets: [{ name: "mini1", concurrency: "2", jobs: [], staleMs: 2000 }], waiting: waitingOf([WAITING[3]]), active: [snapshot().active[0]] }));
  for (const words of ["<b>Machines</b> 1 machine registered</p>", "<b>In line</b> 1 job waiting to start</p>", "<b>Running</b> 1 job running</p>"]) assert.ok(some.includes(words), words);
  assert.ok(!some.includes(HOSTS_EMPTY.title));
  assert.ok(draw(overviewSetupEmpty, fresh({ waiting: { unreachable: true } })).includes("<b>In line</b> could not be read</p>"));
  const cut = draw(overviewSetupEmpty, fresh({ waiting: waitingOf([], { truncated: true, queuesCut: 2 }) }));
  assert.ok(cut.includes(`<b>In line</b> ${WAITING_CUT_TEXT}</p>`) && !cut.includes("or more"), "a cut read that found none: not known, never 0 or more");
});

test("first run: a command with a placeholder carries the sentence that fills it, for an operator, in its fold", () => {
  const out = draw(overviewSetup, fresh());
  // Issue #1293: the fold's own line under the command, in plain words.
  assert.ok(out.includes("<p class=\"card__sub\">Put the public URL of this deployment&#39;s pi-dispatch-receiver, where GitHub delivers events, in place of &lt;receiver URL&gt;; without a receiver, pass --no-webhook instead of --webhook-url and its URL.</p></div></details>"));
  assert.ok(out.includes("<p class=\"card__sub\">Put a name for whoever will hold the token in place of &lt;name&gt;; the command prints the token once.</p></div></details>"));
  assert.ok(!draw(overviewSetup, fresh(), { role: "viewer" }).includes("in place of"), "a viewer reads no command, nor its hint");
});

test("subscription waits distinguish the observed reset from the earlier polling instant, including unknown resets", () => {
  for (const resetAt of [NOW + 90 * M, undefined, -1]) {
    const waiting = row({ bucket: "check", why: "subscription-quota", known: true, untilAt: NOW + M, dueAt: NOW + M, resetAt });
    const line = String(waitingSentence(waiting));
    assert.equal(line, String(waitingLine(waiting).bar));
    assert.ok(line.includes("Asks again at"));
    if (resetAt === NOW + 90 * M) {
      assert.ok(line.includes("Earliest observed reset"));
      assert.ok(line.includes(new Date(resetAt).toISOString().replace("T", " ").slice(0, 19)));
    } else assert.ok(line.includes("Reset time unknown."));
  }
});

// ---- Issue #1298: what waits, in the headline, and the waits only a person can clear, in Needs you ----------------------

test("All clear says what waits: eight held on a time or a check for 8h 24m reads so, never a bare All clear", () => {
  const held = Array.from({ length: 8 }, (_, i) => row({ jobId: `gh-h${i}`, bucket: "check", why: "wait-hold", known: true, queuedAt: NOW - (8 * H + 24 * M) + i * M }));
  const calm = snapshot({ ...CALM, active: [], waiting: waitingOf(held) });
  assert.equal(String(overviewHeadline(viewOf(calm))), "All clear. Nothing is running, nothing needs you; 8 wait on a time or a check, the longest 8h 24m.");
  // A cut read says its count and its age as floors.
  assert.match(String(overviewHeadline(viewOf({ ...calm, waiting: waitingOf(held, { truncated: true }) }))), /; 8 or more wait on a time or a check, the longest 8h 24m or more\.$/);
  // A list of waiting jobs nobody read is no All clear: a wait only a person can clear might be among them.
  assert.ok(!String(overviewHeadline(viewOf({ ...calm, waiting: { unreachable: true } }))).startsWith("All clear"));
});

test("Needs you: a used-up subscription past its retest, a sign-in to renew, a wait check that keeps failing; never a wait that clears itself", () => {
  const subWait = (id, { why = "subscription-quota", age = 7 * H } = {}) => row({ jobId: `gh-${id}-${age}`, bucket: "check", why, known: true, connection: id, queuedAt: NOW - age });
  // Issue #1340: judged by how long the subscription has been used up (`exhaustedSince`), never by the job's age.
  const used = { state: "exhausted", until: null, trialAvailable: false, retestAt: NOW + 2 * H, exhaustedSince: NOW - 7 * H };
  const conns = [
    { id: "chatgpt-main", state: "connected", quota: used },
    // The same connection published by a second host: one need, not two.
    { id: "chatgpt-main", state: "connected", quota: used },
    // Refused an hour ago: no retest has run yet, however long the job has waited.
    { id: "chatgpt-fresh", state: "connected", quota: { ...used, exhaustedSince: NOW - H } },
    { id: "claude-trial", state: "connected", quota: { ...used, trialAvailable: true, retestAt: null } },
    { id: "claude-team", state: "connected", quota: { ...used, until: NOW + 2 * H } },
    { id: "claude-max", state: "reauth-required", quota: { state: "available" } },
    { id: "claude-unsure", state: "refresh-uncertain", quota: { state: "available" } },
  ];
  const unclear = (streak, trigger) => row({ jobId: `gh-u${streak}`, bucket: "check", why: "wait-unclear", known: true, streak, trigger });
  const rows = [
    subWait("chatgpt-main"), subWait("chatgpt-main"),
    subWait("chatgpt-fresh", { age: 9 * H }),
    subWait("claude-trial"), subWait("claude-team"),
    subWait("claude-max", { why: "subscription-auth", age: M }), subWait("claude-unsure", { why: "subscription-auth", age: M }),
    unclear(3, 4), unclear(2, 5),
  ];
  const s = snapshot({ ...CALM, waiting: waitingOf(rows), subscriptionAuth: { state: "ready", connections: conns } });
  const out = draw(homeYou, s);
  assert.match(out, /<span class="ny__ref" title="chatgpt-main">chatgpt-main<\/span><span class="ny__kind">Used up<\/span>[^]*?<b class="ny__t">chatgpt-main used up six hours or more, no reset known; 2 jobs wait<\/b>/, "used up past the six-hour retest, no reset known, no trial granted");
  assert.equal((out.match(/title="chatgpt-main"/g) ?? []).length, 1, "one need for a connection two hosts publish");
  assert.match(out, /<b class="ny__t">claude-max needs signing in again; 1 job waits<\/b>/);
  assert.match(out, /<b class="ny__t">claude-unsure needs signing in again; 1 job waits<\/b>/, "an uncertain renewal needs a person too");
  assert.match(out, /<b class="ny__t">Trigger #5 answers its wait check unreadably; 1 job waits<\/b>/);
  for (const absent of ["chatgpt-fresh", "claude-trial", "claude-team", "Trigger #6"]) assert.ok(!out.includes(absent), `${absent}: the retest is still ahead, a trial is granted, a reset is known, or the check failed twice only`);
  assert.equal(String(overviewHeadline(viewOf(s))), "Needs you: 4 to fix. 4 jobs running.");
  // In line says the same of those jobs: a person-only wait is no wait that clears itself.
  assert.match(draw(overviewWaiting, s), /<b>Time or check<\/b>: 3 on a used-up subscription, 2 on a subscription used up six hours or more, 4 other<\/p>/);
});

test("All clear is never said over a waiting list read only in part, nor over a subscription state nobody read while a job waits on one", () => {
  const one = [row({ jobId: "gh-1", bucket: "slot", why: "host-slot", known: true, host: "mini1" })];
  const calm = snapshot({ ...CALM, active: [], waiting: waitingOf(one) });
  assert.ok(String(overviewHeadline(viewOf(calm))).startsWith("All clear."));
  // A list that could not be read: what needs the person is not known.
  assert.ok(!String(overviewHeadline(viewOf({ ...calm, waiting: waitingOf(one, { truncated: true, listsUnread: [{ queue: "pi-jobs", error: "WRONGTYPE" }], byQueue: [{ queue: "pi-jobs", inLine: 1, scheduled: 0, truncated: true, listsUnread: true }] }) }))).startsWith("All clear"));
  // A read that only stopped at its bound is whole for what it read: All clear, its counts floors.
  assert.match(String(overviewHeadline(viewOf({ ...calm, waiting: waitingOf(one, { truncated: true, byQueue: [{ queue: "pi-jobs", inLine: 1, scheduled: 0, truncated: true }] }) }))), /^All clear\. .*; 1 or more wait for a free slot/);
  const sub = [row({ jobId: "gh-s", bucket: "check", why: "subscription-auth", known: true, connection: "claude-max" })];
  assert.ok(!String(overviewHeadline(viewOf(snapshot({ ...CALM, waiting: waitingOf(sub), subscriptionAuth: { state: "unavailable", connections: [] } })))).startsWith("All clear"), "a sign-in to renew may be among them");
  assert.ok(String(overviewHeadline(viewOf(snapshot({ ...CALM, waiting: waitingOf(one), subscriptionAuth: { state: "unavailable", connections: [] } })))).startsWith("All clear"), "no job waits on a subscription: its state changes nothing");
  // Issue #1340: a status read in part holds a wait's connection only where its owner's row is there.
  const partial = (connections) => String(overviewHeadline(viewOf(snapshot({ ...CALM, waiting: waitingOf(sub), subscriptionAuth: { state: "partial", partial: true, connections } }))));
  assert.ok(!partial([]).startsWith("All clear"), "the owning host's status is missing: a sign-in to renew may be among them");
  assert.ok(!partial([{ id: "claude-max", state: "other-host" }]).startsWith("All clear"), "only another host's view of the connection");
  assert.ok(partial([{ id: "claude-max", state: "connected" }, { id: "other", state: "other-host" }]).startsWith("All clear"), "its owner's row was read: what it says stands");
  // A wait that names no connection, one for the subscription's host or an older worker's, no read could judge.
  for (const why of ["subscription-owner", "subscription-quota"]) {
    const unnamed = [row({ jobId: "gh-o", bucket: "check", why, known: true })];
    assert.ok(String(overviewHeadline(viewOf(snapshot({ ...CALM, waiting: waitingOf(unnamed), subscriptionAuth: { state: "partial", partial: true, connections: [{ id: "x", state: "connected" }] } })))).startsWith("All clear"), why);
  }
});
