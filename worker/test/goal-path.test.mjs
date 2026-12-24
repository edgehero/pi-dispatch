import assert from "node:assert/strict";
import { test } from "node:test";
import { GOAL_PATH_MISSING, GOAL_PATH_STATES, GOAL_PROJECT_MISSING, forecastEnd, goalPath } from "../src/goal-path.mjs";
import { dayNumberOf } from "../src/project-goal.mjs";
import { roadmapFactsOf } from "../src/roadmap-collect.mjs";

// Issue #1363: the path to a goal and its slack, by forecasts the roadmaps hold and never by a guess.

const day = dayNumberOf;
const ref = (repo, n) => `github:acme/${repo}#${n}`;
const item = (repo, n, blockedBy = [], extra = {}) => ({ ref: ref(repo, n), member: `github:acme/${repo}`, kind: "issue", blockedBy, blocks: [], ...extra });
const facts = (repo, items, extra = {}) => ({ repos: [{ member: `github:acme/${repo}`, state: "read" }], items, done: [], ...extra });
const roadmap = (lanes, forecast = {}) => ({ lanes: { now: [], next: [], later: [], notPlanned: [], ...lanes }, forecast });
const on = (start, days) => ({ start, days });

/** The WorkTimeline card's own: api#131 waits for a person, api#140 waits for it, billing#270 for that, the launch on 15 Jan. */
const card = ({ api = {}, billing = {}, apiFacts, billingFacts } = {}) => [
	{ id: "api", roadmap: roadmap({ now: [ref("api", 131)], next: [ref("api", 140)] }, { [ref("api", 131)]: on("2027-01-02", 1), [ref("api", 140)]: on("2027-01-03", 2), ...api }), facts: apiFacts ?? facts("api", [item("api", 131), item("api", 140, [ref("api", 131)])]) },
	{ id: "billing", roadmap: roadmap({ next: [ref("billing", 270)] }, { [ref("billing", 270)]: on("2027-01-05", 3), ...billing }), facts: billingFacts ?? facts("billing", [item("billing", 270, [ref("api", 140)])]) },
];
const at = (projects, today = "2027-01-01", dates = ["2027-01-15"]) => goalPath({ dates, today: day(today), projects });
const refsOf = (got) => got.path.map((row) => row.ref);

test("the card's path: in the order the links give, across projects, with the days left to the goal's date", () => {
	const got = at(card());
	assert.deepEqual([got.state, got.days, got.date], ["slack", 7, day("2027-01-15")]);
	assert.deepEqual(got.path, [{ ref: ref("api", 131), project: "api", end: day("2027-01-03"), after: [] }, { ref: ref("api", 140), project: "api", end: day("2027-01-05"), after: [ref("api", 131)] }, { ref: ref("billing", 270), project: "billing", end: day("2027-01-08"), after: [ref("api", 140)] }]);
	assert.deepEqual([got.missing, got.projects], [[], []]);
	assert.deepEqual(refsOf(at(card().reverse())), refsOf(got), "the links order it, not the file");
});

test("work that ends where the goal's day begins leaves none, and one day more is one day late", () => {
	const billing = (days) => card({ billing: { [ref("billing", 270)]: on("2027-01-05", days) } });
	assert.deepEqual([at(billing(10)).state, at(billing(10)).days], ["slack", 0]);
	assert.deepEqual([at(billing(11)).state, at(billing(11)).days], ["late", 1]);
	assert.deepEqual([at(billing(9)).state, at(billing(9)).days], ["slack", 1]);
});

test("an item without a forecast makes the slack not known, and is named: no guess is counted", () => {
	const got = at(card({ api: { [ref("api", 140)]: undefined } }));
	assert.deepEqual([got.state, got.days], ["unknown", null]);
	assert.deepEqual(got.missing, [{ ref: ref("api", 140), why: "no-forecast" }]);
	assert.equal(got.path.length, 3, "the path itself is still known");
	for (const bad of [on("2027-02-30", 2), on("2027-01-05", 0), on("2027-01-05", 1.5), on("2027-01-05", 100000), { start: "2027-01-05" }]) assert.equal(forecastEnd(bad), null, JSON.stringify(bad));
});

test("a forecast that ended with its item still open is none any more", () => {
	const got = at(card(), "2027-01-03");
	assert.deepEqual([got.state, got.missing], ["unknown", [{ ref: ref("api", 131), why: "forecast-passed" }]]);
	assert.equal(at(card(), "2027-01-02").state, "slack", "the day it runs on is not over");
});

test("the goal's own day is not past; the day after is, whatever is missing", () => {
	const late = card({ api: { [ref("api", 131)]: on("2027-01-14", 3) }, billing: { [ref("billing", 270)]: on("2027-01-15", 5) } });
	assert.equal(at(late, "2027-01-15").state, "unknown", "api#140's forecast went by");
	const fresh = [{ id: "api", roadmap: roadmap({ now: [ref("api", 131)] }, { [ref("api", 131)]: on("2027-01-15", 2) }), facts: facts("api", [item("api", 131)]) }];
	assert.deepEqual([at(fresh, "2027-01-15").state, at(fresh, "2027-01-15").days], ["late", 2]);
	assert.deepEqual([at(card(), "2027-01-16").state, at(card(), "2027-01-16").days], ["past", 1]);
	assert.deepEqual([at(card({ api: { [ref("api", 140)]: undefined } }), "2027-01-20").state, at(card(), "2027-01-20").days], ["past", 5]);
});

