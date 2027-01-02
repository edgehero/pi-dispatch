"""Work first (#1352): goals that help goals (#1674) and calmer pages (#1675), 27 Dec.

Cards:
- WorkGoals: Goals, a page of its own: every goal, its subgoals, and which subgoal helps more than one goal.
- WorkGoalPage: one goal: what waits for you, what it still needs, what it helps.
- WorkRoadmapCalm: a project's Roadmap by goal, and what a move does to the goals (#1674).
- WorkHomeCalm, WorkProjectsCalm, WorkProjectCalm: Home, Projects and a project's Overview drawn again with one question a page.

A page that is drawn calm stands in calm(...): check.py counts its words, its panels and its height, and fails past the bounds. Its
other states stand under it, outside the page, so nobody takes a note for a part of the screen."""
from gen_work23 import *
import progress as pg
from goals import *
from goals_time import *


GOALS_NO, CALM_NO = "#1674", "#1675"
PGOL = ("**Built (#1674, #1723)**, at `/goals`. As built, What pi proposes and Organise with pi each open under the rows, by pi suggests or the button in the head, and What pi may do stands under Organise with pi. "
        "It has one switch more than the card, first in the table: whether pi looks by itself, which is what costs money. A new goal and what it helps are one line of a proposal, since neither stands without the other.")
PGLP = "**Built (#1674, #1723, #1724)**, at `/goals/<id>`. As built, a goal without a task has Plan its tasks and Give it a task where what it still needs stands, and Undo on the day it was made."
BRMP = ("**Built (#1674), by the rules of #1675**, at `/projects/<id>/roadmap`, **and completed and proven (#1723)**. As built, a subgoal that helps two goals stands under the one that ends first and names the other. It took the place of the card of #1363, whose other parts are drawn as they were: each stands on the page only while its line under The rest of it, or a link from before, names it. "
        "As built it draws otherwise: a title only where pi-dispatch worked on the item (the roadmap keeps no issue text), else its reference; the first 8 goals and 6 items of a goal in a lane, with a link to the rest; "
        "what is not planned, Add and Make a new item behind a line of their own; the timeline as a tab beside this one; **pi suggests** from what the roadmap's flow asked to move, so where it asked nothing the panel is not there, and Move it opens the preview; "
        "where no task of the project has a goal yet, a goal counts all of Now and Next, and its row says so.")
BUILT_BOUND = "It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went."
BHMC = ("**Built (#1706, #1724, #1734), by the rules of #1675**, at `/`. It took the place of WorkHome. "
        "As built, a goal's slack and subgoals are as Goals draws them today, a machine that does not answer has its button on System, and Home before the first task has the one line of WorkFirstRunCalm. On Today a project has at most two lines of reviews beside its others (#1884).")
BPJS = ("**Built (#1708), by the rules of #1675**, at `/projects`, **and a goal that is completed with the day it is proven (#1723)**. It took the place of WorkProjects. "
        "As built, a line keeps the days a goal has, New project is a page at `/projects/new`, and one more panel, The rest of it, stands there only when there is any: a change over several repositories, what is of no project, a machine that is gone.")
BPJC = ("**Built (#1708), by the rules of #1675**, at `/projects/<id>`, **and a goal that is completed or proven (#1723)**. It took the place of WorkProject. "
        "As built, Board stays on Tasks, filtered to the project, and the view a person chose to open the project with stands whole among the six panels.")
PCLM = f"**Planned ({CALM_NO}).** Not built. It takes the place of {{old}} once it is, on the same address, and that card goes."


def calm_side(active, here="", shell=""):
    """The sidebar: every page one click away, the projects and System's four pages too. They had gone from the first calm drawings,
    and the owner missed them (27 Dec). One count, one problem line. Past 8 projects: the last ones opened, and All projects. shell: fresh is a console
    where nothing ran yet, so it has no projects, no counts and no problems (#1734). viewer is someone who looks along: no New task, no pi to ask, and no count in purple, since nothing there needs them."""
    cur = lambda n, on: ' aria-current="page"' if n == on else ""
    top = lambda i, n, x="": f'<a href="#"{cur(n, active if not here else "") or (" class=cs-in" if n == active else "")}>{ic(i)}<span>{n}</span>{x}</a>'
    group = lambda rows: '<div class="wf-projs">' + "".join(rows) + "</div>"
    projs = group(f'<a href="#"{cur(p, here)}><span class="{slot_class("wf-pdot", p)}" aria-hidden="true"></span><span>{p}</span></a>' for p, _ in SIDEBAR_PROJECTS)
    if shell == "fresh": projs = ""
    system = group(f'<a href="#"{cur(n, here)}><span>{n}</span></a>' for _, n in SYSTEM_NAV)
    nav = (top("home", "Home") + top("flag", "Goals") + top("issue", "Tasks", "" if shell else f'<span class="wf-badge" aria-label="{NEEDS} need you">{NEEDS}</span>') + top("folder", "Projects") + projs + top("bolt", "Automations") +
           top("fleet", "System", "" if shell == "fresh" else '<span class="wf-health tone-attention cs-p" aria-label="3 problems"><span class="dot"></span>3</span>') + system)
    return f"""<nav class="wf-side" aria-label="Console">
  <a class="wf-brand" href="#"><span class="brandpill__m">pi</span>pi-dispatch</a>
  {"" if shell == "viewer" else f'<a class="btn btn--primary wf-new" href="#">{ic("plus", "ic ic--sm")}New task<kbd>N</kbd></a>'}
  <div class="wf-nav">{nav}</div>
  <div class="wf-foot">
    {'<span class="wf-me">' + person("le") + "<span><b>lee</b><small>Looks along</small></span></span>" if shell == "viewer" else f'''<a class="wf-ask" href="#">{ic("comment")}<span>Ask pi</span><kbd>⌘K</kbd></a>
    <span class="wf-me">{person("op")}<span><b>ops</b><small>Operator</small></span></span>'''}
  </div>
</nav>"""


def calm_tabbar(active, shell=""):
    items = [("home", "Home"), ("flag", "Goals"), ("issue", "Tasks"), ("folder", "Projects") if shell == "viewer" else ("comment", "Ask pi"), ("more", "Menu")]
    return '<nav class="wf-tabbar" aria-label="Console, on a phone">' + "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == active else ""}>{ic(i)}<span>{n}</span></a>' for i, n in items) + "</nav>"


def ways(id_, rows, title="The rest of it"):
    """What else can be done or read here, in sight: a name, its value now, and an arrow. It took the place of a button More, which
    hid 33 functions on six pages (27 Dec). rows: icon or a mark, name, value."""
    li = "".join(f'<li><a href="#">{i if i.startswith("<") else sm(i)}<span><b>{n}</b>{f"<small>{v}</small>" if v else ""}</span></a></li>' for i, n, v in rows)
    return f'<section class="wf-card" id="{id_}" data-panel data-ways><div class="wf-card__h"><h2>{title}</h2></div><ul class="ways">{li}</ul></section>'


def calm(active, title, sub, inner, crumbs=(), end="", tabs="", below="", here="", lead="", search="Search", shell=""):
    cr = ('<nav class="wf-crumbs" aria-label="Where you are">' + "".join(f'<a href="#">{c}</a> <span aria-hidden="true">/</span> ' for c in crumbs) + f'<span aria-current="page">{here or title}</span></nav>') if crumbs else ""
    return f"""<a class="skip" href="#main">Skip to content</a>
<div class="wf">
{calm_side(active, next((c for c in (*crumbs[1:2], title) if c in [n for _, n in SYSTEM_NAV] + [p for p, _ in SIDEBAR_PROJECTS]), ""), shell)}
<main id="main" class="wf-main">
<div class="calm" data-calm>
<div class="wf-top">{cr}<label class="wf-search">{ic("search", "ic ic--sm")}<input type="search" placeholder="{search}" aria-label="{search}"></label></div>
{head(title, sub, end)}{f'<p class="calm-lead">{lead}</p>' if lead else ""}{tabs}
{inner}
</div>
{f'<div class="offpage"><p class="offpage__h">Not on the page: its other parts and states</p>{below}</div>' if below else ""}
</main>
{calm_tabbar(active if active in ("Home", "Goals", "Tasks") else "Menu", shell)}
</div>"""


PROJECT_TABS = ["Overview", "Board", "Roadmap", "Progress", "Timeline", "Runs", "Knowledge", "Skills", "Exports migration", "Settings"]


