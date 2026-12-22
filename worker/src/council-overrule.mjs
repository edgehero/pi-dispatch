import { APPROVAL_END_PREFIX } from "./approval-runtime.mjs";
import { makeCouncilSwitches } from "./council-decide.mjs";
import { makeCouncilStore } from "./council-record.mjs";
import { isRecoveryArmed, RECOVERY_CAP, recoveryJobId } from "./recovery-queue.mjs";

/**
 * A person overruled what a council settled: they steered the run that went on by it (`steered`), stopped it or took its job out of line (`cancelled`), took the
 * decision back before it started (`withdrawn`), said no or chose otherwise on the issue (`declined`), or closed the issue on it (`closed`).
 * Named by the council itself, or by the run. The switch first, where the request takes a place among the ten as missed, and then the record, so
 * a fault between them is on a person's side. Answers whether it was a council's, and never throws.
 */
export function makeCouncilOverrule({ store, switches, now, log }) {
	return async ({ council = null, runId = null, ended, at = now() }) => {
		try {
			const id = council ?? (await store.ofRun(runId));
			const record = id === null ? null : await store.stored(id);
			if (!record || record.newer || !record.settled || record.person) return false;
			const moved = await switches.count({ project: record.project, id: record.id, at: Math.max(at, record.settled.at), agreed: false, ask: record.ask, setup: record.setup, mandate: record.mandate });
			await store.update(record.id, (stored) => (stored.settled && !stored.person ? { record: { ...stored, person: { choice: null, by: "person", at, ended, agreed: false } }, waiting: stored.unstopped ? undefined : null } : null));
			log("council_overruled", { council: record.id, project: record.project, ended, fell: moved.fell });
			return true;
		} catch { log("council_unavailable", { code: "overruled" }); return false; }
	};
}
/** The same over a Valkey client alone, for what ends a run outside the worker: a cancel from the console or the command line (cancel-state.mjs). */
export const councilOverruleOn = ({ redis, now, log = () => {} }) => makeCouncilOverrule({ store: makeCouncilStore({ redis, now }), switches: makeCouncilSwitches({ redis, now }), now, log });

const IN_LINE = Object.freeze(["waiting", "delayed", "prioritized", "paused"]);
/** A job that failed longer ago than this is followed by nothing any more. An hour, since the clock that wrote when it failed may be another host's. */
const GOES_ON_MS = 3_600_000;
/**
 * A person's no on the issue (issue #1241): end what the council let go on. The decision is taken back where no run took it yet, and the run's job is taken out of line, or
 * stopped by the host it works on. Answers what the person is told: `stopped`, `ended` where there was nothing left to end and what it did stands, or `unconfirmed` where no
 * host said that it took it, or anything on the way did not answer: never that a run had ended which nobody saw end. Never throws. And `follows` where its job failed and the one
 * that may go on from it is not there: a lost host's is queued a moment after its job failed, so the caller says that it ended only once it was found so twice, a look apart.
 * A run whose host was lost goes on under a job of its own (`.r1`, recovery-queue.mjs), so the run has ended only where the last of them has.
 * `queues()` are every queue a run may stand in, `remove` and `cancel` the operator's own two (cancel-state.mjs), so each of them says it to the council as well.
 */
export const makeCouncilStop = ({ approvals, questions, queues, remove, cancel, now = Date.now }) => {
	const heard = (got) => { if (got?.error !== undefined) throw new Error("no answer"); return got; };
	const stop = async ({ runId, request, by = null }) => {
		let took = false;
		if (request.kind === "approval") {
			if (heard(await approvals.read(request.id)).request?.state === "decided") took = heard(await approvals.cancel({ requestId: request.id, jobId: `${APPROVAL_END_PREFIX}${by ?? runId}` })).ok === true;
		} else if (heard(await questions.read(request.id)).record?.state === "answered") took = heard(await questions.withdraw({ id: request.id, cause: "operator", generation: request.generation, ...(by === null ? {} : { by }) })).ok === true;
		const all = await queues();
		// In the order they are made.
		let follows = false;
		const jobs = [runId, ...Array.from({ length: RECOVERY_CAP }, (_, i) => recoveryJobId(runId, i + 1))].filter((id) => id !== null);
		for (const jobId of jobs) for (const queue of all) {
			const job = await queue.getJob(jobId);
			if (!job) continue;
			const state = await job.getState();
			if (state === "active") return (await cancel({ jobId })).ack !== undefined ? "stopped" : "unconfirmed";
			if (!IN_LINE.includes(state)) {
				follows = state === "failed" && isRecoveryArmed(job.data) && jobId !== jobs.at(-1) && Math.abs(now() - (job.finishedOn ?? 0)) < GOES_ON_MS;
				break;
			}
			const gone = (await remove({ queue, job, jobId, state })).ok === true;
			// Taken by a worker in between, it is at work. With its decision taken back first it starts nothing.
			return gone || took ? "stopped" : "unconfirmed";
		}
		return took ? "stopped" : follows ? "follows" : "ended";
	};
	return (asked) => stop(asked).catch(() => "unconfirmed");
};
