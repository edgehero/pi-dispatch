"""The pages behind Fleet, Runs and Settings, and the Assistant, calm (#1675), 28 Dec.

They were over the limits too, so they are drawn like the others: Jobs, Locks, Venues, Sandboxes, Connections, the Assistant, Add a
machine, Upgrade, and a machine's Settings. WorkMap is no page of the console: it explains the pages to who builds them."""
from gen_work33 import *

FLEET_TABS = ["Machines", "Jobs", "Locks", "Network", "Venues"]
li_ = lambda i, n, w, v="": f'<li><a href="#">{i if i.startswith("<") else sm(i)}<span>{n}<small>{w}</small></span>{f"<small>{v}</small>" if v else ""}</a></li>'
say_l = lambda rows: '<ul class="cl cl--say">' + "".join(li_(*r) for r in rows) + "</ul>"


def below(card, prefix, rows, new):
    return "".join(part(card, prefix + i, f"{new}{n}", t) for i, n, t in ((r + ("",))[:3] for r in rows))


# ---------------------------------------------------------------- Fleet > Jobs
def jobs_calm():
    run = wcard("Running", '<ul class="jb">' + "".join(f'<li><a href="#"><span class="jb-t">{ptag(p)}<b>{t}</b></span><span class="jb-w">{w}</span><span class="jb-m">{m}</span></a>{btn("Cancel", "ghost")}</li>' for p, t, w, m in [
        ("web", "Date format for exports", "step 3 of 5, changes the code", "mini1, 14m"), ("api", "Clear error for expired keys", "round 1 of 3, turn 4 of 30", "mini2, 3m"), ("api", "Rate limit docs page", "its council votes, 1 of 3", "mini1, 40s"), ("billing", "Usage metering", "", "build3, 41m")]) +
                f'<li class="jb--held"><a href="#"><span class="jb-t"><b>A job that ended</b></span><span class="jb-w">holds its slot</span><span class="jb-m">build3, 9m</span></a>{btn("Free the slot", "")}</li></ul>', id_="p-wjc-run", sub="4, and 1 slot held")
    held = wcard("Held", lines_act([(sm("clock"), f'{ptag("api")} Rate limit docs page<small>waits for jira, 6 hours. It could not tell once</small>', btn("Start now", "", "play")), (sm("clock"), f'{ptag("web")} New checkout tests<small>until 07:00 UTC, and until its checks are green</small>', btn("Start now", "", "play")),
                 (sm("hourglass"), "5 more wait for something else<small>a limit, a model, another run</small>", btn("Clear cooldown", "ghost"))]), id_="p-wjc-held", sub="longest first", end=btn("Cancel all held", "ghost"))
    bad = wcard("Failed", lines_act([(mark("fix"), "The job image is missing on build3<small>gh-5d10, tried 3 times. It never started</small>", btn("Retry", "", "rerun")), (mark("fix"), "web#511 changed since<small>gh-2b07. A retry could undo that work</small>", btn("Remove", "ghost"))]), id_="p-wjc-bad", sub="2", end='<a class="link" href="#">Several at once</a>')
    q = lambda n, w, r, k, b: f'<li><a href="#"><b>{n}</b><span class="sq" aria-hidden="true">{"<i class=sq--run></i>" * r}{"<i class=sq--free></i>" * w}</span><small>{k}</small></a>{b}</li>'
    lines_ = wcard("Queues", '<ul class="mrow mrow--b">' + q("shared", 0, 0, "12 delayed, 3 held", btn("Pause", "ghost", "pause")) + q("build3", 1, 1, "1 at work, 1 waits", btn("Pause", "ghost", "pause")) + q("mini1", 0, 2, "2 at work", btn("Pause", "ghost", "pause")) + q("mini2", 1, 1, "paused, 1 waits", btn("Resume", "", "play")) + "</ul>", id_="p-wjc-queues", end='<a class="link" href="#">In numbers</a>')
    sched = wcard("Schedules", say_l([("clock", "Tidy the site folder", "next at 03:00 UTC"), (mark("fix"), "Docs nightly", "refused every night: its limit is above docs's day"), ("clock", "api roadmap", "next at 06:00 UTC"), ("clock", "Weekly report", "next Mon at 06:00 UTC")]), id_="p-wjc-sched")
    return calm("Fleet", "Jobs", "", run + f'<div class="nt"><div class="nt-l">{held}{bad}</div><div class="nt-l">{lines_}{sched}</div></div>', crumbs=("System", "Fleet"), tabs=views(FLEET_TABS, "Jobs", "Fleet views"), end=btn("Pause everything", "", "pause", sm=False),
                below=below("WorkJobs", "p-wj-", [("active", "active", "Running, as a table"), ("queues", "qall", "Queues, in numbers"), ("held", "hall", "Everything held or delayed"), ("failed", "fall", "Failed, with every way on"), ("change", "change"), ("bulk", "bulk"), ("pause", "pause"), ("resume", "resume"), ("sched", "schedall", "Schedules, in full"), ("states", "states")], "p-wjc-"))


