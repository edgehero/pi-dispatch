/**
 * Follow-ups (issue #1309 part 3, `REQ-FOLLOW-UPS`, `DES-FOLLOW-UPS`): when a job's own pull request goes red or stops
 * merging cleanly, the work goes back to the job that made the change, a few times at most, and then to a person. This
 * file holds the rules and nothing that acts: what a trigger says (`run.followUp`), what counts as the same failure, how
 * many rounds are used, and what one look at an item decides. Reading the forge, the claim and the queue are
 * follow-up-start.mjs's.
 *
 * NOBODY ASKS FOR ONE OF THESE JOBS BY ITSELF, so every rule here is written to refuse: what cannot be read starts
 * nothing, and a stop holds until a person does something about the item.
 *
 * On by default (the owner's decision of 2026-12-09) for a label trigger with `run.resume: true`: a trigger says
 * `mode: "off"` or `"shadow"`, and a project opts out in projects.json (`followUps: false`), which beats the trigger.
 *
 * Pure and fs-free: the loader imports it, so the receiver and the console judge the field by the same rule.
 */
import { createHash } from "node:crypto";
import { parseUsdMicros } from "./money.mjs";
import { isNoLimit, noLimitRefusal } from "./no-limit.mjs";
import { REVIEW_FINDINGS_MAX, REVIEW_FINDING_KEY_RE, REVIEW_FINDING_LINE_MAX, reviewCapOf, reviewOfEntry } from "./review-stage.mjs";
import { neverBegan } from "./setup-reasons.mjs";

export const FOLLOW_UP_MODES = Object.freeze(["off", "shadow", "on"]);
/** What a follow-up may be about, in the order they are looked for: checks seldom run on a branch that does not merge. */
export const FOLLOW_UP_CAUSES = Object.freeze(["conflict", "checks"]);
/**
 * What a follow-up job may be about (issue #1310): the two a trigger lists, and a review's rejection, looked for last, since a
 * review comes only after the checks passed. `run.followUp.on` never names `review`: a rejection with findings goes back
 * wherever follow-ups are on and the automation has a review, so the file's field and its version stay as they are.
 */
export const FOLLOW_UP_JOB_CAUSES = Object.freeze([...FOLLOW_UP_CAUSES, "review"]);
/**
 * How many rounds a task gets when its trigger says nothing, and the most one may say (issue #1568): each a follow-up sent for it,
 * whatever it was for. `run.followUp.maxTries` is the field, from before it was called a round; a file that says 4 or 5 needs a
 * loader that knows them (`TRIGGER_RUN_VALUE_VERSIONS`).
 */
export const FOLLOW_UP_TRIES = 3;
export const FOLLOW_UP_TRIES_MAX = 5;
/**
 * The trigger type whose runs get follow-ups. #1309 names issue triggers too, whose runs push to `pi/issue-<n>` as a
 * label's do, but an issue trigger fires when an issue closes and a closed issue gets no follow-up, so one there could
 * never go out: its field is refused by name rather than accepted and silent.
 */
export const FOLLOW_UP_RUN_TYPES = Object.freeze(["label"]);
/** The four reasons following stops and a person takes over. `person` beside them is Stop following, a person's own act. */
export const FOLLOW_UP_STOPS = Object.freeze(["follow-up-cap", "follow-up-repeat", "follow-up-item-spend", "follow-up-head-taken"]);
/**
 * HOW A TASK ENDS (issue #1568, REQ-TASK-ROUNDS). At three of those stops a person is asked once, by pi-dispatch and not by pi, how the
 * task should end: its rounds are used, a round found nothing new, or the next would pass what it may cost. Where someone else pushed,
 * a person has the work already and nobody is asked. What they choose:
 *
 *   last      one last round, for what is left and for nothing else
 *   smaller   one last round that takes what is left out of the change, so that the rest is ready
 *   own       one last round, by a finish line in the person's words (finish-line.mjs)
 *   merge     no round: what is left becomes issues, and a person merges
 *   close     no round: its pull request and its issue are closed
 *
 * After it nothing goes back by itself and nobody is asked again: it merges, or it closes. A round that was asked for and never ran
 * (the branch moved, an hour passed, its pickup found nothing left) ended nothing, so the question stands again.
 */
export const TASK_END_STOPS = Object.freeze(["follow-up-cap", "follow-up-repeat", "follow-up-item-spend"]);
export const TASK_END_ROUNDS = Object.freeze(["last", "smaller", "own"]);
export const TASK_ENDS = Object.freeze([...TASK_END_ROUNDS, "merge", "close"]);
/** Why nothing goes back any more, beside the four stops and `person`: a person said how the task ends. */
export const TASK_ENDED = "ended";
/**
 * What each stop says, for an automation's page, a task that stopped and docs/follow-ups.md alike, one list: `lead` what happened
 * (after how many rounds where it is the rounds), `rest` the end of the sentence, and `came` how a task that stopped this way came to
 * a person. `conflict` is the same of a stop over a conflict, where the words of failed checks would be untrue.
 */
export const FOLLOW_UP_STOP_WORDS = Object.freeze({
	"follow-up-cap": Object.freeze({ lead: (tries) => `After ${tries} ${tries === 1 ? "round" : "rounds"}`, rest: " of one task: checks, conflicts and a review's findings together.", came: "after its last round" }),
	"follow-up-repeat": Object.freeze({ lead: () => "The same checks fail again.", rest: " The same failures are never sent twice.", came: "after the same checks failed again", conflict: Object.freeze({ lead: () => "The same conflict again.", rest: " It still does not merge into the same commit, and one conflict is never sent twice." }), review: Object.freeze({ lead: () => "The same findings again.", rest: " The reviewer found the same things at the next head, and the same findings are never sent twice." }) }),
	"follow-up-item-spend": Object.freeze({ lead: () => "The task's limit.", rest: " The next round would pass what one task may cost.", came: "at the task's limit" }),
	"follow-up-head-taken": Object.freeze({ lead: () => "Someone else pushed", rest: " to its branch: a person took over.", came: "after someone else pushed" }),
});
/**
 * How long a claim whose job no queue ever got waits for the machine it was placed on (issue #1321) before it is given up and a person is
 * asked. It cannot go to another one: that machine's queue might have the job.
 */
