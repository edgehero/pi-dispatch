/**
 * Two small things around a paused sandbox (issue #1567) that belong to neither the wait nor the job: where the default branch stands,
 * asked of the forge as a run goes to wait and again as it goes on; and what a worker that died leaves of a run that waited.
 */
import { folderTaskOfJob } from "./local-item.mjs";
import { questionContinuationJobId } from "./question-runtime.mjs";
import { runIdOf } from "./recovery-queue.mjs";

/** `forges` are the merge gate's adapters (merge-gate-forges.mjs), of which this asks the reads alone. */
export function makeDefaultBranchLook({ forges }) {
	const tip = async (job) => {
		const forge = forges[job.kind];
		if (!forge) return null;
		const { request } = await forge.reads(job.repo);
		const branch = await forge.read.defaultBranchOf({ request, repo: job.repo });
		const sha = branch === null ? null : await forge.read.branchTipOf({ request, repo: job.repo, branch });
		return sha === null ? null : { branch, sha };
	};
	return {
		/** `{ branch, sha }`, or null where it could not be read. */
		tip,
		/** What came in since `then`: `{ commits, sha }`, `commits` null where the forge does not count them; null for nothing; undefined where it could not be read. */
		async moved(job, then) {
			const at = then === null ? null : await tip(job);
			if (at === null) return undefined;
			if (at.sha === then.sha) return null;
			const { request } = await forges[job.kind].reads(job.repo);
			return { commits: await forges[job.kind].read.commitsBetweenOf({ request, repo: job.repo, from: then.sha, to: at.sha }), sha: at.sha };
		},
	};
}

/**
 * `endLostPause({ job, queue })` for a job whose worker died: true where its sandbox was paused at that moment (`store.mark`). Its record is then
 * the run that ended on its question, with what it had used. An answer the dead worker had taken for a sandbox that never went on goes back
 * to the run queued for it, or, where that one has ended meanwhile, to the person, by the question sweep (issue #1470). One it was going on with
 * goes to the person: whether the sandbox read it died with the worker, so no run may have it by itself. `lost({ job })` says it on a folder's task.
 */
export function makeEndLostPause({ store, questions, runtime, recordRun, lost = async () => {}, now = () => Date.now(), log = () => {} }) {
	return async function endLostPause({ job, queue }) {
		// A folder's task (issue #1474) may ask whatever its job says: that is decided at its pickup, by its image.
		const left = job.data?.awaitInput === true || folderTaskOfJob(job.data) !== null ? await store.marked(queue, job.id) : null;
		if (left === null) return false;
		// What a folder's task had changed went with its worker, which its task says before anything reads its end (issue #1474). Where that
		// cannot be written, this throws, and the job ends as one that failed, which starts nothing from a guess either.
		await lost({ job: job.data });
		const runId = runIdOf(job);
		const { id, generation } = left.question ?? {};
		const got = await questions.read(id);
		const record = got.ok ? got.record : null;
		if (record?.state === "claimed" && record.generation === generation && record.answer?.continuation === runId) {
			const back = await questions.wake({ id, generation, runId, undo: record.answer.startedAt, continuation: questionContinuationJobId(record), others: true });
			if (back.refused === "question-started") await runtime.reopenLost(record);
		}
		const { startedAt = null, ...result } = left;
		recordRun({
			// `attemptsMade` counts this attempt already here, and `buildRecord` adds one (as in recoverStall).
			job: { id: job.id, name: job.name, data: job.data, opts: job.opts, attemptsMade: Math.max(0, (Number.isSafeInteger(job.attemptsMade) ? job.attemptsMade : 1) - 1), timestamp: job.timestamp },
			result: { ...result, outcome: "completed" },
			startedAt,
			endedAt: new Date(now()).toISOString(),
		});
		await store.put(id, { generation, state: "closed", runId, why: "stopped" });
		await store.unmark(queue, job.id, startedAt);
		log("question_pause_lost", { jobId: job.id });
		return true;
	};
}
