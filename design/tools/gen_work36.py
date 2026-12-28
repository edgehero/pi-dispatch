"""Six more pages, calm (#1675), 28 Dec: Subscriptions and MCP servers under Connections, a project's Progress, Change models,
What jobs hold, and an automation's Merging.

The owner on 28 Dec: yes, draw those six too. They were counted again after the last pages, and stood over the limits."""
from gen_work35 import *
from gen_work23 import CSS23, KINDS, asked_col, went_col
import progress as pg

SET36 = ("System", "Settings")


# ---------------------------------------------------------------- Connections > Subscriptions
def logins_calm():
    def one(n, tag, state, plan, meters, use, b=""):
        return (f'<li><div class="lgc-h"><h3><a href="#">{n}</a>{f"<small>{tag}</small>" if tag else ""}</h3>{state}</div><p class="lgc-p">{plan}</p>{meters}'
                f'<p class="lgc-u"><small>Used by</small>{use}</p>{acts(b) if b else ""}</li>')
    word = lambda k, t: f'<span class="lgc-s lgc-s--{k}">{ic({"ok": "done", "wait": "clock"}[k], "ic ic--sm")}{t}</span>'
    m = lambda n, s, v, a, b, h=90: meterrow(n, s, v, a, b, hold=h)
    each = wcard("Each login", '<ul class="lgc">' +
                 one("Claude, work", "default", word("wait", "full until 17:10"), "Claude Max, kept on mini1", m("5 hours", "resets 17:10", 1, "100%", "100%") + m("Week", "resets Mon", .61, "61%", "100%") + m("Its credit", "in dollars", .381, "$38.10", "$100", None), "everything without a login of its own") +
                 one("Claude, own", "", word("ok", "has room"), "Claude Ultra, kept on mini2", m("5 hours", "resets 16:20", .22, "22%", "100%") + m("Week", "resets Thu", .18, "18%", "100%") + m("Its credit", "in dollars", .305, "$61.00", "$200", None), "docs, and Nightly tests in web", btn("Make it the default", "")) +
                 one("ChatGPT", "default", word("ok", "has room"), "ChatGPT Pro, kept on mini1", '<p class="lgc-q">It does not say how much is used. A limit shows once it is met.</p>' + m("Its credit", "in dollars", 0, "$0.00", "$500", None), "everything on ChatGPT") +
                 one("Google", "default", word("ok", "has room"), "Google AI Ultra, kept on mini1", '<p class="lgc-q">It does not say how much is used. You sign in again every week, next on 29 Dec.</p>', "everything on Google AI Ultra", btn("Sign in again", "", "plug")) +
                 '</ul><p class="lgc-k"><i></i>from here only work you marked for the reserve starts</p>', id_="p-wlgc-each", end='<a class="link" href="#">Each in full</a>')
    n = lambda k, t, w="": f'<span class="fm-n fm-n--{k}"><b>{t}</b>{f"<small>{w}</small>" if w else ""}</span>'
    who = wcard("Which work uses which", '<ul class="lgu">' + "".join(f'<li><a href="#">{n("s", a, w)}{n("k", b)}</a></li>' for a, w, b in [("Everything", "the default", "Claude, work"), ("docs", "set on the project", "Claude, own"), ("Nightly tests", "set on the automation", "Claude, own")]) + "</ul>" +
                note("The lowest line that fits wins.") + acts(btn("Choose a login", "", "edit")), id_="p-wlgc-who")
    full = wcard("When one is full", say_l([("clock", "Exports fail in Safari", "waits for Claude, work until 17:10"), ("play", "Explain the export limit", "works on Claude, own")]) + '<ul class="setl">' + swrow("Go on with the next login", "for a job that has not started", on=False) + "</ul>", id_="p-wlgc-full")
    rest = ways("p-wlgc-rest", [("layers", "One pool, two logins", "Fix frontend issues, Nightly tests"), ("spend", "Paid extra usage", "on for 1 of 4"), ("shield", "Keep in reserve", "from 90% used"), ("eye", "Where a login is named", "a run, a job, Models, Spend"), ("info", "How each provider signs in", "")])
    return calm("Settings", "Subscriptions", "", each + f'<div class="nt nt--even"><div class="nt-l">{who}</div><div class="nt-l">{full}</div></div>' + rest, crumbs=(*SET36, "Connections"), end=btn("Add a login", "", "plus", sm=False),
                below=below("WorkLogins", "p-wlg-", [("logins", "all", "Each login, with everything on it"), ("set", "set"), ("next", "next"), ("wait", "wait"), ("pool", "pool"), ("who", "rules", "The rule for which login"), ("shows", "shows"), ("add", "add"), ("states", "states")], "p-wlgc-"))


