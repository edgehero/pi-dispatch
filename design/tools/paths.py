"""Where the design system lives, relative to this file, so the tools run from any checkout."""
import pathlib

TOOLS = pathlib.Path(__file__).resolve().parent
DESIGN = TOOLS.parent                      # design/
SYSTEM = DESIGN / "system"                 # what the Design System artifact publishes
COMPONENTS = SYSTEM / "components"         # one folder per card, plus bundle.css
TOKENS = SYSTEM / "tokens.json"
BUNDLE = COMPONENTS / "bundle.css"
SHOTS = DESIGN / ".shots"                  # screenshots and harness pages; ignored by git
SHOTS.mkdir(exist_ok=True)
PARTS = DESIGN / ".parts"                  # the cards of TAKEN_OVER, for what is drawn from them; ignored by git

# A card that another one took over, once its page was built, with that one. It is no card any more: it stands in no group, has no status and
# is not published. Its generator still draws it, into PARTS, since the new card takes the parts behind its lines from there (needs_full.part).
TAKEN_OVER = {
    "WorkSystem": "WorkSystemCalm",
    "WorkFleet": "WorkFleetCalm",
    "WorkJobs": "WorkJobsCalm",
    "WorkLocks": "WorkLocksCalm",
    "WorkVenues": "WorkVenuesCalm",
    "WorkNetwork": "WorkNetworkCalm",
    "WorkRuns": "WorkRunsCalm",
    "WorkRun": "WorkRunCalm",
    "WorkRunLive": "WorkRunLiveCalm",
    "WorkRunActions": "WorkRunLiveCalm",
    "WorkOutcomes": "WorkOutcomesCalm",
    "WorkWeek": "WorkOutcomesCalm",
    "WorkZeroTouch": "WorkZeroTouchCalm",
    "WorkKeptPages": "WorkKeptPagesCalm",
    "WorkKeptPage": "WorkKeptPageCalm",
    "WorkSandboxes": "WorkSandboxesCalm",
    "WorkResident": "WorkResidentCalm",
    "WorkResidentEdit": "WorkResidentEditCalm",
    "WorkHome": "WorkHomeCalm", "WorkBoard": "WorkTasksCalm", "WorkRequests": "WorkTasksCalm", "WorkTask": "WorkTaskCalm", "WorkConfirm": "WorkConfirmCalm",  # 1706
    "WorkNewTask": "WorkNewTaskCalm", "WorkGoal": "WorkGoalTasksCalm",  # 1707
    "WorkCouncil": "WorkCouncilCalm",
    "WorkSecurity": "WorkSecretsCalm",         # and WorkAccessCalm, WorkUpdatesCalm and WorkAuditLogCalm, a section each
    "WorkAuditLog": "WorkAuditLogCalm",
    "WorkSettingsEdit": "WorkDefaultsCalm",
    "WorkFlowsMap": "WorkFlowsMapCalm",
    "WorkEventCheck": "WorkEventCheckCalm",
    "WorkWatchLearn": "WorkWatchCalm",
    "WorkProjects": "WorkProjectsCalm", "WorkProject": "WorkProjectCalm", "WorkProgress": "WorkProgressCalm", "WorkKnowledge": "WorkKnowledgeCalm", "WorkSkills": "WorkSkillsCalm",  # 1708
    "WorkAutomations": "WorkAutomationsCalm",
    "WorkAutomation": "WorkAutomationCalm",
    "WorkAutomationEdit": "WorkAutomationEditCalm",
    "WorkAutomationHistory": "WorkAutomationHistoryCalm",
    "WorkMerging": "WorkMergingCalm",
    "WorkHost": "WorkHostCalm",
    "WorkHostSettings": "WorkHostSettingsCalm",
    "WorkHostRetire": "WorkHostRetireCalm",
    "WorkUpgrade": "WorkUpgradeCalm",
    "WorkDisk": "WorkDiskCalm",
    "WorkSpend": "WorkSpendCalm",
    "WorkSpendDetail": "WorkSpendCalm",
    "WorkSpendBreakdown": "WorkSpendBreakdownCalm",
    "WorkSpendSplit": "WorkSpendSplitCalm",
    "WorkSpendCapacity": "WorkSpendCapacityCalm",
    "WorkSpendViews": "WorkSpendSplitCalm",
    "WorkModelsEdit": "WorkModelsEditCalm",
    "WorkRunTimeline": "WorkRunTimelineCalm",  # 1721
    "WorkSetup": "WorkSetupCalm", "WorkFirstRun": "WorkFirstRunCalm", "WorkHostAdd": "WorkHostAddCalm",  # 1762
    "WorkCredentials": "WorkCredentialsCalm",
    "WorkMcpSignIn": "WorkMcpSignInCalm",
    "WorkLogins": "WorkLoginsCalm",
    "WorkConnectionsEdit": "WorkConnectionsCalm",
    "WorkSettings": "WorkSettingsCalm",
    "WorkAssistantPage": "WorkAssistantCalm",
    "WorkQuestions": "WorkQuestionsCalm", "WorkApproveChange": "WorkApproveChangeCalm", "WorkFault": "WorkFaultCalm", "WorkAfterMerge": "WorkAfterMergeCalm",  # 1719
    "WorkTimeline": "WorkTimelineCalm", "WorkLists": "WorkListsCalm", "WorkRoadmapItem": "WorkRoadmapItemCalm", "WorkRoadmapRun": "WorkRoadmapRunCalm", "WorkViews": "WorkViewsCalm",  # 1720
}


def home(name):
    """The folder a card is written to and read from."""
    return (PARTS if name in TAKEN_OVER else COMPONENTS) / name
