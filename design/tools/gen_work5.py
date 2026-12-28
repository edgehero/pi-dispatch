"""Work first (#1352): pages the old layout or the built console has that no Work card drew whole. Found by the gap audit
on 9 Dec. The owner, 9 Dec: no feature is removed.

Cards:
- WorkJobs: Fleet > Jobs: the queues, active, held and failed jobs, schedules, and Pause everything with its preview
  (FleetScreen, FleetPartPaused, the built /fleet page).
- WorkAutomationHistory moved to gen_work12.py on 15 Dec, with an automation's other pages.
- A project's Settings are WorkProjectSettingsCalm's and WorkProjectCouncilCalm's since #1709 (gen_work26.py). Its size chart, and the two
  reports that stand on the project's Runs, are drawn here: size_chart, project_runs_parts.
- WorkRoadmapItem: one roadmap item: its lane and reason, Move and Pin, its parent and parts, what it waits on, what it
  costs, its history, and work that is not on the roadmap (RoadmapPage, #1301, #1274).
- WorkRequests: Tasks > Needs you: every request with what it blocks, the council's lists, what pi-dispatch checked,
  and each state a request can be in (the Parked page's own cards until #1357 built it)."""
from gen_work4 import *

# WorkRequests, built by #1357: what the console does not draw yet, and where it says a thing another way than the card.
REQUESTS_BUILT = ("**Built (#1357)**, at `/parked`, the address the Parked inbox had. With the council and what it settled in shadow came with #1240, and what it settles by itself with #1241. "
                  "Where the console differs: every wait is a "
                  "row, so there is no fold for two more; a request's own words are quoted; a question takes its answer on its task, which its reference and Answer open, and "
                  "an always-on automation's on its page; 20 rows show at a time, with More urgent and Less urgent; a press's preview opens above the rows with the row that asked ringed; "
                  "Write decision notes is on the council's own page and in its project's Settings, since a state here is no one project's.")
WRI_BUILT = "**Built (#1363).** One item's page at `/projects/<id>/roadmap/<item>`, the item's reference one segment of the address, in these panels and this order; each item on the Roadmap tab's lanes and in its timeline's table links to it. As built it draws otherwise: Move is the tab's Move menu, folded under Pin here, and a move, a pin or an add is previewed and confirmed in the slot with its Undo, where the board's moves apply at once; On the roadmap says who put the item in its lane from the roadmap's log, what holds it and when it starts, and a request on it that waits with what the project's council made of it; its parent and parts and its links name where each item stands and the project that holds it, with what each forge gives; What it may cost adds what was spent on the item so far; its history is the log's newest 50 rows, a pin being in the audit file alone; and Not on the roadmap says when each item last changed under it (the read keeps no day it was opened), Add to a lane opening that item's own page, with Add by reference and Make a new item folded under it and what was asked of the host that keeps the roadmap."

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


# ---------------------------------------------------------------- a project's Settings and its Runs (WorkProjectSettingsCalm)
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


def project_runs_parts():
    """What its runs load, and its runs and triggers of a day: reports, which left Settings for the project's tab Runs (#1709)."""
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
    return loads + runs + (
        loads_card("p-wps-loads-incomplete", "24 runs in the last 7 days", "attention", "fix", "<b>Read from 9 of its 24 runs in the last 7 days, so runs may differ in ways this does not show.</b>", ["15 runs were not read: an older release wrote 15.", "The records of build3 were cut to fit, so they keep no whole list to compare."], [("pi", "pi 1.11.0 in pi-job:5.8.1", "the 9 recorded"), ("Extensions", "pi-lint, git-guard", ""), ("Missing", "nothing in the 9 recorded", "a run with no record cannot say")])
        + loads_card("p-wps-loads-same", "8 runs in the last 7 days", "ok", "ready", "<b>Runs load the same on each host: build3 and mini2.</b>", [], [("pi", "pi 1.11.0 in pi-job:5.8.1", "every recorded run"), ("Extensions", "pi-lint", "")], foot="Compared by pi, image tag, packages and overlay.")
        + loads_card("p-wps-loads-none", "2 runs in the last 7 days", "", "", "No recorded run says what it loaded.", [], []))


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
    ("WorkRoadmapItem", 1000, 1440, "One roadmap item: lane, parts, what it waits on, cost, history", "api#163 on the roadmap", roadmapitem_page),
    ("WorkRequests", 1200, 1440, "Tasks > Needs you: requests, the council's lists, every state", "Needs you", requests_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS5:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5)
        readme(name, README5.get(name))
    print("work first, the audit's pages, written")
