import assert from "node:assert/strict";
import { test } from "node:test";
import { goalOrder, heldUp, partKey, tasksWithoutGoal } from "../src/goal-state.mjs";
import { DAY_MS, costOf, standing } from "../src/goal-read.mjs";
import { changeOf, turnOf, turnSays } from "../src/goal-turn.mjs";
import { fileGoalId, goalRecordOf, goalsOf, planGoalId } from "../src/goals.mjs";
import { goalEventOf } from "../src/goal-story.mjs";

// 21 December 2026, 15:00.
const NOW = Date.UTC(2026, 11, 21, 15);
const TODAY = Math.floor(NOW / DAY_MS);
const day = (n) => new Date((TODAY + n) * DAY_MS).toISOString().slice(0, 10);
const id = (n) => `g${String(n).padStart(12, "0")}`;
const ref = (n) => `github:acme/api#${n}`;
const OPS = { at: NOW + 1, by: "sam", role: "person" };
const goal = (n, more = {}) => goalRecordOf({ v: 1, id: id(n), name: `Goal ${n}`, helps: [], projects: ["api"], parts: [], made: { at: 1, by: "ops", role: "person" }, ...more });
const PROJECTS = [{ id: "api", members: ["github:acme/api"], roadmap: { mode: "propose" }, progress: { parts: [{ id: "exports", name: "Exports", label: "area:exports" }] } }];
const PLAN = { id: "0123456789abcdef", project: "api", state: "open", goal: "Refunds are right", by: null, at: "2026-12-10T00:00:00.000Z", who: { by: "ops", via: "console" }, tasks: [{ n: 1, state: "made", ref: ref(20) }] };

/**
 * One read as goal-read.mjs gives it. `tasks` `{ n: { lane, start, days, by, labels, goal } }`: each open, on its lane, with its forecast from `start` days from now.
 */
function readOf({ goals = [], tasks = {}, done = [], parts = {}, holds = [], work = {}, kept = new Map(), was = {}, plans = [], cut = false, at = NOW, set = new Map(), projects = PROJECTS, unread = [], sorted = new Map() } = {}) {
	const lanes = { now: [], next: [], later: [], notPlanned: [] };
	const forecast = {};
	for (const [n, t] of Object.entries(tasks)) {
		lanes[t.lane ?? "now"].push(ref(n));
		if (t.days !== undefined) forecast[ref(n)] = { start: day(t.start ?? 0), days: t.days };
	}
	const items = Object.entries(tasks).map(([n, t]) => ({ ref: ref(n), kind: "issue", member: "github:acme/api", blockedBy: (t.by ?? []).map(ref), blocks: [], closes: [], children: [], labels: t.labels ?? [] }));
	const all = goalsOf({ stored: goals, projects, plans });
	for (const g of unread) all.delete(g);
	return {
		at, today: Math.floor(at / DAY_MS), rev: "4", unread, sorted, stored: new Map(goals.map((g) => [g.id, g])), goals: all,
		set: new Map([...Object.entries(tasks).filter(([, t]) => t.goal !== undefined).map(([n, t]) => [ref(n), { goal: t.goal === null ? null : id(t.goal), by: "sam", role: "person", at: 1 }]), ...set]),
		kept, done: new Map(Object.entries(was)), projects, plans,
		reads: [{ id: "api", roadmap: { lanes, forecast }, facts: { cut, items, done: done.map((n) => ({ ref: ref(n), closedAt: NOW - 1000, reason: "completed" })), repos: [{ member: "github:acme/api", state: "read", ...(cut && { cut }) }] } }],
		parts: new Map(Object.entries(parts).map(([part, state]) => [partKey("api", part), { state, since: NOW - 500 }])), work: new Map(Object.entries(work).map(([n, f]) => [ref(n), f])), paths: new Map(), holds, ran: new Set(Object.keys(work).filter((n) => work[n].runs > 0).map(ref)),
	};
}
const rows = (read) => standing(read).goals;
const says = (read, n = 1) => { const row = rows(read).get(id(n)); return [row.state, row.slack.word, row.slack.days]; };
/** The read after a look at `read`: what was kept is what that look kept. */
const later = (first, options) => { const turn = turnOf(readOf(first)); return readOf({ ...first, ...options, kept: turn.read.kept, sorted: turn.read.sorted, was: Object.fromEntries(turn.read.done), at: options.at ?? NOW + 600_000 }); };
const linesOf = (read) => turnOf(read).write.events.map(({ at, ...e }) => e);