test("days are calendar days over a clock change", () => {
	// Europe's clocks go forward on 28 March 2027 and back on 31 October 2027.
	for (const [from, to] of [["2027-03-26", "2027-03-30"], ["2027-10-29", "2027-11-02"]]) {
		const got = at([{ id: "api", roadmap: roadmap({ now: [ref("api", 1)] }, { [ref("api", 1)]: on(from, 1) }), facts: facts("api", [item("api", 1)]) }], from, [to]);
		assert.deepEqual([got.state, got.days], ["slack", 3], from);
	}
});

test("what blocks an item on the path is on it from any lane, and what nothing waits for in Later is not", () => {
	const projects = [{ id: "api", roadmap: roadmap({ now: [ref("api", 1)], later: [ref("api", 2), ref("api", 3)] }, { [ref("api", 1)]: on("2027-01-06", 2), [ref("api", 2)]: on("2027-01-04", 2) }), facts: facts("api", [item("api", 1, [ref("api", 2)]), item("api", 2), item("api", 3)]) }];
	assert.deepEqual(refsOf(at(projects)), [ref("api", 2), ref("api", 1)]);
	assert.equal(at(projects).state, "slack");
});

test("a closed item is off the path, by what closed or by a repository read whole; nothing left is reached", () => {
	const gone = (extra) => [{ id: "api", roadmap: roadmap({ now: [ref("api", 1)] }), facts: facts("api", [], extra) }];
	assert.equal(at(gone()).state, "reached");
	assert.equal(at(gone(), "2027-02-01").state, "reached", "past the date too");
	const cut = { repos: [{ member: "github:acme/api", state: "read", cut: true }] };
	assert.deepEqual([at(gone(cut)).state, at(gone(cut)).missing.map((m) => m.why)], ["unknown", ["item-unread", "no-forecast"]]);
	assert.equal(at(gone({ ...cut, done: [{ ref: ref("api", 1) }] })).state, "reached");
	assert.equal(at([{ ...gone()[0], facts: null }]).state, "unknown", "no read yet");
});

test("a link that was not read, and a blocker no read can judge, make it not known", () => {
	const unread = card({ apiFacts: facts("api", [item("api", 131, [], { linksUnread: true }), item("api", 140, [ref("api", 131)])]) });
	assert.deepEqual([at(unread).state, at(unread).missing], ["unknown", [{ ref: ref("api", 131), why: "links-unread" }]]);
	const elsewhere = card({ apiFacts: facts("api", [item("api", 131, [ref("web", 9)]), item("api", 140, [ref("api", 131)])]) });
	assert.deepEqual(at(elsewhere).missing, [{ ref: ref("api", 131), why: "blocker-unread", on: [ref("web", 9)] }]);
	const many = card({ apiFacts: facts("api", [item("api", 131, Array.from({ length: 21 }, (_, i) => ref("api", 1000 + i))), item("api", 140, [ref("api", 131)])]) });
	assert.deepEqual(at(many).missing, [{ ref: ref("api", 131), why: "links-unread" }]);
});

test("the facts keep that an item's links were not read whole", () => {
	const kept = roadmapFactsOf({ items: [{ ...item("api", 1), linksUnread: true }, item("api", 2)], repos: [] }, 0);
	assert.deepEqual(kept.items.map((i) => i.linksUnread), [true, undefined]);
});

test("a project whose roadmap is unread, or that keeps none, makes it not known and is named", () => {
	const got = at([...card(), { id: "docs", roadmap: null, facts: null }, { id: "ops", unread: true, roadmap: null, facts: null }]);
	assert.deepEqual([got.state, got.projects], ["unknown", [{ id: "docs", why: "none" }, { id: "ops", why: "unread" }]]);
	assert.equal(got.path.length, 3);
});

test("two dates for one goal give no slack, and none is picked", () => {
	const got = at(card(), "2027-01-01", ["2027-01-15", "2027-02-01"]);
	assert.deepEqual([got.state, got.days, got.date, got.path.length], ["dates", null, null, 3]);
	assert.equal(at(card(), "2027-01-01", ["2027-01-15", "2027-01-15"]).state, "slack");
});

test("a ring of links is drawn in lane order and never loops; an item two projects hold takes the later forecast", () => {
	const ring = [{ id: "api", roadmap: roadmap({ now: [ref("api", 1), ref("api", 2)] }, { [ref("api", 1)]: on("2027-01-02", 1), [ref("api", 2)]: on("2027-01-03", 1) }), facts: facts("api", [item("api", 1, [ref("api", 2)]), item("api", 2, [ref("api", 1)])]) }];
	assert.deepEqual(refsOf(at(ring)), [ref("api", 1), ref("api", 2)]);
	const both = [...ring, { id: "web", roadmap: roadmap({ now: [ref("api", 2)] }, { [ref("api", 2)]: on("2027-01-10", 2) }), facts: null }];
	assert.deepEqual([at(both).days, at(both).path.length], [3, 2]);
});

test("every closed word is one the pages have words for", () => {
	assert.deepEqual([GOAL_PATH_MISSING.length, GOAL_PROJECT_MISSING.length, GOAL_PATH_STATES.length], [5, 2, 6]);
});
