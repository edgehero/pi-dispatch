// Issue #1723: a goal is completed, and then proven after 7 days in which its parts worked and a test passed (goal-steps.mjs), over looks of goal-turn.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY_MS, standing } from "../src/goal-read.mjs";
import { GOAL_NEWS, goalEventOf, keptGoalOf } from "../src/goal-story.mjs";
import { planGoalId } from "../src/goals.mjs";
import { proofOf } from "../src/goal-steps.mjs";
import { changeOf, turnOf } from "../src/goal-turn.mjs";
import { partHolds } from "../src/part-state.mjs";
import { NOW, OPS, PLAN, PROJECTS, goal, id, partIs, readOf, ref } from "./helpers/goal-read-fixture.mjs";

const EXPORTS = { parts: [{ project: "api", part: "exports" }] };
const works = (since, passed = null) => ({ exports: partIs("works", { since, passed }) });
const MINUTE = 60_000;
/** As Valkey gives it back. */
const stored = (kept) => new Map([...kept].map(([key, k]) => [key, keptGoalOf(JSON.stringify(k))]));
/** One look after another over the same deployment: each step is `[when, what is another]`, and answers the turn. */
function lives(first) {
	let now = { ...first };
	let turn = null;
	return (at, more = {}) => {
		now = { ...now, ...more };
		turn = turnOf(readOf({ ...now, at, ...(turn !== null && { kept: stored(turn.read.kept), sorted: turn.read.sorted, set: turn.read.set, was: Object.fromEntries(turn.read.done) }) }));
		return { turn, row: (n = 1) => turn.after.goals.get(id(n)), kinds: (n = 1) => turn.write.events.filter((e) => e.goal === id(n)).map((e) => e.k), line: (k, n = 1) => turn.write.events.find((e) => e.goal === id(n) && e.k === k), kept: (n = 1) => keptGoalOf(JSON.stringify(turn.read.kept.get(id(n)))) };
	};
}

test("a goal is completed the day its last task is done, and proven 7 days later once a test passed since, without a person", () => {
	const look = lives({ goals: [goal(1, EXPORTS)], tasks: { 1: { goal: 1, days: 1 } }, parts: works(NOW - DAY_MS, NOW - DAY_MS) });
	assert.deepEqual([look(NOW).row().state, look(NOW).row().steps], ["work", null]);
	const end = NOW + 20 * MINUTE;
	const done = look(end + MINUTE, { tasks: {}, work: { 1: { runs: 1, itemState: "closed", closedAt: end, pr: { number: 41, state: "merged" } } } });
	assert.deepEqual([done.row().state, done.row().steps], ["completed", { completed: { at: end, ref: ref(1) }, from: end, tested: null, proven: null }]);
	assert.deepEqual(done.line("completed"), { at: end, goal: id(1), k: "completed", ref: ref(1), pulls: ["github:acme/api#41"], slack: ["none", "completed"] });
	assert.deepEqual(proofOf(done.row().steps, end + 2 * DAY_MS), { days: 2, of: 7, due: end + 7 * DAY_MS, tested: null });

	const late = look(end + 8 * DAY_MS);
	assert.deepEqual([late.row().state, late.kinds(), proofOf(late.row().steps, end + 8 * DAY_MS).days], ["completed", [], 7], "7 days without a passed test prove nothing");
	const passed = end + 9 * DAY_MS;
	const proven = look(passed + MINUTE, { parts: works(NOW - DAY_MS, passed) });
	assert.deepEqual([proven.row().state, proven.row().steps.proven, proven.kinds()], ["proven", { at: passed }, ["tested", "proven"]]);
	assert.equal(proofOf(proven.row().steps, passed), null);
	assert.deepEqual([proven.kept().spans.map(([state]) => state), proven.kept().since], [["work", "completed", "proven"], passed]);
	assert.deepEqual(look(passed + DAY_MS).kinds(), [], "and it is said once");
});

test("a test in those days is enough, and the day it is proven is the seventh, whenever a look sees it", () => {
	const look = lives({ goals: [goal(1, EXPORTS)], parts: works(NOW - MINUTE, NOW - MINUTE) });
	assert.equal(look(NOW).row().steps.from, NOW - MINUTE);
	const tested = look(NOW + DAY_MS, { parts: works(NOW - MINUTE, NOW + DAY_MS - MINUTE) });
	assert.deepEqual([tested.kinds(), tested.row().steps.tested], [["tested"], NOW + DAY_MS - MINUTE]);
	assert.deepEqual(look(NOW + 7 * DAY_MS - 2 * MINUTE).row().state, "completed", "not a moment before");
	assert.deepEqual(look(NOW + 9 * DAY_MS).row().steps.proven, { at: NOW - MINUTE + 7 * DAY_MS });
});

