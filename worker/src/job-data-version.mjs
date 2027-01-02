/**
 * The version of a queued job's data (issue #761, `DES-STORE-VERSION-WHEN-NEEDED`). A LEAF apart from the shared rule,
 * so the receiver can stamp the jobs it stores for later (`fallbackJobOf`) with the same rule the worker's builders use.
 *
 * Jobs outlive an upgrade: a forge job is kept `FORGE_JOB_RETENTION_DAYS` (retention.mjs), a recovery may wait up to 7
 * days, held and parked runs wait as long as their conditions do. A field a newer release adds to job data is DROPPED
 * by an older worker's builders and IGNORED by its processor, which for a field that narrows a job (a model list, a
 * cost cap) is a wider job, run and paid for. `trigger-skew` catches that only for the fields it lists, and only for
 * forge jobs. So a field whose absence an older worker would misread declares the version that introduced it here, the
 * builders stamp `dataVersion` with the lowest version the data needs, and a worker that meets a version above its own
 * DEFERS the job (`newer-release`) rather than run it: the job waits, with its reason shown, for a worker that can read
 * it, and nothing is spent or lost.
 *
 * Unversioned on purpose: answer-draft, watch and question-grouping jobs carry only references their runtime resolves at
 * pickup, and sandbox prepare requests live 30 minutes on their own host's queue.
 */
import { isNoLimit } from "./no-limit.mjs";
import { PROTECTED_CHANGE_GATE } from "./protected-paths.mjs";
import { neededVersion, valueNeededVersion } from "./store-version.mjs";

/** The highest job data version this build reads. */
export const JOB_DATA_VERSION = 40;

/** What makes a job the recovery of a lost run (recovery-queue.mjs `recoveryDataOf`). A job made of a run's data for anything else is no recovery. */
export const RECOVERY_FIELDS = Object.freeze(["recoveryOf", "recovery", "recoverBy", "recoveryOfCreatedAt"]);