# ---------------------------------------------------------------- Fleet > Locks
def locks_calm():
    job = lambda k, t, w: f'<span class="lk-j lk-j--{k}"><b>{t}</b><small>{w}</small></span>'
    row = lambda name, who, h, waits, b: f'<li><div class="lk-n"><a href="#"><b>{name}</b></a><small>{who}</small></div><div class="lk-r">{h}{"".join(waits)}</div><div class="lk-b">{b}</div></li>'
    lst = wcard("Who holds what", '<ul class="lk">' + row("staging-stack", "Deploy web, Deploy api", job("run", "web#540", "holds it, 41m"), [job("wait", "api#170", "waits 38m"), job("wait", "web#541", "waits 12m")], btn("Open the holder", "ghost", "chev-r")) +
                row("billing-db", "Migrate the billing database", job("you", "billing#264", "waits for your answer"), [job("wait", "billing#270", "waits 20m"), job("wait", "billing#271", "waits 5m")], btn("Answer", "answer", "comment") + btn("Free it now", "ghost")) +
                row("dev-board", "Bench tests", job("free", "free", "the next one starts at once"), [], "") + "</ul>", id_="p-wlc-list", sub="the oldest goes next")
    asks = wcard("billing-db waits for you", '<div data-ask><p class="pg-say">Does the old meter table go?</p><p class="kn-w">pi keeps the lock for 6 more minutes. Then it lets go, and your answer starts a new run.</p>' + acts(btn("Answer", "answer", "comment"), btn("Free it now", "")) + "</div>", id_="p-wlc-asks")
    how = wcard("How a lock works", sets([("Set on", "an automation", 0), ("A job waits at most", "2 hours", 0), ("While it asks you", "15 minutes", 0), ("A job that waits", "takes no slot", 0)]), id_="p-wlc-how")
    return calm("Fleet", "Locks", "", asks + lst + how, crumbs=("System", "Fleet"), tabs=views(FLEET_TABS, "Locks", "Fleet views"),
                below=below("WorkLocks", "p-wlk-", [("list", "all", "The locks, as a table"), ("line", "line"), ("held", "held"), ("asks", "waits"), ("how", "set"), ("states", "states")], "p-wlc-"))


# ---------------------------------------------------------------- Fleet > Venues
def venues_calm():
    yes, no, part_ = '<i class="vn-y">' + ic("done", "ic ic--sm") + '</i><span class="sr">yes</span>', '<i class="vn-n">' + ic("minus", "ic ic--sm") + '</i><span class="sr">no</span>', '<i class="vn-half">' + ic("info", "ic ic--sm") + '</i><span class="sr">with a newer image</span>'
    V = [("local", "Docker", "mini1, mini2", [yes, yes, yes, yes, no]), ("podman", "rootless Podman", "build3", [yes, yes, yes, yes, no]), ("openshell", "NVIDIA OpenShell", "mini2", [part_, part_, no, no, yes]), ("openshell-bind", "OpenShell, for folders", "mini2", [part_, part_, no, no, yes])]
    can = ["Follow it live", "Message pi", "Go on after a crash", "Open its sandbox", "Keys stay outside the job"]
    tab = '<div class="vn" role="table" aria-label="What each venue can do"><div role="row" class="vn-h"><span role="columnheader"></span>' + "".join(f'<span role="columnheader">{c}</span>' for c in can) + "</div>" + "".join(f'<div role="row"><span role="rowheader"><a href="#"><b>{n}</b></a><small>{w}</small><small>{m}</small></span>' + "".join(f'<span role="cell"><em>{can[i]}</em>{x}</span>' for i, x in enumerate(cs)) + "</div>" for n, w, m, cs in V) + "</div>"
    lst = wcard("Where a job can run", tab, id_="p-wvc-list", sub="4 venues on 3 machines", end='<a class="link" href="#">All 14 promises</a>')
    ask = wcard("What a machine asks for", say_l([("shield", "build3", "the network has to be enforced, so openshell can't run there"), ("done", "mini1, mini2", "ask for nothing")]), id_="p-wvc-floors")
    gate = wcard("OpenShell", say_l([("done", "mini2", "its gateway runs on mini2 itself")]) + note("A gateway on another machine is refused."), id_="p-wvc-gate", end='<a class="link" href="#">Set it up</a>')
    return calm("Fleet", "Venues", "", lst + cols2_(ask, gate), crumbs=("System", "Fleet"), tabs=views(FLEET_TABS, "Venues", "Fleet views"),
                below=below("WorkVenues", "p-wvn-", [("list", "all", "The venues, as a table"), ("compare", "compare"), ("one", "one"), ("serves", "serves"), ("floors", "fl"), ("gateway", "gw"), ("states", "states")], "p-wvc-"))


