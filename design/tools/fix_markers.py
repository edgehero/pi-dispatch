"""Last build step: put every card in its area group and set its height to the measured page height.
Run after any generator, because generators write their own provisional group and height."""
import re, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from shoot import harness
from playwright.sync_api import sync_playwright

from paths import COMPONENTS as ROOT
GROUPS = {
    "Start here": ["WorkMap", "WorkShell", "WorkConfirmCalm", "WorkConfirm", "WorkLive", "WorkNeedsYou", "WorkTodo", "WorkIssues", "ConceptMap", "SampleStory"],
    "Work": ["WorkHome", "WorkSetupCalm", "WorkFirstRunCalm", "WorkRunTimelineCalm", "WorkRunTimeline", "WorkBoard", "WorkRequests", "WorkTask", "WorkChain", "WorkQuestionsCalm", "WorkQuestions", "WorkApproveChangeCalm", "WorkApproveChange", "WorkFaultCalm", "WorkFault", "WorkNewTaskCalm", "WorkNewTask", "WorkGoalTasksCalm", "WorkGoal", "WorkSpendCalm", "WorkSpendBreakdownCalm", "WorkSpendSplitCalm", "WorkEventCheckCalm", "WorkFlowsMapCalm", "WorkResidentEditCalm", "WorkCouncilCalm", "WorkHostRetireCalm", "WorkJobsCalm", "WorkLocksCalm", "WorkVenuesCalm", "WorkSandboxesCalm", "WorkConnectionsCalm", "WorkAssistantCalm", "WorkHostAddCalm", "WorkUpgradeCalm", "WorkHostSettingsCalm", "WorkResidentCalm", "WorkResidentMessagesCalm", "WorkResidentHistoryCalm", "WorkSystemCalm", "WorkSettingsCalm", "WorkFleetCalm", "WorkRunsCalm", "WorkRunLiveCalm", "WorkAutomationHistoryCalm", "WorkKnowledgeCalm", "WorkZeroTouchCalm", "WorkNetworkCalm", "WorkWatchCalm", "WorkHomeCalm", "WorkTasksCalm", "WorkTaskCalm", "WorkTodoCalm", "WorkAssistant", "WorkAssistantPage", "WorkAssistantChanges", "WorkFirstRun", "WorkSetup"],
    "Projects": ["WorkGoals", "WorkGoalPage", "WorkGoalDone", "WorkProjectsCalm", "WorkProjectCalm", "WorkRoadmapCalm", "WorkProjects", "WorkProject", "WorkProgressCalm", "WorkProgress", "WorkAfterMergeCalm", "WorkAfterMerge", "WorkRoadmapItemCalm", "WorkRoadmapItem", "WorkRoadmapRunCalm", "WorkRoadmapRun", "WorkTimelineCalm", "WorkTimeline", "WorkListsCalm", "WorkLists", "WorkViewsCalm", "WorkViews", "WorkKnowledge", "WorkSkillsCalm", "WorkSkills", "WorkCouncil", "WorkProjectSettingsCalm", "WorkProjectCouncilCalm", "WorkProjectSettings"],
    "Automations": ["WorkAutomationsCalm", "WorkAutomationCalm", "WorkAutomationEditCalm", "WorkQuietHours", "WorkAutomations", "WorkEventCheck", "WorkAutomation", "WorkMergingCalm", "WorkMerging", "WorkAutomationHistory", "WorkAutomationNewCalm", "WorkAutomationEdit", "WorkResident", "WorkResidentEdit", "WorkWatchLearn", "WorkFlowsMap"],
    "System": ["WorkSystem", "WorkRuns", "WorkRunCalm", "WorkRun", "WorkRunLive", "WorkRunActions", "WorkOutcomesCalm", "WorkOutcomes", "WorkWeek", "WorkZeroTouch", "WorkKeptPagesCalm", "WorkKeptPages", "WorkKeptPageCalm", "WorkKeptPage", "WorkSandboxes", "WorkFleet", "WorkJobs", "WorkLocks", "WorkVenues", "WorkNetwork", "WorkHostCalm", "WorkHost", "WorkDiskCalm", "WorkDisk", "WorkHostSettings", "WorkHostAdd", "WorkHostRetire", "WorkUpgrade", "WorkSpend", "WorkSpendDetail", "WorkPlanCredit", "WorkSpendViews", "WorkSpendSplit", "WorkSpendCapacityCalm", "WorkSpendCapacity", "WorkSpendBreakdown", "WorkPoolMix", "WorkPools", "WorkPool", "WorkPoolPick", "WorkModelsCalm", "WorkModels", "WorkModelsEditCalm", "WorkModelsEdit"],
    "Settings": ["WorkSettings", "WorkDefaultsCalm", "WorkSettingsEdit", "WorkConnectionsEdit", "WorkLoginsCalm", "WorkPlanUse", "WorkLogins", "WorkMcpSignInCalm", "WorkMcpSignIn", "WorkSecretsCalm", "WorkAccessCalm", "WorkViewerCalm", "WorkUpdatesCalm", "WorkSecurity", "WorkAuditLogCalm", "WorkAuditLog", "WorkCredentialsCalm", "WorkCredentials", "WorkIntegrations", "WorkSignIn"],
    "Sandbox gateway": ["SandboxWorkbench", "SandboxTerminal", "SandboxTerminalRun", "SandboxWatch", "SandboxGatewaySignIn", "SandboxGatewayStates"],
    "Components": ["Status", "Actions", "CardsAndBanners", "DataTable", "FactsAndLevels", "TimelineAndWaitlists", "Transcript", "FieldsDiffCommand", "ConfirmStates", "LiveStates"],
}
WHERE = {n: g for g, ns in GROUPS.items() for n in ns}

# Design status, drawn as a dashed ribbon above each screen card: what is in main, what an open issue plans, what is
# only proposed, and what waits for a decision. Component cards carry none: they are the kit, built in #740.
BUILT, PLANNED, PROPOSED, DECIDE = "built", "planned", "proposed", "decide"
WORD = {BUILT: ("ok", "done", "Built"), PLANNED: ("running", "clock", "Planned"), PROPOSED: ("idle", "edit", "Proposed"),
        DECIDE: ("attention", "attention", "Needs a decision")}
