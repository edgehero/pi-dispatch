// What became of the work on the pages beside Outcomes (issue #1308): a run's own page, the lists, an automation, Home's week and Spend.
// Each draws the one reader's numbers, "Completed, no change" is one word everywhere, and what nobody knows is never a zero.
import { test } from "node:test";
import assert from "node:assert/strict";
import { deliveredIn } from "../src/spend-data.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { loadPageData, pagePanels, parsePageQuery } from "../src/console/pages.mjs";
import { countText, outcomeMisses, outcomeNumbers } from "../src/console/panels/outcome-parts.mjs";
import { homeWeek } from "../src/console/panels/home.mjs";
import { spendEach } from "../src/console/panels/spend.mjs";
import { fleetDelivered, fleetPayload, fleetRecords } from "./helpers/spend-fleet.mjs";
import { opensNoPullRequest, outcomeKeyOf } from "../src/console/panels/automation-page.mjs";
import { outcomeParts } from "../src/console/panels/common.mjs";
import { workEndedWord } from "../src/work-view.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { AUTOMATION_DRAW, HISTORY_DRAW, drawAutomation } from "./helpers/automation-page-goldens.mjs";
import { outcomeReport, outcomeWorld, outcomesOver } from "./helpers/outcome-goldens.mjs";
import { drawPanelState, overviewSnapshot } from "./helpers/panel-goldens.mjs";
import { drawEnded, endedData, endedOutcome, endedPanels, endedRecord, endedWork, mergedOutcome } from "./helpers/run-ended-goldens.mjs";
import { LIVE_ID, asked, atWork, liveData, livePanels, refused, stopped } from "./helpers/run-live-goldens.mjs";
import { openedPart } from "./helpers/opened-part.mjs";

