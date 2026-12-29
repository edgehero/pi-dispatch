"""Work first (#1352): the features the old layout had that the other Work first cards only named. The owner, 9 Dec:
no feature is removed. Each card keeps one feature whole, in the one layout.

Cards:
- WorkKeptPage: a kept page or file open in the shell, its sealed frame, its buttons' preview, pinning (ArtifactPage,
  ArtifactStates, ArtifactButtonPreview, and a run's kept files).
- WorkResident moved to gen_work13.py on 15 Dec, with its Edit tab.
- WorkSpendViews: Budget split, Capacity and Breakdown (SpendBudgetSplit, SpendCapacity, SpendBreakdown).
- WorkSandboxes: kept workspaces, a fresh one, the terminal handoff and the gateway (SandboxesScreen).
- WorkLists: lists that span projects (RoadmapLists, #1346).
- WorkCouncil: taken over by WorkCouncilCalm (#1709), which draws what its lines open from it. A council's run: the request, what it knew, votes, the count (CouncilRun)."""
from gen_work3 import *


# ---------------------------------------------------------------- WorkKeptPage
KEPT_LEAD = "Every page and file a run or an always-on automation kept, newest first. Each stays on the host that kept it."


# ---------------------------------------------------------------- WorkKeptPages (#1271)
def keptlist_page():
    row = lambda g, name, kind, whose, sub, host, size, kept, until, act="Open": [sm(g), f'<span class="wt__t"><b><a class="sk-name" href="#">{name}</a></b><small>{kind}</small></span>',
        f'<span class="wt__r">{whose}<small>{sub}</small></span>', host, size, kept, until, btn(act, "")]
    rows = [
        row("layers", "decisions.html", "a page or text", '<a class="link" href="#">triage</a>', "always on", "mini2", "41 KB", "6m ago", "while it is there"),
        row("eye", "screenshot-after.png", "an image", '<a class="link code" href="#">gh-4c2e</a>', "a run", "mini1", "212 KB", "52m ago", "7 Mar 2027"),
        row("eye", "screenshot-before.png", "an image", '<a class="link code" href="#">gh-4c2e</a>', "a run", "mini1", "208 KB", "52m ago", "7 Mar 2027"),
        row("box", "export-sample.csv", "a page or text", '<a class="link code" href="#">gh-91c3</a>', "a run", "mini1", "3 KB", "yesterday 11:10", "8 Mar 2027"),
        row("layers", "report-1-dec.html", "a page or text", '<a class="link" href="#">triage</a>', "always on, no longer in /pages", "mini2", "38 KB", "1 Dec 09:00", "14 Dec 2026"),
    ]
    listed = wcard("Kept pages and files", wt([("", False), ("File", False), ("Whose", False), ("Machine", False), ("Size", True), ("Kept", False), ("Until", False), ("", False)], rows) +
                   f'<div class="wr-foot"><p class="wf-sys__l">5 shown, from 2 of 3 machines.</p><span class="pager">{btn("Newest", "ghost")}{btn("Older", "")}</span></div>', sub="newest first", id_="p-wkl-list")
    pin = lambda g, name, sub: f'<li><a href="#">{sm(g)}<span>{name}<small>{sub}</small></span></a>{btn("Unpin", "")}</li>'
    pins = wcard("Pinned on Home", '<ul class="cl cl--act cl--say">' + pin("layers", "decisions.html", "Pinned by sam on 1 Dec, mini2. While it is there.") + pin("eye", "screenshot-after.png", "Pinned by ops 40m ago, mini1. Until 7 Mar 2027.") + "</ul>", sub="2 of 8, on every console", id_="p-wkl-pins")
    hosts = wcard("Where they are", "".join(f'<p class="wf-sys"><span class="dot tone-{t}"></span><span><b>{n}</b> {w}</span></p>' for t, n, w in [
        ("ok", "mini1", "this console&#39;s host, read"), ("ok", "mini2", "read"), ("attention", "build3", "did not answer in time, so what it keeps is not in this list. Reload to ask again.")]) +
        '<p class="wf-sys__l">Files a request named are not here for a viewer: they are listed for an operator only.</p><p class="wf-sys__l">A machine whose worker is not running now is not asked. How long a run&#39;s files are kept is a setting of the machine that keeps them.</p>', id_="p-wkl-hosts")
    states = wcard("The page in its other states", '<div class="stts">' + "".join(f'<article class="stt">{mark(m)}<div><b>{a}</b><p>{b}</p></div></article>' for m, a, b in [
        (None, "Nothing kept", "Said only where every machine was read whole."),
        ("fix", "A machine not read", "It is named, with why: not answering, busy, an earlier release, or a store it cannot read. The rest is listed."),
        ("fix", "A store not read whole", "A machine that keeps more than it looks through in one answer says so, and files may be missing."),
        ("fix", "No machine read", "The list says so, never that nothing is kept."),
        (None, "As a viewer", "The same list without the files a request named. It says they are left out, never how many."),
        (None, "As an agent", "An agent token opens no kept file and gets no list."),
    ]) + "</div>")
    inner = (head("Kept pages", KEPT_LEAD) + subtabs(SYSTEM_TABS["Runs"], "Kept pages", "Runs views") +
             f'<div class="wf-cols wf-cols--list"><div class="wf-stack">{pins}{listed}</div><div class="wf-stack">{hosts}</div></div>' + states)
    return wshell("Runs", ["System", "Runs", "Kept pages"], inner)


