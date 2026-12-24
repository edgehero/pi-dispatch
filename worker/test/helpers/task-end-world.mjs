// Issue #1568 (REQ-TASK-ROUNDS): the follow-ups' own world, with a review that finds things, the module that ends a task, and a forge that closes.
import { reviewSignature } from "../../src/review-stage.mjs";
import { makeTaskEnds } from "../../src/task-end.mjs";
import { laneOf } from "../../src/work-lanes.mjs";
import { workFactsOf } from "../../src/work-record.mjs";
import { ITEM, MIN, followUpWorld } from "./follow-up-world.mjs";

/** A world whose pull request passed its checks and whose review rejected it three rounds in a row, each for something else. */
export async function reviewedWorld({ rounds = 3, findings = (n) => [{ key: `k${n}`, line: `Round ${n} is wrong` }], holds = {} } = {}) {
	const w = followUpWorld({ run: { review: { flow: "review", maxCostUsd: "0.30" } } });
	Object.assign(w, { kept: [], left: [], closes: [], closeFails: null, busy: false, openTests: [] });
	w.store.findingsOf = async () => ({ findings: { [ITEM]: w.kept.slice(-3) } });
	const reject = (list) => {
		const { head } = w.record().pr;
		const runId = `review-${head}`;
		w.kept.push({ runId, head, pr: 40, at: w.at, findings: list, ...(Object.keys(holds).length > 0 && { holds }) });
		w.records.get(ITEM).verdicts = [...(w.record().verdicts ?? []), { head, pr: 40, of: "r", runId, verdict: "reject", reason: null, count: list.length, sig: reviewSignature(list.map((f) => f.key)), at: w.at, by: "automation" }].slice(-6);
	};
	w.reject = reject;
	w.ends = makeTaskEnds({
		store: w.store, now: () => w.at, log: (event, fields) => w.logs.push({ event, ...fields }), busy: async () => w.busy, openTests: async () => w.openTests,
		left: async (seen) => { if (w.leftFails) throw new Error("no"); w.left.push(seen); }, comment: async (target, text) => void w.comments.push({ number: target.target.number, text }),
		close: async (what) => { w.closes.push(what); if (w.closeFails) throw w.closeFails; w.forge.pr.state = "closed"; w.forge.issue.state = "closed"; w.forge.issue.closedAt = w.at; },
	});
	const { consider } = w.engine;
	w.engine = { ...w.engine, consider: async (looked) => consider({ ...looked, record: await w.ends.consider(looked) }) };
	w.lane = () => laneOf(workFactsOf(w.record()), {}, w.at)?.lane ?? null;
	await w.endRun();
	w.openPr();
	w.wait(5 * MIN);
	await w.look();
	reject(findings(0));
	await w.look();
	for (let n = 1; n <= rounds; n += 1) {
		await w.runFollowUp(w.queued[n - 1]);
		w.wait(5 * MIN);
		await w.look();
		reject(findings(n));
		await w.look();
	}
	return w;
}
/** What a person says on the task's page. */
export const ask = (w, choice) => w.asksOf.end({ choice, item: ITEM, pullRequest: 40, head: w.record().pr.head });