# ---------------------------------------------------------------- Runs > Sandboxes
def boxes_calm():
    open_ = wcard("Open now", lines_act([(sm("terminal"), "Sort exports by date<small>on mini1. ops opened it 12m ago, sam drives</small>", btn("Attach", "", "terminal") + btn("Watch", "ghost", "eye")), (sm("terminal"), "Round refunds to the cent<small>on build3. ops opened it 2h ago</small>", btn("Attach", "", "terminal") + btn("End", "ghost"))]), id_="p-wsbc-open", sub="2")
    kept = wcard("Kept", lines_act([(sm("box"), "Sort exports by date<small>mini1, until 18:00, 6h left</small>", btn("Open in Terminal", "", "terminal")), (sm("box"), "Bump the SDK pin<small>mini1, pinned until tomorrow 09:00</small>", btn("Open in Terminal", "", "terminal")), (sm("hourglass"), "One you prepared<small>build3, past its time</small>", btn("Pin it", "")), (sm("minus"), "Cursor pagination<small>build3, on openshell, which has no shell</small>", btn("Why", "ghost"))]), id_="p-wsbc-kept", sub="4", end='<a class="link" href="#">In full</a>')
    fresh = wcard("A fresh one", '<div class="ew-f">' + '<label class="field"><span class="field__label">Repository</span><select class="select" aria-label="Repository"><option>acme/web</option></select></label><label class="field"><span class="field__label">As the jobs of</span><select class="select" aria-label="As the jobs of"><option>Fix frontend issues</option></select></label>'
                  '<label class="field"><span class="field__label">Start from</span><input class="input" type="text" value="HEAD"></label><label class="field"><span class="field__label">Machine</span><select class="select" aria-label="Machine"><option>mini1, local</option></select></label></div>' + acts(btn("Prepare it", "primary", "plus")), id_="p-wsbc-fresh")
    wait = wcard("Waiting for your answer", say_l([(mark("ask"), "Export limit: per API key or per account?", "keeps its place for 23h 34m"), (mark("ask"), "Deploy to staging: now?", "holds a lock, for 12 more minutes")]), id_="p-wsbc-wait")
    rest = ways("p-wsbc-rest", [("terminal", "Install the opener", "once, on your computer"), ("globe", "Open it in the browser", "through the gateway"), ("plug", "How each machine is reached", "3")])
    return calm("Runs", "Sandboxes", "", open_ + f'<div class="nt"><div class="nt-l">{kept}</div><div class="nt-l">{wait}{fresh}</div></div>' + rest, crumbs=("System", "Runs"), tabs=views(RUNS_TABS, "Sandboxes", "Runs views"), end=btn("New sandbox", "", "plus", sm=False),
                below=below("WorkSandboxes", "p-wsb-", [("one", "one"), ("kept", "all", "Kept, as a table"), ("fresh", "form"), ("open", "now"), ("paused", "paused"), ("how", "how")], "p-wsbc-"))


# ---------------------------------------------------------------- Settings > Connections
def connections_calm():
    use = lambda n, w, bars_, tail, who="claude": f'<li data-plan="{who}"><a href="#"><span class="sb-n"><b>{n}</b><small>{w}</small></span><span class="sb-b">{bars_}</span><span class="sb-t">{tail}</span></a></li>'
    bar = lambda t, v, k="ok": f'<span><small>{t}</small><svg height="8" width="100%" role="meter" aria-valuenow="{v}" aria-valuemax="100" aria-label="{t}: {v}%"><rect class="bz-t" width="100%" height="8" rx="4"/><rect class="sb--{k}" width="{v}%" height="8" rx="4"/></svg></span>'
    subs = wcard("Subscriptions", '<ul class="sbs">' + use("Claude, work", "everything without its own", bar("5 hours", 100, "bad") + bar("week, Fable", 84, "near"), "full until 17:10") + use("Claude, own", "docs, Nightly tests", bar("5 hours", 22) + bar("week", 18), "has room") +
                 use("ChatGPT", "everything", "<small>OpenAI gives apps no number</small>", "last full 3 Dec", "chatgpt") + use("Google", "everything", bar("month", GOOGLE_MONTH), "has room", "google") + "</ul>" + acts(btn("Add a login", "", "plus")), id_="p-wcc-subs", sub="read 15:41", end='<a class="link" href="#">Each in full</a>')
    forge = wcard("Where the code is", say_l([("git", "GitHub", "the App acme-pi, 3 repositories", "works"), ("git", "GitLab", "a token of pi-bot, 1 repository", "works"), ("folder", "Folders", "2 on mini1")]) + acts(btn("Connect Forgejo", ""), btn("Connect Azure DevOps", "")), id_="p-wcc-forge")
    keys = wcard("Model keys", lines_act([(sm("key"), "anthropic<small>on mini1 and build3</small>", btn("Replace", "")), (sm("key"), "openai<small>on build3</small>", btn("Replace", ""))]) + acts(btn("Add a key", "", "plus")), id_="p-wcc-keys")
    own = wcard("Of your own", say_l([("chain", "4 MCP servers", "hubspot needs a sign-in, linear has none yet"), ("play", "ollama on mini2", "a model server, 2 slots"), ("plug", "dev-board", "an address only Bench tests may reach"), ("globe", "12 hosts for every job", "more on Fleet, Network")]) + acts(btn("Add an endpoint", "", "plus"), btn("Add an MCP server", "", "plus")), id_="p-wcc-own")
    rest = ways("p-wcc-rest", [("box", "Import from the host's pi", "models, skills, persona"), ("rerun", "Reload the proxy rules", "every machine"), ("spend", "Paid extra usage", "on for 1 of 4 logins"), ("info", "How each provider signs in", "")])
    return calm("Settings", "Connections", "", subs + f'<div class="nt nt--even"><div class="nt-l">{forge}</div><div class="nt-l">{keys}</div></div>' + own + rest, crumbs=("System", "Settings"),
                below=below("WorkConnectionsEdit", "p-wce-", [("subs", "each", "Each subscription in full"), ("forge", "gitlab"), ("endpoints", "ends"), ("mcp", "mcp"), ("keys", "keyall", "Provider keys, by machine"), ("import", "import")], "p-wcc-"))