export const FOLLOW_UP_MACHINE_GONE_MS = 60 * 60_000;
/** The machine an entry's job goes to, off its own queue's name (`pi-jobs@<name>`), or null for the shared one. */
export const followUpMachineOf = (entry) => /^pi-jobs@(.+)$/.exec(entry?.queue ?? "")?.[1] ?? null;
/** What a follow-up waits for (`held`), and what one cannot be sent for (`unable`): the words docs/follow-ups.md explains. */
export const FOLLOW_UP_HELD = Object.freeze(["in-flight", "machine-away", "checks-pending", "asked", "on-hold", "busy", "paused", "unread", "moved", "pull-request-changed", "item-closed"]);
export const FOLLOW_UP_UNABLE = Object.freeze(["draft", "push-unread", "author-not-writer", "author-unread", "labels-changed", "too-many-checks"]);
/** The reasons a queued follow-up ends with at pickup, beside the four: its mode is off now, or nothing is left to fix. */
export const FOLLOW_UP_OFF_REASON = "follow-up-off";
export const FOLLOW_UP_STALE_REASON = "follow-up-stale";
/**
 * The forges a follow-up may start a job on: those whose lab measured EVERY field a start stands on (who pushed the
 * head, each failed check's conclusion and note, whether it merges). On any other it is recorded and not sent, with
 * `forge-not-measured` as its why. A test holds each `true` to that forge's own lab file, so a forge is switched on by
 * recording its answers and never by this line alone.
 *
 * GitLab and Azure DevOps wait for their labs (#1250, #1253). GitLab has a second reason: its pipelines' names change
 * with every run, so "never the same failures twice" cannot hold there as it is written.
 */
export const FOLLOW_UP_ACTS = Object.freeze({ github: true, forgejo: true, gitlab: false, azure: false });
/**
 * How many sent and shadow entries an item's record keeps, so that it stays well within the record's bytes beside 50 runs;
 * an item that reached it gets no follow-up again, ever.
 */
export const FOLLOW_UPS_KEPT = 20;
/** How long checks still running beside a failed one are waited for, from when the head last moved: the merge gate's own. */
export const FOLLOW_UP_CHECKS_WAIT_MS = 120 * 60_000;
/** A failed check's own note that reaches the job, and how many checks: the rest are counted in the job's own tools. */
export const FOLLOW_UP_SUMMARY_BYTES = 2_048;
export const FOLLOW_UP_CHECKS_KEPT = 20;
const CHECK_NAME_MAX = 200;
const LINK_MAX = 500;

const KEYS = Object.freeze(["mode", "on", "maxTries", "maxCostUsd", "maxItemUsd"]);

/**
 * The normalized `run.followUp`, or undefined when the trigger says nothing. Throws a plain Error naming the first
 * problem, which the loader wraps with the entry and the file (`validateMergeGrant`'s arrangement, merge-grant.mjs).
 *
 * A NEAR MISS IS REFUSED BY NAME, `run.waitFor`'s rule and for its reason turned round: follow-ups are on when the field is
 * absent, so a `run.followup` with `mode: "off"` the loader dropped would go on starting paid jobs under a file that
 * reads as though it stopped them.
 *
 * A FOLLOW-UP KEEPS A NUMBER (issue #1456). Under `run.maxCostUsd: "none"` the trigger has no cap for a follow-up to take,
 * and nobody presses for one, so a trigger whose follow-ups are on must name `run.followUp.maxCostUsd`: a trigger moved
 * from a number to "none" would otherwise lift its follow-ups' cap too, without a word. Asked on every forge, also one
 * where none is sent yet (`FOLLOW_UP_ACTS`), so switching a forge on never refuses a file that loaded the day before.
 */
export function validateFollowUp(run, onType) {
	for (const key of Object.keys(run ?? {})) {
		if (key !== "followUp" && ["followup", "followups"].includes(key.replace(/[^a-z0-9]/gi, "").toLowerCase())) throw new Error(`run.${key} is not a field: did you mean run.followUp? Follow-ups are on when that field is absent, so a near miss is refused rather than dropped`);
	}
	const raw = run?.followUp;
	const uncapped = isNoLimit(run?.maxCostUsd);
	const needsCap = 'run.followUp.maxCostUsd is required beside run.maxCostUsd "none": a follow-up starts with nobody asking, so it keeps a dollar cap of its own (or set run.followUp.mode to "off")';
	if (raw === undefined) {
		if (uncapped && mayFollowUp(onType, run)) throw new Error(needsCap);
		return undefined;
	}
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("run.followUp must be an object");
	for (const key of Object.keys(raw)) if (!KEYS.includes(key)) throw new Error(`run.followUp.${key} is not a field (known: ${KEYS.join(", ")})`);
	if (onType === "issue") throw new Error("run.followUp is not accepted on an issue trigger: it fires when an issue closes, and a closed issue gets no follow-up, so the field could never act");
	if (!FOLLOW_UP_RUN_TYPES.includes(onType)) throw new Error(`run.followUp is accepted only on a ${FOLLOW_UP_RUN_TYPES.join(" or ")} trigger: only its runs push to the branch of their own open issue`);
	if (run.command !== undefined) throw new Error("run.followUp needs a flow, not run.command");
	if (run.replicas !== undefined) throw new Error("run.followUp is not accepted beside run.replicas: each replica opens a pull request of its own");
	// Issue #1569: without the session a follow-up is a new run on the same branch, and only where a person wrote the mode.
	if (run.resume !== true && raw.mode === undefined) throw new Error("run.followUp.mode is required without run.resume: true: each follow-up is then a new run without the earlier conversation, and it starts only where the file says so");
	const mode = raw.mode ?? "on";
	if (!FOLLOW_UP_MODES.includes(mode)) throw new Error(`run.followUp.mode must be ${FOLLOW_UP_MODES.join(", ")}`);
	const on = raw.on ?? FOLLOW_UP_CAUSES;
	if (!Array.isArray(on) || on.length === 0 || on.some((c) => !FOLLOW_UP_CAUSES.includes(c)) || new Set(on).size !== on.length) throw new Error("run.followUp.on must list checks, conflict or both, each once");
	const maxTries = raw.maxTries ?? FOLLOW_UP_TRIES;
	if (!Number.isSafeInteger(maxTries) || maxTries < 1 || maxTries > FOLLOW_UP_TRIES_MAX) throw new Error(`run.followUp.maxTries must be an integer from 1 to ${FOLLOW_UP_TRIES_MAX}`);
	const lifted = noLimitRefusal(raw.maxCostUsd, "run.followUp.maxCostUsd", "a follow-up starts with nobody asking, so it keeps a dollar cap");
	if (lifted !== null) throw new Error(lifted);
	if (uncapped && mode === "on" && raw.maxCostUsd === undefined) throw new Error(needsCap);
	if (raw.maxCostUsd !== undefined) {
		const cap = parseUsdMicros(raw.maxCostUsd, "run.followUp.maxCostUsd");
		if (run.maxCostUsd !== undefined && !uncapped && cap > parseUsdMicros(run.maxCostUsd, "run.maxCostUsd")) throw new Error("run.followUp.maxCostUsd must be at most run.maxCostUsd");
	}
	if (raw.maxItemUsd !== undefined) {
		parseUsdMicros(raw.maxItemUsd, "run.followUp.maxItemUsd");
		// Without a cap on the next job nothing says whether it would pass the item's limit, and a limit that can never be
		// judged would either stop every follow-up or none.
		if (raw.maxCostUsd === undefined && (run.maxCostUsd === undefined || uncapped)) throw new Error("run.followUp.maxItemUsd needs run.followUp.maxCostUsd or run.maxCostUsd: the next job's cap is what is added to the spend so far");
	}
	return { mode, on: FOLLOW_UP_CAUSES.filter((c) => on.includes(c)), maxTries, ...(raw.maxCostUsd !== undefined && { maxCostUsd: String(raw.maxCostUsd) }), ...(raw.maxItemUsd !== undefined && { maxItemUsd: String(raw.maxItemUsd) }) };
}

