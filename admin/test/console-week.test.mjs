// The week and What it learned on Runs > Outcomes, last week on a project's Overview, and the rules that sort a task (issue #1572, epic #1327).
import test from "node:test";
import assert from "node:assert/strict";
import { WEEK_SHORT } from "@edgehero/pi-dispatch/week-record";
import { pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { LEARN_WORDS, WEEK_WORDS, lastWeekText } from "../src/console/panels/week.mjs";
import { lastWeekShown, weekBounds, weekShown } from "../src/week-view.mjs";
import { LEARNED, WEEK_DRAW, drawOutcomes, weekGot, weekKept, weekNow, WEEK_ROWS } from "./helpers/outcome-goldens.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";

const text = (markup) => cardText(markup).replace(/&#39;/g, "'").replace(/&quot;/g, "\"").replace(/&amp;/g, "&").replace(/ +([.,;:)])/g, "$1");
const panel = (doc, id) => { const d = cardDocument(String(doc)); return d.byId.has(id) ? String(d.within(d.byId.get(id))) : null; };

const said = (doc, id) => text(panel(doc, id) ?? "");
const forms = (markup) => [...String(markup).matchAll(/<form\b[^>]*data-action="([^"]+)"/g)].map((m) => m[1]);

test("#1572 the week draws the card's own numbers, each beside the week before", async () => {
  const doc = await WEEK_DRAW["outcomes-week.operator"]();
  const week = said(doc, "p-wo-week");
  for (const words of [
    "api, Mon 30 Nov to Sun 6 Dec", "The billing launch moved 1 task.", "Product tasks finished 3 4 the week before", "Paid for each one $3.70 $2.20 the week before",
    "Plan use for each one $4.80 at list price; $3.10 the week before", "The pipeline's own tasks 3 2 came from Fix api issues", "Toward The billing launch 13 of 22 12 the week before",
    "1 task fits no rule, so it is not sorted and never product.",
  ]) assert.ok(week.includes(words), `${words}\n${week}`);
  assert.doesNotMatch(week, /at least/i, "a whole week says no at least");
  const markup = panel(doc, "p-wo-week");
  assert.deepEqual([...markup.matchAll(/aria-label="(\d[^"]*)"/g)].map((m) => m[1]), ["3 product, 1 upkeep, 3 the pipeline itself, 1 not sorted", "4 product, 1 upkeep, 1 the pipeline itself", "4 product, 1 upkeep", "2 product, 1 upkeep"], "the newest first");
});

test("#1572 what was paid and what plans carried are never one sum, anywhere on the panel", async () => {
  // Amounts no other number of the panel comes near, so a sum of any two of them would be seen.
  const week = weekGot({ finished: { product: 1, upkeep: 0, self: 0, none: 0 }, paid: { micros: 101_000_000, floor: false, estimated: false }, plan: { micros: 1_010_000_000, unknown: false }, selfFrom: [] });
  week.weeks = [week.weeks[3]].concat(week.weeks.slice(0, 3)).map((w, i) => (i === 3 ? week.weeks[3] : { ...w, record: null }));
  const shown = said(await drawOutcomes("project=api", { week }), "p-wo-week");
  assert.ok(shown.includes("$101.00") && shown.includes("$1010.00"), shown);
  assert.doesNotMatch(shown, /1111|1,111/);
  const none = said(await drawOutcomes("project=api", { week: { ...week, record: { ...week.record, finished: { product: 0, upkeep: 1, self: 0, none: 0 } }, weeks: week.weeks.map((w, i) => (i === 3 ? { ...w, record: { ...week.record, finished: { product: 0, upkeep: 1, self: 0, none: 0 } } } : w)) } }), "p-wo-week");
  assert.match(none, /Paid in all \$101\.00 no product task to divide it by Plan use in all \$1010\.00/);
  assert.doesNotMatch(none, /1111|1,111|for each one|NaN|Infinity/);
});

test("#1572 a week that may be short says at least, why, and which days, and what is a sum over a short count is about", async () => {
  const part = said(await WEEK_DRAW["outcomes-week-part.operator"](), "p-wo-week");
  assert.match(part, /Product tasks finished at least 3/);
  assert.match(part, /Paid for each one about \$3\.70/, "a cost that may be too low over a count that may be too low is neither");
  assert.match(part, /At least, since some of its runs are no longer kept\. And since runs from before it are gone[^.]*\. And since a run could not say what it cost\. Missing, whole or in part: 30 Nov, 1 Dec\./);
  const costs = said(await drawOutcomes("project=api", { week: weekGot({ short: ["costs-unknown"], paid: { micros: 11_100_000, floor: true, estimated: false } }) }), "p-wo-week");
  assert.match(costs, /Product tasks finished 3 .*Paid for each one at least \$3\.70/);
  // The week before says how sure it is too, and no bar calls a count exact that is not.
  const before = weekGot();
  before.weeks[2] = { ...before.weeks[2], record: { ...before.weeks[2].record, short: ["tasks-unread"] } };
  const was = panel(await drawOutcomes("project=api", { week: before }), "p-wo-week");
  assert.match(text(was), /Product tasks finished 3 at least 4 the week before Paid for each one \$3\.70 about \$2\.20 the week before Plan use for each one \$4\.80 at list price; about \$3\.10 the week before/);
  assert.match(text(was), /≈\$2\.20/);
  before.weeks[2].record.short = ["costs-unknown"];
  assert.match(said(await drawOutcomes("project=api", { week: before }), "p-wo-week"), /Product tasks finished 3 4 the week before Paid for each one \$3\.70 at least \$2\.20 the week before/);
  const last = (short) => lastWeekText(lastWeekShown(new Map([["api", { ...weekKept(WEEK_ROWS[3]), short }]]), "api"));
  assert.match(last(["labels-unread"]), /^\d+ tasks finished: .* Each product task: about \$/, "what they were for is open, and how many is not");
  assert.match(last(["tasks-unread"]), /^At least /);
  for (const word of WEEK_SHORT) {
    const one = said(await drawOutcomes("project=api", { week: weekGot({ short: [word] }) }), "p-wo-week");
    assert.doesNotMatch(one, /undefined/, word);
    assert.match(one, /At least, since /, word);
  }
});

test("#1572 every state says what it is, and none of them a zero nobody counted", async () => {
  const state = async (name) => said(await WEEK_DRAW[`outcomes-week-${name}.operator`](), "p-wo-week");
  assert.match(await state("no-product"), /Product tasks finished 0 .*Paid in all \$11\.10/);
  assert.match(await state("unsorted"), /Nothing is sorted yet: no rule says what these tasks were for\. Say what a label means in api's settings\./);
  const noGoal = await state("no-goal");
  assert.match(noGoal, /3 product tasks finished\./);
  assert.doesNotMatch(noGoal, /Toward/);
  const now = await state("now");
  assert.match(now, /so far\./);
  assert.doesNotMatch(now, /the week before/, "a week that is not over is compared with nothing");
  assert.ok((await state("none")).includes(WEEK_WORDS.none));
  assert.ok((await state("unread")).includes(WEEK_WORDS.unread));
  assert.doesNotMatch(`${await state("none")}${await state("unread")}`, /\$0|Paid for/);
  const newer = said(await drawOutcomes("project=api", { week: weekGot({}, { record: { newer: true } }) }), "p-wo-week");
  assert.ok(newer.includes(WEEK_WORDS.newer));
  assert.ok(said(await drawOutcomes("", { projects: [] }), "p-wo-week").includes(WEEK_WORDS.noProject));
});

test("#1572 what to change is an operator's and has at most two lines, each with its count and its button", async () => {
  const doc = await WEEK_DRAW["outcomes-week.operator"]();
  const markup = panel(doc, "p-wo-week");
  assert.equal(markup.match(/<ul class="wkr-do">[\s\S]*?<\/ul>/)[0].match(/<li>/g).length, 2);
  assert.match(said(doc, "p-wo-week"), /Look at Fix api issues 2 of the pipeline's 3 own tasks came from it\. Open Fix api issues Decide the price of exports D1 holds 1 task\. Decide/);
  assert.match(markup, /href="\/projects\/api\/settings\/kinds"/);
  const viewer = await WEEK_DRAW["outcomes-week.viewer"]();
  assert.match(said(viewer, "p-wo-week"), /Product tasks finished 3/);
  assert.doesNotMatch(said(viewer, "p-wo-week"), /What to change|Fix api issues|Decide/);
  assert.doesNotMatch(said(await drawOutcomes("project=api&week=2026-11-09", { week: { ...weekGot(), week: "2026-11-16" } }), "p-wo-week"), /Look at Fix api/, "an older week cannot be changed any more");
});

test("#1572 whose week and which are a closed form in the address, and the panel's links keep the rest", async () => {
  const q = (s) => parsePageQuery("outcomes", new URLSearchParams(s));
  const full = "days=30&by=model&week=2026-11-30&of=api";
  assert.deepEqual(q(pageQueryString("outcomes", q(full).query)).query, { days: 30, by: "model", week: "2026-11-30", of: "api" });
  assert.equal(q("week=now").query.week, "now");
  for (const bad of ["week=2026-12-01", "week=last", "week=2026-13-07", "week=<b>", "of=Not%20one", "of=~"]) assert.ok(q(bad).refusal, bad);
  const links = (doc) => [...panel(doc, "p-wo-week").matchAll(/href="(\/runs\/outcomes[^"]*)"/g)].map((m) => q(m[1].replaceAll("&amp;", "&").split("#")[0].split("?")[1] ?? "").query);
  const narrowed = links(await drawOutcomes("days=30&project=api"));
  assert.deepEqual(narrowed.map((x) => x.week ?? null), ["2026-11-23", null, "now"]);
  assert.ok(narrowed.every((x) => x.days === 30 && x.project === "api"));
  const any = links(await drawOutcomes("days=30"));
  assert.deepEqual(any.filter((x) => x.of).map((x) => x.of), ["api", "docs"], "the file's first project, and a way to each of the others");
  let asked = null;
  await drawOutcomes("of=docs&week=now", { week: (a) => { asked = a; return weekNow(); } });
  assert.deepEqual([asked.project.id, asked.week], ["docs", "now"]);
  await drawOutcomes("project=web&of=docs", { week: (a) => { asked = a; return weekGot(); } });
  assert.deepEqual([asked.project.id, asked.week], ["web", null], "what the page is narrowed to comes first");
});

test("#1327 a pattern says its pull requests and proposes one change, previewed first, for an operator alone", async () => {
  const doc = await WEEK_DRAW["outcomes-week.operator"]();
  assert.match(said(doc, "p-wo-learn"), /Pull requests from Fix api issues that touched db\/migrations were reverted twice in 30 days\. pi proposes: .* acme\/api: #212 reverted, #198 reverted\. It merged 3 pull requests there\./);
  assert.match(said(doc, "p-wo-learn"), /pi proposes: changes under db\/migrations need a person's review before the merge gate\. It applies to Fix api issues only\. .* there\. Preview the change Not now/);
  assert.deepEqual(forms(panel(doc, "p-wo-learn")), ["merge-grant-person", "learned-later"]);
  const viewer = await WEEK_DRAW["outcomes-week.viewer"]();
  assert.ok(said(viewer, "p-wo-learn").includes(LEARN_WORDS.viewer));
  assert.doesNotMatch(viewer, /db\/migrations/, "a folder's name is nowhere on a viewer's page");
  const readOnly = await WEEK_DRAW["outcomes-week-readonly.operator"]();
  assert.match(said(readOnly, "p-wo-learn"), /db\/migrations/);
  assert.deepEqual(forms(panel(readOnly, "p-wo-learn")), []);
  for (const [answer, state] of [["no-grant", "no-product"], ["person", "part"], ["gone", "no-goal"]]) {
    const other = await WEEK_DRAW[`outcomes-week-${state}.operator`]();
    assert.ok(said(other, "p-wo-learn").includes(LEARN_WORDS[answer]), answer);
    assert.deepEqual(forms(panel(other, "p-wo-learn")), ["learned-later"], `${answer}: nothing to preview`);
  }
  const mixed = { ...LEARNED, list: [{ ...LEARNED.list[0], pulls: [{ number: 1, after: "reverted", at: 2 }, { number: 2, after: "checks-failed", at: 1 }, { number: 3, after: "checks-failed", at: 1 }] }] };
  assert.match(said(await drawOutcomes("", { learned: mixed }), "p-wo-learn"), /were reverted once and left main red twice in 30 days/);
  for (const [state, words] of [["unsorted", "none"], ["now", "waits"], ["none", "off"], ["unread", "unread"]]) assert.ok(said(await WEEK_DRAW[`outcomes-week-${state}.operator`](), "p-wo-learn").includes(LEARN_WORDS[words]), state);
});

test("#1572 what a role may read is decided where the week is shown, not where it is drawn", () => {
  const viewer = weekShown(weekGot(), { role: "viewer", goalName: "x", decisions: [{ id: "D1", unblocks: ["a"] }] });
  assert.deepEqual([viewer.selfFrom, viewer.change], [undefined, undefined]);
  assert.doesNotMatch(JSON.stringify(viewer), /Fix api issues|"tasks"/);
  assert.equal(viewer.goal.name, null, "a goal's name is a person's words, for operators (docs/projects.md)");
  assert.deepEqual(weekShown(weekGot(), { role: "operator" }).selfFrom, [{ automation: "Fix api issues", n: 2 }]);
  assert.equal(weekShown(null).state, "unread");
  assert.equal(weekShown(weekGot({}, { record: null })).state, "none");
  assert.deepEqual(weekBounds(Date.parse("2026-12-06T23:30:00Z"), "Europe/Amsterdam"), { now: "2026-12-07", last: "2026-11-30", first: "2025-12-01" }, "Monday has begun in Amsterdam");
  assert.equal(weekBounds(Date.parse("2026-12-06T23:30:00Z"), "UTC").now, "2026-11-30");
});

test("#1572 last week in one sentence, from the kept record alone", () => {
  const of = (record) => lastWeekText(lastWeekShown(new Map([["api", record]]), "api"));
  assert.equal(of(weekKept(WEEK_ROWS[3])), "8 tasks finished: 3 product, 1 upkeep, 3 the pipeline itself, 1 not sorted. Each product task: $3.70 paid, $4.80 on plans at list price.");
  assert.match(of(weekKept(WEEK_ROWS[3], { short: ["days-gone"] })), /^At least 8 tasks/);
  assert.equal(of(weekKept(WEEK_ROWS[3], { finished: { product: 0, upkeep: 0, self: 0, none: 0 } })), "No task finished last week.");
  assert.match(of(weekKept(WEEK_ROWS[3], { finished: { product: 0, upkeep: 0, self: 0, none: 0 }, short: ["runs-unread"] })), /may be missing/);
  assert.match(of(null), /not counted yet/);
  assert.equal(lastWeekText(lastWeekShown(null, "api")), "Last week could not be read.");
});
