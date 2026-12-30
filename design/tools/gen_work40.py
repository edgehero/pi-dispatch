"""The other twelve that were counted and never drawn, calm (#1675), 28 Dec: Set up, the first Home, the time line of Home, a machine's
disk, the kept pages and one of them, four sections of Settings, the defaults for every job, and the preview that stands before every
change.

The owner on 28 Dec: did you check all the pages now? These fitted by their number of words. They still named files, fields and row
numbers, and most of them led with a rule and not with what is wrong or what to do."""
from paths import home
from gen_work39 import *

FACT = lambda *p: '<p class="sp-n">' + "".join(f"<span><b>{a}</b> {b}</span>" for a, b in p) + "</p>"


def rows_(items):
    """A line with its button, or with a word where it has none."""
    return '<ul class="cl cl--say cl--act">' + "".join(f'<li><a href="#">{i}<span>{t}</span></a>{b}</li>' for i, t, b in items) + "</ul>"


# ---------------------------------------------------------------- Home > Set up
def setup_steps():
    seg8 = '<p class="su-p" role="img" aria-label="4 of 8 steps are ready, 1 is starting">' + "".join(f'<i class="su-{k}"></i>' for k in ["ok"] * 4 + ["now"] + ["to"] * 3) + "</p>"
    next_ = wcard("Do this next", seg8 + '<div class="su-n"><div><h3>Start the network proxy</h3><p>Every job goes out through it. Until it runs, a job is stopped before it spends anything.</p></div>' + btn("Start the proxy", "primary", "play", sm=False) + "</div>", id_="p-wsuc-next", sub="4 of 8 ready")
    todo = wcard("Then these", rows_([(DOT, "The worker on mini1 is starting<small>8 seconds so far</small>", btn("Stop", "ghost", "pause")), (sm("git"), "GitHub<small>only for work on a forge</small>", btn("Connect GitHub", "")), (sm("bolt"), "A first automation<small>fix issues, tidy a folder, or answer @pi</small>", btn("Choose one", ""))]), id_="p-wsuc-todo")
    done_ = wcard("Ready", rows_([(OKM, "pi-dispatch is found on mini1", ""), (OKM, "Its queue answers", ""), (OKM, "You are signed in, and may change things", ""), (OKM, "A model: your Anthropic key<small>checked at 14:02</small>", btn("Change", ""))]), id_="p-wsuc-done")
    model = wcard("Add another model", acts(btn("Sign in with ChatGPT", "", "plug"), btn("Claude subscription", "", "plug"), btn("An API key", "", "key")) + note("A key is checked with one call, for less than a cent. It stays on mini1 and is never shown again."), id_="p-wsuc-model")
    look = wcard("Let someone look along", '<div class="su-v"><input class="input" type="text" value="lee" aria-label="Name">' + btn("Make a link", "", "eye") + "</div>" + note("It works once, for a day. lee sees where work is, and no titles or text."), id_="p-wsuc-look")
    rest = ways("p-wsuc-rest", [("fleet", "Services on mini1", "4, 2 not running"), ("beat", "Run doctor", "it checks all of this again"), ("terminal", "Or in a terminal", "")])
    return calm("Home", "Set up pi-dispatch", "", next_ + f'<div class="nt nt--even"><div class="nt-l">{todo}{model}</div><div class="nt-l">{done_}{look}</div></div>' + rest, crumbs=("Home",), here="Set up", shell="fresh",
                below=below("WorkSetup", "p-wsu-", [("services", "services", "Services on mini1, opened"), ("model", "key", "An API key opens this"), ("first", "first", "Choose one opens this"), ("viewer", "viewer", "Make a link opens this"), ("list", "all", "The eight steps, as they are read")], "p-wsuc-x"))


# ---------------------------------------------------------------- Home, before the first task
def first_home():
    opt = lambda i, t, w, on=False: f'<li><label class="op opk{" opk--on" if on else ""}"><span class="opk-i">{ic(i)}</span><span><b>{t}</b><small>{w}</small></span><input type="checkbox"{" checked" if on else ""} aria-label="{t}"></label></li>'
    way_ = wcard("Three steps to your first finished task", steps_([("done", "Connect your work", "acme/web, on GitHub"), ("now", "Choose what pi may do", "you are here"), ("to", "Give it a first task", "in a sentence")]), id_="p-wfrc-way")
    pick = wcard("What may pi do on its own?", '<ul class="ops opks">' + opt("issue", "Fix issues with a label", "You label an issue pi:fix. pi fixes it in a pull request.", True) + opt("comment", "Answer questions with a label", "You label an issue pi:answer. pi answers from the code and the docs, or hands it back.") + opt("eye", "Review pull requests", "pi reads each change and says what it found.") + "</ul>" +
                 acts(btn("Turn it on", "primary", "done", sm=False)) + note("At most $5.00 a day until you change it. You see everything before it is saved."), id_="p-wfrc-pick")
    moves = wcard("What happens to a task", steps_([("clock", "In line", ""), ("running", "pi works on it", ""), ("eye", "In review", ""), ("pr", "You merge", ""), ("done", "Done", "")]) + f'<p class="fr-y">{mark("ask")}<span>When pi needs you, it stops and asks. Your answer lets it go on.</span></p>', id_="p-wfrc-moves")
    talk = wcard("Or tell pi what you work on", '<div class="sayit"><input type="text" value="we fix bugs in a react app, mostly small ones" aria-label="What you work on">' + btn("Ask", "", "comment") + "</div>", id_="p-wfrc-talk", sub="it suggests what to turn on")
    task = wcard("Your first task", '<div class="sayit"><input type="text" placeholder="Describe a task in a sentence" aria-label="What should pi do next?">' + btn("Write the task", "", "edit") + "</div>" + chips_(["Fix a bug", "Add tests", "Update dependencies", "Review a pull request", "Write docs"], on=-1), id_="p-wfrc-task", sub="pi drafts the issue, and you confirm it")
    sure = wcard("Turn it on opens its preview", '<p class="pg-say">Let pi fix issues in acme/web?</p>' + steps_([("issue", "You label an issue", code("pi:fix")), ("running", "pi fixes it", "at most $5.00 a day"), ("pr", "You merge", "pi never does")]) + acts(btn("Turn it on", "primary", "done"), btn("Cancel", "ghost")) + '<a class="cl-more" href="#">The lines it writes</a>', id_="p-wfrc-sure")
    return calm("Home", "Welcome, ops", "pi fixes your issues, tests the change, and asks you when it is unsure.", way_ + pick + moves + f'<div class="nt nt--even"><div class="nt-l">{task}</div><div class="nt-l">{talk}</div></div>', shell="fresh",
                below=sure + below("WorkFirstRun", "p-wfr-", [("lanes", "lanes", "The lanes, in words"), ("steps", "steps", "The three steps, as they are today")], "p-wfrc-x"))


