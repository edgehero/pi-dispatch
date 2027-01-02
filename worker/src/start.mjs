import { makeLocalEventStore, startLocalEventReconciler } from "./local-event-store.mjs";
import { signsInOnly } from "./sign-in-packages.mjs";
import { overlayHasExtensions } from "./host-loads.mjs";
import { startFinishedJobSweep } from "./finished-jobs.mjs";
import { makeLocalEventRuntime } from "./local-event-runtime.mjs";
import { readLocalWorkspaceIdentity } from "./local-workspace.mjs";
import { makeHistoryReader, serveHistory } from "./history-reader.mjs";
import { serveArtifacts } from "./artifacts-channel.mjs";
import { keepServing } from "./keep-serving.mjs";
import { boundSubscriptionProviders, subscriptionIdentity } from "./subscription-runtime.mjs";
import { configuredMcpAuth, guardedMcpAuthStore } from "./mcp-auth-config.mjs";
import { mcpSignInsField } from "./mcp-sign-in-view.mjs";
import { configuredSubscriptions } from "./subscription-config.mjs";
import { publishSubscriptionStatus } from "./subscription-status.mjs";
import { makeAgentJobsUse, makeAgentUse } from "./agent-use.mjs";
import { guardedAgentAuth, makeAgentStandings, makeAgentTries, refuseExposedAgentAuth, wireAgentRuntime } from "./agent-wiring.mjs";
import { agentJobsField } from "./agents.mjs";
import { agentsNamedIn } from "./model-agents.mjs";
import { makePlanUse } from "./plan-use.mjs";
import { makeSignInWatch } from "./sign-in-watch.mjs";
import { readBusy as canaryBusy } from "./canary-lock.mjs";
import { makeReadModelRoles } from "./model-roles-file.mjs";
import { makeLastValidTriggers, makeReadModelAgents, makeReadModelPools } from "./model-pools-file.mjs";
import { makeWatchStore } from "./watch-store.mjs";
import { makeTouchStore } from "./touch-state.mjs";
import { makeTouchOutbox } from "./touch-outbox.mjs";
import { makeZeroTouchOutcomeReaper } from "./zero-touch-outcomes.mjs";
import { makeQuestionGroupStore } from "./question-groups.mjs";
import { makeQuestionGroupRuntime } from "./question-group-runtime.mjs";
import { makeModelPoolCheckRuntime } from "./model-pool-check-runtime.mjs";
import { makeAnswerDraftStore } from "./answerer.mjs";
import { makeAnswerDraftRuntime, readAnswerPending } from "./answerer-runtime.mjs";
import { forgeApiRoot, isForgeKind } from "./forges.mjs";
import { makeCountedDollars, residentSpends } from "./counted-dollars.mjs";
import { makeTakenDollars } from "./taken-dollars.mjs";
import { dollarWindowCaps, meteredMicros, valkeyEndpointTag } from "./dollar-budget.mjs";
import { recordQueueRetry } from "./defer-write.mjs";
import { lifecycleFollows, lifecycleJobFields, lifecycleRemovalLines, makeLifecycleFeed, makeLifecycleFeedReaper } from "./lifecycle-feed.mjs";
import { enqueueAnswerDraftJob, enqueueTriggerRunReporting } from "./queue.mjs";
import { cronJobId } from "./trigger-identity.mjs";
import { ROADMAP_TICK_MS, makeRoadmapCadence } from "./roadmap-cadence.mjs";
import { DRIVE_JOURNAL_MAX, compareStart, driveSkipsJob, jobIssueRefOf, jobItemRefOf, makeDriveStore, makeDriveSwitch, makeDriveTriggers, makeWorkReader } from "./roadmap-drive.mjs";
import { makeEditsWithLists, makeRoadmapEditOf, makeRoadmapEdits, makeRoadmapListEdits } from "./roadmap-edit.mjs";
import { makeRoadmapLists } from "./roadmap-lists.mjs";
import { makeDriveStarter, withProjectId } from "./roadmap-drive-start.mjs";
import { MANUAL_JOB_PREFIX, SCHEDULER_JOB_PREFIX, cronRunOf, cronRunPrefixes } from "./bullmq-internals.mjs";
import { makeWatchRuntime } from "./watch-runtime.mjs";
import { makeWatchDrainer } from "./watch-drainer.mjs";
import { makeWatchClosePolicy, makeWatchIssuePublisher } from "./watch-issue.mjs";
import { makeHealthIssues } from "./health-issue.mjs";
import { makeHealthMeasurer } from "./health-measurer.mjs";
import { declaredPlans } from "./declared-plans.mjs";
import { automationRows } from "./run-automation.mjs";
import { makeWeekCloser, makeWeekReader, makeWeekStore } from "./week-store.mjs";
import { makeAskNotes } from "./progress-asks.mjs";
import { makeGoalLook } from "./goal-look.mjs";
import { goalForFlow, goalsForFlow, makeGoalReader, readHolds } from "./goal-read.mjs";
import { makeGoalStore } from "./goal-store.mjs";
import { makeProgressLook, makeRunningItems } from "./progress-look.mjs";
import { makeGiven } from "./given.mjs";
import { makeGivenFiles } from "./given-files.mjs";
import { makeWeekPictures } from "./progress-picture.mjs";
import { makeProgressStore } from "./progress-store.mjs";
import { makePartTests } from "./progress-tests.mjs";
import { makeProbeRunner, realProbePath } from "./health-probe.mjs";
import { makeHealthRepair, makeHealthRepairStore } from "./health-repair.mjs";
import { makeHealthStore } from "./health-state.mjs";
import { makeProjectDayCap } from "./health-day-cap.mjs";
import { makeWatchIssueAdapter } from "./watch-issue-adapter.mjs";
import { checkFailoverCandidate, failoverEgressRequired, providerFailureOf } from "./model-failover.mjs";
import { reviewFlowsOf } from "./review-stage.mjs";
import { AFTER_MERGE_FORGES, entriesAsWritten, parseTriggers, parseTriggersDocument, TRIGGERS_FILE_VERSION } from "./triggers.mjs";
import { makeApprovalSessionCheck } from "./approval-session.mjs";
import { APPROVAL_FINISHED_TTL_MS, approvalChangeJobId, approvalCouncilJobId, makeApprovalStore } from "./approval-state.mjs";
import { makeApprovalRuntime, approvalExpiryJobId, approvalPolicyOf, changeApprovalFields, councilApprovalFields } from "./approval-runtime.mjs";
import { makeCheckApprovalPolicy } from "./approval-policy.mjs";
import { makeQuestionStore, questionAskerOf } from "./question-record.mjs";
import { makeEnqueueContinuation } from "./question-enqueue.mjs";
import { continuationFields, makeCheckQuestionPolicy, makeCheckResidentQuestionPolicy, makeQuestionRuntime } from "./question-runtime.mjs";
import { APPROVAL_LABEL } from "./parked.mjs";
import { makeWorkingLabel } from "./working-label.mjs";
import { createForkStore } from "./fork-store.mjs";
import { makeCheckForkPolicy } from "./fork-policy.mjs";
import { makeCheckMergePolicy } from "./merge-policy.mjs";
import { makeCheckModelSelectionPolicy } from "./model-selection-policy.mjs";
import { thinkingLevelAllowed } from "./thinking-level.mjs";
import { existsSync, readdirSync, readFileSync, statSync, watch } from "node:fs";
import { lookup as dnsLookup } from "node:dns/promises";
import { homedir, networkInterfaces, release as osRelease, userInfo } from "node:os";
import { dirname, basename, join, resolve as resolvePath, isAbsolute } from "node:path";
import { CONTAINER_GLOBAL_PI_DIR } from "./container-spec.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { keepMachines, machinesPath, ownValkeyUser } from "./valkey-machines.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";
import { configError, ensureJobsDir, ensureResidentsDir, ensureSandboxDir, ensureUnderAccountRoot, loadConfig } from "./config.mjs";
import { passwdNameFrom, probeTcpAddress, readSubuidRanges, resolveWorkerValkey } from "./podman-stack.mjs";
import { valkeyClientContext } from "./valkey-endpoint.mjs";
import { askedUntilBack, authRefusalFor, makeRedisClient, onValkeyError, parseConnection, valkeyAuthState, valkeyPasswordFor } from "./connection.mjs";
import { reconcileGated, reloadSchedules, removeSwitchedOff } from "./cron.mjs";
import { makeGitHubAuth } from "./get-token.mjs";
import { ForgeRetry, InfraRetry, NETNS_KEEPER_CRASH_LOOP, NETNS_KEEPER_NOT_HOLDING, checkDraftAnswerSource } from "./processor.mjs";
import { consoleDraftOf } from "./console-answer.mjs";
import { FAULT_GOES_ON_COMMENT, FAULT_HELD_COMMENT, FAULT_LATER_RUN_COMMENT, FAULT_OVER_COMMENT, FAILED_COMMENT, FAILED_COMMENT_BY_PROVIDER_FAILURE, FAILED_COMMENT_BY_REASON, HOST_FAULT_COMMENT, HOST_WAIT_COMMENTS, RECOVERY_HOST_LOST_COMMENT, ENDED_AFTER_TOOLS } from "./comment-tables.mjs";
import { DISK_HOLD_REASON } from "./disk-guard.mjs";
import { checkpointFloor } from "./disk-marks.mjs";
import { makeDiskKeeping } from "./disk-keeping.mjs";
import { makeDiskOperations } from "./host-disk.mjs";
import { hostRetryKey, jobStateNow, lostJobsOf } from "./host-lost.mjs";
import { jobsOn } from "./machine-names.mjs";
import { CONTAINER_INFRA_EXIT } from "./record-reason.mjs";
import { transientError } from "./transient.mjs";
import { makeGitHubHost } from "./github-host.mjs";
import { githubFailureFields } from "./octokit-log.mjs";
import { makeGitLabAuth } from "./gitlab-auth.mjs";
import { gitlabRemoteUrl, makeGitLabHost } from "./gitlab-host.mjs";
import { makeForgejoAuth } from "./forgejo-auth.mjs";
import { makeForgejoHost } from "./forgejo-host.mjs";
import { makeAzureAuth } from "./azure-auth.mjs";
import { azureRemoteUrl, makeAzureHost } from "./azure-host.mjs";
import { egressEnv, makeEgressPreflight } from "./egress.mjs";
import { checkSlotKey, endpointSlotKey, hash16, makeClaimSweeper, makeFleetLease, makeScopeClaimSweeper, scopeSlotKey } from "./fleet-lease.mjs";
import { lockClaimRows, makeLockStore } from "./named-locks.mjs";
import { MAX_SLOTS, loadModelEndpoints, modelEndpointsPath, readOverlayModels } from "./model-endpoints.mjs";
import { sweepSecretFiles } from "./secret-files.mjs";
import { makeEgressWiring } from "./egress-wiring.mjs";
import { grantsDirOf, runWithInput, sweepGrants } from "./endpoint-grants.mjs";
import { endpointsOverlap, loadPrivateEndpoints, privateEndpointsPath, privateFolderInsideJobPathSentence, privateFoldersInsideJobPaths } from "./private-endpoints.mjs";
import { builtinModel, checkModelsKnown } from "./model-catalog.mjs";
import { decisionModelIn } from "./model-status.mjs";
import { capabilityTokens, serializeCaps } from "./capabilities.mjs";
import { heldLabels, makeHostArch } from "./host-labels.mjs";
import { cronFingerprint } from "./fingerprint.mjs";
import { lostInLine, makeAwayLook, markSeen } from "./host-seen.mjs";
import { heldProviders, hostNamesField, liveHostNamesOf, makeHostRegistry, putBackField, readLiveHosts } from "./host-registry.mjs";
import { plainSettingsField } from "./plain-settings.mjs";
import { endpointStatusFields, ENDPOINT_STATUS_VERSION } from "./endpoint-status.mjs";
import { liveJobsFields, liveJobsOf } from "./live-jobs.mjs";
import { makeSandboxTelemetry, parseBudgetFrom, parseCpuReserve } from "./host-telemetry.mjs";
import { budgetField, readUserServiceLimits } from "./host-budget.mjs";
import { cgroupParentFor, helperName as cpuReserveHelperName, makeCpuReserve, removeKilledDoctorHelper, reservePlan } from "./cpu-reserve.mjs";
import { declaredCapabilities, makeImagePreflight, missingCapabilities } from "./image-preflight.mjs";
import { createWorker, JOB_TIMEOUT_MS, makeLiveProcessors, STALLED_FAILED_REASON } from "./index.mjs";
import { BACKSTOP_GRACE_MS } from "./job-limits.mjs";
import { loginOf } from "./job-logins.mjs";
import { BOOT_REFUSING_JOB_USER_CAUSES, DAEMON_FACTS_TIMEOUT_MS, jobUserRefusal, makeDaemonFactsReader, makeJobUserResolver, relabelsPrivateMounts, resolveImageUser } from "./job-user.mjs";
import { unenforcedSizeFlags } from "./job-size.mjs";
import { makeCollectChain } from "./outbox.mjs";
import { makeCollectPlan } from "./outbox-plan.mjs";
import { readOutcomes } from "./outcomes.mjs";
import { makePortfolioSnapshot, readLocalRuns } from "./portfolio-snapshot.mjs";
import { makeWorkSetStore } from "./work-set-store.mjs";
import { makeWorkSets } from "./work-set-start.mjs";
import { ROADMAP_READ_MS, memberRepo, readersOverOneRequest, readRoadmapItem, readByNames, readRoadmapItems } from "./roadmap-items.mjs";
import { githubRoadmapDoneReader, githubRoadmapItemReader, githubRoadmapReader } from "./roadmap-items-github.mjs";
import { gitlabRoadmapDoneReader, gitlabRoadmapItemReader, gitlabRoadmapReader, makeGitLabRoadmapRequest } from "./roadmap-items-gitlab.mjs";
import { forgejoRoadmapDoneReader, forgejoRoadmapItemReader, forgejoRoadmapReader } from "./roadmap-items-forgejo.mjs";
import { azureRoadmapDoneReader, azureRoadmapItemReader, azureRoadmapReader } from "./roadmap-items-azure.mjs";
import { ROADMAP_MAKE_GITHUB_PERMISSIONS, makeRoadmapAskTaker, makeRoadmapAsks } from "./roadmap-asks.mjs";
import { makeGoalAnswers } from "./roadmap-decisions.mjs";
import { makeRoadmapAudit, makeRoadmapListStore, makeRoadmapStore } from "./roadmap-store.mjs";
import { makeRoadmapSnapshot } from "./roadmap-snapshot.mjs";
import { makeCollectRoadmap } from "./roadmap-collect.mjs";
import { containerPackagePaths, PACKAGES_SUBDIR, readStageManifest, STAGE_MANIFEST } from "./packages.mjs";
import { makeCleanup, makeForgePreparers, makePrepareWorkspace } from "./prepare.mjs";
import { listRunningSandboxes, makeSandboxNetworkSweeper, makeSandboxRuntimeWatch, sandboxSyncRefusal } from "./sandbox.mjs";
import { createSandboxPreparer } from "./sandbox-prepare.mjs";
import { checkSandboxWorkspace } from "./sandbox-workspace-guard.mjs";
import { checkResidentFolders, makeResidentDirectories } from "./resident-folder-guard.mjs";
import { RESIDENT_CGROUP_PARENT, makeResidentRunner } from "./resident-container.mjs";
import { starterDeskReady, startersDirOf } from "./starter-format.mjs";
import { makeResidentModelStart, residentModelAdmission, residentModelDials, residentModelEndpointIds } from "./resident-models.mjs";
import { makeResidentEgress } from "./resident-egress.mjs";
import { makeResidentFeedFilter, makeResidentFeedReaper } from "./resident-feed-filter.mjs";
import { makeResidentLease, readResidentLease } from "./resident-lease.mjs";
import { makeResidentAuditCopy } from "./resident-audit-copy.mjs";
import { currentResidentSegment, makeResidentAudit, makeResidentAuditReaper, makeResidentRecords, makeResidentRecordsReaper } from "./resident-records.mjs";
import { fleetChatConsoleOf, makeFleetChatRelay } from "./fleet-chat-relay.mjs";
import { tokensFilePath } from "./console-tokens.mjs";
import { clearResidentPage, pushResidentSegment, readResidentPauses, readResidentRestarts, refuseResidentPage, setResidentPaused, takeResidentRestart, writeResidentElsewhereNote, writeResidentPage, writeResidentStatus } from "./resident-state.mjs";
import { makeResidentCredentials, revokeInstallationToken } from "./resident-credentials.mjs";
import { FORGE_TOKEN_REVOKE_MS } from "./forge-token-end.mjs";
import { makeResidentSegments } from "./resident-segments.mjs";
import { makeResidentEntriesReader, makeResidentSupervisor, residentKillSwitch } from "./resident-supervisor.mjs";
import { residentFolderRefusal, residentStartRefusal } from "./residents.mjs";
import { checkSecretFilesPlacement } from "./secret-files-placement.mjs";
import { startSandboxPrepareWorker } from "./sandbox-prepare-requests.mjs";
// Issue #1293 (INT-HOST-REQUESTS): the console's host requests, the worker restarting itself, and the settings changed since boot.
import { startHostRequestsWorker } from "./host-requests.mjs";
import { HOST_SEAL_KEY_FILE, hostSealOpener, loadHostSealKey } from "./host-seal.mjs";
import { makeGithubAppHook } from "./github-app-hook.mjs";
import { egressOps, makeHostOperations, receiverOps, runningJobRows } from "./host-operations.mjs";
import { RETIRE_HOLD } from "./consumer-supervision.mjs";
import { machineBeforeWorker, wireMachine } from "./machine-wiring.mjs";
import { makeCronFire, makeResidentLog, makeTriggersCopy, makeTriggersRestore } from "./host-elsewhere.mjs";
import { gitDirty, localRepoProblem } from "./git-dirty.mjs";
import { readFlowGate } from "./flow-gate.mjs";
import { headOf } from "./folder-git.mjs";
import { manualTriggerJobId } from "./job-id.mjs";
import { agentSignIns } from "./agent-sign-in.mjs";
import { clearLeftLogin, makeAuthOperations, makeHostLogins } from "./host-auth.mjs";
import { wiredHostUpgrade } from "./host-upgrade.mjs";
import { makeWorkerRestart } from "./worker-restart.mjs";
import { bootRestartNeeded } from "./restart-needed.mjs";
import { HOST_LIMITS, HOST_REQUESTS_VERSION } from "./setup-contract.mjs";
import { jobContainerName, sandboxNameOf } from "./container-names.mjs";
import { surveyImportPi } from "./import-pi.mjs";
import { agentDirFrom } from "./host-pi.mjs";
import { acquireSetupLockNamingStale } from "./setup-lock.mjs";
import { FAULT_SAID_MAX, makeFaultHold } from "./fault-hold.mjs";
import { makeFaultStore } from "./fault-store.mjs";
import { doctorKey, parseDoctorRecord, publishRedactor, redactText, secretValuesIn } from "./doctor-results.mjs";
import * as nodeFs from "node:fs";
import { makeSandboxInventory } from "./sandbox-inventory.mjs";
import { makeRetentionSweep, makeSweepFollowUps } from "./retention-sweep.mjs";
import { FORGE_JOB_RETENTION_S } from "./retention.mjs";
import { CHILD_STOP_GRACE_MS, DOCTOR_RETRY_AFTER_KILL_MS, DOCTOR_RUN_TIMEOUT_MS, makeDoctorSpawner } from "./doctor-spawner.mjs";
import { hostHasPending, parseLookRecord, publishCanaryFacts, publishPiUpdate, updatesLookKey, UPDATES_LOOK_EVERY_HOURS } from "./updates.mjs";
import { makePiUpdate } from "./pi-update.mjs";
import { makeCanaryRuns } from "./canary-host.mjs";
import { makeCanaryAdmission } from "./canary-admission.mjs";
import { makeHostBackup } from "./host-backup.mjs";
import { publishBackups } from "./backup-record.mjs";
import { canaryBoundMs, untilUpgradeDone } from "./host-operations.mjs";
import { piAiVersion } from "./pricing.mjs";
import { makePackageCanaryRuntime } from "./package-canary.mjs";

/** How often a host asks whether a person wants something of it, and how long applying it may take: several npm installs on a slow link. */
const UPDATES_RECONCILE_EVERY_MS = 2 * 60 * 1000;
const UPDATES_RECONCILE_TIMEOUT_MS = 15 * 60 * 1000;
import { fileURLToPath } from "node:url";
import { listSandboxes, readManifest, sandboxDeadline, sandboxManifestNewer, makeSandboxReaper } from "./sandbox-store.mjs";
import { artifactLimitsOf, makeArtifactsReaper, makeArtifactsRuntime } from "./artifacts.mjs";
import { makeResidentPagesReaper, makeResidentPagesRuntime } from "./resident-pages.mjs";
import { makeResidentPinsSync } from "./resident-pins.mjs";
import { makeResidentRoadmapSync } from "./resident-roadmap.mjs";
import { makeResidentNotes } from "./resident-notes.mjs";
import { makeResidentViewsSync } from "./resident-views.mjs";
import { makeProjectViewAudit, makeProjectViewStore } from "./project-view-store.mjs";
import { makeCollectView } from "./project-view-collect.mjs";
import { makeProjectViewFiles, readRepositoryViews } from "./project-view-files.mjs";
import { makeResidentPictures } from "./resident-pictures.mjs";
import { makeResidentQuestions } from "./resident-questions.mjs";
import { makeResidentMessageFlow } from "./resident-message-flow.mjs";
import { makeResidentMessages } from "./resident-messages.mjs";
import { makeResidentInboxSeq } from "./resident-seq.mjs";
import { makeResidentForgeRead, makeResidentForgeReader } from "./resident-forge-read.mjs";
import { makeItemSaid } from "./item-said.mjs";
import { artifactsComment } from "./artifacts-comment.mjs";
import { queueReceipt } from "./terminal-receipt.mjs";
import { makeReceiptPoster, receiptStands } from "./receipt-post.mjs";
import { makeSessionStore } from "./session-store.mjs";
import { makeFinishLines } from "./finish-line.mjs";
import { makeFoundIssues, makeWordsStart } from "./found-issues.mjs";
import { makeReviewTodo } from "./review-todo.mjs";
import { makeTaskEnds } from "./task-end.mjs";
import { makeSettled } from "./settled.mjs";
import { makeTaskPictures } from "./task-pictures.mjs";
import { scrubCredentials } from "./redact.mjs";
import { makeFindAgent, makeFindQuestionPause, makeCheckAutomationGone, makeCheckCouncilOff, makeCheckOnceSpent, makeCheckOnlyWhenOff, makeCheckPortfolioFlag, makeCheckRoadmapFlag, makeCheckPrivateEndpoints, makeCheckQuotaReserve, makeFindPlanCredit, makeCheckRetainSandbox, makeCheckSwitchedOff, makeCheckWaitSkew, makeDisarmOnce, makeSwitchedOffSince, watchSwitches, makeFindThinkingLevel, makeFindRequires, makeFindTriggerSize, makeFindKnowledge, makeFindSecretBundle, makeFindLocks, declaredLocks, keptPutBack } from "./triggers-file.mjs";
import { makePauseBoard } from "./question-pause.mjs";
import { makeQuestionPauseStore } from "./question-pause-store.mjs";
import { makeDefaultBranchLook, makeEndLostPause } from "./question-pause-ends.mjs";
import { makeBundleResolver } from "./secret-bundles.mjs";
import { makeKnowledgeLooks } from "./knowledge-looks.mjs";
import { makeKnowledgeNotes } from "./knowledge-notes.mjs";
import { makeKnowledgeRuntime } from "./knowledge-runtime.mjs";
import { makeKnowledgeCheck } from "./knowledge-check.mjs";
import { readRepositoryFiles } from "./knowledge-git.mjs";
import { hostLineIn, issueVouches, makeClosedSites } from "./closed-sites.mjs";
import { readFolderCommands, readRepositoryCommands } from "./command-source.mjs";
import { WATCH_DEBOUNCE_MS, changedWhileArming, makeWatchCloser, readBeforeArming } from "./watch-closer.mjs";
import { makePauseMarks } from "./pause-marks.mjs";
import { loadPauseWindows, PAUSE_WINDOWS_VERSION, heldByEverything, pauseHoldOf, pauseHoldOfEverything, pauseUntilMs } from "./pause-windows.mjs";
import { PAUSE_RELEASE_AGAIN_MS, releasePausedJobs } from "./pause-release.mjs";
import { checkProjectRows, danglingProjectRows, dollarCapsFor, dollarRowsWithoutCap, makeInFlight, loadScopedLimits, modelDollarRows, projectDollarCapsFor, SCOPED_LIMITS_VERSION, scopeClaimRows } from "./scoped-limits.mjs";
import { draftRepository } from "./task-draft-ref.mjs";
import { escapeControls, followUpsOptedOut, loadProjects, projectOf, projectOptsOut, projectsFingerprint } from "./projects.mjs";
import { envelopeDigest, envelopeInsideJobPaths, loadEnvelopeChecked } from "./envelope.mjs";
import { NO_ENVELOPE_FINGERPRINT, makeAllocationAudit, makeAllocationLogReaper, makeAllocationState } from "./allocation.mjs";
import { makeConsoleAudit, makeConsoleAuditReaper, mirrorRow } from "./console-audit.mjs";
import { makeProtectedChanges } from "./protected-change.mjs";
import { gitHubChangeLacks, gitHubChangeToken } from "./protected-change-forges.mjs";
import { makeApprovalFirst } from "./approval-first.mjs";
import { makeProtectedChangeStore } from "./protected-change-store.mjs";
import { effectiveCostCapMicros, optionalUsdMicros } from "./money.mjs";
import { turnsAsNumber } from "./no-limit.mjs";
import { makeOnFailure } from "./on-failure.mjs";
import { makeNeedsAbout } from "./needs-about.mjs";
import { makeNeedsDone } from "./needs-done.mjs";
import { makeLateTell, makeTaskClock } from "./task-clock.mjs";
import { makeNeedsPerson, makeOnNeedsPerson } from "./needs-person.mjs";
import { NOTIFY_SWITCH_VERSION, heldToSwitch, makeNotifySwitch } from "./notify-switch.mjs";
import { askedEventOf, openedNeedOf } from "./needs-person-events.mjs";
import { makeHookRunsPublisher } from "./hook-runs.mjs";
import { makeWaitChecker } from "./wait-check.mjs";
import { makeWaitState, sweepHeld } from "./wait-state.mjs";
import { hostQueueName, makeEveryJobQueue, makeQueue, enqueueFolderTaskJob, enqueueGoalsDraftJob, enqueueTaskDraftJob, enqueueForgeJob, enqueueLateForgeJob, enqueueMainCheckJob, enqueueWatchJob, enqueueStartedInvestigation, enqueueDispatcherDecisionJob, enqueueWorkflowStepJob, dispatcherDecisionJobId, discoverHostQueuesReporting, enqueueMergeGateJob, enqueueOutcomeJob, enqueueMergeReviewJob, enqueueCouncilJob, QUEUE } from "./queue.mjs";
import { makeDispatcherStore } from "./dispatcher-store.mjs";
import { makeDispatcherRuntime } from "./dispatcher-runtime.mjs";
import { makeWorkflowStore, workflowStepJobId } from "./dispatcher-workflow-store.mjs";
import { makeWorkflowRuntime } from "./dispatcher-workflow-runtime.mjs";
import { START_SWEEP_AFTER_MS, makeDispatcherStarter, makeProposer, makeStartAudit } from "./dispatcher-start.mjs";
import { startEndOf, startOfRun } from "./dispatcher-start-job.mjs";
import { makeStartStore } from "./dispatcher-start-store.mjs";
import { Octokit } from "@octokit/rest";
import { octokitLogOptions } from "./octokit-log.mjs";
import { heldAfter } from "./merge-bar.mjs";
import { makeMergeGate, mergeGateJobId } from "./merge-gate.mjs";
import * as mainForge from "./main-check-forges.mjs";
import { makeMainAsk, makeMainFixes } from "./main-check-fix.mjs";
import { MAIN_BY, makeMainChecks, makeTestState, takeOutWords } from "./main-check-start.mjs";
import { makeMainStore } from "./main-check-store.mjs";
import * as mergeGateReads from "./merge-gate-reads.mjs";
// Issue #834: the ONE file that merges, imported here alone and handed to the gate (no-automatic-merge.test.mjs).
import { makeTaskOpen } from "./merge-open.mjs";
import { mergeGrantedPullRequest } from "./merge-gate-github.mjs";
import { forgejoMergeRequest, mergeGrantedForgejoPullRequest } from "./merge-gate-forgejo.mjs";
import * as forgejoWorkReads from "./merge-gate-forgejo-reads.mjs";
import { makeForgejoRequest } from "./merge-gate-forgejo-reads.mjs";
import { gitlabMergeRequest, mergeGrantedGitLabMergeRequest } from "./merge-gate-gitlab.mjs";
import * as gitlabWorkReads from "./merge-gate-gitlab-reads.mjs";
import { mergeGrantedAzurePullRequest } from "./merge-gate-azure.mjs";
import { makeAzureRequest } from "./merge-gate-azure-reads.mjs";
import { forgejoRemoteUrl } from "./forgejo-host.mjs";
import { makeMergeGateStore } from "./merge-gate-store.mjs";
import { makeAskTimes } from "./ask-time.mjs";
import { makeItemClosedCheck } from "./item-closed.mjs";
import { makeReviewedBefore, makeWorkGateNote, makeWorkRecorder, makeWorkReviewNote, makeWorkStore, makeWorkTitleNote, reviewedItemOf, workFactsOf, workItemOf, workRecordKey } from "./work-record.mjs";
import { makePersonTests } from "./person-tests.mjs";
import { WORK_LOOK_LIMITS, limitedWorkReads, makeWorkLook, parseWorkItem } from "./pr-look.mjs";
import { readRefusals, readRunRefusals } from "./egress-refusals.mjs";
import { readItemText } from "./steps-draft-read.mjs";
import { makeOutcomeStore } from "./outcome-store.mjs";
import { OUTCOME_SWEEP_MS, makeOutcomeFollower } from "./outcome-follow.mjs";
import { taskEnding } from "./follow-up.mjs";
import { makeFollowUps, makeItemAsked, makeItemBusy, makeItemOpen } from "./follow-up-start.mjs";
import { azureGateAdapter, forgejoGateAdapter, githubGateAdapter, gitlabGateAdapter, secondAccount } from "./merge-gate-forges.mjs";
import { makeMergeReview, makeReviewStart } from "./merge-review.mjs";
import { commentTriggerOf, councilReplyWay, makeCouncilSwitches } from "./council-decide.mjs";
import { makeCouncilStore } from "./council-record.mjs";
import { makeCouncilRuntime } from "./council-runtime.mjs";
import { makeCouncilSeen } from "./council-restored.mjs";
import { councilEndOf, makeCouncilStop } from "./council-overrule.mjs";
import { makeCouncilAudit } from "./council-settle.mjs";
import { removeQueuedJob, requestCancel } from "./cancel-state.mjs";
import { makeRoadmapRequests } from "./council-roadmap.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { makeTaskDrafts } from "./task-draft.mjs";
import { makeTaskDraftRuntime } from "./task-draft-runtime.mjs";
import { makeFixDrafts } from "./fix-draft.mjs";
import { makePartsDrafts } from "./parts-draft.mjs";
import { draftsBySubject, makePartsDraftRuntime } from "./parts-draft-runtime.mjs";
import { makePlanDrafts } from "./plan-draft.mjs";
import { makePlanDraftRuntime } from "./plan-draft-runtime.mjs";
import { makeStepsDrafts } from "./steps-draft.mjs";
import { makeStepsDraftRuntime } from "./steps-draft-runtime.mjs";
import { makeGoalsDrafts, makeGoalsPi } from "./goals-draft.mjs";
import { makeGoalsLookClock } from "./goals-draft-clock.mjs";
import { makeGoalsDraftRuntime } from "./goals-draft-runtime.mjs";
import { makeFixDraftRuntime } from "./fix-draft-runtime.mjs";
import { isDraftJob } from "./fix-draft-ref.mjs";
import { readRepositorySkills } from "./repository-skills.mjs";
import { makeSkillAskTaker, readHostSkills } from "./skill-ask-taker.mjs";
import { makeSameTaskTaker } from "./same-task-taker.mjs";
import { makeLookFirst, makeOwnTried, makeTrusts } from "./look-first.mjs";
import { makeNewTasks } from "./new-task.mjs";
import { makeGiveGoal } from "./new-task-goal.mjs";
import { makeItemComment, makeLabelJob, makeNewTaskTaker, makeOpenNow, makeTaskStartCheck } from "./new-task-taker.mjs";
import { makeCameBack } from "./came-back.mjs";
import { makeTodoTasks } from "./todo-tasks.mjs";
import { makeOwnPlacement, makeOwnQueuePaused, taskQueueOf } from "./job-placement.mjs";
import { folderTaskFacts, makeFolderTasks } from "./folder-tasks.mjs";
import { parseLocalItem } from "./local-item.mjs";
import { makeFolderQuestionPolicy, makeFolderTaskRuntime } from "./folder-task-runtime.mjs";
import { makeFolderTaskTaker } from "./folder-task-taker.mjs";
import { makeFolderApply, serveFolderChanges } from "./folder-apply-operation.mjs";
import { makeDraftFolder, makeFolderLook, makeRefusesFolder } from "./folder-look.mjs";
import { FOLDER_CHANGES_STORE } from "./artifacts-record.mjs";
import { DISPATCH_RUN_COUNT_SCRIPT } from "./dispatch-run.mjs";
import { CLOSE_GITHUB_PERMISSIONS, ITEM_CLOSERS, ITEM_LABELERS, ITEM_LINKERS, ITEM_MAKERS } from "./new-task-forges.mjs";
import { makePlans, planNeedsOf } from "./goal-plan.mjs";
import { makePlanTaker } from "./goal-plan-taker.mjs";
import { ownLabelStart, ownOptionsOf } from "./new-task-job.mjs";
import { jobIsLiveById, liveUndatedJob } from "./deferred-gate.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";
import { endpointShown, execDockerBounded, makeDockerEndpointResolver, makeJobContainerLister, makeLocalBackend, makeReaper, makeStopContainer, quotedShown } from "./backend-local.mjs";
import { NETNS_KEEPER_MIN_AGE_MS, NETNS_KEEPER_YOUNG_MARGIN_MS, runtimeFromFacts } from "./netns-keeper.mjs";
import { makeBackendRegistry, reapAll, resolveBackendName } from "./backend-registry.mjs";
import { DEFAULT_BACKEND, DOCKER_ENDPOINT_LOCAL, OPENSHELL_BACKEND, OPENSHELL_BACKENDS, OPENSHELL_BIND_BACKEND, PODMAN_ADDS_NO_MOUNTS, PODMAN_BACKEND, PODMAN_BOUNDS_DELEGATED, PODMAN_SERVICE_LOCAL, backendFor, hostBackendsField, isPerMachineHost, observationRefusalIsTransient, observationRefusals, unobservedFloor } from "./backends.mjs";
import { makeOpenshellBackend, makeOpenshellReaper, openshellBootVersions } from "./backend-openshell.mjs";
import { PODMAN_BOOT_REFUSING_CAUSES, PODMAN_INFO_TIMEOUT_MS, cachedPodmanInfo, decidePodmanJobUser, makePodmanBackend, makePodmanInfoReader, makePodmanReaper, observePodman, podmanConfRefusal, unavailableFor, podmanConfWidening, podmanJobUserRefusal, resolvePodmanImageUser } from "./backend-podman.mjs";
import { makePodmanServiceReader, onceFs, makeRootfulMemory, observeHost, observeRootfulConf, readRootfulService, rootfulConfRefusal, rootfulConfRetries, rootfulUnreadList, runtimeObservationKey } from "./runtime-observations.mjs";

import { makeRunContainer } from "./run-container.mjs";
import { makeContainerActivity } from "./container-activity.mjs";
import { declaredProviderKey, piProviders, providerKeyCandidates, resolveProviderCredential } from "./env-allowlist.mjs";
import { isOAuthTokenValue } from "./provider-key.mjs";
import { parseAllowlist } from "./egress-allowlist.mjs";
import { mcpGrantsFor } from "./mcp-grants.mjs";
import { heldRelayFolder, noteRelayAgreement, relayAgreement } from "./model-relay-files.mjs";
import { makeRelayTelemetry } from "./model-relay-host.mjs";
import { clearRelayFiles, makeModelRelayGate } from "./model-relay-job.mjs";
import { RELAY_AGREEING_RUNS, relayAgrees } from "./model-relay-record.mjs";
import { jobTakesMcpToken, makeMcpCheck, reservedJobNames } from "./mcp-preflight.mjs";
import { makeSecretsResolver, realExecutable } from "./secrets.mjs";
import { makeScriptGate, scriptJobPaths } from "./script-roots.mjs";
import { ownPaths } from "./run-roots.mjs";
import { servableSecretProfiles } from "./secret-profiles.mjs";
import { buildRecord, RUNNER_COMPLETED_REASONS, EXIT_OOM_KILLED, makeFindPreviousRun, makeLogReaper, makeLogSink, makeReadRecord, makeRecordWriter, makeSettledRecord, newerRecord, recordOfThisJob, recordReadable, RUNNER_POLICY_REASONS, sanitizeJobId, UNREADABLE_RECORD } from "./run-history.mjs";
import { openRunSpent as makeRunSpent } from "./run-spent.mjs";
import { keepStepTimes, withLastStepTimes } from "./step-times.mjs";
import { makeRunMirror, mirrorWindowMs, readMirroredRecord } from "./run-mirror.mjs";
import { holdsRunRecord, makeRunsEver } from "./runs-ever.mjs";
import { makeLiveTranscriptOpener } from "./live-transcript.mjs";
import { makeInboxRelay } from "./inbox-relay.mjs";
import { isFinalOutcome, makeLateForge, settleInbox } from "./inbox-settle.mjs";
import { inboxKeys, keepInbox } from "./steer-inbox.mjs";
import { makeHeldSettle } from "./held-settle.mjs";
import { readProgressKey, readStepsKey } from "./run-progress.mjs";
import { makeSkillSteps } from "./skill-steps-read.mjs";
import { makeStatusCommenter, makeStatusCommentRegistry, renderStatusText, STATUS_OUTCOMES, STATUS_RETRYING } from "./status-comment.mjs";
import { readOverlay, resolveSettings, SETTINGS_VERSION } from "./runtime-settings.mjs";
import { JOB_DATA_VERSION } from "./job-data-version.mjs";
import { usdFingerprint } from "./dollar-fingerprint.mjs";
import { authoredCron, envelopeJobPaths, loadSchedules, makeRestingRoadmaps, offScheduleIds, offScheduleOf, servedSchedules, triggerMounts } from "./schedules.mjs";
import { makeStallGuard } from "./scheduler-stall-guard.mjs";
import { makeWorkspaceCheckpointer } from "./workspace-checkpoint.mjs";
import { makeRunBudgetLedger } from "./run-budget-ledger.mjs";
import { normalizeHost } from "./run-checkpoint.mjs";
import { isRecoveryArmed, makeHostLostSweep, makeRecoveryEnqueuer, makeSalvager, pointedJobDirs, runIdOf, sweepOrphanJobDirs } from "./recovery-queue.mjs";
import { finishModelAttempt, keepModelAttempt, modelAttemptIdOf } from "./model-attempts.mjs";
import { MODEL_SELECTION_FINISH } from "./model-selection-record.mjs";
import { finishModelSelection, identityForModelSelection, keepModelSelection } from "./model-selection-state.mjs";
import { finishLoginPin, keepLoginPin } from "./login-pins.mjs";
import { makeFolderLoginHere, makeKeptLogins, makeLoginDeps, makeSourceOf } from "./login-runs.mjs";
import { wireLoginOperations } from "./login-wiring.mjs";


/** How long boot will wait for `docker image inspect` before shipping without a digest. */
const BOOT_IMAGE_TIMEOUT_MS = 5_000;

/** How often the host row's `credProviders` (issue #1155) is asked again at most: every provider's gate reads auth.json. */
const CRED_PROVIDERS_MS = 60_000;

/**
 * How long boot waits for the daemon facts read (issues #341 and #345): the image read's 5 s, unless the floor asks for a
 * word only a DAEMON observation earns (`isolation`, `mountSet`), when it waits the facts read's own bound plus 2 s. A
 * busy host's `docker info` is the slow read, and a floor this boot met from the table before must not exit 1 on every
 * restart of a healthy daemon. Exported for its test.
 */
export function bootFactsBoundMs({ backends, backendFloor }) {
	const needsDaemon = unobservedFloor(backends, backendFloor, { [DOCKER_ENDPOINT_LOCAL]: true }).length > 0;
	return needsDaemon ? DAEMON_FACTS_TIMEOUT_MS + 2_000 : BOOT_IMAGE_TIMEOUT_MS;
}

/**
 * How long after a failed forge-auth re-resolve before another job is allowed to try again (issue #316).
 *
 * The in-flight promise dedupes concurrent callers; this bounds sequential ones. Thirty seconds is short
 * enough that a forge coming back is picked up within one job of it, and long enough that a worker
 * draining a thousand-job backlog against a forge that is still down opens tens of identity calls rather
 * than a thousand -- each of which can otherwise sit on undici's 300-second header timeout with the queue
 * waiting behind it.
 */
const AUTH_RETRY_COOLDOWN_MS = 30_000;

/**
 * How long a job will wait for a forge-auth re-resolve before giving up on it.
 *
 * This is the bound that keeps the re-resolve off the critical path, and without it the feature is a
 * wedge rather than a repair. `mintToken` is awaited inside `runJob`, none of the four identity
 * resolvers passes an `AbortSignal`, and undici's default `headersTimeout` is FIVE MINUTES -- so a forge
 * that accepts the connection and then answers nothing (a load balancer draining, a firewall that drops
 * rather than rejects) would hold every job for that long, with BullMQ renewing the lock the whole time
 * so nothing ever stalls out. At `PI_CONCURRENCY=1` that is the queue stopped, with no error line.
 *
 * Ten seconds is far longer than a healthy `GET /user` and far shorter than anything an operator would
 * call a hang. Losing the race does not cancel the underlying call: it is left to settle into the
 * cooldown, so the next job still benefits from whatever it eventually learns.
 */
const AUTH_RESOLVE_TIMEOUT_MS = 10_000;

/**
 * How long a fleet-wide scope claim lives. `JOB_TIMEOUT_MS` plus slack. Until issue #888 a container could not outlive
 * that ceiling, which is what made a refresh unnecessary. Since #888 a job runs as long as it keeps working, so the
 * processor RENEWS every claim it holds every `CLAIM_REFRESH_MS` (index.mjs) for as long as the job runs: the TTL now
 * bounds only how long a claim outlives a worker that died, which is what it bounded before for a job that ended.
 */
const SCOPE_CLAIM_TTL_MS = JOB_TIMEOUT_MS + 5 * 60 * 1000;

/**
 * This worker's own package version, for the registry row (issue #57): a rolling upgrade should be
 * visible as a fact about the fleet rather than as a diff someone has to run. Read once, and never
 * fatal -- an unreadable manifest costs a blank field, not a boot. npm always ships `package.json`
 * whatever `files` says, so this resolves from an installed package as well as from a checkout.
 */
const WORKER_VERSION = (() => {
	try {
		return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version ?? "";
	} catch {
		return "";
	}
})();

// `makeWatchCloser` lives in its own module since issue #301 (the receiver's triggers watch registers
// the same handle); re-exported here so every existing importer keeps its address.
export { makeWatchCloser } from "./watch-closer.mjs";

/** How many jobs whose `ended` line `recordRun` wrote are remembered until their queue move (issue #1136, `endedHere`). */
const ENDED_HERE_MAX = 4096;

/** The bound on `recordRun`'s final status edit for an attempt that registered no commenter, as the commenter's own. */
const STATUS_UNREGISTERED_EDIT_MS = 4_000;

/**
 * The approval expiry job's options (issue #649): its id is the request's own (`approvalExpiryJobId`), and it is a
 * forge-kind job built from the request's `resumeJob`, so it is kept as long as a forge job (`FORGE_JOB_RETENTION_S`,
 * in SECONDS: BullMQ's `removeOn*.age`), the window in which its id still answers a second enqueue as the same job.
 */
export function approvalExpiryJobOpts(jobId) {
	return { jobId, attempts: 2, backoff: { type: "exponential", delay: 5000 }, removeOnComplete: { age: FORGE_JOB_RETENTION_S }, removeOnFail: { age: FORGE_JOB_RETENTION_S } };
}

/**
 * Race a read against a fuse, and CLEAN THE FUSE UP whichever side wins (issue #300). The fuse is
 * unref'd, deliberately: it exists so a wedged docker daemon cannot hold boot, and it must never itself
 * hold the process. But unref'd is not cleaned up (#295's lesson, both halves): when the read won, the
 * old inline race left its five-second timer armed for the full term. The LOSING read stays pending --
 * a wedged `docker inspect` has no cancel -- which is the read-is-a-nicety posture the call site
 * documents, unchanged here.
 *
 * NOT FOR BARE CONTEXTS, and the boundary is the fuse's own unref: awaited when nothing else holds the
 * event loop, the fuse never fires and node exits mid-await (measured, exit 13). In this boot the shared
 * redis client and the workers hold the loop, so the fallback always arrives; a caller with an empty
 * loop needs a ref'd timer and a different trade.
 *
 * EXPORTED for the reason `makeWatchCloser` is: the cleared-fuse property is not observable through a
 * full boot without racing every other timer the boot arms, and a guarantee the shutdown story rests on
 * deserves a deterministic pin rather than a census.
 */
export async function settleWithin(promise, ms, fallback) {
	let timer = null;
	try {
		return await Promise.race([
			promise,
			new Promise((resolve) => {
				timer = setTimeout(() => resolve(fallback), ms);
				timer.unref?.();
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * How long a queue's close waits for each of its two steps before it stops waiting (issue #813): first for the
 * connection's own start, then for the close itself, after which the queue is disconnected. Five seconds, the bound the
 * backend registry refusal already gave the same handles, which reads it from here. Against a live server the start
 * settles in milliseconds (it is the INFO below) and a queue's close in about as long, so neither bound is reached by a
 * queue's close that would have ended. A Worker's close also waits for the job it is running, so the one Worker closed
 * this way gets a longer close step (`SANDBOX_CONTROL_CLOSE_BOUND_MS`).
 */
export const QUEUE_CLOSE_BOUND_MS = 5_000;

/**
 * The sandbox control Worker's bound for its CLOSE step (issue #813); its start keeps `QUEUE_CLOSE_BOUND_MS`. A
 * Worker's close waits for the job it is running, and nothing aborts that job first: the control Worker is not among
 * the workers `createWorker`'s stop cancels, and a human's preparation (a clone, a checkout) is not a paid run to cut
 * short. Under the queues' five seconds a preparation still running was cut off with Valkey up (measured: an 8 s job
 * left `active` at 5001 ms, where the unbounded close waited 8006 ms and the job completed). Twenty seconds, so the two
 * waits together (25 s) stay inside the 30 s that systemd (`TimeoutStopSec`) and launchd (`ExitTimeOut`) give a stop
 * (`service.mjs`). nssm waits 15 s after its Ctrl-C (`AppStopMethodConsole 15000`), so on Windows a preparation past
 * about 15 s is still ended by nssm's later stop methods, as it was under the unbounded wait. One that outlasts this
 * bound is disconnected like a queue, its job left `active` for BullMQ's stalled check.
 */
export const SANDBOX_CONTROL_CLOSE_BOUND_MS = 20_000;

const TIMED_OUT = Symbol("timed out");

/**
 * `promise`'s own outcome, `{ value }` or `{ error }`, or `TIMED_OUT` once `ms` has passed; never rejects. The timer is
 * REF'D, unlike `settleWithin`'s fuse, and cleared whichever side settles: a queue is closed where nothing else may hold
 * the event loop (a refused boot draining to its exit code, a test's teardown), and an unref'd timer awaited there never
 * fires, so node would abandon the await with the queue still open. Cleared, it holds the loop no longer than the wait.
 */
async function outcomeWithin(promise, ms) {
	let timer = null;
	try {
		return await Promise.race([
			Promise.resolve(promise).then(
				(value) => ({ value }),
				(error) => ({ error }),
			),
			new Promise((resolve) => {
				timer = setTimeout(() => resolve(TIMED_OUT), ms);
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * The close `closeQueueSettled` and `settleCloseOf` share. It waits for the queue's start (`waitUntilReady`), at most
 * `readyMs`, its failure ignored; then runs `close`, at most `closeMs`. A close that settled in time answers with its
 * own value or rejection. One that did not is left pending and the queue is disconnected, as the backend registry
 * refusal does: a queue whose connection came up closes by sending QUIT and awaiting the reply, which a server that
 * stopped answering never sends. The disconnect is not awaited (BullMQ's awaits the start, which may never come), and
 * its rejection is observed so it cannot surface as an unhandled one.
 *
 * After the close, whatever its outcome, each of the queue's connections gets a no-op `error` listener. BullMQ's
 * `RedisConnection` constructor re-emits its start's rejection as an `error` on itself (`initializing.catch`), and its
 * close strips every listener from it first (`removeAllListeners`). When the close lands during a connect attempt
 * after a failed one, on a connection that never became ready, the start then rejects with the failed attempt's error
 * and the emit finds no listener: an unhandled rejection (measured: now and then against a refused port, and every
 * close after about 10 s against a host that drops packets). Attached before the close, the listener would be stripped
 * with the rest. Each in a try: the connections are BullMQ's own objects, and nothing here may replace the close's
 * answer.
 */
async function closeWithin(queue, close, { readyMs, closeMs }) {
	await outcomeWithin(Promise.resolve().then(() => queue.waitUntilReady?.()), readyMs);
	const closed = await outcomeWithin(Promise.resolve().then(close), closeMs);
	for (const connection of [queue.connection, queue.blockingConnection]) {
		try {
			connection?.on?.("error", () => {});
		} catch {
			// a connection that takes no listener has none to re-emit to
		}
	}
	if (closed !== TIMED_OUT) {
		if ("error" in closed) throw closed.error;
		return closed.value;
	}
	try {
		void Promise.resolve(queue.disconnect?.()).catch(() => {});
	} catch {
		// a queue with nothing left to drop
	}
	return undefined;
}

/**
 * Closes a BullMQ Queue only after its connection's own start has settled, and never throws. BullMQ's
 * `RedisConnection.init` sends an INFO (the server's version and type) that nothing in BullMQ awaits; a queue closed
 * while that INFO is still pending on a fail-fast client (`enableOfflineQueue: false`) rejects it as an UNHANDLED
 * rejection, inside BullMQ ("Stream isn't writeable and enableOfflineQueue options is false", measured in CI on the
 * boot that refuses right after making the reconcile queue, issue #645's PR). Waiting for `waitUntilReady` (its failure
 * swallowed here) lets that INFO land or fail inside the init's own handling first.
 *
 * BOUNDED, by `QUEUE_CLOSE_BOUND_MS` (issue #813). A long-lived queue's start never ends when nothing answers
 * VALKEY_URL: BullMQ's `waitUntilReady` resolves on `ready` and rejects only on `end`, and the client retries forever,
 * so the unbounded wait held a stopping worker until its supervisor killed it, and the release workflow's suite for six
 * hours. A fail-fast client's start does end, but not always inside the bound: against a host that drops packets the
 * reconcile queue's client gives up after about 6.4 s (three 2 s connect timeouts and two 200 ms retry delays,
 * `parseConnection`). Once the bound has passed the queue is closed anyway: BullMQ's close of a connection still
 * starting disconnects it and swallows the start's own rejection, and the start's re-emitted `error` meets the
 * listener `closeWithin` leaves behind. It is the hazard `receiver/src/start.mjs` avoids by releasing the raw client
 * instead. Exported for the test, with the bound as an option for the same reason.
 */
export async function closeQueueSettled(queue, { boundMs = QUEUE_CLOSE_BOUND_MS } = {}) {
	if (!queue) return;
	try {
		await closeWithin(queue, () => queue.close?.(), { readyMs: boundMs, closeMs: boundMs });
	} catch {}
}

/**
 * Routes a queue's own `close` through `closeQueueSettled`'s bounded wait, in place, so every closer that holds the
 * queue (the closer list, the worker's shutdown) gets the settled close without a wrapper object. Unlike
 * `closeQueueSettled` it keeps the close's own answer, a rejection included, when the close settles in time. Idempotent,
 * and a queue with no `close` is left as it is. `closeBoundMs` bounds the close step alone, `boundMs` by default: a
 * Worker whose close waits for a job it must let finish passes a longer one (`SANDBOX_CONTROL_CLOSE_BOUND_MS`).
 */
export function settleCloseOf(queue, { boundMs = QUEUE_CLOSE_BOUND_MS, closeBoundMs = boundMs } = {}) {
	if (!queue || typeof queue.close !== "function" || queue.close.settled === true) return queue;
	const close = queue.close.bind(queue);
	const settled = (...args) => closeWithin(queue, () => close(...args), { readyMs: boundMs, closeMs: closeBoundMs });
	settled.settled = true;
	queue.close = settled;
	return queue;
}

/**
 * The triggers file's live reload (issue #761), EXPORTED apart from its watcher like `reloadPauseWindows`. The cron
 * reload is `reloadSchedules`'s, unchanged: a file that does not load keeps the running schedules
 * (`schedules_reload_invalid`). One state rides beside it, `state.newer`: SET when the loader refused the file as one
 * a newer pi-dispatch wrote (its configError's `.newer`), logged `triggers_reload_newer`, and CLEARED the next time the
 * file loads. An edit that breaks the file leaves it as it was: that says nothing about what the newer file held. The
 * processor defers every job while it is set (`triggersNewer`), since the last good copy every reader would fall back
 * to is no longer what the operator wrote. `reload` and `load` are injectable for tests; the rest is
 * `reloadSchedules`' own options.
 */
export async function reloadTriggersFile(config, queue, state, { reload = reloadSchedules, load = loadSchedules, ...options } = {}) {
	let loaded = false;
	let thrown = null;
	const loadFn = (cfg, opts) => {
		try {
			const schedules = load(cfg, opts);
			loaded = true;
			return schedules;
		} catch (error) {
			thrown = error;
			throw error;
		}
	};
	const result = await reload(config, queue, { ...options, loadFn });
	if (loaded) {
		state.newer = false;
	} else if (thrown?.newer === true) {
		state.newer = true;
		options.log?.("triggers_reload_newer", { reason: thrown?.message ?? String(thrown) });
	}
	return result;
}

/**
 * Watch the DIRECTORY holding the triggers file (robust to the admin's atomic tmp+rename, which swaps the
 * inode a file-watch would lose), debounce, and re-reconcile the cron schedulers on change via
 * `reloadTriggersFile` (which keeps `state.newer`, issue #761). Best-effort: a platform without `fs.watch` logs and
 * the worker keeps its boot-time schedulers. The FSWatcher is unref'd (the debounce it arms is NOT), and the returned
 * closer is what `startWorker` registers so the watch dies with the worker that armed it (issue #295).
 */
function watchTriggersFile(config, queue, log, ref, registry, tz, fleet, atBoot, afterReload = () => {}, state = { newer: false }, watchFn = watch) {
	const path = config.triggersFile;
	const dir = dirname(path) || ".";
	const file = basename(path);
	const handles = { watcher: null, timer: null, closed: false };
	const closer = makeWatchCloser(handles, log);
	const readFile = () => readFileSync(path, "utf8");
	// The baseline is what the BOOT LOAD read, handed in: the reconcile above and everything between it and
	// this arm -- the endpoint probe, forge auth, the reaper, Valkey -- is the window an edit is lost in
	// (issue #386). A baseline taken here would measure the arming instead.
	readBeforeArming(handles, readFile, atBoot);
	try {
		handles.watcher = watchFn(dir, (_event, changed) => {
			if (handles.closed) return; // see makeWatchCloser: by construction, not by a delivery rule
			if (changed && changed !== file) return; // only our file (a null name -> reload to be safe)
			clearTimeout(handles.timer);
			// Issue #504 part B: a cron folder or a skills dir an edit adds is a new job path, so the envelope's place is
			// judged again after every triggers reload.
			handles.timer = setTimeout(() => void reloadTriggersFile(config, queue, state, { log: closer.reloadLog, ref, registry, tz, fleet }).then(() => afterReload(closer.reloadLog)), WATCH_DEBOUNCE_MS);
		});
		handles.watcher.unref?.();
		log("triggers_watching", { path });
	} catch (err) {
		log("triggers_watch_unavailable", { reason: err?.message });
	}
	// ONLY WHEN THE BYTES MOVED, because this one costs a Valkey round trip and a reconcile: a quiet boot
	// must not pay for the race it did not lose, and must not log a second `schedules` line saying nothing
	// changed.
	if (changedWhileArming(handles, readFile)) {
		log("triggers_reread_after_arming", { path });
		void reloadTriggersFile(config, queue, state, { log: closer.reloadLog, ref, registry, tz, fleet }).then(() => afterReload(closer.reloadLog));
	}
	return closer;
}

/**
 * The pause-windows reload, EXPORTED apart from its watcher so its two states are testable without fs.watch (the
 * scoped-limits reload's precedent). A good file replaces `ref.current` and clears `ref.newer`. A bad edit keeps the
 * last-good windows in effect (OQ-008 live-edit safety), logged `pause_windows_reload_invalid`: the pause gate never
 * loses its config to a typo.
 *
 * A file written by a newer pi-dispatch (issue #761, the loader's configError with `.newer`) keeps the last-good
 * windows too, and ALSO sets `ref.newer`, logged `pause_windows_reload_newer`: it is no typo, and those windows are not
 * what the operator wrote any more, since the newer file may pause a job they would run. The processor defers every job
 * (`newer-release`) while it is set, and only the next good reload clears it: an edit that then breaks the file says
 * nothing about what the newer one paused.
 */
export function reloadPauseWindows(config, ref, log, { load = loadPauseWindows } = {}) {
	try {
		const before = JSON.stringify(ref.current ?? null);
		ref.current = load(config);
		ref.newer = false;
		log("pause_windows_reloaded", { count: ref.current.length });
		// Issue #1298: whether the windows in effect changed, so the watch can wake the jobs the old ones held.
		return JSON.stringify(ref.current) !== before;
	} catch (err) {
		if (err?.newer === true) {
			ref.newer = true;
			log("pause_windows_reload_newer", { reason: err?.message });
		} else {
			log("pause_windows_reload_invalid", { reason: err?.message });
		}
		return false;
	}
}

/**
 * Watch the DIRECTORY holding the pause-windows file (same atomic-rename robustness as the triggers watch)
 * and hot-swap the in-memory windows in `ref.current` on change (`reloadPauseWindows`). Best-effort; the
 * FSWatcher is unref'd and the returned closer stops the watch with the worker (issue #295). Issue #1298: when the
 * windows in effect changed, `onChange()` (the worker's `releasePausedJobs`) wakes the jobs a window held.
 */
function watchPauseWindowsFile(config, ref, log, atBoot, watchFn = watch, onChange = () => {}) {
	const path = config.pauseWindowsFile;
	const dir = dirname(path) || ".";
	const file = basename(path);
	const handles = { watcher: null, timer: null, closed: false };
	const closer = makeWatchCloser(handles, log);
	const reload = () => {
		if (reloadPauseWindows(config, ref, closer.reloadLog)) onChange();
	};
	const readFile = () => readFileSync(path, "utf8");
	readBeforeArming(handles, readFile, atBoot); // the BOOT LOAD's own bytes; see watch-closer (issue #386)
	try {
		handles.watcher = watchFn(dir, (_event, changed) => {
			if (handles.closed) return; // see makeWatchCloser: by construction, not by a delivery rule
			if (changed && changed !== file) return;
			clearTimeout(handles.timer);
			handles.timer = setTimeout(reload, WATCH_DEBOUNCE_MS);
		});
		handles.watcher.unref?.();
		log("pause_windows_watching", { path });
	} catch (err) {
		log("pause_windows_watch_unavailable", { reason: err?.message });
	}
	// SAID, like the triggers watch says it: without a line of its own an operator cannot tell a boot-race
	// reload from an ordinary one, and this is the only reload that happens with nobody editing.
	if (changedWhileArming(handles, readFile)) {
		log("pause_windows_reread_after_arming", { path });
		reload();
	}
	return closer;
}

/**
 * The scoped-limits reload, EXPORTED apart from its watcher so keep-last-good is unit-testable without
 * fs.watch (its two watcher siblings above bind theirs inline; this one is money config, so the
 * last-good property carries its own test). A bad edit keeps `ref.current` untouched and logs
 * `scoped_limits_reload_invalid` -- the pause-windows posture, INT-SCOPED-LIMITS-FILE-CONTRACT.
 */
export function reloadScopedLimits(config, ref, log, deploymentCap = null, pair = null) {
	try {
		const next = loadScopedLimits(config);
		// Issue #499 part B: the new limits are checked against projects.json (`pair`, null only on a bare test wiring);
		// a row naming a missing project keeps the last good limits, the boot rule held live.
		const other = pair ? pairWith(config, next, pair, "limits") : null;
		ref.current = next;
		log("scoped_limits_reloaded", { count: ref.current.length });
		if (deploymentCap) warnDollarRowsWithoutCap(ref.current, deploymentCap(), log);
		if (other) {
			pair.projects.current = other;
			log("projects_reloaded", { count: other.length, with: "scoped-limits" });
		}
	} catch (err) {
		log("scoped_limits_reload_invalid", { reason: err?.message });
		return;
	}
	// Issue #504 part B: the envelope's floors are judged against both files, so a committed edit re-judges it.
	pair?.afterCommit?.();
}

/**
 * The two files a project row joins (issue #499 part B): scoped-limits.json names `project:<id>`, projects.json defines
 * the id. `{ limits, projects }` are the two live refs, and `deploymentCap` the merged per-job cap thunk the
 * dollar-rows-without-cap warning reads (null on a bare wiring). A reload of either file is judged as a PAIR (`pairWith`), so the
 * two live lists never disagree and a correct pair applies whatever order its files were saved in.
 */
export function makeProjectPair(limits, projects, deploymentCap = null) {
	return { limits, projects, deploymentCap };
}

/**
 * Judge one side's new list (`next`, already loaded) against the other side, statelessly (issue #499 part B):
 *   1. against the other file AS IT IS ON DISK: when that loads and the two agree, both are taken together, and the
 *      other side's list is returned for the caller to commit too (only when it differs from the live one). This is
 *      what makes a rename (`shop` to `store` in both files) or a project added with its row apply in EITHER save
 *      order: the second save sees the first file already on disk.
 *   2. else against the other side's LIVE list: when they agree, this side alone is taken (null returned). This is the
 *      path when the other file is mid-edit and does not load.
 *   3. else a `configError` naming the row, its index and both files, so the caller keeps its last good list.
 */
function pairWith(config, next, pair, side) {
	const limitsSide = side === "limits";
	let disk = null;
	try {
		disk = limitsSide ? loadProjects(config) : loadScopedLimits(config);
	} catch {
		// The other file does not load right now: its own watcher says so. Judge against its live list alone.
	}
	const agree = (limits, projects) => danglingProjectRows(limits, projects).length === 0;
	if (disk !== null && (limitsSide ? agree(next, disk) : agree(disk, next))) {
		const live = limitsSide ? pair.projects.current : pair.limits.current;
		return JSON.stringify(disk) === JSON.stringify(live) ? null : disk;
	}
	const liveOther = limitsSide ? pair.projects.current : pair.limits.current;
	if (limitsSide) checkProjectRows(next, liveOther, config.scopedLimitsFile, config.projectsFile ?? null);
	else checkProjectRows(liveOther, next, config.scopedLimitsFile, config.projectsFile ?? null);
	return null;
}

/**
 * PR #549's review: a `scoped-limits.json` dollar row on a deployment with no per-job cap (env and overlay merged)
 * refuses every job it applies to as `config-refused`, unless that job's trigger sets `run.maxCostUsd`. So it is a
 * WARNING at load and at each reload, never a refusal: the rows by index and kind, never a scope string.
 */
export function warnDollarRowsWithoutCap(limits, deploymentMaxCostUsd, log) {
	const rows = dollarRowsWithoutCap(limits, deploymentMaxCostUsd);
	if (rows.length > 0) log("scoped_limits_dollar_rows_without_cap", { rows });
}

/**
 * Watch the scoped-limits file (issue #242) the way the pause-windows watcher above does: the DIRECTORY,
 * for atomic tmp+rename robustness, filtered to the one basename, debounced. Best-effort; the FSWatcher is
 * unref'd and the returned closer stops the watch with the worker (issue #295).
 */
function watchScopedLimitsFile(config, ref, log, atBoot, deploymentCap = null, pair = null) {
	const path = config.scopedLimitsFile;
	const dir = dirname(path) || ".";
	const file = basename(path);
	const handles = { watcher: null, timer: null, closed: false };
	const closer = makeWatchCloser(handles, log);
	const readFile = () => readFileSync(path, "utf8");
	readBeforeArming(handles, readFile, atBoot); // the BOOT LOAD's own bytes; see watch-closer (issue #386)
	try {
		handles.watcher = watch(dir, (_event, changed) => {
			if (handles.closed) return; // see makeWatchCloser: by construction, not by a delivery rule
			if (changed && changed !== file) return;
			clearTimeout(handles.timer);
			handles.timer = setTimeout(() => reloadScopedLimits(config, ref, closer.reloadLog, deploymentCap, pair), WATCH_DEBOUNCE_MS);
		});
		handles.watcher.unref?.();
		log("scoped_limits_watching", { path });
	} catch (err) {
		log("scoped_limits_watch_unavailable", { reason: err?.message });
	}
	if (changedWhileArming(handles, readFile)) {
		log("scoped_limits_reread_after_arming", { path });
		reloadScopedLimits(config, ref, closer.reloadLog, deploymentCap, pair);
	}
	return closer;
}

/**
 * The projects reload (issue #499), exported apart from its watcher for `reloadScopedLimits`' reason: last-good is
 * testable without fs.watch. A bad edit keeps `ref.current` and logs `projects_reload_invalid`; a good one swaps it,
 * so the next pickup resolves against the new membership. A job already past its pickup keeps the id it was given.
 * The reason is the loader's message, which never quotes a project's `name` (projects.mjs).
 */
export function reloadProjects(config, ref, log, pair = null) {
	try {
		const next = loadProjects(config);
		// Issue #499 part B: an edit that drops (or renames) a project a scoped-limits row still names is kept out, and the
		// last good projects stay, unless scoped-limits.json on disk already agrees with it (`pairWith`).
		const other = pair ? pairWith(config, next, pair, "projects") : null;
		ref.current = next;
		log("projects_reloaded", { count: ref.current.length });
		if (other) {
			pair.limits.current = other;
			log("scoped_limits_reloaded", { count: other.length, with: "projects" });
			// Every limits list that goes live is warned on, whichever file's reload committed it.
			if (pair.deploymentCap) warnDollarRowsWithoutCap(other, pair.deploymentCap(), log);
		}
	} catch (err) {
		// Escaped (PR #569's review): the parser's own refusals already are, and an fs error quoting the path is too.
		log("projects_reload_invalid", { reason: escapeControls(err?.message) });
		return;
	}
	// Issue #504 part B: as `reloadScopedLimits` does, so the envelope follows a projects edit in either save order.
	pair?.afterCommit?.();
}

/**
 * Watch the projects file (issue #499) as the scoped-limits watcher does: the directory, filtered to the one basename,
 * debounced, the boot read as the arming baseline. The closer joins `extraClosers`, so the watch stops with the worker
 * (DES-WATCHERS-CLOSE-WITH-THE-WORKER).
 */
function watchProjectsFile(config, ref, log, atBoot, pair = null) {
	const path = config.projectsFile;
	const dir = dirname(path) || ".";
	const file = basename(path);
	const handles = { watcher: null, timer: null, closed: false };
	const closer = makeWatchCloser(handles, log);
	const readFile = () => readFileSync(path, "utf8");
	readBeforeArming(handles, readFile, atBoot);
	try {
		handles.watcher = watch(dir, (_event, changed) => {
			if (handles.closed) return;
			if (changed && changed !== file) return;
			clearTimeout(handles.timer);
			handles.timer = setTimeout(() => reloadProjects(config, ref, closer.reloadLog, pair), WATCH_DEBOUNCE_MS);
		});
		handles.watcher.unref?.();
		log("projects_watching", { path });
	} catch (err) {
		log("projects_watch_unavailable", { reason: err?.message });
	}
	if (changedWhileArming(handles, readFile)) {
		log("projects_reread_after_arming", { path });
		reloadProjects(config, ref, closer.reloadLog, pair);
	}
	return closer;
}

/**
 * `envelopeJobPaths` as a thunk that keeps its last good answer (issue #504 part B): a triggers file caught mid-edit
 * must not turn a containment check into a failure of its own, and the last parse that succeeded is what the running
 * schedulers were built from. The first call has no last good answer and throws, which at boot refuses.
 */
export function makeEnvelopeJobPaths(config, io = {}) {
	let lastGood = null;
	return () => {
		try {
			lastGood = envelopeJobPaths(config, io);
		} catch (err) {
			if (lastGood === null) throw err;
		}
		return lastGood;
	};
}

/**
 * The envelope reload (issue #504 part B), exported apart from its watcher for `reloadScopedLimits`' reason. `ref` is
 * `{ current, digest }`. The file is judged against the LIVE projects and scoped limits (its floors name projects and
 * sit under project rows) and the job paths of the moment, so a reload is paired with both files: their own reloads
 * call this again once they commit (`pair.afterCommit`), and an envelope edit that needs a projects edit applies in
 * either save order. A bad edit, or one that puts the file inside a job path, keeps the last good envelope and logs
 * `envelope_reload_invalid`; the last good copy can never be one a job wrote, because every reload re-runs the
 * containment check. A changed digest logs `envelope_reloaded` and calls `onChange` (the re-base, or the mismatch).
 */
export function reloadEnvelope(config, ref, log, { projects, limits, maxCostMicros = () => null, jobPaths, onChange = () => {} }) {
	let next;
	try {
		next = loadEnvelopeChecked(config, { projects: projects?.current ?? [], limits: limits?.current ?? [], maxCostMicros: maxCostMicros(), jobPaths: jobPaths() });
	} catch (err) {
		log("envelope_reload_invalid", { reason: escapeControls(err?.message) });
		return;
	}
	const digest = next === null ? null : envelopeDigest(next);
	const changed = digest !== ref.digest;
	ref.current = next;
	ref.digest = digest;
	if (!changed) return;
	log("envelope_reloaded", { digest });
	onChange();
}

/**
 * Watch the envelope file (issue #504 part B) as the projects watcher does: the directory, filtered to the one
 * basename, debounced, the boot read as the arming baseline, the closer joining `extraClosers`.
 */
function watchEnvelopeFile(config, ref, log, atBoot, ctx) {
	const path = config.envelopeFile;
	const dir = dirname(path) || ".";
	const file = basename(path);
	const handles = { watcher: null, timer: null, closed: false };
	const closer = makeWatchCloser(handles, log);
	const readFile = () => readFileSync(path, "utf8");
	readBeforeArming(handles, readFile, atBoot);
	try {
		handles.watcher = watch(dir, (_event, changed) => {
			if (handles.closed) return;
			if (changed && changed !== file) return;
			clearTimeout(handles.timer);
			handles.timer = setTimeout(() => reloadEnvelope(config, ref, closer.reloadLog, ctx), WATCH_DEBOUNCE_MS);
		});
		handles.watcher.unref?.();
		log("envelope_watching", { path });
	} catch (err) {
		log("envelope_watch_unavailable", { reason: err?.message });
	}
	if (changedWhileArming(handles, readFile)) {
		log("envelope_reread_after_arming", { path });
		reloadEnvelope(config, ref, closer.reloadLog, ctx);
	}
	return closer;
}

/**
 * The model-endpoints reload (issue #503), exported apart from its watcher for `reloadScopedLimits`' reason: the
 * last-good property is testable without fs.watch. A bad edit keeps `ref.current` and logs
 * `model_endpoints_reload_invalid`; a good one swaps it, so a `slots` edit applies to the next pickup.
 */
export function reloadModelEndpoints(config, ref, log, privateRef = null) {
	try {
		const next = loadModelEndpoints(config);
		// Issue #918: an edit that names a private endpoint's id or server is refused like a bad one: that server would
		// not be private any more (`endpointsOverlap`).
		const overlap = endpointsOverlap(next, privateRef?.current ?? []);
		if (overlap.length > 0) throw new Error(`model-endpoints and private-endpoints disagree: ${overlap[0]}`);
		ref.current = next;
		log("model_endpoints_reloaded", { count: ref.current.length });
	} catch (err) {
		log("model_endpoints_reload_invalid", { reason: err?.message });
	}
}

/**
 * Watch the model-endpoints file (issue #503) as the scoped-limits watcher does. Armed only when the file is named
 * or exists at boot: the default path is the deployment folder, and a worker started elsewhere must not watch an
 * arbitrary directory for a file nobody declared. A default file created later is read at the next restart.
 */
function watchModelEndpointsFile(config, ref, log, atBoot, privateRef = null) {
	const { path } = modelEndpointsPath(config);
	const dir = dirname(path) || ".";
	const file = basename(path);
	const handles = { watcher: null, timer: null, closed: false };
	const closer = makeWatchCloser(handles, log);
	const readFile = () => readFileSync(path, "utf8");
	readBeforeArming(handles, readFile, atBoot);
	try {
		handles.watcher = watch(dir, (_event, changed) => {
			if (handles.closed) return;
			if (changed && changed !== file) return;
			clearTimeout(handles.timer);
			handles.timer = setTimeout(() => reloadModelEndpoints(config, ref, closer.reloadLog, privateRef), WATCH_DEBOUNCE_MS);
		});
		handles.watcher.unref?.();
		log("model_endpoints_watching", { path });
	} catch (err) {
		log("model_endpoints_watch_unavailable", { reason: err?.message });
	}
	if (changedWhileArming(handles, readFile)) {
		log("model_endpoints_reread_after_arming", { path });
		reloadModelEndpoints(config, ref, closer.reloadLog, privateRef);
	}
	return closer;
}

/**
 * The networks one runtime has now, by name, for the grant sweep (issue #918): a Set, or null when the runtime did not
 * answer (then nothing is swept, rather than every grant read as orphaned).
 */
async function sweepNetworksOf(bin) {
	const listed = await runWithInput(undefined, bin, ["network", "ls", "--format", "{{.Name}}"], "", { timeoutMs: 15_000 });
	if (listed.code !== 0) return null;
	return new Set(listed.stdout.split("\n").map((line) => line.trim()).filter(Boolean));
}

/**
 * The private-endpoints reload (issue #918), `reloadModelEndpoints`' posture: a bad edit, or one that names a model
 * endpoint's id or server, keeps `ref.current` and logs `private_endpoints_reload_invalid`; a good one swaps it, so a
 * new declaration or a `slots` edit applies to the next pickup. What the proxy enforces changes only on `egress render`.
 */
export function reloadPrivateEndpoints(config, ref, log, modelRef = null) {
	try {
		const next = loadPrivateEndpoints(config);
		const overlap = endpointsOverlap(modelRef?.current ?? [], next);
		if (overlap.length > 0) throw new Error(`model-endpoints and private-endpoints disagree: ${overlap[0]}`);
		ref.current = next;
		log("private_endpoints_reloaded", { count: ref.current.length });
	} catch (err) {
		log("private_endpoints_reload_invalid", { reason: err?.message });
	}
}

/** Watch the private-endpoints file (issue #918) as the model-endpoints watcher does, and by its arming rule. */
function watchPrivateEndpointsFile(config, ref, log, atBoot, modelRef = null) {
	const { path } = privateEndpointsPath(config);
	const dir = dirname(path) || ".";
	const file = basename(path);
	const handles = { watcher: null, timer: null, closed: false };
	const closer = makeWatchCloser(handles, log);
	const readFile = () => readFileSync(path, "utf8");
	readBeforeArming(handles, readFile, atBoot);
	try {
		handles.watcher = watch(dir, (_event, changed) => {
			if (handles.closed) return;
			if (changed && changed !== file) return;
			clearTimeout(handles.timer);
			handles.timer = setTimeout(() => reloadPrivateEndpoints(config, ref, closer.reloadLog, modelRef), WATCH_DEBOUNCE_MS);
		});
		handles.watcher.unref?.();
		log("private_endpoints_watching", { path });
	} catch (err) {
		log("private_endpoints_watch_unavailable", { reason: err?.message });
	}
	if (changedWhileArming(handles, readFile)) {
		log("private_endpoints_reread_after_arming", { path });
		reloadPrivateEndpoints(config, ref, closer.reloadLog, modelRef);
	}
	return closer;
}

/**
 * The runnable worker. Reads config, connects to Valkey, wires every REAL dependency the processor
 * needs, and starts draining the queue. `createWorker` already installs the timeout, the
 * abort->docker-stop, and the SIGTERM/SIGINT graceful shutdown.
 *
 * This is where a job's KIND becomes a pair of collaborators. Each forge is one `forges` entry of
 * `{ auth, host }`, and the four deps that used to be bound to one forge -- `mintToken`, `comment`,
 * `isDefaultBranchProtected`, `prepareWorkspace` -- now look their forge up from the job. The processor
 * therefore never branches on which forge a job belongs to; the only place that knows is here.
 *
 * Forge auth is initialised best-effort, per forge: a local-only deployment must still boot when no
 * working GITHUB_AUTH_SOURCE is present, so an auth failure is logged and that forge's deps fail closed
 * per job (mintToken throws configError) rather than blocking startup. Collaborators are injectable
 * (defaulting to the real ones) so the wiring is testable offline with no Redis and no forge.
 */
/**
 * Whether a status comment for `jobId` could contain `phrase` (issue #644). The receiver starts a job on a comment that
 * merely CONTAINS the phrase (receiver filter.mjs `body.includes`), so a bot comment matching its own deployment's phrase
 * (a phrase like "pi-dispatch" or "Turn") would be read as a new request on every edit. The text is fixed words, the job
 * id and integers, so this renders it for every word form it can take (singular and plural counts, each failure part,
 * each phase form, running, every outcome and the retry) and compares with every digit run collapsed to one `0` on both sides: the
 * integers are the only part that varies, and a phrase holding a number matches any number there. Conservative on
 * purpose: a false yes costs one comment, a false no a comment loop.
 */
/**
 * The forge a job's comments go to, or null when they go to stdout: `forgeFor(job)`, except for a cron run on a
 * repository (issue #834), which has no issue or pull request to post on. Its line goes to stdout, as a local job's
 * does, and its run record carries the rest.
 */
export function commentForgeOf(job, forgeFor) {
	return job?.cron === true ? null : forgeFor(job);
}

export function statusTextMayMatch(phrase, jobId, render = renderStatusText) {
	if (typeof phrase !== "string" || phrase === "") return false;
	const norm = (t) => String(t).replace(/[0-9]+/g, "0");
	const needle = norm(phrase);
	for (const c of [1, 2]) {
		for (const failed of [0, c]) {
			for (const interrupted of [0, c]) {
				for (const phase of [null, { index: c - 1, done: null, total: null }, { index: c - 1, done: c, total: null }, { index: c - 1, done: c, total: c }]) {
					for (const phases of [[], Array.from({ length: c + 1 }, () => "")]) {
						for (const outcome of [undefined, ...STATUS_OUTCOMES]) {
							const snapshot = { turn: c, steps: c, failed, interrupted, phase, phases };
							if (norm(render({ jobId, snapshot, outcome })).includes(needle)) return true;
						}
					}
				}
			}
		}
	}
	return false;
}

export async function startWorker(
	env = process.env,
	{
		// WHERE THE BOOT LOG BYTES GO. Defaults to the real stdout, so production is byte-identical; a test
		// passes a collector instead of reassigning `process.stdout.write`.
		//
		// That distinction is not stylistic. `node --test` runs each file in a CHILD PROCESS that serialises
		// its own results over `process.stdout`, so a test that replaces the global and holds the replacement
		// across an `await` swallows the runner's result frames for whatever completes in that window. Three
		// tests in `start-wiring.test.mjs` were reported as not existing at all -- no name, no count, exit 0 --
		// because this function's log line went through the same channel the runner needed (issue #266).
		write = (chunk) => process.stdout.write(chunk),
		// Issue #354: the configuration loader, a seam for ONE reason: a test venue that is not in the backend table (an
		// injected `extraBackends` bundle) cannot be written through the real loader, which refuses a name it does not know.
		// The table's own venues (`local`, and `podman` since part 2) go through the real loader.
		loadConfig: loadConfigFn = loadConfig,
		makeAuth = makeGitHubAuth,
		makeHost = makeGitHubHost,
		createWorkerFn = createWorker,
		makeRuntimeQueue: makeRuntimeQueueFn = makeQueue,
		makeCpuReserve: makeCpuReserveFn = makeCpuReserve,
		makeReaper: makeReaperFn = makeReaper,
		makeBackendRegistry: makeBackendRegistryFn = makeBackendRegistry,
		// Additional backend bundles, in registration order after `local` (which is built only while blessed,
		// issue #354). The deployment still decides which are BLESSED (PI_BACKENDS) and which is default; this only
		// says which exist.
		extraBackends = [],
		makeLogSink: makeLogSinkFn = makeLogSink,
		makeRecordWriter: makeRecordWriterFn = makeRecordWriter,
		// Issue #1136: the job lifecycle feed's writer and the reaper of its day files, seams so a wiring test writes and
		// removes nothing in a logs folder.
		makeLifecycleFeed: makeLifecycleFeedFn = makeLifecycleFeed,
		makeLifecycleFeedReaper: makeLifecycleFeedReaperFn = makeLifecycleFeedReaper,
		// Issue #1136: the resident supervisor's factory, a seam so a wiring test sees what it is handed and nothing spawns a
		// runtime CLI for a resident; and the reapers of the residents' records, audit files and feed copies, a seam so a
		// wiring test removes nothing in a logs or residents folder.
		makeResidentSupervisor: makeResidentSupervisorFn = makeResidentSupervisor,
		// Issue #1263: the item read's forge seam and the fetch its hosts use, for ONE reason: a wiring test reaches the
		// hosts it builds and sees each request carry the read's signal, with no request leaving the process.
		makeResidentForgeReader: makeResidentForgeReaderFn = makeResidentForgeReader,
		makeCouncilRuntime: makeCouncilRuntimeFn = makeCouncilRuntime,
		residentForgeFetch = (url, init) => fetch(url, init),
		// Issue #1136: each blessed venue's resident runner, a seam so a wiring test's boot sweep lists nothing and no
		// runtime CLI is spawned for a resident.
		makeResidentRunner: makeResidentRunnerFn = makeResidentRunner,
		// Issue #1382: the audit rows' copier, a seam so a wiring test writes nothing to a Valkey.
		makeResidentAuditCopy: makeResidentAuditCopyFn = makeResidentAuditCopy,
		makeResidentReapers: makeResidentReapersFn = (opts) => ({ records: makeResidentRecordsReaper(opts), audit: makeResidentAuditReaper(opts), feeds: makeResidentFeedReaper({ ...opts, residentsDir: opts.residentsDir }) }),
		// The local event reconciler's loop, a seam so a wiring test sees the removal hook it is started with.
		startLocalEventReconciler: startLocalEventReconcilerFn = startLocalEventReconciler,
		startFinishedJobSweep: startFinishedJobSweepFn = startFinishedJobSweep,
		makeRunMirror: makeRunMirrorFn = makeRunMirror,
		// Issue #1651: the writer of `runs:ever`, a seam so a wiring test sees who calls it and with what.
		makeRunsEver: makeRunsEverFn = makeRunsEver,
		// Issue #761: the portfolio snapshot's factory, a seam so a wiring test sees the run index cap it is handed.
		makePortfolioSnapshot: makePortfolioSnapshotFn = makePortfolioSnapshot,
		// The fleet copy's by-id read, seamed so a wiring test can answer it without a live mirror.
		readMirroredRecord: readMirroredRecordFn = readMirroredRecord,
		makeLogReaper: makeLogReaperFn = makeLogReaper,
		makeSandboxReaper: makeSandboxReaperFn = makeSandboxReaper,
		createSandboxPreparer: createSandboxPreparerFn = createSandboxPreparer,
		startSandboxPrepareWorker: startSandboxPrepareWorkerFn = startSandboxPrepareWorker,
		// Issue #1293: the host request consumer and the boot read of the `.env` for `restartNeeded`, seams so a wiring test
		// sees what each is handed, builds no BullMQ Worker and reads no deployment file.
		startHostRequestsWorker: startHostRequestsWorkerFn = startHostRequestsWorker,
		// Issue #1293 (PR 6b): this host's subscription sign-in sessions, a seam so a wiring test sees what the session is
		// handed (its CLI entry, folder and publish) and starts no child.
		makeHostLogins: makeHostLoginsFn = makeHostLogins,
		agentSignIns: agentSignInsFn = agentSignIns,
		bootRestartNeeded: bootRestartNeededFn = bootRestartNeeded,
		// Issue #1293 (PR 5, INT-HOST-SEAL-KEY): this host's seal key, made in the deployment folder at the first start, a seam
		// so a wiring test makes no file in its working folder.
		loadHostSealKey: loadHostSealKeyFn = loadHostSealKey,
		makeSandboxInventory: makeSandboxInventoryFn = makeSandboxInventory,
		listSandboxes: listSandboxesFn = listSandboxes,
		makeSandboxNetworkSweeper: makeSandboxNetworkSweeperFn = makeSandboxNetworkSweeper,
		// Issue #429: the one call that asks a runtime which sandboxes are open, seamed so a wiring test can drive the real
		// sandbox reaper against a real retention root without spawning docker or podman.
		listRunningSandboxes: listRunningSandboxesFn = listRunningSandboxes,
		makeRetentionSweep: makeRetentionSweepFn = makeRetentionSweep,
		// Issue #1422: the machine's own disk and the jobs it lost, a seam so a wiring test asks no daemon and removes nothing.
		makeDiskKeeping: makeDiskKeepingFn = makeDiskKeeping,
		makeFaultHold: makeFaultHoldFn = makeFaultHold,
		// Issue #1416: this host's egress lists, a seam so a wiring test asks no daemon about a proxy.
		makeEgressWiring: makeEgressWiringFn = makeEgressWiring,
		// Issue #978: the sandbox sweep's follow-up passes, a seam so a wiring test drives their timer.
		makeSweepFollowUps: makeSweepFollowUpsFn = makeSweepFollowUps,
		// Issue #1309 part 3: the follow-ups' factory, a seam so a wiring test asks the opt-out and the author check it is
		// handed: both decide whether a paid job starts.
		makeFollowUps: makeFollowUpsFn = makeFollowUps,
		makeTouchStore: makeTouchStoreFn = makeTouchStore,
		makeTouchOutbox: makeTouchOutboxFn = makeTouchOutbox,
		makeQuestionGroupStore: makeQuestionGroupStoreFn = makeQuestionGroupStore,
		makeQuestionGroupRuntime: makeQuestionGroupRuntimeFn = makeQuestionGroupRuntime,
		// Issue #1013: the answer draft's builder too, so a wiring test sees the provider variable list each builder is handed.
		makeAnswerDraftRuntime: makeAnswerDraftRuntimeFn = makeAnswerDraftRuntime,
		// Issue #712: the worker's own doctor runs, a seam so a wiring test sees the interval and never spawns a doctor.
		makeDoctorSpawner: makeDoctorSpawnerFn = makeDoctorSpawner,
		// Issue #1040: the bounded runtime runner the CPU reserve's helper steps and the rm after a killed doctor go through,
		// a seam so a wiring test sees that rm's argv and bound without a daemon.
		execDockerBounded: execDockerBoundedFn = execDockerBounded,
		makeUpdatesRunner: makeUpdatesRunnerFn = makeDoctorSpawner,
		makeRunContainer: makeRunContainerFn = makeRunContainer,
		// Issue #643: the preparer factory, a seam so a test can see what the wiring hands it (`stageLive`).
		makePrepareWorkspace: makePrepareWorkspaceFn = makePrepareWorkspace,
		// Issue #644: the opener and the status commenter factories, seams so a wiring test sees the switches and the
		// forge calls the wiring hands them.
		makeLiveTranscriptOpener: makeLiveTranscriptOpenerFn = makeLiveTranscriptOpener,
		// Issue #646: the steer inbox relay's factory, a seam so a wiring test sees the client and host it is bound to.
		makeInboxRelay: makeInboxRelayFn = makeInboxRelay,
		makeStatusCommenter: makeStatusCommenterFn = makeStatusCommenter,
		// Issue #1522: the receipt poster, so a test drives its tries on a clock of its own.
		makeReceiptPoster: makeReceiptPosterFn = makeReceiptPoster,
		// Issue #644: the progress key's bounded read, a seam so a wiring test can hand `recordRun` an earlier attempt's
		// comment id without a Valkey.
		readProgressKey: readProgressKeyFn = readProgressKey,
		readStepsKey: readStepsKeyFn = readStepsKey, // issue #1355: the steps key beside it, the same seam for the same reason
		makeSecretsResolver: makeSecretsResolverFn = makeSecretsResolver,
		makeImagePreflight: makeImagePreflightFn = makeImagePreflight,
		makeScopeClaimSweeper: makeScopeClaimSweeperFn = makeScopeClaimSweeper,
		makeClaimSweeper: makeClaimSweeperFn = makeClaimSweeper,
		makeHostRegistry: makeHostRegistryFn = makeHostRegistry,
		makeAwayLook: makeAwayLookFn = makeAwayLook,
		// Issue #1355: the fetch behind a project's Skills page, so a test can see what it is asked for with no forge.
		readRepositorySkills: readRepositorySkillsFn = readRepositorySkills,
		readRepositoryViews: readRepositoryViewsFn = readRepositoryViews,
		// Issue #1096: the history and artifacts channels' subscriptions and their retries, seams so a wiring test fails a
		// subscription at boot and sees it held on a later try, with no real wait.
		serveHistory: serveHistoryFn = serveHistory,
		serveArtifacts: serveArtifactsFn = serveArtifacts,
		keepServing: keepServingFn = keepServing,
		makeEgressPreflight: makeEgressPreflightFn = makeEgressPreflight,
		// Which docker endpoint this host's CLI resolves (issue #278). A seam because the real one spawns the
		// docker CLI, and a wiring test must decide what it answers.
		resolveDockerEndpoint: resolveDockerEndpointFn = makeDockerEndpointResolver(),
		// Issue #341: the one `docker info` the job-user decision reads, and the process facts it reads beside it.
		// Seams for the same reason as the endpoint: a wiring test decides what the daemon and the process say.
		readDaemonFacts: readDaemonFactsFn = makeDaemonFactsReader(),
		// Issue #596, phase 2: a cgroup file's text (a rootless account's `memory.max` and `cpu.max`), for the host budget.
		readCgroupFile: readCgroupFileFn = (path) => readFileSync(path, "utf8"),
		// Issue #596, phase 2: whether an orphaned job container is gone, per venue's CLI.
		containerGone: containerGoneFn = null,
		// Issue #596, gate round 1 of phase 2: the job containers a venue's CLI still lists after the boot reaper,
		// with their size labels, `(bin) => async () => [{ name, memMiB, cpuCenti }]`, throwing when the CLI does not answer.
		listJobContainers: listJobContainersFn = (bin) => makeJobContainerLister({ bin }),
		// `home` (issue #354) is the account whose rootless Podman runs the podman venue's jobs: its own mounts.conf and
		// containers.conf are read from there. Absent in a test's identity, it falls to the observation's own default.
		jobUserIdentity = { platform: process.platform, release: osRelease(), euid: process.geteuid?.(), egid: process.getegid?.(), home: homedir() },
		// Issue #345: the host files the runtime-mounts observation reads (Podman's mounts.conf and containers.conf). A seam so
		// a wiring test never reads this machine's /etc.
		observationFs = { statSync, readFileSync, readdirSync },
		// Issue #448: `systemctl show podman.service`, read only where a local job runs on rootful Podman's Docker API on this
		// host. A seam so a wiring test decides what the unit says, and never asks this machine's systemd.
		readPodmanService: readPodmanServiceFn = makePodmanServiceReader(),
		// Issue #354: the podman venue's three boot collaborators, each a seam for the endpoint's reason: the real ones spawn
		// `podman`, and a wiring test must decide what `podman info` says, what the reaper lists and what the bundle is
		// built from. Constructing the default reader spawns nothing; only a call does, and only while `podman` is blessed.
		readPodmanInfo: readPodmanInfoFn = makePodmanInfoReader(),
		makePodmanReaper: makePodmanReaperFn = makePodmanReaper,
		makePodmanBackend: makePodmanBackendFn = makePodmanBackend,
		// Issue #684: the openshell venue's three, podman's pattern: the boot's version read, its reaper and its bundle,
		// each a seam because the real ones spawn `openshell`, and only while the venue is blessed.
		readOpenshellVersions: readOpenshellVersionsFn = openshellBootVersions,
		makeOpenshellReaper: makeOpenshellReaperFn = makeOpenshellReaper,
		makeOpenshellBackend: makeOpenshellBackendFn = makeOpenshellBackend,
		makeGitLabAuth: makeGitLabAuthFn = makeGitLabAuth,
		makeGitLabHost: makeGitLabHostFn = makeGitLabHost,
		makeForgejoAuth: makeForgejoAuthFn = makeForgejoAuth,
		makeForgejoHost: makeForgejoHostFn = makeForgejoHost,
		makeAzureAuth: makeAzureAuthFn = makeAzureAuth,
		makeAzureHost: makeAzureHostFn = makeAzureHost,
		// The clock the forge-auth re-resolve cooldown reads. Injected because a test that asserts a window
		// beside a subject built on the default `Date.now` is a fuse: it passes until the wall clock drifts
		// past that window, then fails in CI on a tree nobody touched (issue #284).
		now = () => Date.now(),
		// Issue #476: how the boot waits out a rootless network keeper that is only too young. A seam so a wiring test
		// proves the wait and its bound without spending real seconds.
		sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		// How long a job waits for a forge-auth re-resolve. A seam rather than a constant because the
		// property under test is that the bound EXISTS, and a test that proved it by waiting ten real
		// seconds would be paid for on every run for the life of the file.
		authResolveTimeoutMs = AUTH_RESOLVE_TIMEOUT_MS,
		// Issue #464: the jobs dir, created and checked as this account's at boot. A seam so a wiring test decides it.
		ensureJobsDir: ensureJobsDirFn = ensureJobsDir,
		// Issue #464: the same rule for the two durable stores, which default into that root on an account with no home.
		ensureUnderAccountRoot: ensureUnderAccountRootFn = ensureUnderAccountRoot,
		// Issue #464 (gate round 1): the sandbox dir, refused at boot when another account owns it, as the jobs dir is.
		ensureSandboxDir: ensureSandboxDirFn = ensureSandboxDir,
		// Issue #464 (gate round 2): whose Valkey VALKEY_URL reaches, judged here, where the connection is made, and the
		// literal address every Valkey client of this worker then connects to. A seam: the real one reads /proc, probes
		// this host's addresses and resolves the name, none of which belongs in a wiring test.
		judgeValkey = defaultJudgeValkey,
		// `fs.watch` for the triggers and pause-windows watchers, so a test can deliver a change itself: macOS can lose a
		// real event outright (the rebuilt FSEvents stream, watch-closer.mjs), which is not what those tests are about.
		watchFs = watch,
		// The scoped-limits watcher, injectable so a test can see what it is armed with (PR #549's review: the cap
		// thunk the reload warning reads). Production passes nothing and gets the real watcher.
		watchScopedLimits: watchScopedLimitsFn = watchScopedLimitsFile,
		// The projects watcher (issue #499), injectable for the same reason: a test sees it armed and closed.
		watchProjects: watchProjectsFn = watchProjectsFile,
		// The envelope watcher (issue #504 part B), injectable for the same reason.
		watchEnvelope: watchEnvelopeFn = watchEnvelopeFile,
		// Issue #645 (durable runs): the checkpoint collaborators, seams so a wiring test sees what the boot hands each and
		// what the processor and the opener are given. `loadRunCheckpoint` is the module holding the run checkpointer and
		// the pointer reads (run-checkpoint.mjs), imported at boot rather than statically, so a test can hand in a double.
		makeWorkspaceCheckpointer: makeWorkspaceCheckpointerFn = makeWorkspaceCheckpointer,
		loadRunCheckpoint = () => import("./run-checkpoint.mjs"),
		makeRunBudgetLedger: makeRunBudgetLedgerFn = makeRunBudgetLedger,
		makeRecoveryEnqueuer: makeRecoveryEnqueuerFn = makeRecoveryEnqueuer,
		// The host-lost sweep's factory: a wiring test reaches its `onLost` (the comment, the page, the record) without a
		// live queue, since the harness's clients are closed by the time a test could drive a sweep.
		makeHostLostSweep: makeHostLostSweepFn = makeHostLostSweep,
		// The boot sweep of orphaned job directories, a seam so a wiring test drives it against a directory of its own.
		sweepOrphanJobDirs: sweepOrphanJobDirsFn = sweepOrphanJobDirs,
		sweepSecretFiles: sweepSecretFilesFn = sweepSecretFiles,
		// Issue #1756: the look at how long the logins stay signed in, a seam so a wiring test drives it.
		makeSignInWatch: makeSignInWatchFn = makeSignInWatch,
		// Issue #812: the expiry a finished job's model attempt key is given, a seam so a wiring test sees which id the
		// listeners below hand it, since the harness's client is closed by the time a test drives one.
		finishModelAttempt: finishModelAttemptFn = finishModelAttempt,
		finishModelSelection: finishModelSelectionFn = finishModelSelection,
		wireMachine: wireMachineFn = wireMachine,
		machineBeforeWorker: machineBeforeWorkerFn = machineBeforeWorker,
	} = {},
) {
	// Issue #1611: Node reads this process's file mask by setting it to 0 and back, and a file another thread makes in between is open to
	// everyone on this machine. So it is read once, here, before the worker makes anything, and handed to whoever needs it.
	const umask = process.umask();
	const config = loadConfigFn(env);
	// Before anything is opened: issue #1843, a sign-in where every job could read it.
	refuseExposedAgentAuth(config);
	// Issue #1293: this deployment's `.env` as it read when the worker started (`restart-needed.mjs`), read again every
	// minute for the names `restartNeeded` publishes. The file beside the process, as the service reads it.
	const restartWatch = await bootRestartNeededFn({ dir: process.cwd() });
	// Issue #354: whether this deployment blesses the local adapter (its name is `DEFAULT_BACKEND`, the word
	// `makeLocalBackend` stamps on its bundle). `local` stopped being mandatory in `PI_BACKENDS`, and every read
	// below that asks THIS HOST'S DOCKER CLI something is a read about that one venue: its endpoint, its daemon's
	// facts, its image, its reaper, its sandboxes. With `local` unblessed none of them runs, so a host without
	// Docker never spawns `docker` at boot for a venue it will never use, and a floor naming an observation only
	// `local` makes cannot hold such a worker at exit 1 forever. Everything is byte-identical while it is blessed.
	const localBlessed = config.backends.includes(DEFAULT_BACKEND);
	// The same split for the native podman venue (issue #354, `DES-PODMAN-NATIVE-ROOTLESS-BACKEND`): its `podman info`
	// read, its reaper and its bundle exist only while it is blessed, so a deployment that never chose it spawns no
	// `podman` and pays nothing for it being in the table.
	const podmanBlessed = config.backends.includes(PODMAN_BACKEND);
	// Issue #684: and for the openshell venue, blessable since this issue: its CLI is spawned only while it is blessed.
	// Issue #686 part 3: either of its two modes, which share the gateway, the CLI, the version read and the boot reaper;
	// each mode's own bundle is built only while that mode is blessed.
	const openshellCopyBlessed = config.backends.includes(OPENSHELL_BACKEND);
	const openshellBindBlessed = config.backends.includes(OPENSHELL_BIND_BACKEND);
	const openshellBlessed = openshellCopyBlessed || openshellBindBlessed;
	// Issue #354: an ABSENT `observationPreflight` admits every job, which is the right answer only for a venue whose
	// words hold without observing anything. A venue whose table entry names an `observedBy` and carries no preflight
	// would have those words hold with nothing looking, and a floor naming one would pass on capability alone: the
	// believed-in control `unarmedFloor` was written against. The registry cannot read the table, so it is refused
	// here, and HERE rather than beside the registry: this runs before anything is spawned or connected, so the refusal
	// leaves nothing open behind it. Only the extra bundles need it; `local`'s is built below carrying its preflight.
	for (const bundle of extraBackends) {
		// A string name only: `backendFor(undefined)` answers with the table's default, and a nameless bundle is the
		// registry's refusal to make, with its own message.
		const gated = typeof bundle?.name === "string" ? Object.keys(backendFor(bundle.name)?.observedBy ?? {}) : [];
		if (gated.length > 0 && typeof bundle?.observationPreflight !== "function") {
			throw new Error(`backend ${JSON.stringify(bundle.name)} declares ${gated.join(", ")} as held only while observed, and carries no observationPreflight to observe them`);
		}
	}
	// Issue #464: the jobs dir is this account's, or the worker does not start. Before it built anything, and a
	// `configError` (exit 2, never restarted) where another account owns it, since a restart meets the same owner: the
	// shared `<tmp>/pi-dispatch/jobs` default let one account's jobs dir fail every other account's jobs with EACCES
	// while the worker ran on. A failed mkdir is the fs error it is (exit 1).
	ensureJobsDirFn(config.jobsDir, { env });
	ensureSandboxDirFn(config.sandboxDir, { env });
	for (const store of [config.logsDir, dirname(config.settingsFile)]) ensureUnderAccountRootFn(store, { env });
	// `host` sits AFTER the spread, so it is authoritative rather than overridable (issue #57). No call
	// site can know better than this closure which process wrote a line, and one that passed `host` would
	// be lying by construction -- verified: none does. This is also why the stamp lives ONLY here. Every
	// other module takes `log` injected, and two tests pin the KEY SET of the fields object handed to an
	// injected log (`run_record_failed`, `wait_check`); a `host` added at any call site would break them,
	// while one added inside this closure cannot reach them.
	// `time` (issue #1040) is the line's wall time, ISO 8601 in UTC with milliseconds, from the injected clock, stamped here
	// after the spread for the same reasons as `host`. A log with no time of its own (the macOS launchd service writes
	// stdout to a plain file, as nssm does on Windows) could put the start numbers, `sandbox_reaper_pass` and
	// `cpu_reserve_fail_open` in order but never line them up against another clock, such as a VM's view of a slow
	// window (issue #1022). journald stamps each line itself, to the second in local time by default, and keeps both.
	// The key is `time` and not `at` because two events already log an `at` of their own, a word for where
	// (`budget_release_failed`, `openshell_bind_mounts_disabled`), which a stamp after the spread would replace on lines
	// operators may already read. No worker event logs a `time` field (verified, spread and multi-line fields included).
	const log = (event, fields = {}) => write(`${JSON.stringify({ event, ...fields, host: config.workerName, time: new Date(now()).toISOString() })}\n`);

	// Issue #464 (gate round 2): the owner rule where the connection is made. `service install`, `up` and doctor judge
	// the Valkey too, but a VALKEY_URL edited after they refused it, a 0.0.0.0 URL, or another account publishing on ::1
	// after the install each reached another account's queue through an unjudged worker (measured on Fedora 44). So the
	// worker judges it itself, before it contacts Valkey at all, with the same function (`resolveWorkerValkey`), and
	// every client below connects to the judged literal address, never to a name resolved again later. A refusal is a
	// configError (exit 2, not restarted into the same answer); nothing answering is a plain error (exit 1, restarted).
	// `openshellUsed` (issue #707, review round 2 of #715): an openshell venue on Podman is the queue's engine where no
	// `local` or `podman` venue is (`openshellSetupOf`), and the judgement refuses root's listener there as `up` does. Left
	// out, as it was, the rule saw no openshell venue and the boot took a root-held Valkey `up` had refused.
	// Issue #1293 (PR 5, INT-HOST-SEAL-KEY): this host's seal key, where it answers host requests: made once in the
	// deployment folder (an exclusive 0600 create, never through a link), refused and never replaced when its file is a
	// link or not this account's owner-only file, which costs only the console's sealed values for this host (its row then
	// publishes no key). The key id is logged so a person can hold the console's to the host's; never the key.
	const sealLoaded = config.hostRequests ? loadHostSealKeyFn({ dir: process.cwd() }) : null;
	if (sealLoaded?.key) log("host_seal_key", { keyId: sealLoaded.key.keyId, created: sealLoaded.created === true });
	else if (sealLoaded?.refusal) log("host_seal_key_refused", { file: HOST_SEAL_KEY_FILE, reason: sealLoaded.refusal });
	const hostSeal = sealLoaded?.key ? hostSealOpener(sealLoaded.key) : null;
	const valkey = await judgeValkey({ url: config.valkeyUrl, venues: { localUsed: localBlessed, podmanUsed: podmanBlessed, openshellUsed: openshellBlessed }, env, log });
	for (const note of valkey.notes ?? []) log("valkey_note", { note });
	if (valkey.pinned) log("valkey_pinned", { address: valkey.pinned.address, port: valkey.pinned.port, heldBy: valkey.pinned.heldBy });
	// Every client below connects through connection.mjs' JudgedConnector, which judges the (pinned) address again on
	// each connect, as this boot judged it: root refused as the boot decided it, PI_VALKEY_SHARED from the deployment .env.
	const valkeyContext = workerValkeyContext(valkey, env);
	// Issue #468: whether this worker sends a password, and never the password: the only thing a log line may say of it.
	log("valkey_password", { set: Boolean(valkeyPasswordFor(valkey.url, valkeyContext).password) });
	const valkeyConn = (opts = {}) => parseConnection(valkey.url, { ...opts, servername: valkey.servername, context: valkeyContext });

	// DES-CRON-VIA-BULLMQ-SCHEDULER: load and validate the triggers file with the operator present and
	// before any Valkey contact, so a misconfigured schedule refuses startup loudly (configError) rather
	// than upserting a broken scheduler. [] means cron disabled (no PI_TRIGGERS_FILE, or no cron triggers).
	// A mutable ref, like its `pauseWindows` and `scopedLimits` siblings and for a reason this one only
	// acquired with issue #57: the heartbeat fingerprints what this host CURRENTLY believes should be
	// scheduled, and a `const` frozen at boot would make it publish the pre-edit set forever -- so two
	// hosts would see each other's fingerprint oscillate on the beat period, refusing or agreeing
	// depending on which half of a beat a reload happened to land in.
	// THE BOOT LOADS' OWN READS are the baselines for the three watches' boot-race checks (issue #386),
	// captured through the seam each loader already has rather than re-read where the watch arms. The window
	// this race lives in is between these lines and the arming a thousand lines below -- the endpoint probe,
	// forge auth, the reaper, Valkey -- not the microseconds around the arming itself, which is what a first
	// attempt measured. `null` where a file is not configured, which reads as "nothing to compare".
	const atBoot = { triggers: null, pauseWindows: null, scopedLimits: null, projects: null, modelEndpoints: null, privateEndpoints: null, envelope: null };
	const recording = (into, path) => ({
		readFileSync: (file, enc) => {
			const text = readFileSync(file, enc);
			if (file === path) atBoot[into] = text;
			return text;
		},
	});
	const schedules = { current: loadSchedules(config, { fleet: config.workerNameDeclared, ...recording("triggers", config.triggersFile) }) };
	// Issue #761: whether the triggers file on disk was written by a newer pi-dispatch, kept by the triggers watcher's
	// reload (`reloadTriggersFile`). At boot such a file is the loader's configError, so it starts false.
	const triggersState = { newer: false };

	// REQ-SCOPED-PAUSE-WINDOWS: load + validate the pause-windows file with the operator present and before any
	// Valkey contact, so a malformed file refuses startup (configError) rather than silently disabling scoped
	// pauses. Held in a mutable ref so the live-reload watcher can hot-swap it. [] means no scoped pauses.
	// `newer` (issue #761) is set by a live reload that met a file written by a newer pi-dispatch, which keeps these
	// windows (`reloadPauseWindows`); at boot such a file is the loader's configError, so it starts false.
	const pauseWindows = { current: loadPauseWindows(config, recording("pauseWindows", config.pauseWindowsFile)), newer: false };

	// Issue #242: same posture for the scoped-limits file -- fail-loud with the operator present, mutable
	// ref for the live-reload watcher, [] when unset (the folder mutex is code and needs no file).
	const scopedLimits = { current: loadScopedLimits(config, recording("scopedLimits", config.scopedLimitsFile)) };

	// Issue #499: the projects file, same posture (INT-PROJECTS-FILE-CONTRACT): a bad file refuses boot with the operator
	// present, a mutable ref for the live reload, [] when unset. The pickup gate reads it once per pickup, beside the
	// limits snapshot, and the id it resolves there is the one the job's record carries.
	const projects = { current: loadProjects(config, recording("projects", config.projectsFile)) };
	// Issue #499 part B: a `project:<id>` row whose id is not a project refuses BOOT, naming the row and the id: it would
	// read as a cap on a group that no job can belong to. The live reloads of either file hold the same rule (`pair`).
	checkProjectRows(scopedLimits.current, projects.current, config.scopedLimitsFile, config.projectsFile ?? null);

	// Issue #504 part B: the allocation envelope (INT-ENVELOPE-FILE-CONTRACT), same posture: a bad file refuses boot with
	// the operator present, before any Valkey contact. It is judged against the projects and scoped limits just loaded
	// (its floors name projects and sit under project rows), needs the merged per-job cost cap (each governed job
	// reserves it against its share), and must lie outside every host path a job container can see, which is checked
	// with this load and again with every reload. A mutable ref `{ current, digest }`; null when PI_ENVELOPE_FILE is
	// unset, and then nothing below governs anything.
	const envelopeCap = () => {
		try {
			const s = resolveSettings(config, readOverlay(config.settingsFile));
			return optionalUsdMicros(s.invalid ? config.maxCostUsd : s.maxCostUsd, "maxCostUsd");
		} catch {
			return null;
		}
	};
	const envelopeJobPathsNow = makeEnvelopeJobPaths(config);
	// Issue #1362: the failure script and the wait checks are judged before each run where this machine names their folders.
	const scriptPathsNow = () => scriptJobPaths(envelopeJobPathsNow(), config);
	const scriptGate = (probe) => makeScriptGate({ roots: config.scriptRoots, jobPaths: scriptPathsNow, probe, log });
	const envelope = { current: null, digest: null };
	if (config.envelopeFile !== null && config.envelopeFile !== undefined) {
		envelope.current = loadEnvelopeChecked(config, { projects: projects.current, limits: scopedLimits.current, maxCostMicros: envelopeCap(), jobPaths: envelopeJobPathsNow() }, { io: recording("envelope", config.envelopeFile) });
		envelope.digest = envelope.current === null ? null : envelopeDigest(envelope.current);
		log("envelope_loaded", { digest: envelope.digest, window: envelope.current?.window ?? null, delegation: envelope.current?.delegation?.enabled === true });
	}
	// After a triggers reload (a cron folder or a skills dir is a job path): the envelope's place judged again. The live
	// copy is kept either way, since every envelope reload re-runs the check and so never adopts a file a job could have
	// written; this line is what tells the operator that a job can now reach the file.
	const checkEnvelopePlace = (say = log) => {
		if (!envelope.current) return;
		try {
			const inside = envelopeInsideJobPaths(config.envelopeFile, envelopeJobPathsNow());
			if (inside) say("envelope_inside_job_path", { kind: inside.kind });
		} catch (err) {
			say("envelope_inside_job_path", { reason: escapeControls(err?.message) });
		}
	};

	// Issue #503: the declared model endpoints, same posture (INT-MODEL-ENDPOINTS-FILE-CONTRACT): a bad file refuses
	// boot with the operator present, a mutable ref for the live reload, [] when there is no file. Read per pickup
	// from the ref, so a `slots` edit applies to the next job.
	const modelEndpointsAt = modelEndpointsPath(config);
	const modelEndpoints = { current: loadModelEndpoints(config, recording("modelEndpoints", modelEndpointsAt.path)) };
	const watchModelEndpoints = modelEndpointsAt.explicit || atBoot.modelEndpoints !== null;
	// Issue #918: the declared private endpoints, the same posture (INT-PRIVATE-ENDPOINTS-FILE-CONTRACT). A bad file
	// refuses boot, and so does one that names a model endpoint's id or server (`endpointsOverlap`: that server would
	// not be private), and so does a private endpoint folder a job could write (`privateFoldersInsideJobPaths`).
	const privateEndpointsAt = privateEndpointsPath(config);
	const privateEndpoints = { current: loadPrivateEndpoints(config, recording("privateEndpoints", privateEndpointsAt.path)) };
	const watchPrivateEndpoints = privateEndpointsAt.explicit || atBoot.privateEndpoints !== null;
	const endpointOverlap = endpointsOverlap(modelEndpoints.current, privateEndpoints.current);
	if (endpointOverlap.length > 0) throw configError(`model-endpoints and private-endpoints disagree: ${endpointOverlap[0]}`);
	// A folder the containment rule cannot read (an unreadable job path) is said and the boot goes on: refusing would stop
	// a deployment for a path that has nothing to do with private endpoints, and doctor names the same path.
	let privateFolderExposed = null;
	try {
		privateFolderExposed = privateFoldersInsideJobPaths(process.cwd(), envelopeJobPathsNow());
	} catch (err) {
		log("private_endpoint_folder_unjudged", { reason: escapeControls(err?.code ?? err?.message) });
	}
	if (privateFolderExposed) throw configError(privateFolderInsideJobPathSentence(privateFolderExposed));
	// After a triggers reload, a new job path may hold them: said, as the envelope's place is (the boot refuses it).
	// One callback for the triggers watcher, which re-judges both places.
	const checkJobPathPlaces = (say = log) => {
		checkEnvelopePlace(say);
		checkPrivateFoldersPlace(say);
	};
	const checkPrivateFoldersPlace = (say = log) => {
		try {
			const exposed = privateFoldersInsideJobPaths(process.cwd(), envelopeJobPathsNow());
			if (exposed) say("private_endpoint_folder_inside_job_path", { folder: exposed.folder, kind: exposed.link ? "symlink" : exposed.kind });
		} catch (err) {
			say("private_endpoint_folder_inside_job_path", { reason: escapeControls(err?.message) });
		}
	};

	// Issue #278: WHICH DOCKER DAEMON the job containers' credentials will travel to. Asked of the CLI at boot,
	// AFTER the free file validations above (a wedged CLI costs up to its bound, and must not delay them) and
	// BEFORE forge auth, the reaper, Valkey and the worker -- so a refusal here stops a process that built
	// nothing. Without a floor naming credentialTransit a redirect is words only: pointing the worker at a
	// daemon is the operator's call. With one asking for `enforced`, it refuses: a floor is not met by capability
	// alone. A TRANSIENT failure to ask (a timeout, a spawn out of resources) throws untagged, exit 1, so the
	// supervisor retries; everything else is a config error, exit 2.
	//
	// Issue #354: judged for `local` ALONE, not for every blessed venue. These are observations of this host's docker
	// CLI and its daemon, which mean nothing for another venue's words: a venue with its own `observedBy` brings its own
	// boot read (the podman venue's is below, judged for `podman` alone the same way).
	const bootEndpoint = localBlessed ? await resolveDockerEndpointFn() : null;
	if (bootEndpoint) {
		logDockerEndpoint(log, bootEndpoint);
		const [endpointRefusal] = observationRefusals({
			backends: [DEFAULT_BACKEND],
			backendFloor: config.backendFloor,
			observations: { [DOCKER_ENDPOINT_LOCAL]: bootEndpoint.local === true },
			evidence: { [DOCKER_ENDPOINT_LOCAL]: dockerEndpointEvidence(bootEndpoint) },
			// The daemon has not been read yet; the runtime observations are checked once it has (issue #345).
			only: [DOCKER_ENDPOINT_LOCAL],
		});
		if (endpointRefusal) throw bootEndpoint.local === null && bootEndpoint.transient ? new Error(endpointRefusal) : configError(endpointRefusal);
	}
	// The per-job read (below, `observationPreflight`) logs only when the answer CHANGES from the last one, so a
	// deliberate, standing redirect writes one line at boot rather than one per job.
	let endpointSeen = bootEndpoint ? dockerEndpointState(bootEndpoint) : null;
	// Issue #596, phase 2: the endpoint the last job-user read asked about, so the host budget's tick reads the SAME cached
	// facts a job was decided from (and re-reads them when they age), never a second daemon of its own choosing.
	let budgetEndpoint = bootEndpoint ? { endpoint: bootEndpoint, key: endpointSeen } : null;

	// Issue #341: WHO job containers run as on this daemon (`DES-JOB-USER-INFERRED-READ-BACK-ON-REQUEST`). Decided
	// from facts, never a probe container, cached per endpoint state. Bounded like the boot image read, because a
	// wedged daemon must not hang boot. Only an IDENTITY verdict refuses at boot, and only when `local` is the
	// default venue: rootless, userns-remap, a root worker and Docker Desktop on Linux cannot run any local job here.
	// An unknown answer (a daemon still starting) boots, so a unit with RestartPreventExitStatus=2 is never stranded
	// by one; so does `runtime-unreadable`, which a later job re-reads.
	const resolveJobUser = makeJobUserResolver({ readFacts: readDaemonFactsFn, ...jobUserIdentity, now, log });
	// Issue #345: a floor that needs a DAEMON observation waits the facts read's own bound (plus a margin), not the image
	// read's 5 s: a busy host's `docker info` is the slow read, and a floor this boot met from the table before would
	// otherwise exit 1 on every restart of a healthy daemon.
	// Issue #354: `null` throughout with `local` unblessed. There is no local job to decide a user for, so nothing is
	// read, nothing is said, and the boot line carries `jobUser: null` rather than a decision about a daemon nobody asked.
	const bootJobUser = bootEndpoint
		? await settleWithin(
				resolveJobUser({ endpoint: bootEndpoint, key: endpointSeen }).catch(() => null),
				bootFactsBoundMs(config),
				null,
			)
		: null;
	const bootDecision = bootEndpoint ? (bootJobUser?.decision ?? { mode: "unknown", user: null, cause: null, reason: "boot-read-timeout" }) : null;
	if (bootDecision) log("job_user", { mode: bootDecision.mode, user: bootDecision.user, cause: bootDecision.cause, reason: bootDecision.reason });
	// Said again whenever a job's decision differs from the last one said, so a boot that read `unknown` (a daemon still
	// starting) and a later answer that refuses every job are never separated by silence.
	let jobUserSaid = bootDecision ? jobUserLogKey(bootDecision) : null;

	// Issue #345: the RUNTIME observations, from that same facts read and this host's files, checked against the floor
	// the way the endpoint was above: `isolation` holds only while the daemon is observed applying a container's bounds,
	// `mountSet` only while the runtime is observed adding no mounts of its own. Without a floor naming either, this is
	// words (worker_started, and doctor). A refusal resting only on a read that did not answer (a daemon still starting,
	// the boot bound) throws untagged, exit 1, so the supervisor retries; one resting on an answer is a config error.
	// Issue #354: for `local` alone, like the endpoint above, and not at all with `local` unblessed. This is the site that
	// would otherwise hold a worker without `local` at exit 1 forever: a floor naming `isolation` against observations
	// nobody made reads as unanswered, which is the transient arm, which the supervisor retries without end.
	// Issue #448: `systemctl show podman.service`, read once here where the local daemon is rootful Podman on this host, and
	// handed to both the mounts observation and the containers.conf refusal below, so they judge one answer.
	// The deletion rule's memory (gate round 1 of PR #473): which chain files this worker saw while one service start ran.
	const rootfulMemory = makeRootfulMemory();
	const bootUnit = bootEndpoint && bootJobUser?.daemon ? await readRootfulService({ endpoint: bootEndpoint, daemon: bootJobUser.daemon, readService: readPodmanServiceFn }) : undefined;
	const bootObserved = bootEndpoint ? observeHost({ endpoint: bootEndpoint, daemon: bootJobUser?.daemon ?? { answered: false, reason: "boot-read-timeout", transient: true }, fs: observationFs, unit: bootUnit, env, memory: rootfulMemory }) : null;
	if (bootObserved) {
		const bootObservedArgs = { backends: [DEFAULT_BACKEND], backendFloor: config.backendFloor, observations: bootObserved.observations, evidence: bootObserved.evidence };
		const [runtimeRefusal] = observationRefusals(bootObservedArgs);
		if (runtimeRefusal) throw observationRefusalIsTransient(bootObservedArgs) ? new Error(runtimeRefusal) : configError(runtimeRefusal);
	}
	let runtimeObservedSaid = bootObserved ? runtimeObservationKey(bootObserved) : null;

	const bootRefusal = jobUserBootRefusal(bootDecision, config.defaultBackend);
	if (bootRefusal) throw configError(bootRefusal);
	// Issue #684: the openshell venue's releases, read once at boot (the half #683 left to the blessing). A CLI or a gateway
	// at another release than the one this venue was measured on refuses the boot (exit 2); a CLI that does not answer is
	// restarted into (exit 1); a gateway that does not answer refuses nothing, since every job's preflight reads it again.
	// Issue #712: whether the gateway is on this host, as the boot read it, for the registry row's `backends` word.
	// `unknown` while not read (a gateway down at boot): a word published per beat must not spawn the CLI per beat.
	let openshellGatewayWord = "unknown";
	if (openshellBlessed) {
		const versions = await readOpenshellVersionsFn({ gateway: config.openshell.gateway });
		if (versions?.refusal) throw versions.transient ? new Error(versions.refusal) : configError(versions.refusal);
		if (versions?.gatewayDown) log("openshell_gateway_down_at_boot", { gateway: config.openshell.gateway });
		if (typeof versions?.gatewayLocal === "boolean") openshellGatewayWord = versions.gatewayLocal ? "local" : "remote";
	}
	// Issue #448: where a local job runs on rootful Podman's Docker API service on this host, the containers.conf that
	// service reads (the system chain, root's own, the unit's CONTAINERS_CONF) and whether the running service started
	// before it last changed. A VENUE refusal, as the podman venue's #428 one is and for its reason: with egress off no
	// declared property covers what `env` or `annotations` add to a job. After the identity, whose fix comes first, and
	// only while `local` is the default venue; merely blessed, each local job is refused and the default venue's run.
	// Tagged (exit 2) since a restart reads the same bytes, except what heals by itself (exit 1): a read that failed for a
	// moment, a running service older than its containers.conf, a change time ahead of the clock. What the worker's account
	// cannot read under root's own config home is said once here, never refused on; any other unreadable part refuses.
	const bootRootful = bootEndpoint && bootJobUser?.daemon ? await observeRootfulConf({ endpoint: bootEndpoint, daemon: bootJobUser.daemon, fs: observationFs, readService: readPodmanServiceFn, env, unit: bootUnit, memory: rootfulMemory }) : null;
	let rootfulUnreadSaid = "";
	const sayRootfulUnread = (rootful) => {
		const said = rootfulUnreadList(rootful?.unread);
		if (said === rootfulUnreadSaid) return;
		rootfulUnreadSaid = said;
		if (said !== "") log("local_podman_conf_unread", { unread: said });
	};
	sayRootfulUnread(bootRootful);
	const localConfBoot = localConfBootRefusal(bootDecision, config.defaultBackend, bootRootful);
	if (localConfBoot) throw localConfBoot.transient ? new Error(localConfBoot.message) : configError(localConfBoot.message);

	// Issue #354: the podman venue's ONE facts read, `podman info --format json`, at boot, where local's reads are and for
	// their reasons: free, before forge auth, the reaper and any Valkey client (the Valkey owner judgement above only reads
	// sockets and probes addresses), so a refusal here stops a process that built nothing.
	// Wrapped once in `cachedPodmanInfo` and the SAME wrapper is handed to the bundle below, so an answer read here is the
	// one the first job is decided from rather than a second spawn. Bounded twice: the reader's own timeout (docker info's
	// 15 s, reused) and this fuse two seconds past it, because a spawn that never settles has no timeout to fire.
	const podmanInfo = podmanBlessed ? cachedPodmanInfo(readPodmanInfoFn, { now, log }) : null;
	// Issue #596, phase 2: what the host budget's `auto` is computed from, read on its tick (off every job path) from the
	// two cached readers above: each blessed venue's memory and CPU count, the SMALLER where both answered (two venues on
	// one host share it; a desktop VM is the smaller), and on rootless Podman the user service's own `memory.max` and
	// `cpu.max` beside them. A venue that did not answer adds nothing, so the budget is unknown only when none did.
	// The same reads also say how each venue manages cgroups (`reserveVenues`), from which the CPU reserve keeps the jobs'
	// parent cgroup's quota at the budget (`cpu-reserve.mjs`, on every refresh, off every job path).
	const readHostFacts = async () => {
		const views = [];
		const reserveVenues = [];
		let user = {};
		if (localBlessed && budgetEndpoint) {
			const read = await resolveJobUser(budgetEndpoint).catch(() => null);
			if (read?.daemon?.answered === true) {
				views.push(read.daemon.facts);
				reserveVenues.push({ venue: DEFAULT_BACKEND, facts: read.daemon.facts, endpointLocal: budgetEndpoint.endpoint?.local === true });
			}
		}
		if (podmanInfo) {
			const read = await podmanInfo().catch(() => null);
			if (read?.answered === true) {
				views.push(read.info);
				reserveVenues.push({ venue: PODMAN_BACKEND, facts: read.info, endpointLocal: read.info?.serviceIsRemote === false });
				if (read.info?.rootless === true) user = readUserServiceLimits({ uid: jobUserIdentity.euid, readFile: readCgroupFileFn });
			}
		}
		const least = (key) => {
			const known = views.map((v) => v?.[key]).filter((v) => Number.isSafeInteger(v));
			return known.length > 0 ? Math.min(...known) : null;
		};
		return { memTotalMiB: least("memTotalMiB"), hostCpus: least("hostCpus"), ...user, reserveVenues };
	};
	// Issue #1321: what this host's processor is, for its `arch:` label, from the runtime its DEFAULT venue runs on (the
	// venue of a job that names none). The boot's own read seeds it; later ones go through the same cached readers.
	// OpenShell names no architecture, so its engine's is read, and none where its gateway is another machine: that engine
	// is not the one its sandboxes run on. Where there is no such runtime to ask, no `arch:` label is held, and that is an
	// answer (`hostArchNever`), never a read that has yet to give one.
	const hostArchNever = () => ![DEFAULT_BACKEND, PODMAN_BACKEND].includes(config.defaultBackend) && (openshellGatewayWord === "remote" || !OPENSHELL_BACKENDS.includes(config.defaultBackend));
	const readHostArch = async () => {
		if (config.defaultBackend === DEFAULT_BACKEND) return budgetEndpoint ? ((await resolveJobUser(budgetEndpoint))?.daemon?.facts?.arch ?? null) : null;
		if (config.defaultBackend === PODMAN_BACKEND) return (await podmanInfo?.())?.info?.arch ?? null;
		if (hostArchNever()) return null;
		return config.openshell?.engine === "podman" ? ((await readPodmanInfoFn())?.info?.arch ?? null) : ((await readDaemonFactsFn())?.facts?.arch ?? null);
	};
	// Issue #596, phase 2: the aggregate CPU reserve. One per worker; the helper container (Docker's cgroupfs driver) runs
	// the job image this worker already pins, with `--pull=never`, never an image fetched for it. Issue #978: under one
	// fixed name from the DECLARED worker name, so a restart finds what the last process left even where an undeclared
	// name (the hostname) has changed meanwhile. `maxBuffer` reaches the runner for the leftover pass's long outputs alone.
	// Issue #1021: `withStderr`, so the helper's guard can tell a create refused for its name (the daemon's "already in
	// use") from any other exit 125; stderr is matched there and never logged nor put in a reason.
	const reserveRun = (bin, args, { timeoutMs, maxBuffer }) => execDockerBoundedFn(args, { bin, timeoutMs, maxBuffer, withStderr: true });
	const cpuReserve = makeCpuReserveFn({ run: reserveRun, image: config.jobImage, name: cpuReserveHelperName(config.workerNameDeclared ? config.workerName : ""), now, log });
	const syncCpuReserve = (budget, facts) => cpuReserve.sync({ cpuCenti: budget.cpuCenti, plans: (facts?.reserveVenues ?? []).map((v) => reservePlan({ ...v, platform: jobUserIdentity.platform })) });
	const bootPodmanRead = podmanInfo
		? await settleWithin(
				Promise.resolve()
					.then(() => podmanInfo())
					.catch(() => ({ answered: false, reason: "spawn-failed", transient: true })),
				PODMAN_INFO_TIMEOUT_MS + 2_000,
				{ answered: false, reason: "boot-read-timeout", transient: true },
			)
		: null;
	const hostArch = makeHostArch({ read: readHostArch, now, asked: config.defaultBackend === DEFAULT_BACKEND || config.defaultBackend === PODMAN_BACKEND || hostArchNever(), seed: (config.defaultBackend === DEFAULT_BACKEND ? bootJobUser?.daemon?.facts?.arch : config.defaultBackend === PODMAN_BACKEND ? bootPodmanRead?.info?.arch : null) ?? null });
	const bootPodmanDecision = bootPodmanRead ? decidePodmanJobUser({ platform: jobUserIdentity.platform, euid: jobUserIdentity.euid, egid: jobUserIdentity.egid, read: bootPodmanRead }) : null;
	// The IDENTITY verdict first, before the observations, and unlike `local`'s order on purpose: a rootful or remote
	// Podman also fails the observations (the mounts check reads a rootless user's files, the service one its remoteness),
	// and a floor refusal naming `podmanAddsNoMounts` would send the operator after a mounts.conf when the fix is the
	// account Podman runs as. Only when `podman` is the DEFAULT venue, as `jobUserBootRefusal` for `local`: with it merely
	// blessed, the jobs that name it are refused one by one and the default venue's still run.
	const podmanRefusal = podmanBootRefusal(bootPodmanDecision, config.defaultBackend);
	if (podmanRefusal) throw configError(podmanRefusal);
	// Issue #428: the account's containers.conf, next, under the same rule (only while `podman` is the default venue; merely
	// blessed, each podman job is refused and the default venue's still run). A VENUE refusal rather than a floor
	// observation: with egress off no declared property covers what a job reaches on the host, so a floor would never
	// fire on the deployments at risk. Read from this host's files with no daemon, so it is determinate whatever the info
	// read said, and tagged (exit 2): a restart reads the same bytes. After the identity, whose fix comes first. The one
	// exception is a read that failed for a moment (out of descriptors, an I/O error), which is untagged (exit 1) so the
	// supervisor restarts it, as an unanswered observation is.
	const podmanConfBoot = podmanConfBootRefusal(bootPodmanDecision, config.defaultBackend, { fs: observationFs, home: jobUserIdentity.home, env, euid: jobUserIdentity.euid, runRoot: bootPodmanRead?.answered === true && bootPodmanRead.info ? (bootPodmanRead.info.runRoot ?? null) : undefined });
	if (podmanConfBoot) throw podmanConfBoot.transient ? new Error(podmanConfBoot.message) : configError(podmanConfBoot.message);
	// The podman venue's own observations, judged for `podman` ALONE, as the endpoint and the daemon's are for `local`
	// alone: each venue's words are earned by its own reads, and judging one venue's answers over every blessed venue
	// would read the other's observations as unanswered, which is the transient arm, exit 1 on every restart. Same split
	// as `local`'s: a refusal resting only on a read that did not answer is untagged (retried), one on an answer tagged.
	const bootPodmanObserved = bootPodmanRead ? observePodman({ read: bootPodmanRead, fs: observationFs, home: jobUserIdentity.home, env, euid: jobUserIdentity.euid }) : null;
	// Not judged at all when the venue's identity is already refused (it is then merely blessed, or the refusal above would
	// have stopped the boot): every job naming it is refused by that cause, and a floor refusal here would stop the whole
	// worker, the default venue's jobs included, with a fix (delegate controllers, empty a mounts.conf) that is not the one.
	if (bootPodmanObserved && bootPodmanDecision?.mode !== "unmappable") {
		const podmanObservedArgs = { backends: [PODMAN_BACKEND], backendFloor: config.backendFloor, observations: bootPodmanObserved.observations, evidence: bootPodmanObserved.evidence };
		const [podmanObservationRefusal] = observationRefusals(podmanObservedArgs);
		if (podmanObservationRefusal) throw observationRefusalIsTransient(podmanObservedArgs) ? new Error(podmanObservationRefusal) : configError(podmanObservationRefusal);
	}

	// The forge a job belongs to is resolved PER JOB from `job.kind`, not bound once for the process.
	// Each entry is `{ auth, host }`: `auth` is get-token's `{ mintToken, selfId, source }` (null when that
	// forge is unconfigured or unreachable), `host` is the three methods github-host.mjs returns. The map
	// is the seam -- `forgeFor` below is the only place a kind becomes a pair of collaborators, so the
	// processor never learns which forge it is talking to.
	//
	// Auth stays BEST-EFFORT per forge, exactly as it was: a local-only deployment has no GitHub
	// credentials and must still boot and drain cron jobs. The refusal is deferred to the job that needs
	// the missing credential (the mintToken fallback below), not raised at startup.
	//
	// WHAT CHANGED (issue #316): best-effort used to mean best-effort ONCE. Any throw left `auth` null for
	// the lifetime of the process, so a forge that was merely unreachable during the seconds this loop ran
	// stayed credential-less until somebody restarted the worker, and every job of that kind then hit the
	// `configError` fallback below -- which, since #310, refunds the reserve and posts a public comment
	// telling the issue author that the operator's deployment is misconfigured. A deployment that
	// `doctor` reports as healthy. The boot posture is unchanged for a DETERMINATE failure, which is what
	// the local-only case is (no `gh` on PATH is `ENOENT`); a TRANSIENT one now leaves a re-resolver
	// behind instead of a permanent null.
	// Issue #530: the GitHub clients take this worker's logger, so a client's own warning is one more JSON line here and
	// its plain request lines (`GET /user - 401 ...`) are never printed (`octokitLog`).
	const forges = { github: { auth: null, host: makeHost({ log }) } };
	// Per forge kind, what it would take to resolve its auth again: the closure, and the `idOf` its log
	// line needs. Present only while the last attempt failed transiently -- a determinate failure removes
	// it, because retrying a wrong credential is how a deployment pays to be told the same thing twice.
	const authRetries = new Map();
	const authInFlight = new Map();
	// When the last transient attempt happened, so a backlog draining against a forge that is still down
	// does not open one identity round-trip per job. The in-flight promise below dedupes CONCURRENT
	// callers; this bounds SEQUENTIAL ones, which is the shape a PI_CONCURRENCY=1 worker actually has.
	const authCooldownUntil = new Map();
	const authLastError = new Map();

	/**
	 * Boot-time attempt for one forge, and the record of what to do if it failed.
	 *
	 * `idOf` exists because azure's selfId is an object while the other three are scalars, which is the
	 * one place a forge identity does not reduce to a single value.
	 */
	const attachAuth = async (kind, make, cfg, idOf = (auth) => auth.selfId) => {
		try {
			forges[kind].auth = await make(cfg);
			log("self_identity", { kind, id: idOf(forges[kind].auth), source: forges[kind].auth.source });
		} catch (err) {
			// The tag is the whole discriminator, and it is now trustworthy at these sites: the identity
			// modules throw untagged for a fetch rejection, a transient status and an unparseable body.
			const transient = err?.piDispatchConfig !== true;
			if (transient) authRetries.set(kind, { resolve: () => make(cfg), idOf });
			log(`${kind}_auth_unavailable`, { kind, reason: err?.message, ...githubFailureFields(err), transient });
		}
	};

	/**
	 * The auth for a forge, resolving it now if boot could not and the reason was transient.
	 *
	 * THREE bounds, because "ask again" is a live network round-trip on the job path and each of them is a
	 * different way of asking too often.
	 *
	 * ONE in-flight promise per forge dedupes CONCURRENT callers, which is what a worker at
	 * PI_CONCURRENCY>1 draining a backlog produces. A COOLDOWN bounds sequential ones: without it a
	 * PI_CONCURRENCY=1 worker chewing through a backlog against a forge that is still down opens one
	 * identity call per job, forever, and each of them can sit on undici's 300-second header timeout with
	 * the queue behind it. Inside the cooldown the last error is re-thrown immediately, which is the same
	 * verdict at none of the cost. And a DETERMINATE answer retires the re-resolver entirely.
	 *
	 * The determinate error is RETHROWN rather than turned into `null`. Returning null sent every such job
	 * to the generic "configure GITHUB_AUTH_SOURCE" message while the specific reason -- bad credentials,
	 * a key that is not PKCS//8 -- was already in hand and went only to the log. The caller decides what to
	 * do with it; the point is that it reaches the caller.
	 */
	const ensureAuth = async (kind) => {
		if (forges[kind]?.auth) return forges[kind].auth;
		const retry = authRetries.get(kind);
		if (!retry) return null;
		if (!authInFlight.has(kind)) {
			const until = authCooldownUntil.get(kind) ?? 0;
			if (now() < until) throw authLastError.get(kind) ?? transientError(`${kind} auth is still unavailable`);
			const attempt = async () => {
				try {
					const auth = await retry.resolve();
					forges[kind].auth = auth;
					authCooldownUntil.delete(kind);
					authLastError.delete(kind);
					log("self_identity", { kind, id: retry.idOf(auth), source: auth.source });
					return auth;
				} catch (err) {
					authLastError.set(kind, err);
					if (err?.piDispatchConfig === true) {
						authRetries.delete(kind);
						log(`${kind}_auth_unavailable`, { kind, reason: err?.message, ...githubFailureFields(err), transient: false });
					} else {
						authCooldownUntil.set(kind, now() + AUTH_RETRY_COOLDOWN_MS);
					}
					throw err;
				}
			};
			// The cleanup is chained OUTSIDE the async body rather than written as its `finally`, and that is
			// not a style choice. An async function runs synchronously up to its first `await`, so a factory
			// that throws SYNCHRONOUSLY runs the whole body -- catch and finally included -- before this
			// `set` ever happens: the delete would find an empty map and the rejected promise would then be
			// installed permanently, leaving that forge dead for the lifetime of the process. Which is the
			// exact defect issue #316 exists to remove, reintroduced by its own fix. A `.finally` callback
			// is always a microtask, so it cannot outrun the `set`, and the identity check makes it safe
			// against a later attempt having already replaced the entry.
			const inflight = attempt().finally(() => {
				if (authInFlight.get(kind) === inflight) authInFlight.delete(kind);
			});
			// A handler, so that a caller losing the timeout race below cannot turn this into an unhandled
			// rejection. Every awaiter still sees the rejection through its own `await`.
			inflight.catch(() => {});
			authInFlight.set(kind, inflight);
		}
		const inflight = authInFlight.get(kind);
		let timer;
		try {
			return await Promise.race([
				inflight,
				new Promise((_resolve, reject) => {
					timer = setTimeout(() => reject(transientError(`${kind} auth did not answer within ${authResolveTimeoutMs}ms`)), authResolveTimeoutMs);
					timer.unref?.();
				}),
			]);
		} catch (err) {
			// A lost race is a forge that is not answering, which is exactly what the cooldown is for: the
			// in-flight call is still out there and will set it when it settles, but the next job must not
			// queue up behind it in the meantime.
			if (!authLastError.has(kind)) {
				authLastError.set(kind, err);
				authCooldownUntil.set(kind, now() + AUTH_RETRY_COOLDOWN_MS);
			}
			throw err;
		} finally {
			clearTimeout(timer);
		}
	};

	// `checkPermissions` (issue #876): under the app source, one line names each permission the installation lacks of the
	// four `pi-dispatch setup github` asks for. Said at boot and never a gate: each job's own reads are what refuse.
	await attachAuth("github", (cfg) => makeAuth(cfg, { log, checkPermissions: true }), config.github);
	// GitLab joins the same map on the same best-effort terms. It appears only when configured: a forge
	// with no entry refuses its jobs at mint time with a message naming what is missing, which is a better
	// answer than an entry that exists and cannot authenticate.
	if (config.gitlab) {
		forges.gitlab = { auth: null, host: makeGitLabHostFn({ apiUrl: config.gitlab.apiUrl }) };
		await attachAuth("gitlab", makeGitLabAuthFn, config.gitlab);
	}
	// Forgejo joins on the same best-effort terms. Its auth can fail for one reason the others cannot: a
	// repository-scoped token cannot call GET /user, so an operator who scoped their token without setting
	// FORGEJO_BOT_ID lands here. The message names the fix (forgejo-identity.mjs) and the forge stays
	// credential-less, which refuses its jobs at mint time rather than running them unattributed.
	if (config.forgejo) {
		forges.forgejo = { auth: null, host: makeForgejoHostFn({ apiUrl: config.forgejo.apiUrl }) };
		await attachAuth("forgejo", makeForgejoAuthFn, config.forgejo);
	}
	// Azure joins on the same terms. Its selfId is an OBJECT (`{ id, email }`) rather than a scalar, because
	// a pull-request delivery names an actor by GUID and a work item names them only by address -- the one
	// place a forge's identity does not reduce to a single value.
	if (config.azure) {
		forges.azure = { auth: null, host: makeAzureHostFn({ orgUrl: config.azure.orgUrl, log }) };
		await attachAuth("azure", makeAzureAuthFn, config.azure, (auth) => auth.selfId?.id ?? null);
	}

	/** The `{ auth, host }` pair a job's kind names, or `undefined` for a local job (which has no forge). */
	const forgeFor = (job) => forges[job?.kind];

	// Clear strays left by a previous crash before the worker starts draining. Best-effort: the reaper
	// swallows its own docker errors; this guard keeps any reaper failure from blocking boot.
	// Whether the container reaper actually ENUMERATED, which the scope-claim sweep below depends on.
	// #227. ONE map, read twice: the boot sweep below combines every entry, and each backend's bundle takes
	// its own reaper from it by name. Held here rather than derived from the bundles because the bundles
	// cannot exist yet -- they need the log sink, the package resolver and the image preflight, all built
	// further down -- and reaching for one here is a temporal dead zone the boot try/catch would swallow.
	let backendReaps = {};

	let reaped = false;
	let reapedSecretBackends = [];
	try {
		// CONSTRUCTED INSIDE THE GUARD, not above it. The comment on this try says it "keeps any reaper
		// failure from blocking boot", and a factory that throws is a reaper failure -- an earlier draft
		// hoisted the construction out and quietly made that sentence false.
		// DERIVED from the bundles, not a hand-kept parallel map. An earlier draft had a literal here and the
		// registry cross-checking it, which made adding a venue three edits that nothing forced to agree --
		// and a forgotten one is INVISIBLE, because `reapAll` is conservative over the reapers it is handed
		// rather than over the venues that exist. A bundle already carries its own `reap`, so taking it from
		// there is one place. `local`'s is built here because its bundle cannot exist yet.
		// Issue #354: `local`'s only while it is blessed, since its bundle is built only then and the registry refuses a
		// boot reaper for a venue it does not hold.
		// Issue #354: podman's the same way and for the same reason, `makeReaper` with `bin: "podman"`, so the sweep lists
		// the store this account's jobs actually ran in. Docker's listing says nothing about it, and the reverse.
		// Issue #684: the openshell venue's, by its owner label: crashed jobs' sandboxes, then their providers. Issue #686 part
		// 3: ONE reaper for both modes, registered under each blessed name and run once: the owner label is shared, a crash's
		// leftover of either mode is an orphan alike, and at boot no job of this process is live in either.
		const openshellReap = openshellBlessed ? makeOpenshellReaperFn({ gateway: config.openshell.gateway, log }) : null;
		backendReaps = {
			...(localBlessed ? { [DEFAULT_BACKEND]: makeReaperFn({ log }) } : {}),
			...(podmanBlessed ? { [PODMAN_BACKEND]: makePodmanReaperFn({ log }) } : {}),
			...(openshellCopyBlessed ? { [OPENSHELL_BACKEND]: openshellReap } : {}),
			...(openshellBindBlessed ? { [OPENSHELL_BIND_BACKEND]: openshellReap } : {}),
			...Object.fromEntries(extraBackends.map((b) => [b?.name, b?.reap])),
		};
		const swept = (await reapAll([...new Set(Object.values(backendReaps))], { log }))?.reaped === true;
		// File secrets record their own venue, so a Podman-only host can clean its files without proving Docker.
		if (swept) {
			reapedSecretBackends = config.backends.filter((name) => typeof backendReaps[name] === "function");
			// OpenShell's shared reaper enumerates by owner label across both modes. A successful call therefore
			// covers old file roots from either mode even when this boot blesses only the other one.
			if (typeof openshellReap === "function" && Object.values(backendReaps).includes(openshellReap)) {
				reapedSecretBackends = [...new Set([...reapedSecretBackends, OPENSHELL_BACKEND, OPENSHELL_BIND_BACKEND])];
			}
		}
		// PROVEN FOR THE WHOLE HOST, or not at all (issue #354). `reapAll` is conservative over the reapers it is
		// handed, and two gaps sit outside that. A BLESSED venue with no reaper here is refused by the registry, but
		// only further down, after the scope sweep has already acted on this answer. And a host without `local` can
		// still hold `pi-job-` containers under Docker, from before `local` was dropped from PI_BACKENDS, that no
		// blessed venue's reaper lists: "every blessed venue enumerated" is then true while this host is not shown
		// clean. The scope sweep is an optimisation over the TTL, so declining it costs one TTL of a stale claim, never
		// a slot; claiming it would free slots for containers that may still be running. A venue that can prove the
		// Docker side too (a read-only listing) is what lifts the second gap, and it is not this change.
		reaped = swept && localBlessed && config.backends.every((name) => typeof backendReaps[name] === "function");
		// Its own event, said once at boot: the sweeper's `scope_claims_sweep_skipped` says only that the reap did not
		// prove the host, and this is the one case where every reaper answered and the host is still not proven.
		if (swept && !reaped) log("host_reap_unproven", { reason: localBlessed ? "a blessed backend has no boot reaper" : "local is not blessed, so no reaper lists this host's docker containers" });
	} catch (err) {
		log("reaper_skipped", { reason: scrubCredentials(err?.message) });
	}

	// File secrets never wait for recovery or the ordinary job-directory age bound. A live owner on this host
	// keeps its files, including a job staged by another worker before that worker has started its container.
	await sweepSecretFilesFn({ jobsDir: config.jobsDir, reapedBackends: reapedSecretBackends, log });
	// Issue #1311: and the model relay's grants, each with a provider's key in it, of a worker that is gone.
	clearRelayFiles(process.cwd(), { log });

	// REQ-LOCAL-JOB-VISIBILITY: sweep aged `.log`/`.json` history at boot so the logs directory stays
	// bounded across restarts. Best-effort with the same double-wrap posture as the container reaper: the
	// reaper swallows its own fs errors, and this guard keeps any reaper failure from blocking draining.
	// HELD, not discarded: the periodic sweep (issue #292) re-runs this exact closure, so one configuration
	// read serves boot and every tick after it and the two cannot drift. The `let` with an inert default is
	// what keeps a throwing FACTORY from leaving the sweep holding `undefined` -- the guard below promises
	// that no reaper failure blocks draining, and that promise now has to cover construction too.
	let reapLogs = () => {};
	// Issue #1651: looked at before the sweep, which may take the last record of a deployment that did nothing for a month.
	const ranHere = holdsRunRecord(config.logsDir);
	try {
		reapLogs = makeLogReaperFn({ logsDir: config.logsDir, retentionDays: config.logRetentionDays, log });
		await reapLogs();
	} catch (err) {
		log("log_reaper_skipped", { reason: scrubCredentials(err?.message) });
	}
	// Issue #504 part B: the allocation audit files (`allocations/YYYY-MM.jsonl`) on the same retention, which the log
	// reaper above never reaches (it reaps the top-level `.log` and `.json` only). Never throws, so no double wrap.
	const reapAllocationLogs = makeAllocationLogReaper({ logsDir: config.logsDir, retentionDays: config.logRetentionDays, log });
	await reapAllocationLogs();
	// Issue #1136: the job lifecycle feed's day files (`lifecycle/YYYY-MM-DD.jsonl`), on the same retention, which the log
	// reaper never reaches either. The receiver reaps them too, for a host that runs it without a worker. Never throws.
	const reapLifecycleFeed = makeLifecycleFeedReaperFn({ logsDir: config.logsDir, retentionDays: config.logRetentionDays, now, log });
	await reapLifecycleFeed();
	// Issue #1136: the residents' segment records and logs, their audit files and each resident's feed copy, on the same
	// retention (the newest record of each resident is kept, so its segment numbers never repeat). Never throw.
	const { records: reapResidentRecords, audit: reapResidentAudit, feeds: reapResidentFeeds } = makeResidentReapersFn({ logsDir: config.logsDir, residentsDir: config.residentsDir, retentionDays: config.logRetentionDays, now, log });
	await reapResidentRecords();
	await reapResidentAudit();
	await reapResidentFeeds();
	// Issue #640: the operator console's audit files (`console-audit/YYYY-MM.jsonl`). The worker runs it, not the console,
	// because the worker always runs and the console may never; it never reaps the newest file (the chain's head). Never
	// throws. Issue #761: on its OWN retention (`PI_CONSOLE_AUDIT_RETENTION_DAYS`, which inherits the run history's when
	// unset), so shortening the run history for privacy does not shorten the security trail. The periodic sweep below
	// re-runs this closure, so boot and every tick read the one value.
	const reapConsoleAudit = makeConsoleAuditReaper({ logsDir: config.logsDir, retentionDays: config.consoleAuditRetentionDays, log });
	await reapConsoleAudit();
	// Issue #1072: the console's zero touch outcome files (`zero-touch-outcomes/<fixId>.json`). A settle removes the file of
	// every row it settles; what is left belongs to a row that is gone, removed here once it is older than the fix
	// history's retention, by which time that row has expired too. The worker runs it for the console's reason above.
	// Never throws.
	const reapZeroTouchOutcomes = makeZeroTouchOutcomeReaper({ logsDir: config.logsDir, retentionDays: config.logRetentionDays, log });
	await reapZeroTouchOutcomes();
	// Issue #1361: what each try of a job took from the dollar windows, kept as long as a month's counter lives, whatever the run
	// history's own retention is: it is the counters' account, not history. Never throws.
	const takenDollars = makeTakenDollars({ logsDir: config.logsDir, host: config.workerName, now, log });
	await takenDollars.reap();

	// REQ-RESURRECTABLE-SANDBOX: sweep retained per-job directories past their window, so what `cleanup`
	// kept for re-opening stays bounded. Third in the row and deliberately its own sweep -- a different
	// retention policy, a different PII class, and one thing neither sibling needs: it asks the container runtimes
	// which sandboxes are live first, because an operator's shell can outlive a worker restart by design and
	// deleting a bind mount underneath it is a confusing failure with a boring cause. Same double-wrap.
	// Held for the periodic sweep, same as the log reaper above. Safe to re-run on a timer without any
	// state carried between calls: `makeSandboxReaper` declares `running` INSIDE its returned function and
	// re-issues `listRunning` every call, so a docker outage costs one interval of retention overshoot
	// rather than latching the sweep off until the next boot.
	let reapSandboxes = async () => {};
	// Issue #1023: the ONE count of the job containers this worker is starting and running. Every venue's run function
	// reports through it (local's below, podman's and openshell's through their bundles), and the sandbox sweep reads it,
	// so a pass waits for a start and takes small steps beside a run. Built here, before the sweep that reads it; at the
	// boot pass it counts nothing, so that pass is the one it always was.
	const containerActivity = makeContainerActivity();
	// Issue #978: the boot pass's result, handed to the follow-up passes once the worker takes jobs.
	let firstSandboxPass = null;
	try {
		// Issue #429, as corrected by its review: which sandboxes are open is asked PER RETAINED RUN, of the runtime that
		// run's manifest records, never of the runtimes this worker blesses. The opener's blessing is the OPENER's
		// `PI_BACKENDS` and routinely differs from the worker's (`OQ-038`), so a blessed-list listing let a podman-only
		// worker delete a local run's directory under a docker shell an operator had just opened. A runtime that cannot
		// answer holds its own runs this pass and nothing else, so a stale docker CLI does not stop a podman sweep, and a
		// run it cannot place (an unreadable manifest, a venue with no launcher) is asked of every runtime present.
		// `blessed` only adds runtimes to the network sweep; a host that blesses neither and retains nothing from either
		// spawns neither CLI.
		// The store a podman run recorded is compared with THIS worker's podman store (review round 2): the cached boot
		// read when podman is blessed, else one read through the same seam, asked only when a podman run recorded one.
		const readPodmanStore = async () => {
			const read = await (podmanInfo ?? readPodmanInfoFn)();
			return read?.answered === true ? (read.info?.graphRoot ?? null) : null;
		};
		const watch = makeSandboxRuntimeWatch({ sandboxDir: config.sandboxDir, blessed: config.backends, list: listRunningSandboxesFn, readPodmanStore, makeSweeper: makeSandboxNetworkSweeperFn, proxy: config.egressProxy, log });
		reapSandboxes = makeSandboxReaperFn({
			sandboxDir: config.sandboxDir,
			retentionHours: config.sandboxRetentionHours,
			listRunning: watch.listRunning,
			// Issue #337: the session networks a died-mid-session process left, one sweeper per runtime present (issue
			// #429), each listing and removing in its own runtime. Unconditional on `PI_EGRESS`, on the boot reaper's own
			// precedent (it lists `pi-job-` networks whatever the posture) and for a sharper reason: a deployment that has
			// turned the policy OFF is exactly where the leftovers are guaranteed dead, since nothing is making new ones.
			sweepNetworks: watch.sweepNetworks,
			// Issue #446, gate round 1: each expired run's own runtime is asked once more right before it is renamed aside.
			isOpen: watch.isOpen,
			// Issue #1023: the worker's own job containers, starting and running.
			activity: containerActivity,
			log,
		});
		// AWAITED, as it always was: the boot order (retained runs swept before the worker takes a job) is a guarantee a
		// background boot sweep would lose. What bounds the delay now is the pass itself (issue #978): it stops at its budget
		// and says what it left, for the follow-ups below.
		firstSandboxPass = await reapSandboxes();
	} catch (err) {
		log("sandbox_reaper_skipped", { reason: scrubCredentials(err?.message) });
	}
	// Issue #978 (`DES-RETENTION-SWEEPS-ON-A-TIMER`): the passes that finish what a pass left, one a minute while a pass
	// says `more`. Built here, beside the closure they re-run, and inert until the end of boot hands them the first pass.
	const sandboxFollowUps = makeSweepFollowUpsFn({ reap: reapSandboxes, log });
	// Issue #920: the artifacts store's sweep, at boot and on the retention timer. It never throws (artifacts.mjs).
	const reapArtifacts = makeArtifactsReaper({ storeDir: config.artifactsDir, retentionDays: config.artifactsRetentionDays, now, log });
	await reapArtifacts();
	// Issue #1162: the residents' pages under the same store (`.residents/`, which the sweep above never touches), on its
	// own reaper and the same retention. Which residents this host keeps pages for is read from the residents block once
	// its reader exists below; until then (this boot pass) no resident's folder is removed, only what is past its time.
	let residentPagesServed = () => null;
	const reapResidentPages = makeResidentPagesReaper({ storeDir: config.artifactsDir, retentionDays: config.artifactsRetentionDays, served: () => residentPagesServed(), now, log });
	await reapResidentPages();

	// One raw Redis client, shared by the budget (via the worker) and the scheduler stall guard, so it is
	// hoisted out of the createWorkerFn arg object.
	const redis = makeRedisClient(valkey.url, { servername: valkey.servername, context: valkeyContext });
	// The one-shot file path (issue #231): PI_TRIGGERS_FILE, else ./triggers.json against this process's
	// cwd -- doctor's own fallback, chosen for doctor's own reason ("the two must read the same file"),
	// and deliberately NOT config.triggersFile, whose null means "cron disabled" and must keep meaning
	// that: under that knob the DEFAULT single-host deployment would have a firing receiver and a worker
	// that can neither disarm nor pre-spend-check.
	const onceTriggersFile = env.PI_TRIGGERS_FILE ?? join(process.cwd(), "triggers.json");
	// Issue #1359: when each automation was switched off, looked at now and after every edit, so a later edit of another line does
	// not stand for the switch.
	const switchedOff = makeSwitchedOffSince({ triggersPath: onceTriggersFile });
	// Issue #1315: the deployment's own floor as the file has it now, for what a job may propose a change to. A throw is not known.
	const mergeFloorNow = () => parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).mergeFloor ?? [];
	switchedOff.look();
	// Issue #1193: the deployment's starters folder, beside the file; a desk mounts its starter's desk/ folder from it.
	const startersDir = startersDirOf(onceTriggersFile);
	// Issue #1008: the quota reserve's trigger flag is read from that same file, by the owner host that holds the job.
	const reserveGranted = makeCheckQuotaReserve({ triggersPath: onceTriggersFile });
	// Issue #1606: and so is an automation's mark for the credit that comes with its login's plan.
	const creditMarked = makeFindPlanCredit({ triggersPath: onceTriggersFile });
	const subscriptions = configuredSubscriptions({ config, redis, now: () => Number(now()), reserveGranted, creditMarked, log });
	// Issue #1605: the logins this host keeps, ids only, for its capability row: work on one of them is sent here.
	const keptLogins = makeKeptLogins(subscriptions?.auth);
	const planUse = subscriptions?.runtime ? makePlanUse({ redis, host: config.workerName, runtime: subscriptions.runtime, runsSince: (sinceMs) => readLocalRuns({ logsDir: config.logsDir, sinceMs }).records, now: () => Number(now()), log }) : null;
	await keptLogins.read();
	// Issue #1264: this host's sign-ins to MCP servers, read from its overlay's mcp.json at each use; null without an overlay.
	const mcpAuth = configuredMcpAuth({ config, now: () => Number(now()) });
	// Its errors as one message-only line (PR #475's review, round 2), like every Queue and Worker's: without a listener
	// ioredis printed a stack per reconnect attempt.
	onValkeyError(redis, "shared client");
	// Accounting is repaired independently of work: publication failure must never replay a human action.
	const touchStore = makeTouchStoreFn({ redis, now, retentionDays: config.logRetentionDays });
	const touchOutbox = makeTouchOutboxFn({ dir: join(config.logsDir, "touch-outbox"), store: touchStore, log });
	const touchInitialized = await touchStore.initialize();
	if (!touchInitialized.ok) log("touch_tracking_unavailable", { reason: touchInitialized.error });
	await touchOutbox.repair();
	const questionGroupStore = makeQuestionGroupStoreFn({ redis, now, retentionDays: config.logRetentionDays });

	// Issue #504 part B: the applied split lives in Valkey (`alloc:plan`), shared by every host. Only with an envelope.
	// The boot reconcile seeds the neutral split when there is none, expires a plan past its life and re-bases on an
	// envelope this host changed while it was down; a fault is logged and the first pickup tries again, because the
	// pickup reconciles too and refuses nothing it cannot judge (it throws, and the job is retried).
	// Built on EVERY host, with an envelope or without: a host with none still asks, at each pickup, whether the fleet is
	// governed (an applied split exists), and refuses its jobs as envelope-mismatch when it is.
	const allocationState = makeAllocationState({ redis, host: config.workerName, audit: makeAllocationAudit({ logsDir: config.logsDir }), log });
	const reconcileAllocation = (why) => {
		if (!envelope.current) return Promise.resolve();
		return allocationState
			.reconcile({ envelope: envelope.current, digest: envelope.digest, now: new Date() })
			.then((r) => log("allocation_reconciled", { why, mismatch: r.mismatch, digest: envelope.digest, applied: r.state?.envelopeDigest ?? null }))
			.catch((err) => log("allocation_reconcile_failed", { why, reason: scrubCredentials(err?.message) }));
	};
	await reconcileAllocation("boot");

	// This host's own stale scope claims, gated on the reaper having having enumerated: the
	// reaper is what establishes that this machine holds no `pi-job-*` containers, so a claim naming this
	// host is a claim for a container that no longer exists. Deleting it is not a second source of truth --
	// it is the SAME source writing down what it just established, which is what answers `OQ-008` here.
	// Best-effort and double-wrapped like every other boot sweep: an OPTIMISATION over the TTL, never the
	// mechanism, so a fault costs one TTL of a stale claim and never a boot.
	try {
		if (config.workerNameDeclared)
			await makeScopeClaimSweeperFn({ redis, workerName: config.workerName, limits: scopeClaimRows(scopedLimits.current), log })({ reaped });
	} catch (err) {
		log("scope_claims_sweep_skipped", { reason: scrubCredentials(err?.message) });
	}
	// Issue #1394: this host's named lock claims, on the same precondition (the reaper enumerated, so every container a
	// claim of this host's was for is gone). Unlike the scope sweep it runs on an UNDECLARED worker name too: such a host is
	// alone by declaration and its default name is its own, while every host takes lock claims, so without this a crash
	// would hold a single host's lock a whole claim TTL. Driven by the locks the triggers file names now; a claim for a
	// lock no trigger names any more lapses with its TTL.
	try {
		const locks = declaredLocks({ triggersPath: onceTriggersFile });
		if (locks !== null && locks.size > 0)
			await makeClaimSweeperFn({ redis, workerName: config.workerName, keyFor: scopeSlotKey, rows: lockClaimRows([...locks.keys()]), event: "lock_claims", log })({ reaped });
	} catch (err) {
		log("lock_claims_sweep_skipped", { reason: scrubCredentials(err?.message) });
	}
	// Issue #503: this host's stale model endpoint claims, on the same precondition and for the same reason (each is a
	// claim for a container). Every index up to the parse ceiling, not up to today's `slots`: `slots` can be lowered
	// live, and a claim on an index above the new value is still this host's to clear. A per-machine endpoint (a host
	// alias name) takes no fleet claim, so it has none to sweep. The sweep stops at its first fault.
	try {
		// Issue #918: the private endpoints' fleet claims too, under their own `private:<id>` key, and on a host that
		// declares no model endpoint as well: a private endpoint with `slots` takes a fleet claim on its own.
		const endpointClaimRows = [
			...modelEndpoints.current.filter((e) => !isPerMachineHost(e.host)).map((e) => ({ hash: hash16(e.id), count: MAX_SLOTS })),
			// Every declared one, `slots` or not: a bound removed after a crash and put back must not meet this host's old claim.
			...privateEndpoints.current.filter((e) => !isPerMachineHost(e.host)).map((e) => ({ hash: hash16(`private:${e.id}`), count: MAX_SLOTS })),
		];
		if (config.workerNameDeclared && endpointClaimRows.length > 0)
			await makeClaimSweeperFn({ redis, workerName: config.workerName, keyFor: endpointSlotKey, rows: endpointClaimRows, event: "endpoint_claims", log })({ reaped });
	} catch (err) {
		log("endpoint_claims_sweep_skipped", { reason: scrubCredentials(err?.message) });
	}
	// Issue #918: the private endpoint grants left by a worker that stopped mid-job, once the reaper has run (the networks
	// it removed are gone, and a network still standing keeps its grant). A grant whose `network` line names no network
	// this runtime still has is deleted. Best effort: the stale clear when the proxy joins a new network is what keeps a
	// job from ever inheriting another's grant (endpoint-grants.mjs), and this only keeps the folder from growing.
	if (config.egress) {
		for (const [bin, blessed] of [["docker", localBlessed], ["podman", podmanBlessed]]) {
			if (!blessed) continue;
			try {
				const listed = await sweepNetworksOf(bin);
				if (listed === null) continue;
				const removed = sweepGrants({ dir: grantsDirOf(process.cwd(), bin), live: listed });
				if (removed.length > 0) log("endpoint_grants_swept", { venue: bin === "podman" ? PODMAN_BACKEND : DEFAULT_BACKEND, count: removed.length });
			} catch (err) {
				log("endpoint_grants_sweep_skipped", { reason: scrubCredentials(err?.message) });
			}
		}
	}

	// The persistent runtime queue: the stall guard tears schedulers down through it, AND the outbox
	// collector enqueues chained children onto it -- the same pi-jobs queue, so one handle serves both.
	// Non-failFast: a long-lived handle rides out a Valkey blip. Registered as an extraCloser so shutdown
	// drains it after the worker.
	// Install the settled close before ANY later boot refusal can reach these handles. Waiting until
	// the worker handoff left the backend registry's refusal racing BullMQ's initial INFO (#664).
	const runtimeQueue = settleCloseOf(makeRuntimeQueueFn(valkeyConn()));

	// THE HOST QUEUE (issue #57): work only this machine can do, because the folder lives here.
	//
	// Armed by the operator DECLARING a name, not by a peer appearing. Two reasons, and the first is
	// decisive: which queue a job is enqueued to is a routing decision made by whoever enqueues it, so it
	// cannot be allowed to flip underneath a running deployment when a second host happens to register --
	// a cron scheduler upserted on one queue and pruned from another is exactly the mutual teardown this
	// issue exists to stop. And a second BullMQ Worker is a second blocking connection, which a single-host
	// deployment should not pay for silently. Declaring a name IS the multi-host declaration; `doctor`
	// warns when peers exist and nobody has made it.
	const hostQueue = config.workerNameDeclared ? hostQueueName(config.workerName) : null;
	// The long-lived handle the cron watcher reloads through. Its own when a host queue is armed, so a
	// live triggers-file edit lands on the same queue the boot reconcile used; otherwise the shared
	// runtime queue, exactly as before. Registered as an extraCloser only when it is a NEW handle --
	// closing `runtimeQueue` twice would be closing another owner's connection.
	const cronQueue = hostQueue ? settleCloseOf(makeRuntimeQueueFn(valkeyConn(), { name: hostQueue })) : runtimeQueue;

	// Issue #645 (durable runs): the checkpoint collaborators, built once here and handed to the processor and the live
	// transcript opener. Only with a store (`config.checkpointsDir`, PI_CHECKPOINTS_DIR else <PI_SESSIONS_DIR>/.checkpoints):
	// without one an armed job is refused by the processor before it spends (`recover-store-unset`), so nothing below may
	// pretend to checkpoint into nowhere. The run checkpointer's module is loaded unconditionally, because its pointer read
	// is what the STALL listener needs on every host of a fleet, store or not: the host that notices a stall is any host.
	let runCheckpointModule = null;
	try {
		runCheckpointModule = await loadRunCheckpoint();
	} catch (err) {
		// Fail loudly: every armed job on this host then falls back to today's path, and the operator is told why at boot.
		log("run_checkpoint_unavailable", { reason: scrubCredentials(err?.message) });
	}
	const durableHost = config.workerName;
	// `snapshotTimeoutMs` 20 s, not the module's 60 s default: a LIVE checkpoint snapshots a PAUSED container, so this bound
	// is how long a paid job can sit frozen (its provider stream stalled, its tool timers running on the clock). A tree too
	// big to walk in 20 s is skipped (`timeout`) and the run goes on, with its exit checkpoint as the fallback; 60 s of
	// freeze per checkpoint would be long enough for a provider to drop the stream the agent is waiting on.
	const forkStore = config.sessionsDir ? createForkStore({ dir: join(config.sessionsDir, ".fork-sources"), now, hostName: durableHost, hostQueue }) : null;
	const workspaceCheckpointer = config.checkpointsDir ? makeWorkspaceCheckpointerFn({ storeDir: config.checkpointsDir, now, log, hostName: durableHost, limits: { snapshotTimeoutMs: 20_000 }, minFree: (total) => checkpointFloor(total, { low: config.diskLowPercent, critical: config.diskCriticalPercent, lowGb: config.diskLowGb, criticalGb: config.diskCriticalGb }) }) : null;
	const runCheckpointer =
		workspaceCheckpointer && typeof runCheckpointModule?.makeRunCheckpointer === "function"
			? runCheckpointModule.makeRunCheckpointer({ forkStore, checkpointer: workspaceCheckpointer, redis, hostName: durableHost, hostQueue, now, log })
			: null;
	// The per-run dollar ledger (run-budget-ledger.mjs): on every host, since a recovery settles the crashed attempt's hold
	// wherever it runs, and an unarmed job never calls it.
	const runBudgetLedger = makeRunBudgetLedgerFn({ redis, now, log });
	const readCheckpointPointer = async ({ runId }) => {
		if (typeof runCheckpointModule?.readCheckpointPointer !== "function") return null;
		try {
			return await runCheckpointModule.readCheckpointPointer({ redis, runId, timeoutMs: 2_000 });
		} catch (err) {
			log("checkpoint_pointer_read_failed", { code: typeof err?.code === "string" ? err.code : "error" });
			return null;
		}
	};
	// The queues a recovery can be routed to: the shared one, this host's own, or another host's (the crashed host's,
	// when THIS host noticed the stall). Another host's handle is opened on first use and joins the closers then; the
	// array is read at shutdown, not at handoff, which is what makes a late push sound (see `extraClosers` below).
	const otherHostQueues = new Map();
	// Issue #1126: a queue by its name, for the dated request's seams (a held job's liveness, its promotion by a wake, the
	// window owner at its date): the shared queue, this host's own, or another host's, opened as a recovery's is. Only a
	// name this project builds (`pi-jobs`, or `pi-jobs@<worker name>`): the name comes from a Valkey value, and anything
	// else reads as the shared queue rather than opening a queue nobody runs.
	const queueNamed = (name) => {
		if (typeof name !== "string" || name === QUEUE || !name.startsWith(`${QUEUE}@`) || !WORKER_NAME_RE.test(name.slice(QUEUE.length + 1))) return runtimeQueue;
		return recoveryQueues.host(name);
	};
	const recoveryQueues = {
		shared: () => runtimeQueue,
		host: (name) => {
			if (name === hostQueue) return cronQueue;
			let q = otherHostQueues.get(name);
			if (!q) {
				q = makeQueue(valkeyConn(), { name });
				otherHostQueues.set(name, q);
				extraClosers.push({ otherHost: name, close: () => closeQueueSettled(q) });
			}
			return q;
		},
	};
	// The shared queue and every host's, for a read that must see every job of an item wherever it waits or runs (a
	// follow-up's item-busy check, issue #1309 part 3; the working marker's, issue #1508; a roadmap's before it starts an item or
	// takes one away, issue #1363). Throws when the host queues could not be listed whole, so a short list is never "no job".
	const everyJobQueue = makeEveryJobQueue({ redis, queueOf: queueNamed });
	// Issue #1321: where a job this worker starts by itself goes (job-placement.mjs), and whether a queue it may go on is paused: the
	// shared queue's pause holds every such start, and a machine's own holds what is placed on it.
	const ownPlacement = makeOwnPlacement({ readFleet: () => readLiveHosts(redis, { now, prune: false }), now });
	const ownQueuePaused = makeOwnQueuePaused({ shared: runtimeQueue, queueNamed });
	const enqueueRecovery = makeRecoveryEnqueuerFn({ redis, queues: recoveryQueues, hostQueueName, now, log });
	// Issue #686 part 3, review round 1 (#714): on the openshell-bind venue a lost attempt's job dir is a sandbox's bind,
	// and that sandbox may still be writing it, so the salvage first has the venue end it and confirm it gone. Resolved at
	// call time: the bundle is built further down, and a salvage runs only once jobs are consumed.
	const salvageCheckpoint = makeSalvager({ jobsDir: config.jobsDir, hostName: durableHost, workspaceCheckpointer, runCheckpointer, log, settleJobDir: (name) => (openshellBindBackend ? openshellBindBackend.settleJobDir(name) : true) });
	// The boot sweep of orphaned `jobs/job-*` directories: a crashed worker's processor never cleaned up after its jobs.
	// Here, before `createWorker` starts consuming, so no job of THIS process owns any of them; the age bound (the job
	// timeout plus the abort grace's margin) covers another process on this host. A directory a checkpoint pointer of this
	// host still names is kept for its recovery's salvage, and when those pointers cannot be read the sweep is skipped
	// rather than run blind.
	// The pointer read is BOUNDED: a Valkey that does not answer must not hold the boot (every command of this client waits
	// for a connection rather than failing), and an unanswered read is the same skip as a failed one.
	try {
		const keep = workspaceCheckpointer ? await settleWithin(pointedJobDirs({ redis, hostName: durableHost }), 5_000, null) : new Set();
		if (keep === null) throw new Error("the checkpoint pointers were not read within 5 s");
		// Issue #888: a running job's counters stay unchanged at most its idle limit plus the backstop's grace before it is
		// stopped, so the bound is that or the wall clock, whichever is longer, plus the same margin as before.
		await sweepOrphanJobDirsFn({ jobsDir: config.jobsDir, olderThanMs: Math.max(JOB_TIMEOUT_MS, config.jobIdleMinutes * 60_000 + BACKSTOP_GRACE_MS) + 5 * 60 * 1000, now, keep, log });
	} catch (err) {
		log("job_dir_sweep_skipped", { reason: scrubCredentials(err?.message) });
	}
	log("durable_runs", { checkpointsDir: config.checkpointsDir ?? null, checkpointer: Boolean(runCheckpointer), pointerReads: typeof runCheckpointModule?.readCheckpointPointer === "function" });

	// REQ-LOCAL-JOB-VISIBILITY durable run history, all host-side. The raw `.log` sink is gated on
	// captureJobLogs (raw container output is user-authored data, opt-in per no-pii-in-logs); the id-only
	// `.json` record via recordRun is ALWAYS on, so every run leaves a stable, non-PII trace regardless.
	// logsDir wires only into these host-side factories and openJobLog into runContainer -- never into the
	// container env allowlist (no-broad-env-into-container).
	const openJobLog = makeLogSinkFn({ logsDir: config.logsDir, enabled: config.captureJobLogs, log });
	const writeRecord = makeRecordWriterFn({ logsDir: config.logsDir, log });
	// Issue #1136 (`INT-JOB-LIFECYCLE-FEED`): this worker's lines of the job lifecycle feed, `<logs>/lifecycle/<day>.jsonl`,
	// written under its own name. One writer for the process, handed to the processor through `deps` (admitted, deferred,
	// started, parked) and used here for every terminal record (`recordRun`). Off at PI_LIFECYCLE_FEED=0; never throws.
	const lifecycleFeed = makeLifecycleFeedFn({ logsDir: config.logsDir, writer: "worker", host: config.workerName, enabled: config.lifecycleFeed, now, log });
	// EXACTLY ONE `ended` LINE PER JOB (issue #1136). `recordRun` writes it for a record that ends the job and marks the
	// job here, by its id and its enqueue time (`timestamp`, so a reused id is another job); the completed and failed
	// listeners write it, for a job that ended for good, only when no record of this process did (a throw before any
	// record, a return that wrote none). An entry is read back within a few turns of its record, at the queue's move, so
	// past the bound the oldest goes: a record whose move was lost (a lost lock) leaves one behind, which the stall rule
	// below never reads.
	const endedHere = new Set();
	// Issue #1422: made beside the worker, below; the record writer above it reads it late.
	let diskKeeping = null;
	const endedKey = (job) => `${job?.id}\n${job?.timestamp}`;
	const markEnded = (job) => {
		endedHere.add(endedKey(job));
		if (endedHere.size > ENDED_HERE_MAX) endedHere.delete(endedHere.values().next().value);
	};
	const endUnrecorded = (job, { outcome, reason }) => {
		if (endedHere.delete(endedKey(job)) || !lifecycleFollows(job?.data)) return;
		lifecycleFeed.write("ended", { jobId: job?.id, outcome, reason, budgetReservedMicros: null, costMicros: null, settledMicros: null, ...lifecycleJobFields(job?.data) });
	};
	// REQ-RESUMABLE-SESSION. Wires into prepareWorkspace and the processor's completed branch only --
	// never into the container env allowlist, exactly as logsDir does not. The one difference from logsDir
	// is that a PER-JOB COPY of one key's transcript IS mounted; the store itself never is.
	const sessionStore = makeSessionStore({
		sessionsDir: config.sessionsDir,
		ttlDays: config.sessionsTtlDays,
		maxBytes: config.sessionMaxBytes,
		maxAgeDays: config.sessionMaxAgeDays,
		maxResumeChain: config.sessionMaxResumeChain,
		maxContextPct: config.sessionMaxContextPct,
		// The venue a transcript is stamped with and gated on (#277), resolved with the registry's own default.
		defaultBackend: config.defaultBackend,
		log,
	});
	// Boot sweep, beside the log reaper and for the same reason it is beside rather than inside it: these
	// files have a different retention policy and a different PII class. Until issue #292 the age check at
	// OPEN was carrying this alone, because a worker that never restarts never re-swept; the periodic sweep
	// now covers the DISK half and the open gate covers the INPUT half, which is the one that matters
	// (OQ-007, RESOLVED).
	try {
		await sessionStore.reapSessions();
	} catch (err) {
		log("session_reaper_skipped", { reason: scrubCredentials(err?.message) });
	}
	const disarmOnce = makeDisarmOnce({ triggersPath: onceTriggersFile, log });
	// Issue #1136: every resident's folder and exchange directory, read from the same file per job (`resident-folder`).
	const residentDirectoriesNow = makeResidentDirectories({ triggersPath: onceTriggersFile, log });
	// The stores no local job's folder may be or hold (issue #504 part B, #781): the envelope's file, the kept sandboxes
	// and the subscription store. One list, handed to the job path (`localPlacement`) and to the residents' folder check,
	// so a resident's read-write `/state` is held off every store a job's folder is. `mcpAuthStore` (issue #1264) is asked per
	// job: that folder is protected once a sign-in is kept, or mcp.json asks this host for one.
	const jobPlacementStores = { envelopeFile: config.envelopeFile ?? null, sandboxDir: config.sandboxDir, authStoreDir: subscriptions?.storeDir ?? null, mcpAuthStore: () => guardedMcpAuthStore(config), agentAuthStore: () => guardedAgentAuth(config, { chosen: () => agentsNamedIn(lastValidTriggers.last()?.document).length > 0 }), modelRelayFolder: () => heldRelayFolder(process.cwd(), { setting: config.modelRelay?.setting }), scriptRoots: config.scriptRoots ?? [] };
	// The fleet-visible copy of the run history (issue #57, Gap 3). Armed only on a deployment that declared
	// a worker name: an unnamed one is a single host, its own files ARE the whole history, and a mirror
	// would be bytes nothing reads. That is also why a single-host deployment's jobs issue no Valkey command
	// for the mirror (the work record below, issue #1309, writes on every deployment).
	// Issue #761: trimmed to this host's `PI_RUN_MIRROR_MAX_RUNS`; every writer trims the shared index to its own cap, so a
	// fleet's lowest wins, and each trim raises the horizon a reader sees the cut by.
	const runMirror = config.workerNameDeclared ? makeRunMirrorFn({ redis, retentionDays: config.logRetentionDays, indexMax: config.runMirrorMaxRuns, log }) : null;
	// Issue #1651: that a run ever ended here, which no expiry takes (runs-ever.mjs). On every deployment, one without a name too;
	// a start writes it for one that ran before this key. Never awaited: it costs a job and a start nothing.
	const runsEver = makeRunsEverFn({ redis, now, log });
	void runsEver.seed({ onDisk: ranHere, projects: (projects.current ?? []).map((p) => p.id) });
	// Issue #1309: every run on an issue or a pull request, listed on its item's work record (work-record.mjs). Armed on
	// every deployment, a single host's too: the record is what `status --target` and the run page read an item's runs
	// and spend from, and no file holds them together.
	// Issue #1357: an item's title is the one text a stranger chose that it keeps, in a key of its own, cleaned with this
	// host's own secrets and every token shape taken out (`publishRedactor`, the doctor results' rule).
	const workStore = makeWorkStore({ redis, now, redact: publishRedactor(secretValuesIn(env)) });
	// Issue #1358: the record of the item a job or a merge gate's subject is on, or null where it has none. A record that was not
	// read throws: what asks for it decides whether a run may start or a pull request may be merged. So does one a newer release
	// wrote, unless `older` says what is asked has an answer without it.
	const workRecordAt = async (item, { older = false } = {}) => {
		const got = await workStore.read(item);
		if (got.error !== undefined || (got.newer === true && !older)) throw Object.assign(new Error("the item's work record could not be read"), { code: got.error ?? "newer" });
		return got.record ?? null;
	};
	// The same for an item as a board names it, whose record may be under another name (an Azure work item's repository).
	const recordHere = (item) => readByNames(item, (projects.current ?? []).flatMap((p) => p?.members ?? []), (name) => workRecordAt(name, { older: true }));
	const itemRecordOf = async (job, { older = false } = {}) => {
		const item = workItemOf(job.kind, job.repo, job.target);
		return item === null ? null : workRecordAt(item, { older });
	};
	const ownOptionsOn = async (subject) => ownOptionsOf(await itemRecordOf(subject));
	// Issue #1309 part 3: what a run pushed is noted on its item's record as the run ends, before the look that judges it.
	// Built with the merge gate's reads below; a run that ends before that (none can) notes nothing.
	let followUps = null;
	let taskEnds = null;
	const noteWorkRun = makeWorkRecorder({ store: workStore, onRun: (ended) => followUps?.afterRun(ended), log, now });
	const noteWorkTitle = makeWorkTitleNote({ store: workStore, log });
	// Issue #1568: what people settled on an item, for its later runs and the reviews of its change.
	const settledAnswers = makeSettled({ store: workStore, projectOf: (scope) => projectOf(scope, projects.current), goalAnswers: makeGoalAnswers({ decisions: (project) => roadmapStore.decisions(project), log }), log });
	// Issue #1568: what a task is done by, for its runs and for the reviews of its change; the issue's own words scrubbed as a title is.
	// Issue #1697: the pictures a person added to a new task, for its runs and those of its pull request.
	const taskPictures = makeTaskPictures({ redis, aliasOf: workStore.aliasOf });
	// Issue #1895: what a person gave a task since, and its files: on this machine's disk, or over the channel from the one that keeps them.
	const given = makeGiven({ redis, now, aliasOf: workStore.aliasOf });
	const givenFiles = makeGivenFiles({ redis, given, storeDir: config.artifactsMaxFiles > 0 ? config.artifactsDir : null, host: config.workerName ?? null, marks: { low: config.diskLowPercent, lowGb: config.diskLowGb, critical: config.diskCriticalPercent, criticalGb: config.diskCriticalGb }, now, log, tend: () => given.tend(async (subject) => Number(await redis.pttl(workRecordKey(subject)))) });
	const finishLines = makeFinishLines({ store: workStore, redact: publishRedactor(secretValuesIn(env)), now, log });
	// Issue #644: the forge status comment's two calls, the `comment` adapter's shape below (forgeFor, the auth re-resolve,
	// a token minted per call) and its rule: they NEVER throw, since the comment decides nothing. `statusPost` answers
	// `{ id }` or null; `statusEdit` answers `{ ok: true }`, `{ stop }` for a 403, 404 or 429 (the comment is gone, the
	// token may not edit it, or the forge is rate limiting: editing on would only repeat the refusal) and `{ ok: false }`
	// for any other failure, which the commenter tries again on its next edit. Logs carry the job id and the status.
	const draftReplyMayPost = async job => {
		if (!consoleDraftOf(job?.console)) return true;
		try { return await checkDraftAnswerSource(job, { answerDraftStore, answerDraftRuntime }) === null; }
		catch { return false; }
	};
	const statusAuth = async (job) => {
		const forge = forgeFor(job);
		if (!forge?.host) return null;
		let auth = forge.auth ?? null;
		if (!auth) {
			try {
				auth = await ensureAuth(job.kind);
			} catch {
				auth = null;
			}
		}
		return auth ? { forge, auth } : null;
	};
	const statusPost = async (job, text) => {
		if (job?.answerDraft || job?.purpose === "answer-draft") return null;
		try {
			if (!await draftReplyMayPost(job)) return null;
			const ready = await statusAuth(job);
			if (!ready || typeof ready.forge.host.postStatusComment !== "function") return null;
			const token = await ready.auth.mintToken(job);
			const posted = await ready.forge.host.postStatusComment(job, job.target, text, token);
			return typeof posted?.id === "string" && posted.id !== "" ? { id: posted.id } : null;
		} catch (err) {
			log("status_comment_failed", { jobId: job?.id, op: "post", status: Number.isSafeInteger(err?.status) ? err.status : null });
			return null;
		}
	};
	const statusEdit = async (job, id, text) => {
		if (job?.answerDraft || job?.purpose === "answer-draft") return { stop: "answer-draft" };
		try {
			if (!await draftReplyMayPost(job)) return { stop: "answer-source-changed" };
			const ready = await statusAuth(job);
			if (!ready) return { ok: false }; // auth unreachable just now: the next edit asks again
			if (typeof ready.forge.host.editStatusComment !== "function") return { stop: "no-edit" };
			const token = await ready.auth.mintToken(job);
			await ready.forge.host.editStatusComment(job, job.target, id, text, token);
			return { ok: true };
		} catch (err) {
			if (err?.status === 403 || err?.status === 404 || err?.status === 429) return { stop: `http-${err.status}` };
			log("status_comment_failed", { jobId: job?.id, op: "edit", status: Number.isSafeInteger(err?.status) ? err.status : null });
			return { ok: false };
		}
	};
	// The commenter for one job, asked by the opener only when its trigger set `run.statusComment` and progress is on;
	// null for a job with no forge to post to (a local or cron job without a target) or a host that cannot edit, so such
	// a job runs with no comment rather than with a comment it could never update.
	// The commenters of the running jobs, by job id: the sink hands each its final snapshot when the container ends, and
	// `recordRun` below makes the final edit with the record's outcome (status-comment.mjs says why not the exit's).
	const statusComments = makeStatusCommentRegistry();
	const makeProgressCommenter = ({ job, jobId, commentId, onId, finalTimeoutMs }) => {
		const host = forgeFor(job)?.host;
		if (!host || typeof host.editStatusComment !== "function" || typeof host.postStatusComment !== "function" || !job?.target) {
			log("status_comment_skipped", { jobId: job?.id ?? null, reason: "no-forge-target" });
			return null;
		}
		// The comment must never trigger a job of its own: skipped, and said once for this job, when its text could hold
		// the phrase the job was started with. A job started otherwise carries no phrase (`matched.phrase` is the comment
		// route's), so a deployment whose comment trigger has a colliding phrase is caught only on its comment jobs.
		const phrase = job?.trigger?.matched?.phrase;
		if (statusTextMayMatch(phrase, jobId)) {
			log("status_comment_skipped", { jobId: job?.id ?? null, reason: "phrase-collision" });
			return null;
		}
		const commenter = makeStatusCommenterFn({ jobId, post: (text) => statusPost(job, text), edit: (id, text) => statusEdit(job, id, text), commentId, onId, log, ...(finalTimeoutMs ? { finalTimeoutMs } : {}) });
		return commenter ? statusComments.register(jobId, commenter) : null;
	};
	// Issue #643 (DES-LIVE-TRANSCRIPT-STREAM): every running job's transcript, redacted, to its own capped Valkey stream,
	// on every deployment unless PI_LIVE_TRANSCRIPTS=0. Not gated on a worker name, unlike the mirror above: the panel on
	// a single host reads the same stream. Handed to every venue's runContainer, which publish only beside a staged file,
	// or, on openshell (issue #686), from the exec's stderr records.
	//
	// Issue #644 (DES-RUN-PROGRESS): the same opener reads each job's progress off the same file unless PI_RUN_PROGRESS=0,
	// so it is built when either switch is on; with transcripts off it tails the file and writes no stream.
	//
	// Issue #645: the run checkpointer is the file's third reader (an armed job's quiet points schedule its checkpoints), so
	// with a checkpointer the opener is built even with both switches off; it then tails the file for the checkpoint alone
	// (no stream, no progress key). `checkpoint` is called per attempt with the open() arguments the attempt supplies.
	//
	// Issue #646: a steer-armed job's delivery acks are read off the same file (steer-ack.mjs, the fourth reader), so with a
	// Valkey client the opener is built even with every other reader off (`steer: true`); a job that is not armed hands no
	// ack consumer and is tailed exactly as before (or not at all).
	const steerWired = Boolean(redis);
	const messagesTtlMs = mirrorWindowMs(config.logRetentionDays);
	const openLiveTranscript =
		config.liveTranscripts || config.runProgress || runCheckpointer || steerWired
			? makeLiveTranscriptOpenerFn({ redis, log, transcripts: config.liveTranscripts, progress: config.runProgress, roadmapEdits: Boolean(redis), makeCommenter: makeProgressCommenter, toolLogTtlMs: mirrorWindowMs(config.logRetentionDays), ...(runCheckpointer ? { checkpoint: (args) => runCheckpointer.open(args) } : {}), ...(steerWired ? { steer: true } : {}) })
			: null;
	// Issue #646 (DES-STEER-VIA-READONLY-INBOX-MOUNT): the inbox relay's opener, handed to every venue's runContainer, which
	// opens one per steer-ARMED attempt (on openshell, issue #686, one writing frames on the exec's stdin). Bound here to the worker's client and to the host name the run checkpointer
	// writes (`durableHost`), the one this host is known by in the fleet: the open key names it.
	let councilOverruled = null;
	let councilRunEnded = null;
	// Issue #1603 (INT-RUN-SPENT-KEY): what a run at work has spent so far, off its runner's signed lines, for its page.
	const openRunSpent = redis ? (args) => makeRunSpent({ redis, now, log, ...args }) : null;
	const openInboxRelay = steerWired ? (args) => makeInboxRelayFn({ redis, host: durableHost, now, log, ...args,
		onDelivered: async ({ runId, id, at }) => {
			const intent = await touchOutbox.begin({ runId, cause: "steer", at, nonce: id });
			const result = await touchOutbox.applied(intent);
			if (!result.ok) log("touch_record_pending", { reason: result.error });
			// Issue #1241: a person who steers a run its project's council settled overrules that council.
			await councilOverruled?.({ runId, ended: "steered" });
		},
	}) : null;
	// Issue #644: the final edit for an attempt that registered no commenter, so nothing else would edit the comment again.
	// That is an attempt refused before its container (a cost cap, a policy gate) after an earlier attempt posted the
	// comment and left it saying "attempt ended, retrying": with no edit here it said so for good. The comment's id is
	// the one the earlier attempt's final write put in the progress key; an attempt 1 refused before its container
	// finds none (nothing was posted) and edits nothing. One edit, from the record's outcome and the key's last snapshot
	// (the earlier attempt's counters, the last the run reached), bounded and never throwing; skipped, as the commenter
	// is, when the text could hold the job's own phrase.
	const settleUnregisteredStatus = async (job, outcome) => {
		try {
			const data = job?.data ?? {};
			// Issue #645: the progress key and the comment are the RUN's, so a recovery (`.rN`) finds the comment its run posted.
			const runId = runIdOf(job);
			if (statusTextMayMatch(data.trigger?.matched?.phrase, runId)) return;
			const key = await readProgressKeyFn({ redis, jobId: runId });
			if (!key?.commentId) return;
			const text = renderStatusText({ jobId: runId, snapshot: key.snapshot, outcome });
			const done = await settleWithin(statusEdit(data, key.commentId, text), STATUS_UNREGISTERED_EDIT_MS, null);
			if (done === null) log("status_comment_final_timeout", { jobId: job.id });
		} catch {
			// The comment decides nothing: a failure here costs a stale comment, never the record path.
		}
	};
	// Issue #834: the merge gate and its review, made once the shared queue is (below); a run that ends before then queues no gate.
	let mergeGate = null;
	let mergeReview = null;
	// Issue #1308: what became of a forge run's work, made with the forges' reads below.
	let outcomes = null;
	// Issue #1268: what learning automations started, built with the workflows below; a run's end is told to it.
	let dispatcherStarts = null;
	let taskDrafts = null;
	let fixDrafts = null;
	let folderTasks = null;
	// What holds a folder while a job or an Apply writes in it, over this host's workers (issue #1358).
	const folderSlots = makeInFlight();
	// Issue #834: the merge identity's auth, made at the first merge-mode look that needs it.
	let mergeAuth = null;
	// Issue #1254: the roadmap's cadence (`roadmap-cadence.mjs`), built with the roadmap store below; a run record that
	// ends a project's run failed or parked makes its roadmap due 15 minutes later.
	let roadmapCadence = null;
	// Issue #1254, drive's shadow: a person's start with a project's drive trigger, compared with what drive would have
	// started just before it (roadmap-drive.mjs), built with the roadmap store below.
	let noteDriveStart = null;
	// Issue #1316: the same for a person's start on a health target's issue (health-repair.mjs), built beside it.
	let healthRepair = null;
	const recordRun = ({ job, result, error, startedAt, endedAt, project, size = null, capacity = null, earlier = null, maxTurns = null, limits = null, startedNow = null, agent = null, pausedMs = 0, planUsed = null }) => {
		// The project (issue #499) was resolved at the pickup gate and rides here as `project` (an id or null), so a live
		// edit of projects.json mid-run cannot make the record disagree with what the job was counted against. A record
		// path that ends BEFORE the pickup gate (the wait gate's refusals) passes none, and resolves from the live ref
		// with the same function.
		const projectId = project !== undefined ? project : projectOf(job?.data ?? {}, projects.current);
		// The `host` is stamped HERE rather than inside the processor, which is what keeps every one of its
		// four `recordRun` call sites byte-unchanged and `buildRecord` a pure function of its arguments.
		// The default venue rides the same way and for the same reason (#277): it is the value the registry
		// below is built with, so the record resolves a job's venue exactly as dispatch does.
		const record = buildRecord({ job, result, error, startedAt, endedAt, host: config.workerName, defaultBackend: config.defaultBackend, project: projectId, size, capacity, earlier, maxTurns, limits, touchTracking: true, startedNow, agent, pausedMs });
		writeRecord(record);
		planUse?.ran(record);
		// Issue #1311: a machine that counts beside the meter moves on to `enforce` by itself once the two have agreed for long enough.
		try {
			if (record.relay && noteRelayAgreement(modelRelayHost.cwd, { agrees: relayAgrees(record.relay), relay: record.relay, wanted: RELAY_AGREEING_RUNS, at: record.endedAt ?? new Date(now()).toISOString() })) log("model_relay_agrees", { runs: RELAY_AGREEING_RUNS, enforces: config.modelRelay.setting === "auto" });
		} catch (error) {
			log("model_relay_agreement_unwritten", { code: error?.code ?? null });
		}
		// Issue #1422: Docker is asked as an infrastructure failure happens, since the queue's word of it may come much later.
		if (!result && error && error.hostWait === undefined) void diskKeeping?.outage.note(job, error).catch(() => {});
		afterRecord({ job, record, result, error, endedAt, projectId, pausedMs, planUsed });
	};
	// What a record sets off beside itself: at once, and once more for a job that waited for its machine and does not run again.
	const afterRecord = ({ job, record, result, error, endedAt, projectId, pausedMs = 0, planUsed = null }) => {
		// Issue #1580: a fault stopped it, and it goes back in line.
		const back = Boolean(result?.faultWait ?? error?.faultWait);
		// Issue #1241: and so does a person who cancels one while it runs.
		// One that closed the issue while the run waited, or while it worked, was done with it.
		const end = councilEndOf(record, job?.data);
		if (end?.ended) void councilOverruled?.({ runId: runIdOf(job), ended: end.ended });
		else if (end) void councilRunEnded?.({ runId: runIdOf(job), startedAt: end.startedAt });
		// Issue #644: the status comment's last edit, from the record's classification. An infrastructure failure the queue
		// will retry says the attempt ended and is being retried, not "finished": BullMQ retries an error that is not
		// unrecoverable while attempts are left, and this record is written while the attempt still counts as running
		// (`attemptsMade` is the attempts finished before it). Never throws, never awaited; a job with no commenter is a
		// no-op.
		try {
			const attempts = Number.isSafeInteger(job?.opts?.attempts) ? job.opts.attempts : 1;
			// Issue #645: an attempt whose run continues as a recovery (`recovery-enqueued`) is retrying too, not failed: the
			// recovery picks the same comment up (it is the run's) and ends it with its own outcome.
			const retrying = back || (!result && error instanceof InfraRetry && (record.attempt < attempts || Boolean(error.hostWait))) || record.reason === "recovery-enqueued";
			const outcome = retrying ? STATUS_RETRYING : record.outcome;
			// Issue #1136: a record that ends the job writes its `ended` line, never one the queue retries or a recovery
			// continues (that run's last record writes it). The dollar hold it reserved, its metered cost in micro-dollars
			// rounded up as the dollar windows settle it (`meteredMicros`), and what the windows were charged at its settle
			// (`dollars.settledMicros`, which a floor can make more than the metered cost), each null when the record has none.
			if (!retrying) {
				if (projectId && noteDriveStart && isForgeKind(job?.data?.kind)) void noteDriveStart(job, projectId);
				if (projectId && healthRepair && isForgeKind(job?.data?.kind)) void healthRepair.noteStart(job, projectId);
				// A roadmap job's own end is never an event of its roadmap: it would make every update the cause of the next. Nor is
				// a council's (issue #1240): the run that asked already ended parked, which is the event. A draft of a task (issue
				// #1358) is a person's text being written, and nothing happened to the project.
				if (projectId && roadmapCadence && job?.data?.roadmap === undefined && !isDraftJob(job?.data) && job?.data?.council === undefined && (record.outcome === "failed" || RUNNER_COMPLETED_REASONS.has(record.reason))) void roadmapCadence.noteEvent(projectId, record.outcome === "failed" ? "run-failed" : "run-parked");
				lifecycleFeed.write("ended", { jobId: record.jobId, outcome: record.outcome, reason: record.reason, budgetReservedMicros: record.dollars?.reservedMicros ?? null, costMicros: meteredMicros(record.tokens?.cost), settledMicros: record.planCredit ? 0 : record.dollars?.settledMicros ?? null, ...lifecycleJobFields(job?.data) });
				markEnded(job);
			}
			// The commenters are registered by the RUN id (the opener is handed it), so a `.rN` record settles its run's.
			const runId = runIdOf(job);
			if (statusComments.has(runId)) void statusComments.settle(runId, outcome);
			else if (job?.data?.statusComment === true) void settleUnregisteredStatus(job, outcome);
			// Issue #920, part 3: what a forge job kept in /artifacts, said once on its issue or pull request when its outcome
			// is FINAL (never for an attempt the queue retries, whose files the next attempt replaces), by the harness and
			// never the model (artifacts-comment.mjs). After the record, from the store's manifest; not awaited, and the
			// adapter never throws. A local job has no forge item; its run page says it.
			if (!retrying && record.artifacts && isForgeKind(job?.data?.kind)) {
				const text = artifactsComment({ jobId: record.jobId, counts: record.artifacts, storeDir: config.artifactsDir, consoleUrl: config.consolePublicUrl, host: config.workerName, phrase: job.data.trigger?.matched?.phrase ?? null, onSkip: (reason) => log("artifacts_comment_skipped", { jobId: record.jobId, reason }) });
				if (text !== null) void comment(job.data, text);
			}
		} catch {}
		// STRICTLY AFTER the file, and deliberately not awaited. After, because a crash between the two must
		// leave a record with no fleet row rather than a fleet row with no record -- the mirror is a VIEW,
		// and a view that can outlive its source is a second source of truth. Not awaited, because this is
		// the job's own completion path: a slow Valkey may cost a row in a panel and must never hold up a
		// job that has already finished and already been written to disk. `mirror` never rejects.
		void runMirror?.mirror(record, sanitizeJobId(record.jobId));
		// Issue #1651: and that a run ended here at all. Never rejects.
		void runsEver.note(record);
		// Issue #1603: how long each step of its skill took, for the next run of it. Not awaited, and it never rejects.
		void keepStepTimes({ redis, job: job.data, record, log });
		// Issue #1309: the run on its item's work record, after the file and not awaited, as the mirror is. Every record
		// adds its attempt's spend (a recovered attempt's tokens were paid too); only a final one ends the run, and the
		// final rule is the inbox's own (`isFinalOutcome`), which also leaves out a recovery the run continues elsewhere.
		void noteWorkRun({ job, record, final: isFinalOutcome({ job, result, error }), runId: runIdOf(job), project: projectId, pausedMs, planUsed });
		// Issue #1358: and on the task pi-dispatch keeps itself, which says that its run is over and how.
		void folderTasks?.ended({ job, record, final: isFinalOutcome({ job, result, error }) });
		// Issue #834: a completed run of a trigger that holds a merge grant queues its gate, once its outcome is final (never
		// for an attempt the queue retries or a recovery continues). Not awaited; `afterRun` never rejects.
		const attemptsAllowed = Number.isSafeInteger(job?.opts?.attempts) ? job.opts.attempts : 1;
		const retried = back || (!result && error instanceof InfraRetry && record.attempt < attemptsAllowed) || record.reason === "recovery-enqueued";
		const gate = !retried && record.outcome === "completed" ? mergeGate?.afterRun({ job, record }) : null;
		// Issue #1308: every run whose outcome is final, however it ended, has its work followed. After the record, which stays
		// as it was written, and beside the gate, whose pinned tip it copies. Not awaited; `afterRun` never rejects.
		if (isFinalOutcome({ job, result, error })) void outcomes?.afterRun({ job, record, gate });
		// Issue #1268: a run a learning automation started, whose workflow holds an investigation's cap until it ends.
		const learned = startOfRun(job.data);
		if (learned !== null && isFinalOutcome({ job, result, error })) void dispatcherStarts?.ended(learned, startEndOf(record)).catch(() => log("dispatcher_start_unsettled", {}));
		// Strictly AFTER the durable record: "fired" means "produced a run record", and the crash
		// direction this ordering buys is the chosen one -- an armed one-shot with a record, never a
		// disarm before writeRecord RETURNED. Returned, not succeeded: the record writer swallows fs
		// errors by contract (run_record_failed), so a full disk still spends the one-shot -- the
		// alternative, skipping the disarm on a failed record write, would re-fire it unbounded. Fire-and-forget: the hook never rejects, and the record path must not
		// wait on a lock retry. An uncontended disarm completes synchronously inside this call; the
		// one loss window is a drain's process.exit landing mid-lock-retry sleep, which loses only
		// the disarm -- the same chosen direction, met at shutdown instead of a crash.
		void disarmOnce({ job, endedAt, result, error });
	};
	// Issue #1422: a job whose last record says that it waits for its machine, and that does not run again: its record says how
	// it ended, and all that its end does is done now. Nothing for a job whose record says no such thing.
	const endWaited = async (job, why = null) => {
		const keep = (record) => recordOfThisJob(record, { jobId: job.id, attempt: job.attemptsMade, since: job.timestamp });
		const own = await previousRecord(job.id, { keep }).catch(() => null);
		if (!own || !recordReadable(own) || own.hostWait === undefined) return;
		const { hostWait, ...kept } = own;
		const cancelled = why === "operator-cancel" ? { outcome: "policy", reason: why } : null;
		const record = { ...kept, ...cancelled };
		writeRecord(record);
		planUse?.ran(record);
		afterRecord({ job, record, result: cancelled ?? undefined, error: cancelled ? undefined : Object.assign(new Error(hostWait), { reason: record.reason }), endedAt: record.endedAt, projectId: record.project ?? null });
	};
	// The record read back, for a job the queue lost the lock of after it finished (DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK,
	// CONST-RETRY-INFRA-ONLY): this host's own file first, then the fleet's copy where a mirror is armed, because the
	// host that meets the stalled job need not be the one that ran it. A single host has no mirror and needs none.
	const readRecord = makeReadRecord({ logsDir: config.logsDir });
	const settledRecord = makeSettledRecord({
		readRecord,
		readMirrored: runMirror ? (jobId) => readMirroredRecordFn(redis, sanitizeJobId(jobId)) : null,
	});
	// Issue #645: a run's record by job id, this host's file then the fleet's copy where a mirror is armed, for the
	// processor's recovery gate (a recovery whose base run already settled is superseded, not run). A recovery may land on
	// a host that never ran its base attempt, so a local-only read would miss exactly the fleet case. Never rejects;
	// unreadable or unreachable is null.
	// `keep`, when given, is the rule the caller's record must pass (the processor's: this run's settled record, issue
	// #811), applied to EACH side: this host's file answers only when it passes, and the fleet's copy is asked otherwise.
	// Without it a stale record an older job left in this host's file under a reused id would be the answer, and the
	// settled record in the mirror would never be looked at. Without `keep`, any record this host holds answers, as before.
	const readRunRecord = async (jobId, { keep = null } = {}) => {
		const kept = (record) => (record && record !== UNREADABLE_RECORD && (typeof keep !== "function" || keep(record)) ? record : null);
		const local = kept(readRecord(jobId));
		if (local) return local;
		if (!runMirror) return null;
		const mirrored = await readMirroredRecordFn(redis, sanitizeJobId(jobId)).catch(() => null);
		return kept(mirrored);
	};
	// The record a retry (or a pickup after a stall) is about to replace (issue #599), read BOTH ways: this host's file and
	// the fleet's copy where a mirror is armed. Both, because each host keeps its own file: a job that ran on A, then B,
	// then A again finds A's stale first attempt locally while B's second is in the mirror. `newerRecord` keeps the higher
	// attempt (a tie: the later end). Its slot interval rides the new record as `earlier`. The failed listener's lost-lock
	// check reads a job's own failed record through it too, for the same reason (issue #761). Never rejects: unreadable
	// or unreachable is no record from that side.
	// `keep`, when given, is the rule a caller's record must pass (`recordOfThisJob` for one attempt, pure and never
	// throwing), applied to EACH side before the higher attempt is chosen. Applied after, it would judge only the side
	// chosen: ids are reused, so a stale record an older job left at a higher attempt would win on attempt and then fail
	// the rule, and this attempt's own record on the other side would never be looked at.
	const previousRecord = async (jobId, { keep = null } = {}) => {
		const kept = (record) => (record === null || typeof keep !== "function" || keep(record) ? record : null);
		const read = readRecord(jobId);
		const local = kept(read === UNREADABLE_RECORD ? null : read);
		if (!runMirror) return local;
		const mirrored = await readMirroredRecordFn(redis, sanitizeJobId(jobId)).catch(() => null);
		return newerRecord(local, kept(mirrored === UNREADABLE_RECORD ? null : mirrored));
	};

	// INT-CONFIG-OVERLAY-CONTRACT: the worker reads the runtime-settings overlay at EACH job start, so this
	// closure -- not a value frozen at boot -- is what the processor calls per job. It resolves the fourteen
	// effective settings from the overlay over env; an invalid overlay returns `{ invalid }` (logged loudly,
	// key-name-only per no-pii-in-logs) so the processor RETURNS a settings-overlay-invalid refusal instead
	// of the run.
	const settingsFile = config.settingsFile;
	const getSettings = () => {
		// `resolveSettings` merges overlay over env and then checks the cross-key dollar rule on the MERGED values
		// (issue #501), so an overlay window with an env per-job cap is valid. `secretProfiles` rides alongside the
		// effective keys; that function says why.
		const res = resolveSettings(config, readOverlay(settingsFile, { log }));
		// Issue #761: a file written by a newer pi-dispatch keeps `newer: true`, so the processor DEFERS the job
		// (`newer-release`) instead of refusing it as settings-overlay-invalid. Its own line: it is no broken file.
		if (res.invalid && res.newer === true) {
			log("settings_overlay_newer", { reason: res.invalid, settingsFile });
			return { invalid: res.invalid, newer: true };
		}
		if (res.invalid) {
			log("settings_overlay_invalid", { reason: res.invalid, settingsFile });
			return { invalid: res.invalid };
		}
		return res;
	};

	// Resolve the Worker constructor's slot count once from the overlay: a present overlay may raise or lower
	// boot concurrency. An invalid overlay must NOT dead-end the worker -- fall back to the env/default and let
	// the per-job path enforce the refusal (getSettings already logged the invalid reason).
	const bootSettings = getSettings();
	const bootConcurrency = bootSettings.invalid ? config.concurrency : bootSettings.concurrency;
	// PR #549's review: the merged per-job cap, for the scoped-limits dollar-row warning at boot and at each reload.
	// An invalid overlay falls back to the env value, the same fallback as the slot count above.
	const deploymentMaxCostUsd = () => {
		const s = getSettings();
		return s.invalid ? config.maxCostUsd : s.maxCostUsd;
	};
	warnDollarRowsWithoutCap(scopedLimits.current, bootSettings.invalid ? config.maxCostUsd : bootSettings.maxCostUsd, log);

	// INT-OUTBOX-CONTRACT chain collector: the host-side reader of a completed local parent's /outbox. It
	// enqueues chained children onto the CRON queue via enqueueLocalJob -- this host's own when one is
	// armed, since a chained child continues the working tree this machine just used. Never throws, so a chain fault cannot flip a completed parent
	// (CONST-RETRY-INFRA-ONLY). The processor calls it as the sole COMPLETED-path chain step.
	// Onto the HOST queue when one is armed. A chained child is same-folder and local-parent-only
	// (`OQ-009`), so the working tree it needs is the one this machine just used: routing it anywhere
	// else would enqueue a job only this host can run onto a queue every host drains.
	const collectChain = makeCollectChain({ queue: cronQueue, config, log });
	const watchStore = makeWatchStore(redis, { now });
	const watchIssueAdapter = makeWatchIssueAdapter({ getContext: async target => {
		const auth = forges[target.kind]?.auth ?? await ensureAuth(target.kind);
		if (!auth) throw configError("watch: configure the target forge credentials");
		const token = await auth.mintToken({ kind: target.kind, repo: target.repo, permissions: { issues: "write", metadata: "read" } });
		return { apiUrl: target.kind === "github" ? "https://api.github.com" : config[target.kind]?.apiUrl, token };
	} });
	// Issue #1316: what the workers keep of each health target, which the publisher closes a target's issue on.
	const healthStore = makeHealthStore(redis);
	const watchPublisher = makeWatchIssuePublisher({ redis, adapter: watchIssueAdapter, now,
		health: makeHealthIssues({ triggersPath: onceTriggersFile, store: healthStore, now }),
		...makeWatchClosePolicy({ triggersPath: onceTriggersFile }),
		reportClose: async (outcome, mapping) => { if (mapping?.ruleId) await watchStore.recordIssueOutcome(mapping.ruleId, outcome); },
	});
	// Issue #1097: the dispatchers in shadow mode. The watch runtime hands each event a rule admits to the dispatchers that
	// name the rule; their decisions go on the shared queue (an empty workspace runs on any host), and the boot settles any
	// event left open with no job in the queue (dispatcher-runtime.mjs `reconcile`).
	const dispatcherStore = makeDispatcherStore(redis, { now });
	// Issue #834: the merge gate in shadow mode. Its reads mint a read-only token for the run's repository: Checks and
	// Commit statuses read as well where the App grants them, else without, and the gate records the checks unreadable.
	const mergeGateStore = makeMergeGateStore({ redis });
	// Issue #1231: an Azure repository, `project/repository`, as its tokenless clone URL.
	const azureRepoUrl = (repo) => { const [project, repository] = String(repo).split("/"); return azureRemoteUrl(config.azure?.orgUrl, { repo, azure: { project, repository } }); };
	// A read of one repository by this host and no job: the token, narrowed to reading that one repository where the forge has
	// a narrower one than its jobs' own, and the tokenless clone URL of its forge (issues #834, #1231, #1355 and #1240).
	const readTokenFor = async (repo, kind, what) => {
		const auth = await ensureAuth(kind);
		if (!auth) throw new ForgeRetry(`${kind} auth is unavailable for ${what}`, { reason: "container-never-started" });
		return kind === "github" ? auth.mintToken({ kind, repo, permissions: { contents: "read", metadata: "read" } }) : auth.mintToken({ kind, repo });
	};
	const cloneUrlFor = (repo, kind) => (kind === "forgejo" ? forgejoRemoteUrl(config.forgejo?.apiUrl, repo) : kind === "gitlab" ? gitlabRemoteUrl(config.gitlab?.apiUrl, repo) : kind === "azure" ? azureRepoUrl(repo) : `https://github.com/${repo}.git`);
	// Issue #834: a grant's review by a second agent. Its fetch mints a token read only for the run's one repository, on
	// the host: the review's container gets none.
	// Issue #1568: a review that judged by the task's finish line notes what it made of each line, and what it found beside them
	// becomes issues, opened with the identity that opens a person's new tasks (`makeItemNow`, asked for when one is there).
	let askReviewTodo = async () => false;
	// Issue #1581: whether main works after a merge, built below with what opens its fix. Until then a look of the merge gate is tried again.
	let mainChecks = null;
	// Issue #1319: the parts of a change that spans repositories, held together by the merge gate. Built with the reads below.
	let workSets = null;
	const setsReady = () => { if (workSets === null) throw new InfraRetry("the sets are not ready"); return workSets; };
	const mainReady = () => { if (mainChecks === null) throw new InfraRetry("the look at main is not ready"); return mainChecks; };
	const foundIssues = makeFoundIssues({
		store: workStore, makeItem: (member, fields) => makeItemNow(member, fields), now, log,
		// Issue #1835: what is there already gets no second issue. Asked for when one is found, as the maker is.
		look: (member, words) => lookFirst(member, words), addComment: (...args) => commentItemNow(...args), cameBack: { note: (...args) => cameBack.note(...args) },
		starts: makeWordsStart(() => parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).triggers),
	});
	const reviewNote = makeWorkReviewNote({ store: workStore, log });
	// Issue #1573: the tests of a task that only a person can do, which the review writes, their report closes and the merge gate waits for.
	const personTests = makePersonTests({ store: workStore, itemOf: reviewedItemOf, askedBy: questionAskerOf, log });
	mergeReview = makeMergeReview({
		triggersPath: onceTriggersFile,
		store: mergeGateStore,
		// Issue #1228: the boot switch of this worker, or the stop every worker reads; a read that fails throws, and each reader fails closed.
		stopped: async () => config.mergeGate === false || (await mergeGateStore.stopOf()) !== null,
		enqueueStep: (step, subject) => enqueueMergeGateJob(runtimeQueue, step, subject, { jobId: mergeGateJobId(subject.runId, step) }),
		// Issue #1231: the subject's forge. Forgejo has no narrower token than the jobs' own, which stays on the host.
		mint: (repo, kind = "github") => readTokenFor(repo, kind, "the merge review"),
		remoteUrlFor: (repo, kind = "github") => cloneUrlFor(repo, kind),
		ownOptions: ownOptionsOn,
		// Issue #1568: what people settled on the item whose change it reviews.
		settledOn: (item, scope) => settledAnswers.forReview(item, scope),
		// And what its task is done by, and what follows from it once the verdict is kept.
		// After a task's last round, that is what the round was sent for: no digest, so its marks stay the review's before it.
		finishOn: async (item, head) => {
			const left = await taskEnds.linesForReview(item, head).catch(() => null);
			return left === null ? finishLines.forReview(item) : { lines: left, digest: null, found: [] };
		},
		reviewedBefore: makeReviewedBefore({ store: workStore }),
		onJudged: (seen) => foundIssues.after(seen),
		// Issue #1573: a test only a person can do, asked as a To do on the task once nothing goes back to pi.
		onYours: (seen) => askReviewTodo(seen),
		personTests,
		// Issue #1310: the verdict and what the reviewer found, on the item's work record, its lines scrubbed of this host's secrets.
		onReview: reviewNote,
		redact: publishRedactor(secretValuesIn(env)),
		now, log,
	});
	// Issue #1358: pi's draft of a task, from a person's kept words and their repository's newest commit. The fetch's token reads
	// that one repository, on this host; the job's container gets none.
	const draftedTasks = makeTaskDraftRuntime({ readTriggers: () => ({ text: readFileSync(onceTriggersFile, "utf8"), path: onceTriggersFile }),
		drafts: makeTaskDrafts({ redis }), host: config.workerName ?? "worker", capMicros: config.taskDraftCapMicros, picturesCapMicros: config.taskDraftPicturesCapMicros, pictures: taskPictures, log,
		projects: () => projects.current,
		mint: (repo, kind) => readTokenFor(repo, kind, "a task's draft"),
		remoteUrlFor: cloneUrlFor,
		// And of a folder's last commit, on the host that has the folder.
		folderOf: makeDraftFolder({ projects: () => projects.current, roots: config.dispatchRunRoots, perHour: config.dispatchRunPerHour }),
		scratchRoot: join(config.artifactsDir, FOLDER_CHANGES_STORE),
		redact: publishRedactor(secretValuesIn(env)),
	});
	// Issue #1668: and what pi proposes as a project's parts, the same job about another subject. The two requests to a forge read alone.
	const draftedParts = makePartsDraftRuntime({
		drafts: makePartsDrafts({ redis }), host: config.workerName ?? "worker", capMicros: config.taskDraftCapMicros, log,
		projects: () => projects.current,
		mint: (repo, kind) => readTokenFor(repo, kind, "a project's parts"),
		remoteUrlFor: cloneUrlFor,
		requestFor: async (kind, repo) => {
			if (!Object.hasOwn(gateForges, kind)) throw new Error("no credential for this forge");
			return (await gateForges[kind].reads(repo)).request;
		},
		redact: publishRedactor(secretValuesIn(env)),
	});
	// Issue #1674: and what pi would change about the goals, from the goals and the titles of the open tasks, all of it kept in Valkey: it asks no forge.
	const goalsRound = {
		drafts: makeGoalsDrafts({ redis }), pi: makeGoalsPi({ redis, now }), read: () => readGoalsNow(), capMicros: config.goalsLookCapMicros, log, now,
		titlesOf: async (refs) => {
			const got = await workStore.titlesOf(refs);
			if (got.error !== undefined) throw Object.assign(new Error("the titles could not be read"), { code: got.error });
			return new Map(Object.entries(got.titles));
		},
	};
	const auditedGoals = makeGoalStore({ redis, now, audit: makeRoadmapAudit({ logsDir: config.logsDir }) });
	const lookedGoals = makeGoalsDraftRuntime({ ...goalsRound, store: auditedGoals, host: config.workerName ?? "worker", redact: publishRedactor(secretValuesIn(env)) });
	// Issue #1707: and the tasks of a goal, from the goal's words and what its project's repositories hold.
	const draftedPlans = makePlanDraftRuntime({
		drafts: makePlanDrafts({ redis }), host: config.workerName ?? "worker", capMicros: config.taskDraftCapMicros, log, now,
		projects: () => projects.current,
		mint: (repo, kind) => readTokenFor(repo, kind, "a goal's tasks"),
		remoteUrlFor: cloneUrlFor,
		redact: publishRedactor(secretValuesIn(env)),
	});
	// Issue #1743: and a To do's steps, from the files they name and the text of its issue. The question store is made further down.
	const draftedSteps = makeStepsDraftRuntime({
		drafts: makeStepsDrafts({ redis }), host: config.workerName ?? "worker", capMicros: config.stepsDraftCapMicros, log,
		questions: { read: (id) => questionStore.read(id), restep: (given) => questionStore.restep(given) },
		projects: () => projects.current,
		mint: (repo, kind) => readTokenFor(repo, kind, "a request's steps"),
		remoteUrlFor: cloneUrlFor,
		requestFor: async (kind, repo) => {
			if (!Object.hasOwn(gateForges, kind)) throw new Error("no credential for this forge");
			return (await gateForges[kind].reads(repo)).request;
		},
		sourcesOf: async ({ kind, repo, commit, commands }) => readRepositoryCommands({ remoteUrl: cloneUrlFor(repo, kind), token: await readTokenFor(repo, kind, "a command's source"), commit, commands, env, log }),
		redact: publishRedactor(secretValuesIn(env)),
	});
	taskDrafts = draftsBySubject({ tasks: draftedTasks, parts: draftedParts, goals: lookedGoals, plans: draftedPlans, steps: draftedSteps });
	// Issue #1314: a drafted fix, from a question group's kept questions. No token is made for it, on this host or in its container.
	fixDrafts = makeFixDraftRuntime({ readTriggers: () => ({ text: readFileSync(onceTriggersFile, "utf8"), path: onceTriggersFile }),
		drafts: makeFixDrafts({ redis }), groups: questionGroupStore, host: config.workerName ?? "worker", log,
		projects: () => projects.current,
		keptDir: (jobId) => {
			const kept = readManifest({ sandboxDir: config.sandboxDir, jobId });
			return kept && kept.jobId === jobId && !sandboxManifestNewer(kept) ? kept.dir : null;
		},
		redact: publishRedactor(secretValuesIn(env)),
	});
	// Issue #1231: one adapter per forge (merge-gate-forges.mjs). GitHub's: its reads, the jobs' App's identity, the merge
	// identity's access, and the one merging file. Named here so the work look (issue #1309) reads with the same
	// credentials, handed only the reads and the identity.
	const folderChangesDir = join(config.artifactsDir, FOLDER_CHANGES_STORE);
	const folderTaskStore = makeFolderTasks({ redis });
	// Issue #1358: the runs of tasks with no forge, each on a copy of its folder (folder-task-runtime.mjs), and the Apply of what they changed.
	folderTasks = makeFolderTaskRuntime({ tasks: folderTaskStore, changesDir: folderChangesDir, host: config.workerName ?? "worker", redact: publishRedactor(secretValuesIn(env)), log });
	const folderApply = makeFolderApply({
		tasks: folderTaskStore, changesDir: folderChangesDir, host: config.workerName ?? "worker", umask, now, log,
		refuses: makeRefusesFolder({ projects: () => projects.current, roots: config.dispatchRunRoots }),
		// The slot a job that works in the folder itself takes (index.mjs), so neither ever writes under the other.
		hold: (folder) => {
			const { key } = readLocalWorkspaceIdentity(folder);
			return folderSlots.tryAcquire(key, 1) ? { release: () => folderSlots.release(key) } : null;
		},
	});
	const gateForges = {
		github: githubGateAdapter({
			reads: async (repo) => {
				const auth = await ensureAuth("github");
				if (!auth) throw new InfraRetry("github auth is unavailable for the merge gate");
				const ask = { kind: "github", repo, permissions: { contents: "read", pull_requests: "read", issues: "read", metadata: "read" } };
				let token;
				try { token = await auth.mintToken({ ...ask, permissions: { ...ask.permissions, checks: "read", statuses: "read" } }); }
				catch { token = await auth.mintToken(ask); }
				return { request: new Octokit({ auth: token, ...octokitLogOptions(log) }).request, token };
			},
			read: mergeGateReads,
			selfId: () => forges.github?.auth?.selfId ?? null,
			// The merge identity's request for one repository, or null where it cannot merge: no identity set up, or jobs that do
			// not run as a GitHub App (a person's token opened the pull request, so an approval would be one person's on their
			// own work). A mint the App refused (not installed there) is null too; any other failure retries the step.
			mergeAccess: async (repo) => {
				if (config.mergeIdentity === null || config.github?.source !== "app") return null;
				mergeAuth ??= await makeAuth(config.mergeIdentity, { log });
				let token;
				try { token = await mergeAuth.mintToken({ kind: "github", repo, permissions: { contents: "write", pull_requests: "write", administration: "read", metadata: "read" } }); }
				catch (error) { if (error?.piDispatchConfig === true) return null; throw error; }
				return { request: new Octokit({ auth: token, ...octokitLogOptions(log) }).request, self: mergeAuth.selfId };
			},
			merge: mergeGrantedPullRequest,
		}),
		// Forgejo's (issue #1231): the jobs' token for the reads, and the merge identity, FORGEJO_MERGE_TOKEN, a second
		// account that is an admin of the repository: only an admin reads an issue author's permission and the rule that
		// protects a branch, and only it approves. It is refused while its account cannot be read or is the jobs' own.
		...(config.forgejo && {
			forgejo: forgejoGateAdapter({
				reads: async (repo) => {
					const auth = await ensureAuth("forgejo");
					if (!auth) throw new InfraRetry("forgejo auth is unavailable for the merge gate");
					const token = await auth.mintToken({ kind: "forgejo", repo });
					return { request: makeForgejoRequest({ apiUrl: config.forgejo.apiUrl, token }), token };
				},
				selfId: () => forges.forgejo?.auth?.selfId ?? null,
				admin: config.forgejoMergeIdentity ? secondAccount({ forge: "forgejo", request: forgejoMergeRequest({ apiUrl: config.forgejo.apiUrl, token: config.forgejoMergeIdentity.token }), jobsId: () => forges.forgejo?.auth?.selfId, log }) : async () => null,
				merge: mergeGrantedForgejoPullRequest,
				remoteUrl: (repo) => forgejoRemoteUrl(config.forgejo.apiUrl, repo),
			}),
		}),
		// GitLab's (issue #1231): the jobs' token for every read, and the merge identity, GITLAB_MERGE_TOKEN (issue #1250), a
		// second account that may merge into the default branch, for the merging file alone. Refused as Forgejo's is.
		...(config.gitlab && {
			gitlab: gitlabGateAdapter({
				reads: async (repo) => {
					const auth = await ensureAuth("gitlab");
					if (!auth) throw new InfraRetry("gitlab auth is unavailable for the merge gate");
					const token = await auth.mintToken({ kind: "gitlab", repo });
					return { request: gitlabWorkReads.makeGitLabRequest({ apiUrl: config.gitlab.apiUrl, token }), token };
				},
				selfId: () => forges.gitlab?.auth?.selfId ?? null,
				mergeAccess: config.gitlabMergeIdentity ? secondAccount({ forge: "gitlab", request: gitlabMergeRequest({ apiUrl: config.gitlab.apiUrl, token: config.gitlabMergeIdentity.token }), jobsId: () => forges.gitlab?.auth?.selfId, log }) : async () => null,
				merge: mergeGrantedGitLabMergeRequest,
				remoteUrl: (repo) => gitlabRemoteUrl(config.gitlab.apiUrl, repo),
			}),
		}),
		// Azure DevOps' (issue #1231), shadow mode on cron runs until its lab (#1253): the jobs' PAT for every read. The
		// merging file is handed in, and no grant reaches it while the loader refuses merge mode on Azure.
		...(config.azure && {
			azure: azureGateAdapter({
				reads: async (repo) => {
					const auth = await ensureAuth("azure");
					if (!auth) throw new InfraRetry("azure auth is unavailable for the merge gate");
					const token = await auth.mintToken({ kind: "azure", repo });
					return { request: makeAzureRequest({ orgUrl: config.azure.orgUrl, token }), token };
				},
				selfId: () => forges.azure?.auth?.selfId?.id ?? null,
				merge: mergeGrantedAzurePullRequest,
				remoteUrl: azureRepoUrl,
			}),
		}),
	};
	// Issue #1604: until when a pause window over everything held a job, for the clocks that start at its end.
	const pauseMarks = makePauseMarks({ redis, now });
	const reviewStart = makeReviewStart({ store: mergeGateStore, placement: ownPlacement, onShared: async (jobId) => Boolean(await runtimeQueue.getJob(jobId)), enqueue: (queue, reference, opts) => enqueueMergeReviewJob(queueNamed(queue), reference, opts), pauseMarks });
	// Issue #1571: a change to a protected file a person approved. The merge identity's token for the push alone, asked for one
	// repository, with the right to write a workflow file only where the change holds one: an App without it answers no token. It is
	// handed the reads and the jobs' identity by name, never an adapter that holds `merge`.
	const consoleAudit = makeConsoleAudit({ logsDir: config.logsDir, now });
	const changeForges = {
		github: {
			reads: gateForges.github.reads, selfId: gateForges.github.selfId, read: mergeGateReads, remoteUrl: (repo) => cloneUrlFor(repo, "github"),
			mint: async (repo, { workflows }) => {
				if (config.mergeIdentity === null || config.github?.source !== "app") return null;
				return gitHubChangeToken(async () => (mergeAuth ??= await makeAuth(config.mergeIdentity, { log })), { repo, workflows });
			},
			lacks: async (repo, { workflows }) => {
				if (config.mergeIdentity === null || config.github?.source !== "app") return "no-app";
				return gitHubChangeLacks(async () => (mergeAuth ??= await makeAuth(config.mergeIdentity, { log })), { repo, workflows });
			},
		},
		...(gateForges.forgejo && {
			forgejo: {
				reads: gateForges.forgejo.reads, selfId: gateForges.forgejo.selfId, read: forgejoWorkReads, remoteUrl: (repo) => forgejoRemoteUrl(config.forgejo.apiUrl, repo),
				mint: async (repo) => ((await gateForges.forgejo.mergeAccess(repo)) === null ? null : config.forgejoMergeIdentity.token),
			},
		}),
	};
	// Issue #1856: a change that came back to its person while nobody was looking, told with the number of its asking. Built below with the script.
	let changeBack = null;
	const protectedChanges = makeProtectedChanges({
		askedAgain: (back) => changeBack?.(back),
		approvals: { read: (id) => approvalStore.read(id), approveChange: (ask) => approvalStore.approveChange(ask), noteChange: (ask) => approvalStore.noteChange(ask) },
		ledger: makeProtectedChangeStore({ redis, now }),
		floor: mergeFloorNow,
		forges: changeForges,
		goOn: (request) => enqueueChangeApproval(request),
		stands: (request) => approvalPolicyOf(checkApprovalPolicy)(request.resumeJob, request),
		// One row a file, in the console's own chain, under the name of the person who approved: the file, the commit and where.
		audit: ({ kind, by, repo, pr, path, commit }) => {
			try {
				const row = consoleAudit.append({ actor: { name: by, role: "worker", session: null }, action: "write-applied", kind, target: `${repo}#${pr} ${path}`, outcome: "ok", reason: `commit ${commit}` });
				void mirrorRow(redis, row);
			} catch (error) { log("protected_change_audit_failed", { kind, commit, code: error?.code ?? "error" }); }
		},
		now, log,
	});
	// Issue #1668: the parts of each project. What a test of main and a person say of them is kept by this store; the look below says what is
	// planned and built, and the week's record is counted from both. The pictures of the weeks are on this machine's disk, a year.
	const progressStore = makeProgressStore({ redis, now });
	const weekPictures = makeWeekPictures({ storeDir: config.artifactsMaxFiles > 0 ? config.artifactsDir : null, host: config.workerName ?? null, store: progressStore, zone: async () => (await makeWeekStore({ redis }).zone()) ?? Intl.DateTimeFormat().resolvedOptions().timeZone, now, log });
	let progressLook = null;
	const partTests = makePartTests({ store: progressStore, projects: () => projects.current, pictures: weekPictures, known: (item) => progressLook.known(item), now, log });
	const askNotes = makeAskNotes({ store: progressStore, projects: () => projects.current, now, log });
	const waitStores = { questions: { openOnItem: (source) => questionStore.openOnItem(source) }, approvals: { find: (source) => approvalStore.find(source) } };
	mergeGate = makeMergeGate({
		triggersPath: onceTriggersFile,
		store: mergeGateStore,
		enqueue: (step, subject, { delayMs }) => enqueueMergeGateJob(runtimeQueue, step, subject, { delayMs, jobId: mergeGateJobId(subject.runId, step) }),
		// Issue #1310: an automation's own review is queued under its head's key, so a head is reviewed once whichever run pushed it.
		// Issue #1321: on the queue its venue and labels lead to, kept before the add.
		enqueueReview: reviewStart.ask,
		reviewAway: reviewStart.away,
		reviewHeldUntil: reviewStart.heldUntil,
		// Issue #1228: the boot switch of this worker, or the stop every worker reads; a read that fails throws, and each reader fails closed.
		stopped: async () => config.mergeGate === false || (await mergeGateStore.stopOf()) !== null,
		forges: gateForges,
		ownOptions: ownOptionsOn,
		testOpen: (subject, pullRequest, head) => personTests.open(subject, pullRequest, head),
		// What else of the task is open, by the reads the follow-ups go by, asked right before the merge.
		backAsked: (at) => protectedChanges.backAsked(at),
		taskOpen: makeTaskOpen({ itemOpen: makeItemOpen(waitStores), busy: makeItemBusy({ queues: everyJobQueue }), backAsked: (at) => protectedChanges.backAsked(at), recordOf: workRecordAt }),
		// Issue #1571: what a person approved for a protected file, and whose the head is.
		seenChanges: (at) => protectedChanges.seen(at),
		ownCommit: (at) => protectedChanges.ownCommit(at),
		mainCheck: { holds: (change) => mainReady().holds(change), hold: (...args) => mainReady().hold(...args), released: async (runId) => mainChecks?.released(runId) },
		workSets: Object.fromEntries(["look", "stopped", "still", "waits", "ended"].map((call) => [call, (...args) => setsReady()[call](...args)])),
		onDecision: makeWorkGateNote({ store: workStore, log }),
		onReview: reviewNote,
		now, log,
	});
	// Issue #1315: the grants that merged before a class had to meet the bar go on doing so. Marked once a deployment, at the first start
	// that knows the bar, so that what is written later has to meet it; a look tries again where this could not.
	void mergeGate.adoptBar().catch((error) => log("merge_bar_unread", { code: error?.code ?? error?.name ?? "error" }));
	// Issue #1309: the pull request look. Every minute this worker takes a few due items of each forge it holds credentials
	// for and reads where their pull requests stand, with the merge gate's read credentials and nothing that merges. GitHub,
	// Forgejo and GitLab were measured (the work reads in merge-gate-reads.mjs, merge-gate-forgejo-reads.mjs and
	// merge-gate-gitlab-reads.mjs); Azure DevOps answers review and mergeability `unknown` until its lab (limitedWorkReads).
	const WORK_READS = { github: mergeGateReads, forgejo: forgejoWorkReads, gitlab: gitlabWorkReads };
	const workForges = Object.fromEntries(Object.entries(gateForges).map(([kind, adapter]) => {
		const read = WORK_READS[kind] ?? limitedWorkReads(adapter.read);
		// Issue #1571: a commit this worker made for a person, with the merge identity, is no push of somebody else's: the task's
		// follow-ups go on from it, and it spends no round of theirs.
		const pushedByOf = async (args) => ((await protectedChanges.ownCommit({ kind, repo: args.repo, branch: args.branch, head: args.head })) ? adapter.selfId() : read.pushedByOf(args));
		return [kind, { kind, reads: adapter.reads, selfId: adapter.selfId, read: { ...read, pushedByOf } }];
	}));
	// Issue #1309 part 3: a job's own pull request that goes red or stops merging goes back to that job (follow-up-start.mjs).
	// It is handed the look's reads, the author check and the queue, and nothing that merges.
	// Issue #1443: an item's record names its project by path, and GitLab's reader, comments and jobs by number.
	const numbered = withProjectId((path) => gitlabProjectIdOf(path));
	const commentOn = async (item, text) => comment(await numbered(item), text);
	async function authorCanWrite(kind, args) {
		const can = await gateForges[kind].read.issueAuthorCanWrite(args);
		return can === null && kind === "forgejo" ? forgejoWorkReads.issueAuthorCanWrite({ ...args, admin: args.request }) : can;
	}
	followUps = makeFollowUpsFn({
		store: workStore, now, log,
		// As the file has them, on or off (issue #1359): a follow-up goes on with a run its automation started before.
		entries: () => entriesAsWritten(parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).triggers),
		optedOut: (kind, repo) => followUpsOptedOut({ kind, repo }, projects.current),
		// Issue #1310: the per-job cap an uncapped review runs under, which the item's limit counts.
		deploymentCap: deploymentMaxCostUsd,
		forges: workForges,
		// The merge gate's own check. On Forgejo only an admin of the repository reads another's permission: the merge identity
		// where one is set, else the jobs' own account, which answers 403 (not known, so nothing starts) unless it is one.
		authorCanWrite,
		readItem: async (item) => readItemNow(await numbered(item)),
		asked: makeItemAsked(waitStores),
		busy: makeItemBusy({ queues: everyJobQueue }),
		queuePaused: ownQueuePaused,
		placement: ownPlacement,
		jobState: async (jobId, queue) => {
			const job = await queueNamed(queue).getJob(jobId);
			return job ? { state: await jobStateNow(queueNamed(queue), job), finishedOn: Number.isSafeInteger(job.finishedOn) ? job.finishedOn : null } : null;
		},
		// The queue on its claim, and no semantic window: a follow-up neither swallows a person's later request nor is swallowed by
		// an earlier one. Its id, made from its claim, is the guard against a second.
		enqueue: async (kind, fields, queue) => enqueueLateForgeJob(queueNamed(queue), kind, await numbered(fields, kind)),
		comment: commentOn,
	});
	// Issue #1568: how a person ended the task first, what is left of it on the forge, and then whether anything goes back.
	taskEnds = makeTaskEnds({
		store: workStore, left: (seen) => foundIssues.left(seen), openTests: (item, pr) => personTests.openOn(item, pr), comment: commentOn, now, log,
		busy: makeItemBusy({ queues: everyJobQueue }),
		close: async ({ kind, repo, ...both }) => {
			if (!Object.hasOwn(ITEM_CLOSERS, kind)) throw Object.assign(new Error("no closer for this forge"), { notSent: true });
			return ITEM_CLOSERS[kind]({ request: await forgeWriteRequest(kind, repo, CLOSE_GITHUB_PERMISSIONS) })(repo, both);
		},
	});
	const workLook = makeWorkLook({ store: workStore, forges: workForges, joinGiven: async (pullRequest, item) => { await given.join(pullRequest, item); }, onLook: async (looked) => {
		const record = await taskEnds.consider(looked);
		// Issue #1573: what a person merged, they took with the tests that were open on it.
		if (record?.pr?.state === "merged") await personTests.merged(looked.item, record.pr.number);
		return followUps.consider({ ...looked, record });
	}, now, log,
	// Issue #1792: who opened an item and who replied on it, read by the reader a resident's and a council's reads have.
	said: makeItemSaid({ redis, redact: publishRedactor(secretValuesIn(env)), read: ({ kind, repo, ...rest }) => residentForgeReader.read({ repo: `${kind}:${repo}`, ...rest }) }) });
	const workLookTicker = setInterval(() => void workLook.tick().catch(() => {}), WORK_LOOK_LIMITS.tickMs);
	workLookTicker.unref?.();
	// Issue #1308: what became of a forge run's work. The same reads and the same forges as the look above, and nothing that
	// merges; a step is one job of the shared queue, put there when it is due.
	outcomes = makeOutcomeFollower({
		store: makeOutcomeStore({ redis, now, retentionDays: config.logRetentionDays }), forges: workForges, gates: mergeGateStore, work: workStore,
		// Issue #1668: and a merge that was taken back is a part of the project that no longer works.
		onAfter: async ({ runId, after, subject, record }) => {
			await mergeGate.mergeHeld({ runId, held: heldAfter(after) });
			if (after === "reverted") await partTests.takenBack({ kind: subject.kind, repo: subject.repo, item: workItemOf(subject.kind, subject.repo, subject.from), pull: Number.isSafeInteger(record.pullRequest) ? record.pullRequest : null, at: Date.parse(record.revertedAt ?? "") || now() });
		},
		enqueue: (step, subject) => enqueueOutcomeJob(runtimeQueue, step, subject), paused: () => runtimeQueue.isPaused(), enabled: config.outcomes, now, log,
	});
	const outcomeTicker = setInterval(() => void outcomes.sweep(), OUTCOME_SWEEP_MS);
	outcomeTicker.unref?.();
	void outcomes.sweep();
	const dispatcherRuntime = makeDispatcherRuntime({ store: dispatcherStore, triggersPath: onceTriggersFile, now, log, getSettings, pauseHold: (at) => pauseHoldOfEverything(pauseWindows.current, at), enqueue: (fields) => enqueueDispatcherDecisionJob(runtimeQueue, fields) });
	void dispatcherRuntime.reconcile({ jobState: async (eventId) => { const job = await runtimeQueue.getJob(dispatcherDecisionJobId(eventId)); return job ? job.getState() : "missing"; } }).catch(() => log("dispatcher_reconcile_unavailable", {}));
	// Issue #789: the workflow dispatchers. Their steps go on the shared queue as the decisions do; a minute's tick wakes
	// the waiting workflows whose time came (no model), and the boot settles a running step with no job left for review.
	const workflowStore = makeWorkflowStore({ redis, now });
	// Issue #1268: what a workflow's step may start, and what it may propose (dispatcher-start.mjs). It is handed the reads a start is
	// checked by and the queue, and nothing that merges.
	const startStore = makeStartStore({ redis, now });
	dispatcherStarts = makeDispatcherStarter({
		store: startStore, workflows: workflowStore, triggersPath: onceTriggersFile,
		readWatchIssue: (args) => watchStore.readIssue(args), readFinding: (id) => watchStore.readFinding(id),
		readItem: (scope, number) => readItemNow({ ...scope, target: { type: "issue", number } }), projectIdOf: (path) => gitlabProjectIdOf(path),
		closedBy: (member) => readOpenItemsNow([member]), busyRefs: () => busyRefs(),
		queuePaused: () => ownQueuePaused(), isPaused: async (id) => Boolean(await dispatcherStore.pause(id)),
		pauseHold: (target) => (pauseUntilMs(pauseWindows.current, target, now()) ?? 0) > now(),
		enqueueForge: (kind, fields, queue) => enqueueLateForgeJob(queueNamed(queue), kind, fields),
		enqueueInvestigation: (fields) => enqueueStartedInvestigation(runtimeQueue, fields),
		jobState: async (id, queue) => { const job = typeof id === "string" ? await queueNamed(queue).getJob(id) : null; return job ? job.getState() : "missing"; },
		placement: ownPlacement, audit: makeStartAudit({ logsDir: config.logsDir }), note: (scope, number, text) => comment({ ...scope, target: { type: "issue", number } }, text), now, log,
	});
	const startSweeper = setInterval(() => void dispatcherStarts.sweep(), START_SWEEP_AFTER_MS);
	startSweeper.unref?.();
	const workflowRuntime = makeWorkflowRuntime({ store: workflowStore, triggersPath: onceTriggersFile, starts: dispatcherStarts, propose: makeProposer({ store: startStore, log }), now, log, pauseHold: (at) => pauseHoldOfEverything(pauseWindows.current, at), isPaused: async (id) => Boolean(await dispatcherStore.pause(id)), enqueue: (ref) => enqueueWorkflowStepJob(runtimeQueue, ref) });
	void workflowRuntime.reconcile({ jobState: async (wfId, step, attempt) => { const job = await runtimeQueue.getJob(workflowStepJobId(wfId, step, attempt)); return job ? job.getState() : "missing"; } }).catch(() => log("dispatcher_workflow_reconcile_unavailable", {}));
	const workflowJobState = async (wfId, step, attempt) => { const job = await runtimeQueue.getJob(workflowStepJobId(wfId, step, attempt)); return job ? job.getState() : "missing"; };
	let workflowTicks = 0;
	// Every minute the due wakes; every fifth, a look at the open workflows whose step has no job in line (`reconcile`).
	const workflowTicker = setInterval(() => {
		void workflowRuntime.tick().catch(() => {});
		workflowTicks += 1;
		if (workflowTicks % 5 === 0) void workflowRuntime.reconcile({ jobState: workflowJobState, graceMs: 120_000 }).catch(() => {});
	}, 60_000);
	workflowTicker.unref?.();
	const watchRuntime = makeWatchRuntime({ checkStart: (job) => dispatcherStarts.checkStart(job), store: watchStore, triggersPath: onceTriggersFile, switchedOff, now, log, getSettings, pauseUntil: (job, at) => pauseUntilMs(pauseWindows.current, job, at), enqueue: (fields, opts) => enqueueWatchJob(cronQueue, fields, { now, ...opts }), publishIssue: watchPublisher, dispatchers: { admitEvents: async (args) => { await dispatcherRuntime.admitEvents(args); await workflowRuntime.admitEvents(args); } } });
	// Issue #1013: `providerKeyNames` is pi's variable list for a provider, the one the credential gate reads, so each builder
	// hands a job the declared keys of its own providers and no other.
	// Issue #1108: a paid model pool check, resolved at pickup against the triggers file (model-pool-check-runtime.mjs).
	const modelPoolCheckRuntime = makeModelPoolCheckRuntime({ triggersPath: onceTriggersFile, providerKeyNames: providerKeyCandidates, log });
	// The decision model as a job resolves it, over the overlay as it is now. Shared by the grouping, answer draft and council
	// pickups (issue #1097).
	const resolveClassifier = (ref) => decisionModelIn(readOverlayModels(config.globalPiDir), ref);
	const questionGroupRuntime = makeQuestionGroupRuntimeFn({ store: questionGroupStore, triggersPath: onceTriggersFile, getSettings, providerKeyNames: providerKeyCandidates, log, resolveClassifier });
	const answerDraftStore = makeAnswerDraftStore({ redis, now, retentionDays: config.logRetentionDays });
	// Any other job on an item, waiting or running, in every queue there is: what an answer draft and a council's settle (issue #1241) both ask first.
	const readPendingAnswer = async (source) => {
		const found = await discoverHostQueuesReporting(redis);
		if (found.incomplete || found.names.length > 64) return { unknown: true };
		const queues = [runtimeQueue, ...found.names.map((name) => recoveryQueues.host(name))];
		return readAnswerPending({ queues, source, runId: source.runId });
	};
	// Issue #1317: what a project knows. One look a day at the files its answers rest on, the notes runs propose, and what a job is told.
	const knowledgeLooks = makeKnowledgeLooks({ redis, now });
	const knowledgeNotes = makeKnowledgeNotes({ redis, now });
	const liveStandingAnswers = () => parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).standingAnswers ?? [];
	const knowledge = makeKnowledgeRuntime({ find: makeFindKnowledge({ triggersPath: onceTriggersFile, log }), looks: knowledgeLooks, notes: knowledgeNotes, projects: () => projects.current, now, log });
	// How this host reads a project's files, for the daily look and for a note a resident proposes: with the read token a clone takes, on a forge it serves.
	const servesForge = (kind) => Object.hasOwn(forges, kind) && Boolean(forges[kind].auth ?? authRetries.has(kind));
	const readSourceFiles = async ({ kind, repo, paths, known = null, signal }) => readRepositoryFiles({ remoteUrl: cloneUrlFor(repo, kind), token: await readTokenFor(repo, kind, "a standing answer's source"), paths, known, signal, env });
	// Issue #1743: where a command of a To do comes from, read from the forge or the person's own folder and never from the run's copy.
	let egressSettle = async () => {};
	const commandSources = async ({ job, commit, commands }) => {
		if (job.kind === "local") return readFolderCommands({ folder: job.folder, commit, commands, log });
		if (commit === null) return null;
		return readRepositoryCommands({ remoteUrl: cloneUrlFor(job.repo, job.kind), token: await readTokenFor(job.repo, job.kind, "a command's source"), commit, commands, env, log });
	};
	// Issue #1745: the sites that were closed to a task's runs, for the To do it asks, and where each name comes from: read here, and never asked of the agent.
	const closedSites = makeClosedSites({
		now, log,
		// Issue #1876: of a project that reaches any site a To do names no site for a person to open.
		anySite: (item) => { const { kind, repo } = parseWorkItem(item); return egressLists.anySite?.({ kind, repo }) === true; },
		runsOf: async (item, since) => ((await workStore.read(item)).record?.runs ?? []).filter((run) => (run.endedAt ?? 0) >= since).map((run) => run.runId),
		refused: async (ids) => {
			await egressSettle();
			const got = await readRefusals(redis, { now });
			return Promise.all(ids.map((id) => readRunRefusals(redis, id, got)));
		},
		textOf: async (item) => {
			const { kind, repo, number } = parseWorkItem(item);
			const { request, admin } = await gateForges[kind].reads(repo);
			const [said, can] = await Promise.all([readItemText({ kind, request, repo, number }), authorCanWrite(kind, { request, admin, repo, number })]);
			if (said === null) return null;
			const author = can === true ? await gateForges[kind].read.issueAuthorIdOf({ request, repo, number }) : null;
			return { ...said, ...issueVouches({ can, author, self: gateForges[kind].selfId() ?? null }) };
		},
		filesOf: async (item, hosts) => {
			const { kind, repo } = parseWorkItem(item);
			const found = await readRepositoryCommands({ remoteUrl: cloneUrlFor(repo, kind), token: await readTokenFor(repo, kind, "where a site is named"), commit: "HEAD", commands: hosts, find: hostLineIn, env, log });
			return new Map([...(found ?? [])].filter(([, at]) => at !== null));
		},
	});
	const residentNotes = makeResidentNotes({ redis, store: knowledgeNotes, projects: () => projects.current, serves: servesForge, readRepository: readSourceFiles, now, log });
	const answerDraftRuntime = makeAnswerDraftRuntimeFn({ store: answerDraftStore, triggersPath: onceTriggersFile, now, log, providerKeyNames: providerKeyCandidates, resolveClassifier, fresh: knowledge.fresh,
		enqueue: fields => enqueueAnswerDraftJob(runtimeQueue, fields),
		readParkedInfo: sessionStore.readParkedInfo,
		readApproval: source => approvalStore.find(source),
		readPendingAnswer,
		// The API root is the forge table's (`forgeApiRoot`), the one the console binds a completed draft to. Raw, as
		// configured: the runner fetches under it and checks Forgejo's issue_url against it.
		identity: async job => {
			const auth = forgeFor(job)?.auth ?? await ensureAuth(job.kind);
			return auth ? { selfId: job.kind === "azure" ? auth.selfId?.id : auth.selfId, apiUrl: forgeApiRoot(job.kind, config) } : null;
		},
	});

	// Issue #505. One live-file check, shared by the pickup gate, the snapshot and the plan collector, so the three ask one
	// file by one rule: the same file and rule as the one-shot checks below (`onceTriggersFile`). `pi-dispatch run
	// --trigger` reads it there too, so the command that fires a trigger and the check that confirms its flag see one file.
	const checkPortfolioFlag = makeCheckPortfolioFlag({ triggersPath: onceTriggersFile });
	const governingNow = () => (envelope.current ? { envelope: envelope.current, digest: envelope.digest } : null);
	// The plan collector: a completed portfolio job's /outbox/priorities.json, applied under the envelope by the same
	// allocation state every pickup reconciles. Never throws, like collectChain beside it.
	const collectPlan = makeCollectPlan({ allocation: allocationState, governing: governingNow, projects: () => projects.current, checkPortfolioFlag, log });
	// The snapshot a confirmed portfolio job reads as /job/portfolio.json, built at prepare. The run counts are complete
	// only with the run mirror, which a declared worker name arms (the `runMirror` rule below).
	// `indexMax` (issue #761): the snapshot reads the whole index, which this host's own trim keeps at or under its cap.
	// `retentionDays` (issue #1318): how far back this host keeps run records, which bounds the 90 days `itemCost` reads.
	// `readOutcomes` (issue #1318): what each project's runs of 30 days delivered, counted as the Outcomes page counts it.
	const portfolioOutcomes = ({ now: at, windowDays }) => readOutcomes({ redis, logsDir: config.logsDir, retentionDays: config.logRetentionDays, localHost: config.workerNameDeclared ? config.workerName : null, now: at, windowDays, indexMax: config.runMirrorMaxRuns, enabled: config.outcomes, yielding: true });
	const portfolioSnapshot = makePortfolioSnapshotFn({ checkPortfolioFlag, governing: governingNow, projects: () => projects.current, limits: () => scopedLimits.current, allocation: allocationState, redis, logsDir: config.logsDir, mirror: config.workerNameDeclared === true, indexMax: config.runMirrorMaxRuns, retentionDays: config.logRetentionDays, readOutcomes: portfolioOutcomes, log });
	// Issue #1254: the roadmap. Its readers take this host's own forge credentials, as the merge gate's reads do (a GitHub
	// token narrowed to one repository's issues and pull requests; the other forges' job tokens), on the host and never in
	// a job. One live-file check is shared by the pickup gate and the collector, as the portfolio flag's is.
	const checkRoadmapFlag = makeCheckRoadmapFlag({ triggersPath: onceTriggersFile });
	const roadmapStore = makeRoadmapStore({ redis, audit: makeRoadmapAudit({ logsDir: config.logsDir }), host: config.workerName ?? "worker", log });
	// Central lists (roadmap-lists.mjs): their declarations, read here and never written (a worker's read writes no drop of
	// a project projects.json no longer names, which only the console keeps), and their roadmaps, in the roadmap store's
	// own namespace for lists.
	const roadmapLists = makeRoadmapLists({ redis, audit: makeRoadmapAudit({ logsDir: config.logsDir }), host: config.workerName ?? "worker", now, log });
	const roadmapListStore = makeRoadmapListStore({ redis, audit: makeRoadmapAudit({ logsDir: config.logsDir }), host: config.workerName ?? "worker", log });
	const projectIdsNow = () => (Array.isArray(projects.current) ? projects.current.map((p) => p.id) : null);
	const forgeRoadmapRequest = async (kind, repo, { repos = undefined } = {}) => {
		const auth = await ensureAuth(kind);
		if (!auth) throw new InfraRetry(`${kind} auth is unavailable for the roadmap`);
		if (kind === "github") {
			const request = new Octokit({ auth: await auth.mintToken({ kind, repo, ...(repos !== undefined && { repos }), permissions: { issues: "read", pull_requests: "read", metadata: "read" } }), ...octokitLogOptions(log) }).request;
			// Each call bounded, as the merge gate's reads are and as the other forges' requests are.
			return (route, params = {}) => request(route, { ...params, request: { ...params.request, signal: AbortSignal.timeout(ROADMAP_READ_MS) } });
		}
		const token = await auth.mintToken({ kind, repo });
		if (kind === "forgejo") return makeForgejoRequest({ apiUrl: config.forgejo.apiUrl, token, timeoutMs: ROADMAP_READ_MS });
		// GitLab's with its GraphQL beside it, for an issue's parent and children (issue #1301).
		if (kind === "gitlab") return makeGitLabRoadmapRequest({ apiUrl: config.gitlab.apiUrl, token, timeoutMs: ROADMAP_READ_MS });
		return makeAzureRequest({ orgUrl: config.azure.orgUrl, token, timeoutMs: ROADMAP_READ_MS });
	};
	const ROADMAP_READERS = { github: githubRoadmapReader, forgejo: forgejoRoadmapReader, gitlab: gitlabRoadmapReader, azure: azureRoadmapReader };
	// What was done in the last 14 days, beside the open items: each forge's closed lists, for the Timeline's finished
	// bars (`ROADMAP_DONE_DAYS`).
	const ROADMAP_DONE_READERS = { github: githubRoadmapDoneReader, forgejo: forgejoRoadmapDoneReader, gitlab: gitlabRoadmapDoneReader, azure: azureRoadmapDoneReader };
	// One request (one minted token) a repository a read: the done read takes the one its open read made, never a second.
	// Issue #1319: on GitHub with a token for all of them where that can be minted, so a link to another of the repositories is seen.
	const roadmapRequestOver = (members) => async (kind, repo) => {
		const repos = members.map(memberRepo).filter((m) => m?.kind === "github").map((m) => m.repo);
		if (kind === "github" && repos.length > 1) try { return await forgeRoadmapRequest(kind, repo, { repos }); } catch { /* one of them is out of reach: this one alone, as before */ }
		return forgeRoadmapRequest(kind, repo);
	};
	const readRoadmapItemsNow = (members) => readRoadmapItems({ members, ...readersOverOneRequest({ requestFor: roadmapRequestOver(members), readers: ROADMAP_READERS, doneReaders: ROADMAP_DONE_READERS, serves: (kind) => kind === "github" || Boolean(config[kind]) }), now });
	// Issue #1294: a person's asks of this host, the one that serves the project's roadmap trigger (roadmap-asks.mjs): one
	// item read alone with the read credentials above, and a new issue made with this host's own forge identity (a GitHub
	// token minted with Issues write for that one repository, the other forges' job tokens), never from the console.
	const ROADMAP_ITEM_READERS = { github: githubRoadmapItemReader, forgejo: forgejoRoadmapItemReader, gitlab: gitlabRoadmapItemReader, azure: azureRoadmapItemReader };
	const readRoadmapItemNow = (member, ref) => readRoadmapItem({ member, ref, readerFor: (kind) => (kind === "github" || config[kind] ? async (repo, target) => ROADMAP_ITEM_READERS[kind]({ request: await forgeRoadmapRequest(kind, repo) })(repo, target) : null) });
	// What writes on a forge for a person (issues #1294 and #1358): a new issue, and a new task's labels. Nothing is sent before a
	// request with a credential exists, so a write refused here was never made.
	const forgeWriteRequest = async (kind, repo, permissions = ROADMAP_MAKE_GITHUB_PERMISSIONS) => {
		try {
			if (kind !== "github" && !config[kind]) throw new Error("no credential for this forge");
			const auth = await ensureAuth(kind);
			if (!auth) throw new Error(`${kind} auth is unavailable`);
			if (kind === "github") {
				const octokit = new Octokit({ auth: await auth.mintToken({ kind, repo, permissions: { ...permissions } }), ...octokitLogOptions(log) }).request;
				return (route, params = {}) => octokit(route, { ...params, request: { ...params.request, signal: AbortSignal.timeout(ROADMAP_READ_MS) } });
			}
			const token = await auth.mintToken({ kind, repo });
			if (kind === "forgejo") return makeForgejoRequest({ apiUrl: config.forgejo.apiUrl, token, timeoutMs: ROADMAP_READ_MS });
			if (kind === "gitlab") return gitlabWorkReads.makeGitLabRequest({ apiUrl: config.gitlab.apiUrl, token, timeoutMs: ROADMAP_READ_MS });
			return makeAzureRequest({ orgUrl: config.azure.orgUrl, token, timeoutMs: ROADMAP_READ_MS });
		} catch (error) {
			throw Object.assign(new Error("the worker's forge identity is unavailable"), { notSent: true, code: typeof error?.code === "string" ? error.code : "no-auth" });
		}
	};
	const makeItemNow = async (member, fields) => {
		const m = memberRepo(member);
		if (m === null || !Object.hasOwn(ITEM_MAKERS, m.kind)) throw Object.assign(new Error("no maker for this forge"), { notSent: true, code: "no-auth" });
		return ITEM_MAKERS[m.kind]({ request: await forgeWriteRequest(m.kind, m.repo) })(m.repo, fields);
	};
	const labelItemNow = async (member, number, labels) => {
		const m = memberRepo(member);
		return ITEM_LABELERS[m.kind]({ request: await forgeWriteRequest(m.kind, m.repo) })(m.repo, number, labels);
	};
	// Issue #1698: a person's own words on an issue that is there, by the account pi-dispatch comments with.
	const commentItemNow = makeItemComment({ authFor: statusAuth });
	// Issue #1310: a goal's "blocked by" links, with the same identity that opened its issues (GitHub and Forgejo; GitLab's and
	// Azure DevOps' stand in the text until their labs).
	const linkItemNow = async (member, number, blocker) => {
		const m = memberRepo(member);
		if (m === null || !Object.hasOwn(ITEM_LINKERS, m.kind)) throw Object.assign(new Error("no link on this forge"), { notSent: true });
		return ITEM_LINKERS[m.kind]({ request: await forgeWriteRequest(m.kind, m.repo) })(m.repo, number, blocker);
	};
	const goalPlans = makePlans({ redis, now });
	// Issue #1310: what each issue of a goal's plan needs, for drive, which waits until it has closed.
	// Issue #1319: GitHub shows a link between two repositories only to a token that sees both, so these reads take one for every repository of the
	// project; where it cannot be minted the links are not known, and nothing of the set merges.
	workSets = makeWorkSets({
		store: makeWorkSetStore({ redis, now }), projects: () => projects.current, now, log,
		plansOf: (project) => goalPlans.rows(project),
		itemsOf: (project) => roadmapStore.items(project),
		factsOf: async (ref) => { const record = await workRecordAt(ref, { older: true }); return record === null ? null : workFactsOf(record); },
		readerFor: (members) => {
			const repos = members.map(memberRepo).filter((m) => m?.kind === "github").map((m) => m.repo);
			const requests = new Map();
			const requestOf = (kind, repo) => {
				const key = `${kind}:${repo}`;
				if (!requests.has(key)) requests.set(key, forgeRoadmapRequest(kind, repo, kind === "github" ? { repos } : {}));
				return requests.get(key);
			};
			return (member, ref) => readRoadmapItem({ member, ref, readerFor: (kind) => (kind === "github" || config[kind] ? async (repo, target) => ROADMAP_ITEM_READERS[kind]({ request: await requestOf(kind, repo) })(repo, target) : null) });
		},
		wake: async (jobId) => { try { await (await runtimeQueue.getJob(jobId))?.promote(); } catch { /* it looks already */ } },
	});
	const planNeedsNow = async (project) => planNeedsOf((await goalPlans.rows(project)).map((r) => r.plan));
	const cameBack = makeCameBack({ redis, redact: publishRedactor(secretValuesIn(env)) });
	const openItemNow = makeOpenNow({ readItem: (scope, number) => readItemNow({ ...scope, target: { type: "issue", number } }), projectIdOf: (path) => gitlabProjectIdOf(path) });
	// Issue #1835: what pi-dispatch would open by itself, looked for first, with the credential the roadmap is read with.
	const lookFirst = makeLookFirst({
		redis, log, cameBack, redact: publishRedactor(secretValuesIn(env)), openNow: openItemNow, requestFor: forgeRoadmapRequest,
		trusts: makeTrusts({ forges: gateForges, canWrite: authorCanWrite }),
		serves: (kind) => Object.hasOwn(forges, kind) && Boolean(forges[kind].auth ?? authRetries.has(kind)),
	});
	const planTaker = makePlanTaker({ plans: goalPlans, store: roadmapStore, projects: () => projects.current, makeItem: makeItemNow, linkItem: linkItemNow, work: workStore, pictures: taskPictures, consoleUrl: config.consolePublicUrl, host: config.workerName ?? "worker", now, log,
		// Issue #1698: an issue that takes the place of a task, which gets its words as a comment, and what a task that came back was before.
		openNow: openItemNow, addComment: commentItemNow, cameBack });
	const roadmapAskTaker = makeRoadmapAskTaker({ asks: makeRoadmapAsks({ redis, now }), store: roadmapStore, projects: () => projects.current, readItem: readRoadmapItemNow, makeItem: makeItemNow, host: config.workerName ?? "worker", now, log });
	const goalStore = makeGoalStore({ redis, now });
	// Issue #1674: every goal as the pages have them, for the look, and for a roadmap's flow, which says for which goal it moves something.
	const goalCouncils = makeCouncilStore({ redis, now });
	const readGoalsNow = makeGoalReader({ redis, store: goalStore, projects: () => projects.current, now, holds: () => readHolds({ questions: questionStore, approvals: approvalStore, councils: goalCouncils, now: now() }), busy: async () => new Set([...(await workingRefs())].map((ref) => ref.toLowerCase())) });
	const workGoalsOf = async (project) => goalsForFlow(project, await readGoalsNow());
	const roadmapSnapshot = makeRoadmapSnapshot({
		projects: () => projects.current, store: roadmapStore, readItems: readRoadmapItemsNow, log, goalOf: (project) => goalForFlow(project, { store: goalStore, projects: projects.current ?? [] }), workGoalsOf,
	});
	const driveStore = makeDriveStore({ redis });
	const driveTriggers = makeDriveTriggers({ triggersPath: onceTriggersFile });
	// What is being worked anywhere in the fleet: a queued or running job on the shared queue or any host's own (a job that needs
	// a secret, a wait profile, a venue or a label waits on the queue of a host that has it), one that waits for its machine to come
	// back (issue #1422), and an open question (its run ended and waits for a person). ONE READER for everyone who asks: a read that is
	// not whole throws, and drive then starts nothing, for a job it missed would be paid twice. `workingRefs` counts pull requests
	// too, for an update that may take an item away (issue #1363).
	const workReads = { queues: everyJobQueue, questions: () => questionStore };
	const busyRefs = makeWorkReader(workReads);
	const workingRefs = makeWorkReader({ ...workReads, refOf: jobItemRefOf });
	// Issue #1316: the health targets, measured by one worker an interval, and the record of what a repair would start. The
	// forge is read with the merge gate's read-only request; the record is handed what is being worked and never a queue.
	const projectDayCapReached = makeProjectDayCap({ redis, limits: () => scopedLimits.current, maxCostUsd: () => {
		const settings = resolveSettings(config, readOverlay(config.settingsFile));
		return settings.invalid ? config.maxCostUsd : settings.maxCostUsd;
	}, now });
	// The open items alone: what was done lately says nothing of whether an issue is being repaired.
	const readOpenItemsNow = (members) => readRoadmapItems({ members, readerFor: readersOverOneRequest({ requestFor: forgeRoadmapRequest, readers: ROADMAP_READERS, serves: (kind) => kind === "github" || Boolean(config[kind]) }).readerFor });
	healthRepair = makeHealthRepair({ redis, store: makeHealthRepairStore(redis), healthStates: (source) => healthStore.read(source), triggersPath: onceTriggersFile, readItems: readOpenItemsNow, busyRefs, dayCapReached: projectDayCapReached, runIdOf, now, log });
	const healthMeasurer = makeHealthMeasurer({
		redis, store: healthStore, watchStore, triggersPath: onceTriggersFile, projects: () => projects.current ?? [],
		enqueue: (fields) => enqueueWatchJob(runtimeQueue, fields, { now }),
		requestFor: async (kind, repo) => {
			if (!Object.hasOwn(gateForges, kind)) throw new Error("no credential for this forge");
			return (await gateForges[kind].reads(repo)).request;
		},
		probes: config.healthProbes, runProbe: makeProbeRunner({ probes: config.healthProbes, realPath: scriptGate(realProbePath) }), repair: healthRepair, now, log,
	});
	// Issue #1254, drive's real starts: every check again before a start, the claim, the audit row first, the drive
	// trigger's label job queued as the receiver queues one, and the item's note (roadmap-drive-start.mjs).
	const driveSwitch = makeDriveSwitch({ redis });
	// GitLab's numeric project id, which its jobs name a project by, from its path.
	const gitlabProjectIdOf = async (path) => {
		const got = await (await forgeRoadmapRequest("gitlab", path))("GET", `/projects/${encodeURIComponent(path)}`);
		return Number.isSafeInteger(got?.id) ? got.id : null;
	};
	const driveStarter = makeDriveStarter({
		redis,
		store: roadmapStore,
		planNeeds: planNeedsNow,
		// Issue #1310: an item's links and each blocker's state read alone before a start, as a roadmap ask reads an item.
		readLinks: readRoadmapItemNow,
		projects: () => projects.current,
		driveTriggers,
		readItem: async (scope, number) => {
			const item = { ...scope, target: { type: "issue", number } };
			const ready = await statusAuth(item);
			if (!ready || typeof ready.forge.host.readItem !== "function") throw new Error("no item reader for this forge");
			return await ready.forge.host.readItem(item, item.target, await ready.auth.mintToken(item));
		},
		projectIdOf: gitlabProjectIdOf,
		// No semantic window: a drive job neither swallows a person's later label job nor is swallowed by an earlier one;
		// the claim's delivery id is the guard against a second.
		enqueue: (kind, fields, queue) => enqueueLateForgeJob(queueNamed(queue), kind, fields),
		busyRefs,
		queuePaused: ownQueuePaused,
		placement: ownPlacement,
		audit: makeRoadmapAudit({ logsDir: config.logsDir }),
		note: (scope, number, text) => comment({ ...scope, target: { type: "issue", number } }, text),
		now,
		log,
	});
	// One fresh read of a job's issue or pull request, through the forge host and the same auth and token mint a status
	// comment uses, throwing on any failure with the forge's `status`: the dated request's read at its date (issue #1126)
	// and the closed item check's at pickup (issue #1309 part 4).
	const readItemNow = async (job) => {
		const ready = await statusAuth(job);
		if (!ready || typeof ready.forge.host.readItem !== "function") throw new Error("no item reader for this forge");
		const token = await ready.auth.mintToken(job);
		return await ready.forge.host.readItem(job, job.target, token);
	};
	const checkDriveStart = async (job) => {
		const project = job?.roadmapDrive?.project;
		const entry = (projects.current ?? []).find((p) => p.id === project);
		if (entry?.roadmap?.mode !== "drive") return false;
		// The trigger that queued it still opts in, in the live file.
		if (!driveTriggers(project).some((d) => d.index === job?.trigger?.matched?.index)) return false;
		const [on, stopped] = await Promise.all([driveSwitch.state(project), driveSwitch.stopped()]);
		return on !== null && stopped === null;
	};
	const collectRoadmap = makeCollectRoadmap({ store: roadmapStore, projects: () => projects.current, readItems: readRoadmapItemsNow, checkRoadmapFlag, driveStore, driveTriggers, busyRefs, workingRefs, goalIds: async (project) => new Set((await workGoalsOf(project)).list.map((g) => g.id)), driveStarter, planNeeds: planNeedsNow, log });
	// Issue #1254, edits by jobs and residents: where a project's roadmap stands, for a job of it (null unless its roadmap
	// is in keep or drive mode), and the one applier both jobs and residents go through.
	// A central list's edits by a job or a resident of one of its projects go through their own applier, beside the
	// project's (`makeEditsWithLists`), so both see one answer.
	const applyRoadmapEdit = makeEditsWithLists({
		applyRoadmapEdit: makeRoadmapEdits({ store: roadmapStore, redis, projects: () => projects.current, driveStore, driveSwitch, now, log }),
		applyListEdit: makeRoadmapListEdits({ lists: roadmapLists, listStore: roadmapListStore, store: roadmapStore, redis, projectIds: projectIdsNow, now, log }),
	});
	// A project whose roadmap is in keep or drive mode, or that a central list names whose declaration lets its projects'
	// jobs and residents edit it (being of such a listed project is the grant to edit that list, whatever the project's
	// own mode; its own moves are then answered `off` or `advise`). A list that says `projectEdits: false` grants nothing
	// (issue #1346): it has no entry in the lanes file, so no `list` argument, and a project whose own roadmap is off or
	// advise that no other list grants is offered no roadmap tool (roadmap-edit.mjs `makeRoadmapEditOf`).
	const roadmapEditOf = makeRoadmapEditOf({ projects: () => projects.current, projectIds: projectIdsNow, store: roadmapStore, lists: roadmapLists, listStore: roadmapListStore, driveSwitch, driveStore, log });
	noteDriveStart = async (job, project) => {
		try {
			const entry = (projects.current ?? []).find((p) => p.id === project);
			const index = job.data?.trigger?.matched?.index;
			const started = jobIssueRefOf(job.data);
			if (entry?.roadmap?.mode !== "drive" || started === null || !Number.isSafeInteger(index) || job.data?.startedBy === "roadmap-drive" || driveSkipsJob(job.data)) return;
			if (!driveTriggers(project).some((d) => d.index === index)) return;
			// A recovery is its run's, dated when the run it recovers was queued; one comparison per run.
			const runId = runIdOf(job);
			const startedAt = Number.isFinite(job.data?.recoveryOfCreatedAt) ? job.data.recoveryOfCreatedAt : Number.isFinite(job.timestamp) ? job.timestamp : now();
			const compared = await driveStore.comparedRows(project, 50);
			if (compared.some((c) => c.jobId === runId)) return;
			await driveStore.compare(project, { at: new Date(now()).toISOString(), jobId: runId, ...compareStart(await driveStore.journalRows(project, DRIVE_JOURNAL_MAX), started, startedAt) });
		} catch (error) {
			log("roadmap_drive_uncompared", { project, code: typeof error?.code === "string" ? error.code : "error" });
		}
	};
	// Issue #1254: daily at a project's hour and 15 minutes after an event, each due fired through the project's roadmap
	// trigger on the queue its schedule is installed on, by the host that serves it.
	// A run of the trigger already queued, running or deferred answers a due, so the due waits for it (never the
	// scheduler's next tick, which always waits in delayed). A queue that cannot be read throws, and the due stays.
	const roadmapRunPending = async (schedule) => {
		const prefixes = cronRunPrefixes(schedule.schedulerId);
		const ofTrigger = (job) => typeof job?.id === "string" && prefixes.some((prefix) => job.id.startsWith(prefix));
		const [live, delayed] = await Promise.all([cronQueue.getJobs(["active", "waiting", "prioritized", "paused"], 0, 999), cronQueue.getJobs(["delayed"], 0, 999)]);
		return [...(live ?? []), ...(await lostJobsOf(cronQueue))].some(ofTrigger) || (delayed ?? []).some((job) => ofTrigger(job) && !job.id.startsWith(`${SCHEDULER_JOB_PREFIX}:`));
	};
	roadmapCadence = makeRoadmapCadence({ redis, projects: () => projects.current, served: () => servedSchedules(schedules.current).served, resting: makeRestingRoadmaps(config), store: roadmapStore, readItems: readRoadmapItemsNow, enqueue: (schedule, jobId) => enqueueTriggerRunReporting(cronQueue, schedule, { now: new Date(now()), jobId }), pending: roadmapRunPending, takeAsks: (project) => roadmapAskTaker.take(project), takePlans: (project) => planTaker.take(project), now, log });
	const roadmapTicker = setInterval(() => void roadmapCadence.tick().catch(() => {}), ROADMAP_TICK_MS);
	roadmapTicker.unref?.();

	// REQ-GLOBAL-PI-OVERLAY staged packages: read the operator's stage manifest at EACH job start, like
	// getSettings above and the pause-window ref below.
	//
	// This was a boot-time read until issue #102, and the argument for that was sound while it held: the
	// staged set was deploy-time state under a :ro mount, identical for every job, so a per-job read bought
	// nothing. What changed is that `import-pi --with-packages` now discovers what the operator installed in
	// pi, which makes `pi install X` then re-stage a ROUTINE act rather than a rare one. Under the boot read
	// the jobs after such a re-stage keep the old set until someone restarts the worker, and when the re-stage
	// DROPS a package the symptom is worse than staleness: the runner refuses a missing staged dir at
	// container start (exit 2), and budget is reserved before the container, so every job burns a daily-cap
	// slot until the restart. A free filesystem read that prevents a reserved-and-wasted slot is exactly what
	// CONST-BUDGET-BEFORE-TOKENS asks for.
	//
	// Last-known-good on a failed read, never []: an empty set emits no PI_PACKAGES at all, so the runner's
	// assertPackagePathsExist has nothing to refuse and the job would run WITHOUT its tools and still exit 0.
	// That is the silent no-op this project refuses. And never a throw: a transient overlay fault must not
	// become a queue retry (CONST-RETRY-INFRA-ONLY).
	let lastGoodPackagePaths = [];
	let lastPackageKey = null;
	// Logged once per CHANGE, not once per job: a line every job would drown the log it is meant to serve.
	// EVERY resolved read records its key, including the empty one, so "nothing staged" becoming "one package
	// staged" is the change it obviously is rather than a first read that logs nothing.
	const notePackageKey = (key) => {
		if (lastPackageKey !== null && key !== lastPackageKey) log("packages_stage_changed", { count: key === "" ? 0 : key.split(":").length });
		lastPackageKey = key;
	};
	// Issue #800: the name and version each path of the last good read stood for, so the rows a job's record names are the
	// read that chose its paths. Beside last-known-good, and replaced with it.
	let stagedRowByPath = new Map();
	// Issue #800: whether the set this returned says what is staged here, which the record needs before it calls a name absent. `readStageManifest` answers null
	// for a manifest that is not there and for one that does not read, and only the first is a stage with nothing in it: with no last-good set the second returns
	// [] too, and a package's real name would be recorded as one this host does not hold.
	let stageRead = true;
	const manifestIsAbsent = () => {
		try {
			statSync(join(config.globalPiDir, PACKAGES_SUBDIR, STAGE_MANIFEST));
			return false;
		} catch (error) {
			return error?.code === "ENOENT";
		}
	};
	const getPackagePaths = () => {
		if (!config.globalPiDir) return [];
		const staged = readStageManifest({ globalPiDir: config.globalPiDir });
		if (!staged) {
			if (lastGoodPackagePaths.length > 0) {
				log("packages_manifest_unreadable", { overlay: config.globalPiDir, keeping: lastGoodPackagePaths.length });
				return lastGoodPackagePaths;
			}
			notePackageKey("");
			stageRead = manifestIsAbsent();
			return [];
		}
		stageRead = true;
		const paths = containerPackagePaths(staged);
		notePackageKey(paths.join(":"));
		lastGoodPackagePaths = paths;
		stagedRowByPath = new Map(staged.packages.map((p) => [containerPackagePaths({ packages: [p] })[0], { name: p.name, version: p.version }]));
		return paths;
	};
	getPackagePaths.rowOf = (path) => stagedRowByPath.get(path) ?? null;
	getPackagePaths.stageRead = () => stageRead;
	// One read at boot, for the same log line the boot read always emitted, and to seed last-known-good.
	if (config.globalPiDir && !readStageManifest({ globalPiDir: config.globalPiDir })) log("packages_manifest_absent", { overlay: config.globalPiDir });
	getPackagePaths();

	// Issue #57. Published before the worker starts draining, so a peer that boots a moment later sees this
	// host rather than an empty fleet. The image identity rides the SAME preflight the job path uses -- one
	// inspect implementation, one format string -- called once here with an empty job, which resolves the
	// deployment default and trips none of the per-job label gates.
	//
	// The boot line and the registry may cache this where the GATE may not, and the distinction is the whole
	// argument: a gate that caches gives a WRONG DECISION when an operator builds or removes an image
	// mid-day, which is why `imagePreflight` is deliberately not memoised below. A heartbeat that caches
	// gives a STALE ROW, and nothing reads a row to decide anything.
	// ONE preflight instance, constructed once and shared: `start-wiring.test.mjs` pins that, and the
	// reason is the module's own -- the tag the preflight checked has to be the tag `docker run` is
	// handed, and two constructions are two chances for that to stop being true.
	// Issue #354: built only while `local` is blessed, since it IS local's (`docker image inspect`). Without `local` the
	// boot read below asks the default venue's own preflight instead, the one its jobs will be gated on.
	const imagePreflight = localBlessed ? makeImagePreflightFn({ image: config.jobImage }) : null;
	// Issue #1416: this host's egress lists, whether its proxies hold them, and what they refused (egress-wiring.mjs).
	egressSettle = async () => egressLists.settle?.();
	const egressLists = makeEgressWiringFn({ dir: process.cwd(), armed: config.egress, venueOf: (job) => resolveBackendName(job, config.backends[0]), proxy: config.egressProxy, bins: [...(localBlessed ? ["docker"] : []), ...(podmanBlessed ? ["podman"] : [])], projects: () => projects.current, triggersPath: onceTriggersFile, redis, host: config.workerName ?? null, log, now });
	// Issue #354: the podman bundle, built only while `podman` is blessed, from the SAME deployment inputs local's
	// runContainer is handed below (one image, one overlay, one forward list, one egress posture: a venue must not quietly
	// run a different job than the one configured), plus what only this venue reads: the cached `podman info` the boot
	// read above already asked, the floor its per-job observation preflight judges, the boot-built reaper, and the
	// process's identity and host files, through the same seams local's decisions read. Built HERE rather than beside
	// local's, because the boot image read just below asks the default venue's own preflight when that venue is podman.
	// Issue #1311: the model relay's folders are the deployment's, as the grant folders above are, so the relay and this worker mean the same ones.
	const modelRelayHost = { cwd: process.cwd(), port: config.modelRelay.port };
	const podmanBackend = podmanBlessed
		? makePodmanBackendFn({
				modelRelayHost,
				image: config.jobImage,
				hostEnv: env,
				egress: config.egress,
				egressProxy: config.egressProxy,
				// Issue #918: this runtime's grant folder in the deployment folder (the worker's working directory).
				grantsDir: grantsDirOf(process.cwd(), "podman"),
				jobEgress: egressLists.jobEgress,
				listsNeeded: egressLists.listsNeeded,
				openJobLog,
				...(openLiveTranscript ? { openLiveTranscript } : {}),
				...(openInboxRelay ? { openInboxRelay } : {}),
				...(openRunSpent ? { openRunSpent } : {}),
				globalPiDir: config.globalPiDir,
				allowGlobalExtensions: config.allowGlobalExtensions,
				packagePaths: getPackagePaths,
				mergeFloor: mergeFloorNow, // issue #1315: for a job that may propose a change to a protected file
				forwardEnv: config.forwardEnv,
				authFromPi: config.authFromPi,
				forgeHosts: { gitlab: config.gitlab?.apiUrl ?? null, forgejo: config.forgejo?.apiUrl ?? null, azure: config.azure?.orgUrl ?? null },
				// Issue #1023: the same count local's run function reports through.
				containerActivity,
				backendFloor: config.backendFloor,
				reap: backendReaps[PODMAN_BACKEND],
				// Issue #681: the budget's leftover listing, through the same seam local's takes.
				listJobContainers: listJobContainersFn("podman"),
				readInfo: podmanInfo,
				platform: jobUserIdentity.platform,
				euid: jobUserIdentity.euid,
				egid: jobUserIdentity.egid,
				fs: observationFs,
				home: jobUserIdentity.home,
				env,
				log,
			})
		: null;
	// Issue #458 (PR #463 round 2): on Podman 4.x with egress armed, the keeper read ONCE at boot through the bundle's own
	// preflight, bounded, and said as its own event with the whole sentence. A deployment that upgraded without re-running
	// `service install` or `up` has no keeper, and would otherwise learn it only from retried jobs. Only a warning: the
	// per-job preflight is the gate: once the keeper holds, the next job runs (under a proxy up longer than the grace,
	// 15 s, after the proxy's restart, which the job's retry message and doctor both ask for).
	if (podmanBackend && config.egress) {
		const readBootKeeper = () =>
			settleWithin(
				Promise.resolve()
					.then(() => podmanBackend.egressPreflight({}))
					.catch(() => ({})),
				BOOT_IMAGE_TIMEOUT_MS * 4,
				{},
			);
		let bootKeeper = await readBootKeeper();
		// Issue #476: a keeper whose only fault is its age is waited out, once and bounded (at most the minimum age plus
		// the margin), then judged again. A stack started together reads it under a second old (measured 0.5 to 0.8 s on
		// 4.9.3), and warning then was wrong every time; a keeper still young after the wait restarted in it, and is said.
		if (bootKeeper?.young && typeof bootKeeper.young === "object") {
			const waitMs = Math.min(Number.isFinite(bootKeeper.young.waitMs) ? bootKeeper.young.waitMs : 0, NETNS_KEEPER_MIN_AGE_MS + NETNS_KEEPER_YOUNG_MARGIN_MS);
			// Said as information, not a warning: the one line that shows a joint start was waited out, and for how long.
			log("netns_keeper_young_at_boot", { keeperAgeMs: bootKeeper.young.ageMs ?? null, waitMs });
			await sleep(Math.max(0, waitMs));
			bootKeeper = await readBootKeeper();
		}
		// Its own sentence (PR #463 round 3): the job-shaped one says "this job is retried", and at boot there is no job.
		if (typeof bootKeeper?.keeper === "string") log("netns_keeper_not_holding_at_boot", { reason: bootKeeper.keeperAtBoot ?? bootKeeper.keeper });
	}
	// Issue #684: the openshell bundle, while blessed. Its policy reads the same two sources the squid venues' proxy reads
	// and the MCP check reads (this folder's egress-allowlist.conf, a missing one admitting nothing, and the pickup's
	// endpoint snapshot, or the boot-loaded one where a job carries none); its reaper is the boot sweep's own.
	// ONE reader of this folder's egress-allowlist.conf for the MCP check and the openshell policy, so the two cannot
	// disagree about what the proxy admits. No allowlist here: every host outside a declared endpoint is unreachable,
	// which it is. Any other failure is the caller's to classify (a transient errno is retried).
	const readEgressAllowlist = () => {
		try {
			return parseAllowlist(readFileSync(join(process.cwd(), "egress-allowlist.conf"), "utf8"));
		} catch (error) {
			if (error?.code === "ENOENT") return [];
			throw error;
		}
	};
	// Issue #686 part 3: one option set, so the two modes cannot drift apart in anything but their mode (and their key in
	// the boot sweep's map, which holds one reaper for both).
	const readOpenshellEndpoints = () => modelEndpoints.current ?? [];
	const openshellOptions = (mode) => ({
		mode,
		image: config.jobImage,
		// Review round 1 (#714): the bind probe's empty source directory is made under the jobs dir.
		jobsDir: config.jobsDir,
		engine: config.openshell.engine,
		gateway: config.openshell.gateway,
		// Issue #1416: with the job's own hosts, and the blocks this venue has to leave out of its policy.
		readAllowlist: egressLists.allowlist,
		readBlocklist: egressLists.blocklist,
		readEndpoints: readOpenshellEndpoints,
		hostEnv: env,
		openJobLog,
		// Issue #686: the same opener the binding venues get, fed from the exec's stderr records, and the same inbox relay
		// opener, whose relay writes a steered job's messages as frames on the exec's stdin there (part 2).
		...(openLiveTranscript ? { openLiveTranscript } : {}),
		...(openInboxRelay ? { openInboxRelay } : {}),
		...(openRunSpent ? { openRunSpent } : {}),
		globalPiDir: config.globalPiDir,
		allowGlobalExtensions: config.allowGlobalExtensions,
		packagePaths: getPackagePaths,
		mergeFloor: mergeFloorNow, // issue #1315: for a job that may propose a change to a protected file
		forwardEnv: config.forwardEnv,
		authFromPi: config.authFromPi,
		forgeHosts: { gitlab: config.gitlab?.apiUrl ?? null, forgejo: config.forgejo?.apiUrl ?? null, azure: config.azure?.orgUrl ?? null },
		// Issue #1023: the same count local's run function reports through.
		containerActivity,
		reap: backendReaps[mode === "bind" ? OPENSHELL_BIND_BACKEND : OPENSHELL_BACKEND],
		log,
	});
	const openshellBackend = openshellCopyBlessed ? makeOpenshellBackendFn(openshellOptions("copy")) : null;
	const openshellBindBackend = openshellBindBlessed ? makeOpenshellBackendFn(openshellOptions("bind")) : null;
	// Every bundle this boot built beside local's, in registration order: podman, openshell, openshell-bind, then the
	// injected ones.
	const builtBackends = [...(podmanBackend ? [podmanBackend] : []), ...(openshellBackend ? [openshellBackend] : []), ...(openshellBindBackend ? [openshellBindBackend] : []), ...extraBackends];
	// BOUNDED, because `.catch()` cannot rescue a promise that never settles: `runDocker` resolves only on
	// the child's `close` or `error` and has no timeout of its own, so a wedged daemon would hang boot
	// here. This read is a nicety -- a digest for the boot line and the registry -- and a nicety may
	// never be able to stop a worker starting. The per-JOB preflight keeps its unbounded wait, where a
	// wedged daemon is the job's problem and the 30-minute job timeout already covers it.
	// Without `local` (issue #354) the default venue's own preflight, under the same bound and the same swallow: a
	// nicety that throws synchronously must not stop a boot either, hence the `then`. None at all reads as no digest.
	const defaultVenueImageRead = () => {
		const read = builtBackends.find((b) => b?.name === config.defaultBackend)?.imagePreflight;
		return Promise.resolve()
			.then(() => (typeof read === "function" ? read({}) : {}))
			.then((answer) => answer ?? {})
			.catch(() => ({}));
	};
	const bootImage = await settleWithin(imagePreflight ? imagePreflight({}).catch(() => ({})) : defaultVenueImageRead(), BOOT_IMAGE_TIMEOUT_MS, {});
	// Issue #341: say it at boot, not only as a refusal on every job. The deployment's default image cannot run as
	// this worker's uid on this daemon, so every local job that uses it will be refused pre-spend.
	if (bootDecision?.mode === "worker" && bootImage.ok) {
		const planned = resolveImageUser(bootDecision, { capabilities: bootImage.capabilities ?? [], euid: jobUserIdentity.euid, egid: jobUserIdentity.egid, socket: bootJobUser?.socket ?? null });
		if (planned.refused === "job-image-any-uid-unsupported") log("job_image_any_uid_unsupported", { image: config.jobImage });
		else if (planned.refused) log("job_user_group_refused", { cause: planned.cause });
		if (planned.user && config.forwardEnv.includes("HOME")) log("forward_env_home_overridden", { reason: "HOME is set beside --user" });
	}
	// Issue #354: the same boot sentence for a podman DEFAULT venue, whose image was read from this account's own store
	// just above. Only as the default: with `local` the default, `bootImage` is docker's copy of the tag, which says
	// nothing about the one in the podman store. `backend` names the venue, since `local`'s lines carry none.
	if (config.defaultBackend === PODMAN_BACKEND && bootPodmanDecision?.mode === "worker" && bootImage.ok) {
		const planned = resolvePodmanImageUser(bootPodmanDecision, { capabilities: bootImage.capabilities ?? [], euid: jobUserIdentity.euid, egid: jobUserIdentity.egid });
		if (planned.refused === "job-image-any-uid-unsupported") log("job_image_any_uid_unsupported", { image: config.jobImage, backend: PODMAN_BACKEND });
		else if (planned.refused) log("job_user_group_refused", { cause: planned.cause, backend: PODMAN_BACKEND });
		if (planned.user && config.forwardEnv.includes("HOME")) log("forward_env_home_overridden", { reason: "HOME is set beside --user", backend: PODMAN_BACKEND });
	}
	// Resolved once: `Intl` is not free, and this value cannot change without a restart.
	const hostTz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
	const endpointSlots = makeInFlight();
	const endpointStatusNow = () => endpointStatusFields(modelEndpoints.current, endpointSlots, config.workerNameDeclared);
	const registry = makeHostRegistryFn({ redis, name: config.workerName, log, seen: typeof redis?.eval === "function" ? (name, jobs) => markSeen(redis, name, jobs) : null });
	const retainedNow = makeSandboxTelemetry({ list: () => listSandboxesFn({ sandboxDir: config.sandboxDir, throwOnReadFailure: true }), deadline: sandboxDeadline, retentionHours: config.sandboxRetentionHours, canOpen: (manifest) => !sandboxSyncRefusal({ jobId: manifest.jobId, manifest, blessed: config.backends }), now, log });
	// Issue #596, phase 2: one integer of the host budget's snapshot for the beat, or "" before the worker exists.
	const snapshotField = (key) => {
		const snap = worker?.hostBudget?.snapshot?.();
		return Number.isSafeInteger(snap?.[key]) ? String(snap[key]) : "";
	};
	// Issue #1136: one integer of what this host's residents reserve from its budget (the snapshot's `residents`), or "".
	const residentField = (key) => {
		const value = worker?.hostBudget?.snapshot?.()?.residents?.[key];
		return Number.isSafeInteger(value) ? String(value) : "";
	};
	// Issue #599, phase 2: the jobs this host runs now and its budget's orphans, oldest first, as the row's two fields
	// (`live-jobs.mjs`). Without a budget there is no ledger, so no orphan, and the list is the in-flight map alone.
	const liveJobsNow = () => {
		const read = (fn) => {
			try {
				return fn() ?? [];
			} catch {
				return [];
			}
		};
		return liveJobsFields(liveJobsOf({ defaultVenue: config.defaultBackend, running: read(() => worker?.runningJobs?.list?.()), budgetEntries: read(() => worker?.hostBudget?.entries?.()) }));
	};
	// Issue #310: the free provider-credential gate (the processor's `checkProviderCredential`, whose wiring below says why
	// it is bound from exactly the values the container builder is handed). Defined here, before the registry's first beat,
	// because the beat's `credProviders` asks it too (issue #1155), as an ordinary job carrying no secret.
	const checkProviderCredential = (job, { modelEndpoints = null, secrets = null } = {}) => {
		const legacy = () => {
			try {
				resolveProviderCredential({ provider: job.provider, hostEnv: secrets === null ? env : { ...env, ...secrets }, authFromPi: config.authFromPi, forwardEnv: job.answerDraft || job.taskDraft || job.fixDraft || job.watch || job.questionGrouping || job.modelPoolCheck || job.council ? [] : config.forwardEnv, modelEndpoints });
				return { ok: true };
			} catch (error) {
				// Only OUR determinate refusal. Anything else (a bug here, an fs fault the module does not model)
				// must not become a policy refusal on the operator's issue: it rethrows into runJob's catch, which
				// classifies it the way it always did.
				// Issue #503: a transient overlay read at this pickup is no verdict; the processor retries it as infra.
				if (error?.piDispatchTransient === true) return { ok: false, unavailable: error.code ?? "unreadable" };
				if (error?.piDispatchConfig !== true) throw error;
				return { ok: false, message: error.message };
			}
		};
		// Issue #967: a run secret declaring the main provider's own key is the credential, and the host is not asked.
		// Before the resolver (`secrets === null`) the declared NAME is the answer, since no value exists yet and the
		// resolver refuses an empty one on its own (`secret-unresolved`). After it, only a non-empty value passes, and
		// an empty one refuses: the host's key never stands in for a secret the trigger declared. `declared` rides the
		// verdict so the processor can hand the name on to the resolver and the container, the only two places that
		// act on it. Below the managed branch, so a provider bound to a subscription is never declared.
		// A subscription token in the API-key variable is refused as well, by pi's own value test (`isOAuthTokenValue`):
		// pi would send it as a subscription login, which the worker refuses from auth.json and at setup and never
		// spends for an unattended job. The same gate judges an auxiliary provider's declared API-key variable, so a token
		// there is refused too; an auxiliary provider's OAuth or bearer variable is not this gate's to judge: the secret
		// resolver refuses it by name first (issue #999, `reservedAuxiliaryNames`).
		const unmanaged = () => {
			const declared = declaredProviderKey(job, { forwardEnv: config.forwardEnv });
			if (declared === null) return legacy();
			if (secrets === null) return { ok: true, declared };
			const value = Object.hasOwn(secrets, declared) ? secrets[declared] : undefined;
			if (typeof value !== "string" || value === "") return { ok: false, message: `the declared run secret ${declared} has no value for provider ${job.provider}` };
			if (isOAuthTokenValue(job.provider, value)) return { ok: false, message: `the declared run secret ${declared} holds a subscription token, not an API key, for provider ${job.provider}` };
			return { ok: true, declared };
		};
		return subscriptions ? subscriptions.auth.check(job.provider, { login: loginOf(job, job.provider) }).then((checked) => checked.managed ? checked : unmanaged()) : unmanaged();
	};

	// Issue #1155: the capability tokens of the default venue's job image as a preflight last read them, published for the
	// console's model role edit preview: the boot read's, then what every job's preflight on this venue and this image read
	// off its label (`noteDefaultImage`, on the processor's preflight below), a pass's tokens or a capability refusal's
	// `declared` alike (`declaredCapabilities`). So a re-pulled image shows within a beat of the next job checked on it; a
	// host that checks no job keeps its last read. Null (published "") until one is read.
	let defaultImageCaps = declaredCapabilities(bootImage);
	const noteDefaultImage = (job, answer) => {
		const read = declaredCapabilities(answer);
		const own = answer?.fromJob === true || (job?.image !== undefined && job.image !== config.jobImage);
		if (read !== null && !own && resolveBackendName(job, config.defaultBackend) === config.defaultBackend) defaultImageCaps = read;
		return answer;
	};
	// Issue #1155: the providers this host holds a usable credential for without a job's own secret, for the same preview:
	// each provider a job can name (pi's builtin catalog's and the overlay models.json's) asked of the gate above as an
	// ordinary job with no secret, so a subscription-managed provider and one this host's environment, pi login or a keyless
	// endpoint answers for count, and nothing else does. That reads auth.json and the subscription policy once per provider,
	// so it runs at most once per `CRED_PROVIDERS_MS`, off the beat, and the beat publishes the last answer. A gate that
	// cannot decide just then (a transient read, a fault) keeps the last answer whole; before one there is none (""), never
	// a guess.
	let credProviders = null;
	// Of those, the ones a subscription answers for (issue #1311: their login never goes to the model relay).
	let managedProviders = [];
	let credProvidersAt = null;
	let credProvidersRun = null;
	const refreshCredProviders = () => {
		if (credProvidersRun !== null || (credProvidersAt !== null && Number(now()) - credProvidersAt < CRED_PROVIDERS_MS)) return;
		credProvidersAt = Number(now());
		credProvidersRun = (async () => {
			const models = readOverlayModels(config.globalPiDir);
			const snapshot = { endpoints: modelEndpoints.current ?? [], models };
			const providers = [...new Set([...piProviders(), ...Object.keys(models?.providers !== null && typeof models?.providers === "object" ? models.providers : {})])];
			const managed = [];
			const held = await heldProviders(providers, async (provider) => {
				const answer = await checkProviderCredential({ provider }, { modelEndpoints: snapshot });
				if (answer?.managed === true) managed.push(provider);
				return answer;
			});
			if (held !== null) [credProviders, managedProviders] = [held, managed];
		})()
			.catch(() => {})
			.finally(() => {
				credProvidersRun = null;
			});
	};
	refreshCredProviders();
	let agentRuntime = null;
	const agentStandings = makeAgentStandings({ runtime: () => agentRuntime, now });
	const relayNow = makeRelayTelemetry({
		...modelRelayHost, setting: config.modelRelay.setting, serves: config.egress && (localBlessed || podmanBlessed), env, provider: config.provider, model: config.model,
		logins: () => ({ held: credProviders, managed: managedProviders }), overlayModels: () => readOverlayModels(config.globalPiDir),
	});
	// NOT awaited, and that is load-bearing rather than an optimisation. `makeRedisClient` sets
	// `maxRetriesPerRequest: null` -- required for BullMQ's blocking connections -- which means a command
	// issued against an unreachable server QUEUES FOREVER instead of rejecting. Awaiting the first beat
	// would therefore hang boot indefinitely on a deployment whose Valkey is down, turning a telemetry
	// keyspace into a boot dependency. The registry is never on a decision path, so a worker that comes
	// up before its own row does is correct: the row appears when Valkey does.
	void registry.start({
		version: WORKER_VERSION,
		// Bound to THIS registry generation, not another Date.now sample. Before construction the first beat is unknown.
		consumers: (facts) => worker?.consumerSupervisor?.snapshot(facts.startedAt) ?? "",
		image: config.jobImage,
		imageDigest: bootImage.imageDigest ?? "",
		// Issue #1193: what a resident's entry can pin this host's job image by, for the console to fill in.
		imageRepoDigests: Array.isArray(bootImage.repoDigests) && bootImage.repoDigests.length > 0 ? JSON.stringify(bootImage.repoDigests) : "",
		piVersion: bootImage.piVersion ?? "",
		// A thunk, because the spec says this row carries the LIVE slot count and the overlay can lower it
		// mid-run through `dispatch_set`. A literal here would publish the boot value forever.
		concurrency: () => worker?.concurrency ?? bootConcurrency,
		pid: process.pid,
		// Whether this host DRAINS a queue of its own. Every worker publishes a row; only a host that declared
		// a name has somewhere for routed work to go, and a reader must not invent a queue for one that has not.
		routes: config.workerNameDeclared,
		// Issue #1762: the name it signs in to Valkey under where it has a password of its own, so taking it off ends that one alone.
		valkeyUser: ownValkeyUser(valkey.url) ?? "",
		// What this host can serve that another might not (issue #57, `OQ-032`): the secret and wait profiles
		// it has declared. NAMES only, never the resolver paths behind them -- a path is PII on Windows and
		// operator topology everywhere, and the receiver only needs to know WHICH host, not what it runs.
		//
		// Recomputed per beat rather than frozen at boot, for the reason the digest is: a host that gains a
		// profile on restart must start attracting that work within one beat, and one that loses it must stop.
		//
		// Issue #704: the secret half is the profiles this host would RESOLVE, not only the env-declared ones. The
		// overlay is read here each beat (without a log, `fpUsd`'s reason), so a profile declared in the panel is
		// advertised within one beat of the write when its resolver sits inside PI_SECRET_RESOLVER_ROOTS, and
		// never when it does not. A name declared in both sources makes this host refuse every secrets job, so it
		// then advertises no secret profile at all. An overlay the job path refuses advertises the env profiles,
		// the row it always published; every job on such a host refuses as settings-overlay-invalid anyway.
		//
		// Issue #1321: and the venues it blesses, the labels a person gave it (the overlay again, so a changed label moves
		// work within a beat) and its architecture as its default venue's runtime says it, absent until that has answered.
		caps: () => {
			// `resolveSettings`, the job path's own rule (getSettings): an overlay that refuses every job as
			// settings-overlay-invalid, by its own validation or by the merged dollar rule, contributes no profile.
			const read = readOverlay(settingsFile);
			const settings = resolveSettings(config, read);
			const served = servableSecretProfiles({ envProfiles: config.secretProfiles, overlayProfiles: settings.invalid ? {} : (settings.secretProfiles ?? {}), roots: config.secretResolverRoots, realExecutablePath: realExecutable });
			return serializeCaps(capabilityTokens({ secretProfiles: served.ambiguous ? {} : served.profiles, waitProfiles: config.waitProfiles, backends: config.backends, labels: heldLabels({ labels: read.overlay?.hostLabels, arch: hostArch.current() }), healthProbes: config.healthProbes, logins: keptLogins.look() }));
		},
		// Issue #1321: the line a person wrote about this machine, "" for none: the one operator text the content rule admits.
		description: () => readOverlay(settingsFile).overlay?.hostDescription ?? "",
		// Issue #1155: the image's capability tokens and the credentialed providers, names only (`hostNamesField`), "" while
		// unknown. Thunks, so a re-read image or a key added to the environment shows within a beat (a minute for the keys).
		imageCaps: () => hostNamesField(defaultImageCaps, "capability"),
		// Issue #1293 (INT-HOST-REQUESTS): the host-request contract version this worker answers, "" where its `.env` sets
		// PI_HOST_REQUESTS=0; and the NAMES of the `.env` keys changed since it started, "[]" for none, "" while unknown.
		hostRequests: config.hostRequests ? HOST_REQUESTS_VERSION : "",
		// Issue #1293 (PR 5): the public half of this host's seal key and its id, "" for none; never the private key.
		sealKey: sealLoaded?.key?.sealKey ?? "",
		sealKeyId: sealLoaded?.key?.keyId ?? "",
		restartNeeded: () => {
			const names = restartWatch?.names() ?? null;
			return names === null ? "" : hostNamesField(names, "envKey");
		},
		// Issue #1632: four settings this worker runs with, from a closed list. A value: its config is read once, when it starts.
		plainSettings: plainSettingsField(config),
		credProviders: () => (refreshCredProviders(), hostNamesField(credProviders, "provider")),
		// The host's IANA zone, because a cron PATTERN carries none: `triggers.json` has no `tz` field and
		// BullMQ hands the pattern to cron-parser with no zone, so it resolves in each worker's LOCAL time.
		// On one host that is exactly what an operator means; on two in different zones the same pattern is
		// two different instants, and nothing anywhere says so. Published now so a later slice can refuse.
		tz: hostTz,
		// The cron fingerprint rides every beat from the LIVE ref, so a peer always compares against what
		// this host believes now rather than what it believed at boot. `null` means abstain: cron disabled
		// here is no opinion at all, and such a host must never be able to disagree with one that has one.
		fpCron: () => cronFingerprint(authoredCron(config), { tz: hostTz }) ?? "",
		cronCount: () => schedules.current.length,
		// Issue #1359 (row 11): where this host's triggers file is a copy a console made, the digests of the file that copy kept
		// and of the copy (`before:copy`), so a console offers Put back where a person looks later; "" for none.
		putBack: () => putBackField(keptPutBack(config.triggersFile)),
		// Issue #1895: that its runs get what their task was given, and whether it keeps the files. A console sends none while a live worker says nothing.
		// One whose store of such files is not there says that it keeps none, which the page of a task with a file on it shows.
		given: () => givenFiles.word(),
		// Issue #1264: `[]` where the file cannot be read too, which its own lines say; "" would read as a worker from before.
		mcpSignIns: () => { try { return mcpSignInsField(mcpAuth?.status() ?? []); } catch { return "[]"; } },
		// Issue #1843: whether a job of an agent that is not pi could start here, "" until it was looked at.
		agentJobs: () => agentJobsField(agentStandings()),
		// Issue #501 part 6: a fingerprint of the dollar caps this host judges the SHARED dollar counters against (the four
		// settings as a job resolves them, and the scoped-limits dollar rows), so doctor can name two hosts that would
		// admit different jobs against one counter. A thunk for `fpCron`'s reason: the overlay and the scoped-limits file
		// change without a restart. Read without a log, so an invalid overlay is not logged on every beat (each job
		// logs it already). With an invalid overlay it hashes the env values, the slot count's fallback above; such a
		// host refuses every job (settings-overlay-invalid) until the file is fixed. The env list rides along: it decides
		// which model rows a job without its own list reserves in.
		fpUsd: () => {
			const settings = resolveSettings(config, readOverlay(settingsFile));
			return usdFingerprint(settings.invalid ? config : settings, scopedLimits.current, config.allowedModels);
		},
		// Issue #499 part C: a fingerprint of the LIVE projects (ids and member hashes, never a name), so doctor can name a
		// host whose projects.json differs. Each host resolves its own jobs' project from its own copy, while the project
		// rows' counters are shared, so two copies put one repo in two projects. A thunk, so a live edit shows in one beat.
		fpProjects: () => projectsFingerprint(projects.current),
		// Issue #504 part B: the digest of this host's live envelope (`envelopeDigest`, 16 hex, never a value), so doctor can
		// name a host whose envelope differs; such a host refuses governed jobs as `envelope-mismatch`. `none` without one.
		fpEnvelope: () => envelope.digest ?? NO_ENVELOPE_FINGERPRINT,
		// Issue #596: the highest scoped-limits version this build reads, so doctor can name a worker that would keep its
		// last good file (so no size and no later edit to the file applies on it) once the file is version 3. An integer.
		limitsVersion: SCOPED_LIMITS_VERSION,
		// Issue #761 (DES-STORE-VERSION-WHEN-NEEDED): the highest version this build reads of the settings overlay, the pause
		// windows file, the triggers file and a queued job's data, integers, on `limitsVersion`'s model: only doctor reads
		// them, to name a peer that would defer (or, from before these fields, misread) what this host's files now need.
		settingsVersion: SETTINGS_VERSION,
		// Issue #1717: that its scripts hear the two switches for the whole deployment, so the console can name a machine whose do not.
		notifySwitch: NOTIFY_SWITCH_VERSION,
		pauseWindowsVersion: PAUSE_WINDOWS_VERSION,
		triggersVersion: TRIGGERS_FILE_VERSION,
		jobDataVersion: JOB_DATA_VERSION,
		// Issue #596, phase 2: this host's budget and what its jobs hold against it, integers (MiB and hundredths of a CPU),
		// `off` for a budget switched off and "" while unknown, so doctor and a forge job's never-fits check can read which
		// host a size fits on. Thunks over the worker's one budget, so every beat says what is held now.
		sandboxes: () => retainedNow().sandboxes,
		sandboxesMore: () => retainedNow().sandboxesMore,
		sandboxRetentionHours: () => retainedNow().sandboxRetentionHours,
		budgetFrom: () => { const value = parseBudgetFrom(worker?.hostBudget?.detail?.()); return value ? JSON.stringify(value) : ""; },
		cpuReserve: () => JSON.stringify(parseCpuReserve(cpuReserve.states?.()) ?? []),
		budgetMemMiB: () => budgetField(worker?.hostBudget?.current().memMiB ?? null),
		budgetCpuCenti: () => budgetField(worker?.hostBudget?.current().cpuCenti ?? null),
		usedMemMiB: () => snapshotField("usedMemMiB"),
		usedCpuCenti: () => snapshotField("usedCpuCenti"),
		heldMemMiB: () => snapshotField("heldMemMiB"),
		heldCpuCenti: () => snapshotField("heldCpuCenti"),
		budgetRunning: () => snapshotField("running"),
		// Issue #1136: what the residents assigned to this host reserve, already off `budgetMemMiB` and `budgetCpuCenti`,
		// and how many reserve it, integers ("" before the worker exists), so the console's host page and Fleet say what
		// residents take from the budget jobs are admitted against.
		residentMemMiB: () => residentField("memMiB"),
		residentCpuCenti: () => residentField("cpuCenti"),
		residentCount: () => residentField("count"),
		// Issue #599, phase 2: the jobs waiting for the budget ("" without one), and the jobs this host runs now: `jobs` is
		// JSON of at most 32 `{ id, p, m, c, at, o? }` (job id, project id or null, size integers, admission millis, 1 for an
		// orphan), oldest first, `jobsMore` how many are not listed. Ids and integers only (live-jobs.mjs says why that
		// meets the content rule). Each thunk builds the list again; the beat reads every thunk with no await between, so
		// the two agree. "" before the worker exists.
		waiters: () => snapshotField("waiters"),
		jobs: () => (worker ? liveJobsNow().jobs : ""),
		jobsMore: () => (worker ? liveJobsNow().jobsMore : ""),
		endpointsVersion: ENDPOINT_STATUS_VERSION,
		endpointsStartedAt: endpointStatusNow().endpointsStartedAt,
		endpoints: () => endpointStatusNow().endpoints,
		endpointsMore: () => endpointStatusNow().endpointsMore,
		budgetHolds: () => snapshotField("holds"),
		budgetOrphans: () => snapshotField("orphans"),
		// whether the boot listing of the job containers left from before this worker started has been read
		// (`listed`); until a venue's is, the worker admits no job on it (`unlisted:<venue>[,<venue>]`, gate round 2 of
		// phase 2), and doctor names the venues. "" before the worker exists.
		budgetSeed: () => {
			const snap = worker?.hostBudget?.snapshot?.();
			if (typeof snap?.seeded !== "boolean") return "";
			return snap.seeded ? "listed" : `unlisted:${(snap.unseeded ?? []).join(",")}`;
		},
		// Issue #1311: this machine's model relay (`model-relay-field.mjs`), and whose GitHub login its jobs get.
		modelRelay: () => relayNow(),
		githubLogin: () => forges.github?.auth?.source ?? "",
		// Issue #1416: whether each runtime's proxy holds the egress lists and records what it refuses, in fixed words.
		egressLists: () => egressLists.field(),
		egressAnySite: () => egressLists.anySiteField?.(),
		// Issue #712: the venues this host blesses (the first is its default), its floor and its OpenShell engine and
		// gateway word, for the console's and the panel's Venues view (`hostBackendsField`: names and fixed words only).
		// A value, not a thunk: every part is boot configuration or the boot's gateway read, none changes without a restart.
		backends: hostBackendsField({ backends: config.backends, backendFloor: config.backendFloor, openshellEngine: config.openshell?.engine ?? null, gatewayWord: openshellGatewayWord }),
	});


	// `local`'s two optional preflights (issue #354: they were `deps` closures, and are now the bundle's own members,
	// dispatched per venue by the registry). Bodies unchanged.
	//
	// Issue #278: the docker endpoint read AGAIN before each job's spend, because a `docker context use`
	// after boot redirects every later job, and a preflight that answered once at boot would give a
	// wrong decision all day (the image preflight is not cached for the same reason). Only for a venue
	// whose declaration is observation-gated on it, and only a refusal under a floor that needs it.
	// Issue #345: the runtime observations come from the same per-job read, in the same place: the facts the job user is
	// decided from (cached per endpoint state, so no second daemon call) and this host's Podman files, re-read per job
	// because an operator creating the empty mounts.conf override must not need a restart.
	const localObservationPreflight = async (job) => {
		const venue = resolveBackendName(job, config.defaultBackend);
		if (Object.keys(backendFor(venue)?.observedBy ?? {}).length === 0) return { ok: true };
		const endpoint = await resolveDockerEndpointFn();
		const state = dockerEndpointState(endpoint);
		if (state !== endpointSeen) {
			endpointSeen = state;
			logDockerEndpoint(log, endpoint, { changed: true });
		}
		// The endpoint refusal FIRST, from the CLI's own configuration only, as boot does: a floor that distrusts this
		// endpoint must not wait on, or send the CLI's own TLS client credentials to, the daemon behind it.
		const endpointArgs = {
			backends: [venue],
			backendFloor: config.backendFloor,
			observations: { [DOCKER_ENDPOINT_LOCAL]: endpoint.local === true },
			evidence: { [DOCKER_ENDPOINT_LOCAL]: dockerEndpointEvidence(endpoint) },
			only: [DOCKER_ENDPOINT_LOCAL],
		};
		const [endpointRefusal] = observationRefusals(endpointArgs);
		if (endpointRefusal) {
			if (endpoint.local === null && endpoint.transient) return { unavailable: true, reason: endpoint.reason };
			return { refused: true, message: endpointRefusal, observations: [DOCKER_ENDPOINT_LOCAL] };
		}
		budgetEndpoint = { endpoint, key: state };
		const jobUser = await resolveJobUser({ endpoint, key: state });
		const unit = await readRootfulService({ endpoint, daemon: jobUser.daemon, readService: readPodmanServiceFn });
		// One read of each host path for this job's two checks (`onceFs`, gate round 3 of PR #473), fresh per job.
		const jobFs = onceFs(observationFs);
		const observed = observeHost({ endpoint, daemon: jobUser.daemon, fs: jobFs, unit, env, memory: rootfulMemory });
		if (runtimeObservationKey(observed) !== runtimeObservedSaid) {
			runtimeObservedSaid = runtimeObservationKey(observed);
			log("runtime_observed", { daemonAppliesBounds: observed.observations.daemonAppliesBounds, runtimeAddsNoMounts: observed.observations.runtimeAddsNoMounts, changed: true });
		}
		// Issue #448: rootful Podman's containers.conf, per job and before any spend, re-read every time because removing a
		// key must need no worker restart (only the Podman service's). Handed back as the podman venue's refusal is
		// (`podmanConfRefused`, `rootful: true`), ahead of the floor: it is what the venue IS on this host, and the processor
		// returns it before the image preflight. Nothing is read where the daemon is not rootful Podman on this host.
		const rootful = await observeRootfulConf({ endpoint, daemon: jobUser.daemon, fs: jobFs, readService: readPodmanServiceFn, env, unit, memory: rootfulMemory });
		sayRootfulUnread(rootful);
		if (rootful?.refusal) return { ok: true, endpoint, jobUser, podmanConfRefused: rootfulRefused(rootful.refusal) };
		const args = {
			backends: [venue],
			backendFloor: config.backendFloor,
			observations: observed.observations,
			evidence: { [DOCKER_ENDPOINT_LOCAL]: dockerEndpointEvidence(endpoint), ...observed.evidence },
		};
		const [refusal] = observationRefusals(args);
		if (!refusal) return { ok: true, endpoint, jobUser };
		const missed = [...new Set(unobservedFloor(args.backends, args.backendFloor, args.observations).map((m) => m.observedBy))];
		if (observationRefusalIsTransient(args)) return unavailableFor(observed, missed[0]);
		return { refused: true, message: refusal, observations: missed };
	};
	// Issue #452, gate round 5: the runtime each local job was admitted on, by job id, taken (and forgotten) by that job's
	// teardown. Bounded: a job refused after its job-user preflight never reaches a teardown, so the oldest entries go first.
	const admittedRuntimes = new Map();
	const ADMITTED_RUNTIMES_MAX = 1000;
	const recordAdmittedRuntime = (job, runtime) => {
		if (job?.id === undefined || runtime === undefined) return;
		admittedRuntimes.delete(job.id);
		admittedRuntimes.set(job.id, runtime);
		while (admittedRuntimes.size > ADMITTED_RUNTIMES_MAX) admittedRuntimes.delete(admittedRuntimes.keys().next().value);
	};
	const takeAdmittedRuntime = (job) => {
		const runtime = admittedRuntimes.get(job?.id);
		admittedRuntimes.delete(job?.id);
		return runtime;
	};
	// Issue #341: the job user, for a job on the `local` venue only (its containers are this host's docker
	// CLI's). The endpoint is the one `observationPreflight` just read, so one job's two decisions agree.
	const localJobUserPreflight = async (job, { capabilities = [], observed } = {}) => {
		const venue = resolveBackendName(job, config.defaultBackend);
		if (venue !== DEFAULT_BACKEND) return { user: null, home: null };
		const endpoint = observed?.endpoint ?? (await resolveDockerEndpointFn());
		if (!observed?.jobUser) budgetEndpoint = { endpoint, key: dockerEndpointState(endpoint) };
		const admittedOn = observed?.jobUser ?? (await resolveJobUser({ endpoint, key: dockerEndpointState(endpoint) }));
		const { decision, socket, facts } = admittedOn;
		// Issue #452, gate round 5: the runtime THIS job is admitted on, recorded per job for its teardown's detach gate. The
		// resolver's cache is per endpoint state and moves when the endpoint does, so reading it at teardown could hand a
		// job the answer of another endpoint's daemon.
		recordAdmittedRuntime(job, admittedOn?.daemon?.answered ? runtimeFromFacts(admittedOn.daemon) : undefined);
		if (jobUserLogKey(decision) !== jobUserSaid) {
			jobUserSaid = jobUserLogKey(decision);
			log("job_user", { mode: decision.mode, user: decision.user, cause: decision.cause, reason: decision.reason });
		}
		const chosen = resolveImageUser(decision, { capabilities, euid: jobUserIdentity.euid, egid: jobUserIdentity.egid, socket });
		// Issue #355: whether this job's own mounts carry `:Z`, from the SAME facts and endpoint the user was decided
		// from, so one job's two answers cannot come from two reads. Only on a path that runs (a refusal or an
		// undecidable daemon runs nothing), and only when true: every host this does not apply to keeps the answer
		// shape, and so the argv, it had before.
		if (chosen.refused || chosen.unavailable) return chosen;
		// Issue #596: the daemon's CPU count from that same read, for the job's `--cpus` ceiling. Absent when it did not say.
		// Beside it, the size flags the same daemon said it drops (SwapLimit or CPUShares false), which the job logs.
		const unenforced = unenforcedSizeFlags(facts);
		const counted = Number.isSafeInteger(facts?.hostCpus) ? { ...chosen, hostCpus: facts.hostCpus } : chosen;
		const sized = unenforced.length > 0 ? { ...counted, unenforced } : counted;
		return relabelsPrivateMounts(facts, endpoint, jobUserIdentity.platform) ? { ...sized, relabel: true } : sized;
	};

	// #227: WHERE this job's container runs. The three functions that decide whether a container may start and
	// then start it -- two pre-spend gates and the launcher -- bundled into one value with a completeness
	// check, so the set has a name instead of being three unrelated `deps` keys. Byte-identical to passing them individually -- the same three functions reach the same three keys,
	// built from the same config, behind the same injectable factories -- and this is the seam a second
	// backend is selected at once there is one to select.
	//
	// Assigned key by key below rather than spread, because the bundle also carries `name` and `declares`,
	// and `deps` is the processor's namespace: a spread would put a backend's name into it under a key the
	// processor is free to mean something else by.
	//
	// Issue #354: built ONLY while `local` is blessed. Built unconditionally, as it was while PI_BACKENDS had to include
	// it, it would be a registered venue this deployment never chose, whose reaper the boot map must then carry and
	// whose reads spawn `docker` on a host that may have none. The two optional preflights ride on the bundle rather
	// than through `makeLocalBackend`, whose completeness check treats every member it takes as required.
	const localBackend = localBlessed
		? {
				...makeLocalBackend({
					// #227. The two the earlier slices deferred, now real seams. `reap` keeps its tri-state: the boot
					// sweep below only sweeps this host's scope claims once the reaper has PROVEN this host holds no
					// job containers, and an unproven answer must never free a slot.
					stopContainer: makeStopContainer(),
					reap: backendReaps[DEFAULT_BACKEND],
					// Issue #681: the host budget's leftover listing rides on the bundle, so the boot seed asks each venue its own.
					listJobContainers: listJobContainersFn("docker"),
					// One deployment default, two consumers, adjacent by construction: the preflight that refuses a missing
					// image BEFORE the budget slot, and the factory that puts it in the argv. Both resolve a trigger's own
					// `run.image` through the same resolveJobImage, so the image that was checked is the image that runs.
					// Nothing is memoised (see its construction above): `docker image inspect` costs ~tens of ms against a
					// container run of minutes, and a cache would be wrong in both directions -- an operator who builds the
					// image mid-day would stay refused, one who removes it would stay admitted. Contrast the staged-package
					// manifest, correctly read once at boot because it is deploy-time state under a :ro mount.
					imagePreflight,
					// REQ-EGRESS-ALLOWLIST, and built here for the same reason the image preflight is: one deployment
					// value, one place, so the gate that checks the proxy and the runner that attaches to its network
					// cannot disagree about which proxy is meant. Nothing is memoised here either -- an operator who
					// starts the proxy mid-day must not stay refused, and one who stops it must not stay admitted.
					// Unarmed it spawns nothing at all, so a deployment without a policy pays for none of this.
					egressPreflight: makeEgressPreflightFn({ proxy: config.egressProxy, armed: config.egress, listsNeeded: egressLists.listsNeeded, held: egressLists.jobEgress.held, helperOld: egressLists.jobEgress.helperOld }),
					runContainer: makeRunContainerFn({
						modelRelayHost,
						image: config.jobImage,
						hostEnv: env,
						egress: config.egress, // REQ-EGRESS-ALLOWLIST: the per-job network and the proxy variables
						egressProxy: config.egressProxy,
						// Issue #918: the Docker proxy's grant folder in the deployment folder (the worker's working directory).
						grantsDir: grantsDirOf(process.cwd(), "docker"),
						jobEgress: egressLists.jobEgress,
						openJobLog,
						openLiveTranscript, // issues #643 and #644: null when PI_LIVE_TRANSCRIPTS=0 and PI_RUN_PROGRESS=0 (and no Valkey client, #646)
						openInboxRelay, // issue #646: the steer inbox relay, null without a Valkey client
						openRunSpent, // issue #1603: what a run at work has spent, null without a Valkey client
						globalPiDir: config.globalPiDir, // REQ-GLOBAL-PI-OVERLAY: :ro overlay mount when configured
						allowGlobalExtensions: config.allowGlobalExtensions,
						// REQ-GLOBAL-PI-OVERLAY: staged package paths; every job receives them unless its trigger set
						// packages:false. A RESOLVER, not the array: the factory is still constructed exactly once, only
						// the value it reads became a call, so a re-stage takes effect on the next job without a restart.
						packagePaths: getPackagePaths,
						mergeFloor: mergeFloorNow, // issue #1315: for a job that may propose a change to a protected file
						forwardEnv: config.forwardEnv,
						authFromPi: config.authFromPi, // source the provider key from ~/.pi/agent/auth.json when env has none
						// Self-hosted instance URLs, keyed by forge. A MAP rather than one scalar per forge: the table says
						// which variable each lands in, so a forge with no self-hosted concept simply has no entry, and
						// adding one does not widen this signature again.
						forgeHosts: { gitlab: config.gitlab?.apiUrl ?? null, forgejo: config.forgejo?.apiUrl ?? null, azure: config.azure?.orgUrl ?? null },
						// Issue #452, gate round 4: the teardown's detach gate uses the `docker info` facts this job was admitted
						// on (the job-user resolver's cached answer), never a fresh read, which on Docker Engine read as
						// `runtime-unreadable` whenever it timed out or failed and leaked the job's network. No cached answer: it
						// reads. A refused teardown is logged with its token.
						teardownRuntime: (job) => takeAdmittedRuntime(job),
						log,
						// Issue #596: Docker refused a job's `--cpus` as above its CPU count, so the count the resolver cached is
						// stale (a resized Docker Desktop VM); the next pickup reads the daemon again.
						onCpuCeilingStale: () => resolveJobUser.invalidate?.(),
						// Issue #1023: this venue's runs are counted in the worker's one count, which the sandbox sweep reads.
						containerActivity,
					}),
				}),
				observationPreflight: localObservationPreflight,
				jobUserPreflight: localJobUserPreflight,
			}
		: null;

	// #227. WHICH backend runs which job, and the one place that decides. One bundle today, so every
	// resolution returns it -- but the mechanism is real, so `run.backend` stops being a validated label and
	// the abort path can reach a venue it did not build. `config.backends[0]` is the deployment's default,
	// and the registry refuses a default it does not hold rather than discovering it at the first pickup.
	// A refusal here comes AFTER boot opened the Redis client, the runtime and cron queues and the host registry, so all of
	// them are released before the refusal travels: any one left open keeps the event loop alive, and a worker that refused
	// to boot would hang instead of exiting (measured against a real Valkey: two sockets held past 30 s).
	let backends;
	try {
		backends = makeBackendRegistryFn({
			// #227. A SEAM, not a literal. `docs/backends.md` tells an adapter author to register their bundle
			// here, and until this was injectable that instruction described code nobody could run: the array
			// was hard-coded, so a venue could pass the conformance suite, get a table entry and be blessed in
			// PI_BACKENDS, and then be refused at boot as blessed-but-unbuilt with nowhere to put it. It is also
			// what lets a wiring test prove `startWorker` actually CONNECTS the registry to the processor --
			// six mutations reverting that connection survived the whole suite, which is the same shape as the
			// bug that shipped: invisible while there is one venue.
			bundles: [...(localBackend ? [localBackend] : []), ...builtBackends],
			defaultName: config.defaultBackend,
			// Cross-checked at boot rather than discovered at the first pickup: a name PI_BACKENDS blesses but
			// nothing builds passes both the loader and the pre-spend gate, and a venue with no boot reaper is
			// swept by nothing while still reporting the host as proven clean.
			blessed: config.backends,
			reaps: backendReaps,
		});
	} catch (err) {
		const opened = [registry, runtimeQueue, ...(cronQueue !== runtimeQueue ? [cronQueue] : [])];
		// Bounded, then forced: a queue whose connection came up closes by sending QUIT and awaiting the reply, and against a
		// server that stopped answering that wait never ends (measured through a stalling proxy), so the refusal itself would
		// never travel. `QUEUE_CLOSE_BOUND_MS` (five seconds) covers the host registry's own bounded close, and is the bound
		// each queue's own close waits for each of its steps; whatever is still open is disconnected.
		await settleWithin(Promise.allSettled(opened.map((handle) => Promise.resolve().then(() => handle?.close?.()))), QUEUE_CLOSE_BOUND_MS);
		for (const handle of opened) {
			try {
				// BullMQ's disconnect awaits initialization and can reject asynchronously when that start failed.
				// Observe that cleanup rejection without extending the bound or replacing the boot's refusal.
				void Promise.resolve(handle?.disconnect?.()).catch(() => {});
			} catch {
				// a handle with nothing left to drop
			}
		}
		redis.disconnect();
		throw err;
	}

	// The auxiliary handles the shutdown closes after the worker drains (`index.mjs` -> shutdown). A NAMED
	// array rather than the literal it used to be, because up to three of its members do not exist yet: the
	// live-edit watchers are armed at the END of boot, below, and deliberately after the boot reconcile --
	// arming them earlier would let an operator edit run `reloadSchedules` concurrently with the boot
	// `reconcileGated`, on a different queue handle, and reconcile's orphan prune is not safe against that.
	//
	// PUSHING AFTER THE HANDOFF IS SOUND FOR ONE REASON ONLY: `index.mjs` reads this array at SHUTDOWN time,
	// not when it receives it, and so does the test harness at teardown. A refactor that COPIES it there --
	// a spread, a freeze, a snapshot inside `createWorker` -- un-registers the watchers in SILENCE and puts
	// issue #295 back. Append only: two tests pin `[0]` as the runtime queue and `[1]` as the registry.
	const extraClosers = [runtimeQueue, registry, ...(cronQueue === runtimeQueue ? [] : [cronQueue]), egressLists.start(), runsEver.start()];
	// Archive reads are independent of paid jobs; a failed subscription must not delay worker boot. Issue #1096: nor may it
	// end them for good. It is tried again on a bounded backoff for as long as the worker runs (keep-serving.mjs), each try
	// with a reader of its own, since a failed one closes its reader; one closer stops the retries or closes what held.
	extraClosers.push(keepServingFn({ start: () => serveHistoryFn({ redis, host: config.workerName, reader: makeHistoryReader({ logsDir: config.logsDir, reviewFlows: () => reviewFlowsOf(parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).triggers) }) }), log, unavailable: "history_reader_unavailable", recovered: "history_reader_recovered" }));
	// Issue #942: the same for a run's kept files, which a console on another host asks this host for by run and name
	// (artifacts-channel.mjs). Its own subscription and request count, so a download never waits on history browsing, and
	// (issue #1096) its own retries and lines, so neither channel's failure holds the other's back.
	extraClosers.push(keepServingFn({ start: () => serveArtifactsFn({ redis, host: config.workerName, storeDir: config.artifactsDir, givenReady: givenFiles.sayable }), log, unavailable: "artifacts_channel_unavailable", recovered: "artifacts_channel_recovered" }));
	// Issue #1895: and it takes what a console sends this machine to keep, and removes what a person took away.
	extraClosers.push(givenFiles.start());
	// Issue #1355: the console's asks for a project's skills, which this host answers for the repositories of its own
	// projects.json on the forges it holds a credential for, and for its own overlay, packages and triggers' skills folders.
	// Beside the processor and never in it: no job, no slot, no money, no model.
	extraClosers.push(makeSkillAskTaker({
		redis, host: config.workerName, now, log,
		members: () => (projects.current ?? []).flatMap((project) => project.members),
		serves: (kind) => Object.hasOwn(forges, kind) && Boolean(forges[kind].auth ?? authRetries.has(kind)),
		readRepository: async ({ kind, repo, known, signal }) => readRepositorySkillsFn({ remoteUrl: cloneUrlFor(repo, kind), token: await readTokenFor(repo, kind, "a project's Skills page"), known, signal, env }),
		// The triggers file as it is now. One that does not load names no folder, and the page says which folder no host told it of.
		hostPlaces: () => {
			let skillsDirs = [];
			try { skillsDirs = entriesAsWritten(parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).triggers).map((trigger) => trigger?.run?.skillsDir).filter((dir) => typeof dir === "string" && isAbsolute(dir)); } catch {}
			return readHostSkills({ globalPiDir: config.globalPiDir, skillsDirs });
		},
	}).start());
	// Issue #1698: a task a person is writing on a console, looked for among the issues of a repository of this host's own
	// projects.json, by the words they share. Reads alone, with the credential the roadmap is read with.
	extraClosers.push(makeSameTaskTaker({
		redis, log, redact: publishRedactor(secretValuesIn(env)),
		members: () => (projects.current ?? []).flatMap((project) => project.members),
		serves: (kind) => Object.hasOwn(forges, kind) && Boolean(forges[kind].auth ?? authRetries.has(kind)),
		requestFor: forgeRoadmapRequest,
	}).start());
	// Issue #1328: a project's views. What a job and an always-on automation propose is kept here for a person, and the view files of
	// the one repository a person chose are read by the host that serves its forge, as the skills above are.
	const projectViews = makeProjectViewStore({ redis, audit: makeProjectViewAudit({ logsDir: config.logsDir }), host: config.workerName ?? "worker", now, log });
	extraClosers.push(makeProjectViewFiles({
		redis, store: projectViews, host: config.workerName ?? "worker", now, log,
		projects: () => (config.projectsFile ? projects.current : null),
		serves: (kind) => Object.hasOwn(forges, kind) && Boolean(forges[kind].auth ?? authRetries.has(kind)),
		readRepository: async ({ kind, repo, known, signal }) => readRepositoryViewsFn({ remoteUrl: cloneUrlFor(repo, kind), token: await readTokenFor(repo, kind, "a project's view files"), known, signal, env }),
	}).start());
	// Issue #1358: the console's asks for a new task (new-task-taker.mjs), which a host that holds the repository's credential
	// takes: the issue with its own forge identity, then the automation's job on the queue its label's would go on, and the
	// label last. Beside the processor and never in it: the job it queues passes every gate there.
	const newTaskQueue = {
		queueFor: taskQueueOf({ readHosts: async () => (await readLiveHosts(redis, { now, prune: false })).hosts, now }),
		enqueue: (kind, fields, queue, { first = false } = {}) => enqueueForgeJob(queueNamed(queue), kind, fields, { now, first }),
	};
	const labelJob = makeLabelJob({ readTriggers: () => ({ text: readFileSync(onceTriggersFile, "utf8"), path: onceTriggersFile }), ...newTaskQueue });
	extraClosers.push(makeNewTaskTaker({ readTriggers: () => ({ text: readFileSync(onceTriggersFile, "utf8"), path: onceTriggersFile }),
		...newTaskQueue, asks: makeAskTimes({ redis, now }),
		// No clock of this host's: every age of an ask is judged by Valkey's (new-task.mjs `valkeyClock`).
		tasks: makeNewTasks({ redis }), host: config.workerName ?? "worker", now, log,
		projects: () => projects.current,
		serves: (kind) => Object.hasOwn(forges, kind) && Boolean(forges[kind].auth ?? authRetries.has(kind)),
		makeItem: makeItemNow,
		labelItem: labelItemNow,
		projectIdOf: gitlabProjectIdOf,
		work: workStore,
		hasJob: async (jobId, queue) => Boolean(await queueNamed(queue).getJob(jobId)),
		pictures: taskPictures, consoleUrl: config.consolePublicUrl,
		givenThere: async (item, id) => { const got = await given.listOf(item); if (got.error !== undefined) throw Object.assign(new Error("what the task was given was not read"), { code: got.error }); return got.newer > 0 || got.things.some((thing) => thing.id === id); },
		// Issue #1674: the goal the person picked for it on New task.
		giveGoal: makeGiveGoal({ read: readGoalsNow, store: auditedGoals, now }),
		// Issue #1724, Start it: the issue as its forge has it now, and what is worked anywhere in the fleet.
		readItem: (scope, number) => readItemNow({ ...scope, target: { type: "issue", number } }), busyRefs,
		// Issue #1698, Add this to it: the person's words as one comment, and whether somebody is asked something on that issue.
		addComment: commentItemNow, asked: makeItemAsked(waitStores), cameBack,
		// Issue #1860: the To do a person made it from, which names it from then on.
		todoTasks: makeTodoTasks({ redis }),
	}).start());
	// Issue #1581: the look at the default branch after a merge, once a minute, one worker at a time for each automation.
	const mainFixes = makeMainFixes({
		tasks: makeNewTasks({ redis }), projects: () => projects.current, readItem: (job) => readItemNow(job), ...newTaskQueue,
		runsOf: async (item) => { const got = await workStore.read(item); return got.error !== undefined || got.newer === true ? null : got.record?.runs ?? []; },
		triedBefore: makeOwnTried({ redis, log, cameBack, by: MAIN_BY, redact: publishRedactor(secretValuesIn(env)), recordOf: async (item) => (await workStore.read(item)).record ?? null }),
		questionOf: (id) => questionStore.read(id), waits: makeItemAsked(waitStores), busy: makeItemBusy({ queues: everyJobQueue }),
		// As loaded, never as written: only there does an automation say that it is off.
		entriesNow: () => parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).triggers,
	});
	// Issue #1580: whether a fault stopped a test and puts it back in line. No fault is watched before the workers are there.
	let faultOwes = async () => false;
	// Issue #1326: the pull request that takes a merge out waits for a person to merge it. Told once the script's side is built, below.
	let mainNeeds = null;
	progressLook = makeProgressLook({
		redis, store: progressStore, projects: () => projects.current, busy: () => workingRefs(), running: makeRunningItems({ queues: everyJobQueue, refOf: jobItemRefOf }), pictures: weekPictures,
		// Only a forge whose reads name the files of a pull request can tell a part by them.
		reads: (kind) => typeof gateForges[kind]?.reads === "function" && typeof WORK_READS[kind]?.pullRequestPathsOf === "function",
		readPaths: async ({ kind, repo, number }) => { const { request } = await gateForges[kind].reads(repo); return WORK_READS[kind].pullRequestPathsOf({ request, repo, number }); }, now, log,
	});
	mainChecks = makeMainChecks({
		parts: partTests,
		store: makeMainStore({ redis }), now, log, forge: mainForge, fixes: mainFixes, write: forgeWriteRequest,
		entriesNow: () => (onceTriggersFile ? parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).triggers : []),
		onTakenOut: (id, pullRequest) => mainNeeds?.(id, pullRequest),
		forges: Object.fromEntries(AFTER_MERGE_FORGES.filter((kind) => gateForges[kind] !== undefined).map((kind) => [kind, { reads: gateForges[kind].reads, read: { ...WORK_READS[kind], ...gateForges[kind].read } }])),
		queue: {
			add: (data, jobId) => enqueueMainCheckJob(data.worker === undefined ? runtimeQueue : queueNamed(hostQueueName(data.worker)), data, jobId),
			stateOf: makeTestState({ queues: everyJobQueue, owes: (jobId) => faultOwes(jobId) }),
			wake: async (jobId) => { try { await (await runtimeQueue.getJob(jobId))?.promote(); } catch { /* it looks already */ } },
		},
		askPerson: makeMainAsk({ fixes: mainFixes, log, publish: async (options) => { const stands = await questionRuntime.askForReview(options); if (stands) startQuestionSweep(); return stands; } }),
		takeOut: async ({ kind, repo, state, merge, permissions }) => {
			const auth = await ensureAuth(kind);
			if (!auth) throw new InfraRetry(`${kind} auth is unavailable`);
			const token = await auth.mintToken({ kind, repo, ...(kind === "github" && { permissions }) });
			const request = await forgeWriteRequest(kind, repo, permissions);
			return mainForge.takeOutMerge({ kind, request, repo, remoteUrl: cloneUrlFor(repo, kind), token, state, merge, words: takeOutWords(state, merge) });
		},
	});
	extraClosers.push(mainChecks.start());
	extraClosers.push(progressLook.start());
	// Issue #1762: on Valkey's own machine the list of who has a password there, put back whenever Valkey started again. Elsewhere there is no list.
	extraClosers.push((({ stop }) => ({ close: stop }))(keepMachines({ client: redis, path: machinesPath(onceTriggersFile), log })));
	// Issue #1358: the tasks of a project with no forge, which the host that has the folder takes (folder-task-taker.mjs), held to
	// what `run-enqueue` is held to. Its run goes on this host's own queue where it has one: the folder is here.
	extraClosers.push(makeFolderTaskTaker({
		tasks: folderTaskStore, host: config.workerName ?? "worker", changesDir: folderChangesDir, pictures: taskPictures, now, log,
		projects: () => projects.current,
		roots: config.dispatchRunRoots, perHour: config.dispatchRunPerHour,
		count: async (key, ttl) => Number(await redis.eval(DISPATCH_RUN_COUNT_SCRIPT, 1, key, ttl)),
		queueName: hostQueue ?? QUEUE,
		enqueue: (queue, fields, jobId) => enqueueFolderTaskJob(queueNamed(queue), fields, jobId),
		jobOf: async (queue, jobId) => {
			const job = await queueNamed(queue).getJob(jobId);
			if (!job) return null;
			const result = job.returnvalue !== null && typeof job.returnvalue === "object" ? job.returnvalue : {};
			return { state: await jobStateNow(queueNamed(queue), job), finishedAt: job.finishedOn ?? null, outcome: result.outcome, reason: result.reason };
		},
		settleApply: folderApply.settle, resumeApply: folderApply.resume,
		questions: () => ({ read: (id) => questionStore.read(id), giveBack: (...args) => questionRuntime.giveBack(...args) }),
		loginHere: (...args) => folderLoginHere(...args),
		drafts: makeTaskDrafts({ redis }), enqueueDraft: (queue, draft) => enqueueTaskDraftJob(queueNamed(queue), draft),
	}).start());
	extraClosers.push(keepServingFn({ start: () => serveFolderChanges({ redis, host: config.workerName ?? "worker", show: folderApply.show, showKept: folderApply.showKept, look: makeFolderLook({ projects: () => projects.current, roots: config.dispatchRunRoots, perHour: config.dispatchRunPerHour, scratchRoot: folderChangesDir }) }), log, unavailable: "folder_changes_unavailable", recovered: "folder_changes_recovered" }));
	if (subscriptions) {
		// Issue #1746: how full each plan is, for the pages alone, kept and read again beside the status and never in its way.
		const publish = () => {
			planUse?.tick().catch(() => log("plan_use_unavailable", {}));
			return publishSubscriptionStatus(redis, config.workerName, subscriptions.runtime).catch(() => log("subscription_status_unavailable", {}));
		};
		await publish();
		const tick = setInterval(publish, 15_000);
		tick.unref?.();
		extraClosers.push({ close: () => clearInterval(tick) });
	}
	// Issue #1778: and so is how full the limits of an agent on this machine are. It is no login, so a machine without a connections file has it too.
	const agentUse = makeAgentUse({ redis, host: config.workerName, bin: config.antigravityBin ?? null, now: () => Number(now()), log });
	void agentUse.tick();
	const agentTick = setInterval(agentUse.tick, 15_000);
	agentTick.unref?.();
	// Issue #1896: and by the sign-in of this machine's jobs, where a person made one. The runtime that holds it is made further down.
	const agentJobsUse = makeAgentJobsUse({ redis, host: config.workerName, known: () => agentRuntime?.known("antigravity") ?? null, limits: (how) => agentRuntime.limits("antigravity", how), now: () => Number(now()), log });
	const agentJobsTick = setInterval(() => { if (agentRuntime !== null) void agentJobsUse.tick(); }, 15_000);
	agentJobsTick.unref?.();
	extraClosers.push({ close: () => { clearInterval(agentTick); clearInterval(agentJobsTick); agentUse.close(); return agentJobsUse.close(); } });
	// A first source can arrive through live configuration after boot. Recovery and quiet-close
	// draining must already exist then, even when the initial source registry was empty.
	extraClosers.push(makeWatchDrainer({ runtime: watchRuntime, log }));
	extraClosers.push(healthMeasurer.start());
	// Issue #1572: each project's weeks that are over, closed once over all workers, from the run history every machine mirrors. The rules
	// and the automations are read as they stand when a week closes; the plans' file is the one this machine's reports read.
	extraClosers.push(makeWeekCloser({
		reader: makeWeekReader({
			redis, logsDir: config.logsDir, retentionDays: config.logRetentionDays, localHost: config.workerNameDeclared ? config.workerName : null, indexMax: config.runMirrorMaxRuns, now,
			automations: () => { try { return automationRows(parseTriggers(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile)); } catch { return null; } },
			plansFile: () => declaredPlans(resolvePath(env.PI_SUBSCRIPTIONS_FILE || "subscriptions.json"), { loadPricing: () => import("./pricing.mjs") }),
		}),
		projects: () => projects.current ?? [], zone: Intl.DateTimeFormat().resolvedOptions().timeZone, now, log,
	}).start());
	extraClosers.push(residentNotes);
	extraClosers.push(makeKnowledgeCheck({
		looks: knowledgeLooks, host: config.workerName ?? "worker", answers: () => (onceTriggersFile ? liveStandingAnswers() : []), projects: () => projects.current,
		serves: servesForge, readRepository: readSourceFiles, now, log,
	}).start());
	extraClosers.push(makeWatchDrainer({ runtime: answerDraftRuntime, log: () => log("answer_handoff_unavailable", {}) }));

	// HOISTED out of the deps literal (issue #288): the terminal failed listener below needs the same
	// adapter the processor gets, and two bodies would drift exactly where drift costs a public comment.
	// It resolves false exactly when a forge job's comment was not posted, its post failing or its forge's auth not coming
	// up (issue #1522: the receipt poster tries such a receipt again), true otherwise: a skip, or a local job's stdout line.
	const comment = async (job, text) => {
		if (job?.answerDraft || job?.purpose === "answer-draft" || isDraftJob(job)) return true;
		if (!await draftReplyMayPost(job)) return true;
		// Best-effort: the processor awaits comment() inside its try, so a rejection here would
		// corrupt the job outcome and could drive a wrong retry / second PR (CONST-RETRY-INFRA-ONLY).
		// This adapter NEVER throws.
		const forge = commentForgeOf(job, forgeFor);
		// Same re-resolve as the mint path, and it matters more here: a comment is how a refusal
		// reaches the person who asked for the job, so a forge whose auth was merely unreachable at
		// boot must not degrade every later comment to a stdout line nobody is watching.
		//
		// A THROWING re-resolve is treated as no auth rather than as a failed comment, which is what
		// keeps the fallthrough below reachable: the text still lands on stdout instead of being
		// replaced by a `comment_failed` line that does not carry it. This adapter never throws.
		let auth = forge?.auth ?? null;
		if (forge && !auth) {
			try {
				auth = await ensureAuth(job.kind);
			} catch {
				auth = null;
			}
		}
		if (auth) {
			try {
				const token = await auth.mintToken(job);
				await forge.host.postStatusComment(job, job.target, text, token);
			} catch (err) {
				log("comment_failed", { jobId: job?.id, reason: err?.message });
				return false;
			}
			return true;
		}
		// A local job, or a forge-backed one whose auth never came up. Either way there is nowhere to
		// post, so the line on stdout IS the completion signal (REQ-LOCAL-JOB-VISIBILITY). For a forge job that is a post
		// that did not happen (its auth may come back: an unreachable forge at a restart), so it answers false.
		log("comment", { jobId: job?.id, text });
		return !forge;
	};
	// Issue #1522: a label job's receipt whose post failed is tried again (`receipt-post.mjs`), each time only while the
	// job's queue state still says what the receipt says: completed or failed for good, at the same `finishedOn`. A job an
	// operator ran again under its id (state changed, or a later `finishedOn`) drops it, and a job already removed from the
	// queue cannot run again, so its receipt still stands (`receiptStands`). The queue is the job's own (`queueName`).
	const receiptPoster = makeReceiptPosterFn({ log });
	extraClosers.push({ close: () => receiptPoster.close() });
	const receiptOf = (job, outcome) => queueReceipt({ job, ...outcome }, {
		mirror: config.lifecycleReceipts, feed: lifecycleFeed, target: lifecycleJobFields(job?.data).target, log,
	});
	const postReceipt = (job, data, receipt, state) => receiptPoster.post({
		jobId: job?.id,
		send: () => comment(data, receipt),
		stands: () => receiptStands(queueNamed(job?.queueName), job, state),
	});

	// Issue #646 (DES-STEER-LATE-MESSAGE-RESUME-OR-REPLY): what a late forge message becomes at a steer-armed run's final
	// outcome, for all three settle sites (the processor, the host-lost sweep, the failed listener): the run's semantic
	// window released, then a resumed job on the queue that ran the run or one fixed reply through `comment` above. The
	// recovery queues are the same handles a #645 recovery is routed through, so a host queue is reached by its name.
	const lateForge = makeLateForge({ redis, queues: recoveryQueues, comment, log, now, canPublish: draftReplyMayPost });
	// The host-lost sweep's run ended on a host that is gone, so its resumed job goes to the shared queue, never to that
	// host's queue, where nothing would ever take it.
	const lateForgeShared = (entries, context) => lateForge(entries, { ...context, queueName: QUEUE });
	// Issue #638 (DES-AWAIT-INPUT-ENDS-THE-JOB): what an awaitInput run's held replies become. `take` runs inside the
	// processor's park sequence and starts the first recent one as the resumed job, with the window; the settle at the
	// same three final-outcome sites is the backstop that drops them for any run that did not park (held-settle.mjs).
	// The host-lost sweep's run can never have parked, so there it only ever drops.
	const heldSettle = makeHeldSettle({ redis, queues: recoveryQueues, comment, log, now });

	// Issue #625: the forge's parked marker, set on a park and cleared when it no longer applies. comment()'s shape and its
	// rule: it NEVER throws, because the marker decides nothing (the session store's sidecar does) and a forge that refuses
	// the label must not flip an outcome. A local job has no forge and no marker. Issues only: a pull request's reply is
	// routed on the phrase (parked.mjs).
	const parkedLabel = async (job, on, approval = false) => {
		if (job?.answerDraft || job?.purpose === "answer-draft" || isDraftJob(job)) return;
		if (!await draftReplyMayPost(job)) return;
		const forge = forgeFor(job);
		if (!forge?.host?.setParkedLabel || job?.target?.type !== "issue") return;
		try {
			const auth = forge.auth ?? (await ensureAuth(job.kind));
			if (!auth) return;
			const token = await auth.mintToken(job);
			await forge.host.setParkedLabel(job, job.target, on, token);
			if (approval || !on) await forge.host.setParkedLabel(job, job.target, on && approval, token, APPROVAL_LABEL);
		} catch (err) {
			log("parked_label_failed", { jobId: job?.id, on, reason: err?.message });
		}
	};

	// Issue #1508 (REQ-WORKING-MARKER): the issue's working marker, on as a job's container starts and off when its run ends
	// (processor.mjs). The adapter and its rules are working-label.mjs's: it never throws, issues only, and off only when no
	// other job of the issue is active on the shared queue or any host's.
	const workingLabel = makeWorkingLabel({ forgeFor, ensureAuth, draftReplyMayPost, itemRunning: makeItemBusy({ queues: everyJobQueue, states: ["active"] }), log });

	const approvalSessionCheck = makeApprovalSessionCheck({ sessionsDir: config.sessionsDir, maxBytes: config.sessionMaxBytes, ttlDays: config.sessionsTtlDays, maxAgeDays: config.sessionMaxAgeDays, maxResumeChain: config.sessionMaxResumeChain, maxContextPct: config.sessionMaxContextPct, now });
	const approvalStore = askNotes.approvals(makeApprovalStore({ redis, now }));
	// One check of a trigger's gate declaration, for the approvals and for a council asked about one (issue #1240).
	const checkApprovalPolicy = makeCheckApprovalPolicy({ triggersPath: onceTriggersFile, parseTriggers });
	// Issue #1241: the run that goes on by a council's decision, on the queue of the host that holds its conversation, under the one id the queue keeps once.
	// One that failed for good is kept under that id, so a second add would be nothing: it is tried again instead, which the host's sweep asks only once
	// the trigger can be judged.
	const enqueueCouncilApproval = async (request) => {
		const queue = queueNamed(request.hostQueue);
		const jobId = approvalCouncilJobId(request);
		const kept = typeof queue.getJob === "function" ? await queue.getJob(jobId) : undefined;
		if (kept && (await kept.getState()) === "failed") return void (await kept.retry("failed"));
		await queue.add(request.kind, councilApprovalFields(request), approvalExpiryJobOpts(jobId));
	};
	// Issue #1571: the run that goes on after a proposed change, on the queue of the host that holds its conversation, as a council's is.
	const enqueueChangeApproval = async (request) => {
		const queue = queueNamed(request.hostQueue);
		const jobId = approvalChangeJobId(request);
		const kept = typeof queue.getJob === "function" ? await queue.getJob(jobId) : undefined;
		if (kept && (await kept.getState()) === "failed") return void (await kept.retry("failed"));
		await queue.add(request.kind, changeApprovalFields(request), approvalExpiryJobOpts(jobId));
	};
	const approvalRuntime = makeApprovalRuntime({
		store: approvalStore,
		touchStore,
		touchOutbox,
		checkPolicy: checkApprovalPolicy,
		now,
		host: durableHost,
		hostQueue,
		requireSessionDigest: true,
		enqueueExpiry: async (request) => {
			const queue = hostQueue ? cronQueue : runtimeQueue;
			const jobId = approvalExpiryJobId(request.requestId);
			await queue.add(request.kind, {
				...request.resumeJob,
				approvalRequestId: request.requestId,
				trigger: { ...request.resumeJob.trigger, deliveryId: `expiry-${request.requestId}`, comment: { body: "/decline" } },
			}, approvalExpiryJobOpts(jobId));
			return { ok: true };
		},
		enqueueCouncil: enqueueCouncilApproval,
		carryChange: async (request) => (await protectedChanges.carry(request)).queued === true,
		comment: async (request, text) => {
			// One expiry comment per request: the mark lives as long as the request's finished state (MILLISECONDS, PX).
			if (await redis.set(`run:approval:expiry-comment:${request.requestId}`, "1", "PX", APPROVAL_FINISHED_TTL_MS, "NX") === "OK") await comment(request.resumeJob, text);
		},
	});

	let approvalSweep = null;
	const startApprovalSweep = () => {
		if (approvalSweep) return;
		approvalSweep = makeRetentionSweepFn({
			reapers: [{ name: "approval", reap: async () => {
				const result = await approvalRuntime.sweep();
				if (!result.ok) log("approval_expiry_unavailable", { failures: result.failures?.length ?? 1 });
				// Issue #1571: and the pushes of approved changes whose end no step saw, on any host's behalf.
				await protectedChanges.settle();
			} }], intervalMs: 60_000, log,
		});
		approvalSweep.start();
		extraClosers.push(approvalSweep);
	};
	const publishApproval = approvalRuntime.afterPark;
	approvalRuntime.afterPark = async (options) => {
		const result = await publishApproval(options);
		if (result.ok) startApprovalSweep();
		return result;
	};

	// Issue #917 (REQ-QUESTION-LIFECYCLE): the question record and its runtime, beside the approval runtime. The policy
	// check reads the live triggers file through the loader, so the rule is the loader's one; a continuation goes to the
	// queue the asking job came from (`queueNamed`: the shared queue or a host's), under the record's own id; the item
	// read is the dated request's (#1126): the forge host's `readItem` through the same auth and token mint a status comment
	// uses. That mint is bounded by the sweep: at most QUESTION_CHECKS_PER_TICK reads a tick, each open question at most
	// once per QUESTION_CHECK_INTERVAL_MS across the fleet (`claimChecks`), so a fleet with N open questions mints at most
	// N tokens per interval for them, and none while there are none.
	const questionStore = askNotes.questions(makeQuestionStore({ redis, now }));
	// Issue #1605: which login a job runs on, whether this machine keeps it, and the note that holds its later attempts to it.
	// Wired on a host with no connections file too, where a job somebody chose a login for must not run on a key instead.
	const loginDeps = makeLoginDeps({ redis, host: config.workerName ?? null, auth: subscriptions?.auth, runtime: subscriptions?.runtime ?? null, reserveGranted, creditMarked, triggersPath: onceTriggersFile, projects: () => projects.current, approvals: () => approvalRuntime, questions: questionStore, readParkedInfo: sessionStore.readParkedInfo, readFleet: () => readLiveHosts(redis, { now, prune: false }), now: () => Number(now()), log });
	const readModelRoles = makeReadModelRoles({ triggersPath: onceTriggersFile, log });
	// Issue #1683: looked at here and at every change of the file, whatever the jobs of the moment name.
	const lastValidTriggers = makeLastValidTriggers({ triggersPath: onceTriggersFile });
	lastValidTriggers.look();
	const readModelPools = makeReadModelPools({ triggersPath: onceTriggersFile, log, lastValid: lastValidTriggers });
	const readModelAgents = makeReadModelAgents({ triggersPath: onceTriggersFile, lastValid: lastValidTriggers });
	// Issue #1843: what a job of an agent that is not pi has to pass, and the one spawner of its trials. Nothing is started before a job asks.
	const agentCli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
	const agentTries = makeAgentTries({ cliPath: agentCli, cwd: process.cwd(), env, log });
	extraClosers.push({ close: () => agentTries.close() });
	agentRuntime = wireAgentRuntime({ config, redis, tries: agentTries, cliPath: agentCli, blocklist: egressLists.blocklist, env, now: () => Number(now()), log });
	const folderLoginHere = makeFolderLoginHere({ ...loginDeps, getSettings, allowedModels: config.allowedModels, readModelRoles, readModelPools, projects: () => projects.current });
	// Issue #1166: a resident's question is judged by the residents block this worker reads, through the supervisor's own
	// reader once it exists below (null before, which the check answers as unavailable).
	let residentBlockForQuestions = () => null;
	const checkTriggerPolicy = makeCheckQuestionPolicy({ triggersPath: onceTriggersFile, parseTriggers });
	// Issue #1474: a folder's task asks under no trigger, so its question stands while the task does.
	const checkFolderPolicy = makeFolderQuestionPolicy({ tasks: folderTaskStore });
	const checkQuestionPolicy = (record) => (record?.kind === "local" ? checkFolderPolicy(record) : checkTriggerPolicy(record));
	const enqueueContinuation = makeEnqueueContinuation({ queueNamed, now });
	// Issue #1241: what the run that goes on by a council's answer is made of, under its trigger as the file has it at this moment, as a person's
	// answer is. A file that cannot be read now throws, so the council's next look asks again; a trigger that changed is its own pickup's to say.
	const councilContinuation = (record) => {
		const policy = checkTriggerPolicy(record);
		if (policy.ok !== true && policy.refused !== "question-policy-changed") throw new Error("the triggers file could not be read");
		return continuationFields(record, policy.ok ? { entry: policy.entry, index: policy.index } : null);
	};
	let councilBack = null;
	// Issue #1571: what has to be over on an item before an answer there can start its run.
	const approvalFirst = makeApprovalFirst({ approvals: approvalStore, questions: questionStore, changes: makeProtectedChangeStore({ redis, now }), pauses: { standing: (...args) => pauseStore.standing(...args) } });
	// Issue #1326: a To do that a review leaves is no job's park, so the store's own opening says it (`onOpened`).
	let needsOpened = null;
	const questionRuntime = makeQuestionRuntime({
		store: questionStore,
		onOpened: (record) => needsOpened?.(record),
		checkPolicy: checkQuestionPolicy,
		onAsked: (asked) => folderTasks.asked(asked),
		onRead: (read) => folderTasks.read(read),
		keepLogins: (runId) => keepLoginPin(redis, runId),
		checkResidentPolicy: makeCheckResidentQuestionPolicy({ entries: () => residentBlockForQuestions(), workerName: config.workerName }),
		now,
		host: durableHost,
		enqueueContinuation,
		pauses: { standing: (...args) => pauseStore.standing(...args) },
		comesFirst: approvalFirst.before,
		councilBack: (asked) => (councilBack === null ? { error: "council-unavailable" } : councilBack(asked)),
		readItem: async (item) => {
			const ready = await statusAuth(item);
			if (!ready || typeof ready.forge.host.readItem !== "function") throw new Error("no item reader for this forge");
			const token = await ready.auth.mintToken(item);
			return await ready.forge.host.readItem(item, item.target, token);
		},
		comment,
		log,
	});
	// Issue #1567: the sandboxes of this worker that wait paused for an answer: the word each leaves in Valkey for the page and for the run
	// queued for its answer, and who is asked for memory. The disk's guard closes them (`closePaused`).
	const pauseStore = makeQuestionPauseStore({ redis, now, log });
	const pauseBoard = makePauseBoard({ log });
	const defaultBranch = makeDefaultBranchLook({ forges: gateForges });
	const questionPauses = { find: makeFindQuestionPause({ triggersPath: onceTriggersFile, log }), store: pauseStore, board: pauseBoard, fleetPaused: (name) => queueNamed(name).isPaused(), tip: defaultBranch.tip, moved: defaultBranch.moved };
	// Every minute once there is a question to sweep, approval's lazy rule: armed by this worker's first publish, or at boot
	// when the store already holds an open question (any worker's: expiry and the item reads are fleet-wide, and any
	// worker may hold the claim). A host whose flows ask nothing constructs no timer. A tick with nothing due is two reads.
	let questionSweep = null;
	const startQuestionSweep = () => {
		if (questionSweep) return;
		questionSweep = makeRetentionSweepFn({
			reapers: [{ name: "question", reap: async () => {
				const result = await questionRuntime.sweep();
				if (result.failures > 0) log("question_sweep_unavailable", { failures: result.failures });
			} }], intervalMs: 60_000, log,
		});
		questionSweep.start();
		extraClosers.push(questionSweep);
	};
	const publishQuestion = questionRuntime.afterRun;
	questionRuntime.afterRun = async (options) => {
		const out = await publishQuestion(options);
		if (out?.question) startQuestionSweep();
		return out;
	};
	// Issue #1573: what a review asks of a person on the task whose change it judged.
	askReviewTodo = makeReviewTodo({
		entriesNow: () => entriesAsWritten(parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).triggers),
		readItem: (job) => readItemNow(job),
		projectIdOf: gitlabProjectIdOf,
		publish: async (options) => {
			const stands = await questionRuntime.askForReview(options);
			if (stands) startQuestionSweep();
			return stands;
		},
		log,
	});
	// Issue #1470: and by the first answer this worker takes or goes on with, since the sweep is what gives one back whose run ended
	// with nobody to say so; at boot by anything its checks still hold, an answer taken before a restart among them.
	const questionBefore = questionRuntime.before;
	questionRuntime.before = async (...args) => {
		const out = await questionBefore(...args);
		if (out?.answered || out?.continuation) startQuestionSweep();
		// Issue #1573: a person's report of a test a review asked for, noted before its run starts, and again as that run does, where Valkey did not take it.
		const told = out?.answered?.record ?? out?.continuation?.record;
		if (told !== undefined) await personTests.reported(told);
		return out;
	};
	for (const held of [questionStore.openIds(1), questionStore.checkable()]) void held.then((got) => {
		if (got?.ok && got.total > 0) startQuestionSweep();
	}, () => {});

	// The operator's failure hook (issue #288, INT-ON-FAILURE-HOOK-CONTRACT). Constructed ONLY when the
	// knob is set: an unset PI_ON_FAILURE builds nothing, spawns nothing, and logs nothing -- the
	// byte-identical guarantee. Fired from the two terminal listeners below, never from the processor:
	// a hook fault must not be able to flip an outcome, and the listeners sit outside every try that
	// decides one.
	// `hostEnv: env`, not the default process.env -- the #309 rule every spawner in this file follows
	// (runContainer, resolveSecrets): a subprocess runs with THIS worker's env, identical on the real
	// path and divergent only under an injected one, which is exactly where the difference would hide.
	const hookRuns = config.onFailure ? makeHookRunsPublisher({ redis, name: config.workerName, now, log }) : null;
	if (hookRuns) extraClosers.push(hookRuns);
	// Issue #1717: each held to its switch for the whole deployment, read where the script would run.
	const onFailure = config.onFailure
		? heldToSwitch({ redis, kind: "failure", log, fire: makeOnFailure({ command: config.onFailure, timeoutMs: config.onFailureTimeoutMs, host: config.workerName ?? "", hostEnv: env, log, publish: hookRuns.publish, realExecutablePath: scriptGate(realExecutable) }) })
		: null;
	// Issue #1326 (INT-ON-NEEDS-PERSON-HOOK-CONTRACT): its twin for what waits for a person, built only where it is set, with a history of
	// its own. A request that a council may still answer is held until the council left it to its person.
	const needsRuns = config.onNeedsPerson ? makeHookRunsPublisher({ redis, name: config.workerName, now, log, kind: "needs" }) : null;
	if (needsRuns) extraClosers.push(needsRuns);
	const needsCouncils = needsRuns ? makeCouncilStore({ redis, now }) : null;
	const needsPerson = needsRuns ? makeNeedsPerson({
		redis, now, log, host: config.workerName ?? null,
		fire: heldToSwitch({ redis, kind: "needs", log, fire: makeOnNeedsPerson({ command: config.onNeedsPerson, timeoutMs: config.onNeedsPersonTimeoutMs, host: config.workerName ?? "", hostEnv: env, log, publish: needsRuns.publish, realExecutablePath: scriptGate(realExecutable) }) }),
		council: async (id) => (await needsCouncils.stored(id)) ?? null,
		open: async ({ kind, id, generation }) => {
			const got = await (kind === "approval" ? approvalStore : questionStore).read(id);
			if (!got?.ok) return null;
			if (kind === "approval") return got.request?.state === "pending";
			return got.record?.state === "open" && got.record.generation === generation;
		},
		about: makeNeedsAbout({ questions: questionStore, approvals: approvalStore, projects: () => projects.current, residents: () => residentBlockForQuestions?.() ?? null, goals: readGoalsNow, itemProject: async (item) => parseLocalItem(item)?.project ?? (await recordHere(item))?.project ?? null }),
	}) : null;
	if (needsPerson) { needsPerson.start(); extraClosers.push(needsPerson); }
	// Issue #1756: renews the ChatGPT logins no job uses, and says once of each sign-in that it ends soon or has ended.
	if (subscriptions?.auth) extraClosers.push(makeSignInWatchFn({ auth: subscriptions.auth, tell: needsPerson?.tell ?? null, now: () => Number(now()), log }).start());
	// Issue #1699: how long each task is worked on, looked at once a minute by one machine of the deployment, whether or not it has a script to tell with.
	const taskClock = makeTaskClock({
		entries: () => { const text = readFileSync(onceTriggersFile, "utf8"); return { loaded: parseTriggersDocument(text, onceTriggersFile).triggers, raw: JSON.parse(text).triggers }; },
		redis, queues: everyJobQueue, asked: makeItemAsked(waitStores), folderTasks: () => folderTaskStore.rows(), mainState: (id) => makeMainStore({ redis }).shown(id), now, log,
	});
	taskClock.start();
	extraClosers.push(taskClock);
	// Issue #1724: and a finished task, only where a person asked to hear of that one.
	if (needsPerson) {
		const needsDone = makeNeedsDone({ redis, now, log, tell: needsPerson.say, factsOf: async (item) => {
			if (parseLocalItem(item) !== null) { const task = await folderTaskStore.read(item); return task === null ? null : { folder: folderTaskFacts(task) }; }
			const record = await recordHere(item);
			return record === null ? null : workFactsOf(record);
		} });
		needsDone.start();
		extraClosers.push(needsDone);
		// Issue #1699: and one that takes longer than the ones like it, once for each task.
		const lateTell = makeLateTell({ redis, now, log, tell: needsPerson.say, off: async () => (await makeNotifySwitch({ redis }).read()).late !== null });
		lateTell.start();
		extraClosers.push(lateTell);
		// Issue #1734: and another machine that does not answer while work waits for it. This one is never told of by itself.
		const awayLook = makeAwayLookFn({ redis, self: config.workerName, log, tell: needsPerson.say, off: async () => (await makeNotifySwitch({ redis }).read()).machine !== null, waitsFor: async (name, jobs) => {
			const { waiting, active } = await jobsOn(queueNamed(hostQueueName(name)), { gone: true });
			return waiting.length + active.length + Number(await redis.hlen(hostRetryKey(name))) + await lostInLine({ redis, queue: queueNamed(QUEUE), name, jobs });
		} });
		awayLook.start();
		extraClosers.push(awayLook);
	}
	// Issue #1674: how the goals stand, kept each look. It asks no forge and calls no model, and writes no audit row: a person's change does.
	extraClosers.push(makeGoalLook({
		store: goalStore, log,
		read: readGoalsNow,
	}).start());
	// And pi's own look at them, which costs money: once a day and after new tasks, and never where a person turned it off (goals-draft-clock.mjs).
	extraClosers.push(makeGoalsLookClock({ ...goalsRound, terms: () => { const { provider, model } = getSettings(); return { provider, model }; }, enqueue: (id) => enqueueGoalsDraftJob(runtimeQueue, { id }) }).start());
	needsOpened = needsPerson === null ? null : (record) => needsPerson.tell(openedNeedOf(record));
	changeBack = needsPerson === null ? null : ({ runId, requestId, n }) => needsPerson.tell({ event: "approval", cue: "change", jobId: runId, id: requestId, generation: n });
	mainNeeds = needsPerson === null ? null : (id, pullRequest) => needsPerson.tell({ event: "main", cue: "take-out", jobId: id, id: `take-out:${id}`, generation: pullRequest });
	// Which POLICY reasons page the operator. Paid terminals only: worker-abort, runner-policy and every
	// named runner reason cost a container and ended wrong. The runner's named reasons are SPREAD from
	// RUNNER_POLICY_REASONS rather than listed, because each is an exit 2 that would have paged as
	// runner-policy before it got its own label, and a label must not be the thing that silences a page;
	// provider-auth-refused (issue #437) is the case in point, a refusal only the operator can fix. Excluded on purpose: `completed` and every pre-spend refusal (free, and
	// each already comments -- a delivery storm against a spent cap must not page anyone), and
	// `operator-cancel`, because the operator initiated it and a push telling them what they just did is
	// noise with a pager attached.
	// `oom-killed` (issue #596) is a paid terminal the operator alone can fix (a job's memory size), so it pages too.
	const HOOK_POLICY_REASONS = new Set(["worker-abort", "runner-policy", EXIT_OOM_KILLED, ...RUNNER_POLICY_REASONS]);
	// One predicate for the completed listener and the lost-lock path below, so a record replays exactly the page its
	// result would have sent.
	const pagesAsPolicy = (result) => Boolean(onFailure) && result?.outcome === "policy" && HOOK_POLICY_REASONS.has(result.reason) && result.budgetReserved !== false;
	// Issue #645: a RETURNED failure that pages. A recovery whose container ran, ended infra and could not queue
	// another recovery returns `failed`/`recovery-failed` (the processor posts its own sentence), so it reaches the
	// completed listener and never the failed one: without this it would be a paid terminal that pages nobody.
	// Issue #1592: and a job its subscription's limit ended after its tools ran, returned for the same reason.
	const RETURNED_FAILURES = new Set(["recovery-failed", ...ENDED_AFTER_TOOLS]);
	const pagesAsReturnedFailure = (result) => Boolean(onFailure) && result?.outcome === "failed" && RETURNED_FAILURES.has(result.reason);
	// The infra-terminal sentences (FAILED_COMMENT, FAILED_COMMENT_BY_REASON, issue #288) and the host-lost one
	// (RECOVERY_HOST_LOST_COMMENT, issue #645) are module constants in comment-tables.mjs since issue #710, with why each is fixed.
	// Which one a terminal failure posts: its reason's row, else (issue #960) for a `container-infra-exit` the row of the
	// signed provider failure the processor carried onto the error (index.mjs `carryLiveSkip`), validated again here, else
	// the generic sentence. A reason row always wins, so a cause-keyed row can never hide a fixed reason's own words.
	const failedComment = (err) => {
		if (typeof err?.comment === "string") return err.comment;
		if (typeof err?.reason === "string" && Object.hasOwn(HOST_WAIT_COMMENTS, err.reason)) return HOST_WAIT_COMMENTS[err.reason];
		if (typeof err?.reason === "string" && Object.hasOwn(FAILED_COMMENT_BY_REASON, err.reason)) return FAILED_COMMENT_BY_REASON[err.reason];
		const kind = err?.reason === CONTAINER_INFRA_EXIT ? providerFailureOf(err.providerFailure)?.kind : undefined;
		return typeof kind === "string" && Object.hasOwn(FAILED_COMMENT_BY_PROVIDER_FAILURE, kind) ? FAILED_COMMENT_BY_PROVIDER_FAILURE[kind] : FAILED_COMMENT;
	};
	// Fleet-wide, on every host: whichever host's sweep claims a due recovery first tells its run. The record says it too,
	// so the panel's history shows the run ended rather than a recovery that vanished.
	const sweepHostLost = makeHostLostSweepFn({
		redis,
		queues: recoveryQueues,
		now,
		log,
		// The registry's live rows (host-registry.mjs heartbeats, HOST_TTL_MS): a recovery whose host is still beating is
		// delayed (a pause window, a full host), not lost. Names in the run checkpointer's spelling, as the pointer has them;
		// null when the registry could not be read, or was read in part (issue #1062, `liveHostNamesOf`): a row not read in
		// time may be the recovery's host, still beating, and null extends rather than fails. A row Valkey answered with an
		// error is not such a read (issue #1036): its host is named as live, and the listing still says who is gone.
		liveHosts: async () => liveHostNamesOf(await readLiveHosts(redis, { now, prune: false }), normalizeHost),
		onLost: async (job) => {
			const at = new Date(now()).toISOString();
			// Issue #646: the run's final outcome, so its inbox is closed and counted here too (index.mjs's rule for every
			// record it writes); a steer job's waiting messages are then `late`, never left `queued` until the key expires.
			const lostError = { reason: "recovery-host-lost" };
			if (job?.data?.steer === true) {
				const steered = await settleInbox({ redis, job, error: lostError, log, onLateForge: lateForgeShared, messagesTtlMs });
				if (steered) lostError.steered = steered;
			}
			if (job?.data?.awaitInput === true) await heldSettle({ job, error: lostError, queueName: QUEUE });
			recordRun({ job: { id: job.id, name: job.name, data: job.data, opts: job.opts, attemptsMade: 0, timestamp: job.timestamp }, error: lostError, startedAt: null, endedAt: at });
			await comment({ ...job.data, id: job.id }, RECOVERY_HOST_LOST_COMMENT);
			onFailure?.({ jobId: job.id, outcome: "failed", reason: "recovery-host-lost" });
		},
	});

	const localEventStore = makeLocalEventStore({ redis });
	// Issue #1136: a cancelled local event whose queue job the reconciler removes ends there, in this worker's feed.
	if (hostQueue) extraClosers.push(startLocalEventReconcilerFn({ store: localEventStore, worker: config.workerName, queueFor: () => cronQueue, log, onRemoved: (job) => lifecycleRemovalLines(lifecycleFeed, job) }));
	// Issue #1594: a finished local job goes after its own day or week, by its own id. Whatever PI_SWEEP_INTERVAL_HOURS says:
	// that is for files, and the queue has always let these jobs go.
	extraClosers.push(startFinishedJobSweepFn({ redis, names: hostQueue ? [QUEUE, hostQueue] : [QUEUE], log }));
	// Issue #920 (REQ-FORGE-JOB-ARTIFACTS): what a forge job leaves in /artifacts, kept in PI_ARTIFACTS_DIR within the
	// operator's limits. Off (`on` false: nothing staged, mounted or kept) when PI_ARTIFACTS_MAX_FILES is 0.
	const artifactsRuntime = makeArtifactsRuntime({
		storeDir: config.artifactsDir,
		limits: artifactLimitsOf({ maxFiles: config.artifactsMaxFiles, maxFileMb: config.artifactsMaxFileMb, maxRunMb: config.artifactsMaxRunMb }),
		retentionDays: config.artifactsRetentionDays,
		now,
		log,
	});
	const localEventRuntime = makeLocalEventRuntime({ store: localEventStore, triggersPath: onceTriggersFile, switchedOff, worker: config.workerName, now });

	// Issue #1136 (`DES-RESIDENT-SUPERVISOR`): the resident supervisor, for the entries of the `residents` block that name
	// this worker. Built here, after the job reaper and the grant sweep, so its first tick's sweep of the resident
	// namespace never races them; and before the worker, whose host budget reads its reservations from boot on (an entry
	// is reserved before its first start, so jobs never take the room it was promised). It reads the block from the
	// worker's own triggers file on every tick, by mtime and size, so an edit reaches it without a restart.
	const residentEntriesNow = makeResidentEntriesReader({ triggersPath: onceTriggersFile, log });
	residentBlockForQuestions = residentEntriesNow;
	residentPagesServed = () => {
		const entries = residentEntriesNow();
		return entries === null ? null : Object.values(entries).filter((entry) => entry.worker === config.workerName && entry.pages).map((entry) => entry.name);
	};
	const residentLogsDir = config.logsDir;
	const residentRecords = makeResidentRecords({ logsDir: residentLogsDir, host: config.workerName, now });
	let residentsDirReady = false;
	const residentsDirUsable = () => {
		if (residentsDirReady) return true;
		try {
			ensureResidentsDir(config.residentsDir, { env });
			residentsDirReady = true;
		} catch (err) {
			log("residents_dir_unusable", { reason: scrubCredentials(err?.message) });
		}
		return residentsDirReady;
	};
	// The image check of a resident (`{ image, resident: entry }`, so only the `resident` row and what it requires arm) and
	// the venue's own job-user and cgroup decisions, the ones its jobs run under: a resident's container is never given
	// a uid or a parent a job on that venue would not get.
	const residentImageReason = (pre) => (pre?.ok ? null : pre?.unavailable ? "runtime-unavailable" : pre?.missing ? "image-missing" : "image-capability");
	// Issue #1266: an image-capability refusal names the tokens the image lacks (never its text), for the supervisor's log
	// line, so an operator reads which capability to build in.
	const residentImageRefusal = (job, pre) => {
		const reason = residentImageReason(pre);
		return reason === "image-capability" ? { refused: reason, missing: missingCapabilities(job, declaredCapabilities(pre) ?? []) } : { refused: reason };
	};
	// Issue #1218: the providers of a model side's entry this host binds to a subscription, whose credential is that
	// connection's lease: asked at each start (a binding can change), by the model start and the image check alike.
	const residentBoundProviders = async (entry) => {
		if (entry?.side !== "model" || !subscriptions?.auth) return [];
		const providers = [...new Set((entry.models ?? []).map((ref) => splitModelEntry(ref)?.provider).filter((p) => typeof p === "string"))];
		const out = [];
		for (const provider of providers) if ((await subscriptions.auth.check(provider, { login: loginOf(entry, provider) })).managed) out.push(provider);
		return out;
	};
	// A resident on a subscription needs the image that reads its lease, its renewals and its allowance.
	// #1226's read: a binding that could not be read is taken as bound, so the image must hold what a subscription needs:
	// read as none, a start the supervisor's own later read finds bound would run on an image never checked for it.
	// Issue #1397: with the providers bound (`subscriptionProviders`), so a Google AI Ultra plan asks `googleAiUltraAuth`
	// too; a binding that could not be read names every subscription provider of its models, by the same rule.
	const residentImageJob = async (entry) => {
		const bound = await residentBoundProviders(entry).catch(() => null);
		if (bound?.length === 0) return { image: entry.image, resident: entry };
		const providers = bound ?? [...new Set((entry?.models ?? []).map((ref) => splitModelEntry(ref)?.provider).filter((p) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(p)))];
		return { image: entry.image, resident: { ...entry, subscribed: true, subscriptionProviders: providers } };
	};
	const residentVenues = {};
	// Each venue's image check is built on its first use: a host that serves no resident builds none.
	const residentPreflights = {};
	const residentPreflight = (bin) => (residentPreflights[bin] ??= makeImagePreflightFn({ image: config.jobImage, bin }));
	if (localBlessed) {
		const preflight = (job) => residentPreflight("docker")(job);
		residentVenues[DEFAULT_BACKEND] = makeResidentRunnerFn({
			venue: DEFAULT_BACKEND,
			bin: "docker",
			logsDir: residentLogsDir,
			residentsDir: config.residentsDir,
			startersDir,
			egressEnv: egressEnv({ proxy: config.egressProxy, armed: config.egress }),
			options: async (entry) => {
				const job = await residentImageJob(entry);
				const pre = await preflight(job);
				if (residentImageReason(pre)) return residentImageRefusal(job, pre);
				const chosen = await localJobUserPreflight({ backend: DEFAULT_BACKEND }, { capabilities: pre.capabilities ?? [] });
				if (chosen.refused || chosen.unavailable) return { refused: "runtime-unavailable" };
				return { user: chosen.user ?? null, relabel: chosen.relabel === true, cgroupParent: RESIDENT_CGROUP_PARENT };
			},
		});
	}
	if (podmanBlessed) {
		const preflight = (job) => residentPreflight("podman")(job);
		residentVenues[PODMAN_BACKEND] = makeResidentRunnerFn({
			venue: PODMAN_BACKEND,
			bin: "podman",
			logsDir: residentLogsDir,
			residentsDir: config.residentsDir,
			startersDir,
			egressEnv: egressEnv({ proxy: config.egressProxy, armed: config.egress }),
			options: async (entry) => {
				const job = await residentImageJob(entry);
				const pre = await preflight(job);
				if (residentImageReason(pre)) return residentImageRefusal(job, pre);
				const read = await (podmanInfo ?? readPodmanInfoFn)();
				const decision = decidePodmanJobUser({ platform: jobUserIdentity.platform, euid: jobUserIdentity.euid, egid: jobUserIdentity.egid, read });
				const chosen = resolvePodmanImageUser(decision, { capabilities: pre.capabilities ?? [], euid: jobUserIdentity.euid, egid: jobUserIdentity.egid });
				if (chosen.refused || chosen.unavailable) return { refused: "runtime-unavailable" };
				const parent = cgroupParentFor({ podman: true, cgroupManager: read?.answered === true ? (read.info?.cgroupManager ?? null) : null });
				return { user: chosen.user ?? null, relabel: chosen.relabel === true, cgroupParent: parent === null ? null : RESIDENT_CGROUP_PARENT };
			},
		});
	}
	// Issue #1152: the runtime each venue's residents are admitted on, for the detach gate of their 30-second egress check,
	// as a job's teardown hands in its own (issue #452): podman's the `podman info` the venue keeps (the podman jobs'
	// teardown's own), local's the job-user resolver's answer for the endpoint the venue last admitted on (its cached read,
	// read again past its age as a start would). Where neither has answered yet, `undefined`: the gate reads it itself.
	const residentRuntimes = {
		[DEFAULT_BACKEND]: async () => {
			if (!budgetEndpoint) return undefined;
			const read = await resolveJobUser(budgetEndpoint).catch(() => null);
			return read?.daemon?.answered === true ? runtimeFromFacts(read.daemon) : undefined;
		},
		[PODMAN_BACKEND]: async () => {
			const kept = podmanInfo?.peek?.();
			return kept?.info ? { podman: true, rootless: kept.info.rootless, version: kept.info.version } : undefined;
		},
	};
	// Issue #1219: what each model-side entry's models dial through the overlay, and the model endpoints among them, which
	// its grant lists and its start's refusals judge. An overlay that cannot be read dials nothing here: the model
	// admission refuses it first (`model-overlay-unreadable`).
	const residentDialsOf = (entry) => {
		if (entry?.side !== "model") return [];
		let overlay = null;
		try {
			overlay = readOverlayModels(config.globalPiDir);
		} catch {
			return [];
		}
		return residentModelDials(entry, { overlay, modelEndpoints: modelEndpoints.current ?? [], privateEndpoints: privateEndpoints.current ?? [] });
	};
	const residentEgress = makeResidentEgress({
		armed: config.egress,
		proxy: config.egressProxy,
		modelEndpointIdsOf: (entry) => residentModelEndpointIds(residentDialsOf(entry)),
		venues: Object.fromEntries(Object.values(residentVenues).map((v) => [v.venue, { bin: v.bin, grantsDir: grantsDirOf(process.cwd(), v.bin), readRuntime: residentRuntimes[v.venue] }])),
		now,
		log,
	});
	// The refusals that need the deployment and the disk, in `INT-RESIDENTS-BLOCK`'s order: the entry against this
	// deployment (both sides are built, so no credential field refuses as `credentials-not-built` here), then a model-side
	// entry's models against the catalog and the overlay (`residentModelAdmission`), then the folders on real paths. The
	// image and the venue's user are the venue's `options`; a writer's token and file secrets are resolved at its start.
	const residentPreStart = async (entry) => {
		if (!residentsDirUsable()) return { reason: "residents-dir-unwritable" };
		let projectIds = null;
		try {
			projectIds = (projects.current ?? []).map((p) => p.id);
		} catch {
			projectIds = null;
		}
		const refusal = residentStartRefusal(entry, {
			credentialsBuilt: true,
			modelSideBuilt: true,
			// Issue #1266: this worker delivers a resident's messages and reads its outbox (resident-message-flow.mjs). The
			// seam stays, so a build without them refuses such an entry loudly rather than run it with nobody carrying them.
			messagesBuilt: true,
			// Issue #1263: and reads an item's text for one with `forgeRead` (resident-forge-read.mjs), the same seam's way.
			forgeReadBuilt: true,
			allowlist: readEgressAllowlist(),
			providerHosts: [],
			privateEndpoints: (privateEndpoints.current ?? []).map((e) => e.id),
			modelDials: residentDialsOf(entry),
			dayCapMicros: optionalUsdMicros(config.dailyCostUsd, "PI_DAILY_COST_USD"),
			maxMemMiB: config.residentMax.memMiB,
			maxCpuCenti: config.residentMax.cpuCenti,
			projects: projectIds,
			starterDesk: (name) => starterDeskReady(startersDir, name),
		});
		if (refusal) return refusal;
		// Issue #1191: the fleet chat's worker makes its console token in the console's own tokens file and talks to the
		// console's own address, so the console must be on this host: refused before anything spends, never a chat that
		// cannot answer.
		// The address alone cannot say a console is here (unset, it is the loopback default): its tokens file must be too.
		if (entry.console === true && (fleetChatConsoleOf(process.env).refusal || !existsSync(tokensFilePath(process.env, process.cwd())))) return { reason: "console-not-local" };
		if (entry.side === "model") {
			const admitted = residentModelAdmission(entry, { readOverlay: () => readOverlayModels(config.globalPiDir) });
			if (admitted.refused) return { reason: admitted.refused, field: "models" };
		}
		let doc;
		try {
			doc = parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile);
		} catch {
			return { reason: "folder-unreadable", field: "folder" };
		}
		// The stores a local job's folder is refused too (`jobPlacementStores`, the job path's own list), beside the
		// deployment's folders: a resident's `/state` is read-write, so none of them may be or hold it.
		return residentFolderRefusal(entry.name, doc.residents ?? {}, {
			deployment: process.cwd(),
			triggers: dirname(onceTriggersFile),
			logs: config.logsDir,
			jobs: config.jobsDir,
			sessions: config.sessionsDir ?? null,
			residents: config.residentsDir,
			overlay: config.globalPiDir ?? null,
			authStore: jobPlacementStores.authStoreDir,
			mcpAuthStore: jobPlacementStores.mcpAuthStore(),
			agentAuthStore: jobPlacementStores.agentAuthStore(),
			scriptRoots: jobPlacementStores.scriptRoots,
			sandboxes: jobPlacementStores.sandboxDir,
			envelope: jobPlacementStores.envelopeFile ? dirname(jobPlacementStores.envelopeFile) : null,
			artifacts: config.artifactsDir ?? null,
			settings: config.settingsFile ? dirname(config.settingsFile) : null,
			...triggerMounts(doc.triggers),
		});
	};
	// The fleet kill switch (the `recovery-queue.mjs` precedent): `pi-jobs`, or this worker's own host queue, paused. Read
	// every tick, bounded, and FAIL CLOSED (`residentKillSwitch`): an answer that is not a boolean per queue in time is a
	// throw, and the supervisor then starts nothing.
	const residentKillSwitchRead = residentKillSwitch(cronQueue === runtimeQueue ? [runtimeQueue] : [runtimeQueue, cronQueue]);
	// Issue #1136, spend: a model-side resident's segments reserve over the job's own ledgers, read at each reserve: the
	// deployment's windows from the effective settings (the env's when the overlay is invalid), the scoped row of its
	// folder and the row of its project, and the model rows of its models. No envelope share: residents are outside an
	// envelope's split, and its deployment windows still count them.
	// Issue #1166: a resident's questions, asked by its page's question blocks and answered into its /inbox, through the
	// one question store; a question it asks arms the question sweep as a skill's does.
	// Issue #1495: the instances a resident's question's request is judged against, as a job's is (`requestForgeOf`).
	const residentForgeHosts = { gitlab: config.gitlab?.apiUrl ?? null, forgejo: config.forgejo?.apiUrl ?? null, azure: config.azure?.orgUrl ?? null };
	// Issue #1761: the numbers of the files in a resident's /inbox, which outlive its folder.
	const residentInboxSeq = makeResidentInboxSeq({ redis });
	// Issue #1704: the pictures its questions show, copied when they are asked, under the same limits as its pages.
	const residentPictures = makeResidentPictures({ residentsDir: config.residentsDir, storeDir: config.artifactsDir, limits: { maxFiles: config.artifactsMaxFiles, maxFileMb: config.artifactsMaxFileMb, maxRunMb: config.artifactsMaxRunMb }, host: config.workerName ?? null, now, log });
	const residentQuestions = typeof config.residentsDir === "string" && config.residentsDir !== "" ? makeResidentQuestions({ store: questionStore, seqs: residentInboxSeq, residentsDir: config.residentsDir, forgeHosts: residentForgeHosts, closedSites, pictures: residentPictures, onAsked: (opened = []) => {
		startQuestionSweep();
		// Issue #1326: its name stands where a job's id does.
		if (needsPerson) for (const q of opened) needsPerson.tell({ ...askedEventOf({ ...q, resident: true }), priority: q.priority, steps: q.steps, where: q.where, jobId: q.name, id: q.id, generation: q.generation });
	}, now, log }) : null;
	// Issue #1162: a resident's pages, read into the artifacts store under the host's artifacts limits and retention.
	const residentPages = makeResidentPagesRuntime({ residentsDir: config.residentsDir, storeDir: config.artifactsDir, limits: { maxFiles: config.artifactsMaxFiles, maxFileMb: config.artifactsMaxFileMb, maxRunMb: config.artifactsMaxRunMb }, retentionDays: config.artifactsRetentionDays, now, log });
	const residentSegments = makeResidentSegments({
		redis,
		dollarInputs: (entry) => {
			const settings = getSettings();
			const limits = scopedLimits.current;
			return {
				caps: dollarWindowCaps(settings.invalid ? config : settings),
				scope: dollarCapsFor({ kind: "local", folder: entry.folder }, limits),
				project: entry.project ? projectDollarCapsFor(limits, entry.project) : null,
				other: null,
				models: modelDollarRows(limits, entry.models ?? []),
			};
		},
		now,
		log,
	});
	// The deployment's ONE secrets resolver (issue #309: one host env and one forward list), shared by the jobs' processor
	// below and the residents' provider keys.
	const secretsResolver = makeSecretsResolverFn({ envProfiles: config.secretProfiles, roots: config.secretResolverRoots, timeoutMs: config.secretResolveTimeoutMs, forwardEnv: config.forwardEnv, hostEnv: env, log });
	// Its provider keys, resolved again at every start through the deployment's own resolver and the decision models' key
	// path, and the models.json copy written beside its other folders.
	const residentModels = makeResidentModelStart({
		residentsDir: config.residentsDir,
		readOverlay: () => readOverlayModels(config.globalPiDir),
		resolveSecrets: secretsResolver,
		overlayProfiles: () => {
			const settings = getSettings();
			return settings.invalid ? {} : (settings.secretProfiles ?? {});
		},
		hostEnv: env,
		authFromPi: config.authFromPi,
		forwardEnv: config.forwardEnv,
		endpoints: () => modelEndpoints.current ?? [],
		// Issue #1218: the providers this host binds to a subscription, whose credential is the connection's lease.
		bound: (entry) => residentBoundProviders(entry),
		log,
	});
	// Issue #1136, the writer side: a writer's token from the operator's renewable profile (`PI_RENEWABLE_PROFILES`, env
	// only), renewed through its drop and withdrawn before every stop, and its file secrets through the same resolver as
	// the jobs'. A token this worker's own GitHub App minted (`expiryOf`, read from the auth already resolved, never a new
	// call) is refused as pi-dispatch's own, as is one equal to a forge credential in the worker's environment.
	const residentAudit = makeResidentAudit({ logsDir: residentLogsDir, host: config.workerName, now });
	// Issue #1382: those rows, and the CLI's, copied to Valkey behind the file, so a console on any machine shows them. On every
	// worker, one that runs no resident among them: that it copies is what tells a quiet machine from a silent one.
	const residentAuditCopy = makeResidentAuditCopyFn({ redis, logsDir: residentLogsDir, host: config.workerName, retentionDays: config.logRetentionDays, now, log });
	// Issue #1263: the forge seam a resident's item reads take: this worker's own auth (`ensureAuth`), and for each read a
	// host of that forge whose every request carries the read's deadline signal, so a forge that does not answer is let go.
	// A forge counts as configured only while this worker holds its sign-in, or a transient failure left a re-resolve
	// behind (`authRetries`): a GitHub with no credential is `forge-unconfigured`, free, before the read is counted.
	const residentForgeReader = makeResidentForgeReaderFn({
		ensureAuth,
		configured: (kind) => Boolean(forges[kind]?.auth) || authRetries.has(kind),
		hostFor: (kind, { signal }) => {
			const fetchFn = (url, init = {}) => residentForgeFetch(url, { ...init, signal });
			if (kind === "github") {
				return makeHost({ log, octokitFor: (token) => {
					const request = new Octokit({ auth: token, ...octokitLogOptions(log), request: { fetch: residentForgeFetch } }).request;
					return { request: (route, params = {}) => request(route, { ...params, request: { ...params.request, signal } }) };
				} });
			}
			if (kind === "gitlab" && config.gitlab) return makeGitLabHostFn({ apiUrl: config.gitlab.apiUrl, fetchFn });
			if (kind === "forgejo" && config.forgejo) return makeForgejoHostFn({ apiUrl: config.forgejo.apiUrl, fetchFn });
			if (kind === "azure" && config.azure) return makeAzureHostFn({ orgUrl: config.azure.orgUrl, fetchFn });
			return null;
		},
	});
	// Issue #1240 (REQ-PROJECT-COUNCIL): a project's council, a stage of the run that asked. It reads the two request stores, the
	// live settings and the item with this worker's own credentials, and queues on the shared queue: no folder of any one
	// host is in it. Every minute a council whose job was lost is settled, and a decision nobody told it of is found: two small
	// reads where there is none, whatever the projects say, since a council turned off may still hold its project's money.
	// Issue #1241: a council that decides settles in the request's own store, on the projects file as it is on disk at that moment, never the last good
	// copy this worker holds, and only while every live host's row says that it reads such a decision.
	const councilRuntime = makeCouncilRuntimeFn({
		store: makeCouncilStore({ redis, now }),
		switches: makeCouncilSwitches({ redis, now }),
		settling: {
			projectsNow: () => loadProjects(config),
			hosts: async () => { const live = await readLiveHosts(redis, { now, prune: false }); return Array.isArray(live.hosts) && live.incomplete === undefined ? live.hosts : null; },
			answerWaits: async (source) => (await readPendingAnswer(source)).jobId !== null,
			capped: (request) => effectiveCostCapMicros(councilContinuation(request).maxCostUsd, deploymentMaxCostUsd() ?? null) !== null,
			seen: makeCouncilSeen({ logsDir: config.logsDir }),
			stop: makeCouncilStop({
				approvals: approvalStore, questions: questionStore,
				queues: async () => [runtimeQueue, ...(await discoverHostQueuesReporting(redis)).names.map((name) => recoveryQueues.host(name))],
				remove: (found) => removeQueuedJob({ redis, ...found, touchStore, touchOutbox, now }),
				cancel: ({ jobId }) => requestCancel({ redis, jobId, ackTimeoutMs: 5_000 }), standing: pauseStore.standing, now,
			}),
			audit: makeCouncilAudit({ logsDir: config.logsDir }),
			feed: (event, fields) => lifecycleFeed.write(event, fields),
			waitsPaused: async (kind, request) => kind === "question" && ["live", "woken"].includes(await pauseStore.standing(request.id, request.generation)),
			enqueue: (kind, request) => (kind === "approval" ? enqueueCouncilApproval(request) : enqueueContinuation(request, councilContinuation(request))),
			// The run as it was queued, and the forge's comment trigger as the file has it at this moment.
			replyWay: (kind, request) => councilReplyWay(commentTriggerOf(entriesAsWritten(parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).triggers), request.kind), { steer: (kind === "approval" ? councilApprovalFields(request) : councilContinuation(request)).steer === true }),
			comment: (kind, request, text) => comment(kind === "approval" ? request.resumeJob : continuationFields(request), text),
		},
		projects: () => projects.current,
		approvals: approvalStore,
		questions: questionStore,
		approvalPolicy: approvalPolicyOf(checkApprovalPolicy),
		questionPolicy: checkTriggerPolicy,
		councilOff: makeCheckCouncilOff({ triggersPath: onceTriggersFile }),
		taskEnds: async (source) => {
			const got = await workStore.read(workItemOf(source.kind, source.repo, source.target));
			if (got.error !== undefined || got.newer) throw new Error("the task's work record could not be read");
			return taskEnding(got.record ?? null);
		},
		settledAnswers,
		roadmapRequests: makeRoadmapRequests({ store: roadmapStore, projects: () => projects.current, redact: makeRedactor() }),
		standingAnswers: () => knowledge.fresh(liveStandingAnswers()),
		mint: (source) => readTokenFor(source.repo, source.kind, "a council"),
		remoteUrlFor: (source) => cloneUrlFor(source.repo, source.kind),
		readItem: (ask) => residentForgeReader.read(ask),
		selfId: (kind) => (kind === "azure" ? forges.azure?.auth?.selfId?.id : forges[kind]?.auth?.selfId) ?? null,
		resolveClassifier,
		enqueue: (reference, jobId) => enqueueCouncilJob(runtimeQueue, reference, jobId),
		jobState: async (jobId) => { const job = await runtimeQueue.getJob(jobId); return job ? job.getState() : "missing"; },
		pauseMarks,
		env, now, log,
	});
	councilOverruled = councilRuntime.overruled;
	councilRunEnded = councilRuntime.runEnded;
	councilBack = councilRuntime.giveBack;
	const councilTicker = setInterval(() => { void councilRuntime.tick(); }, 60_000);
	councilTicker.unref?.();
	const residentCredentials = makeResidentCredentials({
		residentsDir: config.residentsDir,
		profiles: config.renewableProfiles ?? {},
		resolveSecrets: secretsResolver,
		overlayProfiles: () => {
			const settings = getSettings();
			return settings.invalid ? {} : (settings.secretProfiles ?? {});
		},
		hostEnv: env,
		isOwnToken: (token) => {
			const minted = forges.github?.auth?.expiryOf?.(token);
			return minted !== null && minted !== undefined;
		},
		audit: residentAudit,
		host: config.workerName,
		now,
		log,
	});
	let residentHostBudget = null;
	const residentSupervisor = makeResidentSupervisorFn({
		entries: residentEntriesNow,
		forgeHosts: residentForgeHosts,
		workerName: config.workerName,
		host: config.workerName,
		venues: residentVenues,
		leaseFor: (name) => makeResidentLease({ redis, name, host: config.workerName, now }),
		readLease: (name) => readResidentLease(redis, name),
		state: {
			readPauses: () => readResidentPauses(redis),
			setPaused: (name, fields) => setResidentPaused(redis, name, { ...fields, now }),
			writeStatus: writeResidentStatus,
			pushSegment: pushResidentSegment,
			// Issue #1153: the duplicate-name note, outside the fence, so a doctor or a console can tell two workers of one
			// name from this worker's own restart.
			noteElsewhere: (name, fields) => writeResidentElsewhereNote(redis, name, fields),
			// Issue #1164: the living page, each behind the lease's fence.
			writePage: writeResidentPage,
			refusePage: refuseResidentPage,
			clearPage: clearResidentPage,
			// Issue #1191: a person's restart, read once a tick and taken behind the lease's fence.
			readRestarts: (names) => readResidentRestarts(redis, names),
			takeRestart: takeResidentRestart,
		},
		hostBudget: () => residentHostBudget,
		// Issue #1191: the fleet chat's relay: its console token in this process, its messages through Valkey.
		chat: makeFleetChatRelay({ redis, env: process.env, log }),
		egress: residentEgress,
		records: { ...residentRecords, current: (name) => currentResidentSegment(residentLogsDir, name) },
		audit: residentAudit,
		feedFilter: makeResidentFeedFilter({ logsDir: config.logsDir, residentsDir: config.residentsDir, now, log }),
		isPaused: residentKillSwitchRead,
		preStart: residentPreStart,
		spend: residentSegments,
		models: residentModels,
		credentials: residentCredentials,
		// Issue #1605: a resident's project, whose logins count for a provider its entry names none for, and which may hold it to some (issue #1778).
		projectChoice: (id) => (projects.current ?? []).find((row) => row.id === id) ?? null,
		loginGroups: () => loginDeps.loginGroups(),
		// Issue #1218: a model side on a subscription, through the jobs' own subscription runtime, and each Claude adapter's
		// staged folder found on this host from the container path the snapshot names.
		subscriptions: subscriptions?.runtime ? {
			check: (job) => subscriptions.runtime.check(job),
			prepare: (job, opts) => subscriptions.runtime.prepare(job, opts),
			extend: (snapshot, opts) => subscriptions.runtime.extend(snapshot, opts),
			current: typeof subscriptions.runtime.current === "function" ? (snapshot) => subscriptions.runtime.current(snapshot) : null,
			watch: typeof subscriptions.runtime.watch === "function" ? (snapshot, fn) => subscriptions.runtime.watch(snapshot, fn) : null,
			adapterHostRoot: (root) => {
				const prefix = `${CONTAINER_GLOBAL_PI_DIR}/`;
				if (!config.globalPiDir || typeof root !== "string" || !root.startsWith(`${prefix}packages/`) || root.includes("..")) return null;
				return join(config.globalPiDir, root.slice(prefix.length));
			},
		} : null,
		pages: residentPages,
		questions: residentQuestions,
		// Issue #1266: a resident's messages, delivered into its /inbox/messages and sent from its /pages/outbox.json through
		// the one message store, each behind its own lease and audited on this host.
		// Issue #1263: with the reads runtime its outbox's item reads go to, each read with this worker's own forge credential
		// (a GitHub App token narrowed to one repository's issues and pull requests, read only; another forge's token as it
		// is), on the host, outside the tick, its text written into the resident's /inbox/items. No token enters a container.
		messages: typeof config.residentsDir === "string" && config.residentsDir !== "" ? (() => {
			const store = makeResidentMessages({ redis, now });
			const reads = makeResidentForgeRead({ store, residentsDir: config.residentsDir, audit: residentAudit, host: config.workerName, forge: residentForgeReader, now, log });
			return makeResidentMessageFlow({ store, seqs: residentInboxSeq, residentsDir: config.residentsDir, audit: residentAudit, host: config.workerName, reads, now, log });
		})() : null,
		// Issue #1192: a resident's own pins, from its pins file, into `artifact:pins`, its answer into its /inbox.
		pins: makeResidentPinsSync({ redis, now, log }),
		roadmap: makeResidentRoadmapSync({ applyRoadmapEdit, redis, readLanes: (project) => roadmapEditOf({ project, own: null }), now, log }),
		// Issue #1317: the notes its residents propose, judged as a run's are, beside the pass that finds them.
		notes: residentNotes,
		views: makeResidentViewsSync({ store: projectViews, redis, now, log }),
		residentsDir: config.residentsDir,
		// Issue #1456: nobody presses for a resident's turns, so it keeps a number where the deployment lifted its own.
		maxTurns: turnsAsNumber(config.maxTurns),
		now,
		log,
	});
	const liveProcessors = makeLiveProcessors();
	// Issue #1422 (DES-DISK-CLEANS-ONLY-ITS-OWN, DES-HOST-FAULT-IS-NOT-THE-TASKS): this machine's disk and the jobs it lost.
	// What it does with a job that ends is late bound: `failLost` is the failed listener's own path, below.
	let failLost = () => {}, madeWorker = null;
	// Issue #1605: what holds it to the login of its first attempt, too.
	const keepAttempt = async (job) => {
		void keepLoginPin(redis, job.id);
		await keepModelAttempt(redis, modelAttemptIdOf(job.queueName, job.id));
		if (job.data?.modelSelection) await keepModelSelection(redis, identityForModelSelection(job, { queueName: job.queueName }));
	};
	diskKeeping = makeDiskKeepingFn({
		config, redis, deployDir: process.cwd(), triggersPath: onceTriggersFile, now, log, dockerEnv: env, backends, containerGone: containerGoneFn ?? backends.containerGone,
		podmanRoot: podmanInfo ? ((await podmanInfo().catch(() => null))?.info?.graphRoot ?? null) : null,
		queues: cronQueue === runtimeQueue ? [runtimeQueue] : [runtimeQueue, cronQueue],
		queueOf: queueNamed,
		questions: questionStore,
		folderTasks: folderTaskStore,
		newTasks: makeNewTasks({ redis }),
		activity: containerActivity,
		reapSandboxes: (options) => reapSandboxes(options),
		reapRunFiles: async (options) => { await reapArtifacts(options); await reapResidentPages(options); },
		supervisor: () => madeWorker?.consumerSupervisor,
		closePaused: () => {
			if (pauseBoard.size === 0) return;
			log("question_pause_disk_critical", { waiting: pauseBoard.size });
			pauseBoard.closeAll("disk");
		},
		// The hook's words are tokens alone (on-failure.mjs), so the disk is named in the first.
		notice: ({ volumes }) => { for (const id of volumes) onFailure?.({ jobId: `host-disk-${id}`, outcome: "failed", reason: DISK_HOLD_REASON }); },
		tell: (job) => comment({ ...job.data, id: job.id }, HOST_FAULT_COMMENT),
		giveUp: (job, _entry, why) => failLost(job, why),
		afterRetry: async (job) => {
			await keepAttempt(job);
			void faults.wellAgain().catch(() => {});
		},
	});
	// Issue #1580 (DES-ONE-FAULT-ONE-REQUEST). The queue's own word of an end starts its passes, and so does each minute.
	const publicWords = publishRedactor(secretValuesIn(env));
	let runDoctor = null, endStopped = () => {};
	const itemHasJob = makeItemBusy({ queues: everyJobQueue });
	const findSecretBundle = makeFindSecretBundle({
		triggersPath: onceTriggersFile,
		log,
		bundlesDeclared: () => {
			if (Object.keys(config.secretBundleProfiles ?? {}).length > 0) return true;
			const settings = getSettings();
			return !settings.invalid && Object.keys(settings.secretBundles ?? {}).length > 0;
		},
	});
	const faults = makeFaultHoldFn({
		store: makeFaultStore({ redis, settings: () => config.faults, now, log }), settings: () => config.faults, host: config.workerName, redis,
		defaults: { image: config.jobImage, venue: config.defaultBackend },
		// The processor gives none to a chained or a manual job, and refuses one whose automation it cannot find.
		bundleOf: (job) => {
			if (job.data.trigger == null || job.data.parentJobId !== undefined || job.data.chainDepth !== undefined) return null;
			const found = findSecretBundle(job.data, { project: projectOf(job.data, projects.current) });
			return found.optedOut === false ? found.bundle.profile : null;
		},
		recordOf: (end) => buildRecord({ ...end, host: config.workerName, defaultBackend: config.defaultBackend }),
		// What a machine or a provider said, for the request alone: no issue, no agent and no viewer reads it.
		saidOf: (error, providerSaid) => {
			const said = (providerSaid ? [providerSaid] : [error?.message, error?.cause?.message]).filter((text) => typeof text === "string" && text !== "");
			return redactText([...new Set(said)].join(": "), { redact: publicWords, max: FAULT_SAID_MAX }) || null;
		},
		queues: () => (cronQueue === runtimeQueue ? [runtimeQueue] : [runtimeQueue, cronQueue]), queueOf: queueNamed, allQueues: everyJobQueue,
		otherMachines: async () => {
			const live = liveHostNamesOf(await readLiveHosts(redis, { now, prune: false }));
			if (live === null) throw new Error("the live machines could not be read");
			return [...live].some((name) => name !== config.workerName);
		},
		doctor: async () => {
			if (runDoctor === null) return null;
			const from = now();
			await runDoctor();
			// Only what it wrote now: a run that could not start leaves the record of an earlier look.
			const looked = parseDoctorRecord(await redis.get(doctorKey(config.workerName)));
			return looked !== null && looked.at >= from ? looked.checks : null;
		},
		// A schedule's next run always waits, delayed until its time: that one is no run yet.
		startedAgain: (is, job) => itemHasJob(new Set(), { except: String(job.id), also: (data, state) => (state !== "delayed" || cronJobId(data) === null) && is(data) }),
		stays: (job, run) => endStopped(job, run),
		beforeRetry: async (job) => {
			await keepAttempt(job);
			if (job.data?.steer === true) await redis.del(inboxKeys(runIdOf(job)).closed);
			if (job.data?.followUp !== undefined) await followUps.stoppedByFault(job.data, String(job.id));
		},
		tellHeld: async (job, run) => {
			const item = { ...job.data, id: job.id };
			// One that stopped before has a comment already, which says by now that it goes on. One that cannot be edited any more gets another.
			const stands = run.comment !== undefined && (await statusEdit(item, run.comment, FAULT_HELD_COMMENT)).stop === undefined;
			const posted = stands ? { id: run.comment } : isForgeKind(job.data?.kind) ? await statusPost(item, FAULT_HELD_COMMENT) : null;
			const receipt = receiptOf(job, { held: run.reason ?? "" });
			if (receipt !== null) void receiptPoster.post({ jobId: job.id, send: () => comment({ ...job.data, id: job.id }, receipt), stands: async () => (await queueNamed(job.queueName)?.getJob(job.id))?.finishedOn == null });
			return posted?.id ?? null;
		},
		page: (job, reason) => void onFailure?.({ jobId: job.id, outcome: "failed", reason }),
		// Issue #1326: the fault's own request, once for the fleet; the failure script above has the run that showed it.
		...(needsPerson ? { onOpened: ({ id, cause }) => needsPerson.tell({ event: "fault", cue: cause, jobId: id, id }) } : {}),
		tellAgain: async (job, run, fault) => {
			const told = await statusEdit({ ...job.data, id: job.id }, run.comment, fault.closedBy?.why === "run" ? FAULT_OVER_COMMENT : FAULT_GOES_ON_COMMENT);
			return told.ok === true || told.stop !== undefined;
		},
		log, now,
	});
	faultOwes = (jobId) => faults.owes(jobId);
	extraClosers.push(faults);
	await diskKeeping.guard.first();
	// Issue #1361: a machine that is being retired takes no job from its first moment on.
	const machineStart = config.hostRequests ? await machineBeforeWorkerFn({ config, deployDir: process.cwd(), connection: valkeyConn, log }) : "go";
	const worker = createWorkerFn({
		liveProcessors,
		endpointSlots,
		inFlight: folderSlots,
		connection: valkeyConn(),
		// Issue #596, phase 2 (DES-HOST-BUDGET): the host budget's inputs. `createWorker` builds the ONE budget from them and
		// shares it between both queues' processors. The settings and the default size were refused at boot if bad.
		hostBudget: {
			settings: config.hostBudget,
			jobDefault: { memMiB: config.jobSize.memMiB, cpuCenti: config.jobSize.cpuCenti },
			readFacts: readHostFacts,
			onRefresh: syncCpuReserve,
			// Issue #1136: what the residents assigned to this worker reserve, subtracted in every refresh, never a ledger entry.
			residentReservations: () => residentSupervisor.reservations(),
			// Issue #681: asked of the venue that holds the container, through the registry. This used to pick the CLI from the
			// venue's name and send every venue but podman to docker, so a third venue's orphan was either freed while it still
			// ran (docker lists no such name) or never freed (no docker on the host).
			containerGone: containerGoneFn ?? backends.containerGone,
			// AFTER the boot reaper (above), every blessed venue's remaining job containers, seeded into the ledger
			// as orphans from their size labels. PER VENUE (gate round 2 of phase 2): a venue that cannot be listed
			// stops only its own jobs until a tick reads it, because a container nobody counted is an overcommit, while the
			// other venue's jobs run. A venue that holds no container by construction counts as none rather than as unread:
			// its binary is absent (ENOENT, nothing of it can run), or its boot job-user decision is `unmappable` for a
			// cause that refuses a boot (the venue's boot-refusing set: every job on it is refused before a container, so this
			// worker starts none there). A cause decided from one unreadable answer is re-decided per job and can clear, so
			// it leaves the venue unread.
			// Issue #681: every BLESSED registered venue, each listed by its own bundle; it used to be local and podman by name,
			// so a third venue was never seeded and its leftover containers were never counted. Only local and podman have a
			// boot job-user decision; another venue's holds-none rule is ENOENT alone.
			survivors: Object.fromEntries(
				Object.entries(backends.listers())
					.filter(([backend]) => config.backends.includes(backend))
					.map(([backend, list]) => {
						const [decision, stable] = backend === DEFAULT_BACKEND ? [bootDecision, BOOT_REFUSING_JOB_USER_CAUSES] : backend === PODMAN_BACKEND ? [bootPodmanDecision, PODMAN_BOOT_REFUSING_CAUSES] : [null, new Set()];
						return [
							backend,
							async () => {
								try {
									return (await list()).map((c) => ({ ...c, venue: { backend } }));
								} catch (error) {
									if (error?.code === "ENOENT" || (decision?.mode === "unmappable" && stable.has(decision.cause))) return [];
									throw error;
								}
							},
						];
					}),
			),
			defaultVenue: config.defaultBackend,
			now,
			log,
		},
		// #227. The abort path's stop, resolved per job rather than hard-wired to docker. A container NAME is
		// not enough to find the runtime holding it once there is more than one venue.
		stopContainer: backends.stopContainer,
		// The NAME the abort stops, built by the venue that will build the container rather than by the local
		// adapter reached for directly -- the name and the stop have to come from the same venue.
		containerName: backends.containerName,
		hostQueue,
		// Names the BullMQ Worker, which makes `getWorkers()` rows tell hosts apart -- bullmq appends
		// `:w:<name>` to the client name and `moveToActive` stamps `processedBy` onto each active job's
		// hash, so per-job host attribution arrives for free. A NICETY on top of the registry and never the
		// source of truth: that call rests on CLIENT SETNAME, which bullmq's own doc-comment says some
		// providers do not support, and a host list that silently empties cannot be what a decision reads.
		name: config.workerName,
		concurrency: bootConcurrency,
		getSettings,
		readModelRoles,
		readModelPools,
		readModelAgents,
		findAgent: makeFindAgent({ triggersPath: onceTriggersFile, lastValid: lastValidTriggers }),
		talkAgent: sessionStore.talkAgent,
		redis,
		recordRun,
		settledRecord,
		previousRecord,
		extraClosers,
		// REQ-SCOPED-PAUSE-WINDOWS: the processor defers a job whose folder/repo is inside an active window.
		// Reads the live-reloaded ref, so an operator edit takes effect on the next job without a restart.
		pauseUntil: (job, now) => pauseUntilMs(pauseWindows.current, job, now),
		// Issue #1298: the same judgement with the window that decides it, which the wait's record names.
		// Issue #1604: paid work on no repository and no folder has no scope, and waits under a window over everything.
		pauseHold: (job, now) => (heldByEverything(job) ? pauseHoldOfEverything(pauseWindows.current, now) : pauseHoldOf(pauseWindows.current, job, now)),
		// Issue #761: while the file on disk was written by a newer pi-dispatch, `pauseUntil` above reads the last good
		// windows, which may not pause what the file pauses, so every job waits for this host's upgrade instead.
		pauseWindowsNewer: () => pauseWindows.newer === true,
		// Issue #761: while the triggers file on disk was written by a newer pi-dispatch, every reader of it holds a last
		// good copy or refuses, so every job waits for this host's upgrade instead (the processor's first gates).
		triggersNewer: () => triggersState.newer === true,
		// Issue #242: the scoped-limits snapshot the pickup gate and the scoped budget read, once per
		// pickup, from the live-reloaded ref -- same next-job grain as pauseUntil above.
		scopedLimits: () => scopedLimits.current,
		// Issue #499: the projects snapshot, read by the pickup gate once, beside the limits snapshot above.
		projects: () => projects.current,
		// Issue #596: the deployment's default job size, the two settings `loadConfig` already refused at boot if bad. ENV
		// ONLY, never the settings overlay, so a size cannot change under a running worker.
		jobSizeEnv: { PI_JOB_MEMORY: env.PI_JOB_MEMORY, PI_JOB_CPUS: env.PI_JOB_CPUS },
		// Issue #504 part B: the live envelope and its digest, and the reconcile the pickup runs before it narrows a job's
		// dollar ledgers by the applied split. Without an envelope `current()` is null, and `fleetGoverned` asks whether an
		// applied split exists: if it does, this host's jobs refuse as envelope-mismatch rather than run ungoverned.
		allocation: { current: () => (envelope.current ? { envelope: envelope.current, digest: envelope.digest } : null), reconcile: allocationState.reconcile, fleetGoverned: allocationState.fleetGoverned },
		// Issue #230. The `after` ceiling is read per pickup from config rather than frozen into the
		// processor, so it is one value with one home; the wait state shares the budget's redis client
		// because it describes the same delayed jobs that client already reasons about.
		afterMaxMs: () => config.waitAfterMaxMs,
		// Issue #1126: the dated request's horizon, PI_DEFERRED_START_MAX_MS, read per pickup from config like its sibling.
		deferredStartMaxMs: () => config.deferredStartMaxMs,
		// Issue #888: the deployment's job limits (PI_JOB_IDLE_MINUTES, PI_JOB_STALL_MINUTES, PI_JOB_MAX_MINUTES), read per pickup
		// from config so they have one home; a trigger's own take precedence (job-limits.mjs `effectiveJobLimits`).
		jobLimits: () => ({ idleMinutes: config.jobIdleMinutes, stallMinutes: config.jobStallMinutes, maxMinutes: config.jobMaxMinutes }),
		waitState: makeWaitState({ redis }),
		// The polled tier's bounds, read per pickup from config so they are one value with one home. The
		// slot count is a CEILING the gate clamps against the live concurrency, never the final number.
		// The fleet-wide half of the wait-check bound (issue #57), armed on the same predicate as the host
		// queue: declaring a name is declaring a fleet. Its TTL is DERIVED rather than guessed -- the gate
		// holds the lease across every profile in turn, each bounded by the check timeout, so one timeout
		// per profile plus one for the overhead between them.
		// The fleet-wide half of a scoped `concurrent` ceiling. Its TTL is `SCOPE_CLAIM_TTL_MS`. Until issue #888 a TTL
		// above the 30-minute ceiling could not expire underneath a live job, and nothing refreshed the claim. Since #888
		// a job runs as long as it keeps working, and a claim expiring under it would let another host start a second
		// container on a scope the operator limited to one, so the processor renews every claim it holds while its job
		// runs (index.mjs `CLAIM_REFRESH_MS`), each refresh acting only on a key still its own (fleet-lease.mjs).
		scopeLease: hostQueue ? makeFleetLease({ redis, holderPrefix: config.workerName, keyFor: scopeSlotKey, ttlMs: SCOPE_CLAIM_TTL_MS, log }) : null,
		// Issue #1394: the named locks. Always through Valkey, on one host or many: the line that orders waiters oldest first
		// is shared, and a lock fails closed (named-locks.mjs). The claim's life is the scope claim's, renewed while the job
		// runs. The list is read per pickup from this host's own live triggers file and the job's carried list
		// (`makeFindLocks`), and the wait limit per pickup from config (`PI_LOCK_WAIT_MAX_MS`).
		lockStore: makeLockStore({ redis, holderPrefix: config.workerName, ttlMs: SCOPE_CLAIM_TTL_MS, log }),
		findLocks: makeFindLocks({ triggersPath: onceTriggersFile, log }),
		// Issue #1610: the size a job's trigger sets, read at every pickup from the same file, never from the job.
		// A decision on a parked approval takes the size of the run that asked for it.
		findTriggerSize: makeFindTriggerSize({ triggersPath: onceTriggersFile, log, readApproval: (id) => settleWithin(approvalStore.read(id), 2500, { error: "store-unavailable" }) }),
		lockWaitMaxMs: () => config.lockWaitMaxMs,
		// Issue #503: the fleet-wide half of a model endpoint's `slots`, armed like the scope lease (declaring a name is
		// declaring a fleet) and with its TTL for its reason: the claim lives as long as the job's container, renewed
		// while it runs since issue #888. Without a declared name only the in-process bound applies, per host.
		endpointLease: hostQueue ? makeFleetLease({ redis, holderPrefix: config.workerName, keyFor: endpointSlotKey, ttlMs: SCOPE_CLAIM_TTL_MS, log }) : null,
		// The endpoint gate's snapshot, read per pickup: the live-reloaded declaration and the overlay models.json, which
		// the operator edits without a restart too. Read only when an endpoint is declared (the gate's own rule).
		modelEndpoints: () => modelEndpoints.current,
		// Issue #918: the live-reloaded private endpoint declaration, read per pickup by the private endpoint gate.
		privateEndpoints: () => privateEndpoints.current,
		overlayModels: () => readOverlayModels(config.globalPiDir),
		checkLease: hostQueue
			? makeFleetLease({
					redis,
					holderPrefix: config.workerName,
					keyFor: checkSlotKey,
					ttlMs: config.waitCheckTimeoutMs, // a floor; the gate passes the real one, derived from the profile count
					log,
				})
			: null,
		checkSlotCount: () => config.waitCheckSlots,
		checkTimeoutMs: () => config.waitCheckTimeoutMs,
		intervalMs: () => config.waitIntervalMs,
		maxWaitMs: () => config.waitMaxMs,
		maxChecks: () => config.waitMaxChecks,
		maxFaults: () => config.waitMaxFaults,
		deps: {
			collectChain,
			collectPlan,
			// Issue #646: the late-message branches at the processor's settle (index.mjs `settleSteer`).
			onLateForge: lateForge,
			watchRuntime,
			questionGroupRuntime,
			questionGroupStore,
			questionCaptureEnabled: () => {
				try { return parseTriggersDocument(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile).zeroTouch?.capture === true; }
				catch { log("question_capture_unavailable", { reason: "configuration-unreadable" }); return false; }
			},
			touchStore,
			touchOutbox,
			touchNow: now,
			collectWatch: watchRuntime.collect,
			// Issue #638: held replies at the processor's settle (index.mjs `settleSteer` calls it first). Wired, it also arms
			// the keeper that makes an awaitInput run reachable while it runs.
			settleHeld: heldSettle,
			// The take inside the park sequence (processor.mjs), which starts the held answer before the parked comment.
			takeHeld: heldSettle.take,
			messagesTtlMs, // issue #1603: how long the senders of a run's messages are kept, its record's own life
			// Issue #1108: a paid model pool check, resolved at pickup like a grouping job.
			modelPoolCheckRuntime,
			// Issue #1097: a dispatcher decision, resolved at pickup, collected after its container.
			dispatcherRuntime,
			// Issue #834: a merge gate step, answered before any slot (index.mjs), and a grant's review, resolved at pickup.
			mergeGate,
			mainChecks,
			mergeReview,
			// Issue #1604: the end of a pause window over everything, kept with the job it held.
			pauseMarks,
			// Issue #1308: a look at what became of a run's work, answered before any slot too, and the mark of a run's start.
			outcomes,
			// Issue #1571: and a person's step on a proposed change.
			protectedChanges,
			// Issue #1240: a project's council, asked by a park, resolved at pickup, counted after its container.
			councilRuntime,
			// Issue #1358: a draft of a task, resolved at pickup and collected after its container.
			taskDrafts,
			fixDrafts,
			// And the run of a folder's task: whether it still stands, and what it changed.
			folderTasks,
			workflowRuntime,
			// Issue #1136: the job lifecycle feed, and the venue a job that names none runs on, which its `started` line names.
			lifecycleFeed,
			// Issue #1422: the run slot of an attempt this machine lost, carried by the one that follows it.
			hostRetrySlot: (job) => diskKeeping.outage.slotKept(job),
			noteRunSlot: (job, held) => diskKeeping.outage.ran(job, held),
			hostWait: (job, error, options) => diskKeeping.outage.judge(job, error, options),
			// Issue #1580: whether several runs were stopped by one fault, and what waits for it.
			faults,
			defaultVenue: config.defaultBackend,
			// Issue #1357: the title of the item a run starts on, for operators alone (work-record.mjs `makeWorkTitleNote`).
			noteWorkTitle,
			takenDollars,
			// A lost-lock replay of a settled record: that record wrote the job's `ended` line, so the completed listener writes
			// none.
			lifecycleEnded: (job) => markEnded(job),
			localEventRuntime,
			// Issue #920: a forge job's /artifacts folder, staged before its container and kept after it (index.mjs).
			artifacts: artifactsRuntime,
			localWorkspaceIdentity: readLocalWorkspaceIdentity,
			localContainerGone: containerGoneFn ?? backends.containerGone,
			answerDraftRuntime,
			answerDraftStore,
			// The one-shot pre-spend check (issue #231): reads the same file the disarm writes, refuses
			// only on a FOREIGN positive mark (index.mjs binds the real queue jobId so a retry of the
			// spending delivery is excused). In the compose topology this check is the once-enforcement
			// layer, because the receiver's single-file :ro mount pins a dead inode until restart.
			checkOnceSpent: makeCheckOnceSpent({ triggersPath: onceTriggersFile }),
			// Issue #1359: a start an earlier release's receiver made after the switch.
			checkAutomationGone: makeCheckAutomationGone({ triggersPath: onceTriggersFile }),
			checkSwitchedOff: makeCheckSwitchedOff({ since: switchedOff }),
			checkOnlyWhenOff: makeCheckOnlyWhenOff({ triggersPath: onceTriggersFile, readStates: (source) => healthStore.read(source), now, log }),
			// Issue #310. The free provider-credential gate, bound from EXACTLY the values the container builder
			// is handed, and asserted to be the same by a wiring test. A gate that resolves against different
			// inputs than the writer is the divergence class this whole cluster of issues is about: it would pass
			// a job the container then refuses, or refuse one the container would have run. `agentDir` is
			// defaulted by both, from the same `hostEnv`.
			//
			// A processor dep and NOT a backend bundle member: the bundle is a closed set about how a venue runs
			// a container, and this is a question about the deployment, asked before any venue is chosen.
			//
			// A PROBE: whatever it resolves is dropped on the floor. The credential itself is read where it always
			// was, inside buildContainerEnv, so no live key is ever in scope in the processor.
			// Issue #503: `modelEndpoints` is the pickup's snapshot, the same one runContainer hands buildContainerEnv.
			subscriptionRuntime: subscriptions?.runtime ?? null,
			// Issue #1843: the same questions for an agent that is not pi, which signs in by itself.
			agentRuntime,
			planCredits: subscriptions?.credits ?? null, // issue #1606: what an attempt takes of the credit that comes with a plan
			...loginDeps,
			// Issue #1397: both from one reader of the bindings (`boundSubscriptionProviders`): whether any of the job's routes
			// is bound, and which, for the image capability a route's token mode needs (a Google AI Ultra plan's).
			subscriptionAuthRequired: async (job) => (subscriptions ? (await boundSubscriptionProviders(job, subscriptions.auth.check)).length > 0 : false),
			subscriptionProviders: async (job) => (subscriptions ? boundSubscriptionProviders(job, subscriptions.auth.check) : []),
			// The gate above, defined before the registry's first beat, which asks it too (issue #1155).
			checkProviderCredential,
			// Issue #502. The model-exists gate: pi's builtin catalog, then the overlay models.json, read at most once per
			// job and only when a model is not builtin, so the operator's edits apply without a restart. The SAME file
			// the endpoint gate reads, through the same reader, so absent, unreadable and unparseable mean one thing.
			checkModelsKnown: (refs) => checkModelsKnown(refs, { readOverlay: () => readOverlayModels(config.globalPiDir) }),
			checkFailoverCandidate: async (job, { models, endpoints }) => {
				const egress = failoverEgressRequired(job, { egress: config.egress, defaultBackend: config.backends[0] });
				if (egress) await egressLists.proveAnySite?.(job);
				return checkFailoverCandidate(job, {
					models, endpoints, egress, allowlist: egress ? egressLists.allowlist(job) : [], siteOpen: egress ? (egressLists.siteOpen?.(job) ?? null) : null,
					credential: async (candidate, { modelEndpoints }) => {
						if (subscriptions) {
							const checked = await subscriptions.auth.check(candidate.provider, { login: loginOf(candidate, candidate.provider) });
							if (checked.managed) return checked;
						}
						// Issue #967: a candidate whose provider key the trigger declares as a run secret is eligible on that
						// declaration, as the pickup's own gate admits it: the candidate job carries the job's `secrets`, so
						// a random-pool draw or a fallback on that provider needs no key in the worker's environment.
						if (declaredProviderKey(candidate, { forwardEnv: config.forwardEnv }) !== null) return { ok: true };
						try {
							resolveProviderCredential({ provider: candidate.provider, hostEnv: env, authFromPi: config.authFromPi, forwardEnv: config.forwardEnv, modelEndpoints });
							return { ok: true };
						} catch (error) {
							if (error?.piDispatchTransient) return { unavailable: true };
							if (error?.piDispatchConfig) return { ok: false };
							throw error;
						}
					},
				});
			},
			// Issue #503 part 7: the builtin catalog's model object, for the zero-rated check that lets a job on local
			// zero-rated models reserve nothing in the dollar windows (processor.mjs, `zeroRatedVerdict`).
			builtinModel,
			// Issue #502. The deployment's allowed-model list (PI_ALLOWED_MODELS), null = unrestricted. Env only, and
			// handed to the processor here rather than through the settings overlay, which a model-callable tool writes.
			// index.mjs folds it into the effective job (`effectiveJobOf`) under the trigger's own `run.models`.
			allowedModels: config.allowedModels,
			// Issue #230. The same file and the same fail-open posture, but its own mtime-cached read: this one
			// asks whether the AUTHORED entry declares wait conditions the job arrived without, which is how a
			// service below the version floor turns a wait into a paid run nothing can tell from a correct
			// one. In the compose topology the worker's read is the live inode while the receiver's is dead
			// until restart, which is exactly the deployment where the skew happens.
			checkWaitSkew: makeCheckWaitSkew({ triggersPath: onceTriggersFile }),
			checkModelSelectionPolicy: makeCheckModelSelectionPolicy({ triggersPath: onceTriggersFile, allowedModels: config.allowedModels, lastValid: lastValidTriggers }),
			checkMergePolicy: makeCheckMergePolicy({ triggersPath: onceTriggersFile }),
			// Issue #918: the private endpoints a job's trigger still grants it, from the live file before every attempt.
			checkPrivateEndpoints: makeCheckPrivateEndpoints({ triggersPath: onceTriggersFile }),
			// Issue #505. Whether the live file still flags a portfolio job's cron trigger, read when such a job is picked
			// up, from the same file and by the same rule as the two checks above (built once, beside collectPlan).
			checkPortfolioFlag,
			// Issue #1254: the project a roadmap job's cron trigger still keeps, from the same file by the same rule, and the
			// collector of what a completed roadmap job wrote.
			checkRoadmapFlag,
			collectRoadmap,
			// Issue #1328: the view a completed job proposed of its project.
			collectView: makeCollectView({ store: projectViews, host: config.workerName, log }),
			roadmapEditOf,
			applyRoadmapEdit,
			checkDriveStart,
			checkDispatcherStart: (job) => dispatcherStarts.checkStart(job),
			// Issue #1309 part 3: a follow-up's own checks, all read again at pickup, before any spend (follow-up-start.mjs).
			checkFollowUp: (job, facts) => followUps.checkPickup(job, facts),
			noteFollowUpStart: (job, facts) => followUps.noteStarted(job, facts),
			// Issue #1358: pi-dispatch's own label on a task whose run was started already, told by the item's work record.
			checkOwnLabel: async (job) => {
				if (job?.trigger?.matched?.type !== "label" || job.startedBy !== undefined) return false;
				// Lenient for a newer record: every label job of a fleet in the middle of an upgrade would wait on it.
				return ownLabelStart(job, await itemRecordOf(job, { older: true }));
			},
			// And a task's own job, whose item must still say that this run was started for it (new-task-taker.mjs).
			checkTaskStart: makeTaskStartCheck({ store: workStore, asks: makeAskTimes({ redis, now }), labelJob, log }),
			// Issue #1309 part 4: a waiting job whose item closed is dropped at pickup, free: the item's work record may say it is
			// open, else the dated request's one read of the item decides (below).
			checkItemClosed: makeItemClosedCheck({ store: workStore, asks: makeAskTimes({ redis, now }), readItem: readItemNow, now, log }),
			// Issue #230. Whether a job the supersede lease names is still in the queue. Without it a holder
			// that vanished by any route except the clean one leaves a key that refuses every later delivery
			// for that target until it expires -- and a refused forge delivery is gone, since no webhook
			// resends it. `getJob` answers from the queue rather than from our own bookkeeping, so the two
			// cannot agree with each other while both being wrong.
			// REQ-WAIT-FOR's polled tier. Built here for the image and egress preflights' reason: one
			// deployment value, one place, so the gate that refuses an undeclared profile and the spawn that
			// runs it cannot disagree about which checks exist. The env-declared table is parsed once at boot
			// (it is env, not overlay -- the gate reads its config above the per-job settings read).
			// The free half of the profile check: whether this deployment declares the name at all. A table
			// lookup, so it belongs with the gate's other free refusals rather than inside the subprocess.
			waitProfileDeclared: (name) => typeof config.waitProfiles[name] === "string",
			// Issue #1126, the dated request's four seams (deferred-gate.mjs). `readItem` is the one fresh read of the item at
			// its date, through the forge host and the same auth and token mint a status comment uses; it throws on any
			// failure (the gate re-reads later, and a 404 ends the hold). `promoteHeld` moves a held dated job off the delayed
			// set on its own queue, so a wake notice, a moved date or a re-fired label wakes it now. `liveWindowOwner` is the
			// live job that owns an item and flow's plain window at a dated job's date. `freshSchedule` is a cron trigger's
			// entry as the running schedules have it now, or null when the file no longer has it as a cron trigger here.
			readItem: readItemNow,
			promoteHeld: async ({ queueName, jobId }) => {
				const held = await queueNamed(queueName).getJob(jobId);
				if (!held) return "missing";
				if ((await held.getState()) !== "delayed") return "not-delayed";
				await held.promote();
				return "promoted";
			},
			liveWindowOwner: (job, dedupId) => liveUndatedJob({ queue: queueNamed(job?.queueName), job, dedupId }),
			freshSchedule: (triggerId) => {
				// One switched off since is in no running schedule (issue #1359), and its run in line still has its trigger.
				const entry = (schedules.current ?? []).find((s) => s.schedulerId === triggerId) ?? offScheduleOf(config, triggerId, { fleet: config.workerNameDeclared });
				return entry && !entry.unserved ? entry.data : null;
			},
			checkWait: makeWaitChecker({ profiles: config.waitProfiles, timeoutMs: config.waitCheckTimeoutMs, log, realExecutablePath: scriptGate(realExecutable) }),
			isJobLive: async (id, queueName) => {
				// The shared queue unless the caller names the queue the holder is on (a dated hold, issue #1126).
				// EXISTENCE IS NOT LIVENESS, and the difference decides whether a target stays deafened:
				// `removeOnComplete`/`removeOnFail` keep a finished job's hash for `FORGE_JOB_RETENTION_S`, so a
				// holder that can never wake again would answer "still waiting" for a month. Only a state it can
				// still be picked up from counts.
				return jobIsLiveById(queueNamed(queueName), id, queueNamed);
			},
			// Issue #1155: each answer for the default venue's own image also refreshes the row's `imageCaps`.
			imagePreflight: async (job, ...rest) => noteDefaultImage(job, await backends.imagePreflight(job, ...rest)),
			egressPreflight: backends.egressPreflight,
			// Issue #354: both are the VENUE's, dispatched through the registry like the two gates above, so a job on a
			// venue that carries neither gets the processor's own defaults and never asks this host's docker CLI anything.
			// `local`'s are the closures built beside its bundle below, unchanged.
			observationPreflight: backends.observationPreflight,
			jobUserPreflight: backends.jobUserPreflight,
			// Issue #704 part 3: the venue's judgement of a project secret bundle, dispatched like the two above.
			bundleGate: backends.bundleGate,
			// Completed-only, so a policy or infra exit leaves the canonical transcript byte-identical and a
			// retry starts from what the first attempt did (CONST-RETRY-INFRA-ONLY).
			promoteSession: sessionStore.promoteSession,
			// Issue #645: a recovery stages its checkpoint's transcript as the job's session (`reason: "recovered"`).
			...(typeof sessionStore.stageRecovered === "function" ? { stageRecovered: sessionStore.stageRecovered } : {}),
			isParked: sessionStore.isParked,
			readParkedInfo: sessionStore.readParkedInfo,
			readModelSelectionContinuation: async (job) => {
				const context = await approvalRuntime?.modelSelectionContext?.(job);
				if (context?.refused || context?.newer) return context;
				return sessionStore.readModelSelectionBinding?.(job, context ?? {}) ?? (job.approvalRequestId || job.parkedReply === true ? { refused: "model-selection-continuation-unavailable" } : null);
			},
			approvalRuntime,
			// Issue #1571: what a run proposes for a protected file, judged on its branch before a person is asked.
			protectedChanges,
			approvalSessionCheck,
			// Issue #917: questions a skill asks (question-runtime.mjs).
			questionRuntime,
			commandSources,
			closedSites,
			anySite: egressLists.anySite,
			proveAnySite: egressLists.proveAnySite,
			...(needsPerson ? { needsPerson: (asked, council) => (council?.decides === true && asked.kind !== null ? needsPerson.hold({ ...asked, council: council.council }) : needsPerson.tell(asked)) } : {}),
			approvalFirst,
			questionPauses,
			// Issue #1568: what people settled on an item, for its later runs.
			settled: settledAnswers,
			// And what its task is done by.
			finishLines,
			// Issue #1697: and the pictures that came with it.
			taskPictures,
			givenFiles,
			workSets,
			parkedLabel,
			// Issue #1508: the issue's working marker, on as a container starts and off when the run ends (processor.mjs).
			workingLabel,
			// The same value the store above was built from, passed explicitly so the processor's fail-closed
			// `run.resume` gate answers from THIS config rather than from its own env default. Identical on the
			// real path; the difference shows under an injected env, where the store would be built from the
			// synthetic value while the gate read the process one.
			sessionsDir: config.sessionsDir,
			// REQ-TRIGGER-SECRETS. Built here for the image and egress preflights' reason: one deployment
			// value, one place, so the gate that refuses an unknown profile and the spawn that runs it cannot
			// disagree about which resolvers exist. The env-declared table is parsed once at boot (it is env,
			// and a change to it is a restart), while the OVERLAY half arrives per job through index.mjs,
			// because the settings file is read at each job start and an operator who declares a profile in
			// the panel should not have to restart the worker to use it. A deployment that declares nothing
			// spawns nothing at all: the gate only calls this when a trigger is armed.
			// `hostEnv` is the env THIS worker was started with, not `process.env` by default (issue #309). It is
			// the environment the resolver subprocess runs in, and makeRunContainer above is handed the same
			// `env` for the container it builds. Identical on the real path, where both are process.env; under an
			// injected env they were not, which is the divergence this file already calls out by name for
			// sessionsDir. One deployment value, one place, same rule as the profiles below it.
			resolveSecrets: secretsResolver,
			// Issue #704, project secret bundles. The binding is read from the SAME triggers file the one-shot, skew and
			// portfolio checks read (`onceTriggersFile`), by the worker, never carried by the receiver, and answered from
			// the last good read while the file is broken (triggers-file.mjs says why). The resolver is the run.secrets
			// seam's sibling, with the same roots, timeout, forwarded names and host env.
			// `bundlesDeclared`: whether this host declares any bundle profile, env or panel. On such a host a MISSING
			// triggers file is a failure (last good read, else retry), never "no bundles" (triggers-file.mjs says why).
			canaryBusy: () => canaryBusy(redis),
			findSecretBundle,
			secretBundles: makeBundleResolver({ envBundles: config.secretBundleProfiles ?? {}, roots: config.secretResolverRoots, timeoutMs: config.secretResolveTimeoutMs, forwardEnv: config.forwardEnv, hostEnv: env, log }),
			// The fork check's seam: the job's own forge host, the one prepare hands run.resume's fork gate. A forge with
			// no host (none configured for that kind) answers nothing, which the processor reads as a fork: no bundle.
			resolvePullRequestHead: async (job, token) => {
				const host = forgeFor(job)?.host;
				if (typeof host?.resolvePullRequestHead !== "function") return null;
				return await host.resolvePullRequestHead(job, token);
			},
			// REQ-MCP-OPERATOR-SERVERS: the overlay's mcp.json read once per job that names a server, never at boot (an
			// operator who re-runs import-pi must not have to restart the worker). The allowlist is the one the proxy
			// mounts, this folder's egress-allowlist.conf on both venues (up.mjs, podman-stack.mjs), and the endpoints
			// are the pickup's snapshot, so the check and the proxy read the same declarations.
			checkMcp: makeMcpCheck({
				globalPiDir: config.globalPiDir,
				forwardEnv: config.forwardEnv,
				hostEnv: env,
				egress: config.egress,
				// DES-FORGE-MCP: the GitLab a gitlab job's forge server calls, the same URL its clone and its glab use.
				gitlabUrl: config.gitlab?.apiUrl ?? null,
				// The credentials the job is set up to spend with (`reservedJobNames`, which the console's preview asks too).
				reserved: (job) => reservedJobNames(job, { readModels: () => readOverlayModels(config.globalPiDir), defaultProvider: config.provider, allowedModels: config.allowedModels, everyProvider: piProviders(), candidatesOf: providerKeyCandidates }),
				allowlist: egressLists.allowlist,
				siteOpen: egressLists.siteOpen,
				endpoints: () => modelEndpoints.current,
			}),
			// Issue #1264: the servers this host is signed in to. Read from the same mcp.json at each pickup, and each token from the host's own
			// store, renewed there when it is due; a job is handed the token and nothing else of the sign-in.
			takesMcpToken: (job) => jobTakesMcpToken(job, { globalPiDir: config.globalPiDir, host: config.workerName }),
			keepsMcpSignIn: (host) => host === config.workerName,
			modelRelay: makeModelRelayGate({
				...modelRelayHost, setting: config.modelRelay.setting, egress: config.egress, proxy: config.egressProxy,
				hostEnv: env, forwardEnv: config.forwardEnv, authFromPi: config.authFromPi,
				binOf: (job) => ({ [DEFAULT_BACKEND]: "docker", [PODMAN_BACKEND]: "podman" })[resolveBackendName(job, config.backends[0])],
				// The project the pickup counts the job under: a council's is the asking run's, a draft's the repository it reads.
				enforced: () => relayAgreement(modelRelayHost.cwd).enforceSince !== null,
				optedOut: (job) => projectOptsOut(job.council?.project ?? projectOf(draftRepository(job) ?? job, projects.current), "model-relay", projects.current),
			}),
			...(mcpAuth ? {
				mcpGrants: (servers, options) => mcpGrantsFor(mcpAuth, servers, options),
				currentMcpGrant: async (grant, { renew, signal } = {}) => {
					const read = await mcpAuth.snapshot(grant.server, { binding: grant.binding, refresh: renew === true, signal });
					return read.ok ? read.snapshot : null;
				},
				watchMcpGrant: (grant, changed) => mcpAuth.watch(grant.server, changed),
			} : {}),
			// #227. What PI_BACKENDS blessed, so a trigger naming an unblessed venue refuses pre-spend. The
			// panel's picker is bounded by the same list, and this is the half that binds: the overlay is
			// not the reviewed artifact (DES-PER-TRIGGER-SECRET-PROFILE).
			blessedBackends: config.backends,
			// Issue #1321: the labels this machine holds, read when a job requires one (the overlay may have changed since the
			// beat), its architecture asked for where nothing has said it yet and the job needs it.
			machineLabels: async ({ arch }) => {
				const own = arch ? await hostArch.resolve() : hostArch.current();
				return { labels: heldLabels({ labels: readOverlay(settingsFile).overlay?.hostLabels, arch: own }), archUnknown: own === null && !hostArchNever() };
			},
			findRequires: makeFindRequires({ triggersPath: onceTriggersFile, log }),
			// Issue #1320: staged pi packages load into every job that does not refuse them, so its agent has to be one that runs them.
			// What only signs pi in is no need of a job (issue #1843): a machine with a Claude login would refuse every job of another agent for it.
			// The overlay's own extensions load into every job with pi too, and a guard may be one of them.
			packagesStaged: () => getPackagePaths().some((path) => !signsInOnly(getPackagePaths.rowOf(path)?.name)) || overlayHasExtensions(config.globalPiDir, { allowed: config.allowGlobalExtensions }),
			runContainer: backends.runContainer,
			// #227. Resolved through the registry like every other per-job backend fact, so the integers the
			// processor treats as "never started" are the ones the venue that ran the job actually uses.
			// NOT `?? []`. An empty list means "this venue never reports a never-started exit", which sends a
			// 125 to the unknown-exit branch -- no `reason`, so the budget slot is KEPT and BullMQ retries,
			// burning a second one per never-started job. That is the bug the explicit case group was added
			// to fix. A bundle that omits the field is a wiring defect, so it fails loudly here rather than
			// silently in the money direction; `backends.mjs` requires it of every bundle.
			// Off the REGISTRY's surface, like every other per-job backend fact. Rebuilding it at the call site
			// is how a fact ends up dispatched on one path and hardcoded on another.
			neverStartedExits: backends.neverStartedExits,
			checkSandboxWorkspace: (job) => checkSandboxWorkspace(job, { sandboxDir: config.sandboxDir }),
			// Issue #1136: the residents' folders, from this worker's own triggers file, refused to any local job.
			checkResidentFolders: (job) => (job?.kind === "local" ? checkResidentFolders(job, { directories: residentDirectoriesNow() }) : null),
			checkSecretFilesPlacement: (job, { prepared = null } = {}) => checkSecretFilesPlacement(job, { jobsDir: config.jobsDir, globalPiDir: config.globalPiDir, prepared }),
			// Issue #1355: the steps a job's skill declares, read off its prepared directory, the overlay and the staged packages.
			// Issue #1603: and how long each took the last time, for the page of the run that starts.
			skillStepsOf: withLastStepTimes(makeSkillSteps({ globalPiDir: config.globalPiDir, log }), { redis }),
			packageCanary: makePackageCanaryRuntime({ globalPiDir: config.globalPiDir, env, host: config.workerName, log, publishFacts: (facts) => publishCanaryFacts(redis, facts) }),
			prepareWorkspace: makePrepareWorkspaceFn({
				jobsDir: config.jobsDir,
				globalPiDir: config.globalPiDir,
				// Issue #834: a merge grant's review prepares its own folder (merge-review.mjs).
				mergeReview,
				// Issue #1240: a project's council prepares its own folder too (council-runtime.mjs).
				councilRuntime,
				// Issue #1358: and a draft of a task its own (task-draft-runtime.mjs).
				taskDrafts,
				fixDrafts,
				folderTasks,
				// Issue #643: with PI_LIVE_TRANSCRIPTS=0 no live file is staged either, so a job without a resume transcript
				// runs exactly as it did before the feature (its session in memory, no /session mount). Since issue #644 the
				// progress reader needs the same file, so it is left out only when both switches are off.
				...(config.liveTranscripts || config.runProgress ? {} : { stageLive: null }),
				// Issue #464: the boot's own check, asked again before every job against the same env.
				ensureDir: (dir) => ensureJobsDirFn(dir, { env }),
				forgeFor,
				// REQ-RESURRECTABLE-SANDBOX: the deployment default, resolved per job against run.image so a
				// retained directory records the image that actually ran and a sandbox re-opens that one.
				jobImage: config.jobImage,
				// #277: the venue a retained directory records, which the sandbox refuses by when it is not here.
				defaultBackend: config.defaultBackend,
				// Issue #504 part B: a local job's folder is resolved at prepare and mounted resolved; one named inside a run
				// root or a cron folder must still resolve inside it, and none may be the envelope's folder or above it.
				localPlacement: { jobPaths: envelopeJobPathsNow, ...jobPlacementStores, residentDirectories: residentDirectoriesNow },
				// Issue #505: /job/portfolio.json for a confirmed portfolio job.
				portfolioSnapshot,
				// Issue #1254: /job/roadmap.json for a confirmed roadmap job.
				roadmapSnapshot,
				preparers: makeForgePreparers({ gitlabApiUrl: config.gitlab?.apiUrl ?? null, forgejoApiUrl: config.forgejo?.apiUrl ?? null, azureOrgUrl: config.azure?.orgUrl ?? null }),
				// The cron event.json's previousRunAt (INT-CONTAINER-JOB-INPUTS): read back from the same
				// per-job run-history sidecars recordRun writes above -- no new store, no new query surface.
				findPreviousRun: makeFindPreviousRun({ logsDir: config.logsDir }),
				// Which transcript, if any, a job continues (REQ-RESUMABLE-SESSION). Returns null for every
				// job whose trigger did not arm run.resume, whose key does not resolve, or when
				// PI_SESSIONS_DIR is unset -- and a null means no mount and nothing written.
				resolveSession: sessionStore.resolveSession,
			}),
			// REQ-RESURRECTABLE-SANDBOX. With the window at 0 this IS the old bare `cleanup`, by the same
			// `rm` on the same path -- a deployment that wants no retention keeps today's behaviour exactly.
			// Issue #1023: `retains` is this worker's read of the job's trigger in its own triggers file when the run ends, the
			// file the quota reserve and the one-shot checks read. A local command trigger that says `run.retainSandbox:
			// false` keeps nothing; every doubt keeps the run.
			cleanup: makeCleanup({ sandboxDir: config.sandboxDir, retentionHours: config.sandboxRetentionHours, log, retains: makeCheckRetainSandbox({ triggersPath: onceTriggersFile }) }),
			comment,
			log,
			// Resolved per job so the credential always comes from the job's OWN forge. A job whose forge has
			// no working auth refuses here, at mint time, rather than running anonymously -- and the refusal
			// names the kind, because with more than one forge configured "auth is broken" is not diagnostic.
			//
			// A LOCAL job reaches this only via the `run.github: true` cron opt-in
			// (INT-TRIGGERS-FILE-CONTRACT), and that flag names github explicitly -- so it mints from the
			// github forge and not from a "default" one. There is deliberately no default: which forge a
			// token comes from must always be something the trigger said.
			mintToken: async (job) => {
				const kind = job?.kind === "local" ? "github" : job?.kind;
				// `ensureAuth` returns the boot-time auth when there is one, and otherwise re-resolves once
				// if boot's failure was transient (issue #316). It throws the transient failure through, and
				// that throw is UNTAGGED, so the arm below turns it into the retryable class rather than
				// letting it reach the processor's config classifier: "the forge was unreachable a moment
				// ago" is not "this deployment is misconfigured", and only one of those deserves a public
				// comment saying so.
				let auth;
				try {
					auth = await ensureAuth(kind);
				} catch (err) {
					// A determinate re-resolve failure carries the REAL reason (bad credentials, a key that
					// is not PKCS//8), which is strictly better than the generic message below, so it is
					// passed straight through rather than collapsed into it.
					if (err?.piDispatchConfig === true) throw err;
					throw new ForgeRetry(`${kind} auth could not be resolved: ${err?.message ?? "unknown"}`);
				}
				if (auth) return await auth.mintToken(job);
				if (kind === "github") {
					throw configError("github jobs and cron triggers with run.github require a working GITHUB_AUTH_SOURCE (gh/pat/app)");
				}
				throw configError(`no forge credentials are configured for job kind ${JSON.stringify(job?.kind)} -- see .env.example`);
			},
			// Issue #888: when the job's forge token expires (epoch ms), or null when it outlives any run. Only the GitHub App
			// source's does (an installation token lives an hour); every other source hands a credential that outlives any run.
			// A job holding one has it renewed while it runs (`refreshForgeToken`) or keeps the 30-minute wall clock. An auth
			// that cannot be resolved here already refused at the mint, so this answers "expires now" rather than throw.
			// A token whose expiry this auth did not record (an auth re-resolved since the mint) was still minted at this pickup,
			// and an installation token lives an hour: 50 minutes is the safe reading, never "now", which would stop the job
			// on its first failed renewal while its token had most of an hour left.
			tokenExpiresAt: async (job, token) => {
				const kind = job?.kind === "local" ? "github" : job?.kind;
				const assumed = Date.now() + 50 * 60_000;
				try {
					const auth = await ensureAuth(kind);
					if (auth?.source !== "app") return null;
					return auth.expiryOf?.(token) ?? assumed;
				} catch {
					return assumed;
				}
			},
			// Issue #1311: whose token that is, for the record: the App's own, one the operator made, or the host's `gh` login.
			forgeTokenSource: async (job) => (await ensureAuth(job?.kind === "local" ? "github" : job?.kind))?.source ?? null,
			// Issue #888, part 3: a new token for a running job, `{ token, expiresAt }`, from the App source only. Throws on any
			// failure; the refresher tries again a minute later and stops the job only when its token is about to run out.
			refreshForgeToken: async (job) => {
				const kind = job?.kind === "local" ? "github" : job?.kind;
				const auth = await ensureAuth(kind);
				if (auth?.source !== "app" || typeof auth.mintFresh !== "function") throw new Error("this forge's token is not renewed");
				return await auth.mintFresh(job);
			},
			// Issue #1311: a job's forge token ends with the job (forge-token-end.mjs). Only a GitHub App's was minted for it; every other
			// source hands out the operator's own, which is null here and stays theirs to end.
			revokeForgeToken: async (job, token) => {
				const auth = await ensureAuth(job?.kind === "local" ? "github" : job?.kind);
				return auth?.source === "app" ? await revokeInstallationToken(token, { timeoutMs: FORGE_TOKEN_REVOKE_MS }) : null;
			},
			isDefaultBranchProtected: async (job, token) => {
				const host = forgeFor(job)?.host;
				if (!host) throw configError(`no forge host is configured for job kind ${JSON.stringify(job?.kind)}`);
				return await host.isDefaultBranchProtected(job, token);
			},
			// Issue #645 (durable runs), built above. Null where this host has no store (`recover-store-unset` refuses an
			// armed job before it spends); the ledger, the pointer read and the enqueue exist on every host.
			workspaceCheckpointer,
			forkStore,
			checkForkPolicy: makeCheckForkPolicy({ triggersPath: onceTriggersFile, allowedModels: config.allowedModels }),
			checkThinking: (job) => thinkingLevelAllowed(job, { models: readOverlayModels(config.globalPiDir), builtinModel }),
			// Issue #1409: a job that carries no thinking level takes its trigger's from the live file at pickup (`makeFindThinkingLevel`).
			findThinkingLevel: makeFindThinkingLevel({ triggersPath: onceTriggersFile, log }),
			// Issue #1317: `run.knowledge` and `run.proposeNotes`, read from the live file at pickup like the level above.
			knowledge,
			runCheckpointer,
			runBudgetLedger,
			readCheckpointPointer,
			enqueueRecovery,
			// A recovery landing on the host that crashed takes one more checkpoint from the crashed attempt's job directory
			// before it restores (recovery-queue.mjs `makeSalvager`): `salvageCheckpoint({ runId, pointer, attempt })`.
			salvageCheckpoint,
			readRecord: readRunRecord,
			hostName: durableHost,
		},
	});
	// Before its first fetch: a machine whose disk is full takes no job at all.
	madeWorker = worker;
	diskKeeping.guard.attach();
	if (machineStart === "hold") worker.consumerSupervisor?.hold?.(RETIRE_HOLD);

	// FROM HERE TO THE RETURN, THE WORKER IS LIVE AND THE BOOT CAN STILL REFUSE (issue #299). The
	// Worker starts consuming at construction, so everything below runs beside a paid drain --
	// registrations, the stall guard, the boot reconcile (the reachable refusal, reproduced), the
	// watcher pushes, the retention sweep's construction and start. A refusal that merely threw left
	// the process printing an error while taking jobs, because `cli.mjs` sets `process.exitCode` and
	// the live Worker held the loop forever. The catch below covers the REGION, not a list of calls,
	// so a step added tomorrow is covered the day it is added.
	try {
		// Issue #1293: the worker's doctor spawner, built below (with the schedule, or for host requests alone), and read late
		// by the host request operations.
		let doctorRuns = null;
		// Issue #1293 (PR 6c): the updates look, built further down where the host looks, run once after a person's pi update.
		let lookRuns = null;
		// Human preparation uses its own bounded control worker, outside the paid processor and its slot ledgers.
		const prepareSandbox = createSandboxPreparerFn({ config, env, forgeFor, readTriggers: () => readFileSync(onceTriggersFile, "utf8"), projects: () => projects.current, limits: () => scopedLimits.current, now });
		// Issue #1595: one whose connection is lost for good is made anew under the same supervisor, so the closer reads the last one.
		let sandboxControl;
		const startSandboxControl = () => {
			sandboxControl = startSandboxPrepareWorkerFn({ connection: valkeyConn(), host: config.workerName, config, prepare: prepareSandbox, now, log, supervisor: worker.consumerSupervisor, replace: startSandboxControl });
			// Its close waits for the preparation it is running, which nothing aborts first, so that step gets the longer bound.
			settleCloseOf(sandboxControl, { closeBoundMs: SANDBOX_CONTROL_CLOSE_BOUND_MS });
		};
		startSandboxControl();
		extraClosers.push({ name: sandboxControl?.name, get closing() { return sandboxControl?.closing; }, close: () => sandboxControl?.close?.() });
		// Issue #1293 (INT-HOST-REQUESTS): the console's host requests, beside the sandbox control queue and never inside the
		// paid processor. None where this host's `.env` sets PI_HOST_REQUESTS=0. The doctor spawner is built further down,
		// so the operations read it late (`doctorRuns`).
		if (config.hostRequests) {
			const deployDir = process.cwd();
			const uid = process.geteuid?.();
			const setupPlatform = ["linux", "darwin"].includes(process.platform) && !(process.platform === "darwin" && uid === 0);
			const serviceDeps = { env, cwd: deployDir, platform: process.platform, euid: uid, fs: nodeFs, home: homedir(), moduleDir: dirname(fileURLToPath(import.meta.url)) };
			const service = () => import("./service.mjs");
			const egressSetup = () => import("./setup-egress.mjs");
			// Issue #1293 (PR 6): `pi-dispatch import-pi --with-packages` into this host's overlay, when a person asks, as the
			// worker's own bounded child (the doctor spawner's idiom: its own loop, its own crash, a kill at the bound). Never on a
			// schedule (an interval of 0 arms nothing). None where PI_GLOBAL_PI_DIR names no overlay: the plan says so.
			const importRuns = config.globalPiDir
				? makeDoctorSpawnerFn({ cliPath: fileURLToPath(new URL("./cli.mjs", import.meta.url)), intervalMs: 0, timeoutMs: HOST_LIMITS.importBoundMs, args: ["import-pi", "--with-packages", "--to", config.globalPiDir], events: { overlapped: "import_pi_overlapped", spawnFailed: "import_pi_failed", finished: "import_pi_finished" }, log })
				: null;
			if (importRuns) extraClosers.push(importRuns);
			// Issue #1293 (PR 6c): a person's `pi update --all` for this account's own pi, and a person's model canary, each the
			// worker's own bounded child on no schedule, one at a time, closed with the worker: its SIGTERM first, then a grace
			// (`CHILD_STOP_GRACE_MS`), so a canary stops its replay's container and gives the deployment lease back.
			const cliEntry = fileURLToPath(new URL("./cli.mjs", import.meta.url));
			const piUpdateRuns = makeDoctorSpawnerFn({ cliPath: cliEntry, intervalMs: 0, timeoutMs: HOST_LIMITS.piUpdateBoundMs, events: { overlapped: "pi_update_overlapped", spawnFailed: "pi_update_failed", finished: "pi_update_finished" }, log });
			extraClosers.push(piUpdateRuns);
			const canaryRuns = makeDoctorSpawnerFn({ cliPath: cliEntry, intervalMs: 0, timeoutMs: canaryBoundMs(HOST_LIMITS.canaryCountMax), graceAtBound: true, events: { overlapped: "canary_overlapped", spawnFailed: "canary_failed", finished: "canary_finished" }, log });
			extraClosers.push(canaryRuns);
			const readOwnLook = async () => {
				const raw = await Promise.race([redis.get(updatesLookKey(config.workerName)), new Promise((resolve) => setTimeout(resolve, 2_000, null).unref?.())]);
				return typeof raw === "string" ? parseLookRecord(raw) : null;
			};
			// Issue #1293 (PR 6): the names a running job of this worker holds now, so no removal ever reaches one: each pickup's
			// container (and its OpenShell sandbox's name) from the running list, and every live hold of the host budget, which
			// takes a job's container name at its admission, before the container exists.
			const heldNames = () => {
				const names = new Set();
				for (const j of worker.runningJobs?.list?.() ?? []) {
					if (j?.id === undefined || j?.id === null) continue;
					const name = jobContainerName(j.id);
					names.add(name);
					names.add(sandboxNameOf(name));
				}
				for (const e of worker.hostBudget?.entries?.() ?? []) {
					if (e?.orphan || typeof e?.name !== "string") continue;
					names.add(e.name);
					names.add(sandboxNameOf(e.name));
				}
				return names;
			};
			// Issue #1293 (PR 6b): a subscription connection this host owns, signed in, signed out, its usage read and a trial
			// granted when a person asks. The sign-in is a bounded session of the worker's own `auth login --frames` child, its
			// frames published under `host:login:<host>:<session>`; the rest are this process's own subscription service, as
			// the CLI's `auth` runs them. A host that configures no connection answers each `auth-unconfigured`.
			const agentSignedIn = agentSignInsFn({ config, env, now });
			/** What its row says of an agent, asked again at once, for the page that is told to look. */
			const agentChanged = async () => { await agentStandings.again(); await registry.publish(); void agentJobsUse.tick(); };
			const hostLogins = subscriptions || mcpAuth || agentSignedIn
				? makeHostLoginsFn({ host: config.workerName, cliPath: fileURLToPath(new URL("./cli.mjs", import.meta.url)), cwd: deployDir, env, publish: (key, value, ttlMs) => Promise.race([redis.set(key, value, "PX", ttlMs), new Promise((_, reject) => setTimeout(reject, 3_000, new Error("login publish did not answer")).unref?.())]), mcpChanged: () => registry.publish(), agentChanged, agentEnded: () => agentSignedIn?.tidy(), log })
				: null;
			if (hostLogins) void clearLeftLogin(redis, config.workerName);
			if (hostLogins) extraClosers.push({ close: () => hostLogins.close() });
			const authOps = makeAuthOperations({
				host: config.workerName,
				logins: hostLogins,
				// Issue #1264: this host's sign-ins to MCP servers, in the same sessions.
				mcp: mcpAuth,
				// Its row is what a console reads them from, so it is written as one ends or starts, not at the next beat.
				mcpChanged: () => registry.publish(),
				// Issue #1870: this host's sign-ins to agents that are not pi, for its jobs.
				agents: agentSignedIn, agentChanged,
				seal: hostSeal,
				now,
				auth: subscriptions
					? {
						status: () => subscriptions.auth.status(),
						logout: (id, opts) => subscriptions.auth.logout(id, opts),
						usage: (id, opts) => planUse.read(id, opts),
						quota: (row) => subscriptions.quota.read(subscriptionIdentity(row)),
						grantTrial: (row, expectedVersion) => subscriptions.quota.grantOneTrial(subscriptionIdentity(row), { expectedVersion, actorKind: "person" }),
					}
					: null,
			});
			// Issue #1359 (row 11): what a copy of the triggers file and its Put back stand on, this host's own file and loader.
			const triggersFileOps = {
				host: config.workerName,
				triggersPath: () => config.triggersFile,
				fingerprint: (text) => cronFingerprint(authoredCron(config, { readFileSync: () => text, existsSync: () => true }), { tz: hostTz }),
				tz: hostTz,
				// What the worker's reload refuses, refused before it is written: its cron set under this host's config.
				validate: (text) => loadSchedules(config, { readFileSync: () => text, existsSync: (p) => p === config.triggersFile || nodeFs.existsSync(p), fleet: config.workerNameDeclared }),
				supported: TRIGGERS_FILE_VERSION,
				log,
				now,
			};
			const hostRestart = makeWorkerRestart({ supervisor: worker.consumerSupervisor, workers: () => [worker, worker.hostWorker], atRest: () => worker.leftJobsRest?.(), stop: () => worker.stop(), log });
			const hostReceiver = setupPlatform ? receiverOps({ serviceDeps, planService: async (argv, deps) => (await service()).planServiceSetup(argv, deps), runService: async (argv, deps) => (await service()).runService(argv, deps) }) : null;
			const hostEnvFile = { dir: deployDir, fs: nodeFs, uid, platform: process.platform, processEnv: env, bootCheck: (next) => loadConfigFn(next), jobPaths: scriptPathsNow, ownPathsNow: () => ownPaths({ env, dir: deployDir, config }) };
			const unitHere = async (which) => (await service()).serviceUnitState({ which, env });
			// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): what this machine is asked to do about itself, put together in
			// machine-wiring.mjs from what is held here.
			const machine = wireMachineFn({
				tries: agentTries, config, env, redis, connection: valkeyConn, deployDir, cliPath: cliEntry, own: WORKER_VERSION, uid, managed: env.PI_SERVICE_MANAGED === "1", umask, restart: hostRestart, receiver: hostReceiver, envFile: hostEnvFile, disk: diskKeeping, now, log,
				supervisor: () => worker.consumerSupervisor,
				runningJobs: () => worker.runningJobs?.list?.() ?? [],
				lock: () => acquireSetupLockNamingStale(deployDir, { by: "worker" }),
				consoleInstalled: async () => { const seen = await unitHere("console"); return seen.installed === true || seen.system !== false; },
				workerInstalled: async () => { const seen = await unitHere("worker"); return seen.installed ? null : seen.system !== false ? "foreign-service" : "missing-service"; },
				residents: () => { const entries = residentEntriesNow(); return entries === null ? null : Object.values(entries).filter((entry) => entry.worker === config.workerName).map((entry) => entry.name); },
				connections: async () => (subscriptions ? (await subscriptions.auth.status()).filter((row) => row.ownerHost === config.workerName).map((row) => row.id) : []),
				mcpSignIns: () => mcpAuth?.status() ?? [],
				questions: questionStore,
				folderTasks: folderTaskStore,
				proxyJobs: () => runningJobRows(worker.runningJobs?.list?.() ?? [], Number(now())),
				// Issue #1362 (DES-MACHINE-MANAGED): this machine's settings, a try of a bundle, the look and a forge's connection.
				seal: hostSeal,
				overlay: () => readOverlay(config.settingsFile),
				lookRuns: () => lookRuns,
				forgeRequest: forgeRoadmapRequest,
				resolveBundle: (binding) => makeBundleResolver({ envBundles: config.secretBundleProfiles ?? {}, roots: config.secretResolverRoots, timeoutMs: Math.min(config.secretResolveTimeoutMs, HOST_LIMITS.applyWaitMs - 5_000), forwardEnv: config.forwardEnv, hostEnv: env, log }).resolve({ provider: getSettings().provider ?? config.provider }, binding, { overlayBundles: getSettings().secretBundles ?? {} }),
			});
			extraClosers.push({ close: () => machine.close() });
			const operations = makeHostOperations({
				host: config.workerName,
				doctor: () => doctorRuns,
				doctorBoundMs: DOCTOR_RUN_TIMEOUT_MS,
				doctorEveryHours: config.doctorIntervalHours,
				readLastDoctor: async () => {
					const raw = await Promise.race([redis.get(doctorKey(config.workerName)), new Promise((resolve) => setTimeout(resolve, 2_000, null).unref?.())]);
					const record = typeof raw === "string" ? parseDoctorRecord(raw) : null;
					return record ? { at: record.at, byWorker: record.by?.worker === true } : null;
				},
				restart: hostRestart,
				runningJobs: () => worker.runningJobs?.list?.() ?? [],
				// env-internal PI_SERVICE_MANAGED: the shipped units set it (systemd Environment=, launchd EnvironmentVariables,
				// nssm AppEnvironmentExtra) to say a service manager runs this process and starts it again after exit 75; never a
				// deployment key, so a worker a person started by hand refuses a restart nothing would follow.
				managed: env.PI_SERVICE_MANAGED === "1",
				receiver: hostReceiver,
				egress: setupPlatform ? egressOps({ ctx: { dir: deployDir, fs: nodeFs, uid, platform: process.platform, env, serviceDeps }, planEgress: async (ctx) => (await egressSetup()).planSetupEgress(ctx), applyEgress: async (plan, ctx) => (await egressSetup()).applySetupEgress(plan, ctx) }) : null,
				// The PR 11 lab: a lock a process that is gone holds is said as such (`setup-lock-stale`); only a worker's own is freed (#1361).
				lock: () => acquireSetupLockNamingStale(deployDir, { by: "worker" }),
				// Issue #1293 (PR 4, INT-ENV-REGISTRY): this host's `.env` and settings overlay, changed when a person asks. The
				// boot check is this worker's own loadConfig, asked of the environment it would start with.
				envFile: hostEnvFile,
				settingsPath: () => resolvePath(deployDir, config.settingsFile),
				settingsUnder: () => config,
				// Issue #1293 (PR 5, INT-HOST-SEAL-KEY): the seal opener, and this host's GitHub App for its webhook secret.
				seal: hostSeal,
				githubApp: config.github?.source === "app" ? makeGithubAppHook({ appId: config.github.appId, privateKey: config.github.privateKey, privateKeyPath: config.github.privateKeyPath, now }) : null,
				// Issue #1293 (PR 6): this host's leftover job containers: each blessed venue's own lister (the boot seed's), a venue
				// whose binary is absent listing none and one that cannot be listed named; removed through the venue's own
				// gone-check with `force`, by the exact name the listing gave.
				leftovers: {
					async list() {
						const rows = [];
						const unread = [];
						for (const [backend, listFn] of Object.entries(backends.listers()).filter(([b]) => config.backends.includes(b))) {
							try {
								for (const c of await listFn()) rows.push({ name: c?.name, venue: backend });
							} catch (error) {
								if (error?.code !== "ENOENT") unread.push(backend);
							}
						}
						return { rows, unread };
					},
					held: heldNames,
					remove: (name, venue) => backends.containerGone(name, { backend: venue }, { force: true }),
				},
				importPi: { overlayDir: config.globalPiDir, boundMs: HOST_LIMITS.importBoundMs, spawner: importRuns, survey: () => surveyImportPi({ from: agentDirFrom(env), packagesFile: env.PI_PACKAGES_FILE || join(deployDir, "pi-packages.json") }) },
				auth: authOps,
				// PR 8: Upgrade, with the restart, the receiver's planner and the boot identity the operations hold.
				upgrade: setupPlatform ? (shared) => wiredHostUpgrade(shared, { files: { triggers: config.triggersFile, settings: config.settingsFile, pauseWindows: config.pauseWindowsFile, projects: config.projectsFile }, host: config.workerName, deployDir, umask, env, service, serviceDeps, home: homedir(), log }) : null,
				// Issue #1293 (PR 6c): this account's own pi, updated under the setup lock (`lock` above), and the model canary.
				piUpdate: makePiUpdate({ host: config.workerName, env, spawner: piUpdateRuns, readLook: readOwnLook, tested: piAiVersion(), publish: (record) => publishPiUpdate(redis, record), afterUpdate: () => void lookRuns?.runOnce?.(), now, log }),
				canary: makeCanaryRuns({ spawner: canaryRuns, cliPath: cliEntry, config, env, busy: () => canaryBusy(redis), deploymentCapUsd: () => getSettings().maxCostUsd, admissionFor: () => { let queues = null; return makeCanaryAdmission({ config, env, redis, now: () => Number(now()), jobOf: async (jobId) => { for (const queue of await (queues ??= everyJobQueue())) { const job = await queue.getJob(jobId); if (job) return job.data ?? null; } return null; } }); }, now, log }),
				// Issue #1322 (PR 11): Back up now and Restore, the deployment's own command as a run its service manager keeps
				// apart from this worker, and this host's list of backups and its last run published every minute for the console.
				// A run that died with no handler run leaves its drain's queues paused: this worker resumes those it may, the two
				// a drain of this host pauses, where the run's record names them (`recoverDeadRun`).
				backup: (shared) => makeHostBackup({
					...shared, host: config.workerName, deployDir, platform: process.platform, uid, fs: nodeFs, env, cliPath: cliEntry, own: WORKER_VERSION, publish: (record) => publishBackups(redis, record), log,
					queues: [QUEUE, hostQueueName(config.workerName)],
					resumeQueues: async (names) => {
						for (const name of names) {
							const q = makeQueue(valkeyConn({ failFast: true }), { name, metaWrite: false });
							try { await q.resume(); } finally { await q.close().catch(() => {}); }
						}
					},
				}),
				// Issue #1605: a person's changes to this host's logins, in its own connections file, read again at every use.
				hostLogins: wireLoginOperations({
					config, redis, auth: subscriptions?.auth ?? null, counter: subscriptions?.counter ?? null, queues: everyJobQueue, now: () => Number(now()),
					sourceOf: makeSourceOf({ approvals: () => approvalRuntime, questions: questionStore, readParkedInfo: sessionStore.readParkedInfo }),
					fleet: () => readLiveHosts(redis, { now, prune: false }),
					by: "worker",
					// What this machine keeps is on its row and in its published status, for the machines that place work by it.
					changed: async () => { await keptLogins.read(); await Promise.all([registry.publish(), publishSubscriptionStatus(redis, config.workerName, subscriptions.runtime)]); },
				}),
				// Issue #1416: everyone's egress lists in this deployment folder, and its proxies told to read them.
				everyoneLists: egressLists.everyoneOps({ host: config.workerName, lock: () => acquireSetupLockNamingStale(deployDir, { by: "worker" }) }),
				// Issue #1422: a person's Clean up of this machine, and the images they say may go.
				disk: makeDiskOperations({ host: config.workerName, dir: deployDir, keeping: diskKeeping, cacheHours: config.buildCacheKeepHours, now }),
				machine: machine.operations,
				changing: machine.changing,
				// Issue #1361: what this machine's own runs put into the dollar windows, for a counter that was lost.
				countedDollars: makeCountedDollars({ host: config.workerName, logsDir: config.logsDir, valkey: valkeyEndpointTag(valkeyConn()), retentionDays: config.logRetentionDays, running: () => worker.runningJobs?.list?.() ?? [], spends: () => residentSpends(residentEntriesNow(), config.workerName), unsaid: takenDollars.unsaid, now }),
				// Issue #1359 (row 11): work on other machines, asked from another machine's console. A Start now queues the
				// schedule's own job on the queue this host schedules it on, as `run --trigger` does, under the minute's latch
				// every Fire now takes; a copy of the triggers file is written over the one this host's cron reads, where this
				// host's loader takes it, and its watcher reloads it; a log is read through the one reader of a log's end.
				elsewhere: {
					"cron-fire": makeCronFire({
						host: config.workerName,
						triggersPath: () => config.triggersFile,
						loadSchedules: (text) => loadSchedules(config, { readFileSync: () => text, fleet: config.workerNameDeclared }),
						// The gates a Fire now on this host's own console meets, this host's own, as its folder tasks get them.
						roots: config.dispatchRunRoots, perHour: config.dispatchRunPerHour,
						count: async (key, ttl) => Number(await redis.eval(DISPATCH_RUN_COUNT_SCRIPT, 1, key, ttl)),
						readCount: async (key) => Number((await redis.get(key)) ?? 0),
						head: headOf,
						flowGate: readFlowGate,
						repoProblem: (folder) => localRepoProblem(folder, { timeoutMs: 2_000 }),
						dirty: (folder) => gitDirty(folder, { timeoutMs: 6_000 }),
						already: async (id) => [...(await cronQueue.getJobs(["active", "waiting", "prioritized", "delayed", "paused"], 0, 199)), ...(await lostJobsOf(cronQueue))].some((job) => { const run = typeof job?.id === "string" ? cronRunOf(job.id) : null; return run?.kind === MANUAL_JOB_PREFIX && run.id === id; }),
						latch: async (queue, jobId) => (await redis.set(`trigger-fire:${queue}:${jobId}`, "1", "EX", 120, "NX")) === "OK",
						enqueue: (schedule, instant) => enqueueTriggerRunReporting(cronQueue, schedule, { now: instant }),
						queueName: hostQueue ?? QUEUE,
						jobIdOf: manualTriggerJobId,
						now,
					}),
					"triggers-copy": makeTriggersCopy({
						...triggersFileOps,
						// The jobs in line on the queues this host takes from, each of which meets the file as it is when it starts.
						inLine: async () => {
							let n = 0;
							for (const q of cronQueue === runtimeQueue ? [runtimeQueue] : [runtimeQueue, cronQueue]) {
								const c = await q.getJobCounts("waiting", "delayed", "prioritized", "paused");
								n += Object.values(c).reduce((a, b) => a + (Number(b) || 0), 0);
							}
							return n;
						},
					}),
					"triggers-restore": makeTriggersRestore(triggersFileOps),
					"resident-log": makeResidentLog({ host: config.workerName, logsDir: () => config.logsDir }),
				},
				now,
			});
			if (operations.backups) {
				operations.backups.start();
				extraClosers.push({ close: () => operations.backups.close() });
			}
			// Issue #1293 (PR 6c): a stop waits, bounded, for an upgrade's install in flight and never signals its npm
			// (`untilUpgradeDone` says why); the closers run together, so this costs a stop nothing where none installs.
			extraClosers.push({ close: () => untilUpgradeDone(operations, CHILD_STOP_GRACE_MS) });
			machine.start();
			const hostRequests = startHostRequestsWorkerFn({ connection: valkeyConn(), host: config.workerName, operations, now, log });
			settleCloseOf(hostRequests, { closeBoundMs: SANDBOX_CONTROL_CLOSE_BOUND_MS });
			extraClosers.push(hostRequests);
		}
		if (restartWatch) {
			restartWatch.start();
			extraClosers.push(restartWatch);
		}
		const sandboxInventory = makeSandboxInventoryFn({ redis, host: config.workerName, read: retainedNow, settings: { image: config.jobImage, defaultBackend: config.defaultBackend, backends: config.backends, egress: config.egress, egressProxy: config.egressProxy, sandboxRetentionHours: config.sandboxRetentionHours, sandboxPinDays: config.sandboxPinDays, jobMemory: env.PI_JOB_MEMORY, jobCpus: env.PI_JOB_CPUS }, now, log });
		sandboxInventory.start();
		extraClosers.push(sandboxInventory);
		// Issue #1136: the resident supervisor's boot, once the worker (and its host budget) exists. Not awaited: its first
		// tick may stop a crashed worker's resident containers, each with its grace, and job pickup does not wait on that.
		// It never throws. Its stop joins the closers, so a worker stop stops every resident in the one stop order.
		residentHostBudget = worker.hostBudget ?? null;
		if (Object.values(residentEntriesNow() ?? {}).some((entry) => entry?.worker === config.workerName)) residentsDirUsable();
		void residentSupervisor.boot();
		residentAuditCopy.start();
		// Issue #1382: the rows the residents' stops write go into the copy too, so its last pass follows them.
		extraClosers.push({ close: () => Promise.resolve(residentSupervisor.close()).finally(() => residentAuditCopy.close()) });

		// REQ-LOCAL-JOB-VISIBILITY: exactly one terminal line per job, carrying the job id and outcome,
		// where the operator is already looking. This is the local counterpart of the GitHub issue
		// comment and the signal for CONST-PI-VERSION-PINNED's silent-no-op mode -- a missing line is
		// what tells a human a run did nothing. The container's own output already streams via
		// runContainer's onOutput during the run.
		// `reason` is a fixed enum (worker-abort | over-budget | dollar-cap | allocation-cap | envelope-mismatch | portfolio-no-envelope | portfolio-snapshot-oversize | unprotected-branch | runner-policy |
		// provider-auth-refused | job-image-missing), never
		// user content. Included only when present so success lines stay clean; a shutdown-aborted job logs
		// { outcome: "policy", reason: "worker-abort" }, making a restart-dropped job visible.
		// BOTH workers, or a cron job on the host queue produces no `job_completed` line at all -- and
		// REQ-LOCAL-JOB-VISIBILITY's whole point is that a missing line is what tells a human a run did nothing.
		const allWorkers = [worker, ...(worker.hostWorker ? [worker.hostWorker] : [])];
		faults.start();
		// Issue #812: a finished job's model attempt key gets its expiry (model-attempts.mjs), on the queue's own word that
		// the job finished: this event, and `failed` with `finishedOn` below. Fire and forget, inside the existing listener
		// bodies: an expiry that fails leaves the key as it was, without one, and the fixed line says so. The id is the
		// processor's (index.mjs `modelAttemptId`); a job with no queue name to read names no key, so nothing is sent.
		const finishAttempt = (w, job) => {
			// Issue #1605: the run's logins with it, on the same word.
			if (job?.id !== undefined && job?.id !== null) void Promise.resolve().then(() => finishLoginPin(redis, job)).catch(() => log("login_pin_finish_failed", { jobId: String(job.id) }));
			const queueName = job?.queueName ?? w.name;
			if (typeof queueName !== "string" || queueName === "" || job?.id === undefined || job?.id === null) return;
			const end = (take) => void Promise.resolve().then(take).catch(() => log("model_attempt_finish_failed", { jobId: String(job.id) }));
			// Issue #1869: a pool's job has such a mark too, beside its choice.
			end(() => finishModelAttemptFn(redis, modelAttemptIdOf(queueName, job.id)));
			const selectionFinish = job[MODEL_SELECTION_FINISH];
			if (job.data?.modelSelection && selectionFinish) end(() => finishModelSelectionFn(redis, identityForModelSelection(job, { queueName }), { attempt: selectionFinish.attempt, expectedRevision: selectionFinish.revision }));
		};
		// Issue #1580: a run that a fault stopped has ended for the queue alone. It goes back in line now that the queue has it (fault-hold.mjs), and
		// nothing that an end sets off is set off. The operator's command ran once for the fault (`page` above).
		const backInLine = (job, end) => {
			if (!end?.faultWait || !job?.finishedOn) return false;
			log("job_stopped_by_fault", { jobId: job.id, fault: end.faultWait.id, reason: end.reason ?? null });
			void faults.sweep();
			return true;
		};
		for (const w of allWorkers) w.on("completed", (job, result) => {
			finishAttempt(w, job);
			diskKeeping.outage.ended(job);
			if (backInLine(job, result)) return;
			log("job_completed", { jobId: job?.id, outcome: result?.outcome, ...(result?.reason ? { reason: result.reason } : {}) });
			// Issue #1136: a job that returned without a record of its own (an answer draft with no runtime) ends here, with
			// its returned outcome; one whose record ended it already has its line.
			endUnrecorded(job, { outcome: result?.outcome ?? null, reason: result?.reason ?? null });
			// Issue #1857: the run that took an answer is over, so a question that was asked behind it opens.
			void questionRuntime.over(job?.data, String(job?.id), result);
			// A zero-artifact run needs the same scheduling evidence as one that kept files. Only this event proves the
			// queue accepted completion; recordRun is earlier and cannot attest it. A failed post is tried again (issue #1522,
			// `postReceipt` above) while the job stays completed.
			// Issue #971: a label job that RETURNED a refusal or a stop gets the ended receipt instead, after the comment that
			// says why (the processor's own, or the refusal net's), which the processor awaited before it returned.
			const receipt = receiptOf(job, { result });
			if (receipt !== null) void postReceipt(job, job.data, receipt, "completed");
			// The hook's POLICY half (issue #288): worker-abort, runner-policy and provider-auth-refused RETURN, so they land here
			// and never in the failed listener -- a failed-only mount would miss exactly the paid terminals
			// the feature exists for. Folded into the existing listener body, never a second w.on: the
			// start-wiring harness records ONE handler per event, and two would race the log line's pin.
			// `budgetReserved !== false` (issue #502): `model-not-allowed` is both a runner stop (paid, pages) and a
			// pre-spend refusal of a main model outside the job's list (free, comments, pages nobody), and the reason
			// alone cannot tell them apart. Every paid terminal above carries `budgetReserved: true`.
			if (pagesAsPolicy(result)) {
				onFailure({ jobId: job?.id, outcome: "policy", reason: result.reason });
			}
			if (pagesAsReturnedFailure(result)) onFailure({ jobId: job?.id, outcome: "failed", reason: result.reason });
		});
		// The failed listener's body, for a failure the queue decided. Split out only so the lost-lock check below can
		// run it after an await; a failure of any other reason runs it synchronously, exactly as before.
		//
		// `settledElsewhere` (issue #761) is a terminal failure whose attempt another host already ended and recorded,
		// in a record this build can read only by its core (the lost-lock check below says which). It runs the terminal
		// duties below, so nothing the job held is left open: the processor never closes the approval claim of a failed
		// attempt, so without this one its target would refuse new requests `target-pending` for good. Two things
		// differ: the terminal line is `job_lost_lock_after_completion` with the outcome alone, and nothing is posted.
		// The page is the same as any terminal failure's, and a stall's error carries no reason, so the hook's argv reads
		// `infra`. The run's inbox and held replies close as the run's end says (below). What the host that ran the
		// attempt may already have done is safe to do again: a second close of an inbox or of held replies acts on
		// nothing, and the draft's refusal writes the same state.
		const approvalFinalizers = new Set();
		let approvalFinalizerCloser = false;
		const onFailed = (job, err, { settledElsewhere = false, cancelled = false } = {}) => {
			// Exactly one terminal line either way (REQ-LOCAL-JOB-VISIBILITY).
			if (settledElsewhere) log("job_lost_lock_after_completion", { jobId: job?.id, outcome: "failed" });
			else log("job_failed", { jobId: job?.id, attempt: job?.attemptsMade, reason: String(err?.message ?? err).slice(0, 120) });
			// The one reason whose sentence is the fix itself (issue #458): logged WHOLE, beside the cut line above.
			if (err?.reason === NETNS_KEEPER_NOT_HOLDING || err?.reason === NETNS_KEEPER_CRASH_LOOP) log("job_failed_netns_keeper", { jobId: job?.id, attempt: job?.attemptsMade, reason: String(err?.message ?? "") });
			// The TERMINAL failed attempt only (issue #288): `finishedOn` is set by BullMQ's own move on the
			// non-retry branch alone, and the emit follows it, so this guard reads the queue's decision
			// instead of re-deriving attempts arithmetic that could drift from shouldRetry. A retried
			// attempt comments nothing (a flaky daemon must not post three comments for one recovery) and
			// pages nobody; a recovery comments nothing at all. This seam also catches what the processor
			// never sees: the stall-kill (maxStalledCount 0 fails a crashed worker's job at next pickup)
			// and the wait-gate rethrow that escapes above the processor's catch.
			if (job?.finishedOn) {
				diskKeeping.outage.ended(job);
				if (job.data?.answerDraft) void answerDraftRuntime.refused(job.data, { reason: "failed" }).catch(() => log("answer_terminal_unavailable", {}));
				// Issue #1240: a council's job that failed above the processor. One that waited ends free; one that had begun to vote is the
				// sweep's, which keeps its hold spent.
				if (job.data?.council) void councilRuntime.refused(job.data, null);
				// An exhausted retry has no future container to consume its claim. Close only this queue job's
				// authority, never another job's, and let a new authorized run request a fresh approval.
				if (job.data?.approvalRequestId) {
					const finishing = settleWithin(Promise.resolve().then(() => approvalRuntime.finish({ requestId: job.data.approvalRequestId, jobId: String(job.id) })), 2500, { error: "approval-finish-timeout" })
						.then((result) => { if (!result?.ok) log("approval_terminal_finish_failed", { jobId: String(job.id), reason: "approval-finish-unavailable" }); })
						.catch(() => log("approval_terminal_finish_failed", { jobId: String(job.id), reason: "approval-finish-unavailable" }))
						.finally(() => approvalFinalizers.delete(finishing));
					approvalFinalizers.add(finishing);
					if (!approvalFinalizerCloser) {
						approvalFinalizerCloser = true;
						extraClosers.push({ close: () => Promise.allSettled([...approvalFinalizers]) });
					}
				}
				// Issue #1470: the run an answer started is out of attempts. Where none of them started its container, the question is
				// open again (`giveBack` asks the record, which a start is written on), and its item hears it, as after a refusal.
				if (job.data?.questionContinuation) void questionRuntime.failed(job.data, String(job.id)).catch(() => log("question_give_back_failed", { jobId: String(job.id) }));
				// Issue #646, review finding F2: a TERMINAL failure the processor never saw (a stall-kill of a crashed worker's
				// job with no recovery enqueued, a rethrow above the processor's catch) is the run's final outcome too, so its
				// inbox is closed here and what waits becomes `late` instead of sitting `queued` until the key expires. A
				// terminal failure the processor did see was settled before its record: this second close returns the same entries
				// with `first: false` (steer-inbox.mjs closeInbox), so settleInbox answers nothing again (review round 1, F2).
				// Both closes are the RUN's, keyed by its run id, which a #645 recovery keeps. A run settled elsewhere may have
				// been handed to a recovery there (a `recovery-enqueued` this build cannot read), and that recovery must find
				// both open (inbox-settle.mjs `isFinalOutcome`): closing them would answer its waiting messages as late, on the
				// forge, about a run that goes on. So they close then only for a job no recovery can continue, whose run ended
				// with it.
				if (!settledElsewhere || !isRecoveryArmed(job.data)) {
					if (job.data?.steer === true) void settleInbox({ redis, job, error: { reason: typeof err?.reason === "string" ? err.reason : "infra" }, log, onLateForge: lateForge, messagesTtlMs });
					// Issue #638: the same for an awaitInput run's held replies; a failure never parked, so they are dropped, and
					// a second close (the processor settled first) acts on nothing.
					if (job.data?.awaitInput === true) void heldSettle({ job, error: { reason: typeof err?.reason === "string" ? err.reason : "infra" } });
				}
				// Issue #971: a label job's final failure gets the ended receipt AFTER its failure comment, chained so the
				// explanation is on the item first. The adapter never throws, so the chain always reaches the receipt.
				if (!settledElsewhere) {
					const ended = receiptOf(job, { error: err });
					void comment({ ...job.data, id: job.id }, failedComment(err)).then(() => (ended !== null ? postReceipt(job, { ...job.data, id: job.id }, ended, "failed") : undefined));
				}
				if (!cancelled) onFailure?.({ jobId: job?.id, outcome: "failed", reason: typeof err?.reason === "string" ? err.reason : "infra" });
			}
		};
		// A job that FINISHED, then lost its lock (DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK). When Valkey is unreachable
		// for longer than the lock renewal window while a processor finishes, the record is written, BullMQ refuses the
		// completion ("Missing lock"), and its stall check (`maxStalledCount: 0`) fails the job at the next pickup with
		// STALLED_FAILED_REASON. Without this check that job posted the failure comment and paged the operator for a run
		// that ended. So a terminal stall failure first asks the run record: when the record says this attempt finished
		// without failing, the job's terminal line is `job_lost_lock_after_completion` and nothing is posted. The page
		// the completed listener would have sent for that record (a paid policy stop) is sent here instead, because
		// that listener never saw the first finish. No record, an earlier attempt's, a `failed` one, or a lookup fault
		// keeps the failure path below: the comment and the page.
		// Issue #645 (durable runs): a terminal stall of an ARMED job whose run has a checkpoint pointer is not the end of
		// the run. With no matching local attempt still running or settled record, the processor may have died before its infra-exit
		// path; this listener takes it instead: the recovery is enqueued (routed to the host holding the checkpoint), the
		// crashed attempt's record is written (`failed`, `recovery-enqueued`: nothing else would write it, its processor is
		// gone), and the failure comment and on_failure are SUPPRESSED, because the run is continuing. Anything short of an
		// enqueued recovery (no pointer, the cap, an enqueue that failed) answers false, and the caller runs today's path:
		// the comment and the page, loudly, never a run that silently stops.
		const endLostPause = makeEndLostPause({ store: pauseStore, questions: questionStore, runtime: questionRuntime, recordRun, lost: (job) => folderTasks.lost(job), now, log });
		const recoverStall = async (job) => {
			if (!isRecoveryArmed(job?.data)) return false;
			const runId = runIdOf(job);
			const pointer = await readCheckpointPointer({ runId });
			if (!pointer) {
				log("job_recovery_skipped", { jobId: job.id, reason: "no-checkpoint" });
				return false;
			}
			// Issue #662: the crashed attempt's start and how far it got, off the run's progress key, read BEFORE the enqueue,
			// because the recovery's first progress write replaces that key with its own empty snapshot. NOT `job.processedOn`:
			// BullMQ's stall check does not fail a stalled job outright, it moves it back to wait with the deferred failure
			// marked (`moveStalledJobsToWait` sets `defa`), and the next pickup's `prepareJobForProcessing` stamps a fresh
			// `processedOn` before it fails the job, so `processedOn` here is the re-pick time (a three-minute attempt read
			// as 23 ms long in the #645 lab). The key's `startedAt` is the attempt's own, written by its writer, and it is
			// taken only when three checks pass: the key has not ended (a crash never writes the final snapshot), its start is
			// not after now, and its start is no earlier than this job's enqueue time (`job.timestamp`). The last one ties the
			// key to THIS job: the key is the RUN's, so a recovery that died before its own first write (or ran on a host with
			// PI_RUN_PROGRESS=0) would otherwise find the base attempt's unended key and record a start from before the
			// recovery existed, with the base's counts. A retry of the same job id cannot be told apart by this (its
			// timestamp is the job's first enqueue); its writer's first write replaces the key, so only a retry that died
			// before writing would show the earlier attempt's start. Anything else is null, an honest unknown. Bounded and
			// never throwing (`readProgressKey`); the key is display only, so it decides nothing here either.
			const at0 = now();
			const key = await Promise.resolve().then(() => readProgressKeyFn({ redis, jobId: runId })).catch(() => null);
			const snap = key?.snapshot;
			const own = snap !== null && typeof snap === "object" && snap.ended === false && Number.isSafeInteger(snap.startedAt) && snap.startedAt > 0 && snap.startedAt <= at0 && Number.isSafeInteger(job.timestamp) && snap.startedAt >= job.timestamp;
			const crashedProgress = own ? { turns: snap.turn, steps: snap.steps, failed: snap.failed, interrupted: snap.interrupted, replayed: snap.replayed } : null;
			// Issue #1355: the same attempt's declared steps, off the steps key its writer paired with the progress key.
			const stepsKey = own ? await Promise.resolve().then(() => readStepsKeyFn({ redis, jobId: runId })).catch(() => null) : null;
			const crashedSteps = stepsKey !== null && stepsKey.startedAt === snap.startedAt ? stepsKey.skillSteps : null;
			const r = await enqueueRecovery({ job, cause: "stall", pointer });
			if (!r?.enqueued) return false;
			// Its messages wait for the recovery, however long that waits for a machine.
			if (job.data?.steer === true) void keepInbox({ redis, runId });
			// `attemptsMade` already counts this attempt here (moveToFailed added one), and `buildRecord` adds one for a record
			// written while processing, so the record is handed the count from before the move: it then names THIS attempt.
			const at = now();
			recordRun({
				job: { id: job.id, name: job.name, data: job.data, opts: job.opts, attemptsMade: Math.max(0, (Number.isSafeInteger(job.attemptsMade) ? job.attemptsMade : 1) - 1), timestamp: job.timestamp },
				// The snapshot's integer counts, rebuilt by `buildRecord` (`recordedProgress`): a bad value is dropped, never copied.
				result: { outcome: "failed", reason: "recovery-enqueued", ...(crashedProgress !== null ? { progress: crashedProgress } : {}), ...(crashedSteps !== null ? { skillSteps: crashedSteps } : {}) },
				startedAt: own ? new Date(snap.startedAt).toISOString() : null,
				endedAt: new Date(at).toISOString(),
			});
			log("job_failed", { jobId: job.id, attempt: job.attemptsMade, reason: "recovery-enqueued" });
			return true;
		};
		// Issue #1422: a job its machine lost, for the machine's own path: nothing says that it ended while it waits there.
		const waitsForMachine = async (job, err, options) => {
			const waits = await diskKeeping.outage.adopt(job, err, options);
			if (waits) endedHere.delete(endedKey(job));
			return waits;
		};
		failLost = async (job, why) => {
			await endWaited(job, why);
			const cancelled = why === "operator-cancel";
			endUnrecorded(job, cancelled ? { outcome: "policy", reason: why } : { outcome: "failed", reason: null });
			onFailed(job, Object.assign(new Error(why), { reason: why }), { cancelled });
		};
		// Issue #1580: a run that a fault stopped does not go again after all, since its work has a later run. What its end left out is done now
		// (fault-hold.mjs `stays`), but for the operator's command, which ran for the fault.
		endStopped = async (job, run) => {
			const own = await previousRecord(job.id, { keep: (record) => recordOfThisJob(record, { jobId: job.id, attempt: job.attemptsMade, since: job.timestamp }) }).catch(() => null);
			const result = own?.outcome === "failed" || !run.reason || job.returnvalue?.outcome === undefined ? undefined : { ...job.returnvalue, faultWait: undefined };
			const error = result === undefined ? Object.assign(new Error(FAULT_LATER_RUN_COMMENT), { reason: run.reason, comment: FAULT_LATER_RUN_COMMENT }) : undefined;
			if (own && recordReadable(own)) afterRecord({ job, record: own, result, error, endedAt: own.endedAt, projectId: own.project ?? null });
			if (error) return onFailed(job, error, { cancelled: true });
			if (job.data?.steer === true) void settleInbox({ redis, job, result, log, onLateForge: lateForge, messagesTtlMs });
			if (job.data?.awaitInput === true) void heldSettle({ job, result });
			log("job_completed", { jobId: job.id, outcome: result.outcome, reason: result.reason });
			const receipt = receiptOf(job, { result });
			await comment({ ...job.data, id: job.id }, FAULT_LATER_RUN_COMMENT);
			if (receipt !== null) void postReceipt(job, job.data, receipt, "completed");
		};
		const stallsSeen = new Set();
		for (const w of allWorkers) w.on("failed", (job, err) => {
			// `finishedOn` is the queue's word that no retry follows (`onFailed` reads it the same way), so the expiry is set
			// here, before any path below returns: the terminal failure, the stall and the lost-lock checks alike.
			const stall = job?.finishedOn && err?.message === STALLED_FAILED_REASON;
			const active = stall && liveProcessors.settlement(job);
			if (active) {
				stallsSeen.add(endedKey(job));
				void active.finally(() => stallsSeen.delete(endedKey(job)));
			}
			if (job?.finishedOn && !active) finishAttempt(w, job);
			if (!stall) {
				if (backInLine(job, err)) return void diskKeeping.outage.ended(job);
				// Issue #1136: a job the queue failed for good with no record of its own (a throw before its pickup wrote any,
				// such as an unreadable local event authority or sandbox boundary, or the wait gate's rethrow) ends here, a
				// failure with no reason; one whose record ended it already has its line.
				if (!job?.finishedOn) {
					recordQueueRetry(lifecycleFeed, job);
					return onFailed(job, err);
				}
				const fail = () => {
					endUnrecorded(job, { outcome: "failed", reason: null });
					onFailed(job, err);
				};
				if (err?.hostWait === null || !diskKeeping.outage.candidate(job, err)) return fail();
				// What the processor did not judge failed before a container was asked for.
				return void waitsForMachine(job, err, { asked: false }).catch(() => false).then(async (waits) => {
					if (waits) return;
					// Its record says that it waits, and it could not be put in line.
					if (err?.hostWait) await endWaited(job);
					fail();
				});
			}
			void (async () => {
				if (active) {
					// Queue failure is real. Only postpone the external effects until the
					// writer settles. The record below still decides, never the promise.
					log("job_stall_processor_active", { jobId: job.id, attempt: job.attemptsMade });
					finishAttempt(w, await active);
				}
				// `attemptsMade` is read AFTER BullMQ's moveToFailed added one, so it equals the attempt number the
				// record carries (`buildRecord`'s `attemptsMade + 1`, written while the job was processing).
				// A record found and refused is said, with its fixed reason, so an operator reading the failure comment
				// can see why the record did not suppress it (a clock skew past the tolerance reads `older-than-job`).
				const onReject = (reason, source) => log("job_lost_lock_record_rejected", { jobId: job.id, reason, source });
				const record = await settledRecord(job.id, { attempt: job.attemptsMade, since: job.timestamp, onReject });
				if (!record) {
					// Issue #645: a RETURNED failure of this attempt that then lost its lock. `settledRecord` refuses every
					// `failed` record (a failure is the failure path's to report), but two returned failures already said
					// everything: `recovery-failed` posted its own sentence (so only its page is owed, once), and
					// `recovery-enqueued` handed the run to a recovery (nothing is owed). Running the failure path for either
					// would post a second failure comment, the second one false for a run that continues.
					// Read BOTH ways (`previousRecord`), never this host's file alone: on a fleet this host may hold an earlier
					// attempt's file while the host that ran THIS attempt wrote its record to the mirror. And each side held to
					// the rule every lookup of a job's own record shares (`recordOfThisJob`: the id, this attempt, and not older
					// than the job) BEFORE the higher attempt is kept, because ids are reused: a failed record an older job left
					// under the same id must not stand in for this attempt's and take away its recovery or its comment, and,
					// at a higher attempt, must not hide this attempt's own record on the other side either.
					const keep = (record) => recordOfThisJob(record, { jobId: job.id, attempt: job.attemptsMade, since: job.timestamp });
					const own = await previousRecord(job.id, { keep }).catch(() => null);
					const ownFailure = own !== null && own.outcome === "failed";
					// Issue #761: this attempt's `failed` record, written by a newer pi-dispatch. Its id, attempt, times and
					// outcome are stable core fields, so it says that the attempt ended on that host and what became of it was
					// decided there. Its `reason` is not core, so this build cannot tell `recovery-enqueued` (the run continues,
					// nothing is owed) from `recovery-failed` (its sentence posted, its page owed) from an ordinary failure (the
					// comment and the page owed). The failure path below fits only the last, and breaks the first:
					// `recoverStall` would ask for the newer host's recovery again and write this build's record over the newer
					// one, and the comment would say "will not be retried further" of a run that continues. So the terminal
					// failure path runs without its comment (`settledElsewhere`): every duty that closes what the job held, and
					// one page, which is owed or harmless in all three cases, where a wrong comment is wrong on the forge, in
					// front of everyone. An ordinary failure's comment is what this costs, and only while the fleet runs two
					// releases.
					if (ownFailure && !recordReadable(own)) return onFailed(job, err, { settledElsewhere: true });
					if (ownFailure && (RETURNED_FAILURES.has(own.reason) || own.reason === "recovery-enqueued")) {
						log("job_lost_lock_after_completion", { jobId: job.id, outcome: own.outcome, reason: own.reason });
						if (pagesAsReturnedFailure(own)) onFailure({ jobId: job.id, outcome: "failed", reason: own.reason });
						return;
					}
					// Issue #1567: it died with its sandbox paused. What it had asked is open, or answered with a run queued for it, so
					// nothing failed that anybody has to hear of: the run ends on its question, as every other pause that is closed.
					if (!ownFailure && (await endLostPause({ job, queue: job.queueName ?? w.name }).catch(() => false))) return;
					// No settled record: the attempt died running. A run that can continue from its checkpoint does; any
					// fault on that path falls through to the failure comment and the page.
					let recovered = false;
					try {
						recovered = await recoverStall(job);
					} catch (e) {
						log("job_recovery_enqueue_failed", { jobId: job.id, code: typeof e?.code === "string" ? e.code : "error" });
					}
					// Issue #1136: the `ended` line of a job that ends here only when THIS ATTEMPT HAS NO RECORD OF ITS OWN
					// (`ownFailure` false: its worker died running it), so the record path never wrote one: a failure with no reason,
					// since there is no record to name one. An attempt whose own `failed` record is read here (a failure recorded, then
					// its queue move lost to a lost lock) had its line written by `recordRun` with that record. A recovery continues
					// the run, and its own last record writes the line.
					// Issue #1422: a stall its machine caused, or its infrastructure failure that lost its lock, which is what a
					// Docker that takes Valkey down with it looks like.
					const waited = ownFailure ? own.hostWait : undefined;
					const lost = ownFailure ? { name: "InfraRetry", reason: own.reason, exitCode: own.exitCode, budgetReserved: own.budgetReserved, providerFailure: own.providerFailure } : err;
					// A failure whose record says no such thing has ended: all that its end does is done.
					const may = !ownFailure || waited !== undefined;
					if (!recovered && may && (await waitsForMachine(job, lost, ownFailure ? { cause: waited } : { stalled: true }).catch(() => false))) return;
					if (!recovered && waited !== undefined) await endWaited(job);
					if (!recovered && !ownFailure) lifecycleFeed.write("ended", { jobId: job.id, outcome: "failed", reason: null, budgetReservedMicros: null, costMicros: null, settledMicros: null, ...lifecycleJobFields(job.data) });
					if (recovered) return;
					return onFailed(job, err);
				}
				// Issue #761: a record a newer pi-dispatch wrote is read for its stable core only; its reason may mean
				// something else there, so it is neither logged nor paged on.
				const readable = recordReadable(record);
				log("job_lost_lock_after_completion", { jobId: job.id, outcome: record.outcome, ...(readable && record.reason ? { reason: record.reason } : {}) });
				if (readable && pagesAsPolicy(record)) onFailure({ jobId: job.id, outcome: "policy", reason: record.reason });
			})().catch(() => {}); // `settledRecord` never rejects; this only keeps a throwing log line from going unhandled
		});

		// CONST-RETRY-INFRA-ONLY money backstop: BullMQ's maxStalledCount does not bound scheduler jobs, so a
		// wedged scheduled run is re-paid on every stall. The guard counts stalls per scheduler and tears the
		// scheduler down past the threshold. Keyed on "stalled", not "failed" -- only a stall is the unbounded re-run.
		const onStalled = makeStallGuard({
			redis,
			threshold: config.schedulerStallMax,
			// The queue the schedulers were actually INSTALLED on. Torn down from `runtimeQueue` on a named
			// host, this money backstop -- a wedged scheduled run is re-paid on every stall -- silently no-ops.
			removeJobScheduler: (id) => cronQueue.removeJobScheduler(id),
			log,
		});
		// `makeStallGuard` returns the LISTENER, not an object holding one -- hence the name of the local. It was
		// called as `guard.onStalled(jobId)` here for the whole life of the feature, which is `undefined(jobId)`,
		// so every stall threw a TypeError and the money backstop never counted one (issue #267).
		for (const w of allWorkers) w.on("stalled", (jobId) => void onStalled(jobId));

		// Issue #1422: the disk's looks and the lost jobs' turns, at every PI_SWEEP_INTERVAL_HOURS, 0 included (disk-guard.mjs).
		diskKeeping.start({ live: () => liveProcessors.list?.() ?? [], seenHere: (job) => stallsSeen.has(endedKey(job)) });
		extraClosers.push(diskKeeping);

		// DES-CRON-VIA-BULLMQ-SCHEDULER: install the schedule set (and prune orphans) before announcing the
		// worker is up, so schedules_installed always precedes worker_started. An empty set skips the reconcile
		// queue entirely -- no getJobSchedulers Redis hit -- but still logs {0,0} so the operator sees cron is off.
		// What this host will NOT be running, said once at boot and per trigger. A folder that belongs to
		// another machine is ordinary on a fleet; a folder that belongs to NO machine is a trigger that will
		// silently never fire, which is the silent no-op this project refuses -- and which `doctor` is the
		// right place to catch, because it can ask the registry and this cannot.
		const { served, unserved } = servedSchedules(schedules.current);
		for (const s of unserved) log("schedule_unserved", { schedulerId: s.schedulerId, reason: s.unserved });

		if (served.length > 0) {
			// Onto the HOST queue when one is armed. That makes Gap 1 structural rather than merely gated: a
			// host queue's resident schedulers are only ever that host's, so `reconcile`'s "resident minus my
			// config" is correct again by construction and two hosts can no longer prune each other at all. The
			// fingerprint gate stays, because it still catches the divergence itself -- including a timezone
			// disagreement, which no queue split can detect.
			const rq = makeQueue(valkeyConn({ failFast: true }), { ...(hostQueue ? { name: hostQueue } : {}) });
			try {
				const r = await reconcileGated(rq, served, { registry, log, tz: hostTz, authored: authoredCron(config) });
				log("schedules_installed", { installed: r.installed, removed: r.removed, ...(unserved.length > 0 && { unserved: unserved.length }) });
			} finally {
				await closeQueueSettled(rq);
			}
		} else {
			log("schedules_installed", { installed: 0, removed: 0, ...(unserved.length > 0 && { unserved: unserved.length }) });
			// Issue #1359: with none to install nothing is reconciled, and a schedule switched off while this worker was stopped
			// would go on firing.
			if (offScheduleIds(config).length > 0) {
				const rq = makeQueue(valkeyConn({ failFast: true }), { ...(hostQueue ? { name: hostQueue } : {}) });
				try {
					await removeSwitchedOff(config, rq, { registry, tz: hostTz, log });
				} finally {
					await closeQueueSettled(rq);
				}
			}
		}

		// DES-CRON-VIA-BULLMQ-SCHEDULER live edit (OQ-008): watch the triggers file and re-reconcile schedulers
		// on change, so an operator's add/edit/delete of a cron trigger takes effect without a worker restart.
		// Only when a triggers file is configured; best-effort; a bad edit keeps the running schedulers. The
		// closer each of the three returns joins `extraClosers`, so the watch stops with the worker (issue #295).
		const lookAtTriggers = () => { switchedOff.look(); lastValidTriggers.look(); };
		if (config.triggersFile) {
			// Issue #1359: what is off is looked at as the file changes, and its moment kept before another edit moves the file's time.
			const afterTriggersReload = (say) => {
				lookAtTriggers();
				checkJobPathPlaces(say);
			};
			extraClosers.push(watchTriggersFile(config, cronQueue, log, schedules, registry, hostTz, config.workerNameDeclared, atBoot.triggers, afterTriggersReload, triggersState, watchFs));
		} else {
			extraClosers.push(watchSwitches({ triggersPath: onceTriggersFile, look: lookAtTriggers, log, watchFn: watchFs }));
		}

		// REQ-SCOPED-PAUSE-WINDOWS live edit: watch the pause-windows file and hot-swap the in-memory windows, so
		// an operator's add/delete of a pause window takes effect without a worker restart. A bad edit is kept out.
		if (config.pauseWindowsFile) {
			// Issue #1298: a changed file wakes the jobs a pause window held on this worker's queues, so an edited or deleted
			// window lets them go now rather than at the end the old window had.
			// Twice: at once, and again `PAUSE_RELEASE_AGAIN_MS` later for a pickup that judged the old windows and landed its
			// deferral after the first read (pause-release.mjs).
			const releaseHeldByPause = () => {
				void releasePausedJobs({ queues: [runtimeQueue, cronQueue], redis, log });
				setTimeout(() => void releasePausedJobs({ queues: [runtimeQueue, cronQueue], redis, log }), PAUSE_RELEASE_AGAIN_MS).unref?.();
			};
			extraClosers.push(watchPauseWindowsFile(config, pauseWindows, log, atBoot.pauseWindows, watchFs, releaseHeldByPause));
		}

		// Issue #499 part B: the two files a project row joins reload as a pair; the deployment cap rides along so a limits
		// list either reload commits gets the dollar-rows-without-cap warning.
		const projectPair = makeProjectPair(scopedLimits, projects, deploymentMaxCostUsd);
		// Issue #504 part B: the envelope reloads with the pair, since its floors are judged against both files: a committed
		// limits or projects edit re-judges it from disk, and its own edits are judged against the live pair.
		const envelopeCtx = { projects, limits: scopedLimits, maxCostMicros: envelopeCap, jobPaths: envelopeJobPathsNow, onChange: () => void reconcileAllocation("reload") };
		if (config.envelopeFile) {
			projectPair.afterCommit = () => reloadEnvelope(config, envelope, log, envelopeCtx);
			extraClosers.push(watchEnvelopeFn(config, envelope, log, atBoot.envelope, envelopeCtx));
		}
		// Issue #242 live edit: hot-swap the scoped limits on file change, keeping last-good on a bad edit.
		if (config.scopedLimitsFile) {
			extraClosers.push(watchScopedLimitsFn(config, scopedLimits, log, atBoot.scopedLimits, deploymentMaxCostUsd, projectPair));
		}

		// Issue #499 live edit: the projects file, keep-last-good on a bad edit.
		if (config.projectsFile) {
			extraClosers.push(watchProjectsFn(config, projects, log, atBoot.projects, projectPair));
		}

		// Issue #503 live edit: the model endpoints, keep-last-good on a bad edit.
		if (watchModelEndpoints) {
			extraClosers.push(watchModelEndpointsFile(config, modelEndpoints, log, atBoot.modelEndpoints, privateEndpoints));
		}
		// Issue #918: the private endpoints, armed by the same rule (named, or there at boot).
		if (watchPrivateEndpoints) {
			extraClosers.push(watchPrivateEndpointsFile(config, privateEndpoints, log, atBoot.privateEndpoints, modelEndpoints));
		}

		// Arm expiry only for declarations this host serves, including after a live edit first publishes a request.
		let declaresApprovals = false;
		try { declaresApprovals = entriesAsWritten(parseTriggers(readFileSync(onceTriggersFile, "utf8"), onceTriggersFile)).some((entry) => entry.run?.gates); } catch {}
		const retainedApprovals = await settleWithin(approvalStore.hasPending(durableHost), 2500, { error: "store-unavailable" });
		if (!retainedApprovals.ok) log("approval_expiry_scan_unavailable", { reason: "store-unavailable" });
		// A revoked declaration still has unanswered requests to retire. On an unreadable index, arm the retrying
		// sweep and name the uncertainty; do not silently abandon a durable deadline.
		// Issue #1571: so does a push of an approved change that a worker before this one left without its end. An index nobody can read is the one above.
		const openPushes = await settleWithin(protectedChanges.anyOpen().catch(() => false), 2500, false);
		if (declaresApprovals || retainedApprovals.pending || !retainedApprovals.ok || openPushes) startApprovalSweep();
		// Issue #1309: the list of open requests, which the console reads, gets the ones that were asked before it was kept, or by a
		// worker of an earlier release, and loses the ones such a worker ended. Beside the worker, never before its first job: it
		// looks through the keys in steps. One that could not finish is said; the next start does it again.
		void approvalStore.fillOpen().then(async (filled) => {
			if (!filled.ok) return log("approval_list_unavailable", { reason: "store-unavailable" });
			await approvalStore.tidyOpen();
			if (filled.listed > 0 || !filled.whole) log("approval_list_filled", { listed: filled.listed, whole: filled.whole });
		});

		// issue #292 / OQ-007: re-run the three retention sweeps on a timer, because the supported deployment
		// is a service that restarts only on failure, so the healthy worker was the one that never re-swept.
		// Armed HERE, at the end of boot beside the watches: all three closures exist, boot's own sweeps have
		// long finished, and the first tick lands one full interval later rather than during the schedules
		// reconcile, which is Redis-destructive work a small test interval would otherwise land inside.
		//
		// NOT CONSTRUCTED AT ALL when the knob is 0. That is how "0 is byte-identical to before" is a fact
		// rather than a claim: with no object there is no timer, no closer and no reachable second call to any
		// reaper (the sandbox follow-ups below excepted, which finish the BOOT sweep, issue #978). It is registered in
		// `extraClosers` for issue #295's finding that UNREF'D IS NOT CLEANED UP --
		// this handle holds an `rmSync`, and a tick landing mid-drain could delete a retained workspace behind a
		// worker that already reported a clean shutdown.
		// Issue #645: the two durable-run sweeps, run once here at boot and then on every tick. The host-lost sweep on every
		// host (a fleet's recoveries are judged by whichever host gets there first); the checkpoint store's retention only
		// where there is a store. A fault is a log line, never a refused boot: both are backstops over a TTL.
		// The store sweep is given NO `active` list, deliberately: it removes a run's store only when its newest manifest is
		// older than the store TTL (7 days), and a run running here has written to its store within the job timeout (30
		// minutes: primeBase at its start, a checkpoint at most a minute apart), so no running run can be judged stale and an
		// active list could change no verdict. A run waiting for its recovery is bounded the same way: the host-lost sweep
		// gives up on it at RECOVERY_MAX_WAIT_MS, which IS that TTL. (The processor's running list holds job ids, not run
		// ids, so passing it would also name a `.rN` job's store wrongly.)
		const reapForkSources = forkStore ? (options) => forkStore.sweep(options) : null;
		const reapCheckpoints = workspaceCheckpointer ? async (options) => void (await workspaceCheckpointer.sweep(options)) : null;
		const reapHostLost = async () => void (await sweepHostLost());
		// Issue #1075: the held index's stale members (`wait:held`, a SET, so nothing expires them), which before this only
		// the `/dispatch` panel and `/dispatch status` removed: a deployment run from the tools and the web console, which
		// write nothing, grew it until no read was whole. Counts only in its line. On the TIMER and not at boot, unlike
		// the host-lost sweep beside it: nothing at boot needs the index short (a read walks past stale members, issue
		// #1036), and the index is fleet-wide, so a pass at every start would also run in every test that boots a worker
		// against the shared test Valkey, beside the tests that plant stale members there and count them. At
		// PI_SWEEP_INTERVAL_HOURS=0 it never runs, and the person's surfaces are its only pruners, as before.
		const reapHeldIndex = async (options) => void log("held_index_swept", await sweepHeld({ redis, stopped: options?.stopped }));
		// NOT awaited: the host-lost sweep's first command waits for Valkey however long it is away, and the boot must not.
		// Each settles into its own log line; neither can reject unhandled.
		for (const [name, reap] of [["recovery_host_lost", reapHostLost], ...(reapForkSources ? [["fork_source", reapForkSources]] : []), ...(reapCheckpoints ? [["checkpoint", reapCheckpoints]] : [])]) {
			void Promise.resolve()
				.then(reap)
				.catch((err) => log(`${name}_reaper_skipped`, { reason: scrubCredentials(err?.message) }));
		}
		// Issue #978: the boot pass stops at its budget, so a backlog bigger than one pass is finished by follow-up passes,
		// armed HERE, after the worker takes jobs, so the boot delay before pickup is one pass whatever the backlog. At every
		// PI_SWEEP_INTERVAL_HOURS, 0 included: they are the boot sweep finishing, not a second sweep. Closed with the worker,
		// for the periodic sweep's own reason below: they hold deletion work.
		extraClosers.push(sandboxFollowUps);
		sandboxFollowUps.after(firstSandboxPass);
		if (config.sweepIntervalHours > 0) {
			const sweep = makeRetentionSweepFn({
				reapers: [
					{ name: "log", reap: reapLogs },
					// Issue #504 part B: where boot runs it, right after the run history it sits beside.
					{ name: "allocation_log", reap: reapAllocationLogs },
					// Issue #1136: where boot runs it, right after the allocation files.
					{ name: "lifecycle_feed", reap: (options) => reapLifecycleFeed(options) },
					// Issue #1136: the residents' records, audit files and feed copies, where boot runs them.
					{ name: "resident_records", reap: (options) => reapResidentRecords(options) },
					{ name: "resident_audit", reap: (options) => reapResidentAudit(options) },
					{ name: "resident_feed", reap: (options) => reapResidentFeeds(options) },
					{ name: "console_audit", reap: reapConsoleAudit },
					{ name: "touch_outbox", reap: () => touchOutbox.repair() },
					{ name: "zero_touch_outcomes", reap: (options) => reapZeroTouchOutcomes(options) },
					{ name: "dollars_taken", reap: (options) => takenDollars.reap(options) },
					// Its result goes to the follow-ups (issue #978), which run outside this sweep's in-flight guard.
					{ name: "sandbox", reap: async (options) => sandboxFollowUps.after(await reapSandboxes(options)) },
					// Issue #920: the artifacts store, its own retention, beside the sandbox store it is kept apart from.
					{ name: "artifacts", reap: (options) => reapArtifacts(options) },
					// Issue #1162: the residents' pages in the same store, on their own reaper.
					{ name: "resident_pages", reap: (options) => reapResidentPages(options) },
					{ name: "week_pictures", reap: async () => weekPictures.sweep() },
					// Issue #1704: the pictures of an always-on automation's questions, each as long as its question.
					{ name: "resident_pictures", reap: (options) => residentPictures.sweep({ ...options, records: (ids) => questionStore.readMany(ids) }) },
					// Issue #1895: what a person gave a task lives as long as the task's own record, and a file that is nobody's any more goes.
					{ name: "given_files", reap: () => givenFiles.sweep() },
					// Issue #1422: the images whose time is over. After the sandbox store, whose runs name images.
					{ name: "disk", reap: () => diskKeeping.guard.sweep() },
					{ name: "session", reap: (options) => sessionStore.reapSessions(options) },
					...(reapForkSources ? [{ name: "fork_source", reap: reapForkSources }] : []),
					{ name: "recovery_host_lost", reap: reapHostLost },
					{ name: "held_index", reap: reapHeldIndex },
					...(reapCheckpoints ? [{ name: "checkpoint", reap: reapCheckpoints }] : []),
				],
				intervalMs: config.sweepIntervalHours * 3600000,
				log,
			});
			sweep.start();
			extraClosers.push(sweep);
		}

		// Issue #712 (`DES-DOCTOR-RESULTS-PUBLISHED`): `pi-dispatch doctor --publish` as a child, shortly after boot and every
		// PI_DOCTOR_INTERVAL_HOURS, so every host publishes its checks whether or not anyone runs doctor there. After the
		// registry has started (above), so the first run's fleet lines see this host's own row. At 0 nothing is constructed,
		// the sweep's posture: no timer, no closer, no child is reachable.
		// Issue #1021: a run killed at its bound is followed by one more, 15 minutes later and doubling, rather than a whole
		// interval later, so what it left is removed and the host publishes a result on the same day.
		// Issue #1293: built too where the schedule is off and host requests are on, for a person's Run doctor alone: its
		// `start()` arms nothing at an interval of 0 (and the child is told `--by-worker=0`).
		if (config.doctorIntervalHours > 0 || config.hostRequests) {
			doctorRuns = makeDoctorSpawnerFn({
				cliPath: fileURLToPath(new URL("./cli.mjs", import.meta.url)),
				intervalMs: config.doctorIntervalHours * 3600000,
				retryAfterKillMs: DOCTOR_RETRY_AFTER_KILL_MS,
				// Issue #1040: a run killed at its bound leaves at most its CPU-reserve helper, named after the child's pid. On a
				// daemon of another machine no later doctor removes it, and the leftover pass runs only after a start, so one
				// would pile up per killed run until the next start: one bounded `rm -f` of that name, through the reserve's own
				// runner, on whichever daemon it reaches. Only where the `local` venue is in use, which covers every place the
				// child reads the docker reserve (doctor's `localUsed`), where it runs a helper if its own read of the daemon
				// says cgroupfs, at a moment of its own (issue #1049). The worker's reserve state for `local` says
				// that only once the worker's own facts read has answered, so on a slow daemon a child that ran a helper could
				// be killed while the worker had none yet: a missing state is no reason to skip. A state that says another
				// method (systemd's driver, a remote systemd daemon, rootless, cgroup v1, a driver not reported) is: the
				// child reads the same daemon, so no helper was made, and an rm there could only fail on a slow or stopped
				// daemon and say a helper was not removed that never existed. Where `local` is not in use no helper was made
				// either, and a docker CLI that is not there would only make a failure to say. Said only when the rm failed
				// (`doctor_helper_not_removed`): a name not there exits 0, so a kill after which no helper was left costs one
				// bounded call and no line while the daemon answers.
				afterKill: async (pid, say) => {
					if (!localBlessed) return;
					const local = cpuReserve.states().find((s) => s.venue === DEFAULT_BACKEND);
					if (local !== undefined && local.method !== "helper") return;
					const failed = await removeKilledDoctorHelper({ run: reserveRun, workerName: config.workerNameDeclared ? config.workerName : "", pid });
					if (failed) say("doctor_helper_not_removed", { pid, reason: failed });
				},
				log,
			});
			doctorRuns.start();
			runDoctor = () => new Promise((resolve) => void doctorRuns.runOnce({ onEnd: resolve }));
			extraClosers.push(doctorRuns);
		}

		// Issue #796 (`DES-PACKAGE-UPDATES-PREPARED-NOT-APPLIED`): the look, off until PI_UPDATES_LOOK=1, and each host applying what a person asked for. Children for
		// doctor's reason: neither belongs on the loop that renews paid job locks. The reconcile starts nothing until a person asked for something, and reaches a
		// registry only then, which is why it needs no switch of its own: until then it is one free Valkey read every two minutes.
		const cliPath = fileURLToPath(new URL("./cli.mjs", import.meta.url));
		if (config.updatesLook) {
			const look = makeUpdatesRunnerFn({ cliPath, intervalMs: UPDATES_LOOK_EVERY_HOURS * 3600000, log, args: ["updates", "look"], events: { overlapped: "updates_look_overlapped", spawnFailed: "updates_look_failed", finished: "updates_look_finished" } });
			lookRuns = look;
			look.start();
			extraClosers.push(look);
		}
		const reconcile = makeUpdatesRunnerFn({
			cliPath, intervalMs: UPDATES_RECONCILE_EVERY_MS, bootDelayMs: UPDATES_RECONCILE_EVERY_MS, timeoutMs: UPDATES_RECONCILE_TIMEOUT_MS, log, args: ["updates", "reconcile"],
			events: { overlapped: "updates_reconcile_overlapped", spawnFailed: "updates_reconcile_failed", finished: "updates_reconcile_finished" },
			shouldRun: () => hostHasPending(redis, config.workerName),
		});
		reconcile.start();
		extraClosers.push(reconcile);

		log("worker_started", {
			queue: "pi-jobs",
			// Issue #278: the service's OWN answer to which daemon its jobs go to. `doctor` reads its caller's
			// shell, and a service's EnvironmentFile or a systemd User= can resolve differently.
			// Issue #354: all five null with `local` unblessed, where this host's docker CLI was not asked.
			dockerContext: bootEndpoint ? bootEndpoint.context : null,
			dockerEndpointLocal: bootEndpoint ? bootEndpoint.local : null,
			jobUser: bootDecision ? { mode: bootDecision.mode, user: bootDecision.user, cause: bootDecision.cause } : null, // issue #341
			// Issue #345: whether this daemon is observed applying a container's bounds and adding no mounts of its own; null = not read.
			daemonAppliesBounds: bootObserved ? bootObserved.observations.daemonAppliesBounds : null,
			runtimeAddsNoMounts: bootObserved ? bootObserved.observations.runtimeAddsNoMounts : null,
			// Issue #354: the podman venue's own boot answers, all null with `podman` unblessed (no `podman info` was asked):
			// the version it reported, whether it is rootless and whose uid its jobs run as, and its three observations.
			podmanVersion: bootPodmanRead?.answered ? bootPodmanRead.info.version : null,
			podmanRootless: bootPodmanRead?.answered ? bootPodmanRead.info.rootless : null,
			podmanJobUser: bootPodmanDecision ? { mode: bootPodmanDecision.mode, user: bootPodmanDecision.user, cause: bootPodmanDecision.cause, reason: bootPodmanDecision.reason } : null,
			podmanBoundsDelegated: bootPodmanObserved ? bootPodmanObserved.observations[PODMAN_BOUNDS_DELEGATED] : null,
			podmanAddsNoMounts: bootPodmanObserved ? bootPodmanObserved.observations[PODMAN_ADDS_NO_MOUNTS] : null,
			podmanServiceLocal: bootPodmanObserved ? bootPodmanObserved.observations[PODMAN_SERVICE_LOCAL] : null,
			host: config.workerName, // issue #57; `log` stamps it on every line, and the boot line names it where an operator looks first
			imageDigest: bootImage.imageDigest ?? null, // two hosts on two builds of one tag used to emit byte-identical boot lines
			concurrency: bootConcurrency, // the slot count the Worker is actually constructed with (overlay may raise/lower it)
			sweepIntervalHours: config.sweepIntervalHours, // 0 = boot-only sweeps, the pre-#292 behaviour (in passes, #978)
			doctorIntervalHours: config.doctorIntervalHours, // issue #712: 0 = the worker runs no doctor of its own
			dailyCap: config.dailyCap,
			weeklyCap: config.weeklyCap, // null when the weekly window is disabled
			monthlyCap: config.monthlyCap, // null when the monthly window is disabled
			softHoldPct: config.softHoldPct, // null when the soft-hold band is disabled
			scopedLimitsFile: config.scopedLimitsFile, // null = no scoped caps/concurrency (the folder mutex holds regardless)
			scopedLimits: scopedLimits.current.length, // row count -- money config deserves boot visibility; the watcher logs only changes
			projectsFile: config.projectsFile, // issue #499: null = no projects
			projects: projects.current.length, // project count, never a name
			envelopeFile: config.envelopeFile, // issue #504: null = no envelope and no delegation
			envelopeDigest: envelope.digest, // the envelope's 16-hex digest, the host row's fpEnvelope; null without one
			modelEndpoints: modelEndpoints.current.length, // issue #503: declared model endpoints, each a slot lease at pickup
			image: config.jobImage,
			valkey: config.valkeyUrl,
			// Issue #464: the literal address every Valkey client of this worker dials, beside the URL as written; null
			// where nothing was pinned (another machine's Valkey, dialled by name).
			valkeyPinned: valkey.pinned ? `${valkey.pinned.address.includes(":") ? `[${valkey.pinned.address}]` : valkey.pinned.address}:${valkey.pinned.port}` : null,
			logsDir: config.logsDir,
			settingsFile: config.settingsFile,
			captureJobLogs: config.captureJobLogs,
			logRetentionDays: config.logRetentionDays,
			consoleAuditRetentionDays: config.consoleAuditRetentionDays, // issue #761: the console audit trail's own; 0 = kept forever
			runMirrorMaxRuns: config.runMirrorMaxRuns, // issue #761: the shared run index's cap this host trims to
			sandboxRetentionHours: config.sandboxRetentionHours, // 0 = retention off; a run's directory is deleted as before
			// Issue #645 (durable runs): where checkpoints go (null = none: an armed job is refused before it spends) and
			// whether this host takes them (the store AND the run checkpointer); doctor reads the same directory.
			checkpointsDir: config.checkpointsDir ?? null,
			durableRuns: Boolean(runCheckpointer),
		});
		return worker;
	} catch (err) {
		// STOP WHAT WAS BUILT, THEN RETHROW, and both halves carry weight. The stop is the shutdown
		// minus the exit -- the cancel, the close, the closer drain, the client release -- so nothing is
		// left holding the loop and the process drains to the refusal's OWN exit code: entryExitCode
		// turns a tagged configError into EXIT_POLICY 2 and infra into the retryable 1, and a swallow
		// here would hand a supervisor a clean 0 for a boot that refused. `Promise.resolve`, not an
		// optional-chained `.catch`: a test double whose recording `stop` is synchronous would otherwise
		// raise a TypeError OVER the boot's real error, and the exit-code assertion meant to go red
		// under mutation would go green for the wrong reason. A synchronous throw from `stop` itself
		// still escapes, exactly as the closer loop documents for `extraClosers` -- a known bound.
		await Promise.resolve(worker?.stop?.()).catch(() => {});
		throw err;
	}
}

/**
 * The boot refusal text for a job-user decision, or `null` to boot. Exported so its default-venue branch is pinned on the
 * predicate as well as end to end (a podman default reaches it since issue #354 part 2, and must not refuse on local's causes).
 */
export function jobUserBootRefusal(decision, defaultBackend) {
	if (decision?.mode !== "unmappable" || !BOOT_REFUSING_JOB_USER_CAUSES.has(decision.cause)) return null;
	return defaultBackend === DEFAULT_BACKEND ? jobUserRefusal(decision) : null;
}

/**
 * The boot refusal text for a podman job-user decision, or `null` to boot (issue #354): an identity cause no podman job
 * can get past (`PODMAN_BOOT_REFUSING_CAUSES`), and only while `podman` is the DEFAULT venue, `jobUserBootRefusal`'s rule.
 * Kept apart from that function rather than merged into it, because the two venues' causes share a name
 * (`worker-is-root`) and not a remedy, and each venue's text comes from its own map.
 */
export function podmanBootRefusal(decision, defaultBackend) {
	if (defaultBackend !== PODMAN_BACKEND) return null;
	if (decision?.mode !== "unmappable" || !PODMAN_BOOT_REFUSING_CAUSES.has(decision.cause)) return null;
	return podmanJobUserRefusal(decision);
}

/**
 * The boot refusal for a rootful Podman containers.conf that reaches a local job (issue #448), from `observeRootfulConf`'s
 * answer, or `null`: only while `local` is the default venue, and not when the local job user is already refused (that
 * refusal, earlier at boot or per job, is the one to fix first). `transient` (thrown untagged, exit 1, so the supervisor
 * restarts it) is a read that failed for a moment AND, since gate round 1 of PR #473, a service older than its
 * containers.conf or a change time ahead of the clock: each heals by itself, so none may strand a unit with
 * `RestartPreventExitStatus=2`. Exported for the doc test, as `podmanConfBootRefusal` is.
 */
export function localConfBootRefusal(decision, defaultBackend, rootful) {
	if (defaultBackend !== DEFAULT_BACKEND || !rootful?.refusal || decision?.mode === "unmappable") return null;
	return { message: rootfulConfRefusal(rootful.refusal), transient: rootfulConfRetries(rootful.refusal) };
}

/**
 * A rootful finding as the processor's `podmanConfRefused` (issue #448): the podman venue's shape, marked `rootful`.
 * `retry` marks what the processor throws for the queue's retry rather than returns (a moment's read failure, a service
 * older than its containers.conf, a clock behind a change time), with the evidence its retry message names.
 */
function rootfulRefused(found) {
	return {
		reason: found.cause,
		key: found.key ?? null,
		message: rootfulConfRefusal(found),
		rootful: true,
		...(found.restart ? { restart: true } : {}),
		...(found.skew ? { skew: true } : {}),
		...(found.transient ? { transient: true } : {}),
		...(rootfulConfRetries(found) ? { retry: true, evidence: found.evidence } : {}),
	};
}

/**
 * The boot refusal for a widening containers.conf on the podman venue (issue #428), as `{ message, transient }`, or
 * `null` to boot: only while `podman` is the DEFAULT venue, `podmanBootRefusal`'s rule, and not when the identity is
 * already refused (that refusal names the fix that comes first, and with `podman` merely blessed its jobs are refused
 * one by one anyway). `transient` is a read that failed for a moment, which the caller throws untagged.
 */
export function podmanConfBootRefusal(decision, defaultBackend, files) {
	if (defaultBackend !== PODMAN_BACKEND || !decision || decision.mode === "unmappable") return null;
	const widened = podmanConfWidening(files);
	return widened ? { message: podmanConfRefusal(widened), transient: widened.transient === true } : null;
}

/** What makes two job-user decisions the same for the `job_user` log line. */
function jobUserLogKey(decision) {
	return `${decision?.mode}|${decision?.user ?? ""}|${decision?.cause ?? ""}|${decision?.reason ?? ""}`;
}

/** A one-line summary of an endpoint answer, used only to notice that it changed. */
function dockerEndpointState(endpoint) {
	return `${endpoint.local}|${endpoint.context ?? ""}|${endpoint.endpoint ?? ""}|${endpoint.reason ?? ""}`;
}

/**
 * What an endpoint answer shows, for a refusal message. The context name is operator config; the endpoint is
 * the display form, which is the value reduced to `scheme://host` or withheld, never edited (`displayEndpoint`).
 */
function dockerEndpointEvidence(endpoint) {
	if (endpoint.local === null) return `the docker CLI did not say which endpoint it resolves (${endpoint.reason})`;
	return `the docker CLI resolves context ${quotedShown(endpoint.context)} to ${endpointShown(endpoint)}${endpoint.local ? ", on this host" : ", which is not shown to be on this host"}`;
}

/** Log an endpoint answer that is not plainly local; a return to local is logged only as a change. */
function logDockerEndpoint(log, endpoint, { changed = false } = {}) {
	if (endpoint.local === false) log("docker_endpoint_not_local", { context: endpoint.context, endpoint: endpoint.endpoint });
	else if (endpoint.local === null) log("docker_endpoint_unresolved", { reason: endpoint.reason });
	else if (changed) log("docker_endpoint_local", { context: endpoint.context, endpoint: endpoint.endpoint });
}

/**
 * Where the worker's clients stand (issue #464): enforced exactly as its boot judgement was (`valkey.enforce`), so a
 * reconnect is judged by the rule the boot applied, never a looser one; PI_VALKEY_SHARED from the deployment `.env`.
 */
export function workerValkeyContext(valkey, env, { cwd = process.cwd(), readEnv } = {}) {
	return valkeyClientContext({ env, cwd, rootRefused: valkey?.rootRefused === true, ...(readEnv ? { readEnv } : {}) });
}

/**
 * The worker's real Valkey judgement (issue #464, gate round 2): `resolveWorkerValkey` with this host's facts. The
 * deployment `.env` is the one in the working directory (the unit's WorkingDirectory is the deployment folder), read
 * only for PI_VALKEY_SHARED; nothing else of it is loaded into this process.
 */
async function defaultJudgeValkey({ url, venues, env, log }) {
	const envPath = join(process.cwd(), ".env");
	let envText = null;
	try {
		// Bytes (gate round 3): the hardened reader checks what systemd refuses to load before it decodes.
		envText = readFileSync(envPath);
	} catch (err) {
		// No .env here: nothing opts in. Any other failure is said, never read as "no opt-in" (gate round 3).
		if (err?.code !== "ENOENT") throw configError(`${envPath} could not be read (${err?.code ?? err?.message}), and the worker reads PI_VALKEY_SHARED from it, so it does not start`);
	}
	const fs = { readFileSync };
	const euid = process.geteuid?.();
	let user = null;
	try {
		user = userInfo().username;
	} catch {
		// A uid with no passwd entry: its subordinate ranges are read by uid.
	}
	const valkey = await resolveWorkerValkey({
		url,
		venues,
		platform: process.platform,
		env,
		envText,
		envPath,
		probeTcp: probeTcpAddress,
		lookup: (host, opts) => dnsLookup(host, opts),
		fs,
		euid,
		user,
		ownerName: (uid) => passwdNameFrom(fs, uid),
		interfaces: networkInterfaces,
		subuids: readSubuidRanges({ user, euid, fs }),
		configError,
	});
	await refuseValkeyAuth(valkey, env, { log });
	return valkey;
}

/**
 * Issue #468: the worker's credential asked once at boot, on the judged address, before anything is built on it. A
 * Valkey that requires a password this worker does not send (NOAUTH), or refuses the one it sends (WRONGPASS), is a
 * configError (exit 2, not restarted into the same answer), naming VALKEY_PASSWORD and never its value: left to the
 * clients, it was an endless stream of NOAUTH errors from a worker that looked alive. Nothing answering is left to the
 * clients' own retries, as before. Exported for its test; `authState` is the seam.
 */
export async function refuseValkeyAuth(valkey, env, { cwd = process.cwd(), authState = valkeyAuthState, log = () => {}, sleep } = {}) {
	const context = workerValkeyContext(valkey, env, { cwd });
	const { state, error } = await askedUntilBack(() => authState(valkey.url, { context, servername: valkey.servername ?? null }), valkey.url, { log, ...(sleep ? { sleep } : {}) });
	// Gate round 2 of PR #478: a database the server does not have (`/16` on a default Valkey) is a refusal, exit 2.
	if (state === "dbrange") throw configError(error);
	if (state === "noauth" || state === "wrongpass") throw configError(authRefusalFor(state, valkey.url, context));
}
