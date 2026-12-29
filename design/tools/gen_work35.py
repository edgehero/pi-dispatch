"""The last pages, calm (#1675), 28 Dec: Spend with its Breakdown and Budget split, Check an event, the Map, an always-on automation's
Edit, a council's run, and Rename or retire a machine.

The owner on 28 Dec: yes, draw those eight too. Paid dollars and what a plan's runs would have cost stand beside each other and are
never one sum (#1457), so each has a bar of its own."""
from gen_work34 import *

SPEND_TABS = ["Spend", "Breakdown", "Budget split", "Capacity", "Models"]
DAYS35 = [("Thu", 11.90, 4), ("Fri", 9.10, 3), ("Sat", 2.20, 0), ("Sun", 1.40, 1), ("Mon", 12.80, 5), ("Tue", 14.20, 6), ("Wed", 15.04, 5)]
assert round(sum(d[1] for d in DAYS35), 2) == 66.64 and sum(d[2] for d in DAYS35) == 24
PLAN = [("Fix billing issues", 20.10, 0), ("Fix api issues", 14.30, 38.10), ("Fix frontend issues", 5.20, 61.80), ("Answer docs questions", 2.19, 9.60), ("Triage new api issues", 1.20, 22.40)]


def day_bars():
    """What was paid each day against the limit of a day, with how many pull requests merged under it."""
    cap, h = 25, 132
    col = lambda i, d, v, m: (f'<li><a href="#" aria-label="{d}: ${v:.2f} paid, {m} merged"><svg width="100%" height="{h}" aria-hidden="true"><line class="db-c" x1="0" x2="100%" y1="1.5" y2="1.5"/><rect class="db-b{" db-b--now" if i == 6 else ""}" x="14%" width="72%" y="{h - v / cap * h:.1f}" height="{v / cap * h:.1f}" rx="7"/></svg>'
                              f'<b>${v:.0f}</b><span>{d}</span><small>{m} merged</small></a></li>')
    return '<ul class="db" aria-label="Paid each day">' + "".join(col(i, *x) for i, x in enumerate(DAYS35)) + '</ul><p class="db-k"><i></i>the limit of a day, $25</p>'


def two_bars(rows, most):
    """Paid, and what plans carried at list price: two bars, never one sum."""
    b = lambda v, k: f'<svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="tb--{k}" width="{max(v / most, .01) * 100 if v else 0:.1f}%" height="10" rx="5"/></svg>'
    return '<ul class="tb"><li class="tb-h" aria-hidden="true"><span></span><span>Paid</span><span></span><span>On plans, at list price</span><span></span></li>' + "".join(
        f'<li><a href="#"><span class="bz-n">{n}</span>{b(p, "paid")}<b>${p:.2f}</b>{b(l, "plan")}<b>{f"${l:.2f}" if l else "none"}</b></a></li>' for n, p, l in rows) + '</ul><p class="sl-k tb-k"><span><i class="sl-k2"></i>paid</span><span><i class="tb-k2"></i>on plans, at list price</span></p>'


RANGE = lambda: f'<div class="flt">{seg_(["24 hours", "7 days", "Month to date", "30 days", "90 days"], 1, "Range")}{seg_(["All projects", "api", "web", "billing", "docs"], 0, "Project")}</div>'


# ---------------------------------------------------------------- Spend
def spend_calm():
    days = wcard("Paid", '<p class="sp-n"><span><b>$15.04</b> today</span><span><b>$66.64</b> in 7 days</span><span><b>24</b> merged</span></p><p class="rn-p sp-up"><b>$12.10 more</b> than the 7 days before. <a class="link" href="#">Fix billing issues</a> made $9.40 of it.</p>' + day_bars(), id_="p-wspc-days", end='<a class="link" href="#">In numbers</a>')
    lim = wcard("Limits", meterrow("Today", "everything", 15.04 / 25, "$15.04", "$25.00", hold=None) + meterrow("This week", "since Monday", 42.04 / 120, "$42.04", "$120.00", hold=None) + meterrow("This month", "everything", 205.10 / 500, "$205.10", "$500.00", hold=None) + meterrow("api, a week", "its own", 18.20 / 40, "$18.20", "$40.00", hold=None), id_="p-wspc-limits", end='<a class="link" href="#">Change them</a>')
    plans = wcard("On plans", '<p class="rn-p"><b>148</b> of 214 runs, $188.40 at list price. Nothing of it is paid.</p>' + plans_(wide=True, credit=True), id_="p-wspc-plans", end='<a class="link" href="#">Models</a>')
    most = wcard("Where it went", bars([(ptag("web"), 24.10 / 24.10, "$24", "31 merged, $1.12 each", ""), (ptag("billing"), 21.40 / 24.10, "$21", "9 merged, $2.05 each", ""), (ptag("api"), 18.20 / 24.10, "$18", "23 merged, $1.40 each", ""), (ptag("docs"), 2.19 / 24.10, "$2", "6 merged, $0.48 each", ""), (ptag("ops"), .75 / 24.10, "$1", "", "")], " bz--p", "Paid in 7 days, by project"), id_="p-wspc-where", sub="7 days, merged in 30", end='<a class="link" href="#">Breakdown</a>')
    if_ = wcard("What if", '<p class="pg-say">On kimi-k2 the same 30 runs would have cost about $7.90, not $10.80.</p>' + acts(btn("Try another model", "", "chain")), id_="p-wspc-if", end='<a class="link" href="#">How it is worked out</a>')
    rest = ways("p-wspc-rest", [("spend", "Job sizes", "the largest was $1.62"), ("info", "How these add up", "paid, and held"), ("layers", "For your dashboards", "JSON and Prometheus"), ("rerun", "Check the counters", "after a restore")])
    states = wcard("In every state", tile_row(
        state_tile("fix", "A counter was lost", "Valkey holds $4.10, and the machines&#39; own runs come to $66.64. The limit lets too much start. This stands on top.", btn("Put it back", "")),
        state_tile("fix", "Something was not read", "The number says not known, never $0.00.", ""),
        state_tile(None, "Not every run is there", "A sum that needs more says at least.", ""),
        state_tile(None, "No limit of a day", "The bars stand without the line.", ""),
        state_tile(None, "A project is picked", "Every number is that project&#39;s, and its own limits come first.", ""),
        state_tile(None, "As a viewer", "Every number, and no button.", "")), id_="p-wspc-states")
    D = "WorkSpendDetail"
    return calm("Spend", "Spend", "", RANGE() + f'<div class="nt"><div class="nt-l">{days}{most}</div><div class="nt-l">{lim}{if_}</div></div>' + plans + rest, crumbs=("System",), tabs=views(SPEND_TABS, "Spend", "Spend views"),
                below=states + below(D, "p-", [("caps", "caps", "Every limit"), ("wsd-restore", "restore"), ("wsp-days", "each", "Each day in numbers"), ("wsp-today", "today", "How these add up"), ("sizes", "sizes"), ("whatif", "whatif", "What if, for any model"), ("plan", "planrows"), ("byflow", "skill"), ("bymodel", "model")], "p-wspc-") + part("WorkSpend", "p-wsp-export", "p-wspc-export"))


