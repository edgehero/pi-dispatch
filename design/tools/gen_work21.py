"""Work first (#1352): a machine's own page and its settings, 24 Dec.

Cards:
- WorkHost (#1361, with #1422 and #1567): System > Fleet > a machine: what is wrong and its one action, its jobs, its room and what
  paused sandboxes keep of it, its week, its disk, where jobs run on it, its labels and its registry row, and doctor in full.
- WorkHostSettings (#1361, with #1321 and #1422): the same machine's Settings, each change a request its own worker carries out."""
from gen_work20 import *
from gen_work16 import disk_bar, disk_key, DISK, DISK_SET, TOTAL, OTHER, OURS, MAY, FREE, LOW, STOP, AGAIN

PMAC = "**Built by #1361**, part of #1352, with #1422's disk, #1321's labels and what a sandbox that waits keeps (#1567)."
MACHINE_VIEWS = ["Overview", "Settings"]


def pv(id_, title, body, sub=""):
    """A preview as its button opens it, beside the page's own parts."""
    return wcard(title, body, id_=id_, sub=sub)


def field(label, value, hint="", kind="text"):
    return text_(label, value, hint, kind)


def rq(state, text):
    marks = {"done": "ready", "refused": "fix", "noanswer": "fix"}
    return f'<li>{mark(marks.get(state))}<span><b>{text[0]}</b><small>{text[1]}</small></span></li>'


def ask(name, now, act):
    return [f"<b>{name}</b>", now, act]


# ---------------------------------------------------------------- WorkHost
WEEK = [0, 1, 1, 0, 1, 2, 2, 1, 1, 3, 2, 1, 0, 1, 2, 3, 3, 1, None, None, 1, 2, 1, 0, 1, 1, 2, 2]


def week_chart(slots):
    """28 blocks of six hours. A bar is the average of a block, its tick the most at once, the dashed line all slots."""
    w, h, out = 336, 96, []
    y = lambda v: h - v / (slots + .4) * h
    for i, v in enumerate(WEEK):
        x = i * 12 + 1
        if v is None:
            out.append(f'<rect class="hw-none" x="{x}" y="4" width="10" height="{h - 4}"/>')
            continue
        avg = v * .7
        out.append(f'<rect class="hw-bar" x="{x}" y="{y(avg):.1f}" width="10" height="{h - y(avg):.1f}"/>')
        if v:
            out.append(f'<line class="hw-peak" x1="{x}" x2="{x + 10}" y1="{y(v):.1f}" y2="{y(v):.1f}"/>')
    out.append(f'<line class="hw-slots" x1="0" x2="{w}" y1="{y(slots):.1f}" y2="{y(slots):.1f}"/>')
    return (f'<svg class="hw" viewBox="0 0 {w} {h}" role="img" aria-label="Slots in use, by six hours, over 7 days. The most at once was 3 of 3.">{"".join(out)}</svg>'
            '<p class="wf-sys__l hw-key"><span><span class="hw-k hw-k--bar"></span>average in use</span><span><span class="hw-k hw-k--peak"></span>most at once</span><span><span class="hw-k hw-k--slots"></span>all 3 slots</span><span><span class="hw-k hw-k--none"></span>no history</span></p>')


def check(m, title, text, fix="", command=""):
    return f'<li>{mark(m)}<span><b>{title}</b><small>{text}</small>{f"<small>{fix}</small>" if fix else ""}{f"<small>{code(command)}</small>" if command else ""}</span></li>'


