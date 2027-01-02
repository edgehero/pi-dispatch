import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enqueueMergeGateJob, enqueueMergeReviewJob } from "../src/queue.mjs";
import { mergeReviewJobId } from "../src/merge-review.mjs";

// Issue #834, the review: how it is queued, picked up, run and wired at start.
const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const reference = { subject: { runId: "repeat:docs:1", repo: "acme/web" }, head: "a".repeat(40), base: "b".repeat(40), pullRequest: 5 };

test("a review is a reference queued once per run and head, with one attempt, and the gate takes a check-review step", async () => {
	const added = [];
	const queue = { add: async (...args) => added.push(args) };
	const jobId = mergeReviewJobId(reference.subject.runId, reference.head);
	assert.equal(await enqueueMergeReviewJob(queue, reference, { jobId }), jobId);
	assert.equal(added[0][0], "merge-review");
	assert.equal(added[0][1].kind, "merge-review");
	assert.deepEqual(added[0][1].mergeReview, reference);
	assert.equal(added[0][1].dataVersion, 17, "an older worker waits rather than running it as a folder job with none");
	assert.equal(added[0][2].jobId, jobId);
	assert.equal(added[0][2].attempts, 1, "a failed review stores no verdict; it is not retried into a second spend");
	await enqueueMergeGateJob(queue, "check-review", reference.subject, { jobId: "g" });
	assert.equal(added[1][1].mergeGate.step, "check-review");
	await enqueueMergeGateJob(queue, "check-deadline", reference.subject, { jobId: "d", delayMs: 1 });
	assert.equal(added[2][1].mergeGate.step, "check-deadline");
	await assert.rejects(enqueueMergeGateJob(queue, "check-reviews", reference.subject, { jobId: "h" }));
});