/**
 * Each job data field that needs a version above 1, with the version that introduced it.
 * `packageCanary` (issue #796): an older worker would ignore it and run the trigger's ordinary job in its place, a paid run that tried nothing and reported on nothing.
 * `excludeExtensions` and `excludeExtensionTools` (issue #800): an older worker would ignore either and run the job with what its trigger takes away, on a clean record.
 * At 3 and not 2, because a version says what its reader knows and a worker that reads 2 knows `packageCanary` and not these: stamped 2, such a worker
 * reads the job as its own, runs it with both fields ignored, and rebuilds a stored message without them. A new field takes a version no running worker reads.
 * `localEvent` and `worker` (issue #911), at 6: an older worker ignores generation authority and placement, so cannot safely execute these local jobs.
 * `mayMerge` and `mayMergePolicy` (issue #908), at 5: an older worker drops the opt-in and cannot revalidate its reviewed trigger before starting.
 * `privateEndpoints` (issue #918), at 8: an older worker drops the list and runs the job with no grant, so it cannot reach the
 * device its trigger named, and records a run its operator reads as having had it.
 * `duplicateOf` and `windowEndsAt` (issue #932), at 10: a notice that a request was dropped against an ended job. An older
 * worker would read it as a forge job and run its flow, a paid run of the very request the window refused.
 * `auxiliaryModels`, at 11: an older worker drops the explicit auxiliary billing grant, so a requested panel cannot run
 * with its reviewed models. Such jobs wait for a reader that understands the grant and its separate root candidates.
 * `idleTimeoutMinutes`, `stallTimeoutMinutes` and `maxMinutes` (issue #888), at 4: an older worker would ignore each and run the job under its own fixed
 * 30 minutes, which cuts off a job the trigger allowed longer and runs one the trigger bounded shorter past its ceiling.
 * `maxSubscriptionUsd` (issue #1008), at 12: an older worker ignores the list-price allowance and runs the job's
 * subscription calls with no dollar limit at all, on a record that reads as the trigger's.
 * `deferredStart` and `deferredStartWake` (issue #1126), at 14: an older worker ignores a dated request's date and runs
 * the job now, the one thing its requester asked not to happen, and reads a wake notice as a forge job and runs its flow.
 * `questionAnswer` and `questionContinuation` (issue #917), at 15: an older worker ignores either and runs a console
 * answer as an ordinary comment job (a paid run of the answer text as a request), or a continuation without the answer
 * it was queued to carry and without claiming its question, so the answer could start a second run.
 * `cron` (issue #834), at 16: a cron run on a repository, a forge job with no issue or pull request. An older worker
 * reads it as a webhook job, finds no target, and refuses it after a schedule tick it cannot run.
 * `mergeReview` (issue #834), at 17: a merge grant's review, resolved to a local job with no folder. An older worker
 * would run it as a folder job with none, or run its prompt with no verdict tool and no review behind it.
 * `startedBy` and `roadmapDrive` (issue #1254), at 18: a job drive's real starts queued. An older worker would run it as
 * a person's label job, without checking at pickup that drive is still on and nothing stopped it, and without its note.
 * `locks` (issue #1394), at 19: the named locks the job was queued with. An older worker ignores them and runs the job
 * beside the jobs it was meant to wait for, on a host whose own triggers file does not name the lock.
 * `thinkingLevel` (issue #1409), at 20: a trigger's thinking level, which every job it queues now carries. An older worker
 * would read it as a managed fork's level: checked strictly against the primary model alone and handed to a runner that
 * refuses a fallback without it, after the container started. A fork's own chosen level is stamped too, so in a mixed
 * fleet such a fork waits for an upgraded worker rather than run on one that cannot tell the two apart.
 * `mainCheck` (issue #1581), at 29: a test of the default branch at one commit. An older worker would run it as a schedule's run, told to push a
 * branch and open a pull request, and hear nothing of what it says.
 * `dispatcherStart` (issue #1268), at 29 too: a job a learning automation started. An older worker would run it as a person's label job,
 * without asking whether the person's switch still stands or every start was stopped since.
 *
 * `followUp` (issue #1309 part 3), at 21: a job the worker sent back to its own red pull request. An older worker would run
 * it as a person's label job, with no word of what failed and without asking again whether it is still wanted: whether the
 * pull request closed, someone else pushed, or follow-ups were turned off since.
 * `council` (issue #1240), at 22: a project's council, resolved to a local job with no folder. An older worker would read the
 * unknown kind as a forge it has no credentials for and record a refused run of a job that was never a run, while the record
 * of the council waits for votes nobody is asked for.
 * `newTask` (issue #1358), at 23: a task a person made in the console. An older worker would run it as a label job and not
 * know the trigger of one given another skill, so a check that goes back to the file (its secret bundle, its endpoints, its
 * merge permission) would judge it as a changed trigger's, and its record would not say that a person started it here.
 * `taskDraft` (issue #1358 part 2), at 24, and the kind that names one: a draft of a task. An older worker would refuse the kind as
 * a forge it has no credentials for, and run the local job it resolves to with no folder and none of a draft's bounds.
 * `folderTask` (issue #1358), at 25: a task with no forge. An older worker would run the job in the person's own folder, with no
 * task to read, where this one works on a copy.
 * `todoReport` (issue #1470), at 26: what a person reported of a To do. An older worker would take the job for an ordinary
 * answer, whose words it quotes in a comment on the item: an order number and a note that are for pi alone. One version with a
 * lifted limit (issue #1456, the value table below): the release that first reads either reads both.
 * `requires` (issue #1321), at 28: the labels a machine must hold to run the job. An older worker ignores the list and runs
 * the job on a machine without them.
 * `loginsAsked` (issue #1605), at 28: the logins the job's automation named when it was queued. An older worker knows no choice and would
 * run the job on its host's default login, so another person's plan would pay for it.
 * `onlyLoginsAsked` (issue #1778), at 35: the logins the job's automation is held to. An older worker knows no such limit, and would move the
 * job to another person's plan when its own is full.
 * `byCouncil` (issue #1241), at 28: the run that goes on by what a project's council settled. A worker of an earlier release that asks councils knows no
 * settle: it would run it as one a person answered: past the check that its issue is still open, as a run that gives follow-ups their tries back, and with a
 * prompt that says a person did.
 * `councilWord` (issue #1241), at 28 too: a person's bare word on what a council settled, which is no request for a run whatever became of it since. A worker that
 * does not know the field would start one.
 * `byChange` (issue #1571), at 28 too: the run that goes on once a change a person approved stands on the branch, or that gets its patch back.
 * A worker of an earlier release would take its fixed words for a reply on the item, and refuse the run nobody then starts again.
 * `proposeViews` (issue #1328), at 28: an older worker would run the job without the tool its trigger offers, on a clean record.
 * `fixDraft` (issue #1314), at 28, and the kind that names one: a drafted fix, for `taskDraft`'s reasons.
 */
