/**
 * branch.mjs -- a job's target reference: the number, validated, and the branch derived from it.
 *
 * Both halves lived in github-prompt.mjs, and while the prompt was the only reader that was right: two
 * small helpers next to the prose explaining them, with gitlab-prompt.mjs importing the number check
 * because refusing a non-positive-integer reference is not a fact about GitHub.
 *
 * The session store changed the shape. It keys on the same `pi/issue-<n>` string the prompt names
 * (REQ-RESUMABLE-SESSION), so the branch now has two readers that must agree -- and it cannot import it
 * from github-prompt.mjs without a cycle, since the prompt would import the branch back. Hence a leaf
 * module with no imports of its own.
 *
 * The drift this forecloses is the silent kind. A second copy of `pi/issue-${n}` would not fail: it would
 * resolve a key for a branch the agent was never told to push to, so every resume would miss and every
 * job would look like an ordinary cold start. Making the two readers call one function is the whole
 * reason this file exists.
 *
 * THE THIRD FACT, added with replica runs (REQ-REPLICA-RUNS), and the most important one here:
 * `session-key.mjs` calls this with ONE argument and must keep doing so. That is safe only because
 * `triggers.mjs` refuses `run.replicas` together with `run.resume` -- relax that refusal and every replica
 * of one issue resolves the same session key, sharing a transcript and fighting the one-writer lock. The
 * coupling is stated in both files, because a reader arriving at either one has to be able to see it.
 *
 * `dataRegion` deliberately stays in github-prompt.mjs -- it is about placing untrusted text below the
 * isolation delimiter (CONST-ISSUE-TEXT-IS-DATA), which is a prompt concern, not a reference concern.
 */

/** The number must be trustworthy; a positive integer is the only accepted issue/PR/MR reference. */
export function normalizeNumber(number) {
	const n = Number(number);
	if (!Number.isInteger(n) || n <= 0) {
		// The TYPE, never the value: `number` is a forge-payload field, and this message's history is
		// exactly the leak class -- since #310 the piDispatchConfig classifier contains it, but a message
		// that would carry attacker text if the classifier ever missed is a property held by luck, not
		// locally (issue #289 made it local; failedReason and the job_failed line are where it would land).
		const error = new Error(`invalid target number (must be a positive integer; got ${typeof number})`);
		error.piDispatchConfig = true;
		throw error;
	}
	return n;
}

/**
 * A replica index must be as trustworthy as the number, and STRICTER: `normalizeNumber` coerces because a
 * target number arrives from a forge payload and may be a string, and the prompt and the session key must
 * not disagree over which of them was handed one. A replica index has no such origin -- it is minted by
 * `triggers.mjs` as an integer and carried on job data by our own code -- so a string here is a caller bug,
 * and `job-id.mjs` refuses one on the same grounds. If one of the two coerced and the other did not, a
 * `"2"` would produce `pi/issue-7-r2` alongside an unsuffixed jobId, and the two would disagree about
 * whether the run is a replica at all.
 */
function positiveReplica(replica) {
	if (!Number.isInteger(replica) || replica <= 0) {
		// Type-only for normalizeNumber's reason -- a caller bug's value adds nothing a type does not.
		const error = new Error(`invalid replica index (must be a positive integer; got ${typeof replica})`);
		error.piDispatchConfig = true;
		throw error;
	}
	return replica;
}

/**
 * A cron trigger id a repository run may carry (issue #834), the same rule as `triggers.mjs`'s `CRON_FORGE_ID_RE`, kept
 * here so this leaf module stays import-free: 1 to 64 letters, digits, dash and underscore, starting and ending with a
 * letter or digit, so `pi/issue-cron-<id>` is always a branch name git accepts whole.
 */
const SCHEDULE_ID_RE = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?$/;

/**
 * The branch a cron run on a repository commits to (issue #834): `pi/issue-cron-<trigger id>`. Derived from the
 * reviewed trigger id alone, so every run of the schedule converges on the same branch and the same pull request, and the
 * worker finds that pull request by this branch. Under `pi/issue-*` on purpose: that is the namespace every image's
 * baked HARD_RULES rule 3 gives a job's own branch, as a SYSTEM rule the model holds above its prompt, so a branch
 * outside it would contradict every image built so far. `cron-` can never be an issue number. Throws, tagged
 * `piDispatchConfig`, on an id outside the rule.
 */
export function scheduleBranch(id) {
	if (typeof id !== "string" || !SCHEDULE_ID_RE.test(id)) {
		const error = new Error(`invalid schedule id (must be 1 to 64 letters, digits, dash or underscore; got ${typeof id})`);
		error.piDispatchConfig = true;
		throw error;
	}
	return `pi/issue-cron-${id}`;
}

/**
 * The branch an issue-triggered job commits to, on both forges.
 *
 * Derived solely from the issue number -- a stable, forge-assigned integer -- and never from the mutable
 * title or body, so a re-run of the same issue always converges on the same branch. That convergence is
 * what makes the branch usable as a session key at all: it is the only host-computable join between an
 * issue and the pull/merge request its job opened (DES-SESSION-KEY-IS-DERIVED-NOT-INDEXED).
 *
 * A REPLICA breaks that convergence on purpose (REQ-REPLICA-RUNS). Two replicas of one issue exist to
 * produce two independent pull requests, so they must not share a branch -- one branch would make them a
 * push race, not a comparison. The suffix is SYMMETRIC: with `replicas: 2` the branches are
 * `pi/issue-7-r1` and `pi/issue-7-r2`, and neither is "the original", which is the whole point. An
 * unflagged run passes no second argument and mints exactly the string it minted before.
 *
 * @param {number|string} number - The issue's number/iid. Must normalise to a positive integer.
 * @param {number} [replica] - The 1-based replica index, or undefined for an unreplicated run.
 * @returns {string} e.g. `pi/issue-7`, or `pi/issue-7-r2` for replica 2.
 * @throws {Error} tagged `piDispatchConfig` when the number or the replica is not a positive integer.
 */
export function issueBranch(number, replica) {
	const base = `pi/issue-${normalizeNumber(number)}`;
	if (replica === undefined) return base; // byte-identical to an unreplicated run
	return `${base}-r${positiveReplica(replica)}`;
}
