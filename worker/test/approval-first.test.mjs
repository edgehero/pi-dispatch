import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { APPROVAL_FIRST_STATES, answerFirstText, answerStartsChecked, approvalFirstOf, makeApprovalFirst, replyFirstText } from "../src/approval-first.mjs";
import { approvalChangeJobId } from "../src/approval-state.mjs";
import { enqueueForgeJob } from "../src/queue.mjs";
import { makeQuestionPauseStore } from "../src/question-pause-store.mjs";
import { QUESTION_PREFIX, makeQuestionStore } from "../src/question-record.mjs";
import { makeQuestionRuntime } from "../src/question-runtime.mjs";
import { clientAt, skip } from "./helpers/pause-pickup.mjs";
import { WORKFLOW } from "./helpers/protected-site.mjs";
import { protectedWorld } from "./helpers/protected-world.mjs";

/**
 * Issue #1571: a question whose run has ended beside an approval of the same item. Its answer starts a run, and the approval holds the item until the run
 * that goes on after it has ended, so the answer is refused before anybody types it, and a reply that came all the same hears why, once.
 */
/** Database 6, where no worker runs and which no test empties (9 is taken whole by panel-audit-wiring): an open question on the list every worker reads makes the ones other tests start look for its answer. */
let valkey;
test.before(async () => {
	if (skip) return;
	const url = new URL(process.env.VALKEY_TEST_URL);
	url.pathname = "/6";
	valkey = await clientAt(url.toString());
});
test.after(async () => { await valkey?.quit(); });

const YML = ".github/workflows/test.yml";
const NEXT = WORKFLOW.replace("npm test", "npm run all");
const withWorld = (use) => async () => { const p = await protectedWorld(valkey); try { await use(p, p.site.patchOf({ [YML]: NEXT })); } finally { const left = await valkey.keys(`run:question-first-${p.repo.slice(6)}:*`); if (left.length > 0) await valkey.del(...left); await p.close(); } };
const RUN = { kind: "github", resume: true, awaitInput: true, gates: ["protected-change"] };

/** An open question on the world's item, whose answer starts a run of `continueJob`, and the runtime that takes one. */
const world = async (p, { continueJob = RUN, prefix = `run:question-first-${p.repo.slice(6)}:`, ...over } = {}) => {
	const questions = makeQuestionStore({ redis: valkey, prefix });
	const pauses = makeQuestionPauseStore({ redis: valkey, now: p.clock ? () => p.clock.at : undefined });
	const { record, ...rest } = await questions.publish({ kind: "github", repo: p.repo, target: { type: "issue", number: 7 }, flow: "review", key: "way", cue: "decision", options: "free-text", mode: "fresh", text: "Left or right?", runId: "gh-asks", at: Date.now() - 60_000, continueJob, ...over });
	assert.ok(record, JSON.stringify(rest));
	const queued = [];
	const comments = [];
	const first = makeApprovalFirst({ approvals: p.approvals, questions, changes: p.ledger, pauses });
	const entry = { on: { type: "label", any: ["x"] }, run: { flow: "review", ...continueJob } };
	const runtime = makeQuestionRuntime({ store: questions, checkPolicy: () => ({ ok: true, entry, index: 0 }), pauses, comesFirst: first.before, enqueueContinuation: async (_record, fields) => (queued.push(fields), { jobId: "next" }) });
	const { runJob } = await import("../src/processor.mjs");
	return {
		record, questions, pauses, first, queued, comments,
		says: async () => { const got = await first.before(record); assert.equal(got.error, undefined); return got.first?.state ?? null; },
		// A reply answers a question that was open before it, so it is dated after the ask, also where both fall in one millisecond.
		answer: (body, more = {}) => runJob({ kind: "github", repo: p.repo, target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "review", trigger: { event: "issue_comment", action: "created", deliveryId: "d", sender: { id: 7 }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { id: 5, body } }, ...more }, { queueJobId: `gh-${randomBytes(6).toString("hex")}`, queuedAt: Date.now() + 1, questionRuntime: runtime, comment: async (_job, text) => void comments.push(text), log: () => {} }),
		close: () => questions.withdraw({ id: record.id, cause: "operator" }),
	};
};
const passed = { state: "passed", names: ["test"] };
/** The job stands on the host's own queue: other files delete every key of the shared one. */
const standing = async (p, id, use) => { const key = `bull:pi-jobs@host-${p.repo.slice(6)}:${id}`; await valkey.hset(key, "name", "x"); try { return await use(); } finally { await valkey.del(key); } };

