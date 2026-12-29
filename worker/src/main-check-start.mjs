/**
 * The worker's look at the default branch (issue #1581, `REQ-MAIN-AFTER-MERGE`), once a minute for each After a merge automation, one worker
 * at a time. It needs no webhook and sees a merge whoever made it. A look does, in this order: what became of the test that runs, whether
 * the branch moved, the next test, the task that fixes main, the merges that wait, and the word on open pull requests. Each step reads the
 * state again and leaves it whole, so a worker that stops between two leaves the rest to the next look.
 *
 * NOTHING HERE MERGES. It holds a merge grant back, opens a task, asks a person, and pushes a branch a person may merge.
 */
import { AFTER_MERGE_TYPE } from "./triggers.mjs";
import { leftBehind } from "./bullmq-internals.mjs";
import { issueBranch } from "./branch.mjs";
import { MAIN_FAILED_MAX, MAIN_TRIES_MAX, asksPerson, branchMoved, freshMain, holdsBack, inTested, mergesGo, resultOf, roundUsed, suspectsOf, testAsked, testBegan, testDue, testEnded, testQueued, touchesMain } from "./main-check.mjs";
import { isFixable } from "./follow-up.mjs";
import { CLOSE_GITHUB_PERMISSIONS } from "./new-task-forges.mjs";
import { STATUS_GITHUB_PERMISSIONS, TAKE_OUT_GITHUB_PERMISSIONS, taskGone } from "./main-check-forges.mjs";
import { cronForgeRunData } from "./schedules.mjs";
import { fenceBlock } from "./prompt-fence.mjs";

export const MAIN_LOOK_MS = 60_000;
/** A merge that waits and has not looked for this long is no longer waiting: its look was lost. */
export const HELD_LOST_MS = 20 * 60_000;
/** How long the checks of a commit are waited for before main counts as not tested. */
export const MAIN_CHECKS_WAIT_MS = 2 * 3_600_000;
/** After this many looks that could not read what changed, the change counts as touching every file. */
export const MAIN_UNREAD_LOOKS = 10;
/** How long a merge may be in before a look that does not know it asks for a test of it. */
export const MAIN_SETTLE_MS = 5 * 60_000;
/**
 * The fix's last job is gone: how long its record, or the job an answer starts, may take to be there before the round counts as over, and how
 * long before a job that left no end of its own counts as stopped. Then how long before a task that was not made is asked for again.
 */
export const MAIN_FIX_SETTLE_MS = 2 * 60_000;
export const MAIN_FIX_LOST_MS = 30 * 60_000;
export const MAIN_REOPEN_MS = 60 * 60_000;
/** After so many tasks that may have been made, because the forge never answered, it is asked once a day. Such a one has no label and no run. */
export const MAIN_UNSURE_MAX = 3;
export const MAIN_UNSURE_MS = 24 * 60 * 60_000;
/** How far apart a merge and the close of the task may be for the merge to have closed it. */
export const MAIN_CLOSED_WITH_MS = 2 * 60_000;
/** A round that a fault, or a limit, stopped is no try: how long before its job is queued once more, and how often before a person is asked. */
export const MAIN_FAULT_MS = 60 * 60_000;
export const MAIN_FAULTS_MAX = 3;
export const MAIN_BY = "pi-dispatch";
/** The answers to the question about main that this file does by itself, with no run: a change taken out, merges that go on, main tested again. */
const TAKES_OUT = /^take-\d+$/;
const doneHere = (choice) => TAKES_OUT.test(choice ?? "") || choice === "let-go" || choice === "test-again";

const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
const short = (sha) => sha.slice(0, 7);
const without = (object, ...keys) => Object.fromEntries(Object.entries(object).filter(([key]) => !keys.includes(key)));
const cut = (line, max) => { const chars = [...line]; return chars.length <= max ? line : `${chars.slice(0, max - 1).join("").trimEnd()}…`; };

/** A check's name as the state keeps it. */
const checkLine = (name) => cut(String(name).replace(/\s+/gu, " ").trim(), 200);

/** The After a merge automations of the file as it is, each with its index; one that is off is none. */
export const mainEntriesOf = (entries) => entries.flatMap((entry, index) => (entry?.on?.type === AFTER_MERGE_TYPE ? [{ entry, index }] : []));