test("the slack is a number only where every task on the path has a forecast", () => {
	const g = (more) => goal(1, { day: day(10), ...more });
	const task = { goal: 1, start: 0, days: 5 };
	assert.deepEqual(says(readOf({ goals: [g()], tasks: { 1: task } })), ["none", "slack", 6], "its own day is one to work on");
	assert.deepEqual(says(readOf({ goals: [g()], tasks: { 1: { ...task, days: 11 } } })), ["none", "slack", 0]);
	assert.deepEqual(says(readOf({ goals: [g()], tasks: { 1: { ...task, days: 14 } } })), ["late", "late", -3]);
	assert.deepEqual(says(readOf({ goals: [g()], tasks: { 1: task, 2: { goal: 1 } } })), ["none", "unknown", null]);
	assert.deepEqual(says(readOf({ goals: [g()], tasks: { 1: task, 2: { goal: 1, lane: "later" } } })), ["none", "later", null], "one in Later has no turn yet");
	assert.deepEqual(says(readOf({ goals: [g()], tasks: { 1: task, 2: { goal: 1, lane: "notPlanned" } } })), ["none", "slack", 6]);
	assert.deepEqual(says(readOf({ goals: [goal(1)], tasks: { 1: task } })), ["none", "none", null]);
	assert.deepEqual(says(readOf({ goals: [g({ day: day(-2) })], tasks: { 1: { goal: 1 } } })), ["late", "past", -2], "late whatever is missing");
	assert.deepEqual(says(readOf({ goals: [g()], tasks: { 1: task, 2: { goal: null, start: 5, days: 9 } } })), ["none", "slack", 6]);
	assert.deepEqual(says(readOf({ goals: [g()], tasks: { 1: { ...task, by: [2] }, 2: { goal: null, start: 5, days: 9 } } })), ["late", "late", -3], "what blocks a task of it is on its path");
});

test("a project no task of which has a goal counts whole, and a plan's own tasks do not end that", () => {
	const g = goal(1, { day: day(10) });
	const tasks = { 1: { start: 0, days: 3 }, 2: { lane: "next", start: 3, days: 4 }, 3: { lane: "later" } };
	assert.deepEqual(rows(readOf({ goals: [g], tasks })).get(id(1)).path.map((p) => p.ref), [ref(1), ref(2)]);
	assert.deepEqual(rows(readOf({ goals: [g], tasks: { ...tasks, 20: { lane: "next", start: 0, days: 1 } }, plans: [PLAN] })).get(id(1)).path.length, 3);
	assert.deepEqual(rows(readOf({ goals: [g, goal(2)], tasks: { ...tasks, 4: { goal: 2 } } })).get(id(1)).path, [], "one task with a goal, and the others wait for theirs");
	assert.deepEqual(tasksWithoutGoal(standing(readOf({ goals: [g], tasks: { 1: {}, 2: { goal: null }, 3: { lane: "notPlanned" } } }))).map((t) => t.ref), [ref(1)]);
});

test("a subgoal under two goals is one subgoal: its tasks are on both paths and its cost counts once", () => {
	const goals = [goal(1, { day: day(10) }), goal(2, { day: day(20) }), goal(3, { helps: [id(1), id(2)] }), goal(4, { helps: [id(1), id(3)] })];
	const read = readOf({ goals, tasks: { 1: { goal: 3, days: 5 }, 2: { goal: 4, days: 2 } }, work: { 1: { runs: 1, spentMicros: 5 }, 2: { runs: 0, spentMicros: 7 } }, was: { [ref(9)]: { goal: id(3), project: "api", at: NOW, micros: 11 } } });
	const now = standing(read);
	assert.deepEqual([1, 2, 3].map((n) => now.goals.get(id(n)).path.length), [2, 2, 2]);
	assert.deepEqual([1, 2, 3].map((n) => now.goals.get(id(n)).slack.days), [6, 16, 6], "one without a day is measured by the first goal it helps that has one");
	assert.equal(now.goals.get(id(3)).dayOf, id(1));
	assert.equal(costOf([id(1), id(2), id(3), id(4)], { read, tasks: now.tasks }), 23);
	assert.deepEqual([1, 2, 3].map((n) => now.goals.get(id(n)).state), ["work", "work", "work"], "a run on a subgoal's task is under way for each");
});

test("reached: a goal's subgoals, or its parts, or a person's word, which a part that breaks later takes back", () => {
	const part = { parts: [{ project: "api", part: "exports" }] };
	const word = (at) => ({ reached: { at, by: "sam", role: "person" } });
	assert.deepEqual(says(readOf({ goals: [goal(1, part)], parts: { exports: "proven" } })), ["reached", "reached", null]);
	assert.equal(says(readOf({ goals: [goal(1, part)], parts: { exports: "works" } }))[0], "work");
	assert.equal(says(readOf({ goals: [goal(1)], tasks: {} }))[0], "none", "nothing open is not reached");
	assert.equal(says(readOf({ goals: [goal(1, word(1))] }))[0], "reached");
	assert.equal(says(readOf({ goals: [goal(1, { ...part, ...word(NOW - 1000) })], parts: { exports: "broke" } }))[0], "work", "it broke after the word");
	assert.equal(says(readOf({ goals: [goal(1, { ...part, ...word(NOW) })], parts: { exports: "broke" } }))[0], "reached", "they knew");
	const two = (more) => [goal(1, word(1)), goal(2, { helps: [id(1)], ...word(1) }), goal(3, { helps: [id(1)], ...more })];
	assert.equal(says(readOf({ goals: two(word(1)) }))[0], "reached");
	assert.equal(says(readOf({ goals: two({}) }))[0], "work", "with subgoals no word makes it reached");
	assert.equal(says(readOf({ goals: two({ ended: { at: 1, by: "sam" } }) }))[0], "reached", "an ended one holds nobody");
});