BUILD_1352 = {  # #1352's build issues, each with the cards it builds
    1356: ["WorkShell", "WorkConfirm", "WorkLive", "WorkNeedsYou", "WorkHome", "WorkRunTimeline", "WorkMap"],
    1357: ["WorkBoard", "WorkRequests", "WorkTask", "WorkCouncil"],
    1358: ["WorkNewTask"],
    1359: ["WorkAutomations", "WorkEventCheck", "WorkAutomation", "WorkAutomationHistory", "WorkAutomationEdit", "WorkResident", "WorkResidentEdit", "WorkWatchLearn", "WorkFlowsMap"],
    1360: ["WorkSystem", "WorkRuns", "WorkRun", "WorkRunLive", "WorkRunActions", "WorkKeptPages", "WorkKeptPage", "WorkSandboxes"],
    1361: ["WorkFleet", "WorkJobs", "WorkVenues", "WorkHost", "WorkHostSettings", "WorkHostAdd", "WorkHostRetire", "WorkUpgrade", "WorkSpend", "WorkSpendViews", "WorkModels", "WorkModelsEdit"],
    1362: ["WorkSettings", "WorkSettingsEdit", "WorkConnectionsEdit", "WorkSecurity", "WorkSignIn"],
    1363: ["WorkProjects", "WorkProject", "WorkProjectSettings", "WorkRoadmapItem", "WorkRoadmapRun", "WorkTimeline", "WorkLists"],
    1364: ["WorkAssistant", "WorkAssistantPage", "WorkAssistantChanges"],
    1365: ["WorkFirstRun", "WorkSetup"],
}
STATUS = {
    "WorkIssues": (PLANNED, "#1352. Every open issue and the card that draws it, for the one layout the owner decided on 9 Dec."),
    **{n: (PLANNED, f"#{i}. Its build issue, part of #1352: the one layout the owner decided on 9 Dec. Built from this card, light and dark.") for i, ns in BUILD_1352.items() for n in ns},
    "WorkFirstRun": (BUILT, "Built by #1365, part of #1352: Home before the first task, its three steps judged from the deployment, one or more starters turned on in one Confirm, and the Assistant to set up with."),
    "WorkSetup": (BUILT, "Built by #1365, part of #1352: Setup at /setup, a button on every step, the services with Uninstall and their file before Confirm, a model, a first automation, a viewer's link and the GitHub App."),
    "WorkSettings": (BUILT, "Built by #1362, part of #1352: one Settings page with its nine sections, General, Notifications for failures on each machine (#1326 adds when a person is needed), Integrations (#1323), Connections and Backup. What jobs hold by #1311."),
    "WorkSettingsEdit": (BUILT, "Built by #1362, part of #1352: every setting with where its value comes from and its Change, on one machine or on all of them, the whole .env file, pause windows (#1604), scoped limits and Undo."),
    "WorkConnectionsEdit": (BUILT, "Built by #1362, part of #1352: a forge connected from one form, provider keys, model servers changed in place, an MCP server of your own, packages, the global files, folders on a machine and the import. Its subscriptions by #1630."),
    "WorkSecurity": (BUILT, "Built by #1362, part of #1352: Secrets with Try on a machine, Access with what agent tokens may do, Updates with Look now, and the audit log. A token is made, renewed and ended on the host."),
    "WorkSignIn": (BUILT, "Built by #1362, part of #1352: the sign-in page and every reason it can give, one-time links, the error pages and remembered browsers."),
    "WorkIntegrations": (BUILT, "Built by #1323 with #1362: a known outside tool in one Confirm, its reading and its writing under two names."),
    "WorkMcpSignIn": (BUILT, "Built by #1264, on Settings > Connections and an automation's What its jobs get. A known tool in one Confirm is #1323's."),
    "WorkSpend": (BUILT, "Built by #1361, part of #1352: Spend at /spend, what was paid by day beside what merged, a lost spend counter put back, the metrics file and the three JSON routes (#1312)."),
    "WorkSpendDetail": (BUILT, "Built by #1361, part of #1352: the rest of Spend, five ranges and a project over the whole page."),
    "WorkSpendViews": (BUILT, "Built by #1361, part of #1352: Budget split, Capacity and Breakdown, the budget split with what the last snapshot said each project delivered (#1318)."),
    "WorkSpendSplit": (BUILT, "Built by #1361, part of #1352: the split's rows, history, priorities and envelope, and the portfolio manager set up and turned off from a form."),
    "WorkModels": (BUILT, "Built by #1361, part of #1352: Spend > Models > In full at /spend/models/all since #1683, with what each model delivered on the same work and pi's advice (#1313), every model in use and what waits on one."),
    "WorkModelsEdit": (BUILT, "Built by #1361, part of #1352: a role, a pool's weights, the model lifecycle checks and a first canary, at /spend/models/edit, filled in from pi's advice (#1313)."),
    "WorkSpendCapacity": (BUILT, "Built by #1361, part of #1352: each machine hour by hour."),
    "WorkSpendBreakdown": (BUILT, "Built by #1361, part of #1352: every table, the plans and their form, and what if for one skill."),
    "WorkLive": (BUILT, "Built by #1356, part of #1352: every page's writes and live states, in the one shell."),
    "WorkConfirm": (BUILT, "Built by #1356, part of #1352: every page's writes, in the one shell. What it says a run with No limit holds waits for #1456."),
    "WorkNeedsYou": (BUILT, "Built by #1356, part of #1352: the Needs you item, drawn in Home's Needs you, its images by #1405; the board and a task's page show its other two sizes with #1357; a To do by #1470, on an issue and a pull request; which of the three it is by #1573."),
    "WorkProjectSettings": (BUILT, "Built by #1363, part of #1352: a project's Settings, with its council (#1242, #1241), its health targets as forms (#1316), job size with its chart, what its runs load, members, limits, secrets and Delete. What its tasks were for is a list of rules (#1572). The model relay's switch by #1311. Draft a fix by #1314. Its network lists are changed on Fleet > Network (#1416)."),
    "WorkAutomations": (BUILT, "Built by #1359, part of #1352: every kind in one list, each in one sentence, what waits on each (#1462), what never takes effect (#1325), the week and the starters with Applied, Upgrade, Roll back and Undo and each starter's own page with Apply a starter and its upgrade (#1324)."),
    "WorkAutomationEdit": (BUILT, "Built by #1359, part of #1352: New automation for each kind and an automation's Edit tab, every part a line that opens in place, one preview and one Confirm, its refusals under their fields, and No limit with what still stops a run (#1456), and a watch and a learning automation as forms. Its chain's review of its own by #1310. Machine labels by #1321. May reach by #1416."),
    "WorkWatchLearn": (BUILT, "Built by #1359, part of #1352: Watch, a rule's board, and every dispatcher, one in shadow and one in steps with Pause, Resume and Cancel. Change and Add open the watch and learning forms. What a step may start, what it started and what it suggests came with #1268."),
    "WorkResident": (BUILT, "Built by #1359, part of #1352: an always-on automation's page, its Overview, Messages, Edit and History tabs, and by #1462: its To do, on a page of version 2. Its log on another machine is read there, asked of that machine's worker (#1359)."),
    "WorkResidentEdit": (BUILT, "Built by #1359, part of #1352: an always-on automation's Edit tab in eight groups with the change beside them, New always-on automation and the list with Needs a look, Resume and Restart."),
    "WorkAutomation": (BUILT, "Built by #1359, part of #1352: one automation's page, its Overview, Tasks and Merging tabs, with Copy the triggers file on a held schedule (#1359) and its chain's counts and a review on any automation by #1310. Delivered beside what it paid by #1308. What its jobs hold by #1311; what its agent guarantees waits for #1320."),
    "WorkAutomationHistory": (BUILT, "Built by #1359, part of #1352: an automation's History tab, its day and runs, what waits, how it starts, a schedule's hours and Fire now, a one-shot and a command, what its jobs get on each machine and Delete, whose preview cancels the tasks in line. Fire now on another machine's schedule is asked of that machine's worker (#1359); a deleted automation's lines are pasted back on New automation."),
    "WorkAssistant": (BUILT, "Built by #1364, part of #1352: the Assistant beside every page, opened by Ask pi, with what it read, its cost and its time under each answer, questions to try, and a council's change (#1242). The board behind it is WorkBoard's."),
    "WorkAssistantPage": (BUILT, "Built by #1364, part of #1352: the page at /chat, ⌘K over any page, the closed rail and its count, every state, switching it on, its rules for a viewer too, and how it is built."),
    "WorkAssistantChanges": (BUILT, "Built by #1364, part of #1352: each change's mark, a card with its facts for every change, how a card ends, an answer or a decision on its card, and what stays yours."),
    "WorkFlowsMap": (BUILT, "Built by #1359, part of #1352: Automations > Map, as a map and as a list, with its key, the selected rule's side card, what it finds and what it does not draw, money of the same 30 days as its runs; Spend's Flows map opens it. The machine a folder is on is not read yet."),
    "WorkEventCheck": (BUILT, "Built by #1359, part of #1352: which automation an event would start and why not the others, what its task would meet now and what never takes effect, and a whole triggers file checked as pi-dispatch triggers check checks it. Branch protection is asked when a run starts: the console asks no forge."),
    "WorkShell": (BUILT, "Built by #1356, part of #1352: the one shell every page is drawn in, its sidebar, top bar and head; its status marks and the ? of a card head by #1325; the projects, the health dot and the one search by #1449."),
    "WorkMap": (BUILT, "Built by #1356, part of #1352: every page's address, the old addresses that move to it, and Fewer words."),
    "WorkRunTimeline": (BUILT, "Built by #1356, part of #1352: the run timeline as a page of its own, from Home."),
    "WorkProjects": (BUILT, "Built by #1363, part of #1352: every project as a card, what spans them and New project. What works in each came with #1668."),
    "WorkProject": (BUILT, "Built by #1363, part of #1352: a project's Overview, live, its views as tabs, its goal and decisions, health, knowledge, council, what it delivered, its runs and its settings in short. What last week was for is one sentence (#1572). A view an agent drew came with #1329. What works, week by week, came with #1668."),
    "WorkSkills": (BUILT, "Built by #1355, part of #1352: a project's Skills page. Its line for a task names that task's page (#1357)."),
    "WorkHome": (BUILT, "Built by #1356, part of #1352: Home at /. The composer takes a sentence to New task, where pi can draft it (#1358); pi suggests has what runs keep asking (#1314) and what learning automations propose (#1268). A plan's date is not drawn yet. The merged bars by #1308. A To do by #1470, what a goal waits for and the three kinds of Needs you by #1573. What works now came with #1668."),
    "WorkBoard": (BUILT, "Built by #1357, part of #1352: Tasks as a board and a list, with one task open beside it. A change in two repositories by #1319. What a second agent found by #1310, a To do by #1470, the search by #1449."),
    "WorkNewTask": (BUILT, "Built by #1358, part of #1352: New task by hand or from pi's draft, on a forge or on a folder of the project; a goal by #1310 (WorkGoal); No limit by #1456."),
    "WorkCouncil": (BUILT, "Built by #1240, part of #1352: a project's council and its latest ones, with Decide now, and by #1241: what it settles by itself, a set of questions among it (#1566)."),
    "WorkRequests": (BUILT, "Built by #1357, part of #1352: Tasks' Needs you, at the address the Parked inbox had, and by #1240 and #1241: what a council holds, would have settled and settled. A To do by #1470, its three tabs by #1573."),
    "WorkTask": (BUILT, "Built by #1357 with #1239 and #1355, part of #1352: a task's page with its request in full, every way to answer and Withdraw, and the answer rule's page; and by #1240 and #1241: what its project's council made of the request, or settled; and by #1470: a To do, its steps, its report and the day it waits for."),
    "WorkFleet": (BUILT, "Built by #1361, part of #1352: the machines with what is wrong with each and its one action, four filters, and what waits with why. What is being changed of the fleet itself, and how a retirement ended."),
    "WorkJobs": (BUILT, "Built by #1361, part of #1352: Fleet > Jobs at /fleet/jobs, with a held job's time or check changed in place. So is what a sandbox that waits for an answer holds (#1567)."),
    "WorkVenues": (BUILT, "Built by #1361, part of #1352: Fleet > Venues at /fleet/venues, the four venues compared and one in full."),
    "WorkHost": (BUILT, "Built by #1361, part of #1352: a machine's own page, with its disk (#1422), its labels (#1321), its health probes (#1316) and what a sandbox that waits keeps (#1567). It is retired and renamed on WorkHostRetire's page."),
    "WorkHostSettings": (BUILT, "Built by #1361, part of #1352: a machine's Settings, each change a request its worker carries out, with labels and a description (#1321) and the images it may remove (#1422)."),
    "WorkHostAdd": (BUILT, "Built by #1361, part of #1352: Fleet > Add a machine: where Valkey listens, the step typed on the new machine without its password, its first beat, and what it reports beside the others."),
    "WorkHostRetire": (BUILT, "Built by #1361, part of #1352: what is still bound to a machine with what settles each, its retirement, its rename, and a machine that is gone."),
    "WorkUpgrade": (BUILT, "Built by #1361, part of #1352: Fleet > Upgrade: the order with a row a machine, stop, go on, end, what is left after it, and one machine put back."),
    "WorkDisk": (BUILT, "Built by #1361 for #1422, on a machine's page and its Settings; Fleet's cards and Home's line say a hold in a sentence."),
    "WorkLocks": (BUILT, "Built by #1394 and drawn in the one layout by #1361, part of #1352. So is a lock kept by a job that waits for an answer (#1567)."),
    "WorkZeroTouch": (BUILT, "Built by #1360, part of #1352: Zero touch in the one layout, over the facts of #777. A sentence pi drafts, the room left for it, trying it on kept runs and the verdicts worse and unknown by #1314."),
    "WorkRuns": (BUILT, "Built by #1360, part of #1352: Runs in the one layout, its filters, the last 24 hours, every attempt with its status mark, and the questions runs keep asking. Delivered by #1308, where a drafted fix stands by #1314."),
    "WorkKeptPages": (BUILT, "Built by #1360 (#1271), part of #1352: every page and file a run or an always-on automation kept, read from each machine that is up, and each machine that was not read named."),
    "WorkKeptPage": (BUILT, "Built by #1360, part of #1352: a kept page in its sealed frame, what its buttons may ask, pinning, what is kept with it and every state around it."),
    "WorkRun": (BUILT, "Built by #1360, part of #1352: an attempt that has ended, its task's work and its review, what pi did, what the agent could read, the files it kept, and what it cost, ran under and loaded folded beside it, with its raw log on the machine that captured it. The change, first pass and what followed the merge by #1308. What it was handed, and the model relay's count, by #1311."),
    "WorkRunActions": (BUILT, "Built by #1360, part of #1352: message pi and its inbox, a run's question with each question of a set, Run again, Fork, and why each is not offered, on a run's page; who sent a message and when pi read it, and what the tightest dollar limit has left now, in every paid preview (#1603)."),
    "WorkRunLive": (BUILT, "Built by #1360, part of #1352: a run at work, in line, asking, answered, recovering or refused, each with its one sentence and its one action, its live view, its merge gate, its workspace and what a viewer reads, a run whose sandbox waits for an answer (#1567), what it has spent so far, and how long each step took last time (#1603)."),
    "WorkSandboxes": (BUILT, "Built by #1360, part of #1352: kept workspaces, one opened with its facts and a port to publish, a fresh one, the shells open now, the paused sandboxes that wait for an answer (#1567) and how one opens."),
    "WorkSystem": (BUILT, "Built by #1360, part of #1352: the machinery on one page, every problem Home counts with its fix, the machines, the line with what is scheduled next, every limit with the soft hold, and Pause everything."),
    "WorkChain": (BUILT, "Built by #1568, part of #1352: where a task is, first on its page. So is a task whose automation was deleted while it waited (#1542). A follow-up beside a secret waits for #1569."),
    "WorkAuditLog": (BUILT, "Built by #1382, part of #1352: Settings > Audit log with this console's rows and what the always-on automations of every machine did, one message from sent to answered, and Export; an automation's own page shows its rows in any console."),
    "WorkLogins": (BUILT, "Built by #1605, part of #1352: several logins of one subscription provider, on Connections, a project's Settings and an automation's Edit tab."),
    "WorkPlanCredit": (BUILT, "Built by #1606, part of #1352: the API credit a plan includes, a third number on Spend."),
    "WorkFault": (BUILT, "Built by #1580, part of #1352: one request when several runs stop for the same cause, what waits, what was tried and what changed just before, with three buttons. Its settings are each machine's own."),
    "WorkGoals": (PLANNED, "#1723: when a goal is completed, and when proven. The rest is built (#1674)."),
    "WorkGoalPage": (PLANNED, "#1723: the strip on top, and Plan its tasks. The rest is built (#1674)."),
    "WorkGoalDone": (PLANNED, "#1723. A goal whose work is done: when it was completed, whether it holds, and when it is proven, with its subgoals."),
    "WorkRoadmapCalm": (PLANNED, "#1723: goals above their subgoals, both days of each, and which goal a task is for. The rest is built (#1674)."),
    "WorkHomeCalm": (PLANNED, "#1675. Home with one question: what needs me, and are we getting there? It replaces WorkHome once it is built."),
    "WorkTasksCalm": (PLANNED, "#1675. What needs you, with the first request in full, and the board under it. It replaces WorkBoard and WorkRequests once it is built."),
    "WorkTaskCalm": (PLANNED, "#1675. What it asks you, in full, and everything that happened until now. It replaces WorkTask once it is built."),
    "WorkAutomationsCalm": (PLANNED, "#1675. What needs a look, what starts pi, which pools it draws from (#1683), and the next 7 days. It replaces WorkAutomations once it is built."),
    "WorkAutomationCalm": (PLANNED, "#1675. Does it do its job, which models do it (#1683), when it may run and its limits, its steps and its latest tasks. It replaces the Overview of WorkAutomation once it is built."),
    "WorkAutomationEditCalm": (PLANNED, "#1675. Every setting an automation can have, a line each with its value, and when it may run. It replaces the Edit tab of WorkAutomationEdit once it is built."),
    "WorkQuietHours": (PLANNED, "#1693. When something may run: quiet hours for an automation, a project or everything, and a pause until a time. Settings has windows for a repository, a folder or everything today."),
    "WorkRunCalm": (PLANNED, "#1675. What came out, how it looks, what pi did and what it took. It replaces WorkRun once it is built."),
    "WorkProjectSettingsCalm": (PLANNED, "#1675. What needs a look, what pi may do here, what it may spend, and what it does not ask again. It replaces WorkProjectSettings once it is built."),
    "WorkProjectCouncilCalm": (PLANNED, "#1675. How far a project's council may go, how often it chose as you did, who is in it, and what it may decide. It takes the council's panel of WorkProjectSettings once it is built."),
    "WorkHostCalm": (PLANNED, "#1675. Can it work, and what is on it: what is wrong, its slots, its room, its disk and its week. It replaces WorkHost once it is built."),
    "WorkOutcomesCalm": (PLANNED, "#1675. What became of the work, whether it gets better, what to change and what it was for. It replaces WorkOutcomes once it is built."),
    "WorkGoalTasksCalm": (PLANNED, "#1675. A goal as several tasks: the goal, its tasks in order as a drawing, and what happens. It replaces WorkGoal once it is built."),
    "WorkResidentCalm": (PLANNED, "#1675. An always-on automation: what it asks, what it hears and sets in motion, its page and its week. It replaces WorkResident once it is built."),
    "WorkResidentMessagesCalm": (PLANNED, "#1675. An always-on automation, its tab Messages: what was said, and what it read. It replaces WorkResident once it is built."),
    "WorkResidentHistoryCalm": (PLANNED, "#1675. An always-on automation, its tab History: when it ran, and why it stopped. It replaces WorkResident once it is built."),
    "WorkQuestionsCalm": (PLANNED, "#1675. A task that asks several things at once: one question after another, and one answer that sends them all. It replaces WorkQuestions once it is built."),
    "WorkFaultCalm": (PLANNED, "#1675. One fault stops several jobs: one request by the rules, what waits, and what happens when it is over. It replaces WorkFault once it is built."),
    "WorkApproveChangeCalm": (PLANNED, "#1675. A task that asks for a change to a protected file: the lines, what they can reach, and your answer. It replaces WorkApproveChange once it is built."),
    "WorkAfterMergeCalm": (PLANNED, "#1675. A project's main: what was merged, what waits, and the one question after three rounds. It replaces WorkAfterMerge once it is built."),
    "WorkAutomationNewCalm": (PLANNED, "#1675. New automation: a sentence, what it will do, and what happens when you save it. It replaces the form for a new automation of WorkAutomationEdit once it is built."),
    "WorkSkillsCalm": (PLANNED, "#1675. A project's Skills: what pi can do there, what is broken, and one skill step by step. It replaces WorkSkills once it is built."),
    "WorkTimelineCalm": (PLANNED, "#1675. Projects, Timeline: every project in time, and what your answer moves. It replaces WorkTimeline once it is built."),
    "WorkListsCalm": (PLANNED, "#1675. Projects, Lists: one plan over several projects, each task by its title. It replaces WorkLists once it is built."),
    "WorkRoadmapItemCalm": (PLANNED, "#1675. One item of a roadmap: where it stands, what it waits for, and what it may take. It replaces WorkRoadmapItem once it is built."),
    "WorkRoadmapRunCalm": (PLANNED, "#1675. An update of a roadmap: what it asks you, what it changed, and what was checked. It replaces WorkRoadmapRun once it is built."),
    "WorkViewsCalm": (PLANNED, "#1675. A view that a project made: what it shows, the other views, and what pi proposes. It replaces WorkViews once it is built."),
    "WorkSpendCapacityCalm": (PLANNED, "#1675. Spend, Capacity: is there room, each machine in time, and who used it. It replaces WorkSpendCapacity once it is built."),
    "WorkSetupCalm": (PLANNED, "#1675. Set up: the next step, what is left, and what is ready. It replaces WorkSetup once it is built."),
    "WorkFirstRunCalm": (PLANNED, "#1675. Home before the first task: three steps, and what happens to a task. It replaces WorkFirstRun once it is built."),
    "WorkRunTimelineCalm": (PLANNED, "#1675. Home, Timeline: what ran, what runs and what is next, each by its title. It replaces WorkRunTimeline once it is built."),
    "WorkDiskCalm": (PLANNED, "#1675. A machine's disk: what can go, and what it does by itself. It replaces WorkDisk once it is built."),
    "WorkKeptPagesCalm": (PLANNED, "#1675. Runs, Kept pages: what pi made and kept, with a small picture of each. It replaces WorkKeptPages once it is built."),
    "WorkKeptPageCalm": (PLANNED, "#1675. One kept page: the page itself, whose it is, and what is kept with it. It replaces WorkKeptPage once it is built."),
    "WorkSecretsCalm": (PLANNED, "#1675. Settings, Secrets: what can't be read, who uses which, and where a value is. It replaces the section Secrets of WorkSecurity once it is built."),
    "WorkTodoCalm": (PLANNED, "#1745. A To do on its task, and what you can do when you don't agree: let pi read a site, another way, or not at all."),
    "WorkPlanUse": (PLANNED, "#1746. How full each plan is: the number its provider gave with its time, and words for ChatGPT, which gives none."),
    "WorkTodo": (PLANNED, "#1743. The steps of a To do: each says where, and holds its command with Copy or a button that opens the page."),
    "WorkViewerCalm": (PLANNED, "#1734. Home, Tasks and a task for someone who may look and not change anything, and the link they come in by."),
    "WorkAccessCalm": (PLANNED, "#1675. Settings, Access: who can get in, and what each may do. It replaces the section Access of WorkSecurity once it is built."),
    "WorkUpdatesCalm": (PLANNED, "#1675. Settings, Updates: what is newer, and the next step for each. It replaces the section Updates of WorkSecurity once it is built."),
    "WorkAuditLogCalm": (PLANNED, "#1675. Settings, Audit log: who did what, in sentences. It replaces WorkAuditLog once it is built."),
    "WorkDefaultsCalm": (PLANNED, "#1675. Settings, Defaults for every job: what a job gets, and when nothing starts. It replaces WorkSettingsEdit once it is built."),
    "WorkConfirmCalm": (PLANNED, "#1675. The preview before every change: what happens, what it may cost, and whether there is an Undo. It replaces WorkConfirm once it is built."),
    "WorkSystemCalm": (PLANNED, "#1675. System: what is wrong, the line, the limits, and the machines at a glance. It replaces WorkSystem once it is built."),
    "WorkSettingsCalm": (PLANNED, "#1675. Settings: what is connected, when it tells you, and what keeps it safe. It replaces WorkSettings once it is built."),
    "WorkFleetCalm": (PLANNED, "#1675. Fleet: each machine with its slots drawn, and what would start each job in line. It replaces WorkFleet once it is built."),
    "WorkRunsCalm": (PLANNED, "#1675. Runs: what became of them, and each run on a line. It replaces WorkRuns once it is built."),
    "WorkRunLiveCalm": (PLANNED, "#1675. A run at work: when it is done, what pi does now, and what it changed. It replaces WorkRunLive once it is built."),
    "WorkAutomationHistoryCalm": (PLANNED, "#1675. An automation's History: its runs, what waits, and what its jobs get. It replaces WorkAutomationHistory once it is built."),
    "WorkKnowledgeCalm": (PLANNED, "#1675. What a project knows: what pi proposes, what to look at again, and what helps. It replaces WorkKnowledge once it is built."),
    "WorkZeroTouchCalm": (PLANNED, "#1675. Zero touch: the question runs keep asking, and whether fixes help. It replaces WorkZeroTouch once it is built."),
    "WorkNetworkCalm": (PLANNED, "#1675. Network: what was refused, and what a job may reach. It replaces WorkNetwork once it is built."),
    "WorkWatchCalm": (PLANNED, "#1675. Watch: what came in, what was found, and who decides. It replaces WorkWatchLearn once it is built."),
    "WorkJobsCalm": (PLANNED, "#1675. Fleet, Jobs: what runs, what is held and why, and what failed. It replaces WorkJobs once it is built."),
    "WorkLocksCalm": (PLANNED, "#1675. Fleet, Locks: who holds what, and who waits for it. It replaces WorkLocks once it is built."),
    "WorkVenuesCalm": (PLANNED, "#1675. Fleet, Venues: where a job can run, and what it can do there. It replaces WorkVenues once it is built."),
    "WorkSandboxesCalm": (PLANNED, "#1675. Runs, Sandboxes: what is open, what is kept, and a fresh one. It replaces WorkSandboxes once it is built."),
    "WorkConnectionsCalm": (PLANNED, "#1675. Settings, Connections: which login has room, and what is connected. It replaces WorkConnectionsEdit once it is built."),
    "WorkAssistantCalm": (PLANNED, "#1675. Ask pi: the conversation, and what it proposes. It replaces WorkAssistantPage once it is built."),
    "WorkHostAddCalm": (PLANNED, "#1675. Add a machine: four steps, the open one with its form. It replaces WorkHostAdd once it is built."),
    "WorkUpgradeCalm": (PLANNED, "#1675. Upgrade: how far each machine is, and why it stands still. It replaces WorkUpgrade once it is built."),
    "WorkHostSettingsCalm": (PLANNED, "#1675. A machine's Settings: every setting a line with its value. It replaces WorkHostSettings once it is built."),
    "WorkSpendCalm": (PLANNED, "#1675. Spend: what was paid each day, the limits, and where it went. It replaces WorkSpend and WorkSpendDetail once it is built."),
    "WorkSpendBreakdownCalm": (PLANNED, "#1675. Spend, Breakdown: what it went to, paid and on plans apart. It replaces WorkSpendBreakdown once it is built."),
    "WorkSpendSplitCalm": (PLANNED, "#1675. Spend, Budget split: who gets what, and who wrote the plan. It replaces WorkSpendSplit once it is built."),
    "WorkEventCheckCalm": (PLANNED, "#1675. Automations, Check an event: what starts, and what would stop it. It replaces WorkEventCheck once it is built."),
    "WorkFlowsMapCalm": (PLANNED, "#1675. Automations, Map: what starts what, and what is not there. It replaces WorkFlowsMap once it is built."),
    "WorkResidentEditCalm": (PLANNED, "#1675. An always-on automation's Edit: every setting a line with its value. It replaces WorkResidentEdit once it is built."),
    "WorkCouncilCalm": (PLANNED, "#1675. A council's run: what came of it, what each one said, and why it came to you. It replaces WorkCouncil once it is built."),
    "WorkHostRetireCalm": (PLANNED, "#1675. Rename or retire a machine: what holds it, and what happens. It replaces WorkHostRetire once it is built."),
    "WorkLoginsCalm": (PLANNED, "#1675. Connections, Subscriptions: which login has room, and which work is on it. It replaces WorkLogins once it is built."),
    "WorkMcpSignInCalm": (PLANNED, "#1675. Connections, MCP servers: which need a sign-in, and which jobs get them. It replaces WorkMcpSignIn once it is built."),
    "WorkProgressCalm": (PLANNED, "#1675. A project's Progress: what works week by week, what happened, and what it took. It replaces WorkProgress once it is built."),
    "WorkModelsEditCalm": (PLANNED, "#1675. Models, Change: what is ready to change, the roles and the pools. It replaces WorkModelsEdit once it is built."),
    "WorkCredentialsCalm": (PLANNED, "#1675. Settings, What jobs hold: what a job could give away, and what ends with it. It replaces WorkCredentials once it is built."),
    "WorkMergingCalm": (PLANNED, "#1675. An automation's Merging: what pi may merge, and whether it chose as you did. It replaces WorkMerging once it is built."),
    "WorkNewTaskCalm": (PLANNED, "#1675. Your words, pi's draft in fields, and what happens, on one screen. It replaces WorkNewTask once it is built."),
    "WorkPools": (PLANNED, "#1746: How full each plan is. The rest is built (#1683): Models at /spend/models, every pool a line, with who draws now and which automations use it."),
    "WorkPool": (BUILT, "Built by #1683, in the one layout of #1352: one shared pool at /spend/models/pool: its mix, the automations that draw from it, and what each model does for each of them."),
    "WorkPoolPick": (BUILT, "Built by #1683, in the one layout of #1352: a shared pool on an automation, on its Edit tab: choosing one, several in one automation, and where it is only named."),
    "WorkPoolMix": (BUILT, "Built by #1683, part of #1675: the mix of a model pool, drawn: the share you gave each model, who draws now, and how much runs on plans and on OpenRouter."),
    "WorkModelsCalm": (PROPOSED, "#1675. A panel for each pool, from before a pool had a name. WorkPools (#1683) is what Models became; what is only here stays a proposal."),
    "WorkProjectsCalm": (PLANNED, "#1675. One line for each project, what comes up and what was merged. It replaces WorkProjects once it is built."),
    "WorkProjectCalm": (PLANNED, "#1675. A project's Overview in six panels. It replaces WorkProject once it is built."),
    "WorkProgress": (BUILT, "Built by #1668, part of #1352: a project's Progress tab, with its parts in short on the project's Overview, on Projects and on Home. Let pi propose parts is a small paid run whose answer fills a form (#1668)."),
    "WorkAfterMerge": (BUILT, "Built by #1581, part of #1352: whether main still works after a merge, what waits while it does not, and who fixes it, on GitHub and Forgejo."),
    "WorkApproveChange": (BUILT, "Built by #1571, part of #1352: a change to a protected file, approved under its lines and applied by a worker. It works on GitHub, and is off until an automation names the gate and the merge App has Workflows; other forges keep today's way."),
    "WorkQuestions": (BUILT, "Built by #1566, #1567 and #1568, part of #1352: the set of questions, the paused sandbox, what is settled, what a person keeps for the whole project, Done means and how a task ends, on a task's page."),
    "WorkNetwork": (BUILT, "Built by #1416, part of #1352: Fleet's Network view, what the egress proxies refused and the lists for everyone, a project and an automation; an automation's list on its Edit tab, a project's on its page, a run's refused hosts on its own, and a request that asks to reach a host."),
    "WorkMerging": (BUILT, "Built by #1315, part of #1352: merge grants by risk class, each class with its own record against the bar, and the deployment's floor."),
    "WorkKnowledge": (BUILT, "Built by #1317, part of #1352: a project's Knowledge tab, with the notes pi proposes, the answers kept for the whole project and one form for all of them."),
    "WorkViews": (BUILT, "Built by #1328, part of #1352: a project's views on a page of their own, New view and Change, the proposed ones and the repository's. A view an agent drew came with #1329."),
    "WorkCredentials": (BUILT, "Built by #1311, in the one layout of #1352: Settings > What jobs hold. What an agent guarantees joins with #1320."),
    "WorkOutcomes": (BUILT, "Built by #1308, part of #1352: what the runs of 7, 30 or 90 days delivered, split six ways, the runs behind each number and what the numbers miss. The week (#1572) and What it learned (#1327) stand under them, drawn in every state by WorkWeek. GitLab and Azure DevOps are not followed yet."),
    "WorkWeek": (BUILT, "Built by #1572 and #1327: the week's result, and what the runs taught, two panels of Runs > Outcomes. A worker counts each week once and keeps it for a year. GitLab and Azure DevOps read no labels, so a rule on a label sorts nothing there."),
    "WorkRoadmapItem": (BUILT, "Built by #1363, part of #1352: one roadmap item's page, its lane and why with Pin and Move, its parent and parts, what it waits on and holds up, what it may cost and cost so far, its history, and the work on no lane with Add by reference and Make a new item."),
    "WorkRoadmapRun": (BUILT, "Built by #1363, part of #1352: the newest update of a project's roadmap, what it read, each change with its reason and result, the checks in the judge's order and every state the roadmap can be in. An older update's snapshot and plan are not kept."),
    "WorkTimeline": (BUILT, "Built by #1363, part of #1352: Projects > Timeline, every project on one timeline with each central list's band and Done, what needs you with what each holds up and Decide, what is blocked and for how long, the project filter and Only what is blocked or parked, and each goal's day, path and slack. Its forecasts are the flow's own, and none is made from outcomes."),
    "WorkLists": (BUILT, "Built by #1363, part of #1352: Projects > Lists, every list across projects, the chosen list's four lanes with Move and drag, what changed and who may move its items, with Add, Change and Delete a list."),
    "WorkGoal": (BUILT, "Built by #1310, part of #1352: a goal as several tasks in New task, its plan's page with Close plan, the plan on the Roadmap, and drive waiting for what a task needs. Home's date of a plan waits for a later part."),
    "SandboxWorkbench": (BUILT, "Built by #754, #792 and #793. Maintained-library tabs, splits and read-only watches."),
    "SandboxTerminal": (BUILT, "Built by #754, on its own gateway hostname. Attaches to an existing shell only."),
    "SandboxTerminalRun": (BUILT, "Built by #793 and #792, per-pane run context and consent in the workbench."),
    "SandboxWatch": (BUILT, "Built by #792, one driver and at most three consented read-only watchers."),
    "SandboxGatewaySignIn": (BUILT, "Built by #754. Same-session fresh operator sign-in, one attachment, 60 seconds."),
    "SandboxGatewayStates": (BUILT, "Built by #754. Refusals, session and connection loss, and native fallback."),
}
RIBBON_RE = re.compile(r'<div class="ds-status[^"]*" role="note"[^>]*>.*?</div>\n', re.S)
# The ribbon is a note on the card, not console styling, so its rules live here and are added to each card that
# carries one, never in components/bundle.css (which the console pastes as its own stylesheet).
RIBBON_CSS = """<style data-ds-status>
.ds-status { display: flex; align-items: center; gap: 6px 12px; flex-wrap: wrap; margin: var(--space-4) var(--space-6) 0; padding: 8px 14px; border-radius: var(--radius-md); border: 1.5px dashed var(--tone); background: var(--tone-tint); font-size: 13px; line-height: 18px; color: var(--ink); }
.ds-status__k { font-size: 11px; font-weight: 750; letter-spacing: .06em; text-transform: uppercase; color: var(--ink-muted); }
.ds-status__w { display: inline-flex; align-items: center; gap: 6px; font-weight: 750; color: var(--tone-ink); }
.ds-status__n { color: var(--ink-muted); min-width: 0; }
@media (max-width: 760px) { .ds-status { margin: 12px var(--space-4) 0; } }
</style>
"""
RIBBON_CSS_RE = re.compile(r"<style data-ds-status>.*?</style>\n", re.S)