test("a part that breaks takes both back, also between two looks, and the days start again", () => {
	const goals = [goal(1), goal(2, { helps: [id(1)], ...EXPORTS })];
	const look = lives({ goals, parts: works(NOW - 8 * DAY_MS, NOW - DAY_MS) });
	assert.deepEqual([look(NOW).row(1).state, look(NOW).row(2).state], ["proven", "proven"]);
	const fell = NOW + DAY_MS;
	const broke = look(fell + MINUTE, { parts: { exports: partIs("broke", { since: fell }) } });
	assert.deepEqual([broke.row(2).steps, broke.kinds(2), broke.kinds(1), broke.line("back", 2).at], [null, ["back"], ["back"], fell]);
	const fixed = fell + 5 * MINUTE;
	const again = look(fixed + MINUTE, { parts: works(fixed, fixed) });
	assert.deepEqual([again.row(2).steps.from, again.row(1).state, again.kinds(2)], [fixed, "completed", ["completed"]]);
	// Broken and put right before anybody looked: both are said, and the days are new.
	const quick = look(fixed + 3 * DAY_MS + MINUTE, { parts: works(fixed + 3 * DAY_MS, fixed + 3 * DAY_MS) });
	assert.deepEqual([quick.kinds(2), quick.kinds(1), quick.row(2).steps.from, quick.row(1).steps.completed.at], [["back", "completed"], ["back", "completed"], fixed + 3 * DAY_MS, fixed + 3 * DAY_MS]);
	assert.equal(quick.kept(2).spans.at(-1)[0], "completed");
	assert.deepEqual(look(fixed + 3 * DAY_MS + 9 * MINUTE).kinds(2), [], "once");
});

test("a task given later does not take it back; a new subgoal does, and one that was ready already does not", () => {
	const look = lives({ goals: [goal(1, EXPORTS)], parts: works(NOW - MINUTE) });
	look(NOW);
	const since = look(NOW + MINUTE, { tasks: { 7: { goal: 1, days: 2 } } });
	assert.deepEqual([since.row().state, since.row().own.length, since.kinds()], ["completed", 1, []]);
	const two = [goal(1), goal(2, { helps: [id(1)], ...EXPORTS })];
	const over = lives({ goals: two, parts: works(NOW - 8 * DAY_MS, NOW - DAY_MS) });
	assert.equal(over(NOW).row(1).state, "proven");
	const said = { reached: { at: NOW - 3 * DAY_MS, by: "sam", role: "person" } };
	const ready = over(NOW + MINUTE, { goals: [...two, goal(3, { helps: [id(1)], ...said })] });
	assert.deepEqual([ready.row(1).state, ready.kinds(1), ready.line("back", 1).to], ["completed", ["back"], "completed"], "it is not proven any more");
	const open = over(NOW + 2 * MINUTE, { goals: [...two, goal(3, { helps: [id(1)] })], tasks: { 9: { goal: 3 } } });
	assert.deepEqual([open.row(1).steps, open.kinds(1)], [null, ["back"]]);
});

test("a goal over subgoals is completed on the day of the last one and proven on the day the last one is; one that nothing tests keeps it from being proven", () => {
	const goals = [goal(1), goal(2, { helps: [id(1)], ...EXPORTS }), goal(3, { helps: [id(1)], reached: { at: NOW - 2 * DAY_MS, by: "sam", role: "person" } })];
	const at = NOW + 8 * DAY_MS;
	const look = lives({ goals, parts: works(NOW - MINUTE, NOW - MINUTE) });
	assert.deepEqual(look(NOW).row(1).steps, { completed: { at: NOW - MINUTE, on: id(2) }, from: null, tested: null, proven: null });
	assert.equal(proofOf(look(NOW).row(1).steps, NOW), null);
	const later = look(at, { parts: works(NOW - MINUTE, NOW + DAY_MS) });
	assert.deepEqual([later.row(2).state, later.row(3).state, later.row(1).state], ["proven", "completed", "completed"]);
	assert.deepEqual(later.line("proven", 2).above, [{ goal: id(1), proven: [1, 2] }]);
});