# ---------------------------------------------------------------- Home > Timeline
H0, H1, HN = 13.25, 16.75, 15.65
HL = [("web", [[(13.65, 13.95, "ok", ""), (14.35, 14.6, "ok", ""), (14.85, 15.2, "ok", ""), (15.68, 16.75, "to", "New checkout tests")], [(13.8, 14.15, "ok", ""), (14.97, HN, "run", "Date format for exports"), (15.82, 16.75, "to", "Cache the export list, in 9m")], [(14.05, 14.5, "ok", ""), (15.1, 15.17, "bad", ""), (15.25, 15.5, "ok", "")]]),
      ("api", [[(14.87, 15.22, "you", "Export limit"), (15.72, 16.75, "to", "Rate limit docs page")], [(15.6, HN, "run", "Clear error for expired keys")]]),
      ("billing", [[(13.6, 13.85, "ok", ""), (14.36, 14.83, "ok", "Round refunds")], [(14.3, HN, "run", "Usage metering"), (15.68, 16.75, "to", "Invoices as PDF, needs a slot")]]),
      ("ops", [[(15.55, HN, "run", "Tidy the site folder")]])]


def hours_calm():
    pc = lambda h: (h - H0) / (H1 - H0) * 100
    def bar(a, b, k, t):
        x, w = pc(a), pc(b) - pc(a)
        wide = w > 17 or k == "to"
        lab = "" if not t else f'<text class="hrl-in hrl-in--{k}" x="{x:.2f}%" dx="10" y="18">{t}</text>' if wide else f'<text class="hrl-t" x="{x:.2f}%" dx="-8" y="18" text-anchor="end">{t}</text>'
        if k == "run" and wide:  # on a phone the bar is too short for its title, which then stands before it
            lab += f'<text class="hrl-t hrl-p" x="{x:.2f}%" dx="-8" y="18" text-anchor="end">{t}</text>'
        if k == "you":
            lab = f'<line class="hrl-w" x1="{x + w:.2f}%" x2="{pc(HN):.2f}%" y1="13" y2="13"/><text class="hrl-t hrl-t--you" x="{x:.2f}%" dx="-8" y="18" text-anchor="end">{t}</text>'
        return f'<rect class="hrl-b hrl-b--{k}" x="{x:.2f}%" width="{w:.2f}%" y="2" height="22" rx="8"/>' + lab
    lane = lambda bs: f'<li><svg height="26" width="100%" role="img" aria-label="{"; ".join(t for *_, t in bs if t)}">{"".join(bar(*b) for b in bs)}</svg></li>'
    marks_ = [13.5, 14, 14.5, 15, 16, 16.5]
    grid = "".join(f'<line x1="{pc(h):.2f}%" x2="{pc(h):.2f}%" y1="0" y2="100%"/>' for h in marks_) + f'<line class="tl9-now" x1="{pc(HN):.2f}%" x2="{pc(HN):.2f}%" y1="0" y2="100%"/>'
    axis = "".join(f'<text x="{pc(h):.2f}%" y="13" text-anchor="middle">{int(h):02d}:{int(h % 1 * 60):02d}</text>' for h in marks_) + f'<text class="hrl-now" x="{pc(HN):.2f}%" y="13" text-anchor="middle">now</text>'
    body = "".join(f'<div class="hrl-r"><h3><a href="#">{ptag(p)}</a></h3><ul>{"".join(lane(x) for x in ls)}</ul></div>' for p, ls in HL)
    chart = wcard("What ran, what runs, and what is next", f'<div class="hrl-c">{seg_(["Project", "Machine"], 0, "A line for each")}{seg_(["1h", "3h", "24h", "7 days"], 1, "How long")}<span>{btn("Earlier", "ghost")}{btn("Now", "")}{btn("Later", "ghost")}</span></div>'
                  f'<div class="hrl"><svg class="tl9-grid" aria-hidden="true">{grid}</svg>{body}</div><svg class="hrl-x" height="18" width="100%" aria-hidden="true">{axis}</svg>'
                  '<p class="sl-k"><span><i class="hrl-k hrl-k--ok"></i>done</span><span><i class="hrl-k hrl-k--run"></i>at work</span><span><i class="hrl-k hrl-k--you"></i>needs you</span><span><i class="hrl-k hrl-k--bad"></i>failed</span><span><i class="hrl-k hrl-k--to"></i>in line</span></p>', id_="p-wrtc-chart", end='<a class="link" href="#">Runs as a list</a>')
    one = wcard("Date format for exports", f'<p class="ask1__w">{ptag("web")}at work for 41 minutes, on mini1</p>' + steps_([("done", "Read", ""), ("done", "Reproduce", ""), ("now", "Change", "14m"), ("to", "Test", ""), ("to", "Open", "")]) + acts(btn("Open the task", "", "chev-r"), btn("Open run", "ghost")), id_="p-wrtc-one", sub="the bar you picked")
    wait = wcard("Why the next ones wait", say_l([("clock", "New checkout tests", "until 07:00, and until its checks are green"), ("rerun", "Cache the export list", "tries again in 9 minutes"), ("chain", "Rate limit docs page", "until Export limit is answered"), ("fleet", "Invoices as PDF", "needs a slot on build3")]), id_="p-wrtc-wait")
    rest = ways("p-wrtc-rest", [("folder", "One project alone", "web has 13 of the 31 runs"), ("clock", "A time of your own", "zoom, or from and until"), ("layers", "Each run on its own line", "for a full project")])
    return calm("Home", "Timeline", "", chart + f'<div class="nt nt--even"><div class="nt-l">{one}</div><div class="nt-l">{wait}</div></div>' + rest, crumbs=("Home",),
                below=below("WorkRunTimeline", "p-wrt-", [("chart", "all", "With every control, as it is today"), ("hover", "hover", "A run, in its facts"), ("states", "states")], "p-wrtc-x"))


# ---------------------------------------------------------------- Fleet > a machine > Disk
def disk_calm():
    row = lambda n, uses, may, why: (f'<li><b>{n}<small>{why}</small></b><svg height="16" width="100%" role="img" aria-label="{n}: {uses} GB, {may} GB can go"><rect class="dkr-k" width="{(uses - may) / 47 * 100:.1f}%" height="16" rx="4"/>' +
                                     (f'<rect class="dkr-m" x="{(uses - may) / 47 * 100 + .4:.1f}%" width="{may / 47 * 100 - .4:.1f}%" height="16" rx="4"/>' if may else "") + f'</svg><span><b>{f"{may} GB" if may else "nothing"}</b><small>of {uses} GB</small></span></li>')
    items = [("Build cache", 47, 39, "used in the last 3 days stays"), ("Kept sandboxes", 34, 22, "pinned ones and open questions stay"), ("Job images", 29, 17, "what an automation names stays"), ("Files of runs", 11, 3, "30 days stay"), ("The queue", 7, 0, "all of it stays")]
    assert sum(i[1] for i in items) == 128 and sum(i[2] for i in items) == 81
    now = wcard("81 GB can go", '<div class="dk"><p class="wdk-n"><b>96 GB free</b> of 460 GB</p>' + disk_bar([("other", 236), ("keep", 47), ("may", 81), ("free", 96)], "236 GB of other files, 47 GB that stays, 81 GB that can go, 96 GB free") +
                '<p class="sl-k"><span><i class="dkr-k1"></i>236 GB other files</span><span><i class="dkr-k2"></i>47 GB stays</span><span><i class="dkr-k3"></i>81 GB can go</span></p></div><ul class="dkr">' + "".join(row(*i) for i in items) + "</ul>", id_="p-wdkc-now", sub="measured 4m ago", end=btn("Free space now", "primary", "done"))
    gauge = '<div class="dkg" role="img" aria-label="96 GB free. Under 30 GB it cleans up at once, under 10 GB no new job starts."><i class="dkg-a"></i><i class="dkg-b"></i><i class="dkg-c"></i><span class="dkg-n"><b>96 GB</b></span></div><p class="dkg-x"><span>0</span><span>10 GB</span><span>30 GB</span></p>'
    li = lambda k, t, w: f'<li class="dkl--{k}"><i></i><span><b>{t}</b><small>{w}</small></span></li>'
    alone = wcard("What it does by itself", gauge + '<ul class="dkl">' + li("c", "Above 30 GB, it cleans once a day", "what is past its time goes") + li("b", "Under 30 GB, it cleans at once", "the oldest first, a few at a time") + li("a", "Under 10 GB, no new job starts", "running jobs finish. It goes on at 13 GB") + "</ul>", id_="p-wdkc-alone", end='<a class="link" href="#">Change when</a>')
    return calm("Fleet", "Disk of mini1", "", now + alone, crumbs=("System", "Fleet", "mini1"), here="Disk", tabs=views(["Overview", "Settings"], "Overview", "Machine views"),
                below=below("WorkDisk", "p-wdk-", [("preview", "preview", "Free space now opens this"), ("alone", "when", "Change when opens this"), ("states", "states")], "p-wdkc-x"))