test("pickup resolves a review before the boundaries and the slot, and both pickup paths settle one that did not complete", () => {
	const index = source("index.mjs");
	assert.match(index, /if \(isMergeReview\(job\.data\)\) \{\n\t+\/\/[^\n]*\n\t+if \(!deps\.mergeReview\) return \{ outcome: "policy", reason: "merge-review-invalid",|if \(isMergeReview\(job\.data\)\) \{\n\t+if \(!deps\.mergeReview\) return \{ outcome: "policy", reason: "merge-review-invalid",/);
	const pickup = index.indexOf("if (isMergeReview(job.data)) {");
	assert.ok(pickup > 0 && pickup < index.indexOf("const sandboxBoundary = await deps.checkSandboxWorkspace"), "resolved before the boundaries, the slot and the pickup");
	assert.equal([...index.matchAll(/if \(isMergeReview\(job\.data\) && result\?\.outcome !== "completed"\) await deps\.mergeReview\?\.refused\(job\.data, result\)\.catch\(\(\) => \{\}\);/g)].length, 2, "both pickup paths, with and without the host budget");
	assert.match(index, /deferred = error instanceof DelayedError;\n(\t+\/\/[^\n]*\n)?\t+if \(!deferred && isMergeReview\(job\.data\)\) await deps\.mergeReview\?\.refused\(job\.data, null\)\.catch\(\(\) => \{\}\);(?:\n\t+if \(!deferred && isTaskDraft[^\n]*)?\n(?:\t+[^\n]*\n)*?\t+throw error;/, "a throw ends its one attempt with no verdict");
	assert.match(index, /step === "check-deadline" \? await deps\.mergeGate\.reviewDeadline\(subject\)/);
	assert.match(index, /deps\.mergeGate\.check\(subject, step === "check-review" \? reviewStepOf\(subject\) : /, "the verdict's look starts from the look that asked");
});

test("the review prepares its own folder, skips the folder project, runs read only with nothing forwarded, and is collected with whether it completed", () => {
	const prepare = source("prepare.mjs");
	assert.match(prepare, /if \(job\.purpose === "merge-review"\) return mergeReview \? discardOnPolicy\(await mergeReview\.prepare\(job, \{ jobDir, capabilities \}\), jobDir\) : discardOnPolicy\(/, "a refused prepare leaves no clone behind");
	const processor = source("processor.mjs");
	// Issue #1310: the job image's capabilities reach the review alone, so it asks for findings only of a runner that records them.
	assert.match(processor, /prepareWorkspace\(knows === null \? testedJob : deps\.knowledge\.named\(testedJob, knows\.text\), token, \{ piVersion, \.\.\.\(settledFor !== null \? \{ settledFor \} : \{\}\), \.\.\.\(finishFor !== null \? \{ finishFor \} : \{\}\), \.\.\.\(partsFor !== null \? \{ partsFor \} : \{\}\), \.\.\.\(pictures\.length > 0 \? \{ pictures \} : \{\}\), \.\.\.\(given !== null \? \{ given \} : \{\}\), \.\.\.\(deps\.questionTaken \? \{ answerWords: deps\.questionTaken\.words \?\? null, photo: deps\.questionTaken\.photo \?\? null \} : \{\}\), \.\.\.\(job\.purpose === "merge-review" \|\| job\.taskDraft\?\.pictures === true \? \{ capabilities: img\.capabilities \?\? \[\] \} : \{\}\),/);
	assert.match(processor, /!job\.dispatcherDecision && job\.purpose !== "merge-review" && !job\.taskDraft && !job\.fixDraft && typeof folderProject === "function"/);
	assert.match(processor, /await deps\.mergeReview\?\.collect\(\{ job, prepared, completed: watchCompleted \}\)/);
	assert.match(processor, /const chain = job\.answerDraft \|\| job\.council \|\| job\.purpose === "merge-review" \|\| job\.taskDraft \|\| job\.fixDraft \|\| folderTaskOfJob\(job\) !== null \? \{ enqueued: 0, refused: 0 \} : await collectChain/, "a review's outbox queues no child");
	assert.match(processor, /const plan = job\.answerDraft \|\| job\.council \|\| job\.purpose === "merge-review" \|\| job\.taskDraft \|\| job\.fixDraft \? null : await collectPlan/, "and nothing else in its outbox is applied");
	const container = source("run-container.mjs");
	for (const field of ["allowGlobalExtensions", "workspaceReadOnly"]) {
		const line = container.split("\n").find((l) => l.trimStart().startsWith(`${field}:`) && l.includes("job.dispatcherDecision"));
		assert.ok(line?.includes('job.purpose === "merge-review"'), `${field} treats a review as the other internal jobs`);
	}
});

test("start wires one store into the gate and the review, a read-only token for the fetch, and hands the runtime to the pickup and the preparer", () => {
	const start = source("start.mjs");
	assert.match(start, /const mergeGateStore = makeMergeGateStore\(\{ redis \}\);/);
	assert.match(start, /permissions: \{ contents: "read", metadata: "read" \}/, "the review's fetch can read one repository and nothing more");
	// Issue #1310: under the head's own key for an automation's own review, the run's for a grant's (`reviewJobIdOf`).
	// Issue #1321: and on the queue its venue and labels lead to, which `makeReviewStart` keeps before the add.
	assert.match(start, /const reviewStart = makeReviewStart\(\{ store: mergeGateStore, placement: ownPlacement, onShared: async \(jobId\) => Boolean\(await runtimeQueue\.getJob\(jobId\)\), enqueue: \(queue, reference, opts\) => enqueueMergeReviewJob\(queueNamed\(queue\), reference, opts\), pauseMarks \}\);/);
	assert.match(start, /const ownPlacement = makeOwnPlacement\(\{ readFleet: \(\) => readLiveHosts\(redis, \{ now, prune: false \}\), now \}\);/);
	// A follow-up and a drive's start: placed, asked after, held for a pause and added by their claim's queue.
	for (const [part, more] of [[start.slice(start.indexOf("makeFollowUpsFn({"), start.indexOf("makeFollowUpsFn({") + 6_000), /jobState: async \(jobId, queue\) => \{\n\t\t\tconst job = await queueNamed\(queue\)\.getJob\(jobId\);/], [start.slice(start.indexOf("makeDriveStarter({"), start.indexOf("makeDriveStarter({") + 2_500), /\n\t\tbusyRefs,/]]) for (const wired of [/enqueue: (?:async )?\(kind, fields, queue\) => enqueueLateForgeJob\(queueNamed\(queue\), kind, (?:fields|await numbered\(fields, kind\))\),/, /queuePaused: ownQueuePaused,/, /placement: ownPlacement,/, more]) assert.match(part, wired);
	assert.match(start, /const busyRefs = makeWorkReader\(workReads\);/, "an item worked on another machine is being worked: every queue, or no start (issue #1363)");
	assert.match(start, /const ownQueuePaused = makeOwnQueuePaused\(\{ shared: runtimeQueue, queueNamed \}\);/);
	assert.match(start, /enqueueReview: reviewStart\.ask,\n\t\treviewAway: reviewStart\.away,/);
	assert.equal([...start.matchAll(/onReview: reviewNote,/g)].length, 2, "the gate's deadline and the review's verdict note the same work record (issue #1310)");
	assert.match(start, /enqueueStep: \(step, subject\) => enqueueMergeGateJob\(runtimeQueue, step, subject, \{ jobId: mergeGateJobId\(subject\.runId, step\) \}\)/);
	assert.match(start, /store: mergeGateStore,\n\t\t\/\/[^\n]*\n\t\tstopped: async \(\) => config\.mergeGate === false \|\| \(await mergeGateStore\.stopOf\(\)\) !== null,\n\t\tenqueueStep:/, "a switched-off gate's review is not run, nor one under the stop every worker reads");
	assert.equal([...start.matchAll(/stopped: async \(\) => config\.mergeGate === false \|\| \(await mergeGateStore\.stopOf\(\)\) !== null,/g)].length, 2, "the gate and the review read the same stop (issue #1228)");
	assert.match(start, /\n\t\t\tmergeReview,\n/, "handed to the pickup");
	// Issue #1568: one list of what is settled, for the review and for every run of an item.
	assert.match(start, /const settledAnswers = makeSettled\(\{ store: workStore, projectOf: \(scope\) => projectOf\(scope, projects\.current\), goalAnswers: makeGoalAnswers\(\{ decisions: \(project\) => roadmapStore\.decisions\(project\), log \}\), log \}\);/);
	assert.match(start, /\n\t\tsettledOn: \(item, scope\) => settledAnswers\.forReview\(item, scope\),\n/);
	assert.match(start, /\n\t\t\tsettled: settledAnswers,\n/);
	// Issue #1573: a person's test is asked through the question runtime, and the sweep that expires a question runs once it stands.
	assert.match(start, /\n\t\tonYours: \(seen\) => askReviewTodo\(seen\),\n/);
	assert.match(start, /const stands = await questionRuntime\.askForReview\(options\);\n\t\t\tif \(stands\) startQuestionSweep\(\);/);
	assert.match(start, /\n\t\t\t\tmergeReview,\n/, "handed to the preparer");
});