# What a request says where it can be answered: the question, what it is about, and why pi suggests an answer. The words are pi's own
# In short, its reason and its details (gen_work.py, NEED_MORE and HOME_MORE), cut to what the choice needs. A person who has to open
# the task to know what is asked has lost the place where they could answer.
#      mark, project, waiting, question, what it is about, what pi suggests and why, the buttons
ASKS = {
    "export": ("ask", "api", "26m", "Export limit: per API key or per account?", "Exports are limited to 60 a minute. The issue asks for that limit both per key and per account, and pi can build either.",
               "<b>pi suggests Per API key.</b> The limiter and billing already count by key. Per account needs a migration, which is hard to take back.", [("Per API key", ""), ("Per account", ""), ("Something else", "edit")]),
    "raise": ("decide", "web", "12m", "Raise a limit to $8.00?", "Finish the browser tests: 11 of the 25 are fixed, for $4.71 of its $5.00. The other 14 fail the same way.",
              "<b>pi suggests Approve.</b> Decline opens a pull request with the 11 fixes.", [("Approve $8.00", ""), ("Decline", "")]),
    "ups": ("todo", "docs", "1h", "Buy new UPS batteries", "mini1 runs 4 minutes on the old ones, not 20. Two cost about €38. Needed by Mon 14 Dec.", "", [("Done…", "done"), ("Remind me…", "clock")]),
    "site": ("ask", "docs", "19m", "Which site hosts the changelog?", "The docs and the main site can both take it, with one move and a redirect. The issue names neither.", "", [("Answer", "comment")]),
    "proxy": ("fix", "billing", "9m", "Start build3&#39;s proxy", "It is down, so Round refunds to the cent was refused. Nothing was spent.", "", [("Start the proxy", "play")]),
    "refund": ("decide", "api", "9h", "Move Refund events into Now?", "api&#39;s roadmap asks for it: it is on the launch path. Only a person moves an item into Now.", "", [("Decide", "flag")]),
    "label": ("ask", "api", "20m", "Label export issues for api, or for web?", "People report them on the export page, so triage sends them to web. 3 of the last 5 were then fixed in api.", "<b>pi suggests api.</b> The fault was in its export queue 3 times out of 5.", [("api", ""), ("web", ""), ("Something else", "edit")]),
    "access": ("todo", "web", "59m", "Let labeler into acme/web", "Its GitHub App cannot see acme/web, so 3 labels wait. Needed by Thu 10 Dec.", "", [("Done…", "done"), ("Remind me…", "clock")]),
    "repro": ("decide", "api", "2h", "Label issues without steps as needs-repro?", "4 open issues would get it today.", "", [("Approve", "done"), ("Decline", "")]),
    "cache": ("fix", "web", "50m", "Cache the export list failed twice", "It keeps its place in the queue until you retry or remove it. $0.62 is spent.", "", [("Retry", "rerun")]),
    "ops": ("fix", "", "21m", "ops-desk is in a crash loop", "It failed 5 times in 10 minutes, so it stopped at 15:18. It starts again when you resume it.", "", [("Resume", "play")]),
    "claude": ("fix", "", "8m", "Sign in to claude-team again", "3 jobs wait for it. Only a person can sign in.", "", [("Open Connections", "chev-r")]),
    "secrets": ("todo", "web", "33m", "Let the live test sign in", "On your computer, 2 steps. GitHub needs it to sign in to the test shop, and pi may not read it.", "", [("See the 2 steps", "eye"), ("Remind me…", "clock")]),
    "carrier": ("todo", "web", "18m", "Ask the carrier for its delivery days", "pi could not open their site, so it asks you to send a mail. You can also let it read the site.", "", [("Let pi read the site", "globe"), ("See the mail", "eye")]),
    "limits": ("ask", "api", "26m", "What does the export limit count?", "The first of 3 questions. pi can build it per key and per account.", "<b>pi suggests Per API key.</b> The limiter and billing already count by key.", [("Answer 3", "comment")]),
    "start": ("ask", "api", "26m", "When does the limit start?", "The last of 3 questions. The issue says nothing about a day.", "", [("Answer", "comment")]),
    "end": ("decide", "web", "8m", "How should this task end?", "The reviewer found the same 3 things twice, so pi stopped by itself.", "<b>pi suggests Make it smaller.</b> The part that is ready can merge.", [("Make it smaller", ""), ("One last round", "rerun")]),
    "ci": ("decide", "api", "19m", "Let CI run the export tests against a real database?", "One protected file, 9 lines added. Only a person can let that in.", "", [("See the change", "eye"), ("Decline", "")]),
    "fault": ("fix", "", "since 02:10", "Every job on mini1 stops for the same fault", "Its network proxy does not answer, so 8 tasks wait. Nothing more is spent.", "", [("Try one job", "play")]),
    "main": ("decide", "web", "4m", "main still fails after three rounds. What now?", "Paying with a saved card fails on staging, and 2 merges wait for it.", "<b>pi suggests Take #519 out.</b> main passes without it.", [("Take #519 out", ""), ("One more round", "rerun")]),
    "soap": ("decide", "api", "9h", "Stop planning the SOAP adapter?", "api&#39;s roadmap asks to take it out of the plan. Only a person does that.", "", [("Decide", "flag")]),
}


def ask_btns(k, more=True):
    b = ASKS[k][6]
    return f'<div class="tk__acts">{btn(b[0][0], "answer", b[0][1])}{"".join(btn(t, "", i) for t, i in b[1:])}{btn("Details", "ghost", "chev-r") if more else ""}</div>'


def ask_first(where="", project=True, k="export", what=""):
    """The one thing first: the question, what it is about, what pi suggests and why, the answers. Its details are behind Details."""
    _, p, _, q, say, why, _ = ASKS[k]
    return (f'<div class="ask1" data-ask>{f'<p class="ask1__w">{ptag(p)}{where}</p>' if project else ""}{f'<p class="ask1__w">{what}</p>' if what else ""}<p class="ask1__q">{q}</p>'
            f'<p class="ask1__t">{say}</p>{f'<p class="ask1__t">{why}</p>' if why else ""}{ask_btns(k)}</div>')


def ask_lines(keys, project=True, since=False):
    """The next requests as lines: each its question and, under it, what it is about."""
    return '<ul class="cl cl--say" data-ask>' + "".join(f'<li><a href="#">{mark(ASKS[k][0])}<span>{ASKS[k][3]}<small>{ASKS[k][4]}</small></span><small>{ptag(ASKS[k][1]) if project and ASKS[k][1] else ""}{ASKS[k][2] if since else ""}</small></a></li>' for k in keys) + "</ul>"


def lines(rows):
    return '<ul class="cl">' + "".join(f'<li><a href="#">{m}<span>{t}</span>{f"<small>{s}</small>" if s else ""}{x}</a></li>' for m, t, s, x in rows) + "</ul>"


def pins_calm(id_):
    """The pinned pages and files as small pictures with their names. Who pinned one, and how long it stays, is on hover."""
    r = lambda x, y, w, h=5, c="pg-i2", rx=2.5: f'<rect class="{c}" x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}"/>'
    page = '<rect class="pg-i0" x=".5" y=".5" width="159" height="99" rx="8"/>'
    decided = r(12, 13, 58, 7, "pg-i3") + "".join(f'<circle class="pn-ok" cx="17" cy="{y + 2.5}" r="4"/>' + r(28, y, w) for y, w in ((32, 104), (47, 86), (62, 112), (77, 70)))
    inbox = r(12, 13, 40, 7, "pg-i3") + "".join(r(12, y, 136, 16, "pg-i1", 4) + r(20, y + 5.5, w) for y, w in ((30, 84), (51, 66), (72, 96)))
    table = "".join(r(12 + c * 35, 14 + i * 15, 29, 9, "pg-i3" if i == 0 else "pg-i2") for i in range(5) for c in range(4))
    shot = pg.screen(9).split("</rect>")[0].split('<rect class="pg-i0"', 1)[1].split("/>", 1)[1].split("</svg>")[0]
    gone = ""
    items = [("decisions.html", decided, "Pinned by ops"), ("screenshot-after.png", shot, "Pinned by ci-bot, an agent"), ("inbox-desk&#39;s page", inbox, "Pinned by inbox-desk itself, always its latest copy"), ("exports-dec.csv", table, "Pinned by ops. Opens as a download"), ("plan-v1.html", gone, "Pinned by sam. mini1 removed its files")]
    li = "".join(f'<li><a href="#" title="{t}"><svg class="pg-pic{"" if b else " pn-gone"}" viewBox="0 0 160 100" aria-hidden="true">{page}{b}</svg><span>{n}{"" if b else "<small>No longer kept</small>"}</span></a></li>' for n, b, t in items)
    return wcard("Pinned", f'<ul class="pn">{li}</ul>', id_=id_, end='<a class="link" href="#">All kept pages</a>')


def strip(id_):
    """Where the work is, in six numbers: the lanes of the board as one line, with no names and no text under them. Needs you is
    the number of the sidebar, everything that waits for a person, so a page never shows two."""
    n = {"line": 3, "work": 3, "you": NEEDS, "review": 3, "merge": 1, "done": DONE_TODAY}
    return f'<section class="wf-card fl" id="{id_}" data-panel aria-label="Where the work is"><div class="fl__row">' + "".join(
        f'<a class="fl__s tone-{t}{" fl__s--you" if k == "you" else ""}" href="#"><span class="fl__l">{sm(g)}{name}</span><b>{n[k]}</b><span class="fl__t" aria-hidden="true"></span></a>' for k, name, t, g, _ in LANES) + "</div></section>"


def hbars(rows):
    """One bar for each project, its number beside it."""
    most = max(n for _, n in rows) or 1
    return '<ul class="hb">' + "".join(f'<li>{ptag(p)}<svg height="14" aria-hidden="true"><rect width="{max(n / most * 100, .6):.1f}%" height="14" rx="4"/></svg><b>{n}</b></li>' for p, n in rows) + "</ul>"


# days from 9 Dec, today; by the lane of the roadmap each stands in
WAY = [("Now", [("you", "Export limit", "waits for your answer", -1, 3), ("work", "Clear error for expired keys", "working", -1, 2), ("work", "Export filters", "in review", -2, 7)]),
       ("Next", [("you", "Rate limit docs page", "after your answer", 4, 9), ("line", "Retry exports on HTTP 429", "when Now has room", 19, 28)])]