# ---------------------------------------------------------------- the Assistant
def assistant_calm():
    li = lambda t, w, on=0, k="": f'<li><a class="as-c{" as-c--on" if on else ""}" href="#"{" aria-current=true" if on else ""}><b>{t}</b><small>{k}{w}</small></a></li>'
    lst = f'<nav class="as-l" id="p-wapc-list" data-panel aria-label="Conversations">{btn("New conversation", "", "plus")}<ul>' + li("why is api#131 waiting?", "15:38, 1 waits for you", 1) + li("make triage cheaper", "14:02") + li("a nightly docs check for web", "11:47, 1 waits for you") + li("set up pi-dispatch", "Mon") + "</ul></nav>"
    chat = ('<section class="wf-card as-m" id="p-wapc-chat" data-panel aria-label="The conversation"><ul class="mg"><li class="mg--you"><small>ops, 15:32</small><p>why is api#131 waiting?</p></li><li><small>pi</small><p>It asks you something. The issue asks for an export limit, and names two ways to count it: per API key, which pi suggests, or per account. It holds up two tasks of the billing launch.</p></li>'
            '<li class="as-p"><small>pi proposes</small><div class="as-k" data-ask><b>Answer api#131: Per API key</b><p>pi goes on in the same session. On a plan it costs nothing.</p>' + acts(btn("Answer api#131", "answer", "comment"), btn("Draft an answer for me", ""), btn("Not now", "ghost")) + '</div></li></ul><p class="as-r">It read api#131 and 3 more, for $0.013</p>'
            '<div class="mg-b"><textarea class="textarea" rows="1" aria-label="Ask pi" placeholder="Ask pi"></textarea>' + btn("Send", "primary", "comment") + "</div></section>")
    about = wcard("The Assistant", meterrow("Today", "", .42 / 3, "$0.42", "$3.00", hold=None) + sets([("Answers with", "claude-sonnet-5-5", 0), ("Runs on", "mini1", 0), ("Shown as", "a page", 0)]) + note("It changes nothing by itself. Each change waits for you."), id_="p-wapc-about", end='<a class="link" href="#">Its settings</a>')
    return calm("Ask pi", "Ask pi", "", f'<div class="asp">{lst}{chat}<div>{about}</div></div>',
                below=below("WorkAssistantPage", "p-wap-", [("chat", "whole", "A conversation with everything in it"), ("overlay", "over"), ("rail", "rail"), ("about", "conv"), ("state", "state"), ("never", "never"), ("who", "who"), ("on", "on"), ("setting", "setting"), ("states", "states"), ("built", "built"), ("list", "lists")], "p-wapc-"))


# ---------------------------------------------------------------- Add a machine, Upgrade
def flow_(rows):
    """Steps of something a person does once: done with what came of it, the one that is open with its form, and the rest by name."""
    return '<ol class="fl">' + "".join(f'<li class="fl--{k}"><i>{ic("done", "ic ic--sm") if k == "done" else n}</i><div><h3>{t}</h3>{b}</div></li>' for n, (k, t, b) in enumerate(rows, 1)) + "</ol>"


def add_calm():
    cmd = '<pre class="fl-c">npx pi-dispatch init</pre>'
    steps = ('<section class="wf-card" id="p-whac-steps" data-panel aria-label="The steps">' + flow_([("done", "Let it reach this one", '<p>It listens on 10.0.0.5 too, on your network. <a class="link" href="#">Change the address</a></p>'),
                             ("now", "On the new machine", '<label class="field"><span class="field__label">Its name</span><input class="input" type="text" value="build4"></label><p>It needs Docker or Podman, and Node.js 22.19. Run this there, in an empty folder:</p>' + cmd + acts(btn("Copy all of it", "primary", "layers"), btn("What it does", "ghost"))),
                             ("to", "Its first beat", "<p>This page sees it by itself, within a minute.</p>"), ("to", "After it joins", "<p>Is everything the same there? It compares, and copies what differs.</p>")]) + "</section>")
    then = wcard("When build4 has joined", lines_act([(sm("done"), "The release, the job image and the clock<small>the same as the others</small>", ""), (mark("fix"), "Its triggers file differs<small>so it starts no schedule yet</small>", btn("Copy it to build4", "", "layers")), (mark("fix"), "It has no key for openai<small>jobs on it go to the others</small>", btn("Add a key", ""))]) + acts(btn("Open build4", "primary"), btn("Its labels and settings", "ghost")), id_="p-whac-then")
    stuck = wcard("It does not show up", say_l([("key", "The password is wrong", "look at VALKEY_PASSWORD in its .env"), ("globe", "It can't get in", "the address, or a firewall between them"), ("terminal", "Ask the machine itself", "npx pi-dispatch doctor")]), id_="p-whac-stuck")
    return calm("Fleet", "Add a machine", "", steps, crumbs=("System", "Fleet"), below=cols2_(then, stuck) + below("WorkHostAdd", "p-wha-", [("valkey", "s1"), ("install", "s2"), ("wait", "s3"), ("checks", "s4"), ("states", "states")], "p-whac-"))


