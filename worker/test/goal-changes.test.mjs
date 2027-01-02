import assert from "node:assert/strict";
import { test } from "node:test";
import { GOAL_SWITCHES, aboutOf, backOf, byDoor, changesOver, goalChangeKey, goalChangeOf, undoOver, whole, withoutEmpty } from "../src/goal-changes.mjs";
import { standing } from "../src/goal-read.mjs";
import { heldChange, turnOf } from "../src/goal-turn.mjs";
import { isEnded } from "../src/goals.mjs";
import { NOW, OPS, day, goal, id, readOf, ref } from "./helpers/goal-read-fixture.mjs";

// Issue #1674: what pi may change about the goals.
const PI = { at: NOW, by: "pi", role: "pi" };
const task = (n, on, why = null) => ({ k: "task", ref: ref(n), goal: on === null ? null : typeof on === "string" ? on : id(on), why });
const c = (k, a, b, why = null) => ({ k, goal: id(a), ...(["help", "join"].includes(k) ? { on: id(b) } : { [k === "day" ? "day" : "name"]: b }), why });
/** The read after a change was written over it. */
function after(read, made, who = PI) {
	const held = heldChange(read, made, who);
	assert.equal(held.problem, undefined);
	const { write } = held.got;
	const over = (map, list) => { const next = new Map(map); for (const [key, v] of list) if (v === null) next.delete(key); else next.set(key, v); return next; };
	const goals = over(read.goals, write.goals.map((g) => [g.id, { ...g, from: "store" }]));
	for (const gone of held.change.gone) goals.delete(gone);
	return { read: { ...read, goals, set: over(read.set, write.set), done: over(read.done, write.done), kept: write.kept }, change: held.change, events: write.events };
}
const goalAt = (read, n) => [...standing(read).tasks].find(([r]) => r === ref(n))?.[1].goal ?? null;
const taken = (read, changes) => changesOver(read, changes, PI).taken.map((x) => x.k);

test("a stored change is rebuilt from its fields; one of another kind, or that says a goal is completed or over, is none", () => {
	for (const good of [task(1, 1, "It is about it."), task(1, null), c("help", 1, 2), c("join", 1, 2), c("new", 3, "Billing"), c("name", 1, "Refunds"), c("day", 1, "2027-01-15")]) assert.deepEqual(goalChangeOf({ ...good, extra: 1 }), good);
	for (const bad of [null, "task", { k: "reached", goal: id(1) }, { k: "ended", goal: id(1) }, { k: "end", goal: id(1) }, { k: "lane", ref: ref(1), to: "now" }, c("help", 1, 1), c("day", 1, "2027-02-30"), c("name", 1, ""), c("new", 3, "a\nb"), { ...task(1, 1), ref: "x" }, { ...task(1, 1), goal: undefined }, task(1, 1, ""), task(1, 1, "a".repeat(201)), task(1, 1, "a\nb"), { ...c("name", 1, "x"), goal: "../x" }]) assert.equal(goalChangeOf(bad), null, JSON.stringify(bad));
	const whole = { ...c("new", 3, "Billing"), for: "It can be paid.", day: "2027-01-15", label: "billing", projects: ["web"] };
	assert.deepEqual(goalChangeOf({ ...whole, extra: 1 }), whole);
	for (const bad of [{ for: "" }, { for: 3 }, { day: "2027-02-30" }, { label: "" }, { label: 3 }, { label: "a\nb" }, { projects: [] }, { projects: "web" }, { projects: ["web", "web"] }, { projects: ["../x"] }, { projects: [3] }]) assert.equal(goalChangeOf({ ...whole, ...bad }), null, JSON.stringify(bad));
});

test("a set of changes is made goals first, then links, then tasks, each held to the ones before it; what cannot be, or is so already, is left", () => {
	const read = readOf({ goals: [goal(1), goal(2), goal(3, { helps: [id(2)] })], tasks: { 1: {}, 2: { goal: 1 }, 3: {} } });
	const all = [task(1, 9), c("help", 9, 1), c("new", 9, "Billing"), task(2, 1), c("help", 3, 2), c("help", 2, 3), c("name", 1, "goal 2"), c("day", 1, day(-1)), c("day", 1, day(9)), c("day", 1, day(10)), task(1, 2), task(8, 1)];
	const got = changesOver(read, all, PI);
	assert.deepEqual(got.taken, [all[0], all[1], all[2], all[8]], "the new goal before what is for it; no circle, no name that is there, no day that was, one day, one goal a task, no task that is not open");
	assert.deepEqual(got.left, all.filter((x) => !got.taken.includes(x)));
	const next = after(read, got).read;
	assert.deepEqual([goalAt(next, 1), next.goals.get(id(9)).helps, next.goals.get(id(1)).day], [id(9), [id(1)], day(9)]);
	assert.deepEqual(next.set.get(ref(1)), { goal: id(9), ...PI });
	assert.equal(next.goals.get(id(9)).made.by, "pi");
	assert.deepEqual(taken(read, [c("new", 9, "GOAL 2")]), [], "nor a second goal of one name");
	// A fourth level and a ninth subgoal are not made either.
	const deep = readOf({ goals: [goal(1), goal(2, { helps: [id(1)] }), goal(3, { helps: [id(2)] }), goal(4)], tasks: {} });
	assert.deepEqual(taken(deep, [c("help", 4, 3)]), []);
	const wide = readOf({ goals: [goal(1), ...Array.from({ length: 8 }, (_, i) => goal(i + 2, { helps: [id(1)] })), goal(20)], tasks: {} });
	assert.deepEqual(taken(wide, [c("help", 20, 1)]), []);
});

