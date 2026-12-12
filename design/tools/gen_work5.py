"""Work first (#1352): pages the old layout or the built console has that no Work card drew whole. Found by the gap audit
on 9 Dec. The owner, 9 Dec: no feature is removed.

Cards:
- WorkJobs: Fleet > Jobs: the queues, active, held and failed jobs, schedules, and Pause everything with its preview
  (FleetScreen, FleetPartPaused, the built /fleet page).
- WorkAutomationHistory: an automation's History: Fire now, its runs, jobs in line, other kinds' schedules, merging
  switches, what its jobs get on each host, and Delete (TriggerDetail, TriggerMergeGrant, TriggerEnvironment).
- WorkEventCheck: Automations > Check an event: which rule would run, what it would meet, and rules that never take
  effect (TriggersScreen, #1325).
- WorkProjectSettings: a project's Settings: members, job size, allocation, limits, secrets, health targets, council
  settings, what its runs load, and Delete (ProjectDetail, ProjectCouncil, ProjectLoads, #1242, #1316).
- WorkRoadmapItem: one roadmap item: its lane and reason, Move and Pin, its parent and parts, what it waits on, what it
  costs, its history, and work that is not on the roadmap (RoadmapPage, #1301, #1274).
- WorkRequests: Tasks > Needs you: every request with what it blocks, the council's lists, what pi-dispatch checked,
  and each state a request can be in (ParkedRequests, RequestStates, RequestAnatomy)."""
from gen_work4 import *

P5 = "**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed."

TASKS_VIEWS = ["Board", "Needs you"]
FLEET_VIEWS = ["Machines", "Jobs", "Locks", "Network", "Venues"]
AUTO_VIEWS = ["All", "Map", "Check an event"]
AUTO_TABS = ["Overview", "Tasks", "Edit", "Merging", "History"]


def acts(*b):
    return f'<div class="tk__acts">{"".join(b)}</div>'


def note(t):
    return f'<p class="wf-sys__l">{t}</p>'


