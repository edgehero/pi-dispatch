"""Last build step: put every card in its area group and set its height to the measured page height.
Run after any generator, because generators write their own provisional group and height."""
import re, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from shoot import harness
from playwright.sync_api import sync_playwright

from paths import COMPONENTS as ROOT
GROUPS = {
    "Start here": ["WorkMap", "WorkShell", "WorkConfirm", "WorkLive", "WorkNeedsYou", "WorkIssues", "ConceptMap", "SampleStory"],
    "Work": ["WorkHome", "WorkRunTimeline", "WorkBoard", "WorkRequests", "WorkTask", "WorkChain", "WorkQuestions", "WorkDecisions", "WorkApproveChange", "WorkFault", "WorkNewTask", "WorkGoal", "WorkAssistant", "WorkFirstRun", "WorkSetup"],
    "Projects": ["WorkProjects", "WorkProject", "WorkAfterMerge", "WorkRoadmap", "WorkRoadmapItem", "WorkRoadmapRun", "WorkTimeline", "WorkLists", "WorkViews", "WorkKnowledge", "WorkSkills", "WorkCouncil", "WorkProjectSettings"],
    "Automations": ["WorkAutomations", "WorkEventCheck", "WorkAutomation", "WorkMerging", "WorkAutomationHistory", "WorkAutomationEdit", "WorkResident", "WorkResidentEdit", "WorkWatchLearn", "WorkFlowsMap"],
    "System": ["WorkSystem", "WorkRuns", "WorkRun", "WorkRunLive", "WorkRunActions", "WorkOutcomes", "WorkZeroTouch", "WorkKeptPages", "WorkKeptPage", "WorkSandboxes", "WorkFleet", "WorkJobs", "WorkLocks", "WorkNetwork", "WorkHost", "WorkDisk", "WorkHostSettings", "WorkHostAdd", "WorkHostRetire", "WorkUpgrade", "WorkSpend", "WorkSpendViews", "WorkModels", "WorkModelsEdit"],
    "Settings": ["WorkSettings", "WorkSettingsEdit", "WorkConnectionsEdit", "WorkMcpSignIn", "WorkSecurity", "WorkAuditLog", "WorkCredentials", "WorkIntegrations", "WorkSignIn"],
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
    1361: ["WorkFleet", "WorkJobs", "WorkHost", "WorkHostSettings", "WorkHostAdd", "WorkHostRetire", "WorkUpgrade", "WorkSpend", "WorkSpendViews", "WorkModels", "WorkModelsEdit"],
    1362: ["WorkSettings", "WorkSettingsEdit", "WorkConnectionsEdit", "WorkSecurity", "WorkSignIn"],
    1363: ["WorkProjects", "WorkProject", "WorkProjectSettings", "WorkRoadmap", "WorkRoadmapItem", "WorkRoadmapRun", "WorkTimeline", "WorkLists"],
    1364: ["WorkAssistant"],
    1365: ["WorkFirstRun", "WorkSetup"],
}
STATUS = {
    "WorkIssues": (PLANNED, "#1352. Every open issue and the card that draws it, for the one layout the owner decided on 9 Dec."),
    **{n: (PLANNED, f"#{i}. Its build issue, part of #1352: the one layout the owner decided on 9 Dec. Built from this card, light and dark.") for i, ns in BUILD_1352.items() for n in ns},
    "WorkMcpSignIn": (BUILT, "Built by #1264, on today's Connections page and an automation's What its jobs get. Adding a server with one click is #1323's, the new Settings page #1362's."),
    "WorkLive": (BUILT, "Built by #1356, part of #1352: every page's writes and live states, in the one shell."),
    "WorkConfirm": (BUILT, "Built by #1356, part of #1352: every page's writes, in the one shell. What it says a run with No limit holds waits for #1456."),
    "WorkNeedsYou": (BUILT, "Built by #1356, part of #1352: the Needs you item, drawn in Home's Needs you, its images by #1405; the board and a task's page show its other two sizes with #1357; a To do by #1470, on an issue and a pull request."),
    "WorkProjectSettings": (PLANNED, "#1363. Its build issue, part of #1352: the one layout the owner decided on 9 Dec. Its Council (#1242) and what a project opts out of (#1309) are built on today's project page; switching to decide waits for #1241."),
    "WorkAutomations": (BUILT, "Built by #1359, part of #1352: every kind in one list, each in one sentence, what waits on each (#1462), what never takes effect (#1325), the week and the starters with Applied, Upgrade, Roll back and Undo and each starter's own page with Apply a starter and its upgrade (#1324)."),
    "WorkAutomationEdit": (BUILT, "Built by #1359, part of #1352: New automation for each kind and an automation's Edit tab, every part a line that opens in place, one preview and one Confirm, its refusals under their fields, and No limit with what still stops a run (#1456), and a watch and a learning automation as forms. Its chain's review of its own by #1310. May reach waits for #1416 and machine labels for #1321."),
    "WorkWatchLearn": (BUILT, "Built by #1359, part of #1352: Watch, a rule's board, and every dispatcher, one in shadow and one in steps with Pause, Resume and Cancel. Change and Add open the watch and learning forms. What a dispatcher proposes waits for #1268, a tile in its place."),
    "WorkResident": (BUILT, "Built by #1359, part of #1352: an always-on automation's page, its Overview, Messages, Edit and History tabs, and by #1462: its To do, on a page of version 2. Its log on another machine is read there, asked of that machine's worker (#1359)."),
    "WorkResidentEdit": (BUILT, "Built by #1359, part of #1352: an always-on automation's Edit tab in eight groups with the change beside them, New always-on automation and the list with Needs a look, Resume and Restart."),
    "WorkAutomation": (BUILT, "Built by #1359, part of #1352: one automation's page, its Overview, Tasks and Merging tabs, with Copy the triggers file on a held schedule (#1359) and its chain's counts and a review on any automation by #1310. Delivered waits for #1308 and What its jobs hold for #1311 and #1320."),
    "WorkAutomationHistory": (BUILT, "Built by #1359, part of #1352: an automation's History tab, its day and runs, what waits, how it starts, a schedule's hours and Fire now, a one-shot and a command, what its jobs get on each machine and Delete, whose preview cancels the tasks in line. Fire now on another machine's schedule is asked of that machine's worker (#1359); a deleted automation's lines are pasted back on New automation."),
    "WorkAssistant": (PLANNED, "#1364. Its build issue, part of #1352: the one layout the owner decided on 9 Dec. Its change of a council's mandate is built in today's fleet chat by #1242."),
    "WorkFlowsMap": (BUILT, "Built by #1359, part of #1352: Automations > Map, as a map and as a list, with its key, the selected rule's side card, what it finds and what it does not draw, money of the same 30 days as its runs; Spend's Flows map opens it. The machine a folder is on is not read yet."),
    "WorkEventCheck": (BUILT, "Built by #1359, part of #1352: which automation an event would start and why not the others, what its task would meet now and what never takes effect, and a whole triggers file checked as pi-dispatch triggers check checks it. Branch protection is asked when a run starts: the console asks no forge."),
    "WorkShell": (BUILT, "Built by #1356, part of #1352: the one shell every page is drawn in, its sidebar, top bar and head; its status marks and the ? of a card head by #1325; the projects, the health dot and the one search by #1449."),
    "WorkMap": (BUILT, "Built by #1356, part of #1352: every page's address, the old addresses that move to it, and Fewer words."),
    "WorkRunTimeline": (BUILT, "Built by #1356, part of #1352: the run timeline as a page of its own, from Home."),
    "WorkSkills": (BUILT, "Built by #1355, part of #1352: a project's Skills page. Its line for a task names that task's page (#1357)."),
    "WorkHome": (BUILT, "Built by #1356, part of #1352: Home at /. The composer takes a sentence to New task, where pi can draft it (#1358); pi suggests waits for #1314, #1268 and #1313, the merged bars for #1308, a plan's date for #1310. A To do by #1470."),
    "WorkBoard": (BUILT, "Built by #1357, part of #1352: Tasks as a board and a list, with one task open beside it. A change in two repositories waits for #1319. What a second agent found by #1310, a To do by #1470, the search by #1449."),
    "WorkNewTask": (BUILT, "Built by #1358, part of #1352: New task by hand or from pi's draft, on a forge or on a folder of the project; a goal by #1310 (WorkGoal); No limit waits for #1456."),
    "WorkCouncil": (BUILT, "Built by #1240, part of #1352: a project's council and its latest ones, with Decide now. Settled is decide mode's (#1241)."),
    "WorkRequests": (BUILT, "Built by #1357, part of #1352: Tasks' Needs you, at the address the Parked inbox had, and by #1240: what a council holds and would have settled. A To do by #1470. One that decides by itself waits for #1241."),
    "WorkTask": (BUILT, "Built by #1357 with #1239 and #1355, part of #1352: a task's page with its request in full, every way to answer and Withdraw, and the answer rule's page; and by #1240: what its project's council made of the request; and by #1470: a To do, its steps, its report and the day it waits for."),
    "WorkZeroTouch": (BUILT, "Built by #1360, part of #1352: Zero touch in the one layout, over the facts of #777. A sentence pi drafts, the room left for it, trying it on kept runs and the verdicts worse and unknown wait for #1314."),
    "WorkRuns": (BUILT, "Built by #1360, part of #1352: Runs in the one layout, its filters, the last 24 hours, every attempt with its status mark, and the questions runs keep asking. Delivered waits for #1308, the drafted sentence for #1314."),
    "WorkKeptPages": (BUILT, "Built by #1360 (#1271), part of #1352: every page and file a run or an always-on automation kept, read from each machine that is up, and each machine that was not read named."),
    "WorkKeptPage": (BUILT, "Built by #1360, part of #1352: a kept page in its sealed frame, what its buttons may ask, pinning, what is kept with it and every state around it."),
    "WorkRun": (BUILT, "Built by #1360, part of #1352: an attempt that has ended, its task's work and its review, what pi did, what the agent could read, the files it kept, and what it cost, ran under and loaded folded beside it, with its raw log on the machine that captured it. The change and first pass wait for #1308, the forge token's reach for #1311."),
    "WorkRunLive": (BUILT, "Built by #1360, part of #1352: a run at work, in line, asking, answered, recovering or refused, each with its one sentence and its one action, its live view, its merge gate, its workspace and what a viewer reads. A paused run waits for #1567."),
    "WorkSandboxes": (BUILT, "Built by #1360, part of #1352: kept workspaces, one opened with its facts and a port to publish, a fresh one, the shells open now and how one opens. The paused sandboxes wait for #1567."),
    "WorkSystem": (BUILT, "Built by #1360, part of #1352: the machinery on one page, every problem Home counts with its fix, the machines, the line with what is scheduled next, every limit with the soft hold, and Pause everything."),
    "WorkLocks": (PLANNED, "#1394. Named locks, in the one layout of #1352."),
    "WorkDecisions": (PLANNED, "#1573. The decisions a goal waits for first on Home, and Needs you in three kinds. Its parts move into WorkHome, WorkNeedsYou and WorkRoadmap when it is built."),
    "WorkChain": (PLANNED, "#1568. Where a task is, on its own page, with a follow-up beside a secret (#1569) and a task whose automation went while it waited (#1542), in the one layout of #1352."),
    "WorkDisk": (PLANNED, "#1422. What fills a machine's disk and what pi-dispatch does before it is full, in the one layout of #1352."),
    "WorkAuditLog": (PLANNED, "#1382. What people and always-on automations did, from every machine, in one list, in the one layout of #1352."),
    "WorkFault": (PLANNED, "#1580. One request when several runs stop for the same cause, in the one layout of #1352."),
    "WorkAfterMerge": (PLANNED, "#1581. Whether main still works after a merge, what waits while it does not, and who fixes it, in the one layout of #1352."),
    "WorkApproveChange": (PLANNED, "#1571. A change to a protected file, approved and applied in one press, in the one layout of #1352."),
    "WorkQuestions": (PLANNED, "#1567 and #1568. The paused sandbox and answers for a project's other tasks, in the one layout of #1352. Its set of questions is built on a task's page by #1566, and what is settled, Done means and how a task ends there by #1568."),
    "WorkNetwork": (PLANNED, "#1416. What the egress proxy refused, and the lists for everyone, a project and an automation, in the one layout of #1352."),
    "WorkMerging": (PLANNED, "#1315. Merge grants by risk class, in the one layout of #1352."),
    "WorkKnowledge": (PLANNED, "#1317. Project knowledge, in the one layout of #1352."),
    "WorkViews": (PLANNED, "#1328. Project views, in the one layout of #1352."),
    "WorkIntegrations": (PLANNED, "#1323. An integration in one Confirm, in the one layout of #1352."),
    "WorkCredentials": (PLANNED, "#1311. What jobs hold, in the one layout of #1352."),
    "WorkOutcomes": (PLANNED, "#1308. Run outcomes and #1327's delivered work, with the week's result first (#1572), in the one layout of #1352."),
    "WorkRoadmapItem": (BUILT, "Built by #1363, part of #1352: one roadmap item's page, its lane and why with Pin and Move, its parent and parts, what it waits on and holds up, what it may cost and cost so far, its history, and the work on no lane with Add by reference and Make a new item."),
    "WorkRoadmap": (BUILT, "Built by #1363, part of #1352: a project's Roadmap tab, its goals, lanes, a plan, what waits for you, what changed, how it is kept as controls and its timeline. The goal's slack and path wait for #1308; Last update opens WorkRoadmapRun."),
    "WorkRoadmapRun": (BUILT, "Built by #1363, part of #1352: the newest update of a project's roadmap, what it read, each change with its reason and result, the checks in the judge's order and every state the roadmap can be in. An older update's snapshot and plan are not kept."),
    "WorkTimeline": (BUILT, "Built by #1363, part of #1352: Projects > Timeline, every project on one timeline with each central list's band and Done, what needs you with what each holds up and Decide, what is blocked and for how long, the project filter and Only what is blocked or parked. A goal's date, its path and slack wait for #1308 and a date of their own."),
    "WorkLists": (BUILT, "Built by #1363, part of #1352: Projects > Lists, every list across projects, the chosen list's four lanes with Move and drag, what changed and who may move its items, with Add, Change and Delete a list."),
    "WorkGoal": (BUILT, "Built by #1310, part of #1352: a goal as several tasks in New task, its plan's page with Close plan, the plan on the Roadmap, and drive waiting for what a task needs. Home's date of a plan waits for a later part."),
    "SetupScreen": (BUILT, "Built by PR #784 (#774). Bounded local setup; browser GitHub App creation remains open."),
    "RunsScreen": (BUILT, "In main since #746."), "RunsPhone": (BUILT, "In main since #746."),
    **{n: (BUILT, "Built by #747; managed forks added by #648. Watch remains separate work.") for n in ["RunSandboxed", "RunChatStates"]},
    **{n: (BUILT, "Built by #747; managed forks added by #648; the short link beside the id added by #882. Watch remains separate work.") for n in ["RunLive", "RunEnded", "RunRefused",
                                                      "RunParked", "RunRecovered", "RunViewer"]},
    **{n: (BUILT, "Built by #748, Fleet with host and venue detail.") for n in ["FleetScreen", "FleetPartPaused", "HostDetail", "VenueDetail"]},
    **{n: (BUILT, "Built by #749, Spend as five views.") for n in ["SpendScreen", "SpendBudgetSplit", "SpendCapacity", "SpendBreakdown",
                                              "SpendPhone"]},
    "ConfigScreen": (BUILT, "Built by #767 (#750)."),
    **{n: (BUILT, "Built by #751, Secrets, Connections and project detail.") for n in ["SecretsScreen", "ConnectionsScreen", "ProjectDetail"]},
    "ConnectionsScreen": (BUILT, "Built by #751; provider API key management added by PR #784 (#774); hook run display added by #775."),
    "RunLoaded": (BUILT, "Built by #800, part 1; the short link beside the id added by #882."), "ProjectLoads": (BUILT, "Built by #800, part 1."),
    "LoadedStates": (BUILT, "Built by #800: a run, a sandbox, the Runs list and, under each row of What its jobs get, a trigger."),
    "UpdatesScreen": (BUILT, "Built by #796 (PR #790). Prepared by pi-dispatch, adopted by a person: nothing a job runs updates by itself."),
    "DevicesScreen": (BUILT, "Built by #849. A browser is remembered only when a person asks, and this page is where that is seen and undone."),
    **{n: (BUILT, "In main since #742.") for n in ["SignIn", "AccessStates", "AuditScreen", "ErrorPage"]},
    "ForkRun": (BUILT, "Built by #648, managed fork controls on the run page; the short link beside the id added by #882."),
    "ArtifactStates": (BUILT, "Built by #1192: pin and unpin previews, Pin beside each kept file, the frame's states and a page's messages."),
    "ArtifactPage": (BUILT, "Built by #1192: a kept page inside the console, its scripts sealed twice, its buttons into the console's own previews, and Pin to Overview."),
    "ArtifactButtonPreview": (BUILT, "Built by #1192: a page's button opens that action's own preview, naming the page; Confirm is ready a second later; the audit row says which page asked."),
    "FleetChatSidebar": (BUILT, "Built by #1191: docked on the right of every page for an operator where a fleet chat is declared, open by default, the page as context; Close leaves a rail, and since #1221 the rail counts the approvals waiting."),
    "FleetChatOverlay": (BUILT, "Built by #1191: the same conversation over the page, the page dimmed beneath; Escape returns to the sidebar. Questions as buttons come with setup's chat (#1193)."),
    "FleetChat": (BUILT, "Built by #1191: the page at /chat, its answers streamed through the AI SDK's chat state, each change waiting for you a card. The top bar's button, suggestions and setup's login remain open."),
    "FleetChatConfirm": (BUILT, "Built by #1191: a card opens the action's own preview in your session, named as asked by the fleet chat; the audit row names the person and the conversation. #1292 builds the answer card."),
    "FleetChatStates": (BUILT, "Built by #1191: the fleet chat's states on its page and its resident panel. A model login's states come with its subscription sign-in."),
    "FleetChatEngine": (BUILT, "Built by #1191: how it is built is docs/fleet-chat.md's; the page draws it in a line."),
    **{n: (PROPOSED, "#1193. A model login first, then the fleet chat sets up the rest; starters applied with your own models in one approval. Built instead as Setup's Setting up panel and each starter's page.") for n in ["SetupLogin", "SetupChat", "SetupQuestions", "SetupReady"]},
    "ProjectsScreen": (BUILT, "Built by #1259 (#1257, decided 6 Dec); its roadmap and council parts come with #1254 and #1242."),
    "ProjectHome": (BUILT, "Built by #1259 (#1257, decided 6 Dec); its roadmap and council parts come with #1254 and #1242."),
    **{n: (BUILT, "Built by #834. Shadow mode records what the gate would do; merge mode merges with a host-only merge identity once every condition holds.") for n in ["RunMergeGate"]},
    "ModelsScreen": (BUILT, "#780. Scoped roles, fallbacks, cooldowns and retained canaries (#773)."),
    "ModelPoolChecks": (BUILT, "Built by #1108. A free key read where the provider has one, a paid one-call check behind its preview otherwise."),
    "SandboxesScreen": (BUILT, "Built by #771. Separate gateway attachment added by #754, off by default."),
    "SandboxWorkbench": (BUILT, "Built by #754, #792 and #793. Maintained-library tabs, splits and read-only watches."),
    "SandboxTerminal": (BUILT, "Built by #754, on its own gateway hostname. Attaches to an existing shell only."),
    **{n: (BUILT, "Built by #793 in PR #790. Run workspace states and confirmed next steps; no browser container start.") for n in ["RunWorkspaceStates"]},
    "RunWorkspace": (BUILT, "Built by #793 in PR #790, the short link beside the id added by #882. Run workspace states and confirmed next steps; no browser container start."),
    "SandboxTerminalRun": (BUILT, "Built by #793 and #792, per-pane run context and consent in the workbench."),
    "SandboxWatch": (BUILT, "Built by #792, one driver and at most three consented read-only watchers."),
    "SandboxGatewaySignIn": (BUILT, "Built by #754. Same-session fresh operator sign-in, one attachment, 60 seconds."),
    "SandboxGatewayStates": (BUILT, "Built by #754. Refusals, session and connection loss, and native fallback."),
    "ZeroTouchScreen": (BUILT, "Built by #777, fleet-wide touch accounting and cause-linked fixes."), "ZeroTouchViewer": (BUILT, "Built by #777, as a viewer sees it."),
    "ZeroTouchPhone": (BUILT, "Built by #777, on a phone."),
    "RunLivePhone": (BUILT, "Built by #747, the run page on a phone; the short link beside the id added by #882."),
    "FleetPhone": (BUILT, "Built by #748, on a phone."), "FleetViewer": (BUILT, "Built by #748. As a viewer sees it."),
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
print("design/system/README.md: the groups table is written")