const text = (markup) => cardText(String(markup)).replace(/&#39;/g, "'").replace(/ +([.,;:)])/g, "$1");
const panel = (doc, id) => { const d = cardDocument(String(doc)); return d.byId.has(id) ? String(d.within(d.byId.get(id))) : ""; };
const rowOf = (markup, name) => { const m = new RegExp(`<dt>${name}</dt><dd>([^]*?)</dd>`).exec(markup); return m === null ? null : text(m[1]); };
const UNMADE = { head: "b".repeat(40), change: "none", pullRequest: null, openedAt: null, checks: null, checksEditable: null, review: null, delivery: "none" };
/** A record as the worker first writes it, before its first look. */
const FRESH = endedOutcome({ change: "unknown", delivery: "unknown", pullRequest: null, openedAt: null, checks: null, checksEditable: null, review: null, looks: [] });
const outcomeOf = async (over, world = {}) => (await endedPanels({ outcome: { record: over === null ? null : endedOutcome(over) }, ...world }))["p-wr-outcome"];

test("#1308 a run's page says what became of its own work, from its own record, with what followed the merge", async () => {
  const merged = (await endedPanels({ outcome: { record: mergedOutcome() }, work: { none: true } }))["p-wr-outcome"];
  assert.match(rowOf(merged, "Change"), /^pushed, its head is [0-9a-f]{7}$/);
  assert.equal(rowOf(merged, "Checks"), "9 of 9 passed at the head");
  assert.match(rowOf(merged, "Review"), /^approved by the second agent/);
  assert.match(rowOf(merged, "Delivery"), /^merged by the merge grant, /);
  assert.equal(rowOf(merged, "First pass"), "yes: merged as this run left it");
  assert.match(rowOf(merged, "After the merge"), /^still watched, until /);
  const reverted = (await endedPanels({ outcome: { record: mergedOutcome({ delivery: "moved", firstPass: false, after: "reverted", revertedAt: null }) } }))["p-wr-outcome"];
  assert.deepEqual([rowOf(reverted, "First pass"), rowOf(reverted, "After the merge")], ["no: more was pushed before the merge", "reverted"]);
  assert.match(rowOf(await outcomeOf({ checksEditable: true }), "Checks"), /it changed CI or review files, so its checks are not independent of it$/);
  assert.doesNotMatch(await outcomeOf({}), /CI or review files/);
});

test("#1308 nobody followed it, not read, a newer record and a look still to come are four sentences on a run's page", async () => {
  const change = async (outcome, record) => rowOf((await endedPanels({ outcome, ...(record ? { record } : {}) }))["p-wr-outcome"], "Change");
  const said = [await change({ record: null }), await change({ unread: true }), await change({ newer: true }), await change({ record: FRESH })];
  assert.deepEqual(said, ["not known: no record of what it delivered was kept", "could not be read just now", "not known: a newer pi-dispatch than this console wrote it", "not read yet"]);
  const early = (await endedPanels({ outcome: { record: FRESH }, work: { none: true } }))["p-wr-outcome"];
  assert.deepEqual(["Checks", "Delivery", "First pass"].map((name) => rowOf(early, name)), ["not read yet", "not read yet", "not read yet"]);
  for (const [kind, name] of [["gitlab", "GitLab"], ["azure", "Azure DevOps"]]) assert.equal(await change({ record: null }, endedRecord({ kind })), `not followed yet on ${name}`);
  assert.match(await change({ record: null }, endedRecord({ purpose: "merge-review" })), /changes no branch/);
  // Each role is told the same: the record holds no text.
  for (const role of ["operator", "viewer"]) assert.equal(rowOf((await endedPanels({ role, outcome: { record: mergedOutcome() } }))["p-wr-outcome"], "First pass"), "yes: merged as this run left it");
  assert.deepEqual((await endedData({ role: "agent", outcome: { record: mergedOutcome() } })).data.outcome, (await endedData({ outcome: { record: mergedOutcome() } })).data.outcome);
});

test("#1308 Completed, no change is its own word on a run's page, only for one that finished and changed nothing", async () => {
  const none = await outcomeOf(UNMADE, { work: { none: true } });
  assert.match(text(none), /Completed, no change/);
  assert.match(text(await drawPanelState("run-ended-no-change.operator")), /completed, no change, in 18m/, "never no change in 18 minutes");
  assert.equal(rowOf(none, "Change"), "none: it left its branch as it was");
  for (const name of ["First pass", "After the merge", "Checks", "Review"]) assert.equal(rowOf(none, name), null, `${name}: nothing to say it of`);
  assert.doesNotMatch(text(await outcomeOf({})), /no change/);
  assert.doesNotMatch(text(await outcomeOf(UNMADE, { work: { none: true }, record: endedRecord({ outcome: "failed", reason: "runner-error", exitCode: 1 }) })), /Completed/);
  assert.doesNotMatch(text(await outcomeOf(UNMADE, { work: { none: true }, record: endedRecord({ reason: "awaiting-input" }) })), /no change/);
});

test("#1308 a run that stopped to ask shows what it had changed after its request, and keeps its own state's words", async () => {
  const record = (over = {}) => stopped({ reason: "awaiting-input", session: { resumed: false, reason: "absent", bytes: 41_200 }, ...over });
  const of = async (outcome, over = {}) => livePanels(asked({ outcome, ...over }), over.role ?? "operator");
  for (const role of ["operator", "viewer"]) {
    const it = await of({ record: endedOutcome({ runId: LIVE_ID }) }, { role }), card = it["p-wr-outcome"];
    assert.match(text(card), /What it changed before it asked/, role);
    assert.deepEqual([rowOf(card, "Checks"), rowOf(card, "Delivery")], ["9 of 9 passed at the head", "open, not merged"], role);
    assert.match(rowOf(card, "Change"), /^pushed, its head is [0-9a-f]{7}$/);
    assert.match(rowOf(card, "Pull request"), /#\d+/, role);
    assert.doesNotMatch(text(card), /Completed|finished in|What to do/, "how it ended is its state's to say");
    assert.equal(it["p-wrl-state"], (await of({ record: null }, { role }))["p-wrl-state"], "its state's words stay as they are");
  }
  // One that changed nothing has nothing to add to its request; a read that failed is said, and the page is not live over it.
  assert.equal((await of({ record: { ...endedOutcome(UNMADE), runId: LIVE_ID } }))["p-wr-outcome"], "");
  assert.equal(rowOf((await of({ unread: true }))["p-wr-outcome"], "Change"), "could not be read just now");
  assert.equal((await liveData(asked({ outcome: { unread: true } }))).data.outcomeShort, true);
  assert.equal(rowOf((await of({ record: null }))["p-wr-outcome"], "Change"), "not known: no record of what it delivered was kept");
  // Its request leads, then what it left.
  const doc = await drawEnded(asked({ outcome: { record: endedOutcome({ runId: LIVE_ID }) } })), at = (id) => doc.indexOf(`id="${id}"`);
  assert.ok(at("p-wrl-state") < at("p-wr-outcome") && at("p-question") < at("p-wr-outcome"));
  // Nothing of it for a run at work, or for one refused before it started.
  for (const world of [atWork({ outcome: { record: endedOutcome({ runId: LIVE_ID }) } }), refused({ outcome: { record: null } })]) assert.equal((await livePanels(world))["p-wr-outcome"], "");
  assert.equal((await of({ record: null }, { record: record({ kind: "local", target: "/srv/notes" }) }))["p-wr-outcome"], "", "a folder's run opens no pull request");
});

test("#1308 a folder's run is not followed because it opens no pull request, and nothing of it was lost", async () => {
  const own = (await endedPanels({ outcome: { record: null }, record: endedRecord({ kind: "local", target: "/srv/notes" }) }))["p-wr-outcome"];
  assert.equal(rowOf(own, "Change"), "not followed: a run on a folder opens no pull request");
});

test("#1308 with no pull request opened, both rows of a run's page say so, whatever its task's record holds", async () => {
  for (const work of [{ none: true }, { unread: true }, { record: endedWork({ pr: null, checks: null, review: "none" }) }]) {
    const card = await outcomeOf({ pullRequest: null, openedAt: null, delivery: "none" }, { work });
    assert.deepEqual([rowOf(card, "Pull request"), rowOf(card, "Delivery")], ["none", "no pull request was opened"]);
  }
  // On somebody else's pull request it opened none either, and the row says which that is.
  assert.equal(rowOf(await outcomeOf({ branch: "pull-request", pullRequest: null, openedAt: null, delivery: "none" }, { work: { none: true } }), "Pull request"), "not known: its task has no work record");
});

test("#1308 the lists say it too: the runs, an automation's history and a task's story, for an operator and a viewer", async () => {
  assert.equal(outcomeParts({ outcome: "completed", noChange: true }).word, "Completed, no change");
  assert.equal(outcomeParts({ outcome: "completed" }).word, "Completed");
  assert.equal(outcomeParts({ outcome: "completed", reason: "awaiting-input", noChange: true }).word, "Awaiting input");
  assert.equal(outcomeParts({ outcome: "failed", reason: "runner-error", noChange: true }).word, "Failed");
  assert.deepEqual([workEndedWord({ outcome: "completed", noChange: true }), workEndedWord({ outcome: "completed" }), workEndedWord({ outcome: "failed", noChange: true })].map(String), ["completed, no change", "completed", "failed"]);
  for (const name of ["runs-no-change.operator", "runs-no-change.viewer"]) assert.match(text(await drawPanelState(name)), /Completed, no change/, name);
  for (const name of ["runs-full.operator", "runs-full.viewer"]) assert.doesNotMatch(text(await drawPanelState(name)), /no change/, name);
});

test("#1308 an automation's Delivered is of its own runs of 30 days, by its own key, beside what all of them cost", async () => {
  assert.deepEqual([outcomeKeyOf({ type: "cron", id: "docs", index: 3 }), outcomeKeyOf({ type: "label", index: 3 })], ["cron:docs", "rule:3"]);
  assert.deepEqual([{ runKind: "local" }, { type: "cron" }, { type: "cron", repository: "acme/web" }, { type: "label" }].map(opensNoPullRequest), [true, true, false, false]);
  const asked = [];
  const doc = await drawAutomation({ outcomes: async (q) => { asked.push([q.days, q.filters]); return outcomesOver()(q); } });
  assert.deepEqual(asked, [[30, { trigger: "rule:1" }]]);
  const card = openedPart(doc, "wa1c-delivered");
  const link = /href="([^"]*\/runs\/outcomes[^"]*)"/.exec(card)[1].replaceAll("&amp;", "&");
  assert.deepEqual(parsePageQuery("outcomes", new URLSearchParams(link.split("?")[1])).query, { days: 30, trigger: "rule:1" });
  assert.match(rowOf(card, "Paid, all its runs"), /^\$24\.80, 41 runs$/);
  assert.match(rowOf(card, "On plans, all its runs"), /^\$9\.40 at list price, not paid$/, "a plan's use is no money paid");
  assert.ok(rowOf(card, "Merged"));
  // Neither failure takes the other, and neither is a zero.
  const unread = openedPart(await AUTOMATION_DRAW["automation-delivered-unread.viewer"](), "wa1c-delivered");
  assert.match(text(unread), /No number is drawn, nor a zero/);
  assert.equal(rowOf(unread, "Paid, all its runs"), "could not be read");
  assert.equal(rowOf(unread, "Merged"), null);
  const early = openedPart(await AUTOMATION_DRAW["automation-delivered-not-started.operator"](), "wa1c-delivered");
  assert.match(text(early), /Not followed yet/);
  assert.match(rowOf(early, "Paid, all its runs"), /^\$24\.80/);
});

test("#1308 an automation on a folder is asked nothing of the forge, and its card says why it counts nothing", async () => {
  let asked = 0;
  const doc = await drawAutomation({ index: 0, outcomes: async (q) => { asked += 1; return outcomesOver()(q); } });
  const card = text(openedPart(doc, "wa1c-delivered"));
  assert.equal(asked, 0);
  assert.match(card, /Its runs work in a folder, not on a forge/);
  assert.doesNotMatch(card, /Merged/);
});

test("#1308 Home's week draws what was merged on each day, no bar for none, and never a zero for a day nobody followed", async () => {
  const week = async (name) => panel(await drawPanelState(name), "p-whc-week");
  const whole = await week("overview-week-merged.operator");
  const bars = [...whole.matchAll(/<rect class="b"[^>]*>/g)].length;
  assert.equal(bars, [...whole.matchAll(/<text class="v"[^>]*>[1-9]\d*<\/text>/g)].length, "a bar for each day with one, and its number");
  assert.match(text(whole), /merged/);
  // The chart itself says it, not its tooltip alone: a 0 on a day with none, never a bar for it.
  assert.deepEqual([...whole.matchAll(/<text class="s" x="\d+" y="112">([^<]*)<\/text>/g)].map((m) => m[1]), ["0", "0", "0"]);
  assert.match(text(whole), /Whether 1 more was merged is not known/, "and why the count is at least");
  const part = await week("overview-week-merged-part.viewer"), titles = [...part.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1]);
  assert.equal(titles.length, 7);
  assert.ok(titles.some((t) => /: at least \d+ merged/.test(t)), titles.join(" | "));
  assert.match(text(part), /at least \d+ merged/);
  assert.match(text(part), /was not followed, so more may have been merged/);
  assert.match(text(part), /This console's own machine does not follow its runs/);
  // A run nobody followed days ago: a day since with none seen has a dash and its words, and no 0.
  const early = await week("overview-week-merged-early.operator");
  const on = [...early.matchAll(/<text class="s" x="\d+" y="112">([^<]*)<\/text>/g)].map((m) => m[1]);
  assert.ok(on.includes("-") && on.filter((v) => v === "0").length < 3, on.join(" "));
  assert.equal([...early.matchAll(/<title>[^<]*merges not known[^<]*<\/title>/g)].length, on.filter((v) => v === "-").length);
  const off = await week("overview-week-not-followed.viewer");
  assert.doesNotMatch(off, /class="b"| merged/, "no bar and no count");
  assert.match(text(off), /does not follow what its runs deliver/);
  // Where nothing was followed yet, the sentence says what a worker starts: its title goes with it.
  const later = text(await week("overview-week-not-started.operator"));
  assert.match(later, /Not followed yet\. A worker of this release starts it by itself/);
  assert.match(text(await week("overview-week-unread.operator")), /The spend by day could not be read/);
});

test("#1308 what one card draws of the numbers holds the page's own rules: a floor, a zero that is not known, and what is missing", () => {
  const ready = { state: "ready", short: false, followedHere: true, coverage: { cut: false, elsewhere: [] }, totals: null };
  const n = { runs: 4, completed: 4, noChange: 0, pullRequests: 3, merged: 3, closedUnmerged: 0, open: 0, firstPass: 3, firstPassUnknown: 0, timeToMergeMs: 1, timeToMergeUnknown: 0, costUnknown: 0, costInDoubt: 0, costPerMergedMicros: 1, notionalPerMergedMicros: 0, mergedNoTouch: 3, touchUnknown: 0, reverted: 0, checksFailed: 0, stable: 1, watching: 1, afterUnknown: 0 };
  const value = (over, key, o = {}) => outcomeNumbers({ ...n, ...over }, { ...ready, ...o }).find((x) => x.key === key).value;
  assert.deepEqual([value({}, "reverted"), value({ afterUnknown: 1 }, "reverted"), value({ afterUnknown: 1 }, "stable")], ["0", "not known", "≥1"]);
  assert.deepEqual([value({ touchUnknown: 1, mergedNoTouch: 2 }, "no-touch"), value({ touchUnknown: 1 }, "merged")], ["≥2", "3"]);
  const none = { merged: 0, firstPass: 0, mergedNoTouch: 0, stable: 0 };
  assert.deepEqual([value(none, "first-pass"), value(none, "first-pass", { short: true })], ["none merged", "not known"]);
  assert.equal(outcomeMisses(ready), null);
  assert.match(text(outcomeMisses({ ...ready, followedHere: false })), /own machine does not follow its runs/);
});

test("#1308 a live tick of Runs keeps the numbers the page was opened with, and reads none again", async () => {
  let asked = 0;
  const deps = { now: () => NOW, env: {}, fleet: { parkedCount: async () => 0, runsPage: async () => ({ runs: [], next: null, mirror: "off" }) }, outcomes: async (q) => { asked += 1; return outcomesOver()(q); } };
  const query = parsePageQuery("runs", new URLSearchParams()).query;
  const [opened, tick] = [await loadPageData("runs", query, deps, { role: "operator" }), await loadPageData("runs", query, deps, { role: "operator", live: true })];
  assert.deepEqual([asked, opened.delivered.state, tick.delivered, tick.deliveredKept], [1, "ready", undefined, true]);
  const ids = (await pagePanels("runs", { session: { id: "s", name: "ops", role: "operator" }, query, data: tick, readOnly: false })).map((p) => p.id);
  assert.ok(ids.includes("p-wrsn-all") && !ids.includes("p-wrsn-out"), "the panel is not sent, so the open page keeps it");
});

test("#1308 how many of a day were merged at the first pass, and of how many that is not known, are counted apart", () => {
  const DAY = 86_400_000, world = outcomeWorld(), report = outcomeReport(world, { days: 90 });
  const d = deliveredIn(report, { sinceMs: world.now - 7 * DAY, nowMs: world.now });
  const sum = (key) => Object.values(d.passByDay).reduce((n, day) => n + day[key], 0);
  const inWeek = report.pulls.filter((p) => p.delivery === "merged" && p.mergedAt > world.now - 7 * DAY);
  assert.deepEqual([sum("yes"), sum("unknown")], [inWeek.filter((p) => p.firstPass === true).length, inWeek.filter((p) => p.firstPass === null).length]);
  assert.ok(sum("yes") > 0 && sum("yes") < d.merged, "one was merged after another push");
  const doubt = { ...report, pulls: report.pulls.map((p) => ({ ...p, firstPass: p.firstPass === true ? null : p.firstPass })) };
  assert.equal(Object.values(deliveredIn(doubt, { sinceMs: world.now - 7 * DAY, nowMs: world.now }).passByDay).reduce((n, day) => n + day.unknown, 0), sum("yes"));
});

test("#1308 Spend's Merged opens Outcomes over its own days and project, and is no link where nothing was read", async () => {
  const merged = (doc) => /href="(\/runs\/outcomes[^"]*)"/.exec(panel(doc, "p-ws-tiles") || String(doc))?.[1].replaceAll("&amp;", "&") ?? null;
  const link = merged(await drawPanelState("spend-populated.operator"));
  assert.ok(parsePageQuery("outcomes", new URLSearchParams(link.split("?")[1])).query.days, link);
});

