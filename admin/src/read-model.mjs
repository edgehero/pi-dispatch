import { makeChainTotals } from "./chain-view.mjs";
import { drawnFrom, piGoesOnRefusal, piMayGoOn } from "./run-agent.mjs";
import { readConsumerStatus, CONSUMER_READ_TIMEOUT_MS } from "@edgehero/pi-dispatch/consumer-status";
import { readDiskHolds } from "@edgehero/pi-dispatch/disk-doctor";
import { itemSaidReader } from "@edgehero/pi-dispatch/item-said-kept";
import { consumerHealthOf, withDiskHold } from "@edgehero/pi-dispatch/consumer-health";
import { parseProposalConfig } from "@edgehero/pi-dispatch/model-proposal-config";
import { copyModelSelection, modelSelectionProblem, namedPoolOf } from "@edgehero/pi-dispatch/model-ref";
import { isModelPoolName } from "@edgehero/pi-dispatch/model-pools";
import { poolOfJob, poolReader, poolsIn, withPool } from "./pool-names.mjs";
import { makeHistoryReader, readHostHistory, historyRow } from "@edgehero/pi-dispatch/history-reader";
import { isReviewRun, reviewFlowsOf } from "@edgehero/pi-dispatch/review-stage";
import { readSubscriptionStatus } from "@edgehero/pi-dispatch/subscription-status";
import { smallJobsOnLogin } from "./draft-login.mjs";
import { readSandboxInventories } from "@edgehero/pi-dispatch/sandbox-inventory";
import { readSandboxSessions, requestSandboxEnd } from "@edgehero/pi-dispatch/sandbox-sessions";
/**
 * The admin extension's whole data-access surface: reads the queue, the budget counter, the durable
 * run-history files (INT-RUN-HISTORY-FILE-CONTRACT, admin is the named consumer), the settings overlay
 * (INT-CONFIG-OVERLAY-CONTRACT), and the unified `triggers.json` for display.
 *
 * Every function takes injected dependencies (`fs`, `makeQueueFn`, `redisFn`, ...) with real defaults, so
 * the tests run fully offline against fakes and production uses the worker's own helpers unchanged. The
 * key derivations and validators are IMPORTED from the worker, never re-implemented, so the admin and the
 * worker cannot drift on the budget key, the settings contract, or the id sanitiser.
 *
 * Reads plus a small set of explicit writes: most functions are side-effect-free (the budget read is a
 * plain GET, never reserveBudget / INCR / EXPIRE; the settings read never writes), and the writes are
 * few and named -- `setQueuePaused`, `writeSettings`, and the one gated `enqueueDispatchRun`. A viewer
 * degrades: an unreachable queue or an absent file returns a discriminated `{ unreachable }` /
 * `{ missing }` rather than throwing to the command handler.
 */

import { loginsAskedOf } from "@edgehero/pi-dispatch/login-choice";
import { onlyLoginsAskedOf, validateLoginGroups } from "@edgehero/pi-dispatch/login-limits";
import { readTriggerEgress } from "./read-trigger-egress.mjs";
import { watchDurationMs, WATCH_ID_RE as WATCH_RULE_ID_RE } from "@edgehero/pi-dispatch/watch-contract";
import { makeWatchStore } from "@edgehero/pi-dispatch/watch-store";
// Issue #1097: the dispatchers block joined with its state (dispatchers-view.mjs).
import { dispatcherDayCap, makeDispatchersService } from "./dispatchers-view.mjs";
// Issue #834: the merge gate's decisions (merge-gate-view.mjs).
import { makeMergeGateService } from "./merge-gate-view.mjs";
// Issue #1581: whether main works, and the merges that wait for it (main-check-view.mjs).
import { makeMainCheckService } from "./main-check-view.mjs";
import { makeWorkSetService } from "./work-set-view.mjs";
import { makeOutcomeService } from "./outcome-view.mjs";
import { makeProgressService } from "./progress-view.mjs";
import { makeWeekService } from "./week-view.mjs";
import { readRunsEver } from "@edgehero/pi-dispatch/runs-ever";
import { declaredPlans } from "@edgehero/pi-dispatch/declared-plans";
import { automationRows } from "@edgehero/pi-dispatch/run-automation";
import { activeFollowUpOf } from "./follow-up-words.mjs";
import { makeWorkService, readWorkLanes } from "./work-view.mjs";
import { makeFollowUpTotals } from "./follow-up-view.mjs";
import { locksGivenBack } from "./file-form-fields.mjs";
import { finishDigest, finishWith } from "@edgehero/pi-dispatch/finish-line";
import { makeQuestionPauseStore } from "@edgehero/pi-dispatch/question-pause";
import { WORK_FORGE_ITEM_RE, WORK_ITEM_RE, makeWorkStore } from "@edgehero/pi-dispatch/work-record";
import { makeRoadmapService } from "./roadmap-view.mjs";
import { makeGoalsService } from "./goals-service.mjs";
import { makeGoalsDraftService } from "./goals-draft-view.mjs";
import { makeProjectViewsService } from "./project-views.mjs";
import { makeHealthReads, ownProbes } from "./health-view.mjs";
import { makeNewTaskService } from "./new-task-view.mjs";
import { makePartsDraftService } from "./parts-draft-view.mjs";
import { makePlanDraftService } from "./plan-draft-view.mjs";
import { makeStepsDraftService } from "./steps-draft-view.mjs";
import { makeTaskDraftService } from "./task-draft-view.mjs";
import { makeTaskPictureService } from "./task-picture-view.mjs";
import { makeSameTaskService } from "./same-task-view.mjs";
import { makeTodoTaskService } from "./todo-task-view.mjs";
import { makeFolderTaskService } from "./folder-task-view.mjs";
import { itemOfFolderJob, localItemOfRecord, parseLocalItem } from "@edgehero/pi-dispatch/local-item";
import { folderAnswerRefusal } from "./folder-question.mjs";
import { MODEL_WHY, providerFailureOf } from "@edgehero/pi-dispatch/model-failover-protocol";
import * as nodeFs from "node:fs";
import { declaredLocks, queuedByEntries } from "@edgehero/pi-dispatch/triggers-file";
import { makeFaultStore } from "@edgehero/pi-dispatch/fault-store";
import { makeAwayReads } from "./away-reads.mjs";
import { faultLogin, faultRows, repairedRows, faultSettingsOf } from "./faults-view.mjs";
import { LOCK_HOLDER_JOB_RE, holderOf, lockClaimKey, lockFactsKey, lockQueueKey } from "@edgehero/pi-dispatch/named-locks";
import { FORK_THINKING_LEVELS } from "@edgehero/pi-dispatch/fork-job";
import { validateFollowUp } from "@edgehero/pi-dispatch/follow-up";
import { classMode, grantMerges, modeClassesOf } from "@edgehero/pi-dispatch/merge-grant";
import { grantDigestOf } from "./grant-digest.mjs";
import { lastFollowUpNow, makeFollowUpAsks } from "@edgehero/pi-dispatch/follow-up-asks";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { GIT_READ_FLAGS, gitFolderEnv, gitReadLimits } from "@edgehero/pi-dispatch/git-hardening";
import { join, delimiter, sep, isAbsolute, resolve as resolvePath } from "node:path";
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { ARTIFACTS_FILES_DIR, ARTIFACTS_MANIFEST, ARTIFACTS_MANIFEST_MAX_BYTES, ARTIFACT_NAME_RE, RESIDENT_PAGES_STORE, artifactFilesOf, artifactRunDirOf, artifactsManifestOf, askPicturesDirOf, recordedArtifacts, residentPagesDirOf, residentPagesManifestOf, weekPictureDirOf } from "@edgehero/pi-dispatch/artifacts-record";
import { ARTIFACTS_READ_MS, keptAhead, keptOrder, listKeptFiles, openHostArtifactTransfer, readHostArtifactsList, readHostArtifactsManifest } from "@edgehero/pi-dispatch/artifacts-channel";
import { DEFAULT_VALKEY_URL, artifactsDirPath, logsDirPath, defaultSandboxDir, delimitedList, workerName, CHAIN_DEPTH_MAX_DEFAULT, CHAIN_MAX_PER_JOB_DEFAULT, WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { JOB_IDLE_MINUTES_DEFAULT, JOB_STALL_MINUTES_DEFAULT } from "@edgehero/pi-dispatch/job-limit-rules";
import { settingsFilePath, readOverlay, readOverlayDocument, writeOverlay, KNOWN_KEYS, OPERATOR_ONLY_KEYS } from "@edgehero/pi-dispatch/runtime-settings";
import { DOLLAR_ENV_NAMES, DOLLAR_SETTING_KEYS, checkDollarInvariant, effectiveCostCapMicros, formatMicros } from "@edgehero/pi-dispatch/money";
import { DEFAULT_MAX_TURNS, NO_LIMIT, isNoLimit, isTurnLimit, turnLimitOf } from "@edgehero/pi-dispatch/no-limit";
import { readResidentAuditCopy, readResidentAuditHosts } from "@edgehero/pi-dispatch/resident-view";
import { makeResidentMessages, residentMessageView, residentMessagesVersionKey } from "@edgehero/pi-dispatch/resident-messages";
import { askStands, makeQuestionStore, publicQuestion, QUESTION_FINISHED_TTL_MS, questionChoicesOf, questionRequestOf, questionReturnedOf, questionStateForRun, questionTodoOf, residentQuestionWordsOf } from "@edgehero/pi-dispatch/question-record";
import { questionSetOf } from "@edgehero/pi-dispatch/question-set";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { questionCueWords } from "@edgehero/pi-dispatch/question-contract";
import { FORGE_TOKEN_SOURCES, countedCredentials } from "@edgehero/pi-dispatch/job-credentials-record";
import { parseRelayField } from "@edgehero/pi-dispatch/model-relay-field";
import { FORGE_TOKEN_ENDS } from "@edgehero/pi-dispatch/forge-token-end";
import { relayOfRecord } from "@edgehero/pi-dispatch/model-relay-record";
import { recordedAgent, recordedAgentLacks, recordedPlanUsed, recordedRefusedTools, lacksOfRecord, needsOfRecord, questionRecordOf, requestRecordOf, modelRolesTelemetryOf, recordedLogins, roleChoiceOf, approvalRecordOf, recordedMainCredential, BUNDLE_SKIPPED_REASONS, LIVE_SKIPPED_REASONS, OPENSHELL_RULE_HOSTS_MAX, RECOVER_SKIPPED_REASONS, STEER_SKIPPED_REASONS, recordedBundle, recordedSecretFiles, recordedCheckpoints, recordedOpenshell, recordedPrivateEndpoints, recordedSecretsProfile, recordedRecovered, makeReadRecord, recordedRecoveryOf, sanitizeJobId, targetFor, queuedAtOf, UNREADABLE_RECORD } from "@edgehero/pi-dispatch/run-history";
import { LOADED_BASE_SHA_RE } from "@edgehero/pi-dispatch/loaded-record";
import { pendingFactsOf, QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { signerOf } from "@edgehero/pi-dispatch/console-answer";
import { FORGE_MCP_SERVER_NAME, MCP_DESCRIPTION_MAX_CHARS, MCP_SERVER_NAME_RE, mcpServerWhere, readOverlayMcp } from "@edgehero/pi-dispatch/mcp-config";
import { mcpSignInsField, parseMcpSignIns } from "@edgehero/pi-dispatch/mcp-sign-in-view";
import { dayKey, weekKey, monthKey, tokenDayKey } from "@edgehero/pi-dispatch/budget";
import { heldPauseWindows, parsePauseWindows, pauseWindowsText } from "@edgehero/pi-dispatch/pause-windows";
// What this console says and skips for state a newer pi-dispatch wrote (issue #761): one leaf, shared with the console.
import { coreRecordOf, fromNewerRelease, NEWER_RECORD_MODEL_NOTE, NEWER_RECORD_SENTENCE, newerSkippedSentence, pauseWindowsNewerRefusal, readableRecords, shownRecord } from "./newer-release.mjs";
export { coreRecordOf, fromNewerRelease, NEWER_RECORD_MODEL_NOTE, NEWER_RECORD_SENTENCE, newerSkippedSentence, pauseWindowsNewerRefusal, readableRecords, shownRecord };
// The scoped-limits validator is shared for the anti-drift reason the pause/subscriptions ones are: the
// write goes through the exact parser the worker boot-loads, so the sides cannot disagree on the schema.
import { danglingProjectRows, dollarKeyPrefixFor, isModelScope, isProjectScope, parseScopedLimits, scopeDollarKeyPrefix, scopedLimitsVersionFor, scopeKeyPrefix, USD_LIMIT_FIELDS } from "@edgehero/pi-dispatch/scoped-limits";
// The projects parser, for the same anti-drift reason: a `project:<id>` row is written only when the id is a project the
// worker would load (issue #499 part B).
import { compareVersions } from "@edgehero/pi-dispatch/updates";
import { PROJECT_ID_RE, RESERVED_PROJECT_IDS, followUpsBackOn, mergeShadowFreed, followUpsOptedOut, parseProjects, projectOf, projectsVersionFor, projectWordsUnseen, storedAnySite, storedCouncil, storedGoal, storedLogins, storedOnlyLogins, storedEgress, storedProgress, storedTaskKinds, storedRoadmap } from "@edgehero/pi-dispatch/projects";
import { BUNDLE_FORMATS, parseSecretBundleProfiles, parseSecretProfiles, withinRoots } from "@edgehero/pi-dispatch/secret-profiles";
import { RUN_AGENT_NAMES, agentJobsOf } from "@edgehero/pi-dispatch/agents";
import { ABSENT, BACKEND_NAMES, BACKENDS, CREDENTIAL_CUSTODY, OBSERVATIONS, OPENSHELL_BACKENDS, PROPERTY_NAMES, SERVES, UNATTRIBUTED_BACKEND, declarationOf, effectiveWord, meets, isDeclaration, parseBackendList, parseHostBackends, servesOf } from "@edgehero/pi-dispatch/backends";
import { automationIndex, automationOfRun } from "@edgehero/pi-dispatch/run-automation";
import { localEventDigest } from "@edgehero/pi-dispatch/local-event";
import { readLocalEventStatus } from "@edgehero/pi-dispatch/local-event-store";
import { requestNow, sitesStillOpen, todoNow } from "./egress-answer.mjs";
import { withTools } from "./tool-hosts.mjs";
import { anySiteHeld, everyoneListsOf, listsOf, makeRefusedRead, openedOn, refusedCountsOf, refusedFloorOf, refusedFor } from "./egress-view.mjs";
import { reachedKeyFor, readRefusals, readRunRefusals } from "@edgehero/pi-dispatch/egress-refusals";
import { automationName, automationNameProblem } from "@edgehero/pi-dispatch/automation-name";
import { readPollerStatus } from "@edgehero/pi-dispatch/poller-status";
import { readReceiverStatus } from "@edgehero/pi-dispatch/receiver-status";
import { OWN_START_TYPES, lockNames, repositoryLockDisplay, asWritten, parseTriggers, parseTriggersDocument, sourceForgeOf, LOCAL_EVENT_DEBOUNCE_DEFAULT, TRIGGERS_FILE_VERSION, triggersFileNewer, triggersFileVersionProblem } from "@edgehero/pi-dispatch/triggers";
// The allocation envelope, the plan module and the applied split (issue #504 part C), the worker's own: the admin judges an
// envelope with the parser the worker boots with, and applies or reverts a plan through the worker's `applyPlan` and
// `revert`, so the ladder, the step and the compare-and-set are one implementation.
import { ENVELOPE_VERSION, envelopeDigest, parseEnvelope } from "@edgehero/pi-dispatch/envelope";
import { OTHER, PLAN_VERSION, envelopeEntries, scopeRef } from "@edgehero/pi-dispatch/priorities";
import { ALLOC_EXPECTED_KEY, ALLOC_LOG_KEY, ALLOC_PLAN_KEY, makeAllocationAudit, makeAllocationState, parseState } from "@edgehero/pi-dispatch/allocation";
import { PORTFOLIO_EVIDENCE_KEY, parsePortfolioEvidence } from "@edgehero/pi-dispatch/portfolio-evidence";
import { DOLLAR_KEY_PREFIX, beginCounterRestore as beginRestore, raiseWindowCounter } from "@edgehero/pi-dispatch/dollar-budget";
import { plannedJob, splitInForce, tightestOf, windowsOf, withRoles } from "./dollars-left.mjs";
import { removeHeldJob, requestCancel, withdrawCancel } from "@edgehero/pi-dispatch/cancel-state";
import { makeRunBudgetLedger } from "@edgehero/pi-dispatch/run-budget-ledger";
import { RECOVERY_CAP, recoveryJobId, runIdOf } from "@edgehero/pi-dispatch/recovery-queue";
import { STEER_ID_RE, STEER_MODES, STEER_SOURCES, STEER_STATES, isOpen as steerIsOpen, listInboxPublic } from "@edgehero/pi-dispatch/steer-inbox";
import { HELD_SET, jobKey, pruneHeld, WAIT_ANSWER_PREFIX, WAIT_ANSWERS, WAIT_PROFILE_FIELD_RE } from "@edgehero/pi-dispatch/wait-state";
import { deferredSourceReadable, deferredStartSourceText } from "@edgehero/pi-dispatch/deferred-start";
// Why a waiting job waits (issue #737): the worker's closed vocabulary and the rules each field of its record is held to,
// from the leaf the worker writes with, so the reader and the writer cannot drift on the key, a field or a bucket.
import { DEFER_BLOCKER_FIELDS, DEFER_BUCKETS, DEFER_FIELDS, DEFER_HOST_RE, DEFER_PROJECT_RE, DEFER_TIME_MAX_MS, WAITING_DUE_GRACE_MS, deferKey, parseDefer, recordMatchesDue } from "@edgehero/pi-dispatch/defer-reasons";
export { WAITING_DUE_GRACE_MS };
import { JOB_FIELD, META_FIELD, QUEUE_KEY, SCHEDULER_ID_MAX, SCHEDULER_ID_RE, SCHEDULER_JOB_PREFIX, cronRunOf, dueOfScore, isPausedFlag, isSchedulerNext, jobKeyOf, leftBehind, queueKeyOf, refusedBeforeScript } from "@edgehero/pi-dispatch/bullmq-internals";
// The subscriptions validator is shared for the same anti-drift reason: the admin prices finished runs
// against the exact schema the file declares, and re-deriving it here is how the two would disagree.
import { parseSubscriptions, SUBSCRIPTIONS_VERSION } from "@edgehero/pi-dispatch/subscriptions";
import { parseConnection, makeRedisClient, onValkeyError, killSwitchValkeyUrls, passwordDeclinedOf, refusedDatabaseOf, replyErrorCode, urlShown, useValkeyContext, valkeyContextFromKeys, VALKEY_COMMAND_TIMEOUT_MS, VALKEY_CONTEXT_KEYS, replyErrorClass, REPLY_CODES_BY_CLASS, REPLY_CODES_OF_CREDENTIALS } from "@edgehero/pi-dispatch/connection";
import { pointerState } from "./deployment-pointer.mjs";
import { COUNCIL_LISTED, makeCouncilStore } from "@edgehero/pi-dispatch/council-record";
import { makeCouncilSwitches } from "@edgehero/pi-dispatch/council-decide";
import { HELD_RUNTIMES, HELD_WORDS, HOST_SET, UNREAD_HOSTS_MAX, hostErrorsShown, hostKey, parseHostNames, parseHostRequests, readLiveHosts } from "@edgehero/pi-dispatch/host-registry";
import { parsePlainSettings } from "@edgehero/pi-dispatch/plain-settings";
import { makeNotifySwitch } from "@edgehero/pi-dispatch/notify-switch";
import { parseHostDescription } from "@edgehero/pi-dispatch/host-labels";
import { overlayHasExtensions } from "@edgehero/pi-dispatch/host-loads";
import { readDoctorResults } from "@edgehero/pi-dispatch/doctor-results";
import { CAPACITY_WINDOWS, computeCapacity } from "@edgehero/pi-dispatch/capacity";
import { readOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { readCapacityRecords, recordsWholeFrom } from "@edgehero/pi-dispatch/capacity-records";
import { capacityText, deploymentFacts, onlyHost } from "@edgehero/pi-dispatch/capacity-cli";
import { parseCpus, parseMemory, resolveJobSize } from "@edgehero/pi-dispatch/job-size";
import { triggerSizeShown } from "./trigger-size-shown.mjs";
import { projectFlows, sizedTriggers } from "@edgehero/pi-dispatch/trigger-projects";
import { projectBudgetRow, publishedBudget } from "@edgehero/pi-dispatch/host-budget";
import { flowCallWords, peakSeries, refusalWords, sizeRefusal, suggestSize, suggestionCall, suggestionEvidence } from "@edgehero/pi-dispatch/size-suggest";
import { readSizingRecords } from "@edgehero/pi-dispatch/size-records";
import { QUEUE, makeQueue, enqueueLocalJobReporting, swallowedRunSentence, fleetQueueNames, hostQueueName, discoverHostQueuesReporting, unionQueueNames, consoleQueueConnection, closeWithin } from "@edgehero/pi-dispatch/queue";
import { RUNS_INDEX, RUNS_INDEX_MAX, UNREAD_RECORD, hostsIn, mergeRuns, readMirroredPage, readMirroredRecord, readMirroredRuns } from "@edgehero/pi-dispatch/run-mirror";
import { runMirrorMaxRunsOf } from "@edgehero/pi-dispatch/retention";
import { itemClosedExempt } from "@edgehero/pi-dispatch/item-closed";
import { stallKey } from "@edgehero/pi-dispatch/scheduler-stall-guard";
import { askerEntryOf, isTriggersJob, makeParkedApprovalJudge, makePickupFileGates } from "@edgehero/pi-dispatch/pickup-file-gates";
import { APPROVAL_END_PREFIX } from "@edgehero/pi-dispatch/approval-runtime";
import { answerStartsChecked, approvalFirstOf, changeUndone } from "@edgehero/pi-dispatch/approval-first";
import { makeProtectedChangeStore } from "@edgehero/pi-dispatch/protected-change-store";
import { APPROVAL_DUE_KEY, APPROVAL_OPEN_SINCE, againOf, approvalCarried, approvalChoicesOf, approvalTargetKey, changeOf, makeApprovalStore } from "@edgehero/pi-dispatch/approval-state";
import { expectRefusal } from "@edgehero/pi-dispatch/file-expect";
import { modelFrom, outcomesEnabled, providerFrom, jobImageFrom, allowedModelsFrom, githubServedByServe, githubTriggerTransports, maxTurnsFrom } from "@edgehero/pi-dispatch/config";
import { parseSandboxes, parseBudgetFrom, parseCpuReserve } from "@edgehero/pi-dispatch/host-telemetry";
import { parseJobsMore, parseLiveJobs } from "@edgehero/pi-dispatch/live-jobs";
import { CAP_SECRET, parseCaps } from "@edgehero/pi-dispatch/capabilities";
import { sessionKeyOfRecord } from "@edgehero/pi-dispatch/session-key";
// The live transcript's key, kinds, outcomes and tool charset (issue #643), the worker's own, so the reader and the
// publisher cannot drift on the stream's contract.
import { LIVE_CALL_RE, LIVE_KINDS, LIVE_LINE_MAX, LIVE_MS_MAX, LIVE_OUTCOMES, LIVE_PRIORS, LIVE_SKILL_NAME_RE, LIVE_SKILL_TIERS, LIVE_TOOL_RE, liveKeyFor } from "@edgehero/pi-dispatch/live-transcript";
import { makeTranscriptFiles } from "./transcript-files.mjs";
// The progress key and its caps (issue #644), the worker's own, for the same reason.
import { COMMENT_ID_RE, PROGRESS_COUNT_MAX, PROGRESS_MAX_BYTES, PROGRESS_NOTE_MAX, PROGRESS_PHASE_MAX, PROGRESS_PHASES_MAX, PROGRESS_RECENT_MAX, PROGRESS_RUNNING_MAX, parseStepsKey, progressKeyFor, stepsKeyFor } from "@edgehero/pi-dispatch/run-progress";
import { noStepKeyFor, noStepText, parseNoStep } from "@edgehero/pi-dispatch/no-step";
import { messageAuthorOf, parseRunMessages, runMessagesKeyFor } from "@edgehero/pi-dispatch/run-messages";
import { readRunSpent } from "@edgehero/pi-dispatch/run-spent";
import { TOOL_LOG_CALL_MAX_BYTES, TOOL_LOG_FAILED_MAX, TOOL_LOG_SKILLS_MAX, TOOL_LOG_VERSION, toolLogKeyFor } from "@edgehero/pi-dispatch/run-tool-log";
import { readFlowGate, aiTriggerAllows, SKILL_NAME_RE } from "@edgehero/pi-dispatch/flow-gate";
import { makeSkillReads } from "@edgehero/pi-dispatch/skill-asks";
import { councilFlagged, councilIdOfRow, makeCouncilReads } from "./council-view.mjs";
import { listedFacts, listSkills } from "@edgehero/pi-dispatch/skill-listing";
import { readingTime, skillFileOf } from "@edgehero/pi-dispatch/skill-file";
import { CHANGES_NOT_KNOWN, gitDirty, localRepoProblem } from "@edgehero/pi-dispatch/git-dirty";
import { DISPATCH_RUN_COUNT_SCRIPT, DISPATCH_RUN_TTL_SECONDS, dispatchRunHourKey, folderUnderRoots } from "@edgehero/pi-dispatch/dispatch-run";
import { PACKAGES_SUBDIR, STAGE_MANIFEST, readStageManifest, readStagedSkills } from "@edgehero/pi-dispatch/packages";
// The skill enumeration reuses the worker's OWN listing parsers (issue #54), the same anti-drift rule
// as parseTriggers/readOverlay above: selectEntries keeps only regular blobs at allowed paths, and
// keepOnlyDeclaredSkills drops a subtree that declares no SKILL.md -- re-deriving either here is how
// the graph would show a skill the job path can never materialise.
import { checkLimits, selectEntries, keepOnlyDeclaredSkills, PI_LIMITS } from "@edgehero/pi-dispatch/materialize";
import { FORGES, RUN_KINDS, isForgeKind, parseSemanticItem, semanticItemOfId } from "@edgehero/pi-dispatch/forges";
import { hasControls, scrubControls } from "./panel.mjs";
import { RUN_MODEL_RE, RUN_PROVIDER_RE, localEventFilterValue, parseRunFilter, runMatches, runVenueOf, triggerFilterValueOf, triggerValueOf } from "./run-filter.mjs";
import { TIMES_KEPT } from "@edgehero/pi-dispatch/task-times";
import { recordMatchesTrigger } from "./trigger-match.mjs";
import { cronJobId, forgeTriggerMismatch, isCronTriggerOf, isForgeTriggerOf, mainRunOf, queuedByRows, recordTypeMatches } from "@edgehero/pi-dispatch/trigger-identity";
// The two pure text scanners live in graph-model.mjs (the pure side of the graph feature); this module
// supplies them bytes, never the other way around -- the dependency points read-model -> graph-model.
import { parseSkillMeta, findSiblingMentions, findLoopHints, triggerMatchLabel } from "./graph-model.mjs";
import { meteredRunMicros, recordCreditMicros, repoOfTarget } from "./costs.mjs";
import { modelsInUse } from "./spend-data.mjs";
import { readAppliesNow } from "./applies-view.mjs";
import { deploymentDollarCaps, dollarWindowRows, dollarWindowSpecs, dollarWindowsSinceMs } from "./dollar-windows.mjs";
// Issue #471: the ONE resolver of a deployment's service keys, shared with `doctor` (the package boundary allows it: the
// admin already takes its config helpers from the worker the same way).
import { deploymentServiceEnv } from "@edgehero/pi-dispatch/service-env";
import { BUNDLE_SKIPPED_TEXT, LIVE_SKIPPED_TEXT, STEER_SKIPPED_TEXT } from "@edgehero/pi-dispatch/reason-catalog";
// Issue #710: what counts as a refusal on the overview is what both surfaces call one; issue #737: a failure too.
// A record reason as every surface carries it (issue #737): `recordReason`, the worker's own token charset (its
// import-free leaf), else null. The one door: no reader here hands out a record's reason another way.
import { erroredReadWords, OUTCOME_KEYS, OUTCOME_WORDS, outcomeKey, outcomeWord, recordReason, rowNumber, SWITCH_READ_UNKNOWN } from "./words.mjs";
import { outcomeNote } from "./loaded-words.mjs";
import { noLimitFacts } from "./no-limit-words.mjs";

// Re-exported so the command layer reaches the key contract through the admin's single worker-coupling
// funnel, never re-deriving the five known keys.
export { KNOWN_KEYS };

/**
 * Resolve the paths and URLs the admin reads, from `env` alone. Mirrors the worker's own defaulting
 * (`|| default` so an empty string falls back) but deliberately NEVER calls `loadConfig`: like the CLI
 * kill switch (cli.mjs:80-88), the admin must work when the worker's GitHub auth or other env is broken,
 * so it depends only on the handful of variables it actually reads.
 */
/**
 * A file's bytes (a string unless `raw`), opened read-only without following a link, refused (null) when it is not a
 * regular file or is larger than `max`; throws the open's own error (ENOENT included) for the caller to name. Issue #920's
 * artifacts reads, the history reader's posture (`worker/src/history-reader.mjs`).
 */
function readBoundedFile(path, max, { raw = false } = {}) {
  const fd = nodeFs.openSync(path, nodeFs.constants.O_RDONLY | nodeFs.constants.O_NOFOLLOW);
  try {
    const st = nodeFs.fstatSync(fd);
    if (!st.isFile() || st.size > max) return null;
    const bytes = Buffer.alloc(st.size);
    let read = 0;
    while (read < bytes.length) {
      const n = nodeFs.readSync(fd, bytes, read, bytes.length - read, read);
      if (n === 0) break;
      read += n;
    }
    if (read !== bytes.length) return null;
    return raw ? bytes : bytes.toString("utf8");
  } finally {
    nodeFs.closeSync(fd);
  }
}

export function resolvePaths(env = process.env) {
  return {
    valkeyUrl: env.VALKEY_URL ?? DEFAULT_VALKEY_URL,
    logsDir: logsDirPath(env),
    settingsFile: settingsFilePath(env),
    // Cwd defaults match what `pi-dispatch init` scaffolds (and, since issue #80, what the receiver
    // reads), so a deployment folder works without env wiring when pi is launched from it. The old
    // `deploy/…` defaults pointed at the repo's committed EXAMPLE files — right only from a checkout
    // root, and silently wrong (demo triggers) everywhere else.
    //
    // NOT derived from the worker's `pauseWindowsFilePath`/`scopedLimitsFilePath`, and the difference is
    // the point rather than drift (checked for issue #384). Those return `env.X ?? null`, because a WORKER
    // that has not been pointed at a pause-windows file must not start honouring one, least of all a file
    // that stops paid work. The PANEL has the opposite duty: it has to show and edit something, and a
    // deployment folder is where `init` puts these files. Both use `??`, so an EMPTY value survives in
    // both -- which for the worker is the boot refusal doctor now fails on, and here is a path of `""`
    // that simply does not load.
    triggersPath: env.PI_TRIGGERS_FILE ?? "./triggers.json",
    pauseWindowsPath: env.PI_PAUSE_WINDOWS_FILE ?? "./pause-windows.json",
    scopedLimitsPath: env.PI_SCOPED_LIMITS_FILE ?? "./scoped-limits.json",
    // Issue #499: the projects file, with the same cwd default as its siblings (what `init` scaffolds).
    projectsPath: env.PI_PROJECTS_FILE ?? "./projects.json",
    // The projects file AS THE WORKER READS IT, for judging a scoped-limits `project:<id>` row (issue #499 part B): null
    // when the key is unset, which the worker reads as no projects. Not the panel's cwd default above, which would let
    // the panel accept a row against a file the worker never loads.
    projectsFile: env.PI_PROJECTS_FILE ?? null,
    // Issue #504 part C: the allocation envelope AS THE WORKER READS IT, `projectsFile`'s rule: null when the key is
    // unset, which the worker reads as no envelope and no delegation. No cwd default: an envelope the worker never
    // loads is not one the panel may show or write.
    envelopeFile: env.PI_ENVELOPE_FILE ?? null,
    subscriptionsPath: env.PI_SUBSCRIPTIONS_FILE ?? "./subscriptions.json",
    // The operator's global pi overlay dir (REQ-GLOBAL-PI-OVERLAY), where the staged third-party pi
    // packages live under `packages/`. `|| null` so unset AND empty both read as "no overlay" -- the
    // normal deployment, in which no trigger can arm any package.
    globalPiDir: env.PI_GLOBAL_PI_DIR || null,
    captureJobLogs: env.PI_CAPTURE_JOB_LOGS === "1",
    // Swap the panel's box-drawing/sparkline glyphs for plain ASCII (glyph-width-hostile terminals).
    // Resolved here like every other env read; panel.mjs itself stays env-free -- the extension entry
    // point flips its `setGlyphs` switch from this value before anything renders.
    asciiGlyphs: env.PI_DISPATCH_ASCII === "1",
    // REQ-RESURRECTABLE-SANDBOX: where finished runs' directories are retained, and for how long. Read
    // from env for the same reason as everything above -- never loadConfig. The `0` here means retention
    // OFF (the panel then says so rather than offering a key that always refuses), which is the opposite
    // of the log/session sentinels; worker/src/config.mjs carries the full reasoning.
    sandboxDir: env.PI_SANDBOX_DIR || defaultSandboxDir(env),
    // Issue #920: where this host keeps forge jobs' artifacts (INT-ARTIFACTS-STORE-CONTRACT), the worker's own rule.
    artifactsDir: artifactsDirPath(env),
    sandboxRetentionHours: parseNonNegInt(env.PI_SANDBOX_RETENTION_HOURS, 24),
    sandboxIdleMinutes: parseNonNegInt(env.PI_SANDBOX_IDLE_MINUTES, 30),
    // The two dispatch_run bounds the extension enforces producer-side, read DIRECTLY from env (never
    // loadConfig, which throws on unrelated GitHub-auth problems). `delimitedList`/`nonNegativeInt` were
    // private to the worker's config when this was written, so the same shapes are reimplemented here; both
    // are exported now (`nonNegativeInt` since #880, for the poller). Default roots [] fails
    // closed: no folder passes the allowlist, so an AI-invoked dispatch_run refuses everything
    // (DES-AI-TRIGGER-FLOW-GATE). Default per-hour cap 3 (DES-ADMIN-VIA-PI-EXTENSION).
    dispatchRunRoots: (env.PI_DISPATCH_RUN_ROOTS ?? "")
      .split(delimiter)
      .map((s) => s.trim())
      .filter(Boolean),
    dispatchRunPerHour: parseNonNegInt(env.PI_DISPATCH_RUN_PER_HOUR, 3),
    // The per-scheduler stall threshold, mirrored from the worker's PI_SCHEDULER_STALL_MAX (default 2) so the
    // cron drill-in can show `stalls n/threshold`. Read directly from env for the same reason as above.
    schedulerStallMax: parseNonNegInt(env.PI_SCHEDULER_STALL_MAX, 2),
    // The chain caps the graph states (issue #54), on the schedulerStallMax pattern: env read directly
    // (never loadConfig), DEFAULTS imported from the worker so there is no second literal to drift --
    // a graph printing "depth <= 1" while the worker enforces 2 would be the exact dishonesty the
    // GRAPH view exists to remove.
    chainDepthMax: parseNonNegInt(env.PI_CHAIN_DEPTH_MAX, CHAIN_DEPTH_MAX_DEFAULT),
    chainMaxPerJob: parseNonNegInt(env.PI_CHAIN_MAX_PER_JOB, CHAIN_MAX_PER_JOB_DEFAULT),
    // Issue #761: the shared run index's cap the workers trim to (PI_RUN_MIRROR_MAX_RUNS), which bounds how many of this
    // host's own run files the local index holds (`makeLocalRunIndex`), so the runs page reaches as far back here as the
    // mirror does. LENIENT (`runMirrorMaxRunsOf`, the worker's own bounds): a value out of bounds is the default here,
    // because this function never throws and the worker already refused to start on it (doctor names the key).
    runMirrorMaxRuns: runMirrorMaxRunsOf(env.PI_RUN_MIRROR_MAX_RUNS).value,
  };
}

/**
 * The four files `pi-dispatch init` scaffolds, whose presence together marks a directory as a deployment folder
 * (`detectDeployment`'s "cwd" state). Spelled once. NOT a licence to read that folder's `.env` (issue #471, gate round
 * 1): a repository can commit all four.
 */
export const DEPLOYMENT_SCAFFOLD_FILES = Object.freeze([".env", "triggers.json", "pause-windows.json", "subscriptions.json"]);

/**
 * Issue #471: the keys `resolvePaths` and the panel read that the deployment's SERVICE reads from its `.env`: paths,
 * URLs and numbers, the worker's and receiver's own settings. The panel resolved every one of them from the environment
 * pi was started in, so a deployment whose `.env` set PI_LOGS_DIR or VALKEY_URL showed another directory's history or
 * another queue while the service ran its own (`OQ-038` recorded the sandbox half). NOT the capability-shaped keys:
 * PI_BACKENDS, PI_BACKEND_FLOOR, PI_EGRESS, PI_EGRESS_PROXY, DOCKER_HOST and PI_DISPATCH_RUN_ROOTS stay this process's
 * own on purpose (`OQ-038`, `INT-DEPLOYMENT-POINTER-CONTRACT`), and so do the panel's own settings (PI_DISPATCH_*).
 */
export const PANEL_SERVICE_KEYS = Object.freeze(["VALKEY_URL", "PI_LOGS_DIR", "PI_SETTINGS_FILE", "PI_TRIGGERS_FILE", "PI_PAUSE_WINDOWS_FILE", "PI_SCOPED_LIMITS_FILE", "PI_PROJECTS_FILE", "PI_ENVELOPE_FILE", "PI_CONSOLE_TOKENS_FILE", "PI_GLOBAL_PI_DIR", "PI_SANDBOX_DIR", "PI_SANDBOX_RETENTION_HOURS", "PI_SANDBOX_IDLE_MINUTES", "PI_ARTIFACTS_DIR", "PI_CAPTURE_JOB_LOGS", "PI_SCHEDULER_STALL_MAX", "PI_CHAIN_DEPTH_MAX", "PI_CHAIN_MAX_PER_JOB", "PI_RUN_MIRROR_MAX_RUNS", "PI_LOG_RETENTION_DAYS", "PI_WORKER_NAME", "PI_CONSOLE_LISTEN", "PI_CONSOLE_BIND_PUBLIC", "PI_SESSIONS_DIR", "PI_SECRET_BUNDLES", "PI_SECRET_PROFILES", "PI_SECRET_RESOLVER_ROOTS", "PI_HEALTH_PROBES", "PI_AUTH_CONNECTIONS_FILE", "PI_AUTH_STORE_DIR", "TMPDIR", "TEMP", ...Object.values(DOLLAR_ENV_NAMES)]);
// The console's address (the insights move to the console): `/dispatch insights` and the `i` key print the spend
// screen's URL from the PI_CONSOLE_LISTEN the console itself reads from this `.env` (`console/link.mjs`).
// The session store (issue #647, part 2): `/dispatch chat` forks a finished run from the PI_SESSIONS_DIR the worker
// writes, which in a pointer deployment is set in this `.env`, so it is a path key below too.
// The bundle resolvers (issue #704, PI_SECRET_BUNDLES, and PI_SECRET_RESOLVER_ROOTS, which bounds the overlay's): the
// bundles view says whether this deployment declares the profile a bundle names and whether an overlay one sits inside
// the roots, and in a pointer deployment those are the `.env`'s lines. DISPLAY ONLY, which is why it may come from the
// file where the capability keys (OQ-038) may not: the panel never runs a resolver, it only says one is declared.
// PI_SECRET_PROFILES (issue #712) for the same reason and under the same limit: the profiles lists name the env-declared
// profiles beside the overlay's, and a profile add refuses a name the env already declares (the worker reads a name in
// both sources as ambiguous). DISPLAY ONLY too, and still not a capability key in OQ-038's sense: the panel never runs
// the resolver it names.
// PI_HEALTH_PROBES (issue #1316) under the same limit: an operator reads which script this machine's probe is, and only
// the worker runs one.
// The dollar settings (issue #501) are among them: `dispatch_set`'s confirm states a dollar key's effective value, and
// in a pointer deployment the cap the worker runs under lives in the deployment's `.env`, not in pi's environment.
// Of those, the paths: a relative one in `.env` is relative to the service's working directory, the deployment folder.
const PANEL_PATH_KEYS = new Set(["PI_LOGS_DIR", "PI_SETTINGS_FILE", "PI_TRIGGERS_FILE", "PI_PAUSE_WINDOWS_FILE", "PI_SCOPED_LIMITS_FILE", "PI_PROJECTS_FILE", "PI_ENVELOPE_FILE", "PI_CONSOLE_TOKENS_FILE", "PI_GLOBAL_PI_DIR", "PI_SANDBOX_DIR", "PI_ARTIFACTS_DIR", "PI_SESSIONS_DIR", "TMPDIR", "TEMP"]);

/**
 * Issue #471: the environment `resolvePaths` should see, by the rule `doctor` judges the service by
 * (`resolveServiceEnv`): pi's own value where the operator exported one, else the deployment `.env`'s from a line the
 * service's loader reads as written, else what the deployment pointer layered in. Returns `{ env, dir, notice }`.
 *
 * WHICH `.env` is decided before any value in it is used, since several steer what the panel connects to (VALKEY_URL)
 * and writes (the triggers, settings, pause and limits files): the pointer's deployment folder, which the wizard wrote,
 * and no other. With no pointer the panel reads its own environment exactly as before. Gate round 1 removed a second
 * source, a cwd carrying init's four scaffold files: a repository can commit those four files, and pi started in it
 * then took that repository's VALKEY_URL, triggers path and worker name (measured). A file another account can write
 * is not read either (`envFileTrust`), and is said.
 *
 * `notice` is one line or undefined: a key pi's environment and the file set differently (named, never its value: a
 * VALKEY_URL may carry a password), a line the panel could not read the way the service will (named, value unused), or
 * a file it could not read or would not trust. The panel then uses pi's value, as a worker started from that shell
 * would, and says the service runs the file's.
 */
export function panelEnv({ env = process.env, pointerDir = null, owned = [], fs = nodeFs, platform = process.platform, uid = process.geteuid?.() } = {}) {
  const dir = pointerDir;
  if (dir === null) return { env, dir: null, notice: undefined };
  // pi's own environment WITHOUT what the pointer layered into it: an export outranks the file, the file the pointer.
  const own = {};
  for (const [key, value] of Object.entries(env)) if (!owned.includes(key)) own[key] = value;
  const res = deploymentServiceEnv({ env: own, dir, keys: PANEL_SERVICE_KEYS, platform, fs, uid });
  const out = res.env;
  for (const [key, value] of Object.entries(res.fromFile)) {
    if (PANEL_PATH_KEYS.has(key) && value !== "" && !isAbsolute(value)) out[key] = resolvePath(dir, value);
  }
  for (const key of owned) if (out[key] === undefined && env[key] !== undefined) out[key] = env[key];
  const said = [];
  if (res.unreadable) said.push(`${res.path} could not be read (${res.unreadable}), so the panel reads its settings from pi's environment alone`);
  if (res.untrusted) said.push(`${res.path} ${res.untrusted}, so the panel takes nothing from it and reads its settings from pi's environment and the pointer alone`);
  if (res.hazardSkipped.length > 0) said.push(`${res.path} line ${res.hazard.line} ${res.hazard.what}, so the panel read none of ${res.hazardSkipped.join(", ")} from it`);
  if (res.unread.length > 0) said.push(`${res.path} assigns ${res.unread.map((u) => `${u.key} (line ${u.line})`).join(", ")} in a form the service's loader may read differently, so the panel used none of those values`);
  if (res.disagreements.length > 0) said.push(`pi's environment and ${res.path} set ${res.disagreements.map((d) => d.key).join(", ")} differently: the panel uses pi's, the service runs the file's; make them agree`);
  return { env: out, dir, notice: said.length > 0 ? said.join("; ") : undefined };
}

/** Parse a non-negative integer from a raw env string; absent/empty/invalid falls back to `fallback`. */
function parseNonNegInt(raw, fallback) {
  if (raw === undefined || raw === "") return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n >= 0 && String(n) === String(raw).trim() ? n : fallback;
}

/**
 * Read paused state, the five job counts, and the worker count through one failFast Queue, always closed.
 * `getWorkers` is EMPTY on Redis providers without CLIENT SETNAME, so an empty/absent list degrades to
 * "unknown" rather than reporting zero live workers. `{ unreachable }` only when NOTHING answered (issue #1064).
 *
 * ONE QUEUE'S FAILED READ IS THAT QUEUE'S (issue #1064). Each queue's paused state and counts settle on their own, by
 * `pi-dispatch status`'s rule and under its keys, each present only when it holds: `partial: true` and
 * `unavailableQueues` name the queues one of whose two reads failed, and `queueErrors`, `{ <queue>: <code> }`, those
 * Valkey answered with an error reply, by the reply's code alone (`replyErrorCode`). Such a queue is in none of the
 * counts, and `pausedState` is false while one is left out, since a fleet with a queue nobody read is not known to be
 * wholly paused; `pausedPartial` is true only when a queue that WAS read is paused. Read together in one
 * `Promise.all`, one queue whose meta key held a string rejected every queue's read, and the catch answered the whole
 * deployment as unreachable with Valkey's error text: the setup wizard's probe took a Valkey that answers for one
 * that does not. An error reply is an answer, so a fleet where every queue is answered with one is `partial`, never
 * unreachable; a failure that is no reply (a connection that failed, a bound that fired) beside a read that answered
 * leaves that queue out without a code, and when no read answered at all it is the whole read's, as before.
 *
 * Three keys say when the queues it read may not be all of them (issue #1036), each present only when it holds, by the
 * names `pi-dispatch status` and the reader's snapshot use: `queuesMayBeShort` (the host registry or the look for
 * queues was not read whole), `registryReadInPart` (the registry answered and some rows were not read; the rows that
 * were read still count the workers, a floor, where they were thrown away with the rest) and `hostErrors` (the hosts
 * whose rows Valkey answered with an error, each with the reply's code).
 *
 * `readOnly` (issue #1036, default false) makes it write NOTHING: its queues are built without BullMQ's meta write
 * (`makeQueue`'s `metaWrite: false`) and its registry read prunes no stale member. For `dispatch_status`, which is
 * described to a model as read-only. `/dispatch status` and the setup wizard's probe are a person's and keep the
 * default: they prune as they read. Who else does depends on the index (`INT-HOST-REGISTRY-CONTRACT`, "WHO PRUNES": a
 * `host:live` member, the worker and the receiver at times, the CLI and doctor; a `wait:held` member, the worker's
 * retention sweep alone, on its timer, since issue #1075, and nobody else before it), so no read may depend on a prune.
 */
export async function readQueueState({ url, makeQueueFn = makeQueue, parseConnectionFn = parseConnection, redisFn = makeRedisClient, timeoutMs = 2500, readOnly = false } = {}) {
  let queue;
  const queuesToClose = [];
  try {
    // EVERY queue this deployment drains, not just the shared one (issue #57). A named host's cron,
    // chained children and `dispatch_run` jobs live on `pi-jobs@<name>`, so a status read that looked only
    // at `pi-jobs` would report an idle queue while that host was busy -- and the pause state would be the
    // state of half a deployment.
    // The UNION, not the registry alone: a queue whose host has gone quiet still holds jobs and still has
    // a paused flag, and a status read that cannot see it cannot tell an operator why work has stopped.
    const { names, hosts, blind, blindPartial, incomplete, hostErrors } = await readFleetQueues({ url, redisFn, timeoutMs, ...(readOnly === true ? { prune: false } : {}) });
    const fleet = blind && blindPartial !== true ? { unreachable: blind } : { hosts };
    const queues = names.map((name) => makeQueueFn(consoleQueueConnection(url, parseConnectionFn), { name, ...(readOnly === true ? { metaWrite: false } : {}) }));
    queuesToClose.push(...queues);
    queue = queues[0];
    // Across every queue, because "is this deployment paused" is the question. `queues[0]` alone would
    // report the shared queue's state and call it the deployment's -- so a half-paused fleet, which
    // `setQueuePaused` can leave behind if it fails mid-loop, would read as fully one or fully the other.
    // Each read settled by itself (issue #1064), and the two kinds at once: one after the other, a Valkey that answers
    // nothing would cost two command bounds before this said so.
    const settled = (read) => Promise.resolve().then(read).then((value) => ({ value }), (error) => ({ error }));
    const [pausedRead, countsRead] = await Promise.all([
      Promise.all(queues.map((q) => settled(() => q.isPaused()))),
      Promise.all(queues.map((q) => settled(() => q.getJobCounts("waiting", "active", "paused", "delayed", "failed")))),
    ]);
    const reads = [...pausedRead, ...countsRead];
    // Nothing answered (an error reply is an answer): the read is unreachable, in the first failure's words, as before.
    const unanswered = reads.find((r) => r.error !== undefined && replyErrorCode(r.error) === null);
    if (unanswered && !reads.some((r) => r.error === undefined || replyErrorCode(r.error) !== null)) throw unanswered.error;
    const failedAt = (i) => pausedRead[i].error !== undefined || countsRead[i].error !== undefined;
    const unavailableQueues = names.filter((_, i) => failedAt(i));
    const queueErrors = Object.fromEntries(names.flatMap((name, i) => {
      const code = replyErrorCode(pausedRead[i].error) ?? replyErrorCode(countsRead[i].error);
      return code === null ? [] : [[name, code]];
    }));
    // `queueErrorsPaused` (issue #1064, present only when not empty): of the queues in `queueErrors`, those whose
    // paused flag WAS read, with the flag. Only their counts were answered with an error, and a line that names
    // them says paused or running, where it said of every such queue that this is not known.
    const queueErrorsPaused = Object.fromEntries(names.flatMap((name, i) => (Object.hasOwn(queueErrors, name) && pausedRead[i].error === undefined && typeof pausedRead[i].value === "boolean" ? [[name, pausedRead[i].value]] : [])));
    const readAt = names.flatMap((_, i) => (failedAt(i) ? [] : [i]));
    const pausedStates = readAt.map((i) => pausedRead[i].value);
    const pausedState = unavailableQueues.length === 0 && pausedStates.every(Boolean);
    const pausedPartial = pausedStates.some(Boolean) && !pausedState;
    const perQueue = readAt.map((i) => countsRead[i].value);
    // Summed, because an operator asking "what is this deployment doing" means the deployment.
    const counts = perQueue.reduce((acc, c) => {
      for (const [k, v] of Object.entries(c ?? {})) acc[k] = (acc[k] ?? 0) + (Number(v) || 0);
      return acc;
    }, {});
    const workerCount = await readWorkerCount(queue);
    // Issue #57. The registry is authoritative when it answers, because it is ordinary keys;
    // `getWorkers()` rests on CLIENT SETNAME, which some providers do not support -- the very degradation
    // the "unknown" fallback has always been papering over. Its own client, its own timeout, caught here
    // rather than allowed to fail the whole status read: a fleet this panel cannot see is a fleet it says
    // nothing about, never a status line that vanishes.
    const resolved = resolveWorkerCount({ hosts: fleet.hosts ?? [], workerCount: typeof workerCount === "number" ? workerCount : 0 });
    // Issue #289: how many of the delayed count are cron next-occurrences, from the schedulers' OWN
    // source (one permanent delayed entry per scheduler) across every queue. Additive and degradable:
    // an unreadable list yields null, and renderStatus simply does not name the part -- never an
    // invented number. The shared queue's read could be strict like the panel's, but a status LINE
    // degrading one clause beats a status read that throws.
    // typeof-guarded like the worker's cancel poll: an injected fake without the method degrades the
    // part to null SYNCHRONOUSLY-safely -- a bare `.catch` cannot absorb the TypeError a missing
    // method throws before the promise exists.
    const schedulerLists = await Promise.all(
      queues.map((q) => (typeof q.getJobSchedulers === "function" ? q.getJobSchedulers(0, -1, true).catch(() => null) : Promise.resolve(null))),
    );
    const cronNext = schedulerLists.some((l) => !Array.isArray(l)) ? null : schedulerLists.reduce((n, l) => n + l.length, 0);
    return {
      // `queues` (issue #1064): how many queues were asked, the snapshot's `queue.queues`, so a line that leaves some
      // out can tell "some were not read" from "none was".
      pausedState, ...(pausedPartial && { pausedPartial }), counts, queues: names.length, workers: resolved.count, workerNames: resolved.names, cronNext,
      ...(unavailableQueues.length > 0 ? { partial: true, unavailableQueues, ...(Object.keys(queueErrors).length > 0 ? { queueErrors } : {}), ...(Object.keys(queueErrorsPaused).length > 0 ? { queueErrorsPaused } : {}) } : {}),
      // `hostErrors` names at most `UNREAD_HOSTS_MAX` hosts, `hostErrorsMore` counting the rest (`hostErrorsShown`).
      ...(blind || incomplete ? { queuesMayBeShort: true } : {}), ...(blindPartial === true ? { registryReadInPart: true } : {}), ...hostErrorsShown(hostErrors),
    };
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    // All at once and bounded (issue #842): a close waits for the answer to QUIT, which a Valkey that stopped answering
    // never gives, and one queue after another made that wait once per queue.
    await Promise.all(queuesToClose.map((q) => closeWithin(q, QUEUE_CLOSE_TIMEOUT_MS)));
  }
}

/**
 * How long a one-shot or a disposed queue's close may wait for its answer before its connection is dropped
 * (`closeWithin`, issue #842).
 */
export const QUEUE_CLOSE_TIMEOUT_MS = 1_000;

/**
 * How long ONE queue's pause or resume may take as a step (issue #842). Past the command bound of the console's queue
 * clients (`consoleQueueConnection`, 5 s) on purpose: a pause that was SENT ends at that bound with the client's own
 * error, which says whether it had reached Valkey (`valkeyMayStillRun`), and that is the better answer. This decides
 * only a queue that is not connected yet: BullMQ connects inside the queue, and on a Valkey that takes the connection
 * and never answers the handshake waits out its commands' bounds on each of the three connections `failFast` tries
 * (36 to 39 s measured before such a queue gives up), with the pause sent whenever one of them comes up.
 */
export const SWITCH_STEP_TIMEOUT_MS = 6_000;

const SWITCH_LATE = Symbol("late");

/**
 * One queue's pause or resume as a step with its own end (issue #842): `{ state, error?, late?, reads? }`.
 *   "done"         Valkey answered: the queue is paused (or running).
 *   "refused"      it failed before it was sent, or Valkey refused it before the script ran (`refusedBeforeScript`, the
 *                  CLI's rule, issue #1014): this queue did not change.
 *   "errored"      Valkey answered with any other error, which can come after the script already switched the queue
 *                  (a Lua script is not rolled back; BullMQ's XADD to the events stream comes last), so the queue's
 *                  paused state is read back within what is left of `ms`: `reads` is "paused" or "running", or
 *                  "unknown" when Valkey answered that read with an error too (issue #1041: a meta key of another type
 *                  fails the script after it moved the jobs, and the read with it), which is Valkey answering, so the
 *                  step stays "errored": it may have partly applied. A read back that gets no answer (none in time, or
 *                  a connection that failed) makes the step "unconfirmed" instead: it may or may not have been made.
 *   "unconfirmed"  it was sent and not answered (the client's `valkeyMayStillRun`), or the queue was not connected
 *                  within `ms` (`late`: it may still be sent when the connection comes up). The queue may or may not
 *                  have changed, now or when Valkey wakes.
 * `code` (issue #1064) is the code of Valkey's error reply where the step ended on one ("refused" before the script,
 * "errored" after it), so an answer can say what that code's class says to do; absent where nothing was answered.
 * Never throws.
 */
async function switchStep(q, paused, ms) {
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, SWITCH_LATE);
    timer.unref?.();
  });
  try {
    const got = await Promise.race([
      Promise.resolve()
        .then(() => (paused ? q.pause() : q.resume()))
        .then(() => null, (err) => ({ err })),
      late,
    ]);
    if (got === null) return { state: "done" };
    if (got === SWITCH_LATE) return { state: "unconfirmed", late: true, error: `no answer within ${ms / 1000} seconds` };
    const error = got.err?.message ?? String(got.err);
    if (got.err?.valkeyMayStillRun === true) return { state: "unconfirmed", error };
    const code = replyErrorCode(got.err);
    const answered = code === null ? {} : { code };
    if (got.err?.name !== "ReplyError" || refusedBeforeScript(got.err)) return { state: "refused", error, ...answered };
    // The CLI's rule (`switchQueue`, issue #1007): an error reply to the read is Valkey answering it, null here; any other
    // failure (a lost connection, the client's own bound) is no answer, as the step's end is. Read as one, the queue was
    // said only "not confirmed", which drops the error the switch was answered with (issue #1041).
    const reads = await Promise.race([
      Promise.resolve()
        .then(() => q.isPaused())
        .then((p) => (typeof p === "boolean" ? p : null), (err) => (err?.name === "ReplyError" ? null : SWITCH_LATE)),
      late,
    ]);
    if (reads === SWITCH_LATE) return { state: "unconfirmed", error };
    return { state: "errored", error, reads: reads === null ? "unknown" : reads ? "paused" : "running", ...answered };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Flip `names` (issue #842), each through `queueOf(name)`, into `steps` (name to `switchStep`'s answer). A PAUSE goes
 * to every queue at once: each queue has a connection of its own, and the kill switch must not wait for one queue's
 * bound before it tries the next. A RESUME goes one queue after another and STOPS at the first that GOT NO ANSWER
 * ("unconfirmed"), the rest left out of `steps` (not tried): a resume that lands unobserved when Valkey wakes starts
 * spending, so no more are sent than the one already lost. `late(q, name)` is told of a queue that was not connected
 * within the step.
 *
 * A RESUME GOES ON PAST A QUEUE VALKEY ANSWERED (issue #1064): one it refused, one whose resume it answered with an
 * error, and one whose resume was never sent. That answer is observed, nothing is in doubt, and the next queue's
 * resume is as safe to send as the first was. It stopped there too (issue #1014), so one queue whose meta key holds
 * a string left every queue after it in the walk paused, on every press: `pi-jobs@hostb` errored and `pi-jobs@hostc`
 * was never tried, and with the shared queue errored (the first of every walk) a fleet resume resumed nothing at
 * all, while a pause reached every other queue and each queue could be resumed by itself. The errored queue is in
 * the outcome with what it reads now, as before.
 */
async function flipQueues({ paused, names, queueOf, stepMs, steps = new Map(), late = () => {} }) {
  const one = async (name) => {
    let q;
    try {
      q = queueOf(name);
    } catch (err) {
      // `makeQueueFn` can throw on a malformed peer-written name: that queue's own refusal, never the whole switch's.
      steps.set(name, { state: "refused", error: err?.message ?? String(err) });
      return;
    }
    const step = await switchStep(q, paused, stepMs);
    if (step.late) late(q, name);
    steps.set(name, step);
  };
  if (paused) await Promise.all(names.map(one));
  else {
    for (const name of names) {
      await one(name);
      if (steps.get(name)?.state === "unconfirmed") break;
    }
  }
  return steps;
}

/**
 * A switch's answer from its steps (issue #842), `setQueuePaused`'s shape, which only ever grows: `{ ok: true, paused,
 * queues }` when every queue answered, else `{ unreachable, partial: { done, failed, error, unconfirmed, refused,
 * notTried, errored? } }`. `done` are the queues KNOWN switched and `failed` the first that is not, as before;
 * `unconfirmed` those whose pause or resume may or may not have been made, `refused` those that did not change,
 * `notTried` those a resume never reached, and `errored` (issue #1014, present only when not empty) each queue whose
 * pause or resume Valkey answered with an error after its script may have run, `{ queue, reads }` with `reads`
 * "paused" or "running" as read back, or "unknown" where Valkey answered that read with an error too (issue #1041): such
 * a queue may be switched, or partly. `codes` (issue #1064, present only when not empty): `{ <queue>: <code> }`, the
 * code of Valkey's error reply for each queue whose pause or resume ended on one, refused or errored, so the answer
 * can say what that code's class says to do, where "try again" is the same answer again. `blind` (the registry could
 * not be read) and `incomplete` (the keyspace scan did not finish) ride both shapes: the set of queues itself may be
 * short.
 */
function switchOutcome({ paused, names, steps, blind = null, incomplete = null, shortCause = null }) {
  const of = (state) => names.filter((n) => steps.get(n)?.state === state);
  const done = of("done");
  // `shortCause` (issue #1035, `shortCauseOf`): what the discovery behind a short set did not read, and how.
  const short = { ...(blind ? { blind } : {}), ...(incomplete ? { incomplete } : {}), ...((blind || incomplete) && shortCause ? { shortCause } : {}) };
  if (done.length === names.length) return { ok: true, paused, queues: done, ...short };
  const failed = names.find((n) => steps.get(n)?.state !== "done");
  const error = steps.get(failed)?.error ?? "not tried";
  const errored = names.filter((n) => steps.get(n)?.state === "errored").map((queue) => ({ queue, reads: steps.get(queue).reads }));
  const codes = Object.fromEntries(names.flatMap((n) => (replyCodeOf(steps.get(n)?.code) === null ? [] : [[n, steps.get(n).code]])));
  return { unreachable: error, partial: { done, failed, error, unconfirmed: of("unconfirmed"), refused: of("refused"), notTried: names.filter((n) => !steps.has(n)), ...(errored.length > 0 ? { errored } : {}), ...(Object.keys(codes).length > 0 ? { codes } : {}) }, ...short };
}

/**
 * WHY a kill switch's set of queues may be short (issue #1035), as its outcome carries it (`shortCause`):
 * `{ waits, errors, more }`. The three reads of its discovery each fail in one of two ways. No answer (the index, or
 * the look for queues, did not answer; a host's row was not read in time) waits on Valkey: `waits`. An error reply is
 * an answer, kept by the key that was read and the reply's code: `errors`, `{ key, code }`, `host:live` for the index,
 * a host's row key, or null for the look for queues, which has no key of its own; a key of another type and a
 * permission first (`replyErrorClass`), at most `UNREAD_HOSTS_MAX` with `more` counting the rest. Null when nothing
 * is short. `rows` are the registry's hosts not read (`{ name, error }`), `rowsUnnamed` a registry read in part that
 * does not say which (a registry reader handed to the fleet reader that lists no host: it waits, since nothing says
 * what its rows were answered). Every answer said "once Valkey answers" before, also over `host:live` holding a
 * string, which Valkey answers the same on every press.
 */
function shortCauseOf({ registryUnread = false, registryError = null, rows = [], rowsUnnamed = false, scanIncomplete = false, scanError = null } = {}) {
  const errors = [];
  let waits = rowsUnnamed === true;
  const read = (key, error) => {
    if (replyCodeOf(error) !== null) errors.push({ key, code: replyCodeOf(error) });
    else waits = true;
  };
  if (registryUnread) read(HOST_SET, registryError);
  // In the listing's order, which the registry read gives by name.
  for (const row of rows) read(hostKey(row.name), row.error);
  if (scanIncomplete) read(null, scanError);
  if (errors.length === 0 && !waits) return null;
  const order = ["key", "permission", "other", "passing"];
  errors.sort((a, b) => order.indexOf(replyErrorClass(a.code)) - order.indexOf(replyErrorClass(b.code)));
  return { waits, errors: errors.slice(0, UNREAD_HOSTS_MAX), ...(errors.length > UNREAD_HOSTS_MAX ? { more: errors.length - UNREAD_HOSTS_MAX } : {}) };
}

/** A switch whose discovery read nothing itself (it threw, or outlived its bound): it waits on Valkey. */
const SHORT_CAUSE_WAITS = Object.freeze({ waits: true, errors: Object.freeze([]) });

/**
 * This host's own queue (issue #964): `pi-jobs@<name>` when `env` DECLARES `PI_WORKER_NAME`, by the worker's own rule
 * (`workerName`, so a name it refuses at boot is no name here), else none. A console started while Valkey does not
 * answer knows the shared queue alone, and this is the one other queue its own deployment names (the projects and
 * triggers files name no worker host). Never the hostname a worker with no name falls back to: that worker drains the
 * shared queue only, and a pause of `pi-jobs@<hostname>` would write a meta key that every later scan lists as a queue.
 */
export function ownQueueNamesOf(env) {
  const declared = env?.PI_WORKER_NAME;
  if (typeof declared !== "string" || declared === "") return [];
  try {
    return [hostQueueName(workerName({ PI_WORKER_NAME: declared }))];
  } catch {
    return [];
  }
}

/**
 * This host's own queue as the deployment's `.env` in `dir` names it (issue #964), for the kill switch of every surface:
 * the worker service reads that file, and its value beats one injected around it, so a name only this shell sets (or a
 * pointer layered in, `owned`) is not the queue the worker drains. The file's PI_WORKER_NAME alone, read through the one
 * reader (`deploymentServiceEnv`); none when the file names none, cannot be read or trusted, has a line for the key the
 * service's loader may read otherwise, or when this shell sets PI_WORKER_NAME to anything else (which name runs is then
 * not known here). A pause of a queue nobody drains writes its meta key, which every later scan lists as a queue.
 */
export function deploymentOwnQueues(args = {}) {
  return deploymentOwnQueue(args).names;
}

/**
 * `deploymentOwnQueues` with why it names none where a name may have been meant (`problem`, a sentence with no value or
 * path in it, for the kill switch's preview, as the CLI's line says it), or null: `{ names, problem }`.
 */
export function deploymentOwnQueue({ env = {}, dir = null, owned = [], fs = nodeFs, platform = process.platform, uid = process.geteuid?.() } = {}) {
  if (typeof dir !== "string" || dir === "") return { names: [], problem: null };
  const res = deploymentServiceEnv({ env: {}, dir, keys: ["PI_WORKER_NAME"], platform, fs, uid });
  // `env` is the surface's own environment (the console's, pi's, the shell's), never one the `.env` filled in.
  const shell = owned.includes("PI_WORKER_NAME") ? undefined : env?.PI_WORKER_NAME;
  const none = (problem) => ({ names: [], problem });
  if (res.untrusted) return none("another account can change the deployment's .env, so PI_WORKER_NAME cannot be told");
  if (res.unreadable) return none(`the deployment's .env could not be read (${String(res.unreadable).replace(/[^A-Z0-9_]/gi, "")}), so PI_WORKER_NAME cannot be told`);
  if (res.unread.length > 0 || res.hazardSkipped.length > 0) return none("the deployment's .env has a line for PI_WORKER_NAME that the service's loader may read differently, so it cannot be told");
  const file = res.fromFile.PI_WORKER_NAME;
  if (typeof file !== "string" || file === "") return none(typeof shell === "string" && shell !== "" ? "PI_WORKER_NAME is set in this environment and not in the deployment's .env, which the service reads" : null);
  if (typeof shell === "string" && shell !== file) return none("PI_WORKER_NAME in this environment is not the one in the deployment's .env, which the service runs");
  const names = ownQueueNamesOf({ PI_WORKER_NAME: file });
  return names.length > 0 ? { names, problem: null } : none("the deployment's .env names a PI_WORKER_NAME the worker does not take");
}

/**
 * What a ONE-queue pause or resume says when it was sent and not answered (issue #842): the outcome first, never
 * "nothing was changed", and no client's words (they can name a host).
 */
export function queueSwitchUnconfirmed(queue, paused) {
  return `the ${paused ? "pause" : "resume"} of ${queue} may or may not have been made: Valkey did not answer it within the bound. Look at the fleet once Valkey answers`;
}

/**
 * What a ONE-queue pause or resume says when Valkey answered it with an error after its script may have run (issue
 * #1014): what the queue reads now, read back, never "nothing was changed", and no client's words. A read back Valkey
 * answered with an error too (`reads` "unknown", issue #1041) says that it may have partly applied, as the CLI does.
 */
export function queueSwitchErrored(queue, paused, reads) {
  const noun = paused ? "pause" : "resume";
  if (reads !== "paused" && reads !== "running") return `Valkey answered the ${noun} of ${queue} with an error; ${SWITCH_READ_UNKNOWN}. Look at the fleet`;
  return `Valkey answered the ${noun} of ${queue} with an error; it reads ${reads} now${(reads === "paused") === paused ? "" : `, and part of the ${noun} may have applied`}. Look at the fleet`;
}

/**
 * Set the queue's durable paused state through one failFast Queue, always closed. `pause()`/`resume()`
 * mirror the CLI kill switch (cli.mjs:90-95): the state survives a worker restart. Returns
 * `{ ok: true, paused }` on success, or `{ unreachable }` on a connection error, closing in `finally`.
 */

/**
 * The queues a kill switch or a status read must span: what is LIVE (the host registry) unioned with what
 * EXISTS (BullMQ's own meta keys).
 *
 * The registry alone is not enough and the gap is not theoretical. A host whose registry writes fail for
 * ninety seconds loses its row while its worker keeps draining; a booting worker drains for up to fifteen
 * seconds before its first beat; and a clean `service restart` DELs the row outright. In all three, a
 * registry-derived pause misses that host and reports success.
 *
 * The unrecoverable direction is resume: pause with a host live durably pauses its queue, and a resume
 * while that host is down never enumerates it. It stays paused forever, and before this no surface could
 * even name it. A meta key outlives its worker, so the union always can.
 *
 * One client for both reads. Both fail open -- an unreadable registry or keyspace degrades the answer, it
 * never refuses the command. `prune` is the registry read's (`readLiveHosts`; left to its default when not given):
 * false for a caller that writes nothing (issue #1036), which leaves a stale `host:live` member for a pruning reader.
 */
export async function readFleetQueues({ url, redisFn = makeRedisClient, timeoutMs = 2500, prune } = {}) {
  let redis;
  try {
    // Made inside the try (PR #478's gate): a VALKEY_URL the client refuses (a path that names no database) is this
    // read's degraded answer, like a down Valkey, never a throw out of a function that fails open.
    redis = redisFn(url);
    redis.on?.("error", () => {}); // a down Valkey is one clean line, never nine ioredis stack traces
    const { names, blind, blindPartial, hosts, incomplete, unreadHosts, hostErrors, shortErrors } = await fleetQueuesOn(redis, { timeoutMs, ...(prune === undefined ? {} : { prune }) });
    // `incomplete` only where the keyspace scan said so: a caller that claims "no queue holds it" needs to know. The
    // three keys of issue #1036 only where `fleetQueuesOn` had them.
    return { names, blind, ...(blindPartial ? { blindPartial } : {}), hosts, ...(incomplete ? { incomplete } : {}), ...(unreadHosts ? { unreadHosts } : {}), ...(hostErrors ? { hostErrors } : {}), ...(shortErrors ? { shortErrors } : {}) };
  } catch (err) {
    return { names: [QUEUE], blind: err?.message ?? String(err), hosts: [] };
  } finally {
    try {
      redis?.disconnect?.();
    } catch {
      // best-effort teardown
    }
  }
}

/**
 * `readFleetQueues`' discovery on a client the caller holds (issue #710, review round 1): the live registry unioned with
 * the queues that exist (`unionQueueNames`), `{ names, blind, hosts, incomplete }`. ONE function for the planners
 * (through `readFleetQueues`) and the fleet reader's retained-job read (the run page's re-run and parked-answer checks),
 * so the page asks exactly the queues the click will: a host out of the registry (stopped more than ~90 s) still has
 * its queue, and a page that searched the registry alone said "the data is gone" for a job the planner then found.
 * `blind` is the registry's degradation (unreadable, or read in part since issue #1062: its words then say how many
 * rows were not read), `incomplete` the keyspace scan's (`discoverHostQueuesReporting`); either means a job no queue
 * named here holds may still be held. `readLiveHostsFn`/`discoverFn` are seams; a `discoverFn`
 * answering a bare list (the kill switch's shape) reads as complete. Never throws for a read that fails: it degrades.
 *
 * What Valkey ANSWERED WITH AN ERROR is kept apart from what it did not answer (issue #1036), each key present only
 * when it has something: `unreadHosts`, the hosts of a registry read in part whose rows were not read; `hostErrors`,
 * those of them whose row Valkey answered with an error, `{ <host>: <code> }`; and `shortErrors`, `{ registry?, scan? }`,
 * the code of the reply when the registry's index or the look for queues was answered with one. A code is the reply's
 * first word alone (`replyCodeOf`). Whether waiting reads one of these depends on its code's class (`replyErrorClass`:
 * a key of another type and a permission last, a busy or loading Valkey passes); a read that got no answer may be read
 * next time.
 */
export async function fleetQueuesOn(redis, { timeoutMs = 2500, prune, readLiveHostsFn = readLiveHosts, discoverFn = discoverHostQueuesReporting } = {}) {
  // CONCURRENTLY, sharing one budget. Serialising them doubled the worst case, so a status read against
  // an unreachable Valkey took twice as long to say the same thing.
  // The inner bound is HALVED, like `readHosts`. `readLiveHosts` walked `1 + N` operations one after another, each
  // under the inner bound; since issue #1062 the inner bound is its whole read, with the rows side by side, so the
  // halving now only keeps the outer timer a backstop that does not fire with it. A listing whose rows were not all
  // read in time (`incomplete`) is the registry's degradation too: a host whose row was not read may have a queue this
  // set lacks.
  const [fleet, existing] = await Promise.all([
    withTimeout(
      Promise.resolve()
        .then(() => readLiveHostsFn(redis, { timeoutMs: Math.max(250, Math.floor(timeoutMs / 2)), ...(prune === undefined ? {} : { prune }) }))
        .catch((err) => ({ unreachable: err?.message ?? String(err) })),
      timeoutMs,
      { unreachable: "timed out reaching the registry" },
    ),
    Promise.resolve()
      .then(() => discoverFn(redis, { timeoutMs }))
      .catch((err) => ({ names: [], incomplete: err?.message ?? String(err) })),
  ]);
  const found = Array.isArray(existing) ? { names: existing, incomplete: null } : { names: Array.isArray(existing?.names) ? existing.names : [], incomplete: existing?.incomplete ?? (Array.isArray(existing?.names) ? null : "the queue scan answered nothing") };
  const hosts = Array.isArray(fleet?.hosts) ? fleet.hosts : [];
  const blind = fleet?.unreachable ?? (Array.isArray(fleet?.hosts) ? (fleet?.incomplete ?? null) : "registry unreadable");
  // `blindPartial` (issue #1062): the registry answered and only some of its rows were not read, so a sentence says it
  // was read in part rather than that it could not be read.
  const partial = !fleet?.unreachable && Array.isArray(fleet?.hosts) && Boolean(fleet?.incomplete);
  const unread = partial ? unreadHostsOf(fleet) : [];
  const hostErrors = Object.fromEntries(unread.filter((u) => u.error !== null).map((u) => [u.name, u.error]));
  const shortErrors = { ...(fleet?.unreachable && replyCodeOf(fleet?.error) ? { registry: replyCodeOf(fleet.error) } : {}), ...(!Array.isArray(existing) && replyCodeOf(existing?.error) ? { scan: replyCodeOf(existing.error) } : {}) };
  return {
    names: unionQueueNames(fleetQueueNames(hosts), found.names), blind, ...(partial ? { blindPartial: true } : {}), hosts, incomplete: found.incomplete,
    ...(unread.length > 0 ? { unreadHosts: unread.map((u) => u.name) } : {}), ...(Object.keys(hostErrors).length > 0 ? { hostErrors } : {}), ...(Object.keys(shortErrors).length > 0 ? { shortErrors } : {}),
  };
}

/**
 * The code of an error reply as a reader hands it on (issue #1036): `replyErrorCode`'s output, one word of letters,
 * digits and `_`, at most 32 characters, or null for anything else. Checked again here because the registry read and
 * the look for queues are seams, and a code reaches a page, a tool's answer and the state API.
 */
export function replyCodeOf(value) {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(value) ? value : null;
}

/**
 * What an error reply's code means, in one sentence for a text that cannot ask the table case by case (a tool's
 * description, which a model reads before it sees any code). Built from the worker's own lists
 * (`REPLY_CODES_BY_CLASS`), so a code that joins a class there is named here with it. The permission class in two
 * parts (`REPLY_CODES_OF_CREDENTIALS`): a permission the Valkey user lacks is its ACL's, while NOAUTH and WRONGPASS
 * are the user and password the deployment connects with, where the one clause said an ACL of all three.
 */
export const REPLY_CODE_MEANING = `What a code means: ${REPLY_CODES_BY_CLASS.key.join(", ")}, the key holds another kind of value and has to be removed or repaired; ${REPLY_CODES_BY_CLASS.permission.filter((code) => !REPLY_CODES_OF_CREDENTIALS.includes(code)).join(", ")}, this deployment's Valkey user lacks a permission (its ACL) and no key is at fault; ${REPLY_CODES_OF_CREDENTIALS.join(", ")}, Valkey did not take the user and password this deployment connects with, and no key is at fault; ${REPLY_CODES_BY_CLASS.passing.join(", ")}, Valkey could not serve the read then and a later call may read it; any other code says no more than itself. Only the first three last until someone puts them right.`;

// The words for one read Valkey answered with an error are the words module's (`erroredReadWords`), handed on here
// for the callers that import this module.
export { erroredReadWords };

/**
 * The hosts of a registry listing read in part whose rows were not read (`readLiveHosts`' `unreadHosts`), each with
 * the code Valkey answered its row with (`hostErrors`) or null for a row that got no answer: `[{ name, error }]`, in
 * the listing's order. A name that is no worker name is left out, as the registry read leaves it out.
 */
function unreadHostsOf(fleet) {
  const errors = fleet?.hostErrors !== null && typeof fleet?.hostErrors === "object" ? fleet.hostErrors : {};
  return (Array.isArray(fleet?.unreadHosts) ? fleet.unreadHosts : []).filter((name) => typeof name === "string" && WORKER_NAME_RE.test(name)).map((name) => ({ name, error: replyCodeOf(errors[name]) }));
}

/**
 * Issue #468 with issue #471's rule: where the panel's Valkey clients stand (`valkeyClientContext`'s shape), from the
 * pointer's deployment folder ONLY, read through the one reader the panel has (`deploymentServiceEnv`, one descriptor,
 * nothing from a file another account can change): its VALKEY_PASSWORD, PI_VALKEY_SHARED and PI_BACKENDS, and its
 * VALKEY_URL beside pi's own. pi's own environment is taken without what the pointer layered into it (the pointer's
 * VALKEY_URL is the wizard's snapshot of the file, which the file outranks), so a disagreement is between the operator's
 * export and the file. No pointer: pi's environment alone, and no file. A file that could not be taken from is the
 * context's `error`, as `valkeyClientContext` says one it could not read.
 */
export function panelValkeyContext({ env = process.env, pointerDir = null, owned = [], fs = nodeFs, platform = process.platform, uid = process.geteuid?.() } = {}) {
  const own = {};
  for (const [key, value] of Object.entries(env)) if (!owned.includes(key)) own[key] = value;
  if (pointerDir === null) return valkeyContextFromKeys({ env: own, platform });
  // The file's own values (resolved against an empty shell, so `fromFile` is exactly what the file says).
  const res = deploymentServiceEnv({ env: {}, dir: pointerDir, keys: VALKEY_CONTEXT_KEYS, platform, fs, uid });
  const error = res.untrusted
    ? `${res.path} ${res.untrusted}`
    : res.unreadable
      ? `${res.path} could not be read (${res.unreadable})`
      : res.hazardSkipped.length > 0
        ? `${res.path} line ${res.hazard.line} ${res.hazard.what}`
        : res.unread.length > 0
          ? `${res.path} assigns ${res.unread.map((u) => `${u.key} (line ${u.line})`).join(", ")} in a form the service's loader may read differently`
          : null;
  // Issue #845: and whether nothing is there, so a client that reads its password at each connect keeps it while a file is gone.
  return valkeyContextFromKeys({ env: own, envPath: res.path, fileKeys: res.fromFile, error, absent: res.absent === true, platform, trusted: true });
}

/**
 * Make `panelValkeyContext`, from the pointer's current state, the context every Valkey client of this process gets
 * when its caller names none (`useValkeyContext`), so no client of the panel reads a `.env` by any other way. Read per
 * client, like `panelEnv`, so an edit to the file reaches the next command.
 */
export function installPanelValkeyContext({ env = process.env } = {}) {
  useValkeyContext(() => {
    const { deploymentDir, owned } = pointerState();
    return panelValkeyContext({ env, pointerDir: deploymentDir, owned });
  });
}

/**
 * The panel's kill switch (PR #475's review, round 3): the CLI's rule, from the one resolver both import
 * (`killSwitchValkeyUrls`), over `panelValkeyContext` (issue #471: the pointer's folder only, through the one reader).
 * The panel used this process's VALKEY_URL alone, so a stale one paused a Valkey the worker does not drain and said
 * "paused". When pi's own VALKEY_URL and the deployment .env's disagree, a PAUSE pauses both, and a RESUME, which would
 * start spending, is refused until they agree. Returns `{ refused }`, or `{ results: [{ url, shown, res }],
 * disagreement }` with each URL as `urlShown` prints it, never with its userinfo; every client sends the deployment's
 * password by that same context.
 */
export async function killSwitchSet({ paused, env = process.env, setFn = setQueuePaused, resolveFn = killSwitchValkeyUrls, stateFn = pointerState, fs = nodeFs, uid = process.geteuid?.(), plan = null, alsoNames = [] } = {}) {
  const picked = plan ?? killSwitchPlan({ paused, env, resolveFn, stateFn, fs, uid });
  if (picked.refused) return { refused: picked.refused };
  const context = picked.context ?? null;
  const conn = context
    ? { parseConnectionFn: (u, o = {}) => parseConnection(u, { ...o, context }), redisFn: (u, o = {}) => makeRedisClient(u, { ...o, context }) }
    : {};
  // `alsoNames` (issue #964, this host's own queue, `ownQueueNamesOf`) go to the deployment's Valkey alone: on a
  // disagreement the other is not where this host's worker drains, and a pause there would write a meta key every
  // later scan of it lists.
  // A plan with no `deploymentUrl` (a caller's own) names it by `killSwitchPlan`'s rule: the second on a disagreement.
  const deploymentUrl = picked.deploymentUrl ?? (picked.urls.length > 1 ? picked.urls[1] : picked.urls[0]);
  const also = (url) => (Array.isArray(alsoNames) && alsoNames.length > 0 && url === deploymentUrl ? { alsoNames } : {});
  // Every Valkey at once (issue #842; only a pause ever names two): one that stopped answering must not hold the pause
  // of the other for its bound. The results keep the plan's order.
  const results = await Promise.all(picked.urls.map(async (url) => ({ url, shown: urlShown(url), res: await setFn({ url, paused, ...conn, ...also(url) }) })));
  return { results, disagreement: picked.urls.length > 1 ? picked.disagreement : null };
}

/**
 * The kill switch's DECISION, without acting (issue #642): which Valkeys a pause or resume reaches, or why it refuses.
 * `{ refused }`, or `{ urls, deploymentUrl, disagreement, context }` with `context` the `panelValkeyContext` every client
 * of it must take (the deployment's password) and `deploymentUrl` the one of `urls` the service reads (the `.env`'s on a
 * disagreement). Split out of `killSwitchSet` so every surface that pauses (the tools, the TUI's
 * `p`/`r` through the fleet reader, the console) refuses the same resume on the same two-Valkey disagreement, by one
 * rule rather than one copy each. `stateFn` names the deployment folder: the pi extension's pointer by default, the
 * console's own deployment folder when it passes one.
 */
export function killSwitchPlan({ paused, env = process.env, resolveFn = killSwitchValkeyUrls, stateFn = pointerState, fs = nodeFs, uid = process.geteuid?.() } = {}) {
  const { deploymentDir, owned } = stateFn();
  const context = panelValkeyContext({ env, pointerDir: deploymentDir, owned, fs, uid });
  const picked = resolveFn({ env, context });
  if (picked.error) return { refused: picked.error };
  const deploymentUrl = picked.urls.length > 1 ? picked.urls[1] : picked.urls[0];
  const resumeArgv = ["pi-dispatch", "resume", "--valkey-url", urlShown(deploymentUrl)];
  const resumeCommand = `pi-dispatch resume --valkey-url '${urlShown(deploymentUrl).replaceAll("'", "'\\''")}'`;
  if (picked.urls.length > 1 && !paused) {
    // Issue #1293 (PR 6): the refusal names both as `urlShown` prints them, so the console can offer the deployment's own
    // resume (`resumeDeployment`, which takes its URL and context from the pause plan, never from here: a refusal carries
    // no userinfo). Its sentence keeps the command for the terminal's surfaces (the tools, the panel); the console words
    // its own.
    return { disagreement: picked.disagreement, resumeCommand, resumeArgv, deploymentShown: urlShown(deploymentUrl), otherShown: urlShown(picked.urls[0]), refused: `${picked.disagreement}: resume would start jobs on one of them, so it resumes neither. Make them agree (the .env is what the service reads), or run: ${resumeCommand}` };
  }
  return { urls: picked.urls, deploymentUrl, disagreement: picked.urls.length > 1 ? picked.disagreement : null, context, resumeCommand, resumeArgv };
}

/**
 * Pause or resume EVERY queue of the fleet on one Valkey through one-shot queues: the kill switch of the tools, the
 * `/dispatch` command and, for a second Valkey, the fleet reader. Returns `switchOutcome`'s shapes, or a bare
 * `{ unreachable }` when nothing was sent at all. Each queue is one bounded step (`flipQueues`, issue #842): a pause
 * to all at once, a resume in turn, stopping at the first lost answer.
 */
export async function setQueuePaused({ url, paused, alsoNames = [], makeQueueFn = makeQueue, parseConnectionFn = parseConnection, redisFn = makeRedisClient, timeoutMs = 2500, stepTimeoutMs = SWITCH_STEP_TIMEOUT_MS, closeTimeoutMs = QUEUE_CLOSE_TIMEOUT_MS } = {}) {
  const opened = [];
  try {
    // EVERY queue in the fleet (issue #57). This is the kill switch: pausing only `pi-jobs` would stop
    // forge deliveries while a named host's cron, chained children and manual runs kept spending, and it
    // would report success for having done it. `cli.mjs`'s own comment already warns that a queue name
    // that names nothing is a silent no-op; half a deployment is the same failure, halved.
    //
    // `readHosts` RETURNS `{unreachable}` and never rejects, so the fallback is a branch, not a `.catch`.
    // It matters which: an unreadable registry means we are acting on the shared queue alone, and the
    // caller has to be able to say so rather than print a success line identical to a single-host one.
    // Issue #964: with this host's own queue (`alsoNames`, `killSwitchSet` passes it for the deployment's Valkey), which
    // a discovery that did not answer cannot name, and the scan's `incomplete` beside `blind`, which this dropped, so
    // every surface over it can say the set may be short.
    const found = await readFleetQueues({ url, redisFn, timeoutMs });
    const { blind, incomplete } = found;
    // Why the set may be short (issue #1035): the index, each row not read, and the look for queues, each as an error
    // reply's code or as a read that got no answer.
    const shortCause = shortCauseOf({
      registryUnread: Boolean(blind) && found.blindPartial !== true, registryError: found.shortErrors?.registry,
      rows: found.blindPartial === true ? (Array.isArray(found.unreadHosts) ? found.unreadHosts : []).map((name) => ({ name, error: found.hostErrors?.[name] ?? null })) : [],
      scanIncomplete: Boolean(incomplete), scanError: found.shortErrors?.scan,
    });
    // A resume takes none of them: a queue discovery did not find does not exist, has nothing to resume, and a queue built
    // to resume it would write its meta key.
    const names = paused ? unionQueueNames(found.names, (Array.isArray(alsoNames) ? alsoNames : []).filter((n) => typeof n === "string" && n !== "")) : found.names;
    // Track what actually landed. A switch that fails halfway leaves the deployment HALF paused, and
    // returning a bare `{ unreachable }` for that would be the worst answer available: the operator would
    // read it as "nothing happened" and walk away from a fleet where one host is stopped and another is
    // still spending. So the failure carries the names of the queues that did change, and of those that may have.
    const steps = await flipQueues({
      paused,
      names,
      stepMs: stepTimeoutMs,
      // Constructed one at a time, and pushed BEFORE it is used, so every connection opened is closed below.
      queueOf: (name) => {
        const q = makeQueueFn(consoleQueueConnection(url, parseConnectionFn), { name });
        opened.push(q);
        return q;
      },
    });
    return switchOutcome({ paused, names, steps, blind, incomplete, shortCause });
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    // Started, never awaited (issue #842): the kill switch's answer does not wait for N answers to QUIT. Closing a
    // queue that never connected ends it, so a step that ran out of time is not sent later.
    for (const q of opened) void closeWithin(q, closeTimeoutMs);
  }
}

/**
 * Resolve a folder's committed HEAD sha via `git -C <folder> rev-parse HEAD`, trimmed, or `null` on any
 * error (mirrors gitDirty's shape). Operator-host-trusted and pre-enqueue: the sha pins the flow-gate read
 * to the commit BEFORE the agent runs, so an agent cannot self-authorize by committing its own SKILL.md
 * (DES-AI-TRIGGER-FLOW-GATE). `exec` is injectable for tests.
 */
/**
 * The stdio of every git read here: stdin closed, stdout and stderr captured. Inherited, git's stderr reached the
 * caller's own: "fatal: not a git repository" on every insights assembly in the console's log (with the folder's host
 * path in it), and over the TUI's screen inside pi. The exit status still says what failed; the words are not shown.
 */
const GIT_READ_STDIO = Object.freeze(["ignore", "pipe", "pipe"]);

/**
 * The time these reads take of this process, which answers nobody meanwhile: each at most `eachMs`, and all of one page's at most `pageMs`
 * together. `gitPageTime()` is one page's, shared by every folder it reads; a read past it throws, which each caller says as a folder
 * that was not read.
 */
export function gitPageTime({ eachMs = 2_000, pageMs = 4_000, now = () => performance.now() } = {}) {
  let left = pageMs;
  return (exec) => (file, args, options) => {
    if (left <= 0) throw Object.assign(new Error("the page's time for git is gone"), { code: "ETIMEDOUT" });
    const from = now();
    try {
      return exec(file, args, { ...options, ...gitReadLimits(Math.max(1, Math.ceil(Math.min(eachMs, left)))) });
    } finally {
      left -= now() - from;
    }
  };
}

export function revParseHead(folder, { exec = execFileSync, time = gitPageTime() } = {}) {
  try {
    // Hardened like every other host-side read. `rev-parse` does not refresh the index, so it does not
    // invoke fsmonitor and nothing here was reachable -- but "this particular subcommand is harmless" is
    // the reasoning that left `git-dirty.mjs` unhardened while `status` sat one module over.
    const out = time(exec)("git", [...GIT_READ_FLAGS, "-C", folder, "rev-parse", "HEAD"], { encoding: "utf8", env: gitFolderEnv(folder), stdio: GIT_READ_STDIO, ...gitReadLimits() });
    const sha = out.trim();
    return sha.length > 0 ? sha : null;
  } catch {
    return null;
  }
}

export { DISPATCH_RUN_COUNT_SCRIPT } from "@edgehero/pi-dispatch/dispatch-run";

/** What a paid start says when its count against the hour was sent and not answered: nothing is given back. */
export const DISPATCH_RUN_ALLOWANCE_LOST = "Nothing was queued. The dispatch_run hourly allowance was sent this start and did not answer, so one start of this hour may have been used";

/**
 * What a paid start's preview and a Fire now say when the hour's allowance could not be read or counted because Valkey
 * did not answer, with nothing sent (issue #987): one sentence for the console's `run-enqueue` preview and Fire now
 * (`trigger-fire.mjs`), which each had words of their own, one of them with no word of what was not read.
 */
export const ALLOWANCE_UNREAD = "The dispatch_run hourly allowance could not be read. Nothing was queued.";

/**
 * The paid-start bounds shared by dispatch_run and Fire now (#750). A preview performs the determinate
 * checks without consuming the hourly allowance; the executor repeats them at HEAD and consumes it immediately
 * before enqueue. Neither a preview nor a page load may spend that allowance.
 */
export async function checkDispatchRun({
  folder, flow, aiInvoked = true, consumeRate = true, env = process.env,
  readFlowGateFn = readFlowGate, gitDirtyFn = gitDirty, localRepoProblemFn = localRepoProblem,
  revParseHeadFn = revParseHead, redisFn = makeRedisClient, now = () => Date.now(), connectTimeoutMs = VALKEY_COMMAND_TIMEOUT_MS,
}) {
  // 1. flow required (both paths). Cheapest and most definitive: a flowless AI trigger is refused, and the
  // tool's `flow` is mandatory even though the CLI's `--flow` is optional.
  if (typeof flow !== "string" || flow.trim() === "") {
    return { refused: "no flow — a flow is required to trigger a run" };
  }

  // A slash-leading "flow" is a registered extension command (issue #189, `run.command`), refused on
  // BOTH paths deliberately: commands are never AI-reachable (no chain, no dispatch_run, no opt-in --
  // stricter than flows, because no committed SKILL.md exists for a gate to read), and an operator
  // typing `/dispatch run /wf` is a user error that deserves this message, not a garbage-prose enqueue
  // of a job the runner would refuse. Everywhere else the exclusion is STRUCTURAL, not a check:
  // dispatch_run's params are exactly {folder, flow, task} and dispatch_trigger_add/_edit carry no
  // command parameter, so this refusal exists only to catch a command smuggled into the flow field.
  if (flow.trim().startsWith("/")) {
    return {
      refused: `flow '${flow}' names a command, not a flow — commands are not AI-triggerable; a registered extension command runs only from a reviewed triggers.json entry (run.command)`,
    };
  }

  const { valkeyUrl, dispatchRunRoots, dispatchRunPerHour } = resolvePaths(env);

  // 2. aiInvoked ONLY -- fail-closed folder allowlist (realpath + containment). Default roots [] refuses all.
  if (aiInvoked && !folderUnderRoots(folder, dispatchRunRoots)) {
    return { refused: "folder not under PI_DISPATCH_RUN_ROOTS" };
  }

  // 3. the worker's folder rule (BOTH paths, issue #524): `.git` at the folder itself and a commit at HEAD. The
  // worker's own sentence, shared rather than restated, so this and `pi-dispatch run` cannot drift. `gitDirty` alone
  // let a subfolder of a repository through (`git status` answers from any depth), and the worker then refused it.
  const notARepo = localRepoProblemFn(folder);
  if (notARepo) return { refused: notARepo };

  // 3b. dirty-tree, no force (BOTH paths). A local run edits the folder in place with no undo.
  const dirty = await gitDirtyFn(folder);
  if (dirty === null) return { refused: "not a usable git repository" };
  if (typeof dirty === "string") return { refused: CHANGES_NOT_KNOWN[dirty](folder) };
  if (dirty) {
    return { refused: "uncommitted changes — commit/stash, or use the CLI `pi-dispatch run --force`" };
  }

  // 4. aiInvoked ONLY -- committed flow gate at the pre-agent SHA. The sha is resolved here and NOT pinned
  // into job data: the worker re-resolves at prepare, and the enqueue->run TOCTOU window is accepted
  // (DES-AI-TRIGGER-FLOW-GATE). Only an exact `ai-trigger: allow` passes.
  if (aiInvoked) {
    const notTriggerable = `flow '${flow}' is not AI-triggerable (.pi/skills/${flow}/SKILL.md needs ai-trigger: allow at HEAD)`;
    const sha = revParseHeadFn(folder);
    if (typeof sha !== "string" || sha.trim() === "") return { refused: notTriggerable };
    const { gate, altered } = await readFlowGateFn({ folder, flow, sha });
    if (altered === true) return { refused: `${folder} holds something else than its commit says, so its flows are not read. Run \`git fsck\` there to see which object it is, and take the repository anew from its remote.` };
    if (gate !== "allow") return { refused: notTriggerable };
  }

  // 5. aiInvoked ONLY -- per-hour rate limit. INCR-then-compare like reserveBudget: a refused attempt still
  // counts (no give-back), so a burst cannot probe the cap for free. A per-hour cap of 0 disables the tool.
  // Issue #961: each command bound, so a Valkey that stopped answering ends this at the command bound, and the count
  // and its expiry in ONE script (`DISPATCH_RUN_COUNT_SCRIPT`). A count that was sent and not answered is
  // `allowanceMayBeUsed`: nothing is given back, so the caller says one start of this hour may be gone.
  // Issue #987: on the fail fast client the budget writes use (`writeClient`), connected before the count. The
  // console's `boundedClient` keeps its offline queue, so on a Valkey that REFUSED the connection the count waited
  // there for the whole command bound (5.1 s measured for a `run-enqueue` confirm) before it said nothing was
  // counted; a connect that fails answers at once. The connect has the command bound's time (`connectTimeoutMs`), so
  // a Valkey that takes the connection and answers nothing ends this when the queued count did. For every caller: the
  // `run-enqueue` preview's read and its confirm's count, the `dispatch_run` tool's, Fire now's and a canary's (the
  // trigger page's check, the preview, the confirm), and an agent's re-run.
  if (aiInvoked) {
    if (dispatchRunPerHour === 0) return { refused: "dispatch_run hourly limit (0) reached" };
    let redis;
    let sent = false;
    try {
      redis = await writeClient(valkeyUrl, redisFn, connectTimeoutMs);
      const key = dispatchRunHourKey(now());
      let count;
      if (consumeRate) {
        sent = true;
        count = Number(await redis.eval(DISPATCH_RUN_COUNT_SCRIPT, 1, key, DISPATCH_RUN_TTL_SECONDS));
      } else count = Number((await redis.get(key)) ?? 0);
      if (consumeRate ? count > dispatchRunPerHour : count >= dispatchRunPerHour) {
        return { refused: `dispatch_run hourly limit (${dispatchRunPerHour}) reached` };
      }
    } catch (err) {
      return { unreachable: err?.message ?? String(err), ...(sent && err?.valkeyMayStillRun === true ? { allowanceMayBeUsed: true } : {}) };
    } finally {
      if (redis) {
        try {
          redis.disconnect();
        } catch {
          // already closed
        }
      }
    }
  }

  return {};
}

/**
 * Enqueue a PAID local run -- the extension's one model-callable WRITE. Producer-side only: it spends
 * nothing here, so every bound refuses BEFORE any container starts; the daily cap stays the worker
 * processor's job (CONST-BUDGET-BEFORE-TOKENS). Returns a discriminated
 * `{ ok, jobId } | { refused } | { unreachable } | { invalid, partial: true, jobId? }`.
 * An `ok` the one-minute dedup swallowed also carries `deduplicated: true`, `existing` and `said` (issue #524).
 * `unreachable` is only ever a run that was NOT sent (issue #961): one that was sent and not confirmed, or whose
 * read back was lost, or whose count against the hour was lost, is `{ invalid, partial: true }`, the sentence saying
 * which and to preview again before trying again (a second try in a later minute is a second paid run).
 *
 * `aiInvoked` selects the bound set from the six-control analysis (DES-ADMIN-VIA-PI-EXTENSION):
 *   - `true`  (the `dispatch_run` tool): folder allowlist + committed flow gate + per-hour rate limit,
 *     plus the dirty-tree refusal.
 *   - `false` (the operator's `/dispatch run`): the dirty-tree refusal ONLY -- typing the command IS the
 *     approval, so the allowlist, gate, and rate limit are the AI path's compensating controls and are skipped.
 * Validation runs cheapest/most-definitive first. No spend-knob param (model/maxTurns/dailyCap/concurrency)
 * exists here; those resolve worker-side from the overlay/env. Refusal reasons carry folder/flow (operator
 * config) but NEVER task text, and nothing here logs.
 */
export async function enqueueDispatchRun({
  folder,
  flow,
  task,
  aiInvoked,
  env = process.env,
  makeQueueFn = makeQueue,
  parseConnectionFn = parseConnection,
  readFlowGateFn = readFlowGate,
  gitDirtyFn = gitDirty,
  localRepoProblemFn = localRepoProblem,
  revParseHeadFn = revParseHead,
  redisFn = makeRedisClient,
  now = () => Date.now(),
  connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS,
  interventionOrigin = "human",
}) {
  const admission = await checkDispatchRun({ folder, flow, aiInvoked, env, readFlowGateFn, gitDirtyFn, localRepoProblemFn, revParseHeadFn, redisFn, now });
  if (admission.allowanceMayBeUsed) return { invalid: DISPATCH_RUN_ALLOWANCE_LOST, partial: true };
  if (admission.refused || admission.unreachable) return admission;
  const { valkeyUrl } = resolvePaths(env);
  // The allowance is counted by now and never given back, so an answer that queued nothing says so where one was used:
  // as `{ invalid, partial }`, since "unreachable" is worded as nothing changed on every surface, and the count did.
  const unqueued = (why) => (aiInvoked ? { invalid: `Nothing was queued and one start of this hour's dispatch_run allowance was used: ${String(why).replace(/\.$/, "")}`, partial: true } : { unreachable: `${why}; nothing was queued` });

  // 6. enqueue. A root run: no chainDepth/parentJobId, and provider/model/maxTurns stay absent so they
  // resolve worker-side against the overlay/env (INT-CONFIG-OVERLAY-CONTRACT).
  // Onto THIS host's queue when the deployment declares a worker name (issue #57). The folder was
  // resolved against PI_DISPATCH_RUN_ROOTS, which is this machine's allowlist, so this machine is the
  // only one that can run it. Read straight from the environment rather than through the deployment
  // pointer, deliberately: the pointer carries PATHS and refuses capability grants, and a value that
  // decides WHICH HOST runs a job is closer to the second than the first.
  // Issue #471: from the environment the caller resolved (`panelEnv`), which takes the deployment `.env`'s name where
  // pi's environment has none, as the service's worker does: without it a folder only this machine holds went onto the
  // shared queue, where any host could pop it. Never from the pointer, whose allowlist does not carry it.
  const workerName = env.PI_WORKER_NAME;
  // Issue #961, two phases. A CONNECTED queue first, under a bound: past it nothing was sent and nothing is sent later
  // (`connectedQueue`). Then the add with no timer of its own: the queue's client bounds each command, and an add that
  // was started and threw anything but Valkey's own refusal may or may not have queued the run.
  const connected = await connectedQueue({ url: valkeyUrl, options: { ...(workerName ? { name: hostQueueName(workerName) } : {}) }, queueFn: makeQueueFn, parseConnectionFn, connectTimeoutMs });
  if (!connected.queue) return unqueued(connected.unreachable.replace(/; nothing was queued$/, ""));
  const { queue } = connected;
  let sent = false;
  try {
    sent = true;
    // Reporting (issue #524): the one-minute dedup can swallow this enqueue, and then nothing new is queued. The
    // caller must not say "queued" for that, so it gets `existing` and the shared sentence to say instead.
    const { id: jobId, existing } = await enqueueLocalJobReporting(queue, { folder, flow, task, ...(interventionOrigin === "agent" ? { agentStart: true } : {}) });
    // The add was answered and its read back was not: a job with this id is there, whose it is is not known.
    if (existing === undefined) return enqueueUnread("the run", jobId);
    if (existing) return { ok: true, jobId, deduplicated: true, existing, said: swallowedRunSentence(jobId, existing) };
    return { ok: true, jobId };
  } catch (err) {
    if (!sent || refusedByValkey(err)) return unqueued(boundedText(err?.message ?? String(err)));
    // Issue #1072: the add was refused by its client before it left, on a connection that died after the connect.
    if (addNeverLeft(err)) {
      dropDeadQueue(queue);
      return unqueued(ADD_NOT_SENT_WHY);
    }
    // The start was counted before this add when the hour's allowance applies (`aiInvoked`), and the count is never
    // given back: the sentence says so (issue #987), as Fire now's does.
    return enqueueUnconfirmed("the run", { counted: aiInvoked === true });
  } finally {
    // Started, never awaited: the answer does not wait for a QUIT.
    void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
  }
}

/**
 * Read-modify-write the settings overlay: read the current file, apply `mutate` to a copy of the overlay, and write
 * the result through the worker's own atomic `writeOverlay`. Validation stays in `writeOverlay`; a rejected candidate
 * returns `{ invalid }`. Returns `{ ok: true, overlay }`.
 *
 * Every key the file holds that this build does not know (a key a later release added) is written back as it was read,
 * in its place (issue #761): the read is `readOverlayDocument`'s, whose `carry` goes to `writeOverlay`. `mutate` still
 * sees the known keys only, so no caller can set or see a carried key, and `overlay` in the result is unchanged in
 * shape. A file written by a NEWER pi-dispatch is refused with the upgrade to name (`overlayInvalidRefusal`): this build
 * cannot say what such a file's keys mean, and its write would drop the version that says so.
 *
 * A present-but-INVALID current file is REFUSED, never rebuilt (issue #501). It used to be rebuilt from `{}` with a
 * loud notice, which turned any later `set` into an eraser: a hand-edited file that is invalid only for a duplicate
 * key still carries its `maxCostUsd` and `secretProfiles`, and the rebuild dropped both, so jobs went from refused
 * (fail closed) to running at the env cap or with none. The refusal names the read reason (key names, never values)
 * and the two ways out: fix the file, or delete it to start from an empty overlay. A MISSING file is still the
 * normal empty overlay and writes as before, and so does a BLANK one (whitespace or a byte-order mark only), which
 * holds nothing that could be lost.
 *
 * `expect` (issue #642), as for `writePauseWindows`: the `writeInputs` snapshots the change was built from (the console's
 * preview). `writeOverlay` re-reads them right before its rename and refuses, with nothing written, when one changed.
 * Without it the re-check is against this call's own read (issue #761), encoded as `fileSnapshot` encodes it (null for a
 * missing file), so a write never refuses itself and a second session's write between the read and the rename is a
 * refusal rather than a lost update. That matters more now that the write carries what it read: a carried key is
 * written back as it was at the read, so a write landing in between would otherwise be rolled back silently.
 */
export function writeSettings({ settingsFile, mutate, expect = null, fs = nodeFs, dollarEnv = undefined, deploymentDir = null }) {
  const res = readOverlayDocument(settingsFile, { fs });
  // The text this call judged, for the default re-check: the read's own for a readable or missing file, and the file's
  // snapshot for a blank one (its read is invalid, and a blank file is written over like a missing one).
  let read = res.text;
  if (res.invalid) {
    read = fileSnapshot(fs, settingsFile);
    if (!blankSettingsText(read)) return { invalid: overlayInvalidRefusal(res.invalid, { newer: res.newer === true }) };
  }
  const next = mutate({ ...(res.overlay ?? {}) });
  // Issue #501 (PR #542's review): a write that touches a dollar key is judged on the MERGED values when the caller
  // passes the env, and the answer is a WARNING returned beside the result, never a refusal: the worker's cap may come
  // from a source not visible here (`mergedDollarProblem`). Other keys are not judged.
  const warning = dollarEnv === undefined ? undefined : mergedDollarProblem(next, dollarEnv, { deploymentDir })?.warning;
  const w = writeOverlay(settingsFile, next, { fs, expect: Array.isArray(expect) ? expect : [{ path: settingsFile, text: read }], carry: res.carry ?? null });
  if (w.invalid) return { invalid: w.invalid };
  return { ok: true, overlay: next, ...(warning ? { warning } : {}) };
}

/**
 * A settings file whose text is nothing but whitespace or a byte-order mark: invalid to the worker (not JSON), but it
 * holds no key, so a write over it loses nothing and is allowed, as a missing file is. Any read error is not blank.
 * `writeSettings` and the `dispatch_set` tool's pre-confirm check (issue #540) share this one test.
 */
export function blankSettingsFile(path, fs = nodeFs) {
  try {
    return blankSettingsText(String(fs.readFileSync(path, "utf8")));
  } catch {
    return false;
  }
}

/** `blankSettingsFile`'s rule over a `fileSnapshot`: a missing (null) or unreadable file is not blank. */
function blankSettingsText(text) {
  return typeof text === "string" && !isUnreadable(text) && text.replace(/^\uFEFF/, "").trim() === "";
}

/**
 * The words for a write refused over an invalid settings file (issue #501). `reason` is `readOverlay`'s, key-only.
 * `newer` (issue #761) is a file written by a newer pi-dispatch: not broken, so the way out is the release that wrote it,
 * never an edit or a delete, either of which would lose what that release wrote.
 */
export function overlayInvalidRefusal(reason, { newer = false } = {}) {
  if (newer) {
    const said = String(reason).startsWith("settings file ") ? `the settings file was ${String(reason).slice("settings file ".length)}` : `the settings file is newer than this build (${reason})`;
    return `${said}, so nothing was written and no key in it was lost. Upgrade this panel or console to the release that wrote it`;
  }
  return `the settings file is invalid (${reason}), so nothing was written and no key in it was lost. Fix the file, or delete it to start from an empty overlay, then set again`;
}

/**
 * The value a `dispatch_set` confirm shows for a key (issue #501), before or after the change. For a dollar key it is
 * the EFFECTIVE value and where it comes from, because the overlay alone misleads exactly there: with
 * `PI_MAX_COST_USD=2` in the deployment's env and no overlay key, "maxCostUsd: (unset) -> 1000000" reads as adding a
 * cap while it raises one 500,000 times, and unsetting an overlay key falls back to the env cap, not to none. `env` is
 * `deploymentEnv()`, whose `panelEnv` reads the dollar variables from the deployment's `.env` (`PANEL_SERVICE_KEYS`).
 * Every other key keeps the overlay value, because its env default lives in the worker's config and a second copy of
 * those defaults here would drift.
 *
 * `deploymentDir` says whether the worker's environment is visible here at all. With a deployment pointer the panel
 * reads the deployment's `.env` (the file the worker reads), so a variable absent from it really is unset. With no
 * pointer the panel sees only pi's own environment, which is not the worker's (a service unit, another shell), so an
 * absent variable proves nothing and the confirm says so rather than claiming "no cap". An empty value is unset, the
 * worker's own reading (`usdSetting`).
 */
export function settingShown(key, overlay, env, { deploymentDir = null } = {}) {
  const own = overlay?.[key];
  if (!DOLLAR_SETTING_KEYS.includes(key)) return own === undefined ? "(unset)" : String(own);
  if (own !== undefined) return `${own} (overlay)`;
  const name = DOLLAR_ENV_NAMES[key];
  const fromEnv = env?.[name];
  if (typeof fromEnv === "string" && fromEnv !== "") return `${fromEnv} (env ${name})`;
  return deploymentDir === null ? "(not in the overlay; the worker's environment is not visible here)" : "(unset: no cap)";
}

/**
 * The value a setting falls back to where the settings file names none, as far as this console can know it (issue #1456): a dollar
 * key's and the turn limit's from the deployment's `.env` under `settingShown`'s rule, null for no cap, and undefined where the
 * worker's environment is not visible here or the key's default lives in the worker's configuration.
 */
export function settingUnder(key, env, { deploymentDir = null, fs = nodeFs } = {}) {
  if (DOLLAR_SETTING_KEYS.includes(key)) {
    const raw = env?.[DOLLAR_ENV_NAMES[key]];
    return typeof raw === "string" && raw !== "" ? raw : deploymentDir === null ? undefined : null;
  }
  if (key !== "maxTurns" || deploymentDir === null) return undefined;
  const read = deploymentServiceEnv({ env, dir: deploymentDir, keys: ["PI_MAX_TURNS"], fs });
  if (read.unreadable || read.untrusted || read.unread?.length > 0) return undefined;
  try { return maxTurnsFrom(read.env); } catch { return undefined; }
}

/**
 * Would this overlay, merged over the env the admin can see, break the dollar invariant (a window with no
 * `maxCostUsd`, issue #501)? The worker checks it per job (`resolveSettings`) and refuses EVERY job as
 * `settings-overlay-invalid` when it breaks, so the operator should hear about it before a `set dailyCostUsd` or an
 * `unset maxCostUsd` lands.
 *
 * Returns null when the merged values hold, else `{ warning }`, and NEVER a refusal (PR #542's review, round 2). The
 * admin cannot see every source of the worker's env: a service unit's `Environment=` line or a `--env-setup` script
 * can set `PI_MAX_COST_USD` with nothing in `.env`, so a refusal here would block a valid change (and could make
 * `unset maxCostUsd` impossible). The worker still fails closed per job, and `doctor` on the worker reads its real
 * env. The warning names what was seen: the overlay plus the deployment's `.env` with a pointer, else this session's
 * environment, which is not the worker's. An empty env value is unset, the worker's own reading.
 */
export function mergedDollarProblem(overlay, env, { deploymentDir = null } = {}) {
  const merged = {};
  for (const key of DOLLAR_SETTING_KEYS) {
    if (overlay?.[key] !== undefined) merged[key] = overlay[key];
    else {
      const fromEnv = env?.[DOLLAR_ENV_NAMES[key]];
      if (typeof fromEnv === "string" && fromEnv !== "") merged[key] = fromEnv;
    }
  }
  const broken = checkDollarInvariant(merged);
  if (broken === null) return null;
  const seen = deploymentDir === null ? "the settings overlay nor this session's environment (not the worker's)" : "the settings overlay nor the deployment's .env";
  return { warning: `${broken.invalid}. Neither ${seen} sets maxCostUsd (PI_MAX_COST_USD). A cap set elsewhere, such as the worker's service unit or its --env-setup script, is not visible here; if the worker has none, it refuses every job as settings-overlay-invalid (or, when the window is in the worker's own environment, will not start). Run \`pi-dispatch doctor\` on the worker to check` };
}

/**
 * Read-modify-write the unified triggers.json. MOVED to the worker package (issue #231,
 * `@edgehero/pi-dispatch/triggers-file`) and re-exported here so the console's six tool/dialog call
 * sites and the wizard's injection seam keep their import path: the worker's one-shot disarm made the
 * file a two-author surface, and both authors must serialize through the one locked writer -- the same
 * "reuse, never re-derive" that single-sources `parseTriggers` itself. Semantics unchanged for every
 * caller (validated fail-closed, tmp+rename atomic, missing-file repair), plus three caller-visible
 * deltas: `{ invalid }` naming the `.lock` when another write holds it (the operator answers by
 * re-pressing the key); a transient EPERM on the rename retries once before it throws (writeOverlay's
 * Windows-AV posture); and a missing parent directory now throws from the lock create naming `.lock`
 * rather than from the tmp write -- same throw contract, different message.
 */
export { writeTriggers } from "@edgehero/pi-dispatch/triggers-file";

/**
 * The console's job actions (issue #642): retry and remove a failed job (one or in bulk), re-run a finished run, answer
 * a parked run, and (issue #646) send a message into a running job or take one back. They live in `job-actions.mjs` for
 * size alone and are re-exported here, so every caller still reaches the queue through this one funnel. And the
 * worker's reserve rule, for the reserve a paid action shows before confirm.
 */
import { nextRunOf, answerFirstOf, ANSWER_WITHDRAW_REFUSALS, ADD_NOT_SENT_WHY, APPROVAL_JOB_GONE, APPROVAL_NOT_PENDING, APPROVAL_POLICY_MOVED, RUN_GONE_ANSWER, RUN_LOST_ANSWER, askingRunOf, addNeverLeft, approvalStandingOf, dropDeadQueue, boundedClient, boundedText, connectedQueue, CONFIRM_READ_TIMEOUT_MS, enqueueUnconfirmed, enqueueUnread, heldClearedAnswer, heldRefused, heldRemovalUnanswered, parkedAnswerRefusalOf, planAnswerWithdraw, questionEndUnread, questionRunLost, refusedByValkey, judgeRerun, machineWaitOf, RERUN_BAD_ID, within, trackedWrite } from "./job-actions.mjs";
import { forkFormOf, judgeFork } from "./run-fork.mjs";
import { estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";
import { fileCaseOfError } from "./file-case.mjs";
import { changeShown, readChangesOn } from "./protected-change-view.mjs";
import { mirrorUnread } from "./mirror-words.mjs";
import { inSlices, turn, whole } from "./in-slices.mjs";
import { readResidentForgeReads, readResidentLivingPage, readResidentQuestions, readResidentsView } from "./residents-view.mjs";
export { planTriggerFire, enqueueTriggerFire } from "./trigger-fire.mjs";
export { enqueueModelPoolChecks } from "./pool-check-data.mjs";
export { keepTaskPicture } from "./task-picture-view.mjs";
export { enqueueGoalsDraft, enqueuePartsDraft, enqueuePlanDraft, enqueueStepsDraft, enqueueTaskDraft } from "./task-draft-data.mjs";
export { changeHeldJob, clearModelCooldown, planCooldownClear, planHeldChange, planOtherModel, planStartNow, startOnOtherModel, startNowJob, startNowRefusal, START_NOW_SKIP_OF } from "./job-actions.mjs";
export { readOpenTodo, alreadyQueuedLine, dispatchRunAlready, goesOnUnreadLine, LOOK_FIRST, BULK_MAX, FAILED_LIST_MAX, listFailedJobs, cancelQueuedJob, cancelQueuedRefusal, changeTodo, enqueueParkedAnswer, enqueueQuestionAnswer, planTodoChange, planTodoReport, keepTodoPhoto, todoPhotoOf, enqueueRerun, enqueueSteer, parkedAnswerRefusalOf, planCancelQueued, planFailedBulk, planParkedAnswer, planQuestionAnswer, planQuestionWithdraw, questionAnswerInLine, withdrawQuestion, planApprovalEnd, endApproval, planCouncilTakeOver, takeCouncil, planAnswerWithdraw, withdrawAnswer, ANSWER_WITHDRAW_REFUSALS, planRerun, startElsewhere, rerunRefusalOf, planSteer, planSteerWithdraw, removeFailedJob, removeFailedJobs, retryFailedJob, retryFailedJobs, steerAuditTarget, steerWithdrawSentence, withdrawSteerMessage } from "./job-actions.mjs";
export { planChangeApprove, planChangeTakeBack, sendChangeStep } from "./protected-change-jobs.mjs";
export { estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";

/**
 * Read + validate the pause-windows file for display (REQ-SCOPED-PAUSE-WINDOWS). Returns `{ windows }` of
 * normalized entries (with `fromMin`/`toMin`), or `{ missing }` / `{ unreadable }` / `{ invalid }` so the viewer
 * degrades rather than throwing. Uses the SHARED `parsePauseWindows`, so the admin and the worker cannot drift on the
 * schema. Only ENOENT is missing (issue #962, `readProjects`' shape): a file that is there and cannot be read is
 * `{ unreadable: <code> }`, so a page says "no quiet windows" only of a file that does not exist.
 */
export function readPauseWindows({ pauseWindowsPath, fs = nodeFs }) {
  // No path is no file, as `readTriggers` reads it, not a read that failed.
  const text = typeof pauseWindowsPath === "string" && pauseWindowsPath !== "" ? fileSnapshot(fs, pauseWindowsPath) : null;
  if (text === null) return { missing: true };
  if (isUnreadable(text)) return { unreadable: unreadableCode(text) };
  try {
    return { windows: parsePauseWindows(text, pauseWindowsPath) };
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
}

/** What a person is told who changes one window of a file that does not load. No detail, since the parser's quotes the file. */
export const PAUSE_FILE_DOES_NOT_LOAD = "the pause-windows file does not load, so one window of it cannot be changed; nothing was changed. Fix the file, or move it aside to start from an empty one";

/**
 * Why one window of the file cannot be changed, or null when it can: the file cannot be read, does not load, or holds what a
 * write could not keep. Each of those read as "no windows" to whoever asked for row 1, over a file that may hold them all. A
 * file a newer release wrote is told to upgrade first, since moving it aside would lose what that release wrote.
 */
export function pauseWindowChangeRefusal({ pauseWindowsPath, fs = nodeFs }) {
  const read = fileSnapshot(fs, pauseWindowsPath);
  if (isUnreadable(read)) return PAUSE_FILE_DOES_NOT_LOAD;
  const held = heldPauseWindows(read, pauseWindowsPath);
  const newer = pauseWindowsNewerRefusal(held.doc, pauseWindowsPath);
  if (newer) return newer;
  if (held.problem) return PAUSE_FILE_DOES_NOT_LOAD;
  return read !== null && readPauseWindows({ pauseWindowsPath, fs }).invalid ? PAUSE_FILE_DOES_NOT_LOAD : null;
}

/**
 * Read-modify-write the pause-windows file (mirrors `writeTriggers`): `mutate(windows)` receives a copy of the
 * current raw `windows` array and returns the new array; the result is re-serialized, VALIDATED through the
 * SHARED `parsePauseWindows` (fail-closed — a rejected result is NEVER written, so the worker loader can always
 * parse it), and written ATOMICALLY (tmp + rename) so the live-reload watcher never sees a half-written file.
 * Reached from operator-typed `/dispatch pause …` handlers AND the confirm-gated `dispatch_pause_*` tools; the
 * tools route through `confirmedWrite` (an operator approves before this runs). Returns `{ ok }` or `{ invalid }`.
 *
 * `expect` (issue #640), as for `writeScopedLimits` and `writeProjects`: the `writeInputs` snapshots the change was
 * built from (the console's preview, stored in its confirm ticket). Right before the rename the file is re-read and
 * compared with them, and a difference refuses with nothing written, so a confirm applies exactly what was previewed.
 * With no `expect` the re-check is against this call's own read, which only narrows the window a concurrent write
 * could be lost in. Deliberately NOT `replaceFile`: that one refuses a symlink and keeps the file's mode and owner,
 * each a behaviour change for the extension's existing callers, which this change does not make.
 *
 * Every other top-level key of the file is carried in its place (issue #761, `pauseWindowsText`, the one serializer the
 * console's whole-list action shares), so a block a later release added survives a write from this one; a file holding
 * only `windows` is written byte for byte as it always was. A file written by a NEWER pi-dispatch is refused with
 * `{ invalid, newer: true }` and nothing written, judged on its raw `version` alone: a list with a bad window in it can still
 * be replaced here, which the console's whole-list action does. A file that is there and cannot be read refuses with nothing written, as does one holding what this writer
 * could not keep (`heldPauseWindows`): not JSON, not an object, a `windows` that is not a list, or a key written twice.
 * Rebuilt from empty, as it once was, a stray comma lost every window behind a preview and a Confirm whose words said nothing
 * of it, and the Undo only took the new row back out. A failed write or rename throws, after dropping this write's own tmp file, and both happen beside the
 * file, so the old file is whole after either.
 */
export function writePauseWindows({ pauseWindowsPath, mutate, expect = null, fs = nodeFs }) {
  // The text as read, which is also the snapshot the re-check compares against when there is no `expect`.
  const read = fileSnapshot(fs, pauseWindowsPath);
  // A failed read is not a missing file (as in `writeTriggers`, and for its reason): with an `expect` or a read that kept
  // failing, the re-check passed and the rename replaced every window with none.
  if (isUnreadable(read)) return { invalid: `the pause-windows file ${pauseWindowsPath} could not be read (${unreadableCode(read)}), so its windows cannot be kept; nothing was written` };
  const held = heldPauseWindows(read, pauseWindowsPath);
  const { doc, windows: current } = held;
  const newer = pauseWindowsNewerRefusal(doc, pauseWindowsPath);
  if (newer) return { invalid: newer, newer: true };
  if (held.problem) return { invalid: `${held.problem}; nothing was written. Fix the file, or move it aside to start from an empty one`, malformed: true };
  const next = mutate(current.map((w) => ({ ...w })));
  const text = pauseWindowsText(doc, next);
  try {
    parsePauseWindows(text, pauseWindowsPath); // the loader's own validator -- never write a file it would reject
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
  // A tmp name of its own, created exclusively, as `replaceFile` does: the console and the pi extension are two
  // processes writing this file, and a shared `<file>.tmp` would let one rename the other's bytes past its own re-check.
  const tmp = `${pauseWindowsPath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const drop = () => {
    try {
      fs.unlinkSync?.(tmp);
    } catch {
      // nothing to drop
    }
  };
  try {
    fs.writeFileSync(tmp, text, { mode: 0o644, flag: "wx" });
    const changed = expectRefusal(fs, Array.isArray(expect) ? expect : [{ path: pauseWindowsPath, text: read }]);
    if (changed) {
      drop();
      return { invalid: changed };
    }
    fs.renameSync(tmp, pauseWindowsPath);
  } catch (e) {
    drop();
    throw e;
  }
  return { ok: true };
}

/**
 * Read + validate the scoped-limits file for display (INT-SCOPED-LIMITS-FILE-CONTRACT). Returns
 * `{ limits }` of normalized rows, or `{ missing }` / `{ unreadable }` / `{ invalid }` so the viewer degrades: the
 * `{ invalid }` case includes a file written by a newer pi-dispatch (fail-loud, naming both versions).
 * Uses the SHARED `parseScopedLimits`, so the admin and the worker cannot drift on the schema.
 */
export function readScopedLimits({ scopedLimitsPath, fs = nodeFs }) {
  // Only ENOENT is missing (issue #962, `readProjects`' shape): a file that is there and cannot be read is
  // `{ unreadable: <code> }`, so a page neither counts it as holding no limit nor says it does not exist. No path is no
  // file. A caller that reads `limits` alone gets none either way, as before.
  const text = typeof scopedLimitsPath === "string" && scopedLimitsPath !== "" ? fileSnapshot(fs, scopedLimitsPath) : null;
  if (text === null) return { missing: true };
  if (isUnreadable(text)) return { unreadable: unreadableCode(text) };
  try {
    return { limits: parseScopedLimits(text, scopedLimitsPath) };
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
}

/**
 * Read-modify-write the scoped-limits file. DELIBERATELY NOT `writePauseWindows`' raw-array scavenge:
 * the read goes THROUGH the shared parser, so an existing file with a missing or NEWER `version`
 * refuses the write (`{ invalid }`) instead of being silently re-stamped v1 with its unknown fields
 * dropped — that re-stamp is exactly the cap-widening the version field exists to prevent, and it is
 * why this money file refuses; the analytics twin (`writeSubscriptions`) refuses the same way since issue #761. Only a MISSING
 * file starts from the empty v1 shape. The result is re-serialized (absent windows omitted, not
 * null-padded — the committed example's shape), re-validated fail-closed, and written tmp + rename.
 * Returns `{ ok }` (with `pending` when the worker will not take it live, below) or `{ invalid }`.
 *
 * Issue #499 part B: a `project:<id>` row this write adds or changes must name a project in `projectsPath`, the
 * projects file as the WORKER reads it (null when PI_PROJECTS_FILE is unset: no projects), or the write is refused: the
 * worker would refuse to start on it, and a running worker would keep its last good limits. A row already in the file,
 * unchanged, is not re-judged, so a row left dangling by a projects.json edit can still be deleted, and other rows
 * edited, while doctor names it; such a write returns `pending`, which says the worker applies it once its LIVE projects
 * define the id (the admin cannot see those, so it claims neither way).
 *
 * Issue #504 part C: with `envelope` (`{ file, maxCostMicros }`, the allocation envelope the worker reads and the merged
 * per-job cap), a write that would leave that envelope invalid is refused and names the conflict (`envelopeRefusal`):
 * a row lowered below a floor. `dryRun` judges everything and writes nothing, so a tool can refuse BEFORE its confirm.
 */
export function writeScopedLimits({ scopedLimitsPath, projectsPath = null, mutate, expect = null, envelope = null, dryRun = false, fs = nodeFs }) {
  const link = symlinkRefusal(fs, scopedLimitsPath, "PI_SCOPED_LIMITS_FILE");
  if (link) return { invalid: link };
  let current = [];
  // Only a MISSING file starts from the empty v1 shape, the one repair this writer performs (PR #569's review). A file
  // that is there but cannot be read (EACCES, EISDIR, EIO) refuses, as one that does not parse does: starting from
  // nothing would write a file that drops every row the operator cannot see from here.
  const existing = fileSnapshot(fs, scopedLimitsPath);
  if (isUnreadable(existing)) return { invalid: `the scoped-limits file ${scopedLimitsPath} could not be read (${unreadableCode(existing)}); nothing was written` };
  if (existing !== null) {
    try {
      current = parseScopedLimits(existing, scopedLimitsPath);
    } catch (e) {
      return { invalid: e?.message ?? String(e) };
    }
  }
  const next = mutate(current.map((l) => ({ ...l })));
  const rows = next.map((l) => Object.fromEntries(Object.entries(l).filter(([, v]) => v !== null && v !== undefined)));
  // The LOWEST version that expresses the file (issues #501 part 5, #502 part 6, #498): 1 unless a row carries a
  // dollar window, is a model row or has a forge-qualified scope, so a file of bare and folder job-count rows stays
  // readable by a worker that predates version 2.
  const text = `${JSON.stringify({ version: scopedLimitsVersionFor(rows), limits: rows }, null, 2)}\n`;
  let written;
  try {
    written = parseScopedLimits(text, scopedLimitsPath); // the loader's own validator -- never write a file it would reject
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
  const pairText = projectsPath === null || projectsPath === undefined ? null : fileSnapshot(fs, projectsPath);
  const judged = judgeProjectRows(current, written, projectsPath, fs);
  if (judged.refusal) return { invalid: judged.refusal };
  const broken = envelope ? envelopeRefusal({ envelopeFile: envelope.file, projectsPath, scopedLimitsPath, maxCostMicros: envelope.maxCostMicros, next: { limits: written }, fs }) : null;
  if (broken) return { invalid: broken };
  if (dryRun) return { ok: true, dryRun: true, text, ...(judged.pending ? { pending: judged.pending } : {}) };
  const inputs = [{ path: scopedLimitsPath, text: existing }];
  if (projectsPath !== null && projectsPath !== undefined) inputs.push({ path: projectsPath, text: pairText });
  const replaced = replaceFile({ path: scopedLimitsPath, text, inputs, expect, envName: "PI_SCOPED_LIMITS_FILE", fs });
  if (replaced.invalid) return replaced;
  return judged.pending ? { ok: true, pending: judged.pending } : { ok: true };
}

/** What `fileSnapshot` returns for a file that is there but cannot be read: a string no file's text can equal. */
const UNREADABLE = "\u0000unreadable:";

/**
 * A file's text, `null` when it does not exist (ENOENT, and only ENOENT), or `UNREADABLE` + the error code for any other
 * read failure (PR #569's review: an EACCES file read as missing let a write drop every project the admin could not
 * see). The value is also the file's identity for `replaceFile`'s re-check, so it compares as a string.
 */
function fileSnapshot(fs, path) {
  try {
    return fs.readFileSync(path, "utf8");
  } catch (e) {
    if (e?.code === "ENOENT") return null;
    return `${UNREADABLE}${typeof e?.code === "string" ? e.code : "error"}`;
  }
}
function isUnreadable(snapshot) {
  return typeof snapshot === "string" && snapshot.startsWith(UNREADABLE);
}
function unreadableCode(snapshot) {
  return snapshot.slice(UNREADABLE.length);
}

/**
 * A refusal when the file at `path` is a SYMBOLIC LINK (PR #569's second review), else null. The admin writes only a
 * regular file. Writing through a link put the rename in the target's directory under the target's name, where the
 * worker's watcher (which watches the configured path's directory for its basename) never sees it, so a tool said
 * "applied live" while the worker kept the old caps; replacing the link instead left the shared copy stale. Refusing
 * is the one rule that cannot lie. `envName` is the variable an operator points at the real file.
 */
function symlinkRefusal(fs, path, envName) {
  if (typeof fs.lstatSync !== "function") return null;
  try {
    if (!fs.lstatSync(path).isSymbolicLink()) return null;
  } catch {
    return null; // missing (or unreadable: the read reports that)
  }
  return `${path} is a symbolic link, and the admin writes only a regular file; edit the file it points to, or point ${envName} at the real path. Nothing was written`;
}

/**
 * Replace the file at `path` with `text`, ATOMICALLY, for the two money-file writers (scoped limits and projects) and
 * the subscriptions writer (issue #761).
 *
 *   - A SYMLINK is refused (`symlinkRefusal`), never written through or replaced.
 *   - The tmp file has a name of its own (`<file>.<pid>.<random>.tmp`, created exclusively), so two writers never share
 *     one and one's rename can never take the other's half-written bytes. A failure to create it is an `{ invalid }`.
 *   - The file's MODE is kept (a 0600 file stays 0600; a new file is 0644), and so are its OWNER and GROUP (PR #569's
 *     second review): an admin running as another user than the worker would otherwise leave a file the worker cannot
 *     read, which it then refuses at its next boot. When the owner cannot be given back (the admin may not chown),
 *     nothing is written and the write says why.
 *   - RE-CHECKED right before the rename against `expect`, the files AS THEY WERE when the change was built (the read
 *     before the operator's confirm; `inputs`, this call's own read, when no earlier read was made). If any changed,
 *     nothing is written and the write says so. That covers the whole dialog: a second session's write while the
 *     confirm is open is a refusal, never a silent lost update.
 *
 * The residual, stated: a write that lands between the re-check and the rename (microseconds) is still lost or still
 * pairs badly with the other file. There is no lock across the two files. Returns `{ ok }` or `{ invalid }`.
 */
function replaceFile({ path, text, inputs, expect = null, envName, fs }) {
  const link = symlinkRefusal(fs, path, envName);
  if (link) return { invalid: link };
  let before = null;
  if (typeof fs.statSync === "function") {
    try {
      before = fs.statSync(path);
    } catch {
      // A new file: 0644, the mode these writers always gave it, owned by whoever writes it.
    }
  }
  const mode = before ? before.mode & 0o777 : 0o644;
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const drop = () => {
    try {
      fs.unlinkSync?.(tmp);
    } catch {
      // nothing to drop
    }
  };
  const code = (e) => (typeof e?.code === "string" ? e.code : "error");
  try {
    fs.writeFileSync(tmp, text, { mode, flag: "wx" });
  } catch (e) {
    drop();
    return { invalid: `${path} could not be written (${code(e)}: a new file beside it could not be created); nothing was written` };
  }
  try {
    // `mode` on create is masked by the umask; set it exactly.
    fs.chmodSync?.(tmp, mode);
  } catch {
    // best effort: the file was still created with the umask applied
  }
  if (before && typeof fs.chownSync === "function" && typeof fs.statSync === "function") {
    let now = null;
    try {
      now = fs.statSync(tmp);
    } catch {
      // judged below as a mismatch
    }
    if (!now || now.uid !== before.uid || now.gid !== before.gid) {
      try {
        fs.chownSync(tmp, before.uid, before.gid);
      } catch (e) {
        drop();
        return { invalid: `${path} is owned by uid ${before.uid} gid ${before.gid}, and the new file could not be given that owner (${code(e)}), so the worker might not read it; run this as that user. Nothing was written` };
      }
    }
  }
  const changed = expectRefusal(fs, Array.isArray(expect) ? expect : inputs);
  if (changed) {
    drop();
    return { invalid: changed };
  }
  try {
    fs.renameSync(tmp, path);
  } catch (e) {
    drop();
    throw e;
  }
  return { ok: true };
}

/**
 * The files a write is judged against, as `{ path, text }` snapshots (PR #569's second review): a tool reads them
 * BEFORE its confirm and passes them back as `expect`, so the re-check before the rename covers the dialog.
 */
export function writeInputs({ paths, fs = nodeFs }) {
  return paths.filter((p) => p !== null && p !== undefined).map((p) => ({ path: p, text: fileSnapshot(fs, p) }));
}

/**
 * Put back the exact bytes the projects or the limits file held before one change (issue #1762), only while it still holds `expect`, the
 * bytes that change left; `text` null is a file that was not there, which goes. The writers above lay a file out anew, so they cannot.
 */
export function restoreFileText({ path, text, expect, fs = nodeFs }) {
  if (text !== null) return replaceFile({ path, text, inputs: [], expect: [{ path, text: expect }], envName: "its setting", fs });
  const changed = symlinkRefusal(fs, path, "its setting") ?? expectRefusal(fs, [{ path, text: expect }]);
  if (changed) return { invalid: changed };
  try { fs.unlinkSync(path); } catch (e) { if (e?.code !== "ENOENT") return { invalid: `${path} could not be removed (${typeof e?.code === "string" ? e.code : "error"})` }; }
  return { ok: true };
}

/**
 * Judge a write's `project:<id>` rows against the projects file the worker reads (`projectsPath`, null when
 * PI_PROJECTS_FILE is unset: no projects, the worker's reading), issue #499 part B. Returns `{ refusal }` when a row the
 * write adds or changes names a missing project, or the file cannot be read or parsed while such a row is in play;
 * `{ pending }` when only an UNCHANGED row names a project the file on disk does not define; else `{}`.
 *
 * `pending` says only what the admin can know. The worker judges a limits edit against its LIVE projects too, and those
 * usually still define the id (the projects edit that dropped it was kept out), so the write is then live; the admin
 * cannot see the worker's live projects, so it neither claims that nor its opposite.
 */
function judgeProjectRows(before, after, projectsPath, fs) {
  const rows = after.filter((row) => isProjectScope(row.scope));
  if (rows.length === 0) return {};
  const unchanged = new Set(before.map((row) => JSON.stringify(row)));
  const touched = rows.filter((row) => !unchanged.has(JSON.stringify(row)));
  const waitFor = (list) => {
    const ids = [...new Set(list.map((row) => row.scope.slice("project:".length)))].join(", ");
    return `the worker applies this once its live projects define ${ids}; if they do not, it keeps its last good limits. Run pi-dispatch doctor`;
  };
  let projects = [];
  if (projectsPath !== null && projectsPath !== undefined) {
    let text;
    let why = null;
    try {
      text = fs.readFileSync(projectsPath, "utf8");
    } catch (e) {
      // Set but unreadable (missing included): the worker cannot load it either. Named as unreadable, never as a
      // missing project, so the operator fixes the file rather than adding a project that is already there.
      why = `the projects file ${projectsPath} could not be read (${typeof e?.code === "string" ? e.code : "error"})`;
    }
    if (why === null) {
      try {
        projects = parseProjects(text, projectsPath);
      } catch (e) {
        why = `the projects file does not load (${e?.message ?? String(e)})`;
      }
    }
    if (why !== null) return touched.length > 0 ? { refusal: `${why}, so a project row cannot be checked; fix it first. Nothing was written` } : { pending: `${why}; ${waitFor(rows)}` };
  }
  const missing = danglingProjectRows(rows, projects).map((d) => rows[d.index]);
  const where = projectsPath ? `the projects file ${projectsPath}` : "the projects file (PI_PROJECTS_FILE is unset, so there are no projects)";
  const added = missing.filter((row) => touched.includes(row)).map((row) => row.scope);
  if (added.length > 0) return { refusal: `${added.join(", ")} names a project that is not in ${where}; add the project there first. Nothing was written` };
  if (missing.length > 0) return { pending: `${missing.map((row) => row.scope).join(", ")} names a project that is not in ${where}; ${waitFor(missing)}` };
  return {};
}

/** Why a projects write cannot happen with PI_PROJECTS_FILE unset: the worker reads no projects file then. */
const PROJECTS_UNSET = "PI_PROJECTS_FILE is unset, so the worker reads no projects file and a project written here would decide nothing. Set it in the deployment's .env (pi-dispatch up does) and restart the worker. Nothing was written";

/**
 * Read + validate the projects file for display (issue #499 part C, INT-PROJECTS-FILE-CONTRACT), through the SHARED
 * `parseProjects`. `projectsPath` is the file the WORKER reads (`resolvePaths().projectsFile`): null when
 * PI_PROJECTS_FILE is unset, which reads `{ unset }` (the worker has no projects then, so the panel shows none rather
 * than a cwd file the worker never loads). `{ projects }`, or `{ missing }` / `{ invalid }` so the viewer degrades. A
 * `name` rides in the result for the panel to escape and isolate where it renders; it is never logged.
 */
export function readProjects({ projectsPath, fs = nodeFs }) {
  if (projectsPath === null || projectsPath === undefined) return { unset: true };
  // Only ENOENT is missing (PR #569's review): a file the admin cannot read is `{ unreadable: <code> }`, and the panel
  // says so rather than calling it missing.
  const text = fileSnapshot(fs, projectsPath);
  if (text === null) return { missing: true };
  if (isUnreadable(text)) return { unreadable: unreadableCode(text) };
  try {
    // Issue #1242: words the file holds that nobody sees are read without them, and the project's page says which.
    const unseen = projectWordsUnseen(text);
    return { projects: parseProjects(text, projectsPath), ...(unseen.length > 0 ? { unseen } : {}) };
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
}

/**
 * Plan a read-modify-write of the projects file without writing it (issue #499 part C): what `writeProjects` would
 * write, or why it refuses. The tools call it BEFORE their confirm, so an operator is never asked to approve a change
 * the write would refuse, and `writeProjects` calls it again after the confirm, so a file that changed in between is
 * judged as it is then.
 *
 * `mutate(projects)` receives copies of the parsed projects (`{ id, name, members }`) and returns the new list. The
 * existing file goes THROUGH the parser, so a file that does not load, or a newer `version`, refuses the write (this is
 * a money file: which project a scope is in decides which project row counts it). Only a MISSING file starts from no
 * projects. The result is re-validated by `parseProjects`, the worker's own loader.
 *
 * THE PAIR RULE (issue #499 part B), from the projects side. The worker keeps its last good projects when an edit would
 * leave a `project:<id>` row in scoped-limits.json naming a project that is gone (`pairWith`), so this refuses a write
 * that removes an id a row on disk names: delete or change the row first. An id the write does not remove is never
 * judged, so a row that ALREADY dangles cannot block an unrelated edit; such a write returns `pending`, in the words
 * `writeScopedLimits` uses, because the admin cannot see what the worker has live. When the scoped-limits file cannot
 * be read or parsed and the write removes an id, the row cannot be checked, so it is refused.
 *
 * Returns `{ text, projects, optOutEnds, pending? }` or `{ invalid, blocker? }`, `optOutEnds` the members whose project opted out of
 * follow-ups and that no project opts out after this write (issue #1309, `followUpsBackOn`). Optional typed blocker facts let a person page
 * name the actual bundle, row, floor or unread source without parsing or repeating the tool's diagnostic. No message
 * quotes a `name`.
 */
export function planProjectsWrite({ projectsPath, scopedLimitsPath = null, triggersPath = null, mutate, envelope = null, fs = nodeFs }) {
  if (projectsPath === null || projectsPath === undefined) return { invalid: PROJECTS_UNSET };
  const link = symlinkRefusal(fs, projectsPath, "PI_PROJECTS_FILE");
  if (link) return { invalid: link };
  let current = [];
  // Only a MISSING file starts from no projects (PR #569's review): an unreadable one read as missing let an add replace
  // every project with the one added.
  const existing = fileSnapshot(fs, projectsPath);
  if (isUnreadable(existing)) return { invalid: `the projects file ${projectsPath} could not be read (${unreadableCode(existing)}), so its projects cannot be kept; nothing was written` };
  if (existing !== null) {
    try {
      current = parseProjects(existing, projectsPath);
    } catch (e) {
      return { invalid: e?.message ?? String(e) };
    }
  }
  const next = mutate(current.map((p) => ({ ...p, members: [...p.members] })));
  // Issue #1285: no write adds a project whose id one of the console's own addresses takes (a project add, a starter's
  // apply, any other writer); one the file already names stays, so an edit or a delete of it still applies.
  const had = new Set(current.map((p) => p.id));
  const taken = next.map((p) => p?.id).find((id) => typeof id === "string" && !had.has(id) && Object.hasOwn(RESERVED_PROJECT_IDS, id));
  if (taken !== undefined) return { invalid: `${taken} is ${RESERVED_PROJECT_IDS[taken]}; give the project another id` };
  // The stored shape: `name` only when there is one, the committed example's shape.
  // Issue #1254: a project's roadmap settings ride along, so no write here drops them (`storedRoadmap`).
  // Issue #1240: and its council, whose caps, mandate and notes no write here may drop (`storedCouncil`).
  // Issue #1416: and its egress lists, whose loss would open a blocked host again (`storedEgress`).
  // Issue #1605: and its logins, whose loss would have another plan pay for its work (`storedLogins`), with what holds its work to them (issue #1778, `storedOnlyLogins`).
  // Issue #1876: and its switch for any site, whose loss would shut sites on its jobs with no word, and who turned it on with it.
  // Issue #1309 part 3: its opt-out of follow-ups too, stored only when it opts out: dropped, the paid jobs it stops start.
  // Issue #1315: and what it keeps for a person (`optOut`).
  // Issue #1572: and the rules that say what its tasks were for (`taskKinds`).
  // Issue #1668: and its parts, whose loss would end their weeks (`progress`).
  // Issue #1363: and its goal, as the writer in front of this one hands it on: one that says none takes it away, which is refused by
  // no version, so every writer that rebuilds an entry keeps it (write-plans.mjs).
  const rows = next.map((p) => ({ ...(p?.name === null || p?.name === undefined ? { id: p?.id, members: p?.members } : { id: p.id, name: p.name, members: p.members }), ...(p?.roadmap ? { roadmap: storedRoadmap(p.roadmap) } : {}), ...(p?.followUps === false ? { followUps: false } : {}), ...(p?.council ? { council: storedCouncil(p.council) } : {}), ...(p?.goal ? { goal: storedGoal(p.goal) } : {}), ...(storedEgress(p?.egress) ? { egress: storedEgress(p.egress) } : {}), ...(p?.optOut?.length > 0 ? { optOut: p.optOut } : {}), ...(p?.taskKinds?.length > 0 ? { taskKinds: storedTaskKinds(p.taskKinds) } : {}), ...(p?.progress ? { progress: p.progress } : {}), ...(p?.logins === undefined || p.logins === null ? {} : { logins: p.logins }) , ...(p?.onlyLogins === undefined || p.onlyLogins === null ? {} : { onlyLogins: p.onlyLogins }), ...(p?.anySite === undefined || p.anySite === null ? {} : { anySite: p.anySite }) }));
  // The LOWEST version the rows need (issue #761, `projectsVersionFor`), never a literal: both are 1 today, and a literal
  // would either stamp every file with a version older builds refuse or fail to stamp the field that needs it.
  const text = `${JSON.stringify({ version: projectsVersionFor(rows), projects: rows }, null, 2)}\n`;
  let written;
  try {
    written = parseProjects(text, projectsPath, { write: true }); // the loader's own validator -- never write a file it would refuse
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
  // Written in the STORED spelling the loader just produced (members resolved and qualified as `projectOf` matches
  // them, the name trimmed), so the file says what the worker will read rather than what was typed.
  const stored = written.map((p) => ({ ...(p.name === null ? { id: p.id, members: p.members } : { id: p.id, name: p.name, members: p.members }), ...(p.roadmap ? { roadmap: storedRoadmap(p.roadmap) } : {}), ...(p.followUps === false ? { followUps: false } : {}), ...(p.council ? { council: storedCouncil(p.council) } : {}), ...(p.goal ? { goal: storedGoal(p.goal) } : {}), ...(p.egress ? { egress: storedEgress(p.egress) } : {}), ...(p.optOut ? { optOut: p.optOut } : {}), ...(p.taskKinds ? { taskKinds: storedTaskKinds(p.taskKinds) } : {}), ...(p.progress ? { progress: storedProgress(p.progress) } : {}), ...(p.logins ? { logins: storedLogins(p.logins) } : {}) , ...(p.onlyLogins ? { onlyLogins: storedOnlyLogins(p.onlyLogins) } : {}), ...(p.anySite ? { anySite: storedAnySite(p.anySite) } : {}) }));
  const finalText = `${JSON.stringify({ version: projectsVersionFor(stored), projects: stored }, null, 2)}\n`;
  const kept = new Set(written.map((p) => p.id));
  const removed = current.map((p) => p.id).filter((id) => !kept.has(id));
  let limits = [];
  let raw = null;
  if (scopedLimitsPath !== null && scopedLimitsPath !== undefined) {
    // No scoped-limits file (ENOENT only): no row can name a project. A file that is there but cannot be read, or does
    // not parse, cannot rule a row out, so a write that removes an id refuses (PR #569's review).
    raw = fileSnapshot(fs, scopedLimitsPath);
    if (isUnreadable(raw)) {
      if (removed.length > 0) return { invalid: `the scoped-limits file ${scopedLimitsPath} could not be read (${unreadableCode(raw)}), so a row naming ${removed.join(", ")} cannot be ruled out; fix it first. Nothing was written`, blocker: { kind: "source", source: "scoped-limits" } };
    } else if (raw !== null) {
      try {
        limits = parseScopedLimits(raw, scopedLimitsPath);
      } catch (e) {
        if (removed.length > 0) return { invalid: `the scoped-limits file does not load (${e?.message ?? String(e)}), so a row naming ${removed.join(", ")} cannot be ruled out; fix it first. Nothing was written`, blocker: { kind: "source", source: "scoped-limits" } };
        limits = [];
      }
    }
  }
  // The files this plan was judged against, as read: `writeProjects` re-reads each right before its rename.
  const inputs = [{ path: projectsPath, text: existing }];
  if (scopedLimitsPath !== null && scopedLimitsPath !== undefined) inputs.push({ path: scopedLimitsPath, text: raw });
  // Issue #704: a project a secret bundle names keeps its membership. Which jobs hold a bundle is decided by which
  // project they are in, so a member added (or a project created under a bundled id) would hand those jobs the
  // project's whole environment, and the confirm-gated project tools are model-callable: a model must not widen a
  // secret grant by editing a list. The scoped-limits "names this project" rule's shape, judged on the triggers file
  // the worker reads, before the confirm and again by `writeProjects` after it.
  if (triggersPath !== null && triggersPath !== undefined) {
    const triggersText = fileSnapshot(fs, triggersPath);
    inputs.push({ path: triggersPath, text: triggersText });
    const touched = (ids) => {
      const before = new Map(current.map((p) => [p.id, [...p.members].sort().join("\n")]));
      const after = new Map(written.map((p) => [p.id, [...p.members].sort().join("\n")]));
      return ids.filter((id) => (before.get(id) ?? null) !== (after.get(id) ?? null));
    };
    if (isUnreadable(triggersText)) {
      const changed = touched([...new Set([...current, ...written].map((p) => p.id))]);
      if (changed.length > 0) return { invalid: `the triggers file ${triggersPath} could not be read (${unreadableCode(triggersText)}), so a secret bundle naming ${changed.join(", ")} cannot be ruled out; fix it first. Nothing was written`, blocker: { kind: "source", source: "triggers" } };
    } else if (triggersText !== null) {
      let bundles = null;
      try {
        bundles = parseTriggersDocument(triggersText, triggersPath).secretBundles;
      } catch {
        const changed = touched([...new Set([...current, ...written].map((p) => p.id))]);
        // Parser diagnostics can quote a rejected declaration, including its secret reference. Every project
        // surface shares this planner, so keep those diagnostics on the host's doctor, never in a page or tool.
        if (changed.length > 0) return { invalid: `the triggers file does not load, so a secret bundle naming ${changed.join(", ")} cannot be ruled out; run pi-dispatch doctor and fix the triggers file first. Nothing was written`, blocker: { kind: "source", source: "triggers" } };
      }
      if (bundles !== null) {
        const byProject = new Map(Object.entries(bundles).map(([id, b]) => [b.project, id]));
        const changed = touched([...byProject.keys()]);
        if (changed.length > 0) {
          const named = changed.map((p) => `secretBundles ${JSON.stringify(byProject.get(p))} (project ${p})`).join(", ");
          return { invalid: `${named} in ${triggersPath} names this project, and a change to its members would change which jobs hold that bundle's secrets; change the bundle in triggers.json first. Nothing was written`, blocker: { kind: "bundle", bindings: changed.map((project) => ({ project, bundle: byProject.get(project) })) } };
        }
      }
    }
  }
  // Issue #504 part C: a project removed or renamed that the allocation envelope floors would leave the envelope
  // invalid (`envelopeRefusal`), so it is refused here, before the confirm and again after it, naming the conflict.
  let envelopeBlocker = null;
  const broken = envelope ? envelopeRefusal({ envelopeFile: envelope.file, projectsPath, scopedLimitsPath, maxCostMicros: envelope.maxCostMicros, next: { projects: written }, fs, onRefusal: (facts) => { envelopeBlocker = facts; } }) : null;
  if (broken) return { invalid: broken, ...(envelopeBlocker ? { blocker: envelopeBlocker } : {}) };
  const optOutEnds = followUpsBackOn(current, written);
  const shadowFreed = mergeShadowFreed(current, written);
  const dangling = danglingProjectRows(limits, written);
  const blocking = dangling.filter((d) => removed.includes(d.id));
  if (blocking.length > 0) {
    const rows = blocking.map((d) => `project:${d.id} (index ${d.index})`).join(", ");
    return { invalid: `${rows} in ${scopedLimitsPath} names this project, and the worker keeps its last good projects while a row names a missing one; delete or change that row first (dispatch_limit_delete or dispatch_limit_edit). Nothing was written`, blocker: { kind: "limits", rows: blocking.map((d) => ({ project: d.id, index: d.index })) } };
  }
  if (dangling.length > 0) {
    const ids = [...new Set(dangling.map((d) => d.id))].join(", ");
    return { text: finalText, projects: written, inputs, optOutEnds, shadowFreed, pending: `${dangling.map((d) => `project:${d.id}`).join(", ")} in ${scopedLimitsPath} names a project that is not in this file; the worker applies this once its live scoped limits no longer name ${ids}; if they do, it keeps its last good projects. Run pi-dispatch doctor` };
  }
  return { text: finalText, projects: written, inputs, optOutEnds, shadowFreed };
}

/**
 * Read-modify-write the projects file (issue #499 part C): `planProjectsWrite`, then `replaceFile` (a symlink refused,
 * a tmp file of its own, the mode and owner kept, both judged files re-checked before the rename against `expect`, the
 * tool's pre-confirm plan's `inputs`), so the worker's live-reload watcher never reads half a file. Reached only from
 * the confirm-gated `dispatch_project_*` tools. Returns `{ ok, pending? }` or `{ invalid }`.
 *
 * NO WRITE ENDS AN OPT-OUT OF FOLLOW-UPS WITHOUT SAYING SO (issue #1309): where a member would stop being opted out, so that paid
 * runs start for it by themselves, the write is refused unless its caller names that member in `optOutEnds`, which the plans a
 * person confirms with the cost beside it do. Every other writer, and the next one, is refused here. The same goes for a member whose
 * project keeps Back to shadow for a person (`shadowFreed`, issue #1315).
 */
export function writeProjects({ projectsPath, scopedLimitsPath = null, triggersPath = null, mutate, expect = null, envelope = null, optOutEnds = [], shadowFreed = [], fs = nodeFs }) {
  const plan = planProjectsWrite({ projectsPath, scopedLimitsPath, triggersPath, mutate, envelope, fs });
  if (plan.invalid) return { invalid: plan.invalid };
  const unsaid = plan.optOutEnds.filter((member) => !optOutEnds.includes(member));
  if (unsaid.length > 0) return { invalid: `this would turn follow-ups on again for ${unsaid.join(", ")}, whose project opted out of them; a person does that on the project's page. Nothing was written` };
  const freed = plan.shadowFreed.filter((member) => !shadowFreed.includes(member));
  if (freed.length > 0) return { invalid: `this would let an agent put merging back in shadow by itself again for ${freed.join(", ")}, whose project keeps that for a person; a person does that on the project's page. Nothing was written` };
  const replaced = replaceFile({ path: projectsPath, text: plan.text, inputs: plan.inputs, expect, envName: "PI_PROJECTS_FILE", fs });
  if (replaced.invalid) return replaced;
  return plan.pending ? { ok: true, pending: plan.pending } : { ok: true };
}

// ── the allocation envelope and the applied split (issue #504 part C) ───────────────────────────────────────────────
//
// The admin's half of delegated allocation (`REQ-DELEGATED-ALLOCATION`, `DES-DELEGATED-ALLOCATION-INSIDE-ENVELOPE`).
// Every rule is the WORKER's: the envelope goes through its `parseEnvelope`, a plan through its `applyPlan` (the ladder,
// the step, the compare-and-set, the audit row first), a revert through its `revert`. This module only finds the files
// and the Valkey, and never re-derives a number.

/** Why an envelope write cannot happen with PI_ENVELOPE_FILE unset: the worker reads no envelope then. */
const ENVELOPE_UNSET = "PI_ENVELOPE_FILE is unset, so the worker reads no envelope and delegation is off; set it in the deployment's .env (docs/allocation.md) and restart the worker. Nothing was written";

/** The Valkey keys of the applied split; `prefix` exists for the live tests alone, as in `makeAllocationState`. */
function allocKeys(prefix) {
  return prefix ? { plan: `${prefix}:plan`, log: `${prefix}:log`, expected: `${prefix}:envelope:expected`, snapshot: `${prefix}:snapshot` } : { plan: ALLOC_PLAN_KEY, log: ALLOC_LOG_KEY, expected: ALLOC_EXPECTED_KEY, snapshot: PORTFOLIO_EVIDENCE_KEY };
}

/**
 * The per-job cost cap the worker judges the envelope against (its `envelopeCap`): the settings overlay's `maxCostUsd`
 * over `PI_MAX_COST_USD`, in integer micro-dollars, or null. `overlay` overrides the file's, for a write being judged.
 */
export function envelopeJobCap({ settingsFile, env = {}, overlay = undefined, fs = nodeFs }) {
  const ov = overlay !== undefined ? overlay : readSettingsView({ settingsFile, fs })?.overlay;
  return deploymentDollarCaps(ov ?? {}, env).jobCapMicros;
}

/**
 * What the run an answer starts may hold (issue #1357), for Needs you to name a cost before anyone presses:
 * `{ limitMicros }`, the rule's own limit under the deployment's, null where neither sets one; and for an approval
 * `raiseMicros`, the limit an approval raises the one run to, where one was declared. `run` is the comment trigger's entry,
 * or for an approval the job that asked, whose terms its decision is held to (`APPROVAL_POLICY_MOVED`). `{}` where the
 * settings could not be read or hold a value nobody can parse: nothing is named then, and the preview says it.
 */
export function answerLimitsOf(run, approval, { settingsFile, env = {}, fs = nodeFs }) {
  try {
    const settings = typeof settingsFile === "string" && settingsFile !== "" ? readSettingsView({ settingsFile, fs }) : { overlay: {} };
    if (settings.invalid) return {};
    // The deployment's cap as the worker takes it (the overlay's over the environment's); a value nobody can parse throws.
    const own = settings?.overlay?.maxCostUsd;
    const deployment = own !== undefined && own !== null ? own : env[DOLLAR_ENV_NAMES.maxCostUsd] || null;
    const raise = approval ? (run?.gateBudgetRaiseUsd ?? null) : null;
    const malformed = () => { throw new TypeError("not an amount"); };
    return { limitMicros: effectiveCostCapMicros(run?.maxCostUsd, deployment, malformed), ...(raise === null ? {} : { raiseMicros: effectiveCostCapMicros(raise, deployment, malformed) }) };
  } catch {
    return {};
  }
}

/**
 * The projects and scoped limits an envelope is judged against, read the way the worker reads them: a file that is
 * missing, unreadable or invalid counts as empty (its own reader says why; the envelope parse then names the floor it
 * can no longer place).
 */
function envelopeContext({ projectsPath, scopedLimitsPath, fs }) {
  const parsed = (path, parse) => {
    if (path === null || path === undefined) return [];
    const text = fileSnapshot(fs, path);
    if (text === null || isUnreadable(text)) return [];
    try {
      return parse(text, path);
    } catch {
      return [];
    }
  };
  return { projects: parsed(projectsPath, parseProjects), limits: parsed(scopedLimitsPath, parseScopedLimits) };
}

/**
 * Read + validate the envelope file (INT-ENVELOPE-FILE-CONTRACT) through the worker's own `parseEnvelope`, judged
 * against the projects and scoped limits on disk and the merged per-job cap. `{ unset }` when PI_ENVELOPE_FILE is
 * unset (no delegation anywhere), `{ missing }`, `{ unreadable }`, `{ invalid }` (the parser's message, which names the
 * field and never a value), else `{ envelope, digest, projects }`.
 */
export function readEnvelope({ envelopeFile, projectsPath = null, scopedLimitsPath = null, maxCostMicros = null, fs = nodeFs }) {
  if (envelopeFile === null || envelopeFile === undefined) return { unset: true };
  const text = fileSnapshot(fs, envelopeFile);
  if (text === null) return { missing: true };
  if (isUnreadable(text)) return { unreadable: unreadableCode(text) };
  const ctx = envelopeContext({ projectsPath, scopedLimitsPath, fs });
  try {
    const envelope = parseEnvelope(text, envelopeFile, { ...ctx, maxCostMicros });
    return { envelope, digest: envelopeDigest(envelope), projects: ctx.projects };
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
}

/**
 * The admin writers' cross-check of the envelope (issue #504 part C): would `next` (`{ projects?, limits?,
 * maxCostMicros? }`, the parsed result of a projects, scoped-limits or per-job cap write) leave the LIVE envelope
 * invalid? A floored project removed, an id the floors name gone, a project row lowered below its floor, the per-job cap
 * removed: each makes the worker keep its last good envelope, doctor fail and the next start refuse. Returns the
 * refusal, naming the conflict in the parser's words, or null.
 *
 * Only a write that BREAKS a loading envelope is refused. With no envelope, or one that does not load from the files as
 * they are, null: that envelope is broken already, doctor names it, and refusing every unrelated edit would only keep
 * the operator from the edit that fixes it.
 */
export function envelopeRefusal({ envelopeFile, projectsPath = null, scopedLimitsPath = null, maxCostMicros = null, next = {}, fs = nodeFs, onRefusal = null }) {
  if (envelopeFile === null || envelopeFile === undefined) return null;
  const text = fileSnapshot(fs, envelopeFile);
  if (text === null || isUnreadable(text)) return null;
  const cur = envelopeContext({ projectsPath, scopedLimitsPath, fs });
  let loaded;
  try {
    loaded = parseEnvelope(text, envelopeFile, { ...cur, maxCostMicros });
  } catch {
    return null;
  }
  const after = {
    projects: next.projects ?? cur.projects,
    limits: next.limits ?? cur.limits,
    maxCostMicros: next.maxCostMicros !== undefined ? next.maxCostMicros : maxCostMicros,
  };
  try {
    parseEnvelope(text, envelopeFile, after);
    return null;
  } catch (e) {
    // The parser's message is for existing tool callers. A person page gets only verified semantic blockers.
    if (typeof onRefusal === "function" && Array.isArray(after.projects) && loaded?.floors && typeof loaded.floors === "object") {
      const kept = new Set(after.projects.map((p) => p.id));
      const projects = Object.keys(loaded.floors).filter((id) => !kept.has(id) && id !== "_other");
      if (projects.length) onRefusal({ kind: "envelope-floor", projects });
    }
    return `this change would leave the allocation envelope invalid (${e?.message ?? String(e)}), and the worker would keep its last good envelope and refuse to start on it; change the envelope first (dispatch_envelope_set) or in the same edit. Nothing was written`;
  }
}

/** A plain JSON object (not an array, not null). */
function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** The envelope's raw keys a write may set, in the file's own order (INT-ENVELOPE-FILE-CONTRACT). */
const ENVELOPE_DELEGATION_FIELDS = Object.freeze(["enabled", "writers", "maxStepPct", "minIntervalHours", "maxPlanDays"]);

/**
 * `raw` (the envelope file's JSON) with `change` applied: `window` and `totalUsd` replace; `floorsUsd` and
 * `defaultWeights` merge per id (null removes the id); each delegation field replaces its own. Nothing else is touched,
 * so the file keeps every key and its order. The parser judges the result; this function judges nothing.
 */
function applyEnvelopeChange(raw, change) {
  const next = { ...raw };
  if (change.window !== undefined) next.window = change.window;
  if (change.totalUsd !== undefined) next.totalUsd = change.totalUsd;
  for (const field of ["floorsUsd", "defaultWeights"]) {
    if (change[field] === undefined) continue;
    const merged = isPlainObject(raw[field]) ? { ...raw[field] } : {};
    for (const [id, value] of Object.entries(change[field] ?? {})) {
      if (value === null) delete merged[id];
      else merged[id] = value;
    }
    next[field] = merged;
  }
  const delegation = isPlainObject(change.delegation) ? change.delegation : {};
  if (ENVELOPE_DELEGATION_FIELDS.some((f) => delegation[f] !== undefined)) {
    const merged = isPlainObject(raw.delegation) ? { ...raw.delegation } : {};
    for (const f of ENVELOPE_DELEGATION_FIELDS) if (delegation[f] !== undefined) merged[f] = delegation[f];
    next.delegation = merged;
  }
  return next;
}

/**
 * The lines a confirm shows for an envelope change: each normalized field that differs, before and after, in dollars
 * and plain numbers. Every value is the PARSER's (ids that matched the id charset, integers, micro-dollars), so no text
 * an editor typed reaches the dialog.
 */
export function envelopeChangeLines(before, after) {
  const usd = (m) => (Number.isSafeInteger(m) ? `$${formatMicros(m)}` : "-");
  const lines = [];
  const say = (label, a, b) => {
    if (a !== b) lines.push(`${label}: ${a} to ${b}`);
  };
  say("window", before?.window ?? "-", after.window);
  say("total", before ? usd(before.totalMicros) : "-", usd(after.totalMicros));
  const ids = [...new Set([...Object.keys(before?.floors ?? {}), ...Object.keys(after.floors)])].sort();
  for (const id of ids) say(`floor ${id}`, before?.floors?.[id] === undefined ? "-" : usd(before.floors[id]), after.floors[id] === undefined ? "-" : usd(after.floors[id]));
  for (const id of ids) say(`default weight ${id}`, String(before?.defaultWeights?.[id] ?? "-"), String(after.defaultWeights[id] ?? "-"));
  const d0 = before?.delegation ?? {};
  const d1 = after.delegation;
  say("delegation", d0.enabled === undefined ? "-" : d0.enabled ? "on" : "off", d1.enabled ? "on" : "off");
  say("writers", (d0.writers ?? []).join(", ") || "-", (d1.writers ?? []).join(", ") || "-");
  for (const f of ["maxStepPct", "minIntervalHours", "maxPlanDays"]) say(f, String(d0[f] ?? "-"), String(d1[f] ?? "-"));
  return lines;
}

/**
 * Plan an envelope write without writing (issue #504 part C, `dispatch_envelope_set`): the file's JSON with `change`
 * applied, judged by the worker's `parseEnvelope` against the projects and scoped limits on disk and `maxCostMicros`.
 * A missing file starts from `{ "version": 1 }`; a file that is there but does not parse as JSON, or is not an object,
 * refuses (a money file is never rebuilt from a guess). Returns `{ text, envelope, digest, before, beforeDigest, lines,
 * inputs }` or `{ invalid }`. `inputs` are the files as judged, for the re-check before the rename.
 */
export function planEnvelopeWrite({ envelopeFile, projectsPath = null, scopedLimitsPath = null, maxCostMicros = null, change = {}, fs = nodeFs }) {
  if (envelopeFile === null || envelopeFile === undefined) return { invalid: ENVELOPE_UNSET };
  const link = symlinkRefusal(fs, envelopeFile, "PI_ENVELOPE_FILE");
  if (link) return { invalid: link };
  const existing = fileSnapshot(fs, envelopeFile);
  if (isUnreadable(existing)) return { invalid: `the envelope file ${envelopeFile} could not be read (${unreadableCode(existing)}); nothing was written` };
  let raw = { version: ENVELOPE_VERSION };
  if (existing !== null) {
    try {
      raw = JSON.parse(existing);
    } catch {
      return { invalid: `the envelope file ${envelopeFile} is not valid JSON; fix it by hand first. Nothing was written` };
    }
    if (!isPlainObject(raw)) return { invalid: `the envelope file ${envelopeFile} is not a JSON object; fix it by hand first. Nothing was written` };
  }
  const ctx = envelopeContext({ projectsPath, scopedLimitsPath, fs });
  const text = `${JSON.stringify(applyEnvelopeChange(raw, change), null, 2)}\n`;
  let envelope;
  try {
    envelope = parseEnvelope(text, envelopeFile, { ...ctx, maxCostMicros });
  } catch (e) {
    return { invalid: `${e?.message ?? String(e)}. Nothing was written` };
  }
  let before = null;
  if (existing !== null) {
    try {
      before = parseEnvelope(existing, envelopeFile, { ...ctx, maxCostMicros });
    } catch {
      // A file that does not load now: the confirm shows every field as new.
    }
  }
  const inputs = [{ path: envelopeFile, text: existing }];
  for (const p of [projectsPath, scopedLimitsPath]) if (p !== null && p !== undefined) inputs.push({ path: p, text: fileSnapshot(fs, p) });
  const digest = envelopeDigest(envelope);
  return { text, envelope, digest, before, beforeDigest: before ? envelopeDigest(before) : null, lines: envelopeChangeLines(before, envelope), inputs };
}

/**
 * Write the envelope (issue #504 part C), after the operator's confirm. The order is the point:
 *
 *   1. plan again (the files as they are now);
 *   2. `alloc:envelope:expected` := the new digest, in Valkey, BEFORE the file. A host re-bases the fleet's split onto a
 *      changed envelope only when its digest equals that key (`reconcile`), so a file written first would be read by
 *      the hosts as a hand edit: `envelope-mismatch` and an `envelope-changed-externally` row on every host;
 *   3. the file, by `replaceFile` (tmp of its own, mode and owner kept, a symlink refused, the judged files re-checked
 *      against `expect`, the pre-confirm plan's inputs);
 *   4. if the file was not written, the key is put back as it was, so the hosts keep enforcing the old envelope as
 *      their own, by a compare-and-set (`RESTORE_EXPECTED_SCRIPT`): only while the key still holds this write's digest,
 *      so a second confirmed write that landed meanwhile keeps its own.
 *
 * A Valkey that cannot be reached refuses before the file is touched: an envelope the fleet would refuse is worse than
 * no change. Returns `{ ok, digest, previousDigest, unchanged? }` or `{ invalid }`, and throws `writeClient`'s
 * `valkeyNotSent` error for a connect that got no answer (issue #965), before the key or the file is written, and one
 * of its own for the digest's SET when that command never left (issue #987).
 */
export async function writeEnvelope({ envelopeFile, projectsPath = null, scopedLimitsPath = null, maxCostMicros = null, change = {}, expect = null, url, redisFn = makeRedisClient, prefix = null, fs = nodeFs, afterExpected = null, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const plan = planEnvelopeWrite({ envelopeFile, projectsPath, scopedLimitsPath, maxCostMicros, change, fs });
  if (plan.invalid) return plan;
  if (plan.digest === plan.beforeDigest) return { ok: true, unchanged: true, digest: plan.digest, previousDigest: plan.beforeDigest };
  const keys = allocKeys(prefix);
  const key = keys.expected;
  let redis;
  try {
    redis = await writeClient(url, redisFn, connectTimeoutMs);
  } catch (err) {
    // A connect that got no answer wrote nothing, neither the key nor the file: thrown on, as `applyPriorities` and
    // `revertAllocation` throw it, so the confirm says the deployment's Valkey could not be reached (issue #965) where
    // this answer read as a write the page refused.
    if (err?.valkeyNotSent === true) throw err;
    return { invalid: `could not reach Valkey to record the new envelope's digest in ${key} (${boundedText(err?.message ?? String(err))}), so the file was not written: the fleet would read it as a hand edit and refuse its jobs` };
  }
  try {
    // SET with GET: the value this write REPLACED, read in the same step, so a rollback puts back what was there when
    // this writer took the key, never a value another writer has since replaced.
    let previous;
    try {
      previous = await redis.set(key, plan.digest, "GET");
    } catch (err) {
      // Sent and not answered (issue #961): the key may hold the new digest, now or when Valkey wakes, so this is
      // never "nothing was changed".
      if (err?.valkeyMayStillRun === true) return { invalid: envelopeDigestUnconfirmed(key, plan.digest), partial: true };
      // Valkey's own answer (a read-only replica, a key of another type): it took the command and refused it, so the
      // key is as it was, and the file was not touched.
      if (refusedByValkey(err)) return { invalid: `Valkey refused the record of the new envelope's digest in ${key} (${boundedText(err?.message ?? String(err))}), so the file was not written; nothing was changed` };
      // Never written (issue #987): the bounded client marks every command that reached a socket and was then lost, so
      // one that rejects with no mark and no reply did not leave. The key cannot hold the new digest, which is what this
      // answer said it might: thrown on as a connect that got no answer is, and the confirm says Valkey could not be
      // reached and nothing was changed.
      throw Object.assign(new Error(boundedText(err?.message ?? String(err))), { valkeyNotSent: true, ...(typeof err?.code === "string" ? { code: err.code } : {}) });
    }
    await afterExpected?.(); // a test seam: the window between the key and the file, where a second writer can land
    let replaced;
    try {
      replaced = replaceFile({ path: envelopeFile, text: plan.text, inputs: plan.inputs, expect, envName: "PI_ENVELOPE_FILE", fs });
    } catch (e) {
      replaced = { invalid: `${envelopeFile} could not be replaced (${typeof e?.code === "string" ? e.code : "error"}); nothing was written` };
    }
    if (replaced.invalid) {
      // Put the key back ONLY while it still holds THIS write's digest (a compare-and-set): a second confirmed write
      // that set its own digest meanwhile, and wrote its file, must keep its key, or the fleet would refuse that file
      // as a hand edit. A key another writer moved is left as it is, and said.
      let restored;
      try {
        restored = Number(await redis.eval(RESTORE_EXPECTED_SCRIPT, 1, key, plan.digest, previous ?? ""));
      } catch (err) {
        return { invalid: `${replaced.invalid}; and ${key} could not be put back to ${previous ?? "absent"} (${boundedText(err?.message ?? String(err))}): it may hold ${plan.digest}, a digest no file has; set it by hand (docs/allocation.md)`, partial: true };
      }
      return restored === 1 ? replaced : { invalid: `${replaced.invalid}; ${key} was not put back, because another write changed it meanwhile` };
    }
    return { ok: true, digest: plan.digest, previousDigest: plan.beforeDigest };
  } finally {
    try {
      redis?.disconnect();
    } catch {
      // already closed
    }
  }
}

/**
 * The rollback of `alloc:envelope:expected` (`writeEnvelope`): KEYS[1] the key, ARGV[1] the digest this writer set,
 * ARGV[2] what it held before (`""` for absent: a digest is never empty). Restores only while the key still holds
 * ARGV[1]; returns 1 when it did, else 0.
 */
export const RESTORE_EXPECTED_SCRIPT = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end
if ARGV[2] == '' then redis.call('DEL', KEYS[1]) else redis.call('SET', KEYS[1], ARGV[2]) end
return 1`;

/**
 * Re-base (issue #1293, `envelope-rebase`): `alloc:envelope:expected` set from `from`, the digest a person's preview read
 * there, to `to`, by the same compare-and-set as the rollback above, so a key another write moved since the preview is
 * left as it is. `{ ok }`, `{ invalid }` (`partial` where the command was sent and not answered), or `writeClient`'s
 * `valkeyNotSent` throw for a connect that got no answer, before anything was sent.
 */
export async function rebaseExpected({ url, from, to, redisFn = makeRedisClient, prefix = null, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const key = allocKeys(prefix).expected;
  const redis = await writeClient(url, redisFn, connectTimeoutMs);
  try {
    let moved;
    try {
      moved = Number(await redis.eval(RESTORE_EXPECTED_SCRIPT, 1, key, from, to));
    } catch (err) {
      if (err?.valkeyMayStillRun === true) return { invalid: `Valkey did not answer the change of ${key}, so it may or may not hold ${to.slice(0, 8)} now: reload the budget split before trying again`, partial: true };
      if (refusedByValkey(err)) return { invalid: `Valkey refused the change of ${key} (${boundedText(err?.message ?? String(err))}); nothing was changed` };
      throw Object.assign(new Error(boundedText(err?.message ?? String(err))), { valkeyNotSent: true });
    }
    return moved === 1 ? { ok: true } : { invalid: `${key} changed since this preview, so it was left as it is; nothing was changed. Reload the budget split and look again` };
  } finally {
    try {
      redis?.disconnect();
    } catch {
      // already closed
    }
  }
}

/**
 * A lost deployment window counter, raised (issue #1361, `dollar-counter-restore`): the worker's `raiseWindowCounter`, which writes
 * over exactly the value the sum was made beside, only under the token `beginCounterRestore` put, and never lowers. `{ ok }`, `{ invalid }`, or `writeClient`'s `valkeyNotSent`.
 */
export async function raiseCounter({ url, window, held, toMicros, token, redisFn = makeRedisClient, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const redis = await writeClient(url, redisFn, connectTimeoutMs);
  try {
    const { state } = await raiseWindowCounter(redis, { window, held, toMicros, token });
    if (state === "raised") return { ok: true };
    if (state === "moved") return { invalid: "A run ended meanwhile, or another console is restoring a counter. Nothing was changed. Look again." };
    return { invalid: state === "enough" ? "The counter holds that much already. Nothing was changed." : "A job used this counter since it was read. Nothing was changed. Look again." };
  } catch (err) {
    if (err?.valkeyMayStillRun === true) return { invalid: "Valkey did not answer, so the counter may or may not be raised now. Look again before you try once more: it is never raised twice.", partial: true };
    if (refusedByValkey(err)) return { invalid: `Valkey refused the change (${boundedText(err?.message ?? String(err))}). Nothing was changed.` };
    throw err;
  } finally {
    try {
      redis?.disconnect();
    } catch {
      // already closed
    }
  }
}

/**
 * Removes a split (issue #1361, `split-remove`): KEYS the applied split and the digest it was made for, ARGV the text a preview read
 * in each (`""` for no key). Deletes both only while both are still that, so a split a worker wrote since is left; returns 1 or 0.
 */
export const REMOVE_SPLIT_SCRIPT = `if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] or (redis.call('GET', KEYS[2]) or '') ~= ARGV[2] then return 0 end
redis.call('DEL', KEYS[1], KEYS[2])
return 1`;

/** The applied split and its digest as Valkey holds them, null for no key; a Valkey that does not answer throws. */
export async function readRawSplit({ url, redisFn = makeRedisClient, prefix = null, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const keys = allocKeys(prefix);
  const redis = await writeClient(url, redisFn, connectTimeoutMs);
  try {
    const [plan, expected] = await Promise.all([redis.get(keys.plan), redis.get(keys.expected)]);
    return { plan: plan ?? null, expected: expected ?? null };
  } finally {
    try {
      redis?.disconnect();
    } catch {
      // already closed
    }
  }
}

/** `split` (`readRawSplit`'s answer) removed: `{ ok }`, `{ invalid }`, or `writeClient`'s `valkeyNotSent`. */
export async function removeRawSplit({ url, split, redisFn = makeRedisClient, prefix = null, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const keys = allocKeys(prefix);
  const redis = await writeClient(url, redisFn, connectTimeoutMs);
  try {
    const removed = Number(await redis.eval(REMOVE_SPLIT_SCRIPT, 2, keys.plan, keys.expected, split.plan ?? "", split.expected ?? ""));
    return removed === 1 ? { ok: true } : { invalid: "The split changed since this preview. Nothing was changed. Look again." };
  } catch (err) {
    if (err?.valkeyMayStillRun === true) return { invalid: "Valkey did not answer, so the split may or may not be removed now. Reload this page before you try again.", partial: true };
    if (refusedByValkey(err)) return { invalid: `Valkey refused the change (${boundedText(err?.message ?? String(err))}). Nothing was changed.` };
    throw err;
  } finally {
    try {
      redis?.disconnect();
    } catch {
      // already closed
    }
  }
}

/** Put a restore's own token in Valkey, for the raise to find there (`beginCounterRestore`); a Valkey that does not answer throws. */
export async function beginCounterRestore({ url, redisFn = makeRedisClient, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const redis = await writeClient(url, redisFn, connectTimeoutMs);
  try {
    return await beginRestore(redis);
  } finally {
    try {
      redis?.disconnect();
    } catch {
      // already closed
    }
  }
}

/** One counter's raw value, null for no key; a Valkey that does not answer throws. */
export async function readRawCounter({ url, key, redisFn = makeRedisClient, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const redis = await writeClient(url, redisFn, connectTimeoutMs);
  try {
    return await redis.get(key);
  } finally {
    try {
      redis?.disconnect();
    } catch {
      // already closed
    }
  }
}

/**
 * The fleet's run records since `sinceMs`, for who ran jobs and what they said (issue #1361): this machine's files and the mirror's
 * records, `{ records, unread, wholeWith(live) }`. `unread` is a mirror that did not answer; a deployment with none has none to
 * read. `wholeWith` is `recordsWholeFrom`'s answer given the live rows' names (null where they were not read whole), for a sum that
 * must say when it may be too low.
 */
export async function readFleetRecords({ url, env = process.env, sinceMs, now = () => Date.now(), redisFn = makeRedisClient, timeoutMs = 2500, fs }) {
  const facts = await deploymentFacts(env);
  if (facts.problem) throw new Error(facts.problem);
  let redis = null;
  try {
    parseConnection(url, { failFast: true });
    redis = redisFn(url);
    redis.on?.("error", () => {});
    const read = await readCapacityRecords({ redis, logsDir: facts.logsDir, sinceMs, nowMs: Number(now()), retentionDays: facts.retentionDays, localHost: facts.localHost, indexMax: facts.runMirrorMaxRuns, timeoutMs, ...(fs ? { fs } : {}) });
    return { records: read.records, unread: mirrorUnread(read.mirrorState), wholeWith: (live) => recordsWholeFrom(read, { localHost: facts.localHost, live, nowMs: Number(now()) }) };
  } finally {
    try {
      redis?.disconnect?.();
    } catch {
      // best-effort teardown
    }
  }
}

/**
 * What the fleet's runs delivered (`readOutcomes`): in 90 days, for a page's own windows inside them, or over `windowDays`, narrowed
 * by `filters`. With `triggers`, the triggers file's rows as they stand, a run's trigger is the row it has now, by the one rule every
 * page joins them with (`attributeRunsToTriggers`), and none where its number is another entry's by now. Null where it could not be read.
 */
export async function readDelivered({ url, env = process.env, now = () => Date.now(), redisFn = makeRedisClient, timeoutMs = 2500, windowDays = 90, filters = {}, triggers = null, fs, weeks = false }) {
  const facts = await deploymentFacts(env);
  if (facts.problem) return null;
  let enabled = true;
  try { enabled = outcomesEnabled(env); } catch { /* a value the worker refuses to start with: what is kept is still read */ }
  let redis = null;
  try {
    parseConnection(url, { failFast: true });
    redis = redisFn(url);
    redis.on?.("error", () => {});
    return await readOutcomes({ redis, logsDir: facts.logsDir, retentionDays: facts.retentionDays, localHost: facts.localHost, indexMax: facts.runMirrorMaxRuns, now, windowDays, filters, weeks, ...(triggers === null ? {} : { triggerOf: triggerOfNow(triggers) }), timeoutMs, enabled, ...(fs ? { fs } : {}) });
  } catch {
    return null;
  } finally {
    try {
      redis?.disconnect?.();
    } catch {
      // best-effort teardown
    }
  }
}

/**
 * `readDelivered` with what the triggers file calls each automation, `{ report, names }`, both from one reading of that file: a name read
 * later would stand beside the numbers of another row. `names` is `[{ key, label, index, type }]` by the report's trigger key, none where the
 * file does not read; a run's trigger is then told by its own record alone.
 */
export async function readDeliveredByName({ triggersPath, fs, ...io }) {
  const view = readTriggers({ triggersPath, ...(fs ? { fs } : {}) });
  const triggers = view.unreadable || view.invalid || !Array.isArray(view.triggers) ? null : view.triggers;
  return { report: await readDelivered({ ...io, fs, triggers }), names: triggers === null ? [] : automationNamesOf(triggers) };
}

function automationNamesOf(triggers) {
  return triggers.map((t) => ({ key: t.type === "cron" ? `cron:${t.id}` : `rule:${t.index}`, label: automationName(t, t.index), index: t.index, type: t.type }));
}

/** The trigger a run came from as the triggers file's rows stand now: `rule:<row>`, `cron:<id>`, or null. */
function triggerOfNow(triggers) {
  return (record) => {
    // A recovery's run is the one it continues, as the reader's own rule has it.
    const jobId = typeof record.recoveryOf === "string" && record.recoveryOf !== "" ? record.recoveryOf : record.jobId;
    const hit = attributeRunsToTriggers({ records: [{ ...record, jobId }], triggers }).byJobId[jobId];
    return hit === undefined || hit.index === null ? null : hit.type === "cron" ? `cron:${triggers.find((t) => t.index === hit.index).id}` : `rule:${hit.index}`;
  };
}

/**
 * What Models compares (issue #1313): every machine's runs of 90 days and what they delivered, `{ records, unread, wholeWith, report }`.
 * One range is read for both the page takes, since a pull request is judged by every run on it. `records` is null where they could not
 * be read, `report` where the outcomes could not, and neither failure takes the other.
 */
export async function readModelDelivery({ url, env = process.env, now = () => Date.now(), redisFn = makeRedisClient, timeoutMs = 2500, fs }) {
  const io = { url, env, now, redisFn, timeoutMs, fs };
  const [fleet, report] = await Promise.all([
    readFleetRecords({ ...io, sinceMs: Math.max(0, Number(now()) - 90 * 86_400_000) }).catch(() => ({ records: null, unread: true })),
    readDelivered(io),
  ]);
  return { ...fleet, report };
}

/** The deployment's own dollar caps as its settings have them now, `{ day, week, month }`; a cap that does not read throws. */
export function deploymentCaps({ settingsFile, env = {}, fs = nodeFs }) {
  const view = readSettingsView({ settingsFile, fs });
  if (view.invalid) throw new Error("the settings file does not read");
  const { caps, invalid } = deploymentDollarCaps(view.overlay ?? {}, env);
  if (invalid.length > 0) throw new Error(`${invalid.join(", ")} does not read`);
  return caps;
}

/**
 * A client for an allocation WRITE, connected before the first command: fail-fast (an unreachable Valkey refuses
 * rather than queueing the write behind reconnects) AND connected first, because a fail-fast client has no offline
 * queue, so a command sent before its socket is up fails with "Stream isn't writeable" (measured in the lab against a
 * live Valkey, where every write refused that way while the fake answered). Since issue #987 the hour's
 * `dispatch_run` count and its preview's read use it too (`checkDispatchRun`), for the same reason.
 */
async function writeClient(url, redisFn, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS) {
  parseConnection(url, { failFast: true });
  // Each command bound (issue #961), so a write a Valkey took and never answered ends at the bound with
  // `valkeyMayStillRun`, which is what lets its confirm say the change may or may not have been made. The connect has
  // an end of its own: nothing has been sent by then, so past it nothing was changed, and the client is dropped.
  const redis = redisFn(url, { failFast: true, lazyConnect: true, commandTimeoutMs: VALKEY_COMMAND_TIMEOUT_MS, disconnectTimeoutMs: 0 });
  redis.on?.("error", () => {});
  if (typeof redis.connect === "function" && redis.status === "wait") {
    const LATE = Symbol("late");
    let got;
    try {
      got = await within(redis.connect(), connectTimeoutMs, () => LATE);
    } catch (err) {
      try {
        redis.disconnect();
      } catch {
        // already closed
      }
      // A connect that failed sent nothing: never the mark of a command that may still run, and `valkeyNotSent` (issue
      // #965), so the confirm says Valkey could not be reached and nothing was changed. ioredis 5.11.1 reports a connect
      // Valkey refused (a wrong password, a database it does not have) as "Connection is closed." too, so that counts as
      // no answer here, and "nothing was changed" stays true of it.
      throw Object.assign(new Error(err?.message ?? String(err)), { valkeyNotSent: true });
    }
    if (got === LATE) {
      try {
        redis.disconnect();
      } catch {
        // already closed
      }
      throw Object.assign(new Error(`Valkey did not connect within ${connectTimeoutMs / 1000} seconds`), { valkeyNotSent: true });
    }
  }
  return redis;
}

/** The commands of the applied split's state that change nothing: every other one, a new one included, is a write. */
const ALLOCATION_READS = Object.freeze(["get", "exists", "lrange", "hget", "mget", "time"]);

/**
 * A write client that knows what it sent (issue #987), for the worker's allocation state (`makeAllocationState`) run
 * from the console: `{ redis, wrote, unsent(err) }`. `redis` forwards every command to the client it was given.
 *
 * `wrote` turns true BEFORE any command that is not a read leaves. The state sends, by name: `get` (the plan, the
 * expected digest), `exists` (`fleetGoverned`) and `lrange` (`lastAttempt`), which read, as `hget`, `mget` and `time` do in a store of issue #1614; and `eval` (the seed, the
 * compare-and-set, the lock's release), `set` (the lock, and the expected digest with NX), `lpush` and `ltrim` (a row
 * of `alloc:log`), which write. A plan or a revert reads first (`reconcile`), and a read that was sent and not answered
 * carries the client's `valkeyMayStillRun` as a write's does, so a plan stopped at its first GET read as a change that
 * may or may not have been made. `unsent(err)` is what such a caller throws on, for an error a command of this client
 * rejected with that is not Valkey's own reply:
 *   - while `wrote` is still false, a new error marked `valkeyNotSent` (no mark of a command that may still run), which
 *     the confirm answers as Valkey unreachable and nothing changed;
 *   - for the FIRST write of the call, refused before it reached a socket (no `valkeyMayStillRun`: a connection that
 *     died between the reads and the write), the same: nothing of this call was written;
 *   - for a command refused that way AFTER an earlier write of the call left, a new error marked `valkeyMayStillRun`:
 *     that earlier write was answered (a lost one stops the client, below), so what it wrote stays, a seed or an
 *     expiry among them, and "nothing was changed", which the confirm said of any unmarked throw, was not true. It
 *     errs towards "may or may not": the earlier write may be the lock alone, which changes no split, and this does
 *     not tell them apart.
 * Any other error is handed back as it is: Valkey's own reply, an error that is not this client's (the audit file),
 * and a write's error that carries the client's own mark, which decides as before.
 *
 * After a command was lost (it rejected with `valkeyMayStillRun`) nothing more is asked of Valkey: every later
 * command rejects at once with that same error and never reaches the socket. The state releases its lock in a
 * `finally`, awaited, and on a Valkey that just did not answer that second command waited out a second bound (10 s
 * for a revert stopped at its compare-and-set). Refused here, the release fails inside its own catch, and the lock
 * ends by its expiry (`ALLOC_LOCK_MS`). The error is the lost command's own, so whatever throws it on still says the
 * change may or may not have been made, which a write that was sent and not answered is.
 */
export function writeTracking(redis) {
  let wrote = false;
  let writes = 0;
  let unmade = 0;
  let lost = null;
  // Each error a command of this client rejected with, and whether that command was a write.
  const rejected = new WeakMap();
  const noted = (err, write) => {
    if (err !== null && typeof err === "object") {
      if (!rejected.has(err)) rejected.set(err, write);
      if (write && err.valkeyMayStillRun !== true) unmade += 1;
      if (lost === null && err.valkeyMayStillRun === true) lost = err;
    }
    return err;
  };
  const client = new Proxy(redis, {
    get(target, name) {
      const value = Reflect.get(target, name);
      if (typeof name !== "string" || typeof value !== "function") return value;
      return (...args) => {
        if (lost !== null) return Promise.reject(lost);
        const write = !ALLOCATION_READS.includes(name.toLowerCase());
        if (write) {
          wrote = true;
          writes += 1;
        }
        try {
          return Promise.resolve(value.apply(target, args)).catch((err) => {
            throw noted(err, write);
          });
        } catch (err) {
          return Promise.reject(noted(err, write));
        }
      };
    },
  });
  const marked = (err, mark) => Object.assign(new Error(boundedText(err.message ?? String(err))), { [mark]: true, ...(typeof err.code === "string" ? { code: err.code } : {}) });
  return {
    redis: client,
    get wrote() {
      return wrote;
    },
    // Issue #1608: whether a write of this call may stand, for a store that keeps its client's error to itself: one was asked
    // for, and it was neither refused by Valkey nor refused before it reached a socket. One still waiting may stand.
    get mayStand() {
      return writes > unmade;
    },
    unsent(err) {
      if (err === null || typeof err !== "object" || !rejected.has(err) || refusedByValkey(err)) return err;
      if (!wrote) return marked(err, "valkeyNotSent");
      // A write left before this error. The client's own mark decides where there is one.
      if (err.valkeyMayStillRun === true) return err;
      // Refused before it reached a socket. Nothing of the call was written when its command is the one write the call
      // started; what another write changed stays when there was one.
      return marked(err, writes === (rejected.get(err) ? 1 : 0) ? "valkeyNotSent" : "valkeyMayStillRun");
    },
  };
}

/** A queue's calls that change nothing in Valkey: the lookups a helper makes before and after its write. */
const QUEUE_LOOKUPS = Object.freeze(["getJob", "getJobs", "getJobCounts", "getJobState", "getJobScheduler", "isPaused"]);
/** The same for a job such a lookup hands back. */
const JOB_LOOKUPS = Object.freeze(["getState", "isCompleted", "isFailed", "isActive", "isWaiting", "isDelayed", "toJSON", "asJSON"]);

/** The tracker a command is counted for (`queueWriteTracking`): the one under whose `run` it was asked, and whether it was asked inside a named lookup. */
const queueScope = new AsyncLocalStorage();
/** The clients whose commands are counted, each hooked once for as long as it lives. */
const countedClients = new WeakSet();
/**
 * Count AT THE CLIENT (issue #987): every command this client is asked for under a tracker's `run`, outside a named
 * lookup, that is not a read by `writeTracking`'s list. A queue hands out many objects that reach Valkey (a job, a list
 * of jobs, a job's own queue, its scripts, its connection), and a tracker that wrapped only what it knew of let a
 * job out of a list be removed with nothing counted. Every one of those paths ends in this client's `sendCommand`, so
 * that is where it is counted, by the scope the command was asked in: two requests on one queue's client do not count
 * for each other, and a command asked under no tracker is nobody's. A `duplicate()` of this client is another client
 * and is not counted: the helper makes none.
 */
function countAtClient(client) {
  if (client === null || typeof client !== "object" || typeof client.sendCommand !== "function" || countedClients.has(client)) return;
  countedClients.add(client);
  const send = client.sendCommand;
  client.sendCommand = function countedSend(command, ...rest) {
    const scope = queueScope.getStore();
    if (scope !== undefined && !scope.quiet && !ALLOCATION_READS.includes(String(command?.name).toLowerCase())) scope.tracker.wrote = true;
    return send.call(this, command, ...rest);
  };
}

/**
 * `writeTracking` for a helper that is handed a BullMQ queue and not a client (issue #987, the worker's
 * `enqueueSandboxPreparation`): `{ queue, wrote, run }`. The helper is called under `run`, with `queue`, which
 * forwards everything to the queue it was given. `wrote` turns true:
 *
 *  - before any command but a read leaves the queue's own client, whoever asked it and through whatever object, as
 *    long as it was asked under `run` and outside a named lookup (`countAtClient`). This is the rule no object path
 *    walks around: a job taken out of a list, a job's own `queue`, a script object, the connection itself;
 *  - before any call on `queue` that is not a named lookup (`QUEUE_LOOKUPS`), and any call on a job a lookup handed
 *    back, alone or in a list, that is not one either (`JOB_LOOKUPS`). That is what counts for a queue that is no
 *    BullMQ queue (a test's), and it is why a lookup's own commands are not counted: a lookup called through `queue`,
 *    or through a job it handed back, runs quietly.
 *
 * FAIL CLOSED, as `writeTracking` is: a method the lists do not know (`remove`, `pause`, `addBulk`, a job's `update`,
 * one BullMQ adds later) counts as a write, and so does a lookup asked of an object this tracker did not hand out,
 * since "only looked up" is what lets a confirm say nothing was changed. So a helper that swallows what its own timers
 * threw can still be answered for by what it had asked of Valkey.
 */
export function queueWriteTracking(queue) {
  const tracker = { wrote: false };
  let called = false;
  let client = null;
  let tracked = null;
  const counting = (target, lookups, wrap = (value) => value, own = () => undefined) =>
    new Proxy(target, {
      get(inner, name) {
        const mine = own(name);
        if (mine !== undefined) return mine;
        const value = Reflect.get(inner, name);
        if (typeof name !== "string" || typeof value !== "function") return value;
        return (...args) => {
          const lookup = lookups.includes(name);
          if (!lookup) called = true;
          const out = lookup ? queueScope.run({ tracker, quiet: true }, () => value.apply(inner, args)) : value.apply(inner, args);
          return typeof out?.then === "function" ? out.then(wrap) : wrap(out);
        };
      },
    });
  /** A job a lookup handed back, alone or in a list, tracked the same way, its `queue` this tracked one; anything else as it is. */
  const jobOf = (value) => {
    if (Array.isArray(value)) return value.map(jobOf);
    return value !== null && typeof value === "object" && typeof value.getState === "function" ? counting(value, JOB_LOOKUPS, undefined, (name) => (name === "queue" ? tracked : undefined)) : value;
  };
  const clientOf = () =>
    Promise.resolve(queue.client).then((redis) => {
      countAtClient(redis);
      return (client ??= writeTracking(redis)).redis;
    });
  tracked = counting(queue, QUEUE_LOOKUPS, jobOf, (name) => (name === "client" ? clientOf() : undefined));
  return {
    queue: tracked,
    get wrote() {
      return called || client?.wrote === true || tracker.wrote;
    },
    /** Call the helper under this tracker. Its client is hooked first: this is queued ahead of anything the helper asks of the same client. */
    run(fn) {
      void Promise.resolve(queue.client).then(countAtClient, () => {});
      return queueScope.run({ tracker, quiet: false }, fn);
    },
  };
}

/**
 * What an envelope write says when the digest's SET was sent and not answered (issue #961): the file was not written,
 * and the key may hold the new digest now or when Valkey wakes. The instruction comes FIRST (issue #987): an audit row
 * keeps 200 characters of a reason (`CONSOLE_AUDIT_FIELD_MAX`), and the sentence this replaces was cut before "set it
 * back by hand", the one part an operator needs. It also said the hosts then refuse governed jobs as envelope-mismatch,
 * which the worker does not do: a host compares its file with the applied split and goes by this key's value only when
 * the two differ (`reconcile`, which reads the key every time and seeds it when it is absent), so with the key alone
 * moved every host keeps running. What the stray digest does is let a file
 * that has it re-base the fleet with no confirm, which is why it is put back.
 */
export const envelopeDigestUnconfirmed = (key, digest) => `If ${key} holds ${digest}, use Re-base on the budget split (docs/allocation.md): Valkey did not confirm that write, and the envelope file was not written`;

/** The fields of an applied state a reader may see. An ALLOWLIST, so a field added later is not shown by accident. */
const STATE_FIELDS = Object.freeze(["planId", "basis", "writer", "jobId", "triggerId", "appliedAt", "lastPlanAt", "validUntil", "envelopeDigest", "weights", "repoWeights", "allocations", "unallocated", "repos", "clamped"]);
/** The fields of an `alloc:log` row a reader may see. `reasons` is not one: agent text never reaches a tool result. */
const LOG_FIELDS = Object.freeze(["at", "host", "writer", "jobId", "triggerId", "outcome", "reason", "field", "rule", "planId", "basis", "weights", "repoWeights", "before", "after", "clamped", "envelopeDigest"]);

function pick(obj, fields) {
  const out = {};
  for (const f of fields) if (obj?.[f] !== undefined) out[f] = obj[f];
  return out;
}

/**
 * The applied split, its history and the spend, from Valkey (issue #504 part C). Reads only: GETs, one LRANGE, one
 * MGET. `{ state, stateProblem?, expected, log, spend? }` or `{ unreachable }`:
 *   - `state`: `alloc:plan` through the worker's `parseState`, shown through an allowlist of fields; null when absent
 *     (no host has looked yet), with `stateProblem` `newer` or `unreadable` when it is there but not this build's;
 *   - `reasons` (the plan's per-project reason text, agent-authored) ONLY with `withReasons`, which the panel alone
 *     passes, so it is drawn through the control-byte gate and never reaches a tool result or a message;
 *   - `expected`: `alloc:envelope:expected`, the digest the fleet re-bases onto;
 *   - `log`: the newest `limit` rows of `alloc:log`, newest first, through an allowlist (no `reasons`);
 *   - `snapshot` (issue #1318): what the last portfolio snapshot gave per project, `alloc:snapshot` rebuilt by the worker's
 *     own reader (`parsePortfolioEvidence`: counts and why words, `{ newer }` or `{ corrupt }`), null when none was kept;
 *   - `spend` (with an `envelope`): the envelope window's counters, spent and held, under the worker's own keys:
 *     the deployment, each envelope entry (`project:<id>`, `_other` included) and each project member's repo ledger,
 *     with each key's NAME, so an operator can find it in `valkey-cli`.
 */
export async function readAllocations({ url, envelope = null, projects = [], now = new Date(), withReasons = false, limit = 20, redisFn = makeRedisClient, timeoutMs = 2500, prefix = null, failFast = false } = {}) {
  let redis;
  try {
    parseConnection(url, { failFast: true });
    // `failFast` (issue #987), for a caller that must not wait on a Valkey that REFUSES the connection (the
    // `envelope-set` preview): the fail fast client the budget writes use, connected first (`writeClient`), so a refusal
    // answers at once, where the plain client's offline queue held the reads for the whole `timeoutMs`. One bound all
    // the same: the connect has `timeoutMs`, and the reads what is left of it.
    const startedAt = performance.now();
    if (failFast) redis = await writeClient(url, redisFn, timeoutMs);
    else {
      redis = redisFn(url);
      redis.on?.("error", () => {});
    }
    const left = failFast ? Math.max(1, timeoutMs - (performance.now() - startedAt)) : timeoutMs;
    const keys = allocKeys(prefix);
    const work = (async () => {
      const [planText, expected, logRaw, snapshot] = await Promise.all([redis.get(keys.plan), redis.get(keys.expected), redis.lrange(keys.log, 0, Math.max(0, limit - 1)), readPortfolioEvidence({ redis, prefix })]);
      const parsed = parseState(planText);
      const out = { state: null, expected: expected ?? null, log: [], snapshot };
      if (parsed?.newer) out.stateProblem = "newer";
      else if (parsed && parsed.corrupt !== undefined) out.stateProblem = "unreadable";
      else if (parsed) out.state = { ...pick(parsed, STATE_FIELDS), ...(withReasons ? { reasons: isPlainObject(parsed.reasons) ? { ...parsed.reasons } : {} } : {}) };
      for (const text of Array.isArray(logRaw) ? logRaw : []) {
        try {
          const row = JSON.parse(text);
          if (isPlainObject(row)) out.log.push(pick(row, LOG_FIELDS));
        } catch {
          // a row that does not decode is skipped; the audit file holds the record
        }
      }
      if (envelope) out.spend = await envelopeSpend(redis, envelope, projects, now);
      return out;
    })().catch((err) => ({ unreachable: err?.message ?? String(err) }));
    return await withTimeout(work, left, { unreachable: "timed out reaching the queue" });
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    if (redis) {
      try {
        redis.disconnect();
      } catch {
        // already closed
      }
    }
  }
}

/**
 * What the last portfolio snapshot gave per project (issue #1318), `alloc:snapshot` alone, rebuilt by the worker's own reader
 * (`parsePortfolioEvidence`): `{ at, jobId, triggerId, projects }`, `{ newer }`, `{ corrupt }`, or null when none was kept.
 * Budget split reads it through `readAllocations`; a roadmap item's page (issue #1363) reads it alone, for its project's measured
 * item cost, on a client it holds. Counts and why words only: a block names no item.
 */
export async function readPortfolioEvidence({ redis, prefix = null }) {
  return parsePortfolioEvidence(await redis.get(allocKeys(prefix).snapshot));
}

/** The window key builder of an envelope window, the worker's own (budget.mjs). */
const WINDOW_KEY = Object.freeze({ day: dayKey, week: weekKey, month: monthKey });

/**
 * The envelope window's dollar counters (micro-dollars spent and held), under the keys the worker reserves in
 * (`governedDollars`): the deployment's, each entry's `project:<id>` ledger (a row's and the allocation's are one key)
 * and each member's repo ledger, by `scopeRef`. One MGET; an absent key is an honest 0.
 */
async function envelopeSpend(redis, envelope, projects, now) {
  const keyOf = WINDOW_KEY[envelope.window];
  const deployment = keyOf(now, DOLLAR_KEY_PREFIX);
  const entries = envelopeEntries(envelope);
  const projectKeys = Object.fromEntries(entries.map((id) => [id, keyOf(now, scopeDollarKeyPrefix(`project:${id}`))]));
  const repoKeys = {};
  for (const p of Array.isArray(projects) ? projects : []) {
    if (!entries.includes(p?.id) || p.id === OTHER) continue;
    repoKeys[p.id] = Object.fromEntries((Array.isArray(p.members) ? p.members : []).map((m) => [scopeRef(m), keyOf(now, scopeDollarKeyPrefix(m))]));
  }
  const all = [deployment, ...Object.values(projectKeys), ...Object.values(repoKeys).flatMap((r) => Object.values(r))];
  const values = await redis.mget(...all);
  const at = new Map(all.map((k, i) => [k, Number(values?.[i] ?? 0) || 0]));
  return {
    window: envelope.window,
    deployment: { key: deployment, micros: at.get(deployment) },
    projects: Object.fromEntries(Object.entries(projectKeys).map(([id, key]) => [id, { key, micros: at.get(key) }])),
    repos: Object.fromEntries(Object.entries(repoKeys).map(([id, refs]) => [id, Object.fromEntries(Object.entries(refs).map(([ref, key]) => [ref, { key, micros: at.get(key) }]))])),
  };
}

/** The micro-dollars of a state, for a result's before and after: amounts only, never a reason. */
function amountsShown(state) {
  return state ? { allocations: { ...(state.allocations ?? {}) }, unallocated: state.unallocated ?? 0, repos: state.repos ?? {} } : null;
}

/**
 * Apply a priorities plan as the operator's session (issue #504 part C, `dispatch_priorities_set` and `/dispatch
 * priorities set`): the worker's `applyPlan`, unchanged, with writer `operator-session`. `plan` is the plan WITHOUT its
 * basis (`{ projects, validUntil? }`): the basis is filled in here from the applied state this call reconciled to, so
 * a caller never has to read it first and a model cannot name a stale one. The audit row goes to this host's
 * `PI_LOGS_DIR/allocations/`, the file the worker's own rows use.
 *
 * Returns `{ outcome, reason, planId?, field?, rule?, clamped?, basis, kept?, before, after }`: the ladder's enum and the
 * micro-dollars before and after, never a reason text. Throws on infrastructure (Valkey, the audit file), as the
 * worker does: such a plan has not applied. What it throws says what was sent (issue #987, `writeTracking`): a Valkey
 * that stopped answering while only reads had left is `valkeyNotSent`, nothing changed; once a write left, the
 * client's own error, marked where its answer was lost. `after` is null when the split could not be read back.
 */
export async function applyPriorities({ url, envelope, digest = envelopeDigest(envelope), projects = [], plan, keepOther = false, host, logsDir, now = new Date(), writer = { kind: "operator-session" }, redisFn = makeRedisClient, prefix = null, fs = nodeFs, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const redis = await writeClient(url, redisFn, connectTimeoutMs);
  const tracked = writeTracking(redis);
  try {
    const state = makeAllocationState({ redis: tracked.redis, host, audit: makeAllocationAudit({ logsDir, fs }), prefix });
    const seen = await state.reconcile({ envelope, digest, now });
    const basis = seen?.state?.planId ?? null;
    // `keepOther`: a plan that leaves `_other` out keeps its CURRENT weight (the applied state's, else the envelope's
    // default), so an operator typing `shop=3 platform=1` is not refused for the pseudo-project they did not think of.
    // Any other project left out is still `plan-incomplete`: which project to starve is a decision, `_other` a default.
    const given = Array.isArray(plan?.projects) ? plan.projects : [];
    const kept = keepOther && !given.some((p) => p?.id === OTHER) ? [{ id: OTHER, weight: seen?.state?.weights?.[OTHER] ?? envelope?.defaultWeights?.[OTHER] ?? 0 }] : [];
    const text = JSON.stringify({ version: PLAN_VERSION, basis, ...plan, projects: [...given, ...kept] });
    const result = await state.applyPlan({ envelope, digest, projects, text, writer, now });
    // The split read back, for the answer's amounts alone. The plan has been judged by now, and where it applied its
    // compare-and-set was answered, so a read that fails here, or is refused because the lock's release was just lost,
    // leaves the amounts out: thrown on, it said an applied plan may or may not have been made.
    let afterState = null;
    try {
      const after = parseState(await tracked.redis.get(allocKeys(prefix).plan));
      afterState = after && after.corrupt === undefined && !after.newer ? after : null;
    } catch {
      // the amounts after are not known
    }
    return { ...result, basis, ...(kept.length > 0 ? { kept: [OTHER] } : {}), before: amountsShown(seen?.state ?? null), after: amountsShown(afterState) };
  } catch (err) {
    throw tracked.unsent(err);
  } finally {
    try {
      redis.disconnect();
    } catch {
      // already closed
    }
  }
}

/**
 * The operator's revert to an `alloc:log` row (issue #504 part C, the panel's `r`): the worker's `revert`, writer
 * `operator-revert`, which skips the interval and the step rules but is still a compare-and-set and still refused while
 * delegation is off, the envelope differs or another apply holds the lock. Returns its `{ outcome, reason, planId? }`,
 * and throws as `applyPriorities` does: `valkeyNotSent` while only reads had left (issue #987), else the client's error.
 */
export async function revertAllocation({ url, envelope, digest = envelopeDigest(envelope), target, host, logsDir, now = new Date(), redisFn = makeRedisClient, prefix = null, fs = nodeFs, connectTimeoutMs = CONFIRM_READ_TIMEOUT_MS }) {
  const redis = await writeClient(url, redisFn, connectTimeoutMs);
  const tracked = writeTracking(redis);
  try {
    const state = makeAllocationState({ redis: tracked.redis, host, audit: makeAllocationAudit({ logsDir, fs }), prefix });
    return await state.revert({ envelope, digest, target, now });
  } catch (err) {
    throw tracked.unsent(err);
  } finally {
    try {
      redis.disconnect();
    } catch {
      // already closed
    }
  }
}

/**
 * The used counts behind each scoped limit row (issue #242): GET only the windows a row actually caps
 * (a concurrent-only row touches redis zero times -- in-flight is worker-process state this reader
 * cannot see), under the keys the worker's own builders compose from the shared `scopeKeyPrefix`, so
 * the two sides cannot drift on the key shape. `rows[i]` matches `limits[i]`; an absent key reads as an
 * honest 0 (a scope that never ran). One client, one timeout, `{ unreachable }` on a dead queue --
 * `readBudget`'s posture exactly.
 */
export async function readScopedBudget({ url, limits, redisFn = makeRedisClient, timeoutMs = 2500, now = new Date() } = {}) {
  if (!Array.isArray(limits) || limits.length === 0) return { rows: [] };
  let redis;
  try {
    parseConnection(url, { failFast: true }); // throws on junk before any client exists
    redis = redisFn(url);
    redis.on?.("error", () => {}); // a down Valkey is `{ unreachable }`, never ioredis stack traces (PR #550's review)
    const settled = Promise.all(
      limits.map(async (l) => {
        const cell = async (key) => Number((await redis.get(key)) ?? 0);
        const row = {};
        // A model row has no job-count windows (issue #502 part 6), and its scope is not a job's scope.
        if (!isModelScope(l.scope)) {
          const prefix = scopeKeyPrefix(l.scope);
          if (l.day !== null && l.day !== undefined) row.day = await cell(dayKey(now, prefix));
          if (l.week !== null && l.week !== undefined) row.week = await cell(weekKey(now, prefix));
          if (l.month !== null && l.month !== undefined) row.month = await cell(monthKey(now, prefix));
        }
        // The dollar windows (version 2), in integer micro-dollars held or settled so far, under the keys the worker
        // composes from the same shared export (`dollarKeyPrefixFor`). Only the windows the row caps.
        if (USD_LIMIT_FIELDS.some((f) => l[f] !== null && l[f] !== undefined)) {
          const prefix = dollarKeyPrefixFor(l);
          const usd = {};
          if (l.dayUsd !== null && l.dayUsd !== undefined) usd.day = await cell(dayKey(now, prefix));
          if (l.weekUsd !== null && l.weekUsd !== undefined) usd.week = await cell(weekKey(now, prefix));
          if (l.monthUsd !== null && l.monthUsd !== undefined) usd.month = await cell(monthKey(now, prefix));
          row.usdMicros = usd;
        }
        return row;
      }),
    ).then(
      (rows) => ({ rows }),
      (err) => ({ unreachable: err?.message ?? String(err) }),
    );
    return await withTimeout(settled, timeoutMs, { unreachable: "timed out reaching the queue" });
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    if (redis) {
      try {
        redis.disconnect();
      } catch {
        // already closed
      }
    }
  }
}

/**
 * The dollar windows' counters (issue #501, part 7): ONE MGET of `keys`, the window keys `dollarWindowSpecs` composed
 * with the worker's own key functions. Returns `{ [key]: value }` (an absent key is absent from the map, an honest 0
 * to the caller), or `{ unreachable }`. A plain GET, never an INCR, so looking at a window cannot hold anything in it.
 * One client, one timeout, `readBudget`'s posture exactly.
 */
export async function readDollarCounters({ url, keys, redisFn = makeRedisClient, timeoutMs = 2500 } = {}) {
  if (!Array.isArray(keys) || keys.length === 0) return {};
  let redis;
  try {
    parseConnection(url, { failFast: true }); // throws on junk before any client exists
    redis = redisFn(url);
    // A down Valkey must degrade to `{ unreachable }`, not print ioredis' "Unhandled error event" stack on every
    // reconnect attempt (readFleetQueues' rule): dispatch_costs touched no Valkey at all before the dollar windows.
    redis.on?.("error", () => {});
    const settled = redis.mget(...keys).then(
      (values) => Object.fromEntries(keys.flatMap((k, i) => (values?.[i] === null || values?.[i] === undefined ? [] : [[k, Number(values[i])]]))),
      (err) => ({ unreachable: err?.message ?? String(err) }),
    );
    return await withTimeout(settled, timeoutMs, { unreachable: "timed out reaching the queue" });
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    if (redis) {
      try {
        redis.disconnect();
      } catch {
        // already closed
      }
    }
  }
}

/**
 * Every active dollar window as rows (`dollar-windows.mjs`): the deployment's caps from the overlay and `env` merged
 * the worker's way, then the scoped-limits file's dollar rows; each with its counter (spent and held, fleet-wide)
 * and the records' side (settled, basis counts, boundExceeded) from the run records this host can read since the
 * oldest window began. `{ windows, invalid?, limits? }`: `invalid` names a dollar setting that does not parse (shown,
 * never guessed), `limits` carries the scoped-limits file's own `{ missing }` or `{ invalid }`.
 */
export async function readDollarWindows({ paths, env = {}, now = new Date(), fs = nodeFs, redisFn = makeRedisClient, timeoutMs = 2500 } = {}) {
  const view = readSettingsView({ settingsFile: paths.settingsFile, fs });
  const { caps, jobCapMicros, invalid } = deploymentDollarCaps(view?.overlay ?? {}, env);
  const sl = readScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, fs });
  const specs = dollarWindowSpecs({ caps, limits: Array.isArray(sl?.limits) ? sl.limits : [], now });
  const out = { windows: [] };
  if (invalid.length > 0) out.invalid = invalid;
  if (view?.invalid) out.settingsInvalid = true;
  if (!Array.isArray(sl?.limits) && sl?.invalid) out.limits = { invalid: sl.invalid };
  if (specs.length === 0) return out;
  const counters = await readDollarCounters({ url: paths.valkeyUrl, keys: specs.map((s) => s.key), redisFn, timeoutMs });
  const records = scanRunRecords({ logsDir: paths.logsDir, sinceMs: dollarWindowsSinceMs(specs, now), nowMs: now.getTime(), fs });
  out.windows = dollarWindowRows({ specs, counters, records: Array.isArray(records) ? records : [], jobCapMicros });
  if (counters?.unreachable) out.countersUnreachable = counters.unreachable;
  if (!Array.isArray(records)) out.recordsUnreachable = records?.unreachable ?? "unreadable";
  return out;
}

/** The models the triggers file gives a role or a pool (issue #1716), or null where the file does not load: then which are in use is not known. */
export function readModelsInUse({ triggersPath, fs = nodeFs }) {
  try {
    return modelsInUse(parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath));
  } catch (error) {
    return error?.code === "ENOENT" ? [] : null;
  }
}

/** The role map the triggers file holds, `{}` for no file; a file that does not read throws. */
function modelRolesIn(triggersPath, fs) {
  if (typeof triggersPath !== "string" || triggersPath === "") return {};
  let text;
  try {
    text = fs.readFileSync(triggersPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return {};
    throw error;
  }
  return parseTriggersDocument(text, triggersPath).modelRoles ?? {};
}

/**
 * What the dollar limits have left now for `jobs` (issue #1603, `dollars-left.mjs`; `[{ data, reserve }]`, a job's queue data and
 * its `estimateReserve`): the tightest limit's row with `fits`, null where no dollar limit applies, or `{ unread }` with what
 * could not be read, since a page that guessed would say a run fits that the worker refuses. The settings, the limits, the
 * projects and the budget split are read as the worker reads them at pickup. Two GETs and one MGET at most, and nothing is
 * written. `redis` is a client the caller holds; without one it opens its own, which a Valkey that refuses answers at once.
 * Never throws, and never carries a scope: a folder's is a path of this host.
 */
export async function readDollarsLeft({ jobs, paths, env = {}, notional = null, now = new Date(), fs = nodeFs, redis = null, redisFn = makeRedisClient, timeoutMs = 2500 } = {}) {
  const asked = Array.isArray(jobs) ? jobs : [];
  let held = asked.filter((j) => Number.isSafeInteger(j?.reserve?.dollarsMicros) && j.reserve.dollarsMicros > 0);
  if (held.length === 0) return null;
  // A run whose reserve could not be worked out, beside others: what they hold together is then not known.
  const unknown = asked.filter((j) => !j?.reserve || j.reserve.unknown || j.reserve.invalid).length;
  let own = null;
  try {
    const view = typeof paths.settingsFile === "string" && paths.settingsFile !== "" ? readSettingsView({ settingsFile: paths.settingsFile, fs }) : {};
    const { caps: set, jobCapMicros, invalid } = deploymentDollarCaps(view?.overlay ?? {}, env);
    if (view?.invalid || invalid.length > 0) return { unread: "settings" };
    const caps = set.day === null && set.week === null && set.month === null ? null : set;
    const sl = readScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, fs });
    if (!Array.isArray(sl.limits) && !sl.missing) return { unread: "limits" };
    const pr = readProjects({ projectsPath: paths.projectsFile, fs });
    if (!Array.isArray(pr.projects) && !pr.missing && !pr.unset) return { unread: "projects" };
    const ev = readEnvelope({ envelopeFile: paths.envelopeFile, projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, maxCostMicros: jobCapMicros, fs });
    if (!ev.envelope && !ev.unset) return { unread: "envelope" };
    const facts = { caps, limits: sl.limits ?? [], projects: pr.projects ?? [], allowedModels: allowedModelsFrom(env), notional, now };
    try {
      held = await withRoles(held, facts, () => ({ settings: { provider: view?.overlay?.provider ?? providerFrom(env), model: view?.overlay?.model ?? modelFrom(env) }, modelRoles: modelRolesIn(paths.triggersPath ?? null, fs) }));
    } catch {
      return { unread: "roles" };
    }
    if (ev.unset && windowsOf(held, facts).windows.length === 0) return null;
    const client = redis ?? (own = await writeClient(paths.valkeyUrl, redisFn, timeoutMs));
    const work = (async () => {
      const state = parseState(await client.get(ALLOC_PLAN_KEY));
      let split = null;
      if (ev.unset) {
        // A fleet with a split, seen from a console with no envelope: its worker refuses, or another host's caps apply.
        if (state !== null) return { unread: "split" };
      } else {
        split = splitInForce({ envelope: ev.envelope, digest: ev.digest, state, now });
        if (split === null) return { unread: "split" };
      }
      const { windows, later, partial } = windowsOf(held, { ...facts, envelope: ev.envelope ?? null, split });
      if (windows.length === 0) return null;
      const values = await client.mget(...windows.map((w) => w.key));
      const left = tightestOf(windows, Object.fromEntries(windows.flatMap((w, i) => (values?.[i] === null || values?.[i] === undefined ? [] : [[w.key, Number(values[i])]]))));
      return left.unread ? left : { ...left, ...(later ? { later } : {}), ...(partial ? { partial } : {}), ...(unknown > 0 ? { unknown } : {}) };
    })().catch(() => ({ unread: "valkey" }));
    return await withTimeout(work, timeoutMs, { unread: "valkey" });
  } catch {
    return { unread: "valkey" };
  } finally {
    try {
      own?.disconnect();
    } catch {
      // already closed
    }
  }
}

/**
 * How many index members this reader will hydrate in one pass. A ceiling rather than a full read, because
 * the index is the one structure here that can grow without an operator noticing; past it the caller is
 * told the listing is truncated rather than shown a number it cannot stand behind.
 */
const HELD_HYDRATE_MAX = 200;

/**
 * How many members of the held index one read LOOKS AT (issue #1036), stale ones included: 2,000, ten times what it
 * hydrates. A member with no hash is stale and is skipped, and the ceiling above used to cut the index before the
 * stale ones were skipped: the first 200 members, whatever they were. A reader that prunes got through a crowd of
 * stale members 200 a read; a reader that writes nothing never did, and nothing else prunes this index (only the
 * `/dispatch` panel and `/dispatch status` do, no service), so on a deployment run from the tools and the web console
 * 2,000 stale members beside 4 real holds answered no hold at all, on every read. The walk now goes on past a stale
 * member, a page at a time, until it holds `HELD_HYDRATE_MAX` real holds, has looked at every member, or has looked at
 * this many. Past this bound the read says it is not whole (`truncated`), which then means: members remain that
 * nobody looked at, so a hold may be missing from the list. Since issue #1075 the worker's retention sweep prunes the
 * index too (`sweepHeld`, every PI_SWEEP_INTERVAL_HOURS), and the walk stays: a read must still not depend on a prune
 * (the sweep can be off, and a crowd can grow between two passes).
 */
export const HELD_LOOK_MAX = 2_000;

/**
 * The walk both held readers share: `ids` are the index's members and `hydrate(jobId)` answers a member's row, or
 * null for one that is stale or cannot be read. `{ rows, truncated }`: the real holds found, at most
 * `HELD_HYDRATE_MAX`, and whether a member was left that this read did not look at. With no stale member it is the
 * one pass it always was: the first `HELD_HYDRATE_MAX` members, `truncated` when the index holds more.
 */
async function walkHeldIndex(ids, hydrate) {
  const rows = [];
  let looked = 0;
  while (looked < ids.length && looked < HELD_LOOK_MAX && rows.length < HELD_HYDRATE_MAX) {
    const page = ids.slice(looked, looked + Math.min(HELD_HYDRATE_MAX - rows.length, HELD_LOOK_MAX - looked));
    looked += page.length;
    rows.push(...(await Promise.all(page.map(hydrate))).filter(Boolean));
  }
  return { rows, truncated: looked < ids.length };
}

/**
 * The jobs the worker is currently HOLDING on `run.waitFor` (issue #230).
 *
 * Read from the worker's own `wait:job:*` hashes rather than by enumerating the delayed set, and the
 * difference is the whole design. A delayed job's `.data` carries the issue title, body and username, so
 * hydrating one to build a panel row would pull PII into the snapshot that `fetchSnapshot` refuses to hold
 * -- its only precedent for touching a queue job reads ONE id off the active one, and says why. When this was
 * written it would also have needed a classifier, because the delayed set mixes cron next-occurrences, retry
 * backoff, quiet hours, scope deferrals and waits, and nothing in it recorded which. Since issue #737 the
 * worker records why it deferred a job (`defer:job:<id>`), and `readWaiting` lists the delayed set from its
 * ids, scores and those records, still without a job's data; this reader stays the held jobs' own. These
 * hashes carry exactly the fields the worker chose to publish: an id-only target and an operator-authored
 * condition label, both PII-free by construction, and only for jobs actually held on a wait.
 *
 * The worker's `wait:held` index, not a keyspace walk: SMEMBERS, then each member's hash, bounded by
 * `HELD_HYDRATE_MAX`. A set cannot expire its members, so this reader prunes a member whose hash is gone
 * (wait-state.mjs says why the index exists anyway); the caller is told when the index was longer than this
 * reader hydrates rather than shown a silently short list.
 */
/**
 * The capacity report for `dispatch_capacity` (issue #599, phase 2, INT-CAPACITY-REPORT): the CLI's read and the CLI's
 * function (`readCapacityRecords`, `computeCapacity`, `onlyHost`, `capacityText`), so the tool, `pi-dispatch capacity`
 * and doctor cannot disagree. READ-ONLY: the registry is read with `prune: false` and the mirror reader prunes nothing.
 * `{ report, text, unread }` (`unread` names what did not answer, of "registry" and "mirror"; `registryReadInPart` true
 * when the registry answered and some host rows did not, issue #1062), or `{ error }` for a window it does not offer,
 * a host the report does not have, or a retention or a
 * mirror cap the worker would refuse. An unreachable Valkey is not an error: the report reads this host's files and says
 * why.
 *
 * The mirror's cap (PI_RUN_MIRROR_MAX_RUNS, issue #761) comes from the same `env` through `deploymentFacts`, as the CLI
 * reads it, so an index the workers were allowed to grow past the built-in `RUNS_INDEX_MAX` is not read as one a trim cut
 * short. `env` is the deployment's (`panelEnv` and the console's read side carry the key, `PANEL_SERVICE_KEYS`).
 */
export async function readCapacity({ url, env = process.env, window = "7d", host, now = () => Date.now(), redisFn = makeRedisClient, timeoutMs = 2000, fs, span } = {}) {
  // `span` is the insights page's own window (issue #599, phase 4): `{ sinceMs(nowMs), bucketMs }`, a start that may be a
  // calendar instant (`mtd`, the start of the month) and a bucket its chart reads well at. `window` is then only the
  // label the text says it in. The numbers are the same function's over the same records either way.
  const w = span ? null : Object.hasOwn(CAPACITY_WINDOWS, window) ? CAPACITY_WINDOWS[window] : null;
  if (!span && !w) return { error: `window must be one of ${Object.keys(CAPACITY_WINDOWS).join(", ")} (got ${JSON.stringify(window)})` };
  const facts = await deploymentFacts(env);
  if (facts.problem) return { error: facts.problem };
  const nowMs = now();
  const sinceMs = span ? span.sinceMs(nowMs) : nowMs - w.ms;
  const bucketMs = span ? span.bucketMs : w.bucketMs;
  if (!Number.isSafeInteger(sinceMs) || sinceMs >= nowMs || !Number.isSafeInteger(bucketMs) || bucketMs <= 0) return { error: "the window must start before now, with a positive bucket" };
  let redis = null;
  let noMirrorReason = null;
  try {
    parseConnection(url, { failFast: true }); // throws on junk before any client exists
    redis = redisFn(url);
    redis.on?.("error", () => {});
  } catch (err) {
    redis = null;
    noMirrorReason = `the Valkey URL is not usable (${err?.message ?? "error"}): only this host's files were read`;
  }
  try {
    const [fleet, read] = await Promise.all([
      redis ? readLiveHosts(redis, { now, timeoutMs, prune: false }).catch((e) => ({ unreachable: e?.message ?? "registry unreadable" })) : { unreachable: null },
      readCapacityRecords({ redis, logsDir: facts.logsDir, sinceMs, nowMs, retentionDays: facts.retentionDays, localHost: facts.localHost, indexMax: facts.runMirrorMaxRuns, noMirrorReason, timeoutMs, ...(fs ? { fs } : {}) }),
    ]);
    // Issue #1062: a registry read in part leaves out the live jobs of the hosts whose rows were not read, and says so.
    const coverage = { ...read.coverage, reason: [read.coverage.reason, fleet.unreachable ? `host registry unreadable (${fleet.unreachable})` : fleet.incomplete ? `host registry incomplete (${fleet.incomplete})` : null].filter(Boolean).join("; ") || null };
    const report = computeCapacity({ records: read.records, live: fleet.hosts ?? [], windowStartMs: sinceMs, nowMs, bucketMs, coverage });
    const shown = host === undefined || host === null ? { report } : onlyHost(report, host);
    if (shown.unknown) return { error: `no host named ${JSON.stringify(host)} in the last ${window}${shown.unknown.length > 0 ? ` (hosts: ${shown.unknown.join(", ")})` : ""}` };
    // What the report could not ask (issue #962), as names and not only as the sentences of `coverage.reason`: a caller
    // that would say "no such host in this window" must know whether the registry and the fleet's mirror answered. A
    // deployment with no mirror ("off") was read: it has none.
    const unread = [...(!redis || fleet.unreachable || fleet.incomplete || !Array.isArray(fleet.hosts) ? ["registry"] : []), ...(!redis || mirrorUnread(read.mirrorState) ? ["mirror"] : [])];
    return { report: shown.report, text: capacityText(shown.report, { since: window }), unread, ...(!fleet.unreachable && fleet.incomplete ? { registryReadInPart: true } : {}) };
  } finally {
    try {
      redis?.disconnect?.();
    } catch {
      // best-effort teardown
    }
  }
}

/**
 * The fleet (issue #57): every live worker's own row, newest heartbeat first, pruned as it is read.
 *
 * A sibling of `readHeldJobs` rather than a leg of `readQueueState`: its own client, its own timeout, and
 * one responsibility. It reuses the WORKER's `readLiveHosts` rather than reimplementing the walk, so the
 * panel and the worker can never disagree about which hosts are live or about when a row is stale --
 * the `scopeKeyPrefix` doctrine of one export and N consumers.
 *
 * `{ unreachable }` and an empty list stay distinguishable all the way to the renderer. "There are no
 * other hosts" and "I could not find out" are different facts, and a panel that shows the second as the
 * first tells an operator their fleet is gone when Valkey merely blinked.
 *
 * `prune` (issue #1036; `readLiveHosts`' own, left to its default when not given): false reads the registry without
 * removing a stale member, for a caller that writes nothing.
 */
export async function readHosts({ url, redisFn = makeRedisClient, timeoutMs = 2500, now = () => Date.now(), prune } = {}) {
  let redis;
  try {
    parseConnection(url, { failFast: true }); // throws on junk before any client exists
    redis = redisFn(url);
    redis.on?.("error", () => {}); // Issue #846: a down Valkey is this call's answer; without a listener ioredis also prints a stack trace per reconnect attempt.
    // `timeoutMs` goes INWARD as well as around. Without it the inner per-operation bound stayed at its
    // 2000ms default while the outer 2500ms had to cover a sequential `1 + N` round-trip walk, so past a
    // handful of hosts on a slow Valkey the outer timer always won -- and the caller degraded to the
    // shared queue alone for no reason but fleet size. Halved inward; since issue #1062 the inner bound is the whole
    // read, rows side by side, and a listing that is not whole keeps its `incomplete` for the caller to say.
    const res = await withTimeout(readLiveHosts(redis, { now, timeoutMs: Math.max(250, Math.floor(timeoutMs / 2)), ...(prune === undefined ? {} : { prune }) }), timeoutMs, { unreachable: "timed out reaching the registry" });
    // Issue #1036: the code of an error reply rides beside the words, the index's (`error`) and each row's (`hostErrors`).
    if (res.unreachable) return { unreachable: res.unreachable, ...(replyCodeOf(res.error) ? { error: replyCodeOf(res.error) } : {}) };
    const unread = res.incomplete ? unreadHostsOf(res) : [];
    const hostErrors = Object.fromEntries(unread.filter((u) => u.error !== null).map((u) => [u.name, u.error]));
    return { hosts: res.hosts, ...(res.incomplete ? { incomplete: res.incomplete, ...(Array.isArray(res.unreadHosts) ? { unreadHosts: res.unreadHosts } : {}), ...(Object.keys(hostErrors).length > 0 ? { hostErrors } : {}) } : {}) };
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    if (redis) redis.disconnect?.();
  }
}

/**
 * What takes events in for this deployment (issue #1359): `{ receivers, pollers }`, each as its own reader gives it
 * (`{ hosts, complete }`), or null for one that could not be read. A switch is written only where each of them reads it. One
 * client, one bound, closed after.
 */
export async function readIntake({ url, redisFn = makeRedisClient, timeoutMs = 2500 } = {}) {
  let redis;
  try {
    parseConnection(url, { failFast: true });
    redis = redisFn(url);
    redis.on?.("error", () => {});
    const read = (fn) => withTimeout(Promise.resolve().then(() => fn(redis, { timeoutMs })).catch(() => null), timeoutMs, null);
    const [receivers, pollers] = await Promise.all([read(readReceiverStatus), read(readPollerStatus)]);
    return { receivers, pollers };
  } catch {
    return { receivers: null, pollers: null };
  } finally {
    redis?.disconnect?.();
  }
}

/**
 * What the machines of one registry read (`fleetRead`'s view) publish of their plans (issue #1361). A read that failed is
 * `{ state: "unavailable" }`, and so is a registry that was never read: which machines to ask was then not known. One read in
 * part, or kept from before, may lack a machine, so a plan may be missing (`missing`) whatever the machines asked said.
 */
async function plansOfFleet(redis, view, now = Date.now) {
  const none = { state: "unavailable", partial: true, connections: [] };
  if (view.degraded !== null && view.hosts.length === 0) return none;
  try {
    const got = await readSubscriptionStatus(redis, view.hosts.map((h) => h.name), { now });
    return view.degraded === null ? got : { ...got, state: "partial", partial: true, missing: true };
  } catch {
    return none;
  }
}

/**
 * The subscription connections the live hosts publish (issue #1008, `INT-AUTH-CONNECTIONS-FILE-CONTRACT`'s host status
 * key), the same read the snapshot makes for the Connections card, without the rest of a snapshot: a preview that only
 * needs to know which providers are bound to a subscription reads this. `{ state, partial, connections }` from
 * `readSubscriptionStatus`, or null when the registry or the status could not be read, which is no fact about any
 * connection. One client, one bound, closed after. `text` (issue #1605) also gives the names and plans a person typed: for a page an
 * operator opened, and nothing else.
 */
export async function readSubscriptionStatusOf({ url, redisFn = makeRedisClient, timeoutMs = 2500, now = () => Date.now(), text = false } = {}) {
  let redis;
  try {
    parseConnection(url, { failFast: true });
    redis = redisFn(url);
    redis.on?.("error", () => {});
    const hosts = await withTimeout(readLiveHosts(redis, { now, timeoutMs: Math.max(250, Math.floor(timeoutMs / 2)), prune: false }), timeoutMs, { unreachable: "timed out reaching the registry" });
    if (hosts.unreachable || !Array.isArray(hosts.hosts)) return null;
    return await readSubscriptionStatus(redis, hosts.hosts.map((h) => h.name), { timeoutMs, text, now });
  } catch {
    return null;
  } finally {
    if (redis) redis.disconnect?.();
  }
}

/**
 * How many workers this deployment has, and what they are called.
 *
 * TWO SOURCES, and the precedence is the point. The registry is authoritative because it is ordinary
 * keys; `getWorkers()` rests on CLIENT SETNAME, which BullMQ's own doc-comment says some providers do not
 * support -- which is exactly what `readWorkerCount`'s `"unknown"` fallback has always been papering
 * over. So a registry that answers wins, `getWorkers()` is the fallback for a fleet that has not been
 * named yet, and `"unknown"` survives only when neither can say.
 *
 * Pure, so the panel, the plain renderer and the MCP tool cannot drift on it.
 */
export function resolveWorkerCount({ hosts, workerCount }) {
  if (Array.isArray(hosts) && hosts.length > 0) {
    // NAMES ONLY WHERE A NAME WAS DECLARED. Every worker publishes a registry row, named or not, so a
    // plain one-worker deployment has a row too -- and returning its hostname here made the status line
    // read `workers: 1 (my-mac)` where it has always read `workers: 1`, breaking #57's own acceptance line
    // for no gain. Declaring is the right discriminator rather than counting hosts: an operator who named
    // two minis and has one up wants to be told WHICH one, and that is exactly the case a `length > 1`
    // rule would go quiet for.
    const declared = hosts.filter((h) => h?.routes === true || h?.routes === "true");
    const names = declared.map((h) => h.name).filter(Boolean).sort();
    return { count: hosts.length, names };
  }
  if (typeof workerCount === "number" && workerCount > 0) return { count: workerCount, names: [] };
  return { count: "unknown", names: [] };
}

/**
 * The jobs the worker holds on a trigger's wait, oldest first, off the worker's own index (`wait:held`).
 *
 * `prune` (issue #1036, default true): a member with no hash is stale and is removed in passing, which is what keeps an
 * index a set cannot expire from only growing. False skips it the same and writes nothing, for `dispatch_waits`, which
 * is described to a model as read-only; `/dispatch status` keeps the default and prunes. The worker's retention
 * sweep prunes it too since issue #1075, on its timer alone, so a read must still not depend on a prune: either way
 * the walk goes on past a stale member, to `HELD_LOOK_MAX` members looked at (`walkHeldIndex`), and the real holds
 * are listed whatever stale members sit before them.
 */
export async function readHeldJobs({ url, limit = 20, redisFn = makeRedisClient, timeoutMs = 2500, now = () => Date.now(), prune = true } = {}) {
  let redis;
  try {
    parseConnection(url, { failFast: true }); // throws on junk before any client exists
    redis = redisFn(url);
    redis.on?.("error", () => {}); // Issue #846: a down Valkey is this call's answer; without a listener ioredis also prints a stack trace per reconnect attempt.
    const settled = (async () => {
      // SMEMBERS of the worker's index, not a SCAN. A scan of `wait:job:*` walks the whole keyspace, and
      // walks ALL of it precisely when nothing is held, which is the deployment least willing to pay for it.
      const ids = await redis.smembers(HELD_SET);
      const { rows, truncated } = await walkHeldIndex(ids, async (jobId) => {
          try {
            const h = await redis.hgetall(jobKey(jobId));
            // A member with no hash is STALE: the hash expired or the hold was released without the index
            // being updated. The reader prunes it, which is what makes an index safe here at all -- a set
            // cannot expire its own members, so the alternative is a set that only grows. Through the worker's
            // one prune script (issue #1075), which looks at the hash again in the step that removes: a separate
            // SREM removed a member whose hold was written between this HGETALL and it.
            if (!h || !h.since) {
              if (prune) await pruneHeld(redis, [jobId]).catch(() => {});
              return null;
            }
            const since = Number(h.since);
            return {
              jobId,
              target: h.target || null,
              label: h.label || null,
              waitedMs: Number.isFinite(since) && since > 0 ? Math.max(0, now() - since) : null,
              checks: Number(h.checks) || 0,
            };
          } catch {
            // One unreadable member degrades one row, never the listing (a stray key of the wrong type).
            return null;
          }
      });
      // Sorted BEFORE the cut, so the row an operator is looking for -- the one that has been stuck longest
      // -- is in the listing. Slicing first would have shown an arbitrary sample and called it the top.
      rows.sort((a, b) => (b.waitedMs ?? -1) - (a.waitedMs ?? -1));
      return {
        rows: rows.slice(0, limit),
        more: Math.max(0, rows.length - limit),
        // True when the index holds a member this read did not look at (`walkHeldIndex`): it found as many holds as
        // it hydrates, or looked at `HELD_LOOK_MAX` members. `more` is then a floor, and a caller that renders a
        // total must say so rather than state a number it cannot know.
        truncated,
      };
    })();
    return await withTimeout(settled, timeoutMs, { unreachable: "timed out reaching the queue" });
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    if (redis) {
      try {
        redis.disconnect();
      } catch {
        // already closed
      }
    }
  }
}

/**
 * Cancel a job that is waiting on a `run.waitFor` condition (issue #230).
 *
 * One of the two doors that stop a held job (the CLI's `pi-dispatch cancel` is the other, issue #287), and
 * it needs to exist because every other lever misses: a held job spends nothing while it waits, so no budget cap will
 * ever refuse it; deleting the trigger does not reach a job already enqueued, since `job.data.trigger` is a
 * frozen snapshot; and the queue's own retention prunes completed and failed jobs, never delayed ones.
 *
 * Refuses a job that is not HELD, checked against the worker's own `wait:job:` hash rather than against the
 * queue. Removing an arbitrary delayed job would reach cron next-occurrences and retry backoff too, and a
 * tool whose blast radius is "anything in the delayed set" is not the tool this description promises. The console's
 * `cancel-queued` (issue #737, `planCancelQueued`) is the tool that reaches the rest, and only by its own rules: a job
 * that never started and is not its scheduler's next run, judged at the preview and again at the confirm.
 *
 * Writes no run record: `INT-RUN-HISTORY-FILE-CONTRACT` records terminal states of runs, and a held job is in none
 * (one held again on a retry keeps the records its earlier attempts wrote; the result's `attemptsMade` says so, #477). The hold's own keys go with it, so the panel stops showing a row for a job that no longer exists.
 *
 * `lifecycleFeed` (issue #1136) is the caller's job lifecycle feed (the console's, the panel's), where a removed job's
 * `ended` line is written; null writes none.
 *
 * Returns `{ ok: true, jobId, attemptsMade, approval?, question?, left? }` (`removeHeldJob`'s words of what ended with it),
 * `{ invalid }` (refused, or failed before anything was asked: nothing was changed), or `{ invalid, partial: true }` once the removal was asked for and did not finish (issue #737): the bound
 * fired after that, or the job's removal failed after its hold was cleared (`heldClearedAnswer`, from its state read
 * again). Answers within `timeoutMs` whatever Valkey does: its clients' release is started, never awaited. An error's
 * own words (`removeHeldJob`'s refusal can be a client's error, or a parse of the job's data) reach the answer only
 * through `boundedText`: this answer is a page's, the audit's and the model's.
 */
export async function cancelHeldJob({ url, jobId, redisFn = makeRedisClient, queueFn = makeQueue, timeoutMs = 2500, touchStore = undefined, touchOutbox = null, now = Date.now, interventionOrigin = "human", lifecycleFeed = null } = {}) {
  if (typeof jobId !== "string" || jobId === "") return { invalid: "a job id is required" };
  let redis;
  const queues = [];
  // Whether the removal has been asked for (issue #737): from then on a timeout may have cut it part-way, so the answer
  // says so and is `partial`, never "timed out reaching the queue", which reads as nothing changed. Asked for, not sent:
  // `removeHeldJob` reads the hold and the job's state before its first delete, and the bound can fire there too.
  let asked = false;
  // The clients' release, STARTED and never awaited: BullMQ's close QUITs its connection and waits for the answer, which
  // a Valkey that stopped answering on an open socket never sends, and this answer is owed within `timeoutMs`. Each call
  // closes the queues opened since the last, so a lookup still in flight when the bound fired is closed when it settles.
  // Through `closeWithin` (issue #987): a close that is not answered left its socket open for as long as Valkey stayed
  // silent, so past `QUEUE_CLOSE_TIMEOUT_MS` the queue's connection is dropped.
  const release = () => {
    try {
      redis?.disconnect?.();
    } catch {
      // already closed
    }
    for (const queue of queues.splice(0)) void closeWithin(queue, QUEUE_CLOSE_TIMEOUT_MS);
  };
  let settled = null;
  try {
    parseConnection(url, { failFast: true });
    // The console's bounded client (issue #987): the removal's reads and deletes each end at the command bound, and the
    // socket is dropped at once on release. It carries the error listener a raw client was given here (issue #846: a
    // down Valkey is this call's answer; without a listener ioredis also prints a stack trace per reconnect attempt).
    redis = boundedClient(redisFn, url);
    // EVERY fleet queue (issue #642), as `pi-dispatch cancel` searches them (cancel-cli.mjs): a held job lives on the queue
    // it was enqueued onto, and a named host's cron, chained children and routed forge jobs live on `pi-jobs@<name>`.
    // Looking only in the shared queue refused every held job on a host queue as "no longer in the queue", for a job
    // the panel was showing. The first queue that knows the id owns it (ids are unique across queues by construction);
    // when none does, the shared queue answers, so the refusal keeps its words.
    settled = (async () => {
      // Half the budget for the discovery, so the queue reads and the removal still fit inside the outer bound.
      const { names } = await readFleetQueues({ url, redisFn, timeoutMs: Math.max(250, Math.floor(timeoutMs / 2)) });
      let owner = null;
      for (const name of names) {
        // The console's bounded kind (issue #987, `consoleQueueConnection`): a lookup or a removal a Valkey took and
        // never answered ends at the command bound, where a plain fail-fast queue's waited for as long as Valkey did.
        const q = queueFn(consoleQueueConnection(url), { name });
        queues.push(q);
        if (owner === null) { const job = await q.getJob(jobId); if (job && !leftBehind(job)) owner = q; }
        if (owner !== null) break;
      }
      const queue = owner ?? queues[0];
      // The sequence itself (hash-with-a-clock check, state check, hold keys before the job) lives in the
      // worker's cancel-state.mjs since issue #287 gave it a second caller: one body, imported rather than
      // re-implemented, which is this module's own rule for everything it shares with the worker.
      asked = true;
      const res = await removeHeldJob({ redis, queue, jobId, touchStore, touchOutbox, now, interventionOrigin, feed: lifecycleFeed });
      if (res?.ok) return res.left === undefined ? res : { ...res, left: true };
      if (res?.questionUnread !== undefined) return questionEndUnread(jobId);
      if (res?.cleared !== true) return heldRefused(jobId, res?.invalid);
      // The hold is gone and the job stayed (issue #737): never "nothing was changed", and never the error's own words.
      // Its state read again says whether a worker took it.
      const state = await Promise.resolve()
        .then(() => queue.getJobState(jobId))
        .catch(() => "unknown");
      return heldClearedAnswer(jobId, state);
    })();
    const got = await withTimeout(settled, timeoutMs, CANCEL_HELD_TIMED_OUT);
    if (got !== CANCEL_HELD_TIMED_OUT) return got;
    return asked ? heldRemovalUnanswered(jobId) : { invalid: "timed out reaching the queue" };
  } catch (err) {
    return { invalid: boundedText(err?.message ?? String(err)) };
  } finally {
    release();
    settled?.then(release, release);
  }
}

/** `cancelHeldJob`'s bound firing, told apart from any answer the sequence can give. */
const CANCEL_HELD_TIMED_OUT = Object.freeze({ timedOut: true });

/**
 * Read + validate the operator-declared subscriptions file (DES-SUBSCRIPTIONS-ARE-COUNTERFACTUAL-ONLY).
 * Returns `{ version, subscriptions }` of normalized entries, or `{ missing }` / `{ invalid }` so the
 * viewer degrades rather than throwing — the `{ invalid }` case includes a file written by a newer
 * pi-dispatch, whose fail-loud message names both versions. Uses the SHARED `parseSubscriptions`, so the
 * admin and the worker's exported validator cannot drift on the schema. The admin is the ONLY reader:
 * the worker never opens this file at job time, because the prices here change no runtime behavior —
 * they price what already happened.
 */
export function readSubscriptions({ subscriptionsPath, fs = nodeFs }) {
  if (subscriptionsPath === null || subscriptionsPath === undefined) return { missing: true };
  let text;
  try {
    text = fs.readFileSync(subscriptionsPath, "utf8");
  } catch (e) {
    // Issue #1361: a file that is there and does not read may declare plans, whose runs would then count as paid.
    return { missing: true, ...(e?.code === "ENOENT" ? {} : { unreadable: true }) };
  }
  try {
    return parseSubscriptions(text, subscriptionsPath);
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
}

/**
 * What a subscriptions write says of a file it refuses to rebuild (issue #761), in its own words: the shared parser's
 * message quotes the file (the JSON engine's excerpt of the text, a `got` value), and a write's refusal goes to whoever
 * asked for the write, who never needed the file's contents; `readSubscriptions` keeps the parser's message for the
 * views that show the file. A file a newer pi-dispatch wrote names only the two versions, both integers, as the triggers
 * and pause windows writers do; any other refusal says which of two things is wrong, never where or what.
 */
function subscriptionsFileRefusal(text, path, error) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return `the subscriptions file ${path} is not valid JSON, so its subscriptions cannot be kept; nothing was written`;
  }
  // Newer exactly when the shared parser refused the file as newer (`error.newer`, the flag `parseSubscriptions` sets on
  // that refusal alone), never by a reading of `version` of this writer's own: one of its own (`Number.isSafeInteger`)
  // disagreed with the parser's `Number.isInteger` on a version such as 1e300, which the views called newer and this
  // write called invalid. The version named is then a whole number the JSON engine built from the text, so the refusal
  // still repeats nothing the file says.
  if (error?.newer === true) {
    const version = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed.version : undefined;
    return `subscriptions file written by a newer pi-dispatch (version ${version}; this build understands ${SUBSCRIPTIONS_VERSION}), so nothing was written and nothing in it was lost; change it with that release: ${path}`;
  }
  return `the subscriptions file ${path} is not a valid subscriptions file, so its subscriptions cannot be kept; nothing was written`;
}

/** What a subscriptions write says when PI_SUBSCRIPTIONS_FILE names no file. */
const SUBSCRIPTIONS_UNSET = "PI_SUBSCRIPTIONS_FILE is unset, so there is no subscriptions file to write. Set it in the deployment's .env. Nothing was written";

/**
 * Read-modify-write the subscriptions file, on `planProjectsWrite`'s rule (issue #761): `mutate(subscriptions)`
 * receives a copy of the current normalized entry array and returns the new array; the result is re-serialized to the
 * versioned file shape, VALIDATED through the SHARED `parseSubscriptions` (fail-closed: a rejected result is NEVER
 * written), and written through `replaceFile` (a tmp file of its own, a symbolic link refused, the file's mode and owner
 * kept, the re-check against `expect` or this call's own read right before the rename). Returns `{ ok }` or `{ invalid }`.
 *
 * Only a MISSING file starts from the empty v1 shape. A file that cannot be read, does not parse or was written by a
 * NEWER pi-dispatch is refused with nothing written. It used to be rebuilt from empty, a repair that read as harmless
 * for an analytics file; but the rebuild dropped every subscription the operator declared, and for a newer file every
 * field that release added, on the next unrelated edit, which is the loss the scoped-limits and projects writers refuse.
 */
export function writeSubscriptions({ subscriptionsPath, mutate, expect = null, fs = nodeFs }) {
  if (subscriptionsPath === null || subscriptionsPath === undefined) return { invalid: SUBSCRIPTIONS_UNSET };
  let current = [];
  const existing = fileSnapshot(fs, subscriptionsPath);
  if (isUnreadable(existing)) return { invalid: `the subscriptions file ${subscriptionsPath} could not be read (${unreadableCode(existing)}), so its subscriptions cannot be kept; nothing was written` };
  if (existing !== null) {
    try {
      current = parseSubscriptions(existing, subscriptionsPath).subscriptions;
    } catch (error) {
      return { invalid: subscriptionsFileRefusal(existing, subscriptionsPath, error) };
    }
  }
  const next = mutate(current.map((s) => ({ ...s })));
  const text = `${JSON.stringify({ version: SUBSCRIPTIONS_VERSION, subscriptions: next }, null, 2)}\n`;
  try {
    parseSubscriptions(text, subscriptionsPath); // the loaders' own validator -- never write a file they would reject
  } catch (e) {
    return { invalid: e?.message ?? String(e) };
  }
  return replaceFile({ path: subscriptionsPath, text, inputs: [{ path: subscriptionsPath, text: existing }], expect, envName: "PI_SUBSCRIPTIONS_FILE", fs });
}

/**
 * Write `model-proposals.json` (issue #1361), a text its planner built and doctor's own parser judges again here, on `replaceFile`'s
 * terms. A file that is there and does not load is never written over: what it holds is not known.
 */
export function writeModelProposals({ path, text, expect = null, fs = nodeFs }) {
  if (typeof path !== "string" || path === "") return { invalid: "this console does not know its deployment folder; nothing was written" };
  const existing = fileSnapshot(fs, path);
  if (isUnreadable(existing)) return { invalid: `${path} could not be read (${unreadableCode(existing)}); nothing was written` };
  try {
    if (existing !== null) parseProposalConfig(existing);
    parseProposalConfig(text);
  } catch {
    return { invalid: `${path} does not load; nothing was written` };
  }
  return replaceFile({ path, text, inputs: [{ path, text: existing }], expect, envName: "the deployment folder", fs });
}

async function readWorkerCount(queue) {
  try {
    const list = await queue.getWorkers();
    return Array.isArray(list) && list.length > 0 ? list.length : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Read the resident job schedulers and compute per-entry `overdueMs`: BullMQ's no-overlap scheduler can silently
 * under-fire under load, so the admin surfaces `next` drift rather than let it look healthy (design.md:249). Returns an
 * array, or `{ unreachable }` on a connection error. An array read over a host registry read in part carries
 * `hostsReadInPart` (issue #1062). `readOnly` (issue #1036, default false) is `readQueueState`'s: queues built without
 * the meta write and a registry read that prunes nothing, for `dispatch_status`; `/dispatch triggers` keeps the default.
 */
export async function readSchedulers({
  url,
  makeQueueFn = makeQueue,
  parseConnectionFn = parseConnection,
  redisFn = makeRedisClient,
  timeoutMs = 2500,
  now = Date.now,
  readOnly = false,
} = {}) {
  const opened = [];
  try {
    // ACROSS EVERY QUEUE (issue #57). A named host installs its own schedulers on `pi-jobs@<name>`, so a
    // read of the shared queue alone would show ZERO schedulers while cron was running -- a panel that
    // contradicts a working deployment is worse than one that says nothing.
    const fleet = await readHosts({ url, redisFn, timeoutMs, ...(readOnly === true ? { prune: false } : {}) });
    const queues = fleetQueueNames(fleet.hosts).map((name) => makeQueueFn(parseConnectionFn(url, { failFast: true }), { name, ...(readOnly === true ? { metaWrite: false } : {}) }));
    opened.push(...queues);
    // The SHARED queue's failure is a real connection failure and must surface as `{ unreachable }`;
    // an additional HOST queue's is caught, because one unreadable host must degrade to its own rows
    // missing rather than to a panel that says the whole deployment is unreachable.
    // EVERY wait bounded (issue #599, phase 4's review): BullMQ's scheduler list rides a second connection of its own,
    // and against a Valkey that nothing answers it neither resolves nor rejects, so `/dispatch insights` (which reads
    // the schedulers for its topology) never finished. Past `timeoutMs` the shared queue reads as unreachable, a host
    // queue as empty, and the queues are closed under the same bound.
    const UNANSWERED = Symbol("unanswered");
    // The queue's own client is awaited FIRST: BullMQ builds the scheduler inside an async Promise executor that awaits
    // that client, so a client that fails there is an unhandled rejection no caller can catch; awaited here, it is this
    // read's own catchable failure, and the scheduler is never built.
    const bounded = (q) => withTimeout(Promise.resolve().then(async () => {
      await q.client;
      return q.getJobSchedulers(0, -1, true);
    }), timeoutMs, UNANSWERED);
    const [primary, ...rest] = queues;
    const first = await bounded(primary);
    if (first === UNANSWERED) return { unreachable: "timed out reading the job schedulers" };
    const others = await Promise.all(rest.map((q) => bounded(q).then((l) => (l === UNANSWERED ? [] : l), () => [])));
    const list = mapSchedulers([first, ...others].flat(), now());
    // Issue #1062: over a registry read in part, the queue of a host whose row did not answer was not read, so its
    // schedulers may be missing from the list; the list says so (`hostsReadInPart`, the registry's words) for a reader
    // that would otherwise read it as every scheduler there is.
    if (typeof fleet?.incomplete === "string" && fleet.incomplete !== "") list.hostsReadInPart = fleet.incomplete;
    return list;
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    await withTimeout(Promise.all(opened.map((q) => Promise.resolve().then(() => q.close()).catch(() => {}))), timeoutMs, null);
  }
}

/**
 * The longest scheduler id or name the snapshot carries (`mapSchedulers`): `SCHEDULER_ID_MAX`, the bound every reader
 * of a scheduler key in Valkey shares (bullmq-internals.mjs). At least the triggers loader's longest cron id
 * (`CRON_ID_MAX`), so every id the loader takes is one this read keeps and a scheduler the worker upserts is never read
 * as one with no id; and wider, so a scheduler an earlier release upserted for a longer id (every release before issue
 * #761 took any length) is still named, which is how an operator finds it to remove it.
 */
export const SCHEDULER_NAME_MAX = SCHEDULER_ID_MAX;

/**
 * A scheduler's id (`key`) or job name as the snapshot carries it: the triggers loader's cron id charset
 * (`[A-Za-z0-9._-]`, its `ID_CHARSET`) at most `SCHEDULER_NAME_MAX` characters (`SCHEDULER_ID_RE`), else null. BOUNDED
 * WHERE IT IS READ, because nothing writes a scheduler only through the worker: anything holding the Valkey's URL can
 * add one, and every surface prints the id in running text (the overview's Scheduled line, the Fleet's Schedules table,
 * the TUI, the status tool), so a planted 3,000-character id widened the overview to 23,512 px. Bounding each surface
 * instead would be one rule per printer, and the next printer would forget it. Null, never a cut: a cut id would name a
 * scheduler that does not exist, and could match a trigger that is not its own. A refused value keeps its entry (its
 * pattern, its next fire and its overdue time still say a schedule is there), and each surface draws it as it draws a
 * scheduler BullMQ answered without that field.
 */
const schedulerNameOf = (v) => (typeof v === "string" && SCHEDULER_ID_RE.test(v) ? v : null);

/**
 * Map raw BullMQ job-scheduler entries to the PII-free display shape, computing per-entry `overdueMs`
 * against `nowMs`. Pure, so the live dashboard can map the entries it reads off its own held queue
 * without re-opening a connection per tick. A non-array input maps to an empty list. `key` is the scheduler's id (the
 * cron trigger's `on.id`), `name` the job name it mints its runs with (the worker's is `local` for every one), each
 * through `schedulerNameOf`. The key is BullMQ's `key` alone (issue #737): an entry with none has no key, never its
 * name standing in, since every surface names and matches a scheduler by its key.
 */
export function mapSchedulers(list, nowMs) {
  return (Array.isArray(list) ? list : []).map((s) => {
    const next = typeof s?.next === "number" ? s.next : null;
    return {
      key: schedulerNameOf(s?.key),
      name: schedulerNameOf(s?.name),
      pattern: s?.pattern ?? null,
      every: s?.every ?? null,
      next,
      overdueMs: next !== null && next < nowMs ? nowMs - next : null,
    };
  });
}

/**
 * Read the reserved counts for all three spend windows, plus the daily token counter, with plain,
 * side-effect-free GETs of the worker's own `dayKey()` / `weekKey()` / `monthKey()` / `tokenDayKey()` --
 * NEVER an INCR/EXPIRE, so observing the budget cannot consume a slot or a token. Returns
 * `{ day, week, month, tokensToday }` (the caps live in the settings overlay, resolved by the
 * renderer). `makeRedisClient` has no failFast option and would otherwise buffer the GETs forever while
 * disconnected, so the read is bounded by a timeout that degrades to `{ unreachable }` -- and a junk URL
 * degrades SYNCHRONOUSLY through the same parse `readSchedulers` fails fast on, because burning the full
 * timeout on an unparseable URL is how a canned "not-a-url" test fixture turns into 2.5 wasted seconds
 * per invocation. The client is force-disconnected in `finally`.
 */
export async function readBudget({ url, redisFn = makeRedisClient, timeoutMs = 2500, now = new Date() } = {}) {
  let redis;
  try {
    parseConnection(url, { failFast: true }); // throws on junk before any client exists
    redis = redisFn(url);
    redis.on?.("error", () => {}); // Issue #846: a down Valkey is this call's answer; without a listener ioredis also prints a stack trace per reconnect attempt.
    const settled = Promise.all([redis.get(dayKey(now)), redis.get(weekKey(now)), redis.get(monthKey(now)), redis.get(tokenDayKey(now))]).then(
      ([day, week, month, tokens]) => ({ day: Number(day ?? 0), week: Number(week ?? 0), month: Number(month ?? 0), tokensToday: Number(tokens ?? 0) }),
      (err) => ({ unreachable: err?.message ?? String(err) }),
    );
    return await withTimeout(settled, timeoutMs, { unreachable: "timed out reaching the queue" });
  } catch (err) {
    return { unreachable: err?.message ?? String(err) };
  } finally {
    if (redis) {
      try {
        redis.disconnect();
      } catch {
        // already closed
      }
    }
  }
}

function withTimeout(promise, ms, fallback) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
    if (typeof timer?.unref === "function") timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * List the most recent run records: parse every `*.json`, drop unparseable or mid-read-deleted entries
 * (the boot reaper may unlink between scan and read), sort by `endedAt` descending with nulls last, and
 * cap the count to 1..50. A missing logs dir is a normal empty history `[]`; any other readdir error is
 * `{ unreachable }`.
 */
/**
 * `listRuns` for a fleet, ON A CLIENT THE CALLER OWNS: this host's files, merged with every other host's
 * mirrored records (issue #57, Gap 3). Never disconnects what it was handed.
 *
 * A SIBLING rather than a replacement, and `listRuns` stays byte-identical, because the local read is the
 * truth and the single-host path. On a shared `PI_LOGS_DIR` the local read is ALSO already the merged read,
 * and `mergeRuns(local, [])` is the identity function -- one reader, two sources, one of them empty. That
 * is why no second code path is needed for the shared-storage shape.
 *
 * `hosts` is computed from the RECORDS' own `host` field rather than from where each row came from, so the
 * host count is right on both shapes with no extra work.
 *
 * Degradation is a discriminated channel and never a silence: `"off"` (no index, which is what both a
 * single-host deployment and a fleet still below the version floor look like), `"ok"`, `"truncated"`, or
 * `"unreachable (...)"`. `"off"` and `"unreachable"` must not collapse -- a new panel meeting old workers
 * has to read "off", not "error".
 *
 * `prune` (default true) is handed to `readMirroredRuns`: false makes this read write nothing (the fleet reader's
 * `readOnly`, issue #641), at the cost of an expired id staying in the index until a pruning reader passes.
 */
export async function mergedRunsOn(redis, { logsDir, limit = 10, fs = nodeFs, timeoutMs = 2500, prune = true } = {}) {
  const local = listRuns({ logsDir, limit, fs });
  // A local read that FAILED is passed straight through. The mirror is a view of OTHER hosts' work; it
  // cannot stand in for this host's own history, and reporting a partial list as if it were whole is the
  // silent no-op this project refuses.
  if (!Array.isArray(local)) return { runs: [], hosts: [], mirror: "off", ...local };
  try {
    // Asked for MORE than the display cap, because the merge dedups and the two sources overlap on every
    // run this host both wrote and mirrored: cutting each source at the cap first would let a duplicate
    // pair squeeze a real run off the end.
    const { runs: fromMirror, degraded } = await readMirroredRuns(redis, { limit: Math.max(limit * 2, 50), timeoutMs, prune });
    const mirrored = Array.isArray(fromMirror) ? fromMirror.map(shownRecord) : fromMirror;
    const runs = mergeRuns(local, mirrored, { limit });
    return { runs, hosts: hostsIn(runs), mirror: degraded };
  } catch (err) {
    return { runs: local, hosts: hostsIn(local), mirror: `unreachable (${err?.message ?? "?"})` };
  }
}

/**
 * The one-shot wrapper: opens a client, reads, closes it.
 *
 * Split from the core deliberately, and it is not stylistic. The panel holds its clients for the life of
 * the overlay, so a reader that disconnected the client it was handed would tear down the whole dashboard's
 * Valkey connection on its first tick. `readBudget` makes the same split for the same reason; this one
 * improves on the `readHeldJobs` precedent, whose connection-first shape forced `dashboard.ts` to keep an
 * inline copy that a source-text parity test then had to police.
 */
export async function listRunsMerged({ logsDir, limit = 10, url, fs = nodeFs, redisFn = makeRedisClient, timeoutMs = 2500, prune = true } = {}) {
  let redis;
  try {
    redis = redisFn(url);
    redis.on?.("error", () => {}); // one clean line on a down Valkey, never ioredis stack traces
    // `prune` is `mergedRunsOn`'s: false for `dispatch_runs` (issue #1036), a read that leaves an expired id in the index.
    return await mergedRunsOn(redis, { logsDir, limit, fs, timeoutMs, prune });
  } catch (err) {
    const local = listRuns({ logsDir, limit, fs });
    const runs = Array.isArray(local) ? local : [];
    return { runs, hosts: hostsIn(runs), mirror: `unreachable (${err?.message ?? "?"})` };
  } finally {
    try {
      redis?.disconnect?.();
    } catch {
      // best-effort teardown
    }
  }
}

export function listRuns({ logsDir, limit = 10, fs = nodeFs }) {
  const cap = clampLimit(limit);
  let names;
  try {
    names = fs.readdirSync(logsDir);
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    return { unreachable: `logs dir unreadable (${err?.code ?? "read-error"})` };
  }

  const records = [];
  for (const name of names) {
    if (!name.endsWith(".json")) continue;
    const record = readJsonFile(join(logsDir, name), fs);
    if (record && typeof record === "object") records.push(shownRecord(record));
  }
  records.sort(byEndedAtDesc);
  return records.slice(0, cap);
}

// scanRunRecords' hard cap on how far back a fold may reach. The scan exists for the cost fold, and the
// one deployment that needs the cap most is the one that turned retention OFF (PI_LOG_RETENTION_DAYS=0,
// keep forever): without it, the scan's work grows without bound exactly where the reaper was disabled
// deliberately. 92 days ~= a quarter -- more than any spend view needs, small enough to stay a file walk.
const SCAN_WINDOW_MAX_DAYS = 92;

/**
 * Scan run records for the cost fold: every `*.json` whose `endedAt` (or `startedAt`, for a record that
 * never ended) falls at or after `sinceMs`. The `listRuns` sibling WITHOUT the 1..50 display clamp --
 * and, like `makeFindPreviousRun` (worker/src/run-history.mjs), explicitly NOT a query surface: a
 * bounded, filename-keyed, read-only walk over the flat sidecar files, upholding
 * DES-RUN-HISTORY-FLAT-FILES-NO-DB's no-database stance (the fold happens in memory at read time;
 * nothing here indexes, caches, or writes). `sinceMs` is clamped to at most SCAN_WINDOW_MAX_DAYS before
 * `nowMs`, so even a keep-forever deployment folds at most a quarter. Records come back in directory
 * order -- bucketing and sorting are the fold's business, not the scan's. A missing logs dir is a normal
 * empty history `[]`; any other readdir error is `{ unreachable }`; an unparseable or mid-read-deleted
 * entry (the boot reaper may unlink between scan and read) is skipped, exactly as in `listRuns`. A record a newer
 * pi-dispatch wrote comes back cut to its stable core (`shownRecord`, issue #761), as every read here hands one out, and
 * every fold leaves it out by its `v` (`readableRecords`) and says how many.
 */
export function scanRunRecords(opts) {
  return whole(runRecordsWalk(opts));
}

/** `scanRunRecords`, with the event loop given back between slices (issue #1328, `inSlices`): what a page's load asks for. */
export function scanRunRecordsInSlices(opts) {
  return inSlices(runRecordsWalk(opts));
}

function* runRecordsWalk({ logsDir, sinceMs, nowMs = Date.now(), fs = nodeFs }) {
  const oldestMs = nowMs - SCAN_WINDOW_MAX_DAYS * 24 * 60 * 60 * 1000;
  const cutoffMs = Math.max(Number.isFinite(sinceMs) ? sinceMs : oldestMs, oldestMs);
  let names;
  try {
    names = fs.readdirSync(logsDir);
  } catch (err) {
    if (err?.code === "ENOENT") return [];
    return { unreachable: `logs dir unreadable (${err?.code ?? "read-error"})` };
  }

  const records = [];
  for (const name of names) {
    yield;
    if (!name.endsWith(".json")) continue;
    const record = readJsonFile(join(logsDir, name), fs);
    if (!record || typeof record !== "object") continue;
    const at = Date.parse(record.endedAt ?? record.startedAt ?? "");
    if (!Number.isFinite(at) || at < cutoffMs) continue; // no usable timestamp, or outside the window
    records.push(shownRecord(record));
  }
  return records;
}

/**
 * A window of the FLEET's run records: this host's files (`scanRunRecords`) merged with the run mirror, the only place
 * another host's record can be read unless `PI_LOGS_DIR` is shared. For a question about a job that may have run
 * anywhere the scan alone is a wrong answer rather than a partial one: a package canary that ran on another host would
 * read as never tried, and Adopt would refuse a version a person watched finish (issue #796).
 *
 * Read-only and bounded like the fleet's own window. `{ records, partial }`, and it never rejects: a side that cannot
 * be read, or a mirror with more in the window than the bound, says `partial`, so a caller can say a run may be missing
 * rather than present what it has as the whole. A missing record fails toward another canary, never toward an Adopt.
 * `unread: true` beside `partial` (issue #1073) when a side could not be read, where a mirror cut at its bound is
 * partial alone: a cache keeps the first only `FAILED_READ_KEEP_MS`, since reading it again may answer whole.
 */
export async function scanFleetRunRecords({ redis = null, logsDir, sinceMs, nowMs = Date.now(), fs = nodeFs, limit = WIDE_RUNS, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
  const local = scanRunRecords({ logsDir, sinceMs, nowMs, fs });
  const { runs, degraded } = await readMirroredRuns(redis, { limit, sinceMs, prune: false, now: () => nowMs, timeoutMs });
  const unread = !Array.isArray(local) || degraded.startsWith("unreachable");
  return {
    records: mergeRuns(Array.isArray(local) ? local : [], runs.map(shownRecord), { limit: Infinity }),
    partial: unread || degraded === "truncated",
    ...(unread ? { unread: true } : {}),
  };
}

/**
 * The triggers of `sized` (`sizedTriggers`) that may run for `project`, `[{ index, flow, memMiB, cpuCenti, idle }]`: `flow` null for one
 * that runs a command, a dimension null where the trigger leaves it to the project, and `idle` for one that is off or spent, which starts
 * no job now and whose jobs still in line take its size.
 */
const sizedByOf = (sized, project) => sized.filter((t) => t.projects.includes(project)).map(({ index, entry, size, idle }) => ({
  index, flow: typeof entry.run.flow === "string" ? entry.run.flow : null,
  memMiB: size.memory === undefined ? null : parseMemory(size.memory), cpuCenti: size.cpus === undefined ? null : parseCpus(size.cpus), idle,
}));

/**
 * The size suggestions of the given projects (issue #596, phase 3, DES-SIZE-SUGGESTIONS), for the PROJECTS view, the
 * `dispatch_limit_edit` preview and the insights page: per project id, the worker's own `suggestSize` over this host's
 * run records, with the exact call that applies it (`suggestionCall`) and its evidence in words. The records are read
 * ONCE for every project, by the worker's own bounded reader (`readSizingRecords`: an mtime prefilter, a 256 KiB cap
 * per file, the newest 50 measured runs per project), the one doctor uses. `limits` are the parsed scoped-limits rows
 * (a project's size and its row index come from them), `env` the deployment's settings (`PI_JOB_MEMORY`, `PI_JOB_CPUS`).
 *
 * `hostBudgets` are the live hosts' published budgets (`hostBudgetsOf`), and each project's raise is capped over them,
 * every host judged on its OWN pair (`suggestSize`'s `hosts`), each budget at the project's `hostShare` of it where its
 * row has one; a call is offered exactly when admission would accept the suggested pair (`sizeRefusal`, the rule doctor
 * uses: withheld only when every live host that published an integer budget refuses it, `refusal` then says how);
 * `hostBudgets` is null when no budget was read here (the edit preview), so a raise offers no call. Returns `{ projects: { [id]: suggestion }, skipped }`, or `{ unreachable }` when the logs
 * directory is unreadable. With `withSeries`, each also carries `series`, the same runs' peaks oldest first
 * (`peakSeries`), for the insights chart. A project whose size the worker would refuse is left out. Nothing here
 * applies anything.
 *
 * With `triggersPath` (issue #1610) each project's suggestion also carries `flows`, one per flow a trigger runs for it, with that
 * flow's own call, refusal and words, and a flow whose trigger sets a size leaves the project's verdict and its series. A file that
 * does not load gives none, and `flowsUnread: true`: the project's verdict is then over all of its runs, as doctor's is. `sizedBy` is every
 * trigger that sets a size and may run for the project, a command's and one that is off among them, which are in no flow (`sizedByOf`).
 */
export function readSizeSuggestions({ logsDir, projectIds = [], limits = [], env = {}, hostBudgets = null, nowMs, withSeries = false, triggersPath = null, projects: projectList = [], fs = nodeFs }) {
  const read = readSizingRecords(logsDir, { nowMs, fs });
  if (read.unreachable) return { unreachable: read.unreachable };
  const records = read.records;
  const projects = {};
  let entries = null;
  if (triggersPath) readTriggersWithInstructions({ triggersPath, fs, onEntries: (list) => { entries = list; } });
  const flowsUnread = Boolean(triggersPath) && entries === null && readTriggers({ triggersPath, fs })?.missing !== true;
  const sized = sizedTriggers(entries ?? [], projectList);
  // THE ONE RULE doctor uses too (`sizeRefusal`): the call is withheld exactly when every live host that published an
  // integer budget would refuse the suggested pair for ever; with no such host, admission refuses nothing, so it is offered.
  const worded = (s, share) => {
    const suggested = Boolean(s.memory.suggested || s.cpu.suggested);
    const refusal = suggested ? sizeRefusal({ memMiB: s.memory.suggested ?? s.memory.current, cpuCenti: s.cpu.suggested ?? s.cpu.current }, hostBudgets, share) : null;
    return { ...s, call: refusal === null ? suggestionCall(s, limits) : null, refusal, words: { ...suggestionEvidence(s), refusal: refusalWords(refusal, s, share), ...(s.flow === undefined ? {} : { byHand: refusal === null ? flowCallWords(s) : "" }) } };
  };
  for (const id of projectIds) {
    let current;
    try {
      current = resolveJobSize({ project: id, limits, env });
    } catch {
      continue;
    }
    // the project's hostShare caps each host's budget at its share (a job above it is refused there), as doctor's does
    const share = projectBudgetRow(limits, id).hostShare;
    const flows = projectFlows(entries ?? [], projectList, id);
    const { flows: perFlow, ...s } = suggestSize({ project: id, records, current, hosts: Array.isArray(hostBudgets) ? hostBudgets : null, hostShare: share, flows, now: nowMs });
    projects[id] = { ...worded(s, share), flows: (perFlow ?? []).map((f) => worded(f, share)), sizedBy: sizedByOf(sized, id), ...(flowsUnread ? { flowsUnread: true } : {}), ...(withSeries ? { series: peakSeries({ project: id, records, flows, now: nowMs }) } : {}) };
  }
  // Issue #761: how many records of the window a newer pi-dispatch wrote, which the worker's reader left out, when any.
  return { projects, skipped: read.skipped, ...(read.newerSkipped > 0 ? { newerSkipped: read.newerSkipped } : {}) };
}

/**
 * The live hosts' budgets, each host's own pair (`{ memMiB, cpuCenti }`, an integer, Infinity for off, or null), from
 * registry rows (`readLiveHosts`). Kept per host: a suggestion is judged against each host's pair (`fleetCap`), never
 * against the largest per dimension across hosts, which is a pair no host has.
 */
export function hostBudgetsOf(hosts) {
  return (Array.isArray(hosts) ? hosts : []).map((h) => publishedBudget(h));
}

/**
 * Read one run record by (raw) job id via its sanitized filename, or `null` when absent/unreadable. A record a newer
 * pi-dispatch wrote is its stable core alone (`shownRecord`, issue #761).
 */
export function readRun({ logsDir, jobId, fs = nodeFs }) {
  return shownRecord(readJsonFile(join(logsDir, `${sanitizeJobId(jobId)}.json`), fs));
}

/**
 * Read the tail of a job's raw `.log`. Returns `{ lines }`, `{ missing: true }` when capture is off or the
 * file is absent, or `{ missing: true, elsewhere: <host> }` when the run happened on another machine.
 * An ENOENT is the normal "no captured log" case and never throws. The caller shows these lines ONLY in the
 * overlay viewer; they are never rendered into or sent to model context.
 *
 * THE RAW LOG DOES NOT TRAVEL; THE POINTER DOES (issue #57, Gap 3). It is the one artifact here holding
 * issue text, comment text and tool output, so it stays on the machine that wrote it. But a foreign run
 * falling into a bare `{missing: true}` is a lie by omission -- it renders as "no captured log" while the
 * bytes sit on the other host. The fix needs no new I/O and no change to this read: the answer is on the
 * RECORD, which the caller already holds, so `host` is passed in rather than looked up.
 */
export function readLogTail({ logsDir, jobId, lines = 200, fs = nodeFs, host = null, self = null }) {
  let text;
  try {
    text = fs.readFileSync(join(logsDir, `${sanitizeJobId(jobId)}.log`), "utf8");
  } catch {
    const foreign = typeof host === "string" && host !== "" && typeof self === "string" && self !== "" && host !== self;
    return foreign ? { missing: true, elsewhere: host } : { missing: true };
  }
  // The runner newline-DELIMITS its events (issue #224): each line is written `\n{...}\n`, so the raw
  // .log carries a blank line before every runner event plus the trailing-newline segment. Drop every
  // empty segment, not just the last, so the delimiters do not consume slots in the overlay viewport.
  const all = text.split("\n").filter((line) => line !== "");
  const cap = clampLines(lines);
  return { lines: all.slice(Math.max(0, all.length - cap)) };
}

/**
 * A settings view (`readSettingsView`) without the operator-only overlay keys (`OPERATOR_ONLY_KEYS`: `secretProfiles`,
 * `secretBundles`), for what a MODEL-CALLABLE tool returns (issue #704 review). They map names to resolver paths the
 * worker executes; no tool can set them, and a model needs none of them to reason about a setting.
 */
export function withoutOperatorOnly(view) {
  if (!view?.overlay || typeof view.overlay !== "object") return view;
  const overlay = Object.fromEntries(Object.entries(view.overlay).filter(([k]) => !OPERATOR_ONLY_KEYS.includes(k)));
  return { ...view, overlay };
}

/**
 * Read the settings overlay via the worker's own validator. Returns `{ path, overlay }` or `{ path, invalid }`, plus
 * `newer: true` on an invalid read of a file written by a newer pi-dispatch (issue #761), so a writer's refusal can name
 * the upgrade rather than ask for a fix.
 */
export function readSettingsView({ settingsFile, fs = nodeFs }) {
  const result = readOverlay(settingsFile, { fs });
  if (result.invalid) return { path: settingsFile, invalid: result.invalid, ...(result.newer === true ? { newer: true } : {}) };
  return { path: settingsFile, overlay: result.overlay };
}

/**
 * Read the unified committed `triggers.json` for display (OQ-008). Unlike the worker/receiver fail-loud
 * `parseTriggers` (boot semantics), a viewer degrades: an absent file is `{ missing: true }`, one that is there and
 * cannot be read is `{ unreadable: <code> }` (`readProjects`' shape), JSON or
 * shape errors are `{ invalid }`, and each entry normalizes into `{ triggers: [ { type, ... } ] }`
 * discriminated on `on.type` (cron | label | comment | pull_request | issue). Missing selectors default to `[]`
 * and non-string members are dropped; an entry that is not a usable `{ on, run }` object is skipped, not
 * fatal.
 *
 * Custom: fail-soft display normalizer, not the shared fail-loud `parseTriggers`; a viewer degrades and
 * shows what it can rather than throwing on one bad entry. Those same bytes are also asked of `parseTriggers`, so what is
 * shown can say the loaders refuse it (`doesNotLoad`): a key only then, and never its message, which names this host's path.
 * REJECTED: `invalid` for such a file, which draws no rows, so a person could not reach the row that needs fixing.
 */
export function readTriggers({ triggersPath, projects = null, fs = nodeFs }) {
  // Only ENOENT is missing. A file that could not be read has rows nobody can see: read as absent, a page said the file does
  // not exist, an edit said "no trigger at row 3 (have 0)" with 13 in the file, and a bundle's removal said no project's jobs
  // depend on it, each of them a statement about a file nobody read.
  const text = typeof triggersPath === "string" && triggersPath !== "" ? fileSnapshot(fs, triggersPath) : null;
  if (text === null) return { missing: true };
  if (isUnreadable(text)) return { unreadable: unreadableCode(text) };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { invalid: "triggers file is not valid JSON" };
  }
  // A file written by a newer pi-dispatch (issue #761) is `{ invalid, newer: true }`, as `readScopedLimits` reads a newer
  // file: its entries may use fields this build cannot read, so a view of them would show triggers that run otherwise.
  // Judged by the loader's own rule on the raw `version`; the message names the versions, never the path.
  const version = triggersFileVersionProblem(parsed);
  if (version?.newer === true) {
    // In the loader's order: a duplicate key is refused BEFORE the version is read. `JSON.parse` keeps the last value,
    // so `{"version": 1, "version": 2}` reads as newer here while every loader calls the file broken, and "upgrade"
    // would send the operator to a release that refuses it too. `triggersFileNewer` judges the TEXT, so it is false
    // for exactly that case (the text parses, and its version alone reads newer). Only a file that reads newer pays
    // for the scan; any other keeps this view's lenient reading.
    if (!triggersFileNewer(text)) return { invalid: "triggers file has a duplicate key, so it is broken, not newer: JSON keeps the last value, so the file that was reviewed and the file that runs are not the same file" };
    return { invalid: version.message, newer: true };
  }
  const entries = parsed?.triggers;
  if (!Array.isArray(entries)) {
    return { invalid: 'triggers file must have a "triggers" array' };
  }
  const triggers = [];
  // Issue #1683: an automation that names a shared pool shows that pool's models, the version its project has where the file says the
  // project, with the name beside them.
  const pools = poolsIn(parsed);
  entries.forEach((entry, index) => {
    const display = withPool(normalizeTriggerForDisplay(entry), entry?.run, pools, projects);
    // The RAW array position rides every display record (issue #54). It is the identity the receiver's
    // matched.index and the record's persisted triggerIndex both count -- cron entries AND unusable
    // entries included -- so it must be the file's position, not this filtered array's: a dropped entry
    // above row i would otherwise shift every attribution below it onto the wrong trigger.
    if (display) triggers.push({ ...display, index });
  });
  // `count` is the RAW entries length, for the same reason `index` is raw: the attribution range
  // guard must accept an index that points at an unusable-but-present row (triggers.length would
  // reject it and miscount the run as stale).
  // The project secret bundles (issue #704), read as leniently as the entries: a key only when the file has the block,
  // so every other read is key-identical to before. Never a bundle's `ref` (`normalizeSecretBundlesForDisplay`).
  const bundles = normalizeSecretBundlesForDisplay(parsed?.secretBundles);
  // Issue #1683: the shared pools by name, for a review's line on a page that asks nothing else of them.
  const sharedPools = Object.entries(pools).flatMap(([scope, named]) => Object.entries(named).map(([name, pool]) => ({ name, scope, candidates: [...pool.candidates], ...(pool.weights === undefined ? {} : { weights: { ...pool.weights } }), ...(pool.agents === undefined ? {} : { agents: structuredClone(pool.agents) }) })));
  // Issue #1778: the groups of logins by name; one that is wrong leaves none to go by, and that is not the same as a file without groups.
  let loginGroups = {}, loginGroupsUnread = false;
  try { loginGroups = validateLoginGroups(parsed?.loginGroups); } catch { loginGroupsUnread = true; }
  return { triggers, count: entries.length, ...(sharedPools.length > 0 && { sharedPools }), ...(Object.keys(loginGroups).length > 0 && { loginGroups }), ...(loginGroupsUnread && { loginGroupsUnread }), ...(bundles !== null && { secretBundles: bundles }), ...(loaderRefuses(text, triggersPath) && { doesNotLoad: true }) };
}

/** Whether the loaders' own parser refuses these bytes. Pure: `parseTriggers` reads no file and no network, so asking it of text already read is no new read. */
export function loaderRefuses(text, path) {
  return loaderTriggers(text, path) === null;
}

/**
 * The entries as the loaders' own parser hands them on, by file position, or null where it refuses these bytes: what doctor reads
 * of the same file (issue #869, `flowBasisOf`). Pure, `loaderRefuses`' read.
 */
export function loaderTriggers(text, path) {
  try {
    return parseTriggers(text, path);
  } catch {
    return null;
  }
}

/** File locations for either role: only the final folder, with the account's home replaced before projection. */
export function configLocationsOf({ paths = {}, deploymentDir = null, home = homedir() } = {}) {
  const absolute = (p) => typeof p === "string" && p !== "" ? resolvePath(deploymentDir ?? ".", p) : null;
  const describe = (p) => {
    const full = absolute(p);
    if (full === null) return null;
    const parts = full.replace(/\\/g, "/").split("/").filter(Boolean);
    const normalizedHome = resolvePath(home).replace(/\\/g, "/");
    if (full.replace(/\\/g, "/") === `${normalizedHome}/.pi-dispatch/settings.json`) return "~/.pi-dispatch/settings.json";
    if (parts.slice(0, -1).join("/") === normalizedHome.replace(/^\//, "")) return `~/${parts.at(-1)}`;
    return `.../${parts.slice(-2).join("/")}`;
  };
  const settings = absolute(paths.settingsFile);
  const deployment = deploymentDir === null ? null : resolvePath(deploymentDir);
  return {
    settings: describe(paths.settingsFile), triggers: describe(paths.triggersPath),
    settingsOutsideDeployment: settings === null || deployment === null ? null : settings !== deployment && !settings.startsWith(`${deployment}${sep}`),
  };
}

/**
 * What this deployment's `.env` says of the models a job runs on that names none (issue #1605), and of what any run may cost (issue #1778), by the service's own rule for its keys: null
 * where the file or a line that says one could not be read, which is no answer, and never the worker's default.
 */
export function readModelsEnv({ env = {}, deploymentDir, platform = process.platform, uid = process.geteuid?.(), fs = nodeFs }) {
  const read = deploymentServiceEnv({ env, dir: deploymentDir, keys: ["PI_PROVIDER", "PI_MODEL", "PI_ALLOWED_MODELS", "PI_MAX_COST_USD"], platform, fs, uid });
  return read.unreadable || read.untrusted || read.hazardSkipped.length > 0 || read.unread.length > 0 ? null : read.env;
}

/** What `noLimitFacts` and the turns of a run read from the service's environment. */
const LIMIT_ENV_KEYS = Object.freeze(["PI_MAX_TURNS", "PI_MAX_COST_USD", "PI_JOB_IDLE_MINUTES", "PI_JOB_STALL_MINUTES", "PI_JOB_MAX_MINUTES", "PI_DAILY_CAP", "PI_DAILY_TOKEN_CAP", "PI_DAILY_COST_USD"]);
/** Editor hints are advisory reads, never authorization, and carry no secret values or prompt text. */
export function readTriggerEditor({ paths, env = {}, folder = null, deploymentDir = null, platform = process.platform, uid = process.geteuid?.(), fs = nodeFs, folderSkillsFn = readFolderSkills, overlaySkillsFn = readOverlaySkills, stagedSkillsFn = readStagedSkillsList } = {}) {
  const settings = readSettingsView({ settingsFile: paths.settingsFile, fs });
  const overlay = settings.overlay ?? {};
  // These are display facts only. In particular, this never resolves PI_BACKENDS or paid-start grants from .env.
  // Credentials are read only to decide endpoint presence and are projected to forge names before leaving here.
  const metadata = deploymentDir === null ? null : deploymentServiceEnv({ env, dir: deploymentDir, keys: ["WEBHOOK_SECRET", "GITHUB_INGEST", "GITHUB_AUTH_SOURCE", "GITLAB_WEBHOOK_SECRET", "FORGEJO_WEBHOOK_SECRET", "AZURE_WEBHOOK_SECRET", "PI_MODEL", "PI_PROVIDER", "PI_MAX_TURNS", "PI_RUN_PROGRESS", "PI_JOB_IMAGE", "PI_ALLOWED_MODELS", "PI_MAX_COST_USD", "PI_JOB_IDLE_MINUTES", "PI_JOB_STALL_MINUTES", "PI_JOB_MAX_MINUTES", "PI_DAILY_CAP", "PI_DAILY_TOKEN_CAP", "PI_DAILY_COST_USD"], platform, fs, uid });
  const hints = metadata?.env ?? env;
  // Issue #1710: the limits every run has here, whoever starts it. Left out where the settings or the .env were not read whole: a page then says
  // they are not known, and never that there is none. So too where this shell and the file set one of them differently: the service runs the file's.
  const envWhole = metadata === null || !(metadata.unreadable || metadata.untrusted || metadata.hazardSkipped.length > 0 || metadata.unread.length > 0 || metadata.disagreements.some(({ key }) => LIMIT_ENV_KEYS.includes(key)));
  // A PI_MAX_TURNS that is no number keeps the worker from starting, so 30 is not what a run gets.
  let turnsSaid = overlay.maxTurns !== undefined;
  if (!turnsSaid) try { maxTurnsFrom(hints); turnsSaid = true; } catch { /* Said as not known. */ }
  const limits = envWhole && turnsSaid && !settings.invalid && !settings.unreadable ? noLimitFacts(hints, overlay) : undefined;
  let backends = [];
  let venueProblem = null;
  try { backends = parseBackendList(env.PI_BACKENDS).map((name) => ({ name, serves: servesOf(name) })); } catch { venueProblem = "The deployment's blessed venues do not load."; }
  const has = (k) => typeof hints[k] === "string" && hints[k].trim() !== "";
  // Issue #879: GitHub is offered where a GitHub trigger written now would reach a job, by webhook or by the poller
  // (`githubTriggerTransports`, the worker's rule, held to the receiver's loaders by a test). Before, only a webhook
  // secret counted, so a deployment that polls GitHub could not add a GitHub trigger here. A GITHUB_INGEST every
  // receiver command refuses offers nothing, and says so.
  let githubTransports = [];
  let ingestProblem = null;
  try { githubTransports = githubTriggerTransports(hints); } catch { ingestProblem = "GITHUB_INGEST in the deployment's .env is not webhook, poll or both, so no GitHub trigger can fire until it is corrected."; }
  const forges = [
    ...(githubTransports.length > 0 ? ["github"] : []),
    ...(has("GITLAB_WEBHOOK_SECRET") ? ["gitlab"] : []),
    ...(has("FORGEJO_WEBHOOK_SECRET") ? ["forgejo"] : []),
    ...(has("AZURE_WEBHOOK_SECRET") ? ["azure"] : []),
  ];
  // Existing cron repositories are the only repository trees the admin knows locally. Forge repositories are not
  // cloned for a suggestion. Bound these advisory git reads, and disclose a cut alongside an unread tier.
  const triggersRead = readTriggers({ triggersPath: paths.triggersPath, fs });
  const configured = triggersRead.triggers ?? [];
  // Issue #879: a GitHub trigger that would reach jobs by webhook, added where `serve` does not serve GitHub now (no
  // GitHub rule yet, nor GITHUB_AUTH_SOURCE or GITHUB_INGEST saying so), is served only after the receiver restarts:
  // the receiver arms GitHub when it starts, and a reload cannot (receiver/src/config.mjs, reloadTriggers). The question
  // is the receiver's own (`githubServedByServe`), asked of this file and this .env. Asked only of a file that was read:
  // an unread file cannot say whether the deployment has a GitHub rule.
  let githubRestart = false;
  if (githubTransports.includes("webhook") && Array.isArray(triggersRead.triggers)) {
    const githubRules = configured.some((t) => t.forge === "github" && !OWN_START_TYPES.includes(t.type) && t.type !== "watch" && !t.disarmed);
    try { githubRestart = !githubServedByServe(hints, githubRules); } catch { /* A refused GITHUB_INGEST offers no GitHub at all. */ }
  }
  const folders = [...new Set([folder, ...configured.filter((t) => t.type === "cron" || t.runKind === "local").map((t) => t.folder)].filter((f) => typeof f === "string" && f !== ""))];
  const within = readingTime();
  const time = gitPageTime();
  const repositories = folders.slice(0, 16).map((folder) => folderSkillsFn({ folder, within, time }));
  const tiers = [
    // The folders come from the file: one that could not be read leaves folders nobody listed, so the tier is not whole.
    { tier: "repository", skills: repositories.flatMap((r) => r.skills ?? []), unreachable: repositories.some((r) => r.unreachable) || folders.length === 0 || triggersRead.unreadable !== undefined, truncated: folders.length > 16 || repositories.some((r) => r.truncated) },
    { tier: "overlay", ...overlaySkillsFn({ globalPiDir: paths.globalPiDir, fs }) },
    { tier: "packages", ...stagedSkillsFn({ globalPiDir: paths.globalPiDir, fs }) },
  ];
  let provider = null;
  let model = null;
  let image = null;
  let models = null;
  try { provider = overlay.provider ?? providerFrom(hints); model = overlay.model ?? modelFrom(hints); image = jobImageFrom(hints); models = allowedModelsFrom(hints); } catch {}
  return {
    // What any run may cost by the deployment's own limit, null for none; left out where it was not read, as `limits` is.
    ...(limits === undefined ? {} : { capUsd: overlay.maxCostUsd ?? (hints.PI_MAX_COST_USD || null) }),
    defaults: { flow: "required by the trigger", kind: "selected by the trigger kind", folder: "required for cron", task: "required for cron", repository: "forge routing", backend: backends[0]?.name ?? null, provider, model, image, models: models ?? "unrestricted", maxCostUsd: overlay.maxCostUsd ?? hints.PI_MAX_COST_USD ?? "no per-job dollar cap", packages: true, github: false, replicas: 1, resume: false, awaitInput: false, secrets: "none", secretFiles: "none", secretsProfile: "none", secretBundle: "project default", waitFor: "none", skillsDir: "none", instructions: "none", mayMerge: false, privateEndpoints: "none", locks: "none", command: "none", portfolio: false, fallbackModels: "none", auxiliaryModels: "none", modelSelection: "fixed or ordered fallback", excludeTools: "none", excludeExtensions: "none", excludeExtensionTools: "none", mcp: "none unless named by the trigger", memory: "its project's", cpus: "its project's", gates: "none", gateTimeout: "no trigger expiry override", gateBudgetRaiseUsd: "none", maxTurns: overlay.maxTurns ?? (isNoLimit(hints.PI_MAX_TURNS?.trim?.()) ? NO_LIMIT : parseNonNegInt(hints.PI_MAX_TURNS, DEFAULT_MAX_TURNS)), progress: false, statusComment: false, recover: false, steer: false,
      // Issue #888: the deployment's job limits, as its service env says them (the worker's own defaults when unset).
      idleTimeoutMinutes: parseNonNegInt(hints.PI_JOB_IDLE_MINUTES, JOB_IDLE_MINUTES_DEFAULT), stallTimeoutMinutes: parseNonNegInt(hints.PI_JOB_STALL_MINUTES, JOB_STALL_MINUTES_DEFAULT), maxMinutes: hints.PI_JOB_MAX_MINUTES ? parseNonNegInt(hints.PI_JOB_MAX_MINUTES, null) : "none" },
    ...(limits === undefined ? {} : { limits }),
    ...readTriggerEgress({ deploymentDir, env, fs }),
    backends, venueProblem, forges, githubRestart, settingsProblem: settings.invalid ?? null, progressAvailable: hints.PI_RUN_PROGRESS !== "0", forgeProblem: metadata && (metadata.unreadable || metadata.untrusted || metadata.hazardSkipped.length || metadata.unread.length) ? "The deployment metadata could not be read completely; configured webhook endpoints may be missing." : ingestProblem,
    flows: tiers.flatMap((t) => (t.skills ?? []).filter((s) => !s.isSub).map((s) => ({ name: s.name, tier: t.tier }))),
    flowProblems: tiers.filter((t) => t.unreachable || t.truncated).map((t) => ({ tier: t.tier, unavailable: Boolean(t.unreachable), truncated: Boolean(t.truncated) })),
  };
}

/**
 * The deployment's allowed-model list as the worker's pickup reads it (issue #1078): `config.allowedModels`, the list in
 * PI_ALLOWED_MODELS or null where it is unset, by the worker's own parse (`allowedModelsFrom`), from the deployment's
 * `.env` through `readHostEnv` (the console's reader of that file by the service's own rule: `{ env, unread, hazardLine }`,
 * throwing for a file it cannot read or trust). The console's shell is not the service's, so it is never asked. Undefined
 * where the list cannot be said: the file was not read, a line for the key (or one a sourcing shell runs) reads
 * differently to the service's loader, or the value is one the worker refuses to start on.
 */
export function workerAllowedModelsOf(readHostEnv) {
  try {
    const read = readHostEnv(["PI_ALLOWED_MODELS"]);
    if (read?.hazardLine || (read?.unread?.length ?? 0) > 0) return undefined;
    return allowedModelsFrom(read?.env ?? {});
  } catch {
    return undefined;
  }
}

/** How many jobs in line an edit preview judges (`readTriggerSkew`, `readModelRoleSkew`): past it the read is a floor. */
const SKEW_JOBS_MAX = 200;

/**
 * Read at most 200 in-line jobs through the worker's exact checks, the ones at pickup that read the triggers file, in the
 * worker's order (`makePickupFileGates`, issues #1140 and #1141): the random pool's (issue #1078,
 * `model-selection-policy-changed`), the question check's (issue #917, `question-policy-changed` for a continuation whose
 * asker the file changed), the approval check's (`approval-policy-changed`), the one-shot's (`once-already-spent`), the
 * merge permission's (`merge-policy-changed`), the private endpoints' (`private-endpoint-withdrawn`) and the skew
 * checker. Only ids, the missing field and a check's reason leave this function; job data can contain forge text. A short
 * queue read is a floor, never evidence that no other job is refused.
 *
 * `allowedModels` is the deployment's list as the worker's pickup reads it (`config.allowedModels`: the list, or null
 * where PI_ALLOWED_MODELS is unset), the pool's ceiling where the trigger has no `run.models`; undefined where it could
 * not be read (`workerAllowedModelsOf`). A job that carries a pool is then not judged at all, and the read is incomplete:
 * guessing the list could name a job the worker runs, or run one it refuses. `questionStore` and `approvalStore` are the
 * question and approval stores (`makeQuestionStore`, `makeApprovalStore`) over the reader's client, read and never
 * written: without one a job its check reads is not judged, and the read is incomplete.
 */
export async function readTriggerSkew({ index, waiting, triggersPath, lookupJob, allowedModels, questionStore = null, approvalStore = null, fs = nodeFs, timeoutMs = 2500, byEntry = false } = {}) {
  if (!Array.isArray(waiting?.rows) || typeof lookupJob !== "function") return { rows: [], incomplete: true };
  let entries;
  try {
    entries = JSON.parse(fs.readFileSync(triggersPath, "utf8"))?.triggers;
    if (!Array.isArray(entries)) return { rows: [], incomplete: true };
  } catch { return { rows: [], incomplete: true }; }
  // A schedule's jobs carry its id and no matched index (`localRunData` beside `trigger: { id }` in the worker's
  // schedules), which is how the pool check finds their entry; the skew check answers `ok` for every one of them.
  const cronId = OWN_START_TYPES.includes(entries[index]?.on?.type) && typeof entries[index].on.id === "string" ? entries[index].on.id : null;
  let written = null;
  if (byEntry) try { written = queuedByEntries(fs.readFileSync(triggersPath, "utf8"), triggersPath); } catch { return { rows: [], incomplete: true }; }
  const judge = makePickupFileGates({ triggersPath, fs, allowedModels, parseTriggers, questionStore, approvalStore });
  // One end for the whole read, a job's lookup and its judging alike (a question job's are Valkey reads), so the read ends
  // inside the caller's time and says for itself that it was incomplete.
  const endsAt = Date.now() + timeoutMs;
  // A floor too where the set of queues behind the rows may be short (`queuesShort`, issue #1037: the registry was
  // not read, or the look for queues was not whole): a job of this trigger may wait in a queue nobody asked. A list
  // that was not read (`listsUnread`) makes the read `truncated` itself.
  let incomplete = Boolean(waiting.truncated || waiting.queuesCut || waiting.queuesShort || waiting.unreachable || waiting.rows.length > SKEW_JOBS_MAX);
  const rows = [];
  const queued = [];
  await Promise.all(waiting.rows.slice(0, SKEW_JOBS_MAX).map(async (row) => {
    try {
      const job = await withTimeout(Promise.resolve(lookupJob(row.queue, row.jobId)), timeoutMs, null);
      if (!job?.data) { incomplete = true; return; }
      // A CLI job and an outbox child carry neither a matched index nor a schedule's id, so they are no trigger's: the pool
      // check answers `ok` for them too. So is a console answer, which names its question and no trigger. A reply to an
      // approval request this trigger parked is this trigger's as well (issue #1141, `isTriggersJob`): its comment rule
      // queued it, and the worker checks it against this trigger, so its request is read, inside the same end.
      // A delete's read (`byEntry`, issue #1359 row 4) finds the entry's jobs by what queued them, wherever their row
      // number now points (`entrysJob`); every other read by the row, as the worker's pickup does.
      const ours = await withTimeout(byEntry ? entrysJob(job.data, { entries, written, index, cronId, approvalStore }) : isTriggersJob(job.data, { index, cronId, approvalStore: approvalStore ? { read: approvalStore.read } : null }), Math.max(0, endsAt - Date.now()), null);
      if (ours === null) { incomplete = true; return; }
      if (!ours) return;
      // Issue #1359 row 4: whether the entry at this row is still the one that queued the job, by the worker's own identity
      // rules (`isCronTriggerOf`, `isForgeTriggerOf`): a row a delete moved holds another entry, and its index alone matched
      // a job of the entry that stood there before, as it matches one queued by this entry before an edit. Judged only for a
      // job this row matched itself: a reply to an approval this entry parked is its own through the request. Marked only
      // where it is not (`own: false`), never with the job's data.
      const matched = job.data?.trigger?.matched;
      const alike = Array.isArray(ours?.alike);
      const own = byEntry ? ours === "own" : matched === undefined ? cronId === null || isCronTriggerOf(entries[index], job.data) : matched?.index !== index || isForgeTriggerOf(entries, entries[index], job.data);
      queued.push({ ...Object.fromEntries(["jobId", "queue", "state", "bucket", "why", "dueAt", "queuedAt", "project", "host", "holder"].filter((k) => Object.hasOwn(row, k)).map((k) => [k, row[k]])), ...(own ? {} : { own: false }), ...(alike ? { owners: ours.alike, alike: true } : {}), ...(ours === "orphan" ? { orphan: true } : {}) });
      // A job no entry matches is named, never judged: no change to this entry's row could refuse it.
      if (ours === "orphan") return;
      // The worker's gates in its order: a job two of them refuse is named once, by the earlier. One a gate settles (an
      // answer the question check binds) ends there and is no row; one a gate cannot answer for (a read that failed, a file
      // or record a newer release wrote) is retried or held there: the read is incomplete, and the job is not named. The
      // queue job's id and its queue timestamp are what the worker passes: the id lets a one-shot's own retry keep its
      // authority and names a continuation, and the timestamp bounds which questions a forge comment can answer.
      const said = await withTimeout(judge(job.data, { queueJobId: row.jobId, queuedAt: Number.isSafeInteger(job.timestamp) ? job.timestamp : undefined }), Math.max(0, endsAt - Date.now()), { unknown: true });
      if (said?.unknown || said?.newer) { incomplete = true; return; }
      if (typeof said?.refused !== "string") return;
      if (said.gate === "skew") rows.push({ jobId: row.jobId, queue: row.queue, ...(said.field ? { field: said.field } : {}), ...(said.conditions ? { conditions: said.conditions } : {}) });
      else rows.push({ jobId: row.jobId, queue: row.queue, reason: said.refused });
    } catch { incomplete = true; }
  }));
  rows.sort((a, b) => a.jobId.localeCompare(b.jobId));
  queued.sort((a, b) => a.jobId.localeCompare(b.jobId));
  return { rows, queued, incomplete };
}

/**
 * Whether a job in line is the entry at `index`'s, by what queued it (a delete's read, issue #1359 row 4): `"own"`; `{ alike }`
 * for one this entry and another in the file both match, the rows of all that do, which may be either's (two entries alike, or one moved by hand);
 * and since issue #1542 what the job itself says queued it decides first (`queuedByRows`), over the loader's entries `written`;
 * `"other"` for one this row's number matched that another entry queued (one that stood here before a row above it was
 * deleted, or this entry before an edit); `"orphan"` for a forge job no entry in the file matches (its entry deleted, or
 * edited since it was queued), which every delete names, since nothing else will; false for another entry's; null where a
 * record it needs could not be read. A row's
 * number moves when a row above it is deleted, so the entries that match a job are looked for in the whole file, by the
 * worker's identity rules (`forgeTriggerMismatch`), a comment entry owning a comment job by its type and phrase whatever flow
 * the comment chose (a flow another rule routed may be gone). A schedule's job is found by its id (`isCronTriggerOf`), and a
 * reply to an approval by the job its request resumes.
 */
async function entrysJob(data, { entries, written, index, cronId, approvalStore }) {
  const entry = entries[index] ?? null;
  const owns = (e, d) => {
    const why = forgeTriggerMismatch(entries, e, d);
    return why === null || (why === "lane" && e?.on?.type === "comment" && e.run?.command === undefined && d?.command === undefined);
  };
  const claims = (d) => {
    const m = d?.trigger?.matched;
    if (m === null || typeof m !== "object" || !Number.isSafeInteger(m.index)) return false;
    // Issue #1542: a job that says what queued it is found by that. Its entry as it stands, on any row, or as it was edited, which is
    // sure by its name or with every other entry as it was; one whose entry is gone is no other's, and the worker refuses it.
    const by = written === null ? null : queuedByRows(written, d);
    if (by !== null) {
      const rows = by.same.length > 0 ? by.same : by.edited;
      return !rows.includes(index) ? false : rows.length === 1 && (by.same.length > 0 || by.sure) ? "own" : { alike: rows };
    }
    const owners = entries.flatMap((e, i) => (owns(e, d) ? [i] : []));
    if (owners.length === 0) return "orphan";
    if (!owners.includes(index)) return m.index === index ? "other" : false;
    return owners.length === 1 ? "own" : { alike: owners };
  };
  if (data?.trigger?.matched === undefined) return cronId !== null && cronJobId(data) === cronId ? (isCronTriggerOf(entry, data) ? "own" : "other") : false;
  const direct = claims(data);
  // A reply to an approval is its request's job's, whatever comment rule queued it, or whether one still matches it.
  if ((direct !== false && direct !== "orphan") || typeof data?.approvalRequestId !== "string") return direct;
  if (typeof approvalStore?.read !== "function") return null;
  const got = await approvalStore.read(data.approvalRequestId);
  if (got?.ok !== true) return null;
  return claims(got.request?.resumeJob);
}

/**
 * The jobs in line a model role edit refuses (issue #1145), by the bound and the incomplete rules of `readTriggerSkew`: at
 * most `SKEW_JOBS_MAX` of them, every lookup and judging inside one end, and a line not read whole (cut, short of queues,
 * unreachable, longer than the bound, or a job whose lookup or judging failed or ran out of time) is `incomplete`, never an
 * empty answer. `judge` gets the job itself last, for a caller that reads what is stored under its identity (issue #1683).
 * Every job in line is asked about, of any trigger, a schedule, the CLI or the console: the role map is no
 * trigger's. `judge(data, { hosts, whole })` is the caller's (the model role edit preview's `pickupModelRoles` under the map
 * as it stands and as proposed, then the model gates, issue #1150, then the checks that read a host's own facts, issue
 * #1155), answering `{ refused, why?, hosts? }` for a job to name, `{ unknown }` for one it could not judge (both, for one
 * refused on some hosts and not judged on others), or anything else for one to leave. `hosts` are the live hosts that may
 * take the job (`hostsTaking`), off ONE registry read (`readHosts`, the reader's `readLiveHosts`) started with the line's
 * and bounded by the same end; `whole` is false where a host that may take it was not read. Only ids, the reason, its why
 * (a fixed token) and host names leave this function; job data can contain forge text.
 */
export async function readModelRoleSkew({ waiting, lookupJob, judge, readHosts = null, timeoutMs = 2500 } = {}) {
  if (!Array.isArray(waiting?.rows) || typeof lookupJob !== "function" || typeof judge !== "function") return { rows: [], incomplete: true };
  const endsAt = Date.now() + timeoutMs;
  const left = () => Math.max(0, endsAt - Date.now());
  let incomplete = Boolean(waiting.truncated || waiting.queuesCut || waiting.queuesShort || waiting.unreachable || waiting.rows.length > SKEW_JOBS_MAX);
  const rows = [];
  const hostsRead = typeof readHosts === "function" ? withTimeout(Promise.resolve().then(readHosts), left(), null).catch(() => null) : Promise.resolve(null);
  await Promise.all(waiting.rows.slice(0, SKEW_JOBS_MAX).map(async (row) => {
    try {
      const job = await withTimeout(Promise.resolve(lookupJob(row.queue, row.jobId)), left(), null);
      if (!job?.data) { incomplete = true; return; }
      const hosts = hostsTaking(await hostsRead, row.queue);
      const said = await withTimeout(Promise.resolve().then(() => judge(job.data, hosts, job)), left(), { unknown: true });
      if (said?.unknown) incomplete = true;
      if (typeof said?.refused === "string") rows.push({ jobId: row.jobId, queue: row.queue, reason: said.refused, ...(typeof said.why === "string" ? { why: said.why } : {}), ...(Array.isArray(said.hosts) ? { hosts: said.hosts } : {}) });
    } catch { incomplete = true; }
  }));
  rows.sort((a, b) => a.jobId.localeCompare(b.jobId));
  return { rows, incomplete };
}

/**
 * The live hosts that may take a job waiting in `queue` (issue #1155), off a registry read (`readLiveHosts`' answer):
 * every host for the shared queue, which every worker drains, and the named host for its own (`pi-jobs@<name>`), which only
 * it drains. `whole` is false where a host that may take it was not read: a registry not read, or read in part, for the
 * shared queue; a named host with no row; a queue of neither shape.
 */
export function hostsTaking(read, queue) {
  if (!Array.isArray(read?.hosts) || read.unreachable) return { hosts: [], whole: false };
  if (queue === QUEUE) return { hosts: read.hosts, whole: !read.incomplete };
  const own = read.hosts.find((h) => (h?.routes === true || h?.routes === "true") && hostQueueName(h.name) === queue);
  return own ? { hosts: [own], whole: true } : { hosts: [], whole: false };
}

/** Cron stall counts beside the prompt-free tool display. An unread counter is null, never a fabricated zero. */
export async function readTriggersWithStalls({ triggersPath, url, fs = nodeFs, redisFn = makeRedisClient, timeoutMs = 2500 } = {}) {
  const view = readTriggers({ triggersPath, fs });
  const cron = view.triggers?.filter((t) => t.type === "cron" && typeof t.id === "string" && t.id !== "") ?? [];
  if (cron.length === 0) return view;
  let redis;
  let values = null;
  try {
    redis = redisFn(url);
    redis.on?.("error", () => {});
    values = await withTimeout(redis.mget(...cron.map((t) => stallKey(t.id))), timeoutMs, null);
  } catch {} finally { redis?.disconnect?.(); }
  const counts = new Map(cron.map((t, i) => [t.index, Array.isArray(values) ? decimalOf(values[i] ?? "0") : null]));
  return { ...view, triggers: view.triggers.map((t) => t.type === "cron" ? { ...t, stalls: counts.get(t.index) ?? null } : t) };
}

/**
 * A trigger's bounded history, using the same raw-index/type guard as attribution and the same cost classifier as
 * Spend. Prompt maps deliberately stay outside this object. Missing queue/record reads remain unknown.
 */
/** Only declared rules are read; no keyspace scan and no payload or actor enters this view. */
export async function readLocalEventStatuses(redis, triggers, { timeoutMs = 2500, readStatus = readLocalEventStatus } = {}) {
  const entries = (Array.isArray(triggers) ? triggers : []).filter((t) => t.runKind === "local" && typeof t.id === "string" && typeof t.forge === "string");
  const bounded = entries.slice(0, 256);
  const statuses = await Promise.all(bounded.map(async (t) => [t.index, await withTimeout(Promise.resolve().then(() => readStatus(redis, { id: t.id, forge: t.forge })), timeoutMs, undefined).catch(() => undefined)]));
  return Object.fromEntries(statuses.map(([index, status]) => [index, status === undefined ? { unreadable: true } : { status }]));
}

export function triggerDetailOf(snapshot, index, { now = snapshot?.readAt, subscriptions = [], pricing } = {}) {
  const trigger = snapshot?.triggers?.triggers?.find((t) => t.index === index);
  if (!trigger) return null;
  const own = OWN_START_TYPES.includes(trigger.type);
  const value = own ? trigger.id : String(index);
  // The wide window (issue #988), which the snapshot now carries: its newest 50 runs stand in only where the window's
  // fold failed, which `parkedUnreachable` says. One rule says which records are this trigger's (`recordMatchesTrigger`),
  // as on `/automation/triggers` and a project's page; a newer release's record is left out, as there.
  const history = readableRecords(snapshot.recordDetails instanceof Map ? [...snapshot.recordDetails.values()] : snapshot.runs ?? []).records;
  const runs = history.filter((r) => recordMatchesTrigger(r, trigger) && runAt(r) <= now).sort((a, b) => runAt(b) - runAt(a));
  const runs24h = runs.filter((r) => runAt(r) >= now - DAY_MS && runAt(r) <= now);
  const measured = runs24h.map((r) => meteredRunMicros(r, { subscriptions, ...(pricing ? { pricing } : {}) }));
  const queued = snapshot.waiting?.unreachable || !snapshot.waiting ? null : (snapshot.waiting.rows ?? []).filter((r) => String(r.trigger ?? triggerValueOf(r)) === value);
  // Whether those rows are a floor (issue #1037): the waiting read was cut, a list of a queue was not read (which
  // makes it `truncated`), or its set of queues may be short. The page said "none in view" over each of them.
  const queuedIncomplete = queued !== null && Boolean(snapshot.waiting.truncated || snapshot.waiting.queuesShort);
  const scheduler = snapshot.schedulers?.find((s) => s.key === trigger.id) ?? null;
  const stalls = snapshot.schedulerStalls?.[trigger.id] ?? null;
  const backend = trigger.backend ?? snapshot.defaultBackend ?? null;
  return {
    trigger, index, runs24h, count24h: runs24h.length,
    ...(trigger.runKind === "local" ? { localEvent: snapshot.localEventStatuses?.[index] ?? { unreadable: true } } : {}),
    cost24h: measured.reduce((sum, n) => sum + (n ?? 0), 0) / 1_000_000,
    cost24hMicros: measured.reduce((sum, n) => sum + (n ?? 0), 0),
    costIncomplete: measured.some((n) => n === null),
    // The counts are floors where the day's fold was not read whole (`parkedUnreachable`), where it ended inside the day
    // (`failures24hFloor`), and where the fleet's mirror did not answer the list's own read (issue #988). The fold is
    // kept between reads, so for as long as it is a mirror that has just stopped answering leaves it whole: the list
    // beside it is then the only read that says so, and the page said "0 runs" of a history it had not read.
    historyIncomplete: Boolean(snapshot.parkedUnreachable || snapshot.failures24hFloor || mirrorDidNotAnswer(snapshot.runMirror)),
    // `historyUnread`: the same mirror, for the page's words. A trigger with no run in what was read is one whose runs
    // are not known, where the page said no runs were found. A window that ended inside the day was read whole: a
    // floor, and not this.
    historyUnread: mirrorDidNotAnswer(snapshot.runMirror),
    lastRuns: runs.slice(0, 5), history: runs, queued: trigger.runKind === "local" ? null : own ? queued : snapshot.triggerSkew?.[index]?.queued ?? queued,
    queuedIncomplete,
    skewed: snapshot.triggerSkew?.[index]?.rows ?? null,
    skewIncomplete: snapshot.triggerSkew?.[index]?.incomplete ?? true,
    cron: trigger.type === "cron" ? { scheduler, next: scheduler?.next ?? null, overdueMs: scheduler?.overdueMs ?? null, stalls, stallLimit: (snapshot.schedulerStallMax ?? 2) + 1 } : null,
    sandbox: { backend, deploymentDefault: trigger.backend == null, serves: servesOf(backend), retentionHours: snapshot.sandboxRetentionHours ?? 24, replicas: trigger.once ? 1 : trigger.replicas ?? 1 },
  };
}

/** The most bundles, and the most endpoint names per bundle, the display keeps: the worker's own caps are smaller. */
const BUNDLES_SHOWN_MAX = 256;
const BUNDLE_ENDPOINTS_SHOWN_MAX = 64;

/**
 * The triggers file's top-level `secretBundles` for DISPLAY (issue #704): `[{ id, project, profile, forkReviews,
 * endpoints: [{ name, host }] }]` sorted by id, or null when the file has no such object. LENIENT like
 * `normalizeTriggerForDisplay`, never the worker's strict `validateSecretBundles`: a viewer shows what it can, and a
 * malformed block is the loaders' to refuse (doctor names why). A field of the wrong type reads as null, an entry that
 * is not an object is skipped. NEVER the `ref`: a bundle's reference is the address of the operator's environment in
 * their manager, the class `run.secrets`' references are kept out of every display for, and a field this function does
 * not copy cannot reach the model-callable `dispatch_triggers` read or a panel. The endpoint names and hosts are
 * operator text from the reviewed file, shown so the operator sees which variables a venue holds as placeholders.
 * Every string here is the file's own, unescaped: each surface escapes it where it renders, as for every trigger field.
 */
export function normalizeSecretBundlesForDisplay(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const str = (v) => (typeof v === "string" && v !== "" ? v : null);
  const out = [];
  for (const id of Object.keys(value).slice(0, BUNDLES_SHOWN_MAX)) {
    const b = value[id];
    if (b === null || typeof b !== "object" || Array.isArray(b)) continue;
    const ends = b.endpoints !== null && typeof b.endpoints === "object" && !Array.isArray(b.endpoints) ? b.endpoints : {};
    const endpoints = Object.keys(ends)
      .slice(0, BUNDLE_ENDPOINTS_SHOWN_MAX)
      .map((name) => ({ name, host: str(ends[name]?.host) }))
      .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
    out.push({ id, project: str(b.project), profile: str(b.profile), forkReviews: b.forkReviews === true, endpoints });
  }
  return out.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
}

/**
 * The panel's TRIGGER_DETAIL read (issue #482): the same display view `readTriggers` returns, plus each
 * entry's `run.instructions` TEXT keyed by its raw file index.
 *
 * A SEPARATE function and a SEPARATE key, never a field on the display record, and that is the whole
 * design. `readTriggers`' records are what the model-callable `dispatch_triggers` tool returns verbatim,
 * which is why `normalizeTriggerForDisplay` carries `instructions` as a boolean: up to 2000 characters of
 * operator standing text has no business in a tool result. The overlay is not model context, so the words
 * can be shown there, and only there; nothing but `createDashboardDeps` calls this.
 *
 * ONE read of the file, captured through `readTriggers`' own `fs` seam, so the text and the view can never
 * describe two different versions of a file an operator saved between two reads. The view's shapes pass
 * through untouched (`missing`, `unreadable`, `invalid`), with an empty map beside them.
 */
/**
 * What the watch readers throw of a triggers file they could not take, with which case it is (`configuration`:
 * "unreadable", nobody could read it; "invalid", it was read and is refused), for the page's word.
 */
const watchConfigurationError = (configuration) => Object.assign(new Error(`watch configuration ${configuration === "invalid" ? "does not load" : "unreadable"}`), { watchConfiguration: configuration });

/** Whether the snapshot's word for the fleet's run mirror says it was on and did not answer: "unreachable (why)". */
const mirrorDidNotAnswer = (word) => mirrorUnread(word);

export function readTriggersWithInstructions({ triggersPath, projects = null, fs = nodeFs, includeTasks = false, onEntries = null }) {
  let text = null;
  const capture = { readFileSync: (p, enc) => (text = fs.readFileSync(p, enc)) };
  const view = readTriggers({ triggersPath, projects, fs: capture });
  const instructions = {};
  const tasks = {};
  if (Array.isArray(view?.triggers) && typeof text === "string") {
    const entries = JSON.parse(text).triggers;
    // Inspect the same bytes as the display, never a partial file a loader would reject. The raw entries, including
    // trigger match fields, must not ride in the public view or the snapshot.
    if (!view.doesNotLoad) onEntries?.(entries);
    for (const t of view.triggers) {
      const raw = entries?.[t.index]?.run?.instructions;
      if (typeof raw === "string" && raw.trim() !== "") instructions[t.index] = raw;
      const task = entries?.[t.index]?.run?.task;
      if (typeof task === "string" && task.trim() !== "") tasks[t.index] = task;
    }
  }
  return { view, instructions, ...(includeTasks ? { tasks } : {}) };
}

/**
 * Normalize one `{ on, run }` entry into its display record, or `null` when it is not usable. Exported for
 * the display tests; `readTriggers` is the only production caller.
 *
 * `packages` -- whether the trigger loads the operator-staged third-party pi packages
 * (INT-TRIGGERS-FILE-CONTRACT, REQ-GLOBAL-PI-OVERLAY) -- is carried on ALL FOUR kinds: a trigger that runs
 * third-party code with open network egress must not render identically to one that does not. It is an
 * opt-OUT, so `!== false`: absent and `true` both load, and only an explicit `false` withholds. The
 * `=== true` this replaced was the display half of a polarity that flipped in the worker and did not flip
 * here, and it was silent in exactly the wrong direction -- the commonest loading trigger is one that omits
 * the flag entirely, and it rendered with no marker at all.
 *
 * The display MIRRORS the worker rather than re-validating. `parseTriggers` refuses a non-boolean fail-loud
 * at load, so a string "false" never reaches this function; a display that "failed closed" on it would be
 * inventing a state the system cannot be in, and would disagree with the job that actually runs.
 *
 * `image` -- the trigger's own container image (INT-TRIGGERS-FILE-CONTRACT, issue #41) -- is carried on every
 * kind for the same reason and shown for a sharper one: which image a job runs IS which code it runs
 * (the pi version, the runner, the guardrail floor and the loader posture all come from it). `null` is the
 * default-image sentinel, matching this function's own `flow`/`model`/`phrase` convention, and anything that
 * is not a non-empty string reads as the default -- mirroring the worker's `job.image ?? config.jobImage`
 * rather than re-validating a value the loader already refused.
 *
 * `forge` -- which forge a webhook trigger listens to (issue #42) -- is carried on the webhook kinds
 * and is `null` on cron, which has no forge at all. It is `run.kind` VERBATIM rather than a validated enum:
 * this normalizer is fail-soft by design (a viewer degrades, it never throws), and showing an operator the
 * kind their file actually contains is more useful than mapping an unknown one onto a plausible default --
 * the worker refuses to boot on it, and the panel saying so is how they find out why.
 */
/** A grant as the console shows it (issue #834), or null for none or a shape the loader would refuse. */
function mergeGrantShown(grant) {
  if (grant === null || typeof grant !== "object" || Array.isArray(grant)) return null;
  const paths = Array.isArray(grant.paths) ? grant.paths.filter((p) => typeof p === "string") : [];
  if (paths.length === 0 || !Number.isSafeInteger(grant.maxFiles) || !Number.isSafeInteger(grant.maxLines)) return null;
  const sorted = Object.fromEntries(["low", "person"].map((cls) => [cls, Array.isArray(grant.classes?.[cls]) ? grant.classes[cls].filter((p) => typeof p === "string") : []]).filter(([, globs]) => globs.length > 0));
  const classes = Object.keys(sorted).length > 0 ? sorted : null;
  return {
    // Issue #1315: `merge` where any class asks for it, `classes` as the file sorts them, and `modes` a word for each class the grant has a mode for.
    mode: grantMerges(grant) ? "merge" : "shadow",
    ...(classes !== null && { classes }), modes: Object.fromEntries(modeClassesOf({ classes }).map((cls) => [cls, classMode(grant, cls)])),
    from: Array.isArray(grant.from) ? grant.from.filter((t) => ["cron", "label", "issue"].includes(t)) : ["cron"],
    paths, maxFiles: grant.maxFiles, maxLines: grant.maxLines, allowManifests: grant.allowManifests === true,
    ...(grant.together === true && { together: true }),
    ...(["merge", "squash", "rebase"].includes(grant.method) && { method: grant.method }),
    checksWaitMinutes: Number.isSafeInteger(grant.checksWaitMinutes) ? grant.checksWaitMinutes : 120,
    ...(grant.review && typeof grant.review.flow === "string" && { review: { flow: grant.review.flow, ...(isModelPoolName(grant.review.pool) && { pool: grant.review.pool }), ...(typeof grant.review.maxCostUsd === "string" && { maxCostUsd: grant.review.maxCostUsd }) } }),
  };
}

/** An automation's own review (issue #1310, `run.review`), a skill's name and an amount, or null for none or a shape the loader refuses. */
function reviewShown(review) {
  if (review === null || typeof review !== "object" || Array.isArray(review) || typeof review.flow !== "string" || !/^[a-z0-9_-]{1,64}$/.test(review.flow)) return null;
  return { flow: review.flow, ...(isModelPoolName(review.pool) && { pool: review.pool }), ...((typeof review.maxCostUsd === "string" || typeof review.maxCostUsd === "number") && { maxCostUsd: String(review.maxCostUsd) }) };
}

/** A trigger's own follow-up settings (issue #1309 part 3), every field a closed word, a number or an amount; null for none, and `{ invalid: true }` for one the loader refuses, which is never the default. */
function followUpShown(run, type) {
  if (run.followUp === undefined) return null;
  try { return validateFollowUp(run, type) ?? null; } catch { return { invalid: true }; }
}

export function normalizeTriggerForDisplay(entry) {
  const row = displayByKind(entry);
  // Issue #1359: the entry's own name, and that it is switched off. Both only where the file says so, so every other row
  // keeps exactly its keys. What an entry that is off says of itself is shown as the file has it: a person reads it to
  // decide whether to switch it on. A name the loader would refuse is no name. A grant's `digest` is what an agent sends back (issue #1315).
  return row === null ? null : { ...row, ...(row.mergeGrant && { mergeGrant: { ...row.mergeGrant, digest: grantDigestOf(entry) } }), ...(automationNameProblem(entry.name) === null && { name: entry.name.trim() }), ...(entry.off === true && { off: true }) };
}

/**
 * What the Watch page draws of a rule beyond its row (issue #1359): the fields its fingerprint is made of, its window and the
 * count it asks, where it keeps its issue and after how long a quiet issue closes, and the decision model with the probability
 * each option acts from. The file's own words, each only where the file says it in the shape the loader takes, so every
 * other reader keeps exactly its keys; never a label to match, a query or a question's words, which stay in the file.
 */
function watchShown(on, run, entry) {
  const ms = (value) => { try { return watchDurationMs(value); } catch { return null; } };
  const name = (value) => typeof value === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(value);
  const issue = run.issue !== null && typeof run.issue === "object" && typeof run.issue.kind === "string" && typeof run.issue.repo === "string" ? run.issue : null;
  const decide = entry.decide !== null && typeof entry.decide === "object" && typeof entry.decide.model === "string" ? entry.decide : null;
  const act = decide !== null && decide.act !== null && typeof decide.act === "object" ? Object.entries(decide.act).filter(([option, p]) => ["investigate", "file_issue", "ignore"].includes(option) && Number.isFinite(p) && p >= 0 && p <= 1) : [];
  return {
    ...(Array.isArray(on.fingerprint) && on.fingerprint.length > 0 && on.fingerprint.length <= 8 && on.fingerprint.every(name) && { fingerprint: [...on.fingerprint] }),
    ...(typeof on.window === "string" && ms(on.window) !== null && { window: on.window, windowMs: ms(on.window) }),
    ...(Number.isSafeInteger(on.minCount) && on.minCount >= 1 && { minCount: on.minCount }),
    ...(issue !== null && { issue: { kind: issue.kind, repo: issue.repo, ...(typeof issue.closeAfter === "string" && ms(issue.closeAfter) !== null && { closeAfter: issue.closeAfter, closeAfterMs: ms(issue.closeAfter) }) } }),
    ...(decide !== null && { decide: { model: decide.model, act: Object.fromEntries(act), shadow: decide.shadow !== false } }),
  };
}

/** The row by its kind, whatever the entry says of itself beside `on` and `run`. */
function displayByKind(entry) {
  if (entry === null || typeof entry !== "object") return null;
  const on = entry.on;
  if (on === null || typeof on !== "object") return null;
  const run = entry.run !== null && typeof entry.run === "object" ? entry.run : {};
  const flow = typeof run.flow === "string" ? run.flow : null;
  // `run.command` (issue #189) -- flow's mutually-exclusive sibling: the trigger dispatches a registered
  // pi extension command instead of a flow. Carried with flow's exact fail-soft test (a string passes,
  // junk degrades to null) because the shared parser refuses everything else fail-loud at load, and a
  // display that "corrected" the value would disagree with the job that actually runs.
  const command = typeof run.command === "string" ? run.command : null;
  const packages = run.packages !== false;
  const image = typeof run.image === "string" && run.image.trim() !== "" ? run.image : null;
  // #227. Null when the trigger names no venue, so the panel can print "deployment default" as a checked
  // fact rather than leaving where the box was built implicit -- the argument the image row already makes.
  const backend = typeof run.backend === "string" && run.backend.trim() !== "" ? run.backend : null;
  // #291. The pi tools this trigger's session must NOT have. `null` is the full-set sentinel, matching
  // this function's own convention, and the value MIRRORS the loader (a non-empty all-string array
  // passes, junk degrades to null) rather than re-validating names it already refused. A fresh copy,
  // so nothing downstream shares the raw entry's array. Names only, never values, so carrying it into
  // the model-callable dispatch_triggers read is as safe as `backend` one line up.
  const excludeTools = Array.isArray(run.excludeTools) && run.excludeTools.length > 0 && run.excludeTools.every((t) => typeof t === "string") ? [...run.excludeTools] : null;
  // The trigger's injected skills dir (REQ-PER-TRIGGER-SKILLS, issue #60). Carried on every kind like
  // `image`, and shown for the same reason: which skills a job loads IS what the agent can do. `null` is
  // the none sentinel, matching this function's own convention.
  const skillsDir = typeof run.skillsDir === "string" && run.skillsDir.trim() !== "" ? run.skillsDir : null;
  // Whether this trigger attaches operator standing text (REQ-PER-TRIGGER-INSTRUCTION). A BOOLEAN, not
  // the text: the panel line must say that a trigger carries one, and the text itself may be 2000
  // characters. The detail view is where the words belong.
  const instructions = typeof run.instructions === "string" && run.instructions.trim() !== "";
  // An opt-IN, so `=== true` and not `!== false` -- the opposite test from `packages` directly above, and
  // the difference is the whole point. Getting this polarity wrong is the defect 0.1.4 shipped a fix for:
  // the riskiest triggers rendered with no badge and no warning, quiet exactly where the risk was.
  const resume = run.resume === true;
  const sourceForge = sourceForgeOf({ on, run });
  const forge = typeof sourceForge === "string" && sourceForge.trim() !== "" ? sourceForge : null;
  // How many sandboxes race this trigger (INT-TRIGGERS-FILE-CONTRACT, REQ-REPLICA-RUNS). `null` is the
  // one-run default, matching this function's flow/model/phrase convention, and `> 1` is the test rather
  // than `!== undefined` because the only thing worth rendering is a trigger that MULTIPLIES SPEND -- the
  // sharpest version of the reason `image` and `resume` are shown at all. Carried on the three webhook kinds
  // and absent on cron, like `forge`: the loader refuses `run.replicas` on a cron entry outright.
  const replicas = Number.isInteger(run.replicas) && run.replicas > 1 ? run.replicas : null;
  // Whether this trigger binds vault secrets, and which resolver profile reads them (REQ-TRIGGER-SECRETS,
  // issue #225). A COUNT and a NAME, never the references: the reference list is the map of the operator's
  // vault, and this object reaches the model-callable `dispatch_triggers` read tool. The count is what makes
  // the badge honest, and `secretsProfile` is the operator's own label, the same class as `image`.
  //
  // Shown at all for `resume`'s reason, in its sharpest form yet: what a job can REACH is what the agent can
  // do, and unlike a flow (which lives in the repo, behind a merge) this lives only in triggers.json, so
  // nothing else would put it in front of the operator. Carried on every kind, because unlike
  // `replicas` the loader accepts this on cron too.
  const secrets = [run.secrets, run.secretFiles].reduce((count, value) => count + (value !== null && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).length : 0), 0);
  const secretsProfile = typeof run.secretsProfile === "string" && run.secretsProfile.trim() !== "" ? run.secretsProfile : null;
  // Which model this trigger's jobs run on (issue #502): every kind may name `provider`, `model` and
  // `maxTurns` since #502, and before it the record carried `model` for cron only, so the model-callable
  // dispatch_triggers read and the drill-in said "deployment default" for a webhook trigger that chose one.
  // Mirrors the loader's shapes (a string, a positive integer or the word for no turn limit) rather than re-validating. Spread only when
  // present, so a record for a trigger that names none keeps exactly its pre-#502 keys; cron keeps its
  // long-standing `model: null` sentinel below.
  const modelRef = {
    ...(run.secretFiles && typeof run.secretFiles === "object" && !Array.isArray(run.secretFiles) && Object.keys(run.secretFiles).length ? { secretFiles: Object.keys(run.secretFiles).length } : {}),
    ...(typeof run.worker === "string" && { worker: run.worker }),
    ...(run.kind === "local" && !["cron", "watch"].includes(on.type) ? {
      runKind: "local",
      localEventDigest: (() => { try {
        const { disarmed: _spent, ...armed } = on;
        const [parsed] = parseTriggers(JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [{ on: armed, run }] }), "triggers file");
        return localEventDigest(parsed);
      } catch { return null; } })(),
      id: typeof on.id === "string" ? on.id : null,
      folder: typeof run.folder === "string" ? run.folder : null,
      debounceSeconds: Number.isInteger(on.debounceSeconds) ? on.debounceSeconds : LOCAL_EVENT_DEBOUNCE_DEFAULT,
      ...(Array.isArray(on.reviewAuthors) && { reviewAuthors: on.reviewAuthors.filter((name) => typeof name === "string") }),
      ...(Array.isArray(on.closeActors) && { closeActors: on.closeActors.filter((name) => typeof name === "string") }),
    } : {}),
    // Prompt text stays in the separate operator read. Optional configuration stays absent when absent.
    ...(typeof run.task === "string" && run.task.trim() !== "" && { task: true }),
    ...(typeof run.repository === "string" && { repository: run.repository }),
    ...(Array.isArray(run.gates) && { gates: run.gates.filter((g) => typeof g === "string") }),
    ...(Number.isSafeInteger(run.gateTimeout) && { gateTimeout: run.gateTimeout }),
    ...((typeof run.gateBudgetRaiseUsd === "number" || typeof run.gateBudgetRaiseUsd === "string") && { gateBudgetRaiseUsd: String(run.gateBudgetRaiseUsd) }),
    ...(Array.isArray(on.reviewState) && { reviewState: on.reviewState.filter((v) => typeof v === "string") }),
    ...(Array.isArray(run.waitFor) && { waitFor: run.waitFor.flatMap((v) => typeof v?.after === "string" ? [{ after: v.after }] : typeof v?.profile === "string" ? [{ profile: v.profile }] : []) }),
    ...Object.fromEntries(["awaitInput", "github", "progress", "statusComment", "recover", "steer", "knowledge", "proposeNotes", "proposeViews"].filter((k) => typeof run[k] === "boolean").map((k) => [k, run[k]])),
    ...(typeof run.provider === "string" && run.provider !== "" && { provider: run.provider }),
    ...(typeof run.model === "string" && run.model !== "" && { model: run.model }),
    ...(isTurnLimit(run.maxTurns) && { maxTurns: run.maxTurns }),
    // Issue #1610: its jobs' own size, in the file's one spelling, only where the file sets it: else their project's applies.
    ...triggerSizeShown(run),
    // Issue #1359: the idle, stall and time limits its jobs run under, as written (issue #888's fields), where the file sets them, so
    // Every field says them and the Limits part's list of what still stops a run counts them before the deployment's.
    ...Object.fromEntries(["idleTimeoutMinutes", "stallTimeoutMinutes", "maxMinutes"].filter((k) => Number.isSafeInteger(run[k]) && run[k] >= 0).map((k) => [k, run[k]])),
    // The two spend narrowings no tool can set (issue #501, part 7): the allowed-model list (a fresh copy,
    // all strings, the loader's shape; the obligation from PR #536's review) and the per-job dollar cap, as written.
    // Shown because they decide what the trigger's jobs can reach and spend, and only the file says so. Model ids and
    // a dollar amount, the operator's own words, never a value a job chose. Spread only when present, so a trigger
    // that sets neither keeps exactly its keys.
    ...(Array.isArray(run.models) && run.models.length > 0 && run.models.every((m) => typeof m === "string") && { models: [...run.models] }),
    // A pool's weights (issue #996) ride with it, `copyModelSelection`'s rule: the page shows each candidate's share.
    ...(run.modelSelection != null && modelSelectionProblem(run.modelSelection) === null && { modelSelection: copyModelSelection(run.modelSelection) }),
    ...(Array.isArray(run.fallbackModels) && run.fallbackModels.length > 0 && run.fallbackModels.every((m) => typeof m === "string") && { fallbackModels: [...run.fallbackModels] }),
    ...(Array.isArray(run.auxiliaryModels) && run.auxiliaryModels.length > 0 && run.auxiliaryModels.every((m) => typeof m === "string") && { auxiliaryModels: [...run.auxiliaryModels] }),
    ...((typeof run.maxCostUsd === "string" || typeof run.maxCostUsd === "number") && { maxCostUsd: String(run.maxCostUsd) }),
    // Issue #1008: the list-price allowance for subscription calls, as written, by the cap's rule: no tool can set it, and
    // only the file says what a trigger's subscription calls may use.
    ...((typeof run.maxSubscriptionUsd === "string" || typeof run.maxSubscriptionUsd === "number") && { maxSubscriptionUsd: String(run.maxSubscriptionUsd) }),
    // The overlay MCP servers the jobs connect (REQ-MCP-OPERATOR-SERVERS), by name: the operator's own words, never a
    // server's definition or a credential. Shown for `secrets`' reason: what a job can reach is set only in this file.
    ...(Array.isArray(run.mcp) && run.mcp.length > 0 && run.mcp.every((name) => typeof name === "string") && { mcp: [...run.mcp] }),
    // What a job leaves out by name (issue #800), `mcp`'s rule: the operator's own words, shown for the same reason, and only where the file names something.
    ...(Array.isArray(run.excludeExtensions) && run.excludeExtensions.length > 0 && run.excludeExtensions.every((name) => typeof name === "string") && { excludeExtensions: [...run.excludeExtensions] }),
    ...(Array.isArray(run.excludeExtensionTools) && run.excludeExtensionTools.length > 0 && run.excludeExtensionTools.every((name) => typeof name === "string") && { excludeExtensionTools: [...run.excludeExtensionTools] }),
    // The project secret bundle opt-out (issue #704, `run.secretBundle: false`): this trigger's jobs run WITHOUT their
    // project's bundle, so the row and the drill-in say so beside the secrets they do bind. Spread only when false, so
    // every other trigger keeps exactly its keys; `true` is the default and says nothing.
    ...(run.secretBundle === false && { secretBundle: false }),
    // Issue #1023: this trigger's runs keep no sandbox (`run.retainSandbox: false`, a local command trigger's, set by
    // hand in the file). Spread only when false, the bundle opt-out's rule: `true` is the default and says nothing.
    ...(run.retainSandbox === false && { retainSandbox: false }),
    // Issue #1242: this trigger leaves its project's council out (`run.council: false`), shown by the same rule.
    ...(run.council === false && { council: false }),
    ...(run.mayMerge === true && { mayMerge: true }),
    // Issue #834: a merge grant, as written, every field a word or a number the operator chose and no repository text.
    ...(mergeGrantShown(run.mergeGrant) && { mergeGrant: mergeGrantShown(run.mergeGrant) }),
    // Issue #1310: its own review, a skill's name and the amount one may cost, a person's on its Edit tab.
    ...(reviewShown(run.review) && { review: reviewShown(run.review) }),
    // Issue #1309 part 3: what it says of its follow-ups, as the loader reads it, only where the file says something: absent they
    // are on wherever the trigger can have them, which `followUpSettingsOf` says and this row must not.
    ...(followUpShown(run, on.type) && { followUp: followUpShown(run, on.type) }),
    // The private endpoints the jobs may reach (issue #918, REQ-PRIVATE-ENDPOINTS), by id: the operator's own names for
    // devices declared in private-endpoints.json, never a host or port. Shown for `mcp`'s reason: what a job can reach is
    // set only in this file. Spread only where the file names some, so every other trigger keeps exactly its keys.
    ...(Array.isArray(run.privateEndpoints) && run.privateEndpoints.length > 0 && run.privateEndpoints.every((id) => typeof id === "string") && { privateEndpoints: [...run.privateEndpoints] }),
    // Issue #1416: how many hosts of its own the automation allows. A count for every role: the names are its lists' own page's.
    // Issue #1605: the logins it chose: a provider and a login's id, which any role reads.
    ...(loginsAskedOf({ loginsAsked: run.logins }) && { logins: { ...loginsAskedOf({ loginsAsked: run.logins }) } }),
    // Issue #1778: and whether it is held to them, or to a group of them by its name.
    ...(onlyLoginsAskedOf({ onlyLoginsAsked: run.onlyLogins }) && { onlyLogins: { ...onlyLoginsAskedOf({ onlyLoginsAsked: run.onlyLogins }) } }),
    // Issue #1606: whether it is marked for the credit its login's plan includes, or turned that off (issue #1751).
    ...(typeof run.planCredit === "boolean" && { planCredit: run.planCredit }),
    // Issue #1008: whether its jobs start while their plan is at its reserve.
    ...(run.quotaReserve === true && { quotaReserve: true }),
    ...(Array.isArray(run.egress?.allow) && run.egress.allow.length > 0 && { egress: { allow: run.egress.allow.length } }),
    // Expose the possible names, never the private repository map.
    ...repositoryLockDisplay(entry),
    // Issue #1394: the named locks its jobs hold one at a time, by name.
    ...(Array.isArray(run.locks) && run.locks.length > 0 && lockNames(run.locks).every((name) => typeof name === "string") && { locks: lockNames(run.locks) }),
    // Issue #1567: how long its sandbox waits paused for an answer, and which of those locks it gives back meanwhile.
    ...(Number.isSafeInteger(run.pauseHours) && { pauseHours: run.pauseHours }),
    ...(locksGivenBack(run.locks).length > 0 && { locksGivenBack: locksGivenBack(run.locks) }),
    // Issue #1321: the labels a machine must hold to run its jobs.
    ...(Array.isArray(run.requires) && run.requires.length > 0 && run.requires.every((name) => typeof name === "string") && { requires: [...run.requires] }),
    // Issue #1409: the thinking level its jobs ask pi for, a closed word, only where the file sets one.
    ...(typeof run.thinkingLevel === "string" && FORK_THINKING_LEVELS.includes(run.thinkingLevel) && { thinkingLevel: run.thinkingLevel }),
    // Issue #1320: the agent it names, one of this build's own.
    ...(RUN_AGENT_NAMES.includes(run.agent) && { agent: run.agent }),
  };
  switch (on.type) {
    case "watch":
      // `packages: false` whatever the file says, as the loader and the watch's dispatch both write it: a watch rule's job loads no staged package, and the file takes no such key.
      return { type: "watch", id: typeof on.id === "string" ? on.id : null, source: typeof on.source === "string" ? on.source : null, mode: typeof run.mode === "string" ? run.mode : "investigate", maxPerDay: Number.isSafeInteger(on.maxPerDay) ? on.maxPerDay : null, cooldownMs: (() => { try { return watchDurationMs(on.cooldown); } catch { return null; } })(), folder: typeof run.folder === "string" ? run.folder : null, flow, command, ...modelRef, packages: false, image, backend, excludeTools, skillsDir, instructions, resume, secrets, secretsProfile, forge: null, ...watchShown(on, run, entry) };
    case "cron":
      return {
        type: "cron",
        id: typeof on.id === "string" ? on.id : null,
        pattern: typeof on.pattern === "string" ? on.pattern : null,
        folder: typeof run.folder === "string" ? run.folder : null,
        // Issue #834: a cron run on a repository names its forge here, and its repository through `modelRef` above.
        ...(typeof run.kind === "string" && run.kind !== "local" && { forge: run.kind }),
        flow,
        command,
        // Optional per-cron model override (passthrough into job.data); null when the entry resolves the
        // deployment default. Surfaced so the drill-in shows which schedules pin their own model.
        model: typeof run.model === "string" ? run.model : null,
        ...modelRef,
        packages,
        image,
        backend,
        excludeTools,
        skillsDir,
        instructions,
        resume,
        secrets,
        secretsProfile,
        // The portfolio flag (issue #505): this trigger's jobs write the budget split for every project, so the row and
        // the drill-in say so (issue #507). Cron only, as the loader allows it. Spread only when true, so every other cron
        // record keeps exactly its keys, and `dispatch_triggers` shows the boolean only on the trigger that carries it.
        ...(run.portfolio === true && { portfolio: true }),
        // Issue #1311: a schedule on a folder that asks for a GitHub token too; absent on every other record.
        ...(run.github === true && { github: true }),
        // Issue #1254: the project whose roadmap this schedule keeps, as its id; absent on every other record.
        ...(typeof run.roadmap?.project === "string" && { roadmap: run.roadmap.project }),
        // Issue #1626: the health target it only runs for while that is off, as its id.
        ...(typeof run.onlyWhenOff?.target === "string" && { onlyWhenOff: run.onlyWhenOff.target }),
      };
    case "after_merge":
      // Issue #1581: which files' change asks for a test of the default branch, what proves that it works, and what follows where it does not.
      // With the repository's own checks as the proof nothing runs, so nothing of a run is there to say.
      return {
        type: "after_merge",
        id: typeof on.id === "string" ? on.id : null,
        paths: Array.isArray(on.paths) ? on.paths.filter((p) => typeof p === "string") : [],
        main: { proof: run.main?.proof === "checks" ? "checks" : "skill", hold: run.main?.hold !== false, fix: typeof run.main?.fix === "string" ? run.main.fix : null, status: run.main?.status === true },
        // The forge is the repository's own, as a schedule on one has it: no event names it.
        forge: typeof run.kind === "string" ? run.kind : null, flow, command, model: typeof run.model === "string" ? run.model : null, ...modelRef, packages, image, backend, excludeTools, skillsDir, instructions, resume, secrets, secretsProfile,
      };
    case "label":
      // Issue #1363: the project whose roadmap's drive starts its runs (`run.roadmapDrive`), as its id; absent on every other record,
      // so a label trigger with none keeps exactly its keys.
      return { type: "label", any: normalizeSelector(on.any), all: normalizeSelector(on.all), none: normalizeSelector(on.none), flow, command, ...modelRef, packages, image, backend, excludeTools, skillsDir, instructions, resume, secrets, secretsProfile, replicas, forge, ...(typeof run.roadmapDrive?.project === "string" && { roadmapDrive: run.roadmapDrive.project }), ...(typeof run.healthRepair?.project === "string" && { healthRepair: run.healthRepair.project }) };
    case "comment":
      return { type: "comment", phrase: typeof on.phrase === "string" ? on.phrase : null, flow, command, ...modelRef, packages, image, backend, excludeTools, skillsDir, instructions, resume, secrets, secretsProfile, replicas, forge };
    case "pull_request": {
      // A close-only PR rule carries the same #231 trio the issue arm does, on the issue arm's terms
      // (see its comments): without them here, a spent PR one-shot renders byte-identical to an armed
      // one on every surface INCLUDING the model-callable dispatch_triggers -- the exact confusion the
      // spent-row-in-front-of-them rationale below exists to prevent. Conditionally spread so every
      // pre-#231 rule's record stays key-identical.
      const prDisarmed = on.disarmed !== null && typeof on.disarmed === "object" && !Array.isArray(on.disarmed) ? on.disarmed : null;
      return {
        type: "pull_request",
        action: normalizeSelector(on.action),
        any: normalizeSelector(on.any),
        all: normalizeSelector(on.all),
        none: normalizeSelector(on.none),
        ...(Number.isInteger(on.number) && on.number >= 1 && { number: on.number }),
        ...(on.once === true && { once: true }),
        ...(prDisarmed !== null && { disarmed: prDisarmed }),
        flow,
        command,
        ...modelRef,
        packages,
        image,
        backend,
        excludeTools,
        skillsDir,
        instructions,
        resume,
        secrets,
        secretsProfile,
        replicas,
        forge,
      };
    }
    case "issue": {
      // The close-trigger kind (issue #231). A spent one-shot KEEPS its raw entry -- the worker's loader
      // collapses `on.disarmed` to a never-matches sentinel for dispatch, but this normalizer reads the RAW
      // file, and an operator asking "why did nothing fire" needs the spent row in front of them, not a hole
      // where a trigger used to be. So this arm returns a record disarmed or not, and carries the mark
      // verbatim when it is a usable object: the loader refused any other shape fail-loud, so re-validating
      // here would invent a state the file cannot be in -- the packages/image doctrine restated.
      const disarmed = on.disarmed !== null && typeof on.disarmed === "object" && !Array.isArray(on.disarmed) ? on.disarmed : null;
      return {
        type: "issue",
        action: normalizeSelector(on.action),
        // `null` is the every-item sentinel, this function's own flow/model/phrase convention; the loader
        // refused anything but an integer >= 1, so the display mirrors rather than re-validates.
        number: Number.isInteger(on.number) && on.number >= 1 ? on.number : null,
        // An opt-IN, `=== true` like `resume` above and NOT `!== false`: the rendering mistake that costs
        // is a one-shot with no marker, never a standing rule with a spurious one.
        once: on.once === true,
        // Absent, not null, when unspent: `disarmed` is a mark the worker adds, and a key that is usually
        // missing reads truer than a fifth null sentinel -- consumers test presence, not value.
        ...(disarmed !== null && { disarmed }),
        flow,
        command,
        ...modelRef,
        packages,
        image,
        backend,
        excludeTools,
        skillsDir,
        instructions,
        resume,
        secrets,
        secretsProfile,
        replicas,
        forge,
      };
    }
    default:
      return null;
  }
}

// Custom: fail-soft display normalizer, not the receiver's fail-loud validator; a viewer degrades, never throws.
function normalizeSelector(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((member) => typeof member === "string");
}

/**
 * Read the operator's staged pi packages for display: the `name@version` list a trigger with
 * `run.packages: true` arms (REQ-GLOBAL-PI-OVERLAY). The panel shows WHICH pinned third-party code an armed
 * trigger loads; it never stages, arms, or writes anything.
 *
 * Uses the worker's OWN `readStageManifest`, so the admin and the job path cannot drift on the manifest's
 * location, shape, or re-validation -- the same rule as `parseTriggers` / `readOverlay` above. Degrades in
 * every absent case to the SAME safe empty shape `{ stagedAt: null, packages: [] }` -- no overlay
 * configured, no manifest on disk, or a malformed one -- so a caller that only lists never has to discriminate; a
 * manifest that is on disk and gave no list also carries `unreadable: true`, for a caller that counts. That
 * reader never throws by contract; the try/catch additionally covers the injected `fs` callbacks, so a
 * viewer degrades rather than killing the panel.
 */
export function readStagedPackages({ globalPiDir, fs = nodeFs, readManifest = readStageManifest } = {}) {
  const empty = { stagedAt: null, packages: [] };
  if (typeof globalPiDir !== "string" || globalPiDir === "") return empty;
  // Issue #962: the worker's reader answers null for a manifest that is absent, malformed or unreadable alike, which is
  // right for a job (none of them stages anything) and wrong for a page: "0 packages staged" of a manifest nobody could
  // read. So the console asks the one thing the reader does not say, whether the file is there: a manifest that is
  // there and gave no list is `unreadable`, and one that is not there stays the true empty shape.
  // Which of the two it is takes one guarded read of the same file: bytes that came back and gave no list are
  // `malformed` too ("does not load"), and a read that threw is not ("could not be read").
  const manifestPath = join(globalPiDir, PACKAGES_SUBDIR, STAGE_MANIFEST);
  const there = () => { try { return fs.existsSync(manifestPath) === true; } catch { return false; } };
  const unread = () => { try { fs.readFileSync(manifestPath, "utf8"); return { ...empty, unreadable: true, malformed: true }; } catch { return { ...empty, unreadable: true }; } };
  let manifest;
  try {
    manifest = readManifest({
      globalPiDir,
      readFile: (path) => fs.readFileSync(path, "utf8"),
      fileExists: (path) => fs.existsSync(path),
    });
  } catch {
    return there() ? unread() : empty;
  }
  if (manifest === null || manifest === undefined) return there() ? unread() : empty;
  const entries = Array.isArray(manifest?.packages) ? manifest.packages : [];
  return {
    stagedAt: typeof manifest?.stagedAt === "string" ? manifest.stagedAt : null,
    packages: entries.filter((p) => p && typeof p.name === "string").map(nameAtVersion),
  };
}

/**
 * The `run.mcp` name that is not the overlay's: the job's own forge server (DES-FORGE-MCP), whose entry the worker
 * writes. Re-exported from the worker's module so the panel names it by the same constant the pickup checks.
 */
export { FORGE_MCP_SERVER_NAME };

/**
 * The parser's diagnostic may quote a header/env name, an unaccepted field, or a normalized URL containing private
 * path text. Select fixed explanations by its rule, never echo its diagnostic. The real-parser tests keep these
 * categories tied to worker behavior; an unfamiliar future diagnostic remains explicitly invalid, never silent.
 */
function mcpProblemForDisplay(name, problem) {
  if (!MCP_SERVER_NAME_RE.test(name)) return "the server name must use lowercase letters and digits, joined by single hyphens, up to 32 characters";
  if (name.includes("dispatch")) return "a name holding `dispatch` is reserved for the dispatch admin";
  if (name === FORGE_MCP_SERVER_NAME) return "forge is reserved for the worker’s own forge server";
  const why = typeof problem === "string" ? problem : "";
  if (why.startsWith("the name must")) return "the server name must use lowercase letters and digits, joined by single hyphens, up to 32 characters";
  if (why.startsWith("it stands in both")) return "it is in mcp.json and in the console's own list; take it out of one";
  if (why === "the entry is not an object") return "the server declaration must be an object";
  if (why.startsWith("the legacy SSE")) return "the legacy SSE transport is not supported; use a streamable HTTP URL";
  if (why.startsWith("`type`") || why.startsWith("the entry needs exactly one")) return "declare exactly one HTTP URL or stdio command, with a matching supported transport type";
  if (why.startsWith("`description`")) return `a server description is required, one line of at most ${MCP_DESCRIPTION_MAX_CHARS} characters with no control or format characters`;
  if (why.startsWith("`toolExposure`")) return "tool exposure must map tool names or patterns to supported exposure modes";
  if (why.startsWith("`exposure`")) return "the server exposure must be one of the worker's supported exposure modes";
  if (why.startsWith("`enabled`")) return "the enabled switch must be true or false";
  if (why.startsWith("`timeout`")) return "the timeout must be a whole number of seconds from 1 to 600";
  if (why.startsWith("`url` query value")) return "URL query values must be whole named credential references; literal query values are refused";
  if (why.startsWith("`url` holds a reference in its host")) return "the HTTP URL's host must be written literally; a credential reference cannot choose the egress host";
  if (why.startsWith("`url` must not carry a user name or password")) return "the HTTP URL must not carry credentials; supply them through a named header reference";
  if (why.startsWith("`url`")) return "the HTTP URL must be a plain http or https URL, with a literal host, no fragment and only complete named references";
  if (why.startsWith("`headers`")) return "HTTP headers must map header names to named credential references";
  if (why.startsWith("header name ")) return "an HTTP header name is invalid or reserved";
  if (why.startsWith("header ")) return "HTTP header credentials must use complete named references; literal header values are refused";
  if (why.startsWith("`command`") && why.includes("fetches the server from a package registry")) return "a package runner fetches the server at job start; install it in the image or explicitly allow the package runner and its registry";
  if (why.startsWith("`command`")) return "the stdio command must be an admitted image executable or a bare name on its PATH, without substitutions or home-folder shorthand";
  if (why.startsWith("`allowPackageRunner`")) return "the package-runner permission must be true or false";
  if (why.startsWith("`args`")) return "stdio arguments must be a list of strings";
  if (why.startsWith("an argument ")) return "stdio arguments may use complete named references; command execution and home-folder shorthand are refused";
  if (why.startsWith("`env`")) return "the stdio environment must map variable names to complete named credential references";
  if (why.startsWith("env name ")) return "an environment variable name is invalid or reserved";
  if (why.startsWith("env ")) return "stdio environment values must be complete named credential references; literal values are refused";
  if (/ is not a key a (?:streamable HTTP|stdio) server takes here$/.test(why) || /^`[^`]+` is not accepted: /.test(why)) return "the server declaration contains a field this transport does not accept";
  return "the server declaration is invalid; check it with pi-dispatch doctor";
}

/**
 * The overlay's MCP servers for display (REQ-MCP-OPERATOR-SERVERS): what a trigger's `run.mcp` names resolve to. Read
 * through the worker's OWN parser (`@edgehero/pi-dispatch/mcp-config`), so the panel and the pickup cannot disagree
 * on which servers are offered. Per server its name, transport, where it runs (a url's host, or a command's
 * basename), its exposure, whether it is on, and the variable NAMES it references; never a header, an argument, a
 * value or a url's path. Never throws: `{ servers: [], refused: [], unreadable: null }` when there is no overlay or no
 * file, `unreadable` set when there is one that cannot be read whole.
 */
export function readOverlayMcpView({ globalPiDir, read = readOverlayMcp } = {}) {
  const empty = { servers: [], refused: [], unreadable: null };
  if (typeof globalPiDir !== "string" || globalPiDir === "") return empty;
  let parsed;
  try {
    parsed = read(globalPiDir);
  } catch (err) {
    return { ...empty, unreadable: err?.mcpConfig ? "invalid" : (err?.code ?? "unreadable") };
  }
  if (parsed === null) return empty;
  const servers = Object.entries(parsed.servers ?? {}).map(([name, server]) => ({
    name,
    transport: server.transport === "http" ? "http" : "stdio",
    where: mcpServerWhere(server),
    exposure: typeof server.exposure === "string" ? server.exposure : "codemode",
    enabled: server.enabled !== false,
    refs: Array.isArray(server.refs) ? [...server.refs] : [],
    // Issue #1323: it stands in the console's own list, where the console can take it out again.
    ...(Array.isArray(parsed.added) && parsed.added.includes(name) ? { added: true } : {}),
    // Issue #1264: the worker that keeps this server's sign-in, and how many permissions the entry asks for (null: the server's own).
    ...(server.signIn ? { signIn: { host: server.signIn.host, scopes: Array.isArray(server.signIn.scopes) ? server.signIn.scopes.length : null } } : {}),
  }));
  const refused = (parsed.refused ?? []).filter((r) => typeof r.name === "string");
  const invalidNameCount = refused.filter((r) => !MCP_SERVER_NAME_RE.test(r.name)).length;
  const displayName = (name) => MCP_SERVER_NAME_RE.test(name) ? name : "invalid server name";
  return { servers, refused: refused.map((r) => displayName(r.name)), problems: refused.map((r) => ({ name: displayName(r.name), problem: mcpProblemForDisplay(r.name, r.problem), ...(r.added === true ? { added: true } : {}) })), ...(invalidNameCount > 0 ? { invalidNameCount } : {}), unreadable: null };
}

/** One manifest entry as `name@version`, or bare `name` when the entry pins no version string. */
function nameAtVersion(pkg) {
  return typeof pkg.version === "string" && pkg.version !== "" ? `${pkg.name}@${pkg.version}` : pkg.name;
}

// ---------------------------------------------------------------------------------------------------
// The graph read-model (issue #54): the joins and enumerations the trigger/flow topology renders from.
// Every function below is never-throw and degrades to a safe empty shape (the readStagedPackages
// doctrine), because the graph is a viewer: one unreadable folder must dim one folder, not kill the
// panel. All bounds live in GRAPH_LIMITS, literal-pinned in the tests so widening one is a reviewed
// edit (the PI_LIMITS lesson).
// ---------------------------------------------------------------------------------------------------

export const GRAPH_LIMITS = Object.freeze({
  maxFoldersScanned: 16, // distinct cron folders enumerated per graph build; git spawns are the cost
  maxSkillsPerFolder: 64, // cat-file spawns per folder; mirrors PI_LIMITS.maxFilesPerSkill's altitude
  maxSkillBytes: 64 * 1024, // one SKILL.md read cap; frontmatter + prose, never a dataset
  maxMentionScanBytes: 32 * 1024, // sibling-name scan window into each SKILL.md
  maxEdges: 200, // distinct observed chain edges kept; beyond this the graph says "truncated"
  windowDays: 30, // run-record window the graph folds; matches the default PI_LOG_RETENTION_DAYS
  maxReposListed: 5, // repos named per forge group, from record targets; a scope label, not an inventory
  maxStagedSkills: 64, // staged-package skills kept for display; one stage read per graph build
});

/**
 * Fold run counts and the last outcome per cron scheduler id from already-parsed records.
 *
 * The join is the RAW jobId (`repeat:<id>:<millis>`, or `manual:<id>:<millis>` for a hand-fired run of the trigger,
 * INT-RUN-HISTORY-FILE-CONTRACT keeps it raw in the body), parsed once per record by the one grammar
 * (`cronRunOf`, bullmq-internals.mjs) and matched on its scheduler id, so scheduler `a` never swallows a sibling: the
 * id holds no `:` and the tail is all digits. Any id length, since a record is this deployment's own history and every
 * release before issue #761 took a cron id of any length. Pure over its inputs (records come from scanRunRecords) so it
 * costs no extra I/O and tests hand-build both.
 */
export function cronRunStats({ records, schedulerIds } = {}) {
  const byId = {};
  if (!Array.isArray(records) || !Array.isArray(schedulerIds)) return { byId };
  // A newer release's record is not counted (issue #761): `readableRecords`, the rule every admin fold reads by.
  records = readableRecords(records).records;
  // A hand-fired run of the trigger (`pi-dispatch run --trigger`, issue #505) is `manual:<id>:<minute millis>`, and the
  // worker counts it as a run of its trigger; the panel does too, by the same grammar.
  const runsOf = records.map((record) => ({ record, run: cronRunOf(record?.jobId) })).filter((e) => e.run !== null);
  for (const id of schedulerIds) {
    if (typeof id !== "string" || id === "") continue;
    let runs = 0;
    let lastMillis = -1;
    let last = null;
    for (const { record, run } of runsOf) {
      if (run.id !== id) continue;
      runs++;
      const millis = run.ms;
      if (millis > lastMillis) {
        lastMillis = millis;
        last = record;
      }
    }
    byId[id] = {
      runs,
      lastOutcome: last?.outcome ?? null,
      lastEndedAt: last ? (last.endedAt ?? last.startedAt ?? null) : null,
    };
  }
  return { byId };
}

/**
 * Join forge run records to their triggers.json entry via the persisted `triggerIndex` AND
 * `triggerType` (INT-RUN-HISTORY-FILE-CONTRACT, issue #54). `triggerCount` is the CURRENT file's
 * length and `triggerTypes` maps each raw index to the entry's CURRENT `on.type`; both guards are
 * the honesty rule, because the file live-reloads (OQ-008). A record whose index no longer exists,
 * predates the field, points at a row the display dropped, or DISAGREES ON TYPE with the entry now
 * at that index counts under `unattributed` -- an edit that shifted a different kind of trigger onto
 * the row is detectable from the persisted pair and refused (found by adversarial review: without
 * the type check, deleting a cron above a comment trigger moved the comment's run history onto
 * whatever slid into its slot). The residual the pair cannot see -- a SAME-type reorder within range
 * -- is beneath these two integers-and-enums' resolution; catching it would need a persisted entry
 * identity, and the record's PII posture prices strings high, so it is documented in
 * REQ-TOPOLOGY-GRAPH instead of half-solved here. Index 0 attributes; only a forge-kind record can
 * be unattributed, because cron/local/chained runs never carried a matched index and their
 * attribution lives elsewhere.
 */
export function joinRunsToTriggers({ records, triggerCount, triggerTypes, triggers = [] } = {}) {
  const byIndex = {};
  let unattributed = 0;
  if (!Array.isArray(records)) return { byIndex, unattributed };
  records = readableRecords(records).records; // issue #761: its trigger fields are past the stable core
  const count = Number.isInteger(triggerCount) && triggerCount >= 0 ? triggerCount : 0;
  const types = triggerTypes && typeof triggerTypes === "object" ? triggerTypes : null;
  const own = automationIndex(triggers);
  for (const record of records) {
    const local = record?.kind === "local" && record.localEvent;
    if (!local && !isForgeKind(record?.kind)) continue;
    const idx = local ? (automationOfRun(record, own) || null)?.index : record?.triggerIndex;
    if (!Number.isInteger(idx) || idx < 0 || idx >= count) {
      unattributed++;
      continue;
    }
    // Type agreement, when the caller supplied the current types: an undefined slot means the row
    // exists in the file but not on the display (an unusable entry), so there is no node to carry
    // the count -- unattributed keeps it visible instead of vanishing it.
    if (types && (types[idx] === undefined || !(local ? types[idx] === record.localEvent.type : recordTypeMatches(record, types[idx])))) {
      unattributed++;
      continue;
    }
    const slot = (byIndex[idx] ??= { runs: 0, lastOutcome: null, lastEndedAt: null });
    slot.runs++;
    const at = record.endedAt ?? record.startedAt ?? null;
    if (at !== null && (slot.lastEndedAt === null || at > slot.lastEndedAt)) {
      slot.lastEndedAt = at;
      slot.lastOutcome = record.outcome ?? null;
    }
  }
  return { byIndex, unattributed };
}

/**
 * Per-jobId trigger attribution over one scanned window -- the COST fold's join (issue #175),
 * produced HERE so the index+type agreement doctrine (joinRunsToTriggers above) and the raw
 * `repeat:<id>:<millis>` (or `manual:<id>:<millis>`) jobId grammar (cronRunStats above) are never re-derived by a second module;
 * costs.mjs stays fs-free and worker-import-free by taking this result as an argument. Pure over its
 * inputs. Returns `{ byJobId: { [jobId]: { key, index, type, label } } }` where `key` for a joined
 * run IS the graph node id (`trigger:<index>` -- graph-model mints exactly this), so a spend map
 * keyed by it lands on topology nodes with no second join vocabulary. A FORGE record whose persisted
 * index+type pair disagrees with the current file gets the explicit `key: "unattributed"` entry --
 * the fold cannot ask isForgeKind itself, and silence would let it misfile a refused join under
 * "manual". Records that match nothing get no entry; the fold classifies the remainder
 * (chained/manual) from record facts it already holds.
 */
export function attributeRunsToTriggers({ records, triggers } = {}) {
  const byJobId = {};
  if (!Array.isArray(records) || !Array.isArray(triggers)) return { byJobId };
  // The rule itself is the worker's (`automationOfRun`, issue #1572), so the week's record and every page here agree on whose a run is.
  const index = automationIndex(triggers);
  for (const record of readableRecords(records).records) { // issue #761: its trigger fields are past the stable core
    const row = automationOfRun(record, index);
    if (row === null) continue;
    byJobId[record.jobId] = row === false ? { key: "unattributed", index: null, type: null, label: null } : { key: `trigger:${row.index}`, index: row.index, type: row.type, label: triggerMatchLabel(row) };
  }
  return { byJobId };
}

/**
 * The OBSERVED flow->flow chain edges: child records joined to their parent via `parentJobId` over
 * one already-scanned window, folded per (parentFlow, childFlow, folder basename). Observed means
 * exactly that -- an edge exists here because a run actually spawned another, never because a skill
 * could. Same-target only, belt-and-suspenders on what the outbox already forces (OQ-009: the child
 * folder IS the parent's); a cross-target pair in the records would be a bug upstream, and drawing it
 * would draw the unrepresentable, so it is dropped. `refusals` counts chainRefused per parent flow --
 * attempts the caps or the gate blocked, which the graph shows beside the edges that did fire.
 */
export function observedChainEdges({ records } = {}) {
  const empty = { edges: [], refusals: {}, truncated: false };
  if (!Array.isArray(records)) return empty;
  records = readableRecords(records).records; // issue #761: `parentJobId` and `flow` are past the stable core
  const byJobId = new Map();
  for (const record of records) {
    if (typeof record?.jobId === "string" && record.jobId !== "") byJobId.set(record.jobId, record);
  }
  const folded = new Map();
  const refusals = {};
  let truncated = false;
  for (const child of records) {
    const parentId = child?.parentJobId;
    if (typeof parentId !== "string" || parentId === "") continue;
    const parent = byJobId.get(parentId);
    if (!parent) continue; // parent outside the window/retention: an edge with one visible end is no edge
    if (typeof parent.flow !== "string" || typeof child.flow !== "string") continue;
    if (parent.target !== child.target) continue; // unrepresentable by construction; never drawn
    const key = `${parent.flow} ${child.flow} ${parent.target ?? ""}`;
    let edge = folded.get(key);
    if (!edge) {
      if (folded.size >= GRAPH_LIMITS.maxEdges) {
        truncated = true;
        continue;
      }
      edge = { parentFlow: parent.flow, childFlow: child.flow, target: parent.target ?? null, count: 0, lastEndedAt: null };
      folded.set(key, edge);
    }
    edge.count++;
    const at = child.endedAt ?? child.startedAt ?? null;
    if (at !== null && (edge.lastEndedAt === null || at > edge.lastEndedAt)) edge.lastEndedAt = at;
  }
  for (const record of records) {
    if (Number.isInteger(record?.chainRefused) && record.chainRefused > 0 && typeof record?.flow === "string") {
      // Folder-scoped like the edges (adversarial-review finding): chaining is same-folder-only, so
      // two folders' same-named flows are genuinely different flows, and a flat per-flow counter
      // would blur their refusals into one number nobody can place.
      const scope = typeof record.target === "string" && record.target.startsWith("local:") ? `${record.target.slice("local:".length)}/${record.flow}` : record.flow;
      refusals[scope] = (refusals[scope] ?? 0) + record.chainRefused;
    }
  }
  return { edges: [...folded.values()], refusals, truncated };
}

// The ls-tree LISTING bound, separate from the per-skill byte caps for the same reason the worker's
// LS_TREE_MAX_BYTES is separate from PI_LIMITS: the caps are computed FROM the listing, so they
// cannot bound it.
const GRAPH_LS_TREE_MAX_BYTES = 1 << 20;

/**
 * Enumerate a cron folder's committed skills from the git OBJECT STORE at HEAD (issue #54, Gap 3):
 * `git ls-tree -r -l -z HEAD .pi/`, parsed by the worker's own selectEntries +
 * keepOnlyDeclaredSkills, then one bounded cat-file per top-level SKILL.md for the frontmatter facts
 * (`ai-trigger`, name, description) and the sibling-mention scan.
 *
 * ADVISORY, and labelled so wherever it renders: the chain gate's truth is readFlowGate at a
 * PRE-AGENT sha (DES-AI-TRIGGER-FLOW-GATE), while this reads HEAD at display time -- right for a
 * viewer (it shows what the NEXT run will see), wrong for a gate, and never used as one. The
 * object-store read (never the working tree) still holds here, for the same two reasons the gate's
 * Rejected records: an uncommitted SKILL.md is not what a job runs, and a blob read cannot follow a
 * symlink.
 *
 * `loads` (issue #1355) is the name pi loads the file under, null for one it skips or whose name another file has first, and
 * `steps` what such a skill declares, read by the run's own parser: absent for one that declares none or whose list does not
 * read, where the text's mentions are all there is to go by. With `listed` the answer also holds `found`, every file pi loads
 * from there, a nested one too, as `listSkills` takes them; or in its place `over`, the materialiser's reason to refuse every
 * job of the folder. `within` is the time all of it has to read texts in (`readingTime`), and `time` the time git has (`gitPageTime`),
 * both shared by the folders of one map.
 *
 * Degrades per folder, never throws: `{ head: null, skills: [], truncated: false, unreachable: <why> }`
 * for a non-repo or failed git; the graph dims the folder as "unverified" rather than inventing
 * dangling-trigger flags from a read that never happened (deny != no-skill, one module up).
 */
export function readFolderSkills({ folder, exec: given = execFileSync, listed = false, within = readingTime(), time = gitPageTime() } = {}) {
  const exec = time(given);
  const empty = { head: null, skills: [], truncated: false };
  if (typeof folder !== "string" || folder === "") return { ...empty, unreachable: "no-folder" };
  const head = revParseHead(folder, { exec: given, time });
  if (head === null) return { ...empty, unreachable: "not-a-git-repo" };
  let listing;
  try {
    // No hooks, no fsmonitor, no pager, so a hostile repo config cannot run code or corrupt output
    // during a read. Imported from the worker rather than mirrored: this comment used to say "keep in
    // sync" and one of the seven copies had not (issue #286's sweep).
    listing = exec(
      "git",
      [...GIT_READ_FLAGS, "-C", folder, "ls-tree", "-r", "-l", "-z", head, ".pi/"],
      { encoding: "utf8", maxBuffer: GRAPH_LS_TREE_MAX_BYTES, env: gitFolderEnv(folder), stdio: GIT_READ_STDIO, ...gitReadLimits() },
    );
  } catch {
    return { head, skills: [], truncated: false, unreachable: "ls-tree-failed" };
  }
  let kept;
  try {
    const selected = selectEntries(listing);
    kept = keepOnlyDeclaredSkills(selected.entries).kept;
  } catch {
    // selectEntries throws on an unreadable size column (its own -l guard); for a viewer that is an
    // unreachable folder, not a crash.
    return { head, skills: [], truncated: false, unreachable: "listing-unparseable" };
  }

  // Top-level skills are flow candidates (outRel exactly pi/skills/<name>/SKILL.md); a deeper
  // SKILL.md is a helper sub-skill pi can load but the gate can never fire (the gate's path template
  // has no room for it), so it renders inside its group and is never an orphan candidate.
  const topLevel = new Map();
  const subs = new Map();
  for (const entry of kept) {
    if (entry.skill === null || !entry.outRel.endsWith("/SKILL.md")) continue;
    if (entry.outRel === `pi/skills/${entry.skill}/SKILL.md`) topLevel.set(entry.skill, entry);
    else subs.set(entry.outRel.slice("pi/skills/".length, -"/SKILL.md".length), entry);
  }
  const names = [...topLevel.keys()].sort();
  const truncated = names.length > GRAPH_LIMITS.maxSkillsPerFolder;
  const keptNames = names.slice(0, GRAPH_LIMITS.maxSkillsPerFolder);

  // What pi loads: every SKILL.md with none in a folder above it, where pi stops looking (`skillFilesUnder`), in the order pi
  // meets them, which says whose a name given twice is.
  const walked = (path) => path.replaceAll("/", "\0");
  const holders = [...topLevel.keys(), ...subs.keys()].sort((a, b) => (walked(a) < walked(b) ? -1 : 1));
  const held = new Set(holders);
  const nested = [...subs.keys()].filter((path) => !path.split("/").some((_, i, parts) => i > 0 && held.has(parts.slice(0, i).join("/"))));
  const loadable = new Set([...keptNames, ...nested.sort().slice(0, GRAPH_LIMITS.maxSkillsPerFolder)]);
  const maxBuffer = listed ? PI_LIMITS.maxFileBytes : GRAPH_LIMITS.maxSkillBytes;
  const files = new Map();
  const loads = new Map(); // the folder of a file pi loads -> the name it loads it by
  const taken = new Set();
  for (const path of holders.filter((holder) => loadable.has(holder))) {
    let bytes = null;
    try {
      bytes = exec("git", [...GIT_READ_FLAGS, "-C", folder, "cat-file", "blob", (topLevel.get(path) ?? subs.get(path)).oid], { maxBuffer, env: gitFolderEnv(folder), stdio: GIT_READ_STDIO, ...gitReadLimits() });
    } catch {}
    const file = skillFileOf(`${path}/SKILL.md`, bytes, { within, look: listedFacts });
    files.set(path, { file, bytes });
    if (file.name === null || taken.has(file.name)) continue;
    taken.add(file.name);
    loads.set(path, file.name);
  }
  const facts = (path) => {
    const name = loads.get(path) ?? null;
    const steps = name === null ? undefined : files.get(path).file.facts.steps;
    return { loads: name, ...(steps ? { steps } : {}) };
  };

  const skills = [];
  let anyUnread = false;
  for (const name of keptNames) {
    const { bytes } = files.get(name);
    // In the same time as the names above, since what this costs is the text's to choose too.
    const read = bytes === null ? null : within(() => {
      const text = bytes.toString("utf8");
      const scanned = text.slice(0, GRAPH_LIMITS.maxMentionScanBytes);
      return {
        aiTrigger: aiTriggerAllows(text),
        meta: parseSkillMeta(text),
        mentions: findSiblingMentions(scanned, keptNames.filter((n) => n !== name)),
        // The prose-loop hints (issue #54's grouped-inside-the-skill visual): scanned over the same
        // bounded window as the mentions, because both are text evidence of the same trust class.
        loops: findLoopHints(scanned),
      };
    });
    if (read === null) anyUnread = true; // oversized, unreadable or out of time: the skill still exists; its frontmatter facts do not
    // Fail-closed like the gate: an unreadable SKILL.md reads as not-chainable, never as chainable.
    const { aiTrigger, meta, mentions, loops } = read?.value ?? { aiTrigger: false, meta: null, mentions: [], loops: [] };
    skills.push({ name, isSub: false, group: null, aiTrigger, meta, mentions, loops, ...facts(name), unread: read === null });
  }
  for (const [name, entry] of [...subs].sort(([x], [y]) => (x < y ? -1 : 1))) {
    skills.push({ name, isSub: true, group: entry.skill, aiTrigger: false, meta: null, mentions: [], ...facts(name), unread: false });
  }
  const answer = { head, skills, truncated: truncated || anyUnread, unreachable: null };
  if (!listed) return answer;
  // The caps every job of this folder is held to, over all of what it would be given: past them there is no job to list for.
  const over = checkLimits(kept);
  const left = names.length - keptNames.length + Math.max(0, nested.length - GRAPH_LIMITS.maxSkillsPerFolder);
  return over === null ? { ...answer, found: { files: [...files.values()].map(({ file }) => file), more: left } } : { ...answer, over };
}

/** How long one folder's skills stand before its git is asked again, and how many folders are kept. */
const FOLDER_SKILLS_KEEP_MS = 30_000;
const FOLDER_SKILLS_MAX = 32;

/**
 * A folder's skills as a project's Skills page lists them, `{ head, listed }` or `readFolderSkills`' own word for why not,
 * kept half a minute (issue #1355): a live page asks every few seconds, and each read is a git process a skill, run in this
 * process's own time. A folder whose HEAD has not moved is not read again, but for one this machine had no time to read.
 */
export function makeFolderSkills({ read = readFolderSkills, headOf = revParseHead, now = Date.now } = {}) {
  const kept = new Map();
  return (folder, { time = gitPageTime() } = {}) => {
    const held = kept.get(folder);
    const at = now();
    if (held && at - held.at < FOLDER_SKILLS_KEEP_MS && at >= held.at) return held.got;
    let entry = { ...held, at };
    if (!held?.head || held.busy || headOf(folder, { time }) !== held.head) {
      const within = readingTime();
      const { found, ...answer } = read({ folder, listed: true, within, time });
      entry = { at, head: answer.head, busy: found?.files.some((file) => file.busy) === true, got: found === undefined ? Promise.resolve(answer) : listSkills(found, { within }).then((listed) => ({ ...answer, listed })) };
    }
    kept.delete(folder);
    kept.set(folder, entry);
    if (kept.size > FOLDER_SKILLS_MAX) kept.delete(kept.keys().next().value);
    return entry.got;
  };
}

/**
 * Enumerate a trigger's injected skills dir (`run.skillsDir`, REQ-PER-TRIGGER-SKILLS) for display.
 * A WORKING-TREE readdir on purpose, and labelled advisory where it renders: injected skills are
 * operator-authored host files with no git history, so there is no object store to prefer -- the
 * same posture as doctor's aiTriggerNames walk. The one fact worth the read: an injected skill
 * carrying `ai-trigger: allow` is a silent no-op (OQ-022, injected skills are never AI-reachable),
 * and today only doctor says so; the graph badges it loudly.
 */
export function readInjectedSkills({ skillsDir, fs = nodeFs } = {}) {
  if (typeof skillsDir !== "string" || skillsDir === "") return { skills: [], truncated: false, unreachable: null };
  let names;
  try {
    names = fs.readdirSync(skillsDir);
  } catch {
    return { skills: [], truncated: false, unreachable: "unreadable" };
  }
  const valid = names.filter((n) => SKILL_NAME_RE.test(n)).sort();
  const truncated = valid.length > GRAPH_LIMITS.maxSkillsPerFolder;
  const skills = [];
  for (const name of valid.slice(0, GRAPH_LIMITS.maxSkillsPerFolder)) {
    let aiTrigger = false;
    try {
      const text = fs.readFileSync(join(skillsDir, name, "SKILL.md"), "utf8");
      aiTrigger = aiTriggerAllows(text);
    } catch {
      continue; // no SKILL.md at the layout's one required path: not a skill, skip
    }
    skills.push({ name, aiTrigger });
  }
  return { skills, truncated, unreachable: null };
}

/**
 * Enumerate the deployment overlay's `skills/` (REQ-GLOBAL-PI-OVERLAY) for display: a working-tree
 * readdir like readInjectedSkills, because the overlay is operator-authored host state with no git
 * history. Existence-only on purpose, no frontmatter read and no `ai-trigger` fact: an overlay skill
 * is never AI-reachable regardless of what its frontmatter claims (DES-AI-TRIGGER-FLOW-GATE), and the
 * flag vocabulary is closed, so a body read could add nothing the tip's "never AI-reachable" does not
 * already say. The unbadged overlay `ai-trigger: allow` no-op is a recorded residual, not an oversight.
 *
 * ENOENT on the readdir is KNOWN-EMPTY, not unreachable: an overlay carrying only models.json or
 * prompts/ is a legal deployment, and calling it unreadable would soften every dangling flow into
 * "tier not checkable" for deployments that simply stage no overlay skills. Every other failure is
 * "unreadable", which the resolution ladder treats as an unknown tier: a read that failed proves
 * nothing (the readFolderSkills doctrine, one tier over).
 */
export function readOverlaySkills({ globalPiDir, fs = nodeFs } = {}) {
  if (typeof globalPiDir !== "string" || globalPiDir === "") return { skills: [], truncated: false, unreachable: null };
  const dir = join(globalPiDir, "skills");
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    if (err?.code === "ENOENT") return { skills: [], truncated: false, unreachable: null };
    return { skills: [], truncated: false, unreachable: "unreadable" };
  }
  const valid = names.filter((n) => SKILL_NAME_RE.test(n)).sort();
  const truncated = valid.length > GRAPH_LIMITS.maxSkillsPerFolder;
  const skills = [];
  for (const name of valid.slice(0, GRAPH_LIMITS.maxSkillsPerFolder)) {
    let present = false;
    try {
      present = fs.existsSync(join(dir, name, "SKILL.md"));
    } catch {
      present = false; // an unstattable entry is not a skill the loader would take either
    }
    if (present) skills.push({ name });
  }
  return { skills, truncated, unreachable: null };
}

/**
 * Enumerate the staged pi packages' skills for display, through the worker's OWN readStagedSkills
 * (worker/src/packages.mjs): manifest-vs-convention semantics at the pin, glob/override packages
 * reported as unenumerable rather than guessed at, dir-basename naming (a frontmatter rename can
 * only turn a would-be resolution into a softened one, never invent one). Same anti-drift rule as
 * readStagedPackages above, and the same wrapper doctrine: that reader never throws by contract, and
 * the try/catch here additionally covers the injected fs callbacks.
 *
 * Manifest order is PRESERVED, no re-sort: resolution takes the first name match, the same package
 * doctor's staged probe names, and display determinism comes from the page normalizer's id sort,
 * never from this list.
 */
export function readStagedSkillsList({ globalPiDir, fs = nodeFs, readStaged = readStagedSkills } = {}) {
  const empty = { skills: [], unenumerable: [], truncated: false };
  if (typeof globalPiDir !== "string" || globalPiDir === "") return empty;
  let result;
  try {
    result = readStaged({
      globalPiDir,
      readFile: (path) => fs.readFileSync(path, "utf8"),
      fileExists: (path) => fs.existsSync(path),
      readDir: (path, opts) => fs.readdirSync(path, opts),
    });
  } catch {
    return empty;
  }
  const seen = new Set();
  const skills = [];
  for (const s of Array.isArray(result?.skills) ? result.skills : []) {
    if (typeof s?.name !== "string" || !SKILL_NAME_RE.test(s.name)) continue;
    if (typeof s.dir !== "string" || s.dir === "") continue;
    const key = `${s.dir} ${s.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    skills.push({ name: s.name, package: typeof s.package === "string" && s.package !== "" ? s.package : s.dir, dir: s.dir });
  }
  return {
    skills: skills.slice(0, GRAPH_LIMITS.maxStagedSkills),
    unenumerable: (Array.isArray(result?.unenumerable) ? result.unenumerable : []).filter((p) => typeof p === "string").sort(),
    truncated: skills.length > GRAPH_LIMITS.maxStagedSkills,
  };
}

/**
 * The one I/O aggregation for a graph build: enumerate every distinct cron folder and injected
 * skills dir the display triggers name, deduped and capped, plus the two deployment-wide skill tiers
 * (overlay `skills/` and staged packages) when this session can see the global pi dir at all. Lives
 * here so the dashboard seam and the `/dispatch graph` command share one folder-dedupe/caps
 * implementation; callers bring their own records/schedulers reads. Forge triggers contribute no
 * folder -- their repo is not on this host, which is exactly what the graph's "skills unverifiable
 * from the admin host" folder line says.
 *
 * `overlaySkills`/`stagedSkills` are null (not empty) when `globalPiDir` is unset: the deployment
 * pointer's env allowlist deliberately excludes PI_GLOBAL_PI_DIR, so a wizard-launched session sees
 * null even when the worker service has a real overlay. Null means "tier not checkable from this
 * session", never "tier empty", and the model softens rather than flagging.
 */
export function collectGraphInputs({
  triggers,
  globalPiDir = null,
  readFolder = readFolderSkills,
  readInjected = readInjectedSkills,
  readOverlay = readOverlaySkills,
  readStaged = readStagedSkillsList,
} = {}) {
  const out = { folderSkills: {}, injectedSkills: {}, overlaySkills: null, stagedSkills: null, foldersTruncated: false };
  if (!Array.isArray(triggers)) return out;
  const folders = [];
  const injectedDirs = [];
  for (const t of triggers) {
    if ((t?.type === "cron" || t?.runKind === "local") && typeof t.folder === "string" && t.folder !== "" && !folders.includes(t.folder)) folders.push(t.folder);
    if (typeof t?.skillsDir === "string" && t.skillsDir !== "" && !injectedDirs.includes(t.skillsDir)) injectedDirs.push(t.skillsDir);
  }
  out.foldersTruncated = folders.length > GRAPH_LIMITS.maxFoldersScanned;
  const within = readingTime();
  const time = gitPageTime();
  for (const folder of folders.slice(0, GRAPH_LIMITS.maxFoldersScanned)) {
    out.folderSkills[folder] = readFolder({ folder, within, time });
  }
  for (const dir of injectedDirs.slice(0, GRAPH_LIMITS.maxFoldersScanned)) {
    out.injectedSkills[dir] = readInjected({ skillsDir: dir });
  }
  if (typeof globalPiDir === "string" && globalPiDir !== "") {
    out.overlaySkills = readOverlay({ globalPiDir });
    out.stagedSkills = readStaged({ globalPiDir });
  }
  return out;
}

/**
 * The repositories each forge's records actually ran against in the window: `target` is the id-only
 * `repo#n` / `project!iid` string every runs view already shows, so the repo half is admissible
 * anywhere the record is. This is the graph's answer to "which repos is the forge group even about"
 * -- a github trigger's config names no repository (routing is the installation's), so the honest
 * source is history, labelled as such by the consumer. Pure over parsed records; capped per forge.
 */
export function forgeRepoTargets({ records } = {}) {
  const byKind = {};
  if (!Array.isArray(records)) return byKind;
  records = readableRecords(records).records; // issue #761: `target` is past the stable core
  for (const record of records) {
    if (!isForgeKind(record?.kind) || typeof record?.target !== "string") continue;
    // One stripping grammar, shared with the cost fold's byRepo (costs.mjs repoOfTarget).
    const repo = repoOfTarget(record.target);
    if (repo === null || repo === record.target) continue; // no numeric tail: not a repo-shaped target
    (byKind[record.kind] ??= new Set()).add(repo);
  }
  return Object.fromEntries(
    Object.entries(byKind).map(([kind, set]) => [kind, [...set].sort().slice(0, GRAPH_LIMITS.maxReposListed)]),
  );
}

/** The sanitized ids present in the logs dir (from `*.json` filenames), for `logs <id>` autocomplete. */
export function listRunIds({ logsDir, fs = nodeFs }) {
  let names;
  try {
    names = fs.readdirSync(logsDir);
  } catch {
    return [];
  }
  return names.filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -".json".length));
}

function readJsonFile(path, fs) {
  let text;
  try {
    text = fs.readFileSync(path, "utf8");
  } catch {
    return null; // ENOENT (reaper raced us) or unreadable: skip, do not fail the whole listing
  }
  try {
    return JSON.parse(text);
  } catch {
    return null; // a partial write / non-JSON line: skip
  }
}

function byEndedAtDesc(a, b) {
  const ae = a?.endedAt ?? null;
  const be = b?.endedAt ?? null;
  if (ae === be) return 0;
  if (ae === null) return 1; // nulls last
  if (be === null) return -1;
  return ae < be ? 1 : -1; // ISO-8601 strings sort lexically; descending
}

function clampLimit(limit) {
  const n = Number.isFinite(limit) ? Math.floor(limit) : 10;
  return Math.min(50, Math.max(1, n));
}

function clampLines(lines) {
  const n = Number.isFinite(lines) ? Math.floor(lines) : 200;
  return Math.min(2000, Math.max(1, n));
}

// ---------------------------------------------------------------------------------------------------------------------
// THE FLEET READER (issue #641): the one 1 s snapshot of the deployment, shared by the `/dispatch` TUI and the console.
//
// MOVED here from `dashboard.ts` (`createDashboardDeps` and its `fetchSnapshot`), not rewritten: the TUI's tests pass
// unchanged against it, which is the proof. It lives in the read model because a second surface needed it, and a copy
// in the console would have been a third reader of the same keys (the precedent `heldJobs` below already paid for once,
// with a source-text parity test to police the copy). Everything below the move is additive: fields the TUI does not
// read, and the console's page readers.
// ---------------------------------------------------------------------------------------------------------------------

// Fetch the read-model's full window (listRuns clamps at 50); the TUI renders a cursor-following viewport of it.
const RUNS_ON_DASHBOARD = 50;

/** How many held rows the panel will hold at once. The section shows fewer; the rest are counted, not lost. */
const HELD_LIMIT = 20;

// The FAILED surface's bounds (issue #289): how many failed jobs each queue is asked for, and how many the drill view
// shows fleet-wide. The held section's own posture, one surface over.
const FAILED_PER_QUEUE = 20;
const FAILED_LIMIT = 20;

/**
 * The most active jobs a reader may ask each queue for (issue #641), the console's `activeLimit`. The TUI reads one
 * (`activeLimit` 1, its old `getActive(0, 0)`: it shows the first id alone); the console lists every running job,
 * bounded so a queue with a runaway concurrency cannot turn a 1 s tick into an unbounded hydration.
 */
export const ACTIVE_PER_QUEUE_MAX = 50;

/**
 * The belt over a failedReason before it may enter the snapshot (issue #289). The reason is the error message the
 * WORKER itself threw -- the sources were de-payloaded at their sites (branch.mjs answers with a type, prepare-local
 * basenames its path) -- but the reader must hold the property locally rather than by trusting every future throw
 * site: control bytes (ANSI included) become spaces (`panel.mjs`'s class, see `scrubControl` in `dashboard.ts`), and
 * the length is capped at the `job_failed` line's own 120 (start.mjs's precedent). Applied in the reader, so the raw
 * string never reaches a surface.
 */
function scrubReason(reason) {
  if (typeof reason !== "string" || reason === "") return "-";
  return scrubControls(reason).slice(0, 120);
}

/** A decimal non-negative safe integer as a hash holds one (text), or as a number; null for anything else. */
function decimalOf(value) {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,15})$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * An instant in ms (issue #737): `decimalOf`, and at most the leaf's `DEFER_TIME_MAX_MS`, the last instant every
 * surface can draw, else null. Every instant this reader hands on from a hash is held to it (a hold's clock and its
 * `after`, an answer's `at`, a job's enqueue instant), as `parseDefer` holds a record's, so no row carries an instant
 * a page has no date for: these hashes live in a Valkey anything with its URL writes.
 */
function instantOf(value) {
  const n = decimalOf(value);
  return n !== null && n <= DEFER_TIME_MAX_MS ? n : null;
}

/** How many of a hold's per-profile answers a row carries (issue #737): the console names at most this many. */
const HELD_ANSWERS_MAX = 4;

/**
 * A hold's last answer per wait profile (issue #737), from the worker's `a:<profile>` fields (`<answer>:<ms>`, written by
 * `noteAnswer`): `[{ profile, answer, at }]`, sorted by profile, at most `HELD_ANSWERS_MAX`. A field whose profile, answer
 * or instant fails the worker's own rule is dropped, never shown: the hash lives in a Valkey anything with its URL writes.
 */
function heldAnswersOf(h) {
  const out = [];
  for (const [field, value] of Object.entries(h ?? {})) {
    if (!field.startsWith(WAIT_ANSWER_PREFIX) || typeof value !== "string") continue;
    const profile = field.slice(WAIT_ANSWER_PREFIX.length);
    const cut = value.indexOf(":");
    if (!WAIT_PROFILE_FIELD_RE.test(profile) || cut < 0) continue;
    const answer = value.slice(0, cut);
    const at = instantOf(value.slice(cut + 1));
    if (!WAIT_ANSWERS.includes(answer) || at === null) continue;
    out.push({ profile, answer, at });
  }
  out.sort((a, b) => (a.profile < b.profile ? -1 : a.profile > b.profile ? 1 : 0));
  return out.slice(0, HELD_ANSWERS_MAX);
}

/**
 * The held-jobs read, on the reader's own held client. A thin twin of `readHeldJobs` above -- duplicated because that
 * one opens its own connection per call, and the reader refreshes every second off one it already holds. Field-for-field
 * identical to it apart from `after` (the `after` instant the hold waits for, issue #737) and `answers` (each profile's
 * last answer, `heldAnswersOf`), which the console's rows read and the tool's listing does not. (`HELD_HYDRATE_MAX` is
 * that reader's own ceiling.)
 */
async function heldJobs(redis, { prune = true } = {}) {
  const ids = await redis.smembers("wait:held");
  const at = Date.now();
  // The same walk as `readHeldJobs` (issue #1036): past stale members, to `HELD_LOOK_MAX` looked at.
  const { rows, truncated } = await walkHeldIndex(ids, async (jobId) => {
      try {
        const h = await redis.hgetall(`wait:job:${jobId}`);
        if (!h || !h.since) {
          // Stale index member: prune as we go, which is what makes an index safe when a SET cannot expire, through the
          // worker's one prune script (`readHeldJobs` says why not a bare SREM). Not on a read-only reader (the
          // console's): the row is skipped the same and left for the panel, `/dispatch status` and the worker's
          // retention sweep (issue #1075).
          if (prune) await pruneHeld(redis, [jobId]).catch(() => {});
          return null;
        }
        const since = Number(h.since);
        return {
          jobId,
          target: h.target || null,
          label: h.label || null,
          waitedMs: Number.isFinite(since) && since > 0 ? Math.max(0, at - since) : null,
          checks: decimalOf(h.checks) ?? 0,
          after: instantOf(h.after),
          answers: heldAnswersOf(h),
          from: heldFromOf(h),
        };
      } catch {
        return null; // one unreadable member degrades one row, never the section
      }
  });
  rows.sort((a, b) => (b.waitedMs ?? -1) - (a.waitedMs ?? -1));
  return { rows: rows.slice(0, HELD_LIMIT), more: Math.max(0, rows.length - HELD_LIMIT), truncated };
}

/**
 * How long the reader keeps one scan of the run records for the dollar windows (issue #501, part 7). A month window
 * folds up to a month of records, which is a directory walk, and the reader refreshes every second: the counters are
 * read every tick (they are what the next job is admitted against), the records' side at most this often. The local
 * run index below (issue #641) is cached for the same span and the same reason.
 */
export const DOLLAR_RECORDS_TTL_MS = 15_000;

/**
 * How long a cache of the console's keeps an answer that says a read failed, or one a deadline cut, where it keeps a
 * good answer longer (issue #1073): about 5 seconds, counted from when the failed answer came, and never longer than a
 * good one is kept. The wide run window (15 s), the doctor results (15 s), the parked runs' pending-answer scan (15 s),
 * the run page's park and action checks (15 s), and the console's `cachedFor` and `cachedPerWindow` (30 s: the Insights
 * assembly, the updates page's run history, a trigger's run history and the hosts' doctor runs) each kept such an
 * answer for their whole window, so a page went on saying a read failed for up to 30 seconds after Valkey answered.
 * Not dropped at once: an outage would then run each of those reads once per refresh for as long as it lasts, the
 * load the windows exist to spare. With the floor, a read that fails is made at most once per floor, and a page reads
 * whole again within about 5 seconds of the read answering. The waiting read keeps both answers `WAITING_TTL_MS`,
 * which is this floor already. One named exception keeps longer: a keyspace scan that read nothing while the registry
 * answered keeps `WAITING_DISCOVERY_TTL_MS`, since asking again does not end a keyspace too big for the bound or a SCAN
 * Valkey refuses.
 */
export const FAILED_READ_KEEP_MS = 5_000;

/**
 * Issue #1175: how long the fleet reader keeps a read of the question store, and a parked row's pending-answer scan, for
 * DOLLAR_RECORDS_TTL_MS after an answer or a withdrawal this console wrote (`forgetQuestions`), in place of that TTL. A
 * skill's question asked without a saved conversation stays open until the worker takes the queued answer, seconds
 * later: a read kept whole would show it open for up to 15 s after that. Read again every second, it shows within about
 * a second of the worker taking it, at the cost of one read a second for those 15 s while a page is open.
 */
export const QUESTION_READ_AFTER_WRITE_MS = 1_000;

/**
 * A registry row as the snapshot carries it (issue #596 phase 3, issue #599 phase 3): the budget pair and what its jobs
 * hold (the PROJECTS view), and the slot count, the budget's running and waiting counts, the running jobs, the row's
 * age and whether it routes (the HOSTS view). Projected to these keys, so nothing else a row carries reaches the panel.
 * The jobs go through the worker's own allowlist again (`parseLiveJobs`, which takes the reader's parsed list too): a
 * row is another host's text, and a reader handed in by a caller may not have parsed it. An entry the allowlist drops
 * joins `jobsMore`, and a value that is there and is not a list is `jobsUnreadable`, never an empty list.
 */
/** Each machine's description by its name (issue #1321), re-checked by the worker's own rule; a machine without one is absent. */
export function hostDescriptionsOf(hosts) {
  return Object.fromEntries((Array.isArray(hosts) ? hosts : []).flatMap((h) => { const text = parseHostDescription(h?.description); return typeof h?.name === "string" && text !== null ? [[h.name, text]] : []; }));
}

function hostRowOf(h) {
  const live = parseLiveJobs(h?.jobs);
  const more = parseJobsMore(h?.jobsMore);
  return {
    name: h?.name,
    consumerHealth: h?.consumerHealth ?? consumerHealthOf(h),
    ...Object.fromEntries(["version", "startedAt", "pid", "image", "imageDigest", "piVersion", "tz", "fpCron", "fpUsd", "fpProjects", "fpEnvelope", "budgetSeed"].map((key) => [key, typeof h?.[key] === "string" || Number.isSafeInteger(h?.[key]) ? h[key] : null])),
    // Issue #1359: how many schedules its triggers file holds (the registry's `cronCount`, beside `fpCron`), so a schedule's page
    // can say how the machines' files differ where their fingerprints do. A count, never a schedule's name.
    cronCount: Number.isSafeInteger(h?.cronCount) && h.cronCount >= 0 ? h.cronCount : typeof h?.cronCount === "string" && /^\d{1,6}$/.test(h.cronCount) ? Number(h.cronCount) : null,
    // Issue #1193: the job image's registry digests, which the console fills a resident's `image` with.
    imageRepoDigests: Array.isArray(h?.imageRepoDigests) ? h.imageRepoDigests.filter((d) => typeof d === "string").slice(0, 4) : [],
    // Issue #1293: the host-request version its worker answers (null for none: an older worker, or PI_HOST_REQUESTS=0), and
    // the names of the `.env` keys changed since it started (null where unknown), through the worker's own allowlists.
    hostRequests: parseHostRequests(h?.hostRequests),
    // Issue #1293 (PR 5, INT-HOST-SEAL-KEY): the id of the host's seal key (the reader checked it is the key's own), null
    // for none, so a page can say a host takes no sealed secret before anything is asked.
    // Issue #1762: the name its worker signs in to Valkey under, where it has a password of its own; "" for the shared one, null from before it.
    valkeyUser: typeof h?.valkeyUser === "string" && /^(?:machine-[a-z0-9]{8})?$/.test(h.valkeyUser) ? h.valkeyUser : null,
    sealKeyId: typeof h?.sealKeyId === "string" && /^[a-f0-9]{16}$/.test(h.sealKeyId) ? h.sealKeyId : null,
    // Issue #1416: whether its egress proxy holds the allow and block lists and records what it refuses, a word a runtime: `[]` with
    // no policy, null where it does not say.
    egressLists: Array.isArray(h?.egressLists) ? h.egressLists.filter((l) => HELD_RUNTIMES.includes(l?.runtime) && HELD_WORDS.includes(l?.word)).map(({ runtime, word }) => ({ runtime, word })) : null,
    // Issue #1876: which of those proxies can hold a job with any site to the public internet: `[]` with no policy, null where it does not say.
    egressAnySite: Array.isArray(h?.egressAnySite) ? h.egressAnySite.filter((l) => HELD_RUNTIMES.includes(l?.runtime) && typeof l?.able === "boolean").map(({ runtime, able }) => ({ runtime, able })) : null,
    // Issue #1311: its model relay and whose GitHub login its jobs get, through the worker's own rules again; null where it says neither.
    modelRelay: parseRelayField(h?.modelRelay),
    githubLogin: FORGE_TOKEN_SOURCES.includes(h?.githubLogin) ? h.githubLogin : null,
    // Issue #1264: its sign-ins to MCP servers, through the worker's own allowlist again; null for a worker that publishes
    // none, which cannot sign in to one yet.
    mcpSignIns: Array.isArray(h?.mcpSignIns) ? parseMcpSignIns(mcpSignInsField(h.mcpSignIns)) : null,
    // Issue #1843: how it stands with each agent that is not pi, null where it does not say.
    agentJobs: h?.agentJobs !== null && typeof h?.agentJobs === "object" ? agentJobsOf(h.agentJobs) : null,
    // Issue #1359 (row 11): where its triggers file is a copy a console made, the pair a Put back takes (the reader's `parsePutBack`).
    putBack: h?.putBack !== null && typeof h?.putBack === "object" && /^[a-f0-9]{64}$/.test(h.putBack.before ?? "") && /^[a-f0-9]{64}$/.test(h.putBack.copy ?? "") ? { before: h.putBack.before, copy: h.putBack.copy } : null,
    // Issue #1325: what its release reads of each versioned store (issue #761's registry fields, "" or null where it says
    // none), so what applies to a job can name a machine that would hold it for an upgrade.
    ...Object.fromEntries(["triggersVersion", "jobDataVersion", "settingsVersion", "pauseWindowsVersion"].map((field) => [field, typeof h?.[field] === "string" && /^\d{1,6}$/.test(h[field]) ? h[field] : null])),
    // Issue #1325: the providers it holds a key or a plan for (null where it does not say), so what applies to an
    // automation's jobs can name a machine that would refuse one. Names alone, through the worker's own grammar again.
    credProviders: Array.isArray(h?.credProviders) ? parseHostNames(JSON.stringify(h.credProviders), "provider") : null,
    // Issue #1840: whether its job image makes a small job on a login, so Goals can say beforehand where none can. Null where it does not say.
    loginAlone: smallJobsOnLogin(h),
    restartNeeded: Array.isArray(h?.restartNeeded) ? parseHostNames(JSON.stringify(h.restartNeeded), "envKey") : parseHostNames(h?.restartNeeded, "envKey"),
    // Issue #1632: four plain settings it runs with, through the worker's own closed list again; an operator's Settings page alone draws them.
    plainSettings: parsePlainSettings(h?.plainSettings),
    // Issue #1717: whether its scripts hear the deployment's two switches. A worker from before says nothing and runs them whatever they say.
    notifySwitch: /^[1-9]\d{0,5}$/.test(String(h?.notifySwitch ?? "")),
    sandboxes: parseSandboxes(h?.sandboxes),
    sandboxesMore: parseJobsMore(h?.sandboxesMore),
    sandboxRetentionHours: parseJobsMore(h?.sandboxRetentionHours),
    budgetFrom: parseBudgetFrom(h?.budgetFrom),
    cpuReserve: parseCpuReserve(h?.cpuReserve),
    budgetMemMiB: h?.budgetMemMiB,
    budgetCpuCenti: h?.budgetCpuCenti,
    usedMemMiB: h?.usedMemMiB,
    usedCpuCenti: h?.usedCpuCenti,
    heldMemMiB: h?.heldMemMiB,
    heldCpuCenti: h?.heldCpuCenti,
    concurrency: h?.concurrency,
    budgetRunning: h?.budgetRunning,
    // Issue #1136: what the host's residents reserve from its budget and how many reserve it, integers as text as the
    // registry keeps them ("" before the worker exists); no key for a worker of an earlier release, which publishes none.
    ...(h?.residentCount !== undefined ? { residentMemMiB: h?.residentMemMiB, residentCpuCenti: h?.residentCpuCenti, residentCount: h.residentCount } : {}),
    waiters: h?.waiters,
    jobs: live.jobs,
    jobsMore: live.jobs === null ? more : (more ?? 0) + live.dropped,
    jobsUnreadable: h?.jobsUnreadable === true || (live.jobs === null && h?.jobs !== undefined && h?.jobs !== null && h?.jobs !== ""),
    staleMs: Number.isSafeInteger(h?.staleMs) && h.staleMs >= 0 ? h.staleMs : null,
    // Issue #737: what Valkey's own clock says of the row (`readLiveHosts`, INT-HOST-REGISTRY-CONTRACT): how long ago the
    // row's expiry was last set (`ttlAgeMs`, a duration on Valkey's clock), this console's clock minus the host's beyond
    // that (`skewMs`, positive when the host is behind), and whether the row has no expiry at all. Re-checked like
    // `staleMs`: a reader handed in by a caller may not have judged them, and null is "not known", never 0 or false.
    ttlAgeMs: Number.isSafeInteger(h?.ttlAgeMs) && h.ttlAgeMs >= 0 ? h.ttlAgeMs : null,
    skewMs: Number.isSafeInteger(h?.skewMs) ? h.skewMs : null,
    noExpiry: h?.noExpiry === true ? true : h?.noExpiry === false ? false : null,
    // Issue #1062: a host whose row a registry read in part did not reach: the row is the last one read of it.
    ...(h?.notRead === true ? { notRead: true } : {}),
    routes: h?.routes,
    // Issue #712: the profiles this host advertises (`s:<profile>`, `w:<profile>`), through the worker's own allowlist and
    // sorted, so two ticks of one row compare equal; and its venues (`parseHostBackends`: the blessed list, the default,
    // the floor and the OpenShell engine and gateway word, or null for a worker from before the field). Both are another
    // host's text, re-checked here for `jobs`' reason.
    caps: [...parseCaps(h?.caps)].sort(),
    backends: parseHostBackends(typeof h?.backends === "string" ? h.backends : null),
    // Whether the row publishes a capability list at all (an older worker publishes none), so a reader can tell "this
    // host advertises nothing" from "this host says nothing"; `caps` alone is always an array.
    capsSeen: typeof h?.caps === "string",
  };
}

/** Registry rows as the snapshot carries them (issue #1361), for a reader of the registry alone. */
export const hostRowsOf = (hosts) => hosts.map(hostRowOf);

/** The host a reader runs on, as the worker names itself (`workerName`), or null for a name the worker refuses. Exported for the console's run page (issue #849). */
export function doctorSelfName(env) {
  try {
    return workerName({ PI_WORKER_NAME: typeof env?.PI_WORKER_NAME === "string" ? env.PI_WORKER_NAME : undefined });
  } catch {
    return null;
  }
}

/** How long the reader waits on the registry before drawing the fleet it last knew. */
const FLEET_READ_TIMEOUT_MS = 2_000;
/** How long a lanes read is kept (issue #1309 part 2). */
export const WORK_LANES_KEEP_MS = 15_000;
/** How long the workers keep a saved conversation from its last run, as this deployment sets it; one set to 0 is kept. */
function sessionsKeptMs(env) {
  const days = env.PI_SESSIONS_TTL_DAYS;
  const n = days === undefined || String(days).trim() === "" ? 14 : Number(days);
  return Number.isSafeInteger(n) && n > 0 ? n * 86_400_000 : Infinity;
}
/** A release as a host row names its worker's. */
const RELEASE_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
/** How long the one count of what needs a person is kept for the pages that do not work it out themselves (issue #1309). */
export const NEEDS_COUNT_KEEP_MS = 5_000;
/** How old the one number may be on a page that makes no read, a refusal's (issue #1449). */
export const NEEDS_COUNT_SHOWN_MS = 60_000;
/**
 * How long the fleet reader's skew check waits for one waiting job (the reader's own read bound), named (issue #988)
 * for a page that hands the check this or what is left of its deadline, whichever is sooner.
 */
export const TRIGGER_SKEW_READ_MS = FLEET_READ_TIMEOUT_MS;

/** A snapshot's read of one queue that Valkey answered with an error (issues #1053, #1064), beside the reply's code. */
const ERRORED_READ = Symbol("errored-read");

// How many hosts a snapshot's `queue.unreadHosts` names (issue #1036), `queue.unreadHostsMore` counting the rest: the
// registry module's one cap for every list of hosts not read (`UNREAD_HOSTS_MAX`), handed on under its own name.
export { UNREAD_HOSTS_MAX };

// Longer than every read this file bounds for itself, so this decides only the reads that have no bound of their own.
const FLEET_COMMAND_TIMEOUT_MS = 5_000;

/**
 * The most queues a switch preview reads (issue #737): `snapshot({ switchQueues: true })` reads a queue's paused flag,
 * counts, schedulers, active and failed jobs, one BullMQ queue (a connection) each, over the queues the kill switch
 * flips, and a keyspace scan names every `bull:pi-jobs@<name>:meta` key it finds, whoever wrote it: 2,000 planted keys
 * made a preview of 2,003 connections and a summary line of 134,000 characters. 200 is far past any fleet this project
 * runs. The SWITCH still flips every queue (`switchQueues`, unbounded, as the kill switch must be); only the preview's
 * reads stop here, and the snapshot says it did (`switchTruncated`, `switchTotal`).
 */
export const SWITCH_PREVIEW_QUEUES_MAX = 200;

/** Why a switch's set of queues may be short (`switchIncomplete`): the keyspace scan behind it did not finish. */
export const SWITCH_SCAN_INCOMPLETE = "the scan for the deployment's queues did not finish";

/**
 * How long a registry read that got no answer counts as what the reader KNOWS of its Valkey (issue #1072,
 * `knownSilent`): a kill switch's preview does not wait on a Valkey the page it was pressed on could not read. A page
 * that is open reads the registry on every tick of its stream, and one that was just opened read it on its load, so
 * the verdict a press meets is seconds old. Past this it is no longer known, and the preview reads again, which on a
 * Valkey that is still silent ends at that read's own bound (`registryUnanswered`).
 */
export const SILENCE_KNOWN_MS = 30_000;

/**
 * Whether a registry read's view (`fleetView`) got no answer at all (issue #1072): not read, not in part, and no code
 * Valkey answered with. One rule for the keyspace scan's `failed` and for what a kill switch's preview knows.
 */
const registryUnanswered = (view) => view.degraded !== null && !view.partial && view.error === null;

/**
 * What a switch snapshot asked to stop on silence (`snapshot({ switchQueues: true, stopUnanswered: true })`) rejects
 * with when its own registry read got no answer (issue #1072): marked, so its caller says why it has no counts.
 */
export const registryUnansweredError = () => Object.assign(new Error("Valkey did not answer the read of the host registry"), { code: "REGISTRY_UNANSWERED", registryUnanswered: true });

/**
 * The wide window the fleet reader folds `parked` and `failures24h` from (issue #641): the newest runs of the local
 * index and the mirror, merged, at most this many. Wider than the TUI's 50 because a parked run waits for a person and
 * may be days old; bounded because it is read on the tick (at most once per `DOLLAR_RECORDS_TTL_MS`).
 */
export const WIDE_RUNS = 1000;
/** What a page says of a wide window that is not whole (issue #988, `recordsWhole`): why its counts are floors. */
export const WIDE_RUNS_CUT_TEXT = `the fleet may hold more runs than the ${WIDE_RUNS.toLocaleString("en-US")} read`;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The deployment's live snapshot, on ONE redis client and a pool of failFast queues, both created here and closed once
 * in `dispose` (the `/dispatch` panel's reader since issue #57, moved here by issue #641). `snapshot()` reads the whole
 * fleet in one pass off those held connections; `pause`/`resume` flip the durable paused state on the same pool, and
 * `cancelActive` raises the CLI's cancel request on the same client, so a surface holding a reader holds no second
 * connection for its kill switch. `getWorkers` is EMPTY on Redis providers without CLIENT SETNAME, so an error or empty
 * list degrades to "unknown" rather than reporting zero live workers.
 *
 * Every module-level dependency it uses to talk to Valkey is injectable, defaulting to the real one, because this
 * factory had no test at all -- and that is exactly how it came to build its own single queue and do its own pausing
 * while the fleet-aware readers sat unused beside it. The kill switch is the last place a silent no-op should hide.
 * `fs` (issue #641) reads the local run index and the session store's chain counter; `paths.sessionsDir` (optional) is
 * the worker's `PI_SESSIONS_DIR` when it is on this host.
 *
 * Two behaviour options sit beside the seams (issue #641), both defaulting to the TUI's behaviour:
 *   - `readOnly` (default false): `snapshot()` issues NO Valkey write. The three reads that prune as they go (the
 *     registry's stale members, the run mirror's expired ids and its horizon, the held index's stale members) skip the
 *     stale entry the same and leave it for a pruning reader (the TUI, the worker). The console passes true, because
 *     a page view that writes is a read that needs a writer's care. Since issue #1036 it covers the queues too: every
 *     queue a read-only reader builds (the shared one, the pool's, a sandbox request queue) is built without BullMQ's
 *     meta write (`makeQueue`'s `metaWrite: false`), which until then wrote `bull:<queue>:meta` once per queue built,
 *     so reading a Valkey that held nothing left it holding the reader's queues. What it does NOT cover: `pause`,
 *     `resume`, `cancelActive` and a sandbox request are writes by definition, and they go through those same queues.
 *     Measured against BullMQ 5.80.4 on a queue with no meta key: a pause writes `paused` into a new meta hash and an
 *     entry on the events stream, a resume takes the field away again (which removes a hash that held nothing else)
 *     and adds its own entry; neither needs the constructor's two fields. A reader that is not read-only (the
 *     `/dispatch` panel's) builds its queues as before.
 *   - `activeLimit` (default 1, at most `ACTIVE_PER_QUEUE_MAX`): how many active jobs each queue is asked for. One is
 *     the TUI's old cost (it shows the first id); the console passes 50 to list them all.
 *
 * The waiting jobs are asked for per call, never per reader (issue #737): `snapshot({ waiting: true })` adds `waiting`,
 * the fleet's waiting jobs and why each waits (`readWaiting`), and `snapshot()` reads none and has no such field. One
 * reader serves every page of the console and its `/api/state`, and only the overview draws a waiting job, so a reader
 * built to read them would make the fleet, parked and config pages and every `/api/state` pay for a read none of them
 * draws. The read is shared by every call that asks: at most once per `WAITING_TTL_MS` for the same queues, caught as
 * a unit (`{ unreachable: true }`, no error text, kept for the window as a good read is), so a second overview tab
 * inside the window reads nothing. Its queues are every queue that EXISTS, not only the registry's: the registry's
 * first, then the keyspace discovery the planners use (kept for `WAITING_DISCOVERY_TTL_MS`, and served while the next
 * scan runs), so a stopped host's queued jobs are read, at most `WAITING_QUEUES_MAX` queues. Read-only whatever
 * `readOnly` says: it reads ids, scores, a job hash's short scalar fields and the worker's own hashes.
 */
export function createFleetReader(
  paths,
  {
    // The price tables, for a week whose runs a plan carried: without them the plans count as unread, and what such a week paid is not known.
    pricing = null,
    makeQueueFn = makeQueue,
    parseConnectionFn = parseConnection,
    redisFn = makeRedisClient,
    readLiveHostsFn = readLiveHosts,
    discoverHostQueuesFn = discoverHostQueuesReporting,
    // The env the deployment's dollar caps are read from (issue #501, part 7): the console's `deploymentEnv()`, whose
    // pointer reads the deployment's `.env`. Empty by default, so a test or a caller that passes none sees the
    // overlay's caps alone.
    dollarEnvFn = () => ({}),
    // Issue #1316: the same, read from the deployment's `.env` at each call, for this machine's own probes. A form sends the others back as
    // they are, so one drawn from the values of the console's start would drop a probe added since.
    probeEnvFn = dollarEnvFn,
    // Issue #964: this host's own queue for the kill switch (`deploymentOwnQueues` over the deployment's `.env`, which
    // each surface passes), none by default. Read at each press and each switch read; never the merged env above, whose
    // PI_WORKER_NAME can be this shell's rather than the one the worker service runs.
    ownQueueNamesFn = () => [],
    scanRecordsFn = scanRunRecords,
    nowFn = () => Date.now(),
    // Issue #1309: the console's rule for how many things need a person (`countNeeds`, console/pages.mjs), handed in so that this
    // reader keeps its answer and never a rule of its own.
    countNeedsFn = null,
    fs = nodeFs,
    readOnly = false,
    activeLimit = 1,
    // Issue #642: the kill switch's decision for `pause`/`resume` (`killSwitchPlan`'s shape: `({ paused }) => { refused }
    // | { urls, disagreement, context }`). The default is this reader's own Valkey alone, which is what `pause` did
    // before; a surface that knows its deployment passes the real plan (the TUI: `killSwitchPlan`, over the pointer),
    // so the two-Valkey refusal holds there exactly as it does for the tools.
    killSwitchPlanFn = null,
    // Issue #712: the published doctor results' read (`readDoctorResults`), a seam so a test hands rows without a Valkey.
    readDoctorResultsFn = readDoctorResults,
    // Issue #710: the panel's sandbox manifest verdict (`sandboxRetentionOf`, admin/src/sandbox-verdict.mjs), a seam
    // rather than an import because that module imports this one (`sandboxShellRefusal`), and the read model is
    // imported by modules held to a small graph (insights-assembly, write-plans). Null: `sandboxCheck` cannot tell, so
    // the run page keeps the command. The console passes the real one.
    sandboxRetentionFn = null,
    // Issue #1360: git over the folder of a run that could run again, `judgeRerun`'s two questions, a seam for a test.
    rerunFolderDeps = { localRepoProblemFn: localRepoProblem, gitDirtyFn: gitDirty },
    readSandboxInventoriesFn = readSandboxInventories,
    readSandboxSessionsFn = readSandboxSessions,
    requestSandboxEndFn = requestSandboxEnd,
    makeSandboxPrepareQueueFn = null,
    enqueueSandboxPreparationFn = null,
    readSandboxPreparationFn = null,
    // Issue #1293: each host's request queue (`pi-host-requests@<host>`, INT-HOST-REQUESTS), a seam as the sandbox one is.
    makeHostRequestsQueueFn = null,
    // Issue #842: one queue's pause or resume as a step, and a queue's close, each with its own end. Seams, so a test
    // with a queue that never answers does not wait out the real bounds.
    switchStepTimeoutMs = SWITCH_STEP_TIMEOUT_MS,
    closeTimeoutMs = QUEUE_CLOSE_TIMEOUT_MS,
    // Issue #942: another host's kept files over its artifacts channel (INT-ARTIFACTS-CHANNEL), and the wait before a
    // request a busy host refused is made again. Seams, so a test hands answers without a Valkey and waits for none.
    readHostArtifactsManifestFn = readHostArtifactsManifest,
    openHostArtifactTransferFn = openHostArtifactTransfer,
    // Issue #1271: a page of what another host keeps, and of what this host's own store does (`keptFiles`).
    readHostArtifactsListFn = readHostArtifactsList,
    listKeptFilesFn = listKeptFiles,
    artifactsWaitFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    artifactsSlotWaitMs = HOST_ARTIFACT_SLOT_WAIT_MS,
    // Issue #1405: how long one read of whether a request's images are still kept waits for other hosts, in all.
    requestImagesWaitMs = REQUEST_IMAGES_WAIT_MS,
    // Issue #1078: the deployment's allowed-model list as the worker reads it, for the trigger skew read's pool check
    // (`workerAllowedModelsOf`: the list, null where it is unset, undefined where it cannot be read). Asked at each
    // check, since the `.env` can change under a running console. None by default, so a reader that passes none judges
    // no job that carries a pool and says its check was incomplete.
    allowedModelsFn = () => undefined,
  } = {},
) {
  const prune = readOnly !== true;
  // Issue #1036: a read-only reader's queues write nothing by being built (`makeQueue`'s `metaWrite`).
  const metaWrite = readOnly !== true;
  const activePerQueue = Number.isSafeInteger(activeLimit) ? Math.min(Math.max(activeLimit, 1), ACTIVE_PER_QUEUE_MAX) : 1;
  // Every queue this reader holds is built `failFast`, so a read during an outage is refused rather than waiting in an
  // offline queue, and with a bound on each command (`consoleQueueConnection`, issue #842), so a read or a pause on a
  // Valkey that is connected and stopped answering ends at the bound rather than when it wakes. The price of the first: a client whose retries ran out has ended, an ended client never reconnects,
  // and BullMQ's connection promise stays as it settled. Held for the reader's whole life, that left every page that reads a
  // queue saying the Valkey could not be read, answering in 5 ms with the Valkey long back, until the process was restarted. A persistent
  // client is not the way out: BullMQ's `client` stays pending for as long as nothing answers, so a queue built during an
  // outage would make its reads wait rather than refuse. So a queue whose client ended is replaced the next time it is
  // asked for, which costs what its first read cost and judges the Valkey again.
  //
  // Never once the reader is disposed. Closing a queue ends its client too, so a read in flight across `dispose` would
  // build a new queue nobody closes, whose live client then holds the process past its stop.
  let disposed = false;
  const endedQueues = new WeakSet();
  const watched = (q) => {
    const ended = () => endedQueues.add(q);
    Promise.resolve(q?.client).then((client) => {
      if (client?.status === "end") ended();
      else client?.once?.("end", ended);
    }, ended);
    return q;
  };
  const stillOpen = (held, open) => {
    if (held && (disposed || !endedQueues.has(held))) return held;
    if (disposed) throw new Error("this fleet reader has been disposed");
    if (held) Promise.resolve().then(() => held.close()).catch(() => {});
    return watched(open());
  };
  const queue = watched(makeQueueFn(consoleQueueConnection(paths.valkeyUrl, parseConnectionFn), { metaWrite }));
  // Persistent, so it rides a restart out, which the queues above cannot. Bounded, or a read on it waits for as long as the
  // Valkey does not answer: one such read in a snapshot's `Promise.all` hung the page whole, and the watch pages read
  // nothing else. A command past the bound is gone unless it had reached the socket (`makeRedisClient`).
  // `freshContext`: refused at its start by a `.env` line, it would stay refused after the line is fixed. It also sends the
  // password that `.env` gives at each connect (issue #845), so a rotation reaches it at its next try. Not its URL, nor a
  // database Valkey refused, which it holds on to (`refusedDatabase` below says which, for the console's restart banner).
  const redis = redisFn(paths.valkeyUrl, { commandTimeoutMs: FLEET_COMMAND_TIMEOUT_MS, freshContext: true });
  // Without a listener ioredis prints a stack trace per reconnect attempt for as long as an outage lasts. Not a silent one:
  // a password that changed under this client refuses it alone, and this line is then the only place that says why.
  if (redis) onValkeyError(redis, "fleet reads", undefined, { quietly: true });
  const hostRequestQueues = new Map();
  const sandboxQueues = new Map();
  const sandboxQueue = (host) => {
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) throw new Error("a sandbox request needs a worker name");
    sandboxQueues.set(host, stillOpen(sandboxQueues.get(host), () => makeSandboxPrepareQueueFn(consoleQueueConnection(paths.valkeyUrl, parseConnectionFn), { host, metaWrite })));
    return sandboxQueues.get(host);
  };
  const watchStore = makeWatchStore(redis, { now: nowFn });
  // Issue #1356: what `requestTexts` read, by request id, `{ at, value }`, kept REQUEST_TEXTS_KEEP_MS.
  const requestTextsKept = new Map();
  // Issue #1357: what `answerBackCheck` read, by job id.
  const answerBackKept = new Map();
  // Issue #1360: what git said of a folder a run could run in again, by the question and the folder, for a live page's ticks.
  const folderKept = new Map();
  const folderSaid = (name, folder, ask, live) => {
    const key = `${name}\0${folder}`;
    const hit = folderKept.get(key);
    if (live && hit && nowFn() - hit.at < FOLDER_SAID_KEEP_MS) return hit.got;
    const got = ask();
    if (!hit && folderKept.size >= 64) folderKept.delete(folderKept.keys().next().value);
    folderKept.set(key, { at: nowFn(), got });
    return got;
  };
  // The audit row of each answer this console queued, by its job, for the page that says the answer (`answerRecorded`).
  const answerRows = new Map();
  const watch = { ...watchStore,
    async listSources() {
      let config;
      try { config = JSON.parse(fs.readFileSync(paths.triggersPath, "utf8")); } catch (err) {
        // A triggers file that does not exist holds no source (issue #988), as it holds no rule (`listRules`).
        if (err?.code === "ENOENT") return [];
        // One word per case (issue #988): read and refused does not load; a read that failed is unreadable.
        throw watchConfigurationError(fileCaseOfError(err) === "unreadable" ? "unreadable" : "invalid");
      }
      const sources = config.watchSources ?? {};
      // Issue #1359: how each is read where it is pulled (a file, journald or Loki), by its kind alone: the path, the unit and the
      // address stay in the file, as its secret's name does.
      const listed = Object.entries(sources).slice(0, 256).map(([id, source]) => (source?.health ? { id, project: source.project, maxPerDay: source.maxPerDay, health: { everyMinutes: source.health.intervalMinutes, targets: Array.isArray(source.health.targets) ? source.health.targets.length : 0 } } : { id, verify: source.verify, ...(["alertmanager", "sentry"].includes(source?.format) && { format: source.format }), maxBodyBytes: source.maxBodyBytes, maxPerDay: source.maxPerDay, ...(["file", "journald", "loki"].includes(source?.pull?.kind) && { pull: source.pull.kind }) })); // A health source (issue #1316) is measured here: no signature, no delivery.
      // Alerts past the 100 one delivery may bring (#1323), which the receiver counts by source.
      const leftOut = listed.some((s) => s.format !== undefined) ? await watchStore.leftOut() : {};
      return listed.map((s) => (Object.hasOwn(leftOut, s.id) ? { ...s, leftOut: leftOut[s.id] } : s));
    },
    async listRules() {
    const configured = readTriggers({ triggersPath: paths.triggersPath, fs });
    if (configured.invalid || configured.unreadable) throw watchConfigurationError(configured.unreadable ? "unreadable" : "invalid");
    const rules = (configured.triggers ?? []).filter((t) => t.type === "watch");
    const observed = await watchStore.listRules();
    const merged = new Map(observed.map((r) => [r.id, r]));
    for (const rule of rules) merged.set(rule.id, { ...merged.get(rule.id), ...rule });
    return [...merged.values()];
  } };

  // EVERY named host drains a queue of its own, so the four things this reader does with a queue -- count, list
  // schedulers, pause, resume -- have to span them. Doing it here rather than through the fleet-aware one-shots above
  // because this reader is connection-first: it holds its clients for its whole life and a per-tick open/close of N
  // queues is the quiet load a dashboard must not add.
  const pool = new Map([[queue.name, queue]]);
  // The pool's queue for `name`: the one held, or a new one where it has none or the held one's client ended.
  const queueNamed = (name) => {
    pool.set(name, stillOpen(pool.get(name), () => makeQueueFn(consoleQueueConnection(paths.valkeyUrl, parseConnectionFn), { name, metaWrite })));
    return pool.get(name);
  };
  // The last set we successfully resolved. On an unreachable registry the fleet does NOT shrink to the shared queue:
  // that would silently pause half a deployment and print success, which is the failure this whole surface exists to
  // prevent. We keep what we last saw and mark the snapshot degraded instead.
  let lastNames = [queue.name];
  let fleetDegraded = null;
  // Whether `fleetDegraded` is a registry read in part (issue #1062), not one that could not be read.
  let fleetPartial = false;
  // Issue #1036, each of the last registry read. `fleetError`: the code Valkey answered the registry's index with, or
  // null (a read that got no answer has none). `fleetUnread`: the hosts of a read in part whose rows were not read,
  // `[{ name, error }]`, the code Valkey answered the row with or null. `fleetUnasked`: one of them has no last row
  // here, so its queue is in no set this reader asks (`lastNames` holds the queues of the rows read and of the rows
  // kept): the lists that go queue by queue are then floors, as while the registry was never read.
  let fleetError = null;
  let fleetUnread = [];
  let fleetUnasked = false;
  // The registry rows last read (issue #596, phase 3): each live host's published budget and what its jobs hold, for
  // the PROJECTS view's size suggestions and its budget line. Kept like `lastNames` on an unreachable registry.
  let lastHosts = [];
  // When `lastHosts` was read (issue #737), on the reader's clock, or null before the first read: a sibling rather than a
  // property of the array, because `lastHosts` is reassigned on every good read and a property on it would go with it.
  // The snapshot's `hostsReadAt`, so a surface drawing the rows of a registry it could not read this tick says how old
  // they are.
  let lastHostsAt = null;
  // When the last registry read ended (issue #1072), answered or not, on the reader's clock; null before the first.
  // `knownSilent` asks it, so a verdict the reader holds goes stale rather than standing for ever.
  let fleetReadAt = null;

  // THE REGISTRY AS ONE READ SAW IT (issue #1036): what `fleetRead` hands its caller beside the queues, frozen, the
  // eight values above as that read left them. A snapshot is assembled over many awaits, and until this it read the
  // reader's own variables at the end of them, where another call's registry read may have written since, or be half
  // way through writing: the read reset `fleetUnread` and `fleetUnasked`, awaited the consumers' health, and only then
  // set them, so a snapshot assembled in that gap said `registryReadInPart: true` with `unreadHosts: []`, the running
  // jobs whole and the schedule list whole, while the host it had not read was named by nobody (60 to 81 of 450 answers
  // of /api/state on a console with two pages open). The rows of the tests published no `consumers`, so that await did
  // no I/O and none saw it; every real worker's row publishes them. Two rules now. NOTHING IS WRITTEN BEFORE THE LAST
  // AWAIT: the registry and the consumers' health are read first, and the eight are then set together with nothing
  // awaited between, so the reader's state is whole at every instant another call can look. AND AN ANSWER BUILT OVER
  // AWAITS READS ITS OWN VIEW, never the variables: the queues a snapshot asked are the ones its own read named, so its
  // marks must be that read's too, or a read that was whole could vouch for a snapshot whose queue set was short.
  const fleetView = () => Object.freeze({ names: lastNames, degraded: fleetDegraded, partial: fleetPartial, error: fleetError, unread: fleetUnread, unasked: fleetUnasked, hosts: lastHosts, hostsAt: lastHostsAt });
  const fleetRead = async () => {
    const fleet = await readLiveHostsFn(redis, { timeoutMs: FLEET_READ_TIMEOUT_MS, prune }).catch((err) => ({
      unreachable: err?.message ?? String(err),
    }));
    const answered = !fleet?.unreachable && Array.isArray(fleet?.hosts);
    // The last await of this read: the health of the consumers the rows it read publish, one bounded round trip per
    // queue they name. From here to the return nothing is awaited.
    // Issue #1422: and which of them hold their new jobs for their own disk, one read for all. Not read is no hold said.
    const [health, holds] = answered ? await Promise.all([readConsumerStatus(redis, fleet.hosts, { now: nowFn }), readDiskHolds(redis, fleet.hosts, { timeoutMs: CONSUMER_READ_TIMEOUT_MS })]) : [null, null];
    const fresh = answered ? fleet.hosts.map((h, i) => ({ ...h, consumerHealth: withDiskHold({ state: health[i].state, rows: health[i].rows }, holds?.find((row) => row.host === h.name)) })) : null;
    if (!answered) {
      fleetDegraded = fleet?.unreachable ?? "registry unreadable";
      fleetPartial = false;
      fleetError = fleet?.unreachable ? replyCodeOf(fleet.error) : null;
      fleetUnread = [];
      fleetUnasked = false;
      lastHosts = lastHosts.map((h) => ({ ...h, consumerHealth: { state: "unknown", rows: [] } }));
    } else if (fleet.incomplete) {
      // Read in part (issue #1062): the registry is still degraded, in its own words, since a host whose row was not
      // read may have a queue the set lacks. The rows that were read are not thrown away: they replace their own last
      // rows, a host whose row was not read keeps its last row, its health unknown, and the set is the queues of both.
      // Keeping the last set alone made a console whose first read was partial switch the shared queue only,
      // where the CLI's switch reached every host it read. `lastHostsAt` (`hostsReadAt`) is this read's instant, since
      // the rows it read are of now, and each kept row is marked `notRead`, so a surface that dates a row
      // (`dispatch_hosts`' beat) never dates a kept one by this read.
      // Only a host whose row did not answer is kept (`unreadHosts`): one whose row answered empty was pruned and is
      // gone, as a whole read drops it, and so is one no longer in the index. A reader handed in without the list keeps
      // every last row it did not read now.
      const unreadNames = Array.isArray(fleet.unreadHosts) ? new Set(fleet.unreadHosts) : null;
      const kept = lastHosts.filter((h) => !fresh.some((f) => f.name === h.name) && (unreadNames === null || unreadNames.has(h.name))).map((h) => ({ ...h, consumerHealth: { state: "unknown", rows: [] }, notRead: true }));
      // Issue #1036: the hosts not read, by name, with the code of a row Valkey answered with an error. One with no
      // last row is in no row of `lastHosts`, so until now nothing named it; and its queue is not asked. A listing
      // that says it is not whole without saying which rows leaves that unknown, which is the same floor.
      const unread = unreadHostsOf(fleet);
      fleetDegraded = fleet.incomplete;
      fleetPartial = true;
      fleetError = null;
      fleetUnread = unread;
      fleetUnasked = unreadNames === null || unread.some((u) => !kept.some((h) => h.name === u.name));
      lastNames = unionQueueNames(fleetQueueNames(fresh), fleetQueueNames(kept));
      lastHosts = [...fresh, ...kept].sort((a, b) => String(a.name).localeCompare(String(b.name)));
      lastHostsAt = nowFn();
    } else {
      fleetDegraded = null;
      fleetPartial = false;
      fleetError = null;
      fleetUnread = [];
      fleetUnasked = false;
      lastNames = fleetQueueNames(fleet.hosts);
      lastHosts = fresh;
      lastHostsAt = nowFn();
    }
    fleetReadAt = nowFn();
    // A host that left keeps its queue open until dispose. Closing it here would race a pause already in flight
    // against it, and an idle BullMQ Queue costs one connection -- cheaper than that race.
    return { queues: lastNames.map(queueNamed), view: fleetView() };
  };
  // The queues alone, for a caller that reads none of the registry's state after it.
  const fleetQueues = async () => (await fleetRead()).queues;

  // ANOTHER HOST'S KEPT FILES (issue #942, INT-ARTIFACTS-CHANNEL). The files of a forge run stay on the host that ran it
  // (INT-ARTIFACTS-STORE-CONTRACT); this console asks that host over its artifacts channel on the deployment's own
  // Valkey, the manifest for the card and a file a chunk at a time for `/api/artifact`. Only a host in the live
  // registry is asked, so a stopped one costs no wait. How many files this reader is fetching from other hosts now:
  // one reader serves every request of a console, so this is the console's count (`HOST_ARTIFACT_TRANSFERS_MAX`).
  // A request past it waits for a transfer to end rather than being refused at once: a run page draws every image it
  // kept, and a browser asks for them together, more than four at a time (measured: six), so a refusal broke the
  // thumbnails past the fourth. The wait is bounded (`HOST_ARTIFACT_SLOT_WAIT_MS`), and so is the line
  // (`HOST_ARTIFACT_SLOT_WAITERS_MAX`); past either the request is refused as before.
  let hostTransfers = 0;
  const transferWaiters = [];
  // Resolves true with a slot taken, or false: the line is full, or no slot came free in time.
  const takeTransferSlot = () => {
    if (hostTransfers < HOST_ARTIFACT_TRANSFERS_MAX) {
      hostTransfers += 1;
      return Promise.resolve(true);
    }
    if (transferWaiters.length >= HOST_ARTIFACT_SLOT_WAITERS_MAX) return Promise.resolve(false);
    return new Promise((resolve) => {
      const waiter = { resolve: null };
      const timer = setTimeout(() => {
        const at = transferWaiters.indexOf(waiter);
        if (at !== -1) transferWaiters.splice(at, 1);
        resolve(false);
      }, artifactsSlotWaitMs);
      waiter.resolve = () => {
        clearTimeout(timer);
        resolve(true);
      };
      transferWaiters.push(waiter);
    });
  };
  // A transfer's end hands its slot to the first waiter, so the count only falls when nobody waits.
  const releaseTransferSlot = () => {
    const next = transferWaiters.shift();
    if (next) next.resolve();
    else hostTransfers -= 1;
  };
  // Whether `host` is in the registry's rows, read afresh, within `ms` where a caller has a deadline (the last rows
  // past it, as `runById` reads them).
  const hostLive = async (host, ms = null) => {
    const reading = fleetRead().catch(() => null);
    const read = ms === null ? await reading : await withTimeout(reading, ms, null);
    return (read ? read.view.hosts : lastHosts).some((h) => h.name === host);
  };
  // One request of the channel, made again after each of `waits` while the host answers that it is busy, and not once
  // `stopped()` says the caller has gone. A reader that throws, which the channel's never does, is a host that did not
  // answer.
  const askHost = async (ask, waits, stopped = () => false) => {
    const once = async () => { try { return await ask(); } catch { return { error: "host-unavailable" }; } };
    let got = await once();
    for (const ms of waits) {
      if (got?.error !== "host-busy" || stopped()) break;
      await artifactsWaitFn(ms);
      if (stopped()) break;
      got = await once();
    }
    return got;
  };
  // This console's own host, by the name its worker gives itself. A link that names it means its store and no other's.
  const selfHostOf = () => doctorSelfName(dollarEnvFn() ?? {});
  // Issue #1271: what a run's record says of the files its request named, `{ images, host }`, null where it shows none, or
  // `{ unread: true }` where that cannot be told. The record counts them and never names one (`requestRecordOf`).
  const requestAsksOf = (record) => {
    if (fromNewerRelease(record)) return { unread: true };
    const images = requestRecordOf(record?.request)?.images ?? 0;
    return images === 0 ? null : { images, host: typeof record.host === "string" ? record.host : null };
  };
  // The same of the run's LATEST attempt. Each attempt writes a record on the host it ran on, and that host's own is read before
  // the fleet's mirror (`readRunById`), so the host of the first attempt holds one that knows nothing of a request the second
  // made elsewhere. So a record of this host is held beside the mirror's, and the later attempt's counts. A mirror that gives no
  // record leaves this host's as it is: a fleet of one host opens what it kept with its Valkey away.
  const latestAsksOf = async (jobId, record, within = null) => {
    if (typeof record?.jobId !== "string" || typeof jobId !== "string" || !RUN_ID_RE.test(jobId) || !redis) return requestAsksOf(record);
    if (typeof record.host === "string" && record.host !== selfHostOf()) return requestAsksOf(record);
    const mirrored = await readMirroredRecord(redis, sanitizeJobId(jobId), { timeoutMs: typeof within === "function" ? within(RUN_MIRROR_READ_MS) : RUN_MIRROR_READ_MS, tellUnread: true });
    const later = mirrored !== UNREAD_RECORD && mirrored !== UNREADABLE_RECORD && (mirrored?.attempt ?? 1) > (record.attempt ?? 1);
    return requestAsksOf(later ? mirrored : record);
  };
  // Whether the manifest host `at` keeps leaves open which of its files a request named, although `asks` says one did: null,
  // or why. Its own marks are an account of the attempt that ran there. They settle it for a record of that same host. A
  // record of another host's attempt shows images this one may hold a copy of, and nothing says which, so all of it is an
  // operator's; and so it is where the record is there and could not be read.
  const requestDoubtOf = (asks, at, manifest) => {
    if (asks?.unread === true) return "record";
    return !asks || (asks.host === at && manifest.files.some((f) => f.request === true)) ? null : "images";
  };
  // A run's manifest as `keptFilesOf` answers it: who may see each file, by the marks and the record both. `clockAhead` where it
  // was written at a time that is still to come, so its times are not to be believed.
  const keptFactsOf = (manifest, asks, at) => {
    const doubt = requestDoubtOf(asks, at, manifest);
    return {
      ...(doubt === null ? artifactFilesOf(manifest) : { files: [], requestFiles: manifest.files, requestDoubt: doubt }),
      dropped: manifest.dropped, keepUntil: manifest.keepUntil, ...(keptAhead(manifest.createdAt, nowFn()) ? { clockAhead: true } : {}),
    };
  };
  // The card's read of run `jobId`'s manifest from `host`, under the caller's deadline (`within`, as `runById` takes
  // it): `{ state, counts, host, ... }` in the five states, with `why` for `elsewhere`.
  const hostArtifacts = async (jobId, counts, host, within, asks, subject = { jobId }) => {
    const bounded = typeof within === "function";
    if (!(await hostLive(host, bounded ? within(Infinity) : null))) return { state: "elsewhere", counts, host, why: "not-running" };
    const ask = () => readHostArtifactsManifestFn({ redis, host, ...subject, ...(bounded ? { timeoutMs: within(ARTIFACTS_READ_MS) } : {}) });
    // One more try where a busy host leaves the page time for it; a file's transfer tries more (`hostArtifactFile`).
    const got = await askHost(ask, !bounded || within(Infinity) > HOST_ARTIFACT_BUSY_WAITS_MS[0] ? HOST_ARTIFACT_BUSY_WAITS_MS.slice(0, 1) : []);
    const manifest = got?.manifest;
    if (manifest && manifest.jobId === jobId && Array.isArray(manifest.files)) return { state: "kept", counts, ...keptFactsOf(manifest, asks, host), host };
    if (got?.missing === true) return { state: "expired", counts, host };
    if (got?.error === "host-busy") return { state: "elsewhere", counts, host, why: "busy" };
    if (got?.error === "host-unavailable") return { state: "elsewhere", counts, host, why: "no-answer" };
    return { state: "unreadable", counts, host };
  };

  // Run `jobId`'s kept files, for the run page (`artifacts`, where each state is told) and for a request's images below.
  // Two hosts can each keep files of one run, an attempt's each. `named` (issue #1271) is the host the caller's link names: its
  // store is read and no other, whatever the record says was kept, and every answer names it. Without one, this host's store
  // comes first and then the record's host, as before. `recordUnread` says that `record` is none, since it could not be read.
  // `ofQuestion` (issue #1704): `jobId` names the pictures of an automation's question (`askPicturesIdOf`), which no run's record speaks of.
  const keptFilesOf = async (jobId, record, { within = null, ask = true, named = null, recordUnread = false, ofQuestion = false } = {}) => {
    const only = typeof named === "string" && WORKER_NAME_RE.test(named) ? named : null;
    const counts = recordedArtifacts(record?.artifacts);
    if (only === null && counts === null) return null;
    if (only === null && counts.kept === 0) return { state: "dropped", counts };
    const host = only ?? (typeof record?.host === "string" && record.host !== "" ? record.host : null);
    const where = only === null ? {} : { host: only };
    try {
      const self = selfHostOf();
      const asks = ofQuestion ? null : recordUnread ? { unread: true } : await latestAsksOf(jobId, record, within);
      const subject = ofQuestion ? { ask: jobId } : { jobId };
      const dir = ofQuestion ? askPicturesDirOf(jobId) : typeof jobId === "string" && RUN_ID_RE.test(jobId) ? artifactRunDirOf(jobId) : null;
      if (dir === null) return { state: "unreadable", counts, ...where };
      if (only !== null && only !== self) return ask === false ? { unasked: true } : await hostArtifacts(jobId, counts, only, within, asks, subject);
      if (typeof paths.artifactsDir !== "string") return { state: "unreadable", counts, ...where };
      let text;
      try {
        text = readBoundedFile(join(paths.artifactsDir, dir, ARTIFACTS_MANIFEST), ARTIFACTS_MANIFEST_MAX_BYTES);
      } catch (error) {
        if (error?.code !== "ENOENT") return { state: "unreadable", counts, ...where };
        if (host === null || host === self) return { state: "expired", counts, ...where };
        return ask === false ? { unasked: true } : await hostArtifacts(jobId, counts, host, within, asks, subject);
      }
      const manifest = text === null ? null : artifactsManifestOf(text);
      if (manifest === null || manifest.jobId !== jobId) return { state: "unreadable", counts, ...where };
      return { state: "kept", counts, ...keptFactsOf(manifest, asks, self), ...where };
    } catch {
      return { state: "unreadable", counts, ...where };
    }
  };
  // Issue #1706: the files a run read, off its transcript, kept by its cursor between two looks.
  const transcriptFiles = makeTranscriptFiles({ transcriptSince: (jobId, after) => readTranscriptSince(redis, jobId, after, { timeoutMs: FLEET_READ_TIMEOUT_MS }) });
  // One run's record, for `runById`.
  // `timeoutMs` (issue #988) is the mirror read's bound where a caller names one (a page hands it what is left of its
  // deadline), `readRunById`'s own otherwise. `within` is the caller's deadline as a function (a bound's own, or what
  // is left when that is sooner), for the two reads that follow the mirror's where a host is asked for its own
  // history, one after the other: with it each ends inside the caller's time, and this answers in its own words (the
  // host is not available, or could not provide the record) where the caller would otherwise have to say something
  // of its own. The registry's read is the reader's shared one and keeps its bound: a caller whose time ends first
  // goes on with the hosts last seen, which is what that read leaves when the registry does not answer.
  const runByIdRead = async (jobId, { historyHost = null, timeoutMs, within = null } = {}) => {
    const local = await readRunById(redis, { logsDir: paths.logsDir, jobId, fs, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
    if (local.record || local.invalid || !historyHost) return local;
    const bounded = typeof within === "function";
    // This read's own view of the registry (issue #1036), under the page's deadline where one is handed (issue #988):
    // past it the hosts are the last rows read, as before.
    const read = bounded ? await withTimeout(fleetRead(), within(Infinity), null) : await fleetRead();
    const hosts = read ? read.view.hosts : lastHosts;
    if (!hosts.some((h) => h.name === historyHost)) return { unreadable: "the host holding this run is not available" };
    const got = await readHostHistory({ redis, host: historyHost, query: { id: jobId }, ...(bounded ? { timeoutMs: within(HOST_HISTORY_READ_MS) } : {}) });
    if (got.record?.jobId === jobId) return { record: shownRecord(got.record), source: "host" };
    // Issue #1271: that host read its history and holds no such run either, which is not that it could not say.
    return local.missing === true && got.missing === true ? { missing: true } : { unreadable: "the host could not provide this run's record" };
  };
  // What the file route is told of run `jobId`'s record before it serves a file of `host` (null: this one) to anyone but an
  // operator (`requestAsksOf`; null too where no host has a record any more). One question at a time to a host: its history
  // answers one, and a page of pinned images asks for several at once. Never throws.
  const recordTurns = new Map();
  const requestAsksRead = async (jobId, host) => {
    try {
      if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return null;
      const historyHost = typeof host === "string" && host !== selfHostOf() ? host : null;
      const read = () => runByIdRead(jobId, { historyHost });
      let run;
      if (historyHost === null) run = await read();
      else {
        const turn = (recordTurns.get(historyHost) ?? Promise.resolve()).then(read);
        const over = turn.catch(() => {});
        recordTurns.set(historyHost, over);
        over.then(() => { if (recordTurns.get(historyHost) === over) recordTurns.delete(historyHost); });
        run = await turn;
      }
      return run?.record ? await latestAsksOf(jobId, run.record) : run?.missing === true ? null : { unread: true };
    } catch {
      return { unread: true };
    }
  };

  // Issue #1271: one page of every file the deployment's hosts keep, for `keptFiles` below, which says what it answers.
  // Reads of the same page asked for while one is being made share it, an operator's apart from anyone else's: a host
  // makes one list at a time, so two tabs opening together would otherwise have the second told that it is busy.
  const keptReading = new Map();
  // Disk calls of this console's own list that never returned (`listKeptFiles`), for as long as the console runs.
  const keptStuck = new Map();
  const keptFilesRead = async ({ after, operator, within }) => {
    // One clock for the whole page, this console's: every host orders by it, so that a host whose clock is ahead tops nothing.
    const asOf = nowFn();
    const bounded = (ms) => (typeof within === "function" ? within(ms) : ms);
    const self = doctorSelfName(dollarEnvFn() ?? {});
    const late = Symbol("late");
    const got = await withTimeout(fleetRead().catch(() => null), bounded(FLEET_READ_TIMEOUT_MS), late);
    const view = got === late || got === null ? null : got.view;
    // Every host the registry names, one whose row did not answer too: its channel is asked by its name alone.
    const known = [...(view?.hosts ?? lastHosts).map((h) => h?.name), ...(view?.unread ?? []).map((u) => u?.name)];
    const others = [...new Set(known)].filter((h) => typeof h === "string" && h !== self && WORKER_NAME_RE.test(h)).sort((a, b) => a.localeCompare(b));
    const own = async () => {
      if (typeof paths.artifactsDir !== "string") return { why: "unreadable" };
      try {
        const list = await withTimeout(listKeptFilesFn({ storeDir: paths.artifactsDir, limit: KEPT_FILES_PAGE, after, operator, asOf, stuck: keptStuck }), bounded(ARTIFACTS_READ_MS), late);
        return list === late ? { why: "no-answer" } : { list };
      } catch { return { why: "unreadable" }; }
    };
    const theirs = async (host, n) => {
      if (n >= KEPT_FILES_HOSTS_MAX) return { why: "not-asked" };
      const answer = await askHost(() => readHostArtifactsListFn({ redis, host, limit: KEPT_FILES_PAGE, after, operator, asOf, timeoutMs: bounded(ARTIFACTS_READ_MS) }), HOST_ARTIFACT_BUSY_WAITS_MS, () => bounded(Infinity) <= HOST_ARTIFACT_BUSY_WAITS_MS[0]);
      if (answer?.list) return { list: answer.list };
      return { why: { "host-busy": "busy", "host-unavailable": "no-answer", "host-earlier": "earlier" }[answer?.error] ?? "unreadable" };
    };
    const names = [self, ...others];
    const answers = await Promise.all([own(), ...others.map(theirs)]);
    const hosts = names.map((name, i) => {
      const { list, why } = answers[i];
      return { name, self: i === 0, ...(list ? { state: "read", cut: list.cut, unread: list.unread, ahead: list.ahead } : { state: "unread", why }) };
    });
    // Each host sent its own first page behind the cursor, so the first page of them all is in what they sent.
    const all = answers.flatMap(({ list }, i) => (list ? list.entries.filter((e) => operator || e.request !== true).map((e) => ({ ...e, host: names[i], ...(keptAhead(e.at, asOf) ? { ahead: true } : {}) })) : []));
    all.sort((a, b) => keptOrder(a, b, asOf) || a.host.localeCompare(b.host));
    let end = Math.min(KEPT_FILES_PAGE, all.length);
    // Two hosts can keep one always-on automation's page under one name and time. The cursor cannot tell them apart, so they
    // are on one page together.
    while (end > 0 && end < all.length && keptOrder(all[end - 1], all[end], asOf) === 0) end += 1;
    const entries = all.slice(0, end);
    const last = entries.at(-1);
    const more = end < all.length || answers.some(({ list }) => list?.more === true);
    // Hosts with files of runs in the window every page reads that the registry does not name now: not asked, and named.
    let stopped = [];
    try {
      const w = await withTimeout(wideRuns(), bounded(FLEET_READ_TIMEOUT_MS), null);
      stopped = [...new Set((w?.runs ?? []).filter((r) => (recordedArtifacts(r?.artifacts)?.kept ?? 0) > 0).map((r) => r.host))].filter((h) => typeof h === "string" && WORKER_NAME_RE.test(h) && !names.includes(h)).sort((a, b) => a.localeCompare(b));
    } catch { /* the page's fixed sentence says that a host not running is not asked */ }
    return {
      requestFiles: operator,
      entries,
      next: more && last ? { at: last.at, ...(Object.hasOwn(last, "run") ? { run: last.run } : { resident: last.resident }), name: last.name } : null,
      hosts,
      stopped,
      registry: view === null || (view.degraded !== null && view.partial !== true) ? "unread" : view.unasked === true && (view.unread ?? []).length === 0 ? "partial" : "read",
    };
  };

  // Issue #1405: what `requestImages` heard of each run from another host, `{ at, value }`, the newest last.
  const requestImagesHeard = new Map();

  // A resident's pages manifest on this host's disk (issue #1162): `{ manifest }`, `{ absent: true }` (no store, no
  // folder or no manifest), or `{ unreadable: true }`. The store's folder and the resident's are each `lstat`ed and must be
  // plain folders, the manifest read without following a link, bounded, and named for the resident. Never throws.
  const localResidentPages = (resident) => {
    const rel = residentPagesDirOf(resident);
    if (rel === null || typeof paths.artifactsDir !== "string") return { absent: true };
    try {
      if (!nodeFs.lstatSync(join(paths.artifactsDir, RESIDENT_PAGES_STORE)).isDirectory() || !nodeFs.lstatSync(join(paths.artifactsDir, rel)).isDirectory()) return { unreadable: true };
      const text = readBoundedFile(join(paths.artifactsDir, rel, ARTIFACTS_MANIFEST), ARTIFACTS_MANIFEST_MAX_BYTES);
      const manifest = text === null ? null : residentPagesManifestOf(text);
      return manifest !== null && manifest.resident === resident ? { manifest } : { unreadable: true };
    } catch (error) {
      return error?.code === "ENOENT" ? { absent: true } : { unreadable: true };
    }
  };

  // Why a run's kept file is refused to anyone but an operator, or null for one that is the reviewer's too: its own mark, or
  // what the record leaves open (`requestDoubtOf`, by `asks`). The one rule of both file readers below.
  const operatorsOf = (entry, manifest, asks, at) => {
    if (entry.request === true) return { operators: true, ...(manifest.requestUnread === true ? { requestUnread: true } : {}) };
    const doubt = requestDoubtOf(asks, at, manifest);
    return doubt === null ? null : { operators: true, requestDoubt: doubt };
  };
  // One file of a folder of this host's store whose manifest must name `id`: `artifactFile`'s answers, of a run's folder and of a week's picture.
  const storedFile = (dir, id, name, { operator = false, asks = null } = {}) => {
    try {
      if (dir === null || typeof name !== "string" || !ARTIFACT_NAME_RE.test(name) || typeof paths.artifactsDir !== "string") return { missing: true };
      let text;
      try {
        text = readBoundedFile(join(paths.artifactsDir, dir, ARTIFACTS_MANIFEST), ARTIFACTS_MANIFEST_MAX_BYTES);
      } catch (error) {
        return error?.code === "ENOENT" ? { missing: true } : { unreadable: true };
      }
      const manifest = text === null ? null : artifactsManifestOf(text);
      if (manifest === null || manifest.jobId !== id) return { unreadable: true };
      const entry = manifest.files.find((f) => f.name === name);
      if (!entry) return { missing: true };
      const refused = operator === true ? null : operatorsOf(entry, manifest, asks, selfHostOf());
      if (refused !== null) return refused;
      let bytes;
      try {
        bytes = readBoundedFile(join(paths.artifactsDir, dir, ARTIFACTS_FILES_DIR, entry.name), entry.size, { raw: true });
      } catch (error) {
        return error?.code === "ENOENT" ? { missing: true } : { unreadable: true };
      }
      if (bytes === null || bytes.length !== entry.size) return { unreadable: true };
      return { bytes, type: entry.type, name: entry.name };
    } catch {
      return { unreadable: true };
    }
  };
  // One kept file from `host`'s store over its artifacts channel, for `hostArtifactFile` (a run's, `{ jobId }`) and
  // `hostResidentPageFile` (a resident's page, `{ resident }`, issue #1162) and `hostWeekPictureFile` (a week's picture, `{ week }`) and `hostAskPictureFile` (one of an automation's question, `{ ask }`): their answers, a resident's manifest held to
  // naming the resident, and a host from before the channel's resident kind `{ unavailable: "earlier" }`. A file the
  // manifest marks as a request's (issue #1405) is `{ operators: true }` unless `operator`, before a chunk is asked for.
  const hostFile = async (subject, name, host, { operator = false, asks = null } = {}) => {
    if (typeof name !== "string" || !ARTIFACT_NAME_RE.test(name) || typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { missing: true };
    const resident = typeof subject.resident === "string";
    let self;
    try { self = doctorSelfName(dollarEnvFn() ?? {}); } catch { return { unreadable: true }; }
    if (host === self) return { missing: true };
    if (!(await takeTransferSlot())) return { unavailable: "full" };
    let transfer = null;
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      releaseTransferSlot();
      try { if (typeof transfer?.close === "function") Promise.resolve(transfer.close()).catch(() => {}); } catch { /* closed either way */ }
    };
    try {
      if (!(await hostLive(host))) { close(); return { unavailable: "not-running" }; }
      const got = await askHost(() => readHostArtifactsManifestFn({ redis, host, ...subject }), HOST_ARTIFACT_BUSY_WAITS_MS);
      const manifest = got?.manifest;
      const named = resident ? manifest?.resident === subject.resident : manifest?.jobId === (subject.week ?? subject.ask ?? subject.jobId);
      if (!manifest || !named || !Array.isArray(manifest.files)) {
        close();
        if (got?.missing === true) return { missing: true };
        if (got?.error === "host-busy") return { unavailable: "busy" };
        if (got?.error === "host-unavailable") return { unavailable: "no-answer" };
        if (got?.error === "host-earlier") return { unavailable: "earlier" };
        return { unreadable: true };
      }
      const entry = manifest.files.find((f) => f?.name === name);
      if (!entry) { close(); return { missing: true }; }
      const refused = operator === true || resident ? null : operatorsOf(entry, manifest, asks, host);
      if (refused !== null) { close(); return refused; }
      transfer = await openHostArtifactTransferFn({ redis, host, ...subject });
      if (typeof transfer?.chunk !== "function") { close(); return { unavailable: "no-answer" }; }
      const chunk = (offset) => askHost(() => transfer.chunk({ name: entry.name, sha256: entry.sha256, offset, ...(entry.request === true ? { operator: true } : {}) }), HOST_ARTIFACT_BUSY_WAITS_MS, () => closed);
      return { entry: { name: entry.name, type: entry.type, size: entry.size, sha256: entry.sha256 }, chunk, close };
    } catch {
      close();
      return { unreadable: true };
    }
  };

  // One job by id across the fleet's queues (the first that knows it): the Job, null when no queue holds it, or undefined
  // when that cannot be said. Its `.data` stays with the caller in this file. The queues are the by-id lookup's
  // (`lookUp`: the registry's and the queues that exist), never the per-tick registry set, so a host that left the
  // registry still has its queue asked (issue #710). A set that is not whole (the registry or the keyspace scan unread,
  // the set cut, or no scan since the question) turns "no queue holds it" into undefined, which the checks report as
  // unreachable, so the page falls back to the record alone. `lookup` is the question's (`lookUp`: a live load's, or a
  // request's shared one). Bounded by twice the read timeout in all.
  const retainedJob = async (jobId, lookup) => {
    const ask = async ({ queues, whole }) => {
      for (const q of queues) {
        if (typeof q?.getJob !== "function") continue;
        const job = await q.getJob(jobId);
        if (job && !leftBehind(job)) return job;
      }
      return whole ? null : undefined;
    };
    const found = (job) => (job ? true : job === null ? false : null);
    return withTimeout(lookUp(ask, found, { ...questionOf(lookup), key: jobId }), 2 * FLEET_READ_TIMEOUT_MS, undefined);
  };

  // The KILL SWITCH's set, which is not the per-tick set. A registry row is a lease that expires ninety seconds after a
  // host stops writing, while that host's queue and its paused flag are permanent -- so pausing off the registry alone
  // misses a host that has gone quiet but is still draining, and resuming off it leaves that host's queue paused
  // forever with nothing able to name it. The union adds a SCAN of BullMQ's own meta keys, which is far too expensive
  // for a reader that runs every second and entirely affordable for a keypress. `{ names, incomplete }`: the union's
  // names, and whether the scan behind them read the whole keyspace (issue #737: `SWITCH_SCAN_INCOMPLETE`, or null).
  // Names only: a queue is built for a name when it is flipped or read, never for every name a scan returns.
  //
  // With this host's own queue (issue #964, `ownQueueNamesFn`, the deployment `.env`'s PI_WORKER_NAME, read at each
  // call): a console started while Valkey did not answer knows `pi-jobs` alone, and its kill switch paused that queue
  // and no other. Only on the Valkey the kill switch's plan names as the deployment's (`ownHere`): on a disagreement
  // this reader's may be the shell's, where no worker of this host drains, and the `.env`'s gets it through
  // `setQueuePaused`. Kept out of `lastNames`, which every snapshot reads: the switch's set gains it, the per-tick reads
  // do not. `found` is what discovery itself named, the only names a switch read builds a queue for.
  const ownQueueNames = () => {
    try {
      const names = ownQueueNamesFn();
      return Array.isArray(names) ? names.filter((n) => typeof n === "string" && n.startsWith(`${QUEUE}@`)) : [];
    } catch {
      return [];
    }
  };
  // The kill switch's plan: the surface's (`killSwitchPlanFn`), else this reader's own Valkey alone.
  const planOf = (paused) => (killSwitchPlanFn ? killSwitchPlanFn({ paused }) : { urls: [paths.valkeyUrl], deploymentUrl: paths.valkeyUrl, disagreement: null, context: null });
  const ownHere = () => {
    let plan;
    try {
      plan = planOf(true);
    } catch {
      return [];
    }
    if (!plan || plan.refused || !Array.isArray(plan.urls)) return [];
    const deploymentUrl = plan.deploymentUrl ?? (plan.urls.length > 1 ? plan.urls[1] : plan.urls[0]);
    return deploymentUrl === paths.valkeyUrl ? ownQueueNames() : [];
  };
  // `registryNames`: the registry's queues as the caller's own read named them (`fleetRead`'s view), since the scan is
  // awaited here and the reader's `lastNames` may be another call's by the time it answers.
  const killSwitchNames = async (registryNames) => {
    // The seam answers `discoverHostQueuesReporting`'s shape or a bare list, which reads as whole (`fleetQueuesOn`'s
    // reading); a part-read keyspace still pauses what it read, and the preview says the set may be short.
    const got = await discoverHostQueuesFn(redis, { timeoutMs: FLEET_READ_TIMEOUT_MS });
    const existing = Array.isArray(got) ? got : Array.isArray(got?.names) ? got.names : [];
    const whole = Array.isArray(got) || (Array.isArray(got?.names) && (got.incomplete === null || got.incomplete === undefined));
    const found = unionQueueNames(registryNames, existing);
    // `scanError` (issue #1035): the code of the reply when Valkey answered the look for queues with an error.
    return { names: unionQueueNames([...found, ...ownHere()], []), incomplete: whole ? null : SWITCH_SCAN_INCOMPLETE, found: new Set(found), scanError: whole ? null : replyCodeOf(got?.error) };
  };

  const queuesNamed = (names) => names.map(queueNamed);

  // The queues a fleet pause or resume flips, read now: the registry afresh (so `lastNames` is this read's), then the
  // keyspace unioned onto it. ONE function for the switch (`poolSet`) and for the snapshot that previews a fleet or a
  // queue write (`snapshot({ switchQueues: true })`, issue #737), so a preview names, and its Undo pauses again, the
  // queues the write reaches: a stopped host's queue the registry no longer names included.
  // `view` is that registry read's (`fleetRead`), handed on so a preview's snapshot and a switch's outcome say what
  // THIS read saw of the registry, whatever another call reads meanwhile.
  // `stopUnanswered` (issue #1072): a registry read that got no answer ends the look there, rejecting with
  // `registryUnansweredError`, for a preview that has no use for a keyspace scan and per-queue reads of a Valkey that
  // just did not answer, each of which would wait out a bound of its own. The switch never asks it: it fails open.
  const switchQueueNames = async ({ stopUnanswered = false } = {}) => {
    const { view } = await fleetRead();
    if (stopUnanswered && registryUnanswered(view)) throw registryUnansweredError();
    return { ...(await killSwitchNames(view.names)), view };
  };
  const switchQueues = async () => queuesNamed((await switchQueueNames()).names);

  // What a switch preview reads (issue #737): the queues the switch flips, in its order, at most
  // `SWITCH_PREVIEW_QUEUES_MAX` of them, and `queue` (a one-queue preview's) wherever it stands among them, so a
  // preview of a queue past the bound still reads that queue. `{ queues, total, truncated, incomplete }`. On a set past
  // the bound, WHICH queues are read goes by what they are: the shared queue and the registry's (live hosts, this
  // read's `lastNames`) first, then the queues only the keyspace scan names, in name order, so a fleet's live queues
  // are never the ones a planted `bull:pi-jobs@<name>:meta` key per name pushes out. They are drawn in the switch's
  // order either way. `lookupBound` (issue #963), for a read of these queues that previews no switch (the agent's failed
  // jobs, on every call): the by-id lookup's bound instead (`lookupSetOf`), the registry's queues never cut and at most
  // as many others as fit beside them in `WAITING_QUEUES_MAX`, since each queue read is a client of its own and a SCAN
  // finds any meta key a writer plants. The kill switch's previews keep `SWITCH_PREVIEW_QUEUES_MAX`.
  //
  // `unread` (issue #964): this host's own queue where discovery did not name it, which the switch flips and this never
  // reads. A queue no whole scan found holds no job, so nothing is lost by not reading it; and a reader that is not
  // read-only (the panel's) would write that queue's meta key by building it, which every later scan lists as a queue,
  // while a preview writes nothing. A read-only reader's queue no longer writes by being built (issue #1036), so for
  // the console and the agent's failed read this is the first reason alone.
  const switchPreviewQueues = async (queue, { lookupBound = false, stopUnanswered = false } = {}) => {
    const { names, incomplete, found, view } = await switchQueueNames({ stopUnanswered });
    const readable = names.filter((n) => found.has(n));
    const unread = names.filter((n) => !found.has(n));
    const flipped = new Set(readable);
    const ordered = [...new Set([...view.names, ...readable])].filter((n) => flipped.has(n));
    const bound = lookupBound ? Math.max(new Set(view.names).size, WAITING_QUEUES_MAX) : SWITCH_PREVIEW_QUEUES_MAX;
    const chosen = new Set(ordered.slice(0, bound));
    if (typeof queue === "string" && flipped.has(queue)) chosen.add(queue);
    const read = readable.filter((n) => chosen.has(n));
    return { queues: queuesNamed(read), total: names.length, truncated: read.length < readable.length, incomplete, unread, view };
  };

  // Flip every kill-switch queue on THIS reader's Valkey through the held pool, `setQueuePaused`'s result shape
  // (`switchOutcome`). Bounded (issue #842): each queue is one step that ends by itself.
  //
  // A PAUSE goes at once to every queue this reader already holds, and discovery runs BESIDE it, never before it: on a
  // Valkey that stopped answering the registry read and the scan each wait out their own bound, and the kill switch is
  // the last thing that should wait for them. What discovery then names beyond the held queues is paused too.
  // A RESUME discovers first and walks the queues in turn (`flipQueues`). A queue that was not connected within its
  // step is closed on a resume, so its resume is not sent whenever the connection comes up; a pause is left to land.
  const poolSet = async (paused, own = []) => {
    const steps = new Map();
    const lateResume = (q) => {
      endedQueues.add(q);
      void closeWithin(q, closeTimeoutMs);
    };
    const flip = (names) => flipQueues({ paused, names, queueOf: queueNamed, stepMs: switchStepTimeoutMs, steps, late: paused ? undefined : lateResume });
    // A discovery that throws, or outlives the step's own bound (its reads have theirs, well inside it), is a set that
    // may be short, never a switch that did nothing or one that waits.
    // This host's own queue (`own`, issue #964, given only when this is the deployment's Valkey) is in the first set a pause
    // flips and in its fallback: on a Valkey that does not answer, discovery never names it. A resume reaches it only where
    // discovery found it (`found`): a queue that does not exist has nothing to resume, and a resume of it still writes
    // (an entry on its events stream, measured; and its meta key where this reader is not read-only).
    const unread = () => ({ names: paused ? [...new Set([...lastNames, ...own])] : [...lastNames], incomplete: SWITCH_SCAN_INCOMPLETE });
    const discover = () => withTimeout(switchQueueNames().catch(unread), switchStepTimeoutMs, null).then((found) => found ?? unread());
    let names;
    let incomplete;
    // Whether the registry was read, by this switch's own discovery (`view`, issue #1036), taken before a queue is
    // flipped: read off the reader's variable after the flips, it was whatever a snapshot beside this switch had read
    // by then. A discovery that threw or outlived its bound read nothing itself, and the reader's last word stands.
    let blind;
    // Why the set may be short (issue #1035), from the same discovery: its registry read's view and its scan.
    const causeOf = (found) => (found.view
      ? shortCauseOf({ registryUnread: found.view.degraded !== null && !found.view.partial, registryError: found.view.error, rows: found.view.partial ? found.view.unread : [], rowsUnnamed: found.view.partial && found.view.unread.length === 0, scanIncomplete: Boolean(found.incomplete), scanError: found.scanError })
      : SHORT_CAUSE_WAITS);
    let shortCause;
    if (paused) {
      const held = [...new Set([...lastNames, ...pool.keys(), ...own])];
      const first = flip(held);
      const found = await discover();
      blind = found.view ? found.view.degraded : fleetDegraded;
      shortCause = causeOf(found);
      await Promise.all([first, flip(found.names.filter((n) => !held.includes(n)))]);
      names = [...found.names, ...held.filter((n) => !found.names.includes(n))];
      incomplete = found.incomplete;
    } else {
      const found = await discover();
      blind = found.view ? found.view.degraded : fleetDegraded;
      shortCause = causeOf(found);
      const named = found.found instanceof Set ? found.names.filter((n) => found.found.has(n)) : found.names;
      // A discovery that was short (the registry or the scan unread) is filled from the queues this reader holds,
      // each named by an earlier discovery: they are resumed after the ones it did name, or named as not tried.
      names = found.incomplete || blind ? [...named, ...[...pool.keys()].filter((n) => !named.includes(n))] : named;
      incomplete = found.incomplete;
      await flip(names);
    }
    return switchOutcome({ paused, names, steps, blind, incomplete, shortCause });
  };
  // This host's own queue goes with the plan's deployment Valkey alone (`killSwitchSet`'s `alsoNames`, issue #964): to the
  // pool when that is this reader's, else to the one-shot switch of the other.
  const killSwitch = async (paused) => {
    const plan = planOf(paused);
    return killSwitchSet({ paused, plan, alsoNames: ownQueueNames(), setFn: (args) => (args.url === paths.valkeyUrl ? poolSet(paused, args.alsoNames ?? []) : setQueuePaused({ ...args, stepTimeoutMs: switchStepTimeoutMs, closeTimeoutMs })) });
  };

  // The last records scan for the dollar windows, `{ at, sinceMs, records }`, reused for DOLLAR_RECORDS_TTL_MS.
  let dollarRecords = null;
  const dollarWindows = async (overlay, limits) => {
    const now = new Date(nowFn());
    const { caps, jobCapMicros, invalid } = deploymentDollarCaps(overlay ?? {}, dollarEnvFn() ?? {});
    const specs = dollarWindowSpecs({ caps, limits, now });
    if (specs.length === 0) return invalid.length > 0 ? { rows: [], invalid } : null;
    // The COUNTERS every tick, in ONE MGET on the held client: spent and held, what the worker admits against.
    const counters = await redis.mget(...specs.map((s) => s.key)).then(
      (values) => Object.fromEntries(specs.flatMap((s, i) => (values?.[i] === null || values?.[i] === undefined ? [] : [[s.key, Number(values[i])]]))),
      (err) => ({ unreachable: err?.message ?? String(err) }),
    );
    const sinceMs = dollarWindowsSinceMs(specs, now);
    if (!dollarRecords || dollarRecords.sinceMs !== sinceMs || now.getTime() - dollarRecords.at >= DOLLAR_RECORDS_TTL_MS) {
      const scanned = scanRecordsFn({ logsDir: paths.logsDir, sinceMs, nowMs: now.getTime() });
      dollarRecords = { at: now.getTime(), sinceMs, records: Array.isArray(scanned) ? scanned : [] };
    }
    return { rows: dollarWindowRows({ specs, counters, records: dollarRecords.records, jobCapMicros }), ...(invalid.length > 0 && { invalid }) };
  };

  // Issue #641: this host's run records, indexed once per DOLLAR_RECORDS_TTL_MS (the dollar records' rhythm), for the
  // wide window here and for `runsPage` below, so neither walks the logs directory on every tick or every request. Held
  // to the deployment's mirror cap (issue #761, `resolvePaths`), the built-in one for paths that name none.
  const localIndex = makeLocalRunIndex({ logsDir: paths.logsDir, fs, now: nowFn, ...(Number.isSafeInteger(paths.runMirrorMaxRuns) ? { max: paths.runMirrorMaxRuns } : {}) });
  // Issue #1883: which failed jobs a later run has done the work of, kept as newer runs push both out of the wide window.
  const superseding = makeSuperseded({ redis, localIndex });
  // Issue #1884: the skills that review here, off the triggers file as the last snapshot read it.
  let reviewFlows = reviewFlowsOf(null);
  const archive = makeHistoryReader({ logsDir: paths.logsDir, now: nowFn, reviewFlows: () => reviewFlows, ...(fs.promises ? { fs: fs.promises } : {}) });

  // The wide window, `{ at, runs, mirror }`, refreshed at the same rhythm. The mirror is read READ-ONLY (`prune:
  // false`) on every reader: the TUI's per-tick `mergedRunsOn` already prunes, and a second pruning read would only
  // race it.
  let wide = null;
  // The read of the wide window in flight, if one is (issue #737): every caller that finds the cache expired while it
  // runs waits on this one read instead of starting its own. Since the console's pages read the navigation's Parked
  // count off this window (`parkedCount`) beside the live hub's snapshots, several requests can arrive in the same
  // instant the cache runs out, and each would otherwise make its own mirror read of WIDE_RUNS runs. Cleared when it
  // settles, so a read that failed is retried by the next caller, never handed out again.
  let wideRead = null;
  // Until when the wide window is kept (issue #1073): DOLLAR_RECORDS_TTL_MS from the read's start for a window both
  // sides answered, and FAILED_READ_KEEP_MS from its answer for one that is `partial` (a side not read), never longer.
  let wideUntil = 0;
  // The last pending-answer scan for the parked rows (issue #647), `{ at, key, got, until }`, reused for
  // DOLLAR_RECORDS_TTL_MS, and an unreachable one for FAILED_READ_KEEP_MS (issue #1073).
  let parkedPending = null;
  // Issue #1470: what `questionAnswering` read, by question id.
  const questionPending = new Map();
  // Issue #917: the last read of the question store (`readOpenQuestions`), `{ at, key, got, until }`, at the same rhythm:
  // reused for DOLLAR_RECORDS_TTL_MS for the same questions, and a store that did not answer for FAILED_READ_KEEP_MS.
  let questionsCache = null;
  // Issue #1166: each resident page's last full read, `name -> { sha, page, unknown, version, questions, at }`
  // (`residentLivingPage`).
  const livingKept = new Map();
  // Issue #1266: each resident page's last read of its message thread, `name -> { version, at, read }` (`residentThread`).
  const threadKept = new Map();
  // Issue #1175: moved on by `forgetQuestions`, an answer or a withdrawal this console wrote. A read begun before it is
  // handed to its caller and never kept, so no count read before the write outlives it.
  let questionsEpoch = 0;
  // Issue #1175: until when a question read is kept QUESTION_READ_AFTER_WRITE_MS, not DOLLAR_RECORDS_TTL_MS.
  let questionsQuickUntil = 0;
  const questionsKeepUntil = (at, unreachable) => (unreachable ? Math.min(at + DOLLAR_RECORDS_TTL_MS, nowFn() + FAILED_READ_KEEP_MS) : at + (at < questionsQuickUntil ? QUESTION_READ_AFTER_WRITE_MS : DOLLAR_RECORDS_TTL_MS));
  const questionsRead = async (windowRuns) => {
    const ids = [...new Set((Array.isArray(windowRuns) ? windowRuns : []).filter((r) => r?.reason === "awaiting-input").map((r) => questionRecordOf(r.question)?.id).filter(Boolean))].slice(0, OPEN_QUESTIONS_MAX);
    const key = ids.join(",");
    const at = nowFn();
    if (questionsCache && questionsCache.key === key && at >= questionsCache.at && at < questionsCache.until) return questionsCache.got;
    const epoch = questionsEpoch;
    const got = await readOpenQuestions({ redis, ids });
    if (epoch === questionsEpoch) questionsCache = { at, key, got, until: questionsKeepUntil(at, Boolean(got.unreachable)) };
    return got;
  };
  // Issue #1357: how each approval the window's runs asked stands in the approval store (`readApprovalStandings`), kept as the
  // questions are, since one is ended here as a question is withdrawn.
  let approvalsCache = null;
  const approvalsRead = async (windowRuns) => {
    const ids = [...new Set((Array.isArray(windowRuns) ? windowRuns : []).filter((r) => r?.outcome === "completed" && r.reason === "awaiting-approval").map((r) => approvalRecordOf(r.approval)?.requestId).filter((id) => /^[a-f0-9]{64}$/.test(id ?? "")))].slice(0, OPEN_QUESTIONS_MAX);
    const key = ids.join(",");
    const at = nowFn();
    if (approvalsCache && approvalsCache.key === key && at >= approvalsCache.at && at < approvalsCache.until) return approvalsCache.got;
    const epoch = questionsEpoch;
    const got = await readApprovalStandings({ redis, ids });
    if (epoch === questionsEpoch) approvalsCache = { at, key, got, until: questionsKeepUntil(at, Boolean(got.unreachable)) };
    return got;
  };
  // The wide window from this host's records (`local`, the index's answer) and the mirror's (`readMirroredRuns`').
  const wideOf = (at, local, { runs: fromMirror, degraded }) => {
    const mirrored = Array.isArray(fromMirror) ? fromMirror.map(shownRecord) : fromMirror;
    const runs = mergeRuns(Array.isArray(local?.records) ? local.records : [], mirrored, { limit: WIDE_RUNS });
    // Either side unread makes the window partial: a parked run on that side would be missing without a word.
    const partial = local?.unreachable ?? (typeof degraded === "string" && degraded.startsWith("unreachable") ? "the run mirror could not be read" : null);
    // Whole (issue #988): every run both sides hold is in `runs`. Both sides answered, this host's index was not cut at
    // its cap, the mirror's read was not cut at its bound (which it says at the bound itself, since a read cannot tell
    // a full answer from a cut one), and the merge kept everything. A count over the window is itself only then.
    const whole = partial === null && local?.capped !== true && (degraded === "ok" || degraded === "off") && runs.length < WIDE_RUNS;
    // Issue #1883: the oldest run the mirror itself gave, in millis: this host's own files may fill the window further back than the mirror was read.
    const mirrorFrom = Array.isArray(mirrored) && mirrored.length > 0 ? mirrored.reduce((min, r) => Math.min(min, runAt(r)), Infinity) : null;
    return { at, runs, mirror: degraded, mirrorFrom, partial, whole };
  };
  const wideRuns = async () => {
    const at = nowFn();
    if (wide && at >= wide.at && at < wideUntil) return wide;
    if (wideRead !== null) return wideRead;
    const read = (async () => {
      await localIndex.ready();
      const local = localIndex.records();
      const got = wideOf(at, local, await readMirroredRuns(redis, { limit: WIDE_RUNS, prune: false, timeoutMs: FLEET_READ_TIMEOUT_MS }));
      wideUntil = got.partial === null ? at + DOLLAR_RECORDS_TTL_MS : Math.min(at + DOLLAR_RECORDS_TTL_MS, nowFn() + FAILED_READ_KEEP_MS);
      wide = got;
      return wide;
    })();
    // Cleared in the first reaction to the read, on either outcome, before any waiting caller resumes. What the callers
    // hold is this derived promise, so a rejection reaches each of them and is handled there, as a direct call's was.
    wideRead = read.then(
      (w) => {
        wideRead = null;
        return w;
      },
      (err) => {
        wideRead = null;
        throw err;
      },
    );
    return wideRead;
  };

  // The published doctor results (issue #712, `INT-DOCTOR-RESULTS-KEY`), `{ at, got }`, read at most once per
  // DOLLAR_RECORDS_TTL_MS: a host publishes once a day, so a per-second MGET would be load for nothing. Read for the
  // index's hosts and the live ones, pruning only where this reader may write. One that could not be read is kept for
  // FAILED_READ_KEEP_MS from its answer (issue #1073), never the whole window.
  let doctorRead = null;
  const doctorResults = async () => {
    const at = nowFn();
    if (doctorRead && at >= doctorRead.at && at < doctorRead.until) return doctorRead.got;
    const got = await readDoctorResultsFn(redis, { names: lastHosts.map((h) => h?.name).filter((n) => typeof n === "string"), prune, now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS }).catch((err) => ({ unreachable: err?.message ?? String(err) }));
    doctorRead = { at, got, until: got?.unreachable ? Math.min(at + DOLLAR_RECORDS_TTL_MS, nowFn() + FAILED_READ_KEEP_MS) : at + DOLLAR_RECORDS_TTL_MS };
    return got;
  };

  // The queues that EXIST (issue #737), for the waiting read and the by-id lookups: the keyspace discovery the planners
  // and the kill switch use. `existingQueueNames` (the waiting read's and a request's lookup) scans again at most once
  // per WAITING_DISCOVERY_TTL_MS on the reader's clock; on top of that, a request's lookup that misses over a set whose
  // scan started before its question waits for one scan started after it (`scanSince`, `lookUp`), and a live load's
  // lookup starts none. The registry alone drops a host ninety seconds after it stops, while its queue and the jobs
  // waiting in it stay. `discovered` is the last set a scan settled into, `{ at, seq, names, whole }` (`at` when that
  // scan started, `seq` its place among the scans this reader started, of which `scans` is the count), and
  // `discovering` the scan in flight, `{ seq, settled }`, which every caller in the meantime shares: one scan at a time.
  // A caller of `existingQueueNames` that has a set NEVER waits for a scan, it is handed the last set while the next one
  // runs, so a SCAN that takes its whole bound (FLEET_READ_TIMEOUT_MS) holds no snapshot; only the first, with no set
  // yet, waits for one. A scan that did not finish adds what it read to the last set, and one that failed keeps it: a
  // part-read keyspace never shrinks the set. A clock that went back is no proof the set is fresh. `whole` is false when
  // the scan the set settled from did not read the whole keyspace, so a queue it does not name may still exist.
  // `failed` when that scan read nothing AND the registry read before it got no answer either (`fleetDegraded` set, not
  // a read in part, no error code): Valkey was not answering, so the look says nothing of the keyspace. Such a set is
  // kept for WAITING_TTL_MS only, not the minute, so the floor an outage left on every page ends a tick or two after
  // Valkey answers again (issue #986: it lasted 48 s after a 20 s outage), and a Valkey that stays away is sent one
  // bounded scan per window, as the waiting read itself is. The scan seam never throws for a timeout: it answers
  // `{ names: [], incomplete }`, so "read nothing" is that shape or a throw. A scan that read nothing while the registry
  // answered keeps the minute: a keyspace too big to scan in the bound, or a SCAN Valkey refuses (NOPERM), is not ended
  // by asking again, and a scan on every tick is the load the minute exists to spare.
  let discovered = null;
  let discovering = null;
  let scans = 0;
  const startScan = () => {
    const at = nowFn();
    scans += 1;
    const seq = scans;
    const previous = discovered?.names ?? [];
    // Read when the scan settles, after the registry read of the same snapshot (see `failed` above).
    const unanswered = () => registryUnanswered(fleetView());
    const settled = Promise.resolve()
      .then(() => discoverHostQueuesFn(redis, { timeoutMs: FLEET_READ_TIMEOUT_MS }))
      .then((got) => {
        // The seam answers `discoverHostQueuesReporting`'s shape or a bare list (read as whole), as `fleetQueuesOn` does.
        if (Array.isArray(got)) return { names: got, whole: true };
        const list = Array.isArray(got?.names) ? got.names : [];
        if (Array.isArray(got?.names) && (got.incomplete === null || got.incomplete === undefined)) return { names: list, whole: true };
        return { names: unionQueueNames(previous, list), whole: false, ...(list.length === 0 && unanswered() ? { failed: true } : {}) };
      })
      .catch(() => ({ names: previous, whole: false, ...(unanswered() ? { failed: true } : {}) }))
      .then((set) => {
        discovered = { at, seq, ...set };
        discovering = null;
        return discovered;
      });
    discovering = { seq, settled };
    return settled;
  };
  const existingQueueNames = () => {
    const at = nowFn();
    const keep = discovered?.failed === true ? WAITING_TTL_MS : WAITING_DISCOVERY_TTL_MS;
    const fresh = discovered !== null && at >= discovered.at && at - discovered.at < keep;
    if (!fresh && discovering === null) startScan();
    return discovered !== null ? discovered : discovering.settled;
  };
  // A set from a scan that started after `asked` (what `scans` was when a question was asked): the last set when its
  // scan did, else the scan in flight when it did, else one started now, after the scan in flight (one at a time).
  const scanSince = async (asked) => {
    for (;;) {
      if (discovered !== null && discovered.seq > asked) return discovered;
      if (discovering === null) startScan();
      else if (discovering.seq > asked) return discovering.settled;
      else await discovering.settled;
    }
  };

  // The queues a job is looked for in by its id (issue #737): the registry's (`registry`, read now), never cut, then the
  // queues the discovery `found` names that the registry does not, in name order, as many as fit beside the registry's
  // in `WAITING_QUEUES_MAX` (each one a BullMQ Queue the pool keeps, and a planted `bull:pi-jobs@<name>:meta` key per
  // name must not buy one), so none when the registry alone names that many. The kill switch's set, the queues a fleet
  // resume would start a job from, so a job waiting on a stopped host's queue is found. `{ queues, whole }`: `whole`
  // false when the registry could not be read now, the discovery did not read the whole keyspace, or the set was cut.
  const lookupSetOf = (registry, registryRead, found) => {
    const named = new Set(registry.map((q) => q?.name));
    const extras = [...new Set(found.names)].filter((n) => typeof n === "string" && !named.has(n)).sort();
    const room = Math.max(0, WAITING_QUEUES_MAX - registry.length);
    return { queues: [...registry, ...queuesNamed(extras.slice(0, room))], whole: registryRead && found.whole && extras.length <= room };
  };

  // The by-id lookup's first set: the registry read now and the kept discovery, `{ registry, registryRead, seq, queues,
  // whole }`, `seq` the discovery's scan. A request's (`live` false) takes the discovery through `existingQueueNames`,
  // which starts its window's scan when the set is older than WAITING_DISCOVERY_TTL_MS; a live load's takes the last set
  // as it is, of any age, or none, and starts no scan. Callers that overlap (a page's rows) share one read, a live one
  // and a request's each their own: one registry read and one discovery per load, never one per row.
  const lookupReads = { live: null, request: null };
  const NO_DISCOVERY = Object.freeze({ seq: 0, names: [], whole: false });
  const jobQueues = (live) => {
    const slot = live ? "live" : "request";
    if (lookupReads[slot] === null) {
      lookupReads[slot] = (async () => {
        const { queues: registry, view } = await fleetRead();
        const registryRead = view.degraded === null;
        const found = live ? (discovered ?? NO_DISCOVERY) : await existingQueueNames();
        return { registry, registryRead, seq: found.seq, ...lookupSetOf(registry, registryRead, found) };
      })().finally(() => {
        lookupReads[slot] = null;
      });
    }
    return lookupReads[slot];
  };

  // The job ids a request's lookup last found absent (issue #737), oldest first, at most LOOKUP_TOLD_MAX of them, so
  // ids a caller makes up cannot grow it: an id leaves when a request's lookup finds its job, or when that many ids were
  // found absent after it. A live load's lookup asks its set as whole for these ids alone (`lookUp`).
  const toldAbsent = new Set();
  const tell = (key, verdict) => {
    if (typeof key !== "string") return;
    if (verdict !== false) toldAbsent.delete(key);
    if (verdict !== false) return;
    toldAbsent.delete(key);
    toldAbsent.add(key);
    if (toldAbsent.size > LOOKUP_TOLD_MAX) toldAbsent.delete(toldAbsent.values().next().value);
  };

  // A caller's question (issue #737), as `lookUp` takes it: `{ live: true }` (a live load's), `{ asked }` (a request's,
  // the reader's `lookupQuestion`), or none (a request asked now).
  const questionOf = (lookup) => ({ live: lookup?.live === true, asked: Number.isSafeInteger(lookup?.asked) ? lookup.asked : null });

  // One by-id question (issue #737) about the job `key` names: `ask({ queues, whole })` answers it over a set of queues,
  // and `found(answer)` reads the answer: true (a queue holds the job), false (absent: none does, the set whole), null
  // (none of the queues asked does, and they may not be all of them) or anything else (the read failed).
  //
  // A REQUEST'S LOOKUP (`live` false: a page GET, `/api/run`). A JOB IS ABSENT ONLY FROM A SET READ AFTER THE QUESTION
  // WAS ASKED (`asked`, the load's `lookupQuestion`, else now). The kept discovery serves every hit at once; a miss
  // over one whose scan started before the question is asked again over a scan that started after it (`scanSince`,
  // beside the registry already read), since a queue made after that scan (a local run onto a new or a stopped host's own
  // queue) is in no set it settled into, and an idle console's set may be hours old. So a question costs at most one
  // scan, which every question asked before it started shares: one page load's lookups, which pass one `asked`, cost
  // one in all. `tellAbsent` false answers such a miss as it stands, not whole, for a caller to which an absence makes no
  // difference (`chatFactsOf` for a run with a record). The scan is waited for at most twice its budget (the one in
  // flight, then its own); one that does not settle in it leaves the first answer. A set that could not be built is not
  // whole. What the answer says of the job is kept for a live load's lookups (`tell`).
  //
  // A LIVE LOAD'S LOOKUP (`live` true: the hub's, every tick a page is open) STARTS NO SCAN and never makes an absence
  // of its own: it asks the registry read now and the last discovery, as whole only for a job a request's lookup last
  // found absent (`toldAbsent`), so a page's live loop keeps saying what its request was told, and a miss over any other
  // id is `found: null`. A job a queue in that set holds is found either way.
  const lookUp = async (ask, found, { key = null, live = false, asked = null, tellAbsent = true } = {}) => {
    const since = Number.isSafeInteger(asked) && asked >= 0 && asked <= scans ? asked : scans;
    const told = live === true && typeof key === "string" && toldAbsent.has(key);
    const answerOf = async (set) => {
      try {
        return await ask(set);
      } catch (error) {
        if (!live) tell(key, null);
        throw error;
      }
    };
    let kept;
    try {
      kept = await jobQueues(live === true);
    } catch {
      const answer = await answerOf({ queues: lastNames.map((n) => pool.get(n)), whole: told });
      if (!live) tell(key, found(answer));
      return answer;
    }
    if (live === true) return answerOf({ queues: kept.queues, whole: told });
    const current = kept.seq > since;
    let answer = await answerOf({ queues: kept.queues, whole: kept.whole && current });
    if (!current && tellAbsent && found(answer) === null) {
      const set = await withTimeout(scanSince(since), 2 * FLEET_READ_TIMEOUT_MS, null)
        .then((got) => (got === null ? null : lookupSetOf(kept.registry, kept.registryRead, got)))
        .catch(() => null);
      if (set !== null) answer = await answerOf(set);
    }
    tell(key, found(answer));
    return answer;
  };

  // The waiting jobs (issue #737), `{ at, key, got }`: one `readWaiting` per WAITING_TTL_MS for the same queues (`key`,
  // their names joined), on the reader's clock. The queues are the registry's (`queues`, this tick's) FIRST, then the
  // ones that exist (`existingQueueNames`) that it does not name, in name order, so when `readWaiting` reads only the
  // first WAITING_QUEUES_MAX (and counts the rest, `queuesCut`) a live host's queue is never the one cut while the
  // registry names at most that many. A queue the pool does not hold is read by its name alone, since the read needs
  // only its keys, never a BullMQ Queue of its own (a connection per stopped host). The promise is what is kept, so a
  // snapshot that starts while a read is in flight shares it, and an unreachable answer is kept for the window like any
  // other: a Valkey that times out is sent the whole pipeline once per WAITING_TTL_MS, never on every snapshot. Its
  // `unreachable` is a boolean: no client's words reach a snapshot.
  // `queuesShort: true` beside the read (issue #963) when the queues it read may not be every queue that exists: the
  // registry was not read this call (`fleetDegraded`) or the keyspace discovery behind the set was not whole. Judged per
  // call over a copy, never on the kept read, since two calls inside one window can see the registry differently.
  // `view` is the caller's own registry read (issue #1073 names the two): `waiting()` hands its `fleetRead`
  // view and the snapshot its `registry`, each taken from the read that named `queues`. The default, the
  // reader's variable, is there for a caller that passes none, and no caller does: the variable is the last registry
  // read of ANY call, so a snapshot that waited on its run history while another call read the registry would be
  // judged by that other read. The kill switch's `blind` (`poolSet`) is taken from its own discovery for the same
  // reason, and reads the variable only where that discovery read nothing itself.
  let waitingCache = null;
  // Issue #1309 part 2: the last lanes read and when, kept WORK_LANES_KEEP_MS (a lane moves when a run starts or ends or a
  // look writes, every few minutes at most: a page's ticks every few seconds need not list the queues each time).
  let workLanesCache = null;
  const folderTaskService = makeFolderTaskService({ redis });
  // Issue #1357: `waitingNow` answers the waiting jobs (`waitingOf`, its own five seconds kept), asked only where the lanes
  // are read again, so a call that draws no waiting job pays for one read of them every fifteen seconds.
  const workLanesOf = async (active, parked, queues, nowMs, waitingNow, unread = {}, quick = false) => {
    // For a while after a change this console made the lanes are read every second (`lanesQuickUntil`), as the questions are
    // after an answer: the worker takes the answer or the cancel a few seconds later, and the task moves then.
    // `quick` (issue #1329): a page that draws a custom view, whose numbers follow a change of a task within 2 s, asks for it.
    const keepMs = quick || nowMs < lanesQuickUntil ? QUESTION_READ_AFTER_WRITE_MS : WORK_LANES_KEEP_MS;
    if (workLanesCache !== null && nowMs >= workLanesCache.at && nowMs < workLanesCache.at + keepMs) return workLanesCache.got;
    // A change made while this read is on its way (`forgetLanes`) makes it what was asked before it: handed to its caller,
    // never kept.
    const epoch = lanesEpoch;
    const waiting = await Promise.resolve().then(waitingNow).catch(() => ({ unreachable: true }));
    const got = await readWorkLanes({
      redis, active, parked, waiting, now: nowMs, ...unread,
      // Issue #1358: the tasks pi-dispatch keeps itself, whose record is where they stand.
      folder: await withTimeout(folderTaskService.rows(), FLEET_READ_TIMEOUT_MS, null).catch(() => null),
      pending: (targets) => readPendingOnTargets({ queues, targets: targets.map((t) => ({ kind: t.kind, target: t.target, runId: null })), timeoutMs: FLEET_READ_TIMEOUT_MS }).catch(() => ({ byKey: new Map(), complete: false })),
    });
    if (epoch === lanesEpoch) workLanesCache = { at: nowMs, got };
    return got;
  };
  let lanesEpoch = 0;
  let lanesQuickUntil = 0;
  // Issue #1309: the one count, kept with what it stands on.
  let needsKept = null;
  const refusedRead = makeRefusedRead({ redis, now: nowFn });
  // Issue #1416: the three levels' lists as the files have them now, read at each ask, so a Confirm shows at once on every console of
  // this folder. A file that was not read is null, never a list with nothing on it.
  const egressFiles = () => {
    const got = readProjects({ projectsPath: paths.projectsFile, fs });
    let entries = null;
    try { const raw = JSON.parse(fs.readFileSync(paths.triggersPath, "utf8"))?.triggers; entries = Array.isArray(raw) ? raw : null; } catch { /* not read */ }
    return { projects: Array.isArray(got?.projects) ? got.projects : got?.missing || got?.unset ? [] : null, entries, everyone: everyoneListsOf({ dir: paths.deploymentDir ?? null, fs }) };
  };
  // Issue #1876: and whether the machines give a project any site, asked only where one has it on.
  const egressNow = async () => {
    const files = egressFiles();
    if (!(files.projects ?? []).some((p) => p?.anySite)) return files;
    const live = await withTimeout(readLiveHostsFn(redis, { timeoutMs: REFUSED_READ_MS, prune: false }).catch(() => null), REFUSED_READ_MS, null);
    return { ...files, anySite: Array.isArray(live?.hosts) && !live.unreachable && !live.incomplete && anySiteHeld(live.hosts) };
  };
  /** A To do's closed sites as an operator reads them (issue #1872): each as the lists have it now, and with the tool of pi whose address it is. */
  const todoShown = (todo, record, files) => {
    const now = todoNow(todo, record, { ...files, triggersPath: paths.triggersPath, fs });
    return now.closedSites === undefined ? now : { ...now, closedSites: withTools(now.closedSites, () => readStagedPackages({ globalPiDir: paths.globalPiDir, fs }).packages) };
  };
  const hasSites = (todo) => todo?.closedSites !== undefined || todo?.egressHosts !== undefined;
  // Issue #1449: and the last one that was known, `{ at, got }`, for a page that may not read (`keptCount`).
  let needsLast = null;
  // After any change made on this console: the count, and what the sidebar says of the projects and the machines beside it.
  // A page load that was on its way meanwhile read what stood before the change: `needsEpoch` tells it from one begun after (`noteNeeds`).
  let needsEpoch = 0;
  const forgetNeeds = () => {
    needsEpoch += 1;
    needsKept = null;
    needsLast = null;
  };
  const forgetLanes = () => {
    lanesEpoch += 1;
    forgetNeeds();
    workLanesCache = null;
    waitingCache = null;
    lanesQuickUntil = nowFn() + DOLLAR_RECORDS_TTL_MS;
  };
  const waitingOf = async (queues, projects, triggers, fresh = false, view = fleetView(), quick = false) => {
    const registry = [...new Set(queues.map((q) => q?.name).filter((n) => typeof n === "string"))];
    const discovery = await existingQueueNames();
    const found = discovery.names;
    const short = view.degraded !== null || discovery.whole !== true;
    const names = [...registry, ...[...new Set(found)].filter((n) => typeof n === "string" && !registry.includes(n)).sort()];
    const at = nowFn();
    const key = names.join("\n");
    const withShort = async (read) => { const got = withGoneHosts(await read, view); return short ? { ...got, queuesShort: true } : got; };
    if (!fresh && waitingCache && waitingCache.key === key && at >= waitingCache.at && at - waitingCache.at < (quick ? QUESTION_READ_AFTER_WRITE_MS : WAITING_TTL_MS)) return withShort(waitingCache.got);
    const entry = { at, key, got: null };
    const list = names.map((name) => pool.get(name) ?? { name });
    entry.got = readWaiting(redis, { queues: list, now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS, projects, triggers }).catch(() => ({ unreachable: true }));
    waitingCache = entry;
    return withShort(entry.got);
  };

  const roadmapService = makeRoadmapService({ redis, logsDir: paths.logsDir, fs, now: nowFn });
  const councilReads = makeCouncilReads({ redis, now: nowFn });
  // Issue #1674: the goals, over the same client and audit file, with the queues a job is looked for in.
  const goalsService = makeGoalsService({
    redis, logsDir: paths.logsDir, fs, now: nowFn, queues: async () => (await jobQueues(false)).queues,
    projects: () => { const got = readProjects({ projectsPath: paths.projectsFile ?? null, fs }); return got.projects ?? (got.unset || got.missing ? [] : null); },
  });
  /** Issue #1567: one read of a sandbox that waits, `{ pause }` or `{ unread: true }`: the store itself answers null for both. */
  const pauseRead = async (read) => {
    let unread = false;
    const pause = await withTimeout(read(makeQuestionPauseStore({ redis, log: () => (unread = true) })), FLEET_READ_TIMEOUT_MS, undefined).catch(() => undefined);
    return unread || pause === undefined ? { unread: true } : { pause };
  };
  /** The projects that keep a roadmap, by id. */
  const roadmapProjectsOf = (projectsView) => (Array.isArray(projectsView?.projects) ? projectsView.projects : []).filter((p) => p?.roadmap && p.roadmap.mode !== "off" && typeof p.id === "string").map((p) => p.id);
  const healthReads = makeHealthReads({ redis, triggersPath: paths.triggersPath, env: () => dollarEnvFn(), hosts: () => lastHosts, fs, now: nowFn });
  /**
   * The roadmaps that wait for a person (issue #1357): `{ rows }` of counts (`roadmap-view.mjs` `waitingNow`), `{ rows: [],
   * unreadable }` where Valkey did not answer or the projects file could not be read (which projects keep a roadmap is then
   * not known, so that none waits is not either), and null for a deployment whose projects keep no roadmap, or whose projects
   * file names none, so its snapshot is what it was. Bounded on its own: it is read for the badge of every page.
   */
  const roadmapsWaitingOf = async (projectsView) => {
    if (projectsView?.unreadable || projectsView?.invalid) return { rows: [], unreadable: "projects-unread" };
    const ids = roadmapProjectsOf(projectsView);
    if (ids.length === 0) return null;
    const got = await withTimeout(roadmapService.waitingNow(ids), FLEET_READ_TIMEOUT_MS, { unreadable: "timeout" }).catch(() => ({ unreadable: "error" }));
    if (got?.unreadable || !Array.isArray(got?.rows)) return { rows: [], unreadable: got?.unreadable ?? "error" };
    // Issue #1242: how many of each roadmap's requests a member of its council flagged, so that no list says the flow's words for one
    // as if nothing were wrong with them. Off the councils' own records, as the parked rows' are; nobody is told which request it is.
    const asks = got.rows.flatMap((row) => row.asks ?? []);
    const told = asks.length === 0 ? new Map() : await withTimeout(councilReads.ofRoadmap(asks), FLEET_READ_TIMEOUT_MS, null).catch(() => null);
    const rows = got.rows.map(({ asks: own = [], ...row }) => { const flagged = told === null ? 0 : own.filter((id) => councilFlagged(told.get(id))).length; return flagged > 0 ? { ...row, flagged } : row; });
    return { rows, ...(told === null ? { councilsUnread: true } : {}) };
  };

  /**
   * The decisions each project's goal waits for (issue #1573), counts and a day alone (`roadmap-view.mjs` `decisionsNow`): the same shape,
   * the same bound and the same rule for what was not read as the roadmaps that wait. They are never in Needs you's number.
   */
  const goalDecisionsOf = async (projectsView) => {
    if (projectsView?.unreadable || projectsView?.invalid) return { rows: [], unreadable: "projects-unread" };
    const ids = roadmapProjectsOf(projectsView);
    if (ids.length === 0) return null;
    const got = await withTimeout(roadmapService.decisionsNow(ids), FLEET_READ_TIMEOUT_MS, { unreadable: "timeout" }).catch(() => ({ unreadable: "error" }));
    return got?.unreadable || !Array.isArray(got?.rows) ? { rows: [], unreadable: got?.unreadable ?? "error" } : got;
  };

  // Issue #1359: the dispatchers' overview says what they spent today against the deployment's own day cap, read as every
  // dollar window is (its settings over its environment), and not known where either is refused. One service, for the
  // pages and for the snapshot's read of the workflows that stopped for a person (Needs you, #1462).
  const dispatchersService = makeDispatchersService({ redis, triggersPath: paths.triggersPath, now: nowFn, dayCap: () => dispatcherDayCap(readSettingsView({ settingsFile: paths.settingsFile, fs }), dollarEnvFn()) });

  // Issue #1614: the worker's words do not say whether a write left. One more round asks for a look before its ask, so its `unreachable`
  // may be that look's answer; and its `unsure` may be of a write that was never sent.
  const askFollowUps = async (name, ask) => {
    const tracked = writeTracking(redis);
    const got = await makeFollowUpAsks({ store: makeWorkStore({ redis: tracked.redis }), now: nowFn })[name](ask);
    return got.why === "unsure" || got.why === "unreachable" ? { ...got, why: tracked.mayStand ? "unsure" : "unreachable" } : got;
  };

  const awayReads = makeAwayReads({ redis, queueNamed, now: nowFn });
  // Issue #1580. The store answers `false` for a fault that is no longer open and for a Valkey that did not take the write alike, so which
  // of the two it was is told by its log.
  const faultStoreOf = (client, failed = () => {}) => makeFaultStore({ redis: client, settings: () => ({ runs: 1, firstMs: 0, everyMs: 0 }), now: nowFn, log: failed, timeoutMs: FLEET_READ_TIMEOUT_MS });
  async function faultsNow() {
    const settings = faultSettingsOf(dollarEnvFn() ?? {});
    const state = await faultStoreOf(redis).read().catch(() => null);
    if (state === null) return { rows: [], unreadable: "error", settings };
    if (state.faults.length === 0 && !state.ends.some((end) => end.fault)) return { rows: [], settings };
    let entries = null;
    try { entries = queuedByEntries(fs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath); } catch { /* an automation then has no name here */ }
    // Issue #1605: how many logins a machine has of a provider, asked only where a fault is of one.
    const hosts = [...new Set(state.faults.map(faultLogin).filter((login) => login !== null).map((login) => login.host))];
    const got = hosts.length === 0 ? null : await readSubscriptionStatus(redis, hosts).catch(() => null);
    const named = { entries, logins: got?.state === "ready" ? got.connections : null };
    const repaired = repairedRows(state, named);
    return { rows: faultRows(state, named), ...(repaired.length > 0 && { repaired }), settings };
  }
  const faultWrite = (write) => trackedWrite(redis, async (client) => {
    let failed = false;
    const done = await write(faultStoreOf(client, () => { failed = true; }), (fault) => fault.closedAt === null && fault.trying === null);
    return failed ? { error: "error" } : done ? { ok: true } : { gone: true };
  });

  const weekService = makeWeekService({
    redis, paths, envFn: dollarEnvFn, now: nowFn, plansFile: () => declaredPlans(paths.subscriptionsPath, { loadPricing: async () => { if (!pricing) throw new Error("no price tables were handed in"); return pricing; } }),
    automations: () => { try { return automationRows(parseTriggers(fs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath)); } catch { return null; } },
  });
  return {
    watch,
    // Issue #1394: the named locks the triggers file names, who holds each and who waits (`readLocks`).
    locks: ({ timeoutMs = LOCKS_READ_MS } = {}) => readLocks(redis, { triggersPath: paths.triggersPath, fs, timeoutMs }),
    // Issue #1416: what the egress proxies refused in seven days, as `role` may read it (`refusedFor`): hosts and the lists for an
    // operator, numbers for everyone else. Never on a snapshot, which only counts them. Past `timeoutMs` what was refused is not read,
    // and the lists, which are files, still are.
    async refusedHosts(role, { timeoutMs = REFUSED_READ_MS } = {}) {
      const { projects, entries, everyone } = egressFiles();
      // Which machines record what their proxies refuse, off one registry read that writes nothing.
      // Issue #1876: the projects whose jobs reach any site, for every person, and what those jobs reached, for an operator.
      const open = (projects ?? []).filter((p) => p?.anySite).map((p) => ({ id: p.id, ...p.anySite }));
      const [live, got, reached] = await Promise.all([
        withTimeout(readLiveHostsFn(redis, { timeoutMs, prune: false }).catch(() => null), timeoutMs, null),
        withTimeout(refusedRead(), timeoutMs, { unreachable: true }),
        role === "operator" && open.length > 0 ? withTimeout(readRefusals(redis, { now: nowFn, keyFor: reachedKeyFor }).catch(() => null), timeoutMs, null) : null,
      ]);
      const machines = Array.isArray(live?.hosts) && !live.unreachable ? [...live.hosts, ...(live.incomplete ? [{}] : [])] : null;
      const out = refusedFor(role, got, { machines, entries, projects, everyone });
      if (role !== "operator" && role !== "viewer") return out;
      // A machine's own word of whether it records is Fleet's, for every person; a list is an operator's.
      const said = machines === null ? null : machines.map((h) => ({ name: typeof h?.name === "string" ? h.name : null, lists: Array.isArray(h?.egressLists) ? h.egressLists.map(({ runtime, word }) => ({ runtime, word })) : null, anySite: Array.isArray(h?.egressAnySite) ? h.egressAnySite.map(({ runtime, able }) => ({ runtime, able })) : null }));
      return { ...out, floor: refusedFloorOf(got), machines: said, ...(open.length > 0 && { anySite: open }), ...(reached !== null && { reached }), ...(role === "operator" ? { lists: listsOf({ everyone, projects, entries }) } : {}) };
    },
    // Issue #1745: which list a site stands on that was opened in place of a To do, for its Close the site again. Files alone, an operator's.
    siteOpenedOn(hosts, project = null) {
      const { projects, entries, everyone } = egressFiles();
      return openedOn(listsOf({ everyone, projects, entries }), hosts, project);
    },
    // Issue #1416: what one run was refused, the hosts for an operator and how many for everyone else; null where it was not read.
    async runRefusals(jobId, role) {
      const got = await refusedRead();
      if (got.unreachable === true) return null;
      const rows = await readRunRefusals(redis, jobId, got).catch(() => null);
      return rows === null ? null : role === "operator" ? { count: rows.length, rows } : { count: rows.length };
    },
    // Issue #1325: what no snapshot holds of the bounds a job meets (the canary's lease, its models' cooldowns, its locks, an
    // event's ten-minute window), in one round trip of reads (`readAppliesNow`). Null where Valkey did not answer.
    appliesNow: (needs, { timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) => readAppliesNow(redis, needs, { timeoutMs }),
    dispatchers: dispatchersService,
    mergeGate: makeMergeGateService({ redis }),
    mainCheck: makeMainCheckService({ redis }),
    // Issue #1319: the changes that span a project's repositories, and how each part stands.
    workSets: makeWorkSetService({ redis, roadmap: roadmapService }),
    // Issue #1308: what became of a run's work, for `/api/run`.
    outcome: makeOutcomeService({ redis }),
    // Issue #1572: each project's weeks, and what the runs taught (epic #1327). The automations and the plans are read as the worker that
    // closes a week reads them, from this console's own files.
    weeks: weekService,
    // Issue #1668: what works in a project, by the same weeks.
    projectProgress: makeProgressService({ redis, weeks: weekService, now: nowFn }),
    // Issue #1309: an item's work record, for the run page's This work and the agent tools' dispatch_work.
    work: makeWorkService({ redis, folderTask: async (item) => { const got = await folderTaskService.read(item); if (got.unreadable) throw new Error("the task could not be read"); return got.task; } }),
    // Issue #1309 part 3: what a person asks of a task's follow-ups, the worker's own operations over its record, and that record
    // whole for the preview to judge: `{ record }` (null for none), `{ newer }` or `{ unread }`, a pull request read as its issue.
    followUpAsks: {
      async read(item) {
        const store = makeWorkStore({ redis });
        const got = await withTimeout((async () => store.read((await store.aliasOf(item)) ?? item))(), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => ({ error: "error" }));
        return got.error !== undefined ? { unread: true } : got;
      },
      // How the last follow-up sent stands on the queues now (`lastFollowUpNow`), over a set as whole as a lookup's by id; null where they did not answer.
      async last(record) {
        const key = record?.followUps?.sent?.at(-1)?.jobId ?? null;
        const ask = ({ queues, whole }) => lastFollowUpNow({ record, queues, whole });
        return withTimeout(lookUp(ask, (got) => (got.state === null ? null : got.state !== "gone"), { key }), 2 * FLEET_READ_TIMEOUT_MS, null).catch(() => null);
      },
      end: (ask) => askFollowUps("end", ask),
      stop: (ask) => askFollowUps("stop", ask),
      resume: (ask) => askFollowUps("resume", ask),
    },
    // Issue #1568: what people settled on a task, and one answer taken off it so pi may ask again: `{ settled }` or `{ unread }`, and
    // `{ dropped }` (null for one that is not there any more) or `{ error }`, with `mayStand` where the change was sent and not answered
    // (`trackedWrite`, issue #1614), as every write here says it. A reader of its own, off the `work` service above, for
    // `workTitles`' reason: a person's words, which only a page that asked for them may hold.
    settledAnswers: {
      async read(item) {
        const got = await withTimeout(makeWorkStore({ redis }).settledOn(item), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => ({ error: "error" }));
        return got.error !== undefined ? { unread: true } : got;
      },
      drop: (item, id) => trackedWrite(redis, (client) => makeWorkStore({ redis: client }).dropSettled(item, id)),
      // The answers kept for every run of a project, in the same three acts, and one more: a person keeps what they answer.
      async project(id) {
        const got = await withTimeout(makeWorkStore({ redis }).settledForProject(id), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => ({ error: "error" }));
        return got.error !== undefined ? { unread: true } : got;
      },
      keepForProject: (id, entries, item, replaces, run) => trackedWrite(redis, (client) => makeWorkStore({ redis: client }).keepForProject(id, entries, { source: "answer", item, run, replaces })),
      // Issue #1745: what a person wrote for every run of the project beside a no to a To do, by a door of its own.
      keepRule: (id, entry, item, replaces, instead) => trackedWrite(redis, (client) => makeWorkStore({ redis: client }).keepForProject(id, [entry], { source: "rule", item, replaces, instead })),
      // Issue #1573: a goal's decision, by its own door, so that nothing sent with an answer of a run can call itself one.
      keepGoalAnswer: (id, entry, replaces) => trackedWrite(redis, (client) => makeWorkStore({ redis: client }).keepForProject(id, [entry], { source: "goal", replaces })),
      dropForProject: (id, ids) => trackedWrite(redis, (client) => makeWorkStore({ redis: client }).dropForProject(id, ids)),
    },
    // Issue #1580: one fault as it stands, `{ fault }` (null for none) or `{ unread }`; and a person's word on it: the next try is due now, or
    // its jobs go on. Each `{ ok: true }` where the fault was still open, `{ gone: true }` where it was not, else `{ error }`.
    faults: {
      async read(id) {
        const got = await faultsNow();
        return got.unreadable !== undefined ? { unread: true } : { fault: got.rows.find((row) => row.id === id) ?? null };
      },
      tryNow: (id) => faultWrite((store, open) => store.patch(id, (fault) => (open(fault) ? { nextTryAt: nowFn(), checkedAt: nowFn() } : null))),
      letGo: (id, by) => faultWrite((store) => store.letGo(id, by)),
    },
    // Issue #1717: the switches for what tells a person something, `{ failure, needs, machine, done }`, each null for on or who turned it off and
    // when; `{ unread }` where nobody could say. And a person's press of one.
    notifySwitch: {
      async read() {
        const got = await withTimeout(makeNotifySwitch({ redis }).read(), FLEET_READ_TIMEOUT_MS, null).catch(() => null);
        return got === null ? { unread: true } : got;
      },
      set: (kind, { on, by }) => trackedWrite(redis, async (client) => {
        const store = makeNotifySwitch({ redis: client });
        await (on ? store.turnOn(kind) : store.turnOff(kind, { by, at: nowFn() }));
        return { ok: true };
      }).catch((error) => ({ error: "valkey", ...(error?.mayStand === true ? { mayStand: true } : {}) })),
    },
    // Issue #1567: where the sandbox that asked a question is while that waits, `{ pause }` (null for none) or `{ unread }`; the same of
    // the question a run waited on; and a person's word to the worker that holds it, `{ ok: true }` where it was left, else `{ error }`.
    questionPause: {
      read: (id) => pauseRead((store) => store.read(id)),
      ofRun: (runId) => pauseRead((store) => store.ofRun(runId)),
      command: (id, generation, what) => trackedWrite(redis, async (client) => ((await makeQuestionPauseStore({ redis: client }).command(id, generation, what)) ? { ok: true } : { error: "valkey" })),
    },
    // Issue #1568: and what it is done by: `{ finish, digest }` or `{ unread }`, `digest` naming the lines as they stand, and a person's
    // lines set over them, `{ set }` (false where others stand by now) or `{ error }`.
    finishLine: {
      async read(item) {
        const got = await withTimeout(makeWorkStore({ redis }).finishLineOf(item), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => ({ error: "error" }));
        return got.error !== undefined ? { unread: true } : { finish: got.finish, digest: finishDigest(got.finish) };
      },
      async set(item, { lines, was }) {
        let set = false;
        const got = await trackedWrite(redis, (client) => makeWorkStore({ redis: client }).changeFinish(item, (current) => {
          set = finishDigest(current) === was;
          return set ? finishWith(current, { lines, by: "person", at: Date.now() }) : current;
        }));
        return got.error !== undefined ? got : { set };
      },
    },
    // Issue #1309 part 3: what a trigger's follow-ups did, summed over the items its runs worked on. `detail` is the trigger's own
    // read (`triggerDetailOf`), whose runs are the ones the page lists; `whole` whether that history reaches back the 30 days.
    async followUpTotals(detail, { whole = false, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
      if (!Array.isArray(detail?.history)) return { unread: true };
      return withTimeout(makeFollowUpTotals({ redis }).ofRuns({ runs: detail.history, whole: whole && detail.historyIncomplete !== true, index: detail.index, now: nowFn() }), timeoutMs, { unread: true }).catch(() => ({ unread: true }));
    },
    // Issue #1310: an automation's chain, counted over the same items and 30 days (chain-view.mjs): what passed each stage, what
    // went to a person there and what was paid.
    async chainTotals(detail, { whole = false, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
      if (!Array.isArray(detail?.history)) return { unread: true };
      return withTimeout(makeChainTotals({ redis }).ofRuns({ runs: detail.history, whole: whole && detail.historyIncomplete !== true, index: detail.index, now: nowFn() }), timeoutMs, { unread: true }).catch(() => ({ unread: true }));
    },
    // Issue #1355: the skills of a project's repositories and hosts, kept or asked for (skill-asks.mjs).
    skills: makeSkillReads({ redis, now: nowFn }),
    // Issue #1240: the councils of a project, one council and those of the requests that wait (council-view.mjs).
    councils: councilReads,
    // Issue #1357: the titles of `items` and who opened them, `{ titles: { [item]: title }, openedBy: { [item]: login } }`, or `{ unreachable: true }`: text a stranger chose,
    // for an operator's Tasks page and nothing else. A reader of its own, off the `work` service above, which the run page,
    // `/api/state` and `dispatch_work` read for every role, so a title is never in an answer nobody asked it of.
    async workTitles(items) {
      const forge = items.filter((item) => parseLocalItem(item) === null);
      const [got, own] = await Promise.all([
        forge.length === 0 ? { titles: {}, openedBy: {} } : withTimeout(makeWorkStore({ redis }).titlesOf(forge), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => ({ error: "error" })),
        // Issue #1358: the titles of tasks pi-dispatch keeps itself stand on the tasks, with who asked for each.
        forge.length === items.length ? { titles: {}, openedBy: {} } : withTimeout(folderTaskService.titlesOf(items), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => ({ error: "error" })),
      ]);
      if (got?.titles === undefined || own?.titles === undefined) return { unreachable: true };
      return { titles: { ...got.titles, ...own.titles }, openedBy: { ...got.openedBy, ...own.openedBy } };
    },
    // Issue #1792: who opened `item` and when, and who replied on it, each with a first sentence; null where nothing is kept of it, `{ unread: true }`
    // where that did not come. Other people's words, so for an operator's own page of that task and in no other answer, as a title is.
    async itemSaid(item) {
      const got = await withTimeout(itemSaidReader({ redis })(item), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => ({ error: "error" }));
      if (got === null) return null;
      return got.error === undefined ? { openedAt: got.openedAt, say: got.say, replies: got.replies, more: got.more } : { unread: true };
    },
    // Issue #1699: who merged `item`'s pull request, `{ pr, by }`, null where nothing is kept of it, `{ unread: true }` where that did not come. A name,
    // so for an operator's own page of that task alone, as who opened it is.
    async itemMerger(item) {
      const got = await withTimeout(makeWorkStore({ redis }).mergerOf(item), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => ({ error: "error" }));
      return got?.error === undefined ? got : { unread: true };
    },
    // Issue #1254: a project's roadmap, its proposal and its pins, and a person's changes to them (roadmap-view.mjs).
    roadmap: roadmapService,
    // Issue #1674: every goal with its subgoals, its story, and a person's changes to them (goals-service.mjs).
    goals: goalsService,
    // Issue #1328: a project's own views and a person's changes to them (project-views.mjs).
    projectViews: makeProjectViewsService({ redis, logsDir: paths.logsDir, fs, now: nowFn, projects: () => { const read = readProjects({ projectsPath: paths.projectsFile ?? null, fs }); return read.projects ?? (read.unset || read.missing ? [] : null); } }),
    // Issue #1316: the health targets, their states, issues and repair record (health-view.mjs). Never throws.
    health: (ask = {}) => withTimeout(healthReads.read(ask), FLEET_READ_TIMEOUT_MS, { unread: "store-unreadable" }),
    // Issue #1316: this machine's own probes with their paths, for its page and an operator alone. No other machine's paths are read.
    healthProbes: () => { const env = probeEnvFn() ?? {}; return { host: doctorSelfName(env), ...ownProbes(env) }; },
    // Issue #1242: what a project's council did, as its Settings count it, and what it knows. Never throws.
    councilRecord: (project, council, options = {}) => withTimeout(councilReads.settingsOf(project, council, options), FLEET_READ_TIMEOUT_MS, { unread: true }).catch(() => ({ unread: true })),
    // Issue #1358: what a person asked for through New task, and what became of it (new-task-view.mjs).
    newTask: makeNewTaskService({ redis }),
    // And pi's drafts of one (task-draft-view.mjs).
    taskDrafts: makeTaskDraftService({ redis }),
    // Issue #1697: and the pictures that come with a task (task-picture-view.mjs).
    taskPictures: makeTaskPictureService({ redis, aliasOf: makeWorkStore({ redis }).aliasOf }),
    // Issue #1698: the tasks that look like the one a person is writing (same-task-view.mjs).
    sameTasks: makeSameTaskService({ redis, folderTasks: folderTaskService, envOf: probeEnvFn }),
    // Issue #1860: and the tasks a To do became (todo-task-view.mjs).
    todoTasks: makeTodoTaskService({ redis }),
    // Issue #1668: and of a project's parts (parts-draft-view.mjs).
    partsDrafts: makePartsDraftService({ redis }),
    // Issue #1707: and of a goal's tasks (plan-draft-view.mjs).
    planDrafts: makePlanDraftService({ redis }),
    // Issue #1743: and the new steps of a To do (steps-draft-view.mjs).
    stepsDrafts: makeStepsDraftService({ redis }),
    // Issue #1674: and what pi would change about the goals, and what it may (goals-draft-view.mjs).
    goalsDrafts: makeGoalsDraftService({ redis, goals: goalsService, logsDir: paths.logsDir, fs, now: nowFn }),
    // And the tasks of a project with no forge, which stand in a store of their own (folder-task-view.mjs).
    folderTasks: folderTaskService,
    /**
     * Issue #1241: the switch that lets a project's council decide, for the two presses and the page that draws them. `standing(entry)` is how it stands now (`standingOf`), null where Valkey
     * did not answer; `hosts()` every live worker's row, or null where they are not all known; `open` and `close` the worker's own two writes, `{ unread: true }` where one may or may not have landed.
     */
    councilSwitch: {
      standing: (entry, options = { fresh: true }) => withTimeout(councilReads.standingOf(entry, options), FLEET_READ_TIMEOUT_MS, null).catch(() => null),
      hosts: async () => { const live = await readLiveHosts(redis, { now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS, prune: false }).catch(() => null); return Array.isArray(live?.hosts) && live.incomplete === undefined && live.unreachable === undefined ? live.hosts : null; },
      open: async ({ project, by, uncapped }) => {
        const at = async () => makeCouncilSwitches({ redis, now: nowFn }).open({ project, by, uncapped, records: (await makeCouncilStore({ redis, now: nowFn }).list(project.id, { limit: COUNCIL_LISTED })).records });
        const got = await withTimeout(at(), FLEET_READ_TIMEOUT_MS, { unread: true }).catch(() => ({ unread: true }));
        councilReads.forget();
        return got;
      },
      close: async ({ project, by }) => {
        const got = await withTimeout(makeCouncilSwitches({ redis, now: nowFn }).close({ project, why: "person", by }), FLEET_READ_TIMEOUT_MS, { unread: true }).catch(() => ({ unread: true }));
        councilReads.forget();
        return got;
      },
    },
    // Issue #1175: an answer or a withdrawal this console wrote. Drops the question store's read and the parked
    // rows' pending-answer scan, each otherwise kept for DOLLAR_RECORDS_TTL_MS, so the next snapshot's counts (Overview,
    // Needs you, Needs a look, Parked, the lanes) read the record as it now stands; and for DOLLAR_RECORDS_TTL_MS after it keeps
    // each new read QUESTION_READ_AFTER_WRITE_MS, so an answer the worker takes from its queue a few seconds later shows
    // within about a second. Another host's console keeps its own reads as before.
    forgetQuestions() {
      questionsEpoch += 1;
      questionsCache = null;
      approvalsCache = null;
      parkedPending = null;
      questionPending.clear();
      answerBackKept.clear();
      // Issue #1470: and the words, where a To do's ticks, its hold and a report that came back stand beside what pi asked.
      requestTextsKept.clear();
      questionsQuickUntil = nowFn() + DOLLAR_RECORDS_TTL_MS;
      // Issue #1240: and each project's kept councils: what a person decided, or took over, is what their list says next.
      councilReads.forget();
      // Issue #1357: and the lanes, or a task stays under Needs you with nothing to ask for their fifteen seconds.
      forgetLanes();
    },
    // Issue #1357: a job this console cancelled or started, whose task moves now: a cancelled one stood In line for the
    // lanes' fifteen seconds, and its row in the waiting list for that read's five.
    forgetLanes,
    forgetNeeds,
    // `waiting` (issue #737): true reads the waiting jobs into the snapshot's `waiting` (see the header); anything else
    // reads none, so a caller that draws no waiting job pays nothing for one.
    // `freshWaiting` bypasses the display cache for a setup preview/confirm that must observe the current IDs and
    // reserves. This remains a bounded observation, not a promise that another job cannot arrive afterwards.
    // `switchQueues` (issue #737): true reads every per-queue field over the queues the kill switch flips (`switchQueues`:
    // the registry's and every queue that exists), for a preview of a write that reaches them; anything else reads the
    // registry's queues, the set every surface draws. Such a snapshot reads at most `SWITCH_PREVIEW_QUEUES_MAX` of them
    // (and `opts.queue`, a one-queue preview's, wherever it stands), and says so beside them: `switchTotal`, how many the
    // switch flips; `switchTruncated`, true when `queueCounts` holds fewer; `switchIncomplete`, `SWITCH_SCAN_INCOMPLETE`
    // when the keyspace scan behind the set did not finish, else null. `switchLookupBound` (issue #963): true reads at most
    // the by-id lookup's set of them instead (`switchPreviewQueues`' `lookupBound`), for a caller that previews no switch.
    // `stopUnanswered` (issue #1072), with `switchQueues`: a registry read of this snapshot's own that got no answer
    // ends it there, rejecting with `registryUnansweredError` (`registryUnanswered: true`), where it went on to the scan
    // and every queue's reads, each waiting out its bound on the Valkey that just did not answer.
    // The waiting jobs and nothing else (issue #800), for a preview that names the ones a change would refuse. `snapshot` reads every
    // queue's counts, the run history and the schedulers besides, and a timeout around it stops the wait for them and not the reads,
    // so each preview of a slow Valkey left one running. This shares the snapshot's window and its one read (`waitingOf`), and a read
    // that failed answers `{ unreachable: true }`, which `readTriggerSkew` calls incomplete: never an empty line.
    // Issue #1340: the subscriptions' published state for the fleet's hosts, as the snapshot reads it, for a queued job's
    // run page whose wait names a subscription (that page reads the waiting jobs alone, no snapshot). A read that fails
    // is `{ state: "unavailable" }`, as the snapshot's.
    async subscriptionAuth() {
      const { view } = await fleetRead();
      return plansOfFleet(redis, view, nowFn);
    },
    async waiting() {
      const { queues, view } = await fleetRead();
      const projects = readProjects({ projectsPath: paths.projectsFile });
      const triggers = readTriggers({ triggersPath: paths.triggersPath, projects: projects?.projects ?? null, fs });
      return waitingOf(queues, Array.isArray(projects?.projects) ? projects.projects : null, Array.isArray(triggers?.triggers) ? triggers.triggers : null, false, view);
    },
    // Issue #1140: the open questions trigger `index` asked under `configDigest`, for the edit preview's count of those a
    // change withdraws (`countOpenQuestions`), bounded like every fleet read: a read that does not answer is unreachable.
    async openQuestionsOf(index, configDigest) {
      let entries;
      try { entries = parseTriggers(fs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath); } catch { return { unreachable: true }; }
      return withTimeout(countOpenQuestions({ redis, index, configDigest, entries }), FLEET_READ_TIMEOUT_MS, { unreachable: true });
    },
    // Issue #1141: the parked approvals of trigger `index` that the file `viaFs` holds (a preview's dry run) cancels and the
    // file as it stands keeps (`countParkedApprovals`), off the wide window's parked runs and, where the entry as it stands
    // sets a deadline, the approval store's deadline index, bounded like every fleet read: a read that does not answer is
    // unreachable.
    async parkedApprovalsOf(index, { fs: viaFs } = {}) {
      try {
        let deadlined = false;
        try { deadlined = Number.isSafeInteger(asWritten(parseTriggers(fs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath)[index])?.run?.gateTimeout); } catch { /* No deadline is known: the count is the parked runs'. */ }
        const [w, deadlines] = await Promise.all([
          withTimeout(wideRuns(), FLEET_READ_TIMEOUT_MS, null),
          deadlined ? withTimeout(readApprovalDeadlines(redis), FLEET_READ_TIMEOUT_MS, { ids: [], whole: false }).catch(() => ({ ids: [], whole: false })) : null,
        ]);
        if (!w) return { unreachable: true };
        const judgeRequest = makeParkedApprovalJudge({ triggersPath: paths.triggersPath, liveFs: fs, proposedFs: viaFs, parseTriggers });
        return await withTimeout(countParkedApprovals({ runs: w.runs, deadlines, index, store: makeApprovalStore({ redis }), judgeRequest }), FLEET_READ_TIMEOUT_MS, { unreachable: true });
      } catch {
        return { unreachable: true };
      }
    },
    // `viaFs` (issue #800): a preview asks what the PROPOSED file would refuse, by handing in the dry run's file system.
    // `timeoutMs` (issue #988): the bound of the read, every job's lookup and judging, where a caller names one (a page
    // hands it what is left of its deadline), `TRIGGER_SKEW_READ_MS` otherwise. The check then ends inside the caller's
    // time and says for itself that it was incomplete, where a caller that stopped waiting could only say nothing was
    // checked.
    // `allowedModelsFn` (issue #1078) is read once per check: the pool check's ceiling where a trigger has no `run.models`.
    // The question and approval stores (issues #1140 and #1141) are this reader's client, read by the checks' own reads and
    // never written.
    async triggerSkew(index, waiting, { fs: viaFs = fs, timeoutMs = TRIGGER_SKEW_READ_MS, byEntry = false } = {}) {
      let allowedModels;
      try { allowedModels = allowedModelsFn(); } catch { allowedModels = undefined; }
      let questionStore = null;
      try { questionStore = makeQuestionStore({ redis }); } catch { /* No client: a question job is not judged, and the read says so. */ }
      let approvalStore = null;
      try { approvalStore = makeApprovalStore({ redis }); } catch { /* The same for a job the approval check reads. */ }
      return readTriggerSkew({ index, waiting, triggersPath: paths.triggersPath, fs: viaFs, allowedModels, questionStore, approvalStore, byEntry, lookupJob: async (name, id) => {
        const queues = await fleetQueues();
        const q = queues.find((q) => q.name === name) ?? (pool.has(name) ? queueNamed(name) : null);
        return q ? q.getJob(id) : null;
      }, timeoutMs });
    },
    // Issue #1145: the jobs in line `judge` refuses (`readModelRoleSkew`), each looked up as `triggerSkew` looks one up, for
    // the model role edit preview, inside the same bound.
    // Issue #1155: with the live hosts read once beside it, written to by nobody (`prune: false`), for the host checks.
    async modelRoleSkew(waiting, judge, { timeoutMs = TRIGGER_SKEW_READ_MS } = {}) {
      return readModelRoleSkew({ waiting, judge, readHosts: () => readLiveHostsFn(redis, { timeoutMs, prune: false }), lookupJob: async (name, id) => {
        const queues = await fleetQueues();
        const q = queues.find((q) => q.name === name) ?? (pool.has(name) ? queueNamed(name) : null);
        return q ? q.getJob(id) : null;
      }, timeoutMs });
    },
    async snapshot(opts = {}) {
      const waiting = opts?.waiting === true;
      // Started BEFORE the queue discovery is waited for (issue #961), and awaited after it: on a Valkey that stopped
      // answering each waits out a bound of its own, and one after the other a kill switch preview paid for both.
      const mergedRead = mergedRunsOn(redis, { logsDir: paths.logsDir, limit: RUNS_ON_DASHBOARD, prune }).catch(() => ({ runs: [], hosts: [], mirror: "off" }));
      // Issue #1136: the residents the triggers file declares, each joined with what its worker keeps in Valkey, started
      // here beside the other reads and bounded on its own (`RESIDENTS_READ_MS`); a file with no residents reads nothing.
      const residentsRead = readResidentsView({ triggersPath: paths.triggersPath, redis, fs, now: nowFn() }).catch(() => ({ state: "read", rows: [], unreadable: "error" }));
      // Issue #1359 (#1462): the workflows that stopped for a person, one need each, bounded on their own beside the residents'.
      const stoppedRead = withTimeout(dispatchersService.stopped(), FLEET_READ_TIMEOUT_MS, { rows: [], unreadable: "timeout" }).catch(() => ({ rows: [], unreadable: "error" }));
      // Issue #1580: the faults behind several stopped runs, open and over (`faultRows`), one read of one value, and this console's settings.
      const faultsRead = faultsNow();
      // Issue #1651: whether a run ever ended here, past every record's expiry; null where that was not read.
      const ranRead = Promise.resolve().then(() => readRunsEver(redis, { timeoutMs: FLEET_READ_TIMEOUT_MS })).catch(() => null);
      const preview = opts?.switchQueues === true ? await switchPreviewQueues(opts?.queue, { lookupBound: opts?.switchLookupBound === true, stopUnanswered: opts?.stopUnanswered === true }) : null;
      // The registry as THIS snapshot's own read saw it (`fleetRead`'s view, issue #1036), beside the queues that read
      // named. Every mark below that speaks of the registry is this value's, never the reader's variables, which
      // another call may write while this one waits on its queues.
      const { queues, view: registry } = preview !== null ? preview : await fleetRead();
      const merged = await mergedRead;
      // The cron ids this deployment declares, read from the triggers file the same tick already reads SYNCHRONOUSLY.
      // Since issue #267 each scheduler's stall count is its own key, so the reader has to name them -- and naming them
      // from config is the repo's own doctrine for exactly this shape (`scoped-limits.json` enumerates every scope that
      // can carry a claim; `no KEYS, no SCAN, and no index set to leak`). A keyspace scan was measured and refused for
      // `wait:held` and `host:h:*` because the panel reads every second and a scan walks hardest when nothing is
      // registered. With the instructions TEXT beside the view rather than inside it (issue #482): the view's records
      // are the model-callable `dispatch_triggers` result, and the words belong to the overlay alone.
      let triggerEntries = null;
      // The projects as the WORKER reads them (issue #499 part C), read here rather than beside the settings below so the
      // waiting read (issue #737) can name a waiting job's project from it, and a row the pool its project has (issue #1683).
      const projectsView = readProjects({ projectsPath: paths.projectsFile });
      const { view: triggersView, instructions: triggerInstructions, tasks: triggerTasks } = readTriggersWithInstructions({
        triggersPath: paths.triggersPath, projects: projectsView?.projects ?? null, includeTasks: true, onEntries: (entries) => { triggerEntries = entries; reviewFlows = reviewFlowsOf(entries); },
      });
      const localEventStatusesRead = readLocalEventStatuses(redis, triggersView?.triggers);
      const cronIds = Array.isArray(triggersView?.triggers)
        ? triggersView.triggers.filter((t) => t?.type === "cron" && typeof t?.id === "string" && t.id !== "").map((t) => t.id)
        : [];
      // Issue #1357: the roadmaps that wait for a person, started beside the other reads and awaited at the end.
      const roadmapsRead = roadmapsWaitingOf(projectsView);
      const refusedAsked = opts?.refusedHosts === true ? refusedRead() : null;
      // Issue #1573: and the decisions each project's goal waits for.
      const decisionsRead = goalDecisionsOf(projectsView);
      // Issue #1734: the machines that do not answer, or are back since less than a day, with what became of their work.
      const awayRead = withTimeout(awayReads.read({ hosts: registry.hosts }), FLEET_READ_TIMEOUT_MS, { rows: [], unreadable: "timeout" }).catch(() => ({ rows: [], unreadable: "error" }));
      // Issue #737: the waiting jobs, started now beside the queue reads and awaited at the end (cached, so at most one
      // read per WAITING_TTL_MS). Null when this call did not ask for them.
      const waitingRead = waiting === true ? waitingOf(queues, Array.isArray(projectsView?.projects) ? projectsView.projects : null, Array.isArray(triggersView?.triggers) ? triggersView.triggers : null, opts?.freshWaiting === true, registry, opts?.workQuick === true) : null;
      // A queue whose paused state or counts Valkey answers with an error (its meta key holding a string, say) is that
      // one queue not read, named in `queueErrors` with the reply's code, never a snapshot that fails for the whole
      // fleet. On a switch preview's read since issue #1053, where the one-queue preview had refused every queue for it;
      // on EVERY read since issue #1064: the per-tick read still failed whole, so every page of a deployment with one
      // such key said that Valkey could not be read while Valkey answered and every other queue read fine. A page
      // draws `queueCounts` as the queues it read, so the snapshot carries `queueErrors` on every read for it to say
      // which queue is missing from them. Any other failure (no answer, a connection that failed) is no answer about
      // any queue and still fails the snapshot, as before.
      const errorReply = (read) => Promise.resolve(read).catch((e) => {
        if (replyErrorCode(e) === null) throw e;
        return { [ERRORED_READ]: replyErrorCode(e) };
      });
      const [pausedRead, countsRead, workerList, dayRaw, weekRaw, monthRaw, tokenRaw, schedulerLists, activeLists, stallCounts] = await Promise.all([
        Promise.all(queues.map((q) => errorReply(q.isPaused()))),
        Promise.all(queues.map((q) => errorReply(q.getJobCounts("waiting", "active", "paused", "delayed", "failed")))),
        // Inside the promise: a throw while building a replacement, right here in this list, would orphan the reads above it.
        Promise.resolve().then(() => queueNamed(queue.name).getWorkers()).catch(() => []),
        redis.get(dayKey()),
        redis.get(weekKey()),
        redis.get(monthKey()),
        redis.get(tokenDayKey()), // issue #25 daily token spend (budget:t:YYYY-MM-DD)
        // The shared queue's failure is UNCAUGHT (the panel must not draw a scheduler list it could not read), a host
        // queue's is caught: one unreachable host degrades one host's triggers, never the view. Caught to null, never
        // `[]` (issue #986): an empty list there said that host has no schedules, which nobody read. The snapshot says
        // so in `schedulersReadInPart`.
        Promise.all(queues.map((q, i) => (i === 0 ? q.getJobSchedulers(0, -1, true) : q.getJobSchedulers(0, -1, true).catch(() => null)))),
        // The active jobs, `activePerQueue` per queue (issue #641): one for the TUI, the console's bound for the console.
        // A queue whose read failed answers null, never `[]` (issue #962): an empty list there would say that queue runs
        // nothing, which nobody read. The snapshot says so in `activeUnreachable`.
        Promise.all(queues.map((q) => q.getActive(0, activePerQueue - 1).catch(() => null))),
        // Per-scheduler stall counts (money backstop) for the cron drill-in; reuses the held client like the budget
        // GETs. ONE MGET for every declared cron id, so this stays one round trip however many schedulers exist. An
        // absent key reads as an honest 0 -- a scheduler that has never stalled -- which is the same posture
        // `readScopedBudget` takes for a scope that has never run.
        cronIds.length > 0 ? redis.mget(...cronIds.map((id) => stallKey(id))).catch(() => null) : Promise.resolve([]),
      ]);
      const workers = Array.isArray(workerList) && workerList.length > 0 ? workerList.length : "unknown";
      // Whether a host's own queue may exist that this read did not ask. The hosts' queues are named by the registry, so:
      // while it was never read, only the shared queue is asked (issue #962); and after a read in part, a host whose row
      // was not read and that has no last row here is in no set (issue #1036: a console whose FIRST registry read was in
      // part, or a row Valkey answers with an error from the start). A host not read that has a last row keeps its queue
      // in the set, so it does not count. The lists read queue by queue (`active`, `schedulers`) are floors while true.
      const hostQueuesUnasked = (registry.degraded !== null && registry.hostsAt === null) || registry.unasked;
      // The queues whose read got an error reply, each with the first reply's code, and every other queue as it was
      // read: an errored queue is in neither `queueCounts` nor the sums, and `queueErrors` names it,
      // `{ <queue>: <code> }`, the name and shape `pi-dispatch status` prints (`{}` when none).
      const erroredCode = (i) => pausedRead[i]?.[ERRORED_READ] ?? countsRead[i]?.[ERRORED_READ] ?? null;
      const queueErrors = Object.fromEntries(queues.flatMap((q, i) => (erroredCode(i) === null ? [] : [[q?.name ?? "-", erroredCode(i)]])));
      // Of those, the queues whose paused flag WAS read, with the flag (`queueErrorsPaused`, present only when not
      // empty): the error was their counts' alone, so a surface says paused or running of them, never "not known".
      const queueErrorsPaused = Object.fromEntries(queues.flatMap((q, i) => (erroredCode(i) !== null && typeof pausedRead[i] === "boolean" ? [[q?.name ?? "-", pausedRead[i]]] : [])));
      const readAt = queues.flatMap((_, i) => (erroredCode(i) === null ? [i] : []));
      const pausedStates = readAt.map((i) => pausedRead[i]);
      const countsPer = readAt.map((i) => countsRead[i]);
      // Summed across the fleet, because a count of one queue is not a count of the deployment.
      const counts = {};
      for (const c of countsPer) for (const [k, v] of Object.entries(c ?? {})) counts[k] = (counts[k] ?? 0) + Number(v ?? 0);
      // A HALF-paused deployment must read as neither whole one: `every` is the honest AND, and `some` carries the
      // disagreement out so the header can name it rather than rounding it to one side.
      // Over the queues that were READ, and so never "wholly paused" while one was not (issue #1064): with a queue left
      // out for an error reply, `every` held for the rest alone, and held for no queue at all when none was read. The
      // partial flag stays evidence of a paused queue that was read: true when one is paused and the fleet is not known
      // wholly paused, which a queue that was not read never makes true by itself. So, with `queueErrors` not empty:
      // every read queue paused is "partly paused", none paused is "running", and each surface names the queue beside it.
      const pausedState = Object.keys(queueErrors).length === 0 && pausedStates.every(Boolean);
      const pausedPartial = !pausedState && pausedStates.some(Boolean);
      const schedulerList = schedulerLists.flatMap((list) => (Array.isArray(list) ? list : []));
      // ONLY the id, the queue and the start off each active Job -- a Job's `.data` holds issue title/body/username
      // (PII), so it never enters the snapshot (no-pii-in-logs, INT-RUN-HISTORY-FILE-CONTRACT). The host is read off
      // the registry rows this tick already holds (a host publishes the ids it runs), never off the Job.
      const hostOfJob = new Map();
      for (const h of registry.hosts) for (const j of parseLiveJobs(h?.jobs).jobs ?? []) if (typeof h?.name === "string") hostOfJob.set(j.id, { host: h.name, project: j.p ?? null, size: j.m !== null || j.c !== null ? { memMiB: j.m, cpuCenti: j.c } : null });
      // Issue #646: of a Job's `.data`, ONE boolean (`steer`) and the run id it names (`recoveryOf`, through `runIdOf`)
      // are read, and the run id never leaves this function: it only spells the inbox keys below and, since issue #662,
      // the progress keys (a #645 recovery writes its progress under its RUN's id, so a `.r1` row read by its own id
      // showed none).
      const steerRows = [];
      const runIds = [];
      const underway = new Map();
      const active = activeLists.flatMap((list, qi) =>
        (Array.isArray(list) ? list : []).map((j) => {
          const row = {
            jobId: typeof j?.id === "string" ? j.id : j?.id === undefined || j?.id === null ? null : String(j.id),
            queue: queues[qi]?.name ?? "-",
            startedAt: Number.isSafeInteger(j?.processedOn) && j.processedOn > 0 ? j.processedOn : null,
            host: hostOfJob.get(String(j?.id))?.host ?? null,
            project: hostOfJob.get(String(j?.id))?.project ?? null,
            size: hostOfJob.get(String(j?.id))?.size ?? null,
          };
          // Issue #1254: which item it works on, by its id-only label (the run record's own `targetFor`), so a roadmap can
          // say an item is being worked: a forge job's, and a task's that pi-dispatch keeps itself (issue #1358), read off the job's own
          // id; never a title, and never a folder a run works in.
          const named = isForgeKind(j?.data?.kind) && j.data.cron !== true ? targetFor(j.data.kind, j.data) : j?.data?.kind === "local" ? itemOfFolderJob(row.jobId) : null;
          const forgeTarget = typeof named === "string" && /^[A-Za-z0-9._:/#! -]{1,300}$/.test(named) ? named : null;
          if (forgeTarget) Object.assign(row, { kind: j.data.kind, target: forgeTarget });
          // Issue #1884: that it is a review, and the pull request it looks at where that is not its own item. Not as its `target`: a
          // review works on no item, so no board or roadmap may say that one is being worked because of it.
          if (isReviewRun(j?.data, reviewFlows)) {
            const looked = forgeTarget ?? (j.data.kind === "merge-review" || j.data.purpose === "merge-review" ? targetFor(j.data.kind, j.data) : null);
            Object.assign(row, { review: true, ...(typeof looked === "string" && /^[A-Za-z0-9._:/#! -]{1,300}$/.test(looked) ? { reviewed: looked } : {}) });
          }
          const key = retryWorkKey(row, j?.data);
          if (key !== null) underway.set(row.jobId, key);
          // Issue #1514: when the job was asked for, and whether that time cannot say it. The queue time is the pickup's own
          // first ask time (item-closed.mjs), and a retry keeps it: BullMQ writes `timestamp` only when it stores a job
          // (storeJob.lua), so a later attempt is judged by its first queue time like any job, and `attemptsMade` is not
          // passed. A recovery is a new job, asked for when its base run was: `recoveryOfCreatedAt` (recovery-queue.mjs, issue
          // #811); a `.r1` made before that field has none, and stays `started`, said whatever the times. An answer's
          // continuation (`answer`) was asked for before the close however late it started; a close trigger's job (`close`)
          // was asked for by it. The current attempt's `startedAt` (`processedOn`) moves on every retry and says neither. A
          // forge job's alone: a task pi-dispatch keeps itself has no forge's close to compare with.
          if (forgeTarget && isForgeKind(j.data.kind)) {
            const baseAt = j.data.recoveryOf !== undefined && Number.isSafeInteger(j.data.recoveryOfCreatedAt) && j.data.recoveryOfCreatedAt > 0 ? j.data.recoveryOfCreatedAt : null;
            row.askedAt = baseAt ?? (Number.isSafeInteger(j?.timestamp) && j.timestamp > 0 ? j.timestamp : null);
            const exempt = itemClosedExempt(j.data, { attemptsMade: 0 });
            const word = exempt === "started" && baseAt !== null ? null : exempt;
            if (["close", "answer", "started"].includes(word)) row.closeExempt = word;
          }
          // Issue #1357: what a follow-up went back for and which try it is, numbers and a closed word, on a follow-up's row alone.
          const followUp = activeFollowUpOf(j?.data?.followUp);
          // Issue #1309: and the trigger it goes back for, so that turning those off can say that this one goes on.
          const madeBy = j?.data?.trigger?.matched?.index;
          if (followUp !== null) row.followUp = { ...followUp, ...(Number.isSafeInteger(madeBy) && madeBy >= 0 ? { triggerIndex: madeBy } : {}) };
          // Issue #1710: the row that queued it and that row's type, as its run record will say them (`triggerIndex`, `triggerType`), so an
          // automation's page can show what it has at work before a record exists. A number and a closed word.
          const byType = j?.data?.trigger?.matched?.type;
          if (Number.isSafeInteger(madeBy) && madeBy >= 0 && typeof byType === "string" && /^[a-z_]{1,32}$/.test(byType)) Object.assign(row, { triggerIndex: madeBy, triggerType: byType });
          if (j?.data?.steer === true && row.jobId !== null) steerRows.push({ row, runId: runIdOf(j) });
          const runId = row.jobId === null ? null : runIdOf(j);
          runIds.push(typeof runId === "string" ? runId : runId === null || runId === undefined ? null : String(runId));
          return row;
        }),
      );
      // Issue #646: each steer-armed active job's inbox WITHOUT ITS TEXT (`listInboxPublic`: id, mode, source, state,
      // at, bytes), for the console's state API and the TUI's ACTIVE row. Started now beside the progress MGET, at most
      // STEER_INBOX_ROWS_MAX of them, each one bounded MULTI on the held client. A row that is not armed carries neither
      // field, so a deployment that never steers reads the snapshot it always did.
      const inboxRead = Promise.all(
        steerRows.slice(0, STEER_INBOX_ROWS_MAX).map(({ runId }) => withTimeout(listInboxPublic({ redis, runId }).catch(() => ({ error: "valkey" })), FLEET_READ_TIMEOUT_MS, { error: "timeout" })),
      );
      // Issue #712: whether each of those runs takes a message NOW (`run:steer:open:<runId>`, the inbox's one authority,
      // the run page's `readJobInbox` reads the same key), so the TUI offers its steer keys only where the console offers
      // its forms. An armed run whose venue could not deliver never opens it. One EXISTS each, beside the list read.
      const openRead = Promise.all(
        steerRows.slice(0, STEER_INBOX_ROWS_MAX).map(({ runId }) => withTimeout(steerIsOpen({ redis, runId }).catch(() => null), FLEET_READ_TIMEOUT_MS, null)),
      );
      // Issue #644: each active job's progress, INTEGERS AND A CHARSET-CHECKED TOOL NAME ONLY (`activeProgressOf`): the
      // snapshot is what lists, hub panels and `/api/state` are drawn from, so the model's phase names and note never
      // enter it. ONE MGET for the first PROGRESS_BATCH_MAX ids, started now and awaited at the end, so it rides beside
      // the reads below rather than adding a round trip to the tick. Unreadable: every row's progress is null.
      const progressRead = readProgressMany(redis, runIds, { timeoutMs: FLEET_READ_TIMEOUT_MS });
      // The scoped limits + their live counters (issue #242): GET only the windows a row caps, each cell caught
      // individually so one bad read degrades one cell, never the snapshot. Keys recomputed from the shared
      // scopeKeyPrefix, so this reader and the worker's writer cannot drift.
      const scopedLimits = readScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath });
      const limitRows = Array.isArray(scopedLimits?.limits) ? scopedLimits.limits : [];
      const scopedNow = new Date();
      const scopedBudget = {
        rows: await Promise.all(
          limitRows.map(async (l) => {
            const prefix = scopeKeyPrefix(l.scope);
            const cell = (key) => redis.get(key).then((v) => Number(v ?? 0), () => null);
            const row = {};
            if (Number.isInteger(l.day)) row.day = await cell(dayKey(scopedNow, prefix));
            if (Number.isInteger(l.week)) row.week = await cell(weekKey(scopedNow, prefix));
            if (Number.isInteger(l.month)) row.month = await cell(monthKey(scopedNow, prefix));
            return row;
          }),
        ),
      };
      // Jobs the worker is holding on run.waitFor (issue #230). Caught individually like the scoped cells above, so a
      // dead key or a slow SCAN degrades one section rather than the whole snapshot. Reads the worker's own
      // `wait:job:*` hashes and never a delayed Job: a delayed job's `.data` holds the issue title and body.
      const held = await heldJobs(redis, { prune }).catch((err) => ({ unreachable: err?.message ?? String(err) }));

      // The failed set's first surface (issue #289). Each Job lives for one statement and ONLY host-chosen fields enter
      // the snapshot -- id, attempt count, the worker's own scrubbed throw message, the queue name and the finish
      // instant. Only a fixed reason for setting a retry aside can come out of checking a trigger against the job's
      // data. No match value or item text crosses. A key-set pin holds the projection closed. Caught
      // as a unit like `held` above, so an unreadable failed set degrades one section, never the snapshot.
      const failed = await (async () => {
        const lists = await Promise.all(queues.map((q) => q.getFailed(0, FAILED_PER_QUEUE - 1)));
        const rows = lists
          .flatMap((list, qi) =>
            (Array.isArray(list) ? list : []).map((j) => ({
              jobId: j?.id ?? "-",
              attemptsMade: Number(j?.attemptsMade ?? 0),
              attempts: Number.isSafeInteger(j?.opts?.attempts) && j.opts.attempts > 0 ? j.opts.attempts : null,
              failedReason: scrubReason(j?.failedReason),
              queue: queues[qi]?.name ?? "-",
              endedAt: Number(j?.finishedOn ?? 0),
              ...retryOff(j, triggerEntries, projectsView?.projects),
            })),
          )
          .sort((a, b) => b.endedAt - a.endedAt)
          .slice(0, FAILED_LIMIT);
        const total = counts.failed ?? 0;
        return { rows, more: Math.max(0, Number(total) - rows.length) };
      })().catch((err) => ({ unreachable: err?.message ?? String(err) }));

      // The dollar windows (issue #501, part 7): null when no dollar window is set, so a deployment without one renders
      // exactly the panel it always did. Caught as a unit, like `held`.
      const settings = readSettingsView({ settingsFile: paths.settingsFile });
      const dollars = await dollarWindows(settings?.overlay, limitRows).catch((err) => ({ rows: [], unreachable: err?.message ?? String(err) }));

      // Issue #641: the parked runs and the day's failures, off the wide window (cached, so at most one read of it per
      // DOLLAR_RECORDS_TTL_MS). Caught as a unit: a failure here costs these two fields, never the snapshot.
      const nowMs = nowFn();
      const fold = await wideRuns().then(
        async (w) => { const [questions, approvals] = await Promise.all([questionsRead(w.runs), approvalsRead(w.runs)]); return { w, questions, approvals, firsts: await firstOfQuestions({ redis, questions, approvals }), reviewAsked: questionsOfReviews(questions, reviewFlows), projects: readProjects({ projectsPath: paths.projectsFile, fs })?.projects ?? null }; },
      ).then(
        ({ w, questions, approvals, firsts, reviewAsked, projects }) => ({
          // Answered runs are dropped BEFORE the chain counter is read, so a run nobody waits on costs no fs call. Issue
          // #917: a run that names a question is judged by its record, and open fresh questions are rows of their own.
          parked: readParkedRuns({ runs: w.runs, now: nowMs, sessionsDir: paths.sessionsDir ?? null, fs, unansweredOnly: true, questions, approvals, projects }).map((p) => (reviewAsked.has(p.question?.id) ? { ...p, review: true } : p)).map((p) => (firsts.has(p.question?.id) ? { ...p, first: firsts.get(p.question.id) } : p)),
          // Issue #1461: the items the open questions of automations that are always on name, for the lanes alone.
          residentAsks: residentAsksOf(questions, projects),
          // Issue #1470: which generations each open question asks at, for the scan that looks for its answer: no row carries it.
          questionAsks: new Map((Array.isArray(questions.open) ? questions.open : []).map((q) => [q.id, { generation: q.generation, ...(q.same ? { same: q.same } : {}) }])),
          // Issue #1357: the approval requests a person ended, for their tasks' stories.
          approvalsEnded: endedApprovalsOf(w.runs, approvals),
          // By the console's word (issue #737), as `refusalsIn` counts refusals: a recovery end is recorded `policy` and
          // reads "failed" on every surface, so the overview's count and the runs page's agree.
          failures24h: w.runs.filter((r) => outcomeWord(r?.outcome, r?.reason).word === OUTCOME_WORDS.failed.word && runAt(r) >= nowMs - DAY_MS && runAt(r) <= nowMs).length,
          // Issue #710: the day's refusals beside its failures, off the same window, so the overview says both.
          refusals24h: refusalsIn(w.runs, nowMs),
          // A floor when the window ended before the day did: every one of WIDE_RUNS runs is inside the day. The same
          // window, so the same floor holds for `refusals24h`.
          failures24hFloor: w.runs.length >= WIDE_RUNS && runAt(w.runs[w.runs.length - 1]) >= nowMs - DAY_MS,
          // A question store that did not answer makes the list as unknown as a window not read whole (issue #917).
          parkedUnreachable: w.partial ? scrubReason(w.partial) : questions.unreachable ? scrubReason(questions.unreachable) : approvals.unreachable ? scrubReason(approvals.unreachable) : null,
          // Issue #917: the open questions past the read's bound (OPEN_QUESTIONS_MAX), which Needs you counts
          // aloud, never cut silently. 0 when every open question was read, or when the store was not (then unknown).
          // Issue #1309: and the open approvals past theirs.
          parkedQuestionsMore: (Number.isSafeInteger(questions.more) && questions.more > 0 && !questions.unreachable ? questions.more : 0) + (Number.isSafeInteger(approvals.more) && !approvals.unreachable ? approvals.more : 0),
          recordReasons: newestReasonsOf(w.runs),
          recordDetails: new Map(w.runs.map((r) => [r.jobId, r]).reverse()),
          recordsWhole: w.whole === true,
          // Issue #897: the window, for which failed jobs a later run has superseded (`makeSuperseded`).
          window: w,
          windowRuns: w.runs,
          // Issue #737: the overview's day of runs, its spend per hour and its soft-hold refusals, off the same window.
          runsDay: runsDayOf(w, nowMs, reviewFlows),
          spendByHour: spendByHourOf(w, nowMs),
          softHoldToday: softHoldTodayOf(w, nowMs),
        }),
        // An empty `parked` alone would read as "nobody is waiting"; `parkedUnreachable` says the list is not known. The
        // three day folds are null for the same reason: not known, never an empty day.
        (err) => ({ parked: [], failures24h: null, refusals24h: null, failures24hFloor: false, parkedUnreachable: scrubReason(err?.message ?? String(err)) || "the runs could not be read", recordReasons: new Map(), runsDay: null, spendByHour: null, softHoldToday: null }),
      );
      // Issue #710: each failed job's record reason (its newest record in the wide window), the closed enum alone, so the
      // fleet page can say why in the row. BullMQ's own `failedReason` stays the operator's free text, never in a row.
      if (Array.isArray(failed?.rows)) for (const row of failed.rows) {
        row.reason = fold.recordReasons.get(row.jobId) ?? null;
        row.hasRecord = fold.recordReasons.has(row.jobId);
        row.target = fold.recordDetails?.get(row.jobId)?.target ?? null;
        row.outcome = fold.recordDetails?.get(row.jobId)?.outcome ?? null;
      }
      // Issue #897: the run that did a failed job's work since (its id), or null: Needs you no longer asks for it, Fleet
      // links the run instead of offering a paid Retry, and bulk Retry leaves it out. Null throughout when the window
      // could not be read, so a read that failed never hides a failure.
      if (Array.isArray(failed?.rows)) {
        const superseded = fold.window ? await superseding.of(failed.rows, fold.window).catch(() => supersededFailures(failed.rows, fold.window.runs)) : new Map();
        for (const row of failed.rows) row.supersededBy = superseded.get(row.jobId) ?? null;
      }

      // Issue #1240: the council each waiting request was put to, its record beside the row (no text in one, `INT-COUNCIL-RECORD`):
      // one read of them all. Where it failed, `councilsUnreachable` says so, and no row says that a request has none.
      const councilRows = fold.parked.filter((p) => councilIdOfRow(p) !== null);
      const councilsOf = councilRows.length === 0 ? new Map() : await withTimeout(councilReads.ofRows(councilRows), FLEET_READ_TIMEOUT_MS, null).catch(() => null);
      for (const p of councilsOf === null ? [] : councilRows) { const record = councilsOf.get(councilIdOfRow(p)); if (record !== undefined) p.council = record; }
      // Issue #647: whether each waiting park is being answered now (a job queued or running on its target, which has no
      // record yet: `readPendingOnTargets`, the rule the Chat panel and the planner use). Read only while something is
      // parked, and at most once per DOLLAR_RECORDS_TTL_MS for the same parks, so a park left for days does not list the
      // queues on every tick. `pendingScan` per row is the scan's answer for its target (`pendingScanFor`, the shape the
      // shared verdict `parkedVerdictOf` reads, so the inbox and the Chat panel decide alike), and `answering` the same
      // read as the job's id, false (the scan saw everything and found none), or null (unknown: partial or unreadable).
      // Issue #917: a fresh-mode question is answered by binding a reply to its record, never by whatever job is queued on
      // its item, so its item is not scanned: its row is never marked "answering" by an unrelated job. Issue #1166: nor is a
      // resident's question, which has no item at all; nor a To do of either mode (issue #1470), which only a report settles.
      // Issue #1470: what answers one of those but a resident's is the one job that carries its id, so that is looked for in the
      // same scan: until a worker binds it, every list says that it was answered, and none offers to answer it again. One that answers
      // an earlier ask, which asked for something else, is no answer to this one: the worker refuses it when it gets to it.
      const onRecord = (p) => p?.question?.mode === "fresh" || p?.question?.mode === "page" || isTodo(p?.question);
      const scanned = fold.parked.filter((p) => !onRecord(p));
      const asked = fold.parked.filter((p) => onRecord(p) && p.question.mode !== "page" && p.question.state === "open" && typeof p.question.id === "string");
      for (const p of fold.parked) if (onRecord(p)) p.answering = false;
      if (scanned.length > 0 || asked.length > 0) {
        const parkKey = [...scanned.map((p) => `${p.kind}\u0000${p.target}\u0000${p.jobId}`), ...asked.map((p) => `${p.question.id}\u0000${p.question.generation}`)].join("\n");
        let pending = parkedPending;
        if (!pending || pending.key !== parkKey || nowMs < pending.at || nowMs >= pending.until) {
          const epoch = questionsEpoch;
          const got = await readPendingOnTargets({ queues, targets: scanned.map((p) => ({ kind: p.kind, target: p.target, runId: typeof p.jobId === "string" ? p.jobId : null })), questions: asked.map((p) => ({ kind: p.kind, id: p.question.id, generation: p.question.generation, ...fold.questionAsks?.get(p.question.id) })), timeoutMs: FLEET_READ_TIMEOUT_MS });
          pending = { at: nowMs, key: parkKey, got, until: questionsKeepUntil(nowMs, Boolean(got?.unreachable)) };
          if (epoch === questionsEpoch) parkedPending = pending;
        }
        const got = pending.got;
        for (const p of asked) {
          const answer = got?.byQuestion?.get(p.question.id);
          if (answer) Object.assign(p, { answering: answer.jobId, answeringBy: answer.by });
        }
        for (const p of scanned) {
          p.pendingScan = pendingScanFor(got, targetKeyOf(p.kind, p.target));
          const facts = pendingFactsOf(p.pendingScan);
          p.answering = facts.pending === true ? facts.pendingJobId : facts.pending === false ? false : null;
        }
      }

      const progressGot = await progressRead;
      active.forEach((row, i) => {
        row.progress = runIds[i] === null ? null : activeProgressOf(progressGot.byId?.[runIds[i]]);
      });
      const inboxGot = await inboxRead;
      const openGot = await openRead;
      steerRows.forEach(({ row }, i) => {
        row.steer = true;
        // true, false, or null when unread (past the bound, or a read that failed): never guessed open.
        row.steerOpen = openGot[i] === true ? true : openGot[i] === false ? false : null;
        // null: past the per-tick bound, or unreadable this tick. Never `[]`, which would say "no message".
        row.inbox = Array.isArray(inboxGot[i]?.entries) ? inboxGot[i].entries.map((e) => publicInboxEntry(e)) : null;
      });

      const waitingJobs = waitingRead === null ? null : await waitingRead;
      if (Array.isArray(failed?.rows)) markRetryAlternatives(failed.rows, fold.windowRuns, underway, waitingJobs?.rows);
      if (Array.isArray(waitingJobs?.rows)) for (const row of waitingJobs.rows) Object.assign(row, waitingSizeOf(row, { entries: triggerEntries, projects: projectsView?.projects, limits: limitRows, env: dollarEnvFn() ?? {} }));
      if (waitingJobs && Array.isArray(held?.rows)) for (const row of held.rows) row.project = waitingJobs.rows?.find((job) => job.jobId === row.jobId)?.project ?? null;
      // Issue #1309 part 2: the lanes of work in flight, only on a call that asked (Home, `/api/state`, dispatch_work),
      // kept WORK_LANES_KEEP_MS so a live page's ticks do not list the queues each time.
      // Issue #1357: each lane's cards only for the board's call (`work: "cards"`), off the same kept read: `/api/state`, Home
      // and the agents' tools get the block they always did.
      const waitingNow = () => waitingRead ?? waitingOf(queues, Array.isArray(projectsView?.projects) ? projectsView.projects : null, Array.isArray(triggersView?.triggers) ? triggersView.triggers : null, false, registry, opts?.workQuick === true);
      const lanesRead = opts?.work === true || opts?.work === "cards" ? await workLanesOf(active, fold.parked, queues, nowMs, waitingNow, { activeUnread: activeLists.some((list) => !Array.isArray(list)) || Boolean(hostQueuesUnasked), parkedUnread: Boolean(fold.parkedUnreachable), questions: Array.isArray(fold.residentAsks) ? fold.residentAsks : [] }, opts?.workQuick === true) : null;
      const workBlock = lanesRead === null || opts?.work === "cards" ? lanesRead : (({ cards: _cards, ...block }) => block)(lanesRead);
      const goalDecisions = await decisionsRead;
      const { councilsUnread: roadmapCouncilsUnread = false, ...roadmapsWaiting } = (await roadmapsRead) ?? { none: true };
      return {
        // Issue #1357: the roadmaps that wait for a person, by project, counts and a time (`roadmapsWaitingOf`): Needs you's
        // rows on Home and Tasks, and the badge beside Tasks on every page. Never what a roadmap asks in words, which an
        // operator's page reads for itself. Absent where no project keeps a roadmap.
        ...(roadmapsWaiting.none !== true ? { roadmapsWaiting } : {}),
        // Issue #1573: the decisions each project's goal waits for, counts and a day, on the same terms.
        ...(goalDecisions === null ? {} : { goalDecisions }),
        // Issue #1309 part 2: `{ read, lanes, items }` (work-view.mjs `readWorkLanes`), only on a call that asked.
        ...(workBlock !== null ? { work: workBlock } : {}),
        defaultSize: resolveJobSize({ env: dollarEnvFn() ?? {} }),
        waitMaxChecks: parseNonNegInt((dollarEnvFn() ?? {}).PI_WAIT_MAX_CHECKS, 96) || 96,
        waitMaxFaults: parseNonNegInt((dollarEnvFn() ?? {}).PI_WAIT_MAX_FAULTS, 5) || 5,
        waitMaxMs: parseNonNegInt((dollarEnvFn() ?? {}).PI_WAIT_MAX_MS, 24 * 3600 * 1000) || 24 * 3600 * 1000,
        valkey: urlShown(paths.valkeyUrl),
        readAt: nowMs,
        held,
        failed,
        scopedLimits,
        scopedBudget,
        dollars,
        // `registryReadInPart` (issue #1062): `fleetDegraded` is a registry that answered with some rows not read in
        // time, so a surface says it was read in part rather than that it could not be read.
        // Issue #1036, always present: `fleetError`, the code Valkey answered the registry's index with (whether waiting
        // ends that is its class's to say, `replyErrorClass`), or null; `unreadHosts`, the hosts of a registry read in part whose
        // rows were not read, `[{ name, error }]`, at most `UNREAD_HOSTS_MAX` named and `unreadHostsMore` the count past
        // them (only when there is one). `error` is the code Valkey answered that row with, or null for a row that got
        // no answer; a host named here with no row in `hostBudgets` was never read by this reader.
        queue: {
          pausedState, pausedPartial, counts, workers, queues: queues.length, fleetDegraded: registry.degraded, ...(registry.partial ? { registryReadInPart: true } : {}),
          fleetError: registry.error, unreadHosts: registry.unread.slice(0, UNREAD_HOSTS_MAX), ...(registry.unread.length > UNREAD_HOSTS_MAX ? { unreadHostsMore: registry.unread.length - UNREAD_HOSTS_MAX } : {}),
        },
        // Issue #1064: the queues Valkey answered with an error, left out of `queueCounts` and of `queue.counts`
        // (`queue.queues` still counts them), `{ <queue>: <code> }`, on every read, `{}` when none.
        queueErrors,
        ...(Object.keys(queueErrorsPaused).length > 0 ? { queueErrorsPaused } : {}),
        // Issue #641: each queue's own counts beside the summed ones, so a surface can say which host's queue is deep.
        queueCounts: readAt.map((qi, i) => ({ queue: queues[qi]?.name ?? "-", paused: Boolean(pausedStates[i]), counts: Object.fromEntries(Object.entries(countsPer[i] ?? {}).map(([k, v]) => [k, Number(v ?? 0)])) })),
        // Issue #596, phase 3: each live host's budget and use, as the registry publishes them (integers as text, `off`,
        // or "" while unknown). Read by the PROJECTS view; nothing here judges them. Issue #599, phase 3: with what the
        // HOSTS view's live lines read off the same rows (`hostRowOf`), so that view adds no read to this tick.
        hostBudgets: registry.hosts.map(hostRowOf),
        // Issue #1321: what a person wrote about each machine, by name, for a person's page alone. Under a key of its own and
        // never on a row above, since a host's row also goes to `dispatch_*` tools and to an agent token's reads, which rebuild
        // what they hand on field by field and hold no such field; this one they do not know at all.
        hostDescriptions: hostDescriptionsOf(registry.hosts),
        // Issue #1309: the live hosts whose worker is of a release that keeps no list of open approvals: one it asked is missing
        // from what waits once its run has left the run history. Fleet says which release. A worker a patch behind keeps it.
        ...(countNeedsFn === null ? {} : { olderWorkers: registry.hosts.filter((h) => typeof h?.version === "string" && RELEASE_RE.test(h.version) && compareVersions(h.version, APPROVAL_OPEN_SINCE) < 0).map((h) => h.name).filter((n) => typeof n === "string") }),
        // Issue #1136: the residents (`readResidentsView`): `{ state, rows, unreadable }`, each row its entry's facts beside
        // its status, stored pause, lease holder, newest segments and a model side's day spend.
        residents: await residentsRead,
        // Issue #1359 (#1462): the workflows that stopped for a person (`stopped()`), Needs you's; absent where none is declared.
        ...(await stoppedRead.then((got) => (got?.none === true ? {} : { workflowsStopped: got }))),
        // Issue #1580: `{ rows, settings }`, or with `unreadable` where they were not read, and then no page says that there is none.
        faults: await faultsRead,
        // Issue #1734: `{ rows }`, or with `unreadable` where it was not read; absent where every machine answers and did all day.
        ...(await awayRead.then((got) => (got.rows.length === 0 && got.unreadable === undefined ? {} : { away: got }))),
        // Issue #712: each host's last published doctor run, `{ hosts, more }` or `{ unreachable }`, through the worker's
        // own allowlist (`readDoctorResults`). Labels are another host's redacted text: every surface escapes them.
        doctor: await doctorResults(),
        subscriptionAuth: await plansOfFleet(redis, registry, nowFn),
        // This console's or panel's own host, by the worker's name rule over the deployment's env, so a "does not load"
        // sentence quotes this host's doctor before another's (each host has its own copy of the files). Null when the
        // declared name is one the worker refuses.
        doctorSelf: doctorSelfName(dollarEnvFn() ?? {}),
        budget: { day: Number(dayRaw ?? 0), week: Number(weekRaw ?? 0), month: Number(monthRaw ?? 0), tokensToday: Number(tokenRaw ?? 0) },
        schedulers: mapSchedulers(schedulerList, nowMs).map((scheduler) => {
          const trigger = triggersView?.triggers?.find((t) => t.type === "cron" && t.id === scheduler.key);
          const project = typeof trigger?.folder === "string" ? projectOf({ kind: "local", folder: trigger.folder }, projectsView?.projects ?? []) : null;
          return { ...scheduler, project };
        }),
        // Issue #986: true when `schedulers` is not whole, so it holds only the schedules that were read and one missing
        // from it is "not known", never "not scheduled" (as `activeUnreachable` says of `active`): a host queue's read
        // failed, or a host's own queue was not asked (`hostQueuesUnasked`). False on a read that every queue answered.
        schedulersReadInPart: schedulerLists.some((list) => !Array.isArray(list)) || hostQueuesUnasked,
        // Rebuilt into the `{ id -> count }` shape the drill-in and the LIST badge already index by, so neither reader
        // changes.
        schedulerStalls: Object.fromEntries(cronIds.map((id, i) => [id, stallCounts === null ? null : decimalOf(stallCounts?.[i] ?? "0")])),
        schedulerStallMax: paths.schedulerStallMax,
        sandboxRetentionHours: paths.sandboxRetentionHours,
        // Merged across the fleet (issue #57, Gap 3). This host's files stay the truth and the single-host path; the
        // mirror adds the other hosts' records. On a shared `PI_LOGS_DIR` the local read is already the merged read and
        // the mirror adds nothing, which is why there is no second code path.
        runs: merged.runs,
        runHosts: merged.hosts,
        // Issue #1651: true, false or null (not read), which Home judges a first run by beside the records.
        everRan: await ranRead,
        runMirror: merged.mirror,
        // Issue #988: the wide window itself, for what counts runs: `/automation/triggers`, a trigger's page and Models. `runs`
        // above is the newest 50, and a count over it was said bare while the mirror held more. `recordDetails` is the
        // window's runs by id, and `recordsWhole` says whether it holds every run both sides have (`wideOf`). A fold
        // that failed carries neither: nothing then vouches for a list, and a count over `runs` is a floor.
        ...(fold.recordDetails instanceof Map ? { recordDetails: fold.recordDetails, recordsWhole: fold.recordsWhole === true } : {}),
        settings,
        triggers: triggersView,
        ...(triggersView?.triggers?.some((t) => t.runKind === "local") ? { localEventStatuses: await localEventStatusesRead } : {}),
        triggerInstructions,
        triggerTasks,
        pauseWindows: readPauseWindows({ pauseWindowsPath: paths.pauseWindowsPath }),
        // The projects as the WORKER reads them (issue #499 part C): `{ unset }` when PI_PROJECTS_FILE is unset.
        projects: projectsView,
        // Issue #1416: how many requests the egress proxies refused, in numbers alone, for the call that asked (`/api/state`).
        ...(refusedAsked === null ? {} : { refusedHosts: refusedCountsOf(await refusedAsked, registry.degraded && !registry.partial ? null : [...registry.hosts, ...(registry.partial ? [{}] : [])].map(({ egressLists }) => ({ egressLists }))) }),
        // The project secret bundles (issue #704): null when the triggers file binds none. Names, profiles and the
        // newest run's received variable names; never a reference or a value, and never resolved here.
        secretBundles: secretBundlesView({ triggers: triggersView, settings, env: dollarEnvFn() ?? {}, projects: projectsView, runs: merged.runs, fs }),
        // Issue #712: the secret profiles view (`secretProfilesView`): each profile's source, roots status, triggers,
        // projects, last resolve and the live hosts that advertise it. Names and words only, never a resolver path.
        secretProfiles: secretProfilesView({ triggers: triggersView, settings, env: dollarEnvFn() ?? {}, projects: projectsView, runs: merged.runs, hosts: registry.degraded && !registry.partial ? null : registry.hosts.filter((h) => h.notRead !== true).map(hostRowOf), hostsUnreadable: Boolean(fleetDegraded) && !fleetPartial, hostsReadInPart: fleetPartial, fs }),
        // Issue #712: the PI_SECRET_PROFILES names this deployment declares (`envSecretProfiles`; never a path here, the
        // names-only rule of the overlay list beside it), so no surface says "none declared" over env-declared profiles.
        secretProfilesEnv: (() => {
          const got = envSecretProfiles((dollarEnvFn() ?? {}).PI_SECRET_PROFILES);
          return { names: Object.keys(got.profiles).sort(), malformed: got.malformed, seen: got.seen };
        })(),
        // Issue #712: the venue a trigger naming none runs in (`PI_BACKENDS[0]`, read as the trigger tools read it), for the
        // secrets disclosure's custody; null when the list does not parse.
        defaultBackend: triggerVenue(undefined, dollarEnvFn() ?? {}),
        // Issue #504 part C: whether the deployment names an allocation envelope, for the `b split` hint alone.
        envelopeSet: typeof paths.envelopeFile === "string" && paths.envelopeFile !== "",
        // The operator's staged third-party pi packages (REQ-GLOBAL-PI-OVERLAY), for the armed triggers' trust model.
        // A plain file read that degrades to a safe empty shape rather than throwing.
        stagedPackages: readStagedPackages({ globalPiDir: paths.globalPiDir }),
        // Issue #1843: whether it has extensions of its own, which another agent than pi can't run either.
        ownExtensions: overlayHasExtensions(paths.globalPiDir, { allowed: (dollarEnvFn() ?? {}).PI_GLOBAL_ALLOW_EXTENSIONS !== "0" }),
        // The overlay's MCP servers (REQ-MCP-OPERATOR-SERVERS), for a trigger's `run.mcp` lines: names and where each
        // runs, never a header, an argument or a value.
        overlayMcp: readOverlayMcpView({ globalPiDir: paths.globalPiDir }),
        // ONLY the id off the first active Job, for the TUI's ACTIVE row; `active` below is the whole list.
        activeJobId: active[0]?.jobId ?? null,
        active,
        // Issue #962: true when the active list is not whole, so `active` holds only the rows that were read and an
        // empty `active` is "not known", never "nothing is running" (as `parkedUnreachable` says of `parked`): a queue's
        // read failed, or a host's own queue was not asked (`hostQueuesUnasked`). A registry read before and not now
        // still names the queues last seen, which are asked, and the surfaces say that fleet is as last seen. False on a
        // read that every queue answered.
        activeUnreachable: activeLists.some((list) => !Array.isArray(list)) || hostQueuesUnasked,
        parked: fold.parked,
        parkedUnreachable: fold.parkedUnreachable,
        // Issue #1240: true where the councils of the rows above could not be read. Absent where they were.
        ...(councilsOf === null || roadmapCouncilsUnread ? { councilsUnreachable: true } : {}),
        parkedQuestionsMore: fold.parkedQuestionsMore ?? 0,
        // Issue #1357: `[{ jobId, kind, target, at }]`, the approval requests a person ended while their records are kept;
        // absent where there is none, so a deployment without one reads the snapshot it did.
        ...(fold.approvalsEnded?.length > 0 ? { approvalsEnded: fold.approvalsEnded } : {}),
        failures24h: fold.failures24h,
        refusals24h: fold.refusals24h,
        failures24hFloor: fold.failures24hFloor,
        // Issue #737, off the wide window (each null when it could not be read): the last 24 hours' runs (`runsDayOf`),
        // today's settled spend per UTC hour (`spendByHourOf`) and today's soft-hold refusals (`softHoldTodayOf`).
        runsDay: fold.runsDay,
        spendByHour: fold.spendByHour,
        softHoldToday: fold.softHoldToday,
        // Issue #737: when the registry rows in `hostBudgets` were read (the reader's clock), null before any read.
        hostsReadAt: registry.hostsAt,
        // Issue #737: the waiting jobs (`readWaiting`'s shape, or `{ unreachable: true }`), only on a call that asked; with
        // `queuesShort: true` when the queues read may not be all of them (`waitingOf`, issue #963).
        ...(waitingJobs !== null ? { waiting: waitingJobs } : {}),
        // Issue #737: what a switch preview's `queueCounts` cover, only on a call that asked for the switch's queues.
        // `switchUnread` (issue #964): the queues the switch flips that it did not read, this host's own where no discovery named it.
        // The queues of that read Valkey answered with an error are `queueErrors` above, as on every read (issue #1064).
        ...(preview !== null ? { switchTotal: preview.total, switchTruncated: preview.truncated, switchIncomplete: preview.incomplete, switchUnread: preview.unread } : {}),
      };
    },
    /**
     * What the snapshot holds of the deployment's FILES (issue #844), under the snapshot's own keys and in its shapes:
     * the triggers view, the projects, the settings, the scoped limits, the pause windows, the staged packages, the
     * overlay's MCP servers, the scheduler stall cap and whether an allocation envelope is named. No Valkey read, so a page whose snapshot failed can still say
     * what the files hold rather than draw them as empty. Not the trigger instructions or tasks (an overlay's alone),
     * and nothing a file cannot answer (the scoped counters, the event statuses, a secret profile's hosts). Each reader
     * is the one `snapshot()` calls and never throws: a file it cannot read is its own `{ unreadable }` or `{ invalid }`.
     *
     * The secret profiles and bundles (issue #1073) are the snapshot's two views over these same files and the
     * deployment's environment, with no run and no host: what the files declare and bind, which `/settings`'s two secret
     * cards count. A profile's hosts are said as not read (`hostsUnreadable`), never as none.
     */
    fileViews() {
      const projects = readProjects({ projectsPath: paths.projectsFile });
      const triggers = readTriggersWithInstructions({ triggersPath: paths.triggersPath, projects: projects?.projects ?? null }).view;
      const settings = readSettingsView({ settingsFile: paths.settingsFile });
      const env = dollarEnvFn() ?? {};
      return {
        triggers,
        projects,
        settings,
        scopedLimits: readScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath }),
        pauseWindows: readPauseWindows({ pauseWindowsPath: paths.pauseWindowsPath }),
        stagedPackages: readStagedPackages({ globalPiDir: paths.globalPiDir }),
        ownExtensions: overlayHasExtensions(paths.globalPiDir, { allowed: env.PI_GLOBAL_ALLOW_EXTENSIONS !== "0" }),
        overlayMcp: readOverlayMcpView({ globalPiDir: paths.globalPiDir }),
        schedulerStallMax: paths.schedulerStallMax,
        envelopeSet: typeof paths.envelopeFile === "string" && paths.envelopeFile !== "",
        secretBundles: secretBundlesView({ triggers, settings, env, projects, runs: [], fs }),
        secretProfiles: secretProfilesView({ triggers, settings, env, projects, runs: [], hosts: null, hostsUnreadable: true, fs }),
      };
    },
    /**
     * THE ONE COUNT of what needs a person (issue #1309), `{ count, atLeast }` or null, kept here for every page that does not
     * read what it stands on: the sidebar's badge says it on each of them. Worked out by the console's own rule (`countNeedsFn`,
     * the one behind Home's, Needs you's and the board's number) over a snapshot with its waiting jobs and its lanes' cards, so
     * there is no second rule to drift. MEASURED 2026-12-13 on 500 followed items and 100 jobs in line: that snapshot takes 12.5 ms
     * cold, against 3.7 ms for the plain one most pages read.
     *
     * Kept `NEEDS_COUNT_KEEP_MS`, or one second while the lanes are read every second after a change made here, and dropped with them
     * (`forgetLanes`) and after any change made here (`forgetNeeds`). With it, from the same read, what the sidebar says of each project and of the machines (`side`, issue #1449).
     * One read for however many pages ask at once. Null where no rule was handed over (a reader with no console) or
     * the read failed; never throws. REJECTED: a count the worker writes: half of what needs a person is judged here alone.
     */
    async parkedCount() {
      if (countNeedsFn === null) return null;
      const at = nowFn();
      if (needsKept !== null && at >= needsKept.at && at < needsKept.until) return needsKept.got;
      const entry = { at, until: at + (at < lanesQuickUntil ? QUESTION_READ_AFTER_WRITE_MS : NEEDS_COUNT_KEEP_MS), got: null };
      entry.got = this.snapshot({ waiting: true, work: "cards" }).then((s) => countNeedsFn(s, nowFn()) ?? null).catch(() => null);
      needsKept = entry;
      // One that was not known is handed to whoever waits for it and kept for nobody: the next page asks again.
      void entry.got.then((got) => {
        if (needsKept !== entry) return;
        if (got === null || got.count === null) needsKept = null;
        else needsLast = { at, got };
      });
      return entry.got;
    },
    /**
     * The same, as it was last known and at most `NEEDS_COUNT_SHOWN_MS` old, or null: for a page that answers a refusal and so may wait
     * for no read (issue #1449). Every open page keeps it fresh; nothing here asks for it.
     */
    keptCount() {
      const at = nowFn();
      return needsLast !== null && at >= needsLast.at && at - needsLast.at < NEEDS_COUNT_SHOWN_MS ? needsLast.got : null;
    },
    /** What a page takes before it reads, and hands to `noteNeeds` with what it read. */
    needsMark: () => needsEpoch,
    /**
     * A page's own snapshot that holds all the count stands on, so the badge of every other page says what that page's list does. One begun
     * before a change made here (`asOf`, from `needsMark`) is kept for nobody: it would put back a project that was just deleted.
     */
    noteNeeds(snapshot, asOf = needsEpoch) {
      if (asOf !== needsEpoch || countNeedsFn === null || !snapshot?.work?.cards || !snapshot.waiting) return;
      const at = nowFn();
      const got = countNeedsFn(snapshot, at) ?? null;
      needsKept = { at, until: at + (at < lanesQuickUntil ? QUESTION_READ_AFTER_WRITE_MS : NEEDS_COUNT_KEEP_MS), got: Promise.resolve(got) };
      if (got !== null && got.count !== null) needsLast = { at, got };
    },
    /**
     * The runs page's counts (issue #737): the last 24 hours of the same cached wide window `parkedCount` reads (and the
     * same read, when one is in flight), folded by `runsWindowOf`: counts by outcome key, project and reason, the
     * values each closed list offers, and the settled spend (`spentMicros`). Free within `DOLLAR_RECORDS_TTL_MS`, so
     * the runs page and the run page pay for no read the snapshot did not already pay for. A partial window is still a
     * window, marked `partial` (every count a floor), where a parked count is not: a count read short is said to be
     * short, a list that is short is never offered as whole. Null when the window cannot be read. Never throws.
     *
     * WHAT THE WINDOW CANNOT SEE is `parkedCount`'s: the newest WIDE_RUNS runs, so in a deployment that ran more than
     * that in 24 hours the window ends inside the day, and `floor` says so.
     */
    async runsWindow({ timeoutMs = null } = {}) {
      try {
        const whole = wideRuns();
        if (timeoutMs === null) return runsWindowOf(await whole, nowFn());
        // Issue #988: a caller with a bound of its own (a page under its deadline) waits that long and no longer. The
        // read is the shared one and keeps its bound, so its answer is still kept for the next caller; this caller is
        // answered as the read itself answers when the mirror gave nothing in time, from this host's records alone,
        // in a window that says it is partial. Never an answer made up by the caller, and never kept.
        const late = Symbol("late");
        const got = await withTimeout(whole, timeoutMs, late);
        return runsWindowOf(got === late ? wideOf(nowFn(), localIndex.records(), { runs: [], degraded: "unreachable (no answer in time)" }) : got, nowFn());
      } catch {
        return null;
      }
    },
    /**
     * Issue #897: the snapshot's own rule (`makeSuperseded`) from the same wide window, for a bulk Retry's preview, which reads the
     * failed jobs itself (`planFailedBulk`) and must leave out the ones whose work has since been done. `jobs` are
     * `{ jobId, endedAt }`. Null when the window cannot be read, so the caller says it could not tell. Never throws.
     */
    async supersededOf(jobs) {
      try {
        return await superseding.of(jobs, await wideRuns(), { always: true });
      } catch {
        return null;
      }
    },
    /**
     * Issue #1885: the newest record of each run `ids` names, a Map: the wide window's where it holds them, and by id past it, a few at
     * a time and `timeoutMs` for all. One that was not read is in the map's `unread`, since that is not that the run has none. Never throws.
     */
    async recordsOfRuns(ids, { timeoutMs = 4_000, atOnce = 20 } = {}) {
      const out = Object.assign(new Map(), { unread: new Set() });
      const wanted = new Set(ids);
      const until = performance.now() + timeoutMs;
      const window = await withTimeout(wideRuns(), timeoutMs, null).catch(() => null);
      for (const r of window?.runs ?? []) if (wanted.has(r.jobId) && !out.has(r.jobId)) out.set(r.jobId, r);
      const missing = [...wanted].filter((id) => !out.has(id));
      for (let i = 0; i < missing.length; i += atOnce) {
        const left = Math.ceil(until - performance.now());
        if (left <= 0) {
          for (const id of missing.slice(i)) out.unread.add(id);
          break;
        }
        const got = await Promise.all(missing.slice(i, i + atOnce).map((id) => runByIdRead(id, { timeoutMs: left }).catch(() => null)));
        got.forEach((g, n) => { if (g?.record) out.set(missing[i + n], g.record); else if (g?.missing !== true) out.unread.add(missing[i + n]); });
      }
      return out;
    },
    /** This reader's held client, local index and clock, for `readRunsPage`/`readRunById` off the same connection. */
    async historySources() {
      const { view } = await fleetRead();
      const self = doctorSelfName(dollarEnvFn() ?? {});
      return { hosts: view.hosts.map((h) => h.name).filter((h) => h !== self), self, partial: view.degraded };
    },
    async historyPage({ query, cursor = null, host = null, excludeHosts = [] }) {
      if (host === "@mirror") {
        const before = cursor ? Number(BigInt("0x" + cursor.slice(0, 16))) : nowFn() + 1;
        const offset = cursor ? Number(BigInt("0x" + cursor.slice(16))) : 0;
        const got = await readMirroredPage(redis, { before, offset, limit: 100, timeoutMs: FLEET_READ_TIMEOUT_MS, continuation: true });
        if (got.degraded !== "ok" && got.degraded !== "off") return { error: "mirror-unavailable" };
        const raw = got.runs ?? [];
        const next = got.fetched === 100 && got.next ? got.next.before.toString(16).padStart(16, "0") + got.next.offset.toString(16).padStart(16, "0") : null;
        const rows = raw.map((r) => historyRow(r, reviewFlows)).filter(Boolean).filter((r) => !excludeHosts.includes(r.host) && (query.project === null || r.project === query.project));
        const older = rows.filter((r) => (r.endedAt ?? r.startedAt) < query.start);
        // A copy stands in for a machine that was not read itself, which is said where it did, and not of runs of other days.
        const runs = rows.filter((r) => (r.startedAt ?? r.endedAt) < query.end && (r.endedAt ?? r.startedAt) >= query.start);
        return { runs, next, partial: runs.length > 0 || got.partial === true, olderAt: older.length ? Math.max(...older.map((r) => r.endedAt ?? r.startedAt)) : null };
      }
      if (host === null) return archive.page(query, cursor);
      return readHostHistory({ redis, host, query, cursor });
    },
    async runsPage(opts = {}) {
      return readRunsPage(redis, { ...opts, logsDir: paths.logsDir, fs, now: nowFn, localIndex });
    },
    runById: runByIdRead,
    // The live transcript (issue #643), off this reader's held client and bounded by its timeout: `readTranscriptSince`
    // and `readTranscriptMeta`, whose shapes these return. Non-blocking XRANGE reads only, so a tail open beside the
    // panel never parks the snapshot's own reads behind it. Never throws.
    async transcriptSince(jobId, after = null, { count = TRANSCRIPT_PAGE_MAX } = {}) {
      return readTranscriptSince(redis, jobId, after, { count, timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    async transcriptMeta(jobId) {
      return readTranscriptMeta(redis, jobId, { timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // Issue #1706: which files the run read, off the same stream, for an operator's page of its task.
    transcriptFiles: (jobId) => transcriptFiles.of(jobId),
    async transcriptTail(jobId, { count = 3 } = {}) {
      return readTranscriptTail(redis, jobId, { count, timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // Run progress (issue #644), off the same held client: one job's whole snapshot (`readProgress`, phase names and
    // note included, for an operator's surface alone), and many jobs' in one MGET (`readProgressMany`). Never throw.
    async progress(jobId) {
      return readProgress(redis, jobId, { timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    async progressFor(jobIds) {
      return readProgressMany(redis, jobIds, { timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // A run's tool log (issue #1201): its last failed calls, kept beside the record, for an operator's surface alone.
    // Never throws.
    // By the run's id (#645): a recovery's log is its run's, written under `recoveryOf`; an attempt whose run went on as a
    // recovery (`recovery-enqueued`) answers `{ continues: true }`, since the key holds the recovery's.
    // Issue #1382: the copy each worker keeps of what its always-on automations did (`INT-RESIDENT-AUDIT-COPY`), for an operator's
    // audit log and its automation's page. None throws.
    async residentAuditHosts() {
      return readResidentAuditHosts(redis, { now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    async residentAuditRows(machine, { limit, before, match } = {}) {
      return readResidentAuditCopy(redis, machine, { limit, before, match, timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    async workersAtWork() {
      const live = await readLiveHosts(redis, { now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS, prune: false }).catch(() => null);
      return Array.isArray(live?.hosts) ? live.hosts.map((h) => h?.name).filter((name) => typeof name === "string") : null;
    },
    // What a message answers and what answered it, their ids alone: the record's words go nowhere.
    async residentMessageLinks(id) {
      const got = await withTimeout(makeResidentMessages({ redis, now: nowFn }).read(id), FLEET_READ_TIMEOUT_MS, null);
      return got?.ok && got.record ? { replyTo: got.record.replyTo ?? null, answerId: got.record.answerId ?? null } : null;
    },
    async toolLog(jobId, record = null) {
      if (record?.reason === "recovery-enqueued") return { continues: true };
      const of = record && Object.hasOwn(record, "recoveryOf") ? recordedRecoveryOf(record.recoveryOf) : null;
      return readToolLog(redis, of !== null && RUN_ID_RE.test(of) ? of : jobId, { timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // Issue #1603, both an operator's: who sent the messages an ended run got and when pi read each, by its RUN id as its tool
    // log is; and what a run at work has spent so far, said since `sinceMs`, the start of this try. Neither throws.
    async runMessages(jobId, record = null) {
      if (record?.reason === "recovery-enqueued") return { continues: true };
      const of = record && Object.hasOwn(record, "recoveryOf") ? recordedRecoveryOf(record.recoveryOf) : null;
      return readRunMessages(redis, of !== null && RUN_ID_RE.test(of) ? of : jobId, { timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    async runSpent(jobId, { sinceMs = 0 } = {}) {
      if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { absent: true };
      return readRunSpent(redis, jobId.replace(RECOVERY_JOB_ID_RE, ""), { sinceMs, timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    async skillsUsedFor(jobIds) {
      return readSkillsUsedMany(redis, jobIds, { timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // The run page's progress (issue #662): the key read by the job's RUN id, and whether this attempt's run continues as
    // a recovery job (`readRunProgress`). Never throws.
    async progressOfRun(jobId, record = null) {
      const queues = await fleetQueues().catch(() => lastNames.map((n) => pool.get(n)));
      return readRunProgress({ redis, queues, jobId, record, timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // Issue #1357: the whole progress of the running jobs the board draws, `{ [jobId]: snapshot }`, each read by its RUN id
    // (a recovery writes under the run it continues) and only a key that holds one: the rest keep the snapshot's numbers.
    // pi's own words are in it, for the Tasks page's panels, which draw them for an operator. At most `PROGRESS_BATCH_MAX`.
    async progressOfRuns(jobIds) {
      const ids = [...new Set((Array.isArray(jobIds) ? jobIds : []).filter((id) => typeof id === "string" && RUN_ID_RE.test(id)))].slice(0, PROGRESS_BATCH_MAX);
      const got = await Promise.all(ids.map((id) => readProgress(redis, id.replace(RECOVERY_JOB_ID_RE, ""), { timeoutMs: FLEET_READ_TIMEOUT_MS })));
      return Object.fromEntries(ids.map((id, i) => [id, got[i]]).filter(([, p]) => isProgressSnapshot(p)));
    },
    // The run page's inbox panel (issue #646): the job found across the fleet's queues (the registry read afresh, so a
    // run page open alone still sees a host queue), then its inbox without text. Never throws.
    async inbox(jobId, { operator = false } = {}) {
      const queues = await fleetQueues().catch(() => lastNames.map((n) => pool.get(n)));
      return readJobInbox({ redis, queues, jobId, operator, timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // The terminal chat's mode (issue #647): the job's queue state and its active recovery, for every job
    // (`readJobStatus`), across the by-id lookup's queues (`lookUp`, issue #737: the registry's and the queues that
    // exist), so a job on a stopped host's queue is found, and `found` is null rather than false where that set is not
    // whole or was read before the question. `tellAbsent` false: a miss is not asked again over a new scan (`lookUp`).
    // `live` and `asked` are the question's (`lookUp`, `lookupQuestion`): a live load's lookup scans nothing. Never throws.
    async jobStatus(jobId, { tellAbsent = true, live = false, asked = null } = {}) {
      const ask = ({ queues, whole }) => readJobStatus({ queues, jobId, whole, timeoutMs: FLEET_READ_TIMEOUT_MS });
      return lookUp(ask, (got) => got?.found, { ...questionOf({ live, asked }), key: jobId, tellAbsent: tellAbsent !== false }).catch(() => ({ unreachable: true }));
    },
    // Issue #1359: what today's file calls the triggers that have a name, with what a run's filter knows them by (a forge
    // trigger's row, forge and type, a schedule's or a listener's id), for the Runs page, which reads no snapshot.
    runTriggerNames() {
      return (readTriggers({ triggersPath: paths.triggersPath, fs }).triggers ?? []).filter((t) => typeof t.name === "string")
        .map((t) => ({ index: t.index, type: t.type, name: t.name, ...(typeof t.forge === "string" ? { forge: t.forge } : {}), ...(typeof t.id === "string" ? { id: t.id } : {}) }));
    },
    // Issue #1699: how long the last completed runs of the automation that `jobId` is of took, in ms and the newest first: from the history every page
    // reads, without what a run waited for a person in its own sandbox. Empty where its automation is not known, or the history does not answer. Never throws.
    async runTimes(jobId, lookup = {}) {
      if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return [];
      try {
        const job = await retainedJob(jobId, lookup), data = job?.data ?? null;
        if (data === null) return [];
        const own = { jobId, kind: data.kind ?? job.name, target: targetFor(data.kind ?? job.name, data), triggerIndex: data.trigger?.matched?.index ?? null, triggerType: data.trigger?.matched?.type ?? null, localEvent: data.localEvent };
        const trigger = (readTriggers({ triggersPath: paths.triggersPath, fs }).triggers ?? []).find((t) => recordMatchesTrigger(own, t));
        if (trigger === undefined) return [];
        return readableRecords((await wideRuns()).runs).records.filter((r) => r.outcome === "completed" && r.recoveryOf === undefined && recordMatchesTrigger(r, trigger)).sort((a, b) => runAt(b) - runAt(a))
          .map((r) => Date.parse(r.endedAt) - Date.parse(r.startedAt) - (Number.isSafeInteger(r.pausedMs) ? r.pausedMs : 0)).filter((ms) => ms > 0).slice(0, TIMES_KEPT);
      } catch {
        return [];
      }
    },
    // Issue #1606: whether today's file marks this row to use the credit that comes with a plan, for the page of a job in line.
    runTriggerUsesCredit(index) {
      return readTriggers({ triggersPath: paths.triggersPath, fs }).triggers?.find((t) => t.index === index)?.planCredit === true;
    },
    // Only the current row's display attribution, and only while its kind still matches the recorded one. No
    // instructions, secret references, environment values or job payload can leave through this read (#747).
    async runTrigger(index, kind) {
      if (!Number.isSafeInteger(index) || index < 0 || typeof kind !== "string") return null;
      let source = null;
      const view = readTriggers({ triggersPath: paths.triggersPath, fs: { readFileSync: (path, encoding) => (source = fs.readFileSync(path, encoding)) } });
      const row = view.triggers?.find((t) => t.index === index && t.type === kind);
      if (!row) return null;
      let raw;
      try { raw = JSON.parse(source).triggers?.[index]; } catch { return null; }
      const text = (v) => typeof v === "string" ? scrubControls(v).slice(0, 2000) : null;
      return { index, type: row.type, ...(typeof row.name === "string" ? { name: row.name } : {}), phrase: text(row.phrase), label: text(row.label ?? (row.type === "label" ? [...(row.any ?? []), ...(row.all ?? [])].join(", ") : null)), pattern: text(row.pattern),
        mcp: Array.isArray(row.mcp) ? row.mcp.slice(0, 64).filter((n) => typeof n === "string" && MCP_SERVER_NAME_RE.test(n)) : [],
        resume: row.resume === true, recover: raw?.run?.recover === true,
        // Issue #1310: its review, a skill's name and an amount, its grant's or its own, which the run page's The review names.
        ...(row.mergeGrant?.review ? { mergeGrant: { review: row.mergeGrant.review } } : {}), ...(row.review ? { review: row.review } : {}) };
    },
    // A durable run's active dollar holds, read-only and numbers only; ledger keys and arbitrary hash fields stay here.
    async runHolds(jobId, record = null) {
      const base = recordedRecoveryOf(record?.recoveryOf) ?? jobId;
      if (typeof base !== "string" || !RUN_ID_RE.test(base)) return null;
      try {
        const got = await withTimeout(makeRunBudgetLedger({ redis, now: nowFn }).read(base), FLEET_READ_TIMEOUT_MS, null);
        if (!Array.isArray(got?.holds)) return null;
        return got.holds.filter((h) => Number.isSafeInteger(h.seq) && h.seq >= 1 && ["held", "settled", "released", "settled-crashed"].includes(h.state))
          .slice(0, 2 + RECOVERY_CAP).map((h) => ({ seq: h.seq, state: h.state, amountMicros: Number.isSafeInteger(h.amountMicros) && h.amountMicros >= 0 ? h.amountMicros : null }));
      } catch {
        return null;
      }
    },
    // The live run's facts, rebuilt by name before queue data leaves this reader (#747). The target is derived by
    // the record writer, so a local folder contributes its basename only; payload text has no route through here.
    async runLiveFacts(jobId, lookup = {}) {
      if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return null;
      try {
        const job = await retainedJob(jobId, lookup);
        if (!job) return null;
        const data = job.data ?? {};
        const text = (v, re) => typeof v === "string" && re.test(v) ? v : null;
        const settings = readSettingsView({ settingsFile: paths.settingsFile, fs }).overlay ?? {};
        const projects = readProjects({ projectsPath: paths.projectsPath, fs }).projects ?? [];
        const host = lastHosts.find((h) => parseLiveJobs(h?.jobs).jobs?.some((j) => j.id === jobId));
        const reportedKind = data.kind ?? job.name;
        const watchKind = reportedKind === "watch" && typeof data.watch?.ruleId === "string" && WATCH_RULE_ID_RE.test(data.watch.ruleId);
        const kind = RUN_KINDS.includes(reportedKind) || watchKind ? reportedKind : null;
        const backend = data.backend ?? parseHostBackends(typeof host?.backends === "string" ? host.backends : null)?.default ?? null;
        const instant = (v) => Number.isSafeInteger(v) && v >= 0 && v <= 8.64e15 ? new Date(v).toISOString() : null;
        // Issue #1456: the word for a job with no turn limit, as its record will hold it, by the worker's own rule (`turnLimitOf`).
        // 0 where the settings file names no turns: the deployment's own are its worker's environment's, not known here, and 0 is
        // no turn limit, so a job that takes them says none.
        const maxTurns = turnLimitOf(data, settings.maxTurns ?? 0);
        // A pool's job draws its model at its pickup, which its data does not hold: the settings' is not the one it runs on.
        const own = data.modelSelection === undefined ? settings : {};
        return {
          target: text(targetFor(kind, data), /^[A-Za-z0-9._:/#! -]{1,300}$/), kind,
          flow: text(data.flow, SKILL_NAME_RE), backend: text(backend, /^[a-z][a-z-]{0,31}$/),
          provider: text(data.provider ?? own.provider, RUN_PROVIDER_RE), model: text(data.model ?? own.model, RUN_MODEL_RE),
          maxTurns: isTurnLimit(maxTurns) ? maxTurns : null,
          project: text(projectOf(data, projects), PROJECT_ID_RE), host: text(host?.name, WORKER_NAME_RE),
          // Issue #1683: the shared pool it draws from, as that stands now, and its own limit, which is what a paid model of it may cost.
          ...(namedPoolOf(data.modelSelection) === null ? {} : { modelPool: poolOfJob(data, poolReader({ triggersPath: paths.triggersPath, projectsFile: paths.projectsFile ?? null, fs })), ...(isNoLimit(data.maxCostUsd) || /^\d{1,9}(\.\d{1,6})?$/.test(String(data.maxCostUsd ?? "")) ? { maxCostUsd: String(data.maxCostUsd) } : {}) }),
          queue: text(job.queueName ?? job.queue?.name, /^[A-Za-z0-9@._-]{1,200}$/),
          queuedAt: queuedAtOf(job), startedAt: instant(job.processedOn),
          triggerIndex: Number.isSafeInteger(data.trigger?.matched?.index) && data.trigger.matched.index >= 0 ? data.trigger.matched.index : null,
        };
      } catch {
        return null;
      }
    },
    // A request's question for the by-id lookups of one page load (issue #737, `lookUp`): `{ asked }`, how many keyspace
    // scans this reader had started when it was asked, which the load hands each of them (`jobStatus`,
    // `parkedAnswerCheck`, `rerunCheck`), so a scan one of them waits for answers the others: one in all.
    lookupQuestion() {
      return { asked: scans };
    },
    // Whether a park is being answered now (issue #647): a job queued or running on its target, which has no record yet
    // (`readPendingAnswer`). Never throws.
    async pendingAnswer({ kind, target, runId = null } = {}) {
      const queues = await fleetQueues().catch(() => lastNames.map((n) => pool.get(n)));
      return readPendingAnswer({ queues, kind, target, runId, timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // The jobs queued or running on several targets in one scan (issue #882: a short link, which names no forge, asks
    // for its target on every forge kind at once): `readPendingOnTargets`' answer, read with `pendingScanFor`, in the
    // `states` order given (`PENDING_STATES` by default). Over the by-id lookup's queues (`lookUp`, a request's: the
    // registry's and the queues that exist), so a job waiting on a stopped host's own queue is found as `/run?id=` finds
    // it, and a set that is not whole (the registry unread, the keyspace scan part-read, the set cut) makes the scan
    // incomplete, so a miss is "cannot tell", never "none". A miss over a set older than the question is asked again
    // over a scan started after it, as an id's is. Bounded by three read timeouts in all. Never throws.
    async pendingOnTargets(targets, { states = PENDING_STATES } = {}) {
      const ask = async ({ queues, whole }) => {
        const got = await readPendingOnTargets({ queues, targets, states, timeoutMs: FLEET_READ_TIMEOUT_MS });
        return got?.unreachable || whole ? got : { ...got, complete: false };
      };
      const found = (got) => (!got || got.unreachable ? undefined : got.byKey?.size > 0 ? true : got.complete === true ? false : null);
      try {
        return (await withTimeout(lookUp(ask, found, {}), 3 * FLEET_READ_TIMEOUT_MS, undefined)) ?? { unreachable: true };
      } catch {
        return { unreachable: true };
      }
    },
    /**
     * Issue #917: one question record for the run page, by its id: `{ question }` (`questionViewOf`'s view, its target
     * as a run record spells one, and with `withText` the record's private copy of the question and, on a choice
     * question, its choices with their labels (issue #1165), which only an operator's load asks for), `{ question: null }`
     * for a record gone, `{ newer: true }`, or `{ unreachable: true }`. Never throws, and never reads a run record: the
     * question's state is its record's alone.
     */
    async question(id, { withText = false } = {}) {
      if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) return { unreachable: true };
      try {
        const got = await withTimeout(makeQuestionStore({ redis }).read(id), FLEET_READ_TIMEOUT_MS, { error: "timeout" });
        if (!got?.ok) return { unreachable: true };
        if (got.newer) return { newer: true };
        if (!got.record) return { question: null };
        const base = questionViewOf(publicQuestion(got.record));
        // Issue #1292: an operator's read names the answer by its decision id, which the run page matches against the
        // answer a person confirmed on the fleet chat's card (`chat:answered:*`); no other read does.
        const view = withText && base.answer && typeof got.record.answer?.decisionId === "string" ? { ...base, answer: { ...base.answer, decisionId: got.record.answer.decisionId } } : base;
        const choices = withText ? questionChoicesOf(got.record) : null;
        // Issue #1566: the questions of a set, with their choices, which `pi-dispatch chat` answers one by one.
        const set = withText ? questionSetOf(questionRequestOf(got.record)) : null;
        let todo = withText ? questionTodoOf(got.record) : null;
        if (hasSites(todo)) todo = todoShown(todo, got.record, await egressNow());
        // Issue #1166: a resident's question has no item or flow; no run record names one, and this read never makes one up.
        if (got.record.mode === "page") return { question: { ...view, kind: null, target: null, flow: null, ...(withText && typeof got.record.text === "string" ? { text: got.record.text } : {}), ...(choices !== null ? { choices } : {}) } };
        // Issue #1357: an operator's read says where its new run never went on, since a person can withdraw it then.
        const lost = withText && got.record.state === "claimed" ? await questionRunLost(got.record, { redis, logsDir: paths.logsDir, fs, now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS }) : false;
        return { question: { ...view, ...(lost === true ? { lost: true } : {}), kind: got.record.kind, target: targetFor(got.record.kind, got.record), flow: got.record.flow, ...(withText && typeof got.record.text === "string" ? { text: got.record.text } : {}), ...(choices !== null ? { choices } : {}), ...(todo !== null ? { todoWords: todo } : {}), ...(set !== null ? { set } : {}) } };
      } catch {
        return { unreachable: true };
      }
    },
    /**
     * Issue #1470: the open To do run `runId` asked, as `question` answers one without its words, or `{ question: null }`. Found
     * off the store's open index and not by the run, since a To do held for weeks outlives its run's record and its job.
     */
    async todoOfRun(runId) {
      if (typeof runId !== "string" || !/^[A-Za-z0-9._:-]{1,200}$/.test(runId)) return { question: null };
      const got = await this.openTodos();
      return got.unreachable ? got : { question: got.todos.find((q) => q.askedRunId === runId) ?? null };
    },
    /** Issue #1470: every open To do of the store's open index, without a word of one, `{ todos }` or `{ unreachable: true }`. Never throws. */
    async openTodos() {
      try {
        const store = makeQuestionStore({ redis });
        const index = await withTimeout(store.openIdsByKind({ skills: OPEN_QUESTIONS_MAX, residents: 1 }), FLEET_READ_TIMEOUT_MS, { error: "timeout" });
        const got = index?.ok ? await withTimeout(store.readMany(index.skills.ids), FLEET_READ_TIMEOUT_MS, { error: "timeout" }) : null;
        if (!got?.ok) return { unreachable: true };
        return { todos: [...got.records.values()].filter((r) => isTodo(r) && r.state === "open").map((r) => ({ ...questionViewOf(publicQuestion(r)), kind: r.kind, target: targetFor(r.kind, r), flow: r.flow })) };
      } catch {
        return { unreachable: true };
      }
    },
    /**
     * Issue #1165: the choices, with their labels, of the choice questions `ids` names, for an operator's buttons:
     * `{ choices, words }`, `choices` an object of id to `[{ key, label }]` (a record gone, of a newer release or of
     * another option is left out), or `{ unreachable: true }`. One read of the store, at most OPEN_QUESTIONS_MAX ids.
     * Issue #1166: `words` holds each resident's question's own words among them, id to `{ text, item, request? }`, which
     * an operator reads in Needs you (a resident's question is asked on its living page, with no run page to read it on);
     * `request` its request fields since issue #1495, as `questionRequestOf` reads a job's.
     * Never throws.
     */
    async questionChoices(ids) {
      const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id)))].slice(0, OPEN_QUESTIONS_MAX);
      if (wanted.length === 0) return { choices: {}, words: {} };
      try {
        const got = await withTimeout(makeQuestionStore({ redis }).readMany(wanted), FLEET_READ_TIMEOUT_MS, { error: "timeout" });
        if (!got?.ok) return { unreachable: true };
        const choices = {};
        const words = {};
        let files;
        for (const [id, record] of got.records) {
          const listed = questionChoicesOf(record);
          if (listed !== null) choices[id] = listed;
          const resident = residentQuestionWordsOf(record);
          // Issue #1495: and its request fields, an operator's as its words are, where its latest ask wrote any.
          const request = resident !== null ? questionRequestOf(record) : null;
          // Issue #1462: and a To do's steps, day, cost, ticks, hold and report, an operator's as a job's To do's are (`questionTodoOf`).
          let todo = resident !== null ? questionTodoOf(record) : null;
          // Issue #1872: and which of the sites that were closed to it are open by now, as a job's To do says it.
          if (hasSites(todo)) todo = todoShown(todo, record, files ??= await egressNow());
          if (resident !== null) words[id] = { text: resident.text, item: resident.item, ...(request !== null ? { request } : {}), ...(todo !== null ? { todo } : {}) };
        }
        return { choices, words };
      } catch {
        return { unreachable: true };
      }
    },
    /**
     * The item each open resident's question names (its block's `item`, `github:owner/repo#n`), for an operator's roadmap
     * alone: `{ items }`, question id to item, for the ids `ids` names (a record gone, of a newer release, not open, not a
     * resident's or naming no item is left out), or `{ unreachable: true }`. The item is the resident's own words, as
     * `residentQuestionWordsOf` says: never a viewer's, an agent's or a log's, so only an operator's load asks. One read
     * of the store, at most OPEN_QUESTIONS_MAX ids, and nothing of the record but its item. Never throws.
     */
    async residentQuestionItems(ids) {
      const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id)))].slice(0, OPEN_QUESTIONS_MAX);
      if (wanted.length === 0) return { items: {} };
      try {
        const got = await withTimeout(makeQuestionStore({ redis }).readMany(wanted), FLEET_READ_TIMEOUT_MS, { error: "timeout" });
        if (!got?.ok) return { unreachable: true };
        const items = {};
        for (const [id, record] of got.records) {
          const words = record?.state === "open" ? residentQuestionWordsOf(record) : null;
          if (typeof words?.item === "string") items[id] = words.item;
        }
        return { items };
      } catch {
        return { unreachable: true };
      }
    },
    /**
     * Issue #1238: the named choices, with their labels and effects, of the approval requests `ids` names (64-hex
     * request ids from parked run records), for an operator's approval form on the run page and the fleet chat: `{ choices }`,
     * request id to `[{ key, label, effect? }]` (a request gone, unreadable or without choices is left out), or
     * `{ unreachable: true }`. One read per request, at most OPEN_QUESTIONS_MAX. Never throws.
     */
    async approvalChoices(ids) {
      const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id)))].slice(0, OPEN_QUESTIONS_MAX);
      if (wanted.length === 0) return { choices: {} };
      try {
        const store = makeApprovalStore({ redis });
        const got = await withTimeout(Promise.all(wanted.map((id) => store.read(id))), FLEET_READ_TIMEOUT_MS, null);
        if (!Array.isArray(got)) return { unreachable: true };
        const choices = {};
        got.forEach((read, i) => {
          const listed = read?.ok ? approvalChoicesOf(read.request) : null;
          if (listed !== null) choices[wanted[i]] = listed;
        });
        return { choices };
      } catch {
        return { unreachable: true };
      }
    },
    /** Issue #1571: what became of the changes to protected files on one forge item (`readChangesOn`): an operator's read. Never throws. */
    async changesOn(item) {
      return withTimeout(readChangesOn(redis, item), FLEET_READ_TIMEOUT_MS, { unreachable: true });
    },
    /**
     * Issue #1356: what the open requests `questions` (question record ids) and `approvals` (approval request ids) say in
     * words, for the Needs you item: `{ texts }`, id to `{ text?, summary?, request?, todo? }` (a question's text, its To do's
     * words (`questionTodoOf`, issue #1470) and its request
     * fields, #1238 and its summary, #1356; an approval's summary, its request fields and `expiresAt`, when it counts as
     * declined, null where it has no deadline, #1357), each scrubbed by the worker,
     * with `partial` (`["questions"]` or `["approvals"]`) where one store could not be read, or `{ unreachable: true }`. Model text, private like a question's words: an operator's read only, drawn escaped, never a
     * viewer's, an agent's or a log's (REQ-CONSOLE-SECURITY (l)). At most `REQUEST_TEXTS_MAX` of each kind, the ones a
     * page draws, each kept `REQUEST_TEXTS_KEEP_MS`, so a live page asks Valkey for them at most that often. Never throws.
     */
    async requestTexts({ questions = [], approvals = [] } = {}) {
      const ids = (list) => [...new Set((Array.isArray(list) ? list : []).filter((id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id)))].slice(0, REQUEST_TEXTS_MAX);
      const q = ids(questions);
      const a = ids(approvals);
      const t = nowFn();
      const kept = (id) => { const hit = requestTextsKept.get(id); return hit && t - hit.at < REQUEST_TEXTS_KEEP_MS ? hit : null; };
      const texts = {};
      // Issue #1745: the To dos whose task was closed out of a site, whose lists are read at each ask: a site a person opened a moment ago is not said to be closed.
      const shutOf = new Map();
      for (const id of [...q, ...a]) { const hit = kept(id); if (hit && hit.value !== null) texts[id] = hit.value; if (hit?.shut) shutOf.set(id, hit.shut); }
      const wantQ = q.filter((id) => !kept(id));
      const wantA = a.filter((id) => !kept(id));
      // Each store is read on its own, so one that fails leaves the other's words in place: `partial` names what was not
      // read, and `{ unreachable: true }` is for a read that got nothing at all.
      const partial = [];
      const epoch = questionsEpoch;
      if (wantQ.length > 0) {
        try {
          const got = await withTimeout(makeQuestionStore({ redis }).readMany(wantQ), FLEET_READ_TIMEOUT_MS, { error: "timeout" });
          if (!got?.ok) throw new Error("unread");
          const read = new Map(got.records);
          for (const id of wantQ) {
            const record = read.get(id) ?? null;
            const request = questionRequestOf(record);
            // Issue #1474: an answer that came back, which its page offers to send again as it was.
            const returned = record && record.newer !== true ? questionReturnedOf(record) : null;
            const value = record && record.newer !== true ? { ...(typeof record.text === "string" ? { text: record.text } : {}), ...(request ? { request } : {}), ...(questionTodoOf(record) !== null ? { todo: questionTodoOf(record) } : {}), ...(returned !== null ? { returned } : {}) } : null;
            // One begun before a person's write is handed on and never kept (`forgetQuestions`).
            const shut = hasSites(value?.todo) || value?.request?.egressHosts !== undefined ? record : null;
            if (epoch === questionsEpoch) requestTextsKept.set(id, { at: t, value, shut });
            if (value !== null) texts[id] = value;
            if (shut !== null) shutOf.set(id, shut);
          }
        } catch {
          partial.push("questions");
        }
      }
      if (wantA.length > 0) {
        try {
          const store = makeApprovalStore({ redis });
          const got = await withTimeout(Promise.all(wantA.map((id) => store.read(id))), FLEET_READ_TIMEOUT_MS, null);
          // The store answers a failure as `{ error }` rather than throwing: unread, never kept as "no record".
          if (!Array.isArray(got) || got.some((read) => typeof read?.error === "string")) throw new Error("unread");
          got.forEach((read, i) => {
            const r = read?.ok ? read.request : null;
            const value = r ? { ...(typeof r.summary === "string" ? { summary: r.summary } : {}), ...(r.request && typeof r.request === "object" ? { request: r.request } : {}), ...(changeShown(r) === null ? {} : { change: changeShown(r) }), expiresAt: Number.isSafeInteger(r.expiresAt) ? r.expiresAt : null } : null;
            requestTextsKept.set(wantA[i], { at: t, value });
            if (value !== null) texts[wantA[i]] = value;
          });
        } catch {
          partial.push("approvals");
        }
      }
      if (shutOf.size > 0) {
        const files = { ...(await egressNow()), triggersPath: paths.triggersPath, fs };
        for (const [id, record] of shutOf) {
          const text = texts[id], { todo, request } = text;
          texts[id] = { ...text, ...(request !== undefined && { request: requestNow(request, record, files) }), ...(hasSites(todo) && { todo: todoShown(todo, record, files) }) };
        }
      }
      // The keep is bounded: entries past their time go as new ones come.
      for (const [id, hit] of requestTextsKept) if (t - hit.at >= REQUEST_TEXTS_KEEP_MS) requestTextsKept.delete(id);
      const asked = (wantQ.length > 0 ? 1 : 0) + (wantA.length > 0 ? 1 : 0);
      if (asked > 0 && partial.length === asked && Object.keys(texts).length === 0) return { unreachable: true };
      return partial.length > 0 ? { texts, partial } : { texts };
    },
    /**
     * Issue #1405: whether the files the images of open requests show are still kept, for `runs` (`[{ runId, host }]`, the
     * runs that asked and the workers that kept their files, or `{ ask, host }` for an always-on automation's question, issue #1704): that id to `{ state }`, `kept` with `files` (name to type and
     * size, the ones a request named alone), `removed` (its host no longer keeps them), `away` (`host` is not running) or
     * `closed` (its host cannot read them). A run this answers nothing for is one nobody could say it of: its image is drawn
     * and its file is the route's to find. Read through `keptFilesOf`, from the host the request names and no other.
     *
     * Another host is asked by a page's load alone, and the whole read waits REQUEST_IMAGES_WAIT_MS for all of them at most,
     * whatever each step of asking one may take (the registry, a host that is busy and then silent). What a host said is
     * used for REQUEST_IMAGES_KEEP_MS, that it said nothing too, so a silent one slows one load a minute and not each. A
     * live tick (`ask: false`) asks nobody and answers what was last heard, whenever that was, so a page that stays open
     * does not change its mind with every tick. An operator's read only. Never throws.
     */
    async requestImages(runs, { within = null, ask = true } = {}) {
      const out = {};
      const soon = (ms) => { const own = Math.min(ms, requestImagesWaitMs); return typeof within === "function" ? within(own) : own; };
      const late = { late: true };
      await Promise.all((Array.isArray(runs) ? runs : []).slice(0, 2 * REQUEST_TEXTS_MAX).map(async ({ runId: run, ask: question, host }) => {
        const ofQuestion = typeof question === "string";
        const runId = ofQuestion ? question : run;
        if (typeof runId !== "string" || (ofQuestion ? askPicturesDirOf(runId) === null : !RUN_ID_RE.test(runId))) return;
        const t = nowFn();
        const heard = requestImagesHeard.get(runId);
        const fresh = heard !== undefined && t - heard.at < REQUEST_IMAGES_KEEP_MS;
        const known = typeof host === "string" && WORKER_NAME_RE.test(host);
        // The request names the host whose file it shows (`imagesHost`), as the image's address does, so that host's is what is said.
        const asking = keptFilesOf(runId, { host: known ? host : null, artifacts: { kept: 1, bytes: 0, dropped: {} } }, { within: soon, ask: ask !== false && !fresh, named: known && host !== selfHostOf() ? host : null, ofQuestion });
        const got = await withTimeout(asking, soon(requestImagesWaitMs), late);
        if (got?.unasked === true) {
          if (heard !== undefined && heard.value !== null) out[runId] = heard.value;
          return;
        }
        const value = got?.state === "kept" ? { state: "kept", files: Object.fromEntries(got.requestFiles.map((f) => [f.name, { type: f.type, size: f.size }])) }
          // Nothing here, and no word of which worker kept them: not known, rather than gone.
          : got?.state === "expired" ? (known ? { state: "removed" } : null)
          : got?.state === "unreadable" ? { state: "closed" }
          : got?.state === "elsewhere" && got.why === "not-running" ? { state: "away", host: got.host } : null;
        // This host's own answer names no host and is read again each time: its disk is the truth, and costs nothing.
        if (got === late || typeof got?.host === "string") {
          requestImagesHeard.delete(runId);
          requestImagesHeard.set(runId, { at: t, value });
          while (requestImagesHeard.size > REQUEST_IMAGES_HEARD_MAX) requestImagesHeard.delete(requestImagesHeard.keys().next().value);
        }
        if (value !== null) out[runId] = value;
      }));
      return out;
    },
    /**
     * Issue #1292: what the open requests `questions` (question record ids) and `approvals` (approval request ids) say they
     * block (#1238's `blocks`, scrubbed by the worker): `{ blocks }`, id to `[{ ref, kind, why }]` (a record gone, of a
     * newer release, or without blocks is left out), or `{ unreachable: true }`. `why` is model text, private like a
     * question's words: an operator's read only (the fleet chat's Parked read, marked as text from outside), never a
     * viewer's, an agent's or a log's. One read of the question store and one per approval, at most OPEN_QUESTIONS_MAX
     * ids each. Never throws.
     */
    async requestBlocks({ questions = [], approvals = [] } = {}) {
      const ids = (list) => [...new Set((Array.isArray(list) ? list : []).filter((id) => typeof id === "string" && /^[a-f0-9]{64}$/.test(id)))].slice(0, OPEN_QUESTIONS_MAX);
      const q = ids(questions);
      const a = ids(approvals);
      const listed = (blocks) => (Array.isArray(blocks) ? blocks.filter((b) => b && typeof b.ref === "string").slice(0, 8).map((b) => ({ ref: b.ref, kind: typeof b.kind === "string" ? b.kind : null, why: typeof b.why === "string" ? b.why : null })) : []);
      try {
        const blocks = {};
        if (q.length > 0) {
          const got = await withTimeout(makeQuestionStore({ redis }).readMany(q), FLEET_READ_TIMEOUT_MS, { error: "timeout" });
          if (!got?.ok) return { unreachable: true };
          for (const [id, record] of got.records) {
            const list = listed(questionRequestOf(record)?.blocks);
            if (list.length > 0) blocks[id] = list;
          }
        }
        if (a.length > 0) {
          const store = makeApprovalStore({ redis });
          const got = await withTimeout(Promise.all(a.map((id) => store.read(id))), FLEET_READ_TIMEOUT_MS, null);
          if (!Array.isArray(got)) return { unreachable: true };
          got.forEach((read, i) => {
            const list = read?.ok ? listed(read.request?.request?.blocks) : [];
            if (list.length > 0) blocks[a[i]] = list;
          });
        }
        return { blocks };
      } catch {
        return { unreachable: true };
      }
    },
    // Issue #1357: the withdraw planner's answer for job `jobId` (`planAnswerWithdraw`), which says whether the answer it
    // carries can still be taken back and whose it is: for the page of the task it answers, and kept 3 s a job, since a
    // live page asks while the answer waits in line. A job that carries no console's answer is `{ forge: true }`.
    // Issue #1357: audit row `seq` holds the answer job `jobId` carries. Kept in this process for the newest 500 answers: a
    // page after a restart, or another console's, says only that the log holds it.
    answerRecorded(jobId, seq) {
      if (typeof jobId !== "string" || !Number.isSafeInteger(seq)) return;
      answerRows.set(jobId, seq);
      answerBackKept.delete(jobId);
      if (answerRows.size > 500) answerRows.delete(answerRows.keys().next().value);
    },
    /**
     * Issue #1470: whether an answer or a report of open question `id`, as it asks now, is in line (`readPendingQuestionAnswer`), for
     * the page of the run that asked, which reads no list of what waits for a person. Its record says which generations asked the same.
     * Kept as the snapshot keeps its own, and forgotten with it.
     */
    async questionAnswering(id) {
      const at = nowFn();
      const hit = questionPending.get(id);
      if (hit && at >= hit.at && at < hit.until) return hit.got;
      const epoch = questionsEpoch;
      const queues = await fleetQueues().catch(() => lastNames.map((n) => pool.get(n)));
      const read = await withTimeout(makeQuestionStore({ redis }).read(id), FLEET_READ_TIMEOUT_MS, { error: "timeout" }).catch(() => null);
      const got = read?.ok !== true || read.newer ? { unreachable: true } : read.record === null ? { jobId: null } : await readPendingQuestionAnswer({ queues, question: read.record, timeoutMs: FLEET_READ_TIMEOUT_MS });
      for (const [key, kept] of questionPending) if (at >= kept.until) questionPending.delete(key);
      if (epoch === questionsEpoch) questionPending.set(id, { at, got, until: questionsKeepUntil(at, Boolean(got.unreachable)) });
      return got;
    },
    /** `sitesStillOpen` of the To do `id`; all of them where it can't be read. */
    async sitesStillOpen(id, hosts) {
      if (typeof id !== "string") return hosts;
      const read = await withTimeout(makeQuestionStore({ redis }).read(id), FLEET_READ_TIMEOUT_MS, null).catch(() => null);
      return read?.ok !== true || !read.record || read.newer ? hosts : sitesStillOpen(read.record, hosts, { ...egressFiles(), triggersPath: paths.triggersPath, fs });
    },
    async answerBackCheck(jobId, queue = null) {
      const hit = answerBackKept.get(jobId);
      if (hit && nowFn() - hit.at < ANSWER_BACK_KEEP_MS) return hit.got;
      const epoch = questionsEpoch;
      const out = await planAnswerWithdraw({ url: paths.valkeyUrl, jobId, queue, now: nowFn });
      // A raise is named within the deployment's own cap, as its preview named it.
      const said = out.plan?.said ?? out.answer?.said ?? null;
      const raised = Number.isFinite(said?.raiseUsd) ? answerLimitsOf({ gateBudgetRaiseUsd: said.raiseUsd }, true, { settingsFile: paths.settingsFile, env: dollarEnvFn() ?? {} }).raiseMicros ?? null : null;
      const about = { auditSeq: answerRows.get(jobId) ?? null, ...(raised === null ? {} : { raiseMicros: raised }) };
      const got = out.plan ? { plan: out.plan, ...about } : out.why === undefined && out.refusal === ANSWER_WITHDRAW_REFUSALS.notAnswer ? { forge: true } : out.refusal !== undefined ? { refusal: out.refusal, ...(out.answer ? { answer: out.answer, why: out.why, ...about } : {}) } : { unreachable: true };
      for (const [id, kept] of answerBackKept) if (nowFn() - kept.at >= ANSWER_BACK_KEEP_MS) answerBackKept.delete(id);
      if (epoch === questionsEpoch) answerBackKept.set(jobId, { at: nowFn(), got });
      return got;
    },
    // Whether a parked run's retained job can take a console answer (issue #647): the planner's own predicate
    // (`parkedAnswerRefusalOf`) over the job's data and the triggers file, so the Chat panel offers the reply form
    // exactly where `planParkedAnswer` would plan it. `{ refusal }` (a sentence), `{ ok: true }` or `{ unreachable: true }`,
    // an ok with what the run it starts may hold (`answerLimitsOf`, issue #1357): amounts, never a word of the job.
    // `lookup` is the question's (`{ live }` or `{ asked }`, `lookUp`). The job's `.data` never leaves this method. Never
    // throws.
    async parkedAnswerCheck(jobId, lookup = {}) {
      if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { refusal: "a run id is letters, digits and . _ : -, at most 200 characters" };
      try {
        const job = await retainedJob(jobId, lookup);
        if (job === undefined) return { unreachable: true };
        // What the run asked is its record's to say: a question of a run whose trigger has gates is answered as a question.
        const approval = typeof lookup.approval === "boolean" ? lookup.approval : Array.isArray(job?.data?.gates);
        // Issue #1357: an approval is judged by its own request first, as the worker judges it: the job behind it may be gone
        // long before. One nothing can decide any more names its request, which a person ends.
        if (approval && /^[a-f0-9]{64}$/.test(lookup.requestId ?? "")) {
          const standing = await withTimeout(approvalStandingOf(lookup.requestId, { redis, triggersPath: paths.triggersPath ?? null, fs, now: nowFn }), FLEET_READ_TIMEOUT_MS, { unreachable: true });
          if (standing.unreachable) return { unreachable: true };
          if (standing.moved) return { refusal: APPROVAL_POLICY_MOVED, ends: lookup.requestId };
          if (standing.lost) return { refusal: APPROVAL_JOB_GONE, ends: lookup.requestId, lost: true };
          if (standing.state !== null && standing.state !== "pending") return { refusal: APPROVAL_NOT_PENDING };
        }
        // Issue #1309: no run this load listed asked it. Its own record says whether it left the history: where it is there, the
        // request is answered as any other; where nobody could say, nothing is said of it; and where it is gone, only its end is
        // left to a person here, beside a reply on its item for as long as pi's conversation is kept.
        if (lookup.unlisted === true) {
          const asker = await withTimeout(askingRunOf(redis, { jobId, askedAt: lookup.askedAt ?? null, logsDir: paths.logsDir, fs, now: nowFn(), keptMs: sessionsKeptMs(dollarEnvFn() ?? {}), timeoutMs: FLEET_READ_TIMEOUT_MS }), FLEET_READ_TIMEOUT_MS, { unread: true });
          if (asker.unread) return { unreachable: true };
          if (asker.gone) return { refusal: asker.reply ? RUN_GONE_ANSWER : RUN_LOST_ANSWER, runGone: true, reply: asker.reply, ...(approval && /^[a-f0-9]{64}$/.test(lookup.requestId ?? "") ? { ends: lookup.requestId } : {}) };
        }
        const judged = parkedAnswerRefusalOf({ jobId, data: job?.data ?? null, triggersPath: paths.triggersPath ?? null, approval, fs });
        const first = judged.refusal || approval ? null : await answerFirstOf(redis, { mode: "resume", kind: judged.kind, repo: job.data.repo, target: job.data.target }, undefined, { now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS });
        if (first !== null) return first.unread ? { unreachable: true } : first;
        return judged.refusal ? { refusal: judged.refusal, ...(judged.unread === true ? { unread: true } : {}) } : { ok: true, ...answerLimitsOf(judged.approval === true ? job.data : judged.rule.run, judged.approval === true, { settingsFile: paths.settingsFile, env: dollarEnvFn() ?? {} }) };
      } catch {
        return { unreachable: true };
      }
    },
    /** Issue #1571: what has to be over before the open question `id` can be answered, for the page of the run that asked it: `{ refusal, first }`, `{ unreachable: true }` or null. Never throws. */
    async answerFirst(id) {
      if (!/^[a-f0-9]{64}$/.test(id ?? "")) return null;
      try {
        const got = await withTimeout(makeQuestionStore({ redis }).read(id), FLEET_READ_TIMEOUT_MS, { error: "timeout" });
        if (!got?.ok || got.newer) return { unreachable: true };
        if (got.record?.state !== "open" || got.record.mode !== "fresh" || isTodo(got.record)) return null;
        const next = nextRunOf(got.record, paths.triggersPath ?? null, fs);
        const first = await answerFirstOf(redis, got.record, next.job, { now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS });
        return first?.unread ? { unreachable: true } : first;
      } catch {
        return { unreachable: true };
      }
    },
    /**
     * Issue #1470: whether a report of the open To do `id` would start a run now, and what that run may hold: the report planner's own
     * reading of its trigger (`nextRunOf`), so its page names the limit before anybody presses. `{ ok: true, limitMicros }`
     * (`answerLimitsOf`, null for none), `{ refusal }` (a sentence), `{ unreachable: true }` where its record was not read, or
     * null for one that is open no more. Never throws, and no word of the record leaves it.
     */
    async todoCheck(id) {
      if (!/^[a-f0-9]{64}$/.test(id ?? "")) return null;
      try {
        const got = await withTimeout(makeQuestionStore({ redis }).read(id), FLEET_READ_TIMEOUT_MS, { error: "timeout" });
        if (!got?.ok || got.newer) return { unreachable: true };
        if (!isTodo(got.record) || got.record.state !== "open") return null;
        // Issue #1474: a folder's task has no trigger: its own record says whether its machine makes one more run, and with which options.
        if (got.record.kind === "local") {
          const of = await folderTaskService.read(localItemOfRecord(got.record));
          if (of.unreadable) return { unreachable: true };
          const no = folderAnswerRefusal(got.record, of.task);
          return no !== null ? { refusal: no } : { ok: true, ...answerLimitsOf({ ...of.task.options, kind: "local", flow: of.task.flow }, false, { settingsFile: paths.settingsFile, env: dollarEnvFn() ?? {} }) };
        }
        const next = nextRunOf(got.record, paths.triggersPath ?? null, fs);
        if (next.refusal) return next.unread ? { unreachable: true } : { refusal: next.refusal.replace(/\. Nothing was queued$/, "") };
        const first = await answerFirstOf(redis, got.record, next.job, { now: nowFn, timeoutMs: FLEET_READ_TIMEOUT_MS, report: true });
        if (first !== null) return first.unread ? { unreachable: true } : first;
        return { ok: true, ...(next.job ? answerLimitsOf(next.job, false, { settingsFile: paths.settingsFile, env: dollarEnvFn() ?? {} }) : {}) };
      } catch {
        return { unreachable: true };
      }
    },
    // Whether run `jobId` (its record `record`) can be run again and forked now (issue #710, whole since #1360): the planners'
    // own judgements (`judgeRerun`, `judgeFork`) over the record, the job's retained data, the triggers file and, for a run in
    // a folder, git, so the page offers exactly what they take. `{ refusal }`, `{ unreachable: true }`, or `{ ok: true, kind,
    // model, pool, reserve, fork }`: what it would run as, by names, and what its preview will say it holds (`estimateReserve`
    // over `lookup.reserves`, the action's own inputs, or the deployment's settings alone, the larger figure), and `fork`
    // `forkFormOf`'s answer. The saved session a fork needs is `readForkPoints`', and whether the run still goes on is the page's
    // own fresh read of the queue (`goesOnRefusal`), since this answer is reused for a while. `lookup` is the question's, as
    // `parkedAnswerCheck`'s.
    // The job's `.data` never leaves this method. Never throws.
    async rerunCheck(jobId, record, lookup = {}) {
      if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { refusal: RERUN_BAD_ID };
      try {
        const job = await retainedJob(jobId, lookup);
        if (job === undefined) return { unreachable: true };
        const env = dollarEnvFn() ?? {};
        const triggersPath = paths.triggersPath ?? null;
        // A live tick reuses what git said of a folder: a folder that is dirty stays so for minutes, and git is a process.
        const folderDeps = Object.fromEntries(Object.entries(rerunFolderDeps).map(([name, ask]) => [name, (folder) => folderSaid(name, folder, () => ask(folder), lookup.live === true)]));
        const judged = await judgeRerun({ record: { ...(record ?? {}), jobId }, data: job?.data ?? null, triggersPath, env, fs, now: nowFn, ...folderDeps });
        // A folder or a file it could not read is a refusal all the same, and the page says that its answer is not whole.
        if (judged.refusal) return { refusal: judged.refusal, ...(/\b(?:could not|cannot) be read\b/.test(judged.refusal) ? { unread: true } : {}) };
        const settings = typeof paths.settingsFile === "string" && paths.settingsFile !== "" ? readSettingsView({ settingsFile: paths.settingsFile, fs }) : null;
        const pools = poolReader({ triggersPath, projectsFile: paths.projectsFile ?? null, fs });
        const fork = await judgeFork(judged, { triggersPath, fs, overlay: settings?.overlay ?? {}, env, pools });
        const { model, modelSelection } = judged.runFields ?? {};
        const shared = poolOfJob(judged.job, pools);
        const inputs = { overlay: settings?.overlay ?? {}, env, pools, ...(typeof lookup.reserves === "function" ? await lookup.reserves().catch(() => ({})) : {}) };
        const reserve = estimateReserve(judged.job, inputs);
        // A fork holds its job cap whatever a plan would bill, as its own preview says (`reserveInputs`).
        const forked = forkFormOf(judged, fork, { ...inputs, notional: null });
        // Issue #1603: what today has left for each, over the client this reader holds.
        const leftFor = (data, holds) => readDollarsLeft({ jobs: [{ data, reserve: holds }], paths, env, notional: inputs.notional ?? null, now: new Date(nowFn()), fs, redis, timeoutMs: FLEET_READ_TIMEOUT_MS });
        return {
          ok: true, ...(piMayGoOn(record) ? { pi: piGoesOnRefusal({ ...record, jobId }, { pool: drawnFrom(judged.job, pools) }) === null } : {}), kind: judged.kind, model: model ?? null, pool: shared !== null ? shared.candidates?.length ?? 0 : modelSelection?.strategy === "random" ? modelSelection.candidates.length : null, ...(shared === null ? {} : { poolName: shared.name }),
          reserve, left: await leftFor(plannedJob(judged), reserve),
          fork: { ...forked, ...(forked.reserve ? { left: await leftFor({ ...plannedJob(judged), provider: fork.provider, model: fork.model, models: fork.models ?? undefined }, forked.reserve) } : {}) },
        };
      } catch {
        return { unreachable: true };
      }
    },
    // Whether run `jobId`'s workspace is still re-openable (issue #710): the panel's manifest verdict
    // (`sandboxRetentionOf`, through the `sandboxRetentionFn` seam), read only for a record THIS host wrote, since the
    // manifest is on the host that ran the job and the console's host can say nothing of another's. `{ retained, why }`,
    // or `{ elsewhere: true }` for a run of another host, a host name this reader cannot tell, or no verdict wired. The
    // venue policy is unknown here (review round 1): PI_BACKENDS is the opener's shell's, never a key the console takes
    // (`OQ-038`), so the verdict is asked with `venuePolicy: "unknown"` and can refuse only what no shell's PI_BACKENDS
    // could open. Never throws.
    async sandboxCheck(jobId, record) {
      if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { elsewhere: true };
      try {
        const env = dollarEnvFn() ?? {};
        const self = doctorSelfName(env);
        const host = typeof record?.host === "string" && record.host !== "" ? record.host : null;
        if (host !== null && host !== self) return { elsewhere: true };
        if (typeof sandboxRetentionFn !== "function") return { elsewhere: true };
        const got = sandboxRetentionFn(paths, jobId, { now: nowFn, venuePolicy: "unknown" });
        return got.retained ? { retained: true, why: null, until: typeof got.until === "string" && Number.isFinite(Date.parse(got.until)) ? new Date(got.until).toISOString() : Number.isSafeInteger(got.until) && got.until >= 0 ? got.until : null } : { retained: false, why: got.why, reason: got.reason };
      } catch {
        return { elsewhere: true };
      }
    },
    // A forge job's artifacts for the run page (issue #920, INT-ARTIFACTS-STORE-CONTRACT): null when the record says the run
    // kept and dropped nothing (no panel), else `{ state, counts, ... }`, `state` one of `ARTIFACT_STATES`:
    //   - `kept`: a store holds the run's manifest, `files`, `requestFiles` and `dropped` from it, `keepUntil` when it goes.
    //     `requestFiles` are the ones a request of the run named (issue #1405): an operator's alone, in a list of their own so
    //     what draws `files` for everybody can never draw one. `requestUnread` where that is every file, since the request
    //     could not be read;
    //   - `dropped`: the run kept no file and dropped some (`counts` alone says which);
    //   - `expired`: the record says files were kept, and the store that kept them no longer holds them (its retention);
    //   - `elsewhere`: another host ran the job and keeps its files, and could not be asked now (`why`, below);
    //   - `unreadable`: a manifest this reader cannot take (or a store it cannot open), never read as "none".
    // THIS HOST'S STORE FIRST: a manifest on this disk wins whatever the record's host says. Where it holds none and the
    // record names another host (issue #942), that host is asked over its artifacts channel, and each answer carries
    // `host`: its manifest is `kept`, "none" is `expired`, one it cannot read is `unreadable`, and `elsewhere` says
    // `why`: `not-running` (not in the live registry, so not asked and not waited for), `no-answer` (no answer in time,
    // which an earlier version that has no channel also gives) or `busy` (sending as many files as it takes at once).
    // `within` is the caller's deadline as a function, as `runById` takes it: the registry's read and the host's are
    // each bounded by it. `ask: false` (a live tick of an open page) never asks another host: where it would, the answer is
    // `{ unasked: true }` and the page keeps the card it drew, so an open page costs that host one request, not one every
    // tick, and a host that does not answer never holds a tick for its wait. The manifest only, never a file. Never throws.
    // With `named` (issue #1271), a link's host, that host's store alone is read. A run whose record says its request shows
    // images, over a manifest that is no account of them, has every file in `requestFiles`, with `requestDoubt` (`images`, or
    // `record` where there is one and it could not be read).
    artifacts: keptFilesOf,
    requestAsks: requestAsksRead,
    // This console's own host by its name, which is how a link names it.
    selfHost: selfHostOf,
    // One page of every file the deployment's hosts keep, newest first (issue #1271, the Kept pages list), at most
    // `KEPT_FILES_PAGE` behind `after` (`{ at, run | resident, name }`): this host's store read here, every other host the live
    // registry names asked over its artifacts channel, all of them at once. `{ requestFiles, entries, next, hosts, stopped,
    // registry }`:
    //   - `requestFiles`, whether the files a request named were asked for: without them, what is not here may still be kept;
    //   - `entries`, each as the channel sends it with `host`, the host that answered, never one the entry says itself;
    //   - `next`, the cursor of the page behind it, or null;
    //   - an entry's `ahead`, where its time is still to come: such ones stand behind every other;
    //   - `hosts`, every host that was to be read, this one first: `state` `read`, with `ahead` (how many files it keeps with
    //     such a time), `cut` (it keeps more than it reads:
    //     `older`, or `any` where it did not look at every folder) and `unread` (folders it could not read), or `unread` with
    //     `why`: `no-answer`, `busy`, `earlier` (a release from before the list), `unreadable` or `not-asked` (past `KEPT_FILES_HOSTS_MAX`);
    //   - `stopped`, hosts whose runs kept files lately and that the registry does not name now;
    //   - `registry`, `read`, `partial` (a row not read and not named) or `unread`: which hosts there are is then not known.
    // The files a request named (issue #1405) only where `operator` is true. `{ unreadable: true }` where the read itself
    // failed. Nothing is kept of an answer. Never throws.
    async keptFiles({ after = null, operator = false, within = null } = {}) {
      const key = JSON.stringify([operator === true, after]);
      const reading = keptReading.get(key);
      if (reading) return reading;
      const read = keptFilesRead({ after, operator: operator === true, within }).catch(() => ({ unreadable: true })).finally(() => keptReading.delete(key));
      keptReading.set(key, read);
      return read;
    },
    // One kept file of run `jobId`, for `/api/artifact` (issue #920): `{ bytes, type, name }`, `{ missing: true }` for a
    // name the run's manifest does not list or a file that is gone, or `{ unreadable: true }`. The name is looked up in the
    // manifest and never joined from the request; the file is opened without following a link, and its size must be the
    // manifest's, so a file changed under the store is refused rather than served. A file a request of the run named (issue
    // #1405) is `{ operators: true }` (with `requestUnread` where every file is one, since the request could not be read),
    // and the file not read, unless the caller says it answers an operator (`operator`): the rule is
    // kept here, so a caller that does not know it serves nothing it may not. `asks` is what the run's record says of its
    // request (`requestAsks`): where it leaves open which files that named, the answer is `{ operators: true, requestDoubt }`.
    // Never throws.
    artifactFile(jobId, name, opts) {
      return storedFile(typeof jobId === "string" && RUN_ID_RE.test(jobId) ? artifactRunDirOf(jobId) : null, jobId, name, opts);
    },
    // Issue #1668: the picture of a project's week, `week` `<project>.<Monday>`, by every rule of a run's file. Each is marked, so
    // anyone but an operator gets `{ operators: true }`.
    weekPictureFile(week, name, opts) {
      return storedFile(weekPictureDirOf(week), week, name, opts);
    },
    // And from the host that kept it: `hostArtifactFile`'s answers, and `{ unavailable: "earlier" }` where that host's release knows no such picture.
    async hostWeekPictureFile(week, name, host, { operator = false } = {}) {
      return weekPictureDirOf(week) === null ? { missing: true } : hostFile({ week }, name, host, { operator });
    },
    // Issue #1704: a picture an always-on automation shows with its question, `ask` `<question id>.<start of its digest>`, by the same two rules.
    askPictureFile(ask, name, opts) {
      return storedFile(askPicturesDirOf(ask), ask, name, opts);
    },
    async hostAskPictureFile(ask, name, host, { operator = false } = {}) {
      return askPicturesDirOf(ask) === null ? { missing: true } : hostFile({ ask }, name, host, { operator });
    },
    // One kept file of run `jobId` from `host`'s store (issue #942, INT-ARTIFACTS-CHANNEL), for `/api/artifact` where this
    // host's own store does not hold it (`artifactFile` first). Before any byte: `{ missing: true }` (the host keeps
    // nothing for the run, its manifest does not list the name, or `host` is this host, whose store was already read),
    // `{ unavailable }`, one of `not-running` (not in the live registry: never asked), `no-answer`, `busy` and `full`
    // (this console was fetching `HOST_ARTIFACT_TRANSFERS_MAX` files from other hosts for all of
    // `HOST_ARTIFACT_SLOT_WAIT_MS`, or as many requests already waited), or `{ unreadable: true }`.
    // Else `{ entry, chunk(offset), close() }`. `entry` is `{ name, type, size, sha256 }` from the manifest this reader
    // asked the host for and the channel validated, looked up by the name, so nothing a chunk's reply says can set a
    // header. `chunk` asks for the bytes at `offset` over the transfer's one subscription, again after each of
    // `HOST_ARTIFACT_BUSY_WAITS_MS` while the host is busy, and answers as the channel does; the caller holds each chunk
    // to `entry`. `close()` ends the subscription and frees the count, and the caller calls it on every path, once.
    // `{ operators: true }` as `artifactFile` gives it, by the mark in that host's manifest and by `asks`. Never throws.
    async hostArtifactFile(jobId, name, host, { operator = false, asks = null } = {}) {
      if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { missing: true };
      return hostFile({ jobId }, name, host, { operator, asks });
    },
    // A resident's kept page (issue #1162, `INT-ARTIFACTS-STORE-CONTRACT`, "A resident's pages"), for `/api/artifact`'s
    // `resident`: `artifactFile`'s answers, from `<artifactsDir>/.residents/<name>/`, its manifest the pages one and
    // naming the resident. Never throws.
    residentPageFile(resident, name) {
      try {
        const rel = residentPagesDirOf(resident);
        if (rel === null || typeof name !== "string" || !ARTIFACT_NAME_RE.test(name) || typeof paths.artifactsDir !== "string") return { missing: true };
        const got = localResidentPages(resident);
        if (got.absent) return { missing: true };
        if (!got.manifest) return { unreadable: true };
        const entry = got.manifest.files.find((f) => f.name === name);
        if (!entry) return { missing: true };
        let bytes;
        try {
          bytes = readBoundedFile(join(paths.artifactsDir, rel, ARTIFACTS_FILES_DIR, entry.name), entry.size, { raw: true });
        } catch (error) {
          return error?.code === "ENOENT" ? { missing: true } : { unreadable: true };
        }
        if (bytes === null || bytes.length !== entry.size) return { unreadable: true };
        return { bytes, type: entry.type, name: entry.name };
      } catch {
        return { unreadable: true };
      }
    },
    // One of a resident's pages from `host`'s store (issue #1162), for `/api/artifact` where this host's store does not
    // hold it: `hostArtifactFile`'s answers, and `{ unavailable: "earlier" }` where that host runs a release from before
    // the channel's resident kind. Never throws.
    async hostResidentPageFile(resident, name, host) {
      if (residentPagesDirOf(resident) === null) return { missing: true };
      return hostFile({ resident }, name, host);
    },
    // A resident's pages for its page (issue #1162): this host's store first, then the host `host` names over the
    // artifacts channel. With `named` (issue #1271: a link named the host) that host's alone, this one's where it is this one. `{ state, ... }`, `state` one of:
    //   - `kept`: a manifest, `files` (name, size, type, changedAt, leftAt, keepUntil) and `dropped`, `readAt` its last
    //     pass, `maxFiles` the count that host keeps (0: none), `host` where it was read;
    //   - `none`: no store holds the resident's pages (nothing read yet, or all gone with the retention);
    //   - `elsewhere` with `why`: `not-running`, `no-answer`, `busy`, or `earlier` (a host from before the resident kind);
    //   - `unreadable`: a manifest this reader cannot take.
    // `within` and `ask` as `artifacts` takes them: a live tick never asks another host (`{ unasked: true }`). Never throws.
    async residentPages(resident, host, { within = null, ask = true, named = false } = {}) {
      try {
        if (residentPagesDirOf(resident) === null) return { state: "unreadable" };
        const self = selfHostOf();
        const other = typeof host === "string" && WORKER_NAME_RE.test(host) && host !== self;
        const local = named === true && other ? { absent: true } : localResidentPages(resident);
        const keptOf = (manifest, where) => ({ state: "kept", readAt: manifest.readAt, maxFiles: manifest.maxFiles, files: manifest.files.map((f) => ({ name: f.name, size: f.size, type: f.type, changedAt: f.changedAt, leftAt: f.leftAt, keepUntil: f.keepUntil })), dropped: manifest.dropped, host: where });
        if (local.manifest) return keptOf(local.manifest, self);
        if (!local.absent) return { state: "unreadable", host: self };
        if (!other) return { state: "none" };
        if (ask === false) return { unasked: true };
        const bounded = typeof within === "function";
        if (!(await hostLive(host, bounded ? within(Infinity) : null))) return { state: "elsewhere", host, why: "not-running" };
        const got = await askHost(() => readHostArtifactsManifestFn({ redis, host, resident, ...(bounded ? { timeoutMs: within(ARTIFACTS_READ_MS) } : {}) }), !bounded || within(Infinity) > HOST_ARTIFACT_BUSY_WAITS_MS[0] ? HOST_ARTIFACT_BUSY_WAITS_MS.slice(0, 1) : []);
        if (got?.manifest && got.manifest.resident === resident) return keptOf(got.manifest, host);
        if (got?.missing === true) return { state: "none", host };
        if (got?.error === "host-busy") return { state: "elsewhere", host, why: "busy" };
        if (got?.error === "host-unavailable") return { state: "elsewhere", host, why: "no-answer" };
        if (got?.error === "host-earlier") return { state: "elsewhere", host, why: "earlier" };
        return { state: "unreadable", host };
      } catch {
        return { state: "unreadable" };
      }
    },
    // A resident's living page for its own page (issue #1167): the full page from Valkey (`readResidentLivingPage`,
    // judged again by this release), and where it asks questions their records, by the page's keys, in one more read
    // (`readResidentQuestions`). `{ read, questions }`, `questions` null where the page holds none or was not read, else
    // `{ records }` or `{ unreadable }`. Each read is bounded by `boundMs`, which a page hands from its deadline. Never
    // throws.
    //
    // Issue #1166: its page is read again only where its digest moved (`known`), and its records only where one of them
    // moved (the resident's `v`), its page changed, or the last read is RESIDENT_RECORDS_KEEP_MS old: a resident page's
    // live view asks every two seconds, and a full page with its records is up to a megabyte. Kept per name, at most
    // RESIDENT_LIVING_KEPT names, the oldest dropped first.
    async residentLivingPage(name, { boundMs = FLEET_READ_TIMEOUT_MS } = {}) {
      const kept = livingKept.get(name) ?? null;
      const read = await readResidentLivingPage(redis, name, { boundMs, known: kept !== null && typeof kept.sha === "string" ? { sha: kept.sha, page: kept.page, unknown: kept.unknown } : null });
      const asks = Array.isArray(read?.page?.blocks) && read.page.blocks.some((b) => b?.type === "question");
      const at = nowFn();
      const sha = typeof read?.sha === "string" ? read.sha : null;
      let questions = null;
      let version = null;
      if (asks) {
        const v = await withTimeout(makeQuestionStore({ redis }).residentVersion(name), boundMs, { error: "timeout" });
        version = v?.ok ? v.version : null;
        const fresh = kept !== null && kept.questions !== null && version !== null && kept.version === version && kept.sha === sha && at >= kept.at && at - kept.at < RESIDENT_RECORDS_KEEP_MS;
        questions = fresh ? kept.questions : await readResidentQuestions(redis, name, read.page, { boundMs });
        if (fresh) version = kept.version;
      }
      livingKept.delete(name);
      if (sha !== null) {
        const fresh = asks && questions === kept?.questions;
        livingKept.set(name, { sha, page: read.page ?? null, unknown: read.unknown === true, version, questions: questions?.records instanceof Map ? questions : null, at: fresh ? kept.at : at });
        while (livingKept.size > RESIDENT_LIVING_KEPT) livingKept.delete(livingKept.keys().next().value);
      }
      return { read, questions };
    },
    // A resident's message thread for its page (issue #1266, `p-wrmc-all` on its Messages tab since #1359): its newest RESIDENT_THREAD_SHOWN records
    // through the worker's own store (`makeResidentMessages(...).thread`), as read at this reader's clock, so a person's
    // message past its 7 days reads expired. `{ ok, records, unreadable }`, or `{ error }` where Valkey did not answer
    // within `boundMs`; never throws.
    //
    // The records are read again only where the thread's counter (`resident:msgs:v:<name>`, raised by every write that
    // touches the thread) moved, or the last read is RESIDENT_RECORDS_KEEP_MS old, since expiry is read and moves no
    // counter; else the kept records, judged again at now. A page's live view asks every two seconds, and a thread is up
    // to 30 records of 8 KiB. A counter that is gone (no write for 35 days, the thread's own life) is a thread with none,
    // read as one key. Kept per name, at most RESIDENT_LIVING_KEPT names, the oldest dropped first.
    async residentThread(name, { boundMs = FLEET_READ_TIMEOUT_MS } = {}) {
      const at = nowFn();
      const late = { error: "ETIMEDOUT" };
      try {
        const version = await withTimeout(redis.get(residentMessagesVersionKey(name)), boundMs, late);
        if (version === late) return late;
        const kept = threadKept.get(name) ?? null;
        threadKept.delete(name);
        if (version === null) return { ok: true, records: [], unreadable: 0 };
        let read;
        if (kept !== null && kept.version === version && at >= kept.at && at - kept.at < RESIDENT_RECORDS_KEEP_MS) {
          read = kept.read;
          threadKept.set(name, kept);
        } else {
          read = await withTimeout(makeResidentMessages({ redis, now: () => at }).thread(name, { limit: RESIDENT_THREAD_SHOWN, now: at }), boundMs, late);
          if (read?.ok) threadKept.set(name, { version, at, read });
        }
        while (threadKept.size > RESIDENT_LIVING_KEPT) threadKept.delete(threadKept.keys().next().value);
        return read?.ok ? { ...read, records: read.records.map((r) => residentMessageView(r, at)) } : read;
      } catch (error) {
        return { error: typeof error?.code === "string" ? error.code : "error" };
      }
    },
    // Issue #1263: how many items a resident's worker read for it this UTC hour, for its page's Forge read row: `{ count }`
    // or `{ unreadable }`, bounded by `boundMs`. One key read. Never throws.
    async residentForgeReads(name, { boundMs = FLEET_READ_TIMEOUT_MS } = {}) {
      return readResidentForgeReads(redis, name, { boundMs, now: nowFn() });
    },
    // The kill switch (issue #642): ONE funnel with the tools' `killSwitchSet`, so a resume across two disagreeing
    // Valkeys is refused here too. Returns `killSwitchSet`'s shape: `{ refused }`, or `{ results: [{ url, shown, res }],
    // disagreement }`, where `res` is `{ ok: true, paused, queues }`, or `{ unreachable, partial: { done, failed, error,
    // unconfirmed, refused, notTried } }` for a switch that did not reach every queue (`switchOutcome`; it used to throw,
    // which the TUI swallowed). This reader's own Valkey goes through its held pool (no second connection for a
    // keypress); any other Valkey the plan names, through `setQueuePaused`. Every queue is one bounded step (issue #842).
    async pause() {
      return killSwitch(true);
    },
    async resume() {
      // Resume spans the same set, and it is the direction that strands a deployment: a queue paused while its host
      // was live, then resumed while that host is down, stays paused with nothing naming it.
      return killSwitch(false);
    },
    /**
     * Issue #1293 (PR 6): resume the deployment's Valkey alone, where the kill switch's plan refuses a resume because this
     * console's own environment and the deployment's `.env` name two: the `.env`'s, which the workers drain, as
     * `pi-dispatch resume --valkey-url <it>` does, never the other. `killSwitchSet`'s shape, or `{ refused }` where the two
     * agree now (the plain `resume` does it) or the plan names no deployment Valkey.
     */
    async resumeDeployment() {
      const refusal = planOf(false);
      if (!refusal?.refused) return { refused: "the two Valkeys agree now, so the fleet's own resume resumes the deployment's" };
      // The pause plan names both Valkeys with the deployment's and the context its clients take; the resume reaches that
      // one alone.
      const both = planOf(true);
      if (!both || both.refused || !Array.isArray(both.urls) || both.urls.length < 2) return { refused: String(refusal.refused) };
      const deploymentUrl = typeof both.deploymentUrl === "string" ? both.deploymentUrl : both.urls[1];
      const only = { urls: [deploymentUrl], deploymentUrl, disagreement: null, context: both.context ?? null };
      return killSwitchSet({ paused: false, plan: only, alsoNames: ownQueueNames(), setFn: (args) => (args.url === paths.valkeyUrl ? poolSet(false, args.alsoNames ?? []) : setQueuePaused({ ...args, stepTimeoutMs: switchStepTimeoutMs, closeTimeoutMs })) });
    },
    /**
     * Whether this reader already KNOWS its Valkey is silent (issue #1072): its last registry read got no answer (not
     * read in part, no code Valkey answered with) and ended within `SILENCE_KNOWN_MS` on its clock. A kill switch's
     * preview then reads nothing: the page it was pressed on could not read the fleet, and a preview that waited for
     * its counts made the pause the sum of two bounds. A clock that went back is no proof the verdict is fresh.
     */
    knownSilent() {
      if (fleetReadAt === null || !registryUnanswered(fleetView())) return false;
      const age = nowFn() - fleetReadAt;
      return age >= 0 && age < SILENCE_KNOWN_MS;
    },
    /**
     * Pause or resume ONE fleet queue (issue #642), the console's per-queue control, on this reader's Valkey and
     * through its held pool (issue #842). Returns `{ ok: true, paused, queue }`, `{ invalid }` for a name that is not a
     * fleet queue, `{ invalid, partial: true }` for a pause or resume that may or may not have been made
     * (`queueSwitchUnconfirmed`) or that Valkey answered with an error after its script may have run
     * (`queueSwitchErrored`, issue #1014: read back, never "nothing was changed"), or `{ unreachable }` for one that
     * did not change, or a set of queues not read in time. Not a one-shot queue: one built while Valkey does not answer
     * takes 36 to 39 s to give up, and could send its pause after this had answered. A queue the pool holds was named
     * by a discovery already (the preview's read pools it), so it is flipped at once; any other name is checked against
     * the kill switch's set first, so a mistyped one is refused rather than creating a paused queue nothing reads (the
     * silent no-op `cli.mjs` warns about). One Valkey, this reader's: the fleet-wide two-Valkey rule (`killSwitchPlan`)
     * is about stopping or starting a whole deployment, and a single queue is named on the Valkey its paused flag was
     * read from.
     */
    async pauseQueue({ queue, paused }) {
      if (typeof queue !== "string" || queue === "") return { invalid: "a queue name is required" };
      if (typeof paused !== "boolean") return { invalid: "paused must be true or false" };
      try {
        if (!pool.has(queue)) {
          const found = await withTimeout(switchQueueNames(), switchStepTimeoutMs, null);
          if (found === null) return { unreachable: "the deployment's queues could not be read within the bound" };
          const { names, view } = found;
          // The registry read's own error stays out of it: a client's words, which can name a host, and this is a page's.
          // Over a registry read in part (issue #1062) the queue may be a host's whose row did not answer: said so.
          if (!names.includes(queue)) return { invalid: `${JSON.stringify(queue)} is not a queue this deployment drains (${names.join(", ")})${view.degraded ? (view.partial ? "; the host registry was read in part, so the queue of a host whose row did not answer may be missing from that list" : "; the host registry could not be read, so a host's queue may be missing from that list") : ""}. Nothing was changed` };
        }
        const q = queueNamed(queue);
        const step = await switchStep(q, paused, switchStepTimeoutMs);
        if (step.state === "done") return { ok: true, paused, queue };
        if (step.late && !paused) {
          // Not connected within the step: closed, so the resume is not sent whenever the connection comes up.
          endedQueues.add(q);
          void closeWithin(q, closeTimeoutMs);
        }
        if (step.state === "unconfirmed") return { invalid: queueSwitchUnconfirmed(queue, paused), partial: true };
        if (step.state === "errored") return { invalid: queueSwitchErrored(queue, paused, step.reads), partial: true };
        return { unreachable: step.error };
      } catch (err) {
        return { unreachable: err?.message ?? String(err) };
      }
    },
    async cancelActive({ jobId, interventionOrigin = "human" }) {
      // The CLI's channel, byte for byte (issue #287, worker/src/cancel-state.mjs): a request key the owning worker
      // answers, carried on the reader's own held client -- `cancelJob` lives in the worker process and nothing here
      // can raise it directly. A failure goes on to be reported, so what it may have placed is taken back first.
      try {
        return await requestCancel({ redis, jobId, interventionOrigin });
      } catch (err) {
        withdrawCancel({ redis, jobId, interventionOrigin });
        throw err;
      }
    },
    // Only dedicated operator page/action reads ask for these. snapshot()/api/state never carry them.
    async sandboxInventory() {
      const { view } = await fleetRead();
      return readSandboxInventoriesFn(redis, { now: nowFn, hosts: view.hosts.map((h) => h.name) });
    },
    async sandboxSessions() {
      const { view } = await fleetRead();
      return readSandboxSessionsFn(redis, { now: nowFn, hosts: view.hosts.map((h) => h.name), timeoutMs: FLEET_READ_TIMEOUT_MS });
    },
    // The helper ends each of its steps by a timer of its own and answers `state: "unknown"` for whatever they threw,
    // at its first lookup as at its add. `asked` (issue #987) says which it was: whether anything but a read had been
    // asked of Valkey by then, so the confirm can say Valkey unreachable of the one and may or may not of the other.
    async sandboxPrepare(request) {
      if (!enqueueSandboxPreparationFn) return { refused: "sandbox-not-wired", message: "Sandbox requests are not wired in this console." };
      const tracked = queueWriteTracking(sandboxQueue(request.host));
      const result = await tracked.run(() => enqueueSandboxPreparationFn(tracked.queue, request, { now: nowFn }));
      return result?.state === "unknown" ? { ...result, asked: tracked.wrote } : result;
    },
    /** Issue #1293: a host's request queue, held for the reader's life and rebuilt where it ended, as a sandbox queue is. */
    hostRequestsQueue(host) {
      if (!makeHostRequestsQueueFn) throw new Error("host requests are not wired in this reader");
      if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) throw new Error("a host request needs a worker name");
      hostRequestQueues.set(host, stillOpen(hostRequestQueues.get(host), () => makeHostRequestsQueueFn(consoleQueueConnection(paths.valkeyUrl, parseConnectionFn), { host, metaWrite })));
      return hostRequestQueues.get(host);
    },
    async sandboxPreparationStatus(host, id) { return readSandboxPreparationFn ? readSandboxPreparationFn(sandboxQueue(host), id) : { id, host, state: "unknown" }; },
    // `timeoutMs: null` (issue #843): this client's command bound decides alone. The module's own 2 s timer fired first and
    // rejected with an error that could not say whether the request's SET had reached Valkey, so a request that landed
    // when Valkey woke was answered "nothing was changed".
    async sandboxEnd(request) { return requestSandboxEndFn({ redis, ...request, now: nowFn, timeoutMs: null }); },
    /**
     * Issue #845: the database this reader's held client was refused (`refusedDatabaseOf`: `{ db }`, or null when it holds
     * no refusal). The queues are rebuilt and try again; the held client never does, so its reads stay refused until the
     * process is restarted, and the console says that rather than only that Valkey could not be read. Reads no Valkey.
     */
    refusedDatabase() {
      return refusedDatabaseOf(redis);
    },
    /**
     * Issue #845, review of PR #878: whether this reader's held client last declined a VALKEY_PASSWORD the `.env` now
     * gives, because the file does not name the Valkey it dials as it dials it (`passwordDeclinedOf`). Reads no Valkey.
     */
    passwordDeclined() {
      return passwordDeclinedOf(redis);
    },
    /**
     * Release everything this reader holds, on a deadline of its own (issue #842). Every queue is closed AT ONCE and
     * each within `closeTimeoutMs`, then dropped (`closeWithin`): BullMQ's close waits for the answer to QUIT, which a
     * Valkey that stopped answering never gives, so one queue after another held a stop of the console until Valkey
     * woke or the service manager killed it. The raw client is dropped first, and needs no answer. Never throws.
     */
    async dispose() {
      disposed = true;
      try {
        redis.disconnect();
      } catch {
        // best-effort teardown
      }
      await Promise.all([
        Promise.resolve()
          .then(() => archive.close())
          .catch(() => {}),
        ...[...sandboxQueues.values(), ...hostRequestQueues.values(), ...pool.values()].map((q) => closeWithin(q, closeTimeoutMs)),
      ]);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The console's page readers (issue #641). Each takes a client the caller owns and never disconnects it (the
// `mergedRunsOn` split), and none writes: the mirror is read with `prune: false` or through the read-only page read.
// (The fleet reader's `snapshot()` writes nothing only when it was built `readOnly`: see `createFleetReader`.)
// ---------------------------------------------------------------------------------------------------------------------

/** How many reasons the overview's refusals list (issue #710): the five most frequent of the day. */
export const REFUSALS_TOP = 5;

/**
 * The refusals among `runs` in the 24 hours up to `nowMs` (issue #710), `{ count, top: [{ reason, count }] }`: runs whose
 * outcome reads "refused" in the console's words (`outcomeWord`, words.mjs), so a `policy` record with `operator-cancel`,
 * which both surfaces call "cancelled", is not counted: an operator stopping a run is not a rule saying no, and an
 * overview that counted it would send the operator looking for a rule to change. `top` is the `REFUSALS_TOP` most
 * frequent reasons, by count and then by token, so two reads of the same window list the same rows; a reason outside the
 * record's token charset is counted and never listed. Pure, and exported for its tests.
 */
export function refusalsIn(runs, nowMs) {
  const by = new Map();
  let total = 0;
  for (const r of Array.isArray(runs) ? runs : []) {
    const at = runAt(r);
    if (!(at >= nowMs - DAY_MS && at <= nowMs)) continue;
    if (outcomeWord(r?.outcome, r?.reason).word !== OUTCOME_WORDS.policy.word) continue;
    total += 1;
    const reason = recordReason(r);
    if (reason !== null) by.set(reason, (by.get(reason) ?? 0) + 1);
  }
  const top = [...by].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, REFUSALS_TOP).map(([reason, count]) => ({ reason, count }));
  return { count: total, top };
}

/** Each job id's newest record reason in `runs` (newest first, as `mergeRuns` orders them), charset-checked, else null. */
/**
 * Issue #897: what makes two runs THE SAME WORK, for a failed job's supersession (`supersededFailures`), or null for a run
 * no later run can stand in for. A cron trigger's runs share its id, minted by its scheduler (`repeat:`) or fired by
 * hand (`manual:`) alike (`cronRunOf`, the run id grammar's one owner). A forge run's work is its target (`targetKeyOf`,
 * the one rule for "the same target") and its flow: a later review of an issue is not its delivery. A run an event started
 * in a folder (issue #1877) is its automation's work there: the event's forge and id, which no two automations of a file
 * share, and the folder as its record names it. One such run may stand for several events, so a later one did their work
 * too. Any other run (a local `run --task`, whose prompt is its own) is never superseded.
 *
 * REJECTED: the trigger's index, which moves when the triggers file is edited, so a deleted row would hand its failures
 * to whatever slid into its place; and the job id's prefix alone, which gives a forge run no target.
 */
function workKeyOf(r) {
  const cron = cronRunOf(r?.jobId);
  if (cron !== null) return `cron\u0000${cron.id}`;
  if (r?.kind === "local") {
    const event = localEventFilterValue(r.localEvent);
    return event === null || typeof r.target !== "string" || r.target === "" ? null : `event\u0000${event}\u0000${r.target}`;
  }
  if (!isForgeKind(r?.kind)) return null;
  const target = targetKeyOf(r.kind, r.target);
  if (target === null) return null;
  return `forge\u0000${target}\u0000${typeof r.flow === "string" ? r.flow : ""}`;
}

/**
 * Issue #897: which failed jobs a later run has superseded, `Map<failed jobId, superseding jobId>`. `rows` are the
 * failed set's rows (`{ jobId, endedAt }`, `endedAt` BullMQ's `finishedOn` in ms), `runs` the run records read
 * (newest first, as the wide window holds them). A failed job is superseded when a run of the same work (`workKeyOf`)
 * ended `completed` and STARTED after the failed job ended: the work it was asked to do has since been done, so retrying
 * it would do the work again and pay for it, and nothing about it needs a person.
 *
 * Judged from the records alone, and only inside them: a failed job whose own record (a forge job's target and flow are
 * its record's) or whose later run is not among `runs` is not judged, and keeps asking, as it did. The reader looks past
 * its window for both (`makeSuperseded`, issue #1883). Its end is the queue's
 * `finishedOn`, else its record's `endedAt`; with neither it is not judged. A later run that failed, was refused or is
 * still running supersedes nothing. Pure: the queue is not read and nothing is written, so a superseded job stays in
 * the failed set until it expires or an operator removes it, and Fleet still lists it.
 *
 * REJECTED: removing a superseded job from the queue, from the worker when the later run completes or from here, which
 * would make a read write and lose the failure's own reason before anyone looked; and counting a later run that
 * started before the failure ended, which can be the failure's own sibling replica or an earlier attempt.
 */
export function supersededFailures(rows, runs) {
  const latest = new Map();
  const byId = new Map();
  for (const r of Array.isArray(runs) ? runs : []) {
    if (typeof r?.jobId !== "string" || !RUN_ID_RE.test(r.jobId)) continue;
    if (!byId.has(r.jobId)) byId.set(r.jobId, r);
    noteCompleted(latest, r);
  }
  return judgeFailures(rows, (id) => byId.get(id) ?? null, latest);
}

/** Keeps in `latest` (work key to `{ jobId, at }`) the newest start of a completed run of each work, which alone decides. */
function noteCompleted(latest, r) {
  if (r?.outcome !== "completed" || typeof r.jobId !== "string" || !RUN_ID_RE.test(r.jobId)) return;
  const key = workKeyOf(r);
  const at = msOf(r.startedAt);
  if (key === null || at === null) return;
  const prev = latest.get(key);
  if (prev !== undefined && at <= prev.at) return;
  latest.delete(key);
  latest.set(key, { jobId: r.jobId, at });
}

/** A failed row's work and its end, from the row and its own record (`ownOf`, null where there is none), or null: not judged. */
function failedWorkOf(row, ownOf) {
  const id = row?.jobId;
  if (typeof id !== "string" || !RUN_ID_RE.test(id)) return null;
  const own = ownOf(id);
  const key = workKeyOf(own ?? { jobId: id });
  const ended = Number.isSafeInteger(row.endedAt) && row.endedAt > 0 ? row.endedAt : msOf(own?.endedAt);
  return key === null || ended === null ? null : { id, key, ended };
}

function judgeFailures(rows, ownOf, latest) {
  const out = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const work = failedWorkOf(row, ownOf);
    const later = work === null ? undefined : latest.get(work.key);
    if (later !== undefined && later.jobId !== work.id && later.at > work.ended) out.set(work.id, later.jobId);
  }
  return out;
}

/** How many runs one page of the look past the window reads, and how many pages one question may read (issue #1883). */
export const SUPERSEDED_PAGE = 500;
export const SUPERSEDED_PAGES_MAX = 10;
/** How close to now the index counts as still being written: a run that ended then may yet arrive, or carry a clock that is ahead. */
export const SUPERSEDED_SETTLED_MS = 5 * 60_000;
/** The most failed jobs whose own record is kept, and looked up in one question. */
const SUPERSEDED_OWN_MAX = 1_000;
/** The most works whose newest completed run is kept, the one heard of longest ago dropped first. */
const SUPERSEDED_WORKS_MAX = 20_000;

/**
 * Issue #1883: `supersededFailures` for a reader that lives, whose answer does not change because newer runs came. The
 * window holds the newest WIDE_RUNS runs, which on a busy deployment is less time than the queue keeps a failed job: its
 * own record, or the run that did its work, then fell out of it and the job asked again.
 *
 * `of(rows, window)` answers the same map, `window` being the reader's wide window (`{ at, runs, mirror, mirrorFrom, partial }`):
 *   - A failed job's own record is read by its id where the window does not hold it: this host's files, then the mirror.
 *   - The newest completed run of each work is KEPT across windows. That is enough, since only a run that started after
 *     the failure ended counts, and nothing that happens later takes it back. A retried job that fails again has a new
 *     end, which the kept run is compared with anew.
 *   - For a job still not judged done, the mirror's index is read on from the window's end, back to the oldest such
 *     failure and no further: a run that started after it ended after it. What was read once is not read again
 *     (`covered`), so a quiet page reads nothing here. One question reads at most `pagesMax` pages; what is then left is
 *     read by the next one, and the job keeps asking until then.
 * A span counts as read only where the mirror itself was read, and never the last `SUPERSEDED_SETTLED_MS`, where a run may
 * still arrive. A read that fails decides nothing: the job keeps asking, and the same span is read again, after `failedKeepMs`.
 * Nothing is written. Questions take turns, so two pages never read the same span twice, and each has `timeoutMs` from when it
 * was ASKED, so a mirror that went silent holds them all no longer than one. A run a machine mirrors later than that, into a
 * span that was read already, is heard of only by a console started after it: until then its job keeps asking, as it did.
 *
 * REJECTED: a key a worker writes per finished work, which helps no run that ended before the upgrade and is one more
 * thing to keep and trim; and a wider window, which every page would pay for and a busier deployment outgrows again.
 */
export function makeSuperseded({ redis, localIndex, timeoutMs = FLEET_READ_TIMEOUT_MS, page = SUPERSEDED_PAGE, pagesMax = SUPERSEDED_PAGES_MAX, failedKeepMs = FAILED_READ_KEEP_MS }) {
  const latest = new Map();
  const own = new Map();
  // The spans of the index read whole, `[from, to]` in ms, newest first, none touching another.
  let covered = [];
  // Until when the mirror is not asked again, after a read of it that failed.
  let restUntil = 0;
  const cover = (from, to) => {
    if (to < from) return;
    const apart = covered.filter((c) => c.to < from - 1 || c.from > to + 1);
    const met = covered.filter((c) => !apart.includes(c));
    covered = [...apart, { from: Math.min(from, ...met.map((c) => c.from)), to: Math.max(to, ...met.map((c) => c.to)) }].sort((a, b) => b.to - a.to);
  };
  const keepOwn = (r) => {
    own.delete(r.jobId);
    own.set(r.jobId, { jobId: r.jobId, kind: r.kind, target: r.target, flow: r.flow, localEvent: r.localEvent, endedAt: r.endedAt });
    if (own.size > SUPERSEDED_OWN_MAX) own.delete(own.keys().next().value);
  };
  const readOwn = async (ids, mine, reachable, until, left) => {
    const wanted = new Set(ids.filter((id) => typeof id === "string" && RUN_ID_RE.test(id) && cronRunOf(id) === null && !own.has(id)).slice(0, SUPERSEDED_OWN_MAX));
    if (wanted.size === 0) return;
    for (const r of mine) if (wanted.delete(r.jobId)) keepOwn(r);
    if (!reachable || wanted.size === 0) return;
    if (performance.now() >= until) return;
    const got = await Promise.all([...wanted].map((id) => readMirroredRecord(redis, sanitizeJobId(id), { timeoutMs: left(), tellUnread: true })));
    [...wanted].forEach((id, i) => {
      const r = got[i];
      if (r === UNREAD_RECORD) restUntil = performance.now() + failedKeepMs;
      if (r !== null && r !== UNREAD_RECORD && r?.jobId === id) keepOwn(shownRecord(r));
    });
  };
  const judge = async (rows, window, until, always) => {
    const asked = Array.isArray(rows) ? rows : [];
    const runs = Array.isArray(window?.runs) ? window.runs : [];
    const ids = new Set(asked.map((row) => row?.jobId));
    for (const r of runs) {
      noteCompleted(latest, r);
      if (ids.has(r?.jobId)) keepOwn(r);
    }
    const ownOf = (id) => own.get(id) ?? null;
    if (asked.length === 0) return new Map();
    // `truncated`: the mirror holds more than the window took, which is when there is something to look for.
    const reachable = Boolean(redis) && (window?.mirror === "ok" || window?.mirror === "truncated") && (always || performance.now() >= restUntil);
    const left = () => Math.max(1, Math.round(until - performance.now()));
    // The index reads its files a few at a time here; `records()` alone would read the whole folder in one go.
    // Taken once for the same reason: it may be due again after the reads below.
    await localIndex?.ready?.();
    const mine = localIndex?.records()?.records ?? [];
    await readOwn([...ids], mine, reachable, until, left);
    // This host's own runs past the window are in memory already.
    for (const r of mine) noteCompleted(latest, r);
    // `partial`: a side of the window was not read, so what it spans is not known to be whole.
    if (!reachable || window?.partial || !Number.isFinite(window?.at)) return judgeFailures(asked, ownOf, latest);
    const settled = window.at - SUPERSEDED_SETTLED_MS;
    // Every run newer than the last one of the window, and than the last one the mirror gave it, is in the window; those of that very instant
    // may have been cut. A mirror that gave none (every record of its newest runs had expired) is read from now.
    const oldest = runs.length === 0 || !Number.isFinite(window.mirrorFrom) ? window.at : Math.max(runAt(runs[runs.length - 1]), window.mirrorFrom);
    cover(oldest + 1, settled);
    const need = () => {
      const done = judgeFailures(asked, ownOf, latest);
      const open = asked.map((row) => failedWorkOf(row, ownOf)).filter((work) => work !== null && !done.has(work.id));
      return open.length === 0 ? null : Math.min(...open.map((work) => work.ended));
    };
    let at = oldest;
    let offset = 0;
    for (let pages = 0, floor = need(); pages < pagesMax && performance.now() < until && floor !== null && at > floor; floor = need()) {
      const over = covered.find((c) => c.from <= at && at <= c.to);
      if (over !== undefined) {
        at = over.from - 1;
        offset = 0;
        continue;
      }
      pages += 1;
      const got = await readMirroredPage(redis, { before: at + 1, offset, limit: page, timeoutMs: left() });
      if (got.degraded !== "ok") {
        restUntil = performance.now() + failedKeepMs;
        break;
      }
      for (const r of got.runs) noteCompleted(latest, shownRecord(r));
      if (got.fetched < page) {
        cover(0, Math.min(at, settled));
        break;
      }
      // The page's last instant may hold more runs than the page took: read on from it.
      if (got.frontier < at) {
        cover(got.frontier + 1, Math.min(at, settled));
        at = got.frontier;
        offset = 0;
      } else offset += got.fetched;
    }
    return judgeFailures(asked, ownOf, latest);
  };
  let turnOf = Promise.resolve();
  return {
    /** `always`: a person asks, for a retry that may cost money, so a read that failed a moment ago is tried again. */
    of(rows, window, { always = false } = {}) {
      const until = performance.now() + timeoutMs;
      const answer = turnOf.then(() => judge(rows, window, until, always)).finally(() => {
        while (latest.size > SUPERSEDED_WORKS_MAX) latest.delete(latest.keys().next().value);
      });
      turnOf = answer.catch(() => {});
      return answer;
    },
  };
}

// A waiting row can stay in the reader's cache. Its work key stays here for exactly that long, never in the
// snapshot, /api/state or the agent's copy. In particular no consumer gets the raw dedup id or the job's data.
const waitingWork = new WeakMap();
// Issue #1610: the waiting rows that are another job's copy, kept beside the row for the same reasons. A fork carries the trigger of the
// run it goes on from, and the worker gives it its project's size all the same (`LOCK_EXEMPT_FIELDS`).
const waitingCopies = new WeakSet();
/** A fork's semantic window (queue.mjs `semanticWindowIdOf`): the request it is, after its flow. */
const FORK_DEID_RE = /:fork:[0-9a-f]{32}(?::|$)/;

// A live job or another failure can stand in for an ordinary flow, never a command without a recorded name or
// a particular task, child, fork or replica. A scheduler id names the work directly, including a roadmap cadence.
function retryWorkKey(record, source = record) {
  if (typeof record?.jobId !== "string" || !RUN_ID_RE.test(record.jobId)) return null;
  if (cronRunOf(record.jobId) !== null) return workKeyOf(record);
  const target = parseSemanticItem(record.target);
  if (target === null || !WORK_FORGE_ITEM_RE.test(`${record.kind}:${target}`)) return null;
  if (typeof source?.flow !== "string" || !SKILL_NAME_RE.test(source.flow)) return null;
  if (source.replica != null || source.fork != null || source.newTask != null || source.parentJobId != null) return null;
  return workKeyOf({ kind: record.kind, target, flow: source.flow });
}

// Turning an automation off leaves existing jobs alone. Stop *suggesting* a paid retry while the switch is off,
// using the worker's own trigger match (a forge entry's position alone can name a different rule after an edit).
function retryOff(job, entries, projects) {
  const data = job?.data;
  const cron = cronRunOf(job?.id);
  if (cron !== null) {
    const entry = entries?.find((e) => e?.on?.type === "cron" && e.on.id === cron.id);
    return entry?.off === true && (!data || isCronTriggerOf(entry, data)) ? { retryAside: "off" } : null;
  }
  const main = mainRunOf(job?.id);
  if (main !== null) return entries?.find((e) => e?.on?.type === "after_merge" && e.on.id === main.id)?.off === true ? { retryAside: "off" } : null;
  if (!isForgeKind(data?.kind)) return null;
  const followUp = activeFollowUpOf(data.followUp) !== null;
  if (followUp && followUpsOptedOut(data, projects)) return { retryAside: "follow-up-off" };
  const index = data.trigger?.matched?.index;
  const entry = Number.isSafeInteger(index) && index >= 0 ? entries?.[index] : null;
  if (!entry || !isForgeTriggerOf(entries, entry, data)) return null;
  if (entry.off === true) return { retryAside: "off" };
  return followUp && ["off", "shadow"].includes(entry.run?.followUp?.mode) ? { retryAside: "follow-up-off" } : null;
}

// Presentation only. Recompute from the current snapshot so a failed replacement or a switch turned back on
// can ask again. A future scheduler slot lives in waiting.scheduled and must never quiet a failed run.
function markRetryAlternatives(rows, runs, underway, waiting) {
  // These reads are not atomic. A cached waiting row might itself have just failed.
  const failed = new Set(rows.map((r) => r.jobId));
  const running = new Set();
  for (const [id, key] of underway) if (!failed.has(id)) running.add(key);
  const queued = new Set();
  for (const row of Array.isArray(waiting) ? waiting : []) {
    if (failed.has(row.jobId)) continue;
    const key = waitingWork.get(row) ?? retryWorkKey(row);
    if (key !== null) queued.add(key);
  }
  const records = new Map();
  for (const r of Array.isArray(runs) ? runs : []) if (r?.jobId && !records.has(r.jobId)) records.set(r.jobId, r);
  const latest = new Map();
  for (const row of rows) {
    if (row.supersededBy || row.retryAside) continue;
    const record = records.get(row.jobId) ?? row;
    const key = retryWorkKey(record);
    if (key === null) continue;
    if (running.has(key)) row.retryAside = "running";
    else if (queued.has(key)) row.retryAside = "queued";
    else {
      const at = Number.isSafeInteger(row.endedAt) && row.endedAt > 0 ? row.endedAt : msOf(record.endedAt);
      if (at === null) continue;
      const previous = latest.get(key);
      if (previous && previous.at >= at) row.retryAside = "duplicate";
      else {
        if (previous) previous.row.retryAside = "duplicate";
        latest.set(key, { row, at });
      }
    }
  }
}

function newestReasonsOf(runs) {
  const out = new Map();
  for (const r of Array.isArray(runs) ? runs : []) {
    if (typeof r?.jobId !== "string" || out.has(r.jobId)) continue;
    out.set(r.jobId, recordReason(r));
  }
  return out;
}

/** A record's instant in millis, `endedAt` else `startedAt`, as the mirror scores it; -Infinity when it has neither. */
function runAt(r) {
  const t = Date.parse(r?.endedAt ?? r?.startedAt ?? "");
  return Number.isFinite(t) ? t : -Infinity;
}

/** Newest first; a stable order for equal instants (job id), so a page cut is the same cut on every read. */
function byRunAtDesc(a, b) {
  const d = runAt(b) - runAt(a);
  if (d !== 0 && !Number.isNaN(d)) return d > 0 ? 1 : -1;
  const ai = String(a?.jobId ?? "");
  const bi = String(b?.jobId ?? "");
  return ai < bi ? -1 : ai > bi ? 1 : 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// The overview's day (issue #737): three folds of the fleet reader's wide window, each pure over `{ runs, partial }`
// (newest first, as `mergeRuns` orders them) and an instant. `floor` says the window ended inside the span, so the fold
// is a floor rather than a whole; `partial` that a side of the window (this host's files or the mirror) was not read.
// ---------------------------------------------------------------------------------------------------------------------

const HOUR_MS = 60 * 60 * 1000;

/** A record's kind as a day row carries it: the record's token shape (`local`, `github`, ...), else null. */
const RUN_KIND_RE = /^[a-z][a-z0-9-]{0,31}$/;

/** The longest target a day row carries; a record's target is a repository and a number, or `local:<folder name>`. */
const RUN_TARGET_MAX = 512;

/** The record's three outcomes (INT-RUN-HISTORY-FILE-CONTRACT); anything else is null. */
const RUN_OUTCOMES = Object.freeze(["completed", "policy", "failed"]);

/** An ISO instant in millis, or null. */
function msOf(iso) {
  if (typeof iso !== "string") return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

/** The first instant of `ms`'s UTC day: the count windows' day (`COUNT_WINDOWS_UTC_TEXT`), so "today" is theirs. */
function utcDayStart(ms) {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

/** Whether the window ended inside the span starting at `sinceMs`: every one of WIDE_RUNS runs is inside it. */
function windowFloor(runs, sinceMs) {
  return runs.length >= WIDE_RUNS && runAt(runs[runs.length - 1]) >= sinceMs;
}

/**
 * One record as a day row: the fields the timeline draws, each re-checked by its rule (a mirrored record is another
 * host's text), times in millis. Null for a record with no usable job id, which no row could link to. `review` (issue #1884)
 * is there on a review alone, by `isReviewRun` and the skills in `flows`: that it is one, and never the skill's name.
 */
function dayRunOf(r, flows) {
  if (typeof r?.jobId !== "string" || !RUN_ID_RE.test(r.jobId)) return null;
  return {
    jobId: r.jobId,
    kind: typeof r.kind === "string" && RUN_KIND_RE.test(r.kind) ? r.kind : null,
    target: typeof r.target === "string" && r.target !== "" && r.target.length <= RUN_TARGET_MAX && !hasControls(r.target) ? r.target : null,
    project: typeof r.project === "string" && DEFER_PROJECT_RE.test(r.project) ? r.project : null,
    host: typeof r.host === "string" && DEFER_HOST_RE.test(r.host) ? r.host : null,
    outcome: RUN_OUTCOMES.includes(r.outcome) ? r.outcome : null,
    reason: recordReason(r),
    startedAt: msOf(r.startedAt),
    endedAt: msOf(r.endedAt),
    parentJobId: typeof r.parentJobId === "string" && RUN_ID_RE.test(r.parentJobId) ? r.parentJobId : null,
    ...(isReviewRun(r, flows) ? { review: true } : {}),
  };
}

/**
 * The last 24 hours' runs (issue #737), `{ runs, floor, partial }`: each record whose instant (`endedAt`, else
 * `startedAt`) is in the 24 hours up to `nowMs` (the day's failures' span), as `dayRunOf` rebuilds it, newest first. A
 * record dated after `nowMs` is not in the day.
 */
function runsDayOf(w, nowMs, flows) {
  const runs = [];
  for (const r of w.runs) {
    const at = runAt(r);
    if (!(at >= nowMs - DAY_MS && at <= nowMs)) continue;
    const row = dayRunOf(r, flows);
    if (row !== null) runs.push(row);
  }
  return { runs, floor: windowFloor(w.runs, nowMs - DAY_MS), partial: Boolean(w.partial) };
}

/**
 * Today's settled spend per UTC hour (issue #737), `{ hours, unpriced, floor, partial }`: `hours` is 24 entries, the
 * micro-dollars of the records that ENDED in that hour of today (`dollars.settledMicros`, what the worker settled the
 * run at), 0 for an hour that has passed with none, and null for an hour still to come. `unpriced` counts today's
 * ended runs whose record carries no settled amount (no dollar window applied to them, or a malformed one), so a
 * surface can say the hours are not the day's whole spend. The window's counters stay the spend of record; these are
 * the records' side, by hour.
 */
function spendByHourOf(w, nowMs) {
  const dayStart = utcDayStart(nowMs);
  const current = Math.floor((nowMs - dayStart) / HOUR_MS);
  const hours = Array.from({ length: 24 }, (_, i) => (i <= current ? 0 : null));
  let unpriced = 0;
  for (const r of w.runs) {
    const ended = msOf(r?.endedAt);
    if (ended === null || ended < dayStart || ended > nowMs) continue;
    // Issue #1606: the credit of a plan is on no bill.
    const micros = recordCreditMicros(r) !== null ? 0 : r.dollars !== null && typeof r.dollars === "object" ? r.dollars.settledMicros : undefined;
    if (Number.isSafeInteger(micros) && micros >= 0) hours[Math.floor((ended - dayStart) / HOUR_MS)] += micros;
    else unpriced += 1;
  }
  return { hours, unpriced, floor: windowFloor(w.runs, dayStart), partial: Boolean(w.partial) };
}

/** The most projects `runsWindow` counts one by one, the most runs first; the others are counted in `projectsMore`. */
export const RUNS_WINDOW_PROJECTS_MAX = 24;

/** The most values `runsWindow` lists for each of its closed lists, the most frequent kept. */
export const RUNS_WINDOW_VALUES_MAX = 50;

/** The record fields whose values `runsWindow` lists, each a runs filter field. */
const WINDOW_FIELDS = Object.freeze(["kind", "reason", "flow", "trigger", "host", "backend", "model"]);

/** A count per outcome key (words.mjs `OUTCOME_KEYS`), and `other` for an outcome this release does not know. */
const outcomeCounts = () => Object.fromEntries([...OUTCOME_KEYS, "other"].map((k) => [k, 0]));

/** Code-unit order, so two reads of one window list the same values in the same order whatever the host's locale. */
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * A trigger's values in reading order: the triggers-file positions by number ("row 2" before "row 10"), a position with
 * its identity (`<row>:<forge>:<type>`, issue #1073) by its number too, then the scheduler ids.
 */
function byTriggerValue(a, b) {
  const rowOf = (v) => /^(\d+)(?::|$)/.exec(v)?.[1];
  const an = rowOf(a);
  const bn = rowOf(b);
  if (an !== undefined && bn !== undefined) return Number(an) - Number(bn) || byText(a, b);
  return an !== undefined ? -1 : bn !== undefined ? 1 : byText(a, b);
}

/** A record's value of a listed field, as the runs filter matches it (`runMatches`), or null. */
function windowValueOf(field, r) {
  if (field === "backend") return runVenueOf(r);
  if (field === "trigger") return triggerFilterValueOf(r);
  if (field === "reason") return recordReason(r);
  const v = r?.[field];
  return typeof v === "string" && v !== "" ? v : null;
}

/**
 * One listed field's values: each that the runs filter takes as it is (`parseRunFilter`, so a select never offers a
 * value whose link the page would refuse, and another host's text never reaches one), the `RUNS_WINDOW_VALUES_MAX`
 * most frequent (then by value), shown in order.
 */
function windowValuesOf(field, counts) {
  const ok = [...counts].filter(([v]) => parseRunFilter({ [field]: v }).filter?.[field] === v);
  const kept = ok.sort((a, b) => b[1] - a[1] || byText(a[0], b[0])).slice(0, RUNS_WINDOW_VALUES_MAX).map(([v]) => v);
  return Object.freeze(kept.sort(field === "trigger" ? byTriggerValue : byText));
}

/**
 * The runs page's last 24 hours (issue #737), the fleet reader's `runsWindow`: over the records whose instant
 * (`endedAt`, else `startedAt`) is in the 24 hours up to `nowMs`, `refusalsIn`'s rule, as one pass:
 *   - `byOutcome`: a count per outcome key (`outcomeKey`, the word a row's badge says), `other` for the rest;
 *   - `byProject`: `[{ project, count, byOutcome, spentMicros, unpriced }]` by count, then by id (the records with no
 *     project id, `null`, last among equals), at most `RUNS_WINDOW_PROJECTS_MAX`, and `projectsMore` the projects past
 *     them, so a page that shows one project counts and sums that project's runs alone;
 *   - `byReason`: a count per reason token (`recordReason`; a reason that is no token is counted nowhere), every
 *     token, for counting; the Reason select offers `values.reason`, bounded like every other list;
 *   - `values`: the kind, reason, flow, trigger, host, venue and model values the runs carry (`windowValuesOf`; the
 *     reason as `recordReason` shows it, a token or none);
 *   - `spentMicros`: the dollars the worker settled them at (`dollars.settledMicros`), null when the sum is no safe
 *     whole number, and `unpriced`, the runs whose record carries no settled amount (`spendByHourOf`'s rule).
 * `floor` is the window's own (it ended inside the 24 hours), `partial` that a side of it was not read; either makes a
 * count a floor. `at` is `nowMs`, the instant the 24 hours end.
 */
function runsWindowOf(w, nowMs) {
  const byOutcome = outcomeCounts();
  const projects = new Map();
  const reasons = new Map();
  const seen = Object.fromEntries(WINDOW_FIELDS.map((f) => [f, new Map()]));
  let spentMicros = 0;
  let unpriced = 0;
  for (const r of w.runs) {
    const at = runAt(r);
    if (!(at >= nowMs - DAY_MS && at <= nowMs)) continue;
    const key = outcomeKey(r?.outcome, r?.reason) ?? "other";
    byOutcome[key] += 1;
    const project = typeof r?.project === "string" && PROJECT_ID_RE.test(r.project) ? r.project : null;
    const p = projects.get(project) ?? { project, count: 0, byOutcome: outcomeCounts(), spentMicros: 0, unpriced: 0 };
    p.count += 1;
    p.byOutcome[key] += 1;
    projects.set(project, p);
    const reason = recordReason(r);
    if (reason !== null) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    for (const field of WINDOW_FIELDS) {
      const v = windowValueOf(field, r);
      if (v !== null) seen[field].set(v, (seen[field].get(v) ?? 0) + 1);
    }
    const micros = recordCreditMicros(r) !== null ? 0 : r?.dollars !== null && typeof r?.dollars === "object" ? r.dollars.settledMicros : undefined;
    if (Number.isSafeInteger(micros) && micros >= 0) {
      spentMicros += micros;
      p.spentMicros += micros;
    } else {
      unpriced += 1;
      p.unpriced += 1;
    }
  }
  const safe = (n) => (Number.isSafeInteger(n) ? n : null);
  const ranked = [...projects.values()].sort((a, b) => b.count - a.count || (a.project === null ? 1 : b.project === null ? -1 : byText(a.project, b.project)));
  const kept = ranked.slice(0, RUNS_WINDOW_PROJECTS_MAX).map((p) => Object.freeze({ project: p.project, count: p.count, byOutcome: Object.freeze(p.byOutcome), spentMicros: safe(p.spentMicros), unpriced: p.unpriced }));
  return Object.freeze({
    at: nowMs,
    floor: windowFloor(w.runs, nowMs - DAY_MS),
    partial: Boolean(w.partial),
    byOutcome: Object.freeze(byOutcome),
    byProject: Object.freeze(kept),
    projectsMore: ranked.length - kept.length,
    byReason: Object.freeze(Object.fromEntries([...reasons].sort((a, b) => byText(a[0], b[0])))),
    values: Object.freeze(Object.fromEntries(WINDOW_FIELDS.map((f) => [f, windowValuesOf(f, seen[f])]))),
    spentMicros: safe(spentMicros),
    unpriced,
  });
}

/**
 * Today's soft-hold refusals (issue #737), `{ count, floor, partial }`: the records of this UTC day up to `nowMs` whose
 * reason is `soft-hold`, the budget band that refuses new starts below a count window's cap (budget.mjs). Today, not
 * the last 24 hours, because the band belongs to the count windows and they are UTC days.
 */
function softHoldTodayOf(w, nowMs) {
  const dayStart = utcDayStart(nowMs);
  let count = 0;
  for (const r of w.runs) {
    const at = runAt(r);
    if (at >= dayStart && at <= nowMs && r?.reason === "soft-hold") count += 1;
  }
  return { count, floor: windowFloor(w.runs, dayStart), partial: Boolean(w.partial) };
}

// ---------------------------------------------------------------------------------------------------------------------
// The waiting jobs (issue #737): every job in a fleet queue that has not started, and why it waits, read WITHOUT a
// job's data. `DES-WAITING-REASONS`.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The most jobs `readWaiting` reads from EACH of a queue's four lists (delayed, prioritized, wait, paused), so one queue
 * gives at most four times this; one more than this in any list marks the queue truncated.
 */
export const WAITING_PER_LIST_MAX = 200;

/**
 * The most queues one `readWaiting` reads (issue #737): the first this many it is given, the rest counted as
 * `queuesCut`. The fleet reader gives the registry's queues first, then the ones the keyspace discovery found, in name
 * order, so a live host's queue is never the one cut while the registry names at most this many. 64 is far past any
 * fleet this project runs, and bounds what a planted `bull:pi-jobs@<name>:meta` key per name can cost: five commands
 * and four lists of rows each.
 */
export const WAITING_QUEUES_MAX = 64;

/**
 * How far past its due instant a delayed job may sit before the reader calls it `due` ("Due since {due}; no worker has
 * taken it"), whatever its record says. A free worker takes a due job within about a second (BullMQ wakes it at the due
 * instant); the rest of the 10 s is the console's clock sitting a little off the worker's that set the due. Past it, no
 * worker has asked for a job since (every slot busy, or no worker draining the queue), and a record's reason has run
 * its course: its record outlives the due by only `DEFER_TTL_SLACK_MS`, so without this the job would read as that
 * reason and then as "no reason was recorded".
 */
// The grace is shared with CLI status through defer-reasons.mjs.

/**
 * How long the fleet reader keeps its keyspace discovery of the queues that exist (`discoverHostQueuesFn`, the planners'
 * and the kill switch's), for the waiting read: 60 s. The registry's queues are read every tick and a live host's queue
 * is in it at once, so the discovery only adds a queue the registry no longer names (a stopped host's, whose jobs still
 * wait), and those change when a host stops. A keyspace scan every second is the load the kill switch's note refuses.
 */
export const WAITING_DISCOVERY_TTL_MS = 60_000;

/**
 * How many job ids the fleet reader keeps as found absent by a request's by-id lookup (issue #737, `createFleetReader`'s
 * `lookUp`), for a live load's lookups to keep saying so: the console's per-run caches' bound, so a caller's made-up ids
 * push out only the oldest.
 */
export const LOOKUP_TOLD_MAX = 256;

/**
 * How long the fleet reader keeps one `readWaiting` for the same queues (`createFleetReader`'s `waiting`), whatever it
 * answered: already the floor a failed read is kept for (`FAILED_READ_KEEP_MS`, issue #1073), so it is not shortened.
 */
export const WAITING_TTL_MS = 5_000;

/** The BullMQ states of a job that has not started: the four lists `readWaiting` reads, in its order. */
export const WAITING_STATES = Object.freeze(["delayed", "waiting", "prioritized", "paused"]);

/**
 * The fields of a waiting job's own hash this reader asks for: the short scalars BullMQ's own `Job.fromJSON` reads
 * beside the data (`JOB_FIELD`, bullmq-internals.mjs): its kind (`name`), its dedup id (`deid`), its scheduler (`rjk`),
 * its attempts (`atm`, and the older `attemptsMade`), its stall count (`stc`) and its enqueue instant. Never `data`,
 * `opts`, `stacktrace` or `returnvalue`: a forge job's data holds the issue's title and body. In this order, because
 * `hydrateWaiting` reads the answer by position.
 */
const WAITING_JOB_FIELDS = Object.freeze([JOB_FIELD.name, JOB_FIELD.dedupId, JOB_FIELD.schedulerKey, JOB_FIELD.attempts, JOB_FIELD.attemptsOld, JOB_FIELD.stalls, JOB_FIELD.timestamp]);

/** A job's kind as its hash names it (the `name` BullMQ was given: `local`, `github`, ...), else null. */
const WAITING_KIND_RE = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * A cron trigger's run from a job id read off Valkey: `repeat:<id>:<millis>` (its scheduler) or `manual:<id>:<millis>`
 * (fired by hand), the id bounded as every reader of a scheduler key bounds it (`SCHEDULER_ID_MAX`), else null.
 */
const triggerRunOf = (jobId) => cronRunOf(jobId, { idMax: SCHEDULER_ID_MAX });

/** A recovery's job id (`recoveryJobId`: `<run id>.r<n>`). A hint for a row; the planner reads the data to know. */
const RECOVERY_JOB_ID_RE = /\.r[1-9][0-9]{0,5}$/;

/** The longest dedup id read for a project; the receiver's are `repo<sep>number:flow...`. */
const DEID_MAX = 1024;

/**
 * How far a delayed job's due instant may sit from its defer record's span before the record is read as stale. A
 * deferral moves the job to exactly the record's `until` (the worker's `deferTo` writes it, then hands BullMQ that very
 * instant; a past instant is clamped to the move, at most the write's bound after the record's `at`), and a retry's due
 * is BullMQ's own clock a little after the record's `until` (measured: up to about 2 s). A record outside that is from
 * an earlier episode, and the job now waits for a reason nobody recorded: it reads as "no reason was recorded", never
 * as the old reason. The record lives `DEFER_TTL_SLACK_MS` past its `until`, which is the window this closes.
 */
// recordMatchesDue in the shared leaf owns this rule for both readers.

/** A hold's label as the worker builds it (`waitLabel`): profile names and `after <instant>`, joined by ` + `. */
const WAIT_LABEL_RE = /^[A-Za-z0-9._:+ -]{1,512}$/;

/**
 * The command that asks whether a queue's meta `paused` field is there, `[cmd, key, field]`: `HEXISTS` where the client
 * has it, since presence is all BullMQ reads and the field's value, which anything with the URL can make ten megabytes,
 * would otherwise cross the wire on every read; `HGET` on a client without it (a hand-rolled fake), read by the same
 * presence rule (`isPausedFlag`).
 */
function pausedAsk(redis, q) {
  return [typeof redis?.hexists === "function" ? "hexists" : "hget", queueKeyOf(q, QUEUE_KEY.meta), META_FIELD.paused];
}

/**
 * What `pausedAsk`'s answer (`batched`'s `{ value }` or `{ error }`) says: `{ paused, error }`, `paused` true or false
 * where the flag was read, and null where the look failed, with `error` the code of Valkey's error reply for it or null
 * when it got no answer (issue #1036). A failed look read as "not paused", which is a statement nobody read.
 */
function pausedFlagOf(command, answer) {
  if (answer?.error !== undefined) return { paused: null, error: replyErrorCode(answer.error) };
  return { paused: isPausedFlag(command, answer?.value), error: null };
}

/**
 * Send `commands` (`[name, ...args]`) as ONE pipeline when the client has one, else the same commands direct, and answer
 * each as `{ value }` or `{ error }`: one bad key (a stray key of the wrong type) costs its own answer, never the read.
 * A pipeline that cannot be sent at all rejects, and the caller reads that as unreachable.
 */
async function batched(redis, commands) {
  if (commands.length === 0) return [];
  if (typeof redis?.pipeline === "function") {
    const p = redis.pipeline();
    for (const [cmd, ...args] of commands) p[cmd](...args);
    const got = await p.exec();
    return commands.map((_, i) => {
      const pair = Array.isArray(got) ? got[i] : null;
      if (!Array.isArray(pair)) return { error: new Error("no answer") };
      return pair[0] ? { error: pair[0] } : { value: pair[1] };
    });
  }
  return Promise.all(
    commands.map(([cmd, ...args]) =>
      Promise.resolve()
        .then(() => {
          if (typeof redis?.[cmd] !== "function") throw new Error(`the client has no ${cmd}`);
          return redis[cmd](...args);
        })
        .then(
          (value) => ({ value }),
          (error) => ({ error }),
        ),
    ),
  );
}

/**
 * The ids of a list read, `ZRANGE` (with or without scores) or `LRANGE`, with the scores when there are any: `{ ids,
 * refused }`, `refused` how many members are no run id (`RUN_ID_RE`). A refused member is no row, since an id outside the
 * charset is no name a page may print, but it is a job the read could not show, so it makes its queue's read a floor
 * (`truncated`), never a whole count that misses it: a cron trigger's run id is `repeat:<id>:<ms>`, past 200 for an id
 * over 179 characters, and anything with the Valkey's URL can push a member of its own.
 */
function idsOf(got, { withScores = false } = {}) {
  const raw = Array.isArray(got?.value) ? got.value : [];
  const out = [];
  if (withScores) {
    for (let i = 0; i + 1 < raw.length; i += 2) out.push({ jobId: raw[i], score: raw[i + 1] });
  } else {
    for (const id of raw) out.push({ jobId: id, score: null });
  }
  const ids = out.filter((e) => typeof e.jobId === "string" && RUN_ID_RE.test(e.jobId));
  return { ids, refused: out.length - ids.length };
}

/** A job's attempts as BullMQ reads them (`attemptsMade || atm || 0`): 0 when neither is written, null when malformed. */
function attemptsOf(attemptsMade, atm) {
  const raw = attemptsMade !== null && attemptsMade !== undefined && attemptsMade !== "" ? attemptsMade : atm;
  if (raw === null || raw === undefined || raw === "") return 0;
  return decimalOf(raw);
}

/**
 * Where a dated hold's date came from (issue #1126), from the worker's `source` and `dateLabel` fields: "label
 * pi:after:2026-12-01", "comment", "console" or "CLI", or null for a hold that is not dated or a pair no worker writes.
 * The hash lives in a Valkey anything with its URL writes, so the pair is held to the worker's own rule again here; the
 * console never reads a delayed job's data for it (that holds the item's title and body).
 */
function heldFromOf(h) {
  const source = typeof h?.source === "string" ? h.source : null;
  const label = typeof h?.dateLabel === "string" && h.dateLabel !== "" ? h.dateLabel : undefined;
  return source !== null && deferredSourceReadable(source, label) ? deferredStartSourceText({ source, label }) : null;
}

/** A hold as a waiting row carries it, from the worker's `wait:job:<id>` hash, or null when the hash holds no clock. */
function waitingHeldOf(h) {
  if (h === null || typeof h !== "object" || typeof h.since !== "string" || h.since === "") return null;
  return {
    since: instantOf(h.since),
    label: typeof h.label === "string" && WAIT_LABEL_RE.test(h.label) ? h.label : null,
    checks: decimalOf(h.checks) ?? 0,
    after: instantOf(h.after),
    answers: heldAnswersOf(h),
    from: heldFromOf(h),
  };
}

/** A project id from `projectOf`, re-checked by the projects id rule, or null. */
function projectIdOf(id) {
  return typeof id === "string" && DEFER_PROJECT_RE.test(id) ? id : null;
}

/**
 * The project a waiting job belongs to, `{ project, from }`, without its data: the worker's record when it named one,
 * else a forge job's repository read off its dedup id (`deid`'s `repo<sep>number:` prefix, the receiver's spelling)
 * through the worker's own `projectOf`, else a cron trigger's folder (the job id's `repeat:<id>:`/`manual:<id>:`)
 * through the triggers file, else none (the console says it is not known until the job starts).
 */
function waitingProjectOf({ record, kind, deid, jobId, projectList, triggerList }) {
  const own = kind === "local" ? parseLocalItem(itemOfFolderJob(jobId)) : null;
  if (own !== null) return { project: own.project, from: "task" };
  if (record?.project) return { project: record.project, from: "record" };
  if (projectList !== null && kind !== null && isForgeKind(kind) && typeof deid === "string" && deid.length <= DEID_MAX) {
    const item = semanticItemOfId(deid);
    const repo = item !== null ? repoOfTarget(item) : null;
    const id = repo !== null ? projectIdOf(projectOf({ kind, repo }, projectList)) : null;
    if (id !== null) return { project: id, from: "deid" };
  }
  const t = projectList !== null && triggerList !== null ? triggerRunOf(jobId) : null;
  if (t) {
    const trigger = triggerList.find((x) => x?.type === "cron" && x.id === t.id);
    const id = typeof trigger?.folder === "string" && trigger.folder !== "" ? projectIdOf(projectOf({ kind: "local", folder: trigger.folder }, projectList)) : null;
    if (id !== null) return { project: id, from: "trigger" };
  }
  return { project: null, from: null };
}

/**
 * The item a waiting forge job is on (`github:acme/web#12`, as `workItemOf` spells it), read off its dedup id like its
 * repository above, or null. Two kinds of forge job carry no such id. A recovery is read by the id of the run it goes on from
 * (`hydrateWaiting`); a late message's job follows a run of the item, whose record the looks then follow: the lanes find it by that.
 */
function waitingItemOf(kind, deid, jobId) {
  // Issue #1358: a run of a task pi-dispatch keeps itself has no window, and names its task in its id.
  if (kind === "local") return itemOfFolderJob(jobId);
  if (kind === null || !isForgeKind(kind) || typeof deid !== "string" || deid.length > DEID_MAX) return null;
  const named = semanticItemOfId(deid);
  const item = named === null ? null : `${kind}:${named}`.toLowerCase();
  return item !== null && WORK_ITEM_RE.test(item) ? item : null;
}

/**
 * Hydrate `entries` (`[{ q, jobId, state, score, queuePaused }]`, `queuePaused` null where the flag was not read) into waiting rows and scheduled entries, in two more
 * pipelined rounds: each job's short hash fields, its defer record (a delayed job's), its hold (`heldIds` members, or
 * every job when `heldIds` is null), then the scheduler's next instant for each job that names a scheduler. A job whose
 * hash is gone (it left between the reads) is no row. `nowMs` is the read's clock, against which a delayed job is `due`.
 */
async function hydrateWaiting(redis, entries, { heldIds, projectList, triggerList, nowMs }) {
  const cmds = [];
  for (const e of entries) {
    e.atJob = cmds.length;
    cmds.push(["hmget", jobKeyOf(e.q, e.jobId), ...WAITING_JOB_FIELDS]);
    e.atDefer = null;
    if (e.state === "delayed") {
      e.atDefer = cmds.length;
      cmds.push(["hmget", deferKey(e.jobId), ...DEFER_FIELDS]);
    }
    e.atHeld = null;
    if (heldIds === null || heldIds.has(e.jobId)) {
      e.atHeld = cmds.length;
      cmds.push(["hgetall", jobKey(e.jobId)]);
    }
    // Issue #1734: a recovery is queued with no window of its own, and may wait six hours for a machine that is away. The run it goes on from has
    // one, in the shared line or in that machine's: whose task it is, and that this work is in line already, is read off that.
    e.atBase = null;
    if (RECOVERY_JOB_ID_RE.test(e.jobId)) {
      e.atBase = cmds.length;
      const base = e.jobId.replace(RECOVERY_JOB_ID_RE, "");
      for (const q of [{ name: String(e.q?.name ?? "").replace(/@.*$/, "") }, e.q]) cmds.push(["hget", jobKeyOf(q, base), JOB_FIELD.dedupId]);
    }
  }
  const got = await batched(redis, cmds);
  // The scheduler's next instant, once per queue and scheduler.
  const nextCmds = [];
  const nextAt = new Map();
  for (const e of entries) {
    const fields = Array.isArray(got[e.atJob]?.value) ? got[e.atJob].value : [];
    e.fields = fields;
    const rjk = typeof fields[2] === "string" && SCHEDULER_ID_RE.test(fields[2]) ? fields[2] : null;
    e.rjk = rjk;
    if (rjk === null) continue;
    const key = `${e.q?.name}\u0000${rjk}`;
    if (!nextAt.has(key)) {
      nextAt.set(key, nextCmds.length);
      nextCmds.push(["zscore", queueKeyOf(e.q, QUEUE_KEY.repeat), rjk]);
    }
    e.atNext = key;
  }
  const nexts = await batched(redis, nextCmds);
  const rows = [];
  const scheduled = [];
  for (const e of entries) {
    const [name, ownDeid, , atm, attemptsMade, stc, timestamp] = e.fields;
    if (e.fields.length === 0 || e.fields.every((v) => v === null || v === undefined)) continue;
    const deid = ownDeid ?? (e.atBase === null ? null : got[e.atBase]?.value ?? got[e.atBase + 1]?.value ?? null);
    const nextRaw = e.rjk !== null ? (nexts[nextAt.get(e.atNext)]?.value ?? null) : null;
    const schedulerNext = e.rjk !== null && isSchedulerNext(e.jobId, e.rjk, nextRaw);
    const dueAt = e.state === "delayed" && e.score !== null && e.score !== undefined && e.score !== "" ? dueOfScore(e.score) : null;
    // Past its due by more than the grace, and no worker has taken it: `due`, whatever its record says. A scheduler's
    // next run that is overdue is in line too (its fire time came), as one in the wait list is.
    const overdue = dueAt !== null && Number.isSafeInteger(nowMs) && dueAt < nowMs - WAITING_DUE_GRACE_MS;
    if (e.state === "delayed" && schedulerNext && !overdue) {
      scheduled.push({ jobId: e.jobId, queue: e.q?.name ?? "-", schedulerId: e.rjk, dueAt });
      continue;
    }
    const parsed = e.atDefer !== null ? parseDefer(Array.isArray(got[e.atDefer]?.value) ? got[e.atDefer].value : null) : null;
    // A `why` outside the reason charset is no reason at all (`parseDefer`), so its hash is no record either: a held job
    // with one still waits on its check.
    const recorded = parsed?.why === null ? null : parsed;
    const record = recordMatchesDue(recorded, dueAt) ? recorded : null;
    const held = e.atHeld !== null ? waitingHeldOf(got[e.atHeld]?.value ?? null) : null;
    const kind = typeof name === "string" && WAITING_KIND_RE.test(name) ? name : null;
    let bucket;
    if (overdue) bucket = "due";
    else if (e.state === "delayed") bucket = record !== null ? record.bucket : held !== null ? "check" : "none";
    // A paused queue keeps its prioritized jobs in their set (BullMQ's pause renames only the wait list), so a job there
    // waits on the pause, not on a slot. Where the queue's flag was not read (`queuePaused` null, issue #1036) the two
    // cannot be told apart: `unknown`, marked below, never a slot nobody saw free.
    else if (e.state === "paused" || e.queuePaused === true) bucket = "paused";
    else if (e.queuePaused === null) bucket = "unknown";
    else bucket = "slot";
    const { project, from } = waitingProjectOf({ record, kind, deid, jobId: e.jobId, projectList, triggerList });
    // The scheduler's run of slot `<millis>` became eligible AT that slot; its hash's timestamp is when the run before it
    // minted it, one period earlier (queued-at.integration.test.mjs pins the same for the record's `queuedAt`).
    let queuedAt = instantOf(timestamp);
    // Its scheduler's runs only: a hand-fired `manual:` run's time is the minute it was queued, never a slot.
    const t = triggerRunOf(e.jobId);
    if (t && t.kind === SCHEDULER_JOB_PREFIX && t.id === e.rjk) {
      const slot = instantOf(t.ms);
      if (slot !== null && (queuedAt === null || slot > queuedAt)) queuedAt = slot;
    }
    rows.push({
      jobId: e.jobId,
      queue: e.q?.name ?? "-",
      state: e.state,
      bucket,
      why: record?.why ?? null,
      known: record?.known === true,
      dueAt,
      queuedAt,
      recordedAt: record?.at ?? null,
      untilAt: record?.until ?? null,
      resetAt: record?.resetAt ?? null,
      // Issue #1298: what blocks it, where the record names it (`DEFER_BLOCKER_FIELDS`): only the fields it holds.
      ...Object.fromEntries(DEFER_BLOCKER_FIELDS.flatMap((field) => (record?.[field] === undefined ? [] : [[field, record[field]]]))),
      project,
      projectFrom: from,
      host: record?.host ?? null,
      holder: record?.holder ?? null,
      endpoint: record?.endpoint ?? null,
      budgetWhy: record?.budgetWhy ?? null,
      trigger: record?.trigger ?? null,
      attempt: record?.attempt ?? null,
      attempts: record?.attempts ?? null,
      attemptsMade: attemptsOf(attemptsMade, atm),
      stalled: stc === null || stc === undefined || stc === "" ? 0 : decimalOf(stc),
      kind,
      // Issue #1357: the issue or pull request it waits on, as its work record names it, off the same dedup id.
      item: waitingItemOf(kind, deid, e.jobId),
      recovery: RECOVERY_JOB_ID_RE.test(e.jobId),
      schedulerNext,
      held,
      // Only on a row whose bucket rests on a paused flag that was not read (`readWaiting`'s `pausedUnread`).
      ...(bucket === "unknown" && e.queuePaused === null && e.state !== "delayed" ? { pausedUnknown: true } : {}),
    });
    if (e.jobId.startsWith("chain-") || (typeof deid === "string" && FORK_DEID_RE.test(deid))) waitingCopies.add(rows.at(-1));
    // The short hash fields already read include the semantic window. Only its plain flow slot is unambiguous. A
    // command, fork, replica, dated or close slot carries another part and cannot stand in for the ordinary flow.
    if (isForgeKind(kind) && typeof deid === "string" && deid.length <= DEID_MAX) {
      const target = semanticItemOfId(deid);
      if (target !== null) {
        const key = retryWorkKey({ jobId: e.jobId, kind, target, flow: deid.slice(target.length + 1) });
        if (key !== null) waitingWork.set(rows.at(-1), key);
      }
    }
  }
  return { rows, scheduled };
}

/**
 * The size a job in line asks for (issue #1610): `{ size }`, or `{ size, sizeUnsure: true }`. What its worker recorded as it waited for
 * room is its size (`host-budget`, `size-never-fits`). Else its trigger's own over its project's, where the row says which trigger it
 * is: a schedule's by its id, another by the row its wait recorded, as long as an entry of that kind stands there. A job with neither
 * is shown at its project's size, as a fork or a chained job is, and for the first `sizeUnsure` says that a trigger which may have queued it sets its own: a job's data is never
 * read here, so which one it was is not known. `entries` are the triggers file's own, raw.
 */
export function waitingSizeOf(row, { entries, projects, limits = [], env = {} }) {
  if (["host-budget", "size-never-fits"].includes(row.why) && Number.isSafeInteger(row.memMiB) && Number.isSafeInteger(row.cpuCenti)) return { size: { memMiB: row.memMiB, cpuCenti: row.cpuCenti } };
  if (waitingCopies.has(row)) return { size: resolveJobSize({ project: row.project, limits, env }) };
  const list = Array.isArray(entries) ? entries : [];
  const cron = triggerRunOf(row.jobId);
  const at = Number.isSafeInteger(row.trigger) && list[row.trigger]?.run?.kind === row.kind && list[row.trigger]?.on?.type !== "watch" ? list[row.trigger] : undefined;
  const main = cron ? null : mainRunOf(row.jobId);
  const entry = cron ? list.find((e) => e?.on?.type === "cron" && e.on.id === cron.id) : main ? list.find((e) => e?.on?.type === "after_merge" && e.on.id === main.id) : at;
  const size = resolveJobSize({ project: row.project, limits, env, trigger: entry === undefined ? null : triggerSizeShown(entry.run) });
  const mayBeAnother = !cron && entry === undefined && sizedTriggers(list, Array.isArray(projects) ? projects : []).some((t) => t.entry.run?.kind === row.kind && (row.project === null || t.projects.length === 0 || t.projects.includes(row.project)));
  return mayBeAnother ? { size, sizeUnsure: true } : { size };
}

/** Oldest first by `queuedAt` (an unknown one last), then queue and id, so two reads of one queue order alike. */
function byQueuedAt(a, b) {
  const qa = a.queuedAt ?? Infinity;
  const qb = b.queuedAt ?? Infinity;
  if (qa !== qb) return qa < qb ? -1 : 1;
  if (a.queue !== b.queue) return a.queue < b.queue ? -1 : 1;
  return a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0;
}

/** The projects list from what a caller passes: the list, or `readProjects`' `{ projects }`; null for anything else. */
function projectListOf(projects) {
  if (Array.isArray(projects)) return projects;
  return Array.isArray(projects?.projects) ? projects.projects : null;
}

/** The triggers list from what a caller passes: the list, or the triggers view `{ triggers }`; null otherwise. */
function triggerListOf(triggers) {
  if (Array.isArray(triggers)) return triggers;
  return Array.isArray(triggers?.triggers) ? triggers.triggers : null;
}

/**
 * The jobs of `queues` that have not started, and why each waits (issue #737, `DES-WAITING-REASONS`). Never throws:
 * `{ unreachable: true }` when Valkey could not be read within `timeoutMs` (a boolean: whatever the client said, which
 * can name a host, stays in this process). Otherwise:
 *
 *   { at, rows, scheduled, byBucket, byQueue, truncated, queuesCut }
 *
 * `rows` are the jobs in line, oldest `queuedAt` first, each `{ jobId, queue, state, bucket, why, known, dueAt,
 * queuedAt, recordedAt, untilAt, project, projectFrom, host, holder, endpoint, budgetWhy, trigger, attempt, attempts,
 * attemptsMade, stalled, kind, item, recovery, schedulerNext, held }`, and the blocker fields the record names
 * (`DEFER_BLOCKER_FIELDS`, issue #1298: `scope`, `limit`, `window`, `connection`, `streak`, `dispatcher`), each only where
 * it holds one; `scheduled` the delayed runs that are a cron trigger's
 * next fire (`{ jobId, queue, schedulerId, dueAt }`), which are not in line; `byBucket` the rows per `DEFER_BUCKETS`
 * bucket; `byQueue` per queue read `{ queue, inLine, scheduled, truncated }`; `queuesCut` how many of `queues` were not
 * read, past the first `WAITING_QUEUES_MAX`; `truncated` whether the rows are a floor (a queue truncated, or a queue
 * cut). A queue is truncated when a list holds more than the read takes, or a member the read refuses as no run id.
 *
 * `pausedUnread` (issue #1036), present only when not empty: the queues whose paused flag this read asked for and did
 * not read, `[{ queue, error }]`, `error` the code of Valkey's error reply (`replyErrorCode`) or null for a look that
 * got no answer; each of them also carries `pausedUnread: true` in `byQueue`. The flag decides whether a job in the
 * wait list or the prioritized set waits for a free slot or on a pause, and this read is the only one that looks at
 * it for a queue the registry does not name (a stopped host's, found by the keyspace scan): an error reply there read
 * as "not paused", so such a job was listed as waiting for a slot and nothing said otherwise. Such a row is KEPT, since
 * the job is there and waits, in the bucket `unknown` with `pausedUnknown: true`: neither `slot` nor `paused`, which
 * this read cannot tell apart for it. A job in that queue's paused list is `paused` as before (the list itself says
 * so), and a delayed one keeps its record's bucket.
 *
 * `listsUnread` (issue #1036), present only when not empty: the queues ONE OF WHOSE FOUR LISTS this read asked for and
 * did not read (the delayed set, the prioritized set, the wait list, the paused list), `[{ queue, error }]`, `error`
 * the code of Valkey's error reply for the first of them answered with one (`replyErrorCode`), or null where none
 * got an answer; each of them also carries `listsUnread: true` in `byQueue`, and is `truncated`, so the read's own
 * `truncated` is true and its rows are a floor. A list Valkey answered with an error (a `bull:<queue>:wait` key of
 * another type) read as an EMPTY list: the jobs in it were in no row and no count, and nothing said so, so a page drew
 * "nothing is waiting" over a job that waits. The jobs of that queue's other lists are still rows. A reader that takes
 * the rows for every job that waits (the trigger skew, `dispatch_waiting`'s `complete`) reads `truncated`, as for any
 * other floor; one that has to say WHY reads this mark.
 *
 * WHY A JOB WAITS is the worker's own record of it (`defer:job:<id>`, written as it defers: `INT-DEFER-REASON-KEY`),
 * never a guess from the job:
 *   - a delayed job whose due instant is more than `WAITING_DUE_GRACE_MS` before the read is `due` ("Due since {due};
 *     no worker has taken it"), whatever its record says, its scheduler's next run included;
 *   - a delayed job that is its scheduler's current next run (`isSchedulerNext`: BullMQ's own test) is scheduled, not in
 *     line. A `repeat:` job a gate deferred after its scheduler minted the next one is a real run, and it IS in line;
 *   - a delayed job with a record: the record's bucket (`parseDefer`'s, so a reason this console has no words for is
 *     its own bucket, `unknown`, never `none`); one held on `run.waitFor` with none: `check`; neither: `none`,
 *     "no reason was recorded" (a worker older than the record, a raw rejection the queue retried, an `opts.delay`). A
 *     record whose span disagrees with the job's due instant (`DEFER_STALE_MS`) is an earlier episode's, and is none;
 *     one whose `why` fails the reason charset is no record at all;
 *   - a job in the wait list or the prioritized set waits for a free slot, unless its queue is paused; one in the
 *     paused list waits on the pause.
 * The due instant is the delayed set's score (`dueOfScore`), BullMQ's own; the record's `until` beside it is the
 * deferring worker's clock.
 *
 * WHAT IT READS, and what it never does. Per queue, in ONE pipeline: the delayed set's first `perList + 1` ids with
 * their scores (the soonest due), the prioritized set's first (the next to run), the wait and paused lists' LAST
 * `perList + 1` (BullMQ pushes on the left and takes from the right, so the right end is the oldest), and whether the
 * queue's paused flag is there (`HEXISTS`, `pausedAsk`); beside them `wait:held`. Then per job: `WAITING_JOB_FIELDS`
 * of its hash (`HMGET`), a delayed job's defer record (`HMGET` of `DEFER_FIELDS`) and a held job's `wait:job` hash.
 * Then `ZSCORE` of each named scheduler. Never a job's `data`, `opts`, `stacktrace` or `returnvalue`, never
 * `getJob`/`getJobs` (each hydrates the data), never a keyspace walk, and no write of any kind: a stale `wait:held`
 * member is skipped, not pruned. One read past
 * `perList` in any of the four lists marks the queue truncated, and so does a member of one that is no run id (`idsOf`);
 * its rows are then a floor. `perList` (at most
 * `WAITING_PER_LIST_MAX`, which a larger one is cut to) bounds each list, so one queue gives at most four times it, and
 * `WAITING_QUEUES_MAX` bounds the queues, the first of `queues` in the caller's order: a SCAN finds any meta key a
 * writer plants, so the queue count is a Valkey's to grow, and each costs five commands and four lists of rows.
 *
 * Every value is re-checked on the way out (the record by `parseDefer`, the hash fields here), because these keys live
 * in a Valkey anything with its URL can write. The project is the record's, else read off the dedup id or the cron
 * trigger's folder (`waitingProjectOf`) when `projects` (and `triggers`) are given.
 */
/**
 * Issue #1394: the named locks (`INT-NAMED-LOCK-KEYS`) as the console's Locks page draws them, for every lock the triggers
 * file at `triggersPath` names: `{ locks: [{ name, triggers, holder, holderOdd, claimUnread, claimLeftMs, waiting, line }], unread,
 * unreachable }`.
 *   - `triggers`: `[{ index, type }]`, the entries naming it, from the file through the loaders' own parse;
 *   - `holder`: the claim's `{ host, jobId }`, or null for a free lock; `holderOdd` a claim whose value no worker writes;
 *   - `claimUnread`, true and only there: Valkey answered the claim with an error (a key of another type), so who holds it is not
 *     known. Never a free lock: a worker that meets that answer lets no job take it either;
 *   - `claimLeftMs`: the claim's time left; `waiting`: how many are in its line, null where that was not read; `line`: its first `LOCK_LINE_SHOWN`, oldest
 *     first, `{ jobId, madeAt, since }` (`since` when it first met the lock, where its facts say);
 *   - `unread`: the triggers file could not be read or does not load, so which locks exist is not known;
 *   - `unreachable`: Valkey did not answer within the bound, so who holds them is not known.
 * Reads only; every value is judged, since anything with the Valkey's URL can write these keys.
 */
export const LOCK_LINE_SHOWN = 20;
/** How long the Locks page's read may take, its own bound (a page hands it what is left of its deadline when less). */
export const LOCKS_READ_MS = FLEET_READ_TIMEOUT_MS;
/** How long the Network page waits for what was refused and for the machines (`refusedHosts`). */
export const REFUSED_READ_MS = FLEET_READ_TIMEOUT_MS;
export async function readLocks(redis, { triggersPath, fs = nodeFs, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
  const declared = declaredLocks({ triggersPath, fs });
  if (declared === null) return { locks: [], unread: true, unreachable: false };
  const names = [...declared.keys()].sort();
  if (names.length === 0) return { locks: [], unread: false, unreachable: false };
  const cmds = names.flatMap((name) => [["get", lockClaimKey(name)], ["pttl", lockClaimKey(name)], ["zcard", lockQueueKey(name)], ["zrange", lockQueueKey(name), "0", String(LOCK_LINE_SHOWN - 1), "WITHSCORES"], ["hgetall", lockFactsKey(name)]]);
  let replies = null;
  try {
    replies = await withTimeout(redis.pipeline(cmds).exec(), timeoutMs, null);
  } catch {
    replies = null;
  }
  if (!Array.isArray(replies)) {
    return { locks: names.map((name) => ({ name, triggers: declared.get(name), holder: null, holderOdd: false, claimLeftMs: null, waiting: null, line: [] })), unread: false, unreachable: true };
  }
  const reply = (i) => (Array.isArray(replies?.[i]) && !replies[i][0] ? replies[i][1] : null);
  const locks = names.map((name, n) => {
    const [claim, pttl, count, range, facts] = [0, 1, 2, 3, 4].map((k) => reply(n * 5 + k));
    const holder = holderOf(claim);
    // An answer that is an error, or none: a free lock's claim is answered with null.
    const claimUnread = !Array.isArray(replies[n * 5]) || Boolean(replies[n * 5][0]);
    const line = [];
    const list = Array.isArray(range) ? range : [];
    for (let i = 0; i + 1 < list.length; i += 2) {
      const jobId = typeof list[i] === "string" && LOCK_HOLDER_JOB_RE.test(list[i]) ? list[i] : null;
      const madeAt = Number(list[i + 1]);
      if (jobId === null) continue;
      const fact = facts && typeof facts === "object" && typeof facts[jobId] === "string" ? /^(\d{1,16}):\d{1,16}$/.exec(facts[jobId]) : null;
      line.push({ jobId, madeAt: Number.isSafeInteger(madeAt) && madeAt >= 0 ? madeAt : null, since: fact ? Number(fact[1]) : null });
    }
    const left = Number(pttl);
    return { name, triggers: declared.get(name), holder, holderOdd: typeof claim === "string" && holder === null, ...(claimUnread ? { claimUnread: true } : {}), claimLeftMs: Number.isSafeInteger(left) && left >= 0 ? left : null, waiting: count !== null && Number.isSafeInteger(Number(count)) ? Number(count) : null, line };
  });
  return { locks, unread: false, unreachable: false };
}

export async function readWaiting(redis, { queues, now = () => Date.now(), perList = WAITING_PER_LIST_MAX, timeoutMs = FLEET_READ_TIMEOUT_MS, projects = null, triggers = null } = {}) {
  const bound = Number.isSafeInteger(perList) && perList >= 1 && perList <= WAITING_PER_LIST_MAX ? perList : WAITING_PER_LIST_MAX;
  const named = Array.isArray(queues) ? queues.filter((q) => typeof q?.name === "string" && q.name !== "") : [];
  const list = named.slice(0, WAITING_QUEUES_MAX);
  const queuesCut = named.length - list.length;
  const projectList = projectListOf(projects);
  const triggerList = triggerListOf(triggers);
  const read = async () => {
    const at = now();
    const cmds = [];
    for (const q of list) {
      cmds.push(["zrange", queueKeyOf(q, QUEUE_KEY.delayed), 0, bound, "WITHSCORES"]);
      cmds.push(["zrange", queueKeyOf(q, QUEUE_KEY.prioritized), 0, bound]);
      cmds.push(["lrange", queueKeyOf(q, QUEUE_KEY.wait), -(bound + 1), -1]);
      cmds.push(["lrange", queueKeyOf(q, QUEUE_KEY.paused), -(bound + 1), -1]);
      cmds.push(pausedAsk(redis, q));
    }
    cmds.push(["smembers", HELD_SET]);
    const got = await batched(redis, cmds);
    const heldRaw = got[cmds.length - 1]?.value;
    const heldIds = new Set(Array.isArray(heldRaw) ? heldRaw.filter((id) => typeof id === "string") : []);
    const entries = [];
    const perQueueInfo = [];
    const pausedUnread = [];
    const listsUnread = [];
    list.forEach((q, qi) => {
      const base = qi * 5;
      const lists = [idsOf(got[base], { withScores: true }), idsOf(got[base + 1]), idsOf(got[base + 2]), idsOf(got[base + 3])];
      // A list that was not read (issue #1036) is no empty list: the queue is named, with the first error reply's
      // code, and its rows are a floor.
      const failed = [got[base], got[base + 1], got[base + 2], got[base + 3]].filter((answer) => answer?.error !== undefined);
      if (failed.length > 0) listsUnread.push({ queue: q.name, error: failed.map((answer) => replyErrorCode(answer.error)).find((code) => code !== null) ?? null });
      const [delayed, prioritized, wait, paused] = lists.map((l) => l.ids);
      // The flag, or null where the look at it failed (issue #1036): an error reply, kept by its code, or no answer.
      const flag = pausedFlagOf(cmds[base + 4][0], got[base + 4]);
      const queuePaused = flag.paused;
      if (queuePaused === null) pausedUnread.push({ queue: q.name, error: flag.error });
      // A member that is no run id is a job this read cannot show (`idsOf`): the queue's rows are then a floor.
      let truncated = lists.some((l) => l.refused > 0) || failed.length > 0;
      // The delayed and prioritized sets are read from their head (soonest due, next to run): the extra is the last.
      // The lists from their tail (oldest): the extra is the first.
      const cut = (items, fromHead) => {
        if (items.length <= bound) return items;
        truncated = true;
        return fromHead ? items.slice(0, bound) : items.slice(items.length - bound);
      };
      const seen = new Set();
      const add = (items, state) => {
        for (const { jobId, score } of items) {
          if (seen.has(jobId)) continue; // a job moving between two lists while they were read is one job
          seen.add(jobId);
          entries.push({ q, jobId, state, score, queuePaused });
        }
      };
      add(cut(delayed, true), "delayed");
      add(cut(prioritized, true), "prioritized");
      add(cut(wait, false), "waiting");
      add(cut(paused, false), "paused");
      perQueueInfo.push({ queue: q.name, truncated, pausedUnread: queuePaused === null, listsUnread: failed.length > 0 });
    });
    const { rows, scheduled } = await hydrateWaiting(redis, entries, { heldIds, projectList, triggerList, nowMs: at });
    rows.sort(byQueuedAt);
    scheduled.sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity) || (a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0));
    const byBucket = Object.fromEntries(DEFER_BUCKETS.map((b) => [b, 0]));
    for (const r of rows) byBucket[r.bucket] += 1;
    const byQueue = perQueueInfo.map(({ queue, truncated, pausedUnread: unread, listsUnread: unlisted }) => ({
      queue,
      inLine: rows.filter((r) => r.queue === queue).length,
      scheduled: scheduled.filter((s) => s.queue === queue).length,
      truncated,
      ...(unread ? { pausedUnread: true } : {}),
      ...(unlisted ? { listsUnread: true } : {}),
    }));
    return { at, rows, scheduled, byBucket, byQueue, truncated: queuesCut > 0 || byQueue.some((q) => q.truncated), queuesCut, ...(pausedUnread.length > 0 ? { pausedUnread } : {}), ...(listsUnread.length > 0 ? { listsUnread } : {}) };
  };
  try {
    return await withTimeout(read(), timeoutMs, { unreachable: true });
  } catch {
    return { unreachable: true };
  }
}

/**
 * The machine whose own queue `queue` is, where the registry no longer names it, or null (issue #1361): a job there is for
 * that machine alone, so nothing takes it, whatever it last waited on. Null for the shared queue, and over a registry that
 * was not read whole (`degraded`), which says of no machine that it is gone.
 */
export function goneHostOf(queue, { hosts = null, degraded = null } = {}) {
  if (degraded || !Array.isArray(hosts) || typeof queue !== "string" || !queue.startsWith(hostQueueName(""))) return null;
  const name = queue.slice(hostQueueName("").length);
  return WORKER_NAME_RE.test(name) && !hosts.some((h) => h?.name === name) ? name : null;
}

/** The waiting read with `goneHost`, a name, on each row and queue whose machine is gone; the read itself where none is. */
export function withGoneHosts(got, registry) {
  if (!Array.isArray(got?.byQueue)) return got;
  const gone = new Map(got.byQueue.map((q) => [q.queue, goneHostOf(q.queue, registry)]).filter(([, name]) => name !== null));
  if (gone.size === 0) return got;
  const mark = (row) => {
    if (!gone.has(row.queue)) return row;
    const marked = { ...row, goneHost: gone.get(row.queue) };
    // What is kept beside a row, and never in it, goes with its copy: work that waits for a machine that is gone is in line all the same.
    if (waitingWork.has(row)) waitingWork.set(marked, waitingWork.get(row));
    if (waitingCopies.has(row)) waitingCopies.add(marked);
    return marked;
  };
  return { ...got, rows: got.rows.map(mark), byQueue: got.byQueue.map(mark) };
}

/**
 * ONE job's waiting row (issue #737), `readWaiting`'s row for it, for the cancel-queued planner: `{ row }`, `{ scheduled }`
 * (it is its scheduler's next run), `{ gone: true }` (its hash is gone) or `{ unreachable: true }`. `q` is the queue that
 * holds it and `state` the state the caller read; `now` the clock it is `due` against. The same reads per job as
 * `readWaiting` (its delayed score, its queue's paused flag, its short hash fields, its record and its hold), never its
 * data. Its hold is read whatever `wait:held` says, since one key costs one read here. Never throws. Unreachable too
 * when a delayed job's score was answered with an error or not at all (issue #1036). `registry` is the caller's own read of the
 * machines, `{ hosts, degraded }`, off which the row says that its machine is gone (`goneHostOf`).
 */
export async function readWaitingRow(redis, { q, jobId, state, now = () => Date.now(), timeoutMs = FLEET_READ_TIMEOUT_MS, projects = null, triggers = null, registry = {} } = {}) {
  if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId) || !WAITING_STATES.includes(state)) return { gone: true };
  const read = async () => {
    const ask = pausedAsk(redis, q);
    const [meta, score] = await batched(redis, [ask, ...(state === "delayed" ? [["zscore", queueKeyOf(q, QUEUE_KEY.delayed), jobId]] : [])]);
    // A delayed job's due instant that was not read (issue #1036: the delayed set answered with an error) is no job
    // without one: when it is due, and whether it is its scheduler's next run, rest on it, so the row is not read.
    if (score?.error !== undefined) return { unreachable: true };
    const entry = { q, jobId, state, score: score?.value ?? null, queuePaused: pausedFlagOf(ask[0], meta).paused };
    const { rows, scheduled } = await hydrateWaiting(redis, [entry], { heldIds: null, projectList: projectListOf(projects), triggerList: triggerListOf(triggers), nowMs: now() });
    if (scheduled.length > 0) return { scheduled: scheduled[0] };
    const goneHost = goneHostOf(q?.name, registry);
    return rows.length > 0 ? { row: goneHost === null ? rows[0] : { ...rows[0], goneHost } } : { gone: true };
  };
  try {
    return await withTimeout(read(), timeoutMs, { unreachable: true });
  } catch {
    return { unreachable: true };
  }
}

/**
 * This host's run records, newest first, read at most once per `ttlMs` (issue #641; the dollar records' 15 s rhythm).
 * `records()` returns `{ records, capped }` or `{ unreachable }` (an unreadable directory, never a throw; a missing one
 * is an empty history). At most `max` records are kept, the mirror's own cap (`RUNS_INDEX_MAX` by default; the fleet
 * reader passes the deployment's PI_RUN_MIRROR_MAX_RUNS), so the index costs what the fleet view already does; `capped`
 * says older ones exist on disk that no page reaches.
 *
 * `ready()` (issue #1328) makes the same read ahead of `records()` in slices, shared by everyone who asks while it runs, so
 * thousands of files do not hold the console. A caller that cannot wait asks `records()` alone and reads at once.
 */
export function makeLocalRunIndex({ logsDir, fs = nodeFs, now = () => Date.now(), ttlMs = DOLLAR_RECORDS_TTL_MS, max = RUNS_INDEX_MAX } = {}) {
  let cache = null;
  let reading = null;
  const fresh = (at) => cache !== null && at >= cache.at && at - cache.at < ttlMs;
  function* walk() {
    let names;
    try {
      names = fs.readdirSync(logsDir);
    } catch (err) {
      return err?.code === "ENOENT" ? { records: [], capped: false } : { unreachable: `logs dir unreadable (${err?.code ?? "read-error"})` };
    }
    const records = [];
    for (const name of names) {
      yield;
      if (!name.endsWith(".json")) continue;
      const record = readJsonFile(join(logsDir, name), fs);
      if (record && typeof record === "object" && !Array.isArray(record)) records.push(shownRecord(record));
    }
    yield;
    records.sort(byRunAtDesc);
    return { records: records.slice(0, max), capped: records.length > max };
  }
  return {
    records() {
      const at = now();
      if (!fresh(at)) cache = { at, value: whole(walk()) };
      return cache.value;
    },
    async ready() {
      const at = now();
      if (fresh(at)) return;
      reading ??= inSlices(walk()).then((value) => { if (cache === null || cache.at < at || !fresh(at)) cache = { at, value }; }).finally(() => { reading = null; });
      await reading;
    },
  };
}

/** The most records one `readRunsPage` examines, both sources together, before it answers with what it has. */
export const RUNS_PAGE_EXAMINE_MAX = 2000;
/**
 * How long `readRunsPage` and `readRunById` wait for the fleet's mirror where a caller names no bound. Exported
 * (issue #988) for a page that hands the reader this or what is left of its deadline, whichever is sooner.
 */
export const RUN_MIRROR_READ_MS = 2_500;
/**
 * How long a host is given to answer for a run of its own history (`readHostHistory`'s own default), named here
 * (issue #988) for a caller with a deadline, which hands the host's read this or what it has left.
 */
export const HOST_HISTORY_READ_MS = 5_000;
/**
 * How many files one console fetches from other hosts at once (issue #942, `hostArtifactFile`). Each holds a reply
 * subscription and a request in flight on the host's channel, which serves a few at once and answers the next busy;
 * a request past this waits its turn, a bounded time in a bounded line, and is then refused with a sentence.
 */
export const HOST_ARTIFACT_TRANSFERS_MAX = 4;
/** How long a request past `HOST_ARTIFACT_TRANSFERS_MAX` waits for a transfer to end before it is refused (issue #942). */
export const HOST_ARTIFACT_SLOT_WAIT_MS = 15_000;
/** How many requests may wait for a transfer at once; the next is refused without waiting (issue #942). */
export const HOST_ARTIFACT_SLOT_WAITERS_MAX = 32;
/** The waits before a request a busy host refused is made again (issue #942): a file's every request; the card's once. */
export const HOST_ARTIFACT_BUSY_WAITS_MS = Object.freeze([100, 200, 400]);
/** How many kept files one page of the Kept pages list holds (issue #1271): what each host is asked for. */
export const KEPT_FILES_PAGE = 50;
/** How many other hosts one page of that list asks (issue #1271): each holds a reply subscription while it answers. */
export const KEPT_FILES_HOSTS_MAX = 32;
const RUNS_PAGE_BATCH = 200;

/**
 * One page of the merged run history, newest first (issue #641): `{ runs, next, mirror, truncated, examined }`, or
 * `{ refusal }` for a cursor or limit it will not take. When this host's logs directory is unreadable the page is the
 * mirror's alone, with `unreachable` beside it (issue #1073): the mirror cannot stand in for this host's own history,
 * so every caller treats such a page as incomplete, and a page says what is missing. With no client to ask the mirror
 * it is `{ runs: [], next: null, mirror: "off", unreachable }`, as before.
 *
 * THE CURSOR IS A SCORE, NOT AN OFFSET. `before` (millis, exclusive) is the instant of the last run the previous page
 * showed, so a run that lands while an operator pages lands ABOVE every cursor already handed out and moves nothing: an
 * offset would shift every later page by one and show one run twice. A page never ends inside a group of runs that share
 * one instant (it takes the whole group), because `(before` would otherwise skip the rest of it.
 *
 * `match` (issue #647) is a caller's predicate applied beside `filter`, never parsed from a URL: `/api/run` passes the
 * exact-target comparison (`targetKeyOf`), so `limit` counts runs on THAT target, where the filter's substring `q` let
 * `#120`, `#121`... fill the page and crowd out `#12`.
 *
 * FILTERED AFTER FETCHING, so it fetches in batches (`RUNS_PAGE_BATCH` from each source) until `limit` runs match or
 * both sources are exhausted, and stops at `examineMax` records examined. Stopping there reports `truncated: true` with
 * a `next` that resumes exactly where the examination stopped (`floor + 1`: every run above the floor was examined, the
 * runs AT it may not have been). A run is final only once both sources have been read past it: the mirror's batch and
 * the local batch each end somewhere, and a run between the two ends could still be outranked by one not yet fetched.
 *
 * The mirror side is the read-only `readMirroredPage` (no prune, nothing written); the local side is `localIndex` (a
 * `makeLocalRunIndex`, which the fleet reader holds across requests; a fresh one is read when none is passed). Merged
 * by the worker's `mergeRuns`, so a retry on another host shows the later attempt exactly as the TUI does. Named
 * residual: a job whose two attempts straddle a page boundary can show its earlier attempt on the later page.
 */
export async function readRunsPage(redis, { logsDir, before = null, limit = 50, filter = null, match = null, fs = nodeFs, now = () => Date.now(), timeoutMs = RUN_MIRROR_READ_MS, localIndex = null, examineMax = RUNS_PAGE_EXAMINE_MAX } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) return { refusal: "limit must be a whole number from 1 to 100" };
  if (before !== null && before !== undefined && !(Number.isSafeInteger(before) && before >= 0)) return { refusal: "before must be a non-negative whole number of milliseconds" };
  const bound = before === null || before === undefined ? null : before;
  const index = localIndex ?? makeLocalRunIndex({ logsDir, fs, now });
  await index.ready?.();
  // A page filters and merges up to thousands of records in one go (issue #1328): several asked for at once take turns.
  await turn();
  const read = index.records();
  // This host's files unreadable (issue #1073): the mirror is still asked, and the page is what it holds, with the
  // reader's `unreachable` beside it so a caller says this host's part is missing. It answered no run and a mirror it
  // never asked, which left a fleet whose mirror holds every host's runs with an empty history.
  const localUnread = Array.isArray(read?.records) ? null : { unreachable: read?.unreachable ?? "this host's run files could not be read" };
  if (localUnread !== null && !redis) return { runs: [], next: null, mirror: "off", ...localUnread };
  const records = localUnread === null ? read.records : [];
  const local = bound === null ? records : records.filter((r) => runAt(r) < bound);

  let mirror = redis ? null : "off";
  let mirrored = [];
  let mirrorFetched = 0;
  let mirrorFrontier = null;
  let mirrorDone = !redis;
  let localTaken = 0;
  let examined = 0;
  for (;;) {
    if (!mirrorDone) {
      const page = await readMirroredPage(redis, { before: bound, offset: mirrorFetched, limit: RUNS_PAGE_BATCH, timeoutMs });
      if (page.degraded !== "ok") {
        // Unreachable part-way is unreachable: what was fetched is dropped rather than merged as if it were whole,
        // and the page is this host's own history, saying so.
        mirror = page.degraded;
        mirrored = [];
        mirrorDone = true;
      } else {
        if (mirror === null) mirror = "ok";
        mirrored.push(...page.runs.map(shownRecord));
        mirrorFetched += page.fetched;
        examined += page.fetched;
        if (page.fetched < RUNS_PAGE_BATCH) mirrorDone = true;
        else mirrorFrontier = page.frontier;
      }
    }
    const takeTo = Math.min(local.length, localTaken + RUNS_PAGE_BATCH);
    examined += takeTo - localTaken;
    localTaken = takeTo;
    const localFrontier = localTaken >= local.length ? null : runAt(local[localTaken - 1]);
    const frontiers = [mirrorDone ? null : mirrorFrontier, localFrontier].filter((f) => f !== null);
    // Every run strictly above the floor has been read from both sources; null means everything has.
    const floor = frontiers.length === 0 ? null : Math.max(...frontiers);
    const merged = mergeRuns(local.slice(0, localTaken), mirrored, { limit: Infinity }).sort(byRunAtDesc);
    const final = floor === null ? merged : merged.filter((r) => runAt(r) > floor);
    const matched = final.filter((r) => (!filter || runMatches(r, filter)) && (typeof match !== "function" || match(r) === true));
    if (matched.length > limit || floor === null || examined >= examineMax) {
      let runs = matched.slice(0, limit);
      if (matched.length > limit) {
        const lastAt = runAt(runs[runs.length - 1]);
        let k = limit;
        while (k < matched.length && runAt(matched[k]) === lastAt) k += 1;
        runs = matched.slice(0, k);
      }
      let next = null;
      let truncated = false;
      if (matched.length > runs.length) next = runAt(runs[runs.length - 1]);
      else if (floor !== null) {
        truncated = true;
        next = floor + 1;
      }
      if (next !== null && !Number.isFinite(next)) next = null;
      // An empty first range is either an index that does not exist (a single host, or a fleet below the floor:
      // "off", exactly as `readMirroredRuns` says it) or one that holds nothing older than the cursor ("ok").
      if (mirror === "ok" && mirrorFetched === 0) {
        const exists = await withTimeout(Promise.resolve().then(() => redis.exists(RUNS_INDEX)).catch(() => null), timeoutMs, null);
        if (exists === 0) mirror = "off";
      }
      return { runs, next, mirror: mirror ?? "off", truncated, examined, ...(localUnread ?? {}) };
    }
  }
}

/** A job id this reader will look up: the shapes the worker mints (`gh-…`, `repeat:<id>:<ms>`, a uuid), bounded. */
export const RUN_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;

/** `readRunById`'s `unreadable` for this host's record file: it is there, and it is not a record that can be read. */
export const RUN_FILE_UNREADABLE = "this host's record of the run could not be read";
/** `readRunById`'s `unreadable` for the fleet's run mirror: no answer, or a value there that is not a record. */
export const RUN_MIRROR_UNREAD = "the fleet's run mirror could not be read";
/** A run's record as a caller says it when the reader itself failed (it threw): neither side is known. */
export const RUN_RECORD_UNREAD = "the run's record could not be read";

/**
 * One run by its job id (issue #641): `{ record, source }` with `source` "local" or "mirror", `{ missing: true }`,
 * `{ unreadable }`, or `{ invalid }` for an id outside the charset (checked FIRST, before any path or key is built from
 * it). This host's file first, because the file is the record and the mirror a view of it; then the mirror's by-id GET,
 * the one the lost-lock check already uses.
 *
 * `missing` IS A CLAIM THAT BOTH WERE READ (issue #737): no file here (the worker's own reader, `makeReadRecord`, which
 * tells no file from one it cannot read) and no key in the mirror. Anything else that found no record is
 * `{ unreadable }`, a fixed sentence (`RUN_FILE_UNREADABLE`, `RUN_MIRROR_UNREAD`): a file that is there but is not a
 * record, a mirror that did not answer within `timeoutMs` or could not be reached, a mirrored value that is not a
 * record (never shown), or no client to ask it with. A record either side can read is the answer whatever the other
 * said.
 */
export async function readRunById(redis, { logsDir, jobId, fs = nodeFs, timeoutMs = RUN_MIRROR_READ_MS } = {}) {
  if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { invalid: "a run id is letters, digits and . _ : -, at most 200 characters" };
  const local = makeReadRecord({ logsDir, fs })(jobId);
  if (local !== null && local !== UNREADABLE_RECORD) return { record: shownRecord(local), source: "local" };
  const mirrored = redis ? await readMirroredRecord(redis, sanitizeJobId(jobId), { timeoutMs, tellUnread: true }) : UNREAD_RECORD;
  if (mirrored !== null && mirrored !== UNREADABLE_RECORD && mirrored !== UNREAD_RECORD) return { record: shownRecord(mirrored), source: "mirror" };
  if (local === UNREADABLE_RECORD) return { unreadable: RUN_FILE_UNREADABLE };
  return mirrored === null ? { missing: true } : { unreadable: RUN_MIRROR_UNREAD };
}

/**
 * The places a run is kept, as a page or an answer names one it could not read ("could not read <place>"):
 * `runPlaces`' `unread` words, in this order.
 */
export const RUN_PLACES = Object.freeze({
  file: "this host's record of the run",
  mirror: "the fleet's run mirror",
  record: "the run's record",
  queues: "every queue",
  transcript: "the live transcript",
  progress: "the run's progress",
});

/** `runPlaces`' `unread` as one phrase: "a", "a and b", "a, b and c". */
export function runPlacesText(unread) {
  const list = Array.isArray(unread) ? unread : [];
  return list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`;
}

/**
 * What each place a run is kept says of a run id (issue #737): `{ shown, unread }`. `shown` is true when one shows a
 * run: a record; the queue holding the job, or its run's active or queued recovery; the live transcript; a progress
 * snapshot. `unread` names, in `RUN_PLACES`' words and order, each place that gave no answer of its own: a record that
 * could not be read (`readRunById`'s `unreadable`, by its sentence), a queue lookup that was not whole, failed or was
 * not made, a stream or progress read that did not answer or answered something else, and a place with no reader at
 * all. `run` is `readRunById`'s answer (`missing`: this host's file and the fleet's mirror both read, neither holds
 * one); `lookup` the queue lookup's WHOLE answer, `chatFactsOf`'s (`found: false`, no queue holds the job with every
 * queue asked over a scan made after the question, and no `activeJobId` or `queuedJobId`, no recovery of its run
 * either); `transcript` the live stream's (`readTranscriptMeta`, `exists: false` read); `progress` the progress key's
 * (`readProgress`, `absent`).
 *
 * THE ONE RULE for the run page's status and `/api/run`'s answer: a run that a place shows is a run (200); one that none
 * shows while a place is unread could not be told (503, naming the places); and only one that none shows with every
 * place read, each saying its own none, is absent (`runAbsent`: the run-not-found page, 404).
 */
export function runPlaces({ run, lookup, transcript, progress } = {}) {
  const obj = (v) => v !== null && typeof v === "object";
  const id = (v) => typeof v === "string" && v !== "";
  const unread = [];
  let shown = false;
  if (obj(run) && run.record) shown = true;
  else if (!(obj(run) && run.missing === true)) unread.push(run?.unreadable === RUN_FILE_UNREADABLE ? RUN_PLACES.file : run?.unreadable === RUN_MIRROR_UNREAD ? RUN_PLACES.mirror : RUN_PLACES.record);
  if (obj(lookup) && (lookup.found === true || id(lookup.activeJobId) || id(lookup.queuedJobId))) shown = true;
  else if (!(obj(lookup) && !lookup.unreachable && lookup.found === false)) unread.push(RUN_PLACES.queues);
  if (obj(transcript) && transcript.exists === true) shown = true;
  else if (!(obj(transcript) && transcript.exists === false && !transcript.unreachable && !transcript.invalid)) unread.push(RUN_PLACES.transcript);
  if (isProgressSnapshot(progress)) shown = true;
  else if (!(obj(progress) && progress.absent === true)) unread.push(RUN_PLACES.progress);
  return { shown, unread };
}

/**
 * Whether a run id names no run at all (issue #737, `runPlaces`' rule): no place shows a run, and EVERY place was read
 * and said it holds none, each in its own explicit words. An answer that is not its place's none (unreadable,
 * unreachable, timed out, invalid, a lookup over a set that was not whole, or no reader at all) is no absence: the
 * caller keeps the run's page, or answers that the run could not be told, rather than say a run that may exist does not.
 */
export function runAbsent(places = {}) {
  const { shown, unread } = runPlaces(places);
  return !shown && unread.length === 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// The live transcript stream (issue #643, INT-LIVE-TRANSCRIPT-STREAM): the worker publishes a running job's redacted
// transcript to `run:live:<sanitized id>` as a capped Valkey stream; these read it, for the TUI's LIVE_TAIL and the
// console's run page. THE ENTRIES ARE AGENT-WRITTEN TEXT: the worker redacts the job's secrets and escapes the control
// class, and every surface still treats `text` as untrusted (scrub, then width; escape, then markup). Nothing here logs
// or keeps an entry.
//
// NON-BLOCKING BY CONSTRUCTION. Every read is an XRANGE (or XREVRANGE / XLEN), which answers at once, and never a
// blocking XREAD: the fleet reader holds ONE client for the whole snapshot, and a `BLOCK` read on it would park every
// GET and MGET of the next tick behind it for as long as the block lasts. Polling at the surface's own refresh rhythm
// costs one round trip a second; a blocking read would cost a second connection or a frozen panel.
// ---------------------------------------------------------------------------------------------------------------------

/** A stream entry id as Valkey writes it (`<ms>-<seq>`), bounded. The cursor is checked against it before any key or argument is built. */
export const TRANSCRIPT_ID_RE = /^\d{1,16}-\d{1,10}$/;
/** The most entries one read returns: the contract's page bound, so a hostile `count` cannot ask for the whole stream. */
export const TRANSCRIPT_PAGE_MAX = 200;
// The tool-name charset (`LIVE_TOOL_RE`: anything else reads as `?`) and the `end` entry's outcome vocabulary
// (`LIVE_OUTCOMES`: anything else reads as `unknown`, never free text) are the worker's, imported above.
/**
 * A belt over the worker's own cap (8192 code points for an assistant's text, after which the escaped form can grow by at
 * most ten units per character): a stream written by something other than this worker cannot hand a surface a megabyte
 * line. Cut at a code point, and marked truncated, as the worker marks its own cuts.
 */
const TRANSCRIPT_TEXT_MAX_UNITS = 65536;
const TRANSCRIPT_TIMEOUT_MS = 2500;

function transcriptRefusal(jobId, after) {
  if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { invalid: "a run id is letters, digits and . _ : -, at most 200 characters" };
  if (after !== null && after !== undefined && (typeof after !== "string" || !TRANSCRIPT_ID_RE.test(after))) return { invalid: "a transcript cursor is a stream id (<ms>-<seq>)" };
  return null;
}

/**
 * Order two stream ids (both already matched TRANSCRIPT_ID_RE) the way Valkey orders them: by milliseconds, then by
 * sequence, each as a NUMBER. One MULTI writes many entries in the same millisecond, so `<ms>-10` after `<ms>-9` is
 * normal, and a string compare would put it first. BigInt, because 16 digits passes 2^53. null (no cursor yet, the
 * stream's beginning) sorts before every id. The one ordering every transcript reader uses: this module's `ended`, and
 * the console hub's cursors (console/live.mjs).
 */
export function compareTranscriptIds(a, b) {
  if (a === b) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  const [am, as] = a.split("-").map(BigInt);
  const [bm, bs] = b.split("-").map(BigInt);
  return am === bm ? (as < bs ? -1 : as > bs ? 1 : 0) : am < bm ? -1 : 1;
}

/**
 * One raw XRANGE row (`[id, [field, value, ...]]`) as a display entry, or null for a row whose id is not a stream id.
 * Only the contract's fields are read, each from its FIRST occurrence and only as a string; an unknown `kind` is kept as
 * a `note` (a newer worker's kind still shows, as the plain line it is), so a reader one version behind degrades rather
 * than drops.
 */
function transcriptEntryOf(row) {
  const id = Array.isArray(row) ? row[0] : null;
  if (typeof id !== "string" || !TRANSCRIPT_ID_RE.test(id)) return null;
  const list = Array.isArray(row[1]) ? row[1] : [];
  const f = {};
  for (let i = 0; i + 1 < list.length; i += 2) {
    const name = list[i];
    const value = list[i + 1];
    if (typeof name !== "string" || typeof value !== "string" || Object.hasOwn(f, name)) continue;
    if (name === "kind" || name === "ts" || name === "text" || name === "tool" || name === "error" || name === "truncated" || name === "outcome" || name === "call" || name === "line" || name === "ms" || name === "skill" || name === "tier" || name === "prior") f[name] = value;
  }
  const kind = LIVE_KINDS.includes(f.kind) ? f.kind : "note";
  let text = typeof f.text === "string" && kind !== "reset" && kind !== "skipped" && kind !== "end" ? f.text : null;
  let truncated = f.truncated === "1";
  if (text !== null && text.length > TRANSCRIPT_TEXT_MAX_UNITS) {
    text = dropLoneHighSurrogate(text.slice(0, TRANSCRIPT_TEXT_MAX_UNITS));
    truncated = true;
  }
  return {
    id,
    kind,
    ts: typeof f.ts === "string" && /^\d{1,16}$/.test(f.ts) ? Number(f.ts) : null,
    text,
    tool: kind === "tool-call" || kind === "tool-result" ? (typeof f.tool === "string" && LIVE_TOOL_RE.test(f.tool) ? f.tool : "?") : null,
    error: kind === "tool-result" && f.error === "1",
    truncated,
    outcome: kind === "end" ? (LIVE_OUTCOMES.includes(f.outcome) ? f.outcome : "unknown") : null,
    // Issue #1201: the call a tool entry belongs to, a call's short line and a result's duration, each only where its
    // kind carries it and only in its contract's shape (INT-LIVE-TRANSCRIPT-STREAM); a reader one version behind never
    // reads them, and an entry without them is drawn as before.
    call: (kind === "tool-call" || kind === "tool-result") && typeof f.call === "string" && LIVE_CALL_RE.test(f.call) ? f.call : null,
    line: kind === "tool-call" && typeof f.line === "string" && f.line !== "" ? dropLoneHighSurrogate(f.line.slice(0, 2 * LIVE_LINE_MAX)) : null,
    ms: kind === "tool-result" && typeof f.ms === "string" && /^\d{1,9}$/.test(f.ms) && Number(f.ms) <= LIVE_MS_MAX ? Number(f.ms) : null,
    // Issue #1201: a skill entry's skill and where it came from, in their shapes.
    skill: kind === "skill" && typeof f.skill === "string" && (f.skill === "?" || LIVE_SKILL_NAME_RE.test(f.skill)) ? f.skill : null,
    tier: kind === "skill" && LIVE_SKILL_TIERS.includes(f.tier) ? f.tier : null,
    // Issue #1713: a call an earlier run of the same session made (`1`), or that run or this one (`?`); only where the worker says so.
    ...(kind === "tool-call" && LIVE_PRIORS.includes(f.prior) ? { prior: f.prior } : {}),
  };
}

function dropLoneHighSurrogate(s) {
  const last = s.charCodeAt(s.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? s.slice(0, -1) : s;
}

function transcriptCount(count) {
  return Number.isSafeInteger(count) && count >= 1 ? Math.min(count, TRANSCRIPT_PAGE_MAX) : TRANSCRIPT_PAGE_MAX;
}

async function boundedTranscriptRead(work, timeoutMs) {
  const ms = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : TRANSCRIPT_TIMEOUT_MS;
  try {
    return await withTimeout(work(), ms, { unreachable: "timed out reaching the transcript" });
  } catch (err) {
    return { unreachable: transcriptFailure(err) };
  }
}

/**
 * Why a transcript read failed, WITHOUT the error's own text: a connection error's message names the server
 * (`connect ECONNREFUSED 10.0.0.1:6379`), and this reason reaches the TUI's tail and the console. Only the error's code
 * survives (`err.code`, a token such as ECONNREFUSED or ETIMEDOUT), so the operator still learns refused from reset.
 */
const TRANSCRIPT_ERROR_CODE_RE = /^E[A-Z0-9_]{2,31}$/;
function transcriptFailure(err) {
  const code = typeof err?.code === "string" && TRANSCRIPT_ERROR_CODE_RE.test(err.code) ? err.code : null;
  return code ? `the transcript could not be read (${code})` : "the transcript could not be read";
}

/**
 * A job's transcript entries after `after`, ON A CLIENT THE CALLER OWNS (never disconnected): `{ entries, next, ended,
 * outcome }`, `{ invalid }` for a job id outside the run-id charset or a cursor that is not a stream id (both checked
 * BEFORE the key is built), or `{ unreachable }`. Never throws.
 *
 *   - `after` absent or null reads from the start (`-`); otherwise the read is EXCLUSIVE (`(after`), so a cursor handed
 *     back as `next` never returns its own entry twice.
 *   - `count` is clamped to 1..TRANSCRIPT_PAGE_MAX (200); a page that comes back full means more may wait.
 *   - `next` is the last entry's id, or `after` unchanged (null when there was none) when nothing is new.
 *   - `ended` is true once the reader has read UP TO the stream's `end` entry: the stream's last entry is `end` and
 *     `next` is at or past it. It is computed from the stream, not from the page, so a reader resuming after the end
 *     (a reconnect whose cursor is the `end` entry's id) still learns that the run is over. `outcome` is the end
 *     entry's outcome when ended, else null.
 *
 * Two commands, XRANGE for the page and an XREVRANGE COUNT 1 for the stream's last entry, issued together.
 */
export async function readTranscriptSince(redis, jobId, after = null, { count = TRANSCRIPT_PAGE_MAX, timeoutMs = TRANSCRIPT_TIMEOUT_MS } = {}) {
  const refused = transcriptRefusal(jobId, after);
  if (refused) return refused;
  if (!redis) return { unreachable: "no Valkey client" };
  const key = liveKeyFor(jobId);
  const n = transcriptCount(count);
  const start = typeof after === "string" ? `(${after}` : "-";
  return boundedTranscriptRead(async () => {
    const [rows, lastRows] = await Promise.all([redis.xrange(key, start, "+", "COUNT", n), redis.xrevrange(key, "+", "-", "COUNT", 1)]);
    const entries = (Array.isArray(rows) ? rows : []).map(transcriptEntryOf).filter((e) => e !== null);
    const next = entries.length > 0 ? entries[entries.length - 1].id : typeof after === "string" ? after : null;
    const last = Array.isArray(lastRows) && lastRows.length > 0 ? transcriptEntryOf(lastRows[0]) : null;
    const ended = last !== null && last.kind === "end" && next !== null && compareTranscriptIds(next, last.id) >= 0;
    return { entries, next, ended, outcome: ended ? last.outcome : null };
  }, timeoutMs);
}

/**
 * What the job's stream holds, without its text, ON A CLIENT THE CALLER OWNS: `{ exists, ended, outcome, length,
 * firstId, lastId }`, `{ invalid }` or `{ unreachable }`. `exists` false (length 0, every id null) is a job that never
 * published, published with `PI_LIVE_TRANSCRIPTS=0`, or whose stream has expired (24 h after its end, 7 days after its
 * first write); the stream itself cannot tell those apart, and a surface says so rather than picking one. `length` is
 * what the stream holds NOW, after the worker's `MAXLEN ~ 2000` trim, so `firstId` may be later than the run's first
 * entry. Never throws.
 */
export async function readTranscriptMeta(redis, jobId, { timeoutMs = TRANSCRIPT_TIMEOUT_MS } = {}) {
  const refused = transcriptRefusal(jobId, null);
  if (refused) return refused;
  if (!redis) return { unreachable: "no Valkey client" };
  const key = liveKeyFor(jobId);
  return boundedTranscriptRead(async () => {
    const [len, firstRows, lastRows] = await Promise.all([redis.xlen(key), redis.xrange(key, "-", "+", "COUNT", 1), redis.xrevrange(key, "+", "-", "COUNT", 1)]);
    const length = Number.isSafeInteger(Number(len)) && Number(len) > 0 ? Number(len) : 0;
    const first = Array.isArray(firstRows) && firstRows.length > 0 ? transcriptEntryOf(firstRows[0]) : null;
    const last = Array.isArray(lastRows) && lastRows.length > 0 ? transcriptEntryOf(lastRows[0]) : null;
    const exists = length > 0 && last !== null;
    const ended = exists && last.kind === "end";
    return { exists, ended, outcome: ended ? last.outcome : null, length: exists ? length : 0, firstId: exists ? first?.id ?? null : null, lastId: exists ? last.id : null };
  }, timeoutMs);
}

/**
 * The last things a run's transcript holds (issue #1357, a task whose question cannot be answered here): at most `count`
 * entries of what pi said and called, oldest first, as `{ entries: [{ kind, at, text }], length }`, each one line cut to 200
 * characters, or `{ invalid }` / `{ unreachable }`. Model text, redacted by the worker as it wrote it: an operator's page
 * alone, escaped again there. Read from the stream's end, so its length costs nothing. Never throws.
 */
export async function readTranscriptTail(redis, jobId, { count = 3, timeoutMs = TRANSCRIPT_TIMEOUT_MS } = {}) {
  const refused = transcriptRefusal(jobId, null);
  if (refused) return refused;
  if (!redis) return { unreachable: "no Valkey client" };
  const key = liveKeyFor(jobId);
  return boundedTranscriptRead(async () => {
    const [len, rows] = await Promise.all([redis.xlen(key), redis.xrevrange(key, "+", "-", "COUNT", 20)]);
    const line = (text) => { const one = [...String(text ?? "").replace(/\s+/g, " ").trim()]; return one.length > 200 ? `${one.slice(0, 199).join("")}\u2026` : one.join(""); };
    const said = (e) => (e.kind === "assistant" ? line(`pi: ${e.text ?? ""}`) : e.kind === "tool-call" ? line(`${e.tool} ${e.line ?? ""}`) : "");
    const entries = (Array.isArray(rows) ? rows : []).map(transcriptEntryOf).filter((e) => e !== null).map((e) => ({ kind: e.kind, at: e.ts, text: said(e) })).filter((e) => e.text !== "").slice(0, count).reverse();
    return { entries, length: Number.isSafeInteger(Number(len)) && Number(len) > 0 ? Number(len) : 0 };
  }, timeoutMs);
}

// ---------------------------------------------------------------------------------------------------------------------
// Run progress (issue #644, INT-RUN-PROGRESS-KEY): the worker keeps a running job's progress summary in
// `run:progress:<sanitized id>`, one JSON string. These read it, for the console and the `/dispatch` panel.
//
// ADVISORY, FORGEABLE AND PART MODEL TEXT. The worker builds the snapshot from a session file the agent can write, so
// nothing here judges a run by it. Its `phases` and `note` are the model's own words (redacted and escaped by the
// worker): they reach an operator's run page and the TUI alone, escaped again there, and never a list, a hub panel's
// shared snapshot or `/api/state`, which get `activeProgressOf`'s integers and a charset-checked tool name only.
//
// STRICT. A key is read as a snapshot only when every field is the contract's: `v` 1, no field the contract does not
// name, every number a non-negative safe integer, every list and string within the worker's own caps. Anything else is
// `{ invalid }` whole, never a half-trusted object: the key is written by this project's worker alone, so a value that
// fails is a newer or older worker, or something that is not the worker, and either way not a snapshot to draw.
// ---------------------------------------------------------------------------------------------------------------------

const PROGRESS_TIMEOUT_MS = 2000;
/** The most keys one `progressFor` MGET asks for: the console's active list is bounded well below it. */
export const PROGRESS_BATCH_MAX = 50;
const PROGRESS_FIELDS = Object.freeze(["v", "turn", "steps", "failed", "interrupted", "running", "recent", "phase", "phases", "note", "prior", "startedAt", "updatedAt", "ended", "outcome", "commentId", "replayed"]);
const PROGRESS_STATUSES = Object.freeze(["ok", "error", "interrupted"]);

const isProgressCount = (v) => Number.isSafeInteger(v) && v >= 0;
const onlyKeys = (o, keys) => Object.keys(o).every((k) => keys.includes(k)) && keys.every((k) => Object.hasOwn(o, k));
const codePoints = (s) => [...s].length;
/** The live stream's tool rule: the charset, else `?`. */
const progressTool = (t) => (typeof t === "string" && LIVE_TOOL_RE.test(t) ? t : "?");

/**
 * One raw key value as a snapshot, or `{ invalid: reason }`. The reason names the rule, never the value. `commentId`
 * is checked and dropped: it is the worker's own bookkeeping, and no surface shows it. Tool names outside the stream's
 * charset read as `?` rather than refusing the snapshot (the worker writes `?` itself; this is the belt). A
 * `phase.index` past the `phases` list is kept (the worker's 16 KiB cut drops names from the tail and leaves the index),
 * so a surface takes the name only when `phases[index]` exists.
 */
export function parseProgress(raw) {
  if (typeof raw !== "string") return { invalid: "the progress key is not a string" };
  if (Buffer.byteLength(raw) > PROGRESS_MAX_BYTES) return { invalid: "the progress key is larger than the contract allows" };
  let p;
  try {
    p = JSON.parse(raw);
  } catch {
    return { invalid: "the progress key is not JSON" };
  }
  const bad = (rule) => ({ invalid: `the progress key ${rule}` });
  if (!isPlainObject(p)) return bad("is not an object");
  if (p.v !== 1) return bad("is not version 1");
  for (const k of Object.keys(p)) if (!PROGRESS_FIELDS.includes(k)) return bad("carries a field the contract does not name");
  // `commentId` and `replayed` (issue #645: safe calls a recovered run re-executed, written only when above zero) are optional.
  for (const k of PROGRESS_FIELDS) if (k !== "commentId" && k !== "replayed" && !Object.hasOwn(p, k)) return bad("is missing a field");
  if (Object.hasOwn(p, "replayed") && !isProgressCount(p.replayed)) return bad("has a replayed that is not a whole number");
  for (const k of ["turn", "steps", "failed", "interrupted", "startedAt", "updatedAt"]) if (!isProgressCount(p[k])) return bad(`has a ${k} that is not a whole number`);
  if (typeof p.ended !== "boolean") return bad("has an ended that is not a boolean");
  if (p.outcome !== null && !LIVE_OUTCOMES.includes(p.outcome)) return bad("has an outcome outside the vocabulary");
  if (Object.hasOwn(p, "commentId") && p.commentId !== null && !(typeof p.commentId === "string" && COMMENT_ID_RE.test(p.commentId))) return bad("has a comment id outside its charset");
  if (!Array.isArray(p.running) || p.running.length > PROGRESS_RUNNING_MAX) return bad("has a running list that is not a bounded list");
  const running = [];
  for (const r of p.running) {
    if (!isPlainObject(r) || !onlyKeys(r, ["tool", "since"]) || typeof r.tool !== "string" || !isProgressCount(r.since)) return bad("has a running step that is not one");
    running.push({ tool: progressTool(r.tool), since: r.since });
  }
  if (!Array.isArray(p.recent) || p.recent.length > PROGRESS_RECENT_MAX) return bad("has a recent list that is not a bounded list");
  const recent = [];
  for (const r of p.recent) {
    if (!isPlainObject(r) || !onlyKeys(r, ["tool", "status", "durationMs", "at"]) || typeof r.tool !== "string" || !PROGRESS_STATUSES.includes(r.status) || !(r.durationMs === null || isProgressCount(r.durationMs)) || !isProgressCount(r.at)) return bad("has a recent step that is not one");
    recent.push({ tool: progressTool(r.tool), status: r.status, durationMs: r.durationMs, at: r.at });
  }
  if (!Array.isArray(p.phases) || p.phases.length > PROGRESS_PHASES_MAX) return bad("has a phase list that is not a bounded list");
  for (const name of p.phases) if (typeof name !== "string" || name === "" || codePoints(name) > PROGRESS_PHASE_MAX) return bad("has a phase name that is not one");
  let phase = null;
  if (p.phase !== null) {
    const f = p.phase;
    if (!isPlainObject(f) || !onlyKeys(f, ["index", "done", "total"])) return bad("has a phase that is not one");
    if (!isProgressCount(f.index) || f.index >= PROGRESS_PHASES_MAX) return bad("has a phase index out of range");
    if (!(f.done === null || (isProgressCount(f.done) && f.done <= PROGRESS_COUNT_MAX))) return bad("has a phase done count out of range");
    if (!(f.total === null || (isProgressCount(f.total) && f.total >= 1 && f.total <= PROGRESS_COUNT_MAX))) return bad("has a phase total out of range");
    if (f.done !== null && f.total !== null && f.done > f.total) return bad("has a phase done past its total");
    phase = { index: f.index, done: f.done, total: f.total };
  }
  if (!(p.note === null || (typeof p.note === "string" && codePoints(p.note) <= PROGRESS_NOTE_MAX))) return bad("has a note that is not one");
  let prior = null;
  if (p.prior !== null) {
    if (!isPlainObject(p.prior) || !onlyKeys(p.prior, ["turns", "steps"]) || !isProgressCount(p.prior.turns) || !isProgressCount(p.prior.steps)) return bad("has a prior that is not one");
    prior = { turns: p.prior.turns, steps: p.prior.steps };
  }
  return { v: 1, turn: p.turn, steps: p.steps, failed: p.failed, interrupted: p.interrupted, running, recent, phase, phases: [...p.phases], note: p.note === "" ? null : p.note, prior, startedAt: p.startedAt, updatedAt: p.updatedAt, ended: p.ended, outcome: p.outcome, ...(Object.hasOwn(p, "replayed") ? { replayed: p.replayed } : {}) };
}

/**
 * A snapshot with the steps its run's skill declares beside it (issue #1355, `INT-RUN-STEPS-KEY`), as `skillSteps`, from
 * the run's steps key, and the agent's last note on each as `stepNotes`, `[{ step, note }]` (model text, as `note` is: the
 * run page draws it for an operator, and an agent's copy of a read leaves it out). `stepsLastTook` is how long each step took
 * the last time this skill ran to its end (issue #1603), in ms, where that is known. Only the same attempt's: the two keys carry one `startedAt`, so a key an earlier attempt left is
 * passed over. A value that is not the contract's adds nothing, and the snapshot still draws, as phases.
 */
export function withDeclaredSteps(snapshot, raw) {
  if (!isProgressSnapshot(snapshot)) return snapshot;
  const got = parseStepsKey(raw);
  return got !== null && got.startedAt === snapshot.startedAt ? { ...snapshot, skillSteps: got.skillSteps, stepNotes: got.notes, ...(got.lastTook === undefined ? {} : { stepsLastTook: got.lastTook }) } : snapshot;
}

/**
 * A snapshot with the time its run last took a step beside it (issue #1634, `INT-RUN-NO-STEP-KEY`), as `noStep`, `{ since, by }`:
 * there only while the run is at work and has taken none for an hour. A value that is not the contract's adds nothing, nor
 * one from before this attempt began (an earlier one of the same run, whose worker died; a minute for the two clocks read apart).
 */
function withNoStep(snapshot, raw) {
  if (!isProgressSnapshot(snapshot) || snapshot.ended) return snapshot;
  const got = parseNoStep(raw);
  return got === null || got.since < snapshot.startedAt - 60_000 ? snapshot : { ...snapshot, noStep: got };
}

/** "No step for 2 h 10 min. Kept alive by network traffic.", or null for a run it is not so of. Every role reads it: a time and a word of a closed list. */
export const noStepLine = (progress, now) => (isPlainObject(progress?.noStep) && progress.ended !== true && Number.isFinite(now) ? noStepText(progress.noStep, now) : null);

/** Whether `got` (a `readProgress` answer) is a snapshot rather than one of its three absences. */
export const isProgressSnapshot = (got) => isPlainObject(got) && got.v === 1;

/**
 * A run's tool log (issue #1201, `INT-RUN-TOOL-LOG-KEY`): the last failed tool calls the worker kept beside the record,
 * `{ failed, calls: [{ tool, line, error, at }] }`, `{ absent: true }` when the key holds none, `{ invalid }` for a value
 * that is not the contract's, or `{ unreachable }`. An OPERATOR's: a call's line and error are the model's and its tools'
 * words, as the live transcript's are, and only an operator's surface draws them. Every field is re-checked here: the
 * key is the worker's to write but its words came from a session file the agent could write. Never throws.
 */
export async function readToolLog(redis, jobId, { timeoutMs = PROGRESS_TIMEOUT_MS } = {}) {
  if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { invalid: "a run id is letters, digits and . _ : -, at most 200 characters" };
  if (!redis) return { unreachable: "no Valkey client" };
  const ms = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : PROGRESS_TIMEOUT_MS;
  try {
    const raw = await withTimeout(redis.get(toolLogKeyFor(jobId)), ms, Symbol.for("tool-log-timeout"));
    if (raw === Symbol.for("tool-log-timeout")) return { unreachable: "timed out reaching the tool log" };
    if (raw === null || raw === undefined) return { absent: true };
    return parseToolLog(raw);
  } catch (err) {
    const code = typeof err?.code === "string" && TRANSCRIPT_ERROR_CODE_RE.test(err.code) ? err.code : null;
    return { unreachable: code ? `the tool log could not be read (${code})` : "the tool log could not be read" };
  }
}

/**
 * The messages an ended run got (issue #1603, `INT-RUN-MESSAGES-KEY`): `{ messages }` by the worker's own rule
 * (`parseRunMessages`), `{ absent: true }`, `{ invalid }` or `{ unreachable }`. An OPERATOR's: it names who sent them. Never throws.
 */
export async function readRunMessages(redis, runId, { timeoutMs = PROGRESS_TIMEOUT_MS } = {}) {
  if (typeof runId !== "string" || !RUN_ID_RE.test(runId)) return { invalid: "a run id is letters, digits and . _ : -, at most 200 characters" };
  if (!redis) return { unreachable: "no Valkey client" };
  try {
    const raw = await withTimeout(redis.get(runMessagesKeyFor(runId)), timeoutMs, Symbol.for("run-messages-timeout"));
    if (raw === Symbol.for("run-messages-timeout")) return { unreachable: "timed out reaching the kept messages" };
    return raw === null || raw === undefined ? { absent: true } : parseRunMessages(raw);
  } catch {
    return { unreachable: "the kept messages could not be read" };
  }
}

/** The most runs whose tool logs one MGET reads (a project's last 7 days, the newest first). */
export const TOOL_LOG_BATCH_MAX = 200;

/**
 * Issue #1201: the skills many runs used, in ONE MGET of their tool logs, for a project's What its runs load:
 * `{ read, skills: [{ name, tier, runs }], reported }`, `read` the runs whose log was read (a log absent counts as read,
 * since its run said nothing), `reported` the runs whose runner said which skills it used, `skills` by how many of
 * those runs used each, the most used first. `{ unreachable }` for the whole batch. At most `TOOL_LOG_BATCH_MAX` ids,
 * in the order given. An OPERATOR's: a repository's skill names. Never throws.
 */
export async function readSkillsUsedMany(redis, jobIds, { timeoutMs = PROGRESS_TIMEOUT_MS } = {}) {
  const ids = [...new Set((Array.isArray(jobIds) ? jobIds : []).filter((id) => typeof id === "string" && RUN_ID_RE.test(id)))].slice(0, TOOL_LOG_BATCH_MAX);
  if (ids.length === 0) return { read: 0, reported: 0, skills: [] };
  if (!redis) return { unreachable: "no Valkey client" };
  const ms = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : PROGRESS_TIMEOUT_MS;
  try {
    const values = await withTimeout(redis.mget(...ids.map((id) => toolLogKeyFor(id))), ms, Symbol.for("tool-log-timeout"));
    if (!Array.isArray(values)) return { unreachable: "timed out reaching the tool logs" };
    const byKey = new Map();
    let reported = 0;
    for (const raw of values) {
      if (raw === null || raw === undefined) continue;
      const log = parseToolLog(raw);
      if (log.invalid || log.skillsReported !== true) continue;
      reported += 1;
      for (const k of log.skills) {
        const key = `${k.tier}\u0000${k.name}`;
        const kept = byKey.get(key) ?? { name: k.name, tier: k.tier, runs: 0 };
        kept.runs += 1;
        byKey.set(key, kept);
      }
    }
    const skills = [...byKey.values()].sort((a, b) => b.runs - a.runs || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return { read: ids.length, reported, skills };
  } catch (err) {
    const code = typeof err?.code === "string" && TRANSCRIPT_ERROR_CODE_RE.test(err.code) ? err.code : null;
    return { unreachable: code ? `the tool logs could not be read (${code})` : "the tool logs could not be read" };
  }
}

/** The most UTF-16 units a kept call's text is read as: its 1 KiB bound, which no code point exceeds in units. */
const TOOL_LOG_TEXT_UNITS = TOOL_LOG_CALL_MAX_BYTES;

/** A tool log value as the contract's shape, or `{ invalid }`: each call rebuilt by name, its texts cut to their bound. */
export function parseToolLog(raw) {
  let v;
  try {
    v = typeof raw === "string" && raw.length <= 64 * 1024 ? JSON.parse(raw) : null;
  } catch {
    v = null;
  }
  if (v === null || typeof v !== "object" || Array.isArray(v) || v.v !== TOOL_LOG_VERSION || !Number.isSafeInteger(v.failed) || v.failed < 0 || !Array.isArray(v.calls)) return { invalid: "the tool log is not the shape this console reads" };
  const text = (t) => (typeof t === "string" && t !== "" ? dropLoneHighSurrogate(t.slice(0, TOOL_LOG_TEXT_UNITS)) : null);
  const calls = v.calls.slice(-TOOL_LOG_FAILED_MAX).filter((c) => c !== null && typeof c === "object" && !Array.isArray(c)).map((c) => ({
    tool: typeof c.tool === "string" && LIVE_TOOL_RE.test(c.tool) ? c.tool : "?",
    line: text(c.line),
    error: text(c.error),
    at: Number.isSafeInteger(c.at) && c.at >= 0 && c.at <= 8.64e15 ? c.at : null,
  }));
  // Issue #1201: the skills the run used, each name in pi's rule (else `?`), its tier one of the five, its count a
  // positive integer; and whether its runner says which skills it used (false: an image from before this).
  const skills = (Array.isArray(v.skills) ? v.skills : []).slice(0, TOOL_LOG_SKILLS_MAX).filter((k) => k !== null && typeof k === "object" && !Array.isArray(k)).map((k) => ({
    name: typeof k.name === "string" && (k.name === "?" || LIVE_SKILL_NAME_RE.test(k.name)) ? k.name : "?",
    tier: LIVE_SKILL_TIERS.includes(k.tier) ? k.tier : "other",
    count: Number.isSafeInteger(k.count) && k.count > 0 ? k.count : 1,
  }));
  return { failed: Math.max(v.failed, calls.length), calls, skills, skillsReported: v.skillsReported === true || skills.length > 0 };
}

/**
 * A job's progress snapshot ON A CLIENT THE CALLER OWNS (never disconnected): the snapshot (`parseProgress`), `{ absent:
 * true }` for no key (never published, `PI_RUN_PROGRESS=0`, or expired: 24 h after the end, 7 days after the first
 * write), `{ invalid }` for a key that is not the contract's or a job id outside the run-id charset (checked before the
 * key is built), or `{ unreachable }` (an error code at most, never the error's text). Three GETs sent together, since issue
 * #1355 the second the run's steps key and since #1634 the third what says it has taken no step for an hour, each bounded:
 * one of these two that could not be read costs what it says alone. Never throws.
 */
export async function readProgress(redis, jobId, { timeoutMs = PROGRESS_TIMEOUT_MS } = {}) {
  if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { invalid: "a run id is letters, digits and . _ : -, at most 200 characters" };
  if (!redis) return { unreachable: "no Valkey client" };
  const ms = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : PROGRESS_TIMEOUT_MS;
  try {
    const progress = withTimeout(redis.get(progressKeyFor(jobId)), ms, Symbol.for("progress-timeout"));
    const steps = withTimeout(redis.get(stepsKeyFor(jobId)), ms, null).catch(() => null);
    const noStep = withTimeout(redis.get(noStepKeyFor(jobId)), ms, null).catch(() => null);
    const raw = await progress;
    if (raw === Symbol.for("progress-timeout")) return { unreachable: "timed out reaching the progress key" };
    if (raw === null || raw === undefined) return { absent: true };
    return withNoStep(withDeclaredSteps(parseProgress(raw), await steps), await noStep);
  } catch (err) {
    return { unreachable: progressFailure(err) };
  }
}

function progressFailure(err) {
  const code = typeof err?.code === "string" && TRANSCRIPT_ERROR_CODE_RE.test(err.code) ? err.code : null;
  return code ? `the progress key could not be read (${code})` : "the progress key could not be read";
}

/**
 * Many jobs' progress in ONE MGET, ON A CLIENT THE CALLER OWNS: `{ byId: { [jobId]: snapshot | { absent } | { invalid }
 * } }` or `{ unreachable }` for the whole batch. At most `PROGRESS_BATCH_MAX` distinct ids, in the order given (the
 * rest, and ids outside the run-id charset, are left out of `byId`, which a surface reads as "not known"). Bounded by
 * `timeoutMs`. Never throws.
 */
export async function readProgressMany(redis, jobIds, { timeoutMs = PROGRESS_TIMEOUT_MS } = {}) {
  const ids = [...new Set((Array.isArray(jobIds) ? jobIds : []).filter((id) => typeof id === "string" && RUN_ID_RE.test(id)))].slice(0, PROGRESS_BATCH_MAX);
  if (ids.length === 0) return { byId: {} };
  if (!redis) return { unreachable: "no Valkey client" };
  const ms = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : PROGRESS_TIMEOUT_MS;
  try {
    const values = await withTimeout(redis.mget(...ids.map((id) => progressKeyFor(id))), ms, Symbol.for("progress-timeout"));
    if (!Array.isArray(values)) return { unreachable: "timed out reaching the progress keys" };
    const byId = {};
    ids.forEach((id, i) => {
      const raw = values[i];
      byId[id] = raw === null || raw === undefined ? { absent: true } : parseProgress(raw);
    });
    return { byId };
  } catch (err) {
    return { unreachable: progressFailure(err) };
  }
}

/**
 * The integers a list may carry of a snapshot (the fleet snapshot's `active[].progress`, `/api/state`, the console's
 * active table, the TUI's ACTIVE row): `{ turn, steps, failed, running: { tool, since } | null, phase: { index, count,
 * done, total } | null, ended, updatedAt }`, where `running` is the newest open step and `count` is how many phases
 * the run has declared (at least `index + 1`, since the worker's size cut can drop names), and `updatedAt` (the last
 * write) lets a surface say the progress is stale (`progressStaleFor`). No phase name, no note: null for anything that
 * is not a snapshot.
 */
export function activeProgressOf(got) {
  if (!isProgressSnapshot(got)) return null;
  const newest = got.running.length > 0 ? got.running[got.running.length - 1] : null;
  return {
    turn: got.turn,
    steps: got.steps,
    failed: got.failed,
    running: newest ? { tool: progressTool(newest.tool), since: newest.since } : null,
    phase: got.phase ? { index: got.phase.index, count: Math.max(got.phases.length, got.phase.index + 1), done: got.phase.done, total: got.phase.total } : null,
    ended: got.ended,
    updatedAt: got.updatedAt,
  };
}

/**
 * How long a running job's snapshot may go unwritten before a surface calls it stale. The worker rewrites the key at
 * least every 30 seconds while the run has not ended (a heartbeat, even with no step), so three minutes without a write
 * means the worker stopped writing: it died, lost Valkey, or the host went away.
 */
export const PROGRESS_STALE_MS = 180_000;

/**
 * How long, in ms, a snapshot (or its `activeProgressOf` projection) has gone without a write when that is past
 * `PROGRESS_STALE_MS`, else null. An ended snapshot is never stale (nothing more is written), and one without a usable
 * `updatedAt` or a clock is not judged. `now` is the caller's clock, never read here.
 */
export function progressStaleFor(p, now) {
  if (p === null || typeof p !== "object" || p.ended === true) return null;
  if (!Number.isSafeInteger(p.updatedAt) || !Number.isFinite(now)) return null;
  const age = now - p.updatedAt;
  return age > PROGRESS_STALE_MS ? age : null;
}

/**
 * Issue #1360: whether a later try of a run works, by the run page's own data (`run.record`, `progress`, `progressContinues`,
 * `recoveryProgress`) and WITHOUT the queue's word: a progress key that has not ended and began after the record's end: an infra
 * retry keeps the job id, and a recovery writes under the key of the run it continues. A key that began before it is the ended
 * try's own last word, also where that try was lost and never said its end. So it still answers where the queue could not be read
 * (`chat.unreachable`), which is when nothing else on the page does. A silent key counts: no sign of life is not an end. False with
 * no record: a run at work for the first time has no try before it.
 */
export function laterTryWorks(data) {
  const r = data?.run?.record;
  if (r === null || r === undefined || typeof r !== "object") return false;
  const ended = Date.parse(r.endedAt ?? "");
  return [data.progress, data.recoveryProgress?.progress].some((g) => isProgressSnapshot(g) && !g.ended && g.startedAt > ended);
}

// ---------------------------------------------------------------------------------------------------------------------
// Durable runs (issue #645, INT-RUN-HISTORY-FILE-CONTRACT): a run record's tail fields `recoveryOf`, `recovered`,
// `recoverSkipped` and `checkpoints`, for the console's run page and the `/dispatch` RUN_DETAIL. REBUILT by the worker's
// own rules (`recordedRecovered`, `recordedCheckpoints`, `recordedRecoveryOf`, RECOVER_SKIPPED_REASONS), as the record's
// `progress` is by `recordedProgress` (issue #644), so the reader and the writer cannot disagree on what a valid value
// is. A record file is read back from disk or a mirror another host wrote, so it is NEVER trusted to be the worker's:
// every field is an integer, a closed enum or a charset-checked run id, and anything else is dropped (never copied,
// never shown as text). Nothing here is free text, so every role may see all of it.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * A record's durable-run facts: `{ recoveryOf, recovered, recoverSkipped, checkpoints }`, each null when absent or not
 * valid, or null when the record carries none of them (every record of a job that never armed `run.recover`). The base
 * run's id passes the worker's charset AND this reader's `RUN_ID_RE`, so the console can link it to a page that opens.
 */
export function recordRecovery(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return null;
  const of = Object.hasOwn(record, "recoveryOf") ? recordedRecoveryOf(record.recoveryOf) : null;
  const out = {
    recoveryOf: of !== null && RUN_ID_RE.test(of) ? of : null,
    recovered: Object.hasOwn(record, "recovered") ? recordedRecovered(record.recovered) : null,
    recoverSkipped: Object.hasOwn(record, "recoverSkipped") && RECOVER_SKIPPED_REASONS.includes(record.recoverSkipped) ? record.recoverSkipped : null,
    checkpoints: Object.hasOwn(record, "checkpoints") ? recordedCheckpoints(record.checkpoints) : null,
  };
  return Object.values(out).some((v) => v !== null) ? out : null;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * A `recovered` value's runner counts in words: "3 orphaned calls, 2 replayed, 1 interrupted". A count the runner did
 * not report (null) is left out, and so is a zero, except an orphan count of zero, which says the crash left nothing
 * open ("0 orphaned calls"). "" when there is nothing to say. Takes `recordRecovery`'s `recovered` only.
 */
export function recoveryCountsText(rec) {
  if (rec === null || typeof rec !== "object") return "";
  const parts = [];
  if (Number.isSafeInteger(rec.orphans)) parts.push(plural(rec.orphans, "orphaned call", "orphaned calls"));
  if (Number.isSafeInteger(rec.replayed) && rec.replayed > 0) parts.push(`${rec.replayed} replayed`);
  if (Number.isSafeInteger(rec.interrupted) && rec.interrupted > 0) parts.push(`${rec.interrupted} interrupted`);
  if (Number.isSafeInteger(rec.notStarted) && rec.notStarted > 0) parts.push(`${rec.notStarted} not started`);
  // Issue #662: counts read off the transcript (no exit line came, as from a killed container) say so: the transcript is
  // agent-writable, the runner's exit line is not.
  if (parts.length > 0 && rec.countsFrom === "transcript") return `${parts.join(", ")} (from the transcript)`;
  return parts.join(", ");
}

/**
 * Where a recovered run came from, in words: "recovered from a live checkpoint (recovery 1, attempt 2, checkpoint 4)",
 * the attempt and the checkpoint left out when the record holds none. Takes `recordRecovery`'s `recovered` only, whose
 * `from` is a closed enum, so nothing here is a value the record could have spelled freely.
 */
export function recoveredHeadText(rec) {
  if (rec === null || typeof rec !== "object") return "";
  const bits = [`recovery ${rec.n}`];
  if (Number.isSafeInteger(rec.fromAttempt)) bits.push(`attempt ${rec.fromAttempt}`);
  if (Number.isSafeInteger(rec.checkpointSeq)) bits.push(`checkpoint ${rec.checkpointSeq}`);
  return `recovered from ${rec.from === "exit" ? "an" : "a"} ${rec.from} checkpoint (${bits.join(", ")})`;
}

/** The whole sentence: `recoveredHeadText`, then `: ` and `recoveryCountsText` when there are counts. */
export function recoveredText(rec) {
  const head = recoveredHeadText(rec);
  const counts = recoveryCountsText(rec);
  return head === "" ? "" : counts === "" ? head : `${head}: ${counts}`;
}

/** A record's `checkpoints` in words: "4 written, 0 failed, 0 skipped". Takes `recordRecovery`'s `checkpoints` only. */
export function checkpointsText(c) {
  if (c === null || typeof c !== "object") return "";
  return `${c.written} written, ${c.failed} failed, ${c.skipped} skipped`;
}

/**
 * The session store's chain counter's file name (`RESUME_CHAIN_FILE` in worker/src/session-store.mjs, which does not
 * export it). A copy, so it is PINNED: admin/test/read-model-pages.test.mjs reads the worker's source for it.
 */
const RESUME_CHAIN_FILE = "resume-chain";
const SIDECAR_MAX_BYTES = 4096;

/** The chain counter for `key` under `sessionsDir`: an integer (0 for a key with no counter), or null when unknown. */
function readChainCount(sessionsDir, key, fs) {
  if (typeof sessionsDir !== "string" || sessionsDir === "" || typeof key !== "string") return null;
  const dir = join(sessionsDir, key);
  try {
    if (!fs.lstatSync(dir).isDirectory()) return null;
  } catch {
    return null; // no directory for this key on this host: nothing to count, and not a count of zero
  }
  const file = join(dir, RESUME_CHAIN_FILE);
  let st;
  try {
    st = fs.lstatSync(file);
  } catch (err) {
    return err?.code === "ENOENT" ? 0 : null;
  }
  // The store's own guard: regular files only (a planted link is not followed), size-bounded.
  if (!st.isFile() || st.size === 0 || st.size > SIDECAR_MAX_BYTES) return null;
  let raw;
  try {
    raw = String(fs.readFileSync(file, "utf8")).trim();
  } catch {
    return null;
  }
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n >= 0 && String(n) === raw ? n : null;
}

/** Issue #1166: how long a resident page's records are kept while nothing says one moved, and for how many residents. */
export const RESIDENT_RECORDS_KEEP_MS = 30_000;
/** Issue #1266: the newest records of a resident's message thread its page draws. */
export const RESIDENT_THREAD_SHOWN = 30;
export const RESIDENT_LIVING_KEPT = 32;
/** The most open questions skills asked that the console reads off the question store's index in one read (issue #917). */
export const OPEN_QUESTIONS_MAX = 200;

/**
 * Issue #1356: how many requests of each kind `requestTexts` reads at once. Home asks for the 5 most urgent it shows; the
 * Tasks board (issue #1357) for the ones on the cards it draws, at most a lane drawn whole (`TASK_LANE_ALL`).
 */
export const REQUEST_TEXTS_MAX = 40;

/** Issue #1360: how long a live page reuses what git said of a folder a run could run in again. */
const FOLDER_SAID_KEEP_MS = 30_000;
/** Issue #1357: how long `answerBackCheck` keeps what it read of one answer's job. */
export const ANSWER_BACK_KEEP_MS = 3_000;

/** Issue #1356: how long `requestTexts` keeps what it read, so a live page asks Valkey at most this often. */
export const REQUEST_TEXTS_KEEP_MS = 10_000;
/** Issue #1405: how long a page waits for other hosts, in all, to say whether its requests' images are still kept, how long
 * what one said, or that it said nothing, is used before it is asked again, and for how many runs. */
export const REQUEST_IMAGES_WAIT_MS = 1_500;
export const REQUEST_IMAGES_KEEP_MS = 60_000;
export const REQUEST_IMAGES_HEARD_MAX = 64;
/**
 * The most open questions residents asked that the console reads beside them (issue #1166), off the residents' own
 * index, so a resident's full page never takes a skill's place in Needs you, nor the other way: two residents at their cap
 * (`RESIDENT_PAGE_QUESTIONS_MAX`, 50; a test pins that one always fits). Their words are drawn within a page's own
 * budget (`RESIDENT_WORDS_BUDGET`), so both bounds full stay under half the live stream's buffer.
 */
export const OPEN_RESIDENT_QUESTIONS_MAX = 100;

/**
 * The questions skills asked (issue #917, DES-QUESTION-RECORD-IS-THE-TRUTH), read off the question store with no text:
 * `{ unreachable, records, open, more }`. `records` maps an id to its public shape (`publicQuestion`: state, mode, cue,
 * options, counts, run ids and instants, never the question, the answer text, a key or a session), `{ newer: true }` for
 * a record a newer release wrote, or null for none (expired, or never written); `open` the open ones among them, newest
 * ask first, at most OPEN_QUESTIONS_MAX off the index, plus `ids` (the questions the runs being shown name, read by id
 * so a resume-mode park is judged by its record). `more` counts the open questions this read did not see: the index's
 * total less every open one it read (off the index or by a run's id), so Needs you says how many are not
 * shown rather than cut them silently. A store that does not answer is `unreachable` with empty lists, and every
 * surface says so: never read as "nobody is asked anything". `residentItems` (issue #1461) maps an open resident's question
 * to the forge item its block names, lower case, for the lanes alone: never in `records`, so no row carries it.
 */
export async function readOpenQuestions({ redis, ids = [], limit = OPEN_QUESTIONS_MAX, residentLimit = OPEN_RESIDENT_QUESTIONS_MAX, prefix } = {}) {
  const none = (why) => ({ unreachable: why, records: new Map(), open: [], more: 0, residentItems: new Map() });
  try {
    const store = makeQuestionStore({ redis, ...(typeof prefix === "string" ? { prefix } : {}) });
    // Issue #1166: the skills' questions and the residents' each to their own bound, so neither hides the other's.
    const index = await store.openIdsByKind({ skills: limit, residents: residentLimit });
    if (!index.ok) return none("the question store could not be read");
    const listed = [...index.skills.ids, ...index.residents.ids];
    const got = await store.readMany([...listed, ...(Array.isArray(ids) ? ids : [])]);
    if (!got.ok) return none("the question store could not be read");
    const records = new Map();
    // Issue #1461: the forge item each open resident's question names, apart from the records, whose public view names none:
    // the lanes alone read it (`residentAsksOf`), as a task's reference.
    const residentItems = new Map();
    // Issue #1571: the open questions whose answer or report starts a run that an approval on their item holds back, with that item, for `firstOfQuestions`.
    const starts = new Map();
    for (const [id, record] of got.records) {
      if (record?.newer !== true && record?.state === "open" && answerStartsChecked(record)) starts.set(id, { item: approvalTargetKey(record), generation: record.generation, mode: record.mode });
      records.set(id, record === null ? null : record.newer ? { newer: true, id } : publicQuestion(record));
      const item = record?.newer !== true && record?.state === "open" ? residentQuestionWordsOf(record)?.item?.toLowerCase() : undefined;
      if (typeof item === "string" && WORK_FORGE_ITEM_RE.test(item)) residentItems.set(id, item);
    }
    const open = [...records.values()].filter((r) => r && r.newer !== true && r.state === "open").sort((a, b) => b.askedAt - a.askedAt);
    const seen = new Set([...listed, ...open.map((r) => r.id)]);
    return { unreachable: null, records, open, more: Math.max(0, (index.skills.total ?? 0) + (index.residents.total ?? 0) - seen.size), residentItems, starts };
  } catch {
    return none("the question store could not be read");
  }
}

/**
 * Issue #1140: how many open questions trigger `index` asked under the digest `configDigest` (`entryQuestionDigest` of the
 * entry as the file holds it now), which a change of that digest withdraws at the question check. With the file's `entries` a
 * question is that trigger's as the check itself finds it (`askerEntryOf`, issue #1470), wherever the rule stood when it asked;
 * without them, by the place and the digest on the record. `{ count, complete }`,
 * read off the same index and bound as `readOpenQuestions` (at most `limit` ids, newest first, then their records by id);
 * `complete` is false where the index holds more than the read took, or a record a newer release wrote was skipped, so
 * `count` is then a floor. A store that does not answer, or a record this build cannot read, is `{ unreachable: true }`:
 * never a count of none. Reads only.
 */
export async function countOpenQuestions({ redis, index, configDigest, entries = null, limit = OPEN_QUESTIONS_MAX, prefix } = {}) {
  if (!Number.isSafeInteger(index) || typeof configDigest !== "string") return { unreachable: true };
  try {
    const store = makeQuestionStore({ redis, ...(typeof prefix === "string" ? { prefix } : {}) });
    // Issue #1166: a trigger asks skills' questions only, so the read takes the skills' bound, never a resident's page.
    const byKind = await store.openIdsByKind({ skills: limit, residents: 1 });
    if (!byKind.ok) return { unreachable: true };
    const listed = byKind.skills;
    const got = await store.readMany(listed.ids);
    if (!got.ok) return { unreachable: true };
    let count = 0;
    let skipped = 0;
    for (const record of got.records.values()) {
      if (record?.newer === true) skipped += 1;
      else if (record?.state === "open" && (entries === null ? record.triggerIndex === index && record.configDigest === configDigest : askerEntryOf(record, entries)?.index === index)) count += 1;
    }
    return { count, complete: skipped === 0 && (listed.total ?? 0) <= listed.ids.length };
  } catch {
    return { unreachable: true };
  }
}

/** The most parked approval requests of one trigger the edit preview reads (issue #1141). */
export const PARKED_APPROVALS_MAX = 200;

/**
 * Issue #1141: how many parked approval requests of trigger `index` a change cancels. A pending request carries no expiry
 * of its own, so which ones can be seen depends on where it is listed:
 *
 *   - `deadlines` (`{ ids, whole }` off the approval store's deadline index, or null): read where the entry as it stands
 *     sets `gateTimeout`. Every request that entry keeps was parked under its approval digest, which holds the deadline,
 *     so each sits in that index until it is decided: the count is whole when the index was read whole.
 *   - `runs`: the parked runs the console read (the wide window, Needs you's own read: a run ended
 *     `awaiting-approval` names its request). Without a deadline this is the only list, and a run record is pruned long
 *     before its request ends, so such a count is never whole: it is `kept`, the requests those runs name.
 *
 * Each request named (at most `limit`) is read by id; it counts while it is pending, still this trigger's (its initiating
 * job's matched index) and `judgeRequest` (`makeParkedApprovalJudge`) says the change cancels it. `{ count, complete,
 * kept? }`: `complete` is false where the index was cut or unread, more requests were named than read, or one could not
 * be read or judged, so `count` is then a floor. A store that does not answer is `{ unreachable: true }`: never a count
 * of none. Reads only.
 */
export async function countParkedApprovals({ runs, deadlines = null, index, store, judgeRequest, limit = PARKED_APPROVALS_MAX } = {}) {
  if (!Number.isSafeInteger(index) || !Array.isArray(runs) || typeof judgeRequest !== "function" || typeof store?.read !== "function") return { unreachable: true };
  try {
    const named = runs.filter((r) => r?.outcome === "completed" && r.reason === "awaiting-approval" && r.triggerIndex === index).map((r) => approvalRecordOf(r.approval)?.requestId);
    const ids = [...new Set([...named, ...(Array.isArray(deadlines?.ids) ? deadlines.ids : [])].filter((id) => typeof id === "string"))];
    let complete = deadlines !== null && deadlines.whole === true && ids.length <= limit;
    const got = await Promise.all(ids.slice(0, limit).map((id) => store.read(id)));
    if (got.some((read) => read?.error)) return { unreachable: true };
    let count = 0;
    for (const read of got) {
      if (read?.ok !== true) { complete = false; continue; }
      const request = read.request;
      if (!request || request.state !== "pending" || request.resumeJob?.trigger?.matched?.index !== index) continue;
      const verdict = await judgeRequest(request);
      if (verdict === "cancels") count += 1;
      else if (verdict !== "keeps") complete = false;
    }
    return { count, complete, ...(deadlines === null ? { kept: true } : {}) };
  } catch {
    return { unreachable: true };
  }
}

/**
 * The approval store's deadline index, read only (issue #1141): `{ ids, whole }`, at most `limit` ids of the requests
 * with a deadline (every host's, earliest first), `whole` where the index holds no more. Throws where Valkey does not
 * answer, which the caller reads as an index not read.
 */
export async function readApprovalDeadlines(redis, limit = PARKED_APPROVALS_MAX) {
  const [ids, total] = await Promise.all([redis.zrange(APPROVAL_DUE_KEY, 0, limit - 1), redis.zcard(APPROVAL_DUE_KEY)]);
  return { ids: Array.isArray(ids) ? ids : [], whole: Number.isSafeInteger(total) && total <= limit };
}

/**
 * A question's view on a console row (issue #917): the record's public fields and its fixed cue words, or the state a
 * surface says when it cannot read one (`unreachable`, `unknown` for a record gone or never written, `newer` for one a
 * newer release wrote, which is shown and never cleared). With `asked` (a run's own question fact) the state is the one
 * that run reads (`questionStateForRun`): `asked-again` once the record's current ask is a later run's. `main` names the
 * automation whose test of main asked it (issue #1581), so that its answers are said for what they do.
 */
export function questionViewOf(record, asked = null) {
  if (record && record.newer !== true && typeof record.id === "string") {
    // Issue #1166: a resident's question names its resident, and no item or run.
    return { id: record.id, state: asked ? questionStateForRun(record, asked) : record.state, ...(typeof record.resident === "string" ? { resident: record.resident } : {}), runs: Array.isArray(record.runs) ? [...record.runs] : [], mode: record.mode, cue: record.cue, cueWords: questionCueWords(record.cue), options: record.options, ...(Array.isArray(record.choiceKeys) ? { choiceKeys: [...record.choiceKeys] } : {}), ...(record.todo ? { todo: { ...record.todo } } : {}), askCount: record.askCount, generation: record.generation, ...(record.same?.to === record.generation && Number.isSafeInteger(record.same?.from) ? { sameFrom: record.same.from } : {}), askedRunId: record.askedRunId, askedAt: record.askedAt, firstAskedAt: record.firstAskedAt ?? record.askedAt, ...(Number.isSafeInteger(record.openedAt) ? { openedAt: record.openedAt } : {}), expiresAt: record.expiresAt, ...(record.returned ? { returned: { ...record.returned } } : {}), ...(record.unsaved === true ? { unsaved: true } : {}), ...(typeof record.main === "string" ? { main: record.main } : {}), ...(record.review === true ? { review: true } : {}), ...(record.answer ? { answer: { ...record.answer } } : {}), ...(record.closed ? { closed: { ...record.closed } } : {}) };
  }
  const state = record?.newer === true ? "newer" : asked?.state ?? "unknown";
  return { id: asked?.id ?? record?.id ?? null, state, mode: asked?.mode ?? null, cue: asked?.cue ?? null, cueWords: questionCueWords(asked?.cue) };
}

/**
 * The ids of the questions that a run of a skill that reviews asked (issue #1884), by what is stored of each. Judged here, where the record
 * is: a page's question names no skill.
 */
const questionsOfReviews = (questions, flows) => new Set([...(questions?.records instanceof Map ? questions.records.values() : []), ...(Array.isArray(questions?.open) ? questions.open : [])].filter((record) => isReviewRun({ flow: record?.flow }, flows)).map((record) => record.id));

/**
 * How the approval requests `ids` stand (issue #1357): `{ standings }`, id to `{ state, at, person, released?, lost? }`, `at` when it was
 * decided or ended, `carried` true for a change to protected files the worker carries on by itself (issue #1571), `person` true where a person ended it (`APPROVAL_END_PREFIX`), `released` that its answer's job was gone then, and `lost` true where the job that took its
 * decision is gone, so that it waits for a person again, or `{ unreachable }` where the store did not answer for one of them. A request gone, or that this release cannot read, is left out. States and times, no word
 * of a request. Never throws.
 *
 * Issue #1309: with the list of open requests the workers keep (`open`, the newest `APPROVALS_OPEN_READ`), whatever the run history
 * still holds: `open` is what each that waits is, its item, its action, its run and when it was asked, no word of it, and `more` how
 * many the list holds past what was read.
 */
export async function readApprovalStandings({ redis, ids: asked, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
  try {
    const store = makeApprovalStore({ redis });
    const changes = makeProtectedChangeStore({ redis });
    const listed = await withTimeout(store.open(), timeoutMs, null);
    if (listed?.ok !== true) return { unreachable: "the approval requests could not be read" };
    const ids = [...new Set([...asked, ...listed.requestIds])];
    const one = async (id) => { const read = await store.read(id); return read.ok && read.request ? { ...read, taken: await store.taken(read.request), undone: await changeUndone(read.request, changes) } : read; };
    const got = await withTimeout(Promise.all(ids.map(one)), timeoutMs, null);
    if (got === null || got.some((read) => read?.error !== undefined || read?.taken?.error !== undefined)) return { unreachable: "the approval requests could not be read" };
    const at = (r) => [r.endedAt, r.decision?.at].find(Number.isSafeInteger) ?? null;
    // Issue #1571: which items an approval holds, and where it stands, for the questions whose answer it has to go before.
    const holds = new Map(got.flatMap((read) => { const first = read?.ok && read.request ? approvalFirstOf(read.request, { lost: read.taken.gone === true, undone: read.undone }) : null; return first === null ? [] : [[approvalTargetKey(read.request), first]]; }));
    return { holds, standings: new Map(got.flatMap((read, i) => (read?.ok && read.request ? [[ids[i], { state: read.request.state, at: at(read.request), person: read.request.state === "finished" && String(read.request.jobId ?? "").startsWith(APPROVAL_END_PREFIX), ...(approvalCarried(read.request) ? { carried: true } : {}), ...backSince(read.request), ...(Number.isSafeInteger(read.request.endedAt) ? { released: true } : {}), ...(read.taken.gone === true ? { lost: true } : {}) }]] : []))), open: got.flatMap((read, i) => (read?.ok && read.request && (read.request.state === "pending" || read.taken?.gone === true) ? [openApprovalOf(ids[i], read.request)] : [])), more: listed.more };
  } catch {
    return { unreachable: "the approval requests could not be read" };
  }
}

/**
 * Issue #1571: what has to be over before each open question can be answered, `Map(id -> { change, state })`, from the two reads the parked rows
 * are made of: an approval on the same item that is not over, for a question whose answer, or a To do whose report, starts a run it holds back. None for one
 * whose sandbox waits paused and takes the answer itself, or where that could not be read: its planner asks again.
 */
export async function firstOfQuestions({ redis, questions, approvals, timeoutMs = FLEET_READ_TIMEOUT_MS }) {
  const held = [...(questions?.starts ?? [])].flatMap(([id, q]) => { const first = approvals?.holds?.get(q.item); return first === undefined ? [] : [[id, q, first]]; });
  if (held.length === 0) return new Map();
  const pauses = makeQuestionPauseStore({ redis });
  const asked = Promise.all(held.map(async ([id, q, first]) => (q.mode === "resume" || !["live", "unread"].includes(await pauses.standing(id, q.generation)) ? [[id, first]] : [])));
  return new Map((await withTimeout(asked, timeoutMs, []).catch(() => [])).flat());
}

/** Issue #1856: since when a change that came back waits for its person this time, `{ backAt }`, or nothing for a request that never did. */
const backSince = (request) => { const again = request.state === "pending" ? againOf(changeOf(request)) : null; return again === null ? {} : { backAt: again.at }; };

/** What a page may know of an open request by its own record: identifiers, its action and an instant, none of its words. */
const openApprovalOf = (requestId, r) => ({ requestId, jobId: r.runId, kind: r.kind, repo: r.repo, target: r.target, action: r.action, askedAt: r.createdAt, ...backSince(r) });

/** The parked approvals of `runs` whose request a person ended (issue #1357), `[{ jobId, kind, target, at, released? }]`. */
export function endedApprovalsOf(runs, approvals) {
  return (Array.isArray(runs) ? runs : []).flatMap((r) => {
    const standing = r?.reason === "awaiting-approval" ? approvals?.standings?.get(approvalRecordOf(r.approval)?.requestId) ?? null : null;
    return standing?.person === true && typeof r.kind === "string" && typeof r.target === "string" ? [{ jobId: r.jobId ?? null, kind: r.kind, target: r.target, at: standing.at, ...(standing.released === true ? { released: true } : {}) }] : [];
  });
}

/**
 * Issue #1461: since when an open question has waited, by its record's (or its view's) own times: since it opened under its
 * key (`openedAt`, set when the record opens or opens again and never by a re-ask), else since it was first asked
 * (`firstAskedAt`, kept for the record's whole life), whichever is later, else its latest ask. Each only where it is a time
 * no later than the latest ask. A resident rewords a question by asking it again under the same key, which moves `askedAt`
 * alone: by that time three questions first asked two days before read as asked today, and every failed job of those two
 * days came before them in Needs you. A flow's run that asks a question its item already has open does the same. `openedAt`
 * and not `firstAskedAt` alone, since a question answered and then asked again under its key opens again: it did not wait for
 * a person in between.
 */
export function questionOpenSince(record) {
  const asked = record?.askedAt;
  const known = [record?.openedAt, record?.firstAskedAt].filter((v) => Number.isSafeInteger(v) && Number.isFinite(asked) && v <= asked);
  return known.length === 0 ? asked : Math.max(...known);
}

/**
 * Issue #1461: the open questions of automations that are always on that name an item on a forge, for the lanes
 * (`readWorkLanes`' `questions`): `[{ id, item, since, project }]`, `item` the reference as the work records spell one (lower
 * case, `WORK_FORGE_ITEM_RE`), `since` when it opened (`questionOpenSince`), `project` the one the projects file puts its
 * repository in (a member matched ignoring case, as a roadmap matches one), else null. From `readOpenQuestions`' answer,
 * whose `residentItems` holds the items apart from the records' public view; nothing of the record but its id, its item and
 * its times. A store that did not answer names none.
 */
export function residentAsksOf(questions, projects = null) {
  if (questions === null || typeof questions !== "object" || questions.unreachable || !(questions.residentItems instanceof Map)) return [];
  const members = (Array.isArray(projects) ? projects : []).map((p) => ({ id: p?.id, members: (Array.isArray(p?.members) ? p.members : []).filter((m) => typeof m === "string").map((m) => m.toLowerCase()) })).filter((p) => typeof p.id === "string" && PROJECT_ID_RE.test(p.id));
  const out = [];
  for (const record of Array.isArray(questions.open) ? questions.open : []) {
    if (record?.mode !== "page" || typeof record.resident !== "string" || record.state !== "open") continue;
    const item = questions.residentItems.get(record.id);
    if (typeof item !== "string") continue;
    const repo = item.slice(0, item.search(/[#!][0-9]+$/));
    out.push({ id: record.id, item, since: questionOpenSince(record), project: members.find((p) => p.members.includes(repo))?.id ?? null });
  }
  return out;
}

/**
 * The parked runs in `runs` (issue #641; REQ-AWAIT-INPUT, issue #625): a run that ended `completed` with reason
 * `awaiting-input` asked a person a question. `[{ target, kind, jobId, project, parkedAt, waitingSince?, ageMs, answered, chainCount }]`,
 * newest first, `project` the record's (what money and limits were charged to, issue #737) when it is a project id
 * (`PROJECT_ID_RE`), else null. PURE over the runs it is handed, apart from the optional session-store read.
 *
 * `answered` is the rule the processor implies and nothing records: a LATER run on the same kind + target (an answer is
 * a new delivery on the same issue, which resumes the parked transcript), the target compared as `targetKeyOf` says. `chainCount` is the session store's
 * `resume-chain` counter for the run's re-derived key when `sessionsDir` is on this host and the key has a directory,
 * else null ("unknown"), never 0 for a store this host cannot see. `unansweredOnly` drops the answered runs BEFORE that
 * read, so a caller that shows only the waiting ones (the fleet reader) pays no fs call for a run nobody waits on.
 *
 * ISSUE #917, THE STORE FIRST. A run whose record names a question (`question.id`) is answered exactly when its question
 * record is no longer open or its current ask is no longer this run's (`questionStateForRun`: asked again by a later run
 * of the chain), never by an unrelated later run, so an unrelated run on the item cannot clear it; its row
 * carries the record's view (`question`, with its fixed cue words). `questions` is `readOpenQuestions`' answer: when it
 * is missing or `unreachable` such a run's `answered` is null and its question's state `unreachable`, never the later-run
 * rule; a record gone is `unknown` while the run is younger than the record's own lifetime, and answered after it. A
 * legacy run (no question id) keeps the later-run rule. An approval (issue #1357, `approvals` is `readApprovalStandings`'
 * answer) waits while its request is pending, whatever ran on the item since, and no longer once it finished; one whose
 * request is gone keeps the later-run rule, and one a later run would clear while the store did not answer is `null`. Then every OPEN FRESH-mode question is a row of its own (its
 * asking run completed, so no run is parked for it): `jobId` the run that asked, `parkedAt` the ask, `project` the asking
 * run's when the window holds it. Resume-mode questions come from their runs, so no row is listed twice. An OPEN
 * resident's question (issue #1166, mode `page`) is a row of its own too, with `resident` its name and no target, run or
 * project: a resident asked it on its living page. Its `parkedAt` is when it opened under its key (`questionOpenSince`,
 * issue #1461): a resident that rewords it asks it again.
 *
 * ISSUE #1461, A QUESTION WAITS SINCE IT OPENED. A question's row whose open record this read holds carries `waitingSince`,
 * when it has waited for a person since: when the record opened under its key (`questionOpenSince`), no later than the
 * run's own time; a row whose record was not read has none, and its run's time is all there is. A flow that asks a question
 * its item already has open (another run, the same key) moves the record's `askedAt` alone, and `ageMs` runs from
 * `waitingSince`. Its `parkedAt` stays its run's, the time its asking run parked or asked, since what checks the run itself
 * reads that: the lookup of a run gone from the history (`askingRunOf`, through `parkedAnswerCheck`'s `endedAt`) finds the
 * run by when it asked, and a resume park is its own run's. Needs you's order, its Asked time, a lane's time and a
 * roadmap's read `waitingSinceOf`. An approval waits since its run parked and has no `waitingSince`, but for a proposed change that
 * came back to its person (issue #1856): that waits since it did.
 *
 * ISSUE #1309, EVERY REQUEST THAT WAITS HAS A ROW. The run that asked leaves the run history long before its request ends, and the
 * request goes on holding its item; so an open question or approval no run of `runs` gave a row is one of its own, off its own
 * store: `unlisted: true`, the item, the run's id and when it asked, and the project `projects` puts its repository in now. The window
 * is the newest runs, kept a while, so a run it does not hold may have ended a second ago or be past it: whether it LEFT the history
 * is its own record's to say, read by its id where the request is drawn (`parkedAnswerCheck`). What only the run's record said (its flow, its cost, how urgent it called it) is not there, and is never made up.
 */
export function readParkedRuns({ runs, now = Date.now(), sessionsDir = null, fs = nodeFs, unansweredOnly = false, questions = null, approvals = null, projects = null } = {}) {
  const list = Array.isArray(runs) ? runs.filter((r) => r && typeof r === "object" && r.purpose !== "answer-draft") : [];
  const nowMs = typeof now === "function" ? now() : now;
  const latest = new Map(); // kind + target (`targetKeyOf`) -> the newest run's instant
  for (const r of list) {
    if (typeof r.target !== "string" || typeof r.kind !== "string") continue;
    const k = targetKeyOf(r.kind, r.target);
    const at = runAt(r);
    if (!latest.has(k) || at > latest.get(k)) latest.set(k, at);
  }
  const out = [];
  const storeRead = questions !== null && typeof questions === "object" && !questions.unreachable && questions.records instanceof Map;
  for (const r of list) {
    if (r.outcome !== "completed" || !["awaiting-input", "awaiting-approval"].includes(r.reason)) continue;
    const at = runAt(r);
    const known = typeof r.target === "string" && typeof r.kind === "string";
    const asked = r.reason === "awaiting-input" ? questionRecordOf(r.question) : null;
    let answered;
    let question = null;
    // Issue #1461: when the record this read holds says its question opened, where it still waits on this run.
    let opened = null, backAt = null;
    if (asked !== null) {
      const record = storeRead ? questions.records.get(asked.id) : undefined;
      if (!storeRead) {
        answered = null;
        question = questionViewOf(null, { ...asked, state: "unreachable" });
      } else if (record === null || record === undefined) {
        answered = Number.isFinite(at) && Number.isFinite(nowMs) && nowMs - at < QUESTION_FINISHED_TTL_MS ? null : true;
        question = questionViewOf(null, { ...asked, state: "unknown" });
      } else if (record.newer === true) {
        answered = null;
        question = questionViewOf(record, asked);
      } else {
        // Waiting only while the record is open AND its current ask is this run's: a resume chain that asked again (or a
        // re-ask under the same key) leaves one waiting row, the newest asker's.
        question = questionViewOf(record, asked);
        answered = question.state !== "open";
        if (!answered) opened = questionOpenSince(record);
      }
    } else {
      answered = known && Number.isFinite(at) && latest.get(targetKeyOf(r.kind, r.target)) > at;
      // Issue #1357: an approval follows its request. While that is pending, no later run on the item answered it: each was
      // refused over it, and so each is over one whose answer's job is gone. Once it finished, nobody is waited on, whether or
      // not a run came after.
      const requestId = r.reason === "awaiting-approval" ? approvalRecordOf(r.approval)?.requestId ?? null : null;
      const standing = approvals?.standings instanceof Map && requestId !== null ? approvals.standings.get(requestId) ?? null : null;
      if (standing?.state === "pending" || standing?.lost === true) answered = false;
      // Issue #1571: an approved change is put on its branch and waits for its checks, with no job and nobody to ask.
      else if (standing?.state === "finished" || standing?.carried === true) answered = true;
      else if (answered && requestId !== null && approvals?.unreachable) answered = null;
      backAt = standing?.backAt ?? null;
    }
    if (answered === true && unansweredOnly) continue;
    // A question waits since it opened, never after its own run parked: a run that asks what its item already has open is the
    // newest asker, and `at` stays its time. Where no record was read, its run's time is all there is.
    // A change that came back waits since then (issue #1856): its person had answered, and it was not theirs in between.
    const since = backAt ?? (Number.isFinite(opened) && Number.isFinite(at) ? Math.min(opened, at) : null);
    out.push({
      target: typeof r.target === "string" ? r.target : null,
      kind: typeof r.kind === "string" ? r.kind : null,
      jobId: r.jobId ?? null,
      project: typeof r.project === "string" && PROJECT_ID_RE.test(r.project) ? r.project : null,
      parkedAt: Number.isFinite(at) ? at : null,
      ...(since !== null ? { waitingSince: since } : {}),
      ageMs: Number.isFinite(at) && Number.isFinite(nowMs) ? Math.max(0, nowMs - (since ?? at)) : null,
      answered,
      ...(r.reason === "awaiting-approval" ? { reason: r.reason, approval: approvalRecordOf(r.approval) } : {}),
      ...(question !== null ? { question } : {}),
      // Issue #1292: the request's priority and counts as the run record keeps them (#1238, `requestRecordOf`): closed
      // words and integers, no text. Only where the record has them, so a row of an older runner is as it was.
      ...(requestRecordOf(r.request) ? { request: requestRecordOf(r.request) } : {}),
      chainCount: readChainCount(sessionsDir, sessionKeyOfRecord(r), fs),
    });
  }
  if (storeRead) {
    const byJob = new Map(list.map((r) => [r.jobId, r]));
    for (const record of Array.isArray(questions.open) ? questions.open : []) {
      if (record.mode === "page" && typeof record.resident === "string") {
        // Issue #1461: it waits since it opened under its key, however often the resident reworded it since.
        const since = questionOpenSince(record);
        // `questionId` beside its view: an agent's copy of a page keeps a request's ids and never its view (`agent-read.mjs`), and
        // the board finds the task it asks on by it (issue #1461).
        // Issue #1495: its request's priority and counts, as a run's row carries its request's (`requestRecordOf`), so Needs you
        // orders it by its priority for every role.
        out.push({ target: null, kind: null, jobId: null, resident: record.resident, questionId: record.id, project: null, parkedAt: since, waitingSince: since, ageMs: Number.isFinite(nowMs) ? Math.max(0, nowMs - since) : null, answered: false, question: questionViewOf(record), ...(requestRecordOf(record.request) ? { request: requestRecordOf(record.request) } : {}), chainCount: null });
        continue;
      }
      if (record.mode !== "fresh") continue;
      const asking = byJob.get(record.askedRunId) ?? null;
      // Issue #1461: `parkedAt` the newest ask, its asking run's; it waits since it opened, however often a flow asked it since.
      const since = questionOpenSince(record);
      out.push({
        target: targetFor(record.kind, record),
        kind: record.kind,
        jobId: record.askedRunId,
        // Issue #1567: a run whose sandbox waits paused is not over, so it has no record yet: its item says its project, as for a question
        // whose run is on no list, and the question itself says what it asks.
        project: record.kind === "local" ? record.repo : asking === null ? projectOf({ kind: record.kind, repo: record.repo, target: record.target }, projects ?? []) : typeof asking.project === "string" && PROJECT_ID_RE.test(asking.project) ? asking.project : null,
        parkedAt: record.askedAt,
        waitingSince: since,
        ageMs: Number.isFinite(nowMs) ? Math.max(0, nowMs - since) : null,
        answered: false,
        question: questionViewOf(record),
        ...(requestRecordOf(asking?.request ?? record.request) ? { request: requestRecordOf(asking?.request ?? record.request) } : {}),
        chainCount: null,
      });
    }
  }
  const waits = { questions: new Set(), approvals: new Set() };
  for (const row of out) if (row.answered !== true) { if (row.question?.id) waits.questions.add(row.question.id); if (row.approval?.requestId) waits.approvals.add(row.approval.requestId); }
  // `parkedAt` is when the run asked, which the lookup of that run reads (`askingRunOf`); a question's age runs from when it opened.
  const gone = (record, askedAt, jobId, over, since = askedAt) => out.push({
    target: targetFor(record.kind, record), kind: record.kind, jobId, project: record.kind === "local" ? record.repo : projectOf({ kind: record.kind, repo: record.repo, target: record.target }, projects ?? []),
    parkedAt: askedAt, ageMs: Number.isFinite(nowMs) ? Math.max(0, nowMs - since) : null, answered: false, unlisted: true, ...over, chainCount: null,
  });
  if (storeRead) for (const record of Array.isArray(questions.open) ? questions.open : []) if (record.mode !== "page" && !waits.questions.has(record.id)) { const since = questionOpenSince(record); gone(record, record.askedAt, record.askedRunId, { waitingSince: since, question: questionViewOf(record) }, since); }
  for (const r of Array.isArray(approvals?.open) ? approvals.open : []) if (!waits.approvals.has(r.requestId)) gone(r, r.askedAt, r.jobId, { ...(Number.isSafeInteger(r.backAt) ? { waitingSince: r.backAt } : {}), reason: "awaiting-approval", approval: approvalRecordOf({ requestId: r.requestId, action: r.action }) }, r.backAt ?? r.askedAt);
  out.sort((a, b) => (b.parkedAt ?? -Infinity) - (a.parkedAt ?? -Infinity));
  return out;
}

/**
 * `PI_SECRET_PROFILES` as this deployment's `.env` (or pi's environment) sets it, read for display (issue #712):
 * `{ profiles: { name: path }, malformed, seen }`. The worker's own parser (`parseSecretProfiles`, imported), which
 * refuses to BOOT on a malformed value, so `malformed` is said rather than any half of it being shown as declared;
 * `seen` is whether the variable is visible here at all, since unset in what the panel reads (no pointer, or a `.env`
 * without the line) is not proof the worker's host declares none.
 */
export function envSecretProfiles(raw) {
  const seen = typeof raw === "string";
  try {
    return { profiles: { ...parseSecretProfiles(raw) }, malformed: false, seen };
  } catch {
    return { profiles: {}, malformed: true, seen };
  }
}

/** The secret profiles' NAMES in a settings view (`readSettingsView`), sorted; never a resolver path. */
export function secretProfileNames(settingsView) {
  const profiles = settingsView?.overlay?.secretProfiles;
  if (profiles === null || typeof profiles !== "object" || Array.isArray(profiles)) return [];
  // The worker's profile-name charset (secret-profiles.mjs): a key outside it is not a profile the worker loads.
  return Object.keys(profiles).filter((n) => /^[A-Za-z0-9._-]{1,64}$/.test(n)).sort();
}

/**
 * Where an overlay resolver at `path` stands against PI_SECRET_RESOLVER_ROOTS, by the worker's own rule (secrets.mjs:
 * the resolver's REALPATH against the roots AS WRITTEN, never resolved), judged on THIS host (issue #712):
 * `{ status, roots, real? }`, `status` one of `unseen` (the variable is not visible here, which is not proof the
 * worker's host has none), `empty` (set and empty: the worker refuses every overlay resolver), `unresolved` (this host
 * cannot resolve the path: an error with a `code`, so only the worker can judge it), `inside` or `outside`. Any other
 * error is a fault, not an answer, and is rethrown. The ONE rule `resolverRootsJudgement` (write-plans.mjs, the add's
 * pre-confirm check) and the profiles view (`secretProfilesView`) both read, so the view never calls inside what the
 * add refuses.
 */
export function resolverRootsStatus(path, env, fs = nodeFs) {
  if (typeof env?.PI_SECRET_RESOLVER_ROOTS !== "string") return { status: "unseen", roots: [] };
  const roots = delimitedList(env.PI_SECRET_RESOLVER_ROOTS);
  if (roots.length === 0) return { status: "empty", roots };
  const real = realPathOrNull(path, fs);
  if (real === null) return { status: "unresolved", roots };
  return { status: withinRoots(real, roots) ? "inside" : "outside", roots, real };
}

/** `fs.realpathSync(p)`, or null for an error with a `code` (not there, or not this host's); any other error is rethrown. */
export function realPathOrNull(p, fs = nodeFs) {
  // STRICT on the seam: an fs without realpath is a wiring fault, and it throws here (a TypeError has no `code`), so the
  // add's pre-confirm judgement can never fail open on it. Only the profiles view tolerates it, per row.
  try {
    return fs.realpathSync(p);
  } catch (error) {
    if (typeof error?.code === "string") return null;
    throw error;
  }
}

/**
 * The secret-resolve refusals a run record can carry (processor.mjs, the `run.secrets` resolve), so the profiles view
 * can tell "the resolve refused" from "the run ended elsewhere". `secret-name-reserved`, `secret-unresolved` and
 * `secret-resolver-unreachable` are also the project bundle read's (issue #704), which runs after the profile's, so on a
 * bundled run those three may be the bundle's: the view says so then (`BUNDLE_SHARED_REASONS`, `last.bundled`), never
 * pinning the refusal on the profile alone.
 */
export const SECRET_RESOLVE_REASONS = Object.freeze(["secret-profile-unknown", "secret-profile-ambiguous", "secret-name-reserved", "secret-unresolved", "secret-resolver-unreachable"]);

/** The three of those the project bundle's read reuses (processor.mjs, issue #704), said as either's on a bundled run. */
export const BUNDLE_SHARED_REASONS = Object.freeze(["secret-name-reserved", "secret-unresolved", "secret-resolver-unreachable"]);

/** The most trigger indices and projects a profile row lists; the rest are counted. */
const PROFILE_USES_MAX = 16;

/**
 * The secret profiles view (issue #712): one row per profile a source declares or a trigger names, sorted by name, or
 * null when there is none (so every surface renders what it did before). Each row:
 *   - `name`;
 *   - `source`: `env` (PI_SECRET_PROFILES), `overlay` (the settings file's `secretProfiles`), `ambiguous` (both: the
 *     worker refuses every secrets job, secret-profiles.mjs `mergeSecretProfiles`), or `undeclared` (a trigger names it
 *     and neither visible source declares it; `envSeen` says whether that can be known);
 *   - `roots`: an overlay row's `resolverRootsStatus(...).status`, else null (an env resolver is not bounded by roots);
 *   - `triggers`: the raw indices of the triggers whose jobs resolve through it (`run.secretsProfile`, or the implicit
 *     `default` when `run.secrets` is set: secrets.mjs' own rule), at most `PROFILE_USES_MAX`, `triggersMore` the rest;
 *   - `projects`: the projects those triggers' jobs belong to (a cron trigger's folder through the worker's
 *     `projectOf`), `anyRepo` whether a webhook trigger uses it (its jobs may land in any project);
 *   - `last`: the newest run in `runs` that recorded this profile (`secretsProfile`, the worker's rebuild), `{ jobId,
 *     at, outcome, reason }`: `outcome` is `refused` (a `SECRET_RESOLVE_REASONS` member), `resolved` (a container ran,
 *     which only a passed resolve allows) or `not-reached` (the run ended before a container, and the record cannot say
 *     whether the resolve ran); null when no run in view recorded it;
 *   - `hosts`: the live hosts whose registry row advertises `s:<name>` (`hostRowOf`'s `caps`), `hostsUnknown` how many
 *     rows publish no capability list at all (`capsSeen` false: an older worker).
 * NEVER a path on a row: the console and the panel are names-only for resolvers (REQ-OPERATOR-CONSOLE-SCREENS (g)), and
 * `/dispatch secrets list` prints the paths itself from the two sources. Never a reference or a value, and nothing is
 * resolved: the realpath is the add's own check, on this host.
 */
export function secretProfilesView({ triggers = null, settings = null, env = {}, projects = null, runs = [], hosts = null, hostsUnreadable = false, hostsReadInPart = false, fs = nodeFs } = {}) {
  const fromEnv = envSecretProfiles(env?.PI_SECRET_PROFILES);
  const raw = settings?.overlay?.secretProfiles;
  const overlay = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const overlayNames = secretProfileNames(settings).filter((n) => typeof overlay[n] === "string");
  const entries = Array.isArray(triggers?.triggers) ? triggers.triggers : [];
  const projectList = Array.isArray(projects?.projects) ? projects.projects : null;
  const usedBy = new Map();
  for (const t of entries) {
    if (!Number.isInteger(t?.index) || !(t.secrets > 0)) continue;
    const name = typeof t.secretsProfile === "string" && t.secretsProfile !== "" ? t.secretsProfile : "default";
    if (!/^[A-Za-z0-9._-]{1,128}$/.test(name)) continue;
    if (!usedBy.has(name)) usedBy.set(name, []);
    usedBy.get(name).push(t);
  }
  const names = [...new Set([...Object.keys(fromEnv.profiles), ...overlayNames, ...usedBy.keys()])].sort();
  if (names.length === 0) return null;
  const recorded = (Array.isArray(runs) ? runs : [])
    .filter((r) => r !== null && typeof r === "object" && !Array.isArray(r) && Object.hasOwn(r, "secretsProfile") && recordSecretsProfile(r) !== null)
    .sort((a, b) => runAt(b) - runAt(a));
  // `hosts` null: this surface reads no registry (`/dispatch secrets list`), which is not "no host advertises it".
  const hostRows = Array.isArray(hosts) ? hosts : [];
  // Per row and tolerant, unlike the add's judgement: one resolver this host cannot judge (a fault, a bad seam) shows as
  // `unresolved` on its own row instead of failing the whole snapshot.
  const rootsOf = (path) => {
    try {
      return resolverRootsStatus(path, env, fs).status;
    } catch {
      return "unresolved";
    }
  };
  // The projects with a secret bundle: on such a run the bundle's read follows the profile's and reuses three of its
  // refusal reasons, so a refusal there is said as either's.
  const bundledProjects = new Set((Array.isArray(triggers?.secretBundles) ? triggers.secretBundles : []).map((b) => b?.project).filter((p) => typeof p === "string"));
  const rows = names.map((name) => {
    const inEnv = Object.hasOwn(fromEnv.profiles, name);
    const inOverlay = overlayNames.includes(name);
    const source = inEnv && inOverlay ? "ambiguous" : inEnv ? "env" : inOverlay ? "overlay" : "undeclared";
    const users = usedBy.get(name) ?? [];
    const projectIds = projectList === null ? [] : [...new Set(users.filter((t) => (t.type === "cron" || t.runKind === "local") && typeof t.folder === "string").map((t) => projectOf({ kind: "local", folder: t.folder }, projectList)).filter((p) => p !== null))].sort();
    const hit = recorded.find((r) => recordSecretsProfile(r) === name);
    const ran = hit ? Number.isInteger(hit.exitCode) || (hit.tokens !== null && typeof hit.tokens === "object") || hit.outcome === "completed" : false;
    const reason = hit && typeof hit.reason === "string" && /^[a-z0-9-]{1,64}$/.test(hit.reason) ? hit.reason : null;
    const token = `${CAP_SECRET}:${name}`;
    return {
      name,
      source,
      roots: inOverlay ? rootsOf(overlay[name]) : null,
      triggers: users.slice(0, PROFILE_USES_MAX).map((t) => t.index),
      ...namesOf(users.slice(0, PROFILE_USES_MAX)),
      triggersMore: Math.max(0, users.length - PROFILE_USES_MAX),
      projects: projectIds.slice(0, PROFILE_USES_MAX),
      projectsMore: Math.max(0, projectIds.length - PROFILE_USES_MAX),
      anyRepo: users.some((t) => !OWN_START_TYPES.includes(t.type)),
      last: hit ? { jobId: typeof hit.jobId === "string" ? hit.jobId : null, at: Number.isFinite(runAt(hit)) ? new Date(runAt(hit)).toISOString() : null, outcome: reason !== null && SECRET_RESOLVE_REASONS.includes(reason) ? "refused" : ran ? "resolved" : "not-reached", reason, bundled: BUNDLE_SHARED_REASONS.includes(reason) && (Object.hasOwn(hit, "bundle") || (typeof hit.project === "string" && bundledProjects.has(hit.project))) } : null,
      hosts: hostRows.filter((h) => Array.isArray(h?.caps) && h.caps.includes(token) && typeof h.name === "string").map((h) => h.name).sort(),
      hostsUnknown: hostRows.filter((h) => h?.capsSeen === false || !Array.isArray(h?.caps)).length,
    };
  });
  return { profiles: rows, envSeen: fromEnv.seen, envMalformed: fromEnv.malformed, rootsSeen: typeof env?.PI_SECRET_RESOLVER_ROOTS === "string", hostsSeen: Array.isArray(hosts) ? hostRows.length : null, hostsUnreadable: !Array.isArray(hosts) && hostsUnreadable === true, ...(Array.isArray(hosts) && hostsReadInPart === true ? { hostsReadInPart: true } : {}) };
}

/** A profile row's `source` in words, the same on every surface. */
export const PROFILE_SOURCE_TEXT = Object.freeze({
  env: "declared in PI_SECRET_PROFILES",
  overlay: "declared in the settings overlay",
  ambiguous: "Ambiguous: declared in both PI_SECRET_PROFILES and the settings overlay, so the worker refuses every secrets job",
  undeclared: "named by a trigger, declared in no source this view can see",
});

/** An overlay row's `roots` in words; no path, so the console and the panel can show it. */
export const PROFILE_ROOTS_TEXT = Object.freeze({
  inside: "its resolver's real path on this host is inside PI_SECRET_RESOLVER_ROOTS as written",
  outside: "its resolver's real path on this host is outside PI_SECRET_RESOLVER_ROOTS, so the worker refuses every job naming it",
  unresolved: "its resolver cannot be resolved on this host, so only the worker can judge it against PI_SECRET_RESOLVER_ROOTS (doctor --secrets)",
  unseen: "PI_SECRET_RESOLVER_ROOTS is not visible here, so the roots are the worker's to judge (doctor --secrets)",
  empty: "PI_SECRET_RESOLVER_ROOTS is set and empty, so the worker refuses every overlay resolver",
});

/**
 * The triggers of a row by what a person calls them (issue #1359), their names from the triggers file as the row was made
 * (`triggerNames`, by raw index, only the named ones): "Nightly docs (#2)", or the number alone.
 */
export function triggersCalled(indexes, row) {
  return indexes.map((i) => (typeof row?.triggerNames?.[i] === "string" ? `${row.triggerNames[i]} (#${rowNumber(i)})` : `#${rowNumber(i)}`));
}
/** `{ triggerNames }` of those display rows that have a name, or nothing: a row with none keeps the keys it had. */
const namesOf = (rows) => {
  const named = rows.filter((t) => automationNameProblem(t?.name) === null).map((t) => [t.index, t.name.trim()]);
  return named.length === 0 ? {} : { triggerNames: Object.fromEntries(named) };
};

/** A profile row's facts as short sentences, one per fact, for every surface (each scrubbed by the caller's renderer). */
export function secretProfileFacts(row, view = null) {
  if (row === null || typeof row !== "object") return [];
  const out = [PROFILE_SOURCE_TEXT[row.source] ?? PROFILE_SOURCE_TEXT.undeclared];
  if (row.source === "undeclared" && view?.envSeen === false) out[0] += " (PI_SECRET_PROFILES is not visible here)";
  if (row.roots !== null && Object.hasOwn(PROFILE_ROOTS_TEXT, row.roots)) out.push(PROFILE_ROOTS_TEXT[row.roots]);
  const trig = row.triggers.length > 0 ? `used by trigger${row.triggers.length + row.triggersMore === 1 ? "" : "s"} ${triggersCalled(row.triggers, row).join(", ")}${row.triggersMore > 0 ? ` and ${row.triggersMore} more` : ""}` : "used by no trigger";
  out.push(trig);
  if (row.projects.length > 0 || row.anyRepo) out.push(`projects: ${[...row.projects, ...(row.projectsMore > 0 ? [`${row.projectsMore} more`] : []), ...(row.anyRepo ? ["any (a webhook trigger)"] : [])].join(", ")}`);
  out.push(profileLastText(row.last));
  out.push(profileHostsText(row, view));
  return out;
}

/** "last resolve: refused (secret-unresolved) at <ISO>", or "no run in view recorded it". */
export function profileLastText(last) {
  if (last === null || typeof last !== "object") return "last resolve: no run in view recorded it";
  const at = last.at ? ` at ${last.at}` : "";
  if (last.outcome === "refused") return `last resolve: refused (${last.reason}${last.bundled ? ": the profile's or the project bundle's read" : ""})${at}`;
  if (last.outcome === "resolved") return `last resolve: resolved${at}`;
  return `last resolve: not reached, the run ended before a container${last.reason ? ` (${last.reason})` : ""}${at}`;
}

/** "served by: a, b", or why no host is named. */
export function profileHostsText(row, view = null) {
  // A registry read that failed this tick is not "no host": the rows last read may be stale, so none are named.
  if (view?.hostsUnreadable === true) return "served by: the host registry could not be read";
  // Read in part (issue #1062): the hosts read that advertise it, and that a host whose row did not answer may too.
  if (view?.hostsReadInPart === true) return `served by: ${row.hosts.length > 0 ? row.hosts.join(", ") : "none of the hosts read"} (the host registry was read in part, so a host whose row did not answer may serve it too)`;
  if (view?.hostsSeen === null) return "served by: the registry is not read here (the console's and the panel's profiles show the live hosts)";
  if (row.hosts.length > 0) return `served by: ${row.hosts.join(", ")}${row.hostsUnknown > 0 ? ` (${row.hostsUnknown} host(s) publish no capabilities)` : ""}`;
  if (view?.hostsSeen === 0) return "served by: no live host in the registry";
  return row.hostsUnknown > 0 ? `served by: no live host advertises it (${row.hostsUnknown} host(s) publish no capabilities)` : "served by: no live host advertises it";
}

// ---------------------------------------------------------------------------------------------------------------------
// Project secret bundles (issue #704, DES-PROJECT-SECRET-BUNDLES): the bundles view and a run's bundle facts, for the
// console, the `/dispatch` panel and `/dispatch secrets`. DISPLAY ONLY: nothing here resolves a bundle (doctor
// --secrets does, on the host that runs the jobs), and nothing here carries a value or a reference.
// ---------------------------------------------------------------------------------------------------------------------

/** The output formats a bundle resolver declares: the worker's own list, imported, never a copy. */
export { BUNDLE_FORMATS };

/** A bundle profile name's shape, the worker's (secret-profiles.mjs `PROFILE_NAME`). */
const BUNDLE_PROFILE_NAME = /^[A-Za-z0-9._-]+$/;

/**
 * `PI_SECRET_BUNDLES` as this deployment's `.env` (or pi's environment) sets it, read for display:
 * `{ profiles: { name: { path, format } }, malformed }`. The worker's own parser (`parseSecretBundleProfiles`, imported),
 * which refuses to BOOT on a malformed value (a relative path, a missing format, a name twice), so `malformed` is said
 * rather than any half of it being shown as declared.
 */
export function envBundleProfiles(raw) {
  try {
    return { profiles: { ...parseSecretBundleProfiles(raw) }, malformed: false };
  } catch {
    return { profiles: {}, malformed: true };
  }
}

/** The settings overlay's bundle profiles (`readSettingsView`), `{ name: { path, format } }`; `{}` when none or unreadable. */
export function overlayBundleProfiles(settingsView) {
  const v = settingsView?.overlay?.secretBundles;
  if (v === null || typeof v !== "object" || Array.isArray(v)) return {};
  const out = {};
  for (const name of Object.keys(v)) {
    const e = v[name];
    if (!BUNDLE_PROFILE_NAME.test(name) || e === null || typeof e !== "object" || typeof e.path !== "string") continue;
    Object.defineProperty(out, name, { value: { path: e.path, format: BUNDLE_FORMATS.includes(e.format) ? e.format : null }, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

/** The overlay's bundle profiles as a human reads them on their own host: names, formats and paths. */
export function renderBundleProfiles(bundles) {
  const names = Object.keys(bundles ?? {}).sort();
  if (names.length === 0) return "No bundle resolvers are declared in the settings overlay.";
  // The path through `scrubControls`: the overlay's validator holds it to a non-empty string, not to a charset.
  return ["Bundle resolvers (settings overlay):", ...names.map((n) => scrubControls(`  ${n}: ${bundles[n].path} (${bundles[n].format ?? "no format"})`))].join("\n");
}

/**
 * The bundles view (issue #704): one row per bundle the triggers file binds, or null when it binds none (so every
 * surface renders exactly what it did before the feature). Each row:
 *   - `id`, `project`, `profile`, `forkReviews`, `endpoints` (`normalizeSecretBundlesForDisplay`, never the `ref`);
 *   - `declared`: whether THIS deployment declares the profile, as the worker's lookup reads the two sources
 *     (`mergeSecretProfiles`): `env` (PI_SECRET_BUNDLES), `overlay` (the settings file's `secretBundles`), `ambiguous`
 *     (a name in both, which the worker refuses for EVERY bundle), `overlay-outside-roots` (an overlay path outside
 *     PI_SECRET_RESOLVER_ROOTS, lexically, said only when the panel can see the roots: `rootsSeen`), `env-malformed` (PI_SECRET_BUNDLES does not parse: the worker does not boot),
 *     `missing` (PI_SECRET_BUNDLES is visible and does not name it) or `unseen` (the panel cannot see PI_SECRET_BUNDLES); and `format`, the declared one or null. Another host may declare it
 *     differently: doctor judges each host, this reads the deployment this panel points at;
 *   - `projectKnown`: whether projects.json has the project (null when it cannot be read);
 *   - `optedOut`: the raw indices of the triggers whose jobs in this project run without it (`run.secretBundle:
 *     false`): a cron trigger whose folder is in the project, and every webhook trigger, which may fire on any repo;
 *   - `last`: the newest run in `runs` that recorded this bundle, `{ jobId, variables }` (names, rebuilt by the
 *     worker's `recordedBundle`), or null. Never resolved here: the names are what a run already held.
 * `byIndex` maps a trigger's raw index to `{ id, optedOut }`: the bundle a cron trigger's jobs hold (id null for a
 * trigger outside every bundled project or a webhook trigger, which belongs to no project until a repo does). Such a
 * webhook trigger has `maybe`: the bundles its jobs can get, by the repository of the event (issue #1742), which are those of
 * the projects with a repository on its forge, and none where it opted out.
 */
export function secretBundlesView({ triggers, settings = null, env = {}, projects = null, runs = [], fs = nodeFs } = {}) {
  const list = Array.isArray(triggers?.secretBundles) ? triggers.secretBundles : [];
  if (list.length === 0) return null;
  const fromEnv = envBundleProfiles(env?.PI_SECRET_BUNDLES);
  const fromOverlay = overlayBundleProfiles(settings);
  const ambiguous = Object.keys(fromOverlay).some((n) => Object.hasOwn(fromEnv.profiles, n));
  // Whether the panel sees PI_SECRET_RESOLVER_ROOTS at all (final review): unset in what it reads is not proof the
  // worker's host has no roots, so "outside the roots" is claimed only against roots the panel can see.
  const rootsSeen = typeof env?.PI_SECRET_RESOLVER_ROOTS === "string";
  // Whether the panel sees the worker's PI_SECRET_BUNDLES at all: unset in what it reads (no pointer, or a `.env`
  // without the line) is not proof the worker's host declares none, so "missing" is said only when it is visible.
  const envSeen = typeof env?.PI_SECRET_BUNDLES === "string";
  const projectList = Array.isArray(projects?.projects) ? projects.projects : null;
  const entries = Array.isArray(triggers?.triggers) ? triggers.triggers : [];
  const byProject = new Map(list.filter((b) => b.project !== null).map((b) => [b.project, b.id]));
  const byIndex = {};
  for (const t of entries) {
    if (!Number.isInteger(t?.index)) continue;
    // Issue #834: a cron run on a repository lands in the project its repository is in, as the worker finds it.
    const project = projectList === null ? null
      : OWN_START_TYPES.includes(t.type) && t.forge && typeof t.repository === "string" ? projectOf({ kind: t.forge, repo: t.repository }, projectList)
      : (t.type === "cron" || t.runKind === "local") && typeof t.folder === "string" ? projectOf({ kind: "local", folder: t.folder }, projectList) : null;
    const id = project !== null ? (byProject.get(project) ?? null) : null;
    // An opt-out is said only where it decides something (review L5): a cron trigger in a bundled project, or a webhook
    // trigger, whose jobs may land in any bundled project; a cron trigger outside every bundled project opts out of nothing.
    // Issue #1742: the bundles a job on a forge's event can get by its repository. None for what a watch rule starts (the worker gives a job with
    // no event of a forge no bundle), nor for a resumable run, which it refuses one; and with no projects file no repository is in a project.
    const byEvent = !OWN_START_TYPES.includes(t.type) && t.type !== "watch" && t.runKind !== "local" && t.resume !== true;
    const maybe = !byEvent || t.secretBundle === false ? [] : list.filter((b) => b.project !== null
      && (projectList ?? []).some((p) => p?.id === b.project && Array.isArray(p.members) && p.members.some((m) => typeof m === "string" && m.startsWith(`${t.forge ?? "github"}:`)))).map((b) => b.id);
    byIndex[t.index] = { id, ...(maybe.length > 0 && { maybe }), optedOut: t.secretBundle === false && ((!OWN_START_TYPES.includes(t.type) && t.runKind !== "local") || id !== null), cron: OWN_START_TYPES.includes(t.type) || t.runKind === "local" };
  }
  const recorded = (Array.isArray(runs) ? runs : [])
    .map((r) => ({ r, b: r && typeof r === "object" ? recordedBundle(r.bundle) : null }))
    .filter((x) => x.b !== null)
    .sort((x, y) => runAt(y.r) - runAt(x.r));
  const bundles = list.map((b) => {
    const inEnv = b.profile !== null && Object.hasOwn(fromEnv.profiles, b.profile);
    const inOverlay = b.profile !== null && Object.hasOwn(fromOverlay, b.profile);
    // A symlink crosses the roots in either direction (/tmp on macOS is a common example), so neither lexical yes
    // nor lexical no says what the worker will do. Use the profile view's realpath rule; another host's unresolved
    // path stays unknown, never a refusal or a claim that the resolver is inside.
    let rootsStatus = null;
    if (inOverlay) { try { rootsStatus = resolverRootsStatus(fromOverlay[b.profile].path, env, fs).status; } catch { rootsStatus = "unresolved"; } }
    const outside = inOverlay && ["outside", "empty"].includes(rootsStatus);
    const declared = fromEnv.malformed ? "env-malformed" : ambiguous ? "ambiguous" : inEnv ? "env" : outside ? "overlay-outside-roots" : inOverlay ? "overlay" : envSeen ? "missing" : "unseen";
    const format = declared === "env" ? fromEnv.profiles[b.profile].format : inOverlay && (declared === "overlay" || declared === "overlay-outside-roots") ? fromOverlay[b.profile].format : null;
    const optedOut = entries.filter((t) => t?.secretBundle === false && Number.isInteger(t.index) && (!OWN_START_TYPES.includes(t.type) || byIndex[t.index]?.id === b.id));
    const hit = recorded.find((x) => x.b.id === b.id);
    return {
      ...b,
      declared,
      format,
      rootsSeen,
      roots: rootsStatus,
      projectKnown: projectList === null || b.project === null ? null : projectList.some((p) => p.id === b.project),
      optedOut: optedOut.map((t) => t.index),
      ...namesOf(optedOut),
      last: hit ? { jobId: typeof hit.r.jobId === "string" ? hit.r.jobId : null, at: Number.isFinite(runAt(hit.r)) ? new Date(runAt(hit.r)).toISOString() : null, variables: hit.b.variables } : null,
    };
  });
  return { bundles, byIndex };
}

/** A bundle row's `declared` in words, the same on every surface. */
export function bundleDeclaredText(row) {
  switch (row?.declared) {
    case "env":
      return `declared in PI_SECRET_BUNDLES${row.format ? `, ${row.format}` : ""}; doctor --secrets checks it runs`;
    case "overlay":
      if (row.roots === "unresolved") return `declared in the settings overlay${row.format ? `, ${row.format}` : ""}; its resolver cannot be resolved on this host, so only the worker can judge it against PI_SECRET_RESOLVER_ROOTS; doctor --secrets checks it runs`;
      return row.rootsSeen === false
        ? `declared in the settings overlay${row.format ? `, ${row.format}` : ""}; PI_SECRET_RESOLVER_ROOTS is not visible to the panel; doctor --secrets checks it runs`
        : `declared in the settings overlay${row.format ? `, ${row.format}` : ""}, inside PI_SECRET_RESOLVER_ROOTS as written; doctor --secrets checks it runs`;
    case "overlay-outside-roots":
      return "declared in the settings overlay but outside PI_SECRET_RESOLVER_ROOTS, so the worker will not run it and this project's jobs are refused before they spend";
    case "ambiguous":
      return "declared in both PI_SECRET_BUNDLES and the overlay: the worker refuses every bundled job until one goes";
    case "env-malformed":
      return "PI_SECRET_BUNDLES does not parse: the worker does not start";
    case "unseen":
      return "not in the overlay, and PI_SECRET_BUNDLES is not visible to the panel; doctor --secrets on the worker's host says whether it is declared";
    default:
      return "not declared in the overlay or PI_SECRET_BUNDLES: this project's jobs are refused before they spend";
  }
}

/** A bundle row's endpoints in words: "STRIPE_KEY at api.stripe.com, ...", or "" when it declares none. */
export function bundleEndpointsText(row) {
  const list = Array.isArray(row?.endpoints) ? row.endpoints : [];
  return list.map((e) => `${e.name}${e.host ? ` at ${e.host}` : ""}`).join(", ");
}

/**
 * One bundle row's facts as short phrases, the same words on every surface: the project (and whether projects.json has
 * it), the profile and where it is declared, fork reviews, the endpoints and the opted-out triggers.
 */
export function bundleFacts(row) {
  const ends = Array.isArray(row?.endpoints) ? row.endpoints : [];
  return [
    `project ${row?.project ?? "-"}${row?.projectKnown === false ? " (not in projects.json)" : ""}`,
    `profile ${row?.profile ?? "-"} (${bundleDeclaredText(row)})`,
    row?.forkReviews ? "fork reviews get it" : "fork reviews do not",
    ends.length === 0 ? "no endpoints" : `${plural(ends.length, "endpoint", "endpoints")}: ${bundleEndpointsText(row)}`,
    Array.isArray(row?.optedOut) && row.optedOut.length > 0 ? `${plural(row.optedOut.length, "trigger opts", "triggers opt")} out: ${triggersCalled(row.optedOut, row).join(", ")}` : "no trigger opts out",
  ];
}

/**
 * The bundles view as plain text (`/dispatch secrets list`, `/dispatch triggers`, the panel's narrow path), or "" when
 * the triggers file binds none. Every string through `scrubControls`: the lenient reader admits any string, and two
 * of these surfaces are plain text with no other gate in front of the terminal. `names: false` leaves out the last
 * run's variable names, for the model-visible `/dispatch triggers` channel: they are the manager's contents, which no
 * model context needs to hold.
 */
export function renderSecretBundles(view, { names = true } = {}) {
  const rows = Array.isArray(view?.bundles) ? view.bundles : [];
  if (rows.length === 0) return "";
  const out = ["Secret bundles (triggers.json; names only, never a reference or a value):"];
  for (const row of rows) {
    out.push(scrubControls(`  ${row.id}: ${bundleFacts(row).join("; ")}`));
    if (names) out.push(scrubControls(row.last ? `    last run ${row.last.jobId ?? "-"} received: ${row.last.variables.length > 0 ? row.last.variables.join(", ") : "none"}` : "    no run in view recorded it yet"));
  }
  return out.join("\n");
}

/**
 * The profiles view (issue #712) as `/dispatch secrets list` prints it, under the declared tables (which carry the
 * paths): one line per profile, its facts after it. "" when there is none. Scrubbed: a profile name is charset-checked,
 * a reason and an instant are the worker's, and the rest is this file's own words.
 */
export function renderSecretProfilesView(view) {
  const rows = Array.isArray(view?.profiles) ? view.profiles : [];
  if (rows.length === 0) return "";
  const out = ["Secret profiles in use (names only; the resolver paths are listed above):"];
  for (const row of rows) out.push(scrubControls(`  ${row.name}: ${secretProfileFacts(row, view).join("; ")}`));
  if (view.envMalformed) out.push("  PI_SECRET_PROFILES does not parse, so the worker refuses to boot until it is fixed.");
  return out.join("\n");
}

/**
 * The bundle a trigger's row and drill-in name (issue #704): `{ id, optedOut }` from `secretBundlesView`'s `byIndex`,
 * or null when the deployment binds no bundle or the trigger neither belongs to a bundled project nor opts out.
 */
export function triggerBundleOf(trigger, view) {
  if (!view || !Number.isInteger(trigger?.index)) return null;
  const at = view.byIndex?.[trigger.index];
  if (!at || (at.id === null && !at.optedOut)) return null;
  return { id: at.id, optedOut: at.optedOut };
}

// Why a job ran without its project's bundle (`BUNDLE_SKIPPED_TEXT`), and why a run went without steering or a live transcript
// (`STEER_SKIPPED_TEXT`, `LIVE_SKIPPED_TEXT`): the worker's reason catalog holds all three since issue #710
// (INT-REASON-CATALOG), so the console, the panel and the catalog say one thing. Re-exported under the names every surface
// already imports.
export { BUNDLE_SKIPPED_TEXT, LIVE_SKIPPED_TEXT, STEER_SKIPPED_TEXT };

// ---------------------------------------------------------------------------------------------------------------------
// What a venue serves, and why a run went without a feature (issue #712): the sentences the console and the panel say,
// from the worker's own tables (`BACKENDS[*].serves`, `CREDENTIAL_CUSTODY`, `STEER_SKIPPED_REASONS`,
// `LIVE_SKIPPED_REASONS`), each held to its table by admin/test/venue-words.test.mjs so a new venue word, custody or
// reason cannot render as nothing. No surface restates which venue does what: it asks `servesOf`.
// ---------------------------------------------------------------------------------------------------------------------

/** Each `serves` entry's value in words (BACKENDS[*].serves), for every word SERVES_WORDS admits. */
export const SERVES_TEXT = Object.freeze({
  liveTranscript: Object.freeze({
    yes: "streams the live transcript and progress",
    no: "streams no live transcript or progress",
    image: "streams the live transcript and progress only from a job image that declares transcriptStderr and exitAuth",
  }),
  steering: Object.freeze({
    yes: "takes steering messages (run.steer)",
    no: "takes no steering messages",
    image: "takes steering messages only from a job image that declares steerStdin, transcriptStderr and exitAuth",
  }),
  recovery: Object.freeze({
    yes: "recovers a lost run (run.recover)",
    no: "recovers no lost run: run.recover is refused there",
    image: "recovers a lost run only from a job image that supports it",
  }),
  sandboxShell: Object.freeze({
    yes: "reopens a retained workspace (pi-dispatch sandbox)",
    no: "has no sandbox shell: pi-dispatch sandbox cannot reopen its runs",
    image: "reopens a retained workspace only from a job image that supports it",
  }),
});

/**
 * Where a trigger's `run.secrets` values end up, by its venue's `credentialCustody` (CREDENTIAL_CUSTODY): the panel's
 * secrets disclosure. `container` is the line it always said; `layer` is the OpenShell venues', whose per-job provider
 * holds the values and puts placeholders in the agent (CONST-VENUE-EGRESS-LAYER).
 */
export const CUSTODY_TEXT = Object.freeze({
  container: "the agent can read them, and the forge is on the egress allowlist",
  layer: "values with an endpoint are placeholders in the agent; run.secrets go to the job's provider",
});

/** A venue's credential custody (`container` when the table entry omits it, the worker's own reading), or null for an unknown name. */
export function venueCustody(venue) {
  if (typeof venue !== "string" || !BACKEND_NAMES.includes(venue)) return null;
  const custody = BACKENDS[venue].credentialCustody ?? "container";
  return CREDENTIAL_CUSTODY.includes(custody) ? custody : "container";
}

// ---------------------------------------------------------------------------------------------------------------------
// The Venues view (issue #712): every venue this build's table holds, the live hosts' published facts about it (the
// registry row's `backends` field), and the table's own declarations in words. NOTHING HERE RESOLVES ANYTHING LIVE: no
// CLI is spawned, no endpoint read and no observation made, so a word is the table's DECLARED word, and what a host
// observes (which can lower it to `asserted` there) is named as the condition, never judged from here.
// ---------------------------------------------------------------------------------------------------------------------

/** Each declaration word in a sentence (`docs/backends.md`'s table), keyed like ENFORCED, ASSERTED and ABSENT. */
export const DECLARATION_TEXT = Object.freeze({
  enforced: "this worker builds it in its own code, and a test reads it back off what was produced",
  asserted: "something outside the worker provides it (an image, a vendor's documentation): not verifiable from here",
  absent: "not provided: a floor that asks for it refuses this venue",
});

/**
 * A short name for each property (PROPERTY_NAMES), for the panel's narrow lines; the long form is the property's own
 * `question`, read from the worker's table. Keyed exactly like PROPERTIES, so a new property without one fails a test.
 */
export const PROPERTY_LABEL = Object.freeze({
  isolation: "isolation flags",
  ephemeral: "one container per job",
  mountSet: "declared mounts only",
  egress: "egress allowlist",
  jobToJobIsolation: "jobs cannot reach each other",
  imagePinning: "image never pulled",
  exitCodes: "exit code unmodified",
  abortable: "stoppable on timeout",
  readOnlyJobInputs: "read-only /job",
  nonRoot: "agent not root",
  secretsCustody: "no secret value logged",
  credentialTransit: "credentials stay on owned networks",
  localFolders: "local folders in place",
  pausable: "freezable",
});

/**
 * A host's OpenShell gateway word (HOST_GATEWAY_WORDS) in words. Every one says WHEN it was read: the worker reads its
 * gateway once, when it starts, so a gateway moved or started since is not in it.
 */
export const GATEWAY_TEXT = Object.freeze({
  local: "the gateway was on this host when the worker started",
  remote: "the gateway was not on this host when the worker started, so every job there is refused (openshell-gateway-not-local)",
  unknown: "the gateway's place was not read: it did not answer when the worker started",
});

/** The OpenShell setup of a host whose row blesses an OpenShell venue and carries no `os` part: not a failed boot read. */
export const OPENSHELL_UNPUBLISHED_TEXT = "not published by this host's worker";

/**
 * The Venues view's model from the snapshot's host rows (`hostRowOf`): `{ venues, others, floors, unpublished }`.
 *
 *   - `venues`: one entry per venue in BACKENDS, in the table's order: its description, the hosts that bless it and the
 *     ones whose default it is, its fourteen properties (`{ property, label, question, word, wordText, armedBy,
 *     observedBy, observedText, flooredOn }`, `flooredOn` naming each host whose floor asks for that property), what it
 *     serves in words (SERVES_TEXT), who holds its credentials (CUSTODY_TEXT), and per host that blesses it the
 *     OpenShell engine, gateway word and modes when it is an OpenShell venue;
 *   - `others`: venue names hosts bless that this build's table does not hold (a newer worker's), with those hosts;
 *   - `floors`: each host's PI_BACKEND_FLOOR, as it published it;
 *   - `unpublished`: the live hosts whose row carries no `backends` field (a worker from before it).
 */
export function venuesView(hostRows) {
  const rows = (Array.isArray(hostRows) ? hostRows : []).filter((h) => h && typeof h === "object");
  const nameOf = (h) => (typeof h.name === "string" && h.name !== "" ? h.name : "(no name)");
  const published = rows.filter((h) => h.backends && Array.isArray(h.backends.blessed));
  const unpublished = rows.filter((h) => !(h.backends && Array.isArray(h.backends.blessed))).map(nameOf);
  const floors = published.filter((h) => Object.keys(h.backends.floor ?? {}).length > 0).map((h) => ({ host: nameOf(h), floor: h.backends.floor }));
  const venues = BACKEND_NAMES.map((name) => {
    const entry = BACKENDS[name];
    const blessing = published.filter((h) => h.backends.blessed.includes(name));
    const custody = venueCustody(name);
    return {
      name,
      describe: entry.describe,
      blessedOn: blessing.map(nameOf),
      defaultOn: published.filter((h) => h.backends.default === name).map(nameOf),
      properties: PROPERTY_NAMES.map((property) => {
        const d = declarationOf(name, property);
        const word = isDeclaration(d?.word) ? d.word : ABSENT;
        return {
          property,
          label: PROPERTY_LABEL[property] ?? property,
          question: d?.question ?? "",
          word,
          wordText: DECLARATION_TEXT[word],
          assertedBy: d?.assertedBy ?? null,
          armedBy: d?.armedBy ?? null,
          observedBy: d?.observedBy ?? null,
          observedText: d?.observedBy ? (OBSERVATIONS[d.observedBy] ?? null) : null,
          flooredOn: published.filter((h) => Object.hasOwn(h.backends.floor ?? {}, property)).map((h) => {
            const observations = { openshellGatewayLocal: h.backends.openshell?.gateway === "local" };
            const have = d?.observedBy === "openshellGatewayLocal" ? effectiveWord(name, property, observations) : word;
            return { host: nameOf(h), want: h.backends.floor[property], have, meets: meets(have, h.backends.floor[property]), blessed: h.backends.blessed.includes(name) };
          }),
        };
      }),
      serves: SERVES.map((key) => ({ key, word: entry.serves[key], text: SERVES_TEXT[key]?.[entry.serves[key]] ?? null })),
      custody,
      custodyText: CUSTODY_TEXT[custody] ?? null,
      // A blessing row without an `os` part says nothing about its gateway (a hand-written row, a later encoding): it is
      // `unpublished`, never the failed-boot `unknown`, which is a word the worker published.
      openshell: OPENSHELL_BACKENDS.includes(name) ? blessing.map((h) => (h.backends.openshell ? { host: nameOf(h), ...h.backends.openshell } : { host: nameOf(h), engine: null, gateway: null, modes: [], unpublished: true })) : null,
    };
  });
  const otherNames = [...new Set(published.flatMap((h) => h.backends.blessed))].filter((n) => !BACKEND_NAMES.includes(n)).sort();
  const others = otherNames.map((name) => ({ name, blessedOn: published.filter((h) => h.backends.blessed.includes(name)).map(nameOf) }));
  return { venues, others, floors, unpublished };
}

/**
 * The venue a trigger's jobs run in: its explicit `run.backend`, else the deployment default `PI_BACKENDS[0]` read from
 * `env` through the worker's own parser, else null (a list that does not parse, which the worker refuses to boot on).
 */
export function triggerVenue(backend, env) {
  if (typeof backend === "string" && backend !== "") return backend;
  try {
    return parseBackendList(env?.PI_BACKENDS)[0] ?? null;
  } catch {
    return null;
  }
}

/** The record's `liveSkipped` and `steerSkipped`, each null when absent or outside its closed enum. */
export function recordSkips(record) {
  const r = record !== null && typeof record === "object" && !Array.isArray(record) ? record : {};
  return {
    liveSkipped: Object.hasOwn(r, "liveSkipped") && LIVE_SKIPPED_REASONS.includes(r.liveSkipped) ? r.liveSkipped : null,
    steerSkipped: Object.hasOwn(r, "steerSkipped") && STEER_SKIPPED_REASONS.includes(r.steerSkipped) ? r.steerSkipped : null,
  };
}

/** The clause the absent sentences add when the run's venue may be the cause: one spelling for every surface. */
export const VENUE_MAY_NOT_STREAM = "or its venue or job image does not stream it";

/**
 * Why a run may have no live transcript (and so no live progress), beyond the switch, the expiry and the start, which
 * the stream cannot tell apart: `{ skipped }`, the record's named skip in words (the cause, known); `{ venue }`, the run
 * is on a venue that does not always stream (`serves.liveTranscript` not `yes`) or on one this view cannot name (a
 * running job has no record yet), so `VENUE_MAY_NOT_STREAM` is one of the causes; or null, a venue that streams it.
 */
export function liveAbsentCause(record) {
  const { liveSkipped } = recordSkips(record);
  if (liveSkipped !== null) return { skipped: LIVE_SKIPPED_TEXT[liveSkipped] };
  // A record that names no venue was written before venues were recorded, when `local` was the only one
  // (`UNATTRIBUTED_BACKEND`, the worker's own reading of the same absence); no record at all is a running job, whose
  // venue this view cannot name.
  const isRecord = record !== null && typeof record === "object" && !Array.isArray(record);
  const venue = !isRecord ? null : typeof record.backend === "string" && record.backend !== "" ? record.backend : UNATTRIBUTED_BACKEND;
  return servesOf(venue)?.liveTranscript === "yes" ? null : { venue: true };
}

/** The live transcript's absent sentence for `record` (null for a running job), the three causes plus the venue's. */
export function transcriptAbsentText(record) {
  const cause = liveAbsentCause(record);
  if (cause?.skipped) return `No live transcript: ${cause.skipped}.`;
  // Issue #1293 (PR 4): its host's switch is on Settings, so the sentence names the switch, never the variable.
  return cause?.venue ? `No live transcript: not published (live transcripts are off on its host), expired, not started yet, ${VENUE_MAY_NOT_STREAM}.` : "No live transcript: not published (live transcripts are off on its host), expired, or not started yet.";
}

/** The live progress' absent sentence, `transcriptAbsentText`'s rule: progress is read off the live transcript. */
export function progressAbsentText(record) {
  const cause = liveAbsentCause(record);
  if (cause?.skipped) return `No live progress: it is read from the live transcript, and ${cause.skipped}.`;
  return cause?.venue ? `No live progress: not published (run progress is off on its host), expired, no step recorded yet, ${VENUE_MAY_NOT_STREAM}.` : "No live progress: not published (run progress is off on its host), expired, or no step has been recorded yet.";
}

/**
 * Why `pi-dispatch sandbox <id>` cannot reopen a run on `venue`, or null when the venue has a sandbox shell
 * (`serves.sandboxShell`, held to SANDBOX_LAUNCHERS by the worker's test). The panel's sandbox pane and the console's run
 * page say it in these words; kept under the pane's 53 columns for every venue name the table holds. A record with no
 * venue is a `local` run from before attribution (`UNATTRIBUTED_BACKEND`), which the caller passes as such.
 */
export function sandboxShellRefusal(venue) {
  const serves = servesOf(venue);
  if (serves?.sandboxShell === "yes") return null;
  return serves !== null ? `not reopenable (${venue} has no sandbox shell)` : `not reopenable here (ran on ${venue})`;
}


/**
 * A record's OpenShell policy facts (issue #712, INT-RUN-HISTORY-FILE-CONTRACT): the worker's own rebuild
 * (`recordedOpenshell`, held to the venue the record's `backend` names, hosts to the host-name charset, counts bounded),
 * so a record read back from disk or a mirror cannot put free text on a surface through it; null when absent or invalid.
 */
export function recordOpenshell(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record) || !Object.hasOwn(record, "openshell")) return null;
  return recordedOpenshell(record.openshell, record.backend);
}

/**
 * A record's private endpoint grant (issue #918, INT-RUN-HISTORY-FILE-CONTRACT): the worker's own rebuild
 * (`recordedPrivateEndpoints`: ids of the id grammar, a known basis), so a record read back from disk cannot put free
 * text on a page through it; null when absent or invalid.
 */
export function recordPrivateEndpoints(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record) || !Object.hasOwn(record, "privateEndpoints")) return null;
  return recordedPrivateEndpoints(record.privateEndpoints);
}

/** What enforced a run's private endpoint grant, as the run page says it (issue #918), keyed by the record's `basis`. */
export const PRIVATE_ENDPOINT_BASIS_TEXT = Object.freeze({
  proxy: "the egress proxy held the grant for this run's network",
  openshell: "the venue's own policy held the grant",
  unenforced: "nothing enforced it: the egress policy was off on its host, so every job could reach these",
});

/** "dev-board, lab: the egress proxy held the grant for this run's network" (a run page's Private endpoints row). */
export function privateEndpointsText(p) {
  return `${p.ids.join(", ")}: ${PRIVATE_ENDPOINT_BASIS_TEXT[p.basis] ?? p.basis}`;
}

/** A record's `secretsProfile` (issue #712), the worker's charset, or null. */
export function recordSecretsProfile(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record) || typeof record.secretsProfile !== "string") return null;
  return /^[A-Za-z0-9._-]{1,128}$/.test(record.secretsProfile) ? record.secretsProfile : null;
}

/** "copy mode, 1 provider, 2 placeholders" (the openshell policy's head, without the hosts). */
export function openshellCountsText(o) {
  if (o === null || typeof o !== "object") return "";
  return `${o.mode} mode, ${plural(o.providers, "credential provider", "credential providers")}, ${plural(o.placeholders, "placeholder", "placeholders")}`;
}

/** "3 rule hosts: a, b, c" (the hosts the policy admitted, and how many the record does not list). */
export function openshellHostsText(o) {
  if (o === null || typeof o !== "object") return "";
  if (o.ruleHostCount === 0) return "no rule host: the sandbox reaches nothing";
  const more = o.ruleHostCount - o.ruleHosts.length;
  return `${plural(o.ruleHostCount, "rule host", "rule hosts")}: ${o.ruleHosts.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

/**
 * A record's bundle facts (issue #704, INT-RUN-HISTORY-FILE-CONTRACT): `{ bundle, bundleSkipped }`, each null when
 * absent or not valid, or null when the record carries neither (every record of a project with no bundle). `bundle` is
 * the worker's own rebuild (`recordedBundle`: names held to the environment-name charset, counts bounded), so a record
 * file read back from disk or a mirror cannot put free text on a surface through it; `bundleSkipped` is the closed enum.
 */
export function recordBundle(record) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return null;
  const bundle = Object.hasOwn(record, "bundle") ? recordedBundle(record.bundle) : null;
  if (bundle !== null && !OPENSHELL_BACKENDS.includes(record.backend)) delete bundle.placeholderNames;
  const bundleSkipped = Object.hasOwn(record, "bundleSkipped") && BUNDLE_SKIPPED_REASONS.includes(record.bundleSkipped) ? record.bundleSkipped : null;
  return bundle === null && bundleSkipped === null ? null : { bundle, bundleSkipped };
}

/**
 * A run record as a MODEL-CALLABLE tool returns it (issue #704 review): its `bundle` as COUNTS, `{ id, received,
 * shadowed, placeholders?, plain? }`, never the variable names. The names are the operator's manager's contents: the
 * operator's own views (the panel, the console, `/dispatch secrets`) show them, and no model context needs them to
 * reason about a run. A `bundle` the worker's rebuild refuses is dropped whole. Issue #712: `openshell` and
 * `secretsProfile` are rebuilt the same way (names that are operator config, and counts; never a resolver path).
 * Issue #737: the `reason` is the one every surface shows (words.mjs `recordReason`): a token, else null, so an older
 * worker's error text (a forge's API path, an address, a library's words) reaches no model either. Every other key is
 * the record's own but `loaded`, which goes, and a record with none of them whose reason is a token or null is returned
 * as it is (the same object), so every other run reads byte-identical. Issue #800: what the field said of a completed run that
 * lacked its flow or an extension stays as `note`, `outcomeNote`'s closed sentence: fixed words and a count, no name.
 */
export function modelRunRecord(record, { list = false } = {}) {
  if (record === null || typeof record !== "object" || Array.isArray(record)) return record;
  // Issue #761: a record a newer pi-dispatch wrote is its stable core alone (`coreRecordOf`), flagged, with the one
  // sentence that says why the rest is missing, so a model never reads a field that release gave another meaning. The
  // model's own sentence: it names the fields it is given, where a page's names what the page shows.
  if (fromNewerRelease(record)) return { ...coreRecordOf(record), newer: true, note: NEWER_RECORD_MODEL_NOTE };
  const hasBundle = Object.hasOwn(record, "bundle");
  const hasSecretFiles = Object.hasOwn(record, "secretFiles");
  // Issue #800: the list of what a run loaded is for the console's operator and viewer views, and no model reads it.
  const hasLoaded = Object.hasOwn(record, "loaded");
  const hasOpenshell = Object.hasOwn(record, "openshell");
  const hasProfile = Object.hasOwn(record, "secretsProfile");
  const hasRoles = Object.hasOwn(record, "modelRole") || Object.hasOwn(record, "modelRoles") || Object.hasOwn(record, "roleChoice");
  // Issue #1605: the logins it ran on, ids and closed words.
  const hasLogins = Object.hasOwn(record, "logins");
  const hasFailover = Object.hasOwn(record, "modelWhy") || Object.hasOwn(record, "providerFailure");
  const freeReason = Object.hasOwn(record, "reason") && record.reason !== null && recordReason(record) === null;
  const hasCredential = Object.hasOwn(record, "mainCredential");
  // Issue #1106: the provider's own message beside a provider error is text a provider wrote, so it stays in the
  // operator's record and worker log, and a model reads the reason and the closed `providerFailure` instead.
  const hasProviderMessage = Object.hasOwn(record, "providerMessage");
  // Issue #1355: a step's name is text the repository's file holds, for the people who follow the run. A model reads how
  // far a run got from `progress`, as numbers.
  const hasSteps = Object.hasOwn(record, "skillSteps");
  // Issue #1321: what its job asked of a host, rebuilt from the tokens the worker knows.
  const hasNeeds = Object.hasOwn(record, "needs") || Object.hasOwn(record, "lacks") || Object.hasOwn(record, "agentLacks") || Object.hasOwn(record, "agent") || Object.hasOwn(record, "refusedTools") || Object.hasOwn(record, "planUsed");
  // Issue #1311: what its container was handed, the relay's counts beside the meter's, and how its forge token ended.
  const hasHanded = Object.hasOwn(record, "credentials") || Object.hasOwn(record, "relay") || Object.hasOwn(record, "forgeTokenEnd");
  if (!hasSecretFiles && !hasBundle && !hasLoaded && !hasOpenshell && !hasProfile && !freeReason && !hasFailover && !hasRoles && !hasCredential && !hasProviderMessage && !hasSteps && !hasNeeds && !hasLogins && !hasHanded) return record;
  const { secretFiles: _secretFiles, modelRole: _modelRole, modelRoles: _modelRoles, roleChoice: _roleChoice, logins: _logins, bundle: raw, loaded: _loaded, openshell: _openshell, secretsProfile: _profile, modelWhy: _modelWhy, providerFailure: _providerFailure, mainCredential: _credential, providerMessage: _providerMessage, skillSteps: _skillSteps, ...rest } = record;
  const out = { ...rest };
  if (hasSecretFiles) {
    const files = recordedSecretFiles(record.secretFiles);
    if (files !== null) out.secretFiles = files.length;
  }
  if (freeReason) out.reason = null;
  if (hasHanded) {
    // Closed words and counts: which variables it held is an operator's to read, as for `secretFiles`.
    for (const [key, read] of [["credentials", countedCredentials(record.credentials)], ["relay", relayOfRecord(record.relay)], ["forgeTokenEnd", FORGE_TOKEN_ENDS.includes(record.forgeTokenEnd) ? record.forgeTokenEnd : null]]) {
      delete out[key];
      if (read !== null) out[key] = read;
    }
  }
  if (hasNeeds) {
    for (const [key, tokens] of [["needs", needsOfRecord(record)], ["lacks", lacksOfRecord(record)], ["agentLacks", recordedAgentLacks(record.agentLacks) ?? []], ["refusedTools", recordedRefusedTools(record.refusedTools) ?? []], ["planUsed", recordedPlanUsed(record.planUsed) ?? []]]) {
      delete out[key];
      if (tokens.length > 0) out[key] = tokens;
    }
    if (recordedAgent(record.agent) === null) delete out.agent;
    if (recordedAgent(record.planUsedBy) === null) delete out.planUsedBy;
  }
  const lacked = outcomeNote(record);
  if (lacked !== null) out.note = lacked;
  if (modelRolesTelemetryOf(record.modelRoles)) out.modelRoles = modelRolesTelemetryOf(record.modelRoles);
  if (typeof record.modelRole === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(record.modelRole)) out.modelRole = record.modelRole;
  // Issue #1233: rebuilt, or left out whole.
  if (roleChoiceOf(record.roleChoice)) out.roleChoice = roleChoiceOf(record.roleChoice);
  if (recordedLogins(record.logins)) out.logins = recordedLogins(record.logins);
  if (MODEL_WHY.includes(record.modelWhy)) out.modelWhy = record.modelWhy;
  const providerFailure = providerFailureOf(record.providerFailure);
  if (providerFailure !== null) out.providerFailure = providerFailure;
  if (hasBundle) {
    const b = recordedBundle(raw);
    if (b !== null) out.bundle = { id: b.id, received: b.variables.length, shadowed: b.shadowed.length, ...(Number.isSafeInteger(b.placeholders) ? { placeholders: b.placeholders, plain: b.plain } : {}) };
  }
  // Issue #712: the OpenShell facts REBUILT (`recordOpenshell`) or dropped whole. The rule hosts stay: they are the
  // operator's allowlist and model endpoints, the class `backend` and `host` already are, and "which hosts could this
  // run reach" is a question a model asked about a run can only answer with them. Counts for the credentials, as the
  // record has them; never a key name.
  // In a LIST of runs only the host count rides (a page of runs times 32 names is context no question about a list
  // needs); a single run read by its id carries the names.
  if (hasOpenshell) {
    const o = recordOpenshell(record);
    if (o !== null) out.openshell = list ? { mode: o.mode, ruleHostCount: o.ruleHostCount, providers: o.providers, placeholders: o.placeholders } : o;
  }
  // The profile's NAME, as `dispatch_triggers` already gives it (`secretsProfile` on a trigger); never its resolver path,
  // which no model-callable read carries (`OPERATOR_ONLY_KEYS`).
  if (hasProfile) {
    const name = recordSecretsProfile(record);
    if (name !== null) out.secretsProfile = name;
  }
  // Issue #998: where the main model's credential came from, the closed word alone, never the declared variable's name:
  // a model reads secret names as counts (`secretFiles` above), so it reads "run-secret" and not which one.
  if (hasCredential) {
    const credential = recordedMainCredential(record.mainCredential);
    if (credential !== null) out.mainCredential = { source: credential.source };
  }
  return out;
}

/** "Variables received: A, B, C (from bundle shop)", or "No variables received from bundle shop". */
export function bundleReceivedText(b) {
  if (b === null || typeof b !== "object") return "";
  return b.variables.length > 0 ? `Variables received: ${b.variables.join(", ")} (from bundle ${b.id})` : `No variables received from bundle ${b.id}`;
}

/** "3 as placeholders, 2 as values" (the openshell venues' counts), or "" when the record has none. */
export function bundleCountsText(b) {
  if (!Number.isSafeInteger(b?.placeholders) || !Number.isSafeInteger(b?.plain)) return "";
  return `${plural(b.placeholders, "as a placeholder", "as placeholders")}, ${plural(b.plain, "as a value", "as values")}`;
}

/**
 * Where a forge's instance lives, per kind: the deployment's own variable (what the worker's config reads) first, then
 * the job-container names the worker derives from it (`FORGES[kind].hostVars`). GitHub has one host and needs none.
 */
export const FORGE_HOST_ENV = Object.freeze({ gitlab: ["GITLAB_URL"], forgejo: ["FORGEJO_URL"], azure: ["AZURE_ORG_URL"] });

/** A repository path per forge: GitHub `owner/repo`, GitLab `group[/sub...]/project`, Forgejo `owner/repo`, Azure `project/repo`. */
const FORGE_REPO_RE = Object.freeze({
  github: /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/,
  forgejo: /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/,
  gitlab: /^[A-Za-z0-9._-]{1,100}(?:\/[A-Za-z0-9._-]{1,100}){1,20}$/,
  azure: /^[A-Za-z0-9._-]{1,100}\/[A-Za-z0-9._-]{1,100}$/,
});

/** The base URL a forge kind's links are built on, or null: http(s) only, no credentials, query or fragment. */
function forgeBase(kind, env) {
  for (const name of [...(FORGE_HOST_ENV[kind] ?? []), ...(FORGES[kind]?.hostVars ?? [])]) {
    const raw = env?.[name];
    if (typeof raw !== "string" || raw === "") continue;
    if (hasControls(raw) || /\s/.test(raw)) return null;
    let url;
    try {
      url = new URL(raw);
    } catch {
      return null;
    }
    if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  }
  return null;
}

/**
 * The browsable URL of a run record's target, or null (issue #641). GitHub as `targetUrl` in dashboard.ts has always
 * built it (`https://github.com/<repo>/issues/<n>`, which GitHub redirects to the pull request when it is one); GitLab,
 * Forgejo and Azure on the DEPLOYMENT's own instance URL (`forgeBase`), with the target's separator choosing an issue or
 * a merge/pull request. Refused (null) on a control byte anywhere, a repository outside its forge's charset, an
 * instance URL that is not http(s), or an unknown host. Never a guessed host: a link an operator clicks to the wrong
 * place is worse than none.
 */
/**
 * The record's repository on its forge, or null: `forgeLinkOf`'s checks and instance rule, without the issue. For a problem
 * fixed in the repository (issue #800), through `forgeBaseLinkOf`.
 */
export function forgeRepoLinkOf(record, env = {}) {
  const parts = forgeTargetParts(record);
  return parts === null ? null : repositoryLink(parts.kind, parts.repo, env);
}

/** The same of a forge and a repository alone, judged as `forgeFileLinkOf` judges them (issue #1743). */
export function forgeRepositoryLinkOf({ kind, repo }, env = {}) {
  if (!isForgeKind(kind) || typeof repo !== "string" || hasControls(repo) || !FORGE_REPO_RE[kind]?.test(repo) || repo.split("/").some((seg) => seg === "." || seg === "..")) return null;
  return repositoryLink(kind, repo, env);
}

/** A repository's own page on its forge, from a path `FORGE_REPO_RE` passed, or null where its instance is not known. */
function repositoryLink(kind, repo, env) {
  if (kind === "github") return `https://github.com/${repo}`;
  const base = forgeBase(kind, env);
  if (base === null) return null;
  if (kind === "azure") {
    const [project, name] = repo.split("/");
    return `${base}/${project}/_git/${name}`;
  }
  return `${base}/${repo}`;
}

/**
 * A file of a repository at a commit, on its forge, with a line where one is given (issue #1355), or null where no link can be
 * built: `forgeRepoLinkOf`'s repository and instance, a full commit and a path of plain parts, so the link is the form the kit
 * draws. The source view, where a forge would else show Markdown without its lines. `to` ends a run of lines, and `commit` null (issue #1743) is
 * the file as it stands on the default branch, by the address each forge has for that without its name.
 */
export function forgeFileLinkOf({ kind, repo, commit, path, line = null, to = null }, env = {}) {
  if (!isForgeKind(kind) || typeof repo !== "string" || hasControls(repo) || !FORGE_REPO_RE[kind]?.test(repo) || repo.split("/").some((seg) => seg === "." || seg === "..")) return null;
  if ((commit !== null && (typeof commit !== "string" || !LOADED_BASE_SHA_RE.test(commit))) || typeof path !== "string" || !/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) || path.split("/").some((seg) => seg === "." || seg === "..")) return null;
  const base = repositoryLink(kind, repo, env);
  if (base === null) return null;
  const at = Number.isSafeInteger(line) && line > 0 ? line : null;
  const end = at !== null && Number.isSafeInteger(to) && to > at ? to : null;
  if (kind === "azure") return `${base}?path=/${path}${commit === null ? "" : `&version=GC${commit}`}${at === null ? "" : `&line=${at}&lineEnd=${(end ?? at) + 1}&lineStartColumn=1&lineEndColumn=1`}`;
  // A page of the default branch is read as text a person follows, so it is not the source view.
  if (commit === null) return `${base}/${{ github: "blob/HEAD", gitlab: "-/blob/HEAD", forgejo: "src" }[kind]}/${path}`;
  const [view, source] = { github: ["blob", "?plain=1"], gitlab: ["-/blob", "?plain=1"], forgejo: ["src/commit", "?display=source"] }[kind];
  return `${base}/${view}/${commit}/${path}${source}${at === null ? "" : `#L${at}${end === null ? "" : `-${kind === "gitlab" ? "" : "L"}${end}`}`}`;
}

/** Where a commit's page sits under a repository's own link, per forge. Held to every forge kind by a test. */
export const FORGE_COMMIT_PATH = Object.freeze({ github: "/commit/", gitlab: "/-/commit/", forgejo: "/commit/", azure: "/commit/" });

/**
 * Where a problem in a run's repository is read (issue #800): the commit its record names on the forge, the code that ran,
 * or the repository itself where the record names none, or null where no link can be built. Built on `forgeRepoLinkOf`, so it
 * refuses what that refuses, and the commit is held to the rule `recordedLoaded` keeps it by, so a button's words
 * (`repositoryFix`) and its address agree about which records name one.
 */
export function forgeBaseLinkOf(record, env = {}) {
  const repository = forgeRepoLinkOf(record, env);
  const sha = record?.loaded?.baseSha;
  if (repository === null || typeof sha !== "string" || !LOADED_BASE_SHA_RE.test(sha)) return repository;
  return `${repository}${FORGE_COMMIT_PATH[record.kind] ?? "/commit/"}${sha}`;
}

/**
 * A run's forge target as a link may read it: `{ kind, repo, sep, n }`, or null. The one reading of a target for a link, so a repository's
 * link and an issue's cannot disagree about which targets are safe to build one from.
 */
function forgeTargetParts(record) {
  const kind = record?.kind;
  const target = record?.target;
  if (!isForgeKind(kind) || typeof target !== "string" || target.length > 300 || hasControls(target)) return null;
  const m = /^(.+)([#!])(\d{1,12})$/.exec(target);
  if (!m) return null;
  const [, repo, sep, n] = m;
  // A `.` or `..` segment would walk the link's path out of the repository on the forge's own host.
  if (!FORGE_REPO_RE[kind]?.test(repo) || repo.split("/").some((seg) => seg === "." || seg === "..")) return null;
  return { kind, repo, sep, n };
}

export function forgeLinkOf(record, env = {}) {
  const parts = forgeTargetParts(record);
  if (parts === null) return null;
  const { kind, repo, sep, n } = parts;
  const request = sep === "!";
  if (request && FORGES[kind].pullRequestSep !== "!") return null; // a separator this forge never writes
  if (kind === "github") return `https://github.com/${repo}/issues/${n}`;
  const base = forgeBase(kind, env);
  if (base === null) return null;
  if (kind === "gitlab") return `${base}/${repo}/-/${request ? "merge_requests" : "issues"}/${n}`;
  if (kind === "forgejo") return `${base}/${repo}/issues/${n}`;
  if (kind === "azure") {
    const [project, name] = repo.split("/");
    return request ? `${base}/${project}/_git/${name}/pullrequest/${n}` : `${base}/${project}/_workitems/edit/${n}`;
  }
  return null;
}

/** The longest URL `forgeTargetOf` reads; a forge link is well under it. */
export const FORGE_URL_MAX = 2048;

const FORGE_NUMBER_RE = /^\d{1,12}$/;

/**
 * A run target's comparison key (issue #647): `<kind>\0<target>`, with a forge target's repository path lowercased and
 * its number's leading zeros dropped, or null for a kind or target that is not a string. ONE rule for "the same target",
 * shared by the parked fold's answered rule (`readParkedRuns`), the parked answer's planner, `/api/run`'s URL lookup and
 * newer-run search, and the pending-answer scan (`readPendingOnTargets`), so none of them can call a run answered that
 * another offers a reply for. Case-insensitive because every forge this project speaks looks a repository up that way
 * (GitHub, Forgejo and GitLab paths, an Azure project and repository): `Acme/Web#12` and `acme/web#12` are one issue,
 * and an exact comparison would let a renamed-case repository's later run leave its park offering a second reply. A
 * local or cron target (`local:<basename>`, a scheduler's) is compared exactly: a folder name is case-sensitive.
 */
export function targetKeyOf(kind, target) {
  if (typeof kind !== "string" || typeof target !== "string") return null;
  if (isForgeKind(kind)) {
    const m = /^(.+)([#!])(\d{1,30})$/.exec(target);
    if (m) return `${kind}\u0000${m[1].toLowerCase()}${m[2]}${m[3].replace(/^0+(?=\d)/, "")}`;
  }
  return `${kind}\u0000${target}`;
}

/** A repository path for `kind` from URL path segments, or null: the forge's own charset, and no `.` or `..` segment. */
function forgeRepoOf(kind, segments) {
  const repo = segments.join("/");
  if (!FORGE_REPO_RE[kind]?.test(repo) || segments.some((seg) => seg === "." || seg === "..")) return null;
  return repo;
}

/**
 * The run target a forge URL names (issue #647): the INVERSE of `forgeLinkOf`, held to it by a round-trip test, so a
 * link the console draws is a link `pi-dispatch chat <url>` and `/api/run?url=` read back to the same target. Answers
 * `{ kind, target }`; for an Azure WORK ITEM `{ kind: "azure", project, number, ambiguous: true }`, because its URL names
 * the project and never the repository, so the target (`<project>/<repo>#<n>`) is whichever run records say (the caller
 * looks, and answers 409 with the candidates when there are several); or null.
 *
 * Read on the DEPLOYMENT's own instance URLs (`forgeBase`, the variables `forgeLinkOf` reads) and github.com, never a
 * guessed host: a URL on any other host is null, not a best guess. Beside `forgeLinkOf`'s own shapes it also reads the
 * request URLs a person copies from the forge, which `forgeLinkOf` never writes because GitHub and Forgejo redirect an
 * issue link to the pull request: GitHub's `/pull/<n>` and Forgejo's `/pulls/<n>` (both `#`, the separator those forges
 * share between issues and pull requests). A query or fragment (`#issuecomment-1`) is ignored; credentials, a control
 * byte, whitespace, a non-http(s) scheme, a path segment that does not decode, a segment that decodes to a `/` or a
 * control byte (`%2F` in a GitLab path is not a subgroup), and a repository outside its forge's charset are refused.
 * Where two configured instances share a prefix, the longer base wins. A number's leading zeros are dropped.
 */
export function forgeTargetOf(url, env = {}) {
  if (typeof url !== "string" || url === "" || url.length > FORGE_URL_MAX || hasControls(url) || /\s/.test(url)) return null;
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username !== "" || u.password !== "") return null;
  const href = `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
  let best = null;
  for (const kind of Object.keys(FORGES)) {
    const base = kind === "github" ? "https://github.com" : forgeBase(kind, env);
    if (base === null || !href.startsWith(`${base}/`)) continue;
    if (best === null || base.length > best.base.length) best = { kind, base };
  }
  if (best === null) return null;
  let segments;
  try {
    segments = href.slice(best.base.length + 1).split("/").map((seg) => decodeURIComponent(seg));
  } catch {
    return null; // a malformed percent escape
  }
  if (segments.some((seg) => seg === "" || seg.includes("/") || hasControls(seg))) return null;
  const { kind } = best;
  const digits = segments.at(-1);
  if (!FORGE_NUMBER_RE.test(digits ?? "")) return null;
  // `/issues/007` is issue 7 on every forge, and the worker writes the target with the forge's own number (no zeros).
  const n = digits.replace(/^0+(?=\d)/, "");
  const word = segments.at(-2);
  if (kind === "github" || kind === "forgejo") {
    if (segments.length !== 4) return null;
    const request = kind === "github" ? "pull" : "pulls";
    if (word !== "issues" && word !== request) return null;
    const repo = forgeRepoOf(kind, segments.slice(0, 2));
    return repo === null ? null : { kind, target: `${repo}#${n}` };
  }
  if (kind === "gitlab") {
    if (segments.length < 5 || segments.at(-3) !== "-" || (word !== "issues" && word !== "merge_requests")) return null;
    const repo = forgeRepoOf(kind, segments.slice(0, -3));
    return repo === null ? null : { kind, target: `${repo}${word === "merge_requests" ? "!" : "#"}${n}` };
  }
  if (kind === "azure") {
    if (segments.length === 4 && segments[1] === "_workitems" && segments[2] === "edit") {
      const project = segments[0];
      return forgeRepoOf(kind, [project, "x"]) === null ? null : { kind, project, number: n, ambiguous: true };
    }
    if (segments.length === 5 && segments[1] === "_git" && segments[3] === "pullrequest") {
      const repo = forgeRepoOf(kind, [segments[0], segments[2]]);
      return repo === null ? null : { kind, target: `${repo}!${n}` };
    }
    return null;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------
// A running job's inbox (issue #646, INT-STEER-INBOX-CONTRACT): what the console's run page, its state API and the TUI
// show of the messages sent into a steer-armed run. NEVER THE TEXT: `listInboxPublic` already drops it, and every field
// is rebuilt here by name against the inbox's own vocabularies, so a value another writer put in the list cannot ride
// along. The text is the sender's own words for one run; it reaches the run through its read-only mount and nothing
// that lists.
// ---------------------------------------------------------------------------------------------------------------------

/** The most steer-armed active jobs whose inbox one snapshot reads (one MULTI each). */
export const STEER_INBOX_ROWS_MAX = 16;

const BULL_STATE_RE = /^[a-z-]{1,24}$/;

/**
 * One public inbox entry rebuilt field by field: `{ id, mode, source, state, at, bytes }`, null for what fails. With
 * `operator` (issue #1603) also `author`, who sent it, and `readAt`, when pi read it, each null where the worker kept none:
 * a person's name is an operator's to read, so a list any other role gets is built without.
 */
export function publicInboxEntry(e, { operator = false } = {}) {
  const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  return {
    id: typeof e?.id === "string" && STEER_ID_RE.test(e.id) ? e.id : null,
    mode: STEER_MODES.includes(e?.mode) ? e.mode : null,
    source: STEER_SOURCES.includes(e?.source) ? e.source : null,
    state: STEER_STATES.includes(e?.state) ? e.state : null,
    at: n(e?.at),
    bytes: n(e?.bytes) ?? 0,
    ...(operator ? { author: messageAuthorOf(e?.author), readAt: e?.state === "delivered" ? n(e?.readAt) : null } : {}),
  };
}

/**
 * The ACTIVE job of run `runId` other than `exceptId` (review F4): a #645 recovery keeps the run id, so the base run's
 * page (its job failed) and a `.r1` page (whose `.r2` took over) name a run that is still going under another job id.
 * The candidates are the run's own id and its recovery ids (`recoveryJobId`, 1 to `RECOVERY_CAP`), newest first,
 * found through `getJob(id)` (which answers `{ job, queue }` or null). Null when none of them is active. Reads only.
 */
export async function activeJobOfRun(getJob, runId, exceptId = null) {
  if ((typeof runId !== "string" || runId === "") && !Number.isSafeInteger(runId)) return null;
  const base = String(runId);
  const ids = [];
  for (let n = RECOVERY_CAP; n >= 1; n -= 1) {
    const id = recoveryJobId(base, n);
    if (id !== null) ids.push(id);
  }
  ids.push(base);
  for (const id of ids) {
    if (id === exceptId) continue;
    const found = await getJob(id);
    if (!found?.job) continue;
    const state = await found.job.getState().catch(() => "unknown");
    if (state === "active") return found;
  }
  return null;
}

/**
 * The ACTIVE and the QUEUED job of run `runId` other than `exceptId` (issue #647): `{ active, queued }`, each `{ job,
 * queue }` or null, over the same candidates and order as `activeJobOfRun` (the recovery ids newest first, then the base).
 * `queued` is the newest candidate in one of chat-mode's `QUEUED_STATES` (a #645 recovery enqueued and not started yet):
 * the base attempt's record then says `recovery-enqueued`, which alone reads as a finished run, and a fork of it would
 * race the recovery that is about to write the same session. Stops at the first active one. Reads only.
 */
export async function liveJobsOfRun(getJob, runId, exceptId = null) {
  if ((typeof runId !== "string" || runId === "") && !Number.isSafeInteger(runId)) return { active: null, queued: null };
  const base = String(runId);
  const ids = [];
  for (let n = RECOVERY_CAP; n >= 1; n -= 1) {
    const id = recoveryJobId(base, n);
    if (id !== null) ids.push(id);
  }
  ids.push(base);
  let queued = null;
  let unread = false;
  for (const id of ids) {
    if (id === exceptId) continue;
    const found = await getJob(id);
    if (!found?.job) continue;
    const state = await found.job.getState().catch(() => "unknown");
    if (state === "active") return { active: found, queued: null };
    if (state === "unknown") unread = true;
    if (queued === null && QUEUED_STATES.includes(state)) queued = found;
  }
  // Issue #1360: none seen, and a job of the run whose state was not read: that is not "none".
  return { active: null, queued, ...(queued === null && unread ? { unread: true } : {}) };
}

/**
 * The recovery job that took run `runId` over after job `jobId` (issue #662): the newest of the run's recovery ids
 * (`recoveryJobId`, `RECOVERY_CAP` down) numbered after `jobId`'s own (the base run counts as 0) that `getJob` finds,
 * IN ANY STATE, unlike `activeJobOfRun`: a recovery that already finished still continued this run. The NEWEST, not the
 * next one: with `.r1` and `.r2` both held, the base attempt names `.r2`, on purpose, because that is where the run
 * lives now (`.r1`'s own page names `.r2` the same way, and `.r1` is one "Recovery of" link away from the base). Null
 * when none is found or `jobId` is not this run's. Reads only.
 */
export async function laterJobOfRun(getJob, runId, jobId) {
  if (typeof runId !== "string" || runId === "" || typeof jobId !== "string") return null;
  let own = jobId === runId ? 0 : null;
  for (let n = 1; own === null && n <= RECOVERY_CAP; n += 1) if (recoveryJobId(runId, n) === jobId) own = n;
  if (own === null) return null;
  for (let n = RECOVERY_CAP; n > own; n -= 1) {
    const id = recoveryJobId(runId, n);
    if (id === null) continue;
    const found = await getJob(id);
    if (found?.job) return found;
  }
  return null;
}

/**
 * The run page's progress (issue #662): `{ progress, continues, continuesAs }`. A #645 recovery writes its progress
 * under its RUN's id, so the key is read by that id (`runIdOf`): the record's `recoveryOf` when it has one, else the
 * queue job's `data.recoveryOf`, else the page's own id; a plain job and a BullMQ retry (same job id) read exactly the key
 * they always did. `continues` is true when this attempt's record says its run went on as a recovery (`reason:
 * "recovery-enqueued"`): the key then belongs to that recovery, not to this attempt, and the panel shows the record's
 * own progress with `continuesAs` (the recovery job's id, `laterJobOfRun`, or null once the queue no longer holds it).
 * `progress` is `readProgress`'s answer. Of a Job's `.data` it reads `recoveryOf` alone. Never throws.
 */
export async function readRunProgress({ redis, queues, jobId, record = null, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
  if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { progress: { invalid: "a run id is letters, digits and . _ : -, at most 200 characters" }, continues: false, continuesAs: null };
  const getJob = async (id) => {
    for (const q of Array.isArray(queues) ? queues : []) {
      if (typeof q?.getJob !== "function") continue;
      const job = await q.getJob(id).catch(() => null);
      if (job && !leftBehind(job)) return { job, queue: q.name };
    }
    return null;
  };
  const read = (async () => {
    const of = record && Object.hasOwn(record, "recoveryOf") ? recordedRecoveryOf(record.recoveryOf) : null;
    let runId = of !== null && RUN_ID_RE.test(of) ? of : null;
    if (runId === null) {
      const job = (await getJob(jobId))?.job ?? null;
      const id = job ? runIdOf(job) : jobId;
      runId = typeof id === "string" && RUN_ID_RE.test(id) ? id : jobId;
    }
    const continues = record?.reason === "recovery-enqueued";
    const [progress, next] = await Promise.all([readProgress(redis, runId, { timeoutMs }), continues ? laterJobOfRun(getJob, runId, jobId) : null]);
    const nextId = typeof next?.job?.id === "string" && RUN_ID_RE.test(next.job.id) ? next.job.id : null;
    return { progress, continues, continuesAs: nextId };
  })();
  try {
    return await withTimeout(read, timeoutMs, { progress: { unreachable: "timed out reaching the progress key" }, continues: record?.reason === "recovery-enqueued", continuesAs: null });
  } catch {
    return { progress: { unreachable: "the progress key could not be read" }, continues: record?.reason === "recovery-enqueued", continuesAs: null };
  }
}

/**
 * One job's queue state for the terminal chat's mode (issue #647, `chatModeOf`): `{ found, state, continuesAs,
 * queuedAs }`, the job found by id in `queues` (the first that knows it), its BullMQ state word (null when no queue holds
 * it), the id of its run's ACTIVE #645 recovery job when the job itself is not active, and, when none is active, the id
 * of its run's QUEUED recovery job (`liveJobsOfRun`; each null otherwise). For
 * every job, steer-armed or not, unlike `readJobInbox`. `{ invalid: true }` for an id outside the run-id charset and
 * `{ unreachable: true }` for a read that failed or ran out of time. Of the Job's `.data` it reads `recoveryOf` alone
 * (`runIdOf`). `whole` is whether `queues` are every queue the job could be in (issue #737): when they may not be, a
 * job none of them holds is `found: null`, not known to be absent. A job that failed because its machine lost it, and has a row of its
 * own to run once more (issue #1422), says so in `machineWait` (`machineWaitOf`). Never throws.
 */
export async function readJobStatus({ queues, jobId, whole = true, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
  if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { invalid: true };
  const read = (async () => {
    const getJob = async (id) => {
      for (const q of Array.isArray(queues) ? queues : []) {
        if (typeof q?.getJob !== "function") continue;
        const job = await q.getJob(id);
        if (job && !leftBehind(job)) return { job, queue: q.name };
      }
      return null;
    };
    const got = await getJob(jobId), job = got?.job ?? null;
    const raw = job ? await job.getState().catch(() => "unknown") : null;
    const state = raw === null ? null : typeof raw === "string" && BULL_STATE_RE.test(raw) ? raw : "unknown";
    // A job the queue no longer holds may still be a run's base whose recovery runs (`.r1` keeps the run id), so the
    // recovery ids are looked for by this id as the run id then.
    const runId = job ? runIdOf(job) : jobId;
    const live = state === "active" ? { active: null, queued: null } : await liveJobsOfRun(getJob, typeof runId === "string" ? runId : jobId, jobId);
    const idOf = (found) => (typeof found?.job?.id === "string" && RUN_ID_RE.test(found.job.id) ? found.job.id : null);
    return { found: job !== null ? true : whole === false ? null : false, state, continuesAs: idOf(live.active), queuedAs: idOf(live.queued), ...(await machineWaitOf(got, state)) };
  })();
  try {
    return await withTimeout(read, timeoutMs, { unreachable: true });
  } catch {
    return { unreachable: true };
  }
}

/**
 * How many job ids the pending-answer scan lists in all, across every queue and state (issue #647, review round 2).
 * Past it the scan says so (`tooMany`) instead of guessing. One budget for the whole look, not a cap per state: a cap
 * per state made the first state with that many jobs declare everything partial, so a busy queue made every park
 * unanswerable. Listing an id and reading its two short hash fields costs about the same for any job, so the budget
 * bounds the read's time and memory whatever the jobs carry; 10,000 is far above a healthy queue and well inside
 * FLEET_READ_TIMEOUT_MS against a local Valkey (the 1,200-job live test reads in tens of milliseconds).
 */
export const PENDING_SCAN_BUDGET = 10_000;

/** Ids per list read: a page, so one huge state is read in bounded steps under the one budget. */
export const PENDING_SCAN_PAGE = 500;

/**
 * The most jobs whose whole `.data` the scan parses (a forge job with no semantic dedup id: a #645 recovery or a late
 * message's job). Past it the scan says `tooMany`: a job's data carries its issue's body and comment, so this is the
 * one read whose size the job's author chooses.
 */
export const PENDING_DATA_MAX = 500;

/**
 * The states a job on a park's target counts as taking its answer in: running, or about to (chat-mode's own list), in
 * the order a job moves through them, so a job that moves while the scan pages (delayed to waiting, waiting to active)
 * is met again in a state read later rather than slipping between two reads.
 */
export const PENDING_STATES = Object.freeze(["waiting-children", "delayed", "prioritized", "paused", "waiting", "active"]);


/**
 * One queue's ids in `state`, `start` to `end` inclusive, and their `name` and `deid` hash fields, read the cheap way:
 * BullMQ's own range script for the ids, then one pipelined HMGET of two short fields per job, never the job's data.
 * A queue double (or a reader without the raw client) falls back to `getJobs`, whose jobs carry their data whole.
 */
async function pendingPage(q, state, start, end) {
  if (typeof q?.getRanges === "function" && typeof q?.toKey === "function" && q?.client) {
    const ids = (await q.getRanges([state], start, end)).filter((id) => typeof id === "string");
    if (ids.length === 0) return [];
    const client = await q.client;
    const pipe = client.pipeline();
    for (const id of ids) pipe.hmget(jobKeyOf(q, id), JOB_FIELD.name, JOB_FIELD.dedupId);
    const got = await pipe.exec();
    return ids.map((id, i) => {
      const [err, v] = got[i] ?? [];
      return { id, name: !err && Array.isArray(v) ? v[0] : null, deid: !err && Array.isArray(v) ? v[1] : null, data: undefined };
    });
  }
  if (typeof q?.getJobs !== "function") return null;
  const jobs = await q.getJobs([state], start, end);
  return (Array.isArray(jobs) ? jobs : []).map((job) => ({ id: job?.id, name: typeof job?.name === "string" ? job.name : null, deid: null, data: job?.data ?? null }));
}

/** The parsed `.data` of each id (null where it is missing or not JSON), one pipelined HGET. */
async function pendingData(q, ids) {
  const client = await q.client;
  const pipe = client.pipeline();
  for (const id of ids) pipe.hget(jobKeyOf(q, id), JOB_FIELD.data);
  const got = await pipe.exec();
  return ids.map((_, i) => {
    const [err, v] = got[i] ?? [];
    if (err || typeof v !== "string") return null;
    try {
      return JSON.parse(v);
    } catch {
      return null;
    }
  });
}

/**
 * The jobs queued or running on parked runs' targets (issue #647): `{ byKey, complete, tooMany }`, `byKey` a Map from
 * each matched target's `targetKeyOf` to the first such job's id, `complete` false when the scan did not see every job
 * (so a target with no match is NOT known to have none), `tooMany` true when that was because the queues hold more than
 * the budget (`PENDING_SCAN_BUDGET` ids, `PENDING_DATA_MAX` data reads), or `{ unreachable: true }`. `targets` is
 * `[{ kind, target, runId }]`, `runId` the park's own run, whose jobs are never its answer.
 *
 * WHY A QUEUE SCAN AND NOT THE ANSWER'S KEYS. A run's record is written at its end, so the answer's resume run leaves no
 * record while it is queued or running, and the park would go on offering a reply that resumes the same transcript a
 * second time. The keys an answer leaves are no better: its delivery id is fresh per answer, and its semantic window
 * (`repo#n:flow`) names the COMMENT trigger's flow, not the park's, and lapses after ten minutes while the run may go on
 * for an hour. Listing the running and waiting jobs is what can say "a run on this target is coming", the parked fold's
 * own answered rule one step early.
 *
 * WHAT IT READS (review round 2: reading every job whole made a busy queue cost every park its answer). Ids page by
 * page under one budget, and per id only the hash's `name` (the job's kind: `local` for cron, CLI and chained jobs,
 * skipped at once unless a local park is wanted) and `deid`, the semantic dedup id every receiver and console forge job
 * carries, whose `repo<sep>number` prefix IS `targetFor`'s target. Only a forge job of a wanted kind without one (a
 * recovery or a late message's job) has its `.data` parsed, for what `targetFor` reads and `recoveryOf` (`runIdOf`).
 * Compared in memory; ids alone come back. It stops early once every target is matched. Never throws.
 *
 * `states` (issue #882) are the queue states read, in order, `PENDING_STATES` by default, each over every queue before
 * the next: a target's first match wins, so a caller that wants a running job before a waiting one reads `active` first
 * (`run-api.mjs` `RUN_PATH_STATES`, a short link's) and gets the one running on any queue, and keeps `PENDING_STATES`
 * after it so a job that moves while the scan pages is still met. Every state read counts against the one budget.
 *
 * `questions` (issue #1470), `[{ kind, id, generation, same? }]`, are the open questions answered on their record, whose answer is no
 * job on their item but the one that carries their id at a generation that still stands (`askStands`: a report of what pi asked before
 * answers nothing it asks now): `byQuestion` maps each that has one to `{ jobId, by }`, `by` the console token's name.
 * Such a job is queued past its item's window and has no dedup id, so its data is read as any other of that kind is.
 */
export async function readPendingOnTargets({ queues, targets, questions = [], budget = PENDING_SCAN_BUDGET, page = PENDING_SCAN_PAGE, dataMax = PENDING_DATA_MAX, timeoutMs = FLEET_READ_TIMEOUT_MS, states = PENDING_STATES } = {}) {
  const want = new Map();
  for (const t of Array.isArray(targets) ? targets : []) {
    const key = targetKeyOf(t?.kind, t?.target);
    if (key !== null) want.set(key, typeof t.runId === "string" ? t.runId : null);
  }
  const asks = new Map((Array.isArray(questions) ? questions : []).filter((q) => /^[a-f0-9]{64}$/.test(q?.id ?? "") && isForgeKind(q.kind)).map((q) => [q.id, q]));
  if (want.size === 0 && asks.size === 0) return { byKey: new Map(), byQuestion: new Map(), complete: true, tooMany: false };
  const kinds = new Set([...[...want.keys()].map((k) => k.slice(0, k.indexOf("\u0000"))), ...[...asks.values()].map((q) => q.kind)]);
  const read = (async () => {
    const byKey = new Map();
    const byQuestion = new Map();
    let complete = true;
    let tooMany = false;
    let listed = 0;
    let parsed = 0;
    const match = (id, key, recoveryOf) => {
      if (key === null || !want.has(key) || byKey.has(key)) return;
      if (typeof id !== "string" || !RUN_ID_RE.test(id)) return;
      const own = want.get(key);
      if (own !== null && (id === own || recoveryOf === own)) return;
      byKey.set(key, id);
    };
    const fromData = (id, data) => {
      if (data === null || typeof data !== "object") return;
      if (data.purpose === "answer-draft" || data.answerDraft) return;
      const asked = data.questionAnswer?.id;
      if (asks.has(asked) && !byQuestion.has(asked) && askStands(asks.get(asked), data.questionAnswer.generation) && typeof id === "string" && RUN_ID_RE.test(id)) byQuestion.set(asked, { jobId: id, by: signerOf(data.console) });
      let target = null;
      try {
        target = targetFor(data.kind, data);
      } catch {
        target = null; // a hand-built entry with no folder or repo has no target
      }
      match(id, targetKeyOf(data.kind, target), runIdOf({ id, data }));
    };
    // The states outside and the queues inside (issue #882): a target's first match wins, so a state read first wins on
    // EVERY queue, and a job running on one host's queue is met before one waiting on the shared queue. A job still meets
    // its later states later, whichever queue holds it. A queue this reader cannot list is skipped for every later state.
    const list = Array.isArray(queues) ? queues : [];
    const unlistable = new Set();
    scan: for (const state of states) {
      for (const q of list) {
        if (unlistable.has(q)) continue;
        for (let start = 0; ; ) {
          if (byKey.size === want.size && byQuestion.size === asks.size) break scan;
          const room = budget - listed;
          const take = Math.min(page, room);
          // One id past the page says whether more follow, so a state that holds exactly the budget is complete.
          const rows = take > 0 ? await pendingPage(q, state, start, start + take) : await pendingPage(q, state, start, start);
          if (rows === null) {
            complete = false; // a queue this reader cannot list
            unlistable.add(q);
            break;
          }
          if (take <= 0) {
            if (rows.length > 0) {
              complete = false;
              tooMany = true;
              break scan;
            }
            break;
          }
          const mine = rows.slice(0, take);
          listed += mine.length;
          const needData = [];
          for (const row of mine) {
            if (row.data !== undefined) {
              fromData(row.id, row.data); // a queue double's whole job
              continue;
            }
            if (!kinds.has(row.name)) continue; // another kind (a cron or CLI job when no local park is wanted)
            // The item the dedup id begins with, read by the worker's one spelling of it (issue #932).
            const item = isForgeKind(row.name) && typeof row.deid === "string" ? semanticItemOfId(row.deid) : null;
            if (item) match(row.id, targetKeyOf(row.name, item), null);
            else needData.push(row.id);
          }
          if (needData.length > 0) {
            if (parsed + needData.length > dataMax) {
              complete = false;
              tooMany = true;
              break scan;
            }
            parsed += needData.length;
            const datas = await pendingData(q, needData);
            needData.forEach((id, i) => fromData(id, datas[i]));
          }
          if (rows.length <= take) break;
          start += take;
        }
      }
    }
    return { byKey, byQuestion, complete, tooMany };
  })();
  try {
    return await withTimeout(read, timeoutMs, { unreachable: true });
  } catch {
    return { unreachable: true };
  }
}

/**
 * One target's answer off a `readPendingOnTargets` result: `{ jobId }` (the job on its target, or null when the scan saw
 * everything and found none), `{ unknown: true, tooMany }` (a partial scan with no match; `tooMany` when the queues were
 * deeper than its budget) or `{ unreachable: true }`. The shape chat-mode's `pendingFactsOf` reads, for the parked
 * inbox's rows and the single-park reader alike.
 */
export function pendingScanFor(got, key) {
  if (!got || got.unreachable) return { unreachable: true };
  const id = key === null ? null : (got.byKey?.get(key) ?? null);
  if (id !== null) return { jobId: id };
  if (key !== null && got.complete) return { jobId: null };
  return { unknown: true, tooMany: got.tooMany === true };
}

/**
 * Whether a console's answer to `question` (`{ kind, id, generation, same? }`, a record or its public shape) waits in line or is being taken (issue #1470): `{ jobId, by }`, `{ jobId: null }`
 * where none does, `{ unknown: true }` where the queues were not seen whole, or `{ unreachable: true }`. The planner of a report
 * asks before it plans another one, and the page of the run that asked before it offers a form.
 */
export async function readPendingQuestionAnswer({ queues, question, budget, page, dataMax, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
  const got = await readPendingOnTargets({ queues, targets: [], questions: [question], budget, page, dataMax, timeoutMs });
  if (got.unreachable) return { unreachable: true };
  return got.byQuestion.get(question?.id) ?? (got.complete ? { jobId: null } : { unknown: true });
}

/** Whether one park is being answered now (issue #647, `readPendingOnTargets` for a single target): `pendingScanFor`'s shape. */
export async function readPendingAnswer({ queues, kind, target, runId = null, budget, page, dataMax, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
  const key = targetKeyOf(kind, target);
  if (key === null) return { unknown: true, tooMany: false };
  const got = await readPendingOnTargets({ queues, targets: [{ kind, target, runId }], budget, page, dataMax, timeoutMs });
  return pendingScanFor(got, key);
}

/**
 * One job's inbox for the run page: the job found by id in `queues` (the first that knows it), then, for a steer-armed
 * job, its queue state, whether its run takes messages now (`run:steer:open:<runId>`) and its entries without text.
 * Answers `{ invalid: true }` (an id outside the run-id charset), `{ found: false }`, `{ found: true, steer: false }`,
 * `{ found: true, steer: true, state, open (true, false, or null when unread), entries (null when unread), closed }` or
 * `{ unreachable: true }`, plus `continuesAs` (review F4: the id of the run's ACTIVE recovery job, `activeJobOfRun`)
 * when this job is not active but its run goes on under another id. Of the Job's `.data` it reads `steer` and
 * `recoveryOf` alone. `operator` adds who sent each and when pi read it (`publicInboxEntry`). Never throws.
 */
export async function readJobInbox({ redis, queues, jobId, operator = false, timeoutMs = FLEET_READ_TIMEOUT_MS } = {}) {
  if (typeof jobId !== "string" || !RUN_ID_RE.test(jobId)) return { invalid: true };
  const read = (async () => {
    const getJob = async (id) => {
      for (const q of Array.isArray(queues) ? queues : []) {
        if (typeof q?.getJob !== "function") continue;
        const job = await q.getJob(id);
        if (job && !leftBehind(job)) return { job, queue: q.name };
      }
      return null;
    };
    const job = (await getJob(jobId))?.job ?? null;
    if (!job) return { found: false };
    if (job.data?.steer !== true) return { found: true, steer: false };
    const runId = runIdOf(job);
    const [state, open, list] = await Promise.all([job.getState().catch(() => "unknown"), steerIsOpen({ redis, runId }), listInboxPublic({ redis, runId, authors: operator === true })]);
    const word = typeof state === "string" && BULL_STATE_RE.test(state) ? state : "unknown";
    const next = word === "active" ? null : await activeJobOfRun(getJob, runId, jobId);
    const nextId = typeof next?.job?.id === "string" && RUN_ID_RE.test(next.job.id) ? next.job.id : null;
    return {
      found: true,
      steer: true,
      state: word,
      open: open === true ? true : open === false ? false : null,
      entries: Array.isArray(list?.entries) ? list.entries.map((e) => publicInboxEntry(e, { operator: operator === true })) : null,
      closed: list?.closed === true,
      ...(nextId !== null ? { continuesAs: nextId } : {}),
    };
  })();
  try {
    return await withTimeout(read, timeoutMs, { unreachable: true });
  } catch {
    return { unreachable: true };
  }
}

export { readForkPoints, planRunFork, enqueueRunFork } from "./run-fork.mjs";