test("a request holds up the goal whose next task it is on, and every goal above it; behind another task it does not wait for a person yet", () => {
	const goals = [goal(1, { day: day(3) }), goal(2), goal(3, { helps: [id(1), id(2)], day: day(5) })];
	const hold = { id: "q1", kind: "question", item: "github:acme/API#1", at: NOW - 5000, line: "Per key?" };
	const read = readOf({ goals, tasks: { 1: { goal: 3, days: 9 } }, holds: [hold] });
	assert.deepEqual([1, 2, 3].map((n) => rows(read).get(id(n)).state), ["waits", "waits", "waits"], "it says that before it says late");
	assert.deepEqual([...heldUp(rows(read))], [["q1", { goals: [id(3), id(1), id(2)], slack: -5 }]]);
	const behind = rows(readOf({ goals, tasks: { 1: { goal: 3, days: 1, by: [2] }, 2: { goal: 3, days: 1 } }, holds: [hold] })).get(id(3));
	assert.deepEqual([behind.state, behind.holds.map((h) => h.next)], ["none", [false]]);
});

test("a circle written straight into Valkey ends, and what waits or is late stands first", () => {
	const goals = [goal(1, { helps: [id(2)] }), goal(2, { helps: [id(1)] }), goal(3, { day: day(9) }), goal(4, { day: day(1) }), goal(5), goal(6, { ended: { at: 1, by: "sam" } }), goal(7, { reached: { at: 1, by: "sam" } })];
	const read = readOf({ goals, tasks: { 1: { goal: 4, days: 8 }, 2: { goal: 5 } }, holds: [{ id: "q", item: ref(2), at: 1 }] });
	const now = rows(read);
	assert.equal(now.get(id(1)).circle, true);
	assert.deepEqual(goalOrder(read.goals, now).map((x) => Number(x.slice(1))), [5, 4, 3, 1, 2, 7, 6]);
});

test("the first look says nothing but what a plan's goal is, and keeps its record and its tasks before the plan goes", () => {
	const first = turnOf(readOf({ goals: [goal(1, { day: day(4) })], tasks: { 1: { goal: 1, days: 9 }, 20: {} }, plans: [PLAN] }));
	const p = planGoalId(PLAN.id);
	assert.deepEqual(first.write.events, [{ at: Date.parse(PLAN.at), goal: p, k: "made", by: "ops", role: "person" }]);
	assert.deepEqual(first.write.goals.map((g) => [g.id, g.name]), [[p, "Refunds are right"]]);
	assert.deepEqual([...first.write.set], [[ref(20), { goal: p, by: "ops", role: "plan", at: Date.parse(PLAN.at) }]]);
	assert.equal(first.write.day, day(0));
	const gone = readOf({ goals: [goal(1, { day: day(4) }), ...first.write.goals], tasks: { 1: { goal: 1, days: 9 }, 20: {} }, kept: first.read.kept, set: first.write.set, sorted: first.read.sorted });
	assert.deepEqual(standing(gone).goals.get(p).own.map((t) => [t.ref, t.by]), [[ref(20), "plan"]]);
	const again = turnOf(gone);
	assert.deepEqual([again.write.events, turnSays(again, gone)], [[], false], "nothing changed, so nothing is written");
	const next = { ...gone, at: NOW + DAY_MS };
	assert.equal(turnSays(turnOf(next), next), true, "but once for a new day's slack");
});

const FAMILY = [goal(1, { day: day(15) }), goal(2, { helps: [id(1)], day: day(8), parts: [{ project: "api", part: "exports" }] }), goal(3, { helps: [id(1)] })];
test("a part that breaks takes its goal back, and every goal it helps, in one line; one that is proven reaches it", () => {
	const proven = { goals: [FAMILY[0], FAMILY[1]], parts: { exports: "proven" } };
	const lines = turnOf(later(proven, { parts: { exports: "broke" } })).write.events;
	assert.deepEqual(lines.map((e) => [e.goal, e.k, e.on, e.under]), [[id(2), "back", "api/exports", undefined], [id(1), "back", id(2), id(2)]]);
	assert.deepEqual([lines[0].slack, lines[0].above], [["reached", "idle"], [{ goal: id(1), slack: ["reached", "idle"], count: [0, 1] }]]);
	const back = linesOf(later({ ...proven, parts: { exports: "works" } }, { parts: { exports: "proven" } }));
	assert.deepEqual(back.map((e) => [e.goal, e.k, e.on, e.under]), [[id(2), "reached", "api/exports", undefined], [id(1), "reached", id(2), undefined]]);
	const one = linesOf(later({ goals: [goal(2, { parts: FAMILY[1].parts }), goal(3, { helps: [id(2)] })], parts: { exports: "works" } }, { parts: { exports: "proven" } }));
	assert.deepEqual(one, [{ goal: id(2), k: "part", on: "api/exports", to: "proven" }], "with a subgoal still to go it is a line of its own");
	for (const e of lines) assert.deepEqual(goalEventOf(JSON.stringify(e)), e, "every line reads back as it was");
});

