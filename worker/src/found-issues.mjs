/**
 * What a review found beside a task's finish line, each made an issue of its own (issue #1568, REQ-FINISH-LINE). It cannot hold the
 * task back, and it is not lost: a person reads it on the forge, among the rest of the work, and the task's page links it.
 *
 * AT MOST ONE ISSUE A FINDING. The finding is written on the task's finish line as `making`, in one compare and set, before the forge
 * is asked once. An answer that says the forge refused it is kept as that; one that does not say (a timeout, a server error, no
 * number, a worker that stopped) is kept as not known, and nobody asks the forge again whether it would make the same issue: a person
 * looks. A finding by a key the task has is that finding, and the review is told which are issues already.
 *
 * WHAT IS WRITTEN is the finding's own line as the title, scrubbed as it is for the task's page, and below it, in pi-dispatch's words,
 * where it was found. The line stands in the body fenced, so nothing in it calls a person or closes an issue. No label: a label is what
 * starts an automation, and one that opens at an issue passes over what this account opened (the receiver's self rule).
 *
 * NEVER A SECURITY FINDING. An issue may be read by everyone. The review's tool has a word for those, which holds the change back and
 * keeps them on the task's page, for operators.
 */
import { FOUND_MAX, finishJudged } from "./finish-line.mjs";
import { fenceBlock } from "./prompt-fence.mjs";
import { makeRefused, newItemRef } from "./roadmap-asks.mjs";
import { reviewedItemOf } from "./work-record.mjs";

const TITLE_CHARS = 120;
/** What a key keeps of 40 characters where a number follows it. */
const KEY_ROOM = 36;
/** The finding's line as a title: cut at a word, without the full stop a sentence ends on. */
export function foundTitle(line) {
	const chars = [...line.replace(/[.\s]+$/u, "")];
	if (chars.length <= TITLE_CHARS) return chars.join("");
	const cut = chars.slice(0, TITLE_CHARS - 1).join("");
	return `${cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut}…`;
}

/** The issue's text. `task` and `change` are references on the same forge, as the forge itself links them; `task` is null for a change no task led to. */
export function foundBody({ line, task, change }) {
	return [
		task === null ? `The review of ${change} found this. It is beside what that change is done by, so it does not hold it back.` : `The review of ${change} found this while pi worked on ${task}. It is beside what that task is done by, so it does not hold it back.`,
		"",
		fenceBlock(line),
		"",
		"Opened by pi-dispatch from the review's own words.",
	].join("\n");
}

/** The same for what a review left open on a change that a person merges as it is (issue #1568, task-end.mjs). */
export function leftBody({ line, task, change }) {
	return [
		task === null ? `The review of ${change} found this, and a person chose to merge that change as it is.` : `The review of ${change} found this while pi worked on ${task}, and a person chose to merge that change as it is.`,
		"",
		fenceBlock(line),
		"",
		"Opened by pi-dispatch from the review's own words.",
	].join("\n");
}

/**
 * What a review found that becomes issues: `after(seen)`, `seen` what the review's `onJudged` hands over, for what is beside the finish
 * line it judged by; and `left(seen)` for what it left open on a change a person merges as it is. `after` never throws, `left` where
 * the task's own list could not be written; `log` gets codes and numbers.
 */
export function makeFoundIssues({ store, makeItem, now = () => Date.now(), log = () => {} }) {
	const write = async (item, change) => {
		const got = await store.changeFinish(item, change);
		if (got?.error !== undefined) throw Object.assign(new Error("the finish line was not written"), { code: got.error });
		return got.finish;
	};
	const settle = (item, key, state) => write(item, (current) => (current === null ? current : { ...current, found: current.found.map((f) => (f.key === key && f.state === "making" ? { ...f, ...state } : f)) }));

	async function one({ item, finding, runId, subject, pullRequest, body = foundBody }) {
		const entry = { key: finding.key, line: finding.line, runId, at: now(), state: "making" };
		let mine = false;
		await write(item, (current) => {
			// A task with no finish line keeps them beside an empty one, which anyone who may write it still may.
			const kept = current ?? { lines: [], by: "pi", at: entry.at, found: [] };
			// A person's test is the same by its line alone: a reviewer may use one key for two of them (issue #1573).
			const had = kept.found.some((f) => (finding.test === true ? f.line === entry.line : f.key === entry.key));
			for (let n = 2; !had && kept.found.some((f) => f.key === entry.key); n++) entry.key = `${finding.key.slice(0, KEY_ROOM)}-${n}`;
			mine = kept.found.length < FOUND_MAX && !had;
			return mine ? { ...kept, found: [...kept.found, entry] } : current;
		});
		if (!mine) return "had";
		const member = `${subject.kind ?? "github"}:${subject.repo}`;
		const change = `${subject.kind === "gitlab" || subject.kind === "azure" ? "!" : "#"}${pullRequest}`;
		const task = /[#!][1-9][0-9]*$/.exec(item)?.[0] ?? null;
		try {
			const made = await makeItem(member, { title: foundTitle(finding.line), body: body({ line: finding.line, task: task === change ? null : task, change }) });
			const ref = newItemRef(member, made?.number);
			await settle(item, entry.key, ref === null ? { state: "unknown" } : { state: "made", ref });
			return ref === null ? "unknown" : "made";
		} catch (error) {
			const state = makeRefused(error) ? "refused" : "unknown";
			await settle(item, entry.key, { state, ...(Number.isSafeInteger(error?.status) ? { status: error.status } : {}) });
			return state;
		}
	}

	/** One after the other, in the review's order: a forge that refuses the first has said what it says to the rest too. */
	async function each(seen, findings) {
		const counts = {};
		for (const finding of findings) {
			const outcome = await one({ ...seen, finding });
			counts[outcome] = (counts[outcome] ?? 0) + 1;
		}
		if (findings.length > 0) log("review_found_issues", counts);
	}

	return {
		left: ({ item, kind, repo, pullRequest, runId, findings }) => each({ item, runId, subject: { kind, repo }, pullRequest, body: leftBody }, findings),
		async after({ subject, head, pullRequest, verdict, runId, at, judged }) {
			const item = reviewedItemOf(subject, pullRequest);
			if (item === null || !judged || verdict === null) return;
			try {
				// Issue #1699: and the lines a review with as many findings as it may have neither named nor proved.
				const open = [...Object.values(judged.holds).map(Number).filter(Number.isSafeInteger), ...(judged.bare ?? [])];
				await write(item, (current) => finishJudged(current, { digest: judged.digest, judged: { runId, head, verdict, at, open, ...(judged.proof !== undefined && { proof: judged.proof }) }, same: judged.same ?? null }));
				await each({ item, runId, subject, pullRequest }, judged.outside);
			} catch (error) {
				log("review_found_unwritten", { reason: typeof error?.code === "string" ? error.code : "error" });
			}
		},
	};
}
