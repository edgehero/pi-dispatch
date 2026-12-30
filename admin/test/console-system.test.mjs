import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFER_BUCKETS, WAITING_DUE_GRACE_MS } from "@edgehero/pi-dispatch/defer-reasons";
import { parsePauseWindows } from "@edgehero/pi-dispatch/pause-windows";
import {
  BEAT_NOT_READ_WORDS, CAPS_EMPTY_TEXT, COUNT_WINDOWS_UTC_TEXT, FREE_SLOT_TEXT, HOSTS_EMPTY, HOST_NO_EXPIRY_TEXT, JOBS_UNREAD_TEXT,
  LAST_SEEN_WORDS, NO_DOCTOR_TEXT, OVERVIEW_LINKS, OVERVIEW_UNREAD_TEXT, REGISTRY_UNREAD_TEXT, STALE_BEATS_TEXT, WAITING_UNKNOWN_PROJECT_TEXT, WAITLISTS_CALM,
} from "../src/console/panels/overview.mjs";
import { withGoneHosts } from "../src/read-model.mjs";
import { WAIT_BUCKET_WORDS, BEAT_FRESH_MS, SCHEDULES_PART_TEXT, WAITING_CUT_TEXT, dataUnread } from "../src/console/panels/common.mjs";
import { sideOf } from "../src/console/panels/overview.mjs";
import {
  LINE_MAX, LOOK_MAX, MACHINES_MAX, SCHEDULED_MAX, SYSTEM_WORDS, WAITLIST_ROWS_MAX, systemAll, systemHead, systemHeadline, systemHealth, systemLimits, systemLine, systemLook,
  systemMachines, systemNext, systemNow, systemQueues, systemRest,
} from "../src/console/panels/system.mjs";
import { NO_EXPLANATION } from "../src/words.mjs";
import { H, M, NOW, WAITING, at, esc, row, snapshot as homeSnapshot, viewOf, waitingOf } from "./helpers/overview-snapshot.mjs";

/**
 * The System page's panels (issue #1714, the WorkSystemCalm card): each renderer called with a canned view at a fixed instant.
 * What its marks look like is the kit's own test's; here, what each panel says, for both roles, on a read-only console and
 * with each read behind it failed. What the page itself no longer says stands in a part one press away (`systemHealth`,
 * `systemQueues`, `systemAll`), and the rules that part had are kept by the tests here that name it.
 */

/** A panel that is not on the page now draws nothing. */
const draw = (render, snap, opts) => String(render(viewOf(snap, opts)) ?? "");
const PANELS = [systemHeadline, systemHead, systemNow, systemLook, systemLine, systemLimits, systemMachines, systemNext, systemRest, systemHealth, systemQueues, systemAll];
/** The panels that read the snapshot and stand on the page with none: each says why. */
const SAYS = [systemHeadline, systemNow, systemLine, systemLimits, systemMachines, systemNext, systemHealth, systemQueues, systemAll];
/** The overview's snapshot with what the reader gives this page beside it: a pause windows file that does not exist. */
const snapshot = (over = {}) => homeSnapshot({ pauseWindows: { missing: true }, ...over });
const CALM = { parked: [], failed: { rows: [], more: 0 }, doctor: { hosts: [], more: 0 }, failures24h: 0, refusals24h: { count: 0, top: [] } };
/** What a reader reads of a panel: its text, one space between its parts. */
const text = (out) => out.replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/ ([.,:;])(?!\.)/g, "$1").trim();
const said = (render, snap, opts) => text(draw(render, snap, opts));
/** The folds of a panel, by title: `{ sub, body }`, each fold's whole markup. */
const foldsOf = (out) => new Map([...out.matchAll(/<details class="wf-fold"[^>]*><summary>.*?<b>([^<]*)<\/b>(?:<span>([^<]*)<\/span>)?<\/summary>([^]*?)<\/details>/g)].map((m) => [m[1], { sub: m[2] ?? null, body: m[3] }]));
const windows = (list) => ({ windows: parsePauseWindows(JSON.stringify({ windows: list }), "fixture") });

test("the page's sentences are plain: no em dash, no emoji, no control byte", () => {
  for (const s of Object.values(SYSTEM_WORDS)) assert.match(s, /^[\x20-\x7e]+$/, s);
});

test("no snapshot: every panel that reads one says the one fixed sentence, and The rest of it still leads on", () => {
  for (const render of SAYS) assert.ok(draw(render, null).includes(esc(OVERVIEW_UNREAD_TEXT)), render.name);
  assert.match(said(systemHeadline, null), /^Not known\. /);
  assert.equal(draw(systemLook, null), "", "no list of problems nobody read");
  assert.match(draw(systemRest, null), /href="\/fleet\/locks"/);
});

test("the page is calm: nothing of it is drawn where there is nothing to say, and the headline says all is well", () => {
  const calm = snapshot(CALM);
  assert.equal(said(systemHeadline, calm), "Running, all good.");
  assert.equal(draw(systemNow, calm), "");
  assert.equal(draw(systemLook, calm), "");
});

test("no panel carries inline style, script or a handler, nor a section of its own", () => {
  for (const role of ["operator", "viewer"]) for (const render of PANELS) {
    assert.doesNotMatch(draw(render, snapshot(), { role }), /<script|<style|\sstyle=|\son[a-z]+=|javascript:|<section/i, render.name);
  }
});

test("a hostile value from another host is text: a doctor label, a host name, a venue and a queue are escaped", () => {
  const evil = "<img src=x onerror=alert(1)>";
  const snap = snapshot({ doctor: { hosts: [{ name: "build3", ageMs: H, counts: { ok: 1, warn: 0, fail: 1 }, checks: [{ id: "docker.1", level: "fail", label: evil }], more: 0 }], more: 0 }, dollars: { rows: [{ ledger: "scope", name: evil, window: "day", capMicros: 5, counterMicros: 5, full: true }] } });
  snap.hostBudgets[1] = { ...snap.hostBudgets[1], name: "<b>m</b>", backends: { blessed: [evil] } };
  for (const render of PANELS) for (const never of ["<img", "<b>m</b>"]) assert.ok(!draw(render, snap).includes(never), render.name);
  assert.ok(draw(systemHealth, snap).includes("&lt;img src=x") && draw(systemLook, snap).includes("&lt;img src=x"), "said, as text");
});

// ---- the state in a sentence ---------------------------------------------------------------------------------------------

test("the headline: running or paused, and how many problems; a card says the rest only where the fleet does not just run", () => {
  assert.equal(said(systemHeadline, snapshot({ parked: [] })), "Running, with 1 problem.");
  assert.equal(draw(systemNow, snapshot({ parked: [] })), "", "it runs: no card over the page");
  const paused = snapshot({ ...CALM, queue: { ...snapshot().queue, pausedState: true } });
  assert.equal(said(systemHeadline, paused), "Paused.", "a paused fleet is not all good");
  assert.match(said(systemNow, paused), /^Paused 4 jobs are running, 11 are in line, and \$15\.04 of today's \$25\.00 is spent or held\. Resume everything$/);
  const idle = { ...CALM, active: [], waiting: waitingOf([]), queue: { ...snapshot().queue, pausedState: true } };
  assert.match(said(systemNow, snapshot(idle)), /Nothing is running, nothing is in line, and /);
  const part = snapshot({ queue: { ...snapshot().queue, pausedPartial: true } });
  assert.match(said(systemHeadline, part), /^Part paused: 1 host queue, with 1 problem\.$/);
  assert.match(said(systemNow, part), /^Part paused: 1 host queue /);
});

test("the state: a pause window over everything leads, with the words and the end Next gives it, and is not good news", () => {
  const all = { scope: "*", from: "15:00", to: "17:00" };
  const calm = (list, over = {}) => snapshot({ ...CALM, pauseWindows: windows(list), ...over });
  const shown = (snap) => /^Next (Paused now: everything until \S+ \S+ UTC)/.exec(said((view) => systemNext(view), snap).replace(/^Next All schedules/, "Next"))[1];
  for (const list of [[all], [all, { scope: "*", from: "17:00", to: "19:00" }], [{ scope: "*", from: "00:00", to: "12:00" }, { scope: "*", from: "12:00", to: "00:00" }]]) {
    if (list.length === 2 && list[0].from === "00:00") { assert.match(said(systemHeadline, calm(list)), /^Paused now: everything at least until /); continue; }
    assert.equal(said(systemHeadline, calm(list)), `${shown(calm(list))}.`, "the same words in both places");
    assert.ok(said(systemNow, calm(list)).startsWith(`${shown(calm(list))} 4 jobs are running, `));
    assert.ok(said(systemNow, calm(list)).includes(SYSTEM_WORDS.windowHolds));
  }
  assert.match(said(systemHeadline, calm([all, { scope: "*", from: "17:00", to: "19:00" }])), /^Paused now: everything until 2026-10-08 19:00 UTC\.$/);
  // One over less than everything, and one that is not on now, change nothing.
  for (const list of [[{ ...all, scope: "github:acme/api" }], [{ ...all, from: "15:45" }]]) {
    assert.equal(said(systemHeadline, calm(list)), "Running, all good.");
    assert.equal(draw(systemNow, calm(list)), "");
  }
  // Nothing on this page lifts a pause window: the button leads to where it is set, for one who may change it.
  const settings = /<a class="btn btn--sm" href="\/settings\/defaults[^"]*#p-wdfc-xwin">Change the pause<\/a>/;
  assert.match(draw(systemNow, calm([all])), settings);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(draw(systemNow, calm([all]), opts), settings);
});

