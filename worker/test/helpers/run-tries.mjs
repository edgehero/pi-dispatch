import { emptyWorkRecord, mergeWorkRun, workRunOf } from "../../src/work-record.mjs";

/** The run as its item's record has it after `tries`, each a run record's own fields, the last one final: what a reader of `ran` is given. */
export function runOfTries(tries, { at = 1, ...over } = {}) {
	const job = { id: "gh-1", data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 12 } } };
	const record = tries.reduce((work, one, i) => mergeWorkRun(work, workRunOf({ job, final: i === tries.length - 1, runId: job.id, record: { jobId: job.id, attempt: i + 1, exitCode: null, endedAt: at, ...one } }), at), emptyWorkRecord("github:acme/web#12", at));
	return { ...record.runs[0], endedAt: at, ...over };
}
/** A try whose container ran and died, after which the queue tries the job again. */
export const DIED = Object.freeze({ outcome: "failed", reason: "container-infra-exit", exitCode: 1, budgetReserved: true });