test("a forecast that grows makes a goal late once, by the task that did it, and says what that did above", () => {
	const at = (days) => ({ goals: FAMILY, tasks: { 1: { goal: 2, days: 3 }, 2: { goal: 2, days } } });
	const [line, ...rest] = linesOf(later(at(4), { ...at(11) }));
	assert.deepEqual(line, { goal: id(2), k: "late", ref: ref(2), slack: [5, -2], above: [{ goal: id(1), slack: [12, 5] }] });
	assert.deepEqual(rest.map((e) => [e.goal, e.k, e.under]), [[id(1), "slack", id(2)]], "the goal above says it in its own story, and whose doing it is");
	const more = later(at(11), { ...at(12) });
	const own = (read) => linesOf(read).filter((e) => e.goal === id(2));
	assert.deepEqual(own(more).map((e) => [e.k, e.slack]), [["slack", [-2, -3]]], "late already");
	assert.deepEqual(own(later(at(11), { ...at(4) })).map((e) => e.k), ["intime"]);
	assert.deepEqual(own(later(at(11), { tasks: { 1: { goal: 2, days: 3 }, 2: { goal: 2 } } })).map((e) => [e.k, e.ref, e.slack]), [["slack", ref(2), [-2, "unknown"]]]);
});

test("a request is said when it begins to hold and when it ends, once, on the goal whose task it is about", () => {
	const at = { goals: FAMILY, tasks: { 1: { goal: 2, days: 3 } } };
	const hold = { id: "q1", kind: "question", item: ref(1), at: NOW + 1000, line: "Per key?" };
	const first = later(at, { holds: [hold] });
	const said = turnOf(first).write.events;
	assert.deepEqual(said, [{ at: NOW + 1000, goal: id(2), k: "waits", ref: ref(1), line: "Per key?" }]);
	assert.deepEqual(linesOf(readOf({ goals: FAMILY, tasks: { 1: { goal: 2, days: 3, by: [2] }, 2: { goal: 2, days: 1 } }, holds: [hold], kept: turnOf(first).read.kept })).filter((e) => e.k === "waited"), [], "behind another task it still waits");
	const gone = readOf({ ...at, kept: turnOf(first).read.kept, at: NOW + 700_000 });
	assert.deepEqual(linesOf(gone), [{ goal: id(2), k: "waited", ref: ref(1), ms: 699_000, line: "Per key?" }]);
});

test("a finished task is remembered with its goal, its pull request and its cost, and one nobody will do is not", () => {
	const at = { goals: FAMILY, tasks: { 1: { goal: 2, days: 3 }, 2: { goal: 2, days: 1 }, 3: { goal: 3 } } };
	const after = later(at, { tasks: { 3: { goal: 3 } }, set: new Map([1, 2].map((n) => [ref(n), { goal: id(2), role: "person", at: 1 }])), done: [1], work: { 1: { runs: 2, spentMicros: 900, pr: { number: 41, state: "merged" } }, 2: { itemState: "closed", closedAs: "not-planned", closedAt: NOW } } });
	const turn = turnOf(after);
	assert.deepEqual([...turn.write.done], [[ref(1), { goal: id(2), project: "api", at: NOW - 1000, micros: 900, pull: "github:acme/api#41" }]]);
	assert.deepEqual(turn.write.events.filter((e) => e.k === "done").map((e) => [e.goal, e.ref, e.pulls]), [[id(2), ref(1), ["github:acme/api#41"]]]);
	// A repository that was not read whole says of a task that is not there nothing at all: it stays the goal's until it is read.
	const unread = later(at, { tasks: { 3: { goal: 3 } }, cut: true });
	const kept = turnOf({ ...unread, set: new Map([[ref(3), { goal: id(3), role: "person", at: 1 }]]) });
	assert.deepEqual([kept.write.done.size, Object.keys(kept.write.kept.get(id(2)).own)], [0, [ref(1), ref(2)]]);
	const open = readOf({ ...at, was: { [ref(1)]: { goal: id(2), project: "api", at: NOW, micros: 1 } } });
	assert.deepEqual([...turnOf(open).write.done], [[ref(1), null]], "open again, so not done");
});

test("a person moves a day: one line by them, with the slack before and after, and what happened just before is not said to be theirs", () => {
	const at = (days) => ({ goals: FAMILY, tasks: { 1: { goal: 2, days } } });
	const read = later(at(3), at(5));
	const { write, before, after } = changeOf(read, { goals: [{ ...FAMILY[1], day: day(11) }], who: OPS });
	assert.deepEqual(write.events.map(({ at: when, ...e }) => e), [
		{ goal: id(2), k: "slack", ref: ref(1), slack: [6, 4], above: [{ goal: id(1), slack: [13, 11] }] },
		{ goal: id(1), k: "slack", ref: ref(1), slack: [13, 11], under: id(2) },
		{ goal: id(2), k: "day", by: "sam", role: "person", from: day(8), to: day(11), slack: [4, 7] },
	]);
	assert.deepEqual([before.goals.get(id(2)).slack.days, after.goals.get(id(2)).slack.days, write.rev], [4, 7, "4"]);
	assert.equal(write.kept.get(id(2)).slack, 7, "so the next look does not say it again");
	const late = changeOf(readOf({ ...at(3), kept: turnOf(readOf(at(3))).read.kept }), { goals: [{ ...FAMILY[1], day: day(1) }], who: OPS });
	assert.deepEqual(late.events.map((e) => [e.k, e.slack]), [["day", [6, -1]]], "that it is late now is on the same line");
});

