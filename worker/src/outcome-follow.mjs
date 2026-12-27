/**
 * The outcome follower (issue #1308, `DES-OUTCOMES-FROM-FORGE-READS`): what became of a forge run's work, read from the forge
 * over the days after it and kept beside the run record, never in it. READS ONLY: it is handed `{ kind, reads, read, selfId }`
 * per forge, the work look's own, and nothing that merges, approves, comments or labels.
 *
 *   noteStart(job)              the branch's tip as the container starts, best effort and never awaited by the run;
 *   afterRun({job, record})     the run's record, with the tip it left, and its first look;
 *   sweep()                     the looks that are due become step jobs on the shared queue;
 *   step({step, subject})       one look, which then asks for the next.
 *
 * NO FACT IS READ TWICE. The tip the merge gate pinned, its decision and its review's verdict are copied. The pull request and
 * its checks come from the item's work record when the pull request look (pr-look.mjs) read them lately, and what followed a
 * merge comes from another run's record of the same pull request. Only what nobody read is asked of the forge.
 *
 * UNKNOWN IS NEVER SUCCESS. A forge that refused (403, 404), a spent request budget and an identity nobody could read leave
 * the field as it was and the look says `read: false`. An absent branch is told from an unread one, and a pull request list
 * nobody could read is never "no pull request".
 */
import { changeFolders } from "./learned.mjs";
import { issueBranch, scheduleBranch } from "./branch.mjs";
import { forkBranchOf } from "./fork-job.mjs";
import { CI_FILES, CI_PREFIXES } from "./merge-grant.mjs";
import { OUTCOME_KINDS, OUTCOME_REPO_RE, OUTCOME_REQUESTS_MAX, OUTCOME_RUN_ID_RE, OUTCOME_UNFOLLOWED_PURPOSES, checksUnsettled, instantOf, isCommit, isMerged, isOutcomeStep, newOutcome, nextLookOf, withLook } from "./outcome-record.mjs";
import { dueMember } from "./outcome-store.mjs";
import { runIdOf } from "./recovery-queue.mjs";
import { cronJobId } from "./trigger-identity.mjs";
import { workItemOf } from "./work-record.mjs";

const MINUTE = 60_000;
/**
 * The merge shapes, per forge, whose QUIET history says the merge was not taken back: a week with no revert seen reads `stable`
 * for these alone. The lab of 2026-12-23 (worker/test/fixtures/outcome-lab) merged and took back a pull request in every style:
 *
 *   github   a squash's or a rebase's revert names the merged commit, by GitHub's own Revert and by `git revert` alike, however
 *            the revert itself is merged. GitHub's Revert of a MERGE COMMIT writes only `Revert "<title>"`; there the merged pull
 *            request's timeline names the revert's own pull request, which is read as well (`revertPullRequestOf`), so both quiet
 *            together say it.
 *   forgejo  its Revert and `git revert` both name the commit, until the revert is itself merged by squash, which drops its
 *            message. A repository that merges with merge commits or fast-forwards keeps it; one that squashes may not, and a
 *            single parent does not tell a squash from a rebase, so `one-parent` is not listed.
 *
 * A revert that IS found counts for every shape: the match is a full commit id. A forge with an empty list gets no look after a
 * merge at all: GitLab and Azure DevOps wait for their labs (#1661, #1253).
 */
export const OUTCOME_AFTER_MEASURED = Object.freeze({ github: Object.freeze(["one-parent", "merge-commit"]), forgejo: Object.freeze(["merge-commit", "fast-forward"]), gitlab: Object.freeze([]), azure: Object.freeze([]) });
export const afterMeasured = (kind) => (Object.hasOwn(OUTCOME_AFTER_MEASURED, kind) ? OUTCOME_AFTER_MEASURED[kind].length > 0 : false);

