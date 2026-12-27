/**
 * What became of a forge run's work (issue #1308, `INT-RUN-OUTCOME`): the one shape `outcome:run:<run id>` holds, the closed
 * words it may say, and the steps that fill it. A LEAF: the store (outcome-store.mjs), the follower (outcome-follow.mjs), the
 * reader (outcomes.mjs) and the console all read the shape here, so none of them can disagree about it.
 *
 * WHAT A RECORD MAY HOLD: ids, commit ids, whole numbers, ISO times, true and false, and words from the lists below. Never a
 * branch name, a check's name, a commit message, a title or a login. `cleanOutcome` rebuilds a record field by field and
 * refuses one with a value outside its shape, on the way in and on the way out, so a value nobody listed cannot be kept.
 *
 * NULL IS NOT READ YET. A field a look tried and could not read says so in a word of its own (`unknown`, `unreadable`), and a
 * field no look reached is null. Neither is ever read as a success or as zero.
 */
import { createHash } from "node:crypto";

export const OUTCOME_VERSION = 1;
/** The forges a run is followed on. GitLab and Azure DevOps wait for their labs (#1661, #1253). */
export const OUTCOME_KINDS = Object.freeze(["github", "forgejo"]);
/**
 * The purposes no outcome is kept for: a job on no one's change, and a review, which judges one another run made (its cost still
 * counts toward the pull request it reviewed). The work record's own list and the review, held equal by a test.
 */
export const OUTCOME_UNFOLLOWED_PURPOSES = Object.freeze(["zero-touch-grouping", "model-pool-check", "dispatcher-decision", "answer-draft", "council", "task-draft", "fix-draft", "merge-review"]);
export const OUTCOME_BRANCHES = Object.freeze(["issue", "schedule", "pull-request"]);
export const OUTCOME_CHANGES = Object.freeze(["none", "pushed", "unknown"]);
export const OUTCOME_CHECK_STATES = Object.freeze(["passed", "failed", "pending", "none", "unreadable"]);
export const OUTCOME_REVIEWS = Object.freeze(["approve", "reject", "missing", "none"]);
export const OUTCOME_DELIVERIES = Object.freeze(["open", "merged", "closed", "moved", "none", "unknown"]);
export const OUTCOME_MERGED_BY = Object.freeze(["grant", "other"]);
export const OUTCOME_AFTERS = Object.freeze(["watching", "stable", "reverted", "checks-failed", "unknown"]);

const MINUTE = 60_000;
const DAY = 86_400_000;
/** The steps, in the order a run meets them. Eight, which is the most looks a run gets. */
export const OUTCOME_STEPS = Object.freeze(["look-0", "checks-0", "checks-1", "checks-2", "delivery-1d", "delivery-7d", "after-1d", "after-7d"]);
export const OUTCOME_LOOKS_MAX = OUTCOME_STEPS.length;
/** The most forge requests one run's record may cost, its two branch reads included. Past it a read answers unreadable. */
export const OUTCOME_REQUESTS_MAX = 24;
/** When a step is due after the run ended; the `after` steps count from the look that first saw the merge. */
export const OUTCOME_STEP_DELAYS_MS = Object.freeze({ "look-0": 0, "checks-0": 15 * MINUTE, "checks-1": 60 * MINUTE, "checks-2": 120 * MINUTE, "delivery-1d": DAY, "delivery-7d": 7 * DAY, "after-1d": DAY, "after-7d": 7 * DAY });
const STEP_RE = /^(?:look-0|checks-[0-2]|delivery-(?:1d|7d)|after-(?:1d|7d))$/;
export const isOutcomeStep = (step) => typeof step === "string" && STEP_RE.test(step);