test("a person's other changes: made, ended, helping, reached by their word, and a task's goal, each with what it did above", () => {
	const base = { goals: FAMILY, tasks: { 1: { goal: 2, days: 3 }, 2: { goal: null, days: 9 } } };
	const read = () => readOf({ ...base, kept: turnOf(readOf(base)).read.kept });
	const lines = (change) => changeOf(read(), { ...change, who: OPS }).events.map(({ at, by, role, ...e }) => e);
	assert.deepEqual(lines({ goals: [goal(5, { helps: [id(1)] })] }), [{ goal: id(5), k: "made", above: [{ goal: id(1), count: [0, 3] }] }]);
	assert.deepEqual(lines({ goals: [{ ...FAMILY[1], ended: { at: NOW, by: "sam", role: "person" } }] })[0], { goal: id(2), k: "ended", above: [{ goal: id(1), slack: [13, "idle"], count: [0, 1] }] });
	assert.deepEqual(lines({ goals: [{ ...FAMILY[1], helps: [] }] })[0], { goal: id(2), k: "unhelps", on: id(1), above: [{ goal: id(1), slack: [13, "idle"], count: [0, 1] }] });
	const said = lines({ goals: [{ ...FAMILY[2], reached: { at: NOW, by: "sam", role: "person" } }] });
	assert.deepEqual(said, [{ goal: id(3), k: "reached", slack: ["idle", "reached"], above: [{ goal: id(1), count: [1, 2] }] }]);
	assert.deepEqual(lines({ set: new Map([[ref(2), { goal: id(2), by: "sam", role: "person", at: NOW }]]) })[0], { goal: id(2), k: "slack", ref: ref(2), slack: [6, 0], above: [{ goal: id(1), slack: [13, 7] }] });
	const undone = changeOf(read(), { gone: [id(3)], who: OPS });
	assert.deepEqual([undone.write.gone, undone.write.kept.has(id(3)), undone.goals.has(id(3))], [[id(3)], false, false]);
});

test("a subgoal that is reached holds up nothing: a task of it that is still open is on no path but its own project's", () => {
	const goals = [goal(1, { day: day(10), projects: [] }), goal(2, { helps: [id(1)], projects: [], reached: OPS })];
	const read = (more) => readOf({ goals: [...goals, goal(3, { helps: [id(1)], projects: [] })], tasks: { 1: { goal: 3, days: 2 }, 2: { goal: 2, days: 30, ...more } } });
	assert.deepEqual([rows(read()).get(id(1)).path.map((p) => p.ref), says(read())], [[ref(1)], ["work", "slack", 9]]);
	assert.deepEqual(says(read({ lane: "later" })), ["work", "slack", 9]);
});

test("where two goals under one moved at once, neither is said to have done it above", () => {
	const goals = [goal(1, { day: day(10) }), goal(2, { day: day(10), helps: [id(1)] }), goal(3, { day: day(10), helps: [id(1)] })];
	const tasks = { 1: { goal: 2, days: 2 }, 2: { goal: 3, days: 2 } };
	const lines = linesOf(later({ goals, tasks }, { tasks: { 1: { goal: 2, days: 14 }, 2: { goal: 3, days: 13 } } }));
	assert.deepEqual(lines.map((e) => [e.goal, e.k, e.above, e.under]), [id(2), id(3), id(1)].map((g) => [g, "late", undefined, undefined]));
});

test("a finished task is forgotten after 400 days, and one closed because nobody will do it was never finished", () => {
	const first = { goals: [goal(1)], tasks: { 1: { goal: 1 } } };
	const closed = (reason) => { const read = later(first, { tasks: {}, done: [1] }); read.reads[0].facts.done[0].reason = reason; return turnOf(read).write; };
	assert.deepEqual([[...closed("completed").done.keys()], [...closed("not-planned").done.keys()]], [[ref(1)], []]);
	assert.deepEqual(closed("not-planned").events, []);
	const kept = (ago) => [...turnOf(readOf({ goals: [goal(1)], was: { [ref(9)]: { goal: id(1), project: "api", at: NOW - ago * DAY_MS, micros: 3 } } })).write.done];
	assert.deepEqual([kept(400), kept(401)], [[], [[ref(9), null]]]);
});

/** Look after look over `steps`, each on what the one before kept: the lines of each. */
const looks = (first, ...steps) => {
	let turn = turnOf(readOf(first));
	return steps.map((step, i) => { turn = turnOf(readOf({ ...first, ...step, kept: turn.read.kept, sorted: turn.read.sorted, set: step.set ?? turn.read.set, was: Object.fromEntries(turn.read.done), goals: step.goals ?? [...turn.read.goals.values()].filter((g) => g.from === "store").map(({ from, fileDay, ...g }) => g), at: NOW + (i + 1) * 600_000 })); return turn; });
};
const kinds = (turn, n = 1) => turn.write.events.filter((e) => e.goal === id(n)).map((e) => e.k);