# ---------------------------------------------------------------- Connections > MCP servers
def mcp_calm():
    need = wcard("Needs a sign-in", lines_act([(mark("fix"), "hubspot<small>The vendor ended it. sales digest does not start until you sign in, and that costs nothing.</small>", btn("Sign in", "", "plug")),
                                               (sm("clock"), "linear<small>Nobody is signed in yet. No automation uses it.</small>", btn("Sign in", "", "plug"))]), id_="p-wmcc-need")
    n = lambda k, t, w="": f'<span class="fm-n fm-n--{k}"><b>{t}</b>{f"<small>{w}</small>" if w else ""}</span>'
    row = lambda k, name, host, uses, st, w: f'<li><a href="#">{n("s", name, host)}<span class="msv-u">{"".join(n(k, u) for u in uses) or "<small>no automation yet</small>"}</span><span class="msv-t"><b>{st}</b><small>{w}</small></span></a></li>'
    all_ = wcard("Which jobs get which server", '<ul class="msv">' + row("k", "notion", "mcp.notion.com", ["weekly report", "triage"], "works", "signed in on mini1, renewed 2h ago") + row("bad", "hubspot", "mcp.hubspot.com", ["sales digest"], "stopped", "kept on mini1") +
                 row("k", "linear", "mcp.linear.app", [], "not signed in", "mini2 will keep it") + row("k", "docs", "docs.example.com", ["each that names it"], "needs no sign-in", "each brings its own DOCS_TOKEN") + "</ul>", id_="p-wmcc-all", end='<a class="link" href="#">Each in full</a>')
    step = lambda i, t, w: f'<li><i>{ic(i)}</i><b>{t}</b><small>{w}</small></li>'
    how = wcard("Who holds the sign-in", '<ol class="mst">' + step("steer", "You sign in", "at the vendor, in your browser") + step("fleet", "One machine keeps it", "and renews it by itself") + step("play", "A job gets a token", "for that server only, and it ends") + "</ol>", id_="p-wmcc-how", sub="it never enters a job")
    st = lambda k, t, w: f'<li class="ck--{k}"><i>{ic({"ok": "done", "no": "cancel", "to": "clock"}[k], "ic ic--sm")}</i><span><b>{t}</b><small>{w}</small></span></li>'
    then = wcard("Before a job starts", '<ul class="ck">' + st("ok", "Signed in", "it starts, with a fresh token") + st("to", "Its machine is off", "it waits for that machine") + st("no", "Not signed in", "it stops, for $0.00") + st("no", "The address changed", "it stops. The old token never goes there") + "</ul>", id_="p-wmcc-then", end='<a class="link" href="#">All 6</a>')
    rest = ways("p-wmcc-rest", [("cancel", "Sign out", "notion"), ("rerun", "Sign in again", "notion, as someone else"), ("key", "An app of your own", "HubSpot and Google ask for it"), ("bolt", "What its jobs get", "weekly report")])
    return calm("Settings", "MCP servers", "", need + all_ + f'<div class="nt nt--even"><div class="nt-l">{how}</div><div class="nt-l">{then}</div></div>' + rest, crumbs=(*SET36, "Connections"), end=btn("Add an MCP server", "", "plus", sm=False),
                below=below("WorkMcpSignIn", "p-msi-", [("in", "in", "Sign in opens this"), ("own", "own"), ("servers", "each", "Each server in full"), ("gets", "gets"), ("out", "out"), ("stops", "stops"), ("states", "states")], "p-wmcc-") + part("WorkConnectionsEdit", "p-wce-mcp", "p-wmcc-add", "Add an MCP server opens this"))