def way():
    """What the goal still needs, as the days until its own: a bar for each open task, today, and the goal's day."""
    x = lambda d: (d + 3) / 36 * 100
    grid = "".join(f'<line class="tg" x1="{x(d):.1f}%" x2="{x(d):.1f}%" y1="0" y2="100%"/>' for d in (5, 12, 19, 26))
    marks = f'<line class="tnow" x1="{x(0):.1f}%" x2="{x(0):.1f}%" y1="0" y2="100%"/><line class="way-day" x1="{x(30):.1f}%" x2="{x(30):.1f}%" y1="0" y2="100%"/>'
    rows = "".join(f'<li class="way-l"><b>{n}</b><svg height="22" aria-hidden="true">{grid}{marks}</svg></li>' if st is None else f'<li><a href="#">{gmark(st)}<span><b>{n}</b><small>{s}</small></span></a><svg height="44" aria-hidden="true">{grid}{marks}<rect class="way-b way-b--{st}" x="{x(a):.1f}%" y="16" width="{x(b) - x(a):.1f}%" height="12" rx="6"/></svg></li>' for lane, items in WAY for st, n, s, a, b in [(None, lane, "", 0, 0)] + items)
    axis = "".join(f'<text x="{x(d):.1f}%" y="14" text-anchor="middle"{" class=way-t" if d in (0, 30) else " class=way-w" if d in (12, 26) else ""}>{t}</text>' for d, t in ((0, "today"), (12, "21 Dec"), (19, "28 Dec"), (30, "8 Jan")))
    return f'<ul class="way">{rows}<li aria-hidden="true"><span></span><svg height="20">{axis}</svg></li></ul>'


# ---------------------------------------------------------------- WorkGoals
def goals_page():
    pick = lambda names, on=0: '<div class="gl-pick" role="group" aria-label="Show">' + "".join(f'<button type="button" class="chip{" chip--on" if i == on else ""}" aria-pressed="{"true" if i == on else "false"}">{n}</button>' for i, n in enumerate(names)) + "</div>"
    over = f'<section class="wf-card" id="p-wgl-time" data-panel aria-label="The goals over time"><div class="flt flt--in">{pick(["All 14", "Needs you 3", "Late 1", "On time 8", "No day 1", "Completed 2", "Proven 2"])}<select class="wf-box wf-box--sm" aria-label="Project"><option>Every project</option></select></div>{goal_time()}<a class="cl-more" href="#">8 more</a></section>'
    news = wcard("What happened", pick(["All", "Completed", "Proven", "Days moved", "Went back", "Waited for you"]) + happened(EVENTS) + '<a class="cl-more" href="#">Earlier</a>', id_="p-wgl-news")
    the_map = wcard("The tab Map: how they hang together", goal_map(), id_="p-wgl-map", sub="one goal, or the ones you picked")
    new = wcard("New goal", '<div class="ae-form">' + field("Name", "Customers can pay by invoice") + field("What it is for", "A customer without a card can still buy.", "One sentence. It stands on the goal&#39;s page and on the map.") + field("By", "1 Feb", "Leave it empty for a goal with no day.") + "</div>" +
                '<p class="field__l">It helps</p><div class="gl-pick"><a class="chip chip--on" href="#" aria-pressed="true">Billing launch</a><a class="chip chip--on" href="#" aria-pressed="true">Customers help themselves</a><a class="chip" href="#" aria-pressed="false">Another goal</a></div>' +
                say("<b>1 Feb is after the billing launch, 15 Jan.</b> The launch would wait for it.", "attention", "fix") + acts(btn("Preview the goal", "primary", "eye")) + note("Its own page opens after Confirm, and offers to plan its tasks."), id_="p-wgl-new")
    when = wcard("When a goal moves", wt([("It is", False), ("When", False)], [
        [gmark("no") + " <b>Not started</b>", "no task of it has run"], [gmark("work") + " <b>Being worked on</b>", "a task or a subgoal of it is under way"],
        [gmark("you") + " <b>Waits for you</b>", "a request holds up its next task"], [gmark("late") + " <b>Late</b>", "its last forecast ends after its day"],
        [gmark("done") + " <b>Completed</b>", "its tasks are done and its parts work, or you say so. With subgoals: all of them are completed"], [gmark("proven") + " <b>Proven</b>", "it then worked for 7 days, a test passed and nothing broke. With subgoals: all of them are proven"]]) + note("It goes back when a part of it breaks. Its 7 days start again once the part works."), id_="p-wgl-when")
    states = wcard("In every state", tile_row(
        state_tile(None, "No goals yet", "Say what everything works toward, in one line.", btn("New goal", "", "plus")),
        state_tile(None, "New goal, from a link", "A link filled this in. Nothing is made before you confirm."),
        state_tile("fix", "A link from last week", "Its day has gone by, so By is empty. Pick another."),
        state_tile("ready", "pi did something alone", "Cursor pagination now belongs to Exports are stable. It stands here for a day.", btn("Undo", "", "rerun")),
        state_tile("fix", "This proposal is out of date", "The goals changed since, or a day in it went by. Ask my-terminal to propose it again.", btn("Not now", "ghost")),
        state_tile("ready", "2 goals that my-terminal proposed were made", "Customers can pay by invoice, A late invoice gets a reminder. It stands here for a day.", btn("Undo", "", "rerun")),
        state_tile(None, "Asked in the chat", "Organise the goals for the launch: the Assistant answers with the same proposal, and you confirm it here.", ""),
        state_tile(None, "A new task", "New task fills in the goal that fits. You see it before you confirm, and can pick another.", ""),
        state_tile("fix", "The goals changed in the meantime", "The proposal is out of date. pi makes it again, and nothing of the old one is saved.", btn("Make it again", "", "rerun")),
        state_tile(None, "pi may do nothing", "All switches are off. Organise with pi still works, and asks for everything. Where no look can start, the card says why and only that pi does nothing by itself.", ""),
        state_tile("fix", "A circle", "Billing launch already helps Checkout works, so Checkout works can&#39;t help it. Nothing was saved.", ""),
        state_tile("fix", "Too deep", "Goals go three levels deep. This would be the fourth.", ""),
        state_tile("fix", "A shared subgoal is late", "Exports are stable is 3 days late. Both goals it helps say so, with the same link.", ""),
        state_tile(None, "Slack not known", "A task of it has no forecast. The goal names that task and shows no number.", ""),
        state_tile("fix", "pi can not look with this model", "The job image on mini1 is too old for a look on a login of a plan. Rebuild it, or choose another default model on Settings.", btn("Open Fleet", "ghost", "chev-r")),
        state_tile("fix", "Its login needs a person", "The login claude on mini1 needs signing in again, so it carries no look. Look at Connections, or choose another default model on Settings.", btn("Open Connections", "ghost", "chev-r")),
        state_tile(None, "Nothing to organise", "The panel pi suggests is gone, and What holds them up takes its place.", ""),
        state_tile(None, "A subgoal taken away", "It stays with the other goals it helps. With none left it stands alone.", ""),
        state_tile(None, "Many goals", "Closed goals are one row. What needs you, is late or ends first stands on top, 8 rows at most, then how many more.", ""), state_tile(None, "A shared subgoal", "It stands under each goal it helps, once each of them is open. Its row is the same.", ""), state_tile(None, "Older than the chart", "The chart starts with the oldest open goal. Earlier has all that happened, by month.", ""), state_tile(None, "As a viewer", "The rows with states, days and counts. No goal&#39;s name, and what happened without its words.", "")), id_="p-wgl-states")
    holds = wcard("What holds them up", lines([(gmark("you"), "Export limit: per API key or per account?", "2 goals", ""), (gmark("work"), "Usage metering for exports", "1 goal", "")]), id_="p-wgl-holds")
    tips = wcard("pi suggests", '<div class="ask1"><p class="ask1__s">Give 5 tasks without a goal a place</p>' + f'<p class="ask1__w">{ptag("api")}4 {ptag("ops")}1</p>' + f'<div class="tk__acts">{btn("Look at it")}{btn("Not now", "ghost")}</div></div>' +
                 lines([(sm("flag"), "New subgoal: Refunds are right", "", ""), (sm("clock"), "Invoices are right, 2 days earlier", "", "")]), id_="p-wgl-tips")
    tick = lambda on: f'<span class="bx{" bx--on" if on else ""}" role="checkbox" aria-checked="{"true" if on else "false"}">{ic("done", "ic ic--sm") if on else ""}</span>'
    plan = [(1, "New subgoal: Refunds are right", "Helps Billing launch. Two tasks are about refunds."), (1, "Refund events in exports belongs to it", "It had no goal."), (1, "Cursor pagination belongs to Exports are stable", "It changes the same endpoint."),
            (1, "Rotate the ops key stays without a goal", "It is upkeep."), (0, "Invoices are right by 10 Jan, not 12 Jan", "Refunds need it first.")]
    proposal = wcard("What pi proposes", '<ul class="gpp">' + "".join(f'<li>{tick(on)}<span><b>{t}</b><small>{w}</small></span></li>' for on, t, w in plan) + "</ul>" + effects([("Billing launch", "7 days of slack", "5 days", "idle")]) +
                     acts(btn("Confirm 4 changes", "primary"), btn("Change it in words", "", "comment"), btn("Not now", "ghost")) + note("Nothing changes before you confirm, and one Undo takes all of it back."), id_="p-wgl-proposal", sub="5 changes, each to keep or leave out")
    may = wcard("What pi may do", wt([("Change", False), ("pi", False)], [
        ["<b>Give a task a goal</b>", onoff("Give a task a goal, alone", True) + " alone, with Undo"], ["<b>Link a goal to another goal</b>", onoff("Link a goal, alone", False) + " asks you"], ["<b>Make, split or join goals</b>", onoff("Make goals, alone", False) + " asks you"],
        ["<b>Change a name or a day</b>", onoff("Change a day, alone", False) + " asks you"], ["<b>Say that a goal is completed or proven</b>", "never: its tasks and parts show it"], ["<b>End a goal</b>", "only you"]]) +
        note("It looks once a day with the roadmap, after a new task, and when you ask. At most $0.40 a time."), id_="p-wgl-may")
    asked = wcard("Proposed by a session", '<div class="ask1"><p class="ask1__s">my-terminal proposes 2 goals for you</p><p class="ask1__w">1h ago. It says it was told: “yes, make both, the launch needs them”</p><ul class="gpp">' + "".join(f'<li>{tick(1)}<span><b>{t}</b><small>{w}</small></span></li>' for t, w in (("New subgoal: “Customers can pay by invoice”", "Helps Billing launch. By 5 Jan. For billing. Every open task with the label invoices is for it.</small><small>“A customer without a card can still buy.”"), ("New subgoal: “A late invoice gets a reminder”", "Helps “Customers can pay by invoice”. By 15 Jan."))) + "</ul></div>" +
                  acts(btn("Preview", "primary", "eye"), btn("Not now", "ghost")) + note("Nothing is made before you confirm, and one Undo takes all of it out."), id_="p-wgl-asked")
    return calm("Goals", "Goals", "", over + f'<div class="gl-2">{news}<div class="wf-stack">{holds}{tips}</div></div>', tabs=views(["Over time", "Map"], "Over time", "Goals views"), end=btn("Organise with pi", "ghost", "layers", sm=False) + btn("New goal", "", "plus", sm=False), below=the_map + cols2_(proposal, may) + asked + cols2_(new, when) + states)


