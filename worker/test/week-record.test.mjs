import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProjects, projectsVersionFor, storedTaskKinds } from "../src/projects.mjs";
import { taskKindOf } from "../src/task-kinds.mjs";
import { WEEK_SHORT, finishOf, parseWeek, weekAfter, weekAt, weekEach, weekCountOf, weekGoalOf, weekOf, weekRecordOf, weekSuggestions } from "../src/week-record.mjs";
import { BY_HAND, FACTS, FOLDER_REF, LABELS, NOW, PROJECT, REF, REPO, ROWS, RULES, RUNS, WEEKS, ZONE, issue, run } from "./helpers/week-world.mjs";

const labels = new Map(Object.entries(LABELS).map(([n, l]) => [REF(n), l]));
const kept = [{ ref: FOLDER_REF, at: Date.parse("2026-11-01T12:00:00Z") }];
const factsOf = (week) => new Map(FACTS(week).map((f) => [f.item, f]));
const counted = (n, more = {}) => weekRecordOf({ project: PROJECT, week: weekOf(WEEKS[n], ZONE), nowMs: NOW, records: RUNS, rules: RULES, rows: ROWS, facts: factsOf(n), labels, kept, ...more });

test("issue #1572: three weeks match the count by hand, each task once and in the week it finished", () => {
	const before = new Set();
	for (const [n, hand] of BY_HAND.entries()) {
		const record = counted(n, { before });
		assert.deepEqual([record.finished, record.paid.micros, record.plan.micros, record.runs], [hand.finished, hand.paid, hand.plan, hand.runs], WEEKS[n]);
		assert.deepEqual([record.short, record.days], [[], []], "nothing is missing");
		for (const t of record.tasks) before.add(t.ref);
		assert.deepEqual(parseWeek(JSON.stringify(record)), record, "it reads back as it was kept");
	}
	assert.equal(counted(2).finished.product, 2, "without the earlier weeks, #1's second pull request would count again");
	assert.deepEqual(counted(2).selfFrom, [{ automation: "Fix main", n: 2 }, { automation: "check (Trigger 4)", n: 1 }]);
});

test("issue #1572: a task that finished on the stroke of a new week is the new week's alone, and a job's pull request is its issue's task", () => {
	const first = weekOf(WEEKS[0], ZONE);
	const at = (ms) => new Map([[REF(9), { ...factsOf(0).get(REF(9)), itemState: "closed", closedAs: "completed", closedAt: ms }]]);
	const products = (n, ms) => counted(n, { facts: at(ms), kept: [] }).finished.product;
	assert.deepEqual([products(0, first.fromMs), products(0, first.toMs - 1), products(0, first.toMs), products(1, first.toMs)], [1, 1, 0, 1]);
	// The pull request of #1 has runs of its own (a review), and facts of its own: one task, by what made its issue.
	const review = run(101, "2026-10-13T09:30:00Z", 0.25, { row: 1 });
	const facts = new Map([...factsOf(0), [REF(101), { ...factsOf(0).get(REF(1)), item: REF(101), type: "pull_request" }]]);
	const week = counted(0, { records: [...RUNS, review], facts });
	assert.deepEqual(week.finished, { product: 2, upkeep: 1, self: 0, none: 0 });
	assert.equal(week.paid.micros, 4_250_000, "what its review cost counts all the same");
});

test("issue #1572: a week is Monday to Monday in the console's zone, and one with a clock change is an hour longer or shorter", () => {
	const hours = (week, zone = ZONE) => { const w = weekOf(week, zone); return (w.toMs - w.fromMs) / 3_600_000; };
	assert.deepEqual(["2026-10-12", "2026-10-19", "2026-03-23"].map((w) => hours(w)), [168, 169, 167]);
	assert.equal(new Date(weekOf("2026-10-26", ZONE).fromMs).toISOString(), "2026-10-25T23:00:00.000Z");
	assert.equal(weekAt(Date.parse("2026-10-25T22:59:59Z"), ZONE).week, "2026-10-19");
	assert.equal(weekAt(Date.parse("2026-10-25T23:00:00Z"), ZONE).week, "2026-10-26");
	assert.equal(weekAt(Date.parse("2026-10-25T23:00:00Z"), "America/New_York").week, "2026-10-19", "still Sunday there");
	// Beirut's clock skips midnight itself, on a Sunday.
	assert.equal(weekOf("2026-03-23", "Asia/Beirut").days[6].fromMs, Date.parse("2026-03-28T22:00:00Z"));
	assert.equal(weekAfter("2026-12-28"), "2027-01-04");
	for (const bad of ["2026-10-13", "2026-02-30", "soon", null]) assert.equal(weekOf(bad, ZONE), null);
	assert.equal(weekOf("2026-10-12", "Mars/Olympus"), null);
});