# ---------------------------------------------------------------- WorkJobs
def jobs_page():
    queues = wcard("Queues", wt([("Queue", False), ("State", False), ("Waiting", True), ("Running", True), ("Delayed", True), ("Held", True), ("Failed", True), ("", False)], [
        [code("pi-jobs") + " <small class='muted'>shared by 3 hosts</small>", badge("ok", "Running"), "0", "0", "3", "1", "1", btn("Pause", "", "pause")],
        [code("pi-jobs@build3"), badge("ok", "Running"), "1", "2", "0", "0", "0", btn("Pause", "", "pause")],
        [code("pi-jobs@mini1"), badge("ok", "Running"), "0", "2", "0", "0", "0", btn("Pause", "", "pause")],
        [code("pi-jobs@mini2"), badge("held", "Paused"), "1", "1", "0", "0", "0", btn("Resume", "", "play")]]) +
        note("Pause stops new starts on one queue; running jobs finish. Valkey redis://127.0.0.1:6399/0, the same the hosts use."),
        id_="p-wj-queues", sub="1 of 4 paused")
    active = wcard("Running", wt([("Job", False), ("Task", False), ("Machine", False), ("For", True), ("Progress", False), ("", False)], [
        [code("gh-8d14"), '<a class="link" href="#">web#520</a> Date format for exports', "mini1", "22m", "step 3 of 5, tests running", btn("Cancel", "ghost", "cancel")],
        [code("gh-91c3"), '<a class="link" href="#">api#147</a> Cursor pagination', "build3", "22m", "turn 12 of 30", btn("Cancel", "ghost", "cancel")],
        [code("gh-3c90"), '<a class="link" href="#">billing#261</a> Usage metering', "build3", "1h 4m", "this worker reports no progress", btn("Cancel", "ghost", "cancel")],
        [code("gh-4a7e"), '<a class="link" href="#">billing#259</a> Refund export', "build3", "5h", "cancelled 10:59, still holds a slot", btn("Free the slot", "", "rerun")]]) +
        note("A cancelled job that still holds a slot: build3 runs 2 jobs where it could run 3 until the slot is freed."),
        id_="p-wj-active", sub="4, and 1 slot held")
    held = wcard("Held and delayed", wt([("Job", False), ("Task", False), ("Starts when", False), ("", False)], [
        [code("gh-77c1"), '<a class="link" href="#">web#533</a> New checkout tests', "after 07:00 UTC, in 15h · checks on web#415 passed: not yet", btn("Cancel", "ghost", "cancel")],
        [code("cron"), "Tidy the site folder", "dated: 03:00 UTC, in 11h", btn("Start now", "", "play")],
        [code("gh-5e02"), '<a class="link" href="#">api#163</a> Retry exports on HTTP 429', "a retry, after 14:40 UTC", btn("Cancel", "ghost", "cancel")],
        [code("gh-b7c2"), '<a class="link" href="#">api#170</a> Deploy to staging', "the lock staging-stack, held by gh-9a41; first in line", btn("Cancel", "ghost", "cancel")]]) +
        acts(btn("Cancel all held", "ghost", "cancel")), id_="p-wj-held", sub="3")
    failed = wcard("Failed", wt([("Job", False), ("Queue", False), ("Attempts", False), ("Why, and what next", False), ("", False)], [
        [code("gh-5d10"), code("pi-jobs"), "3 of 3", "The job image is missing on build3, so the container never started. Pull the image, then retry.", btn("Retry", "", "rerun") + btn("Remove", "ghost")],
        [code("gh-2b07"), code("pi-jobs@mini1"), "1 of 1", "Work was done on web#511 since it failed, so a retry could undo it.", btn("Remove", "ghost")]]) +
        acts(btn("Retry all 1", "", "rerun"), btn("Remove all 2", "ghost")) +
        note("Retry reserves the job&#39;s cap again ($2.00 here) and says so in its preview. Kept by the queue until retried or removed."),
        id_="p-wj-failed", sub="2")
    sched = wcard("Schedules", nexts([("clock", "Tidy the site folder, ops", "0 3 * * * · next 03:00 UTC, in 11h · stalls 0 of 2"),
                                      ("clock", "Weekly budget split, ops", "0 6 * * 1 · next Mon 06:00 UTC · stalls 0 of 2"),
                                      ("attention", "api roadmap, api", "0 6 * * * · next 06:00 UTC · overdue 4m on 8 Dec, stalls 1 of 3")]), id_="p-wj-sched")
    pause = wcard("Pause everything: its preview", nexts([
        ("pause", "Pauses 4 queues", "pi-jobs, pi-jobs@build3, pi-jobs@mini1, pi-jobs@mini2"),
        ("running", "4 running jobs keep running", "3 delayed and 1 held job wait until you resume"),
        ("cancel", "Always-on automations stop", "triage stops; its forge token is withdrawn first"),
        ("info", "Left as it is", "labeler, already stopped by its crash loop"),
        ("audit", "Audited as fleet-pause", "Undo: Resume everything. The preview holds for 5 minutes.")]) +
        acts(btn("Pause everything", "danger", "pause"), btn("Cancel", "ghost")), id_="p-wj-pause")
    tiles = "".join([
        state_tile("fix", "Part paused", "mini2&#39;s own queue is paused: it takes no job queued for it, and still takes shared jobs from pi-jobs. The top line says so.", btn("Resume mini2", "", "play")),
        state_tile("fix", "Everything paused", "By ops at 14:20. Nothing new starts anywhere; running jobs finish.", btn("Resume everything", "primary", "play")),
        state_tile("fix", "Two Valkeys", "The console reads :6399 and the deployment&#39;s .env names :6400. A pause reaches both; Resume everything is refused here.", btn("Resume the deployment&#39;s Valkey", "", "play")),
        state_tile(None, "Not known", "Valkey does not answer: counts show as last seen at 14:02. Pause everything is still offered.", ""),
    ])
    states = wcard("This page in its other states", f'<div class="stts">{tiles}</div>', id_="p-wj-states")
    inner = (head("Fleet", "Every job the queues hold: running, waiting, held, failed, and what runs on a schedule.", end=btn("Pause everything", "danger", "pause", sm=False)) +
             views(FLEET_VIEWS, "Jobs", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{active}{queues}{held}{failed}</div><div class="wf-stack">{pause}{sched}</div></div>' + states)
    return wshell("Fleet", ["System", "Fleet", "Jobs"], inner)


# ---------------------------------------------------------------- WorkAutomationHistory
def autohistory_page():
    fire = wcard("Start it on an issue", say("A label automation starts when its label is added. Add pi:frontend on the issue, or make a New task with this automation.") +
                 acts(btn("New task", "", "plus")) + note("Fire now is for schedules: see the schedule below."), id_="p-wah-fire")
    day = stats([("Last 24 hours", "9", "tasks started"), ("Completed", "7", ""), ("Refused", "1", "the proxy on build3", "attention"), ("Spent", "$2.47", "2 spent nothing")], id_="p-wah-day")
    runs = wcard("Its last runs", wt([("", False), ("Run", False), ("Task", False), ("Outcome", False), ("Ended", False), ("Cost", True)], [
        [mark("fix"), code("gh-e9a0"), '<a class="link" href="#">web#535</a>', "refused: the egress proxy is not running on build3", "15:30", "none"],
        [mark("ready"), code("gh-9575"), '<a class="link" href="#">web#490</a>', "pull request #498, checks passed", "15:12", "$0.24"],
        [mark(None), code("gh-ebd7"), '<a class="link" href="#">web#489</a>', "merged", "14:48", "$0.36"],
        [mark(None), code("gh-7cdf"), '<a class="link" href="#">web#488</a>', "merged", "12:39", "$0.40"],
        [mark(None), code("gh-4a7e"), '<a class="link" href="#">web#480</a>', "cancelled before it spent anything", "10:59", "none"]]),
        id_="p-wah-runs", end='<a class="link" href="#">All 9 in Runs</a>')
    line_ = wcard("In line", nexts([("hourglass", "web#541", "waits for a free machine with the label node"), ("clock", "web#533", "after 07:00 UTC, once web#415&#39;s checks pass")]), id_="p-wah-line")
    merge = wcard("Merging", nexts([("done", "low merges", "10 of the last 10 agreed"), ("clock", "normal in shadow", "1 more decision to the bar"),
                                    ("shield", "person is always yours", "with the deployment&#39;s floor")]), id_="p-wah-merge", end='<a class="link" href="#">Merging tab</a>')
    gets = wcard("What its jobs get, on each machine", wt([("", False), ("build3", False), ("mini1", False), ("mini2", False)], [
        ["Image", code("pi-job 5.6.1"), code("pi-job 5.6.1"), code("pi-job 5.6.0")],
        ["Extensions", "pi-lint 1.4.2", "pi-lint 1.4.2", "pi-lint 1.4.2"],
        ["MCP servers", code("sentry"), code("sentry"), "sentry: refused, not installed"],
        ["Models", "claude-sonnet-5-5, fallback gpt-5.2", "the same", "the same"],
        ["Tools removed", "none", "none", "none"]]) +
        say("<b>Before you change it:</b> a change that drops sentry would make mini2 refuse 1 queued job, gh-b812.", "attention", "fix") +
        note("Read from each machine&#39;s last doctor run, 2h ago at most."), id_="p-wah-gets")
    other = wcard("Other kinds read like this", nexts([
        ("clock", "A schedule: Tidy the site folder", "next 03:00 UTC, then 03:00 tomorrow and the day after · on time · Fire now, with Run after, reserves its cap"),
        ("attention", "A schedule that slipped", "overdue 4m: due 03:00 UTC, not started · stalls 1 of 3"),
        ("done", "A one-shot, spent", "fired by gh-40a1 on 2 Dec; it matches nothing now")]) + acts(btn("Fire Tidy the site folder now", "", "play"), btn("Arm again", "", "rerun")), id_="p-wah-other")
    delete = wcard("Delete this automation", say("Tasks already started finish. 2 in line are cancelled and listed in the preview. Audited. There is no Undo: the preview holds its lines to copy back.") +
                   acts(btn("Delete", "danger", "")), id_="p-wah-delete")
    inner = (head("Fix frontend issues", f'When an issue in <b>web</b> gets the label <code class="wf-mono">pi:frontend</code>, pi fixes it and opens a pull request.',
                  end=f'<span class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="On"></span>{btn("Edit", "", "edit")}') +
             views(AUTO_TABS, "History", "Automation views") + day +
             f'<div class="wf-cols"><div class="wf-stack">{runs}{gets}{merge}</div><div class="wf-stack">{fire}{line_}{other}{delete}</div></div>')
    return wshell("Automations", ["Automations", "Fix frontend issues", "History"], inner)


# ---------------------------------------------------------------- WorkEventCheck
def eventcheck_page():
    form = wcard("An event", props([("Forge", '<span class="wf-box wf-box--sm">GitHub</span>'), ("Repository", '<span class="wf-box wf-box--sm">acme/web</span>'),
                                    ("What happens", '<span class="wf-box wf-box--sm">a comment on an issue</span>'), ("Its text", '<span class="wf-box wf-box--sm">@pi triage</span>'),
                                    ("From", '<span class="wf-box wf-box--sm">a collaborator with write access</span>')]) +
                 acts(btn("Check", "primary", "eye")) + note("Nothing is sent, queued or spent. Identity and permissions are assumed."), id_="p-wec-form")
    result = wcard("Which automation would run", say("<b>Answer with @pi</b> would match, and run the skill <b>triage</b>.", "ok") +
                   note("The comment holds @pi, so Answer with @pi matches. Its next word, triage, names Triage new api issues&#39; skill, so the task runs triage. The rest comes from Answer with @pi: it keeps a session, and its instructions go above the issue text."),
                   id_="p-wec-result")
    others = wcard("The others, and why not", wt([("Automation", False), ("Why not", False)], [
        ["Fix frontend issues", "starts on a label, and this is a comment"], ["Triage new api issues", "acme/api only; only its skill is borrowed"],
        ["Tidy the site folder", "a schedule, not an event"], ["Close the release issue", "a one-shot, already spent"], ["Review merge requests", "GitLab only"]]), id_="p-wec-others")
    meet = wcard("What it would meet now", wt([("", False), ("Limit or gate", False), ("Now", False)], [
        [mark(None), "Today, every task", "$15.04 of $25.00"], [mark(None), "This week, web", "$12.40 of $30.00"],
        [mark("fix"), "Quiet hours, acme/web", "20:00 to 04:00 UTC on weekdays: it would wait until 04:00"],
        [mark(None), "Same task and skill in 10 minutes", "none"], [mark(None), "Its machines", "mini1, mini2: 1 slot free"], [mark(None), "Egress", "api.github.com, npm"]]) +
        note("The first row that would hold it is marked. A real delivery still checks its signature, bot loops and write access."), id_="p-wec-meet")
    never = wcard("Never takes effect", nexts([
        ("attention", "Label pi:fix on acme/web", "Fix frontend issues always takes it first: it is earlier and matches the same label"),
        ("attention", "Docs nightly", "its job cap, $4.00, is above its daily window, $3.00"),
        ("attention", "Weekend sweep", "its pause window covers every hour it could start")]), id_="p-wec-never")
    inner = (head("Automations", "Describe an event and see which automation would start a task, and why the others would not.") + views(AUTO_VIEWS, "Check an event", "Automation views") +
             f'<div class="wf-cols"><div class="wf-stack">{form}{result}{meet}</div><div class="wf-stack">{others}{never}</div></div>')
    return wshell("Automations", ["Automations", "Check an event"], inner)


# ---------------------------------------------------------------- WorkProjectSettings
def projectsettings_page():
    members = wcard("Members", wt([("Repository or folder", False), ("This week", True), ("Last run", False)], [
        ["github:acme/api", "18", "15:30"], ["github:acme/api-docs", "6", "13:49"]]) +
        note("A run records the project it started with. Members are locked while the secret bundle names api: change the bundle first."),
        id_="p-wps-members", end=btn("Edit", "", "edit"))
    size = wcard("Job size", props([("Given", "8 GiB and 4 CPUs a job"), ("Used", "p95 peak 2.1 GiB over 23 runs; none reached the limit; the median run used 0.9 cores"),
                                    ("Suggested", "4 GiB and 2 CPUs")]) + acts(btn("Preview this size", "", "eye")), id_="p-wps-size")
    alloc = wcard("Share of the budget", props([("Weight", "3 of 7 (web 2, billing 1, docs 1)"), ("Floor", "$10.00 a week"), ("Share", "$28.75 of the $120.00 weekly envelope"),
                                               ("Plan", "by the budget split, applied Mon 06:04 UTC")]), id_="p-wps-alloc", end='<a class="link" href="#">Budget split</a>')
    limits = wcard("Limits", props([("Jobs a day", "no cap"), ("At once", "3"), ("Dollars a day", "$6.00")]) + acts(btn("Change", "", "edit")), id_="p-wps-limits")
    bundle = wcard("Secrets", props([("Bundle", "from 1Password: " + code("api-test")), ("Its newest run received", code("API_TEST_KEY") + " " + code("DB_URL")),
                                     ("Opted out", "Triage new api issues"), ("Fork reviews", "no")]), id_="p-wps-bundle", end='<a class="link" href="#">Secrets</a>')
    health = wcard("Health targets", wt([("Target", False), ("At most", False), ("Now", False)], [
        ["CI on main red", "4h", "6h: filed as api#171"], ["Open security issues", "0", "0"], ["Oldest open bug", "14 days", "9 days"]]) +
        note("Measured without a model every 30 minutes. A target that is off becomes one issue, closed when it is met.") + acts(btn("Change targets", "", "edit")), id_="p-wps-health")
    council = wcard("Council", props([("Mode", "shadow: it records what it would settle; you decide"),
                                      ("Members", "risk, maintainer, cost: three models, each with what it looks for"),
                                      ("Quorum", "all members choose the same"), ("Rounds", "2: in the second, each sees the others&#39; first votes"),
                                      ("Caps", "$0.30 a council, $3.00 a day, 5 minutes; past any, to you"),
                                      ("Used by", "every api automation; Docs nightly turns it off")]) +
        f"""<h4 class="wf-h4">What it may decide</h4>
  <ul class="setl"><li class="setr"><span><b>Conventions and how-to</b><small>how this repository does things</small></span><span class="wf-sw wf-sw--on" role="switch" aria-checked="true"></span></li>
    <li class="setr"><span><b>Scope</b><small>how much of an issue to do in one run</small></span><span class="wf-sw wf-sw--on" role="switch" aria-checked="true"></span></li>
    <li class="setr"><span><b>Product</b><small>what customers get or pay for</small></span><span class="wf-sw" role="switch" aria-checked="false"></span></li>
    <li class="setr"><span><b>Security, and money over a cap</b><small>never: the deployment&#39;s floor</small></span><span class="muted">locked</span></li></ul>
  {note("Narrowing applies at once. Widening, and Let the council decide, need your Confirm. Shadow: 9 of 10 agreed, bar 10.")}""" +
        acts(btn("Preview changes", "", "eye"), btn("Let the council decide", "", "")), id_="p-wps-council")
    loads = wcard("What its runs load", wt([("", False), ("build3", False), ("mini1", False)], [
        ["AGENTS.md and docs/", "at each run&#39;s base", "the same"], ["Skills", "frontend-fix, triage", "the same"], ["Extensions", "pi-lint 1.4.2", "pi-lint 1.4.1: differs"]]), id_="p-wps-loads")
    opts = [("The model relay (#1311)", "a job holds a job token, never the key; counts first on each host", True),
            ("Follow-ups (#1309)", "pi fixes its own failed checks and conflicts, up to 3 tries", True),
            ("Draft a fix (#1314)", "a run drafts a sentence for an automation&#39;s instructions; a person adds it", True),
            ("Custom views get a snapshot (#1329)", "a view an agent drew receives api&#39;s numbers in its sealed frame", True),
            ("An agent may switch merging back to shadow (#1315)", "it only narrows; a person turns shadow off", False)]
    rows_ = "".join(f'<li class="setr"><span><b>{a}</b><small>{b}</small></span><span class="wf-sw{" wf-sw--on" if on else ""}" role="switch" aria-checked="{"true" if on else "false"}"></span></li>' for a, b, on in opts)
    defaults = wcard("Defaults this project opts out of", f'<ul class="setl">{rows_}</ul>' +
                     note("On for every project unless it opts out here, as the owner decided on 9 Dec. Turning one off applies at once; turning it back on needs Confirm. api opted out of the last one on 3 Dec. Kept in projects.json, so losing Valkey never turns one back on."),
                     id_="p-wps-defaults")
    network = wcard("Network", props([("Allows", "nothing beyond everyone&#39;s list"), ("Blocks", "nothing"), ("Refused today", "4 requests, from 2 hosts")]) +
                    acts(btn("Change on Fleet &gt; Network", "ghost", "chev-r")) + note("api&#39;s lists apply to all its automations and tasks; a block here wins over every allow (#1416)."), id_="p-wps-network")
    delete = wcard("Delete api", say("Refused while the scoped limit, the secret bundle api-test or an envelope floor names it. Remove those first.", "attention", "fix") +
                   acts(btn("Delete", "danger", "")), id_="p-wps-delete")
    inner = (head("api", f'{ptag("api")} acme/api, acme/api-docs · its settings') + views(PROJECT_VIEWS, "Settings", "Project views") +
             f'<div class="wf-cols"><div class="wf-stack">{council}{health}{size}{loads}</div><div class="wf-stack">{defaults}{network}{members}{alloc}{limits}{bundle}{delete}</div></div>')
    return wshell("Projects", ["Projects", "api", "Settings"], inner)


# ---------------------------------------------------------------- WorkRoadmapItem
def roadmapitem_page():
    item = wcard("On the roadmap", props([("Lane", "Next, first of 5"), ("Why there", "run gh-5d02 failed on a 429, and the launch needs exports: the roadmap automation, 06:12"),
                                         ("Pinned", "no"), ("Starts", "when a Now slot frees; drive in shadow would start it with Fix api issues")]) +
                 acts(btn("Move", "", "more"), btn("Pin here", "", "flag")) + note("A move by a person is kept: the roadmap automation may not move a pinned item."), id_="p-wri-item")
    parts = wcard("Its parent and parts", nexts([
        ("flag", "Parent: api#150 Exports for the launch", "4 of 7 parts done"),
        ("done", "api#161 Back off in the exporter", "merged 3 Dec"),
        ("running", "api#163 Retry exports on HTTP 429", "this item"),
        ("hourglass", "sdk-js#41 Handle 429 in the JS client", "Next, open 12 days")]) +
        note("Read from the forge: GitHub sub-issues, GitLab tasks and their parent (#1301). What each forge gives is measured in its lab (#1274); a part the forge does not give says not read."),
        id_="p-wri-parts")
    deps = wcard("What it waits on, and what waits on it", nexts([
        ("chain", "Needs api#158", "Rotate the staging key: pull request #162, in review"),
        ("chain", "Holds up billing#270", "Usage export for invoices, on the launch path")]) +
        note("From the forge solid, from the roadmap dashed, as on the Timeline."), id_="p-wri-deps", end='<a class="link" href="#">Timeline</a>')
    cost = wcard("What it may cost", stats([("Similar items", "$0.60 to $1.50", "11 closed in 90 days"), ("Days", "2", "median, 6 at p80")]) +
                 note("Measured from closed items, never a model&#39;s guess."), id_="p-wri-cost")
    hist = wcard("Its history", nexts([("info", "Later to Next", "06:12 today, the roadmap automation: run gh-5d02 failed on a 429"),
                                       ("info", "Added to Later", "28 Nov, by ops"), ("failed", "Into Now, refused", "1 Dec: Now was full (2 of 2)")]), id_="p-wri-history")
    off = wcard("Not on the roadmap", wt([("Task", False), ("Open", False), ("", False)], [
        ['<a class="link" href="#">api#172</a> Log export sizes', "2 days", btn("Add to a lane", "", "plus")],
        ['<a class="link" href="#">api#169</a> Typo in the 404 page', "5 days", btn("Add to a lane", "", "plus")]]) +
        acts(btn("Add by reference", "", "plus"), btn("Make a new item", "", "edit")) + note("Make a new item opens an issue on the forge, after a preview."), id_="p-wri-off")
    inner = (head("api#163 Retry exports on HTTP 429", f'{ptag("api")} on api&#39;s roadmap', end=btn("Open the task", "", "chev-r")) + views(PROJECT_VIEWS, "Roadmap", "Project views") +
             f'<div class="wf-cols"><div class="wf-stack">{item}{parts}{deps}</div><div class="wf-stack">{cost}{hist}{off}</div></div>')
    return wshell("Projects", ["Projects", "api", "Roadmap", "api#163"], inner)


# ---------------------------------------------------------------- WorkRequests
def requests_page():
    needs = wcard("Needs you, most urgent first", wt([("", False), ("Request", False), ("Priority", False), ("Blocks", False), ("Waiting", False), ("", False)], [
        [mark("ask"), '<a class="link" href="#">api#131</a> Export limit: per API key or per account?', "blocking", "api#140, billing#270", "26m", btn("Answer", "primary")],
        [mark("decide"), '<a class="link" href="#">web#415</a> Raise the limit from $5.00 to $8.00', "high", "web#433", "12m", btn("Approve $8.00", "") + btn("Decline", "ghost")],
        [mark("ask"), '<a class="link" href="#">docs#88</a> Which site hosts the changelog?', "normal", "nothing", "19m", btn("Answer", "")],
        [mark("fix"), '<a class="link" href="#">billing#260</a> Refused: build3&#39;s network proxy is down', "normal", "nothing", "9m", btn("Start the proxy", "", "play")]]) +
        note("Each opens the whole request on its task: what it blocks, the choices, what the agent recommends and found, and the council&#39;s votes."), id_="p-wrq-needs")
    council = wcard("With the council", wt([("Request", False), ("Votes so far", False), ("", False)], [
        ['<a class="link" href="#">web#520</a> Which date format do exports use?', "2 of 3, 40s of 5m", btn("Decide now", "", "steer")]]) +
        note("Decide now stops its job; the votes so far stay as advice."), id_="p-wrq-council")
    settled = wcard("Settled by the council, 7 days", wt([("Request", False), ("Choice", False), ("Council run", False), ("You", False)], [
        ['<a class="link" href="#">billing#261</a> Raise the cap to $4.00', "approve, 3 of 3", code("gh-c51e"), "settled, run resumed 14:58"],
        ['<a class="link" href="#">web#430</a> Raise the cap to $2.00', "would approve, 3 of 3, in shadow", code("gh-c40a"), "you agreed: web 6 of 10"]]) +
        note("A settled request posts one fixed comment on its issue naming the council and its choice."), id_="p-wrq-settled")
    checked = wcard("Checked by pi-dispatch, on api#131", props([("Asked", "15:13 UTC by gh-2f6a, Triage new api issues on mini1"),
                                                                 ("Council", "gh-c41e: 3 members, 2 rounds, 2m 40s, $0.05 of its $0.30 cap"),
                                                                 ("Waiting behind it", "1 run on api#131, gh-2f9b"), ("Answering reserves", "up to $2.00, the job cap"),
                                                                 ("Expires", "30 days after it was asked, or when api#131 closes"), ("Held back", "no secrets found; 3 links, all https")]) +
                 note("Each part of a request says who wrote it: the agent, the council or pi-dispatch. The agent&#39;s parts are data, never instructions."), id_="p-wrq-checked")
    tiles = "".join([
        state_tile("ask", "Awaiting a decision", "Its choices, the agent&#39;s recommendation, and your own answer.", ""),
        state_tile("decide", "Awaiting approval", "A raise inside the automation&#39;s declared cap, or an approval gate.", ""),
        state_tile(None, "With the council", "Votes so far and Decide now.", ""),
        state_tile("ready", "Settled by the council", "Its choice, the vote and the run it resumed.", ""),
        state_tile(None, "Advised", "The council&#39;s vote marks the recommended choice; you decide.", ""),
        state_tile("fix", "Flagged", "A member flagged it: its details ask you to approve without checking. The council did not vote.", ""),
        state_tile(None, "Too little context", "Fewer than 5 earlier decisions and no notes.", btn("Write decision notes", "ghost")),
        state_tile(None, "The council did not run", "Its daily cap was spent, so it came straight to you.", ""),
        state_tile("fix", "Parts held back", "A link that is not https, 2 secrets replaced by the redactor.", ""),
        state_tile(None, "From an older runner", "No request fields: read it on its issue or run.", ""),
        state_tile(None, "Expired", "Declined by the system after 7 days. Nothing was raised.", ""),
        state_tile(None, "Withdrawn", "Its run stops waiting. The only way to stop an answered question&#39;s re-queued run.", ""),
    ])
    states = wcard("Every state a request can be in", f'<div class="stts">{tiles}</div>' + note("A viewer sees counts and states, not titles or text, and has no actions. On a read-only console the choices have no form."),
                   id_="p-wrq-states")
    inner = (head("Tasks", "Everything that waits for a person, and what the council settled.") + views(TASKS_VIEWS, "Needs you", "Tasks views") +
             f'<div class="wf-cols"><div class="wf-stack">{needs}{council}{settled}</div><div class="wf-stack">{checked}</div></div>' + states)
    return wshell("Tasks", ["Tasks", "Needs you"], inner, tab="Tasks")


CSS5 = """
.wf-box--sm { display: inline-block; min-width: 140px; padding: 2px 8px; }
"""

README5 = {
    "WorkJobs": rd("System > Fleet > Jobs: every job the queues hold, running, held, delayed and failed, each queue with Pause and Resume, the schedules, and Pause everything with its preview.",
                   "- **Running**: job, task, machine, how long, progress; Cancel; Free the slot for a cancelled job that still holds one.\n- **Held and delayed**: what each waits for; Cancel, Start now for a dated job, Cancel all held.\n- **Failed**: why and what next; Retry with its reserve, Remove, Retry all and Remove all; a job with work done since offers Remove only.\n- **Queues**: waiting, running, delayed, held, failed; Pause or Resume one queue.\n- **Pause everything**: its preview names every queue, what keeps running, the always-on automations it stops and leaves out, the audit name and Undo.\n- **Other states**: part paused, everything paused, two Valkeys, Valkey not answering.",
                   ["p-wj-active", "p-wj-held", "p-wj-failed", "p-wj-queues", "p-wj-pause", "p-wj-sched", "p-wj-states"],
                   "The queues in Valkey, each job's record and reason, the hosts' slots, the scheduler, the kill switch and its ticket.",
                   "It keeps FleetScreen's jobs, queues, held and failed lists and FleetPartPaused whole, as the Jobs view of Fleet.", P5),
    "WorkAutomationHistory": rd("An automation's History tab: how to start it, the last 24 hours and its last runs, jobs in line, merging per class with Stop all merging, what its jobs get on each machine, other kinds' schedules, and Delete.",
                                "- **Start it on an issue**: a label automation starts when its label is added; New task. Fire now, with Run after and its reserve, is on a schedule.\n- **Its runs**: the last 24 hours in numbers and the last 5, each with its outcome.\n- **Merging**: one line per class, with the Merging tab (WorkMerging) for the rest.\n- **What its jobs get**: per machine, from doctor: image, extensions, MCP servers, models, tools removed; Before you change it names the queued jobs a change would refuse.\n- **Other kinds**: a schedule's next fires and stalls, a spent one-shot with Arm again.\n- **Delete**: what it cancels, with Undo.",
                                ["p-wah-day", "p-wah-runs", "p-wah-gets", "p-wah-merge", "p-wah-fire", "p-wah-line", "p-wah-other", "p-wah-delete"],
                                "The trigger's row, its runs and spend, the queue, merge grants and their shadow (#1315), each host's doctor, the scheduler.",
                                "It keeps TriggerDetail, TriggerMergeGrant and TriggerEnvironment whole as one automation's History.", P5),
    "WorkEventCheck": rd("Automations > Check an event: describe an event, see which automation would start a task and why the others would not, what it would meet now, and the rules that never take effect.",
                         "- **An event**: forge, repository, what happens, its text, who did it. Nothing is sent or spent.\n- **Which automation would run**, with the reason, and **the others** each with why not.\n- **What it would meet now**: every limit and gate, the first that would hold it marked (#1325).\n- **Never takes effect**: a rule an earlier one always takes first, a cap above its window, a pause window with no open hour.",
                         ["p-wec-form", "p-wec-result", "p-wec-meet", "p-wec-others", "p-wec-never"],
                         "The triggers file and the gates as they are now, the limits and windows, without a delivery.",
                         "It keeps TriggersScreen's Which rule would run whole, with #1325's What it would meet.", P5),
    "WorkProjectSettings": rd("A project's Settings tab: its council, health targets, job size, what its runs load, members, share of the budget, limits, secrets and Delete.",
                              "- **Council** (#1242): mode, members, quorum, rounds, caps, which automations use it; what it may decide as switches, the floor locked; Preview changes; Let the council decide.\n- **Defaults this project opts out of**: the relay, follow-ups, Draft a fix, the custom view snapshot, an agent switching merging back to shadow; on unless the project turns one off.\n- **Network** (#1416): what api allows and blocks beyond everyone's list, and what was refused today; Change opens Fleet > Network.\n- **Health targets** (#1316): each target, its limit and now; Change targets.\n- **Job size**: given against used, a suggestion, Preview this size.\n- **What its runs load**, per machine, where machines differ.\n- **Members**, **Share of the budget**, **Limits**, **Secrets**, and **Delete** with what refuses it.",
                              ["p-wps-council", "p-wps-defaults", "p-wps-network", "p-wps-health", "p-wps-size", "p-wps-loads", "p-wps-members", "p-wps-alloc", "p-wps-limits", "p-wps-bundle", "p-wps-delete"],
                              "projects.json, the scoped limits, the allocation plan, the secret bundle, council settings, health targets, each host's loads.",
                              "It keeps ProjectDetail, ProjectCouncil and ProjectLoads whole as a project's Settings.", P5),
    "WorkRoadmapItem": rd("One roadmap item: its lane and why, Move and Pin, its parent and parts, what it waits on and holds up, what it may cost, its history, and work not on the roadmap.",
                          "- **On the roadmap**: lane, the reason and who gave it, pinned or not; Move, Pin.\n- **Its parent and parts** (#1301, #1274), as each forge gives them.\n- **What it waits on, and what waits on it**, as the Timeline draws them.\n- **What it may cost**: measured from closed items.\n- **Its history**: each move, by whom, and refusals.\n- **Not on the roadmap**: Add to a lane, Add by reference, Make a new item.",
                          ["p-wri-item", "p-wri-parts", "p-wri-deps", "p-wri-cost", "p-wri-history", "p-wri-off"],
                          "The roadmap state and its moves (#1254), the forge's parent and sub-issue reads, work records (#1309), item cost (#1318).",
                          "It keeps RoadmapPage's item, pins and Not on the roadmap whole.", P5),
    "WorkRequests": rd("Tasks > Needs you: every request with what it blocks, what is with the council and what it settled, what pi-dispatch checked, and each state a request can be in.",
                       "- **Needs you**: mark, request, priority, what it blocks, how long; Answer, Approve or Decline.\n- **With the council**: votes so far; Decide now.\n- **Settled by the council**: 7 days, with the choice, vote and council run; shadow rows say whether you agreed.\n- **Checked by pi-dispatch**: asked by, council run, what waits, what answering reserves, expiry, what was held back.\n- **Every state**: twelve, from awaiting a decision to withdrawn.",
                       ["p-wrq-needs", "p-wrq-council", "p-wrq-settled", "p-wrq-checked", "p-wrq-states"],
                       "Requests and their fields (#1239), council runs (#1240, #1241), the parked index, expiry, the redactor.",
                       "It keeps ParkedRequests, RequestStates and RequestAnatomy whole as the Needs you view of Tasks.", P5),
}

CARDS5 = [
    ("WorkJobs", 1200, 1440, "Fleet > Jobs: queues, running, held, failed, schedules, Pause everything", "Jobs", jobs_page),
    ("WorkAutomationHistory", 1300, 1440, "An automation's History: Fire now, runs, merging, what its jobs get", "Fix frontend issues, History", autohistory_page),
    ("WorkEventCheck", 1000, 1440, "Check an event: which automation would run, and what it would meet", "Check an event", eventcheck_page),
    ("WorkProjectSettings", 1300, 1440, "A project's Settings: council, health, size, loads, members, limits", "api, Settings", projectsettings_page),
    ("WorkRoadmapItem", 1000, 1440, "One roadmap item: lane, parts, what it waits on, cost, history", "api#163 on the roadmap", roadmapitem_page),
    ("WorkRequests", 1200, 1440, "Tasks > Needs you: requests, the council's lists, every state", "Needs you", requests_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS5:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5)
        readme(name, README5[name])
    print("work first, the audit's pages, written")
