/**
 * Which triggers.json entry queued a forge job (issue #933): ONE reading for every pre-spend check that goes back to the
 * file for a job it already holds, so the checks cannot drift apart again.
 *
 * `trigger.matched.index` is a RAW array position. An insertion, a delete above it or a reorder moves another trigger to
 * that index, so no check may trust the position alone; each confirms that the entry there is still the trigger the job
 * came from. Five checks did, with five hand-written readings, and they had drifted: the skew check refused nothing for
 * the two job shapes below (so a narrowing field a stale receiver dropped ran on a clean record), and the secret bundle
 * lookup refused one of them outright as a changed trigger. What each check DOES with a mismatch stays its own (the skew
 * check runs the job, the merge policy refuses it); only the question "is this the entry" lives here.
 *
 * The entry is the job's when all of these hold:
 *   - it is of the job's forge (`run.kind`);
 *   - its `on.type` is the type the job matched, or the event that match stands for (`entryTypeMatches`): a GitLab
 *     merge request a LABEL matched on a `pull_request` rule is reported as `matched.type: "label"`
 *     (`receiver/src/filter-gitlab.mjs`, `routeMergeRequest`) and reads as `pull_request`;
 *   - it dispatches the job's lane: the same command for a command job; for a flow job no command, and either the same
 *     flow (the automation's, for a task a person gave another skill: `laneFlowOf`) or a `comment` entry whose `<phrase> <flow>` override named another trigger's flow. The receiver lets a comment
 *     summon only a flow in `knownFlows`, and copies the COMMENT entry's own `run` fields onto such a job, so the comment
 *     entry is the one whose fields the job carries. `routableFlows` is that set, one derivation for both services;
 *   - it still holds what the job matched: the action, the label (in `on.any` or `on.all`) and the phrase.
 *
 * REJECTED: position alone (any edit above the entry hands a job another trigger's fields); flow alone (two rules sharing
 * a flow are indistinguishable); a comment entry accepting ANY flow (wider than anything the receiver can produce, so a
 * flow no trigger in the file holds any more is a changed file, not this trigger).
 *
 * Reads raw entries (the skew and secret bundle checks parse the file themselves, unvalidated) and the loader's normalized
 * ones alike: every access is guarded, a list is used only when it is an array, and a disarmed one-shot is read as the
 * loader reads it, which is as no trigger's flow. An automation that is switched off (issue #1359) still queued the jobs it
 * queued before: a caller that holds the loader's entries passes them as the file has them (`entriesAsWritten`), and a raw
 * entry already says so itself.
 */
import { fingerprint } from "./fingerprint.mjs";
import { targetSeparator } from "./forges.mjs";
import { laneFlowOf } from "./new-task-job.mjs";
import { DISARMED_TYPE, OWN_START_TYPES } from "./triggers.mjs";

const list = (value) => Array.isArray(value) ? value : [];

/**
 * What a record keeps to know an automation again when the rows of triggers.json have moved (issue #1416): 16 hex over what makes it
 * that automation, its raw entry's `on`, name, kind and what it runs. Not its place, and not its settings, so a list or a cap that
 * changes does not make it another one; a new name or another event does. Two entries with one mark cannot be told apart by it.
 */
export function automationMark(entry) {
	const { kind = null, flow = null, command = null } = entry?.run ?? {};
	return fingerprint({ on: entry?.on ?? null, name: entry?.name ?? null, kind, flow, command });
}

/**
 * The flows a comment's `<phrase> <flow>` may summon: every `run.flow` of a forge entry, that is not a cron or watch
 * entry, a local event listener, or a disarmed one-shot. The receiver's `knownFlows` (`receiver/src/trigger-groups.mjs`)
 * is built by this function, from the loader's entries, where an automation that is off holds no flow: a comment cannot
 * summon a flow only an automation that is off would run (issue #1359).
 */
export function routableFlows(entries) {
	const flows = new Set();
	for (const entry of list(entries)) {
		const type = entry?.on?.type;
		if (OWN_START_TYPES.includes(type) || type === "watch" || type === DISARMED_TYPE || entry?.on?.disarmed !== undefined) continue;
		if (entry?.run?.kind === "local") continue;
		// A command entry has no flow, and `undefined` in the set would read as a flow a comment could name.
		if (typeof entry?.run?.flow === "string") flows.add(entry.run.flow);
	}
	return flows;
}

/**
 * The event type a forge job matched, spelled as the triggers.json entry that queued it spells it (issue #1144): the
 * job's `matched.type`, except a GitLab merge request a LABEL matched on a `pull_request` rule, which the receiver reports
 * as `"label"` and which reads as `"pull_request"`. Every receiver's other label route builds an issue target, so a label
 * match on a pull request is that route alone. A digest a check later compares with an entry's `on.type` is made from
 * this (the question's `configDigest`).
 */
export function matchedEventType(job) {
	const matched = job?.trigger?.matched;
	return matched?.type === "label" && job?.target?.type === "pull_request" ? "pull_request" : matched?.type;
}

