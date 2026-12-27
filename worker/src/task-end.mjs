/**
 * How a task ends without another round (issue #1568, REQ-TASK-ROUNDS): what is left for the worker once a person said so on its page.
 * The page only writes the record (follow-up-asks.mjs), since the console holds no forge credential; the next look at the item does
 * the rest here, under the item's lease, before the follow-ups are considered.
 *
 *   merge   each finding the last review left, and each test a person has still to do (issue #1573, person-tests.mjs), becomes an issue of its
 *           own (found-issues.mjs), so that nothing is lost when a person merges the change as it is. pi-dispatch merges nothing for it: that stays the person's, or a merge grant's.
 *   close   the pull request is closed and then its issue, unmerged and with the branch left where it is, with one comment that says
 *           why. Never while a run of the task is under way: its push would go to a pull request that nobody has open.
 *
 * WHAT IS LEFT OF THE LAST ROUND is all its review looks at (`lastRoundLines`): the task went round as often as it may, and a review of
 * the whole change again is what made each round find something new. A test that a person has still to do is no line of it: it stays open on the
 * task, so that review hands it on and no merge grant merges past it.
 *
 * ONCE. The comment is claimed on the record before it is posted. A close is one the forge may be asked again, so an answer that did
 * not come is asked for at the next look, for an hour; one that says no is written down, and the page tells the person to close it
 * there. The two calls are the forges' documented ones, and no lab of ours has closed a pull request with them yet.
 */
import { TASK_END_ROUNDS, followUpsOf, taskEndOf } from "./follow-up.mjs";
import { FINISH_LINE_CHARS } from "./finish-line.mjs";
import { parseWorkItem } from "./pr-look.mjs";
import { makeRefused } from "./roadmap-asks.mjs";
import { neverBegan } from "./setup-reasons.mjs";
import { workItemOf } from "./work-record.mjs";

/** How long a close the forge did not answer is asked for again before it is the person's. */
export const TASK_END_TRY_MS = 60 * 60_000;

export const closeComment = (number) => `A person ended this task here, so pi-dispatch closes this pull request without merging it, and issue #${number} with it. The branch stays as it is.`;

/** The newest rejection of the pull request's `head` with what it found, out of an item's kept findings, or null. */
const foundAt = (record, reviews, head) => {
	const v = (record?.verdicts ?? []).findLast((one) => one?.head === head && one.verdict === "reject" && typeof one.runId === "string");
	return v === undefined ? null : (reviews ?? []).find((r) => r.runId === v.runId && r.head === head) ?? null;
};

/** The runs that someone asked for anew: what they left is not the last round's. */
const ASKED_ANEW = new Set(["start", "comment", "drive", "dispatcher"]);
/**
 * What the review of a last round judges by, or null for any other review: a line for each finding that round was sent for. Only where
 * the head is what that round left, an answer to its own question among it, so a change someone asked for after it is reviewed as
 * every change is.
 */
export function lastRoundLines(record, reviews, head) {
	const end = record === null ? null : taskEndOf(record);
	const f = followUpsOf(record);
	if (end?.choice !== "last" || typeof end.jobId !== "string" || f.pushed?.head !== head) return null;
	if ((record.runs ?? []).some((r) => ASKED_ANEW.has(r.cause) && r.outcome !== "policy" && !neverBegan(r) && (r.endedAt ?? 0) > end.at)) return null;
	const round = f.sent.find((s) => s.jobId === end.jobId);
	// Until that round pushed, what stands there is what it was sent for.
	const found = round?.cause === "review" && round.head !== head ? foundAt(record, reviews, round.head) : null;
	if (found === null) return null;
	return [...new Set(found.findings.map(({ line }) => { const chars = [...`Fixed: ${line}`]; return chars.length <= FINISH_LINE_CHARS ? chars.join("") : `${chars.slice(0, FINISH_LINE_CHARS - 1).join("").trimEnd()}…`; }))];
}

