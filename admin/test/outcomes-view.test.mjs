// What the Outcomes page draws, over the worker's one report (issue #1308, REQ-RUN-OUTCOMES): which runs stand behind a number, when a
// count is a floor and when a zero is not known, what each role gets, and each state that has no number at all.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { OUTCOME_KINDS } from "@edgehero/pi-dispatch/outcome-record";
import { readDeliveredByName } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeOutcomeService } from "../src/outcome-view.mjs";
import { OUTCOME_ROWS, OUTCOME_SHOWS, OUTCOME_SPLITS, leftNoChange, outcomeCount, outcomesApi, outcomesView } from "../src/outcomes-view.mjs";
import { NO_CHANGE_WORD, outcomeChangeText, outcomeFirstPassText, outcomeReviewText, notFollowedText, pullText } from "../src/console/outcome-words.mjs";
import { countText, outcomeNumbers } from "../src/console/panels/outcome-parts.mjs";
import { usd } from "../src/console/panels/spend-parts.mjs";
import { durText } from "../src/console/panels/common.mjs";
import { OUTCOME_NAMES, LONG_WORK, fewWorld, missedWorld, outcomeReport, outcomeWorld } from "./helpers/outcome-goldens.mjs";
import { endedOutcome } from "./helpers/run-ended-goldens.mjs";

const viewOf = (query = {}, over = {}, options = {}) => outcomesView(outcomeReport(over.world ?? outcomeWorld(), { days: query.days ?? 7, ...options }), { query, role: over.role ?? "operator", names: OUTCOME_NAMES });
const numbers = (o) => Object.fromEntries(outcomeNumbers(o.totals, o).map((x) => [x.title, x]));

test("#1308 the runs a number lists are the runs that make it: each count agrees with its own list, over every window", () => {
  for (const days of [7, 30, 90]) {
    const { totals } = viewOf({ days });
    const on = (show) => viewOf({ days, show }).list;
    for (const [show, count] of [["pulls", totals.pullRequests], ["merged", totals.merged], ["closed", totals.closedUnmerged], ["open", totals.open], ["first-pass", totals.firstPass], ["no-touch", totals.mergedNoTouch], ["reverted", totals.reverted], ["checks-failed", totals.checksFailed], ["stable", totals.stable], ["no-cost", totals.costUnknown]]) {
      assert.equal(on(show).pulls, count, `${days} days: ${show}`);
      assert.equal(on(show).show, show);
    }
    assert.equal(on("no-change").runs, totals.noChange, `${days} days: no change counts runs`);
    assert.equal(viewOf({ days }).list.runs, totals.runs);
  }
  assert.deepEqual(Object.keys(OUTCOME_SHOWS).length, 11, "a number that is added is added above");
  assert.equal(viewOf({ show: "constructor" }).list.show, null, "a name of the language is no number");
});

test("#1308 a merge whose touches are not known is behind no number of those with none", () => {
  const report = outcomeReport(outcomeWorld(), { days: 7 }), of = () => outcomesView(report, { query: { show: "no-touch" }, role: "operator" }).list;
  const pull = report.pulls.find((p) => p.delivery === "merged" && p.touched === false), was = of();
  pull.touched = null;
  const now = of();
  assert.deepEqual([now.pulls, now.runs], [was.pulls - 1, was.runs - pull.runs.length]);
  assert.ok(now.rows.every((r) => !pull.runs.includes(r.runId)));
});

test("#1308 the list is newest first, 25 a page, and a page past its end is its last", () => {
  const first = viewOf().list, ends = first.rows.map((r) => r.endedAt);
  assert.deepEqual(ends, [...ends].sort((a, b) => b - a));
  assert.deepEqual([first.rows.length, first.part, first.parts, first.runs], [OUTCOME_ROWS, 1, 2, 30]);
  const second = viewOf({ part: 2 }).list;
  assert.deepEqual([second.rows.length, second.part], [5, 2]);
  assert.equal(new Set([...first.rows, ...second.rows].map((r) => r.runId)).size, 30, "no run twice, none left out");
  assert.equal(viewOf({ part: 99 }).list.part, 2);
});