# ---------------------------------------------------------------- WorkGoalPage
def goal_page():
    ask = wcard("It waits for you", ask_first(project=False), id_="p-wgp-ask")
    need = wcard("What it still needs", way() + '<a class="cl-more" href="#">6 tasks are done</a>', id_="p-wgp-needs", sub="5 tasks", end='<a class="link" href="#">Roadmap</a>')
    story = wcard("What happened", f'<div class="gl-2 gl-2--in"><div>{happened(EXPORTS)}</div><div><p class="sk-l">Days of slack</p>{slack_line()}</div></div>', id_="p-wgp-story", end='<a class="link" href="#">Everything</a>')
    looks = wcard("Its parts", f'<div class="wkp">{pg.docs_screen("This week")}<div>{pg.weeks_head(small=True).replace("pg-r--h", "pg-r--h pg-r--sm")}<ul class="pg-rs pg-rs--sm">{pg.lane("Exports", dict(pg.PARTS["api"])["Exports"], small=True)}</ul></div></div>', id_="p-wgp-works", end='<a class="link" href="#">Progress</a>')
    helps = wcard("It helps", f'<ul class="gl-rows">{"".join(goal_row(g) for g in TOP)}</ul>', id_="p-wgp-helps", sub="2 goals")
    rest = ways("p-wgp-rest", [("done", "Completed when", "Exports of api works"), ("tag", "What belongs to it", "the part Exports, or a label"), ("spend", "What it cost", "$11.40 paid"), ("layers", "Plan its tasks", "several at once"), ("issue", "Give it a task", "one that you have"), ("plus", "Help another goal", ""), ("flag", "Say it is completed", ""), ("cancel", "End it", "")])
    fold_ = wcard("The rest of it, opened", props([("Completed when", "its tasks are done and the part Exports of api works"), ("Proven when", "Exports then worked for 7 days, a test passed and nothing broke"), ("A task belongs to it by", f'the part Exports, or the label {code("goal:exports")}'), ("Cost", "$11.40 paid, counted once for both goals"), ("Made", "by ops, 5 Oct"), ("Changed", "its day, from 5 Jan, by sam")]) +
                  acts(btn("Change it", "", "edit"), btn("Change it in words", "", "comment"), btn("Help another goal", "", "plus"), btn("Say it is completed", "ghost", "done"), btn("End it", "ghost")) + note("Each opens a preview, and has an Undo."), id_="p-wgp-more")
    decide = wcard("With a decision to make", '<p class="ask1__s">How long do we keep an export?</p><p class="ask1__t">After 30 days nobody opened one in the last year. Longer takes about 40 GB a month.</p>' + acts(btn("30 days", "answer"), btn("90 days", ""), btn("My own words", "ghost")) +
                   note("What a goal waits for a person to decide stands on its own page and in Needs you, and is answered in either. Decide opens its preview, and it starts no run."), id_="p-wgp-decide", sub="a line of It waits for you, opened")
    parent = wcard("The page of a goal with subgoals", '<p class="pg-say">Billing launch</p>' + lines([(gmark(s[4]), s[1], s[5], "") for s in sorted(subs_of("launch"), key=lambda s: ("late", "you", "work", "no", "done", "proven").index(s[4]))] + [(mark("decide"), "Decisions", "6 open, the first holds up the most", "")]), id_="p-wgp-parent")
    just = wcard("Just made", '<p class="pg-say">Customers can pay by invoice</p><p class="ask1__t">It has no tasks yet, so nothing says when it is completed.</p>' + acts(btn("Plan its tasks", "primary", "layers"), btn("Give it a task", "", "issue"), btn("Undo", "ghost", "rerun")), id_="p-wgp-just", sub="how a new goal opens")
    states = wcard("In every state", tile_row(
        state_tile(None, "Nothing waits for you", "The first panel is gone, and what it still needs leads.", ""),
        state_tile("ready", "Completed", "Completed on 7 Jan, 1 day before its day. The strip counts the 7 days to proven (WorkGoalDone).", ""),
        state_tile("ready", "Its last task is done", "It has no part that can be tested, so it asks once: is it completed?", btn("Completed", "", "done") + btn("Not yet", "ghost")),
        state_tile("fix", "It went back", "Exports broke on 10 Jan, so it is not completed any more. Both goals it helps say so.", ""),
        state_tile("fix", "Later than a goal it helps", "Its day is 20 Jan and the billing launch is on 15 Jan.", btn("Change its day", "")),
        state_tile(None, "No day", "It takes the day of the first goal it helps, and says whose day that is.", ""),
        state_tile(None, "It helps nothing", "It stands on the right of the map, beside the other goals.", "")), id_="p-wgp-states")
    return calm("Goals", "Exports are stable", f'{ptag("api")} By 8 Jan, 2 days of slack', track("5 Oct", "exports", "5 tasks to go") + cols2_(ask, helps) + need + story + looks + rest, crumbs=("Goals",), end=btn("Change it", "", "edit", sm=False), below=cols2_(decide, just) + cols2_(fold_, parent) + states, lead=WHAT["exports"])


# ---------------------------------------------------------------- Home, Projects, a project
def goals_card(id_, title="Goals"):
    """The goals, and the two days that come first."""
    days = lines([(gmark("you"), "Exports are stable", f'{ptag("api")}8 Jan', ""), (gmark("work"), "Invoices are right", f'{ptag("billing")}12 Jan', ""), (gmark("done"), "The API is safe to build on", "completed, 2 of 7 days", "")])
    return wcard(title, f'<ul class="gl-rows">{"".join(goal_row(g) for g in TOP)}</ul>{days}', id_=id_, end='<a class="link" href="#">All</a>')


def next_line():
    """What should pi do next, as one line. It takes the sentence to New task, where a person writes the rest or lets pi draft it."""
    return f'<div class="nxt" id="whc-next">{pi_avatar()}<input type="text" placeholder="What should pi do next?" aria-label="What should pi do next?">{btn("Write the task", "", "edit")}</div>'


def seg_hours():
    return '<div class="seg seg--sm" role="group" aria-label="Range">' + "".join(f'<button type="button" aria-pressed="{"true" if h == "3h" else "false"}">{h}</button>' for h in ("1h", "3h", "24h")) + "</div>"


# A project with more than its lines hold (#1884): each run at work has a line, the questions share one, the reviews have their own, and the rest is a number.
BUSY = [("web", l, k, a, b, f"gh-{i:02d}aa", w) for i, (l, k, a, b, w) in enumerate([
    (0, "done", "13:18", "13:36", "web#498"), (0, "run", "13:38", None, "web#507, running on mini1"), (1, "done", "13:40", "13:56", "web#499"), (1, "run", "13:58", None, "web#520, running on mini2"),
    (2, "done", "14:02", "14:24", "web#502"), (2, "done", "14:26", "14:42", "web#509"), (2, "run", "14:44", None, "web#521, running on build3"), (3, "parked", "13:15", "13:16", "web#415 asked you at 13:16"), (3, "parked", "13:42", "14:00", "web#433 asked you at 14:00")])]
BUSY_REVIEWS = [("web", a, b, f"gh-{i}r0c", f"a review of web#{n}") for i, (a, b, n) in enumerate([("13:46", "13:52", 498), ("14:08", "14:14", 499), ("14:30", "14:36", 502), ("14:54", "15:01", 509), ("15:22", "15:28", 511), ("15:33", None, 516)])]


