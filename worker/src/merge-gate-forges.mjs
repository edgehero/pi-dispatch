/**
 * The merge gate's forge adapters (issue #1231): everything the gate (merge-gate.mjs) asks of one forge, so the gate's
 * own rules (the grant, the pin, the floor, the review, the checks, the stop, the replay guard) are written once and every
 * forge answers them its own way. An adapter is `{ kind, reads, read, readiness, mergeAccess, merge, selfId }`:
 *
 *   reads(repo)       `{ request, token }` for one repository with the jobs' identity's read rights (a throw is retried).
 *   read              the forge's reads: findJobPullRequest, defaultBranchOf, mergeBaseOf, checksStateOf,
 *                     issueAuthorCanWrite, pullRequestStateOf, branchTipOf, readChangeSet, each in GitHub's shape.
 *   readiness(...)    `{ word, requiredChecks }`: whether the default branch holds what merging there stands on, as one
 *                     word (`ready`, a forge's own not-ready word, or `unknown`), and the checks it names.
 *   mergeAccess(repo) the merge identity's `{ request, self }` for one repository, `self` its own user id, or null where it cannot merge.
 *   merge(...)        the forge's ONE merging file's function (the `no automatic merge` scan exempts that file alone, and
 *                     only start.mjs imports it, to hand it in here).
 *   selfId()          the jobs' identity on that forge, which opened the pull request.
 *
 * GitHub is the first adapter, today's code: its reads (merge-gate-reads.mjs), its readiness (rulesets, and a classic
 * rule read with the merge identity), and `mergeGrantedPullRequest` handed in by start.mjs. Forgejo is the second
 * (merge-gate-forgejo-reads.mjs, and `mergeGrantedForgejoPullRequest` handed in by start.mjs). GitLab is the third
 * (merge-gate-gitlab-reads.mjs, and `mergeGrantedGitLabMergeRequest` handed in by start.mjs). Azure DevOps is the fourth, in
 * shadow mode on cron runs until its lab (#1253): merge-gate-azure-reads.mjs and `mergeGrantedAzurePullRequest`.
 */
import * as forgejoReads from "./merge-gate-forgejo-reads.mjs";
import * as gitlabReads from "./merge-gate-gitlab-reads.mjs";
import * as azureReads from "./merge-gate-azure-reads.mjs";
import * as githubReads from "./merge-gate-reads.mjs";
import { strictestRequirements } from "./merge-gate-reads.mjs";

/**
 * The merge identity of a forge where it is a second account with a token of its own (Forgejo's, GitLab's): a function that
 * answers its `{ request, self }`, or null while its account cannot be read, is the jobs' own, or cannot be told from it. The account
 * is read once (`GET /user`) and kept once it answered. `jobsId()` is the jobs' account's id, read at each call.
 */
export function secondAccount({ forge, request, jobsId, log = () => {} }) {
	let self = null;
	return async () => {
		if (self === null) {
			try { const user = await request("GET", "/user"); if (Number.isSafeInteger(user?.id)) self = user.id; }
			catch (error) { log("merge_identity_unread", { forge, status: error?.status ?? null }); }
		}
		const jobs = jobsId() ?? null;
		return self === null || jobs === null || self === jobs ? null : { request, self };
	};
}

/** GitHub's readiness word for what a branch requires (rulesets and a classic rule, the stricter holding). */
export function branchWord(requirements) {
	if (requirements === null || requirements === undefined || requirements.approvals === null) return "unknown";
	if (requirements.approvals < 1) return "no-review";
	if (requirements.dismissStale !== true) return "stale-kept";
	if (!Array.isArray(requirements.checks) || requirements.checks.length === 0) return "no-checks";
	// A code owner's review is one the merge identity cannot give: every merge would be refused after its approval.
	if (requirements.codeOwners === true) return "code-owners";
	return "ready";
}

/** GitHub's adapter. `read` defaults to the real reads; the tests hand in their own. */
export function githubGateAdapter({ reads, read = githubReads, mergeAccess = async () => null, merge = async () => ({ merged: false, reason: "unknown" }), selfId = () => null }) {
	return Object.freeze({
		kind: "github", reads, read, mergeAccess, merge, selfId,
		async readiness({ request, access, repo, branch }) {
			let requirements = await read.branchRequirementsOf({ request, repo, branch });
			// The classic rule needs Administration read, which only the merge identity holds (merge mode alone).
			if (access !== null && access !== undefined) requirements = strictestRequirements(requirements, await read.classicProtectionOf({ request: access.request, repo, branch }));
			return { word: branchWord(requirements), requiredChecks: requirements?.checks ?? null, ...(requirements?.lastPush === true ? { lastPush: true } : {}) };
		},
	});
}

/**
 * Forgejo's readiness word: an approving review required, stale approvals dismissed (or ignored), and status checks
 * required. Whether stale approvals are dismissed only a repository admin reads: unread is `unknown`.
 */
export function forgejoBranchWord(requirements) {
	if (requirements === null || requirements === undefined || requirements.approvals === null) return "unknown";
	if (requirements.approvals < 1) return "no-review";
	if (requirements.dismissStale === null || requirements.dismissStale === undefined) return "unknown";
	if (requirements.dismissStale !== true) return "stale-kept";
	if (requirements.statusChecks !== true) return "no-checks";
	return "ready";
}