/**
 * Whether a trigger of this type and `run` can have follow-ups at all: the one test the loader and the policy ask. With `run.resume` they
 * are on unless it says otherwise; without it (issue #1569) only where `run.followUp.mode` is written, since such a trigger had none before.
 */
const mayFollowUp = (onType, run) => FOLLOW_UP_RUN_TYPES.includes(onType) && (run?.resume === true || typeof run?.followUp?.mode === "string") && run.command === undefined && typeof run.flow === "string" && (run.replicas === undefined || run.replicas === 1);

/**
 * What follow-ups a loaded trigger entry gives its runs now, or null for an entry that can have none (another type, no
 * `resume` and no `followUp.mode`, a command, replicas, a disarmed one-shot): `{ mode, why, on, maxTries, capMicros, cap, maxItemMicros, fresh? }`.
 * `fresh` is true for a trigger that keeps no session (issue #1569): its follow-ups are new runs on the same branch.
 * `optedOut` whether the repository's project turned follow-ups off, which beats whatever the trigger says. `why` is set
 * where the mode is not the trigger's own word: `project`, or `forge-not-measured` for a forge that records and never
 * sends. `cap` is the follow-up job's own cap as written, absent where neither field names one.
 */
export function followUpPolicyOf(entry, { optedOut = false, acts = FOLLOW_UP_ACTS, deploymentCapMicros = null } = {}) {
	const run = entry?.run;
	if (!mayFollowUp(entry?.on?.type, run)) return null;
	const said = run.followUp ?? { mode: "on", on: FOLLOW_UP_CAUSES, maxTries: FOLLOW_UP_TRIES };
	// "none" is the trigger's own cap lifted, never a follow-up's (issue #1456): with no number of its own it names none.
	const cap = said.maxCostUsd ?? (isNoLimit(run.maxCostUsd) ? undefined : run.maxCostUsd);
	// Issue #1310: whether a review's rejection goes back too: the automation's review, its grant's or its own, and what one review
	// of the head a follow-up pushes may cost, which the item's limit counts beside the follow-up's own cap. A review with no cap of
	// its own or the automation's runs under the deployment's per-job cap (`deploymentCapMicros`), and with none there, has no bound.
	const reviewed = reviewOfEntry(entry);
	const reviewCap = reviewed === undefined ? undefined : reviewCapOf(reviewed, run);
	const policy = { mode: said.mode, why: null, on: said.on, ...(run.resume !== true && { fresh: true }), ...(reviewed !== undefined && { review: true, reviewCapMicros: reviewCap === undefined ? (Number.isSafeInteger(deploymentCapMicros) ? deploymentCapMicros : null) : parseUsdMicros(reviewCap, "maxCostUsd") }), maxTries: said.maxTries, ...(cap !== undefined && { cap: String(cap) }), capMicros: cap === undefined ? null : parseUsdMicros(cap, "maxCostUsd"), maxItemMicros: said.maxItemUsd === undefined ? null : parseUsdMicros(said.maxItemUsd, "maxItemUsd") };
	if (optedOut) return { ...policy, mode: "off", why: "project" };
	if (policy.mode === "on" && acts[run.kind] !== true) return { ...policy, mode: "shadow", why: "forge-not-measured" };
	return policy;
}

const sha256 = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/**
 * The conclusions a job can do something about: the check itself failed, ran out of time, or could not start from a
 * workflow the branch may have broken. A check that was cancelled, that waits for someone's approval, that was replaced
 * or that only warns says nothing is wrong with the change, so a set of only those starts nothing and stays a person's.
 */
const FIXABLE = new Set(["failure", "error", "timed_out", "startup_failure"]);
export const isFixable = (failing) => Array.isArray(failing) && failing.some((c) => FIXABLE.has(c?.conclusion));

/**
 * A failed set's signature: the cause and the sorted, distinct (name, conclusion) pairs of the checks a job can do
 * something about, whole, before any cut. The same tests failing again is the same signature whatever the head is. The
 * others are left out: a matrix that stops at its first failure cancels whichever of the rest had not ended yet, another
 * few each time, and the one failure would read as a new one at every look.
 */
export function checksSignature(failing) {
	const pairs = [...new Set((Array.isArray(failing) ? failing : []).filter((c) => FIXABLE.has(c?.conclusion)).map((c) => JSON.stringify([String(c?.name ?? ""), String(c.conclusion)])))].sort();
	return sha256(["checks", pairs]);
}
/** A conflict's: the default branch's tip it does not merge into, so main moving on is a new conflict. */
export const conflictSignature = (tip) => sha256(["conflict", tip]);
/** On a forge whose checks have no names that last (GitLab's pipelines), one per head: it is only ever recorded there. */
export const unnamedSignature = (head) => sha256(["checks", "head", head]);

