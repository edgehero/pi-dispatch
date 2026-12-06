"""The console's structure (#1257), proposed: every page in one of eight sections, each answering one question, with
projects and automation given homes of their own.

Cards:
- ConsoleMap: the console today beside the proposal, and every page that moves, with its address.
- ConsoleNav: the proposed bar and each section's tabs.
- ProjectsScreen: the Projects section: every project at a glance, and the fleet's timeline as its second tab.
- ProjectHome: one project's Overview: goals and the path to a goal date, Now, what waits for you, runs, spend, council.
- AutomationScreen: the Automation section: everything that starts work on its own, in one list.

The proposed shell draws its own bar (NAV2): pulse's NAV is the built console's, and stays until #1257 is decided."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS
from gen_roadmaps import CSS as RM_CSS, GT_CSS, gantt, FLEET_ROWS, GT_LEGEND, line, sm, path_card, goals_card


def readme(name, text_):
    open(f"{ROOT}/{name}/README.md", "w").write(text_.strip() + "\n")


NAV2 = [("home", "Home"), ("parked", "Parked"), ("runs", "Runs"), ("folder", "Projects"), ("bolt", "Automation"),
        ("fleet", "Fleet"), ("spend", "Spend"), ("config", "Settings")]


def topbar2(active, parked=3):
    items = []
    for icon, name in NAV2:
        cur = ' aria-current="page"' if name == active else ""
        badge_ = f' <span class="count tone-parked" aria-label="{parked} waiting">{parked}</span>' if name == "Parked" and parked else ""
        items.append(f'<a href="#"{cur}>{ic(icon)}{name}{badge_}</a>')
    return f"""<header class="top">
  <a class="brandpill" href="#"><span class="brandpill__m">pi</span>pi-dispatch</a>
  <nav class="pillnav" aria-label="Console">{''.join(items)}</nav>
  <div class="top__end">
    <button class="roundbtn hide-phone" type="button" aria-label="Search runs">{ic('search')}</button>
    <button class="roundbtn" type="button" aria-label="Fleet chat">{ic('fleet')}</button>
    <span class="live" role="status"><span class="dot"></span>Live</span>
    <button class="roundbtn" type="button" aria-label="Theme: follows the system">{ic('theme')}</button>
    <span class="who"><span><b>ops</b><small>Operator</small></span><span class="avatar">op</span></span>
  </div>
</header>"""


def shell2(active, inner, title, sub="", end="", back="", tabs_html=""):
    return f"""<a class="skip" href="#main">Skip to content</a>
