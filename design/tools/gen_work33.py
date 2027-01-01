"""The other pages that were left, calm (#1675): Runs, a run at work, an automation's History, Knowledge, Zero touch, Network and Watch.

The owner on 28 Dec: also do the other pages that are left. As on the pages before, each answers one question, and what its old card
holds opens from a line in sight."""
from gen_work32 import *


def bars(rows, cls="", label=""):
    """Names with a bar and a number. rows: name, share of the longest 0 to 1, number, words under the name, class of the bar."""
    return f'<ul class="bz{cls}" aria-label="{label}">' + "".join(f'<li><a href="#"><span class="bz-n">{n}{f"<small>{w}</small>" if w else ""}</span><svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="bz-f{f" bz-f--{k}" if k else ""}" width="{max(s, .012) * 100:.1f}%" height="10" rx="5"/></svg><b>{v}</b></a></li>' for n, s, v, w, k in rows) + "</ul>"


def became(parts, total, label):
    """What became of them, as parts of one bar, each with its count and its word. A part opens its runs."""
    return f'<div class="bc" role="group" aria-label="{label}">' + "".join(f'<a href="#" class="bc--{k}"><svg height="16" width="100%" aria-hidden="true"><rect width="100%" height="16" rx="5"/></svg><b>{n}</b><span>{w}</span></a>' for k, n, w in parts) + "</div>" if sum(n for _, n, _ in parts) == total else 1 / 0


def runs_(rows):
    """Runs as lines: what became of it, the task, who started it, how long, what it cost, when."""
    return '<ul class="rn">' + "".join(f'<li><a href="#">{m}<span class="rn-t">{ptag(p) if p else ""}<b>{t}</b><small>{w}</small></span><span class="rn-c">{c}</span><span class="rn-a">{a}</span></a></li>' for m, p, t, w, c, a in rows) + "</ul>"


RUNS_TABS = ["Runs", "Outcomes", "Zero touch", "Kept pages", "Sandboxes"]
OKM, DOT = gmark("ok"), gmark("work")
R24 = [("ok", 24, "completed"), ("you", 2, "ask you"), ("bad", 2, "failed"), ("no", 3, "refused, free")]


# ---------------------------------------------------------------- Runs
def runs_calm():
    day = wcard("The last 24 hours", became(R24, 31, "What became of 31 runs"), id_="p-wrsn-day", end='<span class="rn-p"><b>$15.04</b> paid</span>')
    rows = [(mark("fix"), "billing", "Round refunds to the cent", "refused: a secret could not be read", "nothing spent", "47m ago"), (OKM, "web", "Sort exports by date", "Fix frontend issues, on mini1", "18m, Claude Max", "52m ago"),
            (mark("decide"), "web", "Finish the browser tests", "asks for a raise to $8.00", "38m, $4.71", "1h ago"), (mark("fix"), "api", "Export of an empty range", "failed: its plan ran out of quota", "6m, $0.31", "2h ago"),
            (OKM, "api", "Cursor pagination, part one", "completed, without its skill", "22m, $0.54", "3h ago"), (OKM, "api", "Bump the SDK pin", "completed, no change was needed", "9m, $0.22", "yesterday")]
    lst = wcard("Every run", f'<div class="flt rn-f">{chips_(["All 31", "Ask you 2", "Failed 2", "Refused 3"])}{seg_(["All projects", "api", "web", "billing", "docs"], 0, "Project")}</div>' + runs_(rows) + '<a class="cl-more" href="#">25 more</a>', id_="p-wrsn-list", sub="newest first", end='<a class="link" href="#">More filters</a>')
    rest = ways("p-wrsn-rest", [("pr", "Outcomes", "24 merged this week"), ("comment", "What runs keep asking", "2 questions, 6 runs"), ("clock", "Timeline", "who ran when"), ("layers", "Kept pages", "7"), ("terminal", "Kept sandboxes", "4"), ("chain", "Goals over several repositories", "1 open")])
    R = "WorkRuns"
    states = wcard("In every state", tile_row(
        state_tile("run", "Runs at work", "They stand on top, each with its step and how long, and its page is live.", ""),
        state_tile("fix", "One fault stopped several", "One line for all of them, with its request (#1580).", btn("Open it", "")),
        state_tile(None, "No run in 24 hours", "It says so, and the list shows the last ones.", ""),
        state_tile("fix", "A machine was not read", "Its runs are missing, and the list says whose.", ""),
        state_tile(None, "An older run", "Records go after 30 days. What its task became stays under Outcomes.", ""),
        state_tile(None, "As a viewer", "Every line, with no title and no reason in words.", "")), id_="p-wrsn-states")
    return calm("Runs", "Runs", "", day + lst + rest, crumbs=("System",), search="Search runs, by task or id", tabs=views(RUNS_TABS, "Runs", "Runs views"), below=part(R, "p-wrs-find", "p-wrsn-find", "More filters opens this") + part(R, "p-wrs-list", "p-wrsn-all", "The list as a table") + cols2_(part(R, "p-wrs-delivered", "p-wrsn-out"), part(R, "p-wrs-asks", "p-wrsn-asks")) + states)