test("nothing is changed of a goal that is over or completed, and nothing said is said again", () => {
	const read = readOf({ goals: [goal(1, { ended: { at: 5, by: "ops", role: "person" } }), goal(2, { reached: { at: 5, by: "ops", role: "person" } }), goal(3)], tasks: { 1: {}, 2: { goal: null }, 3: {} } });
	assert.deepEqual(taken(read, [task(1, 1), task(1, 2), c("name", 1, "a"), c("name", 2, "b"), c("day", 2, day(3)), c("help", 3, 2), c("help", 3, 1), c("join", 3, 2), c("join", 1, 3)]), []);
	assert.deepEqual(taken(read, [task(2, null)]), [], "a person said so");
	assert.deepEqual(taken(read, [task(3, null)]), ["task"], "and nobody said it of this one");
});

test("a goal that becomes part of another gives it its tasks, its parts, its projects and its links, and ends", () => {
	const read = readOf({ goals: [goal(1, { helps: [id(3)], projects: ["web"], parts: [{ project: "api", part: "exports" }], day: day(20) }), goal(2), goal(3), goal(4, { helps: [id(1)] })], tasks: { 1: { goal: 1 }, 2: { goal: 2 }, 3: {} } });
	const got = changesOver(read, [c("join", 1, 2), task(3, 1)], PI);
	assert.equal(got.taken.length, 2);
	const next = after(read, got).read;
	const into = next.goals.get(id(2));
	assert.deepEqual([into.helps, into.projects, into.parts, into.day], [[id(3)], ["api", "web"], [{ project: "api", part: "exports" }], day(20)]);
	assert.ok(isEnded(next.goals.get(id(1))));
	assert.deepEqual(next.goals.get(id(4)).helps, [id(2)]);
	assert.deepEqual([goalAt(next, 1), goalAt(next, 2), goalAt(next, 3)], [id(2), id(2), id(2)], "a task meant for the one that joined goes with it");
});

test("a set without a goal is without what hangs on it, and a goal nothing is for is not made", () => {
	const all = [c("new", 9, "Billing"), task(1, 9), c("help", 9, 1), task(2, 1)];
	assert.deepEqual(whole(all.slice(1), all), [all[3]]);
	assert.deepEqual(whole(all, all), all);
	assert.deepEqual(withoutEmpty([all[0], all[3]]), [all[3]]);
	assert.deepEqual(aboutOf(all), { goals: [id(1)], tasks: [ref(1), ref(2)] });
	// The same wish the next time, whatever the id and the reason: the name says which goal was to be made.
	assert.equal(goalChangeKey(task(1, 9, "a"), new Map([[id(9), "Billing"]])), goalChangeKey(task(1, 8, "b"), new Map([[id(8), " billing"]])));
	assert.notEqual(goalChangeKey(task(1, 1)), goalChangeKey(task(1, null)));
});

test("as it ships pi gives a task without a goal one by itself and asks for everything else; with every switch off it asks for that too", () => {
	const read = readOf({ goals: [goal(1), goal(2)], tasks: { 1: {}, 2: { goal: 1 }, 3: {}, 4: {}, 5: {} }, set: new Map([[ref(4), { goal: id(1), by: "pi", role: "pi", at: 1 }], [ref(5), { goal: null, by: "sam", role: "person", at: 1 }]]) });
	const all = [task(1, 1), task(2, 2), task(3, 9), c("new", 9, "Billing"), c("help", 1, 2), c("name", 1, "a"), c("day", 1, day(3)), c("join", 2, 1), task(4, 2), task(5, 1)];
	const alone = (switches) => byDoor(all, read, { ...GOAL_SWITCHES, ...switches }).alone;
	assert.deepEqual(alone({}), [all[0]], "not the one that waits for a goal that is asked for");
	const none = { look: false, task: false, link: false, shape: false, words: false };
	assert.deepEqual(alone(none), []);
	assert.deepEqual(byDoor(all, read, none).asks, all);
	assert.deepEqual(alone({ shape: true }), [all[0], all[2], all[3], all[7], all[8]], "another goal for a task pi gave one is a goal of another shape; one a person gave stays theirs, a `none` of theirs too");
	assert.deepEqual(alone({ ...none, shape: true }), [all[7], all[8]], "a goal nothing would be for is not made alone");
	assert.deepEqual(alone({ ...none, link: true }), [all[4]]);
	assert.deepEqual(alone({ ...none, words: true }), [all[5], all[6]]);
	assert.deepEqual(alone({ link: true, task: true, shape: true, words: true }).filter((x) => [all[1], all[9]].includes(x)), []);
});