<main id="main" class="page">
{topbar2(active)}
{titlebar(title, sub, end, back)}
{tabs_html}
{inner}
</main>"""


def tabs(label, names, cur):
    return (f'<nav class="tabs st-tabs" aria-label="{label}">'
            + "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == cur else ""}>{n}</a>' for n in names) + "</nav>")


# ---------------------------------------------------------------- ConsoleMap
# today: section -> [(page, kind)], kind: nav (in the bar), link (reached only through links), plan (designed, not built)
TODAY = [
    ("Overview", [("Overview", "nav"), ("Set up", "link")]),
    ("Runs", [("Runs", "nav"), ("Run", "link"), ("Sandboxes", "link"), ("Zero touch", "link"), ("Kept file", "link")]),
    ("Parked", [("Parked inbox", "nav"), ("Answer rules", "link")]),
    ("Fleet", [("Fleet", "nav"), ("Host", "link"), ("Venue", "link"), ("Residents", "link"), ("Resident", "link"), ("Roadmaps", "plan")]),
    ("Spend", [("Spend", "nav"), ("Budget split", "link"), ("Capacity", "link"), ("Breakdown", "link"), ("Flows", "link")]),
    ("Triggers", [("Triggers", "nav"), ("Trigger", "link"), ("Add a trigger", "link"), ("Check an event", "link"), ("Watch", "link"), ("Watch board", "link"), ("Dispatchers", "link")]),
    ("Configuration", [("Configuration", "nav"), ("Secrets", "link"), ("Connections", "link"), ("Updates", "link"), ("Remembered browsers", "link"), ("Project", "link"), ("Starters", "link"), ("Roadmap", "plan"), ("Council", "plan")]),
    ("More menu", [("Models", "nav"), ("Audit log", "nav")]),
    ("No section", [("Fleet chat", "link"), ("Sign in", "link")]),
]

# proposed: section -> question, [(page, moved_from or "")]
PROPOSED = [
    ("Home", "What needs me, what is happening?", [("Overview", ""), ("Set up", "")]),
    ("Parked", "What waits for a person?", [("Requests", ""), ("With the council", "new"), ("Settled", "new"), ("Answer rules", "")]),
    ("Runs", "What ran, what runs?", [("Runs", ""), ("Run", ""), ("Sandboxes", ""), ("Zero touch", ""), ("Kept pages", "")]),
    ("Projects", "What does each project work toward?", [("Projects", "new"), ("Timeline", "Fleet"), ("A project: Overview", "Configuration"), ("Roadmap", "Configuration"), ("Runs", "new"), ("Council", "Configuration"), ("Settings", "Configuration")]),
    ("Automation", "What starts work on its own?", [("All", "new"), ("Triggers", ""), ("Watch", "Triggers"), ("Dispatchers", "Triggers"), ("Residents", "Fleet"), ("Starters", "Configuration"), ("Check an event", "")]),
    ("Fleet", "Where does work run?", [("Hosts", ""), ("Venues", "")]),
    ("Spend", "What does it cost?", [("Spend", ""), ("Split", ""), ("Capacity", ""), ("Breakdown", ""), ("Models", "More")]),
    ("Settings", "How is the console set up?", [("Secrets", ""), ("Connections", ""), ("Access", ""), ("Audit log", "More"), ("Updates", "")]),
]

MOVES = [
    ("Trigger 3", "/config/trigger?row=3", "Automation", "/automation/triggers/3"),
    ("Add a trigger", "/config/trigger-add", "Automation", "/automation/triggers/new"),
    ("Watch, Watch board", "/watch, /watch/board", "Automation", "/automation/watch"),
    ("Dispatchers", "/dispatchers", "Automation", "/automation/dispatchers"),
    ("Residents, a resident", "/fleet/residents, /fleet/resident", "Automation", "/automation/residents/triage"),
    ("Starters", "/starters", "Automation", "/automation/starters"),
    ("A project", "/config/project?id=billing", "Projects", "/projects/billing"),
    ("A project's roadmap and council", "proposed under Configuration and Fleet", "Projects", "/projects/api/roadmap, /projects/api/council"),
    ("Spend", "/insights", "Spend", "/spend"),
    ("Models", "/models, in More", "Spend", "/spend/models"),
    ("Audit log", "/audit, in More", "Settings", "/settings/audit"),
    ("Configuration", "/config", "Settings", "/settings"),
    ("Kept file", "/artifact", "Runs", "/runs/kept"),
]


def map_page():
    def today_col():
        out = []
        for sec, pages in TODAY:
            chips = "".join(f'<span class="st-chip st-chip--{k}">{E(p)}</span>' for p, k in pages)
            out.append(f'<li class="st-sec"><b>{sec}</b><span class="st-chips">{chips}</span></li>')
        return f'<ol class="st-secs">{"".join(out)}</ol>'

    def prop_col():
        out = []
        for i, (sec, q, pages) in enumerate(PROPOSED, 1):
            chips = "".join(
                f'<span class="st-chip st-chip--{"new" if m == "new" else ("moved" if m else "nav")}">{E(p)}'
                f'{f"<small>from {m}</small>" if m and m != "new" else ""}</span>' for p, m in pages)
            out.append(f'<li class="st-sec"><b><span class="st-n">{i}</span>{sec}</b><span class="st-q">{q}</span><span class="st-chips">{chips}</span></li>')
        return f'<ol class="st-secs">{"".join(out)}</ol>'

    key_today = ('<p class="st-key"><span class="st-chip st-chip--nav">in the bar</span><span class="st-chip st-chip--link">reached only through a link</span>'
                 '<span class="st-chip st-chip--plan">designed, not built</span></p>')
    key_prop = ('<p class="st-key"><span class="st-chip st-chip--nav">stays</span><span class="st-chip st-chip--moved">moves here</span>'
                '<span class="st-chip st-chip--new">new</span></p>')
    today = card("Today", key_today + today_col(), sub="7 sections, a More menu, 28 of 37 pages off the bar", id_="p-map-today")
    prop = card("Proposed", key_prop + prop_col(), sub="8 sections, each page in one, every page one click from its section", id_="p-map-proposed")
    rows = [[(f"<b>{p}</b>", ""), (code(a), ""), (s, ""), (code(b), "")] for p, a, s, b in MOVES]
    moves = card("What moves, and its address", table([("Page", ""), ("Today", ""), ("Section", ""), ("Proposed address", "")], rows,
                                                      caption="Pages that move", stack=True)
                 + '<p class="rq-note rq-pad">Every old address redirects to its new one, so bookmarks and links in issue comments keep working.</p>',
                 flush=True, id_="p-map-moves")
    found = card("What the audit found", """<ul class="rq-floor">
  <li><span class="st-dot"></span><span><b>28 of 37 built pages</b> have no place in the bar.</span></li>
  <li><span class="st-dot"></span><span><b>What starts work on its own</b> is in five places: Triggers, Watch, Dispatchers, Residents under Fleet, Starters.</span></li>
  <li><span class="st-dot"></span><span><b>A project has no home</b>, though budget, loads, secrets, the council and the roadmap are all per project.</span></li>
  <li><span class="st-dot"></span><span><b>Fleet means three things</b>: machines, agents, and in the designs kept pages and roadmaps.</span></li>
  <li><span class="st-dot"></span><span><b>Addresses and the bar disagree</b>: a trigger is under /config, Spend is /insights.</span></li>
  <li><span class="st-dot"></span><span><b>Names drift</b>: Parked and Parked inbox, Spend and Insights, Kept file and Kept pages.</span></li>