# ---------------------------------------------------------------- Runs > Kept pages
THUMB = {"page": '<rect x="10" y="10" width="60" height="6"/><rect x="10" y="44" width="12" height="16"/><rect x="26" y="34" width="12" height="26"/><rect x="42" y="26" width="12" height="34"/><rect x="58" y="38" width="12" height="22"/><rect x="82" y="26" width="28" height="4"/><rect x="82" y="36" width="28" height="4"/><rect x="82" y="46" width="20" height="4"/>',
         "shot": '<rect x="0" y="0" width="120" height="14"/><rect x="10" y="24" width="44" height="6"/><rect x="10" y="38" width="100" height="4"/><rect x="10" y="48" width="100" height="4"/><rect x="10" y="58" width="70" height="4"/>',
         "bad": '<rect x="0" y="0" width="120" height="14"/><rect class="th-b" x="10" y="24" width="100" height="16"/><rect x="10" y="48" width="100" height="4"/><rect x="10" y="58" width="70" height="4"/>',
         "csv": "".join(f'<rect x="{10 + c * 26}" y="{12 + r * 13}" width="20" height="5"/>' for r in range(4) for c in range(4))}
RUNS_T = ["Runs", "Outcomes", "Zero touch", "Kept pages", "Sandboxes"]


def kept_calm():
    one = lambda k, n, by, w, until: f'<li><a href="#"><svg viewBox="0 0 120 70" aria-hidden="true">{THUMB[k]}</svg><b>{n}</b><small>{by}, {w}</small><small>{until}</small></a></li>'
    grid = wcard("Newest first", f'<div class="flt flt--in">{chips_(["All 5", "Pages 2", "Pictures 2", "Files 1"])}<select class="wf-box wf-box--sm" aria-label="Project"><option>Every project</option></select></div><ul class="kpg">' +
                 one("page", "decisions.html", "triage", "6m ago", "for as long as triage keeps it") + one("shot", "screenshot-after.png", "Date format for exports", "52m ago", "until 7 March") + one("bad", "screenshot-before.png", "Date format for exports", "52m ago", "until 7 March") +
                 one("csv", "export-sample.csv", "Export filters", "yesterday", "until 8 March") + one("page", "report-1-dec.html", "triage", "1 Dec", "until 14 December") + "</ul>" + acts(btn("Newest", "ghost"), btn("Older", "")), id_="p-wklc-grid")
    away = wcard("Not in this list", rows_([(sm("clock"), "What build3 keeps<small>it did not answer in time</small>", btn("Ask again", "", "rerun"))]), id_="p-wklc-away")
    rest = ways("p-wklc-rest", [("clock", "How long files are kept", "90 days, per machine"), ("layers", "Pinned on Home", "2 of 8"), ("eye", "Who sees what", "")])
    return calm("Runs", "Kept pages", "What pi made and kept: pages, pictures and files.", grid + away + rest, crumbs=("System", "Runs"), tabs=views(RUNS_T, "Kept pages", "Runs views"),
                below=below("WorkKeptPages", "p-wkl-", [("pins", "pins", "Pinned on Home, opened"), ("list", "table", "As a table, with sizes and machines"), ("hosts", "hosts", "Who sees what, opened")], "p-wklc-x"))


def keptpage_calm():
    old = (home("WorkKeptPage") / "preview.html").read_text()
    frame = re.search(r'<div class="kp__frame kp__page".*?</div>\s*</div>\s*</section>', old, re.S)[0].rsplit("</section>", 1)[0]
    for a, b in [("api#171 · labelled pi:fix", "Exports fail in Safari: labelled pi:fix"), ("web#537 · asked a person", "Export button does nothing: asked a person"), ("docs#92 · closed as a duplicate", "Broken link in the guide: a duplicate"), ("Open attempt gh-03a9", "Open the run")]:
        assert a in frame, a
        frame = frame.replace(a, b)
    page = f'<section class="wf-card kp" id="p-wkpc-page" data-panel aria-label="decisions.html">{frame}<p class="wf-note">{sm("shield")} It is sealed. Its buttons only ask, and you confirm each one here.</p></section>'
    about = wcard("About it", sets([("Made by", "triage", 1), ("Updated", "6m ago", 0), ("Kept", "for as long as triage keeps it", 0), ("On", "mini2, 41 KB", 0), ("Pinned on Home by", "ops", 0)]) + acts(btn("Unpin from Home", "", "flag"), btn("Download", "ghost")), id_="p-wkpc-about")
    also = wcard("Kept with it", say_l([("layers", "inbox.html", "2h ago"), ("eye", "by-label.png", "yesterday"), ("clock", "report-1-dec.html", "until 14 December")]), id_="p-wkpc-also")
    rest = ways("p-wkpc-rest", [("shield", "Who sees what", "and what the page can reach"), ("bolt", "What its buttons may ask", ""), ("info", "How a page is drawn", "scripts are on"), ("attention", "2 messages were dropped", "they had no shape the console takes")])
    return calm("Runs", "decisions.html", "", f'<div class="nt"><div class="nt-l">{page}</div><div class="nt-l">{about}{also}</div></div>' + rest, crumbs=("System", "Runs", "Kept pages"), end=btn("Open alone", "", "eye", sm=False) + btn("All kept pages", "ghost", sm=False),
                below=below("WorkKeptPage", "p-wkp-", [("ask", "ask", "What its buttons may ask, opened"), ("side", "side", "Who sees what, and how a page is drawn"), ("states", "states")], "p-wkpc-x"))


