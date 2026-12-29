import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ACTIVE_PARTIAL_TEXT, ACTIVE_UNREAD_TEXT, JOBS_WORDS, QUEUES_UNREAD_TEXT, SUPERSEDED_ROW_TEXT, failedWhy } from "../src/console/panels/jobs.mjs";
import * as jobs from "../src/console/panels/jobs.mjs";
import { hostLook } from "../src/console/panels/host.mjs";
import * as fleet from "../src/console/panels/fleet.mjs";
import * as venues from "../src/console/panels/venues.mjs";
import { PAGES, loadPageData, pagePanels, pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { hostBackendsField, parseHostBackends } from "@edgehero/pi-dispatch/backends";
import { venuesView } from "../src/read-model.mjs";
import { html, page as pageHtml } from "../src/console/html.mjs";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { shellHtml } from "../src/console/shell.mjs";
import { drawAsks } from "./helpers/fleet-goldens.mjs";
import { Event, parseDocument, runConsoleScript, trapGlobalFetch } from "./helpers/script-dom.mjs";

// Issue #1361: Fleet's four pages, Machines, Jobs, Locks and Venues. What the one old page and a venue's own page did is held here too,
// at the place it moved to. Locks has its own file (console-locks.test.mjs).

const NOW = Date.parse("2026-12-08T12:00:00Z");
const MIN = 60_000;
const machine = (name, over = {}) => ({
  name, concurrency: "3", staleMs: 1000, ttlAgeMs: 1000, jobs: [], jobsMore: 0, routes: true, version: "9.9.9", capsSeen: true, caps: ["l:linux"],
  consumerHealth: { state: "healthy", rows: [] }, budgetMemMiB: "24576", usedMemMiB: "8192", budgetCpuCenti: "1200", usedCpuCenti: "400",
  backends: { blessed: ["local", "podman"], default: "podman", floor: {} }, ...over,
});
const base = (over = {}) => ({
  queue: { workers: 1, pausedState: false, pausedPartial: false, counts: { waiting: 3, active: 1, delayed: 2, failed: 1 } },
  queueCounts: [{ queue: "pi-jobs", paused: false, counts: { waiting: 1, active: 1, delayed: 1, failed: 0 } }, { queue: "pi-jobs@build3", paused: false, counts: { waiting: 2, active: 0, delayed: 1, failed: 1 } }],
  active: [], held: { rows: [] }, failed: { rows: [] }, waiting: { rows: [] }, schedulers: [],
  hostBudgets: [machine("build3")], hostsReadAt: NOW,
  doctor: { hosts: [{ name: "build3", ageMs: 1000, every: 24, counts: { fail: 0, warn: 0, ok: 9 }, checks: [] }] }, ...over,
});
const view = (snapshot = base(), role = "operator", extra = {}) => ({ now: NOW, role, readOnly: false, query: {}, data: { snapshot }, ...extra });
const draw = (fn, v) => String(fn(v) ?? "").replace(/\s+/g, " ").replace(/> </g, "><");
const text = (markup) => parseDocument(`<html><body>${markup}</body></html>`).body.textContent.replace(/\s+/g, " ").trim();
const say = (fn, v) => text(draw(fn, v));
// The acts a page offers: each form's own, and those of a form whose buttons each name theirs.
const actions = (markup) => [...markup.matchAll(/<form[^>]*data-action="([a-z-]+)"[^>]*>(.*?)<\/form>/g)].flatMap((m) => { const named = [...m[2].matchAll(/<button[^>]*data-action-is="([a-z-]+)"/g)].map((b) => b[1]); return named.length > 0 ? named : [m[1]]; });

// ---- the pages ------------------------------------------------------------------------------------------------------------------

test("Fleet's pages: their addresses, which are live, and queries that are closed and round trip without echoing what they refuse", () => {
  assert.deepEqual(["fleet", "jobs", "locks", "network", "venues"].map((name) => [PAGES[name].path, PAGES[name].live === true]), [["/fleet", true], ["/fleet/jobs", true], ["/fleet/locks", false], ["/fleet/network", false], ["/fleet/venues", false]]);
  for (const [page, query] of [["fleet", { label: "gpu", venue: "podman", state: "held", version: "5.8.1" }], ["venues", { name: "openshell-bind" }], ["locks", { lock: "deploy" }]]) {
    const parsed = parsePageQuery(page, new URLSearchParams(query));
    assert.deepEqual(parsed.query, query, page);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(pageQueryString(page, parsed.query))), query, page);
  }
  for (const [page, query] of [["fleet", "state=canary-secret"], ["fleet", "label=%3Ccanary-secret%3E"], ["fleet", "venue=%3Ccanary-secret%3E"], ["fleet", "version=%3Ccanary-secret%3E"], ["fleet", "label=a&label=b"], ["venues", "name=canary-secret"], ["locks", "lock=%3Ccanary-secret%3E"], ["jobs", "canary-secret=1"]]) {
    const { refusal } = parsePageQuery(page, new URLSearchParams(query));
    assert.ok(refusal, `${page}?${query}`);
    assert.ok(!refusal.includes("canary-secret"), refusal);
  }
});

test("Fleet and Jobs read the waiting jobs and the kill switch's plan on every load, and carry no connection credentials", async () => {
  for (const page of ["fleet", "jobs"]) {
    let plans = 0;
    const reads = [];
    const deps = { now: () => NOW, fleet: { snapshot: async (opts) => { reads.push(opts); return {}; } }, killSwitchPlan: () => { plans += 1; return { urls: ["redis://user:secret@host/0"], context: { password: "secret" }, disagreement: "Two Valkeys", refused: "Resume neither", resumeCommand: "pi-dispatch resume --valkey-url 'redis://host/0'" }; } };
    const data = await loadPageData(page, {}, deps);
    await loadPageData(page, {}, deps);
    assert.deepEqual(reads.map((r) => r.waiting), [true, true], page);
    assert.equal(plans, 2, page);
    assert.equal(data.killSwitch.refused, "Resume neither");
    assert.ok(!JSON.stringify(data).includes("secret"), page);
  }
});