def home_calm():
    you = wcard("Needs you", ask_first("<span>Holds up two goals</span><span>2 pictures</span>") + ask_lines(["raise", "ups"]) + '<a class="cl-more" href="#">All 10 on Tasks</a>', id_="p-whc-you")
    chart = run_summary(reviews=HOME_REVIEWS).split('<p class="rsum__sum">')[0]
    full = wcard("A busy project, and what has no room", run_summary(BUSY, BUSY_REVIEWS, {"web": 3}).split('<p class="rsum__sum">')[0], id_="p-whc-busy", sub="18 in 3 hours, 6 of them reviews")
    sent = rows_([(sm("bolt"), "my-terminal sent 3 answers today, for runs of $4.20 at most <small>See each in the audit log</small>", btn("Stop", "", "cancel"))])  # Issue #1736: a session that answers for a person
    today = wcard("Today", chart + sent, id_="p-whc-today", help_="Today", end=seg_hours() + '<a class="link" href="#">What pi did</a><a class="link" href="#">Timeline</a>')
    first, *rest = SUGGEST
    tips = wcard("pi suggests", f'<div class="ask1"><p class="ask1__s">{first[1]}</p><p class="ask1__t">{first[2]}</p><div class="tk__acts">{btn(first[4])}{btn("Not now", "ghost")}<a class="cl-more on-phone" href="#">{len(rest)} more</a></div></div>' + lines([(sm(i), t, "", "") for i, t, *_ in rest]), id_="p-whc-tips")
    week = wcard("Last 7 days", f'<p class="wk__tot"><span><b>{sum(m for _, _, m in DAYS)}</b> merged</span><span><b>${sum(v for _, v, _ in DAYS):.2f}</b> paid</span></p>{week_svg(DAYS)}', id_="p-whc-week", end='<a class="link" href="#">The week</a>')
    first_words = wcard("What should pi do next? opens this", '<p class="ask1__t">Type it in your own words, or start from one of these.</p><div class="gl-pick">' + "".join(f'<button type="button" class="chip">{n}</button>' for n in ("Fix a bug", "Add tests", "Update dependencies", "Review a pull request", "Write docs")) + "</div>", id_="p-whc-start")
    morning = wcard("In the morning Today opens with this", '<p class="wk__tot"><span><b>3</b> merged</span><span><b>1</b> failed</span><span><b>1</b> goal proven</span></p>' +
                    lines([(gmark("proven"), "Checkout works is proven", ptag("web"), ""), (mark("fix"), "Cache the export list failed twice", ptag("web"), "")]) + '<a class="cl-more" href="#">All that pi did</a>', id_="p-whc-morning", sub="since you were last here, 18:05 yesterday")
    menu = wcard("Menu, on a phone", '<div class="cols-menu">' + lines([(f'<span class="{slot_class("wf-pdot", p)}" aria-hidden="true"></span>', p, "", "") for p, _ in SIDEBAR_PROJECTS] + [(sm("folder"), "All projects", "", "")]) +
                 lines([(sm("bolt"), "Automations", "", "")] + [(sm(i), n, "3 problems" if n == "Fleet" else "", "") for i, n in SYSTEM_NAV] + [(sm("fleet"), "System", "", "")]) + "</div>" + note("The same pages as the sidebar. New task stands in the bar on top."), id_="p-whc-menu")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs you", "The panel is one line, Nothing needs you, and Goals leads.", ""),
        state_tile(None, "No goals yet", "One line in that panel: say what this works toward.", btn("New goal", "", "plus")),
        state_tile("fix", "A goal is late", "The sentence under the greeting says it: The billing launch is 3 days late.", ""),
        state_tile("fix", "A machine does not answer", "The sentence under the greeting says it: build3 is away since 14:20, and 2 tasks wait for it.", btn("Open build3", "")),
        state_tile("fix", "Something could not be read", "The panel says what could not be read. It never says that nothing needs you.", ""),
        state_tile("fix", "The page is not live", "Only then a line says so, on top: Not live since 15:20.", ""),
        state_tile(None, "Nothing is pinned", "The panel is not there. A kept page has the button that pins it.", ""),
        state_tile(None, "Nothing ran today", "Today is one line: nothing ran, and what is next.", ""),
        state_tile(None, "As a viewer", "Counts and states, with no question, no answer and no goal&#39;s name. The line to type in is not there.", ""),
        state_tile(None, "Before the first task", "One line stands here (WorkFirstRunCalm).", "")), id_="p-whc-states")
    return calm("Home", "Good afternoon, ops", "The billing launch is on time. One answer from you keeps it that way.", next_line() + cols2_(you, goals_card("p-whc-goals")) + strip("p-whc-work") + today + pins_calm("p-whc-pins") + cols2_(tips, week), below=morning + full + cols2_(first_words, menu) + states)


def projects_calm():
    row = lambda p, goal, parts, you, off="": [f'<a class="pcl" href="#">{ptag(p)}</a>{f"<small class=pcx>{off}</small>" if off else ""}', goal, parts, f'<span class="wf-badge pcy">{you}</span>' if you else ""]
    m = lambda p: f'{pg.marks(p)}'
    none = lambda t: f'<a class="link" href="#">{t}</a>'
    t = wt([("Project", False), ("Works toward", False), ("What works", False), ("Needs you", True)], [
        row("api", "Billing launch, Customers help themselves", m("api"), 2, "Main is red for 6 hours"), row("web", "Billing launch, Customers help themselves", m("web"), 2), row("billing", "Billing launch", m("billing"), 1),
        row("docs", "Customers help themselves", none("Name them"), 2), row("ops", none("Set one"), none("Name them"), 0)], "pct")
    states = wcard("In every state", tile_row(
        state_tile(None, "No projects yet", "One line and New project.", btn("New project", "", "plus")),
        state_tile("fix", "Something is off", "One line under the project&#39;s name, the worst first. What is fine says nothing.", ""),
        state_tile(None, "No goal, or no parts", "Set one and Name them open the form where they are missing.", ""),
        state_tile(None, "New project", "It opens its own page. The form does not stand under the list.", ""),
        state_tile(None, "Many projects", "What needs you first, then what is late, then by name.", "")), id_="p-wpc-states")
    soon = wcard("Coming up", lines([(gmark("done"), "The API is safe to build on", "proven from 14 Dec", ""), (gmark("you"), "Exports are stable", f'{ptag("api")}8 Jan', ""), (gmark("work"), "Invoices are right", f'{ptag("billing")}12 Jan', ""), (sm("flag"), "Billing launch", "15 Jan", "")]), id_="p-wpc-soon", end='<a class="link" href="#">Timeline</a>')
    merged = wcard("Merged", hbars([("web", 31), ("api", 23), ("billing", 9), ("docs", 6)]), id_="p-wpc-merged", sub="30 days")
    return calm("Projects", "Projects", "", f'<section class="wf-card" id="p-wpc-list" data-panel aria-label="Projects">{t}</section>' + cols2_(soon, merged), tabs=views(["Projects", "Timeline", "Lists"], "Projects", "Projects views"), end=btn("New project", "", "plus", sm=False), below=states)


def project_calm():
    off = f'<p class="calm-off" id="p-wprc-off" data-panel>{ic("attention", "ic ic--sm")}<span><b>Main is red for 6 hours.</b> pi is on it.</span><a class="link" href="#">Open</a></p>'
    toward = wcard("Exports are stable", f'<p class="ask1__t">{WHAT["exports"]}</p>' + '<p class="gh">Helps <a href="#">Billing launch</a> and <a href="#">Customers help themselves</a></p>' + lines([(gmark("you"), "Export limit", "waits for you", ""), (gmark("work"), "Clear error for expired keys", "working", ""), (gmark("work"), "Export filters", "in review", "")]) + '<a class="cl-more" href="#">2 more, and 3 other goals</a>', id_="p-wprc-goal", sub="by 8 Jan", end='<a class="link" href="#">Change the goal</a>')
    you = wcard("Needs you", ask_first(project=False) + ask_lines(["soap"], project=False), id_="p-wprc-you")
    order = sorted(pg.PARTS["api"], key=lambda x: "x43210".index(x[1][-1]))
    chips = '<ul class="wk">' + "".join(f'<li><i class="pg-s pg-s--{s[-1]} tone-{pg.PST[s[-1]][1]}" role="img" aria-label="{pg.PST[s[-1]][2]}" title="{pg.PST[s[-1]][2]}">{gicon(pg.PST[s[-1]][0])}</i>{n}</li>' for n, s in order) + "</ul>"
    parts = wcard("What works", f'<div class="wkp">{pg.docs_screen("This week")}<div><p class="pg-say">{pg.works("api")} of {len(pg.PARTS["api"])} parts work</p>{chips}</div></div>', id_="p-wprc-works", end='<a class="link" href="#">Progress</a>')
    nxt = wcard("Next", lines([(gmark("you"), "Rate limit docs page", "Exports are stable", ""), (gmark("line"), "Retry exports on HTTP 429", "Exports are stable", ""), (gmark("no"), "Cursor pagination", "no goal", "")]), id_="p-wprc-next", end='<a class="link" href="#">Roadmap</a>')
    paid, cap, pct = paid_week("api", 40)
    done = wcard("Delivered", '<p class="wk__tot"><span><b>23</b> merged</span><span><b>$1.40</b> each</span><span><b>0</b> reverted</span></p>' + meterrow("Paid this week", "", pct, paid, cap) + lines([(gmark("done"), "Rate limits hold", "completed 7 Dec, 2 of 7 days", ""), (gmark("proven"), "Webhooks arrive", "proven 2 Nov", "")]), id_="p-wprc-done", sub="30 days")
    more = ways("p-wprc-rest", [("chain", "How work runs in api", "4 automations"), (mark("fix"), "Health", "1 of 3 targets is off"), ("layers", "Council", "in shadow, 9 of 10"), ("info", "What api knows", "pi proposes a note"), ("pie", "The week", "what each task was for"), ("plus", "New view", "or let pi draw one")], "The rest of api")
    knows = wcard("What api knows, opened", '<p class="pg-say">pi proposes a note</p><p class="ask1__t">Run the export tests with EXPORT_FAKE=1. The real exporter needs the staging key.</p>' + acts(btn("Adopt", "", "done"), btn("Edit, then adopt", "ghost", "edit"), btn("Dismiss", "ghost")) + '<a class="cl-more" href="#">All 14</a>', id_="p-wprc-knows")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing is off", "The line on top is gone. All good is not said.", ""),
        state_tile(None, "One goal", "The line under the tasks leaves the other goals out.", ""),
        state_tile(None, "No goal yet", "The panel lists what is in Now, with one line: say what this works toward.", btn("New goal", "", "plus")),
        state_tile(None, "No parts yet", "What works is one line that offers to name them.", btn("Name the parts", "", "plus"))), id_="p-wprc-states")
    return calm("Projects", "api", "", off + cols2_(you, toward) + parts + cols2_(nxt, done) + more, crumbs=("Projects",), tabs=views(PROJECT_TABS, "Overview", "Project views"), below=knows + states)