test("the state: a person's pause of a queue and no worker online keep their own lead, with a window over everything after it", () => {
  const over = (o) => snapshot({ ...CALM, pauseWindows: windows([{ scope: "*", from: "15:00", to: "17:00" }]), ...o });
  const after = `Paused now: everything until 2026-10-08 17:00 UTC. ${SYSTEM_WORDS.windowHolds}`;
  const queue = snapshot().queue;
  for (const [o, lead] of [[{ queue: { ...queue, pausedState: true } }, "Paused"], [{ queue: { ...queue, pausedPartial: true } }, "Part paused: 1 host queue"]]) {
    assert.equal(said(systemHeadline, over(o)), `${lead}.`);
    assert.ok(said(systemNow, over(o)).startsWith(`${lead} `) && said(systemNow, over(o)).includes(after), lead);
  }
  const none = { hostBudgets: [], queue: { ...queue, workers: 0 } };
  const lead = /^Nothing runs: no worker is online, with 1 problem\.$/;
  assert.match(said(systemHeadline, over(none)), lead);
  assert.ok(said(systemNow, over(none)).includes(after));
  assert.match(said(systemHeadline, snapshot({ ...CALM, ...none, pauseWindows: { invalid: "x" } })), lead);
  assert.match(draw(systemNow, snapshot({ ...CALM, ...none })), /banner--failed|tone-failed/);
  // A queue whose paused flag was not read beside it: the window is still said once, after the lead, and never as raw markup.
  const unread = { ...none, queueCounts: snapshot().queueCounts.map((x) => ({ ...x, paused: x.queue === "pi-jobs" ? null : false })), queueErrors: { "pi-jobs": "ERR" } };
  assert.match(said(systemHeadline, over(unread)), /^Nothing runs: no worker is online, /);
  assert.equal(said(systemNow, over(unread)).split("Paused now: everything").length - 1, 1);
  assert.ok(!draw(systemNow, over(unread)).includes("&lt;") && !draw(systemHeadline, over(unread)).includes("&lt;"));
  assert.match(said(systemHeadline, snapshot({ ...CALM, ...unread })), /^No queue that was read is paused: no worker is online, /);
});

test("the state: pause windows nobody could read are said, and Running is not said over them", () => {
  for (const [pauseWindows, words] of [[{ unreadable: "EACCES" }, SYSTEM_WORDS.windowsUnread], [{ invalid: "bad at /srv/x" }, SYSTEM_WORDS.windowsInvalid], [undefined, SYSTEM_WORDS.windowsUnread], [null, SYSTEM_WORDS.windowsUnread]]) {
    const snap = snapshot({ ...CALM, pauseWindows });
    assert.equal(said(systemHeadline, snap), "No queue is paused.");
    assert.ok(said(systemNow, snap).startsWith("No queue is paused 4 jobs are running, ") && said(systemNow, snap).includes(words), String(words));
    assert.ok(!draw(systemNow, snap).includes("/srv"));
  }
  assert.equal(said(systemHeadline, snapshot({ ...CALM, pauseWindows: { missing: true } })), "Running, all good.", "no file is no window");
});

test("the state names a partial pause by how many queues, never by a queue's name, whatever its length", () => {
  const long = `build-${"x".repeat(51)}-gpu-03`;
  const partOf = (queueCounts) => /^Part paused: ([^,]*),/.exec(said(systemHeadline, snapshot({ queue: { ...snapshot().queue, pausedPartial: true }, queueCounts })))?.[1] ?? null;
  const qc = snapshot().queueCounts;
  const many = [...qc.map((q) => (q.queue === "pi-jobs@build3" ? { ...q, paused: true } : q)), { queue: `pi-jobs@${long}`, paused: true, counts: {} }];
  assert.equal(partOf(many), "3 host queues");
  assert.equal(partOf(qc.map((q) => ({ ...q, paused: q.queue === "pi-jobs" }))), "the shared queue");
  assert.equal(partOf(qc.map((q) => (q.queue === "pi-jobs" ? { ...q, paused: true } : q))), "the shared queue and 1 host queue");
  assert.equal(partOf(qc.map((q) => ({ ...q, paused: false }))), "some queues", "a partial pause no queue count shows");
  // Each paused queue is named where there is room: What each queue holds.
  assert.match(said(systemQueues, snapshot({ queueCounts: many })), new RegExp(`@${long} paused`));
});