/**
 * Forgejo's adapter. `admin(repo)` is the merge identity's `{ request }` for one repository, or null where none is set
 * up: on Forgejo it is a repository admin, and only an admin reads an issue author's permission and which rule protects
 * a branch, so the gate asks it for those reads in shadow mode too (reads only: nothing is written outside merge mode).
 * `remoteUrl(repo)` is the tokenless clone URL the host's git reads the change set from.
 */
export function forgejoGateAdapter({ reads, read = forgejoReads, admin = async () => null, merge = async () => ({ merged: false, reason: "unknown" }), selfId = () => null, remoteUrl }) {
	const adminRequestOf = async (repo) => (await admin(repo))?.request ?? null;
	const forgeRead = Object.freeze({
		...read,
		issueAuthorCanWrite: async (args) => read.issueAuthorCanWrite({ ...args, admin: await adminRequestOf(args.repo) }),
		readChangeSet: (args) => read.readChangeSet({ ...args, remoteUrl: remoteUrl(args.repo) }),
	});
	return Object.freeze({
		kind: "forgejo", reads, read: forgeRead, mergeAccess: admin, merge, selfId,
		async readiness({ request, access, repo, branch }) {
			const requirements = await read.branchRequirementsOf({ request, admin: access?.request ?? (await adminRequestOf(repo)), repo, branch });
			return { word: forgejoBranchWord(requirements), requiredChecks: requirements?.checks ?? null };
		},
	});
}

/**
 * GitLab's readiness word. GitLab Free has no required approvals, so a branch is ready when only the merge identity can
 * land a change there and pipelines must succeed: protected, with no merge or push entry the jobs' account meets, and
 * the project's `only_allow_merge_if_pipeline_succeeds`.
 */
export function gitlabBranchWord(requirements) {
	if (requirements === null || requirements === undefined) return "unknown";
	if (requirements.jobsCanLand === true) return "jobs-can-merge";
	if (requirements.jobsCanLand !== false || requirements.pipelines === null || requirements.pipelines === undefined) return "unknown";
	if (requirements.pipelines !== true) return "no-checks";
	return "ready";
}

/**
 * GitLab's adapter. `selfId()` is the jobs' account, which readiness checks against the branch's rules. GitLab names
 * no required checks, so readiness gives none and every pipeline of the head counts. `remoteUrl(repo)` is the tokenless
 * clone URL the host's git reads the change set from. `mergeAccess(repo)` is the merge identity's `{ request }`, or null: it
 * merges and reads nothing for the gate, since a Developer's token reads every rule there (measured, GitLab CE 19.6.2).
 */
export function gitlabGateAdapter({ reads, read = gitlabReads, mergeAccess = async () => null, merge = async () => ({ merged: false, reason: "unknown" }), selfId = () => null, remoteUrl }) {
	const forgeRead = Object.freeze({
		...read,
		readChangeSet: (args) => read.readChangeSet({ ...args, remoteUrl: remoteUrl(args.repo) }),
	});
	return Object.freeze({
		kind: "gitlab", reads, read: forgeRead, mergeAccess, merge, selfId,
		async readiness({ request, repo, branch }) {
			const word = gitlabBranchWord(await read.branchRequirementsOf({ request, repo, branch, selfId: selfId() }));
			if (word !== "ready") return { word, requiredChecks: null };
			const administers = await read.administersOf({ request, selfId: selfId() });
			return { word: administers === false ? "ready" : administers === true ? "jobs-can-merge" : "unknown", requiredChecks: null };
		},
	});
}

/**
 * Azure DevOps' readiness word, from the blocking policies that scope the branch: a minimum of one approver, the
 * creator's own vote not counted (else the jobs' identity, which created the pull request, could approve its own work),
 * votes reset on a push, and a build or status policy.
 */
export function azureBranchWord(requirements) {
	if (requirements === null || requirements === undefined) return "unknown";
	if (requirements.approvals < 1) return "no-review";
	if (requirements.creatorVotes === true) return "creator-votes";
	if (requirements.resetOnPush !== true) return "stale-kept";
	if (requirements.checks !== true) return "no-checks";
	// Named approvers are whom Azure waits for, never the merge identity: every completion would be refused after its vote.
	if (requirements.namedApprovers === true) return "code-owners";
	return "ready";
}

/**
 * Azure DevOps' adapter. `selfId()` is the jobs' identity's id (a GUID, compared lower-cased). The checks read the pull
 * request's policy evaluations too, so the gate hands `pullRequest` to `checksStateOf`. `remoteUrl(repo)` is the
 * tokenless clone URL. No merge identity is wired until the lab (#1253).
 */
export function azureGateAdapter({ reads, read = azureReads, merge = async () => ({ merged: false, reason: "unknown" }), selfId = () => null, remoteUrl }) {
	const forgeRead = Object.freeze({
		...read,
		readChangeSet: (args) => read.readChangeSet({ ...args, remoteUrl: remoteUrl(args.repo) }),
	});
	return Object.freeze({
		kind: "azure", reads, read: forgeRead, mergeAccess: async () => null, merge,
		selfId: () => { const id = selfId(); return typeof id === "string" ? id.toLowerCase() : null; },
		async readiness({ request, repo, branch }) {
			return { word: azureBranchWord(await read.branchRequirementsOf({ request, repo, branch })), requiredChecks: null };
		},
	});
}
