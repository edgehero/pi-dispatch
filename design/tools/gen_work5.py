"""Work first (#1352): pages the old layout or the built console has that no Work card drew whole. Found by the gap audit
on 9 Dec. The owner, 9 Dec: no feature is removed.

Cards:
- WorkJobs: Fleet > Jobs: the queues, active, held and failed jobs, schedules, and Pause everything with its preview
  (FleetScreen, FleetPartPaused, the built /fleet page).
- WorkAutomationHistory moved to gen_work12.py on 15 Dec, with an automation's other pages.
- WorkProjectSettings: a project's Settings: members, job size, allocation, limits, secrets, health targets, council
  settings, what its runs load, and Delete (ProjectDetail, ProjectLoads, #1242, #1316).
- WorkRoadmapItem: one roadmap item: its lane and reason, Move and Pin, its parent and parts, what it waits on, what it
  costs, its history, and work that is not on the roadmap (RoadmapPage, #1301, #1274).
- WorkRequests: Tasks > Needs you: every request with what it blocks, the council's lists, what pi-dispatch checked,
  and each state a request can be in (the Parked page's own cards until #1357 built it)."""
from gen_work4 import *

# WorkProjectSettings, built by #1363: what waits for another issue, and where the console says a thing another way than the card.
WPS_BUILT = ("**Built (#1363)**, at `/projects/:id/settings`. A tile stands where a part waits for its own issue: some of the defaults (#1311, #1314, #1329). Its network lists are changed on Fleet > Network (#1416). "
             "Where the console differs: a form opens under its own button and closes with it, and every preview opens under the panel that asked; the states drawn under the page are the same panels in those states, never panels of their own.")

# WorkRequests, built by #1357: what the console does not draw yet, and where it says a thing another way than the card.
REQUESTS_BUILT = ("**Built (#1357)**, at `/parked`, the address the Parked inbox had. With the council and what it settled in shadow came with #1240, and what it settles by itself with #1241. "
                  "Where the console differs: every wait is a "
                  "row, so there is no fold for two more; a request's own words are quoted; a question takes its answer on its task, which its reference and Answer open, and "
                  "an always-on automation's on its page; 20 rows show at a time, with More urgent and Less urgent; a press's preview opens above the rows with the row that asked ringed; "
                  "Write decision notes is on the council's own page and in its project's Settings, since a state here is no one project's.")
WRI_BUILT = "**Built (#1363).** One item's page at `/projects/<id>/roadmap/<item>`, the item's reference one segment of the address, in these panels and this order; each item on the Roadmap tab's lanes and in its timeline's table links to it. As built it draws otherwise: Move is the tab's Move menu, folded under Pin here, and a move, a pin or an add is previewed and confirmed in the slot with its Undo, where the board's moves apply at once; On the roadmap says who put the item in its lane from the roadmap's log, what holds it and when it starts, and a request on it that waits with what the project's council made of it; its parent and parts and its links name where each item stands and the project that holds it, with what each forge gives; What it may cost adds what was spent on the item so far; its history is the log's newest 50 rows, a pin being in the audit file alone; and Not on the roadmap says when each item last changed under it (the read keeps no day it was opened), Add to a lane opening that item's own page, with Add by reference and Make a new item folded under it and what was asked of the host that keeps the roadmap."
P5 = "**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed."

TASKS_VIEWS = ["Board", "Needs you"]
FLEET_VIEWS = ["Machines", "Jobs", "Locks", "Network", "Venues"]
AUTO_VIEWS = ["All", "Map", "Check an event"]
AUTO_TABS = ["Overview", "Tasks", "Edit", "Merging", "History"]


