/**
 * The reason catalog (issue #710, `INT-REASON-CATALOG`): one sentence and one next step for every reason a run record can
 * carry, so the operator console and the `/dispatch` panel can say what happened and what to do instead of printing a
 * token.
 *
 * BUILT FROM THE COMMENT TABLES, NEVER FROM A COPY. Where the worker already posts a FIXED sentence for a reason (its
 * forge comment), that sentence IS the catalog's, read from the table the call site posts from (comment-tables.mjs, and
 * mcp-preflight.mjs for the MCP refusals' one template, filled without a server name). A copy here would drift from the
 * comment the issue actually got, and `AGENTS.md`'s rule is that a hand-written table restating a derivable source is
 * derived or pinned. The test (reason-catalog.test.mjs) holds every derived entry identical to its source, and makes any
 * table keyed by a reason the catalog's source for it unless the reason is named there as ambiguous.
 *
 * WRITTEN HERE, AND SAID SO, for three kinds of reason:
 *   - a reason whose comment carries runtime values (a wait profile, an image ref, a cap's numbers, a proxy name): the
 *     template stays at its call site and this holds a general sentence for the reason;
 *   - a reason with no comment of its own at its call site (a prepare-stage refusal, a selection refusal, a failed
 *     retry). Since issue #969 the refusal net (refusal-net.mjs) POSTS this sentence on a forge job's item when such a
 *     refusal before spend told it nothing, so every sentence here is held to the comment rules below, and it is still
 *     what the issue was told, word for word;
 *   - a reason two or more paths share with different comments, where the record cannot say which one ran, so the
 *     general sentence covers them all: `model-not-allowed` (before starting and from the runner), `mcp-config-invalid`
 *     (from the pickup and from the runner), `secret-name-reserved` (for `run.secrets` and for a bundle),
 *     `operator-cancel` (cancelled while running, or before it started: index.mjs posts CANCELLED_BEFORE_START_COMMENT),
 *     `awaiting-input` (the issue's reply line, the pull request's comment-phrase one, or the held reply already taken),
 *     `job-user-unmappable` (JOB_USER_COMMENTS' cause rows), `envelope-mismatch` (ENVELOPE_MISMATCH_COMMENTS' cause
 *     rows) and `podman-conf-widens-job` (PODMAN_CONF_COMMENTS' source and finding rows).
 * `next` is always written here: no table had a "what to do" line.
 *
 * EVERY STRING IS FIXED. No sentence and no next step takes a record value, and none holds a control byte, so a surface
 * may print them without escaping beyond its own (the console still escapes everything it renders). A token that is not
 * a key here (a newer worker's reason, or anything else) is `{ known: false }`, never a guess: the caller shows the
 * token as it is and says it has no explanation yet.
 *
 * `anchor` points at the token's own heading in `docs/reasons.md`, whose `###` headings are exactly these keys (a test
 * holds them both ways).
 */

import {
	MERGE_POLICY_COMMENTS,
	EGRESS_LISTS_COMMENTS, PRIVATE_ENDPOINT_COMMENTS,
	MODEL_AGENTS_INVALID_COMMENT, APPROVAL_COMMENTS,	BUNDLE_COMMENTS,
	LOCK_COMMENTS,
	QUESTION_COMMENTS,
	MODEL_NOT_ALLOWED_COMMENTS,
	FAILED_COMMENT_BY_REASON,
	OPENSHELL_REFUSALS,
	RECOVERY_COMMENTS,
	RECOVERY_HOST_LOST_COMMENT,
	REFUSAL_COMMENTS,
	SIZE_REFUSAL_COMMENTS,
	SUBSCRIPTION_LIMIT_AFTER_TOOLS,
	PLAN_CREDIT_AFTER_TOOLS,
	LOGIN_SIGN_IN_EXPIRED,
	PLAN_CREDIT_CLOSED,
	SUBSCRIPTION_USAGE_UNREAD,
	TERMINAL_COMMENTS,
	modelUnknownComment,
} from "./comment-tables.mjs";
import { mcpRefusalComment } from "./mcp-preflight.mjs";
import { DEFERRED_START_INVALID_COMMENT, DEFERRED_START_UNREADABLE_COMMENT } from "./deferred-start.mjs";

/** The page every anchor points into, relative to the repository root. */
export const REASONS_DOC = "docs/reasons.md";

const imageRefusal = (what, so) => `Refused: the job image does not declare ${what}, so ${so}. Rebuild the image from a version that has this feature. Not run.`;
const REBUILD = "Rebuild the job image from a release that declares the feature, or set the trigger's `run.image` to one that does.";

/** Issue #1571: what to do next where an approval's common step is not it. */
const APPROVAL_NEXT = Object.freeze({
	"protected-change-refused": "Read the run's transcript for the patch and why it was refused, then make the change yourself or start the task again.",
	"approval-target-pending": "Decide the approval that waits on the task's page, then start the task again: pi asks once more.",
	"approval-change-console": "Open the task in the console: Approve and apply stands under the lines.",
});

/**
 * Every top-level reason: `[token, sentence, next]`. Grouped as `docs/reasons.md` groups them. A sentence written as a
 * table read is derived; a string literal is written here for one of the three reasons in the header.
 */