</ul>""", id_="p-map-found")
    inner = f'<div class="cols st-two"><div class="stack">{today}{found}</div><div class="stack">{prop}</div></div>' + moves
    return shell2("Home", inner, "The console, reorganised", sub="Today beside the proposal of #1257: every page in one of eight sections")


# ---------------------------------------------------------------- ConsoleNav
SECTION_TABS = [
    ("Home", "Overview", ["Overview"], "What needs you, what runs, today&#39;s spend, each project&#39;s Now. Setup shows here until it is done."),
    ("Parked", "Parked", ["Requests", "With the council", "Settled", "Answer rules"], "Everything that waits for a person, most urgent first."),
    ("Runs", "Runs", ["Runs", "Sandboxes", "Zero touch", "Kept pages"], "Every run, with council runs and roadmap updates as kinds to filter."),
    ("Projects", "Projects", ["Projects", "Timeline"], "A project opens on its own tabs: Overview, Roadmap, Runs, Council, Settings."),
    ("Automation", "Automation", ["All", "Triggers", "Watch", "Dispatchers", "Residents", "Starters"], "Everything that starts work on its own, and Check an event."),
    ("Fleet", "Fleet", ["Hosts", "Venues"], "Where work runs, and whether it can."),
    ("Spend", "Spend", ["Spend", "Split", "Capacity", "Breakdown", "Models"], "What it costs, how the budget is split, and the models it pays for."),
    ("Settings", "Settings", ["Secrets", "Connections", "Access", "Audit log", "Updates"], "How this console and deployment are set up."),
]


def nav_page():
    rows = []
    for i, (sec, title, ts, what) in enumerate(SECTION_TABS, 1):
        glyph = next(g for g, n in NAV2 if n == sec)
        rows.append(f"""<section class="card st-row" id="p-nav-{sec.lower()}" data-panel aria-labelledby="p-nav-{sec.lower()}-h">
  <p class="st-row__h"><span class="tile tile--sm">{sm(glyph)}</span><b id="p-nav-{sec.lower()}-h">{i}. {sec}</b><span class="rq-note">{what}</span></p>
  {tabs(f"{sec} views", ts, ts[0])}