# ---------------------------------------------------------------- Spend > Breakdown
def breakdown_calm():
    by = wcard("What it went to", '<div class="flt rn-f">' + seg_(["Automation", "Repository", "Model", "Plan", "Skill"], 0, "By") + "</div>" + two_bars(PLAN, 61.80), id_="p-wsbk-by", end='<a class="link" href="#">Every row</a>')
    skill = wcard("By skill", bars([("fix", 1, "$34", "", ""), ("frontend-fix", 5.2 / 34.4, "$5", "", ""), ("answer", 2.19 / 34.4, "$2", "", ""), ("triage", 1.2 / 34.4, "$1", "", "")], " bz--s", "Paid by skill"), id_="p-wsbk-skill", end='<a class="link" href="#">Each day</a>')
    plan = wcard("Is a plan worth it?", '<p class="pg-say">kimi saves $5.36 in these 7 days.</p><p class="kn-w">$19.00 a month. Its 41 runs would have cost more on OpenRouter.</p>' + acts(btn("Change kimi", "", "edit"), btn("Add a plan", "ghost", "plus")), id_="p-wsbk-plan", end='<a class="link" href="#">Every plan</a>')
    note_ = wcard("2 runs could not be priced", '<p class="kn-w">So the $66.64 is at least that. They are never counted as $0.00.</p>', id_="p-wsbk-note", end='<a class="link" href="#">How money is shown</a>')
    rest = ways("p-wsbk-rest", [("chain", "What if, for one skill", "another model"), ("info", "Where these numbers come from", "214 runs"), ("clock", "Paid by day", "against the limit")])
    B = "WorkSpendBreakdown"
    return calm("Spend", "Breakdown", "", RANGE() + by + f'<div class="nt nt--even"><div class="nt-l">{skill}</div><div class="nt-l">{plan}{note_}</div></div>' + rest, crumbs=("System", "Spend"), tabs=views(SPEND_TABS, "Breakdown", "Spend views"),
                below=below(B, "p-", [("breakdown", "rows", "Every row"), ("plans", "plans", "Every plan"), ("daily-flow", "flowday"), ("daily", "daily"), ("whatif-flow", "ifflow"), ("money-legend", "legend"), ("provenance", "from"), ("wsv-breakdown", "sums", "The same in one table"), ("bk-states", "states")], "p-wsbk-"))


# ---------------------------------------------------------------- Spend > Budget split
SPLIT35 = [("api", 5, 18.20, 40, 10), ("web", 3, 24.10, 20, 10), ("billing", 2, 21.40, 25, 8), ("docs", 1, 2.19, 20, 0), ("ops", 1, .75, 5, 2)]
assert sum(x[3] for x in SPLIT35) == 110


