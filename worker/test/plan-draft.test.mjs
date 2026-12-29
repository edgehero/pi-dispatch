import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_GOAL_MAX, PLAN_TASKS_MAX, PLAN_TITLE_MAX, goalOf } from "../src/goal-plan.mjs";
import { jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { PARTS_DRAFT_FOLDERS, PARTS_DRAFT_README_BYTES } from "../src/parts-draft.mjs";
import { PLAN_DRAFT_DAYS_MAX, PLAN_DRAFT_KEEP_MS, PLAN_DRAFT_REPOS, PLAN_DRAFT_RUN_MS, PLAN_DRAFT_WAIT_MS, planDraftAsk, planDraftDigest, planDraftStands, proposedTasksOf, storedPlanDraft } from "../src/plan-draft.mjs";
import { planDraftRequestBytes } from "../src/task-draft-cost.mjs";
import { isGoalsDraft, isPartsDraft, isPlanDraft, isTaskDraft, planDraftJobId } from "../src/task-draft-ref.mjs";
import { PLAN_DRAFT_MAX_TOKENS, PLAN_LIMITS, executePlanDraft } from "../../image/runner/src/plan-draft.mjs";
import { TASK_DRAFT_MAX_TOKENS } from "../../image/runner/src/task-draft.mjs";

// Issue #1707 (INT-PLAN-DRAFTS): what pi may draft as the tasks of a goal, and what is made of it.
const [API, DOCS] = ["github:acme/api", "gitlab:acme/docs"];
const REPOS = [{ key: "repo-1", member: API }, { key: "repo-2", member: DOCS }];
const GOAL = { goal: "A customer can schedule an export.", by: "2027-01-15" };
const one = (over = {}) => ({ title: "Keep a schedule", repo: "repo-1", needs: [], days: 3, text: "An account has one.", done: ["It is kept.", "It can be changed."], ...over });
const read = (tasks, more = {}) => proposedTasksOf({ version: 1, tasks }, { repositories: REPOS, ...GOAL, ...more });

test("what a model wrote becomes tasks a person's confirm would take as they stand", () => {
	const got = read([one(), one({ title: "Document it", repo: "repo-2", needs: [1], days: null, done: [] })]);
	assert.deepEqual(got, [
		{ title: "Keep a schedule", member: API, needs: [], text: "An account has one.\n\nDone when\n- It is kept.\n- It can be changed.", days: 3 },
		{ title: "Document it", member: DOCS, needs: [1], text: "An account has one." },
	]);
	assert.equal(goalOf({ ...GOAL, tasks: got }, { members: [API, DOCS] }).refusal, undefined);
	assert.equal(read([one({ repo: null })])[0].member, API, "one that names no repository is of the first, which the form shows");
	assert.equal(read([one({ title: "Keep\u200B a schedule" })])[0].title, "Keep a schedule", "what nobody sees is taken out");
});

test("one thing out of place is no draft at all", () => {
	for (const bad of [null, [], { version: 2, tasks: [one()] }, { version: 1, tasks: [] }, { version: 1, tasks: [one()], more: 1 }, { version: 1, tasks: Array(9).fill(one()) }]) assert.equal(proposedTasksOf(bad, { repositories: REPOS, ...GOAL }), null);
	for (const over of [{ title: "" }, { title: 7 }, { title: "x".repeat(121) }, { text: 7 }, { text: "ghp_0123456789abcdefghijklmnopqrstuvwxyzAB" }, { done: "x" }, { done: [7] }, { repo: "repo-9" }, { repo: 7 }, { needs: [2] }, { needs: [3] }, { needs: "1" }, { needs: [1, 1] }, { days: 0 }, { days: 61 }, { days: "3" }, { label: "x" }]) assert.equal(read([one(), one(over)]), null, JSON.stringify(over));
	assert.equal(read([one({ repo: "repo-2", text: "/close" })]), null, "a line GitLab would act on");
});

test("the runner's limits are the worker's", () => {
	assert.deepEqual([PLAN_LIMITS.tasks, PLAN_LIMITS.goalChars, PLAN_LIMITS.titleChars, PLAN_LIMITS.days, PLAN_LIMITS.repositories, PLAN_LIMITS.folders, PLAN_LIMITS.readmeBytes], [PLAN_TASKS_MAX, PLAN_GOAL_MAX, PLAN_TITLE_MAX, PLAN_DRAFT_DAYS_MAX, PLAN_DRAFT_REPOS, PARTS_DRAFT_FOLDERS, PARTS_DRAFT_README_BYTES]);
	assert.equal(PLAN_DRAFT_MAX_TOKENS, TASK_DRAFT_MAX_TOKENS, "the answer the console weighs (`draftNeedsMicros`)");
	const full = { title: "x".repeat(120), repo: null, needs: [], days: 60, text: "y".repeat(PLAN_LIMITS.sayChars), done: Array(PLAN_LIMITS.done).fill("z".repeat(PLAN_LIMITS.doneChars)) };
	assert.equal(read(Array(8).fill(full))?.length, 8, "the longest answer the runner lets through can be kept");
});

test("the bytes the console weighs hold the least request the runner makes, whatever the repositories are, and not much more", async () => {
	const full = { folders: Array.from({ length: 400 }, (_, i) => `src/f${i}/ (2 files)`), readme: "word \n\"quoted\"\n".repeat(500) };
	const chat = { provider: "x", id: "m", api: "anthropic-messages", maxTokens: 9999, contextWindow: 1_000_000 };
	for (const n of [1, 2, 3, 4, 5]) for (const goal of ["Short.", "Say \"it\"\nin ```` two lines, é.", "x".repeat(600)]) for (const by of [null, "2027-01-15"]) {
		const [project, name] = ["The shop", "acme/a-long-repository-name"];
		let least = 0;
		const input = { version: 1, project, goal, today: "2026-12-28", by, repositories: Array.from({ length: n }, (_, i) => ({ key: `repo-${i + 1}`, name, ...full })) };
		const got = await executePlanDraft({ input, provider: "x", model: "m", capMicros: 1, env: {}, runtime: { getModel: () => chat }, bound: (_call, _model, context) => { least = Buffer.byteLength(JSON.stringify(context)); return Infinity; } });
		assert.equal(got.refused, "cost-cap");
		const over = planDraftRequestBytes({ project, repositories: Array(n).fill(name), goal }) - least;
		assert.ok(over >= 0 && over < 500, `${over} over, ${n} repositories, ${goal.length} characters, ${by}`);
	}
});

test("the ask is the goal's words on the project as it is", () => {
	const project = { id: "shop", members: ["local:/srv/x", API, DOCS, "slack:C1"] };
	assert.deepEqual(planDraftAsk(project, GOAL), { project: "shop", members: [API, DOCS], goal: GOAL.goal, day: GOAL.by });
	assert.deepEqual(Object.keys(planDraftAsk(project, { goal: "x" })), ["project", "members", "goal"]);
	const same = planDraftDigest(planDraftAsk(project, GOAL));
	assert.equal(same, planDraftDigest({ ...planDraftAsk(project, GOAL), members: [DOCS, API] }));
	for (const [p, g] of [[{ ...project, id: "x" }, GOAL], [{ ...project, members: [API] }, GOAL], [project, { ...GOAL, goal: "Another." }], [project, { goal: GOAL.goal }]]) assert.notEqual(planDraftDigest(planDraftAsk(p, g)), same);
});

const RECORD = { v: 1, id: "a".repeat(16), at: "2026-12-28T10:00:00.000Z", by: "sam", state: "drafted", same: "b".repeat(64), project: "shop", members: [API], goal: GOAL.goal, day: GOAL.by, provider: "anthropic", model: "claude-x", capMicros: 50_000, tasks: [{ title: "A", member: API, needs: [], text: "b", days: 2 }, { title: "C", member: API, needs: [1], text: "" }], read: [API], host: "mini1", startedAt: "2026-12-28T10:00:01.000Z", endedAt: "2026-12-28T10:00:09.000Z", costMicros: 9 };
test("a kept one is rebuilt from its closed fields, one that does not read is none, and the clock ends what nobody ended", () => {
	assert.deepEqual(storedPlanDraft(JSON.stringify({ ...RECORD, extra: 1 })), RECORD);
	const t = RECORD.tasks[0];
	for (const over of [{ v: 2 }, { id: "x" }, { state: "done" }, { at: "x" }, { by: "" }, { same: "x" }, { project: "../x" }, { members: [] }, { members: ["local:/srv"] }, { goal: "" }, { goal: " x" }, { day: "soon" }, { model: "" }, { capMicros: 0 }, { capMicros: 1_000_001 }, { tasks: [] }, { tasks: [{ ...t, days: 99 }] }, { tasks: [{ ...t, member: DOCS }] }, { tasks: [{ ...t, needs: [1] }] }, { tasks: [{ ...t, title: "" }] }, { read: [] }]) assert.equal(storedPlanDraft(JSON.stringify({ ...RECORD, ...over })), null, JSON.stringify(over));
	assert.equal(storedPlanDraft("{"), null);
	const at = Date.parse(RECORD.at);
	const [pending, running] = [{ ...RECORD, state: "pending" }, { ...RECORD, state: "running" }];
	assert.equal(planDraftStands(pending, at + PLAN_DRAFT_WAIT_MS), pending);
	assert.equal(planDraftStands(pending, at + PLAN_DRAFT_WAIT_MS + 1).state, "expired");
	assert.equal(planDraftStands(running, at + PLAN_DRAFT_RUN_MS + 1001).state, "lost");
	assert.equal(planDraftStands(RECORD, at + PLAN_DRAFT_KEEP_MS + 1), null);
});

test("its job is a draft of a task about several at once, under an id of its own, and an older worker leaves it", () => {
	const data = { kind: "task-draft", taskDraft: { id: "a".repeat(16), plan: true } };
	assert.deepEqual([isTaskDraft(data), isPlanDraft(data), isPartsDraft(data), isGoalsDraft(data), isPlanDraft({ ...data, taskDraft: { id: "a".repeat(16) } })], [true, true, false, false, false]);
	assert.equal(planDraftJobId("a".repeat(16)), `plan-draft-${"a".repeat(16)}`);
	const stamped = withJobDataVersion(data);
	assert.equal(stamped.dataVersion, 32);
	assert.ok(jobDataNewer(stamped, { supported: 31 }));
});