</section>""")
    proj = f"""<section class="card st-row" id="p-nav-project" data-panel aria-labelledby="p-nav-project-h">
  <p class="st-row__h"><span class="tile tile--sm">{sm("folder")}</span><b id="p-nav-project-h">A project, for example api</b><span class="rq-note">Opened from Projects; Home&#39;s Now and every run link to it.</span></p>
  {tabs("Project views", ["Overview", "Roadmap", "Runs", "Council", "Settings"], "Overview")}
</section>"""
    inner = f'<div class="stack">{"".join(rows)}{proj}</div>'
    return shell2("Home", inner, "Every section and its tabs", sub="The proposed bar above, and each section&#39;s own tab row (#1257)")


# ---------------------------------------------------------------- ProjectsScreen
PROJECTS = [
    ("api", "acme/api, acme/sdk-js", "2", ("parked", "1 parked"), ("attention", "1 blocked"), "$9.80 of $28.75", "keep", "shadow, 9 of 10", "Billing launch, 15 Jan"),
    ("web", "acme/web", "2", ("parked", "1 parked"), ("attention", "1 blocked"), "$12.10 of $28.75", "keep, drive in shadow", "shadow, 6 of 10", ""),
    ("billing", "acme/billing", "1", ("ok", "none parked"), ("ok", "none blocked"), "$6.40 of $23.75", "advise", "decides", "Billing launch, 15 Jan"),
    ("docs", "acme/docs", "0", ("parked", "1 parked"), ("ok", "none blocked"), "$0.60 of $5.00", "off", "thin context", ""),
    ("ops", "/home/me/pm", "0", ("ok", "none parked"), ("ok", "none blocked"), "$0.42 of $5.00", "off", "off", ""),
]


def projects_page():
    rows = []
    for p, members, now, (pt, pw), (bt, bw), spend, road, council, goal in PROJECTS:
        rows.append([(f'{tag(p)}<span class="st-mem">{members}</span>', ""), (f"<b>{now}</b>", "num"),
                     (line(pt, "parked" if pt == "parked" else "done", pw), ""), (line(bt, "chain" if bt == "attention" else "done", bw), ""),
                     (spend, "num"), (road, ""), (council, ""), (goal or '<span class="muted">none</span>', ""), (btn("Open", "ghost", "chev-r"), "")])
    t = table([("Project", ""), ("Now", "num"), ("Parked", ""), ("Blocked", ""), ("This week", "num"), ("Roadmap", ""), ("Council", ""), ("Next goal date", ""), ("", "")],
              rows, caption="Projects", stack=True)
    list_ = card("Projects", t, flush=True, sub="5, by what needs you", id_="p-projects-list", end=btn("New project", "", "plus"))
    stuck = card("Across projects", f"""<ul class="rq-floor">
  <li>{sm("parked")}<span><b>3 parked</b> requests hold up 2 items; none is on a goal date&#39;s path.</span></li>
  <li>{sm("chain")}<span><b>2 blocked</b> items, each behind a parked one.</span></li>
  <li>{sm("flag")}<span><b>Billing launch, 15 Jan</b>: 7 days of slack across api and billing.</span></li>