export const JOB_DATA_FIELD_VERSIONS = Object.freeze({ onlyLoginsAsked: 35, fixDraft: 28, proposeViews: 28, packageCanary: 2, excludeExtensions: 3, excludeExtensionTools: 3, idleTimeoutMinutes: 4, stallTimeoutMinutes: 4, maxMinutes: 4, mayMerge: 5, mayMergePolicy: 5, localEvent: 6, worker: 6, modelSelection: 7, modelSelectionGeneration: 7, privateEndpoints: 8, secretFiles: 9, duplicateOf: 10, windowEndsAt: 10, auxiliaryModels: 11, maxSubscriptionUsd: 12, deferredStart: 14, deferredStartWake: 14, questionAnswer: 15, questionContinuation: 15, cron: 16, mergeReview: 17, startedBy: 18, roadmapDrive: 18, locks: 19, thinkingLevel: 20, followUp: 21, council: 22, newTask: 23, taskDraft: 24, folderTask: 25, todoReport: 26, requires: 28, loginsAsked: 28, byCouncil: 28, councilWord: 28, byChange: 28, mainCheck: 29, dispatcherStart: 29 });

/**
 * Each EXISTING top-level field whose range a later release widens, as `field -> (value) => version` (the shared rule,
 * `valueNeededVersion`): a new condition kind in `waitFor`, say, or a new `kind` (a forge this build has no credentials
 * for, refused `config-refused` at the mint). An older worker meeting the wider value would refuse the job (a comment, a
 * record, a disarmed one-shot) where a stamp makes it defer.
 *
 * `modelSelection` (issue #996), at 13 when it holds `weights`: an older worker reads the pool's unknown field as a
 * malformed pool and refuses the job, where a stamp makes it wait for a worker that draws with the weights. A pool
 * without weights keeps the field table's 7, so no queued job's stamp moves. At 30 when it names a shared pool (issue #1683), for the
 * same reason: an older worker knows no pool by its name.
 */
