import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFER_BUCKETS, DEFER_TIME_MAX_MS, DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { HOST_SKEW_CLAIM_MS } from "@edgehero/pi-dispatch/host-registry";
import {
  COUNT_WINDOWS_UTC_TEXT, DAY_FLOOR_TEXT, FREE_SLOT_TEXT, HOSTS_EMPTY, HOST_NO_EXPIRY_TEXT, NEEDS_EMPTY,
  NEEDS_ROWS_MAX, NEEDS_UNKNOWN_PROJECT_TEXT, NO_DOCTOR_TEXT, NO_WORKER_TEXT, OVERVIEW_LINKS, OVERVIEW_UNREAD_TEXT,
  REGISTRY_UNREAD_TEXT, RUNNING_EMPTY, SPEND_EMPTY, SPEND_HOURS_TEXT,
  STALE_BEATS_TEXT, WAITING_EMPTY, WAITING_UNKNOWN_PROJECT_TEXT, WAITLISTS_CALM, hostSkewText, overviewHeadline,
  overviewSetup, supersededText, overviewSetupEmpty, overviewSetupPi, overviewTimeline, JOBS_UNREAD_TEXT,
  JOBS_UNREAD_WORDS, NOT_BEATING_WORDS, SPEND_SUM_TEXT, WAITING_CUT_TEXT, waitingSentence, CAPS_EMPTY_TEXT,
  LAST_SEEN_WORDS, needsItemsOf, needsNotes, needsOf, OLDER_MACHINE_TEXT,
} from "../src/console/panels/overview.mjs";
import { BEAT_FRESH_MS, WAIT_BUCKET_WORDS } from "../src/console/panels/common.mjs";
import { HOME_WORDS, homeActivity, homeFlow, homeNext, homeWeek, homeWork, homeYou } from "../src/console/panels/home.mjs";
import { schedulerRunOf } from "../src/console/kit.mjs";
import { systemLine } from "../src/console/panels/system.mjs";
import { waitingLine } from "../src/console/actions.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { FIRST_RUN_COMMANDS } from "../src/doctor-view.mjs";
import { NO_EXPLANATION } from "../src/words.mjs";
import { H, M, NOW, RUNS, WAITING, at, draw, esc, row, snapshot, viewOf, waitingOf } from "./helpers/overview-snapshot.mjs";

/**
 * The overview's panels (issue #737: the OverviewScreen, OverviewAllClear, OverviewPhone, SetupScreen,
 * TimelineAndWaitlists, Status and CardsAndBanners cards), each renderer called with a canned view at a fixed instant:
 * nothing here reads a Valkey or the wall clock. The kit's marks (`slots`, `capsule`, `spendDots`, `rowPill`,
 * `actForm`) and the timeline's markup are pinned in their own tests; here, what each panel puts in them and around
 * them, for both roles.
 */

// Home's panels, which draw Needs you and the day's spend (Home's Last 7 days on Today: `spendToday`), and the Timeline page's
// card. The System page's (issue #1360) are in console-system.test.mjs.
const HOME = [homeFlow, homeYou, homeWork, homeActivity, homeWeek, homeNext];
const spendToday = (view) => homeWeek({ ...view, query: { ...view.query, week: "today" } });
const SETUP = [overviewSetup, overviewSetupPi, overviewSetupEmpty];

// ---- the frame of the rules -------------------------------------------------------------------------------------------

test("the overview links to its pages by PAGES' names: the copy of their paths is PAGES' own", () => {
  for (const [name, { path }] of Object.entries(OVERVIEW_LINKS)) assert.equal(PAGES[name]?.path, path, name);
});

test("every sentence is plain: no em dash, no emoji, no control byte", () => {
  const all = [COUNT_WINDOWS_UTC_TEXT, DAY_FLOOR_TEXT, FREE_SLOT_TEXT, HOST_NO_EXPIRY_TEXT, NEEDS_UNKNOWN_PROJECT_TEXT, NO_DOCTOR_TEXT, NO_WORKER_TEXT, OVERVIEW_UNREAD_TEXT, REGISTRY_UNREAD_TEXT, SPEND_HOURS_TEXT, SPEND_SUM_TEXT, STALE_BEATS_TEXT, WAITING_CUT_TEXT, WAITING_UNKNOWN_PROJECT_TEXT, WAITLISTS_CALM, JOBS_UNREAD_TEXT, JOBS_UNREAD_WORDS, NOT_BEATING_WORDS, CAPS_EMPTY_TEXT, LAST_SEEN_WORDS, ...[NEEDS_EMPTY, WAITING_EMPTY, RUNNING_EMPTY, SPEND_EMPTY, HOSTS_EMPTY].flatMap((e) => [e.title, e.body])];
  for (const s of all) assert.match(s, /^[\x20-\x7e]+$/, s);
});

test("no snapshot: the timeline and Home's panels say the one fixed sentence, the setup draws nothing, and the headline says Valkey was not read", () => {
  for (const render of [overviewTimeline, ...HOME]) assert.ok(draw(render, null).includes(esc(OVERVIEW_UNREAD_TEXT)), render.name);
  for (const render of SETUP) assert.equal(draw(render, null), "");
  assert.match(String(overviewHeadline(viewOf(null))), /^Valkey could not be read/);
});