# ---------------------------------------------------------------- Settings > Secrets, Access, Updates, Audit log, Defaults
def secrets_calm():
    look = wcard("Needs a look", rows_([(mark("fix"), "1Password is signed out on build3<small>Fix billing issues waits for billing-test, since 14:05.</small>", btn("Open build3", "")), (sm("key"), "Nothing uses stripe-live<small>No job gets it until an automation names it.</small>", btn("Open it", "ghost"))]), id_="p-wscc-look")
    row = lambda n, k, u, t, bad=False: f'<li><a href="#">{sm("key")}<span class="rn-t"><b>{n}</b><small>{k}</small></span><span class="sx-u">{u}</span><span class="rn-a{" sx-bad" if bad else ""}">{t}</span></a></li>'
    all_ = wcard("Your secrets", '<ul class="rn sx">' + row("billing-test", "3 names", "Fix billing issues", "not read", True) + row("web-e2e", "2 names", "Fix frontend issues", "read 12m ago") + row("anthropic", "a model key", "the relay on each machine, never a job", "read 1m ago") + row("stripe-live", "a set of its own", "nothing", "never read") + "</ul>", id_="p-wscc-all", sub="names only, never a value")
    step = lambda i, t, w: f'<li><i>{ic(i)}</i><b>{t}</b><small>{w}</small></li>'
    how = wcard("Where a value is", '<ol class="mst">' + step("key", "It stays where you keep it", "1Password, or a file on the machine") + step("fleet", "The machine reads it", "when a job that names it starts") + step("play", "The job gets it", "and nothing here ever shows it") + "</ol>", id_="p-wscc-how")
    rest = ways("p-wscc-rest", [("beat", "Try one on a machine", "can it be read there?"), ("shield", "What jobs hold", "per automation"), ("fleet", "Sealed to a machine", "6")])
    return calm("Settings", "Secrets", "", look + all_ + how + rest, crumbs=SET36, below=part("WorkSecurity", "p-wse-secrets", "p-wscc-xall", "As a table, with every state"))


def plain(rows):
    """Lines that only say something. They open nothing, so they have no arrow and are no links. rows: icon, what, its words"""
    return '<ul class="cl cl--say pln">' + "".join(f"<li><span>{sm(i)}<span>{t}<small>{w}</small></span></span></li>" for i, t, w in rows) + "</ul>"


def access_calm():
    who = lambda i, n, role, w, b: f'<li><span class="ac-i">{i}</span><span><b>{n}</b><small>{w}</small></span><span class="ac-r">{role}</span><span class="ac-b">{b}</span></li>'
    two = btn("Rotate", "ghost", "rerun") + btn("Revoke", "ghost", "cancel")
    people = wcard("Who can get in", '<ul class="ac">' + who("op", "ops", "changes things", "you, now", "") + who("sa", "sam", "changes things", "2h ago", two) + who("le", "lee", "looks along", "yesterday", btn("Revoke", "ghost", "cancel")) + who(ic("bolt", "ic ic--sm"), "ci-agent", "an agent", "3 changes today, the last at 14:12", two) + "</ul>", id_="p-wacs-who", end=btn("Invite someone", "", "eye") + btn("Add a token", "ghost", "plus"))
    inv = wcard("Invite someone opens this", '<label class="field"><span class="field__label">Name</span><input class="input" type="text" value="lee"></label><p class="ask1__t"><b>lee may look along.</b> lee sees where work is, what it delivered and what it cost. No titles, no text, and no button that changes something.</p>' + acts(btn("Make the link", "primary", "eye")) +
                '<h3 class="wf-h3">Then</h3><p class="inv-l"><code>pi.acme.dev/in/7KQX-9M2D</code>' + btn("Copy the link", "", "layers") + "</p>" + note("Send it to lee yourself. It works once, until Thu 10 Dec, 16:00. Not opened yet: you can take it back here."), id_="p-wacs-inv")
    rev = wcard("Revoke opens its preview", '<p class="pg-say">Let lee no longer in?</p>' + plain([("logout", "lee is signed out at once", "in every browser"), ("done", "Nothing else changes", "lee never changed anything"), ("rerun", "No Undo", "a new invitation lets lee in again")]) + acts(btn("Let lee no longer in", "danger"), btn("Cancel", "ghost")), id_="p-wacs-rev")
    y, n_ = f'<i class="acm-y">{ic("done", "ic ic--sm")}</i>', '<i class="acm-n"></i>'
    row = lambda t, *c: f'<tr><th scope="row">{t}</th>' + "".join(f"<td>{x}</td>" for x in c) + "</tr>"
    may = wcard("What each may do", '<table class="acm"><thead><tr><th></th><th scope="col">You and sam</th><th scope="col">lee</th><th scope="col">ci-agent</th></tr></thead><tbody>' + row("See where work is", y, y, y) + row("Read titles and text", y, n_, n_) + row("Answer and approve", y, n_, n_) + row("Start a task", y, n_, "<small>6 an hour</small>") + row("Change a setting", y, n_, "<small>you confirm</small>") + "</tbody></table>", id_="p-wacs-may")
    agents = wcard("Limits for agents", sets([("Folders it may work in", "2", 1), ("Tasks an hour", "6", 1), ("Changes with nobody there", "off", 0)]) + note("Only a person changes these."), id_="p-wacs-agents")
    rest = ways("p-wacs-rest", [("eye", "Browsers that stay signed in", "3"), ("logout", "Sign everyone out", "it says who first"), ("info", "What each role sees", "")])
    return calm("Settings", "Access", "", people + f'<div class="nt"><div class="nt-l">{may}</div><div class="nt-l">{agents}</div></div>' + rest, crumbs=SET36, below=cols2_(inv, rev) + part("WorkSecurity", "p-wse-access", "p-wacs-xwho", "What each role sees, opened") + part("WorkSecurity", "p-wse-agents", "p-wacs-xag", "Limits for agents, with Change") + part("WorkSignIn", "p-wsi-browsers", "p-wacs-xbr", "Browsers that stay signed in, opened"))


def updates_calm():
    ver = lambda a, b, bad=False: f'<span class="up-v"><i>{a}</i>{ic("chev-r", "ic ic--sm")}<i class="{"up-bad" if bad else "up-to"}">{b}</i></span>'
    row = lambda i, t, w, v, b: f'<li>{i}<span class="rn-t"><b>{t}</b><small>{w}</small></span>{v}<span class="up-b">{b}</span></li>'
    list_ = wcard("4 updates", '<ul class="up">' + row(OKM, "pi-lint", "one job tried it, for $0.19, and it went well", ver("1.4.2", "1.4.3"), btn("Adopt", "primary")) + row(sm("clock"), "pi-test-runner", "not tried yet", ver("0.9.0", "0.10.0"), btn("Run a canary", "", "play")) +
                  row(sm("clock"), "pi on mini2 itself", "for work in a terminal there, not for jobs", ver("1.7.2", "1.8.0"), btn("Update pi on mini2", "", "rerun")) + row(mark("fix"), "pi, in every job", "our own checks fail with it, so jobs stay on 1.8.0", ver("1.8.0", "1.9.0", True), btn("The bump pull request", "ghost")) + "</ul>", id_="p-wupc-list")
    way_ = wcard("How an update gets in", steps_([("eye", "We test it", "with pi-dispatch"), ("play", "One job tries it", "a canary"), ("comment", "You adopt it", "with Undo"), ("fleet", "Every machine takes it", "one that is off, later")]) + note("A job never updates anything by itself."), id_="p-wupc-way")
    rest = ways("p-wupc-rest", [("runs", "The job that tried pi-lint", "42 seconds"), ("clock", "Look for updates daily", "on"), ("rerun", "pi-dispatch itself", "5.9.0, on Fleet")])
    return calm("Settings", "Updates", "", list_ + way_ + rest, crumbs=SET36, below=part("WorkSecurity", "p-wse-updates", "p-wupc-xall", "As a table, with every version"))


