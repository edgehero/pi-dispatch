import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { approvalTargetKey } from "../src/approval-state.mjs";
import { protectedBranchKey, protectedPullKey } from "../src/protected-change-store.mjs";
import { answerToldText } from "../src/prompt-fence.mjs";
import { enqueueForgeJob } from "../src/queue.mjs";
import { continuationFields } from "../src/question-runtime.mjs";
import { makeQuestionStore } from "../src/question-record.mjs";
import { pickup, skip, until, valkey } from "./helpers/pause-pickup.mjs";
import { WORKFLOW } from "./helpers/protected-site.mjs";
import { protectedWorld } from "./helpers/protected-world.mjs";

/**
 * Issue #1571 beside #1567, on a real Valkey and a real git server: one run of a task waits in its sandbox with a question while another run's change to
 * a protected file waits for a person, is applied to the task's branch or taken back. Neither may answer, end or hide the other.
 */
const YML = ".github/workflows/test.yml";
const NEXT = WORKFLOW.replace("npm test", "npm run all");
const withWorld = (use) => async () => { const p = await protectedWorld(valkey); try { await use(p, p.site.patchOf({ [YML]: NEXT })); } finally { await p.close(); } };
/** A run of the same task that asks and waits in its sandbox. */
const waiting = async (p, over = {}) => { const w = await pickup({ repo: p.repo, ask: { key: `way-${randomBytes(4).toString("hex")}`, cue: "decision", options: "free-text", question: "Left or right?" }, deps: { protectedChanges: p.changes }, ...over }); await w.waits(); return w; };
const goesOn = async (w, words) => { await w.answer(words); await until("it goes on", () => w.heard.length > 0); };

test("a run that waits in its sandbox while a change is put on its branch is told so with the commit, goes on, and pushes on top of it as the jobs' own", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	const w = await waiting(p);
	const { commit } = await p.approve(requestId);
	assert.equal(p.site.tip(), commit);
	assert.deepEqual([w.did, (await w.record()).state, (await w.view()).state], [["start", "freeze"], "open", "paused"], "the commit wakes nobody and closes nobody's question");
	await goesOn(w, "go left");
	assert.match(w.heard[0], new RegExp(`Your own branch moved too\\. A person approved a change to a protected file, and pi-dispatch put that on pi/issue-7 as commit ${commit.slice(0, 12)}\\. Fetch the branch and go on from there\\. Never push over it`));
	assert.match(w.heard[0], /go left/);
	assert.equal(await p.changes.ownCommit({ ...p.at, head: commit }), true, "the commit is the jobs' own to a follow-up, never a stranger's");
	w.end();
	assert.equal((await w.result).outcome, "completed");
}));

test("a take back meanwhile is told as well, and what stood on the branch before the run started is not told again", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	const { commit } = await p.approve(requestId);
	const w = await waiting(p);
	const undo = await p.changes.takeBack({ ...p.at, requestId, commit, by: "ops" });
	assert.equal(undo.step, "taken-back");
	await goesOn(w, "go left");
	assert.match(w.heard[0], new RegExp(`moved too\\. A person took back a change to a protected file, and pi-dispatch put that on pi/issue-7 as commit ${undo.commit.slice(0, 12)}\\. Fetch`));
	assert.equal(w.heard[0].includes(commit.slice(0, 12)), false, "its clone had that one");
	assert.equal(await p.changes.ownCommit({ ...p.at, head: undo.commit }), true);
	w.end();
	await w.result;
}));

test("one that sleeps is told by its new container, one whose branch stood still hears nothing of it, and a list that cannot be read is said", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	const w = await waiting(p);
	w.second = async ({ reads }) => (reads(), { code: 0, aborted: false, exitAuth: "verified", exitReason: null, turns: 2 });
	w.board.wanted({ memMiB: 1 });
	await until("it sleeps", async () => (await w.view())?.state === "asleep");
	const { commit } = await p.approve(requestId);
	await goesOn(w, "go left");
	assert.ok(w.heard[0].includes(`as commit ${commit.slice(0, 12)}`));
	await w.result;
	const still = await waiting(p);
	await goesOn(still, "go right");
	assert.equal(/own branch/.test(still.heard[0]), false);
	still.end();
	await still.result;
	const blind = await waiting(p, { deps: { protectedChanges: { placed: async () => null } } });
	await goesOn(blind, "go back");
	assert.match(blind.heard[0], /Whether a commit was put on your own branch meanwhile could not be read\. Fetch it before you push\./);
	blind.end();
	await blind.result;
	assert.equal(answerToldText({ question: { options: "free-text" }, words: "x", waitedMs: 1 }).includes("own branch"), false);
}));