# ---------------------------------------------------------------- a project's Progress
def progress_calm():
    plain = lambda s: s.replace(" pgb__c--on", "")
    now = ('<section class="wf-card" id="p-wpgc-now" data-panel><div class="pgl-top">' + pg.screen(9, "This week, from staging") + '<div><h2 class="rq-q">Checkout is proven. Exports and Invoices are being built.</h2>'
           '<p class="sp-n"><span><b>4 of 6</b> parts work</span><span><b>10</b> tasks last week</span><span><b>3</b> questions to you</span></p></div></div></section>')
    weeks = wcard("What works, week by week", pg.weeks_head(None) + pg.part_lines("web", {"Search": "2 tasks still open"}) + pg.legend(), id_="p-wpgc-weeks", end=seg_(["10 weeks", "A year"], 0, "Range"))
    looked = wcard("How it looked", '<div class="pgp pgl-p">' + "".join(pg.screen(i, c) for i, c in [(0, "5 Oct"), (2, "19 Oct"), (4, "2 Nov"), (6, "16 Nov")]) + "</div>", id_="p-wpgc-looked")
    story = wcard("What happened", story_([("7 Dec", "done", "Checkout is proven", "7 days without a fault"), ("30 Nov", "done", "Checkout works again", "with web#503, in the second round"), ("19 Nov", "comment", "Guests can&#39;t save a card", "decided by sam"), ("17 Nov", "failed", "Checkout broke", "Paying with a saved card. web#498 was merged before it.")]), id_="p-wpgc-story", end='<a class="link" href="#">The week of 16 Nov</a>')
    kinds = '<p class="pg-k">' + "".join(f'<span><i class="pgk pgk--{k}"></i>{w}</span>' for k, w in KINDS) + "</p>"
    took = wcard("Where the work went", '<div class="pgl-c">' + "".join(plain(went_col(i)) for i in range(10)) + "</div>" + kinds, id_="p-wpgc-took", sub="finished tasks a week")
    asked = wcard("How often it asked you", '<div class="pgl-c">' + "".join(plain(asked_col(i)) for i in range(10)) + '</div><p class="kn-w">From 11 times in a week to 3.</p>', id_="p-wpgc-asked", sub="times a week")
    rest = ways("p-wpgc-rest", [("layers", "The parts of web", "6, yours to name"), ("info", "When a part moves", "from planned to proven"), ("eye", "The picture of a week", "from staging, kept a year")])
    return calm("web", "Progress of web", "", now + weeks + f'<div class="nt nt--even"><div class="nt-l">{story}{took}</div><div class="nt-l">{looked}{asked}</div></div>' + rest, crumbs=("Projects", "web"), here="Progress", tabs=views(PROJECT_TABS, "Progress", "Project views"),
                below=below("WorkProgress", "p-wpg-", [("week", "week", "A week opens this"), ("parts", "parts"), ("pic", "pic"), ("when", "when"), ("weeks", "whole", "The ten weeks with everything under each other"), ("states", "states")], "p-wpgc-"))


# ---------------------------------------------------------------- Spend > Models > Change
def change_calm():
    look = wcard("Before 1 March", lines_act([(sm("clock"), "claude-opus-5-5 retires<small>The role review uses it. The replacement you checked is claude-sonnet-5-5.</small>", btn("Replace it", "", "edit"))]), id_="p-wmec-look")
    b = lambda v, k: f'<svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="cnr--{k}" width="{v * 100:.0f}%" height="10" rx="5"/></svg>'
    row = lambda n, x, xv, y, yv: f'<li><span>{n}</span><div>{b(x, "was")}<b>{xv}</b>{b(y, "new")}<b>{yv}</b></div></li>'
    can = wcard("gpt-6.2-sol as editor", '<p class="pg-say">It completed as many, for $0.18 less a run.</p><ul class="cnr">' + row("Completed", .8, "4 of 5", .8, "4 of 5") + row("Paid a run", 1.10 / 1.3, "$1.10", .92 / 1.3, "$0.92") + row("Turns", 9.4 / 13, "9.4", 11.2 / 13, "11.2") +
                '</ul><p class="sl-k"><span><i class="cnr-k1"></i>claude-opus-5-5, the runs you kept</span><span><i class="cnr-k2"></i>gpt-6.2-sol, the same runs again</span></p>' + acts(btn("Adopt it", "primary", "done"), btn("Run 5 more", "", "play")), id_="p-wmec-canary", sub="tried on 5 runs you kept", end='<a class="link" href="#">In numbers</a>')
    r = lambda n, m, u: (sm("edit"), f"{n}<small>{m}</small><small>{u}</small>", btn("Change", ""))
    roles = wcard("Roles", lines_act([r("Editor", "claude-opus-5-5, then claude-sonnet-5-5", "Fix frontend issues"), r("Editor in docs", "claude-sonnet-5-5", "Docs nightly"), r("Review", "claude-opus-5-5", "3 automations")]) + acts(btn("New role", "", "plus")), id_="p-wmec-roles")
    p = lambda n, mix_, w: f'<li><div><b>{n}</b><small>{w}</small></div>{mix_line(mix_)}{btn("Change its weights", "", "edit")}</li>'
    pools = wcard("Pools", '<ul class="rls">' + p("Fix api issues", MIX_API, "3 of 4 can run now") + p("Answer @pi in comments", MIX_TALK, "2 of 4 can run now") + "</ul>", id_="p-wmec-pools")
    retire = wcard("Ask which models retire", '<ul class="setl">' + swrow("Ask Anthropic", "every day, from mini1") + swrow("Ask OpenAI", "through the same proxy", on=False) + "</ul>" + sets([("It warns", "90 days before", 0), ("Replacements you checked", "1", 0), ("The same model, cheaper", "none", 0)]), id_="p-wmec-retire")
    rest = ways("p-wmec-rest", [("play", "Try a model first", "it replays runs you kept"), ("spend", "Check a pool with one paid call each", "at most 16 tokens"), ("chain", "Plans", "Claude Max 61% of its week")])
    M = "WorkModelsEdit"
    return calm("Spend", "Change models", "", look + can + pools + f'<div class="nt nt--even"><div class="nt-l">{roles}</div><div class="nt-l">{retire}</div></div>' + rest, crumbs=("System", "Spend", "Models"), here="Change", tabs=views(SPEND_TABS, "Models", "Spend views"),
                below=below(M, "p-wme-", [("role", "role", "Change opens this"), ("pools", "weights", "Change its weights opens this"), ("canary", "try", "In numbers, and Try a model first"), ("watch", "watch"), ("quota", "quota"), ("states", "states")], "p-wmec-"))