def split_calm():
    most = 40
    row = lambda p, w, paid, share, floor: (f'<li><a href="#">{ptag(p)}<svg height="22" width="100%" role="img" aria-label="{p}: ${paid:.2f} paid of its ${share}"><rect class="sl-s" width="{share / most * 100:.1f}%" height="22" rx="7"/><rect class="sl-p" y="5" x="0" width="{min(paid, share) / most * 100:.1f}%" height="12" rx="5"/>'
                                            f'{f"<rect class=sl-o y=5 x={share / most * 100:.1f}% width={(paid - share) / most * 100:.1f}% height=12 rx=5 />" if paid > share else ""}{f"<line class=sl-f x1={floor / most * 100:.1f}% x2={floor / most * 100:.1f}% y1=0 y2=22 />" if floor else ""}</svg><span class="sl-n"><b>${paid:.2f}</b> of ${share}{"<em>over by $4.10</em>" if paid > share else ""}</span></a></li>')
    share = wcard("Who gets what", '<ul class="spl">' + "".join(row(*x) for x in SPLIT35) + '</ul><p class="sl-k"><span><i class="sl-k1"></i>its share</span><span><i class="sl-k2"></i>paid</span><span><i class="sl-k3"></i>over</span><span><i class="sl-k4"></i>it always gets this</span></p>', id_="p-wsbs-share", sub="$110 of $120 a week is given out", end=btn("Set priorities", "", "edit"))
    why = wcard("Why the plan says so", say_l([("flag", "api first", "the billing API is due on 15 Jan, and 5 items wait on it")]) + note("Plan 7, written by the portfolio manager on Mon 06:02. It ends Sun 06:02."), id_="p-wsbs-why")
    who = wcard("Who writes the plan", '<ul class="setl">' + swrow("The portfolio manager", "every Monday, from what each project spent and delivered") + swrow("You, by hand", "with Set priorities") + "</ul>" + acts(btn("Stop every plan", "ghost")), id_="p-wsbs-who", end='<a class="link" href="#">Its setup</a>')
    hist = wcard("Before this one", lines_act([(sm("done"), "Plan 6<small>14 Dec, by an operator</small>", btn("Go back to it", "", "rerun")), (mark("fix"), "One was refused<small>14 Dec: sooner than a new plan is allowed</small>", btn("Why", "ghost"))]), id_="p-wsbs-hist", end='<a class="link" href="#">All of them</a>')
    env = wcard("The envelope", sets([("A week", "$120", 1), ("A step moves", "at most 25 points", 0), ("A plan lasts", "at most 14 days", 0), ("On every machine", "the same", 0), ("Jobs it refused", "3 this week", 0)]) + acts(btn("Change the envelope", "")), id_="p-wsbs-env")
    S = "WorkSpendSplit"
    return calm("Spend", "Budget split", "", share + f'<div class="nt nt--even"><div class="nt-l">{who}{hist}</div><div class="nt-l">{why}{env}</div></div>', crumbs=("System", "Spend"), tabs=views(SPEND_TABS, "Budget split", "Spend views"),
                below=below(S, "p-", [("priorities", "prio"), ("envelope", "envall", "The envelope, and its form"), ("wsv-manager", "manager", "The portfolio manager, before it runs"), ("wss-on", "on"), ("split-history", "histall"), ("split-counts", "counts"), ("plan-reasons", "reasons"), ("wsv-split", "table", "The same as a table"), ("split-states", "states")], "p-wsbs-"))


# ---------------------------------------------------------------- Automations > Check an event
def event_calm():
    pick = lambda l, o: f'<label class="field"><span class="field__label">{l}</span><select class="select" aria-label="{l}"><option>{o}</option></select></label>'
    form = wcard("If this happens", '<div class="ev-f">' + pick("What happens", "An issue gets a label") + pick("Where", "acme/billing, on GitHub") + '<label class="field"><span class="field__label">Its labels</span><input class="input" type="text" value="pi:fix-billing"></label>' + pick("Who does it", "Someone with write access") + "</div>" + acts(btn("Check", "primary")) + note("Nothing is sent and nothing starts."), id_="p-wecc-form")
    st = lambda k, t, w: f'<li class="ck--{k}"><i>{ic({"ok": "done", "no": "cancel", "to": "minus"}[k], "ic ic--sm")}</i><span><b>{t}</b><small>{w}</small></span></li>'
    ans = wcard("Then this starts", '<p class="pg-say">Fix billing issues, with the skill fix</p><ol class="ck">' + st("ok", "It may run now", "no quiet hours, nothing paused") + st("ok", "A slot is free", "billing runs 1 of 2") + st("ok", "A model can be drawn", "3 of its 4") + st("ok", "Nobody has to agree", "") + st("ok", "The money is there", "$15.04 of $25 today") + st("no", "It can't reach the network", "build3&#39;s proxy is down, so it is refused before it spends") + "</ol>" + acts(btn("Start the proxy", "", "play"), btn("Open the automation", "ghost", "chev-r")), id_="p-wecc-then", end='<a class="link" href="#">Every check</a>')
    others = wcard("Why not the others", say_l([("bolt", "Fix frontend issues", "its label is pi:frontend"), ("bolt", "Fix api issues", "its label is pi:fix"), ("comment", "Answer @pi in comments", "it starts on a comment, and this is a label"), ("issue", "Write the release notes", "it was for one time, and that is over")]) + '<a class="cl-more" href="#">8 more</a>', id_="p-wecc-others")
    never = wcard("This one never runs", lines_act([(mark("fix"), "Docs nightly<small>its limit is $4.00, and docs may spend $3.00 a day</small>", btn("Lower its limit", ""))]), id_="p-wecc-never")
    rest = ways("p-wecc-rest", [("folder", "Check a whole triggers file", "before you use it"), ("shield", "What a real one must also pass", "4 checks"), ("info", "What other events ask for", "")])
    E_ = "WorkEventCheck"
    return calm("Automations", "Check an event", "", f'<div class="nt nt--ev"><div class="nt-l">{form}{others}</div><div class="nt-l">{ans}{never}</div></div>' + rest, crumbs=("Automations",), tabs=views(["All", "Map", "Check an event"], "Check an event", "Automations views"),
                below=below(E_, "p-wec-", [("form", "formall", "The form, with everything it can ask"), ("meet-all", "meet"), ("others", "all", "All 12, and why not"), ("file", "file"), ("file-results", "results"), ("checks", "checks"), ("states", "states"), ("viewer", "viewer")], "p-wecc-"))