def upgrade_calm():
    m = lambda n, was, k, w, p: f'<li class="up--{k}"><b>{n}</b><span class="up-v">{was}</span><svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/><rect class="up-f" width="{p}%" height="10" rx="5"/></svg><small>{w}</small></li>'
    stop = wcard("It stands still at build3", '<div data-ask><p class="pg-say">The network proxy does not answer since the upgrade.</p><p class="kn-w">Doctor found it, and it was fine before. The queues stay paused until you choose.</p>' + acts(btn("Open build3", "answer", "chev-r"), btn("Go on", ""), btn("End it and resume", "ghost")) + "</div>", id_="p-wupc-stop")
    order = wcard("One after the other", '<ul class="up">' + m("mini2", "5.6.0 to 5.7.0", "done", "done, 6 minutes", 100) + m("build3", "5.6.1 to 5.7.0", "bad", "its services run, doctor fails", 70) + m("mini1", "5.6.1 to 5.7.0", "to", "last: this console runs there", 0) + "</ul>", id_="p-wupc-order", sub="begun 14m ago, by ops")
    back = wcard("Back to how it was", lines_act([(sm("rerun"), "mini2<small>to 5.6.0</small>", btn("Put it back", "")), (sm("rerun"), "build3<small>to 5.6.1</small>", btn("Put it back", ""))]), id_="p-wupc-back")
    yours = wcard("Yours to do", say_l([("box", "Jobs in line may be refused", "they stand here once it is over, to run again"), ("terminal", "A console on another machine", "restart it there")]), id_="p-wupc-yours", end='<a class="link" href="#">What stays yours</a>')
    return calm("Fleet", "Upgrade to 5.7.0", "", stop + order + cols2_(back, yours), crumbs=("System", "Fleet"), end='<a class="link" href="#">What each release changes</a>',
                below=below("WorkUpgrade", "p-wup-", [("start", "start"), ("order", "full", "Each step"), ("after", "after", "What stays yours"), ("what", "what"), ("back", "backs"), ("left", "left"), ("states", "states")], "p-wupc-"))


# ---------------------------------------------------------------- a machine's Settings
def hostset_calm():
    S = lambda t, rows, i, b="": wcard(t, sets(rows) + b, id_=i)
    a = S("What it is", [("Name", "build3", 1), ("Description", "Linux build box", 1), ("Labels", "big-disk", 1), ("Its own label", "arch:amd64", 0)], "p-whsc-id", acts(btn("Rename or retire it", "ghost")))
    b = S("How much it takes", [("Jobs at once", "3", 1), ("Memory", "24 GiB", 1), ("CPU", "all 12 cores", 0), ("Runs jobs in", "podman", 1), ("Asks of a venue", "the network enforced", 1)], "p-whsc-room", acts(btn("Check podman for real", "", "play")))
    c = S("What it keeps", [("Sandboxes", "24 hours", 0), ("A shell nobody uses", "30 minutes", 0), ("Run records", "30 days", 0), ("Cleans up below", "30 GB free", 0), ("Starts no job below", "10 GB free", 0), ("Images it may remove", "1 of 3", 1)], "p-whsc-keep")
    d = wcard("What runs on it", lines_act([(sm("done"), "Worker<small>5.6.1</small>", btn("Restart", "", "rerun")), (sm("done"), "Receiver<small>5.6.1</small>", btn("Restart", "", "rerun")), (mark("fix"), "Network proxy<small>does not answer, 2m ago</small>", btn("Start the proxy", "", "play")), (sm("box"), "1 leftover container<small>of a job that ended</small>", btn("Remove", ""))]) + acts(btn("Run doctor", "", "beat"), btn("Read the worker&#39;s log", "ghost")), id_="p-whsc-run")
    e = S("What it holds", [("Job image", "5.6.1, and 5.9.0 is out", 1), ("Model keys", "anthropic", 1), ("Its relay", "answers", 0), ("Jobs go through the proxy", "yes", 0), ("Terminal from here", "ops@build3", 1), ("Metrics file", "off", 0)], "p-whsc-hold", acts(btn("Pull 5.9.0", "")))
    asked = wcard("Asked of it", say_l([("play", "Start the proxy", "sent 14:20 by ops, its worker has it"), ("done", "Labels", "done 13:02"), (mark("fix"), "Memory", "refused 12:40: the machine has 24 GiB")]), id_="p-whsc-asked")
    return calm("Fleet", "build3", "", f'<div class="nt nt--even"><div class="nt-l">{d}{a}{asked}</div><div class="nt-l">{b}{c}{e}</div></div>', crumbs=("System", "Fleet"), tabs=views(["Overview", "Settings"], "Settings", "Machine views"),
                below=below("WorkHostSettings", "p-whs-", [("ident", "f1"), ("room", "f2"), ("venues", "f3"), ("folders", "f4"), ("terminal", "f5"), ("services", "f6"), ("proxy", "f7"), ("image", "f8"), ("images", "f9"), ("valkey", "f10"), ("console", "f11"), ("requests", "f12"), ("states", "states")], "p-whsc-") + part("WorkHostSettings", "p-wdk-alone", "p-whsc-alone"))