test("a viewer, an agent's reader and a read-only console get no form on any of the pages, in every state of the machines", async () => {
  const rows = base({
    active: [{ jobId: "gh-1", host: "build3" }], held: { rows: [{ jobId: "gh-2", waitedMs: MIN, answers: [{ profile: "ci-green", answer: "hold" }] }] },
    waiting: { rows: [{ jobId: "gh-2", queue: "pi-jobs", why: "wait-hold", bucket: "check", attemptsMade: 0, stalled: 0 }, { jobId: "gh-3", queue: "pi-jobs", why: "deferred-start", bucket: "check", attemptsMade: 0, stalled: 0 }] },
    failed: { rows: [{ jobId: "gh-4", queue: "pi-jobs", hasRecord: true, failedReason: "PRIVATE" }] },
    hostBudgets: [machine("build3", { staleMs: 9 * MIN, ttlAgeMs: 9 * MIN }), machine("mini1", { routes: false })],
  });
  const seen = { fleet: 0, jobs: 0 };
  for (const [role, readOnly] of [["viewer", false], ["operator", true], ["operator", false]]) {
    for (const page of ["fleet", "jobs", "venues"]) {
      const panels = await pagePanels(page, { query: {}, session: { role }, data: { now: NOW, snapshot: rows, setupGranted: true }, readOnly });
      const all = panels.map((p) => p.html).join("");
      if (role === "operator" && !readOnly) { if (page in seen) seen[page] = actions(all).length; continue; }
      assert.deepEqual(actions(all), [], `${page}, ${role}${readOnly ? ", read-only" : ""}`);
      if (role === "viewer") for (const secret of ["ci-green", "PRIVATE"]) assert.ok(!all.includes(secret), `${page}: a viewer reads no ${secret}`);
    }
  }
  assert.ok(seen.fleet > 2 && seen.jobs > 5, "an operator does get them");
});

// ---- Machines -------------------------------------------------------------------------------------------------------------------

const cardOf = (v, name) => { const out = draw(fleet.fleetMachines, v); return out.split('<section class="wf-card mc">').find((part) => part.includes(`>${name}</a></h2>`)) ?? ""; };
/** What the machine's own page says of its problems: Fleet names each, and its page tells it in full. */
const told = (v, name) => say(hostLook, { ...v, query: { ...v.query, name } });
const kinds = (v, h) => fleet.machineProblems(v, h).map((p) => p.kind);

test("a machine's card: each slot with the job in it, memory, CPU, labels, version and venues", () => {
  const s = base({ hostBudgets: [machine("build3", { jobs: [{ id: "gh-1" }, { id: "gh-2", o: true }] })], active: [{ jobId: "gh-1", host: "build3", queue: "pi-jobs@build3", target: "acme/web#1", startedAt: NOW - 5 * MIN }], waiting: { rows: [{ jobId: "gh-3", queue: "pi-jobs@build3" }, { jobId: "gh-4", queue: "pi-jobs", host: "build3" }, { jobId: "gh-5", queue: "pi-jobs" }] } });
  const card = cardOf(view(s), "build3");
  assert.equal((card.match(/mslot__s--run/g) ?? []).length, 1);
  assert.equal((card.match(/mslot__s--held/g) ?? []).length, 1);
  assert.equal((card.match(/mslot__s--free/g) ?? []).length, 1);
  const words = text(card);
  for (const piece of ["5macme/web#1", "A job that ended", "Room for one job", "Memory8 / 24 GiB", "CPU4 / 12 cores", "linux", "9.9.9"]) assert.ok(words.includes(piece), `${piece} in ${words}`);
  assert.match(card, /href="\/fleet\/venues\?name=podman"/);
  assert.match(card, /href="\/fleet\/host\?name=build3"/);
});

test("free slots are never counted where the machine's jobs, its slots or its beat are not known", () => {
  for (const over of [{ concurrency: null }, { jobsMore: 3 }, { jobsMore: null }, { jobsUnreadable: true }, { jobs: null }, { ttlAgeMs: 9 * MIN, staleMs: 9 * MIN }]) {
    const card = cardOf(view(base({ hostBudgets: [machine("build3", over)] })), "build3");
    assert.match(text(card), /slots not published|Running jobs unreadable|Not beating|Not every job on it is listed/, JSON.stringify(over));
    assert.ok(card !== "" && !card.includes("mslot__s--free"), JSON.stringify(over));
  }
  const unpublished = cardOf(view(base({ hostBudgets: [machine("build3", { usedMemMiB: "" })] })), "build3");
  assert.ok(text(unpublished).includes("Memory: its use was not read, of 24 GiB"), "a figure nobody read is never 0");
});

