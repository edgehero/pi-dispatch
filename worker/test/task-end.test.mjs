import assert from "node:assert/strict";
import { test } from "node:test";
import { finishDigest } from "../src/finish-line.mjs";
import { reviewSignature } from "../src/review-stage.mjs";
import { TASK_END_TRY_MS, closeComment, lastRoundLines, makeTaskEnds } from "../src/task-end.mjs";
import { laneOf } from "../src/work-lanes.mjs";
import { workFactsOf } from "../src/work-record.mjs";
import { nextLookOf, WORK_LOOK_BUSY_MS, WORK_LOOK_IDLE_MS } from "../src/pr-look.mjs";
import { ITEM, MIN } from "./helpers/follow-up-world.mjs";
import { ask, reviewedWorld } from "./helpers/task-end-world.mjs";

// Issue #1568 (REQ-TASK-ROUNDS): how a task ends, asked once and done once. The follow-ups' own world, with a review that finds
// things, the module that ends a task, and a forge that closes.

const FOUND = [{ key: "cursor", line: "The cursor is lost when the list is filtered" }, { key: "token", line: "The token is written to the log" }];

test("after three rounds the task asks once how it ends, whatever was found each time, and one last round is for what is left alone", async () => {
	const w = await reviewedWorld();
	assert.deepEqual([w.queued.length, w.state(), w.lane()], [3, "stopped follow-up-cap", "you"]);
	assert.deepEqual(await ask(w, "last"), { ok: true });
	assert.equal(w.lane(), "line", "it waits to go, and asks nobody");
	await w.look();
	const last = w.queued[3];
	assert.deepEqual([last.data.followUp.end, last.data.followUp.findings], ["last", [{ key: "k3", line: "Round 3 is wrong" }]]);
	assert.equal(await w.ends.linesForReview(ITEM, w.record().pr.head), null, "until it ran every review is as it was");
	await w.runFollowUp(last);
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual(await w.ends.linesForReview(ITEM, w.record().pr.head), ["Fixed: Round 3 is wrong"], "its review looks at what is left and at nothing else");
	assert.equal(await w.ends.linesForReview(ITEM, "f".repeat(40)), null);
	// The review finds it is still there: nothing goes back and nobody is asked.
	w.reject([{ key: "k3", line: "Round 3 is still wrong" }]);
	await w.look();
	assert.deepEqual([w.queued.length, w.state(), w.lane()], [4, "stopped ended", "you"]);
	assert.deepEqual(await ask(w, "smaller"), { ok: false, why: "ended" });
	// Answered from its own question it is still the last round's; a run someone asks for afterwards is reviewed as every run is.
	const { runs } = w.record();
	const later = (cause) => ({ ...w.record(), runs: [...runs, { runId: "x", cause, endedAt: w.at, outcome: "completed", final: true }] });
	assert.deepEqual(["answer", "comment", "start", "drive"].map((cause) => lastRoundLines(later(cause), w.kept, w.record().pr.head) !== null), [true, false, false, false]);
	// One that waited for its login and never began changed nothing.
	const signedOut = (ran) => ({ ...w.record(), runs: [...runs, { runId: "x", cause: "start", endedAt: w.at, outcome: "failed", reason: "login-sign-in-expired", ran, final: true }] });
	assert.deepEqual([false, true].map((ran) => lastRoundLines(signedOut(ran), w.kept, w.record().pr.head) !== null), [true, false]);
});

test("a last round that passes its review is ready like any other task", async () => {
	const w = await reviewedWorld();
	await ask(w, "last");
	await w.look();
	await w.runFollowUp(w.queued[3]);
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual([w.followUps().state, w.lane()], [null, "review"]);
});

