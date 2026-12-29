"""Where each function of an old page is on the page that takes its place. reach.py reads it and says what it means.

to: the new cards, the page first. named: it has another name there. behind: one press behind something that is on the page. state: on
the page only in that state, which the card draws. shown: it was behind a press and now stands open on the page. data: names that are
only the sample's, and no function."""
AGENTS = r"triage|ops-desk|docs-bot|inbox-desk|labeler|lint-desk|release-desk|release-watch|infra-dispatch|shop-5xx|deploys"
AUTOS = r"triage new api issues|fix (api|billing|frontend) issues(, merging)?|answer @pi in comments|write the release notes|review (merge requests|api pull requests)|(api|web) (roadmap|council)|docs nightly|tidy the site folder|weekly report"
# the goal's six decisions stood open on two pages, each with its choices
CHOICES = ["Show 2 more", "Bill it", "Charge from day one", "Free until March", "In the app", "Ops does each one", "Start clean", "The partner's desk", "Type your own", "Us, by mail", "No date yet", "Charge for exports at launch, or later?", "Do we bill for work done before the launch?", "How do refunds go at first?", "Who answers customers in the first week?"]

REACH = {
    "WorkModels": {"to": ["WorkModelsCalm"],
        "named": {"Change a role": "Change", "Open its weights": "Open the weights", "When pi advises": "When pi suggests something"}, "behind": {"Compare in full": ["30 days", "90 days", "More numbers"], "Change its weights": ["The weights, to copy", "Open the automation"]},
        "state": {"It cools down": ["Clear cooldown"], "Its limit is used up": ["Jobs"], "It could not be read": ["Reload"]}},
    "WorkHost": {"to": ["WorkHostCalm"],
        "behind": {"Health probes": ["Add a probe", "Change ¦ p-who-probes", "Remove ¦ p-who-probes"], "Open the list": ["Remove ¦ p-who-jobs"], "Restart": ["Restart ¦ p-who-now", "Restart ¦ p-who-restart"], "Where jobs run here": ["podman", "local", "openshell", "OpenShell here", "Compare all venues"], "Kept sandboxes": ["Every sandbox", "Open", "Pin"], "How it is set": ["How the budget is set", "Every sandbox that waits"],
                   "Its network proxy is down since 14:02": ["What the doctor saw", "Or on build3 itself"], "Pause its own queue": ["Pause it"], "Doctor": ["What it looked at"], "Labels and versions": ["Change ¦ p-who-labels", "What it published"], "What fills it": ["When it cleans up by itself"]},
        "state": {"Late": ["Pause pi-jobs@build3"], "Its worker stopped taking jobs": ["Restart ¦ p-who-states"], "Docker has no image left": ["Pull the job image"], "It has no name": ["Set its name"]}, "shown": {"19h 40m": ["By project"]}, "data": [r"(api|billing)#"]},
    "WorkResident": {"to": ["WorkResidentCalm", "WorkResidentMessagesCalm", "WorkResidentHistoryCalm"],
        "named": {"Send answer": "Send", "Segments": "History"},
        "panel": {"All of it": ["p-wrs2-page"], "Pages it keeps": ["p-wrs2-pages"], "Edit": ["p-wrs2-gets", "p-wrs2-gets-more"], "All 8": ["p-wrs2-messages", "p-wrs2-messages-send"], "The texts": ["p-wrs2-reads"], "Who is told": ["p-wrs2-trail"], "4 more": ["p-wrs2-log", "p-wrs2-segments"],
                  "Every line about it": ["p-wrs2-more"], "Delete it": ["p-wrs2-delete", "p-wrs2-delete-refused", "p-wrs2-delete-pair", "p-wrs2-delete-alone"], "What its page may hold": ["p-wrs2-how", "p-wrs2-format"]},
        "behind": {"History": ["Needs you: what it means"]}, "state": {"When it asks for more at once": ["Add acme/web to its repositories", "Can't do this", "Links", "Open acme's installed Apps on GitHub and choose acme-labeler", "Remind me", "Done", "Tell triage", "Anything triage should know", "Checked by pi-dispatch", "triage goes on with your words"], "You report a To do": ["acme-labeler"], "Crash loop": ["Read its log on mini2", "Resume"]}, "data": [r"open mini", r"answer|open its page"]},
    "WorkSettings": {"to": ["WorkSettingsCalm"],
        "named": {"Access": "Who may sign in", "Connections": "Connect", "General": "Live transcripts", "Integrations": "Sentry", "Notifications": "When something needs you", "Deliveries": "Webhook deliveries", "Relative": "8m ago", "Exact": "15:31"},
        "panel": {"Per machine": ["p-wse-notify"], "All of them": ["p-wse-integrations"], "GitHub": ["p-wse-connections"], "Back up now": ["p-wse-backup"]}},
    "WorkConnectionsEdit": {"to": ["WorkConnectionsCalm"],
        "panel": {"Each in full": ["p-wce-subs"], "Connect Forgejo": ["p-wce-forge"], "Add an endpoint": ["p-wce-endpoints"], "Add an MCP server": ["p-wce-mcp"], "Add a key": ["p-wce-keys"], "Import from the host's pi": ["p-wce-import"]},
        "behind": {"Settings": ["Access", "Audit log", "Backup", "Connections", "General", "Integrations", "Notifications", "Secrets", "Updates", "What jobs hold"]}},
    "WorkAssistantPage": {"to": ["WorkAssistantCalm"],
        "panel": {"Shown as": ["p-wap-chat", "p-wap-overlay", "p-wap-rail"], "Its settings": ["p-wap-state", "p-wap-setting", "p-wap-states", "p-wap-on", "p-wap-built"]}},
    "WorkHostAdd": {"to": ["WorkHostAddCalm"],
        "behind": {"Fleet": ["Jobs", "Locks", "Machines", "Network", "Venues"]}, "panel": {"Do it by hand": ["p-wha-valkey", "p-wha-install", "p-wha-wait", "p-wha-checks", "p-wha-states"]}},
    "WorkUpgrade": {"to": ["WorkUpgradeCalm"], "behind": {"Fleet": ["Jobs", "Locks", "Machines", "Network", "Venues"]}, "panel": {"What stays yours": ["p-wup-left"], "Open build3": ["p-wup-order"], "What each release changes": ["p-wup-start", "p-wup-states"]}},
    "WorkHostSettings": {"to": ["WorkHostSettingsCalm"],
        "panel": {"Rename or retire it": ["p-whs-ident"], "Memory": ["p-whs-room"], "Runs jobs in": ["p-whs-venues"], "Sandboxes": ["p-whs-folders"], "Terminal from here": ["p-whs-terminal"], "Cleans up below": ["p-wdk-alone"], "Worker": ["p-whs-services", "p-whs-console"], "Network proxy": ["p-whs-proxy"], "Job image": ["p-whs-image"], "Images it may remove": ["p-whs-images"], "Name": ["p-whs-valkey", "p-whs-states"]}},
    "WorkSpend": {"to": ["WorkSpendCalm"],
        "panel": {"For your dashboards": ["p-wsp-export"]}},
    "WorkSpendDetail": {"to": ["WorkSpendCalm"],
        "named": {"How these add up": "How these add up", "Each day in numbers": "In numbers"},
        "panel": {"Change them": ["p-caps"], "Check the counters": ["p-wsd-restore"], "Job sizes": ["p-sizes"], "Try another model": ["p-whatif"]}},
    "WorkSpendBreakdown": {"to": ["WorkSpendBreakdownCalm"],
        "panel": {"Every row": ["p-breakdown"], "Every plan": ["p-plans"], "What if, for one skill": ["p-whatif-flow"]}, "behind": {"30 days": ["Try 30 days"]}},
    "WorkSpendSplit": {"to": ["WorkSpendSplitCalm"],
        "panel": {"Its setup": ["p-wsv-manager"], "Stop every plan": ["p-wss-on"], "Set priorities": ["p-priorities"], "Change the envelope": ["p-envelope", "p-split-states"]}, "shown": {"Who gets what": ["All projects"]}},
    "WorkHostRetire": {"to": ["WorkHostRetireCalm"],
        "panel": {"All of it": ["p-whr-bound"], "Retire mini2": ["p-whr-steps", "p-whr-states"], "Preview the rename": ["p-whr-rename"]}, "behind": {"mini2": ["Overview"]}},
    "WorkResidentEdit": {"to": ["WorkResidentEditCalm"],
        "named": {"Discard": "Discard"},
        "panel": {"Runs": ["p-wre-form", "p-wre-groups"], "Preview the change": ["p-wre-change", "p-wre-restart"], "Writes to a forge": ["p-wre-writer"], "Automations": ["p-wre-add", "p-wre-list", "p-wre-look", "p-wre-add-confirm", "p-wre-resume"]}, "behind": {"Automations": ["All", "Map", "Check an event"]}},
    "WorkLogins": {"to": ["WorkLoginsCalm"],
        "panel": {"Each in full": ["p-wlg-logins"], "Choose a login": ["p-wlg-set"], "Add a login": ["p-wlg-add"], "Go on with the next login": ["p-wlg-next", "p-wlg-states"]}},
    "WorkMcpSignIn": {"to": ["WorkMcpSignInCalm"],
        "panel": {"Sign in": ["p-msi-in"], "An app of your own": ["p-msi-own"], "What its jobs get": ["p-msi-gets"], "Sign out": ["p-msi-out"], "Each in full": ["p-msi-states"]}},
    "WorkModelsEdit": {"to": ["WorkModelsEditCalm"],
        "panel": {"Change": ["p-wme-role"], "Change its weights": ["p-wme-pools"], "Try a model first": ["p-wme-canary"], "Replacements you checked": ["p-wme-watch"], "How full each plan is": ["p-wme-quota"], "Replace it": ["p-wme-states"]}},
    "WorkCredentials": {"to": ["WorkCredentialsCalm"],
        "behind": {"Settings": ["General", "Notifications", "Integrations", "Connections", "Access", "Updates", "Audit log", "Backup"]}, "data": ["what jobs hold"]},
    # drawn on 28 Dec, after the owner asked whether all pages were checked
    "WorkFault": {"to": ["WorkFaultCalm"], "named": {"Let jobs go on": "Let all of them go on"}, "panel": {"Change": ["p-wfl-set"]}, "state": {"In every state": ["Start the proxy", "Open Secrets"]}},
    "WorkApproveChange": {"to": ["WorkApproveChangeCalm"], "named": {"See the change": "Approve and apply"}, "panel": {"Applied": ["p-wac-done"]}, "state": {"The identity can't push it": ["How to turn on the permission"]}},
    "WorkAfterMerge": {"to": ["WorkAfterMergeCalm"], "named": {"Let them go on": "Let merges go on", "Open": "Open the fix", "Send answer": "Send", "Type your own": "Something else"}, "panel": {"Change": ["p-wam-set"]}},
    "WorkTimeline": {"to": ["WorkTimelineCalm"], "named": {"To the goal": "To the last goal"}, "behind": {"Every link between tasks": ["Its council"]}},
    "WorkLists": {"to": ["WorkListsCalm"], "named": {"Move api#131": "Move Export limit", "Move web#527": "Move Filter controls for exports", "Move billing#261": "Move Usage metering", "Move docs#95": "Move Pages of the old API"}},
    "WorkRoadmapItem": {"to": ["WorkRoadmapItemCalm"], "panel": {"Not on the roadmap": ["p-wri-off"]}},
    "WorkRoadmapRun": {"to": ["WorkRoadmapRunCalm"], "state": {"The roadmap in its other states": ["Add a goal", "Open the update"]}},
    "WorkViews": {"to": ["WorkViewsCalm"], "named": {"All of them, on Tasks": "All of them, on Tasks: 18 more", "Back to the default view": "The board", "The work board": "The board", "Delete": "Delete this view"},
        "panel": {"New view": ["p-wv-form"], "Look at it": ["p-wv-proposed", "p-wv-adopt"], "Support desk": ["p-wv-resident"], "The way to the launch": ["p-wv-timeline"], "Views from the repository": ["p-wv-repository"]}, "state": {"Its other states": ["Its settings", "Open those settings"]}, "data": [r"(api|web|billing|docs)#"]},
    "WorkSpendCapacity": {"to": ["WorkSpendCapacityCalm"]},
    "WorkSetup": {"to": ["WorkSetupCalm", "WorkFirstRunCalm"], "behind": {"Go on": ["Home"]}, "panel": {"Do it by hand": ["p-wsu-services", "p-wsu-first", "p-wsu-viewer", "p-wsu-list"], "I have an API key instead": ["p-wsu-model"]}},
    "WorkFirstRun": {"to": ["WorkFirstRunCalm"], "named": {"Ask": "Send"},
        "state": {"2. What pi may do": ["Fix issues with a label", "Triage new issues", "Review pull requests"], "4. One look, before anything is made": ["Turn it on"],
                  "5. A first task": ["Describe a task in a sentence. pi drafts the issue, you confirm it.", "Write the task", "Fix a bug", "Add tests", "Update dependencies", "Review a pull request", "Write docs"]}},
    "WorkRunTimeline": {"to": ["WorkRunTimelineCalm"], "named": {"All": "One project alone", "Expand": "Each run on its own line"}, "behind": {"A time of your own": ["Show", "Window", "Zoom in", "Zoom out"], "Open run": ["Close"]}, "state": {"Could not read a source": ["Retry"]}, "data": [r"web#"]},
    "WorkDisk": {"to": ["WorkDiskCalm"], "behind": {"mini1": ["Run the doctor"]}, "panel": {"Free space now": ["p-wdk-preview"]}, "state": {"Nothing left to remove": ["Check again"]}},
    # what came as a part of a page, and has no page of its own
    "WorkPlanCredit": {"to": ["WorkSpendCalm", "WorkLoginsCalm", "WorkAutomationEditCalm"], "named": {"Use the included credit when the plan is full": "A plan's extra credit"}, "behind": {"The credit a plan includes": ["Add a credit", "Change"]}, "panel": {"The credit a plan includes": ["p-wpc-set"]}, "state": {"The included credit, in every state": ["Add it", "Change the amount", "Set the count", "Store another key", "Upgrade mini4"]}},
    "WorkSpendViews": {"to": ["WorkSpendSplitCalm", "WorkSpendCapacityCalm", "WorkSpendBreakdownCalm"], "named": {"24h": "24 hours", "History": "All of them"}},
    "WorkQuestions": {"to": ["WorkQuestionsCalm"], "named": {"Submit": "Check and send", "Take pi's suggestions": "Take pi's 2 suggestions", "Type your own": "Something else"},
        "behind": {"Something else": ["This is a question for pi"], "Start": ["At once", "With the billing launch"], "Change these lines": ["Done means: what it means"], "Check and send": ["Send 3 answers", "Check and submit", "Use them for other api tasks too", "Change"], "What is settled": ["Let pi ask again"]},
        "shown": {"What pi checked": ["What pi checked"]}, "state": {"When pi stops by itself": ["Close this task", "Make it smaller", "Merge it now", "One last round", "Send answer", "What it found, twice"], "In every state": ["Stop following"]}, "data": ["api#"]},
    "WorkChain": {"to": ["WorkTaskCalm", "WorkAutomationEditCalm"], "named": {"Open on GitHub": "acme/api#131, on GitHub"}, "state": {"The same part, as it goes on": ["Why it came back"], "Its automation was deleted": ["Pick another automation"], "Repairs, when it holds a secret": ["Off", "On", "Shadow"]}},
    "WorkAssistant": {"to": ["WorkAssistantCalm", "WorkTasksCalm"], "named": {"All": "All projects", "Search tasks": "Search tasks, by number or title"}, "panel": {"Needs you": ["p-wa-board"]}, "data": ["the flaky test list", "battery, .*", "acme/api#"]},
}