test("a project where somebody sorted a task stays sorted once that task is finished", () => {
	const given = new Map([[ref(1), { goal: id(1), ...OPS }]]);
	const other = { lane: "next", start: 3, days: 30 };
	const first = { goals: [goal(1, { day: day(10) })], tasks: { 1: { days: 2 }, 2: other }, set: given };
	assert.deepEqual(says(readOf(first)), ["none", "slack", 9]);
	const [closed] = looks(first, { tasks: { 2: other }, done: [1], work: { 1: { runs: 1 } } });
	assert.deepEqual([closed.after.goals.get(id(1)).state, closed.after.goals.get(id(1)).path], ["work", []], "the rest of the project is not its work");
	assert.deepEqual(kinds(closed), ["done", "slack"]);
	// The same where a label told, of which only the finished task is left.
	const labelled = { goals: [goal(1, { day: day(10), label: "x" })], tasks: { 1: { days: 2, labels: ["x"] }, 2: other } };
	assert.deepEqual(looks(labelled, { tasks: { 2: other }, done: [1], work: { 1: { runs: 1 } } })[0].after.goals.get(id(1)).path, []);
	// Also where that task was closed as nothing anybody will do, or fitted two goals: neither leaves a finished task behind.
	assert.deepEqual(looks(labelled, { tasks: { 2: other } })[0].after.goals.get(id(1)).path, []);
	const two = { goals: [goal(1, { day: day(10), label: "x" }), goal(2, { label: "x" })], tasks: labelled.tasks };
	assert.deepEqual(looks(two, { tasks: { 2: other }, done: [1] })[0].after.goals.get(id(1)).path, []);
	// Its own task lost the label again while it is open: nobody sorts this project after all. A read that can not say so changes nothing.
	const plainly = { 1: { days: 2 }, 2: other };
	assert.deepEqual(looks(labelled, { tasks: plainly })[0].after.goals.get(id(1)).path.map((t) => t.ref), [ref(1), ref(2)]);
	assert.deepEqual([...looks(labelled, { tasks: plainly })[0].write.sorted], [["api", null]]);
	assert.equal(looks(labelled, { tasks: {}, cut: true })[0].write.sorted.size, 0);
	// The task that began it stays the one that is kept, whatever is sorted after it; a mark that is not kept yet is reason enough to write.
	const second = { goals: labelled.goals, tasks: { 1: { days: 2 }, 2: { ...other, labels: ["x"] } } };
	const [both] = looks(second, { tasks: { 1: { days: 2, labels: ["x"] }, 2: second.tasks[2] } });
	assert.deepEqual([[...both.read.sorted], both.write.sorted.size], [[["api", ref(2)]], 0]);
	const unmarked = readOf({ ...second, kept: turnOf(readOf(second)).read.kept });
	assert.equal(turnSays(turnOf(unmarked), unmarked), true);
	// And with a person's word taken back, open or finished.
	const word = turnOf(readOf(first));
	assert.deepEqual([...word.write.sorted], [["api", ref(1)]]);
	const now = (more) => readOf({ ...first, kept: word.read.kept, sorted: word.read.sorted, was: Object.fromEntries(word.read.done), ...more });
	for (const read of [now({}), now({ tasks: { 2: other }, done: [1] })]) {
		const taken = changeOf(read, { set: new Map([[ref(1), null]]), who: OPS });
		assert.deepEqual([...taken.write.sorted], [["api", null]]);
		assert.deepEqual(taken.after.goals.get(id(1)).path.map((t) => t.ref).includes(ref(2)), true);
	}
	// A plan's own tasks begin it no more when they are finished than while they were open.
	const plan = { ...first, set: new Map([[ref(1), { goal: id(1), ...OPS, role: "plan" }]]) };
	assert.deepEqual(looks(plan, { tasks: { 2: other }, done: [1], work: { 1: { runs: 1 } } })[0].after.goals.get(id(1)).path.map((t) => t.ref), [ref(2)]);
});

test("what is finished for a goal stays its own while the goal is not there: another name in the file, or a newer release's record", () => {
	const launch = fileGoalId("Launch");
	const named = (name) => [{ ...PROJECTS[0], goal: { name, date: day(20) } }];
	const was = { [ref(9)]: { goal: launch, project: "api", at: NOW - 5, micros: 9_000_000 } };
	for (const more of [{ projects: named("Launch") }, { projects: named("Launch v2") }, { projects: named("Launch"), unread: [launch] }]) assert.equal(turnOf(readOf({ was, ...more })).write.done.size, 0);
	assert.deepEqual([...turnOf(readOf({ was: { [ref(9)]: { ...was[ref(9)], at: NOW - 401 * DAY_MS } }, projects: named("Launch") })).write.done], [[ref(9), null]]);
});

test("a change of one goal keeps what another had while its repository can not be read", () => {
	const goals = [goal(1, { label: "x" }), goal(2)];
	const read = later({ goals, tasks: { 1: { labels: ["x"] } } }, { tasks: {}, cut: true });
	const change = changeOf(read, { goals: [goal(2, { name: "Other" })], who: OPS });
	assert.deepEqual(change.write.kept.get(id(1)).own, { [ref(1)]: "api" });
	const next = turnOf(readOf({ goals, done: [1], work: { 1: { runs: 1, spentMicros: 5 } }, kept: new Map([...read.kept, ...change.write.kept]), at: NOW + 1_800_000 }));
	assert.deepEqual([...next.write.done.values()].map((d) => [d.goal, d.micros]), [[id(1), 5]]);
	assert.deepEqual(kinds(next)[0], "done");
});

