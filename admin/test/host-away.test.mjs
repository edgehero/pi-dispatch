import assert from "node:assert/strict";
import { test } from "node:test";
import { AWAY_IDLE_MS, awayProblems, awayTaskOf, cutTaskOf } from "../src/console/away-rows.mjs";
import { overviewHeadline } from "../src/console/panels/overview.mjs";
import { awayLead, awayWaitsText, hostAway, hostBack } from "../src/console/panels/host-away.mjs";
import { fleetHeadline, fleetMachines } from "../src/console/panels/fleet.mjs";
import { systemHealth } from "../src/console/panels/system.mjs";
import { venuesFloors } from "../src/console/panels/venues.mjs";
import { AWAY_ROW, awayWork } from "./helpers/fleet-goldens.mjs";
import { awaySnapshot } from "./helpers/panel-goldens.mjs";
import { drawSettings } from "./helpers/settings-goldens.mjs";
import { machineAway, machineCut } from "./helpers/task-page-goldens.mjs";

// Issue #1734: what the pages say of a machine that does not answer, and of one that is back (REQ-HOST-AWAY-IS-SAID).

const MIN = 60_000, NOW = AWAY_ROW.at + 42 * MIN;
const said = (html) => String(html ?? "").replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const view = (row, { role = "operator", readOnly = false } = {}) => ({ now: NOW, role, readOnly, session: { name: role === "viewer" ? "le" : "ops", role }, query: { name: "build3" }, data: { now: NOW, snapshot: { hostBudgets: [{ name: "mini1" }], away: row === undefined ? undefined : { rows: row === null ? [] : [row] } } } });
const work = (over) => ({ ...AWAY_ROW, work: [awayWork({ runId: "gh-a1", item: "github:acme/billing#259", ...over })] });
const panel = (html, id) => { const from = html.indexOf(`<section id="${id}"`); return from < 0 ? "" : html.slice(from, html.indexOf("</section>", from)); };

test("each job of an away machine says what becomes of it, and none is said to go on elsewhere", () => {
  for (const [over, says] of [
    [{ what: "kept", keptAt: AWAY_ROW.at }, / goes on from \d\d:\d\d UTC, once build3 is back /],
    [{ what: "kept" }, / goes on from where it was kept, once build3 is back /],
    [{ what: "again" }, / runs again from its start, once build3 is back /],
    [{ what: "line", was: false }, / waits for build3 alone /],
    [{ what: "taken", by: "mini1" }, / mini1 took it over /],
    [{ what: "taken", by: null }, / another machine took it over /],
    [{ what: "any" }, / in line for any machine that can run it /],
    [{ what: "cut" }, / cut short with nothing kept, so it does not run again by itself /],
    [{ what: "left" }, / somebody took it out of the line of build3 since /],
    [{ what: "ended" }, / it ended, and its run says how /],
    [{ what: "unknown" }, / what becomes of it is known a minute after it stopped /],
  ]) assert.match(said(hostAway(view(work(over)))), says, JSON.stringify(over));
});

test("one that ended since, by a run that is listed, is said to have ended and not to be unknown", () => {
  const v = view(work({ what: "unknown" }));
  v.data.snapshot.runs = [{ jobId: "gh-a1" }];
  assert.match(said(hostAway(v)), / it ended, and its run says how /);
});