test("#1308 an automation's page and one project's Runs say that they may miss a run whose own record is gone", async () => {
  const world = outcomeWorld(), lost = world.records.find((r) => r.project === "web").jobId;
  const gone = { ...world, records: world.records.filter((r) => r.jobId !== lost) };
  for (const [over, merged] of [[world, /^\d+/], [gone, /^≥\d+/]]) {
    // Another automation's run, as the test knows it; the page cannot.
    assert.match(rowOf(openedPart(await drawAutomation({ outcomes: outcomesOver(over) }), "wa1c-delivered"), "Merged"), merged);
    const { query } = parsePageQuery("runs", new URLSearchParams({ project: "docs" }));
    const data = await loadPageData("runs", query, { fleet: { snapshot: async () => null }, now: () => NOW, outcomes: outcomesOver(over) }, { role: "viewer" });
    assert.match(countText(data.delivered.totals.merged, data.delivered.short), merged);
  }
});

test("#1308 a run whose own record is gone is said beside the merges it may be of, on Spend and on Home's week", async () => {
  const report = fleetDelivered(fleetRecords()), lost = report.pulls.find((p) => p.mergedAt !== null && p.mergedAt > NOW - 6 * 86_400_000);
  const gone = { ...report, rows: report.rows.map((row) => (lost.runs.includes(row.runId) ? { ...row, project: null, recorded: false } : row)) };
  for (const [delivered, is] of [[report, false], [gone, true]]) {
    const payload = await fleetPayload("spend", { delivered });
    assert.equal(/own records are gone/.test(String(spendEach({ query: {}, role: "viewer", now: NOW, data: { insights: payload } }))), is);
    const data = await loadPageData("overview", {}, { fleet: { snapshot: async () => overviewSnapshot() }, now: () => NOW, insights: async () => payload }, { role: "viewer" });
    assert.equal(data.weekSpend.merged.recordsGone, is);
    assert.equal(/own records are gone/.test(String(homeWeek({ query: {}, role: "viewer", now: NOW, data }))), is);
  }
});

test("#1308 the cards that named the issue draw its numbers in the places their addresses named", async () => {
  for (const [doc, ids] of [[await drawPanelState("runs-full.operator"), ["p-wrsn-out"]], [await AUTOMATION_DRAW["automation.operator"](), ["p-wa1c-did"]], [await drawPanelState("overview-week-merged.operator"), ["p-whc-week"]], [await HISTORY_DRAW["automation-history.operator"](), []]]) {
    for (const id of ids) assert.ok(panel(doc, id), `#${id} still stands`);
    assert.doesNotMatch(String(doc), /[Ww]aits for #1308/);
  }
});