test("a person's word completes and never proves; a part it gets later does, and the day stays the one they said", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const look = lives({ goals: [goal(1, word)] });
	assert.deepEqual(look(NOW).row().steps, { completed: word.reached, from: null, tested: null, proven: null });
	assert.equal(look(NOW + 30 * DAY_MS).row().state, "completed");
	const from = NOW + 31 * DAY_MS;
	const part = look(from + MINUTE, { goals: [goal(1, { ...word, ...EXPORTS })], parts: works(from, from) });
	assert.deepEqual([part.row().steps.completed, part.row().steps.from, part.kinds()], [word.reached, from, []]);
	const proven = look(from + 8 * DAY_MS, { parts: works(from, from + DAY_MS) });
	assert.deepEqual([proven.row().state, proven.row().steps.completed.at], ["proven", NOW]);
	const back = look(from + 8 * DAY_MS + MINUTE, { goals: [goal(1, EXPORTS)] });
	assert.deepEqual([back.row().state, back.row().steps.completed], ["proven", { at: from }], "without the word it is the day its part says");
});

test("what nobody could read changes nothing, and completes nothing", () => {
	const look = lives({ goals: [goal(1, EXPORTS)], parts: works(NOW - MINUTE) });
	const steps = look(NOW).row().steps;
	const unread = look(NOW + MINUTE, { parts: { exports: null } });
	assert.deepEqual([unread.row().steps, unread.kinds()], [steps, []]);
	assert.equal(lives({ goals: [goal(1, EXPORTS)], parts: { exports: null } })(NOW).row().steps, null);
	const cut = lives({ goals: [goal(1, EXPORTS)], parts: works(NOW - MINUTE), cut: true });
	assert.equal(cut(NOW).row().steps, null);
	assert.equal(cut(NOW + MINUTE, { cut: false }).row().state, "completed");
	assert.equal(cut(NOW + 2 * MINUTE, { cut: true }).row().state, "completed", "and it stays so");
});

test("what was reached before the upgrade by its parts is proven since the same day, what a person said is completed, and neither gives a line", () => {
	const since = NOW - 20 * DAY_MS;
	const old = (more = {}) => JSON.stringify({ v: 1, at: NOW - MINUTE, state: "reached", since, slack: "reached", began: true, day: null, spans: [["work", since - DAY_MS], ["reached", since]], parts: { "api/exports": "proven" }, holds: [], path: {}, own: {}, lates: false, ...more });
	const kept = new Map([[id(1), keptGoalOf(old())], [id(2), keptGoalOf(old())], [id(3), keptGoalOf(old({ parts: {} }))]]);
	const goals = [goal(1), goal(2, { helps: [id(1)], ...EXPORTS }), goal(3, { reached: { at: since, by: "sam", role: "person" } })];
	const parts = { exports: partIs("proven", { works: since - 9 * DAY_MS, passed: NOW - DAY_MS }) };
	// A task was open when its parts were proven: then that did not count.
	const turn = turnOf(readOf({ goals, parts, kept, tasks: { 1: { goal: 2 } } }));
	assert.deepEqual([1, 2, 3].map((n) => { const { state, steps } = turn.after.goals.get(id(n)); return [state, steps.proven?.at ?? null, steps.completed.at]; }), [["proven", since, since - 9 * DAY_MS], ["proven", since, since - 9 * DAY_MS], ["completed", null, since]]);
	assert.deepEqual(turn.write.events, []);
	assert.deepEqual(turn.read.kept.get(id(3)).spans.at(-1), ["completed", since]);
	assert.deepEqual(turn.read.kept.get(id(2)).spans, [["work", since - DAY_MS], ["completed", since - DAY_MS], ["proven", since]], "the one word there was is two now, and stands once");
	assert.deepEqual(turnOf({ ...readOf({ goals, parts, tasks: { 1: { goal: 2 } } }), kept: turn.read.kept }).write.events, []);
	const line = (more) => goalEventOf(JSON.stringify({ at: 1, goal: id(1), k: "reached", slack: [3, "reached"], ...more }));
	assert.deepEqual([line({ on: "api/exports" }).k, line({ on: id(2) }).k, line({ by: "sam", role: "person" }).k, line({}).slack], ["proven", "completed", "completed", [3, "completed"]]);
	// One that was under way then, and is completed by the new rule, was so on the day it happened.
	const work = new Map([[id(2), keptGoalOf(old({ state: "work", slack: "idle", spans: [["work", since - DAY_MS]] }))]]);
	const found = turnOf(readOf({ goals: [goal(2, EXPORTS)], parts: works(NOW - 3 * DAY_MS), kept: work }));
	assert.deepEqual(found.write.events.map((e) => [e.k, e.at]), [["completed", NOW - 3 * DAY_MS]]);
});