# ---------------------------------------------------------------- WorkKeptPage
def keptpage_page():
    frame = f"""<section class="wf-card kp" id="p-wkp-page" data-panel aria-label="decisions.html">
  <p class="kp__strip">{sm("shield")}<span>Sealed: its scripts run with no cookie, no console and nothing loaded or sent by address. <b>2 messages</b> it sent had no shape the console takes, and were dropped.</span></p>
  <div class="kp__frame kp__page" role="img" aria-label="The page: triage's decisions this week, a bar chart and a table">
    <div class="kp__h"><b>Triage decisions, this week</b><span class="kp__tabs"><i class="on">By day</i><i>By label</i></span></div>
    <div class="kp__bars">{"".join(f'<span class="kp__b kp--{i}"></span>' for i in range(7))}</div>
    <div class="kp__rows"><span>api#171 · labelled pi:fix</span><span>web#537 · asked a person</span><span>docs#92 · closed as a duplicate</span></div>
    <div class="kp__btns"><span class="kp__btn">Open attempt gh-03a9</span><span class="kp__btn kp__btn--on">Queue a fix</span></div>
  </div>
</section>"""
    may = fold("What a button may send", """<ul class="wf-lines"><li><b>Go somewhere</b>: a run, an always-on automation, an automation by its number, a machine, or one of the console&#39;s own pages.</li>
  <li><b>Ask for an action</b>: its own preview opens here, with what the page filled in. Never a setup action: its preview starts a sign-in.</li>
  <li>Anything else is dropped and counted. One ask is open at a time; another is dropped and counted too. Nothing is ever sent back to the page.</li></ul>""")
    ask = wcard("The page asks: Queue a fix", f"""{say("<b>decisions.html asks</b> to answer triage&#39;s question with &#34;fix&#34;. Check it is the answer you mean.", "attention", "decide")}
  {props([("The question", "api#171: fix it now, or wait for the refactor?"), ("The answer", "fix"), ("Goes to", "triage&#39;s inbox, read-only; audited with the page that asked")])}
  <div class="tk__acts">{btn("Cancel", "ghost")}{btn("Confirm", "primary", "done")}<span class="muted">Confirm is ready a second after this opens, and only with the pointer off the page.</span></div>{may}""", id_="p-wkp-ask")
    side = f"""<aside class="wf-card wf-side2" id="p-wkp-side" data-panel aria-label="About this page">
  {props([("Whose", '<a class="link" href="#">triage</a>, always on'), ("Kept on", "mini2"), ("Updated", "6m ago"), ("Size", "41 KB"), ("Kept until", "while it is there"), ("Pinned", "Pinned by ops, on every console&#39;s Home")])}
  <div class="tk__acts">{btn("Unpin from Home", "", "pie")}{btn("Download", "ghost")}</div>
  <h3 class="wf-h3">Kept with it</h3>
  {nexts([("layers", '<a class="link" href="#">inbox.html</a>', "12 KB, 2h ago"), ("eye", '<a class="link" href="#">by-label.png</a>', "88 KB, yesterday 18:00"), ("clock", "report-1-dec.html", "left /pages 1 Dec, kept until 14 Dec")])}
  {fold("How a page is drawn", """<ul class="wf-lines"><li><b>Scripts on</b>: an HTML page runs its own scripts, sealed.</li><li><b>Scripts off</b>: an HTML page is drawn with no scripts, forms or loads.</li><li><b>HTML off</b>: it is shown as its text.</li></ul><p>Two settings of the machine this console runs on, under Settings. Now: scripts on.</p>""")}
  {fold("The frame, and who sees what", """<ul class="wf-lines"><li>The page has no origin of its own: no cookie, no storage, no console route in your name, no form, no popup, nothing by address.</li><li>No policy closes everything: WebRTC and DNS lookups stay open, so a page could tell a server that it was opened. It holds nothing of the console&#39;s to send.</li>
  <li>An operator and a viewer open every page here. A file a request named opens for an operator only. An agent token opens none.</li><li>Pinned to Home, everyone sees it. An always-on automation pins its own pages only.</li></ul>""")}
</aside>"""
    unpin = f"""<div class="confirm"><p class="confirm__h">{ic("pie")}Unpin decisions.html, triage&#39;s page on mini2</p><ul class="wf-lines"><li>It leaves Home on every console; the file itself is not touched</li><li>triage pinned it: it may not pin it again for 7 days</li><li>Audited as artifact-unpin</li></ul><div class="tk__acts">{btn("Cancel", "ghost")}{btn("Unpin it", "primary")}</div></div>"""
    tiles = "".join([
        state_tile(None, "Pin", "A preview first: every console shows it to everyone until unpinned. 8 pins at most.", ""),
        state_tile(None, "As a viewer", "The same button shows what the page asks for, with no Confirm. So does a read-only console.", ""),
        state_tile(None, "Scripts off", "An HTML page with no scripts, forms or loads; or, with HTML off too, as its text.", ""),
        state_tile(None, "Not a page", "An image is drawn whole. Anything that is neither text nor an image is a Download.", ""),
        state_tile("fix", "No longer kept", "The host&#39;s retention removed the file, or it keeps none of this name. The pin says so until someone unpins it.", ""),
        state_tile("fix", "Host not answering", "Not running, busy, an earlier release or no answer in time: the page says which, and nothing else on it waits.", ""),
        state_tile(None, "A file a request named", "Only an operator opens it. Anyone else reads that, and it is never pinned.", ""),
        state_tile("fix", "Not known", "The file could not be read on this load, or no run with this id is kept. Never said as no longer kept.", ""),
        state_tile(None, "A message dropped", "A message of no known shape is counted on the strip, never acted on.", ""),
    ])
    states = wcard("Around a kept page", f'<div class="wf-cols"><div>{unpin}</div></div><div class="stts">{tiles}</div>', id_="p-wkp-states")
    inner = (head("decisions.html", 'A page triage keeps · <a class="link" href="#">All kept pages</a>', end=btn("Open alone", "", "eye")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{frame}{ask}</div>{side}</div>' + states)
    return wshell("Runs", ["System", "Runs", "Kept pages", "decisions.html"], inner)


# ---------------------------------------------------------------- WorkSpendViews
def spendviews_page():
    split = wcard("Budget split", f"""{stats([("Envelope", "$120.00", "paid a week, delegation on"), ("Allocated", "$110.00", "$10.00 left"), ("Paid", "$66.64", "last 7 days"), ("Plan", "4 days", "left in force")])}
  {wt([("Project", False), ("Allocated", True), ("Paid", True), ("Floor", True), ("", False)], [
        [ptag("api"), "$40.00", "$18.20", "$10.00", ""], [ptag("web"), "$35.00", "$24.10", "$10.00", ""], [ptag("billing"), "$25.00", "$21.40", "$8.00", ""],
        [ptag("docs"), "$5.00", "$2.19", "$1.00", ""], [ptag("ops"), "$5.00", "$0.75", "", ""]])}
  <p class="wf-sys__l">Plan 7, written by the budget automation on Monday, until Sunday; the 25% step did not clamp it. Every host has the same envelope. It splits dollars paid; runs on a plan count against the plan, not the envelope.</p>
  <div class="tk__acts">{btn("Set priorities", "primary")}<a class="link" href="#">History</a></div>""", id_="p-wsv-split")
    caps = wcard("Capacity", f"""{stats([("Busy", "41%", "of slot time"), ("Peak", "9 of 9", "Tue 14:00"), ("Wait for a slot", "40s", "median; p95 6m"), ("Memory promised", "18 GiB", "at the busiest hour")])}
  {wt([("Machine", False), ("Busy", True), ("Idle", True), ("No data", True)], [["build3", "52%", "44%", "4%"], ["mini1", "38%", "62%", ""], ["mini2", "33%", "60%", "7%"]])}
  <p class="wf-sys__l">Always-on automations reserve their memory before any job is admitted: triage takes 1 GiB on mini2.</p>""", id_="p-wsv-capacity",
                 end='<div class="seg" role="group" aria-label="Window"><button aria-pressed="false">24h</button><button aria-pressed="true">7 days</button><button aria-pressed="false">30 days</button></div>')
    brk = wcard("Breakdown", f"""{wt([("By", False), ("Top", False), ("Paid", True), ("On plans, at list price", True)], [
        ["Automation", "Fix billing issues", "$20.10", ""], ["Repository", "acme/web", "$9.60", "$74.10"], ["Model", "qwen3-coder", "$27.40", "on OpenRouter"],
        ["Plan", "Claude Max", "nothing", "$112.30"], ["Skill", "fix", "$34.40", "$38.10"]])}
  <p class="wf-sys__l">Paid is metered, ~ estimated, ≥ a floor where a run could not be priced. List price is what nobody was billed: a column of its own, never added to Paid. Chained, manual and unattributed runs have their own rows.</p>""", id_="p-wsv-breakdown")
    inner = (head("Spend", "How the week&#39;s money is split, how busy the machines are, and where it went.") + subtabs(SYSTEM_TABS["Spend"], "Budget split", "Spend views") +
             f'<div class="wf-cols"><div class="wf-stack">{split}</div><div class="wf-stack">{caps}{brk}</div></div>')
    return wshell("Spend", ["System", "Spend", "Budget split"], inner)


# ---------------------------------------------------------------- WorkSandboxes
SANDBOX_LEAD = "A shell on what a run left behind, or on a fresh clone: a job&#39;s image and isolation, no credentials and no agent."


def sandboxes_page():
    # A row's id opens the workspace above the list; what a shell gets and Publish a port stand there, once, never in each row.
    row = lambda id_, kind, host, until, *b: [sm("box"), f'<span class="wt__t"><b><a class="sk-name code" href="#">{id_}</a></b><small>{kind}</small></span>', host, until, acts(*b)]
    kept = wcard("Kept workspaces", wt([("", False), ("Workspace", False), ("Machine", False), ("Kept until", False), ("", False)], [
        row("gh-4c2e", "a run&#39;s", "mini1, local", "18:00, 6h left", btn("Open in Terminal", "", "terminal")),
        row("gh-91c3", "a run&#39;s", "mini1, local", "pinned, tomorrow 09:00", btn("Attach in Terminal", "", "terminal")),
        row("sb-7d20", "prepared, without a run", "build3, podman", "past its window: pin it to open it", btn("Preview pin", "")),
        row("gh-e9a0", "a run&#39;s", "build3, openshell", "tomorrow 11:30", '<span class="muted">Its venue has no sandbox shell.</span>')]) +
        note("A name opens what is in it, its command to copy, its pin and Publish a port.") + note("Published: mini1 just now, build3 1m ago."), sub="what each machine still keeps", id_="p-wsb-kept")
    port = f"""<h3 class="wf-h3">Publish a port</h3>
  {note("To reach a server you start in the shell. It is bound to 127.0.0.1 of mini1, never to its network.")}
  <div class="wf-fields"><div class="field"><label>Port</label><input class="input input--code" value="8080:3000"><p class="field__hint">3000, or 8080:3000 for port 3000 of the shell on mini1&#39;s 8080.</p></div></div>
  <div class="tk__acts">{btn("Preview the port", "")}</div>
  <div class="confirm"><p class="confirm__h">{ic("globe")}Open gh-4c2e with port 3000 published</p><ul class="wf-lines"><li>Port 3000 of the shell answers on <b>127.0.0.1:8080 of mini1</b>, and nowhere else.</li>
  <li>That is not this browser&#39;s 127.0.0.1. To reach it from here, also run {code("ssh -N -L 8080:127.0.0.1:8080 -- ops@mini1")} and open 127.0.0.1:8080.</li>
  <li>Start your server on 0.0.0.0 inside the shell. That is the container&#39;s own address: one on the shell&#39;s own 127.0.0.1 may not be reached.</li>
  <li>If something on mini1 already uses 8080, the terminal says so and opens nothing.</li><li>An opener from an earlier release refuses this link and opens no terminal: install it again.</li></ul>
  <div class="tk__acts">{btn("Open with port 3000", "primary", "terminal")}<a class="link" href="#">Without a port</a></div></div>"""
    one = wcard("gh-4c2e on mini1", f"""{props([("Attempt", '<a class="link code" href="#">gh-4c2e</a>'), ("Task", '<a class="link" href="#">web#516</a>'), ("Kept until", "18:00, 6h left"), ("Image", code("pi-job:5.8.1")), ("Network", "open: mini1&#39;s egress policy is off"), ("Credentials", "none, on purpose")])}
  <div class="tk__acts">{btn("Open in Terminal", "", "terminal")}{btn("Preview pin", "ghost", "clock")}</div>
  {fold("What is in the shell", """<ul class="wf-lines"><li><b>/workspace</b>: its retained clone.</li><li><b>/job</b>: read only, with the retained job inputs.</li><li><b>pi and what it loads</b>: pi 1.11.0 in the image, and only the workspace&#39;s own .pi/.</li><li><b>Processes</b>: none until you start them.</li></ul>""")}
  {fold("Or on the host", code("pi-dispatch sandbox gh-4c2e"))}
  {port}""", sub="the image, workspace and isolation the run kept", end='<a class="link" href="#">Close</a>', id_="p-wsb-one")
    fld = lambda label, ctl, hint="": f'<div class="field"><label>{label}</label>{ctl}{f"""<p class="field__hint">{hint}</p>""" if hint else ""}</div>'
    pick = lambda t: f'<select class="select"><option>{t}</option></select>'
    fresh = wcard("A fresh one, without an attempt", f"""<div class="wf-fields">{fld("Repository", '<input class="input" value="acme/web">')}{fld("As the jobs of", pick("Fix on request, comment, github, flow fix"), "Its image, size and network come with it.")}
  {fld("Start from", '<input class="input input--code" value="pr:42">', "HEAD, a branch, a tag, a full commit SHA, or pr:42 for a pull request.")}{fld("Machine", pick("mini1, local"))}{fld("Keep it", pick("As long as mini1 keeps a workspace"), "Or as long as it keeps a pinned one.")}</div>
  <div class="tk__acts">{btn("Review settings", "")}</div>
  {props([("Image", code("pi-job:5.8.1")), ("Size", "4096 MiB, 2 CPU"), ("Network", "a job&#39;s allowlist, through the egress proxy"), ("Kept", "24 hours, on mini1")])}
  {fold("What pi can load in the shell", """<ul class="wf-lines"><li>pi 1.11.0 in the image, and only the repository&#39;s own .pi/.</li><li>A job of Fix on request would also load its overlay, packages and 1 MCP server.</li></ul>""")}
  <div class="tk__acts">{btn("Preview preparation", "primary", "plus")}<span class="muted">Clones on mini1. Starts no container, no model and no shell, and costs nothing.</span></div>""", sub="a fresh clone, with an automation&#39;s image and a job&#39;s isolation", id_="p-wsb-fresh")
    shell = lambda id_, who, line, *b: f'<li>{sm("terminal")}<span><b><span class="code">{id_}</span> on {who}</b><small>{line}</small>{acts(*b)}</span></li>'
    open_ = wcard("Open now", '<ul class="wf-next">' +
        shell("gh-91c3", "mini1", "opened by ops 12m ago · sam is driving in the browser, and lets operators watch: ann", btn("Attach in Terminal", "", "terminal"), btn("Watch", "", "eye"), btn("Preview End", "danger")) +
        shell("gh-7b02", "build3", "opened by ops 2h ago", btn("Attach in Terminal", "", "terminal"), btn("Preview End", "danger")) + "</ul>" +
        note("One shell at a time on a workspace. End closes this exact shell and keeps the workspace."), sub="2 open", id_="p-wsb-open")
    waits = lambda ref, line, tag, tone, title, text, *b: f'<div><p class="wf-say"><b><a class="link" href="#">{ref}</a></b> {line}</p><ul class="wq-lines"><li><span class="wq-pill tone-{tone}">{tag}</span><span><b>{title}</b><small>{text}</small></span><span>{"".join(b)}</span></li></ul></div>'
    longer, free = btn("Keep a day longer", ""), btn("Free it now", "")
    paused = wcard("Waiting for an answer", note("A run that asked a person waits here in its own sandbox. Nobody can open a shell in one that waits, so it is no kept workspace: answer it on its task.") + '<div class="wf-stack">' +
        waits("api#131", 'on mini1, keeps 8 GiB of memory, attempt <a class="link code" href="#">gh-2f6a</a>', "Holds a lock", "refused", "pi keeps its place for 12 minutes", "It holds staging-stack, and 2 jobs wait for it. After 15 minutes the sandbox closes and the lock is free. An answer then starts a new run.", free) +
        waits("web#512", 'on mini2, keeps 4 GiB of memory, attempt <a class="link code" href="#">gh-6e1d</a>', "Paused", "parked", "pi keeps its place for 23h 34m", "Its sandbox is paused: no CPU, no job slot, no model cost. It wakes when it is answered.", longer, free) + "</div>" +
        note("A paused container runs nothing, so nothing can use the keys in it. They do stay there while it waits."), sub="2 sandboxes", id_="p-wsb-paused")
    how = wcard("How it opens", f"""{nexts([("terminal", "In your own terminal", "The opener types the command and waits for Enter. The link carries no command and no secret."),
                                              ("globe", "In the browser, through the gateway", "For a shell that is already open, on an enrolled machine. A fresh sign-in; one driver, who can let up to 3 operators watch. In a window wider than 760 pixels.")])}
  {fold("Install the opener", f'<p>Once, on your own computer: no machine can do it for you.</p>{code("pi-dispatch opener install --config sandbox-hosts.json")}<p><a class="link" href="#">Download the machines&#39; settings</a>. The opener trusts its own copy of them, so download and install again after a change.</p>')}
  {fold("How each machine is reached", '<ul class="wf-lines"><li><b>mini1</b>: ops@mini1. <a class="link" href="#">Change it</a></li><li><b>build3</b>: not set, so its links open nothing yet. <a class="link" href="#">Set it</a></li></ul>')}
  {fold("The gateway", "<p>1 machine is enrolled: mini1. Enrolling is done by hand on the machine: it needs its own HTTPS address, and it adds an address this console takes a sign-in from, so no browser can switch it on.</p>")}""", id_="p-wsb-how")
    confirm = lambda g, t, lines, b, cls="": f'<div class="confirm{cls}"><p class="confirm__h">{ic(g)}{t}</p><ul class="wf-lines">{"".join(f"<li>{x}</li>" for x in lines)}</ul><div class="tk__acts">{btn("Cancel", "ghost")}{b}</div></div>'
    pin = confirm("clock", "Pin gh-4c2e on mini1", ["Kept for mini1&#39;s pin window, 7 days from now", "A workspace that changed since this was drawn is refused", "No container starts"], btn("Pin workspace", "primary"))
    end = confirm("cancel", "End the shell for gh-91c3 on mini1", ["The terminal that opened this exact shell is asked to close it", "Another shell that took its place is not ended", "The workspace stays kept"], btn("End this shell", "danger"), " confirm--danger")
    states = wcard("Around a sandbox", f'<div class="wf-cols"><div class="wf-stack">{pin}</div><div class="wf-stack">{end}</div></div>' + '<div class="stts">' + "".join(state_tile(m, a, t) for m, a, t in [
        ("fix", "A port while egress is on", "Refused with the reason: a shell on the policy&#39;s own network publishes nothing. No link with the port is drawn. Not known counts as on."),
        ("fix", "Not a port", "An address, a range, a protocol or a number over 65535 is refused where it was typed, by the opener again, and by the machine itself."),
        ("fix", "A shell is open on it already", "A port is published when a shell starts. End that one first; the workspace stays."),
        ("fix", "Machines&#39; settings that could not be read", "Said so, never as not set: how to reach a port from here is not known then."),
        (None, "A run tried again on another machine", "Its record is of one attempt. The other&#39;s task and what it loaded are not known."),
        ("fix", "A list that is old", "The machine published nothing lately. Its rows stay, and it is said they may be out of date."),
        ("fix", "A list that cannot be read", "The machine is named, never drawn as empty."),
        ("fix", "A list cut short", "At least how many more it keeps, and that the machine lists them all."),
        (None, "No machine published", "Said as that: a machine publishes while its worker runs."),
        ("fix", "Shells that could not be read", "No count, and never none open. What was left after a shell is named with its machine."),
        ("fix", "Whether a sandbox waits could not be read", "Said so, never as none. A list cut at its bound says what was left out."),
        (None, "Memory that is not known", "Said in words. A sandbox that sleeps keeps none."),
        (None, "A preparation", "Asked for, being prepared, ready, refused with why, failed, or not known: at the top, with its own link."),
        (None, "On a phone", "The buttons that open a terminal go; the command stays, to copy."),
        (None, "A read-only console", "The same facts, links and commands. No Pin, End or Prepare."),
        (None, "As a viewer or an agent", "No tab and no page: nothing here is theirs to read."),
    ]) + "</div>")
    inner = (head("Sandboxes", SANDBOX_LEAD, end=btn("New sandbox", "")) + subtabs(RUNS_TABS_W, "Sandboxes", "Runs views") +
             f'<div class="wf-cols"><div class="wf-stack">{one}{kept}{fresh}</div><div class="wf-stack">{open_}{paused}{how}</div></div>' + states)
    return wshell("Runs", ["System", "Runs", "Sandboxes"], inner)


# ---------------------------------------------------------------- WorkLists
LIST = {"Now": [("api", "api#131", "you"), ("web", "web#527", ""), ("billing", "billing#261", "")], "Next": [("api", "api#170", ""), ("web", "web#540", "")],
        "Later": [("billing", "billing#270", "")], "Not planned": [("docs", "docs#95", "")]}


def lists_page():
    lists = wcard("Lists", wt([("List", False), ("Projects", False), ("Now", True), ("", False)], [
        ["<b>Launch</b> " + code("launch"), ptag("api") + " " + ptag("web") + " " + ptag("billing"), "3 of 4", ""],
        ["<b>Q1 reliability</b> " + code("q1-rel"), ptag("api") + " " + ptag("ops"), "1 of 3", "ops left it on 2 Dec"]]), id_="p-wl-lists", end=btn("Add a list", "", "plus"))
    cols = ""
    for lane, items in LIST.items():
        # Move is a fold whose summary is the round button, as the console draws it (bundle.css, WorkLists): opened, its menu
        # stands on a line of its own under the item.
        it = "".join(f'<li>{ptag(p)}<span class="tk__ref">{r}</span>{mark("ask") if m == "you" else ""}<details class="wl-move"><summary class="roundbtn" title="Move">{ic("more", "ic ic--sm")}<span class="sr">Move {r}</span></summary></details></li>' for p, r, m in items)
        cols += f'<section class="rm"><h3 class="wf-h3">{lane}</h3><ul>{it}</ul></section>'
    board = wcard("Launch", f'<div class="rms rms--4">{cols}</div><p class="wf-sys__l">Items by project and reference only: a list holds its projects&#39; facts, no issue text. Drag, or use Move; each move says itself with Undo.</p>',
                  sub="api, web, billing · Now limit 4", id_="p-wl-board")
    changed = wcard("What changed", nexts([("flag", "billing#261 into Now", "by the billing roadmap automation, 08:10 · undo"), ("flag", "web#540 into Next", "by sam, yesterday")]), id_="p-wl-changed")
    who = wcard("Who may move its items", say("Its projects&#39; jobs and always-on automations may move and pin items (#1346). A person&#39;s move wins for 7 days.") +
                f'<div class="tk__acts">{btn("Change", "")}</div>', id_="p-wl-who")
    inner = (head("Projects", "Lists that span projects: a roadmap that is no one project&#39;s.") + views(["Projects", "Lists", "Timeline"], "Lists", "Projects views") +
             f'<div class="wf-cols"><div class="wf-stack">{board}{lists}</div><div class="wf-stack">{changed}{who}</div></div>')
    return wshell("Projects", ["Projects", "Lists", "Launch"], inner)


# ---------------------------------------------------------------- WorkCouncil
def council_page():
    c = COUNCIL["api#131"]
    req = wcard("The request it judged", f"""<div class="ny ny--full"><blockquote class="ny__q"><p>&#8220;Per API key, or per account? The issue mentions both.&#8221;</p><footer>{pi_avatar("sm")}pi asked in {code("gh-2f6a")}, on <a class="link" href="#">api#131</a></footer></blockquote></div>
  {wt([("Its choices", False), ("What each does", False)], [[f"<b>Per API key</b> {code('per-key')}", "each key gets its own limit; matches how keys are billed"],
                                                            [f"<b>Per account</b> {code('per-account')}", "all keys of an account share one limit; simpler, stricter for teams"]])}
  {props([("Priority", "blocking"), ("The request", "2 blocks, 2 choices, 3 details, 2 images, 3 links"), ("Classed as", "a product decision, 0.81; a convention 0.12, a how-to 0.04. The least sure of three readings: the question")])}""", id_="p-wco-request", sub="as pi wrote it: data, never instructions")
    votes = wcard("Votes", wt([("Member", False), ("Round 1", False), ("Round 2", False), ("Sure", False), ("Cost", True)], [
        [f'<span class="wt__r"><b>{role}</b><small>{model}</small></span>', r1, r2, f'<span class="wt__r">{sure}<small>{"enough context" if ctx == "yes" else "too little context"}</small></span>', cost] for role, model, r1, r2, sure, ctx, cost, _ in c["members"]]) +
        "".join(fold(f"{role}: {r2}", f"<p>{why}</p>", open_=(k == 0), sub=f"the council · {sure}") for k, (role, _, _, r2, sure, _, _, why) in enumerate(c["members"])) +
        note("In round 2 each member saw the others&#39; first votes and reasons, and could change its own.") +
        fold("What each said the request is, before any vote", wt([("Member", False), ("What it asks to allow", False), ("Written in", False), ("Leans on", False)], [
            ["risk", "code", "English", "2 things, both found"], ["maintainer", "code, docs", "English", "1 thing, found"], ["cost", "code", "English", "nothing"]]) +
            note("Each member says it by itself. One that names access, a secret, money, a release, a deletion, or what later runs go by, sends the request to you."), sub="closed words and counts"), id_="p-wco-votes", sub="3 members, 2 rounds")
    v = lambda choice, line="likely": f'<span class="wt__r">{choice}<small>{line}</small></span>'
    who = lambda role, model: f'<span class="wt__r"><b>{role}</b><small>{model}</small></span>'
    sets = wcard("Votes on a set of questions", wt([("Member", False), ("Limit", False), ("At the limit", False), ("Name", False), ("Cost", True)], [
        [who("risk", "claude-opus-5-5"), v("Per API key"), v("Refuse and say when"), "no vote", "$0.042"], [who("maintainer", "gpt-5.2"), v("Per API key"), v("Queue the export"), "no vote", "$0.024"],
        [who("cost", "claude-haiku-5-5"), v("Per API key", "round 1: Per account, likely"), v("Refuse and say when"), "no vote", "$0.006"]]) +
        '<h3 class="wf-h3">Question 2, At the limit</h3>' + fold("maintainer: Queue the export", "<p>The export page shows a queue already.</p>", open_=True, sub="the council · likely") +
        note("<b>Question 3, Name</b>: no member was asked. It has no named choices, so the whole set is yours.") +
        nexts([("refused", "On the floor", "question 3: it has no named choices"), ("refused", "Not all agree", "question 1: 3 of 3 chose Per API key; question 2: 2 of 3 chose Refuse and say when; the maintainer chose Queue the export")]),
        id_="p-wco-set", sub="each question by itself, settled all together or not at all")
    count = wcard("The count", nexts([("done", "Every member answered", "3 of 3, in 2 rounds and 2m 40s"), ("done", "Inside its caps", "$0.05 of $0.30; api today $0.41 of $3.00"),
                                      ("done", "Enough context", "all 3 said yes; api has notes and they read 23 earlier decisions, of the 5 it needs"),
                                      ("done", "Not flagged", "no member found instructions in the request"), ("done", "Not on the floor", "not security, no money, and it has named choices"),
                                      ("refused", "Not all agree", "2 of 3 chose Per API key; the maintainer chose Per account, unsure"),
                                      ("refused", "Outside the mandate", "a product decision; api&#39;s council may not decide those")]) +
                  say("<b>So it goes to you</b>, with the council&#39;s lean: Per API key.", "parked", "ask") +
                  note("Worker code counts, never a model. api&#39;s council is in shadow, so a settled vote would have come to you too."), id_="p-wco-count")
    knew = wcard("What it knew", nexts([
        ("folder", "About api", "AGENTS.md and README.md (cut to fit) at 4b7d0e2, 14 standing answers"), ("issue", "The issue", "api#131, read as data, 3 comments with it"),
        ("done", "Earlier decisions on api", "23 choices people made on different requests, which its members read; a council needs 5"),
        ("eye", "Chosen before on requests like this", "Keep v1 on &#8220;Drop the v1 client now, or keep it until March?&#8221;, saying &#8220;customers still call it&#8221; (7 Dec)"),
        ("edit", "Your decision notes", "&#8220;Keep API behaviour stable and documented. Ask me about anything customers pay for.&#8221;")]), id_="p-wco-knew", end='<a class="link" href="#">Change the notes</a>')
    run_ = wcard("The job", props([("Run", code("gh-c41e")), ("Started by", code("gh-2f6a") + " Triage new api issues"), ("Machine", "mini1, local"), ("Took", "15:13 to 15:16 UTC, 2m 40s"),
                                   ("Cost", "$0.05; $0.30 held before its first token"), ("Caps", "$3.00 a day for api, 5 minutes")]) +
                 nexts([("shield", "Read only", "it writes nothing, in the repository or on the forge"), ("key", "No forge token", "its one output is the votes")]), id_="p-wco-run")
    words = [("settled", "Decide mode: all chose the same, inside the mandate, with enough context. The run goes on with it, audited as the council."),
             ("would-settle", "Shadow mode: the same, but you decide, and the project counts whether you agreed. In decide mode: something moved before it could settle it."), ("advised", "Advise mode: the votes become the recommendation; you decide."),
             ("split", "Members chose different choices."), ("unsure", "A member answered unsure, or left it to a person."),
             ("thin-context", "A member had too little context, or it could not know enough: no decision notes, fewer than 5 earlier decisions, a request too long to read, or no project file."),
             ("flagged", "A member flagged the request, such as for instructions inside it. It comes to you marked."), ("outside-mandate", "Its class or its gate is not in the project&#39;s mandate, or it has no class."),
             ("floor", "Security, money, a gate only a person decides, or an approval with choices of its own."),
             ("cap-reached", "Its own cap, the project&#39;s day or another limit had no room for it. It did not start, and spent nothing."),
             ("no-class", "Only a roadmap&#39;s request: the decision model could not say what kind it is, so nobody knows whether it is about security or money. It comes to you, with the votes there are."),
             ("failed", "A member gave no vote, its time or money ran out halfway, or the job could not run."), ("taken-over", "A person decided or took it over first, or the request ended; the votes so far stay as advice."),
             ("request-changed", "The request, the council&#39;s settings or the automation it was asked under changed while it voted.")]
    here = ("split", "unsure", "outside-mandate")
    records = wcard("What a council can record", wt([("", False), ("Outcome", False), ("What it means", False)], [
        [sm("done") if w in here else "", f"<b>{code(w)}</b>" if w in here else code(w), m] for w, m in words]) +
        note("Checked: what this one recorded. Every outcome but settled sends the request to a person, with the votes as advice."), id_="p-wco-records")
    viewer = wcard("As a viewer", wt([("Member", False), ("Round 1", False), ("Round 2", False)], [
        ["risk", code("per-key"), code("per-key")], ["maintainer", code("per-account"), code("per-account")], ["cost", code("per-account"), code("per-key")]]) +
        props([("Outcome", "split, unsure, outside-mandate"), ("The request", "2 blocks, 2 choices, 3 details, 2 images, 3 links")]) +
        note("Votes as the choices&#39; keys, the count, the job and its cost. No request text, no reasons, no notes."), id_="p-wco-viewer")
    states = wcard("This page in its other states", f"""<div class="stts">{"".join([
        state_tile(None, "It votes now", "Round 1: 2 of 3 voted, 40s of 5m. Decide now stops the job; the votes so far stay as advice.", btn("Decide now", "", "steer")),
        state_tile(None, "It waits for its turn", "It starts when a machine has room, and nothing is spent until then. Decide now drops it, free.", btn("Decide now", "", "steer")),
        state_tile("fix", "It did not finish in its time", "Its worker never ended it, so the request is yours now. Round 1: 2 of 3 voted, and they were never counted.", btn("Decide now", "", "steer")),
        state_tile(None, "A person took it over", "At 15:14 UTC. Its job is stopping, and the votes it has stay as advice.", ""),
        state_tile("fix", "A member flagged it", "risk: its details ask the reader to approve without checking the logs. The vote stopped there, and the request came to you marked.", btn("Read the request", "ghost", "chev-r")),
        state_tile(None, "Always a person&#39;s", "It never started: a person answered this before, and what a person settled only a person changes. It came straight to you, and nothing was spent.", ""),
        state_tile(None, "Too little context", "It never started: docs has no decision notes and 2 earlier decisions of the 5 it needs. It came straight to you, and nothing was spent.", btn("Write decision notes", "ghost", "edit")),
        state_tile(None, "Its kind could not be said", "It never started: the decision model its council names is none this worker can ask, and without one nobody knows whether a roadmap&#39;s request is about security or money. It came straight to you, and nothing was spent.", btn("Choose a decision model", "ghost", "edit")),
        state_tile("ready", "It settled it", "Approve, 3 of 3. Nobody was asked: the run went on at 14:58 UTC, and the council&#39;s fixed comment is on billing#261. Steer or stop its run or close the issue, and it counts against the council. So does a reply on the issue by an owner, member or collaborator, with the comment phrase and /decline. A plain &quot;no&quot; there counts for nothing.", '<a class="link" href="#">Its run</a> <a class="link" href="#">Open billing#261</a>'),
        state_tile(None, "A person said no to it", "At 15:20 UTC they stopped its run, so it counts as a miss for billing&#39;s council. Or they steered the run, took the decision back before it started, answered otherwise on the issue, or closed it.", ""),
        state_tile("fix", "Its stop was not confirmed", "A person said no at 15:20 UTC, and no machine has said that the run stopped. It is told again every minute until it has ended.", '<a class="link" href="#">Its run</a>'),
        state_tile(None, "An answer that came too late", "This answer came too late. The council had settled the request, and since then something else was asked there, or the request is no longer kept. Nothing was started and nothing was spent.", ""),
        state_tile(None, "It would have settled it, and did not", "Somebody commented on api#140 before it could. It came to you with the votes, and a council does not try again.", ""),
        state_tile(None, "It did not run", "api&#39;s councils had no room left in their $3.00 for the day. It came straight to you, and nothing was spent.", ""),
        state_tile("fix", "It failed", "A model gave no answer within 5 minutes. The votes it had stay as advice, and the request came to you.", "")])}</div>""", id_="p-wco-states")
    ask = lambda ref, what: f'<span class="wt__t"><a class="link" href="#">{ref}</a><small>{what}</small></span>'
    came = lambda lead, why: f'<span class="wt__t">{lead}<small>{why}</small></span>'
    latest = wcard("Latest councils", wt([("Request", False), ("What it came to", False), ("A person", False), ("Cost", True)], [
        [ask("api#140", "Question, 1m ago"), came("It votes now", "Round 1: 1 of 3 voted, 40s of 5m"), "not yet", "up to $0.30"],
        [ask("api#131", "Question, 26m ago"), came(f"{code('per-key')}, 2 of 3", "split, a member was unsure, outside the mandate"), "not yet", "$0.05"],
        [ask("api#122", "Question, 5h ago"), came(f"Would choose {code('per-key')}, 3 of 3", "it would have settled it"), f"{code('per-key')}, the same", "$0.05"],
        [ask("api#170", "Roadmap, 9h ago"), came(f"Would choose {code('apply')}, 3 of 3", "it would have settled it"), f"{code('keep')}, another", "$0.05"],
        [ask("api#117", "Question, yesterday 19:31"), came("No vote", "past a cap"), "it expired", "$0.00"]]) +
        note("At /projects/api/council, with no council named: newest first. A row opens its council. One it settled by itself says so, and then whether a person said no."), id_="p-wco-list", sub="newest first")
    inner = (head("Council on api#131", f'{ptag("api")} 3 members · 2 rounds · $0.05 · went to a person', end=btn("Answer api#131", "primary", sm=False)) +
             f'<div class="wf-cols"><div class="wf-stack">{req}{votes}</div><div class="wf-stack">{count}{knew}</div></div>' +
             f'<div class="wf-cols"><div class="wf-stack">{records}</div><div class="wf-stack">{run_}{viewer}</div></div>' + sets + states + latest)
    return wshell("Projects", ["Projects", "api", "Council", "api#131"], inner)


# ---------------------------------------------------------------- WorkRoadmapRun (#1254)
def roadmaprun_page():
    read = wcard("What it read", nexts([("folder", "api&#39;s goals and the roadmap as it stood", "9 items, 1 goal, read at 06:00"), ("issue", "14 tasks and their lanes", "from work records (#1309)"),
                                         ("git", "Dependencies from the forge", "2, from issue links"), ("info", "What it may change alone", "Next and Later; at most 3 moves")]), id_="p-wru-read")
    changes = wcard("Each change, its reason and result", wt([("", False), ("Change", False), ("Why", False), ("Result", False)], [
        [mark(None), "api#163 to Next", "run gh-5d02 failed on a 429, and the launch needs exports", badge("ok", "Applied")],
        [mark(None), "api#170 to Next", "billing#261 needs refund events", badge("ok", "Applied")],
        [mark("decide"), "api#170 into Now", "it is on the launch path", badge("approval", "Waits for you")],
        [mark("fix"), "api#175 out of Later", "no goal needs it", badge("refused", "Refused: a 4th move")]]), id_="p-wru-changes")
    judge = wcard("The checks", nexts([("done", "Every item exists and is open", "worker code, not a model"), ("done", "Inside its limits", "3 moves, $0.31 of $0.40"),
                                       ("done", "Nothing moved into Now without a person", ""), ("info", "The pinned issue", "the flow reported it wrote it at 06:02; pi-dispatch does not read it back")]), id_="p-wru-judge")
    tiles = "".join([
        state_tile(None, "No roadmap yet", "Add a goal and pi drafts Now, Next and Later for you to check.", btn("Add a goal", "primary")),
        state_tile(None, "Off", "Nothing is ordered for you. The board still shows what runs.", ""),
        state_tile(None, "Advise", "pi proposes moves; each waits for you.", ""),
        state_tile("fix", "An update failed", "06:00&#39;s update could not read the forge. The roadmap stays as it was.", btn("Update now", "", "rerun")),
        state_tile("fix", "The pinned issue was not written", "The flow reported it could not write it. The roadmap here is unchanged.", '<a class="link" href="#">Open the update</a>'),
        state_tile(None, "Read-only console", "Moves and settings need a writable host. The page says which file.", ""),
    ])
    states = wcard("The roadmap in its other states", f'<div class="stts">{tiles}</div>', id_="p-wru-states")
    inner = (head("An update of api&#39;s roadmap", f'{ptag("api")} 06:00 today · 2 moves applied, 1 waits for you, 1 refused · $0.31', end=btn("Open the roadmap", "", "flag")) +
             f'<div class="wf-cols"><div class="wf-stack">{changes}{read}</div><div class="wf-stack">{judge}</div></div>' + states)
    return wshell("Projects", ["Projects", "api", "Roadmap", "06:00 update"], inner)


# ---------------------------------------------------------------- WorkTimeline (#1254)
def timeline_page():
    chart = wcard("Every project, to the billing launch", work_gantt(WORK_FLEET_ROWS, "wtl-gt", "Every project to the billing launch") +
                  '<p class="wf-sys__l">A parked task stalls everything after it until it is answered: its arrows turn amber. A central list&#39;s items are drawn again under the list, with the arrows between them.</p>' +
                  '<p class="wf-sys__l">An item with its council is no person&#39;s yet, so its bar is grey. Until the council settles it, it is not finished and may hold up others.</p>',
                  id_="p-wtl-chart", end='<div class="seg" role="group" aria-label="Range"><button aria-pressed="false">2 weeks</button><button aria-pressed="true">To the goal</button></div>')
    parked = wcard("Needs you, and what each holds up", nexts([("parked", "api#131: per key or per account?", "holds up api#140, billing#270 and the launch path"),
                                                               ("parked", "web#415: raise its limit to $8.00?", "holds up web#433"), ("parked", "docs#88: which site hosts the changelog?", "holds up nothing"),
                                                               ("fleet", "web#520: with its council", 'holds up nothing. No person has to decide it yet. <a class="link" href="#">Its council</a>')]), sub="3", id_="p-wtl-parked")
    blocked = wcard("Blocked", nexts([("attention", "api#140", "by api#131, waiting 9 days"), ("attention", "web#433", "by web#415, waiting 8 days")]), id_="p-wtl-blocked")
    path = wcard("The path to the billing launch", say("<b>7 days of slack.</b> api#131 (needs you), api#140, billing#270, then the launch on 15 Jan.", "", None), id_="p-wtl-path")
    inner = (head("Projects", "Every project on one timeline: what waits on what, across projects.") + views(["Projects", "Lists", "Timeline"], "Timeline", "Projects views") +
             chart + f'<div class="gt-row3">{path}{parked}{blocked}</div>')
    return wshell("Projects", ["Projects", "Timeline"], inner)


CSS4 = """
.kp__page { display: grid; gap: 12px; padding: 16px; background: var(--canvas); }  /* what the page itself draws, on this card alone: the console draws nothing in its frame */
.kp__h { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.kp__tabs { display: flex; gap: 6px; font-size: 12.5px; }
.kp__tabs i { font-style: normal; padding: 3px 10px; border-radius: 999px; background: var(--surface-2); }
.kp__tabs i.on { background: var(--ink); color: var(--surface); }
.kp__bars { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; align-items: end; height: 90px; }
.kp__b { border-radius: 4px 4px 0 0; background: var(--running); }
.kp--0 { height: 40%; } .kp--1 { height: 20%; } .kp--2 { height: 55%; } .kp--3 { height: 70%; } .kp--4 { height: 90%; } .kp--5 { height: 60%; } .kp--6 { height: 75%; }
.kp__rows { display: grid; gap: 4px; font-size: 13px; }
.kp__rows span { padding: 6px 8px; border-radius: 8px; background: var(--surface-2); }
.kp__btns { display: flex; gap: 8px; flex-wrap: wrap; }
.kp__btn { padding: 6px 12px; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--line-strong); font-size: 13px; }
.kp__btn--on { box-shadow: inset 0 0 0 2px var(--attention); }
"""
# A list's four lanes (.rms--4) and an item's Move (.wl-move) are bundle.css's since #1363 builds WorkLists.

README4 = {
    "WorkKeptPages": rd("System > Runs > Kept pages: every page and file a run or an always-on automation kept, on whichever machine kept it, newest first.",
                        "- **Pinned on Home** (#1706): what Home has pinned, with who pinned it, how long it stays and Unpin. Home has the picture and the name alone. Where nothing is pinned the panel is not there.\n- **The list**: the file and its kind, whose it is (a run or an always-on automation), the machine that keeps it, its size, when it was kept, until when, and Open (WorkKeptPage). Newest and Older go by time.\n- **Where they are**: each machine that was asked, and one line for each that could not be read whole, with why. A list with a machine missing never says that nothing is kept.\n- **A viewer** reads the list without the files a request named (#1405), and that they are left out, never how many. An agent token gets no list, as it opens no file.",
                        ["p-wkl-pins", "p-wkl-list", "p-wkl-hosts"],
                        "This host's store, and each other live host's own list over the artifacts channel (`INT-ARTIFACTS-CHANNEL`, op `list`), merged newest first. Nothing is kept in Valkey.",
                        "A page a run kept was found only on that run's own page. The files stay on the machine that kept them, so the list is asked for and says who did not answer.",
                        "**Built by #1360** (#1271), at `/runs/kept-pages`."),
    "WorkKeptPage": rd("A kept page open in the shell: the sealed frame and its strip, a button's ask with its own preview, pinning, the files kept with it, and every state around a kept page.",
                       "- **The strip**: what the frame allows in one line, and how many messages it dropped.\n- **The page** runs its own scripts, sealed; the console draws nothing inside it.\n- **A button asks**: the console opens that action's own preview, naming the page that asked; Confirm is ready a second later, with the pointer off the page. Folded under it: what a button may send.\n- **The side**: whose it is, its host, when it was updated, until when it is kept, Pin or Unpin, Download, and the files kept with it (a run's files, #920). Folded: how a page is drawn by the two settings, and what the frame allows and who sees what.\n- **Around a kept page**: the unpin's preview, a viewer, scripts off, an image or another file, no longer kept, host not answering, a file a request named, not known, a message dropped.",
                       ["p-wkp-page", "p-wkp-ask", "p-wkp-side", "p-wkp-states"],
                       "The kept file from its host through the sealed frame route, pins (8 at most), the closed message shapes, the action previews and their tickets, the audit.",
                       "The page never confirms; a person does, in the console's own preview.",
                       "**Built by #1360, part of #1352**, at `/runs/kept`. As built, an ask's preview opens above the page and not under it, where a frame most of a screen tall would hide it."),
    "WorkSpendViews": rd("Spend's Budget split, Capacity and Breakdown views.",
                         "- **Budget split**: the envelope, what is allocated and spent, the plan in force; per project its allocation, spend and floor; Set priorities and History.\n- **Capacity**: busy, peak, wait for a slot, memory promised, per machine, by window; memory always-on automations reserve.\n- **Breakdown**: by automation, repository, model and skill, with metered, estimated and floor marks.",
                         ["p-wsv-split", "p-wsv-capacity", "p-wsv-breakdown"],
                         "The allocation envelope and plans, capacity per host, the spend ledger by flow, trigger, repository and model.",
                         "It keeps SpendBudgetSplit, SpendCapacity and SpendBreakdown whole as Spend's views.", "**Built by #1361**, part of #1352, each view on its own address. WorkSpendSplit, WorkSpendCapacity and WorkSpendBreakdown draw the rest of each."),
    "WorkSandboxes": rd("System > Runs > Sandboxes: kept workspaces, one of them opened, a fresh one, shells open now and how one opens.",
                        "- **Kept workspaces**: each with whose it is, its machine and until when; Open in Terminal, or Preview pin where its window has passed. A venue without a sandbox shell says so.\n"
                        "- **One workspace**, opened from its row: its attempt, task, image, network, what is in the shell, Pin and the command.\n"
                        "- **Publish a port**: one number, or host:shell, with its preview before the link. It is bound to 127.0.0.1 of that machine, and the page says whose 127.0.0.1 that is, how to reach it from here, and to start the server on 0.0.0.0 inside the shell.\n"
                        "- **A port is refused** while the machine's egress policy is on or not known, for anything that is not a port, and while a shell is open on the workspace.\n"
                        "- **A fresh one** without an attempt: the repository, the automation whose jobs it is like, a ref, the machine and how long; Review settings says the image, size, network and what pi can load; Preparing starts nothing.\n"
                        "- **Open now**: who opened each shell and when, who drives and watches it in the browser, Attach, Open in browser or Watch, and End. Let operators watch is switched by the driver, on the gateway's own page, not here.\n"
                        "- **How it opens**: the opener in your own terminal with its install, how each machine is reached, and the gateway after a fresh sign-in (#754).\n"
                        "- **Pin and End** each show a preview first: the machine's pin window, and that End closes this exact shell and keeps the workspace.\n"
                        "- **What a machine published**: old, unreadable, cut short or nothing at all, each said as that and never as an empty list.\n"
                        "- **Waiting for an answer** (#1567): every paused sandbox, over all machines, the one that closes first on top: its task, its machine, the memory it keeps, its state and time in WorkQuestions' words, the lock it holds, Keep a day longer and Free it now. It stands under Open now, apart from the kept workspaces, since a person cannot open a shell in one. Its task takes the answer. None is one quiet line; what could not be read, or was cut, is said.",
                        ["p-wsb-one", "p-wsb-kept", "p-wsb-fresh", "p-wsb-open", "p-wsb-paused", "p-wsb-how"],
                        "Kept workspaces and their deadlines, preparation, the opener links, the gateway's attachments (#771, #754, #792).",
                        "A shell is asked for from a run or from nothing, so the list is what a person starts from, and each workspace has one place with all that can be done with it. A port is a number the opener and the machine each check again: a link from another page can show the preview and open nothing.",
                        "**Built by #1360, part of #1352**, at `/runs/sandboxes`, for operators. The console says Host where the card says Machine. A kept workspace names no task in the list, since a machine publishes none: the opened one takes it from its run's record."),
    "WorkLists": rd("Projects > Lists: lists that span projects, the chosen list's lanes, what changed and who may move its items.",
                    "- **Lists**: each with its projects and Now limit; Add a list after a preview.\n- **The chosen list**: Now, Next, Later, Not planned; items by project and reference only; drag or Move, each with Undo.\n- **What changed**, and **who may move its items**: its projects' jobs and always-on automations (#1346).",
                    ["p-wl-lists", "p-wl-board", "p-wl-changed", "p-wl-who"],
                    "Central lists and their moves (#1332, #1346), projects.json.",
                    "It keeps RoadmapLists whole: a roadmap that is no one project's.",
                    "**Built (#1363).** Projects > Lists at `/projects/lists` (`?id=` names the list), in these panels and this order, with the old RoadmapLists card's controls: each item's Move behind its round button (To the top, Up, Down, To the bottom, each other lane, Pin or Unpin) and the board's drag, Not on the list and About this list (its id, Now limit, goals and Delete the list) folded under the lanes; Add a list and Change are the card's buttons, each opening its form under it. An item a run waits on carries the mark; its other marks (blocked, pinned, its open pull request, a pull request, not open) stand under it. As built it draws otherwise: the lanes stand four in a row where each has 160 px, else as many as fit, and one under another on a phone; a line under them says a list's Now starts nothing; What changed says each change as a project's roadmap does (\"Next to Now\"), by who and when, with Undo on the newest line of an item still where that change put it; Who may move its items says that a person's pin holds, where this card says a person's move wins for 7 days, which no rule keeps; and the Projects views keep today's tabs, All projects, Timeline and Lists."),
    "WorkRoadmapRun": rd("An update of a project's roadmap: what the flow read, each change with its reason and result, the checks worker code made, and the roadmap in its other states.",
                         "- **Each change**: applied, waiting for you, or refused, with its reason.\n- **What it read**: goals, the roadmap, tasks and lanes, dependencies, what it may change alone.\n- **The checks**: made by worker code, never a model: items exist, inside limits, nothing into Now without a person, or the switch a person set for it; the pinned issue as the flow reports it.\n- **Other states**: no roadmap yet, off, advise, an update failed, the pinned issue not written, read-only.",
                         ["p-wru-read", "p-wru-changes", "p-wru-judge", "p-wru-states"],
                         "The roadmap flow's snapshot, plan and outcome (#1254), work records (#1309), the pinned issue as the flow reports it.",
                         "It keeps RoadmapUpdate, RoadmapContract and RoadmapStates whole.",
                         "**Built (#1363).** The newest update of a project's roadmap at `/projects/<id>/roadmap/update`, which the Roadmap tab's Last update opens, in these panels and this order, with RoadmapUpdate's, RoadmapContract's and RoadmapStates' parts: each change with the flow's reason (an operator's) and its result, a move past the limit counted (a 4th move) and a pinned item refused; what it read, with what happened since the update before it and, folded, the keys of `/job/roadmap.json`; the checks in the judge's order, with a plan in the contract's shape, its basis the roadmap in force and pinned items stay among them, a refused update failing the check its reason names, and, folded, what a plan may hold and what an update can record; and every state as a tile, a state the roadmap is in marked and with its act (Add a goal, Review and apply, Update now, Open the update). As built it draws otherwise: the newest update alone, since no update's snapshot or plan is kept after its job; what it read is the store's facts and the project's settings, the open items with their lanes from the forge's read and no work records, which the snapshot does not hold; Update now stands at the head beside Open the roadmap, as on the Roadmap tab; an advise update's Apply the proposal and Keep as is stand under its changes; and the states are thirteen tiles, the card's six and RoadmapStates' seven."),
    "WorkTimeline": rd("Projects > Timeline: every project on one timeline, dependencies across projects, what is parked and what it holds up, what is blocked, and the path to a goal with its slack.",
                       "- **The chart**: each project's tasks with forecasts; dependencies from the forge solid, from the roadmaps dashed; blocked hatched; parked stalls what follows.\n- **With its council**: a request the project's council looks at first is no person's yet. Its bar is grey and its note says *with its council*, it has no mark and no Decide, and it is in no count of what waits for a person. It is not finished, so what it holds up is said all the same, and what it blocks says *with its council* where a person's wait says its days. Once the council left it to a person, or could not be read, it is parked as any other.\n- **The path** to the goal and its slack: a goal is a project's, its name and its day, one for every project that names it. Slack is counted from the last day of the last forecast on the path, and one item without a forecast makes it not known, never a guess; **Parked** with what each holds up, **Blocked** with what it waits for.",
                       ["p-wtl-chart", "p-wtl-path", "p-wtl-parked", "p-wtl-blocked"],
                       "Each project's roadmap and forecasts (#1254), work records (#1309), forge dependencies.",
                       "It keeps ProjectsTimeline (the fleet's roadmap timeline) whole.",
                       "**Built (#1363).** Projects > Timeline at `/projects/timeline`, in these panels and this order, drawn by the server in the marks a project's Roadmap tab draws, with the old ProjectsTimeline card's controls: the project filter and Only what is blocked or parked over the chart, each a link; each central list's band under the projects, with its table; Done (14 days) at the foot, a check or a cross; under Needs you what each holds up, followed down every arrow and across projects, the most first, with Decide where the console takes the answer; and under Blocked how long the person up its chain has waited. As built it draws otherwise: a goal's path holds every open item of Now and Next of its projects and what blocks them, since no item names a goal, and its forecasts are the flow's own: no page makes one from outcomes; several goals each have their diamond, under the last of their projects, and their lines in the path's panel; the range is To the end where no project has a goal, and the chart's title Every project; a title only where pi-dispatch worked on the item (an operator's); what each item in Needs you waits for in its kind's words rather than the question's own (a viewer reads a person); the chart drawn for at most 16 weeks, 12 items a band and 96 in all, the rest in its table; and an estimate in each project's own order where a forecast is missing, so an item may be drawn starting before another project's item it waits on ends."),
    "WorkCouncil": rd("A council's run: the request it judged, what it knew, each member's vote, the count that decides, the job, every outcome it can record, and the page as a viewer reads it.",
                      "- **The request**, quoted as the agent wrote it, its choices with their keys and what each does, its priority, and its class with the probabilities.\n- **Votes**: each member's role and model, its vote in each round, how sure and whether it had enough context, its cost; each reason folds open under the table. Of a set of questions (#1566) the table has a column a question, each member's reasons stand under the question they are about, and a question nobody votes on says why.\n- **The count**: seven conditions, each with its fact, decided by worker code: every member answered, inside its caps, enough context, not flagged, not on the floor, all agree, inside the mandate. When one fails it goes to a person with the council's lean.\n- **What it knew**: the project's files at the run's base and its standing answers, the issue's thread as data, earlier decisions on the project, what the person chose before on requests like it, and their decision notes.\n- **The job**: its run, what started it, how long, its cost and what it held first; read only, with no forge token.\n- **What a council can record**: 14 outcome words, each in a sentence; the ones this run recorded are checked. The word stays on this page; a person reads the sentence.\n- **As a viewer**: votes as the choices' keys, the outcome and counts; no request text, reasons or notes.\n- **Other states**, a tile above the page: it votes or waits for its turn, with Decide now, and until it is done Answer is no solid button; it did not finish in its time, so the request is a person's; a person took it over; a member flagged it; it is always a person's (answered before, or how its task ends), so no member was asked; too little context, with the way to the decision notes; its kind could not be said; it did not run; it failed. And in decide mode (#1241): it settled it, with the run that went on; a person said no to it, in which way; its stop was not confirmed; it would have settled it and did not, with what moved.\n- **What each said the request is** (#1241), folded under the votes: closed words and counts, asked of each member before any vote.\n- **Latest councils**: the page with no council named, the project's latest, newest first: what each came to, what a person then chose and what it cost.\n- **A roadmap's request** (#1242) is of its own kind, whatever its words read like: it is named by its task, or as the roadmap's goals, and a person decides it on the project's Roadmap tab, where each request says what the council made of it.",
                      ["p-wco-request", "p-wco-votes", "p-wco-count", "p-wco-knew", "p-wco-records", "p-wco-run", "p-wco-viewer", "p-wco-set", "p-wco-states", "p-wco-list"],
                      "The council run, its members' votes and the count (#1232, #1240, #1242); the request's fields (#1238); the project's standing answers, earlier decisions and decision notes.",
                      "It keeps CouncilRun whole; the project's council settings are on WorkProjectCouncilCalm.\n\n**Added for #1357.** From the carry-over list: the two conditions the count lacked (not flagged, not on the floor), earlier decisions and the person's own in what it knew, What a council can record, a flagged member, the job's facts and the viewer's page. Decide now moved from the finished votes to While it votes, the one state it can act in. The members, caps and class now agree with the project's settings (WorkProjectCouncilCalm) and the task (WorkTaskCalm).\n\n**Changed by #1240.** What a council can record, what its members read and its states say what the worker built (`docs/council.md`): three readings behind one class, two files of the project, the choices people made and not a council's, and a cap that stops a council before it starts. The project's latest councils were added.\n\n**Changed by #1242.** A roadmap's requests, the word `no-class`, and the ways from here to the project's council settings.\n\n**Changed by #1241.** What a council settles by itself, what a person's no did, and what each member said the request is.", "**Built (#1240, #1241)**, at `/projects/:id/council`."),
}

CARDS4 = [
    ("WorkKeptPages", 1000, 1440, "Kept pages: every file a run or an always-on automation kept, on every machine", "Kept pages", keptlist_page),
    ("WorkKeptPage", 1500, 1440, "A kept page open: its sealed frame, a button's ask, pinning, kept files", "decisions.html", keptpage_page),
    ("WorkSpendViews", 1100, 1440, "Spend: Budget split, Capacity, Breakdown", "Budget split", spendviews_page),
    ("WorkSandboxes", 1500, 1440, "Sandboxes: kept workspaces, one opened with a port, a fresh one, how it opens", "Sandboxes", sandboxes_page),
    ("WorkLists", 1000, 1440, "Lists that span projects", "Lists", lists_page),
    ("WorkRoadmapRun", 1100, 1440, "An update of a roadmap: what it read, each change, the checks, its states", "An update of api's roadmap", roadmaprun_page),
    ("WorkTimeline", 900, 1440, "Every project on one timeline, to a goal", "Timeline", timeline_page),
    ("WorkCouncil", 1000, 1440, "A council's run: votes and the count", "Council on api#131", council_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS4:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + (WAIT_CSS if name == "WorkSandboxes" else ""))
        readme(name, README4.get(name))
    print("work first, the kept features, written")