# ---------------------------------------------------------------- Automations > Map
def map_calm():
    n = lambda k, t, w="": f'<span class="fm-n fm-n--{k}"><b>{t}</b>{f"<small>{w}</small>" if w else ""}</span>'
    row = lambda start, w, skill, after, runs, k="on", sw="": f'<li><a href="#">{n("off" if k == "off" else "s", start, w)}{n(k if k in ("bad", "off") else "k", skill, sw)}{"".join(n(*a) for a in after)}<span class="fm-r"><svg height="8" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="8" rx="4"/><rect class="bz-f" width="{runs[0] / 46 * 100:.0f}%" height="8" rx="4"/></svg><small>{runs[0]} run{"" if runs[0] == 1 else "s"}, {runs[1]}</small></span></a></li>'
    grp = lambda t, w, rows: f'<li class="fm-g"><h3>{t}<small>{w}</small></h3><ul>{"".join(rows)}</ul></li>'
    m = ('<ul class="fm">' + grp("GitHub", "web, api, billing", [row("label pi:frontend", "", "frontend-fix", [], (41, "$7.10")), row("label pi:triage", "", "triage", [], (44, "$1.75")), row("label pi:fix", "", "fix", [], (38, "$41.20")), row("label pi:fix-billing", "", "fix", [], (17, "$24.60")), row("@pi in a comment", "", "answer", [], (18, "$1.35")), row("#40 closes", "was for one time", "release-notes", [], (1, "$0.30"), "off")]) +
         grp("GitLab", "billing-ui", [row("opened or updated", "switched off", "review", [], (13, "$2.60"), "off")]) +
         grp("What is watched", "shop, on mini2", [row("shop-5xx", "a finding", "triage-incident", [], (24, "$2.64")), row("deploys", "a finding", "an issue", [], (12, "nothing paid"), "on", "no skill, no model")]) +
         grp("Folders", "on mini1", [row("every day 06:00", "", "roadmap-keeper", [], (46, "$11.96")), row("every night 03:00", "", "tidy", [], (30, "$1.40")), row("Mondays 06:00", "", "weekly-report", [("k", "week-mail", "chained 4 times"), ("bad", "notify", "not there")], (4, "$1.60")), row("every night 05:00", "", "docs-fix", [], (30, "all refused"), "bad", "not there")]) + "</ul>")
    look = wcard("The map found", lines_act([(mark("fix"), "docs-fix is not there<small>Docs nightly starts it, and is refused each night</small>", btn("Open it", "")), (mark("fix"), "notify is not there<small>week-mail calls it in step 2</small>", btn("Open it", "")), (sm("info"), "Nothing starts lint-fix<small>no rule and no step names it</small>", btn("Look", "ghost"))]), id_="p-wfmc-look", end='<a class="link" href="#">2 more</a>')
    chart = wcard("What starts what", m, id_="p-wfmc-map", sub="30 days", end=seg_(["Map", "List"], 0, "Show as") + btn("Full paths", "ghost"))
    F = "WorkFlowsMap"
    return calm("Automations", "Map", "", look + chart, crumbs=("Automations",), tabs=views(["All", "Map", "Check an event"], "Map", "Automations views"),
                below=below(F, "p-wfm-", [("selected", "one", "A line opens this"), ("map", "drawn", "The whole map, with every skill a folder has"), ("key", "key"), ("find", "find", "Everything the map found"), ("not", "not"), ("list", "list"), ("viewer", "viewer"), ("states", "states")], "p-wfmc-"))


# ---------------------------------------------------------------- an always-on automation's Edit
def resedit_calm():
    S = lambda t, rows, i, sub="": wcard(t, sets(rows), id_=i, sub=sub)
    a = S("What it does", [("Name", "triage", 0), ("Runs", "/triage-loop", 1), ("For", "api", 1), ("Keeps a page", "yes", 1)], "p-wrec-what")
    b = S("Models and money", [("Decides with", "drex-max", 1), ("Chats with", "gpt-5", 1), ("A day at most", "$4.00, was $3.00", 1), ("Once it is spent", "it goes on without its keys", 0)], "p-wrec-money")
    c = S("Where it runs", [("Machine", "mini2, local", 1), ("Image", "by its digest", 1), ("Size", "1 GiB, 0.5 cores", 1), ("No beat for", "2 minutes is missed", 1), ("Stops after", "5 restarts in 10m", 1)], "p-wrec-where")
    d = S("What it may reach", [("Hosts", "3, was 2", 1), ("Keys", "2, by name", 1), ("Private endpoints", "none", 0), ("Writes to a forge", "no", 0)], "p-wrec-reach", "only a person changes this")
    e = S("What it hears", [("Repositories", "api, api-docs, web", 1), ("Folders", "none", 0), ("Rules it follows", "shop-5xx", 1), ("Text of an issue", "read for it", 1), ("Messages from", "people, labeler", 1), ("May message", "labeler, ops-desk", 1), ("Shares files with", "labeler", 1)], "p-wrec-hears", "only a person changes this")
    bar = ('<div class="nt-foot" id="p-wrec-foot" data-panel><span class="nt-f"><b>2 changes.</b> It may spend $1.00 more a day, and reach api.github.com. It restarts.</span><span>' + btn("Discard", "ghost", sm=False) + btn("Preview the change", "primary", sm=False) + "</span></div>")
    R = "WorkResidentEdit"
    return calm("Automations", "triage", "", f'<div class="nt nt--even"><div class="nt-l">{a}{b}{c}</div><div class="nt-l">{d}{e}</div></div>' + bar, crumbs=("Automations",), end=btn("Restart", "ghost", "rerun", sm=False), tabs=views(["Overview", "Messages", "Edit", "History"], "Edit", "Automation views"),
                below=below(R, "p-wre-", [("form", "form", "A line opens its field, and its group"), ("change", "change"), ("groups", "groups", "Every group with its fields"), ("writer", "writer"), ("refuse", "refuse"), ("model", "model"), ("restart", "restart"), ("resume", "resume"), ("summary", "sum"), ("list", "list"), ("look", "look"), ("add", "add"), ("add-confirm", "addconf"), ("who", "who"), ("states", "states")], "p-wrec-"))