test("merge it as it is: what is left becomes issues, but no security finding, the task is ready to merge, and pi-dispatch merges nothing", async () => {
	const w = await reviewedWorld({ findings: (n) => (n === 3 ? FOUND : [{ key: `k${n}`, line: "x" }]), holds: { token: "security" } });
	assert.deepEqual(await ask(w, "merge"), { ok: true });
	assert.deepEqual([w.state(), w.lane()], ["stopped ended", "merge"], "at once, before any look");
	assert.equal(nextLookOf(w.record(), w.at), w.at + WORK_LOOK_BUSY_MS);
	await w.look();
	assert.deepEqual(w.left, [{ item: ITEM, kind: "forgejo", repo: "acme/web", pullRequest: 40, runId: w.kept.at(-1).runId, findings: [FOUND[0]] }]);
	await w.look();
	assert.deepEqual([w.left.length, w.queued.length, w.closes, w.lane()], [1, 3, [], "merge"], "once");
	assert.equal(nextLookOf(w.record(), w.at), w.at + WORK_LOOK_IDLE_MS);
	// It stops merging meanwhile: that is a person's again, and no question.
	w.forge.pr.mergeable = "conflict";
	await w.look();
	assert.equal(w.lane(), "you");
	// The person merged before the look came: what was left is not lost.
	const quick = await reviewedWorld();
	await ask(quick, "merge");
	Object.assign(quick.forge.pr, { state: "merged" });
	quick.leftFails = true;
	await quick.look();
	assert.equal(quick.followUps().end.done, undefined, "a list that could not be written is asked for again");
	quick.leftFails = false;
	await quick.look();
	assert.deepEqual([quick.left.length, Number.isSafeInteger(quick.followUps().end.done)], [1, true]);
});

test("close this task: its pull request and its issue, with one comment, not while a run of it is under way", async () => {
	const w = await reviewedWorld();
	assert.deepEqual(await ask(w, "close"), { ok: true });
	assert.equal(w.lane(), "line");
	w.busy = true;
	await w.look();
	assert.deepEqual([w.closes, w.comments], [[], []]);
	w.busy = false;
	w.closeFails = Object.assign(new Error("bad gateway"), { status: 502 });
	await w.look();
	assert.deepEqual([w.closes.length, w.comments, w.followUps().end.refused, w.lane()], [1, [{ number: 40, text: closeComment(12) }], undefined, "line"], "no answer is asked for again");
	w.closeFails = null;
	w.wait(5 * MIN);
	await w.look();
	assert.deepEqual([w.closes.at(-1), w.closes.length, w.comments.length], [{ kind: "forgejo", repo: "acme/web", number: 12, pullRequest: 40 }, 2, 1], "said once");
	await w.look();
	assert.deepEqual([w.record().pr.state, w.record().itemState, w.lane(), w.closes.length], ["closed", "closed", "done", 2]);
});

test("a close the forge refuses, or never answers, is the person's, who may ask for it again; one that merged meanwhile is left", async () => {
	for (const [error, wait, refused] of [[{ status: 403 }, 0, 403], [{ status: 502 }, TASK_END_TRY_MS, 0], [{ code: "ECONNRESET" }, TASK_END_TRY_MS, 0]]) {
		const w = await reviewedWorld();
		await ask(w, "close");
		w.closeFails = Object.assign(new Error("no"), error);
		w.wait(wait);
		await w.look();
		assert.deepEqual([w.followUps().end.refused, w.lane()], [refused, "you"]);
		await w.look();
		assert.equal(w.closes.length, 1, "not asked again by itself");
		w.closeFails = null;
		assert.deepEqual(await ask(w, "close"), { ok: true });
		await w.look();
		assert.equal(w.forge.pr.state, "closed");
	}
	const merged = await reviewedWorld();
	await ask(merged, "close");
	Object.assign(merged.forge.pr, { state: "merged" });
	await merged.look();
	assert.deepEqual([merged.closes, merged.comments, Number.isSafeInteger(merged.followUps().end.done)], [[], [], true]);
});

