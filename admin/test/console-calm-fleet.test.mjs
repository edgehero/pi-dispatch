import assert from "node:assert/strict";
import { test } from "node:test";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { listsOf } from "../src/egress-view.mjs";
import * as fleet from "../src/console/panels/fleet.mjs";
import { sharedWays } from "../src/console/panels/fleet-parts.mjs";
import * as jobs from "../src/console/panels/jobs.mjs";
import * as locks from "../src/console/panels/locks.mjs";
import { REST_READ_KEEP_MS, loadPageData, pagePanels } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import * as network from "../src/console/panels/network.mjs";
import * as system from "../src/console/panels/system.mjs";
import { FLEET_CSS } from "../src/console/fleet-css.mjs";
import { SCHEDULES_APART_WORDS } from "../src/console/panels/jobs.mjs";
import * as venues from "../src/console/panels/venues.mjs";
import { drawAsks } from "./helpers/fleet-goldens.mjs";
import { NETWORK_MACHINES, NETWORK_ROWS, drawNetwork } from "./helpers/network-goldens.mjs";
import { parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1714: what the calm pages of System and Fleet say in few words, and must not say wrongly: a count that was not read is not a
// 0, a machine that takes no job has no room, and every part behind a line has a line that opens it, and stays open.

const MIN = 60_000, HOUR = 60 * MIN;
const machine = (name, over = {}) => ({
  name, concurrency: "3", staleMs: 1000, ttlAgeMs: 1000, jobs: [], jobsMore: 0, routes: true, version: "9.9.9", capsSeen: true, caps: ["l:linux"],
  consumerHealth: { state: "healthy", rows: [] }, budgetMemMiB: "24576", usedMemMiB: "8192", budgetCpuCenti: "1200", usedCpuCenti: "400",
  backends: { blessed: ["local", "podman"], default: "podman", floor: {} }, ...over,
});
const doctor = (names) => ({ hosts: names.map((name) => ({ name, ageMs: 1000, every: 24, counts: { fail: 0, warn: 0, ok: 9 }, checks: [] })) });
const base = (over = {}) => ({
  now: NOW, queue: { workers: 1, pausedState: false, pausedPartial: false, counts: { waiting: 0, active: 0, delayed: 0, failed: 0 } },
  queueCounts: [{ queue: "pi-jobs", paused: false, counts: { waiting: 0, active: 0, delayed: 0, failed: 0 } }],
  active: [], held: { rows: [] }, failed: { rows: [] }, waiting: { rows: [] }, schedulers: [], hostBudgets: [machine("build3")], hostsReadAt: NOW, doctor: doctor(["build3"]), ...over,
});
const view = (snapshot = base(), { role = "operator", query = {}, ...data } = {}) => ({ now: NOW, role, readOnly: false, query, data: { snapshot, ...data } });
const text = (markup) => parseDocument(`<html><body>${String(markup ?? "")}</body></html>`).body.textContent.replace(/\s+/g, " ").trim();
const say = (fn, v) => text(fn(v));
const lock = (over = {}) => ({ name: "web", triggers: [{ index: 0, type: "label" }], holder: null, holderOdd: false, claimLeftMs: null, waiting: 0, line: [], ...over });
const holder = { host: "build3", jobId: "gh-1" };

test("the line to Locks counts what is held, a floor or not known where a claim was not read or is one no worker wrote", () => {
  const of = (read) => sharedWays(view(base(), { locks: read })).locks.small;
  const read = (rows, over = {}) => ({ locks: rows, unread: false, unreachable: false, ...over });
  assert.equal(of(read([lock(), lock({ name: "b" })])), "none held");
  assert.equal(of(read([lock({ holder }), lock({ name: "b" })])), "1 held");
  for (const unsure of [{ claimUnread: true }, { holderOdd: true }]) {
    assert.equal(of(read([lock(unsure), lock({ name: "b" })])), "not known", JSON.stringify(unsure));
    assert.equal(of(read([lock(unsure), lock({ name: "b", holder })])), "at least 1 held", JSON.stringify(unsure));
  }
  for (const failed of [read([lock()], { unread: true }), read([lock()], { unreachable: true })]) assert.equal(of(failed), "not known");
  assert.equal(of(undefined), null, "a page that asks for none says none");
  assert.equal(of(null), "not known", "a read that failed");
});

test("the line to Network says nothing refused only where every machine records, and counts what no host could be named for", () => {
  const of = (counts, floor = {}) => sharedWays(view(base(), { network: { counts, floor } })).network.small;
  const whole = { read: "whole", requests: 0, hosts: 0, recorded: "all" };
  assert.equal(of(whole), "nothing refused");
  assert.equal(of({ ...whole, requests: 5, hosts: 2 }), "2 hosts refused");
  assert.equal(of({ ...whole, requests: 5, hosts: 2 }, { hosts: true }), "at least 2 hosts refused");
  assert.equal(of({ ...whole, requests: 5 }), "5 requests refused", "refused, and tied to no host");
  for (const [recorded, words] of [["some", "nothing recorded, not every machine records"], ["none", "not recorded"], ["off", "no egress policy"], ["unknown", "not known"]]) assert.equal(of({ ...whole, recorded }), words, recorded);
  assert.equal(of({ ...whole, requests: 5, hosts: 2, recorded: "some" }), "at least 2 hosts refused", "a machine that does not record may have refused more");
  assert.equal(of({ ...whole, requests: 5, recorded: "none" }), "at least 5 requests refused");
  assert.equal(of({ read: "unreadable" }), "not known");
  assert.equal(sharedWays(view(base(), { network: null })).network.small, "not known", "a read that failed");
  assert.equal(sharedWays(view(base())).network.small, null, "a page that asks for none says none");
});

test("The rest of it asks for the locks and the refused hosts once in 30 seconds, however many pages and ticks ask", async () => {
  let asked = 0, now = NOW;
  const deps = { now: () => now, fleet: { snapshot: async () => base(), parkedCount: async () => 0, locks: async () => { asked += 1; return { locks: [lock({ holder })], unread: false, unreachable: false }; } } };
  const small = async (page) => (await loadPageData(page, {}, deps, { role: "operator" })).locks?.locks?.length;
  assert.deepEqual([await small("system"), await small("fleet"), await small("system"), asked], [1, 1, 1, 1]);
  now += REST_READ_KEEP_MS - 1;
  await small("fleet");
  assert.equal(asked, 1, "kept until then");
  now += 1;
  await small("fleet");
  assert.equal(asked, 2, "and read anew after it");
});

test("a machine that takes no job has no room: its free slots say so, Has room leaves it out, and its line on System too", () => {
  const paused = (names) => names.map((queue) => ({ queue, paused: true, counts: {} }));
  const still = {
    "its disk is nearly full": [{ consumerHealth: { state: "healthy", rows: [], hold: { text: "the disk is nearly full" } } }, []],
    "its worker stopped": [{ consumerHealth: { state: "failed", rows: [] } }, []],
    "both its lines are paused": [{}, paused(["pi-jobs", "pi-jobs@build3"])],
    "its one line is paused": [{ routes: false }, paused(["pi-jobs"])],
  };
  for (const [why, [over, queueCounts]] of Object.entries(still)) {
    const s = base({ hostBudgets: [machine("build3", over), machine("mini1", over.routes === false ? {} : { ...over, consumerHealth: { state: "healthy", rows: [] } })], queueCounts, doctor: doctor(["build3", "mini1"]) });
    const drawn = String(fleet.fleetMachines(view(s))), card = drawn.slice(drawn.indexOf(">build3<"), drawn.indexOf(">mini1<"));
    assert.equal(card.split("Takes no job now").length - 1, 3, why);
    assert.ok(!card.includes("Room for one job"), why);
    assert.match(say(fleet.fleetShow, view(s)), /Has room 1(?! ?\d)/, `${why}: mini1 alone`);
    assert.match(text(system.systemMachines(view(s))), /build3.*?takes no job now.*mini1.*? free/, why);
  }
  const room = say(fleet.fleetShow, view(base({ hostBudgets: [machine("build3"), machine("full1", { concurrency: "1", jobs: [{ id: "gh-1" }] }), machine("odd1", { jobs: null })], doctor: doctor(["build3", "full1", "odd1"]) })));
  assert.match(room, /All 3.*Has room 1/, "not a full one, nor one whose jobs are not known");
});

test("three machines are a card each; from four on two are cards, what is wrong first; from seven all are lines, the first eight at once", () => {
  const of = (n, over = {}, extra = {}) => {
    const names = Array.from({ length: n }, (_, i) => `m${String(i + 1).padStart(2, "0")}`);
    const drawn = String(fleet.fleetMachines(view(base({ hostBudgets: names.map((name) => machine(name, name === "m03" ? over : {})), doctor: doctor(names) }), extra)));
    const at = drawn.indexOf("<details"), before = at < 0 ? drawn : drawn.slice(0, at), count = (s, what) => s.split(what).length - 1;
    return { cards: count(drawn, 'class="wf-card mc"'), first: /class="wf-card mc">.*?<h2><a[^>]*>([^<]+)/.exec(drawn)?.[1], lines: count(before, '<li><a href="/fleet/host'), more: count(drawn, '<li><a href="/fleet/host') - count(before, '<li><a href="/fleet/host') };
  };
  assert.deepEqual([1, 3, 4, 6, 7, 8, 25].map((n) => { const { cards, lines, more } = of(n); return [cards, lines, more]; }), [[1, 0, 0], [3, 0, 0], [2, 2, 0], [2, 4, 0], [0, 7, 0], [0, 8, 0], [0, 8, 17]]);
  assert.equal(of(5, { consumerHealth: { state: "failed", rows: [] } }).first, "m03", "the one that needs a person is one of the two");
  const upgrade = { changes: { asked: [], done: [], unreadable: true } };
  const stateDrawn = String(fleet.fleetState(view(base({ queue: { ...base().queue, pausedState: true } }), upgrade)) ?? "") !== "";
  assert.ok(stateDrawn);
  const three = ["m01", "m02", "m03"];
  const under = String(fleet.fleetMachines(view(base({ queue: { ...base().queue, pausedState: true }, queueCounts: [{ queue: "pi-jobs", paused: true, counts: {} }], hostBudgets: three.map((name) => machine(name)), doctor: doctor(three) }))));
  assert.equal(under.split('class="wf-card mc"').length - 1, 2, "with a card above them, two");
  const big = String(fleet.fleetMachines(view(base({ hostBudgets: three.map((name) => machine(name, { concurrency: "5" })), doctor: doctor(three) }))));
  assert.equal(big.split('class="wf-card mc"').length - 1, 2, "and so with many slots each");
});

test("the machines under N more stay open when the panel updates", async () => {
  const names = Array.from({ length: 12 }, (_, i) => `m${String(i + 1).padStart(2, "0")}`);
  const markup = `<section id="p-wfc-machines" data-panel>${fleet.fleetMachines(view(base({ hostBudgets: names.map((name) => machine(name)), doctor: doctor(names) })))}</section>`;
  const w = runConsoleScript(CONSOLE_SCRIPT, `<!doctype html><html><body data-page="fleet" data-live="fleet"><main id="main">${markup}</main></body></html>`, { url: "/fleet" });
  const more = () => w.document.getElementById("p-wfc-machines").querySelector("details");
  more().setAttribute("open", "");
  w.streams[0].emit("open");
  w.streams[0].emit("panel", { id: "p-wfc-machines", html: markup.replace(">m01<", ">swapped<") });
  assert.ok(w.document.getElementById("p-wfc-machines").textContent.includes("swapped"));
  assert.ok(more().hasAttribute("open"));
});

test("Fleet's headline counts the slots only where each machine's are known", () => {
  assert.equal(fleet.fleetHeadline(view(base({ hostBudgets: [machine("a", { jobs: [{ id: "gh-1" }] }), machine("b")] }))), "2 machines, 1 of 6 slots busy.");
  for (const over of [{ jobs: null }, { concurrency: null }, { jobsMore: 2 }, { ttlAgeMs: 9 * MIN, staleMs: 9 * MIN }]) assert.equal(fleet.fleetHeadline(view(base({ hostBudgets: [machine("a"), machine("b", over)] }))), "2 machines, and not every slot is known.", JSON.stringify(over));
});

test("Jobs, Running: a list read in part is at least that many, and a pause nobody could read is said", () => {
  const job = { jobId: "gh-1", host: "build3", queue: "pi-jobs", target: "acme/web#1", startedAt: NOW - MIN };
  const s = (over = {}) => base({ active: [job], hostBudgets: [machine("build3", { jobs: [{ id: "gh-1" }] })], ...over });
  assert.match(say(jobs.jobsRunning, view(s())), /^Running now ?1|^Running ?1/);
  const cut = say(jobs.jobsRunning, view(s({ activeUnread: true, activePartial: true, activeUnreachable: true })));
  assert.match(cut, /at least 1/);
  assert.ok(cut.includes(jobs.ACTIVE_PARTIAL_TEXT));
  const unnamed = view(s({ hostBudgets: [machine("build3")], parkedUnreachable: true }));
  assert.ok(say(jobs.jobsRunning, unnamed).includes(jobs.JOBS_WORDS.asksUnread), "one of them may wait for an answer");
  assert.ok(!say(jobs.jobsRunning, view(s())).includes(jobs.JOBS_WORDS.asksUnread));
});

test("Jobs: held, failed and queue counts that were not read say so, and are never none", () => {
  for (const held of [null, { unreachable: true, rows: [] }]) {
    const said = say(jobs.jobsHeldFirst, view(base({ held })));
    assert.match(said, /not read.*The held jobs could not be read\./);
    assert.doesNotMatch(said, /No job is held/);
  }
  assert.match(say(jobs.jobsHeldFirst, view(base({ waiting: { unreachable: true } }))), /The waiting jobs could not be read\./);
  const queues = view(base({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: null }, { queue: "pi-jobs@build3", paused: false, counts: {} }] }));
  const lines = [...String(jobs.jobsLines(queues)).matchAll(/<li>.*?<b>([^<]+)<\/b>.*?<small>([^<]+)<\/small>/g)].map((m) => m.slice(1));
  assert.deepEqual(lines, [["shared", "not read"], ["build3", "nothing in it"]]);
});