test("the list is the item's own: an issue's branch, a pull request by its number, and nothing of another item", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	const { commit } = await p.approve(requestId);
	const of = (target) => p.changes.placed({ kind: "github", repo: p.repo, target });
	const mine = [{ branch: "pi/issue-7", commit, undone: false }];
	assert.deepEqual([await of({ type: "issue", number: 7 }), await of({ type: "pull_request", number: 9 }), await of({ type: "issue", number: 9 }), await of({ type: "pull_request", number: 7 }), await of(undefined)], [mine, mine, [], [], []]);
}));

test("a sandbox whose clone was made while a commit was on its way is told of it, and one made after it is not", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	// Written down before its push, which came after the clone.
	const { commit } = await p.approve(requestId);
	const list = await p.ledger.list(p.at);
	await p.ledger.edit(p.at, () => list.map((c) => ({ ...c, state: "applying" })));
	const target = { type: "issue", number: 7 };
	assert.deepEqual([await p.changes.placed({ kind: "github", repo: p.repo, target }, { sure: true }), (await p.changes.placed({ kind: "github", repo: p.repo, target })).length], [[], 1]);
	const w = await waiting(p);
	await p.ledger.edit(p.at, () => list);
	await goesOn(w, "go left");
	assert.ok(w.heard[0].includes(`as commit ${commit.slice(0, 12)}`));
	// What this run pushes over is said to be gone once it has ended.
	p.site.commit({ "README.md": "from the clone before it\n" });
	assert.equal((await p.ledger.list(p.at))[0].last, undefined);
	w.end();
	await w.result;
	assert.equal((await p.ledger.list(p.at))[0].last?.word, "dropped");
}));

/** What the queue makes of a comment on the task, as the receiver or the console hands it over. */
const comes = async (p, body, over = {}) => {
	const added = [];
	const queue = { name: "pi-jobs", opts: {}, client: Promise.resolve(valkey), add: async (_kind, data, options) => (added.push(data), { id: options.jobId }) };
	await enqueueForgeJob(queue, "github", { repo: p.repo, target: { type: "issue", number: 7, title: "t", body: "b" }, flow: "ship", provider: "anthropic", model: "m", maxTurns: 20, resume: true, awaitInput: true, gates: ["protected-change"], trigger: { event: "issue_comment", action: "created", deliveryId: randomBytes(8).toString("hex"), sender: { id: 42 }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body: `@pi ${body}` } }, ...over });
	return added[0].approvalRequestId;
};
const asks = async (p, over = {}) => {
	const store = makeQuestionStore({ redis: valkey });
	const { record, ...rest } = await store.publish({ kind: "github", repo: p.repo, target: { type: "issue", number: 7 }, flow: "review", key: "way", cue: "decision", options: "free-text", mode: "fresh", text: "Left or right?", runId: "gh-asks", at: Date.now(), continueJob: { kind: "github" }, ...over });
	assert.ok(record, JSON.stringify(rest));
	return { id: record.id, done: () => store.withdraw({ id: record.id, cause: "operator" }) };
};

