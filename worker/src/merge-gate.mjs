/**
 * The merge gate (issue #834, `REQ-DELEGATED-MERGE`, `DES-DELEGATED-MERGE`), in shadow mode: after a run of a trigger
 * that holds a merge grant (`run.mergeGrant`, merge-grant.mjs), deterministic worker code checks the pull request that
 * run opened, at its exact head commit, and records "would merge" or why not. No model decides anything here, and
 * nothing here merges, approves or writes to the forge: a person still merges, and the record says whether they did.
 *
 * THE CONDITIONS, each recorded with what it found, in the order the outcome names the first that failed:
 *   1. `grant`: the trigger in the file now is still the run's, and still grants this kind of run;
 *   2. `author`: a label or issue run's issue was written by someone with write access (a cron run's task is the file's);
 *   3. `clean`: the run completed with its flow and no failed extension, by the runner's own report, and it waits for nobody
 *      (`COMPLETED_ENDS`: one that ended on a question or a request has not finished, whatever its exit said);
 *   4. `pullRequest`: one open pull request has the run's branch as its head, was opened by this worker's identity, and
 *      targets the default branch;
 *   5. `files`: every change is inside the grant's paths and off the floor, within its file and line limits;
 *   6. `checks`: the head commit's checks passed (waited for up to the grant's `checksWaitMinutes`);
 *   7. `review`: where the grant names one, a second agent approved this head, asked only once its checks passed (issue
 *      #1310: a red build buys no review);
 *   8. `open`: nothing else of the task is open: no question, request, change, take back or other run (merge-open.mjs), asked last and
 *      once more right before the merge. A person's thing leaves the merge to a person at once; another run is waited for, never past the
 *      grant's wait, so a run and a merge can not wait for each other;
 *   9. `main` (issue #1581): the default branch does not fail in the files this change touches, and it is this change's turn;
 *  10. `set` (issue #1319), under a grant that says `together`: every other part of its set is merged or ready, and it is this part's turn;
 *  11. `stop`: the deployment's switch (`PI_MERGE_GATE=off`) is not set.
 *
 * A REVIEW OF AN AUTOMATION'S OWN (`run.review`, issue #1310, review-stage.mjs) rides the same looks with no grant: a run of
 * such an automation is queued as a subject marked `stage`, and its looks find the pull request, wait for its head's checks and
 * ask the review once per head (`checkStage`). They record no decision: nothing of it is a merge, and its verdict goes on the
 * item's work record.
 * What the default branch requires (`branch`) is recorded beside them. In shadow it decides nothing, so a person sees
 * what is missing before turning shadow off; merging for real will require it.
 *
 * ANYTHING UNKNOWN LEAVES THE PULL REQUEST FOR A PERSON, named: a read the forge refused is `unknown`, never a pass.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { issueBranch, scheduleBranch } from "./branch.mjs";
import { branchWord, githubGateAdapter } from "./merge-gate-forges.mjs";
import { hasOwnOptions } from "./new-task-job.mjs";
import { comparedRowOf, makeMergeBar, mergedRowOf } from "./merge-bar.mjs";
import { changeFloor, classOfChange, grantMerges, grantRecordDigest, mergeGrantDigest, pathAllowed } from "./merge-grant.mjs";
import { TASK_OPEN_REASONS } from "./merge-open.mjs";
import { protectedWord } from "./protected-paths.mjs";
import { REVIEW_CHECKS_WAIT_MINUTES, reviewIdentityOf, reviewMissOf, reviewMissedKey, stageReviewKey } from "./review-stage.mjs";
import { SET_WHY } from "./work-sets.mjs";
import { cronJobId, isCronTriggerOf, isForgeTriggerOf, matchedEventType } from "./trigger-identity.mjs";
import { entriesAsWritten, parseTriggersDocument } from "./triggers.mjs";

/** Every reason word the gate records, in the order it checks. `would-merge` is the outcome when none applies. */
export const MERGE_GATE_REASONS = Object.freeze([
	"grant-changed", "author-not-writer", "job-not-clean", "run-waits", "task-options", "no-pull-request", "not-job-pull-request", "head-moved", "draft",
	"no-change", "take-back", "floor", "rename", "copy", "symlink", "submodule", "binary", "file-off-paths", "class-person", "too-many-files",
	"too-many-lines", "merge-identity-missing", "branch-not-ready", "checks-pending", "checks-failed", "checks-none",
	"review-rejected", "review-person", "review-missing", "test-open", "main-fails", "parts-not-ready", "set-partly-merged", ...TASK_OPEN_REASONS.filter((word) => word !== "take-back"), "stop-switch", "merge-refused", "unknown",
]);
/** How long after a run the gate looks again for checks still running, at most, between looks. */
export const MERGE_GATE_RECHECK_MS = 5 * 60_000;
/** How often a merge that waits for main looks again by itself (issue #1581), and how long it waits at most: the worker's look at main wakes it sooner. */
export const MERGE_MAIN_LOOK_MS = 15 * 60_000;
export const MERGE_MAIN_WAIT_MS = 7 * 24 * 3_600_000;
/** How often a part that waits for the rest of its set looks again (issue #1319), which is also what keeps it ready: well inside `SET_READY_MS`. */
export const MERGE_SET_LOOK_MS = 10 * 60_000;
/** The last step a look may be (`enqueueMergeGateJob` takes three digits). */
const LAST_STEP = 990;
/** When a person's verdict is read back: a day after the decision, and a week after. */
export const MERGE_GATE_AGREEMENT_DELAYS_MS = Object.freeze([24 * 3_600_000, 7 * 24 * 3_600_000]);

/**
 * What a completed run's reason says about whether its work is over: `waits` for one that ended on somebody else's word, `none`
 * for a job that ran nothing: it only carried an answer, or its finding was let go. Every reason a completed record can carry is decided
 * here (merge-waits.test.mjs reads them off the runner's and the worker's own source), and one that is not here is no finished run.
 */
export const COMPLETED_ENDS = Object.freeze({ "awaiting-input": "waits", "awaiting-approval": "waits", "question-answered": "none", "main-answered": "none", "watch-ignored": "none" });

/**
 * Whether a completed run waits for somebody: by its reason, or by the question it asked where it ended with none. A question a new job
 * answers, or one whose sandbox was closed before its answer came, ends its run without a word but for that.
 */
export const waitsForSomebody = (record) => COMPLETED_ENDS[record?.reason] === "waits" || record?.question?.role === "ask";

/**
 * Whether a run record says its run finished clean: completed, waiting for nobody, with the runner's own report naming a flow and no
 * failed extension. `null` when the record cannot say (no report), which the gate treats as unknown, never as clean.
 */
export function cleanRun(record) {
	return waitsForSomebody(record) || (record?.reason ?? null) !== null ? false : ranClean(record);
}

/** The same without whether it waits: a review of an automation's own reads what a run pushed, also where the run then asked something. */
function ranClean(record) {
	if (record?.outcome !== "completed") return false;
	const loaded = record.loaded;
	if (loaded === null || typeof loaded !== "object" || loaded.runner !== "reported") return null;
	// A report that stopped before the loader said what loaded (its `start` or `none` stage, or a flow it never named)
	// cannot say the run was clean.
	if (!["loader", "session", "ready"].includes(loaded.at) || loaded.flow === null || typeof loaded.flow !== "object") return null;
	if (loaded.flow.tier === "none") return false;
	const failed = Number.isSafeInteger(loaded.problems?.failed) ? loaded.problems.failed
		: (Array.isArray(loaded.sources) ? loaded.sources : []).reduce((n, s) => n + (Number.isSafeInteger(s?.failed) ? s.failed : 0), 0);
	return failed === 0;
}