def host_page():
    now = wcard("Now", say("<b>Its network proxy has been down since 14:02.</b> Jobs that need the network are refused before they spend, and not retried: billing#260 was refused.", "attention", "fix") +
                acts(btn("Start the proxy", "primary", "play"), '<a class="link" href="#p-who-doctor">What the doctor saw</a>') +
                '<ul class="wf-next">' + check("fix", "Runs with older settings", "Its .env changed since its worker started: PI_MEMORY_BUDGET.") +
                check(None, "1 slot held by a job that ended", "Its container was not seen to stop, so the slot stays taken until it is freed.") + "</ul>" +
                acts(btn("Restart", "", "rerun"), btn("Free the slot", "ghost", "cancel")) +
                fold("Or on build3 itself", note(f'{code("npx pi-dispatch egress-proxy")} A restart cuts the tunnels of running jobs.')), id_="p-who-now")
    jobs = wcard("Jobs on build3", wt([("", False), ("Task", False), ("Attempt", False), ("State", False), ("For", True), ("", False)], [
        [mark(None), '<a class="link" href="#">billing#261</a> Usage metering for exports', code("gh-3c90"), badge("running", "Working"), "41m", btn("Cancel", "ghost", "cancel")],
        [mark("ask"), '<a class="link" href="#">api#160</a> Which date format', code("gh-2f6a"), badge("awaiting", "Waits for an answer"), "2h", ""],
        [mark("fix"), "a leftover container", code("gh-e9a0"), badge("refused", "Not seen to stop"), "9m", btn("Remove", "ghost", "cancel")],
        [mark(None), '<a class="link" href="#">api#163</a> Retry exports on HTTP 429', code("gh-77b1"), badge("held", "In line"), "4m", btn("Cancel", "ghost", "cancel")]], "wt--slot wt--at") +
        '<h3 class="wf-h3">Who takes its jobs</h3>' + wt([("Queue", False), ("Its worker", False), ("Last look", False), ("Last job", False), ("In it", False)], [
            [code("pi-jobs@build3"), badge("ok", "Responding"), "2s ago", "41m ago", "1 waits"], [code("pi-jobs"), badge("ok", "Responding"), "2s ago", "9m ago", "3 wait"]]) +
        note("Last heartbeat 12s ago; one is late past 1 minute. A heartbeat alone does not prove a queue is served: this table does."), id_="p-who-jobs", sub="1 runs, 1 waits for an answer")
    room = wcard("Room", stats([("Slots", "2 of 3", "taken, 1 by a leftover"), ("Memory", "16 GiB", "promised of 24 GiB"), ("CPU", "8 cores", "promised of 12")]) +
                 wt([("", False), ("Jobs", True), ("Paused", True), ("Leftover", True), ("Free", True)], [["Memory", "8 GiB", "4 GiB", "4 GiB", "8 GiB"], ["CPU", "6", "0", "2", "4"]]) +
                 say("<b>1 sandbox waits for an answer</b> and keeps 4 GiB, and no slot or CPU. A nearly full disk closes it, and so does a stop of the worker. Its question stays open either way.") +
                 '<a class="link" href="#">Every sandbox that waits</a>' +
                 fold("How the budget is set", props([("Memory", "auto: what Docker has, less 4 GiB for the machine"), ("CPU", "set by hand: 12"), ("Waits for room", "1 job, the oldest for 4m. The next room that frees is kept for it"),
                                                      ("One project&#39;s share", "billing at most half of it; web keeps room for 1 job"), ("Always-on", "2 GiB and 1 core, outside the slots"),
                                                      ("CPU reserve", "1 core, kept by a systemd slice"), ("Leftovers", "looked for when the worker started")]) +
                      note("Auto takes the container engine&#39;s own size. Off counts nothing: jobs then start by slots alone."), sub="auto and by hand"), id_="p-who-room")
    week = wcard("Last 7 days", stats([("In use on average", "1.3 of 3", "slots"), ("Most at once", "3", "full for 4% of the time"), ("Wait for a slot", "6m", "95 of 100 waited less")]) + week_chart(3) +
                 props([("Busy", "71% of the time"), ("Idle", "22%"), ("No history", "7%"), ("Memory", "34% promised, 19% used"), ("CPU", "41% promised, 12% used")]) +
                 fold("By project", props([("billing", "19h 40m"), ("api", "6h 05m"), ("web", "2h 10m")]), sub="hours its jobs ran") +
                 note("Jobs only: an always-on automation is in none of these numbers."), id_="p-who-week", end='<a class="link" href="#">Every machine</a>')
    gib = lambda n: f"{n} GB"
    keeps = OURS - MAY
    disk = wcard("Disk", f'<p class="wdk-n"><b>{FREE} GB free</b> of {TOTAL} GB</p>' +
                 disk_bar([("other", OTHER), ("keep", keeps), ("may", MAY), ("free", FREE)], f"{OTHER} GB of other files, {keeps} GB that pi-dispatch keeps, {MAY} GB it may remove, {FREE} GB free") +
                 disk_key([("other", OTHER, "other files on this machine"), ("keep", keeps, "pi-dispatch keeps"), ("may", MAY, "pi-dispatch may remove"), ("free", FREE, "free")]) +
                 wt([("What", False), ("Uses", True), ("May remove", True), ("Why the rest stays", False)], [[f"<b>{n}</b>", gib(u), gib(m) if m else "nothing", why_] for n, u, m, why_ in DISK]) +
                 acts(btn("Free space now", "", "clock"), '<a class="link" href="#">When it cleans up by itself</a>'), id_="p-wdk-now", sub="Measured 4m ago")
    venues = wcard("Where jobs run here", wt([("Venue", False), ("On build3", False), ("What it asks of it", False), ("Checked for real", False)], [
        ['<a class="link" href="#">podman</a>', "allowed, the default", code("egress=enforced") + " meets it", "2m ago, passed"],
        ['<a class="link" href="#">local</a>', "not allowed", "", ""],
        ['<a class="link" href="#">openshell</a>', "not allowed", code("egress=enforced") + " falls below it", ""]]) +
                   note("A venue&#39;s promise is proved by pi-dispatch, or asserted by something else that it cannot check. Each promise in full stands under Fleet &gt; Venues.") +
                   fold("OpenShell here", note("Not allowed on build3, so it runs no gateway. Where it is, this names its engine, its modes and whether the gateway is on the machine itself.")), id_="p-who-venues", end='<a class="link" href="#">Compare all venues</a>')
    kept = wcard("Kept sandboxes", wt([("Run", False), ("Task", False), ("Kept until", False), ("", False)], [
        [code("gh-1d02"), '<a class="link" href="#">billing#258</a>', "tomorrow 09:12", btn("Open", "", "terminal") + btn("Pin", "ghost", "flag")],
        [code("gh-0b7e"), '<a class="link" href="#">api#151</a>', "pinned, 6 days left", btn("Open", "", "terminal")]]) +
                 note(f"Each keeps the run&#39;s clone, {code('prompt.md')} and {code('event.json')}, the text of the issue with them."), id_="p-who-kept", sub="2, for 24 hours each", end='<a class="link" href="#">Every sandbox</a>')
    labels = wcard("Labels and versions", props([("Labels", '<span class="lbl">arch:amd64</span> <span class="lbl">big-disk</span>'), ("pi-dispatch", "5.6.1 " + btn("Upgrade to 5.9.0", "", "rerun")),
                                                 ("pi", "1.8.0 in its jobs"), ("Job image", code("pi-job:5.6.1") + "<small>sha256:4b1e09c2, the same as mini1&#39;s</small>")]) +
                   fold("What it published", props([("Started", "Tue 09:14, process 4121"), ("Jobs at once", "3"), ("Time zone", "Europe/Amsterdam"), ("Clock", "in step with this console&#39;s"),
                                                    ("Queues", code("pi-jobs@build3") + " " + code("pi-jobs")), ("Secret profiles", "npm-publish: a job that asks for it comes here"),
                                                    ("Triggers file", code("9f3c21ab") + " as the others"), ("Last heartbeat", "12s ago; its row goes after 90s without one")]), sub="its row, 12s ago"), id_="p-who-labels", end='<a class="link" href="#">Change</a>')
    secs = "".join(f'<span class="hd-sec{t}">{sm(g)}{n}</span>' for n, g, t in [("network", "failed", " tone-failed"), ("sizes", "attention", " tone-attention"), ("valkey", "done", ""), ("worker", "done", ""), ("image", "done", ""), ("venues", "done", ""), ("secrets", "done", ""), ("subscriptions", "minus", " hd-sec--off")])
    probes = wcard("Health probes", wt([("Name", False), ("Script", False), ("", False)], [["error-rate", code("/srv/pi/probes/error-rate.sh"), btn("Change", "ghost", "edit") + btn("Remove", "ghost")]]) + acts(btn("Add a probe", "", "plus")) +
                   note("A health target names a probe; this says which script answers to it here. This machine only. A viewer reads the names and never a path. The preview says what the machine refuses."), id_="p-who-probes")
    doc = wcard("Doctor", '<ul class="wf-next">' + check("fix", "The network proxy does not answer", "No answer on 127.0.0.1:3128.", "Start it, or see what its log says.", "npx pi-dispatch egress-proxy") +
                check(None, "2 jobs at once may ask for more memory than there is", "Lower Jobs at once, or give jobs a size.") + "</ul>" + acts(btn("Run doctor", "", "doctor")) +
                fold("What it looked at", f'<div class="hd-secs">{secs}</div><p class="wf-sys__l">33 parts. A part with a line has nothing to check here.</p>', sub="33 parts"), sub="1 failing, 1 warning, 38 passing, 2m ago", id_="p-who-doctor")
    pause = pv("p-who-pause", "Pause its own queue opens this", confirm("danger", "Pause pi-jobs@build3", ["Jobs sent to build3 by name or by label wait there", "1 job waits in it now; what runs goes on", "It still takes shared jobs"], "Resume, which starts what waited.", "Pause it"))
    rund = pv("p-who-run", "Run doctor opens this", confirm("safe", "Run doctor on build3", ["Its worker runs every check, as it does each day", "It reads, and changes nothing. No job starts"], "nothing to take back.", "Run doctor", undoable=False))
    restart = pv("p-who-restart", "Restart says what it closes", confirm("danger", "Restart build3&#39;s worker", ["It takes no new job and waits up to 30 minutes for the 1 that runs", "<b>1 sandbox that waits for an answer closes.</b> Its question stays open, and an answer then starts a new run"], "what a restart closed stays closed.", "Restart", undoable=False))
    states = wcard("This machine in its other states", tile_row(
        state_tile("ready", "Nothing is wrong", "Its worker beats, its queues are served and doctor found nothing that fails.", ""),
        state_tile("fix", "Late", "build3 last beat 3m ago; a beat is due within a minute. Another machine takes the shared jobs, and those for build3 alone wait in its line.", btn("Pause pi-jobs@build3", "danger", "pause")),
        state_tile("fix", "Its worker stopped taking jobs", "It still beats, but takes nothing from its queue. Its worker needs a restart.", btn("Restart", "", "rerun")),
        state_tile("fix", "Takes no new job: its disk is nearly full", "Docker&#39;s disk has 9 GB left; jobs start again at 13 GB. It closed 2 sandboxes that waited, and their questions stay open.", btn("Free space now", "", "clock")),
        state_tile("fix", "Docker has no image left", "So how full its disk is cannot be measured, and the hold stays. Pull the job image: the next look measures it again.", btn("Pull the job image", "", "rerun")),
        state_tile("fix", "It has no name", "It goes by its computer&#39;s, so no job is sent to it by name, and a recovery can land on a machine without its files.", btn("Set its name", "", "edit")),
        state_tile(None, "Its row was not read", "It is drawn as it was last seen. Its beat, slots and jobs are not known.", ""),
        state_tile(None, "It is gone", "No row, so it stopped beating. Its last runs and its doctor result still show, and the jobs for it alone wait in its line.", ""),
        state_tile(None, "It retired", "It left the fleet on 20 Dec, by ops. What it could not take along is named.", ""),
        state_tile(None, "No machine of that name", "No worker published it, and no run names it.", ""),
        state_tile("fix", "Its clock is off", "build3&#39;s clock is 4 minutes ahead of this console&#39;s. A token with a short life can fail there.", ""),
        state_tile(None, "As a viewer", "The same page without a button, an address, a path, a description or a check&#39;s words.", "")), id_="p-who-states", sub="each is drawn in place, where it holds")
    inner = (head("build3", "Linux build box in the office · podman · pi-dispatch 5.6.1", end=btn("Run doctor", "", "doctor") + btn("Pause its own queue", "danger", "pause")) + views(MACHINE_VIEWS, "Overview", "Machine views") +
             f'<div class="wf-cols"><div class="wf-stack">{now}{jobs}{disk}{venues}{kept}</div><div class="wf-stack">{room}{week}{labels}{probes}{doc}</div></div>' + cols2_(pause, rund) + restart + states)
    return wshell("Fleet", ["System", "Fleet", "build3"], inner)


