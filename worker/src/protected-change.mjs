/**
 * A change to a protected file, from a job's patch to a commit on its branch (issue #1571, `REQ-PROTECTED-CHANGE`).
 *
 * WHO DOES WHAT. pi proposes: a patch, in a file whose digest its runner signed. This worker reads what the patch does on the
 * branch as it stands (protected-patch.mjs, protected-reach.mjs) before any person is asked, and sends one that does not hold back to pi
 * with the reason. A signed-in person approves in the console, naming the digest of what they saw. Only then does this worker
 * take the merge identity's token, for one repository and for as long as the push takes, and put exactly those files on
 * exactly that commit (protected-apply.mjs). The job holds no right it did not have, before or after, and nothing here ends a pull request's life.
 *
 * WHERE IT STANDS is in the approval's record, step by step: `ask` (a person is asked), `applying` (approved: nobody can answer any more,
 * and the push may or may not have happened), `applied` (it stands, and the checks run), `going` (pi goes on), `sent-back`. Every
 * step is one compare-and-set, `carry` takes any of them on from where it stands, and the host's own minute asks for that until a job claims
 * the request. So a worker that dies in the middle leaves a step, never a doubt.
 *
 * ONE AT A TIME ON A BRANCH. The person's own step and the host's minute may both take a change on, so whoever pushes holds the branch's lease
 * (protected-change-store.mjs), reads the request again under it, and leaves the branch alone without it.
 *
 * NOTHING IS SAID ABOUT A BRANCH NOBODY READ. The commit is written down before it is pushed and stays so until the branch was read: there, it is
 * applied, with its row in the audit log and its way back, however late; not there and past where it could still land, it is taken out. `settle`
 * does that each minute for every push whose end no step saw.
 */
import { createHash } from "node:crypto";
import { againOf, changeOf } from "./approval-state.mjs";
import { GONE_LOOK_DEPTH, JOB_BRANCH_RE, applyMessage, branchTip, commitsUnder, pushCommit, takeBackMessage, takeBackTree } from "./protected-apply.mjs";
import { protectedChangeOff } from "./protected-change-forges.mjs";
import { PROTECTED_TRIES_MAX, TAKE_BACK_TRY_MS, backAskedFor, isOpen, isOwnCommit, seenByAPerson } from "./protected-change-store.mjs";
import { PatchRefusal, changeDigest, judgePatch, withScratchRepo } from "./protected-patch.mjs";
import { reachOf } from "./protected-reach.mjs";
import { issueBranch } from "./branch.mjs";

/** How long pi waits for the checks of the applied commit, and how long for a first one to be reported. */
export const CHECKS_WAIT_MS = 120 * 60_000;
export const CHECKS_START_MS = 10 * 60_000;
/** How long an approved change whose push keeps failing stays taken before its person is asked again. */
export const APPLY_TRY_MS = 15 * 60_000;
/** Past this a push nobody saw the end of is looked for once an hour, for as long as its pull request can merge. */
const LOOK_OFTEN_MS = 60 * 60_000;
const LOOK_SELDOM_MS = 60 * 60_000;
/**
 * Why a person is asked again, or a take back was not done, one word each. The console holds the sentences. `unreached` is a branch that was read and
 * holds nothing of it, `unread` one that could not be read, so nobody knows.
 */
export const CHANGE_LAST = Object.freeze(["moved", "identity", "closed", "unreached", "unread", "policy", "changed-since", "merged", "dropped", "no-app", "no-workflows"]);

const hash = (value) => createHash("sha256").update(value).digest("hex");
const WORKFLOW_DIR = ".github/workflows/";
const DIGEST = /^[0-9a-f]{64}$/;
const BY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const same = (files) => files.map((f) => ({ path: f.path, before: f.before, after: f.after }));

/** What pi is told when the change stands on the branch. */
export function appliedText({ commit, branch, checks, undone = false }) {
	const short = commit.slice(0, 12);
	if (undone) return `A person approved your change, it stood on ${branch} as commit ${short}, and a person took it back since. The files are as they were. Fetch the branch before you go on, and do not propose the same change again.`;
	if (checks === "dropped") return `A person approved your change and it was put on ${branch} as commit ${short}, but that commit is not on the branch any more: somebody pushed over it. Fetch the branch and look whether those files still hold it. If they do not, propose it again, or go on without it and say so. Do not push those files yourself.`;
	const said = { passed: "The checks on it passed.", failed: "Checks on it failed: read them and go on from there.", none: "No check was reported on it.", unreadable: "Its checks could not be read.", waiting: "Its checks were still running after two hours." }[checks];
	return `A person approved your change and it stands on ${branch} as commit ${short}, exactly as you proposed it. Fetch the branch before you go on, and do not push those files yourself. ${said}`;
}
export const movedBackText = (say) => `A person approved your patch, and the branch moved before it was applied, so nothing was changed: ${say} Make a new patch and call request_approval again, or go on without it and say so.`;
export const sentBackText = (say) => `Your patch was not shown to a person, and nothing was changed: ${say} Make a new patch and call request_approval again, or go on without it and say so.`;