def audit_calm():
    who = {"ops": '<span class="ac-i">op</span>', "sam": '<span class="ac-i">sa</span>'}
    row = lambda t, n, what, bad=False: f'<li{" class=au9-bad" if bad else ""}><time>{t}</time>{who.get(n, f"<span class=ac-i>{ic(chr(98) + "olt", "ic ic--sm")}</span>")}<span><b>{n}</b> {what}</span></li>'
    log = wcard("Today", f'<div class="flt flt--in">{seg_(["Everything", "People", "Always-on"], 0, "Who")}<input class="wf-box wf-box--sm" type="search" aria-label="Find" placeholder="Who, what or where"></div>' + f'''<div class="au9-f">{btn("More filters", "ghost", "chev")}</div>''' + f'<ol class="au9">' +
                row("15:33", "triage", "read an issue of api") + row("15:31", "ops", "sent triage a message") + row("15:20", "triage", 'sent <a class="link" href="#">ops-desk a message</a>. It waits') + row("15:18", "ops-desk", "stopped, after 5 failures in 10 minutes", True) + row("14:51", "ops", "restarted triage") +
                row("14:20", "ops", "saved the automation Fix billing issues") + row("13:58", "sam", "signed in from Chrome on Windows") + row("13:39", "triage", "was refused an issue of billing: it may not read that project", True) + "</ol>" + acts(btn("Older", "")), id_="p-walc-log", end=btn("Export", ""))
    whole = wcard("Nothing was changed after the fact", f'<p class="pg-say">{OKM} 4,812 lines, unbroken</p>' + note("Each line holds a seal of the one before it. What an always-on automation did is kept by its machine, and stands outside that chain."), id_="p-walc-whole")
    rest = ways("p-walc-rest", [("comment", "A message, from start to end", "triage to ops-desk"), ("chain", "Which line is which", "row numbers, and who kept it"), ("shield", "What a council settled", "7 days, in Needs you"), ("fleet", "Machines that are silent", "none")])
    return calm("Settings", "Audit log", "", log + whole + rest, crumbs=SET36, below=below("WorkAuditLog", "p-wal-", [("log", "table", "Which line is which, opened"), ("message", "message", "A message, from start to end, opened"), ("own", "own"), ("states", "states")], "p-walc-x"))


def defaults_calm():
    pick = f'<div class="ew-top">{seg_(["mini1", "build3", "mini2"], 0, "Machine")}<input class="wf-box wf-box--sm" type="search" aria-label="Find a setting" placeholder="Find a setting"></div>'
    job = wcard("A job", sets([("Model", "claude-sonnet-5-5", 1), ("Turns", "30", 1), ("Tokens", "no limit", 0), ("Waits for a lock", "2 hours at most", 0)]), id_="p-wdfc-job")
    day = wcard("All jobs together", sets([("At once", "3", 1), ("Paid a day", "$25.00", 1), ("Paid a week", "$120.00", 1), ("Jobs a day", "200", 1), ("Tokens a day", "40 million", 1), ("Holds back from", "80% of a limit", 0)]), id_="p-wdfc-day")
    quiet = wcard("When nothing starts", rows_([(sm("pause"), f'{ptag("web")} On weekdays, 20:00 to 04:00<small>Quiet hours</small>', btn("Change", "")), (sm("pause"), "In the weekend, 00:00 to 06:00<small>everything</small>", btn("Change", "")), (sm("clock"), "15 January, all day<small>Release freeze, every project</small>", btn("Change", ""))]), id_="p-wdfc-quiet", end=btn("Add a window", "", "plus"))
    own_ = wcard("Limits of their own", rows_([(sm("folder"), f'{ptag("api")} $6.00 a day<small>and 8 GiB and 4 CPUs a job</small>', btn("Change", "")), (sm("git"), "acme/web: 2 jobs at once", btn("Change", "")), (sm("folder"), "The folder site: 1 at once<small>always, so that two jobs never write there</small>", "")]), id_="p-wdfc-own", end=btn("Add a limit", "", "plus"))
    rest = ways("p-wdfc-rest", [("folder", "Where settings live", "2 files on mini1"), ("info", "Not set", "1"), ("rerun", "Changes today", "1, with Undo")])
    return calm("Settings", "Defaults for every job", "An automation can have its own.", pick + f'<div class="nt nt--even"><div class="nt-l">{job}</div><div class="nt-l">{day}</div></div>' + quiet + own_ + rest, crumbs=SET36,
                below=below("WorkSettingsEdit", "p-wse2-", [("change", "change", "Turns opens this"), ("settings", "all", "Every setting, by its name in the file"), ("windows", "win"), ("limits", "lim"), ("done", "done"), ("unset", "unset", "Where settings live, opened")], "p-wdfc-x"))


# ---------------------------------------------------------------- the preview before every change
def confirm_calm():
    li = lambda i, t, w: f'<li><i class="st-i">{ic(i, "ic ic--sm")}</i><span><b>{t}</b><small>{w}</small></span></li>'
    def bar(id_, title, rows, do, kind, more, left="4:52", q=""):
        return (f'<section class="wf-card pv pv--{kind}" id="{id_}" data-panel><h2>{title}</h2>{q}<ol class="nt-s">{"".join(li(*r) for r in rows)}</ol><div class="pv-b">{btn(do, {"stop": "danger"}.get(kind, "primary"), sm=False)}{btn("Cancel", "ghost", sm=False)}<small>open for {left}</small></div>'
                f'<a class="cl-more" href="#">{more}</a></section>')
    main_ = bar("p-wcfc-pay", "Try Cache the export list again?", [("play", "It goes back in line on mini1", "with the model it had, qwen3-coder"), ("spend", "It may pay $2.00", "$0.62 is spent already"), ("rerun", "No Undo", "Cancel stops it once it runs")], "Try again, up to $2.00", "pay", "Every detail: its record, its limits, its name in the audit log")
    set_ = bar("p-wcfc-set", "Let Fix frontend issues take any number of turns?", [("done", "It counts from the next job", "what runs now keeps 60"), ("shield", "$5.00 a run still ends it", "and Stop, and 15 minutes without a sign of life"), ("rerun", "Undo puts 60 back", "")], "Let it take any number", "set", "Every detail", q='<p class="pv-v"><i>60 turns</i>' + ic("chev-r", "ic ic--sm") + '<i class="pv-to">no limit</i></p>')
    stop = bar("p-wcfc-stop", "Remove 81 GB on mini1?", [("box", "39 GB of build cache", "nothing used it for 3 days"), ("terminal", "22 GB of old sandboxes", "pinned ones and open questions stay"), ("layers", "20 GB of old images and files", ""), ("attention", "No Undo", "a job builds or pulls again what it needs")], "Remove 81 GB", "stop", "Every detail")
    who = wcard("Who may press the button", '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm(i)}<span>{t}<small>{w}</small></span></a></li>' for i, t, w in [("bolt", "pi may do it alone", "pause, stop, pin, move on a roadmap"), ("shield", "pi proposes, and you press", "a setting, a limit, a retry"), ("comment", "Only you", "an answer, an approval, a merge grant, a secret")]) + "</ul>", id_="p-wcfc-who")
    return calm("Fleet", "Before anything changes", "Every button that changes something opens this first.", main_ + f'<div class="nt nt--even"><div class="nt-l">{set_}</div><div class="nt-l">{stop}</div></div>' + who, crumbs=("System", "Fleet", "Jobs"), here="Try again",
                below="".join(part("WorkConfirm", i, "p-wcfc-x" + str(k), t) for k, (i, t) in enumerate(CONFIRM_PARTS)))