CSS34 = """
#p-wapc-over, #p-wapc-rail { position: relative; overflow: hidden; }
.jb { margin: 0; padding: 0; list-style: none; } .jb li { display: grid; grid-template-columns: minmax(0, 1fr) 120px; gap: 14px; align-items: center; } .jb li + li { border-top: 1px solid var(--line); } .jb a:not(.btn) { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) 110px; gap: 16px; align-items: center; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; } .jb-t .wf-ptag { margin-right: 8px; } .jb-w, .jb-m { color: var(--ink-muted); font-size: 13.5px; } .jb-m { text-align: right; } .jb .btn { justify-self: end; } .jb--held { background: var(--attention-tint); border-radius: 12px; } .jb .jb--held a:not(.btn) { padding-left: 12px; } .jb--held .btn { margin-right: 10px; }
.mrow--b li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; align-items: center; } .mrow--b a:not(.btn) { grid-template-columns: 62px 66px minmax(0, 1fr); }
.lk { margin: 0; padding: 0; list-style: none; } .lk > li { display: grid; grid-template-columns: 180px minmax(0, 1fr) auto; gap: 20px; align-items: center; padding: 16px 0; } .lk > li + li { border-top: 1px solid var(--line); } .lk-n a { color: var(--ink); text-decoration: none; font-size: 16px; } .lk small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .lk-r { display: flex; flex-wrap: wrap; gap: 22px; } .lk-j { position: relative; min-width: 128px; padding: 10px 14px; border-radius: 14px; background: var(--surface-2); font-size: 14px; line-height: 19px; } .lk-j + .lk-j::before { content: "\\2039"; position: absolute; left: -15px; top: 50%; margin-top: -12px; color: var(--ink-muted); font-size: 20px; line-height: 22px; } .lk-j--run { background: var(--running-tint); } .lk-j--you { background: var(--parked-tint); } .lk-j--free { background: none; border: 1.5px dashed var(--line-strong); } .lk-b { display: flex; flex-wrap: wrap; gap: 6px; justify-content: flex-end; }
.vn > div { display: grid; grid-template-columns: minmax(0, 1.6fr) repeat(5, minmax(0, 1fr)); gap: 12px; align-items: center; padding: 13px 0; border-top: 1px solid var(--line); } .vn > .vn-h { border-top: 0; padding-top: 0; color: var(--ink-muted); font-size: 13px; line-height: 17px; } .vn a { color: var(--ink); text-decoration: none; font-size: 15.5px; } .vn small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .vn em { display: none; } .vn i { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 50%; } .vn-y { background: var(--ok); color: var(--surface); } .vn-n { background: var(--surface-3); color: var(--ink-muted); } .vn-half { background: var(--attention-tint); color: var(--attention-ink); }
.sbs { margin: 0 0 14px; padding: 0; list-style: none; } .sbs li + li { border-top: 1px solid var(--line); } .sbs a { display: grid; grid-template-columns: 210px minmax(0, 1fr) 130px; gap: 24px; align-items: center; padding: 12px 0; color: var(--ink); text-decoration: none; font-size: 15px; line-height: 20px; } .sbs small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .sb-b { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; } .sbs svg { display: block; margin-top: 3px; } .sb--ok { fill: var(--ok); } .sb--bad { fill: var(--failed); } .sb-t { text-align: right; font-size: 13.5px; }
.asp { display: grid; grid-template-columns: 220px minmax(0, 1fr) 270px; gap: 18px; align-items: start; } .as-l { display: grid; gap: 12px; justify-items: start; } .as-l ul { display: grid; gap: 4px; width: 100%; margin: 0; padding: 0; list-style: none; } .as-c { display: block; padding: 10px 14px; border-radius: 14px; color: var(--ink); text-decoration: none; font-size: 14px; line-height: 19px; } .as-c small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .as-c--on { background: var(--surface); } .as-m .mg { gap: 16px; } .as-m .mg p { font-size: 15px; line-height: 22px; } .asp .as-m .as-p { max-width: 100%; justify-self: stretch; } .as-k { margin-top: 4px; padding: 16px 18px; border-radius: 16px; background: var(--parked-tint); } .as-m .as-k p { padding: 0; background: none; margin: 2px 0 10px; color: var(--ink-muted); font-size: 14px; line-height: 20px; } .as-r { margin: 0 0 12px; color: var(--ink-muted); font-size: 12.5px; }
.fl { margin: 0; padding: 0; list-style: none; max-width: 720px; } .fl li { position: relative; display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 18px; padding-bottom: 26px; } .fl li:last-child { padding-bottom: 0; } .fl li:not(:last-child)::before { content: ""; position: absolute; left: 16px; top: 36px; bottom: 2px; width: 2px; background: var(--line); } .fl > li > i { display: inline-flex; align-items: center; justify-content: center; width: 34px; height: 34px; border-radius: 50%; font-style: normal; font-weight: 700; font-size: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); color: var(--ink-muted); } .fl .fl--done > i { box-shadow: none; background: var(--ok); color: var(--surface); } .fl .fl--now > i { box-shadow: none; background: var(--running); color: var(--surface); }
.fl h3 { margin: 5px 0 4px; font-size: 17px; line-height: 23px; } .fl--to h3 { color: var(--ink-muted); } .fl p { margin: 0 0 10px; color: var(--ink-muted); font-size: 14.5px; line-height: 21px; } .fl .field { margin: 10px 0 12px; max-width: 320px; } .fl-c { margin: 0 0 12px; padding: 14px 16px; border-radius: 14px; background: var(--surface-2); font: 13.5px/20px var(--font-mono); }
.up { margin: 0; padding: 0; list-style: none; } .up li { display: grid; grid-template-columns: 90px 130px minmax(0, 1fr) 210px; gap: 20px; align-items: center; padding: 14px 0; font-size: 15px; } .up li + li { border-top: 1px solid var(--line); } .up small, .up-v { color: var(--ink-muted); font-size: 13.5px; } .up svg { display: block; } .up--done .up-f { fill: var(--ok); } .up--bad .up-f { fill: var(--failed); } .up--bad small { color: var(--failed-ink); }
@media (max-width: 760px) { .jb li { grid-template-columns: minmax(0, 1fr); gap: 0; padding-bottom: 10px; } .jb a:not(.btn) { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; } .jb-t { grid-column: 1 / -1; } .jb .btn { justify-self: start; } .jb--held .btn { margin-left: 10px; } .lk > li { grid-template-columns: minmax(0, 1fr); gap: 10px; } .lk-r { gap: 8px; } .lk-j { min-width: 0; flex: 1 1 100%; } .lk-j + .lk-j { margin-left: 18px; } .lk-j + .lk-j::before { left: -14px; } .lk-b { justify-content: flex-start; }
.vn > .vn-h { display: none; } .vn > div { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 14px; } .vn > div > :first-child { grid-column: 1 / -1; } .vn [role=cell] { display: flex; align-items: center; gap: 8px; flex-direction: row-reverse; justify-content: flex-end; font-size: 13px; } .vn em { display: inline; font-style: normal; color: var(--ink-muted); } .vn i { width: 20px; height: 20px; flex: none; } .sbs a { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 12px; } .sb-b { grid-column: 1 / -1; grid-row: 2; } .asp { grid-template-columns: minmax(0, 1fr); gap: 12px; } .as-l { order: 3; } .up li { grid-template-columns: 70px minmax(0, 1fr); gap: 6px 12px; } .up svg, .up small { grid-column: 1 / -1; } }
"""
NEAR_CSS = """
.sb--near { fill: var(--attention); }
"""   # a limit that is nearly full (#1746), on Connections alone
CARDS34 = [("WorkJobsCalm", 5200, 1440, "Fleet, Jobs, calm: what runs, what is held and why, what failed", "Jobs, calm", jobs_calm),
           ("WorkLocksCalm", 3200, 1440, "Fleet, Locks, calm: who holds what, and who waits for it", "Locks, calm", locks_calm),
           ("WorkVenuesCalm", 4600, 1440, "Fleet, Venues, calm: where a job can run, and what it can do there", "Venues, calm", venues_calm),
           ("WorkSandboxesCalm", 4600, 1440, "Runs, Sandboxes, calm: what is open, what is kept, and a fresh one", "Sandboxes, calm", boxes_calm),
           ("WorkConnectionsCalm", 4200, 1440, "Settings, Connections, calm: which login has room, and what is connected", "Connections, calm", connections_calm),
           ("WorkAssistantCalm", 4600, 1440, "Ask pi, calm: the conversation, and what it proposes", "Ask pi, calm", assistant_calm),
           ("WorkHostAddCalm", 3400, 1440, "Add a machine, calm: four steps, the open one with its form", "Add a machine, calm", add_calm),
           ("WorkUpgradeCalm", 3400, 1440, "Upgrade, calm: how far each machine is, and why it stands still", "Upgrade, calm", upgrade_calm),
           ("WorkHostSettingsCalm", 5600, 1440, "A machine's Settings, calm: every setting a line with its value", "A machine's Settings, calm", hostset_calm)]
