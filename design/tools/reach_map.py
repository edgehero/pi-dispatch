"""Where each function of an old page is on the page that takes its place. reach.py reads it and says what it means.

to: the new cards, the page first. named: it has another name there. behind: one press behind something that is on the page. state: on
the page only in that state, which the card draws. shown: it was behind a press and now stands open on the page. data: names that are
only the sample's, and no function."""
AGENTS = r"triage|ops-desk|docs-bot|inbox-desk|labeler|lint-desk|release-desk|release-watch|infra-dispatch|shop-5xx|deploys"
AUTOS = r"triage new api issues|fix (api|billing|frontend) issues(, merging)?|answer @pi in comments|write the release notes|review (merge requests|api pull requests)|(api|web) (roadmap|council)|docs nightly|tidy the site folder|weekly report"
# the goal's six decisions stood open on two pages, each with its choices
CHOICES = ["Show 2 more", "Bill it", "Charge from day one", "Free until March", "In the app", "Ops does each one", "Start clean", "The partner's desk", "Type your own", "Us, by mail", "No date yet", "Charge for exports at launch, or later?", "Do we bill for work done before the launch?", "How do refunds go at first?", "Who answers customers in the first week?"]

REACH = {
}

# Cards of #1352 that have no calm page, and why. Any other card is drawn calm, or a row above names the page that takes its place. The
# owner asked on 28 Dec whether all pages were checked. They were not: 24 had been counted by their words and then left out.
NO_CALM_PAGE = {
    "WorkModels": "Models in full, behind a line of Models (WorkPools): every pool, model and wait in numbers",
    "WorkPlanCredit": "the credit a plan includes, a part of Spend, Subscriptions, Capacity, a run and an automation: each calm page draws it where it stands",
    "WorkChain": "the steps of a task, a part of its page (WorkTaskCalm), in every state", "WorkAssistant": "the Assistant beside a page, which is no page: its own is WorkAssistantCalm",
    "WorkMap": "a map of the design, not a page of the console", "WorkIssues": "a list for whoever builds it, not a page of the console",
    "WorkShell": "the frame around every page: each calm page draws it", "WorkLive": "the pill in the top line, and what every page says when a read fails",
    "WorkNeedsYou": "the parts of a request (needs_full.py), which each page with one draws", "WorkAssistantChanges": "the cards inside the Assistant's conversation",
    "WorkPoolMix": "a part of Models and of an automation, drawn for #1683", "WorkPoolPick": "what Use another pool opens, built by #1683",
    "WorkQuietHours": "what Quiet hours opens, drawn for #1693", "WorkOnlyLogin": "which logins may pay for some work, on Subscriptions, a project's Settings and an automation's Edit tab, for #1778", "WorkSignInAgain": "signing in to a subscription again (signin.py), which Subscriptions, System and a task open, for #1756", "WorkAgentTask": "an agent other than pi on a task and beside the rest of pi-dispatch, which a task, a run and Outcomes show, for #1778 and #1320", "WorkModelAgent": "which agent runs a model, which Models, an automation, a pool, a run and Fleet show, for #1778 and #1320", "WorkPlanUse": "how full each plan is (planuse.py), which each page with a plan draws, for #1746", "WorkTodo": "the steps of a To do (step_ in needs_full.py), which each page with one draws, for #1743", "WorkSignIn": "one card with one button, before there is a page",
}