export const OUTCOME_RUN_ID_RE = /^[A-Za-z0-9._:@-]{1,200}$/;
/** A repository written forge first (`github:acme/web`), as the lifecycle feed writes its target. */
export const OUTCOME_REPO_RE = /^(?:github|forgejo):[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const isCommit = (v) => typeof v === "string" && COMMIT_RE.test(v);
/** Milliseconds as the record writes an instant, or null. */
export const instantOf = (ms) => (Number.isSafeInteger(ms) && ms >= 0 && ms < 8.64e15 ? new Date(ms).toISOString() : null);
const count = (v) => Number.isSafeInteger(v) && v >= 0;

/** The queue id of one step of one run (`outcome-<32 hex>-<step>`), so a step queued twice is one job. */
export function outcomeStepJobId(runId, step) {
	if (!isOutcomeStep(step)) throw new TypeError("not an outcome step");
	return `outcome-${createHash("sha256").update(String(runId)).digest("hex").slice(0, 32)}-${step}`;
}

/** What each field must be: `null` passes for every one but those in `REQUIRED`. */
const FIELDS = Object.freeze({
	runId: (v) => typeof v === "string" && OUTCOME_RUN_ID_RE.test(v),
	repo: (v) => typeof v === "string" && OUTCOME_REPO_RE.test(v),
	kind: (v) => OUTCOME_KINDS.includes(v),
	branch: (v) => OUTCOME_BRANCHES.includes(v),
	endedAt: (v) => isInstant(v),
	before: isCommit,
	head: isCommit,
	change: (v) => OUTCOME_CHANGES.includes(v),
	pullRequest: (v) => Number.isSafeInteger(v) && v >= 1,
	openedAt: (v) => isInstant(v),
	checks: (v) => isChecks(v),
	checksEditable: (v) => typeof v === "boolean",
	review: (v) => OUTCOME_REVIEWS.includes(v),
	delivery: (v) => OUTCOME_DELIVERIES.includes(v),
	mergedAt: (v) => isInstant(v),
	mergeSeenAt: (v) => isInstant(v),
	mergeCommit: isCommit,
	mergedBy: (v) => OUTCOME_MERGED_BY.includes(v),
	firstPass: (v) => typeof v === "boolean",
	after: (v) => OUTCOME_AFTERS.includes(v),
	afterChecks: (v) => isChecks(v),
	revertedAt: (v) => isInstant(v),
	requests: count,
	looks: (v) => Array.isArray(v) && v.length <= OUTCOME_LOOKS_MAX && v.every((l) => isOutcomeStep(l?.step) && isInstant(l.at) && typeof l.read === "boolean"),
});
/** Every field of a record but `v`, in the order it is written. */
export const OUTCOME_FIELDS = Object.freeze(Object.keys(FIELDS));
const REQUIRED = Object.freeze(["runId", "repo", "kind", "branch", "endedAt", "change", "delivery", "requests", "looks"]);
const CHECK_COUNTS = Object.freeze(["passed", "failed", "pending"]);

function isInstant(v) {
	return typeof v === "string" && INSTANT_RE.test(v) && Number.isFinite(Date.parse(v));
}
function isChecks(v) {
	return v !== null && typeof v === "object" && !Array.isArray(v) && OUTCOME_CHECK_STATES.includes(v.state) && isInstant(v.at) && CHECK_COUNTS.every((k) => v[k] === null || v[k] === undefined || count(v[k]));
}
const checksOf = (v) => (v === null || v === undefined ? null : { state: v.state, passed: v.passed ?? null, failed: v.failed ?? null, pending: v.pending ?? null, at: v.at });

/**
 * A record rebuilt from its named fields, or null for anything outside the contract. Nothing is repaired: one field out of its
 * shape makes the whole record unreadable, which a reader counts as not known. A key nobody listed is left out.
 */
export function cleanOutcome(raw) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw) || raw.v !== OUTCOME_VERSION) return null;
	const out = { v: OUTCOME_VERSION };
	for (const [name, fits] of Object.entries(FIELDS)) {
		const value = raw[name] ?? null;
		if (value === null ? REQUIRED.includes(name) : !fits(value)) return null;
		out[name] = value;
	}
	if (!out.repo.startsWith(`${out.kind}:`)) return null;
	out.checks = checksOf(out.checks);
	out.afterChecks = checksOf(out.afterChecks);
	out.looks = out.looks.map(({ step, at, read }) => ({ step, at, read }));
	return out;
}

