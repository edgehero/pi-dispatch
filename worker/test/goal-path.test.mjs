import assert from "node:assert/strict";
import { test } from "node:test";
import { GOAL_PATH_MISSING, GOAL_PATH_STATES, GOAL_PROJECT_MISSING, forecastEnd, goalPath } from "../src/goal-path.mjs";
import { dayNumberOf } from "../src/project-goal.mjs";
import { roadmapFactsOf } from "../src/roadmap-collect.mjs";
import { ROADMAP_ITEMS_MAX, readRoadmapItems } from "../src/roadmap-items.mjs";

// Issue #1363: the path to a goal and its slack, by forecasts the roadmaps hold and never by a guess.

const day = dayNumberOf;
const ref = (repo, n) => `github:acme/${repo}#${n}`;
const item = (repo, n, blockedBy = [], extra = {}) => ({ ref: ref(repo, n), member: `github:acme/${repo}`, kind: "issue", blockedBy, blocks: [], ...extra });
const facts = (repo, items, extra = {}) => ({ repos: [{ member: `github:acme/${repo}`, state: "read" }], items, done: [], ...extra });
const roadmap = (lanes, forecast = {}) => ({ lanes: { now: [], next: [], later: [], notPlanned: [], ...lanes }, forecast });
const on = (start, days) => ({ start, days });

/** The WorkTimelineCalm card's own: api#131 waits for a person, api#140 waits for it, billing#270 for that, the launch on 15 Jan. */
const card = ({ api = {}, billing = {}, apiFacts, billingFacts } = {}) => [
	{ id: "api", roadmap: roadmap({ now: [ref("api", 131)], next: [ref("api", 140)] }, { [ref("api", 131)]: on("2027-01-02", 1), [ref("api", 140)]: on("2027-01-03", 2), ...api }), facts: apiFacts ?? facts("api", [item("api", 131), item("api", 140, [ref("api", 131)])]) },
	{ id: "billing", roadmap: roadmap({ next: [ref("billing", 270)] }, { [ref("billing", 270)]: on("2027-01-05", 4), ...billing }), facts: billingFacts ?? facts("billing", [item("billing", 270, [ref("api", 140)])]) },
];
const at = (projects, today = "2027-01-01", dates = ["2027-01-15"]) => goalPath({ dates, today: day(today), projects });
const refsOf = (got) => got.path.map((row) => row.ref);

test("the card's path: in the order the links give, across projects, with the days left to the goal's date", () => {
	const got = at(card());
	assert.deepEqual([got.state, got.days, got.date], ["slack", 7, day("2027-01-15")]);
	assert.deepEqual(got.path, [{ ref: ref("api", 131), project: "api", end: day("2027-01-03"), after: [] }, { ref: ref("api", 140), project: "api", end: day("2027-01-05"), after: [ref("api", 131)] }, { ref: ref("billing", 270), project: "billing", end: day("2027-01-09"), after: [ref("api", 140)] }]);
	assert.deepEqual([got.missing, got.projects], [[], []]);
	assert.deepEqual(refsOf(at(card().reverse())), refsOf(got), "the links order it, not the file");
});

test("work whose last day is the goal's own is in time with no slack left, and one day more is one day late", () => {
	const billing = (days) => card({ billing: { [ref("billing", 270)]: on("2027-01-05", days) } });
	assert.deepEqual([at(billing(11)).state, at(billing(11)).days], ["slack", 0], "to the 15th");
	assert.deepEqual([at(billing(12)).state, at(billing(12)).days], ["late", 1]);
	assert.deepEqual([at(billing(10)).state, at(billing(10)).days], ["slack", 1]);
	// On the goal's own day, with its work still running that day.
	const today = [{ id: "api", roadmap: roadmap({ now: [ref("api", 1)] }, { [ref("api", 1)]: on("2027-01-14", 2) }), facts: facts("api", [item("api", 1)]) }];
	assert.deepEqual([at(today, "2027-01-15").state, at(today, "2027-01-15").days], ["slack", 0]);
	assert.deepEqual([at(today, "2027-01-16").state, at(today, "2027-01-16").days], ["past", 1]);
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
	assert.deepEqual([at(fresh, "2027-01-15").state, at(fresh, "2027-01-15").days], ["late", 1]);
	assert.deepEqual([at(card(), "2027-01-16").state, at(card(), "2027-01-16").days], ["past", 1]);
	assert.deepEqual([at(card({ api: { [ref("api", 140)]: undefined } }), "2027-01-20").state, at(card(), "2027-01-20").days], ["past", 5]);
});