# ---------------------------------------------------------------- WorkHostSettings
def hostsettings_page():
    save = lambda t="Preview the change": acts(btn(t, "", "eye"))
    # One field is one request, so each has its own preview.
    one = lambda f: f"<div>{f}{save()}</div>"
    ident = wcard("Identity", props([("Name", "build3")]) +
                  acts('<a class="link" href="#">Rename or retire it</a>') +
                  '<div class="wf-cols--even wf-cols">' + one(field("Description", "Linux build box in the office", "One line, up to 80 characters. Empty takes it away. Only people read it.")) +
                  one(field("Labels", "big-disk, node", "Up to 8, with commas. Empty takes them away. An automation asks for them.")) + "</div>" +
                  props([("Its own label", '<span class="lbl">arch:amd64</span> its container engine says it'), ("Time zone", "Europe/Amsterdam, as the others")]), id_="p-whs-ident")
    room = wcard("Room", wt([("", False), ("Now", False), ("New", False)], [
        ask("Jobs at once", "3", '<span class="formrow"><span class="wf-box wf-box--sm">3</span>' + btn("Preview", "", "eye") + "</span>"),
        ask("Memory budget", "24 GiB, set by hand", '<span class="formrow"><span class="wf-box wf-box--sm">24g</span>' + btn("Preview", "", "eye") + "</span>"),
        ask("CPU budget", "auto: 12 cores", '<span class="formrow"><span class="wf-box wf-box--sm">auto</span>' + btn("Preview", "", "eye") + "</span>")]) +
        note("auto, a value such as 24g or 12, or off. Jobs at once holds from the next job, the budgets once the worker restarts.") + note("Change what you want, then restart once, under Services."), id_="p-whs-room")
    venues = wcard("Venues", props([("Allowed", "podman, the default")]) +
                   '<div class="wf-cols--even wf-cols">' + one(field("Allowed venues", "podman", "With commas, the default first.")) + one(field("Asks of each venue", "egress=enforced", "A venue below it is refused before anything is spent.")) + "</div>" +
                   acts(btn("Check podman for real", "", "doctor")) + note("Check for real starts short-lived containers with no model and no key. It costs nothing."), id_="p-whs-venues")
    keep = wcard("What it keeps, and for how long", wt([("", False), ("Now", False), ("New", False)], [
        ask("Kept sandboxes", "24 hours", '<span class="formrow"><span class="wf-box wf-box--sm">24</span>' + btn("Preview", "", "eye") + "</span>"),
        ask("Idle shell closes after", "30 minutes", '<span class="formrow"><span class="wf-box wf-box--sm">30</span>' + btn("Preview", "", "eye") + "</span>"),
        ask("Run records", "30 days", '<span class="formrow"><span class="wf-box wf-box--sm">30</span>' + btn("Preview", "", "eye") + "</span>")]) +
        '<h3 class="wf-h3">Its folders</h3>' + props([("Logs", code("/srv/pi/logs")), ("Jobs", code("/srv/pi/jobs")), ("Sandboxes", code("/srv/pi/sandbox")), ("Settings", code("/srv/pi/settings.json"))]) +
        note("Known for the console&#39;s own machine alone: no machine publishes a path. Each folder is one machine&#39;s own. A shared sandbox folder destroys workspaces."), id_="p-whs-folders")
    term = wcard("Open its sandboxes from here", props([("Now", code("ops@build3") + " over SSH")]) + '<div class="wf-cols--even wf-cols">' + field("SSH target", "ops@build3") + field("Its deployment folder", "/srv/pi") + "</div>" +
                 fold("Where its programs are", '<div class="wf-cols--even wf-cols">' + field("Node", "/usr/bin/node", "The whole path of node there.") + field("pi-dispatch", "/srv/pi/node_modules/@edgehero/pi-dispatch/src/cli.mjs", "The whole path of its cli.mjs there.") + field("Its shell", "POSIX") + "</div>") + save() +
                 note("This console opens a terminal there with your own SSH key. pi-dispatch keeps the target, never a key."), id_="p-whs-terminal")
    line = lambda tone, tag, title, text: f'<li><span class="wq-pill tone-{tone}">{tag}</span><span><b>{title}</b><small>{text}</small></span></li>'
    alone = wcard("What it does by itself", '<ul class="wq-lines">' + line("ok", f"Above {LOW} GB", "The daily sweep", "Sandboxes and files past their time go.") +
                  line("attention", f"Below {LOW} GB", "It cleans up at once", "15% or 30 GB free, whichever is less. The oldest sandboxes first, then old files, old job images and build cache, a few at a time.") +
                  line("refused", f"Below {STOP} GB", "No new job starts", f"5% or 10 GB free, whichever is less. Running jobs finish. Jobs start again by themselves at {AGAIN} GB.") + "</ul>" +
                  fold("Change when", wt([("", False), ("Now", False), ("New", False)], [ask(n, f"{v} {u}", f'<span class="formrow"><span class="wf-box wf-box--sm">{v}</span>' + btn("Preview", "", "eye") + "</span>") for n, v, u in DISK_SET])), id_="p-wdk-alone", sub="to its disk")
    reqs = wcard("Requests to build3&#39;s worker", f'<ul class="wf-next">{rq(None, ("Start the proxy", "sent 14:20 by ops, its worker has it"))}{rq("done", ("Labels", "done 13:02, by ops"))}{rq("refused", ("Memory budget", "refused 12:40: the machine has 24 GiB"))}{rq("noanswer", ("Pull the job image", "no answer, sent 11:58. Is the worker running?"))}</ul>' +
                 note("The console asks; the machine&#39;s own worker does it and says how it ended. The newest 50 of each kind are kept."), id_="p-whs-requests")
    services = wcard("Services", wt([("Service", False), ("State", False), ("", False)], [
        ["Worker", "running 5.6.1", btn("Restart", "", "rerun")], ["Receiver", "running", btn("Restart", "ghost", "rerun")],
        ["Doctor", "2m ago", btn("Run doctor", "ghost", "doctor")], ["Leftover containers", "1, from a job that ended", btn("Remove", "ghost", "cancel")],
        ["Metrics file", "a file for your own monitoring", '<span class="formrow"><span class="wf-box wf-box--sm">every 5 minutes</span>' + btn("Turn it on", "ghost", "clock") + btn("Turn it off", "ghost", "cancel") + "</span>"]]) +
        acts(btn("Read the worker&#39;s log", "ghost", "runs")) + fold("The worker&#39;s log", '<pre class="as-pre">14:02:11 egress proxy: no answer on 127.0.0.1:3128\n14:02:12 billing#260 refused: egress-proxy-down</pre>' + note("Its last 100 lines, asked by ops. This console forgets them after 10 minutes."), open_=True, sub="read 1m ago") +
        fold("Restart another way", '<div class="wf-cols--even wf-cols">' + field("When", "Once its jobs finish") + field("Wait at most, in minutes", "30", "1 to 240. Past it the worker restarts anyway. Not used where it restarts now.") + "</div>" + save("Preview the restart")) +
        fold("Another release of pi-dispatch", field("Release", "5.9.0", "One exact version, such as 5.9.0.") + save("Preview the upgrade"), sub="5.9.0 is newer"), id_="p-whs-services")
    proxy = wcard("Network proxy", props([("State", "does not answer, says doctor 2m ago"), ("Rules", "the shipped ones and yours")]) +
                  acts(btn("Start", "primary", "play"), btn("Reload the rules", "", "rerun"), btn("Take the new rules", "ghost", "rerun")) +
                  note("Take the new rules restarts it, which cuts the tunnels of running jobs. Your own lines stay.") +
                  wt([("", False), ("Now", False), ("New", False)], [ask("Jobs go through it", "on", '<span class="formrow"><span class="wf-box wf-box--sm">on</span>' + btn("Preview", "", "eye") + "</span>")]) +
                  note("Off: a job reaches any address it likes. It holds once the worker restarts."), id_="p-whs-proxy")
    image = wcard("Image and keys", props([("Job image", code("pi-job:5.6.1"))]) + acts(btn("Pull 5.9.0", "", "rerun")) +
                  props([("Model keys here", "anthropic; a job on openai is refused here"), ("Subscriptions it owns", "none"), ("Always-on here", "none")]) + acts('<a class="link" href="#">Add a key</a>') +
                  fold("Its model relay", props([("Through the relay", "anthropic"), ("In the job itself", "groq: the relay does not serve this provider yet"), ("What it does", "counts; 12 of 50 jobs in a row agreed with pi&#39;s own count")]) +
                       wt([("", False), ("Now", False), ("New", False)], [ask("Jobs get a token, not the key", "on: count first, then keep to the cap", '<span class="formrow"><span class="wf-box wf-box--sm">on: count first, then keep to the cap</span>' + btn("Preview", "", "eye") + "</span>")]) +
                       note('<a class="link" href="#">What jobs hold</a>'), sub="answers, 5.9.0") +
                  fold("Extensions of its own", wt([("", False), ("Now", False), ("New", False)], [ask("Its overlay may load them", "off", '<span class="formrow"><span class="wf-box wf-box--sm">off</span>' + btn("Preview", "", "eye") + "</span>")]) +
                       note("The overlay is this machine&#39;s own folder of pi settings. An extension in it runs inside every job here."), sub="off"), id_="p-whs-image")
    images = wcard("Images it may remove", '<ul class="wf-checks">' + "".join(f'<li><label><input type="checkbox"{" checked" if on else ""}> <span>{code(n)}<small>{s}</small></span></label></li>' for n, s, on in [
        ("acme/pi-job:2025-11", "yours, no job ran in it for 30 days", True), ("acme/pi-job:2025-12", "yours", False), ("4b1e09c2", "no name any more", False)]) + "</ul>" + save() +
        note("pi-dispatch removes the images it pulled itself. One you built or pulled stays until you tick it here. It never removes one an automation names."), id_="p-whs-images")
    valkey = wcard("Valkey&#39;s address", props([("Now", "127.0.0.1 alone")]) + field("Also listen on", "10.0.0.5", "This machine&#39;s own address, for the other machines. Empty takes it away.") + save() +
                   say("<b>Whoever holds the address with its password can do anything in this fleet.</b>", "attention", "fix"), id_="p-whs-valkey", sub="this is its machine")
    console = wcard("This console", props([("Runs here", "5.9.0, for 3 days, as a service"), ("Its folder", code("/srv/pi")), ("Sets this machine up", "on: started with --host-setup"), ("A worker here", "yes, build3")]) +
                    acts(btn("Restart the console", "", "rerun")), id_="p-whs-console")
    states = wcard("In its other states", tile_row(
        state_tile(None, "An older worker", "It takes no requests, so each change is a step on the machine itself. Upgrade it first.", btn("Upgrade build3", "", "rerun")),
        state_tile(None, "A console with no worker beside it", "This console runs where no worker does. Its machine&#39;s name still opens this page: This console is drawn, and the rest says that no worker runs here.", ""),
        state_tile("fix", "Valkey listens on 127.0.0.1 alone", "The change did not finish, so it was closed again: Valkey did not come back on 10.0.0.5. The other machines cannot reach it until you choose the address again.", ""),
        state_tile(None, "Its images were not asked for", "The list is read on the machine when you ask, and kept here for 10 minutes.", btn("Show its images", "", "eye")),
        state_tile(None, "Not published", "A machine with an older worker does not say it. It reads not known, never none.", ""),
        state_tile(None, "Read-only", "Every value, and no button.", ""),
        state_tile(None, "As a viewer", "This tab is an operator&#39;s. A viewer has the Overview.", "")), id_="p-whs-states", sub="each is drawn in place, where it holds")
    inner = (head("build3", "Its settings. Each change goes to build3&#39;s worker as a request, after a preview.") + views(MACHINE_VIEWS, "Settings", "Machine views") +
             f'<div class="wf-cols wf-cols--even"><div class="wf-stack">{ident}{room}{venues}{keep}{term}{alone}</div><div class="wf-stack">{reqs}{services}{proxy}{image}{images}{valkey}{console}</div></div>' + states)
    return wshell("Fleet", ["System", "Fleet", "build3", "Settings"], inner)