/** Stored bytes as `{ record }`, `{ newer: true }` for a later release's shape, or `{ record: null }` for anything else. */
export function parseOutcome(text) {
	if (typeof text !== "string" || text === "") return { record: null };
	let raw;
	try { raw = JSON.parse(text); } catch { return { record: null }; }
	if (Number.isSafeInteger(raw?.v) && raw.v > OUTCOME_VERSION) return { newer: true };
	return { record: cleanOutcome(raw) };
}

/** A run's record before any look: what the worker knows as the run record is written. Throws where it is out of shape. */
export function newOutcome({ runId, kind, repo, branch, endedAt, before = null, head = null, requests = 0 }) {
	const record = cleanOutcome({ v: OUTCOME_VERSION, runId, repo: `${kind}:${String(repo).toLowerCase()}`, kind, branch, endedAt: instantOf(endedAt), before, head, change: "unknown", delivery: "unknown", requests, looks: [] });
	if (record === null) throw new TypeError("outcome record out of range");
	return record;
}

/** `looks` with this look in it: a step replayed replaces its own entry, so a run never has more than eight. */
export function withLook(looks, look) {
	return [...looks.filter((l) => l.step !== look.step), look].slice(-OUTCOME_LOOKS_MAX);
}

/** Whether a merge of this pull request was seen, at the run's own head or at another. */
export const isMerged = (record) => record?.delivery === "merged" || record?.delivery === "moved";
const CHECKS_OPEN = Object.freeze(["pending", "unreadable"]);
/** Whether the checks at the head may still say something new. */
export const checksUnsettled = (checks) => checks === null || checks === undefined || CHECKS_OPEN.includes(checks.state);

/**
 * The run's next look, `{ step, at }` with `at` in milliseconds, or null when there is nothing left to read. One at a time,
 * the soonest due: a run whose checks are settled skips the rest of them, one whose merge was seen goes on to what came after
 * it, and one that pushed nothing and names no pull request is done at its first look. `after` is whether this forge's reads
 * after a merge are measured. A look due at or past `expiresAt`, when the record itself is gone, is never asked for.
 */
export function nextLookOf(record, { after = false, expiresAt = Infinity } = {}) {
	const ended = Date.parse(record.endedAt);
	const done = new Set(record.looks.map((l) => l.step));
	const seen = record.mergeSeenAt === null ? null : Date.parse(record.mergeSeenAt);
	const nothing = record.change === "none" && record.pullRequest === null && record.delivery === "none";
	const wants = {
		look: () => true,
		checks: () => !nothing && record.head !== null && checksUnsettled(record.checks),
		// A run on somebody else's pull request names none, and no later look will make it the run's own.
		delivery: () => !nothing && !isMerged(record) && !(record.branch === "pull-request" && record.delivery === "none"),
		after: () => after && isMerged(record) && record.mergeCommit !== null && seen !== null && record.after !== "reverted",
	};
	let next = null;
	for (const step of OUTCOME_STEPS) {
		if (done.has(step) || !wants[step.split("-")[0]]()) continue;
		// A later look of the same kind makes an earlier one pointless: nothing goes back to `checks-0` after `checks-1`.
		if (OUTCOME_STEPS.slice(OUTCOME_STEPS.indexOf(step) + 1).some((later) => later.split("-")[0] === step.split("-")[0] && done.has(later))) continue;
		const at = (step.startsWith("after-") ? seen : ended) + OUTCOME_STEP_DELAYS_MS[step];
		if (at < expiresAt && (next === null || at < next.at)) next = { step, at };
	}
	return next;
}

/** How long past its time a look may still come: a worker that was down takes it late, and past this nobody waits for it. */
const LOOK_LATE_MS = DAY;
/** Whether a look at this run is still to come, so an empty field is "not read yet"; without one it was never read. One that was missed hides no later one. */
export function outcomePending(record, nowMs) {
	const looks = [...record.looks];
	for (let next = nextLookOf(record, { after: true }); next !== null; next = nextLookOf({ ...record, looks }, { after: true })) {
		if (next.at > nowMs - LOOK_LATE_MS) return true;
		looks.push({ step: next.step });
	}
	return false;
}