/**
 * `consider({ item, record })` does what is left of how the task ends and answers the record as it then stands. `left(seen)` makes the
 * findings issues (found-issues.mjs), `close({ kind, repo, number, pullRequest })` closes both on the forge, `busy(items)` whether a run
 * of any of them waits or runs, `comment(item, text)` posts one, `openTests(item, pr)` the tests a person has still to do there, null where that is not known. Never throws for the forge; `log` gets codes.
 */
export function makeTaskEnds({ store, left, close, busy, comment = async () => {}, openTests = async () => null, now = () => Date.now(), log = () => {} }) {
	return {
		async linesForReview(item, head) {
			const got = await store.read(item);
			if (got.error !== undefined || got.newer || !got.record || taskEndOf(got.record)?.choice !== "last") return null;
			const kept = await store.findingsOf([item]);
			return kept.error !== undefined ? null : lastRoundLines(got.record, kept.findings?.[item], head);
		},
		async consider({ item, record }) {
			const end = record === null ? null : taskEndOf(record);
			if (end === null || TASK_END_ROUNDS.includes(end.choice) || end.done !== undefined || end.refused !== undefined) return record;
			const ref = parseWorkItem(item);
			const repo = followUpsOf(record).made?.repo ?? null;
			if (ref === null || repo === null) return record;
			const { kind, number } = ref;
			const at = now();
			let written = record;
			const note = async (change) => {
				const answer = await store.update(item, (current) => {
					const f = followUpsOf(current);
					// What a person said since stands, and this was about what they said before.
					if (f.end === null || f.end.at !== end.at || f.end.choice !== end.choice) return (written = current);
					return (written = { ...current, followUps: { ...f, end: { ...f.end, ...change } } });
				});
				if (answer !== "ok" && answer !== "unchanged") throw Object.assign(new Error("the work record was not written"), { code: "unwritten" });
			};
			try {
				if (end.choice === "merge") {
					const kept = await store.findingsOf([item]);
					if (kept.error !== undefined) return record;
					const found = foundAt(record, kept.findings?.[item], end.head);
					// Where the list does not answer or is not whole, what the last review itself named is asked for: an issue too many is better than a test nobody hears of.
					const named = (list) => (list ?? []).map((f) => ({ ...f, ...(found.holds?.[f.key] === "security" && { security: true }) }));
					const known = await openTests(item, end.pr);
					const tests = known === null || record.personTests === "lost" ? [...(known ?? []), ...named(found?.yours).filter((y) => !known?.some((t) => t.line === y.line))] : known;
					const runId = found?.runId ?? record.verdicts?.findLast((v) => typeof v?.runId === "string")?.runId ?? null;
					// A security finding stays on the task's page alone: an issue may be read by everyone.
					const findings = [...named(found?.findings), ...tests.map((t) => ({ ...t, test: true }))].filter((f) => f.security !== true).map(({ key, line, test }) => ({ key, line, ...(test && { test }) }));
					if (runId !== null && (found !== null || findings.length > 0)) await left({ item, kind, repo, pullRequest: end.pr, runId, findings });
					await note({ done: at });
				} else {
					if (await busy(new Set([item, workItemOf(kind, repo, { type: "pull_request", number: end.pr })]))) return record;
					// Merged meanwhile: there is nothing to end, and the look says so.
					if (record.pr?.number === end.pr && record.pr.state === "merged") { await note({ done: at }); return written; }
					if (end.said === undefined) {
						await note({ said: at });
						await Promise.resolve(comment({ kind, repo, target: { type: "pull_request", number: end.pr } }, closeComment(number))).catch(() => log("task_end_comment_failed", { forge: kind }));
					}
					await close({ kind, repo, number, pullRequest: end.pr });
					await note({ done: at });
				}
				log("task_ended", { forge: kind, choice: end.choice });
			} catch (error) {
				log("task_end_failed", { forge: kind, choice: end.choice, reason: Number.isSafeInteger(error?.status) ? `status-${error.status}` : typeof error?.code === "string" ? error.code : "error" });
				const no = Number.isSafeInteger(error?.status) && makeRefused(error);
				if (end.choice === "close" && (no || at - end.at >= TASK_END_TRY_MS)) await note({ refused: no ? error.status : 0 }).catch(() => {});
			}
			return written;
		},
	};
}
