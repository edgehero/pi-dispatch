/**
 * What one run's pause does with its question, its money and its answer (issue #1567): the `ask` half that `runWithPauses`
 * (question-pause.mjs) calls, made by the processor of what only it holds. Apart from it, so that the order of the steps is read
 * there and what each one does here.
 *
 *   - `publish(facts)` is the question's record and its opening comment, `{ facts }` (`questionRuntime.afterRun`'s) or `{ why }`;
 *   - `settle(counts)` the money and the tokens of everything the run used so far, and what its record says of them;
 *   - `reserve()` and `unreserve()` a new hold for what is left of its caps.
 */
import { answerToldText } from "./prompt-fence.mjs";
import { addRunCounts } from "./question-pause-files.mjs";
import { setAnswerSaid } from "./question-set.mjs";
import { settledForRun } from "./settled.mjs";

export function makePauseAsk({ job, runId, runtime, publish, settle, reserve, unreserve, settled = null, moved = async () => undefined, placed = async () => [], mayStart = async () => ({ ok: true }), claimed = () => {}, council = null, capped = () => false }) {
	const byCouncil = (record) => (record.answer?.actor?.kind === "council" ? record.answer.actor.id : null);
	return {
		async begin(facts, { used = null } = {}) {
			const asked = await publish(facts);
			if (asked.why !== undefined) return { why: asked.why };
			const counts = used === null ? { turns: facts.turns, tokens: facts.tokens, usage: facts.usage } : addRunCounts(used, facts);
			const money = await settle(counts);
			const got = await runtime.store.read(asked.question.id);
			// Not this ask's record any more, or none that could be read: the sandbox has nothing to wait for that it could name.
			if (!got.ok || !got.record || got.record.generation !== asked.question.generation || got.record.askedRunId !== runId) return { why: "failed" };
			// Asked under an automation that was edited while the run worked, so it could never go on under it.
			// A folder's task (issue #1474) is asked for by a person and by no automation, so there is none that could have been.
			if (got.record.asker?.run === undefined && got.record.kind !== "local") return { why: "changed" };
			return { ok: true, record: got.record, closing: { ...counts, ...asked.closing, ...money } };
		},
		async read(id) {
			const got = await runtime.store.read(id);
			return got.ok ? got.record ?? undefined : null;
		},
		asksBack: (record) => setAnswerSaid(record.answer?.text)?.asks === true,
		async may(record) {
			// What a council settles goes on under a dollar cap alone (issue #1241); the queued run says so on the item.
			if (byCouncil(record) !== null && !capped()) return { why: "budget" };
			// And a follow-up only as its rules stand now, which the queued run asks (`isFollowUpByCouncil`). Asked here, the first thing it would find
			// is another job on the item: that very run.
			if (byCouncil(record) !== null && job.followUp !== undefined) return { why: "failed" };
			const live = await runtime.mayWake(record);
			return live.ok === true ? mayStart() : live;
		},
		reserve,
		unreserve,
		async claim(record) {
			const claim = await runtime.wake({ record, runId });
			if (claim !== null) claimed(record);
			return claim;
		},
		async tell(record, { waitedMs }) {
			// So that a person who steers or ends this run is known to overrule the council that let it go on, as for the queued one.
			const by = byCouncil(record);
			if (by !== null) await council?.started?.({ council: by, runId });
			// The answer is settled for this run as it is for a new one: kept once, whoever takes it (settled.mjs).
			const { entries } = await runtime.settles({ job, taken: record });
			const list = settled === null ? null : await settled(entries);
			const branch = await moved().catch(() => undefined);
			const commits = await placed().catch(() => null);
			return { text: answerToldText({ ...runtime.told(record), waitedMs, moved: branch ?? null, moveUnread: branch === undefined, placed: commits, folder: job.kind === "local" }), settled: list === null ? null : settledForRun(list, job.flow), moved: branch?.commits ?? null };
		},
	};
}
