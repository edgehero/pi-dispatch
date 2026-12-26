/**
 * How main gets fixed (issue #1581): a task through New task's own machinery, so its issue is made at most once and its job queued exactly
 * once; a next round as one more job of the same automation on the same issue; and, after three rounds, a question on that issue.
 *
 * Every run of it is the label automation's own, with that automation's model, cost cap, secrets and grant. Nothing here has rights of its own.
 */
import { taskAutomationsOf } from "./new-task.mjs";
import { driveRunFields, driveScopeOf, LABEL_EVENT } from "./roadmap-drive-start.mjs";
import { MAIN_ASKS, suspectsOf } from "./main-check.mjs";
import { MAIN_BY, fixWords } from "./main-check-start.mjs";
import { fenceBlock } from "./prompt-fence.mjs";

export const MAIN_ASK_KEY = "main-fails";
/** The merges the question offers to take out, newest first. */
export const MAIN_TAKE_MAX = 3;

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

/** `runsOf(item)` the task's work record's runs, newest first; null where they could not be read. */
export function makeMainFixes({ tasks, entriesNow, projects, readItem, queueFor, enqueue, runsOf = async () => null }) {
	return {
		/** Ask for the task: `{ ask }`, or `{ not }` with why nothing can be asked now. The same words asked twice are one ask. */
		async open(state, entry) {
			const fixer = fixerOf({ state, entry, entries: entriesNow(), projects: projects() });
			if (fixer.not !== undefined) return fixer;
			const { found, project, member } = fixer;
			const got = await tasks.add({ project, member, by: MAIN_BY, mode: "start", first: true, automation: { index: found.index, digest: found.digest, flow: found.flow, labels: found.labels, ...(found.name !== undefined && { name: found.name }) }, options: {}, ...fixWords(state) });
			return got.outcome === "full" ? { not: "too-many" } : { ask: got.outcome === "same" ? got.id : got.ask.id };
		},
		/** Where that ask is: `{ number, jobId }` once the issue is there, `{ over }` where it ended without one, null while it is in hand. */
		async read(id) {
			const ask = await tasks.read(id);
			if (ask === null) return { over: "not-kept" };
			const number = refNumber(ask.ref);
			// The number only once the ask is settled: until then New task's own machinery still queues its job.
			if (["started", "unstarted", "opened"].includes(ask.state) && number !== null) return { number, ...(ask.jobId && { jobId: ask.jobId }), ...(ask.state !== "started" && { over: ask.why ?? ask.state }) };
			return ["refused", "unknown", "expired"].includes(ask.state) ? { over: ask.why ?? ask.state } : null;
		},
		/** How the newest run on the task since `since` ended: `ended`, `waits` for a person, `cancelled` by one, `works` still, or null for none. */
		async lastEnd(state, since) {
			const runs = await runsOf(`${state.kind}:${state.repo}#${state.fix.number}`);
			if (runs === null) return "works";
			const run = runs.filter((r) => Number.isFinite(r.endedAt) && r.endedAt >= since).sort((a, b) => b.endedAt - a.endedAt)[0];
			if (run === undefined) return null;
			return run.final !== true ? "works" : WAITS.has(run.reason) ? "waits" : CANCELLED.has(run.reason) ? "cancelled" : "ended";
		},
		/** One more round on the same issue, first in line: `{ jobId }`, `{ later: true }` to ask again, or `{ not }`. */
		async again(state, entry, { round, words }) {
			const job = await this.jobOf(state, entry, { action: "main-fails", words });
			if (job.not !== undefined) return job;
			const { fields, kind } = job;
			fields.trigger.deliveryId = `main-${state.id}-${state.fix.number}-r${round}`;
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
	"take-closed": (s) => `\`${s.branch}\` does not work, and the pull request that takes your merge out was closed without a merge.`,
});
/** The question where the fix goes no further by itself, `why` one of `MAIN_ASKS`: what still fails, and what a person can choose. */
export function mainAsk(state, why = "rounds") {
	const taken = state.fix.taken ?? [];
	const suspects = suspectsOf(state).filter((m) => m.sha !== null && !taken.includes(m.number)).slice(0, MAIN_TAKE_MAX);
	return {
		key: MAIN_ASK_KEY, cue: "decision", options: "choice",
		text: [
			`${ASK_LEADS[MAIN_ASKS.includes(why) ? why : "rounds"](state)} What ${why === "no-word" ? "did" : "does"} not work:`, "",
			fenceBlock(state.tested.failed.map((line) => `- ${line}`).join("\n")), "",
			"Merges of the same files wait until it works, or until you let them go on. What should happen?",
		].join("\n"),
		choices: [
			...(why === "no-word" ? [{ key: "test-again", label: "Test it again" }] : []),
			...suspects.map((m) => ({ key: `take-${m.number}`, label: `Take #${m.number} out` })),
			{ key: "one-more", label: "Try once more" },
			{ key: "let-go", label: "Let merges go on" },
		],
	};
}

/** `ask(state, entry, why)`: the question on the task, once however often it is asked for. False where it could not be put. */
export const makeMainAsk = ({ fixes, publish, log = () => {} }) => async (state, entry, why) => {
	const job = await fixes.jobOf(state, entry, { action: "main-ask" });
	if (job.not !== undefined) { log("main_ask_failed", { id: state.id, reason: job.not }); return false; }
	return publish({ job: { kind: job.kind, ...job.fields }, runId: state.tested.runId ?? state.fix.jobId ?? `main-${state.id}`, entry: job.entry, main: state.id, ask: mainAsk(state, why) });
};