/**
 * `forges[kind]` is `{ reads(repo), read, selfId(), remoteUrl(repo), mint(repo, { workflows }), lacks?(repo, { workflows }) }`: the merge gate's own reads with the jobs' token, and `mint` the
 * merge identity's token for one repository, `null` where there is none or it has no right to write a workflow file; `lacks` says which of the two
 * without making a token, so a person reads it before they approve. `approvals` is the
 * approval store, `ledger` protected-change-store.mjs, `goOn(request)` queues the run that goes on, `audit(row)` writes the row that
 * names the person, the file and the commit. `stands(request)` is the approval gate's own look at the triggers file, asked before an approval is
 * taken, so a gate that was switched off or changed since approves nothing. `off(kind)` is why a forge does none of this. `scratch` takes the tests' git, and
 * `floor()` answers the deployment's own protected paths as the triggers file has them now (issue #1315); a throw is a look tried again.
 * `askedAgain({ runId, requestId, n })` tells its person that a change is back with them, where the worker tried by itself (issue #1856).
 */
export function makeProtectedChanges({ approvals, ledger, forges, goOn, stands = async () => ({ ok: true }), off = protectedChangeOff, audit = () => {}, now = () => Date.now(), log = () => {}, scratch = withScratchRepo, floor = () => [], askedAgain = () => {} }) {
	const forgeOf = (kind) => (Object.hasOwn(forges, kind) && off(kind) === null ? forges[kind] : null);

	const inWorkflows = (files) => files.some((x) => x.path.startsWith(WORKFLOW_DIR));
	/** What the merge identity is known to lack for this change, or null. */
	const lacksOf = async (f, change) => (typeof f.lacks === "function" ? f.lacks(change.repo, { workflows: inWorkflows(change.files) }) : null);

	/** The job's own open pull request, read now: `{ number, branch, head }`, or `{ no: <word> }`. `number` holds it to the one a person was shown. */
	async function pullOf(f, { repo, target, branch, number = null }, request) {
		let pr;
		if (target.type === "issue") {
			pr = await f.read.findJobPullRequest({ request, repo, branch });
			if (pr === null) return { no: "none" };
			if (pr.ambiguous) return { no: "several" };
			pr = { ...pr, state: "open", branch, own: true };
		} else {
			const seen = await f.read.lookPullRequestOf({ request, repo, number: target.number });
			if (seen === null || seen.number === undefined) return { no: "none" };
			pr = { ...seen, own: String(seen.headRepo ?? "").toLowerCase() === String(repo).toLowerCase() };
		}
		const self = f.selfId();
		if (self === null || self === undefined || pr.authorId === null || pr.authorId !== self || pr.own !== true || !JOB_BRANCH_RE.test(pr.branch ?? "")) return { no: "not-own" };
		if (pr.state !== "open") return { no: "closed" };
		if (number !== null && pr.number !== number) return { no: "closed" };
		return { number: pr.number, branch: pr.branch, head: pr.head };
	}

	/** A judged patch as the record keeps it. */
	const kept = ({ kind, repo, target, pr, patch, files }) => {
		const rows = files.map((f) => ({ path: f.path, before: f.before, after: f.after, added: f.added, removed: f.removed, rows: f.rows.map((r) => (r.t === " " || r.t === "-") && r.text.length > 600 ? { ...r, text: r.text.slice(0, 600), cut: r.text.length - 600 } : r), reach: reachOf(f) }));
		const change = { v: 1, step: "ask", kind, repo, target, pr: pr.number, branch: pr.branch, head: pr.head, at: now(), patch, files: rows, added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0) };
		return { ...change, digest: changeDigest(change) };
	};

	/**
	 * Judge `patch` on the branch as it stands, with the jobs' own read token. The branch says itself what its tip is: GitHub's pull request still names the
	 * commit before for a moment after a push, and a job proposes right after its own.
	 */
	const judge = (f, { kind, repo, target, pr: seen, patch, token }) => scratch({ remoteUrl: f.remoteUrl(repo), token }, async (git) => {
		const pr = { ...seen, head: (await branchTip(git, seen.branch)) ?? seen.head };
		return kept({ kind, repo, target, pr, patch, files: (await judgePatch(git, { head: pr.head, patch, floor: floor() })).files });
	});

	const NO_PULL = Object.freeze({
		none: "there is no open pull request of this task to put it on. Push your other work and open the pull request first.",
		several: "the branch has more than one open pull request, so it is not clear which one it is for.",
		"not-own": "the pull request is not one this deployment's jobs opened, so nothing is put on it.",
		closed: "the pull request is closed.",
	});

	/**
	 * What to do with a patch a run handed over: `{ change }` for a person, `{ change, sentBack }` for one that goes back to pi with the
	 * reason, `{ given: <why> }` once too many went back in a row. `redact` is the job's own redactor: a patch that holds one of its secrets is
	 * refused whole, never cut, since a cut patch would be another change. Throws where the forge could not be read.
	 */
	async function propose({ kind, repo, target, patch, redact = null }) {
		const f = forgeOf(kind);
		const at = { kind, repo, branch: target?.type === "issue" ? issueBranch(target.number) : `pull-${target?.number}` };
		const back = async (word, say) => {
			const times = await ledger.tried(at);
			log("protected_change_sent_back", { why: word, times });
			return times > PROTECTED_TRIES_MAX ? { given: say } : { sentBack: sentBackText(say), change: { v: 1, step: "sent-back", why: word, files: [] } };
		};
		if (!(target?.type === "issue" || target?.type === "pull_request") || !Number.isSafeInteger(target.number)) return { given: "this run is on no issue and no pull request." };
		if (f === null) return { given: "this forge has no worker that applies one." };
		if (typeof patch !== "string") return back("missing", "No patch came with the request.");
		if (typeof redact !== "function" || redact(patch) !== patch) return back("secret", "The patch holds a secret of this job, or could not be checked for one. Name the secret by its reference and never by its value.");
		const { request, token } = await f.reads(repo);
		const pr = await pullOf(f, { repo, target, branch: at.branch }, request);
		if (pr.no) return back(`pull-request-${pr.no}`, NO_PULL[pr.no]);
		try {
			const change = await judge(f, { kind, repo, target, pr, patch, token });
			await ledger.triesOver(at);
			const lacks = await lacksOf(f, change);
			return { change: lacks === null ? change : { ...change, last: { word: lacks, at: now() } } };
		} catch (error) {
			if (error instanceof PatchRefusal) return back(error.word, error.say);
			throw error;
		}
	}

	const note = (request, to) => approvals.noteChange({ requestId: request.requestId, to });
	/**
	 * Ask the person again, with the change as it stands and why. Each asking has its number and its time, `again: { n, at }` (issue #1856): the
	 * change itself may be a new one by now, so they are read from the one that is kept. Where no person is at the other end of this try
	 * (`watched`), they are told, once for each asking: the first message about this request was its number 0.
	 */
	const askAgain = async (request, change, last, watched) => {
		const { by: _by, approvedAt: _at, commit: _commit, tried: _tried, ...asked } = change;
		const out = await note(request, (now_) => (now_?.step === "applying" ? { change: { ...asked, step: "ask", last: { word: last, at: now() }, again: { n: (againOf(now_)?.n ?? 0) + 1, at: now() } }, reopen: true } : null));
		if (out.ok) {
			log("protected_change_asked_again", { why: last });
			if (!watched) try { await askedAgain({ runId: request.runId, requestId: request.requestId, n: againOf(changeOf(out.request)).n }); } catch (error) { log("protected_change_untold", { code: error?.code ?? "error" }); }
		}
		return { step: "ask", last };
	};

	/**
	 * A person's approval, `by` their name on the console and `digest` what they looked at. The request is taken first, in one step that
	 * refuses anything but that very change still waiting, and only then is anything written. Safe to ask twice. `watched` as `carry` has it.
	 */
	async function apply({ requestId, digest, by, watched = false }) {
		if (!DIGEST.test(digest ?? "") || !BY.test(by ?? "")) return { refused: "invalid" };
		const read = await approvals.read(requestId);
		if (read.error) throw new Error("the approval could not be read");
		const had = changeOf(read.request);
		if (!read.ok || had === null) return { refused: "gone" };
		let request = read.request;
		if (request.state === "pending") {
			const live = await stands(request);
			if (live?.ok !== true) {
				if (live?.refused === "approval-policy-changed") return { refused: "policy" };
				throw new Error("the triggers file could not be judged");
			}
			const taken = await approvals.approveChange({
				requestId, actor: { kind: by === "panel" ? "panel" : "operator", id: hash(by) },
				judge: (_, change) => (change?.step === "ask" && change.digest === digest && changeDigest(change) === digest ? { ...change, step: "applying", by, approvedAt: now(), last: undefined } : null),
			});
			if (taken.error) throw new Error("the approval could not be written");
			if (!taken.ok) return { refused: taken.refused === "moved" ? "changed" : "answered" };
			request = taken.request;
			// The deadline came first: the store wrote its own decline.
			if (changeOf(request)?.step !== "applying") return { refused: "answered" };
		} else if (request.state !== "decided" || had.digest !== digest || had.by !== by || !["applying", "applied", "going"].includes(had.step)) return { refused: "answered" };
		return carry(request, { watched });
	}

	/**
	 * Take an approved change on from where it stands. Answers `{ step }`; a throw leaves the step as it was, for the next minute. `watched` where a
	 * person is waiting for this very answer, and so sees what came of it.
	 */
	async function carry(request, { watched = false } = {}) {
		const change = changeOf(request);
		if (change === null || request.state !== "decided") return { step: null };
		if (change.step === "applying") return push(request, change, watched);
		if (change.step === "applied") return await watch(request, change);
		if (change.step === "going" || change.step === "sent-back") { await goOn(request); return { step: change.step, queued: true }; }
		return { step: change.step };
	}

	/**
	 * What stands on the branch now, by the jobs' own read token: `{ tip, has(commit) }`. `gone` is the head to read where the branch is no more. `only` are the
	 * commits it is asked about: nothing is fetched where the tip is all of them.
	 */
	const lookOn = (forge, repo, branch, token, gone = null, { depth = undefined, only = null } = {}) => scratch({ remoteUrl: forge.remoteUrl(repo), token }, async (git) => {
		const tip = (await branchTip(git, branch)) ?? gone;
		const there = tip === null ? new Set() : only?.every((commit) => commit === tip) ? new Set([tip]) : await commitsUnder(git, tip, depth);
		return { tip, has: (commit) => commit !== undefined && there.has(commit) };
	});
	/** The same with the pull request `pr`'s own state: `{ tip, has, over, merged }`. A merged branch is often deleted, and its head still says what went in. */
	async function lookWith(forge, repo, branch, pr) {
		const reads = await forge.reads(repo);
		const state = await forge.read.pullRequestStateOf({ request: reads.request, repo, number: pr });
		if (state === null) throw new Error("the pull request could not be read");
		return { ...(await lookOn(forge, repo, branch, reads.token, state.merged ? (state.head ?? null) : null)), merged: state.merged === true, over: state.merged === true || state.closed === true };
	}
	/**
	 * Which of the applied `entries` of one pull request its branch does not hold any more, since somebody pushed over them. Null of a pull request that is
	 * over. The branch itself is asked, never the pull request's head, which may name a commit that a push has just taken away. One that seems gone is looked
	 * for deeper before anybody hears it.
	 */
	async function droppedOf(forge, { repo, branch, pr }, entries) {
		const reads = await forge.reads(repo);
		const state = await forge.read.pullRequestStateOf({ request: reads.request, repo, number: pr });
		if (state === null) throw new Error("the pull request could not be read");
		if (state.merged === true || state.closed === true) return null;
		let left = entries;
		for (const depth of [undefined, GONE_LOOK_DEPTH]) {
			if (left.length === 0) break;
			const seen = await lookOn(forge, repo, branch, reads.token, null, { depth, only: left.map((c) => c.commit) });
			left = seen.tip === null ? [] : left.filter((c) => !seen.has(c.commit));
		}
		return left;
	}
	const isIt = (c) => (x) => x.requestId === c.requestId && x.commit === c.commit;

	/** `entry`'s commit is on the branch: its rows in the audit log first, so none can be lost, and then its place among what stands. */
	async function landed(at, entry, held) {
		if (entry.state !== "applying") return;
		for (const file of entry.files) audit({ kind: "change-applied", by: entry.by, repo: at.repo, pr: entry.pr, path: file.path, commit: entry.commit });
		await ledger.edit(at, (list) => list.map((c) => (isIt(entry)(c) && c.state === "applying" ? { ...c, state: "applied", last: undefined } : c)), held);
		log("protected_change_applied", { files: entry.files.length });
	}
	/** Take out the tries of `requestId` that can land no more: a push names the commit the branch must be at, and it is not at that one. */
	const forget = (at, requestId, tip, held) => ledger.edit(at, (list) => list.filter((c) => c.requestId !== requestId || c.state !== "applying" || c.parent === tip), held);

	async function push(request, change, watched) {
		const at = { kind: change.kind, repo: change.repo, branch: change.branch };
		const held = await ledger.hold(at);
		if (held === null) return { step: "applying", busy: true };
		try {
			// As it is now: whoever had the branch before may have taken this very change on, or given it back to its person.
			const read = await approvals.read(request.requestId);
			if (read.error) throw new Error("the approval could not be read");
			const is = changeOf(read.request);
			if (read.request?.state !== "decided" || is?.step !== "applying" || is.approvedAt !== change.approvedAt) return { step: is?.step ?? null };
			return await pushHeld(read.request, is, at, held, watched);
		} finally {
			await held.release();
		}
	}

	async function pushHeld(request, change, at, held, watched) {
		const { repo, branch } = change;
		// A forge that is off for this now is still read: what was pushed before stands there.
		const forge = Object.hasOwn(forges, change.kind) ? forges[change.kind] : null;
		const tried = async () => (await ledger.list(at)).filter((c) => c.requestId === request.requestId && (c.state === "applying" || c.state === "applied"));
		const stood = async (entry) => {
			await landed(at, entry, held);
			await note(request, (is) => (is?.step === "applying" ? { change: { ...is, step: "applied", by: entry.by, commit: entry.commit, appliedAt: now(), last: undefined } } : null));
			return { step: "applied", commit: entry.commit };
		};
		/** What came of the tries before this one: the one that stands on the branch, or null with every other taken out that can land no more. Throws where nobody could read it. */
		const before = async (entries) => {
			if (entries.length === 0) return null;
			if (forge === null) throw new Error("no forge reads the branch");
			const seen = await lookWith(forge, repo, branch, change.pr);
			const there = entries.find((c) => seen.has(c.commit));
			if (there === undefined) await forget(at, request.requestId, seen.tip, held);
			return there ?? null;
		};
		try {
			const there = await before(await tried());
			if (there !== null) return await stood(there);
			const f = forgeOf(change.kind);
			if (f === null) return await askAgain(request, change, "identity", watched);
			// A gate that was switched off since the person's press stops it too. What nobody could judge is tried again.
			const live = await stands(request);
			if (live?.ok !== true) {
				if (live?.refused === "approval-policy-changed") return await askAgain(request, change, "policy", watched);
				throw new Error("the triggers file could not be judged");
			}
			const reads = await f.reads(repo);
			const pr = await pullOf(f, { repo, target: change.target, branch, number: change.pr }, reads.request);
			if (pr.no) return await askAgain(request, change, "closed", watched);
			const token = await f.mint(repo, { workflows: inWorkflows(change.files) });
			if (token === null) return await askAgain(request, change, (await lacksOf(f, change)) ?? "identity", watched);
			const entry = { requestId: request.requestId, runId: request.runId, pr: change.pr, parent: change.head, digest: change.digest, at: change.approvedAt, by: change.by, state: "applying", files: same(change.files), added: change.added, removed: change.removed };
			const out = await scratch({ remoteUrl: f.remoteUrl(repo), token }, async (git) => {
				const tip = await branchTip(git, branch);
				if (tip !== change.head) return { moved: tip };
				const { tree, files } = await judgePatch(git, { head: change.head, patch: change.patch, floor: floor() });
				// The files that would be committed are the ones the person was shown, whatever the record says of itself.
				if (changeDigest({ ...change, files }) !== change.digest) return { moved: tip };
				return pushCommit(git, {
					branch, parent: change.head, tree, at: change.approvedAt, message: applyMessage({ files, by: change.by, head: change.head }),
					// Written down before it is pushed: whoever finds this commit on the branch finds who approved it.
					recorded: (commit) => { entry.commit = commit; return ledger.edit(at, (list) => [...list.filter((c) => !isIt(entry)(c)), entry], held); },
				});
			});
			if (out.applied === true) return await stood({ ...entry, commit: out.commit });
			// The branch was read after the push, or none was tried: this one is not there and never will be.
			await ledger.edit(at, (list) => list.filter((c) => !isIt(entry)(c)), held);
			if (out.refused) return await askAgain(request, change, out.refused, watched);
			await forget(at, request.requestId, out.moved, held);
			return await shownAgain(request, change, f, reads, watched);
		} catch (error) {
			log("protected_change_push_failed", { code: error?.code ?? "error" });
			if (now() - change.approvedAt < APPLY_TRY_MS) throw error;
			// Its person gets it back. What they read of the branch is what was read there, and a try whose end nobody saw stays written down.
			const entries = await tried();
			let word = "unreached";
			try {
				const there = await before(entries);
				if (there !== null) return await stood(there);
			} catch { word = "unread"; }
			await ledger.edit(at, (list) => (list.some((c) => c.requestId === request.requestId && c.state === "applying") ? list.map((c) => (c.requestId === request.requestId && c.state === "applying" ? { ...c, last: { word, at: now() } } : c)) : null), held);
			return askAgain(request, change, word, watched);
		}
	}

	/** The branch moved before the change was on it: nothing was applied, and its person sees what it would do now, or pi makes it again. */
	async function shownAgain(request, change, f, reads, watched) {
		const pr = await pullOf(f, { repo: change.repo, target: change.target, branch: change.branch, number: change.pr }, reads.request);
		if (pr.no) return askAgain(request, change, "closed", watched);
		try {
			return await askAgain(request, await judge(f, { ...change, pr, token: reads.token }), "moved", watched);
		} catch (error) {
			if (!(error instanceof PatchRefusal)) throw error;
			const out = await note(request, (is) => (is?.step === "applying" ? { change: { ...is, step: "sent-back", why: error.word }, sentBack: movedBackText(error.say) } : null));
			if (out.ok) await goOn(out.request);
			return { step: "sent-back", why: error.word };
		}
	}

	/** The checks of the applied commit, looked at once a minute; pi goes on once they are over, or once the wait is. */
	async function watch(request, change) {
		const f = forgeOf(change.kind);
		const waited = now() - change.appliedAt;
		const undone = (await ledger.list(change)).some((c) => c.requestId === request.requestId && c.commit === change.commit && c.state === "taken-back");
		let word = null;
		let seen = null;
		if (!undone) {
			try {
				if ((await droppedOf(f, change, [change]))?.length > 0) word = "dropped";
				const { request: ask } = await f.reads(change.repo);
				const checks = word !== null ? { state: null } : await f.read.checksStateOf({ request: ask, repo: change.repo, sha: change.commit, required: null, pullRequest: change.pr });
				seen = hash(JSON.stringify([checks.state, checks.names]));
				// A pass counts once two looks see the same checks passed: a job that waits on another is not listed yet.
				if (checks.state === "failed" || (checks.state === "passed" && change.checksSeen === seen)) word = checks.state;
				else if (["none", "unreadable"].includes(checks.state) && waited >= CHECKS_START_MS) word = checks.state;
			} catch (error) { if (waited < CHECKS_WAIT_MS) throw error; word = "unreadable"; }
			if (word === null && waited >= CHECKS_WAIT_MS) word = "waiting";
			if (word === null) {
				if (seen !== change.checksSeen) await note(request, (is) => (is?.step === "applied" ? { change: { ...is, checksSeen: seen } } : null));
				return { step: "applied" };
			}
		}
		const out = await note(request, (is) => (is?.step === "applied" ? { change: { ...is, step: "going", checks: undone ? "taken-back" : word }, text: appliedText({ commit: change.commit, branch: change.branch, checks: word, undone }) } : null));
		if (!out.ok) return { step: "applied" };
		await ledger.edit(change, (list) => (list.some((c) => c.requestId === request.requestId) ? list.map((c) => (c.requestId === request.requestId ? { ...c, went: now(), ...(word === "dropped" && c.state === "applied" ? { last: { word, at: now() } } : {}) } : c)) : null)).catch(() => {});
		await goOn(out.request);
		return { step: "going", queued: true };
	}

	/**
	 * Take an applied change back until the merge: one commit more that puts the files as they were, and only where they still are what was approved.
	 * `commit` is the one the person looked at. Never a forced push, and nothing of what pi did since is touched.
	 */
	async function takeBack({ kind, repo, branch, requestId, commit, by }) {
		const f = forgeOf(kind);
		if (f === null || !BY.test(by ?? "") || !JOB_BRANCH_RE.test(branch ?? "")) return { refused: "invalid" };
		const at = { kind, repo, branch };
		// Written down before anything is tried, so that no merge goes on their earlier yes while this waits its turn, or after it came to nothing.
		await ledger.edit(at, (list) => (list.some((c) => c.requestId === requestId && c.commit === commit && c.state === "applied" && c.back === undefined) ? list.map((c) => (c.requestId === requestId && c.commit === commit ? { ...c, back: now() } : c)) : null));
		const held = await ledger.hold(at);
		// Nothing else asks for it again, so its job does.
		if (held === null) throw new Error("another worker writes to the branch now");
		try { return await takeBackHeld(f, at, { requestId, commit, by }, held); } finally { await held.release(); }
	}

	/** `entry`'s take back is on the branch, by `undo`: its rows in the audit log, and then its place. */
	async function wentBack(at, entry, undo, held) {
		for (const file of entry.files) audit({ kind: "change-taken-back", by: undo.by, repo: at.repo, pr: entry.pr, path: file.path, commit: undo.commit });
		await ledger.edit(at, (list) => list.map((c) => (isIt(entry)(c) && c.state !== "taken-back" ? { ...c, state: "taken-back", undo, last: undefined } : c)), held);
		log("protected_change_taken_back", { files: entry.files.length });
		return { step: "taken-back", commit: undo.commit };
	}

	async function takeBackHeld(f, at, { requestId, commit, by }, held) {
		const { repo, branch } = at;
		const entry = (await ledger.list(at)).find((c) => c.requestId === requestId && c.commit === commit);
		if (entry === undefined) return { refused: "gone" };
		if (entry.state === "taken-back") return { step: "taken-back", commit: entry.undo?.commit ?? null };
		if (entry.state === "applying") return { refused: "applying" };
		const mine = (c) => c.requestId === requestId && c.commit === commit && c.state !== "taken-back";
		const leave = async (word, undo = undefined) => {
			await ledger.edit(at, (list) => list.map((c) => (mine(c) ? { ...c, state: "applied", undo, last: { word, at: now() } } : c)), held);
			return { refused: word };
		};
		const seen = await lookWith(f, repo, branch, entry.pr);
		// An earlier try of it may have got through unheard.
		if (seen.has(entry.undo?.commit)) return wentBack(at, entry, entry.undo, held);
		if (seen.merged) return leave("merged");
		if (seen.over || seen.tip === null) return leave("closed");
		const token = await f.mint(repo, { workflows: inWorkflows(entry.files) });
		if (token === null) return leave("identity", entry.undo?.parent === seen.tip ? entry.undo : undefined);
		// One that may still land is made again as it was, so there is one commit of it at most. Any other is this person's own.
		const asked = entry.undo?.commit !== undefined && entry.undo.parent === seen.tip ? entry.undo : { by, at: now() };
		const undo = { by: asked.by, at: asked.at };
		const out = await scratch({ remoteUrl: f.remoteUrl(repo), token }, async (git) => {
			const tip = await branchTip(git, branch);
			if (tip === null) return { refused: "closed" };
			const tree = await takeBackTree(git, { tip, parent: entry.parent, files: entry.files });
			if (tree === null) return { refused: (await commitsUnder(git, tip, GONE_LOOK_DEPTH)).has(entry.commit) ? "changed-since" : "dropped" };
			undo.parent = tip;
			return pushCommit(git, {
				branch, parent: tip, tree, at: asked.at, message: takeBackMessage({ files: entry.files, by: asked.by, commit: entry.commit }),
				recorded: (made) => { undo.commit = made; return ledger.edit(at, (list) => (list.some(mine) ? list.map((c) => (mine(c) ? { ...c, state: "undoing", undo: { ...undo }, last: undefined } : c)) : null), held); },
			});
		});
		if (out.refused) return leave(out.refused);
		if (out.applied !== true) return leave("moved");
		return wentBack(at, entry, { ...undo, commit: out.commit }, held);
	}

	/** A take back whose job came to its last try: where nothing of it was ever pushed the page says so and offers it again. `settle` does that for the rest. */
	const gaveUp = ({ kind, repo, branch, requestId, commit }) => ledger.edit({ kind, repo, branch }, (list) => {
		const it = list.find((c) => c.requestId === requestId && c.commit === commit && c.state === "applied" && c.undo === undefined);
		return it === undefined ? null : list.map((c) => (c === it ? { ...c, last: { word: "unreached", at: now() } } : c));
	});

	/**
	 * One minute's look at the branches with a push whose end nobody saw, from any worker that reads their forge. Never throws; one that could not be read is
	 * looked at again. It writes to no branch.
	 */
	async function settle() {
		let looked = 0;
		try {
			for (const at of await ledger.toLookAt(Object.keys(forges))) {
				try { if (await settleOne(at)) looked += 1; } catch (error) { log("protected_change_look_failed", { code: error?.code ?? "error" }); }
			}
		} catch (error) { log("protected_change_look_failed", { code: error?.code ?? "error" }); }
		return looked;
	}

	async function settleOne(at) {
		const held = await ledger.hold(at);
		if (held === null) return false;
		try {
			for (const pr of new Set((await ledger.list(at)).filter(isOpen).map((c) => c.pr))) {
				const seen = await lookWith(forges[at.kind], at.repo, at.branch, pr);
				for (const c of (await ledger.list(at)).filter((x) => isOpen(x) && x.pr === pr)) await (c.state === "applying" ? settleApplying(at, c, seen, held) : settleUndoing(at, c, seen, held));
			}
			const open = (await ledger.list(at)).filter(isOpen);
			if (open.length === 0) await ledger.lookAgain(at, null);
			else if (open.every((c) => now() - (c.state === "applying" ? c.at : c.undo.at) >= LOOK_OFTEN_MS)) await ledger.lookAgain(at, now() + LOOK_SELDOM_MS);
			return true;
		} finally {
			await held.release();
		}
	}

	async function settleApplying(at, c, seen, held) {
		const told = (word) => note(c, (is, request) => (request.state === "pending" && is?.step === "ask" && is.last?.word === "unread" ? { change: { ...is, last: { word, at: now() } } } : null));
		if (seen.has(c.commit)) {
			await landed(at, c, held);
			// Its person was asked again, since nobody could say this. They approved these very lines, so that approval stands and the run goes on.
			await approvals.approveChange({
				requestId: c.requestId, actor: { kind: c.by === "panel" ? "panel" : "operator", id: hash(c.by) },
				judge: (_, is) => (is?.step === "ask" && is.digest === c.digest ? { ...is, step: "applying", by: c.by, approvedAt: c.at, last: undefined } : null),
			});
			return;
		}
		if (seen.over || seen.tip !== c.parent) {
			await ledger.edit(at, (list) => list.filter((x) => !(isIt(c)(x) && x.state === "applying")), held);
			await told(seen.over ? "closed" : "unreached");
			return;
		}
		if (c.last?.word === "unread") await ledger.edit(at, (list) => list.map((x) => (isIt(c)(x) && x.state === "applying" ? { ...x, last: { word: "unreached", at: now() } } : x)), held);
		await told("unreached");
	}

	async function settleUndoing(at, c, seen, held) {
		if (seen.has(c.undo.commit)) return void (await wentBack(at, c, c.undo, held));
		const back = (over) => ledger.edit(at, (list) => list.map((x) => (isIt(c)(x) && x.state !== "taken-back" ? { ...x, state: "applied", ...over } : x)), held);
		if (seen.over || seen.tip !== c.undo.parent) return void (await back({ undo: undefined, last: c.last ?? { word: seen.merged ? "merged" : seen.over ? "closed" : "unreached", at: now() } }));
		if (c.state === "undoing" && now() - c.undo.at >= TAKE_BACK_TRY_MS) await back({ last: { word: "unreached", at: now() } });
	}

	/**
	 * After a run on an item has ended, since it may have pushed over what a person approved there: whether each applied change still stands on its branch, for
	 * whoever reads that it does (`last`, the word `dropped`). Nothing for an item without one. Never throws; one that could not be read is as it was.
	 */
	async function look({ kind, repo, target }) {
		if (forgeOf(kind) === null || !["issue", "pull_request"].includes(target?.type) || !Number.isSafeInteger(target.number)) return;
		try {
			const all = (await ledger.on({ kind, repo, number: target.number })).filter((c) => c.state === "applied" && c.undo === undefined && !["merged", "closed"].includes(c.last?.word));
			for (const [branch, pr] of new Map(all.map((c) => [`${c.branch} ${c.pr}`, [c.branch, c.pr]])).values()) {
				const mine = all.filter((c) => c.branch === branch && c.pr === pr);
				const dropped = await droppedOf(forgeOf(kind), { repo, branch, pr }, mine);
				if (dropped === null) continue;
				const moved = mine.filter((c) => dropped.includes(c) !== (c.last?.word === "dropped"));
				if (moved.length > 0) await ledger.edit({ kind, repo, branch }, (list) => list.map((c) => (c.state === "applied" && moved.some((m) => isIt(m)(c)) ? { ...c, last: c.last?.word === "dropped" ? undefined : { word: "dropped", at: now() } } : c)));
			}
		} catch (error) { log("protected_change_look_failed", { code: error?.code ?? "error" }); }
	}

	return {
		propose, apply, carry, takeBack, gaveUp, settle, look,
		/** Whether any branch has a push whose end nobody saw. A Valkey error throws. */
		anyOpen: () => ledger.anyOpen(),
		/** Whether the worker itself put `head` on the branch for a person: a follow-up reads it as the jobs' own, and it spends no round. Unreadable is no. */
		ownCommit: async ({ kind, repo, branch, head }) => { try { return isOwnCommit(await ledger.list({ kind, repo, branch }), head); } catch { return false; } },
		/**
		 * The commits this worker put on the branch of a job's item for a person, the oldest first: `[{ branch, commit, undone }]`, or null where they could
		 * not be read. One that is on its way is among them: whoever is told of it fetches the branch before they push. For a run that waited in its
		 * sandbox meanwhile (issue #1567), whose clone knows of none of it. `sure` leaves out what is on its way, for what a clone made now is sure to
		 * have: written down before its push, such a commit may still come after the clone.
		 */
		placed: async ({ kind, repo, target }, { sure = false } = {}) => {
			if (!["issue", "pull_request"].includes(target?.type) || !Number.isSafeInteger(target.number)) return [];
			try {
				const mine = (c) => (target.type === "issue" ? c.branch === issueBranch(target.number) : c.pr === target.number);
				return (await ledger.on({ kind, repo, number: target.number })).filter(mine).flatMap((c) => [...(c.last?.word === "dropped" || (c.state === "applying" && (sure || c.last?.word === "unreached")) ? [] : [{ branch: c.branch, commit: c.commit, undone: false }]), ...(!["undoing", "taken-back"].includes(c.state) || (sure && c.state === "undoing") ? [] : [{ branch: c.branch, commit: c.undo.commit, undone: true }])]);
			} catch { return null; }
		},
		/**
		 * Whether a person asked for a change on that pull request to go back and it has not. One whose commit a later push had taken off the branch when they
		 * asked is gone already, so nothing is left to wait for. Its lines stay unseen (`seenByAPerson`), so the same ones come back only by a new yes.
		 * A Valkey error throws.
		 */
		backAsked: async ({ kind, repo, branch, pr }) => (await ledger.list({ kind, repo, branch })).some((c) => c.pr === pr && backAskedFor(c) && !(c.state === "applied" && c.undo === undefined && c.last?.word === "dropped")),
		/** `seenByAPerson` for one pull request, or null where nothing was approved on its branch or it could not be read. */
		seen: async ({ kind, repo, branch, pr }) => { try { const changes = await ledger.list({ kind, repo, branch }); return changes.length === 0 ? null : seenByAPerson(changes, pr); } catch { return null; } },
	};
}