# ---------------------------------------------------------------- Settings > What jobs hold
def hold_calm():
    look = wcard("Needs a look", lines_act([(mark("fix"), "The relay on mini2 does not answer<small>Its jobs wait. No key goes into a job instead.</small>", btn("Open mini2", "")),
                                            (sm("key"), "Nightly tidy holds the key itself<small>ops opted out of the relay.</small>", btn("Open ops", "ghost"))]), id_="p-wcrc-look")
    c = lambda k, t, w="": f'<span class="hld-c hld-c--{k}">{ic({"ok": "done", "warn": "clock", "bad": "key", "no": "minus"}[k], "ic ic--sm")}<span><b>{t}</b>{f"<small>{w}</small>" if w else ""}</span></span>'
    row = lambda n, p, *cs: f'<li><a href="#"><span class="hld-n"><b>{n}</b>{ptag(p)}</span>{"".join(cs)}</a></li>'
    tab = wcard("What a job holds", '<ul class="hld"><li class="hld-h" aria-hidden="true"><span></span><span>For the model</span><span>For the code</span><span>Secrets</span></li>' +
                row("Fix frontend issues", "web", c("ok", "its own token", "for the relay"), c("ok", "one repository", "ends with the job"), c("ok", "2", "through web-e2e")) +
                row("Triage new api issues", "api", c("warn", "its own token", "on mini2 its jobs wait"), c("warn", "mini2&#39;s gh login", "goes on after the job. Elsewhere it ends"), c("no", "none")) +
                row("Nightly tidy", "ops", c("bad", "the key itself"), c("no", "none"), c("no", "none")) + "</ul>", id_="p-wcrc-hold", sub="if it started now", end='<a class="link" href="#">Every automation</a>')
    t = lambda n, k, w, v: f'<li class="hlr--{k}"><a href="#"><b>{n}</b><span>{w}</span><small>{v}</small></a></li>'
    relay = wcard("Where the model keys are", '<p class="kn-w">On the machines. A job asks the relay on its machine, and never sees a key.</p><ul class="hlr">' + t("mini1", "ok", "answers", "2 jobs, kept to their limit") + t("build3", "ok", "answers", "1 job, counts only") + t("mini2", "bad", "no answer", "jobs wait") + t("mini4", "no", "too old", "says nothing yet") + "</ul>", id_="p-wcrc-relay", end='<a class="link" href="#">Each relay</a>')
    ended = wcard("Tokens of the last 24 hours", became([("ok", 2, "ended with the job"), ("no", 1, "within the hour"), ("bad", 1, "goes on")], 4, "What became of 4 tokens") + say_l([("git", "The one that goes on", "a machine&#39;s own GitLab token, for acme/infra. Only you can end it, on GitLab")]), id_="p-wcrc-ended", end='<a class="link" href="#">Each token</a>')
    rest = ways("p-wcrc-rest", [("runs", "Calls through the relay", "12, for $1.01"), ("chain", "A subscription", "a short token, and never the sign-in"), ("shield", "Secrets", "6, sealed to their machine")])
    return calm("Settings", "What jobs hold", "", look + tab + f'<div class="nt nt--even"><div class="nt-l">{relay}</div><div class="nt-l">{ended}</div></div>' + rest, crumbs=SET36,
                below=below("WorkCredentials", "p-wcr-", [("autos", "autos", "Every automation"), ("relay", "each", "Each relay"), ("forge", "forge", "Each token"), ("log", "log")], "p-wcrc-"))