</ul><div class="rq-act rq-gap">{btn("Open the timeline", "ghost", "chev-r")}</div>""", id_="p-projects-stuck")
    inner = list_ + f'<div class="st-row2">{stuck}{path_card("p-projects-path")}</div>'
    return shell2("Projects", inner, "Projects", sub="What each project works toward, and what holds it up",
                  tabs_html=tabs("Projects views", ["Projects", "Timeline"], "Projects"))


# ---------------------------------------------------------------- ProjectHome
def project_page():
    now = card("Now", f"""<ul class="rq-rows">
  <li class="rq-row"><span class="rq-row__t">{code("acme/api#131")}<b>Export limit: per API key or per account?</b></span><span class="rq-row__m">{line("parked", "parked", "waits for you: gh-2f6a")}</span></li>
  <li class="rq-row"><span class="rq-row__t">{code("acme/api#158")}<b>Rotate the staging key before the release</b></span><span class="rq-row__m">{line("ok", "pr", "PR #162 in review")}</span></li>
</ul><p class="rq-note">Next: acme/api#163, Retry exports on HTTP 429. <a class="link" href="#">The roadmap</a></p>""", sub="2 of 2", id_="p-project-now")
    waiting = card("Waiting for you", f"""<ul class="rq-rows">
  <li class="rq-row"><span class="rq-row__t">{line("parked", "parked", code("gh-2f6a"))}<b>Per API key or per account?</b></span><span class="rq-row__m">blocking; the council sent it: a product decision</span><span class="rq-row__a">{btn("Decide", "answer", "parked")}</span></li>
  <li class="rq-row"><span class="rq-row__t">{line("parked", "parked", code("acme/api#97"))}<b>Drop the SOAP adapter</b></span><span class="rq-row__m">a roadmap request; the council split</span><span class="rq-row__a">{btn("Decide", "answer", "parked")}</span></li>
</ul>""", sub="2, on Parked", id_="p-project-waiting")
    runs = [("gh-2f6a", "triage", "acme/api#131", ("parked", "parked", "parked")), ("gh-c41e", "council", "gh-2f6a&#39;s request", ("attention", "parked", "sent to you")),
            ("gh-r7a1", "roadmap", "daily update", ("ok", "done", "applied 3")), ("gh-5d02", "fix", "acme/api#163", ("failed", "failed", "failed: HTTP 429")),
            ("gh-a90d", "fix", "acme/api#150", ("ok", "done", "completed"))]
    rr = "".join(f'<li class="st-run">{code(j)}<span class="st-kind">{k}</span><span>{t}</span>{line(*o)}</li>' for j, k, t, o in runs)
    recent = card("Recent runs", f'<ul class="st-runs">{rr}</ul><p class="rq-note">Council runs and roadmap updates are runs of api, listed with its others. <a class="link" href="#">All of api&#39;s runs</a></p>',
                  sub="today", id_="p-project-runs")
    spend = card("Spend this week", f"""{meterrow("api", "of its $28.75 allocation", 0.34, "$9.80", "$28.75")}
  <p class="rq-note rq-gap">Floor $10.00, weight 3 in this week&#39;s plan. <a class="link" href="#">Spend</a></p>""", id_="p-project-spend")
    council = card("Council", facts([("Mode", line("idle", "eye", "shadow: 9 of 10 toward its bar")), ("May decide", "convention, how-to, decided, scope, budget-raise"),
                                      ("Today", "1 settled in shadow, 1 sent to you")], 1), id_="p-project-council-sum")
    settings = card("Settings", facts([("Members", "acme/api, acme/sdk-js"), ("Loads", "2 skills, 1 MCP server, on every host"),
                                        ("Secrets", "bundle api: 3 names"), ("Triggers", "7 (triage), 12 (nightly docs), in Automation")], 1), id_="p-project-settings-sum")
    inner = (f'<div class="cols st-two"><div class="stack">{goals_card("p-project-goals")}{now}{waiting}{recent}</div>'
             f'<div class="stack">{path_card("p-project-path")}{spend}{council}{settings}</div></div>')
    sub = f'<span class="rq-meta">{tag("api")}<span class="muted">acme/api and acme/sdk-js</span></span>'
    return shell2("Projects", inner, "api", sub=sub, back="Projects",
                  tabs_html=tabs("Project views", ["Overview", "Roadmap", "Runs", "Council", "Settings"], "Overview"))


