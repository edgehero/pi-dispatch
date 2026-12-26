import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { gateSubjectOf, grantEntryOf, makeMergeGate } from "../src/merge-gate.mjs";
import { makeMergeReview } from "../src/merge-review.mjs";
import { hasOwnOptions, ownOptionsOf } from "../src/new-task-job.mjs";
import { newTaskJobFields } from "../src/new-task-taker.mjs";
import { enqueueForgeJob } from "../src/queue.mjs";
import { continuationFields } from "../src/question-runtime.mjs";
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";

// Issue #1358, CONST-MERGE-NEVER-AUTOMATIC: a merge grant was reviewed for the run the triggers file describes. A task a person
// gave another skill, model, image or number of turns is another run, so no gate merges its pull request and no review of
// it is paid for, on each forge whose grants may merge, by the same gate that would merge the task without them.

const SHA = "c".repeat(40);
const NOW = Date.UTC(2026, 11, 13, 12);
const OPTIONS = { maxTurns: 900, image: "other/image:1" };
const grantOf = (over = {}) => ({ from: ["label"], mode: "merge", paths: ["docs/**"], maxFiles: 10, maxLines: 300, ...over });
const fileOf = (kind, grant) => {
	const triggers = [{ on: { type: "label", any: ["pi:docs"] }, run: { kind, flow: "tidy-docs", maxTurns: 30, mergeGrant: grant } }];
	return JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers });
};

/** A forge where every condition of the grant holds, so only what the job is decides. */
function forge(kind, { grant = grantOf(), ownOptions = undefined } = {}) {
	const triggersPath = join(tempDir("pd-1358-merge-"), "triggers.json");
	writeFileSync(triggersPath, fileOf(kind, grant));
	const w = { triggersPath, merges: [], reviews: [], queued: [], recorded: [], accessed: 0 };
	const adapter = {
		reads: async () => ({ request: async () => { throw new Error("the reads are faked"); }, token: "t" }),
		selfId: () => 41,
		mergeAccess: async () => (w.accessed += 1, { request: async () => {} }),
		readiness: async () => ({ word: "ready", requiredChecks: ["test"] }),
		merge: async (args) => (w.merges.push(args.number), { merged: true, mergeCommit: "d".repeat(40) }),
		read: {
			// Our own account opened the issue, and on Forgejo it may write to the repository.
			issueAuthorCanWrite: async () => true, defaultBranchOf: async () => "main", branchTipOf: async () => SHA,
			findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: 41, draft: false }),
			mergeBaseOf: async () => "b".repeat(40), checksStateOf: async () => ({ state: "passed", names: ["test"] }),
			readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 4 }),
			pullRequestStateOf: async () => null,
		},
	};
	w.gate = makeMergeGate({
		triggersPath, now: () => NOW, forges: { [kind]: adapter }, ...(ownOptions !== undefined && { ownOptions }),
		store: { ...barStandIn(), record: async (r) => (w.recorded.push(r.decision), true), agreement: async () => {}, reviewOf: async () => null, setReview: async () => true, decisionOf: async () => null },
		enqueue: async (step, subject) => w.queued.push({ step, subject }), enqueueReview: async (reference) => w.reviews.push(reference),
	});
	return w;
}
/** The job New task queues for the trigger, through the queue's own builder, with the person's choices. */
async function taskJob(kind, options = {}) {
	const base = parseTriggersDocument(fileOf(kind, grantOf()), "t").triggers[0];
	const entry = { ...base, run: { ...base.run, ...options } };
	const ask = { id: "0123456789abcdef", project: "web", by: "ops", title: "t", body: null, options, automation: { index: 0, labels: ["pi:docs"] } };
	const queue = { name: "pi-jobs", add: async (_name, data, opts) => ({ id: opts.jobId, data }) };
	let data;
	await enqueueForgeJob({ ...queue, add: async (_n, d, opts) => (data = d, { id: opts.jobId }) }, kind, newTaskJobFields({ ask, entry, base, scope: { kind, repo: "acme/web" }, number: 530 }));
	return { id: "job-1", data };
}
const record = { jobId: "job-1", outcome: "completed", endedAt: new Date(NOW - 60_000).toISOString(), loaded: { runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } } };

for (const kind of ["github", "forgejo"]) {
	test(`${kind}: the gate merges a task as its automation is, and never one with an option of the person's own`, async () => {
		const plain = forge(kind);
		assert.deepEqual(await plain.gate.afterRun({ job: await taskJob(kind), record }), { queued: true, pin: "push", head: "c".repeat(40) });
		assert.deepEqual(await plain.gate.check(plain.queued[0].subject), { outcome: "merged", reason: null });
		assert.deepEqual(plain.merges, [5], "so the same gate is what the next one is refused by");

		for (const options of [OPTIONS, { flow: "other" }, { provider: "openai", model: "gpt-x" }, { maxTurns: 1 }, { image: "other/image:1" }]) {
			const w = forge(kind);
			const job = await taskJob(kind, options);
			assert.equal(hasOwnOptions(job.data), true);
			assert.deepEqual(await w.gate.afterRun({ job, record }), { queued: false, why: "not-covered" }, JSON.stringify(options));
			assert.deepEqual([w.queued, w.merges, w.reviews], [[], [], []]);
		}
	});

	test(`${kind}: an answered question goes on as the same task, so its continuation is never merged either`, async () => {
		const w = forge(kind);
		const job = await taskJob(kind, OPTIONS);
		const next = continuationFields({ id: "a".repeat(64), generation: 1, kind, continueJob: job.data });
		assert.equal(gateSubjectOf({ data: next }, record), null);
		assert.deepEqual(await w.gate.afterRun({ job: { id: "job-2", data: next }, record }), { queued: false, why: "not-covered" });
	});

	test(`${kind}: a later run on the item judges the same branch, so the item's record is asked again before the merge, and before a review is paid for`, async () => {
		// A person labels the issue again, or runs it again: an ordinary run of the trigger, which may push nothing, so what its
		// gate judges is what the task with options of its own pushed.
		const later = { id: "job-3", data: { ...(await taskJob(kind)).data, startedBy: undefined, newTask: undefined } };
		for (const grant of [grantOf(), grantOf({ review: { flow: "review" } })]) {
			const clear = forge(kind, { grant, ownOptions: async () => false });
			await clear.gate.afterRun({ job: later, record });
			const got = await clear.gate.check(clear.queued[0].subject);
			assert.equal(grant.review === undefined ? clear.merges.length : clear.reviews.length, 1, JSON.stringify(got));
			for (const [answer, reason] of [[async () => true, "task-options"], [async () => null, "unknown"], [async () => { throw new Error("Valkey"); }, "unknown"]]) {
				const w = forge(kind, { grant, ownOptions: answer });
				await w.gate.afterRun({ job: later, record });
				assert.deepEqual(await w.gate.check(w.queued[0].subject), { outcome: "left", reason });
				assert.deepEqual([w.merges, w.reviews, w.accessed], [[], [], 0], "nothing merged, nothing paid for, and the merge identity not asked");
			}
		}
	});
}

test("a review already in line when the item turns out to be such a task is not paid for", async () => {
	const { triggersPath } = forge("github", { grant: grantOf({ review: { flow: "review" } }) });
	const subject = { ...gateSubjectOf({ data: { ...(await taskJob("github")).data, startedBy: undefined, newTask: undefined } }, record), head: SHA };
	assert.ok(grantEntryOf(parseTriggersDocument(fileOf("github", grantOf({ review: { flow: "review" } })), "t").triggers, subject));
	const data = { kind: "merge-review", mergeReview: { subject, head: SHA, base: "b".repeat(40), pullRequest: 5 } };
	for (const [answer, reason] of [[false, null], [true, "merge-review-not-needed"], [null, "merge-review-not-needed"]]) {
		const reviews = [];
		const runtime = makeMergeReview({ triggersPath, now: () => NOW, stopped: async () => false, ownOptions: async () => answer, store: { placedOf: async () => null, reviewOf: async () => null, setReview: async (r) => (reviews.push(r), true) }, enqueueStep: async () => {}, mint: async () => "t", materialize: async () => ({}) });
		const got = await runtime.resolve(data);
		assert.deepEqual([got.result?.reason ?? null, got.data !== undefined, reviews.length], [reason, reason === null, reason === null ? 0 : 1]);
	}
});

test("what says so on the item: the note of the worker that opened it, only where its run was started with an option", () => {
	const note = (over) => ({ openedFor: { by: "ops", at: 1, actor: "41", labels: ["pi:docs"], jobId: "gh-console-task-0123456789abcdef", options: ["maxTurns"], ...over } });
	assert.equal(ownOptionsOf(note()), true);
	for (const over of [{ options: undefined }, { options: [] }, { options: ["secrets"] }, { jobId: undefined }]) assert.equal(ownOptionsOf(note(over)), false, JSON.stringify(over));
	for (const nothing of [null, undefined, {}, { openedFor: "x" }]) assert.equal(ownOptionsOf(nothing), false);
});
