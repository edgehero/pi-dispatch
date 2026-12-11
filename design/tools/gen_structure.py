"""The console's structure (#1257), proposed: every page in one of eight sections, each answering one question, with
projects and automation given homes of their own.

Cards:
- ProjectsScreen: the Projects section: every project at a glance, and the fleet's timeline as its second tab.
- ProjectHome: one project's Overview: goals and the path to a goal date, Now, what waits for you, runs, spend, council.
- AutomationScreen: the Automation section: everything that starts work on its own, in one list.

The proposed shell draws its own bar (NAV2): pulse's NAV is the built console's, and stays until #1257 is decided."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS
from gen_fleet_chat import with_chat_button, CSS as FC_CSS
from gen_roadmaps import CSS as RM_CSS, GT_CSS, gantt, FLEET_ROWS, GT_LEGEND, line, sm, path_card, goals_card


def readme(name, text_):
    open(f"{ROOT}/{name}/README.md", "w").write(text_.strip() + "\n")


NAV2 = NAV_NEXT


def shell2(active, inner, title, sub="", end="", back="", tabs_html=""):
    return with_chat_button(shell_next(active, inner, title, sub, end, back, parked=3, tabs_html=tabs_html))


def tabs(label, names, cur):
    return section_tabs(label, names, cur)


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
                  tabs_html=tabs("Projects views", ["Projects", "Timeline", "Lists"], "Projects"))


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
.st-tabs, .section-tabs { margin-bottom: var(--space-4); }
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
  .st-tabs, .section-tabs { flex-wrap: nowrap; overflow-x: auto; }
  #p-map-moves .tbl--stack tr, #p-projects-list .tbl--stack tr, #p-auto-all .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-map-moves .tbl--stack td[data-l]::before, #p-projects-list .tbl--stack td[data-l]::before, #p-auto-all .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

PROPOSED_NOTE = "**Built:** #1259 built it. Decided on #1257, 6 Dec."

README = {
"ProjectsScreen": f"""The Projects section (#1257): every project at a glance, with the fleet's timeline as its second tab.

{PROPOSED_NOTE}

**How a person uses it.** **Projects** lists each project with its members, how many items are Now, what is parked and blocked, this week's spend against its allocation, its roadmap and council modes, and its next goal date. **Open** goes to the project. **Across projects** sums what is stuck; **Timeline** is ProjectsTimeline: every roadmap on one Gantt.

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
    ("ProjectsScreen", "Configuration", 1200, 1440, "Projects: every project at a glance, what holds it up, its next goal date", "Projects", projects_page),
    ("ProjectHome", "Configuration", 1700, 1440, "A project's Overview: goals, Now, what waits, runs, spend, council", "Project api", project_page),
    ("AutomationScreen", "Triggers", 1200, 1440, "Automation: everything that starts work on its own, in one list", "Automation", automation_page),
]

if __name__ == "__main__":
    for name, group, h, w, subtitle, title, page in CARDS:
        write(name, card_marker(group, h, w, subtitle), title, page(), CSS + FC_CSS)
        readme(name, README[name])
    print("structure cards written")