/** A record's follow-up state, every field present, whatever the stored record holds (a record from before has none). */
export function followUpsOf(record) {
	const f = record?.followUps !== null && typeof record?.followUps === "object" ? record.followUps : {};
	const list = (v) => (Array.isArray(v) ? v : []);
	return { made: f.made ?? null, pushed: f.pushed ?? null, sent: list(f.sent), shadow: list(f.shadow), commented: list(f.commented), stopped: f.stopped ?? null, again: f.again ?? null, end: f.end ?? null, off: f.off ?? null, state: f.state ?? null };
}

/**
 * When a run a person (or the roadmap's say-so) asked for last ended on the item: what a stop and the rounds look back to.
 * One that a limit or a gate refused did no work, so it hands nothing back, and neither does an approval's deadline (`expiry`), which
 * is nobody's word.
 */
const ASKED = new Set(["start", "answer", "comment", "drive", "dispatcher"]);
const worked = (r) => r.outcome !== "policy" && !neverBegan(r);
function lastAskedAt(record, { reviews }) {
	return Math.max(0, ...(record.runs ?? []).filter((r) => ASKED.has(r.cause) && worked(r) && (reviews || !Number.isSafeInteger(r.reviewOf))).map((r) => r.endedAt ?? 0));
}

/**
 * When someone last started the task anew and that run ended: its label put on, or the roadmap's start. Not an answer, a comment or a
 * review: those go on with the work there is, so they give it no new rounds (issue #1568).
 */
const STARTED = new Set(["start", "drive", "dispatcher"]);
const lastStartedAt = (record) => Math.max(0, ...(record.runs ?? []).filter((r) => STARTED.has(r.cause) && worked(r)).map((r) => r.endedAt ?? 0));

/**
 * Whether a follow-up sent counts as a round and as its failure's one job. One whose pickup found nothing left to do ended
 * without a run (`unrun`): it cost nothing, so it uses neither. A container of it that started did, whatever came after.
 */
const counts = (sent) => sent.fault !== true && (sent.unrun !== true || sent.passed === true);

/**
 * How many of the task's rounds are used: every follow-up sent for it, whatever it was for, and every run a review trigger made
 * on its pull request. `except` leaves out the entry being judged again.
 *
 * ONE COUNT FOR THE TASK (issue #1568). A person's answer or comment gives no new rounds, and neither does a replaced pull request: the
 * job owns its branch, so it could close its pull request and open another from the same branch each time, and three would never
 * end. Rounds sent for an earlier pull request count until someone started the task anew.
 */
export const taskRounds = (record, { except = null, shadow = false } = {}) => {
	const f = followUpsOf(record);
	const started = lastStartedAt(record);
	return (shadow ? [...f.sent, ...f.shadow] : f.sent).filter((s) => counts(s) && (except === null || s.jobId !== except) && (s.pr === record.pr?.number || s.at >= started));
};
export function followUpTries(record, over = {}) {
	const reviews = (record.runs ?? []).filter((r) => Number.isSafeInteger(r.reviewOf) && r.reviewOf === record.pr?.number && worked(r)).length;
	return taskRounds(record, over).length + reviews;
}

/**
 * How a person said the task ends, while it holds: until someone started the task anew on another pull request. Null for none.
 * `{ choice, at, pr, head }`, with `jobId` once its round is queued, `done` once what it asked of the forge stands (task-end.mjs), and
 * `refused` where the forge said no, its status or 0.
 */
export function taskEndOf(record) {
	const { end } = followUpsOf(record);
	return end !== null && TASK_ENDS.includes(end.choice) && (end.pr === record.pr?.number || lastStartedAt(record) <= end.at) ? end : null;
}
/** Whether that end's own round is still to come: asked for, and no job of it queued. */
export const roundToCome = (end) => end !== null && TASK_END_ROUNDS.includes(end.choice) && typeof end.jobId !== "string";

/**
 * What is wrong with the pull request at its head, as far as `causes` goes: `{ cause, sig }`, `{ cause, pending: true }`
 * while a check beside a failed one still runs, `{ cause, tooMany: true }` where there are more checks than were read, so
 * nobody knows whether one failed, or null. A conflict comes first. Checks count only once the set is
 * whole: a second one failing a minute later is another signature, and would cost a second round for one broken change.
 */
export function followUpProblemOf(record, causes, at) {
	if (causes.includes("conflict") && record.mergeable === "conflict" && typeof record.baseTip === "string") return { cause: "conflict", sig: conflictSignature(record.baseTip) };
	const checks = record.checks;
	if (causes.includes("checks") && checks?.tooMany === true) return { cause: "checks", tooMany: true };
	// Issue #1310: a review's rejection at the head, with what it found. One with none, or from an image that names none, says
	// nothing to fix, and stays a person's. Only once the checks are not failing: a review comes after them.
	if (causes.includes("review") && checks?.state !== "failed") {
		const v = verdictAt(record);
		if (v !== null && v.verdict === "reject" && Number.isSafeInteger(v.count) && v.count > 0 && typeof v.sig === "string") return { cause: "review", sig: v.sig };
	}
	if (!causes.includes("checks") || checks?.state !== "failed") return null;
	if (typeof checks.signature !== "string") return record.measured === false && typeof record.pr?.head === "string" ? { cause: "checks", sig: unnamedSignature(record.pr.head) } : null;
	if (checks.fixable !== true) return null;
	const moved = Math.max(record.pr?.movedAt ?? 0, followUpsOf(record).pushed?.at ?? 0);
	if ((checks.pending ?? 0) > 0 && at - moved < FOLLOW_UP_CHECKS_WAIT_MS) return { cause: "checks", pending: true };
	return { cause: "checks", sig: checks.signature };
}

/**
 * The newest review verdict on the record for its pull request's head as the last look read it (issue #1310), or null. A
 * verdict of another head is of a change that is not there any more.
 */