# ---------------------------------------------------------------- AutomationScreen
AUTOS = [
    ("Trigger 4", "trigger", "label pi:fix on acme/web", "web", "09:02", ("ok", "done", "on"), "$4.10"),
    ("Trigger 7", "trigger", "label pi:triage on acme/api", "api", "08:40", ("ok", "done", "on"), "$1.20"),
    ("Trigger 3", "trigger", "cron, 02:00 daily", "billing", "02:00", ("ok", "done", "on"), "$0.90"),
    ("Trigger 8", "merge grant", "review approved on acme/billing", "billing", "yesterday", ("idle", "eye", "shadow"), "$0.00"),
    ("Trigger 12", "trigger", "cron, nightly docs", "api", "01:00", ("ok", "done", "on"), "$0.30"),
    ("release-watch", "watch rule", "a release on acme/web", "web", "Mon", ("ok", "done", "on"), "$0.00"),
    ("infra-dispatch", "dispatcher", "watch rules: alerts", "ops", "07:55", ("idle", "eye", "shadow"), "$0.12"),
    ("release-workflow", "dispatcher", "workflow, waiting for a deploy", "web", "06:30", ("running", "running", "waiting"), "$0.20"),
    ("triage", "resident", "always on, its inbox", "api", "now", ("ok", "done", "running"), "$0.41"),
    ("web roadmap drive", "roadmap", "a free Now slot", "web", "never", ("idle", "eye", "shadow"), "$0.00"),
    ("api council", "council", "a parked request", "api", "15:13", ("idle", "eye", "shadow"), "$0.05"),
]


def automation_page():
    rows = [[(f"<b>{n}</b>", ""), (f'<span class="st-kind">{k}</span>', ""), (s, ""), (tag(p), ""), (w, ""), (line(*st), ""), (c, "num")]
            for n, k, s, p, w, st, c in AUTOS]
    t = table([("Name", ""), ("Kind", ""), ("Starts on", ""), ("Project", ""), ("Last start", ""), ("State", ""), ("Today", "num")], rows,
              caption="Everything that starts work", stack=True)
    filt = ('<div class="seg" role="group" aria-label="Project"><button aria-pressed="true">All projects</button><button aria-pressed="false">api</button>'
            '<button aria-pressed="false">web</button><button aria-pressed="false">billing</button><button aria-pressed="false">ops</button></div>')
    all_ = card("Everything that starts work", f'<div class="st-bar">{filt}</div>' + t, flush=True, sub="11", id_="p-auto-all",
                end=btn("Check an event", "ghost", "search") + btn("Add", "", "plus"))
    kinds = card("By kind", facts([("Triggers", "5, one a merge grant"), ("Watch rules", "1"), ("Dispatchers", "2"), ("Residents", "1"),
                                   ("Roadmap drive", "1, in shadow"), ("Councils", "1, in shadow")], 1), id_="p-auto-kinds")
    held = card("In shadow or paused", f"""<ul class="rq-floor">
  <li>{sm("eye")}<span><b>5 in shadow</b>: they record what they would start and start nothing.</span></li>
  <li>{sm("pause")}<span><b>None paused.</b> The kill switch, in Settings, stops them all.</span></li>
</ul>""", id_="p-auto-held")
    inner = all_ + f'<div class="st-row2">{kinds}{held}</div>'
    return shell2("Automation", inner, "Automation", sub="What starts work on its own, and on what",
                  tabs_html=tabs("Automation views", ["All", "Triggers", "Watch", "Dispatchers", "Residents", "Starters"], "All"))