GUIDES34 = lambda: {
    'WorkJobsCalm': rd('System > Fleet > Jobs, calm: what runs, what is held and why, and what failed?',
       '- **Running**: a line for each job with what it does now, its machine and its time, and Cancel. A slot that a job left held is yellow, with Free the slot.\n- **Held**, longest first: what it waits for in words, with Start now or Clear cooldown. The others that wait are one line.\n- **Failed**: why, in a sentence, and Retry, or Remove where a retry could undo work. Several at once opens the form for all.\n- **Queues** draws each: blue at work, dashed waits, with Pause or Resume. In numbers opens the table.\n- **Schedules**: when each runs next, what is overdue first.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkJobsCalm'), 'As before: the queues in Valkey, each job\'s record and reason, the wait gate\'s record of a held job, the machines\' slots, what a worker says of a sandbox that waits, the scheduler and the kill switch.',
       'Four tables with 30 columns. A person asks why something does not run.' + '\n\n' + BOUND, BCD('WorkJobs', 1714, "`p-wjc-state` says on top that something is paused, and `p-wjc-head` is the button at the title. The previews open where they were asked for.")),
    'WorkLocksCalm': rd('System > Fleet > Locks, calm: who holds what, and who waits for it?',
       '- **A lock that waits for you** leads, with its question and how long pi still keeps the lock (#1567).\n- **Who holds what**: a row for each lock. The job that holds it, and behind it who waits, the oldest first. Purple waits for you, dashed is free.\n- **How a lock works**: where it is set, how long a job waits, and how long it is held while it asks.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkLocksCalm'), 'As before: the locks an automation names, who holds each and since when, who waits in what order, and until when a job that asks keeps its lock.',
       'The order was a table on its own, under the list of locks.' + '\n\n' + BOUND, BCD('WorkLocks', 1714)),
    'WorkVenuesCalm': rd('System > Fleet > Venues, calm: where can a job run, and what can it do there?',
       "- **Where a job can run**: a row for each venue and five things a person uses, as a mark: green is yes, grey is no, yellow needs a newer image. All 14 promises opens the comparison.\n- **What a machine asks for** says which venue can't run there, and why.\n- **OpenShell**: whether its gateway answers.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkVenuesCalm'), 'As before: this release\'s own table of venues, and what each live machine\'s worker published when it started.',
       'It compared 14 promises in the words of a contract before it said what a person gets.' + '\n\n' + BOUND, BCD('WorkVenues', 1714)),
    'WorkSandboxesCalm': rd('System > Runs > Sandboxes, calm: what is open, what is kept, and can I look inside?',
       '- **Open now**: who has it open and where, with Attach, Watch and End.\n- **Kept**: the task it is of, its machine and until when, with Open in Terminal or Pin it.\n- **Waiting for your answer** (#1567): it opens the task. Nobody can open a shell there.\n- **A fresh one**: a repository, as the jobs of an automation, from a commit, on a machine.\n- **The rest of it**: the opener on your own computer, the browser, how each machine is reached.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkSandboxesCalm'), 'What WorkSandboxes has today.',
       'The page opened with one sandbox in full.' + '\n\n' + BOUND, PCD('WorkSandboxes')),
    'WorkConnectionsCalm': rd('Settings > Connections, calm: which login has room, and is everything connected?',
       "- **Subscriptions** (#1605): each login with who uses it, its limits as bars, and until when it is full. A provider that says no use has words in place of a bar. Each in full opens the card of today, with sign-in, reserve, paid extra usage and credit.\n- **Where the code is**, **Model keys** and **Of your own**: a line each, with its button.\n- **The rest of it**: import from the host's pi, the proxy rules, paid extra usage (#1640), how each provider signs in.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkConnectionsCalm'), 'What WorkConnectionsEdit and WorkLogins have today.',
       'Every form stood open below each other.' + '\n\n' + BOUND, PCD('WorkConnectionsEdit')),
    'WorkAssistantCalm': rd('Ask pi, calm: a talk, and what it wants to change.',
       '- **The conversation** is in the middle. What pi proposes is a purple part in it with its button, and nothing changes before that.\n- **The conversations** stand at the left, those that wait for you say so. On a phone they stand under it.\n- **The Assistant**: its money today, its model, its machine, and how it is shown: a page, at the side or over a page.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkAssistantCalm'), 'What WorkAssistantPage has today.',
       'Twelve parts explained how it works beside the talk itself.' + '\n\n' + BOUND, PCD('WorkAssistantPage')),
    'WorkHostAddCalm': rd('System > Fleet > Add a machine, calm: what do I do next?',
       '- **Four steps**, and the one that is open has its form and its one command. A step that is done says what came of it. The others are a name and a sentence.\n- **When it has joined** the page says what is the same and what differs, each with its button.\n- **It does not show up** has the three reasons there are.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkHostAddCalm'), 'What WorkHostAdd has today.',
       'All four steps stood open, with every command and every fault.' + '\n\n' + BOUND, PCD('WorkHostAdd')),
    'WorkUpgradeCalm': rd('System > Fleet > Upgrade, calm: how far is it, and why does it stand still?',
       '- **It stands still at build3** leads, with the reason and Open it, Go on, or End it and resume. It is not there while the upgrade goes on.\n- **One after the other**: a bar for each machine, from which release to which.\n- **Back to how it was** and **Yours to do**.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkUpgradeCalm'), 'What WorkUpgrade has today.',
       'The reason stood in one paragraph with the way on.' + '\n\n' + BOUND, PCD('WorkUpgrade')),
    'WorkHostSettingsCalm': rd('System > Fleet > a machine > Settings, calm: how is it set, and is what runs on it well?',
       '- **What runs on it** leads: each service with its state and its button.\n- **What it is, How much it takes, What it keeps, What it holds**: a line for each setting with its value. Bold is set here, grey is as it comes. A line opens its field and its preview.\n- **Asked of it**: what the console asked its worker, and what came of it (#1293).\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkHostSettingsCalm'), 'What WorkHostSettings has today.',
       'Fourteen forms, each with a field and a button, for values that are read far more often than changed.' + '\n\n' + BOUND, PCD('WorkHostSettings')),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS34:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), ALL_CSS + CSS33 + CSS34 + (NEAR_CSS if name == "WorkConnectionsCalm" else ""))
    for name, text in GUIDES34().items():
        readme(name, text)
    print("work first, the pages behind Fleet, Runs and Settings, calm, written")