test("the state over reads that failed: each fact says it is not known, a cut read a floor, and nothing reads as all well", () => {
  const paused = { queue: { ...snapshot().queue, pausedState: true } };
  const lost = { ...CALM, active: [], activeUnreachable: true, waiting: { unreachable: true }, dollars: { rows: [], unreachable: "x" }, spendByHour: null, doctor: { unreachable: "x" } };
  assert.equal(said(systemHeadline, snapshot(lost)), "Running, and not everything was read.");
  assert.match(said(systemNow, snapshot({ ...lost, ...paused })), /What runs is not known, what waits is not known, and today's spend is not known\./);
  assert.match(said(systemNow, snapshot({ ...paused, activeUnreachable: true })), /At least 4 jobs are running/);
  assert.match(said(systemNow, snapshot({ ...paused, waiting: waitingOf(WAITING, { truncated: true }) })), /at least 11 are in line/);
  assert.match(said(systemNow, snapshot({ ...paused, waiting: waitingOf([], { truncated: true, queuesCut: 2 }) })), /what waits is not known/);
  assert.match(said(systemHeadline, snapshot({ doctor: { unreachable: "x" }, waiting: waitingOf([]), hostBudgets: [], queue: { ...snapshot().queue, workers: 0 } })), /^Nothing runs: no worker is online, with at least 1 problem\./);
});

// ---- Needs a look --------------------------------------------------------------------------------------------------------

test("Needs a look: each problem on a line with what it stops and its fix, the count the sidebar's dot gives", () => {
  const snap = snapshot();
  const out = draw(systemLook, snap);
  assert.equal((out.match(/<li/g) ?? []).length, 1, "a question and a failed job need a person, and are no problem of the machines");
  assert.match(text(out), /^Needs a look build3's doctor fails Docker daemon unreachable\. /);
  assert.match(out, /<a class="btn[^"]*" href="\/fleet[^"]*"/);
  assert.match(said(systemHeadline, snap), /with 1 problem/);
  assert.equal(sideOf(snap, NOW).problems.count, 1, "the dot beside System in every page's sidebar counts the same");
  const viewer = draw(systemLook, snap, { role: "viewer" });
  assert.ok(viewer.includes("Docker daemon unreachable") && !viewer.includes("data-action"));
});

test("what works again and refused work meanwhile stands under the problems and is none of them; by itself it is good news (#1724)", () => {
  const run = { run: "gh-1", job: "gh-1", queue: "pi-jobs", task: "github:acme/web#7", at: NOW - 3 * H, reason: "egress-proxy-stopped" };
  const faults = { rows: [], repaired: [{ id: "f1", cause: "network", parts: { host: "build3" }, since: NOW - H, count: 1, runs: [run] }] };
  const beside = said(systemLook, snapshot({ faults }));
  assert.match(beside, /^Needs a look build3's doctor fails .*build3 works again Since [^.]+\. web#7 was refused meanwhile, and can run now\. Run it again$/);
  assert.match(said(systemHeadline, snapshot({ faults })), /with 1 problem/);
  const alone = said(systemLook, snapshot({ ...CALM, faults }));
  assert.match(alone, /^Works again build3 works again/);
  assert.match(said(systemHeadline, snapshot({ ...CALM, faults })), /Running/);
  assert.equal(draw(systemLook, snapshot({ ...CALM, faults: { rows: [], repaired: [{ ...faults.repaired[0], since: NOW - 30 * H }] } })), "", "a day later nobody is told any more");
});

test("Needs a look: gone only over reads made whole; each read that failed is named, by its own fixed words", () => {
  const lost = said(systemLook, snapshot({ ...CALM, doctor: { unreachable: "timeout at build3.lan" }, waiting: { unreachable: true } }));
  assert.match(lost, /^Needs a look No problem in what was read\. Not read: .* and .*, so a problem may be missing\.$/);
  assert.ok(!lost.includes("build3.lan"), "never the reader's message");
  const blind = said(systemLook, snapshot({ ...CALM, queue: { ...snapshot().queue, fleetDegraded: "registry unreadable at 10.9.9.9" } }));
  assert.ok(blind.includes(REGISTRY_UNREAD_TEXT) && !blind.includes("10.9.9.9"));
  assert.match(said(systemHeadline, snapshot({ waiting: { unreachable: true } })), /with at least 1 problem\.$/);
});

test("Needs a look: no worker online leads; stale beats under a connected worker are the softer note", () => {
  const none = said(systemLook, snapshot({ ...CALM, hostBudgets: [], queue: { ...snapshot().queue, workers: 0 } }));
  assert.match(none, /^Needs a look No worker online: jobs queue but nothing runs them Open Fleet$/);
  const stale = snapshot({ ...CALM, hostBudgets: snapshot().hostBudgets.map((h) => ({ ...h, staleMs: BEAT_FRESH_MS + 1, ttlAgeMs: BEAT_FRESH_MS + 1 })) });
  assert.ok(said(systemLook, stale).includes(STALE_BEATS_TEXT) && !said(systemLook, stale).includes("No worker online"));
});

test("Needs a look: past its first lines the rest is counted, and leads to all of them", () => {
  const hosts = Array.from({ length: LOOK_MAX + 2 }, (_, i) => ({ name: `m${i}`, ageMs: H, counts: { ok: 1, warn: 0, fail: 1 }, checks: [{ id: "docker.1", level: "fail", label: `bad ${i}` }], more: 0 }));
  const out = draw(systemLook, snapshot({ ...CALM, hostBudgets: hosts.map((h) => ({ ...snapshot().hostBudgets[1], name: h.name })), doctor: { hosts, more: 0 } }));
  assert.equal((out.match(/<li/g) ?? []).length, LOOK_MAX);
  assert.match(out, /<a class="cl-more" href="[^"]+">2 more<\/a>/);
});

// ---- Machines ------------------------------------------------------------------------------------------------------------

test("Machines: each machine on a line, its slots as squares and words, a mark where something is wrong with its row, the slots used of all", () => {
  const out = draw(systemMachines, snapshot());
  assert.equal(text(out), "Machines 5 of 9 slots busy Fleet build3 1 free mini1 2 free mini2 1 free");
  assert.match(out, /<span class="sq" role="img" aria-label="build3: 2 of 3 slots busy, 1 of them held by a job that is gone"><i class="sq--run"><\/i><i class="sq--held"><\/i><i class="sq--free"><\/i><\/span>/);
  assert.match(out, /<li><b><span class="mk mk--fix"[^>]*>(?:(?!<\/b>)[^])*build3<\/b>/);
  assert.match(out, /<li><b>mini1<\/b>/, "nothing wrong: no mark");
  const none = said(systemMachines, snapshot({ hostBudgets: [], active: [] }));
  assert.ok(none.includes(HOSTS_EMPTY.body) && !none.includes("slots"));
  const full = snapshot({ hostBudgets: [{ name: "a", concurrency: "1", jobs: [{ id: "gh-1", at: NOW, o: false }], staleMs: 1 }, { name: "b", jobs: [], staleMs: 1 }] });
  assert.equal(said(systemMachines, full), "Machines 1 slot busy Fleet a full b slots not published", "no total where one host publishes none");
  const more = snapshot({ hostBudgets: [{ name: "build3", concurrency: "8", jobs: [{ id: "gh-1", at: NOW - M, o: false }], jobsMore: 3, staleMs: 1000 }] });
  assert.equal(said(systemMachines, more), "Machines busy slots not known Fleet build3 Not every job on it is listed", "a job that is only counted may hold a slot or none");
  const many = snapshot({ hostBudgets: Array.from({ length: MACHINES_MAX + 3 }, (_, i) => ({ name: `m${i}`, concurrency: "1", jobs: [], staleMs: 1 })) });
  assert.equal((draw(systemMachines, many).match(/<li/g) ?? []).length, MACHINES_MAX);
  assert.match(draw(systemMachines, many), /<a class="cl-more" href="\/fleet">3 more<\/a>/);
});

test("Health: each machine's venues, and in the tone of what wants a look what is wrong with its row", () => {
  const out = draw(systemHealth, snapshot());
  assert.match(text(out), /^Health, queues and pauses 3 beating beating build3 podman|^Health, queues and pauses 3 beating build3 podman, beat /);
  assert.match(out, /aria-label="beating"/);
  assert.match(out, /<p class="wf-mach__say tone-attention">[^]*?1 slot held by a job that is gone, 1 free/);
  assert.match(said(systemHealth, snapshot({ hostBudgets: [{ name: "b", jobs: [], staleMs: 1 }] })), /venues not published/);
});

test("Machines: a host that does not beat, whose jobs were not read, or that is as last seen has no slot drawn free", () => {
  const change = (over) => snapshot().hostBudgets.map((h) => (h.name === "mini1" ? { ...h, ...over } : h));
  const drawn = (over) => { const snap = snapshot(over); return { row: draw(systemMachines, snap), health: draw(systemHealth, snap) }; };
  const unread = drawn({ hostBudgets: change({ jobs: null, jobsMore: null, jobsUnreadable: true }) });
  assert.match(text(unread.row), /^Machines at least 3 slots busy Fleet build3 1 free mini1 Running jobs unreadable mini2 1 free$/);
  assert.ok(unread.health.includes(JOBS_UNREAD_TEXT));
  const lateOne = drawn({ hostBudgets: change({ staleMs: BEAT_FRESH_MS + 1, ttlAgeMs: BEAT_FRESH_MS + 1 }) });
  const late = lateOne.health;
  assert.match(text(lateOne.row), /^Machines at least 3 slots busy Fleet build3 1 free mini1 Not beating mini2 1 free$/);
  assert.ok(late.includes('aria-label="beat late"') && !late.includes(JOBS_UNREAD_TEXT), "not beating is not unread");
  const both = draw(systemHealth, snapshot({ hostBudgets: change({ staleMs: BEAT_FRESH_MS + 1, ttlAgeMs: BEAT_FRESH_MS + 1, jobs: null, jobsMore: null, jobsUnreadable: true }) }));
  assert.ok(both.includes('aria-label="beat late"') && both.includes(JOBS_UNREAD_TEXT), "a late beat does not hide that its jobs were not read");
  assert.match(text(late), /3 registered, 2 beating, 3 connected/);
  // A clock that runs behind is no late beat: Valkey refreshed its row a moment ago.
  assert.ok(!draw(systemMachines, snapshot({ hostBudgets: change({ staleMs: 2 * M, ttlAgeMs: 9_000, skewMs: 111_000 }) })).includes("Not beating"));
  const degraded = { queue: { ...snapshot().queue, fleetDegraded: "registry unreadable" } };
  const blind = drawn(degraded);
  assert.match(text(blind.row), /^Machines busy slots not known Fleet /);
  assert.equal(text(blind.row).toLowerCase().split(LAST_SEEN_WORDS).length - 1, 3);
  assert.equal(blind.health.split(`aria-label="${BEAT_NOT_READ_WORDS}"`).length - 1, 3);
  assert.ok(!/\d+ free/.test(text(blind.row)) && !blind.row.includes("sq--free") && !/aria-label="beat(?:ing| late)"/.test(blind.health));
  assert.match(text(blind.health), /^Health, queues and pauses as last seen/);
  const empty = said(systemMachines, snapshot({ ...degraded, hostBudgets: [] }));
  assert.ok(empty.includes(REGISTRY_UNREAD_TEXT) && !empty.includes(HOSTS_EMPTY.body), "no row read: never no host registered");
});

test("Health: its count says what it counts", () => {
  const head = (snap) => /<span class="wf-card__sub">([^<]*)<\/span>/.exec(draw(systemHealth, snap))?.[1] ?? null;
  const q = snapshot().queue;
  assert.equal(head(snapshot()), "3 beating");
  assert.equal(head(snapshot({ queue: { ...q, workers: 5 } })), "3 registered, 3 beating, 5 connected");
  assert.equal(head(snapshot({ hostBudgets: [], queue: { ...q, workers: 2 } })), "2 connected");
  assert.equal(head(snapshot({ hostBudgets: [], queue: { ...q, workers: "unknown" } })), "none registered");
});

test("a machine whose disk is too full says that it starts no new job, and the state's sentence does where every one does, never Running (#1422)", () => {
  const hold = { state: "held", rows: [], hold: { cause: "disk", text: "Docker's own disk has 3% free" } };
  const held = (n) => { const snap = snapshot(); snap.hostBudgets = snap.hostBudgets.map((h, i) => (i < n ? { ...h, consumerHealth: hold } : h)); return snap; };
  const all = snapshot().hostBudgets.length, says = "No machine starts a new job: their disks are nearly full";
  assert.equal(draw(systemHealth, held(1)).split("Starts no new job: ").length - 1, 1);
  assert.match(draw(systemMachines, held(1)), /mk--fix/);
  assert.ok(!said(systemHeadline, held(all - 1)).includes(says), "one machine left takes jobs");
  for (const render of [systemHeadline, systemNow]) assert.ok(said(render, held(all)).startsWith(says) && !said(render, held(all)).includes("Running"), render.name);
});

test("Health: a clock that is out, a row that never leaves, the beat, doctor and queue, and a mark on the page for the first two", () => {
  const snap = snapshot();
  snap.hostBudgets[0] = { ...snap.hostBudgets[0], staleMs: 2 * M, skewMs: 108_000, ttlAgeMs: 12_000 };
  snap.hostBudgets[2] = { ...snap.hostBudgets[2], noExpiry: true };
  const out = draw(systemHealth, snap);
  assert.ok(text(out).includes("build3's clock is about 1m 48s behind this console's") && out.includes(HOST_NO_EXPIRY_TEXT));
  assert.equal(draw(systemMachines, snap).split("mk--fix").length - 1, 2);
  const health = text(out);
  assert.match(health, /build3 podman, beat 12s ago Pause build3 [^]*? Doctor: Docker daemon unreachable, 3 days old, stale Its own queue, @build3: 0 waiting, 1 running/);
  assert.match(health, /mini1 [^]*?, beat [^ ]+ ago Pause mini1 1 doctor warning /);
  assert.ok(health.includes(NO_DOCTOR_TEXT));
  assert.match(health, /Its own queue, @mini2: paused, 1 waiting, 1 running/);
  // A host's own queue is the one named for it, never a name that ends the same.
  const named = draw(systemHealth, snapshot({ hostBudgets: [{ name: "ild3", concurrency: "2", jobs: [], staleMs: 1 }], queueCounts: [{ queue: "pi-jobs@build3", paused: false, counts: {} }, { queue: "pi-jobs@ild3", paused: false, counts: {} }] }));
  assert.ok(named.includes('value="pi-jobs@ild3"') && !named.includes('value="pi-jobs@build3"'));
});

test("Health: a host's queue is paused, or resumed as a paid write, by an operator who can write alone", () => {
  const out = draw(systemHealth, snapshot());
  assert.match(out, /data-action="queue-pause" autocomplete="off"><input type="hidden" name="queue" value="pi-jobs@build3"><button class="btn btn--sm btn--danger"/);
  assert.match(out, /data-action="queue-resume" autocomplete="off"><input type="hidden" name="queue" value="pi-jobs@mini2"><button class="btn btn--sm btn--paid"/);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.ok(!draw(systemHealth, snapshot(), opts).includes("data-action"));
  assert.ok(!draw(systemHealth, snapshot({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: {} }] })).includes("queue-pause"), "none for a queue the snapshot lacks");
  assert.ok(!draw(systemMachines, snapshot()).includes("data-action"), "the page itself has no button a machine");
});

// ---- In line -------------------------------------------------------------------------------------------------------------

test("In line: the first jobs by the worker's order of reasons, each with its title, why it waits and its one action; the rest counted and linked", () => {
  const out = draw(systemLine, snapshot());
  assert.equal((out.match(/<li/g) ?? []).length, LINE_MAX);
  assert.match(text(out), /^In line 11 jobs billing gh-c9e1 build3 has no free job slot Open build3|^In line 11 jobs billing gh-c9e1 build3 has no free job slot Open Fleet/);
  assert.match(out, /<a class="cl-more" href="#p-wsc-queues">6 more<\/a>/);
  // One order with the part that lists them all: the first reason there leads here.
  const first = [...foldsOf(draw(systemQueues, snapshot())).values()][0].body;
  assert.ok(first.includes("gh-c9e1"));
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.ok(!draw(systemLine, snapshot(), opts).includes("data-action") && !draw(systemLine, snapshot(), opts).includes('class="btn'));
  assert.ok(!draw(systemLine, snapshot(), { role: "viewer" }).includes("ci-green"));
  assert.match(said(systemLine, snapshot({ waiting: waitingOf([]) })), /^In line 0 jobs /);
});

test("In line under a read that failed or was cut: not known, or a floor", () => {
  assert.match(said(systemLine, snapshot({ waiting: { unreachable: true } })), /^In line not known The waiting jobs could not be read\./);
  const cut = said(systemLine, snapshot({ waiting: waitingOf([WAITING[0]], { truncated: true, queuesCut: 2 }) }));
  assert.ok(/^In line 1 or more jobs /.test(cut) && /the counts are a floor\./i.test(cut));
  assert.match(said(systemLine, snapshot({ waiting: waitingOf([], { truncated: true, queuesCut: 2 }) })), /^In line not known /);
});

test("In line, by reason: a fold a reason, in the worker's order, with its count and a link's id; the job that waited longest", () => {
  const out = draw(systemQueues, snapshot());
  const folds = foldsOf(out);
  assert.deepEqual([...folds.keys()].filter((t) => t !== SYSTEM_WORDS.queues), DEFER_BUCKETS.map((b) => WAIT_BUCKET_WORDS[b].title));
  assert.equal(folds.get(WAIT_BUCKET_WORDS.due.title).sub, "2");
  for (const b of DEFER_BUCKETS) assert.ok(out.includes(`<details class="wf-fold" id="wl-${b}" data-live-fold>`), b);
  assert.match(text(out), /^In line, by reason, and what each queue holds 11 jobs /);
  assert.match(text(out), /Waiting longest, 2h 14m: gh-77c1, [^.]+\./);
  assert.ok(out.includes(WAITING_UNKNOWN_PROJECT_TEXT));
  // A bucket this console does not know is counted under none, so the counts add up to the total.
  assert.equal(foldsOf(draw(systemQueues, snapshot({ waiting: waitingOf([row({ jobId: "gh-z", bucket: "zzz" })]) }))).get(WAIT_BUCKET_WORDS.none.title).sub, "1");
  assert.match(said(systemQueues, snapshot({ waiting: waitingOf([]) })), / holds 0 jobs /);
});

test("In line, by reason: each job with its project, id, why and one action", () => {
  const out = draw(systemQueues, snapshot());
  const body = (b) => foldsOf(out).get(WAIT_BUCKET_WORDS[b].title).body;
  // A slot a gone job holds: nothing here frees it, so a link to the host, and the sentence that says how it frees.
  assert.match(text(body("slot")), /billing gh-c9e1 build3 has no free job slot\. gh-4a7e still holds one of its slots\. What you can do: Change the slots/);
  assert.ok(body("slot").includes(esc(FREE_SLOT_TEXT)) && !body("slot").includes("data-action"));
  assert.match(body("run"), /<a class="btn btn--sm" href="\/run\?id=gh-b3d7">Chain<\/a>/);
  assert.match(text(body("check")), /Held until 2026-10-09 07:00 UTC\. Held 2h 14m; last answers: ci-green not yet/);
  assert.match(body("check"), /<a class="btn btn--sm"[^>]*>Edit<\/a>/);
  assert.ok(!body("check").includes("Edit its trigger"), "the row's button already is that link, which is not said twice");
  assert.ok(!body("retry").includes("data-action"), "a retry has made attempts: no Cancel");
  assert.match(body("pause"), /data-action="cancel-queued" autocomplete="off"><input type="hidden" name="jobId" value="local-aa01"><input type="hidden" name="queue" value="pi-jobs"><button class="btn btn--sm btn--danger" type="submit">Cancel</);
  assert.ok(body("unknown").includes(`Recorded reason: <span class="code">brand-new-why</span>, ${NO_EXPLANATION}`));
  assert.match(text(body("due")), /Due since 2026-10-08 15:36 UTC; no worker has taken it/);
  const sched = `repeat:nightly-tidy:${at(15, 30)}`;
  assert.ok(body("due").includes(`title="${sched}">nightly-tidy, `) && !body("due").includes(`value="${sched}"`), "no Cancel for a scheduler's next run");
  // A hold stamped after now, by a clock that is ahead, says no held time.
  const held = (since) => said(systemQueues, snapshot({ waiting: waitingOf(WAITING.map((r) => (r.jobId === "gh-77c1" ? { ...r, held: { ...r.held, since } } : r))) }));
  assert.ok(held(NOW - M).includes(". Held 1m") && !held(NOW + M).includes(". Held "));
});

test("In line, by reason: Cancel only for a job cancel-queued would plan; each other action only where its rule holds", () => {
  const list = (rows, over = {}, opts = {}) => draw(systemQueues, snapshot({ waiting: waitingOf(rows), ...over }), opts);
  const cancels = (o) => list([row({ jobId: "gh-x", bucket: "slot", ...o })]).includes('data-action="cancel-queued"');
  assert.equal(cancels({}), true);
  for (const bad of [{ attemptsMade: 1 }, { attemptsMade: null }, { stalled: 1 }, { stalled: null }, { recovery: true }, { schedulerNext: true }, { jobId: "bad id" }]) assert.equal(cancels(bad), false, JSON.stringify(bad));
  const orphanHost = { hostBudgets: [{ name: "build3", concurrency: "2", jobs: [{ id: "gh-4a7e", p: null, at: NOW - H, o: true }], jobsMore: 0, staleMs: 1000 }] };
  // A size no host fits is no held slot: freeing the gone job's would not start it.
  const size = list([row({ jobId: "gh-x", bucket: "slot", why: "size-never-fits", known: true, host: "build3" })], orphanHost);
  assert.ok(!size.includes("still holds one of its slots") && size.includes('data-action="cancel-queued"'));
  for (const why of ["host-slot", "host-budget"]) assert.ok(list([row({ jobId: "gh-x", bucket: "slot", why, known: true, host: "build3" })], orphanHost).includes(">Open build3<") || list([row({ jobId: "gh-x", bucket: "slot", why, known: true, host: "build3" })], orphanHost).includes(">Open Fleet<"), why);
  // Past its due a job waits on nothing its record names: Cancel, never the record's Chain or Edit.
  const due = list([row({ jobId: "gh-x", bucket: "due", why: "chained", known: true, holder: "gh-b3d7", dueAt: NOW - 3 * M }), row({ jobId: "gh-y", bucket: "due", why: "wait-after", known: true, trigger: 2, dueAt: NOW - 3 * M })]);
  assert.ok(!due.includes(">Chain<") && !due.includes(">Edit<"));
  assert.equal((due.match(/data-action="cancel-queued"/g) ?? []).length, 2);
  // A scheduler's run is edited through the cron trigger of its own id alone.
  const sched = (id) => row({ jobId: `repeat:${id}:${NOW - M}`, bucket: "due", schedulerNext: true, dueAt: NOW - M });
  assert.ok(!list([sched("nightly-tidy")], { triggers: { triggers: [{ type: "label", id: "nightly-tidy", index: 5 }] } }).includes(">Edit<"));
  assert.ok(!list([sched("hourly-sync")]).includes(">Edit<"), "nightly-tidy's trigger is not hourly-sync's");
  const pages = { ...OVERVIEW_LINKS, "trigger-edit": { path: "/automation/triggers/:index/edit" } };
  assert.ok(list([sched("nightly-tidy")], {}, { pages }).includes('href="/automation/triggers/1/edit">Edit<'));
});

test("In line, by reason: Start now is the row's own button", () => {
  const held = row({ jobId: "gh-h", bucket: "check", why: "wait-hold", known: true, trigger: 2, untilAt: NOW + 5 * M, held: { since: NOW - M, label: null, checks: 1, after: null, answers: [] } });
  const out = draw(systemQueues, snapshot({ waiting: waitingOf([held]) }));
  assert.match(out, /data-action="start-now"[^]*?<button class="btn btn--sm" type="submit">(?:(?!<\/button>)[^])*Start now</);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.ok(!draw(systemQueues, snapshot({ waiting: waitingOf([held]) }), opts).includes("data-action"));
});

test("In line, by reason: the first jobs of a reason, the rest counted and linked; calm only when nothing waits on a slot, a run or a check", () => {
  const many = Array.from({ length: WAITLIST_ROWS_MAX + 2 }, (_, i) => row({ jobId: `gh-r${i}`, bucket: "retry", why: "retry", known: true, attempt: 2, attempts: 3, attemptsMade: 1, untilAt: NOW + i * M }));
  const calm = draw(systemQueues, snapshot({ waiting: waitingOf(many) }));
  assert.ok(calm.includes(WAITLISTS_CALM));
  assert.equal((calm.match(/<li><span class="wf-line__t">/g) ?? []).length, WAITLIST_ROWS_MAX);
  assert.match(calm, /And 2 more waiting for this; <a class="link" href="\/fleet\/jobs#p-wjc-hall">every one is on Jobs<\/a>\./);
  assert.ok(!draw(systemQueues, snapshot()).includes(WAITLISTS_CALM));
});

test("In line, by reason under a cut read: every count a floor, no job named the longest, never calm; one that failed is not known", () => {
  for (const extra of [{ truncated: true, queuesCut: 2 }, { truncated: true, byQueue: [{ queue: "pi-jobs", inLine: 1, scheduled: 0, truncated: true }] }]) {
    const out = draw(systemQueues, snapshot({ waiting: waitingOf([WAITING[0], WAITING[0], WAITING[3]], extra) }));
    assert.equal(foldsOf(out).get(WAIT_BUCKET_WORDS.slot.title).sub, "2 or more");
    assert.match(text(out), / holds 3 or more jobs /);
    assert.ok(/the counts are a floor\./i.test(text(out)) && !text(out).includes("Waiting longest"));
    const calm = draw(systemQueues, snapshot({ waiting: waitingOf([WAITING[3]], extra) }));
    assert.ok(!calm.includes(WAITLISTS_CALM), JSON.stringify(extra));
  }
  assert.match(said(systemQueues, snapshot({ waiting: waitingOf([], { truncated: true, queuesCut: 2 }) })), / holds not known /);
  for (const role of ["operator", "viewer"]) {
    const lost = said(systemQueues, snapshot({ waiting: { unreachable: true } }), { role });
    assert.match(lost, / holds not known The waiting jobs could not be read\./);
    assert.ok(lost.includes(SYSTEM_WORDS.queues), "what was read is still drawn");
  }
  const queues = (n, truncated = () => false) => Array.from({ length: n }, (_, i) => ({ queue: i === 0 ? "pi-jobs" : `pi-jobs@h${i}`, inLine: 0, scheduled: 0, truncated: truncated(i) }));
  const floorOf = (extra) => /<p class="wf-sys__l">([^<]*so the counts are a floor\.)</.exec(draw(systemQueues, snapshot({ waiting: waitingOf(WAITING, extra) })))?.[1] ?? null;
  assert.equal(floorOf({ byQueue: queues(64), queuesCut: 3, truncated: true }), "Only the first 64 queues were read; 3 more were not, so the counts are a floor.");
  assert.equal(floorOf({ byQueue: queues(64, (i) => i === 5), queuesCut: 1, truncated: true }), "Only the first 64 queues were read; 1 more was not, and a queue holds more waiting jobs than one read takes, so the counts are a floor.");
  assert.equal(floorOf({ byQueue: queues(4), queuesCut: 0, truncated: false }), null);
  // Cut by one queue's length alone: the sentence every page says it in.
  assert.ok(said(systemQueues, snapshot({ waiting: waitingOf(WAITING, { byQueue: queues(4, (i) => i === 0), queuesCut: 0, truncated: true }) })).includes(`${WAITING_CUT_TEXT} The counts are a floor.`));
});

test("In line, by reason for a viewer: the worker's vocabulary, no action, no check's profile; read-only: an operator's words and no form", () => {
  const out = draw(systemQueues, snapshot(), { role: "viewer" });
  assert.ok(!out.includes("data-action") && !out.includes('class="btn') && !out.includes("ci-green") && !out.includes(esc(FREE_SLOT_TEXT)));
  assert.ok(out.includes(`Recorded reason: <span class="code">brand-new-why</span>, ${NO_EXPLANATION}`));
  assert.ok(out.includes("Where an operator changes it:") && !out.includes("What you can do"));
  const still = draw(systemQueues, snapshot(), { readOnly: true });
  assert.ok(!still.includes("data-action") && !still.includes('class="btn'));
  assert.ok(still.includes("still holds one of its slots") && still.includes(esc(FREE_SLOT_TEXT)) && still.includes("ci-green"));
});

test("In line, by reason: a job in the queue of a host the registry no longer names says so, and What each queue holds lists that queue", () => {
  const stray = row({ jobId: "gh-z1", bucket: "slot", why: "host-slot", known: true, host: "zeta", queue: "pi-jobs@zeta" });
  const read = waitingOf([stray], { byQueue: [{ queue: "pi-jobs", inLine: 0, scheduled: 0, truncated: false }, { queue: "pi-jobs@zeta", inLine: 1, scheduled: 0, truncated: false }, { queue: "pi-jobs@old", inLine: 0, scheduled: 0, truncated: false }] });
  // As the reader marks them (`withGoneHosts`), off the same registry the snapshot holds.
  const waiting = withGoneHosts(read, { hosts: snapshot().hostBudgets, degraded: null });
  for (const role of ["operator", "viewer"]) {
    const out = said(systemQueues, snapshot({ waiting }), { role });
    assert.match(out, /\. It is in pi-jobs@zeta, whose machine is not in the registry/);
    assert.match(out, /@zeta 1 in line, its machine not in the registry/);
    assert.ok(!out.includes("@old"), "a queue with nothing in line is not listed");
  }
  assert.equal(withGoneHosts(read, { hosts: snapshot().hostBudgets, degraded: "x" }), read, "an unread registry judges none");
  assert.match(said(systemQueues, snapshot()), /What each queue holds pi-jobs 1 waiting, 8 delayed @build3 0 @mini1 0 @mini2 paused, 1 held by the pause/);
});

// ---- Next ------------------------------------------------------------------------------------------

const scheduledOf = (over) => /^Next All schedules (.*)$/.exec(said(systemNext, snapshot({ waiting: waitingOf([]), ...over })))?.[1] ?? null;

test("Next: the next pause window, then the next three cron starts, soonest first, the rest counted", () => {
  const schedulers = [["late", 4 * H], ["soon", H], ["old", -H], ["third", 3 * H], ["second", 2 * H]].map(([key, d]) => ({ key, name: "local", next: NOW + d }));
  const pauseWindows = windows([{ scope: "github:acme/web", from: "02:00", to: "06:00", tz: "UTC" }, { scope: "github:acme/api", from: "18:00", to: "20:00", tz: "UTC" }]);
  const out = scheduledOf({ schedulers, pauseWindows });
  assert.equal(SCHEDULED_MAX, 3);
  assert.match(out, /^Next pause: acme\/api 2026-10-08 18:00 UTC, 18:00 to 20:00 UTC soon 2026-10-08 16:39 UTC second 2026-10-08 17:39 UTC third 2026-10-08 18:39 UTC And 1 more\. 1 schedule is overdue\.$/);
  assert.ok(!out.includes("old") && !out.includes("local"), "never a start already past, never BullMQ's own job name");
});

test("Next: a pause of everything is read first, every other scope that is on after it, and the next start always", () => {
  const all = { scope: "*", from: "15:00", to: "16:00" }, api = { scope: "github:acme/api", from: "15:00", to: "20:00" };
  const pauses = (list) => scheduledOf({ schedulers: [], pauseWindows: windows(list) });
  // Everything is paused until 16:00 and one repository longer: the longer one never stands in for it, whichever the file names first.
  const both = "Paused now: everything until 2026-10-08 16:00 UTC Paused now: acme/api until 2026-10-08 20:00 UTC Next pause: everything 2026-10-09 15:00 UTC, 15:00 to 16:00 UTC";
  assert.equal(pauses([all, api]), both);
  assert.equal(pauses([api, all]), both);
  // A pause that is on hides none that comes: everything stops at 15:45.
  assert.equal(pauses([api, { ...all, from: "15:45" }]), "Paused now: acme/api until 2026-10-08 20:00 UTC Next pause: everything 2026-10-08 15:45 UTC, 15:45 to 16:00 UTC");
  // Nor does a narrower start that comes first.
  assert.equal(pauses([{ ...api, from: "18:00" }, { ...all, from: "02:00", to: "06:00" }]), "Next pause: acme/api 2026-10-08 18:00 UTC, 18:00 to 20:00 UTC Next pause: everything 2026-10-09 02:00 UTC, 02:00 to 06:00 UTC");
  // Scopes that start together are counted, and a start of everything holds them all.
  const tonight = (scope) => ({ scope, from: "18:00", to: "20:00" });
  assert.match(pauses([tonight("acme/api"), tonight("acme/web")]), /^Next pause: acme\/api and 1 more 2026-10-08 18:00 UTC, /);
  assert.equal(pauses([tonight("acme/api"), tonight("*")]), "Next pause: everything 2026-10-08 18:00 UTC, 18:00 to 20:00 UTC");
});

test("Next: more pauses on than the card names stand in a fold, everything's own never among them; a folder by its last name", () => {
  const on = (scope, to) => ({ scope, from: "15:00", to });
  const snap = snapshot({ schedulers: [], pauseWindows: windows([on("github:acme/api", "20:00"), on("github:acme/web", "19:00"), on("/srv/clients/acme-site", "18:00"), on("github:acme/docs", "17:00"), on("*", "16:00")]) });
  const card = draw(systemNext, snap);
  const fold = foldsOf(card).get(SYSTEM_WORDS.pausesMore);
  assert.equal(fold.sub, "2");
  assert.equal(text(fold.body), "Paused now: .../acme-site until 2026-10-08 18:00 UTC Paused now: acme/docs until 2026-10-08 17:00 UTC");
  assert.match(text(card), /^Next All schedules Paused now: everything until 2026-10-08 16:00 UTC Paused now: acme\/api until 2026-10-08 20:00 UTC Paused now: acme\/web until 2026-10-08 19:00 UTC Also paused now 2 .* Next pause: /);
});

test("Next: windows of one scope that meet are one pause, to where the last ends; one with no end in a week says at least", () => {
  const pauses = (list) => scheduledOf({ schedulers: [], pauseWindows: windows(list) });
  const evening = { scope: "*", from: "15:00", to: "00:00" }, night = { scope: "*", from: "00:00", to: "06:00" };
  assert.equal(pauses([evening, night]), "Paused now: everything until 2026-10-09 06:00 UTC Next pause: everything 2026-10-09 15:00 UTC, 15:00 to 00:00 UTC", "never until midnight, nor a next pause at midnight");
  assert.match(pauses([evening, { ...night, scope: "acme/api" }]), /^Paused now: everything until 2026-10-09 00:00 UTC Next pause: acme\/api 2026-10-09 00:00 UTC/, "another scope's window is no part of it");
  assert.equal(pauses([evening, { ...night, to: "15:00" }]), "Paused now: everything at least until 2026-10-16 00:00 UTC");
});

test("Next: none is said only of what was looked for: a week of pauses, and schedules that are not overdue", () => {
  const none = `${SYSTEM_WORDS.startsNone} ${SYSTEM_WORDS.pausesNone}`;
  assert.equal(scheduledOf({ schedulers: [], pauseWindows: { windows: [] } }), none);
  assert.equal(scheduledOf({ schedulers: [], pauseWindows: { missing: true } }), none, "no file is no pause");
  // Two weeks on, a pause of everything: not said to be none. NOW is Thursday 8 October, 15:39.
  assert.equal(scheduledOf({ schedulers: [], pauseWindows: windows([{ scope: "*", from: "09:00", to: "17:00", dateFrom: "2026-10-31" }]) }), none);
  assert.equal(SYSTEM_WORDS.pausesNone, "No pause starts within a week.");
  // A week to the minute: Thursday next at 15:39 is within it, 15:40 is not.
  const thursday = (from) => scheduledOf({ schedulers: [], pauseWindows: windows([{ scope: "*", from, to: "17:00", dateFrom: "2026-10-15" }]) });
  assert.match(thursday("15:39"), /^Next pause: everything 2026-10-15 15:39 UTC/);
  assert.equal(thursday("15:40"), none);
  // In line lists an overdue schedule's run as due, by the same grace; within it the start is still drawn as planned.
  const late = (ms) => [{ key: "nightly", name: "local", next: NOW - ms }];
  assert.equal(scheduledOf({ schedulers: late(H), pauseWindows: { windows: [] } }), `1 schedule is overdue. ${SYSTEM_WORDS.pausesNone}`);
  assert.equal(scheduledOf({ schedulers: [...late(H), ...late(2 * H)], schedulersReadInPart: true, pauseWindows: { windows: [] } }), `At least 2 schedules are overdue. ${SYSTEM_WORDS.pausesNone} ${SCHEDULES_PART_TEXT}`);
  assert.match(scheduledOf({ schedulers: late(WAITING_DUE_GRACE_MS), pauseWindows: { windows: [] } }), /^nightly 2026-10-08 15:/);
});

test("Next: pause windows or schedules not read are said, never as none; a schedule with no id to show is counted", () => {
  assert.equal(scheduledOf({ schedulers: [], pauseWindows: { windows: [], unreadable: "EACCES at /srv" } }), `${SYSTEM_WORDS.startsNone} ${SYSTEM_WORDS.pausesUnread}`);
  assert.equal(scheduledOf({ schedulers: [], pauseWindows: { windows: [], invalid: "bad" } }), `${SYSTEM_WORDS.startsNone} ${SYSTEM_WORDS.pausesInvalid}`);
  assert.equal(scheduledOf({ schedulers: [], schedulersReadInPart: true, pauseWindows: { windows: [] } }), `${SYSTEM_WORDS.pausesNone} ${SCHEDULES_PART_TEXT}`);
  // A window with no minutes of its own came from no file read whole, so none found is not none.
  assert.equal(scheduledOf({ schedulers: [], pauseWindows: { windows: [{ scope: "*", from: "18:00", to: "20:00" }] } }), `${SYSTEM_WORDS.startsNone} ${SYSTEM_WORDS.pausesUnread}`);
  // A scheduler whose key the reader refused is counted, never drawn by its job's name ("local" for every one).
  assert.equal(scheduledOf({ schedulers: [{ key: null, name: "local", next: NOW + H }], pauseWindows: { windows: [] } }), `1 schedule with an id this page does not show has a start planned. ${SYSTEM_WORDS.pausesNone}`);
});

// ---- Limits, with the caps and the soft hold (carried over) -------------------------------------------------------------------

/** A limit's row: what it says, its bar's tone, and whether it carries the soft hold's line. */
const limitsOf = (out) => new Map([...out.matchAll(/<div class="meterrow">([^]*?)<\/div>/g)].map((m) => [text(/<span class="meterrow__l">([^]*?<\/small>)<\/span>/.exec(m[1])[1]), { value: text(/<span class="meterrow__v"[^>]*>([^]*)$/.exec(m[1])[1]), tone: /class="pbar tone-([a-z]+)"/.exec(m[1])?.[1], hold: m[1].includes("pbar__hold") }]));
const FILES = { scopedLimits: { limits: [{ scope: "github:acme/api", day: 10, week: 40 }, { scope: "/srv/clients/acme-site", day: 4 }, { scope: "project:web", month: 90 }] }, scopedBudget: { rows: [{ day: 10, week: 22 }, { day: 1 }, { month: null }] } };

test("Limits: the deployment's dollars and jobs today and this week, every other cap one press away, the soft hold's line on the job windows alone", () => {
  const out = draw(systemAll, snapshot({ ...FILES }));
  const page = draw(systemLimits, snapshot({ ...FILES }));
  const first = [...page.matchAll(/<span class="meterrow__l">([^<]*)<small>([^]*?)<\/small>/g)].map((m) => `${m[1]} ${text(m[2])}`);
  const all = limitsOf(out);
  assert.deepEqual(first, ["github:acme/api a repository, jobs today, full until 2026-10-09 00:00 UTC", "Jobs this week refused from 80%", "Paid today everything", "Jobs today refused from 80%"], "what is full leads, then what is past the soft hold");
  assert.ok(page.includes(`<a class="link" href="#p-wsc-all">All ${all.size}</a>`), "and the rest is one press away");
  assert.deepEqual(all.get("Paid today everything"), { value: "$15.04 / $25.00", tone: "ok", hold: false });
  assert.deepEqual(all.get("Jobs today refused from 80%"), { value: "25 / 40", tone: "ok", hold: true });
  assert.deepEqual(all.get("Jobs this week refused from 80%"), { value: "165 / 200", tone: "attention", hold: true }, "past the soft hold");
  assert.deepEqual(all.get("Jobs this month refused from 80%"), { value: "168 / 600", tone: "ok", hold: true });
  assert.deepEqual(all.get("Tokens today everything"), { value: "3,120,000 / 8,000,000", tone: "ok", hold: false });
  assert.deepEqual(all.get("web a project, paid this week"), { value: "$10.40 / $40.00", tone: "ok", hold: false });
  assert.deepEqual(all.get("claude-sonnet-5-5 a model, paid this week"), { value: "$24.60 / $60.00", tone: "ok", hold: false });
  // A limit of its own refuses at its cap: the soft hold is the deployment's alone (worker budget.mjs).
  assert.deepEqual(all.get("github:acme/api a repository, jobs today"), { value: "10 / 10", tone: "failed", hold: false });
  assert.deepEqual(all.get(".../acme-site a folder, jobs today"), { value: "1 / 4", tone: "ok", hold: false });
  assert.deepEqual(all.get("web a project, jobs this month"), { value: "not known / 90", tone: "idle", hold: false });
  assert.ok(text(out).includes(SYSTEM_WORDS.scopedCounts) && text(out).includes(COUNT_WINDOWS_UTC_TEXT));
});

test("Limits: a window's tone is the budget's own band: amber from the soft hold, full at the cap, a dollar window by its own word", () => {
  const tone = (what, budget, overlay, dollars = { rows: [] }) => limitsOf(draw(systemAll, snapshot({ budget, settings: { overlay }, dollars }))).get(what)?.tone;
  assert.equal(tone("Jobs today refused from 80%", { day: 32 }, { dailyCap: 40, softHoldPct: 80 }), "attention");
  assert.equal(tone("Jobs today refused from 80%", { day: 31 }, { dailyCap: 40, softHoldPct: 80 }), "ok");
  assert.equal(tone("Jobs today refused from 80%", { day: 40 }, { dailyCap: 40, softHoldPct: 80 }), "failed");
  assert.equal(tone("Jobs today everything", { day: 39 }, { dailyCap: 40 }), "ok", "no soft hold: ok up to the cap");
  assert.equal(tone("Tokens today everything", { tokensToday: 90 }, { dailyTokenCap: 100, softHoldPct: 80 }), "ok");
  assert.equal(tone("Tokens today everything", { tokensToday: 100 }, { dailyTokenCap: 100, softHoldPct: 80 }), "failed");
  // A limit of its own has no soft hold: past the deployment's line it is as it was, up to its cap.
  const own = (day) => limitsOf(draw(systemAll, snapshot({ settings: { overlay: { softHoldPct: 80 } }, scopedLimits: { limits: [{ scope: "acme/api", day: 10 }] }, scopedBudget: { rows: [{ day }] } }))).get("acme/api a repository, jobs today").tone;
  assert.deepEqual([own(9), own(10)], ["ok", "failed"]);
  const dollar = (full) => tone("Paid today everything", {}, {}, { rows: [{ ledger: "deployment", name: null, window: "day", capMicros: 100, counterMicros: 99, full }] });
  assert.equal(dollar(true), "failed");
  assert.equal(dollar(false), "ok");
  // A limit a hair short of its cap is never drawn full.
  const fill = (used) => /<rect class="pbar__fill" width="([^"]+)"/.exec(draw(systemAll, snapshot({ budget: { tokensToday: used }, settings: { overlay: { dailyTokenCap: 1_000_000 } }, dollars: { rows: [] } })))[1];
  assert.deepEqual([fill(999_999), fill(1_000_000)], ["99.0%", "100.0%"]);
});

