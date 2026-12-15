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
  settings, what its runs load, and Delete (ProjectDetail, ProjectLoads, #1242, #1316).
- WorkRoadmapItem: one roadmap item: its lane and reason, Move and Pin, its parent and parts, what it waits on, what it
  costs, its history, and work that is not on the roadmap (RoadmapPage, #1301, #1274).
- WorkRequests: Tasks > Needs you: every request with what it blocks, the council's lists, what pi-dispatch checked,
  and each state a request can be in (the Parked page's own cards until #1357 built it)."""
from gen_work4 import *

# WorkRequests, built by #1357: what the console does not draw yet, and where it says a thing another way than the card.
REQUESTS_BUILT = ("**Built (#1357)**, at `/parked`, the address the Parked inbox had. With the council and what it settled in shadow came with #1240. Not yet in the console: "
                  "a council that settles a request by itself and the comment it posts then (#1241). Where the console differs: every wait is a "
                  "row, so there is no fold for two more; a request's own words are quoted; a question takes its answer on its task, which its reference and Answer open, and "
                  "an always-on automation's on its page; 20 rows show at a time, with More urgent and Less urgent; a press's preview opens above the rows with the row that asked ringed; "
                  "Write decision notes is on the council's own page and in its project's Settings, since a state here is no one project's.")
P5 = "**Planned (#1352).** Not built. A page the old layout or the built console has, drawn whole in the one layout after the gap audit of 9 Dec: the owner decided that no feature is removed."

TASKS_VIEWS = ["Board", "Needs you"]
FLEET_VIEWS = ["Machines", "Jobs", "Locks", "Network", "Venues"]
AUTO_VIEWS = ["All", "Map", "Check an event"]
AUTO_TABS = ["Overview", "Tasks", "Edit", "Merging", "History"]


# ---------------------------------------------------------------- WorkJobs
def jobs_page():
    queues = wcard("Queues", wt([("Queue", False), ("State", False), ("Waiting", True), ("Running", True), ("Delayed", True), ("Held", True), ("Failed", True), ("", False)], [
        [code("pi-jobs") + " <small class='muted'>shared by 3 hosts</small>", badge("ok", "Running"), "0", "0", "3", "2", "1", btn("Pause", "", "pause")],
        [code("pi-jobs@build3"), badge("ok", "Running"), "1", "1", "0", "0", "0", btn("Pause", "", "pause")],
        [code("pi-jobs@mini1"), badge("ok", "Running"), "0", "2", "0", "0", "1", btn("Pause", "", "pause")],
        [code("pi-jobs@mini2"), badge("held", "Paused"), "1", "1", "0", "0", "0", btn("Resume", "", "play")]]) +
        note("Pause stops new starts on one queue; running jobs finish. Valkey redis://127.0.0.1:6399/0, the same the hosts use."),
        id_="p-wj-queues", sub="1 of 4 paused")
    active = wcard("Running", wt([("Job", False), ("Task", False), ("Machine", False), ("For", True), ("Progress", False), ("", False)], [
        [code("gh-8d14"), '<a class="link" href="#">web#520</a> Date format for exports', "mini1", "14m", "step 3 of 5, changing the code", btn("Cancel", "ghost", "cancel")],
        [code("gh-5e7a"), '<a class="link" href="#">api#165</a> Clear error for expired keys', "mini2", "3m", "follow-up 1 of 3, turn 4 of 30", btn("Cancel", "ghost", "cancel")],
        [code("gh-c61d"), '<a class="link" href="#">api#140</a> Rate limit docs page: api&#39;s council votes', "mini1", "40s", "1 of 3 voted", btn("Cancel", "ghost", "cancel")],
        [code("gh-3c90"), '<a class="link" href="#">billing#261</a> Usage metering', "build3", "41m", "this worker reports no progress", btn("Cancel", "ghost", "cancel")],
        [code("gh-4a7e"), '<a class="link" href="#">billing#259</a> Refund export', "build3", "5h", "cancelled 10:59, still holds a slot", btn("Free the slot", "", "rerun")]]) +
        note("A cancelled job that still holds a slot: build3 has one slot fewer for new jobs until it is freed."),
        id_="p-wj-active", sub="4, and 1 slot held")
    held = wcard("Held and delayed", wt([("Job", False), ("Task", False), ("Starts when", False), ("", False)], [
        [code("gh-77c1"), '<a class="link" href="#">web#533</a> New checkout tests', "after 07:00 UTC, in 15h · checks on web#415 passed: not yet", btn("Cancel", "ghost", "cancel")],
        [code("cron"), "Tidy the site folder", "dated: 03:00 UTC, in 11h", btn("Start now", "", "play")],
        [code("gh-5e02"), '<a class="link" href="#">api#163</a> Retry exports on HTTP 429', "a retry, after 14:40 UTC", btn("Cancel", "ghost", "cancel")],
        [code("gh-b7c2"), '<a class="link" href="#">api#170</a> Deploy to staging', "the lock staging-stack, held by gh-9a41; first in line", btn("Cancel", "ghost", "cancel")],
        [code("gh-6c18"), '<a class="link" href="#">billing#262</a> Weekly usage report', "a plan: its automation runs on claude-opus-5-5 alone, on Claude Max, which needs signing in again", btn("Cancel", "ghost", "cancel")]]) +
        acts(btn("Cancel all held", "ghost", "cancel")) + note("A job whose pool can still draw does not wait here: it draws among the models that can run. Only one held to a single model, or to plans that are all full, waits for a plan."), id_="p-wj-held", sub="5")
    failed = wcard("Failed", wt([("Job", False), ("Queue", False), ("Attempts", False), ("Why, and what next", False), ("", False)], [
        [code("gh-5d10"), code("pi-jobs"), "3 of 3", "The job image is missing on build3, so the container never started. Pull the image, then retry.", btn("Retry", "", "rerun") + btn("Remove", "ghost")],
        [code("gh-2b07"), code("pi-jobs@mini1"), "1 of 1", "Work was done on web#511 since it failed, so a retry could undo it.", btn("Remove", "ghost")]]) +
        acts(btn("Retry all 1", "", "rerun"), btn("Remove all 2", "ghost")) +
        note("Retry keeps the model the job drew: on OpenRouter it reserves the job&#39;s cap again ($2.00 here), on a plan it holds no dollars, and its preview says which. Kept by the queue until retried or removed."),
        id_="p-wj-failed", sub="2")
    sched = wcard("Schedules", nexts([("clock", "Tidy the site folder, ops", "0 3 * * * · next 03:00 UTC, in 11h · stalls 0 of 2"),
                                      ("clock", "Weekly budget split, ops", "0 6 * * 1 · next Mon 06:00 UTC · stalls 0 of 2"),
                                      ("attention", "api roadmap, api", "0 6 * * * · next 06:00 UTC · overdue 4m on 8 Dec, stalls 1 of 3")]), id_="p-wj-sched")
    pause = wcard("Pause everything: its preview", nexts([
        ("pause", "Pauses 4 queues", "pi-jobs, pi-jobs@build3, pi-jobs@mini1, pi-jobs@mini2"),
        ("running", "4 running jobs keep running", "3 delayed and 2 held jobs wait until you resume"),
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
    day = stats([("Last 24 hours", "9", "tasks started"), ("Completed", "7", ""), ("Refused", "1", "the proxy on build3", "attention"), ("Paid", "$2.47", "4 ran on plans, 2 spent nothing")], id_="p-wah-day")
    runs = wcard("Its last runs", wt([("", False), ("Run", False), ("Task", False), ("Outcome", False), ("Ended", False), ("Paid, or the plan", True)], [
        [mark("fix"), code("gh-e9a0"), '<a class="link" href="#">web#535</a>', "refused: the egress proxy is not running on build3", "15:30", "none"],
        [mark("ready"), code("gh-9575"), '<a class="link" href="#">web#490</a>', "pull request #498, checks passed", "15:12", "Claude Max"],
        [mark(None), code("gh-ebd7"), '<a class="link" href="#">web#489</a>', "merged", "14:48", "$0.36"],
        [mark(None), code("gh-7cdf"), '<a class="link" href="#">web#488</a>', "merged", "12:39", "ChatGPT Pro"],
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
        [mark(None), "Paid today, every task", "$15.04 of $25.00"], [mark(None), "This week, web", "$24.10 of $35.00"],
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
    alloc = wcard("Share of the budget", props([("Weight", "3 of 7 (web 2, billing 1, docs 1)"), ("Floor", "$10.00 a week"), ("Share", "$40.00 of the $120.00 weekly envelope"),
                                               ("Plan", "by the budget split, applied Mon 06:04 UTC")]), id_="p-wps-alloc", end='<a class="link" href="#">Budget split</a>')
    limits = wcard("Limits", props([("Jobs a day", "no cap"), ("At once", "3"), ("Dollars a day", "$6.00")]) + acts(btn("Change", "", "edit")), id_="p-wps-limits")
    bundle = wcard("Secrets", props([("Bundle", "from 1Password: " + code("api-test")), ("Its newest run received", code("API_TEST_KEY") + " " + code("DB_URL")),
                                     ("Opted out", "Triage new api issues"), ("Fork reviews", "no")]), id_="p-wps-bundle", end='<a class="link" href="#">Secrets</a>')
    health = wcard("Health targets", wt([("Target", False), ("At most", False), ("Now", False)], [
        ["CI on main red", "4h", "6h: filed as api#171"], ["Open security issues", "0", "0"], ["Oldest open bug", "14 days", "9 days"]]) +
        note("Measured without a model every 30 minutes. A target that is off becomes one issue, closed when it is met.") + acts(btn("Change targets", "", "edit")), id_="p-wps-health")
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
              '<p>The miss: <a class="link" href="#">api#122</a>. It would have kept the v1 client; you dropped it.</p>')
    floor_ = """<ul class="ny__list"><li>Security: secrets, credentials, permissions, network reach.</li><li>Money over an automation&#39;s declared cap, and a gate pi-dispatch cannot enforce.</li>
    <li>A request with no named choices, or one a member flags.</li><li>Merging, which is never a gate.</li></ul><p>The floor is code: no page, file or tool puts one of these in a mandate, the Assistant included.</p>"""
    knows = nexts([("folder", "About api", "AGENTS.md and README.md at each run&#39;s base, 14 standing answers, and 23 earlier decisions by you or the council"),
                   ("eye", "About you", "your decision notes above, and what you chose on similar requests")])
    seg = lambda label, opts: f'<div class="seg" role="radiogroup" aria-label="{label}">' + "".join(
        f'<label><input type="radio" name="wps-{label.lower()}"{" checked" if on else ""}{" disabled" if off else ""}>{sm("slot-held") if off else ""}{word}</label>' for word, on, off in opts) + "</div>"
    mode = seg("Mode", [("Off", False, False), ("Advise", False, False), ("Shadow", True, False), ("Decide", False, True)])
    rounds = seg("Rounds", [("1", False, False), ("2", True, False)])
    usd = lambda v, label: f'<span>$</span>{inbox(v, label, " cst-n")}'
    closed = (f'<div class="tk__prog">{pbar(.9, "idle", "9 of the 10 requests it needs", h=8)}<small>9 of 10 requests, 8 agreed</small></div>' +
              say("<b>Closed: 1 more request to go. The next one has to agree.</b> It opens once 9 of the newest 10 requests it would have settled are what you chose.") +
              '<div class="tk__acts"><button class="btn btn--sm" type="button" disabled>Let the council decide</button></div>')
    council = wcard("Council", '<form class="cst">' + acts(mode) + note("Shadow: it records what it would settle, and you decide. Advise: its vote marks the recommended choice. Decide is locked until the bar below is met.") +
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
        "When all 3 members choose the same choice inside the mandate, each with enough context, the run goes on with it and no person",
        "Each one is audited as the council of api, never as you, with a fixed comment on its issue; a reply there steers the run",
        "Settled requests stay on Needs you for 7 days, each with its council run",
        "For requests asked from now on. Audited as council-decide-on, with your name"], "Back to shadow, at once and without a Confirm", "Let the council decide")
    blank = "".join(member(i + 1, r, "", t_) for i, (r, t_) in enumerate([("risk", "what could go wrong, and what cannot be undone"), ("maintainer", "what the repository and earlier answers already decide"), ("cost", "what each choice spends")]))
    give = fold("Give it a council", f"""<form class="cst">{acts(seg("First", [("Off", True, False), ("Advise", False, False), ("Shadow", False, False), ("Decide", False, True)]))}<h3 class="wf-h4">Its members</h3><ul class="setl">{blank}</ul>{fold("Add a member", "", sub="2 to 5")}{acts(btn("Preview changes", "primary", "eye"))}</form>""", open_=True, sub="two to five models vote first, at most $0.30 a request")
    council_states = wcard("The council&#39;s changes, and when it may decide", f"""<div class="cards-2"><div class="wf-stack">
  <div class="stt">{mark()}<div><b>Preview changes opens this</b><p>One bar for the mode, members, rounds, caps, the mandate and your notes.</p></div></div>{change}
  <div class="stt">{mark("fix")}<div><b>A cap its votes may not fit</b><p>Dear models need a larger cap: the preview says what would hold every vote, and one press puts that amount in the form, where it is previewed as any change is.</p></div></div>{dear}
  <div class="stt">{mark("ready")}<div><b>Applied at once</b><p>The page is read again with this in view and the focus on it, at every width. It says what the preview would have. Where something else on the page is not saved yet, the preview opens instead and waits.</p></div></div>{once}
  <div class="stt">{mark("decide")}<div><b>Open: the bar is met</b><p>10 of 10 requests, 9 agreed. Let the council decide becomes a button, and opens this.</p></div></div>{open_}</div>
<div class="wf-stack">
  <article class="stt">{mark("ready")}<div><b>Deciding</b><p>Since 9 Dec, 14:20, by ops. This week it settled 4 requests and sent you 3; each is on Needs you for 7 days with its votes.</p><div class="tk__acts">{btn("Back to shadow", "", "rerun")}</div><p>Back to shadow needs no Confirm, and holds for every request asked after it.</p></div></article>
  <article class="stt">{mark("fix")}<div><b>Refused: an older release</b><p>mini2 runs 5.6.0, which cannot read a council&#39;s decision. The council cannot decide until every machine runs this release. <a class="link" href="#">Upgrade</a></p></div></article>
  <article class="stt">{mark()}<div><b>No council</b><p>Every request of api comes straight to you, in one line; the form is folded under it as Give it a council. It offers three members and the caps above: you choose their models, then Advise or Shadow. One that is Off keeps its form open.</p></div></article>
  {give}
  <div class="stt">{mark()}<div><b>A first council</b><p>Why none starts yet stands first and alone. The file&#39;s lines are folded: what they say is said above them.</p></div></div>{first}
  <article class="stt">{mark("fix")}<div><b>No council starts on these settings</b><p>Stands at the top of the card as long as it is true: it has no decision notes, or its cap is below one vote on its models, with what one takes.</p></div></article>
  <article class="stt">{mark()}<div><b>As a viewer, or on a read-only console</b><p>The mode, the caps, the classes it may decide and the counts. A viewer reads no decision notes. An operator whose console takes no changes reads what each member looks for, and the notes. No control, and no button.</p></div></article></div></div>""", id_="p-wps-council-states")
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
             f'<div class="wf-cols"><div class="wf-stack">{council}{health}{size}{loads}</div><div class="wf-stack">{defaults}{network}{members}{alloc}{limits}{bundle}{delete}</div></div>' + council_states)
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
            "billing#260": "Refused: build3&#39;s network proxy is down", "docs#93": "Buy and swap the UPS battery, needed by Mon 14 Dec", "gh-7c21": "Failed: it stopped on its second attempt", "ops-desk": "In a crash loop: stopped after 5 failures in 10 minutes",
            "claude-team": "Needs signing in again", "api&#39;s roadmap": "Move api#170 into Now: it is on the launch path", "triage": f"&#8220;{TRIAGE_ASKS}&#8221;"}
    items = sorted(T["you"] + HOME_MORE, key=lambda x: ({"blocking": 0, "high": 1}.get(x.get("prio"), 2), -minutes(x["since"])))

    def row(n, x):
        kind = f'<small>{x["kind"]}</small>' if x["kind"] not in ("Question", "Approval", "Setup problem") else ""
        # What is on a forge leads there too, for every role; the whole reference where two repositories share a short name.
        if re.search(r"#[0-9]+$", x["ref"]):
            kind += '<small><a class="link" href="#">On GitHub</a></small>'
        acts_ = {"api#131": btn("Answer", "answer", "comment"), "web#415": btn("Approve $8.00", "", "spend") + btn("Decline", "ghost"), "docs#88": btn("Answer", "", "comment"),
                 "triage": btn("Answer", "", "comment") + btn("Its page", "ghost", "chev-r")}.get(x["ref"]) or btn(x["btns"][0][0], "", x["btns"][0][1])
        return [mark(x["mk"]), f'<span class="wt__t"><a class="link" href="#">{x["ref"]}</a> {says[x["ref"]]}{kind}</span>', x["prio"], x["blocks_short"], x["since"], acts_]
    others = wt([("", False), ("Waits", False), ("Holds up", False), ("Waiting", False), ("", False)], [
        [mark("fix"), '<span class="wt__t"><a class="link" href="#">claude-max</a> No reset known, and its retest has passed<small>Used up</small></span>', "2 jobs", "6h 10m", btn("Open Connections", "", "chev-r")],
        [mark("fix"), '<span class="wt__t"><a class="link" href="#">Trigger 4</a> Its wait check could not be read, 3 times in a row<small>A wait check unread</small></span>', "1 job", "41m", btn("Open the trigger", "", "chev-r")]])
    needs = wcard("Needs you, most urgent first", wt([("", False), ("Request", False), ("Priority", False), ("Blocks", False), ("Waiting", False), ("", False)], [row(i, x) for i, x in enumerate(items)]) +
                  fold("Two more waits that only a person can clear", others, open_=True, sub="rows this list gains when they happen") +
                  note("A reference opens the whole request on its task: what it blocks, the choices, what pi recommends and found, and the council&#39;s votes. An always-on automation&#39;s question is answered here or on its page; its answer starts no run and spends nothing. Decide opens the project&#39;s roadmap, where you move the item or keep things as they are; once roadmap is in the project&#39;s mandate, its council looks first (#1242)."),
                  id_="p-wrq-needs", sub=str(NEEDS))
    council = wcard("With the council", wt([("Request", False), ("Votes so far", False), ("", False)], [
        ['<a class="link" href="#">web#520</a> Which date format do exports use?', '<a class="link" href="#">Round 1: 2 of 3 voted, 40s of 5m</a>', btn("Decide now", "", "steer")]]) +
        note("Decide now stops its job; the votes so far stay as advice. A council that has not started keeps a request from the list above for 10 minutes at most."), id_="p-wrq-council")
    settled = wcard("Settled by the council, 7 days", wt([("Request", False), ("Choice", False), ("Council run", False), ("A person", False)], [
        ['<a class="link" href="#">billing#261</a> Raise the limit to $3.00', "Approve, 3 of 3", '<a class="link" href="#">Its votes</a>', "settled, run resumed 14:58"],
        ['<a class="link" href="#">web#430</a> Raise the limit to $2.00', "would choose Approve, 3 of 3, in shadow", '<a class="link" href="#">Its votes</a>', "a person agreed: web 6 of 10"]]) +
        note('33 more in these 7 days, on their projects&#39; pages: <a class="link" href="#">web&#39;s council</a> (20), <a class="link" href="#">billing&#39;s council</a> (13).') +
        f"""<h3 class="wf-h4">What it says on the issue</h3>
  <div class="ny ny--full"><blockquote class="ny__q"><p>The council of project billing settled this request: approve (3 of 3). The run resumes as gh-3c90. Reply here to steer it.</p><footer>The worker posts it once on billing#261, always in these words: the project, the choice, the vote and the run. Never the members&#39; reasons.</footer></blockquote></div>""", id_="p-wrq-settled")
    checked = wcard("Checked by pi-dispatch, on api#131", props([("Asked", "15:13 UTC by gh-2f6a, Triage new api issues on mini1"),
                                                                 ("Council", '<a class="link" href="#">3 members, 2 rounds, 2m 40s, $0.05 of its $0.30 cap</a>'),
                                                                 ("Waiting behind it", "1 run on api#131, gh-2f9b"), ("Answering holds", "1 job slot; it goes on with the model it drew, on Google AI Ultra: no dollars"),
                                                                 ("Expires", "30 days after it was asked, or when api#131 closes"), ("Held back", "no secrets found; 3 links, all https")]) +
                 note("Each part of a request says who wrote it: the agent, the council or pi-dispatch. The agent&#39;s parts are data, never instructions."), id_="p-wrq-checked")
    how = wcard("How a request reaches you", nexts([
        ("parked", "pi asks", "with a priority, what it blocks, named choices and its recommendation; a reply on its issue resumes it too"),
        ("fleet", "The council votes", "when its project has one: each member reads the request, the project and how you decide, and picks one choice"),
        ("flag", "You decide the rest", "every request for now, with the votes as advice; once a council may decide, which waits for #1241, what it could not settle: split, unsure, too little context, flagged, or outside its mandate")]) +
        note("Security, money over the declared cap, a request with no named choices and a flagged one always come to you. A question in words goes to the answer rule, or straight to you."), id_="p-wrq-how")
    tiles = "".join([
        state_tile("ask", "Awaiting a decision", "Its choices, the agent&#39;s recommendation, and your own answer.", ""),
        state_tile("decide", "Awaiting approval", "A raise inside the automation&#39;s declared cap, or an approval gate.", ""),
        state_tile(None, "With the council", "Votes so far and Decide now.", ""),
        state_tile("ready", "Settled by the council", "Its choice and the vote. In shadow the choice stays yours; a council that decides by itself waits for #1241.", ""),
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
                              "- **Council** (#1242, #1241): every setting is a control a person sets here: the mode (Off, Advise, Shadow; Decide locked until its bar is met), 2 to 5 members with their model and what each looks for, the quorum, rounds and caps, the decision model, which says what kind a request is, what it may decide, a switch a class with roadmap among them and the floor locked, and the decision notes, which pi can draft. Preview changes opens one bar for all of them; turning it off, or a change that only narrows, applies at once, with Undo. With the fleet chat beside the page its cards are one column up to 1,800 px. Under it, Let the council decide, closed, with how far to go; then the shadow record with the miss and what councils cost, what it knows about the project and you, and what no council decides.\n- **The council's changes, and when it may decide** (`p-wps-council-states`): the preview; open, with the danger preview; deciding, with Back to shadow, which needs no Confirm; refused while a machine runs an older release; no council; a viewer.\n- **Defaults this project opts out of**: the relay, follow-ups, Draft a fix, the custom view snapshot, an agent switching merging back to shadow; on unless the project turns one off.\n- **Network** (#1416): what api allows and blocks beyond everyone's list, and what was refused today; Change opens Fleet > Network.\n- **Health targets** (#1316): each target, its limit and now; Change targets.\n- **Job size**: given against used, a suggestion, Preview this size.\n- **What its runs load**, per machine, where machines differ.\n- **Members**, **Share of the budget**, **Limits**, **Secrets**, and **Delete** with what refuses it.",
                              ["p-wps-council", "p-wps-defaults", "p-wps-network", "p-wps-health", "p-wps-size", "p-wps-loads", "p-wps-members", "p-wps-alloc", "p-wps-limits", "p-wps-bundle", "p-wps-delete", "p-wps-council-states"],
                              "projects.json, the scoped limits, the allocation plan, the secret bundle, council settings, health targets, each host's loads.",
                              "It keeps ProjectDetail and ProjectLoads whole as a project's Settings, and the council's panel that had a card of its own until #1242 built it.\n\n**Added for #1242 and #1241.** What the council's old card had and this panel lacked: each member with what it looks for, every class of the mandate with roadmap among them, what it knows, the decision notes and their draft, the shadow record with its miss and cost, the floor, and switching to decide and back.\n\n**Added from the build of #1240 and #1242.** The decision model, without which no request is inside the mandate; what the preview says of a cap that dear models do not fit; why no two members share a model; that an empty mandate only advises; where the notes go.\n\n**Built ahead of it (#1242)**: the Council panel, on today's project page; what is the same in both is drawn there from this card. Switching to decide, and back, waits for #1241.", P5),
    "WorkRoadmapItem": rd("One roadmap item: its lane and why, Move and Pin, its parent and parts, what it waits on and holds up, what it may cost, its history, and work not on the roadmap.",
                          "- **On the roadmap**: lane, the reason and who gave it, pinned or not; Move, Pin.\n- **Its parent and parts** (#1301, #1274), as each forge gives them.\n- **What it waits on, and what waits on it**, as the Timeline draws them.\n- **What it may cost**: measured from closed items.\n- **Its history**: each move, by whom, and refusals.\n- **Not on the roadmap**: Add to a lane, Add by reference, Make a new item.",
                          ["p-wri-item", "p-wri-parts", "p-wri-deps", "p-wri-cost", "p-wri-history", "p-wri-off"],
                          "The roadmap state and its moves (#1254), the forge's parent and sub-issue reads, work records (#1309), item cost (#1318).",
                          "It keeps RoadmapPage's item, pins and Not on the roadmap whole.", P5),
    "WorkRequests": rd("Tasks > Needs you: everything that waits for a person with what it blocks, the roadmaps that wait, what is with the council and what it settled, what pi-dispatch checked, how a request gets here, and each state a request can be in.",
                       "- **Needs you**: every item Home draws five of, in the same order: Blocking, then High, then the oldest. Each row has its mark, what it says, its way to its issue on the forge, its priority, what it blocks, how long it has waited, and its one action: Answer, Approve or Decline, Done… on a To do (#1470: docs#93's batteries, with the day they are needed by), Retry, Resume, the fix. A To do that is ordered or reminded later is not in the list until its day.\n- **Width**: the side cards stand beside the list from 1438 px, and under it, beside each other, below that: the list keeps the room its buttons need.\n- **An approval whose automation changed or moved since pi asked** takes no answer: End this request stands in place of Approve, Decline and its choices, here, on Home and on its task.\n- **A question from an automation that is always on** is a row in its own words, with Answer and its page; its answer starts no run and spends nothing.\n- **Waits only a person can clear**: a sign-in to renew, a subscription used up past its retest, a wait check that could not be read three times, each with the jobs it holds up and where it is changed.\n- **A roadmap that waits for a person** (#1254) is a row like any other: the move it asks for or the proposal to apply, its reason, and Decide, which opens the project's roadmap. It counts, here, on Home and in the sidebar's badge.\n- **With the council**: votes so far; Decide now, which waits up to 10 seconds for a worker and says so, then names who has the request and leads to it.\n- **Settled by the council**: 7 days, with the choice, vote and council run; shadow rows say whether a person agreed, whoever it was, and past ten rows a line leads to each project's own. Under it, the one fixed comment the worker posts on the issue (#1241).\n- **Checked by pi-dispatch**: asked by, council run, what waits, what answering holds, expiry, what was held back.\n- **How a request reaches you**: pi asks, the council votes, you decide the rest, and what always comes to you.\n- **Every state**: fifteen, from awaiting a decision to withdrawn, a viewer's list, a read-only console and nothing that needs you.",
                       ["p-wrq-needs", "p-wrq-council", "p-wrq-settled", "p-wrq-checked", "p-wrq-how", "p-wrq-states"],
                       "Requests and their fields (#1239), council runs (#1240, #1241), the parked index, expiry, the redactor; what pi-dispatch raises itself, as Home reads it; the subscriptions' state and each waiting job's check; the roadmaps' requests and proposals (#1254).",
                       "It is the Parked page as the Needs you view of Tasks: one list for everything a person can clear, in the order Home uses, so no request is found by looking in two places.\n\n**Added for #1357.** From the carry-over list: the always-on automation's question, the waits a person can clear, the roadmaps that wait, and how a request reaches you. The list now holds every item Home counts, and what answering holds agrees with the task's own limit.", REQUESTS_BUILT),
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