test("Jobs, Failed: a job whose work ran again and was done is removed, not paid for again; its name is its task's, never markup", () => {
  const row = (over) => ({ jobId: "gh-9", queue: "pi-jobs", hasRecord: true, reason: "job-image-missing", outcome: "policy", target: "acme/web#9", attemptsMade: 3, ...over });
  const acts = (rows) => [...String(jobs.jobsBad(view(base({ failed: { rows } })))).matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(acts([row()]), ["retry-failed"]);
  const again = row({ later: { jobId: "gh-9.r1", outcome: "completed", at: NOW - MIN }, supersededBy: "gh-9.r1" });
  assert.deepEqual(acts([again]), ["remove-failed"]);
  const repeated = say(jobs.jobsBad, view(base({ failed: { rows: [row({ jobId: `repeat:nightly:${NOW - HOUR}`, target: undefined, scheduler: "nightly" })] } })));
  assert.doesNotMatch(repeated, /[<>]|title=/, repeated);
  assert.match(repeated, /repeat:nightly/);
});

test("Jobs, Schedules: that some do not fire here stands before every schedule", () => {
  const triggers = { triggers: [{ type: "cron", id: "nightly", index: 0, name: "Nightly" }] };
  const s = base({ schedulers: [{ key: "nightly", name: "local", pattern: "0 3 * * *", next: NOW + HOUR, overdueMs: 0 }], triggers, hostBudgets: [machine("build3", { fpCron: "a" }), machine("mini1", { fpCron: "b" })], doctorSelf: "mini1", doctor: doctor(["build3", "mini1"]) });
  const said = say(jobs.jobsNext, view(s));
  assert.ok(said.indexOf(SCHEDULES_APART_WORDS.heading) > 0 && said.indexOf(SCHEDULES_APART_WORDS.heading) < said.indexOf("Nightly"), said);
  assert.ok(!say(jobs.jobsNext, view({ ...s, hostBudgets: [machine("build3", { fpCron: "a" }), machine("mini1", { fpCron: "a" })] })).includes(SCHEDULES_APART_WORDS.heading));
});

test("Locks, who holds what: a claim that was not read is not free, and who waits is not nobody", () => {
  const of = (one) => say(locks.locksWho, view(base({ waiting: { rows: [] } }), { locks: { locks: [lock(one)], unread: false, unreachable: false } }));
  assert.match(of({}), /free ?the next one starts at once/);
  for (const unsure of [{ claimUnread: true }, { holderOdd: true }]) assert.doesNotMatch(of(unsure), /free|starts at once/, JSON.stringify(unsure));
  assert.match(of({ holder, waiting: null }), /not read|not known/, "how many wait");
});

test("Locks: Free it now is offered to who can act alone", async () => {
  const asks = async (opts) => /<section id="p-wlc-asks"[^]*?<\/section>/.exec(String(await drawAsks("locks", opts)))[0];
  assert.match(await asks({ role: "operator" }), /data-action="question-free"/);
  for (const opts of [{ role: "viewer" }, { role: "operator", readOnly: true }]) assert.doesNotMatch(await asks(opts), /data-action/, JSON.stringify(opts));
});

test("Venues: what needs a newer image is marked apart, a machine that published nothing is not one that allows nothing, and a gateway elsewhere is a problem", () => {
  const s = (hosts) => base({ hostBudgets: hosts });
  const short = String(venues.venuesShort(view(s([machine("build3")]))));
  const marks = [...short.matchAll(/<i class="vn-(y|half|n)">.*?<\/i><span class="sr">([^<]+)</g)].map((m) => `${m[1]} ${m[2]}`);
  assert.deepEqual([...new Set(marks)].sort(), ["half with a newer image", "n no", "y yes"]);
  assert.match(say(venues.venuesShort, view(s([machine("build3"), machine("old1", { backends: null })]))), /none that says so/);
  assert.match(say(venues.venuesAsks, view(s([machine("old1", { backends: null })]))), /old1 ?not published/);
  const gate = (gateway) => String(venues.venuesGate(view(s([machine("build3", { backends: { blessed: ["openshell"], default: "openshell", floor: {}, openshell: { gateway } } })]))));
  assert.ok(gate("remote").includes('class="mk mk--fix"') !== gate("local").includes('class="mk mk--fix"'), "the one on another machine is marked");
});

test("Network: what may be too low says so, and a machine that does not hold the lists is one press away though every one records", async () => {
  const card = async (world) => /<section id="p-wnc-ref"[^]*?<\/section>/.exec(String(await drawNetwork("", world)))[0];
  const every = await card({});
  assert.ok(every.includes('href="#p-wnc-states">The machines<') && !every.includes("too low"));
  const some = await card({ machines: [...NETWORK_MACHINES.slice(0, 2), { name: "build3" }] });
  assert.match(some, /href="#p-wnc-states">These may be too low: not every machine records</);
  for (const word of ["blocklist", "helper", "stale", "unreadable"]) {
    const drawn = await card({ machines: [NETWORK_MACHINES[0], { name: "mini2", egressLists: [{ runtime: "docker", word }] }] });
    assert.match(drawn, /href="#p-wnc-states">The lists do not hold on mini2</, word);
  }
  const floor = { rows: NETWORK_ROWS, more: 3, untied: 1, total: 90 };
  assert.match(text(await card({ refused: floor })), /by how many runs missed it, at least/);
});

test("Network, what a job may reach: its project off the files, each list that was not read a question mark, and several projects the most of one", () => {
  const entry = (run, on = { type: "label", any: ["pi"] }) => ({ on, run: { flow: "fix", ...run } });
  const fix = entry({ kind: "github", egress: { allow: ["c.example.com"] } });
  const web = { id: "web", members: ["github:acme/web"], egress: { allow: ["b.example.com"], block: ["x.example.com", "y.example.com"] } };
  const everyone = { allow: ["a.example.com"], block: ["x.example.com"] };
  const boxes = (over = {}, query = {}) => {
    const drawn = String(network.networkSum(view(base(), { query, network: { lists: listsOf({ everyone, projects: [web], entries: [fix], ...over }) } })));
    return [...drawn.matchAll(/<b>([^<]+)<\/b><span>([^<]+)<small>/g)].map((m) => `${m[1]} ${m[2]}`);
  };
  const own = "1 for fix (row 1)";
  assert.deepEqual(boxes(), ["1 for everyone", "1 for web", own, "2 blocked at most"], "a host both block counts once, and a job of a repository of no project has everyone's alone");
  assert.deepEqual(boxes({ projects: null }), ["1 for everyone", "? for its project", own, "? blocked"]);
  assert.deepEqual(boxes({ projects: null }, { list: "project-web" }), ["1 for everyone", "? for web", "? blocked"], "the project asked for, never another sum");
  assert.deepEqual(boxes({}, { list: "project-web" }), ["1 for everyone", "1 for web", "2 blocked"]);
  assert.deepEqual(boxes({ everyone: { allow: null, block: null } }), ["? for everyone", "1 for web", own, "? blocked"]);
  assert.deepEqual(boxes({ projects: [] }), ["1 for everyone", own, "1 blocked"], "an automation of no project");
  const api = { id: "api", members: ["github:acme/api"], egress: { allow: ["d.example.com", "e.example.com"] } };
  assert.deepEqual(boxes({ projects: [web, api] }), ["1 for everyone", "2 at most, for its project", own, "2 blocked at most"]);
  assert.deepEqual(boxes({ projects: [web, api], entries: [entry({ kind: "github", repository: "acme/api", egress: { allow: ["c.example.com"] } }, { type: "cron", id: "n", schedule: "0 3 * * *" })] })[1], "2 for api", "a schedule names its repository");
  const nightly = (repository) => entry({ kind: "github", repository, egress: { allow: ["c.example.com"] } }, { type: "cron", id: "n", schedule: "0 3 * * *" });
  for (const spelled of ["acme/web", "Acme/Web"]) assert.deepEqual(boxes({ projects: [web, api], entries: [nightly(spelled)] }), ["1 for everyone", "1 for web", own, "2 blocked"], `${spelled}: exact, as the worker holds the job`);
  const site = { id: "site", members: ["/srv/site"], egress: { allow: ["b.example.com"], block: ["y.example.com"] } };
  const folder = (path) => boxes({ projects: [site], entries: [entry({ kind: "local", folder: path, egress: { allow: ["c.example.com"] } })] });
  assert.deepEqual(folder("/srv/site"), ["1 for everyone", "1 for site", own, "2 blocked"]);
  assert.deepEqual(folder("/srv/Site"), ["1 for everyone", own, "2 blocked"], "a folder in another case is blocked and not allowed");
  assert.deepEqual(boxes({ entries: null }, { list: "automation-0" }), ["1 for everyone", "? for its project", "? for the automation", "? blocked"]);
});

test("System: machines that were not read are never no machine, in its line and in Health", () => {
  const none = (over) => [system.systemMachines, system.systemHealth].map((fn) => say(fn, view(base({ hostBudgets: [], ...over }))));
  for (const said of none({ queue: { ...base().queue, fleetDegraded: "ECONNREFUSED" }, hostsReadAt: null })) assert.ok(/could not be read/.test(said) && !said.includes("No machine is registered"), said);
  for (const said of none({})) assert.match(said, /No machine is registered/);
});

test("System: a full limit says when its window opens again, a week on its Monday; and both switches are told to who has them", () => {
  const dollars = (window) => ({ rows: [{ ledger: "deployment", name: "deployment", window, counterMicros: 100, capMicros: 100, full: true }] });
  const opens = (window, now) => /full until <time datetime="([^"]+)"/.exec(String(system.systemLimits({ ...view(base({ dollars: dollars(window) })), now })))?.[1];
  const monday = "2026-12-14T00:00:00.000Z";
  for (const day of ["2026-12-07T00:00:00Z", "2026-12-09T12:00:00Z", "2026-12-13T23:59:59Z"]) assert.equal(opens("week", Date.parse(day)), monday, day);
  assert.deepEqual([opens("day", Date.parse("2026-12-31T12:00:00Z")), opens("month", Date.parse("2026-12-31T12:00:00Z"))], ["2027-01-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z"]);
  const unknown = base({ queue: { ...base().queue, pausedPartial: true, fleetDegraded: "1 of 2 queues not read" }, queueCounts: [{ queue: "pi-jobs", paused: true, counts: {} }] });
  const both = system.SYSTEM_WORDS.bothText;
  assert.ok(say(system.systemNow, view(unknown)).includes(both));
  assert.ok(!say(system.systemNow, view(unknown, { role: "viewer" })).includes(both), "a viewer is offered neither");
  assert.match(String(system.systemLimits(view(base()))), /href="#p-wsc-all">In full</, "with no limit set the soft hold and the plans are still one press away");
});