test("a goal is completed no earlier than it was made, nor before a look that still had it open, and never while a project it names has no roadmap", () => {
	const made = { at: NOW - 5 * MINUTE, by: "ops", role: "person" };
	assert.equal(turnOf(readOf({ goals: [goal(1, { ...EXPORTS, made })], parts: works(NOW - DAY_MS) })).after.goals.get(id(1)).steps.completed.at, made.at);
	const look = lives({ goals: [goal(1), goal(2, { helps: [id(1)], ...EXPORTS }), goal(3, { helps: [id(1)] })], tasks: { 1: { goal: 2 }, 2: { goal: 3 } }, parts: works(NOW - DAY_MS) });
	look(NOW);
	const seen = look(NOW + MINUTE, { tasks: { 2: { goal: 3 } }, work: { 1: { runs: 1, itemState: "closed", closedAt: NOW - 60 * MINUTE } } });
	assert.deepEqual([seen.row(2).steps.completed.at, seen.row(1).steps], [NOW, null], "the look before had its task open");
	const over = look(NOW + 2 * MINUTE, { goals: [goal(1), goal(2, { helps: [id(1)], ...EXPORTS }), goal(3, { helps: [id(1)], ended: OPS })] });
	assert.equal(over.row(1).steps.completed.at, NOW + MINUTE, "and the look before that had its subgoal open");
	const bare = { ...readOf({ goals: [goal(1, EXPORTS)], parts: works(NOW - DAY_MS) }), reads: [{ id: "api", roadmap: null, facts: null }] };
	assert.equal(turnOf(bare).after.goals.get(id(1)).steps, null);
});

test("the days of the proof are days of the calendar, as a part's are", () => {
	const midnight = Math.ceil(NOW / DAY_MS) * DAY_MS;
	const steps = { completed: { at: midnight - MINUTE }, from: midnight - MINUTE, tested: null, proven: null };
	assert.deepEqual([proofOf(steps, midnight - 1).days, proofOf(steps, midnight + MINUTE).days], [0, 1]);
});

test("a goal made of what works already says so in its story, by a person and by pi", () => {
	const read = readOf({ parts: works(NOW - DAY_MS) });
	const { events, after } = changeOf(read, { goals: [goal(1, { ...EXPORTS, made: OPS })], who: OPS });
	assert.equal(after.goals.get(id(1)).state, "completed");
	assert.deepEqual(events.map((e) => [e.k, e.at, e.by]), [["made", OPS.at, "sam"], ["completed", OPS.at, undefined]], "its part works, and nobody said so");
	assert.ok(GOAL_NEWS.includes("completed") && GOAL_NEWS.includes("proven"));
});

test("a person's word starts the days once its parts work, also while a task of it is open", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const look = lives({ goals: [goal(1, { ...word, ...EXPORTS })], tasks: { 1: { goal: 1, lane: "later" } }, parts: works(NOW - DAY_MS) });
	assert.deepEqual(look(NOW).row().steps, { completed: word.reached, from: NOW, tested: null, proven: null, word: true });
	assert.equal(look(NOW + 8 * DAY_MS, { parts: works(NOW - DAY_MS, NOW + DAY_MS) }).row().state, "proven");
	const building = lives({ goals: [goal(1, { ...word, ...EXPORTS })], parts: { exports: partIs("building") } });
	assert.deepEqual([building(NOW).row().state, building(NOW).row().steps.from], ["completed", null]);
});

test("a part that broke and was put right between two looks ends a person's word, and the days begin at the repair", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const look = lives({ goals: [goal(1, { ...word, ...EXPORTS })], parts: works(NOW - DAY_MS) });
	look(NOW);
	const fixed = NOW + 2 * DAY_MS;
	const back = look(fixed + MINUTE, { parts: works(fixed) });
	assert.deepEqual([back.kinds(), back.row().steps.completed, back.row().steps.from], [["back", "completed"], { at: fixed, on: "api/exports" }, fixed]);
	assert.equal(back.turn.write.goals.find((g) => g.id === id(1)).reached, undefined, "the word is over for good");
});

test("the days a person's word started end with it while a task is still open, and are the goal's own once none is", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const first = { goals: [goal(1, { ...word, ...EXPORTS })], tasks: { 1: { goal: 1, lane: "later" } }, parts: works(NOW - DAY_MS) };
	const plain = { goals: [goal(1, EXPORTS)] };
	const taken = lives(first);
	taken(NOW);
	assert.equal(taken(NOW + DAY_MS, plain).row().state, "work", "as it was before the word");
	const late = lives(first);
	late(NOW);
	late(NOW + 8 * DAY_MS, { parts: works(NOW - DAY_MS, NOW + DAY_MS) });
	assert.equal(late(NOW + 9 * DAY_MS, plain).row().steps, null, "also once it was proven by them");
	const unread = lives(first);
	unread(NOW);
	assert.equal(unread(NOW + DAY_MS, { ...plain, parts: { exports: null } }).row().steps, null);
	const over = lives(first);
	over(NOW);
	assert.equal(over(NOW + DAY_MS, { tasks: {} }).row().steps.word, undefined);
	assert.deepEqual(over(NOW + 2 * DAY_MS, { ...plain, tasks: { 2: { goal: 1 } } }).row().steps, { completed: { at: NOW }, from: NOW, tested: null, proven: null }, "completed by itself meanwhile, so a task given later does not take it back");
	const own = lives({ ...plain, parts: works(NOW - DAY_MS) });
	own(NOW - MINUTE);
	own(NOW + MINUTE, { goals: [goal(1, { ...word, ...EXPORTS })], tasks: { 3: { goal: 1 } } });
	assert.equal(own(NOW + DAY_MS, plain).row().state, "completed", "it was completed by its part before anybody said so");
});