test("that somebody said a goal is reached ends when a part of it breaks or it gets subgoals, and no later line is in their name", () => {
	const said = { reached: { at: NOW - 1000, by: "ann", role: "person" } };
	const first = { goals: [goal(1, { ...said, parts: [{ project: "api", part: "exports" }] })], parts: { exports: "works" } };
	const [broke, works, proven] = looks(first, { parts: { exports: "broke" } }, { parts: { exports: "works" } }, { parts: { exports: "proven" } });
	assert.deepEqual([kinds(broke), broke.write.goals.map((g) => g.reached)], [["back"], [undefined]]);
	assert.deepEqual([kinds(works), works.after.goals.get(id(1)).state], [[], "work"], "one that works again is not reached again");
	assert.deepEqual(proven.write.events.map((e) => [e.k, e.on, e.by]), [["reached", "api/exports", undefined]]);
	// With subgoals the word says nothing: the goal is reached once they are, by them, and stands again as it was once it has none.
	const sub = goal(2, { helps: [id(1)], parts: [{ project: "api", part: "exports" }] });
	const [under, done, alone] = looks({ goals: [goal(1, said)], parts: { exports: "works" } }, { goals: [goal(1, said), sub] }, { parts: { exports: "proven" } }, { goals: [goal(1, said), goal(2, { parts: sub.parts })], parts: { exports: "broke" } });
	assert.deepEqual([under.write.goals, kinds(under)], [[], ["back"]]);
	assert.deepEqual(done.write.events.filter((e) => e.goal === id(1)).map((e) => [e.k, e.by, e.on]), [["reached", undefined, id(2)]]);
	assert.equal(alone.after.goals.get(id(1)).state, "reached");
	// A change made from the page before that look does not bring the word back.
	const read = later(first, { parts: { exports: "broke" } });
	const { reached, ...rest } = changeOf(read, { goals: [goal(1, { ...said, name: "New", parts: first.goals[0].parts })], who: OPS }).write.goals[0];
	assert.deepEqual([reached, rest.name], [undefined, "New"]);
	// Broken when they said it: they knew.
	const knew = { goals: [goal(1, { ...first.goals[0], reached: { ...said.reached, at: NOW } })], parts: { exports: "broke" } };
	assert.deepEqual([turnOf(readOf(knew)).write.goals, says(readOf(knew))[0]], [[], "reached"]);
});

test("a request is said once to wait and once to have its answer, wherever its task stands meanwhile", () => {
	const holds = [{ id: "q1", kind: "question", item: ref(1), at: NOW - 1000, line: "Q?" }];
	const [front, behind] = [{ 1: { goal: 1 } }, { 1: { goal: 1, by: [2] }, 2: { goal: 1 } }];
	const first = { goals: [goal(1)], tasks: front };
	assert.deepEqual(looks(first, { holds }, { holds, tasks: behind }, { holds }, {}).map((t) => kinds(t)), [["waits"], [], [], ["waited"]]);
	assert.deepEqual(looks(first, { holds }, { holds, tasks: behind }, { tasks: behind }).map((t) => kinds(t)), [["waits"], [], ["waited"]]);
	// Given a task that waits already: the goal waits from then on, and nobody who gave it asked anything.
	const free = later({ goals: [goal(1)], tasks: { 1: { goal: null } }, holds }, {});
	const change = changeOf(free, { set: new Map([[ref(1), { goal: id(1), ...OPS }]]), who: OPS });
	assert.deepEqual(change.write.events.map((e) => [e.goal, e.k, e.ref, e.by]), [[id(1), "waits", ref(1), undefined]]);
	assert.equal(change.after.goals.get(id(1)).state, "waits");
	const next = (more) => kinds(turnOf(readOf({ goals: [goal(1)], tasks: front, kept: new Map([...free.kept, ...change.write.kept]), at: NOW + 1_800_000, ...more })));
	assert.deepEqual([next({ holds }), next({})], [[], ["waited"]]);
	// In a project nobody sorts, a task that goes to Later leaves the path, and its request is still answered some day.
	assert.deepEqual(looks({ goals: [goal(1)], tasks: { 1: {} } }, { holds }, { holds, tasks: { 1: { lane: "later" } } }, { tasks: { 1: { lane: "later" } } }).map((t) => kinds(t)), [["waits"], [], ["waited"]]);
	// A task that goes to another goal, or to none, takes its request with it: the one it leaves has no answer to tell of.
	for (const goalOf of [2, null]) {
		const two = { goals: [goal(1), goal(2)], tasks: front, holds };
		const waits = later(two, {});
		const moved = changeOf(waits, { set: new Map([[ref(1), { goal: goalOf === null ? null : id(goalOf), ...OPS }]]), who: OPS });
		const answered = turnOf(readOf({ ...two, holds: [], tasks: { 1: { goal: goalOf } }, kept: new Map([...waits.kept, ...moved.write.kept]), at: NOW + 1_800_000 }));
		assert.deepEqual([kinds(answered, 1), kinds(answered, 2)], [[], goalOf === 2 ? ["waited"] : []]);
	}
});