test("issue #1572: unknown is never zero: a week says what is missing, and which days", () => {
	const cut = counted(1, { wholeFromMs: Date.parse("2026-10-21T10:00:00Z") });
	assert.deepEqual([cut.short, cut.days], [["days-gone", "earlier-runs-gone"], ["2026-10-19", "2026-10-20", "2026-10-21"]], "the day a history begins in is not whole either");
	assert.deepEqual(counted(1, { wholeFromMs: Date.parse("2026-10-15T00:00:00Z") }).short, ["earlier-runs-gone"], "every day is there, and a task whose runs came before may not be");
	assert.deepEqual(counted(0, { unread: true }).short, ["runs-unread"]);
	const unpriced = counted(0, { records: [...RUNS, run(9, "2026-10-15T08:00:00Z", null, { tokens: null })] });
	assert.deepEqual([unpriced.short, unpriced.paid.floor, unpriced.paid.micros], [["costs-unknown"], true, 4_000_000], "a run nobody could price makes the cost at least what the others say");
	assert.deepEqual(counted(0, { rows: null }).short, ["automations-unread"]);
	assert.deepEqual(counted(0, { plans: null }).short, ["goal-unread"]);
	const noPlans = counted(1, { short: ["plans-unread"] });
	assert.deepEqual([noPlans.short, noPlans.paid.micros, parseWeek(JSON.stringify(noPlans))], [["plans-unread"], null, noPlans], "a plan's use would pass for money paid");
	assert.equal(counted(1, { records: [], short: ["plans-unread"] }).paid.micros, 0, "nothing ran, so nothing was paid");
	const newer = factsOf(0).set(REF(2), { ...issue(2), v: 99 });
	assert.deepEqual([counted(0, { facts: newer }).short, counted(0, { facts: newer }).finished.product], [["tasks-unread"], 1]);
	const unlabelled = new Map([...labels].filter(([ref]) => ref !== REF(3)));
	const third = counted(0, { labels: unlabelled });
	assert.deepEqual([third.short, third.finished], [["labels-unread"], { product: 2, upkeep: 0, self: 0, none: 1 }], "a label a rule before its automation asks for may be on it, so its kind is not said");
	assert.equal(new Set(WEEK_SHORT).size, WEEK_SHORT.length);
});

test("issue #1572: a week whose items were not looked at since it ended waits for the looks, and closed all the same it says so", () => {
	const week = weekOf(WEEKS[0], ZONE);
	const at = (iso) => Date.parse(iso);
	// #9 last ran on 17 October, so its looks end on the 24th.
	const nine = (more) => issue(9, { lastRunAt: at("2026-10-17T08:00:00Z"), ...more });
	const words = (own, more = {}) => { const { record, behind } = weekCountOf({ project: PROJECT, week, nowMs: NOW, records: RUNS, rules: RULES, rows: ROWS, facts: factsOf(0).set(REF(9), own), labels, kept, ...more }); return [behind, record.short]; };
	const unsure = [true, ["tasks-unread"]];
	assert.deepEqual(words(nine({ lookedAt: week.toMs })), [false, []], "looked at since, and still open");
	assert.deepEqual(words(nine({ lookedAt: week.toMs - 1 })), unsure, "it may have merged in the week's last minutes");
	assert.deepEqual(words(nine({ lookedAt: null })), unsure);
	assert.deepEqual(words(nine({ lookedAt: week.toMs - 1 }), { nowMs: week.toMs - 1 }), [true, []], "a week that is not over is behind nobody");
	// Its last run was 10 October: the look of the 17th is its last, inside the week.
	const old = (more) => words(nine({ lastRunAt: at("2026-10-10T08:00:00Z"), ...more }));
	assert.deepEqual(old({ lookedAt: at("2026-10-17T08:00:00Z"), look: "stopped" }), [false, []], "its looks ended as they do, and nobody follows it any more");
	assert.deepEqual(old({ lookedAt: at("2026-10-14T08:00:00Z") }), unsure, "the machine was off from the 14th: whatever came of it by the 17th nobody saw");
	assert.deepEqual(old({ lookedAt: at("2026-10-17T08:00:00Z"), pr: { number: 9, state: "open", closedAt: null, movedAt: at("2026-10-16T08:00:00Z") } }), unsure, "a person's push kept it alive");
	// What no look will ever say is not waited for.
	const never = [false, ["tasks-unread"]];
	assert.deepEqual(words(null), never, "a job ran on it and nothing is kept of it");
	assert.deepEqual(words(nine({ look: "capped", lookedAt: null })), never);
	assert.deepEqual(words(nine({ unreadable: true })), never);
	assert.deepEqual(words(nine({ itemUnread: true })), never, "its forge refused the issue");
	const refused = RUNS.map((r) => (r.target === `${REPO}#9` ? { ...r, budgetReserved: false } : r));
	assert.deepEqual(words(null, { records: refused }), [false, []], "a job refused before it ran did no work on it");
});