# ---------------------------------------------------------------- a run at work
def live_calm():
    now = ('<section class="wf-card" id="p-wrlc-now" data-panel><div class="wf-card__h"><h2>Done in about 1 hour</h2><span class="wf-card__sub">most like it took 40 to 75 minutes</span></div>' +
           steps_([("done", "Read", "2m"), ("done", "Reproduce", "4m"), ("now", "Change", "8m"), ("to", "Test", ""), ("to", "Open", "a pull request")]) + "</section>")
    live = wcard("What pi does now", story_([("14:02", "eye", "Read the formatter and its test", "src/export/format.ts"), ("14:04", "terminal", "Ran the export tests", "2 failed, as the issue says"), ("14:07", "comment", "The formatter uses the browser&#39;s locale", "The issue asks for one format in every export."), ("14:11", "edit", "Changed the formatter", "12 lines added, 4 taken out"), ("14:15", "running", "Runs the export tests again", "34 seconds so far")]) +
                 '<div class="mg-b"><textarea class="textarea" rows="1" aria-label="A message to pi" placeholder="Message pi"></textarea>' + btn("Add files", "ghost", "plus") + btn("Send", "answer", "comment") + "</div>", id_="p-wrlc-live", end=seg_(["Follow", "Hold"], 0, "The live view") + '<a class="link" href="#">Transcript</a>')
    diff = '<pre class="lvd"><span class="lvd-h">src/export/format.ts</span><span class="lvd-m">- return d.toLocaleDateString();</span><span class="lvd-p">+ return d.toISOString().slice(0, 10);</span></pre>'
    made = wcard("Changed so far", diff + '<p class="rn-p"><b>1</b> file, <b>12</b> lines added, <b>4</b> taken out</p>', id_="p-wrlc-made", end='<a class="link" href="#">All of it</a>')
    use = wcard("What it uses", meterrow("Turns", "", 18 / 120, "18", "120", hold=None) + meterrow("Cost", "at list price", .38 / 20, "$0.38", "$20.00", hold=None) + sets([("Model", "gpt-6.2-sol", 0), ("Runs on", "mini1, local", 0), ("Tool calls", "31, 1 failed", 0)]), id_="p-wrlc-use")
    rest = ways("p-wrlc-rest", [("issue", "Its task", "web#520"), ("bolt", "Its automation", "Fix frontend issues"), ("key", "What the agent could read", "no secret"), ("box", "What it loaded", "skill, tools, servers"), ("rerun", "Recovery", "attempt 1, 3 checkpoints"), ("terminal", "Follow it from your own pi", "")])
    L = "WorkRunLive"
    states = wcard("In every state", tile_row(
        state_tile(None, "Fewer than 5 like it", "The top says pi changes the code, with its step. No time.", ""),
        state_tile("fix", "Later than usual", "2 hours, and most took 40 to 75 minutes. You got one message, unless that is off in Settings.", btn("Message pi", "", "comment") + btn("Cancel", "ghost", "cancel")),
        state_tile(None, "It declares no steps", "The phases that pi names stand there, with their time.", ""),
        state_tile(None, "Your message was read", "Read by pi at 14:12, under your words (#1603).", ""),
        state_tile("fix", "Nothing for 5 minutes", "It says since when, and what it was doing.", ""),
        state_tile(None, "Live transcripts are off", "The steps and the counts. The words come when it ends.", btn("Turn them on", ""))), id_="p-wrlc-states")
    return calm("Runs", "Date format for exports", f'{ptag("web")} pi is at work, 14 minutes', now + f'<div class="nt"><div class="nt-l">{live}</div><div class="nt-l">{made}{use}</div></div>' + rest, crumbs=("System", "Runs"), end=btn("Cancel", "", "cancel", sm=False),
                below="".join(part(L, i, "p-wrlc-" + n).replace("recovery 1 of 2, on mini1: goes on from checkpoint 3", "on mini2 again, once it was back: goes on from checkpoint 3") for i, n in [("p-wrl-answer", "answer"), ("p-wrl-confirm", "confirm"), ("p-wrl-state", "wait"), ("p-wrl-journey", "journey"), ("p-wrl-refused", "refused"), ("p-recovery", "recovery"), ("p-workspace", "space"), ("p-run-merge", "merge"), ("p-wrl-facts", "facts"), ("p-wrl-viewer", "viewer")]) + part("WorkRunActions", "p-wra-chat", "p-wrlc-chat", "A message to pi, with when it is read") + part("WorkRunActions", "p-wra-inbox", "p-wrlc-inbox", "What pi was told, and what it read") + part("WorkRunActions", "p-wra-question", "p-wrlc-question", "Its questions, and Withdraw") + states)


# ---------------------------------------------------------------- an automation's History
def history_calm():
    day = wcard("The last 24 hours", became([("ok", 4, "completed"), ("run", 1, "works"), ("you", 1, "asks you")], 6, "What became of 6 runs"), id_="p-wahc-day", end='<span class="rn-p"><b>$5.20</b> paid, 4 on plans</span>')
    rows = [(DOT, "", "Date format for exports", "step 3 of 5", "ChatGPT Pro", "14m"), (mark("decide"), "", "Finish the browser tests", "asks for a raise to $8.00", "$4.71", "33m ago"), (OKM, "", "Empty state when an export is empty", "pull request #529, checks run", "$0.49", "41m ago"),
            (OKM, "", "Sort exports by date", "pull request #523, ready to merge", "Claude Max", "1h ago"), (OKM, "", "Fix the date picker", "merged at 09:41", "Claude Max", "7h ago"), (OKM, "", "Focus ring on the filter buttons", "merged yesterday", "ChatGPT Pro", "yesterday")]
    lst = wcard("Its runs", runs_(rows), id_="p-wahc-runs", end='<a class="link" href="#">All 41</a>')
    line = wcard("In line", lines_act([(sm("chain"), "New checkout tests<small>after web#415, which needs you</small>", btn("Cancel", "ghost"))]) + acts(btn("Start it on an issue", "", "plus")), id_="p-wahc-line")
    gets = wcard("What its jobs get", lines_act([(sm("done"), "mini1<small>as this automation says</small>", btn("Open it", "ghost")), (mark("fix"), "mini2<small>an older job image, 5.6.0</small>", btn("Upgrade it", ""))]), id_="p-wahc-gets", end='<a class="link" href="#">All 8 kinds</a>')
    rest = ways("p-wahc-rest", [("pr", "Merging, and its record", "12 of 10 agreed"), ("clock", "Schedule and Fire now", "only on a schedule"), ("info", "Before you change it", "what a job in line keeps"), ("terminal", "Prepare a sandbox", "as this automation"), ("cancel", "Delete it", "its lines can be pasted back")])
    H = "WorkAutomationHistory"
    return calm("Automations", "Fix frontend issues", f'{ptag("web")} When an issue is labelled pi:frontend, pi fixes it.', day + f'<div class="nt"><div class="nt-l">{lst}</div><div class="nt-l">{line}{gets}</div></div>' + rest, crumbs=("Automations",), tabs=views(["Overview", "Tasks", "Edit", "Merging", "History"], "History", "Automation views"), end=onoff("Fix frontend issues") + btn("Edit", "", "edit", sm=False),
                below="".join(part(H, "p-wah-" + i, "p-wahc-" + n) for i, n in [("fire", "fire"), ("gets", "all"), ("gets-states", "gstates"), ("gets-refused", "grefused"), ("schedule", "schedule"), ("fire-now", "firenow"), ("fire-confirm", "fireconf"), ("health", "health"), ("other", "other"), ("elsewhere", "else"), ("merge", "merge"), ("before", "before"), ("delete", "delete"), ("delete-confirm", "delconf"), ("back", "back"), ("viewer", "viewer"), ("agent", "agent"), ("states", "states")]))