test("every part behind a line has a line that opens it, on the page as an operator reads it", async () => {
  const { readFileSync, readdirSync } = await import("node:fs");
  const dir = new URL("./fixtures/console/", import.meta.url), files = readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith(".operator.html"));
  const pages = ["system", "fleet", "jobs", "locks", "venues", "network"], parts = new Map(pages.map((p) => [p, new Set()])), linked = new Map(pages.map((p) => [p, new Set()]));
  for (const file of files) {
    const page = readFileSync(new URL(file, dir), "utf8"), name = /data-page="([\w-]+)"/.exec(page)?.[1];
    if (!parts.has(name)) continue;
    const doc = parseDocument(page);
    for (const box of doc.querySelectorAll(".rg-part")) for (const part of box.children) if (part.id) parts.get(name).add(part.id);
    for (const [, id] of page.matchAll(/href="(?:\/(?:system|fleet)[^"#]*)?#([\w-]+)"/g)) linked.get(name).add(id);
  }
  for (const page of pages) {
    assert.ok(parts.get(page).size > 0, page);
    assert.deepEqual([...parts.get(page)].filter((id) => id.startsWith("p-") && !linked.get(page).has(id)), [], `${page}: a part no line opens`);
  }
});

test("a part behind a line is out of sight until the address names it or something inside it, and an update then leaves it open", async () => {
  assert.ok(FLEET_CSS.includes(".rg-part > section:not(:target):not(:has(:target)):not([data-part-open]) { display: none; }"));
  const data = { now: NOW, env: {}, snapshot: base() };
  const markup = (await pagePanels("system", { query: {}, session: { name: "ops", role: "operator" }, data })).find((p) => p.id === "p-wsc-queues").html;
  const page = `<!doctype html><html><body data-page="system" data-live="system"><main id="main"><div class="calm"><section id="p-wsc-now" data-panel></section><div class="rg-part"><section id="p-wsc-health" data-panel><p>x</p></section><section id="p-wsc-queues" data-panel><details id="wl-check"><p>y</p></details></section></div></div></main></body></html>`;
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/system#wl-check" });
  const open = () => ["p-wsc-now", "p-wsc-health", "p-wsc-queues"].filter((id) => w.document.getElementById(id).hasAttribute("data-part-open"));
  assert.deepEqual(open(), ["p-wsc-queues"], "the part around what the link names");
  w.streams[0].emit("open");
  w.streams[0].emit("panel", { id: "p-wsc-queues", html: markup });
  assert.deepEqual(open(), ["p-wsc-queues"], "though what it named was replaced");
  w.hash("#p-wsc-health");
  assert.deepEqual(open(), ["p-wsc-health"], "one at a time");
});

test("a list that is empty because a queue or a machine was not read never says that there is none", () => {
  const queue = base().queue;
  const never = { queue: { ...queue, fleetDegraded: "ECONNREFUSED" }, hostsReadAt: null };
  const part = { queue: { ...queue, fleetDegraded: "ECONNREFUSED", registryReadInPart: true, unreadHosts: [{ name: "build9" }] }, hostsReadAt: NOW };
  const errored = { queueErrors: { "pi-jobs-b": "WRONGTYPE" } };
  const failed = { failed: { rows: [], more: 0 } };
  for (const over of [never, part, errored]) {
    const v = view(base({ ...failed, ...over }));
    for (const fn of [jobs.jobsBad, jobs.jobsFailed]) { const said = say(fn, v); assert.ok(said.includes("not every queue was read") && !said.includes("No failed job is kept"), said); }
    assert.ok(!/\d+ in \d+ queue/.test(say(system.systemRest, v)), "System counts no queue it did not read");
  }
  for (const fn of [jobs.jobsBad, jobs.jobsFailed]) assert.match(say(fn, view(base(failed))), /No failed job is kept by a queue/);
  const none = view(base({ ...part, hostBudgets: [] }));
  assert.ok(!/no machine registered|shared by 0/.test(`${say(jobs.jobsPause, none)}${say(jobs.jobsQueues, none)}`));
  for (const fn of [system.systemMachines, system.systemHealth]) assert.ok(!say(fn, none).includes("as it was last seen"), "a registry read in part is said as that");
  const held = (truncated) => say(jobs.jobsHeldFirst, view(base({ held: { rows: [], more: 0, truncated }, waiting: { rows: [] } })));
  assert.match(held(true), /not every one was read/);
  assert.match(held(false), /No job is held, and none waits/);
});