test("issue #1572: a task's first merge is when it finished, and its pull request is it, also where only that one's runs are in reach", () => {
	const first = Date.parse("2026-10-13T10:00:00Z");
	const again = { ...factsOf(2).get(REF(1)), firstMergedAt: first };
	assert.deepEqual(finishOf(again), { at: first });
	assert.equal(counted(2, { facts: factsOf(2).set(REF(1), again) }).tasks.some((t) => t.ref === REF(1)), false, "its second pull request is no second task");
	const records = [run(101, "2026-10-13T09:30:00Z", 0.25)];
	const aliases = new Map([[REF(101), REF(1)]]);
	assert.deepEqual(counted(0, { records, aliases, kept: [] }).tasks.map((t) => [t.ref, t.kind]), [[REF(1), "product"]]);
	assert.deepEqual(counted(0, { records, aliases, kept: [], before: new Set([REF(1)]) }).tasks, []);
	const early = run(2, "2026-09-22T08:00:00Z", 1);
	assert.deepEqual(counted(0, { records: [early], kept: [] }).tasks.map((t) => t.ref), [REF(2)], "a run three weeks back is in reach");
	assert.deepEqual(counted(0, { wholeFromMs: Date.parse("2026-09-20T22:00:00Z") }).short, []);
	assert.deepEqual(counted(0, { wholeFromMs: Date.parse("2026-09-20T23:00:00Z") }).short, ["earlier-runs-gone"]);
});

test("issue #1572: an item finished when it merged or was closed as done, never as not planned", () => {
	const at = NOW - 1000;
	const own = (more) => issue(1, { itemState: "closed", closedAt: at, ...more });
	assert.deepEqual(finishOf(own({ closedAs: "completed" })), { at });
	assert.deepEqual(finishOf(own({ closedAs: "closed" })), { at }, "a forge that keeps no reason");
	assert.equal(finishOf(own({ closedAs: "not-planned" })), null);
	assert.equal(finishOf(own({})), null, "nobody said how");
	assert.deepEqual(finishOf(own({}), { closedAt: at - 5, reason: "completed" }), { at: at - 5 }, "the roadmap's read did");
	assert.equal(finishOf(own({ closedAs: "completed" }), { closedAt: at, reason: "not-planned" }), null);
	assert.deepEqual(finishOf(issue(1, { pr: { number: 2, state: "merged", closedAt: at } })), { at }, "merged, with its issue left open");
	assert.equal(finishOf(issue(1, { pr: { number: 2, state: "closed", closedAt: at } })), null);
	assert.deepEqual(finishOf({ v: 1, type: "pull_request", itemState: "closed", closedAt: at, pr: { number: 1, state: "closed", closedAt: at } }), null);
	assert.deepEqual(finishOf({ v: 99, type: "issue" }), { newer: true });
	assert.equal(finishOf(null), null);
});

test("issue #1572: the goal's tasks that are done, of all, and how many moved in the week", () => {
	const week = weekOf(WEEKS[2], ZONE);
	const task = (closedAt, state = "made") => ({ state, ...(closedAt ? { closedAt } : {}) });
	const plan = (more) => ({ state: "open", at: "2026-10-20T08:00:00.000Z", tasks: [task("2026-10-22T08:00:00.000Z"), task("2026-10-28T08:00:00.000Z"), task(), task(null, "refused")], ...more });
	assert.deepEqual(weekGoalOf([plan()], week), { done: 2, of: 4, moved: 1 });
	assert.deepEqual(weekGoalOf([plan({ state: "done", endedAt: "2026-10-24T08:00:00.000Z" }), plan({ state: "expired" }), plan({ at: "2026-11-02T08:00:00.000Z" })], week), null, "one that ended before the week, one that never began, one made after it");
	assert.deepEqual(weekGoalOf([plan({ state: "closed", endedAt: "2026-10-27T08:00:00.000Z" })], week), { done: 2, of: 4, moved: 1 });
	assert.equal(weekGoalOf([], week), null);
});

test("issue #1572: what each product task cost is two amounts, and a week without one has none", () => {
	assert.deepEqual(weekEach(counted(0)), { paidMicros: 2_000_000, planMicros: 0 });
	assert.equal(weekEach(counted(1)), null);
	const unpaid = counted(0); unpaid.paid.micros = null;
	assert.deepEqual(weekEach(unpaid), { paidMicros: null, planMicros: 0 });
});