# ---------------------------------------------------------------- Knowledge
def knowledge_calm():
    q = lambda t, a, w, *b: f'<li><span class="kn-q">{t}</span><p>{a}</p><small>{w}</small><div class="tk__acts">{"".join(b)}</div></li>'
    prop = wcard("pi proposes 2 notes", '<ul class="knw" data-ask>' + q("How are the export tests seeded?", "Run npm run seed:export before the tests.", "from a run on api, 2 hours ago. It rests on scripts/seed.ts", btn("Adopt", "answer", "done"), btn("Edit, then adopt", ""), btn("Dismiss", "ghost")) +
                 q("Who answers a billing question first?", "The person on the support rota.", "from triage, yesterday. It rests on no file", btn("Adopt", "", "done"), btn("Edit, then adopt", "ghost"), btn("Dismiss", "ghost")) + "</ul>", id_="p-wkn-prop", sub="nothing reads them until you adopt one")
    again = wcard("Is this still true?", lines_act([(sm("rerun"), "API changes go into docs/changes.md<small>README.md changed since. No run reads it until you agree.</small>", btn("Agree again", "", "done")), (sm("clock"), "Staging is at staging.acme.dev<small>adopted 90 days ago</small>", btn("Agree again", "", "done"))]), id_="p-wkn-again")
    know = wcard("What pi knows", bars([("Which command runs the export tests?", 6 / 6, "6", "npm run test:export", ""), ("Where do API changes get documented?", 3 / 6, "3", "docs/changes.md, held back", "wait"), ("Which Node version?", 2 / 6, "2", "22, from .nvmrc", ""), ("Staging URL", 0, "0", "held back", "wait")], "", "How often each answer was used"), id_="p-wkn-know", sub="and how often it helped", end=btn("Add an answer", "", "plus"))
    kept = wcard("Settled for all of api", says_([("done", "Do we charge per API key or per account?", "per API key, by sam"), ("done", "May the export leave out deleted rows?", "yes, always, by ops")]), id_="p-wkn-kept", sub="pi asks these no more")
    rest = ways("p-wkn-rest", [("shield", "What the council reads", "2 notes"), ("folder", "Every answer", "with the files it rests on")])
    K = "WorkKnowledge"
    return calm("api", "What api knows", "", prop + f'<div class="nt nt--even"><div class="nt-l">{again}{kept}</div><div class="nt-l">{know}</div></div>' + rest, crumbs=("Projects", "api"), tabs=views(PROJECT_TABS, "Knowledge", "Project views"),
                below="".join(part(K, "p-wk-" + i, "p-wkn-" + n) for i, n in [("answers", "all"), ("form", "form"), ("reconfirm", "reconf"), ("proposed", "props"), ("kept", "keptall"), ("council", "council"), ("states", "states")]))


# ---------------------------------------------------------------- Zero touch
def zero_calm():
    score = wcard("How often a run needed a person", '<ul class="spk spk--1">' + spark("Runs that needed one", [24, 25, 23, 22, 21, 20, 19, 18], "18%", "24% before", "24, 25, 23, 22, 21, 20, 19, 18") + "</ul>" + '<p class="rn-p"><b>38</b> of 214 runs, and the goal is under 5%</p>', id_="p-wzc-score", end=seg_(["7 days", "30 days", "90 days"], 1, "Range"))
    ask = wcard("The question they keep asking", '<p class="pg-say">Which command runs the export tests?</p><p class="kn-w">6 runs of api asked it. pi wrote one line for the instructions of Fix api issues:</p><blockquote class="kn-b">Run the export tests with npm run test:export. npm test skips them.</blockquote><p class="kn-w">On 5 kept runs, 4 finished without asking.</p>' + acts(btn("Add to instructions", "answer", "done"), btn("Edit first", ""), btn("Try on kept runs", "", "rerun"), btn("Not now", "ghost")), id_="p-wzc-ask", end='<a class="link" href="#">2 more questions</a>')
    proj = wcard("By project", bars([(ptag("billing"), 32 / 32, "32%", "up 4 points", "bad"), (ptag("api"), 20 / 32, "20%", "down 13", ""), (ptag("web"), 16 / 32, "16%", "down 8", ""), (ptag("ops"), 3 / 32, "3%", "under the goal", "ok")], " bz--s", "Share of runs that needed a person, by project"), id_="p-wzc-proj", end='<a class="link" href="#">All 5</a>')
    why = wcard("Why they needed one", bars([("Questions", 1, "17", "", "you"), ("Failed, then run again", 7 / 17, "7", "", ""), ("Approvals", 5 / 17, "5", "", ""), ("Setup was wrong", 5 / 17, "5", "", ""), ("Steered", 3 / 17, "3", "", ""), ("Cancelled", 1 / 17, "1", "", "")], " bz--s", "What a person did"), id_="p-wzc-why")
    did = lambda t, a, b, w, k: f'<li><a href="#"><span>{t}<small>{w}</small></span><span class="fx"><i>{a}</i>{ic("chev-r", "ic ic--sm")}<i class="fx--{k}">{b}</i></span></a></li>'
    fix = wcard("Did the last fixes help?", '<ul class="cl cl--say">' + did("Which package manager", 5, 0, "web, since 24 Nov", "ok") + did("A secret it could not read", 4, 0, "billing, 4 of 10 runs so far", "ok") + did("Staging URL", 3, 3, "api, since 2 Dec. No change", "no") + "</ul>" + acts(btn("Undo the last one", "", "rerun")), id_="p-wzc-fix", sub="times asked, before and after")
    Z = "WorkZeroTouch"
    return calm("Runs", "Zero touch", "", ask + f'<div class="nt nt--even"><div class="nt-l">{score}{fix}</div><div class="nt-l">{proj}{why}</div></div>', crumbs=("System", "Runs"), tabs=views(RUNS_TABS, "Zero touch", "Runs views"),
                below="".join(part(Z, "p-wzt-" + i, "p-wzc-" + n) for i, n in [("numbers", "nums"), ("asks", "asks"), ("projects", "projs"), ("fixed", "fixed"), ("rules", "rules")]))


