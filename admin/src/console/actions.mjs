import { automationChanges, automationsMade } from "../automation-changed.mjs";
import { catalogNotes, heldForNotes } from "../held-models.mjs";
import { QUEUE_KEY, queueKey } from "@edgehero/pi-dispatch/bullmq-internals";
/**
 * The console's action table and its ONE preview/confirm pipeline (issue #642, DES-OPERATOR-CONSOLE,
 * REQ-OPERATOR-CONSOLE-ACTIONS). Every write the console can make is an entry in `ACTIONS`, and `server.mjs` generates
 * `POST /api/act/<name>/preview` and `POST /api/act/<name>/confirm` from it (`auth: "operator"`, `write: true`), so a
 * write cannot exist without the dispatcher's guards and the route tests derive their lists from the same table.
 *
 * AN ENTRY: `{ name, kind, paid, bulk, needs, fields, danger, atConfirm, preview(body, ctx), apply(entry, ctx),
 * undo(out, body, result), inverse(out, body, result), confirmLabel(out), done(out, body, result) }`.
 *   - `name` is the route segment and the ticket's action; `kind` is the audit row's `kind` (INT-CONSOLE-AUDIT-LOG),
 *     the panel's own word for the same write where one exists, so the TUI's rows and the console's read alike.
 *   - `fields` (issue #737) is every body key the preview reads, frozen; a body carrying any other key is refused by
 *     name before the preview runs (a key a form sent and no planner reads would be dropped in silence, the posture
 *     this repository refuses). `ticket` is never one: it belongs to the confirm.
 *   - `preview` builds the change through the SAME planner the tool or the TUI uses (`write-plans.mjs`, or
 *     `job-actions.mjs` through the read model), so a refusal is the tool's sentence, and returns `{ refusal }`,
 *     `{ unchanged }`, or `{ summary, diff, expect, payload, target, targets, reserve, beforeDigest, afterDigest }`,
 *     which may also carry `plan` and `beforeText` (the planner's plan, the file as it was) for the three below, and a
 *     fleet resume's `pausedBefore` for its Undo (`resumeBack`); those are never sent to the browser.
 *   - `apply` runs the read model's funnel with the ticket's stored `payload` and `expect`, and answers `{ ok, ... }`,
 *     `{ invalid }` (refused, nothing done: the file or the job changed since the preview, a dedup window, ...),
 *     `{ invalid, partial: true }` (refused after part of it was done: the kill switch reached some queues), or
 *     `{ unreachable }` (Valkey).
 *   - `danger` (a destructive act: a cancel, a removal, a pause, a delete) draws the red bar and button; never together
 *     with `paid`, which draws the yellow ones, but for an entry with `redOverPaid` whose preview says `danger`. `undo(out, body, result)` is the bar's and the banner's Undo sentence
 *     (one, or `{ bar, after }` when the bar's points at the preview); `inverse(out, body, result)` the write that undoes
 *     it, `{ action, body }` with a body that action's `fields` take, or null when none can (`UNDO_SENTENCES` then says
 *     what to do instead, after "No undo:"); `confirmLabel(out)` the confirm button's words; `done(out, body, result)`
 *     what the banner after the write says happened. All but a bulk act's `done` are decided at the preview, where the
 *     file as it was is known, and ride the ticket (`meta`); `result` is then undefined.
 *   - `atConfirm` (a single act only) says the write's way back names something only the write itself makes: a re-run's
 *     is a cancel of the NEW job, whose id the enqueue mints. Its `undo` and `inverse` are asked twice: at the preview
 *     with `result` undefined (the bar then says the banner will offer it, and counts as undoable), and again at the
 *     confirm with the apply's answer as `result`, which the banner's Undo uses.
 *
 * THE PIPELINE (lifted from #640's pause-windows reference write, now shared by every entry):
 *   1. preview: plan, compute the digests and the diff, and store EVERYTHING the write needs in a single-use ticket
 *      bound to the session and the action (`confirm.mjs`). The browser gets the ticket and the escaped,
 *      server-rendered confirm bar (`html`, `confirm-view.mjs`), never the payload, so it cannot swap what is written
 *      between the two requests. Every refusal carries its bar too, and keeps its `error` sentence byte for byte.
 *   2. confirm: redeem the ticket, then AUDIT, THEN WRITE (`auditedWrite`): the `ok` row first, with `kind`, the
 *      digests, `reserve` and the ticket's digest; a write whose row cannot be appended does not happen (500); a write
 *      that is refused or throws gets a compensating `failed` row with the same ticket. A bulk action writes one row
 *      per job (`count` = the list's size, all sharing the ticket digest), and a job refused at the apply gets its own
 *      `failed` row.
 *   3. after a write that landed: the session's flash (`setFlash`: what changed, its audit row, the Undo), which the
 *      next page the session draws shows once as a banner, and `hub.tick()`, so every open live tab redraws now
 *      rather than at the next tick.
 *
 * FILE WRITES ARE DRY-RUN AT THE PREVIEW. The planners judge a change; the funnel's own parser decides. So the preview
 * runs the funnel itself against `dryRunFs`, a file system that reads through to the real one and keeps every write in
 * memory, and takes the file it would have renamed into place: the after digest is the digest of the exact bytes the
 * confirm writes, and a change the funnel would refuse is refused at the preview with the funnel's words, before the
 * operator is asked. Nothing the dry run does reaches the disk (`dryRunFs` has no write path to the real one).
 *
 * WHAT A DIFF SHOWS (`confirm-view.mjs` `diffHtmlOf`). The file before and after, in a line diff, with every `secrets`
 * map's values replaced by a marker (a trigger's secret references are not a page's business, the configuration
 * panel's rule), every line escaped by the `html` template, and the file named by its basename alone. The answer to a parked run, and a message into a running job (issue #646), is shown to the
 * operator who typed it, and only there: its audit row carries the sha256 of the text (`afterDigest`), never the text.
 *
 * Valkey-backed reads and writes go through `ctx.a` (`actionDeps`, wired by `cli.mjs`): the read model (`rm`), the
 * planners (`plans`), the deployment's `paths` and `env`, the fleet reader (`fleet`, built with `killSwitchPlanFn`) and
 * the kill switch's decision itself. This module imports none of them, so the server's tests run on small fakes.
 */
import { parsePackageCanary } from "@edgehero/pi-dispatch/package-canary-record";
import { createHash } from "node:crypto";
import { usd2 } from "../panel.mjs";
import { partsHtml, partsText, waitWhy } from "./wait-words.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { NO_LIMIT_WORDS, isNoLimit, noLimitConfirmLines, noLimitFacts, turnsText } from "../no-limit-words.mjs";
import { hostQueueName } from "@edgehero/pi-dispatch/queue";
import { deferredStartMaxOf, requestedAfter } from "@edgehero/pi-dispatch/deferred-start";
import { WAIT_AFTER_MAX_DEFAULT_MS } from "@edgehero/pi-dispatch/wait-for";
import { HELD_CHECK_KEEP, HELD_CHECK_NONE, waitChecksOf } from "../held-change.mjs";
import { asWritten, parseTriggersDocument, sourceForgeOf } from "@edgehero/pi-dispatch/triggers";
import { PAUSE_WINDOW_FIELDS, heldPauseWindows, parsePauseWindows, pauseWindowsText } from "@edgehero/pi-dispatch/pause-windows";
import { AGENT_REFUSED, AGENT_UNCONFIRMED, auditedWrite, saidOf } from "../audited-write.mjs";
import { REQUEST_GRANT_OF_ACTION, REQUEST_SAID_FIELDS, saidOfBody } from "../request-words.mjs";
import { refOfTarget } from "./roadmap-status.mjs";
import { pauseWindowsNewerRefusal } from "../newer-release.mjs";
import { QUESTION_TODO_CUE } from "@edgehero/pi-dispatch/question-contract";
import { todoRecordHeld, todoWay } from "@edgehero/pi-dispatch/question-todo";
import { todoClock, todoDayText, todoUntilHtml, todoUntilText } from "./todo-part.mjs";
import { todoStepsInner } from "./todo-steps.mjs";
import { outcomeKey, recordReason } from "../words.mjs";
import { answeredWords, erroredReadWords, fieldNamed, FORGE_LABELS, queueErrorsLead, queueErrorsOf, shortItem, shortRef, SWITCH_ERRORED_READS, switchAnsweredCodes, switchAnsweredThen, switchErroredQueue, switchShortCause, switchShortNote, switchShortThen, UNNAMED_FIELD } from "../words.mjs";
import { HOST_SET, hostKey } from "@edgehero/pi-dispatch/host-registry";
import { PREVIEW_AGAIN } from "./confirm.mjs";
import { COUNCIL_BAR } from "@edgehero/pi-dispatch/council-count";
import { councilStands } from "../council-view.mjs";
import { projectAt } from "../write-plans.mjs";
import { hrefOf } from "./addresses.mjs";
import { TRIAL_STOP_WORDS, trialText } from "../fix-trial-view.mjs";
import { askOf, shortRef as refOf } from "./preview-ask.mjs";
import { senderWords } from "@edgehero/pi-dispatch/console-answer";
import { bulkResultsHtml, diffHtmlOf, displayLines, entryLinesText, lineDiff, plural, previewBarHtml, REFUSAL_STATES, refusalHtml, textHtml, unchangedBarHtml } from "./confirm-view.mjs";
import { bindingFailure } from "./device-trust.mjs";
import { streamEndOf } from "./session-ends.mjs";
import { deviceIdOf } from "@edgehero/pi-dispatch/console-devices";
import { resolverTextShown } from "./secrets-privacy.mjs";
import { delimitedList } from "@edgehero/pi-dispatch/config";
import { html, raw } from "./html.mjs";
import { seenOf } from "../chat-cards.mjs";
import { ASKED_BY_HEADER, CHAT_CARD_MOVED, CHAT_FILL_REFUSAL, CHAT_PERSON_REFUSAL, PAGE_ASK_AGENT_REFUSAL, PAGE_ASK_NOT_THIS, PAGE_ASK_SETUP_REFUSAL, PAGE_ASK_CHAT_NOT_YOURS, askedByOf, askedLine } from "./page-ask.mjs";
import { triggerWhoMayFire } from "../trigger-policy.mjs";
import { fallback, icon } from "./kit.mjs";
import * as ui from "./kit.mjs";
import { WATCH_ID_RE, WATCH_RULE_ID_RE, boardBlocksHtml } from "./watch.mjs";
import { WATCH_BOARD_VERSIONS_KEPT } from "@edgehero/pi-dispatch/watch-store";
import { PAUSED_UNKNOWN_TEXT, ageText, exactTimeHtml, utcText } from "./panels/common.mjs";
import { FLASH_MAX_BYTES } from "./sessions.mjs";
import { actionAgentPolicy, authorizeTransition, evaluateActionPolicy, PERSON_MODES } from "../action-policy.mjs";
import { answerCardDigest } from "../chat-card.mjs";
import { CHAT_FILL_ACTION, CHAT_UNDO_ACTION } from "./chat-parts.mjs";
export { evaluateActionPolicy } from "../action-policy.mjs";
import { checkAgentRerun, paidStartEnvironment } from "../agent-starts.mjs";
import { ANSWERER_ACTIONS, ANSWERER_WRITE_RULES } from "./answerer-actions.mjs";
import { KNOWLEDGE_ACTION_NAMES, KNOWLEDGE_ACTIONS, KNOWLEDGE_WRITE_RULES } from "./knowledge-actions.mjs";
import { RESIDENT_ACTIONS, RESIDENT_WRITE_RULES } from "./resident-actions.mjs";
import { PASS_ACTION, PASS_WRITE_RULES, makePassActions } from "./pass-actions.mjs";
import { TASK_START_ACTION, TASK_START_ACTIONS, taskStartWriteRules } from "./task-start-actions.mjs";
import { OTHER_MODEL_ACTION, makeOtherModelActions, otherModelWriteRules } from "./other-model-actions.mjs";
import { START_ELSEWHERE_ACTION, makeStartElsewhereActions, startElsewhereWriteRules } from "./start-elsewhere-actions.mjs";
import { DONE_TELL_ACTION, DONE_TELL_ACTIONS, DONE_TELL_WRITE_RULES } from "./done-tell-actions.mjs";
import { PIN_ACTIONS, PIN_WRITE_RULES } from "./pin-actions.mjs";
import { POOL_CHECK_ACTIONS, POOL_CHECK_WRITE_RULES } from "./pool-check-actions.mjs";
// Issue #1097: a dispatcher's pause and resume, a person's.
import { DISPATCHER_ACTIONS, DISPATCHER_WRITE_RULES } from "./dispatcher-actions.mjs";
import { MERGE_GATE_ACTIONS, MERGE_GATE_WRITE_RULES } from "./merge-gate-actions.mjs";
import { WEEK_WRITE_RULES, makeWeekActions } from "./week-actions.mjs";
import { mainAnswerLine, mainCheckWriteRules, makeMainCheckActions } from "./main-check-actions.mjs";
import { FILE_FORM_ACTIONS, FILE_FORM_ACTION_NAMES, FILE_FORM_WRITE_RULES, eachCostLabel, followUpCostHolds, withFollowUpCost } from "./file-form-actions.mjs";
import { FOLLOW_UP_COST_MOVED } from "../follow-up-words.mjs";
import { FOLLOW_UP_ASK_ACTIONS, FOLLOW_UP_ASK_ACTION_NAMES, FOLLOW_UP_ASK_WRITE_RULES } from "./follow-up-ask-actions.mjs";
import { FINISH_ACTIONS, FINISH_ACTION_NAMES, FINISH_WRITE_RULES } from "./finish-actions.mjs";
import { dropKept, keepAsked, keepBar, keepNow, keptByAnswer, ruleAsked } from "./project-keep.mjs";
import { makeTodoLook, makeTodoSite } from "./todo-site-actions.mjs";
import { openStepsLines, TODO_NOT_YET, todoReportDone, todoReportTitle, todoWayLines } from "./todo-ways.mjs";
import { DECISION_ACTIONS, DECISION_ACTION_NAMES, DECISION_WRITE_RULES } from "./decision-actions.mjs";
import { JOIN_ACTIONS, JOIN_WRITE_RULES } from "./join-actions.mjs";
import { SETUP_TALK_WRITE_RULES, makeSetupTalkActions } from "./setup-talk-actions.mjs";
import { SETTLED_ACTIONS, SETTLED_ACTION_NAMES, SETTLED_WRITE_RULES } from "./settled-actions.mjs";
import { ROADMAP_ALONE_NOW } from "@edgehero/pi-dispatch/projects";
import { GOAL_SET_ACTIONS, GOAL_SET_ACTION_NAMES, GOAL_SET_WRITE_RULES } from "./goals-actions.mjs";
import { GOALS_DRAFT_ACTIONS, GOALS_DRAFT_ACTION_NAMES, goalsDraftWriteRules } from "./goals-draft-actions.mjs";
import { GOAL_PLACE_ACTIONS, GOAL_PLACE_WRITE_RULES } from "./goal-place.mjs";
import { PARTS_DRAFT_ACTIONS, PARTS_DRAFT_ACTION_NAMES, partsDraftWriteRules } from "./parts-draft-actions.mjs";
import { PLAN_DRAFT_ACTIONS, PLAN_DRAFT_ACTION_NAMES, planDraftWriteRules } from "./plan-draft-actions.mjs";
import { STEPS_DRAFT_ACTIONS, STEPS_DRAFT_ACTION_NAMES, stepsDraftWriteRules } from "./steps-draft-actions.mjs";
import { stepsAskable, stepsAskedOf } from "../steps-draft-view.mjs";
import { PART_ACTION_NAMES, PART_WRITE_RULES, partActions } from "./project-part-actions.mjs";
import { FAULT_ACTIONS, FAULT_ACTION_NAMES, FAULT_WRITE_RULES } from "./fault-actions.mjs";
import { NOTIFY_ACTIONS, NOTIFY_ACTION_NAMES, NOTIFY_WRITE_RULES } from "./notify-actions.mjs";
import { GRANT_ACTIONS, GRANT_ACTION_NAMES, GRANT_WRITE_RULES } from "./grant-actions.mjs";
import { PAUSE_ACTIONS, PAUSE_ACTION_NAMES, PAUSE_WRITE_RULES } from "./pause-actions.mjs";
import { PAUSE_ASKS_MAX } from "@edgehero/pi-dispatch/question-pause";
import { PROJECT_FOLLOW_UPS_ACTION, PROJECT_FOLLOW_UPS_WRITE_RULE, optOutEndAction, optOutEndLabel, projectFollowUpsAction } from "./project-follow-ups.mjs";
import { ANY_SITE_ACTION, ANY_SITE_WRITE_RULE, makeAnySite } from "./any-site-actions.mjs";
import { PROJECT_FIX_DRAFTS_ACTION, PROJECT_FIX_DRAFTS_WRITE_RULE, projectFixDraftsAction } from "./project-fix-drafts.mjs";
import { ROADMAP_ACTIONS, ROADMAP_WRITE_RULES } from "./roadmap-actions.mjs";
import { LIST_ACTIONS, LIST_WRITE_RULES } from "./list-actions.mjs";
import { PROJECT_VIEW_ACTIONS, PROJECT_VIEW_UNASKABLE, PROJECT_VIEW_WRITE_RULES } from "./project-view-actions.mjs";
// Issue #1242: a project's council, its settings, its mandate and its notes.
import { CHANGE_ACTION_NAMES, CHANGE_WRITE_RULES, changeActions } from "./protected-change-part.mjs";
import { COUNCIL_ACTION_NAMES, COUNCIL_WRITE_RULES, councilActions } from "./council-actions.mjs";
// Issue #1358: a task a person writes here, made by a worker that serves its repository (new-task-actions.mjs).
import { NEW_TASK_ACTIONS, newTaskWriteRules } from "./new-task-actions.mjs";
import { TASK_ADD_ACTION, makeSameTaskActions, sameTaskWriteRules } from "./same-task-actions.mjs";
import { GOAL_ACTIONS, GOAL_WRITE_RULES } from "./goal-actions.mjs";
import { FIX_DRAFT_ACTIONS, fixDraftWriteRules } from "./fix-draft-actions.mjs";
import { TASK_DRAFT_ACTIONS, taskDraftWriteRules } from "./task-draft-actions.mjs";
import { FOLDER_TASK_ACTIONS, folderTaskWriteRules } from "./folder-task-actions.mjs";
import { FOLDER_ANSWER_UNDO, folderAnswerPreview, folderOf, folderReportPreview } from "./folder-question-actions.mjs";
// Issue #1241: a person lets a project's council decide, and takes that back.
import { COUNCIL_DECIDE_ACTION_NAMES, COUNCIL_DECIDE_WRITE_RULES, councilDecideActions } from "./council-decide-actions.mjs";
import { residentsSwitchLines } from "../residents-view.mjs";
import { agentReadProjection } from "../agent-read.mjs";
import { blindToSwitch, takesIn } from "@edgehero/pi-dispatch/receiver-status";
import { notionalBoundProviders, planProvidersOf } from "../subscription-auth-view.mjs";
import { modelsOfPools, poolReader, poolTitleOf } from "../pool-names.mjs";
import { poolsNamedBy } from "@edgehero/pi-dispatch/model-pools";
import { drawnPaidLabel, drawnReserveText, poolPaidLabel, poolReserveText } from "../pool-cost-words.mjs";
import { creditHeld, reserveText } from "./reserve-words.mjs";
import { leftText, plannedJob } from "../dollars-left.mjs";
import { SETUP_HTTP_ACTIONS, SETUP_WRITE_RULES } from "./setup-actions.mjs";
// Issue #1293: the host operations the console asks of a host's worker (host-actions.mjs).
import { HOST_ACTIONS, HOST_ACTION_NAMES, HOST_WRITE_RULES } from "./host-actions.mjs";
import { FLEET_UPGRADE_ACTIONS, FLEET_UPGRADE_ACTION_NAMES, FLEET_UPGRADE_WRITE_RULES, rerunAfterUpgrade } from "./fleet-upgrade-actions.mjs";
import { DISK_ACTIONS, DISK_ACTION_NAMES, DISK_WRITE_RULES } from "./disk-actions.mjs";
import { MACHINE_ACTIONS, MACHINE_ACTION_NAMES, MACHINE_WRITE_RULES } from "./machine-actions.mjs";
import { SPEND_ACTIONS, SPEND_ACTION_NAMES, SPEND_WRITE_RULES, planFileActions } from "./spend-actions.mjs";
import { readResidentsBlock } from "../residents-view.mjs";
import { LOGIN_ACTION_NAMES, LOGIN_WRITE_RULES, makeLoginActions, modelsHere, residentHoldLine, residentLoginLines } from "./login-actions.mjs";
import { EGRESS_ACTION_NAMES, EGRESS_WRITE_RULES, makeEgressActions, makeEgressAnswer } from "./egress-actions.mjs";
import { INTEGRATION_ACTION_NAMES, INTEGRATION_WRITE_RULES, makeIntegrationActions } from "./integration-actions.mjs";
import { ELSEWHERE_ACTION_NAMES, elsewhereWriteRules, makeElsewhereActions } from "./elsewhere-actions.mjs";
// Issue #1293 (PR 4): a host's settings and this console's own restart (host-settings.mjs).
import { CONSOLE_RESTART_ACTION, CONSOLE_RESTART_ACTIONS, HOST_SETTING_ACTIONS, HOST_SETTING_ACTION_NAMES, HOST_SETTING_WRITE_RULES, SETTING_EVERYWHERE_ACTION, makeSettingEverywhere } from "./host-settings.mjs";
import { HOST_SECRET_ACTIONS, HOST_SECRET_ACTION_NAMES, HOST_SECRET_WRITE_RULES } from "./host-secrets.mjs";
// Issue #1293 (PR 6b): a subscription connection's sign-in, sign-out, usage and trial on its owner host (host-auth.mjs).
import { HOST_AUTH_ACTIONS, HOST_AUTH_ACTION_NAMES, HOST_AUTH_WRITE_RULES } from "./host-auth.mjs";
// Issue #1264: a host's sign-in to an MCP server and its end (host-mcp.mjs).
import { HOST_MCP_ACTIONS, HOST_MCP_ACTION_NAMES, HOST_MCP_WRITE_RULES } from "./host-mcp.mjs";
// Issue #1870: a host's sign-in to an agent that is not pi, for its jobs, and its end (host-agents.mjs).
import { HOST_AGENT_ACTIONS, HOST_AGENT_ACTION_NAMES, HOST_AGENT_WRITE_RULES } from "./host-agents.mjs";
// Issue #1265: the GitHub App made from the browser, a person's, over the setup child on this console's own host.
import { GITHUB_APP_ACTIONS, GITHUB_APP_ACTION_NAMES, GITHUB_APP_WRITE_RULES } from "./github-app-actions.mjs";
import { PROJECT_BUNDLE_ACTIONS, PROJECT_BUNDLE_ACTION_NAMES, PROJECT_BUNDLE_WRITE_RULES } from "./project-bundle.mjs";
import { MODEL_AGENT_EDIT_FIELDS } from "../model-agent-plans.mjs";
import { MODEL_POOL_EDIT_FIELDS } from "../model-pool-plans.mjs";
import { MODEL_ROLE_EDIT_FIELDS } from "../model-role-plans.mjs";
import { RESIDENT_ENTRY_ACTIONS, RESIDENT_ENTRY_FIELDS } from "../resident-plans.mjs";
import { STARTER_ACTIONS, STARTER_APPLY_FIELDS, STARTER_ROLLBACK_FIELDS, STARTER_UNDO_FIELDS, STARTER_UPGRADE_FIELDS } from "../starter-apply.mjs";
// The names only. `trigger-environment-plans.mjs` must stay out of this module's imports, which every tool reaches: the planner
// arrives through `ctx.a`, which a tool's context does not carry (`trigger-environment-boundary.test.mjs`).
import { SIZE_IN_LINE_WORDS, TRIGGER_ENVIRONMENT_EDIT_FIELDS, triggerEntryDigest, triggerRowName } from "../trigger-edit-core.mjs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { automationDigest } from "@edgehero/pi-dispatch/trigger-identity";
import { planAutomationDelete, renumberedLine } from "../automation-delete.mjs";
import { FAILED_EXAMINE_MAX, reportShown } from "../job-actions.mjs";
import { PAGE_DEADLINE_MS, PAGE_VIEW_GRACE_MS } from "./page-deadline.mjs";

/** The diff moved to the confirm view with the rest of the bar's markup (issue #737); re-exported where it always was. */
import { CONSOLE_STOPPING, STOPPED_UNCONFIRMED } from "./writes-in-flight.mjs";
export { DIFF_LINES_MAX, diffHtmlOf, lineDiff, textHtml } from "./confirm-view.mjs";

/** The most jobs a bulk action names (`job-actions.mjs`' `BULK_MAX`, pinned equal by a test). */
export const BULK_MAX = 100;

/**
 * REQ-OPERATOR-JOB-CANCEL's named refusal for a cancel no worker acknowledged: the exact sentence the `/dispatch` TUI's
 * `cancelNote` shows (`dashboard.ts`), pinned equal to it by a test that reads that file, so the two surfaces say one
 * thing. (It stays a copy rather than a shared import because `dashboard.ts` is the pi extension's TypeScript and this
 * module is the pi-free console; the pin is the bolt.)
 */
export const CANCEL_TIMEOUT_SENTENCE = "no worker acknowledged: the job may have just finished, gone back to the queue (cancel it again to remove it), or its host is unreachable; nothing was changed";

/** A job id as the worker mints it (the read model's charset). */
export const JOB_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;

/** What a confirm says when the audit log cannot take its row: nothing was changed. */
export const AUDIT_FAILED = "the audit log could not be written, so nothing was changed; check the console's log directory";

/** The one instruction a refused ticket ends with: `confirm.mjs`' own, imported so the two cannot drift. */
export { PREVIEW_AGAIN };

/** What a confirm says when Valkey could not be reached (the error's own text, which can name a host, goes to the log). */
export const VALKEY_UNREACHABLE = "the deployment's Valkey could not be reached, so nothing was changed; try again";

/** The deepest a request body may nest, and the most keys an object in it may carry. */
const BODY_DEPTH_MAX = 8;
const BODY_KEYS_MAX = 64;

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const digestOf = (text) => (text === null || text === undefined ? null : sha256(text));
const codeOf = (e) => (typeof e?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(e.code) ? e.code : "error");
const AGENT_POLICY_TITLES = Object.freeze({ unattended: "Agent may act alone", confirm: "Person confirms for an agent", "chat-card": "A person confirms this", person: "Person only" });

/**
 * The bar's last line before what it holds (the WorkConfirmCalm card, issue #1356): the audit log's name for the write, which
 * is the action's `kind` (`audited-write.mjs` writes every row as action `write` with this `kind`), one row a job for
 * an action over many, and that the row carries the name of whoever confirms. A person reading the audit log later finds
 * the change by this word. An action whose own lines already say "Audited as" (with where else it is logged) keeps its
 * own line instead. REJECTED: moving every action's own line here. Those lines are also what an agent's tool result and
 * the fleet chat's card show; this line is the person's bar alone.
 */
export function auditedAsText(action) {
  return `Audited as ${action.kind}${action.bulk === true ? ", one row a job" : ""}, with your name.`;
}

/**
 * Issue #1292 (the owner's decision, 2026-12-07): the refusals of an answer card's preview and confirm. An answer the
 * fleet chat drafted is previewed only from its own card (`chat=<conv>&card=<call>`), only with the exact body the card
 * binds, and sent once; no other ask reaches a `chat-card` action, and a card asks for nothing else.
 */
export const CHAT_CARD_REFUSALS = Object.freeze({
  needsCard: "an answer or a To do through the Assistant is previewed from its own card, which names it; nothing was previewed",
  answersOnly: "an Assistant answer card asks for an answer, a decision or a To do alone; nothing was previewed",
  gone: "the Assistant drafted no such answer card in your conversation; nothing was previewed",
  sent: "this card's answer was already sent; nothing was previewed",
  notThis: "this is not the answer on the Assistant's card (another question, or a changed answer); preview it from the card as drafted, or ask for a new one; nothing was previewed",
});
/** The same four for the Undo of what the fleet chat did alone (issue #1242): it stands on the line that says what was done, and is pressed there once. */
const CHAT_UNDO_REFUSALS = Object.freeze({
  needsCard: "an Undo through the Assistant is pressed on the line that says what it did; nothing was previewed",
  gone: "the Assistant made no such change in your conversation, or it is too long ago; nothing was previewed",
  sent: "this change was put back already; nothing was previewed",
  notThis: "this is not the Undo on the Assistant's line; press it there; nothing was previewed",
});
/**
 * "Run after" on Fire now and Re-run (issue #1126): `{ at }`, null for a start now, or `{ refusal }`. A person's field
 * only: a dated start's moment never comes from a model-callable tool or an agent session (OQ-029,
 * CONST-TRIGGER-AUTHOR-GATE), so either is refused here, before any plan, and the policy says person for a plan that
 * carries one. Judged against the deployment's own horizon, as the worker will judge it.
 */
const RUN_AFTER_REFUSALS = Object.freeze({
  person: "Run after is a person's field at the console: a dated start's moment never comes from an agent or a tool. Nothing was queued.",
  shape: "Run after takes a date (2026-12-01, meaning 00:00 UTC) or an instant with its zone (2026-12-01T08:00Z, or +02:00). Nothing was queued.",
  past: "Run after names a moment that has already passed. Leave it empty to start now. Nothing was queued.",
  beyond: "Run after is further out than this deployment holds a dated request (PI_DEFERRED_START_MAX_MS). Nothing was queued.",
});
function runAfterOf(body, ctx) {
  const raw = body?.after;
  if (raw === undefined || raw === null || raw === "") return { at: null };
  if (ctx.session?.role === "agent" || ctx.surface === "tool") return { refusal: RUN_AFTER_REFUSALS.person };
  const judged = requestedAfter(raw, { now: Number(typeof ctx.now === "function" ? ctx.now() : Date.now()), maxMs: deferredStartMaxOf(ctx.a?.env) });
  return judged.refusal ? { refusal: RUN_AFTER_REFUSALS[judged.refusal] } : { at: judged.at };
}
/** Issue #1778: whose run a re-run becomes, `{ name }`: pi's where a person lets pi go on with a run of another agent, else null, so it runs as any re-run does. */
function piGoesOnOf(body, ctx) {
  const raw = body?.agent;
  if (raw === undefined || raw === null || raw === "") return { name: null };
  if (ctx.session?.role === "agent" || ctx.surface === "tool") return { refusal: "Only a person lets pi go on with a run of another agent, since it draws from another limit. Nothing was queued." };
  return raw === "pi" ? { name: raw } : { refusal: 'agent takes "pi" alone: no other agent is given a run. Nothing was queued.' };
}
/** What pi gets of it, what it draws from, and what stays with it. */
const piGoesOnLines = (p) => [
  `pi gets ${p.kind === "forge" ? "the task with its comments, and its branch as it is now" : p.kind === "cron" ? "the skill and the task its trigger names now, and its folder as it is" : "the same skill and task, and its folder as it is now"}. ${p.neverStarted === true ? `${p.from ?? "The other agent"} never started on it` : `It gets no talk of ${p.from ?? "another agent"}, so it reads the code again`}.`,
  ...(p.draws === null || p.draws === undefined ? [] : [`It draws from ${p.draws}.`]),
  "Its follow-ups stay with pi.",
];
const rerunAuthorityDigest = p => sha256(JSON.stringify({ kind: p.kind, jobId: p.jobId ?? null, queue: p.queue, job: p.job ?? null, schedule: p.schedule ?? null, reserve: p.reserve ?? null }));

/** The count rule every sentence here follows (`confirm-view.mjs` `plural`), re-exported where it always was. */
export { plural };

/** The console displays one-based rows while hidden controls carry the original zero-based index. */
export const atIndex = (what, index) => `${what} row ${Number.isSafeInteger(index) && index >= 0 ? index + 1 : "?"}`;

/**
 * A planner's `[key, before, after]` pairs as the bar draws them: "maxTurns: <b>30</b> to <b>40</b>" (issue #737, the
 * Actions card), joined by commas. The words are `write-plans.mjs` `changeText`'s; only the bold is the bar's.
 */
function changesHtml(changes) {
  return (Array.isArray(changes) ? changes : []).map(([key, before, after], i) => html`${i > 0 ? ", " : null}${key}: <b>${before}</b> to <b>${after}</b>`);
}

/** A refusal raised while reading a body: answered 400 with its sentence. */
class BadRequest extends Error {}

// ---- the body ----------------------------------------------------------------------------------------------------------

/**
 * Whether a parsed body holds only plain JSON values, at most `BODY_DEPTH_MAX` deep and `BODY_KEYS_MAX` keys wide. The 64 KiB body bound keeps it small; this keeps it shallow, so no planner, spread or serializer later
 * spends a stack on a nested value an operator's form could never have sent.
 */
export function plainBody(value, depth = 0) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (depth >= BODY_DEPTH_MAX || typeof value !== "object") return false;
  if (Array.isArray(value)) return value.length <= 256 && value.every((v) => plainBody(v, depth + 1));
  const keys = Object.keys(value);
  if (keys.length > BODY_KEYS_MAX) return false;
  // A key named `__proto__` is an own data property after JSON.parse and stays one through a spread; it is left to the
  // planners, which refuse a field they do not take by name (`Object.assign`, which would follow it, is never used here).
  return keys.every((k) => plainBody(value[k], depth + 1));
}

/** `body[key]` as a trimmed string: `undefined` when absent or blank (unless required), a BadRequest when not a string. */
function str(body, key, { required = false, max = 512 } = {}) {
  const v = body?.[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw new BadRequest(`${key} is required`);
    return undefined;
  }
  if (typeof v !== "string") throw new BadRequest(`${key} must be a string`);
  if (v.length > max) throw new BadRequest(`${key} is longer than ${max} characters`);
  return v;
}

/** `body[key]` as a whole number at least 0, required. */
function index(body, key = "index") {
  const v = body?.[key];
  const n = typeof v === "string" && /^\d{1,6}$/.test(v) ? Number(v) : v;
  if (!Number.isSafeInteger(n) || n < 0) throw new BadRequest(`${key} must be a whole number, 0 or more`);
  return n;
}

/** `body[key]` as a plain object (a JSON textarea's value). */
function obj(body, key) {
  const v = body?.[key];
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new BadRequest(`${key} must be a JSON object`);
  return v;
}

/** A job id from the body, in the worker's charset. */
function jobIdOf(body, key = "jobId") {
  const id = str(body, key, { required: true, max: 200 });
  if (!JOB_ID_RE.test(id)) throw new BadRequest(`${key} must be a job id (letters, digits and . _ : -, at most 200 characters)`);
  return id;
}

// ---- the dry run -------------------------------------------------------------------------------------------------------

/**
 * A file system that reads through to `real` and keeps every write in memory (`files`: path to text, or null for a
 * file the dry run removed). Exactly the methods the read model's file writers call: reads fall through to `real`
 * unless the dry run wrote the path; every write, rename, unlink, mkdir, chmod and chown stays here. There is no path
 * from this object to a real write: a method a writer calls that is not listed is simply absent, so it throws, and
 * the preview refuses rather than guess.
 */
export function dryRunFs(real) {
  const files = new Map();
  const dirs = new Set();
  const fds = new Map();
  let nextFd = 1_000_000;
  const err = (code, p) => Object.assign(new Error(`${code}: ${p}`), { code });
  const key = (p) => String(p);
  const held = (p) => files.has(key(p));
  const exists = (p) => (held(p) ? files.get(key(p)) !== null : dirs.has(key(p)) || real.existsSync(p));
  const asText = (data) => (typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
  const statOf = (p, realStat) => {
    if (dirs.has(key(p)) && !held(p)) return { isFile: () => false, isDirectory: () => true, isSymbolicLink: () => false, mode: 0o40700, uid: process.getuid?.() ?? 0, gid: process.getgid?.() ?? 0, mtimeMs: 0, size: 0 };
    if (!held(p)) return realStat(p);
    const v = files.get(key(p));
    if (v === null) throw err("ENOENT", p);
    return { isFile: () => true, isDirectory: () => false, isSymbolicLink: () => false, mode: 0o100644, uid: process.getuid?.() ?? 0, gid: process.getgid?.() ?? 0, mtimeMs: Date.now(), size: Buffer.byteLength(v) };
  };
  return {
    files,
    existsSync: (p) => exists(p),
    readFileSync(p, opts) {
      if (!held(p)) return real.readFileSync(p, opts);
      const v = files.get(key(p));
      if (v === null) throw err("ENOENT", p);
      const enc = typeof opts === "string" ? opts : opts?.encoding;
      return enc ? v : Buffer.from(v);
    },
    readdirSync: (p, opts) => real.readdirSync(p, opts),
    statSync: (p, opts) => statOf(p, (q) => real.statSync(q, opts)),
    lstatSync: (p, opts) => statOf(p, (q) => real.lstatSync(q, opts)),
    writeFileSync(p, data, opts) {
      if (typeof p === "number") {
        const path = fds.get(p);
        if (path === undefined) throw err("EBADF", String(p));
        files.set(path, asText(data));
        return;
      }
      const flag = typeof opts === "object" && opts !== null ? opts.flag : undefined;
      if (flag === "wx" && exists(p)) throw err("EEXIST", p);
      files.set(key(p), asText(data));
    },
    openSync(p, flags) {
      if (String(flags).includes("x") && exists(p)) throw err("EEXIST", p);
      const fd = nextFd++;
      fds.set(fd, key(p));
      files.set(key(p), "");
      return fd;
    },
    closeSync(fd) {
      fds.delete(fd);
    },
    fsyncSync() {},
    renameSync(from, to) {
      if (!exists(from)) throw err("ENOENT", from);
      files.set(key(to), held(from) ? files.get(key(from)) : real.readFileSync(from, "utf8"));
      files.set(key(from), null);
    },
    unlinkSync(p) {
      if (!exists(p)) throw err("ENOENT", p);
      files.set(key(p), null);
    },
    mkdirSync(p) {
      if (!real.existsSync(p)) dirs.add(key(p));
    },
    chmodSync() {},
    chownSync() {},
  };
}

/** What a preview says when the change would write what the file already holds (the no-change bar's sentence). */
export const UNCHANGED = "the file already says this";

/** A file's text now: `{ text }` (null when absent) or `{ refusal }`. */
function readNow(fs, path) {
  try {
    return { text: fs.readFileSync(path, "utf8") };
  } catch (e) {
    if (e?.code === "ENOENT") return { text: null };
    return { refusal: `${path} cannot be read (${codeOf(e)}); nothing was changed`, status: 409 };
  }
}

// ---- the reserve -------------------------------------------------------------------------------------------------------

export { reserveText };

/**
 * The reserve of each listed failed job (issue #642: a retry is paid, the worker reserves again at pickup): the
 * worker's own `estimateReserve` over the job's queue data (`readJobsData`), or `{ unknown: true }` when the data
 * cannot be read. Never 0 for unknown.
 */
async function retryReserves(ctx, jobs) {
  return new Map([...await retryHolds(ctx, jobs)].map(([id, h]) => [id, h.reserve]));
}

/** `retryReserves` with each job's queue data beside its reserve, which is what a dollar limit is matched by (issue #1603). It never leaves this process. */
async function retryHolds(ctx, jobs) {
  const { rm, paths, readJobsData } = ctx.a;
  // Issue #1606: a job that started on a login's included credit goes on with that, so its retry holds nothing in the dollar windows.
  const [data, credits, opts] = await Promise.all([
    typeof readJobsData === "function" ? readJobsData({ url: paths.valkeyUrl, jobs }) : new Map(),
    typeof ctx.a.readCreditLogins === "function" ? ctx.a.readCreditLogins({ url: paths.valkeyUrl, runs: jobs.map((j) => ({ runId: j.jobId, queuedAt: j.queuedAt ?? null })) }) : new Map(),
    reserveInputsLive(ctx),
  ]);
  return new Map(jobs.map((j) => {
    const d = data.get(j.jobId);
    const paid = credits.get(j.jobId) ?? null;
    if (!d || paid?.unread || typeof rm.estimateReserve !== "function") return [j.jobId, { data: null, reserve: { unknown: true } }];
    try {
      return [j.jobId, { data: d, reserve: rm.estimateReserve(d, { ...opts, ...(paid === null ? {} : { onCredit: paid.login }) }) }];
    } catch {
      return [j.jobId, { data: null, reserve: { unknown: true } }];
    }
  }));
}

/**
 * `reserveInputs` and (issue #1008) `notional`: the providers the hosts' published status binds to a subscription with no
 * paid extra usage (`notionalBoundProviders`), so the estimate of a job that reaches only those says it holds nothing in
 * the dollar windows, as the worker's reserve step does. Read within a short bound; a status that cannot be read names
 * none, and the estimate then names the cap, never less than the worker holds. The re-run, parked answer, retry, Fire now
 * and package canary previews use it; a re-run's confirm reads it again, so a figure that moved asks for a new preview. A
 * fork (its reserve is part of what the worker checks) and a trigger add keep `reserveInputs`, so their figure is the cap.
 */
export async function reserveInputsLive(ctx) {
  const inputs = reserveInputs(ctx);
  const read = ctx.a.readSubscriptionStatus;
  if (typeof read !== "function") return inputs;
  let timer;
  try {
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, ctx.a.subscriptionStatusMs ?? RESERVE_STATUS_MS, null);
      timer.unref?.();
    });
    const status = await Promise.race([Promise.resolve().then(() => read()), late]);
    const notional = notionalBoundProviders(status, { now: typeof ctx.now === "function" ? ctx.now() : Date.now() });
    // Issue #1859: and which providers a login pays for at all, read with the role map: beside a model on a plan no role takes an API key.
    const planned = planProvidersOf(status, { now: typeof ctx.now === "function" ? ctx.now() : Date.now() });
    return notional.size > 0 ? { ...inputs, notional, pools: () => ({ ...inputs.pools(), planned }) } : inputs;
  } catch {
    return inputs;
  } finally {
    clearTimeout(timer);
  }
}

/** How long a reserve estimate waits for the published subscription status (issue #1008), the registry read's bound;
 * `ctx.a.subscriptionStatusMs` replaces it in a test. */
const RESERVE_STATUS_MS = 2500;

/**
 * What every reserve estimate is judged against, the worker's own inputs (issue #642): the settings overlay, the
 * deployment's env (PI_ALLOWED_MODELS, PI_PROVIDER, PI_MODEL and the dollar settings, as the worker reads them), and the
 * model-endpoint snapshot `{ endpoints, models }` the worker takes at each pickup (`ctx.a.modelEndpoints()`, read per
 * preview, as the worker reads it per pickup, so an edit to the declaration shows at once) with the builtin catalog's
 * cost lookup. Without the snapshot a job that can only call a free local model would show the full per-job cap while
 * the worker holds $0. A snapshot that cannot be read is null: judged not zero-rated, the larger figure, never a
 * smaller one than the worker holds.
 */
function reserveInputs(ctx) {
  let modelEndpoints = null;
  try {
    modelEndpoints = typeof ctx.a.modelEndpoints === "function" ? ctx.a.modelEndpoints() ?? null : null;
  } catch {
    modelEndpoints = null;
  }
  // Issue #1683: and the shared pools with the projects, for a job that names one.
  return { overlay: overlayOf(ctx), env: ctx.a.env ?? {}, modelEndpoints, pools: poolReader({ triggersPath: ctx.a.paths?.triggersPath, projectsFile: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) }), ...(typeof ctx.a.builtinModel === "function" ? { builtinModel: ctx.a.builtinModel } : {}) };
}

/** Complete bounded observations before starting a worker; counts are observations, never reservations (#774). */
export async function readSetupExposure(ctx) {
  const at = typeof ctx.now === "function" ? ctx.now() : Date.now();
  try {
    const got = await snapshotOf(ctx, { switchQueues: true, waiting: true, freshWaiting: true });
    const s = got.snapshot;
    const waiting = s?.waiting;
    if (!s || switchShortOf(s).length || queueErrorsOf(s).length || s.queue?.fleetDegraded || !Array.isArray(s.queueCounts) || !waiting || waiting.unreachable || waiting.truncated || !Array.isArray(waiting.rows) || !Array.isArray(waiting.scheduled)) return { complete: false, at };
    const jobs = [...waiting.rows, ...waiting.scheduled];
    // Queue-data reads are keyed by job ID. A duplicate across queues cannot be priced independently here.
    if (jobs.length > 100 || new Set(jobs.map(row => row.queue)).size > 32 || new Set(jobs.map(row => row.jobId)).size !== jobs.length) return { complete: false, at };
    if (s.queueCounts.some(row => !row.counts || ["waiting", "paused", "delayed", "active"].some(key => !Number.isSafeInteger(row.counts[key]) || row.counts[key] < 0))) return { complete: false, at };
    const counted = waitingIn(s.queueCounts);
    if (jobs.length < counted || jobs.some(row => typeof row.jobId !== "string" || typeof row.queue !== "string")) return { complete: false, at };
    const text = ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8");
    const document = parseTriggersDocument(text, ctx.a.paths.triggersPath);
    const cron = document.triggers.filter(row => (row.on.type === "cron" || (row.on.type === "after_merge" && row.run.main.proof === "skill")) && row.disarmed !== true);
    if (cron.length > 100) return { complete: false, at };
    const reserves = await retryReserves(ctx, jobs);
    if ([...reserves.values()].some(r => !r || r.unknown || r.invalid)) return { complete: false, at };
    const cronReserves = cron.map(row => ctx.a.rm.estimateReserve(row.run, reserveInputs(ctx)));
    if (cronReserves.some(r => !r || r.unknown || r.invalid)) return { complete: false, at };
    const queued = [...reserves.values()];
    const finiteSum = list => list.every(r => Number.isSafeInteger(r.dollarsMicros)) ? list.reduce((sum, r) => sum + r.dollarsMicros, 0) : null;
    const dollars = finiteSum(queued), cronDollars = finiteSum(cronReserves);
    if (dollars !== null && !Number.isSafeInteger(dollars) || cronDollars !== null && !Number.isSafeInteger(cronDollars)) return { complete: false, at };
    const jobIds = jobs.map(row => row.jobId).sort();
    const cronIds = cron.map(row => row.on.id).sort();
    const lines = [`Observed ${new Date(at).toISOString()}: ${jobs.length} queued/scheduled jobs and ${cron.length} cron triggers; starting permits ongoing consumption and future arrivals.`,
      `Queued reserves: ${dollars === null ? "one slot per job; no single dollar bound" : `$${formatMicros(dollars)} across current jobs in each applicable dollar window`}.`,
      `Cron reserves per future occurrence: ${cronDollars === null ? "one slot each; no single dollar bound" : `$${formatMicros(cronDollars)} across the configured cron triggers in each applicable window`}. No setup reservation is taken.`];
    if (jobIds.length) lines.push(`Current job IDs: ${jobIds.join(", ")}.`);
    if (cronIds.length) lines.push(`Cron triggers: ${cronIds.join(", ")}.`);
    return { complete: true, at, queued: jobs.length, cron: cron.length, lines, identity: sha256(JSON.stringify({ jobIds, cronIds, queued, cronReserves })) };
  } catch { return { complete: false, at }; }
}

/** A bulk list's reserves summed: slots, the known dollars, and how many are unknown. */
function bulkReserve(reserves) {
  let dollarsMicros = 0;
  let unknown = 0;
  let creditMicros = 0;
  for (const r of reserves) {
    if (!r || r.unknown || r.invalid) unknown += 1;
    else if (r.onCredit) creditMicros += r.capMicros ?? 0;
    else if (Number.isSafeInteger(r.dollarsMicros)) dollarsMicros += r.dollarsMicros;
  }
  return { bulk: true, slots: reserves.length, dollarsMicros, unknown, ...(creditMicros > 0 ? { creditMicros } : {}) };
}

/** The job a plan would queue with what it holds, as `dollarsLeftOf` reads it. */
const holdsOf = (p) => [{ data: plannedJob(p), reserve: p.reserve }];

/**
 * What the dollar limits have left for a preview (issue #1603), read once it is made: beside the reserve and never in it, since a
 * confirm compares the reserve and this moves with every run. `out.holds` is its jobs; an act that queues none of its own names
 * only what it holds, and the deployment's limits are then the only ones known to apply.
 */
async function dollarsLeftOf(ctx, out) {
  const jobs = out.holds ?? (out.reserve ? [{ data: null, reserve: out.reserve }] : []);
  if (typeof ctx.a.rm?.readDollarsLeft !== "function" || !jobs.some((j) => j.reserve?.dollarsMicros > 0)) return null;
  const { env, notional = null } = await reserveInputsLive(ctx);
  return ctx.a.rm.readDollarsLeft({ jobs, paths: ctx.a.paths ?? {}, env, notional, now: new Date(typeof ctx.now === "function" ? ctx.now() : Date.now()), fs: ctx.fs }).catch(() => ({ unread: "valkey" }));
}

/** One job's reserve as a summary line's tail. */
const reserveTail = (r) => (!r || r.unknown || r.invalid ? ", reserve unknown" : r.onCredit ? `, reserve ${creditHeld(r)} of ${r.onCredit}` : r.pool ? `, ${poolReserveText(r)}` : r.drawn ? `, ${drawnReserveText(r)}` : r.zeroRated ? ", reserve $0.00 (zero-rated)" : r.unreserved ? ", reserve $0.00 (subscription)" : Number.isSafeInteger(r.dollarsMicros) ? `, reserve ${r.mayBill ? "up to " : ""}$${formatMicros(r.dollarsMicros)}` : ", reserve 1 slot (no dollar cap)");

/** The reserve's micro-dollars for the audit row, or null. */
function reserveMicros(r) {
  return Number.isSafeInteger(r?.dollarsMicros) && r.dollarsMicros >= 0 ? r.dollarsMicros : null;
}

// ---- shared steps ------------------------------------------------------------------------------------------------------

/**
 * A file change, previewed by dry-running its funnel: `run(fs, expect)` is the write (the funnel, its arguments bound),
 * called once here against `dryRunFs` and once at the confirm against the real fs. Returns the preview's shape with the
 * exact before and after digests of `target`, or `{ refusal }` with the funnel's words, or `{ unchanged }`.
 */
async function fileChange(ctx, { target, expect, summary, run, payload = {}, plan = null, unchanged = null, barLines = null }) {
  if (typeof target !== "string" || target === "") return { refusal: "this deployment does not name the file this change writes; set it in the deployment's .env", status: 409 };
  const now = readNow(ctx.fs, target);
  if (now.refusal) return now;
  const dry = dryRunFs(ctx.fs);
  let res;
  try {
    res = await run(dry, expect);
  } catch (e) {
    return { refusal: e instanceof BadRequest ? e.message : `the change could not be checked (${codeOf(e)}); nothing was changed` };
  }
  if (res?.invalid) return { refusal: `rejected: ${res.invalid}` };
  const after = dry.files.has(target) ? dry.files.get(target) : now.text;
  const beforeDigest = digestOf(now.text);
  const afterDigest = digestOf(after);
  // The bar's title already says "No change", so the sentence says why (issue #737), and what, where the action
  // knows it (`unchanged(plan)`: a setting's key and the value the file holds).
  if (beforeDigest === afterDigest) return { unchanged: UNCHANGED, ...(typeof unchanged === "function" && plan ? unchanged(plan) : {}) };
  // `beforeText` and `plan` stay on the server: the Undo and the confirm label read them (the trigger count before an
  // add, a setting's old value), and the ticket keeps only what those decide.
  return { target, expect, summary, ...(barLines ? { barLines } : {}), diff: diffHtmlOf(now.text, after, { file: target }), payload: { ...payload, run }, beforeDigest, afterDigest, beforeText: now.text, policyEvidence: { before: jsonOf(now.text), after: jsonOf(after) }, plan };
}

/** Apply a `fileChange`: the same write, on the real fs, with the preview's `expect`. */
async function applyFile(entry, ctx) {
  if (ctx.session?.role === "agent") {
    const current = readNow(ctx.fs, entry.target);
    if (current.refusal || digestOf(current.text) !== entry.beforeDigest) return { invalid: "The file changed; preview the action again." };
    const judged = authorizeTransition({ actor: ctx.session, action: entry.action, transition: entry.meta?.policyTransition ?? { ...entry.policyEvidence, plan: entry.plan, payload: entry.payload } });
    if (!judged.ok) return { invalid: judged.refusal };
  }
  const res = await entry.payload.run(ctx.fs, entry.expect);
  if (res?.invalid) return { invalid: String(res.invalid) };
  return { ok: true, ...(res?.pending ? { pending: String(res.pending) } : {}), ...(res?.warning ? { warning: String(res.warning) } : {}) };
}

/**
 * A planner's `{ refusal }` / `{ plan }` as a preview's refusal or the plan. A refusal keeps the planner's HTTP `status`
 * (issue #965: a steer's and a withdrawal's preview that could not read Valkey answer 503, the bar's Valkey state with
 * Try again, as a failed job's does); a refusal without one is a 400, the change refused, as before.
 */
function planned(result) {
  if (result?.refusal) return { refusal: String(result.refusal), ...(Number.isInteger(result.status) ? { status: result.status } : {}) };
  if (result?.unchanged) return { unchanged: String(result.unchanged) };
  if (!result?.plan) return { refusal: "the change could not be planned" };
  // `settles` (issue #1568): what the answer settles of its question, for a project to keep (project-keep.mjs).
  // `folder` (issue #1474): the task and what its machine sees of the folder, which only the preview needs (folder-question-actions.mjs).
  return { plan: result.plan, ...(result.folder !== undefined ? { folder: result.folder } : {}), ...(result.settles !== undefined ? { settles: result.settles } : {}), ...(typeof result.ask === "string" ? { ask: result.ask, ...(typeof result.item === "string" ? { item: result.item } : {}) } : {}) };
}

/**
 * How long a preview waits for the fleet snapshot (issue #737). The snapshot's reads have no overall bound of their own,
 * and a Valkey that stops answering on an open socket would otherwise hold the preview, buttons disabled, for as long.
 * Not the cancel funnels' 2.5 s: the snapshot is a long chain (every registry row, every queue, the run records' walk),
 * which a slow but healthy deployment takes seconds over on its first read, so a short bound would refuse a fleet that
 * answers. Ten seconds is past that, and the refusal says what happened rather than guess why.
 */
export const SNAPSHOT_TIMEOUT_MS = 10_000;

/**
 * How long the PAUSE preview waits for that snapshot (issue #961). A pause is previewed without it (its lines then say
 * the counts could not be read, and the switch still reaches every queue), so on a Valkey that stopped answering the
 * kill switch must not wait the full ten seconds for numbers before it can be confirmed. A resume keeps the ten: its
 * Undo and its count of what starts spending are read from the snapshot.
 *
 * Six seconds at first, waited in full on exactly the Valkey a kill switch is for, one that takes the connection and
 * answers nothing; two since issue #1035, which cost the counts on a Valkey that answers and is slow (a reply 100 to
 * 200 ms late: the queue list was given up at 2.0 s on a console that had not read the fleet yet, and through the
 * tool, whose reader is new on every call). Since issue #1072 the bound is not what ends the wait on a silent Valkey:
 * a reader that already knows it is silent (`knownSilent`) is not asked at all, and the snapshot stops at its own
 * registry read when that gets no answer (`stopUnanswered`, the read's own two seconds). So the bound only decides for
 * a Valkey whose registry read answered, and it is the page's deadline less its grace: a preview answers within the
 * time a page load has. REJECTED: one deadline shared by the preview and the confirm, since they are two requests with
 * a person between them; and a bound that rises with the last snapshot's measured time, which still paid the full
 * bound on a Valkey that stopped between two reads, where its own registry read now says so in two seconds.
 */
export const PAUSE_SNAPSHOT_TIMEOUT_MS = PAGE_DEADLINE_MS - PAGE_VIEW_GRACE_MS;

/** The refusal when the snapshot did not answer within `SNAPSHOT_TIMEOUT_MS`: what happened, nothing more. */
export const SNAPSHOT_TIMEOUT_SENTENCE = "the fleet did not answer within 10 seconds, so this could not be previewed; nothing was changed";

/**
 * The snapshot a fleet or queue switch previews from (issue #737): its per-queue rows (`queueCounts`) over the queues the
 * kill switch flips, the registry's and every queue that exists (the reader's `switchQueues`), not the registry's alone.
 * Resume everything resumes a stopped host's queue too, so a preview over the registry's queues hid that queue's jobs, and
 * its Undo left it running when it had been paused; and the reader's `pauseQueue` takes any queue of that union, so a queue
 * preview over the registry's alone refused, as "not a queue this deployment drains", the one-queue Undo of a resume.
 */
const SWITCH_READ = Object.freeze({ switchQueues: true });

/**
 * The same read for a fleet switch's preview (issue #1072): one that stops at its own registry read when that read got
 * no answer (`stopUnanswered`), so a Valkey that stopped since the last read costs that read's bound, not the preview's.
 * A one-queue switch keeps `SWITCH_READ`: its preview refuses without its queue's state, which a later read may give.
 */
const FLEET_SWITCH_READ = Object.freeze({ switchQueues: true, stopUnanswered: true });

/**
 * The line a fleet switch preview adds when it read nothing because Valkey did not answer (issue #1072): the reader
 * already knew (`knownSilent`), or this preview's own registry read got no answer. Before the counts' line, which says
 * what the switch still does.
 */
export const SWITCH_SILENT_LINE = "Valkey did not answer the last read of the fleet, so this preview did not wait for another";

/** The refusal when the snapshot failed, or answered nothing: the read failed, which the timeout's words do not say. */
export const SNAPSHOT_UNREAD_SENTENCE = "the fleet could not be read (is Valkey reachable?); nothing was changed";

/**
 * What a fleet switch's snapshot answers when Valkey did not answer (issue #1072): the reader already knew, or the
 * snapshot's own registry read got no answer. The unread refusal, marked, so the preview says why it has no counts.
 */
const SNAPSHOT_SILENT = Object.freeze({ refusal: SNAPSHOT_UNREAD_SENTENCE, status: 503, silent: true });

/** The bound's own answer in `snapshotOf`'s race, told apart from a snapshot that answers null. */
const SNAPSHOT_LATE = Symbol("snapshot-late");

/**
 * The fleet snapshot, or the refusal when it fails or does not answer within `SNAPSHOT_TIMEOUT_MS`. `opts` are the
 * snapshot's own (`createFleetReader`): a fleet or queue switch asks `SWITCH_READ`.
 *
 * The bound's refusal carries `timedOut: true` and `state: "timeout"` (issue #737): the caller that previews without
 * the snapshot says which of the two happened (a fleet resume's count line), and the slot's bar takes its title from
 * the state (`REFUSAL_STATES.timeout`, "The fleet did not answer in time"), where a bare 503 is titled for Valkey. The
 * bound is a sentinel of its own, so a reader that answers null is a read that failed, never a timeout.
 */
async function snapshotOf(ctx, opts = {}, timeoutMs = SNAPSHOT_TIMEOUT_MS) {
  let timer;
  try {
    const late = new Promise((resolve) => {
      timer = setTimeout(resolve, timeoutMs, SNAPSHOT_LATE);
      timer.unref?.();
    });
    // A snapshot that settles after the bound settles into the race, which has handled it: never an unhandled rejection.
    const s = await Promise.race([Promise.resolve().then(() => ctx.a.fleet.snapshot(opts)), late]);
    if (s === SNAPSHOT_LATE) return { refusal: SNAPSHOT_TIMEOUT_SENTENCE, status: 503, state: "timeout", timedOut: true };
    if (s) return { snapshot: s };
  } catch (err) {
    // Issue #1072: a snapshot asked to stop on silence (`FLEET_SWITCH_READ`) whose registry read got no answer.
    if (err?.registryUnanswered === true) return SNAPSHOT_SILENT;
  } finally {
    clearTimeout(timer);
  }
  return { refusal: SNAPSHOT_UNREAD_SENTENCE, status: 503 };
}

/** How long an answer's preview waits to know what its request's council made of it: a line of it, and never a reason to wait. */
export const COUNCIL_LINE_READ_MS = 1500;
/** How long a council may still take, of a record or a plan that may not say its minutes. */
const withinText = ({ minutes }) => (Number.isSafeInteger(minutes) ? `within its ${plural(minutes, "minute")}` : "in its own time");
/**
 * Issue #1240 (the WorkTaskCalm card): what this answer is to the project's council, one line or none: that it counts in the shadow
 * record and whether the council would have chosen the same, or that the council still votes. `key` is the choice a person makes,
 * null for their own words, which no council chose. A record that is not read in time says nothing.
 */
async function councilLines(ctx, asks, key, rows = null) {
  const got = await snapshotOf(ctx, {}, COUNCIL_LINE_READ_MS);
  const record = (Array.isArray(got.snapshot?.parked) ? got.snapshot.parked : []).find(asks)?.council ?? null;
  if (record === null || record.taken || typeof record.project !== "string") return [];
  // One whose worker is gone finishes nothing, so it is nothing to wait for or to say here (`councilStands`).
  if (record.state === "voting") {
    return ["overdue", "decided"].includes(councilStands(record, ctx.now())) ? [] : [`${record.project}'s council votes on it now and finishes ${withinText(record)}: its votes stay beside your answer as advice.`];
  }
  if (record.state !== "finished" || record.mode !== "shadow") return [];
  // A set counts whole (issue #1566): one other choice, or words of their own, is one miss. One that asks something back counts neither way.
  if (Array.isArray(record.questions)) {
    if (rows === null || record.questions.some((q) => q.would === null) || !record.questions.every((q) => rows.some((row) => row?.key === q.key && (row.choice !== undefined || row.words !== undefined)))) return [];
    const others = record.questions.flatMap((q, i) => (rows.find((row) => row.key === q.key).choice === q.would ? [] : [String(i + 1)]));
    return [`Counts in ${record.project}'s shadow record: its council would choose ${others.length === 0 ? "the same on every question" : `another on question ${others.join(", ")}, so it counts as a miss`}.`];
  }
  if (typeof record.would !== "string" || key === null) return [];
  return [`Counts in ${record.project}'s shadow record: its council would choose ${record.would === key ? "the same" : "another"}.`];
}
/** A preview's lines with the council's before the last, which says how the answer is audited. */
const beforeLast = (lines, more) => [...lines.slice(0, -1), ...more, ...lines.slice(-1)];

/**
 * A fleet switch's snapshot (issue #1072): none at all where the reader already knows Valkey is silent (`knownSilent`,
 * the page the switch was pressed on could not read the fleet), else `FLEET_SWITCH_READ` under `timeoutMs`. A fleet
 * without `knownSilent` (a test's) is read as before.
 */
function switchSnapshotOf(ctx, timeoutMs = SNAPSHOT_TIMEOUT_MS) {
  if (typeof ctx.a.fleet?.knownSilent === "function" && ctx.a.fleet.knownSilent() === true) return SNAPSHOT_SILENT;
  return snapshotOf(ctx, FLEET_SWITCH_READ, timeoutMs);
}

/**
 * The line a paid preview adds when a run like its own is already queued or running, or could not be looked for
 * (issue #961, the read model's `alreadyQueuedLine`): a warning in the preview's own text, never a refusal.
 */
const alreadyLine = (ctx, what, already, counts = false, fork = false) => (typeof ctx.a.rm?.alreadyQueuedLine === "function" ? ctx.a.rm.alreadyQueuedLine(what, already, { counts, ...(fork ? { fork } : {}) }) : null);

/** The line a re-run's or a fork's preview adds where whether the run still goes on was not read (issue #1360), or none. */
const goesOnUnread = (ctx, jobId, read) => (read?.goesOnUnread === true && typeof ctx.a.rm?.goesOnUnreadLine === "function" ? [ctx.a.rm.goesOnUnreadLine(jobId)] : []);

/** What a paid start that queued nothing adds once its count against the hour was made: nothing is given back. */
export const START_USED = "One start of this hour's dispatch_run allowance was used.";

/** A funnel's answer in the pipeline's three shapes. */
function funnelResult(res, okFields = {}) {
  if (res?.ok) return { ok: true, ...okFields, ...(res.touchWarning || res.warning ? { touchWarning: "touch-tracking-incomplete" } : {}) };
  // A refusal that came after the write was sent (`partial`) keeps that mark, so the confirm never says nothing changed.
  const marked = (invalid) => (res.partial === true ? { invalid, partial: true } : { invalid });
  if (typeof res?.invalid === "string") return marked(res.invalid);
  if (typeof res?.refusal === "string") return marked(res.refusal);
  if (typeof res?.refused === "string") return marked(res.refused);
  // A funnel whose write Valkey took and did not answer says so itself, as `{ invalid, partial }` (above): "unreachable"
  // is only ever a write that was not sent.
  if (res?.unreachable !== undefined) return { unreachable: true };
  return { invalid: "the write was refused" };
}

/** The deployment's settings overlay now (for a paid action's reserve), `{}` when it does not load. */
function overlayOf(ctx) {
  try {
    return ctx.a.rm.readSettingsView({ settingsFile: ctx.a.paths.settingsFile, fs: ctx.fs })?.overlay ?? {};
  } catch {
    return {};
  }
}

/** The allocation envelope as read now: `{ read }` with `read.envelope`, or `{ refusal }`. */
function envelopeNow(ctx) {
  const { rm, paths, env } = ctx.a;
  const maxCostMicros = rm.envelopeJobCap({ settingsFile: paths.settingsFile, env, fs: ctx.fs });
  const read = rm.readEnvelope({ envelopeFile: paths.envelopeFile, projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, maxCostMicros, fs: ctx.fs });
  if (read?.envelope) return { read };
  const why = typeof ctx.a.envelopeProblem === "function" ? ctx.a.envelopeProblem(read ?? {}) : "there is no allocation envelope to apply against (PI_ENVELOPE_FILE)";
  return { refusal: why, status: 409 };
}

/** The host name an allocation audit row of this console carries: the deployment's worker name, else the console's. */
function allocHost(ctx) {
  const name = ctx.a.env?.PI_WORKER_NAME;
  return typeof name === "string" && name !== "" ? name : String(ctx.a.host ?? "console");
}

/** How long a delete's preview waits for the read of which jobs in line are its automation's (`readTriggerSkew`'s own bound). */
export const DELETE_LINE_READ_MS = 2500;

/** What a delete's preview says when the jobs in line could not all be read: it cancels what it lists, so it lists them all or none. */
export const DELETE_LINE_UNREAD = "not every job in line could be read, so the tasks this delete would cancel are not all known; nothing was changed. Try again";

/** The same of a starter's Undo (issue #1543), which removes several automations at once. */
export const UNDO_LINE_UNREAD = "not every job in line could be read, so the tasks this Undo would cancel are not all known; nothing was changed. Try again";
export const UNDO_LINE_MOVED = "what waits in line for its automations changed since the preview, so it would cancel what you did not read; nothing was changed. Preview the Undo again";

/** What its Confirm says when what waits in line is not what its preview listed. */
export const DELETE_LINE_MOVED = "what waits in line for it changed since the preview, so it would cancel what you did not read; nothing was changed. Preview the delete again";

/** A newline in markup: a line break the html builder keeps, since it takes control bytes out of every value. */
const NEWLINE = html`\n`;

/** A job in line as a delete's preview names it: its task where the queue says one, else its id. */
const lineJobName = (row) => { const target = typeof row.target === "string" && row.target !== "" ? row.target : typeof row.item === "string" && row.item.includes(":") ? row.item.slice(row.item.indexOf(":") + 1) : null; return target === null ? row.jobId : `${shortItem(target)} (${row.jobId})`; };

/** A planner's refusal inside a preview that changes nothing yet: without its own "nothing was changed". */
const keptWhy = (text) => String(text).replace(/;?\s*nothing was changed\.?$/i, "");

/** The snapshot a delete reads its line from: with the jobs in line, which a snapshot leaves out unless asked, read now. */
const lineSnapshotOf = (ctx) => snapshotOf(ctx, { waiting: true, freshWaiting: true });

/**
 * What waits in line for the automation at `at`, read as the worker would judge it: the snapshot's line through the skew read
 * (`readTriggerSkew` by the entry, `byEntry`: a job of it wherever its row number now points, and one its row's number matched
 * that another entry queued named apart, by the worker's `isForgeTriggerOf` and `isCronTriggerOf`).
 * `{ local }` for a command on a forge event, whose generations its worker retires; `{ refusal }` where the line was not read
 * whole; else `{ rows, mine, others }`, each row with what the queue says of it. `read` is the snapshot of
 * `lineSnapshotOf` that several of them share, else it takes its own.
 */
async function deleteLineOf(ctx, at, entry, read = null) {
  if (entry?.run?.kind === "local" && entry?.on?.type !== "cron") return { local: true, rows: [], mine: [], others: [], alike: [], orphans: [] };
  const s = read ?? await lineSnapshotOf(ctx);
  if (!s.snapshot) return s;
  const waiting = s.snapshot.waiting;
  if (!waiting || waiting.unreachable) return { refusal: DELETE_LINE_UNREAD, status: 503 };
  let skew = null;
  try { skew = typeof ctx.a.fleet.triggerSkew === "function" ? await ctx.a.fleet.triggerSkew(at, waiting, { timeoutMs: DELETE_LINE_READ_MS, byEntry: true }) : null; } catch { skew = null; }
  if (skew === null || skew.incomplete === true || !Array.isArray(skew.queued)) return { refusal: DELETE_LINE_UNREAD, status: 503 };
  const byId = new Map((waiting.rows ?? []).map((r) => [r?.jobId, r]));
  const rows = skew.queued.filter((r) => typeof r?.jobId === "string").map((r) => ({ ...byId.get(r.jobId), ...r }));
  return { snapshot: s.snapshot, rows, mine: rows.filter((r) => r.own !== false), others: rows.filter((r) => r.own === false && r.alike !== true && r.orphan !== true), alike: rows.filter((r) => r.alike === true), orphans: rows.filter((r) => r.orphan === true) };
}

/**
 * What becomes of an automation's own jobs in line (`mine`) when it goes: each as the queued cancel finds it now, cancelled at the
 * Confirm where it may be, else `kept` with why not; `ends` what a cancel ends with it. `{ refusal }` where a plan got no answer:
 * the preview cannot say what the Confirm would do with that job.
 */
async function lineCancelsOf(ctx, mine) {
  const cancels = [];
  const kept = [];
  const ends = [];
  for (const row of mine) {
    let res = null;
    try { res = await ctx.a.rm.planCancelQueued({ url: ctx.a.paths.valkeyUrl, jobId: row.jobId, queue: typeof row.queue === "string" ? row.queue : null }); } catch { res = null; }
    if (res?.plan && typeof res.plan.queue === "string") {
      cancels.push({ jobId: row.jobId, queue: res.plan.queue, name: lineJobName(row), expect: { queue: res.plan.queue, attemptsMade: res.plan.attemptsMade, stalledCounter: res.plan.stalledCounter } });
      ends.push(...cancelEndsLines(res.plan, ctx));
    } else if (typeof res?.refusal === "string" && res?.unreachable === undefined) kept.push(`${lineJobName(row)} is not cancelled: ${keptWhy(res.refusal)}`);
    else return { refusal: DELETE_LINE_UNREAD, status: 503 };
  }
  return { cancels, kept, ends };
}

/** The jobs beside an automation's own that its delete does not cancel, each named with why: `[jobId, line, no automation's]`. */
const lineKeptOf = (line) => [
  ...line.others.map((r) => [r.jobId, `${lineJobName(r)} was queued by an entry this row no longer holds, as it stood before an edit or before a row above it was deleted: it is not cancelled`]),
  // Issue #1359 row 4: a job this automation and another alike both match may be either's: never cancelled for it.
  ...line.alike.map((r) => [r.jobId, r.owners?.length === 1 ? `${lineJobName(r)} fits this automation, but the file changed since and does not say whether it queued it: it is not cancelled, and may still run` : `${lineJobName(r)} matches this automation and another one alike, so it may be the other's: it is not cancelled, and may still run`]),
  // A job no entry in the file matches (its entry deleted, or edited since it was queued): every delete names it, as nobody's.
  ...line.orphans.map((r) => [r.jobId, `${lineJobName(r)} matches no automation in the file; it is not cancelled and may still run`, true]),
];

/** One more run that waits for a person, as a delete's preview says it. */
const askingLine = (r) => `${typeof r.target === "string" ? `${shortItem(r.target)} (${r.jobId})` : r.jobId} waits for a person: its question or approval ends with the automation, and an answer starts no run`;

/** The jobs a preview listed, as its Confirm compares them. */
const listedOf = (rows) => [...new Set(rows.map((r) => r.jobId))].sort();

/**
 * Cancel what a preview listed, after the file was written, each through the queued cancel's own confirm (`cancelQueuedJob`, held to
 * what the preview found): what its banner and its audit row say, or `{}` for none. One that could not be cancelled may still run.
 */
async function cancelListed(ctx, cancels) {
  const missed = [];
  let done = 0;
  for (const c of cancels) {
    let out;
    try { out = await ctx.a.rm.cancelQueuedJob({ url: ctx.a.paths.valkeyUrl, jobId: c.jobId, expect: c.expect }); } catch { out = { unreachable: true }; }
    if (out?.ok) done += 1;
    else missed.push(`${c.name} ${typeof out?.invalid === "string" ? `was not cancelled (${keptWhy(out.invalid)})` : "may not have been cancelled: Valkey did not answer"} and may still run`);
  }
  if (cancels.length === 0) return {};
  const counted = `cancelled ${done} of ${plural(cancels.length, "task")} in line`;
  return { auditNote: counted, ...(missed.length > 0 ? { note: `${counted}: ${missed.join("; ")}` } : { says: `${counted.charAt(0).toUpperCase()}${counted.slice(1)}.` }) };
}

/**
 * Issue #1543: what waits in line for the automations a starter's Undo removes (`indexes`, their rows in the file), by the rules of
 * one automation's Delete: `{ line, lines }`, what the Confirm needs and what the preview says, or `{ refusal }`. A job is named
 * once, however many of the rows its read finds it at, and never as kept where another of them cancels it. One that two
 * automations alike match (`alike`) is theirs together where the Undo removes every one of them: nothing it may belong to stays.
 */
async function undoLineOf(ctx, entries, indexes) {
  const removed = [...indexes].sort((a, b) => a - b);
  const unread = { refusal: UNDO_LINE_UNREAD, status: 503 };
  const read = removed.some((at) => !(entries[at]?.run?.kind === "local" && entries[at]?.on?.type !== "cron")) ? await lineSnapshotOf(ctx) : null;
  if (read !== null && !read.snapshot) return read;
  const found = [];
  const seen = new Set();
  for (const at of removed) {
    const line = await deleteLineOf(ctx, at, entries[at], read);
    if (line.refusal) return unread;
    const wholly = (r) => Array.isArray(r.owners) && r.owners.length > 0 && r.owners.every((i) => removed.includes(i));
    const mine = [...line.mine, ...line.alike.filter(wholly)].filter((r) => !seen.has(r.jobId));
    for (const r of mine) seen.add(r.jobId);
    const plan = await lineCancelsOf(ctx, mine);
    if (plan.refusal) return unread;
    found.push({ at, name: automationName(entries[at], at, () => `trigger row ${at + 1}`), forge: entries[at]?.on?.type !== "cron" && line.local !== true, line, ...plan });
  }
  const cancels = found.flatMap((f) => f.cancels);
  const rest = found.filter((f) => f.cancels.length === 0 && f.line.local !== true).length;
  const lines = [];
  for (const f of found) {
    if (f.line.local) lines.push(`${f.name}: a generation of its command in line is retired by its worker before another container starts`);
    if (f.cancels.length > 0) lines.push(`${f.name}: cancels ${f.cancels.length === 1 ? "the task" : `the ${f.cancels.length} tasks`} in line, ${f.cancels.map((c) => c.name).join(", ")}${f.forge ? `. ${f.cancels.length === 1 ? "Its issue stays open" : "Each issue stays open"}, with what started it` : ""}`);
    for (const line of f.kept) lines.push(`${f.name}: ${line}`);
    for (const [jobId, line, nobodys] of lineKeptOf(f.line)) {
      if (seen.has(jobId)) continue;
      seen.add(jobId);
      lines.push(nobodys ? line : `${f.name}: ${line}`);
    }
  }
  if (rest > 0) lines.push(cancels.length === 0 ? "No task of its automations is in line that it cancels" : `No task of its ${rest === 1 ? "other automation" : `other ${rest} automations`} is in line that it cancels`);
  lines.push(...new Set(found.flatMap((f) => f.ends)), "Tasks that started finish");
  lines.push(...new Set(found.flatMap((f) => askingRunsOf(ctx, f.line.snapshot ?? null, f.at).map(askingLine))));
  if (entries.some((_, i) => i > removed[0] && !removed.includes(i))) lines.push("The rows below move up, so their addresses change. Questions and approvals that their runs wait for end too: they name the row their automation stood at");
  return { lines, line: { cancels, listed: listedOf(found.flatMap((f) => f.line.rows)), removed: found.filter((f) => f.line.local !== true).map((f) => ({ at: f.at, entry: entries[f.at] })) } };
}

/** Whether what waits in line for them is still what the Undo's preview listed: null, or why its Confirm refuses. */
async function undoLineMoved(ctx, line) {
  if (line.removed.length === 0) return null;
  const read = await lineSnapshotOf(ctx);
  const rows = [];
  for (const { at, entry } of line.removed) {
    const again = read.snapshot ? await deleteLineOf(ctx, at, entry, read) : read;
    if (again.refusal) return UNDO_LINE_UNREAD.replace(/ Try again$/, " Preview the Undo again");
    rows.push(...again.rows);
  }
  return JSON.stringify(listedOf(rows)) === JSON.stringify(line.listed) ? null : UNDO_LINE_MOVED;
}

/** The same for the setup talk's Undo (issue #1762), by the names of the starters it added. */
const setupUndoLine = {
  async plan(ctx, names) {
    const none = { line: null, lines: [] };
    const there = (ctx.a.starters?.listApplied?.() ?? []).map((s) => s.name), mine = names.filter((n) => there.includes(n));
    if (mine.length === 0) return none;
    let entries = null;
    const indexes = [];
    for (const name of mine) {
      const out = await ctx.a.starters.preview("starter-undo", { names: [name] }, { surface: "console", role: ctx.session?.role });
      if (!out.plan) return out;
      entries ??= JSON.parse(out.beforeText).triggers;
      indexes.push(...out.payload.removeTriggers);
    }
    if (indexes.length === 0) return none;
    const got = await undoLineOf(ctx, entries, indexes);
    // `removes`, the digests of the automations that go: what a start that no machine took yet names.
    return got.line ? { ...got, removes: indexes.map((index) => automationDigest(asWritten(entries[index]))) } : { refusal: got.refusal ?? UNDO_LINE_UNREAD, status: got.status ?? 503 };
  },
  moved: async (ctx, line) => (line === null ? null : undoLineMoved(ctx, line)),
  cancel: async (ctx, line) => (line === null ? {} : cancelListed(ctx, line.cancels)),
};

/** The runs of the automation that wait for a person now: a question or an approval its deletion ends (`triggerDetailOf`). */
function askingRunsOf(ctx, snapshot, at) {
  let d = null;
  try { d = typeof ctx.a.rm.triggerDetailOf === "function" ? ctx.a.rm.triggerDetailOf(snapshot, at, { now: ctx.now() }) : null; } catch { d = null; }
  return (Array.isArray(d?.history) ? d.history : []).filter((r) => ["awaiting-input", "awaiting-approval"].includes(outcomeKey(r?.outcome, recordReason(r))));
}

/**
 * Delete an automation from its History tab (issue #1359, the owner's decision 4 of 15 Dec, and the one way to delete one since
 * row 4): no Undo, so its preview holds the lines it deletes, to copy back, names the tasks in line it cancels and the runs that
 * wait for a person, whose questions and approvals end with it. A person's alone: no tool, no agent token and no card of the
 * fleet chat (`action-policy.mjs`). Audited as `trigger-delete`, as the delete it replaced is.
 *
 * Its Confirm reads the line again before it writes, and refuses where it differs from what the preview listed, then writes the
 * file and cancels each listed job through the queued cancel's own confirm (`cancelQueuedJob`, held to what the preview found),
 * and says how many it cancelled. A job left in line is refused by its worker once its automation is gone (issue #1542), but not one a
 * worker takes before it reads the file again, nor one an older release queued or takes: so one that could not be cancelled may
 * still run, and the banner says so.
 */
function automationDeleteAction() {
  return {
    name: "automation-delete",
    kind: "trigger-delete",
    paid: false,
    bulk: false,
    movesTask: true,
    forgetsQuestions: true,
    needs: Object.freeze([...FILE_NEEDS, "fleet"]),
    async preview(body, ctx) {
      const at = index(body);
      const got = planned(planAutomationDelete({ index: at, pageDigest: str(body, "pageDigest", { required: true, max: 64 }), paths: ctx.a.paths, fs: ctx.fs }));
      if (!got.plan) return got;
      const p = got.plan;
      const line = await deleteLineOf(ctx, at, p.entry);
      if (line.refusal) return line;
      const plan = await lineCancelsOf(ctx, line.mine);
      if (plan.refusal) return plan;
      const { cancels, kept, ends } = plan;
      const forge = p.type !== "cron" && !line.local;
      const asking = askingRunsOf(ctx, line.snapshot ?? null, at);
      const later = p.count > p.index + 1;
      const lines = [
        cancels.length > 0 ? `Cancels ${cancels.length === 1 ? "the task" : `the ${cancels.length} tasks`} in line: ${cancels.map((c) => c.name).join(", ")}.${forge ? ` ${cancels.length === 1 ? "Its issue stays open" : "Each issue stays open"}, with what started it` : ""}` : line.local ? "A generation of its command in line is retired by its worker before another container starts" : "No task of it is in line, so nothing is cancelled",
        ...[...new Set(ends)],
        ...kept,
        ...lineKeptOf(line).map(([, said]) => said),
        "Tasks that started finish",
        ...asking.map(askingLine),
        renumberedLine(p.index, p.count),
        later ? "Questions and approvals that the later rows' runs wait for end too: they name the row their automation stood at" : null,
        p.grant ? "Its merge grant goes with it" : null,
        ...p.repairs,
        "Audited as trigger-delete, with your name",
      ].filter((l) => l !== null);
      const res = await fileChange(ctx, { target: ctx.a.paths.triggersPath, expect: p.expect, summary: [p.title, ...lines], run: (fs, exp) => writeTriggersOf(p, ctx, { fs, expect: exp }), payload: { cancels, listed: listedOf(line.rows), local: line.local === true, index: at, entry: p.entry }, plan: p });
      if (res.refusal || res.unchanged) return res;
      // The lines it deletes, whole, in place of the file's diff: the preview's way back, with a Copy where the browser can copy.
      // Each line a text of its own with a newline between, written in the markup itself: a newline inside a value is a control
      // byte, which every value the console draws has taken out.
      const shown = entryLinesText(p.entry).split("\n").map((l, i) => html`${i > 0 ? NEWLINE : null}${l}`);
      return { ...res, diff: html`<pre class="sk-yaml" aria-label="The lines it deletes from triggers.json, whole"><code>${shown}</code></pre><div class="tk__acts"><button class="btn btn--sm" type="button" data-copy hidden>Copy</button></div>` };
    },
    async apply(entry, ctx) {
      // The line again, before anything is written: a job queued since, or one gone, makes what the person read untrue.
      if (entry.payload.local !== true) {
        const again = await deleteLineOf(ctx, entry.payload.index, entry.payload.entry);
        if (again.refusal) return { invalid: `${DELETE_LINE_UNREAD.replace(/; nothing was changed\. Try again$/, "")}; nothing was changed. Preview the delete again` };
        if (JSON.stringify(listedOf(again.rows)) !== JSON.stringify(entry.payload.listed ?? [])) return { invalid: DELETE_LINE_MOVED };
      }
      const res = await applyFile({ ...entry, action: "automation-delete" }, ctx);
      if (!res.ok) return res;
      return { ok: true, ...(await cancelListed(ctx, entry.payload.cancels ?? [])) };
    },
  };
}

// ---- the actions -------------------------------------------------------------------------------------------------------

const FILE_NEEDS = Object.freeze(["rm", "plans", "paths"]);
const JOB_NEEDS = Object.freeze(["rm", "paths"]);
const FLEET_NEEDS = Object.freeze(["fleet"]);

/** What the console's trigger add calls itself in a planner's refusal (`planTriggerAdd`'s `tool`). */
export const TRIGGER_FORM = "this form";

/**
 * A file action: `build(body, ctx)` returns a planner's result (`{ plan }` with `mutate`/`expect`/`title`/`summary`, or
 * `{ refusal }`), `target(ctx)` the file, and `write(plan, ctx, { fs, expect })` the funnel call. `bar(plan)`, when
 * given, is the bar's lines in place of the planner's (the same words, with markup: a change's values in bold), and
 * `unchanged(plan)` what the no-change bar says beyond `UNCHANGED` (`{ unchanged, unchangedHtml }`).
 */
function fileAction({ name, kind, build, target, write, bar = null, unchanged = null, privateResolvers = false, after = null, keep = null, movesTask = false }) {
  return {
    name,
    kind,
    paid: false,
    bulk: false,
    ...(movesTask && { movesTask }),
    needs: FILE_NEEDS,
    async preview(body, ctx) {
      const resolverPaths = privateResolvers ? resolverPathsOf(ctx, body, name.endsWith("-add")) : [];
      const shown = (text) => privateResolvers ? resolverTextShown(text, resolverPaths) : text;
      const got = planned(await build(body, ctx));
      if (!got.plan) return got.refusal ? { ...got, refusal: shown(got.refusal) } : got;
      const p = got.plan;
      const file = target(ctx);
      const expect = Array.isArray(p.expect) ? p.expect : ctx.a.rm.writeInputs({ paths: [file], fs: ctx.fs });
      const result = await fileChange(ctx, { target: file, expect, summary: [p.title, ...(Array.isArray(p.summary) ? p.summary : []), ...(privateResolvers ? [`Audited as ${kind}.`] : [])].map(shown), run: (fs, exp) => write(p, ctx, { fs, expect: exp }), payload: { ...(privateResolvers ? { resolverPaths } : {}), ...(typeof keep === "function" ? { kept: keep(p) } : {}) }, plan: p, unchanged, barLines: typeof bar === "function" ? bar(p) : null });
      return result.refusal ? { ...result, refusal: shown(result.refusal) } : result;
    },
    async apply(entry, ctx) {
      const result = await applyFile({ ...entry, action: name }, ctx);
      if (result?.ok && typeof after === "function") await after(entry, ctx);
      return privateResolvers && result.invalid ? { ...result, invalid: resolverTextShown(result.invalid, [...(entry.payload.resolverPaths ?? []), ...resolverPathsOf(ctx)]) } : result;
    },
  };
}

/** Raw paths known to the resolver planner, retained only on its server-side ticket for a refusal at confirm. */
function resolverPathsOf(ctx, body = {}, withInput = false) {
  const paths = Object.values(ctx.a.paths ?? {}).filter((v) => typeof v === "string" && (v.startsWith("/") || /^[A-Za-z]:[\\/]/.test(v)));
  if (withInput && typeof body.path === "string" && /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(body.path)) paths.push(body.path);
  const overlay = ctx.a.rm.readSettingsView({ settingsFile: ctx.a.paths.settingsFile, fs: ctx.fs })?.overlay ?? {};
  paths.push(...Object.values(overlay.secretProfiles ?? {}).filter((p) => typeof p === "string"));
  for (const profile of Object.values(overlay.secretBundles ?? {})) if (typeof profile?.path === "string") paths.push(profile.path);
  const env = ctx.a.env ?? {};
  paths.push(...Object.values(ctx.a.rm.envSecretProfiles?.(env.PI_SECRET_PROFILES)?.profiles ?? {}));
  for (const profile of Object.values(ctx.a.rm.envBundleProfiles?.(env.PI_SECRET_BUNDLES)?.profiles ?? {})) if (typeof profile?.path === "string") paths.push(profile.path);
  if (typeof env.PI_SECRET_RESOLVER_ROOTS === "string") paths.push(...delimitedList(env.PI_SECRET_RESOLVER_ROOTS));
  for (const path of [...paths]) { try { const real = ctx.fs.realpathSync(path); if (typeof real === "string") paths.push(real); } catch { /* The planner says when this host cannot judge a real path. */ } }
  return [...new Set(paths)];
}

/**
 * A setting's change as the bar draws it, `maxTurns: <b>30</b> to <b>40</b>`, then the rest of the planner's lines (a
 * dollar key's warning); and the no-change bar's words for it, the key as code and the value the file holds.
 */
const settingBar = (p) => [html`${changesHtml(p.changes)}`, ...(Array.isArray(p.summary) ? p.summary.slice(1) : [])];
function settingUnchanged(p) {
  const said = p.unset ? "is not set" : `is ${String(p.value)}`;
  return { unchanged: `${UNCHANGED}: ${p.key} ${said}`, unchangedHtml: html`The file already says this: <span class="code">${p.key}</span> ${said}.` };
}

/** The deployment's paths, with the pause-windows file the console's config names when the paths leave it out. */
const pausePath = (ctx) => ctx.a.paths?.pauseWindowsPath ?? ctx.config.pauseWindowsPath;
const shownDir = (ctx) => ({ deploymentDir: ctx.config?.dir ?? null });
/** The deployment's own turns and dollar cap as they apply now, the settings file over its environment; undefined where not known here. */
function deploymentLimits(ctx) {
  const overlay = overlayOf(ctx) ?? {};
  const of = (key) => overlay[key] ?? ctx.a.rm.settingUnder?.(key, ctx.a.env ?? {}, { ...shownDir(ctx), fs: ctx.fs });
  return { maxTurns: of("maxTurns"), maxCostUsd: of("maxCostUsd") };
}

/**
 * Issue #1252: a preview's lines for the models a change names that this console's host binds to a ChatGPT sign-in whose
 * Codex catalog does not offer them (`catalogNotes`); none when nothing here is bound so, or the inventory is unread.
 */
function catalogNotesOf(refs, ctx, candidates = [], scopeWide = [], resident = null) {
  if (refs.length === 0 && candidates.length === 0 && scopeWide.length === 0) return [];
  // `a.catalogHeld` replaces the inventory read in the tests, as the console's other reads are replaced.
  const held = typeof ctx.a?.catalogHeld === "function" ? ctx.a.catalogHeld() : heldForNotes({ deploymentDir: ctx.config?.dir ?? null, env: ctx.a?.env ?? {}, fs: ctx.fs });
  return catalogNotes(refs, { held, candidates, scopeWide, resident });
}
/** The models of the shared pools a run names (issue #1683), none where the triggers file does not read: the plan it stands in says that. */
function sharedPoolModels(run, ctx) {
  if (poolsNamedBy(run).length === 0) return [];
  try { return modelsOfPools(run, reserveInputs(ctx).pools().modelPools); } catch { return []; }
}
/** A trigger's run: its main model or its pool's, allowed list and fallbacks, as `provider/model` refs. */
function runCatalogNotes(run, ctx) {
  const main = typeof run?.provider === "string" && typeof run?.model === "string" && !run.model.startsWith("role:") ? [`${run.provider}/${run.model}`] : [];
  return catalogNotesOf([...main, ...(Array.isArray(run?.models) ? run.models : []), ...(Array.isArray(run?.fallbackModels) ? run.fallbackModels : []), ...(Array.isArray(run?.modelSelection?.candidates) ? run.modelSelection.candidates : []), ...sharedPoolModels(run, ctx)], ctx);
}
/** A trigger edit's plan with its notes: the provider and model it sets, when it sets both. */
/**
 * Issue #1456: what the Confirm of a proposal that lifts a limit says, a tool's add or edit as the Edit tab's own: the widening
 * (`capWidens`, the plan's `widens`), what still stops a run (`noLimitConfirmLines`, of the deployment as this host reads it and of
 * the automation's own run), and that a person confirms it. Nothing where the run keeps its limits.
 */
function noLimitProposalLines(run, widens, ctx) {
  const turns = isNoLimit(run?.maxTurns);
  const dollars = isNoLimit(run?.maxCostUsd);
  let facts = {};
  try {
    facts = turns || dollars ? noLimitFacts(ctx.a.env ?? {}, overlayOf(ctx)) : {};
  } catch {
    facts = {};
  }
  return [
    ...(typeof widens === "string" && widens !== "" ? [`This widens what its jobs may do: ${widens}.`] : []),
    ...noLimitConfirmLines({ turns, dollars, facts, own: run ?? {} }),
    ...(turns || dollars ? [`${NO_LIMIT_WORDS.agent}: this Confirm is yours.`] : []),
  ];
}

/** A tool's edit with the lines above added to its summary, where it lifts a limit, widens one or sets a job's size. */
function withNoLimitLines(result, ctx) {
  const p = result?.plan;
  if (!p) return result;
  // Issue #1610: and what a new job size takes of a machine.
  const lines = [...noLimitProposalLines(p.runAfter ?? {}, p.widens, ctx), ...(p.sizeLines ?? [])];
  return lines.length === 0 ? result : { ...result, plan: { ...p, summary: [...(Array.isArray(p.summary) ? p.summary : []), ...lines] } };
}

function withCatalogNotes(result, ctx) {
  const ref = result?.plan?.ref;
  if (typeof ref?.provider !== "string" || typeof ref?.model !== "string") return result;
  const notes = catalogNotesOf([`${ref.provider}/${ref.model}`], ctx);
  return notes.length === 0 ? result : { ...result, plan: { ...result.plan, summary: [...(Array.isArray(result.plan.summary) ? result.plan.summary : []), ...notes] } };
}

/** The settings overlay's secret profiles now (names to resolver paths; never a reference or a value). */
function profilesOf(ctx) {
  const view = ctx.a.rm.readSettingsView({ settingsFile: ctx.a.paths.settingsFile, fs: ctx.fs });
  return { ...(view?.overlay?.secretProfiles ?? {}) };
}

/** The settings overlay's bundle resolvers now (issue #704; names to `{ path, format }`, never a reference or a value). */
function bundleProfilesOf(ctx) {
  return ctx.a.rm.overlayBundleProfiles(ctx.a.rm.readSettingsView({ settingsFile: ctx.a.paths.settingsFile, fs: ctx.fs }));
}

/** The triggers-file bundle ids that name bundle profile `name`, for the removal's confirm; null when unreadable. */
function bundlesNaming(ctx, name) {
  const t = typeof ctx.a.paths.triggersPath === "string" ? ctx.a.rm.readTriggers({ triggersPath: ctx.a.paths.triggersPath, fs: ctx.fs }) : { missing: true };
  if (t?.invalid || t?.unreadable) return null;
  return Array.isArray(t?.secretBundles) ? t.secretBundles.filter((b) => b.profile === name).map((b) => b.id) : [];
}

/**
 * The whole pause-windows list, #640's reference write, kept as an action: `POST /api/pause-windows/preview|confirm`
 * stay its aliases (DES-OPERATOR-CONSOLE). It validates through the loader's own parser and serializes through
 * `pauseWindowsText`, the one serializer `writePauseWindows` uses too, so its after digest is the written file's, other
 * top-level keys carried included (issue #761); its responses keep `before` and `after`. A window's fields are the
 * parser's own list (`PAUSE_WINDOW_FIELDS`), and a file written by a newer pi-dispatch is refused at the preview, in
 * `writePauseWindows`' words.
 */
const pauseWindowsWhole = {
  name: "pause-windows",
  kind: "pause-windows-set",
  paid: false,
  bulk: false,
  needs: [],
  async preview(body, ctx) {
    if (!Array.isArray(body.windows)) return { refusal: "send {\"windows\": [...]} with the whole new list of pause windows" };
    const shape = pauseListShapeRefusal(body.windows);
    if (shape) return { refusal: `${shape}; nothing was changed` };
    const path = ctx.config.pauseWindowsPath;
    const snap = readNow(ctx.fs, path);
    if (snap.refusal) return snap;
    // As writePauseWindows reads it: a preview that read a stray comma as no windows said "0 windows now" over a full file.
    const held = heldPauseWindows(snap.text, path);
    const { doc, windows: before } = held;
    const newer = pauseWindowsNewerRefusal(doc, path);
    if (newer) return { refusal: newer, status: 409 };
    if (held.problem) return { refusal: `${held.problem}; nothing was changed. Fix the file, or move it aside to start from an empty one` };
    const afterText = pauseWindowsText(doc, body.windows);
    try {
      parsePauseWindows(afterText, path);
    } catch (e) {
      return { refusal: `${e?.message ?? "the pause windows are not valid"}; nothing was changed` };
    }
    const beforeDigest = digestOf(snap.text);
    const afterDigest = digestOf(afterText);
    if (beforeDigest === afterDigest) return { unchanged: UNCHANGED, extra: { before, after: body.windows } };
    return {
      target: path,
      payload: { windows: body.windows },
      expect: [{ path, text: snap.text }],
      summary: ["Replace the pause windows", `${plural(before.length, "window")} now, ${body.windows.length} after`],
      diff: diffHtmlOf(snap.text, afterText, { file: path }),
      beforeDigest,
      afterDigest,
      beforeText: snap.text,
      extra: { before, after: body.windows },
    };
  },
  apply(entry, ctx) {
    const res = ctx.deps.writePauseWindows({ pauseWindowsPath: entry.target, mutate: () => entry.payload.windows.map((w) => ({ ...w })), fs: ctx.fs, expect: entry.expect });
    return res?.ok ? { ok: true } : { invalid: String(res?.invalid ?? "the write was refused") };
  },
};

/** The pause-window fields a form sends, as the tool takes them. */
function pauseFields(body) {
  const f = {};
  for (const k of ["scope", "from", "to", "tz", "dateFrom", "dateTo"]) {
    const v = str(body, k, { max: 4096 });
    if (v !== undefined) f[k] = v;
    // Issue #1362: a field a person emptied, which an edit then takes off the window.
    else if (body[k] === null && !["scope", "from", "to"].includes(k)) f[k] = null;
  }
  if (body.days === null) f.days = null;
  if (body.days !== undefined && body.days !== null && body.days !== "") {
    if (typeof body.days === "string") f.days = body.days.split(/[\s,]+/).filter(Boolean);
    else if (Array.isArray(body.days) && body.days.every((d) => typeof d === "string")) f.days = body.days;
    else throw new BadRequest("days must be a list of weekday names");
  }
  return f;
}

const writePause = (p, ctx, { fs, expect }) => ctx.deps.writePauseWindows({ pauseWindowsPath: pausePath(ctx), mutate: p.mutate, fs, expect });
const writeTriggersOf = (p, ctx, { fs, expect }) => ctx.a.rm.writeTriggers({ triggersPath: ctx.a.paths.triggersPath, mutate: p.mutate, ...(p.mutateDocument ? { mutateDocument: p.mutateDocument } : {}), fs, expect });
const writeSettingsOf = (p, ctx, { fs, expect }) => ctx.a.rm.writeSettings({ settingsFile: ctx.a.paths.settingsFile, mutate: p.mutate, fs, expect, ...(p.writeArgs ?? {}) });
const writeLimitsOf = (p, ctx, { fs, expect }) => ctx.a.rm.writeScopedLimits({ ...p.writeArgs, fs, expect });
const writeProjectsOf = (p, ctx, { fs, expect }) => ctx.a.rm.writeProjects({ ...p.writeArgs, fs, expect });

/** The members a project form sends: a list, or one name per line or comma. */
/**
 * Issue #1254: the row of the cron trigger that keeps `project`'s roadmap (`run.roadmap.project`), the first one the
 * triggers file holds, or a refusal that says what to add.
 */
function roadmapTriggerRow(ctx, project) {
  let triggers;
  try {
    triggers = JSON.parse(ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8"))?.triggers;
  } catch {
    return { refusal: "The triggers file could not be read, so Update now could not be previewed. Nothing was changed." };
  }
  const index = (Array.isArray(triggers) ? triggers : []).findIndex((t) => t?.on?.type === "cron" && t?.run?.roadmap?.project === project);
  return index < 0 ? { refusal: `No cron trigger keeps ${project}'s roadmap (run.roadmap with this project); add one, as examples/roadmap does. Nothing was changed.` } : { index };
}

/** An action whose preview is drawn as destructive where `wider` says so of its plan (issue #1311). */
function dangerWhen(wider, action) {
  return {
    ...action,
    async preview(body, ctx) {
      const out = await action.preview(body, ctx);
      return out?.plan && wider(out) ? { ...out, danger: true } : out;
    },
  };
}

/**
 * Issue #1363: a file action whose plan says it only narrows (`narrows`, planRoadmapSettings') answers its preview with `atOnce`,
 * which a form marked `data-at-once` confirms itself (script.mjs, "a press that applies at once"): every check, the audit row and
 * the Undo as for any other. A plan that widens, or says nothing, waits for a person's Confirm.
 */
function atOnceWhenNarrows(action) {
  return {
    ...action,
    async preview(body, ctx) {
      const out = await action.preview(body, ctx);
      return out?.plan?.narrows === true ? { ...out, extra: { ...out.extra, atOnce: true } } : out;
    },
  };
}
/**
 * Issue #1709: a project's switch in What pi may do here, off for good at the press with its Undo (`atOnce`), as its follow-ups and drafted
 * fixes are: off only takes something away from pi. On lets pi do more, so it waits for a person's Confirm.
 */
const atOnceWhenOff = (action) => ({
  ...action,
  async preview(body, ctx) {
    const out = await action.preview(body, ctx);
    return out?.plan ? { ...out, extra: { ...out.extra, atOnce: out.plan.on === false } } : out;
  },
});

/** The roadmap settings form's checkboxes and what each lets the flow do alone. Into Now and out of it are one (issue #1363). */
const ROADMAP_ALONE_BOXES = Object.freeze({ "alone-reorder": ["reorder"], "alone-next-later": ["next-later"], "alone-add-later": ["add-later"], "alone-now": ROADMAP_ALONE_NOW, "alone-drop": ["drop"] });
/**
 * Issue #1254: a `roadmap-settings` body as planRoadmapSettings' params. A form sends the alone checkboxes with
 * `aloneSet` (an unticked box sends nothing) and `clearGoals` to clear the goals (a blank control sends nothing); an
 * inverse or a tool sends `alone` as a list.
 */
function roadmapSettingsOf(body) {
  // Every key is read before any is judged, so a body is held to the whole list at once.
  const { clearGoals, goals, alone, aloneSet, nowLimit, movesPerUpdate, hour } = body;
  const numbers = { nowLimit, movesPerUpdate, hour };
  const boxes = Object.fromEntries(Object.keys(ROADMAP_ALONE_BOXES).map((box) => [box, body[box]]));
  const params = { id: str(body, "project", { required: true, max: 64 }) };
  const mode = str(body, "mode");
  if (mode !== undefined) params.mode = mode;
  if (clearGoals === true) params.goals = null;
  else if (goals !== undefined) {
    if (typeof goals !== "string") throw new BadRequest("goals must be text");
    params.goals = goals.replace(/\r\n?/g, "\n");
  }
  for (const key of ["nowLimit", "movesPerUpdate", "hour"]) {
    if (numbers[key] === undefined || numbers[key] === "") continue;
    const n = typeof numbers[key] === "string" ? Number(numbers[key]) : numbers[key];
    if (!Number.isSafeInteger(n)) throw new BadRequest(`${key} must be a whole number`);
    params[key] = n;
  }
  if (Array.isArray(alone)) params.alone = alone;
  else if (aloneSet === true || aloneSet === "1") params.alone = Object.entries(ROADMAP_ALONE_BOXES).filter(([box]) => boxes[box] === true).flatMap(([, changes]) => changes);
  return params;
}

function membersOf(body, required) {
  const v = body.members;
  if (v === undefined || v === null || v === "") {
    if (required) throw new BadRequest("members is required: at least one repository or folder");
    return undefined;
  }
  if (typeof v === "string") return v.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(v) && v.every((m) => typeof m === "string")) return v;
  throw new BadRequest("members must be a list of repositories or folders");
}

/** How long a switch waits to hear which machines read this file, before it goes on without: an off must work while Valkey does not. */
const SWITCH_HOSTS_READ_MS = 1_500;

/**
 * Whether each machine of the deployment reads an automation switched off (issue #1359): `{ refusal, status }`, or `{ notes, unread }`,
 * what the person who pressed has to know beside it, and of that what could not be read. A worker of an earlier release reads no file at the version the switch
 * needs and holds EVERY job until it is upgraded, which matters where this write is the one that raises it. A receiver or a
 * poller of one refuses the file, keeps the rules it had and goes on starting this very automation, where it is one it starts at
 * all (`takesIn`: a schedule is the worker's, and a receiver that serves another forge takes none of it in). Either refuses the
 * switch, named; a receiver or poller the automation is nothing to is named after the press, since it follows the file no more.
 * What cannot be read refuses nothing and is said: the switch is a way to stop, and doctor names such a machine too.
 */
async function switchReaders(out, ctx) {
  const { rm, paths } = ctx.a;
  const at = { url: paths.valkeyUrl, timeoutMs: SWITCH_HOSTS_READ_MS };
  const asked = (fn) => Promise.resolve().then(fn).catch(() => null);
  const [registry, intake] = await Promise.all([asked(() => rm.readHosts({ ...at, prune: false })), asked(() => rm.readIntake(at))]);
  const need = out.policyEvidence.after?.version ?? 1;
  const raises = need > (out.policyEvidence.before?.version ?? 1);
  const workers = (Array.isArray(registry?.hosts) ? registry.hosts : []).filter((host) => typeof host?.name === "string");
  const older = raises ? workers.filter((host) => !(Number(host.triggersVersion) >= need)).map((host) => host.name).sort() : [];
  const entry = out.plan.entry;
  const event = { type: entry.on?.type, forge: sourceForgeOf(entry) };
  const blindTo = (starts) => [["receiver", intake?.receivers], ["poller", intake?.pollers]].flatMap(([what, read]) => blindToSwitch(read?.hosts, (host) => starts(what, host)).map((name) => `the ${what} on ${name}`));
  const blind = blindTo((what, host) => takesIn(what, host, event));
  if (older.length > 0 || blind.length > 0) {
    const parts = [
      older.length > 0 ? `${older.join(", ")} ${older.length === 1 ? "does" : "do"} not read the triggers file at version ${need}, so every job there would wait and not this automation's alone` : null,
      blind.length > 0 ? `${blind.join(", ")} ${blind.length === 1 ? "does" : "do"} not read the switch, so ${blind.length === 1 ? "it" : "they"} would go on starting this automation` : null,
    ].filter(Boolean);
    const one = older.length + blind.length === 1;
    return { refusal: `this automation cannot be switched off yet: ${parts.join("; ")}. Upgrade and restart ${one ? "it" : "them"} first, or pause what you need to stop. Nothing was changed`, status: 409 };
  }
  const whole = Array.isArray(registry?.hosts) && !registry.incomplete && intake?.receivers?.complete === true && intake?.pollers?.complete === true;
  const machines = new Set([...workers, ...(intake?.receivers?.hosts ?? []), ...(intake?.pollers?.hosts ?? [])].map((host) => host?.name));
  const unread = whole ? [] : ["Which release each machine runs could not be read: one of an earlier release does not read the switch"];
  const left = raises ? blindTo((what, host) => !takesIn(what, host, event)) : [];
  const behind = left.length === 0 ? [] : [`T${left.join(", ").slice(1)} ${left.length === 1 ? "does" : "do"} not read a file at version ${need}, so ${left.length === 1 ? "it keeps" : "they keep"} the triggers of before until upgraded and restarted`];
  return { unread: [...behind, ...unread], notes: [...(machines.size === 1 && whole ? [] : ["Each machine with its own copy of the triggers file needs the same switch"]), ...behind, ...unread] };
}

/**
 * An automation's switch (issue #1359): `off` and nothing else of its entry. Off only stops new starts, so a press applies it
 * at once, with its Undo (`atOnce`); on starts paid runs again, so its preview says what each may cost and waits.
 */
function triggerSwitch(name, off) {
  const action = fileAction({
    name,
    kind: name,
    build: (body, ctx) => {
      const result = ctx.a.plans.planTriggerSwitch({ index: index(body), off, pageDigest: str(body, "pageDigest", { max: 64 }), paths: ctx.a.paths, surface: "console", fs: ctx.fs });
      if (!result.plan || off || result.plan.entry.on?.disarmed !== undefined) return result;
      let reserve;
      try { reserve = ctx.a.rm.estimateReserve(result.plan.entry.run, reserveInputs(ctx)); } catch { reserve = { unknown: true }; }
      return { plan: { ...result.plan, summary: [...result.plan.summary, `Each run is paid. ${reserveText(reserve) ?? "What one may hold could not be estimated here."}`] } };
    },
    target: (ctx) => ctx.a.paths.triggersPath,
    write: writeTriggersOf,
  });
  if (!off) return action;
  return {
    ...action,
    // The fleet chat made it alone, so its line names the automation and not the action: a person sees which one rests.
    tells: (plan) => ({ said: [`${plan.row} is switched off: nothing new starts it until a person switches it on, and jobs it queued before go on`, ...(plan.goesOn ? [plan.goesOn] : []), ...(plan.notes ?? [])] }),
    async preview(body, ctx) {
      const out = await action.preview(body, ctx);
      if (out.policyEvidence === undefined) return out;
      const read = await switchReaders(out, ctx);
      if (read.refusal) return read;
      // The plan's own words name the other machines already. A press that applies at once opens no preview, so the banner after
      // it (`done`) says both again from the plan.
      return { ...out, summary: [...out.summary, ...read.unread], plan: { ...out.plan, notes: read.notes }, extra: { ...out.extra, atOnce: true } };
    },
  };
}

/** The name a form or a tool sends: text, kept as sent so a blank one takes the name away, where `str` reads a blank as not sent. */
function nameField(body) {
  if (body.name === undefined || body.name === null) return null;
  if (typeof body.name !== "string" || body.name.length > 512) throw new BadRequest("name must be text");
  return body.name;
}

/** The entry at the plan's row as this write leaves it, for the digest its Undo is held to. */
const entryAfter = (out) => out.policyEvidence?.after?.triggers?.[out.plan?.index];
const switchBack = (action, more = () => ({})) => (out) => ({ action, body: { index: out.plan.index, pageDigest: triggerEntryDigest(entryAfter(out)), ...more(out) } });

const configActions = [
  pauseWindowsWhole,
  fileAction({
    name: "trigger-add",
    kind: "trigger-add",
    // The form's own word for itself (issue #737): a refusal the planner names its caller in ("... does not take
    // colour") says "this form" to a person on the console, never the pi tool's name.
    build: (body, ctx) => {
      const result = ctx.a.plans.planTriggerAdd({ params: { ...obj(body, "trigger") }, paths: ctx.a.paths, env: ctx.a.env, tool: TRIGGER_FORM, surface: "console", fs: ctx.fs });
      if (!result.plan) return result;
      const p = result.plan;
      const { on, run } = p.entry;
      const starts = on.type === "cron" ? `${on.id} (${on.pattern})` : (on.phrase ?? [Array.isArray(on.action) ? on.action.join(", ") : null, on.any?.length ? `labels ${on.any.join(", ")}` : null, on.reviewState?.length ? `verdict ${on.reviewState.join(", ")}` : null, on.number ? `#${on.number}` : null, on.once ? "once" : null].filter(Boolean).join("; ")) || "its configured event";
      let reserve;
      try { reserve = ctx.a.rm.estimateReserve(run, reserveInputs(ctx)); } catch { reserve = { unknown: true }; }
      return { plan: { ...p, summary: [`${on.type} ${starts} runs flow ${run.flow}${on.type === "cron" ? " locally" : ` on ${run.kind}`}.`, triggerWhoMayFire(p.entry), `Each future run is paid. ${reserveText(reserve) ?? "The per-run reserve could not be estimated here."}`, ...noLimitProposalLines(run, p.widens, ctx), ...(p.sizeLines ?? []), ...runCatalogNotes(run, ctx)] } };
    },
    target: (ctx) => ctx.a.paths.triggersPath,
    write: writeTriggersOf,
  }),
  fileAction({
    name: "trigger-edit",
    kind: "trigger-edit",
    // Issue #1252: a provider and model this host binds to a ChatGPT sign-in that does not offer the model is said.
    build: (body, ctx) => withCatalogNotes(withNoLimitLines(ctx.a.plans.planTriggerEdit({ params: { index: index(body), flow: str(body, "flow"), backend: str(body, "backend"), provider: str(body, "provider"), model: str(body, "model"), ...(body.maxTurns !== undefined && body.maxTurns !== "" ? { maxTurns: typeof body.maxTurns === "string" && /^\d+$/.test(body.maxTurns) ? Number(body.maxTurns) : body.maxTurns } : {}), ...Object.fromEntries(["memory", "cpus"].filter((k) => body[k] !== undefined && body[k] !== "").map((k) => [k, body[k]])), ...Object.fromEntries(["progress", "statusComment", "recover", "steer"].filter((k) => body[k] !== undefined).map((k) => [k, body[k]])) }, paths: ctx.a.paths, env: ctx.a.env, surface: "console", fs: ctx.fs }), ctx), ctx),
    target: (ctx) => ctx.a.paths.triggersPath,
    write: writeTriggersOf,
    bar: (p) => [html`${p.row} (${p.type}) ${changesHtml(p.changes)}`, ...(Array.isArray(p.summary) ? p.summary.slice(1) : []), p.sizeLines?.length > 0 ? SIZE_IN_LINE_WORDS : null, `New deliveries use the edited fields. Jobs already in line retain their ${p.sizeLines?.length > 0 ? "other " : ""}queued fields; a job missing a narrowing this trigger now sets is refused before spend and must be re-run.`].filter((line) => line !== null),
  }),
  fileAction({
    name: "trigger-delete",
    kind: "trigger-delete",
    build: (body, ctx) => ctx.a.plans.planTriggerDelete({ index: index(body), paths: ctx.a.paths, surface: "console", fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.triggersPath,
    write: writeTriggersOf,
  }),
  automationDeleteAction(),
  triggerSwitch("trigger-off", true),
  triggerSwitch("trigger-on", false),
  // Issue #1359: what a person calls the automation. A blank one takes the name away.
  fileAction({
    name: "trigger-name",
    kind: "trigger-name",
    build: (body, ctx) => ctx.a.plans.planTriggerName({ index: index(body), name: nameField(body), pageDigest: str(body, "pageDigest", { max: 64 }), paths: ctx.a.paths, surface: "console", fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.triggersPath,
    write: writeTriggersOf,
  }),
  fileAction({
    name: "setting-set",
    kind: "setting-set",
    build: (body, ctx) => ctx.a.plans.planSettingSet({ key: str(body, "key", { required: true, max: 64 }), value: str(body, "value", { required: true }), paths: ctx.a.paths, env: ctx.a.env, shown: shownDir(ctx), fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.settingsFile,
    write: writeSettingsOf,
    bar: settingBar,
    unchanged: settingUnchanged,
  }),
  fileAction({
    name: "setting-unset",
    kind: "setting-unset",
    build: (body, ctx) => ctx.a.plans.planSettingUnset({ key: str(body, "key", { required: true, max: 64 }), paths: ctx.a.paths, env: ctx.a.env, shown: shownDir(ctx), fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.settingsFile,
    write: writeSettingsOf,
    bar: settingBar,
    unchanged: settingUnchanged,
  }),
  fileAction({
    name: "secret-profile-add",
    kind: "secret-profile-add",
    privateResolvers: true,
    // Issue #712: the env-declared names and the resolver roots judged before the confirm, as `/dispatch secrets add` does.
    build: (body, ctx) => ctx.a.plans.planSecretProfileAdd({ name: str(body, "name", { required: true, max: 64 }), path: str(body, "path", { required: true, max: 4096 }), profiles: profilesOf(ctx), envProfiles: ctx.a.rm.envSecretProfiles?.(ctx.a.env?.PI_SECRET_PROFILES)?.profiles ?? {}, env: ctx.a.env ?? null, settingsFile: ctx.a.paths.settingsFile, ...(ctx.fs ? { fs: ctx.fs } : {}) }),
    target: (ctx) => ctx.a.paths.settingsFile,
    write: writeSettingsOf,
  }),
  fileAction({
    name: "secret-profile-remove",
    kind: "secret-profile-remove",
    privateResolvers: true,
    build: (body, ctx) => ctx.a.plans.planSecretProfileRemove({ name: str(body, "name", { required: true, max: 64 }), profiles: profilesOf(ctx), envProfiles: ctx.a.rm.envSecretProfiles?.(ctx.a.env?.PI_SECRET_PROFILES)?.profiles ?? {}, triggers: ctx.a.rm.readTriggers({ triggersPath: ctx.a.paths.triggersPath, fs: ctx.fs }), settingsFile: ctx.a.paths.settingsFile }),
    target: (ctx) => ctx.a.paths.settingsFile,
    write: writeSettingsOf,
  }),
  // Issue #704: the bundle resolvers, the profiles' twin one step wider (a script printing a project's whole
  // environment), written to the overlay's `secretBundles` by an operator through this form, never by a tool.
  fileAction({
    name: "secret-bundle-add",
    kind: "secret-bundle-add",
    privateResolvers: true,
    build: (body, ctx) => ctx.a.plans.planSecretBundleAdd({ name: str(body, "name", { required: true, max: 64 }), path: str(body, "path", { required: true, max: 4096 }), format: str(body, "format", { required: true, max: 16 }), bundles: bundleProfilesOf(ctx), envBundles: ctx.a.rm.envBundleProfiles(ctx.a.env?.PI_SECRET_BUNDLES).profiles, env: ctx.a.env ?? null, settingsFile: ctx.a.paths.settingsFile, ...(ctx.fs ? { fs: ctx.fs } : {}) }),
    target: (ctx) => ctx.a.paths.settingsFile,
    write: writeSettingsOf,
  }),
  fileAction({
    name: "secret-bundle-remove",
    kind: "secret-bundle-remove",
    privateResolvers: true,
    build: (body, ctx) => {
      const name = str(body, "name", { required: true, max: 64 });
      return ctx.a.plans.planSecretBundleRemove({ name, bundles: bundleProfilesOf(ctx), bound: bundlesNaming(ctx, name), envBundles: ctx.a.rm.envBundleProfiles(ctx.a.env?.PI_SECRET_BUNDLES).profiles, settingsFile: ctx.a.paths.settingsFile });
    },
    target: (ctx) => ctx.a.paths.settingsFile,
    write: writeSettingsOf,
  }),
  fileAction({
    name: "pause-window-add",
    kind: "pause-window-add",
    build: (body, ctx) => ctx.a.plans.planPauseWindowAdd({ fields: pauseFields(body), paths: { ...ctx.a.paths, pauseWindowsPath: pausePath(ctx) }, fs: ctx.fs }),
    target: pausePath,
    write: writePause,
  }),
  fileAction({
    name: "pause-window-edit",
    kind: "pause-window-edit",
    build: (body, ctx) => ctx.a.plans.planPauseWindowEdit({ index: index(body), fields: pauseFields(body), paths: { ...ctx.a.paths, pauseWindowsPath: pausePath(ctx) }, surface: "console", fs: ctx.fs }),
    target: pausePath,
    write: writePause,
  }),
  fileAction({
    name: "pause-window-delete",
    kind: "pause-window-delete",
    build: (body, ctx) => ctx.a.plans.planPauseWindowDelete({ index: index(body), paths: { ...ctx.a.paths, pauseWindowsPath: pausePath(ctx) }, surface: "console", fs: ctx.fs }),
    target: pausePath,
    write: writePause,
  }),
  fileAction({
    name: "limit-add",
    kind: "limit-add",
    build: (body, ctx) => ctx.a.plans.planLimitAdd({ params: { ...obj(body, "limit") }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.scopedLimitsPath,
    write: writeLimitsOf,
  }),
  fileAction({
    name: "limit-edit",
    kind: "limit-edit",
    build: (body, ctx) => ctx.a.plans.planLimitEdit({ params: { ...obj(body, "limit"), index: index(body) }, paths: ctx.a.paths, env: ctx.a.env, surface: "console", fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.scopedLimitsPath,
    write: writeLimitsOf,
  }),
  fileAction({
    name: "limit-delete",
    kind: "limit-delete",
    build: (body, ctx) => ctx.a.plans.planLimitDelete({ index: index(body), paths: ctx.a.paths, env: ctx.a.env, surface: "console", fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.scopedLimitsPath,
    write: writeLimitsOf,
  }),
  fileAction({
    name: "project-add",
    kind: "project-add",
    movesTask: true,
    build: (body, ctx) => ctx.a.plans.planProjectAdd({ params: { id: str(body, "id", { required: true, max: 64 }), name: str(body, "name"), members: membersOf(body, true) }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjectsOf,
  }),
  optOutEndAction(fileAction({
    name: "project-edit",
    kind: "project-edit",
    movesTask: true,
    build: (body, ctx) => {
      // A sent empty name removes it (the tool's rule); an absent one keeps it.
      const name = body.name === "" ? "" : str(body, "name");
      return ctx.a.plans.planProjectEdit({ params: { id: str(body, "id", { required: true, max: 64 }), ...(name !== undefined ? { name } : {}), ...(membersOf(body, false) ? { members: membersOf(body, false) } : {}) }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjectsOf,
  })),
  // Issue #1309: a project's opt-out of follow-ups, a person's switch in its Settings (project-follow-ups.mjs).
  projectFollowUpsAction({ fileAction, write: writeProjectsOf, text: str, BadRequest }),
  // Issue #1315: whether an agent may put its merge grants back in shadow, a person's switch in the same panel.
  atOnceWhenOff(fileAction({
    name: "project-merge-shadow", kind: "project-edit",
    build: (body, ctx) => {
      const id = str(body, "project", { required: true, max: 64 });
      if (typeof body.on !== "boolean") throw new BadRequest("on must be true or false");
      return ctx.a.plans.planProjectMergeShadow({ params: { id, on: body.on }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjectsOf,
  })),
  // Issue #1314: and of drafted fixes (project-fix-drafts.mjs).
  projectFixDraftsAction({ fileAction, write: writeProjectsOf, text: str, BadRequest }),
  // Issue #1311: whether its jobs hold a token for the model relay or the model key itself, a person's switch in the same panel.
  // Off is the wider one, so it is never applied at once and its preview says so: from then on the key is in every job of the project.
  dangerWhen((out) => out.plan.on === false, fileAction({
    name: "project-model-relay", kind: "project-edit",
    build: (body, ctx) => {
      const id = str(body, "project", { required: true, max: 64 });
      if (typeof body.on !== "boolean") throw new BadRequest("on must be true or false");
      return ctx.a.plans.planProjectModelRelay({ params: { id, on: body.on }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjectsOf,
  })),
  // Issue #1329: whether a page somebody drew may show as its view, with its numbers: a person's switch in the same panel.
  atOnceWhenOff(fileAction({
    name: "project-custom-views", kind: "project-edit",
    build: (body, ctx) => {
      const id = str(body, "project", { required: true, max: 64 });
      if (typeof body.on !== "boolean") throw new BadRequest("on must be true or false");
      return ctx.a.plans.planProjectCustomViews({ params: { id, on: body.on }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjectsOf,
  })),
  // Issue #1572: what a label or an automation says a project's tasks were for, one rule at a time, `none` taking it out.
  fileAction({
    name: "project-task-kinds", kind: "project-edit",
    build: (body, ctx) => {
      const id = str(body, "project", { required: true, max: 64 });
      const kind = str(body, "kind", { required: true, max: 16 });
      const by = Object.fromEntries(["label", "automation"].filter((key) => body[key] !== undefined && body[key] !== "").map((key) => [key, str(body, key, { max: 300 })]));
      if (body.at !== undefined && !Number.isSafeInteger(body.at)) throw new BadRequest("at must be a rule's place");
      return ctx.a.plans.planProjectTaskKinds({ params: { id, kind, by, at: body.at }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjectsOf,
  }),
  // Issue #1674: the goals, which goals help which and which task is for one, a person's (goals-actions.mjs).
  ...GOAL_SET_ACTIONS,
  ...GOAL_PLACE_ACTIONS,
  // Issue #1668: the parts of a project, what a person marks as working and which label says repair (project-part-actions.mjs).
  ...partActions({ fileAction, write: writeProjectsOf, text: str, BadRequest }),
  // Issue #1254: a project's roadmap settings, in projects.json beside its members (planRoadmapSettings). Issue #1363: a change
  // that only narrows what the flow may do says so (`atOnce`), and the Roadmap tab's form confirms it itself.
  atOnceWhenNarrows(fileAction({
    name: "roadmap-settings",
    kind: "roadmap-settings",
    build: (body, ctx) => ctx.a.plans.planRoadmapSettings({ params: roadmapSettingsOf(body), paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjectsOf,
    // What the confirm reads back: the ticket keeps the payload, never the preview's other fields.
    keep: (p) => ({ project: p.project ?? null, mode: p.after?.mode ?? null }),
    // Issue #1254: a roadmap that leaves drive mode takes its real starts off with it, so coming back to drive asks a
    // person, and the shadow bar, again. Best effort after the file is written: while not in drive mode nothing starts.
    after: async (entry, ctx) => {
      const { project, mode } = entry.payload?.kept ?? {};
      if (typeof project !== "string" || mode === "drive" || typeof ctx.a.roadmap?.read !== "function") return;
      const read = await ctx.a.roadmap.read(project);
      if (read?.drive?.real) await ctx.a.roadmap.driveSwitch("off", { project, by: typeof ctx.session?.name === "string" ? ctx.session.name : "console", role: ctx.session?.role === "agent" ? "agent" : "person" });
    },
  })),
  ...councilActions({ fileAction, write: writeProjectsOf, text: str, BadRequest }),
  ...councilDecideActions({ fileAction, write: writeProjectsOf, text: str }),
  optOutEndAction(fileAction({
    name: "project-delete",
    kind: "project-delete",
    movesTask: true,
    build: (body, ctx) => ctx.a.plans.planProjectDelete({ id: str(body, "id", { required: true, max: 64 }), paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }),
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjectsOf,
  }), { danger: true }),
  {
    name: "envelope-set",
    kind: "envelope-set",
    paid: false,
    bulk: false,
    needs: FILE_NEEDS,
    async preview(body, ctx) {
      const got = planned(ctx.a.plans.planEnvelope({ params: { ...obj(body, "envelope") }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }));
      if (!got.plan) return got;
      const p = got.plan;
      // What `alloc:envelope:expected` holds now (issue #987): one more line, never a refusal.
      const expectedLine = await envelopeExpectedLine(ctx, p);
      return {
        target: p.target,
        expect: p.expect,
        diff: diffHtmlOf(p.shownBefore ?? p.beforeText, p.shownText ?? p.afterText, { file: p.target }),
        payload: { files: p.files, change: p.change },
        summary: [p.title, ...(Array.isArray(p.summary) ? p.summary : []), "This machine’s envelope file is written. Every machine re-bases the split with no step; a machine with another copy refuses governed jobs as envelope-mismatch until it has this envelope.", ...(expectedLine ? [expectedLine] : [])],
        // The envelope's own digests (the parsed envelope's, the worker's comparison), as the tool's audit row has them.
        beforeDigest: p.beforeDigest ?? null,
        afterDigest: p.digest ?? null,
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.writeEnvelope({ ...entry.payload.files, change: entry.payload.change, expect: entry.expect, url: ctx.a.paths.valkeyUrl, fs: ctx.fs });
      // `partial` (issue #961): the digest's record was sent and not answered, so the bar never says nothing changed.
      if (res?.invalid) return { invalid: String(res.invalid), ...(res.partial === true ? { partial: true } : {}) };
      return { ok: true };
    },
  },
  {
    name: "priorities-set",
    kind: "priorities-set",
    paid: false,
    bulk: false,
    needs: FILE_NEEDS,
    async preview(body, ctx) {
      if (!Array.isArray(body.projects) || body.projects.length === 0) throw new BadRequest("projects must be a list of {id, weight}");
      const validDays = body.validDays === undefined || body.validDays === null || body.validDays === "" ? undefined : index(body, "validDays");
      const env = envelopeNow(ctx);
      if (env.refusal) return env;
      const plan = ctx.a.plans.planPriorities({ projects: body.projects, validDays, now: new Date(ctx.now()) }).plan.plan;
      return {
        target: "allocation",
        expect: { envelopeDigest: env.read.digest },
        payload: { plan },
        summary: ["Set a priorities plan (writer operator-session; the worker's rules bound it, and a refusal changes nothing)", ...plan.projects.map(priorityLine), ...(plan.validUntil ? [`valid until ${plan.validUntil}`] : [])],
      };
    },
    async apply(entry, ctx) {
      const env = envelopeNow(ctx);
      if (env.refusal) return { invalid: env.refusal };
      if (env.read.digest !== entry.expect.envelopeDigest) return { invalid: "the allocation envelope changed since the preview; nothing was applied. Preview again" };
      const res = await ctx.a.rm.applyPriorities({ url: ctx.a.paths.valkeyUrl, envelope: env.read.envelope, digest: env.read.digest, projects: env.read.projects, plan: entry.payload.plan, keepOther: true, host: allocHost(ctx), logsDir: ctx.a.paths.logsDir, now: new Date(ctx.now()), fs: ctx.fs });
      if (res?.outcome === "applied" || res?.outcome === "duplicate") return { ...allocationFacts(res), ok: true };
      // The worker's field and rule, as the TUI's `prioritiesOutcome` shows them (index.ts), so a refusal names what to fix.
      const field = res?.field ? ` (${String(res.field)}: ${String(res.rule ?? "-")})` : "";
      return { ...allocationFacts(res), invalid: `${String(res?.outcome ?? "refused")}: ${String(res?.reason ?? "unknown")}${field}` };
    },
  },
  {
    name: "allocation-revert",
    kind: "allocation-revert",
    paid: false,
    bulk: false,
    needs: FILE_NEEDS,
    async preview(body, ctx) {
      const at = index(body);
      const env = envelopeNow(ctx);
      if (env.refusal) return env;
      const alloc = await ctx.a.rm.readAllocations({ url: ctx.a.paths.valkeyUrl, envelope: env.read.envelope, projects: env.read.projects, now: new Date(ctx.now()), withReasons: false, limit: 20 });
      if (alloc?.unreachable) return { refusal: "the allocation history could not be read (is Valkey reachable?); nothing was changed", status: 503 };
      const log = Array.isArray(alloc?.log) ? alloc.log : [];
      const row = log[at];
      if (!row) return { refusal: `no allocation ${`row ${at + 1}`} (have ${log.length})` };
      if (row.weights === null || typeof row.weights !== "object") return { refusal: `${`row ${at + 1}`} carries no split to go back to` };
      return {
        target: "allocation",
        expect: { envelopeDigest: env.read.digest },
        payload: { row, index: at, previousPlanId: alloc?.state?.planId ?? null },
        summary: [`Revert the allocation to ${`row ${at + 1}`} (writer operator-revert)`, `${String(row.at ?? "-")}: ${String(row.outcome ?? "-")}${row.planId ? `, plan ${String(row.planId)}` : ", the neutral split"}`, ...Object.entries(row.weights).map(([k, w]) => `${k}: weight ${String(w)}`), "Every machine uses this split from its next pickup. The envelope still bounds it; a refusal changes nothing.", "Revert ignores minIntervalHours and maxStepPct. It is refused while delegation is off or this machine’s envelope is not the applied one.", "A row without a plan restores today’s neutral split, not that row’s weights. The portfolio job keeps running and its next due plan may change this split."],
      };
    },
    async apply(entry, ctx) {
      const env = envelopeNow(ctx);
      if (env.refusal) return { invalid: env.refusal };
      if (env.read.digest !== entry.expect.envelopeDigest) return { invalid: "the allocation envelope changed since the preview; nothing was reverted. Preview again" };
      const res = await ctx.a.rm.revertAllocation({ url: ctx.a.paths.valkeyUrl, envelope: env.read.envelope, digest: env.read.digest, target: entry.payload.row, host: allocHost(ctx), logsDir: ctx.a.paths.logsDir, now: new Date(ctx.now()), fs: ctx.fs });
      if (res?.outcome === "reverted") return { ...allocationFacts(res), ok: true };
      return { ...allocationFacts(res), invalid: `${String(res?.outcome ?? "refused")}: ${String(res?.reason ?? "unknown")}` };
    },
  },
];

/** How long the `envelope-set` preview's read of the expected digest may take. */
const ENVELOPE_EXPECTED_READ_MS = 2_500;

/**
 * What the `envelope-set` preview says of `alloc:envelope:expected` (issue #987). An envelope write records the new
 * digest in that key before it writes the file, and a record that was sent and not answered can land when Valkey wakes,
 * after the confirm said so once and wrote no file. The next preview of the same change showed nothing of it. `same`:
 * the key already holds the digest this change would record. `other`: it holds a digest that is neither this host's
 * file's, nor the applied split's, nor this change's. `unread`: it could not be read.
 */
export const ENVELOPE_EXPECTED_LINES = Object.freeze({
  same: "alloc:envelope:expected already holds this envelope's digest: an earlier write of this change recorded it and did not write this machine's file. Confirming writes the file.",
  other: (digest) => `alloc:envelope:expected holds another digest (${digest}) than this machine's file: a write that did not finish, or one made on another machine. Confirming replaces it.`,
  unread: "Whether alloc:envelope:expected holds another digest could not be read from Valkey.",
});

/**
 * The line an `envelope-set` preview adds for what the expected key holds, or null for nothing to say: the key is
 * absent, or it holds this host's file's digest or the applied split's (the envelope the fleet runs on, which this
 * change replaces as every envelope change does). One bounded read on a client that fails fast, and never a refusal:
 * the plan is made from the files, and a Valkey that cannot be read is the confirm's to refuse.
 */
async function envelopeExpectedLine(ctx, plan) {
  if (typeof ctx.a.rm?.readAllocations !== "function") return null;
  let alloc;
  try {
    // `failFast`: a Valkey that refuses the connection answers this at once, as the confirm's own client does, where the
    // plain client's offline queue held the preview for the whole bound; one that takes it and answers nothing still
    // ends at the bound.
    alloc = await ctx.a.rm.readAllocations({ url: ctx.a.paths.valkeyUrl, limit: 1, timeoutMs: ENVELOPE_EXPECTED_READ_MS, failFast: true });
  } catch {
    return ENVELOPE_EXPECTED_LINES.unread;
  }
  if (!alloc || alloc.unreachable !== undefined) return ENVELOPE_EXPECTED_LINES.unread;
  const expected = alloc.expected;
  if (typeof expected !== "string" || expected === "") return null;
  if (expected === plan.digest) return ENVELOPE_EXPECTED_LINES.same;
  if (expected === plan.beforeDigest || expected === alloc.state?.envelopeDigest) return null;
  return ENVELOPE_EXPECTED_LINES.other(/^[0-9a-f]{8}/.test(expected) ? expected.slice(0, 8) : "?");
}

/** A run field's value as one line of text: a list joined, an object by its keys, anything else as a string. */
// Allocation writes return closed ladder facts beside the browser's explanatory refusal. Rationale
// text belongs to the reviewed plan and never enters an agent's write result.
function allocationFacts(res) {
  const out = {};
  for (const key of ["outcome", "reason", "field", "rule", "planId", "basis"]) {
    if (res?.[key] === null || typeof res?.[key] === "string" && /^[A-Za-z0-9_.:@/-]{1,200}$/.test(res[key])) out[key] = res[key];
  }
  if (typeof res?.clamped === "boolean") out.clamped = res.clamped;
  if (Array.isArray(res?.kept)) out.kept = res.kept.filter((v) => typeof v === "string" && /^[a-z_][a-z0-9_-]{0,31}$/.test(v));
  for (const key of ["before", "after"]) {
    const value = res?.[key];
    if (value === null) out[key] = null;
    else if (value && typeof value === "object") out[key] = Object.fromEntries(Object.entries(value).flatMap(([field, entry]) => {
      if (["unallocated", "total"].includes(field) && Number.isSafeInteger(entry) && entry >= 0) return [[field, entry]];
      if (["allocations", "repos"].includes(field) && entry && typeof entry === "object") return [[field, Object.fromEntries(Object.entries(entry).filter(([id, amount]) => /^[A-Za-z0-9_][A-Za-z0-9_.:/-]{0,299}$/.test(id) && Number.isSafeInteger(amount) && amount >= 0))]];
      return [];
    }));
  }
  return out;
}

function fieldText(v) {
  if (Array.isArray(v)) return v.map((x) => (x !== null && typeof x === "object" ? JSON.stringify(x) : String(x))).join(", ");
  if (v !== null && typeof v === "object") return Object.keys(v).join(", ");
  return String(v);
}


/**
 * Issue #1470: an action that changes an open To do and leaves it open. `read` takes the change's own fields off the body,
 * which the planner judges, and `words` says the plan. Its audit row names the question by its record's id, the kind of change
 * and nothing a person wrote.
 *
 * A TICK APPLIES AT ONCE, both ways (`atOnce`, design/system/README.md): it starts, stops and spends nothing and the same box takes it
 * back, so the page confirms its own preview, the confirm answers the steps as they now stand (`stepsHtml`), and no banner is kept for
 * the next page (`inPlace`): the box says what was done. A day, and taking one back, move the task to another lane, so they preview.
 */
const stepsHtmlOf = async ({ id, generation, resident = null }, todo, ctx) => {
  // Issue #1743: and where pi's new steps stand, which the part it fills again had too.
  const asked = stepsAskable(todo) && typeof ctx.a.stepsDrafts?.terms === "function" ? { ...todo, asking: await stepsAskedOf({ id, generation }, ctx.a.stepsDrafts) } : todo;
  // Issue #1462: an always-on automation's steps are credited to it, as its page drew them.
  const steps = (full) => String(todoStepsInner({ id, generation }, asked, { now: typeof ctx.now === "function" ? ctx.now() : Date.now(), act: true, full, author: typeof resident === "string" ? resident : null, env: ctx.a.env ?? {} }) ?? "");
  return { row: steps(false), full: steps(true) };
};
/** What a hold's lines call its end: a day, or the time somebody asked for (issue #1743). */
/** A preview's line that names until when one waits: a time of a day stands on the page as the reader's own clock says it. */
const untilLine = (at, before, after = "") => (at % 86_400_000 === 0 ? `${before}${todoUntilText(at)}${after}` : { text: `${before}${todoUntilText(at)}${after}`, bar: html`${before}${todoUntilHtml(at)}${after}` });
/** Issue #1743: the one time a To do's sentences name, for its preview and its banner: until when a person asked it to wait. Null for every other action. */
const holdClock = (action, out) => (/^(?:todo-|answer-withdraw$)/.test(action.name) && out?.payload?.plan ? todoClock(out.payload.plan.until ?? out.payload.plan.heldUntil) : null);
const untilWord = (p) => (p.until % 86_400_000 === 0 ? "that day" : "then");
/** Issue #1462: a To do as a preview names it: on its item, or the one an always-on automation asked on its page. */
const todoNamed = (p) => (typeof p.resident === "string" ? `the To do ${p.resident} asked` : `the To do on ${shortItem(p.target)}`);
const todoOn = (p) => (typeof p.resident === "string" ? `of the To do ${p.resident} asked` : `on ${shortItem(p.target)}`);
/** Who reads what a person said of it once it is reported: pi, or the always-on automation, from its inbox. */
const todoReader = (p) => (typeof p.resident === "string" ? p.resident : "pi");

/**
 * Issue #1462: the preview of a resident's To do's report: what is reported, what it asked to have back and does not get, and that
 * it reaches its /inbox, starting no run and spending nothing, as a resident's answer does. Its words in the preview alone.
 */
function residentReportPreview(p, got, ctx, kept) {
  const unticked = openStepsLines(p, { words: ctx.session.role !== "agent" });
  return {
    target: p.id,
    payload: { plan: p, keep: kept.keep },
    about: got.ask ? `${p.resident} asked${got.item ? ` on ${got.item}` : ""}: “${got.ask}”` : null,
    reserve: null,
    free: true,
    afterDigest: sha256(reportShown(p.report)),
    ...(p.report.outcome === "done" && { wayOut: TODO_NOT_YET }),
    summary: [
      `${todoReportTitle(p.report.outcome, `the To do ${p.resident} asked on its page`, p.resident)}, as ${ctx.session.name}`,
      ...(todoWay(p.report.outcome) ? todoWayLines(p.report.outcome, { held: false }) : [`pi-dispatch cannot check it: ${p.resident} goes on with your word.`]),
      ...(p.leftOut.length > 0 ? [`${p.resident} asked to have back: ${p.leftOut.join(", ")}. Your report has none, and goes as it is.`] : []),
      ...unticked,
      `Your report reaches ${p.resident} as a file in its read-only /inbox, written by its own worker: within seconds while it runs, or when it next starts.`,
      ...(p.report.photo === undefined ? [] : [`Your photo goes with it, as a file beside it in /inbox. It is removed there when the To do leaves ${p.resident}'s page.`]),
      "It starts no run and spends nothing.",
      ...kept.lines,
      "Audited as todo-report, with your name.",
    ],
    diff: textHtml(reportShown(p.report)),
  };
}

const todoChange = (name, change, read, words) => ({
  name,
  kind: name,
  paid: false,
  bulk: false,
  forgetsQuestions: true,
  ...(change === "tick" ? { inPlace: true } : { movesTask: true }),
  async preview(body, ctx) {
    const said = await ctx.a.rm.planTodoChange({ url: ctx.a.paths.valkeyUrl, id: str(body, "questionId", { required: true, max: 64 }), generation: Number(body.generation), change, ...read(body), now: ctx.now });
    // A step that is already as it was asked, which somebody else pressed meanwhile: nothing to change, and the steps as they now stand.
    if (said?.unchanged !== undefined && said.todo) return { unchanged: String(said.unchanged), extra: { stepsHtml: await stepsHtmlOf(said, said.todo, ctx) } };
    const got = planned(said);
    if (!got.plan) return got;
    // A line with a time in it is `{ text, bar }`: the page's own says it on the reader's clock.
    const lines = [...words(got.plan), ...answeredWhere(got.plan), `Audited as ${name}, with your name.`];
    return { target: got.plan.id, payload: { plan: got.plan }, summary: lines.map((l) => (typeof l === "string" ? l : l.text)), ...(lines.some((l) => typeof l !== "string") ? { barLines: lines.slice(1).map((l) => (typeof l === "string" ? l : l.bar)) } : {}), ...(change === "tick" ? { extra: { atOnce: true } } : {}) };
  },
  async apply(entry, ctx) {
    const res = await ctx.a.rm.changeTodo(entry.payload.plan, { url: ctx.a.paths.valkeyUrl, by: ctx.session.name, ...forOf(ctx), now: ctx.now });
    // A tick says which steps it changed, which its Undo takes back and no other, and the steps as every operator now reads them.
    return funnelResult(res, Array.isArray(res?.changed) ? { changed: res.changed, ...(res.todo ? { stepsHtml: await stepsHtmlOf(entry.payload.plan, res.todo, ctx) } : {}) } : {});
  },
});

/**
 * What an answer's preview says it answers, beside its title: pi's own ask in full, with the whole reference and its
 * forge, since two repositories, or two forges, can share the short name; null where none was read (`answeredWhere` says it).
 */
const askLine = (ask, plan) => (typeof ask === "string" && ask !== "" ? `pi asked${typeof plan?.target === "string" && plan.target !== "" ? ` on ${plan.target} (${FORGE_LABELS[plan.forge] ?? plan.forge})` : ""}: “${ask}”` : null);

/** Issue #1566: what a question back does, over the answers sent with it. */
/** Issue #1567: what an answer does where the sandbox that asked still waits, and what a question back does there. */
const GOES_ON = "The run that asked still waits in its sandbox, so it goes on with this answer in the same conversation, once it holds what is left of its limit again. If its sandbox closes before that, the worker starts a new run of the flow that asked instead.";
const BACK_WHERE_IT_WAITS = `The same run answers you and waits in its sandbox again, which costs a model call or more of its own limit. One sandbox takes ${PAUSE_ASKS_MAX} questions back; after that, each starts a new run.`;
const SET_ASKS_FIRST = "pi answers your question first and then asks again what is still open. What you answered already goes with it and stands.";

/** The label of the choice a resumed question's reply carries (`Chosen: <key> (<label>)`, #1165), or null for any other. */
const choiceLabelOf = (answer) => /^Chosen: [a-z][a-z0-9-]{0,23} \((.+)\)$/s.exec(answer)?.[1] ?? null;

/**
 * What an answer to a parked run does, in the WorkTaskCalm card's words (issue #1357): `{ title, about, lines, confirm, done, run,
 * item }`.
 * `confirm` is the confirm button's verb and `done` what the banner says happened. Each line is true of this answer: only an
 * approval that raises the limit says a raise, and a pull request's approval posts nothing (its reply is no `parkedReply`,
 * the worker's own test before it comments). What an approval's answer decides is the planner's reading of its text, the
 * worker's own (`approvalReply`): "/approve" typed as a question back is an approval, and is said as one. `about` is what it
 * answers, pi's own ask, so two requests on one task are told apart.
 */
export function answerPreviewWords(p, { label = null, by, ask = null } = {}) {
  const item = shortItem(p.target);
  const run = String(p.jobId);
  const posts = p.job?.parkedReply === true
    ? `Posts your answer on ${item} as a reply, with your name, ${by}, once the run passes its checks.`
    : `Nothing is posted on ${item}: its pull request keeps no copy of an answer given here, and the audit log has it.`;
  const draft = typeof p.job?.console?.draftRunId === "string" ? [`It names the draft it came from, ${p.job.console.draftRunId}.`] : [];
  const audited = "Audited as parked-answer, with your name.";
  // The limit the run gets is the raise within the deployment's own cap, which the reserve was judged at.
  const cap = !p.approval ? null : `$${Number.isSafeInteger(p.reserve?.capMicros) ? formatMicros(p.reserve.capMicros) : p.approval.cap}`;
  const about = askLine(ask, p);
  const done = answeredWords({ item: p.target, said: p.said ?? { decision: p.approval && !p.approval.choice ? p.approval.decision : null, label: label ?? p.approval?.choice?.label ?? null, words: null, action: p.approval?.action ?? null }, amount: cap });
  const common = { about, done, run, item };
  if (!p.approval) {
    // Issue #1566: a set, by how many questions this answers; one that asks something first starts one more run, which is said.
    const set = p.said?.set ?? null;
    const title = set !== null ? (set.asks ? `Ask pi something first on ${item}` : set.questions === 1 ? `Answer ${item}` : `Answer all ${set.questions} questions on ${item}`) : label === null ? `Answer ${item}` : `Answer ${item}: ${label}`;
    if (set?.asks) draft.push(SET_ASKS_FIRST);
    return { title, confirm: "Post and resume", ...common, lines: [posts, ...draft, `${run} goes on in the same session, on the next free slot.`, audited] };
  }
  const raise = p.approval.action === "budget-raise";
  const usual = Number.isSafeInteger(p.reserve?.capMicros) ? ` of $${formatMicros(p.reserve.capMicros)}` : "";
  const on = (line) => `${run} goes on in a new container, ${line}.`;
  if (p.approval.choice) {
    return { title: `Choose ${p.approval.choice.label} on ${item}`, confirm: "Send and resume", ...common, lines: [on(`with your choice and its usual limit${usual}`), "Nothing is approved: a named choice grants no permission and no raise.", posts, audited] };
  }
  if (p.approval.decision === "approved") {
    return raise
      ? { title: `Approve ${item}'s raise to ${cap}`, confirm: "Approve and resume", ...common, lines: [on(`with a limit of ${cap} for this one run`), "What it spent before stays spent.", "The raise stays inside the deployment's, the project's and every scoped limit.", posts, audited] }
      : { title: `Approve ${p.approval.action} on ${item}`, confirm: "Approve and resume", ...common, lines: [on(`with its usual limit${usual}`), "This gate is advisory: pi reads your answer, and the worker enforces nothing and grants no permission.", posts, audited] };
  }
  if (p.approval.decision === "declined") {
    return { title: `Decline ${raise ? `${item}'s raise` : `${p.approval.action} on ${item}`}`, confirm: "Decline and resume", ...common, lines: [on(`with your answer and its usual limit${usual}`), "Nothing is approved.", posts, audited] };
  }
  return { title: `Ask a question back on ${item}`, confirm: "Ask and resume", ...common, lines: [on(`with your question and its usual limit${usual}`), "Nothing is approved: pi can ask for it again.", posts, audited] };
}

/**
 * A forge plan's run fields (`plan.runFields`, job-actions' `runFieldsSummary`: what the job will run with, taken from
 * the trigger as the file says NOW) as the preview's lines, so the operator sees what a re-run or an answer starts before
 * it spends. Names only: the secret profile by its name, never a secret or a reference. A model or cap the job leaves to
 * the deployment says so; the other fields appear only when set. Every value is escaped by the preview's template.
 *
 * `under`, a folder run's alone (issue #1456): the deployment's own `{ maxTurns, maxCostUsd }` as they apply now, each a value, the
 * word or null for no limit, or undefined where this console cannot read it. Then the turns and the cap are always said, also
 * that there is none: the run before may have kept a number this one does not (a chained child's, an agent's own start).
 */
export function runFieldsLines(f, lead, under = null) {
  if (f === null || typeof f !== "object") return [];
  const none = (value) => value === null || isNoLimit(value);
  const own = (value) => value !== null && value !== undefined;
  const cap = own(f.maxCostUsd) && !isNoLimit(f.maxCostUsd) ? `per-job cap $${fieldText(f.maxCostUsd)}`
    : under === null ? `per-job cap ${isNoLimit(f.maxCostUsd) ? "no limit of its own, so the deployment's where it sets one" : "the deployment's"}`
    : under.maxCostUsd === undefined ? "per-job cap the deployment's, which is not known here"
    : none(under.maxCostUsd) ? "no per-job dollar cap" : `per-job cap the deployment's $${fieldText(under.maxCostUsd)}`;
  const turns = own(f.maxTurns) ? [turnsText(f.maxTurns)]
    : under === null ? []
    : [under.maxTurns === undefined ? "the deployment's turns, which are not known here" : none(under.maxTurns) ? "no turn limit, as the deployment says" : `the deployment's ${turnsText(under.maxTurns)}`];
  const parts = [
    ...(f.flow !== null && f.flow !== undefined ? [`flow ${fieldText(f.flow)}`] : []),
    `model ${f.model !== null && f.model !== undefined ? fieldText(f.model) : "the deployment's default"}`,
    ...(f.models !== null && f.models !== undefined ? [`allowed models ${fieldText(f.models)}`] : []),
    ...(typeof f.modelSelection?.pool === "string" ? [`shared pool ${poolTitleOf(f.modelSelection.pool)}`] : f.modelSelection?.strategy === "random" ? [`random pool ${fieldText(f.modelSelection.candidates)}`] : []),
    ...(Array.isArray(f.fallbackModels) && f.fallbackModels.length > 0 ? [`fallbacks ${fieldText(f.fallbackModels)}`] : []),
    // Issue #1456: "none" lifts the trigger's own cap alone, so the run still has the deployment's where one is set.
    cap,
    ...turns,
    // Issue #1008: only when set, so every other preview reads as it did.
    ...(f.maxSubscriptionUsd !== null && f.maxSubscriptionUsd !== undefined ? [`subscription allowance $${fieldText(f.maxSubscriptionUsd)} at list price`] : []),
    ...(f.secretsProfile !== null && f.secretsProfile !== undefined ? [`secret profile ${fieldText(f.secretsProfile)}`] : []),
    ...(f.image !== null && f.image !== undefined ? [`image ${fieldText(f.image)}`] : []),
    ...(f.backend !== null && f.backend !== undefined ? [`backend ${fieldText(f.backend)}`] : []),
    ...(f.packages !== null && f.packages !== undefined ? [`packages ${fieldText(f.packages)}`] : []),
    ...(f.mcp !== null && f.mcp !== undefined ? [`MCP ${fieldText(f.mcp)}`] : []),
    ...(Array.isArray(f.privateEndpoints) && f.privateEndpoints.length > 0 ? [`private endpoints ${fieldText(f.privateEndpoints)}`] : []),
    // Issue #1409: only when set, so every other preview reads as it did.
    ...(typeof f.thinkingLevel === "string" ? [`thinking ${fieldText(f.thinkingLevel)}, or the nearest level each model has`] : []),
    // Issue #1321: the same, for the labels its machine must hold.
    ...(Array.isArray(f.requires) && f.requires.length > 0 ? [`only on a machine labelled ${fieldText(f.requires)}`] : []),
    ...(f.mayMerge === true ? ["may merge through the forge’s checks and approvals"] : []),
  ];
  return [`${lead}: ${parts.join("; ")}`];
}

/** One project of a priorities plan as the preview lists it: its weight, and its repos and reason when it names them. */
function priorityLine(p) {
  const repos = Array.isArray(p.repos) ? p.repos.map(String).join(", ") : p.repos !== undefined ? String(p.repos) : "";
  return `${String(p.id)}: weight ${String(p.weight)}${repos !== "" ? `, repos ${repos}` : ""}${p.reason !== undefined ? `, reason: ${String(p.reason)}` : ""}`;
}

/** A failed job's row in a bulk list, as the preview shows and the ticket binds it. */
const failedLine = (j) => `${j.jobId} on ${j.queue}, ${plural(j.attemptsMade, "attempt")}${j.target ? `, ${j.target}` : ""}`;

/**
 * A bulk preview's last line when more match than one action takes: the text for the answer's `summary`, and the bar's
 * markup with "not in this action" in bold, as the ConfirmStates card draws it (lower case: the bold carries it).
 */
function notInThisAction(lead, tail = "") {
  return { text: `${lead} not in this action${tail}`, bar: html`${lead} <b>not in this action</b>${tail}` };
}

/** The failed job `jobId` as the bulk planner reads it now (optionally in `queue`), or the refusal. */
async function failedJob(ctx, jobId, queue) {
  const read = await ctx.a.rm.planFailedBulk({ url: ctx.a.paths.valkeyUrl, filter: queue ? { queue } : {}, limit: BULK_MAX });
  if (read?.invalid) return { refusal: String(read.invalid) };
  if (read?.unreachable) return { refusal: "the failed jobs could not be read (is Valkey reachable?); nothing was changed", status: 503 };
  const job = (read?.jobs ?? []).find((j) => j.jobId === jobId);
  if (!job) return { refusal: `job ${jobId} is not among the failed jobs as read now (the newest ${BULK_MAX}${queue ? ` of ${queue}` : ""}); nothing to do` };
  return { job };
}

/**
 * Issue #1357: what an answer answers, as Needs you names it: "web#415 (gh-7b21)", the item and the run that asked. Several
 * requests can carry the same words, so every preview of an answer says it first and the banner after it says it again. The
 * run alone where no item is known.
 */
export function answeredItem(target, runId) {
  const run = typeof runId === "string" && runId !== "" ? runId : null;
  if (typeof target !== "string" || target === "") return run ?? "its item";
  return `${shortRef(target)}${run === null ? "" : ` (${run})`}`;
}
/** The same of a council's plan. */
const councilItem = (plan) => answeredItem(plan.item, plan.runId);
/** Where the request a person took over is answered: its task, or the run that asked where it is about no item. */
const councilOpen = (plan) => (typeof plan.item === "string" ? { label: `Open ${shortRef(plan.item)}`, href: hrefOf("task", { item: plan.item }) } : typeof plan.runId === "string" ? { label: "Open the run that asked", href: hrefOf("run", { id: plan.runId }) } : null);

/** The whole reference and its forge, a line of its own: two repositories, or two forges, can share the short name. */
const answeredWhere = (plan) => (typeof plan.target === "string" && plan.target !== "" ? [`That is ${plan.target} on ${FORGE_LABELS[plan.forge] ?? plan.forge}.`] : []);

/** The banner after a question's answer: what was sent, or, for an always-on automation's, whose question it was. */
const answeredQuestion = (plan) => (typeof plan.resident === "string" ? `Answered the question resident ${plan.resident} asked` : answeredWords({ item: plan.target, said: plan.said }));

function failedOne({ name, kind, verb, fn }) {
  return {
    name,
    kind,
    // Issue #1357: the job leaves what the board and Needs you say of its task, so the next read is a fresh one.
    movesTask: true,
    paid: verb === "Retry",
    bulk: false,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const queue = str(body, "queue", { max: 200 });
      const got = await failedJob(ctx, jobId, queue);
      if (!got.job) return got;
      const j = got.job;
      if (verb === "Retry" && typeof j.retryRefusal === "string") return { refusal: j.retryRefusal };
      const holds = verb === "Retry" ? [...(await retryHolds(ctx, [j])).values()] : [];
      const reserve = holds[0]?.reserve ?? null;
      return {
        target: jobId,
        on: j.target ?? null,
        expect: { attemptsMade: j.attemptsMade, finishedOn: j.finishedOn },
        payload: { jobId },
        reserve,
        holds,
        summary: [`${verb} failed job ${failedLine(j)}`, verb === "Retry" ? "It goes back to waiting and runs again through every pre-spend gate, and the worker reserves for it again at pickup." : "The queue's copy goes; the run records its attempts wrote stay.", ...(verb === "Remove" && j.retryRefusal ? ["Its terminal local event signal is settled first; a pending successor becomes eligible."] : [])],
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm[fn]({ url: ctx.a.paths.valkeyUrl, jobId: entry.payload.jobId, expect: entry.expect });
      return funnelResult(res, { jobId: entry.payload.jobId, queue: res?.queue ?? null });
    },
  };
}

/** Issue #897: the bulk Retry preview's line when the run records could not be read to judge which jobs ran again since. */
export const SUPERSEDED_UNREAD_SENTENCE = "Whether any of these ran again later and completed could not be read, so none is left out.";

/** Issue #897: the bulk Retry preview's line for the failed jobs it leaves out because their work has since been done. */
export function supersededLeftOut(n) {
  return `Left out: ${plural(n, "failed job")} whose work ran again later and completed, so a retry would do it twice (Remove clears ${n === 1 ? "it" : "them"}).`;
}

/**
 * Issue #897: which of a bulk preview's failed jobs a later run has superseded, off the fleet reader's cached run window
 * (`supersededOf`), as a Map of each such job (the very object of `jobs`) to that run's id; null when the reader is not there or could not read the
 * window. By the object, not by its id: an id may have failed on two queues at two times, and a run between the two did only the
 * older one's work (issue #1885). Never throws.
 */
export async function supersededAmong(ctx, jobs) {
  if (typeof ctx?.a?.fleet?.supersededOf !== "function") return null;
  try {
    const out = new Map();
    // One reading holds an id once: an id's second failure is asked in the next.
    for (let left = [...jobs]; left.length > 0; ) {
      const now = new Map();
      for (const j of left) if (!now.has(j.jobId)) now.set(j.jobId, j);
      const got = await ctx.a.fleet.supersededOf([...now.values()].map((j) => ({ jobId: j.jobId, endedAt: Number(j.finishedOn ?? 0) })));
      if (!(got instanceof Map)) return null;
      for (const [id, run] of got) if (now.has(id)) out.set(now.get(id), run);
      left = left.filter((j) => now.get(j.jobId) !== j);
    }
    return out;
  } catch {
    return null;
  }
}

/** Issue #1885: `--replaced` where it cannot be said which jobs those are. Nothing goes on a guess. */
export const REPLACED_UNREAD_SENTENCE = "whether a later run did the work of these jobs could not be read, so none is removed; try again";

/**
 * Issue #1885: which failed jobs a removal is about beside its `queue` and `repo`: `jobIds`, the jobs it names and nothing
 * else; `replaced`, those whose work a later run completed; `before`, those that failed before that day began, in UTC.
 */
function failedChoice(body) {
  const { jobIds, replaced, before } = body ?? {};
  if (replaced !== undefined && replaced !== true) throw new BadRequest("replaced must be true, or left out");
  if (jobIds !== undefined) {
    if (!Array.isArray(jobIds) || jobIds.length === 0 || jobIds.length > BULK_MAX || jobIds.some((id) => typeof id !== "string" || !JOB_ID_RE.test(id))) throw new BadRequest(`jobIds must be 1 to ${BULK_MAX} job ids`);
    if (["queue", "repo", "replaced", "before"].some((key) => body[key] !== undefined)) throw new BadRequest("jobIds names the jobs by itself: leave queue, repo, replaced and before out");
  }
  let beforeMs = null;
  if (before !== undefined) {
    beforeMs = typeof before === "string" && /^\d{4}-\d{2}-\d{2}$/.test(before) ? Date.parse(`${before}T00:00:00.000Z`) : NaN;
    if (!Number.isSafeInteger(beforeMs) || new Date(beforeMs).toISOString().slice(0, 10) !== before) throw new BadRequest("before must be a day, YYYY-MM-DD");
  }
  return { jobIds: jobIds ?? null, replaced: replaced === true, beforeMs, before: before ?? null };
}

function failedAll({ name, kind, verb, fn }) {
  return {
    name,
    kind,
    movesTask: true,
    paid: verb === "Retry",
    bulk: true,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const queue = str(body, "queue", { max: 200 });
      const repo = str(body, "repo", { max: 512 });
      const only = verb === "Remove" ? failedChoice(body) : { jobIds: null, replaced: false, beforeMs: null, before: null };
      const filter = { ...(queue ? { queue } : {}), ...(repo ? { repo } : {}), ...(only.beforeMs !== null ? { before: only.beforeMs } : {}), ...(only.jobIds !== null ? { jobIds: only.jobIds } : {}) };
      // `replaced` looks past the newest hundred: the ones a later run did are the older ones as often as not.
      const read = await ctx.a.rm[only.replaced ? "listFailedJobs" : "planFailedBulk"]({ url: ctx.a.paths.valkeyUrl, filter, ...(only.replaced ? {} : { limit: BULK_MAX }) });
      if (read?.invalid) return { refusal: String(read.invalid) };
      if (read?.unreachable) return { refusal: "the failed jobs could not be read (is Valkey reachable?); nothing was changed", status: 503 };
      let jobs = read?.jobs ?? [];
      const among = `${queue ? ` in ${queue}` : ""}${repo ? ` for ${repo}` : ""}${only.before !== null ? ` from before ${only.before}` : ""}`;
      const done = only.replaced && jobs.length > 0 ? await supersededAmong(ctx, jobs) : new Map();
      // Issue #1885: a search that stopped before the oldest says so, also where it found nothing.
      const short = read.examinedAll === false;
      if (done === null) return { refusal: REPLACED_UNREAD_SENTENCE, status: 503, ownWords: true };
      const looked = jobs.length;
      if (only.replaced) jobs = jobs.filter((j) => done.has(j));
      const beyond = Math.max(0, jobs.length - BULK_MAX);
      jobs = jobs.slice(0, BULK_MAX);
      const unlooked = short ? `; only the newest ${FAILED_EXAMINE_MAX} of each queue were looked at, so an older one may match` : "; nothing to do";
      if (jobs.length === 0) return { refusal: only.jobIds !== null ? `none of these is a failed job as read now; nothing to do` : only.replaced && looked > 0 ? `no failed job${among} has a later run that completed its work${unlooked}` : `no failed job matches${among}${unlooked}`, ownWords: true };
      const noRetry = verb === "Retry" ? jobs.filter((j) => typeof j.retryRefusal === "string") : [];
      if (noRetry.length) jobs = jobs.filter((j) => typeof j.retryRefusal !== "string");
      if (noRetry.length && jobs.length === 0) return { refusal: noRetry[0].retryRefusal };
      const noRetryLine = noRetry.length ? `${plural(noRetry.length, "local event generation")} left out. ${noRetry[0].retryRefusal}` : null;
      const settleLine = verb === "Remove" && jobs.some((j) => typeof j.retryRefusal === "string") ? "Terminal local event signals are settled first; pending successors become eligible." : null;
      // Issue #897: a retry of a job whose work a later run has since done would do it again and pay for it, so Retry
      // leaves those out and says how many; Remove takes them, which is how they leave the queue. Where the run records
      // cannot be read, nothing is left out and the preview says it could not tell, as Retry did before.
      const judged = verb === "Retry" ? await supersededAmong(ctx, jobs) : null;
      const leftOut = judged === null ? 0 : jobs.filter((j) => judged.has(j)).length;
      if (judged !== null) jobs = jobs.filter((j) => !judged.has(j));
      if (jobs.length === 0) return { refusal: `${noRetryLine ? `${noRetryLine} Every other` : "every"} failed job that matches${queue ? ` in ${queue}` : ""}${repo ? ` for ${repo}` : ""} ran again later and completed, so none needs a retry; Remove clears them` };
      const supersededLine = verb !== "Retry" ? null : judged === null ? SUPERSEDED_UNREAD_SENTENCE : leftOut > 0 ? supersededLeftOut(leftOut) : null;
      const more = only.replaced ? beyond : Number(read.more ?? 0);
      const missing = Array.isArray(read.missing) ? read.missing : [];
      const holds = verb === "Retry" ? await retryHolds(ctx, jobs) : null;
      const reserves = holds === null ? null : new Map([...holds].map(([id, h]) => [id, h.reserve]));
      const reserveOf = (j) => (reserves ? reserves.get(j.jobId) : null);
      const lines = jobs.map((j) => `${failedLine(j)}${done.has(j) ? `, done since by ${done.get(j)}` : ""}${reserves ? reserveTail(reserveOf(j)) : ""}`);
      const floor = read.examinedAll === false && !only.replaced;
      // Issue #1885: what this removal leaves, said of the ids it was given and of the failed jobs it did not look at.
      const unseen = only.replaced ? Number(read.more ?? 0) : 0;
      const restLines = [...(floor && more === 0 ? [`Only the newest ${FAILED_EXAMINE_MAX} failed jobs of each queue were looked at, so older ones may match too`] : []), ...(missing.length > 0 ? [`Left alone, as no failed job now: ${missing.join(", ")}`] : []), ...(unseen > 0 ? [`Not looked at: ${read.examinedAll === false ? "at least " : ""}${plural(unseen, "older failed job")}`] : [])];
      // A count the scan stopped short of is a floor, "at least 3 more match and are", never "3 or more more".
      const past = more > 0 ? notInThisAction(`${floor ? "at least " : ""}${plural(more, "more matches and is", "more match and are")}`, ` (at most ${BULK_MAX} per action)`) : null;
      return {
        target: queue ?? repo ?? "failed",
        // What is left, in numbers and ids alone, so an agent's preview can say it too.
        ...(verb === "Remove" ? { rest: { more, atLeast: floor, unseen, missing } } : {}),
        targets: jobs.map((j) => ({ jobId: j.jobId, queue: j.queue, attemptsMade: j.attemptsMade, finishedOn: j.finishedOn, ...(j.target ? { target: j.target } : {}), ...(reserves ? { reserve: reserveOf(j) } : {}) })),
        // The filter rides the ticket for the banner after the write (`WRITE_RULES` `done`); the apply never reads it.
        payload: { ...(queue ? { queue } : {}), ...(repo ? { repo } : {}) },
        reserve: reserves ? bulkReserve(jobs.map(reserveOf)) : null,
        ...(holds === null ? {} : { holds: [...holds.values()] }),
        ...(verb === "Retry" && judged === null ? { supersededUnread: true } : {}),
        summary: [`${verb} ${plural(jobs.length, "failed job")}${among}; each is re-checked and acted on alone`, ...lines, ...(past ? [past.text] : []), ...restLines, ...(supersededLine ? [supersededLine] : []), ...(noRetryLine ? [noRetryLine] : []), ...(settleLine ? [settleLine] : [])],
        barLines: [...lines, ...(past ? [past.bar] : []), ...restLines, ...(supersededLine ? [supersededLine] : []), ...(noRetryLine ? [noRetryLine] : []), ...(settleLine ? [settleLine] : [])],
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm[fn]({ url: ctx.a.paths.valkeyUrl, jobs: entry.targets.map(({ jobId, attemptsMade, finishedOn }) => ({ jobId, attemptsMade, finishedOn })) });
      if (res?.invalid) return { invalid: String(res.invalid) };
      if (res?.unreachable !== undefined) return { unreachable: true };
      return { ok: true, results: (res?.results ?? []).map(resultRow) };
    },
  };
}

/** An instant a line can draw: a whole number of ms that `utcText` draws (0 to the leaf's `DEFER_TIME_MAX_MS`). */
const drawable = (ms) => Number.isSafeInteger(ms) && utcText(ms) !== "unknown";

/**
 * Why a queued job waits, as a preview line (`{ text, bar }`: the answer's summary and the bar's markup, every time a
 * `<time>` in the bar), from a `readWaiting`-shaped row. Issue #1298: the one wording every page, the chat and the pi
 * tools use (`waitWhy`, wait-words.mjs): the worker's own sentence for its reason, a job past its due said so, a reason
 * this console does not know said by its token. Null for no row: the preview then says nothing about why rather than
 * guess.
 */
export function waitingLine(row) {
  const parts = waitWhy(row);
  return parts === null ? null : { text: partsText(parts), bar: partsHtml(parts) };
}

/** What a queued job's cancel does, the preview's last line. */
const CANCEL_QUEUED_LINE = "It is removed from its queue before it starts; the run records of other jobs are not touched.";
/** The same of a job its machine lost, which would run once more (issue #1422). */
const CANCEL_LOST_LINE = "Its machine stopped while it ran, and it would run once more by itself. It does not, and its item is told so.";

/** What a cancel does to the approval request its job answers (issue #1357, `planCancelQueued`'s `approval`), or null. */
const CANCEL_APPROVAL_LINES = Object.freeze({
  ends: "A worker had already taken the decision this job carries, so its approval request ends with it: pi does not go on. Run the work again, and it can ask again.",
  waits: "The approval request it answers waits for a person again.",
  unread: "Whether the approval request it answers ends with it could not be read.",
});
/**
 * What a cancel does to the question a skill asked whose answer its job carries (issue #1436, `planCancelQueued`'s `question`).
 * A cancel ends it, so its run does not come back; an agent's leaves one no worker has taken the answer of to the person.
 */
const CANCEL_QUESTION_LINES = Object.freeze({
  ends: (asked) => `${asked} ends with it: pi does not go on, and nobody is asked again. Run the work again, and it can ask again.`,
  endsOpen: (asked) => `${asked} ends with it, and nobody is asked again. To answer it again instead, withdraw the answer on its task's page.`,
  waits: (asked) => `${asked} waits for a person again.`,
  unread: () => "Whether the question it answers ends with it could not be read.",
});
/** Which question that is, by what every role reads of it: its flow and the run that asked. Its words are an operator's. */
const questionNamed = (asked) => (typeof asked?.flow === "string" && JOB_ID_RE.test(asked?.runId ?? "") ? `The question ${asked.flow} asked in ${asked.runId}` : "The question it answers");
const agentActs = (ctx) => ctx.interventionOrigin === "agent" || ctx.session?.role === "agent";
/** The lines a cancel's preview has of what its job answers, from the planner's plan. */
function cancelEndsLines(plan, ctx) {
  const question = plan?.question === "endsOpen" && agentActs(ctx) ? "waits" : plan?.question;
  return [...(Object.hasOwn(CANCEL_APPROVAL_LINES, plan?.approval ?? "") ? [CANCEL_APPROVAL_LINES[plan.approval]] : []), ...(Object.hasOwn(CANCEL_QUESTION_LINES, question ?? "") ? [CANCEL_QUESTION_LINES[question](questionNamed(plan.questionAsked))] : [])];
}
/**
 * Issue #1241: whether cancelling `jobId` is a person's no to the council that let it go on: `{ project, falls }`, `falls` where that puts it back in shadow, or null for every other
 * run, for one a person said no to already, and for an agent's cancel, which says nothing of what a person thinks.
 */
async function councilNoOf(ctx, jobId) {
  const fleet = ctx.a.fleet;
  if (agentActs(ctx) || typeof fleet?.councils?.ofRun !== "function") return null;
  try {
    const council = await fleet.councils.ofRun(jobId);
    if (council === null || council.person !== null) return null;
    const at = projectAt(ctx.a.paths, council.project, ctx.fs);
    const stands = at.refusal || typeof fleet.councilSwitch?.standing !== "function" ? null : await fleet.councilSwitch.standing(at.cur);
    return { project: council.project, falls: stands?.afterNo?.falls === true, next: stands?.afterNo ?? null };
  } catch { return null; }
}
const councilNoLines = (no) => (no === null ? [] : [`${no.project}'s council let this run go on, so this is a person's no to it.${no.falls ? ` With it ${no.next.agreed} of its newest ${no.next.requests} agreed, and ${COUNCIL_BAR.agreed} have to, so it goes back to shadow.` : ""}`]);
/** The same in the banner, after what was cancelled. `done` is the act's own tense for one that stops a moment later. */
const councilNoDone = (no, when = "is back in shadow") => (no === null || no === undefined ? "" : `, a no to ${no.project}'s council${no.falls ? `, which ${when}` : ""}`);
/** Those lines for a held job, whose own row says nothing of what it answers: the same planner's, and none where it has none. */
async function heldEndsLines(ctx, jobId) {
  if (typeof ctx.a.rm.planCancelQueued !== "function") return [];
  return cancelEndsLines((await Promise.resolve().then(() => ctx.a.rm.planCancelQueued({ url: ctx.a.paths.valkeyUrl, jobId })).catch(() => null))?.plan, ctx);
}
/** Said after a cancel: a request or a question that was not seen to end, and a job whose question ended while it stayed in line. */
function cancelNote(res) {
  const said = [
    ...(res?.approval === "unread" ? ["whether the approval request it had taken ended could not be read"] : []),
    ...(res?.question === "unread" ? ["whether the question it answers ended could not be read, so its run may come back"] : []),
    ...(res?.left ? ["it is still in line: its question ended, so it refuses itself when a worker takes it"] : []),
  ];
  return said.length === 0 ? {} : { note: said.join(", and ") };
}

/** Issue #1336: what still applies to a job started now, every time. */
export const START_NOW_STILL_LINE = "Still applies: machine slots, scoped limits, the budget and the model limits, checked at its pickup as for any job.";
/** Issue #1336: what a host that does not know Start now does with the job. */
export const START_NOW_OLDER_LINE = "A machine older than this console's release does not know Start now: there the job holds to its date, or asks its check again.";

/**
 * Issue #1336: a Start now preview's lines, from `planStartNow`'s plan: what is skipped (the date, or the wait check and
 * its profiles), what of the trigger's own wait still applies after a date, what still applies to every job, and what an
 * older host does. Profile names are an operator's words; Start now is a person's at the console.
 */
export function startNowLines(p) {
  const profiles = Array.isArray(p?.profiles) ? p.profiles.filter((x) => typeof x === "string") : [];
  const named = profiles.length > 0 ? ` (${profiles.join(", ")})` : "";
  const lines = [];
  if (p?.skip === "date") {
    lines.push("Skips its date. Its item is read once more, as at its date: a date label taken off or an item that is gone still ends the request.");
    const after = p.afterAhead === true ? "its trigger's own time" : null;
    const check = profiles.length > 0 ? `its wait check${named}` : null;
    if (after || check) lines.push(`Its trigger's own wait still applies after the date: ${[after, check].filter(Boolean).join(" and ")}.`);
  } else {
    lines.push(`Skips its wait check${named}, as if it had answered go; another delivery for the same item then finds it already cleared.`);
  }
  lines.push(START_NOW_STILL_LINE, START_NOW_OLDER_LINE);
  return lines;
}

/**
 * Issue #1361: what this deployment lets a held job wait for: the furthest a date and a time may lie, how long checks may go on,
 * and by a job's queue the wait checks every machine that may take it can ask, by name and never by path (`waitChecksOf`).
 */
export function heldLimitsOf(env, hosts = null) {
  const whole = (key, otherwise) => (/^[1-9][0-9]{0,15}$/.test(String(env?.[key] ?? "").trim()) ? Number(String(env[key]).trim()) : otherwise);
  return { datedMaxMs: deferredStartMaxOf(env), afterMaxMs: whole("PI_WAIT_AFTER_MAX_MS", WAIT_AFTER_MAX_DEFAULT_MS), waitMaxMs: whole("PI_WAIT_MAX_MS", 24 * 3600 * 1000), maxChecks: whole("PI_WAIT_MAX_CHECKS", 96), checksOf: (queue) => waitChecksOf(queue, hosts) };
}
/** The registry's rows for those checks, or null where they could not be read whole: then which checks there are is not known. */
async function heldHosts(ctx) {
  const s = (await snapshotOf(ctx, {}).catch(() => null))?.snapshot;
  return Array.isArray(s?.hostBudgets) && !s.queue?.fleetDegraded ? s.hostBudgets : null;
}

/** What a held job waits for, in a preview's words: its label, each instant in it as a time a person reads. */
export const heldLabelText = (label) => (typeof label === "string" && label !== "" ? label.replace(/\d{4}-\d{2}-\d{2}T[0-9:.]+Z/g, (at) => (Number.isFinite(Date.parse(at)) ? utcText(Date.parse(at)) : at)) : "its wait");

/** Issue #1361: the preview's lines of a held job's change, from `planHeldChange`'s plan: each of its time and its checks, was and will be. */
export function heldChangeLines(p, limits, now) {
  const at = (ms) => (ms === null ? { text: "none", bar: html`<b>none</b>` } : { text: utcText(ms), bar: html`<b>${exactTimeHtml(ms)}</b>` });
  const lines = [];
  if (p.was.at !== p.will.at) {
    const [a, b] = [at(p.was.at), at(p.will.at)];
    const wait = p.will.at === null ? "" : `, in ${ageText(p.will.at - now)}`;
    lines.push({ text: `Its time: ${a.text} becomes ${b.text}${wait}.`, bar: html`Its time: ${a.bar} becomes ${b.bar}${wait}.` });
  } else if (p.will.at !== null && p.will.at <= now) lines.push({ text: `Its time, ${at(p.will.at).text}, has passed.`, bar: html`Its time, ${at(p.will.at).bar}, has passed.` });
  else if (p.will.at !== null) lines.push({ text: `Its time stays ${at(p.will.at).text}.`, bar: html`Its time stays ${at(p.will.at).bar}.` });
  if (p.ownAfter !== null && p.ownAfter > now) lines.push({ text: `Its automation's own time stays too: ${utcText(p.ownAfter)}. It waits for the later of the two.`, bar: html`Its automation's own time stays too: ${exactTimeHtml(p.ownAfter)}. It waits for the later of the two.` });
  const was = p.was.checks.join(", ") || "none";
  const will = p.will.checks.join(", ") || "none";
  const used = p.checked === null ? "" : `, with ${p.checked} of ${limits.maxChecks} checks used`;
  if (was !== will) lines.push(`Its check: ${was} becomes ${will}${p.will.checks.length > 0 ? used : ""}.`);
  else if (p.will.checks.length > 0) lines.push(`Its ${p.will.checks.length === 1 ? "check" : "checks"} ${will} ${p.will.checks.length === 1 ? "stays" : "stay"}${used}.`);
  // The worker counts the longest wait from the first hold, so a time further out leaves the check one try.
  const first = Math.max(p.will.at ?? now, p.ownAfter ?? 0);
  if (p.will.checks.length > 0 && p.sinceAt !== null && first - p.sinceAt >= limits.waitMaxMs) lines.push(`It will have been held longer than ${ageText(limits.waitMaxMs)} by then, so its check is asked once: if that does not say go, the job ends.`);
  if (p.will.checks.some((name) => !p.was.checks.includes(name)) && limits.checksOf(p.queue) === null) lines.push("Which checks its machine has is not known here: one it does not have ends the job.");
  // Nothing ahead but the check: the worker asks it at its next look, which the change brings about, and a go starts the job.
  if (p.will.checks.length > 0 && first <= now) lines.push(`No time is left to wait for, so ${p.will.checks.length === 1 ? "its check is" : "its checks are"} asked at once: if ${p.will.checks.length === 1 ? "it says" : "they say"} go, the job starts.`);
  // The date came from a label, and the worker reads the item again: one moved to a day that has passed holds nothing.
  if (p.labelled === true && p.will.checks.length === 0) lines.push("Its date is a label on its item, which is read again at once: if the label now names a time that has passed, the job starts.");
  lines.push("It reserves nothing while it waits. When it starts, every limit is checked as for any job.");
  return lines;
}

/** Issue #1337: what clearing a cooldown does, the preview's last line. */
export const COOLDOWN_CLEAR_LINE = "The jobs waiting on it ask for it again now; its next failure sets a new cooldown as usual.";

/**
 * Issue #1337: how many jobs the fleet's waiting read finds held by `model`'s cooldown (a model wait's `models` naming it
 * `cooldown`), as a preview line: a floor where the read was cut, and said as not known where it could not be read.
 */
async function cooldownWaitingLine(ctx, model) {
  const s = await snapshotOf(ctx, { waiting: true });
  const w = s.snapshot?.waiting;
  if (!w || w.unreachable || !Array.isArray(w.rows)) return "How many jobs wait on it could not be read.";
  const n = w.rows.filter((r) => Array.isArray(r?.models) && r.models.some((m) => m?.ref === model && m.blocker === "cooldown")).length;
  const floor = w.truncated === true || Number(w.queuesCut ?? 0) > 0;
  return `${floor ? "At least " : ""}${plural(n, "job waits", "jobs wait")} on it${floor ? " (the waiting read was cut)" : ""}.`;
}

/**
 * One job's bulk result as the response and the audit carry it: the id, ok, and the refusal's sentence, with `partial`
 * kept where the funnel's answer had it (part of that job's change may have been made), so the bar never says "not
 * done" of a job whose hold may be gone.
 */
function resultRow(r) {
  if (r?.ok) return { jobId: String(r.jobId), ok: true, ...(r.queue ? { queue: String(r.queue) } : {}), ...(r.touchWarning || r.warning ? { touchWarning: "touch-tracking-incomplete" } : {}) };
  return { jobId: r?.jobId === null || r?.jobId === undefined ? null : String(r.jobId), ok: false, ...(r?.partial === true ? { partial: true } : {}), reason: r?.unreachable !== undefined ? "Valkey could not be reached for this job" : String(r?.invalid ?? "refused") };
}

const jobActions = [
  {
    name: "run-enqueue", kind: "run-enqueue", paid: true, bulk: false, needs: JOB_NEEDS,
    async preview(body, ctx) {
      const folder = str(body, "folder", { required: true, max: 4096 });
      const flow = str(body, "flow", { required: true, max: 128 });
      const task = str(body, "task", { required: true, max: 32768 });
      const env = { ...ctx.a.env, PI_DISPATCH_RUN_ROOTS: ctx.a.grantsEnv?.PI_DISPATCH_RUN_ROOTS ?? "", PI_DISPATCH_RUN_PER_HOUR: ctx.a.grantsEnv?.PI_DISPATCH_RUN_PER_HOUR ?? "3" };
      const result = await ctx.a.rm.checkDispatchRun({ folder, flow, env, aiInvoked: true, consumeRate: false, now: ctx.now });
      if (result.refused) return { refusal: result.refused };
      // Valkey did not answer the read of the hour's allowance (issue #987): the read model's sentence for it, which
      // Fire now says too, and 503, so the bar is Valkey's with Try again. It said "The paid-start allowance could not
      // be read." as a change refused, with Close and no word of what had not answered.
      if (result.unreachable) return { refusal: ctx.a.rm.ALLOWANCE_UNREAD ?? VALKEY_UNREACHABLE, status: 503 };
      const job = { folder, flow, task };
      const already = typeof ctx.a.rm.dispatchRunAlready === "function" && typeof ctx.a.paths?.valkeyUrl === "string" ? alreadyLine(ctx, `a run of flow ${flow} for this folder`, await ctx.a.rm.dispatchRunAlready({ url: ctx.a.paths.valkeyUrl, folder, flow, env }), true) : null;
      const reserve = ctx.a.rm.estimateReserve?.(job, reserveInputs(ctx)) ?? null;
      return { target: folder, payload: { job }, afterDigest: sha256(JSON.stringify(job)), reserve, holds: [{ data: { kind: "local", ...job }, reserve }], summary: [`Start local flow ${flow}`, "The folder, committed flow permission, clean tree and hourly limit are checked again before enqueue.", ...(already ? [already] : [])] };
    },
    async apply(entry, ctx) {
      const env = { ...ctx.a.env, PI_DISPATCH_RUN_ROOTS: ctx.a.grantsEnv?.PI_DISPATCH_RUN_ROOTS ?? "", PI_DISPATCH_RUN_PER_HOUR: ctx.a.grantsEnv?.PI_DISPATCH_RUN_PER_HOUR ?? "3" };
      const res = await ctx.a.rm.enqueueDispatchRun({ ...entry.payload.job, aiInvoked: true, env, now: ctx.now });
      // The count against the hour was made before the queue took this as a duplicate (issue #961): said, not left out.
      if (res?.deduplicated) return { invalid: `An equivalent run is already queued; nothing new was queued. ${START_USED}` };
      return funnelResult(res, { jobId: res?.jobId ?? null, queue: res?.queue ?? (env.PI_WORKER_NAME ? hostQueueName(env.PI_WORKER_NAME) : "pi-jobs") });
    },
  },
  {
    name: "cancel-active",
    kind: "cancel-active",
    paid: false,
    bulk: false,
    movesTask: true,
    needs: FLEET_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const no = await councilNoOf(ctx, jobId);
      return { target: jobId, payload: { jobId, no }, summary: [`Cancel running job ${jobId}`, "The worker that owns it is asked to stop its container; it answers within 10 seconds or the cancel says so.", ...councilNoLines(no)] };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.fleet.cancelActive({ jobId: entry.payload.jobId });
      if (res?.note) return { invalid: res.note };
      if (res?.ack !== undefined) return { ok: true, jobId: entry.payload.jobId, ack: res.ack === "" ? "the worker" : String(res.ack) };
      if (res?.timeout) return { invalid: CANCEL_TIMEOUT_SENTENCE };
      return { invalid: "the cancel was not acknowledged; check the worker log" };
    },
  },
  {
    name: "cancel-held",
    kind: "cancel-held",
    paid: false,
    bulk: false,
    movesTask: true,
    forgetsQuestions: true,
    needs: [...JOB_NEEDS, "fleet"],
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const s = await snapshotOf(ctx);
      if (!s.snapshot) return s;
      const row = (s.snapshot.held?.rows ?? []).find((r) => r?.jobId === jobId);
      if (!row) return { refusal: `job ${jobId} is not among the held jobs as read now; nothing to cancel` };
      const no = await councilNoOf(ctx, jobId);
      return { target: jobId, on: row.target ?? null, payload: { jobId, no }, summary: [`Cancel held job ${jobId}${row.target ? ` (${row.target})` : ""}, waiting for ${heldLabelText(row.label)}`, "It is removed from its queue with its hold; it spent nothing while it waited.", ...(await heldEndsLines(ctx, jobId)), ...councilNoLines(no)] };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.cancelHeldJob({ url: ctx.a.paths.valkeyUrl, jobId: entry.payload.jobId });
      return funnelResult(res, { jobId: entry.payload.jobId, ...cancelNote(res) });
    },
  },
  {
    name: "cancel-all-held",
    kind: "held-cancel-all",
    paid: false,
    bulk: true,
    movesTask: true,
    forgetsQuestions: true,
    needs: [...JOB_NEEDS, "fleet"],
    async preview(body, ctx) {
      const s = await snapshotOf(ctx);
      if (!s.snapshot) return s;
      const h = s.snapshot.held;
      if (!h || h.unreachable) return { refusal: "the held jobs could not be read; nothing was changed", status: 503 };
      const rows = (Array.isArray(h.rows) ? h.rows : []).filter((r) => typeof r?.jobId === "string" && JOB_ID_RE.test(r.jobId)).slice(0, BULK_MAX);
      if (rows.length === 0) return { refusal: "no job is held; nothing to cancel" };
      const more = Number(h.more ?? 0);
      const lines = rows.map((r) => `${r.jobId}${r.target ? ` (${r.target})` : ""}, waiting for ${heldLabelText(r.label)}`);
      const past = more > 0 ? notInThisAction(plural(more, "more held is", "more held are")) : null;
      return {
        target: "held",
        targets: rows.map((r) => ({ jobId: r.jobId, ...(r.target ? { target: String(r.target) } : {}), ...(r.label ? { label: String(r.label) } : {}) })),
        payload: {},
        summary: [`Cancel ${plural(rows.length, "held job")}; each is re-checked (still held) and removed alone`, ...lines, ...(past ? [past.text] : [])],
        barLines: [...lines, ...(past ? [past.bar] : [])],
      };
    },
    async apply(entry, ctx) {
      const results = [];
      for (const t of entry.targets) {
        const res = await ctx.a.rm.cancelHeldJob({ url: ctx.a.paths.valkeyUrl, jobId: t.jobId });
        results.push(resultRow(res?.ok ? { ...res, jobId: t.jobId } : { jobId: t.jobId, invalid: res?.invalid ?? "refused", partial: res?.partial === true }));
      }
      return { ok: true, results };
    },
  },
  {
    // Issue #737: take a job that never started out of its queue (waiting, delayed, prioritized or paused, held or not),
    // by the planner's rules (`job-actions.mjs` `planCancelQueued`: no attempt made, never stalled back, no recovery it
    // owes a record, not a scheduler's next run). The preview says why the job waits, in the worker's words; the confirm
    // re-finds the job and refuses one that changed or started since (`cancelQueuedJob`, against `expect`).
    name: "cancel-queued",
    kind: "cancel-queued",
    paid: false,
    bulk: false,
    movesTask: true,
    forgetsQuestions: true,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const queue = str(body, "queue", { max: 200 });
      const res = await ctx.a.rm.planCancelQueued({ url: ctx.a.paths.valkeyUrl, jobId, queue: queue ?? null });
      // The read's own error can name a host, so the answer says Valkey in fixed words (the log is not this preview's).
      if (res?.unreachable !== undefined) return { refusal: "the queued job could not be read (is Valkey reachable?); nothing was changed", status: 503 };
      if (typeof res?.refusal === "string") return { refusal: res.refusal, ...(Number.isSafeInteger(res.status) ? { status: res.status } : {}) };
      const p = res?.plan;
      if (!p || typeof p.queue !== "string") return { refusal: "the change could not be planned" };
      if (typeof p.machine === "string") {
        return {
          target: jobId, payload: { jobId, queue: p.queue }, expect: { queue: p.queue, attemptsMade: p.attemptsMade, stalledCounter: p.stalledCounter, machine: p.machine },
          summary: [`Cancel job ${jobId}${p.target ? ` (${p.target})` : ""}, which waits for its machine ${p.machine}`, CANCEL_LOST_LINE], barLines: [CANCEL_LOST_LINE],
        };
      }
      const why = waitingLine(p.waiting);
      const no = await councilNoOf(ctx, jobId);
      const ends = [...cancelEndsLines(p, ctx), ...councilNoLines(no)];
      return {
        target: jobId,
        payload: { jobId, queue: p.queue, no },
        // What the confirm holds the job to: where it was found, and that it has still made no attempt and never stalled.
        expect: { queue: p.queue, attemptsMade: p.attemptsMade, stalledCounter: p.stalledCounter },
        summary: [`Cancel queued job ${jobId}${p.target ? ` (${p.target})` : ""}`, ...(why ? [why.text] : []), CANCEL_QUEUED_LINE, ...ends],
        barLines: [...(why ? [why.bar] : []), CANCEL_QUEUED_LINE, ...ends],
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.cancelQueuedJob({ url: ctx.a.paths.valkeyUrl, jobId: entry.payload.jobId, expect: entry.expect });
      return funnelResult(res, { jobId: entry.payload.jobId, queue: typeof res?.queue === "string" ? res.queue : entry.payload.queue, held: res?.held === true, ...cancelNote(res) });
    },
  },
  {
    // Issue #1336: a person starts a job held on its date or its wait check now. The preview says what is skipped and
    // what still applies; the confirm re-reads the job's wait and refuses one that moved or changed since, writes the
    // mark the worker's wait gate honours (`wait:start:<id>`, naming who) and promotes the job (`startNowJob`).
    name: "start-now",
    kind: "start-now",
    paid: true,
    bulk: false,
    movesTask: true,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const queue = str(body, "queue", { max: 200 });
      const res = await ctx.a.rm.planStartNow({ url: ctx.a.paths.valkeyUrl, jobId, queue: queue ?? null, now: ctx.now });
      if (res?.unreachable !== undefined) return { refusal: "the held job could not be read (is Valkey reachable?); nothing was changed", status: 503 };
      if (typeof res?.refusal === "string") return { refusal: res.refusal, ...(Number.isSafeInteger(res.status) ? { status: res.status } : {}) };
      const p = res?.plan;
      if (!p || typeof p.queue !== "string") return { refusal: "the change could not be planned" };
      const why = waitingLine(p.waiting);
      const lines = startNowLines(p);
      const holds = [...(await retryHolds(ctx, [{ jobId, queue: p.queue }])).values()];
      const reserve = holds[0]?.reserve ?? null;
      return {
        target: jobId,
        payload: { jobId, queue: p.queue },
        // What the confirm holds the job to: where it was found, and the wait its record described then.
        expect: { queue: p.queue, why: p.why, recordedAt: p.recordedAt },
        reserve,
        holds,
        summary: [`Start held job ${jobId}${p.target ? ` (${p.target})` : ""} now`, ...(why ? [why.text] : []), ...lines],
        barLines: [...(why ? [why.bar] : []), ...lines],
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.startNowJob({ url: ctx.a.paths.valkeyUrl, jobId: entry.payload.jobId, expect: entry.expect, by: ctx.session?.name, now: ctx.now });
      return funnelResult(res, { jobId: entry.payload.jobId, queue: typeof res?.queue === "string" ? res.queue : entry.payload.queue, ...(typeof res?.skip === "string" ? { skip: res.skip } : {}) });
    },
  },
  {
    // Issue #1361: a person gives a held job another time, another check, or takes one of the two away. The preview says what was
    // and what will be; the confirm writes it only while the job still waits as the preview read it (`changeHeldJob`), and its
    // worker holds it to the new wait. It starts nothing: a job held on neither would, so that is refused for Start now.
    name: "held-change",
    kind: "held-change",
    paid: false,
    bulk: false,
    movesTask: true,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const queue = str(body, "queue", { max: 200 });
      // The time as the form showed it (`shown`): sent back as it was, it is not one a person gave. It is the later of a request's date
      // and its automation's own time, so taking it for a new date would move the date too.
      const given = body?.after === undefined || body?.after === null ? null : str(body, "after", { max: 64 }) ?? "";
      const after = given !== null && given === (str(body, "shown", { max: 64 }) ?? null) ? null : given;
      const check = str(body, "check", { max: 64 }) ?? HELD_CHECK_KEEP;
      const limits = heldLimitsOf(ctx.a.env ?? {}, await heldHosts(ctx));
      const now = Number(typeof ctx.now === "function" ? ctx.now() : Date.now());
      const res = await ctx.a.rm.planHeldChange({ url: ctx.a.paths.valkeyUrl, jobId, queue: queue ?? null, after, check, limits, now: ctx.now });
      if (res?.unreachable !== undefined) return { refusal: "the held job could not be read (is Valkey reachable?); nothing was changed", status: 503 };
      if (typeof res?.refusal === "string") return { refusal: res.refusal, ...(Number.isSafeInteger(res.status) ? { status: res.status } : {}) };
      const p = res?.plan;
      if (!p || typeof p.queue !== "string") return { refusal: "the change could not be planned" };
      const lines = heldChangeLines(p, limits, now);
      return {
        target: jobId,
        // Whether Undo can put it back: its time is not one that moves, or the old one is still ahead, by more than a preview's life.
        payload: { jobId, queue: p.queue, after, check, was: p.was, timed: p.was.at !== p.will.at, back: p.was.at === p.will.at || p.was.at === null || p.was.at > now + 10 * 60_000 },
        expect: { queue: p.queue, why: p.why, recordedAt: p.recordedAt, digest: p.digest },
        summary: [`Change when held job ${jobId}${p.target ? ` (${p.target})` : ""} starts`, ...lines.map((l) => (typeof l === "string" ? l : l.text))],
        barLines: lines.map((l) => (typeof l === "string" ? l : l.bar)),
      };
    },
    async apply(entry, ctx) {
      const { jobId, after, check } = entry.payload;
      const res = await ctx.a.rm.changeHeldJob({ url: ctx.a.paths.valkeyUrl, jobId, after, check, limits: heldLimitsOf(ctx.a.env ?? {}, await heldHosts(ctx)), expect: entry.expect, now: ctx.now });
      return funnelResult(res, { jobId, queue: typeof res?.queue === "string" ? res.queue : entry.payload.queue, ...(res?.woken === false ? { note: "a machine looks at it at its old time first" } : {}) });
    },
  },
  {
    // Issue #1337: a person clears one model's cooldown, from Models or a job waiting on it. The preview names the model,
    // when its cooldown would have ended and how many jobs the waiting read finds held by it; the confirm deletes the key
    // only while it is the cooldown the preview read, then wakes those jobs (`clearModelCooldown`).
    name: "cooldown-clear",
    kind: "cooldown-clear",
    paid: false,
    bulk: false,
    needs: [...JOB_NEEDS, "fleet"],
    async preview(body, ctx) {
      const model = str(body, "model", { required: true, max: 200 });
      const res = await ctx.a.rm.planCooldownClear({ url: ctx.a.paths.valkeyUrl, model, now: ctx.now });
      if (res?.unreachable !== undefined) return { refusal: "the model's cooldown could not be read (is Valkey reachable?); nothing was changed", status: 503 };
      if (typeof res?.refusal === "string") return { refusal: res.refusal, ...(Number.isSafeInteger(res.status) ? { status: res.status } : {}) };
      const p = res?.plan;
      if (!p || !Number.isSafeInteger(p.until)) return { refusal: "the change could not be planned" };
      const waiting = await cooldownWaitingLine(ctx, p.model);
      // Issue #1605: a cooldown is one payer's, so where a login has one each is said with whose it is.
      const rows = Array.isArray(p.rows) ? p.rows : [{ login: null, until: p.until }];
      const ends = rows.every((row) => row.login === null)
        ? [{ text: `Its cooldown would end at ${utcText(p.until)}.`, bar: html`Its cooldown would end at ${exactTimeHtml(p.until)}.` }]
        : rows.map(({ login, until }) => { const whose = login === null ? "For an API key" : `On the login ${login}`; return { text: `${whose} it would end at ${utcText(until)}.`, bar: html`${whose} it would end at ${exactTimeHtml(until)}.` }; });
      return {
        target: p.model,
        payload: { model: p.model },
        expect: { until: p.until, rows: rows.map(({ login, until }) => ({ login, until })) },
        summary: [`Clear the cooldown of ${p.model}`, ...ends.map((end) => end.text), waiting, COOLDOWN_CLEAR_LINE],
        barLines: [...ends.map((end) => end.bar), waiting, COOLDOWN_CLEAR_LINE],
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.clearModelCooldown({ url: ctx.a.paths.valkeyUrl, model: entry.payload.model, expect: entry.expect, now: ctx.now });
      return funnelResult(res, { model: entry.payload.model, ...(Number.isSafeInteger(res?.woken) ? { woken: res.woken } : {}) });
    },
  },
  failedOne({ name: "retry-failed", kind: "failed-retry", verb: "Retry", fn: "retryFailedJob" }),
  failedOne({ name: "remove-failed", kind: "failed-remove", verb: "Remove", fn: "removeFailedJob" }),
  failedAll({ name: "retry-all-failed", kind: "failed-retry-all", verb: "Retry", fn: "retryFailedJobs" }),
  failedAll({ name: "remove-all-failed", kind: "failed-remove-all", verb: "Remove", fn: "removeFailedJobs" }),
  {
    name: "run-fork",
    kind: "run-fork",
    paid: true,
    bulk: false,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const { rm, paths } = ctx.a;
      const { entry, position, point: selectedPoint, provider, model, thinking, message } = body;
      const point = typeof selectedPoint === "string" ? /^([A-Za-z0-9_-]{1,128}):(before|at)$/.exec(selectedPoint) : null;
      if (selectedPoint !== undefined && (!point || entry !== undefined || position !== undefined)) return { refusal: "fork-point-invalid" };
      const request = { jobId, entry: point ? point[1] : entry, position: point ? point[2] : position ?? "before", provider, model, thinking, message };
      const read = await rm.planRunFork({ ...request, url: paths.valkeyUrl, logsDir: paths.logsDir, triggersPath: paths.triggersPath ?? null, ...reserveInputs(ctx), fs: ctx.fs, now: ctx.now });
      const got = planned(read);
      if (!got.plan) return got;
      const p = got.plan;
      const already = alreadyLine(ctx, `a run of flow ${String(p.job.flow)} on this item`, read.already, false, true);
      return { target: jobId, on: p.job.target ?? null, payload: { plan: p, ...(read.goesOnUnread === true ? { goesOnUnread: true } : {}) }, reserve: p.reserve ?? null, holds: holdsOf(p),
        afterDigest: sha256(JSON.stringify(request)),
        summary: [`Fork ${jobId} ${p.job.fork.position} entry ${p.job.fork.fromEntry}`, `Branch ${p.branch}: a separate pull request on queue ${p.queue}; the original run is preserved`, ...(p.job.thinkingLevel ? [`Thinking level: ${p.job.thinkingLevel}`] : []), ...runFieldsLines(p.runFields, "It runs as its trigger says now"), ...(already ? [already] : []), ...goesOnUnread(ctx, jobId, read)],
        // What was typed, to the person who typed it alone: the audit row holds the request's digest (`afterDigest`).
        ...(p.job.fork.message ? { diff: textHtml(p.job.fork.message) } : {}) };
    },
    async apply(entry, ctx) {
      const { rm, paths } = ctx.a;
      const res = await rm.enqueueRunFork(entry.payload.plan, { goesOnUnread: entry.payload.goesOnUnread === true, url: paths.valkeyUrl, logsDir: paths.logsDir, triggersPath: paths.triggersPath ?? null, ...reserveInputs(ctx), fs: ctx.fs, now: ctx.now });
      return funnelResult(res, { jobId: res?.jobId ?? null, queue: res?.queue ?? null });
    },
  },
  {
    name: "trigger-fire",
    kind: "trigger-fire",
    paid: true,
    bulk: false,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const row = index(body);
      // The entry the page drew (issue #1359 row 4), read before anything can refuse, as every field of a preview is.
      const pageDigest = str(body, "pageDigest", { max: 64 });
      const after = runAfterOf(body, ctx);
      if (after.refusal) return { refusal: after.refusal };
      if (ctx.session?.role === "agent" || ctx.surface === "tool") {
        const grants = paidStartEnvironment(ctx.a.env, ctx.a.grantsEnv);
        if (grants.refusal) return grants;
      }
      const result = await ctx.a.rm.planTriggerFire({ index: row, triggersPath: ctx.a.paths.triggersPath, url: ctx.a.paths.valkeyUrl, ...(await reserveInputsLive(ctx)), grantsEnv: ctx.a.grantsEnv ?? process.env, fs: ctx.fs, now: ctx.now, lookAlready: true, ...(after.at !== null ? { after: after.at } : {}), ...(typeof pageDigest === "string" ? { pageDigest } : {}) });
      if (result.unreachable) return { refusal: "The deployment's queue could not be read, so Fire now could not be previewed. Nothing was changed." };
      const got = planned(result);
      if (!got.plan) return got;
      const p = got.plan;
      const already = alreadyLine(ctx, "a hand-fired run of this cron trigger", result.already, true);
      return { target: p.schedulerId, payload: { plan: p }, reserve: p.reserve, holds: holdsOf(p), beforeDigest: p.fileDigest, summary: [...(Array.isArray(p.summary) ? p.summary : []), ...(already ? [already] : [])] };
    },
    async apply(entry, ctx) {
      if (ctx.session?.role === "agent" || ctx.surface === "tool") {
        const grants = paidStartEnvironment(ctx.a.env, ctx.a.grantsEnv);
        if (grants.refusal) return { invalid: grants.refusal };
      }
      const res = await ctx.a.rm.enqueueTriggerFire(entry.payload.plan, { triggersPath: ctx.a.paths.triggersPath, url: ctx.a.paths.valkeyUrl, ...reserveInputs(ctx), grantsEnv: ctx.a.grantsEnv ?? process.env, fs: ctx.fs, now: ctx.now });
      return funnelResult(res, { jobId: res?.jobId ?? null, queue: res?.queue ?? null });
    },
  },
  // Issue #1254: a project's roadmap updated now, by a person: its roadmap trigger fired once through Fire now's own
  // planner (`allowRoadmap`), a paid run with the same preview, reserve and confirm.
  {
    name: "roadmap-update-now",
    kind: "roadmap-update-now",
    paid: true,
    bulk: false,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const project = str(body, "project", { required: true, max: 64 });
      const row = roadmapTriggerRow(ctx, project);
      if (row.refusal) return row;
      const result = await ctx.a.rm.planTriggerFire({ index: row.index, triggersPath: ctx.a.paths.triggersPath, url: ctx.a.paths.valkeyUrl, ...(await reserveInputsLive(ctx)), grantsEnv: ctx.a.grantsEnv ?? process.env, fs: ctx.fs, now: ctx.now, lookAlready: true, allowRoadmap: true });
      if (result.unreachable) return { refusal: "The deployment's queue could not be read, so Update now could not be previewed. Nothing was changed." };
      const got = planned(result);
      if (!got.plan) return got;
      const p = got.plan;
      const already = alreadyLine(ctx, "a hand-started update of this roadmap", result.already, true);
      return { target: p.schedulerId, payload: { plan: p, project }, reserve: p.reserve, holds: holdsOf(p), beforeDigest: p.fileDigest, summary: [`Update ${project}'s roadmap now: its roadmap trigger runs once`, ...(Array.isArray(p.summary) ? p.summary : []), ...(already ? [already] : [])] };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.enqueueTriggerFire(entry.payload.plan, { triggersPath: ctx.a.paths.triggersPath, url: ctx.a.paths.valkeyUrl, ...reserveInputs(ctx), grantsEnv: ctx.a.grantsEnv ?? process.env, fs: ctx.fs, now: ctx.now });
      return funnelResult(res, { jobId: res?.jobId ?? null, queue: res?.queue ?? null });
    },
  },
  {
    name: "rerun",
    kind: "run-rerun",
    paid: true,
    bulk: false,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const { rm, paths } = ctx.a;
      const after = runAfterOf(body, ctx), agent = piGoesOnOf(body, ctx);
      if (after.refusal ?? agent.refusal) return { refusal: after.refusal ?? agent.refusal };
      const read = await rm.planRerun({ url: paths.valkeyUrl, logsDir: paths.logsDir, jobId, triggersPath: paths.triggersPath ?? null, ...(await reserveInputsLive(ctx)), fs: ctx.fs, now: ctx.now, ...(after.at !== null ? { after: after.at } : {}), ...(agent.name !== null ? { agent: agent.name, deployment: modelsHere(ctx) } : {}) });
      const got = planned(read);
      if (!got.plan) return got;
      const p = got.plan;
      // Issue #961: a run like this one that is already queued or running is said, never refused.
      const already = alreadyLine(ctx, p.kind === "cron" ? "a hand-fired run of this cron trigger" : p.kind === "forge" ? `a run of flow ${String(p.job?.flow)} on this item` : `a run of flow ${String(p.job?.flow)} for this folder`, read?.already, ctx.session?.role === "agent" || ctx.surface === "tool");
      if (ctx.session?.role === "agent" || ctx.surface === "tool") {
        const checked = await checkAgentRerun(p, { rm, env: ctx.a.env, grantsEnv: ctx.a.grantsEnv, now: ctx.now });
        if (checked.refusal) return checked;
        p.agentAdmitted = true;
      }
      const what = p.kind === "forge" ? `${p.forge} run, rebuilt from its retained job data with a new delivery id` : p.kind === "cron" ? "cron run, fired once by hand from its trigger as the triggers file says now" : "local run, its folder, flow and task queued again";
      return {
        target: jobId,
        on: p.job?.target ?? null,
        expect: { rerunAuthority: rerunAuthorityDigest(p) },
        payload: { plan: p, ...(read?.goesOnUnread === true ? { goesOnUnread: true } : {}) },
        reserve: p.reserve ?? null,
        holds: holdsOf(p),
        ...(read?.already ? { already: true } : {}),
        summary: [agent.name === null ? `Re-run ${jobId}: a ${what}` : `Let pi go on with ${jobId}: a ${what}`, ...(agent.name === null ? [] : piGoesOnLines(p)), `On queue ${p.queue}${typeof p.job?.flow === "string" ? `, flow ${p.job.flow}` : ""}`, ...(p.kind === "local" ? runFieldsLines(p.runFields, "It runs with", deploymentLimits(ctx)) : runFieldsLines(p.runFields, "It runs as its trigger says now")), ...(after.at !== null ? [`Held until ${new Date(after.at).toISOString()}: at that moment the worker reads ${p.kind === "cron" ? "the trigger" : "the item"} again and starts against it as it is then`] : []), ...(already ? [already] : []), ...goesOnUnread(ctx, jobId, read)],
      };
    },
    async apply(entry, ctx) {
      const { rm, paths } = ctx.a;
      let replay = {};
      if (entry.payload.plan.kind === "forge") {
        const id = /^console-([a-f0-9]{16})$/.exec(entry.payload.plan.deliveryId ?? "");
        if (!id) return { invalid: "The re-run identity is no longer valid; preview it again." };
        // Routing hashes this prospective ID. Replaying the host-minted identity makes the fresh
        // read compare the same route; actual host/queue or execution changes must still refuse.
        replay = { random: n => { if (n !== 8) throw new Error("unexpected re-run identity size"); return Buffer.from(id[1], "hex"); } };
      }
      // The confirmed plan's own date, so the fresh plan is the same plan (a forge job carries it in its data).
      const datedAt = entry.payload.plan.job?.deferredStart?.at ?? entry.payload.plan.deferredStart?.at;
      const fresh = await rm.planRerun({ url: paths.valkeyUrl, logsDir: paths.logsDir, jobId: entry.target, triggersPath: paths.triggersPath ?? null, ...(await reserveInputsLive(ctx)), ...replay, fs: ctx.fs, now: ctx.now, lookAlready: false, ...(Number.isSafeInteger(datedAt) ? { after: datedAt } : {}), ...(entry.payload.plan.agent !== undefined ? { agent: entry.payload.plan.agent } : {}) });
      // A re-plan whose reads went unanswered (issue #961) showed no change: nothing was sent, and Valkey is why.
      if (fresh?.unread === true) return { unreachable: true };
      // Whether it still goes on was read at the preview and is not now: the person was not told that this may be a second run beside it.
      if (fresh?.goesOnUnread === true && entry.payload.goesOnUnread !== true) return { unreachable: true };
      // Issue #1360: what the planner refuses now it refuses in its own words, a run that is at work again among them.
      if (typeof fresh?.refusal === "string") return { invalid: fresh.refusal };
      if (!fresh?.plan || rerunAuthorityDigest(fresh.plan) !== entry.expect?.rerunAuthority) return { invalid: "The re-run source or current trigger changed; preview the run again before enqueueing." };
      let counted = false;
      if (ctx.session?.role === "agent" || ctx.surface === "tool") {
        counted = true;
        const checked = await checkAgentRerun(fresh.plan, { rm: ctx.a.rm, env: ctx.a.env, grantsEnv: ctx.a.grantsEnv, now: ctx.now, consumeRate: true });
        if (checked.refusal) return { invalid: checked.refusal, ...(checked.partial === true ? { partial: true } : {}) };
      }
      // `counted` (issue #987): an add that was not confirmed says the start this confirm counted was used.
      const res = await ctx.a.rm.enqueueRerun(entry.payload.plan, { url: ctx.a.paths.valkeyUrl, now: ctx.now, ...(counted ? { counted: true } : {}) });
      const out = funnelResult(res, { jobId: res?.jobId ?? null, queue: res?.queue ?? null });
      // Issue #1361: a refused run that was run again here is not run again with the ones a fleet upgrade left.
      if (out.ok && entry.payload.plan.touchSource) await ctx.a.fleetUpgrade?.settleRerun?.(entry.target, true)?.catch(() => {});
      // An agent's re-run was counted against the hour before this: an answer that queued nothing says the start is gone.
      if (counted && typeof out.invalid === "string" && out.partial !== true) return { ...out, invalid: `${out.invalid}${/[.!?]$/.test(out.invalid) ? "" : "."} ${START_USED}` };
      if (counted && out.unreachable) return { invalid: `Nothing was queued and one start of this hour's dispatch_run allowance was used: the queue could not be reached`, partial: true };
      return out;
    },
  },
  {
    name: "parked-answer",
    kind: "parked-answer",
    paid: true,
    bulk: false,
    // Issue #1175: its write changes what a question count reads, so the fleet reader drops its question reads.
    forgetsQuestions: true,
    answers: true,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      if (body.decision !== undefined && !["approve", "decline"].includes(body.decision)) return { refusal: "approval decision must be approve or decline; nothing was queued" };
      const jobId = jobIdOf(body);
      // Issue #1165: a choice question's answer is one of its keys, alone; the planner builds the reply from its label and
      // refuses a choice sent beside a decision or text.
      const choice = body.choice !== undefined ? str(body, "choice", { required: true, max: 24 }) : null;
      const answerText = typeof body.text === "string" ? body.text : "";
      const text = body.decision === "approve" ? "/approve" : body.decision === "decline" ? `/decline${answerText.trim() ? ` ${answerText.trim()}` : ""}` : answerText;
      const keep = str(body, "keep", { max: 64 }) ?? null;
      const { rm, paths } = ctx.a;
      // `by` is the session's token name, never anything the body says: the trail comment names who answered.
      const request = { jobId, text, ...(choice !== null ? { choice } : {}), ...(body.answers !== undefined ? { answers: body.answers } : {}), ...(body.questionId !== undefined || body.generation !== undefined ? { asked: { questionId: str(body, "questionId", { required: true, max: 64 }), generation: Number(body.generation) } } : {}), by: ctx.session.name, ...forOf(ctx), ...(body.draftRunId !== undefined ? { draftRunId: str(body, "draftRunId", { required: true, max: 200 }), draftDigest: str(body, "draftDigest", { required: true, max: 64 }) } : {}) };
      const got = planned(await rm.planParkedAnswer({ ...request, url: paths.valkeyUrl, logsDir: paths.logsDir, triggersPath: paths.triggersPath ?? null, ...(await reserveInputsLive(ctx)), fs: ctx.fs, now: ctx.now }));
      if (!got.plan) return got;
      const p = got.plan;
      const kept = await keepAsked(keep, got.settles, ctx);
      if (kept.refusal) return kept;
      const answer = String(p.job?.trigger?.comment?.body ?? "");
      const said = answerPreviewWords(p, { label: p.approval ? null : choiceLabelOf(answer), by: whoOf(ctx), ask: got.ask ?? null });
      const council = await councilLines(ctx, (row) => row?.jobId === jobId, body.decision ?? choice, Array.isArray(body.answers) ? body.answers : null);
      const summary = [said.title, ...(said.about === null ? answeredWhere(p) : []), ...beforeLast(said.lines, [...kept.lines, ...council]), ...runFieldsLines(p.approval?.decision === "approved" && p.approval.action === "budget-raise" ? { ...p.runFields, maxCostUsd: p.approval.cap } : p.runFields, p.approval ? "It runs as the original trigger says now" : "It runs as the comment trigger says now")];
      return {
        target: jobId,
        payload: { plan: p, says: said, keep: kept.keep, request },
        about: said.about,
        reserve: p.reserve ?? null,
        holds: holdsOf(p),
        // The answer's digest, never its text: the audit row's afterDigest (INT-CONSOLE-AUDIT-LOG).
        afterDigest: sha256(answer),
        summary,
        ...keepBar(summary, kept),
        diff: textHtml(answer),
      };
    },
    async apply(entry, ctx) {
      const source = entry.payload.plan.job?.console;
      if (source?.draftRunId) {
        // A draft that could not be read is nothing sent (issue #961): the answer is Valkey's, never a thrown read's.
        let current;
        try {
          current = await ctx.a.answerer?.privateDraft(entry.payload.plan.jobId);
        } catch {
          return { unreachable: true };
        }
        if (!current || current.digest !== source.draftDigest || current.meta?.draftRunId !== source.draftRunId) return { invalid: "The draft changed or expired; reload the run and preview the answer again." };
      }
      const { rm, paths } = ctx.a;
      // Issue #1360: planned again over the same words, so a question that closed since the preview queues nothing.
      const again = () => rm.planParkedAnswer({ ...entry.payload.request, url: paths.valkeyUrl, logsDir: paths.logsDir, triggersPath: paths.triggersPath ?? null, ...reserveInputs(ctx), fs: ctx.fs, now: ctx.now });
      const res = await rm.enqueueParkedAnswer(entry.payload.plan, { url: paths.valkeyUrl, again });
      const out = funnelResult(res, { jobIds: Array.isArray(res?.jobIds) ? res.jobIds.map(String) : [], queue: res?.queue ?? null });
      const p = entry.payload.plan;
      if (out.ok && p.job?.console?.draftRunId) {
        try {
          const tracked = await ctx.a.answerer?.sent({ runId: p.jobId, draftRunId: p.job.console.draftRunId, digest: p.job.console.draftDigest, text: p.job.trigger.comment.body, by: ctx.session.name });
          if (!tracked) out.warning = "draft-tracking-incomplete";
        } catch { out.warning = "draft-tracking-incomplete"; }
      }
      const unkept = out.ok ? await keepNow(entry.payload.keep, ctx) : null;
      if (unkept !== null) out.note = unkept;
      return out;
    },
  },
  {
    // Issue #917 (REQ-QUESTION-LIFECYCLE): an operator's answer to a fresh-mode question. PAID, because the answer starts
    // the asking trigger's new run, whose cap the preview shows (`estimateReserve` over the asking job); the answer job
    // itself spends nothing. The question is named by its record's id and the generation the page drew: a question asked
    // again since refuses, so a person never answers a version they did not see. The text is in the preview alone; the
    // audit row carries its sha256 (`afterDigest`).
    // Issue #1166: a resident's question is answered on its record and queues nothing, so its preview says `free`, which
    // this action opts into (`mayBeFree`, as `resident-message` does for a side with no model): its confirm is then not
    // drawn as a paid act, and its button not as one.
    name: "question-answer",
    kind: "question-answer",
    paid: true,
    mayBeFree: true,
    bulk: false,
    // Issue #1175: its write changes what a question count reads, so the fleet reader drops its question reads.
    forgetsQuestions: true,
    answers: true,
    async preview(body, ctx) {
      const id = str(body, "questionId", { required: true, max: 64 });
      const generation = Number(body.generation);
      if (body.decision !== undefined && body.decision !== "" && !["approve", "decline", "choice"].includes(body.decision)) return { refusal: "a decision is approve, decline or choice; nothing was queued" };
      // Issue #1165: a choice names one of the question's keys, with the decision `choice` and no text (the planner's rule). Issue #1566: the
      // task's form sends the picked choice, or the person's own words, and no decision beside either, so a choice alone is one.
      const choice = body.choice !== undefined ? str(body, "choice", { required: true, max: 24 }) : null;
      const keep = str(body, "keep", { max: 64 }) ?? null;
      const decision = ["approve", "decline", "choice"].includes(body.decision) ? body.decision : choice !== null ? "choice" : null;
      const request = { id, generation, text: typeof body.text === "string" ? body.text : "", decision, ...(choice !== null ? { choice } : {}), ...(body.answers !== undefined ? { answers: body.answers } : {}), ...(body.again === true ? { again: true } : {}), by: ctx.session.name, ...forOf(ctx) };
      const got = planned(await ctx.a.rm.planQuestionAnswer({ ...request, folder: folderOf(body, ctx), url: ctx.a.paths.valkeyUrl, triggersPath: ctx.a.paths.triggersPath ?? null, ...(await reserveInputsLive(ctx)), now: ctx.now }));
      if (!got.plan) return got;
      const p = got.plan;
      const kept = await keepAsked(keep, got.settles, ctx);
      if (kept.refusal) return kept;
      if (p.folder === true) return folderAnswerPreview(got, kept, ctx);
      if (typeof p.resident === "string") {
        // Issue #1166: the answer as the resident's file will carry it, its words in the preview alone.
        const said = p.choice ? `/choose ${p.choice.key}` : p.decision === "approved" ? "/approve" : p.decision === "declined" ? `/decline${p.text ? ` ${p.text}` : ""}` : p.text;
        const verb = p.choice ? `Choose "${p.choice.label}" (${p.choice.key}) for` : p.decision === "approved" ? "Approve" : p.decision === "declined" ? "Decline" : "Answer";
        return {
          target: p.id,
          payload: { plan: p, request },
          about: got.ask ? `${p.resident} asked${got.item ? ` on ${got.item}` : ""}: “${got.ask}”` : null,
          reserve: null,
          free: true,
          afterDigest: sha256(said),
          summary: [`${verb} the question resident ${p.resident} asked on its page, as ${ctx.session.name}`, `The answer reaches ${p.resident} as a file in its read-only /inbox, written by its own worker: within seconds while it runs, or when it next starts.`, "It starts no run and spends nothing."],
          ...(p.text ? { diff: textHtml(p.text) } : {}),
        };
      }
      const answer = String(p.job?.trigger?.comment?.body ?? "");
      // Issue #1581: a choice about main that the worker does itself starts no run of the automation that fixes it.
      const own = p.aboutMain !== undefined ? mainAnswerLine(p.choice?.key, p.aboutMain, ctx) : null;
      if (own !== null) return {
        target: p.id,
        payload: { plan: p, keep: kept.keep, request },
        about: askLine(got.ask, p),
        reserve: null,
        ...(own.free && { free: true }),
        afterDigest: sha256(answer),
        summary: [`Answer ${shortItem(p.target)}: ${p.choice.label}`, own.line, `Once it is taken, your answer is posted on ${shortItem(p.target)} as a comment, with your name, ${whoOf(ctx)}.`, ...kept.lines, "Audited as question-answer, with your name."],
        diff: textHtml(answer),
      };
      const summary = beforeLast([p.said?.set ? (p.said.set.asks ? `Ask pi something first on ${shortItem(p.target)}` : p.said.set.questions === 1 ? `Answer ${shortItem(p.target)}` : `Answer all ${p.said.set.questions} questions on ${shortItem(p.target)}`) : p.choice ? `Answer ${shortItem(p.target)}: ${p.choice.label}` : `${decision === "approve" ? "Approve" : decision === "decline" ? "Decline" : "Answer"} ${shortItem(p.target)}`, ...(askLine(got.ask, p) === null ? answeredWhere(p) : []), p.waits === true ? GOES_ON : "The worker takes the answer before it spends anything, then starts a new run of the flow that asked, with the question and this answer as its input; that run is the one that costs money.", ...(p.said?.set?.asks ? [SET_ASKS_FIRST, ...(p.waits === true ? [BACK_WHERE_IT_WAITS] : [])] : []), ...runFieldsLines(p.runFields, "It runs as its trigger says now"), `Once it is taken, your answer is posted on ${shortItem(p.target)} as a comment, with your name, ${whoOf(ctx)}.`, "Audited as question-answer, with your name."], [...kept.lines, ...(await councilLines(ctx, (row) => row?.question?.id === id, p.choice?.key ?? (decision === "choice" ? null : decision)))]);
      return {
        target: p.id,
        payload: { plan: p, keep: kept.keep, request },
        about: askLine(got.ask, p),
        reserve: p.reserve ?? null,
        holds: holdsOf(p),
        afterDigest: sha256(answer),
        summary,
        ...keepBar(summary, kept),
        diff: textHtml(answer),
      };
    },
    async apply(entry, ctx) {
      const { rm, paths } = ctx.a;
      const again = () => rm.planQuestionAnswer({ ...entry.payload.request, url: paths.valkeyUrl, triggersPath: paths.triggersPath ?? null, ...reserveInputs(ctx), now: ctx.now });
      const res = await rm.enqueueQuestionAnswer(entry.payload.plan, { url: paths.valkeyUrl, now: ctx.now, again });
      const out = funnelResult(res, { jobIds: Array.isArray(res?.jobIds) ? res.jobIds.map(String) : [], queue: res?.queue ?? null });
      const unkept = out.ok ? await keepNow(entry.payload.keep, ctx) : null;
      if (unkept !== null) out.note = unkept;
      return out;
    },
  },
  {
    // Issue #1470 (REQ-QUESTION-LIFECYCLE "A To do"): a person reports a To do, done with what pi asked to have back, or that it
    // cannot be done with why. PAID as `question-answer` is, for the run the report starts, whose cap the preview shows. What
    // was written is in the preview alone, the person's own to read before they confirm; the audit row carries its sha256, and
    // the comment on the item says who reported and what came of it.
    name: "todo-report",
    kind: "todo-report",
    paid: true,
    // Issue #1462: a resident's To do queues no run, so its report is no paid act (`free`, as a resident's answer is).
    mayBeFree: true,
    bulk: false,
    forgetsQuestions: true,
    answers: true,
    async preview(body, ctx, { hosts } = {}) {
      const id = str(body, "questionId", { required: true, max: 64 });
      const outcome = str(body, "outcome", { required: true, max: 16 });
      const words = (key) => (typeof body[key] === "string" ? body[key] : undefined);
      const rule = { outcome, keep: body.keep, rule: body.rule };
      // `hosts` are the ones `todo-site` opened: no page names them here, since saying Open to you now of a site opens none.
      const got = planned(await ctx.a.rm.planTodoReport({ url: ctx.a.paths.valkeyUrl, id, generation: Number(body.generation), outcome, reference: words("reference"), date: words("date"), note: words("note"), photo: words("photo"), ...(hosts !== undefined ? { hosts } : {}), folder: folderOf(body, ctx), by: ctx.session.name, ...forOf(ctx), triggersPath: ctx.a.paths.triggersPath ?? null, ...(await reserveInputsLive(ctx)), now: ctx.now }));
      if (!got.plan) return got;
      const p = got.plan;
      const kept = await ruleAsked(rule, got.settles, ctx);
      if (kept.refusal) return kept;
      if (typeof p.resident === "string") return residentReportPreview(p, got, ctx, kept);
      if (p.folder === true) return folderReportPreview(got, ctx, kept);
      const report = String(p.job?.trigger?.comment?.body ?? "");
      const item = shortItem(p.target);
      const unticked = openStepsLines(p, { words: ctx.session.role !== "agent" });
      return {
        target: p.id,
        payload: { plan: p, keep: kept.keep },
        about: askLine(got.ask, p),
        reserve: p.reserve ?? null,
        holds: holdsOf(p),
        afterDigest: sha256(report),
        ...(p.report.outcome === "done" && { wayOut: TODO_NOT_YET }),
        summary: [
          todoReportTitle(p.report.outcome, `the To do on ${item}`),
          ...(askLine(got.ask, p) === null ? answeredWhere(p) : []),
          ...(todoWay(p.report.outcome) ? todoWayLines(p.report.outcome) : ["pi-dispatch cannot check it: pi goes on with your word."]),
          ...(p.reviewSays === undefined ? [] : [p.reviewSays]),
          ...(p.lineUnread === true ? ["Whether a report of it waits in line already could not be read. The worker takes the first one alone, and refuses any other with a comment on the item."] : []),
          ...(p.leftOut.length > 0 ? [`pi asked to have back: ${p.leftOut.join(", ")}. Your report has none, and goes as it is.`] : []),
          ...unticked,
          "The worker takes the report before it spends anything, then starts a new run of the flow that asked, under its automation as it is now, with this report and the steps as its input; that run is the one that costs money. Where a limit or a gate stops it before it starts, the To do asks again with your report kept.",
          ...runFieldsLines(p.runFields, "It runs as its trigger says now"),
          todoWay(p.report.outcome) ? `Then a comment on ${item} says that ${ctx.session.name} chose another way for it, and not which. What you write here goes to pi and to operators, never into that comment.` : `Then a comment on ${item} says that ${whoOf(ctx)} reported it and whether it was done. What you write here goes to pi and to operators, never into that comment.`,
          ...kept.lines,
          "Audited as todo-report, with your name.",
        ],
        diff: textHtml(report),
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.enqueueQuestionAnswer(entry.payload.plan, { url: ctx.a.paths.valkeyUrl, now: ctx.now });
      const out = funnelResult(res, { jobIds: Array.isArray(res?.jobIds) ? res.jobIds.map(String) : [], queue: res?.queue ?? null });
      const unkept = out.ok ? await keepNow(entry.payload.keep, ctx) : null;
      if (unkept !== null) out.note = unkept;
      return out;
    },
  },
  // Issue #1470: the three changes that leave a To do open, each a person's, free, and queuing nothing: a step ticked or not,
  // a hold until a day, and a hold taken off. Issue #1462: a resident's To do the same, named by its automation (`todoNamed`).
  // a hold until a day, and a hold taken off. The record's compare-and-set is the one judge, so a report that came first wins.
  todoChange("todo-tick", "tick", (body) => ({ steps: (Array.isArray(body.steps) ? body.steps : [body.steps]).map((s) => (typeof s === "number" ? s : typeof s === "string" && /^[1-9]$/.test(s) ? Number(s) : null)), done: body.done === undefined ? true : body.done, ...(body.over === undefined ? {} : { over: body.over }) }), (p) => [
    p.over === true ? `Say that it is over already at step ${p.steps[0]} of ${p.of} ${todoOn(p)}${p.steps[0] < p.of ? ", so nobody has to do the steps after it" : ""}` : `${p.done ? "Tick" : "Take back the tick of"} ${p.steps.length === 1 ? `step ${p.steps[0]} of ${p.of}` : `steps ${p.steps.join(", ")} of ${p.of}`} ${todoOn(p)}`,
    ...p.words.filter((w) => w !== null).map((w) => `It says: ${w}`),
    `Every operator sees it, with your name, and ${todoReader(p)} reads which steps were ticked once the To do is reported.`,
  ]),
  todoChange("todo-hold", "hold", (body) => ({ holdKind: str(body, "hold", { required: true, max: 16 }), day: str(body, "day", { required: body.until === undefined, max: 10 }) ?? null, ...(body.until === undefined ? {} : { until: typeof body.until === "number" ? body.until : Number.NaN }), ...(typeof body.note === "string" ? { note: body.note } : {}) }), (p) => [
    untilLine(p.until, p.holdKind === "ordered" ? p.first ? `Wait for ${todoNamed(p)} until ` : `Say that ${todoNamed(p)} is ordered, until ` : `Ask again about ${todoNamed(p)} on `),
    // Another day for what was said before: the order stays the one that was placed, by the person who placed it.
    ...(p.first ? [`${p.first.by} stays the one who ${p.holdKind === "ordered" ? "ordered it" : "asked"}; it says beside that who moved the day.`] : []),
    ...(p.pastNeeded ? [`pi needs it by ${todoDayText(Date.parse(`${p.pastNeeded}T00:00:00Z`))}, which is before that day.`] : []),
    // Issue #1470: what was ordered is in pi's plan once it goes on; why a person put one off is theirs.
    ...(p.note === "" ? [] : [`${p.first ? "The" : "Your"} note, for operators${p.holdKind === "ordered" ? `, and for ${todoReader(p)} once the To do is reported` : ""}: ${p.note}`]),
    ...(p.holdKind === "ordered" ? [`${todoReader(p)} reads that day too, once the To do is reported.`] : []),
    ...(typeof p.resident === "string"
      ? [`Until ${untilWord(p)} it asks nobody, and nothing starts. ${p.until % 86_400_000 === 0 ? "On that day" : "Then"} it asks ${p.holdKind === "ordered" ? "you: Did it arrive?" : "again."}`, `${p.resident} taking it off its page ends it, held or not.`]
      : [...(p.note === "" ? [] : [`The note never stands in a comment on ${shortItem(p.target)}.`]), `Until ${untilWord(p)} its task waits in In line and asks nobody: no run starts and no slot is held. ${p.until % 86_400_000 === 0 ? "On that day" : "Then"} it asks ${p.holdKind === "ordered" ? "you: Did it arrive?" : "again."}`, "No follow-up goes on the task meanwhile, and its issue or pull request closing ends the To do, as it ends any question."]),
  ]),
  todoChange("todo-release", "release", () => ({}), (p) => [untilLine(p.until, "Stop waiting for ", `: ${todoNamed(p)} asks again now`), "Nothing starts: it stands in Needs you, to be reported."]),
  {
    // Issue #917, writer 4 of REQ-QUESTION-LIFECYCLE: an operator says an item no longer needs a question. Person-only and
    // audited (the funnel's row); free, and it starts nothing. The record keeps the operator's token name as a digest.
    name: "question-withdraw",
    kind: "question-withdraw",
    paid: false,
    bulk: false,
    // Issue #1175: its write changes what a question count reads, so the fleet reader drops its question reads.
    forgetsQuestions: true,
    async preview(body, ctx) {
      const id = str(body, "questionId", { required: true, max: 64 });
      const generation = Number(body.generation);
      const got = planned(await ctx.a.rm.planQuestionWithdraw({ url: ctx.a.paths.valkeyUrl, id, generation, logsDir: ctx.a.paths.logsDir, now: ctx.now }));
      if (!got.plan) return got;
      // Issue #1470: what only a person can do is a To do, which was reported and not answered.
      const todo = got.plan.cue === QUESTION_TODO_CUE;
      const [thing, given, again] = todo ? ["To do", "report", "The flow can ask for it again; asking again opens it again."] : ["question", "answer", "The flow can ask it again; asking again opens it again."];
      const first = [`Withdraw the ${thing} on ${answeredItem(got.plan.target, got.plan.askedRunId)}`, ...answeredWhere(got.plan)];
      return { target: got.plan.id, payload: { plan: got.plan }, summary: typeof got.plan.lost === "string"
        ? [...first, `It was ${todo ? "reported" : "answered"}, and ${got.plan.lost}, the run that took the ${given}, is on no queue and left no record: pi does not go on with it.`, again]
        : got.plan.answered === true
        ? [...first, `The new run its ${given} queued does not start (a queued one is refused when it is picked up, and spends nothing), and it is not queued again.`, again]
        : [...first, `It stops showing as waiting, and no ${given} ${todo ? "of" : "to"} it can start a run.`, again] };
    },
    async apply(entry, ctx) {
      return funnelResult(await ctx.a.rm.withdrawQuestion(entry.payload.plan, { url: ctx.a.paths.valkeyUrl, by: ctx.session.name, now: ctx.now }), {});
    },
  },
  {
    // Issue #1357 (REQ-APPROVAL-GATES): a person ends an approval request nothing can decide any more, because its trigger's
    // policy changed since it asked. While it stood, every run on its item was refused over it, and one asked with no
    // deadline stood for ever. Person-only and audited; free, and it starts nothing. Judged again at the confirm, on the live
    // triggers file: a request that follows its trigger is approved or declined, never ended.
    name: "approval-end",
    kind: "approval-end",
    paid: false,
    bulk: false,
    forgetsQuestions: true,
    movesTask: true,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const { rm, paths } = ctx.a;
      const got = planned(await rm.planApprovalEnd({ url: paths.valkeyUrl, requestId: str(body, "requestId", { required: true, max: 64 }), triggersPath: paths.triggersPath ?? null, logsDir: paths.logsDir ?? null, now: ctx.now }));
      if (!got.plan) return got;
      const p = got.plan;
      return { target: p.jobId, payload: { plan: p }, summary: [`End the request of ${answeredItem(p.target, p.jobId)}, as ${ctx.session.name}`, ...answeredWhere(p), ...(p.lost === true ? ["This ends the request. Nothing starts. The task can run again.", `It asked to approve ${p.action}. The job that took its answer is gone, so pi does not go on with it.`] : p.runGone === true ? ["This ends the request. Nothing is approved and nothing starts. The task can run again.", `It asked to approve ${p.action}. The run that asked has left the run history, so no answer can be sent from here. A reply on its item still decides it instead, for as long as pi's saved conversation is kept.`] : ["This ends the request. Nothing is approved and nothing starts. The task can run again.", `It asked to approve ${p.action}. Its automation changed or moved since pi asked; putting it back lets you decide instead.`]), "Nothing is written on the forge: the request's comment and its waiting label stay on the issue."] };
    },
    async apply(entry, ctx) {
      return funnelResult(await ctx.a.rm.endApproval(entry.payload.plan, { url: ctx.a.paths.valkeyUrl, by: ctx.session.name, triggersPath: ctx.a.paths.triggersPath ?? null, logsDir: ctx.a.paths.logsDir ?? null, now: ctx.now }), {});
    },
  },
  {
    // Issue #1357 (REQ-ANSWER-WITHDRAW): an answer, a decline, a question back or an approval given at a console, taken back
    // while its run has not started: the cancel of its queued job (`planAnswerWithdraw`), after which the request waits as
    // before. A person's alone, free, and once a worker took the answer it is refused, at the preview and at the confirm.
    name: "answer-withdraw",
    kind: "answer-withdraw",
    paid: false,
    bulk: false,
    forgetsQuestions: true,
    movesTask: true,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const queue = str(body, "queue", { max: 200 });
      const got = await ctx.a.rm.planAnswerWithdraw({ url: ctx.a.paths.valkeyUrl, jobId, queue: queue ?? null, now: ctx.now });
      if (got?.unreachable !== undefined) return { refusal: "the queued answer could not be read (is Valkey reachable?); nothing was changed", status: 503 };
      if (typeof got?.refusal === "string") return { refusal: got.refusal, ...(Number.isSafeInteger(got.status) ? { status: got.status } : {}) };
      const p = got?.plan;
      if (!p) return { refusal: "the change could not be planned" };
      const item = shortItem(p.target);
      // Issue #1470: a To do is reported, so it is the report that comes back, and the To do that asks again.
      const what = p.todo === true ? "report" : p.said?.label ? "choice" : { approved: "approval", declined: "decline", question: "question" }[p.said?.decision] ?? "answer";
      const said = p.said?.label ?? p.said?.words ?? null;
      // Issue #1568: and what it kept for the whole project goes with it.
      const kept = p.todo === true ? null : await keptByAnswer(p.settles, ctx);
      const opened = !(p.report?.hosts?.length > 0) ? [] : typeof ctx.a.fleet?.sitesStillOpen === "function" ? await ctx.a.fleet.sitesStillOpen(p.questionId, p.report.hosts) : p.report.hosts;
      return {
        target: jobId,
        payload: { plan: p, item, kept },
        summary: [
          `Take back ${p.by === ctx.session.name ? "your" : / for /.test(p.by) ? `the ${what} of ${p.by}` : `${p.by}'s`}${/ for /.test(p.by) ? "" : ` ${what}`} on ${item}`,
          ...(said === null ? [] : [`It says: ${said}`]),
          ...(p.report ? [["Reference", p.report.reference], ["Date", p.report.date === undefined ? undefined : todoDayText(Date.parse(`${p.report.date}T00:00:00Z`))], [p.report.outcome === "cannot" ? "What stops them" : "Note", p.report.note?.replace(/\s+/g, " ")]].filter(([, value]) => value !== undefined).map(([part, value]) => `${part}: ${value}`) : []),
          `Its run has not started, so nothing was posted${p.what === "approval" ? ", decided" : ""} or spent: ${jobId} leaves the line.`,
          ...(opened.length > 0 ? [`What you opened stays open: ${opened.join(", ")}. Close ${opened.length === 1 ? "it" : "them"} on the To do, or on Fleet > Network.`] : []),
          p.waits && p.todo === true ? (Number.isSafeInteger(p.heldUntil) ? `It does not ask again now: the To do goes on waiting for ${todoUntilText(p.heldUntil)}, in In line, with its ticks as they are.` : "The To do asks again, with its ticks as they are and the day it expires as it was.") : p.waits ? "The request waits for a person again, with its choices and the day it expires as they were." : "No open question of it is on record: it closed since, or an older release asked it, so it may not ask again.",
          ...(kept === null ? [] : [`It is no longer kept for the whole project ${kept.project} either.`]),
          ...(p.drafted ? ["The draft it came from counts as dropped: the next answer is in your own words."] : []),
          "Audited as answer-withdraw, with your name.",
        ],
      };
    },
    async apply(entry, ctx) {
      const { plan } = entry.payload;
      const res = await ctx.a.rm.withdrawAnswer(plan, { url: ctx.a.paths.valkeyUrl, now: ctx.now });
      const out = funnelResult(res, { jobId: plan.jobId, ...(res?.approval === "unread" ? { note: "whether its request still asks could not be read" } : {}) });
      if (out.ok && plan.drafted) {
        // The answer counted its draft as sent when it was confirmed; nothing was sent after all.
        const undone = await Promise.resolve().then(() => ctx.a.answerer?.takenBack?.({ runId: plan.drafted.draftSourceRunId, draftRunId: plan.drafted.draftRunId, digest: plan.drafted.draftDigest })).catch(() => false);
        if (undone !== true) out.note = "its draft still counts as sent";
      }
      const stays = out.ok ? await dropKept(entry.payload.kept, ctx) : null;
      if (stays !== null) out.note = `${out.note ? `${out.note}, and ` : ""}${stays}`;
      return out;
    },
  },
  {
    // Issue #1240 (REQ-PROJECT-COUNCIL): Decide now, a person takes a request over while its council waits or votes. The record is
    // the worker's and is written by the worker's own function first, so that of a person and a council that finishes at that
    // moment one is first; only then is the job asked to stop, by the cancel a person already has. What it had stays as advice. A
    // worker that does not answer changes nothing of that: the votes it goes on collecting are counted as taken over.
    name: "council-take-over",
    kind: "council-take-over",
    paid: false,
    bulk: false,
    // Its write gives a person their request back, on every list and in every count.
    forgetsQuestions: true,
    needs: [...JOB_NEEDS, "fleet"],
    async preview(body, ctx) {
      const got = planned(await ctx.a.rm.planCouncilTakeOver({ url: ctx.a.paths.valkeyUrl, council: str(body, "council", { required: true, max: 64 }), now: ctx.now }));
      if (!got.plan) return got;
      const p = got.plan;
      return {
        target: p.jobId, payload: { plan: p }, open: councilOpen(p), ...(p.voting ? { waits: "Waiting for its worker to say that it stopped the job, 10 seconds at most." } : {}),
        summary: [
          `Decide ${councilItem(p)} yourself, as ${ctx.session.name}, without waiting for ${p.project}'s council`,
          p.voting ? `Its job ${p.jobId} is stopped. The votes it has${Number.isSafeInteger(p.voted) && p.voted > 0 ? `, ${p.voted} so far,` : ""} stay beside the request as advice.` : `It has not started, so it never will: no member is asked.`,
          !p.voting ? "This costs nothing, and nothing was spent."
            : p.overdue ? `This costs nothing. It ran out of time long ago and its worker never said what its votes cost, so its whole ${usd2(p.capMicros)} stays counted in ${p.project}'s day.`
              : `This costs nothing. What its votes cost so far is spent, and the rest of its ${usd2(p.capMicros)} goes back to ${p.project}'s day when its worker ends it.`,
          "The request still waits for your answer, on its task. If the council finishes before you confirm, nothing is stopped and its votes stand.",
        ],
      };
    },
    async apply(entry, ctx) {
      const { plan } = entry.payload;
      const taken = await ctx.a.rm.takeCouncil(plan, { url: ctx.a.paths.valkeyUrl, now: ctx.now });
      if (!taken?.ok) return funnelResult(taken, {});
      if (!taken.voting) return { ok: true, jobId: plan.jobId };
      const stop = await Promise.resolve().then(() => ctx.a.fleet.cancelActive({ jobId: plan.jobId })).catch(() => null);
      if (stop?.ack !== undefined) return { ok: true, jobId: plan.jobId, ack: stop.ack === "" ? "the worker" : String(stop.ack) };
      return { ok: true, jobId: plan.jobId, note: plan.overdue ? `no worker answered for the job: it settles nothing, and its whole ${usd2(plan.capMicros)} stays counted in ${plan.project}'s day.` : `no worker said that it stopped the job: it ends by itself ${withinText(plan)}, and what it says settles nothing.` };
    },
  },
  {
    // Issue #646 (REQ-STEER-RUNNING-JOB): a message into a running, steer-armed job. PAID, because the run spends tokens
    // reading it and acting on it, but it takes NO NEW RESERVE: the run already holds its reservation, and its turn,
    // dollar and token caps bind the extra turns exactly as they bind the rest (so `reserve` is null and the summary says
    // where the money comes from). The text is shown to the operator who typed it, in the preview alone; the audit row
    // carries its sha256 (`afterDigest`), never the text.
    name: "steer",
    kind: "steer",
    paid: true,
    bulk: false,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const mode = body.mode === undefined || body.mode === null || body.mode === "" ? "steer" : body.mode;
      if (mode !== "steer" && mode !== "followUp") throw new BadRequest("mode must be steer or followUp");
      const text = typeof body.text === "string" ? body.text : "";
      // `by` is the session's token name, never anything the body says: the run's framing names who sent it.
      const got = planned(await ctx.a.rm.planSteer({ url: ctx.a.paths.valkeyUrl, jobId, text, mode, by: ctx.session.name, source: "console", now: ctx.now }));
      if (!got.plan) return got;
      const p = got.plan;
      return {
        // The job and the message id (review F2), never the text: the row's digest is the text's only trace.
        target: ctx.a.rm.steerAuditTarget(p.jobId, p.id),
        payload: { plan: p },
        reserve: null,
        afterDigest: p.digest,
        summary: [
          // `p.jobId` is the job that takes it: the page's own, or the run's active recovery job (review F4).
          `Send a ${mode === "followUp" ? "follow-up" : "steer"} to running job ${p.jobId}, as ${ctx.session.name} (message ${p.id}, ${plural(p.bytes, "byte")})`,
          mode === "followUp" ? "The agent reads it once it would otherwise stop, and the run goes on from it." : "The agent reads it after its current tool calls, before its next model call.",
          "It spends from this run's existing reservation: no new reserve is taken, and the run's turn, dollar and token caps still bind.",
          "The audit log keeps the message's sha256, never its text.",
        ],
        diff: textHtml(p.text),
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.enqueueSteer(entry.payload.plan, { url: ctx.a.paths.valkeyUrl, now: ctx.now });
      return funnelResult(res, { jobId: entry.payload.plan.jobId, id: res?.id ?? null, mode: res?.mode ?? null, state: res?.state ?? null });
    },
  },
  {
    // Issue #646: take a message back. Free. The answer names the state the withdraw met: `queued` is guaranteed (the
    // run never sees it), `written` best effort (the agent may already have read the file), as the preview warned.
    name: "steer-withdraw",
    kind: "steer-withdraw",
    paid: false,
    bulk: false,
    needs: JOB_NEEDS,
    async preview(body, ctx) {
      const jobId = jobIdOf(body);
      const id = str(body, "id", { required: true, max: 64 });
      if (!/^[0-9a-f]{32}$/.test(id)) throw new BadRequest("id must be a message id (32 lowercase hex characters, as the inbox lists it)");
      const got = planned(await ctx.a.rm.planSteerWithdraw({ url: ctx.a.paths.valkeyUrl, jobId, id }));
      if (!got.plan) return got;
      const p = got.plan;
      return {
        target: ctx.a.rm.steerAuditTarget(p.jobId, p.id),
        payload: { plan: p },
        summary: [
          `Withdraw message ${p.id} from job ${p.jobId}`,
          p.prior === "queued"
            ? "It is queued: the worker has not written it into the run yet, so withdrawing it is guaranteed and the run never sees it."
            : "It is already written into the run's inbox, so withdrawing it is best effort: the agent may have read it before the worker removes it. The run's transcript says whether it did.",
        ],
      };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.withdrawSteerMessage(entry.payload.plan, { url: ctx.a.paths.valkeyUrl });
      return funnelResult(res, { jobId: entry.payload.plan.jobId, id: entry.payload.plan.id, prior: res?.prior ?? null, guaranteed: res?.guaranteed === true, said: typeof res?.said === "string" ? res.said : null });
    },
  },
];

/** How many jobs wait to start in these queue rows: waiting, paused (a paused queue's waiting jobs) and delayed. */
function waitingIn(rows) {
  let n = 0;
  for (const r of rows) for (const k of ["waiting", "paused", "delayed"]) n += Number.isSafeInteger(r?.counts?.[k]) && r.counts[k] > 0 ? r.counts[k] : 0;
  return n;
}

/**
 * A resume's paid side, said before the confirm (issue #642, CONST-BUDGET-BEFORE-TOKENS): a resume reserves nothing by
 * itself, but every job it lets start reserves up to its own per-job cap at pickup, so the preview says how many wait
 * in the queues it resumes (the fleet reader's snapshot `queueCounts`). No single dollar figure applies, so none is
 * shown; the count rides the ticket and the audit row (`count`; INT-CONSOLE-AUDIT-LOG takes a positive count only, so
 * a resume with nothing waiting writes none). `{ count, line }`, count null when unreadable, and null for a `floor`
 * too (issue #737): a short read's number is at least that many, which its line says ("At least"), and the ticket and
 * the audit row carry only an exact count, so a floor is never written as one.
 */
function resumeWaiting(rows, what, { floor = false } = {}) {
  const n = waitingIn(rows);
  const names = queuesNamed(rows.map((r) => String(r?.queue ?? "-")));
  return { count: floor ? null : n, line: `${floor ? "At least " : ""}${plural(n, "job waits", "jobs wait")} to start in ${what}${names ? ` (${names})` : ""}: each reserves up to its own per-job dollar cap, and one job slot, when a worker picks it up, so no single reserve figure applies` };
}

/**
 * The most queues a switch's preview, refusal or Undo names in one sentence (issue #737); past it the sentence names
 * these and says how many more. A deployment whose keyspace held 2,000 queues made the resume's waiting line 134,000
 * characters long, a bar nobody reads and a ticket and a banner that carry it whole.
 */
export const SWITCH_QUEUES_NAMED = 20;

/** Queue names as one sentence says them: every one up to `SWITCH_QUEUES_NAMED`, else those and "and N more". */
function queuesNamed(names) {
  const shown = names.slice(0, SWITCH_QUEUES_NAMED).join(", ");
  return names.length > SWITCH_QUEUES_NAMED ? `${shown}, and ${names.length - SWITCH_QUEUES_NAMED} more` : shown;
}

/**
 * Why a switch preview's read of the queues the switch flips is short (issue #737), each a summary line the preview
 * adds: the keyspace scan for the queues did not finish (the reader's `switchIncomplete`, its reason never shown: it
 * can be a client's error naming a host), so a queue may be missing; or the fleet holds more queues than one preview
 * reads (`switchTruncated`; the reader reads a bounded number of them, while the switch itself still flips every one).
 * Either way the counts are floors and the queues read are not the set the switch flips, so no exact Undo is built.
 * `truncated` is the line where the snapshot does not say how many the switch flips (`switchTotal`); where it does, the
 * line names both numbers (`switchReadLine`).
 */
export const SWITCH_SHORT_LINES = Object.freeze({
  // Issue #1035: the registry, which names each live host's queue. Only the confirm said so; the preview listed the
  // queues it found as if they were all of them.
  registry: "The machine registry could not be read whole, so a machine's queue may be missing here and these counts are floors; the switch flips every queue it finds",
  incomplete: "The look for the fleet's queues did not finish, so a queue may be missing here and these counts are floors; the switch flips every queue it finds",
  truncated: "The fleet holds more queues than one preview reads, so these counts are of the queues it read, and floors; the switch itself flips every queue",
});

/**
 * The truncated line with its numbers: how many queues this preview read (`queueCounts`) of how many the switch flips
 * (the reader's `switchTotal`), or `SWITCH_SHORT_LINES.truncated` when the two do not make a read of fewer than all.
 */
export function switchReadLine(read, total) {
  if (!Number.isSafeInteger(read) || !Number.isSafeInteger(total) || read < 0 || total <= read) return SWITCH_SHORT_LINES.truncated;
  return `This preview read ${read} of the ${total} queues the switch flips, so these counts are of those it read, and floors; the switch itself flips every queue`;
}

/**
 * The keys of `SWITCH_SHORT_LINES` that hold for this switch snapshot, in that order; empty for a whole read.
 * `registry` (issue #1035): the snapshot's own registry read was not whole (`queue.fleetDegraded`, which since issue
 * #1036 is the view of the read that named this snapshot's queues, never the reader's last word).
 */
function switchShortOf(snapshot) {
  const truncated = snapshot?.switchTruncated === true || (Number.isSafeInteger(snapshot?.switchTruncated) && snapshot.switchTruncated > 0);
  const registry = typeof snapshot?.queue?.fleetDegraded === "string" && snapshot.queue.fleetDegraded !== "";
  return [...(registry ? ["registry"] : []), ...(typeof snapshot?.switchIncomplete === "string" && snapshot.switchIncomplete !== "" ? ["incomplete"] : []), ...(truncated ? ["truncated"] : [])];
}

/**
 * The registry's line with what Valkey answered, where it answered the registry's read with an error (issue #1035):
 * the key and the reply's code in a parenthesis (`erroredReadWords`), the index's own first, else the first host row's
 * by its code's class. The confirm's answer says what to do about it; a registry that got no answer has no parenthesis.
 */
function switchRegistryLine(snapshot) {
  const code = (value) => (typeof value === "string" && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(value) ? value : null);
  const rows = (Array.isArray(snapshot?.queue?.unreadHosts) ? snapshot.queue.unreadHosts : []).filter((u) => typeof u?.name === "string" && code(u?.error) !== null).map((u) => erroredReadWords(hostKey(u.name), u.error));
  const said = code(snapshot?.queue?.fleetError) !== null ? erroredReadWords(HOST_SET, snapshot.queue.fleetError).said : ["key", "permission", "other", "passing"].flatMap((cls) => rows.filter((w) => w.class === cls))[0]?.said ?? null;
  return said === null ? SWITCH_SHORT_LINES.registry : SWITCH_SHORT_LINES.registry.replace("could not be read whole,", `could not be read whole (${said}),`);
}

/** The summary line of each `switchShortOf` key for this snapshot: the truncated one with its numbers, the registry's with what Valkey answered. */
function switchShortLines(snapshot, keys) {
  const read = Array.isArray(snapshot?.queueCounts) ? snapshot.queueCounts.length : null;
  return keys.map((k) => (k === "truncated" ? switchReadLine(read, snapshot?.switchTotal) : k === "registry" ? switchRegistryLine(snapshot) : SWITCH_SHORT_LINES[k]));
}

/**
 * A one-queue switch's refusal for a queue a short read (`switchShortOf`) did not see: it cannot say the queue does not
 * exist, so it says why it cannot tell.
 */
export const queueUnreadRefusal = (queue) => `${JSON.stringify(queue)} is not among the queues this preview read, and it did not read every queue, so whether this deployment drains it is not known here; nothing was changed`;

/**
 * A fleet switch preview's line for the queues its read got an error reply for (issue #1053; since issue #1064 the
 * snapshot's `queueErrors`, read through `queueErrorsOf`): named, with what Valkey answered, as left out of the counts
 * (`queueErrorsLead`, the start every surface shares). The switch is still sent to each, and its answer says what each
 * reads after it (issue #1041).
 */
export const SWITCH_ERRORED_LINE = (errored) => `${queueErrorsLead(errored)}; the switch is still sent to ${errored.length === 1 ? "it" : "them"}`;

/**
 * A one-queue switch's refusal for its own queue when Valkey answered that queue's read with an error (issue #1053):
 * whether it is paused is not known, so the preview cannot say what the switch would change, and names it, where it
 * once refused for the whole fleet as a Valkey that could not be reached. `paused` (issue #1064): the queue's paused
 * flag where it WAS read and its counts alone were answered with an error; the refusal then says the queue as it
 * reads, and that its counts are what is missing, never that its paused state is not known.
 */
export const queueErroredRefusal = (queue, error, paused) => {
  // Through the shared words (issue #1073, `erroredReadWords`): the code, and by its class what has to be put right first
  // or that waiting may end it, where it said "Valkey answered ... with an error (CODE)" and nothing of what that means.
  // A paused flag that was not read is the queue's meta key's, which the remedy then names; the counts are several keys.
  const counts = typeof paused === "boolean";
  const w = erroredReadWords(counts ? "the read of its counts" : queueKey(queue, QUEUE_KEY.meta), error);
  const step = !counts && w.first !== null ? `. ${w.first}` : w.lasting === true ? `. ${w.waiting}` : w.again ? `. ${w.waiting}` : "";
  return counts
    ? `the counts of ${queue} could not be read: ${w.said}. It is ${paused ? "paused" : "running"}, and what the switch would change there is not known here${step}; nothing was changed`
    : `${queue} could not be read: ${w.said}, so whether it is paused is not known here${step}; nothing was changed`;
};

/**
 * A fleet resume's waiting line when the snapshot was not read (issue #737): the bound fired (`snapshotOf`'s
 * `timedOut`) or the read failed, two different things the line once told alike as "the fleet did not answer".
 */
export const RESUME_WAITING_UNKNOWN = Object.freeze({
  timeout: `How many jobs wait to start is not known: the fleet did not answer within ${SNAPSHOT_TIMEOUT_MS / 1000} seconds. Each reserves up to its own per-job dollar cap when a worker picks it up`,
  unread: "How many jobs wait to start is not known: the fleet could not be read. Each reserves up to its own per-job dollar cap when a worker picks it up",
});

/**
 * A fleet switch preview's line when its snapshot was not read (issue #964): the switch still reaches every queue the
 * kill switch finds, and its answer says when the list of queues may be short, since a Valkey that did not answer the
 * preview's read may not answer the confirm's discovery either.
 */
export const SWITCH_UNREAD_LINES = Object.freeze({
  pause: "The queues and running, delayed and held counts could not be read; a pause still reaches every queue the kill switch finds, and its answer says when the list of queues may be short",
  resume: "The queues could not be read; a resume still reaches every queue the kill switch finds, and its answer says when the list of queues may be short",
});

/**
 * The fleet switch preview's line when this host's own queue is left out for a reason (issue #964, `deploymentOwnQueue`'s
 * `problem` through `ownQueueProblemFn`: the `.env` could not be read, or names it otherwise than this environment), as
 * the CLI says it; none where nothing was meant. Never throws.
 */
function ownQueueProblemLines(ctx) {
  let problem = null;
  try {
    problem = typeof ctx.a.ownQueueProblemFn === "function" ? ctx.a.ownQueueProblemFn() : null;
  } catch {
    problem = null;
  }
  return typeof problem === "string" && problem !== "" ? [`This machine's queue is not added: ${problem}`] : [];
}

/**
 * The residents a fleet or queue switch stops or starts again (issue #1136): the kill switch covers them, so its preview
 * names the ones it reaches (`residentsSwitchLines`), from the snapshot the preview read: each resident's state, its
 * stored pause and its host, beside the queues' paused flags. Without that snapshot's residents, the triggers file's
 * block names the residents the switch covers and the line says which of them it reaches is not known. None where it
 * reaches no resident, or neither was read: the switch says nothing it does not know.
 */
function residentsLines(ctx, snapshot, { paused, queue = null }) {
  const rs = snapshot?.residents;
  if (rs !== null && typeof rs === "object" && (rs.state === "read" || rs.state === "none")) return residentsSwitchLines(rs, { paused, queue, queues: snapshot.queueCounts });
  let block = null;
  try {
    block = typeof ctx.a.residents?.block === "function" ? ctx.a.residents.block() : null;
  } catch {
    block = null;
  }
  if (!block?.entries) return [];
  return residentsSwitchLines({ state: "read", unreadable: "unread", rows: Object.values(block.entries).map((e) => ({ name: e.name, entry: { worker: e.worker }, status: null, paused: null, segments: [] })) }, { paused, queue });
}

/** The pause preview's line for this host's own queue that no discovery found and so was not read (issue #964). */
export const SWITCH_OWN_UNREAD = (names) => `Not read, so not in these counts: ${names.join(", ")}, this machine's own queue, which the look for queues did not find`;

/**
 * Issue #1293 (PR 6): the plan of a resume on the deployment's Valkey alone, where this console's own environment and the
 * deployment's `.env` name two (`killSwitchPlan`'s refusal, which names both): the `.env`'s is the one its workers drain,
 * so it is the one `pi-dispatch resume --valkey-url <it>` resumes, and nothing is resumed on the other. `{ plan }`, or
 * `{ refusal }` where they agree now (the fleet's own Resume does it) or the plan names no deployment Valkey.
 */
export const DEPLOYMENT_RESUME_AGREES = "This console and the deployment's .env name the same Valkey now, so Resume everything resumes it; nothing was changed";
function deploymentResumePlan(plan) {
  if (!plan?.refused) return { refusal: DEPLOYMENT_RESUME_AGREES, status: 409 };
  if (typeof plan.deploymentShown !== "string") return { refusal: String(plan.refused) };
  return { plan: { deploymentShown: plan.deploymentShown, otherShown: typeof plan.otherShown === "string" ? plan.otherShown : null } };
}

/** The fleet's pause or resume: the kill switch's decision at the preview, the fleet reader's funnel at the confirm. */
function fleetSwitch({ name, kind, paused, deployment = false }) {
  return {
    name,
    kind,
    paid: !paused,
    bulk: false,
    needs: FLEET_NEEDS,
    async preview(_body, ctx) {
      const decide = ctx.a.killSwitchPlanFn;
      let plan = typeof decide === "function" ? decide({ paused }) : { urls: [ctx.a.paths?.valkeyUrl].filter(Boolean), disagreement: null };
      if (deployment) {
        const only = deploymentResumePlan(plan);
        if (only.refusal) return only;
        plan = only.plan;
        // This preview reads no counts: the fleet reader may read the other Valkey, so its numbers would be of the wrong one.
        return {
          target: "fleet",
          payload: {},
          count: null,
          summary: [`Resume every queue on ${plan.deploymentShown}, the Valkey the deployment's .env names: queued jobs start spending again`, `It is the one this deployment's workers read their jobs from.${plan.otherShown ? ` This console's own environment names ${plan.otherShown} (the shell it was started from), which the service does not read; nothing is resumed there.` : ""}`, RESUME_WAITING_UNKNOWN.unread, ...ownQueueProblemLines(ctx)],
        };
      }
      // Issue #1293 (PR 6): a resume the two Valkeys refuse says so, and the page offers the deployment's Valkey's own Resume
      // with its command folded below it.
      if (plan?.refused) return { refusal: String(plan.refused), ...(Array.isArray(plan.resumeArgv) ? { refusalHtml: html`<p>${plan.disagreement ? `${String(plan.disagreement).replace(/[.\s]+$/, "")}: a resume would start jobs on only one of them, so it resumes neither.` : String(plan.refused)}</p><p>Resume the deployment's Valkey, on Fleet, resumes the one its workers read and nothing on the other.</p>${fallback([plan.resumeArgv])}` } : {}) };
      const shown = (plan?.urls ?? []).map((u) => (typeof ctx.a.urlShown === "function" ? ctx.a.urlShown(u) : "the deployment's Valkey"));
      let waiting = null;
      // A resume's Undo re-pauses what was paused before it (`resumeBack`): how many queues the switch flips and which of
      // them were paused (`SWITCH_READ`), or null when the snapshot could not be read. A read that was short
      // (`switchShortOf`) marks it `short`: its queues are not the set the switch flips, so it names no exact Undo.
      let pausedBefore = null;
      let short = [];
      let shortLines = [];
      let switchLines = [];
      // The snapshot the preview read, for the residents it reaches (issue #1136); null where none was read.
      let read = null;
      if (paused) {
        const s = await switchSnapshotOf(ctx, ctx.a.pauseSnapshotTimeoutMs ?? PAUSE_SNAPSHOT_TIMEOUT_MS);
        read = s.snapshot ?? null;
        if (s.snapshot) {
          const all = Array.isArray(s.snapshot.queueCounts) ? s.snapshot.queueCounts : [];
          short = switchShortOf(s.snapshot);
          shortLines = switchShortLines(s.snapshot, short);
          const sum = (key) => all.reduce((n, row) => n + (Number.isSafeInteger(row.counts?.[key]) ? row.counts[key] : 0), 0);
          // Issue #964: this host's own queue where no discovery named it is paused too and never read (a queue no
          // whole scan found holds no job, and the reader builds none for it), so it is named, and named as left out
          // of the counts.
          const unread = Array.isArray(s.snapshot.switchUnread) ? s.snapshot.switchUnread.map(String) : [];
          // Issue #1053: a queue Valkey answered with an error is listed too, and named as left out of the counts.
          const errored = queueErrorsOf(s.snapshot);
          const listed = [...all.map((row) => String(row.queue)), ...unread, ...errored.map((e) => e.queue)];
          switchLines = [...Array.from({ length: Math.ceil(listed.length / 20) }, (_, i) => `Queues: ${listed.slice(i * 20, (i + 1) * 20).join(", ")}`), ...(unread.length > 0 ? [SWITCH_OWN_UNREAD(unread)] : []), ...(errored.length > 0 ? [SWITCH_ERRORED_LINE(errored)] : []), `${plural(sum("active"), "running job")} ${sum("active") === 1 ? "keeps" : "keep"} running`, `${plural(sum("delayed"), "delayed job")} and ${s.snapshot.held?.unreachable || !Array.isArray(s.snapshot.held?.rows) ? "an unknown number of" : `${s.snapshot.held.truncated ? "at least " : ""}${s.snapshot.held.rows.length + (Number.isSafeInteger(s.snapshot.held.more) ? s.snapshot.held.more : 0)}`} held ${s.snapshot.held?.rows?.length === 1 && !s.snapshot.held?.truncated && !s.snapshot.held?.more ? "job waits" : "jobs wait"} until a resume`, "Audited as fleet-pause"];
        // No "Undo" line here (issue #1035): the confirm view and the tool's dialog add the action's own, and with this
        // one a preview without a snapshot said "Undo: Resume everything" twice.
        } else switchLines = [...(s.silent ? [SWITCH_SILENT_LINE] : []), SWITCH_UNREAD_LINES.pause, "Audited as fleet-pause"];
      }
      if (!paused) {
        const s = await switchSnapshotOf(ctx);
        read = s.snapshot ?? null;
        if (s.snapshot) {
          const all = Array.isArray(s.snapshot.queueCounts) ? s.snapshot.queueCounts : [];
          const rows = all.filter((q) => q?.paused);
          short = switchShortOf(s.snapshot);
          shortLines = switchShortLines(s.snapshot, short);
          // Issue #1053: a queue Valkey answered with an error may be paused and hold jobs, so the count is a floor and
          // the Undo is not exact, as for a short read; the line names it.
          const errored = queueErrorsOf(s.snapshot);
          if (errored.length > 0) shortLines = [...shortLines, SWITCH_ERRORED_LINE(errored)];
          waiting = resumeWaiting(rows, "the paused queues", { floor: short.length > 0 || errored.length > 0 });
          pausedBefore = Array.isArray(s.snapshot.queueCounts) ? { queues: all.length, paused: rows.map((q) => String(q?.queue ?? "-")), ...(short.length > 0 || errored.length > 0 ? { short: true } : {}) } : null;
        } else {
          waiting = { count: null, line: s.timedOut === true ? RESUME_WAITING_UNKNOWN.timeout : RESUME_WAITING_UNKNOWN.unread };
          switchLines = [...(s.silent ? [SWITCH_SILENT_LINE] : []), SWITCH_UNREAD_LINES.resume];
        }
      }
      return {
        target: "fleet",
        payload: {},
        ...(paused ? {} : { pausedBefore }),
        ...(waiting ? { count: waiting.count } : {}),
        summary: [paused ? "Pause every queue of the fleet (the kill switch): nothing new starts, running jobs finish" : "Resume every queue of the fleet: queued jobs start spending again", `Valkey: ${shown.join(", ") || "the deployment's"}`, ...(plan?.disagreement ? [`${plan.disagreement}: a pause reaches both`] : []), ...(waiting ? [waiting.line] : []), ...residentsLines(ctx, read, { paused }), ...switchLines, ...shortLines, ...ownQueueProblemLines(ctx)],
      };
    },
    /**
     * What a caller that asks twice rereads before the switch (issue #1035; the tools, between their dialog and the
     * write): the plan's refusal alone, which is the one thing about a fleet switch that can change in between (the
     * two Valkeys coming to disagree, which refuses a resume). The preview's snapshot is for its words, and a second
     * one cost a pause on a Valkey that does not answer the whole bound again before anything was paused. The plan as
     * previewed, or the refusal.
     */
    recheck(out, _body, ctx) {
      const decide = ctx.a.killSwitchPlanFn;
      const plan = typeof decide === "function" ? decide({ paused }) : null;
      if (deployment) {
        const only = deploymentResumePlan(plan);
        return only.refusal ? { refusal: only.refusal } : out;
      }
      return plan?.refused ? { refusal: String(plan.refused) } : out;
    },
    async apply(_entry, ctx) {
      let res;
      try {
        res = deployment ? await ctx.a.fleet.resumeDeployment() : paused ? await ctx.a.fleet.pause() : await ctx.a.fleet.resume();
      } catch (e) {
        // The switch goes to every Valkey of the plan (`killSwitchSet`), so a throw can come after one of them took it:
        // what it reached is unknown, never "nothing".
        return { invalid: `the kill switch stopped with an error (${codeOf(e)}) before it said which queues it reached. Look at the fleet and try again`, partial: true };
      }
      if (res?.refused) return { invalid: String(res.refused) };
      const names = (list) => (Array.isArray(list) ? list.map(String) : []);
      const results = (res?.results ?? []).map((r) => ({
        valkey: String(r.shown ?? "-"),
        ok: r.res?.ok === true,
        ...(Array.isArray(r.res?.queues) ? { queues: names(r.res.queues) } : {}),
        // Issue #842: which queues are KNOWN switched (`done`) and which are not: `unconfirmed` (sent and not
        // answered), `refused` (did not change), `notTried` (a resume stops at the first lost answer, and at no other
        // queue: issue #1064). A result
        // without those lists is a loop that stopped at `failed`, as before. Issue #1014: `errored`, each queue Valkey
        // answered with an error after its script may have run, with what it reads now ("paused" or "running", or
        // "unknown" where Valkey answered the read back with an error too, issue #1041).
        ...(r.res?.partial ? { partial: { done: names(r.res.partial.done), failed: String(r.res.partial.failed ?? "-"), ...(Array.isArray(r.res.partial.unconfirmed) ? { unconfirmed: names(r.res.partial.unconfirmed), refused: names(r.res.partial.refused), notTried: names(r.res.partial.notTried), errored: erroredOf(r.res.partial.errored) } : {}) } } : {}),
        // The set of queues itself may be short: the registry or the keyspace scan was not read whole.
        ...(r.res?.blind || r.res?.incomplete ? { short: true } : {}),
      }));
      // Issue #964: a switch that reached every queue it knew, over a set of queues that may be short, is said as that,
      // never as a flat "Paused everything": `note` goes after the banner's past tense (`changeOf`) and into a second `ok`
      // row of its own (`auditedWrite`'s `note`), and `queuesMayBeShort` is the machine fact an agent reads.
      const short = results.some((r) => r.short);
      // WHY it may be short (issue #1035, `switchShortCause`): a read that got no answer waits on Valkey, a read Valkey
      // answered with an error is said with its key and code and what the code's class supports, and
      // `queuesShortLasting` is that class where it lasts ("key", "permission"), for the audit's word and an agent.
      const cause = switchShortCause((res?.results ?? []).map((r) => r.res));
      const shortFacts = short ? { queuesMayBeShort: true, ...(cause?.lasting ? { queuesShortLasting: cause.lasting } : {}), note: switchShortNote(paused, cause) } : {};
      if (results.length > 0 && results.every((r) => r.ok)) return { ok: true, results, ...shortFacts };
      // Issue #737: a Valkey that took the switch, or a loop that stopped part-way (the queue it failed at may have
      // flipped too: the error came back, not the state), means part of the fleet DID change, so the refusal is
      // `partial` and the slot never says "Nothing was changed" over it. Only when no Valkey's loop started did nothing.
      // Issue #842: a queue whose pause was sent and not answered counts as that too, and a switch where every queue
      // was refused before anything was sent does not. Issue #1014: a queue Valkey answered with an error after its script
      // may have run counts too, since that error can follow a switch that happened.
      const partial = results.some((r) => r.ok || (r.partial && (!r.partial.unconfirmed || r.partial.done.length + r.partial.unconfirmed.length + r.partial.errored.length > 0)));
      // WHAT EACH QUEUE IS LEADS THE SENTENCE (issue #1064): the queues not known switched, each list with its own
      // words, then the queues confirmed (`switchPartialWords`), then the Valkey they are on; after them that the
      // switch did not reach every queue, and last what to do. An audit row keeps 200 code points of a reason, and the
      // sentence opened with its clauses and the Valkey's address, so with one queue answered with an error the row
      // ended before it said which queues had been switched and which had not. The clauses it led with since issues
      // #842 and #1014 (a switch sent that may or may not have been made; Valkey answered one with an error) are what
      // those lists say of the queues themselves, so they follow. One clause still leads, issue #964's: that the
      // list of queues may be short, with "for a cause waiting does not end" where that holds (issue #1035), since
      // no list names a queue the switch never found.
      const sent = results.some((r) => Array.isArray(r.partial?.unconfirmed) && r.partial.unconfirmed.length > 0);
      const errored = results.some((r) => Array.isArray(r.partial?.errored) && r.partial.errored.length > 0);
      const noun = paused ? "pause" : "resume";
      // Issue #1064: the queues Valkey ANSWERED with a refusal or an error, each with its reply's code. What to do about
      // them is that code's class's (`switchAnsweredThen`): "try again" was said here of a queue whose key holds a
      // string, which answers the same on every press.
      const answered = switchAnsweredCodes((res?.results ?? []).map((r) => r.res));
      const head = short ? `the list of queues may be short${cause?.lasting ? " for a cause waiting does not end" : ""}: ` : "";
      const lists = results.map((r) => (r.ok ? `done on ${r.valkey}` : r.partial ? `${switchPartialWords(r.partial, paused)} on ${r.valkey}` : `could not reach ${r.valkey}`)).join("; ") || "no Valkey answered";
      const clauses = [...(sent ? [`a ${noun} was sent that may or may not have been made`] : []), ...(errored ? [`Valkey answered a ${noun} with an error`] : [])];
      const then = [...(short ? [switchShortThen(paused, cause)] : []), ...(answered.length > 0 ? [switchAnsweredThen(paused, answered)] : [])].join(". ") || "Look at the fleet and try again";
      // `queueLists`: each Valkey's lists without its address, for a tool's refusal, which names queues and no Valkey.
      const queueLists = results.filter((r) => r.partial).map((r) => switchPartialWords(r.partial, paused));
      return { invalid: `${head}${lists}. The kill switch did not reach every queue${clauses.length > 0 ? `: ${clauses.join(", and ")}` : ""}. ${then}`, ...(partial ? { partial: true } : {}), ...(short ? { queuesMayBeShort: true, ...(cause?.lasting ? { queuesShortLasting: cause.lasting } : {}), shortCause: cause } : {}), ...(sent ? { sentUnconfirmed: true } : {}), ...(errored ? { answeredWithError: true } : {}), ...(answered.length > 0 ? { answeredCode: answered[0].code } : {}), ...(queueLists.length > 0 ? { queueLists } : {}) };
    },
  };
}

/**
 * One Valkey's part-way kill switch in words (issue #842): the queues NOT known paused (or resumed) first, since they
 * are what an operator must look at and an audit row keeps the start of a sentence, with what "not confirmed" means
 * said once (the pause or resume was sent and may or may not have been made); then those Valkey answered with an
 * error after the script may have run, with what each reads now (issue #1014), or that it may have partly applied where
 * its read back was answered with an error too (issue #1041); then those that did not change, those a
 * resume never tried, and those known switched. Queue names and closed words only, never a client's words. A result
 * without the lists (a loop that stopped at one queue) keeps its sentence.
 */
export function switchPartialWords(partial, paused) {
  if (!Array.isArray(partial.unconfirmed)) return `stopped after ${partial.done.join(", ") || "none"}, failed at ${partial.failed}`;
  const verb = paused ? "paused" : "resumed";
  const errored = Array.isArray(partial.errored) ? partial.errored : [];
  return [
    ...(partial.unconfirmed.length > 0 ? [`not confirmed for ${partial.unconfirmed.join(", ")} (the ${paused ? "pause" : "resume"} may or may not have been made)`] : []),
    ...(errored.length > 0 ? [`answered with an error for ${errored.map(switchErroredQueue).join(", ")}`] : []),
    ...(partial.refused.length > 0 ? [`not ${verb}: ${partial.refused.join(", ")}`] : []),
    ...(partial.notTried.length > 0 ? [`not tried: ${partial.notTried.join(", ")}`] : []),
    // Beside a queue answered with an error, which may read paused too, the queues known switched are said as confirmed.
    `${errored.length > 0 ? `confirmed ${verb}` : verb}: ${partial.done.join(", ") || "none"}`,
  ].join("; ");
}

/**
 * A part-way switch's `errored` list (issue #1014) as the console keeps it: `{ queue, reads }` with a queue name and
 * "paused", "running" or "unknown" (`SWITCH_ERRORED_READS`; "unknown" since issue #1041, where it was left out and the
 * error with it), anything else left out, so no client's words reach a page or the audit.
 */
function erroredOf(list) {
  return (Array.isArray(list) ? list : []).filter((e) => typeof e?.queue === "string" && SWITCH_ERRORED_READS.includes(e.reads)).map((e) => ({ queue: e.queue, reads: e.reads }));
}

/**
 * One queue's pause or resume refused for this host's own queue before it exists (issue #964): this host's worker drains
 * it once it starts, so "not a queue this deployment drains" was not true of it, and nothing exists to switch yet.
 */
export const ownQueueAbsentRefusal = (queue, paused) => `${queue} does not exist yet (this machine's worker creates it when it starts); ${paused ? "pause everything to reach it" : "there is nothing to resume"}, and nothing was changed`;

/** One queue's pause or resume. */
function queueSwitch({ name, kind, paused }) {
  return {
    name,
    kind,
    paid: !paused,
    bulk: false,
    needs: FLEET_NEEDS,
    async preview(body, ctx) {
      const queue = str(body, "queue", { required: true, max: 200 });
      // The reader reads the named queue whatever its bound, so a queue past the first it reads is still found.
      const s = await snapshotOf(ctx, { ...SWITCH_READ, queue });
      if (!s.snapshot) return s;
      const rows = Array.isArray(s.snapshot.queueCounts) ? s.snapshot.queueCounts : [];
      const row = rows.find((q) => q?.queue === queue);
      // Issue #1053: this queue's own read answered with an error. Another queue's is no reason to refuse this one.
      const errored = queueErrorsOf(s.snapshot).find((e) => e.queue === queue);
      if (!row && errored) return { refusal: queueErroredRefusal(queue, errored.error, errored.paused) };
      // A read that was short (`switchShortOf`) cannot say a queue it did not read does not exist: it says why instead.
      if (!row && switchShortOf(s.snapshot).length > 0) return { refusal: queueUnreadRefusal(queue) };
      // Issue #964: this host's own queue before its worker made it: the switch names it and no queue of it exists yet.
      if (!row && Array.isArray(s.snapshot.switchUnread) && s.snapshot.switchUnread.includes(queue)) return { refusal: ownQueueAbsentRefusal(queue, paused) };
      if (!row) return { refusal: `${JSON.stringify(queue)} is not a queue this deployment drains (${queuesNamed(rows.map((q) => String(q?.queue ?? "-")))}); nothing was changed` };
      if (Boolean(row.paused) === paused) return { unchanged: `${queue} is already ${paused ? "paused" : "running"}` };
      const waiting = paused ? null : resumeWaiting([row], "it");
      return { target: queue, payload: { queue }, ...(waiting ? { count: waiting.count } : {}), summary: [paused ? `Pause queue ${queue}: nothing new starts there; the rest of the fleet keeps running` : `Resume queue ${queue}: its queued jobs start again`, ...(waiting ? [waiting.line] : []), ...residentsLines(ctx, s.snapshot, { paused, queue })] };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.fleet.pauseQueue({ queue: entry.payload.queue, paused });
      return funnelResult(res, { queue: entry.payload.queue, paused });
    },
  };
}

const fleetActions = [
  fleetSwitch({ name: "fleet-pause", kind: "fleet-pause", paused: true }),
  fleetSwitch({ name: "fleet-resume", kind: "fleet-resume", paused: false }),
  fleetSwitch({ name: "fleet-resume-deployment", kind: "fleet-resume-deployment", paused: false, deployment: true }),
  queueSwitch({ name: "queue-pause", kind: "queue-pause", paused: true }),
  queueSwitch({ name: "queue-resume", kind: "queue-resume", paused: false }),
];

// ---- what each write takes, and how it is undone ------------------------------------------------------------------

/**
 * The Undo sentences of the writes the console cannot undo with another write (issue #737). Each is a ledger's
 * `absent` source or a `new` one, and each says what a person CAN do, never only that they cannot. The bar and the
 * banner draw one as "No undo: <sentence>", so none opens with "Cannot be undone" of its own.
 *
 * A RETRY HAS NO UNDO, A RE-RUN HAS ONE. The design's "Undo: Cancel the new run" is `cancel-queued`, which takes only a
 * job that never started. BullMQ's retry of a failed job keeps the attempts it made (`reprocessJob` drops `atm` only
 * when asked to reset them, and the console's retry does not), so a retried job is never one `cancel-queued` takes:
 * `retried` says so. A re-run queues a NEW job, which has made no attempt, so its Undo is that job's cancel, decided at
 * the confirm where its id is known (`atConfirm`); the bar says so beforehand (`rerunBefore`).
 *
 * TWO PLACES. The bar is drawn beside the preview, so its sentence may point at it ("copy them from this preview"). The
 * banner after the write is on the next page, where no preview is, so each sentence that points at one has a twin for
 * the banner (`...After`, issue #737) that says the console kept no copy instead. A rule's `undo` answers one
 * string (said in both places) or `{ bar, after }`.
 */
export const UNDO_SENTENCES = Object.freeze({
  delete: "Add the removed lines back: copy them from this preview; the console keeps no copy.",
  deleteAfter: "Add the removed lines back by hand: the console kept no copy of them.",
  deleteSecrets: "Add the removed trigger back: copy it from this preview and its secret references from your own copy of the file, since the preview does not show them; the console keeps no copy.",
  deleteSecretsAfter: "Add the removed trigger back by hand, with its secret references, from your own copy of the file: the console kept no copy of it.",
  retried: "A retried job keeps the attempts it made, so the console does not remove it from its queue; once it runs, Cancel stops it.",
  rerunBefore: "Cancel the new run before it starts: the banner after it is queued offers it.",
  starterUndo: "Apply the starter again from Starters, with the answers you gave it: its own source was not a built-in one, or it was one of several undone together.",
  // Issue #1324: an upgrade that only records what a version 1 ledger wrote changes no file and no entry, so nothing is kept to go back to.
  starterRecord: "Nothing changes but the ledger, which now says what was written; there is nothing to roll back to.",
  rerunUnnamed: "The console could not name the run it queued, so this banner offers no Undo.",
  cancelled: "A cancelled run stays cancelled; re-run it from its run page (a re-run is paid).",
  held: "The job leaves its queue; a redelivery of the same event queues it again.",
  cancelledQueued: "The job leaves its queue before it starts; a redelivery of the same event, or its trigger's next fire, queues it again.",
  startedNow: "A start cannot be taken back; cancel the job from its run page before a worker takes it, or stop its run once it has started.",
  heldChanged: "Change it again from its row on Jobs: what it waited for before is not a wait it can go back to.",
  cooldownCleared: "The cooldown is not set back; the model's next failure sets a new one as usual.",
  removed: "The queue's copy is gone; the run records its attempts wrote stay.",
  answer: "pi has your answer and goes on with it.",
  todoWithdrawn: "The flow asks for it again the next time it needs it.",
  answerGone: "It is no longer in line: its run started, or it was taken back.",
  todoReport: "pi has your report and goes on with it.",
  reportWithdrawn: "If the To do still asks, it is in Needs you, where you can report it again.",
  answerWithdrawn: "If its request still asks, it is in Needs you, where you can answer it again.",
  residentAnswer: "The resident's own worker writes the answer into its /inbox, while it runs or at its next start; no run starts, so there is nothing to cancel.",
  // Issue #1462: a resident's To do's report, likewise.
  residentReport: "Its own worker writes the report into its /inbox, while it runs or at its next start; no run starts, so there is nothing to withdraw.",
  withdrawn: "Send the message again if you still mean it.",
  questionWithdrawn: "The flow opens the question again the next time it asks it.",
  councilTaken: "The council is not asked about this request again. The votes it had stay on its page.",
  todoReleased: "Hold it again until a day, with a note of your own: none of the old one is kept.",
  approvalEnded: "A request that ended stays ended; the task asks again if its next run needs an approval.",
  allocation: "Revert it from the allocation history, which keeps the split before it.",
  envelope: "Set it back with the envelope form: this preview's diff shows the old values; the console keeps no copy.",
  envelopeAfter: "Set it back with the envelope form: the console kept no copy of the old values.",
  tooBig: "Put the previous list back by hand: this preview showed it; the console keeps no copy.",
  tooBigAfter: "Put the previous list back by hand: the console kept no copy of it.",
  refusedList: "Put the previous list back by hand: the console would refuse it as an Undo (a window it does not take, or more than 256 windows or days); this preview showed it, and the console keeps no copy.",
  refusedListAfter: "Put the previous list back by hand: the console would refuse it as an Undo (a window it does not take, or more than 256 windows or days), and kept no copy of it.",
  resumeUnread: "Pause the queues that were paused again, each with its own Pause: the fleet was not read before the resume, so which they were is not known.",
  resumeShort: "Pause the queues that were paused again, each with its own Pause: not every queue was read before the resume, so which they were is not fully known.",
});

/** The body that puts a held job's old time and check back (issue #1361), or null where it cannot: a time that passed, or several checks at once. */
function heldChangeBack(out) {
  const { jobId, queue, was, check, back, timed = true } = out?.payload ?? {};
  if (typeof jobId !== "string" || !was || back !== true) return null;
  if (check !== HELD_CHECK_KEEP && was.checks.length > 1) return null;
  return { action: "held-change", body: { jobId, queue, ...(timed ? { after: was.at === null ? "" : new Date(was.at).toISOString() } : {}), check: check === HELD_CHECK_KEEP ? HELD_CHECK_KEEP : was.checks[0] ?? HELD_CHECK_NONE } };
}

/** An Undo said in the bar, and in the banner after the write without pointing at the preview that is gone by then. */
const twice = (bar, after) => Object.freeze({ bar, after });
const DELETED = twice(UNDO_SENTENCES.delete, UNDO_SENTENCES.deleteAfter);

/**
 * A fleet resume's Undo when more queues were paused than one sentence names (`SWITCH_QUEUES_NAMED`): each queue's own Pause, the bar
 * saying the preview names only the first of them and the banner after it that the console kept no list.
 */
export const resumeManyUndo = (n) => {
  const lead = `Pause the ${n} queues that were paused again, each with its own Pause: no single write pauses only those`;
  return twice(`${lead}, and this preview names only the first ${SWITCH_QUEUES_NAMED}.`, `${lead}, and the console kept no list of them.`);
};

/** The write that takes an answer back: Withdraw of the one job its confirm queued (issue #1357), or null where none is named. */
const answerBack = (result) => (typeof result?.jobIds?.[0] === "string" && typeof result?.queue === "string" && result.queue !== "" ? { action: "answer-withdraw", body: { jobId: result.jobIds[0], queue: result.queue } } : null);
/** Whether an answer goes to an always-on automation's own file: no job is queued, so there is none to take back. */
/** Issue #1474: an answer to a folder's task, which its machine goes on with from the record itself: no job holds it, so none can be taken back. */
const toFolder = (out) => out.payload?.plan?.folder === true;
const toResident = (out) => (out.free === true && out.payload?.plan?.aboutMain === undefined) || typeof out.payload?.plan?.resident === "string";
/** Its Undo, in the bar and after: both end when the run starts, since then pi has the answer. */
const answerUndo = (result, run = null) => (result !== undefined && answerBack(result) === null ? UNDO_SENTENCES.answer : `Withdraw, until ${run ?? "its run"} starts again: your answer is taken back, and the request waits for you again`);

/** The same of a To do's report (issue #1470). */
const reportUndo = (result, heldUntil = null) => (result !== undefined && answerBack(result) === null ? UNDO_SENTENCES.todoReport : `Withdraw, until its run starts: your report is taken back, and the To do ${Number.isSafeInteger(heldUntil) ? `goes on waiting for ${todoUntilText(heldUntil)}` : "asks again"}`);

/** A file's JSON as it was before the change (`beforeText`), or null when it was missing or does not parse. */
function jsonOf(text) {
  if (typeof text !== "string") return null;
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** The list a file holds under `key` before the change (`[]` when it holds none), as the planners read it. */
const listBefore = (out, key) => (Array.isArray(jsonOf(out.beforeText)?.[key]) ? jsonOf(out.beforeText)[key] : []);

/** A sentence for an edit that cannot be put back by another edit: the field it gave a value had none before. */
const byHand = (what, field) => `Edit ${what} back by hand: ${field} had no value before, and an edit cannot remove one.`;

/**
 * A paid single act's confirm words (the ConfirmStates card): the most the worker will hold for it, or why no figure
 * can be said. Never "$0" for a reserve that is not known, the `reserveText` rule; and a zero-rated act says so in
 * words (issue #737): "$0.00" on a button reads as a price, and the reserve sentence beside it says what it holds.
 */
function paidLabel(verb, r) {
  if (!r || r.unknown || r.invalid) return `${verb} (reserve unknown)`;
  if (r.onCredit) return `${verb}, ${creditHeld(r)}`;
  if (r.pool) return poolPaidLabel(verb, r);
  if (r.drawn) return drawnPaidLabel(verb, r);
  if (r.zeroRated) return `${verb} (zero-rated)`;
  if (r.unreserved) return `${verb}, no dollar reserve (subscription)`;
  if (!Number.isSafeInteger(r.dollarsMicros)) return `${verb}, 1 job slot`;
  return `${verb}${r.mayBill ? ", may cost" : " for"} up to $${formatMicros(r.dollarsMicros)}`;
}

/**
 * A paid bulk act's confirm words: the sum of the known reserves, "at least" when some are unknown (the total is then
 * a floor), "zero-rated" when every job is, and "no dollar reserve" when no job holds dollars (no per-job cap, or a cap
 * of $0): the slots alone would repeat the count ("Retry 3, 3 job slots"), and the reserve sentence says them.
 */
function bulkPaidLabel(verb, out) {
  const n = Array.isArray(out.targets) ? out.targets.length : 0;
  const r = out.reserve ?? {};
  const each = (out.targets ?? []).map((t) => t.reserve);
  const credit = r.creditMicros > 0 ? `$${formatMicros(r.creditMicros)} of included credit` : null;
  if (r.unknown > 0) return r.dollarsMicros > 0 || credit !== null ? `${verb} ${n}, at least ${[r.dollarsMicros > 0 ? `$${formatMicros(r.dollarsMicros)}` : null, credit].filter(Boolean).join(" and ")}` : `${verb} ${n} (reserve unknown)`;
  if (credit !== null) return `${verb} ${n} for up to ${r.dollarsMicros > 0 ? `$${formatMicros(r.dollarsMicros)} and ` : ""}${credit}`;
  if (r.dollarsMicros > 0) return `${verb} ${n} for up to $${formatMicros(r.dollarsMicros)}`;
  if (each.length > 0 && each.every((x) => x?.zeroRated)) return `${verb} ${n} (zero-rated)`;
  return `${verb} ${n}, no dollar reserve`;
}

const say = (sentence) => () => sentence;
const none = () => null;
/** The way back of `todo-look`: each To do's own, on its page, and none for what goes into the inbox of an always-on automation. */
const lookUndo = (out) => {
  const inbox = (out.targets ?? []).filter((t) => t.resident).length;
  if (out.free === true) return "Each is written into the inbox of its automation; no run starts, so there is nothing to withdraw.";
  const words = `Take each report back on its own To do, until its run starts.${inbox > 0 ? ` ${inbox === 1 ? "The one that goes" : `The ${inbox} that go`} into an inbox can't be taken back.` : ""}`;
  return { bar: words, after: words, elsewhere: true };
};
const confirmWord = () => "Confirm";

/** Whether a re-run's answer names the job it queued, and where: what its cancel needs (`WRITE_RULES` `rerun`). */
const rerunCancel = (result) => typeof result?.jobId === "string" && result.jobId !== "" && typeof result?.queue === "string" && result.queue !== "";

/**
 * A setting's way back: set it to the value it had, or unset it when it had none. A value this form cannot send back
 * as it was (not a string or a number, or an empty string) is put back by hand.
 */
function settingBack(out, key) {
  const before = jsonOf(out.beforeText) ?? {};
  if (!Object.hasOwn(before, key)) return { undo: `Unset ${key} again`, inverse: { action: "setting-unset", body: { key } } };
  const old = before[key];
  const sendable = (typeof old === "string" && old.trim() !== "") || (typeof old === "number" && Number.isFinite(old));
  if (!sendable) return { undo: `Set ${key} back by hand: its old value is not one this form can send.`, inverse: null };
  return { undo: `Set ${key} back to ${String(old)}`, inverse: { action: "setting-set", body: { key, value: String(old) } } };
}

/**
 * A fleet resume's way back (issue #737): pause again exactly what was paused before it, by the preview's read of the
 * fleet (`pausedBefore`: how many queues the resume flips, the snapshot's `queueCounts` read over `SWITCH_READ`, and
 * which were paused). The whole fleet is `fleet-pause` and one queue `queue-pause`; any other set is one no write
 * carries (`fleet-pause` takes no list), so it has no inverse and the sentence names the queues to pause by hand.
 * NEVER `fleet-pause` FOR A PART: Resume everything is offered on a fleet partly paused, and an Undo that paused every queue
 * stopped the hosts the operator had left running, the opposite of a way back. An unread fleet names no set at all.
 *
 * NOR OVER A SHORT READ (issue #737): a preview whose scan for the queues did not finish, or that read only the first
 * of more queues than it reads (`pausedBefore.short`), saw a part of the set and cannot tell "every queue was paused"
 * or "only this one was" from what it saw; its Undo is the by-hand line. Past `SWITCH_QUEUES_NAMED` paused queues no
 * sentence names them all, so that Undo is by hand too, and says the console has no list of them.
 */
function resumeBack(out) {
  const b = out.pausedBefore;
  if (!b || !Number.isSafeInteger(b.queues) || !Array.isArray(b.paused)) return { undo: UNDO_SENTENCES.resumeUnread, inverse: null };
  if (b.short === true) return { undo: UNDO_SENTENCES.resumeShort, inverse: null };
  if (b.paused.length === 0) return { undo: "No queue of the fleet was paused, so there is nothing to pause again.", inverse: null };
  if (b.paused.length === b.queues) return { undo: "Pause everything again", inverse: { action: "fleet-pause", body: {} } };
  if (b.paused.length === 1) return { undo: `Pause queue ${b.paused[0]} again`, inverse: { action: "queue-pause", body: { queue: b.paused[0] } } };
  if (b.paused.length > SWITCH_QUEUES_NAMED) return { undo: resumeManyUndo(b.paused.length), inverse: null };
  return { undo: `Pause queues ${b.paused.join(", ")} again, each with its own Pause: no single write pauses only those.`, inverse: null };
}

/**
 * What a setting set did, in the past tense: "Changed maxTurns from 30 to 40", "Set dailyCap to 5" for a key the file
 * did not hold, and "Changed maxTurns to 40" when its old value is not one a sentence can say (an empty string, an
 * object: the Undo then goes by hand too).
 */
function settingDone(out) {
  const key = out.plan.key;
  const before = jsonOf(out.beforeText) ?? {};
  const value = String(out.plan.value);
  if (!Object.hasOwn(before, key)) return `Set ${key} to ${value}`;
  const old = before[key];
  const sayable = (typeof old === "string" && old.trim() !== "") || (typeof old === "number" && Number.isFinite(old));
  return sayable ? `Changed ${key} from ${String(old)} to ${value}` : `Changed ${key} to ${value}`;
}

/**
 * What the whole-list action refuses in a list before it reads the file, or null: each window an object with only the
 * parser's own fields (`PAUSE_WINDOW_FIELDS`), each a string or, for `days`, a list of them. Shared by the preview and by
 * the Undo it offers (`pauseListBack`), so the console never offers a way back its own preview would refuse.
 */
function pauseListShapeRefusal(windows) {
  for (const [i, w] of windows.entries()) {
    // Issue #737: the window by the index the table and forms on Settings show, until that page
    // converts (PR 7a); the pi panel counts from 1.
    const at = atIndex("pause window", i);
    if (w === null || typeof w !== "object" || Array.isArray(w)) return `${at} is not an object`;
    for (const [k, value] of Object.entries(w)) {
      if (!PAUSE_WINDOW_FIELDS.includes(k)) return `${at} has a field this file does not take (${PAUSE_WINDOW_FIELDS.join(", ")} only)`;
      const plain = typeof value === "string" || (k === "days" && Array.isArray(value) && value.every((d) => typeof d === "string"));
      if (!plain) return `${at}: ${k} must be ${k === "days" ? "a list of weekday names" : "a string"}`;
    }
  }
  return null;
}

/**
 * The whole pause-windows list's way back: the list as it was. A file with no `windows` array read as empty, and an empty
 * list is not what it said, so that one is put back by hand. Issue #846: so is a list the preview would refuse, which the
 * whole-list action may replace (a bad window in the file is how a person comes to replace it): its Undo was offered, and
 * its own preview answered 400. Judged as the preview judges a list, the shape first and then the loader's own parse of
 * the file it would write, so the offer and the refusal cannot disagree.
 */
function pauseListBack(out) {
  const unread = typeof out.beforeText === "string" && !Array.isArray(jsonOf(out.beforeText)?.windows);
  if (unread) return { undo: twice(UNDO_SENTENCES.tooBig, UNDO_SENTENCES.tooBigAfter), inverse: null };
  if (!pauseListGoesBack(out)) return { undo: twice(UNDO_SENTENCES.refusedList, UNDO_SENTENCES.refusedListAfter), inverse: null };
  return { undo: "Put the previous pause windows back", inverse: { action: "pause-windows", body: { windows: out.extra.before } } };
}

/** Whether the list `out` replaced would pass the whole-list preview as its own Undo (`pauseListBack`). */
function pauseListGoesBack(out) {
  const before = out.extra?.before;
  // `plainBody` first, as every preview's body is judged before the action's own (`previewAction`): a list of more than
  // 256 windows, or a `days` of more than 256 names, loads in the worker and is refused there.
  if (!Array.isArray(before) || !plainBody({ windows: before }) || pauseListShapeRefusal(before) !== null) return false;
  if (typeof out.beforeText !== "string") return true;
  const held = heldPauseWindows(out.beforeText, out.target ?? "pause-windows.json");
  if (held.problem) return false;
  try {
    parsePauseWindows(pauseWindowsText(held.doc, before), out.target ?? "pause-windows.json");
    return true;
  } catch {
    return false;
  }
}

/** The trigger an act names, by its name and its row (issue #1359), from the file as the act found it. */
const triggerAt = (out) => (Number.isSafeInteger(out.plan?.index) ? triggerRowName(listBefore(out, "triggers")[out.plan.index], out.plan.index, "console") : atIndex("trigger", null));

/** A trigger edit's way back: the old flow, and the old value of each of backend, provider and model it set. */
function triggerEditBack(out) {
  const p = out.plan ?? {};
  const n = triggerAt(out);
  const old = listBefore(out, "triggers")[p.index]?.run ?? {};
  const set = ["flow", ...(p.backend !== undefined ? ["backend"] : []), ...["provider", "model", "maxTurns"].filter((k) => p.ref?.[k] !== undefined), ...Object.keys(p.size ?? {}), ...Object.keys(p.flags ?? {})];
  const missing = set.find((k) => old[k] === undefined || old[k] === null || old[k] === "" || !["string", "number", "boolean"].includes(typeof old[k]));
  if (missing !== undefined) return { undo: byHand(n, missing), inverse: null };
  return { undo: `Edit ${n} back to what it said`, inverse: { action: "trigger-edit", body: { index: p.index, ...Object.fromEntries(set.map((k) => [k, old[k]])) } } };
}

/**
 * What an automation's Delete says where an Undo would be (issue #1359, decision 4): its lines are the way back, so copy them first; and
 * after it, that the console kept no copy of them.
 */
export const AUTOMATION_DELETE_BACK = "copy its lines first if you may want it back";
export const AUTOMATION_DELETE_AFTER = "Add it back from the lines you copied: the console kept no copy of them.";

/** An automation's Delete's way back: its lines, and for one that names secrets, their references from your own copy, which no preview shows. */
function automationDeleteBack(out) {
  const run = out.plan?.entry?.run;
  const named = [run?.secrets, run?.secretFiles].some((secrets) => secrets !== null && typeof secrets === "object" && Object.keys(secrets).length > 0);
  return twice(named ? `${AUTOMATION_DELETE_BACK}, and its secret references, which no preview shows` : AUTOMATION_DELETE_BACK, AUTOMATION_DELETE_AFTER);
}

/**
 * A trigger delete's way back, by hand (no inverse can carry a secret reference): the removed lines from the preview,
 * and, for a trigger that names secrets (`run.secrets`, which the diff hides), its references from the operator's own
 * copy of the file (issue #737), since "copy them from this preview" would copy the marker the diff shows.
 */
function triggerDeleteBack(out) {
  const run = listBefore(out, "triggers")[out.plan?.index]?.run;
  const named = [run?.secrets, run?.secretFiles].some((secrets) => secrets !== null && typeof secrets === "object" && Object.keys(secrets).length > 0);
  return named ? twice(UNDO_SENTENCES.deleteSecrets, UNDO_SENTENCES.deleteSecretsAfter) : DELETED;
}

/**
 * An entry edit's way back (a pause window, a scoped limit): the entry as the planner read it (`plan.before`, through
 * the same builder the edit runs, so a default the reader fills in, a pause window's `tz: "UTC"`, is on both sides),
 * unless the edit gave a field a value it had none for, which an edit cannot take away again.
 */
function entryEditBack(out, { action, what, wrap }) {
  const p = out.plan ?? {};
  const n = atIndex(what, p.index);
  const before = p.before;
  if (before === null || typeof before !== "object") return { undo: twice(`Edit ${n} back by hand: this preview's diff shows what it said.`, `Edit ${n} back by hand: the console kept no copy of what it said.`), inverse: null };
  // A field the edit gave a value and had none before is taken off again: sent as null (issue #1362).
  const added = Object.fromEntries(Object.keys(p.entry ?? {}).filter((k) => before[k] === undefined && p.entry[k] !== undefined).map((k) => [k, null]));
  return { undo: `Edit ${n} back to what it said`, inverse: { action, body: { index: p.index, ...wrap({ ...before, ...added }) } } };
}

/** A resolver add's way back: remove it again, unless it REPLACED one, whose path the console keeps no copy of. */
function resolverAddBack(out, { key, remove, what }) {
  const name = out.plan?.name;
  if (Object.hasOwn(jsonOf(out.beforeText)?.[key] ?? {}, name)) return { undo: `Declare ${name} again with the previous resolver; the console keeps no full path to replay it.`, inverse: null };
  return { undo: `Remove ${what} ${name}`, inverse: { action: remove, body: { name } } };
}

/** Whether a resolver add replaced one of the same name (its banner says "Replaced", not "Declared"). */
const replacedOne = (out, key) => Object.hasOwn(jsonOf(out.beforeText)?.[key] ?? {}, out.plan?.name);

/** A bulk filter as the banner says it: " in pi-jobs", " for acme/web", or nothing (the preview's filter, on the ticket). */
const whereOf = (payload) => `${typeof payload?.queue === "string" ? ` in ${payload.queue}` : ""}${typeof payload?.repo === "string" ? ` for ${payload.repo}` : ""}`;

/**
 * A bulk act's banner (issue #737): every job done is "Retried 3 failed jobs in pi-jobs"; some is
 * "Retried failed jobs in pi-jobs: 2 of 3 done" (the banner then in the attention tone); none leaves no banner at all.
 */
const bulkDone = (verb, noun) => (out, _body, { done, count }) => (done === count ? `${verb} ${plural(count, noun)}${whereOf(out.payload)}` : `${verb} ${noun}s${whereOf(out.payload)}: ${done} of ${count} done`);

/**
 * Each action's write rules, by name (issue #737): `fields`, `danger`, `undo`, `inverse`, `confirmLabel` (the entry's
 * header says what each is) and `done`, what the banner after the write says happened, in the past tense ("Paused the
 * fleet", "Changed maxTurns from 30 to 40"; the act's own summary, "Pause every queue of the fleet", stays the
 * preview's title). One table, so the rules of every write read together and a write cannot exist without them:
 * `ACTIONS` below throws at load on an action this table does not name, and the action test iterates `ACTIONS` so none
 * is missed.
 *
 * WHEN `done` IS ASKED. A single act's at the preview, `done(out, body)`, where the file as it was is known (a
 * setting's old value), and it rides the ticket with the Undo. A bulk act's at the confirm, `done(out, body, result)`
 * with the ticket's entry as `out` (its `targets` and `payload`) and `result` `{ done, count }`, since only the confirm
 * knows how many jobs landed. The Undo of a rule with `atConfirm: true` (optional, a single act's) is asked at both:
 * `undo(out, body)` and `inverse(out, body)` at the preview for the bar, then `undo(entry, null, result)` and
 * `inverse(entry, null, result)` at the confirm, with the apply's answer, for the banner.
 *
 * Indexes stay the 0-based values hidden controls send; every human sentence uses the one-based row (`atIndex`).
 * An inverse never carries a secret reference or a
 * resolver path: the deletes and the secret removes, whose only way back would, have none.
 */
const PAUSE_FIELDS = Object.freeze(["scope", "from", "to", "tz", "days", "dateFrom", "dateTo"]);
const WRITE_RULES = {
  ...SETUP_WRITE_RULES,
  ...HOST_WRITE_RULES,
  // Issue #1361: what a machine is asked to do about itself, and the fleet upgrade.
  ...MACHINE_WRITE_RULES,
  ...DISK_WRITE_RULES,
  ...SPEND_WRITE_RULES,
  ...FLEET_UPGRADE_WRITE_RULES,
  "fleet-upgrade-rerun": { ...FLEET_UPGRADE_WRITE_RULES["fleet-upgrade-rerun"], confirmLabel: (out) => bulkPaidLabel("Run again", out) },
  // Issue #1359 (row 11): work on other machines (elsewhere-actions.mjs).
  ...elsewhereWriteRules({ paidLabel, rerunCancel, undoBefore: UNDO_SENTENCES.rerunBefore }),
  // Issue #1416: the egress lists, at three levels (egress-actions.mjs).
  ...EGRESS_WRITE_RULES,
  ...INTEGRATION_WRITE_RULES,
  // Issue #1605: a machine's logins, and which one work runs on (login-actions.mjs).
  ...LOGIN_WRITE_RULES,
  ...HOST_SETTING_WRITE_RULES,
  ...HOST_SECRET_WRITE_RULES,
  ...HOST_AUTH_WRITE_RULES,
  ...HOST_MCP_WRITE_RULES,
  ...HOST_AGENT_WRITE_RULES,
  ...GITHUB_APP_WRITE_RULES,
  ...PROJECT_BUNDLE_WRITE_RULES,
  ...ANSWERER_WRITE_RULES,
  ...KNOWLEDGE_WRITE_RULES,
  ...RESIDENT_WRITE_RULES,
  ...PIN_WRITE_RULES,
  ...POOL_CHECK_WRITE_RULES,
  ...DISPATCHER_WRITE_RULES,
  ...MERGE_GATE_WRITE_RULES,
  ...WEEK_WRITE_RULES,
  // Issue #1581: one test of main now, and the merges it holds back let go on.
  ...mainCheckWriteRules({ paidLabel }),
  // Issue #1293 (PR 7): the triggers file's person-only forms and the budget split's Re-base (file-form-actions.mjs).
  ...FILE_FORM_WRITE_RULES,
  ...FOLLOW_UP_ASK_WRITE_RULES,
  ...SETTLED_WRITE_RULES,
  ...SETUP_TALK_WRITE_RULES,
  ...JOIN_WRITE_RULES,
  ...PASS_WRITE_RULES,
  ...DONE_TELL_WRITE_RULES,
  ...DECISION_WRITE_RULES,
  ...PAUSE_WRITE_RULES,
  ...FAULT_WRITE_RULES,
  ...NOTIFY_WRITE_RULES,
  ...GRANT_WRITE_RULES,
  ...FINISH_WRITE_RULES,
  ...ROADMAP_WRITE_RULES,
  // Central lists (list-actions.mjs): their declarations, a person's, and their items' moves and pins.
  ...LIST_WRITE_RULES,
  ...PROJECT_VIEW_WRITE_RULES,
  ...COUNCIL_WRITE_RULES,
  ...CHANGE_WRITE_RULES,
  ...newTaskWriteRules(paidLabel),
  // Issue #1698: the words of a new task, on an issue that looks the same (same-task-actions.mjs).
  ...sameTaskWriteRules(paidLabel),
  ...taskStartWriteRules(paidLabel),
  ...startElsewhereWriteRules(paidLabel),
  ...otherModelWriteRules(paidLabel),
  // Issue #1310: a goal as several tasks, its plan's close, and a refused task tried again (goal-actions.mjs).
  ...GOAL_WRITE_RULES,
  ...taskDraftWriteRules(paidLabel),
  ...fixDraftWriteRules(paidLabel),
  ...folderTaskWriteRules(paidLabel),
  ...COUNCIL_DECIDE_WRITE_RULES,
  "roadmap-settings": {
    fields: ["project", "mode", "goals", "clearGoals", "nowLimit", "movesPerUpdate", "hour", "alone", "aloneSet", "alone-reorder", "alone-next-later", "alone-add-later", "alone-now", "alone-drop"],
    danger: false,
    undo: (out) => (out.plan.before ? `Set ${out.plan.project}'s roadmap settings back to what they said` : `Turn ${out.plan.project}'s roadmap off again`),
    inverse: (out) => {
      const b = out.plan.before;
      if (!b) return { action: "roadmap-settings", body: { project: out.plan.project, mode: "off" } };
      return { action: "roadmap-settings", body: { project: out.plan.project, mode: b.mode, ...(typeof b.goals === "string" ? { goals: b.goals } : { clearGoals: true }), nowLimit: b.nowLimit, movesPerUpdate: b.movesPerUpdate, ...(Number.isSafeInteger(b.hour) ? { hour: b.hour } : {}), alone: [...b.alone] } };
    },
    confirmLabel: confirmWord,
    done: (out) => `Changed ${out.plan.project}'s roadmap settings`,
  },
  "package-canary": {
    fields: ["index", "name", "version"], danger: false, atConfirm: true,
    undo: (out, body, result) => (result === undefined ? UNDO_SENTENCES.rerunBefore : rerunCancel(result) ? `Cancel ${result.jobId} before it starts` : UNDO_SENTENCES.rerunUnnamed),
    inverse: (out, body, result) => (rerunCancel(result) ? { action: "cancel-queued", body: { jobId: result.jobId, queue: result.queue } } : null),
    confirmLabel: (out) => paidLabel("Run the canary", out.reserve),
    done: (out) => `Queued a canary of ${out.target}`,
  },
  "package-adopt": {
    fields: ["name", "version"], danger: false,
    undo: (out) => `Put each machine back as it was, at ${out.payload.from}`,
    inverse: (out) => ({ action: "package-undo", body: { name: out.payload.name } }),
    confirmLabel: (out) => `Adopt ${out.target}`,
    done: (out) => `Asked every machine to adopt ${out.target}`,
  },
  "package-undo": {
    fields: ["name"], danger: false,
    undo: () => "Adopt it again from the Updates page, while its canary's run is retained",
    inverse: () => null,
    confirmLabel: () => "Undo",
    done: (out) => `Asked every machine to go back to ${out.target}`,
  },
  // Issue #1193: a resident's entry, a person's Confirm (resident-plans.mjs). Each Undo is the inverse write.
  "resident-add": {
    fields: RESIDENT_ENTRY_FIELDS, danger: false,
    // Issue #1359: an add that put a pair back (a delete of a pair's Undo) is taken back by a delete of the pair.
    undo: out => (out.plan.partners?.length > 0 ? `Delete resident ${out.plan.name} again, and take it out of ${out.plan.partners.join(" and ")}` : `Delete resident ${out.plan.name} again`),
    inverse: out => ({ action: "resident-delete", body: { name: out.plan.name, ...(out.plan.partners?.length > 0 ? { unpair: true } : {}) } }),
    confirmLabel: (out) => `Add ${out.plan.name}`,
    done: out => `Added resident ${out.plan.name}; its worker starts it on its next tick`,
  },
  "resident-edit": {
    fields: RESIDENT_ENTRY_FIELDS, danger: false,
    undo: out => `Restore ${out.plan.name}'s previous entry; refused if it changed since`,
    inverse: out => ({ action: "resident-edit", body: out.plan.inverseBody }),
    confirmLabel: (out) => `Change ${out.plan.name}`,
    done: out => `Changed resident ${out.plan.name}; its worker restarts it`,
  },
  "resident-delete": {
    // Issue #1359: a delete previews in red, as every automation's does, a pair's and one alone.
    fields: RESIDENT_ENTRY_FIELDS, danger: true,
    // Issue #1359: a delete of a pair puts every entry it changed back at once.
    undo: out => (out.plan.partners?.length > 0 ? `Add ${out.plan.name} back, and put it back in ${out.plan.partners.join(" and ")}; refused where one changed since` : `Add resident ${out.plan.name} back as it was`),
    inverse: out => ({ action: "resident-add", body: out.plan.inverseBody }),
    confirmLabel: (out) => (out.plan.partners?.length > 0 ? `Delete ${out.plan.name} and take it out of ${out.plan.partners.length === 1 ? out.plan.partners[0] : out.plan.partners.length === 2 ? "both" : `all ${out.plan.partners.length}`}` : "Delete resident"),
    done: out => `Deleted resident ${out.plan.name}; its worker stops it on its next tick`,
  },
  "fleet-chat-declare": {
    fields: RESIDENT_ENTRY_FIELDS, danger: false,
    undo: () => "Switch the Assistant off again (delete its entry)",
    inverse: out => ({ action: "resident-delete", body: { name: out.plan.name } }),
    confirmLabel: () => "Switch on the Assistant",
    done: () => "Switched on the Assistant; its worker starts it on its next tick",
  },
  // Issue #1359: in the WorkAutomations card's words, the starter named by its label.
  "starter-apply": {
    fields: STARTER_APPLY_FIELDS, danger: false,
    undo: out => `Undo ${(out.plan.labels ?? out.plan.names).join(", ")}: removes what it added, and nothing else`,
    inverse: out => ({ action: "starter-undo", body: out.plan.inverseBody }),
    confirmLabel: out => (out.plan.names.length === 1 ? `Apply ${(out.plan.labels ?? out.plan.names)[0]}` : `Apply ${out.plan.names.length} starters`),
    done: out => `Added ${out.plan.names.join(", ")}; the worker loads its triggers and starts its desks on its next tick`,
  },
  "starter-undo": {
    fields: STARTER_UNDO_FIELDS, danger: true,
    undo: out => `${out.plan.inverseBody ? `Apply ${out.plan.names[0]} again with the same answers` : UNDO_SENTENCES.starterUndo.replace(/\.$/, "")}${out.payload?.line?.cancels?.length > 0 ? "; the tasks it cancelled stay cancelled" : out.plan.inverseBody ? "" : "."}`,
    inverse: out => (out.plan.inverseBody ? { action: "starter-apply", body: out.plan.inverseBody } : null),
    confirmLabel: () => "Undo the starter",
    done: out => `Undid ${out.plan.names.join(", ")}`,
  },
  // Issue #1324: an upgrade's Undo is its roll back, one step; a roll back's is the upgrade again, a new preview of the same copy.
  "starter-upgrade": {
    fields: STARTER_UPGRADE_FIELDS, danger: false,
    undo: out => (out.plan.inverseBody ? "Roll back, one step" : UNDO_SENTENCES.starterRecord),
    inverse: out => (out.plan.inverseBody ? { action: "starter-rollback", body: out.plan.inverseBody } : null),
    confirmLabel: out => `${/^Record /.test(out.summary?.[0] ?? "") ? "Record" : "Upgrade"} ${out.plan.label}`,
    done: out => `${/^Record /.test(out.summary?.[0] ?? "") ? "Recorded" : "Upgraded"} ${out.plan.label}; the worker loads its triggers on its next tick`,
  },
  "starter-rollback": {
    fields: STARTER_ROLLBACK_FIELDS, danger: false,
    undo: () => "Upgrade it again",
    inverse: out => ({ action: "starter-upgrade", body: { name: out.plan.name } }),
    confirmLabel: out => `Roll back ${out.plan.label}`,
    done: out => `Rolled back ${out.plan.label} to ${out.plan.to}; nothing older is kept`,
  },
  "model-role-edit": {
    fields: MODEL_ROLE_EDIT_FIELDS, danger: false,
    undo: out => `Restore the previous mapping for ${out.plan.scope}/${out.plan.role}; another role edit is refused if this mapping has changed`,
    inverse: out => ({ action: "model-role-edit", body: out.plan.inverseBody }),
    confirmLabel: out => out.plan.remove ? "Remove role mapping" : "Save role mapping",
    done: out => `${out.payload.body.remove ? "Removed" : "Changed"} model role ${out.payload.body.scope}/${out.payload.body.role}; no run was started`,
  },
  // Issue #1683: every change of a shared pool, and of what draws from one. Its Undo puts back the pools and the automations it moved.
  "model-pool-edit": {
    fields: MODEL_POOL_EDIT_FIELDS, danger: false,
    undo: () => "Put the pools and what draws from them back as they were; refused if one of them changed since",
    inverse: out => ({ action: "model-pool-edit", body: out.plan.inverseBody }),
    confirmLabel: out => POOL_CONFIRMS[out.plan.op](out.plan),
    done: out => `${POOL_DONE[out.plan.op](out.plan)}; no run was started`,
  },
  // Issue #1778: which agent runs a provider's models. Its Undo puts back the choice and each automation it held to pi.
  "model-agent-edit": {
    fields: MODEL_AGENT_EDIT_FIELDS, danger: false,
    undo: () => "Put back what ran these models before; refused if that, or one of the automations it kept with pi, changed since",
    inverse: out => ({ action: "model-agent-edit", body: out.plan.inverseBody }),
    confirmLabel: out => (out.plan.op === "restore" ? "Put it back" : `Use ${out.plan.label}`),
    done: out => `${out.plan.op === "restore" ? "Put back what ran" : `${out.plan.label} is chosen for`} the models of ${out.plan.company}; no run was started`,
  },
  // Issue #834: a merge grant's mode, a person's on the trigger's page (merge-grant-mode.mjs). Turning shadow off is the
  // destructive one: from then on the worker merges, and a merge cannot be taken back.
  "merge-grant-on": {
    fields: ["index", "pageDigest", "class"], danger: true,
    undo: (out) => `Back to shadow for ${out.plan.of}; a pull request already merged stays merged`,
    inverse: (out) => ({ action: "merge-grant-shadow", body: { index: out.payload.index, pageDigest: out.plan.inverseDigest, ...(out.payload.class !== undefined && { class: out.payload.class }) } }),
    confirmLabel: (out) => `Turn shadow off for ${out.plan.of}`,
    done: (out) => `Shadow is off for ${out.plan.of}: the worker merges; no run was started`,
  },
  "merge-grant-shadow": {
    fields: ["index", "pageDigest", "grantDigest", "class"], danger: false,
    undo: (out) => `Turn shadow off for ${out.plan.of} again, once its record meets the bar`,
    inverse: (out) => ({ action: "merge-grant-on", body: { index: out.payload.index, pageDigest: out.plan.inverseDigest, ...(out.payload.class !== undefined && { class: out.payload.class }) } }),
    confirmLabel: (out) => `Back to shadow for ${out.plan.of}`,
    done: (out) => `Back to shadow for ${out.plan.of}: nothing merges`,
  },
  // Epic #1327: one folder more a grant leaves to a person, what What it learned proposes (merge-person.mjs).
  "merge-grant-person": {
    fields: ["index", "pageDigest", "folder"], danger: false,
    undo: () => "take it off by hand in the triggers file: this only adds",
    inverse: () => null,
    confirmLabel: (out) => `Leave ${out.plan.folder} to a person`,
    done: (out) => `A person merges every change under ${out.plan.folder} for ${out.plan.row}`,
  },
  // Issue #1572: one rule of what a project's tasks were for (`planProjectTaskKinds`).
  "project-task-kinds": {
    fields: ["project", "kind", "label", "automation", "at"], danger: false,
    undo: (out) => (out.plan.was === null ? "Take the rule out again" : "Put the rule back as it was"),
    inverse: (out) => ({ action: "project-task-kinds", body: { project: out.plan.project, ...out.plan.by, kind: out.plan.was?.kind ?? "none", ...(out.plan.was !== null && { at: out.plan.was.at }) } }),
    confirmLabel: (out) => (out.plan.kind === "none" ? "Take the rule out" : "Save the rule"),
    done: (out) => (out.plan.kind === "none" ? `Took the rule out for ${out.plan.project}` : `Saved the rule for ${out.plan.project}`),
  },
  "merge-floor-add": {
    fields: ["path"], danger: false,
    undo: () => "take it off by hand in the triggers file: the floor only adds here",
    inverse: () => null,
    confirmLabel: () => "Add to the floor",
    done: (out) => `${out.plan.path} is on this deployment's floor: a person merges every change to it`,
  },
  "project-merge-shadow": {
    fields: ["project", "on"], danger: false,
    undo: (out) => (out.plan.on ? `Keep Back to shadow for a person again for ${out.plan.project}` : `Let agents put merging back in shadow again for ${out.plan.project}`),
    inverse: (out) => ({ action: "project-merge-shadow", body: { project: out.plan.project, on: !out.plan.on } }),
    confirmLabel: (out) => (out.plan.on ? "Let agents do it" : "Keep it for a person"),
    done: (out) => (out.plan.on ? `Agents may put merging back in shadow for ${out.plan.project}` : `Only a person puts merging back in shadow for ${out.plan.project}`),
  },
  "project-model-relay": {
    fields: ["project", "on"], danger: false,
    undo: (out) => (out.plan.on ? `Put the model key in the jobs of ${out.plan.project} again` : `Use the model relay again for ${out.plan.project}; a job that already holds the key keeps it`),
    inverse: (out) => ({ action: "project-model-relay", body: { project: out.plan.project, on: !out.plan.on } }),
    confirmLabel: (out) => (out.plan.on ? "Use the model relay" : "Put the key in its jobs"),
    done: (out) => (out.plan.on ? `Jobs of ${out.plan.project} use the model relay from now on` : `Jobs of ${out.plan.project} hold the model key themselves from now on`),
  },
  "project-custom-views": {
    fields: ["project", "on"], danger: false,
    undo: (out) => (out.plan.on ? "Turn them off again" : `Turn custom views on again for ${out.plan.project}`),
    inverse: (out) => ({ action: "project-custom-views", body: { project: out.plan.project, on: !out.plan.on } }),
    confirmLabel: (out) => `Turn custom views ${out.plan.on ? "on" : "off"}`,
    done: (out) => `Custom views are ${out.plan.on ? "on" : "off"} for ${out.plan.project}`,
  },
  "automation-add": {
    fields: ["trigger", "entry"], danger: false,
    undo: (out) => out.plan.undo,
    inverse: (out) => out.plan.inverse,
    confirmLabel: () => "Save automation",
    done: (out) => `Saved ${out.plan.row}; no run was started`,
  },
  "trigger-environment-edit": {
    fields: TRIGGER_ENVIRONMENT_EDIT_FIELDS, danger: false,
    undo: (out) => out.plan.undo,
    inverse: (out) => out.plan.inverse,
    confirmLabel: (out) => (out.plan.follows === undefined ? `Confirm: change ${out.plan.row}` : `Change it, follow-ups on ${eachCostLabel(out.plan.each)}`),
    done: (out) => `Changed ${out.plan.row} in this machine's triggers file; no run was started`,
  },
  "run-enqueue": {
    fields: ["folder", "flow", "task"], danger: false, atConfirm: true,
    undo: (out, body, result) => result === undefined ? UNDO_SENTENCES.rerunBefore : rerunCancel(result) ? `Cancel ${result.jobId} before it starts` : UNDO_SENTENCES.rerunUnnamed,
    inverse: (out, body, result) => rerunCancel(result) ? { action: "cancel-queued", body: { jobId: result.jobId, queue: result.queue } } : null,
    confirmLabel: (out) => paidLabel("Start run", out.reserve), done: () => "Queued the local run",
  },
  "sandbox-prepare": { fields: ["repo", "index", "ref", "host", "pin"], danger: false, undo: () => "The machine sweeps the prepared clone when its retention window ends. No shell starts until you open it.", inverse: () => null, confirmLabel: () => "Prepare sandbox", done: (out) => `Requested sandbox preparation on ${out.payload.params.host}` },
  "sandbox-pin": { fields: ["host", "id"], danger: false, undo: () => "The workspace is swept after its machine's pin window. Restore an earlier deadline only from that machine.", inverse: () => null, confirmLabel: () => "Pin workspace", done: (out) => `Requested a pin for ${out.payload.params.id}` },
  "sandbox-end": { fields: ["host", "id", "nonce", "containerId"], danger: true, undo: () => "Open a new shell from the kept workspace; the ended shell's processes cannot be restored.", inverse: () => null, confirmLabel: () => "End this shell", done: (out) => `Ended the shell for ${out.payload.params.id}` },
  "device-remove": { fields: ["id"], danger: true, undo: () => "That browser signs in again with a token or a link, and can ask to be remembered again.", inverse: () => null, confirmLabel: () => "Stop remembering it", done: (out) => `Stopped remembering ${out.payload.label} for ${out.payload.name}` },
  "sessions-end-all": { fields: [], danger: true, undo: () => "Everyone signs in again with a token or a link; every token still works.", inverse: () => null, confirmLabel: () => "Sign everyone out", done: () => "Signed everyone out" },
  "sandbox-host-set": { fields: ["host", "target", "deployment", "nodePath", "cliPath", "shell"], danger: false, undo: () => "Edit this machine's terminal target again. Import the changed file into the opener on your own computer.", inverse: () => null, confirmLabel: () => "Save terminal target", done: (out) => `Saved terminal target for ${out.payload.params.host}` },
  "zero-touch-group": { fields: ["runId"], danger: false, undo: () => "A completed classification cannot be withdrawn; it never answers the question.", inverse: none, confirmLabel: () => "Start grouping job", done: () => "Queued the capped question grouping job" },
  "zero-touch-name": { fields: ["groupId", "name"], danger: false, undo: () => "Rename the group again from Zero touch.", inverse: none, confirmLabel: () => "Save group name", done: () => "Saved the group name" },
  "zero-touch-settings": { fields: ["capture", "model", "maxCostUsd", "confidence", "secrets", "secretsProfile", "drafts", "draftModel", "draftMaxCostUsd"], danger: false, undo: () => "Save the settings as they were again, from Zero touch.", inverse: none, confirmLabel: () => "Save", done: () => "Saved questions and drafts" },
  "zero-touch-instruction": { fields: ["runId", "groupId", "index", "sentence", "draft"], danger: false, atConfirm: true, undo: () => "Remove this sentence while the trigger still matches the confirmed change.", inverse: (out, body, result) => result?.fixId ? { action: "zero-touch-undo", body: { fixId: result.fixId } } : null, confirmLabel: () => "Add instruction sentence", done: () => "Added the instruction sentence and linked its cause" },
  "zero-touch-undo": { fields: ["fixId", "days"], danger: false, undo: () => "Add a new reviewed sentence from the same cause.", inverse: none, confirmLabel: () => "Remove instruction sentence", done: () => "Removed the instruction sentence" },
  "zero-touch-settle": { fields: [], danger: false, undo: () => "Settled accounting stays recorded until its retention ends; no action ran again.", inverse: none, confirmLabel: () => "Settle pending accounting", done: () => "Settled the pending Zero touch accounting" },
  // Issue #1359: each board change's Undo, Confirm and banner are its preview's (`boardActions`).
  ...Object.fromEntries(["freeze", "unfreeze", "clear", "revert", "adopt"].map((op) => [`board-${op}`, { fields: ["rule", "expectedVersion", ...(op === "revert" ? ["version"] : []), ...(op === "adopt" ? ["proposalId"] : [])], danger: op !== "unfreeze" && op !== "adopt", undo: (out) => out.plan.undo, inverse: (out) => out.plan.inverse, confirmLabel: (out) => out.plan.confirm, done: (out) => out.plan.done }])),
  "cancel-active": { fields: ["jobId"], danger: true, undo: say(UNDO_SENTENCES.cancelled), inverse: none, confirmLabel: () => "Cancel the run", done: (out) => `Cancelled running job ${out.payload.jobId}${councilNoDone(out.payload.no, "goes back to shadow")}` },
  "cancel-held": { fields: ["jobId"], danger: true, undo: say(UNDO_SENTENCES.held), inverse: none, confirmLabel: () => "Cancel the held job", done: (out) => `Cancelled held job ${out.payload.jobId}${councilNoDone(out.payload.no)}` },
  "cancel-all-held": { fields: [], danger: true, undo: say(UNDO_SENTENCES.held), inverse: none, confirmLabel: (out) => `Cancel ${plural(out.targets?.length ?? 0, "held job")}`, done: bulkDone("Cancelled", "held job") },
  "cancel-queued": { fields: ["jobId", "queue"], danger: true, undo: say(UNDO_SENTENCES.cancelledQueued), inverse: none, confirmLabel: () => "Cancel the queued job", done: (out) => `Cancelled queued job ${out.payload.jobId}${councilNoDone(out.payload.no)}` },
  // Issues #1336 and #1337: a person's lever on a wait. Neither has an inverse: a start that ran cannot be unrun, and a
  // cooldown the worker set comes back only from the model's next failure.
  "start-now": { fields: ["jobId", "queue"], danger: false, undo: say(UNDO_SENTENCES.startedNow), inverse: none, confirmLabel: (out) => paidLabel("Start now", out.reserve), done: (out) => `Asked held job ${out.payload.jobId} to start now` },
  // Issue #1361: Undo is the same change back, where the old time is still ahead and it had at most one check of its own to name.
  "held-change": { fields: ["jobId", "queue", "after", "shown", "check"], danger: false, undo: (out) => (heldChangeBack(out) === null ? UNDO_SENTENCES.heldChanged : "Change it back to what it waited for"), inverse: (out) => heldChangeBack(out), confirmLabel: () => "Change when it starts", done: (out) => `Changed when held job ${out.payload.jobId} starts` },
  "cooldown-clear": { fields: ["model"], danger: false, undo: say(UNDO_SENTENCES.cooldownCleared), inverse: none, confirmLabel: () => "Clear the cooldown", done: (out) => `Cleared the cooldown of ${out.payload.model}` },
  "retry-failed": { fields: ["jobId", "queue"], danger: false, undo: say(UNDO_SENTENCES.retried), inverse: none, confirmLabel: (out) => paidLabel("Retry", out.reserve), done: (out) => `Retried failed job ${out.payload.jobId}` },
  "remove-failed": { fields: ["jobId", "queue"], danger: true, undo: say(UNDO_SENTENCES.removed), inverse: none, confirmLabel: () => "Remove the job", done: (out) => `Removed failed job ${out.payload.jobId}` },
  "retry-all-failed": { fields: ["queue", "repo"], danger: false, undo: say(UNDO_SENTENCES.retried), inverse: none, confirmLabel: (out) => bulkPaidLabel("Retry", out), done: bulkDone("Retried", "failed job") },
  "remove-all-failed": { fields: ["queue", "repo", "jobIds", "replaced", "before"], danger: true, undo: say(UNDO_SENTENCES.removed), inverse: none, confirmLabel: (out) => `Remove ${plural(out.targets?.length ?? 0, "job")}`, done: bulkDone("Removed", "failed job") },
  "run-fork": {
    fields: ["jobId", "entry", "position", "point", "provider", "model", "thinking", "message"],
    danger: false,
    atConfirm: true,
    undo: (out, body, result) => (result === undefined ? UNDO_SENTENCES.rerunBefore : rerunCancel(result) ? `Cancel ${result.jobId} before it starts` : UNDO_SENTENCES.rerunUnnamed),
    inverse: (out, body, result) => (rerunCancel(result) ? { action: "cancel-queued", body: { jobId: result.jobId, queue: result.queue } } : null),
    confirmLabel: (out) => paidLabel("Fork", out.reserve),
    done: (out) => `Queued a fork of ${out.target}`,
  },
  "trigger-fire": {
    fields: ["index", "after", "pageDigest"], danger: false, atConfirm: true,
    undo: (out, body, result) => (result === undefined ? UNDO_SENTENCES.rerunBefore : rerunCancel(result) ? `Cancel ${result.jobId} before it starts` : UNDO_SENTENCES.rerunUnnamed),
    inverse: (out, body, result) => (rerunCancel(result) ? { action: "cancel-queued", body: { jobId: result.jobId, queue: result.queue } } : null),
    confirmLabel: (out) => paidLabel("Fire now", out.reserve),
    done: (out) => `Fired ${out.payload?.plan?.name ?? `cron trigger ${out.target}`} once`,
  },
  "roadmap-update-now": {
    fields: ["project"], danger: false, atConfirm: true,
    undo: (out, body, result) => (result === undefined ? UNDO_SENTENCES.rerunBefore : rerunCancel(result) ? `Cancel ${result.jobId} before it starts` : UNDO_SENTENCES.rerunUnnamed),
    inverse: (out, body, result) => (rerunCancel(result) ? { action: "cancel-queued", body: { jobId: result.jobId, queue: result.queue } } : null),
    confirmLabel: (out) => paidLabel("Update now", out.reserve),
    done: (out) => `Queued an update of ${out.payload.project}'s roadmap`,
  },
  rerun: {
    fields: ["jobId", "after", "agent"],
    danger: false,
    // The new job's cancel, decided at the confirm (`atConfirm`): the enqueue mints its id. At the preview (`result`
    // undefined) the bar says the banner will offer it. An answer without the job's id or queue (`enqueueRerun` answers
    // both whenever a job was queued) offers no cancel it could not name, and says so (`rerunUnnamed`).
    atConfirm: true,
    // The sentence and the button are judged alike, so a banner never says "No undo: Cancel <id> before it starts".
    undo: (out, body, result) => (result === undefined ? UNDO_SENTENCES.rerunBefore : rerunCancel(result) ? `Cancel ${result.jobId} before it starts` : UNDO_SENTENCES.rerunUnnamed),
    inverse: (out, body, result) => (rerunCancel(result) ? { action: "cancel-queued", body: { jobId: result.jobId, queue: result.queue } } : null),
    confirmLabel: (out) => paidLabel(out.payload?.plan?.agent === undefined ? "Re-run" : "Let pi go on", out.reserve),
    done: (out) => (out.payload?.plan?.agent === undefined ? `Queued a re-run of ${out.target}` : `Queued: pi goes on with ${out.target}`),
  },
  // Issue #1166: a free answer (a resident's question) is no paid act, so its button says what it does, with no reserve.
  "question-answer": { fields: ["questionId", "generation", "text", "decision", "choice", "answers", "keep", "again", "fromFolder", "fromEarlier", "uncommitted", ...REQUEST_SAID_FIELDS], danger: false, atConfirm: true, undo: (out, body, result) => (toResident(out) ? UNDO_SENTENCES.residentAnswer : toFolder(out) ? FOLDER_ANSWER_UNDO : answerUndo(result)), inverse: (out, body, result) => (toResident(out) ? null : answerBack(result)), confirmLabel: (out) => (out.free === true || (out.payload?.plan?.aboutMain !== undefined && out.reserve === null) ? "Send the answer" : paidLabel("Answer", out.reserve)), done: (out) => answeredQuestion(out.payload.plan) },
  // Issue #1416: the answer can be taken back as any other; the list keeps the host, which its own Take off undoes.
  "egress-answer": { fields: ["questionId", "generation"], danger: false, atConfirm: true, undo: (out, body, result) => `${answerUndo(result).replace(/\.$/, "")}. ${out.payload.hosts.length === 1 ? "The host stays" : "The hosts stay"} on the automation's list until a person takes ${out.payload.hosts.length === 1 ? "it" : "them"} off on Fleet > Network`, inverse: (out, body, result) => answerBack(result), confirmLabel: (out) => paidLabel("Allow and answer", out.reserve), done: (out) => `Allowed ${out.payload.hosts.length === 1 ? "1 host" : `${out.payload.hosts.length} hosts`} and answered` },
  // Issue #1745: the site stays open when the answer is taken back, and the page of what followed has Close the site again.
  "todo-site": { fields: ["questionId", "generation", "sites", "site", "level", "note", "keep", "rule"], danger: false, atConfirm: true, undo: (out, body, result) => (toResident(out) ? UNDO_SENTENCES.residentReport : `${reportUndo(result, out.payload.plan.heldUntil).replace(/\.$/, "")}. ${out.payload.level === "any-site" ? `Any site stays on for ${out.payload.project} until a person switches it off` : `${out.payload.hosts.length === 1 ? "The site stays" : "The sites stay"} open until a person closes ${out.payload.hosts.length === 1 ? "it" : "them"} on Fleet > Network`}`), inverse: (out, body, result) => (toResident(out) ? null : answerBack(result)), confirmLabel: (out) => (out.free === true ? `Allow it, and let ${out.payload.who} go on` : paidLabel("Allow it, and let pi go on", out.reserve)), done: (out) => `${out.payload.level === "any-site" ? `Any site is on for ${out.payload.project}` : `Opened ${plural(out.payload.hosts.length, "site")}`}, and told ${out.payload.who} to look it up itself` },
  "question-withdraw": { fields: ["questionId", "generation", ...REQUEST_SAID_FIELDS], danger: false, undo: (out) => (out.payload.plan?.cue === QUESTION_TODO_CUE ? UNDO_SENTENCES.todoWithdrawn : UNDO_SENTENCES.questionWithdrawn), inverse: none, confirmLabel: (out) => (out.payload.plan?.cue === QUESTION_TODO_CUE ? "Withdraw the To do" : "Withdraw the question"), done: (out) => `Withdrew the ${out.payload.plan?.cue === QUESTION_TODO_CUE ? "To do" : "question"} on ${answeredItem(out.payload.plan.target, out.payload.plan.askedRunId)}` },
  // Issue #1470: a report's Undo is Withdraw, as an answer's is; a tick's is its own opposite, and a hold's is to take it off.
  "todo-look": { fields: ["host", "questions"], danger: false, undo: lookUndo, inverse: none, confirmLabel: (out) => (out.free === true ? "Look again" : bulkPaidLabel("Look again", out)), done: (out, _body, { done, count }) => `pi looks again on ${out.payload.host} for ${done === count ? plural(count, "To do") : `${done} of ${count} To dos; the rest are below`}` },
  "todo-report": { fields: ["questionId", "generation", "outcome", "reference", "date", "note", "photo", "keep", "rule", "fromFolder", "fromEarlier", "uncommitted", ...REQUEST_SAID_FIELDS], danger: false, atConfirm: true, undo: (out, body, result) => (toResident(out) ? UNDO_SENTENCES.residentReport : toFolder(out) ? FOLDER_ANSWER_UNDO : reportUndo(result, out.payload.plan.heldUntil)), inverse: (out, body, result) => (toResident(out) ? null : answerBack(result)), confirmLabel: (out) => (out.free === true ? "Send the report" : paidLabel("Report it", out.reserve)), done: (out) => todoReportDone(out.payload.plan.report.outcome, todoNamed(out.payload.plan), todoReader(out.payload.plan)) },
  // A tick's way back is its own opposite for the steps it changed, which the confirm alone knows: one somebody else ticked in
  // between, or had ticked before, is theirs. Nothing changed, nothing to take back.
  "todo-tick": {
    fields: ["questionId", "generation", "steps", "done", "over", ...REQUEST_SAID_FIELDS], danger: false, atConfirm: true,
    undo: (out, body, result) => (result && (result.changed ?? []).length === 0 ? "Nothing to take back: somebody had done it already" : out.payload.plan.done ? "Take the tick back" : "Tick it again"),
    inverse: (out, body, result) => { const p = out.payload.plan; const steps = result ? result.changed ?? [] : p.steps; if (steps.length > 0 && Number.isSafeInteger(p.ended)) return { action: "todo-tick", body: { questionId: p.id, generation: p.generation, steps: [p.ended], done: true, over: true } }; return steps.length === 0 ? null : { action: "todo-tick", body: { questionId: p.id, generation: p.generation, steps, done: !p.done } }; },
    confirmLabel: (out) => (out.payload.plan.done ? "Tick" : "Take it back"),
    done: (out) => out.payload.plan.over === true ? `Said that step ${out.payload.plan.steps[0]} ${todoOn(out.payload.plan)} is over already` : `${out.payload.plan.done ? "Ticked" : "Took back the tick of"} step ${out.payload.plan.steps.join(", ")} ${todoOn(out.payload.plan)}`,
  },
  "todo-hold": { fields: ["questionId", "generation", "hold", "day", "until", "note"], danger: false, undo: say("Take it back, so that it asks again now"), inverse: (out) => ({ action: "todo-release", body: { questionId: out.payload.plan.id, generation: out.payload.plan.generation } }), confirmLabel: (out) => `Wait until ${todoUntilText(out.payload.plan.until)}`, done: (out) => `${todoNamed(out.payload.plan).replace(/^t/, "T")} waits until ${todoUntilText(out.payload.plan.until)}` },
  "todo-release": { fields: ["questionId", "generation"], danger: false, undo: say(UNDO_SENTENCES.todoReleased), inverse: none, confirmLabel: () => "Ask again now", done: (out) => `${todoNamed(out.payload.plan).replace(/^t/, "T")} asks again` },
  "council-take-over": { fields: ["council"], danger: false, undo: say(UNDO_SENTENCES.councilTaken), inverse: none, confirmLabel: () => "Decide now", done: (out) => `You decide ${councilItem(out.payload.plan)} now, in place of ${out.payload.plan.project}'s council` },
  "approval-end": { fields: ["requestId"], danger: false, undo: say(UNDO_SENTENCES.approvalEnded), inverse: none, confirmLabel: () => "End this request", done: (out) => `Ended the request of ${answeredItem(out.payload.plan.target, out.payload.plan.jobId)}` },
  // Issue #1357: an answer's Undo is Withdraw, of the job the confirm queued, until its run starts.
  "parked-answer": { fields: ["jobId", "questionId", "generation", "text", "decision", "choice", "answers", "draftRunId", "draftDigest", "keep", ...REQUEST_SAID_FIELDS], danger: false, atConfirm: true, undo: (out, body, result) => answerUndo(result, out.payload?.says?.run), inverse: (out, body, result) => answerBack(result), confirmLabel: (out) => paidLabel(out.payload?.says?.confirm ?? "Post and resume", out.reserve), done: (out) => out.payload?.says?.done ?? `Answered ${out.target}` },
  "answer-withdraw": { fields: ["jobId", "queue"], danger: false, undo: (out) => (out.payload.plan?.todo === true ? (Number.isSafeInteger(out.payload.plan.heldUntil) ? `It waits in In line until ${todoUntilText(out.payload.plan.heldUntil)}, where it can be reported any time.` : UNDO_SENTENCES.reportWithdrawn) : UNDO_SENTENCES.answerWithdrawn), inverse: none, confirmLabel: () => "Take it back", done: (out) => `Took back the ${out.payload.plan?.todo === true ? "report" : "answer"} on ${out.payload.item}` },
  steer: {
    fields: ["jobId", "mode", "text"],
    danger: false,
    // The message's id and the job that takes it are the plan's (`payload.plan`): the run's active recovery job when
    // there is one, never the page's id taken on trust.
    undo: (out) => `Withdraw message ${out.payload.plan.id} before the agent reads it`,
    inverse: (out) => ({ action: "steer-withdraw", body: { jobId: out.payload.plan.jobId, id: out.payload.plan.id } }),
    confirmLabel: (out) => (out.payload?.plan?.mode === "followUp" ? "Send follow-up" : "Send"),
    done: (out) => `Sent a ${out.payload.plan.mode === "followUp" ? "follow-up" : "steer"} to running job ${out.payload.plan.jobId}`,
  },
  "steer-withdraw": { fields: ["jobId", "id"], danger: false, undo: say(UNDO_SENTENCES.withdrawn), inverse: none, confirmLabel: confirmWord, done: (out) => `Withdrew message ${out.payload.plan.id} from job ${out.payload.plan.jobId}` },
  "fleet-pause": { fields: [], danger: true, undo: say("Resume everything"), inverse: () => ({ action: "fleet-resume", body: {} }), confirmLabel: () => "Pause everything", done: say("Paused everything") },
  "fleet-resume": { fields: [], danger: false, undo: (out) => resumeBack(out).undo, inverse: (out) => resumeBack(out).inverse, confirmLabel: () => "Resume", done: say("Resumed everything") },
  // Issue #1293 (PR 6): a pause reaches both Valkeys, so the fleet's Pause is this one's Undo.
  "fleet-resume-deployment": { fields: [], danger: false, undo: () => "Pause everything again: a pause reaches both Valkeys", inverse: () => ({ action: "fleet-pause", body: {} }), confirmLabel: () => "Resume the deployment's Valkey", done: say("Resumed the deployment's Valkey") },
  "queue-pause": { fields: ["queue"], danger: true, undo: (out) => `Resume queue ${out.payload.queue}`, inverse: (out) => ({ action: "queue-resume", body: { queue: out.payload.queue } }), confirmLabel: (out) => `Pause queue ${out.payload.queue}`, done: (out) => `Paused queue ${out.payload.queue}` },
  "queue-resume": { fields: ["queue"], danger: false, undo: (out) => `Pause queue ${out.payload.queue} again`, inverse: (out) => ({ action: "queue-pause", body: { queue: out.payload.queue } }), confirmLabel: () => "Resume", done: (out) => `Resumed queue ${out.payload.queue}` },
  "pause-windows": { fields: ["windows"], danger: false, undo: (out) => pauseListBack(out).undo, inverse: (out) => pauseListBack(out).inverse, confirmLabel: confirmWord, done: say("Replaced the pause windows") },
  // Issue #1359 row 4: an add's Undo is the automation's Delete, held to the entry it added (its digest): a row the file moved
  // since is refused, never another entry deleted in its place, and what waits in line for it is named and cancelled.
  "trigger-add": { fields: ["trigger"], danger: false, undo: (out) => `Delete ${atIndex("trigger", listBefore(out, "triggers").length)}`, inverse: (out) => ({ action: "automation-delete", body: { index: listBefore(out, "triggers").length, pageDigest: triggerEntryDigest(out.plan.entry) } }), confirmLabel: confirmWord, done: (out) => `Added ${atIndex("trigger", listBefore(out, "triggers").length)} (${out.plan?.entry?.on?.type ?? "a trigger"})` },
  "trigger-edit": { fields: ["index", "flow", "backend", "provider", "model", "maxTurns", "memory", "cpus", "progress", "statusComment", "recover", "steer"], danger: false, undo: (out) => triggerEditBack(out).undo, inverse: (out) => triggerEditBack(out).inverse, confirmLabel: confirmWord, done: (out) => `Changed ${triggerAt(out)}: ${(out.plan.changes ?? []).map(([k, a, b]) => `${k} from ${a} to ${b}`).join(", ")}` },
  "trigger-delete": { fields: ["index"], danger: true, undo: triggerDeleteBack, inverse: none, confirmLabel: (out) => `Delete ${triggerAt(out)}`, done: (out) => `Deleted ${triggerAt(out)}` },
  // Issue #1359: an automation's Delete, from its History tab. No Undo: its preview holds its lines, to copy back.
  "automation-delete": { fields: ["index", "pageDigest"], danger: true, undo: automationDeleteBack, inverse: none, confirmLabel: (out) => `Delete ${out.plan?.name ?? "it"}`, done: (out) => `Deleted ${out.plan?.name ?? "it"}` },
  "trigger-off": { fields: ["index", "pageDigest"], danger: false, undo: (out) => `Switch ${out.plan.row} on again`, inverse: switchBack("trigger-on"), confirmLabel: () => "Switch off", done: (out) => [`Switched off ${out.plan.row}; jobs it queued before go on`, ...(out.plan.goesOn ? [out.plan.goesOn] : []), ...(out.plan.notes ?? [])].join(". ") },
  "trigger-on": { fields: ["index", "pageDigest"], danger: false, undo: (out) => `Switch ${out.plan.row} off again`, inverse: switchBack("trigger-off"), confirmLabel: () => "Switch on", done: (out) => `Switched on ${out.plan.row}; no run was started` },
  "trigger-name": { fields: ["index", "name", "pageDigest"], danger: false, undo: (out) => (out.plan.before === null ? `Take the name off ${out.plan.row} again` : `Call ${out.plan.row} ${out.plan.before} again`), inverse: switchBack("trigger-name", (out) => ({ name: out.plan.before ?? "" })), confirmLabel: (out) => (out.plan?.after === null ? "Take the name off" : "Name it"), done: (out) => (out.plan.after === null ? `Took the name off ${out.plan.row}` : `${out.plan.row.charAt(0).toUpperCase()}${out.plan.row.slice(1)} is called ${out.plan.after}`) },
  "setting-set": { fields: ["key", "value"], danger: false, undo: (out) => settingBack(out, out.plan.key).undo, inverse: (out) => settingBack(out, out.plan.key).inverse, confirmLabel: confirmWord, done: settingDone },
  "setting-unset": { fields: ["key"], danger: false, undo: (out) => settingBack(out, out.plan.key).undo, inverse: (out) => settingBack(out, out.plan.key).inverse, confirmLabel: confirmWord, done: (out) => `Unset ${out.plan.key}` },
  "secret-profile-add": { fields: ["name", "path"], danger: false, undo: (out) => resolverAddBack(out, { key: "secretProfiles", remove: "secret-profile-remove", what: "profile" }).undo, inverse: (out) => resolverAddBack(out, { key: "secretProfiles", remove: "secret-profile-remove", what: "profile" }).inverse, confirmLabel: confirmWord, done: (out) => (replacedOne(out, "secretProfiles") ? `Replaced the resolver of profile ${out.plan.name}` : `Declared profile ${out.plan.name}`) },
  "secret-profile-remove": { fields: ["name"], danger: true, undo: (out) => `Declare ${out.plan?.name} again with the same resolver`, inverse: none, confirmLabel: (out) => `Remove profile ${out.plan?.name}`, done: (out) => `Removed profile ${out.plan.name}` },
  "secret-bundle-add": { fields: ["name", "path", "format"], danger: false, undo: (out) => resolverAddBack(out, { key: "secretBundles", remove: "secret-bundle-remove", what: "bundle resolver" }).undo, inverse: (out) => resolverAddBack(out, { key: "secretBundles", remove: "secret-bundle-remove", what: "bundle resolver" }).inverse, confirmLabel: confirmWord, done: (out) => (replacedOne(out, "secretBundles") ? `Replaced bundle resolver ${out.plan.name}` : `Declared bundle resolver ${out.plan.name}`) },
  "secret-bundle-remove": { fields: ["name"], danger: true, undo: (out) => `Declare ${out.plan?.name} again with the same resolver`, inverse: none, confirmLabel: (out) => `Remove bundle resolver ${out.plan?.name}`, done: (out) => `Removed bundle resolver ${out.plan.name}` },
  "pause-window-add": { fields: PAUSE_FIELDS, danger: false, undo: (out) => `Delete ${atIndex("pause window", listBefore(out, "windows").length)}`, inverse: (out) => ({ action: "pause-window-delete", body: { index: listBefore(out, "windows").length } }), confirmLabel: confirmWord, done: (out) => `Added ${atIndex("pause window", listBefore(out, "windows").length)}` },
  "pause-window-edit": {
    fields: ["index", ...PAUSE_FIELDS],
    danger: false,
    undo: (out) => entryEditBack(out, PAUSE_EDIT).undo,
    inverse: (out) => entryEditBack(out, PAUSE_EDIT).inverse,
    confirmLabel: confirmWord,
    done: (out) => `Edited ${atIndex("pause window", out.plan.index)}`,
  },
  "pause-window-delete": { fields: ["index"], danger: true, undo: say(DELETED), inverse: none, confirmLabel: (out) => `Delete ${atIndex("pause window", out.plan?.index)}`, done: (out) => `Deleted ${atIndex("pause window", out.plan.index)}` },
  "limit-add": { fields: ["limit"], danger: false, undo: (out) => `Delete ${atIndex("scoped limit", listBefore(out, "limits").length)}`, inverse: (out) => ({ action: "limit-delete", body: { index: listBefore(out, "limits").length } }), confirmLabel: confirmWord, done: (out) => `Added ${atIndex("scoped limit", listBefore(out, "limits").length)}` },
  "limit-edit": { fields: ["index", "limit"], danger: false, undo: (out) => entryEditBack(out, LIMIT_EDIT).undo, inverse: (out) => entryEditBack(out, LIMIT_EDIT).inverse, confirmLabel: confirmWord, done: (out) => `Edited ${atIndex("scoped limit", out.plan.index)}` },
  "limit-delete": { fields: ["index"], danger: true, undo: say(DELETED), inverse: none, confirmLabel: (out) => `Delete ${atIndex("scoped limit", out.plan?.index)}`, done: (out) => `Deleted ${atIndex("scoped limit", out.plan.index)}` },
  "project-add": { fields: ["id", "name", "members"], danger: false, undo: (out) => `Delete project ${out.plan.added.id}`, inverse: (out) => ({ action: "project-delete", body: { id: out.plan.added.id } }), confirmLabel: confirmWord, done: (out) => `Added project ${out.plan.added.id}` },
  "project-edit": {
    fields: ["id", "name", "members"],
    danger: false,
    undo: (out) => `Edit project ${out.plan.before.id} back to what it said`,
    // An empty name is what removes one (the tool's rule), so a project that had none gets "" back, never its new name.
    inverse: (out) => ({ action: "project-edit", body: { id: out.plan.before.id, name: out.plan.before.name ?? "", members: [...out.plan.before.members] } }),
    confirmLabel: optOutEndLabel(confirmWord, "Change it"),
    done: (out) => `Edited project ${out.plan.before.id}`,
  },
  [PROJECT_FOLLOW_UPS_ACTION]: PROJECT_FOLLOW_UPS_WRITE_RULE,
  [PROJECT_FIX_DRAFTS_ACTION]: PROJECT_FIX_DRAFTS_WRITE_RULE,
  [ANY_SITE_ACTION]: ANY_SITE_WRITE_RULE,
  ...GOAL_SET_WRITE_RULES,
  ...GOAL_PLACE_WRITE_RULES,
  ...PART_WRITE_RULES,
  ...partsDraftWriteRules(paidLabel),
  ...planDraftWriteRules(paidLabel),
  ...stepsDraftWriteRules(paidLabel),
  ...goalsDraftWriteRules(paidLabel),
  // Destructive by its preview (`optOutEndAction`): where it ends an opt-out of follow-ups it is paid, and no act is both.
  "project-delete": { fields: ["id"], danger: false, undo: say(DELETED), inverse: none, confirmLabel: optOutEndLabel((out) => `Delete project ${out.plan?.deleted}`, "Delete it"), done: (out) => `Deleted project ${out.plan.deleted}` },
  "envelope-set": { fields: ["envelope"], danger: false, undo: say(twice(UNDO_SENTENCES.envelope, UNDO_SENTENCES.envelopeAfter)), inverse: none, confirmLabel: confirmWord, done: say("Changed the allocation envelope") },
  "priorities-set": { fields: ["projects", "validDays"], danger: false, undo: say(UNDO_SENTENCES.allocation), inverse: none, confirmLabel: confirmWord, done: say("Applied a priorities plan") },
  "allocation-revert": { fields: ["index"], danger: false, undo: (out) => out.payload.previousPlanId ? `Restore plan ${out.payload.previousPlanId} from Budget split history; find it by plan id because row numbers change.` : UNDO_SENTENCES.allocation, inverse: none, confirmLabel: confirmWord, done: (out) => `Reverted the allocation to ${`row ${out.payload.index + 1}`}` },
};

/** How an edit's way back reads its entry: the file's list, the row's word, and the body the edit takes the entry in. */
const PAUSE_EDIT = Object.freeze({ action: "pause-window-edit", what: "pause window", wrap: (w) => Object.fromEntries(PAUSE_FIELDS.filter((k) => w[k] !== undefined).map((k) => [k, w[k]])) });
const LIMIT_EDIT = Object.freeze({ action: "limit-edit", what: "scoped limit", wrap: (l) => ({ limit: { ...l } }) });

/** The rule functions every write carries. */
const RULE_FNS = Object.freeze(["undo", "inverse", "confirmLabel", "done"]);

/** An action with its write rules, or a throw at load: no write exists without its fields, its Undo, its confirm words and its banner. */
function withRules(a) {
  const r = Object.hasOwn(WRITE_RULES, a.name) ? WRITE_RULES[a.name] : null;
  if (r === null) throw new Error(`console action ${a.name} has no write rules (WRITE_RULES)`);
  if (!Array.isArray(r.fields) || typeof r.danger !== "boolean" || RULE_FNS.some((k) => typeof r[k] !== "function")) throw new Error(`console action ${a.name}'s write rules need fields, danger, ${RULE_FNS.join(", ")}`);
  if (r.danger && a.paid) throw new Error(`console action ${a.name} is paid and destructive; it is one or the other`);
  // `atConfirm` is carried as the rule says it, false when absent: the action test holds it a boolean and never on a
  // bulk act (a bulk confirm asks no rule for its Undo again, `confirmBulk`, so one would keep its preview's in silence).
  const linked = CONFIG_FIX_ACTIONS.includes(a.name);
  // Issue #1359 row 4: an automation's Delete cancels its tasks in line as cancel-queued does, so its cancels are tracked too.
  const tracked = ["cancel-held", "cancel-all-held", "cancel-queued", "retry-failed", "retry-all-failed", "rerun", "automation-delete"].includes(a.name);
  // The zero-touch writers a tracked action's cancels and retries take: its apply with them, or as it is for an agent.
  const trackedApply = (entry, ctx) => {
    if (ctx.session?.role === "agent" || !ctx.a.zeroTouch?.withWriters) return a.apply(entry, ctx);
    return ctx.a.zeroTouch.withWriters((writers) => {
      const rm = { ...ctx.a.rm };
      for (const key of ["cancelHeldJob", "cancelQueuedJob", "retryFailedJob", "retryFailedJobs"]) if (typeof ctx.a.rm[key] === "function") rm[key] = (args) => ctx.a.rm[key]({ ...args, ...writers });
      if (typeof ctx.a.rm.enqueueRerun === "function") rm.enqueueRerun = (plan, opts) => ctx.a.rm.enqueueRerun(plan, { ...opts, ...writers });
      return a.apply(entry, { ...ctx, a: { ...ctx.a, rm } });
    });
  };
  const wrapped = { ...a, agent: actionAgentPolicy(a.name), fields: Object.freeze([...r.fields, ...(linked ? ["becauseRun"] : [])]), danger: r.danger, atConfirm: r.atConfirm ?? false, undo: r.undo, inverse: r.inverse, confirmLabel: r.confirmLabel, bannerLines: r.bannerLines ?? null, done: r.done,
    ...(linked ? {
      async preview(body, ctx) {
        const context = body.becauseRun ? await ctx.a.zeroTouch?.configurationContext(jobIdOf({ jobId: body.becauseRun })) : null;
        if (body.becauseRun && !context?.runId) return { refusal: "The source refusal is no longer available for this configuration fix. Reload it before changing configuration." };
        const out = await a.preview(body, ctx);
        if (context && !out.refusal && !out.unchanged) return { ...out, payload: { ...out.payload, touchContext: context }, summary: [...out.summary, `This change targets refusal ${context.runId}; its effect is measured in Zero touch.`] };
        return out;
      },
      apply(entry, ctx) {
        const run = () => (tracked ? trackedApply(entry, ctx) : a.apply(entry, ctx));
        return entry.payload.touchContext && ctx.session?.role !== "agent" ? ctx.a.zeroTouch.trackConfiguration(entry, run) : run();
      },
    } : tracked ? {
      apply(entry, ctx) {
        return trackedApply(entry, ctx);
      },
    } : {}),
  };
  return Object.freeze({ ...wrapped, async apply(entry, ctx) {
    const interventionOrigin = ctx.interventionOrigin === "agent" || ctx.session?.role === "agent" ? "agent" : "human";
    const rm = { ...ctx.a.rm };
    // Issue #1136: a job the two cancels remove before it ran ends in the job lifecycle feed of the surface that removed it
    // (`operatorLifecycleFeed`: the console's, or the panel's for a tool), when the surface has one. Issue #1780: and a job a person
    // or a tool starts again says so there, before any worker has it.
    const feed = ctx.a.lifecycleFeed ? { lifecycleFeed: ctx.a.lifecycleFeed } : {};
    for (const key of ["cancelHeldJob", "cancelQueuedJob", "retryFailedJob", "retryFailedJobs"]) if (typeof rm[key] === "function") rm[key] = (args) => ctx.a.rm[key]({ ...args, interventionOrigin, ...feed });
    if (typeof rm.enqueueRerun === "function") rm.enqueueRerun = (plan, opts) => ctx.a.rm.enqueueRerun(plan, { ...opts, interventionOrigin, ...feed });
    for (const key of ["enqueueRunFork", "startElsewhere"]) if (typeof rm[key] === "function") rm[key] = (plan, opts) => ctx.a.rm[key](plan, { ...opts, ...feed });
    // Issue #1456: a run an agent starts with no person's confirm keeps a number of turns, so the job says who started it.
    if (typeof rm.enqueueTriggerFire === "function") rm.enqueueTriggerFire = (plan, opts) => ctx.a.rm.enqueueTriggerFire(plan, { ...opts, interventionOrigin });
    if (typeof rm.enqueueDispatchRun === "function") rm.enqueueDispatchRun = (args) => ctx.a.rm.enqueueDispatchRun({ ...args, interventionOrigin });
    const fleet = ctx.a.fleet && { ...ctx.a.fleet, ...(typeof ctx.a.fleet.cancelActive === "function" ? { cancelActive: (args) => ctx.a.fleet.cancelActive({ ...args, interventionOrigin }) } : {}) };
    // Issue #1674: the page drawn after it says what the goals are then, whichever act it was.
    try { return await wrapped.apply(entry, { ...ctx, interventionOrigin, a: { ...ctx.a, rm, ...(fleet ? { fleet } : {}) } }); } finally { ctx.a.goals?.forget?.(); }
  } });
}

/** The Questions and drafts form (issue #1314), each field as the section keeps it; its keys are sent only where a person wrote them again. */
function zeroTouchSettingsOf(body) {
  // Every field is read before any is judged, so a refusal of the first says nothing of which fields there are.
  const { capture, model, maxCostUsd, confidence, secrets, secretsProfile, drafts, draftModel, draftMaxCostUsd } = body;
  const sent = { capture, model, maxCostUsd, confidence, secrets, secretsProfile, drafts, draftModel, draftMaxCostUsd };
  const needed = (key, max) => str(sent, key, { required: true, max });
  const onOff = (key) => { const v = needed(key, 3); if (v !== "on" && v !== "off") throw new BadRequest(`${key} must be on or off`); return v === "on"; };
  const sure = Number(needed("confidence", 8));
  if (!Number.isFinite(sure)) throw new BadRequest("confidence must be a number");
  return {
    capture: onOff("capture"), model: needed("model", 200), maxCostUsd: needed("maxCostUsd", 16), confidence: sure,
    drafts: onOff("drafts"), draftModel: needed("draftModel", 200), draftMaxCostUsd: str(sent, "draftMaxCostUsd", { max: 16 }) ?? "0",
    ...(secrets !== undefined ? { secrets: obj(sent, "secrets") } : {}), ...(secretsProfile ? { secretsProfile: str(sent, "secretsProfile", { max: 64 }) } : {}),
  };
}

/** Under an instruction's diff (issue #1314): what trying this exact text on kept runs said, and the command that tries it. */
function trialHtml(p) {
  const seen = p.trial ? `Tried on ${trialText(p.trial)}.` : p.trialsUnread ? "Whether this was tried on kept runs could not be read." : "Not tried on kept runs yet.";
  const stop = p.trialStop ? ` ${TRIAL_STOP_WORDS[p.trialStop]}` : "";
  if (p.trialArgv === null) return html`<p class="card__sub">${seen}${stop}</p>`;
  return html`<p class="card__sub">${seen}${stop} This tries it, and changes nothing:</p>${ui.cmd(p.trialArgv, { host: "Run it on the machine that kept the runs, while no job is running. Then preview this again." })}`;
}

/**
 * These writes are console-only: no model tool can add instructions or create a model-owned group name. `settle`
 * (issue #1076) records the accounting an earlier write left pending, which the page's read once did on every view.
 */
const zeroTouchActions = ["group", "name", "instruction", "undo", "settle", "settings"].map((operation) => ({
  name: `zero-touch-${operation}`, kind: `zero-touch-${operation}`, paid: operation === "group", bulk: false, needs: ["zeroTouch"],
  async preview(body, ctx) {
    const params = operation === "group" ? { runId: jobIdOf({ jobId: body.runId }) }
      : operation === "name" ? { groupId: str(body, "groupId", { required: true, max: 32 }), name: str(body, "name", { required: true, max: 240 }) }
      : operation === "undo" ? { fixId: str(body, "fixId", { required: true, max: 32 }), ...([7, 30, 90].includes(body.days) ? { days: body.days } : {}) }
      : operation === "settle" ? {}
      : operation === "settings" ? zeroTouchSettingsOf(body)
      : { runId: jobIdOf({ jobId: body.runId }), ...(body.groupId ? { groupId: str(body, "groupId", { max: 32 }) } : {}), index: index(body, "index"), sentence: str(body, "sentence", { required: true, max: 2000 }), ...(body.draft ? { draft: str(body, "draft", { max: 16 }) } : {}) };
    const got = await ctx.a.zeroTouch.preview(this.name, params);
    if (!got.plan) return got;
    const p = got.plan;
    return { target: p.target, payload: { params, ...(p.configDigest ? { configDigest: p.configDigest, digest: p.digest } : {}) }, expect: p.expect,
      beforeDigest: p.beforeText ? sha256(p.beforeText) : null, afterDigest: sha256(p.afterText ?? JSON.stringify({ params, configDigest: p.configDigest, digest: p.digest })),
      summary: [p.title, ...p.summary], ...(p.beforeText !== undefined ? { diff: html`${diffHtmlOf(p.shownBefore ?? p.beforeText, p.shownText ?? p.afterText, { file: p.target })}${operation === "instruction" ? trialHtml(p) : null}` } : {}),
      ...(operation === "group" ? { reserve: { dollarsMicros: Math.round(Number(p.maxCostUsd) * 1e6) } } : {}) };
  },
  apply(entry, ctx) { return ctx.a.zeroTouch.apply(this.name, entry); },
}));

/**
 * Issue #1359: how many of a resident's questions its delete withdraws, `{ open, answered }` from the records its page's
 * read gives (`fleet.residentLivingPage`), null where Valkey did not answer, undefined where this console reads none.
 */
async function residentQuestionsWaiting(ctx, name) {
  if (typeof ctx.a.fleet?.residentLivingPage !== "function") return undefined;
  const got = await ctx.a.fleet.residentLivingPage(name, { boundMs: 2000 });
  if (got?.read?.unreadable) return null;
  const records = got?.questions?.records;
  if (got?.questions && !(records instanceof Map)) return null;
  const all = records instanceof Map ? [...records.values()] : [];
  // Issue #1462: a To do held until a day that has not come stays until it does (`question-held`), so it is counted apart.
  const now = typeof ctx.now === "function" ? ctx.now() : Date.now();
  const held = all.filter((r) => r?.state === "open" && todoRecordHeld(r, now) !== null).length;
  return { open: all.filter((r) => r?.state === "open").length - held, answered: all.filter((r) => r?.state === "answered").length, held };
}

/**
 * Issue #1359 (the owner's decision of 20 Dec): an add and a change are paid confirms, as the WorkResidentEditCalm card draws them and
 * as Resume and Restart are: its worker starts it, or restarts it in a new segment, which may spend from its day hold. One whose
 * entry lists no model spends nothing, and says so (`mayBeFree`, as a message to a writer does). A delete stays destructive.
 */
const RESIDENT_PAID_ACTIONS = Object.freeze(["resident-add", "resident-edit"]);

/** Its lines in the file, folded under the change's words, with how many go out and come in (the WorkResidentEditCalm card's change). */
function foldedDiffHtml(beforeText, afterText, { file }) {
  const ops = lineDiff(displayLines(beforeText), displayLines(afterText));
  const out = ops.filter((o) => o.t === "-").length;
  const came = ops.filter((o) => o.t === "+").length;
  return html`<details class="wf-fold"><summary>${icon("chev-r", { size: "sm" })}<b>Its lines in the file</b><span>${out} out, ${came} in</span></summary><div class="wf-fold__b">${diffHtmlOf(beforeText, afterText, { file })}</div></details>`;
}
const spendsNothing = (entry) => !(Array.isArray(entry?.models) && entry.models.length > 0);

/** Issue #1193: a resident's entry and the fleet chat's switch, through one service (resident-plans.mjs). */
const residentEntryActions = RESIDENT_ENTRY_ACTIONS.map((name) => ({
  name, kind: name, paid: RESIDENT_PAID_ACTIONS.includes(name), ...(RESIDENT_PAID_ACTIONS.includes(name) ? { mayBeFree: true } : {}), bulk: false, needs: ["residentEntries"],
  async preview(body, ctx) {
    const params = Object.fromEntries(RESIDENT_ENTRY_FIELDS.map((key) => [key, body[key]]).filter(([, value]) => value !== undefined));
    const out = await ctx.a.residentEntries.preview(name, params, { surface: "console", role: ctx.session?.role, asked: ctx.asked ?? null, catalogNotes: (refs, resident = null) => catalogNotesOf(refs, ctx, [], [], resident), loginNotes: (written) => residentLoginLines(written, ctx), ...(name === "resident-delete" ? { questionsWaiting: (n) => residentQuestionsWaiting(ctx, n) } : {}) });
    if (!out.plan) return out;
    // Issue #1778: a login its project leaves out is refused where this change brings it, and said where it was so already.
    // The confirm is held to the projects as they were read here too, so one that is held to another login meanwhile is asked again.
    const written = name === "resident-delete" ? null : out.payload?.entry ?? null, asks = Object.keys(written?.logins ?? {}).length > 0 && typeof written.project === "string";
    if (asks) out.expect = [...out.expect, ...ctx.a.rm.writeInputs({ paths: [ctx.a.paths.projectsFile], fs: ctx.fs })];
    const held = written === null ? null : residentHoldLine(out.payload.name ?? body.name, written, ctx);
    if (held !== null) {
      const was = readResidentsBlock({ triggersPath: ctx.a.paths.triggersPath, fs: ctx.fs }).entries?.[out.payload.name ?? body.name];
      const brings = JSON.stringify([was?.logins, was?.project]) !== JSON.stringify([written.logins, written.project]);
      if (brings && !held.unread) return { refusal: `${held.line}. An always-on automation can only narrow what its project allows. Nothing was changed.`, status: 409 };
      if (brings || !held.unread) out.summary = [...out.summary, held.line];
    }
    // Its lines in the file, folded under its words (the WorkResidentEditCalm card's change); free where nothing it runs spends.
    const free = RESIDENT_PAID_ACTIONS.includes(name) && spendsNothing(out.payload?.entry);
    return { ...out, diff: foldedDiffHtml(out.beforeText, out.afterText, { file: "triggers.json (residents)" }), ...(free ? { free: true } : {}) };
  },
  apply(entry, ctx) {
    return ctx.a.residentEntries.apply(entry, { surface: "console", role: ctx.session?.role });
  },
}));

/**
 * Starters (issue #1193), one diff per file the Confirm writes. A person's Confirm; the fleet chat proposes built-in ones.
 */
const STARTER_FIELDS_OF = Object.freeze({ "starter-apply": STARTER_APPLY_FIELDS, "starter-undo": STARTER_UNDO_FIELDS, "starter-upgrade": STARTER_UPGRADE_FIELDS, "starter-rollback": STARTER_ROLLBACK_FIELDS });
/** Issue #1324: what an upgrade or a roll back may do more of, each on a line of its own above its diffs (the card's bar). */
export const STARTER_WIDER_TITLE = "What it may do more of";
const starterActions = STARTER_ACTIONS.map((name) => ({
  // Issue #1324: an apply and an upgrade can spend from their first start (a schedule, a desk), so their confirm is a paid
  // act's, as the WorkAutomations card draws both; an undo and a roll back add nothing that runs. An upgrade that only records
  // a version 1 ledger changes no file and no entry, so it is free (`mayBeFree`, the preview's `free`).
  name, kind: name, paid: name === "starter-apply" || name === "starter-upgrade", ...(name === "starter-upgrade" ? { mayBeFree: true } : {}), bulk: false,
  // Issue #1543: an Undo cancels what waits in line for the automations it removes, as one automation's Delete does.
  ...(name === "starter-undo" ? { movesTask: true, forgetsQuestions: true, needs: ["starters", "rm", "paths", "fleet"] } : { needs: ["starters"] }),
  async preview(body, ctx) {
    const fields = STARTER_FIELDS_OF[name];
    const params = Object.fromEntries(fields.map((key) => [key, body[key]]).filter(([, value]) => value !== undefined));
    const out = await ctx.a.starters.preview(name, params, { surface: "console", role: ctx.session?.role, asked: ctx.asked ?? null });
    if (!out.plan) return out;
    if (name === "starter-undo" && out.payload.removeTriggers.length > 0) {
      const got = await undoLineOf(ctx, JSON.parse(out.beforeText).triggers, out.payload.removeTriggers);
      if (!got.line) return got;
      out.summary = [...out.summary, ...got.lines];
      out.payload = { ...out.payload, line: got.line };
    }
    const { diffs, widenings, files, ...rest } = out;
    // A fragment, never a string the bar would escape: before #1324 these diffs were joined into a string and shown as markup.
    const wider = Array.isArray(widenings) && widenings.length > 0 ? html`<h4 class="wf-h4">${STARTER_WIDER_TITLE}</h4><ul class="confirm__list">${widenings.map((w) => html`<li>${w}</li>`)}</ul>` : null;
    // Issue #1359: each file an apply writes, in full, folded under its path (the card's), so every one can be read before the Confirm.
    const folds = (Array.isArray(files) ? files : []).map((f) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${f.path}</b><span>${(f.bytes / 1000).toFixed(1)} KB, new</span></summary><div class="wf-fold__b">${textHtml(f.text)}</div></details>`);
    return { ...rest, diff: raw([...(wider ? [wider] : []), ...diffs.map((d) => diffHtmlOf(d.before, d.after, { file: d.file })), ...folds]) };
  },
  async apply(entry, ctx) {
    const line = entry?.payload?.line ?? null;
    const moved = line === null ? null : await undoLineMoved(ctx, line);
    if (moved !== null) return { invalid: moved };
    const res = await ctx.a.starters.apply(entry, { surface: "console", role: ctx.session?.role });
    // A partial Undo removed the automations before it stopped, and a second Undo finds none to cancel for: so now.
    if (line === null || (res?.ok !== true && res?.partial !== true)) return res;
    const said = await cancelListed(ctx, line.cancels);
    if (res.ok === true) return { ...res, ...said };
    const counted = said.note ?? said.auditNote ?? null;
    return counted === null ? res : { ...res, invalid: `${res.invalid} It ${counted}.` };
  },
}));

/** Issue #1683: what each change of a pool is called on its button, and once it is made. */
const POOL_CONFIRMS = Object.freeze({ new: (p) => `Make ${p.title}`, change: (p) => `Change ${p.title}`, delete: (p) => `Delete ${p.title}`, share: (p) => `Share it as ${p.title}`, use: () => "Save the choice", own: () => "Give it its own pool", restore: () => "Put them back" });
const POOL_DONE = Object.freeze({ new: (p) => `Made the pool ${p.title}`, change: (p) => `Changed the pool ${p.title}`, delete: (p) => `Deleted the pool ${p.title}`, share: (p) => `Shared as ${p.title}`, use: () => "Changed what it draws from", own: () => "It has a pool of its own", restore: () => "The pools are back as they were" });

/** The map is reviewed policy. Its only write surface is a person's confirmed console action. */
const modelRoleActions = [{
  name: "model-role-edit", kind: "model-role-edit", paid: false, bulk: false, needs: ["modelRoles"],
  async preview(body, ctx) {
    if (ctx.session?.role !== "operator") return { refusal: "Only a person in the operator console can edit model roles.", status: 403 };
    const params = { ...body, ...Object.fromEntries(MODEL_ROLE_EDIT_FIELDS.map(key => [key, body[key]]).filter(([, value]) => value !== undefined)) };
    const out = await ctx.a.modelRoles.preview(params, { surface: "console", role: ctx.session.role });
    if (!out.plan) return out;
    // Issue #1252: the role's model (and fallbacks) and its other candidates, judged against this host's ChatGPT sign-in.
    // A role of candidates lists its model first among them: each one is passed over, never refused.
    const listed = Array.isArray(params.candidates) && params.candidates.length > 0;
    const strings = (list) => (Array.isArray(list) ? list : []).filter((ref) => typeof ref === "string");
    // A role's own model (and fallbacks) joins every job's allowed list in its scope, so it stops each of them there.
    const notes = params.remove === true ? [] : catalogNotesOf([], ctx, listed ? strings([params.model, ...params.candidates]) : [], listed ? strings(params.fallbackModels) : strings([params.model, ...strings(params.fallbackModels)]));
    return { ...out, ...(notes.length > 0 ? { summary: [...(Array.isArray(out.summary) ? out.summary : []), ...notes] } : {}), diff: diffHtmlOf(out.beforeText, out.afterText, { file: "triggers.json (modelRoles)" }) };
  },
  apply(entry, ctx) {
    return ctx.a.modelRoles.apply(entry, { surface: "console", role: ctx.session?.role });
  },
}];

/** Issue #1683: the shared pools, written by a person's confirmed action alone. A model's own warnings stand under the change's words. */
const modelPoolActions = [{
  name: "model-pool-edit", kind: "model-pool-edit", paid: false, bulk: false, needs: ["modelPools"],
  async preview(body, ctx) {
    if (ctx.session?.role !== "operator") return { refusal: "Only a person in the operator console can change a model pool.", status: 403 };
    const params = Object.fromEntries(MODEL_POOL_EDIT_FIELDS.map(key => [key, body[key]]).filter(([, value]) => value !== undefined));
    const out = await ctx.a.modelPools.preview(params, { surface: "console", role: ctx.session.role });
    if (!out.plan) return out;
    const drawn = Array.isArray(params.candidates) ? params.candidates.filter((ref) => typeof ref === "string") : [];
    const notes = drawn.length > 0 ? catalogNotesOf([], ctx, drawn, []) : [];
    return { ...out, ...(notes.length > 0 ? { summary: [...out.summary, ...notes] } : {}), diff: foldedDiffHtml(out.beforeText, out.afterText, { file: "triggers.json (modelPools)" }) };
  },
  apply(entry, ctx) { return ctx.a.modelPools.apply(entry, { surface: "console", role: ctx.session?.role }); },
}];

/** Issue #1778: which agent runs a provider's models, written by a person's confirmed action alone. */
const modelAgentActions = [{
  name: "model-agent-edit", kind: "model-agent-edit", paid: false, bulk: false, needs: ["modelAgents"],
  async preview(body, ctx) {
    if (ctx.session?.role !== "operator") return { refusal: "Only a person in the operator console can choose what runs a model.", status: 403 };
    const params = Object.fromEntries(MODEL_AGENT_EDIT_FIELDS.map((key) => [key, body[key]]).filter(([, value]) => value !== undefined));
    const out = await ctx.a.modelAgents.preview(params, { surface: "console", role: ctx.session.role });
    return out.plan ? { ...out, diff: foldedDiffHtml(out.beforeText, out.afterText, { file: "triggers.json (modelAgents)" }) } : out;
  },
  apply(entry, ctx) { return ctx.a.modelAgents.apply(entry, { surface: "console", role: ctx.session?.role }); },
}];

/**
 * What a trigger's jobs get, changed by a person on its page (issue #800). Audited as `trigger-edit`, the same write by a
 * wider hand: a reader of the log groups by what changed, and the row's actor says who. Authority is the planner's, at the
 * preview and at the apply, and it reads the session's role alone. `ctx.a.triggerEnvironment` is wired by the console's own
 * `cli.mjs`: a tool's `ctx.a` does not carry it, so `needs` refuses there too, behind the policy's own refusal.
 */
const triggerEnvironmentActions = [{
  // Issue #1359: New automation, a person's (the WorkAutomationEdit card): the form's fields or pasted lines, through the add tool's
  // own planner and the file's loader, with what only a person sets on top. Audited as `trigger-add`, as the tool's add is.
  name: "automation-add", kind: "trigger-add", paid: false, bulk: false, needs: ["triggerEnvironment"],
  async preview(body, ctx) {
    const params = { ...(body.trigger !== undefined ? { trigger: body.trigger } : {}), ...(body.entry !== undefined ? { entry: body.entry } : {}) };
    const out = await ctx.a.triggerEnvironment.add.preview(params, { surface: "console", role: ctx.session?.role, name: ctx.session?.name });
    if (!out.plan) return out;
    // Each future run is paid: what one holds before it starts, as the add tool's preview says it.
    let reserve;
    try { reserve = ctx.a.rm.estimateReserve(out.plan.entry.run, reserveInputs(ctx)); } catch { reserve = { unknown: true }; }
    const held = `Each future run is paid. ${reserveText(reserve) ?? "The per-run reserve could not be estimated here."}`;
    return { ...out, summary: [out.summary[0], ...out.summary.slice(1, 3), held, ...out.summary.slice(3), ...runCatalogNotes(out.plan.entry.run, ctx)], diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }) };
  },
  apply(entry, ctx) {
    return ctx.a.triggerEnvironment.add.apply(entry, { surface: "console", role: ctx.session?.role });
  },
}, {
  // Paid where its job cap lets follow-ups start that none of its tasks got before (issue #1309), and free as any other edit.
  name: "trigger-environment-edit", kind: "trigger-edit", paid: true, mayBeFree: true, bulk: false, needs: ["triggerEnvironment"],
  async preview(body, ctx) {
    const params = Object.fromEntries(TRIGGER_ENVIRONMENT_EDIT_FIELDS.map((key) => [key, body[key]]).filter(([, value]) => value !== undefined));
    const out = await ctx.a.triggerEnvironment.preview(params, { surface: "console", role: ctx.session?.role, name: ctx.session?.name });
    if (!out.plan) return out;
    // Issue #1359 (the WorkAutomationEdit card): a model the change names that this host's ChatGPT sign-in does not offer is said,
    // a line and never a refusal, since bindings are per host (#1252): its main model, its lists and its pool's candidates.
    const refs = [...(typeof params.provider === "string" && typeof params.model === "string" ? [`${params.provider}/${params.model}`] : []), ...(Array.isArray(params.models) ? params.models : []), ...(Array.isArray(params.fallbackModels) ? params.fallbackModels : []), ...(Array.isArray(params.modelSelection?.candidates) ? params.modelSelection.candidates : []), ...sharedPoolModels(params, ctx)];
    const notes = catalogNotesOf(refs, ctx);
    return withFollowUpCost({ ...out, ...(notes.length === 0 ? {} : { summary: [...out.summary, ...notes] }), diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }) }, ctx);
  },
  apply(entry, ctx) {
    if (!followUpCostHolds(entry?.payload?.cost, ctx)) return { invalid: FOLLOW_UP_COST_MOVED };
    return ctx.a.triggerEnvironment.apply(entry, { surface: "console", role: ctx.session?.role });
  },
}];

/**
 * Issue #834: a merge grant's two modes (merge-grant-mode.mjs). Turning shadow off is a person's at the console; back to shadow is a tool's too
 * (issue #1315), and `surface` and `role` say which of the two asks, for that module to judge.
 */
const mergeWho = (ctx) => ({ surface: ctx.surface === "tool" ? "tool" : "console", role: ctx.session?.role });
const mergeGrantModeActions = ["merge-grant-on", "merge-grant-shadow"].map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["mergeGrantMode"],
  async preview(body, ctx) {
    const out = await ctx.a.mergeGrantMode.preview(name, { index: index(body, "index"), ...(body?.pageDigest !== undefined && { pageDigest: str(body, "pageDigest", { max: 64 }) }), ...(name === "merge-grant-shadow" && body?.grantDigest !== undefined && { grantDigest: str(body, "grantDigest", { max: 64 }) }), ...(body?.class !== undefined && { class: str(body, "class", { max: 16 }) }) }, mergeWho(ctx));
    return out.beforeText !== undefined ? { ...out, diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }) } : out;
  },
  apply(entry, ctx) {
    return ctx.a.mergeGrantMode.apply(name, entry, mergeWho(ctx));
  },
}));
/** Epic #1327: one folder more a merge grant leaves to a person (merge-person.mjs), a person's at the console. */
const mergePersonAction = {
  name: "merge-grant-person", kind: "merge-grant-person", paid: false, bulk: false, needs: ["mergePerson"],
  async preview(body, ctx) {
    const out = await ctx.a.mergePerson.preview({ index: index(body, "index"), pageDigest: str(body, "pageDigest", { required: true, max: 64 }), folder: str(body, "folder", { required: true, max: 200 }) }, mergeWho(ctx));
    return out.beforeText !== undefined ? { ...out, diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }) } : out;
  },
  apply(entry, ctx) { return ctx.a.mergePerson.apply(entry, mergeWho(ctx)); },
};
/** Issue #1315: one path more on this deployment's own floor (merge-floor.mjs), a person's at the console. */
const mergeFloorAction = {
  name: "merge-floor-add", kind: "merge-floor-add", paid: false, bulk: false, needs: ["mergeFloor"],
  async preview(body, ctx) {
    const out = await ctx.a.mergeFloor.preview("merge-floor-add", { path: str(body, "path", { required: true, max: 200 }).trim() }, mergeWho(ctx));
    return out.beforeText !== undefined ? { ...out, diff: diffHtmlOf(out.beforeText, out.afterText, { file: out.target }) } : out;
  },
  apply(entry, ctx) { return ctx.a.mergeFloor.apply("merge-floor-add", entry, mergeWho(ctx)); },
};

const sandboxActions = ["prepare", "pin", "end", "host-set"].map((operation) => ({
  name: `sandbox-${operation}`, kind: `sandbox-${operation}`, paid: false, bulk: false, needs: ["sandboxes"],
  async preview(body, ctx) {
    const host = str(body, "host", { required: true, max: 64 });
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(host)) throw new BadRequest("host must be a worker name");
    const params = operation === "prepare" ? { host, repo: str(body, "repo", { required: true, max: 200 }), index: index(body, "index"), ref: str(body, "ref", { required: true, max: 200 }), pin: body.pin === undefined ? false : typeof body.pin === "boolean" ? body.pin : (() => { throw new BadRequest("pin must be true or false"); })() }
      : operation === "host-set" ? { host, target: str(body, "target", { max: 256 }) ?? "", deployment: str(body, "deployment", { required: true, max: 4096 }), nodePath: str(body, "nodePath", { required: true, max: 4096 }), cliPath: str(body, "cliPath", { required: true, max: 4096 }), shell: str(body, "shell", { max: 16 }) ?? "posix" }
      : { host, id: jobIdOf(body, "id"), ...(operation === "end" ? { nonce: str(body, "nonce", { required: true, max: 128 }), containerId: str(body, "containerId", { required: true, max: 128 }) } : {}) };
    const out = await ctx.a.sandboxes.preview(this.name, params);
    if (out.beforeText !== undefined) return { ...out, diff: diffHtmlOf(out.beforeText, out.afterText, { file: "sandbox-hosts.json" }) };
    return out;
  },
  apply(entry, ctx) { return ctx.a.sandboxes.apply(this.name, entry, ctx.session.name); },
}));

/**
 * Remembered browsers (issue #849): removing one, and signing everyone out. Both read the server's own device store, session store, hub and tickets
 * (`ctx.deps`), since what they end lives in this console process; neither writes the tokens file, so signing everyone out needs no setup grant. The
 * preview reads the store again at the confirm (`apply`), which acts on what is there then: a browser removed meanwhile is simply gone.
 */
const deviceActions = [{
  name: "device-remove", kind: "device-remove", paid: false, bulk: false, needs: [],
  preview(body, ctx) {
    const id = str(body, "id", { required: true, max: 12 });
    if (!/^[0-9a-f]{12}$/.test(id)) throw new BadRequest("id must be a remembered browser's 12-character id");
    const devices = ctx.deps.devices;
    if (!devices) return { refusal: "this console holds no remembered-device store", status: 503 };
    const listed = devices.list();
    if (listed.problem) return { refusal: `the remembered browsers cannot be read (${listed.problem}); an operator should run pi-dispatch doctor`, status: 503 };
    const d = listed.devices.find((x) => x.id === id && x.ended === undefined);
    if (!d) return { refusal: "no browser with that id is remembered now; look again", status: 409 };
    return { summary: [`Stop remembering ${d.label} for ${d.name}`, `${d.name} (${d.role}) remembered it on ${d.createdAt.slice(0, 10)}, and it was last used on ${d.lastUsedAt.slice(0, 10)}.`, "It signs out at its next request, and signs in again with a token or a link."], payload: { id, name: d.name, label: d.label }, target: id };
  },
  apply(entry, ctx) {
    const devices = ctx.deps.devices;
    const listed = devices?.list();
    if (!listed || listed.problem) return { invalid: "the remembered browsers cannot be read now, so nothing was removed; an operator should run pi-dispatch doctor" };
    const d = listed.devices.find((x) => x.id === entry.payload.id && x.ended === undefined);
    if (!d) return { invalid: "that browser is no longer remembered, so there was nothing to remove" };
    const done = devices.end(d.hash, "removed");
    if (done.unerased) return { invalid: `that browser could not be forgotten (${done.problem}); ${done.held === false ? "this console could not hold the refusal either, so remove it with pi-dispatch-console device revoke" : "this console refuses it until it stops"}; an operator should run pi-dispatch doctor`, partial: true };
    return { ok: true };
  },
}, {
  name: "sessions-end-all", kind: "sessions-end-all", paid: false, bulk: false, needs: [],
  preview(body, ctx) {
    const devices = ctx.deps.devices;
    const listed = devices ? devices.list() : { devices: [], unreadable: 0 };
    // Refused before anything is touched: an end-all that could not reach the remembered browsers would sign out everyone but them.
    if (listed.problem) return { refusal: `the remembered browsers cannot be read (${listed.problem}), so nobody was signed out; an operator should run pi-dispatch doctor`, status: 503 };
    const live = listed.devices.filter((d) => d.ended === undefined).length;
    const open = typeof ctx.deps.sessions?.size === "function" ? ctx.deps.sessions.size() : 0;
    // Said before the confirm: a record that cannot be read cannot be ended here, only refused in memory, so the host's command is the way to end it for good.
    const unread = listed.unreadable > 0 ? [`${plural(listed.unreadable, "remembered browser")} cannot be read now (${listed.unreadableIds.join(", ")}): this console can refuse only those it holds a session for, and only while it runs; pi-dispatch-console sessions end-all on the machine ends ${listed.unreadable === 1 ? "it" : "them"} for good.`] : [];
    return { summary: ["Sign everyone out", `${plural(open, "session")} ${open === 1 ? "ends" : "end"} now, ${plural(live, "remembered browser")} ${live === 1 ? "is" : "are"} forgotten, and every sign-in link not opened yet stops working, viewer invitations included.`, ...unread, "Every token still works. You are signed out too: sign in again with your token, or run ./pi-dispatch console on the machine."], payload: {}, target: "everyone" };
  },
  apply(entry, ctx) {
    const { deps } = ctx;
    // The remembered browsers first, so a browser whose record cannot be ended is named before anything else changes; the rest still ends.
    const listed = deps.devices ? deps.devices.list() : { devices: [] };
    if (listed.problem) return { invalid: `the remembered browsers cannot be read (${listed.problem}), so nobody was signed out; an operator should run pi-dispatch doctor` };
    // The truer word where the tokens file already proves one (a revoked token is never told "your token still works").
    const file = deps.readTokens?.()?.file ?? null;
    const left = [];
    for (const d of listed.devices) {
      if (d.ended !== undefined) continue;
      const read = deps.devices.read(d.hash);
      const reason = (read.record && file ? bindingFailure(read.record, file) : null) ?? "all";
      if (deps.devices.end(d.hash, reason).unerased) left.push(d.id);
    }
    // A record that cannot be read is not in the listing. A session this process holds for one is refused in memory (`end` denies what it cannot write),
    // as a sign-out over one is; one with no session here is the host command's to end.
    const unreadable = new Set(listed.unreadableIds ?? []);
    let unheld = false;
    for (const hash of deps.sessions.heldDevices?.() ?? []) {
      if (deps.devices.read(hash).unjudged) {
        if (deps.devices.end(hash, "all").held === false) unheld = true;
        unreadable.add(deviceIdOf(hash));
      }
    }
    // A console wired without the links folder must not report links stopped that it never reached.
    const links = typeof ctx.a.loginCodes?.clear === "function" ? ctx.a.loginCodes.clear() : { removed: 0, left: 0, unreadable: true };
    // Each open tab is told the word its session ended with, the same one its next request would read (a revoked token's tab says revoked).
    for (const { id, reason } of deps.sessions.endAll(file)) {
      ctx.a.setup?.endSession?.(id);
      ctx.a.privateInputs?.endSession?.(id);
      deps.tickets?.endSession?.(id);
      deps.hub?.endSession(id, streamEndOf(reason) ?? "all");
    }
    const problems = [
      ...(left.length > 0 ? [`${plural(left.length, "remembered browser")} could not be forgotten (${left.join(", ")}); remove ${left.length === 1 ? "it" : "them"} with pi-dispatch-console device revoke once doctor passes`] : []),
      ...(unreadable.size > 0 ? [`${plural(unreadable.size, "remembered browser")} could not be read (${[...unreadable].join(", ")}); ${unheld ? "this console could not refuse them all in memory either" : "this console refuses those it held a session for while it runs"}, and pi-dispatch-console sessions end-all on the machine ends them for good`] : []),
      ...(links.unreadable ? ["the sign-in links folder could not be read, so a link not opened yet may still work; an operator should run pi-dispatch doctor"] : links.left > 0 ? [`${plural(links.left, "sign-in link")} could not be removed from the codes folder; an operator should run pi-dispatch doctor`] : []),
    ];
    if (problems.length > 0) return { invalid: `Everyone else was signed out, but ${problems.join(", and ")}`, partial: true };
    return { ok: true };
  },
}];

/**
 * Board writes use the same ticket and audit-before-write path as every other console change. Issue #1359: each says what it does
 * to the board in the WorkWatchCalm card's words, draws the blocks it puts there (an adoption's, a version's), and goes back the
 * way the board can: a change from version v is undone by going back to version v where the board still keeps it, and a freeze
 * by an unfreeze. The board kept no version 0, so the first change has no way back but Clear.
 */
/**
 * Why a board change was refused, in the words its preview says it with: at the preview from the board it read, and at the Confirm
 * from what the store's script answered (`mutateBoard`'s `reason` and the board it found), so a change that lost a race to another
 * writer says what the board is now, never a reason code.
 */
const BOARD_REFUSALS = Object.freeze({
  "board-frozen": "the board is frozen: no proposal can be adopted until a person unfreezes it. Nothing was changed",
  "board-proposal-missing": "the board proposal is not retained. Nothing was changed",
  "board-version-missing": "the board version is not retained. Nothing was changed",
});
export function boardRefusal(reason, { now = null, was = null } = {}) {
  if (reason === "board-conflict") return Number.isSafeInteger(now) ? `the board is at version ${now} now, and this preview was of version ${was}. Look at it again. Nothing was changed` : `the board changed since this preview of version ${was}. Look at it again. Nothing was changed`;
  return BOARD_REFUSALS[reason] ?? "the board change was refused. Nothing was changed";
}
const boardActions = ["freeze", "unfreeze", "clear", "revert", "adopt"].map((operation) => ({
  name: `board-${operation}`, kind: `board-${operation}`, paid: false, bulk: false, needs: ["watch"],
  async preview(body, ctx) {
    const ruleId = str(body, "rule", { required: true, max: 64 });
    if (!WATCH_RULE_ID_RE.test(ruleId)) throw new BadRequest("rule must be a watch identifier (letters, digits, _ or -)");
    const revertVersion = operation === "revert" ? index(body, "version") : null;
    const proposalId = operation === "adopt" ? str(body, "proposalId", { required: true, max: 128 }) : null;
    if (proposalId !== null && !WATCH_ID_RE.test(proposalId)) throw new BadRequest("proposalId must be a watch identifier (letters, digits, _ or -)");
    const expectedVersion = index(body, "expectedVersion");
    const board = await ctx.a.watch.readBoard(ruleId);
    if (board.version !== expectedVersion) return { refusal: boardRefusal("board-conflict", { now: board.version, was: expectedVersion }), status: 409 };
    const change = operation === "freeze" || operation === "unfreeze" ? { action: "freeze", frozen: operation === "freeze" } : operation === "revert" ? { action: "revert", version: revertVersion } : operation === "adopt" ? { action: "adopt", proposalId } : { action: "clear" };
    const proposal = operation === "adopt" ? (board.proposals ?? []).find((p) => p.id === proposalId) : null;
    if (operation === "adopt" && !proposal) return { refusal: boardRefusal("board-proposal-missing"), status: 404 };
    if (operation === "adopt" && board.frozen) return { refusal: boardRefusal("board-frozen"), status: 409 };
    const target = operation === "revert" ? (board.versions ?? []).find((v) => v.version === change.version) ?? null : null;
    if (operation === "revert" && target === null) return { refusal: boardRefusal("board-version-missing"), status: 404 };
    const v = expectedVersion;
    const blocks = (n) => `${n} ${n === 1 ? "block" : "blocks"}`;
    const these = (n) => (n === 1 ? "this one" : `these ${n}`);
    const now = (board.blocks ?? []).length;
    const moves = `The board goes from version ${v} to ${v + 1}`;
    const kept = (board.versions ?? []).some((x) => x.version === v);
    const keeps = kept ? [`Version ${v} is kept, as the last ${WATCH_BOARD_VERSIONS_KEPT} are, so you can go back to it`] : [];
    const audited = `Audited as board-${operation}, before it changes`;
    const of = typeof proposal?.runId === "string" ? (proposal.runId.length > 12 ? proposal.runId.slice(0, 8) : proposal.runId) : "a job";
    const summary = {
      adopt: () => [`Adopt the proposal of ${of} on ${ruleId}'s board`, `Replaces the ${blocks(now)} with ${these((proposal.blocks ?? []).length)}. ${moves}`, ...keeps, "Its values are the job's: they are data, and the next look at a finding reads them as data. Adopting runs nothing", audited],
      revert: () => [`Go back to version ${change.version} of ${ruleId}'s board`, `Replaces the ${blocks(now)} with version ${change.version}'s ${(target.blocks ?? []).length}. ${moves}`, ...keeps, audited],
      // A version keeps a board's blocks and not its proposals: going back brings the blocks a Clear took away, and no proposal.
      clear: () => [`Clear ${ruleId}'s board`, `Takes its ${blocks(now)} and ${(board.proposals ?? []).length} ${(board.proposals ?? []).length === 1 ? "proposal" : "proposals"} away. ${moves}`, `Clear leaves the older versions to go back to${(board.proposals ?? []).length > 0 ? ": going back brings the blocks back, never the proposals it takes away" : ""}`, audited],
      freeze: () => [`Freeze ${ruleId}'s board`, `No proposal can be adopted until a person unfreezes it; its blocks stay. ${moves}`, audited],
      unfreeze: () => [`Unfreeze ${ruleId}'s board`, `A proposal can be adopted again, each after its own preview. ${moves}`, audited],
    }[operation]();
    const back = operation === "freeze" ? { action: "board-unfreeze", body: { rule: ruleId, expectedVersion: v + 1 } } : operation === "unfreeze" ? { action: "board-freeze", body: { rule: ruleId, expectedVersion: v + 1 } } : kept ? { action: "board-revert", body: { rule: ruleId, expectedVersion: v + 1, version: v } } : null;
    const plan = {
      undo: operation === "freeze" ? "Unfreeze the board" : operation === "unfreeze" ? "Freeze the board again" : kept ? `Back to version ${v}` : "the board kept no version before this one to go back to; Clear takes its blocks away",
      inverse: back,
      confirm: { adopt: "Adopt this board", revert: `Back to version ${change.version}`, clear: "Clear the board", freeze: "Freeze the board", unfreeze: "Unfreeze the board" }[operation],
      done: { adopt: `Adopted the proposal on ${ruleId}'s board: version ${v + 1}`, revert: `${ruleId}'s board is version ${change.version}'s again, as version ${v + 1}`, clear: `Cleared ${ruleId}'s board: version ${v + 1}`, freeze: `Froze ${ruleId}'s board: version ${v + 1}`, unfreeze: `Unfroze ${ruleId}'s board: version ${v + 1}` }[operation],
    };
    // The blocks it puts on the board, drawn as the board draws them, every value escaped: an operator reads what they adopt.
    const drawn = operation === "adopt" ? proposal.blocks : operation === "revert" ? target.blocks : null;
    return { target: ruleId, payload: { ruleId, change, expectedVersion }, beforeDigest: sha256(JSON.stringify(board)), afterDigest: sha256(JSON.stringify({ change, blocks: proposal?.blocks ?? null })), summary, plan, ...(drawn && drawn.length ? { diff: boardBlocksHtml(drawn) } : {}) };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    const result = await ctx.a.watch.mutateBoard(p.ruleId, p.change, p.expectedVersion);
    return result?.ok ? { ok: true } : { invalid: boardRefusal(result?.reason, { now: result?.board?.version, was: p.expectedVersion }) };
  },
}));

/**
 * A person trying and adopting an extension version (issue #796, `DES-PACKAGE-UPDATES-PREPARED-NOT-APPLIED`). A canary is a Fire now with one more field, so it reuses that plan and that enqueue
 * whole, and with them its preview, its reserve and its checks at the confirm. Adopt and Undo write one desired row, which each host reconciles to. All three are the agent rule `person`.
 */
function packageOf(body) {
  const pkg = parsePackageCanary({ name: str(body, "name", { required: true, max: 214 }), version: str(body, "version", { required: true, max: 128 }) });
  if (!pkg) throw new BadRequest("name and version must be one package at one exact version");
  return pkg;
}
const stagedRow = (facts, name) => (facts?.packages ?? []).find((row) => row.name === name) ?? null;
const packageActions = [
  {
    name: "package-canary", kind: "package-canary", paid: true, bulk: false, needs: [...JOB_NEEDS, "updates"],
    async preview(body, ctx) {
      const at = index(body);
      const canary = packageOf(body);
      // The facts and the plan are asked at once (issue #961): one after the other, a Valkey that stopped answering
      // held this preview for the bound of each.
      const planning = Promise.resolve().then(async () => ctx.a.rm.planTriggerFire({ index: at, triggersPath: ctx.a.paths.triggersPath, url: ctx.a.paths.valkeyUrl, ...(await reserveInputsLive(ctx)), grantsEnv: ctx.a.grantsEnv ?? process.env, fs: ctx.fs, now: ctx.now, lookAlready: true }));
      planning.catch(() => {});
      const row = stagedRow(await ctx.a.updates.read(), canary.name);
      if (!row) return { refusal: `${canary.name} is not staged on this machine, so there is nothing for a candidate to replace. Nothing was queued.` };
      if (row.adapter) return { refusal: `${canary.name} is a reviewed subscription adapter, whose identity depends on its exact tree. It moves with a pi-dispatch release. Nothing was queued.` };
      if (row.version === canary.version) return { refusal: `${canary.version} is the version already staged, so a canary would try nothing new. Nothing was queued.` };
      const result = await planning;
      if (result.unreachable) return { refusal: "The deployment's queue could not be read, so the canary could not be previewed. Nothing was changed." };
      const got = planned(result);
      if (!got.plan) return got;
      const p = got.plan;
      if (p.schedule.data?.packages === false) return { refusal: "This trigger sets run.packages to false, so it has no staged copy for a candidate to replace. Choose a trigger that loads staged packages. Nothing was queued." };
      if (p.schedule.data?.excludeExtensions?.includes(canary.name)) return { refusal: `This trigger leaves ${canary.name} out in run.excludeExtensions, so a run of it would say nothing about the jobs this package goes into. Choose a trigger that loads it. Nothing was queued.` };
      if (p.schedule.data?.resume === true) return { refusal: "This trigger resumes its transcript, so its next run would continue the candidate's work, and a canary is for one job. Choose a trigger that does not resume. Nothing was queued." };
      return { target: `${canary.name}@${canary.version}`, payload: { plan: p, canary }, reserve: p.reserve, holds: holdsOf(p), beforeDigest: p.fileDigest,
        summary: [`Runs one paid job of ${p.name ?? `cron trigger ${p.schedulerId}`} with ${canary.name} ${canary.version} in place of ${row.version}, for that job only`, "No other job loads it, and nothing stays staged", "This is third-party code in a job that holds that trigger's credentials, and what it does to that trigger's own folder or repository stays done", "Its result reads completed or failed. A job that completed does not prove the extension is good: read the run", ...(alreadyLine(ctx, "a hand-fired run of this cron trigger", result.already, true) ? [alreadyLine(ctx, "a hand-fired run of this cron trigger", result.already, true)] : [])] };
    },
    async apply(entry, ctx) {
      const res = await ctx.a.rm.enqueueTriggerFire(entry.payload.plan, { triggersPath: ctx.a.paths.triggersPath, url: ctx.a.paths.valkeyUrl, ...reserveInputs(ctx), grantsEnv: ctx.a.grantsEnv ?? process.env, fs: ctx.fs, now: ctx.now, packageCanary: entry.payload.canary });
      return funnelResult(res, { jobId: res?.jobId ?? null, queue: res?.queue ?? null });
    },
  },
  {
    name: "package-adopt", kind: "package-adopt", paid: false, bulk: false, needs: ["updates"],
    async preview(body, ctx) {
      const pkg = packageOf(body);
      const checked = adoptable(await ctx.a.updates.read(), pkg);
      if (checked.refusal) return checked;
      const { row } = checked;
      const fleet = row.standings?.length ? "every machine" : "each machine";
      return { target: `${pkg.name}@${pkg.version}`, payload: { ...pkg, from: row.version },
        summary: [`Stages ${pkg.name} at exactly ${pkg.version} on ${fleet}, and pins that version in each machine's pi-packages.json`, `Jobs that start after this load it; running jobs keep ${row.version}`, "A machine that is offline adopts it when it returns, and the page shows it as pending until then", "Triggers that set run.packages to false are not affected", "Dependencies are resolved again on each machine, so a tree can differ from the one the canary ran. The page says when it does"] };
    },
    async apply(entry, ctx) {
      const { name, version, from } = entry.payload;
      if (await desiredUnread(ctx)) return { unreachable: true };
      const checked = adoptable(await ctx.a.updates.read(), { name, version });
      if (checked.unread) return { unreachable: true };
      if (checked.refusal) return { invalid: checked.refusal };
      const written = await writeDesired(ctx, { name, version, op: "adopt", from, by: ctx.session.name, at: ctx.now(), expectGeneration: checked.row.desired?.generation ?? 0 });
      return written.invalid ? written : { ok: true };
    },
  },
  {
    name: "package-undo", kind: "package-undo", paid: false, bulk: false, needs: ["updates"],
    async preview(body, ctx) {
      const name = str(body, "name", { required: true, max: 214 });
      const facts = await ctx.a.updates.read();
      if (updatesUnread(facts)) return { refusal: UPDATES_UNREAD_SENTENCE, status: 503 };
      const row = stagedRow(facts, name);
      const desired = row?.desired;
      if (desired?.op !== "adopt" || !desired.from) return { refusal: `There is no adoption of ${name} to undo. Nothing was changed.` };
      return { target: `${name}@${desired.from}`, payload: { name, version: desired.from, undoOf: desired.generation, from: desired.version },
        summary: [`Puts ${name} back as it was on each machine: ${desired.from}, with that machine's pi-packages.json restored`, "Jobs that start after this load it; running jobs keep what they have", "A machine that never took the adoption changes nothing"] };
    },
    async apply(entry, ctx) {
      const { name, version, undoOf, from } = entry.payload;
      const held = await desiredRowNow(ctx, name);
      if (held.unread) return { unreachable: true };
      if (held.row?.generation !== undoOf) return { invalid: PACKAGE_MOVED_SENTENCE };
      const written = await writeDesired(ctx, { name, version, op: "undo", undoOf, from, by: ctx.session.name, at: ctx.now(), expectGeneration: undoOf });
      return written.invalid ? written : { ok: true };
    },
  },
];

/** What Adopt and Undo say when the desired row is no longer the one their preview was shown: said only when a read, or the write's own compare, showed another one. */
export const PACKAGE_MOVED_SENTENCE = "Someone changed this package since the preview. Preview it again.";
/** What they say of a write Valkey refused or that never reached it. */
export const PACKAGE_NOT_TAKEN_SENTENCE = "Valkey did not take the request. Nothing was changed; preview it again.";
/** What their previews say when what Valkey holds about the packages could not be read. */
export const UPDATES_UNREAD_SENTENCE = "What Valkey holds about this package could not be read (is Valkey reachable?); nothing was changed";

/**
 * Whether the facts are missing what Valkey holds (issue #843): the desired rows (`desiredUnreadable`), or the hosts'
 * looks (`state: "unknown"`), which is where a package's newest version comes from. A package row is then drawn with no
 * desired row and no newest version, and a gate that read it as fact said "Someone changed this package", "There is no
 * adoption to undo" or "Run a canary first" of a Valkey that only did not answer. Adopt's gate (`adoptable`) also reads
 * `factsUnread` so (issue #961): a host's applied rows or a canary's published facts that were asked for and not
 * answered, reads only Adopt judges by. Undo reads the desired rows alone and depends on nothing else.
 */
const updatesUnread = (facts) => facts?.desiredUnreadable === true || facts?.state === "unknown";

/** The confirm's first look, where the console wires one: the desired rows alone, one command under one bound, so an outage is answered at once and not after every read the facts make. */
async function desiredUnread(ctx) {
  return typeof ctx.a.updates.readDesired === "function" && (await ctx.a.updates.readDesired()) === null;
}

/** `{ row }`, the package's desired row as Valkey holds it now (null for none), or `{ unread }`. From the desired rows alone where the console wires that read, else from the facts. */
async function desiredRowNow(ctx, name) {
  if (typeof ctx.a.updates.readDesired === "function") {
    const rows = await ctx.a.updates.readDesired();
    return rows === null ? { unread: true } : { row: rows.find((row) => row?.name === name) ?? null };
  }
  const facts = await ctx.a.updates.read();
  return updatesUnread(facts) ? { unread: true } : { row: stagedRow(facts, name)?.desired ?? null };
}

/**
 * The one write of Adopt and Undo: `{}` when the row was written, else `{ invalid }`. An error that says the script
 * reached a Valkey which then stopped answering (`valkeyMayStillRun`) is thrown on, so the confirm and the audit row say
 * the change may or may not have been made (issue #843): caught here, it was answered "Nothing was changed", and the row
 * landed when Valkey woke. Any other error was a refusal or was never sent, so nothing was changed.
 */
async function writeDesired(ctx, row) {
  let written;
  try {
    written = await ctx.a.updates.setDesired(row);
  } catch (e) {
    if (e?.valkeyMayStillRun === true) throw e;
    return { invalid: PACKAGE_NOT_TAKEN_SENTENCE };
  }
  return written === 0 ? { invalid: PACKAGE_MOVED_SENTENCE } : {};
}

/** Adopt's gate, asked at the preview and again at the confirm: a version a person has seen a canary finish. The run record says so, not the page. `{ unread }` when what it would judge by could not be read. */
function adoptable(facts, { name, version }) {
  // A confirm does not write after one of its own reads went unanswered (issue #961).
  if (updatesUnread(facts) || facts?.factsUnread === true) return { unread: true, refusal: UPDATES_UNREAD_SENTENCE, status: 503 };
  const row = stagedRow(facts, name);
  if (!row) return { refusal: `${name} is not staged on this machine. Nothing was changed.` };
  if (row.adapter) return { refusal: `${name} is a reviewed subscription adapter, whose identity depends on its exact tree. It moves with a pi-dispatch release. Nothing was changed.` };
  if (row.desired?.op === "adopt" && row.desired.version === version) return { refusal: `${name} ${version} is already adopted. Each machine's state is on the page. Nothing was changed.` };
  if (row.version === version) return { refusal: `${version} is the version already staged. Nothing was changed.` };
  // No completed canary among records that could not all be read is "not known", never "none ran" (issue #961).
  if (row.newest === version && row.canary?.state !== "completed" && facts?.recordsPartial === true) return { refusal: `Some recent runs could not be read, so whether a canary of ${name} ${version} completed is not known. Reload and try again. Nothing was changed.` };
  if (row.newest !== version || row.canary?.state !== "completed") return { refusal: `Run a canary of ${name} ${version} first: adopting needs one that completed, on a retained run. Nothing was changed.` };
  return { row };
}

/**
 * The configuration actions whose change is a write to VALKEY and to no file a fix could be proven by (issue #987): the
 * applied split's plan and its revert, the envelope, whose confirm records its digest in Valkey first, the switch that lets a council decide (#1241), and the goals (#1674). A fix's
 * accounting is about a file: its row is proven applied, repaired and undone by the changed file's own digest
 * (`trackConfiguration`'s `privateUndo`, the fix store's `repair`), which these do not have (their target is the split,
 * or their digest is the envelope's and not the file's), so a row staged for one could never be settled. And their own
 * answer can be "may or may not", which the tracking around it once replaced with "nothing was changed". They take no
 * `becauseRun`: it is refused by name with every other field they do not take. No page sends it for them.
 */
const VALKEY_CONFIG_ACTIONS = Object.freeze(["envelope-set", "priorities-set", "allocation-revert", "part-mark", ...COUNCIL_DECIDE_ACTION_NAMES, ...GOAL_SET_ACTION_NAMES, ...GOALS_DRAFT_ACTION_NAMES]);
/** The configuration actions that can be made because of a refusal (`becauseRun`), whose fix is then tracked: every one that changes a file alone. The page script sends the field for these and no other. */
export const CONFIG_FIX_ACTIONS = Object.freeze(configActions.map((action) => action.name).filter((name) => !VALKEY_CONFIG_ACTIONS.includes(name)));
/** Every action the console can take, by name. The routes, the pages' forms and the tests all read this table. */
/** Issue #1416: the egress lists, with the file actions' funnel and the bounded snapshot read. */
const EGRESS_ACTIONS = makeEgressActions({ fileAction, writeProjects: writeProjectsOf, writeTriggers: writeTriggersOf, snapshotOf: (ctx) => snapshotOf(ctx, {}, 3000) });
// And the one press that opens the hosts a question asks to reach and answers it.
EGRESS_ACTIONS.push(makeEgressAnswer({ allow: EGRESS_ACTIONS[0], remove: EGRESS_ACTIONS.find((a) => a.name === "egress-remove"), fresh: jobActions.find((a) => a.name === "question-answer"), resumed: jobActions.find((a) => a.name === "parked-answer") }));
// Issue #1745: and the one that opens a site in place of a To do, for whom the person says.
const ANY_SITE = makeAnySite({ fileAction, writeProjects: writeProjectsOf, snapshotOf: (ctx) => snapshotOf(ctx, {}, 3000), text: str, BadRequest });
EGRESS_ACTIONS.push(makeTodoSite({ anySite: ANY_SITE, allow: EGRESS_ACTIONS[0], remove: EGRESS_ACTIONS.find((a) => a.name === "egress-remove"), report: jobActions.find((a) => a.name === "todo-report") }));
// Issue #1872: and the one that lets pi look again for every To do that met a site, once that is open.
EGRESS_ACTIONS.push(makeTodoLook({ site: EGRESS_ACTIONS.find((a) => a.name === "todo-site"), reserveOf: bulkReserve }));
// Issue #1876: and the switch of one project for every public site.
EGRESS_ACTIONS.push(ANY_SITE);
/** Issue #1323: outside tools, asked of every machine that runs. */
const INTEGRATION_ACTIONS = makeIntegrationActions({ snapshotOf: (ctx) => snapshotOf(ctx, {}, 3000) });
/** Issue #1362: one runtime setting on every machine that runs. */
const SETTING_EVERYWHERE = makeSettingEverywhere({ snapshotOf: (ctx) => snapshotOf(ctx, {}, 3000) });
/** Issue #1605: the logins, with the file actions' funnel. */
const LOGIN_ACTIONS = makeLoginActions({
  fileAction, writeProjects: writeProjectsOf, writeTriggers: writeTriggersOf,
  // The jobs in line a change of who pays reaches: an automation's as a delete finds them, a project's as the line names them.
  jobsOf: async (ctx, { index, project }) => {
    const read = await lineSnapshotOf(ctx);
    const waiting = read.snapshot?.waiting;
    if (!waiting || waiting.unreachable || waiting.truncated) return null;
    if (project !== undefined) return (waiting.rows ?? []).filter((row) => row?.project === project).map(lineJobName);
    const line = await deleteLineOf(ctx, index, null, read);
    return line.refusal ? null : line.mine.map(lineJobName);
  },
});
/**
 * Issue #1359 (row 11): work on other machines, with the reserve a paid preview judges and the machines' published schedule facts
 * (each `{ name, fpCron, tz }` from the fleet snapshot), which a copy's preview says its schedules agree with afterwards.
 */
const ELSEWHERE_ACTIONS = makeElsewhereActions({
  reserveInputsLive,
  hostsRead: async (ctx) => {
    const got = await snapshotOf(ctx, {}, 3000);
    return Array.isArray(got.snapshot?.hostBudgets) ? got.snapshot.hostBudgets.map((h) => ({ name: h?.name, fpCron: h?.fpCron, tz: h?.tz })) : [];
  },
});
export const ACTIONS = Object.freeze([...jobActions, ...makeSetupTalkActions({ undoLine: setupUndoLine }), ...JOIN_ACTIONS, ...changeActions({ planned, funnelResult, text: str }), ...fleetActions, ...RESIDENT_ACTIONS, ...PIN_ACTIONS, ...makePassActions({ snapshotOf }), ...DONE_TELL_ACTIONS, ...TASK_START_ACTIONS, ...makeOtherModelActions({ jobIdOf, text: str, funnelResult, reserveInputsLive }), ...makeStartElsewhereActions({ jobIdOf, text: str, planned, funnelResult, reserveInputsLive, holdsOf, authority: rerunAuthorityDigest }), ...POOL_CHECK_ACTIONS, ...DISPATCHER_ACTIONS, ...MERGE_GATE_ACTIONS, ...makeWeekActions({ text: str, BadRequest }), ...makeMainCheckActions({ reserveInputsLive }), ...ROADMAP_ACTIONS, ...LIST_ACTIONS, ...PROJECT_VIEW_ACTIONS, ...NEW_TASK_ACTIONS, ...makeSameTaskActions({ snapshotOf }), ...GOAL_ACTIONS, ...TASK_DRAFT_ACTIONS, ...FIX_DRAFT_ACTIONS, ...PARTS_DRAFT_ACTIONS, ...PLAN_DRAFT_ACTIONS, ...STEPS_DRAFT_ACTIONS, ...GOALS_DRAFT_ACTIONS, ...FOLDER_TASK_ACTIONS, ...configActions, ...boardActions, ...zeroTouchActions, ...sandboxActions, ...deviceActions, ...packageActions, ...modelRoleActions, ...modelPoolActions, ...modelAgentActions, ...residentEntryActions, ...starterActions, ...triggerEnvironmentActions, ...mergeGrantModeActions, mergePersonAction, mergeFloorAction, ...FILE_FORM_ACTIONS, ...FOLLOW_UP_ASK_ACTIONS, ...SETTLED_ACTIONS, ...DECISION_ACTIONS, ...PAUSE_ACTIONS, ...FAULT_ACTIONS, ...NOTIFY_ACTIONS, ...GRANT_ACTIONS, ...FINISH_ACTIONS, ...ANSWERER_ACTIONS, ...KNOWLEDGE_ACTIONS, ...SETUP_HTTP_ACTIONS, ...HOST_ACTIONS, ...MACHINE_ACTIONS, ...INTEGRATION_ACTIONS, SETTING_EVERYWHERE, ...DISK_ACTIONS, ...SPEND_ACTIONS, ...planFileActions({ fileAction }), ...FLEET_UPGRADE_ACTIONS, rerunAfterUpgrade({ rerun: () => actionNamed("rerun"), doneSince: supersededAmong, bulkReserve, reserveTail, max: BULK_MAX }), ...ELSEWHERE_ACTIONS, ...EGRESS_ACTIONS, ...LOGIN_ACTIONS, ...HOST_SETTING_ACTIONS, ...HOST_SECRET_ACTIONS, ...HOST_AUTH_ACTIONS, ...HOST_MCP_ACTIONS, ...HOST_AGENT_ACTIONS, ...GITHUB_APP_ACTIONS, ...PROJECT_BUNDLE_ACTIONS, ...CONSOLE_RESTART_ACTIONS].map(withRules));

/**
 * Issue #1192: the actions a kept page's button may ask the console to preview, every one but a setup action, whose
 * preview starts a provider's sign-in. The browser script drops a message naming any other, and the preview refuses
 * one again (`PAGE_ASK_SETUP_REFUSAL`) whatever a script sends.
 */
// Issue #834: a merge grant's mode switch is asked from the trigger's own page alone, never from a page a job wrote.
// Issue #1193: nor a resident's add, change or delete, or switching the fleet chat on, so a resident's own page can never
// widen itself; those come from a person's form or a fleet chat card. Nor a starter's apply or undo.
// Issue #1228: resuming merging is a person's own decision too, never one a page puts in front of them.
// Issue #1254: drive resumed is a person's decision about runs that start with no label, as resuming the merge gate is
// about merges: a page a job wrote never puts it in front of a person. Drive's real starts on is not: residents and jobs
// switch it themselves under the shadow bar (the owner's decision, 8 Dec), so a page may ask a person for it too.
// Issue #1293: nor a host operation (a doctor run, a restart, the proxy's start): a page a job wrote never asks a host for one.
// Issue #1293 (PR 4): nor a host's settings, nor this console's restart.
// Issue #1293 (PR 5): nor a host's secret, nor a project's bundle: a page a job wrote never asks for a credential's write.
// Issue #1293 (PR 7): nor a triggers-file form or the Re-base: a page a job wrote never widens what jobs may do.
// Issue #1309: nor a project's follow-ups, which start paid runs by themselves, nor one more try on a task or its stop.
// Issue #1293 (PR 6): nor a leftover's removal or an import (both host operations, above), nor resuming the deployment's
// Valkey while this console names another: which Valkey starts spending is a person's decision, never a page's.
// Issue #1293 (PR 6b): nor a subscription's sign-in, sign-out, usage read or trial: a page a job wrote never puts a
// provider's sign-in in front of a person, nor stops or lets through the jobs a connection pays for.
// Issue #1265: nor any step of the GitHub App's setup: a page a job wrote never creates an App or writes its key.
// Issue #1358: nor a new task: what starts a paid run is a person's own words and choice, never a page's. Nor one of a folder's, or
// the Apply that writes in a person's own folder.
// Issue #1698: nor words of its own on an issue that is there, which start what a person's comment starts.
// Issue #1568: nor an answer taken off a task, nor what the task is done by: a page a job wrote never asks to be allowed to ask again,
// nor to be judged by less.
// Issue #1674: nor anything of a goal: its day is what a job's own work is measured against. Nor a roadmap's settings, whose switches
// let the flow fill Now and drop an item by itself: a page a job wrote never asks for more of its own say.
// Issue #1242: nor a project's council: a page a job wrote never asks who judges that job's own requests, or for which of them.
// Issue #1317: nor anything a person does with what a project knows: a page a job wrote never puts its own words up for adoption.
// Issue #1416: nor a host allowed, blocked or taken off a list: a page a job wrote never asks for its own way out.
// Issue #1605: nor a login added, chosen or taken away, the list of next logins or a plan's credit: a page a job wrote never asks who pays.
// Issue #1573: nor an answer to what a project's goal waits for, which binds every later job of it.
// Issue #1314: nor a sentence for an automation's instructions, a draft of one or what drafts are made with: `run.instructions` is a
// person's text, and no page a job wrote brings its own words to that preview.
// Issue #1580: nor a fault's try, nor its jobs let go on: each starts paid runs.
// Issue #1717: nor whether a person is told of a failure or of what waits for them.
// Issue #1361: nor what Spend changes, a counter raised among them: a page a job wrote never moves what holds that job's money back.
// Issue #1581: nor a paid test of main, nor the merges that wait for it let go on.
// Issue #1329: nor that a page may be given a project's numbers.
// Issue #1668: nor what a project's parts are, nor that one of them works.
// Issue #1683: nor a change of a shared pool, which moves the models of every automation that draws from it.
// Issue #1674: nor a look at the goals by pi, an answer to what it proposed, or what it may do alone.
// Issue #1736: nor what an agent's session may do with a person's requests, nor its end.
// A dispatcher's switch, its marks and its proposals (issue #1268) are a person's judgment of what a model asked for, so no page a job wrote may ask for one.
export const PAGE_UNASKABLE = Object.freeze([...GRANT_ACTION_NAMES, ANY_SITE_ACTION, "model-pool-edit", "model-agent-edit", "dispatcher-start-mark", "dispatcher-start-on", "dispatcher-start-off", "dispatcher-starts-stop", "dispatcher-starts-resume", "dispatcher-proposal-dismiss", "task-create", TASK_ADD_ACTION, TASK_START_ACTION, START_ELSEWHERE_ACTION, OTHER_MODEL_ACTION, "plan-create", "plan-close", "plan-task-again", "task-draft", "task-draft-stop", ...FIX_DRAFT_ACTIONS.map((a) => a.name), "zero-touch-instruction", "zero-touch-settings", ...FOLDER_TASK_ACTIONS.map((a) => a.name), "merge-gate-resume", "main-test", "main-let-go", "merge-floor-add", "project-merge-shadow", "project-custom-views", "project-task-kinds", ...PART_ACTION_NAMES, ...PARTS_DRAFT_ACTION_NAMES, ...PLAN_DRAFT_ACTION_NAMES, ...STEPS_DRAFT_ACTION_NAMES, ...GOALS_DRAFT_ACTION_NAMES, "learned-later", ...CHANGE_ACTION_NAMES, "roadmap-drive-resume", "fleet-resume-deployment", ...HOST_ACTION_NAMES, ...MACHINE_ACTION_NAMES, ...DISK_ACTION_NAMES, ...SPEND_ACTION_NAMES, ...FLEET_UPGRADE_ACTION_NAMES, ...ELSEWHERE_ACTION_NAMES, ...EGRESS_ACTION_NAMES, ...INTEGRATION_ACTION_NAMES, "egress-answer", ...LOGIN_ACTION_NAMES, ...HOST_SETTING_ACTION_NAMES, SETTING_EVERYWHERE_ACTION, ...HOST_SECRET_ACTION_NAMES, ...HOST_AUTH_ACTION_NAMES, ...HOST_MCP_ACTION_NAMES, ...HOST_AGENT_ACTION_NAMES, ...GITHUB_APP_ACTION_NAMES, ...PROJECT_BUNDLE_ACTION_NAMES, CONSOLE_RESTART_ACTION, ...FILE_FORM_ACTION_NAMES, ...COUNCIL_ACTION_NAMES, ...COUNCIL_DECIDE_ACTION_NAMES, PROJECT_FOLLOW_UPS_ACTION, PROJECT_FIX_DRAFTS_ACTION, ...GOAL_SET_ACTION_NAMES, "roadmap-settings", ...FOLLOW_UP_ASK_ACTION_NAMES, ...SETTLED_ACTION_NAMES, PASS_ACTION, DONE_TELL_ACTION, ...DECISION_ACTION_NAMES, ...PAUSE_ACTION_NAMES, ...FAULT_ACTION_NAMES, ...NOTIFY_ACTION_NAMES, ...FINISH_ACTION_NAMES, ...KNOWLEDGE_ACTION_NAMES, ...PROJECT_VIEW_UNASKABLE]);
export const PAGE_ASKABLE_ACTIONS = Object.freeze(ACTIONS.map((a) => a.name).filter((name) => !name.startsWith("setup-") && !name.startsWith("merge-grant-") && !RESIDENT_ENTRY_ACTIONS.includes(name) && !STARTER_ACTIONS.includes(name) && !PAGE_UNASKABLE.includes(name)));

/** The action named `name`, or null. */
export function actionNamed(name) {
  return ACTIONS.find((a) => a.name === name) ?? null;
}

// ---- the pipeline ------------------------------------------------------------------------------------------------------

/** What the actions see: the server's deps, the action deps, the session, the clock and the file system. */
function actionCtx(ctx) {
  const d = ctx.deps;
  // `lan` (issue #1265): whether the request came in on the console's local network listener (`arrivedOverLan`), for an
  // action that serves the person's browser an address of its own (the GitHub App's form).
  // `reserveInputs` (issue #1358): what a paid preview's reserve is judged against, for an action module of its own file, and the
  // same with the providers that bill nothing here.
  const actx = { deps: d, a: d.actionDeps ?? {}, session: ctx.session, now: d.now, fs: d.fs, config: d.config ?? {}, log: d.log, lan: typeof d.arrivedOverLan === "function" && d.arrivedOverLan(ctx.req) === true };
  return Object.assign(actx, { reserveInputs: () => reserveInputs(actx), reserveInputsLive: () => reserveInputsLive(actx) });
}

/** Whom this call answers for (issue #1736), for a planner: the person whose grant let the session, and nobody for a person's own. */
const forOf = (ctx) => (typeof ctx.requestFor === "string" ? { forPerson: ctx.requestFor } : {});

/** Who an answer is signed with, as its comment says it: the session's own name, or a session's with whom it is for. */
const whoOf = (ctx) => (typeof ctx.requestFor === "string" ? senderWords(ctx.session.name, ctx.requestFor) : ctx.session.name);

/** What a person's grant says of this session's call (issue #1736, `agent-requests.mjs`): `{ none: true }` on a console without it. */
async function requestOpened(ctx, action, body) {
  const service = ctx.deps.actionDeps?.agentRequests ?? null;
  return service === null || !Object.hasOwn(REQUEST_GRANT_OF_ACTION, action.name) ? { none: true } : service.judge(ctx.session, action.name, body);
}
/** The forge item a question's plan stands on, as its task's page is named, or null. */
const itemOfPlan = (plan) => refOfTarget(plan?.forge, plan?.target);

/**
 * The closed words an agent's failed write is recorded and answered with, where a person's row carries the sentence:
 * `action-refused` and `action-unconfirmed` (issue #961). They live beside `auditedWrite` (audited-write.mjs), whose
 * row for a write that threw takes them too (issue #965), and are named here for this table's readers.
 */
export { AGENT_REFUSED, AGENT_UNCONFIRMED };
/**
 * The closed word of the second `ok` row an agent's fleet pause or resume gets when it landed over a set of queues that
 * may be short (issue #964, `auditedWrite`'s `note`), where a person's row carries the sentence.
 */
export const AGENT_QUEUES_SHORT = "queues-may-be-short";

/**
 * The same row's word where the set is short for a cause that waiting does not end (issue #1035), by the class of
 * Valkey's error reply (`replyErrorClass`): a key of another type, or a permission. A closed word each, so a row says
 * which kind of thing has to be put right without a key's name or a client's words.
 */
export const AGENT_QUEUES_SHORT_LASTING = Object.freeze({ key: "queues-may-be-short-key", permission: "queues-may-be-short-permission" });

/** The agent's word for a switch that landed over a set that may be short: the lasting class's, else the plain one. */
export const agentShortWord = (result) => (typeof result?.queuesShortLasting === "string" && Object.hasOwn(AGENT_QUEUES_SHORT_LASTING, result.queuesShortLasting) ? AGENT_QUEUES_SHORT_LASTING[result.queuesShortLasting] : AGENT_QUEUES_SHORT);
export const agentFailure = (result) => (result?.partial === true ? AGENT_UNCONFIRMED : AGENT_REFUSED);

/**
 * The reason of the second `ok` row a write that landed with something still to say gets (issue #964, `auditedWrite`'s
 * `note`): today the kill switch over a set of queues that may be short. The sentence for a person, the closed word for
 * an agent; null for any other write.
 */
// Issue #1293 (PR 6b): `auditNote`, what a write that landed must say in its audit row alone (a seal key pin it changed).
const auditNoteOf = (result, role) => (result?.queuesMayBeShort === true && typeof result.note === "string" && result.note !== "" ? (role === "agent" ? agentShortWord(result) : result.note) : typeof result?.auditNote === "string" && result.auditNote !== "" ? result.auditNote : null);

/** A funnel result's failure for its audit row: the refusal, a fixed word for Valkey, or null when it landed. */
function failureOf(result) {
  if (result === null || typeof result !== "object") return "the write was refused";
  if (typeof result.invalid === "string") return result.invalid;
  if (result.unreachable) return "Valkey could not be reached";
  return null;
}

/** The console's clock, or the wall clock for a caller that wired none. */
const clockOf = (deps) => (typeof deps.now === "function" ? deps.now() : Date.now());

/**
 * A refusal answer: the planner, ticket store or funnel's sentence, with machine indexes translated to the
 * console's human row numbers, and the slot's bar (`refusalHtml`), which adds "Nothing was changed." in its
 * own markup when the sentence does not say so already, and never for a `partial` one (a write that may have done part
 * of its work). `state` names the bar's state when the status alone cannot; `sentenceHtml` is the bar's own markup of
 * the same words, for a sentence that names code (an action, a field).
 */
function refuse(ctx, where, status, error, state = null, sentenceHtml = null, policyRefusal = false, extra = null) {
  if (ctx.session?.role === "agent" && !policyRefusal && ctx.requestOpened !== true) {
    error = `${ctx.agentAction ?? "action"} ${where} refused (${state ?? (status >= 500 ? "unavailable" : "invalid")}); an operator can inspect the deployment and preview it for the detailed diagnosis`;
    sentenceHtml = null;
    extra = null;
  }
  // Loader and tool diagnostics name machine indexes; the browser names the row its table displays.
  error = String(error).replace(/\b(pause window|scoped limit) at index (\d+)\b/g, (_m, what, n) => `${what} row ${Number(n) + 1}`).replace(/\b(trigger row \d+) \(index \d+\)/g, "$1");
  return ctx.json(status, { error, html: String(refusalHtml({ where, sentence: error, status, state, sentenceHtml })), ...(extra ?? {}) });
}

/**
 * The refusal for a body key the action does not take (issue #737), or null: `{ text, html }`, the answer's `error` and
 * the bar's markup of the same words, the action and every field it names as code (a sentence opening with the action's
 * name would otherwise read "Setting-set takes ...", capitalised as a word). Named when it is a plain identifier,
 * otherwise "a field it was sent" (`fieldNamed`), and never its value; the list it does take is always said, so the
 * sentence names the fix.
 */
function unknownFieldRefusal(action, body) {
  const sent = Object.keys(body ?? {}).find((k) => body[k] !== undefined && !action.fields.includes(k));
  if (sent === undefined) return null;
  const named = fieldNamed(sent);
  const code = (s) => html`<span class="code">${s}</span>`;
  const namedHtml = named === UNNAMED_FIELD ? named : code(named);
  if (action.fields.length === 0) return { text: `${action.name} takes no fields; it refuses ${named}, so nothing was changed`, html: html`${code(action.name)} takes no fields; it refuses ${namedHtml}, so nothing was changed.` };
  return {
    text: `${action.name} takes ${action.fields.join(", ")} only; ${named} is not one of them, so nothing was changed`,
    html: html`${code(action.name)} takes ${action.fields.map((f, i) => html`${i > 0 ? ", " : null}${code(f)}`)} only; ${namedHtml} is not one of them, so nothing was changed.`,
  };
}

/**
 * An inverse write as the Undo form will send it, or a throw: one that names an action the table does not have, or
 * carries a key that action does not take, is a programming error, so an Undo button can never preview a refusal of
 * its own. Null (no inverse) passes.
 */
function checkInverse(action, inverse) {
  if (inverse === null) return;
  const target = actionNamed(inverse.action);
  if (!target) throw new Error(`the ${action.name} inverse names no action (${inverse.action})`);
  const extra = Object.keys(inverse.body ?? {}).find((k) => !target.fields.includes(k));
  if (extra !== undefined) throw new Error(`the ${action.name} inverse sends ${target.name} a field it does not take (${extra})`);
}

/** A rule's `undo` answer as the two places say it: one sentence twice, or `{ bar, after }`; `elsewhere` where it is an act on another page, and not this banner's (issue #1358). */
const undoSaid = (undo) => (undo !== null && typeof undo === "object" ? { bar: String(undo.bar), after: String(undo.after), elsewhere: undo.elsewhere === true } : { bar: String(undo), after: String(undo), elsewhere: false });

/**
 * What the banner after the write will say, decided now, where the file as it was is known: the title (the summary's
 * first line), the Undo sentence for the bar (`undo`) and for the banner (`undoAfter`, which never points at the
 * preview), the inverse write, whether the bar draws the Undo as an act (`undoable`: an inverse now, or one the confirm
 * decides, `atConfirm`), whether the act is destructive, and what the banner says happened (`done`; a bulk act's is
 * asked at the confirm instead, `WRITE_RULES`). A bad inverse throws (`checkInverse`): the preview then fails loudly
 * with the console's log line.
 */
export function metaOf(action, out, body) {
  const summary = Array.isArray(out.summary) ? out.summary : [];
  const inverse = action.inverse(out, body) ?? null;
  checkInverse(action, inverse);
  const said = undoSaid(action.undo(out, body));
  // Issue #1293: a preview may say its own act is destructive (`out.danger`, a host restart now), never the other way. Issue #1416: one that
  // opens a host and starts a paid run (`redOverPaid`) is as red as the same opening alone; its money stands in its line and its button.
  return { title: String(summary[0] ?? action.name), undo: said.bar, undoAfter: said.after, inverse, undoElsewhere: said.elsewhere, undoable: inverse !== null || said.elsewhere || (action.atConfirm === true && out.free !== true), danger: Boolean(action.danger) || (out.danger === true && (action.redOverPaid === true || !previewPaid(action, out))), done: action.bulk ? null : String(action.done(out, body)), open: out.open ?? null, lines: action.bannerLines === null ? null : action.bannerLines(out).map(String) };
}

/**
 * Issue #1364: an action planned as its own preview plans it, for a card of the Assistant's: the same planner, on the same
 * services and in the person's own name and role, with no ticket and nothing written. `{ out }`, or `{ refusal }` in the words
 * the preview would refuse with (a change that changes nothing among them). What a preview would hold until its confirm is let go.
 */
/** The words of what a planner answered (issue #1706, `askOf`), with the action's own button, its way back and whether it widens. */
export function plannedAsk(action, out, body, { label = String(action.confirmLabel?.(out, body) ?? "Confirm"), meta = metaOf(action, out, body), paid = previewPaid(action, out), subject = null } = {}) {
  return askOf(action.name, { out, body, label, undo: meta.undo, undoable: meta.undoable, widens: out.widens === true || (out.plan?.widenings?.length ?? 0) > 0, paid, subject });
}

/** How long a preview waits to know which task it is about, and its title: words of it, and never a reason to wait. */
const SUBJECT_READ_MS = 800;
const SUBJECT_FORGES = Object.freeze(["github", "gitlab", "forgejo", "azure"]);
/** An act on a run that its planner knows by its id alone: the task is looked up among what runs now. */
const ON_A_RUN = new Set(["cancel-active", "steer"]);

/**
 * The task a preview is about, `{ ref, text }` (issue #1706): its short reference, and its title where the console keeps
 * one. From the planner's own `on` (a job's target), else the first task its title names, else for an act on a run what
 * runs now. Null where there is none, and null on any read that fails or takes too long: the question then says "this
 * job". The title is a stranger's text, so it is read for an operator's own bar alone, never for an agent or its answer.
 */
async function subjectOf(ctx, action, out) {
  if (agentActs(ctx)) return null;
  const within = (read) => { let timer; return Promise.race([Promise.resolve().then(read).catch(() => null), new Promise((done) => { timer = setTimeout(done, SUBJECT_READ_MS, null); timer.unref?.(); })]).finally(() => clearTimeout(timer)); };
  let on = typeof out.on === "string" ? out.on : /(?:\b[a-z]+:)?[\w.-]+(?:\/[\w.-]+)+[#!]\d+/.exec(String(out.summary?.[0] ?? ""))?.[0] ?? null;
  if (on === null && ON_A_RUN.has(action.name) && typeof ctx.a.fleet?.snapshot === "function") {
    const id = out.payload?.jobId ?? out.payload?.plan?.jobId ?? out.target;
    on = ((await within(() => ctx.a.fleet.snapshot()))?.active ?? []).find((row) => row?.jobId === id)?.target ?? null;
  }
  if (typeof on !== "string" || !/[#!]\d+$/.test(on)) return null;
  const items = (/^[a-z]+:/.test(on) ? [on] : SUBJECT_FORGES.map((forge) => `${forge}:${on}`)).map((item) => item.toLowerCase());
  const titles = typeof ctx.a.fleet?.workTitles === "function" ? (await within(() => ctx.a.fleet.workTitles(items)))?.titles ?? {} : {};
  const found = items.filter((item) => Object.hasOwn(titles, item) && typeof titles[item] === "string" && titles[item] !== "");
  return { ref: refOf(on), text: found.length === 1 ? titles[found[0]] : null };
}

export async function planForCard(deps, name, body, session, asked = null) {
  const action = actionNamed(name);
  if (!action) return { refusal: "this change has no action of the console's" };
  const { arrivedOverLan: _lan, ...rest } = deps;
  const actx = Object.assign(actionCtx({ deps: rest, session }), { asked });
  const missing = (action.needs ?? []).filter((k) => actx.a[k] === null || actx.a[k] === undefined);
  if (missing.length > 0) return { refusal: `this console was started without what the ${name} action needs (${missing.join(", ")})` };
  if (!plainBody(body)) return { refusal: "the change is nested too deep or holds too much" };
  const unknown = unknownFieldRefusal(action, body);
  if (unknown !== null) return { refusal: unknown.text };
  try {
    const out = await action.preview(body, actx);
    out?.onDiscard?.();
    if (out?.refusal) return { refusal: String(out.refusal) };
    if (out?.unchanged) return { refusal: `${String(out.unchanged)}, so there is nothing to confirm` };
    return { out };
  } catch (e) {
    if (e instanceof BadRequest) return { refusal: e.message };
    rest.log?.(`console: the ${name} card could not be planned (${codeOf(e)})`);
    if (e?.valkeyNotSent === true || e?.valkeyMayStillRun === true) return { refusal: VALKEY_UNREACHABLE };
    return { refusal: "the change could not be worked out here, so no card was made; the console's log has the reason" };
  }
}

/**
 * `POST /api/act/<name>/preview`: plan the change, issue the ticket, answer the escaped preview. Writes nothing, and is
 * not audited (only a confirm changes anything). In order: the action's dependencies, the body's shape, the body's
 * keys against the action's `fields`, then the action's own preview. Every answer carries `html`, the bar the slot shows.
 */
export async function previewAction(ctx, action) {
  const { deps, session } = ctx;
  ctx.agentAction = action.name;
  // Issue #1736: whether a person's grant opens this one call for a session. None leaves every refusal below as it was; its own say why.
  const opened = session.role === "agent" ? await requestOpened(ctx, action, ctx.body ?? {}) : { none: true };
  if (opened.refusal) return refuse(ctx, "preview", opened.status, opened.refusal, null, null, true);
  ctx.requestOpened = opened.evidence !== undefined;
  if (!ctx.requestOpened && session.role === "agent" && (PERSON_MODES.includes(action.agent.mode) || action.agent.mode === "confirm" && !["setting-set", "limit-add", "limit-edit", "trigger-edit", "rerun"].includes(action.name))) return refuse(ctx, "preview", 403, `${action.name} is ${action.agent.mode}: ${action.agent.reason}`, null, null, true);
  // Issue #1192: a kept page's button asked for this preview (`page-ask.mjs`): the page held to its rules, never an
  // agent's, never a setup action, and named in the bar and on the ticket, so the confirm's audit row says it.
  const asked = askedByOf(ctx.req?.headers?.[ASKED_BY_HEADER]);
  if (asked?.refusal) return refuse(ctx, "preview", 400, asked.refusal);
  if (asked !== null && session.role === "agent") return refuse(ctx, "preview", 403, PAGE_ASK_AGENT_REFUSAL, null, null, true);
  // Issue #1441: a card of the fleet chat opens what an agent may make or a person confirms, and nothing that is a person's alone,
  // whichever action it names. Before every list below, so that none of them lets one through.
  const chatAsks = typeof asked?.chat === "string";
  if (chatAsks && action.agent.mode === "person") return refuse(ctx, "preview", 403, CHAT_PERSON_REFUSAL);
  // Issue #1359 (the owner's decision 2): the fleet chat's new automation is a draft in New automation's form, saved there by a person.
  if (chatAsks && action.name === CHAT_FILL_ACTION) return refuse(ctx, "preview", 403, CHAT_FILL_REFUSAL);
  if (asked !== null && (action.name.startsWith("setup-") || action.private === true)) return refuse(ctx, "preview", 403, PAGE_ASK_SETUP_REFUSAL);
  // Issues #834 and #1228: a merge grant's mode and resuming merging are asked from the console's own pages alone.
  // What no kept page may ask the chat's own card still may (issue #1441): the card is the console's, not a page a job wrote.
  if (asked !== null && !chatAsks && !PAGE_ASKABLE_ACTIONS.includes(action.name)) return refuse(ctx, "preview", 403, PAGE_ASK_NOT_THIS);
  // Issue #1191: a fleet chat card names its conversation, which must be the signed-in person's own, so no page can
  // stamp another's conversation on the confirm's audit row.
  if (typeof asked?.chat === "string") {
    const owned = await Promise.resolve().then(() => deps.chat?.conversation?.(session.name, asked.chat) ?? null).catch(() => null);
    if (owned === null) return refuse(ctx, "preview", 404, PAGE_ASK_CHAT_NOT_YOURS);
  }
  // Issue #1292: an answer card. A `chat-card` action asked by the fleet chat is asked from its card alone, with the very
  // body the card binds (`answerCardDigest`), and a card not yet sent; a card's ask reaches no other action.
  const chatCardAction = action.agent?.mode === "chat-card";
  const cardWords = action.name === CHAT_UNDO_ACTION ? CHAT_UNDO_REFUSALS : CHAT_CARD_REFUSALS;
  if (typeof asked?.card === "string" && !chatCardAction) return refuse(ctx, "preview", 403, CHAT_CARD_REFUSALS.answersOnly);
  if (chatCardAction && typeof asked?.chat === "string" && typeof asked.card !== "string") return refuse(ctx, "preview", 403, cardWords.needsCard);
  let card = null;
  if (chatCardAction && typeof asked?.card === "string") {
    card = await Promise.resolve().then(() => deps.chat?.answerCard?.(session.name, asked.chat, asked.card) ?? null).catch(() => undefined);
    if (card === undefined) return refuse(ctx, "preview", 503, VALKEY_UNREACHABLE, "valkey");
    if (card === null) return refuse(ctx, "preview", 404, cardWords.gone);
    if (card.sent) return refuse(ctx, "preview", 409, cardWords.sent);
    if (card.action !== action.name || !plainBody(ctx.body ?? {}) || answerCardDigest(action.name, ctx.body ?? {}) !== card.digest) return refuse(ctx, "preview", 409, cardWords.notThis);
  }
  // Issue #1736: what a person said and why is theirs to write, never a page's or the Assistant's.
  if (asked !== null && REQUEST_SAID_FIELDS.some((key) => ctx.body?.[key] !== undefined)) return refuse(ctx, "preview", 403, "Only a person, or a session they let, says on whose word a request is handled. A page can't.");
  // Issue #1193: an action that reads who asked gets it (`actx.asked`).
  const body = ctx.body ?? {};
  const actx = actionCtx(ctx);
  actx.asked = asked;
  // Issue #1736: whose words a call about a request goes on, why and where the work was done. A session's grant asked for them already.
  const words = Object.hasOwn(REQUEST_GRANT_OF_ACTION, action.name) ? opened.said === undefined ? saidOfBody(body) : { said: opened.said } : { said: {} };
  if (words.refusal) return refuse(ctx, "preview", 400, words.refusal);
  if (ctx.requestOpened) actx.requestFor = opened.evidence.by;
  // A private input's preview (a setup action, a host's secret) ends with its HTTP response: a reply nobody reads holds nothing.
  if ((action.name.startsWith("setup-") || action.private === true) && typeof ctx.res?.once === "function") {
    const controller = new AbortController();
    const disconnected = () => { if (!ctx.res.writableFinished) controller.abort(); };
    ctx.res.once("close", disconnected);
    ctx.res.once("finish", () => ctx.res.removeListener("close", disconnected));
    actx.signal = controller.signal;
    if (ctx.res.destroyed) controller.abort();
  }
  const missing = (action.needs ?? []).filter((k) => actx.a[k] === null || actx.a[k] === undefined);
  if (missing.length > 0) return refuse(ctx, "preview", 503, `this console was started without what the ${action.name} action needs (${missing.join(", ")}); see its log`, "setup");
  if (!plainBody(body)) return refuse(ctx, "preview", 400, `the request body is nested too deep or holds too much (at most ${BODY_DEPTH_MAX} levels, ${BODY_KEYS_MAX} keys per object and 256 items per list)`);
  const unknown = unknownFieldRefusal(action, body);
  if (unknown !== null) return refuse(ctx, "preview", 400, unknown.text, null, unknown.html);
  // Issue #1875: a page a job wrote, or a card of the Assistant, filled this in: no word of it is known to be the person's own.
  actx.filledIn = asked !== null;
  let out;
  let meta;
  try {
    out = await action.preview(body, actx);
    if (actx.signal?.aborted) {
      out?.onDiscard?.();
      return refuse(ctx, "preview", 409, "the setup preview disconnected; enter its inputs again; nothing was changed");
    }
    // Issue #1364: a card that names its entry by a row number, where that row holds another entry since the card was made.
    if (typeof asked?.seen === "string" && !out?.refusal && !out?.unchanged && seenOf(action.name, body, out) !== asked.seen) {
      out?.onDiscard?.();
      return refuse(ctx, "preview", 409, CHAT_CARD_MOVED);
    }
    if (!out?.refusal && !out?.unchanged) meta = metaOf(action, out, body);
  } catch (e) {
    if (e instanceof BadRequest) return refuse(ctx, "preview", 400, `${e.message}; nothing was changed`);
    deps.log(`console: the ${action.name} preview failed (${codeOf(e)})`);
    // Valkey did not answer a read this preview needed (issue #987): Valkey's refusal with Try again, as a confirm
    // whose write answered `unreachable` gets, where this said the preview failed and to read the console's log, with
    // no word of Valkey. `valkeyNotSent` is set where the read fails (the zero touch, answerer and sandbox services).
    // `valkeyMayStillRun` is a client's own mark on a command that was sent and whose answer was lost, and a read's
    // error carries it as a write's does. At a CONFIRM it must read as a change that may have been made. HERE it is
    // safe to call unreachable, and only here: a preview writes nothing, so nothing was changed whichever command it
    // was. Any other throw keeps the sentence below, which names no cause it does not know.
    if (e?.valkeyNotSent === true || e?.valkeyMayStillRun === true) return refuse(ctx, "preview", 503, VALKEY_UNREACHABLE, "valkey");
    return refuse(ctx, "preview", 500, "the preview failed; the console's log has the reason; nothing was changed");
  }
  // A refusal names its bar's state only where its status cannot (the snapshot's timeout, a 503 that is not Valkey's),
  // and only one of the slot's own states: a planner's answer may carry a field of that name for something else.
  // Issue #1359: a planner that names the control its refusal is about (`field`, a key) has it said there, under that control.
  if (out?.refusal) return refuse(ctx, "preview", out.status ?? 400, out.refusal, typeof out.state === "string" && Object.hasOwn(REFUSAL_STATES, out.state) ? out.state : null, out.refusalHtml ?? null, out.ownWords === true, typeof out.field === "string" && /^[A-Za-z][A-Za-z0-9]{0,40}$/.test(out.field) ? { field: out.field } : null);
  if (out?.unchanged) {
    const summary = [session.role === "agent" ? `${action.name}: no change needed` : String(out.unchanged)];
    return ctx.json(200, { unchanged: true, action: action.name, summary, ...(session.role === "agent" ? {} : out.extra ?? {}), html: String(unchangedBarHtml({ summary, sentenceHtml: session.role === "agent" ? null : out.unchangedHtml ?? null })) });
  }
  const transition = { ...out.policyEvidence, plan: out.plan, payload: out.payload };
  const judged = authorizeTransition({ actor: session, action, transition, requestGrant: opened.evidence ?? null });
  if (!judged.ok) return refuse(ctx, "preview", 403, judged.refusal, null, null, true);
  // The words of the call, for its audit row and the request's pages.
  if (Object.keys(words.said).length > 0) meta.said = words.said;
  let counts = { none: true };
  if (ctx.requestOpened) {
    meta.forPerson = opened.evidence.by;
    // What names the request, and what kind of answer it is, for the grant's check at the confirm.
    meta.requestBody = Object.fromEntries(["questionId", "jobId", "generation", "outcome"].filter((key) => body[key] !== undefined).map((key) => [key, body[key]]));
    counts = await deps.actionDeps.agentRequests.weigh(session, opened.evidence, out);
    if (counts.refusal) return refuse(ctx, "preview", counts.status, counts.refusal, null, null, true);
    // The whole call, so the confirm can price the run again: a limit or a login may have changed since.
    if (counts.micros !== undefined) Object.assign(meta, { requestMicros: counts.micros, requestAsked: body });
  }
  // A session with a grant reads the request, so its preview says which one it is.
  if (session.role === "agent" && !ctx.requestOpened) {
    // A permitted mutation does not grant a read of the planner's job labels, file prose or private diagnostics.
    meta.title = `${action.name}: unattended change`;
    meta.done = `${action.name} applied`;
    if (meta.inverse) meta.undo = meta.undoAfter = `Preview ${meta.inverse.action} to undo this change; its own authority checks still apply.`;
  }
  meta.policyTransition = transition;
  meta.issuedRole = session.role;
  // Issue #1724: what this changes of an automation's models, limits or instructions, and which it adds, kept once the write has landed.
  const changed = session.role === "agent" ? [] : [...automationsMade(out.beforeText, out.afterText), ...automationChanges(out.beforeText, out.afterText)];
  if (changed.length > 0) meta.automations = changed;
  if (asked !== null) meta.askedBy = asked.text;
  // Issue #1292: the ticket binds the card and its exact answer; the confirm takes the card before it writes.
  if (card !== null) meta.chatCard = { conv: asked.chat, call: asked.card, digest: card.digest };
  const issued = deps.tickets.issue({
    sessionId: session.id,
    action: action.name,
    target: out.target ?? null,
    payload: out.payload ?? {},
    expect: out.expect ?? null,
    beforeDigest: out.beforeDigest ?? null,
    afterDigest: out.afterDigest ?? null,
    reserve: out.reserve ?? null,
    targets: out.targets ?? null,
    count: Number.isSafeInteger(out.count) ? out.count : null,
    meta,
    ...(Number.isFinite(out.ttlMs) ? { ttlMs: out.ttlMs } : {}),
    ...(typeof out.onDiscard === "function" ? { onDiscard: out.onDiscard } : {}),
  });
  const expiresAt = Number.isSafeInteger(issued?.expiresAt) ? issued.expiresAt : null;
  if (typeof out.onDiscard === "function" && actx.signal) actx.signal.addEventListener("abort", () => deps.tickets.cancel?.({ sessionId: session.id, action: action.name, ticket: issued.ticket }), { once: true });
  const left = await dollarsLeftOf(actx, out);
  // Issue #1736: the words that will be kept with it, for whoever confirms.
  const kept = meta.said === undefined ? [] : [["onWordOf", "On these words"], ["why", "Why"], ["link", "Done in"]].filter(([key]) => meta.said[key] !== undefined).map(([key, label]) => `${label}: ${meta.said[key]}`);
  const summary = ctx.requestOpened ? [...(out.summary ?? []), ...(counts.lines ?? []), ...kept, judged.policy.reason] : session.role === "agent" ? [meta.title, judged.policy.reason] : [...(out.summary ?? []), ...kept];
  const paid = previewPaid(action, out);
  const confirmLabel = String(action.confirmLabel(out));
  // The bar's lines: the action's own markup of them where it has one (`barLines`: a change's values in bold), else the
  // summary's. A blank line is a paragraph break in the TUI's dialog, which a list has no use for, so none is drawn.
  const own = (session.role !== "agent" && Array.isArray(out.barLines) ? out.barLines : summary.slice(1)).filter((l) => !(typeof l === "string" && l.trim() === ""));
  // Issue #1192: a page's ask names the page first, so the person reads who chose this before what it does; issue #1356:
  // the audit log's name for it last, unless the action says it already (a roadmap or list action adds where else it is
  // logged, and its own line stays the one said).
  const saysAudit = own.some((l) => /^Audited as /.test(String(l)));
  const from = asked === null ? null : askedLine(asked, { undo: action.name === CHAT_UNDO_ACTION, todo: action.name.startsWith("todo-"), look: action.name === "goals-organise" });
  const lines = [...own, ...(saysAudit ? [] : [auditedAsText(action)])];
  // Issue #1706: the few words a person reads before anything is opened. An agent's own request says the action's name alone, as `summary` does.
  const ask = session.role === "agent"
    ? { title: `${meta.title}?`, about: null, lines: [{ icon: "shield", words: judged.policy.mode === "unattended" ? "An agent may do this alone" : "A person confirms this", small: "" }, { icon: "rerun", words: meta.undoable ? "There is an Undo" : "No Undo", small: "" }], go: confirmLabel, change: null }
    : plannedAsk(action, out, body, { label: confirmLabel, meta, paid, subject: await subjectOf(actx, action, out) });
  return ctx.json(200, {
    ticket: issued.ticket,
    action: action.name,
    kind: action.kind,
    agent: judged.policy,
    paid,
    summary,
    reserve: out.reserve ?? null,
    ...(left === null ? {} : { left }),
    targets: session.role === "agent" ? agentReadProjection(out.targets ?? null) : out.targets ?? null,
    ...(out.rest === undefined ? {} : { rest: out.rest }),
    ...(Number.isSafeInteger(out.count) ? { count: out.count } : {}),
    beforeDigest: out.beforeDigest ?? null,
    afterDigest: out.afterDigest ?? null,
    ...(session.role === "agent" ? {} : out.extra ?? {}),
    expiresAt,
    danger: meta.danger,
    confirmLabel,
    ask: { title: ask.title, lines: ask.lines, button: ask.go, undoable: meta.undoable },
    undo: meta.undo,
    html: String(previewBarHtml({ ask, choices: session.role === "agent" ? null : out.choices ?? null, clock: session.role === "agent" ? null : holdClock(action, out), from, policy: html`<b>${AGENT_POLICY_TITLES[judged.policy.mode]}:</b> ${judged.policy.reason}`, title: meta.title, about: session.role === "agent" ? null : out.about ?? null, lines, reserve: [reserveText(out.reserve) ?? out.costNote ?? null, leftText(left, out.holds?.length)].filter((t) => t !== null).join(" ") || null, diff: session.role === "agent" ? null : out.diff ?? null, undo: meta.undo, undoable: meta.undoable, look: session.role === "agent" ? null : out.look ?? null, waits: session.role === "agent" ? null : out.waits ?? null, paid: paid && !meta.danger, danger: meta.danger, widens: out.widens === true && !paid && !meta.danger, expiresAt, now: clockOf(deps), ...(["Keep it", TODO_NOT_YET].includes(out.wayOut) ? { wayOut: out.wayOut } : {}), ...(session.role !== "agent" && out.inLine ? { inLine: out.inLine } : {}) })),
  });
}

/**
 * Whether a preview's confirm is a paid act (issue #1166): its action's `paid`, unless the preview says `free` and the
 * action opts in to that (`mayBeFree`: `question-answer`, whose resident's question queues nothing, and `resident-message`,
 * whose resident with no model spends nothing on its answer). Said by an action that does not opt in, `free` changes
 * nothing: the confirm stays as its action is.
 */
export function previewPaid(action, out) {
  return Boolean(action?.paid) && !(out?.free === true && action?.mayBeFree === true);
}

/** Cancel is guarded like a confirm but releases only its author's private preview. */
export function cancelAction(ctx, action) {
  if (ctx.session?.role !== "operator") return refuse(ctx, "confirm", 403, "Setup cancellation requires its operator sign-in.");
  if (!plainBody(ctx.body) || Object.keys(ctx.body ?? {}).some(key => key !== "ticket") || typeof ctx.body.ticket !== "string") return refuse(ctx, "confirm", 400, "Cancel takes only its confirmation ticket.");
  const cancelled = ctx.deps.tickets.cancel?.({ sessionId: ctx.session.id, action: action.name, ticket: ctx.body.ticket }) === true;
  ctx.record({ actor: ctx.actor(), action: "write", kind: action.kind, target: "private-preview", outcome: cancelled ? "ok" : "refused", reason: cancelled ? "private setup preview cancelled" : "private setup preview unavailable" });
  return ctx.json(cancelled ? 200 : 409, cancelled ? { ok: true, cancelled: true } : { error: "The setup preview is no longer available to cancel." });
}

/**
 * An audit writer that remembers which rows it appended (issue #737): `append(row)` is the writer's own (its row
 * returned, its throw thrown), `first()` the `seq` of the first row an append returned, and `last()` the `seq` of the
 * latest. Wrapped around the writer OUTSIDE `auditedWrite` (which stays as it is), so the banner after a write can link
 * the exact rows this confirm wrote. `first()` is null when the first append returned no row (a writer that returns
 * nothing): the banner then says the log holds its row, with no link it cannot vouch for.
 */
export function capturingAudit(audit) {
  let first;
  let last = null;
  return {
    append(row) {
      const stored = audit.append(row);
      const seq = Number.isSafeInteger(stored?.seq) ? stored.seq : null;
      if (first === undefined) first = seq;
      if (seq !== null) last = seq;
      return stored;
    },
    first: () => first ?? null,
    last: () => last,
  };
}

/**
 * The change a write made, as the session's next page reports it (`setFlash`) and the confirm answers it: what happened
 * in the past tense (`summary`, the rule's `done`), who did it, the audit rows it wrote (`auditSeq` the first, `count`
 * how many), how many of them landed (`done`: a bulk act's banner is in the attention tone when fewer than `count` did),
 * and the banner's Undo (`undo`, the `undoAfter` sentence, and its `inverse`). Past the flash's bound (`FLASH_MAX_BYTES`,
 * a whole pause-windows list as an inverse can pass it) the inverse is dropped and the Undo says to put the list back by
 * hand: a banner without its Undo is honest, a flash the store refused says nothing.
 *
 * AN UNDO DECIDED AT THE CONFIRM (`atConfirm`, a re-run's cancel of the job it queued): its rule is asked again here,
 * with the apply's answer (`result`), in place of the ticket's. The write has landed and its row is in the log by now,
 * so a rule that throws, or an inverse `checkInverse` refuses, costs the banner its Undo button, never the answer: the
 * console logs it, and the banner says it could not name the run it queued (`rerunUnnamed`).
 */
function changeOf(ctx, entry, action, { auditSeq, auditLast = null, count, done = count, summary = null, result = undefined }) {
  const meta = entry.meta ?? {};
  let undo = String(meta.undoAfter ?? meta.undo ?? "");
  let inverse = meta.inverse ?? null;
  if (action.atConfirm === true && result !== undefined) {
    try {
      const decided = action.inverse(entry, null, result) ?? null;
      checkInverse(action, decided);
      undo = undoSaid(action.undo(entry, null, result)).after;
      inverse = decided;
    } catch (e) {
      ctx.deps.log(`console: the ${action.name} Undo could not be decided after the write (${codeOf(e)}); its banner offers none`);
      undo = UNDO_SENTENCES.rerunUnnamed;
      inverse = null;
    }
  }
  if (ctx.session?.role === "agent" && action.name === "limit-edit" && inverse !== null) {
    const transition = meta.policyTransition;
    const index = transition?.plan?.index;
    const before = transition?.before?.limits?.[index], after = transition?.after?.limits?.[index];
    if (before && after) {
      // The certified transition changed only explicit caps. Its inverse needs just those caps:
      // replaying the entire old row would disclose a private folder scope and reset unrelated fields.
      const limit = Object.fromEntries(Object.entries(before).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(after[key])));
      inverse = Object.keys(limit).length ? { action: "limit-edit", body: { index, limit } } : null;
    } else {
      inverse = null;
      undo = "Ask an operator to review and restore the previous limit from their configuration history.";
    }
  }
  const change = { summary: ctx.session?.role === "agent" ? `${action.name} applied to ${done} of ${count}` : summary ?? String(meta.done ?? meta.title ?? action.name), by: String(ctx.session?.name ?? ""), auditSeq, auditLast, count, done, undo, inverse, ...(meta.undoElsewhere === true && { undoElsewhere: true }), kind: action.kind, at: clockOf(ctx.deps), ...(meta.open && ctx.session?.role !== "agent" ? { open: meta.open } : {}), ...(Array.isArray(meta.lines) && ctx.session?.role !== "agent" ? { lines: meta.lines } : {}) };
  // Issue #964: what a write that landed must still say (the kill switch's list of queues that may be short) follows its
  // past tense, so the banner never reads as a flat success over it.
  // Issue #1362: a write asked of several machines says the ones that took it, where not all did.
  if (typeof result?.did === "string" && ctx.session?.role !== "agent") change.summary = result.did;
  if (typeof result?.note === "string" && result.note !== "") change.summary += `, but ${result.note}`;
  const clock = ctx.session?.role === "agent" ? null : holdClock(action, entry);
  if (clock !== null) change.clock = clock;
  // Issue #1309: what a change that landed whole leaves as it is, which is no "but": a sentence of the banner's small line.
  if (typeof result?.says === "string" && result.says !== "") change.says = result.says;
  // Issue #1264: what the change leaves for this person to do elsewhere, which leads its banner.
  if (typeof result?.todo === "string" && result.todo !== "") change.todo = result.todo;
  if (result?.touchWarning || result?.warning || result?.results?.some((row) => row.touchWarning)) change.summary += " Zero touch accounting is incomplete and waiting to be settled on the Zero touch page. The action succeeded; do not repeat it for its metric.";
  // Past the bound what it did goes first: the Undo is worth more than words that the page it changed says as well.
  if (Buffer.byteLength(JSON.stringify(change), "utf8") > FLASH_MAX_BYTES) delete change.lines;
  if (Buffer.byteLength(JSON.stringify(change), "utf8") > FLASH_MAX_BYTES) {
    change.inverse = null;
    change.undo = UNDO_SENTENCES.tooBigAfter;
  }
  try {
    // Issue #1470: what the page it was pressed on shows in its place needs no banner on the next one.
    if (action.inPlace !== true) ctx.deps.sessions?.setFlash?.(ctx.session.id, change);
  } catch (e) {
    // The write landed and its row is in the log; a banner that does not show is the session store's own business.
    ctx.deps.log(`console: the ${action.name} banner could not be kept (${codeOf(e)})`);
  }
  return change;
}

/**
 * `POST /api/act/<name>/confirm`: redeem the ticket (single use, this session, this action), then audit, then write
 * (`auditedWrite` for one change; one row per job for a bulk action), then keep the session's flash and poke the live
 * hub. The answer is the funnel's, with the change (`change`, issue #737: not `done`, which a bulk confirm already
 * answers as a number) and, on a refusal, the slot's bar.
 */
export async function confirmAction(ctx, action) {
  const { deps, body, session } = ctx;
  ctx.agentAction = action.name;
  const actx = actionCtx(ctx);
  const actor = ctx.actor();
  // A console that is stopping takes no new confirm (issue #842): refused here, before its ticket is spent, its `ok` row
  // is written or anything is sent, so the stop can promise that what it waits for is all there is. One taken a few
  // seconds into a stop was sent, cut at the stop's deadline, and landed when Valkey woke.
  if (deps.writes?.stopping()) return refuse(ctx, "confirm", 503, CONSOLE_STOPPING, "setup");
  const ticket = typeof body.ticket === "string" ? body.ticket : "";
  const redeemed = ticket === "" ? { refusal: `no ticket was sent. ${PREVIEW_AGAIN}` } : deps.tickets.redeem({ sessionId: session.id, ticket, action: action.name });
  if (!redeemed.entry) {
    ctx.record({ actor, action: "write", kind: action.kind, target: ctx.route.path, outcome: "refused", reason: String(redeemed.refusal ?? "ticket refused") });
    // The refusal already says what to do (confirm.mjs ends each one with "Preview the change again and confirm the new
    // preview"), so it is sent as it is: one instruction, not two.
    return refuse(ctx, "confirm", 409, String(redeemed.refusal ?? `this confirmation is not valid. ${PREVIEW_AGAIN}`), "ticket");
  }
  const entry = redeemed.entry;
  // Issue #1736: the grant again, off the file as it is now, for the request this ticket names: one stopped since the preview is over here.
  const opened = session.role === "agent" && entry.meta?.forPerson !== undefined ? await requestOpened(ctx, action, { ...entry.meta.requestBody, ...entry.meta.said }) : { none: true };
  if (opened.refusal || (entry.meta?.forPerson !== undefined && opened.evidence?.by !== entry.meta.forPerson)) {
    const why = opened.refusal ?? "The grant this was asked under was stopped or changed. Nothing was changed.";
    ctx.record({ actor, action: "write", kind: action.kind, target: String(entry.target ?? ctx.route.path), outcome: "refused", reason: why, for: entry.meta.forPerson, ...saidOf(entry.meta.said) });
    return refuse(ctx, "confirm", opened.status ?? 403, why, null, null, true);
  }
  ctx.requestOpened = opened.evidence !== undefined;
  if (ctx.requestOpened) actx.requestFor = opened.evidence.by;
  const judged = authorizeTransition({ actor: session, action, transition: entry.meta?.policyTransition, requestGrant: opened.evidence ?? null });
  if (!judged.ok || entry.meta?.issuedRole && entry.meta.issuedRole !== session.role) {
    if (entry.payload?.setupRef) deps.actionDeps?.setup?.discard?.(entry.payload.setupRef);
    if (entry.payload?.privateRef) deps.actionDeps?.privateInputs?.discard?.(entry.payload.privateRef);
    return refuse(ctx, "confirm", 403, judged.refusal ?? "The role changed; preview the change again.");
  }
  const tag = sha256(ticket).slice(0, 12);
  entry.ticketDigest = sha256(ticket);
  // Issue #1292: a ticket an answer card's preview issued takes its card first, before any row or write: a card sends one
  // answer, the one it binds (its digest on the ticket), from a person's session, whatever ticket asks.
  const chatCard = entry.meta?.chatCard ?? null;
  if (chatCard !== null) {
    if (session.role !== "operator" || action.agent?.mode !== "chat-card") return refuse(ctx, "confirm", 403, `${action.name}: an answer card is confirmed by a person, in their own session`);
    const claimed = await Promise.resolve().then(() => deps.chat?.claimCard?.({ person: session.name, conv: chatCard.conv, call: chatCard.call, digest: chatCard.digest, ticket: tag }) ?? { refusal: CHAT_CARD_REFUSALS.gone }).catch(() => ({ unreachable: true }));
    if (claimed?.unreachable) return refuse(ctx, "confirm", 503, VALKEY_UNREACHABLE, "valkey");
    if (claimed?.ok !== true) {
      const why = action.name === CHAT_UNDO_ACTION ? "this change was put back already, or its line in the chat is gone, so nothing was written" : String(claimed?.refusal ?? "the Assistant's card was refused, so nothing was sent");
      ctx.record({ actor, action: "write", kind: action.kind, target: entry.target === null || entry.target === undefined ? ctx.route.path : String(entry.target), outcome: "refused", reason: why, ...(typeof entry.meta?.askedBy === "string" ? { asked: entry.meta.askedBy } : {}) });
      return refuse(ctx, "confirm", 409, why, "changed");
    }
  }
  // From here the confirm is a write in flight (issue #842): a stop of the console waits for it, and one still open at
  // the stop's deadline gets its outcome row through `flight.abandon`. Nothing is awaited between the write's answer
  // and the confirm's own, so a confirm whose write has answered is never one a stop still finds open.
  const flight = { abandon: null };
  const write = () => (action.bulk ? confirmBulk(ctx, action, entry, { actor, tag, actx, flight }) : confirmOne(ctx, action, entry, { actor, tag, actx, flight, opened }));
  return deps.writes ? deps.writes.run(() => flight.abandon?.(), write) : write();
}

/**
 * Issue #1292: an answer card after its confirm: `release` gives the card back (nothing was written), `sent` keeps the
 * answer as the person's, given through the fleet chat (`chat:answered:*`, the run page's), `keep` leaves it taken. A
 * Valkey that does not answer here costs the run page its line, never the answer.
 */
async function settleCard(ctx, entry, action, how, result = null) {
  const { deps, session } = ctx;
  const card = entry.meta.chatCard;
  try {
    if (how === "release") await deps.chat?.releaseCard?.({ person: session.name, conv: card.conv, call: card.call });
    else if (how === "sent") {
      // Which answer it is: a resident's answer by its own decision id, any other by the job the confirm queued (the run
      // that takes it carries that id, and a forge question's record keeps it as its answer's decision id).
      const plan = entry.payload?.plan ?? {};
      const decisions = typeof plan.resident === "string" ? [plan.decisionId] : Array.isArray(result?.jobIds) ? result.jobIds : [];
      await deps.chat?.answered?.({ person: session.name, action: action.name, target: entry.target === null || entry.target === undefined ? null : String(entry.target), generation: Number.isSafeInteger(plan.generation) ? plan.generation : null, decisions });
    }
  } catch (e) {
    deps.log(`console: the ${action.name} answer card could not be settled (${codeOf(e)})`);
  }
}

/**
 * What a session's answer may cost, asked again at its confirm (issue #1736): the write judges again WHAT starts, and not what a deployment's
 * limit or a login makes of its cost. `{ refusal, status }` where that is more or less than the preview said, or could not be told, else null.
 */
async function pricedAgain(service, session, evidence, action, entry, actx) {
  if (entry.meta?.requestMicros === undefined) return null;
  let out;
  try { out = await action.preview(entry.meta.requestAsked, actx); } catch (e) {
    actx.log?.(`console: the ${action.name} of a session could not be priced again (${codeOf(e)})`);
    return { refusal: "What the run this starts may cost could not be read again, so nothing was sent. Try again.", status: 503 };
  }
  out?.onDiscard?.();
  if (out?.refusal) return { refusal: String(out.refusal), status: out.status ?? 409 };
  const now = await service.weigh(session, evidence, out);
  if (now.refusal) return { refusal: now.refusal, status: now.status };
  return now.micros === entry.meta.requestMicros ? null : { refusal: `What the run this starts may cost changed since the preview, so nothing was sent. ${PREVIEW_AGAIN}.`, status: 409 };
}

/** One change's confirm, past its ticket: audit, write, answer (`confirmAction`). */
async function confirmOne(ctx, action, entry, { actor, tag, actx, flight, opened = {} }) {
  const { deps, session } = ctx;
  const log = (line) => deps.log(String(line).replace(/^panel: /, "console: "));
  const AUDIT = Symbol("audit");
  const audit = capturingAudit(deps.audit);
  const row = { actor, action: "write", kind: action.kind, target: entry.target === null || entry.target === undefined ? null : String(entry.target), beforeDigest: entry.beforeDigest ?? null, afterDigest: entry.afterDigest ?? null, reserve: reserveMicros(entry.reserve), count: Number.isSafeInteger(entry.count) && entry.count >= 1 ? entry.count : null, ticket: tag, ...(typeof entry.meta?.askedBy === "string" ? { asked: entry.meta.askedBy } : {}), ...(typeof entry.meta?.forPerson === "string" ? { for: entry.meta.forPerson } : {}), ...saidOf(entry.meta?.said) };
  // Only a write whose `ok` row was appended has an outcome to record: `auditedWrite` calls the write after that row.
  let started = false;
  flight.abandon = () => {
    if (!started) return;
    try {
      deps.audit.append({ ...row, outcome: "failed", reason: session.role === "agent" ? AGENT_UNCONFIRMED : STOPPED_UNCONFIRMED });
    } catch (e) {
      deps.log(`console: audit append failed (${codeOf(e)}) for a ${action.kind} write the stop cut; the log's last row for ticket ${tag} says ok and may be wrong`);
    }
  };
  // Issue #1736: a session's answer is taken from its day in one step before anything is sent, and given back where nothing was.
  const service = opened.evidence === undefined ? null : deps.actionDeps.agentRequests;
  const priced = service === null ? null : await pricedAgain(service, session, opened.evidence, action, entry, actx);
  const day = service === null ? {} : priced ?? await service.take(session, opened.evidence, entry.meta?.requestMicros);
  if (day.refusal) {
    deps.audit.append({ ...row, outcome: "refused", reason: day.refusal, for: entry.meta.forPerson, ...saidOf(entry.meta.said) });
    return refuse(ctx, "confirm", day.status, day.refusal, null, null, true);
  }
  const unsent = () => { if (day.taken) void service.giveBack(day.taken); };
  let result;
  try {
    result = await auditedWrite(
      { audit, actor, kind: action.kind, target: entry.target, asked: typeof entry.meta?.askedBy === "string" ? entry.meta.askedBy : null, forPerson: entry.meta?.forPerson ?? null, said: entry.meta?.said ?? null, beforeDigest: entry.beforeDigest ?? null, afterDigest: entry.afterDigest ?? null, reserve: reserveMicros(entry.reserve), count: Number.isSafeInteger(entry.count) && entry.count >= 1 ? entry.count : null, ticket: tag, failure: r => { const why = failureOf(r); return session.role === "agent" && why ? agentFailure(r) : why; }, note: (r) => auditNoteOf(r, session.role), refusal: () => ({ [AUDIT]: true }), log },
      () => {
        started = true;
        return appliedBy(deps, action, entry, actx);
      },
    );
  } catch (e) {
    deps.log(`console: the ${action.name} write threw (${codeOf(e)})`);
    // Issue #1175: a write that threw may have landed; dropping the question reads costs one read.
    if (action.forgetsQuestions === true && started) forgetKept(deps, "forgetQuestions");
    if (action.movesTask === true && started) forgetKept(deps, "forgetLanes");
    if (action.name.startsWith("setup-")) { deps.actionDeps?.setup?.discard?.(entry.payload?.setupRef); return refuse(ctx, "confirm", 500, "Host setup did not return a complete result. Some effects may have landed; inspect the machine before retrying.", "partial"); }
    if (entry.payload?.privateRef) deps.actionDeps?.privateInputs?.discard?.(entry.payload.privateRef);
    // It reached a Valkey that then stopped answering. Whether it ran is not known here, and may not be decided yet, so
    // neither "nothing was changed" nor "it will be made" is true.
    if (e?.valkeyMayStillRun) return refuse(ctx, "confirm", 500, `Valkey did not confirm the ${action.name} change, so it may or may not have been made. Look again once Valkey answers; the console's log has the reason`, "partial");
    // The code that threw knows a Valkey read or connect failed before anything was sent (issue #965, `valkeyNotSent`:
    // the sandbox End's read of the session, an allocation write's client that did not connect): Valkey's refusal, as a
    // write that answered `unreachable` gets, with Try again. Any other throw keeps the sentence below, which names no
    // cause it does not know.
    if (e?.valkeyNotSent) { unsent(); return refuse(ctx, "confirm", 503, VALKEY_UNREACHABLE, "valkey"); }
    return refuse(ctx, "confirm", 500, `the ${action.name} change could not be made; nothing was changed, and the console's log has the reason`, "failed");
  }
  if (entry.payload?.setupRef) deps.actionDeps?.setup?.discard?.(entry.payload.setupRef);
  if (entry.payload?.privateRef) deps.actionDeps?.privateInputs?.discard?.(entry.payload.privateRef);
  // Issue #1292: an answer card's confirm. Nothing written (its row refused, the write refused before anything was
  // sent, or Valkey not answering before it, issue #1360): the card is given back, so it may be tried again. Sent: kept as the person's answer through the fleet chat,
  // for the run page. An outcome that may have landed keeps the card taken, so it never sends twice.
  if (entry.meta?.chatCard) await settleCard(ctx, entry, action, result?.[AUDIT] || ((typeof result?.invalid === "string" || result?.unreachable !== undefined) && result.partial !== true) ? "release" : result?.ok === true ? "sent" : "keep", result);
  // One that may have landed (`partial`) stays counted.
  if (result?.[AUDIT] || (result?.ok !== true && result?.partial !== true)) unsent();
  if (result?.[AUDIT]) return refuse(ctx, "confirm", 500, AUDIT_FAILED, "audit");
  // Issue #1357: before any refusal below, since a cancel nobody answered in time may still land.
  if (action.movesTask === true) forgetKept(deps, "forgetLanes");
  // A refusal the apply marks `partial` came after part of the write was made (the kill switch reached some queues), so
  // its bar says what may have changed and offers Look again; any other was refused before anything was written.
  // Issue #1293 (PR 5): a value only this answer carries (Generate secret's, where the write may have landed) goes back to
  // the confirm that made it on a partial refusal too, never to the audit row, the flash or a log.
  const once = action.answersOnce === true && result?.partial === true && result?.secretShown && typeof result.secretShown === "object" ? { secretShown: result.secretShown } : null;
  // Issue #1175: every outcome but a clean refusal drops the question reads: one that answered, and a partial refusal, which
  // may have landed: an answer Valkey took and did not confirm (issue #1608), or a cancel that ended the question or the
  // approval its run carried and whose own removal is not known (issue #1357). A Valkey that did not answer drops them too.
  if (action.forgetsQuestions === true && (typeof result?.invalid !== "string" || result.partial === true)) forgetKept(deps, "forgetQuestions");
  if (typeof result?.invalid === "string") return refuse(ctx, "confirm", 409, result.invalid, result.partial === true ? "partial" : "changed", null, false, once);
  if (result?.unreachable || !result?.ok) return refuse(ctx, "confirm", 503, VALKEY_UNREACHABLE, "valkey");
  // Issue #1736: who did it, for whom and why, for the pages of the request.
  const asked = entry.payload?.plan?.job?.console?.question ?? null;
  const back = action.name === "answer-withdraw" ? entry.payload?.plan?.asked ?? null : null;
  if (back !== null) await deps.actionDeps?.agentRequests?.forget?.({ ...back, item: refOfTarget(back.forge, entry.payload.plan.target) });
  if (Object.hasOwn(REQUEST_GRANT_OF_ACTION, action.name)) await deps.actionDeps?.agentRequests?.keep?.({ session, action: action.name, questionId: opened.evidence?.questionId ?? asked?.id ?? String(entry.target ?? ""), evidence: opened.evidence ?? null, said: entry.meta?.said ?? null, item: opened.evidence?.item ?? itemOfPlan(entry.payload?.plan), generation: entry.payload?.plan?.generation ?? asked?.generation ?? entry.meta?.requestBody?.generation ?? null });
  if (Array.isArray(entry.meta?.automations)) await deps.actionDeps?.automationChanged?.keep?.(entry.meta.automations, String(session.name ?? ""));
  const change = changeOf(ctx, entry, action, { auditSeq: audit.first(), count: 1, result });
  // Issue #1357: which audit row an answer's job has, for the page that says the answer while it waits.
  if (action.answers === true && typeof result.jobIds?.[0] === "string") deps.actionDeps?.fleet?.answerRecorded?.(result.jobIds[0], audit.first());
  tickHub(deps);
  return ctx.json(200, { ...(session.role === "agent" && ctx.requestOpened !== true ? agentReadProjection(result) : result), ...(result.warning ? { warning: "tracking-incomplete" } : {}), ok: true, action: action.name, kind: action.kind, beforeDigest: entry.beforeDigest ?? null, afterDigest: entry.afterDigest ?? null, change });
}

/**
 * A bulk confirm: one `ok` row per job FIRST (`count` the list's size, every row the same ticket digest), and none of
 * the jobs is touched unless every row was written; then the apply, which re-checks and acts per job; then a `failed`
 * row for each job it refused. The response lists every job's result, `done` is how many landed (a number, as it has
 * always been), `html` is the results bar, and `change` the banner the next page shows: none when no job landed (the
 * bar's results already said so, and a banner over nothing done read as a success), else its rows and how many of
 * them landed.
 *
 * An apply that THROWS has been acting job by job, so jobs before the throw may have been acted on: its refusal is
 * `partial` (the bar says some of it may have been done and offers Look again), never "nothing was changed".
 */
async function confirmBulk(ctx, action, entry, { actor, tag, actx, flight = { abandon: null } }) {
  const { deps } = ctx;
  const audit = capturingAudit(deps.audit);
  const targets = Array.isArray(entry.targets) ? entry.targets : [];
  const count = targets.length;
  const reserveBy = new Map(targets.map((t) => [t.jobId, reserveMicros(t.reserve)]));
  // Issue #1192: a bulk write a kept page's button asked for says so on every row, as a single write's rows do.
  const rowOf = (jobId) => ({ actor, action: "write", kind: action.kind, target: jobId, count, reserve: reserveBy.get(jobId) ?? null, ticket: tag, ...(typeof entry.meta?.askedBy === "string" ? { asked: entry.meta.askedBy } : {}) });
  const compensate = (jobId, reason, unconfirmed = false) => {
    try {
      audit.append({ ...rowOf(jobId), outcome: "failed", reason: actor.role === "agent" ? (unconfirmed ? AGENT_UNCONFIRMED : AGENT_REFUSED) : String(reason) });
    } catch (e) {
      deps.log(`console: audit append failed (${codeOf(e)}) after a ${action.kind} job did not land; the log's last row for ticket ${tag} says ok and is wrong`);
    }
  };
  const written = [], seqOf = new Map();
  for (const t of targets) {
    try {
      const seq = audit.append({ ...rowOf(t.jobId), outcome: "ok" })?.seq;
      if (Number.isSafeInteger(seq)) seqOf.set(t.jobId, seq);
      written.push(t.jobId);
    } catch (e) {
      deps.log(`console: audit append failed (${codeOf(e)}), so the ${action.kind} action was refused`);
      for (const id of written) compensate(id, "the audit log could not take a row for every job, so none was acted on");
      return refuse(ctx, "confirm", 500, AUDIT_FAILED, "audit");
    }
  }
  // The rows this confirm wrote for its jobs, taken before any compensating row: the banner links exactly these.
  const auditSeq = audit.first();
  const auditLast = audit.last();
  // A stop of the console that cuts the apply (issue #842): which jobs it had reached is not known, so each gets the row.
  flight.abandon = () => {
    for (const id of written) compensate(id, STOPPED_UNCONFIRMED, true);
  };
  let result;
  try {
    result = await appliedBy(deps, action, entry, actx);
  } catch (e) {
    for (const id of written) compensate(id, `the write threw (${codeOf(e)})`, true);
    deps.log(`console: the ${action.name} write threw (${codeOf(e)})`);
    return refuse(ctx, "confirm", 500, `the ${action.name} change failed before it finished; the console's log has the reason`, "partial");
  }
  // A list or a fleet the funnel refused whole: it answers so before it acts on any job (job-actions.mjs `failedBulk`).
  if (!result?.ok) {
    const why = failureOf(result) ?? "the write was refused";
    for (const id of written) compensate(id, why);
    return result?.unreachable ? refuse(ctx, "confirm", 503, VALKEY_UNREACHABLE, "valkey") : refuse(ctx, "confirm", 409, why, "changed");
  }
  // The job an answer queued is for this console alone (issue #1872): its row, for the page that says the answer while it waits.
  const results = (Array.isArray(result.results) ? result.results : []).map(({ sent, ...r }) => {
    if (action.answers === true && r.ok && typeof sent === "string" && seqOf.has(r.jobId)) deps.actionDeps?.fleet?.answerRecorded?.(sent, seqOf.get(r.jobId));
    return r;
  });
  // As for one (`confirmOne`): every outcome but a clean refusal of all drops the question reads.
  if (action.forgetsQuestions === true && results.some((r) => r.ok || r.partial === true)) forgetKept(deps, "forgetQuestions");
  for (const r of results) if (!r.ok) compensate(r.jobId ?? "-", r.reason ?? "refused", r.partial === true);
  // A receipt for each job that landed, whoever confirmed it (issue #1072, `auditedWrite`'s fifth step): an agent's since
  // #766, a person's since #1072, so the audit page can tell a job whose outcome was never written from one that landed.
  let trackingIncomplete = false;
  for (const r of results) if (r.ok) {
    try {
      audit.append({ ...rowOf(r.jobId), action: "write-applied", outcome: "ok" });
    } catch (e) {
      if (actor.role !== "agent") {
        deps.log(`console: audit append failed (${codeOf(e)}) for the receipt of a ${action.kind} job that landed; the log reads it as an outcome unknown`);
        continue;
      }
      trackingIncomplete = true;
      deps.log("console: agent bulk write succeeded but an audit receipt could not be written; accounting is incomplete, do not repeat the action");
    }
  }
  const done = results.filter((r) => r.ok).length;
  let change = null;
  if (done > 0) {
    change = changeOf(ctx, entry, action, { auditSeq, auditLast, count, done, summary: String(action.done(entry, null, { done, count })) });
    if (action.movesTask === true) forgetKept(deps, "forgetLanes");
    tickHub(deps);
  }
  const shown = actor.role === "agent" ? results.map(r => ({ jobId: r.jobId, ok: r.ok, ...(r.queue ? { queue: r.queue } : {}), ...(r.partial ? { partial: true } : {}), ...(!r.ok ? { reason: agentFailure(r) } : {}) })) : results;
  return ctx.json(200, { ok: true, action: action.name, kind: action.kind, count, done, results: shown, change, ...(trackingIncomplete ? { warning: "tracking-incomplete" } : {}), html: String(bulkResultsHtml({ kind: action.kind, results: shown, count, done, auditSeq })) });
}

/**
 * The change itself. What the Spend pages were told before it is dropped whatever became of it (issue #1361): a counter, a plan, a
 * split or a limit just written, or one that may have been, would else stand beside its own banner as it was for up to
 * INSIGHTS_CACHE_MS. Every action, not a list of them that a new one could be forgotten in: it costs one assembly, at the next load.
 */
async function appliedBy(deps, action, entry, actx) {
  try {
    return await action.apply(entry, actx);
  } finally {
    deps.actionDeps?.forgetInsights?.();
  }
}

/**
 * Issue #1175: after an answer or a withdrawal this console wrote, or one whose outcome is not known, the fleet reader's
 * question reads are dropped (`forgetQuestions`) and so are the live hub's kept page loads (`forget`), so the redraw that
 * follows (`tickHub`) and the page the browser reloads count the question as its record now stands, on every page. Issue
 * #1357: after a cancel or a start (`movesTask`) the lanes are (`forgetLanes`), so the task's card moves with its job.
 * So they are after a change to the projects file, which says whose each task is.
 */
function forgetKept(deps, what) {
  try {
    deps.actionDeps?.fleet?.[what]?.();
  } catch {
    // the reads run out within DOLLAR_RECORDS_TTL_MS anyway
  }
  try {
    deps.hub?.forget?.();
  } catch {
    // a kept load runs out within its page's pageMinMs anyway
  }
}

/**
 * Ask the live hub for a tick now, so open tabs show the change; a hub that fails is the hub's own business. What the sidebar says is dropped
 * first, after any change (issue #1449): a project comes and goes by more ways than its own form (a starter, an Undo), and a page drawn
 * once would list one that is gone until its next load. It costs one count, worked out again by the first page that asks.
 */
function tickHub(deps) {
  try {
    deps.actionDeps?.fleet?.forgetNeeds?.();
  } catch {
    // it runs out within NEEDS_COUNT_KEEP_MS anyway
  }
  try {
    const t = deps.hub?.tick?.();
    if (t && typeof t.catch === "function") t.catch(() => {});
  } catch {
    // the next scheduled tick redraws anyway
  }
}