test("a part a goal gets later did not break for it: the person's word stands, also over subgoals", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const both = { parts: [...EXPORTS.parts, { project: "api", part: "billing" }] };
	const projects = [{ ...PROJECTS[0], progress: { parts: [...PROJECTS[0].progress.parts, { id: "billing", name: "Billing", label: "area:billing" }] } }];
	const later = NOW + 2 * DAY_MS;
	for (const billing of [partIs("works", { since: later }), partIs("broke", { since: later }), partIs("building")]) {
		const look = lives({ projects, goals: [goal(1, { ...word, ...EXPORTS })], tasks: { 1: { goal: 1 } }, parts: { ...works(NOW - DAY_MS), billing } });
		look(NOW);
		look(later - MINUTE);
		for (const at of [later + MINUTE, later + DAY_MS]) {
			const got = look(at, { goals: [goal(1, { ...word, ...both })] });
			assert.deepEqual([got.row().steps.completed, got.turn.read.goals.get(id(1)).reached], [word.reached, word.reached], billing.state);
		}
	}
	const over = lives({ goals: [goal(1, { ...word, ...EXPORTS }), goal(2, { helps: [id(1)] })], parts: { exports: partIs("building") } });
	over(NOW);
	assert.deepEqual(over(later, { parts: works(later - MINUTE) }).turn.read.goals.get(id(1)).reached, word.reached, "its own part began to work");
});

test("a part a proven goal gets later begins its days again, and says nowhere that it was not completed, also above it", () => {
	const both = { parts: [...EXPORTS.parts, { project: "api", part: "billing" }] };
	const projects = [{ ...PROJECTS[0], progress: { parts: [...PROJECTS[0].progress.parts, { id: "billing", name: "Billing", label: "area:billing" }] } }];
	for (const tasks of [{}, { 1: { goal: 1, lane: "later" } }]) {
		const goals = (more) => [goal(1, { reached: { at: NOW, by: "sam", role: "person" }, helps: [id(2)], ...more }), goal(2)];
		const look = lives({ projects, goals: goals(EXPORTS), tasks, parts: { ...works(NOW - DAY_MS, NOW + DAY_MS), billing: partIs("works", { since: NOW + DAY_MS }) } });
		look(NOW);
		assert.equal(look(NOW + 8 * DAY_MS).row().state, "proven");
		const got = look(NOW + 9 * DAY_MS, { goals: goals(both) });
		assert.deepEqual([got.row().state, got.row().steps.from, got.row(2).state], ["completed", NOW + DAY_MS, "completed"]);
		for (const n of [1, 2]) assert.deepEqual([got.kinds(n).filter((k) => k === "completed"), got.turn.write.events.filter((e) => e.goal === id(n) && e.k === "back").map((e) => e.to)], [[], ["completed"]], `goal ${n}: it is only not proven any more`);
		assert.equal(got.line("back").at, NOW + 9 * DAY_MS);
		// One that has proved itself since then as well changes nothing at all.
		const same = lives({ projects, goals: goals(EXPORTS), tasks, parts: { ...works(NOW - DAY_MS, NOW + 9 * DAY_MS), billing: partIs("works", { since: NOW + DAY_MS, passed: NOW + 9.2 * DAY_MS }) } });
		same(NOW);
		const day = same(NOW + 9.5 * DAY_MS).row().steps.proven;
		const given = same(NOW + 10 * DAY_MS, { goals: goals(both) });
		assert.deepEqual([given.row().state, given.row().steps.proven, given.kinds().filter((k) => ["back", "completed", "proven"].includes(k))], ["proven", day, []]);
	}
});

