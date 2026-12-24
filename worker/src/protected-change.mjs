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
 */
import { createHash } from "node:crypto";
import { changeOf } from "./approval-state.mjs";
import { JOB_BRANCH_RE, applyMessage, branchTip, holdsCommit, pushCommit, takeBackMessage, takeBackTree } from "./protected-apply.mjs";
import { protectedChangeOff } from "./protected-change-forges.mjs";
import { PROTECTED_TRIES_MAX, isOwnCommit, seenByAPerson } from "./protected-change-store.mjs";
import { PatchRefusal, changeDigest, judgePatch, withScratchRepo } from "./protected-patch.mjs";
import { reachOf } from "./protected-reach.mjs";
import { issueBranch } from "./branch.mjs";

/** How long pi waits for the checks of the applied commit, and how long for a first one to be reported. */
export const CHECKS_WAIT_MS = 120 * 60_000;
export const CHECKS_START_MS = 10 * 60_000;
/** How long an approved change whose push keeps failing stays taken before its person is asked again. */
export const APPLY_TRY_MS = 15 * 60_000;
/** Why a person is asked again, or a take back was not done, one word each. The console holds the sentences. */
export const CHANGE_LAST = Object.freeze(["moved", "identity", "closed", "unreached", "changed-since", "merged"]);

const hash = (value) => createHash("sha256").update(value).digest("hex");
const WORKFLOW_DIR = ".github/workflows/";
const DIGEST = /^[0-9a-f]{64}$/;
const BY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const same = (files) => files.map((f) => ({ path: f.path, before: f.before, after: f.after }));

/** What pi is told when the change stands on the branch. */
export function appliedText({ commit, branch, checks, undone = false }) {
	const short = commit.slice(0, 12);
	if (undone) return `A person approved your change, it stood on ${branch} as commit ${short}, and a person took it back since. The files are as they were. Fetch the branch before you go on, and do not propose the same change again.`;
	const said = { passed: "The checks on it passed.", failed: "Checks on it failed: read them and go on from there.", none: "No check was reported on it.", unreadable: "Its checks could not be read.", waiting: "Its checks were still running after two hours." }[checks];
	return `A person approved your change and it stands on ${branch} as commit ${short}, exactly as you proposed it. Fetch the branch before you go on, and do not push those files yourself. ${said}`;
}
export const sentBackText = (say) => `Your patch was not shown to a person, and nothing was changed: ${say} Make a new patch and call request_approval again, or go on without it and say so.`;

/**
 * `forges[kind]` is `{ reads(repo), read, selfId(), remoteUrl(repo), mint(repo, { workflows }) }`: the merge gate's own reads with the jobs' token, and `mint` the
 * merge identity's token for one repository, `null` where there is none or it has no right to write a workflow file. `approvals` is the
 * approval store, `ledger` protected-change-store.mjs, `goOn(request)` queues the run that goes on, `audit(row)` writes the row that
 * names the person, the file and the commit. `stands(request)` is the approval gate's own look at the triggers file, asked before an approval is
 * taken, so a gate that was switched off or changed since approves nothing. `off(kind)` is why a forge does none of this. `scratch` takes the tests' git.
 */