test("a reply that answers an open question decides no change that waits beside it, and /decline is the change's unless a question asks for one", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	assert.equal(await comes(p, "use another image"), requestId, "with the change alone, a reply is about the change");
	const free = await asks(p);
	assert.deepEqual([await comes(p, "go left"), await comes(p, "/decline not now"), await comes(p, "/approve")], [undefined, requestId, requestId]);
	const choice = await asks(p, { key: "size", options: "choice", choices: [{ key: "small", label: "Small" }, { key: "big", label: "Big" }] });
	await free.done();
	assert.deepEqual([await comes(p, "/choose small"), await comes(p, "/choose other")], [undefined, requestId]);
	await choice.done();
	const decide = await asks(p, { key: "ship", options: "approve-decline" });
	assert.deepEqual([await comes(p, "/approve"), await comes(p, "/decline"), await comes(p, "use another image")], [undefined, undefined, requestId]);
	await decide.done();
	assert.equal((await p.request(requestId)).state, "pending");
}));

test("an answer given on the console names its question, so it decides no approval that waits on the same task", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	const console_ = { by: "ops", question: { id: "f".repeat(64), generation: 1 } };
	assert.equal(await comes(p, "go left", { console: console_, parkedReply: true }), undefined);
	assert.equal(await comes(p, "something else", { console: { by: "ops" }, parkedReply: true }), requestId);
	const found = await p.runtime.before({ ...p.job(2), approvalRequestId: undefined, id: "gh-reply", trigger: { matched: { index: 1, type: "comment" }, comment: { body: "go left" } } });
	assert.equal(found.refused, "approval-request-unbound", "its run is refused beside that approval, and the answer goes back to its question (processor-question.test.mjs)");
	assert.equal((await p.request(requestId)).state, "pending");
}));

test("the run that goes on after a change is its own, also where the run that asked was queued for an answer or recovered a lost one", { skip }, withWorld(async (p, patch) => {
	const plain = p.job;
	p.job = (n) => ({ ...plain(n), questionContinuation: { id: "f".repeat(64), generation: 1 }, recoveryOf: "gh-lost", recovery: 1, recoverBy: 5, recoveryOfCreatedAt: 1 });
	const { requestId } = await p.park(patch);
	await p.approve(requestId);
	p.checks = { state: "passed", names: ["test"] };
	await p.runtime.sweep();
	await p.runtime.sweep();
	const [job] = [...p.jobs.values()];
	assert.deepEqual(["questionContinuation", "recoveryOf", "recovery", "recoverBy", "recoveryOfCreatedAt"].filter((field) => field in job), []);
	assert.equal((await p.runtime.before(job)).ok, true);
	const answered = continuationFields({ id: "f".repeat(64), generation: 1, kind: "github", state: "answered", answer: { actor: { kind: "operator", id: "x" } }, continueJob: { ...p.job(3) } });
	assert.deepEqual([answered.recoveryOf, answered.recovery, answered.questionContinuation.generation], [undefined, undefined, 1]);
}));

/** What a backup holds of these keys, put back: the whole of Valkey as it was, for one request and one branch. */
const snapshotOf = async (p, requestId) => {
	const keys = [`run:approval:request:${requestId}`, approvalTargetKey(p.job()), protectedBranchKey(p.at), protectedPullKey({ ...p.at, pr: p.pr.number })];
	const kept = await Promise.all(keys.map((key) => valkey.dumpBuffer(key)));
	return async () => { for (const [i, key] of keys.entries()) { await valkey.del(key); if (kept[i] !== null) await valkey.restore(key, 0, kept[i]); } };
};

test("a restart, a drain and a restore with a change waiting: its run is over so nothing is waited for, and a state put back from before its approval never puts it on twice", { skip }, withWorld(async (p, patch) => {
	const { requestId } = await p.park(patch);
	assert.deepEqual([(await p.request(requestId)).jobId, p.jobs.size], [undefined, 0], "no job holds it: a drain has nothing to wait for, and a restart nothing to stop");
	const restore = await snapshotOf(p, requestId);
	const { commit } = await p.approve(requestId);
	await restore();
	assert.deepEqual([(await p.request(requestId)).state, (await p.ledger.list(p.at)).length, p.site.tip()], ["pending", 0, commit]);
	assert.equal((await p.approve(requestId)).step, "sent-back", "it stands there already, so there is nothing to put on, and pi hears it");
	assert.equal(p.site.tip(), commit);
	assert.equal(await p.changes.seen({ ...p.at, pr: 9 }), null, "a lost record passes nothing at the merge");
}));