# ---------------------------------------------------------------- an automation > Merging
def merging_calm():
    def dots10(got, of, bar=True):
        return f'<span class="mrd" role="img" aria-label="{got} of the last {of} as you chose">' + "".join(f'<i class="mrd-{"ok" if i < got else "no" if i < of else "to"}"></i>' for i in range(10)) + "</span>"
    row = lambda k, n, w, state, mid, b: f'<li class="mrg--{k}"><div class="mrg-n"><b>{n}</b><small>{w}</small></div><div class="mrg-s"><b>{state}</b>{mid}</div><div class="mrg-b">{b}</div></li>'
    may = wcard("What pi may merge", '<ul class="mrg">' +
                row("ok", "Docs", "docs/** and every .md", "pi merges it", dots10(10, 10) + "<small>10 of the last 10 as you chose</small>", btn("Back to shadow", "", "pause")) +
                row("wait", "The rest of src", "once the reviewer approves", "In shadow: you merge", dots10(8, 9) + "<small>8 of the last 9. 1 more decision opens it</small>", '<button class="btn btn--sm" type="button" disabled>Turn shadow off</button>') +
                row("no", "Billing and auth", "src/billing/**, src/auth/**", "Always yours", "<small>no review is bought for it</small>", "") + "</ul>" + note("A change counts as its riskiest file."), id_="p-wmgc-may", end=btn("Change classes", "", "edit"))
    li = lambda m, t, w, a: f'<li><a href="#">{m}<span class="rn-t"><b>{t}</b><small>{w}</small></span><span class="rn-a">{a}</span></a></li>'
    did = wcard("Did it choose as you did?", '<ul class="rn mrg-d">' + li(sm("clock"), "Would merge #523", "the rest of src, in shadow", "still open") + li(OKM, "Would merge #510", "the rest of src, in shadow", "you did too") + li(OKM, "Merged #519", "docs", "it stands") +
                li(mark("fix"), "Would merge #508", "the rest of src, in shadow", "you closed it") + '</ul><a class="cl-more" href="#">2 it left to you</a>', id_="p-wmgc-did")
    floor = wcard("Never by pi", '<p class="mrf">' + "".join(f"<span>{x}</span>" for x in ["lockfiles", "CI workflows", ".pi/", "package manifests", "auth/**", "infra/**", "migrations/**"]) + "</p>" + acts(btn("Add to the floor", "", "plus")), id_="p-wmgc-floor", sub="on every automation")
    rev = wcard("The reviewer", sets([("Reads with", "the skill review", 0), ("At most", "$0.30 a review", 1), ("Its model", "as the automation", 0)]), id_="p-wmgc-rev")
    rest = ways("p-wmgc-rest", [("shield", "Who may change this", "a person, and only at the bar"), ("folder", "The grant in the file", "triggers.json"), ("info", "How a decision counts", "read back after a day and a week")])
    return calm("Automations", "Fix frontend issues", f'{ptag("web")} When an issue is labelled pi:frontend, pi fixes it.', may + f'<div class="nt"><div class="nt-l">{did}</div><div class="nt-l">{floor}{rev}</div></div>' + rest, crumbs=("Automations",), here="Fix frontend issues", tabs=views(["Overview", "Tasks", "Edit", "Merging", "History"], "Merging", "Automation views"), end=onoff("Fix frontend issues") + btn("Stop all merging", "ghost", "pause", sm=False),
                below=below("WorkMerging", "p-wmg-", [("classes", "classes", "The classes, with what each needs"), ("decisions", "dec", "Every decision"), ("grant", "grant"), ("floor", "floorall"), ("review", "review"), ("who", "whomay"), ("states", "states")], "p-wmgc-"))