# ---------------------------------------------------------------- the Roadmap, by goal
def roadmap_calm():
    grid = f'<section class="wf-card" id="p-wrc-road" data-panel aria-label="The roadmap by goal">{road()}</section>'
    tip = wcard("pi suggests", '<div class="ask1"><p class="ask1__s">Move Retry exports on HTTP 429 into Now</p><p class="ask1__w">Now is full, so Mail a link goes to Next</p></div>' +
                effects([("Exports are stable", "2 days of slack", "20 days", "ok"), ("Customers can schedule an export", "25 days of slack", "18 days", "idle")]) + acts(btn("Move it"), btn("Not now", "ghost")), id_="p-wrc-tip")
    changed = wcard("Changed today", rows_([(gmark("line"), "Retry exports on HTTP 429 to Next", "Exports are stable needs it"), (gmark("no"), "A read-only GraphQL API stays in Later", "no goal")]), id_="p-wrc-changed", end='<a class="link" href="#">All, with Undo</a>')
    over = wcard("With the mouse on a task, its goal stays", road(("exports", "Rate limit docs page")), id_="p-wrc-over", sub="the rest steps back. On a goal: everything that helps it stays")
    own_ = wcard("Your own move, before you confirm it", '<p class="pg-say">Export filters to Later</p>' + effects([("Exports are stable", "2 days of slack", "not in time", "failed"), ("Billing launch", "7 days of slack", "waits for it", "failed"), ("Customers help themselves", "14 days of slack", "waits for it", "failed")]) +
                acts(btn("Confirm the move", "primary"), btn("Cancel", "ghost")), id_="p-wrc-own")
    rest = ways("p-wrc-rest", [("config", "How this roadmap is kept", "pi asks before Now"), ("rerun", "Last update", "today 06:00"), ("edit", "Edit goals", "6 goals"), ("layers", "A plan: schedule an export", "0 of 4 done"), ("comment", "Decisions", "6 open"), ("shield", "What the council flagged", "1 item")])
    plan = wcard("A plan, opened", '<p class="pg-say">A customer can schedule an export, and gets it by mail</p>' + props([("Confirmed", "by ops, today 08:40"), ("By", "15 Jan"), ("Keeps moving", "until 8 Jan at the latest")]) + acts(btn("Open the plan", "", "chev-r"), btn("Close plan", "ghost")) + note("Close plan shows a preview first. It closes no issue and stops no run."), id_="p-wrc-plan")
    kept = wcard("How this roadmap is kept, opened", '<div class="seg" role="group" aria-label="How far pi may go">' + "".join(f'<button type="button" aria-pressed="{"true" if n == "Keep" else "false"}">{n}</button>' for n in ("Off", "Advise", "Keep", "Drive")) + "</div>" + props([("Kept by", "pi orders Next and Later, and asks before Now"), ("Limits", "5 in Now, 3 moves an update"), ("Runs", "every day at 06:00, and after a merge"), ("Drive", "in shadow: it starts nothing")]) + acts(btn("Preview the change", "", "eye")), id_="p-wrc-kept")
    states = wcard("In every state", tile_row(
        state_tile(None, "No goals yet", "Now, Next and Later stand as they do today, without rows, and one line offers to name a goal.", btn("New goal", "", "plus")),
        state_tile("fix", "A goal with nothing in Now", "Its row says so when it ends first or gets late, and pi proposes the item that helps it most.", ""),
        state_tile(None, "A goal of another project", "Its items in this project have a row here, with the other project&#39;s tag.", ""),
        state_tile(None, "An item without a goal", "It stands in the last row. That is allowed. Drag it to a goal&#39;s row to give it one.", ""),
        state_tile(None, "More than 6 items in a lane", "The first 6 of a goal, and how many more.", ""),
        state_tile("ready", "All of it is proven", "The goal and its rows become part of the last line: 3 proven goals.", ""),
        state_tile(None, "You said it is completed", "Completed, you said so on 7 Dec. What it still had in Next or Later moves to No goal, and says which goal it came from.", ""),
        state_tile("fix", "A part broke", "Rate limits broke on 10 Dec. Its row and the goal above it are open again, and its days start again.", btn("Open the part", "")),
        state_tile("fix", "7 days, and no test passed", "It waits for a test of main. Nothing else is missing.", btn("Test main now", "", "play")),
        state_tile("fix", "A forecast is missing", "The effect says not known for that goal, and names the item.", ""),
        state_tile(None, "A move no goal feels", "The preview says that no goal changes.", ""),
        state_tile(None, "As a viewer", "The rows with their day and counts. No goal&#39;s name, no title, no move.", "")), id_="p-wrc-states")
    return calm("Projects", "api", "", grid + cols2_(tip, changed) + rest, crumbs=("Projects",), tabs=views(PROJECT_TABS, "Roadmap", "Project views"), end=btn("Update now", "", "rerun", sm=False), below=over + cols2_(own_ + plan, kept) + goal_decisions() + states)


CSS24 = """
/* a line that opens has an arrow (27 Dec): of the 83 lines on the first calm pages none showed that it opens */
.way li > a::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.au a, .mr a, .pl a, .pu a, .mslot a { position: relative; } .au.au a, .mr.mr a, .mr.mr .mr__h, .pl.pl a, .pu.pu a, .pu.pu .pu__h { padding-right: 24px; }
.au a::after, .mr a::after, .pl a::after, .pu a::after, .mslot a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); } .mslot a::after { top: 20px; right: 16px; margin: 0; }
.way li > a > span { flex: 1; min-width: 0; } .wf-nav > a.cs-in { color: var(--ink); } .wf-side .wf-nav > a { height: 36px; } .wf-projs > a[aria-current="page"] { background: var(--surface-2); color: var(--ink); font-weight: 750; }
.pcl { display: inline-flex; align-items: center; gap: 8px; text-decoration: none; } .pcl::after { content: ""; width: 7px; height: 7px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); } #p-whc-start .chip { border: 0; } .seg--sm button { padding: 3px 9px; font-size: 12px; } .cols-menu { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 44px; }
.cs-p { margin-left: auto; font-size: 12px; }
.offpage { display: grid; gap: 18px; margin-top: 34px; padding-top: 22px; border-top: 2px dashed var(--line); }
.offpage__h { margin: 0; color: var(--ink-faint); font-size: 13px; line-height: 18px; font-weight: 650; }
.nxt { display: flex; align-items: center; gap: 12px; padding: 8px 10px 8px 14px; border-radius: 999px; background: var(--surface); } .nxt input { flex: 1; min-width: 0; padding: 8px 0; border: 0; background: none; color: var(--ink); font: inherit; font-size: 15px; } .nxt input::placeholder { color: var(--ink-muted); opacity: 1; } .nxt:focus-within { box-shadow: 0 0 0 2px var(--ink); } .nxt input:focus { outline: none; } .nxt .btn { flex: none; }
.gm-g__w { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.gh { margin: -6px 0 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .gh a { color: inherit; }
.calm .fl { padding: 14px 16px 10px; } .calm .fl__s { padding: 10px 14px 24px; } .calm .fl__s b { font-size: 26px; line-height: 32px; }
.calm .wk-chart { max-height: 150px; } .calm .wk__tot { margin: 0; }
.pn { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 16px; margin: 0; padding: 0; list-style: none; } .pn a { display: grid; gap: 8px; color: var(--ink); font-size: 13.5px; line-height: 18px; font-weight: 600; text-decoration: none; overflow-wrap: anywhere; }
.pn-ok { fill: var(--ok); } .pn-gone .pg-i0 { fill: none; stroke-dasharray: 4 4; } .pn-gone + span { color: var(--ink-muted); font-weight: 500; } .pn small { display: block; font-size: 12px; line-height: 16px; }
.hb { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; } .hb li { display: grid; grid-template-columns: 74px minmax(0, 1fr) 28px; gap: 12px; align-items: center; font-size: 14px; } .hb .wf-ptag { justify-self: start; } .hb svg { display: block; width: 100%; } .hb rect { fill: var(--ok); } .hb b { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.wkp { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 24px; align-items: center; } .wkp .pg-say { margin: 0 0 14px; }
.way { display: grid; margin: 0; padding: 0; list-style: none; } .way li { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 16px; align-items: center; } .way li + li:not(:last-child) { border-top: 1px solid var(--line); }
.way a { display: flex; align-items: center; gap: 12px; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; } .way a span { display: grid; } .way small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.way li > svg { display: block; width: 100%; overflow: visible; } .way text { font-size: 12px; fill: var(--ink-muted); } .way .way-t { font-weight: 700; fill: var(--ink); }
.way-l b { color: var(--ink-muted); font-size: 12.5px; line-height: 22px; } .way .way-l + li { border-top: 0; }
.way-b { fill: var(--running); } .way-b--line { fill: var(--idle); } .way-b--you { fill: var(--parked); } .way-day { stroke: var(--ok); stroke-width: 2; }
.wk { display: flex; flex-wrap: wrap; gap: 10px 26px; margin: 0; padding: 0; list-style: none; font-size: 14.5px; line-height: 20px; font-weight: 600; } .wk li { display: inline-flex; align-items: center; gap: 8px; }
.wk .pg-s { width: 24px; height: 24px; border-radius: 8px; }
.pct td { padding-block: 16px; vertical-align: middle; font-size: 14.5px; } .pct .pcx { display: block; margin-top: 4px; color: var(--attention-ink); font-size: 12.5px; line-height: 17px; }
.pct .wf-ptag { height: 24px; padding: 0 9px; font-size: 13px; } .pcn { color: var(--ink-faint); } .pcy { margin-left: 0; }
.gpp { display: grid; margin: 0; padding: 0; list-style: none; } .gpp li { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; } .gpp li:first-child { border-top: 0; padding-top: 0; } .gpp li > span:last-child { display: grid; } .gpp small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.bx { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 6px; box-shadow: inset 0 0 0 1.5px var(--ink-faint); } .bx--on { background: var(--primary); color: var(--on-primary); box-shadow: none; }
#p-wgl-may td { white-space: normal; }
#p-wgl-when td { white-space: normal; } #p-wgl-when td:first-child { white-space: nowrap; } #p-wprc-rest { max-width: 640px; }
#p-wgl-when .gl-m { width: 20px; height: 20px; border-radius: 6px; margin-right: 6px; vertical-align: middle; }
@media (max-width: 760px) { .nxt { padding: 6px 6px 6px 16px; } .nxt > :first-child { display: none; } .pn { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 12px; } .pn li:nth-child(n + 4), #p-whc-tips .cl { display: none; } .pn a { font-size: 12px; line-height: 16px; } .wkp { grid-template-columns: minmax(0, 1fr); } .wkp .pg-f { max-width: 220px; } .way li { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 8px 0; } .way li > svg { height: 26px; } .way .way-l { padding: 10px 0 0; } .way .way-l > svg { display: none; } .way .way-b { transform: translateY(-9px); } .way .way-w { display: none; } .calm .fl__row { grid-template-columns: repeat(3, minmax(0, 1fr)); row-gap: 8px; } .calm .fl__s { padding-inline: 10px 6px; } .calm .fl__l { min-height: 36px; font-size: 12.5px; line-height: 17px; } .pct :is(th, td):nth-child(2) { display: none; } }
"""