# ---------------------------------------------------------------- Network
FIND_SITE = '<input class="wf-box wf-box--sm" type="search" aria-label="Find a site" placeholder="Find a site">'


def site_line(host, who, runs, act, under="", most=12):
    """A site that was closed: who missed it, in how many runs, and its button. What the button opens stands under the line, as wide as the part (#1875)."""
    return (f'<li><a href="#"><span class="bz-n">{host}<small>{who}</small></span><svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="bz-f" width="{runs / most * 100:.0f}%" height="10" rx="5"/></svg><b>{runs}</b></a>{act}'
            f'{f"<div class={chr(34)}bz-o{chr(34)}>{under}</div>" if under else ""}</li>')


def whom(rows, on=0):
    """For whom a site opens: each a choice, the usual one picked."""
    return '<ul class="ops ops--2">' + "".join(f'<li><label class="op{" op--on" if i == on else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{n}</b><small>{w}</small></span></label></li>' for i, (n, w) in enumerate(rows)) + "</ul>"


def only_says(rows):
    """Lines that open nothing, so they have no arrow. rows: icon, what, its words"""
    return '<ul class="cl cl--say pln">' + "".join(f"<li><span>{sm(i)}<span>{t}<small>{w}</small></span></span></li>" for i, t, w in rows) + "</ul>"


def network_calm():
    ref = wcard("Refused in the last 7 days", '<ul class="bz bz--a">' + site_line("parcels.example", "Show when a parcel arrives waits for it", 2, btn("Allow…", "")) + site_line("fonts.googleapis.com", "Check the pages", 12, btn("Allow…", "")) +
                site_line("registry.yarnpkg.com", "Fix frontend issues", 6, btn("Allow…", "")) + site_line("pypi.org", "started by a person in docs", 2, btn("Allow…", "")) + "</ul>" +
                '<div class="flt"><a class="cl-more" href="#">2 more</a><a class="cl-more" href="#">3 are open by now, 2 you block</a></div>', id_="p-wnc-ref", sub="by how many runs missed it", end=FIND_SITE + seg_(["All", "By project", "By automation"], 0, "Group by"))
    box = lambda n, t, w, k="": f'<li class="{k}"><a href="#"><b>{n}</b><span>{t}<small>{w}</small></span></a></li>'
    reach = wcard("What a job may reach", '<ol class="rch">' + box("12", "for everyone", "models, GitHub and 10 more") + box("2", "for web", "jsdelivr, unpkg") + box("1", "for Fix frontend issues", "storybook.js.org") + box("1", "blocked", "gist.github.com", "rch--no") + "</ol>", id_="p-wnc-reach", sub="a job of Fix frontend issues", end='<a class="link" href="#">Another automation</a>')
    lists_ = wcard("The lists", '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm(i)}<span>{n}<small>{w}</small></span></a></li>' for i, n, w in [("globe", "Everyone", "12 allowed, 1 blocked"), ("folder", "docs", "any site, since 9 Dec"), ("folder", "web", "2 allowed"), ("folder", "billing", "1 blocked"), ("bolt", "Fix frontend issues", "1 allowed")]) + "</ul>" + acts(btn("Give another its own list", "", "plus")), id_="p-wnc-lists")
    safe = wcard("From outside", '<p class="pg-say">Nothing can connect to a job.</p>' + note("No port is published. Each machine checks this with doctor."), id_="p-wnc-in", end='<a class="link" href="#">How</a>')
    ask = ('<p class="pg-say">Allow registry.yarnpkg.com?</p>' + whom([("For project web", "every automation and task of web"), ("For Fix frontend issues", "its jobs only"), ("For everyone", "every job of every project"), ("Any site, for project web", "pi never asks web for a site again")]) +
           note("What its jobs hold can then be sent there. It opens within 30 seconds, and you can close it again.") + acts(btn("Allow it", "primary"), btn("Block it instead", "ghost"), btn("Open the run", "ghost"), btn("Cancel", "ghost")))
    allow = wcard("Allow… opens this, under its line", '<ul class="bz bz--a">' + site_line("registry.yarnpkg.com", "Fix frontend issues", 6, btn("Allow…", ""), ask) + site_line("pypi.org", "started by a person in docs", 2, btn("Allow…", "")) + "</ul>", id_="p-wnc-allow")
    any_ = wcard("Any site, before it is on", '<p class="pg-say">Let web reach any site?</p>' + only_says([
        ("globe", "Every public site opens, within 30 seconds", "pi never asks web for a site again"), ("key", "What its jobs hold can be sent anywhere", "the GitHub access of acme/web, API_TEST_KEY and DB_URL. Anyone may write an issue there, and pi reads it"),
        ("shield", "These stay shut", "your own network, this machine, and what you block"), ("rerun", "Switch it off at any time", "web&#39;s list is kept, and holds again")]) + acts(btn("Let web reach any site", "primary"), btn("Cancel", "ghost")), id_="p-wnc-any")
    open_ = wcard("docs reaches any site", '<ul class="setl">' + swrow("Any site", "its jobs reach every public site, and pi never asks for one") + '</ul><ol class="rch rch--2">' + box("Any site", "for docs", "on port 443 and 80") + box("1", "blocked", "gist.github.com, and your own network", "rch--no") + "</ol>" +
                  '<h3 class="wf-h3">Reached in 7 days <small class="muted">41 sites, 3 new today</small></h3><ul class="bz bz--a">' + site_line("docs.example.org", "new today", 1, btn("Block…", "ghost"), most=9) + site_line("registry.npmjs.org", "since 9 Dec", 9, btn("Block…", "ghost"), most=9) + '</ul><a class="cl-more" href="#">39 more</a>', id_="p-wnc-open", sub="since 9 Dec, by ops")
    states = wcard("Any site, in every state", tile_row(
        state_tile("fix", "A machine can&#39;t do it yet", "Its proxy is from before this. Jobs of docs keep to the lists there, and the line says so.", btn("Update mini2&#39;s proxy", "")),
        state_tile(None, "An always-on automation", "It has its own list, and this switch does not count for it.", ""),
        state_tile(None, "A name that points into your network", "It stays shut, also with any site on. The refusal says so.", ""),
        state_tile(None, "As a viewer", "That docs reaches any site, and since when. No sites and no switch.", "")), id_="p-wnc-any-states")
    N = "WorkNetwork"
    return calm("Fleet", "Network", "", ref + reach + f'<div class="nt"><div class="nt-l">{lists_}</div><div class="nt-l">{safe}</div></div>', crumbs=("System", "Fleet"), tabs=views(["Machines", "Jobs", "Locks", "Network", "Venues"], "Network", "Fleet views"),
                below=allow + cols2_(any_, open_) + states + "".join(part(N, "p-wnet-" + i, "p-wnc-" + n) for i, n in [("refused", "all"), ("suggest", "suggest"), ("lists", "listall"), ("edit", "edit"), ("reach", "rule"), ("inbound", "inbound"), ("run", "run"), ("ask", "ask"), ("states", "states")]))