CONFIRM_PARTS = [(i, "Every detail opens this" if k == 0 else "") for k, i in enumerate(re.findall(r'id="([\w-]+)"[^>]*data-panel', (home("WorkConfirm") / "preview.html").read_text()))]

CSS40 = """
.dkr, .dkl, .kpg, .ac, .up, .au9 { margin: 0; padding: 0; list-style: none; } .dkr { margin-top: 18px; } .dkr li { display: grid; grid-template-columns: 240px minmax(0, 1fr) 96px; gap: 20px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); font-size: 14.5px; line-height: 20px; } .dkr b { font-weight: 600; } .dkr small { display: block; color: var(--ink-muted); font-weight: 450; font-size: 13px; line-height: 18px; } .dkr svg { display: block; } .dkr span { text-align: right; } .dkr-k, .dkr-k2 { fill: var(--ink); background: var(--ink); } .dkr-m { fill: var(--ink-muted); opacity: .55; } .dkr-k3 { background: var(--ink-muted); opacity: .55; } .dkr-k1 { background: var(--surface-3); } #p-wdkc-now .wdk-key { display: none; }
.dkg { position: relative; display: grid; grid-template-columns: 10fr 20fr 90fr; gap: 3px; margin: 44px 0 0; } .dkg > i { height: 14px; border-radius: 4px; } .dkg-a, .dkl--a i { background: var(--failed); } .dkg-b, .dkl--b i { background: var(--attention); } .dkg-c, .dkl--c i { background: var(--ok); } .dkg-n { position: absolute; left: 80%; top: -34px; transform: translateX(-50%); font-size: 14px; } .dkg-n::after { content: ""; position: absolute; left: 50%; top: 22px; height: 26px; border-left: 2px solid var(--ink); } .dkg-x { position: relative; height: 18px; margin: 4px 0 14px; color: var(--ink-muted); font-size: 12.5px; } .dkg-x span { position: absolute; } .dkg-x span:nth-child(2) { left: 8.3%; transform: translateX(-50%); } .dkg-x span:nth-child(3) { left: 25%; transform: translateX(-50%); }
.dkl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 22px; } .dkl li { display: flex; gap: 11px; font-size: 14.5px; line-height: 20px; } .dkl i { flex: none; width: 12px; height: 12px; margin-top: 4px; border-radius: 4px; } .dkl b { font-weight: 600; } .dkl small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.kpg { display: grid; grid-template-columns: repeat(auto-fill, minmax(196px, 1fr)); gap: 14px; margin: 16px 0; } .kpg a { display: grid; gap: 1px; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; } .kpg svg { display: block; width: 100%; margin-bottom: 9px; border-radius: 14px; background: var(--surface-2); } .kpg rect { fill: var(--line-strong); } .kpg .th-b { fill: var(--failed-tint); stroke: var(--failed); } .kpg b { overflow-wrap: anywhere; } .kpg small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.sx a.sx a, .sx a { grid-template-columns: 24px minmax(0, 1fr) minmax(0, 1.2fr) 110px; } .sx-u { color: var(--ink-muted); font-size: 14px; } .sx-bad.sx-bad { color: var(--failed); font-weight: 600; }
.ac li { display: grid; grid-template-columns: 34px minmax(0, 1fr) 150px 210px; gap: 14px; align-items: center; padding: 10px 0; font-size: 14.5px; line-height: 20px; } .ac li + li, .up li + li { border-top: 1px solid var(--line); } .ac small, .up small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .ac-i { display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--surface-3); font-size: 12px; font-weight: 700; } .ac-r { color: var(--ink-muted); font-size: 14px; } .ac-b { text-align: right; white-space: nowrap; }
.acm { width: 100%; border-collapse: collapse; font-size: 14.5px; line-height: 20px; } .acm th { font-weight: 450; text-align: left; } .acm thead th { padding: 0 0 8px; color: var(--ink-muted); font-size: 13px; } .acm td, .acm thead th:not(:first-child) { width: 104px; text-align: center; } .acm tbody th, .acm td { padding: 10px 0; border-top: 1px solid var(--line); } .acm small { font-size: 13px; } .acm i { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; } .acm-y { background: var(--ok); color: var(--surface); } .acm-n { box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.up li { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto 190px; gap: 16px; align-items: center; padding: 13px 0; } .up > li > .ic, .up > li > .mk { justify-self: center; } .up .rn-t b { display: block; font-size: 15px; line-height: 21px; } .up-b { text-align: right; } .up-v { display: flex; align-items: center; gap: 8px; color: var(--ink-muted); } .up-v i { padding: 4px 11px; border-radius: 999px; background: var(--surface-2); font-size: 13.5px; line-height: 19px; font-style: normal; font-variant-numeric: tabular-nums; } .up-v .up-to { background: var(--ok-tint); color: var(--ok-ink); font-weight: 650; } .up-v .up-bad { background: var(--failed-tint); color: var(--failed-ink); font-weight: 650; }
.au9 { margin-top: 6px; } .au9-f { margin: 4px 0 0 -10px; } .au9 li { display: grid; grid-template-columns: 48px 32px minmax(0, 1fr); gap: 12px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); font-size: 14.5px; line-height: 20px; } .au9 time { color: var(--ink-muted); font-size: 13.5px; font-variant-numeric: tabular-nums; } .au9 b { font-weight: 650; } .au9-bad > span:last-child { color: var(--failed-ink); } #p-walc-whole .pg-say { display: flex; align-items: center; gap: 10px; }
@media (max-width: 760px) { .dkg-x span:first-child { display: none; } 
  .dkr li { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; } .dkr svg { grid-column: 1 / -1; grid-row: 2; } .dkl { grid-template-columns: minmax(0, 1fr); gap: 12px; } .kpg { grid-template-columns: repeat(2, minmax(0, 1fr)); } .sx a { grid-template-columns: 24px minmax(0, 1fr) auto; } .sx-u { grid-column: 2; grid-row: 2; }
  .ac li { grid-template-columns: 34px minmax(0, 1fr) auto; } .ac-b { grid-column: 2 / -1; text-align: left; } .ac-b:empty { display: none; } .acm td, .acm thead th:not(:first-child) { width: 66px; font-size: 13px; } .up li { grid-template-columns: 24px minmax(0, 1fr); gap: 8px 14px; } .up li > :first-child { grid-area: 1 / 1; } .up .rn-t { grid-area: 1 / 2; } .up .up-v, .up-b { grid-column: 2; text-align: left; } }
"""
PLN_CSS = """
.pln li > span { display: grid; grid-template-columns: 24px minmax(0, 1fr); gap: 12px; padding: 10px 0; } .pln li > span > .ic { justify-self: center; margin-top: 3px; } .pln li > span > span { font-size: 14.5px; line-height: 20px; font-weight: 600; } .pln small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 450; }
"""
INV_CSS = PLN_CSS + """
.inv-l { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin: 6px 0 8px; } .inv-l code { padding: 9px 13px; border-radius: 12px; background: var(--surface-2); font: 13.5px/20px var(--font-mono); overflow-wrap: anywhere; }
"""
CSS_ALL40 = CSS_ALL39 + CSS40
CARDS40 = [("WorkSetupSteps", 4600, 1440, "Set up, calm: the next step, what is left, and what is ready", "Set up, calm", setup_steps),
           ("WorkFirstHome", 3400, 1440, "Home before the first task, calm: three steps, and what happens to a task", "The first Home, calm", first_home),
           ("WorkRunTimelineCalm", 4600, 1440, "Home > Timeline, calm: what ran, what runs and what is next, by title", "Home's timeline, calm", hours_calm),
           ("WorkDiskCalm", 3400, 1440, "A machine's disk, calm: what can go, and what it does by itself", "Disk, calm", disk_calm),
           ("WorkKeptPagesCalm", 3200, 1440, "Runs > Kept pages, calm: what pi made and kept, with a picture of each", "Kept pages, calm", kept_calm),
           ("WorkKeptPageCalm", 3600, 1440, "One kept page, calm: the page itself, whose it is, and what is kept with it", "A kept page, calm", keptpage_calm),
           ("WorkSecretsCalm", 2400, 1440, "Settings > Secrets, calm: what can't be read, who uses which, and where a value is", "Secrets, calm", secrets_calm),
           ("WorkAccessCalm", 2900, 1440, "Settings > Access, calm: who can get in, and what each may do", "Access, calm", access_calm),
           ("WorkUpdatesCalm", 2400, 1440, "Settings > Updates, calm: what is newer, and what the next step is", "Updates, calm", updates_calm),
           ("WorkAuditLogCalm", 3600, 1440, "Settings > Audit log, calm: who did what, in sentences", "Audit log, calm", audit_calm),
           ("WorkDefaultsCalm", 4200, 1440, "Settings > Defaults for every job, calm: what a job gets, and when nothing starts", "Defaults for every job, calm", defaults_calm),
           ("WorkConfirmCalm", 9000, 1440, "The preview before every change, calm: what happens, what it may cost, and whether there is an Undo", "Before anything changes, calm", confirm_calm)]