/** How long the first look waits where the pull request look will read the same item: that look comes within a minute or so. */
export const OUTCOME_FIRST_LOOK_WAIT_MS = 2 * MINUTE;
/** How old a work record's pull request, and its checks, may be to be copied: a little over that look's own pace for each. Checks that settled are looked at again at the pull request's pace. */
export const OUTCOME_PULL_FRESH_MS = 35 * MINUTE;
export const OUTCOME_CHECKS_FRESH_MS = 10 * MINUTE;
/** How lately another run's look after the same merge must have been made to stand for this one's. */
export const OUTCOME_SHARED_AFTER_MS = 12 * 60 * MINUTE;
/** The most a branch read at a run's start or end may take. */
export const OUTCOME_TIP_MS = 10_000;
export const OUTCOME_SWEEP_MS = MINUTE;
/** How long a look that is on the queue may take before it is put there again. */
export const OUTCOME_AGAIN_MS = 60 * MINUTE;
const SUBJECT_VERSION = 1;

/**
 * What a look needs to know of a run and its record does not hold, or null for a job no outcome is kept for: `{ v, runId, kind,
 * repo, from, startedAt, gate, tip, before }`. `from` says which branch was read by what it is made of (an issue's number with
 * a replica's or a fork's part, a schedule's id, a pull request's number), so the branch's name is worked out and never kept.
 */
export function outcomeSubjectOf(job, runId = job?.id) {
	const data = job?.data;
	if (!OUTCOME_KINDS.includes(data?.kind) || typeof data.repo !== "string" || !OUTCOME_REPO_RE.test(`${data.kind}:${data.repo}`)) return null;
	if (typeof runId !== "string" || !OUTCOME_RUN_ID_RE.test(runId) || OUTCOME_UNFOLLOWED_PURPOSES.includes(data.purpose)) return null;
	const cronId = data.cron === true ? cronJobId(data) : null;
	const number = Number(data.target?.number);
	let from = null;
	if (cronId !== null) from = { type: "schedule", id: cronId };
	else if (data.target?.type === "issue") from = { type: "issue", number, ...(data.replica !== undefined ? { replica: data.replica } : {}), ...(data.fork?.id !== undefined ? { fork: data.fork.id } : {}) };
	else if (data.target?.type === "pull_request") from = { type: "pull_request", number };
	const subject = { v: SUBJECT_VERSION, runId, kind: data.kind, repo: data.repo, from };
	return subjectOk(subject) ? subject : null;
}

/** Whether a subject read back from Valkey or a job is one, its branch included. */
export function subjectOk(s) {
	if (s === null || typeof s !== "object" || s.v !== SUBJECT_VERSION || !OUTCOME_KINDS.includes(s.kind) || typeof s.repo !== "string" || !OUTCOME_REPO_RE.test(`${s.kind}:${s.repo}`) || typeof s.runId !== "string" || !OUTCOME_RUN_ID_RE.test(s.runId)) return false;
	try {
		return s.from?.type === "pull_request" ? Number.isSafeInteger(s.from.number) && s.from.number >= 1 : typeof branchNameOf(s.from) === "string";
	} catch { return false; }
}

/** The branch a subject's run pushed to. Throws where there is none, as the branch's own makers do. */
function branchNameOf(from) {
	if (from?.type === "schedule") return scheduleBranch(from.id);
	if (from?.type !== "issue") throw new TypeError("not a branch of a run");
	return from.fork !== undefined ? forkBranchOf(from.number, from.fork) : issueBranch(from.number, from.replica);
}
const BRANCH_WORDS = Object.freeze({ issue: "issue", schedule: "schedule", pull_request: "pull-request" });

/** Whether a path is a CI or review rule file of the merge grant's floor. */
const isCiPath = (path) => CI_PREFIXES.some((prefix) => path.startsWith(prefix)) || CI_FILES.includes(path);

/** Whether a commit's message says it takes `sha` back: `git revert`'s sentence, and on Forgejo its own button's subject. */
export function revertsCommit(message, sha, kind) {
	return message.includes(`This reverts commit ${sha}`) || (kind === "forgejo" && message.split("\n", 1)[0].trim() === `revert ${sha}`);
}

/**
 * What the run did to its branch. `pushed` needs a tip that moved, or a branch that was not there; `none` needs a tip that did
 * not, or a branch that was not there and still is not, said by a forge that answers about this repository (`listed`). A branch
 * that was there, or that nobody read at the start, and is gone says nothing of the run: somebody may have taken it away.
 */