export function verdictAt(record) {
	const pr = record?.pr;
	if (pr === null || typeof pr !== "object" || typeof pr.head !== "string") return null;
	const list = Array.isArray(record.verdicts) ? record.verdicts : [];
	for (let i = list.length - 1; i >= 0; i--) {
		const v = list[i];
		if (v?.head === pr.head && (v.pr === pr.number || v.pr === null)) return v;
	}
	return null;
}

/** The causes a policy goes back for, a review's rejection among them where the automation has a review (issue #1310). */
export const causesOf = (policy) => (policy?.review === true ? [...policy.on, "review"] : policy?.on ?? []);

/**
 * What the last look could not tell of what `causes` go back for: `pull-request` where it could not read that at all, `owner` where
 * it could not say whose it is, else `checks`, `conflict` and `base`, each where it could not: a conflict counts with the commit it is
 * with, so `base` is one the forge told and whose commit was not read. Asked where `followUpProblemOf` finds nothing, which says that a
 * problem is not on the record and never that there is none: a GitHub App without Checks reads no check, and a forge may still be
 * working out a merge.
 */
export const FOLLOW_UP_UNTOLD = Object.freeze(["pull-request", "owner", "checks", "conflict", "base"]);
export function followUpUntold(record, causes) {
	if (record.unreadable === true) return ["pull-request"];
	if (record.pr && typeof record.pr.ours !== "boolean") return ["owner"];
	const { state, signature } = record.checks ?? {};
	const told = ["passed", "pending", "none"].includes(state) || (state === "failed" && typeof signature === "string");
	return [...(causes.includes("checks") && !told ? ["checks"] : []), ...(causes.includes("conflict") && record.mergeable !== "clean" ? [record.mergeable === "conflict" ? "base" : "conflict"] : [])];
}

/**
 * What one look decides for an item, from its record alone: null where there is nothing to say (no pull request of the
 * job's own, nothing wrong, follow-ups off), else `{ word, why, cause, sig, try, of }`, `word` one of:
 *
 *   send         a follow-up goes now, once everything is read again (follow-up-start.mjs)
 *   held         it waits: checks still run (`checks-pending`), or a queued one has not ended (`in-flight`, or `machine-away` where the engine finds
 *                its machine gone)
 *   would        shadow: it would go now
 *   would-stop   shadow: a person would get it, `why` one of `FOLLOW_UP_STOPS`
 *   stopped      a person has it: `why` one of `FOLLOW_UP_STOPS`, or `person` after Stop following
 *   unable       nothing can be sent: the pull request is a draft (`draft`), or what the last run pushed is not known
 *                (`push-unread`); the reads before a start find the others (`FOLLOW_UP_UNABLE`)
 *
 * `except` is the entry judged again (a claim whose job was not queued yet, or a job at pickup), `inFlight` whether the
 * last one sent still waits or runs, `jobCapMicros` the cap a queued job carries (null for none), judged where it is the
 * larger. The round a person asked for as they said how the task ends (`again`, for this pull request at this head) goes past the
 * rounds and past a failure seen before, and past nothing else: not past another's push, and not past `maxItemUsd`.
 */
export function judgeFollowUp(record, policy, { at, except = null, inFlight = false, jobCapMicros = undefined } = {}) {
	const pr = record?.pr ?? null;
	if (policy === null || policy === undefined || policy.mode === "off") return null;
	if (record.type !== "issue" || pr === null || pr.ours !== true || pr.state !== "open" || record.itemState === "closed") return null;
	const f = followUpsOf(record);
	// No run of a trigger that follows up made this change: there is no job to send it back to.
	if (f.made === null) return null;
	const problem = followUpProblemOf(record, causesOf(policy), at);
	if (problem === null) return null;
	const shadow = policy.mode === "shadow";
	const tries = followUpTries(record, { except, shadow });
	const say = (word, why = null) => ({ word, why, cause: problem.cause, sig: problem.sig ?? null, try: Math.min(tries + 1, 99), of: policy.maxTries, ...(policy.maxItemMicros !== null && { limit: policy.maxItemMicros }) });
	// Given up because its machine never came back (issue #1321): until a run someone asked for ends, the card names that machine, for
	// the failure was never sent and did not come back.
	const lost = !shadow && f.sent.at(-1)?.gone === true && lastAskedAt(record, { reviews: true }) <= f.sent.at(-1).at ? followUpMachineOf(f.sent.at(-1)) : null;
	const stop = (why) => ({ ...say(shadow ? "would-stop" : "stopped", why), ...(why === "follow-up-repeat" && lost !== null && { machine: lost }) });
	if (f.off !== null) return say("stopped", "person");
	// What is under way is the one that was sent, whatever its checks say by now.
	const last = f.sent.at(-1);
	if (inFlight && last !== undefined) return { ...say("held", "in-flight"), cause: last.cause, sig: last.sig, try: last.try };
	// A person said how it ends and its last round, if it had one, is out: nothing goes back and nobody is asked again (issue #1568).
	const end = shadow ? null : taskEndOf(record);
	if (end !== null && !roundToCome(end) && (except === null || end.jobId !== except)) return stop(TASK_ENDED);
	if (problem.tooMany) return say("unable", "too-many-checks");
	if (pr.draft === true) return say("unable", "draft");
	if (f.pushed === null || typeof f.pushed.head !== "string") return say("unable", "push-unread");
	// Someone else is at the work. The head must be the very commit the last run on the item left there.
	if (pr.head !== f.pushed.head) return stop("follow-up-head-taken");
	if (problem.pending) return say("held", "checks-pending");
	const judgedAgain = except === null ? null : f.sent.find((s) => s.jobId === except) ?? null;
	const again = !shadow && (judgedAgain?.again === true || (except === null && againHolds(f, pr)));
	// A stop holds until a run someone asked for ended on the item after it: a person who was handed the work is not
	// raced by a job of its own because a check failed in another way an hour later.
	if (!shadow && !again && stopHolds(record)) return stop(f.stopped.why);
	const before = (shadow ? [...f.sent, ...f.shadow] : f.sent).filter((s) => except === null || s.jobId !== except);
	if (pastItemLimit(record, policy, jobCapMicros)) return stop("follow-up-item-spend");
	// The shadow's own entry for this very failure is what it would send, not a repeat of it.
	if (shadow) {
		const held = f.shadow.find((s) => s.sig === problem.sig && s.pr === pr.number && s.head === pr.head);
		if (held !== undefined) return { ...say("would", policy.why), try: held.try };
	}
	if (!again && before.some((s) => counts(s) && s.sig === problem.sig)) return stop("follow-up-repeat");
	if (!again && tries >= policy.maxTries) return stop("follow-up-cap");
	// The bounds no one goes past: an item with this many sent, or whose runs no longer all fit its record, is not one to
	// keep paying for, and forgetting an entry would let its failure be sent again. Every entry counts here, the ones that
	// ended at pickup too: they give their round back, so this is what ends a failure that is gone by each pickup and back
	// after it.
	if (before.length >= FOLLOW_UPS_KEPT || (!again && record.spentEarlierMicros > 0)) return stop("follow-up-cap");
	return shadow ? say("would", policy.why) : { ...say("send"), ...(again && { again: true, ...(roundToCome(end) && { end: end.choice }) }) };
}