test("Limits: a folder is named by its last folder for every role, never its path", () => {
  const dollars = { rows: [["/home/sam/clients/acme-secret", "day"], ["C:\\Users\\sam\\clients\\winfolder", "week"], ["acme/widgets", "week"]].map(([name, window]) => ({ ledger: "scope", name, window, capMicros: 5_000_000, counterMicros: 1, full: false })) };
  for (const role of ["operator", "viewer"]) {
    const out = draw(systemAll, snapshot({ dollars, ...FILES }), { role });
    for (const raw of ["/home/sam", "clients/acme-secret", "Users", "/srv/clients"]) assert.ok(!out.includes(raw), `${role}: ${raw} is nowhere`);
    for (const what of [".../acme-secret a folder, paid today", ".../winfolder a folder, paid this week", "acme/widgets a repository, paid this week"]) assert.ok(limitsOf(out).has(what), `${role}: ${what}`);
  }
});

test("Limits: what the soft hold does and how many it refused today, linked to those runs; a read that failed is said", () => {
  const out = draw(systemAll, snapshot());
  assert.match(text(out), /The soft hold: past 80% of a job-count window new starts are refused, not held\. It refused 3 today\. Dollar caps refuse at the cap\./);
  assert.ok(out.includes('<a class="link" href="/runs?outcome=refused&amp;reason=soft-hold">refused 3 today</a>'));
  assert.ok(said(systemAll, snapshot({ softHoldToday: { count: 2, floor: true } })).includes("refused at least 2 today"));
  assert.ok(said(systemAll, snapshot({ softHoldToday: { count: 0, floor: false } })).includes("It refused 0 today."));
  assert.ok(said(systemAll, snapshot({ softHoldToday: null })).includes("How many it refused today could not be read."));
  const none = { settings: { overlay: { dailyCap: 40 } } };
  assert.ok(!said(systemAll, snapshot({ ...none, softHoldToday: { count: 0, floor: false } })).includes("soft hold"), "none set and none refused: no line");
  assert.ok(said(systemAll, snapshot({ ...none, softHoldToday: { count: 1, floor: false } })).includes("The soft hold refused 1 today"));
});