README21 = {
    "WorkHost": rd("One machine in full: what is wrong now and its one action, its jobs, its room, its week, its disk, where jobs run on it, its labels and what it published, and doctor.",
                   "- **Now** leads: the worst thing in a sentence with its one action, which the machine's own worker carries out (#1293), then whatever else is wrong. The command for the machine itself is folded.\n"
                   "- **Jobs on it**: what runs, waits for an answer or waits in line with the size it asks for (or its automation's own, where which one queued it is not known), each with Cancel where it may be cancelled, and a leftover container with Remove. Under them each queue's consumer with its last look and last job: a fresh heartbeat never covers for a consumer that stopped. After three missed heartbeats a sentence there says who takes the shared jobs and what waits for this machine alone.\n"
                   "- **Room**: slots, and memory and CPU as promised to jobs, kept by a sandbox that waits, held by a leftover, and free. What the sandboxes that wait keep, and what closes them. How the budget is set is folded.\n"
                   "- **Last 7 days**: slots in use, the most at once and the wait for one, by six hours; time with no history is drawn as such, never as idle.\n"
                   "- **Disk** (#1422): the split of WorkDisk, Free space now, and a hold with its reason and what ends it: where Docker has no image left that is a pull of the job image, or the way to Settings where the machine publishes no release.\n"
                   "- **Where jobs run here**: each venue, whether it is allowed, what the machine asks of it and when it was checked for real.\n"
                   "- **Kept sandboxes**, with what each keeps, Open and Pin.\n"
                   "- **Labels and versions** (#1321), Upgrade where this console runs a newer release, and the machine's whole row folded.\n"
                   "- **Health probes** (#1316): which script answers to a name a health target uses, on this machine alone; add, change and remove, each with a preview. A change made from a page that another tab has overtaken is refused.\n"
                   "- **Doctor**: what fails and warns, each with its fix and command, and the 33 parts it looked at.\n"
                   "- **Run doctor** and **Pause its own queue** stand in the head, each with its preview. The **Settings** tab is WorkHostSettings.",
                   ["p-who-now", "p-who-jobs", "p-who-room", "p-who-week", "p-wdk-now", "p-who-venues", "p-who-kept", "p-who-labels", "p-who-probes", "p-who-doctor", "p-who-pause", "p-who-run", "p-who-restart", "p-who-states"],
                   "The machine's registry row with its budget, its disk, its venues and the state of each queue consumer, its running and waiting jobs, its capacity history, the disk record, the kept sandboxes and doctor's published result.",
                   "It replaces HostDetail: a person opens a machine because something is wrong, so the fix comes first.\n\n"
                   "**Corrected by #1361.** The card said that what a venue declares is checked. A promise that something else keeps is asserted, and pi-dispatch cannot check it.", PMAC),
    "WorkHostSettings": rd("A machine's Settings: its name, labels and room, its venues, what it keeps, its services and log, the proxy, its images, Valkey's address on Valkey's own machine, and the requests its worker carried out.",
                           "- **Identity**: one line of description and the labels (#1321), with a link to rename or retire the machine (WorkHostRetire). An emptied field takes the value away. The description is for people alone.\n"
                           "- **Room**: jobs at once and both budgets, each beside what holds now. A change is written at once and holds once the worker restarts, so several take one restart.\n"
                           "- **Venues**: which are allowed, what the machine asks of one, and Check for real.\n"
                           "- **What it keeps, and for how long**: sandboxes, an idle shell, run records, and the folders of the console's own machine.\n"
                           "- **Open its sandboxes from here**: the SSH target of a machine this console does not run on.\n"
                           "- **What it does by itself** (#1422): the three marks of its disk, with the numbers to change.\n"
                           "- **Requests**: each with who asked, when, and how it ended: done, refused with its reason, or no answer.\n"
                           "- **Services**: worker, receiver, doctor, leftover containers, the metrics file, and the end of the worker's log, forgotten after 10 minutes.\n"
                           "- **Network proxy**: Start, Reload the rules, Take the new rules, and whether jobs go through it at all.\n"
                           "- **Image and keys**: pull the job image of this release, which keys are here, the sign-ins it owns, its model relay (#1311: whether it answers, which key goes to it, and off, count or enforce), and whether its own overlay may load extensions.\n"
                           "- **Images it may remove** (#1422): the images a person built or pulled, to tick. The machine lists them when a person asks.\n"
                           "- **Valkey's address**: only on Valkey's own machine, in a console that may set the machine up.\n"
                           "- **This console**: on the machine it runs on.",
                           ["p-whs-ident", "p-whs-room", "p-whs-venues", "p-whs-folders", "p-whs-terminal", "p-wdk-alone", "p-whs-requests", "p-whs-services", "p-whs-proxy", "p-whs-image", "p-whs-images", "p-whs-valkey", "p-whs-console", "p-whs-states"],
                           "The machine's own settings and .env, read and written by its worker on request (#1293, #1321), its registry row, doctor's result, the last requests to it, and, on the console's own machine, its folders and its service.",
                           "Per-machine settings live with the machine, so a person changes build3 without a terminal on build3.\n\n"
                           "**Not on the page.** Another machine's folders: no machine publishes a path. Its rename and its retirement have a page of their own (WorkHostRetire), since both ask what is still bound to it.", PMAC),
}

CARDS21 = [
    ("WorkHost", 2600, 1440, "One machine: what is wrong and the fix, jobs, room, week, disk, venues, doctor", "build3", host_page),
    ("WorkHostSettings", 2600, 1440, "A machine's settings, carried out by its worker", "build3, Settings", hostsettings_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS21:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20)
        readme(name, README21[name])
    print("work first, a machine and its settings, written")
