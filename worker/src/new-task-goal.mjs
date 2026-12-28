/**
 * The goal a person picked for a task they wrote (issue #1674, `REQ-GOALS`), given to it once the forge made its issue: until then there is nothing to give one to. What it does to the goals is worked out as any change of a
 * person's is (goal-turn.mjs `heldChange`), and it stands in the audit file under their name.
 */
import { heldChange } from "./goal-turn.mjs";
import { isEnded } from "./goals.mjs";

const TRIES = 4;
/**
 * `giveGoal({ ref, goal, by })`: `"set"`, `"there"` where somebody said already what it is for (this one, on an earlier try, too), or `"gone"` where the goal is not there any more. `goal` null for a task that needs none. `read()`
 * the goals as the worker reads them, `store` one that writes with its audit file. Throws where the goals were not read or written.
 */
export const makeGiveGoal = ({ read, store, now = Date.now }) => async ({ ref, goal, by }) => {
	const key = ref.toLowerCase();
	for (let tries = 0; tries < TRIES; tries++) {
		const goals = await read();
		if (goals.set.has(key)) return "there";
		if (goal !== null && (!goals.goals.has(goal) || isEnded(goals.goals.get(goal)))) return "gone";
		const who = { at: now(), by, role: "person" };
		const held = heldChange(goals, { set: new Map([[key, { goal, ...who }]]) }, who);
		if (held.problem !== undefined) return "gone";
		if (await store.write({ ...held.got.write, rows: [{ outcome: "goal-task", goal, ref, for: goal, writer: { kind: "person", by } }] })) return "set";
	}
	throw Object.assign(new Error("the goals were being changed"), { code: "goals-busy" });
};