CSS36 = CSS23 + """
.lgc { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; } .lgc > li { display: flex; flex-direction: column; padding: 18px 20px; border-radius: 18px; background: var(--surface-2); } .lgc-h { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; } .lgc h3 { margin: 0; font-size: 16px; line-height: 23px; } .lgc h3 a { color: var(--ink); text-decoration: none; } .lgc h3 a:hover { text-decoration: underline; } .lgc h3 small { margin-left: 8px; color: var(--ink-muted); font-weight: 450; font-size: 13px; }
.lgc-s { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; } .lgc-s--ok { color: var(--ok); } .lgc-s--wait { color: var(--attention-ink, var(--ink)); } .lgc-p { margin: 0 0 10px; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .lgc-q { margin: 2px 0 8px; font-size: 14px; line-height: 20px; } .lgc-u { margin: auto 0 0; padding-top: 10px; font-size: 14px; line-height: 20px; } .lgc-u small { margin-right: 8px; color: var(--ink-muted); font-size: 13px; } .lgc .tk__acts { margin-top: 12px; }
.lgc-k { display: flex; align-items: center; gap: 9px; margin: 14px 0 0; color: var(--ink-muted); font-size: 13px; } .lgc-k i { width: 2px; height: 14px; background: var(--ink); }
.lgu, .msv, .mrg, .hld, .rls, .cnr { margin: 0; padding: 0; list-style: none; } .lgu a { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 34px; align-items: center; padding: 6px 0; color: var(--ink); text-decoration: none; }
.msv li + li { border-top: 1px solid var(--line); } .msv a { display: grid; grid-template-columns: 210px minmax(0, 1fr) 250px; gap: 34px; align-items: center; padding: 11px 0; color: var(--ink); text-decoration: none; } .msv-u { display: flex; flex-wrap: wrap; gap: 8px; } .msv-u > small { color: var(--ink-muted); font-size: 13.5px; } .msv-u .fm-n + .fm-n::before, .msv-u .fm-n + .fm-n::after { display: none; } .msv-t { text-align: right; font-size: 14px; line-height: 19px; } .msv-t b { display: block; font-weight: 600; } .msv-t small { color: var(--ink-muted); font-size: 13px; }
#p-wmcc-then .ck--to i { background: var(--surface-3); color: var(--ink); }
.mst { display: grid; align-items: start; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; margin: 6px 0 0; padding: 0; list-style: none; } .mst li { position: relative; display: grid; align-content: start; justify-items: center; padding: 0 8px; text-align: center; } .mst i { position: relative; z-index: 1; display: grid; place-items: center; width: 46px; height: 46px; margin-bottom: 10px; border-radius: 50%; background: var(--running-tint); color: var(--running); } .mst li + li::before { content: ""; position: absolute; top: 22px; left: calc(-50% + 30px); width: calc(100% - 60px); border-top: 2px solid var(--line-strong); } .mst b { font-size: 14.5px; line-height: 20px; } .mst small { margin-top: 3px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
#p-wpgc-story li:last-child .st-i { background: var(--failed-tint); color: var(--failed); }
.pgl-top { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: 30px; align-items: center; } .pgl-top .rq-q { margin: 0 0 14px; } .pgl-top .sp-n { margin: 0; } .pgl-p { grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0; } .pgl-p .pg-f:nth-child(1) { display: block; } .pgl-c { display: grid; grid-template-columns: repeat(10, minmax(0, 1fr)); gap: 6px; }
.cnr li { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 16px; align-items: center; padding: 9px 0; font-size: 14.5px; line-height: 20px; } .cnr li + li { border-top: 1px solid var(--line); } .cnr div { display: grid; grid-template-columns: minmax(0, 1fr) 62px; gap: 5px 14px; align-items: center; } .cnr svg { display: block; } .cnr b { font-weight: 600; font-variant-numeric: tabular-nums; } .cnr--was, .cnr-k1 { fill: color-mix(in srgb, var(--ink) 28%, var(--surface)); background: color-mix(in srgb, var(--ink) 28%, var(--surface)); } .cnr--new, .cnr-k2 { fill: var(--running); background: var(--running); }
.rls li { display: grid; grid-template-columns: 220px minmax(0, 1fr) auto; gap: 8px 26px; align-items: center; padding: 14px 0; } .rls li:first-child { padding-top: 2px; } .rls li + li { border-top: 1px solid var(--line); } .rls b { display: block; font-size: 14.5px; line-height: 20px; } .rls small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rls .mx1 { display: grid; grid-template-columns: minmax(0, 1fr) 160px; gap: 16px; width: 100%; } .rls .mx1 > :first-child { width: 100%; max-width: none; }
.hld li + li { border-top: 1px solid var(--line); } .hld a, .hld-h { display: grid; grid-template-columns: 210px repeat(3, minmax(0, 1fr)); gap: 20px; align-items: start; padding: 14px 0; color: var(--ink); text-decoration: none; } .hld .hld-h { padding: 0 0 8px; color: var(--ink-muted); font-size: 13px; } .hld-h + li { border-top: 0; } .hld-n { display: grid; justify-items: start; gap: 5px; font-size: 14.5px; line-height: 20px; } .hld-c { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 9px; font-size: 14.5px; line-height: 20px; } .hld-c .ic { margin-top: 3px; } .hld-c b { font-weight: 600; } .hld-c small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .hld-c--ok .ic { color: var(--ok); } .hld-c--warn .ic { color: var(--attention); } .hld-c--bad { color: var(--failed); } .hld-c--no { color: var(--ink-muted); } .hld-c--no b { font-weight: 450; }
.hlr { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 12px 0 0; padding: 0; list-style: none; } .hlr a { display: grid; padding: 12px 15px; border-radius: 14px; border-left: 4px solid var(--line-strong); background: var(--surface-2); color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; } .hlr small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .hlr--ok a { border-color: var(--ok); } .hlr--ok span { color: var(--ok); } .hlr--bad a { border-color: var(--failed); } .hlr--bad span { color: var(--failed); font-weight: 600; }
.mrg li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr) 160px; gap: 24px; align-items: center; padding: 16px 0; } .mrg li:first-child { padding-top: 2px; } .mrg li + li { border-top: 1px solid var(--line); } .mrg-n b, .mrg-s b { display: block; font-size: 15px; line-height: 21px; } .mrg small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .mrg--ok .mrg-s b { color: var(--ok); } .mrg-b { justify-self: end; } .mrd { display: flex; gap: 5px; margin: 7px 0 5px; } .mrd i { width: 22px; height: 10px; border-radius: 4px; } .mrd-ok { background: var(--ok); } .mrd-no { background: var(--failed); } .mrd-to { box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.mrg-d.mrg-d a { grid-template-columns: 26px minmax(0, 1fr) auto; }
.mrf { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 4px; } .mrf span { padding: 5px 12px; border-radius: 999px; background: var(--surface-2); font-size: 14px; line-height: 20px; }
@media (max-width: 760px) { .lgc, .hlr { grid-template-columns: minmax(0, 1fr); } .lgu a { gap: 30px; } .msv a { grid-template-columns: minmax(0, 1fr); gap: 8px; } .msv-u .fm-n:first-child::before, .msv-u .fm-n:first-child::after { display: none; } .msv-t { text-align: left; } .mst b { font-size: 13.5px; } .mst small { font-size: 12.5px; } .mst li { padding: 0 4px; } .pgl-top { grid-template-columns: minmax(0, 1fr); gap: 14px; } .cnr li { grid-template-columns: minmax(0, 1fr); gap: 4px; } .hld-h.hld-h { display: none; } .hld a { grid-template-columns: minmax(0, 1fr); gap: 8px; } .hld-c--no { display: none; } .hld-c > span::before { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .hld-c:nth-child(2) > span::before { content: "For the model"; } .hld-c:nth-child(3) > span::before { content: "For the code"; } .hld-c:nth-child(4) > span::before { content: "Secrets"; } .lgc .meterrow { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; } .lgc .meterrow .pbar { grid-column: 1 / -1; grid-row: 2; width: 100%; } .lgc .meterrow__l { display: flex; gap: 8px; align-items: baseline; } .mrg li { grid-template-columns: minmax(0, 1fr); gap: 8px; } .mrg-b { justify-self: start; } .rls li { grid-template-columns: minmax(0, 1fr) auto; } .rls .mx1 { grid-column: 1 / -1; grid-row: 2; grid-template-columns: minmax(0, 1fr); gap: 5px; } }
"""
CARDS36 = [("WorkLoginsCalm", 5600, 1440, "Connections, Subscriptions, calm: which login has room, and which work is on it", "Subscriptions, calm", logins_calm),
           ("WorkMcpSignInCalm", 5200, 1440, "Connections, MCP servers, calm: which need a sign-in, and which jobs get them", "MCP servers, calm", mcp_calm),
           ("WorkProgressCalm", 6200, 1440, "Progress, calm: what works week by week, what happened, and what it took", "Progress, calm", progress_calm),
           ("WorkModelsEditCalm", 5200, 1440, "Models, Change, calm: what is ready to change, the roles and the pools", "Change models, calm", change_calm),
           ("WorkCredentialsCalm", 3600, 1440, "Settings, What jobs hold, calm: what a job could give away, and what ends with it", "What jobs hold, calm", hold_calm),
           ("WorkMergingCalm", 3600, 1440, "An automation's Merging, calm: what pi may merge, and whether it chose as you did", "Merging, calm", merging_calm)]