export const JOB_DATA_VALUE_VERSIONS = Object.freeze({
	// Issue #1895: a run that was asked for with something a person gave its task, at 40. An older worker runs it without that and says nothing;
	// stamped, it waits for a worker that brings it along.
	trigger: (trigger) => (trigger !== null && typeof trigger === "object" && trigger.given !== undefined ? 40 : 1),
	// Issue #1843: work that another agent than pi began, at 39. An older worker has none to go on with, and would refuse it.
	agent: (agent) => agent === undefined || agent === "pi" ? 1 : 39,
	// Issue #1778: a pool that splits a model between its agents, at 36. An older worker refuses the pool as one it cannot read.
	modelSelection: (selection) => selection !== null && typeof selection === "object" && Object.hasOwn(selection, "agents") ? 36 : selection !== null && typeof selection === "object" && Object.hasOwn(selection, "pool") ? 30 : selection !== null && typeof selection === "object" && Object.hasOwn(selection, "weights") ? 13 : 1,
	// Issue #834: a merge gate step, at 17. An older worker reads the unknown kind as a forge it has no credentials for
	// and records a refused run of a job that was never a run; stamped, it waits for a worker that runs the gate.
	// Issue #1358: and a draft of a task, at 24.
	// Issue #1308: and a look at what became of a run's work, at 28, for the gate's own reason.
	kind: (kind) => kind === "merge-gate" || kind === "merge-review" ? 17 : kind === "task-draft" ? 24 : kind === "outcome" ? 28 : kind === "protected-change" || kind === "fix-draft" ? 28 : 1,
	// Issue #1668: a draft's job that proposes a project's parts, at 29. An older worker looks for its id among the drafts of tasks, finds none and
	// ends the job, so the proposal would never be made; stamped, it waits for a worker that makes one.
	// Issue #1674: and one that looks at the goals, at 31, for the same reason.
	// Issue #1707: and one that drafts the tasks of a goal, at 32, for the same reason.
	// Issue #1743: and one that writes a To do's steps anew, at 33, for the same reason.
	// Issue #1697: and one with pictures, at 37: an older worker reads no such draft in the store and ends the job with nothing written.
	taskDraft: (draft) => (draft === null || typeof draft !== "object" ? 1 : draft.pictures === true ? 37 : draft.steps === true ? 33 : draft.plan === true ? 32 : draft.goals === true ? 31 : draft.parts === true ? 29 : 1),
	// Issue #1745: a report that sends pi another way, at 34. An older worker knows done and cannot alone and would refuse the job, with a word
	// that the question could not be read; stamped, it waits for a worker that tells the run what the person said.
	todoReport: (report) => (report !== null && typeof report === "object" && ["lookup", "self", "another", "leave"].includes(report.outcome) ? 34 : 1),
	// Issue #1571: and a person's step on a proposed change to protected files, at 28 (the kind above). A job of a trigger that lets its runs propose
	// one needs the same: an older worker would ask for an approval in words, and nothing would ever be applied.
	gates: (gates) => Array.isArray(gates) && gates.includes(PROTECTED_CHANGE_GATE) ? 28 : 1,
	// Issue #1358: the start a person's confirm of New task made, at 23. `startedBy` was one word, drive's, which the field
	// table's 18 stands for; a worker of that release reads this one as no start it knows.
	startedBy: (by) => by === "new-task" ? 23 : 1,
	// Issue #1697: a task that came with pictures, at 37. An older worker reads the mark as no task of New task and refuses the job, and would tell
	// its run nothing of them; stamped, it waits for a worker that brings them along.
	newTask: (task) => (task !== null && typeof task === "object" && task.pictures !== undefined ? 37 : 1),
	// And every run of a task on a folder that has some: an older worker reads no such task (its record is one version up) and would end the run as
	// one the task has gone on from.
	folderTask: (task) => (task !== null && typeof task === "object" && task.pictures !== undefined ? 37 : 1),
	// Issue #1736: an answer an agent's session sent for a person, at 38. An older worker drops whom it was for, so the comment on the issue
	// names the session as if a person had answered, and it takes such an answer for one that may decide an approval.
	console: (meta) => (meta !== null && typeof meta === "object" && meta.for !== undefined ? 38 : 1),
	// Issue #1456: a job with no turn limit, or whose trigger lifted its own dollar cap, at 26. An older worker hands its
	// container the word where a number belongs, which ends the run `2` after the container started, and reads the lifted
	// cap as a malformed one, a cap of 0 that refuses the first paid call. Stamped, the job waits for a worker that reads it.
	maxTurns: (turns) => isNoLimit(turns) ? 26 : 1,
	maxCostUsd: (usd) => isNoLimit(usd) ? 26 : 1,
	// Issue #1310: an automation's own review (`run.review`), its gate's looks and its review job, each a subject marked `stage`,
	// at 27. An older worker finds no grant on the trigger and records a left decision, `grant-changed`, for a run no grant
	// covers, or ends the review with no verdict; stamped, both wait for a worker that runs the stage.
	mergeGate: (gate) => gate !== null && typeof gate === "object" && gate.subject?.stage === true ? 27 : 1,
	mergeReview: (review) => review !== null && typeof review === "object" && review.subject?.stage === true ? 27 : 1,
	// Issue #1310: a follow-up for a review's findings, at 27. An older worker rebuilds no follow-up of the cause `review` and
	// refuses the job at its queue; stamped, it waits for a worker that tells the job what the reviewer found.
	// Issue #1568: a task's last round, which says how a person ended it (`end`), and a follow-up of more than three rounds, at 28. An
	// older worker rebuilds neither: the one would run as any follow-up, told nothing of what it is for, and the other is refused.
	// Issue #1569: one that starts without the earlier conversation (`fresh`), at 29. An older worker drops the word and tells the run that
	// it opened the pull request itself.
	followUp: (followUp) => followUp === null || typeof followUp !== "object" ? 1 : followUp.fresh !== undefined ? 29 : followUp.end !== undefined || followUp.of > 3 ? 28 : followUp.cause === "review" ? 27 : 1,
});

