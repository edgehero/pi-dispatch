import assert from "node:assert/strict";
import { test } from "node:test";
import { GOAL_SUBGOALS_MAX, dayOfGoal, fileGoalId, fileGoalsOf, goalFieldsOf, goalRecordOf, goalsAbove, goalsOf, goalsUnder, laterThan, linksProblem, makeTaskGoals, planGoalId, planGoalName, storedGoalOf, subgoalMap } from "../src/goals.mjs";

const id = (n) => `g${String(n).padStart(12, "0")}`;
const made = { at: 1, by: "ops", role: "person" };
const goal = (n, more = {}) => goalRecordOf({ v: 1, id: id(n), name: `Goal ${n}`, helps: [], projects: ["api"], parts: [], made, ...more });
const map = (...list) => new Map(list.map((g) => [g.id, g]));
const PROJECTS = [
	{ id: "api", members: ["github:acme/api"], progress: { parts: [{ id: "exports", name: "Exports", label: "area:exports" }, { id: "docs", name: "Docs", label: "area:docs" }] }, goal: { name: "Billing launch", date: "2027-01-15" } },
	{ id: "web", members: ["github:acme/web"], goal: { name: "billing  Launch", date: "2027-01-15" } },
];

test("a goal's fields are held to their bounds, and a refusal repeats no word of it", () => {
	const secret = "Zanzibar";
	assert.deepEqual(goalFieldsOf({ name: ` ${secret} `, why: "", day: "2027-01-08", projects: ["api", "api"], parts: [{ project: "api", part: "exports" }], label: "goal:x" }, { projects: PROJECTS }).goal,
		{ name: secret, day: "2027-01-08", projects: ["api"], parts: [{ project: "api", part: "exports" }], label: "goal:x" });
	for (const [raw, says] of [
		[{ name: "" }, /name must be 1 to 120/], [{ name: `${secret}\nx` }, /one line/], [{ name: `${secret}\u200b` }, /name holds/], [{ name: secret, why: "x".repeat(601) }, /1 to 600/],
		[{ name: secret, day: "2027-02-30" }, /real day/], [{ name: secret, projects: [secret] }, /only projects/], [{ name: secret, parts: [{ project: "api", part: "zanzibar" }] }, /parts its projects have/],
	]) {
		const { refusal } = goalFieldsOf(raw, { projects: PROJECTS });
		assert.match(refusal, says);
		assert.doesNotMatch(refusal, /zanzibar/i);
	}
});

test("a record is rebuilt from its known fields, and one of a newer release is none", () => {
	assert.deepEqual(goalRecordOf(JSON.stringify({ ...goal(1), stray: 1, helps: [id(1), id(2), "nope"] })), { ...goal(1), helps: [id(2)] }, "it never helps itself");
	for (const bad of [{ ...goal(1), v: 2 }, { ...goal(1), day: "soon" }, { ...goal(1), made: "x" }, { ...goal(1), id: "x" }, "{"]) assert.equal(goalRecordOf(bad), null);
});

test("a goal of projects.json and a plan's stand by themselves, until a stored record has their id", () => {
	const plan = { id: "0123456789abcdef", project: "api", state: "open", goal: "Exports never lie. They say why.\nAlso when many ask.", by: "2027-01-08", at: "2026-12-01T00:00:00.000Z", who: { by: "ops", via: "console" }, tasks: [] };
	const goals = goalsOf({ projects: PROJECTS, plans: [plan, { ...plan, id: "f".repeat(16), state: "expired" }] });
	assert.deepEqual([...goals.values()].map((g) => [g.id, g.name, g.day, g.projects, g.from]), [
		[fileGoalId("Billing launch"), "Billing launch", "2027-01-15", ["api", "web"], "file"], [planGoalId(plan.id), "Exports never lie", "2027-01-08", ["api"], "plan"],
	]);
	assert.equal(goals.get(planGoalId(plan.id)).why, plan.goal);
	const file = fileGoalsOf(PROJECTS)[0];
	const stored = storedGoalOf({ ...file, day: "2027-01-20" });
	assert.equal("made" in stored, false, "nobody knows who made it, and whoever changes it first did not");
	assert.deepEqual(goalRecordOf(JSON.stringify(stored)), stored);
	const both = goalsOf({ stored: [stored], projects: PROJECTS });
	assert.equal(both.size, 1);
	assert.deepEqual([both.get(file.id).day, both.get(file.id).fileDay, both.get(file.id).from], ["2027-01-20", "2027-01-15", "store"]);
	assert.equal(goalsOf({ stored: [storedGoalOf(file)], projects: PROJECTS }).get(file.id).fileDay, undefined);
	assert.equal(planGoalName("x".repeat(300)).length <= 120, true);
});