test("a part that nobody could read before it broke ends a person's word, and one repaired while nobody could read it does", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const reached = (got) => got.turn.read.goals.get(id(1)).reached;
	const never = lives({ goals: [goal(1, word)], parts: { exports: null } });
	never(NOW);
	assert.deepEqual(reached(never(NOW + DAY_MS, { goals: [goal(1, { ...word, ...EXPORTS })] })), word.reached, "nothing is known of it");
	const broke = never(NOW + 2 * DAY_MS + MINUTE, { parts: { exports: partIs("broke", { since: NOW + 2 * DAY_MS }) } });
	assert.deepEqual([broke.row().state === "completed", reached(broke)], [false, undefined]);
	const away = lives({ goals: [goal(1, { ...word, ...EXPORTS })], parts: works(NOW - DAY_MS) });
	away(NOW);
	for (const day of [1, 2]) assert.deepEqual(reached(away(NOW + day * DAY_MS, { parts: { exports: null } })), word.reached);
	const back = away(NOW + 2 * DAY_MS + MINUTE, { parts: works(NOW + 1.5 * DAY_MS) });
	assert.deepEqual([reached(back), back.kinds()], [undefined, ["back", "completed"]]);
});

test("a part that was broken when the person said it ends the word once it is repaired and breaks again, also between two looks", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const broke = (since) => ({ exports: partIs("broke", { since }) });
	const look = lives({ goals: [goal(1, EXPORTS)], parts: broke(NOW - DAY_MS) });
	look(NOW - MINUTE);
	assert.deepEqual(look(NOW + DAY_MS, { goals: [goal(1, { ...word, ...EXPORTS })] }).turn.read.goals.get(id(1)).reached, word.reached, "said with the part broken");
	assert.equal(look(NOW + 2 * DAY_MS, { parts: broke(NOW + 1.5 * DAY_MS) }).turn.read.goals.get(id(1)).reached, undefined);
});

test("a part that worked for longer, but passed no test since the goal was completed, keeps it from being proven until it does", () => {
	const projects = [{ ...PROJECTS[0], progress: { parts: [...PROJECTS[0].progress.parts, { id: "billing", name: "Billing", label: "area:billing" }] } }];
	const both = { parts: [...EXPORTS.parts, { project: "api", part: "billing" }] };
	const old = partIs("works", { since: NOW - 3 * DAY_MS });
	for (const given of [2, 9]) {
		const look = lives({ projects, goals: [goal(1, EXPORTS)], parts: { ...works(NOW - DAY_MS, NOW + 0.9 * DAY_MS), billing: old } });
		look(NOW);
		look(NOW + DAY_MS);
		if (given === 9) assert.equal(look(NOW + 8 * DAY_MS).row().state, "proven");
		assert.equal(look(NOW + given * DAY_MS, { goals: [goal(1, both)] }).row().state, "completed");
		assert.equal(look(NOW + 10 * DAY_MS).row().state, "completed", "10 days, and no test of the second part");
		const passed = look(NOW + 11 * DAY_MS, { parts: { ...works(NOW - DAY_MS, NOW + 0.9 * DAY_MS), billing: partIs("works", { since: NOW - 3 * DAY_MS, passed: NOW + 10.5 * DAY_MS }) } });
		assert.deepEqual([passed.row().state, passed.row().steps.proven.at], ["proven", NOW + 10.5 * DAY_MS]);
	}
});

test("a proven goal stays proven where the last test of its part that is known is from before it was completed, also after looks that could not read it", () => {
	const look = lives({ goals: [goal(1, EXPORTS)], parts: works(NOW - DAY_MS) });
	look(NOW);
	assert.equal(look(NOW + 8 * DAY_MS, { parts: works(NOW - DAY_MS, NOW + DAY_MS) }).row().state, "proven");
	assert.equal(look(NOW + 9 * DAY_MS, { parts: { exports: null } }).row().state, "proven");
	const got = look(NOW + 10 * DAY_MS, { parts: works(NOW - DAY_MS) });
	assert.deepEqual([got.row().state, got.kinds()], ["proven", []]);
});

test("a part that broke while another could not be read says so once both can be, and one without a record of when it was seen is read by its state", () => {
	const projects = [{ ...PROJECTS[0], progress: { parts: [...PROJECTS[0].progress.parts, { id: "billing", name: "Billing", label: "area:billing" }] } }];
	const billing = partIs("works", { since: NOW - DAY_MS });
	const look = lives({ projects, goals: [goal(1, { parts: [...EXPORTS.parts, { project: "api", part: "billing" }] })], parts: { ...works(NOW - DAY_MS), billing } });
	look(NOW);
	look(NOW + DAY_MS, { parts: { exports: partIs("broke", { since: NOW + 0.5 * DAY_MS }), billing: null } });
	const got = look(NOW + 3 * DAY_MS, { parts: { ...works(NOW + 2.9 * DAY_MS), billing } });
	assert.deepEqual([got.kinds(), got.row().steps.from], [["back", "completed"], NOW + 2.9 * DAY_MS]);
	for (const [state, seen] of [["works", NOW], ["proven", NOW], ["broke", 0], ["building", 0]]) assert.deepEqual(keptGoalOf(JSON.stringify({ v: 2, at: NOW, state: "work", since: NOW, slack: 3, parts: { "api/exports": state } })).seen, { "api/exports": seen }, state);
});

