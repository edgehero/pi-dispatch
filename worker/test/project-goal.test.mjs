import assert from "node:assert/strict";
import { test } from "node:test";
import { ROADMAP_ALONE_DEFAULT, ROADMAP_ALONE_VERSIONS, ROADMAP_DEFAULTS, ROADMAP_SETTING_ALONE, parseProjects, projectWordsUnseen, projectsFingerprint, projectsVersionFor, storedGoal } from "../src/projects.mjs";
import { dayNumberOf, goalKeyOf, sharedGoals } from "../src/project-goal.mjs";
import { ROADMAP_ALONE } from "../src/roadmap-plan.mjs";
import { makeRoadmapSnapshot } from "../src/roadmap-snapshot.mjs";
import { goalOfProject, goalsOf } from "../src/goals.mjs";

// Issue #1363: a project's goal in projects.json, and the words of a roadmap's `alone` a person may add.

const file = (projects, version = 5) => JSON.stringify({ version, projects });
const web = (extra = {}) => ({ id: "web", members: ["github:acme/web"], ...extra });
const GOAL = { name: "Billing launch", date: "2027-01-15" };
const parse = (projects, version, options) => parseProjects(file(projects, version), "p.json", options);

test("a goal is a name and a day, a project's own field: with a roadmap and without one", () => {
	assert.deepEqual(parse([web({ goal: GOAL })])[0], { id: "web", name: null, members: ["github:acme/web"], goal: GOAL });
	assert.deepEqual(parse([web({ goal: { ...GOAL, name: "  Billing launch " }, roadmap: { mode: "keep" } })])[0].goal, GOAL);
	assert.equal(Object.hasOwn(parse([web()])[0], "goal"), false, "none is no field");
	assert.deepEqual(storedGoal(parse([web({ goal: GOAL })])[0].goal), GOAL);
	assert.equal(projectsVersionFor([web({ goal: GOAL })]), 5);
	assert.equal(projectsVersionFor([web()]), 1, "every other file keeps its version");
	assert.equal(projectsFingerprint(parse([web({ goal: GOAL })])), projectsFingerprint(parse([web()])), "a goal decides nothing a host does");
});

test("a goal that is not one refuses the file, its own text never in the refusal", () => {
	for (const [goal, why] of [
		[null, /goal must be an object/], ["Billing launch", /goal must be an object/], [[GOAL], /goal must be an object/],
		[{ ...GOAL, slack: 7 }, /unknown key "slack"/], [{ date: GOAL.date }, /name must be one line/], [{ ...GOAL, name: " " }, /name must be one line/],
		[{ ...GOAL, name: "Secret\nlaunch" }, /name must be one line/], [{ ...GOAL, name: "x".repeat(121) }, /1 to 120/], [{ ...GOAL, name: 7 }, /name must be one line/],
		[{ ...GOAL, name: "\u200b\u2060" }, /no character a person can see/],
		[{ name: GOAL.name }, /date must be a real day/], [{ ...GOAL, date: "2027-02-29" }, /real day/], [{ ...GOAL, date: "2027-1-5" }, /real day/], [{ ...GOAL, date: "2027-01-15T00:00:00Z" }, /real day/],
		[{ ...GOAL, date: "1999-12-31" }, /from 2000/], [{ ...GOAL, date: "2100-01-01" }, /2099/], [{ ...GOAL, date: 20270115 }, /real day/],
	]) assert.throws(() => parse([web({ goal })]), (e) => why.test(e.message) && !/Secret|launch/.test(e.message), JSON.stringify(goal));
	assert.equal(parse([web({ goal: { ...GOAL, date: "2028-02-29" } })])[0].goal.date, "2028-02-29", "a leap day is one");
	for (const key of ["Goal", "GOAL", "go-al"]) assert.throws(() => parse([web({ [key]: GOAL })]), /did you mean "goal"/, key);
	assert.throws(() => parse([web({ goals: GOAL })]), /did you mean "goal"/);
	assert.equal(parse([web({ goals: "ship it" })])[0].goal, undefined, "a note nothing read before is still nothing read");
});

test("a goal under version 5 refuses the file, as a word of alone does that an older build does not know", () => {
	assert.throws(() => parse([web({ goal: GOAL })], 4), /goal needs "version": 5/);
	for (const alone of [["into-now", "out-of-now"], ["reorder", "drop"]]) {
		const roadmap = { mode: "keep", alone };
		assert.throws(() => parse([web({ roadmap })], 4), /alone needs "version": 5/, alone.join());
		assert.deepEqual(parse([web({ roadmap })], 5)[0].roadmap.alone, alone);
		assert.equal(projectsVersionFor([web({ roadmap })]), 5);
	}
	assert.equal(projectsVersionFor([web({ roadmap: { mode: "keep", alone: ["reorder"] } })]), 2, "a file with none of them keeps its version");
	assert.deepEqual(Object.keys(ROADMAP_ALONE_VERSIONS), ROADMAP_SETTING_ALONE.filter((k) => !ROADMAP_ALONE_DEFAULT.includes(k)));
});