# ---------------------------------------------------------------- Watch
def watch_calm():
    box = lambda n, t, w, k="": f'<li class="{k}"><a href="#"><b>{n}</b><span>{t}<small>{w}</small></span></a></li>'
    came = wcard("Today", '<ol class="rch rch--4">' + box("2", "sources send", "the last one 12m ago") + box("24", "held back", "the same thing again", "rch--no") + box("10", "findings", "2 rules let them in") + box("3", "looked into", "4 became an issue, 3 nothing") + "</ol>", id_="p-wwc-today", end=btn("Add a source", "", "plus") + btn("Add a rule", "", "plus"))
    found = wcard("What was found", '<ul class="rn">' + "".join(f'<li><a href="#">{m}<span class="rn-t"><b>{t}</b><small>{w}</small></span><span class="rn-c">{c}</span><span class="rn-a">{a}</span></a></li>' for m, t, w, c, a in [
        (sm("issue"), "search: TimeoutError", "warning, 6 events", "became acme/shop#91", "15:27"), (sm("eye"), "checkout: TimeoutError", "error, 37 events", "pi looked into it", "14:10"), (sm("eye"), "payments: ProviderTimeout", "critical, 112 events", "pi looked into it", "11:31"), (sm("minus"), "checkout: AbortError", "error, 8 events", "nothing to do", "09:02")]) + "</ul>", id_="p-wwc-found", sub="shop-5xx, newest first", end='<a class="link" href="#">Its board</a>')
    rules = wcard("The rules", '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm(i)}<span>{n}<small>{w}</small></span><small>{v}</small></a></li>' for i, n, w, v in [("bolt", "shop-5xx", "from prod-alerts, starts triage-incident", "9 of 12 today"), ("issue", "deploys", "from release-hook, keeps an issue", "1 of 20 today")]) + "</ul>", id_="p-wwc-rules", end='<a class="link" href="#">Sources</a>')
    disp = wcard("Who decides", '<ul class="cl cl--act cl--say" data-ask>' + "".join(f'<li><a href="#">{sm(i)}<span>{n}<small>{w}</small></span></a>{b}</li>' for i, n, w, b in [("eye", "infra-dispatch, in shadow", "8 of 8 decisions, 3 would have started a job", btn("Pause", "ghost", "pause")), ("flows", "release-watch, in steps", "waits until 15:46, or for a release", btn("Pause", "ghost", "pause"))]) + "</ul>" + meterrow("Paid today", "both", .0938 / .12, "$0.09", "$0.12", hold=None) + acts(btn("Add one that learns", "", "plus")), id_="p-wwc-disp", end='<a class="link" href="#">Journal</a>')
    sug = wcard("pi suggests", f'<div data-ask><p class="pg-say">Look at api&#39;s errors an hour after each release</p><p class="kn-w">3 releases this week had errors only after an hour. Read-only, at most $0.10 a run.</p>' + acts(btn("Look at it", "answer"), btn("Not now", "ghost")) + "</div>", id_="p-wwc-sug")
    rest = ways("p-wwc-rest", [("box", "The models that decide", "26 decisions"), ("flows", "Workflows", "1 open"), ("play", "What it may start", "3"), ("issue", "The issue a finding keeps", "4 open"), ("clock", "Its day", "8 of 8 used"), ("info", "How it decides", "")])
    W = "WorkWatchLearn"
    parts = ["sources", "rules", "findings", "finding", "board", "issue", "models", "count", "today", "each", "meet", "journal", "engine", "limits", "learn", "workflows", "steps", "checkpoint", "how", "totals", "may", "started", "suggests", "letstart", "delete", "adopt", "resume", "control", "stopped", "phases", "viewer", "states"]
    NAMES = {"delete": "Delete a source or a rule, before you confirm", "letstart": "Let it start one, before you confirm", "adopt": "A new board, before you adopt it", "resume": "Resume one, before it spends again", "control": "Cancel a workflow, before you confirm"}
    return calm("Automations", "Watch", "", came + f'<div class="nt"><div class="nt-l">{found}{rules}</div><div class="nt-l">{sug}{disp}</div></div>' + rest, crumbs=("Automations",), below="".join(part(W, "p-wwl-" + i, "p-wwc-o-" + i, NAMES.get(i, "")) for i in parts))


