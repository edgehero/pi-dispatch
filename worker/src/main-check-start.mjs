/**
 * The worker's look at the default branch (issue #1581, `REQ-MAIN-AFTER-MERGE`), once a minute for each After a merge automation, one worker
 * at a time. It needs no webhook and sees a merge whoever made it. A look does, in this order: what became of the test that runs, whether
 * the branch moved, the next test, the task that fixes main, the merges that wait, and the word on open pull requests. Each step reads the
 * state again and leaves it whole, so a worker that stops between two leaves the rest to the next look.
 *
 * NOTHING HERE MERGES. It holds a merge grant back, opens a task, asks a person, and pushes a branch a person may merge.
 */
import { AFTER_MERGE_TYPE } from "./triggers.mjs";
import { issueBranch } from "./branch.mjs";
import { MAIN_ROUNDS_MAX, branchMoved, freshMain, holdsBack, resultOf, suspectsOf, testBegan, testDue, testEnded, testQueued, touchesMain } from "./main-check.mjs";
import { CLOSE_GITHUB_PERMISSIONS } from "./new-task-forges.mjs";
import { STATUS_GITHUB_PERMISSIONS, TAKE_OUT_GITHUB_PERMISSIONS } from "./main-check-forges.mjs";
import { cronForgeRunData } from "./schedules.mjs";
import { fenceBlock } from "./prompt-fence.mjs";

export const MAIN_LOOK_MS = 60_000;
/** A merge that waits and has not looked for this long is no longer waiting: its look was lost. */
export const HELD_LOST_MS = 20 * 60_000;
/** How long the checks of a commit are waited for before main counts as not tested. */
export const MAIN_CHECKS_WAIT_MS = 2 * 3_600_000;
/** After this many looks that could not read what changed, the change counts as touching every file. */
export const MAIN_UNREAD_LOOKS = 10;
export const MAIN_BY = "pi-dispatch";

const same = (a, b) => String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase();
const short = (sha) => sha.slice(0, 7);
const cut = (line, max) => { const chars = [...line]; return chars.length <= max ? line : `${chars.slice(0, max - 1).join("").trimEnd()}…`; };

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
	: `pi-dispatch could not take #${merge.number} out by itself: ${done.refused === "changed-since" ? "its files changed again since" : "it was merged as more than one commit"}. Undo it by hand, or answer in your own words what to do.`);
/** What still fails, in the test's own words, so nothing here calls it pi-dispatch's. */
const stillWords = (state) => [`The test failed again, on \`${state.branch}\` at ${state.tested.sha}. What does not work now:`, "", failedBlock(state.tested.failed)].join("\n");

/**
 * `entriesNow()` the triggers file's entries as loaded; `forges[kind]` `{ reads(repo), read }`, the merge gate's reads; `forge` this feature's
 * own calls (main-check-forges.mjs); `write(kind, repo, permissions)` a request that writes; `queue` `{ add(data, jobId), stateOf(jobId), wake(jobId) }`, `stateOf` answering `live`, `ended` or `missing`;
 * `fixes` and `askPerson(state, entry)` main-check-fix.mjs'; `tokenOf(kind, repo)` and
 * `remoteUrlOf(kind, repo)` for the branch that takes a merge out.
 */