test("every state of a change that is not over goes before an answer that starts a run, until the run that goes on has ended", { skip }, withWorld(async (p, patch) => {
	const w = await world(p);
	assert.equal(await w.says(), null, "nothing waits");
	const { requestId } = await p.park(patch);
	assert.equal(await w.says(), "waits");
	const job = approvalChangeJobId(await p.request(requestId));
	const taken = await p.approvals.approveChange({ requestId, actor: { kind: "operator", id: "a".repeat(64) }, judge: (_, is) => ({ ...is, step: "applying", by: "ops", approvedAt: p.clock.at }) });
	assert.equal(taken.request.state, "decided");
	assert.equal(await w.says(), "approved");
	assert.equal((await p.changes.carry(await p.request(requestId))).step, "applied");
	assert.equal(await w.says(), "checks");
	p.clock.at += 90 * 60_000;
	assert.equal(await w.says(), "checks", "ninety minutes later, with nothing to decide on any page");
	p.checks = passed;
	await p.runtime.sweep();
	await p.runtime.sweep();
	assert.equal(p.jobs.size, 1);
	assert.equal(await w.says(), "queued");
	assert.equal((await p.approvals.claim({ requestId, jobId: job })).ok, true);
	assert.equal(await standing(p, job, w.says), "working");
	assert.equal(await w.says(), "lost", "and one whose job is gone is ended by a person");
	assert.equal((await p.approvals.finish({ requestId, jobId: job })).ok, true);
	assert.equal(await w.says(), null, "only now");
	await w.close();
}));

test("a change that was taken back, or that went back to pi, goes first in its own words", { skip }, withWorld(async (p, patch) => {
	const w = await world(p);
	const { requestId } = await p.park(patch);
	const { commit } = await p.approve(requestId);
	await p.changes.takeBack({ ...p.at, requestId, commit, by: "ops" });
	assert.equal(await w.says(), "taken-back", "before the worker's minute saw it");
	await p.runtime.sweep();
	assert.equal(await w.says(), "taken-back", "and after it");
	await w.close();
	const change = JSON.stringify({ v: 1, files: [], step: "sent-back" });
	const request = { requestId: "a".repeat(64), kind: "github", state: "decided", change };
	assert.deepEqual(approvalFirstOf({ ...request, decision: { decisionId: approvalChangeJobId(request) } }), { change: true, state: "sent-back" });
}));

test("a sandbox that waits paused takes its answer, and so does a run that asks no approval", { skip }, withWorld(async (p, patch) => {
	await p.park(patch);
	const w = await world(p);
	assert.equal(await w.says(), "waits");
	await w.pauses.put(w.record.id, { generation: w.record.generation, state: "paused", runId: "gh-asks", since: p.clock.at, until: p.clock.at + 3_600_000 });
	assert.equal(await w.pauses.standing(w.record.id, w.record.generation), "live");
	assert.equal(await w.says(), null);
	assert.equal((await w.answer("@pi go left")).reason, "question-answered");
	const plain = await world(p, { key: "other", continueJob: { kind: "github" } });
	assert.equal(await plain.says(), null);
	assert.equal((await plain.answer("@pi go left")).reason, "question-answered");
	await plain.close();
	assert.deepEqual([{ mode: "resume" }, { mode: "fresh", continueJob: { resume: true } }, { mode: "fresh", continueJob: { gates: [] } }, { mode: "fresh", continueJob: {} }, { mode: "page" }, null].map((r) => answerStartsChecked(r)), [true, true, true, false, false, false]);
}));