test("a goal an earlier release had as reached by its subgoals is at work without them where a task of it is open", () => {
	const record = keptGoalOf(JSON.stringify({ v: 1, at: NOW - MINUTE, state: "reached", since: NOW - 5 * DAY_MS, slack: "reached", began: true, day: null, spans: [["reached", NOW - 5 * DAY_MS]], parts: {}, holds: [], path: {}, own: {}, lates: false }));
	const sub = (helps) => goal(2, { reached: { at: NOW - 6 * DAY_MS, by: "sam", role: "person" }, helps });
	const first = { goals: [goal(1, EXPORTS), sub([id(1)])], tasks: { 1: { goal: 1, lane: "later" } }, parts: works(NOW - 20 * DAY_MS) };
	const one = turnOf(readOf({ ...first, at: NOW, kept: new Map([[id(1), record], [id(2), record]]) }));
	assert.notEqual(one.after.goals.get(id(1)).steps, null, "its subgoal is completed");
	const two = turnOf(readOf({ ...first, goals: [goal(1, EXPORTS), sub([])], at: NOW + DAY_MS, kept: stored(one.read.kept), sorted: one.read.sorted, set: one.read.set }));
	assert.equal(two.after.goals.get(id(1)).steps, null);
});

test("a goal a person said is completed, and that an open subgoal opened again, is completed from the look that finds it without one", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const look = lives({ goals: [goal(1, word), goal(2)] });
	look(NOW);
	look(NOW + 2 * DAY_MS, { goals: [goal(1, word), goal(2, { helps: [id(1)] })] });
	const got = look(NOW + 4 * DAY_MS, { goals: [goal(1, word), goal(2)] });
	assert.equal(got.line("completed").at, NOW + 2 * DAY_MS, "never before the line that says it was open");
});

test("a link to a completed subgoal that is undone leaves the goal as it was, with a person's word and without one", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const sub = (helps) => goal(2, { ...word, helps });
	for (const said of [{}, word]) {
		const own = goal(1, { ...said, ...EXPORTS });
		const look = lives({ goals: [own, sub([])], tasks: { 1: { goal: 1, lane: "later" } }, parts: works(NOW - DAY_MS) });
		const before = look(NOW).row();
		assert.equal(look(NOW + DAY_MS, { goals: [own, sub([id(1)])] }).row().state, "completed");
		const after = look(NOW + 2 * DAY_MS, { goals: [own, sub([])] });
		assert.deepEqual([after.row().state, after.row().steps], [before.state, before.steps]);
		assert.equal(look(NOW + 3 * DAY_MS, { goals: [goal(1, EXPORTS), sub([])] }).row().steps, null, "the task is open, and nobody says otherwise");
	}
});

test("a word that a part ended since the last look is over on a page too, before the next look says so", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const first = turnOf(readOf({ goals: [goal(1, { ...word, ...EXPORTS })], parts: works(NOW - DAY_MS) }));
	const fixed = NOW + 2 * DAY_MS;
	const page = standing(readOf({ at: fixed + MINUTE, goals: [goal(1, { ...word, ...EXPORTS })], parts: works(fixed), kept: first.read.kept, sorted: first.read.sorted })).goals.get(id(1));
	assert.deepEqual([page.steps.completed, page.steps.from], [{ at: fixed, on: "api/exports" }, fixed]);
});

test("a plan's goal the worker finds, whose one subgoal is completed, says both in its story", () => {
	const p = planGoalId(PLAN.id);
	const turn = turnOf(readOf({ goals: [goal(2, { helps: [p], reached: { at: NOW - DAY_MS, by: "sam", role: "person" } })], plans: [{ ...PLAN, tasks: [] }] }));
	assert.deepEqual(turn.write.events.filter((e) => e.goal === p).map((e) => [e.k, e.on]), [["made", undefined], ["completed", id(2)]]);
});