const failedBlock = (failed) => fenceBlock(failed.map((line) => `- ${line}`).join("\n"));
/** The words of the task that fixes main, which a person and pi both read. No closing word and nobody called by name. */
export function fixWords(state) {
	const first = state.tested.failed[0];
	const from = suspectsOf(state);
	return {
		title: cut(`${state.branch} does not work: ${first}`, 200),
		body: [
			`The test after a merge failed on \`${state.branch}\` at ${state.tested.sha}. What does not work:`, "", failedBlock(state.tested.failed), "",
			...(from.length > 0 ? [`Merged since it last worked: ${from.slice(0, 10).map((m) => `#${m.number}`).join(", ")}.`, ""] : []),
			`Fix it on \`${state.branch}\` as it is now. While it does not work, merges of the same files wait.`,
		].join("\n"),
	};
}
/** The pull request that takes `merge` out, for a person to merge. */
export const takeOutWords = (state, merge) => ({
	title: `Take #${merge.number} out of ${state.branch}`,
	body: [`\`${state.branch}\` does not work since #${merge.number} was merged, and it was not fixed in ${state.fix.round} ${state.fix.round === 1 ? "try" : "tries"}. A person asked to take that change out.`, "", "This puts its files back as they were before it, and changes nothing else. Merge it to undo the change."].join("\n"),
});
/** What the task hears once main works, and what became of a merge a person asked to take out. The words are known again in own-comments.mjs. */
export const worksWords = (state) => `The test after a merge passed: \`${state.branch}\` works again, at ${state.tested.sha}, so pi-dispatch closes this task.`;
export const takenOutWords = (merge, done) => (done.refused === undefined
	? `pi-dispatch opened #${done.pullRequest}, which takes #${merge.number} out again. Merge it to undo that change.`
	: `pi-dispatch could not take #${merge.number} out by itself: ${done.refused === "changed-since" ? "its files changed again since" : "it was merged as more than one commit, or what it changed could not be read"}. Undo it by hand, or choose something else: it asks once more.`);
/** What still fails, in the test's own words, so nothing here calls it pi-dispatch's. */
const stillWords = (state) => [`The test failed again, on \`${state.branch}\` at ${state.tested.sha}. What does not work now:`, "", failedBlock(state.tested.failed)].join("\n");

/** What the queues say of a test's job: `live`, `ended`, `cancelled` by a person, or `missing`. One that a fault stopped goes back in line in a moment (`owes`, issue #1580), so it is live. */
export const makeTestState = ({ queues, owes }) => async (jobId) => {
	for (const queue of await queues()) {
		const job = await queue.getJob(jobId);
		if (!job || leftBehind(job)) continue;
		if (!["completed", "failed"].includes(await job.getState()) || (await owes(jobId))) return "live";
		return ["operator-cancel", "agent-cancel"].includes(job.returnvalue?.reason) ? "cancelled" : "ended";
	}
	return "missing";
};

/**
 * `entriesNow()` the triggers file's entries as loaded; `forges[kind]` `{ reads(repo), read }`, the merge gate's reads; `forge` this feature's
 * own calls (main-check-forges.mjs); `write(kind, repo, permissions)` a request that writes; `queue` `{ add(data, jobId), stateOf(jobId), wake(jobId) }`, `stateOf` answering `live`, `ended`, `cancelled` or `missing`;
 * `fixes` and `askPerson(state, entry, why)` main-check-fix.mjs'; `tokenOf(kind, repo)` and
 * `remoteUrlOf(kind, repo)` for the branch that takes a merge out. `parts` `makePartTests` (issue #1668), told what each test said of the project's parts.
 */
export function makeMainChecks({ entriesNow, store, forges, forge, write, queue, fixes, askPerson, takeOut = null, onTakenOut = () => {}, parts = null, now = Date.now, log = () => {} }) {
	const nowEntries = () => mainEntriesOf(entriesNow());
	const byId = (id) => nowEntries().find(({ entry }) => entry.on.id === id) ?? null;
	/** The state of `entry` as it stands: one that was of another repository or branch host starts again. */
	const own = (state, { on, run }) => (state !== null && state.kind === run.kind && same(state.repo, run.repository) ? state : freshMain({ id: on.id, kind: run.kind, repo: run.repository }));
	const change = (entry, step) => store.update(entry.on.id, (state) => { const mine = own(state, entry); const next = step(mine); return next === mine && state !== null ? state : next; });

	/** What became of the test in line: started again where its job was never added, and over where the queue says it ended with no word. */
	async function settleTest(entry, state) {
		if (state.run === null) return state;
		const stands = await queue.stateOf(state.run.jobId);
		if (stands === "missing" && state.run.began !== true && state.run.added !== true) return addTest(entry, state);
		if (stands === "live") return state;
		// Taken out of line, or stopped at work, is a person's word: it is not started again by itself.
		const stopped = stands === "cancelled" || (stands === "missing" && state.run.began !== true);
		return change(entry, (s) => testEnded(s, { jobId: state.run.jobId, said: null, at: now(), again: !stopped }));
	}
	/** The job of the test in line, and the note that it was added: gone after that, it was taken out. */
	async function addTest(entry, state) {
		const { jobId, sha } = state.run;
		await queue.add(jobOf(entry, sha), jobId);
		return change(entry, (s) => (s.run?.jobId === jobId ? { ...s, run: { ...s.run, added: true } } : s));
	}

	const jobOf = (entry, head) => ({ ...cronForgeRunData(entry.run), trigger: { id: entry.on.id }, mainCheck: { head } });

	/** Whether the branch moved, and what came in. A read that failed leaves everything as it was. */
	async function lookAtBranch(entry, state) {
		const { read, reads } = forges[entry.run.kind];
		const repo = entry.run.repository;
		const { request, token } = await reads(repo);
		const branch = await read.defaultBranchOf({ request, repo });
		const tip = branch === null ? null : await read.branchTipOf({ request, repo, branch });
		if (branch === null || tip === null) return { state, request };
		if (state.seen === null || state.branch !== branch) return { request, state: await change(entry, (s) => branchMoved(s, { branch, tip, at: now(), files: null, paths: entry.on.paths })) };
		if (state.seen.sha === tip) return { state, request };
		let files = null;
		let unread = false;
		try { files = (await read.readChangeSet({ repo, base: state.seen.sha, head: tip, token })).changes.flatMap((c) => [c.path, c.from].filter((p) => typeof p === "string")); }
		catch (error) { unread = true; log("main_change_unread", { id: entry.on.id, code: error?.code ?? "error" }); }
		// A little earlier than the last look: a forge's clock is not this worker's.
		const list = await forge.mergedSince({ kind: entry.run.kind, request, repo, branch, since: state.seen.at - 2 * 60_000 });
		// A history that was written over never becomes readable, and its change counts as touching everything.
		if ((unread || list === null) && (state.unread ?? 0) + 1 < MAIN_UNREAD_LOOKS) return { request, state: await change(entry, (s) => ({ ...s, unread: (s.unread ?? 0) + 1 })) };
		const known = new Set(state.merges.map((m) => m.number));
		const merges = [];
		for (const { changedFiles, ...m } of list ?? []) {
			if (known.has(m.number)) continue;
			const got = await read.pullRequestPathsOf({ request, repo, number: m.number, changedFiles }).catch(() => null);
			merges.push({ ...m, files: got?.whole === true ? got.paths : null });
		}
		const { unread: _unread, ...clean } = state;
		return { request, state: await change(entry, (s) => (s.seen?.sha === clean.seen.sha ? branchMoved((({ unread: _u, ...rest }) => rest)(s), { branch, tip, at: now(), files, merges, paths: entry.on.paths }) : s)) };
	}

	/** Start the next test, or read the checks of the newest commit where they are the proof. */
	async function test(entry, state, request) {
		const at = now();
		// Checks may be run again on the same commit, or pass on a later one that touched no named file, so while they fail they are read again.
		const again = entry.run.main.proof === "checks" && state.word === "fails" && state.want === null && state.run === null && state.seen !== null;
		const sha = again ? state.seen.sha : testDue(state, at);
		if (sha === null) return state;
		if (entry.run.main.proof === "checks") {
			const { state: said, names = [], failing = [], unproved = [], good = [], waiting = [] } = await forges[entry.run.kind].read.checkCountsOf({ request, repo: entry.run.repository, sha });
			// Checks that were cancelled, or that wait for a person, say nothing of main; and skipped ones prove nothing.
			const word = said === "failed" ? (isFixable(failing) ? "failed" : null) : said === "passed" && names.some((name) => !unproved.includes(name)) ? "passed" : null;
			/** What each part's own check says. Beside a failure only the names that did pass are good: one that still runs, or was skipped, is no pass. */
			const tellParts = (passed, suspects, fix) => parts?.checked({ kind: entry.run.kind, repo: entry.run.repository, automation: entry.on.id, sha, passed, failed: failing.filter((f) => isFixable([f])).map((f) => f.name), waiting, suspects, fix, at, seenAt: state.seen.at });
			// Main goes on failing, and a part's own check may have ended since: what it says is told once (`withPartFact`).
			if (again && word === "failed") await tellParts(good, sha === state.tested.sha ? suspectsOf(state) : [], null);
			if (again && word !== "passed") return state;
			// Of a later commit, whose checks may be fewer, only the ones that failed say that main works again.
			const proves = new Set(names.filter((name) => !unproved.includes(name)).map(checkLine));
			if (again && sha !== state.tested.sha && (state.tested.more === true || !state.tested.failed.every((line) => proves.has(line)))) {
				// Main is not known to work, and a part whose own check passed there does.
				await tellParts(names.filter((name) => !unproved.includes(name)), [], null);
				return state;
			}
			const waited = again ? 0 : at - state.want.at;
			// A pass counts when a second look sees the same checks passed: a job that waits on another may not have reported yet.
			const seen = names.join("\n");
			if (word === "passed" && state.checksSeen !== `${sha}\n${seen}`) return change(entry, (s) => ({ ...s, checksSeen: `${sha}\n${seen}` }));
			const covers = state.merges.filter((m) => m.test === "waiting").map((m) => m.number);
			const all = [...new Set(failing.filter((f) => isFixable([f])).map((f) => checkLine(f.name)))].filter((n) => n !== "");
			const failed = all.slice(0, MAIN_FAILED_MAX);
			if (word === "passed" || word === "failed") {
				const said = { result: word, what: failed };
				const suspects = word === "failed" ? suspectsOf(resultOf(state, { sha, covers, said, at })) : [];
				await tellParts(word === "passed" ? names.filter((name) => !unproved.includes(name)) : good, suspects, word === "passed" ? state.fix : null);
			}
			if (word === "passed" || word === "failed") return change(entry, (s) => ((!again && s.want === null) || s.seen.sha !== sha ? s : resultOf({ ...s, want: null }, { sha, covers, said: { result: word, what: word === "failed" ? (failed.length > 0 ? failed : ["a check failed"]) : [], ...(word === "failed" && all.length > failed.length && { more: true }) }, at })));
			// No checks, checks nobody may read, or checks that never end: not tested, never works.
			return waited > MAIN_CHECKS_WAIT_MS ? change(entry, (s) => ({ ...s, want: null, tries: MAIN_TRIES_MAX })) : state;
		}
		const jobId = `main-${entry.on.id}-${short(sha)}-${at.toString(36)}`;
		// Said before the job is added: a worker that stops in between leaves a test the next look adds.
		const next = await change(entry, (s) => (testDue(s, at) === sha ? testQueued(s, { jobId, sha, at }) : s));
		return next.run?.jobId === jobId ? addTest(entry, next) : next;
	}

	const taskOf = async (entry, number) => ({ kind: entry.run.kind, request: await write(entry.run.kind, entry.run.repository, CLOSE_GITHUB_PERMISSIONS), repo: entry.run.repository, number });
	/** Words on the task, once: what a person reads there is on the page and in the next round's job too, so a comment that failed is not sent again. */
	async function tellTask(entry, number, body) {
		try { await forge.commentOnTask({ ...(await taskOf(entry, number)), body }); }
		catch (error) { log("main_comment_failed", { id: entry.on.id, code: error?.status ?? error?.code ?? "error" }); }
	}

	/** Main works: its task is closed, then forgotten. */
	async function close(entry, state) {
		const { fix } = state;
		if (fix === null) return state;
		// A task still being opened is waited for, so that it is closed too and not left behind.
		const ask = Number.isSafeInteger(fix.number) || fix.ask === undefined || fix.why !== undefined ? null : await fixes.read(fix.ask);
		const number = fix.number ?? ask?.number;
		if (!Number.isSafeInteger(number)) return fix.ask !== undefined && fix.why === undefined && ask === null ? state : change(entry, (s) => ({ ...s, fix: null }));
		await parts?.mends({ kind: entry.run.kind, repo: entry.run.repository, number });
		// Closed before it is forgotten: a call that failed is made again at the next look, and closing twice is closing once.
		let gone = false;
		try { await forge.setTaskOpen({ ...(await taskOf(entry, number)), open: false }); }
		catch (error) { if (!taskGone(error)) throw error; gone = true; }
		const next = await change(entry, (s) => ({ ...s, fix: null }));
		if (!gone) await tellTask(entry, number, worksWords(state));
		return next;
	}

	/**
	 * What the fix, or the pull request that takes a merge out, came to: the next state of the fix, or null while it is at work, waits for
	 * somebody, or waits for its test. Nothing is read again of a question that stands.
	 */
	async function cameTo(entry, state, pr) {
		const { fix } = state;
		const at = now();
		const taking = fix.takeOut?.pullRequest !== undefined;
		// A person asked for this test: until it is over nothing follows, and one that did not pass brings their question back. It uses no round.
		if (fix.retest !== undefined) return state.want !== null || state.run !== null ? null : asksPerson(without(fix, "retest"), fix.retest);
		if (pr !== null) {
			// One that could not be read says nothing, and one that is open is somebody's to merge, whatever became of it before.
			if (pr.unread || pr.ambiguous) return null;
			if (pr.state === "open") return pr.number === fix.judged ? without(fix, "judged") : null;
		}
		const settled = pr !== null && pr.number === fix.judged && !(pr.mergedAt > fix.at);
		if (pr !== null && !settled) {
			if (pr.state === "merged") {
				if (inTested(state, pr.number, pr.mergedAt)) return taking ? asksPerson(tookOut(fix), "taken") : roundUsed(fix, { at, number: pr.number, tested: state.tested });
				// Its test is in line, at work or owed; or this look has not seen the merge yet.
				if (state.want !== null || state.run !== null || at - pr.mergedAt < MAIN_SETTLE_MS) return null;
				if (state.tries >= MAIN_TRIES_MAX || fix.testFor === pr.number) return asksPerson(fix, "no-word");
				// It touched no file the automation names, so nothing tested it.
				return { ...fix, testFor: pr.number };
			}
			// Closed without a merge: somebody did not want it, so nobody tries again without being told to.
			return taking ? asksPerson(tookOut(fix), "take-closed") : asksPerson({ ...fix, judged: pr.number }, "stopped");
		}
		if (taking) return null;
		if (fix.why !== undefined) return asksPerson(fix, "not-started");
		// A job of the task that waits or runs, whoever started it, or a question on it: its round is not over.
		if ((fix.jobId !== undefined && (await queue.stateOf(fix.jobId)) === "live") || (await fixes.atWork(state, pr?.number ?? null))) return fix.gone === undefined ? null : without(fix, "gone");
		const end = await fixes.lastEnd(state, fix.at);
		if (end.word === "unread") return null;
		if (end.word === "cancelled") return asksPerson(fix, "stopped");
		if (end.word === "closed") return closedNow(entry, state);
		// Its record is written a moment after the job ended, and a job may be gone with none.
		const job = fix.jobId ?? null;
		if (fix.gone?.job !== job) return { ...fix, gone: { job, at } };
		const gone = at - fix.gone.at;
		if (end.word === "fault") {
			const n = (fix.fault?.n ?? 0) + 1;
			if (n >= MAIN_FAULTS_MAX) return asksPerson({ ...fix, fault: { n, reason: end.reason } }, "fault");
			return gone < MAIN_FAULT_MS ? null : { ...fix, due: fix.round, at, fault: { n, reason: end.reason } };
		}
		if (end.word === "ended") return gone < MAIN_FIX_SETTLE_MS ? null : roundUsed(fix, { at });
		// Stopped between two tries, taken out of line, or its question ended with no answer.
		return gone < MAIN_FIX_LOST_MS ? null : asksPerson(fix, "stopped");
	}
	const tookOut = ({ takeOut, ...fix }) => (takeOut === undefined ? fix : { ...fix, taken: [...(fix.taken ?? []), takeOut.number] });
	/** The task was closed: by a person, who knows, so nothing opens it again; or by a merge that names it, which `byMerge` tells apart. */
	const closedNow = async (entry, state) => { const closedAt = await fixes.closedAt(state, entry); return { ...state.fix, left: "closed", ...(closedAt !== null && { closedAt }) }; };

	/**
	 * A merge, or a commit pushed to main, closed the task, and nobody said no: the next state where main is tested with it and still fails, which a
	 * person is asked about. Null where nothing follows: a person closed it, or that test is still owed or at work.
	 */
	function byMerge(state) {
		const { fix, merges } = state;
		const at = now();
		const merge = fix.left !== "closed" || fix.closedAt === undefined ? undefined : merges.find((m) => Math.abs(m.at - fix.closedAt) <= MAIN_CLOSED_WITH_MS);
		// A commit pushed to main is no merge: a look saw the branch move then, which is kept, since the branch moves on.
		if (merge === undefined && fix.pushedAt === undefined) return fix.left !== "closed" || fix.closedAt === undefined || Math.abs(state.seen.at - fix.closedAt) > MAIN_CLOSED_WITH_MS + MAIN_LOOK_MS ? null : { ...state, fix: { ...fix, pushedAt: state.seen.at } };
		const [number, since] = merge === undefined ? [null, fix.pushedAt] : [merge.number, merge.at];
		const asks = { ...state, fix: asksPerson(without(fix, "left", "closedAt", "pushedAt", "asked"), "closed") };
		if (number === null ? state.tested.seenAt >= since : inTested(state, number, since)) return asks;
		if (state.want !== null || state.run !== null || at - since < MAIN_SETTLE_MS) return null;
		if (state.tries >= MAIN_TRIES_MAX || fix.testFor === (number ?? 0)) return asks;
		return { ...testAsked(state, { number, at }), fix: { ...fix, testFor: number ?? 0 } };
	}

	/** The task that fixes main: opened once, told of every later failure, tried for three rounds, and closed once main works. */
	async function mend(entry, state, request) {
		const { kind, repository: repo, main } = entry.run;
		if (state.word === "works") return close(entry, state);
		if (state.word !== "fails" || main.fix === undefined) return state;
		if (state.fix === null || state.fix.not !== undefined) {
			const opened = await fixes.open(state, entry);
			if (opened.not !== undefined && opened.not === state.fix?.not) return state;
			return change(entry, (s) => ({ ...s, fix: opened.not !== undefined ? { not: opened.not } : { ask: opened.ask, round: 1, at: now(), heard: s.tested.at } }));
		}
		if (!Number.isSafeInteger(state.fix.number)) {
			// One the forge never answered may be there all the same, with no label and no run: a late answer is taken over here.
			const ask = await fixes.read(state.fix.ask);
			if (Number.isSafeInteger(ask?.number)) await parts?.mends({ kind, repo, number: ask.number });
			if (Number.isSafeInteger(ask?.number)) return change(entry, (s) => ({ ...s, fix: { ...s.fix, number: ask.number, branch: issueBranch(ask.number), ...(ask.jobId && { jobId: ask.jobId }), ...(ask.over !== undefined && { why: ask.over }) } }));
			if (ask?.over !== undefined && state.fix.why !== ask.over) return change(entry, (s) => ({ ...s, fix: { ...s.fix, why: ask.over, at: now(), ...(ask.unsure === true && { unsure: (s.fix.unsure ?? 0) + 1 }) } }));
			// An hour later it is asked for again, and main is not left failing in silence. One that may be there, once a day in the end.
			if (state.fix.why !== undefined && now() - state.fix.at > ((state.fix.unsure ?? 0) < MAIN_UNSURE_MAX ? MAIN_REOPEN_MS : MAIN_UNSURE_MS)) {
				log("main_task_again", { id: entry.on.id, why: state.fix.why });
				const opened = await fixes.open(state, entry);
				return opened.not !== undefined ? state : change(entry, (s) => ({ ...s, fix: { ask: opened.ask, round: 1, at: now(), heard: s.tested.at, ...(s.fix?.unsure !== undefined && { unsure: s.fix.unsure }) } }));
			}
			return state;
		}
		const pullOf = (branch) => forges[kind].read.findWorkPullRequest({ request, repo, branch, unread: { unread: true } });
		const pr = await pullOf(state.fix.branch);
		let next = state;
		if (pr !== null && !pr.unread && !pr.ambiguous && state.fix.pullRequest !== pr.number) next = await change(entry, (s) => ({ ...s, fix: { ...s.fix, pullRequest: pr.number } }));
		// A later failure, said once on the task. Marked before it is said, so a stop in between costs a comment and never doubles one.
		if (next.fix.heard !== next.tested.at) {
			next = await change(entry, (s) => ({ ...s, fix: { ...s.fix, heard: s.tested.at } }));
			await tellTask(entry, next.fix.number, stillWords(next));
		}
		// A person closed the task, took the question back or let merges go on: they know, so nothing follows until main works or they say so on its page.
		if (next.fix.left !== undefined) {
			if (byMerge(next) === null) return next;
			next = await change(entry, (s) => (s.fix === null ? s : byMerge(s) ?? s));
			if (next.fix?.left !== undefined) return next;
		}
		if (next.fix.asked !== undefined && next.fix.question === undefined) {
			const stands = await fixes.asked(next, entry, queue.stateOf);
			if (stands === "left") return change(entry, (s) => (s.fix === null ? s : { ...s, fix: { ...s.fix, left: "withdrawn" } }));
			if (stands === "closed") { const closed = await closedNow(entry, next); return change(entry, (s) => (s.fix === null ? s : { ...s, fix: { ...s.fix, left: closed.left, ...(closed.closedAt !== undefined && { closedAt: closed.closedAt }) } })); }
			// It ended with no answer: it is owed again.
			if (stands === "gone") next = await change(entry, (s) => (s.fix?.asked === undefined ? s : { ...s, fix: asksPerson(without(s.fix, "asked"), s.fix.asked) }));
		}
		// What has to follow is written down first and stays owed until it is done: a call that fails is made again at the next look.
		if (next.fix.due === undefined && next.fix.question === undefined && next.fix.asked === undefined) {
			const { takeOut } = next.fix;
			const came = await cameTo(entry, next, takeOut?.pullRequest === undefined ? pr : await pullOf(takeOut.branch));
			if (came !== null) next = await change(entry, (s) => (s.fix === null || s.tested.at !== next.tested.at ? s : { ...(came.testFor !== undefined && came.testFor !== s.fix.testFor ? testAsked(s, { number: came.testFor, at: now() }) : s), fix: came }));
		}
		if (next.fix?.open === true) {
			try { await forge.setTaskOpen({ ...(await taskOf(entry, next.fix.number)), open: true }); }
			// Somebody deleted it: the next look opens another.
			catch (error) { if (!taskGone(error)) throw error; return change(entry, (s) => ({ ...s, fix: null })); }
			next = await change(entry, (s) => (s.fix === null ? s : { ...s, fix: without(s.fix, "open") }));
		}
		if (next.fix?.due !== undefined) {
			const got = await fixes.again(next, entry, { round: next.fix.due, fault: next.fix.fault?.n ?? 0, words: stillWords(next) });
			if (got.later === true || (got.not !== undefined && got.not === next.fix.why)) return next;
			return change(entry, (s) => (s.fix === null ? s : { ...s, fix: got.jobId ? { ...without(s.fix, "due", "why"), jobId: got.jobId, at: now() } : { ...s.fix, why: got.not } }));
		}
		if (next.fix?.question !== undefined && (await askPerson(next, entry, next.fix.question))) return change(entry, (s) => (s.fix === null ? s : { ...s, fix: { ...without(s.fix, "question"), asked: s.fix.question ?? next.fix.question } }));
		return next;
	}

	/** Once nothing holds them, the merges that wait go on one after another, the one that waits longest first. */
	async function wakeNext(id) {
		const at = now();
		for (const row of await store.held(id)) {
			if (at - row.at > HELD_LOST_MS) { await store.letGo(id, row.runId); continue; }
			await queue.wake(row.jobId);
			return;
		}
	}

	/** The word on each open pull request into the branch, written where it changed. */
	async function tell(entry, state, request) {
		if (entry.run.main.status !== true || state.branch === null) return state;
		const { kind, repository: repo } = entry.run;
		const open = await forge.openInto({ kind, request, repo, branch: state.branch });
		if (open === null) return state;
		const told = state.told ?? {};
		const wanted = {};
		for (const pr of open) {
			let word = "success";
			let line = state.word === "works" ? `${state.branch} works at ${short(state.tested.sha)}` : `${state.branch} is not tested yet`;
			if (state.word === "fails") {
				line = `${state.branch} fails at ${short(state.tested.sha)}, and this changes none of its files`;
				const got = state.letGo ? null : await forges[kind].read.pullRequestPathsOf({ request, repo, number: pr.number, changedFiles: pr.changedFiles }).catch(() => null);
				if (state.letGo) line = `${state.branch} fails at ${short(state.tested.sha)}; a person let merges go on`;
				else if (holdsBack({ ...state }, { paths: entry.on.paths, main: { hold: true } }, { number: pr.number, branch: pr.own ? pr.branch : null, files: got?.whole === true ? got.paths : null })) { word = "failure"; line = `${state.branch} fails at ${short(state.tested.sha)}, and this changes the same files`; }
				else if (pr.own && state.fix?.branch === pr.branch) line = `this is to fix ${state.branch}`;
			}
			wanted[pr.head] = `${word}:${line}`;
		}
		const news = Object.entries(wanted).filter(([head, text]) => told[head] !== text);
		if (news.length === 0 && Object.keys(told).length === Object.keys(wanted).length) return state;
		let failed = null;
		if (news.length > 0) {
			try {
				const writer = await write(kind, repo, STATUS_GITHUB_PERMISSIONS);
				for (const [sha, text] of news) await forge.setMainStatus({ kind, request: writer, repo, sha, state: text.slice(0, text.indexOf(":")), description: text.slice(text.indexOf(":") + 1) });
			} catch (error) {
				// No right to write statuses: everything else goes on, and the page says why.
				failed = error?.status ?? error?.code ?? "error";
				log("main_status_unwritten", { id: entry.on.id, code: failed });
			}
		}
		return change(entry, (s) => ({ ...s, ...(failed === null && { told: wanted }), statusLacks: failed }));
	}

	async function look({ entry }) {
		let state = own(await store.read(entry.on.id), entry);
		const before = state;
		state = await settleTest(entry, state);
		const seen = await lookAtBranch(entry, state);
		state = seen.state;
		state = await test(entry, state, seen.request);
		for (const step of [mend, tell]) {
			try { state = await step(entry, state, seen.request); }
			catch (error) { log("main_step_failed", { id: entry.on.id, step: step.name, code: error?.status ?? error?.code ?? error?.name ?? "error" }); state = own(await store.read(entry.on.id), entry); }
		}
		if (state.word !== "fails" || state.letGo || entry.run.main.hold !== true) await wakeNext(entry.on.id);
		if (before.word !== state.word) log("main_word", { id: entry.on.id, word: state.word });
	}

	let timer = null;
	let looking = false;
	const api = {
		/** One look at every automation. Never throws. */
		async tick() {
			if (looking) return;
			looking = true;
			try {
				for (const found of nowEntries()) {
					try { await store.locked(found.entry.on.id, () => look(found)); }
					catch (error) { log("main_look_failed", { id: found.entry.on.id, code: error?.status ?? error?.code ?? error?.name ?? "error" }); }
				}
			} catch (error) { log("main_look_failed", { code: error?.code ?? "error" }); }
			finally { looking = false; }
		},
		start() { timer = setInterval(() => void api.tick(), MAIN_LOOK_MS); timer.unref?.(); return { close: async () => clearInterval(timer) }; },

		/** The pickup of a test: the commit it is of now, or null where it is no longer asked for, which ends it free. */
		async begin(data, jobId) {
			const found = byId(data.trigger?.id);
			if (found === null || found.entry.run.kind !== data.kind || !same(found.entry.run.repository, data.repo)) return null;
			let head = null;
			await store.update(found.entry.on.id, (state) => {
				head = null;
				const next = state === null ? null : testBegan(state, jobId);
				if (next !== null) head = next.run.sha;
				return next;
			});
			return head;
		},
		/** The parts of the project a test's job is asked about (issue #1668). */
		partsFor: (job) => parts?.partsFor(job) ?? [],
		/**
		 * What a completed test said, before its job ends. `files` what its run kept, one of which is the week's picture; `said.partless` that the project
		 * has parts and the job's image could not be asked about them.
		 */
		async said({ id, jobId, runId, said, files = [] }) {
			const state = parts === null ? null : await store.read(id);
			if (state?.run?.jobId === jobId) {
				const at = now();
				const { kind, repo } = state;
				const suspects = said.result === "failed" ? suspectsOf(testEnded(state, { jobId, said, runId, at })) : [];
				if (said.parts !== undefined) await parts.tested({ kind, repo, automation: id, sha: state.run.sha, runId, rows: said.parts, suspects, fix: state.fix, at, seenAt: state.run.seenAt ?? null });
				await parts.looked({ kind, repo, jobId, files, what: id });
			}
			await store.update(id, (state) => (state === null ? null : testEnded(state, { jobId, said, runId, at: now() })));
		},

		/**
		 * Whether a merge of `{ kind, repo, runId, number, branch }` waits: null, `main-fails`, or `main-turn` while an older one that waited
		 * goes first. `files()` its paths, or null, read only where main fails. Throws where the state could not be read.
		 */
		async holds({ kind, repo, runId, number, branch, files }) {
			let answer = null;
			for (const { entry } of nowEntries()) {
				if (entry.run.kind !== kind || !same(entry.run.repository, repo) || entry.run.main.hold !== true) continue;
				const state = await store.read(entry.on.id);
				if (state === null) continue;
				if (state.word === "fails" && !state.letGo) {
					if (holdsBack(state, { paths: entry.on.paths, main: entry.run.main }, { number, branch, files: await files() })) return { why: "main-fails", id: entry.on.id };
					// What main does not hold back has no turn to wait for: those before it wait for main, and its own fix may stand in their line,
					// from a look before its pull request was known here. Behind them it would wait for what waits for it.
					continue;
				}
				const line = (await store.held(entry.on.id)).filter((row) => now() - row.at <= HELD_LOST_MS);
				const place = line.findIndex((row) => row.runId === runId);
				if (place > 0 && answer === null) answer = { why: "main-turn", id: entry.on.id };
			}
			return answer;
		},
		hold: (id, runId, at) => store.hold(id, runId, at),
		/** A merge that waited is over, merged or not: the next one goes. Never throws. */
		async released(runId) {
			try {
				for (const { entry } of nowEntries()) if (await store.letGo(entry.on.id, runId)) await wakeNext(entry.on.id);
			} catch (error) { log("main_release_failed", { code: error?.code ?? "error" }); }
		},

		/**
		 * Whether `answered` would do this answer here, so that nothing runs (issue #1641). A read alone: the pickup asks it before the gates
		 * that judge a run, and an answer that is one more round meets every one of them.
		 */
		async endsHere({ id, choice, since }) {
			if (doneHere(choice)) return true;
			if (byId(id) === null) return false;
			const state = await store.read(id);
			return state === null || state.word !== "fails" || state.since !== since;
		},
		/**
		 * The answer to the question about main, as its run `jobId` is picked up: true where it is done here and nothing runs. `let-go` lets merges
		 * go on until a test passes, `take-<n>` opens the pull request that takes that merge out, `test-again` tests main once more, and any
		 * other answer is one more round. One that comes when main works again, or after the automation is gone, starts nothing. `since`: the start of the
		 * failure the question was about, as its record holds it: an answer about an earlier failure is none about this one.
		 */
		async answered({ id, choice, since, jobId = null }) {
			const found = byId(id);
			const taking = TAKES_OUT.test(choice ?? "");
			const done = doneHere(choice);
			if (found === null) return done;
			const { entry } = found;
			const state = await store.read(id);
			if (state === null || state.word !== "fails" || state.since !== since) return true;
			if (choice === "let-go") {
				await change(entry, (s) => { if (s.since !== since) return s; const go = mergesGo(s, { on: true }); return go.word !== "fails" || !Number.isSafeInteger(go.fix?.number) ? go : { ...go, fix: { ...without(go.fix, "question"), left: "let-go" } }; });
				await wakeNext(id);
				return true;
			}
			if (!Number.isSafeInteger(state.fix?.number)) return done;
			if (choice === "test-again") {
				// Where the question was that a merged change has no word, this is that change's own test, and what it says is judged as ever.
				await change(entry, (s) => { const why = s.fix?.asked ?? s.fix?.question; return s.fix === null ? s : { ...testAsked(s, { at: now() }), fix: { ...without(s.fix, "asked", "question"), ...(why !== undefined && why !== "no-word" && { retest: why }) } }; });
				return true;
			}
			const merge = taking ? state.merges.find((m) => m.number === Number(choice.slice(5))) : undefined;
			if (taking) {
				const out = merge === undefined || takeOut === null ? { refused: "not-one-commit" } : await takeOut({ kind: entry.run.kind, repo: entry.run.repository, state, merge, permissions: TAKE_OUT_GITHUB_PERMISSIONS });
				const number = Number(choice.slice(5));
				// What could not be taken out is said, and the question comes back without it.
				await change(entry, (s) => (s.fix === null ? s : { ...s, fix: out.refused === undefined ? { ...without(tookOut(s.fix), "asked", "question"), takeOut: { number, ...out } } : asksPerson(tookOut({ ...tookOut(without(s.fix, "asked")), takeOut: { number } }), "refused") }));
				if (out.refused === undefined) { try { onTakenOut(id, out.pullRequest); } catch { /* telling a person decides nothing here */ } }
				await tellTask(entry, state.fix.number, takenOutWords({ number }, out));
				return true;
			}
			// Asked again of the same job, after a stop: its round is counted.
			if (jobId !== null && state.fix.jobId === jobId) return false;
			await change(entry, (s) => (s.fix === null ? s : { ...s, fix: { ...without(tookOut(s.fix), "asked", "question", "why", "fault", "gone"), more: (s.fix.more ?? 0) + 1, round: s.fix.round + 1, at: now(), judged: s.fix.pullRequest, ...(jobId !== null && { jobId }) } }));
			return false;
		},
		touches: touchesMain,
	};
	return api;
}