test("a subgoal helps two goals and stands under both; an ended goal holds nobody", () => {
	const goals = map(goal(1), goal(2), goal(3, { helps: [id(1), id(2)] }), goal(4, { helps: [id(3)] }), goal(5, { helps: [id(1)], ended: made }));
	const subs = subgoalMap(goals);
	assert.deepEqual([1, 2, 3].map((n) => goalsUnder(subs, id(n)).map((g) => g.id)), [[id(3), id(4)], [id(3), id(4)], [id(4)]]);
	assert.deepEqual(goalsAbove(goals, id(4)).map((g) => g.id), [id(3), id(1), id(2)]);
	assert.equal(linksProblem(goals), null);
});

test("a circle, a fourth level, a ninth subgoal and a goal that is gone are refused, each by the goal it is about", () => {
	const chain = (n, more = {}) => map(...Array.from({ length: n }, (_, i) => goal(i + 1, i === 0 ? more : { helps: [id(i)] })));
	assert.deepEqual(linksProblem(chain(3, { helps: [id(3)] }), [id(1)]), { why: "circle", id: id(1), ids: [id(1), id(3), id(2)] });
	assert.equal(linksProblem(chain(3)), null);
	assert.equal(linksProblem(chain(4), [id(4)]).why, "deep");
	assert.equal(linksProblem(chain(4), [id(2)]).why, "deep", "also where the change is in the middle");
	const wide = (n) => map(goal(1), ...Array.from({ length: n }, (_, i) => goal(i + 2, { helps: [id(1)] })));
	assert.equal(linksProblem(wide(GOAL_SUBGOALS_MAX)), null);
	assert.deepEqual(linksProblem(wide(GOAL_SUBGOALS_MAX + 1), [id(3)]), { why: "many", id: id(1) });
	assert.deepEqual(linksProblem(map(goal(1, { helps: [id(9)] }))), { why: "gone", id: id(1), on: id(9) });
	assert.equal(linksProblem(wide(GOAL_SUBGOALS_MAX + 1), []), null, "what nobody touched stops nobody");
});

test("a later day than a goal it helps is said, and a goal without a day takes the first one's that has it", () => {
	const goals = map(goal(1, { day: "2027-01-15" }), goal(2), goal(3, { helps: [id(2), id(1)], day: "2027-01-20" }), goal(4, { helps: [id(2), id(1)] }), goal(5));
	assert.deepEqual(laterThan(goals, id(3)).map((g) => g.id), [id(1)]);
	assert.deepEqual([3, 4, 5].map((n) => dayOfGoal(goals, id(n))), [{ day: "2027-01-20", of: id(3) }, { day: "2027-01-15", of: id(1) }, { day: null, of: null }]);
});