# ---------------------------------------------------------------- style
CSS = RM_CSS + GT_CSS + """
.st-two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.st-tabs { margin-bottom: var(--space-4); }
.st-secs { display: grid; gap: 8px; }
.st-sec { display: grid; gap: 6px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.st-sec > b { display: inline-flex; align-items: center; gap: 8px; font-size: 14px; }
.st-q { color: var(--ink-muted); font-size: 12.5px; }
.st-n { display: inline-grid; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--ink); color: var(--surface); font-size: 11px; font-weight: 800; }
.st-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.st-chip { display: inline-flex; align-items: baseline; gap: 6px; padding: 3px 10px; border-radius: var(--radius-pill); border: 1.5px solid var(--line-strong); background: var(--surface); font-size: 12.5px; font-weight: 600; }
.st-chip small { font-size: 11px; font-weight: 600; color: var(--ink-muted); }
.st-chip--nav { border-color: var(--ink); }
.st-chip--link { border-style: dashed; color: var(--ink-muted); font-weight: 500; }
.st-chip--plan { border-style: dotted; color: var(--ink-faint); font-weight: 500; }
.st-chip--moved { border-color: var(--running); background: var(--running-tint); color: var(--running-ink); }
.st-chip--moved small { color: var(--running-ink); }
.st-chip--new { border-color: var(--ok); background: var(--ok-tint); color: var(--ok-ink); }
.st-key { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.st-dot { width: 6px; height: 6px; margin-top: 7px; border-radius: 50%; background: var(--ink-muted); }
.st-row { display: grid; gap: 10px; }
.st-row__h { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 15px; }
.st-row .st-tabs { margin: 0; }
.st-mem { display: block; margin-top: 2px; font-size: 12px; color: var(--ink-muted); }
.st-row2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); align-items: start; margin-top: var(--space-4); }
#p-auto-all .rm-st, #p-projects-list .rm-st { white-space: nowrap; }
.st-kind { white-space: nowrap; display: inline-block; padding: 1px 8px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 12px; font-weight: 650; color: var(--ink-muted); }
.st-runs { display: grid; gap: 6px; }
.st-run { display: grid; grid-template-columns: 80px 74px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.st-bar { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 0 var(--space-5) 12px; }
.rq-pad { margin: 10px var(--space-5) var(--space-4); }
@media (max-width: 1100px) { .st-two, .st-row2 { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .st-run { grid-template-columns: auto minmax(0, 1fr); }
  .st-tabs { flex-wrap: nowrap; overflow-x: auto; }
  #p-map-moves .tbl--stack tr, #p-projects-list .tbl--stack tr, #p-auto-all .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-map-moves .tbl--stack td[data-l]::before, #p-projects-list .tbl--stack td[data-l]::before, #p-auto-all .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

PROPOSED_NOTE = "**Proposed by #1257.** Nothing here is built; the owner questions on #1257 decide the structure."

README = {
"ConsoleMap": f"""The console today beside the proposed structure (#1257), and every page that moves, with its address.

{PROPOSED_NOTE}

**How a person uses it.** **Today** lists each section of the bar with its pages: solid in the bar, dashed reached only through a link, dotted designed but not built. **Proposed** lists the eight sections, each with the question it answers and its pages: what stays, what moves there (and from where), what is new. **What moves, and its address** gives each moving page its old and new address. **What the audit found** says why.

**Panels.** `p-map-today`, `p-map-found`, `p-map-proposed`, `p-map-moves`.

**Why it works this way.** One question per section makes "where is it?" answerable: what waits for a person is in Parked, what starts work is in Automation, what a project works toward is in Projects. Every old address redirects, so nothing linked from an issue breaks.

**Fixture note.** The page list is the built console's (`PAGES` in `admin/src/console/pages.mjs`) and the design cards', counted on 6 Dec.
""",
"ConsoleNav": f"""The proposed bar and each section's own tab row (#1257).

{PROPOSED_NOTE}

**How a person uses it.** The bar holds the eight sections in order of use: Home, Parked, Runs, Projects, Automation, Fleet, Spend, Settings, and the fleet chat's button. Each row below is one section's header with its tabs; the last is a project's.

**Panels.** `p-nav-home`, `p-nav-parked`, `p-nav-runs`, `p-nav-projects`, `p-nav-automation`, `p-nav-fleet`, `p-nav-spend`, `p-nav-settings`, `p-nav-project`.

**Why it works this way.** No More menu: Models joins Spend and the Audit log joins Settings, so every page is one click from a section in the bar.
""",
"ProjectsScreen": f"""The Projects section (#1257): every project at a glance, with the fleet's timeline as its second tab.

{PROPOSED_NOTE}

**How a person uses it.** **Projects** lists each project with its members, how many items are Now, what is parked and blocked, this week's spend against its allocation, its roadmap and council modes, and its next goal date. **Open** goes to the project. **Across projects** sums what is stuck; **Timeline** is FleetRoadmap's chart, moved here from Fleet.

**Panels.** `p-projects-list`, `p-projects-stuck`, `p-projects-path`.

**The server provides.** The projects file, each project's roadmap summary, parked and blocked counts, the week's spend and allocation, the council's mode.

**Why it works this way.** A project is the unit of budget, loads, secrets, the council and the roadmap, so it gets a section rather than a row under Configuration.

**Fixture note.** api, web, billing and ops come from the fixture; docs and every count are sample data.
""",
"ProjectHome": f"""One project's Overview (#1257): goals and the path to a goal date, Now, what waits for you, recent runs, spend, the council and settings in short.

{PROPOSED_NOTE}

**How a person uses it.** It is the page a project's links lead to. Each panel opens its own tab: Now opens Roadmap, Recent runs opens Runs (council runs and roadmap updates included), Council and Settings open theirs. What waits for you links Parked, where it is decided.

**Panels.** `p-project-goals`, `p-project-now`, `p-project-waiting`, `p-project-runs`, `p-project-path`, `p-project-spend`, `p-project-council-sum`, `p-project-settings-sum`.

**Why it works this way.** Everything that is per project meets on one page; the decisions themselves stay in Parked, so there is one inbox.

**Fixture note.** As ProjectsScreen.
""",
"AutomationScreen": f"""The Automation section (#1257): everything that starts work on its own, in one list.

{PROPOSED_NOTE}

**How a person uses it.** **All** lists triggers, merge grants, watch rules, dispatchers, residents, roadmap drive and councils together: what starts each, its project, its last start, its state (on, shadow, waiting, paused) and today's spend. The tabs narrow it to one kind, each with its own page as today. **Check an event** says which of them an event would start.

**Panels.** `p-auto-all`, `p-auto-kinds`, `p-auto-held`.

**The server provides.** The triggers file's rows, watch rules, dispatchers, residents, each project's roadmap drive and council, with their last start, state and the day's spend.

**Why it works this way.** "What could start a run without me?" had five answers in five places. One list answers it, and the kill switch stays the one way to stop them all.

**Fixture note.** Every row is sample data.
""",
}

CARDS = [
    ("ConsoleMap", "Start here", 2200, 1440, "The console today beside the proposed eight sections, and every page that moves", "The console, reorganised", map_page),
    ("ConsoleNav", "Start here", 1700, 1440, "The proposed bar and each section's tabs", "Every section and its tabs", nav_page),
    ("ProjectsScreen", "Configuration", 1200, 1440, "Projects: every project at a glance, what holds it up, its next goal date", "Projects", projects_page),
    ("ProjectHome", "Configuration", 1700, 1440, "A project's Overview: goals, Now, what waits, runs, spend, council", "Project api", project_page),
    ("AutomationScreen", "Triggers", 1200, 1440, "Automation: everything that starts work on its own, in one list", "Automation", automation_page),
]

if __name__ == "__main__":
    for name, group, h, w, subtitle, title, page in CARDS:
        write(name, card_marker(group, h, w, subtitle), title, page(), CSS)
        readme(name, README[name])
    print("structure cards written")