export function makeProtectedChanges({ approvals, ledger, forges, goOn, stands = async () => ({ ok: true }), off = protectedChangeOff, audit = () => {}, now = () => Date.now(), log = () => {}, scratch = withScratchRepo }) {
	const forgeOf = (kind) => (Object.hasOwn(forges, kind) && off(kind) === null ? forges[kind] : null);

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

	/** Judge `patch` at a head with the jobs' own read token. */
	const judge = (f, { kind, repo, target, pr, patch, token }) => scratch({ remoteUrl: f.remoteUrl(repo), token }, async (git) => kept({ kind, repo, target, pr, patch, files: (await judgePatch(git, { head: pr.head, patch })).files }));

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
			return { change };
		} catch (error) {
			if (error instanceof PatchRefusal) return back(error.word, error.say);
			throw error;
		}
	}

	const note = (request, to) => approvals.noteChange({ requestId: request.requestId, to });
	/** Ask the person again, with the change as it stands and why. */
	const askAgain = async (request, change, last) => {
		const { by: _by, approvedAt: _at, commit: _commit, tried: _tried, ...asked } = change;
		const out = await note(request, (now_) => (now_?.step === "applying" ? { change: { ...asked, step: "ask", last: { word: last, at: now() } }, reopen: true } : null));
		if (out.ok) log("protected_change_asked_again", { why: last });
		return { step: "ask", last };
	};

	/**
	 * A person's approval, `by` their name on the console and `digest` what they looked at. The request is taken first, in one step that
	 * refuses anything but that very change still waiting, and only then is anything written. Safe to ask twice.
	 */
	async function apply({ requestId, digest, by }) {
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
		return carry(request);
	}

	/** Take an approved change on from where it stands. Answers `{ step }`; a throw leaves the step as it was, for the next minute. */
	async function carry(request) {
		const change = changeOf(request);
		if (change === null || request.state !== "decided") return { step: null };
		if (change.step === "applying") return push(request, change);
		if (change.step === "applied") return await watch(request, change);
		if (change.step === "going" || change.step === "sent-back") { await goOn(request); return { step: change.step, queued: true }; }
		return { step: change.step };
	}

	async function push(request, change) {
		const { kind, repo, branch } = change;
		const f = forgeOf(kind);
		if (f === null) return askAgain(request, change, "identity");
		const at = { kind, repo, branch };
		const reads = await f.reads(repo);
		const pr = await pullOf(f, { repo, target: change.target, branch, number: change.pr }, reads.request);
		const listed = (await ledger.list(at)).find((c) => c.requestId === request.requestId && c.at === change.approvedAt) ?? null;
		// Closed or merged, and this worker never got as far as a push: nothing was written and nothing will be.
		if (pr.no && listed === null) return askAgain(request, change, "closed");
		const token = await f.mint(repo, { workflows: change.files.some((x) => x.path.startsWith(WORKFLOW_DIR)) });
		if (token === null) return askAgain(request, change, "identity");
		let out;
		try {
			out = await scratch({ remoteUrl: f.remoteUrl(repo), token }, async (git) => {
				const tip = await branchTip(git, branch);
				if (tip !== change.head) return listed !== null && tip !== null && (await holdsCommit(git, { tip, commit: listed.commit })) ? { applied: true, commit: listed.commit } : { moved: tip };
				if (pr.no) return { refused: "closed" };
				const { tree, files } = await judgePatch(git, { head: change.head, patch: change.patch });
				if (changeDigest({ ...change, files }) !== change.digest) return { moved: tip };
				return pushCommit(git, {
					branch, parent: change.head, tree, at: change.approvedAt, message: applyMessage({ files, by: change.by, head: change.head }),
					// Written down before it is pushed: whoever finds this commit on the branch finds who approved it.
					recorded: (commit) => ledger.edit(at, (list) => [...list.filter((c) => c.requestId !== request.requestId), { requestId: request.requestId, runId: request.runId, pr: change.pr, parent: change.head, commit, at: change.approvedAt, by: change.by, state: "applying", files: same(change.files), added: change.added, removed: change.removed }]),
				});
			});
		} catch (error) {
			log("protected_change_push_failed", { code: error?.code ?? "error" });
			if (now() - change.approvedAt < APPLY_TRY_MS) throw error;
			await ledger.edit(at, (list) => list.filter((c) => c.requestId !== request.requestId || c.state !== "applying"));
			return askAgain(request, change, "unreached");
		}
		if (out.applied !== true) await ledger.edit(at, (list) => list.filter((c) => c.requestId !== request.requestId || c.state !== "applying"));
		if (out.refused) return askAgain(request, change, out.refused);
		if (out.applied !== true) return shownAgain(request, change, f, reads);
		await ledger.edit(at, (list) => list.map((c) => (c.requestId === request.requestId && c.state === "applying" ? { ...c, state: "applied" } : c)));
		const noted = await note(request, (is) => (is?.step === "applying" ? { change: { ...is, step: "applied", commit: out.commit, appliedAt: now() } } : null));
		if (noted.ok) {
			log("protected_change_applied", { files: change.files.length });
			for (const file of change.files) audit({ kind: "change-applied", by: change.by, repo, pr: change.pr, path: file.path, commit: out.commit });
		}
		return { step: "applied", commit: out.commit };
	}

	/** The branch moved before the change was on it: nothing was applied, and its person sees what it would do now, or pi makes it again. */
	async function shownAgain(request, change, f, reads) {
		const pr = await pullOf(f, { repo: change.repo, target: change.target, branch: change.branch, number: change.pr }, reads.request);
		if (pr.no) return askAgain(request, change, "closed");
		try {
			return await askAgain(request, await judge(f, { ...change, pr, token: reads.token }), "moved");
		} catch (error) {
			if (!(error instanceof PatchRefusal)) throw error;
			const out = await note(request, (is) => (is?.step === "applying" ? { change: { ...is, step: "sent-back", why: error.word }, sentBack: sentBackText(`a person approved it, and the branch moved before it was applied. ${error.say}`) } : null));
			if (out.ok) await goOn(out.request);
			return { step: "sent-back", why: error.word };
		}
	}

	/** The checks of the applied commit, looked at once a minute; pi goes on once they are over, or once the wait is. */
	async function watch(request, change) {
		const f = forgeOf(change.kind);
		const waited = now() - change.appliedAt;
		const undone = (await ledger.list(change)).some((c) => c.requestId === request.requestId && c.state === "taken-back");
		let word = null;
		let seen = null;
		if (!undone) {
			try {
				const { request: ask } = await f.reads(change.repo);
				const checks = await f.read.checksStateOf({ request: ask, repo: change.repo, sha: change.commit, required: null, pullRequest: change.pr });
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
		await ledger.edit(change, (list) => (list.some((c) => c.requestId === request.requestId) ? list.map((c) => (c.requestId === request.requestId ? { ...c, went: now() } : c)) : null)).catch(() => {});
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
		const entry = (await ledger.list(at)).find((c) => c.requestId === requestId && c.commit === commit);
		if (entry === undefined) return { refused: "gone" };
		if (entry.state === "taken-back") return { step: "taken-back", commit: entry.undo?.commit ?? null };
		if (entry.state === "applying") return { refused: "applying" };
		const mine = (c) => c.requestId === requestId && c.commit === commit && c.state !== "taken-back";
		const leave = async (word) => {
			await ledger.edit(at, (list) => list.map((c) => (mine(c) ? { ...c, state: "applied", undo: undefined, last: { word, at: now() } } : c)));
			return { refused: word };
		};
		const reads = await f.reads(repo);
		const state = await f.read.pullRequestStateOf({ request: reads.request, repo, number: entry.pr });
		if (state === null) throw new Error("the pull request could not be read");
		const token = state.merged || state.closed ? null : await f.mint(repo, { workflows: entry.files.some((x) => x.path.startsWith(WORKFLOW_DIR)) });
		if (state.merged) return leave("merged");
		if (state.closed) return leave("closed");
		if (token === null) return leave("identity");
		const asked = entry.undo ?? { by, at: now() };
		const out = await scratch({ remoteUrl: f.remoteUrl(repo), token }, async (git) => {
			const tip = await branchTip(git, branch);
			if (tip === null) return { refused: "closed" };
			if (asked.commit !== undefined && (tip === asked.commit || (await holdsCommit(git, { tip, commit: asked.commit })))) return { applied: true, commit: asked.commit };
			const tree = await takeBackTree(git, { tip, parent: entry.parent, files: entry.files });
			if (tree === null) return { refused: "changed-since" };
			return pushCommit(git, { branch, parent: tip, tree, at: asked.at, message: takeBackMessage({ files: entry.files, by: asked.by, commit: entry.commit }), recorded: (made) => ledger.edit(at, (list) => (list.some(mine) ? list.map((c) => (mine(c) ? { ...c, state: "undoing", undo: { by: asked.by, at: asked.at, commit: made }, last: undefined } : c)) : null)) });
		});
		if (out.refused) return leave(out.refused);
		if (out.applied !== true) return leave("moved");
		await ledger.edit(at, (list) => list.map((c) => (mine(c) ? { ...c, state: "taken-back", undo: { by: asked.by, at: asked.at, commit: out.commit }, last: undefined } : c)));
		log("protected_change_taken_back", { files: entry.files.length });
		for (const file of entry.files) audit({ kind: "change-taken-back", by: asked.by, repo, pr: entry.pr, path: file.path, commit: out.commit });
		return { step: "taken-back", commit: out.commit };
	}

	return {
		propose, apply, carry, takeBack,
		/** Whether the worker itself put `head` on the branch for a person: a follow-up reads it as the jobs' own, and it spends no round. Unreadable is no. */
		ownCommit: async ({ kind, repo, branch, head }) => { try { return isOwnCommit(await ledger.list({ kind, repo, branch }), head); } catch { return false; } },
		/**
		 * The commits this worker put on the branch of a job's item for a person, the oldest first: `[{ branch, commit, undone }]`, or null where they could
		 * not be read. One that is on its way is among them: whoever is told of it fetches the branch before they push. For a run that waited in its
		 * sandbox meanwhile (issue #1567), whose clone knows of none of it.
		 */
		placed: async ({ kind, repo, target }) => {
			if (!["issue", "pull_request"].includes(target?.type) || !Number.isSafeInteger(target.number)) return [];
			try {
				const mine = (c) => (target.type === "issue" ? c.branch === issueBranch(target.number) : c.pr === target.number);
				return (await ledger.on({ kind, repo, number: target.number })).filter(mine).flatMap((c) => [{ branch: c.branch, commit: c.commit, undone: false }, ...(c.undo?.commit === undefined ? [] : [{ branch: c.branch, commit: c.undo.commit, undone: true }])]);
			} catch { return null; }
		},
		/** `seenByAPerson` for one pull request, or null where nothing was approved on its branch or it could not be read. */
		seen: async ({ kind, repo, branch, pr }) => { try { const changes = await ledger.list({ kind, repo, branch }); return changes.length === 0 ? null : seenByAPerson(changes, pr); } catch { return null; } },
	};
}