GUIDES36 = lambda: {
    'WorkLoginsCalm': rd('Settings > Connections > Subscriptions, calm: which login has room, and which work is on it?',
       "- **Each login** is a card: its name, whether it has room, a bar for each of its limits and for the credit that comes with it, and who uses it. The line on a bar is the reserve: from there only work you marked for it starts.\n- **Each in full** opens a login with everything on it: Edit, paid extra usage, another machine, Read usage, Sign out and Remove, as today.\n- **Which work uses which** is drawn from the widest to the narrowest. The lowest line that fits wins. Choose a login opens the form of a project or an automation.\n- **When one is full**: what waits and what goes on, and the switch Go on with the next login. It is off until a person turns it on.\n- **The rest of it**: one pool with two logins, paid extra usage, the reserve, where a login is named and how each provider signs in.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkLoginsCalm'), 'What WorkLogins has today.',
       'Four logins had six buttons and a fold each, and eight more parts stood under them.' + '\n\n' + BOUND, PCD('WorkLogins')),
    'WorkMcpSignInCalm': rd('Settings > Connections > MCP servers, calm: which one needs me, and which jobs get which?',
       "- **Needs a sign-in** leads: each server that holds work up, with Sign in. When none does, it is gone.\n- **Which jobs get which server** is drawn: the server, the automations it goes to, and how it stands. Red is stopped.\n- **Who holds the sign-in** in three steps: you sign in, one machine keeps it, a job gets a token that ends.\n- **Before a job starts**: what happens in each case. The four that people meet, and the others behind All 6.\n- **The rest of it**: Sign out, Sign in again, an app of your own, and what the jobs of an automation get.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkMcpSignInCalm'), 'What WorkMcpSignIn has today.',
       'The one server that held work up stood second in a list of four.' + '\n\n' + BOUND, PCD('WorkMcpSignIn')),
    'WorkProgressCalm': rd('Projects > a project > Progress, calm: does it get better, and what happened?',
       "- **The top** has the newest picture, one sentence on what works, and three numbers.\n- **What works, week by week**: a line for each part, as today. A week opens what happened in it, with its picture.\n- **What happened**, the newest on top: what broke, what works again, and what was decided, each with its day and its cause.\n- **How it looked** in four pictures. **Where the work went** and **How often it asked you** as a bar for each week.\n- **The rest of it**: the parts and what makes a task belong to one, when a part moves, and where the picture comes from.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkProgressCalm'), 'What WorkProgress has today.',
       'The weeks were clear. The forms and rules under them made it long, and what broke stood in one week only.' + '\n\n' + BOUND, PCD('WorkProgress')),
    'WorkModelsEditCalm': rd('Spend > Models > Change, calm: what is ready to change?',
       "- **Before 1 March**: a role whose model retires, with the replacement you checked. Without one it is gone.\n- **gpt-6.2-sol as editor**: the canary that ended, as two bars for each measure: grey is the runs you kept, blue the same runs on the new model. Adopt it opens the preview. Completed is no grade of the work.\n- **Roles**: a line for each with its model, what it falls back to and who uses it. Change opens its form.\n- **Pools**: the mix of each (WorkPoolMix), with Change its weights.\n- **Ask which models retire**: a switch for each provider. It changes no role.\n- **The rest of it**: Try a model first, a paid check of a pool, and the plans.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkModelsEditCalm'), 'What WorkModelsEdit has today. Once pools have a name (#1683), Pools lists those.',
       'Five forms stood open under each other, and a person came for one.' + '\n\n' + BOUND, PCD('WorkModelsEdit')),
    'WorkCredentialsCalm': rd('Settings > What jobs hold, calm: what could a job give away, and does it end with the job?',
       "- **Needs a look**: a relay that does not answer, and an automation whose job holds a key itself.\n- **What a job holds**: for each automation its access to the model and to the code, and its secrets. Green ends with the job, yellow goes on or waits, red is the key itself.\n- **Where the model keys are**: a tile for each machine's relay.\n- **Tokens of the last 24 hours** as one bar: ended with the job, ended within the hour, goes on. The one that goes on stands under it, with who can end it.\n- **The rest of it**: the calls through the relay, a subscription, and the secrets.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkCredentialsCalm'), 'What WorkCredentials has today.',
       'It answered with three tables of four columns in the words of the machinery.' + '\n\n' + BOUND, PCD('WorkCredentials')),
    'WorkMergingCalm': rd("An automation > Merging, calm: what may pi merge by itself, and did it choose as I did?",
       "- **What pi may merge**: a line for each class: what it is about, how it stands, and ten marks for the last ten decisions. Green chose as you did. An outline is still to come. The button turns shadow on or off, and is closed until the bar.\n- **Did it choose as you did?**: the last decisions, each with what you did. What it left to you is behind the last line.\n- **Never by pi**: the floor, on every automation. It only grows.\n- **The reviewer** in three lines.\n- **Stop all merging** stays in sight at the top. It opens a preview, since it stops every automation.\n- **The rest of it**: who may change this, the grant in the file, and how a decision counts.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkMergingCalm'), 'What WorkMerging has today.',
       'Two tables of six columns, and the grant as it stands in the file.' + '\n\n' + BOUND, PCD('WorkMerging')),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS36:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), ALL_CSS + CSS33 + CSS34 + CSS35 + CSS36)
    for name, text in GUIDES36().items():
        readme(name, text)
    print("work first, six more pages, calm, written")