export function changeOf({ before, tip, head, openedDuring = false, listed = true }) {
	if (tip === "tip") {
		if (before.read === "absent") return "pushed";
		if (before.read === "tip") return before.tip === head ? "none" : "pushed";
		return openedDuring ? "pushed" : "unknown";
	}
	if (tip === "absent") return openedDuring ? "pushed" : before.read === "absent" && listed ? "none" : "unknown";
	return "unknown";
}

/** The words that say what a merge came to: it held for a week, or it did not. */
const AFTER_SETTLED = Object.freeze(["stable", "reverted", "checks-failed"]);

export function makeOutcomeFollower({ store, forges, gates = null, work = null, enqueue, paused = async () => false, enabled = true, now = Date.now, log = () => {}, tipMs = OUTCOME_TIP_MS, onAfter = async () => {} }) {
	const codeOf = (error) => (Number.isSafeInteger(error?.status) ? `status-${error.status}` : typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code : "error");

	/**
	 * One look's requests to one forge: counted, held to the run's budget, and `refused` set where the forge would not answer.
	 * The credentials are asked for at the first request, so a look that copies everything costs none.
	 */
	function readerOf(subject, spent) {
		const forge = Object.hasOwn(forges, subject.kind) ? forges[subject.kind] : null;
		const state = { used: 0, status: null, refused: false };
		let made = null;
		const request = async (...args) => {
			if (forge === null) throw new Error("this worker holds no credentials for the forge");
			made ??= Promise.resolve(forge.reads(subject.repo)).catch((error) => { made = null; throw error; });
			const { request: raw } = await made;
			if (spent + state.used >= OUTCOME_REQUESTS_MAX) {
				state.refused = true;
				state.status = null;
				throw Object.assign(new Error("the run's forge requests are spent"), { status: 403 });
			}
			state.used += 1;
			try { return await raw(...args); } catch (error) {
				if (error?.status === 403 || error?.status === 404) {
					state.refused = true;
					state.status = error.status;
				}
				throw error;
			}
		};
		return {
			state, forge,
			/** One of the forge's reads: `{ value, refused, status }`, `refused` true when any request of it was. */
			async ask(name, args = {}) {
				if (forge === null) throw new Error("this worker holds no credentials for the forge");
				state.refused = false;
				state.status = null;
				const value = await forge.read[name]({ request, repo: subject.repo, ...args });
				return { value, refused: state.refused, status: state.status };
			},
		};
	}

	/** The tip of the run's branch: `{ read: "tip" | "absent" | "unread", tip }`. A forge's 404 for a branch is an absent one. */
	async function tipOf(subject, reader) {
		if (subject.from.type === "pull_request") {
			const { value } = await reader.ask("lookPullRequestOf", { number: subject.from.number });
			return isCommit(value?.head) ? { read: "tip", tip: value.head } : { read: "unread", tip: null };
		}
		const { value, status } = await reader.ask("branchTipOf", { branch: branchNameOf(subject.from) });
		return isCommit(value) ? { read: "tip", tip: value } : { read: status === 404 ? "absent" : "unread", tip: null };
	}
	async function boundedTip(subject, reader) {
		let timer;
		try {
			return await Promise.race([tipOf(subject, reader), new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("branch read timed out"), { code: "TIMEOUT" })), tipMs); })]);
		} catch (error) {
			log("outcome_tip_unread", { forge: subject.kind, reason: codeOf(error) });
			return { read: "unread", tip: null };
		} finally { clearTimeout(timer); }
	}

	/**
	 * A run's container is about to start: mark that it did, and read the tip its branch has. The mark is what later says a
	 * container of this run started, so it is written before the read and stands when the read fails. Never throws.
	 */
	async function noteStart(job) {
		if (!enabled) return;
		try {
			const runId = runIdOf(job);
			const subject = outcomeSubjectOf(job, runId);
			if (subject === null || !(await store.markStart(runId))) return;
			const reader = readerOf(subject, 0);
			const got = await boundedTip(subject, reader);
			await store.setBefore(runId, { ...got, requests: reader.state.used });
		} catch (error) {
			log("outcome_start_unmarked", { reason: codeOf(error) });
		}
	}

	/**
	 * A run's final record is written: keep its outcome record with the tip it left, and ask for its first look. `gate` is the
	 * merge gate's answer for the run, whose pinned tip is copied. Never throws, and touches nothing of the run record.
	 */
	async function afterRun({ job, record, gate = null }) {
		if (!enabled) return { followed: false, why: "off" };
		try {
			const subject = outcomeSubjectOf(job, record?.jobId);
			const endedAt = Date.parse(record?.endedAt ?? "");
			if (subject === null || !Number.isSafeInteger(endedAt)) return { followed: false, why: "not-followed" };
			const start = await store.beforeOf(runIdOf(job));
			// No mark and no exit code: no container of it is known to have started, so there is no work to follow.
			if (start === null && !Number.isInteger(record.exitCode)) return { followed: false, why: "not-started" };
			const before = start ?? { read: "unread", tip: null, requests: 0, at: null };
			const reader = readerOf(subject, before.requests);
			const pinned = await gate;
			// The gate reads the branch of an issue or a schedule itself, never a replica's or a fork's.
			const copied = isCommit(pinned?.head) && subject.from.type !== "pull_request" && subject.from.replica === undefined && subject.from.fork === undefined;
			const tip = copied ? { read: "tip", tip: pinned.head } : await boundedTip(subject, reader);
			const outcome = newOutcome({ runId: subject.runId, kind: subject.kind, repo: subject.repo, branch: BRANCH_WORDS[subject.from.type], endedAt, before: before.tip, head: tip.tip, requests: before.requests + reader.state.used });
			if (!(await store.create(outcome))) return { followed: false, why: "kept" };
			const started = Date.parse(record.startedAt ?? "");
			const full = { ...subject, startedAt: before.at ?? (Number.isSafeInteger(started) ? started : endedAt), gate: pinned?.queued === true, before: before.read, tip: tip.read };
			await store.addDue({ step: "look-0", subject: full }, endedAt + (sharedItemOf(subject) === null ? 0 : OUTCOME_FIRST_LOOK_WAIT_MS));
			return { followed: true };
		} catch (error) {
			log("outcome_not_followed", { reason: codeOf(error) });
			return { followed: false, why: "unavailable" };
		}
	}

	/** The item whose work record the pull request look keeps for this run's own branch, or null where it keeps none. */
	function sharedItemOf({ kind, repo, from }) {
		if (work === null || from.type === "schedule" || from.replica !== undefined || from.fork !== undefined) return null;
		return workItemOf(kind, repo, { type: from.type, number: from.number });
	}
	/** That work record, or null. A pull request that joined an issue is on the issue's. Valkey only. */
	async function workRecordOf(subject) {
		const item = sharedItemOf(subject);
		if (item === null) return null;
		const alias = subject.from.type === "pull_request" ? await work.aliasOf(item) : null;
		return (await work.read(typeof alias === "string" ? alias : item))?.record ?? null;
	}

	/** The pull request as the work record has it, or null where that is too old, unread, or not this run's to name. */
	function sharedPull(shared, record, subject, at) {
		const pr = shared?.pr ?? null;
		if (pr === null || pr.ours !== true || shared.unreadable === true || !Number.isSafeInteger(shared.lookedAt) || !Number.isSafeInteger(pr.openedAt ?? null)) return null;
		if (record.pullRequest !== null && record.pullRequest !== pr.number) return null;
		if (subject.from.type === "pull_request" && subject.from.number !== pr.number) return null;
		if (pr.state === "merged" && (!isCommit(pr.mergeCommit) || !Number.isSafeInteger(pr.mergedAt))) return null;
		const afterRun = shared.lookedAt >= Date.parse(record.endedAt);
		// A merge is final, so a look that saw this run's is as good as one now. One that may be an older run's, which the record
		// goes on naming until its next look, has to have been read lately and after this run, like anything else.
		if (pr.state === "merged" && (record.pullRequest !== null || pr.head === record.head || (afterRun && namesRun(pr, record, subject)))) return pr;
		return afterRun && at - shared.lookedAt <= OUTCOME_PULL_FRESH_MS ? pr : null;
	}

	/** Whether a pull request was opened while the run worked. */
	const openedBy = (pr, record, subject) => Number.isSafeInteger(pr.openedAt) && pr.openedAt >= subject.startedAt && pr.openedAt <= Date.parse(record.endedAt);
	/**
	 * Whether a pull request is this run's to name: an open one is; one that ended is when it did so on this run's head, when the
	 * run opened it, or when it was still open as the run ended (as it began, where the head it left is not known).
	 */
	const namesRun = (pr, record, subject) => pr.state === "open" || (record.head !== null && pr.head === record.head) || openedBy(pr, record, subject) || (Number.isSafeInteger(pr.closedAt) && pr.closedAt >= (record.head === null ? subject.startedAt : Date.parse(record.endedAt)));

	/**
	 * The run's pull request read from the forge: `{ pr }`, `{ pr: null }` for a known none, or `{ unread: true }`. Once a record
	 * names one it is asked for by its number; before that it is found from the branch and judged as the merge gate judges it:
	 * opened by the jobs' identity, from the run's repository, to its default branch.
	 */
	async function forgePull(record, subject, reader) {
		const number = record.pullRequest ?? (subject.from.type === "pull_request" ? subject.from.number : null);
		const got = number === null ? await reader.ask("findWorkPullRequest", { branch: branchNameOf(subject.from) }) : await reader.ask("lookPullRequestOf", { number });
		const pr = got.value;
		// Forgejo's search ends without having seen every open one: the run's may be among the rest.
		if (pr?.ambiguous) return { unread: true };
		if (pr === null || pr === undefined) return number === null && !got.refused ? { pr: null } : { unread: true };
		if (record.pullRequest !== null) return { pr: endOf(pr) };
		const self = reader.forge.selfId();
		if (!Number.isSafeInteger(self) || pr.authorId === null) return { unread: true };
		if (pr.authorId !== self || (typeof pr.headRepo === "string" && pr.headRepo !== subject.repo.toLowerCase())) return { pr: null };
		const { value: base } = await reader.ask("defaultBranchOf");
		if (base === null) return { unread: true };
		return { pr: pr.base === base ? endOf(pr) : null };
	}
	/** A found pull request says when it was merged and not when it was closed: the merge is its end. */
	const endOf = (pr) => ({ ...pr, closedAt: pr.closedAt ?? pr.mergedAt ?? null });

	/** Who merged it: the merge gate where its decision, or another run's of the same item or trigger, says so. */
	async function mergedByOf(record, subject, shared, number) {
		if (gates === null) return "other";
		const own = await gates.decisionOf(record.runId);
		if (own?.outcome === "merged" && own.pullRequest === number) return "grant";
		// Another run's grant may have merged it: the item's record names that run, whose decision names the pull request.
		if (shared?.gate?.outcome === "merged" && typeof shared.gate.runId === "string" && (await gates.decisionOf(shared.gate.runId))?.pullRequest === number) return "grant";
		if (subject.from.type === "schedule") return (await gates.mergedBy(`cron:${subject.from.id}`, number)) ? "grant" : "other";
		return "other";
	}

	/** The review's verdict where the trigger holds one, copied: null while it may still come. */
	async function reviewOf(record, subject, shared, final) {
		if (subject.gate !== true || gates === null) return "none";
		const said = await gates.reviewOf(record.runId);
		if (said !== null) return said.verdict ?? "missing";
		// An automation's own review (issue #1310) is kept by the head it judged, on the item's work record.
		const own = (shared?.verdicts ?? []).findLast((v) => v?.head === record.head && record.head !== null);
		if (own !== undefined) return own.verdict ?? "missing";
		const word = (await gates.decisionOf(record.runId))?.facts?.review;
		if (word === "none" || word === "approve" || word === "reject" || word === "missing") return word;
		return final ? "missing" : null;
	}

	/** One look: what it learned, as `{ read, set }`. Throws where a forge or Valkey failed in a way a second attempt may mend. */
	async function look(record, subject, step, reader) {
		const at = now();
		const set = {};
		let read = true;
		const kind = step.split("-")[0];
		const shared = await workRecordOf(subject);
		if (record.review === null) set.review = await reviewOf(record, subject, shared, step.endsWith("-7d"));
		if (kind === "after") return afterLook(record, subject, step, reader, shared, set, at);

		// The pull request: copied where the work record has it, else read. A checks look reads it only when no look has yet.
		let pr = isMerged(record) ? null : sharedPull(shared, record, subject, at);
		let known = pr !== null;
		if (!isMerged(record) && pr === null && (kind !== "checks" || record.delivery === "unknown")) {
			const got = await forgePull(record, subject, reader);
			if (got.unread) read = false;
			else [known, pr] = [true, got.pr];
		}
		if (pr !== null && record.pullRequest === null && !namesRun(pr, record, subject)) pr = null;
		if (record.change === "unknown" && !isMerged(record)) {
			set.change = changeOf({ before: { read: subject.before, tip: record.before }, tip: subject.tip, head: record.head, openedDuring: known && pr !== null && openedBy(pr, record, subject), listed: known });
		}
		const change = set.change ?? record.change;
		if (known && pr === null && record.pullRequest === null) set.delivery = "none";
		if (pr !== null) {
			set.pullRequest = pr.number;
			set.openedAt = record.openedAt ?? instantOf(pr.openedAt);
			if (pr.state === "merged") {
				const headKnown = record.head !== null && isCommit(pr.head);
				set.delivery = headKnown && pr.head !== record.head ? "moved" : "merged";
				set.firstPass = change === "pushed" && headKnown ? pr.head === record.head : null;
				set.mergedAt = instantOf(pr.mergedAt ?? pr.closedAt);
				set.mergeSeenAt = instantOf(at);
				set.mergeCommit = isCommit(pr.mergeCommit) ? pr.mergeCommit : null;
				set.mergedBy = await mergedByOf(record, subject, shared, pr.number);
				set.after = afterMeasured(subject.kind) && set.mergeCommit !== null ? "watching" : "unknown";
			} else set.delivery = pr.state === "open" ? "open" : "closed";
			// Whether its checks can be trusted to be independent of the change. Asked as the run first names it, and again by a
			// look at the pull request while it is not known: the list is of the pull request as it stands, so only at the run's
			// own head, where a later push would answer for somebody else's change.
			const first = record.pullRequest === null;
			if (record.checksEditable === null && change !== "none" && (first || kind !== "checks") && (record.head === null ? first : pr.head === record.head)) {
				const { value: files } = await reader.ask("pullRequestPathsOf", { number: pr.number, changedFiles: pr.changedFiles ?? null });
				if (files === null) read = false;
				else {
					set.checksEditable = files.paths.some(isCiPath) ? true : files.whole ? false : null;
					// Epic #1327: where the change was, for What it learned. Beside the record, which names no path, and never in a look's way.
					await store.keepFolders(record.runId, changeFolders(files.paths)).catch((error) => log("outcome_folders_unwritten", { forge: subject.kind, reason: codeOf(error) }));
				}
			}
		}
		if (kind === "checks" && record.head !== null && checksUnsettled(record.checks)) {
			const c = shared?.checks ?? null;
			const fresh = c !== null && shared.unreadable !== true && shared.pr?.head === record.head && shared.pr.state === "open" && at - shared.lookedAt <= (checksUnsettled(c) ? OUTCOME_CHECKS_FRESH_MS : OUTCOME_PULL_FRESH_MS) && c.state !== "unreadable";
			const checks = fresh ? c : (await reader.ask("checkCountsOf", { sha: record.head })).value;
			set.checks = tallyOf(checks, fresh ? shared.lookedAt : at);
			if (set.checks.state === "unreadable") read = false;
		}
		return { read, set };
	}

	const wholeCount = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
	/** A forge's tally as the record keeps it: the word and its counts, never a name. Unread checks have no counts. */
	const tallyOf = (c, at) => {
		const counted = c.state !== "unreadable";
		return { state: c.state, passed: counted ? wholeCount(c.passed) : null, failed: counted ? wholeCount(c.failed) : null, pending: counted ? wholeCount(c.pending) : null, at: instantOf(at) };
	};

	/** What followed the merge: the merge commit's own checks, and whether a later commit on the default branch takes it back. */
	async function afterLook(record, subject, step, reader, shared, set, at) {
		const sibling = await siblingAfter(record, shared, step, at);
		if (sibling !== null) return { read: true, set: { ...set, after: sibling.after, afterChecks: sibling.afterChecks, revertedAt: sibling.revertedAt } };
		let read = true;
		const { value: tally } = await reader.ask("checkCountsOf", { sha: record.mergeCommit });
		set.afterChecks = tallyOf(tally, at);
		if (set.afterChecks.state === "unreadable") read = false;
		// From a minute before: a rebased commit is dated a second before its merge.
		const { value: commits } = await reader.ask("defaultBranchCommitsOf", { since: Date.parse(record.mergedAt ?? record.mergeSeenAt) - MINUTE });
		if (commits === null) read = false;
		const list = commits ?? [];
		const revert = list.find((c) => c.sha !== record.mergeCommit && revertsCommit(c.message, record.mergeCommit, subject.kind));
		const own = list.find((c) => c.sha === record.mergeCommit);
		// The page holds everything since the merge only when it still holds the merge itself.
		const shape = own === undefined ? null : record.head === record.mergeCommit ? "fast-forward" : own.parents >= 2 ? "merge-commit" : own.parents === 1 ? "one-parent" : null;
		let revertedAt = revert === undefined ? null : revert.at ?? at;
		// GitHub's own Revert names no merge commit: the merged pull request's timeline says it, asked where no commit does.
		let linkRead = true;
		if (revertedAt === null && subject.kind === "github" && shape === "merge-commit") {
			const { value: link } = await reader.ask("revertPullRequestOf", { number: record.pullRequest, mergedAt: Date.parse(record.mergedAt ?? record.mergeSeenAt) });
			linkRead = link !== null;
			revertedAt = link?.at ?? null;
			if (!linkRead) read = false;
		}
		if (revertedAt !== null) {
			set.after = "reverted";
			set.revertedAt = instantOf(revertedAt);
		} else if (set.afterChecks.state === "failed") set.after = "checks-failed";
		else if (step !== "after-7d") set.after = "watching";
		else set.after = shape !== null && OUTCOME_AFTER_MEASURED[subject.kind].includes(shape) && linkRead && set.afterChecks.state !== "unreadable" ? "stable" : "unknown";
		return { read, set };
	}

	/** Another run's record of the same merge that took this same step lately, or null. */
	async function siblingAfter(record, shared, step, at) {
		const ids = [...new Set((shared?.runs ?? []).map((r) => r?.id).filter((id) => typeof id === "string" && id !== record.runId))].slice(-20);
		if (ids.length === 0) return null;
		return (await store.getMany(ids)).find((r) => r !== null && r.repo === record.repo && r.mergeCommit === record.mergeCommit && r.afterChecks !== null && r.looks.some((l) => l.step === step && l.read && at - Date.parse(l.at) <= OUTCOME_SHARED_AFTER_MS)) ?? null;
	}

	/**
	 * What a look may still write on the record as it is by then, which another worker may have moved on while this one waited for
	 * a forge: everything where no look came in between, else only what the record has no answer to, and never the pull
	 * request's state, so a merge that was seen is not taken back.
	 */
	function stillNew(record, current, set) {
		if (current.looks.length === record.looks.length) return set;
		return Object.fromEntries(Object.entries(set).filter(([name]) => (name === "review" && current.review === null) || (name === "change" && current.change === "unknown") || (name === "checks" && checksUnsettled(current.checks))));
	}

	/**
	 * One step job. `last` is the queue's last attempt: what failed is then kept as a look that read nothing, so the run's next
	 * look still comes. A step whose look is on the record already reads nothing again.
	 */
	async function step({ step: name, subject }, { last = false } = {}) {
		if (!isOutcomeStep(name) || !subjectOk(subject)) return { why: "invalid" };
		const got = await store.get(subject.runId);
		// A newer release's record keeps its look here for a worker that reads it; one that is gone has no more to ask.
		if (got.newer) return { why: "newer" };
		const taken = () => store.dropDue(dueMember({ step: name, subject }));
		if (!got.record) {
			await taken();
			return { why: "gone" };
		}
		let record = got.record;
		if (!record.looks.some((l) => l.step === name)) {
			const reader = readerOf(subject, record.requests);
			let learned;
			try {
				learned = await look(record, subject, name, reader);
			} catch (error) {
				if (!last) {
					// What a failed attempt asked for still counts, or two attempts could pass the run's budget between them.
					if (reader.state.used > 0) await store.update(subject.runId, (r) => ({ ...r, requests: r.requests + reader.state.used })).catch(() => {});
					throw error;
				}
				log("outcome_look_failed", { forge: subject.kind, step: name, reason: codeOf(error) });
				learned = { read: false, set: {} };
			}
			const at = instantOf(now());
			record = await store.update(subject.runId, (current) => {
				const requests = current.requests + reader.state.used;
				if (current.looks.some((l) => l.step === name)) return { ...current, requests };
				const next = { ...current, ...stillNew(record, current, learned.set), requests, looks: withLook(current.looks, { step: name, at, read: learned.read }) };
				// Nothing will look again: a merge still watched is not known to have held.
				if (next.after === "watching" && dueOf(next) === null) next.after = "unknown";
				return next;
			});
			if (record === null) {
				await taken();
				return { why: "gone" };
			}
		}
		// Issue #1315: what a merge came to, told to whoever counts it, as often as a look says so: the same answer changes nothing there.
		// A failure is the step's own, tried again, and gone past on its last try, since the next look matters more.
		if (AFTER_SETTLED.includes(record.after)) {
			try { await onAfter({ runId: subject.runId, after: record.after, subject, record }); }
			catch (error) {
				if (!last) throw error;
				log("outcome_after_untold", { forge: subject.kind, step: name, reason: codeOf(error) });
			}
		}
		const next = dueOf(record);
		if (next !== null) await store.addDue({ step: next.step, subject }, next.at);
		await taken();
		return { step: name, read: record.looks.find((l) => l.step === name)?.read ?? false, next: next?.step ?? null };
	}
	const dueOf = (record) => nextLookOf(record, { after: afterMeasured(record.kind), expiresAt: store.expiresAt(Date.parse(record.endedAt)) });

	let sweeping = false;
	/**
	 * Put the looks that are due on the queue. A look keeps its place here, an hour on (`OUTCOME_AGAIN_MS`), until it was taken:
	 * a job lost with its worker or with the queue would otherwise end the run's looks, and an open pull request would read open
	 * for good. Asked for twice it is one job, and at worst one look that finds itself done. On a paused queue nothing is put
	 * there: a look would stand in line as work nobody can take. Never throws.
	 */
	async function sweep() {
		if (sweeping) return 0;
		sweeping = true;
		let queued = 0;
		try {
			if (enabled) await store.initialize();
			if (await paused()) return 0;
			for (const { member, step: name, subject } of await store.dueNow()) {
				// A later release's look waits for a worker that knows it.
				if (Number.isSafeInteger(subject?.v) && subject.v > SUBJECT_VERSION) continue;
				if (isOutcomeStep(name) && subjectOk(subject)) {
					await enqueue(name, subject);
					await store.postponeDue(member, now() + OUTCOME_AGAIN_MS);
					queued += 1;
				} else {
					log("outcome_look_dropped", { reason: "invalid" });
					await store.dropDue(member);
				}
			}
		} catch (error) {
			log("outcome_sweep_failed", { reason: codeOf(error) });
		} finally { sweeping = false; }
		return queued;
	}
	return { noteStart, afterRun, step, sweep };
}