test("#1308 a count nobody can vouch for is at least what it says, and its zero is not known", () => {
  assert.deepEqual([outcomeCount(3, true), outcomeCount(0, true), outcomeCount(0, false)], [{ n: 3, atLeast: true }, { n: null, atLeast: false }, { n: 0, atLeast: false }]);
  assert.deepEqual([countText(3, true), countText(0, true), countText(0, false), countText(3, false)], ["≥3", "not known", "0", "3"]);
  assert.equal(viewOf().short, false, "a followed deployment's numbers are whole");
  // A window the records do not reach back to is whole from there on: no count of it is short.
  const cut = viewOf({ days: 30 }, {}, { fromMs: NOW - 12 * 86_400_000 });
  assert.deepEqual([cut.short, cut.coverage.cut], [false, true]);
  for (const reason of ["run-history-partial", "run-history-unavailable", "outcomes-index-lost", "outcomes-missing", "outcomes-trimmed", "outcomes-newer", "a-reason-to-come"]) assert.equal(viewOf({}, {}, { reasons: [reason] }).short, true, reason);
  // Runs nobody followed.
  const missed = viewOf({}, { world: missedWorld() }), said = numbers(missed);
  assert.equal(missed.short, true);
  assert.match(said.Merged.value, /^≥\d+$/);
  const few = numbers(viewOf({}, { world: fewWorld() }));
  for (const title of ["Merged", "First pass", "Time to merge", "Paid, each merged", "On plans, each merged", "Merged with no touch", "Completed, no change", "Reverted", "Checks failed after", "Stable"]) assert.equal(few[title].value, "not known", title);
  // Where every run was followed and nothing merged, that is what it says, and no zero stands for a share.
  const none = numbers(viewOf({}, { world: outcomeWorld({ rows: [["web", 1, { delivery: "open" }]] }) }));
  assert.deepEqual([none.Merged.value, none["Merge share"].value, none["First pass"].value, none["Paid, each merged"].value, none.Reverted.value], ["0", "none decided", "none merged", "none merged", "none merged"]);
});

test("#1308 what is not known of a merge is said beside its number, and takes the zero away", () => {
  const one = (over) => numbers(viewOf({}, { world: outcomeWorld({ rows: [["web", 1, { delivery: "merged", firstPass: true, checks: { passed: 9, failed: 0 }, review: "approve", after: "watching", usd: 0.4, ...over }]] }) }));
  const known = one({});
  assert.deepEqual([known.Reverted.value, known.Reverted.under, known["Paid, each merged"].value, known["Paid, each merged"].under], ["0", "of 1 merged", "$0.40", "every run on it"]);
  const after = one({ after: "unknown" });
  assert.deepEqual([after.Reverted.value, after["Checks failed after"].value, after.Stable.value, after.Merged.value], ["not known", "not known", "not known", "1"]);
  assert.match(after.Reverted.under, /1 not known/);
  const cost = one({ usd: null })["Paid, each merged"];
  assert.deepEqual([cost.value, cost.under, cost.noCost], ["not known", "1 of 1 with no known cost", true]);
  // What a plan carried is a number of its own, never in what was paid.
  const plan = one({ usd: 0, plan: 1.1 });
  assert.deepEqual([plan["Paid, each merged"].value, plan["On plans, each merged"].value, plan["On plans, each merged"].under], ["$0.00", "$1.10", "at list price, not paid"]);
});