# ---------------------------------------------------------------- WorkJobs
def jobs_page():
    link = lambda ref: f'<a class="link" href="#">{ref}</a>'
    # A queue's button stands with its state, so a narrow window cuts a number off its row and never the button.
    state = lambda b, press: f'<div class="formrow">{b} {press}</div>'
    queues = wcard("Queues", wt([("Queue", False), ("State", False), ("Waiting", True), ("Running", True), ("Delayed", True), ("Held", True), ("Failed", True)], [
        [code("pi-jobs") + " <small class='muted'>shared by 3 machines</small>", state(badge("ok", "Running"), btn("Pause", "", "pause")), "0", "0", "12", "3", "1"],
        [code("pi-jobs@build3"), state(badge("ok", "Running"), btn("Pause", "", "pause")), "1", "1", "0", "0", "0"],
        [code("pi-jobs@mini1"), state(badge("ok", "Running"), btn("Pause", "", "pause")), "0", "2<span class='reason'>and 2 asking</span>", "0", "0", "1"],
        [code("pi-jobs@mini2"), state(badge("held", "Paused"), btn("Resume", "", "play")), "1", "1", "0", "0", "0"],
        [code("pi-jobs@old1") + "<span class='reason'>Not read: Valkey answered WRONGTYPE.</span>", badge("attention", "Not known"), *['<span class="nr">not read</span>'] * 5]], "wt--close") +
        note("Pause stops new starts on one queue; running jobs finish. Valkey redis://127.0.0.1:6399/0, the same the machines use."),
        id_="p-wj-queues", sub="1 of 4 paused, 1 not read")
    active = wcard("Running", wt([("Job", False), ("Task", False), ("Machine", False), ("For", True), ("Progress", False), ("", False)], [
        [code("gh-8d14"), link("web#520") + " Date format for exports", "mini1", "14m", "step 3 of 5, changing the code", btn("Cancel", "ghost", "cancel")],
        [code("gh-5e7a"), link("api#165") + " Clear error for expired keys", "mini2", "3m", "follow-up 1 of 3, turn 4 of 30", btn("Cancel", "ghost", "cancel")],
        [code("gh-c61d"), link("api#140") + " Rate limit docs page: api&#39;s council votes", "mini1", "40s", "1 of 3 voted", btn("Cancel", "ghost", "cancel")],
        [code("gh-3c90"), link("billing#261") + " Usage metering", "build3", "41m", "this worker reports no progress", btn("Cancel", "ghost", "cancel")],
        [code("gh-4a7e"), link("billing#259") + " Refund export", "build3", "5h", "ended 10:59, still holds a slot", btn("Free the slot", "", "rerun")]]) +
        note("A job that ended and still holds a slot: build3 has one slot fewer for new jobs until it is freed.") +
        '<h3 class="wf-h4">' + mark("ask") + ' Paused, waiting for your answer <span class="muted">2, not counted as running</span></h3>' +
        wt([("Job", False), ("Task", False), ("What it holds", False), ("", False)], [
        [code("gh-2f18") + "<span class='reason'>on mini1, 9m</span>", link("billing#264") + " Usage metering", "no slot; 4 GiB of memory, and the lock billing-db until 10:30", btn("Open the question", "", "chev-r") + btn("Cancel", "ghost", "cancel")],
        [code("gh-71aa") + "<span class='reason'>on mini1, 3h</span>", link("web#527") + " Newsletter signup", "nothing: it sleeps on disk, so its memory went to another job", btn("Open the question", "", "chev-r") + btn("Cancel", "ghost", "cancel")]]) +
        note("Its sandbox is kept, so an answer goes on in the same conversation. It keeps its memory until a job needs it, and then it sleeps on disk."),
        id_="p-wj-active", sub="4, 1 slot held by a job that ended, and 2 paused")
    conds = ('<ul class="wf-next">' + li("clock", "After 07:00 UTC, 9 Dec", "in 15h") + li("hourglass", "ci-green", "not yet, last asked 15:36") + "</ul>")
    heldjob = fold(f'{code("gh-77c1")} web#533 New checkout tests', conds + note("Waits for " + code("after 2026-12-09T07:00:00Z + ci-green") + ". It starts when both are met; a check spends nothing, and 24 hours or 96 checks end the wait.") +
                   acts(btn("Change when it starts", "", "edit"), btn("Cancel", "ghost", "cancel")), open_=True, sub="held 2h 14m, 14 of 96 checks")
    jira = fold(f'{code("gh-91a0")} api#140 Rate limit docs page', '<ul class="wf-next">' + li("attention", "jira", "could not tell, 1 time; 5 in a row end the wait") + "</ul>" + acts(btn("Start now", "", "play"), btn("Change when it starts", "", "edit"), btn("Cancel", "ghost", "cancel")), sub="held 6h 2m, 38 of 96 checks")
    dated = fold("Tidy the site folder, ops", '<ul class="wf-next">' + li("clock", "After 03:00 UTC, 9 Dec", "in 11h; asked for in the console by ops") + "</ul>" + acts(btn("Start now", "", "play"), btn("Change when it starts", "", "edit"), btn("Cancel", "ghost", "cancel")), sub="dated, held 40m")
    why = wt([("Job", False), ("Task", False), ("Why it waits", False), ("", False)], [
        [code("gh-5e02"), link("api#163") + " Retry exports on HTTP 429", "a retry: attempt 2 of 3, in 4m", btn("Cancel", "ghost", "cancel")],
        [code("gh-b7c2"), link("api#170") + " Deploy to staging", "the lock staging-stack, held by gh-9a41; first in line", btn("Cancel", "ghost", "cancel")],
        [code("gh-2c5b"), link("web#544") + " Shorter export names", "claude-sonnet-5-5 cools down until 15:40, gpt-6.2-sol is at its hourly cap until 16:00; it starts on the first that frees", btn("Clear cooldown", "ghost", "rerun") + btn("Cancel", "ghost", "cancel")],
        [code("gh-6c18"), link("billing#262") + " Weekly usage report", "a plan: its automation runs on claude-opus-5-5 alone, on Claude Max, which needs signing in again", btn("Cancel", "ghost", "cancel")],
        [code("gh-0f3e"), link("api#171") + " Train the triage set", "no machine can run it: it asks for the label gpu", btn("Cancel", "ghost", "cancel")]], "wt--close")
    defer = fold("What can delay a job, and when it asks again", nexts([
        ("pause", "A pause window", "moved to the window&#39;s end; it reserves nothing"), ("rerun", "A retry", "from 60 seconds, and longer each time"), ("lock", "A lock or a busy folder", "again every 5 seconds, oldest first"),
        ("hourglass", "A machine without room", "about every 9 seconds, and it keeps its place"), ("attention", "No machine can run it", "every 60 seconds, for a machine that can")]), sub="5 of 31 shown here")
    held = wcard("Held and delayed", f'<h3 class="wf-h4">Held on a time or a check <span class="muted">3, longest first</span></h3>{jira}{heldjob}{dated}' + acts(btn("Cancel all held", "ghost", "cancel")) +
        f'<h3 class="wf-h4">Delayed for another reason <span class="muted">5</span></h3>{why}' +
        note("4 more delayed entries are schedules&#39; next starts, under Schedules. A job whose pool can still draw does not wait here: it draws among the models that can run.") + defer, id_="p-wj-held", sub="12 delayed: 3 held, 5 for another reason, 4 schedules")
    change = confirm("safe", "Change when gh-77c1 starts", ["web#533 New checkout tests, held 2h 14m", "Its time: 07:00 UTC, 9 Dec becomes 18:00 UTC, 8 Dec, in 2h", "Its check ci-green stays, with 14 of 96 checks used", "It reserves nothing while it waits, and up to its $2.00 job cap when it starts",
                                                            "Audited as held-change, with your name"], "Change it back to 07:00 UTC, 9 Dec", "Change when it starts")
    edit = wcard("A held job, changed", f"""<div class="field"><label for="wj-at">Not before</label><input class="input" id="wj-at" value="2026-12-08T18:00:00Z"><p class="hint">A date and time with its zone. Empty: no time.</p></div>
  <div class="field"><label for="wj-ck">And its check</label><select class="select" id="wj-ck"><option>ci-green, as it is</option><option>jira</option><option>No check</option></select></div>""" + acts(btn("Preview the change", "primary", "eye")) + change, id_="p-wj-change", sub="what Change when it starts opens")
    failed = wcard("Failed", wt([("Job", False), ("Queue", False), ("Attempts", False), ("Why, and what next", False), ("", False)], [
        [code("gh-5d10"), code("pi-jobs"), "3 of 3", "The job image is missing on build3, so the container never started. Pull the image, then retry.", btn("Retry", "", "rerun") + btn("Remove", "ghost")],
        [code("gh-2b07"), code("pi-jobs@mini1"), "1 of 1", "Work was done on web#511 since it failed, so a retry could undo it.", btn("Remove", "ghost")]], "wt--close") +
        '<div class="wf-tools__f mc-fs"><label class="mc-f"><span>Queue</span><select class="select"><option>Every queue</option><option>pi-jobs</option></select></label><label class="mc-f"><span>Repository</span><input class="input" placeholder="owner/name"></label>' + btn("Retry all 1", "", "rerun") + btn("Remove all 2", "ghost") + "</div>" +
        fold("Why each failed, in the queue&#39;s own words", f'<p>{code("gh-5d10")} docker run exited 125: Unable to find image pi-dispatch-job:5.6.1 locally</p><p>{code("gh-2b07")} job stalled more than allowable limit</p>', sub="operators only") +
        note("Retry keeps the model the job drew: on OpenRouter it reserves the job&#39;s cap again ($2.00 here), on a plan it holds no dollars, and its preview says which. Kept by the queue until retried or removed."),
        id_="p-wj-failed", sub="2")
    bulk = confirm("paid", "Retry 2 failed jobs in pi-jobs", ["gh-5d10, 3 attempts, reserves $2.00", "gh-6e21, 2 attempts, web#418, its reserve is not known", "Each is looked at again and retried by itself, through every check before a start",
                                                              "Together $2.00 for the one whose reserve is known: the total is at least this"], "Cancel each from In line, before a machine starts it", "Retry 2 jobs, at least $2.00")
    after = nexts([("done", "gh-5d10", "back in line"), ("attention", "gh-6e21", "not done: it waits now, so it changed since the preview")]) + acts(btn("Reload", "ghost", "rerun"))
    bulk_ = wcard("Several at once", bulk + '<h3 class="wf-h4">After it</h3>' + after, id_="p-wj-bulk", sub="what Retry all opens")
    # The schedules of the Automations list (gen_work11 RULES), by their names there.
    sched = wcard("Schedules", nexts([("clock", "Tidy the site folder, ops", "0 4 * * * · next 03:00 UTC, in 11h · stalls 0 of 3"),
                                      ("attention", "Docs nightly, docs", "0 6 * * * · next 05:00 UTC · refused every night: its job cap is above docs&#39;s day cap"),
                                      ("attention", "api roadmap, api", "0 7 * * * · next 06:00 UTC · overdue 4m on 8 Dec, stalls 1 of 3"),
                                      ("clock", "Weekly report, ops", "0 7 * * 1 · next Mon 06:00 UTC · stalls 0 of 3")]), id_="p-wj-sched")
    pause = wcard("Pause everything: its preview", nexts([
        ("pause", "Pauses 4 queues", "pi-jobs, pi-jobs@build3, pi-jobs@mini1, pi-jobs@mini2"),
        ("running", "4 running jobs keep running", "8 delayed and held jobs wait until you resume"),
        ("cancel", "Always-on automations stop", "5 stop; labeler&#39;s forge token is withdrawn first"),
        ("info", "Left as it is", "ops-desk and release-desk, already stopped"),
        ("audit", "Audited as fleet-pause", "Undo: Resume everything. The preview holds for 5 minutes.")]) +
        acts(btn("Pause everything", "danger", "pause"), btn("Cancel", "ghost")), id_="p-wj-pause")
    resume = wcard("Resume, which can cost money", confirm("paid", "Resume pi-jobs@mini2", ["Its waiting jobs start again: 1 waits", "Each reserves up to its own job cap and one slot when a machine starts it, so no one amount is the reserve", "On redis://127.0.0.1:6399/0, where it was seen paused. Audited as queue-resume"],
                                                            "Pause pi-jobs@mini2", "Resume pi-jobs@mini2"), id_="p-wj-resume", sub="one queue, or everything")
    tiles = "".join([
        state_tile("fix", "Part paused", "mini2&#39;s own queue is paused: it takes no job queued for it, and still takes shared jobs from pi-jobs. The top line says so.", btn("Resume mini2", "", "play")),
        state_tile("fix", "Everything paused", "By ops at 14:20. Nothing new starts anywhere; running jobs finish.", btn("Resume everything", "primary", "play")),
        state_tile("fix", "Two Valkeys", "The console reads :6399 and the deployment&#39;s .env names :6400. A pause reaches both; Resume everything is refused here.", btn("Resume the deployment&#39;s Valkey", "", "play")),
        state_tile("fix", "A pause that stopped halfway", ":6399 is paused. On :6400 it stopped after pi-jobs, at pi-jobs@mini1. Look at the queues and press it again.", btn("Pause everything", "danger", "pause")),
        state_tile("fix", "No machine starts a new job", "Every machine&#39;s disk is nearly full. No person paused it: each starts again by itself once it has room.", ""),
        state_tile(None, "Not known", "Valkey does not answer: counts show as last seen at 14:02. Pause everything is still offered.", ""),
        state_tile(None, "The machines could not be read", "Their own queues are not listed, so each count is at least what is drawn.", ""),
        state_tile(None, "More held than one read takes", "12 more are held. Not every one was read, so the number is at least this.", ""),
        state_tile("ask", "What a paused sandbox holds", "A run that waits for your answer takes no slot and counts as no running job. Under Running it says the memory and the lock it keeps, or that it sleeps on disk.", ""),
        state_tile(None, "As a viewer", "Every list and its counts, with Valkey answers in place of its address. No button and no name of a check; why a job failed is shown to operators only.", ""),
    ])
    states = wcard("This page in its other states", f'<div class="stts">{tiles}</div>', id_="p-wj-states", sub="each is drawn in place, where it holds")
    inner = (head("Fleet", "Every job the queues hold: running, waiting, held, failed, and what runs on a schedule.", end=btn("Pause everything", "danger", "pause", sm=False)) +
             views(FLEET_VIEWS, "Jobs", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{active}{queues}{held}{failed}</div><div class="wf-stack">{pause}{sched}{edit}{resume}{bulk_}</div></div>' + states)
    return wshell("Fleet", ["System", "Fleet", "Jobs"], inner)


# ---------------------------------------------------------------- WorkProjectSettings
def wps_cell(name, small):
    return f'<span class="wt__t">{name}<small>{small}</small></span>'


def size_chart():
    """Peak memory of each run against the size given and the suggestion, as project-size.mjs lays it out."""
    y = lambda gib: round(153 - gib / 8 * 133, 1)
    grid = "".join(f'<line class="wps-grid" x1="68" x2="546" y1="{y(v)}" y2="{y(v)}"/><text class="wps-axis" x="60" y="{y(v)}" text-anchor="end" dominant-baseline="middle">{v}</text>' for v in (0, 2, 4, 6, 8))
    peaks = [(96, 1.2), (128, 1.9), (150, 1.1), (171, 2.1), (208, 1.6), (240, 1.3), (263, 2.0), (301, 1.8), (322, 1.0), (351, 1.7), (384, 2.1), (412, 1.4), (437, 1.9), (470, 1.5), (498, 1.2), (527, 2.0)]
    dots = "".join(f'<circle class="wps-peak" cx="{x}" cy="{y(v)}" r="4"/>' for x, v in peaks) + f'<circle class="wps-peak wps-peak--oom" cx="188" cy="{y(8)}" r="5"/>'
    dates = "".join(f'<text class="wps-axis" x="{x}" y="175" text-anchor="{a}">{d}</text>' for x, a, d in ((68, "start", "11-10"), (227, "middle", "11-20"), (387, "middle", "11-30"), (546, "end", "12-10")))
    return (f'<figure class="wps-chart"><figcaption>GiB</figcaption><svg viewBox="0 0 560 190" role="img" aria-label="Peak memory of each run against its given size and the suggestion, last 30 days">{grid}<line class="wps-given" x1="68" x2="546" y1="{y(8)}" y2="{y(8)}"/><line class="wps-suggested" x1="68" x2="546" y1="{y(4)}" y2="{y(4)}"/>{dots}{dates}</svg>'
            '<div class="wps-key"><span><i class="wps-key--peak"></i>peak of one run</span><span><i></i>size given: 8 GiB</span><span><i class="wps-key--suggested"></i>suggested: 4 GiB</span><span><i class="wps-key--oom"></i>killed for memory: 1 run</span></div></figure>')


def projectsettings_page():
    issue = lambda n, title, text: state_tile(None, title, f"{text} Comes with #{n}.")
    opens = lambda label, body, open_=False: f'<details class="wl-open"{" open" if open_ else ""}><summary class="btn btn--sm">{label}</summary>{body}</details>'
    members = wcard("Members", wt([("Member", False), ("This week", True), ("Last run", False)], [
        [wps_cell("acme/api", "a repository on GitHub"), "18", '<a class="link" href="#">gh-e9a0</a> 15:30'], [wps_cell("acme/api-docs", "a repository on GitHub"), "6", '<a class="link" href="#">gh-7cdf</a> 13:49']], "wt--wrap") +
        note("A run records the project it started with, and keeps it. Members are locked while the secret bundle names api: change the bundle first."),
        id_="p-wps-members", cls="wps", sub="2", end=opens("Edit", ""))
    call = 'dispatch_limit_edit {"index":1,"memory":"4g","cpus":2}'
    size = wcard("Job size", props([("Given", "8 GiB and 4 CPUs a job, from the project row, unless its automation sets its own"), ("Suggested", "4 GiB and 2 CPUs")]) +
        size_chart() +
        '<p class="wf-say"><span><b>Memory: suggest 4.0 GiB.</b> p95 peak 2.1 GiB over 23 runs; none reached the limit.</span></p><p class="wf-say"><span><b>CPUs: suggest 2 CPUs.</b> p95 0.9 cores used, over 23 runs.</span></p>' +
        '<p class="wf-say"><span><b>Flow review:</b> 6 GiB and 4 CPUs a job, set on its automation. Its runs suggest 4.0 GiB of memory: p95 peak 2.0 GiB, largest 3.0 GiB, over 24 runs. <a class="link" href="#">Change its automation</a></span></p>' +
        '<p class="wf-say"><span><b>Trigger #7:</b> 12 GiB and 4 CPUs a job, set on it. It runs a command.</span></p>' +
        note("Measured inside the jobs, so it advises. Applies to scoped-limits row 2, project:api.") + acts(btn("Preview this size", "", "eye")) +
        fold("The same change as a call", f'<div class="cmd"><code>{E(call)}</code><button class="btn btn--sm" type="button">Copy</button></div>' + note("For the admin tools. It asks for the same Confirm."), sub="dispatch_limit_edit"),
        id_="p-wps-size", cls="wps", sub="peak memory a run, last 30 days")
    alloc = wcard("Share of the budget", props([("Weight", "3 of 7"), ("Floor", "$10.00 a week"), ("Share", "$40.00 of the $120.00 weekly envelope"),
                                               ("Refused by the split", "0 in this week, among retained runs"), ("Split", "by the budget split, applied Mon 06:04 UTC, until Mon 06:04 UTC")]), id_="p-wps-alloc", cls="wps", end='<a class="link" href="#">Budget split</a>')
    limits = wcard("Limits", props([("Jobs a day", "no cap"), ("At once", "3"), ("Dollars a day", "$6.00"), ("Size", "8 GiB and 4 CPUs")]) + note("From scoped-limits row 2, project:api.") + acts(opens("Change", ""), opens("Add a limit", "")), id_="p-wps-limits", cls="wps", end='<a class="link" href="#">Every limit</a>')
    bundle = wcard("Secrets", props([("Bundle", "<span>" + code("api-test") + " through " + code("onepassword") + "</span>"), ("Newest run got", "<span>" + code("API_TEST_KEY") + ", " + code("DB_URL") + "</span>"),
                                     ("Opted out", "Triage new api issues"), ("Fork reviews", "no")]) + acts(opens("Change or unbind", "")), id_="p-wps-bundle", cls="wps", sub="names only", end='<a class="link" href="#">Every secret</a>')
    targets = [
        [wps_cell("CI red on the default branch", "acme/api · main-green"), "at most 4 hours", wps_cell("6 hours", 'off since 09:30 · filed as <a class="link" href="#">api#171</a>')],
        [wps_cell("Open with the label security", "acme/api · no-security"), "at most 0", wps_cell("0", "met, measured 15:30")],
        [wps_cell("Oldest open with the label bug", "acme/api · triage"), "at most 14 days", wps_cell("9 days", "met, measured 15:30")],
        [wps_cell("Probe coverage", "coverage"), "at least 85", wps_cell("Not known", "its script took too long, since 14:00; the last number was 88")]]
    health = wcard("Health targets", wt([("Target", False), ("Limit", False), ("Now", False)], targets, "wt--wrap") +
        note("api-health is measured every 30 minutes, without a model. A target that is off keeps one issue open, closed once it is met.") + acts(opens("Change targets", "")), id_="p-wps-health", sub="2 met, 1 off, 1 not known")
    def may(word, what, on, locked=False):
        end = '<span class="muted">never</span>' if locked else f'<label class="wf-sw"><input type="checkbox"{" checked" if on else ""} aria-label="{word}"></label>'
        return f'<li class="setr"><span><b>{word}</b><small>{what}</small></span>{end}</li>'
    inbox = lambda v, label, cls="": f'<input class="wf-box{cls}" value="{v}" aria-label="{label}">'
    def member(n, role, model, looks):
        return (f'<li class="setr cst-m"><div class="cst-m__f">{inbox(role, f"Member {n}: its role")}{inbox(model, f"Member {n}: its model")}{inbox(looks, f"Member {n}: what it looks for", " cst-m__l")}</div>'
                f'<label class="btn btn--sm btn--ghost cst-rm"><input type="checkbox" aria-label="Take {role or "it"} out"><span>Remove</span><span>Keep</span></label></li>')
    members_ = "".join(member(i + 1, r, m, t_) for i, (r, m, t_) in enumerate([
        ("risk", "anthropic/claude-opus-5-5", "what could go wrong, and what cannot be undone"), ("maintainer", "openai/gpt-5.2", "what the repository and earlier answers already decide"),
        ("cost", "anthropic/claude-haiku-5-5", "what each choice spends")]))
    record = (stats([("Agreed", "8 of 9", "you chose what it would have"), ("Came to you", "7", "outside the mandate, split or too little context"), ("Councils", "16", "30 days, $0.87")]) + note("Agreed counts this council&#39;s settings only; the others count 30 days.") +
              '<p>The miss: <a class="link" href="#">api#122</a>. It would have kept the v1 client; you dropped it. One it settled itself says what it chose, and how you said no: you stopped its run.</p>')
    floor_ = """<ul class="ny__list"><li>Security: secrets, credentials, permissions, network reach.</li><li>Money over an automation&#39;s declared cap, and a gate pi-dispatch cannot enforce.</li>
    <li>A request with no named choices, or one a member flags.</li><li>What a person answered on the task before, and how a task ends.</li><li>Merging, which is never a gate.</li></ul><p>The floor is code: no page, file or tool puts one of these in a mandate, the Assistant included.</p>"""
    knows = nexts([("folder", "About api", "AGENTS.md and README.md at each run&#39;s base, 14 standing answers, and 23 earlier decisions by a person"),
                   ("eye", "About you", "your decision notes above, and what you chose on similar requests")])
    seg = lambda label, opts: f'<div class="seg" role="radiogroup" aria-label="{label}">' + "".join(
        f'<label><input type="radio" name="wps-{label.lower()}"{" checked" if on else ""}{" disabled" if off else ""}>{sm("slot-held") if off else ""}{word}</label>' for word, on, off in opts) + "</div>"
    mode = seg("Mode", [("Off", False, False), ("Advise", False, False), ("Shadow", True, False), ("Decide", False, True)])
    rounds = seg("Rounds", [("1", False, False), ("2", True, False)])
    usd = lambda v, label: f'<span>$</span>{inbox(v, label, " cst-n")}'
    closed = (f'<div class="tk__prog">{pbar(.9, "idle", "9 of the 10 requests it needs", h=8)}<small>9 of 10 requests, 8 agreed</small></div>' +
              say("<b>Closed: 1 more request to go. The next one has to agree.</b> It opens once 9 of the newest 10 requests it would have settled are what you chose. The same question asked again counts once.") +
              '<div class="tk__acts"><button class="btn btn--sm" type="button" disabled>Let the council decide</button></div>')
    council = wcard("Council", '<form class="cst">' + acts(mode) + note("Shadow: it records what it would settle, and you decide. Advise: its vote marks the recommended choice. Decide: it settles what it may, once you let it.") +
        f"""<h3 class="wf-h4">Its members</h3><ul class="setl">{members_}</ul>""" +
        fold("Add a member", f'<ul class="setl">{member(4, "", "", "")}</ul>', sub="2 to 5") +
        note("Each has a role, a model of its own and what it looks for. No two on one model: one model asked twice agrees with itself.") +
        props([("Quorum", "all members choose the same"), ("Rounds", rounds), ("A council may cost", usd("0.30", "A council may cost, in dollars")), ("All of them, a day", usd("3.00", "All of them, a day, in dollars")),
               ("A council may take", f'{inbox("5", "A council may take, in minutes", " cst-n")}<span>minutes</span>'), ("Used by", "every automation of api; Docs nightly turns it off"),
               ("Decision model", inbox("openrouter/typesafe/jev-1.13", "Decision model", " cst-w"))]) +
        note("Past any cap, the request comes to you. In round 2 each member sees the others&#39; first votes. The decision model says which kind each request is: without one, none is inside the list below, and every request comes to you.") +
        f"""<h3 class="wf-h4">What it may decide</h3>
  <ul class="setl">{may("Conventions", "how this repository does things: commands, names, layout", True)}{may("How-to", "what the docs or the code already show", True)}{may("Already decided", "what an earlier decision or a standing answer settles", True)}{may("Scope", "how much of an issue to do in one run", True)}{may("A raise within the cap", "more money, up to what the automation declares", True)}{may("Roadmap", "a move into or out of Now, dropping an item, a change of goals", False)}{may("Product", "what customers get or pay for", False)}{may("Security, and money over a cap", "the deployment&#39;s floor", False, True)}</ul>""" +
        note("With every switch off, each request still comes to you.") +
        f"""<div class="field"><label for="wps-notes">Your decision notes</label><textarea class="textarea" id="wps-notes" rows="3">Keep API behaviour stable and documented. Ask me about anything customers pay for. A raise under $5 is fine when tests are the reason.</textarea></div>
  {note("Members read these as how you decide, so they go to each member&#39;s provider: up to 2,000 characters, and no key or token. Without notes, or with fewer than 5 earlier decisions, a request comes to you as too little context.")}""" +
        acts(btn("Preview changes", "primary", "eye"), btn("Ask pi to draft them", "ghost", "comment")) +
        note("Turning the council off applies at once, with Undo, and so does a change that only sends you more. One that also starts its record again or ends a vote asks first, as anything else does.") + "</form>" +
        '<h3 class="wf-h4">Let the council decide</h3>' + closed +
        fold("Shadow record", record, open_=True, sub="9 requests it would have settled, 8 agreed; $0.87 in 30 days") +
        fold("What it knows", knows, sub="the project and you") + fold("Never decided by a council", floor_, sub="the floor"), id_="p-wps-council")
    change = confirm("safe", "Change api&#39;s council", [
        "It may decide roadmap requests too: this widens its mandate",
        "A day&#39;s cap goes from $3.00 to $2.00: this narrows it",
        "Its shadow record starts again: 9 requests counted so far, 8 agreed, and those were another council&#39;s",
        "The council that waits or votes now ends, and its request comes to you",
        "For requests asked from now on", "Kept in projects.json", "Audited as council-settings, with your name."], "Set it back, from the banner", "Change the council")
    once = banner("ok", "done", "Changed api&#39;s council", "A day&#39;s cap goes from $3.00 to $2.00: this narrows it. Changed by ops. <a class=\"link\" href=\"#\">Audit row 44</a>. <b>Undo:</b> Set it back as it was.", btn("Undo", "ghost"))
    first = confirm("safe", "Give web a council", [
        "In shadow: it records what it would settle, and you decide",
        "3 members vote, and all of them have to choose the same: risk on claude-opus-5-5, maintainer on gpt-5.2 and cost on claude-haiku-5-5",
        "A council&#39;s cap is $0.30", "A day&#39;s cap is $3.00",
        "It may decide nothing yet: each switch under What it may decide is off",
        "Once they start, one costs at most $0.30, its cap. That may not hold its 6 votes: it can stop halfway as failed, and what its votes cost is spent",
        f"$0.84 holds every vote on these models, each counted at its longest {btn('Put $0.84 in the form', '', '')}",
        "Kept in projects.json", "Audited as council-settings, with your name."], "Turn web&#39;s council off again", "Save the council",
        extra=fold("The lines of the file", "<p>The 31 lines it adds to projects.json.</p>", sub="projects.json"),
        about="No council starts yet: it has none of your decision notes. Until then every request comes to you.")
    dear = confirm("safe", "Change api&#39;s council", [
        "maintainer votes on gpt-5.5, where it was gpt-5.2",
        "One council costs at most $0.30, its cap. That may not hold its 6 votes: it can stop halfway as failed, and what its votes cost is spent",
        f"$0.90 holds every vote on these models, each counted at its longest {btn('Put $0.90 in the form', '', '')}"], "Set it back, from the banner", "Change the council")
    open_ = confirm("danger", "Let api&#39;s council decide", [
        "When all 3 members choose the same, inside the mandate and each with enough context, the run goes on with it and nobody is asked",
        "At most 3 requests on one issue in 35 days, and 10 of api in 24 hours. The rest come to you",
        "At most $20.00 in 24 hours: 10 runs, none over $2.00, the highest limit of an automation it may settle for. Its councils cost at most $3.00 a UTC day beside that, and follow-ups of such a run come on top",
        "Never: security, money over a limit, a question in words or a set of questions, the same request twice on an issue, one on a pull request or of a run no person started, and whatever it could not read whole",
        "Its issue gets one fixed comment. Your no counts against it: steer or stop that run or close its issue while it works. The console and pi-dispatch cancel are how you stop it",
        "So does a reply on the issue by an owner, member or collaborator, with the comment phrase and /decline or another /choose, up to 35 days after. A plain &quot;no&quot; there counts for nothing",
        "At 8 of its newest 10 or fewer it is back in shadow by itself",
        "Settled requests stay on Needs you for 7 days, each with its council run",
        "For requests asked from now on. Kept in projects.json, with a switch in Valkey. Audited as council-decide-on, with your name"], "Back to shadow, at once and without a Confirm", "Let the council decide")
    blank = "".join(member(i + 1, r, "", t_) for i, (r, t_) in enumerate([("risk", "what could go wrong, and what cannot be undone"), ("maintainer", "what the repository and earlier answers already decide"), ("cost", "what each choice spends")]))
    give = fold("Give it a council", f"""<form class="cst">{acts(seg("First", [("Off", True, False), ("Advise", False, False), ("Shadow", False, False), ("Decide", False, True)]))}<h3 class="wf-h4">Its members</h3><ul class="setl">{blank}</ul>{fold("Add a member", "", sub="2 to 5")}{acts(btn("Preview changes", "primary", "eye"))}</form>""", open_=True, sub="two to five models vote first, at most $0.30 a request")
    council_states = wcard("The council&#39;s changes, and when it may decide", f"""<div class="cards-2"><div class="wf-stack">
  <div class="stt">{mark()}<div><b>Preview changes opens this</b><p>One bar for the mode, members, rounds, caps, the mandate and your notes.</p></div></div>{change}
  <div class="stt">{mark("fix")}<div><b>A cap its votes may not fit</b><p>Dear models need a larger cap: the preview says what would hold every vote, and one press puts that amount in the form, where it is previewed as any change is.</p></div></div>{dear}
  <div class="stt">{mark("ready")}<div><b>Applied at once</b><p>The page is read again with this in view and the focus on it, at every width. It says what the preview would have. Where something else on the page is not saved yet, the preview opens instead and waits.</p></div></div>{once}
  <div class="stt">{mark("decide")}<div><b>Open: the bar is met</b><p>10 of 10 requests, 9 agreed. Let the council decide becomes a button, and opens this.</p></div></div>{open_}</div>
<div class="wf-stack">
  <article class="stt">{mark("ready")}<div><b>Deciding</b><p>Since 9 Dec, 14:20 UTC, by ops. It settled 4 requests in the last 24 hours, of the 10 it may, and sent you 3 this week. 9 of its newest 10 agreed; at 8 it is back in shadow by itself.</p><div class="tk__acts">{btn("Back to shadow", "", "rerun")}</div><p>Back to shadow needs no Confirm, and holds for every request it has not settled yet.</p></div></article>
  <article class="stt">{mark("fix")}<div><b>Back in shadow by itself</b><p>On 12 Dec, 09:10 UTC: 8 of its newest 10 agreed, and 9 have to. Every request comes to you again, and you let it decide again once it meets the bar. It says so too where it became another council, such as with another member or repository, and where Valkey&#39;s data was put back, which does not know what you said since.</p></div></article>
  <article class="stt">{mark("fix")}<div><b>Decide in the file, without your switch</b><p>projects.json says decide, and you have not let it decide here, so it works as shadow. Where you turned its switch off and the file still says decide, it says that.</p></div></article>
  <article class="stt">{mark("fix")}<div><b>Another council by now</b><p>It changed since you let it decide, so it is another council now: its members, their models, the rounds, the notes, the project&#39;s repositories or the release&#39;s rules are others, or it may decide more. Every request comes to you again, and you let it decide again once it meets the bar.</p></div></article>
  <article class="stt">{mark("fix")}<div><b>Refused: an older release</b><p>mini2 runs 5.7.0, which would take the run that goes on for one a person answered. The council cannot decide until every machine runs this release. <a class="link" href="#">Upgrade</a></p></div></article>
  <article class="stt">{mark("fix")}<div><b>Refused: no dollar cap</b><p>Fix api issues asks questions a council could answer, and its runs have no dollar cap at all. Give it one, or the deployment, or leave the council out of it. <a class="link" href="#">Open Fix api issues</a></p></div></article>
  <article class="stt">{mark()}<div><b>No council</b><p>Every request of api comes straight to you, in one line; the form is folded under it as Give it a council. It offers three members and the caps above: you choose their models, then Advise or Shadow. One that is Off keeps its form open.</p></div></article>
  {give}
  <div class="stt">{mark()}<div><b>A first council</b><p>Why none starts yet stands first and alone. The file&#39;s lines are folded: what they say is said above them.</p></div></div>{first}
  <article class="stt">{mark("fix")}<div><b>No council starts on these settings</b><p>Stands at the top of the card as long as it is true: it has no decision notes, or its cap is below one vote on its models, with what one takes.</p></div></article>
  <article class="stt">{mark()}<div><b>As a viewer, or on a read-only console</b><p>The mode, the caps, the classes it may decide and the counts. A viewer reads no decision notes. An operator whose console takes no changes reads what each member looks for, and the notes. No control, and no button.</p></div></article></div></div>""", id_="p-wps-council-states")
    def loads_card(id_, sub, tone, icon_, top, small, rows, hosts=None, foot="", link=""):
        body = say(top + (f' <a class="link" href="#">{link}</a>' if link else ""), tone, icon_) + "".join(f'<p class="wf-hint">{x}</p>' for x in small)
        if rows:
            body += '<table class="wt wt--rows wt--wrap"><tbody>' + "".join(f'<tr><th scope="row">{k}</th><td><span class="wt__t">{v}{f"<small>{m}</small>" if m else ""}</span></td></tr>' for k, v, m in rows) + "</tbody></table>"
        if hosts:
            body += '<h3 class="wf-h4">By host</h3>' + wt([("Host", False), ("Runs", True), ("Recorded", True), ("Extensions", False), ("Flows", False)], hosts, "wt--wrap")
        return wcard("What its runs load", body + (note(foot) if foot else ""), id_=id_, sub=sub)
    loads = loads_card("p-wps-loads", "24 runs in the last 7 days", "attention", "fix", "<b>Runs differ by host: build3's overlay adds git-guard.</b>", [], [
        ("pi", "pi 1.11.0 in pi-job:5.8.1", "every recorded run"), ("Models", "anthropic / claude-sonnet-5-5", "every recorded run"),
        ("Extensions", "pi-lint", "from each host&#39;s newest run able to show them, and git-guard on build3; 3 runs could not be read"),
        ("Flows", f'{code("fix-issue")} in 15, {code("review")} in 6', "fix-issue from acme/api&#39;s .pi/skills; review from the overlay"),
        ("MCP", "none", "no recorded run names a server"), ("Missing", "nothing", "no record says a run lacked its flow or an extension, or was stopped by an MCP server"),
        ("Not read", "3 of 24 runs", "gh-e9a0 was refused before its container started; gh-4a7e&#39;s runner did not say; an older release wrote gh-c3f8"),
        ("Used", f'{code("frontend-fix")} in 9 runs, {code("triage")} in 4 runs', "of the 21 runs that say which skills they used")],
        [[wps_cell("build3", "podman"), "18", "15", '<span class="wt__t">pi-lint, git-guard <span class="muted">(overlay)</span></span>', f'<span class="wt__t">{code("fix-issue")}</span>'], [wps_cell("mini2", "docker"), "6", "6", '<span class="wt__t">pi-lint</span>', f'<span class="wt__t">{code("review")}</span>']],
        "Two builds of one image tag have different ids, so an id is never counted as a difference.", "Open build3")
    runs = wcard("Runs and triggers here", stats([("Runs", "11", "9 completed, 1 failed, 1 refused"), ("In line", "2", "")]) +
        say('<b>Worst:</b> <a class="link" href="#">gh-e9a0</a> failed on build3: the tests did not pass.', "failed", "fix") +
        wt([("Trigger that ran here", False), ("Runs", True)], [[wps_cell('<a class="link" href="#">Fix api issues</a>', "issue on github, fix-issue"), "9"], [wps_cell('<a class="link" href="#">Review api pull requests</a>', "pull request on github, review"), "2"]], "wt--wrap") +
        note("A forge&#39;s events come from any member that sends them. A schedule runs here when its folder is a member."), id_="p-wps-runs", sub="last 24 hours", end='<a class="link" href="#">All its runs</a>')
    opts = [("Follow-ups", "pi fixes its own failed checks and conflicts, a few rounds a task", True)]
    rows_ = "".join(f'<li class="setr"><span><b>{a}</b><small>{b}</small></span><span class="wf-sw{" wf-sw--on" if on else ""}" role="switch" aria-checked="{"true" if on else "false"}"></span></li>' for a, b, on in opts)
    defaults = wcard("Defaults this project opts out of", f'<ul class="setl">{rows_}</ul>' +
                     note("On for every project unless it opts out here. Turning it off applies at once; turning it back on needs Confirm. Kept in projects.json, so losing Valkey never turns it back on.") +
                     '<div class="stts wps-later">' + issue(1311, "The model relay", "A job holds a token of its own, never the key.") + issue(1314, "Draft a fix", "A run drafts a sentence for an automation&#39;s instructions, and a person adds it.") +
                     issue(1329, "Numbers for an own view", "A view the Assistant drew gets the project&#39;s numbers in its sealed frame.") + state_tile(None, "Merging back to shadow", "The Assistant may switch it back, unless the project turns this off; only a person turns shadow off.") + "</div>" +
                     note('<a class="link" href="#">Its goal, and how its roadmap is kept, are on its Roadmap.</a>'),
                     id_="p-wps-defaults")
    kept = "".join(f'<li><span>{q}<small>answered {t} on <a class="link" href="#">{on}</a></small></span><b>{a}</b>{btn("Let pi ask again", "ghost")}</li>' for q, a, t, on in [
        ("What does the export limit count?", "Per API key (per-key)", "14:39", "api#131"), ("What happens at the limit?", "Refuse and say when (refuse)", "14:39", "api#131"),
        ("Which word do our pages use for a customer: account or client?", "Account, everywhere", "30 Sep 09:39", "api-docs#88")])
    settled = wcard("Settled for the whole project", say("Later runs and reviews of every task here work by these answers. pi can&#39;t ask one of them again, unless it says what changed since.") +
                    f'<ul class="wq-check">{kept}</ul>', id_="p-wps-settled", sub="3 answers")
    settled = settled.replace("</ul>", "</ul>" + note("What a new answer takes off is named before you confirm it: This replaces project api&#39;s answer, for the same question, or Project api&#39;s list is full, so its oldest goes."))
    network = wcard("Network", props([("Allows", "<span>" + code("api.stripe.com") + ", " + code("sentry.io") + "</span>"), ("Blocks", "nothing"), ("Refused in 7 days", "4 requests to 2 hosts")]) +
                    acts(btn("Change on Fleet &gt; Network", "ghost", "chev-r")) + note("Beyond everyone&#39;s list, for every job of api. A block here wins over every allow."), id_="p-wps-network", cls="wps")
    delete = wcard("Delete api", say("Delete project api: refused while scoped limits row 2 (project:api) names it. Remove that row first.", "attention", "fix") + note("All that names it now: scoped limits row 2, the secret bundle api-test and an envelope floor.") +
                   acts(btn("Delete api", "danger", "")), id_="p-wps-delete")
    rule = lambda by, what, kind: f'<li class="setr"><span><b>{by}</b><small>{what}</small></span><span>{kind}</span>{btn("Take out", "ghost")}</li>'
    fldk = lambda i, label, control, hint="": f'<div class="field"><label for="{i}">{label}</label>{control}{f"""<p class="field__hint">{hint}</p>""" if hint else ""}</div>'
    pick = lambda i, opts: f'<select class="select" id="{i}">' + "".join(f"<option>{o}</option>" for o in opts) + "</select>"
    kinds = wcard("What tasks were for", '<ul class="setl">' + rule("customer", "a label", "Product") + rule("dependencies", "a label", "Upkeep") + rule("Repair main", "an automation", "The pipeline itself") + "</ul>" +
                  note("The first rule that fits wins, in this order. A task no rule fits is not sorted, and is never counted as product. No model reads a task to sort it.") +
                  '<h4 class="wf-h4">Add a rule</h4>' + fldk("wps-kl", "A label", '<input class="input" id="wps-kl">', "As the forge has it. Labels are read on GitHub and Forgejo.") +
                  fldk("wps-ka", "Or an automation", pick("wps-ka", ["none", "Fix api issues", "Repair main"])) + fldk("wps-km", "Means", pick("wps-km", ["Product", "Upkeep", "The pipeline itself"])) + acts(btn("Add a rule", "", "plus")),
                  id_="p-wps-kinds", end='<a class="link" href="#">What a week came to</a>')

    # What its buttons open, and its other states: for the card alone, each beside the panel it belongs to.
    fld = lambda label, box, hint="", cls="": f'<div{f""" class="{cls}" """.rstrip() if cls else ""}><dt>{label}</dt><dd>{box}{f"""<span class="wf-hint">{hint}</span>""" if hint else ""}</dd></div>'
    one = f"""<div class="ae-forms"><section class="ae-form"><h3>The target</h3><dl class="wf-props">{fld("Its name", inbox("main-green", "Its name"), "kept as it is: another name is another target")}{fld("What it measures", seg("Measures", [("CI red", True, False), ("Open", False, False), ("Oldest open", False, False), ("Probe", False, False)]), cls="wps-wide")}
  {fld("Repository", seg("Forge", [("GitHub", True, False), ("GitLab", False, False), ("Forgejo", False, False)]) + inbox("acme/api", "Repository"))}{fld("Limit", seg("Bound", [("At most", True, False), ("At least", False, False)]) + inbox("4", "Limit", " ae-n"), "in hours")}
  {fld("Measured every", inbox("30", "Minutes", " ae-n") + "<span>minutes</span>", "for every target of api-health")}</dl></section>
<section class="ae-form"><h3>The issue it keeps</h3><dl class="wf-props">{fld("Rule", inbox("api-off-target", "Rule"))}{fld("Opened in", seg("Opened on", [("GitHub", True, False), ("GitLab", False, False), ("Forgejo", False, False)]) + inbox("acme/api", "Opened in"))}
  {fld("Closes once met for", inbox("6h", "Closes once met for", " ae-n"), "such as 6h; empty never closes it")}</dl></section></div>{acts(btn("Preview the change", "primary", "eye"), btn("Remove this target", "ghost"))}"""
    health_form = wcard("Change targets, open", f"""<div class="wps-forms">{fold("CI red on the default branch", one, open_=True, sub="main-green")}{fold("Open with the label security", "", sub="no-security")}{fold("Oldest open with the label bug", "", sub="triage")}{fold("Probe coverage", "", sub="coverage")}{fold("Add a target to api-health", "", sub="4 of 16")}{fold("Add a target in a new source", "", sub="measured on its own schedule")}</div>""" +
        note("Each is previewed and confirmed. The script behind a probe is declared on a machine, on that machine&#39;s own page, never here."))
    diff = lambda rows: '<div class="diff"><p class="diff__h">projects.json</p><div class="diff__b">' + "".join(f'<span class="{c}">{t}</span>' for c, t in rows) + "</div></div>"
    edit = wcard("Edit members, open", f"""<div class="field"><label for="wps-m">Members</label><textarea class="textarea" id="wps-m" rows="3">github:acme/web\ngithub:acme/web-docs</textarea></div>{note("One a line: a repository with its forge, or an absolute folder. Every member stays named here; one you leave out leaves the project.")}{acts(btn("Preview the edit", "primary", "eye"))}
  <div class="field"><label for="wps-n">Name people read</label><input class="input" id="wps-n" value="Web shop"></div>{note("Empty takes the name off, and its id web is shown. The id never changes.")}{acts(btn("Preview the name", "", "eye"))}""") + confirm("safe", "Edit project web", [
        "github:acme/web-docs joins: its runs count here from the next pickup", "Records already written keep their project", "Kept in projects.json", "Audited as project-edit, with your name"], "Edit project web back to what it said", "Change it",
        extra=diff([("d-ctx", '"members": ['), ("d-del", '  "github:acme/web"'), ("d-add", '  "github:acme/web",'), ("d-add", '  "github:acme/web-docs"'), ("d-ctx", "]")]))
    tile = lambda kind, title, text: state_tile(kind, title, text)
    states = wcard("What its buttons open, and its other states", f"""{health_form}<div class="cards-2"><div class="wf-stack">{edit}</div><div class="wf-stack">
  {loads_card("p-wps-loads-incomplete", "24 runs in the last 7 days", "attention", "fix", "<b>Read from 9 of its 24 runs in the last 7 days, so runs may differ in ways this does not show.</b>", ["15 runs were not read: an older release wrote 15.", "The records of build3 were cut to fit, so they keep no whole list to compare."], [("pi", "pi 1.11.0 in pi-job:5.8.1", "the 9 recorded"), ("Extensions", "pi-lint, git-guard", ""), ("Missing", "nothing in the 9 recorded", "a run with no record cannot say")])}
  {loads_card("p-wps-loads-same", "8 runs in the last 7 days", "ok", "ready", "<b>Runs load the same on each host: build3 and mini2.</b>", [], [("pi", "pi 1.11.0 in pi-job:5.8.1", "every recorded run"), ("Extensions", "pi-lint", "")], foot="Compared by pi, image tag, packages and overlay.")}
  {loads_card("p-wps-loads-none", "2 runs in the last 7 days", "", "", "No recorded run says what it loaded.", [], [])}
  {tile("fix", "Project unavailable", "projects.json could not be read, or does not load: this stands alone on the page, with the reason and what to do.")}
  {tile("fix", "A part that could not be read", "Each part reads for itself. One that failed says so in its own card, with the reason where one is known, and the others stay. Nothing it could not read is shown as 0, none, the same on every host or met.")}
  {tile("fix", "A host that did not answer", "Its row was not read: Job size and Network say so by its name. It is never called different or the same.")}
  {tile(None, "No size to suggest", "Suggested says why, as the verdicts under it do: more memory than this host offers, or not enough runs yet for its CPUs. It is the size it has only where memory and CPUs both fit.")}
  {tile(None, "An automation with a size of its own", "Its jobs get that size, not the project&#39;s, and its flow has a line of its own under the verdicts (#1610). So has a flow whose runs ask for another size than the project&#39;s. Past four flows the rest are folded. Where the triggers file could not be read, one line says that no flow is judged by itself.")}
  {tile(None, "No health target", "None yet. Change targets is Add a target, and the form is under it.")}
  {tile(None, "A file nobody can read", "triggers.json could not be read, so its health targets are not known, and no form is drawn.")}
  {tile(None, "As a viewer", "The facts and the counts: no form, no Delete, no decision notes, no way to a host, no name of an allowed or blocked host, no skill a run used.")}
  {tile(None, "On a read-only console", "An operator reads everything. No button that changes something is drawn, and one line says why.")}</div></div>""", id_="p-wps-states")
    inner = (head("api", f'{ptag("api")} acme/api, acme/api-docs · its settings') + views(PROJECT_VIEWS, "Settings", "Project views") +
             f'<div class="wf-cols"><div class="wf-stack">{council}{health}{kinds}{size}{loads}{runs}</div><div class="wf-stack">{defaults}{settled}{network}{members}{alloc}{limits}{bundle}{delete}</div></div>' + council_states + states)
    return wshell("Projects", ["Projects", "api", "Settings"], inner)


# ---------------------------------------------------------------- WorkRoadmapItem
def roadmapitem_page():
    item = wcard("On the roadmap", props([("Lane", "Next, second of 6"), ("Why there", "run gh-5d02 failed on a 429, and the launch needs exports: the roadmap automation, 06:12"),
                                         ("Pinned", "no"), ("Starts", "when a Now slot frees; drive in shadow would start it with Fix api issues")]) +
                 acts(btn("Move", "", "more"), btn("Pin here", "", "flag")) + note("A move by a person is kept: the roadmap automation may not move a pinned item."), id_="p-wri-item")
    parts = wcard("Its parent and parts", nexts([
        ("flag", "Parent: api#150 Exports for the launch", "4 of 7 parts done"),
        ("done", "api#161 Back off in the exporter", "merged 3 Dec"),
        ("running", "api#163 Retry exports on HTTP 429", "this item"),
        ("hourglass", "sdk-js#41 Handle 429 in the JS client", "not on api&#39;s roadmap, open 12 days")]) +
        note("Read from the forge: GitHub sub-issues, GitLab tasks and their parent (#1301). What each forge gives is measured in its lab (#1274); a part the forge does not give says not read."),
        id_="p-wri-parts")
    deps = wcard("What it waits on, and what waits on it", nexts([
        ("chain", "Comes after api#147", "Cursor pagination, not started: the roadmap automation&#39;s order"),
        ("chain", "Holds up billing#270", "Exports page for the launch: the forge&#39;s link")]) +
        note("From the forge solid, from the roadmap dashed, as on the Timeline."), id_="p-wri-deps", end='<a class="link" href="#">Timeline</a>')
    cost = wcard("What it may cost", stats([("Similar items", "$0.60 to $1.50", "11 closed in 90 days"), ("Days", "2", "median, 6 at p80")]) +
                 note("Measured from closed items, never a model&#39;s guess."), id_="p-wri-cost")
    hist = wcard("Its history", nexts([("info", "Later to Next", "06:12 today, the roadmap automation: run gh-5d02 failed on a 429"),
                                       ("info", "Added to Later", "28 Nov, by ops"), ("failed", "Into Now, refused", "1 Dec: Now was full (5 of 5)")]), id_="p-wri-history")
    off = wcard("Not on the roadmap", wt([("Task", False), ("Open", False), ("", False)], [
        ['<a class="link" href="#">api#172</a> Log export sizes', "2 days", btn("Add to a lane", "", "plus")],
        ['<a class="link" href="#">api#169</a> Typo in the 404 page', "5 days", btn("Add to a lane", "", "plus")]]) +
        acts(btn("Add by reference", "", "plus"), btn("Make a new item", "", "edit")) + note("Make a new item opens an issue on the forge, after a preview."), id_="p-wri-off")
    inner = (head("api#163 Retry exports on HTTP 429", f'{ptag("api")} on api&#39;s roadmap', end=btn("Open the task", "", "chev-r")) + views(PROJECT_VIEWS, "Roadmap", "Project views") +
             f'<div class="wf-cols"><div class="wf-stack">{item}{parts}{deps}</div><div class="wf-stack">{cost}{hist}{off}</div></div>')
    return wshell("Projects", ["Projects", "api", "Roadmap", "api#163"], inner)


# ---------------------------------------------------------------- WorkRequests
def requests_page():
    # Every item Home counts, in the same order (Blocking, then High, then the oldest), as rows: Home shows the first 5 of these.
    says = {"api#131": "Export limit: per API key or per account?", "web#415": "Raise the limit from $5.00 to $8.00", "docs#88": "Which site hosts the changelog?",
            "billing#260": "Refused: build3&#39;s network proxy is down", "docs#93": "&#8220;The UPS battery is worn out: it holds mini1 for 4 minutes, not 20. Can someone buy two new ones and swap them?&#8221;", "gh-7c21": "Failed: it stopped on its second attempt", "ops-desk": "In a crash loop: stopped after 5 failures in 10 minutes",
            "claude-team": "Needs signing in again", "api&#39;s roadmap": "Move api#170 into Now: it is on the launch path", "triage": f"&#8220;{TRIAGE_ASKS}&#8221;"}
    items = sorted(T["you"] + HOME_MORE, key=lambda x: ({"blocking": 0, "high": 1}.get(x.get("prio"), 2), -minutes(x["since"])))

    def row(n, x):
        kind = f'<small>{x["kind"]}</small>' if x["kind"] not in ("Question", "Approval", "Setup problem") else ""
        if x["mk"] == "todo":   # how far and by when, each only where pi wrote it (#1470)
            kind = f'<small>To do: 0 of {len(x["steps"])} steps done, needed by {x["due_short"]}</small>'
        if x.get("result"):
            kind += f'<small>{x["result"]}</small>'
        # What is on a forge leads there too, for every role; the whole reference where two repositories share a short name.
        if re.search(r"#[0-9]+$", x["ref"]):
            kind += '<small><a class="link" href="#">On GitHub</a></small>'
        acts_ = {"api#131": btn("Answer", "answer", "comment"), "web#415": btn("Approve $8.00", "", "spend") + btn("Decline", "ghost"), "docs#88": btn("Answer", "", "comment"),
                 "triage": btn("Answer", "", "comment") + btn("Its page", "ghost", "chev-r")}.get(x["ref"]) or btn(x["btns"][0][0], "", x["btns"][0][1])
        return [mark(x["mk"]), f'<span class="wt__t"><a class="link" href="#">{x["ref"]}</a> {says[x["ref"]]}{kind}</span>', x["prio"], x["blocks_short"], x["since"], acts_]
    others = wt([("", False), ("Waits", False), ("Holds up", False), ("Waiting", False), ("", False)], [
        [mark("fix"), '<span class="wt__t"><a class="link" href="#">claude-max</a> No reset known, and its retest has passed<small>Used up</small></span>', "2 jobs", "6h 10m", btn("Open Connections", "", "chev-r")],
        [mark("fix"), '<span class="wt__t"><a class="link" href="#">Trigger 4</a> Its wait check could not be read, 3 times in a row<small>A wait check unread</small></span>', "1 job", "41m", btn("Open the trigger", "", "chev-r")]])
    heads = [("", False), ("Request", False), ("Priority", False), ("Blocks", False), ("Waiting", False), ("", False)]
    of = lambda g: wt(heads, [row(i, x) for i, x in enumerate(items) if group_of(x) == g])
    needs = wcard("Needs you, most urgent first", need_tabs(items) + of("Decide") +
                  f'<p class="wf-sys__l">api&#39;s goal waits for {len(DECISIONS)} decisions. They stand on <a class="link" href="#">Home</a>, not in this count.</p>' + tests_line() +
                  '<h3 class="wf-h3">The tab Do</h3>' + of("Do") +
                  fold("Two more waits that only a person can clear", others, open_=True, sub="rows this list gains when they happen") +
                  note("A reference opens the whole request on its task. An always-on automation&#39;s question is answered here or on its page, and Decide opens the project&#39;s roadmap."),
                  id_="p-wrq-needs", sub=f"{NEEDS} requests", help_=NEEDS_HELP)
    council = wcard("With the council", wt([("Request", False), ("Votes so far", False), ("", False)], [
        ['<a class="link" href="#">web#520</a> Which date format do exports use?', '<a class="link" href="#">Round 1: 2 of 3 voted, 40s of 5m</a>', btn("Decide now", "", "steer")]]) +
        note("Decide now stops its job; the votes so far stay as advice. A council that has not started keeps a request from the list above for 10 minutes at most."), id_="p-wrq-council")
    settled = wcard("Settled by the council, 7 days", say("<b>web&#39;s council is back in shadow</b> since 12 Dec, 09:10 UTC: 8 of its newest 10 agreed, and 9 have to. Every request of web comes to you again. <a class=\"link\" href=\"#\">Its settings</a>", "attention", "fix") + wt([("Request", False), ("Choice", False), ("Council run", False), ("A person", False)], [
        ['<a class="link" href="#">billing#261</a> Raise the limit to $3.00', "Approve, 3 of 3 <small>nobody was asked</small>", '<a class="link" href="#">Its votes</a>', 'nobody: <a class="link" href="#">its run</a> went on at 14:58'],
        ['<a class="link" href="#">billing#254</a> Round refunds up, or to the cent?', "To the cent, 3 of 3 <small>a person said no</small>", '<a class="link" href="#">Its votes</a>', "said no: stopped its run"],
        ['<a class="link" href="#">web#430</a> Raise the limit to $2.00', "would choose Approve, 3 of 3, in shadow", '<a class="link" href="#">Its votes</a>', "a person agreed: web 6 of 10"]]) +
        note('33 more in these 7 days, on their projects&#39; pages: <a class="link" href="#">web&#39;s council</a> (20), <a class="link" href="#">billing&#39;s council</a> (13).') +
        f"""<h3 class="wf-h4">What it says on the issue</h3>
  <div class="ny ny--full"><blockquote class="ny__q"><p>The council of project billing settled this request: approve (3 of 3). The run resumes as gh-council-3c90a1b2c3d4. An owner, member or collaborator says no by replying with this repository&#39;s pi-dispatch comment phrase followed by /decline. It counts against the council, and stops the run if a worker is free to take it in time. To stop it yourself, use the console or `pi-dispatch cancel gh-council-3c90a1b2c3d4`.</p><footer>The worker posts it once on billing#261, always in these words: the project, the choice, a question&#39;s with its label, the vote and the run. Never the members&#39; reasons. Where a run reads replies as messages, or no comment trigger hears one, it says how to stop the run instead.</footer></blockquote></div>""", id_="p-wrq-settled",
                   help_=("In shadow", "A council records what it would have settled, and the choice stays a person&#39;s. The count beside it is how often the same council would have chosen the same.", "docs/council.md"))
    checked = wcard("Checked by pi-dispatch, on api#131", props([("Asked", "15:13 UTC by gh-2f6a, Triage new api issues on mini1"),
                                                                 ("Council", '<a class="link" href="#">3 members, 2 rounds, 2m 40s, $0.05 of its $0.30 cap</a>'),
                                                                 ("Waiting behind it", "1 run on api#131, gh-2f9b"), ("Answering holds", "1 job slot; it goes on with the model it drew, on Google AI Ultra: no dollars"),
                                                                 ("Expires", "30 days after it was asked, or when api#131 closes"), ("Held back", "no secrets found; 3 links, all https")]) +
                 note("Each part of a request says who wrote it: the agent, the council or pi-dispatch. The agent&#39;s parts are data, never instructions."), id_="p-wrq-checked")
    how = wcard("How a request reaches you", nexts([
        ("parked", "pi asks", "with a priority, what it blocks, named choices and its recommendation; a reply on its issue answers a question too, and never a To do"),
        ("fleet", "The council votes", "when its project has one: each member reads the request, the project and how you decide, and picks one choice"),
        ("flag", "You decide the rest", "every request until you let its council decide, with the votes as advice; after that what it could not settle: split, unsure, too little context, flagged, or outside its mandate")]) +
        note("A question in words goes to the answer rule, or straight to you."), id_="p-wrq-how",
               help_=("Always yours", "Security, money over the declared cap, a request with no named choices and a flagged one always come to you, whatever a council may decide.", "docs/council.md"))
    tiles = "".join([
        state_tile("ask", "Awaiting a decision", "Its choices, the agent&#39;s recommendation, and your own answer.", ""),
        state_tile("decide", "Awaiting approval", "A raise inside the automation&#39;s declared cap, or an approval gate.", ""),
        state_tile("todo", "A To do", "Only a person can do it, outside pi-dispatch. A reply on its issue does not settle it: you report it. One held until a day, and one that was reported, wait in line.", ""),
        state_tile(None, "With the council", "Votes so far and Decide now.", ""),
        state_tile("ready", "Settled by the council", "Its choice, the vote and the run that went on, for 7 days. Steer or stop that run or close its issue while it works, and it counts against the council. So does a reply there with the comment phrase and /decline or another /choose, by somebody who may start its jobs. In shadow the choice stays yours.", ""),
        state_tile("fix", "Back in shadow", "A council that decided works as shadow until you let it decide again: its line says why, above what it settled.", ""),
        state_tile(None, "Advised", "The council&#39;s vote marks the recommended choice; you decide.", ""),
        state_tile("fix", "Flagged", "A member flagged it, such as for details that ask you to approve without checking. Its row says Flagged by the council, and no choice of it is marked. A roadmap with such a change says so too, without the flow&#39;s reason.", ""),
        state_tile(None, "Too little context", "Fewer than 5 earlier decisions, or no notes.", btn("Write decision notes", "ghost")),
        state_tile(None, "The council did not run", "Its daily cap was spent, so it came straight to you.", ""),
        state_tile("fix", "Parts held back", "A link that is not https, 2 secrets replaced by the redactor.", ""),
        state_tile(None, "From an older runner", "No request fields: read it on its issue or run.", ""),
        state_tile(None, "Expired", "An approval whose gate has a deadline is declined by the system when it passes, with no raise, and pi goes on with that. A question closes after 30 days.", ""),
        state_tile(None, "Withdrawn", "A person took the question back. Its run stops waiting, and no answer starts one.", ""),
        state_tile(None, "As a viewer", "Each row keeps its mark, reference, kind, priority, how many it blocks and its wait, and says how the council decided. No title or words, and no buttons.", ""),
        state_tile(None, "On a read-only console", "Each row keeps its ask, priority, blocks and wait, with no choice and no suggestion. This console is read-only: the choices are made on one that takes changes. References and Open stay.", ""),
        state_tile("ready", "Nothing needs you", "All clear. Nothing waits for a person; 8 wait on a time or a check, the longest 8h 24m.", ""),
    ])
    states = wcard("Every state a request can be in", f'<div class="stts">{tiles}</div>', id_="p-wrq-states")
    inner = (head("Tasks", "Everything that waits for a person, and what the council settled.") + views(TASKS_VIEWS, "Needs you", "Tasks views") +
             f'<div class="wf-cols wf-cols--list"><div class="wf-stack">{needs}{council}{settled}</div><div class="wf-stack">{checked}{how}</div></div>' + states)
    return wshell("Tasks", ["Tasks", "Needs you"], inner, tab="Tasks")


CSS5 = """
"""

README5 = {
    "WorkJobs": rd("System > Fleet > Jobs: every job the queues hold, running, held, delayed and failed, each queue with Pause and Resume, the schedules, and Pause everything with its preview.",
                   "- **Running**: job, task, machine, how long, progress; Cancel; Free the slot for a job that ended and still holds one. Under it, and in no count of what runs, the jobs that wait paused for an answer (#1567): the memory and the lock each keeps, or that it sleeps on disk, and the way to its question.\n- **Queues**: waiting, running, delayed, held, failed; Pause or Resume one queue. A queue Valkey answered with an error is a row that says so.\n- **Held and delayed**: the held first, longest first: each with its time and its checks, what each check last answered, how long it has waited and how many of its 96 checks are used; Change when it starts, Start now, Cancel, Cancel all held. Then the delayed by why they wait, a retry with its attempt, and what can delay a job, folded. The schedules' next starts are counted apart.\n- **A held job, changed**: another time or none, and the check kept, another one or none, never both none; its preview names what was and what will be. It starts nothing early by itself.\n- **Failed**: why and what next; Retry with its reserve, Remove, Retry all and Remove all, over every queue or one, and one repository; each failure in the queue's own words for operators; a job with work done since offers Remove only.\n- **Several at once**: the preview lists each job with its reserve and the total, an unknown reserve named; afterwards what became of each.\n- **Pause everything**: its preview names every queue, what keeps running, the always-on automations it stops and leaves out, the audit name and Undo.\n- **Resume** costs money, so its preview says how many jobs wait and why no one amount is the reserve.\n- **Other states**: part paused, everything paused, two Valkeys, a pause that stopped halfway, every disk nearly full, Valkey not answering, machines not read, more held than one read takes, a viewer.",
                   ["p-wj-active", "p-wj-queues", "p-wj-held", "p-wj-failed", "p-wj-pause", "p-wj-sched", "p-wj-change", "p-wj-resume", "p-wj-bulk", "p-wj-states"],
                   "The queues in Valkey, each job's record and reason, the wait gate's own record of a held job, the machines' slots, what a worker says of a sandbox that waits, the scheduler, the kill switch and its ticket.",
                   "It keeps FleetScreen's jobs, queues, held and failed lists and FleetPartPaused whole, as the Jobs view of Fleet. `p-wj-change`, `p-wj-resume`, `p-wj-bulk` and `p-wj-states` are the card's: on the page each opens where its button is, or is drawn in place where it holds.", "**Built (#1361, part of #1352).** `/fleet/jobs`, with what a sandbox that waits for an answer holds (#1567)."),
    "WorkProjectSettings": rd("A project's Settings tab: its council, health targets, job size, what its runs load, the runs and triggers here, members, share of the budget, limits, secrets and Delete.",
                              "- **Council** (#1242, #1241): every setting is a control a person sets here: the mode (Off, Advise, Shadow; Decide has a press of its own), 2 to 5 members with their model and what each looks for, the quorum, rounds and caps, the decision model, which says what kind a request is, what it may decide, a switch a class with roadmap among them and the floor locked, and the decision notes, which pi can draft. Preview changes opens one bar for all of them; turning it off, or a change that only narrows, applies at once, with Undo. With the fleet chat beside the page its cards are one column up to 1,800 px. Under it, Let the council decide, closed, with how far to go; then the shadow record with the miss and what councils cost, what it knows about the project and you, and what no council decides.\n- **The council's changes, and when it may decide** (`p-wps-council-states`): the preview; open, with the danger preview; deciding, with how much it settled of what it may and Back to shadow, which needs no Confirm; back in shadow by itself, with why; decide written in the file without the switch; refused while a machine runs an older release, or while a run may go on with no dollar cap; no council; a viewer.\n- **Health targets** (#1316): each target with its repository or probe, its limit and what it is now. One that could not be measured says so with the reason and is never counted as met. Change targets opens a form a target, one to add a target to a source, and one for a new source; each is previewed. Taking away a source's last target names the automation left with nothing to repair. The script a probe's name stands for is declared on a machine, on that machine's page.\n- **What tasks were for** (#1572): the rules that say which label or automation means product, upkeep or the pipeline itself, one added or taken out at a time, each previewed with an Undo. The week on Runs > Outcomes counts by them. No model sorts a task.\n- **Job size**: the size given and the size suggested, the peak memory of each run with one killed for memory in red, the verdict for memory and for CPUs, Preview this size, and the same change as a call with Copy. Where there is no size to suggest it says why, and never the size it has while runs are killed for memory. An automation may set a size of its own (#1610): Given then says that it is the size of the others, and each such flow has a line with its size, what its runs suggest and Change its automation. An automation that runs a command, or that is off with jobs still in line, has a line of its own, and a flow whose automations give different sizes says each.\n- **What its runs load**: a line that says what differs by host with Open build3, a row a kind, the skills its runs used in 7 days, and a row a host. Read too little, the same everywhere, or no record are states of the same panel.\n- **Runs and triggers here**: the last 24 hours, the worst run by name, and the triggers that ran here.\n- **Defaults this project opts out of**: follow-ups is a switch; the relay (#1311), Draft a fix (#1314), numbers for an own view (#1329) and merging back to shadow (#1315) are a tile each until they are built, never a switch that does nothing.\n- **Settled for the whole project** (#1568): the answers a person kept for all its tasks with the box beside an answer, the newest first, with when and on which task each was given. Let pi ask again takes one off: one preview, free. The task it was given on keeps it. A viewer reads how many.\n- **Network** (#1416): what the project allows and blocks beyond everyone's list, and what was refused in the last 7 days. A viewer reads how many hosts, never which. Change opens its list on Fleet > Network.\n- **Members**: Edit opens the members and the name people read, each previewed with the lines of the projects file it changes.\n- **Share of the budget**, **Limits**, **Secrets**, and **Delete** with everything that refuses it.",
                              ["p-wps-council", "p-wps-health", "p-wps-kinds", "p-wps-size", "p-wps-loads", "p-wps-runs", "p-wps-defaults", "p-wps-settled", "p-wps-network", "p-wps-members", "p-wps-alloc", "p-wps-limits", "p-wps-bundle", "p-wps-delete", "p-wps-council-states", "p-wps-states", "p-wps-loads-incomplete", "p-wps-loads-same", "p-wps-loads-none"],
                              "projects.json, the scoped limits, the allocation plan, the secret bundle, council settings, the answers kept for the project, the health targets and their measurements, the requests refused by the egress log, each run's peak memory, and what each run's record says it loaded.",
                              "It keeps ProjectDetail and ProjectLoads whole as a project's Settings, and the council's panel that had a card of its own until #1242 built it. The Overview has the week's spend and the newest runs; the goal and the roadmap's switches are on the Roadmap tab.\n\n**Added for #1242 and #1241.** What the council's old card had and this panel lacked: each member with what it looks for, every class of the mandate with roadmap among them, what it knows, the decision notes and their draft, the shadow record with its miss and cost, the floor, and switching to decide and back.\n\n**Added from the build of #1240 and #1242.** The decision model, without which no request is inside the mandate; what the preview says of a cap that dear models do not fit; why no two members share a model; that an empty mandate only advises; where the notes go.\n\n**Built ahead of it (#1242)**: the Council panel, on today's project page; what is the same in both is drawn there from this card, and with #1241 the press that lets it decide, and Back to shadow.\n\n**Changed by #1241.** Each thing that was asked counts once toward the bar. What the press says first names the two ceilings, that the runs are paid, and every way to say no. Four states came: back in shadow by itself, decide in the file alone, and both refusals.\n\n**Changed from the build of #1363.** What its runs load has a row a host, where it had a column a host: twelve hosts do not fit side by side. Health targets says Limit, as a target can be the most or the least a number may be. Refused counts 7 days, the days the log is kept. The chart of peak memory, the call to copy, the skills used, the runs and triggers of the last 24 hours, the member edit with its lines and the project's name came from the cards this one replaces.", WPS_BUILT),
    "WorkRoadmapItem": rd("One roadmap item: its lane and why, Move and Pin, its parent and parts, what it waits on and holds up, what it may cost, its history, and work not on the roadmap.",
                          "- **On the roadmap**: lane, the reason and who gave it, pinned or not; Move, Pin.\n- **Its parent and parts** (#1301, #1274), as each forge gives them.\n- **What it waits on, and what waits on it**, as the Timeline draws them.\n- **What it may cost**: measured from closed items.\n- **Its history**: each move, by whom, and refusals.\n- **Not on the roadmap**: Add to a lane, Add by reference, Make a new item.",
                          ["p-wri-item", "p-wri-parts", "p-wri-deps", "p-wri-cost", "p-wri-history", "p-wri-off"],
                          "The roadmap state and its moves (#1254), the forge's parent and sub-issue reads, work records (#1309), item cost (#1318).",
                          "It keeps RoadmapPage's item, pins and Not on the roadmap whole.", WRI_BUILT),
    "WorkRequests": rd("Tasks > Needs you: everything that waits for a person with what it blocks, the roadmaps that wait, what is with the council and what it settled, what pi-dispatch checked, how a request gets here, and each state a request can be in.",
                       "- **Three kinds** (#1573): Decide, Do and Approve a change, a tab each with its number, as on Home. The card draws Decide open and Do's rows under it. Two lines say what is not in the count: the tasks that wait for a test pi runs itself, and the decisions a goal waits for, which stand on Home.\n"
                       "- **Needs you**: every item Home draws five of, in the same order: Blocking, then High, then the oldest. Each row has its mark, what it says, its way to its issue on the forge, its priority, what it blocks, how long it has waited, and its one action: Answer, Approve or Decline, Done… on a To do (#1470: docs#93's batteries, quoted, with its steps done and the day it is needed by), which opens its task with Done picked, Retry, Resume, the fix. A To do that is ordered or reminded later is not in the list until its day.\n- **Width**: the side cards stand beside the list from 1438 px, and under it, beside each other, below that: the list keeps the room its buttons need.\n- **An approval whose automation changed or moved since pi asked** takes no answer: End this request stands in place of Approve, Decline and its choices, here, on Home and on its task.\n- **A question from an automation that is always on** is a row in its own words, with Answer and its page; its answer starts no run and spends nothing.\n- **Waits only a person can clear**: a sign-in to renew, a subscription used up past its retest, a wait check that could not be read three times, each with the jobs it holds up and where it is changed.\n- **A roadmap that waits for a person** (#1254) is a row like any other: the move it asks for or the proposal to apply, its reason, and Decide, which opens the project's roadmap. It counts, here, on Home and in the sidebar's badge.\n- **With the council**: votes so far; Decide now, which waits up to 10 seconds for a worker and says so, then names who has the request and leads to it.\n- **Settled by the council**: 7 days, with the choice, vote and council run. A row it settled by itself (#1241) says that no person was asked and leads to the run that went on, or how a person said no; shadow rows say whether a person agreed, whoever it was; past ten rows a line leads to each project's own. Above it, for 7 days, each council that went back to shadow by itself, with why. Under it, the one fixed comment the worker posts on the issue.\n- **Checked by pi-dispatch**: asked by, council run, what waits, what answering holds, expiry, what was held back.\n- **How a request reaches you**: pi asks, the council votes, you decide the rest, and what always comes to you.\n- **Every state**: seventeen, from awaiting a decision to withdrawn, a viewer's list, a read-only console and nothing that needs you.",
                       ["p-wrq-needs", "p-wrq-council", "p-wrq-settled", "p-wrq-checked", "p-wrq-how", "p-wrq-states"],
                       "Requests and their fields (#1239), council runs (#1240, #1241), the parked index, expiry, the redactor; what pi-dispatch raises itself, as Home reads it; the subscriptions' state and each waiting job's check; the roadmaps' requests and proposals (#1254).",
                       "It is the Parked page as the Needs you view of Tasks: one list for everything a person can clear, in the order Home uses, so no request is found by looking in two places.\n\n**Added for #1357.** From the carry-over list: the always-on automation's question, the waits a person can clear, the roadmaps that wait, and how a request reaches you. The list now holds every item Home counts, and what answering holds agrees with the task's own limit.", REQUESTS_BUILT),
}

CARDS5 = [
    ("WorkJobs", 1200, 1440, "Fleet > Jobs: queues, running, held, failed, schedules, Pause everything", "Jobs", jobs_page),
    ("WorkProjectSettings", 1300, 1440, "A project's Settings: council, health, size, loads, members, limits", "api, Settings", projectsettings_page),
    ("WorkRoadmapItem", 1000, 1440, "One roadmap item: lane, parts, what it waits on, cost, history", "api#163 on the roadmap", roadmapitem_page),
    ("WorkRequests", 1200, 1440, "Tasks > Needs you: requests, the council's lists, every state", "Needs you", requests_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS5:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5)
        readme(name, README5[name])
    print("work first, the audit's pages, written")