test("Limits with each read behind it failed: said in its own words, never the empty sentence, never the reader's message", () => {
  const none = snapshot({ settings: { overlay: {} }, dollars: { rows: [] }, softHoldToday: null });
  assert.ok(draw(systemAll, none).includes(CAPS_EMPTY_TEXT) && !draw(systemAll, none).includes("could not be read"));
  const lost = said(systemAll, snapshot({ settings: { overlay: {} }, dollars: { rows: [], unreachable: "connect build3.lan" } }));
  assert.ok(lost.includes("The dollar counters could not be read.") && !lost.includes("build3.lan") && !lost.includes(CAPS_EMPTY_TEXT));
  // A counter nobody read: its limit stands, and says not known, never a 0.
  const count = draw(systemAll, snapshot({ settings: { overlay: { dailyCap: 40 } }, dollars: { rows: [] }, budget: null }));
  assert.deepEqual(limitsOf(count).get("Jobs today everything"), { value: "not known / 40", tone: "idle", hold: false });
  assert.ok(text(count).includes("The job or token counters could not be read"));
  const dollar = draw(systemAll, snapshot({ dollars: { rows: [{ ledger: "deployment", name: null, window: "day", capMicros: 25_000_000, counterMicros: null, full: false }] } }));
  assert.deepEqual(limitsOf(dollar).get("Paid today everything"), { value: "not known / $25.00", tone: "idle", hold: false });
  assert.ok(text(dollar).includes("The dollar counters could not be read."));
  for (const [settings, word] of [[{ path: "/srv/pi/settings.json", invalid: "dailyCap: must be a positive integer" }, "The settings overlay does not load, so its caps are not drawn."], [{ path: "/srv/pi/settings.json", invalid: "settings file unreadable (EACCES)" }, "The settings overlay could not be read, so its caps are not drawn."], [null, "The settings overlay could not be read, so its caps are not drawn."], [{ invalid: "x", overlay: { dailyCap: 40, softHoldPct: 80 } }, "The settings overlay does not load, so its caps are not drawn."]]) {
    const out = draw(systemAll, snapshot({ settings }));
    assert.ok(text(out).includes(word) && !out.includes(CAPS_EMPTY_TEXT) && !out.includes("Jobs today") && !out.includes("must be a positive") && !out.includes("/srv/pi") && limitsOf(out).has("Paid today everything"), JSON.stringify(settings));
  }
  for (const render of [systemLimits, systemAll]) {
    assert.ok(said(render, snapshot({ scopedLimits: { limits: [], unreadable: "EACCES" } })).includes(SYSTEM_WORDS.scopedUnread));
    assert.ok(said(render, snapshot({ scopedLimits: { limits: [], invalid: "bad" } })).includes(SYSTEM_WORDS.scopedInvalid));
    assert.ok(said(render, snapshot({ dollars: { rows: [], unreachable: "x" } })).includes("The dollar counters could not be read."));
  }
});