# ---------------------------------------------------------------- a council's run
def council_calm():
    M = [("Risk", "claude-opus-5-5", ["Per API key", "Per API key"], "The limiter and the billing meter both count by key. Per account needs a migration.", 1, "$0.031"),
         ("Maintainer", "gpt-5.2", ["Per account", "Per account"], "sam asks for per account. The docs say per key. I can&#39;t tell which one the project wants.", 0, "$0.018"),
         ("Cost", "claude-haiku-5-5", ["Per account", "Per API key"], "Per key is 40 lines in this run. Per account is a second pull request.", 1, "$0.004")]
    card = lambda n, m, r, w, on, c: f'<li class="{"cv--on" if on else ""}"><h3>{n}<small>{m}</small></h3><p class="cv-r"><span>{r[0]}</span>{ic("chev-r", "ic ic--sm")}<b>{r[1]}</b></p><p>{w}</p><small>{"sure" if on else "not sure"}, {c}</small></li>'
    out = ('<section class="wf-card" id="p-wcoc-out" data-panel><p class="ask1__w">' + ptag("api") + 'Triage new api issues asked</p><h2 class="rq-q">Export limit: per API key or per account?</h2><p class="pg-say">2 of 3 chose Per API key. They did not all agree, so it came to you.</p>' + acts(btn("Answer api#131", "answer", "comment"), btn("Open the task", "ghost", "chev-r")) + "</section>")
    votes = wcard("What each one said", '<ul class="cv">' + "".join(card(*x) for x in M) + "</ul>", id_="p-wcoc-votes", sub="first round, then after they read each other", end='<a class="link" href="#">In full</a>')
    why = wcard("Why it came to you", say_l([("comment", "They did not agree", "Maintainer chose Per account"), ("info", "One was not sure", "Maintainer"), ("shield", "It is a product decision", "api&#39;s council may not settle those")]), id_="p-wcoc-why", end='<a class="link" href="#">Every check</a>')
    knew = wcard("What they knew", say_l([("issue", "The issue and 3 comments", "api#131"), ("clock", "23 choices you made before", "on api"), ("edit", "Your decision notes", "prefer the smallest change")]) + acts(btn("Change the notes", "", "edit")), id_="p-wcoc-knew", end='<a class="link" href="#">All of it</a>')
    rest = ways("p-wcoc-rest", [("spend", "Its cost", "$0.05 of $0.30"), ("clock", "Its time", "2m 40s, on mini1"), ("runs", "The councils before this one", "api#122 and more"), ("config", "This council&#39;s settings", "in shadow, 9 of 10")])
    return calm("api", "A council&#39;s run", "", out + votes + cols2_(why, knew) + rest, crumbs=("Projects", "api", "Council"), here="api#131",
                below=below("WorkCouncil", "p-wco-", [("request", "request"), ("votes", "vall", "The votes, as a table"), ("set", "set"), ("count", "count"), ("knew", "kall", "What it knew, in full"), ("records", "records"), ("run", "job"), ("list", "list"), ("viewer", "viewer"), ("states", "states")], "p-wcoc-"))


# ---------------------------------------------------------------- Rename or retire a machine
def retire_calm():
    bound = wcard("Settle this first", lines_act([(sm("play"), "1 job runs on it<small>api, Clear error for expired keys. A retirement waits for it</small>", btn("Open it", "ghost")), (sm("queue"), "2 jobs wait for it<small>they can move to another machine</small>", btn("Move them", "")), (sm("bolt"), "labeler runs there, always on<small>give it another machine, or stop it</small>", btn("Give it another", "")), (sm("bolt"), "shop-5xx names it<small>it would start nothing any more</small>", btn("Change it", "")), (sm("box"), "3 sandboxes are kept there<small>the last until 18 Jan</small>", btn("Let them go sooner", "ghost"))]), id_="p-whrc-bound", sub="5 things hold mini2", end='<a class="link" href="#">All of it</a>')
    ret = wcard("Retire it", flow_([("to", "It takes no new job", ""), ("to", "It finishes what runs", "<p>It waits 60 minutes at most, and ends nothing.</p>"), ("to", "Its worker stops and goes", ""), ("to", "Its name goes from the fleet", "<p>Its folder, images and records stay on it.</p>")]) + acts(btn("Retire mini2", "danger")), id_="p-whrc-retire")
    ren = wcard("Or give it another name", '<label class="field"><span class="field__label">New name</span><input class="input" type="text" value="mini2"></label><p class="kn-w">Its queue moves along. Records from before keep the old name.</p>' + acts(btn("Preview the rename", "")), id_="p-whrc-rename")
    H = "WorkHostRetire"
    return calm("Fleet", "Rename or retire mini2", "", bound + f'<div class="nt nt--even"><div class="nt-l">{ret}</div><div class="nt-l">{ren}</div></div>', crumbs=("System", "Fleet", "mini2"), here="Rename or retire",
                below=below(H, "p-whr-", [("bound", "all", "Everything that is bound to it"), ("steps", "steps", "Retire it, with its choices"), ("rename", "renamef", "Rename it"), ("gone", "now"), ("states", "states")], "p-whrc-"))