const ROWS = [
	["model-selection-no-candidate", "No model in the reviewed random pool can run safely. No container started.", "Review the pool, allowed models, catalog, credentials, prices and egress; the worker logs a fixed reason for each rejected candidate."],
	["model-selection-state-unavailable", "The durable model choice is missing or invalid, so this run cannot choose again safely.", "Restore consistent queue and selection state, or create a fresh run after checking whether the original attempt ran."],
	["model-selection-policy-changed", "The saved choice or random pool is no longer authorized by the current policy.", "Review the pool and allowed models, then create a fresh run if the changed policy is intended."],
	["model-selection-continuation-unavailable", "The original model cannot be bound to the saved continuation. Nothing was spent.", "Inspect the parked or approval request and its saved session; do not replace its model by retrying a different pool."],
	...Object.entries(MERGE_POLICY_COMMENTS).map(([token, sentence]) => [token, sentence, "Review the current trigger on the worker, restart stale services and re-run the job."]),
	// Issue #918: the private endpoint refusals, each with the step that clears it.
	["private-endpoint-withdrawn", PRIVATE_ENDPOINT_COMMENTS["private-endpoint-withdrawn"], "Review the trigger's run.privateEndpoints on the worker, then re-run the job."],
	["private-endpoint-unknown", PRIVATE_ENDPOINT_COMMENTS["private-endpoint-unknown"], "Declare the endpoint in this worker's private-endpoints.json and run `pi-dispatch egress render`, or take the id out of the trigger."],
	["private-endpoint-proxy-outdated", PRIVATE_ENDPOINT_COMMENTS["private-endpoint-proxy-outdated"], "Run `pi-dispatch up` on the worker (`pi-dispatch service install --force` on rootless Podman), then re-run the job."],
	["private-endpoint-venue-unsupported", PRIVATE_ENDPOINT_COMMENTS["private-endpoint-venue-unsupported"], "Run the trigger on the local or podman venue."],
	["egress-lists-unenforced", EGRESS_LISTS_COMMENTS["egress-lists-unenforced"], "Run `pi-dispatch up` on the worker (`pi-dispatch service install --force` on rootless Podman). If `egress-blocklist.conf` was edited by hand there, reload the proxy instead: `pi-dispatch doctor` gives the command. Then re-run the job."],
	["egress-helper-outdated", EGRESS_LISTS_COMMENTS["egress-helper-outdated"], "Run `pi-dispatch up` on the worker (`pi-dispatch service install --force` on rootless Podman), then re-run the job."],
	["job-image-merge-policy-unsupported", "Refused: the job image cannot honor the trigger's merge permission. Nothing was spent.", REBUILD],
	["job-image-merge-review-unsupported", "Refused: the job image cannot record a merge review's verdict. Nothing was spent.", REBUILD],
	["watch-unavailable", "The worker could not resolve the watch reference safely. No investigation started.", "Check watch runtime configuration and worker availability."],
	["watch-query-credential-missing", "A reviewed log query requires a host credential that is unavailable. No investigation started.", "Configure the named read-only query credential on the worker host."],
	["watch-cooldown", "The finding arrived during its fingerprint cooldown. No additional investigation started.", "Wait for cooldown to end or inspect the existing finding."],
	["watch-cap", "The source, rule or active-fingerprint cap refused the finding before paid work.", "Inspect the source and caps before changing the reviewed limits."],
	["watch-unmatched", "The finding matched no reviewed watch rule. No investigation started.", "Check the source and structured match fields."],
	["watch-ignored", "The reviewed decision selected ignore. Only the decision was charged.", "Inspect its probabilities and thresholds if the outcome was unexpected."],
	["decide-refused", "The decision model or its bounded price was refused.", "Use a known input-only priced decision model (not a Radius one) and a sufficient reviewed cap."],
	["question-group-unavailable", "Question grouping is not configured on this worker.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-config-changed", "The reviewed question grouping settings changed.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-source-expired", "The private source for this question expired.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-source-unavailable", "The private source for this question could not be read.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-source-oversize", "The private source exceeds the grouping input limit.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-candidates-expired", "A group exemplar expired, so matching would be incomplete.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-limit", "The repository has reached the bounded candidate group limit.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-stale", "The question groups changed while a job was being prepared.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-refused", TERMINAL_COMMENTS["question-group-refused"], "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-unanswered", TERMINAL_COMMENTS["question-group-unanswered"], "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["question-group-output-invalid", "The grouping result did not satisfy the closed result contract.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	["job-image-question-grouping-unsupported", "The job image does not declare isolated question grouping.", "Check the Zero touch grouping status and reviewed configuration before trying again."],
	// Issue #1097: a dispatcher decision's pickup and journal (dispatcher-runtime.mjs, dispatcher-store.mjs).
	["dispatcher-unavailable", "The dispatcher could not decide this event: dispatchers are not wired on this worker, its settings could not be read, or its state was unavailable. No call was made, or none can be shown.", "Upgrade every worker to one release, check the settings file and Valkey, and read the dispatcher's journal."],
	["dispatcher-config-changed", "The dispatcher was removed, changed its mode, or stopped naming the event's watch rule after the event was admitted, or a workflow's dispatcher changed its workflow block since the workflow started. No call was made.", "Read the dispatchers block in the triggers file; a later event is decided by the dispatcher as it stands."],
	["dispatcher-paused", "A person paused the dispatcher. The event is journaled as paused and no call was made.", "Resume the dispatcher on its page in the console when its decisions should start again."],
	["dispatcher-day-limit", "The dispatcher's own day limit (decisions or dollars) was reached, so the event was journaled as capped. No call was made.", "Raise limits.decisionsPerDay or limits.maxUsdPerDay in the dispatchers block, or wait for the next UTC day."],
	["dispatcher-replay", "The event was already decided, closed or is gone, so this pickup made no second call.", "Nothing to do: each event is decided at most once."],
	["dispatcher-reference-invalid", "The queued dispatcher reference was malformed. No call was made.", "Nothing to do unless it repeats; then check what writes to the job queue."],
	["job-image-council-unsupported", "Refused: the job image cannot hold a council's vote. Nothing was spent, and the request waits for a person.", REBUILD],
	["council-unavailable", "The council could not be held: its record could not be read, or this worker cannot run one. No member was asked, and the request waits for a person.", "Check the worker's connection to Valkey and that every worker runs this release."],
	["council-not-needed", "This council already ended, or another attempt started it, so no member was asked again.", "Nothing to do."],
	["council-taken-over", "A person decided the request first, or it ended, before any member was asked. Nothing was spent.", "Nothing to do."],
	["council-request-changed", "The request, or the project's council settings, changed before any member was asked. Nothing was spent, and the request as it stands waits for a person.", "Nothing to do."],
	["council-trigger-changed", "The trigger the request was asked under changed or is gone before any member was asked, so no vote could stand. Nothing was spent, and what becomes of the request is the trigger's to say.", "If the change was meant, do nothing. Else put the trigger back as it was."],
	["council-no-files", "Nothing of `AGENTS.md` or `README.md` would have reached the members, so they would have known nothing of the project: neither could be read at the commit the run worked from, or the request and the notes left no room. Nobody was asked and nothing was spent.", "Give the repository an `AGENTS.md` or a `README.md` that is a plain file, not a link, of at most 64 KB. If it has one, shorten the council's notes."],
	["council-no-class", "The decision model the council names is none this worker can ask, so nothing would have said what kind of thing a roadmap's request is. Nobody was asked and nothing was spent.", "Check the council's `decisionModel`: a decision model this worker has an entry and a key for."],
	["council-day-cap", "The project's councils have no room left in their day for another, so this one did not start and nothing was spent.", "Raise `dayUsd` in the project's `council`, or wait for the next UTC day."],
	["council-late", "The council waited more than 6 hours for a slot, so it was not held. Nothing was spent.", "Check what holds the job queue: a full host or a paused worker."],
	["council-refused", TERMINAL_COMMENTS["council-refused"], "Check that each member's model in the project's `council` is a chat model the job image knows."],
	["council-over-cap", TERMINAL_COMMENTS["council-over-cap"], "Raise `maxCostUsd` in the project's `council`: the job's log says what it needs to start (`council_over_cap`, `needsMicros`). Or put the member on a cheaper model, or on one at Anthropic's, Google's or OpenAI's own API: a member that thinks is counted there at the cap its vote is given, and at any other provider at all its model can write."],
	["main-check-not-needed", "The test of main was no longer asked for: a newer test took its place, or its automation changed or is off. No call was made.", "Nothing to do."],
	["main-answered", "A person answered the question about main, and the worker did what they chose. No run was needed.", "Nothing to do: the task names what was done."],
	["merge-review-invalid", "The queued merge review was malformed, or this worker cannot prepare one. No call was made.", "Nothing to do unless it repeats; then check what writes to the job queue."],
	["merge-review-grant-changed", "The trigger no longer grants the run a review, so none was made. The merge gate's next look judges the run by the trigger as it stands.", "Nothing to do: the trigger as it stands decides."],
	["job-image-task-draft-unsupported", "Refused: the job image cannot draft a task read only and hand the draft back signed. Nothing was spent.", REBUILD],
	["task-draft-invalid", "Stopped: the queued draft, of a task, of a goal's tasks or of a project's parts, or a look at the goals, was malformed, or this worker or its job image cannot read it. No call was made. Not retried.", "Upgrade the worker and the job image together. If it repeats on one release, check what writes to the job queue."],
	["task-draft-not-needed", "This draft, of a task, of a goal's tasks or of a project's parts, or this look at the goals, was not bought: it was stopped, it waited too long, it was bought already, or its project or the setting changed since it was asked for. Nothing was spent.", "Nothing to do. New task, the project's Progress, or Goals shows what became of it, and you can ask for another there."],
	["task-draft-repository-unread", "The repository, or the last commit of the folder, could not be read for the draft, of a task, of a goal's tasks or of a project's parts, so no model was asked. Nothing was spent.", "For a repository, check that this worker's account can read it (Connections). For a folder, check that it has a commit and is under PI_DISPATCH_RUN_ROOTS there. Then ask for the draft again. Writing the task or the parts yourself needs none."],
	["job-image-goals-draft-unsupported", "Refused: the job image cannot look at the goals and hand back signed what it would change. Nothing was spent.", REBUILD],
	["job-image-plan-draft-unsupported", "Refused: the job image cannot draft the tasks of a goal and hand them back signed. Nothing was spent.", REBUILD],
	["job-image-steps-draft-unsupported", "Refused: the job image cannot write a request's steps anew and hand them back signed. Nothing was spent.", REBUILD],
	["job-image-login-alone-unsupported", "Refused: the job image cannot run a small job, one with no agent of its own, on a subscription. Nothing was spent.", REBUILD],
	["job-image-parts-draft-unsupported", "Refused: the job image cannot propose a project's parts and hand them back signed. Nothing was spent.", REBUILD],
	["job-image-fix-draft-unsupported", "Refused: the job image cannot draft a fix and hand the draft back signed. Nothing was spent.", REBUILD],
	["fix-draft-invalid", "Stopped: the queued draft of a fix was malformed, or this worker or its job image cannot read it. No call was made. Not retried.", "Upgrade the worker and the job image together. If it repeats on one release, check what writes to the job queue."],
	["fix-draft-not-needed", "This draft of a fix was not bought: it was stopped, it waited too long, it was bought already, its questions are no longer kept, or its automation or the setting changed since it was asked for. Nothing was spent.", "Nothing to do. Zero touch shows what became of the draft, and you can ask for another there."],
	// Issue #1358: the run of a task with no forge, which works on a copy of its folder (folder-task-runtime.mjs, folder-clone.mjs).
	["folder-task-moved-on", "Not started: the task this run was for was dropped, or asked for another run, before this one started. Nothing was spent.", "Nothing to do: the task's page says where it stands."],
	["folder-copy-too-large", "Not started: the folder, or the work in it that is not committed, is more than a run's copy may hold (200,000 files and 4 GB, and 5,000 files and 512 MB of work that is not committed). Nothing was spent.", "Commit the work or leave it out of the copy, or keep what a build writes out of git, then run the task again."],
	["folder-work-changed", "Not started: what is not committed in the folder is not what you were shown when you said yes: a file came, went or changed since. Nothing was copied to the run, and nothing was spent.", "Run the task again: its preview names what goes along now."],
	["folder-copy-unsettled", "Not started: somebody or something wrote in the folder while the run's copy was being made, so the copy would have been nobody's work. Nothing was spent.", "Wait until the folder is quiet, then run the task again."],
	["folder-change-misfit", "Not started: the run was to go on from what the last one changed, and the folder has changed in the same files since, or that change is no longer kept. Nothing was spent.", "Run the task again from the folder as it is now."],
	["merge-review-same-change", "The pull request's newest commit is the change an earlier review judged with only the default branch brought in, so that review's verdict stands for it. Nothing was spent.", "Nothing to do."],
	["merge-review-not-needed", "The merge gate no longer needs this review (it already settled, or the gate is switched off), so none was made. Nothing was spent.", "Nothing to do."],
	// Issue #789: a workflow dispatcher's steps (dispatcher-workflow-runtime.mjs).
	["workflow-replay", "The workflow was already at another step, finished or gone, so this pickup ran no second step.", "Nothing to do: each step of a workflow runs at most once."],
	["workflow-expired", "The workflow passed its whole-workflow age bound (workflow.limits.maxAgeHours), so its next step did not run. Nothing was spent on it.", "Raise maxAgeHours in the dispatcher's workflow block if workflows should live longer; the next event starts a new one."],
	["workflow-steps-spent", "The workflow ran as many steps as workflow.limits.maxSteps allows, so it stopped for a person before another.", "Read its steps on the dispatcher's page, then cancel it, or raise maxSteps and resume it."],
	["workflow-spend-bound", "Another step's cap would have passed the workflow's dollar bound (workflow.limits.maxUsdPerWorkflow), so it stopped for a person before the step.", "Read its steps and spend on the dispatcher's page, then cancel it, or raise maxUsdPerWorkflow and resume it."],
	["workflow-wakes-bound", "The workflow woke more often in an hour than workflow.limits.maxWakesPerHour allows, so it stopped for a person.", "Check what keeps waking it on the dispatcher's page, then resume or cancel it."],
	["workflow-step-failed", "The workflow's step did not complete (it failed, was stopped, or was refused before its container), so the workflow stopped for a person. A step that ran keeps its whole cap spent.", "Read the step's run, then resume the workflow or cancel it."],
	["workflow-wait-unproven", "The step left a wait file, but its run's signed exit line did not carry the file's digest, so the host did not trust it and the workflow stopped for a person. The step's whole cap stays spent.", "Rebuild the job image if it does not declare dispatcherWorkflow; otherwise read the step's run, then resume or cancel the workflow."],
	["workflow-wait-invalid", "The step asked for a wait outside its reviewed workflow (a time out of range, an event it does not name, an oversized checkpoint or an unknown field), so the workflow stopped for a person.", "Read the step's run; the reviewed waits are in the dispatcher's workflow block. Resume or cancel the workflow."],
	["workflow-cancelled", "A person cancelled the workflow. Its checkpoint was deleted and no later step runs.", "Nothing to do; the next event its dispatcher's inputs admit starts a new workflow."],
	["workflow-reference-invalid", "The queued workflow step reference was malformed, or its job was resolved by an earlier build. No step ran.", "Nothing to do unless it repeats; then check what writes to the job queue."],
	["workflow-job-lost", "The workflow's step was running when its worker stopped, and no job for it was left, so the workflow stopped for a person with the step's hold kept: there is no proof the step was not paid for, and it is never replayed.", "Read the step's run if it has one, then resume the workflow or cancel it."],
	["job-image-dispatcher-workflow-unsupported", "The job image does not declare workflow dispatcher steps, so its runner could not offer dispatcher_wait or prove a wait. No container started and nothing was spent.", "Rebuild the job image from this release (it declares dispatcherWorkflow), then resume the workflow on its dispatcher's page."],
	["dispatcher-backlog-full", "As many of the dispatcher's events wait for a decision as it may hold open, so this one was journaled as refused. No call was made.", "Check that workers are picking up jobs; the dispatcher admits again once its open events are decided."],
	["model-pool-check-unavailable", "Model pool checks are not wired on this worker. No call was made.", "Upgrade the worker to the console's release, then start the check again from Models."],
	["model-pool-check-stale", "The trigger row changed since the check was previewed, or no longer holds the candidate in its random pool. No call was made.", "Open Models and preview the check again against the row as it is now."],
	["model-pool-check-refused", TERMINAL_COMMENTS["model-pool-check-refused"], "Check that the candidate is a chat model the job image knows, then start the check again."],
	["job-image-model-pool-check-unsupported", "The job image does not declare model pool checks, so it could not make the one capped call. No container started and nothing was spent.", "Rebuild the job image from this release."],
	["job-image-load-exclusions-unsupported", "The job image does not declare support for this job's exclusions, so its runner would not honour them. No container started and nothing was spent.", "Rebuild the job image from this release."],
	["job-image-package-canary-unsupported", "The job image does not declare package canaries, so it could not report whether the candidate loaded. No container started and nothing was spent.", "Rebuild the job image from this release."],
	["job-image-answer-draft-unsupported", "The job image does not declare restricted, authenticated answer drafting. No draft job started.", "Rebuild the image before enabling answer rules."],
	["decide-unanswered", "The decision did not produce a usable answer; its reviewed human fallback applies.", "Inspect the decision trace and the fallback issue."],
	["watch-reference-invalid", "The queued watch reference does not identify the reviewed finding. No investigation started.", "Check the producer and worker versions and submit a new authenticated finding."],
	["watch-config-changed", "The reviewed watch rule changed or disappeared before pickup. No investigation started.", "Review the current configuration and submit the finding again if still wanted."],
	["watch-window-pending", "The digest window is still open. No investigation started.", "Wait until the finding is due and inspect delayed queue health."],
	["watch-threshold", "The completed digest did not reach its minimum count. No investigation started.", "Inspect the digest counts and review the configured threshold."],
	["watch-evidence-expired", "The private finding evidence expired or is unavailable. No investigation started.", "Check evidence retention and queue delay before submitting a new finding."],
	["watch-issue-target-missing", "The selected action needs a reviewed issue target that is unavailable.", "Configure an explicit supported forge issue target."],
	["watch-trace-unavailable", "The investigation trace could not be collected completely.", "Check the trace store and collector; treat the investigation record as incomplete."],
	["watch-output-unavailable", "The completed investigation output could not be collected safely.", "Check the output files, schema and store before retrying."],
	["watch-project-mismatch", "The watch source project differs from the resolved investigation folder project. Nothing was spent.", "Correct the reviewed source and folder project pairing."],
	["roadmap-drive-off", "A run the roadmap's drive queued was not started: by the time it was picked up, drive's real starts for its project were off, every project's drive was stopped, or the roadmap was no longer in drive mode. Nothing was spent.", "Switch real starts on again on the project's Roadmap tab, or resume drive, if the run is still wanted; drive starts the item again at its next update."],
	["dispatcher-start-off", "A run a learning automation asked for was not started: by the time it was picked up, a person had put that automation back in shadow or taken it off the list, every start was stopped, or what a person had let it start had changed. Nothing was spent.", "Open the learning automation: What it may start says where each one stands. It starts again once a person lets it, at the next event it follows."],
	["watch-config-invalid", "The job image refused its watch isolation marker or incompatible integrations.", "Use a current watch-capable image and read-only reviewed configuration."],
	["watch-issue-cap", "The source reached its durable watch issue identity limit before calling the forge.", "Inspect existing issue mappings and reduce fingerprint cardinality."],
	["watch-issue-uncertain", "An earlier attempt to create this issue got no answer, and a search of the forge did not find it; no other was created.", "Nothing is needed: the next finding looks for it again, and creates it once an hour has passed since that attempt and the forge says it is not there. If it stays, check that the worker may create issues in that repository."],
	["watch-issue-close-policy-changed", "The quiet-close policy changed before the issue could be closed.", "Inspect the current reviewed rule and issue status."],
	["watch-issue-close-raced", "A new finding arrived during issue closure; the host reopened the issue.", "Inspect the ongoing incident and its latest count."],
	["watch-issue-close-uncertain", "The forge outcome of quiet closure is uncertain.", "Inspect the issue on the forge and retry reconciliation."],
	["job-image-watch-unsupported", "The job image does not declare read-only watch isolation. The investigation was refused.", "Rebuild the image from a watch-capable release or select a compatible reviewed image."],
	["watch-board-invalid", "The proposed watch board failed its inert block schema or trace provenance checks. The previous board remains.", "Inspect the proposal and produce a schema-valid board with trace references."],
	["watch-board-oversize", "The proposed watch board exceeded 16 KiB. The previous board remains.", "Reduce the proposal before producing another board."],

	["model-pool-unknown", "Refused: no shared model pool has the name this automation draws from, in its project or in the common row. Nothing was spent.", "Add the pool to triggers.json modelPools, or choose a pool that is there on the automation, then run it again."],
	["model-role-unknown", "Refused: the requested model role is not declared in the reviewed role map. Nothing was spent.", "Add or correct the role in triggers.json modelRoles, then run the trigger again."],
	["model-role-provider-conflict", "Refused: the trigger's provider conflicts with its mapped role provider. Nothing was spent.", "Remove run.provider or make it agree with modelRoles."],
	["model-role-unheld", "Refused: this host holds none of the requested model role's candidates (no key, sign-in or local server for any of them, or none the catalog prices). Nothing was spent.", "Add a key or a sign-in for one of the role's candidates on this host, or list a model it holds among the role's candidates in triggers.json modelRoles, then run the trigger again."],
	["model-agents-invalid", MODEL_AGENTS_INVALID_COMMENT, "Correct the base commit's .pi/agents frontmatter and run again."],
	["model-roles-invalid", TERMINAL_COMMENTS["model-roles-invalid"], "Check the reviewed role map, its effective 16-model ceiling, and the job image inputs."],
	["model-roles-shadowed", TERMINAL_COMMENTS["model-roles-shadowed"], "Remove the conflicting subagent extension or staged package and run again."],
	["job-image-model-roles-unsupported", "Refused: the job image does not declare modelRoles support. Rebuild it before running role-mapped jobs. Not run.", REBUILD],
	["job-image-subscription-roles-unsupported", imageRefusal("subscription role children", "its runner would start this job's subagent as a separate pi process, which the subscription refuses, and the job would stop at the first child call"), REBUILD],
	...Object.entries(APPROVAL_COMMENTS).map(([token, sentence]) => [token, sentence, APPROVAL_NEXT[token] ?? "Check the current approval, its saved session, and the trigger declaration; reload before replying again."]),
	// Issue #917: the question reasons. The answer itself is a completed run that started nothing; the rest end a reply or a
	// continuation before any spend.
	["question-answered", QUESTION_COMMENTS["question-answered"], "Nothing to fix: open the run the question names to follow the new run of its flow. The job that carries a person's report of a To do ends this way too."],
	["question-already-answered", QUESTION_COMMENTS["question-already-answered"], "Nothing to fix: the first answer stands. Open the question on the console to see which run it started."],
	["question-superseded", QUESTION_COMMENTS["question-superseded"], "Answer the question as it stands now, on the item or from the console's Needs you."],
	["question-policy-changed", QUESTION_COMMENTS["question-policy-changed"], "Review the trigger that asked; if the question still matters, let the flow ask it again under the current trigger."],
	["question-state-unavailable", QUESTION_COMMENTS["question-state-unavailable"], "Check that Valkey answers and that every worker and the console run this release, then run the flow again if its question still matters."],
	// Issue #1241: a bare answer on an item whose request the project's council had settled. Neither starts a run, and the comment says what became of it.
	["council-overruled", "The project's council had settled this request, and this answer chose otherwise: it counts against the council, and the run the council let go on is stopped where it had not ended. Nothing else was started and nothing was spent.", "Nothing to fix. If the work is still wanted another way, ask for it on the item, or run its automation again."],
	["council-decided", "The project's council had settled this request already, with the same choice, so nothing was started again and nothing was spent.", "Nothing to fix: the run the council let go on is the one there is. Its comment on the item names it."],
	["council-word-late", "This answer came too late. The council had settled the request, and since then something else was asked there, or the request is no longer kept. Nothing was started and nothing was spent.", "Look at the item: where something waits for you there now, answer that."],
	// Issue #1241: the same cap the settle asked for, on the worker that took the run.
	["council-uncapped", "The project's council had let this run go on, and the worker that took it has no dollar cap for it: neither the trigger's `run.maxCostUsd` nor that host's `PI_MAX_COST_USD`. Nothing was started and nothing was spent, and the question is open again for a person.", "Answer the question on the item or in Needs you. Then set `run.maxCostUsd` on the trigger, or `PI_MAX_COST_USD` on every host."],
	["job-image-questions-unsupported", imageRefusal("questions a fresh job answers (both `questions` and `exitAuth`)", "its runner could not ask the question `run.awaitInput` arms without `run.resume`"), REBUILD],
	// ── Stopped while running ───────────────────────────────────────────────────────────────────────────────────────
	["worker-abort", TERMINAL_COMMENTS["worker-abort"], "Check the worker log for the shutdown, then run the job again if its work is still wanted."],
	["idle", TERMINAL_COMMENTS["idle"], "If it waited on a pipe, a prompt or a lock, have the flow avoid that. If a command needs longer in silence, raise `run.idleTimeoutMinutes` (or `PI_JOB_IDLE_MINUTES`) or make it print."],
	["stalled", TERMINAL_COMMENTS["stalled"], "Look at the programs that were at work (the run's page names them): often it is a test in a loop, or a server started in the foreground. If the work really needs longer without a step, raise `run.stallTimeoutMinutes` or `PI_JOB_STALL_MINUTES`."],
	["credential-expired", TERMINAL_COMMENTS["credential-expired"], "Read the worker log's credential_renew_failed lines: a GitHub App the worker could not mint for, or a subscription sign-in that needs signing in again. Fix that, then run the job again."],
	["max-minutes", TERMINAL_COMMENTS["max-minutes"], "Raise the trigger's `run.maxMinutes` or `PI_JOB_MAX_MINUTES` if the work needs longer. A job on an image without `idleWatch`, or holding a credential that expires, keeps a 30-minute limit: rebuild the image, and see docs/job-limits.md."],
	["operator-cancel", "Stopped: the operator cancelled this run. If it had started, partial work may exist; if it was cancelled before it started, nothing was spent. Not retried.", "Nothing to fix. Run the job again if its work is still wanted."],
	["agent-cancel", TERMINAL_COMMENTS["agent-cancel"], "Ask an operator to review the agent's audit record before starting replacement work."],
	["answer-draft-refused", TERMINAL_COMMENTS["answer-draft-refused"], "Check the hand-written answer rule and the source run; no answer was sent."],
	["answer-draft-config-changed", "The reviewed answer configuration or source identity changed before its draft could be used.", "Review the current rule. The parked question still waits for a person."],
	["answer-draft-unavailable", "Draft state could not be read or published.", "Check the deployment's store and retained run sources. Do not repeat a paid job for its metric."],
	["runner-policy", TERMINAL_COMMENTS["runner-policy"], "Read the job log for the turn or token budget it reached, or the refusal inside the container, and adjust the trigger."],
	["provider-auth-refused", TERMINAL_COMMENTS["provider-auth-refused"], "Check the provider key on the worker and what it may use, then run the job again."],
	["provider-stop-refusal", TERMINAL_COMMENTS["provider-stop-refusal"], "Review the provider decision and any work already performed before deciding whether to proceed. The provider's explanation is not kept, and a run that stops this way saves no session to resume."],
	["model-relay-refused", TERMINAL_COMMENTS["model-relay-refused"], "Look at the run's page for what the relay refused, and run `pi-dispatch doctor` on the worker."],
	["cost-cap", TERMINAL_COMMENTS["cost-cap"], "Raise the trigger's `run.maxCostUsd` or the deployment's `PI_MAX_COST_USD` if the work needs more, then run the job again. A stop whose `why` is `turn` is not about the limit: see the reason's page."],
	["model-not-allowed", "Stopped: an AI model this job would call is not on its list of allowed models, or the run tried to change an AI request in a way it does not allow, so that call was not made. When this was decided before the job started, no container was started and nothing was spent.", "Check the trigger's `run.models` and `PI_ALLOWED_MODELS`, and list every model the job may call, fallbacks included, or check the job log for a refused request."],
	["subscription-allowance", TERMINAL_COMMENTS["subscription-allowance"], "Compare the record's tokens.costNotional with tokens.allowanceMicros. At or above it, raise the trigger's `run.maxSubscriptionUsd` if the work needs more (calls in flight still finish, so the cost can end above it). Below it, a call's cost could not be read: fix the model whose answer carried no usable cost, then run the job again."],
	["cost-cap-unenforceable", TERMINAL_COMMENTS["cost-cap-unenforceable"], "Update the job image to a release that enforces cost limits, then run the job again. A trigger's `run.maxSubscriptionUsd` is refused this way too on an image that cannot apply it."],
	["model-policy-unenforceable", TERMINAL_COMMENTS["model-policy-unenforceable"], "Update the job image to a release that enforces model lists, then run the job again."],
	["oom-killed", TERMINAL_COMMENTS["oom-killed"], "Raise the job memory size, this project's or its automation's own, or make the job use less memory, then run it again."],
	["awaiting-input", "The run asked a question and stopped to wait for the answer. Its work so far is saved, and the next run continues from there. If a reply arrived while it was stopping, that reply was taken as the answer and the run continues on its own.", "If no reply was taken yet, answer the question: reply on the issue or pull request (on a pull request, start the reply with this repository's pi-dispatch comment phrase), or answer from the console's run page. A To do is reported instead, on its task's page in the console or with `pi-dispatch chat`."],
	["not-parked", "Not run: a reply reached this job as the answer to a waiting run, but no run on this issue was waiting for a reply, so it was ordinary conversation. Nothing was spent.", "Nothing to fix. A waiting marker that was stale is removed from the issue, and a To do there stays open until a person reports it."],
	// ── Budgets and caps ────────────────────────────────────────────────────────────────────────────────────────────
	["over-budget", "Refused: the deployment's cap on how many jobs may start in the day, week or month was already reached, so no container was started. Not run.", "Wait for the window to roll over, or raise the cap with `/dispatch set` if it is too low."],
	["soft-hold", "Refused: the spend in a budget window is inside the soft-hold band below its cap, so new starts are paused. Not run.", "Wait for the window to roll over, or raise the cap or narrow the hold band."],
	["daily-token-cap", "Refused: the tokens spent today had already reached the daily token cap, so no container was started. Not run.", "Wait for the next UTC day, or raise the daily token cap."],
	["dollar-cap", "Refused: a dollar budget (the deployment's, a repository's or folder's, a project's or a model's) had no room left for this run's cost limit, or is smaller than it, so no container was started and nothing was spent. Not run.", "Wait for the window to roll over, or raise that budget or lower the run's cost limit."],
	["allocation-cap", "Refused: the share of the budget split for this job's project had no room left for this run's cost limit, or is smaller than it, so no container was started and nothing was spent. Not run.", "Wait for the window to roll over or for the next priorities plan. The split sets this number, so raising a budget does not help."],
	["envelope-mismatch", "Refused: this worker's budget envelope is missing, or differs from the one the applied budget split was made for, so no container was started and nothing was spent. Not run.", "Run `pi-dispatch doctor` on each worker and make their envelopes agree, or turn delegated allocation off on all of them."],
	["portfolio-no-envelope", "Refused: this portfolio job writes a priorities plan, and this worker has no envelope that lets a portfolio job apply one, so it was not run and nothing was spent.", "Install the envelope with delegation on and `portfolio-job` among its writers, or remove the portfolio flag from the trigger."],
	["roadmap-no-project", "Refused: this roadmap job's project is no longer in projects.json, so no container was started and nothing was spent. Not run.", "Put the project back, or point the trigger's run.roadmap at a project that is there."],
	["roadmap-off", "Refused: this roadmap job's project has its roadmap off in projects.json, so no container was started and nothing was spent. Not run.", "Turn the project's roadmap on (mode advise, keep or drive), or remove the trigger."],
	["roadmap-command-not-allowed", "Refused: this roadmap job runs a command, and its project does not name that command as roadmap.command in projects.json, so no container was started and nothing was spent. Not run.", "Name the command under the project's roadmap in projects.json, or have the trigger run a flow."],
	["roadmap-snapshot-oversize", "Refused: the roadmap snapshot this job would read is larger than a job may carry, so no container was started and nothing was spent. Not run.", "Keep fewer repositories in the project, or close items that are done."],
	["portfolio-snapshot-oversize", "Refused: the portfolio snapshot this job would read is larger than a job may carry, so no container was started and nothing was spent. Not run.", "Govern fewer projects or members in the envelope, then run the job again."],
	["scope-cap", "Refused: this repository's or folder's run cap for the window was already reached, so no container was started and nothing was spent. Not run.", "Wait for the window to roll over, or raise that row in `scoped-limits.json`."],
	["project-cap", "Refused: this project's run cap for the window was already reached, so no container was started and nothing was spent. Not run.", "Wait for the window to roll over, or raise the project's row in `scoped-limits.json`."],
	["job-size-exceeds-host", SIZE_REFUSAL_COMMENTS["job-size-exceeds-host"], "Lower the job size, this project's or its automation's own, or raise the worker's host budget (`pi-dispatch doctor` shows both)."],
	["job-size-exceeds-share", SIZE_REFUSAL_COMMENTS["job-size-exceeds-share"], "Lower the job size, this project's or its automation's own, or raise the project's host share (`pi-dispatch doctor` shows both)."],
	// ── Triggers and waits ──────────────────────────────────────────────────────────────────────────────────────────
	["once-already-spent", "Refused: this one-shot trigger was already spent by an earlier run, so a later close did not start another. Not run.", "Delete `on.disarmed` from the trigger entry to arm it again."],
	["automation-off", REFUSAL_COMMENTS["automation-off"], "Switch the automation on to start runs of it. Where a label or another event still queues its jobs, upgrade and restart the receiver or poller that does (`pi-dispatch doctor` names one it can see)."],
	// Issue #1626.
	["health-target-met", "Not started: this schedule only runs while a health target is off, and the target was met when its hour came. Nothing was started and nothing was spent.", "Nothing to do: this is what the schedule is set to. To run it all the same, press Run now on the automation, or take the condition out of it (`run.onlyWhenOff`)."],
	["automation-gone", REFUSAL_COMMENTS["automation-gone"], "Nothing, if it was deleted on purpose. To have the work done, add the automation again, or start the run from another one."],
	// Issue #932: its comment carries the ended job's id and a time, so the template stays in duplicate-notice.mjs.
	["duplicate-request", "Not run: the same request for this flow on this item reached a job less than 10 minutes earlier, and that job had already ended. Requests for one flow on one item are joined for 10 minutes from the first. Nothing was spent.", "Ask again after the 10 minutes, or re-run the earlier job from the console."],
	["trigger-skew", "Refused: the trigger sets a field the job reached the worker without, so it would have run as though the trigger did not set it. Not run.", "Run the job again if the trigger changed after it was queued; otherwise update or restart the stale service."],
	["wait-skew", "Refused: the trigger declares wait conditions, but the job reached the worker without them, so it would have run at once. Not run.", "Update the service below the version that carries the field, or restart the one still reading an older triggers file."],
	["wait-unreadable", "Refused: this job carries wait conditions the worker cannot read or cannot hand to a check, so it cannot honour them. Not run.", "Run the worker at the release of the service that queued the job, or fix the condition in the trigger."],
	["wait-profile-unknown", "Refused: the job waits on a check that no wait profile on this deployment declares. Not run.", "Declare the wait profile on the worker, or fix its name in the trigger's `waitFor`."],
	["wait-superseded", "Not run: another delivery for the same target is already waiting, or already finished waiting, on the same conditions.", "Nothing to fix. The other delivery carries the work."],
	["wait-after-beyond-max", "Refused: the trigger's `after` instant is further out than this deployment lets a job wait. Not run.", "Move the `after` instant closer, or raise the deployment's maximum wait."],
	["wait-refused", "Not run: the wait check reported that its condition will never clear.", "Read the check's answer in the worker log, then fix the condition or the check."],
	["wait-unanswerable", "Not run: the wait check could not answer several times in a row.", "Run the wait profile's check by hand on the worker to see why it fails."],
	["wait-expired", "Not run: the job gave up waiting, because its condition did not clear within the maximum wait or number of checks.", "Run the job again once the condition holds, or allow a longer wait."],
	// Issue #1394, named locks (the pickup's lock gate, index.mjs). The refusal reads its fixed comment; the wait limit's
	// comment carries the lock, its holder and the limit, so its template stays at the call site.
	["lock-wait-expired", "Not run: the job gave up waiting for a named lock, because another job held it, or older jobs were ahead of it, for longer than the maximum wait.", "Run the job again once the lock is free, or raise `PI_LOCK_WAIT_MAX_MS` on the worker that ran it."],
	["lock-invalid", LOCK_COMMENTS["lock-invalid"], "Run the job again from its trigger; if it happens again, run every service of the deployment at the same release."],
	// Issue #1126, dated requests (deferred-gate.mjs). The two refusals with a fixed comment read it from deferred-start.mjs;
	// the horizon's and the join's comments carry a number of days and a job id, so their templates stay there.
	["deferred-start-invalid", DEFERRED_START_INVALID_COMMENT, "Fix the date label (`pi:after:2026-12-01` or `pi:after:2026-12-01T08:00Z`) or the comment's date, then ask again."],
	["deferred-start-beyond-max", "Not run: the request asks to start further out than this deployment holds a dated request.", "Use a nearer date, or raise PI_DEFERRED_START_MAX_MS on the worker (60 days by default)."],
	["deferred-start-duplicate", "Not run: another job already holds this request for the same date on this item and flow, and it starts at that date.", "Nothing to fix. The held job carries the request."],
	["deferred-start-replaced", "Not run: the date of this request was moved, and the job holding the new date replaced this one.", "Nothing to fix. The job holding the new date carries the request."],
	["deferred-start-pending", "Not run: a dated request for this flow is held on this item, or was cancelled after this job was queued, so the job label starts nothing now. A held job was woken to read the item.", "To run now: remove the date label, then remove the job label and add it again; a job label added a few seconds after the dated request ended starts at once."],
	["deferred-start-label-removed", "Not run: before its date, the item's labels stopped matching the rule that fired it (a label the rule needs was removed, or one it excludes was added).", "Nothing to fix. Put the labels back as the rule asks to ask for the job again."],
	["deferred-start-cancelled", "Not run: the date label was removed before its date, which cancels the dated request.", "To run it now, remove the job label and add it again; to hold it again, add a date label."],
	["deferred-start-item-gone", "Not run: when its date came, the item could no longer be found on the forge.", "Nothing to fix, unless the item moved: then ask again there."],
	["deferred-start-unreadable", DEFERRED_START_UNREADABLE_COMMENT, "Check the worker's forge credentials and the forge's status, then ask again."],
	["deferred-start-joined", "Not run: when its date came, a job for the same flow on this item was already queued or running, and the dated request was joined to it.", "Nothing to fix. The running job carries the request."],
	["deferred-start-trigger-gone", "Not run: when its date came, the trigger fired with `--after` was no longer a cron trigger this host runs.", "Fire the trigger again once it is back in the triggers file."],
	// Issue #1309 part 4: silent on the item, which is closed (refusal-net.mjs).
	["item-closed", "Not started: after this job was last asked for, its issue or pull request was closed or merged on the forge, or can no longer be found there. Nothing was spent.", "Nothing to do if the work is done. If it is still wanted, ask again (reopen the item first if it should stay open, then add the label or write the comment once more), or re-run it from the console. What is asked for after the close starts."],
	// Issue #1358: silent on the item, where nobody asked twice (refusal-net.mjs).
	["task-already-started", "Not started: pi-dispatch itself put this label on, for a task a person made in the console, and that task's run was started already. Nothing was spent.", "Nothing to do: the task has its run. The receiver signs in on the forge as another account than the worker; with one account it drops pi-dispatch's own events, and this job is never made."],
	["task-not-started", "Not started: the issue's work record does not name this run of a task made in the console. Either the task was given up before the job came in line, when its page said that its run was not started, or the record is gone: deleted, or past the 35 days it is kept. Nothing was spent.", "Nothing to do if someone has put the automation's label on the issue since: that is the task's run. If nobody has, put it there to start it."],
	// Issue #1309 part 3: the four reasons following a pull request stops and a person takes over, which the item's card shows
	// and a queued follow-up that meets one at pickup ends with, and the two of a queued follow-up alone.
	["follow-up-cap", "Follow-ups stopped: this task used all its rounds, the follow-ups sent for it and the runs of a review trigger on its pull request together, or it was sent 20 follow-ups, the most one task ever gets. No further one starts by itself.", "Say how the task should end, on its page: a last paid round, which is not offered past those 20, a smaller change, a merge as it is or a close. A comment or a label asks for an ordinary run."],
	["follow-up-repeat", "Follow-ups stopped: the same checks failed in the same way again after a follow-up was sent for them, or the branch still does not merge into the same commit. The same failure is never sent twice.", "Read the failed checks on the pull request: the last run could not fix them. Then say how the task should end, on its page."],
	["follow-up-item-spend", "Follow-ups stopped: one more run would pass what its trigger allows to be spent on this item (run.followUp.maxItemUsd).", "Say how the task should end, on its page, or raise what one task may cost under Follow-ups on its trigger's page."],
	["follow-up-head-taken", "Follow-ups stopped: someone else pushed to the pull request's branch after the last run on it, so the work is theirs.", "Nothing to do while a person works on it. To hand it back, ask for a run with a comment or the label: what that run pushes is followed again."],
	["follow-up-off", "Not started: by the time this follow-up was picked up, its trigger or its project no longer sends follow-ups, or a person pressed Stop following. This start spent nothing and used no round.", "Nothing to do. To have it run, turn follow-ups on again on the trigger or the project."],
	["follow-up-stale", "Not started: by the time this follow-up was picked up there was nothing left for it. The pull request closed, became a draft or no longer fails in the same way, a question waits on the item, its labels no longer fit the trigger's rule, or its author may no longer write to the repository. This start spent nothing and used no round.", "Nothing to do: the next look at the pull request says where it stands now, and sends another if it is red again."],
	// ── Models and providers ────────────────────────────────────────────────────────────────────────────────────────
	["model-unknown", modelUnknownComment(null), "Check the trigger's model and provider names, or fix the overlay `models.json` that `pi-dispatch doctor` names."],
	["model-failover-no-candidate", "Stopped before starting: none of this job's reviewed models can run safely, so no container was started and nothing was spent.", "Check the trigger's run.fallbackModels, its allowed list, provider credentials, pricing and egress. The worker log names each skipped model and its fixed reason."],
	// Issue #1409: two paths, a fork's chosen level its model lacks and a job whose level is not one of pi's seven, so one
	// general sentence (the header's third kind).
	["thinking-level-unsupported", "Refused: this job asks for a thinking level its model does not support, or one that is not a pi thinking level, so no container was started and nothing was spent. Not run.", "For a fork, pick a level the chosen model has, or none. For a trigger, check `run.thinkingLevel`: it is one of off, minimal, low, medium, high, xhigh and max."],
	["auth-policy-invalid", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-policy-invalid). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	// Issue #1397: a Google AI Ultra row's two refusals, each naming its field. A policy that does not parse fails closed for
	// every job on the host, so the sentence names the policy, not a connection.
	["auth-policy-google-client", "Stopped before starting: the subscription connection policy has a Google AI Ultra row whose `client` is missing or malformed (auth-policy-google-client), so it cannot authorize any job on this host. No container was started and nothing was spent.", "Set the row's `client` to \"pi\" (pi's own Google client) or to your own Google Desktop client `{ \"id\", \"secret\" }`, as docs/subscription-auth.md says, then run `pi-dispatch auth status` on the connection owner host."],
	["auth-policy-next-terms", "Stopped before starting: the subscription connection policy lets work go on with the next login without saying that a person read the plans' terms (auth-policy-next-terms), so it cannot authorize any job on this host. No container was started and nothing was spent.", "Read the terms of the plans on that list. Where they allow it, set `acceptsNextLoginTerms: true` beside its `logins`; else take the list out of `next`."],
	["auth-policy-credit", "Stopped before starting: the subscription connection policy has a login whose included credit is not one (auth-policy-credit), so it cannot authorize any job on this host. No container was started and nothing was spent.", "Give that login's `credit` its `usd`, `renews`, `nextBilling`, a `key` no other login names and `confirmsNoPaidCredits: true`. Only a Claude or a ChatGPT login has one. Else take `credit` out."],
	["auth-policy-unpaid-terms", "Stopped before starting: the subscription connection policy has a Google AI Ultra row that does not accept Google's Unpaid Services terms (auth-policy-unpaid-terms), so it cannot authorize any job on this host. No container was started and nothing was spent.", "Read Google's Unpaid Services terms (Google may log and review the plan's prompts and responses), then set `acceptsGoogleUnpaidServicesTerms: true` on the row, or take the row out of the policy."],
	["auth-adapter-unsupported", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-adapter-unsupported). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-adapter-unapproved", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-adapter-unapproved). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-owner-host", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-owner-host). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-adapter-unavailable", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-adapter-unavailable). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-adapter-conflicting", "Stopped before starting: the staged packages contain competing reviewed Claude subscription adapters. No container was started and nothing was spent.", "Keep exactly one reviewed Claude adapter in pi-packages.json, restage with `pi-dispatch import-pi --with-packages`, and check the selected connection's root and digest before retrying."],
	["auth-capability-unsupported", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-capability-unsupported). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-endpoint-unsupported", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-endpoint-unsupported). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-model-not-offered", "Stopped before starting: the model is not one the configured subscription connection offers (auth-model-not-offered): a ChatGPT sign-in reaches only the models of its Codex catalog, and a Google AI Ultra sign-in only the plan's four models. No container was started and nothing was spent.", "Name a model the connection offers (`pi-dispatch doctor` lists them under the connection), or bind the provider to an API key instead."],
	["auth-reauth-required", "Stopped: the login this run uses was no longer accepted by its provider, or needs a person's sign-in again (auth-reauth-required). No other login and no API key took its place. A job whose login is signed out before it starts does not end: it waits, at no cost, until a person signs in.", "Sign in on the machine that has the login (the console's sign-in, or `pi-dispatch auth login <connection>`; `pi-dispatch auth status` lists them), then start the work again."],
	["auth-connection-missing", "Stopped before starting: the login this job uses is not one this host has for that provider (auth-connection-missing). No other login and no API key took its place. No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the host: its logins are the rows of its subscription connections file. Add the login there and sign it in, or let the job use one that is there."],
	["login-automation-changed", "Stopped before starting: the automation that asked for this run is gone or was changed since, and it may have chosen the login that pays for it. No other login and no API key took its place. No container was started and nothing was spent.", "Look at the automation as it is now. When it should still do this work, start it again: a new run takes the login the automation names today."],
	["login-project-unknown", "Stopped before starting: this machine does not know the project whose council this is, so it cannot tell which login pays for it. No container was started and nothing was spent.", "Put the project back in projects.json on this machine, or copy the file from the machine that has it, and ask the council again."],
	["login-pin-missing", "Stopped before starting: this run was started on a login before, and the note of which one is gone or damaged. It does not go on with another one. No container was started and nothing was spent.", "Start the work again as a new run, which chooses its login anew. After a restore of Valkey, check that the `dispatch:job-logins:*` keys came back with the queue."],
	["login-not-allowed", "Stopped before starting: the login this run would use is not one its project lets it use (login-not-allowed). No other login and no API key took its place. No container was started and nothing was spent.", "Look at both choices: the automation's login, on its Edit tab, and the project's, on its Settings. An automation can choose from the logins its project is held to and not from others. Change one of them, then start the work again."],
	["login-group-unknown", "Stopped before starting: this work is held to a group of logins that does not exist, or that is a group of another provider (login-group-unknown). No other login and no API key took its place. No container was started and nothing was spent.", "Make the group again under Connections, Subscriptions, or choose another one for the project or the automation that names it, then start the work again. In the file it is `loginGroups` in triggers.json."],
	["auth-refresh-uncertain", "Stopped: the renewal of the login this run uses was cut short, and repeating it could end the sign-in, so a person must sign in again (auth-refresh-uncertain). No other login and no API key took its place. A job whose login is in this state before it starts does not end: it waits, at no cost, until a person signs in.", "Sign in on the machine that has the login (the console's sign-in, or `pi-dispatch auth login <connection>`; `pi-dispatch auth status` lists them), then start the work again."],
	["auth-store-unavailable", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-store-unavailable). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-snapshot-too-short", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-snapshot-too-short). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-route-unbounded", REFUSAL_COMMENTS["auth-route-unbounded"], "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy. Explicit auxiliary models also require an exact finite allowlist and a positive maxCostUsd. A random pool whose candidates mix subscription and API-key billing on this host needs a positive `run.maxCostUsd` on its own trigger, or `\"none\"` there to let it spend with no cap of its own (the deployment cap alone does not count); `pi-dispatch doctor` names such a trigger."],
	["auth-venue-unsupported", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-venue-unsupported). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-adapter-disabled", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-adapter-disabled). No container was started and nothing was spent.", "This job goes without the connection's adapter, so reconnecting cannot help. Take the adapter's package off the trigger's `run.excludeExtensions`. `\"packages\": false` does not leave it out. `pi-dispatch auth status` on the connection owner host names the adapter."],
	["auth-credit-cap-required", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-credit-cap-required). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-mixed-billing", "Stopped before starting: this job's finite model routes mix a bound subscription connection with an unbound API billing route. A list whose job began on a plan ends here too, where somebody changed since what runs its models and only an API key is left for it. No container was started and nothing was spent.", "Keep a fixed model, its fallback routes and its decision roles within one billing class; a subscription fallback cannot spend an API key. A random pool may mix the two classes under a positive `run.maxCostUsd` on its trigger, or `\"none\"` there, each draw billing its own candidate's class. Explicit auxiliaryModels may authorize finite paid panel routes under a positive maxCostUsd. Where a list began on a plan, start the job again: a new job goes by the choices as they are now."],
	["auth-binding-changed", "Stopped before starting: the configured subscription connection cannot authorize this job (auth-binding-changed). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["auth-model-unverified", "Stopped before starting: this subscription connection has no verified physical model and endpoint for the requested route. No container was started and nothing was spent.", "Use a supported pinned model on the connection's direct provider endpoint and check the reviewed model list."],
	["auth-usage-unavailable", "Stopped before starting: the subscription usage and paid-overage state could not be established. No container was started and nothing was spent.", "Run `pi-dispatch auth usage` for this connection on its owner host; check authentication and the bounded usage endpoint before retrying."],
	[LOGIN_SIGN_IN_EXPIRED, FAILED_COMMENT_BY_REASON[LOGIN_SIGN_IN_EXPIRED], "Sign in to the login the run's record names, on the machine that keeps it (the console's sign-in, or `pi-dispatch auth login <connection>`). Then run the job again: Retry on its run, or the work anew. It then waits for up to seven days again, at no cost."],
	[PLAN_CREDIT_CLOSED, FAILED_COMMENT_BY_REASON[PLAN_CREDIT_CLOSED], "Look at the included credit of the login the run's record names, on the machine that keeps it: whether it is still set up, its key is there and its count is known. Then run the job again: Retry on its run goes on with the credit alone, and the work anew asks the plan first."],
	[SUBSCRIPTION_USAGE_UNREAD, FAILED_COMMENT_BY_REASON[SUBSCRIPTION_USAGE_UNREAD], "Run `pi-dispatch auth usage` for the connection on its owner host: it says what the provider answers. Then run the job again. A job that meets this again waits again, at no cost."],
	["subscription-quota", "Stopped before starting: the configured subscription connection cannot authorize this job (subscription-quota). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["subscription-extra-usage", "Stopped before starting: the configured subscription connection cannot authorize this job (subscription-extra-usage). No container was started and nothing was spent.", "Run `pi-dispatch auth status` on the connection owner host, check its adapter, quota and finite model policy, then reconnect or authorize one ordinary trial when appropriate."],
	["subscription-stale-binding", "Stopped before starting: this subscription admission used an obsolete connection owner or credential generation. No container was started and nothing was spent.", "Reload connection status on its owner host and retry through the current reviewed binding; do not copy an old credential snapshot."],
	["subscription-observation-required", "Stopped before starting: a measured provider throttle invalidated this subscription connection's cached quota and paid-overage observations. No new container was started and nothing was spent on this admission.", "Refresh usage on the connection's owning host before retrying. A provider throttle alone does not prove that the subscription plan is exhausted."],
	["provider-unconfigured", "Refused: this deployment has no usable credential for the job's AI provider, so no container was started and nothing was spent. Not run.", "Run `pi-dispatch doctor` on the worker: it names the variable to set. A trigger that names the provider's API-key variable in `run.secrets` uses that value instead of the host's, and its resolver must return one."],
	// ── The job image ───────────────────────────────────────────────────────────────────────────────────────────────
	["job-image-missing", "Refused: the job image this job runs is not present on the worker host, so no container was started and nothing was spent. Not run.", "Pull or build the image on the worker, or set the trigger's `run.image` to one that is there."],
	["job-image-forge-unsupported", "Refused: the job image does not support this job's forge (it ships no client for it). Not run.", "Set the trigger's `run.image` to an image that declares this forge."],
	["job-image-replicas-unsupported", imageRefusal("replica support", "its baked guardrails would name the wrong branch"), REBUILD],
	["job-image-commands-unsupported", imageRefusal("command support", "its runner would not dispatch `run.command`"), REBUILD],
	["job-image-command-source-unsupported", imageRefusal("command sources", "its runner would not check that the command writing this roadmap is the deployment's own"), REBUILD],
	["job-image-exclude-tools-unsupported", imageRefusal("exclude-tools support", "its runner would ignore `run.excludeTools`"), REBUILD],
	["job-image-model-policy-unsupported", imageRefusal("allowed-model support", "its runner cannot hold this job to the models it may use"), REBUILD],
	["job-image-model-failover-unsupported", imageRefusal("model-failover support", "its runner cannot report the signed provider failure and replay-safety evidence this job needs"), REBUILD],
	// Issue #1397: the row asks `googleAiUltraAuth`, `subscriptionLease` and `credentialRefresh` too of a job on a bound
	// Google AI Ultra plan, so its words name the connection's needs and the next step names the tokens.
	["job-image-subscription-auth-unsupported", imageRefusal("the subscription authentication this job's connection needs", "it cannot verify the admitted access snapshot, community adapter or final request cost, or carry the connection's token"), `${REBUILD} A job on a Google AI Ultra connection needs \`googleAiUltraAuth\`, \`subscriptionLease\` and \`credentialRefresh\` beside \`subscriptionAuth\`.`],
	["job-image-cost-cap-unsupported", imageRefusal("cost-cap support", "its runner would ignore the per-job dollar cap"), REBUILD],
	["job-image-subscription-allowance-unsupported", imageRefusal("the subscription allowance", "its runner would ignore the trigger's `run.maxSubscriptionUsd`"), REBUILD],
	["job-image-any-uid-unsupported", imageRefusal("`anyUid`", "it cannot run as this worker's own uid, which this host's container runtime requires"), REBUILD],
	["job-image-mcp-unsupported", imageRefusal("MCP support", "its runner would not connect the servers `run.mcp` names"), REBUILD],
	["job-image-mcp-sign-in-unsupported", imageRefusal("MCP servers a host signs in to", "its runner could not use the access token this job would be handed, or the one that replaces it"), REBUILD],
	["job-image-model-relay-unsupported", imageRefusal("the model relay", "its runner would send this job's token to the provider, which knows nothing of it"), REBUILD],
	["job-image-forge-mcp-unsupported", imageRefusal("the forge's own MCP server", "it does not carry the server `run.mcp` names as `forge`"), REBUILD],
	["job-image-await-input-unsupported", imageRefusal("support for stopping to wait for an answer", "its runner would ignore `run.awaitInput`"), REBUILD],
	["job-image-progress-unsupported", imageRefusal("support for reporting progress", "its runner would ignore `run.progress`"), REBUILD],
	["job-image-notes-unsupported", imageRefusal("support for proposing notes", "its runner would ignore `run.proposeNotes`"), REBUILD],
	["job-image-view-propose-unsupported", imageRefusal("support for proposing a project's view", "its runner would ignore `run.proposeViews`"), REBUILD],
	["job-image-recover-unsupported", imageRefusal("support for continuing a lost run", "its runner would ignore `run.recover`"), REBUILD],
	["job-image-secret-files-unsupported", imageRefusal("secret files", "it cannot verify their owner, permissions and paths"), REBUILD],
	["job-image-main-check-unsupported", imageRefusal("a test of main", "its runner could not say whether the test passed"), REBUILD],
	["job-image-steer-unsupported", imageRefusal("support for receiving messages while it runs", "its runner would ignore `run.steer`"), REBUILD],
	["job-image-run-thinking-level-unsupported", imageRefusal("support for a trigger's thinking level", "its runner would run the job at pi's default level instead of `run.thinkingLevel`"), REBUILD],
	["job-image-sandbox-layout-unsupported", imageRefusal("support for a venue that copies the job's files into its sandbox", "its runner would not find them"), REBUILD],
	["job-image-observable-runner-unsupported", imageRefusal("support for a venue whose sandbox must observe the runner", "the job could reach neither its model nor anything else"), REBUILD],
	// ── The venue and the host ──────────────────────────────────────────────────────────────────────────────────────
	["backend-unblessed", "Refused: the trigger asks for a venue this deployment does not bless (`PI_BACKENDS`). Not run.", "Add the venue to `PI_BACKENDS` on the worker, or change the trigger's `run.backend`."],
	["host-requirement-unmet", "Refused: the trigger's jobs run only on a machine that holds the labels in its `run.requires`, and the machine that took this one does not. Not run.", "Give a machine the label, start one that holds it, or change the trigger's `run.requires`. A job that was already in line when the label was set went to a machine without it: run it again, and it goes to one that holds it. An `arch:` label is the machine's own: its container runtime says it."],
	// Issue #1320: two paths, an agent the worker has no row for and one whose row falls short, so one general sentence.
	["agent-guarantee-missing", "Refused: the agent this job was to run with can't do something the job needs, or is not one this worker has. Nothing was spent, and no other agent took its place. Not run.", "Where its run names what is missing, take that out of the automation. Or run it with pi, which can do all of it."],
	// Issue #1778: the switch, and what a worker without the parts for another agent says.
	["agent-not-allowed", "Refused: this job's model is set to an agent this worker runs no jobs with, or its automation is held to pi and its pool gives pi no share. Nothing was spent. pi did not take it over, since it would draw from another limit. Not run.", "Let pi run those models again: on Models, or by taking the provider out of `modelAgents`, and out of the pool's `agents` where the pool names the agent. For one automation alone, give it `run.agent: \"pi\"`."],
	// Issue #1778: how an agent other than pi ends whose tool was refused: it reports success, and its word is not taken.
	["agent-tool-refused", TERMINAL_COMMENTS["agent-tool-refused"], "See on the run which tool it was. Allow it in the automation where the work needs it (`run.excludeTools`), or run it with pi, which goes on without a tool it does not have."],
	// Issue #1843: what has to hold on a machine before a job starts with an agent that is not pi (agent-runtime.mjs), and how such a run stops.
	["agent-venue-unsupported", "Refused: the model of this job is set to run with an agent that runs in Docker or Podman, with this machine's own job image, and this job was to run in another way. Nothing was spent, and pi did not take it over. Not run.", "Take `run.backend` or `run.image` out of the automation, or run its model with pi."],
	["agent-address-blocked", "Refused: the model of this job is set to run with an agent whose program needs three addresses of its maker, and a blocklist of this deployment or of the job's project closes one of them. Nothing was spent, and pi did not take it over. Not run.", "Take `oauth2.googleapis.com`, `daily-cloudcode-pa.googleapis.com` and `www.googleapis.com` off the blocklist, on Fleet > Network or on the project's page. Or run its model with pi."],
	["agent-trial-failed", "Refused: the agent this job was to run with did not do in its trial what pi-dispatch asks of it, on the machine that took the job. Nothing was spent, and pi did not take it over. Not run.", "Run `pi-dispatch agent try antigravity` on that machine: it says what was not as it should be. An older job image can't be tried: rebuild it from this release. Until then, run the model with pi."],
	["agent-signed-out", TERMINAL_COMMENTS["agent-signed-out"], "In the console, open Connections, Subscriptions and press Sign in for that machine. Or run `pi-dispatch agent sign-in antigravity` on it. Then run the job again, or run its model with pi."],
	["agent-did-nothing", TERMINAL_COMMENTS["agent-did-nothing"], "Read what it said on the run's page. Say in the task what has to be done, or run it with pi, which may end with an answer alone."],
	["agent-stopped", TERMINAL_COMMENTS["agent-stopped"], "Look at the last lines of the run. If you see nothing wrong there, run it again, or run it with pi. If it keeps happening, report it: a newer version of the agent may work in another way."],
	["agent-tools-lost", TERMINAL_COMMENTS["agent-tools-lost"], "Look at what is changed, then run it again. If it keeps happening, run it with pi."],
	["agent-model-unknown", TERMINAL_COMMENTS["agent-model-unknown"], "Choose another model on the automation or on Models, or run this one with pi."],
	["backend-floor-unobserved", "Refused: this deployment's `PI_BACKEND_FLOOR` requires a guarantee this host is not observed to provide right now, so the job was not run. Not run.", "Run `pi-dispatch doctor` on the worker to see which observation failed, then fix the runtime or lower the floor."],
	["venue-local-folders-unsupported", "Refused: this job runs against a folder on this machine, and its venue copies a job's files instead of editing a folder in place. Not run.", "Run it on a venue that mounts folders (local or podman) with the trigger's `run.backend`."],
	["job-user-unmappable", "Refused: the worker host's container runtime cannot give this job a non-root user that can read and write its own files, or answered in a form the worker cannot read, so the job had no user it could safely run as. Not run.", "Run `pi-dispatch doctor` on the worker: it names the cause (for example a rootless daemon, userns-remap, a worker running as root, a worker whose primary group is root or the Docker socket's, or a runtime answer it cannot read)."],
	["podman-conf-widens-job", "Refused: the worker host's Podman configuration (rootful Podman's, the podman venue's files, or its running rootless network) lets a job's container reach more than the venue allows, or could not be read in full. Not run.", "Run `pi-dispatch doctor` on the worker: it names the file and key to change, or the network to restart."],
	["podman-service-restart-hold-expired", FAILED_COMMENT_BY_REASON["podman-service-restart-hold-expired"], "Restart rootful Podman's service while no local job runs, then run the job again."],
	["netns-keeper-not-holding", FAILED_COMMENT_BY_REASON["netns-keeper-not-holding"], "Run `pi-dispatch doctor` on the worker for the exact fix, then run the job again."],
	["netns-keeper-crash-loop", FAILED_COMMENT_BY_REASON["netns-keeper-crash-loop"], "Read the keeper's log (`journalctl --user -u pi-dispatch-netns-keeper.service`) and run `pi-dispatch doctor`."],
	["egress-proxy-missing", "Refused: this deployment runs jobs behind an egress policy, and its allowlist proxy is not on this host, so the job could not have reached its provider. Not run.", "Press Start the egress proxy on the host's page in the console, run `pi-dispatch up` from the deployment folder, or start it as `docs/podman.md` says for the podman venue. Or turn the host's egress policy off on that page."],
	["egress-proxy-stopped", "Refused: this deployment runs jobs behind an egress policy, and its allowlist proxy is not running, so the job could not have reached its provider. Not run.", "Press Start the egress proxy on the host's page in the console, run `pi-dispatch up` from the deployment folder, or start it as `docs/podman.md` says for the podman venue. Or turn the host's egress policy off on that page."],
	["container-never-started", "Failed: the container runtime never handed control to the job (it could not create or start the container, or a check before it could not run), so nothing was spent. The job was retried and did not start.", "Run `pi-dispatch doctor` on the worker and check the container runtime, then run the job again."],
	["container-detached", "Failed: the job's container outlived the command that started it (a lost connection to the runtime), so the worker could not see how it ended. The job was retried.", "Check the worker's connection to its container runtime, and stop any job container left running."],
	["container-infra-exit", "Failed: the job's container ended with the runner's infrastructure exit (an AI provider error or rate limit, a lost network, or a crash inside the container), so the worker counted it as an infrastructure fault and retried it while attempts were left. Partial work may exist.", "Read the `exit` line in the job log for what the runner met, then run the job again if every attempt was used."],
	[SUBSCRIPTION_LIMIT_AFTER_TOOLS, FAILED_COMMENT_BY_REASON[SUBSCRIPTION_LIMIT_AFTER_TOOLS], "Look at what the job left (its branch, its pull request, its comments), then run it again when the subscription's limit has reset. With `run.recover` on its trigger, such a job goes on from its last checkpoint instead."],
	[PLAN_CREDIT_AFTER_TOOLS, FAILED_COMMENT_BY_REASON[PLAN_CREDIT_AFTER_TOOLS], "Look at what the job left (its branch, its pull request, its comments), and at the job log for why it failed, then run it again. With `run.recover` on its trigger, such a job goes on from its last checkpoint instead, still on the credit."],
	["container-exit-unknown", "Failed: the job's container ended with an exit code the runner never uses (for example a container stopped from outside the worker), so the worker could not tell what happened and retried it while attempts were left. Partial work may exist.", "Read the job log for how the container ended: a job image older or newer than the worker, or a container stopped from outside the worker, can cause this."],
	["worker-error", "Failed: the worker met an error it has no reason for (a forge or Valkey call that failed, or a fault in the worker itself). The record keeps none of the error's own words, which can name an API path or a repository.", "Read the worker log's `job_failed` line for this job, then run the job again."],
	["config-refused", REFUSAL_COMMENTS["config-refused"], "Run `pi-dispatch doctor` on the worker: it names the setting or file to fix."],
	["settings-overlay-invalid", "Refused: the deployment's settings file (the overlay `/dispatch set` writes) is present but invalid, so every job is refused rather than run on settings nobody chose. Not run.", "Fix the key `pi-dispatch doctor` names, or delete the settings file to start from an empty overlay."],
	// ── The OpenShell venues ────────────────────────────────────────────────────────────────────────────────────────
	["openshell-gateway-not-local", OPENSHELL_REFUSALS["openshell-gateway-not-local"], "Run the OpenShell gateway on this host, or run the job on another venue."],
	["openshell-global-policy", OPENSHELL_REFUSALS["openshell-global-policy"], "Remove the gateway-wide policy from the OpenShell gateway, or run the job on another venue."],
	["openshell-landlock-missing", OPENSHELL_REFUSALS["openshell-landlock-missing"], "Run OpenShell jobs on a host whose kernel offers Landlock, or run the job on another venue."],
	["openshell-recover-unsupported", OPENSHELL_REFUSALS["openshell-recover-unsupported"], "Run the job on another venue, or drop `run.recover` from the trigger."],
	["openshell-credential-reads-value", OPENSHELL_REFUSALS["openshell-credential-reads-value"], "Run the job on another venue, or with a provider whose key is sent as it is."],
	["openshell-gateway-untested", OPENSHELL_REFUSALS["openshell-gateway-untested"], "Run the OpenShell release this pi-dispatch release names (`pi-dispatch doctor` says which)."],
	["openshell-egress-untranslatable", OPENSHELL_REFUSALS["openshell-egress-untranslatable"], "Change the egress allowlist entry `pi-dispatch doctor` names, or run the job on another venue."],
	["openshell-bind-mounts-disabled", OPENSHELL_REFUSALS["openshell-bind-mounts-disabled"], "Allow driver config and bind mounts in the gateway's `gateway.toml`, turn resource admission off, and restart the gateway."],
	["openshell-ptrace-scope-unprotected", OPENSHELL_REFUSALS["openshell-ptrace-scope-unprotected"], "Set `kernel.yama.ptrace_scope` to 1 on the worker host."],
	["openshell-ptrace-scope-too-strict", OPENSHELL_REFUSALS["openshell-ptrace-scope-too-strict"], "Set `kernel.yama.ptrace_scope` to exactly 1 on the worker host."],
	["openshell-bind-sandbox-lingering", OPENSHELL_REFUSALS["openshell-bind-sandbox-lingering"], "Check the sandbox on the OpenShell gateway and remove it, then check the folder's files before running the job again."],
	["openshell-bundle-endpoint-not-allowed", OPENSHELL_REFUSALS["openshell-bundle-endpoint-not-allowed"], "Add the host to `egress-allowlist.conf` as itself, or remove it from the bundle's endpoints."],
	["openshell-bundle-endpoint-shared", OPENSHELL_REFUSALS["openshell-bundle-endpoint-shared"], "Remove that host from the bundle's endpoints."],
	["openshell-bundle-endpoint-unknown", OPENSHELL_REFUSALS["openshell-bundle-endpoint-unknown"], "Fix the name in the bundle's endpoints, or add the variable in the secrets manager."],
	["openshell-bundle-name-taken", OPENSHELL_REFUSALS["openshell-bundle-name-taken"], "Rename the variable in the secrets manager."],
	["openshell-bundle-unpassable", OPENSHELL_REFUSALS["openshell-bundle-unpassable"], "Run the project on another venue, or change the bundle's endpoints."],
	["openshell-bundle-image-too-old", OPENSHELL_REFUSALS["openshell-bundle-image-too-old"], "Rebuild the job image from a release that declares `bundleEnvFile`."],
	// ── The repository or folder ────────────────────────────────────────────────────────────────────────────────────
	["unprotected-branch", REFUSAL_COMMENTS["unprotected-branch"], "Protect the repository's default branch, then run the job again."],
	["branch-protection-unreadable", REFUSAL_COMMENTS["branch-protection-unreadable"], "Check that the deployment's GitHub token can read this repository's contents, then run the job again."],
	["sha-gone", "Refused: the commit this job was resolved to is no longer on the forge (the default branch moved past it), so it could not be fetched. Not run.", "Run the job again: it resolves the default branch afresh."],
	["local-folder-is-sandbox", "Refused: this folder is a kept sandbox workspace for a person, so it cannot become an agent job workspace. Not run.", "Choose the original repository outside the sandbox retention directory."],
	["resident-folder", "Refused: this folder is, contains or lies inside a resident's folder or exchange directory, which only that resident may use. Not run.", "Run the job on a folder outside every resident's folder and exchange directories, or change the resident's entry in the triggers file."],
	["local-folder-changed", "The local folder changed identity before preparation. Nothing was spent.", "Check the folder and its links, then submit a new event."],
	["local-event-invalid", "The queued local event metadata does not match its reviewed command. Nothing was spent.", "Check that every producer and worker runs the same release."],
	["local-event-unavailable", "This worker has no local event admission service. Nothing was spent.", "Upgrade and restart the named worker."],
	["local-event-wrong-worker", "This local job belongs to another named worker. Nothing was spent.", "Route the trigger to its declared run.worker."],
	["local-event-trigger-changed", "The local event trigger was removed or changed while its command waited. Nothing was spent.", "Review the current trigger; a new matching event uses its new definition."],
	["local-event-config-invalid", "The current triggers file is invalid. Nothing was spent.", "Fix triggers.json and send a new matching event."],
	["local-event-superseded", "This local command generation no longer owns its trigger signal. Nothing was spent.", "Inspect the current signal on the trigger page."],
	["local-folder-not-a-repo", "Refused: this job's folder is not a git repository (it has no `.git` at its root). Not run.", "Run `git init` in the folder and commit once, or point the job at a repository."],
	["local-folder-no-commit", "Refused: this job's folder is a git repository with no commit yet. Not run.", "Commit once in the folder, then run the job again."],
	["local-folder-unreadable-repo", "Refused: git could not read this job's repository (its HEAD, a ref or an object could not be resolved). Not run.", "Run `git status` in the folder to see what is wrong, and repair the repository. A job reads what the folder holds and fetches nothing for it: in a partial clone that never took its `.pi/`, run `git sparse-checkout add .pi` there first."],
	["repository-altered", "Refused: this job's repository holds something else than its commit says. Not run.", "Run `git fsck` in the repository to see which object it is, and take the repository anew from its remote."],
	["local-folder-escaped", "Refused: this job's folder is named inside a run root or a cron trigger's folder, but it now resolves outside it through a link, so it was not mounted. Not run.", "List the real folder as a run root or as the trigger's `run.folder`, or remove the link."],
	["local-folder-holds-envelope", "Refused: this job's folder is the budget envelope's folder or a folder above it, so a job there could edit the envelope. Not run.", "Keep the envelope file outside every job's folder."],
	["local-folder-holds-subscription-auth", "Refused: this job's folder contains the private subscription credential store, so mounting it would expose refresh credentials. Not run.", "Keep the subscription credential store outside every local job's folder."],
	["local-folder-holds-mcp-sign-ins", "Refused: this job's folder contains this host's private sign-ins to MCP servers, so mounting it would expose them. Not run.", "Keep the folder that holds them outside every local job's folder."],
	["local-folder-holds-model-keys", "Refused: this job's folder contains the folder this host's model relay reads its jobs' keys from, so mounting it would expose them. Not run.", "Keep the deployment folder outside every local job's folder, or turn the model relay off on this host (PI_MODEL_RELAY=off)."],
	["local-folder-holds-scripts", "Refused: this job's folder is, holds or lies in a folder this host runs its own scripts from, so what the job writes could be run there later. Not run.", "Keep every folder `PI_SCRIPT_ROOTS` names outside every job's folder."],
	["local-folder-project-changed", REFUSAL_COMMENTS["local-folder-project-changed"], "Check the links inside the run root, and list the folder under the project it really belongs to."],
	["pi-too-many-files", "Refused: the repository's `.pi/` holds more files than a job may carry, in all or in one skill. Not run.", "Remove files from `.pi/` on the default branch, then run the job again."],
	["pi-file-too-large", "Refused: the repository's `.pi/` holds a file larger than a job may carry. Not run.", "Move the large file out of `.pi/` on the default branch, then run the job again."],
	["pi-too-large", "Refused: the repository's `.pi/` holds more bytes in all than a job may carry. Not run.", "Trim `.pi/` on the default branch, then run the job again."],
	["pi-path-collision", "Refused: the repository's `.pi/` holds two paths that differ only in letter case, which a host that ignores case would write as one. Not run.", "Rename one of the two paths in `.pi/` on the default branch."],
	["package-canary-invalid", "Refused: this canary does not name one package at one exact version. No container started and nothing was spent.", "Start the canary again from the Updates page."],
	["package-canary-packages-off", "Refused: this trigger sets `run.packages: false`, so it has no staged copy for a candidate to replace, and the run would say nothing about the jobs this package goes into. Nothing was spent.", "Run the canary as a trigger that loads staged packages."],
	["package-canary-excluded", "Refused: this trigger leaves this package out in `run.excludeExtensions`, so the run would say nothing about the jobs this package goes into. Nothing was spent.", "Run the canary as a trigger that loads this package."],
	["package-canary-resume", "Refused: this trigger resumes its transcript, so its next run would continue the candidate's work, and a canary is for one job. Nothing was spent.", "Run the canary as a trigger that does not resume."],
	["package-canary-not-staged", "Refused: this package is not staged on the host that took the canary, so there is nothing for the candidate to replace. Nothing was spent.", "Stage the package on that host, or run the canary as a trigger served where it is staged."],
	["package-canary-adapter", "Refused: this package is a reviewed subscription adapter, whose identity depends on its exact tree. Nothing was spent.", "Update an adapter with a reviewed pi-dispatch release."],
	["package-canary-version-missing", "Refused: the registry has no such version of this package. Nothing was spent.", "Check the version on the Updates page, and look again."],
	["package-canary-refused", "Refused: the candidate installed, but failed staging's checks: it is not a pi package, its manifest leaves its own folder, or a dependency is not inside it. No container started and nothing was spent.", "Run `pi-dispatch import-pi --with-packages` with that version on a test overlay to read the reason."],
	["skills-dir-missing", REFUSAL_COMMENTS["skills-dir-missing"], "Create the directory on the worker host, or fix the trigger's `run.skillsDir`."],
	["skills-dir-empty", "Refused: the trigger's `run.skillsDir` holds no skill directory, so the job would have run without the skills its flow was written against. Not run.", "Put the skills in the directory, or fix the trigger's `run.skillsDir`."],
	["skills-dir-too-large", "Refused: the trigger's `run.skillsDir` holds more skill directories or more bytes than one trigger may inject. Not run.", "Split the skills across triggers, or remove the ones this trigger does not need."],
	["skills-dir-too-many-files", "Refused: the trigger's `run.skillsDir` holds more files than one trigger may inject. Not run.", "Remove files from the skills, or split them across triggers."],
	["skills-dir-too-deep", "Refused: the trigger's `run.skillsDir` nests folders deeper than one trigger may inject. Not run.", "Flatten the skills' folders."],
	["skills-dir-unreadable", "Refused: the worker could not read the trigger's `run.skillsDir` (a file or folder in it is unreadable). Not run.", "Fix the permissions of the skills directory on the worker host."],
	// ── Sessions and secrets ────────────────────────────────────────────────────────────────────────────────────────
	["sessions-dir-unset", REFUSAL_COMMENTS["sessions-dir-unset"], "Set `PI_SESSIONS_DIR` on the worker, or drop `run.resume` from the trigger."],
	["secret-profile-unknown", REFUSAL_COMMENTS["secret-profile-unknown"], "Run `pi-dispatch doctor` on the worker to see which profiles it has, then declare the profile or fix its name."],
	["secret-profile-ambiguous", REFUSAL_COMMENTS["secret-profile-ambiguous"], "Remove the profile from either the environment or the settings overlay."],
	["secret-name-reserved", "Refused: a secret this job would receive (from `run.secrets` or its project's bundle) uses a name this deployment already uses for the job's own credentials or configuration, so one of the two values would be silently ignored. Not run.", "Rename the variable in the triggers file or in the secrets manager (the worker log names it). Of the provider's own variables only its API-key variable may be bound, in `run.secrets`, as the job's key, and not on a provider bound to a subscription here."],
	["secret-file-name-conflict", REFUSAL_COMMENTS["secret-file-name-conflict"], "Give each file secret a distinct name, ignoring case."],
	["secret-files-placement-unsafe", REFUSAL_COMMENTS["secret-files-placement-unsafe"], "Move PI_JOBS_DIR or narrow the local folder, skills source or global overlay; neither may contain the other, including through aliases."],
	["secret-file-name-invalid", REFUSAL_COMMENTS["secret-file-name-invalid"], "Use a portable environment name of at most 128 characters, excluding reserved device names."],
	["secret-file-endpoint-conflict", REFUSAL_COMMENTS["secret-file-endpoint-conflict"], "Use distinct names for file secrets and endpoint credentials."],
	["secret-files-unusable", TERMINAL_COMMENTS["secret-files-unusable"], "Check the job mounts, ownership and permissions, then rebuild the image if needed."],
	["secret-unresolved", "Refused: a secret resolver (for `run.secrets` or for the project's bundle) refused, printed nothing, or printed something unusable, so the job would have started without that secret. Not run.", "Run the resolver by hand on the worker against its reference to see why."],
	["secret-resolver-unreachable", "Failed: a secret resolver could not answer (it could not reach its manager, timed out, or exited in a way it does not use for a refusal), so the job was retried and did not start.", "Check that the secrets manager is reachable from the worker, then run the job again."],
	["secret-bundle-profile-unknown", BUNDLE_COMMENTS["secret-bundle-profile-unknown"], "Declare the bundle profile on the worker, or fix its name in the triggers file's `secretBundles`."],
	["secret-bundle-profile-ambiguous", BUNDLE_COMMENTS["secret-bundle-profile-ambiguous"], "Remove the bundle profile from either the environment or the settings overlay."],
	["secret-bundle-resume", BUNDLE_COMMENTS["secret-bundle-resume"], "Set `\"secretBundle\": false` on the trigger, or drop `run.resume`."],
	["secret-bundle-trigger-changed", BUNDLE_COMMENTS["secret-bundle-trigger-changed"], "Run the job again from the current trigger."],
	// ── MCP servers ─────────────────────────────────────────────────────────────────────────────────────────────────
	["mcp-list-invalid", mcpRefusalComment("mcp-list-invalid", null), "Run every service of the deployment at the same release, then run the job again."],
	["mcp-config-invalid", "Refused: the list of MCP servers could not be used: the overlay `mcp.json` before the job started, or the list the worker wrote for the job inside its container. Not run.", "Fix the overlay `mcp.json` (`pi-dispatch doctor` checks it), and run a worker and a job image of the same release."],
	["mcp-server-unknown", mcpRefusalComment("mcp-server-unknown", null), "Declare the server in the overlay `mcp.json`, or fix the name in `run.mcp`."],
	["mcp-secret-unmapped", mcpRefusalComment("mcp-secret-unmapped", null), "Pass the credential the server needs in the trigger's `run.secrets`."],
	["mcp-secret-reserved", mcpRefusalComment("mcp-secret-reserved", null), "Give the server a variable of its own, not one the job keeps."],
	["mcp-excluded", mcpRefusalComment("mcp-excluded", null), "Remove the server from `run.mcp`, or keep a tool that reaches it out of `run.excludeTools`."],
	["mcp-egress-unreachable", mcpRefusalComment("mcp-egress-unreachable", null), "Add the server's host to the egress allowlist, or drop the server from `run.mcp`."],
	["mcp-package-runner", mcpRefusalComment("mcp-package-runner", null), "Allow the package registry in the egress allowlist, or install the server in the job image."],
	// Issue #1264: servers a host signs in to.
	["mcp-sign-in-needed", mcpRefusalComment("mcp-sign-in-needed", null), "Sign in to the server on Connections, or run `pi-dispatch mcp login <server>` on the host that keeps it."],
	["mcp-sign-in-ended", mcpRefusalComment("mcp-sign-in-ended", null), "Sign in to the server again on Connections, or run `pi-dispatch mcp login <server>` on the host that keeps it."],
	["mcp-sign-in-changed", mcpRefusalComment("mcp-sign-in-changed", null), "Check the server's entry in the overlay `mcp.json`, then sign in to it again on Connections."],
	["mcp-sign-in-unconfirmed", mcpRefusalComment("mcp-sign-in-unconfirmed", null), "Run the job again once the vendor answers. If it stays this way, sign in to the server again on Connections."],
	["mcp-sign-in-other-host", mcpRefusalComment("mcp-sign-in-other-host", null), "Name this host in the server's `signIn` in `mcp.json` and sign in there, or let the automation run on the host that keeps the sign-in."],
	["mcp-sign-in-split", mcpRefusalComment("mcp-sign-in-split", null), "Keep the sign-ins of the servers one automation uses on one host: change `signIn.host` in `mcp.json`, and sign in there."],
	["mcp-sign-in-venue", mcpRefusalComment("mcp-sign-in-venue", null), "Run the automation in the `local` or `podman` venue, or drop the server from `run.mcp`."],
	["mcp-unavailable", TERMINAL_COMMENTS["mcp-unavailable"], "Check that the server starts and accepts the job's credentials (the job log names it on the `exit` line). For a server you sign in to on Connections, sign in again: its vendor may have ended the access."],
	["mcp-config-mismatch", TERMINAL_COMMENTS["mcp-config-mismatch"], "Run a worker and a job image of the same release."],
	["mcp-secret-missing", TERMINAL_COMMENTS["mcp-secret-missing"], "Check the secrets the trigger passes in `run.secrets`."],
	["mcp-command-missing", TERMINAL_COMMENTS["mcp-command-missing"], "Install the server's program in the job image or the overlay."],
	["mcp-shadowed", TERMINAL_COMMENTS["mcp-shadowed"], "Remove the extension that registers the server's tools, or the trigger's MCP servers."],
	// ── Answers, progress and steering ──────────────────────────────────────────────────────────────────────────────
	["await-input-shadowed", TERMINAL_COMMENTS["await-input-shadowed"], "Remove the extension that registers the wait tool, or the trigger's `run.awaitInput`."],
	["await-input-without-session", TERMINAL_COMMENTS["await-input-without-session"], "Run a worker and a job image of the same release."],
	["report-progress-shadowed", TERMINAL_COMMENTS["report-progress-shadowed"], "Remove the extension that registers the progress tool, or the trigger's `run.progress`."],
	["note-propose-shadowed", TERMINAL_COMMENTS["note-propose-shadowed"], "Remove the extension that registers `note_propose`, or the trigger's `run.proposeNotes`."],
	["exclude-tool-not-loaded", TERMINAL_COMMENTS["exclude-tool-not-loaded"], "Fix the name in `run.excludeExtensionTools`, stage the package that brings the tool on this host, or if the extension registers the tool after it loads, exclude that extension in `run.excludeExtensions`. If only a repository registers the tool, take the name off the key, since a job on every repository stops the same way."],
	["steer-inbox-missing", TERMINAL_COMMENTS["steer-inbox-missing"], "Run a worker and a job image of the same release."],
	["steer-no-exit-key", TERMINAL_COMMENTS["steer-no-exit-key"], "Run a worker and a job image of the same release."],
	// ── Durable runs ────────────────────────────────────────────────────────────────────────────────────────────────
	["recover-store-unset", RECOVERY_COMMENTS["recover-store-unset"], "Set `PI_CHECKPOINTS_DIR` or `PI_SESSIONS_DIR` on the worker, or drop `run.recover` from the trigger."],
	["recovery-enqueued", "Failed, continuing: this attempt was lost to an infrastructure fault, and the run continues from its last checkpoint in a recovery job.", "Nothing to do yet. Follow the recovery job's own run."],
	["recovery-host-lost", RECOVERY_HOST_LOST_COMMENT, "Check the worker that held the checkpoint, then run the job again."],
	["recovery-cap", RECOVERY_COMMENTS["recovery-cap"], "Read the worker log for why each attempt was lost, then run the job again."],
	["recovery-checkpoint-absent", RECOVERY_COMMENTS["recovery-checkpoint-absent"], "Read the worker log for why the checkpoint could not be used, then run the job again."],
	["recovery-superseded", "Not run: the run this recovery would continue had already reached its final outcome, so there was nothing left to continue.", "Nothing to fix."],
	["recovery-unsafe-extensions", RECOVERY_COMMENTS["recovery-unsafe-extensions"], "Run the job again from the start. A repository with `.pi/extensions/` is never recovered."],
	["recovery-failed", RECOVERY_COMMENTS["recovery-failed"], "Read the worker log for why the continuation was lost, then run the job again."],
];

const entry = (anchor, sentence, next) => Object.freeze({ sentence, next, anchor });
/**
 * A frozen token table from rows. A token twice is a load-time error, not a silent override: `Object.fromEntries` keeps
 * the LAST row, so a second row added for a token (a copy-paste, a merge) would quietly replace the first one's text.
 */
function tableOf(rows, anchorOf) {
	const out = {};
	for (const [token, sentence, next] of rows) {
		if (Object.hasOwn(out, token)) throw new Error(`reason-catalog: the token ${token} has two rows`);
		out[token] = entry(anchorOf(token), sentence, next);
	}
	return Object.freeze(out);
}

/** token -> `{ sentence, next, anchor }`, every reason the run record's `reason` can carry (INT-RUN-HISTORY-FILE-CONTRACT). */
export const REASONS = tableOf(ROWS, (token) => `${REASONS_DOC}#${token}`);

/**
 * The `why` variants: a record whose `why` says which of a reason's comments was posted gets that comment as its
 * sentence. Only where the comment table is keyed by it; every other `why` keeps the reason's own sentence.
 */
export const WHY_VARIANTS = Object.freeze({
	"model-unknown": (why) => (typeof why === "string" && why.startsWith("overlay-") ? modelUnknownComment(why) : null),
	"model-not-allowed": (why) => (why === "fallback-unlisted" ? MODEL_NOT_ALLOWED_COMMENTS["fallback-unlisted"] : null),
});

// ── The nested reasons ──────────────────────────────────────────────────────────────────────────────────────────────

const SESSION_ANCHOR = `${REASONS_DOC}#session-reasons`;
const RESUME_NEXT = "Nothing to fix: the job ran from the start. See the session docs if you expected it to continue.";

/** The record's `session.reason` (run-history.mjs `SESSION_REASONS`): why a job resumed, or ran from the start. */
export const SESSION_REASON_TEXT = tableOf(
	[
		["resumed", "The job continued the conversation saved for its key.", "Nothing to do."],
		["absent", "No saved conversation: the first run for this key, or the previous one saved nothing, so the job ran from the start.", "Nothing to do."],
		["expired", "The saved conversation was older than the session time to live, so the job ran from the start.", "Raise `PI_SESSIONS_TTL_DAYS` if conversations should last longer."],
		["conversation-too-old", "The conversation began longer ago than the session's maximum age, so the job ran from the start.", "Raise `PI_SESSION_MAX_AGE_DAYS` if conversations should run longer."],
		["resume-chain-too-long", "This conversation had been continued as many times in a row as allowed, so the job ran from the start.", "Raise `PI_SESSION_MAX_RESUME_CHAIN` if longer chains are wanted."],
		["context-too-full", "The saved conversation already filled too much of its model's context window, so the job ran from the start.", "Raise `PI_SESSION_MAX_CONTEXT_PCT`, or use a model with a larger window."],
		["compaction-summary-empty", "The saved conversation holds a compaction with an empty summary, so continuing it would silently lose earlier turns. The job ran from the start.", "Check the token or cost cap that cut the summary call short."],
		["too-large", "The saved conversation was larger than the session size cap, so the job ran from the start.", "Raise `PI_SESSION_MAX_BYTES` if larger conversations are wanted."],
		["unparseable", "The saved conversation is not a pi session file, so the job ran from the start. It is rejected again on every run until it is replaced or expires.", "Remove the key's transcript from the session store, or wait for the next completed run to replace it."],
		["not-a-regular-file", "The saved conversation is not a regular file (a link, for one), so it was not used.", "Remove what stands at the key's transcript in the session store."],
		["key-not-a-directory", "The key's folder in the session store is not a folder, so its conversation was neither read nor saved.", "Remove what stands at the key's name in the session store."],
		["transcript-diverted", "The worker could not confirm the conversation was saved at its key, so it was not saved.", "Check what else writes into the session store."],
		["venue-changed", "The saved conversation was written on another venue than this job runs on, so the job ran from the start.", "Run the trigger on one venue if its conversations should continue."],
		["pi-version-changed", "The job image runs another pi than wrote the saved conversation, so the job ran from the start.", RESUME_NEXT],
		["transcript-replaced", "The saved conversation changed while this job was reading it (usually another run on the key saving a new one), so the job ran from the start.", RESUME_NEXT],
		["locked", "Another job was saving this key's conversation at the same time, so this run's conversation was not saved.", "Nothing to fix: the other job's save stands."],
		["promote-failed", "Saving the conversation failed (a full disk, or a permission change in the session store), so this run's conversation was not saved.", "Check the session store's disk and permissions on the worker."],
		["disabled", "The trigger does not set `run.resume`, so the job did not continue a saved conversation.", "Set `run.resume` on the trigger if its runs should continue one conversation."],
	],
	() => SESSION_ANCHOR,
);

/** The record's `recoverSkipped` (run-history.mjs `RECOVER_SKIPPED_REASONS`): why a job that set `run.recover` ran without it. */
export const RECOVER_SKIPPED_TEXT = tableOf(
	[
		["local", "A folder job is never recovered, so it ran as it would without `run.recover`.", "Nothing to fix: only forge jobs are recovered."],
		["no-run-id", "The job's queue id could not be derived from its data, so nothing could be kept for it, and it ran without recovery.", "Check the worker log; a job queued by another release can cause this."],
		["base-unprimed", "The checkpoint store could not take the run's base commit, so no checkpoint of it could ever be restored, and it ran without recovery.", "Check the checkpoint store's disk and permissions on the worker."],
		["workspace-extensions", "The repository's base commit holds `.pi/extensions/`, whose imports could load code the agent wrote, so the run was not armed for recovery.", "Nothing to fix: such a repository runs without recovery by design."],
	],
	() => `${REASONS_DOC}#recovery-skipped-reasons`,
);

const PLAN_ANCHOR = `${REASONS_DOC}#plan-reasons`;

/** The record's `plan.reason` (run-history.mjs `PLAN_RECORD_REASONS`): why a portfolio job's priorities plan did not apply. */
export const PLAN_REASON_TEXT = tableOf(
	[
		["plan-absent", "The portfolio job completed without writing a priorities plan.", "Check the flow's prompt, and the next report's opening line."],
		["plan-not-portfolio", "A plan was written by a job that is not a portfolio job (its flag was removed, or it was a manual or chained run), so it was refused.", "Run the plan from the trigger that carries the portfolio flag."],
		["plan-oversize", "The plan file was larger than a plan may be, so it was refused.", "Check the flow: a plan is a small file."],
		["plan-not-regular-file", "The plan was not a regular file (a link or a folder), so it was refused.", "Check the flow: it must write the plan as a plain file."],
		["plan-unreadable", "The plan file could not be read, so it was refused.", "Check the worker log for the error."],
		["plan-parse-error", "The plan file was not valid JSON, so it was refused.", "Check the flow's output; a smaller model often gets the format wrong."],
		["plan-collect-error", "The worker could not tell what became of the plan (it may have applied), so it wrote nothing more.", "Read the allocation audit file and the worker log."],
		["plan-invalid", "The plan broke a rule of the plan format, so it was refused.", "Read the audit file for the field and the rule."],
		["delegation-off", "The envelope does not delegate allocation, so no plan may apply.", "Turn delegation on in the envelope if plans should apply."],
		["writer-not-allowed", "The envelope does not list this writer among the ones that may apply a plan.", "Add `portfolio-job` to the envelope's writers if this job should apply plans."],
		["envelope-mismatch", "This worker's envelope differs from the one the current split was made for, so the plan was refused.", "Run `pi-dispatch doctor` on each worker and make their envelopes agree."],
		["plan-duplicate", "The same plan had already been applied, so nothing changed.", "Nothing to fix."],
		["plan-stale", "Another plan applied after the one this plan was written against, so it was refused.", "Nothing to fix: the next plan starts from the current split."],
		["plan-too-soon", "The plan came sooner after the last one than the envelope's minimum interval allows, so it was refused.", "Wait out the interval, or shorten `minIntervalHours`."],
		["plan-incomplete", "The plan left out a project or member it must name, so it was refused.", "Read the audit file for what was missing."],
		["plan-busy", "Another plan or a revert was being applied at the same moment, so this plan was refused.", "Run the portfolio job again if this plan should still apply."],
	],
	() => PLAN_ANCHOR,
);

const ROADMAP_UPDATE_ANCHOR = `${REASONS_DOC}#roadmap-update-reasons`;

/** The record's `roadmapUpdate.reason` (run-history.mjs `ROADMAP_UPDATE_REASONS`, issue #1254): why a roadmap job's update did not apply. */
const ROADMAP_UPDATE_ROWS = [
	["plan-absent", "The roadmap job completed without writing an update, so the roadmap stays as it was.", "Check the flow's prompt; a smaller model may stop before the last step."],
	["plan-not-roadmap", "An update was written by a job whose trigger no longer keeps this project's roadmap, so it was refused.", "Run the update from the trigger whose run.roadmap names the project."],
	["plan-oversize", "The update file was larger than an update may be, so it was refused.", "Check the flow: an update is a small file."],
	["plan-not-regular-file", "The update was not a regular file (a link or a folder), so it was refused.", "Check the flow: it must write the update as a plain file."],
	["plan-unreadable", "The update file could not be read, so it was refused.", "Check the worker log for the error."],
	["roadmap-no-project", "The project left projects.json while its roadmap job ran, so the update was refused.", "Nothing to fix if the project is gone for good."],
	["roadmap-off", "The project's roadmap was turned off while its job ran, so the update was refused.", "Turn the roadmap on again if updates should apply."],
	["roadmap-command-not-allowed", "The project stopped naming the command that wrote this update (roadmap.command in projects.json) while its job ran, so the update was refused.", "Name the command there again if its updates should apply."],
	["roadmap-unreadable", "The stored roadmap could not be read, so nothing was written over it.", "Check the worker log, and the roadmap audit file for the last roadmap written."],
	["plan-invalid", "The update broke a rule of the roadmap format, so nothing of it applied.", "The run page names the field and the rule."],
	["plan-stale", "The roadmap changed after the update was written against it (a person moved something), so it was refused.", "Nothing to fix: the next update starts from the current roadmap."],
	["plan-too-soon", "The update came less than 10 minutes after the last one, so it was refused.", "Nothing to fix: the next update applies."],
	["plan-busy", "Another write to this roadmap held it at the same moment, so the update was refused.", "Run the roadmap job again if this update should still apply."],
	["plan-collect-error", "The worker could not finish judging the update, so it wrote nothing.", "Check the worker log; the roadmap stays as it was."],
];
export const ROADMAP_UPDATE_REASON_TEXT = tableOf(ROADMAP_UPDATE_ROWS, () => ROADMAP_UPDATE_ANCHOR);

const VIEW_PROPOSAL_ANCHOR = `${REASONS_DOC}#view-proposal-reasons`;

/** The record's `viewProposal.reason` (run-history.mjs `VIEW_PROPOSAL_REASONS`, issue #1328): why the view a job proposed was not kept. */
const VIEW_PROPOSAL_ROWS = [
	["view-oversize", "The view the job proposed was larger than a view may be, so it was not kept.", "Check the skill: a view is a small file."],
	["view-not-regular-file", "The view the job proposed was not a regular file (a link or a folder), so it was not kept.", "Check the skill: the view_propose tool writes the file."],
	["view-unreadable", "The view the job proposed could not be read, so it was not kept.", "Check the worker log for the error."],
	["view-invalid", "The view the job proposed broke a rule of a view, so it was not kept.", "The run page names the field."],
	["view-full", "The project already had as many proposals waiting as it keeps, so this one was not kept.", "Adopt or dismiss some of them, then run the job again if its view should still be proposed."],
	["view-busy", "Another change to this project's views held them at the same moment, so the proposal was not kept.", "Run the job again if its view should still be proposed."],
	["view-store-unread", "The project's views could not be read, so nothing was written over them.", "Check the worker log and that Valkey answers."],
];
export const VIEW_PROPOSAL_REASON_TEXT = tableOf(VIEW_PROPOSAL_ROWS, () => VIEW_PROPOSAL_ANCHOR);

/** The nested tables `explainReason` reads by `field`, keyed by the record's field path. */
export const NESTED_REASONS = Object.freeze({ "session.reason": SESSION_REASON_TEXT, recoverSkipped: RECOVER_SKIPPED_TEXT, "plan.reason": PLAN_REASON_TEXT, "roadmapUpdate.reason": ROADMAP_UPDATE_REASON_TEXT, "viewProposal.reason": VIEW_PROPOSAL_REASON_TEXT });

// ── Why a run went without a feature (moved from admin/src/read-model.mjs in issue #710, which re-exports them) ───────
// Each is a CLAUSE the surfaces print after the token ("skipped (fork): ..."), not a sentence, so they keep their shape.

/**
 * Why a job ran without its project's bundle, one sentence per `bundleSkipped` reason (the worker's
 * BUNDLE_SKIPPED_REASONS, held to this table by a test so a new reason cannot render as nothing).
 */
export const BUNDLE_SKIPPED_TEXT = Object.freeze({
	manual: "a manual run (no trigger made it), so it got no bundle",
	chained: "a chained /outbox child, so it got no bundle: the grant was to the trigger, not to what its job queues",
	"opted-out": "its trigger sets run.secretBundle: false",
	fork: "a pull request from another repository, and the bundle does not set forkReviews",
	"head-unverified": "the forge would not say whose pull request this is (401, 403 or 404), so it ran as a fork's, without the bundle",
});

/** Why a steer-armed run went without steering (the record's `steerSkipped`), keyed like STEER_SKIPPED_REASONS. */
export const STEER_SKIPPED_TEXT = Object.freeze({
	"venue-copies": "its venue copies the job's files (no /inbox mount) and its job image does not declare steerStdin, so no message could reach the run",
	"no-exit-key": "its job image does not declare exitAuth, so no delivery could be verified",
	"no-transcript": "nothing could read the delivery acks: on a venue that copies the job's files its job image does not declare transcriptStderr (the acks come back over that stream), or no transcript could be staged, or this worker has no tail or relay wired",
	"no-inbox": "the run's inbox directory could not be made",
});

/** Why a run had no live transcript, and so no live progress (the record's `liveSkipped`), keyed like LIVE_SKIPPED_REASONS. */
export const LIVE_SKIPPED_TEXT = Object.freeze({
	"venue-copies": "its venue copies the job's files and does not stream the transcript back",
	"no-capability": "its venue streams the transcript only from a job image that declares transcriptStderr, and this one does not",
	"no-exit-key": "its job image does not declare exitAuth, so a streamed transcript could not be verified",
});

/**
 * Why a running job's egress proxy was off its network and not put back, or its grant did not hold, when the run ended
 * (the record's `egressProxy.lost.why`, issue #1147), keyed like run-history.mjs `EGRESS_LOST_REASONS`. A proxy no check
 * could read is the record's `unread`, which says nothing of where it was, and has no word here.
 */
export const EGRESS_PROXY_LOST_TEXT = Object.freeze({
	connect: "the proxy could not be connected to the job's network again",
	"grant-folder-unreadable": "the grant folder could not be read",
	"proxy-address-unread": "the proxy's address on the job's network could not be read",
	"stale-grant-unremovable": "a grant left at the proxy's new address could not be removed",
	"grant-unwritable": "the job's private endpoint grant could not be written again",
	"grant-unreadable": "the job's private endpoint grant did not read back through the proxy",
});

/**
 * Explain a reason: `{ known: true, token, sentence, next, anchor }`, or `{ known: false }` for anything that is not a
 * key of the table (a newer worker's token, a non-string, `__proto__`). `why` picks a variant of the sentence where the
 * reason has one (`WHY_VARIANTS`); `field` names a nested reason (`session.reason`, `recoverSkipped`, `plan.reason`)
 * instead of the record's top-level `reason`. Never throws, whatever it is given: `opts` may be absent, `null` or any
 * value (a non-object reads as no options), and a throwing getter on it answers `{ known: false }` rather than escaping
 * into a surface that renders a list of records.
 */
export function explainReason(token, opts) {
	try {
		const { why = null, field = null } = opts !== null && typeof opts === "object" ? opts : {};
		const table = field === null ? REASONS : typeof field === "string" && Object.hasOwn(NESTED_REASONS, field) ? NESTED_REASONS[field] : null;
		if (table === null || typeof token !== "string" || !Object.hasOwn(table, token)) return { known: false };
		const found = table[token];
		const variant = field === null && Object.hasOwn(WHY_VARIANTS, token) ? WHY_VARIANTS[token](why) : null;
		return { known: true, token, sentence: variant ?? found.sentence, next: found.next, anchor: found.anchor };
	} catch {
		return { known: false };
	}
}