test("a finished task that somebody gave to another goal, or to none, is its own goal's again once that is taken back", () => {
	const goals = [goal(1, { label: "x" }), goal(2)];
	const first = later({ goals, tasks: { 1: { labels: ["x"] } } }, { tasks: {}, done: [1], work: { 1: { runs: 1, spentMicros: 7 } } });
	const finishedOf = (read, change) => { const out = applied2(read, change); return out.done.get(ref(1)); };
	/** A read after `change` was written over `read`, and after the look that follows. */
	const applied2 = (read, change) => {
		const { write } = changeOf(read, { set: new Map([[ref(1), change]]), who: OPS });
		const put = (map, more) => { const next = new Map(map); for (const [k, v] of more) if (v === null) next.delete(k); else next.set(k, v); return next; };
		return readOf({ goals, done: [1], work: { 1: { runs: 1, spentMicros: 7 } }, kept: put(read.kept, write.kept), set: put(read.set, write.set), sorted: put(read.sorted, write.sorted), was: Object.fromEntries(put(read.done, write.done)), at: NOW + 1_200_000 });
	};
	const looked = turnOf(first).read;
	assert.deepEqual([looked.done.get(ref(1)).goal, looked.done.get(ref(1)).micros], [id(1), 7]);
	for (const to of [id(2), null]) {
		const given = applied2(looked, { goal: to, ...OPS });
		assert.equal(given.done.get(ref(1)).goal, to);
		assert.equal(turnOf(given).write.done.size, 0, "the next look leaves it so");
		assert.deepEqual([finishedOf(given, null).goal, finishedOf(given, null).micros], [id(1), 7]);
	}
	const twice = applied2(applied2(looked, { goal: id(2), ...OPS }), { goal: null, ...OPS });
	assert.equal(finishedOf(twice, null).goal, id(1), "over two words");
	// Given while it was open, finished, and taken back after that.
	for (const to of [id(2), null]) {
		const open = changeOf(readOf({ goals, tasks: { 1: { labels: ["x"] } } }), { set: new Map([[ref(1), { goal: to, ...OPS }]]), who: OPS });
		const over = turnOf(readOf({ goals, done: [1], work: { 1: { runs: 1, spentMicros: 7 } }, kept: open.write.kept, set: open.write.set, sorted: open.write.sorted })).read;
		assert.deepEqual([over.done.get(ref(1)).goal, finishedOf(over, null)?.goal], [to, id(1)]);
	}
	// It was for none before: it is for none again, with nothing kept.
	const free = applied2(readOf({ goals, tasks: {}, done: [1], work: { 1: { runs: 1 } } }), { goal: id(2), ...OPS });
	const kept = turnOf(free).read;
	assert.equal(kept.done.get(ref(1)).goal, id(2));
	assert.equal(finishedOf(kept, null), undefined);
});

test("a plan's word on its task stands again once a person's is taken back, also when the plan is gone", () => {
	const plan = planGoalId(PLAN.id);
	const first = turnOf(readOf({ goals: [goal(1)], tasks: { 20: {} }, plans: [PLAN] }));
	const base = { goals: [goal(1), ...first.write.goals], tasks: { 20: {} }, kept: first.read.kept, set: first.write.set };
	const given = changeOf(readOf(base), { set: new Map([[ref(20), { goal: id(1), ...OPS }]]), who: OPS });
	assert.deepEqual(given.after.tasks.get(ref(20)), { goal: id(1), by: "set" });
	const none = changeOf(readOf({ ...base, set: given.write.set }), { set: new Map([[ref(20), { goal: null, ...OPS }]]), who: OPS });
	const back = changeOf(readOf({ ...base, set: none.write.set }), { set: new Map([[ref(20), null]]), who: OPS });
	assert.deepEqual(back.after.tasks.get(ref(20)), { goal: plan, by: "plan" }, "over two words");
});

test("a goal that ended or is gone makes no look write, and an old word on a closed task goes", () => {
	const kept = turnOf(readOf({ goals: [goal(1), goal(2)] })).read.kept;
	const goals = [goal(1), goal(2, { ended: OPS })];
	const read = readOf({ goals, kept, at: NOW + 2 * DAY_MS });
	const day2 = turnOf(read);
	assert.equal(turnSays(day2, read), true, "a day's slack");
	const again = readOf({ goals, kept: day2.read.kept, at: NOW + 2 * DAY_MS + 600_000 });
	assert.equal(turnSays(turnOf(again), again), false);
	const old = { goal: id(1), by: "sam", role: "person", at: NOW - 401 * DAY_MS };
	const words = (more) => [...turnOf(readOf({ goals: [goal(1)], set: new Map([[ref(9), old]]), ...more })).write.set];
	assert.deepEqual(words({}), [[ref(9), null]]);
	assert.deepEqual(words({ tasks: { 9: { days: 1 } } }), [], "it is open");
	assert.deepEqual(words({ cut: true }), [], "nobody knows whether it is");
	assert.deepEqual(words({ set: new Map([[ref(9), { ...old, at: NOW - DAY_MS }]]) }), []);
	assert.deepEqual(words({ plans: [{ ...PLAN, tasks: [{ n: 1, state: "made", ref: ref(9) }] }], set: new Map([[ref(9), { ...old, role: "plan", goal: planGoalId(PLAN.id) }]]) }), [], "its plan would say it again");
});

test("a task whose goal ended is one without a goal, and one said to be for none is not", () => {
	const now = standing(readOf({ goals: [goal(1, { ended: OPS }), goal(2)], tasks: { 1: { goal: 1 }, 2: { goal: null }, 3: {} } }));
	assert.deepEqual(tasksWithoutGoal(now).map((t) => t.ref), [ref(1), ref(3)]);
});