def ribbon(name):
    st, note = STATUS[name]
    tone, glyph, word = WORD[st]
    return (f'<div class="ds-status tone-{tone}" role="note" aria-label="Design status: {word}">'
            f'<span class="ds-status__k">Design status</span>'
            f'<span class="ds-status__w"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-{glyph}"/></svg>{word}</span>'
            f'<span class="ds-status__n">{note}</span></div>\n')

def put_ribbon(name, text):
    text = RIBBON_CSS_RE.sub("", RIBBON_RE.sub("", text))
    if name not in STATUS:
        return text
    # A status is a claim about this repository. Failing here beats a card that quietly stops making it.
    if '<a class="skip"' not in text:
        raise SystemExit(f"{name}: has a status but no skip link for its ribbon to sit before")
    text = text.replace("</head>", RIBBON_CSS + "</head>", 1)
    return text.replace('<a class="skip"', ribbon(name) + '<a class="skip"', 1)
found = sorted(d.name for d in ROOT.iterdir() if d.is_dir() and d.name != "Cover")
missing = [n for n in found if n not in WHERE]
assert not missing, f"cards without a group: {missing}"
unlabelled = [n for n in found if n not in STATUS and WHERE[n] not in ("Components", "Start here")]
assert not unlabelled, f"screen cards without a design status: {unlabelled}"