export function makeMainChecks({ entriesNow, store, forges, forge, write, queue, fixes, askPerson, takeOut = null, now = Date.now, log = () => {} }) {
	const nowEntries = () => mainEntriesOf(entriesNow());
	const byId = (id) => nowEntries().find(({ entry }) => entry.on.id === id) ?? null;
	/** The state of `entry` as it stands: one that was of another repository or branch host starts again. */
	const own = (state, { on, run }) => (state !== null && state.kind === run.kind && same(state.repo, run.repository) ? state : freshMain({ id: on.id, kind: run.kind, repo: run.repository }));
	const change = (entry, step) => store.update(entry.on.id, (state) => { const mine = own(state, entry); const next = step(mine); return next === mine && state !== null ? state : next; });

	/** What became of the test in line: started again where its job was never added, and over where the queue says it ended with no word. */
	async function settleTest(entry, state) {
		if (state.run === null || state.run.checks === true) return state;
		const stands = await queue.stateOf(state.run.jobId);
		if (stands === "missing" && state.run.began !== true) { await queue.add(jobOf(entry, state.run.sha), state.run.jobId); return state; }
		if (stands !== "ended" && stands !== "missing") return state;
		return change(entry, (s) => testEnded(s, { jobId: state.run.jobId, said: null, at: now() }));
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
		const sha = testDue(state, at);
		if (sha === null) return state;
		if (entry.run.main.proof === "checks") {
			const { state: word, names = [], failing = [] } = await forges[entry.run.kind].read.checkCountsOf({ request, repo: entry.run.repository, sha });
			const waited = at - state.want.at;
			// A pass counts when a second look sees the same checks passed: a job that waits on another may not have reported yet.
			const seen = names.join("\n");
			if (word === "passed" && state.checksSeen !== `${sha}\n${seen}`) return change(entry, (s) => ({ ...s, checksSeen: `${sha}\n${seen}` }));
			const covers = state.merges.filter((m) => m.test === "waiting").map((m) => m.number);
			const failed = [...new Set(failing.map((f) => cut(String(f.name).replace(/\s+/gu, " ").trim(), 200)))].filter((n) => n !== "").slice(0, 10);
			if (word === "passed" || word === "failed") return change(entry, (s) => (s.want === null || s.seen.sha !== sha ? s : resultOf({ ...s, want: null }, { sha, covers, said: { result: word, what: word === "failed" ? (failed.length > 0 ? failed : ["a check failed"]) : [] }, at })));
			// No checks, checks nobody may read, or checks that never end: not tested, never works.
			return waited > MAIN_CHECKS_WAIT_MS ? change(entry, (s) => ({ ...s, want: null })) : state;
		}
		const jobId = `main-${entry.on.id}-${short(sha)}-${at.toString(36)}`;
		// Said before the job is added: a worker that stops in between leaves a test the next look adds.
		const next = await change(entry, (s) => (testDue(s, at) === sha ? testQueued(s, { jobId, sha, at }) : s));
		if (next.run?.jobId === jobId) await queue.add(jobOf(entry, sha), jobId);
		return next;
	}

	/** The task that fixes main: opened once, told of every later failure, tried for three rounds, and closed once main works. */
	async function mend(entry, state, request) {
		const { kind, repository: repo, main } = entry.run;
		if (state.word === "works") {
			if (state.fix === null) return state;
			const { fix } = state;
			// A task still being opened is waited for, so that it is closed too and not left behind.
			const ask = Number.isSafeInteger(fix.number) || fix.ask === undefined || fix.why !== undefined ? null : await fixes.read(fix.ask);
			const number = fix.number ?? ask?.number;
			if (!Number.isSafeInteger(number)) return fix.ask !== undefined && fix.why === undefined && ask === null ? state : change(entry, (s) => ({ ...s, fix: null }));
			const task = { kind, request: await write(kind, repo, CLOSE_GITHUB_PERMISSIONS), repo, number };
			// Closed before it is forgotten: a call that failed is made again at the next look, and closing twice is closing once.
			await forge.setTaskOpen({ ...task, open: false });
			const next = await change(entry, (s) => ({ ...s, fix: null }));
			await forge.commentOnTask({ ...task, body: worksWords(state) });
			return next;
		}
		if (state.word !== "fails" || main.fix === undefined) return state;
		if (state.fix === null || state.fix.not !== undefined) {
			const opened = await fixes.open(state, entry);
			if (opened.not !== undefined && opened.not === state.fix?.not) return state;
			return change(entry, (s) => ({ ...s, fix: opened.not !== undefined ? { not: opened.not } : { ask: opened.ask, round: 1, at: now(), heard: s.tested.at } }));
		}
		if (!Number.isSafeInteger(state.fix.number)) {
			const ask = await fixes.read(state.fix.ask);
			if (Number.isSafeInteger(ask?.number)) return change(entry, (s) => ({ ...s, fix: { ...s.fix, number: ask.number, branch: issueBranch(ask.number), ...(ask.jobId && { jobId: ask.jobId }), ...(ask.over !== undefined && { why: ask.over }) } }));
			// Refused, or nobody knows whether it was made: a person looks, and nothing is opened a second time for this failure.
			if (ask?.over !== undefined && state.fix.why !== ask.over) return change(entry, (s) => ({ ...s, fix: { ...s.fix, why: ask.over } }));
			return state;
		}
		const pr = await forges[kind].read.findWorkPullRequest({ request, repo, branch: state.fix.branch });
		let next = state;
		if (pr !== null && !pr.ambiguous && state.fix.pullRequest !== pr.number) next = await change(entry, (s) => ({ ...s, fix: { ...s.fix, pullRequest: pr.number } }));
		if (next.fix.due !== undefined) {
			const got = await fixes.again(next, entry, { round: next.fix.due, words: stillWords(next) });
			if (got.later === true || (got.not !== undefined && got.not === next.fix.why)) return next;
			const settle = ({ due, why: _why, ...fix }) => (got.jobId ? { ...fix, jobId: got.jobId } : { ...fix, due, why: got.not });
			return change(entry, (s) => (s.fix === null ? s : { ...s, fix: settle(s.fix) }));
		}
		if (next.fix.heard === next.tested.at) return next;
		// A later failure. Said before it is told, so a stop in between costs a comment and never doubles one.
		const merged = pr !== null && pr.state === "merged" && Number.isFinite(pr.mergedAt) && pr.mergedAt > next.fix.at && pr.mergedAt < next.tested.at;
		const round = merged ? next.fix.round + 1 : next.fix.round;
		const over = merged && round > MAIN_ROUNDS_MAX + (next.fix.more ?? 0);
		next = await change(entry, (s) => ({ ...s, fix: { ...s.fix, heard: s.tested.at, ...(merged && !over && { round, due: round, at: now() }), ...(over && { asked: s.tested.at }) } }));
		const task = { kind, request: await write(kind, repo, CLOSE_GITHUB_PERMISSIONS), repo, number: next.fix.number };
		await forge.commentOnTask({ ...task, body: stillWords(next) });
		if (merged) await forge.setTaskOpen({ ...task, open: true });
		if (over) await askPerson(next, entry);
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
				else if (holdsBack({ ...state }, { paths: entry.on.paths, main: { hold: true } }, { number: pr.number, branch: pr.branch, files: got?.whole === true ? got.paths : null })) { word = "failure"; line = `${state.branch} fails at ${short(state.tested.sha)}, and this changes the same files`; }
				else if (state.fix?.branch === pr.branch) line = `this is to fix ${state.branch}`;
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
		/** What a completed test said, before its job ends. */
		async said({ id, jobId, runId, said }) {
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
				if (state.word === "fails" && !state.letGo && holdsBack(state, { paths: entry.on.paths, main: entry.run.main }, { number, branch, files: await files() })) return { why: "main-fails", id: entry.on.id };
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
		 * The answer to the question after three rounds, as its run is picked up: true where it is done here and nothing runs. `let-go` lets
		 * merges go on until a test passes, `take-<n>` opens the pull request that takes that merge out, and any other answer is one more round.
		 */
		async answered({ id, choice }) {
			const found = byId(id);
			if (found === null) return false;
			const { entry } = found;
			const state = await store.read(id);
			if (state?.fix === null || state === null) return false;
			if (choice === "let-go") {
				await change(entry, (s) => ({ ...s, letGo: s.word === "fails" }));
				await wakeNext(id);
				return true;
			}
			const merge = /^take-\d+$/.test(choice ?? "") ? state.merges.find((m) => m.number === Number(choice.slice(5))) : undefined;
			if (merge !== undefined && takeOut !== null) {
				const { kind, repository: repo } = entry.run;
				const done = await takeOut({ kind, repo, state, merge, permissions: TAKE_OUT_GITHUB_PERMISSIONS });
				await change(entry, (s) => ({ ...s, fix: { ...s.fix, takeOut: { number: merge.number, ...done } } }));
				await forge.commentOnTask({ kind, request: await write(kind, repo, CLOSE_GITHUB_PERMISSIONS), repo, number: state.fix.number, body: takenOutWords(merge, done) });
				return true;
			}
			await change(entry, (s) => ({ ...s, fix: { ...s.fix, more: (s.fix.more ?? 0) + 1, round: s.fix.round + 1, at: now() } }));
			return false;
		},
		touches: touchesMain,
	};
	return api;
}