test("the days a goal was proven stay on its bar once it is only completed again", () => {
	const two = [goal(1), goal(2, { helps: [id(1)], ...EXPORTS })];
	const look = lives({ goals: two, parts: works(NOW - 9 * DAY_MS, NOW - 8 * DAY_MS) });
	const since = look(NOW).row(1).steps.proven.at;
	const at = NOW + 20 * DAY_MS;
	const next = look(at, { goals: [...two, goal(3, { helps: [id(1)], reached: { at, by: "sam", role: "person" } })] });
	assert.deepEqual(next.kept(1).spans.slice(-2), [["proven", since], ["completed", at]]);
	// Said on one day and seen two days later: the bar turns at the look that sees it.
	const slow = lives({ goals: two, parts: works(NOW - 9 * DAY_MS, NOW - 8 * DAY_MS) });
	slow(NOW);
	const seen = slow(at + 2 * DAY_MS, { goals: [...two, goal(3, { helps: [id(1)], reached: { at, by: "sam", role: "person" } })] });
	assert.deepEqual(seen.kept(1).spans.slice(-2), [["proven", since], ["completed", at + 2 * DAY_MS]]);
	assert.deepEqual(look(at + DAY_MS).kept(1).spans.slice(-2), [["proven", since], ["completed", at]], "and it is written once");
});

test("a word taken back while a part can not be read is over at once, and what an earlier release had waits until it can", () => {
	const word = { reached: { at: NOW, by: "sam", role: "person" } };
	const said = lives({ goals: [goal(1, { ...word, ...EXPORTS })], parts: { exports: partIs("building") } });
	said(NOW);
	assert.equal(said(NOW + MINUTE, { goals: [goal(1, EXPORTS)], parts: { exports: null } }).row().steps, null);
	const since = NOW - 20 * DAY_MS;
	const kept = () => new Map([[id(1), keptGoalOf(JSON.stringify({ v: 1, at: NOW - 10 * MINUTE, state: "reached", since, slack: "reached", began: true, day: null, spans: [["work", since - DAY_MS], ["reached", since]], parts: {}, holds: [], path: {}, own: {}, lates: false }))]]);
	const goals = [goal(1, EXPORTS)];
	const unread = turnOf(readOf({ goals, parts: { exports: null }, kept: kept() }));
	assert.deepEqual([unread.after.goals.get(id(1)).steps.proven, unread.write.events], [{ at: since }, []]);
	// Broken and put right since the last look of that release: its days begin again.
	const fixed = turnOf(readOf({ goals, parts: works(NOW - MINUTE), kept: kept() })).after.goals.get(id(1));
	assert.deepEqual([fixed.state, fixed.steps.from], ["completed", NOW - MINUTE]);
});

test("a goal without a part asks once, when its tasks are done", () => {
	const did = { was: { [ref(1)]: { goal: id(1), project: "api", at: NOW - DAY_MS, micros: 1 } } };
	const asks = (options) => turnOf(readOf({ goals: [goal(1)], ...did, ...options })).after.goals.get(id(1)).asks === true;
	const notYet = { notYet: { at: NOW, by: "sam", role: "person" } };
	assert.deepEqual([asks({}), asks({ was: {} }), asks({ tasks: { 2: { goal: 1 } } }), asks({ tasks: { 2: { goal: 1, lane: "later" } } }), asks({ cut: true }), asks({ goals: [goal(1, notYet)] }), asks({ goals: [goal(1, EXPORTS)] })], [true, false, false, false, false, false, false]);
	const { write } = changeOf(readOf({ goals: [goal(1)], ...did }), { goals: [goal(1, notYet)], who: OPS });
	assert.deepEqual([write.events, write.goals[0].notYet], [[], notYet.notYet], "an answer that changes nothing of it is no line");
});

test("a part holds since it works without a break, and its last passed test is one that counted since", () => {
	const sha = "a".repeat(40);
	const passed = (at, more = {}) => ({ k: "passed", at, sha, member: "github:acme/api", run: `r${at}`, seen: at, ...more });
	const failed = (at) => ({ k: "failed", at, sha, member: "github:acme/api", run: `f${at}` });
	const holds = (facts, at) => { const h = partHolds({ named: 1, facts }, at); return [h.works, h.passed]; };
	assert.deepEqual(holds([], 50), [null, null]);
	assert.deepEqual(holds([passed(10), passed(20)], 50), [10, 20]);
	assert.deepEqual(holds([passed(10), passed(20)], 15), [10, 10]);
	assert.deepEqual(holds([passed(10), failed(20)], 50), [null, null]);
	assert.deepEqual(holds([passed(10), failed(20), passed(30)], 50), [30, 30]);
	assert.deepEqual(holds([{ k: "marked", at: 5, by: "sam" }, passed(10)], 50), [5, 10]);
	assert.deepEqual(holds([{ k: "marked", at: 5, by: "sam" }], 50), [5, null]);
	assert.deepEqual(holds([passed(10), passed(20)], 10 + 8 * DAY_MS), [10, 20], "a proven part works since it began to");
});
