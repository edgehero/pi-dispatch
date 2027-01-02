"""Last build step: put every card in its area group and set its height to the measured page height.
Run after any generator, because generators write their own provisional group and height."""
import re, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from shoot import harness
from playwright.sync_api import sync_playwright

from paths import COMPONENTS as ROOT
GROUPS = {
    "Start here": ["WorkMap", "WorkShell", "WorkConfirmCalm", "WorkLive", "WorkNeedsYou", "WorkTodo", "WorkIssues", "ConceptMap", "SampleStory"],
    "Work": ["WorkHomeCalm", "WorkTasksCalm", "WorkTaskCalm", "WorkAnswersCalm", "WorkAnswerReadyCalm", "WorkAnswerRulesCalm", "WorkTodoCalm", "WorkGiveCalm", "WorkSetupCalm", "WorkFirstRunCalm", "WorkRunTimelineCalm", "WorkChain", "WorkQuestionsCalm", "WorkApproveChangeCalm", "WorkFaultCalm", "WorkNewTaskCalm", "WorkGoalTasksCalm", "WorkSpendCalm", "WorkSpendBreakdownCalm", "WorkSpendSplitCalm", "WorkEventCheckCalm", "WorkFlowsMapCalm", "WorkResidentEditCalm", "WorkCouncilCalm", "WorkHostRetireCalm", "WorkJobsCalm", "WorkLocksCalm", "WorkVenuesCalm", "WorkSandboxesCalm", "WorkConnectionsCalm", "WorkAssistantCalm", "WorkHostAddCalm", "WorkUpgradeCalm", "WorkHostSettingsCalm", "WorkResidentCalm", "WorkResidentMessagesCalm", "WorkResidentHistoryCalm", "WorkSystemCalm", "WorkSettingsCalm", "WorkFleetCalm", "WorkRunsCalm", "WorkRunLiveCalm", "WorkAutomationHistoryCalm", "WorkKnowledgeCalm", "WorkZeroTouchCalm", "WorkNetworkCalm", "WorkWatchCalm", "WorkAssistant", "WorkAssistantChanges"],
    "Projects": ["WorkGoals", "WorkGoalPage", "WorkGoalDone", "WorkProjectsCalm", "WorkProjectCalm", "WorkRoadmapCalm", "WorkProgressCalm", "WorkAfterMergeCalm", "WorkRoadmapItemCalm", "WorkRoadmapRunCalm", "WorkTimelineCalm", "WorkListsCalm", "WorkViewsCalm", "WorkSkillsCalm", "WorkProjectSettingsCalm", "WorkProjectCouncilCalm", "WorkProjectRunsCalm", "WorkProjectTimelineCalm"],
    "Automations": ["WorkAutomationsCalm", "WorkAutomationCalm", "WorkAutomationEditCalm", "WorkQuietHours", "WorkMergingCalm", "WorkAutomationNewCalm", "WorkStartersCalm", "WorkStarterCalm", "WorkAlwaysOnCalm", "WorkAlwaysOnNewCalm"],
    "System": ["WorkRunCalm", "WorkOutcomesCalm", "WorkKeptPagesCalm", "WorkKeptPageCalm", "WorkHostCalm", "WorkDiskCalm", "WorkPlanCredit", "WorkSpendCapacityCalm", "WorkPoolMix", "WorkPools", "WorkPool", "WorkPoolPick", "WorkModelsCalm", "WorkModels", "WorkModelsEditCalm"],
    "Settings": ["WorkDefaultsCalm", "WorkLoginsCalm", "WorkOnlyLogin", "WorkPlanUse", "WorkModelAgent", "WorkAgentTask", "WorkSignInAgain", "WorkMcpSignInCalm", "WorkSecretsCalm", "WorkAccessCalm", "WorkViewerCalm", "WorkUpdatesCalm", "WorkAuditLogCalm", "WorkCredentialsCalm", "WorkNotificationsCalm", "WorkBackupCalm", "WorkIntegrationsCalm", "WorkSignIn"],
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
    1356: ["WorkShell", "WorkLive", "WorkNeedsYou", "WorkMap"],
    1359: [],
    1360: ["WorkSandboxes"],
    1361: ["WorkModels"],
    1362: ["WorkSignIn"],
    1364: ["WorkAssistant", "WorkAssistantChanges"],
}
STATUS = {
    "WorkIssues": (PLANNED, "#1352. Every open issue and the card that draws it, for the one layout the owner decided on 9 Dec."),
    **{n: (PLANNED, f"#{i}. Its build issue, part of #1352: the one layout the owner decided on 9 Dec. Built from this card, light and dark.") for i, ns in BUILD_1352.items() for n in ns},
    "WorkSignIn": (BUILT, "Built by #1362, part of #1352: the sign-in page and every reason it can give, one-time links, the error pages and remembered browsers."),
    "WorkModels": (BUILT, "Built by #1361, part of #1352: Spend > Models > In full at /spend/models/all since #1683, with what each model delivered on the same work and pi's advice (#1313), every model in use and what waits on one."),
    "WorkLive": (BUILT, "Built by #1356, part of #1352: every page's writes and live states, in the one shell."),
    "WorkNeedsYou": (BUILT, "Built by #1356, part of #1352: the Needs you item, drawn in Home's Needs you, its images by #1405; the board and a task's page show its other two sizes with #1357; a To do by #1470, on an issue and a pull request; which of the three it is by #1573."),
    "WorkAssistant": (BUILT, "Built by #1364, part of #1352: the Assistant beside every page, opened by Ask pi, with what it read, its cost and its time under each answer, questions to try, and a council's change (#1242). The board behind it is the one of before #1706."),
    "WorkAssistantChanges": (BUILT, "Built by #1364, part of #1352: each change's mark, a card with its facts for every change, how a card ends, an answer or a decision on its card, and what stays yours."),
    "WorkShell": (BUILT, "Built by #1356, part of #1352: the one shell every page is drawn in, its sidebar, top bar and head; its status marks and the ? of a card head by #1325; the projects, the health dot and the one search by #1449."),
    "WorkMap": (BUILT, "Built by #1356, part of #1352: every page's address, the old addresses that move to it, and Fewer words."),
    "WorkChain": (BUILT, "Built by #1568, part of #1352: where a task is, first on its page. So is a task whose automation was deleted while it waited (#1542). A follow-up beside a secret waits for #1569."),
    "WorkPlanCredit": (BUILT, "Built by #1606 and #1751: the API credit a plan includes, a third number on Spend. It goes before the next login, and is for every automation from the start."),
    "WorkGoals": (BUILT, "Built by #1674, and by #1723: when a goal is completed, and when it is proven."),
    "WorkGoalPage": (BUILT, "Built by #1674, #1723, #1724, #1792: one goal, its day, what it still needs, and its request."),
    "WorkGoalDone": (BUILT, "Built by #1723. A goal whose work is done: when it was completed, whether it holds, and when it is proven, with its subgoals."),
    "WorkRoadmapCalm": (BUILT, "Built by #1674, and by #1723: goals above their subgoals, both days of each, and which goal a task is for."),
    "WorkHomeCalm": (BUILT, "Built by #1706, #1723, #1724 and #1884: what needs you, your goals, what pi works on, and Today, which opens on the time since you were last here. Its reviews are a line of their own, and a number says how many runs had no room."),
    "WorkTasksCalm": (BUILT, "Built by #1706, part of #1675, with the steps of a To do by #1743 and I don't agree by #1745: what needs you, with the first request in full, and the board under it, on /tasks and /parked. Done under the steps of a To do, and an answer to one of an always-on automation, by #1872. Files with an answer, and I have it for a task that waits for something from outside, come with #1895."),
    "WorkTaskCalm": (BUILT, "Built by #1706, part of #1675, with what follows Send by #1724, what it waits for by #1734 and #1792, a To do by #1743 and #1745, and the time it takes and how it ended by #1699: one task on its own page, at /tasks/<item>. Done under the steps of a To do, and what comes after it, by #1872."),
    "WorkAutomationsCalm": (BUILT, "Built by #1710, part of #1675: what needs a look first, then every kind in one list with what each draws from and its last 7 runs, the pools, the week with its quiet hours, and the starters (#1324)."),
    "WorkAutomationCalm": (BUILT, "Built by #1710, #1724 and #1792: its first days, what it did in 30 days, the runs before and since a change, its models, its week and limits, its steps and its tasks."),
    "WorkAutomationEditCalm": (BUILT, "Built by #1710, part of #1675: a line for every setting it can have, with its value and where that comes from, and one bar that says what changed. Pause until and quiet hours of its own come with #1693."),
    "WorkQuietHours": (PLANNED, "#1693. When something may run: quiet hours for an automation, a project or everything, and a pause until a time. Settings has windows for a repository, a folder or everything today."),
    "WorkRunCalm": (BUILT, "Built by #1713, part of #1675. A run: what came out, how it looks, what pi did, what the review found and what it took. That it was cut short, and what was paid before and after, came with #1734."),
    "WorkProjectSettingsCalm": (BUILT, "Built by #1709, part of #1675: a project's Settings, a page for each section, and what its runs load on its tab Runs. The switch Any site, by #1876."),
    "WorkProjectCouncilCalm": (BUILT, "Built by #1709, part of #1675: how far a project's council may go, its record, its members, what it may decide, your notes and its limits (#1240, #1241, #1242). Next: one page with the answer rules (#1909)."),
    "WorkHostCalm": (BUILT, "Built by #1715, #1734 and #1792. While it does not answer the page has one command, and a button for each task that waits for it."),
    "WorkOutcomesCalm": (BUILT, "Built by #1713, part of #1675. Outcomes: what became of the work, whether it gets better, what to change and what it was for."),
    "WorkGoalTasksCalm": (BUILT, "Built by #1707, part of #1675, at `/tasks/new?goal=1`: a goal as several tasks. Start it came with #1724, their pictures with #1697, and a task that looks like one you have with #1698."),
    "WorkResidentCalm": (BUILT, "Built by #1712, part of #1675. Its To do's steps by #1743 and #1745, and its pictures, a table and a photo by #1704 and #1653. Done under those steps by #1872. Next: files (#1895)."),
    "WorkResidentMessagesCalm": (BUILT, "Built by #1712, part of #1675. An always-on automation, its tab Messages: what was said, what did not arrive, and what it read. Files with a message come with #1895."),
    "WorkResidentHistoryCalm": (BUILT, "Built by #1712, part of #1675. An always-on automation, its tab History: when it ran, why it stopped, and its log."),
    "WorkQuestionsCalm": (BUILT, "Built by #1719, part of #1675: a task that asks several things at once: one question after another behind its steps, one answer that sends them all, where pi keeps its place, and how a task ends. It took the place of the card of #1566, #1567 and #1568. Files with an answer come with #1895."),
    "WorkFaultCalm": (BUILT, "Built by #1719, part of #1675: one fault behind several stopped jobs at /parked/fault: one request with a line for each machine, what waits, what happens when a job gets through, and its three numbers. It took the place of the card of #1580."),
    "WorkApproveChangeCalm": (BUILT, "Built by #1719, part of #1675: a change to a protected file on its task: its lines open in the request, what they can reach beside the answer, and what follows. It took the place of the card of #1571. It works on GitHub, and is off until an automation names the gate and the merge App has Workflows; other forges keep today's way."),
    "WorkAfterMergeCalm": (BUILT, "Built by #1719, part of #1675: main of a project at /projects/<id>/main: the one question after three rounds, what was merged as a line in time, how pi checks main and its three switches, on GitHub and Forgejo. It took the place of the card of #1581."),
    "WorkAutomationNewCalm": (BUILT, "Built by #1710, part of #1675: a sentence, what it will do in four steps, its settings, and what happens when you save it; a schedule, watching, learning and pasted lines each open their own."),
    "WorkSkillsCalm": (BUILT, "Built by #1708, part of #1675: a project's Skills, with what is broken, what each skill does in words, and one skill step by step."),
    "WorkTimelineCalm": (BUILT, "Built by #1720, part of #1675, and by #1723 (completed and proven goals, and which goal a task is for): Projects > Timeline at /projects/timeline, every project's tasks by title over the weeks with what each waits for in words, what your answer moves and whether the goals make it. It took the place of the card of #1363."),
    "WorkListsCalm": (BUILT, "Built by #1720, part of #1675: Projects > Lists at /projects/lists, one plan over several projects in four lanes by title, what changed with Undo, and who may move its tasks. It took the place of the card of #1363."),
    "WorkRoadmapItemCalm": (BUILT, "Built by #1720, part of #1675: one item of a roadmap at /projects/<id>/roadmap/<item>, the lanes drawn with this one dark, what it waits for, what it may take and what happened. It took the place of the card of #1363."),
    "WorkRoadmapRunCalm": (BUILT, "Built by #1720, part of #1675: the newest update of a roadmap at /projects/<id>/roadmap/update, what it asks you first, what it changed and what was checked. It took the place of the card of #1363."),
    "WorkViewsCalm": (BUILT, "Built by #1720, part of #1675: one view of a project at /projects/<id>/views, the views beside it as small drawings, and what pi proposes. It took the place of the card of #1328 and #1329."),
    "WorkSpendCapacityCalm": (BUILT, "Built by #1716, part of #1675. Spend, Capacity: is there room, each machine in time, and who used it."),
    "WorkSetupCalm": (BUILT, "Built by #1762, part of #1675: Set up at /setup, one question: which subscription may pi use? The machine gets ready by itself meanwhile."),
    "WorkFirstRunCalm": (BUILT, "Built by #1762, part of #1675: the talk at /setup/talk: your name, what pi may do, where the work lives, one look before anything is made, and a first task."),
    "WorkRunTimelineCalm": (BUILT, "Built by #1721, part of #1675: Home > Timeline at /timeline: what ran, what runs and what is next, each by its title, in hours or 7 days, with the bar you picked and why the next ones wait. It took the place of the card of #1356. Reviews have a line and a colour of their own (#1884)."),
    "WorkDiskCalm": (BUILT, "Built by #1715, part of #1675. A machine's disk: what can go, and what it does by itself. A page of its own."),
    "WorkKeptPagesCalm": (BUILT, "Built by #1713, part of #1675. Runs, Kept pages: each file with a small picture of itself, who made it and until when."),
    "WorkKeptPageCalm": (BUILT, "Built by #1713, part of #1675. One kept page: the page itself, whose it is, and what is kept with it."),
    "WorkSecretsCalm": (BUILT, "Built by #1722, part of #1675. Settings, Secrets: what can't be read, who uses which, and where a value is."),
    "WorkTodoCalm": (BUILT, "Built by #1745, part of #1675. A To do on its task, and what you can do when you don't agree: let pi read a site, another way, or not at all. Done under its steps, and a button on the line of a closed site, by #1872. I sent it, for a mail to somebody else, and files with Done come with #1895."),
    "WorkGiveCalm": (PLANNED, "#1895, part of #1675. Built so far: the box on a task's page, and the list of what it was given. Give pi whatever you have: one box for words, pictures and any file, the same in every place, one kind of wait for what is still to come, and one list of what a task was given."),
    "WorkAnswersCalm": (PLANNED, "#1909, part of #1675. Who looks first when pi asks: only you, one model, or a council from a pool on your plans, how far it may go, and what it looks at in the project. It takes the place of Answer rules and of a project's council."),
    "WorkAnswerReadyCalm": (PLANNED, "#1909, part of #1675. A question that comes with its answer: what they say, where in the project they found it, and what nobody found. It takes the place of a council's page."),
    "WorkOnlyLogin": (BUILT, "Built by #1778. Which logins may pay for some work and that no other does: only this login, groups of logins, and what is said where they leave nothing."),
    "WorkSignInAgain": (BUILT, "Built by #1756, part of #1675. When each sign-in ends, and signing in again before it does, with a button and without a terminal."),
    "WorkPlanUse": (BUILT, "Built by #1746 and #1751: how full each plan is, by the number its provider gave with its time, words for ChatGPT, which gives none, and what pays for the next job when one limit is full."),
    "WorkAgentTask": (PLANNED, "#1778: waiting for an agent's own limit, two agents on one task and what each used of its plan, once real jobs run with one. The rest is built (#1778, #1320): who worked on a run and a task, Let pi go on, and a tool that was refused."),
    "WorkStartersCalm": (BUILT, "Built by #1792. Starters: nine to add with what a day costs, and which of yours has a newer one."),
    "WorkStarterCalm": (BUILT, "Built by #1792. One starter: its parts as ticks with the most each may cost, what it needs, its upgrade and the way back."),
    "WorkBackupCalm": (BUILT, "Built by #1792. Backup: which days you can go back to, drawn for each machine."),
    "WorkIntegrationsCalm": (BUILT, "Built by #1792. Integrations: the tools pi can use, and adding one in two steps. It took the place of WorkIntegrations."),
    "WorkNotificationsCalm": (BUILT, "Built by #1792. Notifications: whether a message reaches you, and the last ones."),
    "WorkAlwaysOnCalm": (BUILT, "Built by #1792. Always on: which run, what each spends today, and what needs you."),
    "WorkAlwaysOnNewCalm": (BUILT, "Built by #1792. New always-on automation: one that is ready, or your own from a sentence."),
    "WorkAnswerRulesCalm": (BUILT, "Built by #1792. Answer rules: what pi may write for you, and how often it was right. Next: one page with the council (#1909)."),
    "WorkProjectRunsCalm": (BUILT, "Built by #1792. A project's Runs: what became of them, what started them, and what they load."),
    "WorkProjectTimelineCalm": (BUILT, "Built by #1792. A project's Timeline: which task is done when, and what holds it up."),
    "WorkModelAgent": (PLANNED, "#1778: Needs a look for an agent that failed three times, one for a trial of Google that ends, and Run it once with pi on a task that waits. The rest is built (#1778, #1320, #1843): which agent runs a model and which one ran, where it can run, and the wait for its limit."),
    "WorkTodo": (BUILT, "Built by #1743, part of #1675, and how it ends by #1872: each step says where, and holds its command with Copy, its page or its message. One button under the last step, the same on every page, and a list that says it was not sent yet."),
    "WorkViewerCalm": (BUILT, "Built by #1734, part of #1675. Home, Tasks and a task for someone who may look and not change anything, and the link they come in by. The reviews of a project are the last line of Today (#1884)."),
    "WorkAccessCalm": (BUILT, "Built by #1722, part of #1675. Settings, Access: who can get in, and what each may do. The link that works for a day, and ending a viewer's access from here, came with #1734."),
    "WorkUpdatesCalm": (BUILT, "Built by #1722, part of #1675. Settings, Updates: what is newer, and the next step for each."),
    "WorkAuditLogCalm": (BUILT, "Built by #1722, part of #1675. Settings, Audit log: who did what, in sentences."),
    "WorkDefaultsCalm": (BUILT, "Built by #1722, part of #1675. Settings, Defaults for every job, on /settings/defaults: what a job gets, and when nothing starts."),
    "WorkConfirmCalm": (BUILT, "Built by #1706, part of #1675: the preview before every change, with one question, at most four lines and whether there is an Undo."),
    "WorkSystemCalm": (BUILT, "Built by #1714, part of #1675. System: what is wrong, the line, the limits, and the machines at a glance. The line of a sign-in that ends soon came with #1756, that of a fault that is over with #1724, and a machine that does not answer with #1734."),
    "WorkSettingsCalm": (BUILT, "Built by #1717, part of #1675. Settings: what is connected, when it tells you, and what keeps it safe. The switch of When it tells you for a task that takes long came with #1699."),
    "WorkFleetCalm": (BUILT, "Built by #1714, part of #1675. Fleet: each machine with its slots drawn and the job in each, and what would start each job in line."),
    "WorkRunsCalm": (BUILT, "Built by #1713, part of #1675. Runs: what became of the last 24 hours, each run on a line, and its filters."),
    "WorkRunLiveCalm": (BUILT, "Built by #1713, part of #1675. A run at work: its step, what pi does now, what it changed and what it uses. When it is done came with #1699, and a recovery that names its machine with #1734. Files with a message come with #1895."),
    "WorkAutomationHistoryCalm": (BUILT, "Built by #1710, part of #1675: its last 24 hours and its runs, what waits, what its jobs get on each machine, a schedule with Fire now, and Delete with its lines to paste back."),
    "WorkKnowledgeCalm": (BUILT, "Built by #1708, part of #1675: what a project knows, with what pi proposes, what to look at again, and how often each answer helped."),
    "WorkZeroTouchCalm": (BUILT, "Built by #1713, part of #1675. Zero touch: the question runs keep asking, how often a run needed a person, and whether the last fixes helped."),
    "WorkNetworkCalm": (BUILT, "Built by #1714, part of #1675. Network: what was refused, and what a job may reach. Finding a site, and Allow under its line, by #1875. Any site for a project, by #1876."),
    "WorkWatchCalm": (BUILT, "Built by #1711, part of #1675: what came in today, what was found, the rules and their sources, what pi suggests and who decides. A rule's board and one dispatcher keep a page of their own (#1359, #1268)."),
    "WorkJobsCalm": (BUILT, "Built by #1714, part of #1675. Fleet, Jobs: what runs, what is held and why, and what failed."),
    "WorkLocksCalm": (BUILT, "Built by #1714, part of #1675. Fleet, Locks: who holds what, and who waits for it."),
    "WorkVenuesCalm": (BUILT, "Built by #1714, part of #1675. Fleet, Venues: where a job can run, and what it can do there."),
    "WorkSandboxesCalm": (BUILT, "Built by #1713, part of #1675. Runs, Sandboxes: what is open, what is kept, what waits for an answer, and a fresh one."),
    "WorkConnectionsCalm": (BUILT, "Built by #1717, part of #1675. Settings, Connections: which login has room, and what is connected."),
    "WorkAssistantCalm": (BUILT, "Built by #1717, part of #1675. Ask pi: the conversation, and what it proposes. Files with a message come with #1895."),
    "WorkHostAddCalm": (BUILT, "Built by #1762, part of #1675: Add a machine at /fleet/add: one line to paste, the page sees it come and asks what it may use, and the four steps by hand. A copy that keeps itself the same is not in it."),
    "WorkUpgradeCalm": (BUILT, "Built by #1715, part of #1675. Upgrade: how far each machine is and how long it took, and why it stands still."),
    "WorkHostSettingsCalm": (BUILT, "Built by #1715, part of #1675. A machine's Settings: every setting a line with its value."),
    "WorkSpendCalm": (BUILT, "Built by #1716, part of #1675. Spend: what was paid each day, the limits, and where it went. How full each plan is, as WorkPlanUse draws it, by #1746."),
    "WorkSpendBreakdownCalm": (BUILT, "Built by #1716, part of #1675. Spend, Breakdown: what it went to, paid and on plans apart."),
    "WorkSpendSplitCalm": (BUILT, "Built by #1716, part of #1675. Spend, Budget split: who gets what, and who wrote the plan."),
    "WorkEventCheckCalm": (BUILT, "Built by #1711, part of #1675: what starts, each check up to the first that says no, why not the others, and a whole triggers file checked. Branch protection is asked when a run starts: the console asks no forge."),
    "WorkFlowsMapCalm": (BUILT, "Built by #1711, part of #1675: what is missing first, then a line for each rule with its runs and what they paid. The whole map, with every skill a folder has, is one click away. The machine a folder is on is not read yet."),
    "WorkResidentEditCalm": (BUILT, "Built by #1712, part of #1675. An always-on automation's Edit: every setting a line with its value, that opens its fields."),
    "WorkCouncilCalm": (BUILT, "Built by #1709, part of #1675: a council's run and the project's latest ones, with Decide now, and what it settles by itself (#1241), a set of questions among it (#1566). Next: each answer with where it was found (#1909)."),
    "WorkHostRetireCalm": (BUILT, "Built by #1715, part of #1675. Rename or retire a machine: what holds it, with Move them for the jobs in line, and what happens."),
    "WorkLoginsCalm": (BUILT, "Built by #1717, part of #1675. Connections, Subscriptions: which login has room, and which work is on it. A login that is signed out stands first, with what waits for it (#1734); its steps come with #1756."),
    "WorkMcpSignInCalm": (BUILT, "Built by #1717, part of #1675. Connections, MCP servers: which need a sign-in, and which jobs get them."),
    "WorkProgressCalm": (BUILT, "Built by #1708, and by #1723: a part that is proven has two checks."),
    "WorkModelsEditCalm": (BUILT, "Built by #1716, part of #1675. Models, Change: what is ready to change, the roles and the pools. How full each plan is, as WorkPlanUse draws it, by #1746."),
    "WorkCredentialsCalm": (BUILT, "Built by #1717, part of #1675. Settings, What jobs hold: what a job could give away, and what ends with it."),
    "WorkMergingCalm": (BUILT, "Built by #1710, part of #1675: a line for each class with its last ten decisions, what pi chose beside what you did, the floor and the reviewer."),
    "WorkNewTaskCalm": (PLANNED, "#1693: its quiet hours. #1895: any file beside the pictures, and where words from outside belong. The rest is built (#1707), with the pictures (#1697) and the tasks that look the same (#1698)."),
    "WorkPools": (BUILT, "Built by #1683, with how full each plan is by #1746: Models at /spend/models, every pool a line, with who draws now and which automations use it."),
    "WorkPool": (BUILT, "Built by #1683, in the one layout of #1352: one shared pool at /spend/models/pool: its mix, the automations that draw from it, and what each model does for each of them."),
    "WorkPoolPick": (BUILT, "Built by #1683, in the one layout of #1352: a shared pool on an automation, on its Edit tab: choosing one, several in one automation, and where it is only named."),
    "WorkPoolMix": (BUILT, "Built by #1683, part of #1675: the mix of a model pool, drawn: the share you gave each model, who draws now, and how much runs on plans and on OpenRouter."),
    "WorkModelsCalm": (PROPOSED, "#1675. A panel for each pool, from before a pool had a name. WorkPools (#1683) is what Models became; what is only here stays a proposal."),
    "WorkProjectsCalm": (BUILT, "Built by #1708, and by #1723: a goal that is completed and the day it is proven."),
    "WorkProjectCalm": (BUILT, "Built by #1708, and by #1723: a goal that is completed or proven, among those of the last 30 days."),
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
# the routes, from routes.py, which check.py walks
import routes
text = readme.read_text()
a, b = text.index("<!-- routes:start") , text.index("<!-- routes:end -->")
readme.write_text(text[:a] + "<!-- routes:start (written by design/tools/fix_markers.py, from routes.py) -->\n" + routes.table() + "\n" + text[b:])
print("design/system/README.md: the groups table and the routes are written")