ADD_CSS = """
.mg-b:has(.btn + .btn) { grid-template-columns: minmax(0, 1fr) auto auto; }
@media (max-width: 760px) { .mg-b .btn--ghost { padding: 0 10px; gap: 0; font-size: 0; } }
"""  # Add files beside the button of a message field (#1895): one row, and on a phone its icon, with the words for a screen reader
CSS33 = """
.bc { display: flex; gap: 6px; } .bc a { display: grid; grid-template-columns: auto 1fr; gap: 8px 7px; align-items: baseline; min-width: 92px; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; } .bc svg { grid-column: 1 / -1; display: block; } .bc b { font-size: 20px; line-height: 24px; } .bc span { color: var(--ink-muted); } .bc--ok { flex: 24; } .bc--you { flex: 3; } .bc--bad { flex: 3; } .bc--no { flex: 3; } .bc--run { flex: 3; } .bc--ok rect { fill: var(--ok); } .bc--you rect { fill: var(--parked); } .bc--bad rect { fill: var(--failed); } .bc--run rect { fill: var(--running); } .bc--no rect { fill: color-mix(in srgb, var(--ink) 22%, var(--surface)); }
#p-wahc-day .bc--ok { flex: 12; } .rn-p { margin: 12px 0 0; color: var(--ink-muted); font-size: 14px; } .wf-card__h .rn-p { margin: 0; } .rn-p b { color: var(--ink); } .rn-f { margin-bottom: 8px; }
.rn { margin: 0; padding: 0; list-style: none; } .rn li + li { border-top: 1px solid var(--line); } .rn a { display: grid; grid-template-columns: 26px minmax(0, 1fr) 150px 84px; gap: 14px; align-items: center; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .rn .ic, .rn .mk { justify-self: center; } .rn-t { min-width: 0; } .rn-t .wf-ptag { margin-right: 8px; } .rn-t b { font-weight: 650; } .rn-t small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rn-c { font-size: 13.5px; } .rn-a { color: var(--ink-muted); font-size: 13px; text-align: right; }
.bz { display: grid; margin: 0; padding: 0; list-style: none; } .bz li + li { border-top: 1px solid var(--line); } .bz a:not(.btn) { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) 40px; gap: 16px; align-items: center; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .bz small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .bz b { text-align: right; } .bz svg { display: block; } .bz-t { fill: var(--surface-3); } .bz-f { fill: var(--running); } .bz-f--wait { fill: var(--attention); } .bz-f--bad { fill: var(--failed); } .bz-f--ok { fill: var(--ok); } .bz-f--you { fill: var(--parked); }
.bz--s li + li { border-top: 0; } .bz--s a:not(.btn) { grid-template-columns: 170px minmax(0, 1fr) 44px; padding: 6px 0; } .bz--s .bz-n { display: flex; align-items: center; gap: 10px; } .bz--s small { white-space: nowrap; } .bz--a li { display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 18px; align-items: center; } .bz--a .btn { justify-self: end; }
.lvd { display: grid; margin: 0; padding: 0 0 8px; border-radius: 14px; background: var(--surface-2); font: 12.5px/22px var(--font-mono); overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; } .lvd span { padding: 1px 14px; } .lvd-h.lvd-h { padding: 8px 14px; color: var(--ink-muted); } .lvd-m { background: var(--failed-tint); } .lvd-p { background: var(--ok-tint); } #p-wrlc-live .mg-b { margin-top: 6px; }
.knw { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; } .knw li { display: grid; gap: 4px; align-content: start; padding: 18px 20px; border-radius: 18px; background: var(--parked-tint); } .kn-q { color: var(--ink-muted); font-size: 14px; line-height: 20px; } .knw p { margin: 0; font-size: 17px; line-height: 24px; font-weight: 700; } .knw small { color: var(--ink-muted); font-size: 13px; line-height: 18px; } .knw .tk__acts { margin-top: 10px; } .kn-b { margin: 0 0 12px; padding: 14px 18px; border-radius: 14px; background: var(--surface-2); font-size: 15.5px; line-height: 23px; font-weight: 600; }
.fx { display: inline-flex; align-items: center; gap: 6px; } .fx i { display: inline-flex; align-items: center; justify-content: center; width: 30px; height: 30px; border-radius: 10px; background: var(--surface-3); color: var(--ink); font-style: normal; font-weight: 700; font-size: 14px; } .fx .fx--ok { background: var(--ok); color: var(--surface); } .fx .fx--no { background: var(--attention-tint); color: var(--attention-ink); } .spk.spk--1 a { grid-template-columns: 96px minmax(0, 1fr) 104px; }
.rch { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 30px; margin: 2px 0 0; padding: 0; list-style: none; } .rch li { position: relative; } .rch a { display: grid; gap: 4px; height: 100%; padding: 14px 16px; border-radius: 16px; background: var(--running-tint); color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .rch b { font-size: 26px; line-height: 30px; font-weight: 800; } .rch small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rch li:not(:last-child)::after { content: "+"; position: absolute; right: -21px; top: 50%; margin-top: -12px; color: var(--ink-muted); font-size: 18px; line-height: 24px; font-weight: 700; } .rch li:nth-last-child(2)::after { content: "\\2212"; } .rch .rch--no a { background: var(--surface-3); } .rch--4 li:not(:last-child)::after, .rch--4 li:nth-last-child(2)::after { content: "\\203A"; font-size: 22px; }
@media (max-width: 760px) { .bc { flex-wrap: wrap; } .bc a { min-width: 0; flex: 1 1 28%; } .bc .bc--ok { flex: 1 1 100%; } .rn a { grid-template-columns: 26px minmax(0, 1fr) auto; } .rn-c { display: none; } .bz a:not(.btn) { grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) 34px; gap: 12px; } .bz--s a:not(.btn) { grid-template-columns: 150px minmax(0, 1fr) 40px; } .bz--a li { grid-template-columns: minmax(0, 1fr); gap: 0; padding-bottom: 10px; } .bz--a .btn { justify-self: start; } .knw { grid-template-columns: minmax(0, 1fr); } .rch { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; } .rch li::after { display: none; } .rn-f .seg { max-width: 100%; overflow-x: auto; } }
"""
# Network alone (#1875, #1876): what opens under a line, the search, and the project that reaches any site.
NET_CSS = """
.bz--a .bz-o { grid-column: 1 / -1; margin: 4px 0 16px; padding: 18px 20px; border-radius: 18px; background: var(--surface-2); } .bz-o .pg-say { margin-bottom: 14px; } .bz-o .btn { justify-self: auto; } .bz-o .ops li { display: block; margin: 0; padding: 0; border: 0; } .bz-o .tk__acts { margin-top: 12px; } .bz-o .op { background: var(--surface); } #p-wnc-ref .wf-card__end { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; } #p-wnc-ref .wf-box[type=search] { width: 190px; }
.ops--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); margin-bottom: 12px; } .ops--2 .op { height: 100%; } .ops--2 .op--on.op--on { box-shadow: inset 0 0 0 2px var(--ink); } .ops--2 .op--on .op__r { box-shadow: inset 0 0 0 5.5px var(--ink); } #p-wnc-open .setl { margin-bottom: 14px; } #p-wnc-open .rch { margin-bottom: 18px; } .rch.rch--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .rch--2 b { white-space: nowrap; }
#p-wnc-any .pln li > span { display: grid; grid-template-columns: 24px minmax(0, 1fr); gap: 12px; padding: 10px 0; } #p-wnc-any .pln li > span > .ic { justify-self: center; margin-top: 3px; } #p-wnc-any .pln li > span > span { font-size: 14.5px; line-height: 20px; font-weight: 600; } #p-wnc-any .pln small { display: block; font-weight: 450; } #p-wnc-any .tk__acts { margin-top: 14px; }
@media (max-width: 760px) { .bz--a .bz-o { padding: 16px; } .ops--2 { grid-template-columns: minmax(0, 1fr); } #p-wnc-ref .wf-card__end { flex: 1 1 100%; margin: 0; } #p-wnc-ref .wf-box[type=search] { width: 100%; } }
"""
CARDS33 = [("WorkRunsCalm", 3400, 1440, "Runs, calm: what became of them, and each run on a line", "Runs, calm", runs_calm),
           ("WorkRunLiveCalm", 6400, 1440, "A run at work, calm: when it is done, what pi does now, and what it changed", "A run at work, calm", live_calm),
           ("WorkAutomationHistoryCalm", 7200, 1440, "An automation's History, calm: its runs, what waits, and what its jobs get", "An automation's History, calm", history_calm),
           ("WorkKnowledgeCalm", 4200, 1440, "What a project knows, calm: what pi proposes, what to look at again, and what helps", "What a project knows, calm", knowledge_calm),
           ("WorkZeroTouchCalm", 4600, 1440, "Zero touch, calm: the question runs keep asking, and whether fixes help", "Zero touch, calm", zero_calm),
           ("WorkNetworkCalm", 5000, 1440, "Network, calm: what was refused, and what a job may reach", "Network, calm", network_calm),
           ("WorkWatchCalm", 12000, 1440, "Watch, calm: what came in, what was found, and who decides", "Watch, calm", watch_calm)]
