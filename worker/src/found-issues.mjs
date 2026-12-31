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
 * WHAT IS THERE ALREADY GETS NO SECOND ISSUE (issue #1835, look-first.mjs). The look comes after the finding is written as `making`: a review is judged once, so
 * a worker that stops while it looks would else lose the finding, and now the page says that nobody knows. An open issue that surely says the same gets the finding as one comment and is what the task links (`joined`). The same words
 * go on one issue once in 35 days (`store.joinedBefore`), whichever review finds them: a schedule's would else write there every night. It is kept as
 * `unsaid`, that nobody knows whether the comment is there, before the forge is asked, and as said once it answered; one that the forge refused, or was never asked for, opens an issue after all. One that a pull request fixed is back: the new issue names what was tried and asks for a test. What only looks the same, and that nobody could look, stands
 * in the new issue's own text.
 *
 * NEVER A SECURITY FINDING. An issue may be read by everyone. The review's tool has a word for those, which holds the change back and
 * keeps them on the task's page, for operators.
 */
import { CAME_BACK_DONE, withCameBack } from "./came-back.mjs";
import { FOUND_MAX, finishJudged } from "./finish-line.mjs";
import { lookedText } from "./look-first.mjs";
import { fenceBlock } from "./prompt-fence.mjs";
import { makeRefused, newItemRef } from "./roadmap-asks.mjs";
import { asWritten } from "./triggers.mjs";
import { repositoryOfItem, reviewedItemOf } from "./work-record.mjs";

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

/** The comment on an issue that says the same already, in place of a second one. */
export function joinedBody({ line, task, change }) {
	return [`The review of ${change} found this too${task === null ? "" : `, while pi worked on ${task}`}:`, "", fenceBlock(line), "", "Added by pi-dispatch, which opened no second issue for it."].join("\n");
}
/** `body` with what the look before it found: what was tried where it is back, and what a person should compare. */
function bodyWith(body, { back, ...looked }, member) {
	const said = lookedText(looked);
	const own = said === null ? body : `${body}\n\n${said}`;
	return back === null ? own : withCameBack(`${own}\n\n## Done when\n\n- ${CAME_BACK_DONE}`, back, member);
}
/**
 * `starts` below: whether a comment with those words may start something. Any phrase of any automation counts, also of one that is off or listens to another forge: a script on
 * a machine hears a forge's comments too (`on.forge`), beside the one automation a forge has for them. A file that cannot be read says nothing of its phrases: then they may.
 */
export const makeWordsStart = (readTriggers) => (_member, text) => {
	try {
		return readTriggers().map(asWritten).some((entry) => entry?.on?.type === "comment" && typeof entry.on.phrase === "string" && text.includes(entry.on.phrase));
	} catch {
		return true;
	}
};
const NOT_LOOKED = Object.freeze({ to: null, back: null, like: [], blind: false });

/**
 * What a review found that becomes issues: `after(seen)`, `seen` what the review's `onJudged` hands over, for what is beside the finish
 * line it judged by; and `left(seen)` for what it left open on a change a person merges as it is. `after` never throws, `left` where
 * the task's own list could not be written; `log` gets codes and numbers. `store` is the work store. `look(member, { title, not })` is look-first.mjs', `addComment(scope, number, text)`
 * `makeItemComment`'s, `cameBack` `makeCameBack`'s, and `starts(member, text)` whether a comment with those words would start a run there: with a person's own token as
 * pi-dispatch's credential it counts as theirs, and nobody asked for one.
 */
export function makeFoundIssues({ store, makeItem, look = async () => NOT_LOOKED, addComment = null, starts = () => false, cameBack = null, now = () => Date.now(), log = () => {} }) {
	const write = async (item, change) => {
		const got = await store.changeFinish(item, change);
		if (got?.error !== undefined) throw Object.assign(new Error("the finish line was not written"), { code: got.error });
		return got;
	};
	/** How the one finding this call wrote as `making` stands now, in place of what it said before. */
	const settle = (item, entry, state) => write(item, (current) => (current === null ? current : { ...current, found: current.found.map((f) => (f.key === entry.key && f.runId === entry.runId ? { ...entry, ...state } : f)) }));

	/** Writes one finding on its task as `making`, before anything is asked of a forge: `{ entry, under }`, `under` the item it is kept under, or null where the task has it or takes no more. */
	async function take({ item, finding, runId }) {
		const entry = { key: finding.key, line: finding.line, runId, at: now(), state: "making" };
		// A person's test is the same by its line alone: a reviewer may use one key for two of them (issue #1573).
		const takes = (list) => list.length < FOUND_MAX && !list.some((f) => (finding.test === true ? f.line === entry.line : f.key === entry.key));
		let mine = false;
		const { item: under = item } = await write(item, (current) => {
			// A task with no finish line keeps them beside an empty one, which anyone who may write it still may.
			const has = current ?? { lines: [], by: "pi", at: entry.at, found: [] };
			mine = takes(has.found);
			for (let n = 2; mine && has.found.some((f) => f.key === entry.key); n++) entry.key = `${finding.key.slice(0, KEY_ROOM)}-${n}`;
			return mine ? { ...has, found: [...has.found, entry] } : current;
		});
		return mine ? { entry, under } : null;
	}

	async function one({ item, finding, taken, subject, pullRequest, body = foundBody }) {
		if (taken === null) return "had";
		const { entry, under } = taken;
		const member = `${subject.kind ?? "github"}:${subject.repo}`;
		// GitLab and Azure DevOps count their merge requests apart from their issues: there #140 is another thing than !140.
		const apart = subject.kind === "gitlab" || subject.kind === "azure";
		const change = `${apart ? "!" : "#"}${pullRequest}`;
		// The issue its pull request was joined to, where the run started on the pull request.
		const own = /[#!][1-9][0-9]*$/.exec(repositoryOfItem(under) === repositoryOfItem(item) ? under : item)?.[0] ?? null;
		const task = own === change ? null : own;
		const title = foundTitle(finding.line);
		// Never the task it was found on, whose words it may well have: there it would be lost among the rest.
		let looked = await look(member, { title, not: [...new Set([item, under, ...(apart ? [] : [`${member}#${pullRequest}`])])] });
		if (looked.to !== null) {
			const { ref, number, scope } = looked.to;
			const at = ref.toLowerCase();
			const joined = { state: "made", ref, joined: true };
			const text = joinedBody({ line: finding.line, task, change });
			// `asked` once the forge was asked to write the comment, `said` once it did.
			let asked = false;
			let said = false;
			try {
				// This task said it there under another key, or opened that issue itself, or another review said it there: nothing new to say, and no more is known of it than then.
				const here = (await write(item, (current) => current)).finish?.found.find((f) => f.ref?.toLowerCase() === at);
				const before = here !== undefined ? (here.unsaid === true ? "unknown" : "said") : await store.joinedBefore(at, title);
				if (before === null) {
					if (starts(member, text)) throw new Error("the words would start a run");
					await settle(item, entry, { ...joined, unsaid: true });
					asked = true;
					await addComment(scope, number, text);
					said = true;
					await Promise.resolve(store.noteJoined(at, title, "said")).catch(() => {});
				}
				await settle(item, entry, { ...joined, ...(before === "unknown" && { unsaid: true }) });
				return before === "unknown" ? "unsaid" : "joined";
			} catch (error) {
				if (said) return "joined";
				if (asked && !makeRefused(error)) {
					await Promise.resolve(store.noteJoined(at, title, "unknown")).catch(() => {});
					return "unsaid";
				}
				// No comment is there: the forge refused it, or it was never asked.
				await settle(item, entry, {});
				looked = { ...looked, to: null, like: [ref] };
			}
		}
		try {
			const made = await makeItem(member, { title, body: bodyWith(body({ line: finding.line, task, change }), looked, member) });
			const ref = newItemRef(member, made?.number);
			await settle(item, entry, ref === null ? { state: "unknown" } : { state: "made", ref });
			if (ref === null) return "unknown";
			// So that the next look knows it before any forge's search does. Never what the finding waits for.
			await Promise.resolve(store.noteTitle?.(ref.toLowerCase(), title)).catch(() => {});
			if (looked.back !== null && cameBack !== null) await cameBack.note(ref.toLowerCase(), looked.back);
			return "made";
		} catch (error) {
			const state = makeRefused(error) ? "refused" : "unknown";
			await settle(item, entry, { state, ...(Number.isSafeInteger(error?.status) ? { status: error.status } : {}) });
			return state;
		}
	}

	/**
	 * One after the other, in the review's order: a forge that refuses the first has said what it says to the rest too. `once` is a list that nobody hands over again: all of it is
	 * written down before the first is asked for, so a worker that stops leaves none of it unsaid. One that is handed over again takes up there what was not written yet.
	 */
	async function each(seen, findings, { once = false } = {}) {
		const counts = {};
		const all = [];
		if (once) for (const finding of findings) all.push(await take({ ...seen, finding }));
		for (const [i, finding] of findings.entries()) {
			const outcome = await one({ ...seen, finding, taken: once ? all[i] : await take({ ...seen, finding }) });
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
				await each({ item, runId, subject, pullRequest }, judged.outside, { once: true });
			} catch (error) {
				log("review_found_unwritten", { reason: typeof error?.code === "string" ? error.code : "error" });
			}
		},
	};
}