test("no panel carries inline style, script or a handler, and every one is a card, never a section: the page draws each panel's section", () => {
  for (const role of ["operator", "viewer"]) {
    for (const render of [overviewTimeline, ...HOME]) {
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
  // words in the timeline and on the System page (console-system.test.mjs).
  assert.equal(WAITING_CUT_TEXT, "Not every waiting job was read, so jobs in line may be missing here.");
  for (const extra of [{ truncated: true, queuesCut: 3 }, { truncated: true, queuesCut: 0, byQueue: [{ queue: "pi-jobs", inLine: 1, scheduled: 0, truncated: true }] }]) {
    for (const rows of [[], [WAITING[3]]]) {
      const snap = snapshot({ ...whole, waiting: waitingOf(rows, extra) });
      assert.equal(draw(overviewTimeline, snap).split(`<p class="card__sub">${WAITING_CUT_TEXT}</p>`).length, 2, `once, ${JSON.stringify(extra)}, ${rows.length} found`);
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

test("a scheduler's run is named by its trigger and its run time wherever a row draws its id, the raw id in its title", () => {
  const id = `repeat:hourly-sync:${at(15, 0)}`;
  assert.deepEqual(schedulerRunOf(id), { scheduler: "hourly-sync", at: at(15, 0) });
  for (const other of ["gh-1", "repeat:x", `repeat::${at(15, 0)}`, `repeat:a b:${at(15, 0)}`, "repeat:x:01", null]) assert.equal(schedulerRunOf(other), null, String(other));
  assert.deepEqual(schedulerRunOf("repeat:x:9999999999999999"), { scheduler: "x", at: null }, "a slot no date can show");
  const shown = `<span class="code" title="${id}">hourly-sync, <time datetime="2026-10-08T15:00:00.000Z" data-time="exact">2026-10-08 15:00 UTC</time> run</span>`;
  const triggers = { triggers: [{ type: "cron", id: "hourly-sync", index: 3 }] };
  assert.ok(draw(systemLine, snapshot({ triggers, waiting: waitingOf([row({ jobId: id, bucket: "due", schedulerNext: true, dueAt: at(15, 0) })]) })).includes(shown));
  // In Needs you the reference is the item's one cut element, so its time is words, never an element inside it.
  assert.ok(draw(homeYou, snapshot({ failed: { rows: [{ jobId: id, queue: "pi-jobs" }], more: 0 } }), { query: { kind: "do" } }).includes(`<span class="ny__ref" title="${id}">hourly-sync, 2026-10-08 15:00 UTC run</span>`), "a failed scheduler run in Needs you too");
  const far = draw(systemLine, snapshot({ waiting: waitingOf([row({ jobId: "repeat:x:9999999999999999", bucket: "none" })]) }));
  assert.ok(far.includes('<span class="code">repeat:x:9999999999999999</span>'), "with no date to show, the raw id");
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

test("hostSkewText: a host's clock against this console's, both ways, only past the claim's bound", () => {
  assert.equal(hostSkewText({ name: "build3", skewMs: 108_000, staleMs: 120_000, ttlAgeMs: 12_000 }), "build3's clock is about 1m 48s behind this console's: its beat says 2m ago, and Valkey last refreshed its row 12s ago.");
  assert.equal(hostSkewText({ name: "mini1", skewMs: -95_000, staleMs: 0, ttlAgeMs: 4_000 }), "mini1's clock is about 1m 35s ahead of this console's: Valkey last refreshed its row 4s ago, and its beat is stamped later than that.");
  assert.equal(hostSkewText({ name: "x", skewMs: HOST_SKEW_CLAIM_MS, staleMs: 40_000, ttlAgeMs: 10_000 }), null, "at the bound: no claim");
  assert.equal(hostSkewText({ name: "x", skewMs: null, staleMs: 40_000, ttlAgeMs: 10_000 }), null);
  assert.equal(hostSkewText({ name: "x", skewMs: 90_000, staleMs: 100_000, ttlAgeMs: null }), null);
});

// ---- the first run ---------------------------------------------------------------------------------------------------

const fresh = (over = {}) => snapshot({ hostBudgets: [], active: [], runs: [], runsDay: { runs: [], floor: false, partial: false }, triggers: { triggers: [] }, queue: { pausedState: false, pausedPartial: false, counts: {}, workers: 0, queues: 1, fleetDegraded: null }, doctor: { hosts: [{ name: "build3", at: NOW - 2 * M, ageMs: 2 * M, counts: { ok: 2, warn: 1, fail: 1 }, checks: [{ id: "egress.proxy", level: "fail", label: "Egress proxy is not on this host (pi-egress-proxy)" }, { id: "provider.key", level: "warn", label: "Provider key not set" }], more: 0 }], more: 0 }, ...over });

test("first run: the checklist leads Home, its panels under it, and gives way as soon as a run is on record", () => {
  // Issue #1356: the timeline waits while the checklist stands; Home's panels are drawn under it
  // (the WorkHome card's First run).
  assert.equal(draw(overviewTimeline, fresh()), "");
  for (const render of HOME) assert.notEqual(draw(render, fresh()), "", render.name);
  for (const render of SETUP) assert.notEqual(draw(render, fresh()), "", render.name);
  const ran = fresh({ runs: [{ jobId: "gh-1", outcome: "completed", endedAt: new Date(NOW - 5 * 86_400_000).toISOString() }] });
  for (const render of SETUP) assert.equal(draw(render, ran), "", render.name);
  for (const render of [overviewTimeline, ...HOME]) assert.notEqual(draw(render, ran), "", render.name);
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
  // System's In line says the same of those jobs: a person-only wait is no wait that clears itself.
  assert.match(draw(systemLine, s), /Mostly: 3 on a used-up subscription, 2 on a subscription used up six hours or more, 4 other\.<\/p>/);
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