WATCH_BUILT = ("**Built (#1711), by the rules of #1675**, at `/automation/watch`; `/automation/dispatchers` with no dispatcher named leads to Who decides on it. It took the place of the card of #1359. "
               "Where the console differs: a rule's board keeps `/automation/watch/board`, and one dispatcher `/automation/dispatchers?id=`, each a page of its own that the lines here open; a rule opens under its own line, and the sources at the foot of the rules; what was paid today has a row of its own; "
               "what became of a day's findings counts all of its rules; a viewer reads no word a person wrote for a dispatcher.")

HISTORY_BUILT = ("**Built (#1710), by the rules of #1675**, at `/automation/triggers/<row>/history`. It took the place of the card of #1359. "
                 "Where the console differs: Start it on an issue opens on its line; a deleted automation's lines are pasted back at `/automation/triggers/new?starts=json`; a machine that differs says so in words, and its page and Settings, Updates hold what puts it right, with no button for it here; what an agent token may do is in its policy, not on this page.")

GUIDES33 = lambda: {
    'WorkRunsCalm': rd('Runs, calm: did the last runs go well?',
       '- **The last 24 hours** is one bar: completed, ask you, failed, refused. A part narrows the list to it. Paid stands beside it.\n- **Every run** is a line: what became of it as a mark, its project and task, how long and what it cost, and when. A reason stands under the task in plain words.\n- **The filters** stand over the list. More filters has the forge, the reason, the flow, the machine, the venue and the model.\n- **The rest of it**: outcomes, what runs keep asking, the timeline, kept pages and sandboxes, goals over several repositories.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkRunsCalm'), 'As before: every attempt with its reason, its cost and its filters, and the questions runs keep asking.',
       'Seven columns and nine filters stood before the first run.' + '\n\n' + BOUND, BCD("WorkRuns", 1713, "The counts are of the last 24 hours.")),
    'WorkRunLiveCalm': rd('A run at work, calm: what does pi do now, and when is it done?',
       '- **Done in about 1 hour** leads (#1699), with the steps its skill declares: done, now and to come, each with its time.\n- **What pi does now** is its story, a line for each thing, growing at the end. Hold stops it from moving. The box under it sends pi a message, and says when it was read (#1603).\n- **Changed so far**: the lines it changed, as a difference. **What it uses**: turns and cost against their limits, its model, its machine.\n- **The rest of it**: its task, its automation, what the agent could read, what it loaded, recovery, and following it from your own pi.\n- **Recovery** says on which machine an attempt was lost, and that it goes on there once that machine is back. A run never goes on on another machine.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkRunLiveCalm'), 'As before: the live progress key, the live transcript, the spend so far and the inbox. New here: the changed lines, from the edits in its live transcript. The time is from the last 20 runs like it (#1699), and with fewer than five the step it is on leads.',
       'The counts stood large and what pi does stood small.' + '\n\n' + BOUND, BCD("WorkRunLive and WorkRunActions", 1713, "When it is done came with #1699. The old parts keep their names and open from The rest of it.")),
    'WorkAutomationHistoryCalm': rd("An automation's History, calm: how did its runs go, and will the next one?",
       '- **The last 24 hours** and **Its runs**, as Runs draws them, for this automation alone.\n- **In line**: what waits and for what, with Cancel. Start it on an issue makes a task for it, and a schedule has Fire now there.\n- **What its jobs get**: a line for each machine, that says whether a job there gets what the automation says. All 8 kinds opens the table.\n- **The rest of it**: merging and its record, schedule and Fire now, what a job in line keeps when you change it, a sandbox, and Delete.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkAutomationHistoryCalm'), 'The run records, the queue and each machine\'s last doctor run (#1359).',
       'The table of what each machine gives took more room than the runs.' + '\n\n' + BOUND, HISTORY_BUILT),
    'WorkKnowledgeCalm': rd('What a project knows, calm: what does pi want to write down, and is what it knows still true?',
       '- **pi proposes 2 notes** leads: the question, the answer, where it comes from, and Adopt, Edit, then adopt, or Dismiss. Nothing reads a note before that.\n- **Is this still true?** has the answers whose file changed or whose date passed. They are held back until you agree again.\n- **What pi knows**: each answer with how often it was used as a bar. Yellow is held back.\n- **Settled for all of api**: what pi asks no more in this project (#1568).\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkKnowledgeCalm'), 'What the page had on 28 December 2026.',
       'The answers stood first as a table of hashes and dates. What needs a person stood on the third screen.' + '\n\n' + BUILT_BOUND, ("**Built (#1708), by the rules of #1675**, at `/projects/<id>/knowledge`. It took the place of WorkKnowledge. As built, every answer with the files it rests on, and what the council reads, open under The rest of it.")),
    'WorkZeroTouchCalm': rd('Zero touch, calm: what do runs keep asking, and did the last fix help?',
       '- **The question they keep asking** leads, with the line pi wrote for the instructions and what it did on runs that were kept. Add to instructions opens its preview.\n- **How often a run needed a person** by week, against the goal.\n- **By project** and **Why they needed one**: a bar each, the longest first.\n- **Did the last fixes help?** The times it was asked before and after, side by side, with Undo.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkZeroTouchCalm'), 'As before: the runs that needed a person, why, the goal, and each fix with the times it was asked before and after.',
       'Eight numbers stood before the one thing to do.' + '\n\n' + BOUND, BCD("WorkZeroTouch", 1713, "There is no Not now: nothing keeps that a question was put off.")),
    'WorkNetworkCalm': rd('Network, calm: what did pi try to reach and could not, and what may it reach?',
       "- **Refused in the last 7 days** has only what is still closed: a line for each site, whoever asked for it. First what a task or a To do waits for, then the one that most runs missed. Requests are not counted here, since one page asks for the same site every minute.\n"
       "- **What is open by now, and what you block**, is a count at the foot. It opens the full list.\n"
       "- **Find a site** searches every site of the 7 days, by any part of its name.\n"
       "- **Allow…** opens right under its line, as wide as the part, and the line stays as it is (#1875). It asks for whom, with the project picked: the next automation of it would meet the same site. Then one button. In the full list it opens the same way, under its row.\n"
       "- **The automation** is the one that queued the run, also when a review started it.\n"
       "- **Any site, for a project (#1876)**, is the last choice there, and a switch in the project's Settings. Its preview names what the project's jobs hold, whether anyone may write its issues, and what stays shut.\n"
       "- **While it is on**, the list of that project says any site and since when. It opens the switch, what stays shut, and which sites its runs reached, the new ones first, each with Block.\n"
       "- **What a job may reach** is a sum: everyone's hosts, and its project's, and its automation's, without what is blocked.\n"
       "- **The lists**, each with how many it allows and blocks.\n- **From outside** says that nothing can connect to a job.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkNetworkCalm'), "As before: what each machine's proxy refused, tied to a run and counted for 7 days, and the lists of everyone, each project and each automation. New: the sites that a project with any site reached, by name and day, and that a name which points into a private network is refused.",
       'Each refused host had six buttons open. They are one now, and the choice opens. The owner, 1 Jan, who came for two sites: bad design here. The menu stood in the column of its button, three sites that were open led the list, and the two he looked for were among 551 more. The same day: everything has to be really easy, and any site should be allowed for some projects.' + '\n\n' + BOUND, BCD('WorkNetwork', 1714, "The hosts one run was refused stand on that run's page, and the hosts pi asks to reach stand in its request. #1875 built the list of what is still closed, its search, and Allow under its line. **Not built yet: #1876**, any site for a project.")),
    'WorkWatchCalm': rd('Watch, calm: what came in, and what did pi do with it?',
       '- **Today** is a line of four numbers: sources that send, what was held back, what was found, and what became of it.\n- **What was found**: the findings of one rule, each with its events and what came of it.\n- **The rules**: from which source, what it starts, and how much of its day is used.\n- **Who decides** (#1268): each dispatcher with what it did, Pause, and what it paid.\n- **pi suggests** an automation when it sees a reason, at most one.\n- **The rest of it**: the models that decide, workflows, what it may start, the issue a finding keeps, its day, how it decides.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkWatchCalm'), "The watch store's sources, rules, findings and boards (#1359), and the dispatchers' counts, journal, workflows and starts (#776, #1097, #1268).",
       'Two pages with 32 parts. Most of them say how it works, and that opens from a line now.' + '\n\n' + BOUND, WATCH_BUILT),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS33:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), ALL_CSS + CSS33 + (NET_CSS if name == "WorkNetworkCalm" else "") + (ADD_CSS if name == "WorkRunLiveCalm" else ""))
    for name, text in GUIDES33().items():
        readme(name, text)
    print("work first, the other pages that were left, calm, written")