test("#1308 off, not started, unread and an empty window are four states, and none of the first three has a number", () => {
  for (const [state, want] of [["off", "off"], ["not-started", "not-started"], ["unavailable", "unavailable"], ["a-state-to-come", "unavailable"]]) {
    const o = viewOf({}, {}, { state });
    assert.deepEqual([o.state, o.totals, o.list, o.by, o.short], [want, null, null, null, true], state);
  }
  assert.equal(outcomesView(null).state, "unavailable");
  assert.equal(outcomesView(undefined).state, "unavailable");
  const empty = viewOf({}, { world: outcomeWorld({ rows: [] }) });
  assert.deepEqual([empty.state, empty.totals.runs, empty.short], ["ready", 0, false]);
  // Which machine follows its runs is each one's own setting: numbers beside a machine that is off are still numbers.
  const here = viewOf({}, {}, { followedHere: false });
  assert.deepEqual([here.state, here.followedHere, here.totals.runs], ["ready", false, 30]);
});

test("#1308 an agent token gets the numbers and the runs, and no repository, task or pull request's place", () => {
  const seen = viewOf({ by: "repository" }, { role: "agent" });
  assert.equal(seen.by.rows, null);
  assert.deepEqual(seen.totals, viewOf().totals);
  assert.ok(seen.list.rows.every((r) => r.target === null && (r.pull === null || r.pull.repo === null)));
  assert.doesNotMatch(JSON.stringify(seen), /acme\//);
  assert.match(JSON.stringify(viewOf({ by: "repository" }, { role: "viewer" })), /acme\/web/, "a viewer reads every split");
  assert.deepEqual(OUTCOME_SPLITS.map(([key]) => viewOf({ by: key }).by.dimension), OUTCOME_SPLITS.map(([key]) => key));
});

test("#1308 a run left its branch as it was only where it completed and its record says so", () => {
  assert.equal(leftNoChange({ outcome: "completed" }, "none"), true);
  for (const [record, change] of [[{ outcome: "completed" }, "pushed"], [{ outcome: "completed" }, "unknown"], [{ outcome: "completed" }, null], [{ outcome: "completed" }, undefined], [{ outcome: "failed" }, "none"], [{ outcome: "completed", reason: "awaiting-input" }, "none"], [{ outcome: "completed", reason: "awaiting-approval" }, "none"], [null, "none"]]) assert.equal(leftNoChange(record, change), false, JSON.stringify([record, change]));
});

test("#1308 which of a list's runs left no change is one read, and one that failed marks none of them", async () => {
  const kept = { "gh-1": endedOutcome({ runId: "gh-1", head: "b".repeat(40), change: "none", pullRequest: null, openedAt: null, checks: null, checksEditable: null, review: null, delivery: "none" }), "gh-2": endedOutcome({ runId: "gh-2" }) };
  let reads = 0;
  const service = makeOutcomeService({ redis: { mget: async (...keys) => { reads += 1; return keys.flat().map((key) => { const id = Object.keys(kept).find((one) => key.endsWith(one)); return id === undefined ? null : JSON.stringify(kept[id]); }); } } });
  assert.deepEqual([[...await service.unchanged(["gh-1", "gh-2", "gh-3"])], reads], [["gh-1"], 1]);
  assert.deepEqual([...await makeOutcomeService({ redis: { mget: async () => { throw new Error("down"); } } }).unchanged(["gh-1"])], []);
});

test("#1308 a word is true of every state it is said of: still to come, asked and not told, and never followed are three", () => {
  const o = endedOutcome();
  assert.deepEqual([outcomeReviewText(null, true), outcomeReviewText(null, false), outcomeReviewText("missing", false), outcomeReviewText("none", false)], ["not read yet", "not known", "gave no verdict", "none"]);
  // A record starts as unknown: before its first look that is not read yet, after one it was asked for and not told.
  const fresh = { ...o, change: "unknown", delivery: "unknown", looks: [] }, looked = { ...fresh, looks: o.looks };
  assert.deepEqual([outcomeChangeText(fresh, true), outcomeChangeText(fresh, false), outcomeChangeText(looked, true)], ["not read yet", "not known", "not known"]);
  assert.deepEqual([outcomeFirstPassText(fresh, true), outcomeFirstPassText(looked, true)], ["not read yet", "not known"]);
  assert.equal(outcomeChangeText({ ...o, head: null }, false), "pushed");
  assert.equal(outcomeFirstPassText({ ...o, delivery: "merged", firstPass: null }, false), "not known");
  assert.equal(outcomeFirstPassText({ ...o, delivery: "none" }, false), null, "a run with no pull request has no first pass to say anything of");
  assert.equal(outcomeFirstPassText({ ...o, delivery: "open" }, true), "not yet: it is told at the merge");
  assert.equal(outcomeFirstPassText({ ...o, delivery: "closed" }, false), "no: it was closed without a merge");
  assert.deepEqual([pullText({ delivery: "open", unread: true }), pullText({ delivery: "open", unread: false }), pullText({ delivery: "merged", firstPass: null, mergedBy: "grant" }), pullText({ delivery: "unknown" })], ["open when last read", "open", "merged, by the merge grant", "not known"]);
  assert.match(notFollowedText("gitlab"), /not followed yet on GitLab/);
  assert.match(notFollowedText("azure"), /not followed yet on Azure DevOps/);
  for (const kind of OUTCOME_KINDS) assert.match(notFollowedText(kind), /no record/);
});

// ---- the same numbers for a dashboard (issue #1312) --------------------------------------------------------------------------------

const KINDS = OUTCOME_NAMES.map((n, i) => ({ ...n, type: ["label", "label", "cron"][i] }));
const apiOf = (query = {}, over = {}, options = {}) => {
  const report = "report" in over ? over.report : outcomeReport(over.world ?? outcomeWorld(), { days: query.days ?? 7, ...(query.project ? { filters: { project: query.project } } : {}), ...options });
  return outcomesApi(outcomesView(report, { query, role: "viewer", names: over.names ?? KINDS, dashboard: true }), { nowMs: NOW, project: query.project ?? null });
};
/** What the page would write of a dashboard's numbers, from the body alone. */
function asDrawn(b, short) {
  const none = short ? "not known" : "none merged", many = (c) => (c.n === null ? "not known" : `${c.atLeast ? "≥" : ""}${c.n}`);
  const pct = (part) => `${Math.round(100 * part)}%`, merged = b.merged.n ?? 0, ofMerged = (text) => (merged === 0 ? none : text);
  return {
    "Pull requests": many(b.pullRequests), Merged: many(b.merged), "Merge share": b.mergeShare.share === null ? (short ? "not known" : "none decided") : pct(b.mergeShare.share),
    "First pass": ofMerged(b.firstPass.share === null ? "not known" : pct(b.firstPass.share)), "Time to merge": ofMerged(b.timeToMerge.medianMs === null ? "not known" : durText(b.timeToMerge.medianMs)),
    "Paid, each merged": ofMerged(b.costPerMerged.paidMicros === null ? "not known" : usd(b.costPerMerged.paidMicros)), "On plans, each merged": ofMerged(b.costPerMerged.planListMicros === null ? "not known" : usd(b.costPerMerged.planListMicros)),
    "Merged with no touch": ofMerged(many(b.mergedNoTouch)), [NO_CHANGE_WORD]: many(b.noChange), Reverted: ofMerged(many(b.reverted)), "Checks failed after": ofMerged(many(b.checksFailed)), Stable: ofMerged(many(b.stable)),
  };
}
const drawnOf = (numbers, o) => Object.fromEntries(outcomeNumbers(numbers, o).map((x) => [x.title, x.value]));

test("#1312 GET /api/outcomes' numbers are the page's, for the same range and project: in all, and in every split", () => {
  const gone = outcomeWorld();
  gone.records = gone.records.filter((_, i) => i !== 2 && i !== 5);
  for (const [name, world] of [["whole", outcomeWorld()], ["in part", missedWorld()], ["few", fewWorld()], ["records gone", gone], ["none", outcomeWorld({ rows: [] })]]) for (const days of [7, 30, 90]) for (const project of [undefined, "api", "~"]) {
    const at = `${name}, ${days} days, ${project ?? "every project"}`, filters = project === undefined ? {} : { project }, query = { days, ...filters };
    const report = outcomeReport(world, { days, filters }), body = apiOf(query, { report });
    const page = (by) => outcomesView(report, { query: { ...query, by }, role: "viewer", names: OUTCOME_NAMES }), all = page("project");
    assert.deepEqual([body.version, body.range, body.project, body.state, body.followedHere], [1, days, project ?? null, "ready", true], at);
    assert.deepEqual([body.coverage.short, body.coverage.fromMs, body.coverage.toMs, body.coverage.elsewhere], [all.short, all.coverage.fromMs, all.coverage.toMs, all.coverage.elsewhere], at);
    assert.deepEqual(asDrawn(body.totals, all.short), drawnOf(all.totals, all), at);
    assert.equal(body.totals.runs.n ?? 0, all.totals.runs, at);
    assert.equal(body.totals.runsOnPullRequests.n ?? 0, all.onPulls, at);
    for (const [key, by, field] of [["byProject", "project", "project"], ["bySkill", "flow", "skill"], ["byModel", "model", "model"], ["byForge", "forge", "forge"], ["byAutomation", "trigger", null]]) {
      const drawn = page(by).by.rows;
      assert.deepEqual(body[key].map((g) => [g.recorded, asDrawn(g, all.short)]), drawn.map((g) => [g.recorded, drawnOf(g, all)]), `${at}, ${key}`);
      if (field !== null) assert.deepEqual(body[key].map((g) => g[field]), drawn.map((g) => g.key), `${at}, ${key}`);
    }
  }
});

test("#1312 a number nobody can vouch for is null or marked in the body, never a zero", () => {
  const few = apiOf({}, { world: fewWorld() });
  assert.deepEqual([few.totals.merged, few.totals.pullRequests, few.totals.reverted, few.totals.costPerMerged], [{ n: null, atLeast: false }, { n: 1, atLeast: true }, { n: null, atLeast: false, notKnown: 0 }, { paidMicros: null, planListMicros: null, of: 0, notKnown: 0, inPart: true }]);
  assert.deepEqual([few.coverage.short, few.coverage.runsNotFollowed], [true, 1]);
  assert.ok(few.coverage.notFollowedFromMs < NOW && few.coverage.reasons.includes("runs-not-followed"));
  // Whole, but one merge is not known to have stood: that number alone is a floor.
  const whole = apiOf();
  assert.deepEqual([whole.coverage.short, whole.totals.merged.atLeast, whole.totals.reverted.atLeast, whole.totals.reverted.notKnown], [false, false, true, 1]);
  assert.deepEqual(apiOf({}, { world: missedWorld() }).coverage.elsewhere, [{ forge: "gitlab", runs: 1 }, { forge: "azure", runs: 1 }], "a forge that is not followed");
  const cut = apiOf({ days: 30 }, {}, { fromMs: NOW - 12 * 86_400_000 }).coverage;
  assert.deepEqual([cut.cut, cut.short, cut.fromMs], [true, false, NOW - 12 * 86_400_000], "from when it is followed");
  assert.equal(apiOf({}, {}, { followedHere: false }).followedHere, false);
  for (const [state, over] of [["off", { options: { state: "off", followedHere: false } }], ["not-started", { options: { state: "not-started" } }], ["unavailable", { options: { state: "unavailable" } }], ["unavailable", { report: null }]]) {
    const { version, asOf, money, range, project, state: said, followedHere, ...numbersOf } = apiOf({}, over, over.options);
    assert.deepEqual([version, asOf, money, range, project, said, followedHere], [1, new Date(NOW).toISOString(), "millionths of a US dollar", 7, null, state, state !== "off"]);
    assert.deepEqual(numbersOf, { coverage: null, totals: null, byProject: null, byAutomation: null, bySkill: null, byModel: null, byForge: null }, `${state}: no number, and no empty list`);
  }
});

test("#1312 no repository, run, pull request or name goes out in the body: an automation is its row and its kind", () => {
  const evil = [{ key: "rule:0", label: "Acme's secret plan", index: 0, type: "label" }, { key: "cron:docs-weekly", label: "docs (Trigger 3)", index: 2, type: "cron" }];
  const world = missedWorld(), body = apiOf({ days: 90 }, { world, names: evil }), said = JSON.stringify(body), report = outcomeReport(world, { days: 90 });
  for (const word of ["acme", "secret plan", "docs-weekly", "docs (", "rule:", "gh-", "repository", ...report.pulls.map((p) => p.key)]) assert.ok(!said.toLowerCase().includes(word.toLowerCase()), word);
  assert.ok(report.pulls.length > 20 && report.pulls.every((p) => !said.includes(`"number":${p.number}`)));
  const places = body.byAutomation.map((g) => [g.row, g.kind]);
  assert.ok(places.some(([row, kind]) => row === 1 && kind === "label"), "as the triggers file has it now");
  assert.ok(places.some(([row, kind]) => row === 2 && kind === null), "one that is gone from the file keeps its recorded row");
  const cron = outcomeWorld({ rows: [[{ project: "docs", target: "acme/docs", forge: "github", triggerIndex: null, flow: "fix", provider: "openrouter", model: "qwen3-coder" }, 1, { delivery: "none", usd: 0.1 }]] });
  cron.records[0] = { ...cron.records[0], kind: "github" };
  assert.deepEqual(apiOf({}, { world: cron }).byAutomation.map((g) => [g.row, g.kind, g.recorded]), [[null, null, true]], "a run of no automation");
  assert.equal(apiOf({}, { world: outcomeWorld({ rows: [[LONG_WORK, 0.5, { delivery: "none", usd: 1 }]] }) }).byProject[0].project, LONG_WORK.project);
});

test("#1312 an automation's kind is what the triggers file says of its row, read with its name", async () => {
  const triggersPath = join(tempDir("outcomes-names-"), "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } }, { on: { type: "cron", id: "docs-weekly", pattern: "0 6 * * 1" }, run: { kind: "local", folder: "/srv/docs", flow: "docs", task: "T" } }] }));
  const { names } = await readDeliveredByName({ triggersPath, url: "redis://127.0.0.1:1", env: {}, now: () => NOW, redisFn: () => { throw new Error("no store here"); } });
  assert.deepEqual(names.map(({ key, index, type }) => [key, index, type]), [["rule:0", 0, "label"], ["cron:docs-weekly", 1, "cron"]]);
});

test("#1606 what a merged one took of a plan's credit stands beside what was paid, on the page and in the body, and nowhere where none did", () => {
  const report = outcomeReport(outcomeWorld(), { days: 7 }), of = () => outcomesView(report, { query: {}, role: "operator", names: OUTCOME_NAMES });
  const body = () => outcomesApi(outcomesView(report, { query: {}, role: "viewer", names: KINDS, dashboard: true }), { nowMs: NOW });
  const was = of(), paid = numbers(was)["Paid, each merged"];
  assert.equal(JSON.stringify(body()).includes("redit"), false);
  report.totals.creditPerMergedMicros = 420_000;
  const now = of(), said = numbers(now)["Paid, each merged"];
  assert.equal(said.value, paid.value, "it is in no paid number");
  assert.match(said.under, /^and \$0\.42 of included credit/);
  assert.equal(body().totals.costPerMerged.includedCreditMicros, 420_000);
});
