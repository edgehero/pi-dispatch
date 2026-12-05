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
 *   mergeAccess(repo) the merge identity's `{ request }` for one repository, or null where it cannot merge.
 *   merge(...)        the forge's ONE merging file's function (the `no automatic merge` scan exempts that file alone, and
 *                     only start.mjs imports it, to hand it in here).
 *   selfId()          the jobs' identity on that forge, which opened the pull request.
 *
 * GitHub is the first adapter, today's code: its reads (merge-gate-reads.mjs), its readiness (rulesets, and a classic
 * rule read with the merge identity), and `mergeGrantedPullRequest` handed in by start.mjs.
 */
import * as githubReads from "./merge-gate-reads.mjs";
import { strictestRequirements } from "./merge-gate-reads.mjs";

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
			return { word: branchWord(requirements), requiredChecks: requirements?.checks ?? null };
		},
	});
}