/**
 * Whether `entry`'s `on.type` is the event `job` matched: its `matched.type`, or what `matchedEventType` reads it as. The
 * one comparison of a job with an entry's type (issue #1144): the identity below, the approval and fork policies and the
 * console's approval reply each compared `matched.type` directly, so a label-matched GitLab merge request's gated runs
 * were refused `approval-policy-changed` and its console approvals refused, while its identity held.
 */
export function entryTypeMatches(entry, job) {
	const type = entry?.on?.type;
	return type === job?.trigger?.matched?.type || type === matchedEventType(job);
}

/**
 * `matchedEventType` for a run record, which keeps the match's type (`triggerType`) and its target as a string,
 * `<repo><sep><number>`, but not the target's type. A forge that spells a pull request with a separator of its own
 * (GitLab's and Azure's `!`) says a label match was on a merge request; GitHub's and Forgejo's `#` names an issue and a
 * pull request alike, and needs not: their label routes build issue targets. The record's shape is unchanged, so records
 * written before read the same, and one without a string target reads as its own `triggerType`.
 */
export function recordEventType(record) {
	const type = record?.triggerType;
	if (type !== "label" || typeof record?.target !== "string") return type;
	const sep = targetSeparator(record.kind, "pull_request");
	const at = record.target.lastIndexOf(sep);
	return sep !== "#" && at > 0 && /^[0-9]+$/.test(record.target.slice(at + sep.length)) ? "pull_request" : type;
}

/** The After a merge automation (issue #1581) whose test of main has this job id (`main-<id>-<sha7>-<time in base 36>`), `{ id, sha }`, or null for any other job. */
export function mainRunOf(jobId) {
	const m = /^main-([A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?)-([0-9a-f]{7})-[0-9a-z]+$/.exec(typeof jobId === "string" ? jobId : "");
	return m === null ? null : { id: m[1], sha: m[2] };
}

/** `entryTypeMatches` for a run record and a trigger's `type`: every join of a run to its trigger asks it (issue #1144). */
export function recordTypeMatches(record, type) {
	return type === record?.triggerType || type === recordEventType(record);
}

/**
 * The first way `entry` (one of `entries`) is NOT the forge trigger that queued `job`, or null when it is: `"entry"` (no
 * entry, or no matched record on the job), `"kind"`, `"type"`, `"action"`, `"label"`, `"phrase"` or `"lane"` (the flow or
 * command). The order is the console's, which names the first change in its refusal (`admin/src/job-actions.mjs`,
 * `currentTriggerFor`); every other caller only asks `isForgeTriggerOf`.
 */
export function forgeTriggerMismatch(entries, entry, job) {
	const matched = job?.trigger?.matched;
	if (entry === null || typeof entry !== "object" || matched === null || typeof matched !== "object") return "entry";
	const on = entry.on ?? {};
	const run = entry.run ?? {};
	if (run.kind !== job.kind) return "kind";
	if (!entryTypeMatches(entry, job)) return "type";
	if (typeof matched.action === "string" && !list(on.action).includes(matched.action)) return "action";
	if (typeof matched.label === "string" && !list(on.any).includes(matched.label) && !list(on.all).includes(matched.label)) return "label";
	if (typeof matched.phrase === "string" && on.phrase !== matched.phrase) return "phrase";
	const sameLane = job.command !== undefined
		? run.command === job.command
		: run.command === undefined && (run.flow === laneFlowOf(job) || (on.type === "comment" && typeof job.flow === "string" && routableFlows(entries).has(job.flow)));
	return sameLane ? null : "lane";
}

/** Whether `entry` (one of `entries`) is the forge trigger that queued `job`, by the rules above. */
export function isForgeTriggerOf(entries, entry, job) {
	return forgeTriggerMismatch(entries, entry, job) === null;
}

/**
 * The id a cron entry would have to hold for `job`, or null: a local job's `trigger.id`, or a forge job's when it is
 * marked `cron: true` (issue #834, a cron run on a repository). A forge job a webhook queued has none. A caller that also
 * serves local event jobs asks about those first, as it always has: their id is in another namespace.
 */
export function cronJobId(job) {
	const id = job?.trigger?.id;
	if (typeof id !== "string") return null;
	return job.kind === "local" || job.cron === true ? id : null;
}

/**
 * Whether `entry` is the cron entry, or the after_merge one (issue #1581, whose id is of the same set), that queued `job`: its `on.id`, and the fields the job was built from, so a job
 * queued from an old entry never borrows a field of a different entry that took its id later. A local job's folder,
 * flow, command and task; a cron run on a repository's (issue #834) forge, repository, flow and task.
 */
export function isCronTriggerOf(entry, job) {
	const id = cronJobId(job);
	if (id === null || !OWN_START_TYPES.includes(entry?.on?.type) || entry.on.id !== id) return false;
	const run = entry.run ?? {};
	if (job.kind === "local") return ["folder", "flow", "command", "task"].every((key) => run[key] === job[key]);
	return run.kind === job.kind && run.repository === job.repo && run.command === undefined && run.flow === job.flow && run.task === job.task;
}