test("issue #1707: a plan made for a goal there is gives it its tasks and is none itself; one that helps another is a goal of its own that says so", () => {
	const plan = { id: "0123456789abcdef", project: "api", state: "open", goal: "Exports by mail", by: null, at: "2026-12-01T00:00:00.000Z", who: { by: "ops", via: "new-task" }, tasks: [{ ref: "github:acme/api#1" }] };
	const stored = [goal(1)];
	const [aim, helps] = [{ ...plan, aim: id(1) }, { ...plan, helps: id(1) }];
	assert.deepEqual([...goalsOf({ stored, projects: [], plans: [aim] }).keys()], [id(1)]);
	const both = goalsOf({ stored, projects: [], plans: [helps] });
	assert.deepEqual([both.get(planGoalId(plan.id)).helps, goalsUnder(subgoalMap(both), id(1)).map((g) => g.id)], [[id(1)], [planGoalId(plan.id)]]);
	const of = (p, goals) => makeTaskGoals({ goals, plans: [p], projects: PROJECTS })("github:acme/api#1");
	assert.deepEqual([of(aim, map(...stored)), of(helps, both)], [{ goal: id(1), by: "plan" }, { goal: planGoalId(plan.id), by: "plan" }]);
	assert.deepEqual(of(aim, map(goal(1, { ended: made }))), { goal: null, by: "plan", over: id(1) }, "one that ended hands its tasks to no other");
});

test("a task is for one goal: a word, then its plan, its label and its part; two at one step are none, and named", () => {
	const plan = { id: "0123456789abcdef", tasks: [{ ref: "github:acme/api#1" }, { ref: "github:acme/api#2" }] };
	const p = goalRecordOf({ ...goal(9), id: planGoalId(plan.id) });
	const goals = map(goal(1, { label: "Goal:X" }), goal(2, { parts: [{ project: "api", part: "exports" }] }), goal(3, { parts: [{ project: "api", part: "exports" }], label: "both" }), goal(4, { ended: made }), p);
	const of = makeTaskGoals({ goals, plans: [plan], projects: PROJECTS, set: new Map([["github:acme/api#1", { goal: id(1) }], ["github:acme/api#7", { goal: null }], ["github:acme/api#8", { goal: id(4) }], ["github:acme/api#9", { goal: id(2), role: "plan" }]]) });
	const at = (n, labels = null) => of(`github:acme/api#${n}`, { labels });
	assert.deepEqual(at(1, ["area:exports"]), { goal: id(1), by: "set" });
	assert.deepEqual(at(2, ["goal:x"]), { goal: p.id, by: "plan" });
	assert.deepEqual(at(3, ["goal:x", "area:exports"]), { goal: id(1), by: "label" });
	assert.deepEqual(at(4, ["area:exports"]), { goal: null, two: [id(2), id(3)] });
	assert.deepEqual(at(5, ["goal:x", "both"]), { goal: null, two: [id(1), id(3)] });
	assert.deepEqual(at(7, ["goal:x"]), { goal: null, by: "set" }, "said to be for none");
	assert.deepEqual(at(8, ["goal:x"]), { goal: null, by: "set", over: id(4) }, "its goal ended, and no label hands it to another");
	assert.deepEqual(at(9), { goal: id(2), by: "plan" });
	const over = (...ended) => makeTaskGoals({ goals: map(goal(1, { label: "x", ...(ended.includes(1) && { ended: made }) }), goal(2, { parts: [{ project: "api", part: "exports" }], ...(ended.includes(2) && { ended: made }) }), goal(5, { label: "y" }), goal(6, { label: "y", ended: made })), projects: PROJECTS });
	assert.deepEqual(over(1)("github:acme/api#3", { labels: ["x", "area:exports"] }), { goal: null, by: "label", over: id(1) }, "a label's goal ended: its part gives the task to no other");
	assert.deepEqual(over(2)("github:acme/api#3", { labels: ["area:exports"] }), { goal: null, by: "part", over: id(2) });
	assert.deepEqual(over()("github:acme/api#3", { labels: ["y"] }), { goal: id(5), by: "label" }, "the label of one that ended can be another's");
	assert.deepEqual([at(10), at(11, [])], [{ goal: null }, { goal: null }]);
	assert.deepEqual(makeTaskGoals({ goals: map(goal(2, { parts: [{ project: "api", part: "exports" }] })), projects: PROJECTS })("github:acme/web#3", { labels: ["area:exports"] }), { goal: null }, "a part is its own project's");
});