test("one problem leads each machine, in the card's order, with its one action; the rest are named beside it", () => {
  const hold = { cause: "disk", volumes: ["docker"], text: "docker's own disk has 3% free" };
  const doctor = (over) => ({ hosts: [{ name: "build3", ageMs: 1000, every: 24, counts: { fail: 0, warn: 0, ok: 9 }, checks: [], ...over }] });
  const failing = doctor({ counts: { fail: 1, warn: 0, ok: 8 }, checks: [{ id: "docker.1", level: "fail", label: "The image is missing", fix: "Pull the image" }] });
  const paused = [{ queue: "pi-jobs", paused: false, counts: {} }, { queue: "pi-jobs@build3", paused: true, counts: {} }];
  // Everything at once: the order is the list's.
  const all = machine("build3", { consumerHealth: { state: "failed", rows: [], hold }, staleMs: 9 * MIN, ttlAgeMs: 9 * MIN, jobs: [{ id: "gh-1", o: true }], routes: false, restartNeeded: ["PI_CONCURRENCY"], version: "0.0.1" });
  const s = base({ hostBudgets: [all], queueCounts: paused, doctor: failing });
  const got = kinds(view(s), all);
  const order = ["stopped", "late", "hold", "doctor", "upgrade", "restart", "paused", "orphan", "name", "doctor-old"];
  assert.deepEqual(got, order.filter((k) => got.includes(k)), "the worst first");
  for (const k of ["stopped", "late", "hold", "doctor", "paused", "orphan", "name"]) assert.ok(got.includes(k), k);
  // Each alone, and its one action.
  const one = (over, more = {}) => { const h = machine("build3", over); return { v: view(base({ hostBudgets: [h], ...more })), h }; };
  const lead = ({ v, h }) => { const card = cardOf(v, "build3"); return [fleet.machineProblems(v, h)[0]?.kind, text(card), actions(card), card, told(v, "build3")]; };
  let [kind, words, forms, card, page] = lead(one({ consumerHealth: { state: "failed", rows: [] } }));
  assert.equal(kind, "stopped"); assert.match(words, /Its worker stopped taking jobs/); assert.match(card, /href="\/fleet\/host\?name=build3#p-whc-look"/);
  [kind, words, forms] = lead(one({ staleMs: 9 * MIN, ttlAgeMs: 9 * MIN }));
  assert.equal(kind, "late"); assert.match(words, /beat/i); assert.deepEqual(forms, ["queue-pause"]);
  [kind, words, forms] = lead(one({ jobs: [{ id: "gh-1", o: true }] }));
  assert.equal(kind, "orphan"); assert.match(words, /1 slot held by a job that ended/); assert.deepEqual(forms, []);
  [kind, words, forms] = lead(one({}, { queueCounts: paused }));
  assert.equal(kind, "paused"); assert.deepEqual(forms, ["queue-resume"]);
  [kind, words, , card, page] = lead(one({}, { doctor: failing }));
  assert.equal(kind, "doctor"); assert.match(words, /The image is missing/); assert.match(page, /Pull the image/); assert.match(card, /#p-whc-doctor/);
  [kind, words] = lead(one({}, { doctor: { hosts: [] } }));
  assert.equal(kind, "doctor-old"); assert.match(words, /Doctor has not run/);
  [kind, words] = lead(one({}, { doctor: doctor({ ageMs: 72 * 60 * MIN }) }));
  assert.equal(kind, "doctor-old"); assert.match(words, /Doctor's result is old/);
  [kind, words] = lead(one({}, { doctor: { hosts: [{ name: "build3", unreadable: true }] } }));
  assert.match(words, /Doctor's result cannot be read/);
  [kind] = lead(one({}));
  assert.equal(kind, undefined, "a machine with nothing wrong");
  assert.match(text(cardOf(view(), "build3")), /build3 ?Healthy/);
  // Doctor that could not be read says that, and is no "has not run".
  const unread = one({}, { doctor: { unreachable: true } });
  assert.deepEqual(kinds(unread.v, unread.h), []);
  assert.ok(say(fleet.fleetMachines, unread.v).includes(fleet.FLEET_WORDS.doctorUnread));
});

test("doctor's words, a disk's name and the settings that changed are an operator's; a viewer reads that something fails", () => {
  const h = machine("build3", { consumerHealth: { state: "held", rows: [], hold: { cause: "disk", text: "docker's own disk at /srv/canary has 3% free" } }, restartNeeded: ["PI_CANARY"] });
  const s = base({ hostBudgets: [h], doctor: { hosts: [{ name: "build3", ageMs: 1000, every: 24, counts: { fail: 1, warn: 0, ok: 0 }, checks: [{ id: "a.1", level: "fail", label: "canary label", fix: "canary fix" }] }] } });
  for (const role of ["operator", "viewer"]) {
    const words = text(cardOf(view(s, role), "build3"));
    assert.match(words, /Takes no new job: its disk is nearly full/, role);
    const page = told(view(s, role), "build3");
    assert.match(page, /Running jobs finish\./, role);
    assert.equal(/canary/.test(`${words} ${page}`), role === "operator", role);
    // The settings lead only where nothing worse does.
    const changed = view(base({ hostBudgets: [machine("build3", { restartNeeded: ["PI_CANARY"] })] }), role);
    assert.ok(!text(cardOf(changed, "build3")).includes("PI_CANARY"), role);
    const older = told(changed, "build3");
    assert.match(older, role === "operator" ? /Its \.env changed since its worker started: PI_CANARY\./ : /Its settings changed since its worker started\./, role);
    assert.equal(older.includes("PI_CANARY"), role === "operator", role);
  }
});

test("a machine held by its disk guard is held, never paused by a person (#1422), and a fleet of them all is not called running", () => {
  const hold = { cause: "disk", text: "docker's own disk has 3% free" };
  const held = machine("build3", { consumerHealth: { state: "held", rows: [], hold } });
  let s = base({ hostBudgets: [held, machine("mini1")] });
  assert.match(text(cardOf(view(s), "build3")), /Takes no new job: its disk is nearly full/);
  const words = told(view(s), "build3");
  assert.match(words, /Docker's own disk has 3% free\./);
  assert.match(words, /Jobs start again once a look at its disk finds room\./);
  assert.match(words, /No person paused it\./);
  assert.deepEqual(actions(cardOf(view(s), "build3")), [], "and there is nothing to resume");
  assert.equal(fleet.machineState(view(s), held), "held");
  assert.equal(jobs.pauseState(s).title, "Running: nothing is paused", "the other machine starts jobs");
  s = base({ hostBudgets: [held] });
  assert.equal(jobs.pauseState(s).title, "No machine starts a new job: their disks are nearly full");
  s.queue.fleetDegraded = "registry unreadable";
  assert.doesNotMatch(jobs.pauseState(s).title, /No machine starts/, "one that was not read may start jobs");
});

test("a machine with no name of its own: said on its card, still healthy, and named from here on the console's own machine alone (host-name)", () => {
  const h = machine("build3", { routes: false });
  const s = base({ hostBudgets: [h, machine("mini1", { routes: false })], doctorSelf: "build3" });
  const drawn = (granted, name) => cardOf({ ...view(s), data: { snapshot: s, setupGranted: granted } }, name);
  assert.ok(text(drawn(true, "build3")).includes(fleet.FLEET_WORDS.shared));
  assert.match(told(view(s), "build3"), /no job is sent to it by name or by label/);
  assert.equal(fleet.machineState(view(s), h), "healthy", "and it needs no fix");
  assert.deepEqual(actions(drawn(true, "build3")), ["host-name"]);
  assert.deepEqual(actions(drawn(false, "build3")), [], "not without the setup grant");
  assert.deepEqual(actions(drawn(true, "mini1")), [], "not another machine's");
});

test("a machine whose row was not read is as it was last seen: no slot, state or problem is judged of it", () => {
  const h = machine("build3", { staleMs: 9 * MIN, ttlAgeMs: 9 * MIN });
  const s = base({ hostBudgets: [h, machine("mini1")] });
  s.queue.fleetDegraded = "registry unreadable";
  const v = view(s);
  assert.equal(fleet.machineState(v, h), null);
  const words = text(cardOf(v, "build3"));
  assert.ok(words.includes(fleet.FLEET_WORDS.asLastSeen) && !/Room for one job|Healthy/.test(words), words);
  assert.doesNotMatch(words, /Late|last beat/);
  assert.match(say(fleet.fleetState, v), /The machines could not be read/);
});

test("a registry nobody read, an empty one, and one read in part that gave no row are three things", () => {
  const unread = base({ hostBudgets: [], hostsReadAt: null });
  unread.queue.fleetDegraded = "registry unreadable";
  assert.doesNotMatch(say(fleet.fleetMachines, view(unread)), /No machine is registered/);
  assert.match(say(fleet.fleetMachines, view(base({ hostBudgets: [] }))), /No machine is registered/);
  const kept = base({ hostBudgets: [] });
  kept.queue.fleetDegraded = "registry unreadable";
  assert.ok(say(fleet.fleetMachines, view(kept)).includes(fleet.HOSTS_LAST_EMPTY_TEXT));
  assert.match(say(fleet.fleetMachines, view(null)), /Valkey could not be read/);
});

test("the four filters narrow the machines, together, and never what waits; a choice no machine has says so and clears", () => {
  const s = base({
    hostBudgets: [machine("build3", { caps: ["l:gpu", "l:linux"], version: "5.8.1" }), machine("mini1", { caps: ["l:mac", "w:ci"], staleMs: 9 * MIN, ttlAgeMs: 9 * MIN, backends: { blessed: ["local"], default: "local" } })],
    waiting: { rows: [{ jobId: "gh-w", queue: "pi-jobs@mini1", why: "paused", bucket: "pause", attemptsMade: 0, stalled: 0 }] },
  });
  const names = (query) => [...draw(fleet.fleetMachines, { ...view(s), query }).matchAll(/<h2><a href="\/fleet\/host\?name=([a-z0-9]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names({}), ["build3", "mini1"]);
  assert.deepEqual(names({ label: "gpu" }), ["build3"]);
  assert.deepEqual(names({ venue: "local" }), ["build3", "mini1"]);
  assert.deepEqual(names({ venue: "podman" }), ["build3"]);
  assert.deepEqual(names({ state: "late" }), ["mini1"]);
  assert.deepEqual(names({ version: "5.8.1" }), ["build3"]);
  assert.deepEqual(names({ label: "mac", state: "healthy" }), []);
  const none = draw(fleet.fleetMachines, { ...view(s), query: { label: "gone" } });
  assert.match(text(none), /None matches/); assert.match(none, /href="\/fleet">Clear/);
  assert.match(draw(fleet.fleetLine, { ...view(s), query: { label: "gpu" } }), /gh-w/, "a filter never hides a waiting job");
  const form = draw(fleet.fleetFilter, { ...view(s), query: { label: "gone", state: "late" } });
  assert.match(form, /method="get" action="\/fleet"/);
  assert.deepEqual([...form.matchAll(/<select[^>]* name="([a-z]+)"/g)].map((m) => m[1]), ["label", "venue", "state", "version"]);
  assert.match(form, /<option value="gone" selected>/, "a choice no machine holds any more stays chosen");
  assert.ok(!form.includes(">w:ci<") && !form.includes(">ci<"), "a wait check is no label");
});

test("an automation that asks for labels no machine has is in the line with why (host-requirement-unmet), and nothing is guessed where a machine publishes none", () => {
  const triggers = (requires, over = {}) => ({ triggers: [{ index: 2, name: "Train the model", type: "cron", id: "train", project: "web", requires, ...over }] });
  const s = (requires, over, hosts = [machine("build3", { caps: ["l:linux"] }), machine("mini1", { caps: ["l:gpu"] })]) => base({ triggers: triggers(requires, over), hostBudgets: hosts });
  const line = (snap) => say(fleet.fleetLine, view(snap));
  assert.match(line(s(["tpu"])), /Train the model.*No machine can run it: it asks for the label tpu/);
  assert.match(line(s(["gpu", "linux"])), /No machine can run it: it asks for the labels gpu and linux/, "each is somewhere, never on one machine");
  for (const quiet of [s(["gpu"]), s([]), s(["tpu"], { off: true })]) assert.doesNotMatch(line(quiet), /No machine can run it/);
  assert.doesNotMatch(line(s(["tpu"], {}, [machine("build3"), machine("old", { capsSeen: false, caps: [] })])), /No machine can run it/, "an older worker may hold it");
  const part = s(["tpu"]);
  part.queue.fleetDegraded = "registry unreadable";
  assert.doesNotMatch(line(part), /No machine can run it/, "a machine not read may hold it");
});

test("the line: the first jobs with why and one button, every job one press away, a cap that says how many more are on Jobs, a floor over a cut read, never a zero for a failed one", () => {
  const row = (i, over = {}) => ({ jobId: `gh-${i}`, queue: "pi-jobs", state: "delayed", known: true, why: "deferred-start", bucket: "check", attemptsMade: 0, stalled: 0, ...over });
  const s = base({ waiting: { rows: Array.from({ length: fleet.LINE_MAX + 3 }, (_, i) => row(i)) } });
  const page = draw(fleet.fleetLine, view(s));
  const rows = page.split("<li").slice(1);
  assert.equal(rows.length, 4);
  for (const li of rows) assert.deepEqual(actions(li), ["start-now"], "one button a line");
  assert.match(page, new RegExp(`href="#p-wfc-all">${fleet.LINE_MAX + 3 - 4} more<`));
  const out = draw(fleet.fleetAll, view(s));
  assert.equal((out.match(/data-action="cancel-queued"/g) ?? []).length, fleet.LINE_MAX);
  assert.ok(actions(out).includes("start-now"), "a dated job starts from here");
  assert.match(text(out), /3 more on Jobs/); assert.match(out, /href="\/fleet\/jobs#p-wjc-hall"/);
  assert.match(say(fleet.fleetLine, view(base({ waiting: { rows: [], truncated: true } }))), /None was read/);
  assert.match(say(fleet.fleetLine, view(base()))
    , /Nothing waits/);
  const failed = say(fleet.fleetLine, view(base({ waiting: { unreachable: true } })));
  assert.match(failed, /could not be read/); assert.doesNotMatch(failed, /Nothing waits/);
});

// ---- Jobs ----------------------------------------------------------------------------------------------------------------------

test("part paused names the queues that are off, and offers both switches; all paused offers Resume alone, none Pause alone", () => {
  const s = base();
  s.queueCounts[1].paused = true;
  s.queue.pausedPartial = true;
  assert.equal(jobs.pauseState(s).title, "Part paused: 1 of 2 queues are paused");
  assert.match(say(jobs.jobsState, view(s)), /Starts nothing new: pi-jobs@build3\./);
  assert.deepEqual(actions(draw(jobs.jobsHead, view(s))), ["fleet-resume", "fleet-pause"]);
  assert.match(say(jobs.jobsPause, view(s)), /2 jobs in paused queues/);
  s.queueCounts[0].paused = true; s.queue.pausedState = true; s.queue.pausedPartial = false;
  assert.deepEqual(actions(draw(jobs.jobsHead, view(s))), ["fleet-resume"]);
  assert.deepEqual(actions(draw(jobs.jobsHead, view())), ["fleet-pause"]);
  assert.deepEqual(actions(draw(jobs.fleetHead, view())), ["fleet-pause"], "Machines has the same two");
  assert.equal(draw(jobs.jobsState, view()), "", "nothing is said where nothing is paused");
});

test("the head's switch opens its preview in the page, after the line under the tabs", () => {
  assert.match(draw(jobs.jobsHead, view()), /data-slot-to="p-wjc-state"/);
  assert.match(draw(jobs.fleetHead, view()), /data-slot-to="p-wfc-state"/);
});

test("two Valkeys: said without a preview on both pages; the deployment's own resume and its command are an operator's", () => {
  for (const role of ["viewer", "operator"]) {
    const v = view(base(), role);
    v.data.killSwitch = { disagreement: "The deployment and console read different Valkeys.", resumeArgv: ["pi-dispatch", "resume", "--valkey-url", "redis://deployment:6379"], deploymentShown: "redis://deployment:6379" };
    for (const fn of [jobs.jobsPause, fleet.fleetState]) {
      const out = draw(fn, v);
      assert.match(text(out), /Two Valkeys.*A pause reaches both; a resume neither until they agree/);
      assert.equal(out.includes("redis://"), role === "operator", role);
      assert.equal(out.includes('data-action="fleet-resume-deployment"'), role === "operator", role);
    }
  }
});

test("running jobs: task, machine and how far; a job that stopped and still holds a slot is not running, and is freed on its machine's page", () => {
  const s = base({
    active: [{ jobId: "gh-1", project: "web", host: "build3", startedAt: NOW - 5 * MIN, progress: null }, { jobId: "gh-2", startedAt: NOW - MIN, progress: { turn: 3, phase: { count: 2, index: 1 } } }, { jobId: "gh-3", progress: { absent: true } }],
    hostBudgets: [machine("build3", { jobs: [{ id: "gh-1" }, { id: "gh-orphan", o: true, p: "web", s: NOW - MIN }] })],
  });
  const out = draw(jobs.jobsActive, view(s));
  const words = text(out);
  assert.match(words, /gh-1 ?web ?build3 ?5m/); assert.match(words, /turn 3/);
  assert.equal((words.match(/reports no progress/g) ?? []).length, 2);
  assert.match(words, /gh-orphan.*still holds a slot/);
  assert.match(out, /href="\/fleet\/host\?name=build3#p-whc-list"/);
  assert.equal(actions(out).filter((a) => a === "cancel-active").length, 3, "the leftover has no Cancel");
  assert.match(words, /build3 runs 1 job where it could run 3/);
  assert.match(words, /3, and 1 slot held by a job that ended/);
});

test("running jobs that were not read are not known; a list read in part is a floor; a read, empty one is nothing", () => {
  const all = say(jobs.jobsActive, view(base({ activeUnreachable: true })));
  assert.ok(all.includes(ACTIVE_UNREAD_TEXT) && !all.includes("Nothing is running"), all);
  const part = say(jobs.jobsActive, view(base({ activeUnreachable: true, active: [{ jobId: "gh-1" }] })));
  assert.ok(part.includes("at least 1") && part.includes(ACTIVE_PARTIAL_TEXT), part);
  assert.match(say(jobs.jobsActive, view()), /Nothing is running\./);
});

test("queues: each one's counts and its own Pause or Resume; one Valkey answered with an error is a row that says so and offers nothing", () => {
  const s = base();
  s.queueCounts[1].paused = true;
  s.queueErrors = { "pi-jobs@mini1": "WRONGTYPE" };
  const out = draw(jobs.jobsQueues, view(s));
  assert.deepEqual(actions(out), ["queue-pause", "queue-resume"]);
  assert.match(text(out), /pi-jobs@mini1 ?Not read: Valkey answered WRONGTYPE\. ?Not known ?not read ?not read/);
  assert.match(text(out), /1 of 3 paused, 1 not read/);
  // How many each queue holds: a whole list counts, one cut at its bound was read and only the count is not known, a failed one was not read.
  const heldCell = (held) => /shared by 1 machine ?Running ?Pause ?1 ?1 ?1 ?(not known|not read|[0-9]) ?0/.exec(say(jobs.jobsQueues, view(base({ held }))))?.[1];
  assert.deepEqual([{ rows: [] }, { rows: [], more: 3 }, { rows: [], truncated: true }, { unreachable: true }].map(heldCell), ["0", "not known", "not known", "not read"]);
  const unread = base({ hostBudgets: [], hostsReadAt: null });
  unread.queue.fleetDegraded = "registry unreadable";
  assert.ok(say(jobs.jobsQueues, view(unread)).includes(QUEUES_UNREAD_TEXT));
});

test("held jobs: longest first, each with its conditions, its checks against the deployment's bound and its own levers; a check's name is an operator's", () => {
  const s = base({ waitMaxChecks: 12, waitMaxMs: 3_600_000, waitMaxFaults: 3 });
  s.held.rows = [
    { jobId: "gh-short", waitedMs: 1000, checks: 2, after: NOW + 10_000, answers: [{ profile: "ci-green", answer: "fault", at: NOW - 1000 }] },
    { jobId: "gh-long", waitedMs: 20_000, checks: 4, after: NOW - 1000, answers: [{ profile: "ci-green", answer: "go", at: NOW - 1000 }, { profile: "policy", answer: "refuse" }, { profile: "review", answer: "unclear" }, { profile: "tests", answer: "hold" }] },
  ];
  s.waiting.rows = s.held.rows.map((r) => ({ jobId: r.jobId, queue: "pi-jobs", state: "delayed", known: true, why: "wait-hold", bucket: "check", attemptsMade: 0, stalled: 0 }));
  const out = draw(jobs.jobsHeld, view(s));
  const words = text(out);
  assert.ok(words.indexOf("gh-long") < words.indexOf("gh-short"));
  assert.match(words, /4 of 12/); assert.match(words, /in 10s/);
  for (const answer of ["met", "refused", "unclear", "not yet", "could not tell"]) assert.ok(words.includes(answer), answer);
  assert.match(out, /ci-green/);
  assert.equal(actions(out).filter((a) => a === "held-change").length, 2, "each can be changed");
  assert.ok(actions(out).includes("start-now") && actions(out).includes("cancel-all-held"));
  const viewer = draw(jobs.jobsHeld, view(s, "viewer"));
  assert.doesNotMatch(viewer, /ci-green|data-action=/);
  assert.match(viewer, /<b>A check<\/b>/);
});

test("Change when it starts: the job's own time and check stand in it, only checks every machine has are offered, and a label's date is changed at the label", () => {
  const s = base({ hostBudgets: [machine("build3", { caps: ["w:ci", "w:qa"] }), machine("mini1", { caps: ["w:ci"] })] });
  s.held.rows = [{ jobId: "gh-1", waitedMs: MIN, checks: 0, after: NOW + 60 * MIN, answers: [] }];
  s.waiting.rows = [{ jobId: "gh-1", queue: "pi-jobs", why: "wait-after", bucket: "check", attemptsMade: 0, stalled: 0 }];
  const form = (snap) => /<form[^>]*data-action="held-change".*?<\/form>/.exec(draw(jobs.jobsHeld, view(snap)))?.[0] ?? "";
  assert.match(form(s), /value="2026-12-08T13:00:00Z"/);
  assert.match(form(s), /name="queue" value="pi-jobs"/);
  assert.match(form(s), /value="ci"/); assert.doesNotMatch(form(s), /value="qa"/, "one machine without it would end the job");
  s.waiting.rows[0].queue = "pi-jobs@build3";
  assert.match(form(s), /value="qa"/, "its own machine has it");
  s.waiting.rows[0].why = "deferred-start";
  s.held.rows[0].from = "label start-friday";
  assert.equal(form(s), "");
  assert.match(say(jobs.jobsHeld, view(s)), /change the label there/);
  delete s.held.rows[0].from;
  s.waiting.rows[0].why = "lock-busy";
  assert.equal(form(s), "", "a lock is no date and no check");
  // A label's date that has come is behind the job: it waits for its automation's check, which can be changed here.
  s.held.rows[0] = { ...s.held.rows[0], from: "label start-friday", after: NOW - MIN };
  s.waiting.rows[0].why = "wait-hold";
  assert.match(form(s), /name="after" value=""/, "a time that has passed is not one to send back");
  assert.doesNotMatch(say(jobs.jobsHeld, view(s)), /change the label there/);
  // A machine whose worker is too old to say which checks it has is not one that has none.
  s.waiting.rows[0].queue = "pi-jobs";
  s.hostBudgets.push(machine("old1", { caps: [], capsSeen: false }));
  assert.match(form(s), /Which checks its machine has is not known/);
  s.hostBudgets.pop();
  s.hostBudgets[1].caps = [];
  assert.match(form(s), /No check is on every machine that may take it/);
});

/** Jobs' two cards that have fields, in a page run by the console's own script. */
function jobsPage(snapshot) {
  const v = view(snapshot);
  const cards = html`<section id="p-wjc-hall" data-panel>${jobs.jobsHeld(v)}</section><section id="p-wjc-fall" data-panel>${jobs.jobsFailed(v)}</section>`;
  const ctx = { session: { name: "ops", role: "operator" }, readOnly: false, data: { parkedCount: 0, now: NOW }, query: {}, theme: null, flash: null, maxStreams: 4 };
  return runConsoleScript(CONSOLE_SCRIPT, String(pageHtml({ title: "pi-dispatch console: Jobs", name: "jobs", body: shellHtml("jobs", ctx, cards), live: "jobs", query: "" })));
}
const picked = (select, value) => {
  for (const o of select.querySelectorAll("option")) o.liveSelected = o.value === value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
};

test("Change when it starts, through the page's script: an emptied time is sent as none, one left alone says what it showed, and so does a passed one", () => trapGlobalFetch(() => {
  const body = (after, type) => {
    const s = base({ hostBudgets: [machine("build3", { caps: ["w:ci", "w:qa"] })] });
    s.held.rows = [{ jobId: "gh-1", waitedMs: MIN, checks: 0, after, answers: [{ profile: "ci", answer: "hold" }] }];
    s.waiting.rows = [{ jobId: "gh-1", queue: "pi-jobs", why: "wait-hold", bucket: "check", attemptsMade: 0, stalled: 0 }];
    const w = jobsPage(s);
    const form = w.document.querySelector('form[data-action="held-change"]');
    type(w, form);
    w.submit(form);
    return w.fetch.calls.find((c) => c.url === "/api/act/held-change/preview").body;
  };
  const time = (w, form, value) => w.type(form.querySelector('input[name="after"]'), value);
  const shown = "2026-12-08T13:00:00Z";
  const job = { jobId: "gh-1", queue: "pi-jobs" };
  assert.deepEqual(body(NOW + 60 * MIN, (w, form) => time(w, form, "")), { ...job, shown, after: "", check: ":keep" });
  assert.deepEqual(body(NOW + 60 * MIN, (w, form) => picked(form.querySelector("select"), "qa")), { ...job, shown, after: shown, check: "qa" });
  assert.deepEqual(body(NOW - MIN, (w, form) => picked(form.querySelector("select"), "qa")), { ...job, after: "", check: "qa" }, "a passed time is not sent back as one");
}));

test("several failed jobs at once: one row of fields serves both buttons, each asking for its own act with what the row says", () => trapGlobalFetch(async () => {
  const s = base({ failed: { rows: [{ jobId: "gh-f", queue: "pi-jobs", hasRecord: true, attemptsMade: 1, attempts: 1 }] } });
  for (const [label, action] of [["Retry all 1", "retry-all-failed"], ["Remove all 1", "remove-all-failed"]]) {
    const w = jobsPage(s);
    const forms = w.document.querySelectorAll("form.wf-tools__f");
    assert.equal(forms.length, 1);
    const button = forms[0].querySelectorAll("button[type=submit]").find((b) => b.textContent.trim() === label);
    w.type(forms[0].querySelector('input[name="repo"]'), "acme/web");
    w.submit(forms[0], button);
    const asked = w.fetch.calls.filter((c) => c.url.startsWith("/api/act/"));
    assert.deepEqual(asked.map((c) => [c.url, c.body.repo]), [[`/api/act/${action}/preview`, "acme/web"]]);
    // Preview again asks for the same act.
    await w.fetch.open(`/api/act/${action}/preview`).answer(409, { refusal: "no", html: '<div class="confirm"><button type="button" data-again>Preview again</button></div>' });
    w.document.querySelector("[data-again]").click();
    assert.equal(w.fetch.calls.filter((c) => c.url === `/api/act/${action}/preview`).length, 2, label);
  }
}));

test("delayed jobs are all listed; Cancel is offered for none that started, stalled, recovers or is a schedule's next start; a cut read is a floor", () => {
  const s = base();
  s.waiting = { rows: Array.from({ length: 8 }, (_, i) => ({ jobId: `gh-${i}`, queue: "pi-jobs", why: "budget-concurrency", bucket: "slot", attemptsMade: i === 7 ? 1 : 0, stalled: i === 6 ? 1 : 0, recovery: i === 5, schedulerNext: i === 4 })), truncated: true };
  const out = draw(jobs.jobsHeld, view(s));
  for (let i = 0; i < 8; i += 1) assert.ok(out.includes(`gh-${i}`));
  assert.equal(actions(out).filter((a) => a === "cancel-queued").length, 4);
  assert.match(text(out), /at least 8/);
  s.waiting = { unreachable: true };
  assert.match(say(jobs.jobsHeld, view(s)), /The waiting jobs could not be read/);
  s.held = { unreachable: true };
  assert.match(say(jobs.jobsHeld, view(s)), /The held jobs could not be read/);
});

test("why a failed job failed: no record, a record with no reason, a known reason with what next, and one this console has no words for", () => {
  assert.match(text(String(failedWhy({ hasRecord: false }))), /No run record/);
  assert.match(text(String(failedWhy({ hasRecord: true }))), /names no reason/);
  assert.ok(text(String(failedWhy({ hasRecord: true, reason: "container-never-started" }))).length > 40);
  assert.match(text(String(failedWhy({ hasRecord: true, reason: "a-new-word" }))), /a-new-word, a reason this console has no explanation for/);
});

test("the queue's own words of a failure are escaped, folded, and an operator's alone", () => {
  const s = base({ failed: { rows: [{ jobId: "gh-f", queue: "pi-jobs", hasRecord: true, target: "acme/web#1", attemptsMade: 3, attempts: 3, failedReason: "PRIVATE <script>" }] } });
  const out = draw(jobs.jobsFailed, view(s));
  assert.match(text(out), /3 of 3/);
  assert.match(out, /<details[^>]*>.*PRIVATE &lt;script&gt;/);
  assert.doesNotMatch(draw(jobs.jobsFailed, view(s, "viewer")), /PRIVATE|data-action=/);
});

test("a failed job whose work a later run has since done names that run and offers Remove, no paid Retry; Retry all counts the rest (issue #897)", () => {
  const row = (jobId, over = {}) => ({ jobId, queue: "pi-jobs", hasRecord: true, attemptsMade: 1, attempts: 1, ...over });
  const s = base({ failed: { rows: [row("gh-done", { supersededBy: "gh-later" }), row("gh-open"), ...["running", "queued", "duplicate", "off", "follow-up-off"].map((retryAside) => row(`gh-${retryAside}`, { retryAside }))] } });
  const out = draw(jobs.jobsFailed, view(s));
  const rowOf = (id) => out.split("<tr>").find((part) => part.includes(`>${id}<`));
  assert.ok(rowOf("gh-done").includes(SUPERSEDED_ROW_TEXT) && rowOf("gh-done").includes("gh-later"));
  assert.deepEqual(actions(rowOf("gh-done")), ["remove-failed"]);
  assert.deepEqual(actions(rowOf("gh-off")), ["retry-failed", "remove-failed"], "one set aside in Needs you keeps both here");
  assert.match(text(rowOf("gh-running")), /same work is running/);
  assert.match(text(out), /Retry all 6/); assert.match(text(out), /Remove all 7/);
  s.failed.rows = [row("gh-done", { supersededBy: "gh-later" })];
  assert.deepEqual(actions(draw(jobs.jobsFailed, view(s))), ["remove-failed", "remove-all-failed"]);
  assert.match(say(jobs.jobsFailed, view(base({ failed: { unreachable: true } }))), /could not be read/);
});

test("schedules: when each starts next, and how often it stalled, where a counter that was not read is not a zero", () => {
  const s = base({ schedulers: [{ key: "nightly", pattern: "0 2 * * *", next: NOW + 3 * 60 * MIN }, { key: "weekly", pattern: "0 2 * * 1", next: NOW - MIN }], schedulerStalls: { nightly: null, weekly: 2 }, schedulerStallMax: 3 });
  const words = say(jobs.jobsSchedules, view(s));
  assert.match(words, /in 3h 0m/); assert.match(words, /overdue by 1m/);
  assert.ok(words.includes(jobs.STALLS_UNREAD) && words.includes("2 of 3") && !words.includes("0 of 3"), words);
});

// ---- Venues --------------------------------------------------------------------------------------------------------------------

test("each venue in full has its 14 promises with their keys, and the comparison has every promise and what each can do", () => {
  const rows = [machine("build3", { backends: { blessed: ["local", "podman", "openshell", "openshell-bind"], default: "podman", floor: { nonRoot: "enforced" } } })];
  const m = venuesView(rows);
  assert.equal(m.venues[0].properties.length, 14);
  for (const x of m.venues) {
    const v = view(base({ hostBudgets: rows }), "viewer", { query: { name: x.name } });
    const one = draw(venues.venuesOne, v);
    for (const p of x.properties) assert.ok(one.includes(`>${p.property}</span>`), `${x.name}: ${p.property}`);
    assert.match(one, new RegExp(`aria-current="page">${x.name}<`));
    assert.match(text(draw(venues.venuesServes, v)), new RegExp(`What ${x.name} can do.*Live transcript.*Steering.*Recovery.*Sandbox shell`));
  }
  const compared = draw(venues.venuesCompare, view(base({ hostBudgets: rows })));
  for (const p of m.venues[0].properties) assert.ok(text(compared).includes(p.label), p.label);
  assert.equal((compared.match(/<th scope="col"/g) ?? []).length, 5);
});

test("what a machine asks of a venue is said with whether each venue meets it, and a machine that published nothing is not one that asks for nothing", () => {
  const asks = machine("build3", { backends: { blessed: ["local"], default: "local", floor: { nonRoot: "enforced" } } });
  const words = say(venues.venuesFloors, view(base({ hostBudgets: [asks, machine("mini1"), machine("old", { backends: null })] })));
  assert.match(words, /build3 ?nonRoot=enforced .*(?:meets?|falls?|fall) /);
  // Judged for that machine: with its gateway elsewhere, OpenShell's own promise is weaker there than its table says.
  const away = machine("build3", { backends: parseHostBackends(hostBackendsField({ backends: ["local", "openshell"], backendFloor: { credentialTransit: "enforced" }, openshellEngine: "docker", gatewayWord: "remote" })) });
  assert.match(say(venues.venuesFloors, view(base({ hostBudgets: [away] }))), /credentialTransit=enforced .*openshell.* below it/);
  assert.match(words, /mini1 ?asks for nothing/); assert.match(words, /old ?not published/);
});

test("where a venue runs is never none for machines nobody read", () => {
  assert.match(say(venues.venuesList, view(base({ hostBudgets: [] }))), /none/);
  for (const [v, want] of [[view(null), "not known"], [view(Object.assign(base({ hostBudgets: [], hostsReadAt: null }), { queue: { fleetDegraded: "registry unreadable" } })), "not known"], [view(Object.assign(base({ hostBudgets: [] }), { queue: { fleetDegraded: "registry unreadable" } })), "when the machines were last read"]]) {
    const words = say(venues.venuesList, v);
    assert.ok(words.includes(want), words);
    assert.doesNotMatch(words, /Docker ?none ?none/);
  }
});

test("the command that sets a gateway right is an operator's; every venue's facts are a viewer's too", () => {
  const h = machine("build3", { backends: { blessed: ["openshell"], default: "openshell", floor: {}, openshell: { gateway: "unknown", engine: "podman", modes: ["sandbox"] } } });
  for (const role of ["operator", "viewer"]) assert.equal(draw(venues.venuesGateway, view(base({ hostBudgets: [h] }), role)).includes("--local"), role === "operator", role);
});

test("the design's table of venues is this release's own, so the card cannot promise what the console does not say", () => {
  const card = JSON.parse(readFileSync(new URL("../../design/tools/venue_table.json", import.meta.url), "utf8")).venues;
  // The console's own model of a deployment with no machine, in the fields the card draws.
  const shown = text(draw(venues.venuesCompare, view()));
  for (const s of card.flatMap((v) => v.serves)) { assert.ok(shown.includes(s.label), s.label); delete s.label; }
  const like = (drawn, own) => (Array.isArray(drawn) ? own.map((x, i) => like(drawn[i] ?? drawn[0], x)) : drawn !== null && typeof drawn === "object" ? Object.fromEntries(Object.keys(drawn).map((key) => [key, like(drawn[key], own[key])])) : own ?? null);
  assert.deepEqual(card, like(card, venuesView([]).venues));
  assert.equal(card.length, 4);
});

// ---- every panel ----------------------------------------------------------------------------------------------------------------

test("every panel of the pages escapes what a machine, a job, a label or an automation is called, and has no inline style, script or handler", () => {
  const bad = '<img src=x/onerror=x>';
  const s = base({
    hostBudgets: [machine(bad, { version: bad, caps: [`l:${bad}`], backends: { blessed: [bad], default: bad, floor: { [bad]: "enforced" }, openshell: { gateway: "remote", engine: bad, modes: [bad] } }, jobs: [{ id: bad, p: bad, o: true }], jobsMore: 0, restartNeeded: [bad], consumerHealth: { state: "held", hold: { text: bad } } })],
    active: [{ jobId: bad, project: bad, target: bad, host: bad }], held: { rows: [{ jobId: bad, target: bad, label: bad, from: bad, answers: [{ profile: bad, answer: bad }] }, { jobId: "gh-1", answers: [], label: bad }] },
    waiting: { rows: [{ jobId: bad, queue: bad, why: bad, project: bad, target: bad, host: bad, attemptsMade: 0, stalled: 0 }] }, failed: { rows: [{ jobId: bad, queue: bad, reason: bad, failedReason: bad, target: bad, hasRecord: true }] },
    schedulers: [{ key: bad, pattern: bad, project: bad }], triggers: { triggers: [{ index: 0, name: bad, type: "cron", id: bad, project: bad, requires: [bad] }] },
    doctor: { hosts: [{ name: bad, ageMs: 1000, every: 24, counts: { fail: 1 }, checks: [{ id: bad, level: "fail", label: bad, fix: bad }] }] }, queueCounts: [{ queue: bad, paused: true, counts: {} }],
  });
  s.queueErrors = { [bad]: "WRONGTYPE" };
  const v = { ...view(s), query: { label: bad, version: bad } };
  v.data.killSwitch = { disagreement: bad, refused: bad, resumeArgv: [bad], deploymentShown: bad };
  let drawn = 0;
  for (const mod of [fleet, jobs, venues]) for (const [name, fn] of Object.entries(mod).filter(([n, f]) => typeof f === "function" && /^(?:fleet|jobs|venues)[A-Z]/.test(n) && n !== "fleetTrouble")) {
    for (const role of ["operator", "viewer"]) {
      const out = draw(fn, { ...v, role, query: mod === fleet && name !== "fleetFilter" ? {} : v.query });
      assert.doesNotMatch(out, /<img|<script|<[^>]+\sstyle=|<[^>]+\son[a-z]+=/i, `${name}, ${role}`);
      drawn += 1;
    }
    assert.doesNotMatch(draw(fn, { now: NOW, role: "viewer", query: {}, data: {} }), /=>|=&gt;|\bundefined\b|\bnull\b|NaN/, `${name} with nothing read`);
  }
  assert.ok(drawn >= 30, `the census reaches the panels (${drawn})`);
});

test("a job whose sandbox waits for an answer is no running one: Running, the queues, the pause and a machine's slots leave it out and say so, with what it keeps", async () => {
  const panel = (page, id) => { const m = new RegExp(`<section[^>]*id="${id}"[^]*?</section>`).exec(page); assert.ok(m, id); return m[0]; };
  const drawn = String(await drawAsks("jobs"));
  const active = panel(drawn, "p-wjc-active");
  assert.match(text(active), /^Running, as a table1, 1 slot held by a job that ended, and 3 paused/);
  const [atWork, waits] = active.split("Paused, waiting for your answer");
  assert.ok(atWork.includes("gh-e802") && !/gh-c41f|gh-b3d7|local-9e20/.test(atWork), "none of the three stands among the running ones");
  assert.match(text(waits), /gh-b3d7on mini1, 26m.*?nothing: it sleeps on disk, so its memory is free for other jobs/);
  assert.match(text(waits), /gh-c41fon mini1, 6m.*?no slot; 2 GiB of memory, and the lock web-test-stack until 15:48 UTC/);
  assert.match(text(waits), /local-9e20on mini2, since when is not known.*?no slot; 4 GiB of memory; whether it keeps a lock is not known/);
  assert.equal([...waits.matchAll(/href="\/tasks\/[^"]*"[^>]*>(?:<svg[^]*?<\/svg>)?Open the question/g)].length, 2, "the way to each question that was read");
  assert.match(text(panel(drawn, "p-wjc-qall")), /pi-jobs@mini1.*?00and 2 asking.*?pi-jobs@mini2.*?00and 1 asking/);
  assert.match(text(panel(drawn, "p-wjc-pause")), /Running: 1a pause stops none of them; 3 more wait for your answer/);
  const machines = String(await drawAsks("fleet")).split('<section class="wf-card mc">');
  for (const [name, free] of [["mini1", 4], ["mini2", 2]]) {
    const card = machines.find((part) => part.includes(`>${name}</a></h2>`));
    assert.deepEqual([card.split("mslot__s--free").length - 1, card.split("mslot__s--run").length - 1], [free, 0], name);
  }
  // A viewer reads the same and answers nothing.
  const viewer = panel(String(await drawAsks("jobs", { role: "viewer" })), "p-wjc-active");
  assert.match(text(viewer), /Paused, waiting for an answer 3, not counted as running/);
  assert.deepEqual([actions(viewer), /webhook/.test(viewer)], [[], false]);
});

// The widths themselves are a browser's: measured at 1280 px over every state of the page, where the last column was cut off.
test("Jobs: the tables of many columns stand closer on a laptop, so Retry and Remove are not cut off", async () => {
  const page = String(await drawAsks("jobs"));
  for (const label of ["Queues", "Jobs that wait for another reason", "Failed jobs"]) assert.match(page, new RegExp(`aria-label="${label}"[^>]*><table class="wt wt--close[ "]`), label);
  assert.match(PULSE_CSS, /^\.wt--close th, \.wt--close td \{ padding-inline: 4px; \}$/m);
});