/**
 * Whether what the item cost and one more job's whole cap pass the trigger's `maxItemUsd`. A queued job carries the cap it
 * was queued with, which the trigger may have lowered or raised since: the larger of the two is what it may come to cost,
 * and a job with none has no bound at all.
 */
export function pastItemLimit(record, policy, jobCapMicros = undefined) {
	if (policy.maxItemMicros === null) return false;
	const bound = (cap) => cap ?? Number.POSITIVE_INFINITY;
	// Issue #1310: where the automation has a review, the head the follow-up pushes is reviewed too, at up to its cap, the
	// deployment's where it has none of its own (`followUpPolicyOf`). One with no bound at all can pass any limit, as a follow-up can.
	const review = policy.review === true ? bound(policy.reviewCapMicros) : 0;
	return (record.spentMicros ?? 0) + Math.max(bound(policy.capMicros), jobCapMicros === undefined ? 0 : bound(jobCapMicros)) + review > policy.maxItemMicros;
}

/**
 * Whether a first follow-up of a task that cost nothing yet could start under the trigger's own two limits: false where
 * `maxItemUsd` is under the cap of one job, so that every look hands the task to a person and none ever goes. What a page says of
 * a setting before anyone saves it, by the rule every look judges with.
 */
export const followUpFits = (policy) => !pastItemLimit({}, policy);

/** How long a round a person asked for waits for what holds it (a question, a running job) before it is dropped. */
export const FOLLOW_UP_AGAIN_MS = 60 * 60_000;
const againHolds = (f, pr) => f.again !== null && f.again.pr === pr.number && f.again.head === pr.head;

/**
 * Whether a person may say how the task ends (issue #1568), or why not: `{ ok: true }` or `{ ok: false, why }`. They are asked only where its
 * rounds ended at one of `TASK_END_STOPS`, and once. After the last round they chose, what it left is theirs to merge or to close, which
 * nobody asks about and they may still say.
 */
export function mayEndTask(record, choice = null) {
	const f = followUpsOf(record);
	if (f.off !== null) return { ok: false, why: "person" };
	if (record?.pr?.state !== "open" || record?.pr?.ours !== true) return { ok: false, why: "not-open" };
	const end = taskEndOf(record);
	if (roundToCome(end) || (end === null && f.again !== null)) return { ok: false, why: "asked" };
	const left = end !== null && f.state?.word === "stopped" && (TASK_END_ROUNDS.includes(end.choice) || end.refused !== undefined);
	if (end !== null) return !left || choice === null || TASK_END_ROUNDS.includes(choice) ? { ok: false, why: TASK_ENDED } : choice === "merge" && record.mergeable === "conflict" ? { ok: false, why: "conflict" } : { ok: true };
	if (f.state?.word !== "stopped" || !TASK_END_STOPS.includes(f.state.why)) return { ok: false, why: f.state?.word === "stopped" ? f.state.why : "not-stopped" };
	const may = choice === null ? true : taskEndsOffered({ why: f.state.why, full: f.sent.length >= FOLLOW_UPS_KEPT, conflict: record.mergeable === "conflict" }).offered[choice];
	return may === true ? { ok: true } : { ok: false, why: may };
}

/**
 * What a look would decide now of one more round asked for by a person: `judgeFollowUp`'s own answer over the record as the ask leaves
 * it. A page asks this before anyone confirms, so it refuses what a look would drop without a word: the trigger changed, the limit
 * of the item is too near, the failure is gone. What only the forge or the queue knows, the look still asks.
 */
export function endRoundVerdict(record, policy, at, choice = "last") {
	const [pr, head] = [record.pr?.number ?? null, record.pr?.head ?? null];
	return judgeFollowUp({ ...record, followUps: { ...followUpsOf(record), again: { pr, head, at }, end: { choice, pr, head, at } } }, policy, { at });
}

/**
 * Which ends a task can still have, `{ last, smaller, own, merge, close }`, each true or why not, from what a page holds: `why` its rounds
 * stopped, `full` whether it had the most one task ever gets (`followUpNumbers`), and whether its pull request conflicts. A round only
 * while the next one may be paid for, a merge only where the forge could merge it. And the one to suggest: another round where each
 * found something else, a smaller change where the last one found the same again.
 */
export function taskEndsOffered({ why, full = false, conflict = false }) {
	const round = why === "follow-up-item-spend" ? why : full ? "item-limit" : true;
	return { offered: { last: round, smaller: round, own: round, merge: conflict ? "conflict" : true, close: true }, suggested: round !== true ? null : why === "follow-up-repeat" ? "smaller" : "last" };
}

/** Whether the stop an item had still holds, whatever goes wrong next: no run that someone asked for ended on it since. */
function stopHolds(record) {
	const { stopped } = followUpsOf(record);
	return stopped !== null && stopped.pr === record.pr?.number && lastAskedAt(record, { reviews: true }) <= stopped.at;
}

/** Whether the last follow-up sent is over by the record alone: its run ended, its pickup refused it, or its machine never came back. */
export function lastFollowUpEnded(record) {
	const entry = followUpsOf(record).sent.at(-1);
	return entry === undefined || entry.gone === true || (entry.unrun === true && entry.passed !== true) || (record.runs ?? []).some((r) => r.runId === entry.jobId && r.final === true);
}