// ---- the kill switch -------------------------------------------------------------------------------------------------------

test("Pause everything: Pause while anything runs, Resume once any of it is paused, both where a queue's state is not known", () => {
  const drawnWith = (over, opts) => `${draw(systemHead, over === null ? null : snapshot(over), opts)}${draw(systemNow, over === null ? null : snapshot(over), opts)}`;
  const forms = (over, opts) => [...drawnWith(over, opts).matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]);
  const q = snapshot().queue;
  assert.deepEqual(forms({}), ["fleet-pause"]);
  assert.deepEqual(forms({ queue: { ...q, pausedState: true } }), ["fleet-resume"]);
  assert.deepEqual(forms({ queue: { ...q, pausedPartial: true } }), ["fleet-pause", "fleet-resume"]);
  const unknown = { queue: { ...q, fleetDegraded: "x" } };
  assert.deepEqual(forms(unknown), ["fleet-pause", "fleet-resume"]);
  assert.ok(said(systemNow, snapshot(unknown)).includes(SYSTEM_WORDS.bothText));
  assert.match(drawnWith({ queue: { ...q, pausedPartial: true } }), /data-action="fleet-resume"[^]*?btn--paid/, "a resume spends again");
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.deepEqual(forms({ queue: { ...q, pausedPartial: true } }, opts), []);
  // With nothing read the switch stays, for an operator who can write alone.
  assert.deepEqual(forms(null), ["fleet-pause", "fleet-resume"]);
  assert.ok(!drawnWith(null, { role: "viewer" }).includes("data-action"));
});