UP_CSS = """
.sp-n + .sp-up { margin: -6px 0 16px; } .tb li:not(.tb-h) a { position: relative; padding-right: 24px; } .tb-h.tb-h { padding-right: 24px; } .tb li:not(.tb-h) a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
"""   # Spend and Breakdown alone
CSS35 = """
.db { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); margin: 0; padding: 0; list-style: none; } .db a { display: grid; justify-items: center; color: var(--ink); text-decoration: none; font-size: 13.5px; line-height: 19px; } .db svg { display: block; margin-bottom: 8px; border-bottom: 1px solid var(--line-strong); } .db span { color: var(--ink-muted); } .db small { color: var(--ink-muted); font-size: 12px; line-height: 16px; } .db-b { fill: color-mix(in srgb, var(--running) 45%, var(--surface)); } .db-b--now { fill: var(--running); } .db-c { stroke: var(--ink-muted); stroke-width: 1.5; stroke-dasharray: 4 4; } .db-k { display: flex; align-items: center; gap: 8px; margin: 12px 0 0; color: var(--ink-muted); font-size: 12.5px; } .db-k i { width: 22px; border-top: 1.5px dashed var(--ink-muted); }
.bz--p a:not(.btn) { grid-template-columns: 210px minmax(0, 1fr) 40px; } .bz--p .bz-n { display: flex; align-items: center; gap: 10px; } .bz--p li + li { border-top: 0; } .bz--p a:not(.btn) { padding: 7px 0; } .bz--p small { white-space: nowrap; }
.tb { margin: 0; padding: 0; list-style: none; } .tb li + li { border-top: 1px solid var(--line); } .tb a, .tb-h { display: grid; grid-template-columns: 190px minmax(0, 1fr) 62px minmax(0, 1.6fr) 62px; gap: 16px; align-items: center; padding: 12px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .tb-h.tb-h { padding: 0 0 6px; color: var(--ink-muted); font-size: 12.5px; } .tb li:nth-child(2) { border-top: 0; } .tb b { text-align: right; } .tb svg { display: block; } .tb--paid { fill: var(--running); } .tb--plan { fill: color-mix(in srgb, var(--ink) 28%, var(--surface)); }
.spl { margin: 0; padding: 0; list-style: none; } .spl a { display: grid; grid-template-columns: 74px minmax(0, 1fr) 190px; gap: 18px; align-items: center; padding: 9px 0; color: var(--ink); text-decoration: none; } .spl svg { display: block; overflow: visible; } .sl-s { fill: var(--surface-3); } .sl-p { fill: var(--running); } .sl-o { fill: var(--failed); } .sl-f { stroke: var(--ink); stroke-width: 2; } .sl-n { color: var(--ink-muted); font-size: 14px; line-height: 19px; } .sl-n b { color: var(--ink); } .sl-n em { display: block; color: var(--failed-ink); font-style: normal; font-size: 13px; } .sl-k { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin: 14px 0 0; color: var(--ink-muted); font-size: 12.5px; } .sl-k span { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; } .sl-k i { width: 16px; height: 10px; border-radius: 3px; } .tb-k.tb-k { display: none; } .tb-k2 { background: color-mix(in srgb, var(--ink) 28%, var(--surface)); } .sl-k1 { background: var(--surface-3); } .sl-k2 { background: var(--running); } .sl-k3 { background: var(--failed); } .sl-k .sl-k4 { width: 2px; height: 14px; background: var(--ink); }
.nt--ev { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); } .ev-f { display: grid; gap: 14px; } .ev-f .field { margin: 0; } .ev-f .select, .ev-f .input { width: 100%; }
.ck { display: grid; gap: 12px; margin: 14px 0 6px; padding: 0; list-style: none; } .ck li { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; font-size: 15px; line-height: 21px; } .ck i { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 50%; background: var(--ok); color: var(--surface); } .ck small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ck .ck--no i { background: var(--failed); }
.fm, .fm ul { margin: 0; padding: 0; list-style: none; } .fm-g { padding: 14px 0 10px; } .fm-g + .fm-g { border-top: 1px solid var(--line); } .fm-g h3 { margin: 0 0 6px; font-size: 14.5px; line-height: 20px; } .fm-g h3 small { margin-left: 8px; color: var(--ink-muted); font-weight: 450; font-size: 13px; } .fm-g a { display: grid; grid-template-columns: 200px 170px 170px 150px minmax(110px, 1fr); gap: 34px; align-items: center; padding: 5px 0; color: var(--ink); text-decoration: none; } .fm-r { grid-column: 5; } .fm-r svg { display: block; } .fm-r small { display: block; margin-top: 4px; color: var(--ink-muted); font-size: 12.5px; line-height: 16px; }
.fm-n { position: relative; display: block; padding: 7px 13px; border-radius: 12px; background: var(--surface-2); font-size: 14px; line-height: 19px; overflow-wrap: anywhere; } .fm-n b { font-weight: 600; } .fm-n small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 16px; } .fm-n + .fm-n::before { content: ""; position: absolute; left: -28px; top: 50%; width: 20px; border-top: 2px solid var(--line-strong); } .fm-n + .fm-n::after { content: ""; position: absolute; left: -15px; top: 50%; width: 7px; height: 7px; margin-top: -3.5px; border: solid var(--ink-muted); border-width: 1.8px 1.8px 0 0; transform: rotate(45deg); } .fm-n--k { background: var(--running-tint); } .fm-n--bad { background: var(--failed-tint); } .fm-n--off { background: none; color: var(--ink-muted); box-shadow: inset 0 0 0 1.5px var(--line-strong); }
#p-wrec-foot b { color: var(--ink); } #p-whrc-retire .fl li { padding-bottom: 14px; } #p-whrc-retire .fl { margin-bottom: 16px; } #p-whrc-rename .field { max-width: 300px; margin-bottom: 12px; }
@media (max-width: 760px) { .db small { display: none; } .bz--p a:not(.btn) { grid-template-columns: minmax(0, 1fr) 90px 36px; } .bz--p .bz-n { flex-wrap: wrap; gap: 2px 8px; } .tb-h { display: none; } .tb a { grid-template-columns: minmax(0, 1fr) 62px; gap: 6px 12px; } .tb .bz-n { grid-column: 1 / -1; font-weight: 600; } .spl a { grid-template-columns: 74px minmax(0, 1fr); gap: 4px 12px; } .spl svg { grid-column: 1 / -1; grid-row: 2; } .sl-n em { display: inline; margin-left: 8px; } .tb-k.tb-k { display: flex; } .nt--ev { grid-template-columns: minmax(0, 1fr); } .nt--ev .nt-l { display: contents; } #p-wecc-form { order: 1; } #p-wecc-then { order: 2; } #p-wecc-never { order: 3; } #p-wecc-others { order: 4; }
.fm-g a { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px 26px; padding: 9px 0; } .fm-r { grid-column: 1 / -1; } .fm-n + .fm-n::before { left: -22px; width: 14px; } .fm-n:nth-child(3)::before, .fm-n:nth-child(3)::after { display: none; } }
"""
CARDS35 = [("WorkSpendCalm", 5600, 1440, "Spend, calm: what was paid each day, the limits, and where it went", "Spend, calm", spend_calm),
           ("WorkSpendBreakdownCalm", 5200, 1440, "Spend, Breakdown, calm: what it went to, paid and on plans apart", "Breakdown, calm", breakdown_calm),
           ("WorkSpendSplitCalm", 5200, 1440, "Spend, Budget split, calm: who gets what, and who wrote the plan", "Budget split, calm", split_calm),
           ("WorkEventCheckCalm", 6200, 1440, "Automations, Check an event, calm: what starts, and what would stop it", "Check an event, calm", event_calm),
           ("WorkFlowsMapCalm", 6200, 1440, "Automations, Map, calm: what starts what, and what is not there", "Map, calm", map_calm),
           ("WorkResidentEditCalm", 8200, 1440, "An always-on automation's Edit, calm: every setting a line with its value", "Edit an always-on automation, calm", resedit_calm),
           ("WorkCouncilCalm", 5600, 1440, "A council's run, calm: what came of it, what each one said, and why it came to you", "A council's run, calm", council_calm),
           ("WorkHostRetireCalm", 3600, 1440, "Rename or retire a machine, calm: what holds it, and what happens", "Rename or retire a machine, calm", retire_calm)]