test("what a flow may change alone: three by default, three more by a person, and into Now never without out of it", () => {
	assert.deepEqual(ROADMAP_ALONE_DEFAULT, ["reorder", "next-later", "add-later"]);
	assert.deepEqual(ROADMAP_ALONE, ROADMAP_ALONE_DEFAULT, "the judge's own default is the file's");
	assert.deepEqual(ROADMAP_DEFAULTS.alone, ROADMAP_ALONE_DEFAULT);
	assert.deepEqual(parse([web({ roadmap: { mode: "keep" } })], 2)[0].roadmap.alone, ROADMAP_ALONE_DEFAULT);
	assert.throws(() => parse([web({ roadmap: { mode: "keep", alone: ["into-now"] } })]), /into-now without out-of-now; the two go together/);
	assert.throws(() => parse([web({ roadmap: { mode: "keep", alone: ["reorder", "out-of-now"] } })]), /out-of-now without into-now/);
	assert.throws(() => parse([web({ roadmap: { mode: "keep", alone: ["goals"] } })]), /alone must list each of/, "the goals never");
	assert.deepEqual(parse([web({ roadmap: { mode: "keep", alone: [...ROADMAP_SETTING_ALONE] } })])[0].roadmap.alone, ROADMAP_SETTING_ALONE);
});

test("a goal's name holds nothing a person cannot see: refused as it is written, left out as it is read, and said where it is", () => {
	const hidden = { ...GOAL, name: "Billing\u200b launch" };
	assert.throws(() => parse([web({ goal: hidden })], 5, { write: true }), /goal: name holds/);
	assert.equal(parse([web({ goal: hidden })])[0].goal.name, "Billing launch");
	assert.deepEqual(projectWordsUnseen(file([web({ goal: hidden })])).map((r) => [r.id, r.field]), [["web", "goal"]]);
});

test("projects whose goals have the same name share it, and two dates for one name are both said", () => {
	const at = (id, name, date) => ({ id, goal: { name, date } });
	const [launch, docs] = sharedGoals([at("api", "Billing launch", "2027-01-15"), { id: "ops" }, at("web", "billing  Launch", "2027-01-15"), at("docs", "New site", "2027-02-01")]);
	assert.deepEqual([launch.name, launch.projects, launch.date, launch.dates], ["Billing launch", ["api", "web"], "2027-01-15", ["2027-01-15"]]);
	assert.deepEqual([docs.projects, docs.date], [["docs"], "2027-02-01"]);
	const [two] = sharedGoals([at("api", "Billing launch", "2027-02-01"), at("web", "Billing launch", "2027-01-15")]);
	assert.deepEqual([two.date, two.dates], [null, ["2027-01-15", "2027-02-01"]], "neither is picked");
	assert.equal(goalKeyOf("Cafe\u0301"), goalKeyOf("CAF\u00c9"));
	assert.notEqual(goalKeyOf("Launch 1"), goalKeyOf("Launch 2"));
	assert.equal(dayNumberOf("2027-01-02") - dayNumberOf("2027-01-01"), 1);
});

test("the roadmap flow reads the goal its project works toward, as the goals have it (issue #1674)", async () => {
	const store = { current: async () => null, pins: async () => ({}), last: async () => null, items: async () => null, setItems: async () => {}, decisions: async () => null };
	const snap = (projects, stored = []) => makeRoadmapSnapshot({ projects: () => parse(projects), store, goalOf: async (id) => goalOfProject(goalsOf({ stored, projects: parse(projects) }), id), readItems: async () => ({ items: [], repos: [], cut: false }), now: () => Date.UTC(2026, 11, 28) })({}, "web");
	assert.deepEqual(JSON.parse((await snap([web({ goal: GOAL, roadmap: { mode: "keep" } })])).body).goal, GOAL);
	assert.equal(JSON.parse((await snap([web({ roadmap: { mode: "keep" } })])).body).goal, null);
	// Changed on the Goals page: the record counts, and the file stays as it was.
	const [id] = [...goalsOf({ stored: [], projects: parse([web({ goal: GOAL })]) }).keys()];
	const moved = { ...goalsOf({ stored: [], projects: parse([web({ goal: GOAL })]) }).get(id), day: "2027-02-01" };
	assert.deepEqual(JSON.parse((await snap([web({ goal: GOAL, roadmap: { mode: "keep" } })], [moved])).body).goal, { ...GOAL, date: "2027-02-01" });
});

test("the flow gets the goal that is still to be completed, and of a goal with two days the project's own", () => {
	const two = parse([web({ goal: { name: "Launch", date: "2027-01-15" } }), { ...web({ goal: { name: "launch", date: "2027-02-01" } }), id: "docs", members: ["github:acme/docs"] }]);
	const goals = goalsOf({ projects: two });
	assert.deepEqual([goalOfProject(goals, "web", { projects: two }), goalOfProject(goals, "docs", { projects: two })], [{ name: "Launch", day: "2027-01-15" }, { name: "Launch", day: "2027-02-01" }]);
	const one = parse([web({ goal: GOAL })]);
	const [[id, goal]] = [...goalsOf({ projects: one })];
	const at = (state, more = {}) => goalOfProject(new Map([[id, { ...goal, ...more }]]), "web", { kept: new Map([[id, { state }]]), projects: one })?.name ?? null;
	assert.deepEqual([at("work"), at("completed"), at("proven")], [GOAL.name, null, null], "completed by its parts, which no record says");
	assert.equal(at("work", { reached: { at: 1, by: "ann", role: "person" } }), GOAL.name, "said completed once, and it went back");
	assert.equal(goalOfProject(new Map([[id, { ...goal, ended: { at: 1, by: "ann", role: "person" } }]]), "web", { projects: one }), null);
});