test("days are calendar days over a clock change", () => {
	// Europe's clocks go forward on 28 March 2027 and back on 31 October 2027.
	for (const [from, to] of [["2027-03-26", "2027-03-30"], ["2027-10-29", "2027-11-02"]]) {
		const got = at([{ id: "api", roadmap: roadmap({ now: [ref("api", 1)] }, { [ref("api", 1)]: on(from, 1) }), facts: facts("api", [item("api", 1)]) }], from, [to]);
		assert.deepEqual([got.state, got.days], ["slack", 4], from);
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
	const closed = at(gone({ ...cut, done: [{ ref: ref("api", 1) }] }));
	assert.deepEqual([closed.state, closed.missing, closed.projects], ["unknown", [], [{ id: "api", why: "items-unread" }]], "the rest of that repository may hold anything");
	assert.equal(at([{ ...gone()[0], facts: null }]).state, "unknown", "no read yet");
});

test("nothing in Now or Next is not nothing left: an item open elsewhere says so, and a repository not read whole is not known", () => {
	const empty = (items, extra) => [{ id: "api", roadmap: roadmap({ later: items.map((i) => i.ref) }), facts: facts("api", items, extra) }];
	const later = at(empty([item("api", 7), item("api", 8)]));
	assert.deepEqual([later.state, later.days, later.path, later.open], ["idle", null, [], 2]);
	assert.equal(at(empty([item("api", 7)]), "2027-02-01").state, "idle", "nor is it late: nobody said the goal needs it");
	// Open and on no lane at all, and in the other project of the goal.
	assert.deepEqual([at([{ id: "api", roadmap: roadmap({}), facts: facts("api", [item("api", 7)]) }]).state, at([...empty([]), { id: "web", roadmap: roadmap({}), facts: facts("web", [item("web", 1)]) }]).state], ["idle", "idle"]);
	assert.deepEqual([at(empty([])).state, at(empty([])).open], ["reached", 0]);
	const repo = (state, extra = {}) => ({ repos: [{ member: "github:acme/api", state: "read" }, { member: "github:acme/docs", state, ...extra }] });
	for (const unread of [repo("unread"), repo("skipped"), repo("no-reader"), repo("read", { cut: true }), { repos: [] }, { cut: true }]) {
		for (const items of [[], [item("api", 7)]]) assert.deepEqual([at(empty(items, unread)).state, at(empty(items, unread)).projects], ["unknown", [{ id: "api", why: "items-unread" }]], JSON.stringify(unread));
	}
});

test("with work on the path, an open item the read left out makes the days not known; links alone, and a folder, leave none out (#1688)", () => {
	const items = [item("api", 131), item("api", 140, [ref("api", 131)])];
	const beside = (row, more = {}) => at(card({ apiFacts: { ...facts("api", items), repos: [{ member: "github:acme/api", state: "read" }, row], ...more } }));
	const docs = (state, extra = {}) => ({ member: "github:acme/docs", state, ...extra });
	for (const row of [docs("unread"), docs("skipped"), docs("no-reader"), docs("read", { cut: true })]) {
		const got = beside(row, { cut: true });
		assert.deepEqual([got.state, got.days, got.path.length, got.missing, got.projects], ["unknown", null, 3, [], [{ id: "api", why: "items-unread" }]], JSON.stringify(row));
	}
	for (const facts_ of [{ repos: [] }, { cut: true }]) assert.equal(at(card({ apiFacts: { ...facts("api", items), ...facts_ } })).state, "unknown", "a cut nobody can place is one");
	assert.deepEqual([docs("read", { cut: true, itemsWhole: true }), docs("read")].map((row) => [beside(row, { cut: row.cut === true }).state, beside(row).days]), [["slack", 7], ["slack", 7]]);
	assert.deepEqual([beside({ member: "local:notes", state: "not-a-repository" }).state, beside({ member: "local:notes", state: "not-a-repository" }).days], ["slack", 7]);
	assert.equal(at(card({ apiFacts: { ...facts("api", items), cut: true, repos: [{ member: "github:acme/api", state: "read", cut: true }] } }), "2027-02-01").state, "past", "a day gone by is known");
});

test("a project with 260 open items: the last of them counts, and one item past the bound makes the days not known (#1688)", async () => {
	// Four items a day from 1 January, and a goal on 1 March: 260 of them end on 6 March.
	const got = async (n) => {
		const all = Array.from({ length: n }, (_, i) => ({ kind: "issue", number: i + 1, title: "t" }));
		const read = await readRoadmapItems({ members: ["github:acme/web"], readerFor: () => async (_repo, { limit }) => ({ items: all.slice(0, limit), cut: n > limit }), now: () => Date.UTC(2026, 11, 28) });
		const forecast = Object.fromEntries(all.map((_, i) => [ref("web", i + 1), on(new Date(Date.UTC(2027, 0, 1 + Math.floor(i / 4))).toISOString().slice(0, 10), 1)]));
		const kept = roadmapFactsOf(read, 0);
		const { state, days, missing, projects } = at([{ id: "web", roadmap: roadmap({ next: read.items.map((i) => i.ref) }, forecast), facts: kept }], "2026-12-28", ["2027-03-01"]);
		return { state, days, missing: missing.length, projects };
	};
	assert.deepEqual(await got(260), { state: "late", days: 5, missing: 0, projects: [] });
	assert.equal((await got(ROADMAP_ITEMS_MAX)).state, "late");
	assert.deepEqual(await got(ROADMAP_ITEMS_MAX + 1), { state: "unknown", days: null, missing: 0, projects: [{ id: "web", why: "items-unread" }] });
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
	const rows = [{ member: "gitlab:acme/a", state: "read", cut: true, itemsWhole: true }, { member: "gitlab:acme/b", state: "read", cut: true }];
	assert.deepEqual(roadmapFactsOf({ items: [], cut: true, repos: rows }, 0).repos, rows, "and of which repository only links went unread (#1688)");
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
	const both = [...ring, { id: "web", roadmap: roadmap({ now: [ref("api", 2)] }, { [ref("api", 2)]: on("2027-01-10", 2) }), facts: facts("web", []) }];
	assert.deepEqual([at(both).days, at(both).path.length], [4, 2]);
});

test("every closed word is one the pages have words for", () => {
	assert.deepEqual([GOAL_PATH_MISSING.length, GOAL_PROJECT_MISSING.length, GOAL_PATH_STATES.length], [5, 3, 7]);
});