test("a last round that never ran ended nothing: the question stands again", async () => {
	// Its pickup finds the branch taken over.
	const w = await reviewedWorld();
	await ask(w, "last");
	await w.look();
	assert.equal(w.followUps().end.jobId, w.queued[3].id);
	w.records.get(ITEM).verdicts = [];
	assert.notEqual((await w.pickup(w.queued[3])).refused, undefined);
	assert.equal(w.followUps().end, null);
	// An hour in which nothing let it go.
	const late = await reviewedWorld();
	await ask(late, "smaller");
	late.asks.add("q");
	await late.look();
	assert.equal(late.state(), "held asked");
	late.wait(TASK_END_TRY_MS);
	await late.look();
	assert.deepEqual([late.followUps().end, late.followUps().again], [null, null]);
	late.asks.clear();
	await late.look();
	assert.deepEqual([late.queued.length, late.state()], [3, "stopped follow-up-cap"]);
	// Stop following takes it back too.
	await ask(late, "last");
	await late.asksOf.stop({ item: ITEM });
	assert.equal(late.followUps().end, null);
});

test("a list of its own in place of the finish line marks nothing on it", () => {
	assert.notEqual(finishDigest({ lines: ["Fixed: x"] }), null);
	const round = { jobId: "j4", cause: "review", head: "a".repeat(40) };
	const record = (line) => ({ pr: { number: 40 }, runs: [], verdicts: [{ head: round.head, verdict: "reject", runId: "v" }], followUps: { sent: [round], pushed: { head: "b".repeat(40), runId: "j4" }, end: { choice: "last", pr: 40, head: round.head, at: 1, jobId: "j4" } }, kept: [{ runId: "v", head: round.head, findings: [{ key: "a", line }] }] });
	const long = record("x".repeat(300));
	assert.equal([...lastRoundLines(long, long.kept, "b".repeat(40))[0]].length, 300, "a line as long as a list holds");
	assert.equal(lastRoundLines({ ...long, followUps: { ...long.followUps, sent: [{ ...round, cause: "checks" }] } }, long.kept, "b".repeat(40)), null, "a round for checks is reviewed as every round is");
	assert.equal(lastRoundLines(long, [], "b".repeat(40)), null, "findings that are gone leave the whole review");
});

test("merge it as it is makes an issue for each test a person has still to do too, and for none that they did", async () => {
	const button = { key: "press-button", line: "Press the reset button." };
	const w = await reviewedWorld({ findings: (n) => (n === 3 ? FOUND : [{ key: `k${n}`, line: "x" }]), holds: { token: "security" } });
	w.openTests = [button, { key: "leak", line: "Read the token off the log.", security: true }];
	await ask(w, "merge");
	await w.look();
	assert.deepEqual(w.left[0].findings, [FOUND[0], { ...button, test: true }]);
	// The list does not answer: what the last review itself named is asked for.
	const unread = await reviewedWorld();
	unread.openTests = null;
	unread.kept.at(-1).yours = [button];
	await ask(unread, "merge");
	await unread.look();
	assert.deepEqual(unread.left[0].findings.map((f) => f.key), ["k3", "press-button"]);
	// It says that one was lost: what the last review named is asked for beside what it still has, and what is about security is not.
	const lost = await reviewedWorld();
	lost.openTests = [button];
	lost.kept.at(-1).yours = [button, { key: button.key, line: "Print one label." }, { key: "leak", line: "Read the token off the log." }];
	lost.kept.at(-1).holds = { leak: "security" };
	await lost.store.update(ITEM, (record) => ({ ...record, personTests: "lost" }));
	await ask(lost, "merge");
	await lost.look();
	assert.deepEqual(lost.left[0].findings.slice(1).map((f) => f.line), [button.line, "Print one label."]);
	const done = await reviewedWorld();
	done.openTests = [];
	done.kept.at(-1).yours = [button];
	await ask(done, "merge");
	await done.look();
	assert.deepEqual(done.left[0].findings.map((f) => f.key), ["k3"]);
	// Where no review stands for the head, as after a failed check, the test alone is.
	const checks = await reviewedWorld();
	checks.openTests = [button];
	checks.kept.length = 0;
	await ask(checks, "merge");
	await checks.look();
	assert.deepEqual([checks.left[0].findings, typeof checks.left[0].runId], [[{ ...button, test: true }], "string"]);
});