with sync_playwright() as p:
    b = p.chromium.launch()
    for name in found:
        src = ROOT / name / "preview.html"; t = put_ribbon(name, src.read_text()); src.write_text(t)
        m = re.match(r'<!-- @dsCard (.*?) -->', t); a = m.group(1)
        W = int(re.search(r'width=(\d+)', a).group(1))
        pg = b.new_page(viewport={"width": W, "height": 300})
        pg.goto(harness(src, 'dark').as_uri()); pg.wait_for_timeout(60)
        h = pg.evaluate("Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)")
        pg.close()
        H = int((h + 9) // 10 * 10)
        a2 = re.sub(r'group="[^"]*"', f'group="{WHERE[name]}"', a)
        a2 = re.sub(r'height=\d+', f'height={H}', a2)
        src.write_text(t.replace(m.group(0), f"<!-- @dsCard {a2} -->", 1))
        print(f"{WHERE[name]:<18} {name:<22} {W}x{H}")
    b.close()

# The README's table of groups is derived, never written by hand (AGENTS.md: a table that restates a derivable source
# is derived or pinned): one row per group, its question, its built screens and its others with their issue, from
# GROUPS, STATUS and each card's <title>. It sits between two markers in design/system/README.md.
SECTIONS = {
    "Start here": "How does it fit together, and what is every page built from?",
    "Work": "What needs me, and how do I add work?",
    "Projects": "What does each project work toward, and how does it run?",
    "Automations": "What starts work on its own?",
    "System": "What ran, where, and what did it cost?",
    "Settings": "How is the console set up, and who may do what?",
    "Sandbox gateway": "The separate gateway for a terminal on a kept workspace (#754)",
    "Components": "The parts in bundle.css every page is built from",
}
TABLE_START, TABLE_END = "<!-- groups:start (written by design/tools/fix_markers.py) -->", "<!-- groups:end -->"

def card_title(name):
    m = re.search(r"<title>(.*?)</title>", (ROOT / name / "preview.html").read_text(), re.S)
    return (m.group(1).strip() if m else name).replace("|", "/").replace("&#x27;", "\u2019").replace("&#39;", "\u2019").replace("&amp;", "&")

def groups_table():
    assert set(SECTIONS) == set(GROUPS), f"SECTIONS and GROUPS differ: {set(SECTIONS) ^ set(GROUPS)}"
    rows = ["| Group | Answers | Built | Planned, proposed or waiting on a decision |", "|---|---|---|---|"]
    for g, names in GROUPS.items():
        built, other = [], []
        for n in names:
            st, note = STATUS.get(n, (BUILT, ""))
            if st == BUILT:
                built.append(card_title(n))
            else:
                issue = re.search(r"#\d+", note)
                other.append(f"{card_title(n)} ({issue.group(0) if issue else WORD[st][2].lower()})")
        rows.append(f"| {g} | {SECTIONS[g]} | {'; '.join(built) or 'none yet'} | {'; '.join(other) or 'none'} |")
    return "\n".join(rows)

readme = ROOT.parent / "README.md"
text = readme.read_text()
if TABLE_START not in text:
    m = re.search(r"\| Group \| Screens \|\n(?:\|.*\|\n)+", text)
    assert m, "design/system/README.md has neither the groups markers nor the old table"
    text = text[:m.start()] + f"{TABLE_START}\n{TABLE_END}\n" + text[m.end():]
a, b = text.index(TABLE_START) + len(TABLE_START), text.index(TABLE_END)
readme.write_text(text[:a] + "\n" + groups_table() + "\n" + text[b:])
# the twelve routes, from routes.py, which check.py walks
import routes
text = readme.read_text()
a, b = text.index("<!-- routes:start") , text.index("<!-- routes:end -->")
readme.write_text(text[:a] + "<!-- routes:start (written by design/tools/fix_markers.py, from routes.py) -->\n" + routes.table() + "\n" + text[b:])
print("design/system/README.md: the groups table and the routes are written")