test("The rest of it: a line each to what is one press away, the subscriptions for an operator alone", () => {
  const lines = (opts) => [...draw(systemRest, snapshot(), opts).matchAll(/<a href="([^"]+)"[^>]*>(?:(?!<\/a>)[^])*?<b>([^<]+)/g)].map((m) => [m[1], m[2]]);
  const all = lines({});
  assert.deepEqual(all.map(([, title]) => title), [SYSTEM_WORDS.health, SYSTEM_WORDS.queues, "Locks", "Kept sandboxes", "Network", "Subscriptions"]);
  assert.deepEqual(all.slice(0, 2).map(([href]) => href), ["#p-wsc-health", "#p-wsc-queues"]);
  assert.ok(!lines({ role: "viewer" }).some(([, title]) => title === "Subscriptions"));
});

test("the live pill: each read only System stands on that failed marks its page Not live, where the page says so, and no other page", () => {
  const settings = snapshot().settings;
  for (const [what, over, says] of [
    ["the always-on automations", { residents: { unreadable: "ECONNREFUSED", rows: [] } }, /Not read: /],
    ["the pause windows", { pauseWindows: { unreadable: "EACCES" } }, SYSTEM_WORDS.pausesUnread],
    ["the scoped limits", { scopedLimits: { unreadable: "EACCES" } }, SYSTEM_WORDS.scopedUnread],
    ["the dollar ledgers", { dollars: { unreachable: "ECONNREFUSED" } }, /could not be read/],
    ["the soft hold's refusals", { settings: { ...settings, overlay: { ...settings.overlay, softHoldPct: 80 } }, softHoldToday: null }, "How many it refused today could not be read."],
  ]) {
    const snap = snapshot(over);
    assert.equal(dataUnread({ page: "system", snapshot: snap }), true, `${what}: Not live`);
    const words = PANELS.map((render) => said(render, snap)).join(" ");
    assert.ok(typeof says === "string" ? words.includes(says) : says.test(words), `${what}: said`);
  }
  assert.equal(dataUnread({ page: "system", snapshot: snapshot() }), false, "the control: read whole, Live");
  // A file that was read and does not load is an answer, and a soft hold nobody set has no count to miss.
  assert.equal(dataUnread({ page: "system", snapshot: snapshot({ pauseWindows: { invalid: "not JSON" }, settings: { ...settings, overlay: { ...settings.overlay, softHoldPct: undefined } }, softHoldToday: null }) }), false);
  assert.equal(dataUnread({ page: "fleet", snapshot: snapshot({ pauseWindows: { unreadable: "EACCES" } }) }), false, "Fleet draws no pause window");
});

test("the live swap: an open fold with buttons holds nothing back, takes the new markup and stays open; a fold that is not marked still holds its panel", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const golden = readFileSync(new URL("./fixtures/console/system.operator.html", import.meta.url), "utf8");
  const swapOver = (page) => {
    const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/system" });
    const foldOf = () => w.document.getElementById("p-wsc-queues").querySelector("details.wf-fold");
    assert.ok(foldOf().querySelector("form[data-action]"), "its buttons are in the fold");
    foldOf().setAttribute("open", "");
    w.streams[0].emit("open");
    w.streams[0].emit("panel", { id: "p-wsc-queues", html: String(systemQueues(viewOf(snapshot()))).replace("<h2>In line", "<h2>Swapped, in line") });
    return { swapped: w.document.getElementById("p-wsc-queues").textContent.includes("Swapped, in line"), open: foldOf().hasAttribute("open") };
  };
  assert.deepEqual(swapOver(golden), { swapped: true, open: true });
  assert.deepEqual(swapOver(golden.replaceAll(" data-live-fold", "")), { swapped: false, open: true });
});