/** The match record a label or issue run carries, copied whole for `isForgeTriggerOf` to judge: every field it reads. */
const MATCHED_KEYS = Object.freeze(["index", "type", "action", "label", "phrase"]);

/**
 * What the gate job carries of the run (never its issue's title or body): what finds the trigger again, the run's kind
 * of event, and whether it finished clean. Null for a run no grant could cover.
 */
/** The forges a grant's gate covers (issue #1231): each has an adapter in merge-gate-forges.mjs and a merging file. */
export const MERGE_GATE_FORGES = Object.freeze(["github", "forgejo", "gitlab", "azure"]);

export function gateSubjectOf(job, record) {
	const data = job?.data;
	// A fork (issue #1228's check) pushes to a branch of its own and is a person's experiment: no grant covers it.
	if (!MERGE_GATE_FORGES.includes(data?.kind) || typeof data.repo !== "string" || data.command !== undefined || data.fork !== undefined || data.mainCheck !== undefined) return null;
	// Issue #1358: a task a person gave an option of its own (another skill, model, image or number of turns) is not the run
	// the file's grant was reviewed for, so no grant covers it: its pull request is a person's to merge.
	if (hasOwnOptions(data)) return null;
	const runId = record?.jobId;
	if (typeof runId !== "string" || runId === "") return null;
	const cronId = cronJobId(data);
	const type = cronId !== null && data.cron === true ? "cron" : matchedEventType(data);
	if (!["cron", "label", "issue"].includes(type)) return null;
	if (type !== "cron" && (data.target?.type !== "issue" || !Number.isSafeInteger(Number(data.target?.number)))) return null;
	const matched = data.trigger?.matched;
	return {
		v: 1, runId, type, kind: data.kind, repo: data.repo, flow: data.flow,
		...(type === "cron" ? { cron: true, task: data.task, trigger: { id: cronId } } : {
			target: { type: "issue", number: Number(data.target.number) },
			trigger: { matched: Object.fromEntries(MATCHED_KEYS.filter((key) => matched?.[key] !== undefined).map((key) => [key, matched[key]])) },
		}),
		clean: cleanRun(record),
		...(record.outcome === "completed" && waitsForSomebody(record) ? { waits: true } : {}),
		endedAt: Date.parse(record.endedAt ?? "") || null,
	};
}

export { branchWord };

/** The branch the subject's run pushed to: a schedule's own, or its issue's. */
export const branchOfSubject = (subject) => (subject.type === "cron" ? scheduleBranch(subject.trigger.id) : issueBranch(subject.target.number));

/** The journal a decision is listed under: a cron trigger by its id, an event rule by its row. */
export function gateTriggerKey(subject) {
	return subject.type === "cron" ? `cron:${subject.trigger.id}` : `rule:${subject.trigger.matched.index}`;
}

/** A queue-safe id for one gate step of a run. */
export function mergeGateJobId(runId, step) {
	return `merge-gate-${createHash("sha256").update(String(runId)).digest("hex").slice(0, 32)}-${step}`;
}

/** The trigger entry that queued the subject's run, and its grant, from the triggers file now; null when none is. */
export function grantEntryOf(entries, subject) {
	const job = subject.type === "cron"
		? { kind: subject.kind, repo: subject.repo, cron: true, flow: subject.flow, task: subject.task, trigger: subject.trigger }
		: { kind: subject.kind, flow: subject.flow, target: subject.target, trigger: subject.trigger };
	const entry = subject.type === "cron" ? entries.find((e) => isCronTriggerOf(e, job)) : entries[subject.trigger.matched.index];
	if (entry === undefined || (subject.type !== "cron" && !isForgeTriggerOf(entries, entry, job))) return null;
	const grant = entry.run?.mergeGrant;
	return grant !== undefined && grant.from.includes(subject.type) ? { entry, grant } : null;
}

/**
 * The trigger entry that queued the subject's run and its own review (`run.review`, issue #1310), from the triggers file now;
 * null when it names none, or holds a grant, whose review the gate's own look asks.
 */
export function stageEntryOf(entries, subject) {
	const job = subject.type === "cron"
		? { kind: subject.kind, repo: subject.repo, cron: true, flow: subject.flow, task: subject.task, trigger: subject.trigger }
		: { kind: subject.kind, flow: subject.flow, target: subject.target, trigger: subject.trigger };
	const entry = subject.type === "cron" ? entries.find((e) => isCronTriggerOf(e, job)) : entries[subject.trigger.matched.index];
	if (entry === undefined || (subject.type !== "cron" && !isForgeTriggerOf(entries, entry, job))) return null;
	return entry.run?.review !== undefined && entry.run?.mergeGrant === undefined ? { entry, review: entry.run.review } : null;
}

/**
 * The gate. `reads(repo)` answers `{ request, token }` for one installation of the run's repository (a throw is retried);
 * the read functions are merge-gate-reads.mjs's, injected so tests answer them. `store` is merge-gate-store.mjs's;
 * `enqueue(step, subject, { delayMs })` queues the next step; `selfId()` is this worker's GitHub identity. `ownOptions(subject)`
 * says whether the item's task was started with an option of a person's own (issue #1358), null or a throw for not known.
 * `enqueueReview(reference, run)` and `reviewAway(subject)` are `makeReviewStart`'s (merge-review.mjs), `run` the trigger's as it is now.
 * `seenChanges({ kind, repo, branch, pr })` what a person approved for protected files on that pull request, as `judgeFiles` asks it, or null, and
 * `ownCommit({ kind, repo, branch, head })` whether this worker put that head there for them (issue #1571, protected-change.mjs).
 * `testOpen(subject, pullRequest, head)` whether a test that only a person can do is open on the task for that head (issue #1573, person-tests.mjs), the same.
 * `backAsked({ kind, repo, branch, pr })` whether a person asked for an applied change to go back and it is not yet, and `taskOpen(subject, { number, head, branch })` what else of
 * the task is open, one of `TASK_OPEN_REASONS`, or null for nothing (merge-open.mjs). A throw of either is not known.
 */
/** How long the gate waits for a review to settle before its deadline look leaves the pull request (issue #834). */
export const MERGE_REVIEW_DEADLINE_MS = 6 * 60 * 60 * 1000;

/** The look a review's verdict or deadline starts again from: the one that asked for it. */
export const reviewStepOf = (subject) => Number.isSafeInteger(subject?.reviewStep) && subject.reviewStep >= 0 && subject.reviewStep <= 999 ? subject.reviewStep : 0;

