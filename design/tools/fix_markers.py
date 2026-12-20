"""Last build step: put every card in its area group and set its height to the measured page height.
Run after any generator, because generators write their own provisional group and height."""
import re, sys, pathlib
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from shoot import harness
from playwright.sync_api import sync_playwright

from paths import COMPONENTS as ROOT
GROUPS = {
    "Start here": ["WorkMap", "WorkShell", "WorkConfirm", "WorkLive", "WorkNeedsYou", "WorkIssues", "ConceptMap", "SampleStory"],
    "Work": ["WorkHome", "WorkRunTimeline", "WorkBoard", "WorkRequests", "WorkTask", "WorkNewTask", "WorkGoal", "WorkAssistant", "WorkFirstRun", "WorkSetup"],
    "Projects": ["WorkProjects", "WorkProject", "WorkRoadmap", "WorkRoadmapItem", "WorkRoadmapRun", "WorkTimeline", "WorkLists", "WorkViews", "WorkKnowledge", "WorkSkills", "WorkCouncil", "WorkProjectSettings"],
    "Automations": ["WorkAutomations", "WorkEventCheck", "WorkAutomation", "WorkMerging", "WorkAutomationHistory", "WorkAutomationEdit", "WorkResident", "WorkResidentEdit", "WorkWatchLearn", "WorkFlowsMap"],
    "System": ["WorkSystem", "WorkRuns", "WorkRun", "WorkRunLive", "WorkRunActions", "WorkOutcomes", "WorkZeroTouch", "WorkKeptPage", "WorkSandboxes", "WorkFleet", "WorkJobs", "WorkLocks", "WorkNetwork", "WorkHost", "WorkHostSettings", "WorkHostAdd", "WorkHostRetire", "WorkUpgrade", "WorkSpend", "WorkSpendViews", "WorkModels", "WorkModelsEdit"],
    "Settings": ["WorkSettings", "WorkSettingsEdit", "WorkConnectionsEdit", "WorkSecurity", "WorkCredentials", "WorkIntegrations", "WorkSignIn"],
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
    1360: ["WorkSystem", "WorkRuns", "WorkRun", "WorkRunLive", "WorkRunActions", "WorkKeptPage", "WorkSandboxes"],
    1361: ["WorkFleet", "WorkJobs", "WorkHost", "WorkHostSettings", "WorkHostAdd", "WorkHostRetire", "WorkUpgrade", "WorkSpend", "WorkSpendViews", "WorkModels", "WorkModelsEdit"],
    1362: ["WorkSettings", "WorkSettingsEdit", "WorkConnectionsEdit", "WorkSecurity", "WorkSignIn"],
    1363: ["WorkProjects", "WorkProject", "WorkProjectSettings", "WorkRoadmap", "WorkRoadmapItem", "WorkRoadmapRun", "WorkTimeline", "WorkLists"],
    1364: ["WorkAssistant"],
    1365: ["WorkFirstRun", "WorkSetup"],
}
STATUS = {
    "WorkIssues": (PLANNED, "#1352. Every open issue and the card that draws it, for the one layout the owner decided on 9 Dec."),
    **{n: (PLANNED, f"#{i}. Its build issue, part of #1352: the one layout the owner decided on 9 Dec. Built from this card, light and dark.") for i, ns in BUILD_1352.items() for n in ns},
    "WorkLive": (BUILT, "Built by #1356, part of #1352: every page's writes and live states, in the one shell."),
    "WorkConfirm": (BUILT, "Built by #1356, part of #1352: every page's writes, in the one shell. What it says a run with No limit holds waits for #1456."),
    "WorkNeedsYou": (BUILT, "Built by #1356, part of #1352: the Needs you item, drawn in Home's Needs you, its images by #1405; the board and a task's page show its other two sizes with #1357; a To do by #1470, on an issue and a pull request."),
    "WorkProjectSettings": (PLANNED, "#1363. Its build issue, part of #1352: the one layout the owner decided on 9 Dec. Its Council (#1242) and what a project opts out of (#1309) are built on today's project page; switching to decide waits for #1241."),
    "WorkAutomations": (BUILT, "Built by #1359, part of #1352: every kind in one list, each in one sentence, what waits on each (#1462), what never takes effect (#1325), the week and the starters with Applied, Upgrade, Roll back and Undo and each starter's own page with Apply a starter and its upgrade (#1324)."),
    "WorkAutomationEdit": (BUILT, "Built by #1359, part of #1352: New automation for each kind and an automation's Edit tab, every part a line that opens in place, one preview and one Confirm, its refusals under their fields, and No limit with what still stops a run (#1456). The watch and learning forms wait for #1359's next part, its chain's review for #1310, May reach for #1416 and machine labels for #1321."),
    "WorkWatchLearn": (BUILT, "Built by #1359, part of #1352: Watch, a rule's board, and every dispatcher, one in shadow and one in steps with Pause, Resume and Cancel. What a dispatcher proposes waits for #1268, a tile in its place; New automation with Learning for #1359's forms."),
    "WorkResident": (BUILT, "Built by #1359, part of #1352: an always-on automation's page, its Overview, Messages, Edit and History tabs, and by #1462: its To do, on a page of version 2. Its log on another machine is read there, asked of that machine's worker (#1359)."),
    "WorkResidentEdit": (BUILT, "Built by #1359, part of #1352: an always-on automation's Edit tab in eight groups with the change beside them, New always-on automation and the list with Needs a look, Resume and Restart."),
    "WorkAutomation": (BUILT, "Built by #1359, part of #1352: one automation's page, its Overview, Tasks and Merging tabs, with Copy the triggers file on a held schedule (#1359) and its chain's counts by #1310. A review on any automation waits for #1310's next part, Delivered for #1308 and What its jobs hold for #1311 and #1320."),
    "WorkAutomationHistory": (BUILT, "Built by #1359, part of #1352: an automation's History tab, its day and runs, what waits, how it starts, a schedule's hours and Fire now, a one-shot and a command, what its jobs get on each machine and Delete, whose preview cancels the tasks in line. Fire now on another machine's schedule is asked of that machine's worker (#1359); a deleted automation's lines pasted on New automation wait for #1456."),
    "WorkAssistant": (PLANNED, "#1364. Its build issue, part of #1352: the one layout the owner decided on 9 Dec. Its change of a council's mandate is built in today's fleet chat by #1242."),
    "WorkFlowsMap": (BUILT, "Built by #1359, part of #1352: Automations > Map, as a map and as a list, with its key, the selected rule's side card, what it finds and what it does not draw, money of the same 30 days as its runs; Spend's Flows map opens it. The machine a folder is on is not read yet."),
    "WorkEventCheck": (BUILT, "Built by #1359, part of #1352: which automation an event would start and why not the others, what its task would meet now and what never takes effect, and a whole triggers file checked as pi-dispatch triggers check checks it. Branch protection is asked when a run starts: the console asks no forge."),
    "WorkShell": (BUILT, "Built by #1356, part of #1352: the one shell every page is drawn in, its sidebar, top bar and head; its status marks and the ? of a card head by #1325."),
    "WorkMap": (BUILT, "Built by #1356, part of #1352: every page's address, the old addresses that move to it, and Fewer words."),
    "WorkRunTimeline": (BUILT, "Built by #1356, part of #1352: the run timeline as a page of its own, from Home."),
    "WorkSkills": (BUILT, "Built by #1355, part of #1352: a project's Skills page. Its line for a task names that task's page (#1357)."),
    "WorkHome": (BUILT, "Built by #1356, part of #1352: Home at /. The composer takes a sentence to New task, where pi can draft it (#1358); pi suggests waits for #1314, #1268 and #1313, the merged bars for #1308, a plan's date for #1310. A To do by #1470."),
    "WorkBoard": (BUILT, "Built by #1357, part of #1352: Tasks as a board and a list, with one task open beside it. A change in two repositories waits for #1319, what a second agent found for #1310. A To do by #1470."),
    "WorkNewTask": (BUILT, "Built by #1358, part of #1352: New task by hand or from pi's draft, on a forge or on a folder of the project; a goal by #1310 (WorkGoal); No limit waits for #1456."),
    "WorkCouncil": (BUILT, "Built by #1240, part of #1352: a project's council and its latest ones, with Decide now. Settled is decide mode's (#1241)."),
    "WorkRequests": (BUILT, "Built by #1357, part of #1352: Tasks' Needs you, at the address the Parked inbox had, and by #1240: what a council holds and would have settled. A To do by #1470. One that decides by itself waits for #1241."),
    "WorkTask": (BUILT, "Built by #1357 with #1239 and #1355, part of #1352: a task's page with its request in full, every way to answer and Withdraw, and the answer rule's page; and by #1240: what its project's council made of the request; and by #1470: a To do, its steps, its report and the day it waits for."),
    "WorkZeroTouch": (PLANNED, "#1314. Zero touch, in the one layout of #1352."),
    "WorkLocks": (PLANNED, "#1394. Named locks, in the one layout of #1352."),
    "WorkNetwork": (PLANNED, "#1416. What the egress proxy refused, and the lists for everyone, a project and an automation, in the one layout of #1352."),
    "WorkMerging": (PLANNED, "#1315. Merge grants by risk class, in the one layout of #1352."),
    "WorkKnowledge": (PLANNED, "#1317. Project knowledge, in the one layout of #1352."),
    "WorkViews": (PLANNED, "#1328. Project views, in the one layout of #1352."),
    "WorkIntegrations": (PLANNED, "#1323. An integration in one Confirm, in the one layout of #1352."),
    "WorkCredentials": (PLANNED, "#1311. What jobs hold, in the one layout of #1352."),
    "WorkOutcomes": (PLANNED, "#1308. Run outcomes and #1327's delivered work, in the one layout of #1352."),
    "WorkGoal": (BUILT, "Built by #1310, part of #1352: a goal as several tasks in New task, its plan's page with Close plan, the plan on the Roadmap, and drive waiting for what a task needs. Home's date of a plan waits for a later part."),
    "SetupScreen": (BUILT, "Built by PR #784 (#774). Bounded local setup; browser GitHub App creation remains open."),
    "RunsScreen": (BUILT, "In main since #746."), "RunsPhone": (BUILT, "In main since #746."),
    **{n: (BUILT, "Built by #747; managed forks added by #648. Watch remains separate work.") for n in ["RunSandboxed", "RunChatStates"]},
    **{n: (BUILT, "Built by #747; managed forks added by #648; the short link beside the id added by #882. Watch remains separate work.") for n in ["RunLive", "RunEnded", "RunRefused",
                                                      "RunParked", "RunRecovered", "RunViewer"]},
    **{n: (BUILT, "Built by #748, Fleet with host and venue detail.") for n in ["FleetScreen", "FleetPartPaused", "HostDetail", "VenueDetail"]},
    **{n: (BUILT, "Built by #749, Spend as five views.") for n in ["SpendScreen", "SpendBudgetSplit", "SpendCapacity", "SpendBreakdown",
                                              "SpendPhone"]},
    "TriggerDetail": (BUILT, "Built by #767 (#750). Its refused-job rows in Before you change it by #1135."), "TriggerEditor": (BUILT, "Built by #767 (#750)."), "ConfigScreen": (BUILT, "Built by #767 (#750)."),
    **{n: (BUILT, "Built by #751, Secrets, Connections and project detail.") for n in ["SecretsScreen", "ConnectionsScreen", "ProjectDetail"]},
    "ConnectionsScreen": (BUILT, "Built by #751; provider API key management added by PR #784 (#774); hook run display added by #775."),
    "RunLoaded": (BUILT, "Built by #800, part 1; the short link beside the id added by #882."), "ProjectLoads": (BUILT, "Built by #800, part 1."),
    "LoadedStates": (BUILT, "Built by #800: a run, a sandbox, the Runs list and, under each row of What its jobs get, a trigger."),
    **{n: (BUILT, "Built by #800, parts 2 and 3: what a trigger's jobs get on each host, each extension and its tools among it, changed in place by a person, with one preview; no tool reaches this action.") for n in ["TriggerEnvironment", "TriggerEnvironmentChange"]},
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
    "StarterApply": (BUILT, "Built by #1193: nine starters, applied in one Confirm and undone in one, from this release, a folder or a pinned repository."),
    "DispatcherShadow": (BUILT, "Built by #1097. Watch rules in, a fresh decision per admitted event, a journal with proof; shadow mode, nothing started."),
    "ProjectsScreen": (BUILT, "Built by #1259 (#1257, decided 6 Dec); its roadmap and council parts come with #1254 and #1242."),
    "ProjectHome": (BUILT, "Built by #1259 (#1257, decided 6 Dec); its roadmap and council parts come with #1254 and #1242."),
    "RoadmapGantt": (BUILT, "Built by #1254, the Timeline view: every item as a bar, its dependencies as arrows and what holds it, drawn with the console's timeline library; the stuck list and a goal date's path come later."),
    "ProjectsTimeline": (BUILT, "Built by #1254: every project's roadmap on one timeline, arrows across projects and what holds each item; a central list's header row since the lists' console half (after #1332); the parked and blocked lists and a goal's path come later."),
    "RoadmapLists": (BUILT, "Built by the central lists' console half (after #1332): every list, its board with the Move menu, drag and Undo, a project that left it, what it says and what changed; the fleet chat's list tools come later."),
    "RoadmapPage": (BUILT, "Built by #1254, the Roadmap tab: the lanes, pins, what waits for you, the goals and settings; drive, Update now and the timeline come with its later parts."),
    "RoadmapUpdate": (PROPOSED, "#1254. A roadmap per project, kept by an AI flow; pi-dispatch supplies the facts, judges the plan and can drive runs from it."),
    "RoadmapSettings": (BUILT, "Built by #1254, the Roadmap tab: the lanes, pins, what waits for you, the goals and settings; drive, Update now and the timeline come with its later parts."),
    "RoadmapContract": (PROPOSED, "#1254. A roadmap per project, kept by an AI flow; pi-dispatch supplies the facts, judges the plan and can drive runs from it."),
    "RoadmapPhone": (BUILT, "Built by #1254, the Roadmap tab: the lanes, pins, what waits for you, the goals and settings; drive, Update now and the timeline come with its later parts."),
    "RoadmapStates": (BUILT, "Built by #1254, the Roadmap tab: the lanes, pins, what waits for you, the goals and settings; drive, Update now and the timeline come with its later parts."),
    "DispatcherWorkflow": (BUILT, "Built by #789. Waits for a time or an event between fresh, budgeted step jobs; its checkpoint text is never shown."),
    **{n: (BUILT, "Built by #834. Shadow mode records what the gate would do; merge mode merges with a host-only merge identity once every condition holds.") for n in ["TriggerMergeGrant", "RunMergeGate"]},
    "ModelsScreen": (BUILT, "#780. Scoped roles, fallbacks, cooldowns and retained canaries (#773)."),
    "ModelPoolChecks": (BUILT, "Built by #1108. A free key read where the provider has one, a paid one-call check behind its preview otherwise."),
    "WatchScreen": (BUILT, "Built by #735: compact retained source, rule and finding view."), "WatchBoard": (BUILT, "Built by #743: retained trace, classifier totals and operator-adopted inert board; live projections remain future work."),
    "DispatchersScreen": (PROPOSED, "#776, specs only. A resident decision container for dispatchers and forge starts are rejected; long LLM runs are deferred. Residents for operator code are a separate kind (#1136). The first build is #1097, in shadow mode."),
    "DispatcherScreen": (PROPOSED, "#776, specs only. Fresh decision containers and local read-only starts; adopting proposals always needs a person. The first build is #1097, in shadow mode."),
    # Residents were the first use of DECIDE, then Planned while #1136 was built in five parts; the console is the last.
    # #1167 built the resident page with its living page first (#1164, #1166) and its Pages card (#1162), and the calmer tab.
    "ResidentPage": (BUILT, "Built by PR #1174 (#1167): its living page first (#1164), its questions (#1166) and its Pages card (#1162), the rest one line per kind or folded."),
    "ResidentPageStates": (BUILT, "Built by PR #1174 (#1167): the living page's states (#1164), an answer and Parked (#1166)."),
    "ResidentPageFlow": (PROPOSED, "#1164 and #1166: from page.json to an answer in /inbox (tracking: #1160)."),
    "ResidentsCompact": (BUILT, "Built by PR #1174 (#1167): one summary line, each fact once, the exchange pair drawn as a pair, the rest folded."),
    # #1168 built Overview's Residents card, one chip per resident.
    **{n: (BUILT, "#1136: the Residents tab of Fleet and one resident's page, with Pause, and Resume after Confirm. The entry stays read-only. Calmer since PR #1174 (#1167).") for n in ["ResidentsScreen", "ResidentDetail", "ResidentsViewer", "ResidentsPhone"]},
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