test("issue #1572: at most two suggestions, each from a fixed rule over the counts", () => {
	const third = counted(2);
	const open = [{ id: "a", unblocks: [] }, { id: "b", unblocks: [REF(9)] }];
	assert.deepEqual(weekSuggestions(third, { decisions: open }), [{ rule: "self-from", automation: "Fix main", n: 2, of: 3 }, { rule: "decision", id: "b", holds: 1 }]);
	assert.deepEqual(weekSuggestions({ ...third, selfFrom: [{ automation: "x", n: 2 }, { automation: "y", n: 2 }], finished: { ...third.finished, self: 4 } }), [], "half is not most");
	assert.deepEqual(weekSuggestions({ ...third, selfFrom: [{ automation: "x", n: 1 }], finished: { ...third.finished, self: 1 } }), [], "one is no pattern");
});

test("issue #1572: the first rule that fits wins, and labels nobody read leave what comes after them unsaid", () => {
	const fix = { name: "Fix main", id: null };
	assert.deepEqual(taskKindOf(RULES, { labels: ["docs", "bug"] }), { kind: "product", rule: 1, unsure: false });
	assert.deepEqual(taskKindOf(RULES, { labels: [], automation: fix }), { kind: "self", rule: 4, unsure: false });
	assert.deepEqual(taskKindOf(RULES, { labels: null, automation: fix }), { kind: "none", rule: null, unsure: true });
	assert.deepEqual(taskKindOf([RULES[4], RULES[0]], { labels: null, automation: fix }), { kind: "self", rule: 0, unsure: false }, "its rule stands before any on a label");
	assert.deepEqual(taskKindOf(RULES, { labels: [], automation: { name: null, id: "nightly-check" } }).kind, "self");
	assert.deepEqual(taskKindOf([], { labels: null }), { kind: "none", rule: null, unsure: false });
});

test("issue #1572: projects.json takes the rules at version 7 and refuses what would sort nothing, never quoting it", () => {
	const file = (taskKinds, { version = 7, key = "taskKinds" } = {}) => JSON.stringify({ version, projects: [{ id: "web", members: ["github:acme/web"], [key]: taskKinds }] });
	const [web] = parseProjects(file([{ kind: "product", label: " Feature " }, ...RULES.slice(3)]), "p.json");
	assert.deepEqual(storedTaskKinds(web.taskKinds), [{ kind: "product", label: "Feature" }, ...RULES.slice(3)]);
	assert.equal(projectsVersionFor([{ id: "web", taskKinds: web.taskKinds }]), 7);
	assert.equal(Object.hasOwn(parseProjects(file([]), "p.json")[0], "taskKinds"), false, "an empty list is none");
	const refused = (value, why, options) => assert.throws(() => parseProjects(file(value, options), "p.json"), (e) => why.test(e.message) && !/sekrit/.test(e.message), String(why));
	refused([{ kind: "product", label: "a" }], /taskKinds needs "version": 7/, { version: 6 });
	refused([{ kind: "product", label: "a" }], /did you mean "taskKinds"/, { key: "kinds" });
	refused([{ kind: "sekrit", label: "a" }], /rule 1: kind must be product, upkeep, self/);
	refused([{ kind: "product" }], /needs a label or an automation/);
	refused([{ kind: "product", label: "a", automation: "b" }], /one of the two/);
	refused([{ kind: "product", label: "a", sekrit: 1 }], /nothing else/);
	refused([{ kind: "product", label: "sekrit\u202e" }], /its label holds/);
	refused([{ kind: "product", label: "sekrit\nx" }], /one line/);
	refused([{ kind: "product", automation: "" }], /its automation must be/);
	refused([{ kind: "product", label: "Bug" }, { kind: "upkeep", label: "bug" }], /rule 2: an earlier rule looks for the same/);
	refused(Array.from({ length: 51 }, (_, i) => ({ kind: "product", label: `l${i}` })), /at most 50/);
	refused({}, /must be a list/);
});

test("issue #1572: a kept week that does not hold together is no week, and a later release's says so", () => {
	const good = counted(2);
	assert.deepEqual(parseWeek(JSON.stringify({ ...good, v: 2 })), { newer: true });
	for (const bad of [{ week: "2026-10-27" }, { zone: "x" }, { finished: { product: 1 } }, { runs: -1 }, { goal: { done: 3, of: 2, moved: 0 } }, { short: ["sekrit"] }, { tasks: [{ ref: "x", kind: "product" }] }, { paid: null }]) assert.equal(parseWeek(JSON.stringify({ ...good, ...bad })), null, JSON.stringify(bad));
	assert.equal(parseWeek("{"), null);
	assert.equal(Object.hasOwn(parseWeek(JSON.stringify({ ...good, title: "sekrit" })), "title"), false);
});