CHECK_BUILT = ("**Built (#1711), by the rules of #1675**, at `/automation/check`. It took the place of the card of #1359. "
               "Where the console differs: every field a described event can have stands in the one form and shows when the event asks for it; This one never runs is there only when one does; Every check opens in place, under the ones that count; the button beside what says no is a link to the page that changes it, and one more step asks whether a machine has room.")
MAP_BUILT = ("**Built (#1711), by the rules of #1675**, at `/automation/map`. It took the place of the card of #1359. "
             "Where the console differs: the whole map is at `/automation/map?view=drawn`, with no zoom; The map found shows three and says how many more; where every skill was read and found it says so in a line; past 14 rules it shows twelve, and each group says how many more.")
CRUN_BUILT = ("**Built (#1709), by the rules of #1675**, at `/projects/<id>/council?run=<run>`; with no council named, the same address has the project's latest councils. It took the place of the card of #1240. "
              "Where the console differs: In full, Every check, All of it and the rest open in place, in the panel they stand in; the state it is in leads the page in the place of the outcome while it votes; "
              "a viewer reads each choice by its key, and no reason, name or note.")

GUIDES35 = lambda: {
    'WorkSpendCalm': rd('System > Spend, calm: what does pi cost, and is it inside my limits?',
       '- **More or less than before (#1724)** is one sentence under the numbers, with the automation that made most of the difference. Paid dollars only.\n- **Paid** leads: today, the last 7 days and what merged for it. A bar for each day against the limit of a day, and under it how many merged. A run on a plan is in no bar.\n- **Limits**: a bar for each, today, this week, this month and the ones of a project. Change them opens the form.\n- **On plans**: the runs, what they would have cost at list price, and each plan in its own unit, as WorkPlanUse draws it (#1746): the number its provider gave with the time it was read, and words for ChatGPT, which gives none. It is never added to what was paid (#1457).\n- **Where it went**: a bar for each project, with what merged for it and the price of each.\n- **What if** says in one sentence what the same runs would have cost on another model.\n- **The rest of it**: job sizes, how the numbers add up, the addresses for your own dashboards (#1312), and the counters after a restore.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkSpendCalm'), 'As before: the run records of every machine that is up, the counters and limits in Valkey, the plans file, the logins\' own use and what each project\'s work became. New: merged work by project, and the cheapest model a role or a pool already uses, for What if.',
       'The page had its numbers twice: four in tiles, and again in ten panels below the first screen.' + '\n\n' + BOUND, BCD('WorkSpend', 1716, "It took WorkSpendDetail in too. A range of more than seven days draws as many days as it has. A counter that was lost, and what could not be read, stand on top in `p-wspc-state`. How full each plan is, over the whole width and as WorkPlanUse draws it, comes with #1746.")),
    'WorkSpendBreakdownCalm': rd('System > Spend > Breakdown, calm: what did the money go to?',
       "- **What it went to**: by automation, repository, model, plan or skill. Each row has two bars: blue is paid, grey is what plans carried at list price. They stand beside each other and are never one sum.\n- **By skill**, and **Is a plan worth it?**, which compares a plan's price with the same runs at list price.\n- **2 runs could not be priced** says so in words, since the sum is then at least that.\n- **The rest of it**: what if for one skill, where the numbers come from, and each day.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkSpendBreakdownCalm'), 'As before: the run records, the plans file, the triggers file and the prices of pi.',
       'Five tables of four columns, and a legend for the signs in them.' + '\n\n' + BOUND, BCD('WorkSpendBreakdown', 1716, "By automation, by repository, by model, by plan and by skill are one address each, so a link opens the same list.")),
    'WorkSpendSplitCalm': rd('System > Spend > Budget split, calm: who gets what, and is it enough?',
       '- **Who gets what**: a row for each project. The grey bar is its share, the blue one what it paid, red is over. The black line is what it always gets.\n- **Who writes the plan**: the portfolio manager and you, each a switch. Stop every plan brings the default back.\n- **Before this one**: the plans before, with Go back to it.\n- **Why the plan says so** in the words of who wrote it, and **The envelope** with its rules, a line each.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkSpendSplitCalm'), 'As before: the envelope file, the split and its log in Valkey, the last snapshot and the triggers file.',
       'A table of eight columns, and five forms open under it.' + '\n\n' + BOUND, BCD('WorkSpendSplit', 1716, "A viewer reads the shares and no word of the plan\'s reasons.")),
    'WorkEventCheckCalm': rd('Automations > Check an event, calm: if this happens, what does pi do?',
       '- **If this happens**: four fields. Nothing is sent and nothing starts.\n- **Then this starts**: the automation, and what a run would meet, in the order the worker asks. Green is fine. The first that says no is red and has its button. What comes after it is not drawn.\n- **Why not the others**: a reason for each in a few words.\n- **This one never runs**: an automation whose own settings stop it, with the one button that helps.\n- **The rest of it**: a whole triggers file, what a real event must also pass, and what other events ask for.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkEventCheckCalm'), "The receiver's own filters over the triggers file, with no delivery, and the limits, windows and machines as they are now (#1325, #1359).",
       'It showed 30 rows of what a run would meet, most of them fine.' + '\n\n' + BOUND, CHECK_BUILT),
    'WorkFlowsMapCalm': rd('Automations > Map, calm: what starts what, and is anything missing?',
       "- **The map found** leads: a skill that is not there, a call to nothing, a skill that nothing starts.\n- **What starts what**: a line for each rule, from what starts it to its skill and what that chains to, with its runs and what they paid. Red is not there. An outline is switched off or over.\n- **Map and List** and **Full paths** stay. A line opens the automation's part, with its schedule, its runs and its button.\n- **On a phone** a line wraps, and nothing scrolls sideways.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkFlowsMapCalm'), 'The triggers file, the skills of each folder at its newest commit, and the run records of 30 days (#1359).',
       'A map with lines across the page needed a zoom and a key of 14 signs. Most rules start one skill, and that is a line.' + '\n\n' + BOUND, MAP_BUILT),
    'WorkResidentEditCalm': rd("An always-on automation's Edit, calm: how is it set, and what would change?",
       "- **Every setting is a line** with its value, as on an automation's Edit tab (WorkAutomationEditCalm). Bold is set here, grey is as it comes. A changed one says what it was.\n- **Only a person changes this** stands at what it may reach and what it hears.\n- **The bar at the foot** says in words what the changes allow, and that it restarts. Preview opens the change of today.\n- **Add one**, the list of all of them and what is refused are drawn under the page.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkResidentEditCalm'), 'As before: its entry with its digest as the page drew it, the one planner of an add, a change and a delete, the widenings, and what each sign-in offers.',
       'Eight groups that opened, each with its fields and a paragraph.' + '\n\n' + BOUND, BCD('WorkResidentEdit', 1712, "A line opens its fields where it stands. The bar says each change by its line's name, with what it was and what it is: 'A day at most: $3.00 to $4.00'. The preview opens under it. New always-on automation and the list of all of them (#1359) keep their pages, whose parts this card has too.")),
    'WorkCouncilCalm': rd("A council's run, calm: what did they choose, and why did it come to me?",
       '- **The question and what came of it** lead, with Answer.\n- **What each one said**: a card for each member with its model, its first choice and its last, its reason, how sure it was and what it cost. Purple chose what most chose.\n- **Why it came to you**, a line for each reason, and **What they knew**, with your decision notes.\n- **The rest of it**: its cost and time, the councils before, and its settings.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkCouncilCalm'), "The council run, its members' votes and the count (#1232, #1240, #1242); the request's fields (#1238); the project's standing answers, earlier decisions and decision notes.",
       'It began with the request as pi wrote it, and the outcome stood in the third part.' + '\n\n' + BOUND, CRUN_BUILT),
    'WorkHostRetireCalm': rd('System > Fleet > a machine > Rename or retire, calm: what holds it, and what happens then?',
       '- **Settle this first**: each thing that holds the machine, with the button that settles it. A retirement is refused until it is empty.\n- **Retire it** says it in four steps, and what stays on the machine.\n- **Or give it another name**: one field, and what keeps the old name.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkHostRetireCalm'), 'As before: Valkey and this console\'s own triggers file, the machine\'s registry row, the always-on automations, the sign-ins and the record of a retirement. What only the machine\'s own files hold is asked in the preview.',
       'A table with ids and field names stood before the two things a person can do.' + '\n\n' + BOUND, BCD('WorkHostRetire', 1715, "Move them moves the jobs in line while the machine stays, by a preview of its own. `p-whrc-state` stands on top where the machine is not simply live, or where neither can start now. Retire is not locked while something is bound: its preview is refused, and says by what.")),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS35:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), ALL_CSS + CSS33 + CSS34 + CSS35 + (PLU_CSS if name == "WorkSpendCalm" else "") + (UP_CSS if name in ("WorkSpendCalm", "WorkSpendBreakdownCalm") else ""))
    for name, text in GUIDES35().items():
        readme(name, text)
    print("work first, the last pages, calm, written")
