import * as nodeFs from "node:fs";
import { awayOf } from "./away-rows.mjs";
import { goalSharers, goalsOfProject } from "./goal-part.mjs";
import { loadGoalPage, loadGoalsPage } from "./goals-load.mjs";
import { GOALS_PI_FORMS } from "./panels/goals-pi.mjs";
import { GOALS_LAYOUT, GOALS_PANELS, GOAL_FILTERS, GOAL_LABEL_TYPED_MAX, GOAL_LINK_FIELDS, NEWS_FILTERS, goalQuery, goalsHeadEnd, goalsHeadline, goalsTabs } from "./panels/goals-page.mjs";
import { GOAL_FORMS, GOAL_LAYOUT, GOAL_PANELS, goalPageEnd, goalPageSub, goalPageTitle } from "./panels/goal-page.mjs";
import { GOAL_WHY_MAX, goalDayProblem, goalNameProblem, goalWhyProblem, isGoalId } from "@edgehero/pi-dispatch/goals";
import { taskLabelProblem } from "@edgehero/pi-dispatch/task-kinds";
import { workedOn } from "@edgehero/pi-dispatch/new-task";
import { spendNumbers } from "../spend-view.mjs";
import { signInStands } from "../sign-in-view.mjs";
import { subscriptionAuthView } from "../subscription-auth-view.mjs";
import { QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { basename } from "node:path";
import { repoOfTarget } from "../costs.mjs";
import { SETUP_PANELS } from "./panels/setup.mjs";
import { FIRST_RUN_WORDS, afterFirstRun, isFirstRun, needsWaiting, workUnderWay } from "./panels/first-run.mjs";
import { SETUP_ASK_PANELS, SETUP_LOGIN_CHOICES, SETUP_TALK_PANELS, homeHalf, homeWon, setupIsQuiet, talkStep } from "./panels/setup-talk.mjs";
import { readSetupTalk } from "./setup-talk-read.mjs";
import { setupFacts } from "../setup-view.mjs";
import { TRIGGER_RECIPES } from "../trigger-recipes.mjs";
import { subscriptionAuthForAgent } from "../subscription-auth-view.mjs";
import { changeWaits } from "../protected-change-view.mjs";
import { allAnswerers, homeLooks } from "./panels/looks-along.mjs";
import { connectionsProviderKeys } from "./panels/provider-keys.mjs";
import { MODELS_LAYOUT, MODELS_PANELS } from "./panels/models.mjs";
import { POOLS_LAYOUT, POOLS_PANELS } from "./panels/pools.mjs";
import { POOL_LAYOUT, POOL_PANELS, poolHead } from "./panels/pool.mjs";
import { MODELS_EDIT_LAYOUT, MODELS_EDIT_PANELS } from "./panels/models-change.mjs";
import { modelChecksFacts } from "../model-checks-file.mjs";
import { COMPARISON_DAYS } from "../model-comparison.mjs";
import { modelsForAgent } from "../models-view.mjs";
import { PORT_TEXT_MAX } from "../sandbox-port.mjs";
import { SANDBOX_PANELS, sandboxRunIds, SANDBOX_WORDS } from "./panels/sandboxes.mjs";
import { ZERO_TOUCH_PANELS, zeroTouchTabs } from "./panels/zero-touch.mjs";
import { zeroTouchView } from "../zero-touch-view.mjs";
import { DAY_MARK_MAX, markUnchanged, outcomeFactOf } from "../outcome-view.mjs";
import { OUTCOME_UNFOLLOWED_PURPOSES } from "@edgehero/pi-dispatch/outcome-record";
import { OUTCOME_DAYS, OUTCOME_SHOWS, OUTCOME_SPLITS, outcomesView, outcomesWithheld } from "../outcomes-view.mjs";
import { OUTCOME_PANELS } from "./panels/outcomes.mjs";
import { weekOf } from "@edgehero/pi-dispatch/week-record";
import { PART_ID_RE } from "@edgehero/pi-dispatch/project-parts";
import { WEEK_NOW, weekShown } from "../week-view.mjs";
/**
 * The console's screens (issue #641, REQ-OPERATOR-CONSOLE-SCREENS): which screens exist, what each one's query may say,
 * what each one reads, and how each one is drawn from its panels.
 *
 * THREE STEPS, KEPT APART so the live stream and the page load cannot disagree:
 *
 *   1. `parsePageQuery(name, searchParams)` judges the query: every parameter named, bounded and charset-checked, and a
 *      value that fails is REFUSED, never trimmed into one that passes (`run-filter.mjs`'s rule, which the runs screen
 *      uses for its filters). A refusal names the parameter and its rule, never the value.
 *   2. `loadPageData(name, query, deps)` is the ONLY function here that reads. It calls the fleet reader's `snapshot()`
 *      at most once, and nothing else on a screen that needs only the snapshot. The live hub calls it once per tick for
 *      each distinct screen and data query (`dataQueryOf`: the overview's timeline query only regroups one read), and
 *      hands the result to every stream showing that screen.
 *   3. `renderPage(name, ctx)` and `pagePanels(name, ctx)` draw from that data and nothing else: pure, with `now` taken
 *      from the data, so the same data draws the same bytes. `renderPage` places each panel in
 *      `<section id="p-…" data-panel>`; `pagePanels` returns the same panels' inner HTML for the stream to swap in.
 *
 * THE ROLE RULE lives in the panels (`panels.mjs` header): the operator alone sees a failure reason and the audit log,
 * and (issue #642) the action controls, which a read-only console draws for nobody.
 * Data is read once for both roles, and the role decides only what is drawn, so a stream must be rendered per role.
 *
 * THE FRAME is shell.mjs's Pulse navigation and title bar. Pages compose panels in PAGE_LAYOUT;
 * every screen now uses the same kit (#750).
 */
import { triggerOn, triggerRun, triggerEdit, triggerAdd, triggerKindHelp, triggerForgeWords, triggerRefusals } from "./panels/trigger.mjs";
import { todoFieldOf, todoForForm } from "../todo-task-view.mjs";
import { workItemOfRun } from "../work-view.mjs";
import { workItemOf } from "@edgehero/pi-dispatch/work-record";
import { OUTCOME_KINDS, OUTCOME_REPO_RE } from "@edgehero/pi-dispatch/outcome-record";
import { automationHistoryForAgent } from "./panels/automation-history.mjs";
import { HISTORY_LAYOUT, HISTORY_PANELS } from "./panels/history-calm.mjs";
import { opensNoPullRequest, outcomeKeyOf, automationDescription, automationHeadEnd, automationOf, automationRequestIds, automationTasks, automationTasksTools, automationTitle, automationCardKeep, automationRunsOf, automationRowMissing, noRowCard, AUTOMATION_TASKS_AS, AUTOMATION_TASKS_SHOW } from "./panels/automation-page.mjs";
import { AUTOMATION_PANELS, automationLayout, automationQuietNow, modelPayers, weekStarts } from "./panels/automation-calm.mjs";
import { MERGING_LAYOUT, MERGING_PANELS, mergingStop } from "./panels/merging-calm.mjs";
import { automationPool } from "./panels/automation-pool.mjs";
import { EDIT_LAYOUT, EDIT_PANELS } from "./panels/automation-edit-calm.mjs";
import { DRAFT_FIELDS, draftOf, EDIT_CHANGE_AT, editChange, NEW_CHANGE_AT, NEW_KINDS } from "./panels/automation-edit.mjs";
import { NEW_LAYOUT, newDoes, newJson, newKinds, newLayoutOf, newSave, newSay, newSettings, newTitleLine } from "./panels/automation-new-calm.mjs";
import { editMain, newMain } from "./panels/automation-main.mjs";
import { editWatch, newLearn, newWatch } from "./panels/automation-watch-learn.mjs";
import { DISPATCHER_ID_RE } from "@edgehero/pi-dispatch/dispatcher-contract";
import { WATCH_ID_RE as WATCH_FORM_ID_RE } from "@edgehero/pi-dispatch/watch-contract";
import { CHAT_DRAFT_MAX, CHAT_FILL_FROM, draftCardHolds } from "./chat-parts.mjs";
import { triggerFollowUpEdit } from "./panels/trigger-follow.mjs";
import { deploymentCapOf, followUpSettingsOf } from "../follow-up-view.mjs";
import { readTriggerDigests, readTriggerGetsEntry } from "../trigger-gets-view.mjs";
import { BACKUP_LAYOUT, BACKUP_PANELS } from "./panels/backup-front.mjs";
import { integrationOne, integrationsAdd, integrationsOn, integrationsRest } from "./panels/integrations.mjs";
import { NOTIFY_LAYOUT, NOTIFY_PANELS } from "./panels/notifications.mjs";
import { credentialsAutomations, credentialsForge, credentialsLog, credentialsRelay } from "./panels/credentials.mjs";
import { loginGroups } from "./panels/login-groups.mjs";
import { loginsAdd, loginsAgent, loginsAll, loginsCredit, loginsCreditEnds, loginsEach, loginsFull, loginsHeadEnd, loginsNext, loginsRest, loginsRules, loginsSet, loginsShows, loginsWho } from "./panels/logins-front.mjs";
import { signInBefore, signInDone, signInHow, signInMessage, signInPaste, signInSteps, signInWhen } from "./panels/sign-in-again.mjs";
import { mcpAdd, mcpEach, mcpHeadEnd, mcpHow, mcpNeeds, mcpOwnApp, mcpRest, mcpStops, mcpThen, mcpWhich } from "./panels/mcp-front.mjs";
import { credentialsEnded, credentialsHold, credentialsKeys, credentialsLook, credentialsRest } from "./panels/credentials-front.mjs";
import { DEFAULTS_WORDS, SETTINGS_WORDS, changeSetting, defaultsDay, defaultsJob, defaultsOwn, defaultsPick, defaultsQuiet, defaultsRest, everySetting, generalSettings, notSet, pauseWindows, scopedLimits } from "./panels/settings.mjs";
import { modelSecrets, secretsView } from "../secrets-view.mjs";
import { secretsList, secretsLook, secretsProblems, secretsProfiles, secretsBundles, secretsAdd, secretsHelp, secretsRest, secretsTry, secretsWhere } from "./panels/secrets.mjs";
import { updatesAgent, updatesHosts, updatesHow, updatesJobs, updatesList, updatesProblems, updatesRecent, updatesRest, updatesWay } from "./panels/updates.mjs";
import { accessAgents, accessGrant, accessMay, accessPeople, accessRequests, accessRest, accessWho, agentLimits, devicesEndAll, devicesInvite, devicesList, devicesThis } from "./panels/devices.mjs";
import { connectionsProblems, connectionsForges, connectionsEgress, connectionsEndpoints, connectionsPrivateEndpoints, connectionsPackages } from "./panels/connections.mjs";
import { connectionsEndpointForm, connectionsFolders, connectionsForgeForm, connectionsGlobal, connectionsGlobalFile } from "./panels/connections-edit.mjs";
import { settingsFound } from "./panels/settings-search.mjs";
import { settingsAll, settingsConnected, settingsLayoutOf, settingsMore, settingsSafe, settingsTell, settingsTools, settingsWorks } from "./panels/settings-front.mjs";
import { connectedForges, connectedLogins, connectionsRest, modelKeys, ownConnections } from "./panels/connections-front.mjs";
import { COUNCIL_NOTES_FIRST_ITEMS, COUNCIL_SETTINGS_ITEMS, COUNCIL_SETTINGS_PANELS, councilNotesLead } from "./panels/council-settings.mjs";
import { triggerCouncil } from "./panels/trigger-council.mjs";
import { councilModelChoices, standingAnswersOf } from "../council-settings-view.mjs";
import { councilModelsOf } from "../council-plans.mjs";
import { councilNoStart } from "../council-words.mjs";
import { QUESTION_TODO_CUE } from "@edgehero/pi-dispatch/question-contract";
import { isTodo, todoHeld } from "@edgehero/pi-dispatch/question-todo";
import { councilCostOf } from "@edgehero/pi-dispatch/council-cost";
import { councilOn } from "@edgehero/pi-dispatch/council-settings";
import { projectSettingsHeadline, projectState } from "./panels/project-settings.mjs";
import { PROJECT_RUNS_LAYOUT, PROJECT_RUNS_PANELS } from "./panels/project-runs.mjs";
import { settingsKept, settingsLook, settingsMay, settingsRest, settingsSpend } from "./panels/project-settings-home.mjs";
import { projectAnswers, projectKinds, projectMoney, projectRepositories, projectSecrets, projectSectionHeadline, projectSectionNav, sectionLayout } from "./panels/project-sections.mjs";
import { projectHealth } from "./panels/project-health.mjs";
import { hostProbes } from "./panels/host-probes.mjs";
import { machineOf } from "./panels/machine-parts.mjs";
import { projectNetworkOf } from "../project-network.mjs";
import { projectLogin } from "./panels/project-login.mjs";
// Issue #1359: Check an event, the WorkEventCheckCalm card.
import { MAP_PANELS, mapHead } from "./panels/automation-map.mjs";
import { EVENT_CHECK_PANELS, eventCheckHead } from "./panels/event-check.mjs";
import { triggerListOf } from "../trigger-list.mjs";
import { loadWatchData, parseWatchQuery, watchBoard, watchBoardHead, watchBoardRest, watchFinding } from "./watch.mjs";
import { WATCH_LAYOUT, WATCH_PAGE_WORDS, WATCH_PANELS } from "./panels/watch-calm.mjs";
import { readFileFormEntries } from "../file-form-fields.mjs";
// Issue #1359: one dispatcher, in shadow or in steps; since #1711 Watch lists them all.
import { dispatcherMay } from "./panels/dispatcher-starts.mjs";
import { dispatcherHead, dispatcherJournal, dispatcherLearn, dispatcherLimits, dispatcherRest, dispatcherSteps, dispatcherTotals, dispatcherWorkflows, dispatchersPageKind } from "./panels/dispatchers.mjs";
import { readForkPoints } from "../run-fork.mjs";
import { folderMember } from "@edgehero/pi-dispatch/folder-tasks";
import { questionRecordOf } from "@edgehero/pi-dispatch/run-history";
import { mergeGateKeyOf, readMergeGrantFile } from "../merge-gate-view.mjs";
import { builtinClassifierRefs } from "@edgehero/pi-dispatch/model-catalog";
import { councilDoor, repliesHere, uncappedHere } from "../council-door.mjs";
import { envelopeJobCap, gitPageTime, readSettingsView, readTriggerEditor, readTriggers, readTriggersWithInstructions, secretBundlesView, triggerDetailOf, TRANSCRIPT_ID_RE } from "../read-model.mjs";
import { noChangeText, canAct, changesOffered, hostDescriptionOf, hostsUnread, registryReadInPart } from "./panels/common.mjs";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { BACKUP_ID_RE } from "@edgehero/pi-dispatch/setup-contract";
import { DEFAULT_AGENT, agentOpen } from "@edgehero/pi-dispatch/agents";
import { connectionName, machineName } from "@edgehero/pi-dispatch/setup-contract";
import { ARTIFACT_NAME_RE } from "@edgehero/pi-dispatch/artifacts-record";
import { artifactAbout, artifactAlso, artifactAsk, artifactPanel, artifactRest, artifactSide, artifactStates, artifactTitleEnd } from "./panels/artifact.mjs";
import { KEPT_SHOWS, KEPT_WORDS, keptAway, keptGrid, keptHosts, keptList, keptPins, keptRest, keptRunIds } from "./panels/kept.mjs";
import { CHAT_PANELS, chatLayoutOf } from "./panels/chat.mjs";
import { MACHINE_STATES, SHOWS } from "./panels/fleet.mjs";
import { fleetItems } from "./panels/fleet-parts.mjs";
import { activeAsks } from "./panels/paused-jobs.mjs";
import { STARTERS_LAYOUT, STARTERS_PANELS, STARTERS_WORDS } from "./panels/starters.mjs";
import { STARTER_LAYOUT, STARTER_PANELS, starterLayoutOf, starterLead, starterTitle } from "./panels/starter.mjs";
import { STARTER_KINDS } from "./panels/starter-words.mjs";
import { BACKEND_NAMES } from "@edgehero/pi-dispatch/backends";
import { isRequirableLabel } from "@edgehero/pi-dispatch/capabilities";
import { LOCK_NAME_RE } from "@edgehero/pi-dispatch/named-locks";
import { RECOVERY_CAP } from "@edgehero/pi-dispatch/recovery-queue";
import { REPLICAS_MAX } from "@edgehero/pi-dispatch/triggers";
import { recordEventType } from "@edgehero/pi-dispatch/trigger-identity";
import { FORGES } from "@edgehero/pi-dispatch/forges";
import { isModelPoolName } from "@edgehero/pi-dispatch/model-pools";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { MODEL_POOL_NAME_RE, splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { MODEL_AGENT_NAMES } from "@edgehero/pi-dispatch/model-agents";
/** A roadmap page's repository filter: a forge member as projects.json spells one. */
const ROADMAP_MEMBER_RE = /^(github|gitlab|forgejo|azure):[^#!\p{Cc}\p{Cf}]{1,250}$/u;
import { RUN_FILTER_FIELDS, parseRunFilter, localEventFilterValue } from "../run-filter.mjs";
import { html, page } from "./html.mjs";
import { PAGE_DEADLINE_MS, PageDeadlinePassed, pageDeadline } from "./page-deadline.mjs";
import { btn, icon } from "./kit.mjs";
import { HEADLINE_ID, NAV_PANEL_IDS, crumbsInner, navPanels, quietHtml, shellHtml } from "./shell.mjs";
import { askItemOf, marksOf, overviewHeadline, needsCountOf, needsForAgent, needsOf, needsReadFailed, sideOf } from "./panels/overview.mjs";
import { TIMELINE_ROWS } from "./timeline.mjs";
import { HOURS_ZOOMS } from "./hours.mjs";
import { HOURS_PANELS, hoursItems, hoursReviewed, hoursWindow } from "./panels/timeline-hours.mjs";
import { windowReaderOf } from "./timeline-window.mjs";
import { auditAbout, auditChain, auditDamage, auditDays, auditFilter, auditMessage, auditRest, auditWhole } from "./panels/audit.mjs";
import { AUDIT_PARAMS, auditQueryString, parseAuditQuery } from "./audit-view.mjs";
import { readAuditAll, readAuditMessage } from "./audit-all.mjs";
import { auditSources } from "./audit-sources.mjs";
import { recentDoings } from "./recent-doings.mjs";
import { faultId, faultOfId, openFaultsOf } from "../faults-view.mjs";
import { faultChangesOf } from "./fault-changes.mjs";
import { faultAsk, faultHead, faultItems, faultRest, faultSet, faultTasks, faultThen } from "./panels/fault.mjs";
import { SPEND_PANELS, SPEND_LAYOUTS, spendTabs, spendTabsRow } from "./panels/spend.mjs";
import { TRIGGER_STEPS_PLACES, skillOpened, skillsList, skillsRest, skillsToFix } from "./panels/skills.mjs";
import { COUNCIL_ID_RE, councilIdOfRow, councilsForAgent } from "../council-view.mjs";
import { councilOut, councilSaid, councilWhy, councilRead, councilRest, councilCrumb, councilHeadline, councilList, councilTitle } from "./panels/council.mjs";
import { projectOfItem } from "./project-keep.mjs";
import { projectSkillsView, skillMembersOf, skillsForAgent, triggerMembers } from "../skills-view.mjs";
import { SKILL_NAME_RE } from "@edgehero/pi-dispatch/flow-gate";
import { roadmapAskOf, roadmapRequestId } from "@edgehero/pi-dispatch/roadmap-request";
import { automationPageTabs, automationTabs, fleetSectionTabs, projectTabs, projectsSectionTabs, machineTabs } from "./panels/section-tabs.mjs";
import { PROJECTS_WORDS, projectNew, projectsHeadEnd, projectsList, projectsMerged, projectsRest, projectsSoon } from "./panels/projects.mjs";
import { PROJECT_VIEWS_LAYOUT, PROJECT_VIEWS_PANELS, projectViewsCrumb, projectViewsEnd, projectViewsHeadline, projectViewsTitle } from "./panels/project-views.mjs";
import { viewFormOf } from "./project-view-form.mjs";
import { PROJECT_MAIN_LAYOUT, PROJECT_MAIN_PANELS, mainPageRead, mainReads, projectMainHeadline, projectMainTitle } from "./panels/project-main.mjs";
import { PROJECT_PROGRESS_LAYOUT, PROJECT_PROGRESS_PANELS, projectProgressTitle } from "./panels/project-progress.mjs";
import { PROJECT_KNOWLEDGE_LAYOUT, PROJECT_KNOWLEDGE_PANELS, projectKnowledgeTitle } from "./panels/project-knowledge.mjs";
import { PROJECT_HOME_LAYOUT, PROJECT_HOME_PANELS, projectHomeKnown, projectHomeTitle } from "./panels/project-overview.mjs";
import { PROJECT_VIEW_DEFAULT_ID, isProjectViewId } from "@edgehero/pi-dispatch/project-view";
import { GRANT_FORGES } from "@edgehero/pi-dispatch/merge-grant";
import { SET_GATE_REASONS, setsOnBoard } from "../work-set-view.mjs";
import { PROJECT_TAB_PAGES, loadHomeHealth, loadMainChecks, loadProjectHome, loadProjectKnowledge, loadProjectProgress, loadProjectTabs, loadProjectViewsPage, loadProjectsList, loadWorkSets, wordsLoad } from "./project-pages-load.mjs";
import { TIMELINE_WORDS, timelineChart, timelineGoals, timelineRequestIds, timelineRest, timelineYou } from "./panels/projects-timeline.mjs";
import { ROADMAP_LAYOUT, ROADMAP_PANELS, roadmapLayoutOf } from "./panels/roadmap-goals.mjs";
import { roadmapHeadEnd, roadmapHeadline, roadmapTitle } from "./panels/roadmap-tab.mjs";
import { roadmapTip } from "./roadmap-tip.mjs";
import { roadmapItemChain, roadmapItemCost, roadmapItemRefs, roadmapItemCrumb, roadmapItemHeadEnd, roadmapItemHeadline, roadmapItemParts, roadmapItemRest, roadmapItemTitle, roadmapItemWay, roadmapItemWhere } from "./panels/roadmap-item.mjs";
import { roadmapUpdateAsks, roadmapUpdateChanges, roadmapUpdateChecks, roadmapUpdateCrumb, roadmapUpdateHeadEnd, roadmapUpdateHeadline, roadmapUpdateRead, roadmapUpdateRefs, roadmapUpdateRest, roadmapUpdateTitle } from "./panels/roadmap-update.mjs";
import { LISTS_WORDS, listsBoard, listsChanged, listsHead, listsRest, listsWho, loadListTitles } from "./panels/lists.mjs";
import { isListId } from "@edgehero/pi-dispatch/roadmap-lists";
import { ROADMAP_REF_RE } from "@edgehero/pi-dispatch/roadmap-plan";
import { ROADMAP_ITEM_LOG_ROWS, ROADMAP_LOG_ROWS, decidedReach } from "../roadmap-view.mjs";
import { driveStartsOf, nowOf } from "../goal-view.mjs";
import { lanesOf as goalLanesMap } from "./panels/goal.mjs";
import { AUTOMATION_FILTERS, automationsTitleEnd } from "./panels/automation.mjs";
import { AUTOMATIONS_LAYOUT, AUTOMATIONS_PANELS, automationsLayout } from "./panels/automations-calm.mjs";
import { fleetTabs } from "./panels/residents.mjs";
import { residentChange, residentEditForm } from "./panels/resident-edit.mjs";
import { ALWAYS_ON_KINDS, ALWAYS_ON_LAYOUT, ALWAYS_ON_PANELS } from "./panels/always-on.mjs";
import { ALWAYS_ON_NEW_LAYOUT, ALWAYS_ON_NEW_PANELS, ALWAYS_ON_NEW_WORDS, alwaysOnNewLayoutOf } from "./panels/always-on-new.mjs";
import { RESIDENT_PAGES, residentAuditCard, residentDelete, residentEntry, residentFeed, residentHeadEnd, residentPageHow, residentReads, residentSegmentsCard, residentThread, residentTrail, residentViews } from "./panels/resident-page.mjs";
import { historyLog, historyLogs, historyRest, historyStarts, historyWeek, messagesNot, messagesOthers, messagesRead, messagesRest, messagesTalk, residentAnsweredCard, residentAsk, residentFlow, residentGetsLines, residentGetsWhole, residentHeadline, residentKeptPages, residentMessagesNewest, residentPageCalm, residentPageWhole, residentRest, residentRole, residentWeekCard } from "./panels/resident-calm.mjs";
import { RESIDENTS_COMMAND_MS, RESIDENT_PAGE_ROWS, readResidentLocal, residentNameRefusal, residentPageQuestionsView, residentPageView, residentThreadCounts, residentThreadView } from "../residents-view.mjs";
import { errorPage, forbiddenContent, peopleOnlyContent } from "./error-pages.mjs";
import {
  auditLog,
  fleetAll, fleetFilter, fleetHeadline, fleetLine, fleetMachines, fleetRest, fleetShow, fleetState,
  jobsActive, jobsQueues, jobsHeld, jobsFailed, jobsPause, jobsSchedules, jobsHead, jobsState, jobsRunning, jobsHeldFirst, jobsBad, jobsLines, jobsNext, fleetHead,
  hostAway, hostBack, hostDisk, hostDiskAlone, hostDiskShort, hostDiskWhen, hostDoctor, hostHead, hostJobs, hostJobsList, hostKept, hostLabels, hostLook, hostRest, hostRoom, hostRoomShort, hostTakers, hostVenues, hostWeek, hostWeekShort, noRow,
  HOST_ADD_PANELS, addHeadEnd, retireBound, retireGone, retireIt, retireRename, retireRenameIt, retireSettle, retireState, retireSteps,
  upgradeBack, upgradeBacks, upgradeBars, upgradeBegan, upgradeHeadEnd, upgradeLeft, upgradeOrder, upgradeStands, upgradeStart, upgradeTitle, upgradeUntil, upgradeYours,
  settingsAsked, settingsConsole, settingsHolds, settingsIdentity, settingsImage, settingsImages, settingsIs, settingsKeeps, settingsProxy, settingsRequests, settingsRoom, settingsRuns, settingsServices, settingsStays, settingsTakes, settingsTerminal, settingsValkey, settingsVenues,
  venuesAgents, venuesList, venuesCompare, venuesOne, venuesServes, venuesFloors, venuesGateway, venuesShort, venuesAsks, venuesGate,
  locksList, locksLine, locksHeld, locksHow, locksStates, locksAsks, locksWho, locksWorks,
  networkRefused, networkSuggest, networkLists, networkEdit, networkReach, networkInbound, networkStates, networkShort, networkSum, networkListsShort, networkIn, networkAny, LIST_KEY_RE, runRefusedHosts,
  INSIGHTS_DEFAULT_RANGE,
  BREAKDOWN_WAYS,
  INSIGHTS_RANGES,
  WHATIF_FLOW_RE,
  systemAll, systemHead, systemHeadline, systemHealth, systemLimits, systemLine, systemLook, systemMachines, systemNext, systemNow, systemQueues, systemRest,
  parkedCheckRows,
  parkedChoiceIds,
  parkedApprovalIds,
  parkedResidentIds,
  chatSaidByState, requestLeads, runActs, runAttempt, runCouldRead, runJourney, runLiveFacts, runLiveProgress, runLiveTitle, runRefused, runState,
  runDid, runEnded, runEndedCrumbs, runEndedOutcome, runEndedTitle,
  runHeadline, runTranscriptState, runActionsPanel, runRecovery, runViewer,
  runChat,
  runQuestion,
  runArtifacts,
  runMergeGate,
  runWork,
  runInbox,
  runWorkspace,
  runsAsks,
  runsAll,
  runsDay,
  runsDelivered,
  runsFind,
  runsItems,
  runsRest,
  runsList,
  runsTable,
  RUN_ID_RE,
  refusedBeforeStart,
} from "./panels.mjs";
import { chatFactsOf, parkedAnswerCheckOf, rerunCheckOf, sandboxCheckOf, todoCheckOf } from "./run-api.mjs";
import { TODO_DO } from "./todo-part.mjs";
import { parseRunPath, RUN_PATH_PREFIX, runPathLink } from "./run-path.mjs";
import { runTranscriptSection } from "./transcript.mjs";
import { WHATIF_MODEL_RE } from "./whatif.mjs";
import { OUTCOME_KEYS, SPEND_TITLE, recordReason, shortRef } from "../words.mjs";
import { LOCKS_READ_MS, REFUSED_READ_MS, REQUEST_TEXTS_MAX, RUN_MIRROR_READ_MS, RUN_RECORD_UNREAD, runPlaces, TRIGGER_SKEW_READ_MS } from "../read-model.mjs";
import { fromNewerRelease } from "../newer-release.mjs";
import { agentReadProjection } from "../agent-read.mjs";
import { runNoLimit, runAnswerDraft, runReview } from "./panels/run.mjs";
import { outcomeShort, runLimits, runLoadedPart, runMoney, runRelated, runTerminal } from "./panels/run-ended.mjs";
import { runAsked, runAsksNow, runDidShort, runFound, runLiveRest, runLook, runMade, runNow, runOut, runRest, runTook, runUse } from "./panels/run-calm.mjs";
import { changedAutomation } from "../automation-changed.mjs";
import { AWAY_LINES, failedSince, LOOK_PAGES, lastHereIn } from "../last-here.mjs";
import { HOME_RUNS_ZOOMS, homeFlow, homeGoals, calledTo, homeGreeting, homeHeadline, homePins, homeRuns, homeSuggest, homeWeek, homeYou } from "./panels/home.mjs";
import { SEARCH_MAX, SEARCH_PATH, allCards, searchWords, taskMatcher } from "./search.mjs";
import { itemParts } from "./panels/tasks.mjs";
import { boardGoals, calmBoard, calmTools, needOfOpen, taskBeside, taskViews } from "./panels/tasks-calm.mjs";
import { homeLine, newTaskNext, newTaskPage, newTaskTabs } from "./panels/new-task.mjs";
import { planDraftPanel } from "./panels/plan-draft.mjs";
import { withStepsAsked } from "../steps-draft-view.mjs";
import { taskDraftPanel } from "./panels/task-draft.mjs";
import { draftOnFolder } from "../task-draft-view.mjs";
import { NEEDS_WORDS_OF_PAGE, nextAskReads, needsPanel, needsReads, needsRest } from "./panels/needs.mjs";
import { requestOfRun } from "./panels/request.mjs";
import { runPauseOf } from "./pause-part.mjs";
import { PAUSES_READ_MAX, readPausedSandboxes } from "./paused-sandboxes.mjs";
import { recoveredFrom } from "./panels/run-parts.mjs";
import { steeredCount, waitsOnRecord } from "./panels/run-actions.mjs";
import { RULES_LAYOUT, RULES_PANELS, RULES_WORDS } from "./panels/rules.mjs";
import { ANSWER_ID_RE } from "@edgehero/pi-dispatch/answerer";
import { folderChange } from "./panels/folder-task.mjs";
import { parseLocalItem } from "@edgehero/pi-dispatch/local-item";
import { taskAsk, taskHeadEnd, taskHeadline, taskRest, taskSet, taskStates, taskThen, taskTitle, taskWay, taskWhen } from "./panels/task.mjs";
import { taskCame } from "./panels/task-pictures.mjs";
import { taskGiven } from "./panels/given.mjs";
import { TASK_VIEWS, TASK_WHO, boardAsks, boardRequestIds, cardOf, cardQuestions, cardsToRead, requestsOf } from "./task-board.mjs";
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { WORK_ITEM_RE } from "@edgehero/pi-dispatch/work-record";
import { mirrorStateOf } from "../mirror-words.mjs";
import { BECAUSE_RUN_PAGES, defaultsAddressOf, PAGE_PATHS, PROJECT_SECTIONS, PROJECT_SETTINGS_PAGES, TIMELINE_QUERY_KEYS, hrefOf, matchPagePath, newAddressOf, OLD_ADDRESSES, projectViewsAddressOf, residentMessagesAddressOf, timelineAddressOf } from "./addresses.mjs";
import { NEED_GROUPS, needsYouImageRuns, needsYouRequestIds, recordAnswered } from "./needs-you.mjs";

/**
 * The screens. `path` is the route, `auth` the least role that may open it, `live` whether the page opens the event
 * stream (a screen whose data changes while it is open), `title` the heading, `nav` the navigation label (none for
 * the run detail, which is reached from a run). Insights is not live: its assembly is the expensive read (cached 30 s
 * by the caller), and the range picker is its refresh; its what-if form is a GET of the same page. Configuration and
 * the audit log change by a person's hand. `icon` is the sprite icon (`pulse-icons.mjs`) its navigation pill carries
 * (issue #737); the run detail's is Runs', the screen it counts as.
 * The run detail is live since issue #644: a running job's progress panel moves, and a run that ends gets its record's
 * panels without a reload; since issue #646 its inbox panel moves too, a message's state from queued to delivered. Its
 * data is read at most once per `LIVE_DEFAULTS.pageMinMs.run` (live.mjs), since a run's load also reads its record and
 * searches for its children.
 */
export const PAGES = Object.freeze({
  setup: Object.freeze({ path: PAGE_PATHS["setup"], auth: "viewer", live: true, title: "Set up pi-dispatch", crumb: "Set up", nav: null, icon: "home", section: "home" }),
  // Issue #1762: the talk after it, a question at a time.
  "setup-talk": Object.freeze({ path: PAGE_PATHS["setup-talk"], auth: "viewer", live: true, title: "Set up pi-dispatch", crumb: "Set up", nav: null, icon: "home", section: "home" }),
  models: Object.freeze({ path: PAGE_PATHS["models"], auth: "viewer", live: false, title: "Models", nav: null, icon: "spend", section: "spend" }),
  "models-edit": Object.freeze({ path: PAGE_PATHS["models-edit"], auth: "viewer", live: false, title: "Change models", nav: null, icon: "spend", section: "spend" }),
  "models-all": Object.freeze({ path: PAGE_PATHS["models-all"], auth: "viewer", live: false, title: "Models in full", nav: null, icon: "spend", section: "spend" }),
  "model-pool": Object.freeze({ path: PAGE_PATHS["model-pool"], auth: "viewer", live: false, title: "A model pool", nav: null, icon: "spend", section: "spend" }),
  overview: Object.freeze({ path: PAGE_PATHS["overview"], auth: "viewer", live: true, title: "Home", nav: "Home", icon: "home", section: "home" }),
  // Issue #1356: the machinery the overview drew, held as it was until #1360 builds the WorkSystemCalm card.
  system: Object.freeze({ path: PAGE_PATHS["system"], auth: "viewer", live: true, title: "System", nav: "System", icon: "fleet", section: "system" }),
  // Issue #1356: the overview's run timeline, a page of its own (since #1721 the WorkRunTimelineCalm card), in Home's section.
  timeline: Object.freeze({ path: PAGE_PATHS["timeline"], auth: "viewer", live: true, title: "Timeline", nav: null, icon: "runs", section: "home" }),
  runs: Object.freeze({ path: PAGE_PATHS["runs"], auth: "viewer", live: true, title: "Runs", nav: "Runs", icon: "runs", section: "runs" }),
  sandboxes: Object.freeze({ path: PAGE_PATHS["sandboxes"], auth: "operator", live: true, title: "Sandboxes", nav: null, icon: "box", section: "runs" }),
  outcomes: Object.freeze({ path: PAGE_PATHS["outcomes"], auth: "viewer", live: false, title: "Outcomes", nav: null, icon: "done", section: "runs" }),
  "zero-touch": Object.freeze({ path: PAGE_PATHS["zero-touch"], auth: "viewer", live: false, title: "Zero touch", nav: null, icon: "flag", section: "runs" }),
  run: Object.freeze({ path: PAGE_PATHS["run"], auth: "viewer", live: true, title: "Run", nav: null, icon: "runs", section: "runs" }),
  // Issue #1271: every kept file, newest first, whichever host keeps it (the WorkKeptPagesCalm card). Not live: each load asks every host.
  "kept-pages": Object.freeze({ path: PAGE_PATHS["kept-pages"], auth: "viewer", live: false, title: "Kept pages", nav: null, icon: "layers", section: "runs" }),
  // Issue #1192: one kept file inside the console, a run's or a resident's, in the frame `/api/artifact/frame` fills.
  artifact: Object.freeze({ path: PAGE_PATHS["artifact"], auth: "viewer", live: false, title: "Kept file", nav: null, icon: "runs", section: "runs" }),
  // Issue #1357: Tasks, every task by where it stands (the WorkTasksCalm card). `crumb` names the section's first page, which
  // has a name of its own beside the section's.
  tasks: Object.freeze({ path: PAGE_PATHS["tasks"], auth: "viewer", live: true, title: "Tasks", nav: "Tasks", icon: "issue", section: "tasks", crumb: "Board" }),
  // Issue #1357: one task's own page, the WorkTaskCalm card; its title is the task's, an operator's, else its reference.
  task: Object.freeze({ path: PAGE_PATHS["task"], auth: "viewer", live: true, title: "Task", nav: null, icon: "issue", section: "tasks" }),
  // Issue #1358: New task, the WorkNewTaskCalm card: an operator's.
  "task-new": Object.freeze({ path: PAGE_PATHS["task-new"], auth: "operator", live: true, title: "New task", nav: null, icon: "plus", section: "tasks" }),
  parked: Object.freeze({ path: PAGE_PATHS["parked"], auth: "viewer", live: true, title: "Needs you", nav: null, icon: "parked", section: "tasks", crumb: "Needs you" }),
  // Issue #1580: one fault behind several stopped runs, the WorkFaultCalm card; its title is the fault's.
  fault: Object.freeze({ path: PAGE_PATHS["fault"], auth: "viewer", live: true, title: "One fault, one request", nav: null, icon: "parked", section: "tasks" }),
  "answer-rules": Object.freeze({ path: PAGE_PATHS["answer-rules"], auth: "operator", live: false, title: "Answer rules", nav: null, icon: "parked", section: "tasks" }),
  insights: Object.freeze({ path: PAGE_PATHS["insights"], auth: "viewer", live: false, title: SPEND_TITLE, nav: SPEND_TITLE, icon: "spend", section: "spend" }),
  "insights-budget-split": Object.freeze({ path: PAGE_PATHS["insights-budget-split"], auth: "viewer", live: false, title: "Budget split", nav: null, icon: "spend", section: "spend" }),
  "insights-capacity": Object.freeze({ path: PAGE_PATHS["insights-capacity"], auth: "viewer", live: false, title: "Capacity", nav: null, icon: "spend", section: "spend" }),
  "insights-breakdown": Object.freeze({ path: PAGE_PATHS["insights-breakdown"], auth: "viewer", live: false, title: "Breakdown", nav: null, icon: "spend", section: "spend" }),
  fleet: Object.freeze({ path: PAGE_PATHS["fleet"], auth: "viewer", live: true, title: "Fleet", nav: "Fleet", icon: "fleet", section: "fleet" }),
  host: Object.freeze({ path: PAGE_PATHS["host"], auth: "viewer", live: true, title: "Machine", nav: null, icon: "fleet", section: "fleet" }),
  // Issue #1715: its disk, the WorkDiskCalm card. Every reader of the machine reads it, and an operator changes when it cleans up.
  "host-disk": Object.freeze({ path: PAGE_PATHS["host-disk"], auth: "viewer", live: true, title: "Disk", nav: null, icon: "fleet", section: "fleet" }),
  // Issue #1361: its settings, each a request to its worker: an operator's, and nothing swaps under a form.
  "host-settings": Object.freeze({ path: PAGE_PATHS["host-settings"], auth: "operator", live: false, title: "Machine settings", nav: null, icon: "fleet", section: "fleet" }),
  // Issue #1361: retire or rename a machine, add one, and upgrade them all in order: an operator's, each live, since each waits for a machine.
  "host-retire": Object.freeze({ path: PAGE_PATHS["host-retire"], auth: "operator", live: true, title: "Rename or retire", nav: null, icon: "fleet", section: "fleet" }),
  "host-add": Object.freeze({ path: PAGE_PATHS["host-add"], auth: "operator", live: true, title: "Add a machine", nav: null, icon: "fleet", section: "fleet" }),
  upgrade: Object.freeze({ path: PAGE_PATHS.upgrade, auth: "operator", live: true, title: "Upgrade", nav: null, icon: "fleet", section: "fleet" }),
  // Issue #1361: Fleet's views, each under Fleet's own head: its jobs, its locks (issue #1394) and its venues.
  jobs: Object.freeze({ path: PAGE_PATHS["jobs"], auth: "viewer", live: true, title: "Jobs", nav: null, icon: "fleet", section: "fleet" }),
  // Issue #1416: what the egress proxies refused, and the lists that decide it.
  network: Object.freeze({ path: PAGE_PATHS["network"], auth: "viewer", live: false, title: "Network", nav: null, icon: "fleet", section: "fleet" }),
  locks: Object.freeze({ path: PAGE_PATHS["locks"], auth: "viewer", live: false, title: "Locks", nav: null, icon: "fleet", section: "fleet" }),
  venues: Object.freeze({ path: PAGE_PATHS["venues"], auth: "viewer", live: false, title: "Venues", nav: null, icon: "fleet", section: "fleet" }),
  // Issue #1136: residents, a tab of Fleet, and one resident's page.
  // Issue #1359: the section's Always on tab, as the WorkAutomations and WorkResidentEditCalm cards name it.
  residents: Object.freeze({ path: PAGE_PATHS["residents"], auth: "viewer", live: true, title: "Always on", nav: null, icon: "fleet", section: "automation" }),
  // Issue #1359: adding an always-on automation from nothing (the WorkResidentEditCalm card), a person's.
  "resident-new": Object.freeze({ path: PAGE_PATHS["resident-new"], auth: "operator", live: false, title: "New always-on automation", nav: null, icon: "plus", section: "automation" }),
  resident: Object.freeze({ path: PAGE_PATHS["resident"], auth: "viewer", live: true, title: "Resident", nav: null, icon: "fleet", section: "automation" }),
  // Issue #1359: an always-on automation's other tabs: Messages and History live as its Overview
  // is, and Edit, its entry's form, an operator's and drawn once.
  "resident-messages": Object.freeze({ path: PAGE_PATHS["resident-messages"], auth: "viewer", live: true, title: "Messages", nav: null, icon: "fleet", section: "automation" }),
  "resident-history": Object.freeze({ path: PAGE_PATHS["resident-history"], auth: "viewer", live: true, title: "History", nav: null, icon: "fleet", section: "automation" }),
  "resident-edit": Object.freeze({ path: PAGE_PATHS["resident-edit"], auth: "operator", live: false, title: "Edit", nav: null, icon: "fleet", section: "automation" }),
  // Issue #1359: one automation's page (the WorkAutomation card), its Overview and its four other tabs, each at its row.
  trigger: Object.freeze({ path: PAGE_PATHS["trigger"], auth: "viewer", live: false, title: "Automation", nav: null, icon: "bolt", section: "automation" }),
  "trigger-tasks": Object.freeze({ path: PAGE_PATHS["trigger-tasks"], auth: "viewer", live: false, title: "Automation", nav: null, icon: "bolt", section: "automation" }),
  "trigger-edit": Object.freeze({ path: PAGE_PATHS["trigger-edit"], auth: "viewer", live: false, title: "Automation", nav: null, icon: "bolt", section: "automation" }),
  "trigger-merging": Object.freeze({ path: PAGE_PATHS["trigger-merging"], auth: "viewer", live: false, title: "Automation", nav: null, icon: "bolt", section: "automation" }),
  "trigger-history": Object.freeze({ path: PAGE_PATHS["trigger-history"], auth: "viewer", live: false, title: "Automation", nav: null, icon: "bolt", section: "automation" }),
  "trigger-check": Object.freeze({ path: PAGE_PATHS["trigger-check"], auth: "viewer", live: false, title: "Check an event", nav: null, icon: "bolt", section: "automation" }),
  // Issue #1359: Automations > Map, which starts which skill (the WorkFlowsMapCalm card), Spend's Flows map until then. Read-only.
  "automation-map": Object.freeze({ path: PAGE_PATHS["automation-map"], auth: "viewer", live: false, title: "Map", nav: null, icon: "bolt", section: "automation" }),
  "trigger-add": Object.freeze({ path: PAGE_PATHS["trigger-add"], auth: "operator", live: false, title: "New automation", nav: null, icon: "plus", section: "automation" }),
  config: Object.freeze({ path: PAGE_PATHS["config"], auth: "viewer", live: false, title: "Settings", nav: "Settings", icon: "config", section: "settings" }),
  secrets: Object.freeze({ path: PAGE_PATHS["secrets"], auth: "viewer", live: false, title: "Secrets", nav: null, icon: "config", section: "settings" }),
  connections: Object.freeze({ path: PAGE_PATHS["connections"], auth: "viewer", live: false, title: "Connections", nav: null, icon: "config", section: "settings" }),
  "connections-subscriptions": Object.freeze({ path: PAGE_PATHS["connections-subscriptions"], auth: "viewer", live: false, title: "Subscriptions", nav: null, icon: "config", section: "settings" }),
  "connections-sign-in": Object.freeze({ path: PAGE_PATHS["connections-sign-in"], auth: "viewer", live: false, title: "Signing in again", nav: null, icon: "config", section: "settings" }),
  "connections-mcp": Object.freeze({ path: PAGE_PATHS["connections-mcp"], auth: "viewer", live: false, title: "MCP servers", nav: null, icon: "config", section: "settings" }),
  updates: Object.freeze({ path: PAGE_PATHS["updates"], auth: "viewer", live: false, title: "Updates", nav: null, icon: "config", section: "settings" }),
  // Issue #1362: Settings' other sections of the WorkSettingsCalm card.
  "settings-notifications": Object.freeze({ path: PAGE_PATHS["settings-notifications"], auth: "viewer", live: false, title: "Notifications", nav: null, icon: "config", section: "settings" }),
  "settings-integrations": Object.freeze({ path: PAGE_PATHS["settings-integrations"], auth: "viewer", live: false, title: "Integrations", nav: null, icon: "config", section: "settings" }),
  "settings-credentials": Object.freeze({ path: PAGE_PATHS["settings-credentials"], auth: "viewer", live: false, title: "What jobs hold", nav: null, icon: "config", section: "settings" }),
  "settings-backup": Object.freeze({ path: PAGE_PATHS["settings-backup"], auth: "viewer", live: false, title: "Backup", nav: null, icon: "config", section: "settings" }),
  // Issue #1722: what every job gets, when nothing starts, and who has a limit of its own (the WorkDefaultsCalm card).
  "settings-defaults": Object.freeze({ path: PAGE_PATHS["settings-defaults"], auth: "viewer", live: false, title: "Defaults for every job", nav: null, icon: "config", section: "settings" }),
  devices: Object.freeze({ path: PAGE_PATHS["devices"], auth: "viewer", live: false, title: "Access", nav: null, icon: "config", section: "settings" }),
  project: Object.freeze({ path: PAGE_PATHS["project"], auth: "viewer", live: false, title: "Project", nav: null, icon: "config", section: "projects" }),
  // Issue #1709: each group of a project's settings, a page of its own behind the one above.
  "project-council": Object.freeze({ path: PAGE_PATHS["project-council"], auth: "viewer", live: false, title: "Council", nav: null, icon: "config", section: "projects" }),
  "project-answers": Object.freeze({ path: PAGE_PATHS["project-answers"], auth: "viewer", live: false, title: "Answers", nav: null, icon: "config", section: "projects" }),
  "project-health": Object.freeze({ path: PAGE_PATHS["project-health"], auth: "viewer", live: false, title: "Health targets", nav: null, icon: "config", section: "projects" }),
  "project-money": Object.freeze({ path: PAGE_PATHS["project-money"], auth: "viewer", live: false, title: "Money and size", nav: null, icon: "config", section: "projects" }),
  "project-kinds": Object.freeze({ path: PAGE_PATHS["project-kinds"], auth: "viewer", live: false, title: "Kinds of work", nav: null, icon: "config", section: "projects" }),
  "project-secrets": Object.freeze({ path: PAGE_PATHS["project-secrets"], auth: "viewer", live: false, title: "Secrets and network", nav: null, icon: "config", section: "projects" }),
  "project-repositories": Object.freeze({ path: PAGE_PATHS["project-repositories"], auth: "viewer", live: false, title: "Repositories", nav: null, icon: "config", section: "projects" }),
  watch: Object.freeze({ path: PAGE_PATHS["watch"], auth: "viewer", live: false, title: "Watch", nav: null, icon: "bolt", section: "automation" }),
  "watch-board": Object.freeze({ path: PAGE_PATHS["watch-board"], auth: "viewer", live: false, title: "Watch board", nav: null, icon: "bolt", section: "automation" }),
  // Issue #1359: every dispatcher, or with `id` one of them (Learning, the WorkWatchCalm card), as since #1097 with `id`.
  dispatchers: Object.freeze({ path: PAGE_PATHS["dispatchers"], auth: "viewer", live: false, title: "Dispatcher", nav: null, icon: "flows", section: "automation" }),
  audit: Object.freeze({ path: PAGE_PATHS["audit"], auth: "operator", live: false, title: "Audit log", nav: null, icon: "audit", section: "settings" }),
  // Issue #1364: the Assistant. An operator talks to it; a viewer reads its rules alone (`panels/chat.mjs`), and an agent is refused
  // the page. The answer streams from its own route, so the page is drawn once.
  chat: Object.freeze({ path: PAGE_PATHS["chat"], auth: "viewer", live: false, title: "Ask pi", nav: null, icon: "comment", section: null }),
  // Issue #1193: the starters, and one starter's README, parts, files and apply form.
  starters: Object.freeze({ path: PAGE_PATHS["starters"], auth: "viewer", live: false, title: "Starters", nav: null, icon: "flows", section: "automation" }),
  starter: Object.freeze({ path: PAGE_PATHS["starter"], auth: "viewer", live: false, title: "Starter", nav: null, icon: "flows", section: "automation" }),
  // Issue #1674: every goal over time and as a map (the WorkGoals card), and one goal (the WorkGoalPage card).
  goals: Object.freeze({ path: PAGE_PATHS["goals"], auth: "viewer", live: false, title: "Goals", nav: "Goals", icon: "flag", section: "goals" }),
  goal: Object.freeze({ path: PAGE_PATHS["goal"], auth: "viewer", live: false, title: "Goal", nav: null, icon: "flag", section: "goals" }),
  // Issue #1259: the Projects section: every project, and one project's Overview and its runs (its settings are `project`).
  projects: Object.freeze({ path: PAGE_PATHS["projects"], auth: "viewer", live: true, title: "Projects", nav: "Projects", icon: "folder", section: "projects" }),
  // Issue #1708: a project is made on a page of its own, which stands under Projects.
  "project-new": Object.freeze({ path: PAGE_PATHS["project-new"], auth: "operator", live: false, title: "New project", nav: null, icon: "plus", section: "projects" }),
  "projects-timeline": Object.freeze({ path: PAGE_PATHS["projects-timeline"], auth: "viewer", live: false, title: "Timeline", nav: null, icon: "folder", section: "projects" }),
  // Central lists: every list across projects, and one drawn whole (its lanes, what changed), `?id=` naming which.
  "projects-lists": Object.freeze({ path: PAGE_PATHS["projects-lists"], auth: "viewer", live: false, title: "Lists", nav: null, icon: "folder", section: "projects" }),
  "project-home": Object.freeze({ path: PAGE_PATHS["project-home"], auth: "viewer", live: true, title: "Project", nav: null, icon: "folder", section: "projects" }),
  "project-runs": Object.freeze({ path: PAGE_PATHS["project-runs"], auth: "viewer", live: false, title: "Project runs", nav: null, icon: "folder", section: "projects" }),
  // Issue #1254: a project's roadmap, its lanes, what waits for a person, its goals and settings.
  "project-roadmap": Object.freeze({ path: PAGE_PATHS["project-roadmap"], auth: "viewer", live: false, title: "Roadmap", nav: null, icon: "folder", section: "projects" }),
  // Issue #1363: the newest update of a project's roadmap (the WorkRoadmapRunCalm card), which the tab's Last update opens. Before
  // the item's page: the server tries the pages' routes in this order, and its fixed `/update` must win over the item's `/:item`.
  "project-roadmap-update": Object.freeze({ path: PAGE_PATHS["project-roadmap-update"], auth: "viewer", live: false, title: "Roadmap update", nav: null, icon: "folder", section: "projects" }),
  // Issue #1363: one item of a project's roadmap (the WorkRoadmapItemCalm card), under its Roadmap tab.
  "project-roadmap-item": Object.freeze({ path: PAGE_PATHS["project-roadmap-item"], auth: "viewer", live: false, title: "Roadmap item", nav: null, icon: "folder", section: "projects" }),
  // Issue #1355: a project's skills and the steps each declares (the WorkSkillsCalm card), live: a read it asked for comes in.
  "project-skills": Object.freeze({ path: PAGE_PATHS["project-skills"], auth: "viewer", live: true, title: "Skills", nav: null, icon: "skill", section: "projects" }),
  // Issue #1317: what a project knows (the WorkKnowledgeCalm card); not live, since it holds a form a person types in.
  "project-views": Object.freeze({ path: PAGE_PATHS["project-views"], auth: "viewer", live: true, title: "Views", nav: null, icon: "eye", section: "projects" }),
  "project-knowledge": Object.freeze({ path: PAGE_PATHS["project-knowledge"], auth: "viewer", live: false, title: "Knowledge", nav: null, icon: "info", section: "projects" }),
  "project-main": Object.freeze({ path: PAGE_PATHS["project-main"], auth: "viewer", live: true, title: "main", nav: null, icon: "pr", section: "projects" }),
  "project-progress": Object.freeze({ path: PAGE_PATHS["project-progress"], auth: "viewer", live: false, title: "Progress", nav: null, icon: "layers", section: "projects" }),
  // Issue #1240: one council of a project with `?run=`, its latest without (the WorkCouncilCalm card); live, since it votes meanwhile.
  council: Object.freeze({ path: PAGE_PATHS["council"], auth: "viewer", live: true, title: "Council", nav: null, icon: "fleet", section: "projects" }),
  // Issue #1259: the Automation section's All: everything that starts work on its own, in one list.
  automation: Object.freeze({ path: PAGE_PATHS["automation"], auth: "viewer", live: false, title: "Automations", nav: "Automation", icon: "bolt", section: "automation" }),
});

// Issue #1259: every page takes its path from the address table, and the table names no page the console lacks.
for (const name of Object.keys(PAGE_PATHS)) if (!Object.hasOwn(PAGES, name)) throw new Error(`pages: the address table names ${name}, which is no page`);
for (const [name, spec] of Object.entries(PAGES)) if (spec.path !== PAGE_PATHS[name]) throw new Error(`pages: ${name}'s path is not the address table's`);

/** Issue #1359: the pages of one automation, its Overview first: each reads its row, and draws its head and its tab row. */
export const TRIGGER_PAGES = Object.freeze(["trigger", "trigger-tasks", "trigger-edit", "trigger-merging", "trigger-history"]);

/**
 * Issue #1259: whether a project's runs name a project the projects file, read whole, does not hold: its Runs tab is then
 * the same 404 as its Overview. A file that could not be read says nothing, so the tab draws what the history holds.
 */
function projectAbsent(snapshot, id) {
  const v = snapshot?.projects;
  if (!v || v.unreadable || v.invalid || !Array.isArray(v.projects)) return false;
  return !v.projects.some((p) => p?.id === id);
}

/**
 * Issue #1259: the views a page draws under its head (a tab row until #1356), from its section (`sections.mjs`): Runs'
 * on the runs pages, Spend's (with Models) on Spend's views and Models, Settings' on its pages, Automation's on the
 * pages that have no row of their own panel (Triggers and the residents' pages keep theirs, `p-tr-tabs`, `p-rs-tabs`,
 * `p-rd-tabs`), and a project's on its three pages. Settings itself draws its section pills and links instead (the
 * WorkSettingsCalm card). Tasks' on the board and on Needs you (issue #1357), the
 * board's with its views and filters under it, as the WorkTasksCalm card draws them: all of it links, so drawn once.
 */
/** Issue #1361: the pages of one machine, each at the name its query gives. */
const MACHINE_PAGES = Object.freeze(["host", "host-disk", "host-settings", "host-retire"]);
function tabRowOf(name, view) {
  if (name === "tasks" || name === "parked") return calmTools(view);
  if (name === "task-new") return newTaskTabs(view);
  if (name === "fault") return taskViews(view);
  if (["runs", "outcomes", "zero-touch", "kept-pages", "sandboxes"].includes(name)) return zeroTouchTabs(view);
  if (name.startsWith("insights")) return spendTabs(view);
  if (name === "models" || name === "models-edit" || name === "models-all") return spendTabsRow(view);
  // Issue #1715: renaming or retiring one is a page under it, as the disk's is, and has no views of its own.
  if (MACHINE_PAGES.includes(name) && name !== "host-retire") return machineTabs(view);
  if (FLEET_VIEWS.includes(name) || name === "host-add") return fleetSectionTabs(view);
  // Issue #1710: the others of the section are a line of The rest of it, and their crumbs lead back.
  if (["automation-map", "trigger-check"].includes(name)) return automationTabs(view);
  // Issue #1359: an always-on automation's own views, Overview, Messages, Edit and History.
  if (RESIDENT_PAGES.includes(name)) return residentViews(view, name);
  if (["project", "project-home", "project-runs", "project-roadmap", "project-roadmap-item", "project-skills", "project-knowledge", "project-progress", "project-main", "project-views"].includes(name)) return projectTabs(view);
  // Issue #1359: an automation's own tabs, and on its Tasks tab what it shows and how.
  if (name === "trigger-tasks") return html`${automationPageTabs(view)}${automationTasksTools(view)}`;
  if (TRIGGER_PAGES.includes(name)) return automationPageTabs(view);
  if (name === "goals") return goalsTabs(view);
  if (["projects", "projects-timeline", "projects-lists"].includes(name)) return projectsSectionTabs(view);
  return null;
}

/** Each screen's panels, in page order: `[id, renderer]`. An id is `p-<panel>`, unique within its screen. */
const PAGE_PANELS = Object.freeze({
  // Issue #1762: its one question while nothing stands, and the list by hand; the others stand empty, so the stream turns the one into the other.
  setup: [...SETUP_ASK_PANELS, ...SETUP_PANELS],
  "setup-talk": SETUP_TALK_PANELS,
  models: POOLS_PANELS,
  "models-all": MODELS_PANELS,
  "model-pool": POOL_PANELS,
  "models-edit": MODELS_EDIT_PANELS,
  sandboxes: SANDBOX_PANELS,
  outcomes: OUTCOME_PANELS,
  "zero-touch": ZERO_TOUCH_PANELS,
  // Issue #1722: the calm cards of Settings. What a line opens stands on its page too, drawn only while the address names it.
  secrets: [["p-wscc-look", secretsLook], ["p-wscc-all", secretsList], ["p-wscc-how", secretsWhere], ["p-wscc-rest", secretsRest], ["p-secret-problems", secretsProblems], ["p-wscc-xall", secretsProfiles], ["p-secret-bundles", secretsBundles], ["p-wse-try", secretsTry], ["p-secret-add", secretsAdd], ["p-secret-help", secretsHelp]],
  updates: [["p-up-problems", updatesProblems], ["p-wupc-list", updatesList], ["p-wupc-way", updatesWay], ["p-wupc-rest", updatesRest], ["p-wupc-xall", updatesJobs], ["p-wupc-xhosts", updatesHosts], ["p-wupc-xhow", updatesHow], ["p-wupc-xrecent", updatesRecent], ["p-wupc-xagent", updatesAgent]],
  devices: [["p-wacs-who", accessWho], ["p-wacs-may", accessMay], ["p-wacs-agents", accessAgents], ["p-wacs-req", accessRequests], ["p-wacs-rest", accessRest], ["p-wacs-xreq", accessGrant], ["p-wacs-xwho", accessPeople], ["p-wacs-xag", agentLimits], ["p-wacs-xbr", devicesList], ["p-dev-this", devicesThis], ["p-dev-invite", devicesInvite], ["p-dev-all", devicesEndAll]],
  connections: [["p-wcc-look", connectionsProblems], ["p-wcc-subs", connectedLogins], ["p-wcc-forge", connectedForges], ["p-wcc-keys", modelKeys], ["p-wcc-own", ownConnections], ["p-wcc-rest", connectionsRest], ["p-wcc-forges", connectionsForges], ["p-wcc-gitlab", connectionsForgeForm], ["p-wcc-folders", connectionsFolders], ["p-wcc-keyall", connectionsProviderKeys], ["p-wcc-ends", connectionsEndpoints], ["p-wcc-private", connectionsPrivateEndpoints], ["p-wcc-endform", connectionsEndpointForm], ["p-wcc-egress", connectionsEgress], ["p-wcc-import", connectionsPackages], ["p-wcc-global", connectionsGlobal], ["p-wcc-file", connectionsGlobalFile]],
  "connections-subscriptions": [["p-wlgc-each", loginsEach], ["p-wlgc-agent", loginsAgent], ["p-wlgc-who", loginsWho], ["p-wlgc-full", loginsFull], ["p-wlgc-rest", loginsRest], ["p-wlgc-all", loginsAll], ["p-wlgc-set", loginsSet], ["p-wlgc-groups", loginGroups], ["p-wlgc-next", loginsNext], ["p-wlgc-rules", loginsRules], ["p-wlgc-shows", loginsShows], ["p-wlgc-add", loginsAdd], ["p-wlgc-credit", loginsCredit], ["p-wlgc-ends", loginsCreditEnds]],
  "connections-sign-in": [["p-wsia-steps", signInSteps], ["p-wsia-paste", signInPaste], ["p-wsia-done", signInDone], ["p-wsia-when", signInWhen], ["p-wsia-before", signInBefore], ["p-wsia-msg", signInMessage], ["p-wsia-how", signInHow]],
  "connections-mcp": [["p-wmcc-need", mcpNeeds], ["p-wmcc-all", mcpWhich], ["p-wmcc-how", mcpHow], ["p-wmcc-then", mcpThen], ["p-wmcc-rest", mcpRest], ["p-wmcc-each", mcpEach], ["p-wmcc-add", mcpAdd], ["p-wmcc-own", mcpOwnApp], ["p-wmcc-stops", mcpStops]],
  // Issue #1709: a project's Settings, the WorkProjectSettingsCalm card, and a page for each of its sections.
  project: [["p-wps-state", projectState], ["p-wpsc-look", settingsLook], ["p-wpsc-may", settingsMay], ["p-wpsc-spend", settingsSpend], ["p-wpsc-kept", settingsKept], ["p-wpsc-rest", settingsRest]],
  "project-council": [["p-wps-nav", projectSectionNav], ["p-wps-state", projectState], ...COUNCIL_SETTINGS_PANELS],
  "project-answers": [["p-wps-nav", projectSectionNav], ["p-wps-state", projectState], ["p-wpsc-kept-open", projectAnswers]],
  "project-health": [["p-wps-nav", projectSectionNav], ["p-wps-state", projectState], ["p-wpsc-health", projectHealth]],
  "project-money": [["p-wps-nav", projectSectionNav], ["p-wps-state", projectState], ["p-wpsc-money", projectMoney], ["p-wlg-set", projectLogin]],
  "project-kinds": [["p-wps-nav", projectSectionNav], ["p-wps-state", projectState], ["p-wpsc-kinds", projectKinds]],
  "project-secrets": [["p-wps-nav", projectSectionNav], ["p-wps-state", projectState], ["p-wpsc-secret", projectSecrets]],
  "project-repositories": [["p-wps-nav", projectSectionNav], ["p-wps-state", projectState], ["p-wpsc-repos", projectRepositories]],
  // Issue #1711 (`panels/automation-map.mjs`): what the map found, and what starts what as lines, as a list or drawn whole.
  "automation-map": MAP_PANELS,
  "trigger-check": EVENT_CHECK_PANELS,
  // Issue #1674 (`panels/goals-page.mjs`, `panels/goal-page.mjs`).
  goals: GOALS_PANELS,
  goal: GOAL_PANELS,
  // Issue #1259: the Projects section and Automation's All (`panels/projects.mjs`, `panels/automation.mjs`).
  projects: [["p-wpc-list", projectsList], ["p-wpc-soon", projectsSoon], ["p-wpc-merged", projectsMerged], ["p-wpc-rest", projectsRest]],
  "project-new": [["p-wpc-new", projectNew]],
  // Projects > Timeline (`panels/projects-timeline.mjs`, the WorkTimelineCalm card since #1720).
  "projects-timeline": [["p-wtlc-chart", timelineChart], ["p-wtlc-you", timelineYou], ["p-wtlc-goals", timelineGoals], ["p-wtlc-rest", timelineRest]],
  // Central lists (`panels/lists.mjs`, the WorkListsCalm card since #1720): the chosen list's lanes, what changed, who may move its
  // tasks, and the rest of it.
  "projects-lists": [["p-wlc-head", listsHead], ["p-wlc-board", listsBoard], ["p-wlc-changed", listsChanged], ["p-wlc-who", listsWho], ["p-wlc-rest", listsRest]],
  // Issue #1363: the WorkProjectCalm card's panels (`panels/project-overview.mjs`).
  "project-home": PROJECT_HOME_PANELS,
  // A project's runs: the runs table, its pager on this tab; the filters stay on Runs (the title bar links there). Then its last 24 hours
  // and what its runs load, two reports that stood on its Settings until issue #1709.
  "project-runs": PROJECT_RUNS_PANELS,
  // Issue #1674: the WorkRoadmapCalm card's panels (`panels/roadmap-goals.mjs`).
  "project-roadmap": ROADMAP_PANELS,
  // Issue #1363: the WorkRoadmapItemCalm card's panels, in its order (`panels/roadmap-item.mjs`).
  "project-roadmap-item": [["p-wric-where", roadmapItemWhere], ["p-wric-chain", roadmapItemChain], ["p-wric-cost", roadmapItemCost], ["p-wric-parts", roadmapItemParts], ["p-wric-way", roadmapItemWay], ["p-wric-rest", roadmapItemRest]],
  // Issue #1363: the WorkRoadmapRunCalm card's panels, in its README's order (`roadmap-update.mjs`).
  "project-roadmap-update": [["p-wruc-you", roadmapUpdateAsks], ["p-wruc-did", roadmapUpdateChanges], ["p-wruc-ck", roadmapUpdateChecks], ["p-wruc-read", roadmapUpdateRead], ["p-wruc-rest", roadmapUpdateRest]],
  // Issue #1355 (`panels/skills.mjs`).
  "project-skills": [["p-wskc-look", skillsToFix], ["p-wskc-list", skillsList], ["p-wskc-one", skillOpened], ["p-wskc-rest", skillsRest]],
  // Issue #1317 (`panels/project-knowledge.mjs`).
  "project-knowledge": PROJECT_KNOWLEDGE_PANELS,
  // Issue #1668 (`panels/project-progress.mjs`).
  "project-progress": PROJECT_PROGRESS_PANELS,
  // Issue #1719 (`panels/project-main.mjs`).
  "project-main": PROJECT_MAIN_PANELS,
  "project-views": PROJECT_VIEWS_PANELS,
  // Issue #1240 (`panels/council.mjs`): one council's panels, and the list without one.
  council: [["p-wcoc-out", councilOut], ["p-wcoc-votes", councilSaid], ["p-wcoc-why", councilWhy], ["p-wcoc-knew", councilRead], ["p-wcoc-rest", councilRest], ["p-wcoc-list", councilList]],
  // Issue #1710, the WorkAutomationsCalm card (`panels/automations-calm.mjs`).
  automation: AUTOMATIONS_PANELS,
  // Issue #737: the first run's checklist (empty once the deployment runs), then what needs a person first, what waits,
  // what runs and what it costs, the timeline and the caps, then the waitlists and the hosts. Every one of the eleven is
  // on the page in both states (`panels/overview.mjs`'s header), so the stream moves a first run to the overview by
  // swapping panels; on a phone, where the layout is one column, Needs you comes first once the checklist is gone.
  // Issue #1168: every resident under the four numbers, one chip each, where the triggers file declares any.
  // Issue #1356: Home (the WorkHomeCalm card), the first run's checklist first while it stands.
  // Issue #1762: before the first task it has the one line to go on with, and the first that ended is said once.
  overview: [["p-wfrc-half", homeHalf], ["p-wfrc-won", homeWon], ["p-whc-next", afterFirstRun(homeLine)], ["p-whc-you", afterFirstRun(homeYou, (view) => workUnderWay(view) || needsWaiting(view))], ["p-whc-goals", afterFirstRun(homeGoals)], ["p-whc-work", afterFirstRun(homeFlow, workUnderWay)], ["p-whc-today", afterFirstRun(homeRuns)], ["p-whc-pins", afterFirstRun(homePins)], ["p-whc-tips", afterFirstRun(homeSuggest)], ["p-whc-week", afterFirstRun(homeWeek)], ["p-wvwc-may", afterFirstRun(homeLooks)]],
  timeline: HOURS_PANELS,
  system: [["p-wsc-now", systemNow], ["p-wsc-look", systemLook], ["p-wsc-line", systemLine], ["p-wsc-limits", systemLimits], ["p-wsc-machines", systemMachines], ["p-wsc-next", systemNext], ["p-wsc-rest", systemRest], ["p-wsc-health", systemHealth], ["p-wsc-queues", systemQueues], ["p-wsc-all", systemAll], ["p-wsc-head", systemHead]],
  // Issue #1360: the WorkRunsCalm card.
  runs: [["p-wrsn-day", runsDay], ["p-wrsn-list", runsList], ["p-wrsn-rest", runsRest], ["p-wrsn-find", runsFind], ["p-wrsn-all", runsAll], ["p-wrsn-out", runsDelivered], ["p-wrsn-asks", runsAsks]],
  "kept-pages": [["p-wklc-grid", keptGrid], ["p-wklc-away", keptAway], ["p-wklc-rest", keptRest], ["p-wklc-xpins", keptPins], ["p-wklc-xtable", keptList], ["p-wklc-xhosts", keptHosts]],
  // Issue #1360: the WorkKeptPageCalm card.
  artifact: [["p-wkpc-page", artifactPanel], ["p-wkpc-about", artifactAbout], ["p-wkpc-also", artifactAlso], ["p-wkpc-rest", artifactRest], ["p-wkpc-xask", artifactAsk], ["p-wkpc-xside", artifactSide], ["p-wkpc-xstates", artifactStates]],
  // Issue #1713: the WorkRunCalm card's panels (`p-wrnc-`) for an ended run and the WorkRunLiveCalm card's (`p-wrlc-`) for every other
  // state, then the parts their lines open. One set of sections for both, of which a state draws its own, so a live update can take the
  // page from one to the other.
  run: [["p-wr-crumbs", runCrumbs], ["p-wr-title", runTitle], ["p-wr-acts", runActs], ["p-viewer", runViewer], ["p-wrl-state", runState], ["p-question", runAsksNow], ["p-wrlc-now", runNow], ["p-wrlc-made", runMade], ["p-wrlc-use", runUse], ["p-wrlc-rest", runLiveRest], ["p-wrnc-out", runOut], ["p-wrnc-look", runLook], ["p-wrnc-did", runDidShort], ["p-wrnc-review", runFound], ["p-wrnc-cost", runTook], ["p-wrnc-rest", runRest], ["p-wr-outcome", runEndedOutcome], ["p-wrl-refused", runRefused], ["p-wr-hosts", runRefusedHosts], ["p-wrl-journey", runJourney], ["p-wrl-progress", runLiveProgress], ["p-workspace", runWorkspace], ["p-wr-review", runReview], ["p-wr-work", runWork], ["p-wr-did", runDid], ["p-transcript", runTranscriptState], ["p-chat", runChat], ["p-answer-draft", runAnswerDraft], ["p-inbox", runInbox], ["p-recovery", runRecovery], ["p-wr-could", runCouldRead], ["p-artifacts", runArtifacts], ["p-run-merge", runMergeGate], ["p-actions", runActionsPanel], ["p-wr-props", runAttempt], ["p-wrl-facts", runLiveFacts], ["p-wr-nolimit", runNoLimit], ["p-wrnc-money", runMoney], ["p-wrnc-limits", runLimits], ["p-wrnc-related", runRelated], ["p-wrnc-loaded", runLoadedPart], ["p-wrnc-term", runTerminal], ["p-wrnc-question", runAsked]],
  // Issue #1706, the WorkTasksCalm card: what needs a person, the board (or the list) under it and how it stands by goal, and the task
  // open beside it, which the shell draws in its side panel.
  tasks: [["p-wtc-you", needsPanel], ["p-wtc-board", calmBoard], ["p-wtc-goals", boardGoals], ["p-wtc-one", taskBeside]],
  // Issue #1357, the WorkTaskCalm card: what it needs now, its story and its facts, then how a request is written and travels.
  task: [["p-wt-head", taskHeadEnd], ["p-wkc-states", taskStates], ["p-wkc-ask", taskAsk], ["p-wkc-done", taskWhen], ["p-wkc-then", taskThen], ["p-wkc-way", taskWay], ["p-wkc-pics", taskCame], ["p-wkc-given", taskGiven], ["p-wkc-set", taskSet], ["p-wkc-rest", taskRest]],
  // Issue #1358: where pi's draft stands and what happens are its live panels; the form and the board behind it are drawn once
  // (panels/new-task.mjs, panels/task-draft.mjs).
  "task-new": [["p-wntc-drafts", (view) => (view.query?.goal === true ? planDraftPanel(view) : taskDraftPanel(view))], ["p-wntc-steps", newTaskNext]],
  // Issue #1706: Tasks > Needs you, at the address the Parked inbox had: the same list, with what the councils have beside it.
  parked: [["p-wtc-you", needsPanel], ["p-wtc-all", needsRest]],
  // Issue #1357, the WorkTaskCalm card's answer rule and standing answers, which a drafted answer leads to.
  fault: [["p-wflc-ask", faultAsk], ["p-wflc-waits", faultTasks], ["p-wflc-then", faultThen], ["p-wflc-set", faultSet], ["p-wflc-rest", faultRest]],
  "answer-rules": RULES_PANELS,
  ...SPEND_PANELS,
  fleet: [["p-wfc-state", fleetState], ["p-wfc-show", fleetShow], ["p-wfc-machines", fleetMachines], ["p-wfc-line", fleetLine], ["p-wfc-rest", fleetRest], ["p-wfc-filter", fleetFilter], ["p-wfc-all", fleetAll], ["p-wfc-head", fleetHead]],
  jobs: [["p-wjc-state", jobsState], ["p-wjc-run", jobsRunning], ["p-wjc-held", jobsHeldFirst], ["p-wjc-bad", jobsBad], ["p-wjc-queues", jobsLines], ["p-wjc-sched", jobsNext], ["p-wjc-active", jobsActive], ["p-wjc-qall", jobsQueues], ["p-wjc-hall", jobsHeld], ["p-wjc-fall", jobsFailed], ["p-wjc-pause", jobsPause], ["p-wjc-schedall", jobsSchedules], ["p-wjc-head", jobsHead]],
  // Issue #1136: the Residents tab, and one resident's page (`panels/residents.mjs`).
  // Issue #1167: one summary line in place of four number cards, and one status line on a resident's page; its living
  // page first (issue #1164, #1166), what it gets one line per kind, its pages (issue #1162), and the rest folded.
  // Issue #1359: the Always on part of Automations, opened whole (the WorkResidentEditCalm card): the numbers, each one, Needs a look.
  residents: ALWAYS_ON_PANELS,
  "resident-new": ALWAYS_ON_NEW_PANELS,
  // Issue #1712: the calm cards of an always-on automation, its lines first and then the whole of each behind them (`rg-part`).
  resident: [
    ["p-wrsc-ask", residentAsk], ["p-wrsc-flow", residentFlow], ["p-wrsc-page", residentPageCalm], ["p-wrsc-msg", residentMessagesNewest], ["p-wrsc-gets", residentGetsLines], ["p-wrsc-week", residentWeekCard], ["p-wrsc-rest", residentRest],
    ["p-wrsc-whole", residentPageWhole], ["p-wrsc-kept", residentKeptPages], ["p-wrsc-getsall", residentGetsWhole], ["p-wrsc-answered", residentAnsweredCard], ["p-wrsc-how", residentPageHow], ["p-wrsc-role", residentRole],
  ],
  "resident-messages": [["p-wrmc-talk", messagesTalk], ["p-wrmc-other", messagesOthers], ["p-wrmc-not", messagesNot], ["p-wrmc-read", messagesRead], ["p-wrmc-rest", messagesRest], ["p-wrmc-all", residentThread], ["p-wrmc-texts", residentReads], ["p-wrmc-told", residentTrail]],
  "resident-history": [["p-wrhc-week", historyWeek], ["p-wrhc-segs", historyStarts], ["p-wrhc-log", historyLog], ["p-wrhc-rest", historyRest], ["p-wrhc-all", residentSegmentsCard], ["p-wrhc-logs", historyLogs], ["p-wrhc-more", residentAuditCard], ["p-wrhc-feed", residentFeed], ["p-wrhc-entry", residentEntry], ["p-wrhc-delete", residentDelete]],
  // Issue #1712: its entry as lines that open their fields, the bar that says what changed, and under it the change before its one Confirm.
  "resident-edit": [["p-wrec-form", residentEditForm], ["p-wrec-change", residentChange]],
  // Issue #1715: a machine's own page and its disk, the WorkHostCalm and WorkDiskCalm cards; what a line opens stands after the page's own.
  host: [["p-whc-away", hostAway], ["p-whc-back", hostBack], ["p-whc-look", hostLook], ["p-whc-jobs", hostJobs], ["p-whc-week", hostWeekShort], ["p-whc-room", hostRoomShort], ["p-whc-disk", hostDiskShort], ["p-whc-rest", hostRest], ["p-whc-list", hostJobsList], ["p-whc-takers", hostTakers], ["p-whc-room-open", hostRoom], ["p-whc-week-open", hostWeek], ["p-whc-doctor", hostDoctor], ["p-whc-venues", hostVenues], ["p-whc-kept", hostKept], ["p-whc-labels", hostLabels], ["p-whc-probes", hostProbes], ["p-whc-head", hostHead]],
  "host-disk": [["p-wdkc-now", hostDisk], ["p-wdkc-alone", hostDiskAlone], ["p-wdkc-xwhen", hostDiskWhen]],
  // Issue #1715: the WorkHostRetireCalm and WorkUpgradeCalm cards, each with its whole panels opened from its lines. Add a machine is WorkHostAdd's (#1361).
  "host-retire": [["p-whrc-state", retireState], ["p-whrc-bound", retireSettle], ["p-whrc-retire", retireIt], ["p-whrc-rename", retireRenameIt], ["p-whrc-all", retireBound], ["p-whrc-steps", retireSteps], ["p-whrc-renamef", retireRename], ["p-whrc-now", retireGone]],
  "host-add": HOST_ADD_PANELS,
  upgrade: [["p-wupc-stop", upgradeStands], ["p-wupc-order", upgradeBars], ["p-wupc-back", upgradeBacks], ["p-wupc-yours", upgradeYours], ["p-wupc-start", upgradeStart], ["p-wupc-full", upgradeOrder], ["p-wupc-after", upgradeUntil], ["p-wupc-what", upgradeBegan], ["p-wupc-backs", upgradeBack], ["p-wupc-left", upgradeLeft]],
  // Issue #1715: a machine's Settings, the WorkHostSettingsCalm card: six panels of lines, and the form each line opens.
  "host-settings": [["p-whsc-run", settingsRuns], ["p-whsc-id", settingsIs], ["p-whsc-asked", settingsAsked], ["p-whsc-room", settingsTakes], ["p-whsc-keep", settingsStays], ["p-whsc-hold", settingsHolds], ["p-whsc-f1", settingsIdentity], ["p-whsc-f2", settingsRoom], ["p-whsc-f3", settingsVenues], ["p-whsc-f4", settingsKeeps], ["p-whsc-f5", settingsTerminal], ["p-whsc-f6", settingsServices], ["p-whsc-f7", settingsProxy], ["p-whsc-f8", settingsImage], ["p-whsc-f9", settingsImages], ["p-whsc-f10", settingsValkey], ["p-whsc-f11", settingsConsole], ["p-whsc-f12", settingsRequests]],
  network: [["p-wnc-open", networkAny], ["p-wnc-ref", networkShort], ["p-wnc-reach", networkSum], ["p-wnc-lists", networkListsShort], ["p-wnc-in", networkIn], ["p-wnc-all", networkRefused], ["p-wnc-suggest", networkSuggest], ["p-wnc-listall", networkLists], ["p-wnc-edit", networkEdit], ["p-wnc-rule", networkReach], ["p-wnc-inbound", networkInbound], ["p-wnc-states", networkStates]],
  locks: [["p-wlc-asks", locksAsks], ["p-wlc-list", locksWho], ["p-wlc-how", locksWorks], ["p-wlc-all", locksList], ["p-wlc-line", locksLine], ["p-wlc-held", locksHeld], ["p-wlc-set", locksHow], ["p-wlc-states", locksStates]],
  venues: [["p-wvc-list", venuesShort], ["p-wvc-floors", venuesAsks], ["p-wvc-gate", venuesGate], ["p-wvc-all", venuesList], ["p-wvc-compare", venuesCompare], ["p-wvc-one", venuesOne], ["p-wvc-serves", venuesServes], ["p-wvc-fl", venuesFloors], ["p-wvc-gw", venuesGateway], ["p-wvc-agents", (v) => venuesAgents(v)]],
  // Issue #1362: Settings > General and Notifications, the WorkSettingsCalm card.
  config: [["p-wsec-find", settingsFound], ["p-wsec-con", settingsConnected], ["p-wsec-safe", settingsSafe], ["p-wsec-tell", settingsTell], ["p-wsec-gen", settingsWorks], ["p-wsec-tools", settingsTools], ["p-wsec-rest", settingsMore], ["p-wse-general", settingsAll]],
  "settings-defaults": [["p-wdfc-pick", defaultsPick], ["p-wdfc-xchange", changeSetting], ["p-wdfc-job", defaultsJob], ["p-wdfc-day", defaultsDay], ["p-wdfc-quiet", defaultsQuiet], ["p-wdfc-own", defaultsOwn], ["p-wdfc-rest", defaultsRest], ["p-wdfc-xall", everySetting], ["p-wdfc-xwin", pauseWindows], ["p-wdfc-xlim", scopedLimits], ["p-wdfc-xunset", notSet]],
  "settings-notifications": NOTIFY_PANELS,
  "settings-integrations": [["p-witc-on", integrationsOn], ["p-witc-one", integrationOne], ["p-witc-add", integrationsAdd], ["p-witc-rest", integrationsRest]],
  "settings-credentials": [["p-wcrc-look", credentialsLook], ["p-wcrc-hold", credentialsHold], ["p-wcrc-relay", credentialsKeys], ["p-wcrc-ended", credentialsEnded], ["p-wcrc-rest", credentialsRest], ["p-wcrc-autos", credentialsAutomations], ["p-wcrc-each", credentialsRelay], ["p-wcrc-forge", credentialsForge], ["p-wcrc-log", credentialsLog]],
  // Issue #1792 (`panels/backup-front.mjs`): the WorkBackupCalm card.
  "settings-backup": BACKUP_PANELS,
  // Issue #1710: one automation's Overview (WorkAutomationCalm) and its Merging tab (WorkMergingCalm); its Tasks tab is the list of #1359.
  trigger: AUTOMATION_PANELS,
  "trigger-tasks": [["p-wa1-tasks", automationTasks]],
  "trigger-merging": MERGING_PANELS,
  // Issue #1710, the WorkAutomationHistoryCalm card: its runs first, then what is in line, how it starts and the rest. A row past the file's end is
  // said as the other tabs say it, and nothing else is drawn.
  "trigger-history": HISTORY_PANELS,
  // Issue #1710, the WorkAutomationEditCalm card. Its Edit tab: a line for every setting, each opened in place, and one bar that says what changed. Who
  // changes nothing here reads the same lines. A row past the file's end is said as the other tabs say it.
  "trigger-edit": [...EDIT_PANELS.map(([id, draw], i) => [id, i === 0 ? (v) => (automationOf(v) === null || automationRowMissing(v) ? noRowCard(v) : draw(v)) : draw]), ["p-wae-watch", (v) => (automationRowMissing(v) ? null : editWatch(v, EDIT_CHANGE_AT))], ["p-wae-main", (v) => (automationRowMissing(v) ? null : editMain(v, EDIT_CHANGE_AT))], ["p-wae-change", editChange], ["p-wae-pool", (v) => (automationRowMissing(v) ? null : automationPool(v))]],
  // New automation: the sentence or its place with no Assistant, the parts of each kind, the change, pasted lines, and the two tiles.
  // Issue #1359: a watch and a learning automation as forms of their own, each at its kind's address.
  "trigger-add": [["p-wanc-say", newSay], ["p-wanc-does", newDoes], ["p-wanc-set", newSettings], ["p-wanc-json", newJson], ["p-wae-watch", (v) => newWatch(v, NEW_CHANGE_AT)], ["p-wae-learn", (v) => newLearn(v, NEW_CHANGE_AT)], ["p-wae-main", (v) => newMain(v, NEW_CHANGE_AT)], ["p-wanc-save", newSave], ["p-wanc-kinds", newKinds]],
  // Issue #1711: the WorkWatchCalm card (`panels/watch-calm.mjs`); a rule's board with one finding opened (`watch.mjs`); and one
  // dispatcher, in shadow or in steps (`panels/dispatchers.mjs`): each of its panels is empty on the other kind's page.
  watch: WATCH_PANELS,
  "watch-board": [["p-wwl-finding", watchFinding], ["p-wwl-board", watchBoard], ["p-wwl-rest", watchBoardRest]],
  dispatchers: [["p-wwl-learn", dispatcherLearn], ["p-wwl-journal", dispatcherJournal], ["p-wwl-limits", dispatcherLimits], ["p-wwl-workflows", dispatcherWorkflows], ["p-wwl-steps", dispatcherSteps], ["p-wwl-totals", dispatcherTotals], ["p-wwl-may", dispatcherMay], ["p-wwl-rest", dispatcherRest]],
  chat: CHAT_PANELS,
  starters: STARTERS_PANELS,
  starter: STARTER_PANELS,
  audit: [["p-walc-damage", auditDamage], ["p-walc-log", auditDays], ["p-walc-whole", auditWhole], ["p-walc-rest", auditRest], ["p-walc-xfilter", auditFilter], ["p-walc-xmessage", auditMessage], ["p-walc-xtable", auditLog], ["p-walc-xown", auditChain], ["p-walc-xstates", auditAbout]],
});

/**
 * Each screen's line under its title (issue #737), a renderer like a panel's: the shell draws it as its headline panel
 * (`shell.mjs` `HEADLINE_ID`), and the stream swaps it like any panel, since what it says changes while the page is
 * open ("All clear. 4 jobs running, nothing needs you."). A screen with none draws no line.
 */
function hostHeadline(view) {
  // What a person wrote about it, and nothing else: its venues and release are lines of the page, and no row of it is what the first panel says.
  return html`${machineOf(view) === null ? null : hostDescriptionOf(view, view.query?.name)}`;
}

/** What each Settings section with a description of its own is called in the crumbs; the head says Settings on every one (issue #1362). */
/** The pages of Settings that are drawn calm (issues #1717, #1722 and #1792): each under its own name, with the way back in the crumbs. */
const SETTINGS_CALM = Object.freeze(["config", "settings-defaults", "settings-notifications", "connections", "connections-subscriptions", "connections-sign-in", "connections-mcp", "settings-credentials", "settings-backup", "settings-integrations", "secrets", "devices", "updates", "audit"]);
const PAGE_HEADLINES = Object.freeze({ resident: residentHeadline, "resident-messages": residentHeadline, "resident-history": residentHeadline, goals: goalsHeadline, goal: goalPageSub, project: projectSettingsHeadline, ...Object.fromEntries(PROJECT_SECTIONS.map(([page]) => [page, projectSectionHeadline])), "project-main": projectMainHeadline, "project-views": projectViewsHeadline, "project-roadmap": roadmapHeadline, "project-roadmap-item": roadmapItemHeadline, "project-roadmap-update": roadmapUpdateHeadline, council: councilHeadline, overview: (view) => (isFirstRun(view) ? overviewHeadline(view) : homeHeadline(view)), system: systemHeadline, fleet: fleetHeadline, task: taskHeadline, run: runHeadline, host: hostHeadline, });

/**
 * How a screen's panels are laid out (issue #737), for a screen whose cards stand in a grid rather than one under
 * another: a list of wrappers, each `{ cls, items, slotAfter }`, an item a panel id or a wrapper inside it. `cls` is the
 * bundle's layout class (`cols`, two columns, the second the side column; `stack`, a column of cards; `cards-4`, four
 * cards in a row). `slotAfter` marks a wrapper the confirm slot opens after, rather than after the card whose form
 * opened it (`data-slot-after`, `script.mjs` `slotAnchor`): a GRID of cards, where a slot inside would take one of its
 * cells, and the Residents tab's stack of Needs a look and the cards (issue #1167), so a Resume opened from either
 * previews under the cards, never between them. In any other `stack` the slot stays under its card.
 *
 * A screen without a layout draws its panels one under another in `PAGE_PANELS`' order. A layout names every panel of
 * its screen exactly once (checked as this module loads), so no panel is drawn twice or lost.
 */
const PAGE_LAYOUT = Object.freeze({
  // Issue #1762: the one question of the WorkSetupCalm card while setting up, and the list of Do it by hand with what its lines open.
  setup: ["p-wsuc-stuck", "p-wsuc-login", "p-wsuc-signin", "p-wsuc-key", "p-wsuc-self", "p-wsuc-app", "p-wsuc-hand", "p-wsuc-model", "p-wsuc-rest"],
  // Its way, the five dots, stands in the top line (`quietHtml`).
  "setup-talk": SETUP_TALK_PANELS.map(([id]) => id).filter((id) => id !== "p-wfrc-way"),
  models: POOLS_LAYOUT,
  "models-all": MODELS_LAYOUT,
  "model-pool": POOL_LAYOUT,
  "models-edit": MODELS_EDIT_LAYOUT,
  sandboxes: [{ cls: "calm", items: ["p-wsbc-one", "p-wsbc-open", { cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wsbc-kept"] }, { cls: "nt-l", items: ["p-wsbc-wait", "p-wsbc-fresh"] }] }, "p-wsbc-rest", { cls: "rg-part", items: ["p-wsbc-now", "p-wsbc-all", "p-wsbc-paused", "p-wsbc-how"] }] }],
  // One dispatcher in shadow; one in steps lays out its own (`DISPATCHER_LAYOUTS`).
  dispatchers: [{ cls: "calm", items: ["p-wwl-learn", "p-wwl-journal", "p-wwl-limits", "p-wwl-rest", "p-wwl-workflows", "p-wwl-steps", "p-wwl-totals", "p-wwl-may"] }],
  "project-runs": PROJECT_RUNS_LAYOUT,
  runs: [{ cls: "calm", items: ["p-wrsn-day", "p-wrsn-list", "p-wrsn-rest", { cls: "rg-part", items: ["p-wrsn-find", "p-wrsn-all", "p-wrsn-out", "p-wrsn-asks"] }] }],
  artifact: [{ cls: "calm", items: [{ cls: "nt", items: [{ cls: "nt-l", items: ["p-wkpc-page"] }, { cls: "nt-l", items: ["p-wkpc-about", "p-wkpc-also"] }] }, "p-wkpc-rest", { cls: "rg-part", items: ["p-wkpc-xask", "p-wkpc-xside", "p-wkpc-xstates"] }] }],
  "kept-pages": [{ cls: "calm", items: ["p-wklc-grid", "p-wklc-away", "p-wklc-rest", { cls: "rg-part", items: ["p-wklc-xpins", "p-wklc-xtable", "p-wklc-xhosts"] }] }],
  outcomes: [{ cls: "calm", items: ["p-woc-held", "p-woc-change", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-woc-better"] }, { cls: "nt-l", items: ["p-woc-for"] }] }, "p-woc-split", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-woc-runs"] }, { cls: "nt-l", items: ["p-woc-rest"] }] }, { cls: "rg-part", items: ["p-woc-table", "p-woc-list", "p-woc-week", "p-woc-missed", "p-woc-learned", "p-woc-words"] }] }],
  "zero-touch": [{ cls: "calm", items: ["p-wzc-ask", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wzc-score", "p-wzc-fix"] }, { cls: "nt-l", items: ["p-wzc-proj", "p-wzc-why"] }] }, { cls: "rg-part", items: ["p-wzc-nums", "p-wzc-asks", "p-wzc-projs", "p-wzc-fixed", "p-wzc-rules"] }] }],
  updates: ["p-up-problems", "p-wupc-list", "p-wupc-way", "p-wupc-rest", { cls: "rg-part", items: ["p-wupc-xall", "p-wupc-xhosts", "p-wupc-xhow", "p-wupc-xrecent", "p-wupc-xagent"] }],
  devices: ["p-wacs-who", { cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wacs-may"] }, { cls: "nt-l", items: ["p-wacs-agents", "p-wacs-req"] }] }, "p-wacs-rest", { cls: "rg-part", items: ["p-wacs-xreq", "p-dev-invite", "p-wacs-xwho", "p-wacs-xag", "p-dev-this", "p-wacs-xbr", "p-dev-all"] }],
  // The lists first with the form one of them opened beside them, the wide tables the width of the page, and the other forms under them.
  connections: [{ cls: "calm", items: ["p-wcc-look", "p-wcc-subs", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wcc-forge"] }, { cls: "nt-l", items: ["p-wcc-keys"] }] }, "p-wcc-own", "p-wcc-rest", { cls: "rg-part", items: ["p-wcc-forges", "p-wcc-gitlab", "p-wcc-folders", "p-wcc-keyall", "p-wcc-ends", "p-wcc-private", "p-wcc-endform", "p-wcc-egress", "p-wcc-import", "p-wcc-global", "p-wcc-file"] }] }],
  "connections-subscriptions": [{ cls: "calm", items: ["p-wlgc-each", "p-wlgc-agent", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wlgc-who"] }, { cls: "nt-l", items: ["p-wlgc-full"] }] }, "p-wlgc-rest", { cls: "rg-part", items: ["p-wlgc-all", "p-wlgc-set", "p-wlgc-groups", "p-wlgc-next", "p-wlgc-rules", "p-wlgc-shows", "p-wlgc-add", "p-wlgc-credit", "p-wlgc-ends"] }] }],
  // Issue #1756, the WorkSignInAgain card: the days, then the steps of the login a button opened, with its last page beside them.
  "connections-sign-in": [{ cls: "calm", items: ["p-wsia-when", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wsia-before", "p-wsia-steps", "p-wsia-done"] }, { cls: "nt-l", items: ["p-wsia-msg", "p-wsia-paste"] }] }, "p-wsia-how"] }],
  "connections-mcp": [{ cls: "calm", items: ["p-wmcc-need", "p-wmcc-all", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wmcc-how"] }, { cls: "nt-l", items: ["p-wmcc-then"] }] }, "p-wmcc-rest", { cls: "rg-part", items: ["p-wmcc-each", "p-wmcc-add", "p-wmcc-own", "p-wmcc-stops"] }] }],
  // Issue #1709, the WorkProjectSettingsCalm card: what needs a look, then what pi may do beside what it may spend, and what it does not ask
  // again beside every other setting. Each section stands beside the list of them.
  project: [{ cls: "calm", items: ["p-wps-state", "p-wpsc-look", { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wpsc-may"] }, { cls: "wf-stack", items: ["p-wpsc-spend"] }] }, { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wpsc-kept"] }, { cls: "wf-stack", items: ["p-wpsc-rest"] }] }] }],
  "project-council": sectionLayout(COUNCIL_SETTINGS_ITEMS),
  "project-answers": sectionLayout(["p-wpsc-kept-open"]),
  "project-health": sectionLayout(["p-wpsc-health"]),
  "project-money": sectionLayout(["p-wpsc-money", "p-wlg-set"]),
  "project-kinds": sectionLayout(["p-wpsc-kinds"]),
  "project-secrets": sectionLayout(["p-wpsc-secret"]),
  "project-repositories": sectionLayout(["p-wpsc-repos"]),
  ...SPEND_LAYOUTS,
  // Issue #1717: `settingsLayoutOf` picks the columns, since what is wrong goes first; these are the panels in their usual places.
  config: settingsLayoutOf(null),
  // The one form a line opened stands on top, where the page is when it opens; the rest of what the lines open is under them.
  "settings-defaults": ["p-wdfc-pick", "p-wdfc-xchange", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wdfc-job"] }, { cls: "nt-l", items: ["p-wdfc-day"] }] }, "p-wdfc-quiet", "p-wdfc-own", "p-wdfc-rest", { cls: "rg-part", items: ["p-wdfc-xall", "p-wdfc-xwin", "p-wdfc-xlim", "p-wdfc-xunset"] }],
  "settings-notifications": NOTIFY_LAYOUT,
  "settings-integrations": [{ cls: "calm", slotAfter: true, items: ["p-witc-on", "p-witc-one", "p-witc-add", "p-witc-rest"] }],
  "settings-credentials": [{ cls: "calm", items: ["p-wcrc-look", "p-wcrc-hold", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wcrc-relay"] }, { cls: "nt-l", items: ["p-wcrc-ended"] }] }, "p-wcrc-rest", { cls: "rg-part", items: ["p-wcrc-autos", "p-wcrc-each", "p-wcrc-forge", "p-wcrc-log"] }] }],
  "settings-backup": BACKUP_LAYOUT,
  audit: ["p-walc-damage", "p-walc-log", "p-walc-whole", "p-walc-rest", { cls: "rg-part", items: ["p-walc-xfilter", "p-walc-xmessage", "p-walc-xtable", "p-walc-xown", "p-walc-xstates"] }],
  secrets: ["p-wscc-look", "p-wscc-all", "p-wscc-how", "p-wscc-rest", { cls: "rg-part", items: ["p-secret-problems", "p-wscc-xall", "p-secret-bundles", "p-wse-try", "p-secret-add", "p-secret-help"] }],
  // Issue #1710, the WorkAutomationCalm card: what is off and what needs you first, then its 30 days, its models, its week and limits, its steps and
  // its latest tasks, and last what a person seldom needs.
  trigger: automationLayout(null),
  "trigger-tasks": ["p-wa1-tasks"],
  "trigger-merging": MERGING_LAYOUT,
  // Issue #1710, the WorkAutomationHistoryCalm card: its day and its runs, then what is in line and the rest.
  "trigger-history": HISTORY_LAYOUT,
  "trigger-edit": EDIT_LAYOUT,
  // Issue #1364: the WorkAssistantCalm card's three columns (the conversations, the conversation, then about it), and under them its rules.
  chat: chatLayoutOf(null),
  // Issue #1792: the WorkStartersCalm card. A starter's own page is laid out by whether it was added (`starterLayoutOf`).
  starters: STARTERS_LAYOUT,
  starter: STARTER_LAYOUT,
  "trigger-add": NEW_LAYOUT,
  // Issue #1363, the WorkProjectsCalm card: a card per project, then what spans them beside the form that makes one.
  // The form's own column, a stack: its preview opens under it there, never as the grid's next cell, which is the other column.
  projects: ["p-wpc-list", { cls: "wf-cols wf-cols--even", items: ["p-wpc-soon", "p-wpc-merged"] }, "p-wpc-rest"],
  // Issue #1720, the WorkTimelineCalm card: the chart, what your answer moves beside whether the goals make it, and the rest of it.
  "projects-timeline": ["p-wtlc-chart", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wtlc-you"] }, { cls: "nt-l", items: ["p-wtlc-goals"] }] }, "p-wtlc-rest"],
  // Issue #1720, the WorkListsCalm card: the chosen list's lanes, what changed beside who may move its tasks, and the rest of it.
  "projects-lists": ["p-wlc-board", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wlc-changed"] }, { cls: "nt-l", items: ["p-wlc-who"] }] }, "p-wlc-rest"],
  goals: GOALS_LAYOUT,
  goal: GOAL_LAYOUT,
  "project-home": PROJECT_HOME_LAYOUT,
  // The WorkSkillsCalm card: the list, what needs a fix and where steps show, and one skill beside them.
  task: ["p-wkc-states", "p-wkc-ask", "p-wkc-done", "p-wkc-then", "p-wkc-way", "p-wkc-pics", "p-wkc-given", "p-wkc-set", "p-wkc-rest"],
  fault: [{ cls: "wf-stack", items: ["p-wflc-ask", "p-wflc-waits", "p-wflc-then", "p-wflc-set", "p-wflc-rest"] }],
  "answer-rules": RULES_LAYOUT,
  "project-knowledge": PROJECT_KNOWLEDGE_LAYOUT,
  "project-progress": PROJECT_PROGRESS_LAYOUT,
  "project-main": PROJECT_MAIN_LAYOUT,
  "project-views": PROJECT_VIEWS_LAYOUT,
  "project-skills": ["p-wskc-look", { cls: "nt", items: ["p-wskc-list", "p-wskc-one"] }, "p-wskc-rest"],
  // Issue #1711, the WorkEventCheckCalm card: the event over why not the others, beside what starts and what never runs.
  // Issue #1711, the WorkFlowsMapCalm card: what the map found, then a line a rule.
  "automation-map": [{ cls: "calm", items: ["p-wfmc-look", "p-wfmc-map"] }],
  "trigger-check": [{ cls: "calm", items: [{ cls: "nt nt--ev", items: [{ cls: "nt-l", items: ["p-wecc-form", "p-wecc-others"] }, { cls: "nt-l", items: ["p-wecc-then", "p-wecc-never"] }] }, "p-wecc-rest"] }],
  // The WorkCouncilCalm card, what the council does now above it.
  council: [{ cls: "calm", items: ["p-wcoc-out", "p-wcoc-votes", { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wcoc-why"] }, { cls: "wf-stack", items: ["p-wcoc-knew"] }] }, "p-wcoc-rest", "p-wcoc-list"] }],
  // Issue #1674: the roadmap by goal, or on the Timeline's tab the timeline alone (`roadmapLayoutOf`).
  "project-roadmap": ROADMAP_LAYOUT,
  // Issue #1720, the WorkRoadmapItemCalm card: where it stands, what it waits for, what it may take beside what happened, and the rest.
  "project-roadmap-item": ["p-wric-where", "p-wric-chain", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wric-cost", "p-wric-parts"] }, { cls: "nt-l", items: ["p-wric-way"] }] }, "p-wric-rest"],
  // Issue #1720, the WorkRoadmapRunCalm card: what it asks, what it changed, the checks beside what it read, and the rest of it.
  "project-roadmap-update": ["p-wruc-you", "p-wruc-did", { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wruc-ck"] }, { cls: "nt-l", items: ["p-wruc-read"] }] }, "p-wruc-rest"],
  // Issue #1359: the WorkAutomations card: what a viewer reads, the filters and the line under them, then the list beside the
  // sentence box, what never takes effect, the week and the templates.
  automation: AUTOMATIONS_LAYOUT,
  watch: WATCH_LAYOUT,
  "watch-board": [{ cls: "calm", items: ["p-wwl-finding", "p-wwl-board", "p-wwl-rest"] }],
  fleet: [{ cls: "calm", items: ["p-wfc-state", "p-wfc-show", { cls: "rg-part", items: ["p-wfc-filter"] }, "p-wfc-machines", "p-wfc-line", "p-wfc-rest", { cls: "rg-part", items: ["p-wfc-all"] }] }],
  jobs: [{ cls: "calm", items: ["p-wjc-state", "p-wjc-run", { cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wjc-held", "p-wjc-bad"] }, { cls: "nt-l", items: ["p-wjc-queues", "p-wjc-sched"] }] }, { cls: "rg-part", items: ["p-wjc-active", "p-wjc-qall", "p-wjc-hall", "p-wjc-fall", "p-wjc-pause", "p-wjc-schedall"] }] }],
  // Issue #1167: Needs a look and the cards are one slot-after stack, so a Resume opened from either previews under the
  // cards, never between Needs a look and the card it resumes.
  residents: ALWAYS_ON_LAYOUT,
  "resident-new": ALWAYS_ON_NEW_LAYOUT,
  // Issue #1712: an always-on automation's three tabs as their cards lay them out; what a line opens stands after the page.
  resident: [{ cls: "calm", items: ["p-wrsc-ask", "p-wrsc-flow", { cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wrsc-page"] }, { cls: "nt-l", items: ["p-wrsc-msg", "p-wrsc-gets"] }] }, "p-wrsc-week", "p-wrsc-rest", { cls: "rg-part", items: ["p-wrsc-whole", "p-wrsc-kept", "p-wrsc-getsall", "p-wrsc-answered", "p-wrsc-how", "p-wrsc-role"] }] }],
  "resident-messages": [{ cls: "calm", items: [{ cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wrmc-talk"] }, { cls: "nt-l", items: ["p-wrmc-other", "p-wrmc-not"] }] }, "p-wrmc-read", "p-wrmc-rest", { cls: "rg-part", items: ["p-wrmc-all", "p-wrmc-texts", "p-wrmc-told"] }] }],
  "resident-history": [{ cls: "calm", items: ["p-wrhc-week", { cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wrhc-segs"] }, { cls: "nt-l", items: ["p-wrhc-log"] }] }, "p-wrhc-rest", { cls: "rg-part", items: ["p-wrhc-all", "p-wrhc-logs", "p-wrhc-more", "p-wrhc-feed", "p-wrhc-entry", "p-wrhc-delete"] }] }],
  // The change's preview opens in its right column (the form's `data-slot-to`), as the card draws it beside the form.
  "resident-edit": [{ cls: "calm", items: ["p-wrec-form", "p-wrec-change"] }],
  host: [{ cls: "calm", items: ["p-whc-away", "p-whc-back", "p-whc-look", "p-whc-jobs", { cls: "wf-cols wf-cols--even", slotAfter: true, items: [{ cls: "wf-stack", items: ["p-whc-week"] }, { cls: "wf-stack", items: ["p-whc-room", "p-whc-disk"] }] }, "p-whc-rest", { cls: "rg-part", items: ["p-whc-list", "p-whc-takers", "p-whc-room-open", "p-whc-week-open", "p-whc-doctor", "p-whc-venues", "p-whc-kept", "p-whc-labels", "p-whc-probes"] }] }],
  "host-disk": [{ cls: "calm", items: ["p-wdkc-now", "p-wdkc-alone", { cls: "rg-part", items: ["p-wdkc-xwhen"] }] }],
  "host-retire": [{ cls: "calm", items: ["p-whrc-state", "p-whrc-bound", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-whrc-retire"] }, { cls: "nt-l", items: ["p-whrc-rename"] }] }, { cls: "rg-part", items: ["p-whrc-all", "p-whrc-steps", "p-whrc-renamef", "p-whrc-now"] }] }],
  "host-add": [{ cls: "calm", items: ["p-whac-then", "p-whac-let", "p-whac-line", "p-whac-stuck"] }, { cls: "wf-cols", items: [{ cls: "wf-stack", items: ["p-whac-s1", "p-whac-s2"] }, { cls: "wf-stack", items: ["p-whac-s3", "p-whac-s4"] }] }],
  upgrade: [{ cls: "calm", items: ["p-wupc-stop", "p-wupc-order", { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wupc-back"] }, { cls: "wf-stack", items: ["p-wupc-yours"] }] }, { cls: "rg-part", items: ["p-wupc-start", "p-wupc-full", "p-wupc-after", "p-wupc-what", "p-wupc-backs", "p-wupc-left"] }] }],
  "host-settings": [{ cls: "calm", items: [{ cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-whsc-run", "p-whsc-id", "p-whsc-asked"] }, { cls: "nt-l", items: ["p-whsc-room", "p-whsc-keep", "p-whsc-hold"] }] }, { cls: "rg-part", items: ["p-whsc-f1", "p-whsc-f2", "p-whsc-f3", "p-whsc-f4", "p-whsc-f5", "p-whsc-f6", "p-whsc-f7", "p-whsc-f8", "p-whsc-f9", "p-whsc-f10", "p-whsc-f11", "p-whsc-f12"] }] }],
  network: [{ cls: "calm", items: ["p-wnc-open", "p-wnc-ref", "p-wnc-reach", { cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wnc-lists"] }, { cls: "nt-l", items: ["p-wnc-in"] }] }, { cls: "rg-part", items: ["p-wnc-all", "p-wnc-suggest", "p-wnc-listall", "p-wnc-edit", "p-wnc-rule", "p-wnc-inbound", "p-wnc-states"] }] }],
  locks: [{ cls: "calm", items: ["p-wlc-asks", "p-wlc-list", "p-wlc-how", { cls: "rg-part", items: ["p-wlc-all", "p-wlc-line", "p-wlc-held", "p-wlc-set", "p-wlc-states"] }] }],
  venues: [{ cls: "calm", items: ["p-wvc-list", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wvc-floors"] }, { cls: "nt-l", items: ["p-wvc-gate"] }] }, { cls: "rg-part", items: ["p-wvc-all", "p-wvc-compare", "p-wvc-one", "p-wvc-serves", "p-wvc-fl", "p-wvc-gw", "p-wvc-agents"] }] }],
  // Issue #1713: the WorkRunLiveCalm card's order, then the WorkRunCalm card's: a run draws the panels of its own state. The transcript's
  // box stands with what pi does now; an ended run opens it from What pi did. The parts behind the lines draw nothing until one is opened.
  run: [{ cls: "calm", items: [
    "p-viewer", "p-wrl-state", "p-question", "p-answer-draft", "p-wrl-refused", "p-wrlc-now",
    { cls: "nt run-main", items: [{ cls: "nt-l", items: [{ cls: "wf-card run-did", items: ["p-transcript", "p-chat"] }] }, { cls: "nt-l", items: ["p-wrlc-made", "p-wrlc-use"] }] }, "p-wrlc-rest",
    { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wrnc-out"] }, { cls: "nt-l", items: ["p-wrnc-look"] }] }, "p-wrnc-did",
    { cls: "nt nt--even", items: [{ cls: "nt-l", items: ["p-wrnc-review"] }, { cls: "nt-l", items: ["p-wrnc-cost"] }] }, "p-wrnc-rest",
    { cls: "rg-part", items: ["p-wr-outcome", "p-wrl-journey", "p-wrl-progress", "p-wr-did", "p-wr-review", "p-wr-work", "p-artifacts", "p-wr-hosts", "p-wrnc-question", "p-inbox", "p-recovery", "p-run-merge", "p-workspace", "p-wr-could", "p-wrnc-loaded", "p-wrnc-money", "p-wrnc-limits", "p-wr-nolimit", "p-wrnc-related", "p-wrnc-term", "p-actions", "p-wr-props", "p-wrl-facts"] },
  ] }],
  overview: Object.freeze([
    // Issue #1762: before the first task, the one line to go on with; after it, what it made and what can come next.
    "p-wfrc-half", "p-wfrc-won",
    // Issue #1706: the WorkHomeCalm card's layout: the line to type in, Needs you beside the goals, the lanes, today and the pins across, and
    // what pi suggests beside the week.
    "p-whc-next",
    Object.freeze({ cls: "wf-cols wf-cols--even", slotAfter: true, items: Object.freeze([Object.freeze({ cls: "wf-stack", items: Object.freeze(["p-whc-you"]) }), Object.freeze({ cls: "wf-stack", items: Object.freeze(["p-whc-goals"]) })]) }),
    "p-whc-work", "p-whc-today", "p-whc-pins",
    Object.freeze({ cls: "wf-cols wf-cols--even", slotAfter: true, items: Object.freeze([Object.freeze({ cls: "wf-stack", items: Object.freeze(["p-whc-tips", "p-wvwc-may"]) }), Object.freeze({ cls: "wf-stack", items: Object.freeze(["p-whc-week"]) })]) }),
  ]),
  // Issue #1714: the WorkSystemCalm card's layout: what is wrong across the page, then what waits and the limits beside the machines
  // and what is next, the rest of it, and what its lines open, each only while the address names it. Every write opens under the row.
  system: Object.freeze([Object.freeze({ cls: "calm", items: Object.freeze(["p-wsc-now", "p-wsc-look", Object.freeze({ cls: "nt", slotAfter: true, items: Object.freeze([Object.freeze({ cls: "nt-l", items: Object.freeze(["p-wsc-line", "p-wsc-limits"]) }), Object.freeze({ cls: "nt-l", items: Object.freeze(["p-wsc-machines", "p-wsc-next"]) })]) }), "p-wsc-rest", Object.freeze({ cls: "rg-part", items: Object.freeze(["p-wsc-health", "p-wsc-queues", "p-wsc-all"]) })]) })]),
  // Issue #1721: the WorkRunTimelineCalm card: the hours across, the picked bar beside why the next ones wait, and the rest.
  timeline: Object.freeze(["p-wrtc-chart", Object.freeze({ cls: "wf-cols wf-cols--even", items: Object.freeze([Object.freeze({ cls: "wf-stack", items: Object.freeze(["p-wrtc-one"]) }), Object.freeze({ cls: "wf-stack", items: Object.freeze(["p-wrtc-wait"]) })]) }), "p-wrtc-rest"]),
});

/**
 * What never takes effect, for Check an event (issue #1359): the console's applies reader over the page's snapshot, in the
 * words of the reader's role, or null where the console has no such reader or it threw.
 */
function neverOfPage(deps, snapshot, who) {
  try { return typeof deps.applies?.never === "function" ? deps.applies.never(snapshot, who?.role ?? "viewer") : null; } catch { return null; }
}

/**
 * Issue #1714: a read that The rest of it of System and of Fleet takes one count from, at most once in `REST_READ_KEEP_MS` for a console however
 * many tabs and ticks ask: the page is live, and neither who holds a lock nor what was refused is what it watches. A read that failed
 * is null, which the page says is not known, and is kept as long, so a Valkey that does not answer is not asked at each tick.
 */
export const REST_READ_KEEP_MS = 30_000;
const restReads = new WeakMap();
async function restRead(deps, key, now, read, wired) {
  if (!wired) return undefined;
  if (!restReads.has(deps)) restReads.set(deps, new Map());
  const kept = restReads.get(deps);
  const last = kept.get(key);
  if (last !== undefined && now >= last.at && now - last.at < REST_READ_KEEP_MS) return last.value;
  const value = (async () => { try { return (await read()) ?? null; } catch { return null; } })();
  kept.set(key, { at: now, value });
  return value;
}

/** The panel ids a layout places, in the order it draws them. */
const layoutIds = (items) => items.flatMap((it) => (typeof it === "string" ? [it] : layoutIds(it.items)));

/** What each of the Outcomes page's names may be: a test of the value, and what it says it takes. */
const plainName = (v) => /^[^\p{Cc}\p{Cf}]{1,200}$/u.test(v);
const OUTCOME_VALUES = Object.freeze({
  project: [(v) => v === "~" || PROJECT_ID_RE.test(v), "a project id, or ~ for no project"],
  repository: [(v) => OUTCOME_REPO_RE.test(v), "github: or forgejo: and a repository, owner/name"],
  trigger: [(v) => /^rule:[0-9]{1,6}$/.test(v) || (v.startsWith("cron:") && v.length > 5 && plainName(v)), "rule: and an automation's place in the file, or cron: and its schedule"],
  flow: [plainName, "a skill's name"],
  model: [plainName, "a model's name"],
  forge: [(v) => OUTCOME_KINDS.includes(v), OUTCOME_KINDS.join(" or ")],
});

/** Issue #1734: Home for who looks along, the WorkViewerCalm card's order: where the work is, the goals beside what waits for somebody else, today, and what they may see beside the week. */
const HOME_LOOKS_LAYOUT = Object.freeze([
  ...PAGE_LAYOUT.overview.slice(0, PAGE_LAYOUT.overview.indexOf("p-whc-next")), "p-whc-next", "p-whc-work",
  { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-whc-goals"] }, { cls: "wf-stack", items: ["p-whc-you"] }] },
  "p-whc-today", "p-whc-pins",
  { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-whc-week"] }, { cls: "wf-stack", items: ["p-wvwc-may", "p-whc-tips"] }] },
]);
/** The state the Zero touch cards draw, judged as each of them judges it (`zeroTouchView`, which reads its own result unchanged). */
const zeroTouchStateOf = (view) => zeroTouchView(view?.data?.zeroTouch, { role: view?.role, windowDays: view?.query?.days ?? 30, nowMs: view?.now ?? 0 }).state;
const ZERO_TOUCH_NONE_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wzc-nums"] }]);
function zeroTouchLayout(state) {
  // Tracking that has not started (issue #962) is said once, by the numbers panel alone: four more would have nothing to
  // hold but the same sentence, or a zero nobody counted. So is a report that could not be read (issue #988), and one
  // waiting for its accounting to be settled (issue #1076), whose settle that panel offers.
  if (state === "not-started" || state === "unavailable" || state === "waiting") return ZERO_TOUCH_NONE_LAYOUT;
  return PAGE_LAYOUT["zero-touch"];
}
/** Issue #1361: Fleet's five views, each a page under its own name with the row of all five over it (#1714). */
const FLEET_VIEWS = Object.freeze(["fleet", "jobs", "locks", "network", "venues"]);
/** A page's panels that stand in its head, in none of its layout's wrappers: the last at the head's end, beside its title. */
const HEAD_PANELS = Object.freeze({ "setup-talk": ["p-wfrc-way"], task: ["p-wt-head"], "project-main": ["p-wamc-head"], "projects-lists": ["p-wlc-head"], system: ["p-wsc-head"], fleet: ["p-wfc-head"], jobs: ["p-wjc-head"], host: ["p-whc-head"], run: ["p-wr-crumbs", "p-wr-title", "p-wr-acts"] });
for (const [name, layout] of Object.entries(PAGE_LAYOUT)) {
  const placed = [...layoutIds(layout), ...(Object.hasOwn(HEAD_PANELS, name) ? HEAD_PANELS[name] : [])];
  const own = PAGE_PANELS[name].map(([id]) => id);
  if (placed.length !== own.length || own.some((id) => !placed.includes(id))) throw new Error(`pages: the ${name} layout places ${placed.join(", ")}, not its panels ${own.join(", ")}`);
}

/**
 * The panel ids of a screen, in page order (for the stream's tests and the hub), then on a live screen the shell's
 * panels (issue #737): the Parked count, the projects and the health dot, which sit in the navigation above them, and the headline, under the title,
 * listed last (`SHELL_PANEL_IDS`' order) so a screen's first panel is still its first.
 */
export function panelIds(name) {
  const ids = (PAGE_PANELS[name] ?? []).map(([id]) => id);
  if (PAGES[name]?.live !== true) return ids;
  return Object.hasOwn(PAGE_HEADLINES, name) ? [...ids, ...NAV_PANEL_IDS, HEADLINE_ID] : [...ids, ...NAV_PANEL_IDS];
}

// ---- the query -------------------------------------------------------------------------------------------------------

/** The parameters each screen takes; any other refuses the request. */
const PAGE_PARAMS = Object.freeze({
  // Issue #1762: the provider a sign-in is for, and whether it is another plan of it; the list by hand, or a key in place of a plan.
  setup: ["login", "another", "by"],
  "setup-talk": ["started", "done"],
  sandboxes: ["id", "repo", "index", "ref", "host", "pin", "request", "gatewaySelect", "fromRun", "publish"],
  // Issue #1356: the timeline's query is the Timeline page's now; the overview answers 308 there with it. Home's own are
  // `week=today`, its Last 7 days on Today, and (issue #1476) `window`, its run summary's window.
  overview: ["week", "window", "kind", "since", "seen"],
  system: ["seen"],
  timeline: [...TIMELINE_QUERY_KEYS, "every", "run"],
  runs: [...RUN_FILTER_FIELDS, "before", "touched", "days", "scope"],
  outcomes: ["days", "by", "show", "part", "week", "of", ...OUTCOME_SPLITS.map(([key]) => key)],
  "zero-touch": ["days", "project", "scope"],
  run: ["id", "historyHost"],
  // Issue #1271: the last entry of the page before, which the list goes on from: all of it, or nothing.
  "kept-pages": ["before", "id", "resident", "name", "show", "project"],
  artifact: ["id", "resident", "name", "host"],
  // Issue #1313: how many days the models are compared over. On Change, the role, pool or canary its forms open on, and the digest of
  // the advice one was opened from.
  "models-all": ["days"],
  // Issue #1683: which pools the list shows, and on the page of one its name and whose version it is, the form that is open, and what
  // a new one starts from.
  models: ["days", "show"],
  "model-pool": ["name", "scope", "days", "advice", "change", "copy", "use", "versions", "remove", "new", "from", "fromScope", "share"],
  "models-edit": ["role", "scope", "add", "pool", "days", "advice", "canary", "try", "replace", "agent"],
  // Issue #1357: the view, the two filters, the lane drawn whole and the task open beside the board. Issue #1449: the words searched for.
  // Issue #1706: the goal, and the request open in Needs you.
  tasks: ["view", "project", "goal", "who", "q", "all", "open", "pick", "do"],
  // The task, whether its draft fills the answer (`open`) or the person writes their own (`own`), whether what pi changed is shown, and
  // (issue #1470) what a person pressed of a To do on the way here, on the board too: the choice its form opens with (`TODO_DO`).
  // Issue #1571: `lines` all, for every line of a proposed change. Issue #1872: `question`, the To do that choice is about.
  task: ["item", "draft", "change", "do", "lines", "question"],
  // Issue #1358: what the form is for, or the ask whose outcome the page shows. `options`: the automation the person's options were
  // set for, which they did not pick.
  "task-new": ["project", "repository", "folder", "automation", "options", "goal", "of", "ask", "draft", "plan", "tasks", "todo"],
  // Issue #1357: which page of the list; never `page`, which the event stream's own address takes.
  parked: ["project", "goal", "q", "part", "kind", "pick"],
  // Issue #1580: the fault, by its id; none, the one that is open longest.
  fault: ["id"],
  "answer-rules": ["rule"],
  insights: ["range", "project", "whatif", "flow", "runs", "paths"],
  "insights-budget-split": ["range", "project", "paths"],
  "insights-capacity": ["range", "paths"],
  "insights-breakdown": ["range", "project", "by", "whatif", "flow", "paths"],
  // Issue #1361: which machines are drawn (the WorkFleetCalm card's four filters).
  fleet: ["show", "label", "venue", "state", "version"],
  jobs: [],
  residents: ["show"],
  "resident-new": ["from", "fill"],
  resident: ["name", "question", "do"],
  // Issue #1359: its message drawn whole on Messages; on History whether its log follows (`log`) and a segment's log (`segment`).
  "resident-messages": ["name", "message"],
  "resident-history": ["name", "log", "segment"],
  "resident-edit": ["name"],
  host: ["name"],
  "host-disk": ["name"],
  "host-settings": ["name"],
  "host-retire": ["name"],
  // The new machine's name, which a person types.
  "host-add": ["name", "by", "for"],
  upgrade: [],
  venues: ["name"],
  locks: ["lock"],
  // Issue #1416: how the refused hosts are grouped, whether every row is drawn, and the list open to change. Never a host.
  network: ["by", "rows", "list"],
  // Issue #1717: the words of its own search; a setting's form is on Defaults for every job (`defaultsAddressOf`).
  config: ["q"],
  // Issue #1362: the machine whose settings are shown, the one form that is open, and what is searched for (#1722).
  "settings-defaults": ["host", "change", "window", "limit", "find"],
  "settings-notifications": ["host", "change", "said"],
  "settings-integrations": ["add"],
  "settings-credentials": [],
  // Issue #1792: the machine to copy now, the copy to go back to (its machine and its id), or the machine whose folder is set.
  "settings-backup": ["now", "back", "copy", "folder"],
  secrets: [],
  // Issue #1293 (PR 4): the host whose settings the Deployment environment card changes (this console's own by default).
  connections: ["host", "forge", "endpoint", "file"],
  "connections-subscriptions": [],
  // Issue #1756: the login whose steps it opens, by its machine and id, or an agent's for its jobs (issue #1870).
  "connections-sign-in": ["host", "connection", "agent"],
  "connections-mcp": [],
  updates: [],
  devices: [],
  project: ["id"],
  // Issue #1709: a project with no council draws the form of its first one where it is asked for.
  "project-council": ["id", "give"],
  "project-answers": ["id"],
  "project-health": ["id"],
  "project-money": ["id"],
  "project-kinds": ["id"],
  "project-secrets": ["id"],
  "project-repositories": ["id"],
  // Issue #1674: Map, one state or one project, the goals whose subgoals are open, one kind of what happened or all of it, and the form that is open.
  // Issue #1912: and what a link fills in of a new goal (`GOAL_LINK_FIELDS`).
  goals: ["view", "show", "project", "open", "rows", "news", "all", "form", "helps", ...GOAL_LINK_FIELDS],
  goal: ["id", "form", "all"],
  // Issue #1259: the Projects section.
  projects: ["all"],
  "project-new": [],
  // Issue #1363: the timeline's project filter, Only what is blocked or parked, and its range.
  "projects-timeline": ["project", "only", "range"],
  "projects-lists": ["id"],
  // Issue #1363: and one of its own views, or one that waits to be adopted, drawn alone.
  "project-home": ["id"],
  "project-views": ["id", "view", "proposal", "form", "rows"],
  "project-roadmap": ["id", "repo", "view", "range", "rows"],
  // Issue #1363: an item of the roadmap, by its reference, written into the path after its project.
  "project-roadmap-item": ["id", "item"],
  // Issue #1363: the newest update of a project's roadmap, by the project alone: no older update's snapshot or plan is kept.
  "project-roadmap-update": ["id"],
  "project-runs": ["id", "before", "outcome"],
  // Issue #1355: the skill open beside the list, and which of two with one name.
  "project-skills": ["id", "skill", "of"],
  // Issue #1317: the form that is open, and which answer, note or kept answer it is of.
  "project-knowledge": ["id", "open", "of"],
  // Issue #1668: the week that is open, how many weeks stand on the page, and the form that is open with the part it is of.
  "project-progress": ["id", "week", "range", "open", "of"],
  // Issue #1719: `of` the automation whose repository is open, where the project has more than one, and a draft's own choice.
  "project-main": ["id", "of", "draft"],
  // Issue #1240: the council drawn, by its own id; none, the project's latest.
  council: ["id", "run"],
  // Issue #1359: the list's filter by kind (`AUTOMATION_FILTERS`) and by project.
  automation: ["kind", "project"],
  trigger: ["index", "change"],
  // Issue #1359: one automation's tabs; its Tasks tab shows its open tasks or all of them, as lanes or a list.
  "trigger-tasks": ["index", "show", "as"],
  "trigger-edit": ["index", "pick", "pool"],
  "trigger-merging": ["index"],
  "trigger-history": ["index"],
  "trigger-check": [],
  // Issue #1359: the map's view (`map`, `list` or `drawn`), the rule selected by its triggers-file index, full paths, and the project
  // whose runs and money it counts, as the Flows map took it.
  "automation-map": ["view", "paths", "select", "project"],
  // Issue #1359: a watch's form with one source filled in, and the learning form with one dispatcher.
  "trigger-add": ["recipe", "starts", "draft", "from", "source", "dispatcher"],
  watch: ["rule"],
  "watch-board": ["rule", "finding"],
  dispatchers: ["id", "wf"],
  audit: [...AUDIT_PARAMS],
  // Issue #1191: one of the person's conversations.
  chat: ["conv"],
  // Issue #1792: the kind shown, and one from outside that is being filled in.
  starters: ["kind", "from"],
  starter: ["name"],
});

/** The most parameters, and the longest value, a query may carry before anything looks at what they say. */
export const QUERY_LIMITS = Object.freeze({ params: 16, valueLength: 256 });

/** Issue #1912: what is wrong with each field a link fills in of a new goal, as the goal's own rules and the form's bounds say it. */
const GOAL_LINK_PROBLEMS = Object.freeze({
  name: goalNameProblem, day: goalDayProblem,
  // The form has one line for it, and a browser would take the break out without a word.
  why: (value) => (/[\r\n\t]/.test(value) ? "must be on one line" : goalWhyProblem(value)),
  label: (value) => (value.trim() === "" || value.length > GOAL_LABEL_TYPED_MAX ? `must be 1 to ${GOAL_LABEL_TYPED_MAX} characters` : taskLabelProblem(value)),
});

/** A runs cursor: millis, a whole number (`readRunsPage`'s `before`). */
const RUNS_BEFORE_RE = /^\d{1,16}$/;

/** `searchParams` as a URLSearchParams, or null for something that is not a query. */
function asParams(searchParams) {
  if (searchParams instanceof URLSearchParams) return searchParams;
  if (searchParams === null || searchParams === undefined) return new URLSearchParams();
  if (typeof searchParams === "string") return new URLSearchParams(searchParams);
  if (typeof searchParams === "object") {
    const out = new URLSearchParams();
    for (const [k, v] of Object.entries(searchParams)) {
      if (typeof v !== "string") return null;
      out.append(k, v);
    }
    return out;
  }
  return null;
}

/** Issue #1470: the `do` of an address that opens a To do's form (`TODO_DO`), `{ do }`, `{}` without one, or its refusal, never echoing it. */
const todoDoOf = (value) => (value === null ? {} : TODO_DO.includes(value) ? { do: value } : { refusal: `do must be one of ${TODO_DO.join(", ")}` });

/**
 * Judge a screen's query: `{ query }` (frozen) or `{ refusal }` (a sentence naming the parameter and its rule).
 *
 *   - runs: the filter (`parseRunFilter`) and `before` (a cursor in millis); `{ filter, before }`.
 *   - run: `id`, required, in the read model's run-id charset; `{ id }`.
 *   - insights: `range`, one of 7d, 30d, mtd, default 30d; `whatif` (`<provider>/<model>`, `WHATIF_MODEL_RE`) and `flow`
 *     (the skill-name charset), together or not at all; `paths`, only `full`; `{ range, whatif, flow, paths }`, each
 *     absent one null. `paths=full` is ACCEPTED from anyone, and honoured for an operator alone (`insightsFullPaths`).
 *   - timeline (issue #737, the overview's until issue #1356, which takes none now): the grouping, `rows`, one of `TIMELINE_ROWS`; its window, `zoom`, a key of
 *     `HOURS_ZOOMS`; its project filter, `project`, a project id (`PROJECT_ID_RE`); and (issue #1721) `every=1`, each run on its own line,
 *     and `run`, the bar that was picked; `{ rows, zoom, project }`, each absent one null, the other two there where they were sent (the timeline's default). Closed values, so the timeline is never handed one it refuses.
 *   - audit: `before` (an audit position, `YYYY-MM:<line>`, `readConsoleAudit`'s cursor), `who`, `role`, `action`,
 *     `outcome`, `q` and `seq` (not with `before`), each judged by `audit-view.mjs` `parseAuditQuery`; `{ before, who,
 *     role, action, outcome, q, seq }`, each absent one null.
 *   - every other screen: no parameter at all; `{}`.
 *
 * Bounded first: at most `QUERY_LIMITS.params` parameters, each value at most `QUERY_LIMITS.valueLength` characters (New
 * automation's `draft`, `CHAT_DRAFT_MAX`), and a parameter the screen does not take refuses, as does one given twice.
 */
export function parsePageQuery(name, searchParams) {
  if (typeof name !== "string" || !Object.hasOwn(PAGES, name)) return { refusal: "there is no such page on this console" };
  const params = asParams(searchParams);
  if (params === null) return { refusal: "the query is not readable" };
  if (BECAUSE_RUN_PAGES.includes(name) && params.has("becauseRun")) {
    const source = params.get("becauseRun");
    if (params.getAll("becauseRun").length !== 1 || !/^[A-Za-z0-9._:-]{1,200}$/.test(source ?? "")) return { refusal: "becauseRun must be one retained run id" };
    const rest = new URLSearchParams(params); rest.delete("becauseRun");
    const parsed = parsePageQuery(name, rest);
    return parsed.refusal ? parsed : { query: Object.freeze({ ...parsed.query, becauseRun: source }) };
  }
  const allowed = PAGE_PARAMS[name];
  let n = 0;
  for (const [key, value] of params) {
    n += 1;
    if (n > QUERY_LIMITS.params) return { refusal: `a query carries at most ${QUERY_LIMITS.params} parameters` };
    // The key is checked against the screen's own list before it is named, so a refusal never echoes a stranger's key.
    if (!allowed.includes(key)) return { refusal: allowed.length === 0 ? `the ${name} page takes no query parameters` : `the ${name} page takes only ${allowed.join(", ")}` };
    // A draft of New automation (issue #1359) carries a form's fields, a schedule's task among them, so it has a bound of its own.
    // What a link fills in of a goal (issue #1912) is held to the goal's own bounds below, the longest of them here.
    const most = name === "trigger-add" && key === "draft" ? CHAT_DRAFT_MAX : name === "goals" && GOAL_LINK_FIELDS.includes(key) ? GOAL_WHY_MAX : QUERY_LIMITS.valueLength;
    if (value.length > most) return { refusal: `${key} is longer than ${most} characters` };
  }
  for (const key of allowed) if (params.getAll(key).length > 1) return { refusal: `${key} is given more than once` };
  const one = (key) => {
    const v = params.get(key);
    return v === null || v === "" ? null : v;
  };
  switch (name) {
    case "sandboxes": {
      if (params.has("gatewaySelect")) {
        if (params.get("gatewaySelect") !== "1" || !WORKER_NAME_RE.test(params.get("host") ?? "") || [...params.keys()].some((key) => !["gatewaySelect", "host"].includes(key))) return { refusal: "gatewaySelect must be 1 with one valid host and no other fields" };
        return { query: Object.freeze({ gatewaySelect: true, host: params.get("host") }) };
      }
      const id = one("id"), repo = one("repo"), rawIndex = one("index"), ref = one("ref") ?? "HEAD", host = one("host"), pin = one("pin") ?? "0", request = one("request");
      const fromRun = one("fromRun");
      if (params.has("fromRun") && (fromRun === null || !RUN_ID_RE.test(fromRun))) return { refusal: "fromRun must name one run id" };
      if (id !== null && !RUN_ID_RE.test(id)) return { refusal: "id must be a sandbox or run id" };
      if (repo !== null && (!/^[A-Za-z0-9._/-]{1,200}$/.test(repo) || repo.split("/").some((part) => !part || part === "." || part === ".."))) return { refusal: "repo must be a repository path" };
      if (rawIndex !== null && !/^(?:0|[1-9]\d{0,5})$/.test(rawIndex)) return { refusal: "index must be a triggers-file index" };
      if (host !== null && !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name" };
      if (!ref || ref.length > 200 || /[\x00-\x20\x7f]/.test(ref) || ref.startsWith("-")) return { refusal: "ref must be a branch, tag, full SHA or pr:number without spaces or control bytes" };
      if (!["0", "1"].includes(pin)) return { refusal: "pin must be 0 or 1" };
      if (request !== null && !/^sb-[0-9a-f]{32}$/.test(request)) return { refusal: "request must be a sandbox preparation id" };
      // Issue #1360: the port typed on an opened workspace, as typed: the page says why one is no port. It is of one workspace on
      // one host, never of whichever host keeps the id.
      const publish = one("publish");
      if (publish !== null && (id === null || host === null)) return { refusal: "publish goes with one id and one host" };
      if (publish !== null && (publish.length > PORT_TEXT_MAX || /[\x00-\x1f\x7f]/.test(publish))) return { refusal: "publish must be a port, or host:container" };
      return { query: Object.freeze({ id, repo, index: rawIndex === null ? null : Number(rawIndex), ref, host, pin: pin === "1", request, ...(fromRun ? { fromRun } : {}), ...(publish === null ? {} : { publish }) }) };
    }
    case "automation": {
      // Issue #1359: the list narrowed to a kind and a project. The Triggers list's own kinds, which its old address carries here,
      // are the kinds they are of: a schedule's, and every forge's as On the forge.
      const raw = one("kind") ?? "all";
      const kind = raw === "label" || raw === "comment" || raw === "pull_request" || raw === "issue" || raw === "after_merge" ? "forge" : raw;
      if (!AUTOMATION_FILTERS.some(([key]) => key === kind)) return { refusal: `kind must be one of ${AUTOMATION_FILTERS.map(([key]) => key).join(", ")}` };
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id" };
      return { query: Object.freeze({ kind, ...(project === null ? {} : { project }) }) };
    }
    case "trigger":
    case "trigger-tasks":
    case "trigger-edit":
    case "trigger-merging":
    case "trigger-history": {
      const index = one("index");
      if (index === null || !/^(?:0|[1-9]\d{0,5})$/.test(index)) return { refusal: "index must be a triggers-file index" };
      // Issue #1683: which way of its model is open, and the pool another page offered it.
      const pick = name === "trigger-edit" ? one("pick") : null, pool = name === "trigger-edit" ? one("pool") : null;
      if (pick !== null && !["one", "role", "shared", "own"].includes(pick)) return { refusal: "pick must be one, role, shared or own" };
      if (pool !== null && !isModelPoolName(pool)) return { refusal: "pool must be a pool's name" };
      // Issue #1710: which of its models' changes stands open on its own page.
      const change = name === "trigger" ? one("change") : null;
      if (change !== null && !["weights", "pool"].includes(change)) return { refusal: "change must be weights or pool" };
      if (name !== "trigger-tasks") return { query: Object.freeze({ index: Number(index), ...(change === null ? {} : { change }), ...(pick === null ? {} : { pick }), ...(pool === null ? {} : { pool }) }) };
      const show = one("show");
      if (show !== null && !AUTOMATION_TASKS_SHOW.includes(show)) return { refusal: `show must be one of ${AUTOMATION_TASKS_SHOW.join(", ")}` };
      const as = one("as");
      if (as !== null && !AUTOMATION_TASKS_AS.includes(as)) return { refusal: `as must be one of ${AUTOMATION_TASKS_AS.join(", ")}` };
      return { query: Object.freeze({ index: Number(index), ...(show === null || show === "open" ? {} : { show }), ...(as === null || as === "lanes" ? {} : { as }) }) };
    }
    case "config": {
      const q = one("q")?.trim() ?? "";
      if ([...q].length > SEARCH_MAX) return { refusal: `q must be at most ${SEARCH_MAX} characters` };
      return { query: Object.freeze(q === "" ? {} : { q }) };
    }
    // Issue #1362: the machine, and the one form that is open: a setting by its key, or a window or limit by its row (from 1) or "add".
    case "settings-defaults":
    case "settings-notifications": {
      const host = one("host"), change = one("change"), row = (at) => at === null || at === "add" || /^[1-9][0-9]{0,2}$/.test(at);
      if (host !== null && !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name (letters, digits, '.', '_', '-', at most 64 characters)" };
      if (change !== null && !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(change)) return { refusal: "change must be a setting's name" };
      const defaults = name === "settings-defaults", window = defaults ? one("window") : null, limit = defaults ? one("limit") : null, find = defaults ? one("find")?.trim() : null;
      const said = name === "settings-notifications" ? one("said") : null;
      if (said !== null && !WORKER_NAME_RE.test(said)) return { refusal: "said must be a worker name (letters, digits, '.', '_', '-', at most 64 characters)" };
      if (!row(window) || !row(limit)) return { refusal: "window and limit must be a row's number, or add" };
      if (find && (find.length > 64 || /[\u0000-\u001f\u007f]/.test(find))) return { refusal: "find must be at most 64 characters, on one line" };
      return { query: Object.freeze({ ...(host === null ? {} : { host }), ...(change === null ? {} : { change }), ...(window === null ? {} : { window }), ...(limit === null ? {} : { limit }), ...(find ? { find } : {}), ...(said === null ? {} : { said }) }) };
    }
    case "settings-backup": {
      const now = one("now"), back = one("back"), copy = one("copy"), folder = one("folder");
      for (const host of [now, back, folder]) if (host !== null && !WORKER_NAME_RE.test(host)) return { refusal: "a machine must be a worker name (letters, digits, '.', '_', '-', at most 64 characters)" };
      if ((copy === null) !== (back === null) || (copy !== null && !BACKUP_ID_RE.test(copy))) return { refusal: "back and copy name a machine and one of its copies, both of them" };
      return { query: Object.freeze({ ...(now === null ? {} : { now }), ...(back === null ? {} : { back, copy }), ...(folder === null ? {} : { folder }) }) };
    }
    case "settings-integrations": {
      const add = one("add");
      if (add !== null && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(add)) return { refusal: "add must be an integration's name" };
      return { query: Object.freeze(add === null ? {} : { add }) };
    }
    case "connections": {
      const host = one("host");
      if (host !== null && !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name (letters, digits, '.', '_', '-', at most 64 characters)" };
      // Issue #1362: the one form that is open: the forge to connect, the endpoint to change, the global file to write.
      const forge = one("forge"), endpoint = one("endpoint"), file = one("file");
      if (forge !== null && !["gitlab", "forgejo", "azure"].includes(forge)) return { refusal: "forge must be gitlab, forgejo or azure" };
      if (endpoint !== null && !/^(?:model|private)(?:\.[a-z0-9-]{1,32})?$/.test(endpoint)) return { refusal: "endpoint must be model or private, or one of them, a dot and an endpoint's name" };
      if (file !== null && !/^(?:persona|models|skill(?:\.[a-z0-9][a-z0-9-]{0,63})?)$/.test(file)) return { refusal: "file must be persona, models or skill, or skill, a dot and a skill's name" };
      return { query: Object.freeze({ ...(host === null ? {} : { host }), ...(forge === null ? {} : { forge }), ...(endpoint === null ? {} : { endpoint }), ...(file === null ? {} : { file }) }) };
    }
    // Issue #1361: Fleet's filters, each held to its own rule; one that no machine has now draws "None matches", never a refusal.
    case "system": {
      const times = lastHereIn(one, ["seen"]);
      return times.refusal ? times : { query: Object.freeze(times) };
    }
    case "fleet": {
      const show = one("show"), label = one("label"), venue = one("venue"), state = one("state"), version = one("version");
      if (show !== null && show !== "" && !Object.hasOwn(SHOWS, show)) return { refusal: `show must be one of ${Object.keys(SHOWS).join(", ")}` };
      if (label !== null && label !== "" && !isRequirableLabel(label)) return { refusal: "label must be a machine's label" };
      if (venue !== null && venue !== "" && !/^[a-z][a-z0-9-]{0,31}$/.test(venue)) return { refusal: "venue must be a venue's name" };
      if (state !== null && state !== "" && !Object.hasOwn(MACHINE_STATES, state)) return { refusal: `state must be one of ${Object.keys(MACHINE_STATES).join(", ")}` };
      if (version !== null && version !== "" && !/^[0-9A-Za-z][0-9A-Za-z.+-]{0,63}$/.test(version)) return { refusal: "version must be a release" };
      return { query: Object.freeze(Object.fromEntries(Object.entries({ show, label, venue, state, version }).filter(([, value]) => value !== null && value !== ""))) };
    }
    case "fault": {
      const id = one("id");
      if (id !== null && faultId(id) === null) return { refusal: "id must name a fault" };
      return { query: Object.freeze(id === null ? {} : { id }) };
    }
    case "locks": {
      const lock = one("lock");
      if (lock !== null && !LOCK_NAME_RE.test(lock)) return { refusal: "lock must be a lock's name" };
      return { query: Object.freeze(lock === null ? {} : { lock }) };
    }
    case "network": {
      const by = one("by"), rows = one("rows"), listed = one("list");
      if (by !== null && !["project", "automation"].includes(by)) return { refusal: "by must be project or automation" };
      if (rows !== null && rows !== "all") return { refusal: "rows must be all" };
      if (listed !== null && !LIST_KEY_RE.test(listed)) return { refusal: "list must be everyone, project- and a project's id, or automation- and its row" };
      return { query: Object.freeze({ ...(by === null ? {} : { by }), ...(rows === null ? {} : { rows }), ...(listed === null ? {} : { list: listed }) }) };
    }
    case "venues": {
      const value = one("name");
      if (value !== null && !BACKEND_NAMES.includes(value)) return { refusal: `name must be one of ${BACKEND_NAMES.join(", ")}` };
      return { query: Object.freeze(value === null ? {} : { name: value }) };
    }
    case "setup": {
      const login = one("login"), another = one("another"), by = one("by");
      if (login !== null && !SETUP_LOGIN_CHOICES.includes(login)) return { refusal: `login must be one of ${SETUP_LOGIN_CHOICES.join(", ")}` };
      if (another !== null && (another !== "1" || login === null)) return { refusal: "another must be 1, beside a login" };
      if (by !== null && !["hand", "key"].includes(by)) return { refusal: "by must be hand or key" };
      return { query: Object.freeze({ ...(login === null ? {} : { login }), ...(another === null ? {} : { another }), ...(by === null ? {} : { by }) }) };
    }
    case "setup-talk": {
      const started = one("started"), done = one("done");
      if (started !== null && !WORK_ITEM_RE.test(started)) return { refusal: "started must be the reference of a task (github:acme/web#12), with the # written %23" };
      if (done !== null && done !== "1") return { refusal: "done must be 1" };
      return { query: Object.freeze({ ...(started === null ? {} : { started }), ...(done === null ? {} : { done }) }) };
    }
    case "host-add": {
      const value = one("name"), by = one("by"), whose = one("for");
      if (by !== null && by !== "hand") return { refusal: "by must be hand" };
      if (whose !== null && !machineName(whose)) return { refusal: "for must be a machine's name" };
      if (value !== null && value.trim() !== "" && !machineName(value.trim())) return { refusal: "name must be 1 to 64 letters, digits, dots, dashes and underscores, start with a letter or a digit and not end in .json or .log" };
      return { query: Object.freeze({ ...(value === null || value.trim() === "" ? {} : { name: value.trim() }), ...(by === null ? {} : { by }), ...(whose === null ? {} : { for: whose }) }) };
    }
    case "host":
    case "host-disk":
    case "host-retire":
    case "host-settings": {
      const value = one("name");
      if (value === null) return { refusal: `the ${name} page needs ?name=` };
      if (!WORKER_NAME_RE.test(value)) return { refusal: "name must be a worker name (letters, digits, '.', '_', '-', at most 64 characters)" };
      return { query: Object.freeze({ name: value }) };
    }
    case "connections-sign-in": {
      const host = one("host"), connection = one("connection"), agent = one("agent");
      if (host === null && connection === null && agent === null) return { query: Object.freeze({}) };
      if (agent !== null) {
        if (host === null || connection !== null) return { refusal: "the sign-in page names an agent by its host and its name, and no login beside it" };
        if (!WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name" };
        if (agent === DEFAULT_AGENT || !agentOpen(agent)) return { refusal: "agent must be one that is not pi and that runs jobs" };
        return { query: Object.freeze({ host, agent }) };
      }
      if (host === null || connection === null) return { refusal: "the sign-in page names a login by its host and its connection, both" };
      if (!WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name" };
      if (!connectionName(connection)) return { refusal: "connection must be a login's id" };
      return { query: Object.freeze({ host, connection }) };
    }
    case "chat": {
      // Issue #1191: one of the person's conversations, by the id the chat service made, or none for a new one.
      const conv = one("conv");
      if (conv !== null && !/^[a-z0-9][a-z0-9-]{7,63}$/.test(conv)) return { refusal: "conv must be a conversation's id" };
      return { query: Object.freeze(conv === null ? {} : { conv }) };
    }
    case "kept-pages": {
      const raw = one("before"), id = one("id"), resident = one("resident"), file = one("name"), show = one("show"), project = one("project");
      if (show !== null && !Object.hasOwn(KEPT_SHOWS, show)) return { refusal: `show must be one of ${Object.keys(KEPT_SHOWS).join(", ")}` };
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project's id" };
      const narrow = { ...(show === null ? {} : { show }), ...(project === null ? {} : { project }) };
      if (raw === null && id === null && resident === null && file === null) return { query: Object.freeze({ after: null, ...narrow }) };
      if (raw === null || file === null || (id === null) === (resident === null)) return { refusal: "the kept pages list goes on from one file: before, name, and id or resident" };
      if (!RUNS_BEFORE_RE.test(raw) || !(Number(raw) <= 8.64e15)) return { refusal: "before must be a whole number of milliseconds" };
      if (id !== null && !RUN_ID_RE.test(id)) return { refusal: "id must be a run id" };
      if (resident !== null && residentNameRefusal(resident) !== null) return { refusal: residentNameRefusal(resident) };
      if (!ARTIFACT_NAME_RE.test(file)) return { refusal: "name must be a kept file's name" };
      return { query: Object.freeze({ after: Object.freeze({ at: new Date(Number(raw)).toISOString(), ...(id !== null ? { run: id } : { resident }), name: file }), ...narrow }) };
    }
    case "artifact": {
      // Issue #1192: `/api/artifact`'s own query (one run id or one resident, one file name, at most one host), each
      // held to its rule before any read, so the frame's address this page draws is one the route takes.
      const id = one("id"), resident = one("resident"), file = one("name"), host = one("host");
      if ((id === null) === (resident === null)) return { refusal: "the artifact page names one run (?id=) or one resident (?resident=)" };
      if (id !== null && !RUN_ID_RE.test(id)) return { refusal: "id must be a run id" };
      if (resident !== null && residentNameRefusal(resident) !== null) return { refusal: residentNameRefusal(resident) };
      if (file === null || !ARTIFACT_NAME_RE.test(file)) return { refusal: "name must be a kept file's name" };
      if (host !== null && !WORKER_NAME_RE.test(host)) return { refusal: "host must be a worker name" };
      return { query: Object.freeze({ ...(id !== null ? { id } : { resident }), name: file, host }) };
    }
    case "starters": {
      const kind = one("kind"), from = one("from")?.trim() ?? null;
      if (kind !== null && !STARTER_KINDS.some(([key]) => key === kind)) return { refusal: `kind must be one of ${STARTER_KINDS.map(([key]) => key).join(", ")}` };
      if (from !== null && (from === "" || from.length > 400 || /[\s\u0000-\u001f\u007f]/.test(from))) return { refusal: "from must be folder: and a path, or github: with a repository and a commit, without spaces" };
      return { query: Object.freeze({ ...(kind === null ? {} : { kind }), ...(from === null ? {} : { from }) }) };
    }
    case "starter": {
      // Issue #1193: a built-in starter's name, the format's own rule; one that names no starter is the page's own empty card.
      const value = one("name");
      if (value === null) return { refusal: "the starter page needs ?name=" };
      if (!/^[a-z][a-z0-9-]{1,23}$/.test(value)) return { refusal: "name must be a starter's name" };
      return { query: Object.freeze({ name: value }) };
    }
    case "residents": {
      // Issue #1792: those that run, those that do not, or those whose state is not known.
      const show = one("show");
      if (show !== null && (show === "all" || !ALWAYS_ON_KINDS.some(([key]) => key === show))) return { refusal: `show must be one of ${ALWAYS_ON_KINDS.slice(1).map(([key]) => key).join(", ")}` };
      return { query: Object.freeze(show === null ? {} : { show }) };
    }
    case "answer-rules": {
      // Issue #1792: the rule the page is of, where a deployment has more than one.
      const rule = params.get("rule");
      if (rule !== null && !ANSWER_ID_RE.test(rule)) return { refusal: "rule must be an answer rule's id" };
      return { query: Object.freeze(rule === null ? {} : { rule }) };
    }
    case "resident-new": {
      // Issue #1359: a desk from a starter (`from=starter`), or what is filled in opened to change (`fill=1`).
      const from = one("from"), fill = one("fill");
      if (from !== null && from !== "starter") return { refusal: "from must be starter" };
      if (fill !== null && fill !== "1") return { refusal: "fill must be 1" };
      return { query: Object.freeze({ ...(from !== null ? { from } : {}), ...(fill !== null ? { fill } : {}) }) };
    }
    case "resident":
    case "resident-messages":
    case "resident-history":
    case "resident-edit": {
      // Issue #1136: the worker's name rule, before any read: a name that is no resident's name is refused here, and one
      // the triggers file does not hold is the page's own 404.
      const value = one("name");
      if (value === null) return { refusal: "the resident page needs ?name=" };
      const why = residentNameRefusal(value);
      if (why !== null) return { refusal: why };
      // Issue #1166: one of its questions to draw whole (its record's id), where every other is cut.
      const question = one("question");
      if (question !== null && !/^[a-f0-9]{64}$/.test(question)) return { refusal: "question must be a question's id" };
      // Issue #1266: one of its messages to draw whole (its id), where every other past the panel's share is cut.
      const message = one("message");
      if (message !== null && !/^[0-9a-f]{32}$/.test(message)) return { refusal: "message must be a message's id" };
      // Issue #1359: History's log follows as it comes, or holds still; and one segment's log, by its number.
      const log = one("log");
      if (log !== null && log !== "follow" && log !== "hold") return { refusal: "log must be follow or hold" };
      const segment = one("segment");
      if (segment !== null && !/^[1-9][0-9]{0,15}$/.test(segment)) return { refusal: "segment must be a segment's number" };
      // Issue #1462: what a person pressed of its To do on the way here (`TODO_DO`), with the question it is about.
      const todo = name === "resident" ? todoDoOf(one("do")) : {};
      if (todo.refusal) return { refusal: todo.refusal };
      return { query: Object.freeze({ name: value, ...(question !== null ? { question } : {}), ...(message !== null ? { message } : {}), ...(log !== null ? { log } : {}), ...(segment !== null ? { segment: Number(segment) } : {}), ...todo }) };
    }
    case "watch":
    case "watch-board": return parseWatchQuery(params, { board: name === "watch-board" });
    case "dispatchers": {
      // Issue #1097, read since #789: the dispatcher a link chooses and, on a workflow dispatcher's page, one workflow; since
      // #1359 none named is every dispatcher. The worker's id rules, before any read.
      const id = one("id"), wf = one("wf");
      if (id !== null && !/^[a-z][a-z0-9-]{0,47}$/.test(id)) return { refusal: "id must be a dispatcher id" };
      if (wf !== null && (id === null || !/^[a-f0-9]{32}$/.test(wf))) return { refusal: "wf must be a workflow id, beside its dispatcher's id" };
      return { query: Object.freeze({ id, wf }) };
    }
    case "outcomes": {
      // Issue #1308: the window, the split, the number whose runs are listed, a page of them, and what the page is narrowed to. Each
      // a closed form, and a refusal names what is taken, never what was sent.
      const days = one("days");
      if (days !== null && !OUTCOME_DAYS.map(String).includes(days)) return { refusal: `days must be one of ${OUTCOME_DAYS.join(", ")}` };
      const by = one("by");
      if (by !== null && !OUTCOME_SPLITS.some(([key]) => key === by)) return { refusal: `by must be one of ${OUTCOME_SPLITS.map(([key]) => key).join(", ")}` };
      const show = one("show");
      if (show !== null && !Object.hasOwn(OUTCOME_SHOWS, show)) return { refusal: `show must be one of ${Object.keys(OUTCOME_SHOWS).join(", ")}` };
      const part = one("part");
      if (part !== null && !/^[1-9][0-9]{0,4}$/.test(part)) return { refusal: "part must be a page of the list, from 1" };
      // Issue #1572: whose week, where the page is narrowed to no project, and which: a Monday, or the one that is not over.
      const week = one("week"), of = one("of");
      if (week !== null && week !== WEEK_NOW && weekOf(week, "UTC") === null) return { refusal: `week must be ${WEEK_NOW}, or a Monday as a date` };
      if (of !== null && !PROJECT_ID_RE.test(of)) return { refusal: "of must be a project id" };
      const narrowed = {};
      for (const [key] of OUTCOME_SPLITS) {
        const value = one(key);
        if (value === null) continue;
        if (!OUTCOME_VALUES[key][0](value)) return { refusal: `${key} must be ${OUTCOME_VALUES[key][1]}` };
        narrowed[key] = value;
      }
      return { query: Object.freeze({ days: Number(days ?? OUTCOME_DAYS[0]), ...(by === null ? {} : { by }), ...(week === null ? {} : { week }), ...(of === null ? {} : { of }), ...(show === null ? {} : { show }), ...(part === null || part === "1" ? {} : { part: Number(part) }), ...narrowed }) };
    }
    case "zero-touch": {
      const days = one("days") ?? "30";
      if (!["7", "30", "90"].includes(days)) return { refusal: "days must be one of 7, 30, 90" };
      const project = one("project");
      if (project !== null && project !== "~" && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id or ~ for no project" };
      const scope = one("scope");
      if (scope !== null && !/^[a-f0-9]{64}$/.test(scope)) return { refusal: "scope must be an opaque scope id" };
      return { query: Object.freeze({ days: Number(days), project, scope }) };
    }
    case "runs": {
      const touched = one("touched");
      if (touched !== null && touched !== "1") return { refusal: "touched must be 1 or left out" };
      const missingProject = touched === "1" && one("project") === "~";
      const runParams = missingProject ? new URLSearchParams(params) : params;
      if (missingProject) runParams.delete("project");
      const f = parseRunFilter(runParams);
      if (f.refusal) return { refusal: f.refusal };
      const days = one("days") ?? "30";
      const scope = one("scope");
      if (!["7", "30", "90"].includes(days)) return { refusal: "days must be one of 7, 30, 90" };
      if (scope !== null && !/^[a-f0-9]{64}$/.test(scope)) return { refusal: "scope must be an opaque scope id" };
      if (touched === null && (one("days") !== null || scope !== null)) return { refusal: "days and scope require touched=1 on Runs" };
      const raw = one("before");
      let before = null;
      if (raw !== null) {
        if (!RUNS_BEFORE_RE.test(raw) || !Number.isSafeInteger(Number(raw))) return { refusal: "before must be a whole number of milliseconds" };
        before = Number(raw);
      }
      return { query: Object.freeze({ filter: touched ? Object.freeze({ ...f.filter, ...(missingProject ? { project: "~" } : {}), touched, days, ...(scope ? { scope } : {}) }) : f.filter, before }) };
    }
    case "project-roadmap": {
      // Issue #1254: a project's roadmap by its id, and the repository filter, a member as projects.json spells it.
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const repo = one("repo");
      if (repo !== null && !ROADMAP_MEMBER_RE.test(repo)) return { refusal: "repo must be one of the project's repositories, such as github:acme/web" };
      const shown = one("view");
      if (shown !== null && shown !== "lanes" && shown !== "timeline") return { refusal: "view must be lanes or timeline" };
      // Issue #1363: the timeline's range, two weeks around today; none, the whole roadmap.
      const range = one("range");
      if (range !== null && range !== "2w" && range !== "all") return { refusal: "range must be 2w or all" };
      // Issue #1254: a view named in the address overrides the project's default (`roadmap-view`); none, the default.
      // Issue #1674: every goal's row and every item of it, where the page draws the first of them.
      const rows = one("rows");
      if (rows !== null && rows !== "all") return { refusal: "rows must be all" };
      return { query: Object.freeze({ id, ...(repo !== null ? { repo } : {}), ...(shown !== null ? { view: shown } : {}), ...(range !== null ? { range } : {}), ...(rows !== null ? { rows } : {}) }) };
    }
    case "project-roadmap-item": {
      // Issue #1363: a project's id and an item's reference as the roadmap spells it (its case kept: a roadmap keeps the
      // member's spelling), each one segment of the address.
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const item = one("item");
      if (item === null || !ROADMAP_REF_RE.test(item)) return { refusal: "an item is named by its forge, repository and number (github:acme/web#12, gitlab:acme/web!3), written as one part of the address" };
      return { query: Object.freeze({ id, item }) };
    }
    case "project-roadmap-update": {
      // Issue #1363: the newest update of a project's roadmap, by the project's id.
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      return { query: Object.freeze({ id }) };
    }
    case "goals": {
      const view = one("view");
      if (view !== null && view !== "map") return { refusal: "view must be map or left out" };
      // Issue #1723: Reached became Completed and Proven. What was reached by its parts is proven, so an address from before shows those.
      const show = one("show") === "reached" ? "proven" : one("show");
      if (show !== null && !GOAL_FILTERS.includes(show)) return { refusal: `show must be one of ${GOAL_FILTERS.join(", ")}` };
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const open = one("open");
      const ids = open === null || open === "none" ? [] : open.split(",");
      if (ids.length > 100 || !ids.every(isGoalId)) return { refusal: "open must be none, or the ids of goals with commas between them" };
      const rows = one("rows");
      if (rows !== null && rows !== "all") return { refusal: "rows must be all or left out" };
      const news = one("news");
      if (news !== null && !Object.hasOwn(NEWS_FILTERS, news)) return { refusal: `news must be one of ${Object.keys(NEWS_FILTERS).join(", ")}` };
      const all = one("all");
      if (all !== null && all !== "1") return { refusal: "all must be 1 or left out" };
      const form = one("form");
      if (form !== null && form !== "new" && !GOALS_PI_FORMS.includes(form)) return { refusal: `form must be new, ${GOALS_PI_FORMS.join(", ")} or left out` };
      // Issue #1723: a new goal that helps the one whose page it was asked on.
      const helps = one("helps");
      if (helps !== null && !isGoalId(helps)) return { refusal: "helps must be a goal's id" };
      // Issue #1912: what a link fills in, held to what a goal may hold. A day that has gone by is the form's to say: this has no clock.
      const filled = {};
      for (const key of GOAL_LINK_FIELDS) {
        const value = one(key);
        if (value === null) continue;
        if (form !== "new") return { refusal: `${key} goes with form=new` };
        const why = GOAL_LINK_PROBLEMS[key](value);
        if (why !== null) return { refusal: `${key} ${why}` };
        filled[key] = value.trim();
      }
      return { query: Object.freeze({ ...filled, ...(view === null ? {} : { view }), ...(show === null ? {} : { show }), ...(project === null ? {} : { project }), ...(open === null ? {} : { open: ids }), ...(rows === null ? {} : { rows }), ...(news === null ? {} : { news }), ...(helps === null ? {} : { helps }), ...(all === null ? {} : { all: true }), ...(form === null ? {} : { form }) }) };
    }
    case "goal": {
      const id = one("id");
      if (!isGoalId(id)) return { refusal: "id must be a goal's id" };
      const form = one("form");
      if (form !== null && !GOAL_FORMS.includes(form)) return { refusal: `form must be one of ${GOAL_FORMS.join(", ")}` };
      const all = one("all");
      if (all !== null && all !== "1") return { refusal: "all must be 1 or left out" };
      return { query: Object.freeze({ id, ...(form === null ? {} : { form }), ...(all === null ? {} : { all: true }) }) };
    }
    case "projects": {
      // Issue #1708: more projects than one page shows, all of them.
      const all = one("all");
      if (all !== null && all !== "1") return { refusal: "all must be 1 or left out" };
      return { query: Object.freeze(all === null ? {} : { all: true }) };
    }
    case "projects-timeline": {
      // Issue #1363: one project's items alone, by its id; only what is blocked or parked; two weeks around today. None, all of it.
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const only = one("only");
      if (only !== null && only !== "stuck") return { refusal: "only must be stuck or left out" };
      const range = one("range");
      if (range !== null && range !== "2w" && range !== "all") return { refusal: "range must be 2w or all" };
      return { query: Object.freeze({ ...(project !== null ? { project } : {}), ...(only !== null ? { only } : {}), ...(range !== null ? { range } : {}) }) };
    }
    case "projects-lists": {
      // Central lists: the list drawn whole, by its id (the project id's rule); none, the first.
      const id = one("id");
      if (id !== null && !isListId(id)) return { refusal: "id must be a list id (lowercase letters, digits and '-', at most 32 characters)" };
      return { query: Object.freeze(id === null ? {} : { id }) };
    }
    case "council": {
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const run = one("run");
      if (run !== null && !COUNCIL_ID_RE.test(run)) return { refusal: "run must be a council's id" };
      return { query: Object.freeze({ id, ...(run === null ? {} : { run }) }) };
    }
    case "project-skills": {
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const skill = one("skill");
      if (skill !== null && !SKILL_NAME_RE.test(skill)) return { refusal: "skill must be a skill's name (lowercase letters, digits, '-' and '_', at most 64 characters)" };
      const of = one("of");
      if (of !== null && (skill === null || !/^[0-9a-f]{12}$/.test(of))) return { refusal: "of must be a row of the skills page, and goes with skill" };
      return { query: Object.freeze({ id, ...(skill === null ? {} : { skill }), ...(of === null ? {} : { of }) }) };
    }
    case "project-knowledge": {
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const open = one("open");
      if (open !== null && !["add", "note", "answer", "kept"].includes(open)) return { refusal: "open must be add, note, answer or kept" };
      const of = one("of");
      if ((of === null) !== (open === null || open === "add") || (of !== null && !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(of))) return { refusal: "of must be the id of the note or the answer that open names, and goes with it" };
      return { query: Object.freeze({ id, ...(open === null ? {} : { open }), ...(of === null ? {} : { of }) }) };
    }
    case "project-main": {
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const of = one("of");
      if (of !== null && !/^[a-zA-Z0-9](?:[a-zA-Z0-9_-]{0,62}[a-zA-Z0-9])?$/.test(of)) return { refusal: "of must be the name of an After a merge automation" };
      const draft = one("draft");
      if (draft !== null && !["open", "own"].includes(draft)) return { refusal: "draft must be open or own" };
      return { query: Object.freeze({ id, ...(of === null ? {} : { of }), ...(draft === null ? {} : { draft }) }) };
    }
    case "project-progress": {
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const week = one("week");
      if (week !== null && weekOf(week, "UTC") === null) return { refusal: "week must be a Monday, written YYYY-MM-DD" };
      const range = one("range");
      if (range !== null && range !== "year") return { refusal: "range must be year or left out" };
      const open = one("open");
      if (open !== null && !["add", "part", "proposed", "repair"].includes(open)) return { refusal: "open must be add, part, proposed or repair" };
      const of = one("of");
      if ((of === null) !== (open !== "part") || (of !== null && !PART_ID_RE.test(of))) return { refusal: "of must be the id of the part that open names, and goes with it" };
      return { query: Object.freeze({ id, ...(week === null ? {} : { week }), ...(range === null ? {} : { range }), ...(open === null ? {} : { open }), ...(of === null ? {} : { of }) }) };
    }
    case "project-views": {
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const view = one("view");
      if (view !== null && !isProjectViewId(view) && view !== PROJECT_VIEW_DEFAULT_ID) return { refusal: "view must be the name of one of the project's views" };
      const proposal = one("proposal");
      const form = one("form");
      if (proposal !== null && (view !== null || form !== null || !/^[0-9a-f]{16}$/.test(proposal))) return { refusal: "proposal must be the key of a view that waits to be adopted, without view or form" };
      if (form !== null && viewFormOf(form) === null) return { refusal: "form must be a source and a shape it can be drawn as, such as work.table" };
      const rows = one("rows");
      if (rows !== null && (rows !== "all" || proposal !== null || form !== null)) return { refusal: "rows must be all, for a view" };
      return { query: Object.freeze({ id, ...(view === null ? {} : { view }), ...(proposal === null ? {} : { proposal }), ...(form === null ? {} : { form }), ...(rows === null ? {} : { rows }) }) };
    }
    case "project-home":
    case "project-runs": {
      // Issue #1259: a project's Overview and its runs take its id as its settings page does, and its runs a cursor too.
      const id = one("id");
      if (id === null || !PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      if (name === "project-home") return { query: Object.freeze({ id }) };
      const raw = one("before");
      if (raw !== null && (!RUNS_BEFORE_RE.test(raw) || !Number.isSafeInteger(Number(raw)))) return { refusal: "before must be a whole number of milliseconds" };
      // Issue #1792: and how they ended, which its list narrows by.
      const outcome = one("outcome");
      if (outcome !== null && !OUTCOME_KEYS.includes(outcome)) return { refusal: `outcome must be one of ${OUTCOME_KEYS.join(", ")}` };
      return { query: Object.freeze({ id, filter: Object.freeze({ project: id, ...(outcome === null ? {} : { outcome }) }), before: raw === null ? null : Number(raw) }) };
    }
    case "project": case "project-council": case "project-answers": case "project-health": case "project-money": case "project-kinds": case "project-secrets": case "project-repositories": {
      const id = one("id");
      if (id === null) return { refusal: "the project page needs ?id= with a project id" };
      if (!PROJECT_ID_RE.test(id)) return { refusal: "id must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const give = name === "project-council" ? one("give") : null;
      if (give !== null && give !== "1") return { refusal: "give must be 1" };
      return { query: Object.freeze({ id, ...(give === null ? {} : { give }) }) };
    }
    case "run": {
      const id = one("id");
      if (id === null) return { refusal: "the run page needs ?id= with a run's job id" };
      if (!RUN_ID_RE.test(id)) return { refusal: "id must be a run id (letters, digits and . _ : -, at most 200 characters)" };
      const historyHost = one("historyHost");
      if (historyHost !== null && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(historyHost)) return { refusal: "historyHost must be a host name" };
      return { query: Object.freeze({ id, ...(historyHost ? { historyHost } : {}) }) };
    }
    case "insights-budget-split":
    case "insights-capacity":
    case "insights-breakdown":
    case "insights": {
      const range = one("range") ?? INSIGHTS_DEFAULT_RANGE;
      if (!INSIGHTS_RANGES.includes(range)) return { refusal: `range must be one of ${INSIGHTS_RANGES.join(", ")}` };
      const whatif = one("whatif");
      const flow = one("flow");
      if (name === "insights-breakdown" && (whatif === null) !== (flow === null)) return { refusal: "whatif and flow go together: give both or neither" };
      if (flow !== null && whatif === null) return { refusal: "flow must be given with whatif and a model" };
      if (whatif !== null && !WHATIF_MODEL_RE.test(whatif)) return { refusal: "whatif must be a provider/model id" };
      if (flow !== null && !WHATIF_FLOW_RE.test(flow)) return { refusal: "flow must be a flow name (lowercase letters, digits, '_' and '-', at most 64 characters)" };
      const paths = one("paths");
      if (paths !== null && paths !== "full") return { refusal: "paths must be full (or left out for folder names)" };
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const runs = one("runs");
      if (runs !== null && !["24h", "week"].includes(runs)) return { refusal: "runs must be 24h or week" };
      const by = one("by");
      if (by !== null && !BREAKDOWN_WAYS.includes(by)) return { refusal: `by must be one of ${BREAKDOWN_WAYS.join(", ")}` };
      const query = { range, paths };
      for (const [key, value] of Object.entries({ project, whatif, flow, runs, ...(by === null ? {} : { by }) })) if (allowed.includes(key)) query[key] = value;
      return { query: Object.freeze(query) };
    }
    case "models":
    case "models-all":
    case "model-pool":
    case "models-edit": {
      // Issues #1361 and #1313: each a closed form, and a refusal names what is taken, never what was sent.
      const query = {};
      const takes = (key, re, words) => {
        const value = one(key);
        if (value === null) return null;
        if (!re.test(value)) return words;
        query[key] = value;
        return null;
      };
      const wrong = takes("days", new RegExp(`^(?:${COMPARISON_DAYS.join("|")})$`), `days must be ${COMPARISON_DAYS.join(" or ")}`)
        ?? takes("role", /^[a-z][a-z0-9_-]{0,31}$/, "role must be a model role's name") ?? takes("scope", PROJECT_ID_RE, "scope must be default or a project id")
        ?? takes("add", /^1$/, "add must be 1") ?? takes("pool", /^(?:0|[1-9]\d{0,5})$/, "pool must be a triggers-file index")
        ?? takes("advice", /^[a-f0-9]{64}$/, "advice must be a comparison's digest") ?? takes("canary", /^[a-f0-9]{64}$/, "canary must be a canary's digest") ?? takes("try", /^[a-f0-9]{64}$/, "try must be a canary's digest") ?? takes("replace", { test: (value) => splitModelEntry(value) !== null }, "replace must be a model, provider/name")
        ?? takes("agent", { test: (value) => Object.hasOwn(MODEL_AGENT_NAMES, value) }, "agent must be a provider another agent can run");
      if (wrong !== null) return { refusal: wrong };
      if (name === "models" || name === "model-pool") {
        const pool = "a model pool's name", index = /^(?:0|[1-9]\d{0,5})$/;
        const off = takes("show", PROJECT_ID_RE, "show must be all, every, unused, own or a project id")
          ?? takes("name", MODEL_POOL_NAME_RE, `name must be ${pool}`) ?? takes("from", MODEL_POOL_NAME_RE, `from must be ${pool}`) ?? takes("fromScope", PROJECT_ID_RE, "fromScope must be default or a project id")
          ?? takes("change", /^(?:weights|models)$/, "change must be weights or models") ?? takes("copy", index, "copy must be a triggers-file index") ?? takes("share", index, "share must be a triggers-file index")
          ?? takes("use", /^1$/, "use must be 1") ?? takes("versions", /^1$/, "versions must be 1") ?? takes("remove", /^1$/, "remove must be 1") ?? takes("new", /^1$/, "new must be 1");
        if (off !== null) return { refusal: off };
      }
      return { query: Object.freeze(query) };
    }
    case "automation-map": {
      // Issue #1359: one window, the last 30 days, so no range; a rule is selected by its index in the file, as on the Flows map.
      const paths = one("paths");
      if (paths !== null && paths !== "full") return { refusal: "paths must be full (or left out for folder names)" };
      const mode = one("view");
      if (mode !== null && !["map", "list", "drawn"].includes(mode)) return { refusal: "view must be map, list or drawn" };
      const select = one("select");
      if (select !== null && !/^(?:0|[1-9]\d{0,5})$/.test(select)) return { refusal: "select must be a triggers-file index" };
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      return { query: Object.freeze({ paths, view: mode, select, project }) };
    }

    case "timeline": {
      // Issue #737 (the overview's until #1356): the timeline's three, each a closed value. The refusal names the parameter and what it takes, never
      // what was sent.
      const rows = one("rows");
      if (rows !== null && !TIMELINE_ROWS.includes(rows)) return { refusal: `rows must be one of ${TIMELINE_ROWS.join(", ")}` };
      const zoom = one("zoom");
      if (zoom !== null && !Object.hasOwn(HOURS_ZOOMS, zoom)) return { refusal: `zoom must be one of ${Object.keys(HOURS_ZOOMS).join(", ")}` };
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const rawAnchor = one("anchor");
      if (rawAnchor !== null && (!/^\d{1,16}$/.test(rawAnchor) || !Number.isSafeInteger(Number(rawAnchor)) || Number(rawAnchor) < 86_400_000 || Number(rawAnchor) > 253402214400000)) return { refusal: "anchor must be an instant in milliseconds" };
      const every = one("every");
      if (params.has("every") && every !== "1") return { refusal: "every must be 1" };
      const run = one("run");
      if (params.has("run") && (run === null || !RUN_ID_RE.test(run))) return { refusal: "run must be a run's id" };
      return { query: Object.freeze({ rows, zoom, project, ...(rawAnchor !== null ? { anchor: Number(rawAnchor) } : {}), ...(every !== null ? { every: true } : {}), ...(run !== null ? { run } : {}) }) };
    }
    case "trigger-add": {
      const recipe = one("recipe");
      if (params.has("recipe") && (recipe === null || !Object.hasOwn(TRIGGER_RECIPES, recipe))) return { refusal: `recipe must be one of ${Object.keys(TRIGGER_RECIPES).join(", ")}` };
      // Issue #1359: which kind New automation draws, each at its own address (the WorkAutomationEdit card's `?starts=`).
      const starts = one("starts");
      if (starts !== null && !NEW_KINDS.some(([k]) => k === starts)) return { refusal: `starts must be one of ${NEW_KINDS.map(([k]) => k).join(", ")}` };
      // The Assistant's proposal of a new automation, as its card opens this page (the owner's decision 2): form values, never a write.
      let draft = null;
      if (params.has("draft")) {
        const raw = one("draft");
        try {
          draft = raw !== null && raw.length <= CHAT_DRAFT_MAX ? draftOf(JSON.parse(raw)) : null;
        } catch {
          draft = null;
        }
        if (draft === null) return { refusal: `draft must be a new automation's fields as JSON, at most ${CHAT_DRAFT_MAX} characters, of ${DRAFT_FIELDS.join(", ")}` };
      }
      // The card that proposed it, its conversation and call, read back in the person's own conversation (`draftCardRead`).
      const from = one("from");
      if (params.has("from") && (draft === null || from === null || !CHAT_FILL_FROM.test(from))) return { refusal: "from must name a card of the Assistant, its conversation and call, beside a draft" };
      // Issue #1359: the source a watch's form changes, and the learning automation the learning form changes, each by its id.
      const source = one("source");
      if (params.has("source") && (source === null || starts !== "watch" || !WATCH_FORM_ID_RE.test(source))) return { refusal: "source must be a watch source's id, beside starts=watch" };
      const dispatcher = one("dispatcher");
      if (params.has("dispatcher") && (dispatcher === null || starts !== "learning" || !DISPATCHER_ID_RE.test(dispatcher))) return { refusal: "dispatcher must be a learning automation's id, beside starts=learning" };
      // A draft is a new automation's: it never names a value the file holds, so it never fills a change of one.
      if (draft !== null && (source !== null || dispatcher !== null)) return { refusal: "a draft fills a new automation, never beside source or dispatcher" };
      return { query: Object.freeze({ ...(recipe === null ? {} : { recipe }), ...(starts === null ? {} : { starts }), ...(draft === null ? {} : { draft }), ...(from === null ? {} : { from }), ...(source === null ? {} : { source }), ...(dispatcher === null ? {} : { dispatcher }) }) };
    }
    case "audit":
      // Issue #737: the audit page's own parser (audit-view.mjs) judges every parameter, the cursor exactly as
      // `readConsoleAudit` takes it, so a refused cursor or filter never reaches a read.
      return parseAuditQuery(params);
    case "overview": {
      const week = one("week");
      if (week !== null && week !== "today") return { refusal: "week must be today, or not given for the last 7 days" };
      // Issue #1476: the run summary's window, Home's own name for it, since a timeline's `zoom` on Home opens the Timeline (#1356).
      const runsWindow = one("window");
      if (runsWindow !== null && !HOME_RUNS_ZOOMS.includes(runsWindow)) return { refusal: `window must be one of ${HOME_RUNS_ZOOMS.join(", ")}` };
      const kind = one("kind");
      if (kind !== null && !Object.hasOwn(NEED_GROUPS, kind)) return { refusal: `kind must be one of ${Object.keys(NEED_GROUPS).join(", ")}` };
      const times = lastHereIn(one, ["since", "seen"]);
      if (times.refusal) return times;
      return { query: Object.freeze({ ...(week === null ? {} : { week }), ...(runsWindow === null ? {} : { window: runsWindow }), ...(kind === null ? {} : { kind }), ...times }) };
    }
    case "tasks": {
      // Issue #1357: closed values, a project id and an item's reference, each refused by its rule and never echoed.
      const view = one("view");
      if (view !== null && !TASK_VIEWS.includes(view)) return { refusal: `view must be one of ${TASK_VIEWS.join(", ")}` };
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const picks = needPicksOf(one);
      if (picks.refusal) return picks;
      const who = one("who");
      if (who !== null && !TASK_WHO.includes(who)) return { refusal: `who must be one of ${TASK_WHO.join(", ")}` };
      const all = one("all");
      if (all !== null && !WORK_LANES.includes(all)) return { refusal: `all must be one of ${WORK_LANES.join(", ")}` };
      const open = one("open")?.toLowerCase() ?? null;
      if (open !== null && !WORK_ITEM_RE.test(open)) return { refusal: "open must be a task's reference, its forge, repository and number (github:acme/web#12), with the # written %23" };
      const act = todoDoOf(one("do"));
      if (act?.refusal) return act;
      const found = searchWords(one("q"));
      if (found.refusal) return found;
      return { query: Object.freeze({ ...(view === "list" ? { view } : {}), ...(project === null ? {} : { project }), ...picks, ...(who === null ? {} : { who }), ...(found.words === null ? {} : { q: found.words }), ...(all === null ? {} : { all }), ...(open === null ? {} : { open }), ...act }) };
    }
    case "task": {
      // Issue #1357: the item as one path segment, decoded by the address table, and refused by its rule.
      const item = one("item")?.toLowerCase() ?? null;
      if (item === null || !WORK_ITEM_RE.test(item)) return { refusal: "a task is named by its forge, repository and number (github:acme/web#12), or by its project and number where pi-dispatch keeps it (local:ops#15), written as one part of the address" };
      const draft = one("draft");
      if (draft !== null && draft !== "open" && draft !== "own") return { refusal: "draft must be one of open, own" };
      const change = one("change");
      if (change !== null && change !== "1") return { refusal: "change must be 1, or left out" };
      const lines = one("lines");
      if (lines !== null && lines !== "all") return { refusal: "lines must be all, or left out" };
      const act = todoDoOf(one("do"));
      if (act?.refusal) return act;
      // Issue #1872: which To do a choice is about, where more than one stands on the task.
      const question = one("question");
      if (question !== null && !/^[a-f0-9]{64}$/.test(question)) return { refusal: "question must be a To do's id (64 of 0-9 and a-f), as its links on the page have it" };
      return { query: Object.freeze({ item, ...(lines === null ? {} : { lines }), ...(draft === null ? {} : { draft }), ...(change === null ? {} : { change: true }), ...act, ...(question === null ? {} : { question }) }) };
    }
    case "task-new": {
      // Issue #1358: a project id, a member as projects.json spells one, a trigger's row as its page numbers it, the goal tab
      // and an ask's id; each refused by its rule and never echoed.
      const ask = one("ask");
      if (ask !== null && !/^[a-f0-9]{16}$/.test(ask)) return { refusal: "ask must be a new task's id (16 of 0-9 and a-f)" };
      const draft = one("draft");
      if (draft !== null && !/^[a-f0-9]{16}$/.test(draft)) return { refusal: "draft must be the id of a draft (16 of 0-9 and a-f)" };
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const repository = one("repository");
      if (repository !== null && !ROADMAP_MEMBER_RE.test(repository)) return { refusal: "repository must be a project's repository, its forge before it (github:acme/web)" };
      const folder = one("folder");
      if (folder !== null && !/^[1-9]\d{0,2}$/.test(folder)) return { refusal: "folder must be the place of one of the project's folders, from 1" };
      const automation = one("automation");
      if (automation !== null && !/^[1-9]\d{0,3}$/.test(automation)) return { refusal: "automation must be a trigger's row, as its page numbers it, from 1" };
      const options = one("options");
      if (options !== null && !/^[1-9]\d{0,3}$/.test(options)) return { refusal: "options must be a trigger's row, as its page numbers it, from 1" };
      const goal = one("goal");
      if (goal !== null && goal !== "1") return { refusal: "goal must be 1, or left out" };
      // Issue #1724: the goal its tasks are for, where Plan its tasks opened it.
      const of = one("of");
      if (of !== null && (!isGoalId(of) || goal === null)) return { refusal: "of must be a goal's id, with goal=1" };
      // Issue #1310: a goal's plan by its id, on its project; and how many task rows its form shows at first.
      const plan = one("plan");
      if (plan !== null && (!/^[a-f0-9]{16}$/.test(plan) || goal === null || project === null)) return { refusal: "plan must be a plan's id (16 of 0-9 and a-f), with goal=1 and its project" };
      const tasks = one("tasks");
      if (tasks !== null && !/^[1-8]$/.test(tasks)) return { refusal: "tasks must be how many tasks the form shows, 1 to 8" };
      // Issue #1860: the To do a person makes a task of, by its id and no word of it.
      const todo = one("todo");
      if (todo !== null && (!/^[a-f0-9]{64}$/.test(todo) && todoFieldOf(todo) === null || goal !== null)) return { refusal: "todo must be a To do's id (64 of 0-9 and a-f), or that, a colon and the number it was asked at, without goal" };
      return { query: Object.freeze({ ...(todo === null ? {} : { todo }), ...(plan === null ? {} : { plan }), ...(of === null ? {} : { of }), ...(tasks === null ? {} : { tasks: Number(tasks) }), ...(project === null ? {} : { project }), ...(repository === null ? {} : { repository }), ...(folder === null ? {} : { folder: Number(folder) - 1 }), ...(automation === null ? {} : { automation: Number(automation) - 1 }), ...(options === null ? {} : { options: Number(options) - 1 }), ...(goal === null ? {} : { goal: true }), ...(ask === null ? {} : { ask }), ...(draft === null ? {} : { draft }) }) };
    }
    case "parked": {
      const part = one("part");
      if (part !== null && !/^[1-9][0-9]{0,3}$/.test(part)) return { refusal: "part must be a page of the list, from 1" };
      const kind = one("kind");
      if (kind !== null && !Object.hasOwn(NEED_GROUPS, kind)) return { refusal: `kind must be one of ${Object.keys(NEED_GROUPS).join(", ")}` };
      const project = one("project");
      if (project !== null && !PROJECT_ID_RE.test(project)) return { refusal: "project must be a project id (lowercase letters, digits and '-', at most 32 characters)" };
      const picks = needPicksOf(one);
      if (picks.refusal) return picks;
      const found = searchWords(one("q"));
      if (found.refusal) return found;
      return { query: Object.freeze({ ...(project === null ? {} : { project }), ...picks, ...(found.words === null ? {} : { q: found.words }), ...(part === null || part === "1" ? {} : { part: Number(part) }), ...(kind === null ? {} : { kind }) }) };
    }
    default:
      return { query: Object.freeze({}) };
  }
}

/** Issue #1706: the goal a list is narrowed to, and the request open in Needs you, off a request's parameters: `{ goal?, pick? }`, or `{ refusal }`. */
function needPicksOf(one) {
  const goal = one("goal");
  if (goal !== null && goal !== "none" && !isGoalId(goal)) return { refusal: "goal must be a goal's id, or none for what is for no goal" };
  const pick = one("pick");
  if (pick !== null && !/^[a-f0-9]{12}$/.test(pick)) return { refusal: "pick must be a request's key (12 of 0-9 and a-f), as its line on the page has it" };
  return { ...(goal === null ? {} : { goal }), ...(pick === null ? {} : { pick }) };
}

/**
 * A parsed query as the canonical query string (no leading `?`): what a live page carries in `data-query` for the
 * script to reopen its stream with, and what the stream's `page=` request passes back through `parsePageQuery`.
 */
export function pageQueryString(name, query) {
  const p = new URLSearchParams();
  const q = query ?? {};
  if (name === "outcomes") for (const k of PAGE_PARAMS.outcomes) if (q[k] !== undefined && q[k] !== null) p.set(k, String(q[k]));
  if (name === "zero-touch") {
    p.set("days", String(q.days ?? 30));
    if (q.project) p.set("project", q.project);
    if (q.scope) p.set("scope", q.scope);
  }
  // Issue #1792: Reload keeps the rule, the kind, the form or the part its address names.
  if (["answer-rules", "starters", "resident-new", "settings-backup"].includes(name)) for (const k of PAGE_PARAMS[name]) if (q[k] !== undefined && q[k] !== null && q[k] !== false) p.set(k, q[k] === true ? "1" : String(q[k]));
  // Issue #1762: the live page reads as this address does, or its first update takes the sign-in steps away.
  if (name === "setup" || name === "setup-talk") for (const k of PAGE_PARAMS[name]) if (q[k] !== undefined && q[k] !== null) p.set(k, String(q[k]));
  if (name === "trigger-add" && q.recipe) p.set("recipe", q.recipe);
  if (name === "trigger-add" && q.starts) p.set("starts", q.starts);
  if (name === "trigger-add" && q.draft) p.set("draft", JSON.stringify(q.draft));
  if (name === "trigger-add" && q.from) p.set("from", q.from);
  if (name === "trigger-add" && q.source) p.set("source", q.source);
  if (name === "trigger-add" && q.dispatcher) p.set("dispatcher", q.dispatcher);
  // Home's week and its run summary's window, so a live page's reconnect keeps both (issue #1476).
  if (name === "overview") for (const k of ["week", "window", "kind"]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
  if (LOOK_PAGES.includes(name)) for (const k of ["since", "seen"]) if (Number.isSafeInteger(q[k])) p.set(k, String(q[k]));
  if (name === "task") {
    for (const k of PAGE_PARAMS.task) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
    if (q.change === true) p.set("change", "1");
  }
  if (name === "task-new") {
    for (const k of ["project", "repository", "of", "ask", "draft", "plan", "todo"]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
    for (const k of ["folder", "automation", "options"]) if (Number.isSafeInteger(q[k])) p.set(k, String(q[k] + 1));
    if (q.goal === true) p.set("goal", "1");
    if (Number.isSafeInteger(q.tasks)) p.set("tasks", String(q.tasks));
  }
  if (name === "tasks" || name === "parked") for (const k of PAGE_PARAMS[name]) if ((typeof q[k] === "string" && q[k] !== "") || Number.isSafeInteger(q[k])) p.set(k, String(q[k]));
  if (TRIGGER_PAGES.includes(name) && Number.isSafeInteger(q.index)) p.set("index", String(q.index));
  if (name === "trigger-tasks") for (const k of ["show", "as"]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
  if (name === "sandboxes") {
    if (q.gatewaySelect) return new URLSearchParams({ gatewaySelect: "1", host: q.host }).toString();
    if (q.fromRun) p.set("fromRun", q.fromRun);
    for (const k of ["id", "repo", "index", "ref", "host", "request", "publish"]) if (q[k] !== null && q[k] !== undefined) p.set(k, String(q[k]));
    if (q.pin) p.set("pin", "1");
  }
  if (name === "automation") {
    if (q.kind && q.kind !== "all") p.set("kind", q.kind);
    if (q.project) p.set("project", q.project);
  }
  if (name === "watch" || name === "watch-board") {
    for (const k of ["rule", "finding"]) if (q[k]) p.set(k, q[k]);
  } else if (name === "project-roadmap") {
    // Issue #1254: a project's roadmap keeps its project and its repository filter.
    if (q.id) p.set("id", q.id);
    if (q.repo) p.set("repo", q.repo);
    if (q.view === "timeline" || q.view === "lanes") p.set("view", q.view);
    if (q.range === "2w" || q.range === "all") p.set("range", q.range);
    if (q.rows === "all") p.set("rows", "all");
  } else if (name === "project-roadmap-item") {
    // Issue #1363: its project and its item, which the address writes into its path.
    for (const k of PAGE_PARAMS["project-roadmap-item"]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
  } else if (name === "project-roadmap-update") {
    // Issue #1363: an update's page keeps its project.
    if (q.id) p.set("id", q.id);
  } else if (name === "projects-timeline") {
    // Issue #1363: the timeline keeps its project filter, what it shows and its range.
    if (q.project) p.set("project", q.project);
    if (q.only === "stuck") p.set("only", "stuck");
    if (q.range === "2w" || q.range === "all") p.set("range", q.range);
  } else if (name === "goals" || name === "goal") {
    for (const [k, v] of Object.entries(goalQuery(q))) if (PAGE_PARAMS[name].includes(k)) p.set(k, v);
  } else if (name === "council") {
    for (const k of PAGE_PARAMS.council) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
  } else if (name === "project-skills") {
    for (const k of PAGE_PARAMS["project-skills"]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
  } else if (name === "project-knowledge" || name === "project-progress" || name === "project-main" || name === "project-views") {
    for (const k of PAGE_PARAMS[name]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
  } else if (name === "project-runs") {
    // Issue #1259: a project's runs keep their project, how they ended and their cursor, so Reload on an older page stays there.
    if (q.id) p.set("id", q.id);
    if (q.filter?.outcome !== undefined) p.set("outcome", q.filter.outcome);
    if (q.before !== null && q.before !== undefined) p.set("before", String(q.before));
  } else if (name === "runs") {
    for (const k of [...RUN_FILTER_FIELDS, "touched", "days", "scope"]) if (q.filter?.[k] !== undefined) p.set(k, q.filter[k]);
    if (q.before !== null && q.before !== undefined) p.set("before", String(q.before));
  } else if (name === "resident-history" && q.name) {
    // Issue #1359: History keeps whether its log holds still and the segment it opened, so the live stream asks for the same.
    p.set("name", q.name);
    if (q.log) p.set("log", q.log);
    if (Number.isSafeInteger(q.segment)) p.set("segment", String(q.segment));
  } else if (["host-add", "fleet", "locks", "network", "config", "settings-defaults", "settings-notifications", "settings-integrations", "residents"].includes(name)) {
    for (const k of PAGE_PARAMS[name]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
  } else if ((MACHINE_PAGES.includes(name) || name === "venues" || RESIDENT_PAGES.includes(name) || name === "starter") && q.name) p.set("name", q.name);
  else if (["run", ...PROJECT_SETTINGS_PAGES, "project-home", "project-runs", "projects-lists", "fault"].includes(name) && q.id) { p.set("id", q.id); if (q.give) p.set("give", q.give); }
  else if (name === "chat" && q.conv) p.set("conv", q.conv);
  else if (name === "dispatchers") {
    if (q.id) p.set("id", q.id);
    if (q.wf) p.set("wf", q.wf);
  }
  else if (name === "kept-pages") {
    if (q.after) {
      p.set("before", String(Date.parse(q.after.at)));
      p.set(q.after.run === undefined ? "resident" : "id", q.after.run ?? q.after.resident);
      p.set("name", q.after.name);
    }
    if (q.show) p.set("show", q.show);
    if (q.project) p.set("project", q.project);
  }
  else if (name === "artifact") {
    // Issue #1192: the subject, the file and the host, in /api/artifact's own order.
    if (q.id) p.set("id", q.id);
    if (q.resident) p.set("resident", q.resident);
    if (q.name) p.set("name", q.name);
    if (q.host) p.set("host", q.host);
  }
  else if (name.startsWith("insights") || name === "automation-map") {
    for (const k of PAGE_PARAMS[name]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
  }
  else if (name === "audit") return auditQueryString(q);
  else if (name === "timeline") {
    for (const k of ["rows", "zoom", "project", "run"]) if (typeof q[k] === "string" && q[k] !== "") p.set(k, q[k]);
    if (Number.isSafeInteger(q.anchor)) p.set("anchor", String(q.anchor));
    if (q.every === true) p.set("every", "1");
  }
  return p.toString();
}

/**
 * The query screen `name`'s DATA is read with (issue #737), for the live hub, which reads each screen once per tick
 * for each distinct data query (`live.mjs` `dataQueryOf`) and draws each stream with its own whole query. The
 * Timeline page's query (the overview's until issue #1356) only chooses how the same snapshot is drawn (the grouping,
 * window and project), so its data query is `{}` for them: one read per tick however many groupings are open, where its whole
 * query would read the snapshot once for each. Issue #1721: seven days and a time of a person's own read runs the snapshot does not hold,
 * and a picked bar the steps of its run, so those three are in it. Every other screen reads what its query names, so its data query is its
 * query.
 */
export function dataQueryOf(name, query) {
  if (name === "timeline") return Object.freeze({ ...(query?.zoom === "7d" || Number.isSafeInteger(query?.anchor) ? { zoom: query.zoom } : {}), ...(Number.isSafeInteger(query?.anchor) ? { anchor: query.anchor } : {}), ...(query?.run ? { run: query.run } : {}) });
  // Home's run summary's window (issue #1476) chooses how the same snapshot is drawn too, so Home's streams on any window read
  // once a tick; its week chooses what is read (`weekSpend`), so it stays.
  // When its reader was last here (#1724) chooses what is said of it as well, on System too.
  if (LOOK_PAGES.includes(name) && query && ["window", "since", "seen"].some((key) => Object.hasOwn(query, key))) {
    const { window: _drawnOnly, since: _said, seen: _seen, ...read } = query;
    return Object.freeze(read);
  }
  // Issue #1360: a port typed on Sandboxes only chooses what is said of a workspace that is read already.
  if (name === "sandboxes" && query && Object.hasOwn(query, "publish")) {
    const { publish: _saidOnly, ...read } = query;
    return Object.freeze(read);
  }
  return query;
}

// ---- where a sign-in lands ------------------------------------------------------------------------------------------

/** The longest return path accepted: a page path and a query within `QUERY_LIMITS`, with room to spare. */
export const RETURN_PATH_MAX = 1024;
/** The same for Goals, whose address may hold a whole new goal (issue #1912): a name, a sentence and a label, each letter of some languages nine characters there. */
export const GOALS_RETURN_PATH_MAX = 4096;

/**
 * The page a one-time sign-in link returns to (issue #708: `login/code#<code>&next=/runs`), or null for anything that
 * is not one of THIS console's own pages. The `next` value arrives from a link anyone could have written, so it is an
 * open redirect unless it is held to the console's own pages: a string of at most `RETURN_PATH_MAX` characters (Goals: `GOALS_RETURN_PATH_MAX`),
 * starting with exactly one `/` (`//evil` is a scheme-relative URL to another host), no backslash (a browser reads
 * `/\evil` as `//evil`), no control byte, no fragment, that parses to this origin, whose path is a `PAGES` path, and
 * whose query passes that page's own `parsePageQuery`. `/login` and `/login/code` are not pages, so a link cannot loop
 * back into sign-in. Returns the path and query as given (`/run?id=a.b`), since the page parser accepted them.
 *
 * Since issue #882 a run's short link is one too (`/run/acme/web/12`, `run-path.mjs`), with no query, its path as
 * `parseRunPath` reads it: signing in from a short link lands on the run it opens.
 */
export function returnPathOf(raw) {
  if (typeof raw !== "string" || raw === "" || raw.length > (/^\/goals(?:\?|$)/.test(raw) ? GOALS_RETURN_PATH_MAX : RETURN_PATH_MAX)) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\") || raw.includes("#") || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  let url;
  try {
    url = new URL(raw, "http://console.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "http://console.invalid") return null;
  // Issue #1259: a sign-in link written before the console moved names an old address; it returns to the page that
  // moved, as the old address's 308 would take it, held to that page's rules like any other.
  if (Object.hasOwn(OLD_ADDRESSES, url.pathname)) {
    // A part it names on the new page is left out: a return path carries no fragment.
    const moved = newAddressOf(url.pathname, url.searchParams)?.split("#")[0] ?? null;
    return moved === null || moved.length > RETURN_PATH_MAX || Object.hasOwn(OLD_ADDRESSES, new URL(moved, "http://console.invalid").pathname) ? null : returnPathOf(moved);
  }
  // Issue #1356: the overview with the timeline's query returns to the Timeline page, as its 308 would take it.
  if (url.pathname === PAGE_PATHS.overview) {
    const moved = timelineAddressOf(url.searchParams);
    if (moved !== null) return moved.length > RETURN_PATH_MAX ? null : returnPathOf(moved);
  }
  // Issue #1722: and Settings with a setting's form open returns to it on Defaults for every job.
  if (url.pathname === PAGE_PATHS.config) {
    const moved = defaultsAddressOf(url.searchParams);
    if (moved !== null) return moved.length > RETURN_PATH_MAX ? null : returnPathOf(moved);
  }
  const page = pageOfPath(url.pathname, url.searchParams);
  // Issue #1449: a search typed when the session had ended is made again after the sign-in; the server judges its words.
  if (page === null && url.pathname === SEARCH_PATH) return `${SEARCH_PATH}${url.search}`;
  if (page === null) return url.pathname.startsWith(RUN_PATH_PREFIX) && url.search === "" && !parseRunPath(url.pathname).refusal ? url.pathname : null;
  if (page.refusal) return null;
  // Issue #1359: a resident's message drawn whole returns to its Messages tab, as the page's 308 would take it.
  if (page.name === "resident") {
    const moved = residentMessagesAddressOf(page.searchParams);
    if (moved !== null) return moved.length > RETURN_PATH_MAX ? null : returnPathOf(moved);
  }
  // Issue #1328: and a project's view opened on its Overview, to its Views page.
  if (page.name === "project-home") {
    const moved = projectViewsAddressOf(page.searchParams);
    if (moved !== null) return moved.length > RETURN_PATH_MAX ? null : returnPathOf(moved);
  }
  const parsed = parsePageQuery(page.name, page.searchParams);
  if (!parsed || parsed.refusal || !("query" in parsed)) return null;
  return `${url.pathname}${url.search}`;
}

/**
 * The page a path opens, and the query its parser judges (issue #1259): `{ name, searchParams }`, `{ name, refusal }`
 * for a page whose path carries a parameter that is not one (or that the query names again), or null for no page. A
 * fixed path is looked up first, so `/automation/triggers/new` is Add a trigger and never a trigger's row. A path
 * parameter joins the query under the page's own key (`index`, `name`, `id`), so `parsePageQuery` judges it as it judged
 * `?index=` before the page moved, and the query may not name it a second time.
 */
export function pageOfPath(pathname, searchParams = new URLSearchParams()) {
  // A path template (`/projects/:id/settings`) is no address: only a filled one is.
  const exact = Object.keys(PAGES).find((k) => PAGES[k].path === pathname && !pathname.includes("/:"));
  if (exact !== undefined) return { name: exact, searchParams };
  const m = matchPagePath(pathname);
  if (m === null) return null;
  const params = new URLSearchParams(searchParams);
  // Issue #1363: a page under another subject (a roadmap item, under its project) names that one first, by the same rules.
  for (const [key, value] of m.within ?? []) {
    if (params.has(key)) return { name: m.name, refusal: `the address already names the ${key}; leave ${key} out of the query` };
    if (value === null) return { name: m.name, refusal: `the address must name the ${key}` };
    params.set(key, value);
  }
  if (params.has(m.key)) return { name: m.name, refusal: `the address already names the ${m.key}; leave ${m.key} out of the query` };
  if (m.value === null) return { name: m.name, refusal: m.key === "index" ? "the address must end in a trigger's row number, from 1" : `the address must end in the ${m.key}` };
  params.set(m.key, m.value);
  return { name: m.name, searchParams: params };
}

// ---- reading ---------------------------------------------------------------------------------------------------------

/** The pages that ask after the requests which park a task of a roadmap, and so after the roadmaps are read. */
const ON_ROADMAPS = Object.freeze(["projects-timeline", "project-roadmap"]);

/**
 * What each screen reads beside the clock. A screen that reads no snapshot reads `parkedCount` for the navigation's
 * Parked count (issue #737); one that reads the snapshot takes the count from it, so no screen reads both.
 *
 * `waiting` (issue #737) asks the same snapshot for the waiting jobs and why each waits (`snapshot({ waiting: true })`),
 * which only the overview draws. It is the page's to ask, not the reader's: one reader serves every screen and
 * `/api/state`, and a reader built to read them would make every other screen pay for a read it never draws.
 */
export const PAGE_READS = Object.freeze({
  // Issue #1193: whether the Assistant is on, and the starters applied here. Issue #1365: what takes events in, for the services.
  setup: ["snapshot", "setup", "starters", "fleetChat", "intake", "setupTalk"],
  "setup-talk": ["snapshot", "setupTalk"],
  models: ["snapshot", "waiting", "models"],
  "models-all": ["snapshot", "waiting", "models"],
  "model-pool": ["snapshot", "models"],
  "models-edit": ["snapshot", "models", "modelChecks"],
  sandboxes: ["parkedCount", "hostLoads"],
  // Issue #1308: the snapshot for the projects' colours and the machines the setting's form may name.
  outcomes: ["snapshot", "outcomes", "week", "goals"],
  "zero-touch": ["parkedCount"],
  overview: ["snapshot", "setupTalk", "waiting", "workCards", "workTitles", "weekSpend", "pins", "goals", "roadmapWaiting", "goalDecisions", "parkedChecks", "questionChoices", "requestTexts", "questionGroups"],
  // Issue #1714: with the titles of what waits, and for The rest of it the locks and the refused hosts, as counts (`REST_READ_KEEP_MS`).
  system: ["snapshot", "waiting", "workTitles", "locks", "network"],
  timeline: ["snapshot", "waiting", "hoursWindow", "workTitles", "taskProgress"],
  runs: ["runsPage", "subscriptions", "runsWindow", "projectColours", "questionGroups", "outcomes", "parkedCount", "snapshot", "waiting", "workTitles"],
  // Issue #1298: a queued job's page says why it waits, from the same waiting read the overview draws.
  run: ["run", "subscriptions", "transcriptMeta", "progress", "inbox", "chat", "actions", "parkedCount", "hostLoads", "artifacts", "toolLog", "pins", "approvalChoices", "waiting", "refusals"],
  "kept-pages": ["keptFiles", "pins", "parkedCount", "pins"],
  artifact: ["artifactEntry", "parkedCount", "pins"],
  // Issue #1357: the board: the lanes with their cards, then for the cards drawn alone each title, running job's limit and
  // progress, and open request's words, and for the task open beside it its record, its run and its place on the roadmap.
  tasks: ["snapshot", "goals", "waiting", "workCards", "activeHolds", "workTitles", "taskProgress", "taskTimes", "task", "parkedChecks", "questionChoices", "requestTexts", "roadmapWaiting", "goalDecisions", "needTask", "taskRequests"],
  // Its own page: the same, for that task alone, and what its request needs beside it (`taskRequestsRead`).
  task: ["snapshot", "goals", "waiting", "workCards", "activeHolds", "workTitles", "taskProgress", "taskTimes", "task", "parkedChecks", "questionChoices", "requestTexts", "taskRequests"],
  // Issue #1358: what the page offers (`newTaskRead`), the goals a task may be for (#1707) and what is left of today's limits.
  "task-new": ["snapshot", "goals", "parkedCount", "newTask"],
  // Issue #1357: every item Home lists and the lanes' own, then for the rows of one page alone each request's words and
  // whether it can be answered here, and what each waiting roadmap asks.
  parked: ["snapshot", "goals", "waiting", "workCards", "workTitles", "parkedChecks", "questionChoices", "approvalChoices", "requestTexts", "roadmapWaiting", "goalDecisions", "councilsSettled", "needTask", "taskRequests"],
  fault: ["snapshot", "waiting", "workTitles", "faultChanges"],
  "answer-rules": ["snapshot", "parkedCount"],
  insights: ["insights", "parkedCount"],
  "insights-budget-split": ["insights", "parkedCount"],
  "insights-capacity": ["insights", "parkedCount"],
  "insights-breakdown": ["insights", "parkedCount"],
  // Issue #1359: the map reads the graph through the Insights assembly's flows view, as Spend's Flows map did.
  "automation-map": ["insights", "parkedCount"],
  // Issue #1361: with the titles of the tasks its lines name, an operator's alone.
  fleet: ["snapshot", "waiting", "workTitles", "locks", "network"],
  jobs: ["snapshot", "waiting", "workTitles"],
  residents: ["snapshot"],
  // Issue #1359: its Overview reads its questions' words for Needs you (`questionChoices`) and the pages it keeps; Messages
  // its thread; History its segment logs on this host; Edit its entry alone.
  resident: ["snapshot", "residentLocal", "residentLiving", "residentThread", "residentPages", "pins", "questionChoices"],
  "resident-messages": ["snapshot", "residentLocal", "residentThread", "residentItems"],
  "resident-history": ["snapshot", "residentLocal", "residentLogs"],
  "resident-edit": ["snapshot", "residentLocal"],
  "resident-new": ["snapshot", "starters"],
  host: ["snapshot", "waiting", "hostCapacity", "workTitles"],
  "host-disk": ["snapshot"],
  "host-settings": ["snapshot"],
  // The waiting read too: jobs in line for a machine that is gone are what is left of it (`noRow`, machine-parts.mjs).
  "host-retire": ["snapshot", "waiting"],
  "host-add": ["snapshot"],
  upgrade: ["snapshot"],
  // Issue #1320: with the trials of agents that are not pi.
  venues: ["snapshot", "agentTrials"],
  // Issue #1394: the named locks, with the hosts and running jobs the snapshot reads and the waiting rows' give-up times.
  locks: ["snapshot", "waiting", "locks", "workTitles"],
  network: ["snapshot", "network"],
  // Issue #1717: with what keeps the deployment safe. The people and the log are read for an operator alone (`devices`, `auditRead`).
  config: ["snapshot", "connections", "machineSettings", "secrets", "devices", "updates", "audit"],
  "settings-defaults": ["snapshot", "connections", "machineSettings"],
  "settings-notifications": ["snapshot", "connections", "machineSettings"],
  "settings-integrations": ["snapshot", "connections"],
  "settings-credentials": ["snapshot"],
  "settings-backup": ["snapshot", "updates"],
  secrets: ["snapshot", "secrets", "machineSettings"],
  connections: ["snapshot", "connections", "setup", "machineSettings"],
  // Issue #1717: with the jobs in line, for the ones that wait for a login, and an operator's titles of them.
  "connections-subscriptions": ["snapshot", "waiting", "workTitles", "connections"],
  "connections-sign-in": ["snapshot", "waiting", "connections"],
  "connections-mcp": ["snapshot", "connections"],
  // Issue #1324: and the starters, for a row of one applied here whose copy this release changed.
  updates: ["snapshot", "updates", "starters"],
  devices: ["devices", "parkedCount", "connections", "machineSettings"],
  // Issue #1709: the opening page of a project's settings and each of its sections read the project; what each draws beside it is asked for
  // by its own read (`projectSettledRead` and the others).
  ...Object.fromEntries(PROJECT_SETTINGS_PAGES.map((page) => [page, ["snapshot", "waiting", "project"]])),
  // Issue #1259: every project from the snapshot; a project's Overview reads what its settings page reads; its runs the
  // runs page's reads, filtered to it; Automation's All the triggers file, the residents and the dispatchers.
  // Issue #1674: the goals, and what `goals-load.mjs` reads beside them.
  goals: ["snapshot", "goals"],
  goal: ["snapshot", "goals", "waiting", "workCards", "workTitles", "goalDecisions", "parkedChecks", "questionChoices", "requestTexts"],
  // Issue #1363: the list each project's lanes and roadmap, and what `loadProjectsList` reads beside them.
  "project-new": ["snapshot"],
  projects: ["snapshot", "waiting", "workCards", "goals", "roadmaps", "residentItems"],
  // Issue #1363: and an operator's titles of the items on every roadmap (`roadmapTitles`), as a project's Roadmap tab reads its own.
  // Issue #1720: and what the open requests ask, by which the ones that hold up others are named.
  "projects-timeline": ["snapshot", "goals", "roadmaps", "roadmapTitles", "residentItems", "lists", "requestTexts"],
  // Central lists: every declared list, and the one drawn whole, through the roadmap store's list namespace.
  "projects-lists": ["snapshot", "lists"],
  "project-home": ["snapshot", "waiting", "workCards", "workTitles", "project", "goals", "roadmap", "roadmapTitles", "residentItems", "goalDecisions", "roadmapWaiting", "parkedChecks", "questionChoices", "requestTexts"],
  // Issue #1254: the roadmap's store, and the snapshot for the project's settings and the trigger that keeps it. Issue #1363:
  // the lanes' cards, for each item's lane badge and what it cost so far, and an operator's titles of the items (`roadmapTitles`).
  "project-roadmap": ["snapshot", "waiting", "workCards", "goalDecisions", "goals", "roadmap", "roadmapTitles", "residentItems", "requestTexts"],
  // Issue #1363: an item's page reads what its tab reads, the roadmap's log whole, and its own: its work record (#1309) and
  // its project's measured item cost from the last portfolio snapshot (#1318, `roadmapItem`).
  "project-roadmap-item": ["snapshot", "waiting", "workCards", "roadmap", "roadmapTitles", "residentItems", "roadmapItem"],
  // Issue #1363: an update's page reads the same store and snapshot (its active jobs say an update runs), and the newest update's
  // run record for what it cost and the field a refused plan broke (`roadmapUpdate`), and in drive mode the run drive last started.
  "project-roadmap-update": ["snapshot", "roadmap", "roadmapTitles", "roadmapUpdate"],
  // Issue #1709: and the project, for its last 24 hours and what its runs load.
  "project-runs": ["snapshot", "waiting", "runsPage", "runsWindow", "workTitles", "outcomes", "questionGroups", "subscriptions", "project"],
  // Issue #1355: the snapshot for the project, its triggers and the hosts, and what was read of their skills.
  "project-skills": ["snapshot", "projectSkills"],
  // Issue #1317: the snapshot for the project, its members and its council's notes; what it knows is read by `loadProjectKnowledge`.
  "project-knowledge": ["snapshot"],
  // Issue #1668: the snapshot for the project, its parts and the machines that answer; its weeks are read by `loadProjectProgress`.
  "project-progress": ["snapshot"],
  // Issue #1719: the snapshot for the project, its automation and what is asked; whether main works is read by `loadMainChecks`, before the
  // reads of the one question about it.
  "project-main": ["snapshot", "waiting", "workCards", "residentItems", "parkedChecks", "questionChoices", "requestTexts", "taskRequests"],
  // Issue #1328: the lanes' cards, and what the open view is drawn from, which `loadProjectViewsPage` reads.
  "project-views": ["snapshot", "goals", "waiting", "workCards", "residentItems"],
  // Issue #1240: the snapshot for the project, its council's settings and whether a request still waits, and the councils.
  council: ["snapshot", "councils"],
  // Issue #1359: the list reads what the Triggers list read, the starters for its templates and the drive switches of the
  // roadmaps that drive; the dispatchers' list and what never takes effect are its own reads below.
  automation: ["snapshot", "waiting", "starters", "driveStates", "models"],
  // Issue #1359: an automation's Overview reads the lanes' cards for what needs you (#1462), with the words and checks of the rows
  // it draws; its Tasks tab what the board reads for the cards it draws; its History what today's trigger page read.
  trigger: ["snapshot", "goals", "waiting", "workCards", "workTitles", "parkedChecks", "questionChoices", "requestTexts", "models"],
  "trigger-tasks": ["snapshot", "goals", "waiting", "workCards", "activeHolds", "workTitles", "taskProgress", "parkedChecks", "questionChoices", "requestTexts"],
  "trigger-edit": ["snapshot", "waiting", "hostLoads", "network", "models"],
  "trigger-merging": ["snapshot"],
  "trigger-history": ["snapshot", "waiting", "hostLoads"],
  "trigger-check": ["snapshot"],
  "trigger-add": ["snapshot"],
  watch: ["parkedCount"],
  "watch-board": ["parkedCount"],
  dispatchers: ["parkedCount"],
  audit: ["audit", "parkedCount"],
  // Issue #1191: the fleet chat's state and the person's conversations, from the console's chat service.
  chat: ["fleetChat", "parkedCount"],
  // Issue #1193: the built-in starters and what is applied on this computer.
  // Issue #1792: the snapshot for the repositories that are known here, whether a forge answers, the Assistant, and what a starter's automations did.
  starters: ["snapshot", "starters"],
  starter: ["snapshot", "starters"],
});

/** How long an automation's page waits for what its follow-ups did (issue #1309): one command over its items' records. */
export const FOLLOW_UPS_READ_MS = 2_500;
/** How long the Runs page waits for its question groups in all: what its other reads take where Valkey does not answer. */
export const RUNS_ASKS_READ_MS = 4_000;

/**
 * Issue #1167: how many of the runs a resident's living page names are checked for a link on one load, and how long an
 * answer is kept per id, per read model (`residentRunsSeenOf`): the page is live (read at most every two seconds,
 * `LIVE_DEFAULTS.pageMinMs.resident`), and a page of 50 rows must not ask the run history 50 times every two seconds. A
 * run past the first `RESIDENT_RUN_CHECKS_MAX` ids is drawn unlinked. An answer that says whether the run exists is
 * kept a minute; one that could not say (the history did not answer) is kept `RESIDENT_RUN_UNREAD_MS`, its run unlinked
 * meanwhile, so a history that does not answer is asked those twelve at most once in ten seconds, not at every load. A
 * lookup the page's deadline cut is kept by none: that load is a failed one, and the next asks again.
 */
export const RESIDENT_RUN_CHECKS_MAX = 12;
const RESIDENT_RUN_CHECK_MS = 60_000;
export const RESIDENT_RUN_UNREAD_MS = 10_000;
const RESIDENT_RUNS_SEEN_MAX = 256;
const RESIDENT_RUNS_SEEN = new WeakMap();
const residentRunsSeenOf = (fleet) => {
  if (!RESIDENT_RUNS_SEEN.has(fleet)) RESIDENT_RUNS_SEEN.set(fleet, new Map());
  return RESIDENT_RUNS_SEEN.get(fleet);
};
const remember = (seen, id, answer) => {
  seen.delete(id);
  seen.set(id, answer);
  if (seen.size > RESIDENT_RUNS_SEEN_MAX) seen.delete(seen.keys().next().value);
};

/** The runs a screen shows per page, and how far the run detail looks for a run's children. */
export const RUNS_PER_PAGE = 50;
const CHILD_SEARCH = Object.freeze({ pageSize: 100, pages: 3 });
/** What the trigger page's Fire now check reads as when it threw, or had not answered when the page's deadline passed. */
const FIRE_CHECK_UNREAD = "The console could not check whether this schedule can fire here.";
/** The audit rows per page. */
export const AUDIT_PER_PAGE = 50;

/**
 * The deployment env's forge instance variables alone (the ones `forgeLinkOf` reads): the page data never carries the
 * rest of the env, which holds tokens and keys, so nothing that serializes the data can leak them.
 */
function forgeEnvOf(env) {
  const names = new Set(["GITLAB_URL", "FORGEJO_URL", "AZURE_ORG_URL"]);
  for (const forge of Object.values(FORGES)) for (const n of forge?.hostVars ?? []) names.add(n);
  const out = {};
  for (const n of [...names].sort()) if (typeof env?.[n] === "string" && env[n] !== "") out[n] = env[n];
  return Object.freeze(out);
}

/** The subscriptions the cost classifier knows plans by: an array, from `deps.subscriptions()` when wired, else none. */
async function subscriptionsOf(deps) {
  if (typeof deps.subscriptions !== "function") return [];
  try {
    const got = await deps.subscriptions();
    if (Array.isArray(got)) return got;
    return Array.isArray(got?.subscriptions) ? got.subscriptions : [];
  } catch {
    return [];
  }
}

/**
 * The one number of what needs a person, from a snapshot that read its waiting jobs and its lanes' cards (`needsCountOf`, issue
 * #1309): what the fleet reader keeps for every page that reads less, handed to it where the console is wired. With it the marks of
 * what it counts, by run and by project (`marksOf`, issue #1325): a list marks its rows from the same read its badge stands on.
 * And `side` (issue #1449), what the sidebar says of each project and of the machines (`sideOf`), so no page makes a read of its own for it.
 * Where the questions were not read `count` is null, no number, and `side` still says what was read; the fleet reader keeps neither then.
 */
export const countNeeds = (snapshot, now) => {
  if (!snapshot) return null;
  const need = needsOf(snapshot, { now });
  const got = needsCountOf(need);
  const side = sideOf(snapshot, now, need);
  return got === null ? { count: null, atLeast: true, side } : { ...got, ...marksOf(snapshot, now), side };
};

/** The most titles one read asks for: a search reads every task's, and the store cuts a longer list without saying so. */
const TITLES_AT_ONCE = 500;
/** `fleet.workTitles` for any number of tasks, part by part; one part not read leaves them all not read, never a search of some. */
async function titlesInParts(fleet, items) {
  const got = { titles: {}, openedBy: {} };
  for (let at = 0; at < items.length; at += TITLES_AT_ONCE) {
    const part = await fleet.workTitles(items.slice(at, at + TITLES_AT_ONCE));
    if (part?.titles === undefined) return part ?? { unreachable: true };
    Object.assign(got.titles, part.titles);
    Object.assign(got.openedBy, part.openedBy);
  }
  return got;
}

/**
 * The navigation's Parked count for a screen that reads no snapshot (issue #737): the fleet reader's `parkedCount`, a
 * whole number of unanswered parked runs, or null when the reader has none, it throws, or it answers anything else
 * (the shell then draws no count, never a 0).
 */
async function parkedCountOf(deps) {
  if (typeof deps.fleet?.parkedCount !== "function") return null;
  try {
    const got = await deps.fleet.parkedCount();
    if (Number.isSafeInteger(got)) return got >= 0 ? got : null;
    const side = got?.side !== null && typeof got?.side === "object" ? { side: got.side } : {};
    if (!Number.isSafeInteger(got?.count) || got.count < 0) return side.side === undefined ? null : { count: null, atLeast: true, ...side };
    return { count: got.count, atLeast: got.atLeast === true, ...(got.kinds !== null && typeof got.kinds === "object" ? { kinds: got.kinds } : {}), ...(got.runs !== null && typeof got.runs === "object" ? { runs: got.runs, projects: got.projects ?? {}, ready: got.ready === true } : {}), ...side };
  } catch {
    return null;
  }
}

/**
 * A run's children: runs whose `parentJobId` is its id, among the newest `CHILD_SEARCH.pages` pages of runs (a child
 * starts after its parent, so the search stops at the first page older than the parent's start). `{ children,
 * searched, incomplete }`, `searched` the number of runs examined, which the page states rather than claiming none
 * exist, and `incomplete` that a page could not be read (the read threw, or answered with no list) or was read without
 * a side of the history (this host's files, or the other hosts' runs behind a mirror that did not answer): a child may
 * be in what was not read, so the page says the search was incomplete, never "no child run" (issue #962). A mirror
 * that is off is a whole answer: there are no other hosts to hold one. `readPage` is how one page is read, the
 * reader's own `runsPage` where none is given: a page's load passes its read under the load's deadline (issue #988),
 * and a page that read cuts is one that could not be read.
 */
export async function childrenOf(fleet, record, { readPage = (opts) => fleet.runsPage(opts) } = {}) {
  const startMs = Date.parse(record.startedAt ?? record.endedAt ?? "");
  const children = [];
  let searched = 0;
  let incomplete = false;
  let before = null;
  for (let i = 0; i < CHILD_SEARCH.pages; i += 1) {
    let pageRead;
    try {
      pageRead = await readPage({ before, limit: CHILD_SEARCH.pageSize });
    } catch {
      incomplete = true;
      break;
    }
    if (!Array.isArray(pageRead?.runs)) {
      incomplete = true;
      break;
    }
    if (pageRead.unreachable || ["unread", "cut"].includes(mirrorStateOf(pageRead.mirror))) incomplete = true;
    searched += pageRead.runs.length;
    for (const r of pageRead.runs) if (r?.parentJobId === record.jobId) children.push({ jobId: r.jobId ?? null, outcome: r.outcome ?? null, reason: recordReason(r), startedAt: r.startedAt ?? null });
    if (pageRead.next === null || pageRead.next === undefined || (Number.isFinite(startMs) && pageRead.next <= startMs)) break;
    before = pageRead.next;
  }
  children.sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)) || String(a.jobId).localeCompare(String(b.jobId)));
  return { children, searched, incomplete };
}

/**
 * Whether a load's page can draw an answer form (issue #737, Needs you's planner checks): a console that takes
 * changes (`readOnly` not true), seen by an operator or by a session the load does not name. A `who` without a role (a
 * caller that does not say) reads as one an operator may see, so the checks are read rather than silently left out.
 */
function formsDrawn(who) {
  if (who?.readOnly === true) return false;
  return who?.role === undefined || who?.role === null || who.role === "operator";
}

/** Issue #1356: request texts without what a read-only console may not carry: choices, their effects, pi's suggestion. */
function withoutChoices(texts) {
  const out = {};
  for (const [id, value] of Object.entries(texts)) {
    const request = value?.request && typeof value.request === "object" ? value.request : null;
    // Issue #1470: what pi does after each report of a To do is what its choices do.
    const { effects: _t, ...todo } = value?.todo ?? {};
    const own = value?.todo ? { ...value, todo } : value;
    if (request === null) {
      out[id] = own;
      continue;
    }
    const { choices: _c, effects: _e, recommendation: _r, ...rest } = request;
    out[id] = { ...own, request: rest };
  }
  return out;
}

/** Issue #1357: what a task's side panel says of its latest run, by name from the run's record: numbers and closed names. */
function runFactsOf(record) {
  if (record === null || typeof record !== "object" || fromNewerRelease(record)) return null;
  const text = (v) => (typeof v === "string" && v !== "" ? v : null);
  return { flow: text(record.flow), host: text(record.host), backend: text(record.backend), provider: text(record.provider), model: text(record.model), attempt: Number.isSafeInteger(record.attempt) ? record.attempt : null, triggerIndex: Number.isSafeInteger(record.triggerIndex) ? record.triggerIndex : null };
}

/**
 * Issue #1405: whether a load may hold a request's images, their names and captions: an operator's own, or the live hub's
 * shared one, which serves every role and whose panels each draw what their role may see. Never one made for the fleet chat
 * (`chat`), an operator's among them: it draws the person's page as text for a model, and an agent reads how many.
 */
const imagesLoad = (who) => who?.chat !== true && (who?.role === "operator" || (who?.live === true && who?.role === undefined));
/**
 * Whether a load reads what a review found (issue #1310): a second agent's words, an operator's alone, so never the fleet chat's,
 * which reads a page as its operator, and the live load for a group an operator watches, whose viewers' views draw none of it.
 */
export const findingsLoad = imagesLoad;

/**
 * Issue #1405: request texts with each detail's images as their numbers alone, shown and held back, for a load that may not
 * hold them. Why one was held back stays, counted by its closed word (`held.images`).
 */
function withoutImages(texts) {
  // Issue #1571: nor the lines of a change to a protected file, which are for a person's eyes on their own page.
  return Object.fromEntries(Object.entries(texts).map(([id, { change: _c, ...value } = {}]) => {
    // Issue #1706: nor the files pi read, with what it found in them: the same person's page has them, and no model of a chat.
    if (value?.request === null || typeof value?.request !== "object" || (!Array.isArray(value.request.details) && !Array.isArray(value.request.questions) && value.request.read === undefined)) return [id, value];
    const { imagesHost: _h, read: _r, ...request } = value.request;
    const heldOf = (images) => images.filter((image) => image?.held !== undefined).length;
    // Issue #1566: a set's images stand in the details of each of its questions, so those are counted and dropped alike.
    const counted = (holder) => (Array.isArray(holder.details) ? { ...holder, details: holder.details.map(({ images, ...d }) => ({ ...d, ...(Array.isArray(images) ? { imageCount: images.length - heldOf(images), heldCount: heldOf(images) } : {}) })) } : holder);
    return [id, { ...value, request: { ...counted(request), ...(Array.isArray(request.questions) ? { questions: request.questions.map(counted) } : {}) } }];
  }));
}

/** Issue #1405: a run's kept files as a load may hold them: a request's own only where its images may be, else how many. */
function artifactsForLoad(got, who) {
  if (!Array.isArray(got?.requestFiles)) return got;
  const { requestFiles, ...rest } = got;
  return { ...rest, requestCount: requestFiles.length, ...(imagesLoad(who) ? { requestFiles } : {}) };
}

/**
 * Start `reads` together and wait for every one of them (issue #988). Each is a function that makes one read of a
 * page load and fills the page's data with its answer, or with what that read draws when it failed. Every one is
 * waited for whatever another does: a read that throws what it has no catch for takes no other read's answer or
 * fallback with it, none goes on behind a load that has ended, and none rejects with nobody to take it. Such a throw
 * is then this call's own, the first in the order the reads were given, so which error a load ends with does not
 * depend on which read was quicker.
 *
 * THE COST, on a load that ends in such a throw: its other reads are still made and waited for, so the error page
 * comes when the slowest of them has ended (each inside the load's deadline), where a load that read one after
 * another stopped at the throw. Ending the wave at the first throw would answer sooner and leave the rest reading
 * behind an answered load, which is what this function is for; and a throw here is a fault of the console or a shape
 * no reader gives, never an outage, which every read catches for itself.
 */
async function together(reads) {
  const ended = await Promise.allSettled(reads.map(async (read) => read()));
  const thrown = ended.find((end) => end.status === "rejected");
  if (thrown) throw thrown.reason;
}

/** What a question asks, on one line: its set's first question, else the first line of its text; null where it holds neither. */
function askedInOneLine(value) {
  const words = [value?.request?.questions?.[0]?.question, value?.text].find((x) => typeof x === "string" && x.trim() !== "");
  if (words === undefined) return null;
  const line = words.trim().split("\n")[0].trim();
  return line.length > ASKED_LINE_MAX ? `${line.slice(0, ASKED_LINE_MAX - 3).trimEnd()}...` : line;
}
const ASKED_LINE_MAX = 160;

/** The Assistant's state as last read, by console. */
const ASSISTANT_STATE = new WeakMap();

/** The pages that draw how full a plan is (issue #1746), so opening one asks for a new number. */
export const PLAN_PAGES = Object.freeze(["connections", "connections-subscriptions", "models", "models-all", "models-edit", "insights"]);

/** Issue #1860: the pages that say which tasks were made from a To do: its own, a task's or an always-on automation's, and Needs you. */
const TODO_TASKS_ON = Object.freeze(["parked", "task", "resident"]);
/** The pages that draw a To do in full, where a site that is open by now says who opened it and which other To dos met it (issue #1872). */
const TODO_FULL_ON = Object.freeze(["parked", "tasks", "task", "resident", "run"]);

/**
 * Read what screen `name` shows for `query` (a `parsePageQuery` result's `query`). `deps`:
 *
 *   - `fleet`: a `createFleetReader` instance (`snapshot`, `runsPage`, `runById`, and `parkedCount` for the screens that
 *     read no snapshot). `snapshot()` is called at most once, asked for the waiting jobs only by a screen that draws
 *     them (`PAGE_READS`' `waiting`).
 *   - `insights(window, { fullPaths, within })`: the assembled insights payload for a window (the caller caches it: it is the
 *     expensive read). `fullPaths` is true only for an operator's `paths=full`; `within` is this load's deadline's.
 *   - `whatIf({ model, flow })` (optional): the what-if answer (`whatif.mjs`'s reader, cached and bounded by the caller).
 *   - `pricedModels()` (optional): the priced catalog's `provider/id` strings, for the what-if form's suggestions.
 *   - `audit({ limit, before })`: `readConsoleAudit` bound to the deployment's logs directory.
 *   - `subscriptions()` (optional): the subscriptions file's entries, for the cost class of a plan-covered run.
 *   - `env`: the deployment's env, of which only the forge instance variables are kept (`forgeEnvOf`).
 *   - `now`: the clock (a function or a number), read ONCE; every panel draws from this instant.
 *   - `deployment` (optional, issue #737): `{ folder }`, the deployment directory's last folder, kept as `data.deployment`.
 *   - `deadline` (optional, issue #988): `{ ms, clock, timers }` for this load's deadline (`pageDeadline`), so a test moves
 *     its time by hand; `PAGE_DEADLINE_MS` on the monotonic clock where none is given.
 *
 * `who` is who will see the page (`{ role, readOnly, live }`, `readOnly` the console's own): the spend screen's
 * `paths=full` reads full paths for an operator's request alone, so a viewer's page data never holds them, and
 * Needs you reads its planner checks only where a form can be drawn (`formsDrawn`). The server passes the request's
 * role; the live hub (`live.mjs`) passes `{ readOnly, live: true }`, with `role: "viewer"` for a load no operator's
 * stream shows, and never an operator's role, since one load serves every role watching it (insights, which reads full
 * paths, is not live).
 *
 * A KEYSPACE SCAN FOR AN ABSENCE IS A REQUEST'S, NEVER THE LIVE HUB'S (issue #737). The by-id lookups of one load (the
 * chat facts, the re-run check, the parked answer checks: the run page and Needs you) ask one question: a request's
 * (`fleet.lookupQuestion`, read once here) costs at most one keyspace scan however many of them miss, and they run
 * together, so a load waits for that scan once; a live load's (`who.live`) costs none, and keeps what the request was
 * told of an absence (the reader's `lookUp`).
 *
 * ONE DEADLINE OVER WHAT A LOAD ASKS OF VALKEY (issues #987 and #988, `page-deadline.mjs`). The reads below were made
 * one after another, each with a bound of its own, so on a Valkey that is connected and does not answer a page took
 * the sum of them. Every read that asks Valkey now runs under one deadline counted from the start of the load. THE
 * RULE: the page never puts an answer of its own in place of one a read can give itself. So a read is handed its
 * bound wherever it takes one, and then ends inside the deadline with its own answer for a Valkey that did not answer,
 * built by its own code from what its files hold. Two ways, by whether the read takes a bound:
 *
 *   - `drawn`: a read that takes its bound from the page (`within`: its own, or what is left of the deadline when
 *     that is sooner, never under 1 ms): a run's record, the run history, the runs' window, the zero touch report
 *     and its touched runs, the answer rules, and the views over the snapshot. It is made for as long as the grace
 *     has not passed, since what it reads of this host's files needs no Valkey, and it is waited for
 *     `PAGE_VIEW_GRACE_MS` past the deadline, in which the reader says in its own words what it could not read.
 *     Only a reader that ends in neither is cut, and then it is the read that failed.
 *   - `asked`: a read that takes no bound (the snapshot, a transcript's state, the hosts' publications). It is waited
 *     for until the deadline, and is not made once the deadline has passed. It is then drawn exactly as that read is
 *     drawn for a Valkey that did not answer: `asked` throws into the read's own catch, and `askedOr` answers what a
 *     read with no catch answers when it could not read. A cut read is never worded as a fault of this console.
 *
 * A load the deadline cut says so (`data.deadlineSpent`), and `data.snapshotFailure` is `{ kind: "late" }` where the snapshot is
 * what it cut. A Valkey that is slow and still answers inside the deadline is cut nowhere. Not timed: what reads
 * files alone (the audit log, the secrets view, the editor's hints) and synchronous work, the Insights pages' folds
 * over the run records among it. The Insights assembly's Valkey reads are under the deadline since issue #1073: they
 * are made together and each is handed `within` (`assembleInsightsView`), so an assembly ends with its own words for a
 * read that did not answer, as a `drawn` read does, and is awaited whole.
 *
 * THE READS START TOGETHER (issue #988, with issue #987's sums). One deadline over reads made one after another has a
 * cost of its own: a Valkey that is slow and still answers pays its delay once per read, so a page of thirty reads
 * could meet its deadline with reads still to make, and call unread what a console without a deadline read whole. A
 * read that needs nothing from another read of the load is therefore started beside the others, in one wave, and a
 * read that needs another's answer is started when that one has settled (the waves at the end of this function say
 * which, and why). A load then takes its longest chain of reads, not their sum. Each read keeps the bound, the way
 * under the deadline and the catch it had, so a read that failed or was cut is drawn as it was before, and `together`
 * waits for every read of a wave whatever another does.
 *
 * Never throws for a read that fails: the field is null (or carries a sentence), and the panel says so.
 */
export async function loadPageData(name, query, deps = {}, who = {}) {
  if (!Object.hasOwn(PAGES, name)) throw new RangeError(`no such page: ${String(name)}`);
  const now = typeof deps.now === "function" ? deps.now() : Number.isFinite(deps.now) ? deps.now : Date.now();
  // Issue #1358: New task's address names what its form is for, which no other read takes for a filter: `newTaskRead` reads it.
  const onBoard = name === "tasks";
  const q = name === "task-new" ? {} : query ?? {};
  // Issue #737: the deployment the console serves, by its folder's last part (`cli.mjs`'s `pageDeps.deployment`), for
  // the first run's checklist; null where the caller passes none.
  const data = { page: name, now, env: forgeEnvOf(deps.env), deployment: deps.deployment ?? null };
  // Issue #1746: a person opens a page with a plan's bar on it. The key says no more than that, the machine that keeps the login reads at most once in
  // five minutes, and a Valkey that does not answer costs this page nothing. An agent's read and the chat's are nobody looking,
  // nor is a dashboard that reads Spend's numbers every minute; `GET /api/plans` is a person's own `/plans`.
  if (PLAN_PAGES.includes(name) && who?.role !== "agent" && who?.chat !== true && (who?.dashboard !== true || name === "connections-subscriptions") && typeof deps.planLook === "function") Promise.resolve().then(() => deps.planLook()).catch(() => {});
  // This load's deadline, and the ways a read runs under it (see above). `cut` marks the load; `within` is the
  // deadline's, remembering whether it handed out less than a read's own bound, which with a deadline that has passed
  // by the time that read's view returns says the view was cut too.
  const deadline = pageDeadline(deps.deadline?.ms ?? PAGE_DEADLINE_MS, { clock: deps.deadline?.clock, timers: deps.deadline?.timers });
  const cut = () => { data.deadlineSpent = true; };
  const passed = () => { cut(); throw new PageDeadlinePassed(); };
  // Issue #1357: what the board's reads ask for, on the board and, for its one task, on that task's own page.
  // `now` with it: which of a lane's tasks a council has is judged by the load's clock, here as where they are drawn.
  // Issue #1359: an automation's Tasks tab reads for the cards it keeps, which its row's runs say (`automationCardKeep`), judged
  // over the snapshot once it is read, whichever read asks first.
  let keepOf = null;
  const automationKeep = (card) => {
    if (keepOf === null) {
      const detail = data.snapshot ? triggerDetailOf(data.snapshot, q.index, { now }) : null;
      keepOf = detail === null ? () => false : automationCardKeep({ query: q, data: { snapshot: data.snapshot, triggerDetail: detail } }, detail.trigger);
    }
    return keepOf(card);
  };
  // Issue #1462: the requests an automation's Overview draws (at most 3, `automationRequestIds`), for the reads of their words and checks.
  let asksOf = null;
  const automationAsks = () => (asksOf ??= automationRequestIds(data.snapshot ?? null, q.index, { now, triggerDetail: data.snapshot ? triggerDetailOf(data.snapshot, q.index, { now }) : null }));
  // Issue #1449: a search keeps the tasks its words find, by the titles read for it, which `snapshotReads` reads before any read of what it leaves.
  let searchOf = null;
  const searching = (name === "tasks" || name === "parked") && typeof q.q === "string";
  // Issue #1706: what the Needs you list of this page draws, and the request that is open in it, for the reads of their words. Found once,
  // after the snapshot and the goals (and, for a search, the titles), by the rule the panel draws with (`queueOf`).
  let needsFound = null;
  const needsHere = () => (name === "project-main" && data.snapshot ? needsFound ??= mainReads(data.snapshot, data.mainChecks ?? null, q, now) : !data.snapshot || !(name === "overview" || name === "project-home" || name === "goal" || name === "parked" || (name === "tasks" && q.view !== "list")) ? null : needsFound ??= needsReads(data.snapshot, q, now, { page: name, goals: data.goals ?? null, titles: data.workTitles?.titles ?? null }));
  // Issue #1724, After Send: the next request a task's page names, once pi goes on with an answer to this one.
  let nextFound = null;
  const nextHere = () => (name !== "task" || !data.snapshot || typeof q.item !== "string" ? null : nextFound ??= nextAskReads(data.snapshot, q.item, now));
  const searchKeep = (card) => (searchOf ??= taskMatcher(q.q, data.workTitles?.titles ?? null))(card);
  const boardQuery = onBoard ? { ...q, now, ...(name === "tasks" && { calm: q.view !== "list" }), ...(searching && { keep: searchKeep, ...(who?.live === true && who?.role === undefined && { keepToo: taskMatcher(q.q) }) }) } : name === "task" ? { open: q.item, only: true } : name === "trigger-tasks" ? { view: q.as === "list" ? "list" : null, all: q.show === "all" || q.show === "came" ? "done" : null, keep: automationKeep, now } : null;
  const asked = (read) => deadline.settle(read, passed);
  const askedOr = (read, unread) => deadline.settle(read, () => { cut(); return typeof unread === "function" ? unread() : unread; });
  let shortened = false;
  const within = (ownMs) => {
    const ms = deadline.within(ownMs);
    if (ms < ownMs) shortened = true;
    return ms;
  };
  // The Insights assembly is started here, before anything else of the load is set up, and awaited where the page
  // reads it. Its Valkey reads are made together and each is handed its own bound or what is left of this load's
  // deadline (`within`, issue #1073), so a Valkey that does not answer holds the page one bound and not the sum of five.
  // Its folds over the run records are not timed, as on every page. Its charts are drawn against the instant it was
  // assembled at (`nowMs`, which it carries), never this load's `now`: a cached assembly is up to its window older than
  // the load that draws it, and a capacity bar whose window ends after the instant it is drawn against was drawn with
  // part of it missing.
  const insightsStarted = PAGE_READS[name].includes("insights")
    ? (async () => deps.insights(name === "automation-map" ? "30d" : q.range ?? INSIGHTS_DEFAULT_RANGE, { fullPaths: q.paths === "full" && who?.role === "operator", project: q.project ?? null, role: who?.role ?? "viewer", view: name === "insights" ? "spend" : name === "automation-map" ? "flows" : name.slice("insights-".length), within }))()
    : null;
  // Its rejection is taken where the page awaits it; until then it must not be one nobody handles.
  insightsStarted?.catch(() => {});
  // Issue #1308: what an automation's runs cost is Spend's Breakdown of 30 days, which needs nothing of the snapshot either.
  const automationSpendStarted = name === "trigger" && typeof deps.insights === "function" ? (async () => deps.insights("30d", { role: who?.role ?? "viewer", view: "breakdown", within }))() : null;
  automationSpendStarted?.catch(() => {});
  // Issue #1605: the names and plans a person gave the logins are that person's words, so a load for the Assistant (`chat`) or an agent never
  // reads them: a login is its id there, on every page and in every tool.
  const readLoginText = who?.chat === true || who?.role === "agent" ? undefined : deps.loginText;
  const drawn = async (read) => {
    const got = await deadline.settle(read, passed, { grace: true });
    if (shortened && deadline.spent()) cut();
    return got;
  };
  // Why the snapshot read failed (issue #1073): `snapshotFailureOf`'s mark, kept on the data, and a fault of the
  // console's own code logged by its error's name and where it was thrown, never its message.
  const snapshotFailed = (err) => {
    const failure = snapshotFailureOf(err);
    if (failure === null) return;
    data.snapshotFailure = failure;
    if (failure.kind === "fault") {
      const line = `console: the ${name} page's read of the deployment failed in the console (${faultWhere(err)})`;
      // Once a minute for one line: an open page reloads every two seconds, and a fault fails each of them alike.
      if (Number.isFinite(FAULTS_LOGGED.get(line)) && now - FAULTS_LOGGED.get(line) < FAULT_LOG_EVERY_MS && now >= FAULTS_LOGGED.get(line)) return;
      FAULTS_LOGGED.set(line, now);
      if (FAULTS_LOGGED.size > 64) FAULTS_LOGGED.delete(FAULTS_LOGGED.keys().next().value);
      try { deps.log?.(line); } catch { /* a log that cannot be written fails no page */ }
    }
  };
  // The run history under the deadline: this host's files and the fleet's mirror, the mirror within the bound the
  // reader is handed, so past the deadline the reader still answers, with this host's part and the mirror not reached.
  const mirrorBound = () => ({ timeoutMs: within(RUN_MIRROR_READ_MS) });
  const runsPageOf = (opts) => drawn(() => deps.fleet.runsPage({ ...opts, ...mirrorBound() }));
  // Issue #1308: a list's rows, marked where a run completed and changed nothing (`markUnchanged`). An agent token's lists stay as they
  // are: it reads a run's own `outcome`.
  const withUnchanged = async (rows, max) => {
    if (!Array.isArray(rows) || who?.role === "agent" || typeof deps.fleet?.outcome?.unchanged !== "function") return rows;
    return markUnchanged(rows, (ids) => askedOr(() => deps.fleet.outcome.unchanged(ids), null), max);
  };
  const withUnchangedWork = async (got) => (Array.isArray(got?.record?.runs) ? { ...got, record: { ...got.record, runs: await withUnchanged(got.record.runs) } } : got);
  // A run opened with the host that holds it is asked of that host after the mirror: the reader takes each of those
  // reads' bounds from `within` as it makes them, so it ends in its own words and not in the page's.
  const runByIdOf = (id, opts = {}) => drawn(() => deps.fleet.runById(id, { ...opts, ...mirrorBound(), within }));
  // The runs' window is a shared read with a bound of its own: this load waits for it as long as its deadline has.
  const runsWindowRead = () => drawn(() => deps.fleet.runsWindow?.({ timeoutMs: within(Infinity) }));
  // The trigger page's Fire now check is started here and awaited where the page reads it (issue #961): it has a bound
  // of its own, and beside the snapshot's read rather than after it a Valkey that stopped answering holds the page for
  // the longer of the two, not their sum.
  // ONE READING of the triggers file for the whole load of a trigger's page (issue #988). The card, the texts, Fire
  // now's check and the row itself each read the file for themselves, so a file that changed or vanished between two
  // of them (an editor's rename) drew a row beside "The triggers file does not exist." and "Task could not be read."
  // in one answer. Every reader of this load is handed this one reading: the first read's bytes, or its error. Not for
  // an agent, whose load reads no entry of the file at all: its page is the snapshot's.
  // Issue #1359: every tab of an automation reads its row once, for its head's switch as much as for its parts.
  const onTrigger = TRIGGER_PAGES.includes(name);
  const reading = onTrigger && who?.role !== "agent" && typeof deps.paths?.triggersPath === "string" ? oneReading(deps.fs ?? nodeFs, deps.paths.triggersPath) : null;
  // Fire now is History's; the Overview reads the same check for a schedule that another machine serves (`unservedLines`).
  const fireCheck = (name === "trigger" || name === "trigger-history") && formsDrawn(who)
    ? Promise.resolve().then(() => (typeof deps.triggerFireCheck === "function" ? deps.triggerFireCheck(q.index, reading ? { fs: reading } : {}) : { refusal: "Fire now is not available in this deployment." })).catch(() => ({ refusal: FIRE_CHECK_UNREAD }))
    : null;
  const reads = PAGE_READS[name];
  // Files and synchronous work, as it was: nothing here asks Valkey, so none of it is a read to start beside another.
  // Private workspace and opener configuration reads never join /api/state or a viewer's shared load.
  const privateReads = Boolean((who?.role === "operator" || who?.live === true && who?.role === undefined) && ["sandboxes", "run", "host", "host-settings", "trigger-edit"].includes(name) && deps.sandboxes);
  if (privateReads) {
    try { const hosts = deps.sandboxes.hosts(); data.sandboxHosts = hosts.config ?? null; data.sandboxHostsProblem = hosts.refusal ?? null; } catch { data.sandboxHosts = null; data.sandboxHostsProblem = "Inspect the sandbox hosts file’s owner, permissions and format."; }
    // Issue #1360: the reader answers a file it cannot use in a sentence of its own ("could not be used (EACCES)", a link, too large).
    // Whatever that says, no target is known, so the cards and the pill go by this mark and never by the words.
    if (data.sandboxHosts === null) data.sandboxHostsUnread = true;
  }
    if ((["config", "settings-defaults", "trigger-add", "automation"].includes(name) || onTrigger) && typeof deps.configLocations === "function") data.configLocations = deps.configLocations();
  // The by-id lookups' one question for this load (see above): the hub's, or this request's, read before any of them.
  // Asked only on the two pages that look a job up by its id (issue #988): no other page's load calls the reader before
  // its reads start, so nothing can end an Insights page's load between the start of its assembly above and the reads.
  const lookup = who?.live === true ? { live: true } : ["run", "parked"].includes(name) && typeof deps.fleet?.lookupQuestion === "function" ? deps.fleet.lookupQuestion() : {};
  if (name === "run" && typeof deps.env?.PI_CHAIN_MAX_PER_JOB === "string" && /^\d{1,9}$/.test(deps.env.PI_CHAIN_MAX_PER_JOB)) data.chainMaxPerJob = Number(deps.env.PI_CHAIN_MAX_PER_JOB);
  // Issue #849: whether the host-setup grant is on, for the pages that send an operator to /setup rather than a terminal. One boolean, none of `setup`'s reads.
  // Issue #1293: and Access, where a viewer is invited under the grant.
  if (["overview", "system", "fleet", "jobs", "host", "host-disk", "host-settings", "host-retire", "devices", "config", "settings-defaults", "settings-notifications"].includes(name) && typeof deps.setupGranted === "function") {
    try { data.setupGranted = deps.setupGranted() === true; }
    catch { data.setupGranted = false; }
  }
  // Issue #1293: the host requests this console saw a host apply lately, for the fleet and host pages' "asked" lines.
  // Issue #1293 (PR 6): Connections too, for an import asked whose staging has not shown yet.
  if (["fleet", "jobs", "host", "host-disk", "host-settings", "host-retire", "connections", "connections-subscriptions", "connections-sign-in"].includes(name) && typeof deps.hostAsks === "function") {
    try { data.hostAsks = deps.hostAsks(); }
    catch { data.hostAsks = []; }
  }
  // Issue #1293, PR 8: this console's own release, for a host's Upgrade on these pages and a newer-release wait's lever.
  // Issue #1356: and the System page, whose In line offers a host's upgrade where a job waits for one.
  if (["overview", "system", "fleet", "jobs", "host", "host-disk", "host-settings", "host-add", "run", "connections", "connections-subscriptions", "connections-sign-in", "updates"].includes(name) && typeof deps.consoleVersion === "string") data.consoleVersion = deps.consoleVersion;
  // The run page's fix button is for a run refused on this console's own host (issue #849): what the console fixes, it fixes here.
  if (["run", "resident-new", "config", "settings-defaults", "settings-notifications", "connections", "connections-subscriptions", "connections-sign-in", "connections-mcp"].includes(name) && typeof deps.selfHost === "function") {
    try { data.selfHost = deps.selfHost(); }
    catch { data.selfHost = null; }
  }
  // Issue #1734: who can answer, and who invited whom, for the page of who looks along: names alone, and never for an agent or the fleet chat.
  if ((who?.role === "viewer" || (who?.live === true && who?.role === undefined)) && who?.chat !== true && typeof deps.answerers === "function") {
    try { data.answerers = deps.answerers(); }
    catch { data.answerers = null; }
  }
  // Issue #1734: which messages a person switched off; not read is null, and the page then says so.
  if (reads.includes("devices")) {
    // Issue #849: the device store's listing, read on demand; never a secret, never a whole hash beyond the server.
    if (who?.role === "operator" && who?.chat !== true) try { data.people = typeof deps.people === "function" ? deps.people() : null; } catch { data.people = null; }
    try { data.devices = typeof deps.devices === "function" ? deps.devices() : null; }
    catch { data.devices = null; }
  }
  if (onTrigger) {
    // What the card draws, read once with the digest of those same bytes (`readTriggerGetsEntry`), and the digest only where a person's
    // form is drawn, because it covers the entry's prompt and secret references. Not for an agent, whose copy of the data has neither.
    if (reading !== null) {
      const forForm = who?.role === "operator" && who?.readOnly !== true;
      data.triggerGets = readTriggerGetsEntry({ triggersPath: deps.paths.triggersPath, projectsPath: deps.paths.projectsFile ?? null, index: q.index, withDigest: forForm, fs: reading });
      if (forForm) {
        try { const models = typeof deps.pricedModels === "function" ? deps.pricedModels() : []; data.modelChoices = Array.isArray(models) ? models : []; } catch { data.modelChoices = []; }
      }
    }
  }
  // Issue #1293 (PR 7): the watch rules, watch sources and answer rules as the file holds them, with the digest each form
  // carries, for an operator's form alone: a rule names secrets and queries no other role's page shows. The live hub's
  // load for an operator's page reads them too (`answererRead`'s rule), so a redraw keeps them. Issue #1359: a rule's board too,
  // whose issue links the rule's own form ("Change when it closes").
  // Issue #1359: New automation's watch and learning forms, and a watch rule's Edit tab, draw from the same read. Issue #1316: so do the
  // forms of a project's health targets.
  if (["project-health", "project-main", "watch", "watch-board", "answer-rules", "trigger-add", "trigger-edit"].includes(name) && typeof deps.paths?.triggersPath === "string" && (who?.role === "operator" || who?.live === true && who?.role === undefined) && who?.readOnly !== true) {
    data.fileForms = readFileFormEntries({ triggersPath: deps.paths.triggersPath, fs: deps.fs ?? nodeFs });
  }
  if (name === "fleet" || name === "jobs") {
    try {
      const plan = typeof deps.killSwitchPlan === "function" ? deps.killSwitchPlan({ paused: false }) : null;
      data.killSwitch = plan ? { disagreement: plan.disagreement ?? null, refused: plan.refused ?? null, resumeCommand: plan.resumeCommand ?? null, resumeArgv: Array.isArray(plan.resumeArgv) ? [...plan.resumeArgv] : null, deploymentShown: typeof plan.deploymentShown === "string" ? plan.deploymentShown : null, otherShown: typeof plan.otherShown === "string" ? plan.otherShown : null } : null;
    } catch { data.killSwitch = { refused: "The deployment's kill switch could not be read." }; }
  }
  // Each read of the page, as a function that makes it and fills `data` with its answer or with what that read draws
  // when it failed. Nothing is read yet: the waves at the end of this function start them.
  const watchRead = async () => {
    if (name === "watch" || name === "watch-board") data.watch = await askedOr(() => loadWatchData(deps.watch, q, { board: name === "watch-board", privateRead: who?.role === "operator" && who?.live !== true }), { unavailable: true });
  };
  // Issue #1097: the dispatcher's declaration and its state; an operator's read keeps each event's fields and a shortened
  // response id, every other role's leaves them out (dispatchers-view.mjs).
  const dispatchersRead = async () => {
    // Issue #1259: Automation's All lists them too, by the same read, without one's journal.
    if (!["dispatchers", "automation", "watch"].includes(name)) return;
    const role = who?.role === "operator" && who?.live !== true ? "operator" : "viewer";
    data.dispatchers = await askedOr(async () => {
      if (!deps.dispatchers) return { unavailable: true };
      if (name === "automation") return { list: await deps.dispatchers.list(role), one: null };
      // A dispatcher's page: that one, and the others' ids for its links.
      const id = typeof q.id === "string" && q.id !== "" ? q.id : null;
      const wf = typeof q.wf === "string" && q.wf !== "" ? q.wf : null;
      // Issue #1711: Watch lists them all, with what each did today.
      if (name === "watch" || id === null) return { list: typeof deps.dispatchers.overview === "function" ? await deps.dispatchers.overview(role) : await deps.dispatchers.list(role), one: null };
      const [list, one] = await Promise.all([deps.dispatchers.list(role), deps.dispatchers.one(id, role, { wf })]);
      return { list, one };
    }, { unavailable: true });
  };
  // Issue #1359: what the Automations list reads beside the snapshot: what never takes effect (`applies.never`, over this load's
  // snapshot, which asks Valkey nothing), the drive switch of each roadmap that drives, and for an operator's switches on a console
  // that takes changes the digest of each entry as the file holds it (`readTriggerDigests`).
  const automationReads = async () => {
    if (name !== "automation") return;
    const role = who?.role === "agent" ? "agent" : who?.role === "operator" ? "operator" : "viewer";
    if (typeof deps.applies?.never === "function") {
      try { data.never = deps.applies.never(data.snapshot, role); } catch { data.never = null; }
    }
    const drives = (Array.isArray(data.snapshot?.projects?.projects) ? data.snapshot.projects.projects : []).filter((p) => p?.roadmap?.mode === "drive" && typeof p.id === "string").map((p) => p.id);
    if (reads.includes("driveStates") && drives.length > 0) data.driveStates = typeof deps.roadmap?.driveStates === "function" ? await askedOr(() => deps.roadmap.driveStates(drives), { unreadable: "error" }) : { unreadable: "error" };
    // A caller may hand its own reader (`deps.triggerDigests`, the goldens' stand-in for a file whose folders are a temporary path).
    if (formsDrawn(who)) data.triggerDigests = typeof deps.triggerDigests === "function" ? deps.triggerDigests() : typeof deps.paths?.triggersPath === "string" ? readTriggerDigests({ triggersPath: deps.paths.triggersPath, fs: deps.fs ?? nodeFs }) : null;
  };
  const answererRead = async () => {
    // The draft for the request that is open on Tasks and on Needs you is `taskRequestsRead`'s; the fleet chat's copy of Needs you has none.
    if ((["answer-rules", "run"].includes(name) || (name === "parked" && who?.chat === true)) && deps.answerer) {
      const operatorRead = who?.role === "operator" || who?.live === true && who?.role === undefined;
      try { data.answerer = await drawn(() => deps.answerer.read({ role: operatorRead ? "operator" : who?.role ?? "viewer", ...(name === "run" && operatorRead ? { runId: q.id } : {}), within })); }
      catch { data.answerer = { state: "unavailable", partial: true, rows: [] }; }
    }
  };
  // Issue #1268: what learning automations suggest, for Home's and Watch's pi suggests: a model's words, an operator's alone.
  const suggestionsRead = async () => {
    if (["overview", "watch"].includes(name) && (who?.role === "operator" || who?.live === true && who?.role === undefined) && typeof deps.dispatchers?.proposed === "function") {
      data.suggestions = await askedOr(() => deps.dispatchers.proposed("operator"), { rows: [], unreadable: "valkey" });
    }
  };
  const gatewayRead = async () => {
    if (privateReads && ["sandboxes", "run"].includes(name) && typeof deps.gatewayView === "function") {
      try { data.browserGateways = await asked(() => deps.gatewayView()); } catch { data.browserGateways = { enabledHosts: [], sessions: [], problem: "Browser-terminal information could not be read. Use the native terminal route." }; }
    }
  };
  const sandboxesRead = async () => {
    if (privateReads && name === "sandboxes") {
      try { data.sandboxes = await asked(() => deps.sandboxes.read(q)); } catch { data.sandboxes = null; data.readFailed = true; }
      // Issue #1713: a workspace and a shell are named by their task, never by their run's id, where its record can be read.
      if (q.gatewaySelect !== true) await runNamesRead(sandboxRunIds(data.sandboxes));
    }
  };
  // Issue #1360: every sandbox that waits for an answer, over all hosts. Its own read of the deployment, whose snapshot no other card
  // here draws; none for an agent, nor for the fleet chat, which are told of no wait (`pausesRead`).
  const pausedSandboxesRead = async () => {
    if (!privateReads || name !== "sandboxes" || who?.chat === true || who?.role === "agent" || typeof deps.fleet?.snapshot !== "function" || typeof deps.fleet.questionPause?.read !== "function") return;
    data.pausedSandboxes = await askedOr(() => readPausedSandboxes(deps.fleet, askedOr), { unread: true });
  };
  const sandboxRunRead = async () => {
    // The run a kept workspace came from, for what opens: its record's `loaded`, unknown when it cannot be read. A read that
    // failed is not a record with nothing in it, so it says so rather than "not recorded". `readRunById` answers that and does not
    // throw: `{ unreadable }` or `{ invalid }`, and only `{ missing }` means both places were read and hold none.
    if (privateReads && name === "sandboxes" && typeof q.id === "string" && typeof deps.fleet?.runById === "function") {
      // Which kept workspace the page was opened for, for the pill's rule: the card that draws this read is that row's.
      data.sandboxPicked = { id: q.id, host: typeof q.host === "string" ? q.host : null };
      let found = null;
      try { found = await runByIdOf(q.id); } catch { found = { unreadable: true }; }
      data.sandboxRun = found?.record ?? null;
      if (found?.unreadable || found?.invalid) data.sandboxRunUnread = true;
    }
  };
  // Issue #1365: the receivers' and pollers' heartbeats. Null where they could not be read, which is never "none runs".
  const intakeRead = async () => {
    if (!reads.includes("intake")) return;
    data.intake = typeof deps.intake === "function" ? await askedOr(() => Promise.resolve().then(() => deps.intake()).catch(() => null), null) : null;
  };
  const hostLoadsRead = async () => {
    // What the hosts published (issue #800). A missing or failed read is unknown, never an error page and never "the same".
    if (reads.includes("hostLoads")) {
      // A read that threw is marked (issue #962): null alone is also a console that wires no such read, and the trigger
      // page's card must say the hosts could not be read, never that no live host can run the trigger's jobs.
      try { data.hostLoads = typeof deps.hostLoads === "function" ? await asked(() => deps.hostLoads()) : null; } catch { data.hostLoads = null; data.hostLoadsUnread = true; }
    }
  };
  // The projects file's order, which a project's colour is its place in (`projectSlot`), for a page that reads no snapshot. A
  // file that cannot be read leaves the tags plain, as every page's are then.
  const projectColoursRead = () => {
    try { data.projects = typeof deps.projects === "function" ? { projects: (deps.projects()?.projects ?? []).map((p) => ({ id: p?.id })) } : null; } catch { data.projects = null; }
  };
  // Issue #1360: Zero touch's question groups beside the runs, and what Home suggests of them (#1314), over 7 days: an operator's own load alone, as that page's are.
  // It folds two weeks of history, so a live tick keeps the panel the page was opened with (`asksKept`).
  const questionGroupsRead = async () => {
    if (!reads.includes("questionGroups")) return;
    if (who?.live === true) { data.asksKept = true; return; }
    if (who?.role !== "operator") return;
    // Its steps follow one another, each with a bound of two seconds. They are a side card's, so on a Valkey that does not
    // answer they end with the page's other reads, in Zero touch's own words, rather than hold the page to its deadline.
    const spare = deadline.within(Infinity) - RUNS_ASKS_READ_MS;
    const asksWithin = (ownMs) => Math.max(1, Math.min(within(ownMs), deadline.within(Infinity) - spare));
    let got = null;
    try { got = typeof deps.zeroTouch === "function" ? await drawn(() => deps.zeroTouch({ windowDays: 7, project: name === "project-runs" ? q.id : null, scopeId: null, role: "operator", within: asksWithin })) : null; } catch { got = null; }
    data.zeroTouch = zeroTouchView(got, { role: "operator", windowDays: 7, nowMs: now });
  };
  // Issue #1308: what the runs of `days` delivered, by the one reader Spend and Models use, as this role may read it. A read that
  // failed, or that the page's deadline cut, is `unavailable`: never a zero. The log gets a failure's code alone.
  const outcomesAsk = async ({ days, filters = {}, query = {}, starts = null }) => {
    if (outcomesWithheld(query, who?.role)) return outcomesView(null, { query: { ...query, days }, role: who?.role });
    let got = null;
    try { got = typeof deps.outcomes === "function" ? await drawn(() => deps.outcomes({ days, filters, within })) : null; }
    catch (err) {
      const kind = [err?.code, err?.name].find((v) => typeof v === "string" && /^[A-Za-z0-9_]{1,40}$/.test(v)) ?? "error";
      if (!(err instanceof PageDeadlinePassed)) try { deps.log?.(`console: the outcomes read failed (${kind})`); } catch { /* a log that cannot be written fails no page */ }
    }
    return outcomesView(got?.report, { query: { ...query, days }, role: who?.role, names: got?.names ?? [], dashboard: who?.dashboard === true, starts });
  };
  const outcomesRead = async () => {
    if (!reads.includes("outcomes")) return;
    if (name === "runs" || name === "project-runs") {
      // A side card's: it folds the whole history, so a live tick keeps the panel the page was opened with.
      if (who?.live === true) { data.deliveredKept = true; return; }
      const project = typeof q.filter?.project === "string" ? q.filter.project : null;
      const got = await outcomesAsk({ days: OUTCOME_DAYS[0], filters: project === null ? {} : { project } });
      data.delivered = { ...got, by: null, list: null, names: [] };
      return;
    }
    data.outcomes = await outcomesAsk({ days: q.days, query: q, filters: Object.fromEntries(OUTCOME_SPLITS.filter(([key]) => typeof q[key] === "string").map(([key]) => [key, q[key]])) });
    // The tasks the list draws, by name: a stranger's text, so an operator's own load alone. A dashboard's copy has no list, so none (#1312).
    if (who?.role !== "operator" || who?.chat === true || typeof deps.fleet?.workTitles !== "function") return;
    const items = [...new Set([...(data.outcomes.newest ?? []), ...(data.outcomes.list?.rows ?? [])].map((r) => workItemOfRun(r)).filter((item) => typeof item === "string"))];
    if (items.length > 0) data.workTitles = await askedOr(() => titlesInParts(deps.fleet, items), { unreachable: true });
  };
  // Issue #1572: one project's week and, for an operator's own load, what the runs taught (epic #1327): the project the page is
  // narrowed to, else the one it was asked of, else the file's first. Its folder names and decisions are read for nobody else.
  const weekRead = async () => {
    if (!reads.includes("week") || who?.dashboard === true) return;
    const projects = Array.isArray(data.snapshot?.projects?.projects) ? data.snapshot.projects.projects : [];
    const asked = typeof q.project === "string" && q.project !== "~" ? q.project : q.of ?? null;
    const project = projects.find((p) => p?.id === asked) ?? (asked === null ? projects[0] : undefined);
    const operator = who?.role === "operator" && who?.chat !== true;
    const quiet = (fn, fallback) => askedOr(() => Promise.resolve().then(fn).catch(() => fallback), fallback);
    const learned = async () => {
      if (!operator) return;
      data.learned = typeof deps.learned !== "function" ? { state: "unread", list: [] } : await quiet(() => deps.learned({ project: asked }), { state: "unread", list: [] });
    };
    const weekly = async () => {
      if (project === undefined) { data.week = { state: data.snapshot === undefined || asked !== null ? "unread" : "no-project" }; return; }
      const [got, decided] = await Promise.all([
        typeof deps.weeks?.read !== "function" ? null : quiet(() => deps.weeks.read({ project, week: q.week ?? null }), null),
        operator && typeof deps.roadmap?.decisions === "function" ? quiet(() => deps.roadmap.decisions([project.id], { words: true }), null) : null,
      ]);
      const open = (Array.isArray(decided?.rows) ? decided.rows : []).find((r) => r.project === project.id)?.open;
      const decisions = Array.isArray(open) ? open : [];
      if (operator) data.weekDecisions = decisions.map(({ id, question }) => ({ id, question }));
      data.week = weekShown(got, { role: operator ? "operator" : "viewer", goalName: operator ? goalsOfProject(data.goals ?? null, project.id)[0]?.name ?? null : null, decisions });
    };
    await Promise.all([learned(), weekly()]);
  };
  const zeroTouchRead = async () => {
    if (reads.includes("projectColours")) projectColoursRead();
    if (name === "zero-touch") {
      projectColoursRead();
      // A read that threw (issue #962) is caught, as before, and says so: `failure` is what the panel words, and the
      // console's log gets the error's code or kind. Never the error's own text on the page or in the log: it may name a
      // path or a host.
      try { data.zeroTouch = typeof deps.zeroTouch === "function" ? await drawn(() => deps.zeroTouch({ windowDays: q.days, project: q.project, scopeId: q.scope, role: who?.role, within })) : null; }
      catch (err) {
        // A read the page's deadline cut is no failure of this console (issue #988): it is unavailable, as the read's
        // own answer for a Valkey that did not answer is, with no reason of the console's and nothing for its log.
        if (err instanceof PageDeadlinePassed) data.zeroTouch = { state: "unavailable" };
        else {
          data.zeroTouch = { state: "unavailable", failure: "read-failed" };
          const kind = [err?.code, err?.name].find((v) => typeof v === "string" && /^[A-Za-z0-9_]{1,40}$/.test(v)) ?? "error";
          try { deps.log?.(`console: the Zero touch read failed (${kind})`); } catch { /* a log that cannot be written fails no page */ }
        }
      }
      // Role projection happens before page data can be inspected or reused, not just while rendering a group panel.
      data.zeroTouch = zeroTouchView(data.zeroTouch, { role: who?.role, windowDays: q.days, nowMs: now });
    }
  };
  const snapshotRead = async () => {
    if (reads.includes("snapshot")) {
      try {
        // Issue #1309 part 2: Home asks the same snapshot for the lanes of work in flight.
        const opts = { ...(reads.includes("waiting") ? { waiting: true } : {}), ...(reads.includes("work") ? { work: true } : reads.includes("workCards") ? { work: "cards", ...(who?.quick === true ? { workQuick: true } : {}) } : {}) };
        const asOf = reads.includes("workCards") ? deps.fleet.needsMark?.() : undefined;
        data.snapshot = await asked(() => (Object.keys(opts).length > 0 ? deps.fleet.snapshot(opts) : deps.fleet.snapshot()));
        // Issue #1308: the bars of the last day, on the two pages that draw them, say it of the same runs as the lists do. A copy: the snapshot is kept.
        if (["overview", "timeline"].includes(name) && Array.isArray(data.snapshot?.runsDay?.runs)) data.snapshot = { ...data.snapshot, runsDay: { ...data.snapshot.runsDay, runs: await withUnchanged(data.snapshot.runsDay.runs, DAY_MARK_MAX) } };
        // Issue #1309: a page that read all the one count stands on hands it on, so every other page's badge says what this list does.
        if (reads.includes("workCards")) deps.fleet.noteNeeds?.(data.snapshot, asOf);
        // Issue #1310: what a review found on the cards that say it found something, a second agent's words: an operator's alone.
        if (reads.includes("workCards") && findingsLoad(who) && typeof deps.work?.findingsMany === "function") {
          const found = Object.values(data.snapshot?.work?.cards ?? {}).flat().filter((c) => c?.verdict?.count > 0 || c?.verdict?.yours > 0).map((c) => c.item);
          if (found.length > 0) data.boardFindings = await askedOr(() => deps.work.findingsMany(found), { unread: true });
        }
      } catch (err) {
        data.snapshot = null;
        // Issue #737: the page's primary read failed, so the hub may keep the last good panels and say `stale`.
        data.readFailed = true;
        // Issue #988: the read did not fail, the page's deadline cut it (or had passed before it could be made); or
        // Valkey answered it, with an error. Either way a page's sentence must not say Valkey could not be read.
        // Issue #1073: with the reply's code, and a fault of the console's own code said as one, in its log too.
        snapshotFailed(err);
        // Issue #844: what the deployment's files hold needs no Valkey, so a page still draws it rather than an empty
        // list. Absent where the reader has none or it throws: a panel then says the fact could not be read.
        try { if (typeof deps.fleet?.fileViews === "function") data.files = deps.fleet.fileViews() ?? null; } catch { data.files = null; }
        // Issue #988: a trigger's instruction and task texts are in the triggers file too, and an operator's page said
        // they could not be read. Read here for an operator's own page load alone: never for a viewer or an agent, whose
        // page shows no text, and never for the hub, whose data several sessions share. The file views above keep
        // dropping the texts for that reason. Issue #1359: on an automation's Edit tab, whose Every field quotes them, and no other.
        if (name === "trigger-edit" && who?.role === "operator" && who?.live !== true && typeof deps.paths?.triggersPath === "string") {
          try {
            const read = readTriggersWithInstructions({ triggersPath: deps.paths.triggersPath, includeTasks: true, fs: reading });
            data.fileTexts = { instructions: read.instructions ?? {}, tasks: read.tasks ?? {} };
          } catch { data.fileTexts = null; }
        }
      }
      // The row and its texts from the load's one reading too, where it gave a document: the snapshot read the file
      // at its own moment, and a page drawn from both said two things of one file. A reading that failed leaves what
      // the snapshot holds, which the card says is the last read (`triggerGets`).
      if (reading !== null) {
        let read = null, entries = null;
        try { read = readTriggersWithInstructions({ triggersPath: deps.paths.triggersPath, projects: (data.snapshot ?? data.files)?.projects?.projects ?? null, includeTasks: true, fs: reading, onEntries: (all) => { entries = all; } }); } catch { read = null; }
        if (Array.isArray(read?.view?.triggers)) {
          if (data.snapshot) data.snapshot = { ...data.snapshot, triggers: read.view, triggerInstructions: read.instructions ?? {}, triggerTasks: read.tasks ?? {} };
          else if (data.files) data.files = { ...data.files, triggers: read.view };
          // Issue #1710: the two fields whose form is their JSON start as the entry has them, never empty. An operator's Edit tab alone, and no other field of it.
          if (name === "trigger-edit" && who?.role === "operator") {
            const run = entries?.[q.index]?.run ?? {};
            data.triggerEntryJson = Object.fromEntries([["onlyWhenOff", 0], ["mergeGrant", 2]].filter(([key]) => run[key] !== undefined).map(([key, indent]) => [key, JSON.stringify(run[key], null, indent)]));
          }
        }
      }
    }
  };
  const setupRead = async () => {
    if (reads.includes("setup")) {
      try { data.setup = setupFacts(typeof deps.setup === "function" ? await drawn(() => deps.setup({ role: who.role, snapshot: data.snapshot, within })) : null, { role: who.role ?? "operator" }); }
      catch { data.setup = setupFacts(null, { role: who.role }); }
    }
  };
  // The live hub's load, which one or more operators' streams show, reads what an operator's page does: else its first update would take it away.
  const forOperators = who?.role === "operator" || (who?.live === true && who?.role === undefined);
  /** Whether the Assistant is on. A live update whose read of it failed draws what the last one said, and takes no panel away. */
  const assistantState = async () => {
    const got = await askedOr(() => Promise.resolve().then(() => deps.fleetChat.state()).catch(() => null), null);
    if (got !== null && got.state !== "unknown") { ASSISTANT_STATE.set(deps, got); return got; }
    return who.live === true ? ASSISTANT_STATE.get(deps) ?? got : got;
  };
  // Issue #1762: how far setting up is, for its two pages and for Home. It waits for nothing of the queue: what it stands on is on this machine, and a
  // deployment whose queue is still starting is one that is being set up. Only what the fleet does say, that something ran, ends it.
  const setupTalkRead = async () => {
    if (!reads.includes("setupTalk")) return;
    const s = data.snapshot ?? null, ran = s !== null && !isFirstRun({ role: "operator", now, data }) && (s.everRan === true || (Array.isArray(s.runs) && s.runs.length > 0) || (Array.isArray(s.runsDay?.runs) && s.runsDay.runs.length > 0));
    try { data.setupTalk = await drawn(() => readSetupTalk(deps.setupTalk ?? null, { page: name, role: who?.live === true && who?.role === undefined ? "operator" : who?.role ?? null, live: who?.live === true, now, firstRun: !ran, started: name === "setup-talk" && typeof q.started === "string" ? q.started : null, startOf: deps.fleet?.newTask?.startOf ?? null })); }
    catch { data.setupTalk = { state: "none" }; }
  };
  const modelsRead = async () => {
    if (reads.includes("models")) {
      // Issue #1073: with no snapshot the view is handed the file views too, so the files it reads are the ones this
      // load read (`data.files`, set where the snapshot failed).
      try { data.models = typeof deps.modelsView === "function" ? await drawn(() => deps.modelsView(data.snapshot, { within, files: data.files ?? null, comparisonDays: name === "models" || name === "models-all" || name === "model-pool" || q.advice ? Number(q.days ?? COMPARISON_DAYS[0]) : null, ...(["trigger", "trigger-edit", "automation"].includes(name) ? { history: false } : {}) })) : null; }
      catch { data.models = null; }
      // Issue #1605: a login by the name a person gave it, on an operator's page alone.
      if (["models", "models-all", "models-edit"].includes(name) && who?.role === "operator" && typeof readLoginText === "function") data.loginText = await drawn(() => readLoginText()).catch(() => null) ?? null;
      // Issue #1683: the models a pool's form offers.
      if (name === "model-pool" && who?.role === "operator") { try { const models = typeof deps.pricedModels === "function" ? deps.pricedModels() : []; data.modelChoices = Array.isArray(models) ? models : []; } catch { data.modelChoices = []; } }
    }
    // Issue #1361: what doctor asks about models. The proxy's address goes to an operator's page alone.
    if (reads.includes("modelChecks")) {
      try { data.modelChecks = typeof deps.modelChecks === "function" ? modelChecksFacts(deps.modelChecks(), { fields: who.role === "operator" }) : null; }
      catch { data.modelChecks = null; }
    }
  };
  const secretsRead = async () => {
    if (reads.includes("secrets")) {
      // Issue #962: with no snapshot the declarations still come from the files (`data.files`, set where the snapshot failed).
      try { data.secrets = typeof deps.secretsView === "function" ? await deps.secretsView(data.snapshot, data.files ?? null) : secretsView({ snapshot: data.snapshot, files: data.files ?? null, env: deps.env ?? {} }); }
      catch { data.secrets = null; }
    }
  };
  // Issue #1362: what other machines answered of their settings in the last ten minutes, an operator's alone and never a model's. It names machines and bundles, so it
  // is read once the snapshot is there.
  const machineAnswersRead = () => {
    if (reads.includes("machineSettings") && who?.role === "operator" && who?.chat !== true && typeof deps.machineAnswer === "function") {
      const of = (host) => { try { return deps.machineAnswer("settings-read", host); } catch { return null; } };
      if (typeof q.host === "string" && name !== "connections") data.machineSettings = of(q.host);
      // This console's own machine: its files, by the reader its worker answers another console with.
      try { data.ownSettings = typeof deps.ownSettings === "function" ? deps.ownSettings() : null; } catch { data.ownSettings = null; }
      if (name === "secrets") {
        const bundles = data.snapshot?.triggers?.secretBundles, ids = Array.isArray(bundles) ? bundles.map((b) => b?.id) : Object.keys(bundles ?? {});
        try { data.bundleTries = (data.snapshot?.hostBudgets ?? []).flatMap((h) => ids.map((bundle) => { const got = deps.machineAnswer("bundle-try", h?.name, bundle); return got === null ? null : { host: h.name, bundle, at: got.at, shown: got.shown }; })).filter((t) => t !== null); } catch { data.bundleTries = []; }
      }
      if (name === "connections") try { data.globalFiles = deps.machineAnswer("global-files", q.host ?? data.snapshot?.doctorSelf ?? data.selfHost); } catch { data.globalFiles = null; }
      if (["config", "settings-notifications", "connections"].includes(name)) data.machineAnswers = Object.fromEntries((data.snapshot?.hostBudgets ?? []).map((h) => [h?.name, typeof h?.name === "string" ? of(h.name) : null]).filter(([, got]) => got !== null));
    }
  };
  const connectionsRead = async () => {
    if (reads.includes("connections")) {
      // Issue #1073: with no snapshot the triggers, the overlay, its MCP servers and the staged packages come from the files.
      try { data.connections = typeof deps.connections === "function" ? await drawn(() => deps.connections(data.snapshot, { within, files: data.files ?? null })) : null; }
      catch { data.connections = null; }
      // Issue #1605: the names and plans a person gave the logins, read for an operator's page alone; null is a read that failed.
      if (who?.role === "operator" && typeof readLoginText === "function") data.loginText = await drawn(() => readLoginText()).catch(() => null) ?? null;
      // Issue #1193: whether this console signs a connection in from the browser, and on which host.
      data.browserLogin = typeof deps.browserLogin === "function" ? deps.browserLogin() : null;
    }
  };
  const updatesRead = async () => {
    if (reads.includes("updates")) {
      try { data.updates = typeof deps.updates === "function" ? await drawn(() => deps.updates({ within })) : null; }
      catch { data.updates = null; }
    }
    if (reads.includes("agentTrials")) {
      try { data.agentTrials = typeof deps.agentTrials === "function" ? await drawn(() => deps.agentTrials()) : null; }
      catch { data.agentTrials = null; }
    }
  };
  const projectRead = async () => {
    if (reads.includes("project")) {
      // Issue #1363: the Overview draws no size, so its read works none out, and shares one walk of the run history (`makeOverviewReads`).
      const readView = name === "project-home" && typeof deps.projectOverview === "function" ? deps.projectOverview : deps.projectView;
      try { data.projectView = typeof readView === "function" ? await drawn(() => readView(q.id, data.snapshot, { within })) : { id: q.id, state: "unreadable" }; }
      catch { data.projectView = { id: q.id, state: "unreadable" }; }
      // Issue #1201: which skills the window's runs used, from their tool logs, for an operator's page alone (a
      // repository's skill names). One MGET of at most TOOL_LOG_BATCH_MAX runs, the newest.
      const ids = data.projectView?.loads?.jobIds;
      // A live load has no role where an operator looks along (`live.mjs`), and a viewer's own has theirs.
      if (name === "project-runs" && (who?.role === "operator" || (who?.live === true && who.role === undefined)) && Array.isArray(ids) && ids.length > 0 && typeof deps.fleet?.skillsUsedFor === "function") {
        try { data.projectView.loads.skillsUsed = await asked(() => deps.fleet.skillsUsedFor(ids)); }
        catch { data.projectView.loads.skillsUsed = { unreachable: true }; }
      }
    }
  };
  // Issue #1242: what a project's council did and what it knows, for its Settings. The settings themselves are the projects file's
  // (`projectRead`), so the page has them, and its form, while Valkey does not answer. None of it for an agent, whose page has no card.
  const projectCouncilRead = async () => {
    // A project's Overview says the mode in one word, and the file holds only half of it (#1241).
    if (name === "project-home" && who?.role !== "agent") {
      const entry = (Array.isArray(data.snapshot?.projects?.projects) ? data.snapshot.projects.projects : []).find((p) => p?.id === q.id) ?? null;
      if (entry?.council?.mode === "decide") data.councilStands = typeof deps.fleet?.councils?.standingOf !== "function" ? null : await askedOr(() => deps.fleet.councils.standingOf(entry).catch(() => null), null);
    }
    if (!["project", "project-council"].includes(name) || data.projectView?.state !== "ready" || who?.role === "agent" || !deps.paths) return;
    const council = data.projectView.council ?? null;
    const operator = who?.role === "operator";
    const files = { triggersPath: deps.paths.triggersPath, fs: deps.fs ?? nodeFs };
    // Whether one starts at all on these settings, priced as the preview prices them: it stands on the page as long as it is true.
    data.councilNoStart = councilOn(council) ? councilNoStart(council, councilCostOf(council, councilModelsOf(deps.paths, { fs: files.fs })), { person: operator ? "you" : "a person" }) : null;
    // The opening page says how its council stands, and that none starts: one word and one line of it.
    if (name === "project") {
      if (council?.mode === "decide") data.councilStands = typeof deps.fleet?.councilSwitch?.standing === "function" ? await askedOr(() => deps.fleet.councilSwitch.standing(data.projectView.councilEntry, {}), null) : null;
      return;
    }
    const triggers = (() => { try { return readTriggers(files)?.triggers ?? null; } catch { return null; } })();
    data.councilOff = Array.isArray(triggers) ? triggers.filter((t) => t.council === false).map((t) => ({ index: t.index, ...(t.name !== undefined && { name: t.name }), id: t.id ?? null, flow: t.flow ?? null })) : null;
    data.councilStanding = await standingAnswersOf(q.id, { ...files, counts: async () => (deps.knowledge ? (await askedOr(() => deps.knowledge.read({ role: "viewer", project: q.id, within }), null))?.counts?.[0] ?? null : null) });
    if (operator && who?.readOnly !== true) {
      const priced = (() => { try { return deps.pricedModels?.() ?? []; } catch { return []; } })();
      data.councilChoices = { models: councilModelChoices({ council, triggers, priced }), deciders: builtinClassifierRefs() };
    }
    if (council !== null) data.councilRecord = typeof deps.fleet?.councilRecord === "function" ? await askedOr(() => deps.fleet.councilRecord(q.id, data.projectView.councilWho, { texts: operator }), { unread: true }) : { unread: true };
    // Issue #1241: whether it decides now, and what is in the way of letting it: judged by what the press itself is (council-door.mjs).
    if (!councilOn(council)) return;
    const entry = data.projectView.councilEntry;
    const sw = deps.fleet?.councilSwitch;
    const [stands, hosts] = await Promise.all([typeof sw?.standing === "function" ? askedOr(() => sw.standing(entry, {}), null) : null, typeof sw?.hosts === "function" ? askedOr(() => sw.hosts(), null) : null]);
    data.councilStands = stands;
    data.councilDoor = councilDoor({ project: entry, stands, hosts, uncapped: uncappedHere({ triggersPath: deps.paths.triggersPath, capMicros: () => envelopeJobCap({ settingsFile: deps.paths.settingsFile, env: deps.env ?? {}, fs: files.fs }), fs: files.fs }) });
  };
  // Issue #1568: what a person keeps for every run of the project, by the rule of a task's (`settledRead`): the words are an operator's
  // load's, every other person reads how many, and an agent's page has no card.
  const projectSettledRead = async () => {
    if (!["project", "project-answers"].includes(name) || data.projectView?.state !== "ready" || who?.chat === true || who?.role === "agent" || typeof deps.fleet?.settledAnswers?.project !== "function") return;
    const got = await askedOr(() => deps.fleet.settledAnswers.project(q.id), { unread: true });
    data.projectSettled = got.unread ? { unread: true } : { count: got.settled.length, ...(findingsLoad(who) ? { answers: got.settled } : {}) };
  };
  // Issue #1316: the project's health targets as this reader's role may read them; a probe's path is an operator's alone.
  const projectHealthRead = async () => {
    if (!["project", "project-health"].includes(name) || data.projectView?.state !== "ready" || typeof deps.fleet?.health !== "function") return;
    data.projectHealth = await askedOr(() => deps.fleet.health({ project: q.id, role: findingsLoad(who) ? "operator" : "viewer" }).catch(() => ({ unread: "store-unreadable" })), { unread: "store-unreadable" });
  };
  // Issue #1416: what the project allows and blocks, and what its jobs were refused in seven days: hosts for an operator's load, how many
  // for every other (project-network.mjs).
  let refusedStarted = null;
  const projectRefusedRead = async () => {
    if (name === "project-secrets" && typeof deps.fleet?.refusedHosts === "function") await (refusedStarted = askedOr(() => deps.fleet.refusedHosts("operator", { timeoutMs: within(REFUSED_READ_MS) }).catch(() => null), null));
  };
  // Issue #1605: what a person called the logins, for the choice of one. Null is a read that failed, and the ids stand in.
  const projectLoginRead = async () => {
    if (name === "project-money" && who?.role === "operator" && who?.live !== true && typeof readLoginText === "function") data.loginText = await drawn(() => readLoginText()).catch(() => null) ?? null;
  };
  const projectNetworkRead = async () => {
    if (!["project", "project-secrets"].includes(name) || data.projectView?.state !== "ready") return;
    const refused = await refusedStarted;
    data.projectNetwork = projectNetworkOf({ id: q.id, projects: data.snapshot?.projects, refused, hosts: findingsLoad(who) });
  };
  /** What a project keeps for its runs, or null where that was not read. */
  const settledListOf = async (id) => {
    if (typeof deps.fleet?.settledAnswers?.project !== "function") return null;
    const got = await askedOr(() => deps.fleet.settledAnswers.project(id), { unread: true });
    return Array.isArray(got?.settled) ? got.settled : null;
  };
  // Issue #1254: a project's Roadmap tab reads its store. A read that does not answer is said, never drawn as an empty roadmap.
  const roadmapRead = async () => {
    if (!deps.roadmap) return;
    if (reads.includes("roadmap")) {
      // Issue #1363: an item's page reads every row the log keeps, for that item's history, and an update's page for its own row
      // and the update before it; the tab its newest ten.
      data.roadmap = await askedOr(() => (name === "project-roadmap-item" || name === "project-roadmap-update" ? deps.roadmap.read(q.id, { logRows: ROADMAP_ITEM_LOG_ROWS }) : deps.roadmap.read(q.id)), { unreadable: "timeout" });
      // Issue #1363: the roadmaps of the other projects that share this one's goal, which its path and slack are worked out over.
      const sharing = name === "project-roadmap" || name === "project-home" ? goalSharers(data.snapshot?.projects?.projects, data.goals ?? null, q.id) : [];
      if (sharing.length > 0) data.goalRoadmaps = await askedOr(() => deps.roadmap.readAll(sharing), { unreadable: "timeout" });
      // Issue #1242: what the project's council made of each request that waits here, in their order. A record holds no words of it.
      const ids = (Array.isArray(data.roadmap?.proposal?.requests) ? data.roadmap.proposal.requests : []).map(roadmapAskOf).map((ask) => (ask === null ? null : roadmapRequestId(q.id, ask)));
      if (ids.some((id) => id !== null) && typeof deps.fleet?.councils?.ofRoadmap === "function") {
        const got = await askedOr(() => deps.fleet.councils.ofRoadmap(ids.filter((id) => id !== null)).catch(() => null), null);
        data.roadmapCouncils = got === null ? { unreachable: true } : { rows: ids.map((id) => got.get(id) ?? null) };
      }
      // Issue #1674: the move pi suggests, with what it does to each goal, in words an operator reads.
      if (name === "project-roadmap" && who?.role === "operator" && who?.chat !== true && data.roadmap && !data.roadmap.unreadable && typeof deps.goals?.moved === "function") {
        const flagged = (Array.isArray(data.snapshot?.roadmapsWaiting?.rows) ? data.snapshot.roadmapsWaiting.rows : []).find((r) => r?.project === q.id)?.flagged ?? 0;
        const nowLimit = (data.snapshot?.projects?.projects ?? []).find((p) => p?.id === q.id)?.roadmap?.nowLimit ?? null;
        const tip = await askedOr(() => roadmapTip({ project: q.id, read: data.roadmap, councils: data.roadmapCouncils ?? null, flagged, moved: deps.goals.moved, nowLimit }), null);
        if (tip !== null) data.roadmapTip = tip;
      }
      // Issue #1363: the titles pi-dispatch keeps of the items on the lanes, for an operator's page alone and never a load made
      // for the fleet chat (a title is a stranger's text, which no model is given), as the Tasks page reads its cards' titles.
      const operator = who?.role === "operator" || (who?.live === true && who?.role === undefined);
      if (reads.includes("roadmapTitles") && operator && who?.chat !== true && typeof deps.fleet?.workTitles === "function") {
        const lanes = data.roadmap?.current?.roadmap?.lanes;
        const onLanes = lanes && typeof lanes === "object" ? ["now", "next", "later", "notPlanned"].flatMap((lane) => (Array.isArray(lanes[lane]) ? lanes[lane] : []).map((e) => (lane === "notPlanned" ? e?.ref : e))).filter((r) => typeof r === "string") : [];
        // Issue #1363: an item's page draws the item, its parent, its parts, what it is linked to and the open items no lane
        // holds, each with its title; the tab draws the lanes'.
        const refs = name === "project-roadmap-item" ? roadmapItemRefs(data.roadmap, q.item) : name === "project-roadmap-update" ? [...onLanes, ...roadmapUpdateRefs(data.roadmap)] : onLanes;
        if (refs.length > 0) data.roadmapTitles = await askedOr(() => deps.fleet.workTitles([...new Set(refs)]), { unreachable: true });
      }
      // Issue #1363: an update's page reads its newest update's run record (what it cost, and the field and the rule a refused plan
      // broke, which the store does not keep), and in drive mode the record of the run drive last started (a start the budget
      // split refused). PII-free records, every role's, as the run page reads them; one that does not answer is said, never none.
      if (reads.includes("roadmapUpdate") && typeof deps.fleet?.runById === "function") {
        const r = data.roadmap && !data.roadmap.unreadable ? data.roadmap : null;
        const last = r?.last && !r.last.corrupt && typeof r.last.jobId === "string" ? r.last.jobId : null;
        const logged = (Array.isArray(r?.log) ? r.log : []).find((row) => row?.writer?.kind === "roadmap-job" && typeof row.writer.jobId === "string")?.writer.jobId ?? null;
        const started = Array.isArray(r?.drive?.journal) && typeof r.drive.journal[0]?.startedJob === "string" ? r.drive.journal[0].startedJob : null;
        const recordOf = (id) => runByIdOf(id).then((run) => (run?.record ? { record: run.record } : run?.unreadable ? { unreadable: true } : { none: true })).catch(() => ({ unreadable: true }));
        const [update, drive] = await Promise.all([(last ?? logged) === null ? null : recordOf(last ?? logged), started === null ? null : recordOf(started)]);
        if (update !== null) data.roadmapUpdateRun = update;
        if (drive !== null) data.roadmapDriveRun = drive;
      }
    }
    // Issue #1708: the Projects page draws no roadmap; the chat's own read of it still says what each has in Now.
    if (reads.includes("roadmaps") && (name !== "projects" || who?.chat === true)) {
      const ids = (Array.isArray(data.snapshot?.projects?.projects) ? data.snapshot.projects.projects : []).filter((p) => p.roadmap && p.roadmap.mode !== "off").map((p) => p.id);
      // No snapshot, no projects file read: the roadmaps are unread, never an empty fleet.
      data.roadmaps = !data.snapshot ? { unreadable: "snapshot" } : ids.length > 0 ? await askedOr(() => deps.roadmap.readAll(ids), { unreadable: "timeout" }) : { rows: [] };
      // Issue #1363: the titles pi-dispatch keeps of the items every roadmap holds on Now, Next and Later, and of what closed in
      // the last 14 days, for an operator's page alone and never a load made for the fleet chat, as a project's tab reads its own.
      const operator = who?.role === "operator" || (who?.live === true && who?.role === undefined);
      if (reads.includes("roadmapTitles") && operator && who?.chat !== true && typeof deps.fleet?.workTitles === "function" && Array.isArray(data.roadmaps?.rows)) {
        const refs = data.roadmaps.rows.flatMap(({ read }) => {
          const lanes = read?.current?.roadmap?.lanes;
          const open = lanes && typeof lanes === "object" ? ["now", "next", "later"].flatMap((lane) => (Array.isArray(lanes[lane]) ? lanes[lane] : [])) : [];
          const done = Array.isArray(read?.facts?.done) ? read.facts.done.map((d) => d?.ref) : [];
          return [...open, ...done].filter((r) => typeof r === "string");
        });
        if (refs.length > 0) data.roadmapTitles = await askedOr(() => deps.fleet.workTitles([...new Set(refs)]), { unreachable: true });
      }
    }
    if (reads.includes("goalDecisions") && data.snapshot?.goalDecisions && !data.snapshot.goalDecisions.unreadable) {
      // Issue #1573: what each goal's decisions ask is the flow's words, so they are read for an operator's page or a live load an
      // operator's tab may draw, and never for the fleet chat or an agent; the counts are the snapshot's. On Home of the goals that
      // wait, on a project's Roadmap its own, with what was decided. Choices only where they can be used (REQ-CONSOLE-SECURITY (l)).
      const words = (who?.role === "operator" || (who?.live === true && who?.role === undefined)) && who?.chat !== true;
      const ids = name === "project-roadmap" ? [q.id] : data.snapshot.goalDecisions.rows.filter((r) => (name !== "project-home" || r.project === q.id) && (r.unread === true || r.open > 0)).map((r) => r.project);
      if (words && ids.length > 0) {
        const read = await askedOr(() => deps.roadmap.decisions(ids, { words: true }), { unreadable: "timeout" });
        // What the project's runs are still told of what was decided: that list has bounds of its own. Beside the decided ones alone.
        const got = name === "project-roadmap" && Array.isArray(read?.rows) && read.rows.some((r) => r.decided?.length > 0) ? { rows: await Promise.all(read.rows.map(async (r) => (Array.isArray(r.decided) ? decidedReach(r, await settledListOf(r.project)) : r))) } : read;
        data.goalDecisions = who?.readOnly === true && Array.isArray(got?.rows) ? { rows: got.rows.map((r) => (Array.isArray(r.open) ? { ...r, open: r.open.map(({ choices: _choices, suggested: _suggested, ...d }) => d) } : r)) } : got;
        const refs = [...new Set((Array.isArray(got?.rows) ? got.rows : []).flatMap((r) => (Array.isArray(r.open) ? r.open : [])).flatMap((d) => d.unblocks).map((ref) => ref.toLowerCase()))];
        if (refs.length > 0 && typeof deps.fleet?.workTitles === "function") data.decisionTitles = await askedOr(() => deps.fleet.workTitles(refs), { unreachable: true });
      }
    }
    if (reads.includes("roadmapWaiting") && data.snapshot) {
      // Issue #1357: which roadmaps wait is the snapshot's (its counts are every role's, and the badge's); what each asks in
      // words is read for those alone, for an operator's page or a live load an operator's tab may draw.
      const waiting = data.snapshot.roadmapsWaiting ?? null;
      const words = who?.role === "operator" || (who?.live === true && who?.role === undefined);
      if (waiting?.unreadable) data.roadmapWaiting = { unreadable: waiting.unreadable };
      else if (waiting !== null) {
        const ids = waiting.rows.map((r) => r.project);
        data.roadmapWaiting = words && ids.length > 0 ? await askedOr(() => deps.roadmap.waiting(ids, { words: true }), { unreadable: "timeout" }) : { rows: waiting.rows };
      }
    }
  };
  // Issue #1363: an item's own reads beside its roadmap's: its work record (#1309), for what was spent on it, as a task's page
  // reads it, and its project's measured item cost, what the last portfolio snapshot kept (#1318). Counts and money, every role's.
  const roadmapItemRead = async () => {
    if (!reads.includes("roadmapItem")) return;
    const task = typeof q.item === "string" ? q.item.toLowerCase() : null;
    const [work, cost] = await Promise.all([
      deps.work && task !== null ? askedOr(() => deps.work.ofItem(task), { unread: true }) : null,
      typeof deps.portfolioEvidence === "function" ? askedOr(() => Promise.resolve(deps.portfolioEvidence()).catch(() => ({ unread: true })), { unread: true }) : null,
    ]);
    data.roadmapItem = { work, cost, start: task === null ? null : await startOf(task, work) };
  };
  // Central lists: every declared list (with its lanes, on the fleet's Timeline), and on the Lists tab the one drawn
  // whole (`?id=`, else the first). A page's read (`keep: false`), so a GET writes nothing: not even the drop of a
  // project projects.json no longer names, which the list's next confirm keeps (list-view.mjs). No snapshot, no
  // projects file read: the lists are unread, never none.
  const listsRead = async () => {
    if (!reads.includes("lists") || !deps.roadmap?.lists) return;
    if (!data.snapshot) {
      data.centralLists = { unreadable: "snapshot" };
      return;
    }
    const v = data.snapshot.projects;
    const projectIds = v && !v.unreadable && !v.invalid && Array.isArray(v.projects) ? v.projects.map((p) => p?.id).filter((id) => typeof id === "string") : null;
    // Issue #1363: the Lists tab's table says how full each list's Now is, so its page reads every list's lanes too; the fleet
    // chat's read of the same page does not, so what the chat is handed stays as it was.
    data.centralLists = await askedOr(() => deps.roadmap.lists.all({ projectIds, lanes: name === "projects-timeline" || (name === "projects-lists" && who?.chat !== true) }), { unreadable: "timeout" });
    if (name !== "projects-lists" || !Array.isArray(data.centralLists?.lists)) return;
    const id = q.id ?? data.centralLists.lists[0]?.id ?? null;
    if (id !== null) data.listBoard = { id, read: await askedOr(() => deps.roadmap.lists.read(id, { projectIds, logRows: ROADMAP_LOG_ROWS }), { unreadable: "timeout" }) };
    // Issue #1720: and an operator's titles of the tasks it names.
    await loadListTitles(deps, { data, who, askedOr });
  };
  const residentItemsRead = async () => {
    // The item each open resident's question names, which marks that item of a roadmap parked: the resident's own words
    // (`residentQuestionItems`), read for an operator's load alone, on a console that takes changes or not, as its
    // resident's page reads them. A viewer's or an agent's load never holds one, so their roadmap marks no such item.
    // One read of the store, made only where the snapshot lists such a question; a read that fails marks none.
    const operator = who?.role === "operator" || who?.live === true && who?.role === undefined;
    if (!reads.includes("residentItems") || !operator || !data.snapshot || typeof deps.fleet?.residentQuestionItems !== "function") return;
    const ids = parkedResidentIds(data.snapshot);
    if (ids.length > 0) data.residentItems = await askedOr(() => deps.fleet.residentQuestionItems(ids), { unreachable: true });
  };
  const triggerListRead = async () => {
    if (name === "automation" || name === "starter") {
      // Issue #844: with no snapshot the rules still come from the files; what only Valkey says of them is marked unread.
      // Issue #962: with no file views either, the schedulers are as unread as with them. A list that only lacks its
      // rules would say "No next fire is published" of a Valkey nobody read.
      const listed = data.snapshot ?? (data.files ? { ...data.files, schedulersUnread: true } : data.snapshot === null ? { schedulersUnread: true } : null);
      try { data.triggerList = typeof deps.triggerList === "function" ? await drawn(() => deps.triggerList(listed, { within })) : triggerListOf({ snapshot: listed, now }); }
      catch {
        // The same input again, without the reader; and should the file views themselves be what it cannot take, none.
        try { data.triggerList = triggerListOf({ snapshot: listed, now }); } catch { data.triggerList = triggerListOf({ snapshot: null, now }); }
      }
    }
  };
  // Issue #1359 (row 11): the requests of work on other machines this console sent (a Start now, a copy of the triggers file, a
  // log's read), each read again until its machine answered, for the pages that ask them: an operator's load alone, since a log's
  // read holds its lines, and never one read for the fleet chat. Fleet's Jobs also reads which machine serves each schedule, as an
  // automation's page does, for its schedules that do not fire here.
  const elsewhereRead = async () => {
    const operator = (who?.role === "operator" || who?.live === true && who?.role === undefined) && who?.chat !== true && who?.readOnly !== true;
    if (operator && ["trigger", "trigger-history", "resident-history", "jobs"].includes(name) && typeof deps.elsewhereAsks === "function") {
      data.elsewhereAsks = await askedOr(() => Promise.resolve().then(() => deps.elsewhereAsks()).then((asks) => (Array.isArray(asks) ? asks : [])).catch(() => []), []);
    }
    if (name === "jobs" && typeof deps.scheduleZones === "function") {
      const crons = (data.snapshot?.triggers?.triggers ?? []).filter((t) => t?.type === "cron" && t.off !== true);
      if (crons.length > 0) data.scheduleZones = await askedOr(() => Promise.resolve().then(() => deps.scheduleZones(crons, { within })).catch(() => null), null);
    }
  };
  const triggerDetailRead = async () => {
    if (onTrigger) {
      // Issue #1359: which machines serve a schedule, and on which clock: its head's sentence says its time in their zone on every
      // tab, and the Overview says when another machine serves it. It needs the snapshot alone, so it starts now, beside History's
      // skew check below, and is waited for with the reads after it.
      const schedule = data.snapshot?.triggers?.triggers?.find((t) => t.index === q.index);
      const zoneRead = schedule?.type !== "cron" || typeof deps.scheduleZones !== "function" ? null
        : askedOr(() => Promise.resolve().then(() => deps.scheduleZones([schedule], { within })).catch(() => null), null).then((zones) => {
          data.scheduleZone = zones !== null && typeof zones === "object" && Object.hasOwn(zones, schedule.id) ? zones[schedule.id] : null;
        });
      // Which jobs in line a change would refuse: History's Before you change it. Its line read by the entry (`byEntry`,
      // issue #1359 row 4), as its Delete reads it: a job of it that a row above moved is its own, and one its row's number
      // matched that another entry queued is named apart.
      if (name === "trigger-history" && data.snapshot && typeof deps.fleet?.triggerSkew === "function") {
        try { data.snapshot = { ...data.snapshot, triggerSkew: { [q.index]: await drawn(() => deps.fleet.triggerSkew(q.index, data.snapshot.waiting, { timeoutMs: within(TRIGGER_SKEW_READ_MS), byEntry: true })) } }; } catch { /* An unreadable skew check remains unknown. */ }
      }
      data.triggerDetail = triggerDetailOf(data.snapshot, q.index, { now });
      // Issue #834: a trigger that holds a merge grant shows the gate's decisions on its runs, read from Valkey.
      const granted = data.snapshot?.triggers?.triggers?.find((t) => t.index === q.index);
      const gateKey = granted?.mergeGrant ? mergeGateKeyOf(granted) : null;
      const merging = name === "trigger" || name === "trigger-merging";
      // Issue #1309: this deployment's limit, which caps a follow-up too, and what the trigger's follow-ups did. Not for an agent, whose page
      // draws no such card and whose copy of the trigger holds the settings; nor where this trigger can have none, so no other page asks Valkey for it.
      const follows = who?.role === "agent" || !["trigger", "trigger-edit"].includes(name) ? null : followUpSettingsOf(granted ?? data.triggerGets?.trigger);
      // Issue #1325: what applies to its jobs, on its Overview, judged over this load's snapshot by the worker's own functions; a label
      // rule that names no repository is judged for the repository it last ran in, as the card's rows are; never for an agent token,
      // whose copy names no repository a run worked in.
      const last = granted === undefined || who?.role === "agent" || granted.type === "cron" || typeof granted.repository === "string" ? null : (data.triggerDetail?.lastRuns ?? []).find((r) => typeof r?.target === "string" && typeof r.kind === "string" && r.kind !== "local") ?? null;
      const place = last === null ? null : { kind: last.kind, repo: last.target.replace(/[#!]\d+$/, "") };
      // Issue #1359: the reads below need the snapshot alone, so they start together, each ending by its own bound or the deadline.
      await Promise.all([
        // Issue #834: a trigger that holds a merge grant shows the gate's decisions on its runs, read from Valkey.
        async () => {
          if (!merging || gateKey === null || !deps.mergeGate) return;
          data.mergeGateJournal = await askedOr(() => deps.mergeGate.journal(gateKey), { unread: true });
          // Issue #1315: why the second agent asked for a person: what a model wrote, so an operator's alone.
          if (name === "trigger-merging" && wordsLoad(who) && !data.mergeGateJournal.unread && deps.mergeGate.notesOf) data.mergeNotes = await askedOr(() => deps.mergeGate.notesOf(data.mergeGateJournal.decisions), {});
        },
        // Issue #1315: each class's record and this deployment's own floor. The digest a record is kept under covers the entry's prompt, so it stays here.
        async () => {
          if (!["trigger", "trigger-merging", "trigger-history"].includes(name) || gateKey === null || who?.role === "agent" || !deps.paths?.triggersPath) return;
          const file = readMergeGrantFile({ triggersPath: deps.paths.triggersPath, projectsFile: deps.paths.projectsFile, index: q.index, fs: deps.fs });
          data.mergeShadowKept = file?.kept ?? null;
          data.mergeFloor = file?.floor ?? null;
          data.mergeRecord = typeof file?.digest === "string" && deps.mergeGate?.recordsOf ? await askedOr(() => deps.mergeGate.recordsOf(file.digest), { unread: true }) : { unread: true };
        },
        // Issue #1228: the stop every worker reads, for the grant's merging in short on the Overview: unreadable is said, never read
        // as running. The Merging tab reads it beside the snapshot (`mergeStopRead`).
        async () => { if (name === "trigger" && gateKey !== null && deps.mergeGate?.stopOf) data.mergeGateStop = await askedOr(() => deps.mergeGate.stopOf(), { unreadable: "error" }); },
        async () => {
          if (follows === null) return;
          data.followUps = {
            deployment: deps.paths ? deploymentCapOf({ rm: { readSettingsView }, paths: deps.paths, env: deps.env, fs: deps.fs }) : null,
            totals: follows.none || follows.unset === true || name !== "trigger" || data.triggerDetail === null || typeof deps.fleet?.followUpTotals !== "function" ? { unread: true } : await askedOr(() => deps.fleet.followUpTotals(data.triggerDetail, { whole: data.snapshot?.recordsWhole === true, timeoutMs: within(FOLLOW_UPS_READ_MS) }), { unread: true }),
          };
        },
        // Issue #1310: its chain's counts over 30 days, for every role (counts and money, no words), from the same items' records.
        async () => {
          if (name !== "trigger" || data.triggerDetail === null || typeof deps.fleet?.chainTotals !== "function") return;
          data.chain = await askedOr(() => deps.fleet.chainTotals(data.triggerDetail, { whole: data.snapshot?.recordsWhole === true, timeoutMs: within(FOLLOW_UPS_READ_MS) }), { unread: true });
        },
        // And its Plan: the plans of the project whose goals it works on, if any, over 30 days (`chainPlans`).
        async () => {
          if (name !== "trigger" || typeof deps.chainPlans !== "function") return;
          data.chainPlans = await askedOr(() => Promise.resolve().then(() => deps.chainPlans(q.index)).catch(() => null), null);
        },
        // Issue #1308: what its runs of 30 days delivered, off the Outcomes page's reader, and what all of them cost, as Spend has it.
        async () => {
          const t = data.triggerDetail?.trigger ?? null;
          if (name !== "trigger" || t === null || opensNoPullRequest(t)) return;
          // Issue #1710: and by the model that wrote each, and by week.
          const got = await outcomesAsk({ days: 30, filters: { trigger: outcomeKeyOf(t) }, query: { by: "model" }, starts: weekStarts(now) });
          data.delivered = { ...got, list: null, names: [] };
        },
        // Issue #1724: what a person last changed of it, with its runs before and since. Not for an agent: what a person changed is a person's.
        async () => {
          const t = data.triggerDetail?.trigger ?? null;
          if (name !== "trigger" || t === null || who?.role === "agent" || typeof deps.automationChanged?.read !== "function" || !deps.paths?.triggersPath) return;
          const report = opensNoPullRequest(t) || typeof deps.outcomes !== "function" ? null : async () => (await drawn(() => deps.outcomes({ days: 90, filters: { trigger: outcomeKeyOf(t) }, within })))?.report ?? null;
          const got = await askedOr(() => changedAutomation({ store: deps.automationChanged, triggersPath: deps.paths.triggersPath, fs: deps.fs ?? nodeFs, index: q.index, detail: data.triggerDetail, report }), null);
          data.automationChanged = got?.changed ?? null;
          data.automationMade = got?.made ?? null;
        },
        async () => {
          if (name !== "trigger" || data.triggerDetail === null || automationSpendStarted === null) return;
          let got = null;
          try { got = spendNumbers(await drawn(() => automationSpendStarted)); } catch { got = null; }
          data.automationSpend = got === null || got.byAutomation === null ? { unread: true } : { row: got.byAutomation.find((r) => r.row === q.index + 1) ?? null, short: got.coverage.short };
        },
        // The reader's own round trip to Valkey ends by its own bound; one that throws is not read, never a table of free rows.
        async () => { if (name === "trigger" && data.snapshot && granted) data.applies = typeof deps.applies?.of === "function" ? await askedOr(() => Promise.resolve().then(() => deps.applies.of(q.index, data.snapshot, { role: who?.role ?? "viewer", ...(place === null ? {} : { place }) })).catch(() => ({ unavailable: true })), { unavailable: true }) : { unavailable: true }; },
        // The schedule's machines' zone, started above.
        async () => { if (zoneRead !== null) await zoneRead; },
        async () => { if (name === "trigger-history" && data.triggerDetail !== null) data.triggerDetail = { ...data.triggerDetail, history: await withUnchanged(data.triggerDetail.history) }; },
        // Issue #1359: the titles of the tasks History names (its runs and what waits), an operator's alone, read once its rows are known.
        async () => {
          if (name !== "trigger-history" || who?.chat === true || who?.role !== "operator" || data.triggerDetail === null || typeof deps.fleet?.workTitles !== "function") return;
          const d = data.triggerDetail;
          const byId = new Map((data.snapshot?.waiting?.rows ?? []).map((r) => [r?.jobId, r]));
          const items = [...new Set([...(d.history ?? []).slice(0, 60).map(workItemOfRun), ...(d.queued ?? []).map((row) => { const w = byId.get(row.jobId ?? row.id) ?? row; return typeof w.item === "string" ? w.item : workItemOfRun({ kind: d.trigger?.forge ?? null, target: w.target }); })].filter((item) => typeof item === "string"))].slice(0, 40);
          if (items.length > 0) data.workTitles = await askedOr(() => deps.fleet.workTitles(items), { unreachable: true });
        },
      ].map((read) => read()));
      // Issue #962: which bundle a trigger's project binds is the triggers file's and the projects file's to say, so with
      // no snapshot it is read from the file views. No run is asked for: the card names the bundle, not what a run received.
      if (data.snapshot === null && Array.isArray(data.files?.triggers?.triggers)) {
        try { data.fileBundles = secretBundlesView({ triggers: data.files.triggers, settings: data.files.settings, env: deps.env ?? {}, projects: data.files.projects }) ?? { bundles: [], byIndex: {} }; } catch { /* left unset: the card says the bundles are not known */ }
      }
    }
  };
  // Issue #1359: the stop every worker reads, on an automation's Merging tab whether or not it holds a grant, since the stop is every
  // grant's. It needs nothing of the snapshot, so it is read beside it.
  const mergeStopRead = async () => {
    if (name === "trigger-merging" && deps.mergeGate?.stopOf) data.mergeGateStop = await askedOr(() => deps.mergeGate.stopOf(), { unreadable: "error" });
  };
  const fireCheckRead = async () => {
    // Made at the top of the load, so past the deadline its answer is taken where it has one and not waited for where it has none.
    if (fireCheck !== null) data.triggerFireCheck = await askedOr(fireCheck, () => ({ refusal: FIRE_CHECK_UNREAD }));
  };
  const editorRead = async () => {
    // Issue #1605: the names and plans of the logins, for its choice of one. Null is a read that failed, and the ids stand in.
    if ((name === "trigger-edit" || name === "resident-edit") && who?.role === "operator" && who?.live !== true && typeof readLoginText === "function") data.loginText = await drawn(() => readLoginText()).catch(() => null) ?? null;
    if (name === "trigger-edit" || name === "trigger-history" || name === "trigger-add") {
      try { data.triggerEditor = typeof deps.triggerEditor === "function" ? await deps.triggerEditor() : readTriggerEditor({ paths: deps.paths ?? {}, env: deps.env ?? {} }); } catch { data.triggerEditor = {}; }
    }
  };
  const hostHistoryRead = async () => {
    if (MACHINE_PAGES.includes(name)) {
      try { const history = await runsPageOf({ filter: { host: q.name }, limit: RUNS_PER_PAGE }); data.hostHistory = { ...history, records: await withUnchanged(history?.runs ?? []) }; } catch { data.hostHistory = null; }
    }
  };
  // Issue #1316: which script answers to each health probe, on this console's own machine and for an operator alone: on that
  // machine's page, and under Connections, whose form of the whole value says what it was drawn from.
  const hostProbesRead = async () => {
    if (!["host", "settings-defaults"].includes(name) || !findingsLoad(who) || typeof deps.fleet?.healthProbes !== "function") return;
    try { const own = await deps.fleet.healthProbes(); if (name === "settings-defaults" || own?.host === q.name) data.hostProbes = own; } catch { /* its names stand without its paths */ }
  };
  // Issue #1361: a machine's disk, its retirement, and on its Settings what an operator alone reads. Never a model's.
  const machineRead = async () => {
    if (who?.role === "agent" || who?.chat === true || !deps.machine || !MACHINE_PAGES.includes(name)) return;
    if (name !== "host-settings") data.machine = await askedOr(() => deps.machine.overview(q.name), { disk: { unread: true }, retired: { unread: true }, renamed: null });
    else if (who?.role === "operator") data.machine = await askedOr(() => deps.machine.settings(q.name), () => deps.machine.settingsUnread(q.name));
  };
  // Issue #1361: what is bound to a machine, where Valkey listens, and the fleet's upgrade. Never a model's.
  const fleetChangeReads = async () => {
    // Issue #1762: whether the machine has a password of its own, and whether this console can give it one.
    if (name === "host-settings" && who?.role === "operator" && who?.chat !== true && deps.joinLines) data.ownPasswords = await askedOr(() => deps.joinLines.machines(), { cannot: "valkey-unread" });
    if (who?.role === "agent" || who?.chat === true || !deps.fleetChanges || !["fleet", "host-retire", "host-add", "upgrade"].includes(name)) return;
    if (name === "host-retire" || name === "host-add") data.valkeyAt = deps.fleetChanges.valkey();
    const adds = name === "host-add" && (who?.role === "operator" || (who?.live === true && who?.role === undefined));
    // Issue #1762: the lines that wait with their codes, and who came by one: an operator's page, whoever may see a line may make one.
    if (adds && typeof readLoginText === "function") data.loginText = await drawn(() => readLoginText()).catch(() => null) ?? null;
    // Issue #1605: the logins it keeps by the names a person gave them; an operator's page.
    if (name === "host-retire" && typeof readLoginText === "function") data.loginText = await drawn(() => readLoginText()).catch(() => null) ?? null;
    await Promise.all([
      name === "host-retire" ? askedOr(() => deps.fleetChanges.leaving(q.name), { unread: true }).then((got) => { data.leaving = got; }) : null,
      adds && deps.joinLines && q.by !== "hand" && typeof q.name !== "string" ? askedOr(() => deps.joinLines.view({ send: true }), { cannot: "valkey-unread", words: deps.joinLines.words["valkey-unread"], sendUnread: true }).then((got) => { data.joinLines = got; }) : null,
      name === "host-add" ? null : askedOr(() => deps.fleetChanges.upgrade(), { unread: true }).then((got) => { data.fleetUpgrade = got; }),
    ]);
  };
  const hostCapacityRead = async () => {
    if (name === "host") {
      // Capacity is an expensive historical fold. A live replacement deliberately omits its panel, keeping the initial chart.
      if (who?.live !== true) {
        try { data.hostCapacity = typeof deps.hostCapacity === "function" ? await drawn(() => deps.hostCapacity(q.name, { within })) : null; } catch { data.hostCapacity = null; }
      } else data.live = true;
    }
  };
  // Issue #1416: what the egress proxies refused and the lists, and one run's own refused hosts. HOSTS ARE AN OPERATOR'S: the fleet chat,
  // which hands a page to a model, and every other role's load hold numbers alone. A stream several roles share loads them, and each
  // tab's panel draws its own role's.
  const refusedRole = who?.chat !== true && (who?.role === "operator" || (who?.live === true && who?.role === undefined)) ? "operator" : "viewer";
  const networkRead = async () => {
    if (!reads.includes("network")) return;
    // A bound read: past what is left of the deadline the refused hosts are said as not read, and the lists, which are files, still show.
    // Issue #1714: System draws one count of it and is live, so its read is the counts alone, kept for a while.
    if (name === "system" || name === "fleet") { data.network = await restRead(deps, "network", now, () => deps.fleet.refusedHosts("viewer", { timeoutMs: within(REFUSED_READ_MS) }), typeof deps.fleet?.refusedHosts === "function"); return; }
    try { data.network = typeof deps.fleet?.refusedHosts === "function" ? await drawn(() => deps.fleet.refusedHosts(refusedRole, { timeoutMs: within(REFUSED_READ_MS) })) : null; } catch { data.network = null; }
  };
  // Issue #1875: which of those hosts an open request waits for, with its task's title, so a line says what an Allow sets going. A title is a
  // task's own words, an operator's to read like the hosts. Nothing of it is the answer's to fail: a page without it says who asked.
  const networkWaitsRead = async () => {
    if (name !== "network" || refusedRole !== "operator" || typeof deps.fleet?.requestTexts !== "function" || !Array.isArray(data.snapshot?.parked)) return;
    const rows = data.snapshot.parked.filter((p) => p && p.answered !== true && typeof p.answering !== "string" && /^[a-f0-9]{64}$/.test(p.question?.id ?? "")).slice(0, REQUEST_TEXTS_MAX);
    if (rows.length === 0) return;
    const got = await askedOr(() => deps.fleet.requestTexts({ questions: rows.map((p) => p.question.id) }), null);
    const waits = rows.flatMap((p) => { const text = got?.texts?.[p.question.id]; return [...new Set([...(text?.todo?.closedSites ?? []).filter((site) => site.open === undefined).map((site) => site.host), ...(text?.request?.egressHosts ?? [])])].map((host) => ({ host, item: askItemOf({ data }, p), title: p.resident ?? null, project: typeof p.resident === "string" ? null : p.project ?? null })); });
    const items = [...new Set(waits.flatMap((w) => (w.title === null && w.item !== null ? [w.item] : [])))];
    const titles = items.length === 0 || typeof deps.fleet.workTitles !== "function" ? null : await askedOr(() => titlesInParts(deps.fleet, items), null);
    data.networkWaits = waits.map((w) => ({ host: w.host, project: w.project, title: w.title ?? titles?.titles?.[w.item] ?? w.item?.replace(/^[a-z-]+:/, "") ?? "A request" }));
  };
  const refusalsRead = async () => {
    if (reads.includes("refusals") && typeof q.id === "string" && typeof deps.fleet?.runRefusals === "function") data.refusals = await askedOr(() => deps.fleet.runRefusals(q.id, refusedRole).catch(() => null), null);
  };
  // Issue #1394: the named locks the triggers file names, who holds each and who waits (`readLocks`). A read that threw, or a
  // console that wires none, is null: the page says the locks were not read, never that no lock is held.
  const locksRead = async () => {
    if (reads.includes("locks")) {
      if (name === "system" || name === "fleet") { data.locks = await restRead(deps, "locks", now, () => deps.fleet.locks({ timeoutMs: within(LOCKS_READ_MS) }), typeof deps.fleet?.locks === "function"); return; }
      // A bound read (`readLocks` answers a Valkey that did not answer as `unreachable`), handed what is left of the deadline.
      try { data.locks = typeof deps.fleet?.locks === "function" ? await drawn(() => deps.fleet.locks({ timeoutMs: within(LOCKS_READ_MS) })) : null; } catch { data.locks = null; }
    }
  };
  const subscriptionsRead = async () => {
    if (reads.includes("subscriptions")) data.subscriptions = await subscriptionsOf(deps);
  };
  const runsListRead = async () => {
    if (reads.includes("runsPage")) {
      try {
        data.runsPage = q.filter?.touched === "1" ? await drawn(() => deps.zeroTouchRuns({ before: q.before ?? null, limit: RUNS_PER_PAGE, filter: q.filter, windowDays: Number(q.filter.days), scopeId: q.filter.scope ?? null, within })) : await runsPageOf({ before: q.before ?? null, limit: RUNS_PER_PAGE, filter: q.filter ?? null });
      } catch {
        data.runsPage = null;
        data.readFailed = true;
      }
    }
  };
  const runsUnchangedRead = async () => {
    if (!Array.isArray(data.runsPage?.runs)) return;
    try {
      data.runsPage = { ...data.runsPage, runs: await withUnchanged(data.runsPage.runs) };
    } catch {
      data.runsPage = null;
      data.readFailed = true;
    }
  };
  const runsPageRead = async () => { await runsListRead(); await runsUnchangedRead(); };
  const windowRead = async () => {
    if (reads.includes("runsPage")) {
      try { data.runTriggers = { triggers: deps.fleet.runTriggerNames?.() ?? [] }; } catch { /* a row is said as one */ }
    }
    if (reads.includes("runsWindow")) {
      try {
        data.runsWindow = (await runsWindowRead()) ?? null;
      } catch {
        data.runsWindow = null;
      }
    }
  };
  const runRead = async () => {
    if (reads.includes("run")) {
      try {
        data.run = await runByIdOf(q.id, { historyHost: q.historyHost ?? null });
      } catch {
        data.run = { unreadable: RUN_RECORD_UNREAD };
        data.readFailed = true;
      }
      // Issue #1298: a job with no record yet may be waiting to start: the waiting jobs alone (`fleet.waiting`, the
      // overview's own read, no snapshot), so its page can say what holds it. A read that fails says nothing more.
      if (reads.includes("waiting") && !reads.includes("snapshot") && !data.run?.record && typeof deps.fleet?.waiting === "function") {
        try {
          data.waiting = await asked(() => deps.fleet.waiting());
        } catch {
          data.waiting = null;
        }
        // Issue #1340: a wait on a subscription is said by its connection's state (a sign-in only a person can renew, a
        // subscription used up for six hours), so its page reads the subscriptions' state too, and only then.
        await waitingLoginRead();
      }
    }
  };
  const waitingLoginRead = async () => {
    const row = Array.isArray(data.waiting?.rows) ? data.waiting.rows.find((r) => r?.jobId === q.id) : null;
    if (typeof row?.connection !== "string" || typeof deps.fleet?.subscriptionAuth !== "function") return;
    try {
      data.waitingSubscriptions = await asked(() => deps.fleet.subscriptionAuth());
    } catch {
      data.waitingSubscriptions = { state: "unavailable", partial: true, connections: [] };
    }
    // Issue #1606: that no credit is set up is why it waits only where its automation is marked to use one.
    if (row.credit === "none" && Number.isSafeInteger(row.trigger)) {
      try { if (deps.fleet.runTriggerUsesCredit?.(row.trigger) === true) data.waitingTriggers = { triggers: [{ index: row.trigger, planCredit: true }] }; } catch { /* the words say nothing of a credit */ }
    }
  };
  const childrenRead = async () => {
    if (data.run?.record) Object.assign(data, await childrenOf(deps.fleet, data.run.record, { readPage: runsPageOf }).then(({ children, searched, incomplete }) => ({ children, childrenSearched: searched, childrenIncomplete: incomplete })));
  };
  const transcriptRead = async () => {
    if (reads.includes("transcriptMeta") && typeof deps.fleet?.transcriptMeta === "function") {
      // Issue #643: whether the run has a live transcript stream, without a byte of its text (the stream's text goes to an
      // operator's page entry events or `/api/transcript`, never a panel). Read for both roles, as all page data is; only an operator's page uses it.
      // Only a read's own answer (`exists` true or false) says whether a stream exists: anything else, an answer that is
      // not one included, is a stream that could not be read, never "none".
      try {
        const meta = await asked(() => deps.fleet.transcriptMeta(q.id));
        const read = meta !== null && typeof meta === "object" && !meta.unreachable && !meta.invalid && typeof meta.exists === "boolean";
        data.transcript = read ? { exists: meta.exists, ended: meta.ended === true, outcome: typeof meta.outcome === "string" ? meta.outcome : null, length: Number.isSafeInteger(meta.length) ? meta.length : 0, lastId: typeof meta.lastId === "string" && TRANSCRIPT_ID_RE.test(meta.lastId) ? meta.lastId : null } : { unreachable: true, exists: false };
      } catch {
        data.transcript = { unreachable: true, exists: false };
      }
    }
  };
  // Issue #1201: the run's tool log, its last failed calls kept beside the record, read for an OPERATOR alone (and for the
  // hub's load of an operator group, which names no role, as every operator-only read here): a call's line and error are
  // the model's and its tools' words, as the live transcript's are. A viewer's and an agent's page data never holds it.
  // By the run's id, through the record (a recovery's log is its run's); a run that went on as a recovery shows none.
  const toolLogRead = async () => {
    if (reads.includes("toolLog") && (who?.role === "operator" || (who?.live === true && who?.role === undefined)) && typeof deps.fleet?.toolLog === "function") {
      try {
        const got = await asked(() => deps.fleet.toolLog(q.id, data.run?.record ?? null));
        data.toolLog = got !== null && typeof got === "object" && Array.isArray(got.calls) ? got : got?.absent === true ? { absent: true } : got?.continues === true ? { continues: true } : { unreachable: true };
      } catch {
        data.toolLog = { unreachable: true };
      }
    }
  };
  const progressRead = async () => {
    if (reads.includes("progress") && typeof deps.fleet?.progress === "function") {
      // Issue #644: the run's progress snapshot, WHOLE (its phase names and note included), read once for both roles as
      // all page data is; `runProgress` draws the model's words for an operator alone. Page data is never serialized to a
      // browser: only rendered panels leave this process.
      // Issue #662: by the job's RUN id, and with whether this attempt's run went on as a recovery (`progressOfRun`), so a
      // recovery's own page shows its live progress and the attempt it continues shows its own record's, not the
      // recovery's. A fleet without it (an older reader double) reads by the page's id, as before.
      try {
        if (typeof deps.fleet.progressOfRun === "function") {
          const got = await asked(() => deps.fleet.progressOfRun(q.id, data.run?.record ?? null));
          data.progress = got?.progress ?? { unreachable: true };
          if (got?.continues === true) data.progressContinues = { as: typeof got.continuesAs === "string" && RUN_ID_RE.test(got.continuesAs) ? got.continuesAs : null };
        } else data.progress = await asked(() => deps.fleet.progress(q.id));
      } catch {
        data.progress = { unreachable: true };
        // A continued attempt shows its own record whatever the read did: the record alone says its run went on.
        if (typeof deps.fleet.progressOfRun === "function" && data.run?.record?.reason === "recovery-enqueued") data.progressContinues = { as: null };
      }
    }
  };
  // Issue #1360: a run at work again keeps its earlier try's record, and only the job says which machine has it now.
  const liveFactsRead = async () => {
    if (name === "run" && (!data.run?.record || data.chat?.jobState === "active") && typeof deps.fleet?.runLiveFacts === "function") {
      try { data.activeRun = await asked(() => deps.fleet.runLiveFacts(q.id, lookup)); } catch { data.activeRun = null; }
    }
  };
  // Issue #1603: who sent the messages a run got and when pi read each, and what a run at work has spent so far. An operator's
  // alone, as a run's failed calls are: a person's name and money are no viewer's. Nor does a name reach the Assistant, whose
  // reads load a page as its operator and hand it to a model.
  const operatorsLoad = who?.role === "operator" || (who?.live === true && who?.role === undefined);
  const namesLoad = operatorsLoad && who?.chat !== true;
  const runMessagesRead = async () => {
    if (name !== "run" || !namesLoad || steeredCount(data.run?.record) === 0 || typeof deps.fleet?.runMessages !== "function") return;
    try { data.runMessages = await asked(() => deps.fleet.runMessages(q.id, data.run.record)) ?? { unreachable: true }; } catch { data.runMessages = { unreachable: true }; }
  };
  const spentRead = async () => {
    if (name !== "run" || !operatorsLoad || data.run?.record || !data.activeRun || (data.chat?.jobState !== "active" && runPauseOf(data) === null) || typeof deps.fleet?.runSpent !== "function") return;
    const since = Date.parse(data.activeRun.startedAt ?? "");
    try {
      const got = await asked(() => deps.fleet.runSpent(q.id, { sinceMs: Number.isFinite(since) ? since : 0 }));
      data.runSpent = got === null || typeof got !== "object" || got.unreadable ? { unreachable: true } : got;
    } catch { data.runSpent = { unreachable: true }; }
  };
  const inboxRead = async () => {
    if (reads.includes("inbox") && typeof deps.fleet?.inbox === "function") {
      // Issue #646: a steer-armed job's inbox, WITHOUT TEXT (the reader's `readJobInbox`: ids, modes, sources, states,
      // times and byte counts), and whether its run takes messages now. Both roles get the list; `runInbox` draws the
      // message form and the withdraw buttons for an operator alone.
      try {
        data.inbox = await asked(() => deps.fleet.inbox(q.id, { operator: namesLoad }));
      } catch {
        data.inbox = { unreachable: true };
      }
    }
  };
  // The chat facts with their answer check, and the actions' checks, run together (see above).
  const chatRead = async () => {
    // Issue #647: the chat this run can have (`chatFactsOf`: the job's queue state, its active recovery, and for a parked
    // record whether a later run took the answer), for the Chat panel. Null without a job-state reader. The newer-run
    // search is a runs-page read, so the live loop pays it only for a parked record, whose mode depends on it.
    try {
      data.chat = await asked(() => chatFactsOf(deps.fleet, q.id, data.run?.record ?? null, { searchNewer: "saved", now: () => now, lookup }));
    } catch {
      data.chat = { unreachable: true };
    }
    // A reply the Chat panel offers is one the planner would plan (issue #647): the planner's own predicate over the
    // parked run's retained job and the triggers file (`parkedAnswerCheck`, a sentence or ok, never the job's data),
    // reused for PARK_CHECK_CACHE_MS per run id (`parkedAnswerCheckOf`), so the 2 s loop does not read it every tick.
    if (data.chat?.mode === "reply" && typeof deps.fleet?.parkedAnswerCheck === "function") {
      data.chatAnswer = await askedOr(() => parkedAnswerCheckOf(deps.fleet, q.id, data.run?.record ?? null, { now: () => now, lookup }), { unreachable: true });
    }
    // Issue #1360: an answer in line, for the question's card on the run's own page: who sent it and what takes it back.
    const operatorRead = who?.role === "operator" || (who?.live === true && who?.role === undefined);
    if (operatorRead && data.chat?.state === "answered" && RUN_ID_RE.test(data.chat.answeringJobId ?? "")) data.requestAnswers = { [q.id]: await answerBack(data.chat.answeringJobId) };
  };
  const actionsRead = async () => {
    // Issue #710: whether the run's two actions can work, so the page offers only those (REQ-OPERATOR-CONSOLE-ACTIONS):
    // the planner's cheap re-run refusals over the retained job's data (`rerunCheck`) and the panel's sandbox manifest
    // verdict for a run of this host (`sandboxCheck`), each reused for PARK_CHECK_CACHE_MS per run id, so the live loop
    // does not read them every tick. Read for both roles, as all page data is; only an operator's page draws the actions.
    // A run refused before it started has no workspace, whatever a manifest says, so its sandbox check is not read.
    const record = data.run.record;
    const forkPoints = await readForkPoints({ jobId: q.id, env: deps.env ?? {}, now: () => now });
    data.forkPoints = forkPoints.ok ? { ok: true, entries: forkPoints.entries } : { refusal: forkPoints.refusal };
    data.rerunCheck = await askedOr(() => rerunCheckOf(deps.fleet, q.id, record, { now: () => now, lookup: typeof deps.reserveInputs === "function" ? { ...lookup, reserves: deps.reserveInputs } : lookup }), () => (typeof deps.fleet?.rerunCheck === "function" ? { unreachable: true } : null));
    if (!refusedBeforeStart(record)) data.sandboxCheck = await sandboxCheckOf(deps.fleet, q.id, record, { now: () => now });
  };
  const runChatRead = async () => {
    if (reads.includes("chat")) await chatRead();
  };
  // Issue #1360: a run in line again keeps its earlier try's record, so what holds it is read once the queue said it waits.
  const waitingAgainRead = async () => {
    if (name !== "run" || !data.run?.record || !QUEUED_STATES.includes(data.chat?.jobState) || typeof deps.fleet?.waiting !== "function") return;
    data.waiting = await askedOr(() => deps.fleet.waiting(), null);
    await waitingLoginRead();
  };
  // Issue #1567: whether the sandbox of this run waits for an answer, and why the one of a run that ended asking closed. The worker's
  // word is by the RUN, which a recovery of it goes on as, and names the question, which no record says while its run waits. A question
  // asked again since is another wait: until its own word is there, nothing is said. After the chat's facts, which say if the job works.
  const runPauseRead = async () => {
    if (name !== "run" || who?.chat === true || who?.role === "agent" || !RUN_ID_RE.test(q.id ?? "") || typeof deps.fleet?.questionPause?.ofRun !== "function") return;
    const record = data.run?.record ?? null, job = data.chat?.jobState ?? null;
    if (fromNewerRelease(record) || (record === null && typeof job === "string" && job !== "active")) return;
    const works = record === null || job === "active";
    if (!works && record.reason !== "recovery-enqueued" && questionRecordOf(record.question)?.role !== "ask") return;
    const got = await askedOr(() => deps.fleet.questionPause.ofRun(typeof record?.recoveryOf === "string" ? record.recoveryOf : recoveredFrom(q.id) ?? q.id), { unread: true });
    if (got?.unread) { if (works) data.questionPauses = { of: q.id, byRun: {}, byQuestion: {}, unread: true }; return; }
    const pause = got?.pause ?? null;
    if (pause === null) return;
    const read = { of: q.id, byRun: { [q.id]: pause }, byQuestion: typeof pause.id === "string" ? { [pause.id]: pause } : {} };
    const waits = runPauseOf({ ...data, questionPauses: read });
    if ((waits !== null || pause.state === "woken") && typeof pause.id === "string" && typeof deps.fleet.question === "function") {
      const withText = who?.role === "operator" || (who?.live === true && who?.role === undefined);
      const question = data.question?.question?.id === pause.id ? data.question : await askedOr(() => deps.fleet.question(pause.id, { withText }), { unreachable: true });
      const generation = question?.question?.generation;
      if (Number.isSafeInteger(generation) && generation !== pause.generation) return;
      if (waits?.own) data.question = question;
      if (works && pause.state === "woken") read.woke = pause;
    }
    data.questionPauses = read;
  };
  // Issue #1699: what the last runs like this one took, for the first try of one at work, and whether its task's one message went out.
  const runTimesRead = async () => {
    if (name !== "run" || who?.chat === true || who?.role === "agent" || data.run?.record || typeof data.activeRun?.startedAt !== "string" || typeof deps.fleet?.runTimes !== "function") return;
    const item = data.work?.record?.item ?? null;
    const [took, times] = await Promise.all([askedOr(() => deps.fleet.runTimes(q.id, lookup), []), item === null || typeof deps.taskTimes?.of !== "function" ? null : askedOr(() => deps.taskTimes.of([item]), null)]);
    data.runTimes = { took: Array.isArray(took) ? took : [], told: times?.byItem?.[item]?.told ?? null };
  };
  const runActionsRead = async () => {
    if (reads.includes("actions") && data.run?.record) await actionsRead();
  };
  // Issue #917: the question this run asked, answered or continued, from its record in the question store (the run's
  // own outcome never says a question's state). Its private copy of the question joins an operator's load alone, the
  // private reads' rule, and only an operator's page draws it.
  const questionRead = async () => {
    const asked = name === "run" ? questionRecordOf(data.run?.record?.question) : null;
    if (asked === null || typeof deps.fleet?.question !== "function") return;
    const withText = who?.role === "operator" || (who?.live === true && who?.role === undefined);
    data.question = await askedOr(() => deps.fleet.question(asked.id, { withText }), { unreachable: true });
    // Issue #1571: and what has to be over before it can be answered, for a form is drawn of it.
    if (formsDrawn(who) && typeof deps.fleet.answerFirst === "function" && data.question?.question?.state === "open") data.answerFirst = await askedOr(() => deps.fleet.answerFirst(asked.id), null);
  };
  /** The generation of an open question as this load's snapshot shows it, which an act on the page names (issue #1743: where pi's new steps stand). */
  const askedGeneration = (id) => (Array.isArray(data.snapshot?.parked) ? data.snapshot.parked : []).find((p) => p?.question?.id === id)?.question.generation ?? null;
  /**
   * The words of `ids`' open requests as this load may hold them (issue #1356), and whether the files their images show are
   * still kept (issue #1405), asked of `parked`'s runs alone, once the words say which runs kept them. A read-only console
   * carries no choice, label, effect or suggestion among them (REQ-CONSOLE-SECURITY (l), AMENDED 2026-12-06), and a load that
   * may not hold an image holds how many: each is dropped as it is read, so no page of it holds them.
   */
  const requestWordsRead = async (ids, parked) => {
    const read = await askedOr(() => deps.fleet.requestTexts(ids), { unreachable: true });
    const got = read?.texts && !imagesLoad(who) ? { ...read, texts: withoutImages(read.texts) } : read;
    data.requestTexts = who?.readOnly === true && got?.texts ? { texts: withoutChoices(got.texts) } : got?.texts && who?.chat !== true ? { ...got, texts: await withStepsAsked(got.texts, askedGeneration, deps.stepsDrafts) } : got;
    const runs = needsYouImageRuns({ parked }, got?.texts ?? null);
    await requestImagesRead(runs);
  };
  /** Whether the files that requests show are still kept (issue #1405): of runs, and of always-on automations' questions (issue #1704), whose words another read finds. */
  const requestImagesRead = async (runs) => {
    if (runs.length === 0 || typeof deps.fleet.requestImages !== "function") return;
    const got = await askedOr(() => deps.fleet.requestImages(runs, { within, ask: who?.live !== true }), {});
    data.requestImages = { ...data.requestImages, ...got };
  };
  // Issue #1240: why each member chose what it chose, for the Council fold of a request drawn whole: an operator's load alone, and
  // never one made for the fleet chat, whose model is given no stranger's text.
  const councilReasonsRead = async (records) => {
    const ids = records.map((record) => record?.id).filter((id) => COUNCIL_ID_RE.test(id ?? ""));
    if (ids.length === 0 || who?.chat === true || who?.readOnly === true || typeof deps.fleet?.councils?.textsOf !== "function") return;
    const texts = await askedOr(() => deps.fleet.councils.textsOf(ids).catch(() => null), null);
    data.councilReasons = texts === null ? null : Object.fromEntries(Object.entries(texts).map(([id, text]) => [id, text?.reasons ?? []]));
  };
  // Issue #1239: the words and the choices of the request a run waits on (`requestOfRun`), which its own page draws whole as
  // its task's does: for an operator alone, by the Needs you reads' rules.
  const runRequestRead = async () => {
    if (name !== "run" || fromNewerRelease(data.run?.record)) return;
    const p = requestOfRun(data);
    if (p === null) return;
    // Issue #1240: what its project's council made of it, for every role: a record holds no word of the request.
    if (typeof deps.fleet?.councils?.ofRows === "function" && councilIdOfRow(p) !== null) {
      const got = await askedOr(() => deps.fleet.councils.ofRows([p]).catch(() => null), null);
      if (got === null) data.councilsUnreachable = true;
      else if (got.has(councilIdOfRow(p))) data.council = got.get(councilIdOfRow(p));
    }
    const operatorRead = who?.role === "operator" || (who?.live === true && who?.role === undefined);
    const question = p.question ?? null;
    // Issue #1470: whether an answer or a report of a question that waits on its record is in line already, as every list says it: this
    // page offers no second one. Who sent it, and what, is an operator's.
    if ((question?.mode === "fresh" || isTodo(question)) && question.state === "open" && typeof deps.fleet?.questionAnswering === "function") {
      const got = await askedOr(() => deps.fleet.questionAnswering(question.id).catch(() => null), null);
      if (typeof got?.jobId === "string") {
        data.questionAnswering = { jobId: got.jobId, ...(operatorRead ? { by: got.by ?? null } : {}) };
        if (operatorRead) data.requestAnswers = { [p.jobId]: await answerBack(got.jobId) };
      }
    }
    if (!operatorRead) return;
    await councilReasonsRead([data.council ?? null]);
    const ids = p.reason === "awaiting-approval" ? { questions: [], approvals: [p.approval?.requestId].filter((id) => /^[a-f0-9]{64}$/.test(id ?? "")) } : { questions: question === null ? [] : [question.id], approvals: [] };
    if (typeof deps.fleet?.requestTexts === "function" && ids.questions.length + ids.approvals.length > 0) await requestWordsRead(ids, [p]);
    // Issue #1470: a To do is judged by its report's planner, whatever chat its run has.
    if (isTodo(question) && formsDrawn(who) && data.questionAnswering === undefined) data.todoCheck = await askedOr(() => todoCheckOf(deps.fleet, question, { now: () => now, lookup }), () => (typeof deps.fleet?.todoCheck === "function" ? { unreachable: true } : null));
    if (question?.options === "choice" && formsDrawn(who) && typeof deps.fleet?.questionChoices === "function") data.questionChoices = await askedOr(() => deps.fleet.questionChoices([question.id]), { unreachable: true });
    // What waits behind it on its item (#1239), from the overview's own waiting read.
    if (data.waiting === undefined && typeof deps.fleet?.waiting === "function") data.waiting = await askedOr(() => deps.fleet.waiting(), null);
  };
  const workspaceRead = async () => {
    if (name === "run" && data.run?.record && (who?.role === "operator" || who?.live === true && who?.role === undefined) && typeof deps.sandboxes?.workspace === "function") {
      try { data.workspace = await asked(() => deps.sandboxes.workspace(data.run.record)); } catch { data.workspace = { unknown: true, sessionsUnknown: true, sessionsUnread: true, sessionsMore: 0, sessionsUnreadable: 0 }; }
    }
  };
  // The records of the run's recoveries, as `relatedRead` read them: the progress of the run that continues this one
  // is read against its own record.
  let recoveries = [];
  const relatedRead = async () => {
    if (name === "run" && data.run?.record) {
      const record = data.run.record;
      // These lookups are bounded by the worker's own replica/recovery caps, never a history scan. A related record
      // remains PII-free; no retained queue payload is passed to a renderer.
      const siblings = [];
      if (Number.isInteger(record.replica) && Number.isInteger(record.replicas) && record.replicas <= REPLICAS_MAX && record.replicas >= 2) {
        const stem = String(record.recoveryOf ?? record.jobId ?? "").replace(/-r[1-3](?=\.r[1-2]$|$)/, "-r");
        for (let i = 1; i <= record.replicas; i += 1) {
          if (i === record.replica) continue;
          const id = stem.replace(/-r(?=\.r[1-2]$|$)/, `-r${i}`);
          if (id !== record.jobId && RUN_ID_RE.test(id)) siblings.push(id);
        }
      }
      const related = async (id) => { try { return (await runByIdOf(id))?.record ?? null; } catch { return null; } };
      const base = typeof record.recoveryOf === "string" && RUN_ID_RE.test(record.recoveryOf) ? record.recoveryOf : q.id;
      const recoveryIds = record.checkpoints || record.recovered || record.recoverSkipped || String(record.reason ?? "").startsWith("recovery-")
        ? [base, ...Array.from({ length: RECOVERY_CAP }, (_, i) => `${base}.r${i + 1}`)].filter((id) => id !== q.id && RUN_ID_RE.test(id)) : [];
      const [siblingRecords, recoveryRecords, trigger, holds] = await Promise.all([
        Promise.all(siblings.map(related)), Promise.all(recoveryIds.map(related)),
        typeof deps.fleet.runTrigger === "function" ? Promise.resolve().then(() => deps.fleet.runTrigger(record.triggerIndex, recordEventType(record))).catch(() => null) : null,
        recoveryIds.length && typeof deps.fleet.runHolds === "function" ? askedOr(() => deps.fleet.runHolds(q.id, record), null).catch(() => null) : null,
      ]);
      data.siblings = siblingRecords.filter(Boolean);
      data.recoveryRuns = [record, ...recoveryRecords.filter(Boolean)].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
      data.trigger = trigger;
      data.runHolds = holds;
      recoveries = recoveryRecords;
    }
  };
  const continuationRead = async () => {
    if (name === "run" && data.run?.record) {
      const recoveryRecords = recoveries;
      const continuation = data.chat?.activeJobId ?? data.chat?.queuedJobId;
      if (continuation && continuation !== q.id && RUN_ID_RE.test(continuation)) {
        await together([
          async () => { try { data.recoveryLive = await asked(() => deps.fleet.runLiveFacts?.(continuation, lookup)) ?? null; } catch { data.recoveryLive = null; } },
          async () => { try { data.recoveryProgress = await asked(() => deps.fleet.progressOfRun?.(continuation, recoveryRecords.find((r) => r?.jobId === continuation) ?? null)) ?? null; } catch { data.recoveryProgress = null; } },
        ]);
      }
    }
  };
  const refusedSnapshotRead = async () => {
    // Issue #1734: a run that was cut short says how long its machine was away, which is known for a day; unread, the page goes without.
    if (name === "run" && data.run?.record && refusedBeforeStart(data.run.record)) {
      try { data.snapshot = await asked(() => deps.fleet.snapshot()); } catch (err) { data.snapshot = null; snapshotFailed(err); }
    } else if (name === "run" && data.run?.record?.recovered != null && Date.parse(data.run.record.startedAt) > now - 86_400_000) {
      try { data.snapshot = await asked(() => deps.fleet.snapshot()); } catch { data.snapshot = null; }
    }
  };
  const refusedWindowRead = async () => {
    if (name === "run" && data.run?.record && refusedBeforeStart(data.run.record)) {
      try { data.runsWindow = await runsWindowRead() ?? null; } catch { data.runsWindow = null; }
    }
  };
  const insightsRead = async () => {
    if (reads.includes("insights")) {
      try {
        data.insights = await insightsStarted;
      } catch {
        data.insights = null;
        // Nothing here writes a log, so the sentence names none. What throws is a fold over a record it cannot read (a run
        // record whose `usage.models` is not a list, say), not an outage: every outage read answers with its own unknowns.
        data.insightsError = "The spend history could not be assembled.";
      }
      try {
        const models = typeof deps.pricedModels === "function" ? deps.pricedModels() : [];
        data.pricedModels = Array.isArray(models) ? models : [];
      } catch {
        data.pricedModels = [];
      }
      // Issue #1361: what each plan has left, and the metrics file's switch, on Spend itself and never in an agent's copy.
      if (["insights", "insights-breakdown"].includes(name) && who?.role !== "agent") {
        const asked = async (read) => { try { return (await read?.()) ?? null; } catch { return null; } };
        // What a person called each login is an operator's to read (issue #1605).
        [data.subscriptionAuth, data.metricsFile, data.loginText] = await Promise.all([asked(deps.fleet?.subscriptionAuth), name === "insights" ? asked(deps.metricsFile) : undefined, who?.role === "operator" ? asked(readLoginText) : undefined]);
      }
      if (typeof q.whatif === "string") {
        if (typeof deps.whatIf !== "function") data.whatIf = { model: q.whatif, flow: q.flow, unreachable: "the what-if reader is not wired" };
        else {
          try {
            data.whatIf = await deps.whatIf({ model: q.whatif, flow: q.flow ?? null, range: q.range, project: q.project ?? null, runs: q.runs ?? "24h" });
          } catch {
            data.whatIf = { model: q.whatif, flow: q.flow, unreachable: "the what-if estimate failed" };
          }
        }
      }
    }
  };
  // Issue #1722: when each name was last here, and how many settings were changed today, off this console's own audit log: an operator's.
  const doingsRead = async () => {
    if (!["devices", "settings-defaults"].includes(name) || who?.role !== "operator" || who?.chat === true || typeof deps.audit !== "function") return;
    const doings = await askedOr(() => recentDoings({ read: (a) => deps.audit(a), now }), null);
    data.peopleSeen = doings?.seen ?? null;
    data.peopleSeenWhole = doings?.whole === true;
    data.settingsToday = doings?.settingsToday ?? null;
  };
  // Issue #1717: which of the deployment's two notify switches is off, on Settings and Notifications. An agent's read holds none of it.
  const notifySwitchRead = async () => {
    if (!["config", "settings-notifications"].includes(name) || who?.role === "agent" || who?.chat === true || typeof deps.fleet?.notifySwitch?.read !== "function") return;
    try { const got = await drawn(() => deps.fleet.notifySwitch.read()); data.notifySwitch = got === null || got === undefined || got.unread === true ? null : got; } catch { data.notifySwitch = null; }
  };
  const auditRead = async () => {
    // Settings says how many changes people made this week and whether the chain holds, to an operator alone, as the log's own page is.
    if (name === "config") {
      if (who?.role !== "operator" || who?.chat === true) return;
      try { data.audit = await drawn(() => readAuditAll({ ...auditSources(deps, now), query: { whose: "people", action: "write" }, perPage: AUDIT_PER_PAGE })); } catch { data.audit = null; }
      return;
    }
    if (reads.includes("audit")) {
      try {
        const from = auditSources(deps, now);
        const message = q.message && from.hosts !== null ? asked(() => readAuditMessage({ ...from, id: q.message })).catch(() => null) : null;
        data.audit = await readAuditAll({ ...from, query: q, perPage: AUDIT_PER_PAGE });
        if (message !== null) data.auditMessage = await message;
      } catch {
        data.audit = null;
      }
    }
  };
  // Issue #1706: what agents wrote today, beside the log that holds it (it stood on Home).
  const agentWritesRead = async () => {
    if (name !== "audit" || who?.role !== "operator" || typeof deps.agentWrites !== "function") return;
    try {
      data.agentWrites = await deps.agentWrites();
    } catch {
      data.agentWrites = { unavailable: true, partial: true };
    }
  };
  const answerBack = async (id, queue = null) => {
    const got = typeof deps.fleet?.answerBackCheck === "function" ? await askedOr(() => deps.fleet.answerBackCheck(id, queue).catch(() => null), null) : null;
    // Issue #1745: an answer that opened a site too names the list it stands on, for Close the site again.
    const { hosts = null, target = null } = { hosts: (got?.plan ?? got?.answer)?.report?.hosts, target: (got?.plan ?? got?.answer)?.target };
    if (!Array.isArray(hosts) || typeof deps.fleet?.siteOpenedOn !== "function") return got;
    const asker = (data.snapshot?.parked ?? []).find((p) => p?.target === target);
    return { ...got, opened: deps.fleet.siteOpenedOn(hosts, typeof asker?.project === "string" ? asker.project : null) };
  };
  const parkedChecksRead = async () => {
    if (reads.includes("parkedChecks") && data.snapshot && formsDrawn(who)) {
      // Issue #737: whether each parked run that could take an answer can take one here, the planner's own check
      // (`parkedAnswerCheckOf`, reused per run for PARK_CHECK_CACHE_MS, an unreadable answer as long as a good one), for
      // the rows `parkedCheckRows` names. Not for a load no form is drawn from (a viewer's, a read-only console's): the
      // panel draws a form for an operator on a console that takes changes alone.
      // Issue #1357: on the board, the questions of the cards drawn, however many runs parked after them: the lane shows
      // the most urgent and the oldest, and the snapshot's first rows are the newest.
      // Issue #1357: and on Needs you, the rows of the page it draws; the fleet chat's read of that page names every request.
      const rows = parkedCheckRows(data.snapshot, boardQuery !== null ? new Set([...boardAsks(data.snapshot, boardQuery), ...(needsHere()?.runs ?? [])]) : (name === "parked" && who?.chat !== true) || name === "project-main" ? needsHere().runs : name === "trigger" ? new Set(automationAsks().runs) : null);
      const isoOf = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
      const unread = () => (typeof deps.fleet?.parkedAnswerCheck === "function" ? { unreachable: true } : null);
      // `parkedAt`, the run's own time, and never a question's `waitingSince` (issue #1461): the check of a run gone from the history
      // finds that run by when it asked (`askingRunOf`), and a question asked again waits since long before its newest run.
      const got = await Promise.all(rows.map((p) => askedOr(() => parkedAnswerCheckOf(deps.fleet, p.jobId, { jobId: p.jobId, endedAt: isoOf(p.parkedAt), target: p.target, reason: p.reason ?? "awaiting-input", approval: p.approval ?? null, ...(p.unlisted === true ? { unlisted: true } : {}) }, { now: () => now, lookup }), unread)));
      data.parkedChecks = Object.fromEntries(rows.map((p, i) => [p.jobId, got[i]]));
      // Issue #1470: and for a To do of the task that is open, the report planner's reading of the run a report starts: its form stands
      // there alone, and a row's and a card's buttons lead to it.
      const picked = needsHere()?.picked ?? null;
      const open = [...(boardQuery === null ? [] : requestsOf(data.snapshot, boardQuery.open)).filter((p) => p.jobId !== picked?.jobId), ...(picked === null ? [] : [picked])];
      const todos = open.filter((p) => isTodo(p.question) && p.question.state === "open" && typeof p.answering !== "string");
      for (const p of todos) data.parkedChecks[p.jobId] = await askedOr(() => todoCheckOf(deps.fleet, p.question, { now: () => now, lookup }), () => (typeof deps.fleet?.todoCheck === "function" ? { unreachable: true } : null));
      // Beside the board, what was answered or reported of the open task and waits in line (`answering`, by the question its job
      // carries): its task's own page reads that of every request.
      const answered = [...new Set([...open, ...(needsHere()?.answered ?? [])])].filter((p) => recordAnswered(p) || typeof p.answering === "string");
      if (name === "tasks" || name === "parked" || name === "project-main") data.requestAnswers = Object.fromEntries(await Promise.all(answered.map(async (p) => [p.jobId, await answerBack(p.answering)])));
    }
  };
  const questionChoicesRead = async () => {
    // Issue #1165: the labels of the open choice questions a page draws buttons for, for an operator's buttons alone (`formsDrawn`,
    // the planner checks' rule): a label is model text, and a viewer's or a read-only console's load never holds one.
    // One read of the store, made only where such a question is listed; a read that fails draws the buttons by key.
    // Issue #1166: and a resident's question's own words, in the same read; those an operator's read-only console keeps too, as
    // it keeps any request's ask (REQ-CONSOLE-SECURITY (l)), on the pages that draw them, with no choice among them: Needs you,
    // the board, for those that ask on it (issue #1461) a task's own page, and Home's rows (issue #1462).
    const asksOnly = who?.readOnly === true && formsDrawn({ ...who, readOnly: false }) && (name === "parked" || name === "tasks" || name === "task" || name === "overview" || name === "project-home" || name === "goal" || name === "resident");
    if (!reads.includes("questionChoices") || !data.snapshot || !(formsDrawn(who) || asksOnly) || typeof deps.fleet?.questionChoices !== "function") return;
    // Issue #1356: Home's Needs you draws buttons for the 5 most urgent questions alone, so its load (every tick of a live
    // page) reads those labels and no more; an approval's named choices come with its words (`requestTexts`).
    const choiceIds = parkedChoiceIds(data.snapshot);
    // Issue #1357: the board's for the cards it draws, and the always-on automations' questions under them, in their words;
    // Needs you's list draws no choice, so its page reads those words for its rows alone, and the fleet chat's read of it all.
    const list = name === "parked" && who?.chat === true ? null : needsHere();
    const shown = name === "trigger" ? automationAsks().questions : boardQuery !== null ? boardRequestIds(data.snapshot, boardQuery).questions : null;
    // Issue #1461: a task's own page, the always-on automations' questions that ask on it, which its card names.
    const onTask = name === "task" ? cardQuestions(cardOf(data.snapshot, q.item)).filter((id) => parkedResidentIds(data.snapshot).includes(id)) : [];
    const labelled = shown === null ? [] : shown.filter((id) => choiceIds.includes(id));
    // Issue #1359: an always-on automation's own Overview, its questions alone, in its Needs you (its home, #1462).
    const onResident = name === "resident" ? (Array.isArray(data.snapshot.parked) ? data.snapshot.parked : []).filter((p) => p?.resident === q.name && /^[a-f0-9]{64}$/.test(p.question?.id ?? "")).map((p) => p.question.id) : [];
    const ids = name === "resident" ? onResident : list !== null ? [...new Set([...list.residents, ...(asksOnly ? [] : [...list.choices, ...(shown ?? [])].filter((id) => choiceIds.includes(id)))])] : asksOnly ? (name === "task" ? onTask : parkedResidentIds(data.snapshot)) : shown === null ? [...new Set([...choiceIds, ...parkedResidentIds(data.snapshot)])] : [...new Set([...labelled, ...(onBoard ? parkedResidentIds(data.snapshot) : []), ...onTask])];
    if (ids.length === 0) return;
    const read = await askedOr(() => deps.fleet.questionChoices(ids), { unreachable: true });
    // Issue #1704: what an automation shows is an operator's to see, as a run's pictures are, and never a load's that may hold none.
    const got = read?.words && !imagesLoad(who) ? { ...read, words: withoutImages(read.words) } : read;
    // A read-only console keeps the ask and none of its choices (REQ-CONSOLE-SECURITY (l)): since issue #1495 an automation's request
    // comes with its words, so its choices' effects and pi's suggestion among them are dropped here too.
    const asked = (w) => (w?.request ? { ...w, request: Object.fromEntries(Object.entries(w.request).filter(([k]) => k !== "effects" && k !== "recommendation")) } : w);
    data.questionChoices = asksOnly && got?.words ? { choices: {}, words: Object.fromEntries(Object.entries(got.words).map(([id, w]) => [id, asked(w)])) } : got?.words && who?.chat !== true ? { ...got, words: await withStepsAsked(got.words, askedGeneration, deps.stepsDrafts) } : got;
    await requestImagesRead(needsYouImageRuns(data.snapshot, got?.words ?? null));
  };
  const approvalChoicesRead = async () => {
    // Issue #1238: the named choices of the parked approvals a page draws an approval form for (the fleet chat's rows, or the run
    // page's own parked approval), with their labels and effects, for an operator's buttons alone (`formsDrawn`, the
    // question labels' rule): model text a viewer's or a read-only console's load never holds. A read that fails draws
    // the form without the choices, which the forge's /choose still answers.
    // Issue #1357: on Needs you the fleet chat's read alone (`dispatch_parked`, an answer card): its list draws none of them.
    if (!reads.includes("approvalChoices") || (name === "parked" && who?.chat !== true) || !formsDrawn(who) || typeof deps.fleet?.approvalChoices !== "function") return;
    const ids = name === "run" ? (data.run?.record?.reason === "awaiting-approval" && /^[a-f0-9]{64}$/.test(data.run.record.approval?.requestId ?? "") ? [data.run.record.approval.requestId] : []) : data.snapshot ? parkedApprovalIds(data.snapshot) : [];
    if (ids.length > 0) data.approvalChoices = await askedOr(() => deps.fleet.approvalChoices(ids), { unreachable: true });
  };
  const requestTextsRead = async () => {
    // Issue #1356: what the open requests Needs you draws say in words (`requestTexts`), for an operator alone, as the
    // agent writes are read: a viewer's or an agent's load never holds one, and a live load for many tabs reads it where
    // an operator's tab may draw it, each view then drawing what its role may see. The 5 most urgent of each kind.
    if (!reads.includes("requestTexts") || !data.snapshot || typeof deps.fleet?.requestTexts !== "function") return;
    if (!(who?.role === "operator" || (who?.live === true && who?.role === undefined))) return;
    if (ON_ROADMAPS.includes(name)) {
      // Issue #1720: the requests that park a task of these roadmaps, by what each asks, and no other of the deployment. It draws none of
      // their images, and the fleet chat reads it by its references, as its titles are (`roadmapTitles`). A project's Timeline (issue #1792)
      // asks after its own roadmap's, and its lanes after none.
      const roadmaps = name === "projects-timeline" ? data.roadmaps : (q.view ?? data.roadmap?.view) === "timeline" ? { rows: [{ project: q.id, read: data.roadmap }] } : null;
      const onRoadmaps = who?.chat === true || roadmaps === null ? null : timelineRequestIds({ snapshot: data.snapshot, roadmaps, residentItems: data.residentItems ?? null, now });
      if (onRoadmaps !== null && onRoadmaps.questions.length + onRoadmaps.approvals.length > 0) await requestWordsRead(onRoadmaps, []);
      return;
    }
    const need = needsHere() ?? nextHere();
    const onLanes = boardQuery === null ? null : boardRequestIds(data.snapshot, boardQuery);
    const ids = onLanes !== null ? (need === null ? onLanes : { questions: [...new Set([...onLanes.questions, ...need.questions])], approvals: [...new Set([...onLanes.approvals, ...need.approvals])] }) : need ?? (name === "trigger" ? automationAsks() : needsYouRequestIds(data.snapshot, now, null));
    if (ids.questions.length + ids.approvals.length === 0) return;
    // Issue #1405: on the board the task open beside it alone draws its images (a lane's card counts them, as its words do), so
    // its run's files alone are asked after, however many cards are drawn; its requests are found as its panel finds them, by
    // its item where the lanes were not read. Needs you's list draws no image (issue #1357), so it asks no machine for one.
    await requestWordsRead({ questions: ids.questions, approvals: ids.approvals }, name === "parked" || name === "project-main" || boardQuery !== null ? [...(boardQuery === null ? [] : requestsOf(data.snapshot, boardQuery.open)), ...(need?.picked ? [need.picked] : [])] : name === "trigger" ? (data.snapshot.parked ?? []).filter((p) => ids.runs.includes(p?.jobId)) : data.snapshot.parked);
  };
  // Issue #1734: a task whose approved change waits for its checks stands on no lane, so only its own read above says that its page names the next request.
  const nextAfterChangeRead = async () => {
    const waits = Array.isArray(data.protectedChanges?.changes) && data.protectedChanges.changes.some(changeWaits);
    if (name !== "task" || !waits || !imagesLoad(who) || !data.snapshot || nextHere() !== null || typeof deps.fleet?.requestTexts !== "function") return;
    const next = nextAskReads(data.snapshot, q.item, now, { checks: true });
    if (next === null) return;
    const [texts, titles] = await Promise.all([
      next.questions.length + next.approvals.length === 0 ? null : askedOr(() => deps.fleet.requestTexts({ questions: next.questions, approvals: next.approvals }), null),
      next.items.length === 0 || typeof deps.fleet.workTitles !== "function" ? null : askedOr(() => titlesInParts(deps.fleet, next.items), null),
    ]);
    // Words alone: its line draws no choice and no image. A read that failed leaves the line its reference.
    if (texts?.texts && !data.requestTexts?.unreachable) data.requestTexts = { ...data.requestTexts, texts: { ...withoutChoices(withoutImages(texts.texts)), ...data.requestTexts?.texts } };
    if (titles?.titles && !data.workTitles?.unreachable) data.workTitles = { ...titles, ...data.workTitles, titles: { ...titles.titles, ...data.workTitles?.titles } };
  };
  const parkedCountRead = async () => {
    // Issue #1309: the one number on every page. A page that reads the lanes' cards counts from its own snapshot (`navParkedCount`).
    if (!reads.includes("workCards")) data.parkedCount = await askedOr(() => parkedCountOf(deps), null);
  };
  // THE WAVES (see above). A read that needs another read's answer is started when that read has settled, never before:
  //   - the snapshot, then the views that take it: a view that read the snapshot again would wait for it twice, the
  //     stacked timeout issue #962 removed, so each is handed the one this load read (or the files, where it failed);
  //   - the trigger's skew check after the snapshot: it is asked about the snapshot's own waiting rows;
  //   - a run's record, then all that is keyed on it: its children, progress, chat, actions, workspace, artifacts and
  //     related runs, and for a run refused before it started the snapshot and the runs' window its page draws;
  //   - the chat, then its answer check (inside `chatRead`: only a chat that can take a reply has one), then the reads
  //     of the run that continues it, which the chat names and whose record the related runs' read holds;
  //   - the pages of a search for children (`childrenOf`): each page's cursor comes from the page before it;
  //   - a resident's files and its living page, then its pages on another host (its entry names the host) and whether
  //     each run its page names exists (its page names them), issue #1167.
  // Left as they were, one after another inside one read: the Insights assembly with its what-if estimate, and a
  // run's fork points, re-run check and sandbox check (`actionsRead`), of which the re-run check alone asks Valkey.
  // Issue #1357: the limit of each running job a card in Working draws, the hold its run reserved (`run:budget:<run>`, the run page's
  // own read); a hold not read leaves its limit unsaid, never $0.
  const activeHoldsRead = async () => {
    if (!reads.includes("activeHolds") || boardQuery === null || typeof deps.fleet?.runHolds !== "function") return;
    const drawn = new Set(cardsToRead(data.snapshot, boardQuery).map((card) => card.jobs[0]));
    const rows = (Array.isArray(data.snapshot?.active) ? data.snapshot.active : []).filter((row) => typeof row?.jobId === "string" && RUN_ID_RE.test(row.jobId) && drawn.has(row.jobId));
    const got = await Promise.all(rows.map((row) => askedOr(() => deps.fleet.runHolds(row.jobId, null), null).catch(() => null)));
    data.activeHolds = Object.fromEntries(rows.map((row, i) => [row.jobId, (Array.isArray(got[i]) ? got[i] : []).filter((h) => h.state === "held" && Number.isSafeInteger(h.amountMicros)).reduce((n, h) => n + h.amountMicros, 0) || null]).filter(([, v]) => v !== null));
  };
  /** One folder's skills, off this machine's own disk; null where this console has no reader or it failed. */
  const folderSkillsRead = async (folder, options) => {
    try {
      return (await deps.folderSkills?.(folder, options)) ?? null;
    } catch {
      return null;
    }
  };
  /**
   * Issue #1355: the skills a project's places hold. An operator's page asks for what is missing or old (skill-asks.mjs),
   * which is one read by a worker, with a credential, and changes nothing, so a read-only console asks too; a live load that
   * an operator's tab may draw asks as the page did. A viewer's, an agent's and the fleet chat's read what is
   * kept. A folder is read here, off this machine's own disk.
   */
  const skillsOfMembers = async (project, only = null) => {
    const { repositories, folders } = skillMembersOf(project.members);
    const hosts = Array.isArray(data.snapshot?.hostBudgets) ? data.snapshot.hostBudgets.map((h) => h?.name).filter((h) => typeof h === "string") : [];
    const ask = (who?.role === "operator" || (who?.live === true && who?.role === undefined)) && who?.chat !== true;
    const kept = typeof deps.fleet?.skills?.read === "function" ? await askedOr(() => deps.fleet.skills.read({ members: repositories, hosts, ask }).catch(() => null), null) : null;
    const read = new Map();
    const time = gitPageTime();
    for (const folder of folders) read.set(folder, await folderSkillsRead(folder, { time }));
    const file = data.snapshot?.triggers;
    const triggers = only !== null ? only : file && !file.unreadable && !file.invalid && Array.isArray(file.triggers) ? file.triggers : file?.missing || file?.unset ? [] : null;
    return projectSkillsView({ project, triggers, kept, folders: read, hostNames: hosts, hostsUnread: hostsUnread(data.snapshot), hostsPart: registryReadInPart(data.snapshot), now });
  };
  /**
   * What a run's skill may call where it declares no steps (the WorkRunCalm card's Possible calls): what was last read of the
   * run's repository, which an operator's own request asks for and a live tick does not, or of its trigger's folder here. The
   * names alone, so nothing where that was not read, for a skill that has steps or names no other, or on an agent's page.
   */
  const possibleCallsRead = async () => {
    const record = data.run?.record;
    if (name !== "run" || who?.role === "agent" || !record || fromNewerRelease(record) || record.skillSteps || typeof record.flow !== "string" || !SKILL_NAME_RE.test(record.flow)) return;
    let place = null;
    if (record.kind === "local") {
      const folder = data.trigger?.folder;
      const read = typeof folder === "string" ? await folderSkillsRead(folder) : null;
      if (read?.listed) place = { where: `the folder ${basename(folder)}`, commit: read.head, skills: read.listed.skills };
    } else if (typeof deps.fleet?.skills?.read === "function") {
      const member = `${record.kind}:${repoOfTarget(record.target) ?? ""}`;
      const ask = who?.role === "operator" && who?.live !== true && who?.chat !== true;
      const kept = await askedOr(() => deps.fleet.skills.read({ members: [member], ask }).catch(() => null), null);
      const answer = kept?.repositories.get(member) ?? null;
      if (answer?.state === "read") place = { where: repoOfTarget(record.target), commit: answer.commit, skills: answer.skills };
    }
    const skill = place?.skills.find((row) => row.name === record.flow && row.state === "loads") ?? null;
    if (skill && !skill.steps && skill.mentions) data.possibleCalls = { skill: skill.name, names: skill.mentions, where: place.where, commit: place.commit };
  };
  /**
   * The steps of the skill a trigger starts, in each place its jobs run (issue #1355): its folder, or the first few of the
   * projects' repositories its events come from. An agent's page draws none, so nothing is read for one.
   */
  const triggerSkillsRead = async () => {
    if (name !== "trigger" || who?.role === "agent") return;
    const t = (Array.isArray(data.snapshot?.triggers?.triggers) ? data.snapshot.triggers.triggers : []).find((row) => row?.index === q.index) ?? null;
    if (typeof t?.flow !== "string") return;
    const projects = Array.isArray(data.snapshot?.projects?.projects) ? data.snapshot.projects.projects : [];
    const reached = projects.map((p) => ({ id: p.id, members: triggerMembers(t, Array.isArray(p.members) ? p.members : []) })).filter((p) => p.members.length > 0);
    // A folder of no project is read all the same: it is this trigger's own.
    if (reached.length === 0 && typeof t.folder === "string") reached.push({ id: null, members: [t.folder] });
    const places = reached.flatMap((p) => p.members.map((member) => ({ project: p.id, member })));
    const shown = places.slice(0, TRIGGER_STEPS_PLACES);
    const view = shown.length === 0 ? null : await skillsOfMembers({ id: t.flow, members: shown.map((p) => p.member) }, [t]);
    data.triggerSkills = { flow: t.flow, index: t.index, view, projects: Object.fromEntries(shown.map((p) => [p.member, p.project])), more: places.length - shown.length };
  };
  // Issue #1240: one council or the project's latest, and beside one that ran where it did. Its private half (what was asked, the
  // members' reasons, the earlier choices) comes with an operator's load alone, by the request words' rule; never for the fleet
  // chat, whose model is given no stranger's text.
  const councilsRead = async () => {
    if (!reads.includes("councils")) return;
    const councils = deps.fleet?.councils;
    const gone = { unreachable: true };
    if (typeof councils?.one !== "function") { data.councils = gone; return; }
    const texts = who?.chat !== true && (who?.role === "operator" || (who?.live === true && who?.role === undefined));
    const got = await askedOr(() => (q.run ? councils.one(q.id, q.run, { texts }) : councils.ofProject(q.id)).catch(() => gone), gone);
    const record = got.council ?? null;
    const ran = record !== null && record.startedAt !== null && record.endedAt !== null && typeof deps.fleet?.runById === "function" ? await runByIdOf(record.jobId).then((run) => runFactsOf(run?.record)).catch(() => null) : null;
    // A read-only console carries no choice of a request, its labels and effects among them (REQ-CONSOLE-SECURITY (l)): the votes
    // stand as the choices' keys there, as a viewer reads them.
    const shown = who?.readOnly === true && got.text ? { ...got, text: { ...got.text, choices: [] } } : got;
    data.councils = ran === null ? shown : { ...shown, run: { host: ran.host, backend: ran.backend } };
  };
  // Issue #1241: how often the council the project has now agreed with a person, beside its latest: which council that is, its judges
  // and its mandate, is the snapshot's to say, and the list itself waits for nothing. No agent is told it, as before.
  const councilTallyRead = async () => {
    const project = (Array.isArray(data.snapshot?.projects?.projects) ? data.snapshot.projects.projects : []).find((p) => p?.id === q.id) ?? null;
    if (!reads.includes("councils") || q.run || who?.role === "agent" || !project?.council || typeof deps.fleet?.councils?.tallyOf !== "function") return;
    data.councilTally = await askedOr(() => deps.fleet.councils.tallyOf(project).catch(() => null), null);
    if (project.council.mode === "decide" && typeof deps.fleet.councils.standingOf === "function") data.councilStands = await askedOr(() => deps.fleet.councils.standingOf(project).catch(() => null), null);
  };
  // Issue #1241: whether the run that went on by the council on this page waits, works or has ended, a recovery of it among them: what a person can still do about it
  // hangs on that. Null where nothing says so.
  const councilWentRead = async () => {
    const settled = data.councils?.council?.person === null ? data.councils.council.settled ?? null : null;
    if (settled === null || who?.role === "agent") return;
    const mine = (row) => typeof row?.jobId === "string" && row.jobId.replace(/\.r[1-9]$/, "") === settled.runId;
    if ((Array.isArray(data.snapshot?.active) ? data.snapshot.active : []).some(mine)) data.councilWent = "works";
    else if ((Array.isArray(data.snapshot?.waiting?.rows) ? data.snapshot.waiting.rows : []).some(mine)) data.councilWent = "waits";
    else if (typeof deps.fleet?.runById === "function") data.councilWent = await askedOr(() => runByIdOf(settled.runId).then((run) => (run?.record ? "ended" : null)).catch(() => null), null);
  };
  // Issue #1241: what councils settled by themselves on the task open here, for its story, and the council whose settle let this run go on. No agent is told a choice.
  const taskCouncilsRead = async () => {
    if (who?.role === "agent" || !reads.includes("taskRequests") || typeof boardQuery?.open !== "string" || typeof deps.fleet?.councils?.settledOn !== "function") return;
    data.taskCouncils = await askedOr(() => deps.fleet.councils.settledOn(boardQuery.open).catch(() => ({ unread: true })), { unread: true });
  };
  // Issue #1736: who took a request away on the task or the run open here, or on the task open beside the board, for whom and why. An operator's: names and somebody's words.
  const handledRead = async () => {
    if (!["task", "tasks", "run"].includes(name) || !wordsLoad(who) || !deps.handledRequests) return;
    const asked = name === "run" ? questionRecordOf(data.run?.record?.question) ?? null : boardQuery?.open ?? null;
    if (asked === null) return;
    const got = await askedOr(() => (name === "run" ? deps.handledRequests.of(asked.id, asked.generation) : deps.handledRequests.on(asked)).catch(() => null), null);
    if (name === "run") data.requestHandled = got; else data.taskHandled = got;
  };
  const runCouncilRead = async () => {
    // A job with no record yet waits or works, which is when a person's no still stops something, so it is asked about each of those.
    const record = data.run?.record ?? null;
    if (name !== "run" || who?.role === "agent" || (record !== null && record.startedBy !== "council" && record.kind === "local") || typeof deps.fleet?.councils?.ofRun !== "function") return;
    data.runCouncil = await askedOr(() => deps.fleet.councils.ofRun(record?.recoveryOf ?? q.id).catch(() => null), null);
    // Issue #1567: a run that waited in its sandbox started by something else, and is a council's only where the council names it as the one that went on.
    if (record !== null && record.startedBy !== "council" && data.runCouncil?.settled?.runId !== String(record.recoveryOf ?? q.id).replace(/\.r[1-9]$/, "")) data.runCouncil = null;
    // Whether a reply on its issue arrives: this page holds no copy of the triggers file, so its one question of it is answered here.
    if (typeof data.runCouncil?.request?.item === "string" && typeof deps.paths?.triggersPath === "string") data.runCouncilReplies = repliesHere({ triggersPath: deps.paths.triggersPath, fs: deps.fs ?? nodeFs, members: [data.runCouncil.request.item] });
  };
  // Issue #1240: what the councils of the projects that have one settled lately, or would have, on Needs you. What each was asked and
  // its choices in words are an operator's, and a read-only console's hold no choice: its votes stand as keys there.
  const councilsSettledRead = async () => {
    if (!reads.includes("councilsSettled") || !data.snapshot) return;
    const councils = deps.fleet?.councils;
    const projects = (Array.isArray(data.snapshot.projects?.projects) ? data.snapshot.projects.projects : []).filter((p) => p?.council);
    if (projects.length === 0) return;
    const gone = { unreachable: true };
    const got = typeof councils?.settledOf !== "function" ? gone : await askedOr(() => councils.settledOf(projects).catch(() => gone), gone);
    const operatorRead = who?.role === "operator" || (who?.live === true && who?.role === undefined);
    const texts = got.unreachable || got.rows.length === 0 || !operatorRead || who?.chat === true ? null : await askedOr(() => councils.textsOf(got.rows.map((r) => r.id)).catch(() => null), null);
    const said = (text) => ({ words: typeof text?.ask === "string" ? text.ask : null, choices: who?.readOnly === true || !Array.isArray(text?.choices) ? [] : text.choices });
    data.councilsSettled = texts === null ? got : { ...got, texts: Object.fromEntries(Object.entries(texts).map(([id, text]) => [id, said(text)])) };
  };
  // Issue #1363: what the Projects list and a project's pages read of their own (`project-pages-load.mjs`).
  const projectPagesRead = async () => {
    if (name === "project-main") return; // Read before the others (below), which the question it names decides.
    if (["overview", "task", "trigger", "project-roadmap"].includes(name)) await Promise.all([loadMainChecks(deps, { data, who, now, askedOr, past: name === "task" }), ...(name === "overview" ? [loadHomeHealth(deps, { data, askedOr })] : [])]);
    else if (name === "goals") await loadGoalsPage(deps, { data, query: q, who, askedOr });
    else if (name === "goal") await Promise.all([loadGoalPage(deps, { data, query: q, who, now, askedOr }), loadMainChecks(deps, { data, who, now, askedOr })]);
    else if (name === "projects") await loadProjectsList(deps, { data, who, now, askedOr, within });
    else if (name === "project-home") { await roadmapRead(); await loadProjectHome(deps, { data, query: q, who, now, askedOr, within, skills: skillsOfMembers }); }
    else if (name === "project-views") await loadProjectViewsPage(deps, { data, query: q, who, now, askedOr });
    else if (name === "project-knowledge") await Promise.all([loadProjectTabs(deps, { data, query: q, who, askedOr }), loadProjectKnowledge(deps, { data, query: q, who, askedOr, within })]);
    else if (name === "project-progress") await Promise.all([loadProjectTabs(deps, { data, query: q, who, askedOr }), loadProjectProgress(deps, { data, query: q, who, now, askedOr })]);
    else if (PROJECT_TAB_PAGES.includes(name)) await loadProjectTabs(deps, { data, query: q, who, askedOr });
  };
  const projectSkillsRead = async () => {
    if (!reads.includes("projectSkills")) return;
    const project = (Array.isArray(data.snapshot?.projects?.projects) ? data.snapshot.projects.projects : []).find((p) => p?.id === q.id) ?? null;
    data.projectSkills = project === null ? null : await skillsOfMembers(project);
  };
  // Issue #1357: the titles of the tasks drawn, for an operator's page alone, by the request words' rule above: a viewer's
  // or an agent's load never holds one, and a load several tabs share reads them only where an operator's tab may draw it.
  // Nor does a load made for the fleet chat (`chat`), which reads a page as its operator would see it and hands its text to
  // a model: a title is a stranger's text, and no model is given one.
  // Issue #1721: the runs of a window the snapshot does not hold, before the titles of the tasks they name.
  const hoursWindowRead = async () => {
    if (!reads.includes("hoursWindow") || !data.snapshot) return;
    const at = hoursWindow(q, now), read = at.held ? null : windowReaderOf(deps.fleet, typeof deps.now === "function" ? deps.now : () => Date.now());
    if (now < at.start || now > at.end) data.hoursPast = true;
    if (at.held) return;
    const got = read === null ? { unread: true } : await askedOr(() => read(at), { unread: true });
    data.hoursWindow = got.unread ? got : { ...got, runs: await withUnchanged(got.runs, DAY_MARK_MAX) };
  };
  // Issue #1884: what the picked review found, from its pull request's work record. The same for every role: it holds no text.
  const hoursWorkRead = async () => {
    const of = name === "timeline" && typeof q.run === "string" && deps.work ? hoursReviewed(data, q.run) : null;
    if (of !== null) data.hoursWork = await askedOr(() => deps.work.ofRun(of), { unread: true });
  };
  const workTitlesRead = async () => {
    await hoursWindowRead();
    await hoursWorkRead();
    if (who?.chat === true || name === "runs" || !reads.includes("workTitles") || !data.snapshot || typeof deps.fleet?.workTitles !== "function") return;
    if (!(who?.role === "operator" || (who?.live === true && who?.role === undefined))) return;
    // A project's Overview names the tasks of what waits (`needsHere`); its roadmap's have a read of their own.
    const named = name === "timeline" ? hoursItems(data).map((item) => ({ item })) : name === "fault" ? faultItems(data, q).map((item) => ({ item })) : name === "project-home" || name === "goal" ? [] : name === "trigger" ? automationAsks().items.map((item) => ({ item })) : ["system", "fleet", "jobs", "locks", "host", "connections-subscriptions"].includes(name) ? fleetItems(data.snapshot).map((item) => ({ item })) : searching ? allCards(data.snapshot) : name === "parked" ? [] : cardsToRead(data.snapshot, boardQuery);
    const items = [...new Set([...named.map((card) => card.item), ...(typeof boardQuery?.open === "string" ? [boardQuery.open] : []),
      // Those Today may name as failed while somebody was away (#1724); a live read knows no person, so it asks for the newest of the day.
      // And the work that System says a repaired fault had refused.
      ...(name === "system" ? (data.snapshot.faults?.repaired ?? []).flatMap((row) => row.runs).filter((run) => /^(github|gitlab|forgejo|azure|local):/.test(run.task ?? "")).slice(0, 9).map((run) => run.task) : []),
      ...(name === "overview" ? (failedSince(data.snapshot.runsDay, now - 86_400_000, now) ?? []).slice(0, AWAY_LINES).filter(({ item, run }) => item !== run.jobId).map(({ item }) => item) : []), ...(searching ? [] : (needsHere() ?? nextHere())?.items ?? [])])];
    if (items.length > 0) data.workTitles = await askedOr(() => titlesInParts(deps.fleet, items), { unreachable: true });
  };
  // Issue #1357: what each running task on the board does now, whole (the snapshot's rows carry its numbers alone): pi's
  // own words among it, which the panel draws for an operator and which an agent's copy of the page leaves out. Not for the
  // fleet chat either (`REQ-RUN-PROGRESS`: no phase name or note reaches a model): it reads the numbers the rows carry.
  const taskProgressRead = async () => {
    if (who?.chat === true || !reads.includes("taskProgress") || !data.snapshot || typeof deps.fleet?.progressOfRuns !== "function") return;
    // Home > Timeline draws the steps of the one run that was picked.
    const ids = name === "timeline" ? [q.run].filter((id) => typeof id === "string") : [...new Set(cardsToRead(data.snapshot, boardQuery).filter((card) => card.lane === "work").map((card) => card.jobs[0]).filter((id) => typeof id === "string"))];
    if (ids.length > 0) data.taskProgress = await askedOr(() => deps.fleet.progressOfRuns(ids), {});
  };
  // Issue #1699: how long the tasks at work take, or on its own page the one it is of. Times and references alone, so a viewer's too; an agent's page and
  // the fleet chat have none.
  const taskTimesRead = async () => {
    if (who?.chat === true || who?.role === "agent" || !reads.includes("taskTimes") || !data.snapshot || typeof deps.taskTimes?.of !== "function") return;
    const items = name === "task" ? [boardQuery?.open].filter((item) => typeof item === "string") : cardsToRead(data.snapshot, boardQuery).filter((card) => card.lane === "work").map((card) => card.item);
    if (items.length > 0) data.taskTimes = await askedOr(() => deps.taskTimes.of(items), { unread: true });
  };
  // Issue #1357: the task open beside the board: its work record, for its story and its spend; the run that says the rest
  // of it, the one running now or the latest, and where its project's roadmap has it.
  const taskRead = async () => {
    const open = boardQuery?.open;
    if (!reads.includes("task") || typeof open !== "string") return;
    const card = cardOf(data.snapshot, open);
    const job = card?.jobs[0] ?? null;
    // On its own page a task whose answer is being worked on is still about the run that asked.
    const last = job ?? card?.asks[0] ?? (name === "task" ? requestsOf(data.snapshot, open)[0]?.jobId : null) ?? card?.last?.runId ?? null;
    const project = card?.project ?? null;
    const planned = project !== null && (Array.isArray(data.snapshot?.projects?.projects) ? data.snapshot.projects.projects : []).some((p) => p?.id === project && p.roadmap && p.roadmap.mode !== "off");
    const [work, run, place, merger] = await Promise.all([
      deps.work ? askedOr(() => deps.work.ofItem(open), { unread: true }) : null,
      job !== null && typeof deps.fleet?.runLiveFacts === "function" ? askedOr(() => deps.fleet.runLiveFacts(job, lookup), null) : last !== null && typeof deps.fleet?.runById === "function" ? runByIdOf(last).then((got) => runFactsOf(got?.record)).catch(() => null) : null,
      planned && typeof deps.roadmap?.placeOf === "function" ? askedOr(() => deps.roadmap.placeOf(project, open), { unreadable: "timeout" }) : null,
      // Issue #1699: who merged it, a name, so an operator's. With these, so a page that has none waits for nothing more.
      name === "task" && data.snapshot && imagesLoad(who) && typeof deps.fleet?.itemMerger === "function" ? askedOr(() => deps.fleet.itemMerger(open), { unread: true }) : null,
    ]);
    if (merger !== null) data.taskMerger = merger;
    data.task = { item: open, work: await withUnchangedWork(work), run: run ?? null, runId: job ?? last, roadmap: place !== null && place?.lane !== undefined ? { project, lane: place.lane, ...(place.lane !== null && place.forecast ? { forecast: place.forecast } : {}) } : null };
    // Issue #1568: what each review found that sent it back, for the rounds on its own page: an operator's, as on the board, and read
    // here where its newest review found nothing any more.
    // Issue #1571: what became of the changes to protected files a person approved on it, an operator's.
    if (name === "task" && imagesLoad(who) && typeof deps.fleet?.changesOn === "function") {
      const at = itemParts(open);
      if (at !== null && Number.isSafeInteger(at.number)) data.protectedChanges = await askedOr(() => deps.fleet.changesOn({ kind: at.kind, repo: at.repo, number: at.number }), { unreachable: true });
    }
    // Issue #1792: who opened it and who replied, in their own words: an operator's page alone, by the rule a title has.
    // Issue #1699: when it was opened is no word of anybody's, so whoever reads the page is told how long after that it was done.
    if (name === "task" && who?.chat !== true && who?.role !== "agent" && typeof deps.fleet?.itemSaid === "function") {
      const said = await askedOr(() => deps.fleet.itemSaid(open), { unread: true });
      data.taskOpened = said?.openedAt ?? null;
      if (imagesLoad(who)) data.taskSaid = said;
    }
    // Issue #1697: the pictures that came with it, an operator's; every other load holds how many there are and nothing of one.
    if (name === "task" && typeof deps.fleet?.taskPictures?.listOf === "function") {
      const came = await askedOr(() => deps.fleet.taskPictures.listOf(open), { error: "timeout" });
      data.taskPictures = !Array.isArray(came?.pictures) ? { unread: true } : imagesLoad(who) ? { pictures: came.pictures } : { count: came.pictures.length };
    }
    // Issue #1895: and what it was given since, by the same rule, with what became of the run that was asked for with one.
    if (name === "task" && typeof deps.fleet?.given?.listOf === "function") {
      const got = await askedOr(() => deps.fleet.given.listOf(open), { error: "timeout" });
      data.given = !Array.isArray(got?.things) ? { unread: true } : imagesLoad(who) ? { things: got.things, newer: got.newer } : { count: got.things.length + got.newer };
      if (imagesLoad(who) && got?.things?.length > 0 && typeof deps.fleet.newTask?.givenOf === "function") data.givenAsk = await askedOr(() => deps.fleet.newTask.givenOf(open), { unreadable: "timeout" });
    }
    // Issue #1706: which files the run read, by their paths: words of a model, so an operator's page alone.
    if (name === "task" && imagesLoad(who) && last !== null && typeof deps.fleet?.transcriptFiles === "function") data.taskRead = await askedOr(() => deps.fleet.transcriptFiles(last), { unread: true });
    if (name === "task" && findingsLoad(who) && data.boardFindings === undefined && typeof deps.work?.findingsMany === "function" && (work?.record?.rounds ?? []).some((r) => r?.cause === "review")) data.boardFindings = await askedOr(() => deps.work.findingsMany([open]), { unread: true });
  };
  // Issue #1706: the work record of the task whose request is open in Needs you, for what happened up to it.
  const needTaskRead = async () => {
    const item = needsHere()?.item ?? null;
    if (!reads.includes("needTask") || item === null || !deps.work || who?.chat === true) return;
    data.needTask = { item, work: await withUnchangedWork(await askedOr(() => deps.work.ofItem(item), { unread: true })) };
  };
  // Issue #1470: a To do whose report a worker took is in no list any more, and its task's story still says who ordered it and who
  // reported it: the record of the last run that asked a person, where that is one and no To do of it is open. A viewer's load reads
  // when and which of the two, and no name; an agent's and the fleet chat's read none.
  const storyTodoRead = async () => {
    if (name !== "task" || who?.chat === true || who?.role === "agent" || typeof deps.fleet?.runById !== "function" || typeof deps.fleet?.question !== "function") return;
    const last = (data.task?.work?.record?.runs ?? []).find((run) => run?.reason === "awaiting-input")?.runId ?? null;
    if (last === null || requestsOf(data.snapshot, boardQuery.open).some((p) => p.jobId === last)) return;
    const asked = (await askedOr(() => runByIdOf(last).catch(() => null), null))?.record?.question ?? null;
    if (asked?.cue !== QUESTION_TODO_CUE || asked.role !== "ask") return;
    const got = await askedOr(() => deps.fleet.question(asked.id, { withText: who?.role === "operator" || (who?.live === true && who?.role === undefined) }), null);
    if (got?.question?.askedRunId === last) data.storyTodo = got.question;
  };
  // Issue #1706: who a request was passed to, on the pages that draw requests: names of people, so an operator's load alone, and none for the fleet chat.
  const passedRead = async () => {
    if (reads.includes("requestTexts") && !ON_ROADMAPS.includes(name) && imagesLoad(who) && typeof deps.passed?.read === "function") data.passed = await askedOr(() => deps.passed.read(), { unread: true });
  };
  // Issue #1724: whether somebody asked to hear when this task is done, and whether a machine is there that tells: a person's name, so by the same rule.
  const tellRead = async () => {
    if (name !== "task" || typeof boardQuery?.open !== "string" || !imagesLoad(who) || typeof deps.doneAsks?.of !== "function") return;
    data.tell = await askedOr(() => Promise.all([deps.doneAsks.of(boardQuery.open), deps.doneAsks.ready()]).then(([asked, ready]) => ({ asked, ready }), () => ({ unread: true })), { unread: true });
  };
  /** What the roadmap says of `item` and what may take it; null for one that something works on or worked on (`work` its record, as read), and for an agent. */
  const startOf = async (item, work) => {
    if (who?.chat === true || who?.role === "agent" || typeof deps.taskStart !== "function") return null;
    if (cardOf(data.snapshot, item) !== null || work?.unread || work?.newer || workedOn(work?.record)) return null;
    return askedOr(() => Promise.resolve().then(() => deps.taskStart(item, { offers: imagesLoad(who) })).catch(() => ({ unread: true })), { unread: true });
  };
  // Issue #1724, Start it: what the roadmap says of a task that nothing started yet, and for an operator the automations that may take it and what became of the last press.
  const startRead = async () => {
    if (name === "task" && typeof boardQuery?.open === "string") data.start = await startOf(boardQuery.open, data.task?.work);
  };
  // Issue #1568: what people settled on the task. The words are an operator's load's alone, by the rule a review's findings follow;
  // every other role reads how many. None for an agent, nor for the fleet chat, whose model is given no person's words.
  const settledRead = async () => {
    if (name !== "task" || who?.chat === true || who?.role === "agent" || typeof boardQuery?.open !== "string" || typeof deps.fleet?.settledAnswers?.read !== "function") return;
    const got = await askedOr(() => deps.fleet.settledAnswers.read(boardQuery.open), { unread: true });
    const last = got.unread ? null : got.settled.reduce((newest, e) => (Number.isSafeInteger(e.at) && e.at > (newest?.at ?? 0) ? e : newest), null);
    data.settled = got.unread ? { unread: true } : { count: got.settled.length, ...(last === null ? {} : { last: last.at, lastBy: last.by }), ...(findingsLoad(who) ? { answers: got.settled } : {}) };
    // And how many more its project keeps for all its runs: those stand in the project's Settings.
    const project = projectOfItem(boardQuery.open, data.snapshot?.projects?.projects);
    const wide = project === null || typeof deps.fleet.settledAnswers.project !== "function" ? null : await askedOr(() => deps.fleet.settledAnswers.project(project), { unread: true });
    if (wide !== null && !wide.unread) data.settled.wide = { project, count: wide.settled.length };
  };
  // Issue #1567: where the sandboxes that asked are while their questions wait, by question, and what became of the wait of the run that
  // works now, by run: closed words and times of the worker's, for every role but an agent's.
  const pausesRead = async () => {
    if (who?.chat === true || who?.role === "agent" || typeof deps.fleet?.questionPause?.read !== "function") return;
    // Issue #1361: Jobs and Locks say of each job at work whether it waits, for every role, and Locks what an operator is asked.
    const atWork = ["jobs", "locks", "host"].includes(name) ? activeAsks(data.snapshot).slice(0, PAUSES_READ_MAX) : null;
    // Every other page that draws requests says of each whether its answer goes to a run that waits; a task's own page has the line too.
    const lists = atWork !== null ? atWork : ["overview", "project-home", "goal", "tasks", "parked"].includes(name) && who?.role !== "viewer" ? (Array.isArray(data.snapshot?.parked) ? data.snapshot.parked : []).filter((p) => p?.question?.mode === "fresh" && p.question.state === "open").slice(0, PAUSES_READ_MAX) : null;
    if (lists?.length === 0 || lists === null && (name !== "task" || typeof boardQuery?.open !== "string")) return;
    const ids = (lists ?? requestsOf(data.snapshot, boardQuery.open)).map((p) => p.question?.id).filter((id) => typeof id === "string");
    const job = lists === null && ids.length === 0 ? cardOf(data.snapshot, boardQuery.open)?.jobs[0] ?? null : null;
    const asks = [...ids.map((id) => ["byQuestion", id, () => deps.fleet.questionPause.read(id)]), ...(job === null ? [] : [["byRun", job, () => deps.fleet.questionPause.ofRun(job)]])];
    data.questionPauses = { byQuestion: {}, byRun: {} };
    await Promise.all(asks.map(async ([by, id, read]) => { const got = await askedOr(read, { unread: true }); if (got.pause) data.questionPauses[by][id] = got.pause; if (got.unread) data.questionPauses.unread = true; }));
    if (name === "locks" && imagesLoad(who) && typeof deps.fleet?.requestTexts === "function") {
      const got = await askedOr(() => deps.fleet.requestTexts({ questions: ids }), { unreachable: true });
      data.pausedAsks = Object.fromEntries(Object.entries(got?.texts ?? {}).map(([id, t]) => [id, askedInOneLine(t)]).filter(([, words]) => words !== null));
    }
  };
  // Issue #1568: and its finish line, Done means, by the same rule: the lines are an operator's load's, and every other role reads
  // how many there are, how many the last review found not true yet, and how many findings became issues.
  const finishRead = async () => {
    if (name !== "task" || who?.chat === true || who?.role === "agent" || typeof boardQuery?.open !== "string" || typeof deps.fleet?.finishLine?.read !== "function") return;
    const got = await askedOr(() => deps.fleet.finishLine.read(boardQuery.open), { unread: true });
    if (got.unread) data.finishLine = { unread: true };
    else {
      const { finish, digest } = got;
      data.finishLine = { count: finish?.lines.length ?? 0, found: finish?.found.length ?? 0, ...(finish?.judged ? { judged: { at: finish.judged.at, open: finish.judged.open.length } } : {}), ...(findingsLoad(who) ? { finish, digest } : {}) };
    }
  };
  // Issue #1358: a task pi-dispatch keeps itself, whole, for an operator's page of it, and what pi changed where the page asks for that:
  // read from the folder's machine once, as the page is opened, and never by a live tick.
  const folderTaskRead = async () => {
    const item = boardQuery?.open;
    if (name !== "task" || parseLocalItem(item) === null || !deps.folderTasks || who?.chat === true) return;
    if (!(who?.role === "operator" || (who?.live === true && who?.role === undefined))) return;
    data.folderTask = await askedOr(() => deps.folderTasks.read(item), { unreadable: "timeout" });
    const task = data.folderTask?.task ?? null;
    if (query?.change === true && who?.live !== true && task?.change && task.closed === null) data.folderChange = await askedOr(() => deps.folderTasks.change(task), { error: "host-unavailable" });
  };
  // Issue #1357: what a task's own page needs of each request on it, an operator's load alone (none for the fleet chat, whose
  // model is given no title, transcript or name): the run that asked; where an answer was given, whether it can be taken back
  // and whether it came through the fleet chat; where the planner refuses one, the end of that run's transcript; and the
  // draft the answer rule made, with its words.
  // Issue #1706: the open request of Needs you is known from the snapshot, so its reads start beside the others; a task's need its record.
  const requestsBeside = name !== "task";
  const taskRequestsRead = async () => {
    if (!reads.includes("taskRequests") || !data.snapshot || who?.chat === true) return;
    const operatorRead = who?.role === "operator" || (who?.live === true && who?.role === undefined);
    const picked = needsHere()?.picked ?? null;
    const rows = name === "task" ? requestsOf(data.snapshot, boardQuery.open) : picked === null ? [] : [picked];
    const record = name === "task" ? data.task?.work?.record ?? null : null;
    const first = rows.find((p) => p.reason !== "awaiting-approval" && typeof p.answering !== "string") ?? null;
    // A task pi asked on before says who answered from a draft, after it was sent as before.
    const asked = rows.some((p) => p.reason !== "awaiting-approval") || name === "parked" || (name !== "task" && needsHere()?.asks === true) || (record?.runs ?? []).some((run) => run?.reason === "awaiting-input");
    // Every role reads whether a draft stands; its words and why come with an operator's alone, as on Needs you and the run page.
    const draftRead = async () => {
      if (!deps.answerer || !asked) return;
      try { data.answerer = await drawn(() => deps.answerer.read({ role: operatorRead ? "operator" : "viewer", ...(operatorRead && first !== null ? { runId: first.jobId } : {}), within })); } catch { data.answerer = { state: "unavailable", partial: true, rows: [] }; }
    };
    if (!operatorRead) return draftRead();
    await councilReasonsRead(rows.map((p) => p.council ?? null));
    data.requestAnswers ??= {};
    data.requestGiven = {};
    data.requestTails = {};
    data.requestRuns = {};
    await together([draftRead, ...rows.flatMap((p) => [
      async () => {
        const got = typeof deps.fleet?.runById === "function" ? await runByIdOf(p.jobId).catch(() => null) : null;
        data.requestRuns[p.jobId] = runFactsOf(got?.record);
      },
      async () => {
        if (typeof p.answering === "string" && data.requestAnswers[p.jobId] === undefined) {
          data.requestAnswers[p.jobId] = await answerBack(p.answering);
          const given = typeof deps.fleetChat?.answeredThrough === "function" ? await askedOr(() => Promise.resolve().then(() => deps.fleetChat.answeredThrough({ run: p.jobId, question: p.question?.id ?? null })).catch(() => null), null) : null;
          data.requestGiven[p.jobId] = given?.run ?? given?.question ?? null;
        }
      },
    ])]);
  };
  /** The last lines of a run whose answer cannot be sent from here: which one that is stands in the planner's check. */
  const requestTailsRead = async () => {
    if (data.requestTails === undefined || typeof deps.fleet?.transcriptTail !== "function") return;
    const rows = name === "task" ? requestsOf(data.snapshot, boardQuery.open) : [needsHere()?.picked ?? null].filter((p) => p !== null);
    await together(rows.filter((p) => !isTodo(p.question) && typeof data.parkedChecks?.[p.jobId]?.refusal === "string").map((p) => async () => { data.requestTails[p.jobId] = await askedOr(() => deps.fleet.transcriptTail(p.jobId), null); }));
  };
  // Issue #1674: every goal, for the pages that draw one. Their names are an operator's to read; the fleet chat's and a viewer's copy holds days, states and references.
  // Issue #1736: what agents' sessions sent for a person today, an operator's alone to read.
  const requestsTodayRead = async () => {
    if (!["overview", "devices"].includes(name) || typeof deps.requestsToday !== "function" || who?.chat === true || !(who?.role === "operator" || (who?.live === true && who?.role === undefined))) return;
    try { data.requestsToday = await deps.requestsToday(); } catch { data.requestsToday = { unread: true }; }
  };
  const goalsRead = async () => {
    if (!reads.includes("goals") || typeof deps.goals?.shown !== "function") return;
    const operator = (who?.role === "operator" || (who?.live === true && who?.role === undefined)) && who?.chat !== true;
    data.goals = await askedOr(() => deps.goals.shown({ operator, ...(name === "task" && { task: q.item }) }), { unreadable: "timeout" });
    // Issue #1724: which goals were completed or proven while somebody was away.
    if (name === "overview" && typeof deps.goals.news === "function") data.goalNews = await askedOr(() => deps.goals.news({ operator, n: 200 }), { unreadable: "timeout" });
  };
  const snapshotReads = async () => {
    await Promise.all([snapshotRead(), goalsRead(), requestsTodayRead()]);
    // Issue #1674: what waits for a person is ordered by the goals it holds up, wherever it is listed.
    if (data.snapshot && data.goals?.held) data.snapshot = { ...data.snapshot, goalsHeld: data.goals.held };
    if (name === "tasks") boardQuery.goals = data.goals ?? null;
    await weekRead();
    if (["fleet", "upgrade"].includes(name) && deps.fleetChanges && who?.role !== "agent" && who?.chat !== true) data.changes = await askedOr(() => deps.fleetChanges.changes(data.snapshot?.hostBudgets ?? [], { live: who?.live === true }), { unread: true });
    // Issue #1580: what changed just before the fault, off this console's own audit log: an operator's, and never a live tick's own read
    // where the page is of a fault that is over.
    if (reads.includes("faultChanges") && (who?.role === "operator" || (who?.live === true && who?.role === undefined)) && who?.chat !== true) {
      const fault = q.id === undefined ? openFaultsOf(data.snapshot)[0] ?? null : faultOfId(data.snapshot, q.id);
      if (fault !== null) data.faultChanges = await askedOr(() => faultChangesOf({ read: (a) => deps.audit(a), fault }), { unread: true });
    }
    if (MACHINE_PAGES.includes(name)) data.host = data.snapshot?.hostBudgets?.find((host) => host.name === q.name) ?? null;
    // The host the page is of, for the pill's rule (`dataUnread`), which has the data and no query: a host's page
    // reads its own queue's waiting jobs and the shared queue's, with or without a registry row, so a mark of another
    // host's queue is none of its page's. The query's own name, which `parsePageQuery` holds to a worker's name.
    if ((MACHINE_PAGES.includes(name) || name === "host-add") && typeof q.name === "string") data.hostName = q.name;
    else if (name === "host-add" && q.by !== "hand" && typeof q.for === "string") data.hostName = q.for;
    // Issue #1583: whether the board's Needs you lane says a read failed, for the same rule: the query says whether it is drawn at all.
    if (name === "tasks" && q.view !== "list" && needsReadFailed(data.snapshot)) data.needsUnread = true;
    // Issue #1359: Check an event's Never takes effect, the deployment's, over the snapshot the page read; it asks Valkey nothing.
    if (name === "trigger-check") data.never = neverOfPage(deps, data.snapshot ?? null, who);
    // Issue #1449: which tasks a search leaves stands on their titles, and every read below asks for the tasks it leaves.
    // Issue #1319: and which of them stand on the one card of a change across repositories, whose titles the reads below ask for too.
    // Needs you and Home name the parts of one the merge gate left to a person, and read for nothing else.
    const leftPart = ["parked", "overview", "project-home", "goal"].includes(name) && (data.snapshot?.work?.cards?.you ?? []).some((card) => SET_GATE_REASONS.includes(card.gate?.reason));
    if ((onBoard && q.view !== "list") || name === "task" || leftPart) {
      await loadWorkSets(deps, { data, askedOr, ...(name === "task" && { item: q.item }) });
      if (onBoard) boardQuery.sets = setsOnBoard(data.workSets ?? null, data.snapshot ?? null);
    }
    machineAnswersRead();
    if (name === "project-main") {
      await loadMainChecks(deps, { data, who, now, askedOr });
      data.mainPage = mainPageRead(data.snapshot ?? null, data.mainChecks ?? null, q, now);
    }
    if (searching) await workTitlesRead();
    await together([...(requestsBeside ? [taskRequestsRead] : []), activeHoldsRead, setupRead, modelsRead, secretsRead, connectionsRead, async () => { await projectRead(); await Promise.all([projectCouncilRead(), projectSettledRead(), projectHealthRead(), projectNetworkRead(), projectLoginRead()]); }, triggerListRead, automationReads, triggerDetailRead, elsewhereRead, parkedChecksRead, questionChoicesRead, approvalChoicesRead, async () => { if (!ON_ROADMAPS.includes(name)) await requestTextsRead(); }, councilsSettledRead, councilTallyRead, projectPagesRead, async () => { if (name !== "project-home") await roadmapRead(); }, roadmapItemRead, listsRead, projectSkillsRead, triggerSkillsRead, residentItemsRead, async () => { if (!searching) await workTitlesRead(); }, taskProgressRead, taskTimesRead, taskRead, taskCouncilsRead, handledRead, passedRead, tellRead]);
    await Promise.all([(async () => { if (!requestsBeside) await taskRequestsRead(); await requestTailsRead(); })(), storyTodoRead(), settledRead(), finishRead(), ON_ROADMAPS.includes(name) ? requestTextsRead() : null, pausesRead(), folderTaskRead(), startRead(), nextAfterChangeRead()]);
  };
  // Issue #920: what a forge job's /artifacts folder left (the manifest only, never a file): this host's store, or since
  // issue #942 the host that kept the files, asked over its artifacts channel. That read takes its bounds from `within`,
  // so it ends in its own words (the host did not answer) inside the page's time. A live tick never asks another host
  // (`ask: false`): it would ask every two seconds for as long as the page is open, and wait out a silent host each
  // time. Where only another host could answer, the tick leaves the card out of its swap (`artifactsKept`), so the page
  // keeps the card it drew; this host's store is read on every tick as before.
  const artifactsRead = async () => {
    if (reads.includes("artifacts") && typeof deps.fleet?.artifacts === "function") {
      try {
        const got = data.run?.record ? await drawn(() => deps.fleet.artifacts(q.id, data.run.record, { within, ask: who?.live !== true })) : null;
        if (got?.unasked === true) {
          data.artifacts = null;
          data.artifactsKept = true;
        } else data.artifacts = artifactsForLoad(got, who);
      } catch {
        data.artifacts = null;
      }
    }
  };
  // Issue #1292: whether this run's answer, or its question's, was sent through the fleet chat (`chat:answered:*`, one
  // MGET of the chat service's), for a parked run or a run that asked; null where neither, a failed or late read alike.
  // An operator's load alone: who answered is the audit log's, an operator's to read.
  const chatAnsweredRead = async () => {
    const record = data.run?.record;
    if (name !== "run" || !record || typeof deps.fleetChat?.answeredThrough !== "function" || !(who?.role === "operator" || (who?.live === true && who?.role === undefined))) return;
    const question = questionRecordOf(record.question)?.id ?? null;
    if (!["awaiting-input", "awaiting-approval"].includes(record.reason) && question === null) return;
    data.chatAnswered = await askedOr(() => Promise.resolve().then(() => deps.fleetChat.answeredThrough({ run: q.id, question })).catch(() => null), null);
  };
  // Issue #834: a run's merge gate decision, when its trigger held a grant, on any forge that can (issue #1231); null for every other run.
  const mergeGateRead = async () => {
    if (name === "run" && GRANT_FORGES.includes(data.run?.record?.kind) && deps.mergeGate) {
      data.mergeGate = await askedOr(() => deps.mergeGate.decision(q.id), { unread: true });
      // Issue #1315: why the second agent asked for a person: what a model wrote, so an operator's alone.
      if (wordsLoad(who) && data.mergeGate?.facts?.review === "person" && typeof deps.mergeGate.notesOf === "function") data.mergeNotes = await askedOr(() => deps.mergeGate.notesOf([data.mergeGate]), {});
    }
  };
  // Issue #1309: the run's item's work record (every run on it, its pull request, checks, review and merging), for every
  // role; null for a run on no item. A failed read is said so on the panel and marks the page (`PAGE_UNREAD.run`).
  const workRead = async () => {
    if (name === "run" && data.run?.record && deps.work) {
      const record = data.run.record;
      const got = await askedOr(() => deps.work.ofRun(record), { unread: true });
      // The run the page is about, as the work record names it (a recovery's own record is listed under the run it
      // continues), carried with the read so every copy of the page, an agent token's too, marks the same run.
      data.work = got !== null && typeof got === "object" ? { ...(await withUnchangedWork(got)), runId: record.recoveryOf ?? record.jobId ?? null } : got;
    }
  };
  // Issue #1308: what became of the run's own work, as a worker followed it on the forge. The same for every role: it holds no text.
  const outcomeRead = async () => {
    const record = data.run?.record;
    if (name !== "run" || !record || fromNewerRelease(record) || typeof deps.fleet?.outcome?.run !== "function") return;
    if (OUTCOME_UNFOLLOWED_PURPOSES.includes(record.purpose)) { data.outcome = { unfollowed: true }; return; }
    data.outcome = outcomeFactOf(await askedOr(() => Promise.resolve().then(() => deps.fleet.outcome.run(record.jobId ?? q.id)).catch(() => null), null));
  };
  // Issue #1310: what a review found, a second agent's words, for an operator's page alone, once the record says there are some.
  const findingsRead = async () => {
    if (name !== "run" || !findingsLoad(who) || typeof deps.work?.findingsOf !== "function") return;
    const item = data.work?.record?.item;
    if (typeof item !== "string" || !(data.work.record.verdicts ?? []).some((v) => v?.count > 0 || v?.yours > 0)) return;
    data.workFindings = await askedOr(() => deps.work.findingsOf(item), { unread: true });
  };
  // Issue #1360: a run's task's title, for an operator alone, by the rule the Tasks page reads titles.
  const titleRead = async (run) => {
    const item = workItemOfRun(run);
    if (item === null || who?.chat === true || !(who?.role === "operator" || (who?.live === true && who?.role === undefined))) return;
    if (typeof deps.fleet?.workTitles === "function") data.workTitles = await askedOr(() => deps.fleet.workTitles([item]), { unreachable: true });
  };
  const liveWorkRead = async () => {
    const live = data.activeRun;
    if (name === "run" && !data.run?.record && live) await titleRead(live);
    if (name === "run" && !data.run?.record && live && typeof live.kind === "string" && typeof live.target === "string" && deps.work) data.work = await askedOr(() => deps.work.ofRun({ kind: live.kind, target: live.target }), { unread: true });
  };
  const ownOperator = () => who?.chat !== true && (who?.role === "operator" || (who?.live === true && who?.role === undefined));
  // Issue #1605: what a person called the logins a job in line waits for or a run was started on: an operator's own load alone, never one for
  // the fleet chat, and only where a page of this load has such a login to name. Not read is its id.
  const loginNamesRead = async () => {
    const rowsOf = (key, ...reads) => reads.flatMap((read) => (Array.isArray(read?.[key]) ? read[key] : []));
    const ran = [data.run?.record, ...rowsOf("runs", data.runsPage)].some((r) => Array.isArray(r?.logins));
    // A run's page reads no snapshot and that of Runs may have failed, so which logins there are is asked there where a run names one.
    if (["run", "runs"].includes(name) && !data.snapshot && ran && typeof deps.fleet?.subscriptionAuth === "function") {
      data.loginStatus = data.waitingSubscriptions ?? await drawn(() => deps.fleet.subscriptionAuth()).catch(() => ({ connections: null }));
    }
    if (data.loginText !== undefined || typeof readLoginText !== "function" || !ownOperator()) return;
    // Issue #1756: and for the ones Home and System say to sign in to again.
    const soon = ["overview", "system"].includes(name) && subscriptionAuthView(data.snapshot?.subscriptionAuth, { now }).connections.some((login) => signInStands(login, now)?.soon === true);
    if (!soon && !rowsOf("rows", data.snapshot?.waiting, data.waiting).some((row) => typeof row?.connection === "string") && !ran) return;
    data.loginText = await drawn(() => readLoginText()).catch(() => null) ?? null;
  };
  const endedRead = async () => {
    const record = data.run?.record;
    if (name === "run" && record && !fromNewerRelease(record) && ownOperator()) await titleRead(record);
  };
  // Issue #1360: whether this machine holds the run's raw log, for an operator's own load alone, and never one made for the fleet
  // chat: that it is there, never a line of it (`run-log.mjs`). An ended run's only, so after every read that says it still goes on:
  // an earlier try's record beside a run at work offers none.
  const rawLogRead = () => {
    const record = data.run?.record;
    if (name !== "run" || !record || !deps.runLog || fromNewerRelease(record) || !ownOperator() || !runEnded({ query: q, data })) return;
    try { data.rawLog = deps.runLog.state(record); } catch { data.rawLog = { state: "unread" }; }
  };
  const recordReads = async () => {
    await runRead();
    await together([
      endedRead,
      childrenRead, runCouncilRead, handledRead, progressRead, questionRead, workspaceRead, refusedSnapshotRead, refusedWindowRead, runActionsRead, artifactsRead, toolLogRead, runMessagesRead, mergeGateRead, outcomeRead, async () => { await workRead(); await findingsRead(); }, approvalChoicesRead, chatAnsweredRead,
      async () => {
        await together([runChatRead, relatedRead]);
        await possibleCallsRead();
        // The live facts of a run with no record look the job up by its id, as the chat facts just did (issue #988):
        // after them they are answered from that lookup, where beside them both missed and each scanned the hosts'
        // queues for itself.
        await together([continuationRead, liveFactsRead, waitingAgainRead, runPauseRead]);
        await spentRead();
        // Issue #1309: a run still going has no record yet; its item comes from the live job's own kind and target.
        await liveWorkRead();
        await runTimesRead();
      },
    ]);
    rawLogRead();
    if (name === "run" && outcomeShort({ query: q, data, now })) data.outcomeShort = true;
    await runRequestRead();
  };
  // Issue #1191: the fleet chat's page: its state, the person's conversations and the one asked for, the three read
  // together; none without the console's chat service (no Valkey client), which the page says. Each read late or failed
  // has its own answer: a state not known, no conversation listed, none open.
  const fleetChatRead = async () => {
    // An operator's alone: a viewer's page of the Assistant is its rules, and no state or conversation is read for it (issue #1364).
    if (!reads.includes("fleetChat") || (name === "chat" && who?.role !== "operator")) return;
    const chat = deps.fleetChat ?? null;
    const person = typeof who?.person === "string" ? who.person : null;
    if (chat === null || person === null) {
      // The live hub's load is no one person's, so it holds nobody's conversations: whether the Assistant is on it does, which is all Setup draws.
      const state = chat !== null && forOperators && typeof chat.state === "function" ? await assistantState() : null;
      data.fleetChat = { state, conversations: [], conversation: null };
      return;
    }
    const unread = { running: false, state: "unknown", sentence: "the Assistant's state could not be read, so whether it runs is not known" };
    const settled = (read, fallback) => askedOr(() => Promise.resolve().then(read).catch(() => fallback), fallback);
    // A conversation asked for and not read is `{ unread: true }`, never a new one; one that is not the person's (or no
    // longer kept) is `missing`, said, so a message sent from the page is not taken for that conversation's.
    const [state, conversations, conversation] = await Promise.all([settled(() => chat.state(), unread), settled(() => chat.conversations(person), null), typeof q.conv === "string" ? settled(() => chat.conversation(person, q.conv), { unread: true }) : null]);
    const signedIn = name === "chat" && state?.entry && typeof chat.signedInWith === "function" ? await settled(() => chat.signedInWith(state.entry), null) : null;
    data.fleetChat = { state, ...(signedIn === null ? {} : { signedIn }), conversations: Array.isArray(conversations) ? conversations : [], ...(Array.isArray(conversations) ? {} : { conversationsUnread: true }), conversation, ...(typeof q.conv === "string" && conversation === null ? { missing: q.conv } : {}) };
    // Where none is declared, the page holds the form that switches it on, which offers the models this machine is signed in to.
    if (name === "chat" && state?.state === "none" && typeof deps.setup === "function") {
      try { data.setup = setupFacts(await drawn(() => deps.setup({ role: who.role, snapshot: data.snapshot, within })), { role: who.role }); } catch { /* the form then says to add a key first */ }
    }
  };
  // Issue #1359: New automation opened from the Assistant's card (`from`): the page calls the draft the Assistant's only where the
  // person's own conversation holds that card, proposing these very fields. Any other link's fields are a link's.
  const draftCardRead = async () => {
    if (name !== "trigger-add" || typeof q.from !== "string" || !q.draft) return;
    data.draftFromCard = false;
    const chat = deps.fleetChat ?? null;
    const person = typeof who?.person === "string" ? who.person : null;
    if (chat === null || person === null || typeof chat.conversation !== "function") return;
    const [conv, call] = q.from.split(":");
    const got = await askedOr(() => Promise.resolve().then(() => chat.conversation(person, conv)).catch(() => null), null);
    data.draftFromCard = draftCardHolds(got, call, q.draft);
  };
  // Issue #1860: the To do New task's form is filled from, as an operator reads it on its own page; the chat's model reads no words of one. A live load names no role and
  // draws no form, so it asks for none: where the form went is in its address (`drawnFor`).
  let snapshotOf = null;
  const snapshotOnce = () => (snapshotOf ??= snapshotReads());
  const todoForTask = async (named) => {
    const id = named.slice(0, 64), asked = todoFieldOf(named)?.generation ?? null;
    if (who?.role !== "operator" || who?.chat === true || who?.readOnly === true) return null;
    await snapshotOnce();
    if (!data.snapshot) return { unread: true };
    const row = (Array.isArray(data.snapshot.parked) ? data.snapshot.parked : []).find((p) => p?.question?.id === id) ?? null;
    const got = row === null ? null : await askedOr(() => Promise.resolve().then(() => (typeof row.resident === "string" ? deps.fleet.questionChoices([id]) : deps.fleet.requestTexts({ questions: [id] }))).catch(() => null), null);
    return todoForForm(row, (typeof row?.resident === "string" ? got?.words : got?.texts)?.[id] ?? null, data.snapshot, asked);
  };
  // Issue #1860: which tasks were made from the To dos this page draws in full, for an operator's page alone. References, in a read of its own: a session that reads
  // requests for a person gets their words and not this.
  const todoTasksRead = async () => {
    if (!TODO_TASKS_ON.includes(name) || !wordsLoad(who) || typeof deps.fleet?.todoTasks?.of !== "function") return;
    await snapshotOnce();
    if (!data.snapshot) return;
    // A task's page asks for those it draws alone: its runs' by the page's own rule, an always-on automation's by its card.
    const its = name === "task" ? new Set([...requestsOf(data.snapshot, q.item).map((p) => p.question?.id), ...cardQuestions(cardOf(data.snapshot, q.item))]) : null;
    const drawn = (p) => (its !== null ? its.has(p.question.id) : name !== "resident" || p.resident === q.name);
    const ids = (Array.isArray(data.snapshot.parked) ? data.snapshot.parked : []).filter((p) => isTodo(p?.question) && p.question.state === "open" && drawn(p)).map((p) => p.question.id);
    if (ids.length > 0) data.todoTasks = await askedOr(() => deps.fleet.todoTasks.of(ids).catch(() => null), null);
  };
  // Issue #1872: which tasks the open To dos hold up, as pi said it, for the page of one of those: references alone, an operator's, whose words of a request they are.
  const todoBlocksRead = async () => {
    if (name !== "task" || !wordsLoad(who) || !Array.isArray(data.snapshot?.parked) || typeof deps.fleet?.requestBlocks !== "function") return;
    const rows = data.snapshot.parked.filter((p) => isTodo(p?.question) && p.question.state === "open" && p.answered !== true && typeof p.answering !== "string" && /^[a-f0-9]{64}$/.test(p.question.id ?? ""));
    const got = rows.length === 0 ? null : await askedOr(() => deps.fleet.requestBlocks({ questions: rows.map((p) => p.question.id) }), null);
    data.todoBlocks = rows.flatMap((p) => { const refs = (got?.blocks?.[p.question.id] ?? []).map((b) => b.ref); return refs.length === 0 ? [] : [{ id: p.question.id, item: askItemOf({ data }, p), resident: p.resident ?? null, refs }]; });
  };
  // Issue #1872: of a site that stopped a To do on this page and is open by now, who opened it and when, and the other open To dos that met it, so one press lets pi look
  // again for all. Hosts and names of people, so an operator's page alone; and read only where such a site is there at all.
  const todoSitesRead = async () => {
    if (!TODO_FULL_ON.includes(name) || refusedRole !== "operator" || !wordsLoad(who) || typeof deps.fleet?.requestTexts !== "function") return;
    // A run's page has its own To do and no list of the others.
    const parked = Array.isArray(data.snapshot?.parked) ? data.snapshot.parked : [];
    const openOf = (todo) => (todo?.closedSites ?? []).filter((site) => site.open !== undefined);
    if (![data.requestTexts?.texts, data.questionChoices?.words, { own: { todo: data.question?.question?.todoWords } }].some((texts) => Object.values(texts ?? {}).some((text) => openOf(text?.todo).length > 0))) return;
    const rows = parked.filter((p) => isTodo(p?.question) && p.kind !== "local" && p.question.state === "open" && p.answered !== true && typeof p.answering !== "string" && todoHeld(p.question, now) === null && /^[a-f0-9]{64}$/.test(p.question.id ?? "") && Number.isSafeInteger(p.question.generation));
    const cut = rows.length > REQUEST_TEXTS_MAX;
    rows.length = Math.min(rows.length, REQUEST_TEXTS_MAX);
    const [got, opened] = await Promise.all([rows.length === 0 ? null : askedOr(() => deps.fleet.requestTexts({ questions: rows.map((p) => p.question.id) }), null), typeof deps.sitesOpened?.read === "function" ? askedOr(() => deps.sitesOpened.read(), null) : null]);
    const met = {};
    for (const p of rows) for (const site of openOf(got?.texts?.[p.question.id]?.todo)) (met[site.host] ??= []).push({ id: p.question.id, generation: p.question.generation, level: site.open.level });
    data.todoSites = { met, opened: opened?.rows ?? {}, ...(cut && { cut }) };
  };
  // Issue #1358: New task: where a task may go and what may pick it up, from the files alone; for an address that names an ask,
  // what became of it instead, one read of Valkey. Read unless the load is for a viewer or an agent alone: the live hub names
  // no role where an operator's stream shows the page.
  const newTaskRead = async () => {
    if (!reads.includes("newTask")) return;
    data.newTask = null;
    if (who?.role === "viewer" || who?.role === "agent") return;
    // Not on a read-only console, which shows no task's end and writes nothing: a read may write that an ask is over.
    const ask = who?.readOnly === true ? undefined : query?.ask;
    // Issue #1310: a goal, as several tasks: where one may go, the roadmap it is placed on, and its plan once confirmed.
    if (query?.goal === true && who?.readOnly !== true) await goalRead();
    if (typeof ask === "string") data.newTask = { asked: await askedOr(() => Promise.resolve().then(() => deps.fleet.newTask.read(ask)).catch(() => ({ unreadable: "error" })), { unreadable: "timeout" }) };
    else {
      // pi's draft, by its id: the form is for its repository, filled with it once it is done, with the automation it suggests.
      const id = who?.readOnly === true ? undefined : query?.draft;
      const drafted = typeof id === "string" ? await askedOr(() => Promise.resolve().then(() => deps.fleet.taskDrafts.read(id)).catch(() => ({ unreadable: "error" })), { unreadable: "timeout" }) : null;
      const d = drafted?.draft ?? null;
      // What the person picked while pi is at it stays what they picked: another project or repository, with the draft still named.
      const folder = folderMember(d?.member);
      const away = query?.project !== undefined && query.project !== d?.project;
      const picked = query?.repository !== undefined || query?.folder !== undefined;
      const own = away ? { project: query.project } : { project: d?.project, ...(picked || folder !== null ? {} : { repository: d?.member }) };
      const here = !away && folder === null && (picked ? query.repository : d?.member) === d?.member;
      // Issue #1860: and the To do a person makes it of: its words, on its own project. Another project they picked keeps the To do, and takes no word of it from here.
      const todo = typeof query?.todo === "string" ? await todoForTask(query.todo) : null;
      const ofTodo = todo?.id === undefined ? {} : { todoOf: { project: todo.project, item: todo.item, ...(todo.folder !== undefined && { folder: todo.folder }) }, ...(query?.project === undefined && d === null && { project: todo.project }) };
      const places = await Promise.resolve().then(() => deps.newTask?.(d === null ? { ...query, ...ofTodo } : { ...query, ...own, ...(folder !== null && { draftOf: { project: d.project, folder } }), ...(here && d.automation ? { suggested: d.automation } : {}), ...(here && d.state === "drafted" ? { placed: false } : {}) }) ?? null).catch(() => null);
      data.newTask = places === null || drafted === null ? places : { ...places, drafted: folder === null ? drafted : { draft: draftOnFolder(d, places.draftOf ?? null) } };
      // A stream that asks for a To do and no place is a page where the person picks one still: there are no steps to draw.
      if (who?.role === undefined && typeof query?.todo === "string" && !picked && data.newTask !== null) data.newTask = { ...data.newTask, repository: null, folder: null };
      if (todo !== null && data.newTask !== null) data.newTask = { ...data.newTask, todo: todo.id === undefined || todo.project === data.newTask.project?.id ? todo : { ...todo, title: "", body: "" } };
    }
  };
  /**
   * Issue #1310: a goal's form and its plan. What the files say of the projects (`deps.goal`), then, for the project the address
   * names, the roadmap's read (how full Now is, whether drive starts by itself, its plans), and for a plan's address that plan and
   * its issues' titles, an operator's alone. A read that did not answer is said, never taken for an empty roadmap.
   */
  const goalRead = async () => {
    // Issue #1707: pi's draft of its tasks, by its id: the form is filled with it once it is done, on the draft's own project.
    const drafted = typeof query?.draft === "string" ? await askedOr(() => Promise.resolve().then(() => deps.fleet.planDrafts.read(query.draft)).catch(() => ({ unreadable: "error" })), { unreadable: "timeout" }) : null;
    const base = await Promise.resolve().then(() => deps.goal?.({ ...query, project: query?.project ?? drafted?.draft?.project }) ?? null).catch(() => null);
    if (base === null) {
      data.goal = { unread: true };
      return;
    }
    const at = typeof deps.now === "function" ? deps.now() : Date.now();
    const project = base.project;
    if (project === null || project === undefined) {
      data.goal = { ...base, project: null, at, ...(drafted !== null && { drafted }) };
      return;
    }
    const read = await askedOr(() => Promise.resolve().then(() => deps.fleet?.roadmap?.read?.(project.id) ?? { unreadable: "none" }).catch(() => ({ unreadable: "error" })), { unreadable: "timeout" });
    const unread = read?.unreadable !== undefined;
    const plans = unread || !Array.isArray(read?.plans) ? [] : read.plans;
    const plan = typeof query?.plan === "string" ? plans.find((p) => p?.id === query.plan) ?? null : undefined;
    const refs = plan ? plan.tasks.map((t) => t.ref).filter((r) => typeof r === "string") : [];
    const items = refs.map((ref) => /^(github|gitlab|forgejo|azure):(.+)#([0-9]+)$/.exec(ref)).filter(Boolean).map((m) => workItemOf(m[1], m[2], { type: "issue", number: Number(m[3]) })).filter(Boolean);
    const titles = items.length === 0 || who?.role !== "operator" || typeof deps.fleet?.workTitles !== "function" ? {} : (await askedOr(() => deps.fleet.workTitles(items), { unreachable: true }))?.titles ?? {};
    // Issue #1310: whether each of its issues was started, read before a page says it was not (a person may have put its label on).
    const work = items.length === 0 || typeof deps.work?.ofItem !== "function" ? {} : Object.fromEntries(await Promise.all(refs.map(async (ref) => {
      const m = /^(github|gitlab|forgejo|azure):(.+)#([0-9]+)$/.exec(ref);
      const item = m === null ? null : workItemOf(m[1], m[2], { type: "issue", number: Number(m[3]) });
      return [ref, item === null ? { none: true } : (await askedOr(() => Promise.resolve().then(() => deps.work.ofItem(item)).catch(() => ({ unread: true })), { unread: true })) ?? { none: true }];
    })));
    // Issue #1724, Start it: for each of its issues that stands in Now or Next and that nothing started, unless drive starts them.
    const drives = !unread && driveStartsOf(project, read.drive);
    const lanesNow = goalLanesMap(unread ? null : read);
    const waits = !plan || drives ? [] : plan.tasks.filter((t) => t.state === "made" && !t.closedAt && ["now", "next"].includes(lanesNow.get(t.ref)));
    const starts = Object.fromEntries(await Promise.all(waits.map(async (t) => [t.ref, await startOf(t.ref.toLowerCase(), work[t.ref])])));
    data.goal = {
      ...base, at, starts, ...(drafted !== null && { drafted }),
      now: nowOf(project, unread ? null : read),
      drive: drives,
      lanes: lanesNow,
      ...(plan !== undefined && { plan }), ...(unread && typeof query?.plan === "string" && { planUnread: true }),
      titles, work,
    };
  };
  // Issue #1193: the starters (`starterGalleryView`): the release's own and the ledgers on this computer, no network.
  // Issue #1324: on the two starters pages, with each machine's published copy, so a row names a machine whose copy differs, and on
  // a starter's own page its upgrade and roll back. The machines' read is the one the trigger page makes, cached; one that fails
  // names no machine. Setup, Automations and Updates draw no machine's copy, so their read waits for none.
  const startersRead = async () => {
    // Issue #1792: the models a person may name, offered while they type one on New always-on automation and on Answer rules.
    if (name === "resident-new" || name === "answer-rules") { try { const models = typeof deps.pricedModels === "function" ? deps.pricedModels() : []; data.modelChoices = Array.isArray(models) ? models : []; } catch { data.modelChoices = []; } }
    if (!reads.includes("starters")) return;
    let hosts = [];
    if (name === "starters" || name === "starter") {
      try {
        const got = typeof deps.hostLoads === "function" ? await asked(() => deps.hostLoads()) : null;
        hosts = Array.isArray(got?.hosts) ? got.hosts : [];
      } catch {
        hosts = [];
      }
    }
    // The role, so a viewer's plan of an upgrade holds no operator's words (issue #1324): an operator's load, or a live one that
    // names none, as every operator read here.
    const role = who?.role === "operator" || (who?.live === true && who?.role === undefined) ? "operator" : "viewer";
    try { data.starters = typeof deps.starters === "function" ? await drawn(() => deps.starters({ name: name === "starter" && typeof q?.name === "string" ? q.name : null, hosts, role })) : null; }
    catch { data.starters = null; }
  };
  // Issue #1192: the pins (`INT-ARTIFACT-PINS-KEY`), one HGETALL, for Overview's Pinned row and a file's Pin or Pinned.
  // An agent's load reads them too: its page names each pin and where it points (`agentReadProjection`), never a file.
  // Issue #1356: Home's Last 7 days, the settled spend of each of the 7 UTC days, the days Spend draws (its own cached
  // read for the 7-day window). Not on Today, which draws the day's hours from the snapshot.
  // Issue #1308: what was merged on each of those days, by the rule Spend's own bars hold (`spendNumbers`), and how many at the first pass.
  const weekMergedOf = (got) => {
    // Nothing asked for it: the days stand without it. A read that failed answers a state.
    if (got.delivered === undefined) return null;
    const d = got.delivered;
    if (d?.state !== "ready") return { state: d?.state ?? "unavailable" };
    const days = Object.fromEntries((spendNumbers(got).days ?? []).map((day) => [day.date, { merged: day.merged, atLeast: day.mergedAtLeast === true, passed: d.passByDay?.[day.date]?.yes ?? 0, passUnknown: d.passByDay?.[day.date]?.unknown ?? 0 }]));
    return { state: "ready", days, lastDay: d.lastDay ?? null, partial: d.partial === true, notKnown: d.notKnown, undated: d.undated, missedFromMs: d.missedFromMs, followedFromMs: d.followedFromMs, followedHere: d.followedHere, recordsGone: d.recordsGone === true };
  };
  const weekSpendRead = async () => {
    if (!reads.includes("weekSpend") || q.week === "today" || typeof deps.insights !== "function") return;
    try {
      const got = await drawn(() => deps.insights("7d", { role: who?.role ?? "viewer", view: "spend", within }));
      data.weekSpend = Array.isArray(got?.spend?.daily) ? { days: got.spend.daily, partial: got?.partsUnread === true, merged: weekMergedOf(got) } : { unread: true };
    } catch {
      data.weekSpend = { unread: true };
    }
  };
  const pinsRead = async () => {
    if (!reads.includes("pins") || typeof deps.pins?.read !== "function") return;
    try {
      data.pins = await drawn(() => deps.pins.read());
      // Issue #1356: Home's say which files their machines no longer keep, as earlier looks learned; a person's own load starts a look.
      if (["overview", "kept-pages"].includes(name) && who?.role !== "agent" && typeof deps.pinChecks?.mark === "function") data.pins = deps.pinChecks.mark(data.pins, { ask: who?.live !== true });
    }
    catch { data.pins = { unread: "error" }; }
  };
  // Issue #1192: the one file the `/runs/kept` page draws, by its manifest entry, never its bytes (the frame asks for those),
  // and this console's two settings for the strip. A run's through `artifacts` once its record is read (the record names
  // the host that kept them), a resident's through `residentPages`; either may ask another host, once, on this load (the
  // page is not live, so no tick asks again). Never for an agent, whose page is refused.
  // Issue #1271: a page of every kept file, asked of every host on this load. The files a request named are in it for an
  // operator's own load alone (`imagesLoad`): never a viewer's, and never the fleet chat's, whose text a model reads.
  const keptFilesRead = async () => {
    if (!reads.includes("keptFiles") || who?.role === "agent") return;
    if (typeof deps.fleet?.keptFiles !== "function") { data.keptFiles = null; return; }
    try { data.keptFiles = await drawn(() => deps.fleet.keptFiles({ after: q.after ?? null, operator: imagesLoad(who), within })); }
    catch { data.keptFiles = null; }
    // Issue #1713: whose task and project each run's file is, off the run's own record. A record not read leaves the file under its run's id.
    await runNamesRead(keptRunIds(data.keptFiles));
  };
  /** The runs of `ids` by their tasks: whose task and project each is (`data.runNames`) and, for an operator's own load, those tasks' titles. */
  const runNamesRead = async (ids) => {
    if (typeof deps.fleet?.runById !== "function" || ids.length === 0) return;
    const read = await Promise.all(ids.map(async (id) => { try { return [id, (await runByIdOf(id))?.record ?? null]; } catch { return [id, null]; } }));
    data.runNames = Object.fromEntries(read.filter(([, record]) => record !== null).map(([id, r]) => [id, { jobId: id, kind: r.kind, repo: r.repo, target: r.target, project: r.project, item: workItemOfRun(r) }]));
    if (who?.role !== "operator" || who?.chat === true || typeof deps.fleet?.workTitles !== "function") return;
    const items = [...new Set([...Object.values(data.runNames), ...(data.pausedSandboxes?.rows ?? []).map((r) => ({ item: workItemOfRun(r) }))].map((r) => r.item).filter((item) => typeof item === "string"))];
    if (items.length > 0) data.workTitles = await askedOr(() => titlesInParts(deps.fleet, items), { unreachable: true });
  };
  const artifactEntryRead = async () => {
    if (!reads.includes("artifactEntry") || who?.role === "agent") return;
    data.artifactSettings = typeof deps.artifactSettings === "function" ? deps.artifactSettings() : { renderHtml: false, scripts: false };
    const entryOf = (got) => {
      if (got?.state === "kept") {
        const f = (got.files ?? []).find((x) => x?.name === q.name);
        const host = typeof got.host === "string" ? got.host : null;
        // Issue #1405: a file the run's request named opens for an operator alone, and nothing of it is in another's load.
        const own = f ? null : (got.requestFiles ?? []).find((x) => x?.name === q.name) ?? null;
        if (own !== null && !imagesLoad(who)) return { state: "operators", host, ...(got.requestUnread === true ? { requestUnread: true } : {}), ...(got.requestDoubt !== undefined ? { requestDoubt: got.requestDoubt } : {}) };
        const kept = f ?? own;
        if (!kept) return { state: "missing", host };
        // Issue #1360: until when it is kept (a run's files together, a resident's page once it left its folder), and what is
        // kept with it: a file the run's request named only in an operator's load, as the file itself.
        const until = typeof q.resident === "string" ? kept.keepUntil : got.keepUntil;
        const others = [...(got.files ?? []), ...(imagesLoad(who) ? (got.requestFiles ?? []).map((x) => ({ ...x, request: true })) : [])];
        const beside = others.filter((x) => x?.name !== q.name).map((x) => ({ name: x.name, type: x.type, size: x.size, changedAt: x.changedAt ?? null, leftAt: x.leftAt ?? null, keepUntil: x.keepUntil ?? null, ...(x.request === true ? { request: true } : {}) }));
        return { state: "kept", ...(own !== null ? { request: true } : {}), ...(imagesLoad(who) && got.requestUnread === true ? { requestUnread: true } : {}), ...(own !== null && got.requestDoubt !== undefined ? { requestDoubt: got.requestDoubt } : {}), ...(got.clockAhead === true ? { clockAhead: true } : {}), keepUntil: until ?? null, beside, name: kept.name, type: kept.type, size: kept.size, changedAt: kept.changedAt ?? null, host, remote: host !== null && host !== (typeof deps.selfHost === "function" ? deps.selfHost() : null) };
      }
      if (got?.state === "elsewhere") return { state: "elsewhere", host: got.host ?? null, why: got.why ?? "no-answer" };
      if (got?.state === "expired") return { state: "expired", host: got.host ?? null };
      if (got === null || got?.state === "none" || got?.state === "dropped") return { state: "missing", host: got?.host ?? null };
      return { state: "unread" };
    };
    try {
      if (typeof q.resident === "string") {
        if (typeof deps.fleet?.residentPages !== "function") { data.artifactEntry = { state: "unread" }; return; }
        data.artifactEntry = entryOf(await drawn(() => deps.fleet.residentPages(q.resident, q.host, { within, ask: true, named: q.host !== null })));
        return;
      }
      if (typeof deps.fleet?.runById !== "function" || typeof deps.fleet?.artifacts !== "function") { data.artifactEntry = { state: "unread" }; return; }
      // The host the query names is where the run's record may be when the fleet's mirror has let it go, as a run
      // page's `historyHost` is (the Artifacts card names it in the link for a file another host keeps). It is also the one
      // host whose file this page is about (issue #1271, `named`): two hosts can keep a file of one run under one name.
      const self = typeof deps.selfHost === "function" ? deps.selfHost() : null;
      const run = await runByIdOf(q.id, { historyHost: q.host === self ? null : q.host ?? null });
      if (!run?.record) {
        // Files outlive their run's record where a host keeps them longer (issue #1271: its list still names them), so the
        // manifest is asked for by itself: the host's the link names, else this one's. Who may open a file is then the
        // manifest's own word: the mark of a file a request named is written with the file, and a manifest from before there
        // was one is of a run whose request could name none (INT-ARTIFACTS-STORE-CONTRACT, #1405). A record that is there and
        // could not be read might say more, so its files are an operator's (`recordUnread`).
        const gone = run?.missing === true;
        const kept = await drawn(() => deps.fleet.artifacts(q.id, { host: q.host ?? null, artifacts: { kept: 1, bytes: 0, dropped: {} } }, { within, ask: true, named: q.host ?? null, recordUnread: !gone }));
        if (kept?.state !== "kept" && kept?.state !== "elsewhere") { data.artifactEntry = { state: gone && kept?.state === "expired" ? "no-run" : "unread" }; return; }
        const entry = entryOf(kept);
        entry.host ??= self;
        data.artifactEntry = { ...entry, record: gone ? "gone" : "unread" };
        return;
      }
      const got = await drawn(() => deps.fleet.artifacts(q.id, run.record, { within, ask: true, named: q.host ?? null }));
      // A run whose record holds no kept file has none to show; the host it ran on is the record's.
      const entry = got === null ? { state: "missing", host: run.record.host ?? null } : entryOf(got);
      // This host's own store answers with no host, and it is this host that a pin of the file names (`pinControl`): the
      // record's can be another, which keeps files of its own.
      if (entry.state === "kept") entry.host ??= self ?? run.record.host ?? null;
      data.artifactEntry = entry;
    } catch {
      data.artifactEntry = { state: "unread" };
    }
  };
  // Issue #1136: a resident's page reads the triggers file's block (whether the name is one) and, on the resident's own host
  // only, its feed copy and, for an operator's load, its audit rows and its entry's text (`readResidentLocal`). Files
  // alone, so nothing here asks Valkey, started beside the others; never for an agent, whose page holds none of them.
  const residentOperator = who?.role === "operator" || who?.live === true && who?.role === undefined;
  // Issue #1359: History's log holds still on a live tick where its page says so (`?log=hold`): not read again, and its panel kept.
  const logHeld = reads.includes("residentLogs") && who?.live === true && q.log === "hold";
  if (logHeld) data.residentLogHeld = true;
  // Issue #1359: a page read for the fleet chat (`who.chat`, `dispatch_page`) reads no log (what its program wrote may hold
  // an item's text and what a person wrote it) and keeps no entry text (its secrets' names), so neither reaches the model.
  const forChat = who?.chat === true;
  const residentLocalRead = async () => {
    if (reads.includes("residentLocal") && typeof deps.residentLocal === "function" && who?.role !== "agent") {
      try { data.residentLocal = await deps.residentLocal(q.name, { operator: residentOperator, now, logs: reads.includes("residentLogs") && !logHeld && !forChat, logSegment: Number.isSafeInteger(q.segment) ? q.segment : null, items: reads.includes("residentItems") && !forChat }); }
      catch { data.residentLocal = null; }
      if (forChat && data.residentLocal?.block === "read") data.residentLocal = { ...data.residentLocal, entryText: null, entryForm: null, logs: null, items: null, forChat: true };
    }
  };
  // Issue #1382: its audit where this console holds no file of its machine's, from the copy its worker keeps in Valkey. An
  // operator's page alone, and never the fleet chat's read of it, as the file's rows are.
  const residentAuditCopyRead = async () => {
    const local = data.residentLocal;
    if (!residentOperator || forChat || local?.block !== "read" || Array.isArray(local.audit?.rows)) return;
    const from = auditSources({ ...deps, audit: () => ({ rows: [], positions: [], next: null }), auditVerify: undefined }, now);
    if (from.hosts === null) return;
    try {
      const got = await drawn(() => readAuditAll({ ...from, query: { whose: "always-on", who: q.name }, perPage: RESIDENT_PAGE_ROWS }));
      data.residentAudit = { rows: got.rows.filter((r) => r.row.name === q.name), machines: got.machines };
    } catch { data.residentAudit = { rows: null }; }
  };
  // Issue #1167: its living page (issue #1164) and its questions' records (issue #1166) from Valkey, read beside its
  // files, each bounded by what is left of the deadline; never for an agent, whose page draws the snapshot's counts.
  let livingRead = null;
  const residentLivingRead = async () => {
    if (!reads.includes("residentLiving") || who?.role === "agent" || typeof deps.fleet?.residentLivingPage !== "function") return;
    try { livingRead = await drawn(() => deps.fleet.residentLivingPage(q.name, { boundMs: within(RESIDENTS_COMMAND_MS) })); }
    catch { livingRead = { read: { unreadable: "ETIMEDOUT" }, questions: null }; }
  };
  // Then the reads that need one of those: its pages from the host that keeps them where that is not this one (issue
  // #1162, never asked on a live tick, `residentPagesKept`), once its files are read; and whether each run its page
  // names exists, so only a run that does is linked (`residentRunsSeenOf`, a minute per id, ten seconds for an answer
  // that could not say), once its living page is.
  const residentPagesRead = async () => {
    const local = data.residentLocal;
    if (!reads.includes("residentPages") || who?.role === "agent" || local?.block !== "read" || !local.known) return;
    if (local.pages) { data.residentPages = local.pages; return; }
    if (local.entryPages === null || local.entryPages === undefined) { data.residentPages = { state: "off" }; return; }
    if (typeof deps.fleet?.residentPages !== "function") return;
    try {
      const got = await drawn(() => deps.fleet.residentPages(q.name, local.host, { within, ask: who?.live !== true }));
      if (got?.unasked === true) data.residentPagesKept = true;
      else data.residentPages = got;
    } catch {
      data.residentPages = null;
    }
  };
  // Issue #1266: its message thread (`p-lp-messages`) from Valkey, once its files are read, wherever the panel may be
  // drawn: an entry that declares `messages`, or one that could not be read (a triggers file unread or not loading here,
  // where the panel is drawn by its worker's status, which this load reads beside it); never for an entry read without
  // them, nor for an agent, whose page draws none. Only an operator's load keeps the words and who sent them
  // (`residentThreadView`): a viewer's, and an operator's page read for the fleet chat (`who.chat`), keep counts and
  // states. A live tick's load is an operator's (every role's panels are drawn from it), so the panel draws the words for
  // an operator's view alone.
  const residentThreadRead = async () => {
    const local = data.residentLocal;
    const entryRead = local?.block === "read";
    if (!reads.includes("residentThread") || (entryRead && !(local.known && local.entryMessages)) || typeof deps.fleet?.residentThread !== "function") return;
    let read;
    try { read = await drawn(() => deps.fleet.residentThread(q.name, { boundMs: within(RESIDENTS_COMMAND_MS) })); }
    catch { read = { error: "ETIMEDOUT" }; }
    // Issue #1359 (the owner's decision 6 of 15 Dec): an agent token's page draws the panel with its counts and states, never a word.
    data.residentThread = who?.role === "agent" ? residentThreadCounts(read) : residentThreadView(read, { words: residentOperator && who?.chat !== true });
  };
  // Issue #1263: an entry whose worker reads items for it says how many it read this hour (one key), once its files say so.
  const residentForgeReadsRead = async () => {
    const local = data.residentLocal;
    if (who?.role === "agent" || local?.block !== "read" || local.known !== true || local.forgeRead !== true || typeof deps.fleet?.residentForgeReads !== "function") return;
    try { data.residentForgeReads = await drawn(() => deps.fleet.residentForgeReads(q.name, { boundMs: within(RESIDENTS_COMMAND_MS) })); }
    catch { data.residentForgeReads = { unreadable: "ETIMEDOUT" }; }
  };
  const residentRunsRead = async () => {
    const page = livingRead?.read?.page;
    if (!page || !residentOperator || typeof deps.fleet?.runById !== "function") return new Set();
    const ids = [...new Set(page.blocks.filter((b) => b.type === "table").flatMap((b) => b.rows.flatMap((row) => row.filter((c) => typeof c?.job === "string").map((c) => c.job))))].filter((id) => RUN_ID_RE.test(id)).slice(0, RESIDENT_RUN_CHECKS_MAX);
    const seen = residentRunsSeenOf(deps.fleet);
    const exists = new Set();
    await Promise.all(ids.map(async (id) => {
      const known = seen.get(id);
      const keep = known?.unread ? RESIDENT_RUN_UNREAD_MS : RESIDENT_RUN_CHECK_MS;
      if (known && now - known.at >= 0 && now - known.at < keep) { if (known.exists) exists.add(id); return; }
      try {
        const got = await drawn(() => deps.fleet.runById(id, { timeoutMs: within(RUN_MIRROR_READ_MS) }));
        const found = Boolean(got?.record);
        // An answer that could not say is kept too, for less time: unlinked, and asked again once it has passed.
        const said = found || got?.missing === true || Boolean(got && !got.unreadable && !got.unreachable);
        remember(seen, id, { at: now, exists: found, unread: !said });
        if (found) exists.add(id);
      } catch {
        // A run whose existence was not read is not linked.
      }
    }));
    return exists;
  };
  const residentReads = async () => {
    // Two chains, each read started when the one it needs has settled: its pages need its files alone, so a living page
    // Valkey is slow to give, or that the deadline cuts, holds no other host's pages back (issue #1167).
    let exists = new Set();
    await together([
      async () => { await residentLocalRead(); await together([residentPagesRead, residentThreadRead, residentForgeReadsRead, residentAuditCopyRead]); },
      async () => { await residentLivingRead(); exists = await residentRunsRead(); },
    ]);
    if (livingRead === null) return;
    const role = residentOperator ? "operator" : "viewer";
    const read = livingRead.read ?? { unreadable: "error" };
    const records = livingRead.questions?.records instanceof Map ? livingRead.questions.records : null;
    data.residentLiving = {
      unreadable: Boolean(read.unreadable),
      unknown: read.unknown === true,
      questionsUnread: livingRead.questions !== null && livingRead.questions !== undefined && records === null,
      view: read.unreadable || read.absent ? null : residentPageView(read, { role, reads: data.residentLocal?.reads ?? null, runExists: (id) => exists.has(id) }),
      questions: read.page ? residentPageQuestionsView(read.page, records, { role, name: q.name }) : [],
    };
    // Issue #1292: which of its answered questions were answered through the fleet chat (`chat:answered:question:*`, one
    // MGET of the chat service's), for the line that says who answered: an operator's load alone, as that line is.
    const answered = residentOperator ? data.residentLiving.questions.filter((x) => x?.answer && /^[a-f0-9]{64}$/.test(x.id ?? "")).map((x) => x.id) : [];
    if (answered.length > 0 && typeof deps.fleetChat?.answeredThrough === "function") {
      const got = await askedOr(() => Promise.resolve().then(() => deps.fleetChat.answeredThrough({ questions: answered })).catch(() => null), null);
      if (got?.questions && typeof got.questions === "object") data.residentLiving.answeredThrough = got.questions;
    }
  };
  // Issue #1713: the runs that Runs draws as lines, by their tasks' titles, once the runs and what is at work are both read, and after no
  // other read. The rule of `workTitlesRead` says whose load it is.
  const runsLinesRead = async () => {
    const list = runsListRead();
    await Promise.all([list.then(runsUnchangedRead), Promise.all([snapshotReads(), list]).then(runsTitlesRead)]);
  };
  const runsTitlesRead = async () => {
    if (!data.snapshot || who?.chat === true || !(who?.role === "operator" || (who?.live === true && who?.role === undefined)) || typeof deps.fleet?.workTitles !== "function") return;
    const items = runsItems(data);
    if (items.length > 0) data.workTitles = await askedOr(() => titlesInParts(deps.fleet, items), { unreachable: true });
  };
  await together([
    councilsRead, watchRead, dispatchersRead, answererRead, suggestionsRead, gatewayRead, sandboxesRead, pausedSandboxesRead, sandboxRunRead, hostLoadsRead, intakeRead, zeroTouchRead, outcomesRead, questionGroupsRead, ...(name === "runs" || name === "project-runs" ? [runsLinesRead] : [snapshotOnce, runsPageRead]),
    updatesRead, fireCheckRead, mergeStopRead, editorRead, hostHistoryRead, hostProbesRead, machineRead, fleetChangeReads, hostCapacityRead, locksRead, networkRead, projectRefusedRead, refusalsRead, subscriptionsRead, windowRead, recordReads,
    transcriptRead, inboxRead, insightsRead, auditRead, agentWritesRead, doingsRead, notifySwitchRead, parkedCountRead, residentReads, keptFilesRead, artifactEntryRead, pinsRead, weekSpendRead, fleetChatRead, startersRead, newTaskRead, todoTasksRead, draftCardRead,
  ]);
  await councilWentRead();
  await networkWaitsRead();
  await todoSitesRead();
  await todoBlocksRead();
  await setupTalkRead();
  await loginNamesRead();
  // What each place a run is kept answered (`runPlaces`), told once from the load's own reads (issue #988) and kept
  // beside an agent's copy of the data. That copy holds no transcript and no progress, and a page that judged the
  // places from it read two keys it was never handed as two reads that failed: an agent's unknown run id answered
  // 503 where an operator's answers 404.
  if (name === "run") data.runPlaces = runPlaces(runPlacesOf(data));
  // Issue #1359: what applies on an automation's Overview is already the agent's (`appliesForRole`), the same view
  // `dispatch_automation` hands an agent, so it is kept whole beside the copy, which keeps only the names it knows; and which of
  // the runs and tasks it names are this automation's, judged here over the records the copy does not keep (`automationRunsOf`).
  return who?.role === "agent" ? { ...agentPageData(data, now), ...(data.setupTalk ? { setupTalk: { state: data.setupTalk.state } } : {}), ...(name === "outcomes" ? { week: data.week } : {}), ...(name === "run" ? { runPlaces: data.runPlaces, waitingSubscriptions: undefined } : {}), ...(["host", "host-disk"].includes(name) && typeof data.hostName === "string" ? { hostName: data.hostName } : {}), ...(data.needsUnread === true ? { needsUnread: true } : {}), ...(name === "setup" ? { setup: setupFacts(data.setup, { role: "agent" }) } : {}), ...(name === "trigger" && Object.hasOwn(data, "applies") ? { applies: data.applies } : {}), ...(name === "trigger" && data.snapshot && data.triggerDetail?.trigger ? { modelPayers: modelPayers({ data }, data.triggerDetail.trigger) } : {}), ...(["trigger", "trigger-tasks"].includes(name) && data.snapshot && data.triggerDetail ? automationRunsOf({ query: q, now, data }, data.triggerDetail.trigger ?? null) : {}), ...(name === "trigger-history" && data.triggerDetail ? { automationHistory: automationHistoryForAgent(data.triggerDetail) } : {}), ...(Object.hasOwn(data, "models") ? { models: modelsForAgent(data.models) } : {}), ...(data.outcomes ? { outcomes: data.outcomes } : {}), ...(name === "run" && Object.hasOwn(data, "outcome") ? { outcome: data.outcome, outcomeShort: data.outcomeShort } : {}), ...(data.delivered ? { delivered: data.delivered } : {}), ...(name === "models-edit" ? { modelChecks: data.modelChecks } : {}), ...(["connections", "connections-subscriptions"].includes(name) ? { connections: null, subscriptionAuth: subscriptionAuthForAgent(data.connections?.subscriptionAuth) } : {}), ...(name === "secrets" ? { secrets: agentSecretsOf(data.secrets) } : {}), ...(Object.hasOwn(data, "projectSkills") ? { projectSkills: skillsForAgent(data.projectSkills) } : {}), ...Object.fromEntries(["councils", "councilsSettled"].filter((key) => Object.hasOwn(data, key)).map((key) => [key, councilsForAgent(data[key])])) } : data;
}

/** The pages an agent's token reads whose figures its copy holds only in part, and the line that says so on each (issue #1361). */
const AGENT_PART_PAGES = new Set(["fleet", "jobs", "locks", "venues", "host", "host-disk", "insights", "insights-budget-split", "insights-capacity", "insights-breakdown", "zero-touch", "outcomes"]);
export const AGENT_PART_TEXT = "An agent's token reads less here than a person does. What its copy leaves out can stand here as not known, not recorded or none.";

/** An agent's copy of a page's data, its snapshot with what the one number stands on and the copy would lose (`needsForAgent`). */
function agentPageData(data, now) {
  const copy = agentReadProjection(data);
  return data.snapshot && copy.snapshot ? { ...copy, snapshot: { ...copy.snapshot, ...needsForAgent(data.snapshot, now) } } : copy;
}

/**
 * An agent's copy of the Secrets page's view (issue #1073): the projection `dispatch_secrets` returns (`modelSecrets`),
 * marked as an agent's so the page draws it as such, or null where the view itself was not read. The agent's copy of the
 * data drops `secrets` whole (`agentReadProjection`), so the page said the declarations could not be read on a healthy
 * deployment; the projection holds no variable name, path, root, reference or run.
 */
const agentSecretsOf = (view) => (view !== null && typeof view === "object" ? { agent: true, ...modelSecrets(view) } : null);

// ---- drawing ---------------------------------------------------------------------------------------------------------

/**
 * What a panel renderer is handed. `pages` is `PAGES` (issue #737), the table a panel links by name (`kit.mjs`
 * `pageHref`), handed down because a panel module cannot import this one, which imports it. The session is reduced to
 * its role: no panel is handed the token's name.
 */
function viewOf(name, ctx) {
  const data = ctx?.data ?? {};
  return { page: name, data, role: ctx?.session?.role ?? null, chatDeclared: ctx?.fleetChat?.declared === true, name: ctx?.session?.name ?? null, remembered: typeof ctx?.session?.remembered === "string" ? ctx.session.remembered : null, rememberable: typeof ctx?.rememberable === "string" ? ctx.rememberable : true, invited: ctx?.session?.invited === true, readOnly: Boolean(ctx?.readOnly), query: ctx?.query ?? {}, env: data.env ?? {}, now: data.now, pages: PAGES };
}

/** The viewer card's fixed visible panels. The other ids remain empty for live state swaps. */
export const RUN_VIEWER_PANELS = Object.freeze(["p-wr-crumbs", "p-wr-title", "p-wr-acts", "p-viewer", "p-wr-outcome", "p-wr-did", "p-wr-props", "p-wrl-state", "p-wrl-refused", "p-wr-hosts", "p-wrl-journey", "p-wrl-progress", "p-wrl-facts", "p-wr-review", "p-wr-work", "p-transcript", "p-chat", "p-inbox", "p-artifacts", "p-run-merge", "p-wrlc-now", "p-wrlc-use", "p-wrlc-rest", "p-wrnc-out", "p-wrnc-look", "p-wrnc-did", "p-wrnc-cost", "p-wrnc-rest", "p-wrnc-related", "p-wrnc-loaded"]);

/**
 * The run page's panels for a record a NEWER pi-dispatch wrote (issue #761), for both roles: the outcome banner and the
 * run's stable core, nothing else. Every other panel reads fields past that core (progress, chat, the sandbox, the
 * money), whose meaning that release may have changed, and the record reaches this page cut to its core, so they would
 * say what the record does not ("no session", "not armed"). The other ids stay empty for live state swaps.
 */
export const RUN_NEWER_PANELS = Object.freeze(["p-wr-crumbs", "p-wr-title", "p-viewer", "p-wrnc-out", "p-wrnc-cost"]);

/**
 * The panel an ended run's page (`runEnded`, issue #1360) leaves empty though its own renderer would draw it: What pi did holds the
 * chat's words there. Every other panel of a run that goes on draws nothing by itself once it has ended (`runStateOf`).
 */
export const RUN_ENDED_AWAY = Object.freeze(["p-chat"]);

/** A run's crumbs: Tasks, its task and this attempt once it ended on one, else System, Runs and its id. */
function runCrumbs(view) {
  return crumbsInner("run", "runs", typeof view.query?.id === "string" && view.query.id !== "" ? view.query.id : PAGES.run.title, null, runEndedCrumbs(view));
}

/**
 * A run's title line: what it is about (its task), else its id, with the run's short link beside it (issue #882), from its
 * record or, for a running job, its live facts; no link for a record a newer release wrote, whose page shows its stable core
 * alone, and none beside a task's title, whose About this attempt holds it with the id.
 */
function runTitle(view) {
  const title = runEndedTitle(view) ?? runLiveTitle(view);
  if (title !== null) return html`<h1 class="run-t">${title}</h1>`;
  const record = view.data?.run?.record ?? null;
  return html`<h1>${typeof view.query?.id === "string" && view.query.id !== "" ? view.query.id : PAGES.run.title}</h1>${fromNewerRelease(record) ? null : runPathLink(record ?? view.data?.activeRun ?? null)}`;
}

/** Each panel of screen `name` as `{ id, fragment }`, with the role split enforced before rendering. */
function panelFragments(name, ctx) {
  const view = viewOf(name, ctx);
  const newer = name === "run" && fromNewerRelease(ctx?.data?.run?.record);
  const ended = name === "run" && runEnded(view);
  const hidden = (id) => name === "run" && ((ended && RUN_ENDED_AWAY.includes(id)) || (id === "p-chat" && chatSaidByState(view)) || (view.role !== "operator" && !RUN_VIEWER_PANELS.includes(id)) || (newer && !RUN_NEWER_PANELS.includes(id)));
  const kept = (id) => (name === "host" && ctx?.data?.live === true && (id === "p-whc-week" || id === "p-whc-week-open")) || (name === "run" && ctx?.data?.artifactsKept === true && id === "p-artifacts") || (name === "resident" && ctx?.data?.residentPagesKept === true && id === "p-wrsc-kept") || (name === "resident-history" && ctx?.data?.residentLogHeld === true && ["p-wrhc-log", "p-wrhc-logs"].includes(id)) || (ctx?.data?.asksKept === true && (id === "p-wrsn-asks" || id === "p-wh-suggest")) || (name === "runs" && ctx?.data?.deliveredKept === true && ["p-wrsn-out", "p-wrsn-rest"].includes(id));
  return PAGE_PANELS[name].filter(([id]) => !kept(id)).map(([id, render]) => ({ id, fragment: hidden(id) ? html`` : render(view) }));
}

/**
 * The panels of screen `name`, `[{ id, html }]`: the inner HTML of each `<section id="<id>" data-panel>` that
 * `renderPage` draws, from the same renderers, for the live stream to swap in, and on a live screen last the shell's
 * own: the sidebar's three (`navPanels`), then the screen's headline `<span id="p-headline" data-panel>` where it
 * has one (`panelIds`' order). `ctx` is `renderPage`'s.
 */
export async function pagePanels(name, ctx) {
  if (!Object.hasOwn(PAGES, name)) throw new RangeError(`no such page: ${String(name)}`);
  const panels = panelFragments(name, ctx).map(({ id, fragment }) => ({ id, html: String(fragment ?? "") }));
  if (!PAGES[name].live) return panels;
  const headline = headlineOf(name, ctx);
  return [...panels, ...navPanels(ctx?.data, ctx?.session?.role ?? null).map((p) => ({ id: p.id, html: String(p.html) })), ...(headline === null ? [] : [{ id: HEADLINE_ID, html: String(headline) }])];
}

/** Screen `name`'s headline (`PAGE_HEADLINES`), or null for a screen with none. */
function headlineOf(name, ctx) {
  return Object.hasOwn(PAGE_HEADLINES, name) ? PAGE_HEADLINES[name](viewOf(name, ctx)) : null;
}

/** A request drawn in full leads the main column, its draft answer after it, with the same panel ids used in every state (`placeRunChat` in script.mjs moves them so on an update). What a run that asks had changed (`p-wr-outcome`) stands after its state and its request, which are empty once it ended. */
function runLayoutOf(view) {
  const [page] = PAGE_LAYOUT.run;
  if (!requestLeads(view) || (view.role === "operator" && waitsOnRecord(requestOfRun(view.data)))) return PAGE_LAYOUT.run;
  // A question of a saved conversation is the chat's (`runChat`), whose place is under the transcript: the request leads the page.
  const without = (item) => (typeof item === "string" ? item : { ...item, items: item.items.filter((id) => id !== "p-chat").map(without) });
  const items = page.items.map(without), at = items.indexOf("p-question");
  return [{ ...page, items: [...items.slice(0, at), "p-chat", ...items.slice(at)] }];
}

/** A layout's markup (`PAGE_LAYOUT`): its wrappers in order, each panel's section where the layout names it. */
/**
 * Issue #1711: one dispatcher in shadow: its numbers, its journal and its day. One in steps: its workflows, the chosen one's steps
 * beside its totals, then what it may start, what it started and what it suggests (#1268). The other kind's panels, empty here and
 * hidden, are placed last, so every panel the page sends is one of its sections.
 */
export const DISPATCHER_LAYOUTS = Object.freeze({
  shadow: PAGE_LAYOUT.dispatchers,
  workflow: Object.freeze([{ cls: "calm", items: ["p-wwl-workflows", { cls: "nt", items: [{ cls: "nt-l", items: ["p-wwl-steps"] }, { cls: "nt-l", items: ["p-wwl-totals"] }] }, "p-wwl-may", "p-wwl-rest", "p-wwl-learn", "p-wwl-journal", "p-wwl-limits"] }]),
});
/** Issue #1360: the page the browser gateway sends a person to draws the open shells alone, so they stand first and wide, not beside an empty column. */
const sandboxesWith = (...first) => { const items = first[0] === "p-wsbc-now" ? first : [...first, "p-wsbc-rest"]; return Object.freeze([{ cls: "calm", items: [...items, { cls: "rg-part", items: SANDBOX_PANELS.map(([panel]) => panel).filter((panel) => !items.includes(panel)) }] }]); };
export const SANDBOX_CHOOSE_LAYOUT = sandboxesWith("p-wsbc-now");
/** Issue #1713: one workspace that was opened stands alone with the shell that is open on it, as does a fresh one whose settings are looked at; Close and the page's own tab lead back to the lists. */
const sandboxesLayout = (q) => (q?.gatewaySelect ? SANDBOX_CHOOSE_LAYOUT : q?.id ? sandboxesWith("p-wsbc-one", "p-wsbc-open") : q?.request ? sandboxesWith("p-wsbc-one") : q?.repo || q?.fromRun ? sandboxesWith("p-wsbc-fresh") : PAGE_LAYOUT.sandboxes);
const dispatchersLayout = (view) => DISPATCHER_LAYOUTS[dispatchersPageKind(view)];
/** Issue #1359 row 6: New automation's address with a source or a learning automation named changes that one, and says so. */
const changeTitleOf = (q) => (typeof q?.source === "string" ? `Change ${q.source}` : typeof q?.dispatcher === "string" ? `Change ${q.dispatcher}` : null);


function layoutHtml(items, sections) {
  return html`${items.map((it) => (typeof it === "string" ? sections.get(it) : html`<div class="${it.cls}"${it.slotAfter ? html` data-slot-after` : null}>${layoutHtml(it.items, sections)}</div>`))}`;
}

/**
 * What each place a run is kept answered of a run page's id (issue #737), as `runPlaces` and `runAbsent` take them (the
 * rule `/api/run` keeps too): the history (this host's file and the fleet's run mirror), the queue lookup's whole answer
 * (the job, or its run's active or queued recovery, over every queue the kill switch flips), the live transcript and the
 * progress key. A load whose primary read failed (`readFailed`) and holds no record could not read one, whatever else
 * `run` says.
 */
/**
 * `fs`, with `path` read ONCE: the first `readFileSync` of it is kept, bytes or error, and every later one gets the
 * same. Everything else is `fs`'s own. For a page load whose readers each open one file (issue #988).
 */
function oneReading(fs, path) {
  let got = null;
  return {
    ...fs,
    readFileSync(file, ...rest) {
      if (file !== path) return fs.readFileSync(file, ...rest);
      if (got === null) { try { got = { text: fs.readFileSync(file, ...rest) }; } catch (error) { got = { error }; } }
      if (got.error) throw got.error;
      return got.text;
    },
  };
}

/**
 * Whether a read failed because Valkey ANSWERED it, with an error (a key of another type, a command it refuses, no
 * permission): the client's own error for a reply, or a message that starts with the reply's code. Not a Valkey that
 * did not answer, and not a deadline.
 */
const repliedWithError = (err) => err?.name === "ReplyError" || /^(?:WRONGTYPE|ERR|NOAUTH|NOPERM|LOADING|MISCONF|READONLY|BUSY|OOM)\b/.test(String(err?.message ?? ""));

/**
 * The engine's own errors: what a fault in the console's code throws (a property of null, a call of what is not a
 * function), and no client of Valkey throws for a Valkey that did not answer or answered with an error.
 */
const CONSOLE_FAULTS = new Set(["TypeError", "ReferenceError", "RangeError", "SyntaxError", "EvalError", "URIError"]);
/** When each fault's log line was last written (the load's clock), so one fault is logged once a minute, not per load. */
const FAULTS_LOGGED = new Map();
const FAULT_LOG_EVERY_MS = 60_000;

/**
 * Why a snapshot read failed, as a page's data keeps it (issue #1073): `{ kind: "late" }` for a read the page's
 * deadline cut, `{ kind: "error", code }` for a reply Valkey answered with an error (its code, the reply's first word,
 * null where it has none), `{ kind: "fault" }` for an engine error of the console's own code, or null for every other
 * failure: a Valkey that did not answer, which a page says when no mark is set. It was "late" and "error" alone, so a
 * console fault was said as a Valkey that could not be read, and an error named no code.
 */
export function snapshotFailureOf(err) {
  if (err instanceof PageDeadlinePassed) return { kind: "late" };
  if (repliedWithError(err)) return { kind: "error", code: /^([A-Z][A-Z0-9_]{0,31})(?=\s|$)/.exec(String(err?.message ?? ""))?.[1] ?? null };
  if (CONSOLE_FAULTS.has(err?.name) || CONSOLE_FAULTS.has(err?.constructor?.name)) return { kind: "fault" };
  return null;
}

/**
 * A fault's name and where it was thrown, for the console's log: the error's class and its first stack frame cut to
 * the function and the file's last part ("TypeError at readHosts (read-model.mjs:812)"). Never the message, which can
 * hold a value read from a file or a key.
 */
function faultWhere(err) {
  const name = CONSOLE_FAULTS.has(err?.name) ? err.name : "Error";
  const frame = String(err?.stack ?? "").split("\n").find((line) => /^\s+at /.test(line)) ?? "";
  const m = /^\s+at (?:(?:async )?([\w$.<>[\] ]{1,80}) \()?(?:file:\/\/)?[^()]*?([\w.-]{1,80}):(\d{1,7}):\d{1,7}\)?$/.exec(frame);
  return m ? `${name} at ${m[1] ? `${m[1].trim()} (${m[2]}:${m[3]})` : `${m[2]}:${m[3]}`}` : name;
}

function runPlacesOf(data) {
  const run = data?.readFailed === true && !data?.run?.record ? { unreadable: RUN_RECORD_UNREAD } : data?.run;
  return { run, lookup: data?.chat, transcript: data?.transcript, progress: data?.progress };
}

/**
 * `runPlaces`' answer for a run page's data: the one its load told (`data.runPlaces`, which an agent's copy keeps), or,
 * for data put together without the loader, the answer told from the data itself.
 */
export function runToldOf(data) {
  const told = data?.runPlaces;
  return told !== null && typeof told === "object" && typeof told.shown === "boolean" && Array.isArray(told.unread) ? told : runPlaces(runPlacesOf(data));
}

/**
 * The whole page for screen `name`: `{ status, html }`. `ctx = { query, session: { name, role }, data, readOnly,
 * restart, theme }`, `restart` the restart watch's notice or null (issue #845), `theme` the request's theme choice
 * (`theme.mjs` `themeOf`). Status 200, but: for a run id no place shows a run for, with every place read and saying it
 * holds none (`runAbsent`'s rule, over `runToldOf`), the run-not-found page, 404; for one no place shows a run for while a place could not be
 * read, the run page, 503, its outcome banner saying which could not be read; and 403 for the audit log asked by a viewer
 * (the route table refuses that first; this is the belt, and it draws no panel). A run page some place shows a run for
 * is 200, a queued job's included.
 */
/**
 * Whether a resident's page asks for a name the triggers file does not hold (issue #1136): only where the file was read
 * and loaded (`readResidentLocal`), so a file that could not be read is never a resident "not found".
 */
function residentAbsent(data, name) {
  const local = data?.residentLocal;
  if (local && local.block === "read") return local.known === false;
  // An agent's page reads no file: the snapshot's block, where it was read whole, says the same.
  const rs = data?.snapshot?.residents;
  return Boolean(rs) && (rs.state === "none" || rs.state === "read") && !local && !(rs.rows ?? []).some((r) => r?.name === name);
}


/** Issue #1359: New always-on automation, at the Always on list's head, for a person on a console that takes changes. */
function residentsNewButton(view) {
  return changesOffered(view) ? html`<div class="wf-head__end">${btn({ href: hrefOf("resident-new", {}), kind: ["sm", "primary"], icon: "plus", label: "New always-on automation" })}</div>` : null;
}

/**
 * Issue #1359: an automation's head on each of its tabs (the WorkAutomation card's): its name, what it does in a sentence and where
 * it has run, then On or Off and Edit. Its History tab's runs card links to its runs on the Runs page (`p-wahc-runs`).
 */
function automationHead(name, ctx) {
  const view = viewOf(name, ctx);
  const stop = name === "trigger-merging" ? mergingStop(view) : null;
  const end = stop === null ? automationHeadEnd(view) : html`${automationHeadEnd(view)}${stop}`;
  return { title: automationTitle(view), description: automationDescription(view, automationQuietNow(view)), end };
}

/**
 * Issue #1860: what New task's page was drawn for, as its live stream asks for it. A To do picks the project and its repository or folder, and it may be reported while the
 * form is open; then the steps beside the form stay those of the place the form sends.
 */
function drawnFor(query, nt) {
  if (typeof query?.todo !== "string" || query.repository !== undefined || query.folder !== undefined || !nt?.project) return query;
  return { ...query, project: nt.project.id, ...(nt.folder ? { folder: nt.folder.at } : nt.repository ? { repository: nt.repository.member } : {}) };
}

export async function renderPage(name, ctx) {
  if (!Object.hasOwn(PAGES, name)) throw new RangeError(`no such page: ${String(name)}`);
  const meta = PAGES[name];
  const role = ctx?.session?.role ?? null;
  const live = meta.live ? name : null;
  const query = pageQueryString(name, name === "task-new" ? drawnFor(ctx?.query, ctx?.data?.newTask) : ctx?.query);
  const theme = ctx?.theme ?? null;
  // Remembered browsers are people's (issue #849): an agent token has none, may remove none, and is refused the page as a viewer is refused an operator's.
  // Issue #1192: a kept file's page is a person's, as the file is (#1177).
  if (meta.auth === "operator" && role !== "operator" || ["devices", "artifact", "kept-pages", "chat"].includes(name) && role === "agent") {
    const body = shellHtml(name, ctx, meta.auth === "operator" ? forbiddenContent({ who: allAnswerers(viewOf(name, ctx)), title: meta.title }) : peopleOnlyContent());
    return { status: 403, html: page({ title: `pi-dispatch console: ${meta.title}`, name, body, theme }) };
  }
  const places = name === "run" ? runToldOf(ctx?.data) : null;
  if (places !== null && !places.shown && places.unread.length === 0) {
    return errorPage({ kind: "no-run", status: 404, session: ctx?.session ?? null, readOnly: Boolean(ctx?.readOnly), restart: ctx?.restart ?? null, data: ctx?.data ?? null, theme, runId: typeof ctx?.query?.id === "string" ? ctx.query.id : null });
  }
  if ((([...PROJECT_SETTINGS_PAGES, "project-home"].includes(name)) && ctx?.data?.projectView?.state === "missing") || (["project-home", "project-runs", "project-roadmap", "project-roadmap-item", "project-roadmap-update", "project-skills", "project-knowledge", "project-progress", "project-main", "project-views", "council"].includes(name) && projectAbsent(ctx?.data?.snapshot, ctx?.query?.id))) {
    return errorPage({ kind: "no-project", status: 404, session: ctx?.session ?? null, readOnly: Boolean(ctx?.readOnly), restart: ctx?.restart ?? null, data: ctx?.data ?? null, theme });
  }
  // Issue #1136: a name the triggers file's residents block does not hold, the file read and loaded, is the page's own 404.
  if (RESIDENT_PAGES.includes(name) && residentAbsent(ctx?.data, ctx?.query?.name)) {
    return errorPage({ kind: "no-resident", status: 404, session: ctx?.session ?? null, readOnly: Boolean(ctx?.readOnly), restart: ctx?.restart ?? null, data: ctx?.data ?? null, theme });
  }
  // Issue #1240: a council no record names, or another project's: read, and not there. One that could not be read is the page's.
  if (name === "council" && ctx?.data?.councils?.none === true) {
    return errorPage({ kind: "no-council", status: 404, session: ctx?.session ?? null, readOnly: Boolean(ctx?.readOnly), restart: ctx?.restart ?? null, data: ctx?.data ?? null, theme, target: ctx?.query?.id ?? null });
  }
  const panels = panelFragments(name, ctx);
  // The run detail's live transcript (issue #643) is a section of its own, never a panel: a panel is what the hub
  // renders and swaps, and the transcript's entries are appended by the browser from the operator's own stream.
  // Issue #710: none for a run that never had one to show: refused before it started, or no record of a run that is not
  // running (not a run id, queued, or unknown), which the outcome banner says once.
  // Issue #761: none for a record a newer pi-dispatch wrote either, whose page shows its stable core alone.
  const extra = name === "run" && !ctx?.data?.run?.invalid && !fromNewerRelease(ctx?.data?.run?.record) ? html`<div id="transcript" class="run-transcript">${runTranscriptSection(viewOf(name, ctx))}</div>` : null;
  // Issue #1712: an address that names one start's log, from before its part stood behind a line, opens that part.
  const opened = name === "resident-history" && Number.isSafeInteger(ctx?.query?.segment) ? "p-wrhc-logs" : null;
  const sections = new Map(panels.map(({ id, fragment }) => [id, html`<section id="${id}" data-panel${id === opened ? html` data-part-open` : null}>${fragment}</section>`]));
  if (name === "run") {
    const part = (id) => panels.find((panel) => panel.id === id).fragment;
    sections.set("p-wr-crumbs", html`<nav class="wf-crumbs" aria-label="Where you are"><div id="p-wr-crumbs" data-panel>${part("p-wr-crumbs")}</div></nav>`);
    sections.set("p-wr-title", html`<div id="p-wr-title" data-panel>${part("p-wr-title")}</div>`);
  }
  if (name === "run" && extra !== null) sections.set("p-transcript", html`${sections.get("p-transcript")}${extra}`);
  // Issue #1358: what pi changed in a folder, drawn once with the page: the stream swaps the panels, and never reads the folder for it.
  if (name === "task") sections.set("p-wkc-ask", html`${sections.get("p-wkc-ask")}${folderChange(viewOf(name, ctx))}`);
  // Issue #1357: the task open beside the board stands in the shell's side panel; with none open its section waits, empty
  // and hidden, in the page, so every panel the stream sends has its place.
  // One that needs a person is read in Needs you, on the page itself, and opens nothing beside it.
  const open = name === "tasks" && typeof ctx?.query?.open === "string" && needOfOpen(viewOf(name, ctx)) === null ? ctx.query.open : null;
  const aside = open === null ? null : { label: `Task ${shortRef(open)}`, section: sections.get("p-wtc-one") };
  if (aside !== null) sections.delete("p-wtc-one");
  // A task's own page has its buttons at the head's end (the WorkTaskCalm card), a panel as its other parts are: Message pi
  // stands there only while the run takes a message, and a council's Answer only while its request waits for one.
  const headEnd = Object.hasOwn(HEAD_PANELS, name) ? html`<div class="wf-head__end"><div id="${HEAD_PANELS[name].at(-1)}" data-panel>${panels.find(({ id }) => id === HEAD_PANELS[name].at(-1)).fragment}</div></div>` : null;
  // Issue #1360: a run's crumbs and title change as it ends, so they are panels too; the title holds its short link while it runs (#882).
  const headParts = name === "run" ? { crumbs: sections.get("p-wr-crumbs"), titled: sections.get("p-wr-title"), end: headEnd } : {};
  // Issue #1707: New task draws its form around its live panels, which the stream alone swaps.
  const inner = name === "task-new" ? newTaskPage(viewOf(name, ctx), sections.get("p-wntc-steps"), sections.get("p-wntc-drafts")) : Object.hasOwn(PAGE_LAYOUT, name) ? layoutHtml(name === "run" ? runLayoutOf(viewOf(name, ctx)) : name === "overview" && role === "viewer" ? HOME_LOOKS_LAYOUT : name === "config" ? settingsLayoutOf(viewOf(name, ctx)) : name === "chat" ? chatLayoutOf(viewOf(name, ctx)) : name === "zero-touch" ? zeroTouchLayout(zeroTouchStateOf(viewOf(name, ctx))) : name === "sandboxes" ? sandboxesLayout(ctx?.query) : name === "dispatchers" ? dispatchersLayout(viewOf(name, ctx)) : name === "automation" ? automationsLayout(viewOf(name, ctx)) : name === "trigger-add" ? newLayoutOf(viewOf(name, ctx)) : name === "trigger" ? automationLayout(viewOf(name, ctx)) : name === "resident-new" ? alwaysOnNewLayoutOf(viewOf(name, ctx)) : name === "starter" ? starterLayoutOf(viewOf(name, ctx)) : name === "project-council" && councilNotesLead(viewOf(name, ctx)) ? sectionLayout(COUNCIL_NOTES_FIRST_ITEMS) : name === "project-roadmap" ? roadmapLayoutOf(viewOf(name, ctx)) : PAGE_LAYOUT[name], sections) : html`${[...sections.values()]}`;
  if (name === "setup-talk" || (name === "setup" && setupIsQuiet(viewOf(name, ctx)))) {
    const by = ctx?.session?.role !== "operator" ? null : name === "setup" ? html`<a class="link" href="/setup?by=hand">Do it by hand</a>` : talkStep(viewOf(name, ctx)) === null ? null : html`<a class="link" href="/">Go on later</a>`;
    const way = sections.has("p-wfrc-way") ? html`<div id="p-wfrc-way" data-panel>${panels.find(({ id }) => id === "p-wfrc-way").fragment}</div>` : null;
    return { status: 200, html: page({ title: `pi-dispatch console: ${meta.title}`, name, body: quietHtml(name, ctx, inner, { way, out: by }), live, query, theme, times: ctx?.times ?? null, now: ctx?.data?.now ?? null }) };
  }
  const headline = headlineOf(name, ctx);
  const triggerListOptions = name === "trigger-check" ? eventCheckHead() : name === "automation-map" ? mapHead() : null;
  const configOptions = name === "host-add" ? { end: addHeadEnd(viewOf(name, ctx)) } : name === "fault" ? faultHead(viewOf(name, ctx)) : name === "parked" ? { title: NEEDS_WORDS_OF_PAGE.title } : SETTINGS_CALM.includes(name) ? { description: name === "settings-defaults" ? DEFAULTS_WORDS.sub : name === "settings-integrations" ? "Tools pi can use in its work." : null, end: name === "connections-mcp" ? mcpHeadEnd(viewOf(name, ctx)) : name === "connections-subscriptions" ? loginsHeadEnd(viewOf(name, ctx)) : null } : name === "chat" ? { title: "Ask pi", description: null } : name === "project" ? { title: "Settings" } : name === "goals" ? { end: goalsHeadEnd(viewOf(name, ctx)) } : name === "goal" ? { title: goalPageTitle(viewOf(name, ctx)), end: goalPageEnd(viewOf(name, ctx)) } : name === "projects" ? { description: PROJECTS_WORDS.sub, end: projectsHeadEnd(viewOf(name, ctx)) } : name === "project-home" ? { title: projectHomeTitle(viewOf(name, ctx)) } : name === "project-views" ? { title: projectViewsTitle(viewOf(name, ctx)), crumb: projectViewsCrumb(viewOf(name, ctx)), end: projectViewsEnd(viewOf(name, ctx)) } : name === "project-knowledge" ? { title: projectKnowledgeTitle(viewOf(name, ctx)) } : name === "project-progress" ? { title: projectProgressTitle(viewOf(name, ctx)) } : name === "project-main" ? { title: projectMainTitle(viewOf(name, ctx)), end: headEnd } : name === "project-runs" ? { title: ctx?.query?.id ?? "Project" } : name === "project-skills" ? { title: `Skills of ${ctx?.query?.id ?? "a project"}` } : name === "project-roadmap" ? { title: roadmapTitle(viewOf(name, ctx)), end: roadmapHeadEnd(viewOf(name, ctx)) } : name === "project-roadmap-item" ? { title: roadmapItemTitle(viewOf(name, ctx)), crumb: roadmapItemCrumb(viewOf(name, ctx)), end: roadmapItemHeadEnd(viewOf(name, ctx)) } : name === "project-roadmap-update" ? { title: roadmapUpdateTitle(viewOf(name, ctx)), crumb: roadmapUpdateCrumb(viewOf(name, ctx)), end: roadmapUpdateHeadEnd(viewOf(name, ctx)) } : name === "council" ? { title: councilTitle(viewOf(name, ctx)), crumb: councilCrumb(viewOf(name, ctx)), end: headEnd } : name === "projects-lists" ? { title: LISTS_WORDS.title, description: LISTS_WORDS.sub, crumb: PAGES[name].title, end: headEnd } : name === "projects-timeline" ? { title: TIMELINE_WORDS.title, crumb: PAGES[name].title, description: TIMELINE_WORDS.sub } : name === "automation" ? { title: "Automations", ...(canAct(viewOf(name, ctx)) && !changesOffered(viewOf(name, ctx)) ? { description: noChangeText(viewOf(name, ctx)) } : {}), end: automationsTitleEnd(viewOf(name, ctx)) } : null;
  // Issue #1711: a rule's board and a dispatcher are pages under Watch, each by its own name.
  const watchOptions = name === "watch" ? { title: WATCH_PAGE_WORDS.title } : name === "watch-board" ? watchBoardHead(viewOf(name, ctx)) : name === "dispatchers" ? dispatcherHead(viewOf(name, ctx)) : null;
  const titleOptions = watchOptions ?? configOptions ?? triggerListOptions ?? (name === "task" ? { title: taskTitle(viewOf(name, ctx)), crumb: shortRef(ctx?.query?.item ?? ""), end: headEnd } : name === "overview" ? isFirstRun(viewOf(name, ctx)) ? { greeting: calledTo("Welcome", ctx?.session, ctx?.data?.setupTalk?.talk?.names), description: FIRST_RUN_WORDS.sub } : { greeting: homeGreeting(ctx?.session, ctx?.data?.now, ctx?.data?.setupTalk?.talk?.names) } : name === "models" ? { description: "Which models draw the work, who uses them, and what is left of what you pay for." } : name === "models-all" ? { description: "Every pool, model, role and wait, with all its numbers." } : name === "starters" ? { description: STARTERS_WORDS.sub } : name === "starter" ? { title: starterTitle(viewOf(name, ctx)), description: starterLead(viewOf(name, ctx)) } : name === "model-pool" ? poolHead(viewOf(name, ctx)) : name === "sandboxes" ? { description: ctx?.query?.gatewaySelect ? SANDBOX_WORDS.subChoose : null, end: ctx?.query?.gatewaySelect || !ctx?.data?.sandboxes ? null : html`<div class="wf-head__end"><a class="btn btn--sm" href="/runs/sandboxes#p-wsbc-fresh">New sandbox</a></div>` } : PAGES[name].section === "settings" ? { title: "Settings", ...(name === "config" ? {} : { crumb: PAGES[name].title }), description: name === "settings-notifications" ? SETTINGS_WORDS.notifySub : name === "settings-integrations" ? "Known outside tools, added in one Confirm." : name === "settings-backup" ? "A copy of what this deployment keeps, and how to put one back." : name === "settings-credentials" ? "What a job holds while it runs, and when it stops holding it." : SETTINGS_WORDS.sub } : TRIGGER_PAGES.includes(name) ? automationHead(name, ctx) : FLEET_VIEWS.includes(name) ? { end: headEnd } : name === "host" ? { end: headEnd } : name === "host-disk" ? { title: `Disk of ${ctx?.query?.name ?? "the machine"}` } : name === "host-settings" ? {} : name === "host-retire" ? { title: `Rename or retire ${ctx?.query?.name ?? "a machine"}`, crumb: ctx?.query?.name ?? "Machine" } : name === "host-add" ? { description: "Four steps. Only the second is typed on the new machine, because pi-dispatch is not on it yet." } : name === "upgrade" ? { title: upgradeTitle(viewOf(name, ctx)), end: upgradeHeadEnd() } : name === "residents" ? { end: residentsNewButton(viewOf(name, ctx)) } : name === "trigger-add" ? { ...(changeTitleOf(ctx?.query) === null ? {} : { title: changeTitleOf(ctx.query) }), description: newTitleLine(viewOf(name, ctx)) } : name === "resident-new" ? { description: ALWAYS_ON_NEW_WORDS.sub } : name === "answer-rules" ? { description: RULES_WORDS.sub } : RESIDENT_PAGES.includes(name) ? { title: ctx?.query?.name ?? meta.title, description: residentHeadline(viewOf(name, ctx)), end: residentHeadEnd(viewOf(name, ctx), name) } : name === "artifact" ? { title: ctx?.query?.name ?? meta.title, end: artifactTitleEnd(viewOf(name, ctx)) } : {});
  const body = shellHtml(name, ctx, html`${tabRowOf(name, viewOf(name, ctx))}${role === "agent" && AGENT_PART_PAGES.has(name) ? html`<p class="note">${AGENT_PART_TEXT}</p>` : null}${ctx?.query?.becauseRun ? html`<p class="note">Settings fix started from <a href="${`/run?id=${encodeURIComponent(ctx.query.becauseRun)}`}">${ctx.query.becauseRun}</a>. Confirmed changes on this page will be linked to that refusal.</p>` : null}${inner}`, { ...titleOptions, ...headParts, ...(name === "system" ? { end: headEnd } : {}), ...(name === "kept-pages" ? { description: KEPT_WORDS.sub } : {}), ...(["tasks", "parked"].includes(name) ? { crumbs: html`` } : {}), ...(headline === null ? {} : { headline }), ...(aside === null ? {} : { aside }) });
  // A run no place shows while one could not be read is a run page that cannot say whether the run exists: 503.
  const status = PROJECT_SETTINGS_PAGES.includes(name) && ctx?.data?.projectView?.state !== "ready" || name === "project-home" && !projectHomeKnown(viewOf(name, ctx)) || places !== null && !places.shown ? 503 : name === "goal" && Array.isArray(ctx?.data?.goals?.goals) && !ctx.data.goals.goals.some((g) => g.id === ctx?.query?.id) ? 404 : 200;
  return { status, html: page({ title: `pi-dispatch console: ${[...MACHINE_PAGES, "artifact", ...RESIDENT_PAGES].includes(name) ? ctx?.query?.name ?? meta.title : meta.title}`, name, body, live, query, theme, times: ctx?.times ?? null, becauseRun: ctx?.query?.becauseRun ?? null, now: ctx?.data?.now ?? null }) };
}