export function makeMergeGate({ triggersPath, fs = nodeFs, reads, read, store, onDecision = () => {}, onReview = () => {}, enqueue, enqueueReview = async () => { throw new Error("no merge review runtime"); }, mergeAccess = async () => null, merge = async () => ({ merged: false, reason: "unknown" }), selfId, forges = null, barOf = makeMergeBar, stopped = () => false, ownOptions = async () => false, reviewAway = async () => false, reviewHeldUntil = async () => null, testOpen = async () => false, taskOpen = async () => null, mainCheck = null, workSets = null, backAsked = async () => false, seenChanges = async () => null, ownCommit = async () => false, now = () => Date.now(), log = () => {} }) {
	// As the file has them, on or off (issue #1359): a grant's next look at a run's pull request is not a new start.
	const fileNow = () => {
		const { triggers, mergeFloor = [] } = parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath);
		return { entries: entriesAsWritten(triggers), floor: mergeFloor };
	};
	const entriesNow = () => fileNow().entries;
	const inSet = (subject) => workSets !== null && subject.inSet === true && subject.type !== "cron";
	const partOfSubject = (subject, { pullRequest = null, head = null } = {}) => ({ kind: subject.kind ?? "github", repo: subject.repo, number: subject.target.number, runId: subject.runId, pr: pullRequest, head });
	// Issue #1315: whether a class may merge is its record's to say, whatever the file asks for.
	const bar = barOf({ store, entries: entriesNow });
	// Issue #1309: every decision the gate records is also handed to `onDecision` (the item's work record takes its word),
	// after the gate's own store has it. Never awaited past the record, never able to fail the step.
	const recordDecision = async (subject, decision) => {
		// Issue #1319: a part that waits for something of its own is not ready, which the rest of its set hears at once.
		if (inSet(subject) && decision.outcome === "waiting" && decision.facts.set === undefined && decision.facts.merge === undefined) await workSets.waits(partOfSubject(subject, decision));
		const kept = await store.record({ key: gateTriggerKey(subject), runId: subject.runId, decision });
		try {
			void Promise.resolve(onDecision({ subject, decision, kept })).catch(() => {});
		} catch {}
		return kept;
	};
	// Issue #1231: one adapter per forge (merge-gate-forges.mjs). Without a map, the top-level reads, merge identity and
	// merging function are GitHub's, as they were before there was a second forge.
	const adapters = forges ?? { github: githubGateAdapter({ reads, read, mergeAccess, merge, selfId }) };
	const adapterOf = (subject) => (Object.hasOwn(adapters, subject?.kind ?? "") ? adapters[subject.kind] : null);

	/** After a run's record is written: queue its gate when the trigger in the file grants that run. Never throws. */
	async function afterRun({ job, record }) {
		try {
			// Queued whatever the stop says: the look reads the stop and records it as the run's reason, so a run that ends
			// while merging is stopped still has its decision (issue #1228).
			// A job that only carried an answer ran nothing: the run that took the answer has looks of its own.
			const covered = COMPLETED_ENDS[record?.reason] === "none" ? null : gateSubjectOf(job, record);
			if (covered === null) return { queued: false, why: "not-covered" };
			const entries = entriesNow();
			// Issue #1310: an automation with no grant whose own review follows its runs gets the same looks, marked `stage`.
			const stage = grantEntryOf(entries, covered) === null;
			if (stage && stageEntryOf(entries, covered) === null) return { queued: false, why: "no-grant" };
			const subject = stage ? { ...covered, stage: true, clean: ranClean(record) } : covered;
			// Issue #1228: the head is pinned at what the run pushed, read now, after its container exited, so a later push
			// (another run of the trigger, a person) is never judged as this run's work. A tip that cannot be read pins at the
			// gate's first look instead, which shadow accepts and merge mode never merges on.
			const tip = await pushedTipOf(subject);
			await enqueue("check-0", tip === null ? { ...subject, pin: "first-look" } : { ...subject, head: tip, pin: "push" }, { delayMs: 0 });
			// Issue #1308: the tip goes back to the caller, so the run's outcome record does not read the branch again.
			return { queued: true, pin: tip === null ? "first-look" : "push", head: tip };
		} catch (error) {
			log("merge_gate_enqueue_failed", { code: error?.code ?? null });
			return { queued: false, why: "unavailable" };
		}
	}

	/** The stop as true or false, or null when it cannot be read (issue #1228: a Valkey key every worker reads). */
	async function stoppedOrNull() {
		try { return (await stopped()) === true; } catch { return null; }
	}

	/** The tip of the branch the subject's run pushed to, or null when it cannot be read. Never throws. */
	async function pushedTipOf(subject) {
		try {
			const f = adapterOf(subject);
			if (f === null) return null;
			const { request } = await f.reads(subject.repo);
			return await f.read.branchTipOf({ request, repo: subject.repo, branch: branchOfSubject(subject) });
		} catch (error) {
			log("merge_gate_pin_unread", { code: error?.code ?? error?.status ?? null });
			return null;
		}
	}

	/**
	 * Whether the pull request is behind the branch (issue #1571): GitHub's names the commit before for a moment after a push, and a look comes right after one.
	 * Where the branch itself still stands at the pinned head, it is looked at again within `minutes` of the run's end, and judged by neither until then.
	 */
	const lags = async (f, request, subject, { head, branch, at, minutes }) => subject.pin === "push" && typeof subject.head === "string" && subject.head !== head
		&& at + MERGE_GATE_RECHECK_MS <= (subject.endedAt ?? at) + minutes * 60_000 && (await f.read.branchTipOf({ request, repo: subject.repo, branch })) === subject.head;

	/** What else of the task is open: a reason word, null for nothing, `unknown` where it could not be read or is no word of ours. */
	async function openOf(subject, pullRequest, head) {
		try {
			const word = await taskOpen(subject, { number: pullRequest, head, branch: branchOfSubject(subject) });
			return word === null || TASK_OPEN_REASONS.includes(word) ? word : "unknown";
		} catch { return "unknown"; }
	}

	/** One check of a run: evaluate, record, and queue a later look or the agreement reads. Throws only to be retried. */
	async function check(subject, step = 0) {
		if (subject?.stage === true) return checkStage(subject, step);
		// A merged run is never judged again: a step replayed after the merge would find no open pull request and say so.
		const current = await store.decisionOf(subject.runId);
		if (current?.outcome === "merged") return { outcome: "merged", reason: null };
		let entries;
		let floor;
		try { ({ entries, floor } = fileNow()); } catch (error) { if (error?.newer === true) throw Object.assign(new Error("the triggers file is newer"), { newer: true }); throw error; }
		const at = now();
		const facts = {};
		const found = grantEntryOf(entries, subject);
		if (found === null) return finish(subject, { at, grant: null, facts: { grant: "changed" }, reason: "grant-changed" });
		const { entry, grant } = found;
		facts.grant = "held";
		// Whether its set has a say is the grant's to say at every look: one that lost "together" waits for nothing it no longer asks for.
		if (grant.together !== true) subject = { ...subject, inSet: false };
		const digest = mergeGrantDigest(entry);
		const record = grantRecordDigest(entry);
		// What the grant asks for, until the change's class is known and its record says what it may.
		let mode = grantMerges(grant) ? "merge" : "shadow";
		// Issue #1231: the subject's forge answers every read; a forge this build has no adapter for is never judged.
		const f = adapterOf(subject);
		if (f === null) return finish(subject, { at, digest, record, mode, facts: { ...facts, forge: "unknown" }, reason: "unknown" });
		const { request, token } = await f.reads(subject.repo);
		// Issue #1228: the stop, read once per look before anything is spent; unreadable is unknown, never clear.
		const stopNow = await stoppedOrNull();
		const stop = stopNow === null ? "unknown" : stopNow ? "set" : "clear";
		// A merge asked of GitHub on an earlier look whose answer was never recorded (a crash, a store write that failed):
		// GitHub's own state of that pull request says what happened, and nothing is asked of it again.
		if (current?.outcome === "waiting" && current?.facts?.merge === "attempted" && Number.isSafeInteger(current.pullRequest)) {
			if (current.facts.set !== undefined) subject = { ...subject, inSet: true };
			const state = await f.read.pullRequestStateOf({ request, repo: subject.repo, number: current.pullRequest });
			const merged = state !== null && state.merged === true && state.head === current.head;
			return finish(subject, { at, digest, record, mode, head: current.head ?? null, pullRequest: current.pullRequest, facts: { ...current.facts, merge: merged ? "merged" : "unknown" }, reason: merged ? null : "unknown", merged, mergeCommit: merged ? state.mergeCommit : null });
		}
		const reasons = [];
		const unknown = () => reasons.push("unknown");
		if (subject.type !== "cron") {
			const can = await f.read.issueAuthorCanWrite({ request, repo: subject.repo, number: subject.target.number });
			facts.author = can === null ? "unknown" : can ? "writer" : "not-writer";
			if (can === false) reasons.push("author-not-writer"); else if (can === null) unknown();
		} else facts.author = "file";
		facts.clean = subject.clean === true ? "clean" : subject.waits === true ? "waits" : subject.clean === false ? "not-clean" : "unknown";
		if (subject.clean === false) reasons.push(subject.waits === true ? "run-waits" : "job-not-clean"); else if (subject.clean !== true) unknown();
		// Issue #1358: the branch is the item's, so what a later run on it is judged by may be what a task with options of its own
		// pushed. Asked of the item's record, before the merge identity and before a review is paid for.
		if (subject.type !== "cron") {
			const own = await Promise.resolve().then(() => ownOptions(subject)).catch(() => null);
			if (own !== false) { facts.options = own === true ? "own" : "unknown"; if (own === true) reasons.push("task-options"); else unknown(); }
		}
		const branch = branchOfSubject(subject);
		const defaultBranch = await f.read.defaultBranchOf({ request, repo: subject.repo });
		const pr = await f.read.findJobPullRequest({ request, repo: subject.repo, branch });
		let head = null;
		if (pr === null) { facts.pullRequest = "none"; reasons.push("no-pull-request"); }
		else if (pr.ambiguous || defaultBranch === null) { facts.pullRequest = "unknown"; unknown(); }
		// An author or a jobs' identity that could not be read is never a match (null equal to null), only unknown.
		else if (pr.authorId === null || f.selfId() === null || f.selfId() === undefined) { facts.pullRequest = "unknown"; unknown(); }
		else if (pr.authorId !== f.selfId() || pr.base !== defaultBranch) { facts.pullRequest = "not-job"; reasons.push("not-job-pull-request"); }
		else { facts.pullRequest = "job"; head = pr.head; }
		// The head is pinned at the first look, queued as the run ended: a later push (another run on the branch, a person)
		// is never judged as this run's work, and leaves it `head-moved`.
		if (head !== null && await lags(f, request, subject, { head, branch, at, minutes: grant.checksWaitMinutes })) {
			await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head: subject.head, pullRequest: pr.number, outcome: "waiting", reason: null, facts });
			await enqueue(`check-${step + 1}`, subject, { delayMs: MERGE_GATE_RECHECK_MS });
			return { outcome: "waiting", step };
		}
		if (head !== null && typeof subject.head === "string" && subject.head !== head) { facts.pullRequest = "moved"; reasons.push("head-moved"); head = null; }
		// The files of the change first (issue #1315): its class says whether the gate merges it at all, and so what else has to hold.
		// The files of one head are read once: a look while the checks run reuses the judgement it carries, unless the grant or the
		// deployment's floor changed since. Not one that stands on what a person approved: they may have taken it back since, with the
		// head where it was.
		let judged = null;
		if (head !== null) {
			const rules = rulesOf(record, floor);
			const kept = subject.judged;
			judged = kept?.head === head && kept.rules === rules && kept.facts?.approved === undefined ? kept : null;
			if (judged === null) {
				const base = await f.read.mergeBaseOf({ request, repo: subject.repo, base: defaultBranch, head, pullRequest: pr.number });
				if (base === null) judged = { head, rules, facts: { state: "unknown" }, reason: "unknown" };
				else {
					// Issue #1571: what a person approved for a protected file counts as seen. A look that fails says nothing was.
					const seen = await Promise.resolve().then(() => seenChanges({ kind: subject.kind, repo: subject.repo, branch, pr: pr.number })).catch(() => null);
					judged = { head, rules, base, ...judgeFiles(await f.read.readChangeSet({ repo: subject.repo, base, head, token }), grant, seen, floor) };
				}
			}
		}
		// A change the files already leave has no class, or a person's, and nothing to ask a record for.
		const cls = judged === null ? null : judged.facts.class ?? (judged.reason === null ? "normal" : null);
		if (cls === "low" || cls === "normal") {
			const may = await bar.modeOf(entry, cls);
			mode = may.mode;
			if (may.bar !== undefined) facts.bar = may.bar;
		}
		// Issue #1228: where the head was pinned. Merge mode merges only a head pinned at the run's own push.
		facts.pin = subject.pin === "push" ? "push" : "first-look";
		if (mode === "merge" && facts.pin !== "push") unknown();
		if (head !== null && pr.draft === true) reasons.push("draft");
		const next = { ...subject, ...(head !== null && { head }) };
		// Merging for real (issue #834): the merge identity, and a branch that holds what merging there stands on, as the
		// forge's adapter reads it (on GitHub an approving review only that identity gives, stale approvals dismissed, the
		// checks it names, no code owner's review; a classic rule read with the identity's Administration read). Before the
		// review, so nothing is spent where the deployment could not merge. Shadow records the branch and decides nothing.
		let access = null;
		if (mode === "merge" && facts.options === undefined) {
			access = await f.mergeAccess(subject.repo);
			facts.identity = access === null ? "missing" : "held";
			if (access === null) reasons.push("merge-identity-missing");
		}
		const readiness = defaultBranch === null ? { word: "unknown", requiredChecks: null } : await f.readiness({ request, access, repo: subject.repo, branch: defaultBranch });
		facts.branch = readiness.word;
		// Issue #1571: a branch that wants the last push approved by somebody else takes no approval of the merge identity on a commit that very
		// identity pushed, which is what an approved change to a protected file is. A person approves that one.
		if (access !== null && facts.branch === "ready" && readiness.lastPush === true && head !== null && (await ownCommit({ kind: subject.kind, repo: subject.repo, branch, head })) === true) facts.branch = "last-push";
		if (access !== null) {
			if (facts.branch === "unknown") unknown();
			else if (facts.branch !== "ready") reasons.push("branch-not-ready");
		}
		if (head !== null) {
			next.judged = judged;
			facts.files = judged.facts;
			if (judged.reason !== null) reasons.push(judged.reason);
			// Issue #1571: asked at every look, beside the files: a person's no holds the merge from the press on, and also where it did not come through.
			const back = await Promise.resolve().then(() => backAsked({ kind: subject.kind, repo: subject.repo, branch, pr: pr.number })).catch(() => null);
			if (back !== false) { facts.open = back === true ? "take-back" : "unknown"; if (back === true) reasons.push("take-back"); else unknown(); }
			// Whether every condition before the checks held: what the review is asked on, with the checks' own answer.
			const clearBefore = reasons.length === 0;
			const required = readiness.requiredChecks;
			const checks = await f.read.checksStateOf({ request, repo: subject.repo, sha: head, required, pullRequest: pr.number });
			let state = checks.state;
			// Merge mode counts every check reported on the head, required or not: a failing scan the branch does not
			// require still stops a merge, and one still running is waited for. So does a grant with a review in shadow
			// (issue #1310): its review is asked on every check, as an automation's own is, so a red build buys none.
			if ((mode === "merge" || grant.review !== undefined) && required !== null && state !== "failed" && state !== "unreadable") {
				const every = await f.read.checksStateOf({ request, repo: subject.repo, sha: head, required: null, pullRequest: pr.number });
				if (every.state === "failed" || every.state === "unreadable") state = every.state;
				else if (every.state === "pending" && state === "passed") state = "pending";
			}
			facts.checks = state;
			// With no ruleset naming the required checks, "passed" means only that what has reported so far passed: a job
			// that waits on another may not have registered yet. Such a pass counts only when a second look, one wait later,
			// sees the same checks passed.
			if (state === "passed" && required === null) {
				const seen = checks.names.join("\n");
				next.checksSeen = seen;
				if (subject.checksSeen !== seen) { state = "pending"; facts.checks = "passed-once"; }
			}
			if (state === "pending") {
				const until = (subject.endedAt ?? at) + grant.checksWaitMinutes * 60_000;
				if (at + MERGE_GATE_RECHECK_MS <= until && reasons.length === 0) {
					// Recorded as waiting, so the run's page says the gate looks again, then the next look is queued.
					await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest: pr.number, outcome: "waiting", reason: null, facts });
					await enqueue(`check-${step + 1}`, next, { delayMs: MERGE_GATE_RECHECK_MS });
					return { outcome: "waiting", step };
				}
				reasons.push("checks-pending");
			} else if (state === "failed") reasons.push("checks-failed");
			else if (state === "none") reasons.push("checks-none");
			else if (state !== "passed") unknown();
			// The grant's review by a second agent, asked once per head and only when every condition before it holds, its checks
			// passed among them (issue #1310: the owner's decision of 9 and 15 Dec), so nothing is spent on a change the floor or the
			// paths already leave, or on a red build. Its verdict comes back on a later look, which reads the checks again.
			// The deployment's switch is read before anything is spent: a stopped gate asks for no review.
			// A head with no checks at all is never merged here (`checks-none`), and is still reviewed once it stayed the same for two
			// looks, as an automation's own review is: what the review finds goes back to the job all the same.
			const noChecks = state === "none" && clearBefore && reasons.length === 1;
			// Issue #1315: a change whose every file is on the grant's own low list is merged on its checks: no review is bought for it.
			const review = cls === "low" ? undefined : grant.review;
			// Issue #1319: a set that stopped half way is a person's, whatever a review would say, so none is bought for its parts.
			if (review !== undefined && workSets !== null && grant.together === true && subject.type !== "cron" && reasons.length === 0 && stop === "clear") {
				const stands = await workSets.stopped(partOfSubject(subject, { pullRequest: pr.number, head }));
				if (stands !== null) return finish(subject, { at, digest, record, mode, head, pullRequest: pr.number, facts: { ...facts, set: partlyFacts(stands) }, reason: "set-partly-merged" });
			}
			if (review !== undefined && noChecks && stop === "clear" && subject.noneSeen !== head) {
				next.noneSeen = head;
				if (at + MERGE_GATE_RECHECK_MS <= (subject.endedAt ?? at) + grant.checksWaitMinutes * 60_000) {
					facts.review = "waiting";
					await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest: pr.number, outcome: "waiting", reason: null, facts });
					await enqueue(`check-${step + 1}`, next, { delayMs: MERGE_GATE_RECHECK_MS });
					return { outcome: "waiting", step };
				}
			}
			if (review === undefined) facts.review = grant.review === undefined ? "none" : "skipped-low";
			else if ((reasons.length === 0 || (noChecks && subject.noneSeen === head)) && stop === "clear") {
				// Once per head (issue #1310): the run's own verdict, else the one any run's review gave this head, a grant's or an
				// automation's own (`stageReviewKey`), so a follow-up that pushed nothing, a relabel or a force-push back to an old
				// head buys no second review.
				const reviewKey = stageReviewKey(subject.kind ?? "github", subject.repo, head, reviewIdentityOf(review, entry.run));
				const own = await store.reviewOf(subject.runId);
				const said = own !== null && own.head === head ? own : await store.reviewOf(reviewKey);
				if (said !== null && said.head === head) {
					// Issue #1315: a reviewer who wants a person to see it found nothing wrong. Its reason stays with the verdict, which `facts.said` names.
					facts.review = said.person === true ? "person" : said.verdict ?? "missing";
					if (said.person === true) facts.said = said === own ? subject.runId : reviewKey;
					if (said.person === true) reasons.push("review-person");
					else if (said.verdict === "reject") reasons.push("review-rejected");
					else if (said.verdict !== "approve") reasons.push("review-missing");
				} else {
					facts.review = "requested";
					await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest: pr.number, outcome: "waiting", reason: null, facts });
					// The verdict's look and the deadline's both start again from this step, so the next look's id is one never used.
					// The deadline decides when the review never settles (a worker lost mid-container, a store that failed).
					// A head whose review never ran is asked again under the job of its last miss: the head's job is kept, and adds
					// nothing, and every run that asks after one miss shares one job (`reviewJobIdOf`).
					const missed = reviewMissOf(await store.reviewOf(reviewMissedKey(reviewKey)));
					const asked = { ...next, reviewStep: step, reviewKey, ...(missed > 0 && { reviewMissed: missed }) };
					await enqueue("check-deadline", { ...asked, reviewPr: pr.number }, { delayMs: MERGE_REVIEW_DEADLINE_MS });
					await enqueueReview({ subject: asked, head, base: judged.base, pullRequest: pr.number }, entry.run);
					return { outcome: "waiting", step, review: "requested" };
				}
			}
		}
		// Issue #1573: a test of the task that a person has still to do, whatever this head's review said and whoever asked for that review: read
		// here, last, where the merge is decided, so no way that led to this look goes round it.
		if (pr !== null) {
			const open = await Promise.resolve().then(() => testOpen(subject, pr.number, head)).catch(() => null);
			if (open !== false) { facts.test = open === true ? "open" : "unknown"; if (open === true) reasons.push("test-open"); else unknown(); }
		}
		// What else of the task is open, asked where nothing before it holds the merge: a later run may have asked something, or still work.
		if (pr !== null && reasons.length === 0 && stop === "clear") {
			const word = await openOf(subject, pr.number, head);
			if (word !== null) facts.open = word;
			// Another run is waited for, no longer than the checks were from when it was first seen, and then the merge is a person's.
			const since = subject.openSince ?? at;
			if (word === "run-open" && at + MERGE_GATE_RECHECK_MS <= since + grant.checksWaitMinutes * 60_000) {
				await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest: pr.number, outcome: "waiting", reason: null, facts });
				await enqueue(`check-${step + 1}`, { ...next, openSince: since }, { delayMs: MERGE_GATE_RECHECK_MS });
				return { outcome: "waiting", step };
			}
			if (word !== null) reasons.push(word);
		}
		// Issue #1581: while main fails a merge of the same files waits, and afterwards the ones that waited go in their old order. Asked last of
		// all, where the change would merge: what holds it for another reason is said instead, and nothing is asked of main for it.
		const mainHolds = async () => mainCheck.holds({ kind: subject.kind ?? "github", repo: subject.repo, runId: subject.runId, number: pr.number, branch, files: async () => {
			// Forgejo says only on the pull request itself how many files it changes, which is what tells a whole list from a page of one.
			const seen = await f.read.lookPullRequestOf({ request, repo: subject.repo, number: pr.number });
			const got = await f.read.pullRequestPathsOf({ request, repo: subject.repo, number: pr.number, changedFiles: seen?.changedFiles ?? null });
			return got?.whole === true ? got.paths : null;
		} });
		const waitForMain = async (held) => {
			delete facts.set;
			const nextStep = step + 1;
			const since = await mainCheck.hold(held.id, subject.runId, { at, number: pr.number, jobId: mergeGateJobId(subject.runId, `check-${nextStep}`) });
			facts.main = held.why === "main-turn" ? "turn" : "fails";
			if (nextStep > LAST_STEP || at - since > MERGE_MAIN_WAIT_MS) return finish(subject, { at, digest, record, mode, head, pullRequest: pr.number, facts, reason: "main-fails" });
			await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest: pr.number, outcome: "waiting", reason: null, facts });
			await enqueue(`check-${nextStep}`, next, { delayMs: MERGE_MAIN_LOOK_MS });
			return { outcome: "waiting", step, main: facts.main };
		};
		if (pr !== null && reasons.length === 0 && stop === "clear" && mode === "merge" && mainCheck !== null) {
			const held = await mainHolds();
			if (held !== null) return waitForMain(held);
		}
		// Issue #1319: a grant that merges the parts of a set together asks after everything else, so a part that is ready says so and one that is
		// not is never waited on for longer than it takes to hear it. Shadow asks as well: "the set would merge" is what it records.
		const waitForSet = async (said) => {
			const since = said.since ?? subject.setSince ?? at;
			facts.set = { word: said.hold, ...(said.waits !== undefined && { waits: said.waits.map((p) => ({ ref: p.ref, word: p.word })) }), ...(said.next !== undefined && { next: said.next }), ...(said.merged !== undefined && { merged: said.merged, why: said.stopped?.reason ?? null, of: said.stopped?.ref ?? null }) };
			const left = (reason) => finish(subject, { at, digest, record, mode, head, pullRequest: pr.number, facts, reason });
			if (said.hold === "partly") return left("set-partly-merged");
			if (SET_WHY.includes(said.hold) || step + 1 > LAST_STEP || at - since > MERGE_MAIN_WAIT_MS) return left("parts-not-ready");
			// It waits for its set and no longer for main: whatever waits behind it there goes on.
			await mainCheck?.released(subject.runId);
			await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest: pr.number, outcome: "waiting", reason: "parts-not-ready", facts });
			await enqueue(`check-${step + 1}`, { ...next, setSince: since }, { delayMs: MERGE_SET_LOOK_MS });
			return { outcome: "waiting", step, set: said.hold };
		};
		if (workSets !== null && grant.together === true && subject.type !== "cron" && pr !== null && reasons.length === 0 && stop === "clear") {
			const said = await workSets.look({ ...partOfSubject(subject, { pullRequest: pr.number, head }), merges: mode === "merge", jobId: mergeGateJobId(subject.runId, `check-${step + 1}`) });
			subject = { ...subject, inSet: said !== null };
			next.inSet = said !== null;
			if (said?.hold !== undefined) return waitForSet(said);
			if (said?.person === true) {
				// Every part is ready and at least one of them only a person may merge: nothing of the set is merged here, whatever this grant says.
				facts.set = { word: "ready", order: said.order };
				return finish(subject, { at, digest, record, mode: "shadow", head, pullRequest: pr.number, facts, reason: null });
			}
			if (said !== null) facts.set = { word: "merging", order: said.order };
		}
		facts.stop = stop;
		if (stop === "set") reasons.push("stop-switch");
		else if (stop === "unknown") unknown();
		// A reason word this list does not know is still a reason: the run is left, never merged.
		let reason = MERGE_GATE_REASONS.find((word) => reasons.includes(word)) ?? (reasons.length > 0 ? "unknown" : null);
		// Every condition held, in merge mode: the one file that merges approves and merges this head with the identity.
		// The attempt is recorded first, so a look after a crash reads GitHub's answer instead of asking again.
		if (reasons.length === 0 && reason === null && mode === "merge") {
			await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest: pr.number, outcome: "waiting", reason: null, facts: { ...facts, merge: "attempted" } });
			// The stop is read once more inside, right before the approval: any answer but "not stopped" stops it there. So does what a person
			// or another run opened since, which is then the reason and not the switch.
			let late = null;
			let lateMain = null;
			let lateSet = false;
			// A read of main or of the set that failed holds this merge back and is said as what it is: the look fails, and is tried again.
			let lateFault = null;
			const read = async (ask) => { try { return await ask(); } catch (error) { lateFault = error; return null; } };
			const holds = async () => (await stoppedOrNull()) !== false || (late = await openOf(subject, pr.number, head)) !== null || (mainCheck !== null && ((lateMain = await read(mainHolds)) !== null || lateFault !== null))
				|| (inSet(subject) && (lateSet = (await read(() => workSets.still(partOfSubject(subject, { pullRequest: pr.number, head })))) !== true));
			const merged = await f.merge({ request: access.request, self: access.self ?? null, repo: subject.repo, number: pr.number, head, base: defaultBranch, method: grant.method ?? null, stopped: holds });
			if (merged?.merged === true) {
				facts.merge = "merged";
				return finish(subject, { at, digest, record, mode, head, pullRequest: pr.number, facts, reason: null, merged: true, mergeCommit: merged.mergeCommit });
			}
			// Held back before anything was asked of the forge, or between two attempts it clearly refused, with the approval taken back.
			const nothingStands = merged?.approval === undefined || (merged.reason === "stop-switch" && merged.approval !== "standing");
			if (lateFault !== null && nothingStands) {
				// Nothing of it stands at the forge, so the next look is one like any other and no read of what came of a merge.
				await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest: pr.number, outcome: "waiting", reason: null, facts });
				throw lateFault;
			}
			// Main broke in between: this one waits as the others do, and no approval of it stands.
			if (lateMain !== null && nothingStands) return waitForMain(lateMain);
			// Another part of the set stopped being ready in between, or the set stopped: this one waits, or hears it at its next look.
			if (lateSet && nothingStands) return waitForSet({ hold: "parts", waits: [] });
			reason = late ?? (MERGE_GATE_REASONS.includes(merged?.reason) ? merged.reason : "unknown");
			if (late === null) facts.merge = reason;
			else facts.open = late;
			if (merged?.approval !== undefined) facts.approval = merged.approval;
		}
		return finish(subject, { at, digest, record, mode, head, pullRequest: pr?.number ?? null, facts, reason });
	}

	const partlyFacts = ({ merged, stopped }) => ({ word: "partly", merged, why: stopped?.reason ?? null, of: stopped?.ref ?? null });
	/** The pull request of a part that is left, where a person merged it: its number, or null. `last`: no other look comes, so one that cannot be read counts as not merged. */
	async function mergedByHand(subject, pullRequest, last) {
		const f = adapterOf(subject);
		const number = pullRequest ?? (await store.decisionOf(subject.runId))?.pullRequest ?? null;
		if (f === null || !Number.isSafeInteger(number)) return null;
		try {
			const { request } = await f.reads(subject.repo);
			return (await f.read.pullRequestStateOf({ request, repo: subject.repo, number }))?.merged === true ? number : null;
		} catch (error) { if (!last) throw error; return null; }
	}

	async function finish(subject, { at, digest = null, record = null, mode = null, head = null, pullRequest = null, facts, reason, merged = false, mergeCommit = null, last = false }) {
		// Issue #1319: said to the set before it is recorded, so a retry after a crash says it again: a merge lets the next part go, and a part
		// that is left after another one merged stops the set, which is then why it is left.
		if (inSet(subject)) {
			const byHand = merged || reason === null ? null : await mergedByHand(subject, pullRequest, last);
			const stops = await workSets.ended(partOfSubject(subject, { pullRequest: byHand ?? pullRequest, head }), { merged, reason, byHand: byHand !== null });
			if (stops !== null) {
				facts = { ...facts, set: partlyFacts(stops) };
				reason = "set-partly-merged";
			}
		}
		const outcome = merged ? "merged" : reason === null ? "would-merge" : "left";
		const kept = await recordDecision(subject, { v: 1, runId: subject.runId, at, digest, mode, head, pullRequest, outcome, reason, facts, ...(record !== null && { record }), ...(record !== null && Number.isSafeInteger(pullRequest) && { change: `${subject.kind ?? "github"}:${subject.repo}#${pullRequest}`.toLowerCase() }), ...(merged && typeof mergeCommit === "string" && { mergeCommit }) });
		// The store keeps a merged decision over any later one (a second look that raced the merge): this run is merged.
		if (kept === false) return { outcome: "merged", reason: null };
		log("merge_gate_decided", { runId: subject.runId, outcome, reason });
		await mainCheck?.released(subject.runId);
		// A merged pull request has no person's verdict to read back: there is nothing left for a person to merge or close.
		if (pullRequest !== null && outcome !== "merged") {
			for (const [i, delayMs] of MERGE_GATE_AGREEMENT_DELAYS_MS.entries()) await enqueue(`agreement-${i}`, { ...subject, pullRequest, ...(head !== null && { head }) }, { delayMs });
		}
		return { outcome, reason };
	}

	/**
	 * A check step that failed on its last attempt (a forge that kept answering 5xx, a fetch that timed out): recorded
	 * `left`, `unknown`, so the run's page and the trigger's counts never keep a `waiting` nothing will finish. An
	 * agreement step that fails records nothing: its decision stands.
	 */
	async function giveUp(subject, step) {
		if (typeof step !== "string" || !step.startsWith("check-")) return { outcome: null };
		// A review stage records no decision: its next run asks again, and nothing waits on it.
		if (subject?.stage === true) {
			log("review_stage_ended", { runId: subject.runId ?? null, why: "unavailable" });
			return { outcome: null };
		}
		// A run already decided keeps its decision: only a first look, or one while the gate waits, is ended as unknown.
		const current = await store.decisionOf(subject.runId);
		if (current !== null && current.outcome !== "waiting") return { outcome: null };
		// Its set is told whether or not this look got as far as asking it: a part nobody looks at any more is not ready.
		return finish({ ...subject, inSet: true }, { at: now(), head: subject.head ?? null, facts: { grant: "held", stage: "unavailable" }, reason: "unknown", last: true });
	}

	/** Why a review never settled: the machine it was placed on is gone (issue #1321), or no more than that its time is up. */
	const unsettledWhy = async (subject) => ((await Promise.resolve().then(() => reviewAway(subject)).catch(() => false)) === true ? "machine-away" : "timed-out");

	/**
	 * Issue #1604: when the deadline is instead, for a review that a pause window over everything held: the hours it has start at that
	 * window's end. Null for one that no window held, one whose hours are over since, and one that settled. Throws where the mark
	 * cannot be read, and the look is tried again.
	 */
	async function laterDeadline(subject) {
		const held = await reviewHeldUntil(subject);
		if (held === null || held + MERGE_REVIEW_DEADLINE_MS <= now() + 1000) return null;
		const settled = async (key) => typeof key === "string" && (await store.reviewOf(key))?.head === subject.head;
		if (await settled(subject.reviewKey) || (subject.stage !== true && await settled(subject.runId))) return null;
		return held + MERGE_REVIEW_DEADLINE_MS;
	}

	/**
	 * The review's deadline (issue #834): a review that never settled (its worker lost mid-container, its store write or
	 * its look's queueing failed) stores no verdict, and the gate's look leaves the pull request `review-missing`. A
	 * review that did settle is its own look's, unless the run still waits on it, which means that look was never queued.
	 */
	async function reviewDeadline(subject) {
		const later = await laterDeadline(subject);
		if (later !== null) return { outcome: null, lookAgainAt: later };
		if (subject?.stage === true) return stageDeadline(subject);
		// A review of this head that another run asked for (its job is one a head, issue #1310) is this run's verdict too, the
		// same review alone: the key its look asked under names it.
		const byHead = typeof subject.reviewKey === "string" ? await store.reviewOf(subject.reviewKey) : null;
		const timedOut = { v: 1, head: subject.head, verdict: null, reason: await unsettledWhy(subject), at: now() };
		// The job this run waited for is kept: a later run would wait for this deadline again, so the head is marked as one whose
		// review never settled, before the run's result, and the next run asks under the job of this miss. The mark is no verdict
		// of the head, and moves only from the miss this run asked under.
		if ((byHead === null || byHead.head !== subject.head) && typeof subject.reviewKey === "string") await store.markReviewMissed({ key: subject.reviewKey, after: reviewMissOf({ n: subject.reviewMissed }), review: timedOut });
		const stored = await store.setReview({ runId: subject.runId, review: byHead !== null && byHead.head === subject.head ? byHead : timedOut });
		if (!stored) {
			const current = await store.decisionOf(subject.runId);
			if (current?.outcome !== "waiting" || current?.facts?.review !== "requested") return { outcome: null };
		} else if (byHead === null || byHead.head !== subject.head) {
			log("merge_review_timed_out", { runId: subject.runId });
			// Issue #1310: the item's work record says the head was not reviewed, which is no rejection.
			await Promise.resolve(onReview({ subject, head: subject.head, pullRequest: subject.reviewPr ?? null, verdict: null, reason: timedOut.reason, runId: null, at: now() })).catch(() => {});
		}
		return check(subject, reviewStepOf(subject));
	}

	/**
	 * One look of a review of an automation's own (`run.review`, issue #1310): the run's own pull request at its pinned head, its
	 * checks waited for, and the review asked once for that head. It records no decision and merges nothing, so every way it ends
	 * is a log line and `{ outcome: null, why }`: the item's card says what stands from its work record, and the run that pushes
	 * next has looks of its own. Throws only to be retried.
	 *
	 * WHEN: the head's checks passed, the same names at two looks five minutes apart, since a check that waits on another may not
	 * show yet and no ruleset is read here; or, on a repository with none, the head had none at two looks (the owner's decision of
	 * 15 Dec). Failed checks end it: they go back to the job as a follow-up, whose push is a new head with looks of its own.
	 */
	async function checkStage(subject, step) {
		const end = (why) => {
			log("review_stage_ended", { runId: subject.runId, why });
			return { outcome: null, why };
		};
		let entries;
		try { entries = entriesNow(); } catch (error) { if (error?.newer === true) throw Object.assign(new Error("the triggers file is newer"), { newer: true }); throw error; }
		const found = stageEntryOf(entries, subject);
		if (found === null) return end("review-changed");
		const f = adapterOf(subject);
		if (f === null) return end("unknown");
		if (subject.clean === false) return end("job-not-clean");
		// Issue #1358: a task started with an option of a person's own is not the run the automation's review was set for.
		if (subject.type !== "cron" && (await Promise.resolve().then(() => ownOptions(subject)).catch(() => null)) !== false) return end("task-options");
		const at = now();
		const { request } = await f.reads(subject.repo);
		const branch = branchOfSubject(subject);
		const defaultBranch = await f.read.defaultBranchOf({ request, repo: subject.repo });
		const pr = await f.read.findJobPullRequest({ request, repo: subject.repo, branch });
		if (pr === null) return end("no-pull-request");
		const self = f.selfId();
		if (pr.ambiguous || defaultBranch === null || pr.authorId === null || self === null || self === undefined) return end("unknown");
		if (pr.authorId !== self || pr.base !== defaultBranch) return end("not-job-pull-request");
		// Pinned at what the run pushed, as the gate pins it: a later push is another run's head, reviewed by that run's looks.
		if (typeof subject.head === "string" && subject.head !== pr.head) {
			if (!(await lags(f, request, subject, { head: pr.head, branch, at, minutes: REVIEW_CHECKS_WAIT_MINUTES }))) return end("head-moved");
			await enqueue(`check-${step + 1}`, subject, { delayMs: MERGE_GATE_RECHECK_MS });
			return { outcome: "waiting", step };
		}
		if (pr.draft === true) return end("draft");
		const head = pr.head;
		const next = { ...subject, head };
		const checks = await f.read.checksStateOf({ request, repo: subject.repo, sha: head, required: null, pullRequest: pr.number });
		let state = checks.state;
		if (state === "passed") {
			const seen = (Array.isArray(checks.names) ? checks.names : []).join("\n");
			next.checksSeen = seen;
			if (subject.checksSeen !== seen) state = "pending";
		} else if (state === "none") {
			next.noneSeen = head;
			if (subject.noneSeen !== head) state = "pending";
		}
		if (state === "pending" || state === "unreadable") {
			const until = (subject.endedAt ?? at) + REVIEW_CHECKS_WAIT_MINUTES * 60_000;
			if (at + MERGE_GATE_RECHECK_MS <= until) {
				await enqueue(`check-${step + 1}`, next, { delayMs: MERGE_GATE_RECHECK_MS });
				return { outcome: "waiting", step };
			}
			return end(state === "pending" ? "checks-pending" : "unknown");
		}
		if (state === "failed") return end("checks-failed");
		if (state !== "passed" && state !== "none") return end("unknown");
		// Once per head by the same review, whichever run pushed it: a comment's run that pushed nothing pins the head an earlier
		// run's look asked for. A head whose review never ran is asked again, under the job of its last miss.
		const reviewKey = stageReviewKey(subject.kind, subject.repo, head, reviewIdentityOf(found.review, found.entry.run));
		if (await store.reviewOf(reviewKey) !== null) return end("reviewed");
		const missed = reviewMissOf(await store.reviewOf(reviewMissedKey(reviewKey)));
		const base = await f.read.mergeBaseOf({ request, repo: subject.repo, base: defaultBranch, head, pullRequest: pr.number });
		if (base === null) return end("unknown");
		const asked = { ...next, reviewStep: step, reviewKey, reviewPr: pr.number, ...(missed > 0 && { reviewMissed: missed }) };
		await enqueue("check-deadline", asked, { delayMs: MERGE_REVIEW_DEADLINE_MS });
		await enqueueReview({ subject: asked, head, base, pullRequest: pr.number }, found.entry.run);
		log("review_stage_requested", { runId: subject.runId, checks: state });
		return { outcome: "waiting", step, review: "requested" };
	}

	/** The deadline of a review of an automation's own: one that never settled is stored as no verdict, and the item says so. */
	async function stageDeadline(subject) {
		if (typeof subject?.reviewKey !== "string" || typeof subject.head !== "string") return { outcome: null };
		// Never the head's key: a review that never settled is no review of the head, and the next run asks again. One that did settle
		// (the head's job, whichever run asked it) is the head's, and its deadline says nothing; nor does one whose miss is marked.
		const reason = await unsettledWhy(subject);
		const stored = (await store.markReviewMissed({ key: subject.reviewKey, after: reviewMissOf({ n: subject.reviewMissed }), review: { v: 1, head: subject.head, verdict: null, reason, at: now() } })) > 0;
		if (stored) {
			log("merge_review_timed_out", { runId: subject.runId });
			await Promise.resolve(onReview({ subject, head: subject.head, pullRequest: subject.reviewPr ?? null, verdict: null, reason, runId: null, at: now() })).catch(() => {});
		}
		return { outcome: null };
	}

	/** A person's verdict on a decided run, read back from the forge. Never throws for a read the forge refused. */
	async function agreement(subject) {
		const f = adapterOf(subject);
		if (f === null) return { read: false };
		const { request } = await f.reads(subject.repo);
		const state = await f.read.pullRequestStateOf({ request, repo: subject.repo, number: subject.pullRequest });
		if (state === null) return { read: false };
		// A pull request merged at another head than the one judged (a later run pushed on) is no verdict on this decision.
		const person = state.merged && typeof subject.head === "string" && state.head !== null && state.head !== subject.head ? "moved" : state.merged ? "merged" : state.closed ? "closed" : "open";
		await store.agreement({ runId: subject.runId, person, at: now() });
		// Issue #1315: a class's record counts what a person then did with a pull request the gate would have merged.
		const said = comparedRowOf(await store.decisionOf(subject.runId), person);
		if (said !== null) await store.compare(said);
		return { read: true, person };
	}

	/** What a pull request the gate merged came to (issue #1315): one that was taken back, or whose merge failed its checks, counts against its class. */
	async function mergeHeld({ runId, held }) {
		const said = mergedRowOf(await store.decisionOf(runId), held);
		if (said !== null) await store.compare(said);
		return said !== null;
	}

	return { afterRun, check, agreement, giveUp, reviewDeadline, mergeHeld, adoptBar: () => bar.adopt() };
}