# Cards of #1352 that have no calm page, and why. Any other card is drawn calm, or a row above names the page that takes its place. The
# owner asked on 28 Dec whether all pages were checked. They were not: 24 had been counted by their words and then left out.
NO_CALM_PAGE = {
    "WorkMap": "a map of the design, not a page of the console", "WorkIssues": "a list for whoever builds it, not a page of the console",
    "WorkShell": "the frame around every page: each calm page draws it", "WorkLive": "the pill in the top line, and what every page says when a read fails",
    "WorkNeedsYou": "the parts of a request (needs_full.py), which each page with one draws", "WorkAssistantChanges": "the cards inside the Assistant's conversation",
    "WorkPoolMix": "a part of Models and of an automation, drawn for #1683", "WorkPoolPick": "what Use another pool opens, built by #1683",
    "WorkQuietHours": "what Quiet hours opens, drawn for #1693", "WorkSignInAgain": "signing in to a subscription again (signin.py), which Subscriptions, System and a task open, for #1756", "WorkPlanUse": "how full each plan is (planuse.py), which each page with a plan draws, for #1746", "WorkTodo": "the steps of a To do (step_ in needs_full.py), which each page with one draws, for #1743", "WorkSignIn": "one card with one button, before there is a page",
    "WorkIntegrations": "one dialog with one button: what it adds, and what it may reach",
}