/** What keeps a follow-up from going as an item stands, beside a stop and what `FOLLOW_UP_UNABLE` names. */
export const FOLLOW_AGAIN_NONE = Object.freeze(["no-own-pull-request", "pull-request-merged", "pull-request-closed", "item-closed", "head-moved"]);
/** The words `followAgainNow` answers with. */
export const FOLLOW_AGAIN_NOW = Object.freeze(["running", "waiting", "other-waiting", "jobs-unread", "off", "not-looked-at", "unread", "sends", "sends-after-checks", "next", "nothing"]);

/**
 * WHAT STANDS NOW FOR AN ITEM WHOSE STOP FOLLOWING IS TAKEN BACK, as the last look and the queue have it, and never what comes of it. The
 * forge moves on and a stop gives way to another failure, so a page says this beside what a follow-up may cost, and no press that
 * takes the stop back is ever called free.
 *
 * `policy` is the trigger's rule as it is now, or null where it is not known. `last` is how the last follow-up sent stands on its queue
 * (`lastFollowUpNow`), not asked where the record says that it ended. Answers `{ word }` of `FOLLOW_AGAIN_NOW`:
 *
 *   running, waiting      the last one sent is under way; `other-waiting` where the automation that sent it is not the one named now
 *   jobs-unread           whether it is under way was not read
 *   off                   the trigger sends none (the caller knows why)
 *   not-looked-at         a run ended since the last look, so what it left is not known
 *   unread                nothing is wrong on the record, and `unread` of `FOLLOW_UP_UNTOLD` is what the last look could not tell; or it
 *                         could not read the pull request, so that what is on the record is an earlier look's, or not say whose it is,
 *                         which nothing said of it stands without
 *   sends                 a look sends what is wrong now, once what it reads again allows it; `sends-after-checks` once the checks
 *                         beside it ended too. Whether a look comes is not asked here: that is known once it was asked for
 *   next                  nothing is wrong that a job can fix, and another failure would be sent
 *   nothing               `why` one of `FOLLOW_AGAIN_NONE` or `FOLLOW_UP_UNABLE`, or null with `stop`, the verdict that stops it, `held`
 *                         where that is a stop written down before, which holds whatever its reason would say by now
 */
export function followAgainNow(record, policy, at, { last = null } = {}) {
	const f = followUpsOf(record);
	const pr = record?.pr ?? null;
	const ended = lastFollowUpEnded(record);
	const state = ended ? "gone" : last?.state ?? null;
	if (state === "running") return { word: "running" };
	if (state === "waiting") return { word: last.other === true ? "other-waiting" : "waiting" };
	if (state === null) return { word: "jobs-unread" };
	if (policy?.mode !== "on") return { word: "off" };
	const ranUntil = Math.max(0, f.pushed?.at ?? 0, ...(record.runs ?? []).map((r) => r.endedAt ?? 0));
	if (state === "done" || !Number.isSafeInteger(record.lookedAt) || record.lookedAt < ranUntil) return { word: "not-looked-at" };
	const nothing = (why, stop = null) => ({ word: "nothing", why, stop, held: stop !== null && stopHolds(record) });
	const mayBeOwn = record.type === "issue" && f.made !== null && pr !== null && pr.ours !== false;
	if (record.unreadable === true || (mayBeOwn && pr.ours !== true)) return { word: "unread", unread: followUpUntold(record, policy.on) };
	if (!mayBeOwn) return nothing("no-own-pull-request");
	if (pr.state !== "open") return nothing(pr.state === "merged" ? "pull-request-merged" : "pull-request-closed");
	if (record.itemState === "closed") return nothing("item-closed");
	// A claim that no queue ever took is judged again as a look does, without itself.
	const except = !ended && f.sent.at(-1).queued !== true ? f.sent.at(-1).jobId : null;
	const judge = (over = {}) => judgeFollowUp({ ...record, ...over, followUps: { ...f, off: null } }, policy, { at, except });
	let word = "sends";
	let verdict = judge();
	if (verdict?.why === "checks-pending") {
		word = "sends-after-checks";
		verdict = judge({ checks: { ...record.checks, pending: 0 } });
	}
	if (verdict === null) {
		// A failure nobody saw yet, to ask what keeps the next one from going.
		word = "next";
		verdict = judge(policy.on[0] === "checks" ? { checks: { state: "failed", failed: 1, pending: 0, fixable: true, signature: "0".repeat(64) } } : { mergeable: "conflict", baseTip: "0".repeat(40) });
	}
	if (verdict.word === "send") {
		const unread = word === "next" ? followUpUntold(record, policy.on) : [];
		return unread.length > 0 ? { word: "unread", unread } : { word, cause: verdict.cause };
	}
	if (verdict.word !== "stopped") return nothing(verdict.why);
	if (verdict.why !== "follow-up-head-taken") return nothing(null, verdict);
	// Another commit than the last run left. Whose it is a look settles and writes down as the stop; until then the pull request may only
	// be behind its branch, and what stands is the stop there was.
	return stopHolds(record) ? nothing(null, { ...verdict, why: f.stopped.why }) : nothing("head-moved");
}

/**
 * What an item's card says once Stop following is taken back, until the next look says it anew: the stop it had before, where that
 * still holds (no run someone asked for ended since), else nothing. Never that a person stopped it: nobody does any more.
 */
export function stateFollowedAgain(record) {
	const f = followUpsOf(record);
	if (f.state !== null && taskEndOf(record) !== null) return { ...f.state, word: "stopped", why: TASK_ENDED };
	if (f.state === null || !stopHolds(record)) return null;
	return { ...f.state, word: "stopped", why: f.stopped.why, at: f.stopped.at };
}

/**
 * How a person said the task ends, as the lane facts carry it: `{ choice, at }`, with `sent` once its round went, `done` once the forge did what it
 * asked and `refused` where the forge said no. Null for none.
 */
export function taskEndFacts(record) {
	const end = taskEndOf(record);
	if (end === null) return null;
	return { choice: end.choice, at: end.at, ...(typeof end.jobId === "string" && { sent: true }), ...(Number.isSafeInteger(end.done) && { done: true }), ...(end.refused !== undefined && { refused: end.refused }) };
}

/**
 * The numbers a page says beside an item's state: `ran`, how many follow-ups went (one refused at its pickup is none), and `full`
 * where the item had the most one ever gets, refused ones among them, so that nobody may ask for another.
 */
