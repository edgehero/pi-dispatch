"""The console's old layout (the pill bar of #1257 and its pages), kept out of the design.

The owner decided on 9 Dec (#1352): one layout, no legacy view. Every card below drew a page of the old layout. Its
replacement is a Work first card in design/system. The old cards stay in design/legacy/components only because the
built console's tests still read them: each build issue of #1352 that replaces a page deletes its old cards and their
ledgers in the same pull request.

    python3 design/tools/legacy.py    # writes design/legacy/README.md's table from REPLACED_BY

build.py deletes any of these a generator writes into design/system/components, so the design never shows them."""
from paths import DESIGN

LEGACY = DESIGN / "legacy"
LEGACY_COMPONENTS = LEGACY / "components"

# old card: (the Work first card that replaces it, what of it moves there)
REPLACED_BY = {
    # Start here
    "Glossary": ("WorkMap", "Fewer words"), "JourneySetup": ("WorkFirstRun", "three steps"), "JourneyAnswer": ("WorkTask", "answering a question"),
    "JourneyFailure": ("WorkRunLive", "could not start, and recovering"), "ConsoleMap": ("WorkMap", "where every page goes"), "ConsoleNav": ("WorkShell", "the sidebar"),
    # Home
    "OverviewScreen": ("WorkHome", "the whole page"), "OverviewAllClear": ("WorkHome", "nothing needs you"), "OverviewResidents": ("WorkHome", "always-on automations in What pi did"),
    "OverviewPins": ("WorkHome", "Pinned"), "SetupScreen": ("WorkSetup", "the whole page"), "SetupLogin": ("WorkSetup", "Sign in to a model"),
    "SetupChat": ("WorkFirstRun", "Ask pi beside the steps"), "SetupQuestions": ("WorkFirstRun", "step 2"), "SetupReady": ("WorkFirstRun", "step 3"),
    "RoadmapElsewhere": ("WorkHome", "Coming up"), "FleetChat": ("WorkAssistant", "the whole page"), "FleetChatSidebar": ("WorkAssistant", "the panel beside a page"),
    "FleetChatOverlay": ("WorkAssistant", "Ask pi, ⌘K"), "FleetChatConfirm": ("WorkAssistant", "a write's preview and Confirm"),
    "FleetChatEngine": ("WorkAssistant", "what it may do"), "FleetChatStates": ("WorkAssistant", "its states"),
    # Parked
    "ApprovalRequest": ("WorkTask", "yours to decide"), "ParkedAnswerer": ("WorkTask", "pi's suggestion and the answer rule"), "ParkedDraftViewer": ("WorkTask", "as a viewer"),
    "ParkedRequests": ("WorkRequests", "the whole page"), "RequestAnatomy": ("WorkRequests", "Checked by pi-dispatch; the question in full on WorkTask"), "RequestElsewhere": ("WorkHome", "Needs you"),
    "RequestStates": ("WorkRequests", "every state"), "RequestTool": ("WorkTask", "the fields a question carries"),
    # Runs
    "RunsScreen": ("WorkRuns", "the whole page"), "RunLive": ("WorkRunLive", "the whole page"), "RunEnded": ("WorkRun", "the outcome"), "RunRefused": ("WorkRunLive", "could not start"),
    "RunParked": ("WorkRunLive", "needs you"), "RunRecovered": ("WorkRunLive", "recovering"), "RunSandboxed": ("WorkRunLive", "in a sandbox"),
    "RunChatStates": ("WorkRunActions", "Message pi, Inbox, when not offered"), "RunViewer": ("WorkRunLive", "as a viewer"), "ForkRun": ("WorkRunActions", "Fork"),
    "RunLoaded": ("WorkRun", "What it loaded"), "LoadedStates": ("WorkRun", "What it loaded"), "RunWorkspace": ("WorkRunLive", "ended, workspace kept"),
    "RunWorkspaceStates": ("WorkRunLive", "ended, workspace kept"), "RunMergeGate": ("WorkRunLive", "at the merge gate"), "CouncilRun": ("WorkCouncil", "the whole page"),
    "RoadmapUpdate": ("WorkRoadmapRun", "the whole page"), "SandboxesScreen": ("WorkSandboxes", "the whole page"), "ZeroTouchScreen": ("WorkZeroTouch", "the whole page"),
    "ZeroTouchViewer": ("WorkZeroTouch", "as a viewer"), "ArtifactPage": ("WorkKeptPage", "the whole page"), "ArtifactButtonPreview": ("WorkKeptPage", "a button's ask"),
    "ArtifactStates": ("WorkKeptPage", "around a kept page"),
    # Projects
    "ProjectsScreen": ("WorkProjects", "the whole page"), "ProjectsTimeline": ("WorkTimeline", "the whole page"), "RoadmapLists": ("WorkLists", "the whole page"),
    "ProjectHome": ("WorkProject", "the whole page"), "ProjectDetail": ("WorkProjectSettings", "the whole page"), "ProjectLoads": ("WorkProjectSettings", "What its runs load"),
    "RoadmapPage": ("WorkRoadmap", "the lanes; an item and Not on the roadmap on WorkRoadmapItem"), "RoadmapGantt": ("WorkRoadmap", "the timeline"), "RoadmapSettings": ("WorkRoadmap", "how it is kept"),
    "RoadmapStates": ("WorkRoadmapRun", "the roadmap in its other states"), "RoadmapContract": ("WorkRoadmapRun", "what it read, and the checks"), "ProjectCouncil": ("WorkProjectSettings", "Council"),
    # Automation
    "AutomationScreen": ("WorkAutomations", "the whole page"), "TriggersScreen": ("WorkAutomations", "the list; Which rule would run on WorkEventCheck"), "TriggersViewer": ("WorkAutomations", "as a viewer"),
    "TriggerDetail": ("WorkAutomationHistory", "Fire now, its runs, other kinds"), "TriggerEnvironment": ("WorkAutomationHistory", "What its jobs get, on each machine"),
    "TriggerEnvironmentChange": ("WorkAutomationEdit", "the change and what it refuses"), "TriggerEditor": ("WorkAutomationEdit", "the whole page"),
    "TriggerMergeGrant": ("WorkAutomationHistory", "Merging, by what a change touches"), "WatchScreen": ("WorkWatchLearn", "a watch"), "WatchBoard": ("WorkWatchLearn", "findings and its board"),
    "DispatchersScreen": ("WorkWatchLearn", "a learning automation"), "DispatcherScreen": ("WorkWatchLearn", "a learning automation"), "DispatcherShadow": ("WorkWatchLearn", "in shadow"),
    "DispatcherWorkflow": ("WorkWatchLearn", "what it may start"), "ResidentsScreen": ("WorkResidentEdit", "the summary, Needs a look, Resume, every state"), "ResidentsViewer": ("WorkAutomations", "as a viewer"),
    "ResidentsCompact": ("WorkAutomations", "always on"), "ResidentDetail": ("WorkResident", "the whole page"), "ResidentPage": ("WorkResident", "its page"),
    "ResidentPageStates": ("WorkResident", "its status line"), "ResidentPageFlow": ("WorkResident", "its page and inbox"), "StarterGallery": ("WorkAutomations", "templates"),
    "StarterApply": ("WorkAutomationEdit", "from a template"),
    # Fleet
    "FleetScreen": ("WorkJobs", "jobs, queues, schedules; machines on WorkFleet"), "FleetPartPaused": ("WorkJobs", "part paused"), "FleetViewer": ("WorkFleet", "as a viewer"),
    "HostDetail": ("WorkHost", "the whole page"), "VenueDetail": ("WorkHost", "where jobs run here"),
    # Spend
    "SpendScreen": ("WorkSpend", "the whole page"), "SpendBudgetSplit": ("WorkSpendViews", "Budget split"), "SpendCapacity": ("WorkSpendViews", "Capacity"),
    "SpendBreakdown": ("WorkSpendViews", "Breakdown"), "TopologyScreen": ("WorkFlowsMap", "the whole page"), "ModelsScreen": ("WorkModels", "the whole page"),
    "ModelPoolChecks": ("WorkModelsEdit", "Random pools"),
    # Settings
    "ConfigScreen": ("WorkSettingsEdit", "the whole page"), "ConnectionsScreen": ("WorkConnectionsEdit", "the whole page"), "SecretsScreen": ("WorkSecurity", "Secrets"),
    "UpdatesScreen": ("WorkSecurity", "Updates"), "AuditScreen": ("WorkSecurity", "Audit log"), "DevicesScreen": ("WorkSignIn", "Remembered browsers"),
    "SignIn": ("WorkSignIn", "the whole page"), "AccessStates": ("WorkSignIn", "access pages"), "ErrorPage": ("WorkSignIn", "error pages"),
    # Phone: the owner set the phone aside on 9 Dec
    **{n: ("", "the phone is not designed now (#1352)") for n in ["OverviewPhone", "RunsPhone", "ParkedPhone", "SpendPhone", "RunLivePhone", "FleetPhone", "TriggersPhone",
                                                                  "ParkedDraftPhone", "ZeroTouchPhone", "ResidentsPhone", "ParkedRequestsPhone", "RoadmapPhone"]},
    # Components
    "Shell": ("WorkShell", "the whole card"),
}


def readme_table():
    rows = "\n".join(f"| {n} | {r or 'none'} | {what} |" for n, (r, what) in sorted(REPLACED_BY.items()))
    return f"| Old card | Replaced by | What of it |\n|---|---|---|\n{rows}"


if __name__ == "__main__":
    p = LEGACY / "README.md"
    text = p.read_text()
    a, b = "<!-- legacy:start -->", "<!-- legacy:end -->"
    i, j = text.index(a) + len(a), text.index(b)
    p.write_text(text[:i] + "\n" + readme_table() + "\n" + text[j:])
    print("design/legacy/README.md: the table is written")