test("one Undo takes a set back whole, and leaves what somebody changed since", () => {
	const read = readOf({ goals: [goal(1), goal(2, { day: day(5) }), goal(3)], tasks: { 1: {}, 2: { goal: 2 }, 3: { goal: 3 }, 4: {} } });
	const all = [c("new", 9, "Billing"), task(1, 9), task(4, null), c("name", 1, "One"), c("join", 3, 2), c("help", 1, 2)];
	const first = after(read, changesOver(read, all, PI));
	const back = JSON.parse(JSON.stringify(backOf(read, first.change)));
	const whole_ = undoOver(first.read, back, OPS);
	assert.deepEqual([whole_.kept, whole_.gone], [0, [id(9)]]);
	const undone = after(first.read, whole_, OPS).read;
	for (const n of [1, 2, 3]) assert.deepEqual({ ...undone.goals.get(id(n)), from: 0 }, { ...read.goals.get(id(n)), from: 0 }, `goal ${n}`);
	assert.deepEqual([1, 2, 3, 4].map((n) => goalAt(undone, n)), [null, id(2), id(3), null]);
	assert.equal(undone.goals.has(id(9)), false);

	// Since then a person renamed one goal and gave the made goal another task: both stay, and so does what needs them.
	const since = after(first.read, { goals: [{ ...first.read.goals.get(id(1)), name: "Mine", from: undefined }], set: new Map([[ref(4), { goal: id(9), ...OPS }]]) }, OPS).read;
	const part = undoOver(since, back, OPS);
	assert.deepEqual([part.kept, part.gone], [3, []], "the goal that was renamed, the task, and the goal it is for now");
	const left = after(since, part, OPS).read;
	assert.deepEqual([left.goals.get(id(1)).name, goalAt(left, 4), goalAt(left, 1), isEnded(left.goals.get(id(3)))], ["Mine", id(9), null, false]);
	// Taken back twice, the second time there is nothing left of it.
	assert.deepEqual((({ goals, gone, set }) => [goals.length, gone.length, set.size])(undoOver(undone, back, OPS)), [0, 0, 0]);
});

test("what pi changed stands in the story as pi's, and the next look finds nothing more to say of it", () => {
	const read = turnOf(readOf({ goals: [goal(1), goal(2)], tasks: { 1: {}, 2: {} } })).read;
	const { read: next, events } = after(read, changesOver(read, [task(1, 1), c("help", 1, 2)], PI));
	assert.ok(events.length > 0 && events.every((e) => e.by === "pi" && e.role === "pi"), JSON.stringify(events));
	assert.deepEqual(turnOf({ ...next, at: NOW + 60_000 }).write.events, []);
});

test("pi does not say twice that a task needs no goal, nor at all where two goals fit it", () => {
	const none = [{ k: "task", ref: ref(1), goal: null, why: null }];
	const two = readOf({ goals: [goal(1, { label: "a" }), goal(2, { label: "b" })], tasks: { 1: { labels: ["a", "b"] } } });
	assert.equal(changesOver(two, none, PI).taken.length, 0);
	assert.equal(changesOver(two, [{ ...none[0], goal: id(2) }], PI).taken.length, 1, "one of the two can be named");
	// Its label is that of a goal that is over: pi says once that it needs none.
	const over = readOf({ goals: [goal(1, { label: "a", ended: OPS }), goal(2)], tasks: { 1: { labels: ["a"] } } });
	const said = changesOver(over, none, PI);
	assert.equal(said.taken.length, 1);
	assert.equal(changesOver({ ...over, set: said.set }, none, PI).taken.length, 0);
});

test("an Undo leaves what a person said since of whether the goal is completed", () => {
	const read = readOf({ goals: [goal(1), goal(2, { reached: OPS })], tasks: { 1: {} } });
	const made = changesOver(read, [{ k: "name", goal: id(1), name: "Better", why: null }], PI);
	const back = backOf(read, made);
	const now = { ...read, goals: new Map([...read.goals, [id(1), { ...read.goals.get(id(1)), name: "Better", reached: OPS }]]) };
	const undo = undoOver(now, back, OPS);
	assert.deepEqual([undo.kept, undo.goals.map((g) => [g.name, g.reached])], [0, [["Goal 1", OPS]]]);
	const later = { ...read, goals: new Map([...read.goals, [id(1), { ...read.goals.get(id(1)), name: "Better", notYet: OPS }]]) };
	assert.deepEqual(undoOver(later, back, OPS).goals.map((g) => [g.name, g.notYet]), [["Goal 1", OPS]]);
});