/** The field that carries the version. */
export const JOB_DATA_VERSION_FIELD = "dataVersion";

/** The lowest version `data` needs, from its top-level fields and their values: 1 while nothing in it needs more. */
export function jobDataVersionFor(data, { table = JOB_DATA_FIELD_VERSIONS, valueTable = JOB_DATA_VALUE_VERSIONS } = {}) {
	if (data === null || typeof data !== "object") return 1;
	const { [JOB_DATA_VERSION_FIELD]: _version, ...fields } = data;
	return Math.max(neededVersion(Object.keys(fields), table), valueNeededVersion(fields, valueTable));
}

/**
 * The job data version a trigger's OWN jobs need, off its parsed `run`: each run key a builder copies into job data under its
 * own name. All but `followUp` (issue #1309 part 3), one word for two things: in the triggers file it says whether the
 * worker follows this trigger's pull requests up, which no job carries, and in job data what one follow-up is for. Counted
 * here, a trigger that only turns follow-ups off would read as one whose every job an older worker must wait for.
 */
export function triggerJobDataVersion(run, tables) {
	const { followUp: _read, ...carried } = run ?? {};
	return jobDataVersionFor(carried, tables);
}

/**
 * Whether `data` carries a `dataVersion` this build cannot read, as `{ version }`, else null: a version newer than
 * `supported` (a newer worker's job: `{ version: N }`), or a value that is not a whole number of 1 or more (`null`,
 * `"1"`, `1.5`, `0`: `{ version: null }`), which no release writes.
 * A missing `dataVersion` is version 1. The caller defers such a job, malformed included: the hold spends nothing and
 * an operator can cancel it, while running it would guess at data nothing here wrote. It never reads the rest first.
 */
export function jobDataNewer(data, { supported = JOB_DATA_VERSION } = {}) {
	if (data === null || typeof data !== "object" || !Object.hasOwn(data, JOB_DATA_VERSION_FIELD)) return null;
	const version = data[JOB_DATA_VERSION_FIELD];
	if (Number.isSafeInteger(version) && version >= 1 && version <= supported) return null;
	return { version: Number.isSafeInteger(version) && version >= 1 ? version : null };
}

/**
 * `data` with `dataVersion` set to the version it needs: the higher of the version it arrived with (a job a newer
 * release stored, re-enqueued here) and the one its fields and values need, and no field at all while that is 1. Throws
 * a RangeError when the data arrived with a version this build cannot read (`jobDataNewer`: newer, or malformed), so a
 * builder never re-enqueues a newer job under a lower version and erases the evidence its fields were dropped.
 */
export function withJobDataVersion(data, { table = JOB_DATA_FIELD_VERSIONS, valueTable = JOB_DATA_VALUE_VERSIONS, supported = JOB_DATA_VERSION } = {}) {
	if (jobDataNewer(data, { supported })) throw new RangeError(`job data carries a ${JOB_DATA_VERSION_FIELD} this build cannot read (newer than ${supported}, or not a whole number of 1 or more), so it cannot rebuild it`);
	const declared = data?.[JOB_DATA_VERSION_FIELD];
	const needed = Math.max(Number.isSafeInteger(declared) ? declared : 1, jobDataVersionFor(data, { table, valueTable }));
	const { [JOB_DATA_VERSION_FIELD]: _drop, ...rest } = data ?? {};
	return needed > 1 ? { ...rest, [JOB_DATA_VERSION_FIELD]: needed } : rest;
}