export function followUpNumbers(followUps) {
	const { sent } = followUpsOf({ followUps });
	return { ran: sent.filter(counts).length, ...(sent.length >= FOLLOW_UPS_KEPT && { full: true }) };
}

/** Whether how the task ends is a person's to say now, or said already (issue #1241): what its runs ask then is no council's. */
export const taskEnding = (record) => record !== null && (taskEndOf(record) !== null || mayEndTask(record).ok);

/** What each of those words says to the person who said how it ends. */
export const TASK_END_REFUSALS = Object.freeze({
	person: "Follow-ups are off for this item: someone pressed Stop following. Take that back first.",
	"not-open": "The pull request is not open, or is not known to be a job's own.",
	"item-limit": `This item was sent ${FOLLOW_UPS_KEPT} follow-ups, the most one item ever gets, those that ended without a run included. Ask for a run with a comment or the label.`,
	asked: "Its last round was asked for already, and a look at the pull request sends it.",
	[TASK_ENDED]: "A person said already how this task ends, and nobody is asked twice.",
	"follow-up-item-spend": "One more round would pass what its automation allows to be spent on one task. Raise that limit first, or end the task without a round.",
	conflict: "Its pull request does not merge into the default branch, so nobody can merge it as it is.",
	"follow-up-head-taken": "Someone else pushed to the branch. A comment or the label hands it back to the job.",
	"not-stopped": "Follow-ups have not stopped for this item.",
});

/** A follow-up job's delivery id: the item, its pull request, and how many were sent for that one before it. */
export function followUpDeliveryId(item, number, ordinal) {
	return `follow-up-${sha256([item, number, ordinal]).slice(0, 32)}`;
}

/** Cut text to at most `max` bytes of UTF-8 on a character boundary. */
export function cutBytes(text, max) {
	const bytes = Buffer.from(String(text ?? ""), "utf8");
	if (bytes.length <= max) return String(text ?? "");
	let end = max;
	while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
	return bytes.subarray(0, end).toString("utf8");
}

/**
 * The failed checks as the job gets them: at most 20, the ones it can do something about first, each its name, its conclusion and, where the forge gave them, its
 * details link and its own note cut to 2 KiB. Never a CI log. A check's name, link and note are whoever wrote the
 * workflow's words, and on a job's own branch that may be the agent itself, so they are data everywhere they go.
 */
export function followUpChecksOf(failing) {
	const list = Array.isArray(failing) ? failing : [];
	return [...list.filter((c) => FIXABLE.has(c?.conclusion)), ...list.filter((c) => !FIXABLE.has(c?.conclusion))].slice(0, FOLLOW_UP_CHECKS_KEPT).map((c) => ({
		name: String(c?.name ?? "").slice(0, CHECK_NAME_MAX),
		conclusion: conclusionWord(c?.conclusion),
		...(typeof c?.url === "string" && c.url !== "" && { url: c.url.slice(0, LINK_MAX) }),
		...(typeof c?.summary === "string" && c.summary.trim() !== "" && { summary: cutBytes(c.summary, FOLLOW_UP_SUMMARY_BYTES) }),
	}));
}
/** A conclusion as a closed shape: the forges' words are lower-case snake words, and anything else is not one. */
export const conclusionWord = (value) => (typeof value === "string" && /^[a-z][a-z_]{0,31}$/.test(value) ? value : "unknown");

const SHA = /^[0-9a-f]{40,64}$/;
/**
 * A job's `followUp` rebuilt from its closed fields, `{ cause, try, of, pullRequest, head, base?, checks, findings?, end?, fresh?, byPerson? }`, or null when
 * it is not one: what the queue builder refuses on and what the job's event.json and prompt are written from. `byPerson` is true
 * where a person started the run whose change this goes back to (issue #1241); it is the worker's own and no part of either file.
 * `fresh` is true for one that starts without the earlier conversation (issue #1569).
 */
export function followUpOfJob(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	const { cause, head, base, checks, findings, end } = value;
	if (end !== undefined && !TASK_END_ROUNDS.includes(end)) return null;
	const last = { ...(end !== undefined && { end }), ...(value.fresh === true && { fresh: true }) };
	const n = (v) => Number.isSafeInteger(v) && v >= 1 && v <= 99;
	if (!FOLLOW_UP_JOB_CAUSES.includes(cause) || !n(value.try) || !n(value.of) || value.of > FOLLOW_UP_TRIES_MAX || !Number.isSafeInteger(value.pullRequest) || value.pullRequest < 1 || typeof head !== "string" || !SHA.test(head) || !Array.isArray(checks)) return null;
	// Issue #1310: a review's findings, the only cause that carries them, and never beside a check or a base.
	if (cause === "review") {
		const kept = followUpFindingsOf(findings);
		if (kept === null || kept.length === 0 || checks.length > 0 || base !== undefined) return null;
		return { cause, try: value.try, of: value.of, pullRequest: value.pullRequest, head, checks: [], findings: kept, ...last, ...(value.byPerson === true && { byPerson: true }) };
	}
	if (findings !== undefined) return null;
	if (cause === "conflict" ? typeof base !== "string" || !SHA.test(base) || checks.length > 0 : base !== undefined || checks.length === 0) return null;
	return { cause, try: value.try, of: value.of, pullRequest: value.pullRequest, head, ...(cause === "conflict" && { base }), checks: followUpChecksOf(checks), ...last, ...(value.byPerson === true && { byPerson: true }) };
}

/**
 * A review's findings as a follow-up job carries them, rebuilt from their closed shape, or null: at most 10, a key of
 * `[a-z0-9-]` and one line of 300 characters each, as the worker kept them (review-stage.mjs `reviewFindingsOf`). The agent's
 * words, which the job's prompt fences as data.
 */
export function followUpFindingsOf(value) {
	if (!Array.isArray(value) || value.length > REVIEW_FINDINGS_MAX) return null;
	const keys = new Set();
	const out = [];
	for (const f of value) {
		if (f === null || typeof f !== "object" || typeof f.key !== "string" || !REVIEW_FINDING_KEY_RE.test(f.key) || keys.has(f.key) || typeof f.line !== "string" || f.line === "" || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(f.line) || [...f.line].length > REVIEW_FINDING_LINE_MAX) return null;
		keys.add(f.key);
		out.push({ key: f.key, line: f.line });
	}
	return out;
}
