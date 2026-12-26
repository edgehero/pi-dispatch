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
    "JourneySetup": ("WorkFirstRun", "three steps"),
    "JourneyFailure": ("WorkRunLive", "could not start, and recovering"),
    # Home
    "SetupScreen": ("WorkSetup", "the whole page"), "SetupLogin": ("WorkSetup", "Sign in to a model"),
    "SetupChat": ("WorkFirstRun", "Ask pi beside the steps"), "SetupQuestions": ("WorkFirstRun", "step 2"), "SetupReady": ("WorkFirstRun", "step 3"),
    # Built by #1364, which deleted the cards; where each went stays said here
    "FleetChat": ("WorkAssistantPage", "the whole page"), "FleetChatSidebar": ("WorkAssistant", "the panel beside a page"),
    "FleetChatOverlay": ("WorkAssistantPage", "Ask pi, ⌘K"), "FleetChatConfirm": ("WorkAssistantChanges", "the marks, a card for each change, an answer"),
    "FleetChatEngine": ("WorkAssistantPage", "How it is built, Every change it can bring"), "FleetChatStates": ("WorkAssistantPage", "its states, What it never does, Who may use it"),
    # Runs. #1360 built System, Zero touch, Runs, Kept pages, Sandboxes and an ended run's page, and deleted RunsScreen,
    # RunEnded, RunSandboxed, SandboxesScreen, the Artifact and the ZeroTouch cards. It then built a run that has not ended
    # and what a person does to one, and deleted the other Run cards, ForkRun, LoadedStates and JourneyFailure. Where each
    # went stays said here
    "RunsScreen": ("WorkRuns", "the whole page"), "RunLive": ("WorkRunLive", "the whole page"), "RunEnded": ("WorkRun", "the whole page; its actions on WorkRunActions"), "RunRefused": ("WorkRunLive", "could not start"),
    "RunParked": ("WorkRunLive", "needs you"), "RunRecovered": ("WorkRunLive", "recovering"), "RunSandboxed": ("WorkRun", "what the agent could read, its sandbox and secrets; its lineage in the facts"),
    "RunChatStates": ("WorkRunActions", "Message pi, Inbox, when not offered"), "RunViewer": ("WorkRunLive", "as a viewer"), "ForkRun": ("WorkRunActions", "Fork"),
    "RunLoaded": ("WorkRun", "What it loaded"), "LoadedStates": ("WorkRun", "What it loaded"), "RunWorkspace": ("WorkRunLive", "ended, workspace kept"),
    "RunWorkspaceStates": ("WorkRunLive", "ended, workspace kept"), "RunMergeGate": ("WorkRunLive", "at the merge gate"), "CouncilRun": ("WorkCouncil", "the whole page"),
    "RoadmapUpdate": ("WorkRoadmapRun", "the whole page"), "SandboxesScreen": ("WorkSandboxes", "the whole page"), "ZeroTouchScreen": ("WorkZeroTouch", "the whole page"),
    "ZeroTouchViewer": ("WorkZeroTouch", "as a viewer"), "ArtifactPage": ("WorkKeptPage", "the whole page"), "ArtifactButtonPreview": ("WorkKeptPage", "a button's ask"),
    "ArtifactStates": ("WorkKeptPage", "around a kept page"),
    # Tasks, Needs you and a task's page: built by #1357, which deleted the cards; where each went stays said here
    "ParkedRequests": ("WorkRequests", "the whole page"), "RequestStates": ("WorkRequests", "every state"), "ApprovalRequest": ("WorkTask", "yours to decide"),
    "RequestAnatomy": ("WorkTask", "the question in full, and who writes and sees each part"), "RequestTool": ("WorkTask", "the fields a question carries"),
    "ParkedAnswerer": ("WorkTask", "pi's suggestion and the answer rule"), "ParkedDraftViewer": ("WorkTask", "as a viewer"), "JourneyAnswer": ("WorkTask", "answering a question"),
    # Projects: built by #1363, which deleted the roadmap cards with their pages and ProjectsScreen, ProjectHome, ProjectDetail and
    # ProjectLoads at its end; ProjectDetail's spend and newest runs are the Overview's. Where each went stays said here
    "ProjectsScreen": ("WorkProjects", "the whole page"), "ProjectsTimeline": ("WorkTimeline", "the whole page"), "RoadmapLists": ("WorkLists", "the whole page"),
    "ProjectHome": ("WorkProject", "the whole page"), "ProjectDetail": ("WorkProjectSettings", "the whole page"), "ProjectLoads": ("WorkProjectSettings", "What its runs load"),
    "RoadmapPage": ("WorkRoadmap", "the lanes; an item and Not on the roadmap on WorkRoadmapItem"), "RoadmapGantt": ("WorkRoadmap", "the timeline"), "RoadmapSettings": ("WorkRoadmap", "how it is kept"),
    "RoadmapStates": ("WorkRoadmapRun", "the roadmap in its other states"), "RoadmapContract": ("WorkRoadmapRun", "what it read, and the checks"),
    # Automation
    "AutomationScreen": ("WorkAutomations", "the whole page"), "TriggersScreen": ("WorkAutomations", "the list; Which rule would run on WorkEventCheck"), "TriggersViewer": ("WorkAutomations", "as a viewer"),
    "TriggerDetail": ("WorkAutomation", "its tabs: History's Fire now, runs and other kinds; Edit's every field and trust"), "TriggerEnvironment": ("WorkAutomationHistory", "What its jobs get, on each machine"),
    "TriggerEnvironmentChange": ("WorkAutomationEdit", "the change and what it refuses"), "TriggerEditor": ("WorkAutomationEdit", "the whole page"),
    "TriggerMergeGrant": ("WorkAutomation", "its Merging tab"), "WatchScreen": ("WorkWatchLearn", "Sources, Watch rules, its findings"), "WatchBoard": ("WorkWatchLearn", "findings and its board"),
    "DispatchersScreen": ("WorkWatchLearn", "every dispatcher, with none chosen"), "DispatcherScreen": ("WorkWatchLearn", "what one may do, How it decides, and what waits for #1268"), "DispatcherShadow": ("WorkWatchLearn", "one that decides in shadow"),
    "DispatcherWorkflow": ("WorkWatchLearn", "one that follows something in steps"), "ResidentsScreen": ("WorkResidentEdit", "the summary, Needs a look, Resume, every state"), "ResidentsViewer": ("WorkAutomations", "as a viewer"),
    "ResidentsCompact": ("WorkAutomations", "always on"), "ResidentDetail": ("WorkResident", "the whole page"), "ResidentPage": ("WorkResident", "its page"),
    "ResidentPageStates": ("WorkResident", "its status line"), "ResidentPageFlow": ("WorkResident", "its page and inbox"), "StarterGallery": ("WorkAutomations", "Starters, Applied here, From a folder or GitHub"),
    "StarterApply": ("WorkAutomations", "a starter's own page"),
    # Fleet, a machine and Spend: built by #1361, which deleted the cards; where each went stays said here
    "FleetScreen": ("WorkJobs", "jobs, queues, schedules; machines on WorkFleet, venues on WorkVenues"), "FleetPartPaused": ("WorkJobs", "part paused"), "FleetViewer": ("WorkFleet", "as a viewer"),
    "HostDetail": ("WorkHost", "the whole page; its cap, retiring and versions on WorkHostSettings, its storage on WorkDisk"), "VenueDetail": ("WorkVenues", "the whole page"),
    "SpendScreen": ("WorkSpend", "the whole page; every state on WorkSpendDetail"), "SpendBudgetSplit": ("WorkSpendViews", "Budget split; its own page on WorkSpendSplit"), "SpendCapacity": ("WorkSpendViews", "Capacity; its own page on WorkSpendCapacity"),
    "SpendBreakdown": ("WorkSpendViews", "Breakdown; its own page on WorkSpendBreakdown"), "TopologyScreen": ("WorkFlowsMap", "the whole page"), "ModelsScreen": ("WorkModels", "the whole page; its changes on WorkModelsEdit"),
    "ModelPoolChecks": ("WorkModelsEdit", "Random pools"),
    # Settings, sign-in and the error pages: built by #1362, which deleted the cards; where each went stays said here
    "ConfigScreen": ("WorkSettingsEdit", "the whole page"), "ConnectionsScreen": ("WorkConnectionsEdit", "the whole page"), "SecretsScreen": ("WorkSecurity", "Secrets"),
    "UpdatesScreen": ("WorkSecurity", "Updates"), "AuditScreen": ("WorkSecurity", "Audit log"), "DevicesScreen": ("WorkSignIn", "Remembered browsers"),
    "SignIn": ("WorkSignIn", "the whole page"), "AccessStates": ("WorkSignIn", "access pages"), "ErrorPage": ("WorkSignIn", "error pages"),
    # Phone: the owner set the phone aside on 9 Dec
    **{n: ("", "the phone is not designed now (#1352)") for n in ["RunsPhone", "SpendPhone", "RunLivePhone", "FleetPhone", "TriggersPhone",
                                                                  "ParkedDraftPhone", "ZeroTouchPhone", "ResidentsPhone", "RoadmapPhone"]},
    # Components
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