CARDS24 = [
    ("WorkGoals", 1500, 1440, "Goals over time: every goal with its subgoals, what happened to each and when, and how they hang together", "Goals", goals_page),
    ("WorkGoalPage", 1500, 1440, "One goal: what waits for you, what it still needs, what happened until now, what it helps", "Exports are stable, Goals", goal_page),
    ("WorkHomeCalm", 1300, 1440, "Home, calm: what needs you, whether the goals are on time, and today", "Home, calm", home_calm),
    ("WorkProjectsCalm", 1100, 1440, "Projects, calm: one line for each project", "Projects, calm", projects_calm),
    ("WorkRoadmapCalm", 1600, 1440, "A project's Roadmap by goal: what each goal has in Now, Next and Later, and what a move does to the goals", "Project api, Roadmap by goal", roadmap_calm),
    ("WorkProjectCalm", 1500, 1440, "A project, calm: what is off, what waits for you, what it works toward, what works", "Project api, calm", project_calm),
]

BOUND = "It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks."
README24 = {
    "WorkGoals": rd("Goals over time: every goal with its subgoals, what happened to each and when, and how they hang together.",
                    "- **Over time** is the first tab: a row for each goal, with its projects, its state, its own day and its slack. It is made for many. What needs you, is late or ends first stands on top, 8 goals at most, then how many more. The filters are All, Needs you, Late, On time, No day, Completed and Proven, and one project. A goal that is completed or proven stands under those that are not.\n"
                    "- **Subgoals** stand under their goal, once you open it, and theirs under them. The first goal is open. A closed one says how many it has. A subgoal that helps two goals has a row under each, and it is the same subgoal.\n"
                    "- **The bar is the goal's life**: blue while it was worked on, purple while it waits for you, red while it was late, light green since it is completed, full green since it is proven. From today on it is dashed until its own day, or until the day it is proven. The line is today.\n"
                    "- **The marks are what happened**: it or a subgoal was completed (one check) or proven (two checks), its day moved, it went back or got late. A mark opens the line that says it.\n"
                    "- **What happened** says the same in words, the newest first: when, what, which goal, why, and what it did to the goal's slack. It can show one kind alone. The 5 latest stand here, Earlier has all of them by month. An event comes from the record, never from a sentence that pi makes up.\n"
                    "- **The tab Map** shows how goals hang together: subgoals on the left, the goals they help on the right, a line for each help. A subgoal that helps two goals stands once, with two lines.\n"
                    "- **A subgoal** is its state, its name, its day or since when, how many of its items stand in Now on the roadmap, and its project. **A goal** is its name, what it is for, its day, its slack and how many subgoals are completed and proven.\n"
                    "- **A line has the state's colour**: what waits for you is the thickest, what has not started is dashed.\n"
                    "- **On a phone** a row has its bar under its name, and the map is a list. There a shared subgoal stands under each goal it helps and says which other one.\n"
                    "- **What holds them up**: the requests and tasks that hold up a goal, the one that holds up the most goals first.\n"
                    "- **pi suggests**: how the goals could be organised better, the first one to look at here: tasks without a goal, a new subgoal, a link, another day. **Organise with pi** asks for a look at all of it.\n"
                    "- **What pi proposes** is one set of changes, each to keep or leave out, with what it does to the goals' slack. One Confirm, one Undo. The same set comes from the Assistant.\n"
                    "- **What pi may do** is a person's to set, a kind of change at a time, as a roadmap's is. Giving a task a goal is on, since it starts nothing and has an Undo. pi never says that a goal is completed or proven, and only a person ends one.\n"
                    "- **Proposed by a session** (#1912) is new goals that a session in a terminal prepared for you, where you let it under Settings > Access: whose session, the words it says you gave, and a box for each goal with all it holds. Preview, Not now and one Undo, as for pi's. Only a person who changes things sees it.\n"
                    "- **New goal** asks for a name, what it is for in one sentence, a day if there is one, and the goals it helps, more than one if you like. A preview and a Confirm follow. A link can fill it in (#1912): the form then says so, and says what of the link could not be.\n"
                    "- **Three levels** at most: a goal, its subgoals and theirs. 8 subgoals under one goal at most. There is no limit on goals.\n"
                    "- **Its other states** stand under the page on this card, never on it.",
                    ["p-wgl-time", "p-wgl-news", "p-wgl-map", "p-wgl-holds", "p-wgl-tips", "p-wgl-proposal", "p-wgl-may", "p-wgl-asked", "p-wgl-new", "p-wgl-when", "p-wgl-states"],
                    "Each goal with its day and the goals it helps; each goal's state from its tasks, its parts (#1668) and its subgoals; its slack over that path; the tasks that have no goal. What happened: each change of a goal's state, day or slack is kept with its time, who did it and the task behind it.",
                    "The same work often serves two goals. Drawn once with two lines, one late subgoal shows at a glance what it holds up. A task belongs to one goal, and the goal is what helps several, so nothing is counted twice.\n\nThe map led until 27 Dec. With two goals it reads well, with fourteen it is a knot, and it never said what happened or when. The owner missed exactly that, so time leads and the map is a tab.\n\n" + BOUND, PGOL),
    "WorkGoalPage": rd("One goal: what waits for you, what it still needs, what happened until now, and which goals it helps.",
                       "- **The strip on top** is the goal from its start to its proof: started, completed, proven, each with the day it was or is to be. Completed is the day the goal has, and what its slack counts to. Proven comes at least 7 days later.\n"
                       "- **Its project** stands beside its day, under the name, and then what the goal is for, in the sentence of the person who made it.\n"
                       "- **It waits for you** leads, with what it is about, what pi suggests and why, and the answers. It is not there when nothing waits.\n"
                       "- **It helps**: each goal it helps, with its projects and one mark for each of that goal's subgoals.\n"
                       "- **What it still needs**: its open tasks as bars in time, by the lane of the roadmap they stand in, with today, the goal's own day, and how many are done. Roadmap opens its row. A goal with subgoals has those here instead. A task without a forecast has no bar and says so.\n"
                       "- **What happened**: a line for each thing that changed the goal, the newest first, with its day, who or what did it, why, and what it did to the slack. Beside it the days of slack from the day it was made until today: a step down is where it lost time. On a phone the 3 newest stand here. Everything opens all of it, with the tasks that were merged.\n"
                       "- **Its parts**: the newest picture and the last 10 weeks of the parts it is about (WorkProgressCalm).\n"
                       "- **The rest of it** is a line each: when it is completed and proven, what belongs to it, what it cost, Plan its tasks, Give it a task, helping another goal, saying it is completed, and End it. Change it stands on top.\n"
                       "- **A goal that was just made** opens with Plan its tasks. That opens New task with the goal filled in: pi drafts up to 8 tasks, and a person confirms them. **A goal whose work is done** is WorkGoalDone.\n"
                       "- **Its other states** stand under the page on this card, never on it.",
                       ["p-goal-track", "p-wgp-ask", "p-wgp-helps", "p-wgp-needs", "p-wgp-story", "p-wgp-works", "p-wgp-rest", "p-wgp-just", "p-wgp-more", "p-wgp-parent", "p-wgp-states"],
                       "The goal with its path and slack; its first request, as Needs you has it; its cost, counted once.",
                       "A person opens a goal to see what it waits for. Whether to believe its day depends on how it went until now, so that stands here too. The rest is a line at the foot of the page.\n\n" + BOUND, PGLP),
    "WorkHomeCalm": rd("Home, calm: what needs you, whether the goals are on time, and today.",
                       "- **One sentence** under the greeting: the goal that ends first, and what it needs from you.\n"
                       "- **What should pi do next?** is one line to type in. It takes the sentence to New task, where you write the rest or let pi draft it.\n"
                       "- **Needs you**: the first request, to answer here: what it is about, what pi suggests and why, the choices and your own words. What it holds up stands above it. Details opens it whole. Two more are lines that say what they are about, the rest a number.\n"
                       "- **Goals**: each with its day, the projects that work toward it, its slack, a mark for each subgoal and how many are proven. Under them the two subgoals whose day comes first, with their project, and a goal that was completed and is not proven yet.\n"
                       "- **Where the work is**: the six lanes as numbers. Needs you is the number of the sidebar, everything that waits for a person, so there are never two.\n"
                       "- **Today**: what ran and what is next, as bars. **The reviews of a project** are teal, a colour that nothing else has, and always its last line (#1884). No word stands beside them. One at work reaches the line of now, and one that failed is red. Every run at work has a line, the questions that wait share one, and what has no room is a number beside the project, such as 3 more, which opens them. The ? says what each colour is. What pi did opens the same as a list. In the morning it opens on the night: from when you were last here, at least 3 hours and at most 24, with what was merged, what failed, and a goal that was completed or proven (#1724). Under it, what a session answered for you today, with the way to each and Stop (#1736).\n"
                       "- **Pinned**: each pinned page or file as a small picture with its name, the first three on a phone. Who pinned it, how long it stays and Unpin are on hover, and on All kept pages. One that is gone says so.\n"
                       "- **pi suggests**: the first one with its reason, to try here, and the others as lines. On a phone those are a number.\n"
                       "- **Last 7 days**: what was merged each day, and what was paid.\n"
                       "- **All that is fine says nothing.** The problems stand beside System in the sidebar.\n"
                       "- **Its other states** stand under the page on this card, never on it.",
                       ["p-whc-you", "p-whc-goals", "p-whc-work", "p-whc-today", "p-whc-pins", "p-whc-tips", "p-whc-week", "p-whc-busy", "p-whc-states"],
                       "What Home has today. The order of Needs you by how many goals a request holds up (#1674).",
                       "Home had 12 panels and 1,650 words over five screens, and said six times what needs a person. The first drawing had three panels, and the owner found it too clean. So what came back is what a person reads at a glance: numbers, bars and pictures. #1675 names where each panel goes, so nothing is lost.\n\n" + BUILT_BOUND, BHMC),
    "WorkProjectsCalm": rd("Projects, calm: one line for each project.",
                           "- **A line**: the project, the goals it works toward, a mark for each part, and how many things need you.\n"
                           "- **What is off** is one line under its name, the worst only. A project where all is fine has none.\n"
                           "- **The order**: what needs you first, then what is late, then by name.\n"
                           "- **Coming up**: the next days that a goal has, its own or the day it is proven.\n"
                           "- **Merged**: one bar for each project, over 30 days.\n"
                           "- **New project** opens a page of its own.\n"
                           "- **Its tabs**: Projects, Timeline and Lists (WorkTimelineCalm, WorkListsCalm), as today.\n"
                           "- **On a phone** the goals leave the line; they stand on the project.\n"
                           "- **Its other states** stand under the page on this card, never on it.",
                           ["p-wpc-list", "p-wpc-soon", "p-wpc-merged", "p-wpc-states"], "What Projects had on 28 December 2026, with the goals of #1674 and the parts of #1668.",
                           "A card for each project had about eleven facts, most of them fine. A person looks here for the project to open.\n\n" + BUILT_BOUND, BPJS),
    "WorkRoadmapCalm": rd("A project's Roadmap by goal: what each goal has in Now, Next and Later, and what a move does to the goals.",
                          "- **Each goal stands above its subgoals**, the one that ends first on top, with its slack, a mark for each subgoal, and how many are completed and proven. A subgoal of this project has a row with its items. Those of other projects are a link. One that helps two goals stands under the first and is named under the other. **The last row** has the items without a goal.\n"
                          "- **When** closes every row, the goal's and each subgoal's: the day it is completed and the day it is proven. An outline is still to come and says by when or from when. Between the two it counts the 7 days.\n"
                          "- **A goal stays here** until it and all of its subgoals are proven. After that it is part of the last line. A row whose tasks are done says how many, and opens them.\n"
                          "- **With the mouse on a task its goal stays**: its row, and the goals that one helps. The rest steps back, and a small sheet under the lane names the goal, its day and what it helps. On a goal it is the other way round: everything that helps it stays. The keyboard does the same. Nothing stands only there: on a phone, without a mouse, the goal stands above its tasks as always.\n"
                          "- **Now, Next, Later** are the lanes of today, with the same limit and the same order. Dragging an item sideways moves it to another lane, and to another row gives it another goal. Each item also has a Move menu.\n"
                          "- **A move says what it does to the goals** before it is confirmed: each goal's slack before and after. A goal without a change is not named.\n"
                          "- **pi suggests** one move, the one that helps the goals most, with the same effect beside it. It never moves what a person placed.\n"
                          "- **Changed today**: each move of the roadmap's flow with the goal it was for. All, with Undo, opens the last update (WorkRoadmapRunCalm).\n"
                          "- **The rest of it** is a line each: how the roadmap is kept (Off, Advise, Keep, Drive), its last update, Edit goals, its plans, the open decisions, and what the council flagged. Update now stands on top.\n"
                          "- **Its other states** stand under the page on this card, never on it.",
                          ["p-wrc-road", "p-wrc-tip", "p-wrc-changed", "p-wrc-rest", "p-wrc-own", "p-wrc-plan", "p-wrc-kept", "p-wrc-decisions", "p-wrc-states"],
                          "The roadmap as the store holds it, with each item's goal (#1674); each goal's path and slack; the slack again with one item in another lane, which is a sum over the forecasts the roadmap holds and no model call.",
                          "Goals say why and by when. The roadmap says what and in which order. Apart, a person has to keep both in mind. Together, the goal's day orders the roadmap, and the roadmap's forecasts say whether the goal is completed in time.\n\n"
                          "**What left the page**: the decisions stand in Needs you and on their goal, a plan is a goal with its tasks in its row, the timeline has its own page, and how the roadmap is kept is a line under The rest of it.\n\n" + BOUND, BRMP),
    "WorkProjectCalm": rd("A project's Overview, calm: what is off, what waits for you, what it works toward, and what works.",
                          "- **What is off** is one line on top, and only then.\n"
                          "- **Needs you**: the first request of this project, to answer here with what it is about and why pi suggests an answer, and the others as lines that say what they are about.\n"
                          "- **Its goal**: the one that waits for you or ends first, what it is for, the goals it helps by name, and its first open tasks. How many more there are, and how many other goals, is one line.\n"
                          "- **What works**: the newest picture, how many parts work, and each part with its mark. Progress has the weeks (WorkProgressCalm).\n"
                          "- **Next**: the next three items of its roadmap, each with its goal.\n"
                          "- **Delivered**: merged, the cost of each and what was reverted in 30 days, what was paid this week against its limit, and the goals that were completed or proven in those days.\n"
                          "- **Its tabs** are all in sight: Overview, Board, Roadmap, Progress, Timeline, Runs, Knowledge, Skills, its own views and Settings. A phone scrolls them.\n- **The rest of api** is a line each: how work runs, its health targets, its council, what it knows, the week, and a new view.\n"
                          "- **Its other states** stand under the page on this card, never on it.",
                          ["p-wprc-off", "p-wprc-you", "p-wprc-goal", "p-wprc-works", "p-wprc-next", "p-wprc-done", "p-wprc-rest", "p-wprc-states"], "What a project's Overview had on 28 December 2026, with the goals of #1674 and the parts of #1668.",
                          "The Overview had 13 panels, so nothing led. These six answer how the project is; the rest has pages of its own.\n\n" + BUILT_BOUND, BPJC),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS24:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + (TIME_CSS if name.startswith("WorkGoal") else "") + (ENDS_CSS if name.startswith("WorkGoal") or name == "WorkRoadmapCalm" else "") + (HOVER_CSS if name == "WorkRoadmapCalm" else "") + CSS24)
        if name in README24:
            readme(name, README24[name])
    print("work first, goals and calmer pages, written")
