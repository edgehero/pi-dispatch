/**
 * How main gets fixed (issue #1581): a task through New task's own machinery, so its issue is made at most once and its job queued exactly
 * once; a next round as one more job of the same automation on the same issue; and, after three rounds, a question on that issue.
 *
 * Every run of it is the label automation's own, with that automation's model, cost cap, secrets and grant. Nothing here has rights of its own.
 */
import { withCameBack } from "./came-back.mjs";
import { taskAutomationsOf } from "./new-task.mjs";
import { driveRunFields, driveScopeOf, LABEL_EVENT } from "./roadmap-drive-start.mjs";
import { MAIN_ASKS, suspectsOf } from "./main-check.mjs";
import { MAIN_BY, fixWords } from "./main-check-start.mjs";
import { fenceBlock } from "./prompt-fence.mjs";
import { isFaultReason } from "./fault-reasons.mjs";
import { neverBegan } from "./setup-reasons.mjs";
import { QUESTION_CHOICES_MAX } from "./question-contract.mjs";
import { questionId } from "./question-record.mjs";
import { workItemOf } from "./work-record.mjs";

export const MAIN_ASK_KEY = "main-fails";

const memberOf = (state) => `${state.kind}:${state.repo}`;
const refNumber = (ref) => { const m = /#([1-9][0-9]*)$/.exec(ref ?? ""); return m === null ? null : Number(m[1]); };

/** The label automation that fixes main and the project the task is in, or `{ not }` with why there is none. */
export function fixerOf({ state, entry, entries, projects }) {
	const member = memberOf(state);
	const project = (projects ?? []).find((p) => (p.members ?? []).some((m) => m.toLowerCase() === member.toLowerCase()));
	if (project === undefined) return { not: "no-project" };
	const own = project.members.find((m) => m.toLowerCase() === member.toLowerCase());
	const found = taskAutomationsOf(entries, own).find((a) => a.labels.includes(entry.run.main.fix));
	if (found === undefined) return { not: "no-automation" };
	return found.not === null ? { project: project.id, member: own, found } : { not: "automation-off" };
}

/** The ends of a run that wait for a person, and those a person made. */
const WAITS = new Set(["awaiting-input", "awaiting-approval"]);
const CANCELLED = new Set(["operator-cancel", "agent-cancel"]);
/** An end that says nothing of the work: something it needed was broken, or it was refused before it began, by a limit for one. */
const isFault = (run) => isFaultReason(run.reason) || neverBegan(run) || (run.outcome === "policy" && run.ran !== true);

/** `runsOf(item)` the task's work record's runs, newest first; null where they could not be read. `triedBefore(member, title)` what was tried where a fix of its own said the same (look-first.mjs), or null. */
export function makeMainFixes({ tasks, entriesNow, projects, readItem, queueFor, enqueue, runsOf = async () => null, triedBefore = async () => null, questionOf = async () => ({ ok: false }), waits = async () => false, busy = async () => false }) {
	const itemOf = (state) => `${state.kind}:${state.repo}#${state.fix.number}`;
	return {
		/** Ask for the task: `{ ask }`, or `{ not }` with why nothing can be asked now. The same words asked twice are one ask. */
		async open(state, entry) {
			const fixer = fixerOf({ state, entry, entries: entriesNow(), projects: projects() });
			if (fixer.not !== undefined) return fixer;
			const { found, project, member } = fixer;
			// Issue #1835: it was fixed before and fails again, so what was changed then goes along. Main's own test is the test it asks for.
			const words = fixWords(state), back = await triedBefore(member, words.title);
			const got = await tasks.add({ project, member, by: MAIN_BY, mode: "start", first: true, automation: { index: found.index, digest: found.digest, flow: found.flow, labels: found.labels, ...(found.name !== undefined && { name: found.name }) }, options: {}, ...words, ...(back !== null && { body: withCameBack(words.body, back, member), back }) });
			return got.outcome === "full" ? { not: "too-many" } : { ask: got.outcome === "same" ? got.id : got.ask.id };
		},
		/** Where that ask is: `{ number, jobId }` once the issue is there, `{ over }` where it ended without one, null while it is in hand. */
		async read(id) {
			const ask = await tasks.read(id);
			// Nobody knows what became of it: it may have been made.
			if (ask === null) return { over: "not-kept", unsure: true };
			const number = refNumber(ask.ref);
			// The number only once the ask is settled: until then New task's own machinery still queues its job.
			if (["started", "unstarted", "opened"].includes(ask.state) && number !== null) return { number, ...(ask.jobId && { jobId: ask.jobId }), ...(ask.state !== "started" && { over: ask.why ?? ask.state }) };
			return ["refused", "unknown", "expired"].includes(ask.state) ? { over: ask.why ?? ask.state, ...(ask.state === "unknown" && { unsure: true }) } : null;
		},
		/** Whether a job of the task or of `pullRequest`, its own, waits or runs, or one of its runs waits for a person's answer. Throws where that could not be read. */
		async atWork(state, pullRequest = null) {
			const { kind, repo, fix: { number } } = state;
			if ((await waits({ kind, repo, number, pullRequest })) !== false) return true;
			return busy(new Set([workItemOf(kind, repo, { type: "issue", number }), pullRequest === null ? null : workItemOf(kind, repo, { type: "pull_request", number: pullRequest })].filter((item) => item !== null)));
		},
		/**
		 * How the newest run on the task since `since` ended, `{ word, reason }`: `ended`, `fault` where it said nothing of the work, `cancelled` by a person,
		 * `closed` where a person closed the task, `open` for one that has no last end (stopped between two tries, or it waited for an answer), `none`, or `unread`.
		 */
		async lastEnd(state, since) {
			const runs = await runsOf(itemOf(state));
			if (runs === null) return { word: "unread" };
			// A review of its change is a run on the task too, and so is an answer that needed no run. Neither says anything of the fix.
			const run = runs.filter((r) => Number.isFinite(r.endedAt) && r.endedAt >= since && r.reviewOf === undefined && r.reason !== "main-answered").sort((a, b) => b.endedAt - a.endedAt)[0];
			if (run === undefined) return { word: "none" };
			const word = CANCELLED.has(run.reason) ? "cancelled" : run.reason === "item-closed" ? "closed" : run.final !== true || WAITS.has(run.reason) ? "open" : isFault(run) ? "fault" : "ended";
			return { word, reason: run.reason ?? null };
		},
		/**
		 * What became of the question about main: `stands` while a person may answer it or its answer is at work, `left` where a person took it back, `closed`
		 * where the task was closed, `gone` where it ended with no answer. `stateOf(jobId)` the queue's. An answer that was done is no question any more.
		 */
		async asked(state, entry, stateOf) {
			const fixer = fixerOf({ state, entry, entries: entriesNow(), projects: projects() });
			// Nobody could be asked now, so there is nothing to say of it.
			if (fixer.not !== undefined) return "stands";
			const { kind, ...scope } = await driveScopeOf({ member: fixer.member, ref: itemOf(state), trigger: fixer.found.entry });
			const got = await questionOf(questionId({ kind, repo: scope.repo, target: { type: "issue", number: state.fix.number }, flow: fixer.found.entry.run.flow, key: MAIN_ASK_KEY }));
			if (got?.ok !== true || got.newer) return "stands";
			const record = got.record ?? null;
			if (record === null) return "gone";
			if (record.state === "open" || record.state === "answered") return "stands";
			if (record.state === "claimed") return (await stateOf(record.answer?.continuation)) === "live" ? "stands" : "gone";
			const cause = record.closed?.cause;
			if (record.state === "closed" && cause !== "gone") return "closed";
			return record.state === "withdrawn" && (cause === "operator" || cause === "cancel") ? "left" : "gone";
		},
		/** When the task was closed, or null where it is open or the forge says no time. Throws where it could not be read. */
		async closedAt(state, entry) {
			const fixer = fixerOf({ state, entry, entries: entriesNow(), projects: projects() });
			if (fixer.not !== undefined) return null;
			const item = await readItem({ ...(await driveScopeOf({ member: fixer.member, ref: itemOf(state), trigger: fixer.found.entry })), target: { type: "issue", number: state.fix.number } });
			return item?.closedAt ?? null;
		},
		/** One more round on the same issue, first in line: `{ jobId }`, `{ later: true }` to ask again, or `{ not }`. */
		async again(state, entry, { round, fault = 0, words }) {
			const job = await this.jobOf(state, entry, { action: "main-fails", words });
			if (job.not !== undefined) return job;
			const { fields, kind } = job;
			fields.trigger.deliveryId = `main-${state.id}-${state.fix.number}-r${round}${fault > 0 ? `-f${fault}` : ""}`;
			const queued = await enqueue(kind, fields, await queueFor(kind, fields), { first: true });
			// The window of the last round's job still stands: nothing was added, and the next look asks again.
			return queued?.deduplicated === true ? { later: true } : { jobId: queued.jobId };
		},
		/** The automation's own label job on the task as it is now, with `words` below the task's own. */
		async jobOf(state, entry, { action, words = null }) {
			const entries = entriesNow();
			const fixer = fixerOf({ state, entry, entries, projects: projects() });
			if (fixer.not !== undefined) return fixer;
			const { found, member } = fixer;
			const number = state.fix.number;
			const scope = await driveScopeOf({ member, ref: `${state.kind}:${state.repo}#${number}`, trigger: found.entry });
			const item = await readItem({ ...scope, target: { type: "issue", number } });
			const { kind, ...where } = scope;
			return {
				kind, entry: found.entry,
				fields: {
					...where,
					target: { type: "issue", number, title: item?.title ?? "", body: [item?.body ?? "", ...(words === null ? [] : ["", words])].join("\n") },
					...driveRunFields(found.entry.run, found.entry.on, scope.repo),
					trigger: { event: LABEL_EVENT[kind], action, sender: {}, matched: { index: found.index, type: "label", label: entry.run.main.fix } },
				},
			};
		},
	};
}

const tries = (n) => `${n} ${n === 1 ? "try" : "tries"}`;
const ASK_LEADS = Object.freeze({
	rounds: (s) => `\`${s.branch}\` still does not work after ${tries(s.fix.round)} to fix it.`,
	"no-word": (s) => `\`${s.branch}\` did not work, a change to fix it is merged, and its test gave no answer. So nobody knows whether it works now.`,
	stopped: (s) => `\`${s.branch}\` does not work, and the work to fix it was stopped.`,
	"not-started": (s) => `\`${s.branch}\` does not work, and no run started to fix it.`,
	refused: (s) => `\`${s.branch}\` does not work, and the merge you chose could not be taken out by itself.`,
	taken: (s) => `\`${s.branch}\` still does not work, though the merge you chose was taken out.`,
	fault: (s) => `\`${s.branch}\` does not work, and each run to fix it was stopped before it could: \`${s.fix.fault?.reason ?? "unknown"}\`.`,
	closed: (s) => `\`${s.branch}\` still does not work, though a merge or a commit closed this task.`,
	"take-closed": (s) => `\`${s.branch}\` does not work, and the pull request that takes your merge out was closed without a merge.`,
});
/** The question where the fix goes no further by itself, `why` one of `MAIN_ASKS`: what still fails, and what a person can choose. */
export function mainAsk(state, why = "rounds") {
	// One whose pull request is there, or was merged with no word from the test, was chosen already.
	const taken = [...(state.fix.taken ?? []), ...(state.fix.takeOut === undefined ? [] : [state.fix.takeOut.number])];
	const suspects = suspectsOf(state).filter((m) => m.sha !== null && !taken.includes(m.number));
	const again = { key: "test-again", label: "Test it again" };
	// A question holds so many choices and no more. The newest merges first; testing once more is offered where the test gave no answer, and wherever there is room.
	const takes = suspects.slice(0, QUESTION_CHOICES_MAX - (why === "no-word" ? 3 : 2));
	return {
		key: MAIN_ASK_KEY, cue: "decision", options: "choice",
		text: [
			`${ASK_LEADS[MAIN_ASKS.includes(why) ? why : "rounds"](state)} What ${why === "no-word" ? "did" : "does"} not work:`, "",
			fenceBlock(state.tested.failed.map((line) => `- ${line}`).join("\n")), "",
			"Merges of the same files wait until it works, or until you let them go on. What should happen?",
		].join("\n"),
		choices: [
			...(why === "no-word" ? [again] : []),
			...takes.map((m) => ({ key: `take-${m.number}`, label: `Take #${m.number} out` })),
			...(why !== "no-word" && takes.length < QUESTION_CHOICES_MAX - 2 ? [again] : []),
			{ key: "one-more", label: "Try once more" },
			{ key: "let-go", label: "Let merges go on" },
		],
	};
}

/** `ask(state, entry, why)`: the question on the task, once however often it is asked for. False where it could not be put. */
export const makeMainAsk = ({ fixes, publish, log = () => {} }) => async (state, entry, why) => {
	const job = await fixes.jobOf(state, entry, { action: "main-ask" });
	if (job.not !== undefined) { log("main_ask_failed", { id: state.id, reason: job.not }); return false; }
	return publish({ job: { kind: job.kind, ...job.fields }, runId: state.tested.runId ?? state.fix.jobId ?? `main-${state.id}`, entry: job.entry, main: state.id, mainSince: state.since, ask: mainAsk(state, why) });
};
