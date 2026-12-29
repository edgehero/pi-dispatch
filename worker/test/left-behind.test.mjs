import assert from "node:assert/strict";
import { test } from "node:test";
import { leftBehind } from "../src/bullmq-internals.mjs";
import { makeCouncilStop } from "../src/council-overrule.mjs";
import { lastFollowUpNow } from "../src/follow-up-asks.mjs";
import { makeTestState } from "../src/main-check-start.mjs";

// Issue #1715: a job in line that was given to another machine leaves its id on the queue it came from, so that the same delivery starts nothing
// twice. Whoever looks a job up by its id asks each queue in turn, and must not take that id for the job, which is over there and at work elsewhere.

const left = (id) => ({ id, data: {}, finishedOn: 5, timestamp: 1, getState: async () => "completed", returnvalue: undefined });
const there = (id, state, data = { kind: "github" }) => ({ id, data, timestamp: 1, getState: async () => state });
const queue = (name, job) => ({ name, getJob: async (id) => (id === job.id ? job : null), getJobState: async (id) => (id === job.id ? job.getState() : "unknown") });
const moved = (id, state, data) => [queue("pi-jobs@m1", left(id)), queue("pi-jobs@m2", there(id, state, data))];

test("which job is only the id of one that went", () => {
	assert.equal(leftBehind(left("a")), true);
	assert.equal(leftBehind({ ...left("a"), data: { kind: "github" } }), false, "one that ended here");
	assert.equal(leftBehind({ ...left("a"), finishedOn: undefined }), false);
	assert.equal(leftBehind(null), false);
});

test("a test of main that was moved is live, not ended", async () => {
	assert.equal(await makeTestState({ queues: async () => moved("t1", "waiting"), owes: async () => false })("t1"), "live");
	assert.equal(await makeTestState({ queues: async () => moved("t1", "waiting").slice(0, 1), owes: async () => false })("t1"), "missing");
});

test("a follow-up that was moved still waits", async () => {
	const record = { followUps: { made: { flow: "fix", matched: { index: 0 } }, sent: [{ jobId: "f1", at: 1 }] } };
	const got = await lastFollowUpNow({ record, queues: moved("f1", "waiting", { flow: "fix", trigger: { matched: { index: 0 } } }) });
	assert.deepEqual([got.state, got.other], ["waiting", false]);
});

test("a person's word that stops a council takes the moved job out of the line it is in now", async () => {
	const removed = [];
	const stop = makeCouncilStop({
		approvals: { read: async () => ({ request: { state: "pending" } }) }, questions: {}, queues: async () => moved("c1", "waiting"),
		remove: async ({ queue: from, jobId }) => { removed.push([from.name, jobId]); return { ok: true }; }, cancel: async () => assert.fail("it does not run"),
	});
	assert.equal(await stop({ runId: "c1", request: { id: "r1", kind: "approval" } }), "stopped");
	assert.deepEqual(removed, [["pi-jobs@m2", "c1"]]);
});