BUILT40 = {
    "WorkSetupSteps": ("**Built (#1721), by the rules of #1675**, at `/setup`. It took the place of the card of #1365, whose anchors still open what took their part. "
                      "Where the console differs: the Assistant, the first automation and the GitHub App stand under The rest of it too, beside the services and the doctor; "
                      "a setup of the GitHub App that is under way stands on top of the page. "
                      "It goes once #1762 is built (WorkSetupCalm)."),
    "WorkFirstHome": ("**Built (#1721), by the rules of #1675**, on Home until the first task ran. It took the place of the card of #1365, whose anchors still open what took their part. "
                         "Where the console differs: the form asks the forge and the repository, since a starter needs both; each choice says what a run may cost at most; every way to start is one line below. "
                         "It goes once #1762 is built (WorkFirstRunCalm)."),
    "WorkRunTimelineCalm": ("**Built (#1721), by the rules of #1675**, at `/timeline`. It took the place of the card of #1356, whose anchor still opens the chart. "
                            "Where the console differs: at most 8 lines of projects or machines, each with at most four rows of bars, then a line that says how many more and leads to them; a title is an operator's, and everyone else reads the task's number; "
                            "a time of your own opens the old browser of all runs in the same place."),
    "WorkSecretsCalm": BCD("the section Secrets of WorkSecurity", 1722, "As built, a set that a machine could not read when somebody tried it is a line of Needs a look too, and a model key says which jobs hold it, and not when it was last read: nothing keeps that."),
    "WorkAccessCalm": BCD("the section Access of WorkSecurity", 1722, "An invitation works for a day, only its button uses it, and it can be taken back (#1734). A viewer's access is ended here, behind the preview every change has; an operator's and an agent's token are made, renewed and ended on the host, so Rotate and Revoke say the command there."),
    "WorkUpdatesCalm": BCD("the section Updates of WorkSecurity", 1722),
    "WorkAuditLogCalm": BCD("WorkAuditLog, and of the section Audit log of WorkSecurity", 1722, "Above the list the page says when a line can't be trusted (`p-walc-damage`), and the filters stand behind More filters (`p-walc-xfilter`)."),
    "WorkDefaultsCalm": f"**Built (#1722, part of {CALM_NO}).** It took the place of WorkSettingsEdit, on an address of its own, `/settings/defaults`. A window has no name of its own yet, so its line says what it holds: Quiet hours and Release freeze are not there. The form of a change opens right under the choice of a machine, and its Undo stands where the change was made.",
    "WorkConfirmCalm": "**Built (#1706), by the rules of #1675**, before every write of the console. It took the place of WorkConfirm. As built it opens right under what was pressed and not on a page of its own, and who may press the button stands in Every detail.",
}
G40 = lambda n, q, how, today, why, old, built=None: rd(q, how + ("" if n in ("WorkFirstHome",) else END9), panels_of(n), today, why + "\n\n" + (BUILT_BOUND if built or n in BUILT40 else BOUND), built or BUILT40.get(n) or (BCD(old, 1713) if old in ("WorkKeptPages", "WorkKeptPage") else PCD(old)))
GUIDES40 = lambda: {n: G40(n, *r) for n, r in {
    'WorkSetupSteps': ("Set up, calm: what do I have to do next?", "- **Do this next** leads: one step, why it matters, and its button. The line above it shows how far you are.\n- **Then these**: what is left. **Ready**: what is done, small.\n- **Add another model**, and **Let someone look along**: both can wait.\n- **The next step** takes the place of the one that is done.\n- **The rest of it**: the services, the doctor, and the same in a terminal.", "Each host's heartbeat and doctor, its services (`setup-actions.mjs`), the provider keys, the starters and the viewer links (#1365).", "It had eight steps of one weight beside four other panels, and the one that stopped every job was the fifth line.", "WorkSetup"),
    'WorkFirstHome': ("Home before the first task, calm: what do I do first, and what will pi do then?", "- **Three steps** as a line: done, now, and later.\n- **What may pi do on its own?** Three choices side by side. More than one may be ticked, and nothing is saved before you saw it.\n- **What happens to a task** is drawn, with the one place where it stops for you.\n- **Your first task**, and **Or tell pi what you work on**.\n- **Turn it on** opens its preview: you label, pi fixes, you merge.\n- It goes once the first task ran.", "What stands in the deployment (`doctor-view.mjs`), the starters this release has with their limits, and whether an Assistant runs (#1365).", "It explained six lanes in a list, and its first step was the longest text on the page though it was done.", "WorkFirstRun"),
    'WorkRunTimelineCalm': ("Home > Timeline, calm: what has been worked on, and what comes next?", "- **The chart** has a line for each run, by project or by machine, each with its title and never with its id alone. Left of now it ran, right of now it is in line.\n- **The bar you picked** opens under it, with its steps.\n- **Why the next ones wait**: one line each.\n- Earlier, Later and Now move it. A person who wants a list has Runs as a list.", "The day's runs, what runs, waits and asks from the snapshot, and older runs from each machine's history for a day or 7 (`timeline-window.mjs`).", "It had 20 controls above the chart, and its bars named runs by their id.", "WorkRunTimeline"),
    'WorkDiskCalm': ("A machine's disk, calm: will it get full, and what can go?", "- **What can go** leads, as the name of the first panel, with Free space now.\n- **One bar** for the whole disk, and one for each thing: dark stays, grey can go. Under each name stands why the rest stays. Purple is not used here.\n- **What it does by itself** is a scale with the free space on it: green, yellow, red.", "As before: each machine's free space where pi-dispatch writes and where Docker does, the split by kind with what may go, and whether it holds new jobs back (#1422).", "It was a table of four columns, and its bar was purple while nothing needed a person.", "WorkDisk",
                     BCD("WorkDisk", 1715, "It is a page of its own now, at `/fleet/host/disk`, behind What fills it on the machine's page.").replace("WorkDisk, on the same address.", "WorkDisk.")),
    'WorkKeptPagesCalm': ("Runs > Kept pages, calm: what did pi make, and where is it?", "- **Each file** has a small picture of itself, who made it, and until when it is kept. An image shows itself. A page shows its first screen without its scripts.\n- **Not in this list**: a machine that did not answer. The list never says that it is whole when it is not.\n- **The rest of it**: how long files are kept, what is pinned on Home, and who sees what.", "As before: every file a run or an always-on automation kept, read from each machine that is up (#1271). New here: the small pictures.", "It was a table of seven columns, and a person had to open a file to know which one it is.", "WorkKeptPages"),
    'WorkKeptPageCalm': ("One kept page, calm: what does it say, and whose is it?", "- **The page itself** has the most room. One line under it says that it is sealed.\n- **About it**: whose, from when, until when, and pinned or not.\n- **Kept with it**: the other files.\n- **One of its buttons** opens a preview above the page. You confirm it there, and never in the page.\n- **The rest of it**: who sees what, what its buttons may ask, and what was dropped.", "As before: the file in its sealed frame, its pin, the files kept with it, and what its buttons sent (#1360).", "Two folds of rules and a question that nobody had asked stood beside the page.", "WorkKeptPage"),
    'WorkSecretsCalm': ("Settings > Secrets, calm: which one can't be read, and who uses what?", "- **Needs a look** leads: a secret that a machine can't read, with the work that waits for it, and one that nothing uses.\n- **Your secrets**: the name, who uses it, and when it was last read. Never a value.\n- **Where a value is** is drawn in three steps, since people ask whether the console can see it. It can't.\n- **The rest of it**: Try one on a machine, and what jobs hold.", "As before (#1362): the profiles and the resolvers by name, which automations and projects use them, and what a run last received.", "The rule stood above the fault.", "WorkSecurity"),
    'WorkAccessCalm': ("Settings > Access, calm: who can get in, and what may each of them do?", "- **Who can get in**: people and agents, with their role in words, and when they were last here. Rotate gives a new secret. Revoke ends it at once.\n- **What each may do** is a table of ticks, with the names of your own people and not of roles.\n- **Limits for agents**: only a person changes them.\n- **Invite someone (#1734)** makes a link for a person who may look along. It says first what they will see, it works once and for a day, and it can be taken back while nobody opened it. What they see is WorkViewerCalm.\n- **Revoke** opens its preview.\n- **The rest of it**: browsers that stay signed in, and signing everyone out.", "As before (#1362): the names and roles of the tokens file, what the environment lets an agent do, and the remembered browsers. New here: when each was last here, from the audit log.", "What a role may do was a paragraph under the table.", "WorkSecurity"),
    'WorkUpdatesCalm': ("Settings > Updates, calm: what is newer, and what do I do with it?", "- **Each update** is a line with one button: the next step for it. What is ready to adopt stands on top, and what fails our own checks at the end, since you can do nothing there.\n- **How an update gets in** is drawn in four steps.\n- **The rest of it**: the job that tried it, looking daily, and pi-dispatch itself, which is on Fleet.", "As before (#1362): the pins, what npm and GitHub say is newer, and how each canary went.", "It led with the one update that nobody could take.", "WorkSecurity"),
    'WorkAuditLogCalm': ("Settings > Audit log, calm: who did what, and when?", "- **Each line is a sentence**: when, who, and what. A refusal and a crash are red. Issues are named by their project, since the log never holds a title.\n- **Nothing was changed after the fact** says in words what the chain proves, and what stands outside it.\n- **The rest of it**: a message from start to end, the row numbers with who kept each line, and machines that are silent.", "As before (#1382): the console's own chain, and what each machine kept of its always-on automations.", "It had a column for who kept each row, and its first line was about the chain.", "WorkAuditLog"),
    'WorkDefaultsCalm': ("Settings > Defaults for every job, calm: what does a job get, and when does nothing start?", "- **A job**, and **All jobs together**: each setting is a line with its name in words. Bold is set here. Grey comes from pi-dispatch.\n- **One machine at a time**, since each has its own. Apply to every machine is in the preview of a change.\n- **When nothing starts**: quiet hours, the weekend, a freeze.\n- **Limits of their own**: a project, a repository or a folder that has less or more.\n- Search finds a setting by its name in the file too, such as maxTurns.", "As before (#1362, #1604): each setting with its source, the pause windows and the scoped limits, of this machine or another.", "It listed names of fields, such as softHoldPct, with the file each value came from.", "WorkSettingsEdit"),
    'WorkConfirmCalm': ("The preview before every change, calm: what happens when I press this?", "- **Its title is the question**, and its button says the same thing, with the most it may pay.\n- **At most four lines** under it: what happens, what it may cost, what stays, and whether there is an Undo. Always whether there is an Undo.\n- **A change of a value** shows the old one and the new one.\n- **Black** is a change, **red** removes something for good. Purple is an answer, and never stands here.\n- **Every detail** has the rest: the run, the limits it counts for, and its name in the audit log.\n- **Who may press the button** is the same for every preview, so it stands in the design and not in each one.", "What WorkConfirm has today (#1356). It stands before every write of the console.", "It named the queue, the run and the field, and a person had to know what a dollar window is.", "WorkConfirm"),
}.items()}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS40:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + {"WorkAccessCalm": INV_CSS}.get(name, ""))
    for name, text in GUIDES40().items():
        readme(name, text)
    print("work first, the last twelve pages, calm, written")
