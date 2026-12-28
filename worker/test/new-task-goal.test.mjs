import assert from "node:assert/strict";
import { test } from "node:test";
import { fileGoalId } from "../src/goals.mjs";
import { makeGiveGoal } from "../src/new-task-goal.mjs";
import { NOW, OPS, goal, id, readOf, ref } from "./helpers/goal-read-fixture.mjs";

// Issue #1674: the goal a person picked on New task, given to the issue once the forge made it.

/** `giveGoal` over reads a test names, one a try, and what it wrote. `lost` how many writes are lost first. */
function world(reads, { lost = 0 } = {}) {
	const list = [].concat(reads);
	const w = { writes: [], asked: 0 };
	w.give = makeGiveGoal({
		now: () => NOW + 5, read: async () => list[Math.min(w.asked++, list.length - 1)],
		store: { write: async (body) => { w.writes.push(body); return w.writes.length > lost; } },
	});
	return w;
}
const ask = (over = {}) => ({ ref: ref(9), goal: id(1), by: "ops", ...over });

test("the goal is given in the person's name, with its row in the audit file, and to an issue the roadmap does not know yet", async () => {
	const w = world(readOf({ goals: [goal(1)], tasks: { 1: {} } }));
	assert.equal(await w.give(ask({ ref: "github:Acme/API#9" })), "set");
	const [write] = w.writes;
	assert.deepEqual([...write.set], [[ref(9), { goal: id(1), at: NOW + 5, by: "ops", role: "person" }]]);
	assert.deepEqual(write.rows, [{ outcome: "goal-task", goal: id(1), ref: "github:Acme/API#9", for: id(1), writer: { kind: "person", by: "ops" } }]);
	const none = world(readOf({ goals: [goal(1)] }));
	assert.equal(await none.give(ask({ goal: null })), "set");
	assert.equal([...none.writes[0].set][0][1].goal, null, "a task that needs none");
});

test("what somebody said meanwhile stays, and a goal that ended or is gone is not given", async () => {
	const said = world(readOf({ goals: [goal(1), goal(2)], set: new Map([[ref(9), { goal: id(2), ...OPS }]]) }));
	assert.deepEqual([await said.give(ask()), said.writes.length], ["there", 0]);
	const over = world(readOf({ goals: [goal(1, { ended: OPS })] }));
	assert.deepEqual([await over.give(ask()), over.writes.length], ["gone", 0]);
	const gone = world(readOf({ goals: [] }));
	assert.deepEqual([await gone.give(ask()), gone.writes.length], ["gone", 0]);
});

test("a write that another one came before is made again over the goals as they are then, and is given up after a few", async () => {
	const [first, then] = [readOf({ goals: [goal(1)] }), { ...readOf({ goals: [goal(1)] }), rev: "5" }];
	const w = world([first, then], { lost: 1 });
	assert.equal(await w.give(ask()), "set");
	assert.deepEqual(w.writes.map((x) => x.rev), ["4", "5"]);
	const never = world(first, { lost: 99 });
	await assert.rejects(never.give(ask()), (e) => e.code === "goals-busy");
	assert.equal(never.writes.length, 4);
});

test("a goal of projects.json gets its record with the first task that is given to it", async () => {
	const projects = [{ id: "api", members: ["github:acme/api"], goal: { name: "Billing launch", date: "2027-01-10" } }];
	const file = fileGoalId("Billing launch");
	const w = world(readOf({ projects }));
	assert.equal(await w.give(ask({ goal: file })), "set");
	assert.deepEqual(w.writes[0].goals.map((g) => [g.id, g.name]), [[file, "Billing launch"]]);
});