test("Start again on another machine stands only at a run that waits for its checkpoint there, and for who may press", () => {
  const has = (over, opts) => /data-action="start-elsewhere"/.test(String(hostAway(view(work(over), opts))));
  // With no other machine there is no other machine to start it on; where that could not be read it is offered.
  const alone = view(work({ what: "kept", jobId: "gh-a1.r1" }));
  alone.data = { ...alone.data, snapshot: { ...alone.data.snapshot, hostBudgets: [{ name: "build3" }] } };
  assert.doesNotMatch(String(hostAway(alone)), /start-elsewhere/);
  alone.data.snapshot.queue = { ...alone.data.snapshot.queue, fleetDegraded: "timed out" };
  assert.match(String(hostAway(alone)), /start-elsewhere/);
  assert.equal(has({ what: "kept", jobId: "gh-a1.r1" }), true);
  for (const over of [{ what: "kept", jobId: "gh-a1" }, { what: "again", jobId: "gh-a1.r1" }, { what: "line" }, { what: "any" }, { what: "taken", by: "mini1" }]) assert.equal(has(over), false, JSON.stringify(over));
  for (const opts of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.equal(has({ what: "kept", jobId: "gh-a1.r1" }, opts), false, JSON.stringify(opts));
});

test("with every machine away Fleet names them, and never says that there is none yet", () => {
  const at = (away, over = {}) => ({ ...view(AWAY_ROW), query: {}, data: { now: NOW, snapshot: { hostBudgets: [], away: { rows: away }, ...over } } });
  assert.equal(fleetHeadline(at([AWAY_ROW])), "No machine answers.");
  assert.match(said(fleetMachines(at([AWAY_ROW]))), /^Machines build3 No sign of it since /);
  assert.match(String(fleetMachines(at([AWAY_ROW]))), /href="\/fleet\/host\?name=build3"/);
  for (const draw of [venuesFloors, systemHealth]) {
    assert.match(said(draw(at([AWAY_ROW]))), /No machine answers\./, draw.name);
    assert.doesNotMatch(said(draw(at([AWAY_ROW]))), /No machine is registered/);
    assert.match(said(draw(at([]))), /No machine is registered/);
  }
  assert.equal(fleetHeadline(at([])), "No machine yet.");
  assert.match(said(fleetMachines(at([]))), /Set up starts the first one/);
});

test("a viewer reads a task by its number, and no command to run on the machine", () => {
  const html = String(hostAway(view(work({ what: "kept" }), { role: "viewer" })));
  assert.match(said(html), /billing#259/);
  assert.doesNotMatch(html, /pi-dispatch service|things to try|gone for good|data-do-copy/);
  assert.match(said(html), /What to do is for a person who changes things\./);
  // One command, with a button that copies it; the rest one press away.
  const operator = String(hostAway(view(work({ what: "kept" }))));
  const [first, rest] = operator.split("2 more things to try");
  assert.match(said(first), /Start its worker again On build3, in Terminal pi-dispatch service restart Copy/);
  assert.doesNotMatch(first, /service status/);
  assert.match(said(rest), /^ ?See that it is on, and on your network At build3 Look at its worker On build3, in Terminal pi-dispatch service status Copy/);
  assert.equal(operator.match(/data-do-command/g).length, operator.match(/data-do-copy/g).length);
});

test("what waits for that machine alone can be moved, by an operator and only while another machine answers", () => {
  const line = (n, moves = true) => awayWork({ runId: `gh-b${n}`, was: false, what: "line", moves, item: `github:acme/billing#${n}` });
  const move = (row, over) => /<form[^>]*data-action="host-jobs-move"[^]*?<\/form>/.exec(String(hostAway(view(row, over))))?.[0] ?? null;
  assert.match(move(work(line(261))), /name="host" value="build3"/);
  assert.equal(said(move(work(line(261)))), "Move it");
  assert.match(String(hostAway(view(work(line(261))))), /billing#261[^]*?<\/a><form[^>]*data-action="host-jobs-move"/, "on its own line");
  assert.match(said(move({ ...AWAY_ROW, work: [line(261), line(262)] })), /Move the 2 that wait/);
  // Only what the action would move is counted, and what stays says so.
  assert.equal(move(work(line(261, false))), null);
  assert.equal(said(move({ ...AWAY_ROW, work: [line(261), line(262, false)] })), "Move it");
  assert.match(said(move({ ...AWAY_ROW, work: [line(261), line(262), line(263, false)] })), /Move the 2 that may go/);
  assert.match(said(hostAway(view(work(line(261, false))))), / only build3 may run it, so it waits /);
  // More waits than was looked up: no number.
  assert.match(said(move({ ...AWAY_ROW, cut: true, work: [line(261), line(262)] })), /Move those that may go/);
  assert.match(said(move({ ...AWAY_ROW, cut: true, work: [line(261, false)] })), /Move those that may go/, "one that is not listed may");
  assert.match(said(hostAway(view({ ...AWAY_ROW, cut: true }))), /More waits for build3 than is listed here\./);
  // Eight in view, the rest behind their number.
  const long = String(hostAway(view({ ...AWAY_ROW, work: Array.from({ length: 20 }, (_, i) => line(300 + i)) })));
  assert.match(said(long), /12 more/);
  assert.equal(long.slice(0, long.indexOf('<details class="mrow-more"')).match(/billing#3\d\d/g).length, 8);
  // A run with a checkpoint goes on there alone, so it is not offered.
  for (const what of ["kept", "taken", "any", "cut"]) assert.equal(move(work({ what })), null, what);
  assert.equal(move(work(line(261)), { role: "viewer" }), null);
  const alone = view(work(line(261)));
  alone.data.snapshot.hostBudgets = [];
  assert.doesNotMatch(String(hostAway(alone)), /host-jobs-move/);
});

test("nothing is said where the read failed, or of a machine that answers", () => {
  for (const row of [undefined, null, { ...AWAY_ROW, away: false }]) assert.equal(hostAway(view(row)), null);
  const v = view(AWAY_ROW);
  v.data.snapshot.away.unreadable = "ECONNREFUSED";
  assert.equal(hostAway(v), null);
  assert.deepEqual(awayProblems(v.data.snapshot), []);
  assert.equal(awayTaskOf(v.data.snapshot, "github:acme/billing#259"), null);
});

test("once it is back: how long it was away, how many go on, and how much is done again; none of it where it ran nothing", () => {
  const back = { from: NOW - 62 * MIN, at: NOW - 20 * MIN };
  const row = (jobs) => ({ ...AWAY_ROW, away: false, back, work: jobs });
  const two = [awayWork({ runId: "gh-a1", what: "on", keptAt: back.from - MIN }), awayWork({ runId: "gh-a2", what: "taken", by: "mini1" })];
  assert.match(said(hostBack(view(row(two)))), /It was away for 42 minutes\..* build3 is back since .* 1 of its 2 tasks goes on\. About 1 minute of work is done again\..* mini1 took it over/);
  assert.match(said(hostBack(view(row([two[0], { ...two[0], runId: "gh-a3" }])))), /Its 2 tasks go on\./);
  assert.match(said(hostBack(view(row([two[0]])))), /Its task goes on\./);
  assert.match(said(hostBack(view(row([])))), / It ran nothing then\./);
  const waiting = said(hostBack(view(row([awayWork({ runId: "gh-a1", what: "kept", keptAt: back.from }), awayWork({ runId: "gh-a2", what: "again" })]))));
  assert.match(waiting, / Its 2 tasks go on\./);
  assert.doesNotMatch(waiting, /once build3|runs again/, "what goes on is one sentence");
  // One that did not go on has a line, and the button opens the first that did.
  const answers = view(row([{ ...two[0], item: "github:acme/billing#259" }, awayWork({ runId: "gh-a4", what: "cut", item: "github:acme/billing#260" })]));
  answers.data.snapshot.hostBudgets.push({ name: "build3", caps: [] });
  const cut = String(hostBack(answers));
  assert.match(cut, /href="\/tasks\/github%3Aacme%2Fbilling%23259"[^>]*>(?:<svg[^]*?<\/svg>)?Open /);
  assert.doesNotMatch(String(hostBack(view(row(two)))), /<button class="btn btn--sm" type="button">/, "no button that leads nowhere");
  assert.match(said(cut), /billing#260 cut short with nothing kept/);
  assert.match(cut, /data-action="host-doctor"/);
  assert.doesNotMatch(String(hostBack(view(row(two), { role: "viewer" }))), /data-action/);
  assert.match(said(hostBack(view({ ...row([two[0]]), back: { ...back, all: true } }))), /No machine was heard from for 42 minutes\..* No machine was heard from then, so it may have been Valkey that was away\. Its task goes on\./);
  // None of what it had goes on: no empty sentence stands over the lines.
  const none = String(hostBack(view(row([two[1]]))));
  assert.doesNotMatch(none, /<p class="ask1__t"><\/p>/);
  assert.match(said(none), /mini1 took it over/);
  assert.equal(hostBack(view(AWAY_ROW)), null, "while it is away there is nothing of its return");
});

test("a machine that nothing waits for is a problem for a day, and one with work for as long as it takes", () => {
  const problems = (row) => awayProblems({ away: { rows: [row] } }).length;
  const idle = { ...AWAY_ROW, work: [awayWork({ runId: "gh-a3", what: "taken", by: "mini1" })] };
  assert.equal(problems({ ...idle, ageMs: AWAY_IDLE_MS - 1 }), 1);
  assert.equal(problems({ ...idle, ageMs: AWAY_IDLE_MS }), 0);
  assert.equal(problems({ ...AWAY_ROW, ageMs: 9 * AWAY_IDLE_MS }), 1);
  assert.equal(awayWaitsText(AWAY_ROW), "1 task stopped at work, and 1 waits for it.");
  assert.equal(awayWaitsText(idle), null);
});

test("a task's page says what it waits for before anything else, with the button for an operator alone", async () => {
  const page = await machineAway(), ask = panel(page, "p-wkc-done");
  assert.match(said(ask), /it waits for its machine Build waits: for build3 Test .* build3 has not answered since \d\d:\d\d UTC Once it is back, pi goes on from \d\d:\d\d UTC by itself\. Open build3 Start again on another machine/);
  assert.match(said(ask), /It costs nothing, and keeps its place in line\. If build3 stays away, it ends 6 hours after it stopped, and says so\./, "behind the ?");
  assert.equal(said(panel(page, "p-wkc-ask")).replace(/^.*>/, "").trim(), "", "its line of steps says it, and no part of its own");
  assert.match(ask, /<li class="tc__s tc__s--wait tone-attention" aria-current="step">/);
  const viewer = panel(await machineAway({ role: "viewer" }), "p-wkc-done");
  assert.match(said(viewer), /build3 has not answered since/);
  assert.doesNotMatch(viewer, /Start again|data-action/);
  assert.match(said(panel(await machineAway({}, { what: "line", was: false }), "p-wkc-done")), /Once it is back, it starts\. It is in line for build3 alone\./);
});

test("a run its machine's end cut short for good says so on its task, with a way on for an operator alone, until something newer ended", async () => {
  const ask = panel(await machineCut(), "p-wkc-ask");
  assert.match(said(ask), /It was cut short build3 stopped answering at .*, while pi worked on it Nothing of it was kept, so it does not run again by itself\. Try again Open build3/);
  assert.match(ask, /data-action="retry-failed"[^]*?value="gh-a1"[^]*?value="pi-jobs"/);
  const early = panel(await machineCut({}, { over: false }), "p-wkc-ask");
  assert.match(said(early), /It can be tried again once another machine has a free slot\. Open build3/);
  assert.doesNotMatch(early, /data-action/, "the queue has not ended it yet, so there is nothing to try again");
  const viewer = panel(await machineCut({ role: "viewer" }), "p-wkc-ask");
  assert.match(said(viewer), /It was cut short/);
  assert.doesNotMatch(viewer, /data-action/);
  const cut = work({ what: "cut" }), s = (row) => ({ away: { rows: [row] } }), item = "github:acme/billing#259";
  assert.equal(awayWaitsText(cut), "1 task stopped at work.");
  assert.equal(awayTaskOf(s(cut), item), null, "it waits for nothing");
  assert.equal(cutTaskOf(s(cut), item, [{ endedAt: AWAY_ROW.at - 1 }])?.at, AWAY_ROW.at);
  assert.equal(cutTaskOf(s(cut), item, [{ endedAt: AWAY_ROW.at + 1 }]), null);
  assert.equal(cutTaskOf(s({ ...cut, away: false, back: { from: 5, at: 9 } }), item)?.at, 5, "and also once the machine is back");
});

test("Home says which machine is away and how much waits for it before anything else, to who looks along too, and never that all is clear", async () => {
  const lead = (...rows) => said(awayLead({ now: NOW, data: { snapshot: { away: { rows } } } }));
  const cut = { ...AWAY_ROW, work: [awayWork({ runId: "gh-a4", what: "cut" })] }, idle = { ...AWAY_ROW, work: [] };
  assert.match(lead(AWAY_ROW), /^build3 is away since .*, and 2 tasks wait for it\.$/);
  assert.match(lead(cut), /, and 1 task was cut short\.$/);
  assert.match(lead(idle), /^build3 is away since [^,]*\.$/);
  assert.equal(lead(AWAY_ROW, { ...idle, name: "mini2" }), "build3 and mini2 are away, and 2 tasks wait for them.");
  assert.equal(lead(idle, { ...idle, name: "a" }, { ...idle, name: "b" }), "3 machines are away.");
  assert.equal(awayLead({ now: NOW, data: { snapshot: { away: { rows: [{ ...idle, ageMs: AWAY_IDLE_MS }] } } } }), null);
  for (const role of ["operator", "viewer"]) {
    const headline = said(overviewHeadline({ now: NOW, role, data: { snapshot: awaySnapshot() } }));
    assert.match(headline, /^build3 is away since .*, and 2 tasks wait for it\. Nothing (needs you|waits for)/, role);
    assert.doesNotMatch(headline, /All clear/);
  }
});