test("a reply that would answer such a question is not taken: one comment names the change, the question stays open and no run is queued", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	const w = await world(p, { options: "approve-decline" });
	const out = await w.answer("@pi /approve");
	assert.deepEqual([out.outcome, out.reason, w.queued.length, (await w.questions.read(w.record.id)).record.state], ["policy", "approval-pending", 0, "open"]);
	assert.deepEqual(w.comments, ["Not run: this item has one run at a time. A change to a protected file waits here first: an operator approves or declines it in the console. The question is still open, and your words still stand in your comment, so send them again after that, once the run that goes on has ended."]);
	await p.approve(requestId);
	await w.answer("@pi /approve");
	assert.match(w.comments[1], /its checks run, for two hours at most, and then pi goes on first\. The question is still open, and your words still stand in your comment, so send them again once that run has ended\.$/);
	await w.answer("@pi /approve", { questionAnswer: { id: w.record.id, generation: 1 }, console: { by: "ops" }, trigger: { event: "issue_comment", action: "created", deliveryId: "c", sender: { id: null }, comment: { body: "/approve" } } });
	assert.match(w.comments[2], /The question is still open, and it can be answered again in the console once that run has ended\.$/, "no comment holds what was given on the console");
	assert.equal((await w.questions.read(w.record.id)).record.state, "open");
	await w.close();
}));

test("words that a question beside a waiting change cannot use are the change's, and never nobody's", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	const comes = async (body) => {
		const added = [];
		const queue = { name: "pi-jobs", opts: {}, client: Promise.resolve(valkey), add: async (_kind, data, options) => (added.push(data), { id: options.jobId }) };
		await enqueueForgeJob(queue, "github", { repo: p.repo, target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "ship", ...RUN, kind: undefined, trigger: { event: "issue_comment", action: "created", deliveryId: randomBytes(8).toString("hex"), sender: { id: 7 }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { id: 5, body } } });
		return added[0].approvalRequestId;
	};
	const w = await world(p, { prefix: QUESTION_PREFIX });
	assert.equal(await comes("@pi use another image"), requestId);
	await w.pauses.put(w.record.id, { generation: w.record.generation, state: "paused", runId: "gh-asks", since: Date.now(), until: Date.now() + 3_600_000 });
	assert.equal(await comes("@pi use another image"), undefined, "a sandbox that waits can take them");
	await w.close();
	const choice = await world(p, { prefix: QUESTION_PREFIX, key: "size", options: "choice", choices: [{ key: "small", label: "Small" }, { key: "big", label: "Big" }] });
	assert.deepEqual([await comes("@pi use another image"), await comes("@pi /choose small"), await comes("@pi /decline no")], [requestId, undefined, requestId], "only a word that can be meant for nothing else is the question's");
	await choice.close();
}));

test("every state has words of its own, for the console and for the item, and nothing of a change is said of an ordinary approval", () => {
	const all = APPROVAL_FIRST_STATES.map((state) => ({ change: true, state }));
	assert.equal(answerFirstText(all[0]), "Decide the change to a protected file first. Your answer starts a new run, and this task has one at a time.");
	for (const said of [all.map((f) => answerFirstText(f)), all.map((f) => answerFirstText(f, { report: true })), ...["reply", "start", "answer", "started", "report", "council"].map((what) => all.map((f) => replyFirstText(f, what)))]) {
		assert.equal(new Set(said).size, APPROVAL_FIRST_STATES.length);
		for (const text of said) assert.ok(/protected file/.test(text) && /one (?:run )?at a time/.test(text) && !/undefined|unbound|published/.test(text), text);
	}
	for (const state of APPROVAL_FIRST_STATES) for (const text of [answerFirstText({ change: false, state }), replyFirstText({ change: false, state }, "answer")]) assert.ok(/approval/i.test(text) && !/protected|undefined/.test(text), text);
	for (const what of ["started", "report", "council"]) assert.match(replyFirstText(all[4], what), /open again/);
	assert.ok(!/your comment/.test(replyFirstText(all[1], "started", { typed: false })));
	assert.deepEqual([approvalFirstOf(null), approvalFirstOf({ state: "finished" }), approvalFirstOf({ state: "decided" })], [null, null, { change: false, state: "queued" }]);
});