/** What the default branch requires, as one word: `ready`, `no-review`, `stale-kept`, `no-checks` or `unknown`. */

/** What a judgement of the files stood on: the grant, and the floor of the deployment. */
const rulesOf = (record, floor) => createHash("sha256").update(JSON.stringify([record, floor])).digest("hex").slice(0, 16);

const NO_FILE = "000000";
const sideOf = (mode, blob) => (mode === NO_FILE ? null : { blob, mode });

/**
 * The files condition: the first floor word, then a path off the grant's paths, then the class of the change (issue #1315, `floor` the
 * deployment's own `mergeFloor`), then the limits. Counts and words only, never a path.
 *
 * Issue #1571: `seen(path, was, now)` says whether a person approved everything the pull request does to a PROTECTED file, by the
 * blobs and modes on both sides (`seenByAPerson`). Such a file leaves the floor and the paths, since a person looked at those very
 * lines. It counts for the limits as any other does, and nothing else is lifted: a manifest, a rename, a link and a submodule are judged as before.
 */
export function judgeFiles({ changes: all, lines, binary = 0 }, grant, seen = null, floor = []) {
	const files = all.length;
	const approved = (c) => seen !== null && ["A", "M", "D"].includes(c.status) && protectedWord(c.path, floor) !== null && typeof c.dstBlob === "string" && seen(c.path, sideOf(c.srcMode, c.srcBlob), sideOf(c.dstMode, c.dstBlob)) === true;
	const changes = all.filter((c) => !approved(c));
	const facts = { state: "read", files, lines, ...(changes.length < files ? { approved: files - changes.length } : {}) };
	if (files === 0) return { facts: { ...facts, state: "no-change" }, reason: "no-change" };
	for (const change of changes) {
		const word = changeFloor(change, { allowManifests: grant.allowManifests });
		if (word !== null) return { facts: { ...facts, state: word === "rename" || word === "copy" || word === "symlink" || word === "submodule" ? word : "floor", floor: word }, reason: ["rename", "copy", "symlink", "submodule"].includes(word) ? word : "floor" };
	}
	if (binary > 0) return { facts: { ...facts, state: "binary", binary }, reason: "binary" };
	const off = changes.filter((change) => !pathAllowed(change.path, grant.paths)).length;
	if (off > 0) return { facts: { ...facts, state: "off-paths", off }, reason: "file-off-paths" };
	// Issue #1315: the class of what is left, on the record only where a person wrote classes or the deployment keeps a floor of its own.
	const { class: cls, person } = classOfChange(changes, grant, floor);
	if (grant.classes !== undefined || floor.length > 0) facts.class = cls;
	if (cls === "person") return { facts: { ...facts, state: "person", person }, reason: "class-person" };
	if (files > grant.maxFiles) return { facts: { ...facts, state: "too-many-files" }, reason: "too-many-files" };
	if (lines > grant.maxLines) return { facts: { ...facts, state: "too-many-lines" }, reason: "too-many-lines" };
	return { facts, reason: null };
}
