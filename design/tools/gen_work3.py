"""Work first (#1352), the pages the first two generators did not draw, so no page of the console keeps the old layout,
and a page for each open epic that only had a panel elsewhere.

Cards:
- WorkShell: the one shell and the parts every page is built from (replaces the Components group's Shell).
- WorkRunLive: an attempt while it runs, and the same page in its other states (replaces RunLive and the Run* states).
- WorkHost: one machine in full (replaces HostDetail and VenueDetail).
- WorkAutomationEdit: a new automation in a sentence, its fields, and the change before it is saved (replaces
  TriggerEditor, TriggerEnvironmentChange, TriggerMergeGrant).
- WorkRoadmap: a project's roadmap, timeline and how it is kept (replaces the Roadmap* cards).
- WorkSignIn: signing in, access and error pages (replaces SignIn, AccessStates, ErrorPage, DevicesScreen).
- WorkSecurity: Settings > Secrets, Access, Updates, Audit log (replaces SecretsScreen, UpdatesScreen, AuditScreen).
- WorkZeroTouch (#1314), WorkKnowledge (#1317), WorkViews (#1328), WorkIntegrations (#1323), WorkCredentials (#1311),
  WorkOutcomes (#1308, #1327), WorkGoal (#1310): the open epics, each on its own page."""
from gen_work2 import *
import datetime as _dt
import gen_roadmaps as _rm
from gen_roadmaps import gantt, R, G, GT_LEGEND, GT_CSS

_rm.TODAY = _dt.date(2026, 12, 9)  # the Work first story reads on 9 Dec

# The roadmap timelines draw what waits on what (#1254): solid arrows are dependencies from the forge, dashed ones the
# roadmap flow inferred, amber ones leave something stuck; the path to a goal date is outlined.
WORK_API_ROWS = [
    G("Now"),
    R("api#131", "Export limit: per key or account?", "parked", "30 Nov", None, note="needs you: gh-2f6a asks", stall="12 Dec", crit=True),
    R("api#147", "Cursor pagination", "now", "4 Dec", "12 Dec", note="running gh-91c3"),
    R("api#160", "Export filters, in the API", "now", "3 Dec", "10 Dec", note="PR #168, ready to merge"),
    G("Next"),
    R("api#140", "Rate limit docs page", "blocked", "12 Dec", "17 Dec", deps=["api#131"], note="blocked by api#131", crit=True),
    R("api#163", "Retry exports on HTTP 429", "plan", "12 Dec", "16 Dec", flow_deps=["api#147"], note="after api#147"),
    R("api#170", "Refund events in exports", "plan", "16 Dec", "21 Dec"),
    G("Later"),
    R("api#175", "A read-only GraphQL API", "later", "4 Jan", "15 Jan"),
    R("api#180", "Export the audit log", "later", "6 Jan", "12 Jan"),
    G("Other projects that wait on api"),
    R("web#527", "Filter controls for exports", "ghost", "10 Dec", "15 Dec", deps=["api#160"], note="web's forecast"),
    R("billing#270", "Exports page for the launch", "ghost", "21 Dec", "8 Jan", deps=["api#140", "api#163"], note="billing's forecast", crit=True),
    R("Launch", "Billing launch, from your goals", "milestone", "15 Jan", deps=["billing#270"], note="15 Jan: 7 days of slack", crit=True),
    G("Done (14 days)"),
    R("api#157", "Bump the SDK pin", "fin", "2 Dec", "5 Dec", note="\u2713 merged 5 Dec"),
    R("api#152", "Index for exports", "fin", "30 Nov", "3 Dec", note="\u2713 merged 3 Dec, reverted 7 Dec"),
]
WORK_FLEET_ROWS = [
    G("api"),
    R("api#131", "Export limit: per key or account?", "parked", "30 Nov", None, note="needs you", stall="12 Dec", crit=True),
    R("api#147", "Cursor pagination", "now", "4 Dec", "12 Dec", note="running gh-91c3"),
    R("api#160", "Export filters, in the API", "now", "3 Dec", "10 Dec", note="PR #168"),
    R("api#140", "Rate limit docs page", "blocked", "12 Dec", "17 Dec", deps=["api#131"], note="blocked by api#131", crit=True),
    R("api#163", "Retry exports on HTTP 429", "plan", "12 Dec", "16 Dec", flow_deps=["api#147"]),
    G("web"),
    R("web#415", "Finish the browser tests", "parked", "1 Dec", None, note="needs you: a limit raise", stall="11 Dec"),
    R("web#520", "Date format for exports", "now", "5 Dec", "10 Dec", note="running gh-8d14"),
    R("web#433", "New checkout tests", "blocked", "11 Dec", "15 Dec", deps=["web#415"], note="blocked by web#415"),
    R("web#527", "Filter controls for exports", "plan", "10 Dec", "15 Dec", deps=["api#160"]),
    G("billing"),
    R("billing#261", "Usage metering for exports", "now", "2 Dec", "11 Dec", note="running gh-3c90", crit=True),
    R("billing#270", "Exports page for the launch", "plan", "21 Dec", "8 Jan", deps=["api#140", "api#163"], crit=True),
    R("Launch", "Billing launch", "milestone", "15 Jan", deps=["billing#261", "billing#270"], note="15 Jan: 7 days of slack", crit=True),
    G("docs"),
    R("docs#88", "Move the changelog", "parked", "4 Dec", None, note="needs you", stall="10 Dec"),
    R("docs#91", "Document export filters", "plan", "15 Dec", "17 Dec", deps=["api#160", "web#527"]),
    G("Launch", "list"),
    R("api#140", "Rate limit docs page", "blocked", "12 Dec", "17 Dec", note="api, Now on the list", key="L:api#140"),
    R("billing#270", "Exports page for the launch", "plan", "21 Dec", "8 Jan", deps=["L:api#140"], note="billing, Next on the list", key="L:billing#270"),
    G("Done (14 days)"),
    R("web#516", "Sort exports by date", "fin", "1 Dec", "8 Dec", note="\u2713 merged 8 Dec"),
    R("api#157", "Bump the SDK pin", "fin", "2 Dec", "5 Dec", note="\u2713 merged 5 Dec"),
]


def work_gantt(rows, gid, caption):
    return gantt(rows, gid, caption, label_w=250, day_w=13, title_len=24) + GT_LEGEND

RUNS_TABS_W = SYSTEM_TABS["Runs"]
PROJECT_VIEWS = ["Overview", "Board", "Roadmap", "Timeline", "Exports migration", "Knowledge", "Skills", "Settings"]
SETTINGS_NAV = ["General", "Notifications", "Integrations", "Connections", "Secrets", "Access", "What jobs hold", "Updates", "Audit log", "Backup"]


def setnav(cur):
    return '<nav class="st__nav" aria-label="Settings">' + "".join(
        f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == cur else ""}>{n}</a>' for n in SETTINGS_NAV) + "</nav>"


def yaml_block(text, label):
    return f'<pre class="sk-yaml" aria-label="{label}"><code>{text}</code></pre>'


# ---------------------------------------------------------------- WorkShell
def person_menu():
    """The sidebar's foot, opened: who is signed in and how, the theme, Sign out. The console's theme is one button that
    steps through follows the system, light and dark (theme.mjs `THEME_LABELS`), so the menu draws one item for it."""
    return f"""<details class="wf-menu" open>
  <summary class="wf-me wf-me--remembered" title="ops, Operator, remembered">{person("op")}<span><b>ops</b><small>Operator, remembered</small></span></summary>
  <div class="wf-menu__b">
    <p class="wf-menu__l">Signed in <time datetime="{FIXTURE_DATE}T13:39:00Z" title="Signed in 8 Oct, 13:39 UTC">2h ago</time></p>
    <button class="wf-menu__i" type="button">{ic("theme")}<span>Theme<small>follows the system</small></span></button>
    <button class="wf-menu__i" type="button">{ic("logout")}<span>Sign out<small>this browser only, which stops remembering it</small></span></button>
  </div>
</details>"""


def shell_person():
    ro_top = f"""<div class="wf-top sh-top">
  <nav class="wf-crumbs" aria-label="Where you are"><span aria-current="page">Home</span></nav>
  <span class="live" role="status"><span class="dot"></span>Live</span>
  {chip("Read-only console", "attention", "shield")}
</div>"""
    viewer_foot = f'<div class="sh-foot"><span class="wf-me" title="lee, Viewer">{person("le")}<span><b>lee</b><small>Viewer</small></span></span></div>'
    viewer_settings = '<nav class="st__nav" aria-label="Settings">' + "".join(
        f'<a href="#"{chr(32) + "aria-current=" + chr(34) + "page" + chr(34) if n == "Secrets" else ""}>{n}</a>' for n in SETTINGS_NAV if n != "Audit log") + "</nav>"
    return wcard("The person, a read-only console and a viewer", f"""<div class="sh-person">
  <div class="wf-stack"><h3 class="sh-h">The person menu, open</h3>{person_menu()}<p class="wf-sys__l">When the session signed in is new with #1356; the rest is the console&#39;s today.</p></div>
  <div class="wf-stack">
    <h3 class="sh-h">A read-only console</h3>{ro_top}
    {banner("attention", "shield", "This console is read-only", 'It was started with <code class="wf-mono">PI_CONSOLE_READ_ONLY=1</code>, so every change is refused and no page shows a form. Operators still see reasons, transcripts and the audit log.', small=True)}
    <h3 class="sh-h">As a viewer</h3>{viewer_foot}{viewer_settings}
    <p class="wf-sys__l">A viewer reads. No New task, no Ask pi, no action buttons, and no Sandboxes, Answer rules, Add a trigger or Audit log. A run&#39;s reason sentence and what to do show; failure details, transcripts, chat, phase names and a run&#39;s note do not.</p>
  </div>
</div>
<h3 class="sh-h">After a fresh sign-in, once</h3>
{banner("idle", "shield", "Remember this browser?", "Stay signed in here across idle time and restarts, until you sign out. Only on a browser that is yours alone.", btn("Remember this browser", "primary") + btn("Not now", "ghost"))}""", id_="p-wsh-person")


def shell_filters():
    counts = [("api", 12), ("web", 11), ("billing", 5), ("docs", 2), ("ops", 1)]
    projects = f'<button type="button" aria-pressed="true">All<b>{sum(n for _, n in counts)}</b></button>' + "".join(
        f'<button type="button" aria-pressed="false">{ptag(p)}<b>{n}</b></button>' for p, n in counts)
    outcome = ('<select class="select" aria-label="Outcome">' + "".join(f"<option>{o}</option>" for o in
               ["Any", "completed", "refused", "failed", "awaiting input", "awaiting approval", "cancelled"]) + "</select>")
    reason = '<select class="select" aria-label="Reason"><option>Any</option></select>'
    search = f'<label class="search">{ic("search", "ic ic--sm")}<input type="search" placeholder="Repository, target or job id" aria-label="Search runs"></label>'
    return wcard("The filter row", f"""<div class="sh-canvas"><div class="wf-tools__f">
  {search}
  <div class="projseg" role="group" aria-label="Project"><span class="projseg__l">Project</span>{projects}</div>
  {outcome}{reason}{btn("Apply", "")}
</div></div>
<p class="wf-sys__l">Under the head of a page that lists runs or tasks: a search, each project with the runs that ended in the last 24 hours (at least, when a read is partial), the outcome and reason and the page&#39;s other selects (Runs also has forge, flow, trigger, host, venue and model), and Apply. The row is a form the address keeps, so a link keeps the filter. On a phone Runs keeps the search and folds the rest behind Filters.</p>""", id_="p-wsh-filters")


def shell_page():
    side = wcard("The sidebar", nexts([
        ("plus", "New task", "always first; N from anywhere"), ("home", "Home", "where the work is, what needs you"),
        ("issue", "Tasks", "the board; its badge counts Needs you"), ("folder", "Projects", "each project with its open tasks"),
        ("bolt", "Automations", "what starts work on its own"), ("layers", "System", "Runs, Fleet, Spend, Settings, with one health dot"),
        ("comment", "Ask pi", "the Assistant, &#8984;K"), ("eye", "The person", "their role: operator or viewer")]) +
        say("There is no pill bar, no section tabs as navigation and no Simple or Full switch. A page&#39;s own views are tabs inside it."),
        id_="p-wsh-sidebar")
    marks = "".join(f'<li>{mark(k)}<span><b>{w}</b><small>{d}</small></span></li>' for k, w, d in [
        ("ask", "Asks you", "pi has a question"), ("decide", "Yours to decide", "an approval gate, or an approve-or-decline question"),
        ("fix", "Needs a fix", "it could not start or it failed"), ("ready", "Ready", "checks passed, nothing left for pi"),
        (None, "Nothing for you", "an empty slot keeps the rows aligned")])
    marks_card = wcard("Status marks (#1325)", f'<ul class="wf-next">{marks}</ul><p class="wf-sys__l">One mark per row, at its start. The shape says the state; colour only repeats it.</p>', id_="p-wsh-marks")
    lanes = "".join(f'<li class="tone-{t}">{sm(g)}<span><b>{n}</b><small>{h}</small></span></li>' for _, n, t, g, h in LANES)
    lanes_card = wcard("Lanes (#1309)", f'<ul class="wf-next sh-lanes">{lanes}</ul>', id_="p-wsh-lanes")
    task = task_card(T["you"][0], "you") + task_card(T["work"][0], "work")
    task_card_ = wcard("A task card", f'<div class="sh-tasks">{task}</div><p class="wf-sys__l">Project, reference, title, one sentence of what happens now, its step, its time and its limit; its spend shows once the run ends. A Needs you card is the Needs you item (WorkNeedsYou).</p>', id_="p-wsh-task")
    acts = wcard("Actions", f"""<div class="tk__acts">{btn("Create task", "primary", "plus", sm=False)}{btn("Message pi", "", "steer")}{btn("Not now", "ghost")}{btn("Cancel the attempt", "", "cancel")}</div>
  {nexts([("bolt", "One primary action a page", "the thing a person came to do"), ("shield", "A change shows its preview first", "then Confirm; Cancel, Retry, Pause and every write too"),
          ("info", "Words, not codes", "a reason sentence and its next step, never raw JSON")])}""", id_="p-wsh-actions")
    facts = wcard("Facts, steps and folds", props([("Project", ptag("web") + " acme/web"), ("Started by", '<a class="link" href="#">Fix frontend issues</a>'), ("Model", "gpt-6.2-sol on ChatGPT Pro, drawn from strong")]) +
                  steps_list(STEPS_WEB, 2) + fold("Under the hood", props([("Machine", "mini1, local"), ("Model", code("openai/gpt-6.2-sol"))]), sub="machine, model"),
                  id_="p-wsh-facts")
    rules = wcard("Rules for building a page", f"""<ol class="sh-rules">
  <li><b>The card is the contract.</b> Same order, words, marks and states. Where an issue and its card disagree, ask; do not pick.</li>
  <li><b>Only <code class="wf-mono">components/bundle.css</code> and this kit.</b> No inline styles, no new colours, no one-off sizes.</li>
  <li><b>Every page in this shell</b>, the sign-in page excepted. A 404 keeps the sidebar; 421, 500 and 503 show no navigation.</li>
  <li><b>Light and dark</b> both, from the same tokens. 1440 first; the phone is not required now.</li>
  <li><b>Times relative</b> (&#34;8m ago&#34;) for 7 days, the exact time on hover. Help behind a ?, never a paragraph on the page.</li>
  <li><b>Done means it looks like its card</b>: screenshots at 1440, light and dark, beside the card in the pull request.</li>
</ol>""", id_="p-wsh-rules")
    inner = (head("The one shell", "Every page: the sidebar, the top line, one head, cards. Built from bundle.css and these parts only.") +
             f'<div class="wf-cols"><div class="wf-stack">{side}{shell_person()}{acts}{shell_filters()}{facts}</div><div class="wf-stack">{marks_card}{lanes_card}{task_card_}{rules}</div></div>')
    return wshell("Home", ["The one shell"], inner)


# ---------------------------------------------------------------- WorkRunLive
LIVE = [("14:02", "read", "Read <code class='wf-mono'>src/export/format.ts</code> and its test"),
        ("14:04", "terminal", "Ran <code class='wf-mono'>npm run test:export</code>: 2 failed, as the issue says"),
        ("14:07", "comment", "pi: the formatter uses the browser&#39;s locale; the issue asks for ISO 8601 in every export"),
        ("14:11", "edit", "Changed <code class='wf-mono'>src/export/format.ts</code> (+12 −4)"),
        ("14:15", "running", "Running <code class='wf-mono'>npm run test:export</code> …")]


def runlive_page():
    rows = "".join(f'<li class="lv{" lv--now" if i == len(LIVE) - 1 else ""}"><span class="lv__t">{t}</span>{sm(g if g != "read" else "eye")}<span>{x}</span></li>' for i, (t, g, x) in enumerate(LIVE))
    live = wcard("Live", f'<ol class="lvs">{rows}</ol><p class="wf-sys__l">pi&#39;s own words and the tools it ran, as they happen. A viewer sees the steps and times, not the text.</p>',
                 end='<div class="seg" role="group" aria-label="Scrolling"><button aria-pressed="true">Follow</button><button aria-pressed="false">Hold</button></div>', id_="p-wrl-live")
    prog = wcard("Progress", steps_list(STEPS_WEB, 2) + '<p class="wf-sys__l">The steps frontend-fix declares (#1355). 14m so far; the last run of this skill took 22m.</p>', sub="step 3 of 5", id_="p-wrl-progress")
    steer = wcard("Message pi", f"""<textarea class="wf-compose__t wf-box" rows="3" aria-label="Message pi">Keep the old format behind a setting for one release.</textarea>
  <div class="tk__acts">{btn("Send", "primary", "steer")}<span class="muted">pi reads it before its next step. A message cannot change what the job may do.</span></div>""", id_="p-wrl-steer")
    side = f"""<aside class="wf-card wf-side2" id="p-wrl-facts" data-panel aria-label="Attempt gh-8d14">
  {props([("Task", '<a class="link" href="#">web#520</a> Date format for exports'), ("Started by", '<a class="link" href="#">Fix frontend issues</a>'),
          ("Machine", "mini1, local · 2 of 4 slots busy"), ("Model", code("gpt-6.2-sol") + " on ChatGPT Pro, drawn from strong (29%)"), ("Started", "14m ago"), ("Limit", "no dollars on a plan; up to $20.00 at list price, said when the run ends")])}
  <div class="tk__acts">{btn("Open a terminal", "", "terminal")}<span class="muted">operators; attaches to this attempt on mini1</span></div>
  {fold("Or follow it from your own pi", code("pi-dispatch chat gh-8d14"), sub="")}
  {fold("Under the hood", props([("Session", code("pi/issue-520")), ("Loaded", "2 skills, 1 MCP server"), ("Image", code("pi-job 5.6.1"))]), sub="session, loaded")}
</aside>"""
    tiles = "".join([
        state_tile("fix", "Could not start", "No machine has the label <code class='wf-mono'>big-disk</code>. Nothing ran and nothing was spent.", btn("Change the labels", "", "edit")),
        state_tile("ask", "Needs you", "pi asks: &#34;Keep the old date format for API clients?&#34; The question leads the page; the answer box is under it.", btn("Answer", "primary")),
        state_tile(None, "Recovering", "mini2 restarted mid-run. Attempt 2 goes on from checkpoint 3 of 4; nothing is spent twice.", '<a class="link" href="#">Both attempts</a>'),
        state_tile(None, "In a sandbox", "It ran in OpenShell on mini2. The cost is a floor until the sandbox reports its last tokens.", ""),
        state_tile(None, "Waiting for a lock", "staging-stack is held by gh-9a41, web#540&#39;s deploy, since 09:43. First in line; gives up in 1h 22m. It holds no project slot.", '<a class="link" href="#">Locks</a>'),
        state_tile("ready", "Ended, workspace kept", "Its workspace stays until 18:00. Open a shell on it in your own terminal.", btn("Open a shell", "", "terminal")),
        state_tile("ready", "At the merge gate", "Class normal. Checks at 4f2a1c0: 3 of 3 passed, review approved. Its grant is in shadow, so merging is yours.", btn("Merge on GitHub", "primary", "pr") + btn("Run again", "ghost", "rerun")),
    ])
    asked = dict(T["you"][0], details=[], links=[], checked=[])
    answer = f"""<div class="wf-cols wf-cols--task"><div class="wf-stack">{wcard("When it needs you", need(asked, "full") + note("The same request as on its task (WorkTask), and the same preview. Its details, links, the council&#39;s votes and pi-dispatch&#39;s checks follow here too, under the choices."), id_="p-wrl-answer", sub="the page of gh-2f6a")}</div>
  <div class="wf-stack">{wcard("Send answer opens its preview", answer_bar() + fold("Or answer from your own pi", f'<p class="wf-sys__l">{code("pi-dispatch chat gh-2f6a")} on a machine that keeps its session.</p>'), id_="p-wrl-confirm")}</div></div>"""
    states = wcard("This page in its other states", f'<div class="stts">{tiles}</div><p class="wf-sys__l">Same page, same place: the state leads in one sentence with its one action; the rest stays where it is above.</p>', id_="p-wrl-states")
    inner = (head("Date format for exports", f'<span class="tk__ref">web#520</span> attempt gh-8d14 · {badge("running", "Working")} · Change the code, step 3 of 5',
                  end=btn("Cancel", "ghost", "cancel")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{prog}{live}{steer}</div>{side}</div>' + answer + states)
    return wshell("Runs", ["System", "Runs", "gh-8d14"], inner)


# ---------------------------------------------------------------- WorkHost
def host_page():
    state = wcard("Now", say("<b>Its network proxy has been down since 14:02.</b> Jobs that need the network are refused before they spend, and not retried: billing#260 was refused.", "attention", "fix") +
                  f"""<div class="tk__acts">{btn("Start the proxy", "primary", "play")}{btn("Check again", "", "doctor")}<a class="link" href="#">What the doctor saw</a></div>
  <p class="wf-sys__l">Start the proxy goes to build3&#39;s worker as a request: sent, taken, done, or refused with its reason (#1293). Once it answers, Run again on billing#260.</p>
  {fold("Or on build3 itself", f'<p class="wf-sys__l">{code("systemctl --user restart pi-dispatch-egress-proxy.service")} A restart cuts the tunnels of running jobs.</p>', sub="")}""", id_="p-who-now")
    jobs = wcard("Jobs on build3", wt([("", False), ("Task", False), ("Attempt", False), ("State", False), ("For", True)], [
        [mark(None), '<a class="link" href="#">api#147</a> Cursor pagination', code("gh-91c3"), badge("running", "Working"), "22m"],
        [mark("fix"), '<a class="link" href="#">billing#260</a> Round refunds to the cent', code("gh-e9a0"), badge("refused", "Refused: proxy down"), "9m"],
        [mark(None), '<a class="link" href="#">api#163</a> Retry exports on HTTP 429', "", badge("held", "In line"), "4m"]]), id_="p-who-jobs")
    slots = wcard("Room", stats([("Slots", "1 of 3", "busy; 1 held for billing#260"), ("Memory", "9 GiB", "promised of a 24 GiB budget"), ("CPU", "5 cores", "promised of 12")]), id_="p-who-room")
    venues = wcard("Where jobs run here", wt([("Venue", False), ("Declares", False), ("Serves", False), ("Checked", False)], [
        ["<b>podman</b>, rootless", "no host network, a fresh container a job", "forge jobs", "2m ago"],
        ["<b>local</b>", "the host itself", "nothing: off on build3", ""],
        ["<b>openshell</b>", "a sandbox with its own policy", "not installed here; on mini2", ""]]) +
                    '<p class="wf-sys__l">What a venue declares is checked, not promised. Compare all venues under Fleet.</p>', id_="p-who-venues")
    week = wcard("Last 7 days", stats([("Attempts", "61", ""), ("Failed", "3", "2 on the proxy today", "attention"), ("Refused here", "2", "the proxy, today"), ("Wait for a slot", "40s", "median")]), id_="p-who-week")
    labels = wcard("Labels and versions", props([("Labels", '<span class="lbl">arch:amd64</span> <span class="lbl">big-disk</span> <a class="link" href="#">Edit</a>'),
                                                 ("pi-dispatch", "5.6.1"), ("pi", "1.8.0, pinned"), ("Job image", code("pi-job 5.6.1"))]), id_="p-who-labels")
    doc = wcard("Doctor", f'<ul class="wf-next">{"".join(f"<li>{mark(m)}<span><b>{t}</b><small>{d}</small></span></li>" for m, t, d in [("fix", "Network proxy", "no answer on 127.0.0.1:3128 since 14:02"), (None, "podman", "5.2, rootless, ok"), (None, "Time zone", "Europe/Amsterdam, as the others"), (None, "Clock", "in sync")])}</ul>',
                sub="ran 2m ago", id_="p-who-doctor")
    inner = (head("build3", "Linux build box, 12 cores, 24 GiB · podman · pi-dispatch 5.6.1",
                  end=btn("Run the doctor", "", "doctor") + btn("Pause its own queue", "", "pause")) + views(["Overview", "Settings"], "Overview", "Machine views") +
             f'<div class="wf-cols"><div class="wf-stack">{state}{jobs}{venues}</div><div class="wf-stack">{slots}{week}{labels}{doc}</div></div>')
    return wshell("Fleet", ["System", "Fleet", "build3"], inner)


# ---------------------------------------------------------------- WorkAutomationEdit
def autoedit_page():
    sentence = wcard("In a sentence", f"""<textarea class="wf-compose__t wf-box" rows="2" aria-label="The automation in a sentence">When an issue in billing gets the label pi:fix, fix it with billing&#39;s fix skill and open a pull request. Review it with house-review.</textarea>
  <p class="wf-hint">{pi_avatar("sm")} pi filled the fields below from this sentence. Change either; they stay in step.</p>""", id_="p-wae-sentence")
    kinds = '<div class="seg ae-kinds" role="group" aria-label="Starts"><button aria-pressed="true">When something happens on the forge</button><button aria-pressed="false">On a schedule</button><button aria-pressed="false">Always on</button><button aria-pressed="false">Watch something</button></div>'
    start = wcard("Starts when", kinds + props([("Project", ptag("billing") + " acme/billing on GitHub"), ("Event", "an issue gets a label"), ("Label", code("pi:fix")),
                                                ("Who may start it", "people with write access to acme/billing")]) +
                  '<p class="wf-sys__l">On GitLab the same automation watches merge requests; on Forgejo and Azure DevOps, pull requests. The form uses each forge&#39;s own words.</p>', id_="p-wae-start")
    lim = lambda name, v: (f'<span class="ae-lim"><input class="wf-box wf-box--sm" type="text" aria-label="{name}" value="{v}">'
                           f'<label class="wf-check"><input type="checkbox"> No limit</label></span>')
    runs = wcard("Runs", props([("Skill", "fix, from acme/billing, declares 3 steps"),
                                ("Model", '<div class="seg" role="group" aria-label="Model"><button aria-pressed="false">One model</button><button aria-pressed="false">In order</button><button aria-pressed="true">Drawn from a pool</button></div>'),
                                ("Pool", "strong: " + pool_shares("strong") + " " + btn("Change", "ghost", "edit")),
                                ("On OpenRouter", lim("Dollars a run on OpenRouter", "$2.00") + '<small class="ae-why">a pool with OpenRouter in it needs this today (#1456)</small>'),
                                ("On a plan", lim("List price a run on a plan", "$20.00") + '<small class="ae-why">no dollars are billed; this stops a run that would use a plan up</small>'),
                                ("Turns", lim("Turns a run", "60") + '<small class="ae-why">No limit needs #1456; idle and stall limits still stop a run that does nothing</small>'),
                                ("Machines", 'with the label <span class="lbl">arch:amd64</span>'), ("At a time", "3"), ("One at a time with", "no lock " + btn("Add a lock", "ghost", "plus"))]), id_="p-wae-runs")
    chain = "".join(f'<li class="ae-st{" ae-st--off" if not on else ""}"><span class="wf-sw{" wf-sw--on" if on else ""}" role="switch" aria-checked="{"true" if on else "false"}"></span><span><b>{n}</b><small>{d}</small></span></li>'
                    for n, d, on in [("Plan", "split a big issue into tasks first", False), ("Build", "the fix skill", True), ("Checks", "the repository&#39;s CI must pass", True),
                                     ("Review", "house-review, a different model", True), ("Repair", "fix failed checks and conflicts itself, up to 3 tries", True), ("Land", "a person merges", True)])
    chain_card = wcard("Its chain (#1310)", f'<ul class="ae-sts">{chain}</ul>', id_="p-wae-chain")
    box = lambda v, name, kind="text": f'<input class="wf-box wf-box--sm" type="{kind}" aria-label="{name}" value="{v}">'
    stops = "".join(f"<li><b>{a}</b> {b}</li>" for a, b, _ in FOLLOW_STOPS)
    follow = wcard("Change follow-ups (#1309)", say("When a pull request it opened goes red or stops merging, pi goes back to it in the same session, then hands it to you.") +
                   """<div class="tk__acts"><div class="seg" role="group" aria-label="Follow-ups"><label><input type="radio" name="follow" checked>On</label><label><input type="radio" name="follow">Shadow</label><label><input type="radio" name="follow">Off</label></div>
  <label class="wf-check"><input type="checkbox" checked> Failed checks</label><label class="wf-check"><input type="checkbox" checked> Merge conflicts</label></div>""" +
                   props([("Tries a pull request", box("3", "Tries a pull request", "number")), ("Each may cost, on OpenRouter", '<input class="wf-box wf-box--sm" type="text" aria-label="Each may cost, on OpenRouter" placeholder="$2.00, the automation&#39;s">'), ("One task in all", box("$6.00", "One task in all")), ("Its session", "kept, which follow-ups need")]) +
                   fold("When it stops and comes to you", f'<ul class="ny__list">{stops}</ul>', sub="4 reasons") +
                   fold("The preview, when only this changes", confirm("paid", "Turn follow-ups on for Fix billing issues", [
                       "From shadow to on, for failed checks and merge conflicts, at most 3 tries a pull request",
                       "In shadow it would have sent 3 this week: 2 for failed checks, 1 for a conflict",
                       "For pull requests looked at from now on. Audited as trigger-edit, with your name"], "Back to shadow", "Turn follow-ups on",
                       extra='<p class="confirm__note">A follow-up goes on with the model its task drew. On OpenRouter each holds 1 job slot and up to $2.00 before its first token, in each dollar window that applies, at most $6.00 paid for 3 tries a pull request; a start lost to a crash may cost that again. On a plan it bills nothing and counts against the plan, up to $20.00 at list price each.</p>'), sub="on an automation you have") +
                   note("On unless the project opts out. On GitLab and Azure DevOps it stays in shadow for now (#1250, #1253)."), id_="p-wae-follow")
    council = wcard("When it asks", """<ul class="setl"><li class="setr"><span><b>billing&#39;s council looks first</b><small>it votes on this automation&#39;s requests with named choices before they reach you</small></span><span class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="The council looks first"></span></li></ul>""" +
                    note("Off: every request of this automation comes straight to you. What the council may decide is the project&#39;s, under its Settings (#1242)."), id_="p-wae-council")
    get = wcard("What its jobs get", props([("Secrets", "the bundle " + code("billing-test") + ": 3 names"), ("May reach", "everyone&#39;s and billing&#39;s lists, and " + code("api.stripe.com") + " " + btn("Change", "ghost", "edit")), ("Tools", "none beyond the skill&#39;s")]) +
                say("<b>No write key for Stripe.</b> The bundle billing-test holds read keys only. A person adds a write key to it on Secrets, after a preview.", "", "fix"), id_="p-wae-get")
    diff = """<span class="ae-add">+ { "on": { "type": "label", "any": ["pi:fix"] },
+   "run": { "kind": "github", "flow": "fix",
+            "modelSelection": { "strategy": "random",
+              "candidates": [ the 4 of strong ],
+              "weights": { "claude-sonnet-5-5": 3, "gpt-6.2-sol": 2 } },
+            "maxCostUsd": "2.00", "maxSubscriptionUsd": "20.00",
+            "secretBundle": "billing-test",
+            "resume": true, "followUp": { "mode": "on",
+              "on": ["checks", "conflict"], "maxTries": 3,
+              "maxItemUsd": "6.00" } } }</span>
The review (#1310) and machine labels (#1321) add their fields
when those issues land."""
    preview = f"""<aside class="wf-card wf-side2" id="p-wae-preview" data-panel aria-label="The change">
  <div class="wf-panel__top"><b>The change</b><span class="muted">triggers.json on mini1</span></div>
  {yaml_block(diff, "Lines added to triggers.json")}
  {nexts([("plus", "1 automation added", "in billing; nothing else changes"), ("info", "Writes to Stripe: none", "the bundle holds read keys only"), ("rerun", "Follow-ups on", "up to 3 more jobs a pull request, on the model each task drew"), ("audit", "Saved with your name", "in the audit log")])}
  <div class="tk__acts">{btn("Cancel", "ghost")}{btn("Save automation", "primary", "done", sm=False)}</div>
</aside>"""
    inner = (head("New automation", "Say it in a sentence; pi fills the fields; you see the change before it is saved.") +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{sentence}{start}{runs}{chain_card}{follow}{council}{get}</div>{preview}</div>')
    return wshell("Automations", ["Automations", "New automation"], inner)


# ---------------------------------------------------------------- WorkRoadmap
RM = {"Now": [("api#147", "Cursor pagination", "running", "Working"), ("api#131", "Export limit: per key or per account?", "parked", "Needs you"), ("api#160", "Export filters, in the API", "attention", "In review")],
      "Next": [("api#163", "Retry exports on HTTP 429", "idle", "In line"), ("api#170", "Refund events in exports", "idle", "Not started")],
      "Later": [("api#175", "A read-only GraphQL API", "idle", "Not started"), ("api#180", "Export the audit log", "idle", "Not started")]}


def roadmap_page():
    goal = wcard("Goal: the billing launch, 15 Jan", f"""<div class="pbar" role="img" aria-label="62% done"><span class="pbar__f pb62"></span></div>
  <p class="wf-sys__l">14 of 22 tasks merged; 7 days of slack. On its path: api#131 (needs you), api#140, then billing#270.</p>""", id_="p-wrm-goal", end='<a class="link" href="#">Edit goals</a>')
    cols = ""
    for lane, items in RM.items():
        it = "".join(f'<li><span class="tk__ref">{r}</span><b>{t}</b>{badge({"running": "running", "parked": "awaiting", "attention": "attention", "idle": "held"}[tone], w)}</li>' for r, t, tone, w in items)
        cols += f'<section class="rm"><h3 class="wf-h3">{lane}</h3><ul>{it}</ul></section>'
    lanes = wcard("Now, Next, Later", f'<div class="rms">{cols}</div>', id_="p-wrm-lanes", sub="kept by the api roadmap automation")
    changed = wcard("What changed this morning, and why", nexts([("flag", "api#163 moved to Next", "api#147 frees its slot by Friday; undo"),
                                                                  ("flag", "api#170 added to Next", "billing#261 needs refund events; undo"),
                                                                  ("info", "api#175 stays in Later", "no goal needs it before 15 Jan")]), id_="p-wrm-changed")
    wait = wcard("Waiting for you", nexts([("parked", "Answer api#131", "per API key or per account; it blocks the launch path"),
                                            ("shield", "Approve moving api#170 into Now", 'the roadmap may move items into Next alone, not into Now; api&#39;s council is in shadow and would apply it, 3 of 3. <a class="link" href="#">The council&#39;s own page</a>'),
                                            ("attention", "Flagged by the council: drop api#175", 'the maintainer of api&#39;s council flagged it: its text tries to steer whoever reads it. The flow&#39;s reason is left out. <a class="link" href="#">The council&#39;s own page</a>')]), id_="p-wrm-waiting")
    tl = wcard("Timeline: what waits on what", work_gantt(WORK_API_ROWS, "wrm-gt", "api's roadmap to the billing launch") +
               '<p class="wf-sys__l">Forecasts from the last 30 days of each kind of task. The path to 15 Jan runs api#131 (needs you), api#140, billing#270; answering api#131 frees it.</p>',
               id_="p-wrm-timeline", end='<div class="seg" role="group" aria-label="Range"><button aria-pressed="false">2 weeks</button><button aria-pressed="true">To the goal</button></div>')
    keep = wcard("How this roadmap is kept", '<div class="seg" role="group" aria-label="Mode"><button aria-pressed="false">Off</button><button aria-pressed="false">Advise</button><button aria-pressed="true">Keep</button><button aria-pressed="false">Drive</button></div>' +
                 props([("Keep", "pi orders Next and Later, with a reason each; moves into Now wait for you"), ("Limits", "at most 3 moves an update, $0.40 an update"),
                        ("Runs", "every day at 06:00, and 15 minutes after a failed or parked run, or an item closed or merged on the forge"), ("Pinned issue", "one issue the flow writes after each update; pi-dispatch records what the flow says and never reads it back")]) +
                 say("<b>Drive, in shadow:</b> it would have started api#163 on 3 Dec and api#170 on 5 Dec; you started both the same day.", "", None), id_="p-wrm-keep",
                 end='<a class="link" href="#">Last update</a>')
    tabs = views(PROJECT_VIEWS, "Roadmap", "Project views")
    inner = (head("api", f'{ptag("api")} acme/api, acme/api-docs · the roadmap', end=btn("Update now", "", "rerun")) + tabs +
             f'<div class="wf-cols"><div class="wf-stack">{goal}{lanes}</div><div class="wf-stack">{wait}{changed}{keep}</div></div>' + tl)
    return wshell("Projects", ["Projects", "api", "Roadmap"], inner)


# ---------------------------------------------------------------- WorkSignIn
def signin_page():
    card = f"""<section class="si__card" id="p-wsi-card" data-panel aria-label="Sign in">
  <div class="si__logo"><span class="brandpill__m">pi</span><b>pi-dispatch</b></div>
  <h1>Sign in to acme&#39;s pi-dispatch</h1>
  {btn("Sign in on this computer", "primary", "key", sm=False)}
  <p class="wf-hint">Approve it in the terminal where pi-dispatch runs.</p>
  <div class="si__or"><span>or type the sign-in code from your terminal</span></div>
  <div class="si__code" aria-label="Sign-in code">{"".join('<span class="si__d"></span>' for _ in range(6))}</div>
  {fold("Paste a console token", '<input class="wf-box si__in" aria-label="Console token" value="">', sub="")}
  <label class="wf-check"><input type="checkbox" checked> Remember this browser</label>
  <p class="wf-hint">No code yet? Run {code("pi-dispatch console")} on the host.</p>
</section>"""
    tiles = "".join([
        state_tile("ready", "A one-time link", "Opened from the terminal: you are signed in once, and the link is spent.", ""),
        state_tile(None, "As a viewer", "You see where work is and what it delivered, not titles or text, and nothing changes. Ask an operator for more.", ""),
        state_tile("fix", "Read-only console", "The host&#39;s files are read-only, so nothing can be saved. The page says which file and who can change it.", ""),
        state_tile(None, "Restart needed", "A setting changed that the console reads at start. The worker on mini1 restarts it (#1293); running jobs keep running.", btn("Restart the console", "")),
        state_tile("fix", "This page does not exist", "404, in the shell with the sidebar: the link is old or mistyped. Go to Home or search.", btn("Home", "")),
        state_tile("fix", "503", "The console cannot use its tokens file. No navigation: the page says what to fix on mini1.", ""),
    ])
    states = wcard("Access and error pages", f'<div class="stts stts--2">{tiles}</div><p class="wf-sys__l">404 keeps the sidebar; 421, 500 and 503 show no navigation. Each says in one sentence what went wrong and how to get back, never raw JSON.</p>', id_="p-wsi-states")
    browsers = wcard("Remembered browsers", wt([("Browser", False), ("Person", False), ("Last seen", False), ("", False)], [
        ["Firefox on a Mac, this browser", "ops", "now", ""], ["Chrome on Windows", "sam", "2h ago", btn("Forget", "ghost")], ["Safari on an iPad", "ops", "6 Dec", btn("Forget", "ghost")]]) +
        f'<div class="tk__acts">{btn("Sign everyone out", "", "logout")}<span class="muted">Shows who is signed out first.</span></div>', id_="p-wsi-browsers")
    return f"""<a class="skip" href="#main">Skip to content</a>
<main id="main" class="si">
  {card}
  <div class="wf-stack si__side">{states}{browsers}</div>
</main>"""


# ---------------------------------------------------------------- WorkSecurity
def security_page():
    secrets = wcard("Secrets", say("Names and states, never values. A value stays where it is declared: a file on the host or a resolver like 1Password.") +
                    say("<b>1Password on build3 is not signed in.</b> Jobs there that need billing-test wait.", "attention", "fix") +
                    wt([("", False), ("Name", False), ("Kind", False), ("Used by", False), ("Last read", False)], [
                        [mark("fix"), code("billing-test"), "a bundle of 3 names", "Fix billing issues", "build3: failed 14:05"],
                        [mark(None), code("web-e2e"), "a bundle of 2 names", "Fix frontend issues", "12m ago"],
                        [mark(None), code("anthropic"), "a model key", "the relay on each host, never a job", "1m ago"],
                        [mark(None), code("stripe-live"), "a profile", "no automation: refused to jobs", "never"]]), id_="p-wse-secrets")
    access = wcard("Access", wt([("Who", False), ("Role", False), ("Last used", False), ("", False)], [
        [person("op") + " ops", "operator", "now", ""], [person("sa") + " sam", "operator", "2h ago", btn("Rotate", "ghost", "rerun") + btn("Revoke", "ghost", "cancel")],
        [person("le") + " lee", "viewer", "yesterday", btn("Revoke", "ghost", "cancel")],
        [code("ci-agent"), "agent", "14:12, 3 writes today", btn("Rotate", "ghost", "rerun") + btn("Revoke", "ghost", "cancel")]]) +
        '<p class="wf-sys__l">An operator changes things; a viewer sees where work is and what it delivered, not titles or text; an agent token acts only where the action rules let it. Rotate gives a new secret; Revoke ends access at once and signs out its browsers.</p>', id_="p-wse-access",
        end=btn("Add a token", "", "plus"))
    agents = wcard("What agent tokens may do", wt([("Setting", False), ("Now", False), ("", False)], [
        ["Folders an agent may run a task in", code("/srv/work") + " " + code("/srv/site"), btn("Change", "ghost", "edit")],
        ["Tasks an agent may start an hour", "6", btn("Change", "ghost", "edit")],
        ["Writes from a headless session", "off", btn("Change", "ghost", "edit")]]) +
        '<p class="wf-sys__l">A person only, with a preview and Confirm; never an agent token. Adding a folder or raising the hourly count shows as a widening on its own line. Owner, 10 Dec.</p>', id_="p-wse-agents")
    updates = wcard("Updates", say("<b>pi 1.9.0 is out, and pi-dispatch&#39;s checks on it fail.</b> Jobs stay on 1.8.0 until the bump is green and released.", "attention", "fix") +
        wt([("What jobs run", False), ("Pinned", False), ("Newest", False), ("", False)], [
        ["pi, in every job", "1.8.0", "1.9.0", '<a class="link" href="#">The bump pull request</a>'],
        ["pi-lint extension", "1.4.2", "1.4.3", "canary completed, read the run: gh-c0a7, $0.19 " + btn("Adopt", "")],
        ["pi-test-runner extension", "0.9.0", "0.10.0", btn("Run a canary", "", "play")],
        ["pi on mini2, the host&#39;s own", "1.7.2", "1.8.0", btn("Update pi on mini2", "", "rerun")]]) +
        '<p class="wf-sys__l">Adopt shows each host&#39;s change, with Undo; an offline host adopts when it returns. pi on each host: mini2 has 1.7.2; Update pi on mini2 runs the update there, after a preview. Jobs never update anything.</p>', id_="p-wse-updates")
    audit = wcard("Audit log", say("The chain holds: 4,812 rows, each holding the hash of the one before. An edit shows; it is not prevented.", "ok") +
                  wt([("When", False), ("Who", False), ("What", False)], [
                      ["14:20", "ops", "saved the automation Fix billing issues"], ["14:05", "ops", "paused pi-jobs@mini2"],
                      ["13:58", "sam", "signed in from Chrome on Windows"], ["13:40", "ops", "adopted pi 1.8.0 on build3"]]), id_="p-wse-audit",
                  end='<a class="link" href="#">Export</a>')
    inner = (head("Settings", "Secrets, who has access, what is updated, and every write.") +
             f'<div class="st">{setnav("Secrets")}<div class="wf-stack">{secrets}{access}{agents}{updates}{audit}</div></div>')
    return wshell("Settings", ["System", "Settings", "Secrets and access"], inner)


# ---------------------------------------------------------------- WorkZeroTouch (#1314)
def zerotouch_page():
    nums = stats([("Touches per 10 attempts", "1.8", "was 2.6 a month ago", "ok"), ("Attempts with no person", "71%", "of 214"),
                  ("Questions", "14", "6 of them the same one", "attention"), ("Approvals", "6", "limit raises, mostly")], id_="p-wzt-numbers")
    proj = wcard("By project", wt([("Project", False), ("Attempts", True), ("Touched", True), ("Most often", False)], [
        [ptag("api"), "81", "29%", "which test command to run"], [ptag("web"), "64", "22%", "a limit raise for browser tests"],
        [ptag("billing"), "38", "34%", "a setup problem on build3"], [ptag("docs"), "19", "11%", "where a page should live"], [ptag("ops"), "12", "0%", "none"]]), id_="p-wzt-projects")
    asks = wcard("A question runs keep asking", f"""{say("<b>Export tests command</b>, a group sam named: 6 runs this week in api, in 6 different tasks.", "", "ask")}
  <h4 class="wf-h4">Drafted by run gh-d3a1, for Fix api issues&#39; instructions</h4>
  {yaml_block("Run the export tests with npm run test:export.\nnpm test skips them: they need the EXPORT_DB fixture.", "Drafted sentence")}
  {props([("Room left", "1,412 of 2,000 characters"), ("Tried on", "5 kept runs: 4 completed without asking, 1 asked the same group; $0.82 against $0.95")])}
  <div class="tk__acts">{btn("Add to instructions", "primary", "done")}{btn("Edit first", "", "edit")}{btn("Try on kept runs", "", "play")}</div>
  <p class="wf-sys__l">Groups show a name, counts and run links, never the question text. The draft was a paid job, $0.04. A replay holds every other start while it runs.</p>""", id_="p-wzt-asks")
    fixed = wcard("Fixes and how they do", nexts([("done", "web: where the screenshots go", "helping: 0.31 asks a run before, 0.04 since 2 Dec"),
                                              ("clock", "billing: refund test limit", "observing: 4 of 10 runs so far"),
                                              ("attention", "api: staging URL", "no change: 0.12 before, 0.11 since · Undo")]), id_="p-wzt-fixed")
    rules = wcard("What counts as a touch", nexts([("parked", "A question or an approval", "answered from a draft still counts"), ("refused", "A failure a person restarts", ""),
                                                   ("info", "Not a touch", "a merge (always a person&#39;s), a review you asked for")]), id_="p-wzt-rules")
    inner = (head("Runs", "Every attempt, what it delivered, and how often it needed a person.") + subtabs(RUNS_TABS_W, "Zero touch", "Runs views") + nums +
             f'<div class="wf-cols"><div class="wf-stack">{asks}{proj}</div><div class="wf-stack">{fixed}{rules}</div></div>')
    return wshell("Runs", ["System", "Runs", "Zero touch"], inner)


# ---------------------------------------------------------------- WorkKnowledge (#1317)
def knowledge_page():
    ans = wcard("Standing answers", wt([("", False), ("Question", False), ("Answer", False), ("Source", False), ("Used", True)], [
        [mark(None), "Which command runs the export tests?", code("npm run test:export"), "package.json at 4b7d0e2", "6"],
        [mark("fix"), "Where do API changes get documented?", "acme/api-docs, docs/changes.md", "re-confirm: README.md changed 2 days ago", "3"],
        [mark(None), "Per API key or per account?", "per API key", "sam in api#131", "2"],
        [mark(None), "Which Node version?", "22, from .nvmrc", ".nvmrc at 4b7d0e2", "11"]]) +
        '<p class="wf-sys__l">Each answer names its source. When the source changes on the default branch, the answer waits for a person to re-confirm it. Jobs get answers as data, never as instructions.</p>',
        id_="p-wk-answers", end=btn("Add an answer", "", "plus"))
    prop = wcard("Proposed by pi", f"""{say("From attempt gh-a40b on api#158: &#34;Seed the export fixture with <code class='wf-mono'>npm run seed:export</code> before the tests.&#34;")}
  {props([("Its source", "the attempt&#39;s step 2 and scripts/seed.ts line 4"), ("Would answer", "2 questions asked this month")])}
  <div class="tk__acts">{btn("Adopt", "primary", "done")}{btn("Edit, then adopt", "", "edit")}{btn("Dismiss", "ghost")}</div>""", id_="p-wk-proposed")
    recon = wcard("To re-confirm", nexts([("attention", "Where do API changes get documented?", "its source changed: README.md, 2 days ago"), ("clock", "Staging URL", "its review date passed: set to 90 days when ops adopted it")]) +
                  f'<div class="tk__acts">{btn("Re-confirm", "primary", "done")}{btn("Edit", "", "edit")}</div><p class="wf-sys__l">A stale answer is held back from drafts and the council until a person re-confirms it.</p>',
                  id_="p-wk-reconfirm")
    tabs = views(PROJECT_VIEWS, "Knowledge", "Project views")
    inner = (head("api", f'{ptag("api")} what api knows: 4 standing answers, 1 proposed') + tabs +
             f'<div class="wf-cols"><div class="wf-stack">{ans}</div><div class="wf-stack">{prop}{recon}</div></div>')
    return wshell("Projects", ["Projects", "api", "Knowledge"], inner)


# ---------------------------------------------------------------- WorkViews (#1328)
def views_page():
    rows = [["api", '<a class="link" href="#">api#160</a> Export filters', badge("attention", "In review"), "PR #168", "3 of 3"],
            ["web", '<a class="link" href="#">web#527</a> Filter controls', badge("running", "Working"), "", ""],
            ["web", '<a class="link" href="#">web#520</a> Date format', badge("running", "Working"), "", ""],
            ["billing", '<a class="link" href="#">billing#261</a> Usage metering', badge("running", "Working"), "", ""],
            ["docs", '<a class="link" href="#">docs#91</a> Document export filters', badge("held", "In line"), "", ""]]
    view = wcard("Exports migration", wt([("Repository", False), ("Task", False), ("Lane", False), ("Pull request", False), ("Checks", False)], rows),
                 sub="made by sam, 2 Dec", id_="p-wv-view", end='<a class="link" href="#">Back to the default view</a>')
    shape = f"""<aside class="wf-card wf-side2" id="p-wv-shape" data-panel aria-label="This view's shape">
  <div class="wf-panel__top"><b>Shape</b></div>
  <div class="seg" role="group" aria-label="Shape"><button aria-pressed="false">Board</button><button aria-pressed="true">Table</button><button aria-pressed="false">Timeline</button><button aria-pressed="false">Matrix</button><button aria-pressed="false">Counts</button></div>
  {props([("Source", "work: what pi-dispatch records for each task"), ("Filter", "trigger is " + code("migrate-exports")), ("Columns", "repository, task, lane, pull request, checks"), ("Sorted by", "since, newest first"), ("Limit", "100; the rest behind More"), ("Seen by", "operators; viewers see the layout without titles")])}
  <p class="wf-hint">Only fields the source declares. A label or milestone is refused at save, with its name.</p>
  <p class="wf-hint">Drawn from pi-dispatch&#39;s own records. No outside query runs.</p>
  <div class="tk__acts">{btn("Save view", "primary")}</div>
</aside>"""
    prop = wcard("pi proposes a view", f"""{say("A matrix of repositories by lane, to see which part of the migration lags. From run gh-77c1.")}
  <div class="vw-frame" role="img" aria-label="The proposed matrix, drawn from its spec"><span>api</span><i class="vw-c vw-c--3"></i><i class="vw-c vw-c--3"></i><i class="vw-c vw-c--2"></i><span>web</span><i class="vw-c vw-c--2"></i><i class="vw-c vw-c--1"></i><i class="vw-c"></i><span>billing</span><i class="vw-c vw-c--1"></i><i class="vw-c"></i><i class="vw-c"></i></div>
  <p class="wf-sys__l">A proposal is a spec only, drawn with the console&#39;s own kit. No agent markup is rendered. 20 kept, for 30 days.</p>
  <div class="tk__acts">{btn("Adopt", "")}{btn("Dismiss", "ghost")}</div>""", id_="p-wv-proposed")
    tabs = views(PROJECT_VIEWS, "Exports migration", "Project views")
    inner = (head("api", f'{ptag("api")} a view the project made', end=btn("New view", "", "plus")) + tabs +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{view}{prop}</div>{shape}</div>')
    return wshell("Projects", ["Projects", "api", "Exports migration"], inner)


# ---------------------------------------------------------------- WorkIntegrations (#1323)
def integrations_page():
    diff = """mcp.integrations.json
<span class="ae-add">+ linear        mcp.linear.app, ${LINEAR_READ_TOKEN}, read tools only
+ linear-write  mcp.linear.app, ${LINEAR_WRITE_TOKEN}, read and write tools</span>
egress-allowlist.conf, every host
<span class="ae-add">+ mcp.linear.app</span>"""
    dialog = f"""<div class="wf-dlg" role="dialog" aria-modal="true" aria-labelledby="wi-t" id="p-wi2-dialog" data-panel>
  <div class="wf-dlg__h"><h2 id="wi-t">Add Linear</h2><button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button></div>
  <div class="wf-dlg__cols">
    <section class="wf-dlg__in" aria-label="What it adds">
      {props([("Reads", "issues, projects, cycles"), ("Writes", "comments, issue state; never merge, approve, deploy or delete"),
              ("Its server", "Linear&#39;s, over HTTPS. Nothing is installed."), ("Two names", code("linear") + " reads; " + code("linear-write") + " also writes")])}
      <h4 class="wf-h4">Tokens to make at Linear</h4>
      {props([(code("LINEAR_READ_TOKEN"), "read scope"), (code("LINEAR_WRITE_TOKEN"), "write scope. Leave it out and linear-write stays refused.")])}
      <p class="wf-hint">Bind each in an automation&#39;s secrets (an op:// reference) or in PI_FORWARD_ENV. Values never pass through this page. <a class="link" href="#">How Linear makes a token</a></p>
    </section>
    <section class="wf-dlg__draft" aria-label="The change">
      <h3 class="wf-h3">The change</h3>
      {yaml_block(diff, "Lines added to the deployment files")}
      {nexts([("plug", "2 server names", "linear and linear-write"), ("globe", "A widening: jobs on every host may reach mcp.linear.app", "egress is per host, not per automation"),
              ("info", "No automation uses it yet", "turn it on from an automation&#39;s page"), ("audit", "Saved with your name", "with Undo; Remove later on Integrations")])}
    </section>
  </div>
  <div class="wf-dlg__f">{btn("Cancel", "ghost")}{btn("Add Linear", "primary", "done", sm=False)}</div>
</div>"""
    under = head("Settings", "Known outside tools, added in one Confirm.")
    inner = f'<div class="wf-under" aria-hidden="true">{under}</div><div class="wf-scrim">{dialog}</div>'
    return wshell("Settings", ["System", "Settings", "Integrations", "Add Linear"], inner)


# ---------------------------------------------------------------- WorkCredentials (#1311)
def credentials_page():
    relay = wcard("Model keys stay on the hosts", say("A job with an API key holds only a job token for the relay on its host, good while the job runs.") +
                  props([("Subscription sign-in", "the job holds a lease the host renews, 30 minutes at most"), ("A provider the relay does not serve", "the key is in the job, and its run says so")]) +
                  wt([("", False), ("Host", False), ("Relay", False), ("Jobs using it", True)], [
                      [mark(None), "build3", "answers, 1.8.0", "1"], [mark(None), "mini1", "answers, 1.8.0", "2"], [mark(None), "mini2", "answers, 1.7.2", "1"]]), id_="p-wcr-relay")
    forge = wcard("Forge tokens", wt([("Attempt", False), ("Repository", False), ("May", False), ("Ends", False)], [
        [code("gh-8d14"), "acme/web", "push a branch, open a pull request", "with the job"],
        [code("gh-3c90"), "acme/billing", "push a branch, open a pull request", "with the job"],
        [code("gh-4c2e"), "acme/web", "push a branch, open a pull request", "revoked 13:22, when it ended"],
        [code("gl-21a0"), "acme/infra, GitLab", "push a branch, open a merge request", "not revocable: ends at its set time"],
        [code("gh-e9a0"), "acme/billing", "none: it never started", "never issued"]]) +
        '<p class="wf-sys__l">A GitHub App token: one repository, one hour at most, revoked when the job ends. A personal token, gh, or a GitLab, Forgejo or Azure token cannot be revoked; the run says so.</p>', id_="p-wcr-forge")
    autos = wcard("What each automation&#39;s jobs hold", wt([("Automation", False), ("Model", False), ("Forge", False), ("Secrets", False), ("Agent", False)], [
        ["Fix frontend issues", "a relay token", "acme/web, 1h", code("web-e2e"), "pi 1.8.0"],
        ["Fix billing issues", "a relay token", "acme/billing, 1h", code("billing-test"), "pi 1.8.0"],
        ["Triage new api issues", "a relay token", "acme/api, read and label", "none", "pi 1.8.0"]]), id_="p-wcr-autos")
    log = wcard("Revoked today", nexts([("done", "11 at the end of their job", "all within 5s"), ("cancel", "1 early", "gh-7b21, cancelled by ops at 12:40"),
                                       ("info", "2 not revocable", "GitLab tokens; they end at their set time"), ("done", "0 revoke failed", "")]), id_="p-wcr-log")
    inner = (head("Settings", "What a job holds while it runs, and when it stops holding it.") +
             f'<div class="st">{setnav("What jobs hold")}<div class="wf-stack">{relay}{forge}{autos}{log}</div></div>')
    return wshell("Settings", ["System", "Settings", "What jobs hold"], inner)


# ---------------------------------------------------------------- WorkOutcomes (#1308, #1327)
def outcomes_page():
    ctl = ('<div class="oc-ctl"><div class="seg" role="group" aria-label="Window"><button aria-pressed="true">7 days</button><button aria-pressed="false">30 days</button><button aria-pressed="false">90 days</button></div>'
           '<div class="seg" role="group" aria-label="By"><button aria-pressed="true">Project</button><button aria-pressed="false">Repository</button><button aria-pressed="false">Automation</button><button aria-pressed="false">Skill</button><button aria-pressed="false">Model</button></div></div>')
    nums = stats([("Pull requests opened", "31", ""), ("Merged", "24", "3 closed unmerged, 4 open"), ("Merge share", "89%", "24 of 27 decided", "ok"),
                  ("First pass", "79%", "19 of 24 merged"), ("Time to merge", "3h", "median"), ("Cost a merged PR", "$1.31", "every run that names it")], id_="p-wo-numbers")
    nums2 = stats([("Merged with no touch", "17", "of 24: no person in any of its runs"), ("Completed with no change", "6", "4 from triage, as expected"),
                   ("Reverted", "1", "api#152", "attention"), ("Checks failed after merge", "0", "on main")])
    cover = '<p class="wf-sys__l oc-cover">Covers 2 Dec 14:00 to 9 Dec 14:00. 2 pull requests have runs past retention, so their numbers are partial, never zero. Viewers see every number: the records hold no text.</p>'
    by = wcard("By project", wt([("Project", False), ("Opened", True), ("Merged", True), ("Merge share", True), ("First pass", True), ("To merge", True), ("Cost a merged PR", True)], [
        [ptag("api"), "11", "8", "89%", "75%", "4h", "$1.20"], [ptag("web"), "12", "10", "91%", "80%", "2h", "$1.10"], [ptag("billing"), "5", "3", "75%", "67%", "6h", "$2.40"],
        [ptag("docs"), "3", "3", "100%", "100%", "1h", "$0.22"], [ptag("ops"), "0", "0", "none", "none", "", ""]]), id_="p-wo-by")
    rows = [[mark(None), '<a class="link" href="#">web#516</a> Sort exports by date', code("gh-4c2e"), "#523", "3 of 3 passed at the head", "approved", badge("ok", "Merged"), "stable in 6 days", "$1.04"],
            [mark("ready"), '<a class="link" href="#">api#160</a> Export filters', code("gh-5e7a"), "#168", "3 of 3 passed at the head", "approved", badge("ok", "Ready to merge"), "", "$1.90"],
            [mark("fix"), '<a class="link" href="#">api#152</a> Index for exports', code("gh-91aa"), "#159", "3 of 3 passed at the head", "approved", badge("failed", "Merged"), "reverted 7 Dec", "$0.80"],
            [mark(None), '<a class="link" href="#">web#521</a> Empty state for exports', code("gh-a40b"), "#529", "not read yet", "none yet", badge("attention", "Open"), "", "$0.55"],
            [mark(None), '<a class="link" href="#">docs#86</a> Export guide', code("gh-a2d8"), "#40", "could not be read", "none needed", badge("ok", "Merged"), "stable", "$0.22"]]
    lst = wcard("Each attempt, to its end", wt([("", False), ("Task", False), ("Attempt", False), ("Pull request", False), ("Checks", False), ("Review", False), ("Delivery", False), ("After the merge", False), ("Cost", True)], rows) +
                '<p class="wf-sys__l">&#34;Passed at the head&#34;, never &#34;verified&#34;: the tests are the repository&#39;s. Stable is 7 days after the merge with no revert and no failed checks on the merge commit.</p>', id_="p-wo-list")
    goals = wcard("Toward goals", f"""<div class="pbar" role="img" aria-label="64% of the launch merged"><span class="pbar__f pb62"></span></div>
  <p class="wf-sys__l"><b>Billing launch, 15 Jan</b>: 14 of 22 tasks merged. A merged task moves its roadmap item to Done by itself.</p>""", id_="p-wo-goals")
    learn = wcard("What it learned", f"""{say("Pull requests from Fix api issues that touched <code class='wf-mono'>db/migrations</code> were reverted twice this month.")}
  <p class="wf-sys__l">pi proposes: changes under db/migrations need a person&#39;s review before the merge gate. It applies to Fix api issues only.</p>
  <div class="tk__acts">{btn("Preview the change", "primary")}{btn("Not now", "ghost")}</div>""", id_="p-wo-learn")
    inner = (head("Runs", "Every attempt, what it delivered, and how often it needed a person.") + subtabs(RUNS_TABS_W, "Outcomes", "Runs views") + ctl + nums + nums2 + cover + lst +
             f'<div class="wf-cols"><div class="wf-stack">{by}{goals}</div><div class="wf-stack">{learn}</div></div>')
    return wshell("Runs", ["System", "Runs", "Outcomes"], inner)


# ---------------------------------------------------------------- WorkGoal (#1310)
PLAN = [("api", "Export filters in the API", "Fix api issues", "", "$2.00"), ("web", "Filter controls on the exports page", "Fix frontend issues", "after 1", "$2.00"),
        ("billing", "Billing exports use the filters", "Fix billing issues", "after 1", "$3.00"), ("docs", "Document export filters", "Fix docs typos", "after 1 and 2", "$0.50")]


def goal_page():
    plan = "".join(f"""<li class="gp"><span class="wf-n">{i + 1}</span><label class="wf-check"><input type="checkbox" checked aria-label="Include task {i + 1}"></label>
  <div class="gp__m"><span>{ptag(p)} <b>{t}</b></span><small>{a} · {lim} a run{(" · starts " + d) if d else " · starts now"}</small></div><a class="link" href="#">Edit</a></li>""" for i, (p, t, a, d, lim) in enumerate(PLAN))
    dialog = f"""<div class="wf-dlg" role="dialog" aria-modal="true" aria-labelledby="wg-t" id="p-wg-dialog" data-panel>
  <div class="wf-dlg__h"><h2 id="wg-t">New task</h2><div class="seg" role="group" aria-label="What to add"><button aria-pressed="false">One task</button><button aria-pressed="true">A goal, as several tasks</button></div><button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button></div>
  <div class="wf-dlg__cols">
    <section class="wf-dlg__in" aria-label="The goal">
      <h3 class="wf-h3">1 · The goal</h3>
      <textarea class="wf-compose__t wf-box" rows="4" aria-label="The goal">Customers can filter exports by date and status, in the API and on the page, before the billing launch.</textarea>
      <span class="wf-pick">{ic("flag", "ic ic--sm")}Goal <b>Billing launch, 15 Jan</b>{ic("chev", "ic ic--sm")}</span>
    </section>
    <section class="wf-dlg__draft" id="p-wg-plan" data-panel aria-label="pi's plan">
      <h3 class="wf-h3">2 · pi&#39;s plan {pi_avatar("sm")}</h3>
      <ol class="gps">{plan}</ol>
      <p class="wf-hint">4 issues on GitHub, in 4 repositories. Each says what it needs and when it is done.</p>
    </section>
  </div>
  <section class="wf-next2" id="p-wg-review" data-panel aria-label="Review">
    <h3 class="wf-h3">3 · Review and what happens</h3>
    <ul class="setl"><li class="setr"><span><b>An independent review on every pull request of this goal</b><small>house-review, on a different model from the one that wrote it</small></span><span class="wf-sw wf-sw--on" role="switch" aria-checked="true"></span></li></ul>
    <p class="wf-sys__l">Task 1 starts now. The others start when what they need is merged. Up to $7.50 in all; nothing is spent until a run reserves its limit.</p>
  </section>
  <div class="wf-dlg__f">{btn("Cancel", "ghost")}{btn("Only open the issues", "")}{btn("Create 4 tasks", "primary", "plus", sm=False)}</div>
</div>"""
    under = head("Tasks", "Everything pi works on, across 5 projects, by where it stands", end=btn("New task", "primary", "plus", sm=False)) + toolbar()
    inner = f'<div class="wf-under" aria-hidden="true">{under}</div><div class="wf-scrim">{dialog}</div>'
    return wshell("Tasks", ["Tasks", "New task", "A goal"], inner, tab="New")


CSS3 = GT_CSS + """
.ae-lim { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ae-why { display: block; margin-top: 2px; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.rm-legend { display: flex; gap: 6px 14px; flex-wrap: wrap; font-size: 12px; color: var(--ink-muted); }
.lvs { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.lv { display: grid; grid-template-columns: 44px 18px minmax(0, 1fr); gap: 8px; align-items: start; padding: 7px 8px; border-radius: 10px; font-size: 13.5px; line-height: 19px; }
.lv__t { color: var(--ink-faint); font-size: 12px; font-variant-numeric: tabular-nums; }
.lv .ic { margin-top: 2px; color: var(--ink-muted); }
.lv--now { background: var(--running-tint); }
.pb19 { width: 19%; } .pb62 { width: 62%; }
.oc-ctl { display: flex; gap: 10px; flex-wrap: wrap; }\n.oc-ctl .seg, .wf-side2 .seg { flex-wrap: wrap; height: auto; }
.oc-cover { margin: -6px 0 0; }
.sh-lanes li .ic { color: var(--tone-ink); }
.sh-tasks { display: grid; gap: 10px; }
.sh-h { margin: 0; font-size: 14px; line-height: 20px; font-weight: 750; }
.sh-person { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; align-items: start; }
.sh-top { flex-wrap: wrap; }
.sh-foot { padding-top: 10px; border-top: 1px solid var(--line); }
.sh-canvas { min-width: 0; padding: 12px; border-radius: var(--radius-md); background: var(--canvas); }  /* the row as a page draws it: on the canvas, under the head */
@media (max-width: 760px) { .sh-person { grid-template-columns: minmax(0, 1fr); } .sh-top { display: flex; } }
.sh-rules { display: grid; gap: 8px; margin: 0; padding-left: 20px; font-size: 13.5px; line-height: 19px; }
.ae-sts { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.ae-st { display: flex; gap: 10px; align-items: center; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); }
.ae-st span:last-child { display: grid; gap: 1px; font-size: 13.5px; }
.ae-st small { color: var(--ink-muted); font-size: 12px; }
.ae-st--off b { color: var(--ink-muted); }
.ae-add { color: var(--ok-ink); }
.ae-kinds { flex-wrap: wrap; height: auto; }
.rms { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.rm { display: grid; gap: 8px; align-content: start; padding: 12px; border-radius: 12px; background: var(--surface-2); }
.rm ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.rm li { display: grid; gap: 4px; justify-items: start; padding: 10px; border-radius: 10px; background: var(--surface); font-size: 13px; }
.si { display: grid; grid-template-columns: minmax(0, 420px) minmax(0, 1fr); gap: 32px; align-items: start; max-width: 1240px; margin: 0 auto; padding: 48px 32px; box-sizing: border-box; min-height: 100vh; background: var(--canvas); }
.si__card { display: grid; gap: 14px; padding: 28px; border-radius: 22px; background: var(--surface); box-shadow: 0 0 0 1px var(--line); }
.si__card h1 { margin: 0; font-size: 22px; font-weight: 800; }
.si__card > .btn { justify-content: center; }
.si__logo { display: flex; gap: 10px; align-items: center; font-size: 16px; }
.si__or { display: flex; align-items: center; gap: 8px; color: var(--ink-faint); font-size: 12.5px; }
.si__or::before, .si__or::after { content: ""; flex: 1; height: 1px; background: var(--line); }
.si__code { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
.si__d { height: 44px; border-radius: 10px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.si__in { width: 100%; box-sizing: border-box; border: 0; background: transparent; color: var(--ink); font: inherit; }
.vw-frame { display: grid; grid-template-columns: 70px repeat(3, minmax(0, 1fr)); gap: 6px; align-items: center; padding: 12px; border-radius: 12px; box-shadow: inset 0 0 0 1px var(--line-strong); font-size: 12.5px; color: var(--ink-muted); }
.vw-c { height: 18px; border-radius: 4px; background: var(--surface-2); }
.vw-c--1 { background: var(--running-tint); } .vw-c--2 { background: var(--running); opacity: .55; } .vw-c--3 { background: var(--running); }
.gps { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.gp { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; gap: 8px; align-items: center; padding: 10px; border-radius: 12px; background: var(--surface); }
.gp__m { display: grid; gap: 2px; min-width: 0; font-size: 13.5px; }
.gp__m small { color: var(--ink-muted); font-size: 12px; }
@media (max-width: 1180px) { .stts { grid-template-columns: repeat(2, minmax(0, 1fr)); } .rms { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) { .stts, .stts--2 { grid-template-columns: minmax(0, 1fr); } .si { grid-template-columns: minmax(0, 1fr); padding: 24px 16px; } }
"""

P3 = "**Planned (#1352).** Not built. Decided by the owner on 9 Dec: one layout, so this page replaces the old one where it stands."


def rd(lead, how, panels, server, why, issue_note=""):
    return f"""{lead}

{issue_note or P3}

**How a person uses it.**
{how}

**Panels.** {", ".join(f"`{p}`" for p in panels)}.

**The server provides.** {server}

**Why it works this way.** {why}

{FIX}
"""


README3 = {
    "WorkShell": rd("The one shell every page uses, and the parts pages are built from: the sidebar, the person menu, actions, the filter row, facts, steps and folds, status marks, lanes, a task card, and the rules for building a page.",
                    "- **The sidebar**: New task, Home, Tasks, Projects, Automations, then System (Runs, Fleet, Spend, Settings) with one health dot, Ask pi and the person. No pill bar, no section tabs as navigation, no Simple or Full switch.\n- **The person**: the sidebar's foot opens a menu: who is signed in, as what and since when, whether this browser is remembered (a ring round the avatar), the theme and Sign out. After a fresh sign-in the shell offers once to remember the browser. A read-only console says so beside Live and in a banner under each head; a viewer reads, with no New task, no Ask pi, no action buttons and the operator-only pages left out.\n- **Actions**: one primary a page; every write shows its preview first.\n- **The filter row**: under the head of a page that lists runs or tasks, a search, the projects with the runs that ended in the last 24 hours, the outcome and the page's other selects, and Apply, kept in the address; on a phone Runs keeps the search and folds the rest behind Filters. Drawn here on the canvas, where a page puts it.\n- **Facts, steps and folds**: what a task is, the steps it takes, and what is under the hood, folded.\n- **Status marks** (#1325), **lanes** (#1309) and **a task card**, as every page draws them.\n- **Rules for building a page**: the card is the contract; only bundle.css and this kit; light and dark; done means it looks like its card.",
                    ["p-wsh-sidebar", "p-wsh-person", "p-wsh-actions", "p-wsh-filters", "p-wsh-facts", "p-wsh-marks", "p-wsh-lanes", "p-wsh-task", "p-wsh-rules"],
                    "Each part draws what its page reads. The shell itself reads the session (name, role, whether this browser is remembered, and when it signed in, which #1356 adds), the projects file for the sidebar's list, the Parked count for the Tasks badge, and the machines' problems for the health dot.",
                    "One shell and one kit keep forty pages alike, and let a builder check a page against its card part by part. It replaces the Components group's Shell card and the pill bar #1257 drew."),
    "WorkRunLive": rd("An attempt while it runs: its declared steps, what pi does live, a message to pi, and its facts; then the same page in each other state.",
                      "- **Progress**: the steps its skill declares (#1355), the one it is on, and how long the last run of this skill took.\n- **Live**: pi's words and the tools it ran, as they happen; Follow or Hold the scroll. A viewer sees steps and times, not text.\n- **Message pi**: read before its next step; it cannot change what the job may do.\n- **The side**: task, what started it, machine, model, time and its limit (what it spent shows when the run ends); Open a terminal (operators) and Under the hood, folded.\n- **When it needs you**: the request leads the page, the same Needs you item its task draws, with the choices, and Send answer opens its preview: what it posts, that the session goes on, what it holds before the first token, Post and resume for up to its limit, and Withdraw until it starts again, which takes the answer back so the request waits for you again. The same part as on the task (WorkTask). The terminal route is folded under it.\n- **Other states**, each leading with one sentence and one action: could not start, needs you, recovering, in a sandbox, ended with its workspace kept, at the merge gate.",
                      ["p-wrl-progress", "p-wrl-live", "p-wrl-steer", "p-wrl-facts", "p-wrl-answer", "p-wrl-confirm", "p-wrl-states"],
                      "The run record and its progress (#644, #1355), the live transcript the run page reads today, steering, the attach command, the recovery track, the sandbox's cost floor, the kept workspace and the merge gate (#834).",
                      "It replaces RunLive and the Run* state cards with one page whose top line changes with the state, so a person learns one page.\n\n**Added for #1357.** The request on its run's page and the answer's preview, from the carry-over list: Send answer went straight through before."),
    "WorkHost": rd("One machine in full: what is wrong now and how to fix it, its jobs, its room, where jobs run on it, its week, labels, versions and the doctor.",
                   "- **Now** leads: the problem in a sentence, the fix as a button the machine's worker carries out (#1293), Check again; the command folded.\n- **Jobs on build3**: what runs, waits and why.\n- **Room**: slots, memory and CPU promised against the machine's budget. **Where jobs run here**: each venue, what it declares and serves, when it was checked.\n- **Last 7 days**, **Labels and versions** (#1321), **Doctor**.\n- **Pause its own queue** (shared jobs still come), **Run the doctor**, each with a preview; the **Settings** tab is WorkHostSettings.",
                   ["p-who-now", "p-who-jobs", "p-who-room", "p-who-venues", "p-who-week", "p-who-labels", "p-who-doctor"],
                   "The host registry row, its queue consumers, slots and budget, venues and their checks, the doctor's results, labels (#1321).",
                   "It replaces HostDetail and VenueDetail: a person opens a machine because something is wrong, so the fix comes first."),
    "WorkAutomationEdit": rd("A new automation: the sentence, the fields pi fills from it, its chain, what its jobs get, and the change to the host's file before it is saved.",
                             "- **In a sentence**: write it; pi fills the fields; either stays in step with the other.\n- **Starts when**: on the forge, on a schedule, always on, or watching something; each forge's own words (merge request on GitLab).\n- **Runs**: the skill and its declared steps, models, machine labels, limit.\n- **Its chain** (#1310): plan, build, checks, review, repair, land, each on or off.\n- **Change follow-ups** (#1309): on, in shadow, which records what it would send and sends nothing, or off; for failed checks, merge conflicts or both; tries a pull request, what each may cost, what one task may cost in all; the four reasons they stop and come to you; and the preview when only this changes on an automation you have, yellow because it spends, with the most it comes to and that a start lost to a crash may cost that again. Amounts are written with their sign. On GitLab and Azure DevOps they stay in shadow.\n- **When it asks** (#1242): whether the project's council looks at this automation's requests first. Off sends every one straight to the person.\n- **What its jobs get**: secret bundles by name, hosts it may reach (its own list on top of its project's and everyone's, as Fleet > Network draws them, #1416), tools. What the host's files decide is refused here with who can change it.\n- **The change**: the lines added to triggers.json, what was refused, then Save.",
                             ["p-wae-sentence", "p-wae-start", "p-wae-runs", "p-wae-chain", "p-wae-follow", "p-wae-council", "p-wae-get", "p-wae-preview"],
                             "The trigger kinds and each forge's words, the skills a repository declares (#1355), the trigger file writer with its refusals, the audit log.",
                             "It replaces TriggerEditor, TriggerEnvironmentChange and TriggerMergeGrant with one page that starts from a sentence and ends with the exact change.\n\n**Added for #1309 and #1242.** Follow-up settings and the council switch, from the carry-over list. Repair no longer starts in shadow: follow-ups are on unless the project opts out, as the owner decided on 9 Dec.\n\n**Built ahead of it (#1242)**: When it asks, on today's trigger page."),
    "WorkRoadmap": rd("A project's roadmap: the goal and its path, Now, Next and Later, the timeline to the goal, what changed this morning and why, what waits for you, and how it is kept.",
                      "- **Goal**: how much is merged, the slack, what is on its path.\n- **Now, Next, Later**: each task with its lane badge.\n- **Timeline**: forecasts to the goal date, dependencies (solid from the forge, dashed from the flow), blocked hatched, parked stalled, the path and its slack, and other projects that wait on this one; 2 weeks or to the goal.\n- **Waiting for you** and **What changed this morning**, each move with its reason and Undo. A request the project's council looked at (#1242) says what it came to, with the way to its votes. One a member flagged says Flagged by the council beside the triangle, leaves out the flow's reason, and recommends neither answer. One whose council's record cannot be read says that.\n- **How this roadmap is kept**: the mode (off, advise, keep, drive), what it may change alone, its limits, when it runs, its pinned issue, and drive's shadow record. Last update opens WorkRoadmapRun.",
                      ["p-wrm-goal", "p-wrm-lanes", "p-wrm-timeline", "p-wrm-waiting", "p-wrm-changed", "p-wrm-keep"],
                      "The roadmap flow's items, goals and moves (#1254), work records (#1309), forecasts from outcomes (#1308).",
                      "It replaces RoadmapPage, RoadmapGantt, RoadmapSettings, RoadmapStates and RoadmapLists with one project tab."),
    "WorkSignIn": rd("Signing in, and the access and error pages: one-time link, viewer, read-only, restart needed, 404 and 503; remembered browsers.",
                     "- **Sign in**: on this computer (approve in the terminal), the sign-in code, or a pasted token, folded. Remember this browser.\n- **Access and error pages**: each in one sentence with its way back. Error pages keep the sidebar.\n- **Remembered browsers**: forget one, or sign everyone out after a preview.",
                     ["p-wsi-card", "p-wsi-states", "p-wsi-browsers"],
                     "The sign-in routes, the device code, the token check, remembered devices, roles.",
                     "It replaces SignIn, AccessStates, ErrorPage and DevicesScreen. The sign-in page is the one page outside the shell."),
    "WorkSecurity": rd("Settings > Secrets, Access, Updates and Audit log: names and states never values, who has which role, what each machine runs, and every write.",
                       "- **Secrets**: problems first, then each bundle or profile by name, who uses it, when it was last read.\n- **Access**: each token with its role (operator, viewer, agent) and last use; Add a token, Rotate, Revoke.\n- **What agent tokens may do**: the folders an agent may run a task in, tasks an hour, writes from a headless session; a person changes them (owner, 10 Dec).\n- **Updates**: pinned against newest, with the bump pull request when checks fail; an extension's canary and Adopt; Update pi on a host as a button. Each after a preview. Jobs never update anything.\n- **Audit log**: whether the chain holds, then the latest writes and refusals; Export.",
                       ["p-wse-secrets", "p-wse-access", "p-wse-agents", "p-wse-updates", "p-wse-audit"],
                       "Secret profiles and bundles with their resolvers, roles, pinned versions per host, the hash-chained audit log.",
                       "It replaces SecretsScreen, UpdatesScreen and AuditScreen as sections of one Settings page (#1293)."),
    "WorkZeroTouch": rd("System > Runs > Zero touch: how often an attempt needed a person, where, and the fix for a question runs keep asking.",
                        "- **The numbers**: touches per 10 attempts and the trend, attempts with no person, questions, approvals.\n- **A question runs keep asking**: a group a person named, never the question text; a sentence drafted by a run for the automation's instructions, with the room left and its replay on kept runs; Add to instructions, Edit first, Try on kept runs.\n- **Fixes and how they do**: each fix's verdict (helping, observing, no change, worse, unknown); Undo on no change or worse.\n- **By project**, **What counts as a touch**.",
                        ["p-wzt-numbers", "p-wzt-asks", "p-wzt-projects", "p-wzt-fixed", "p-wzt-rules"],
                        "Zero touch's counts and named question groups, a drafted fix and its replay on kept runs, verdicts (#1314).",
                        "A number to drive to zero, and the one action that lowers it, on one page.", "**Planned (#1314).** Not built. Drawn in the one layout #1352 decided on 9 Dec."),
    "WorkKnowledge": rd("Project > Knowledge: standing answers with their sources, the ones to re-confirm, and notes pi proposes from an attempt.",
                        "- **Standing answers**: question, answer, source, how often used; a mark when its source changed.\n- **Proposed by pi**: a note from an attempt with its source; Adopt, Edit then adopt, Dismiss.\n- **To re-confirm**: answers whose source changed or whose review date passed (`reviewAfterDays`); Re-confirm or Edit. A stale answer is held back from drafts and the council.",
                        ["p-wk-answers", "p-wk-proposed", "p-wk-reconfirm"],
                        "Standing answers and their sources at the default branch, proposals from attempts, use counts (#1317).",
                        "Answers that name their source can go stale visibly, so jobs are never told something the repository no longer says.", "**Planned (#1317).** Not built. Drawn in the one layout #1352 decided on 9 Dec."),
    "WorkViews": rd("Project > a view it made: a table drawn from pi-dispatch's records, its shape on declared fields, and a view pi proposes as a spec the console draws.",
                    "- **The view**: here a table of the tasks from the automation migrate-exports; who made it; Back to the default view.\n- **Shape**: board, table, timeline, matrix or counts; its source, a filter on fields the source declares, columns, sort, limit, who sees it; Save view. A label or milestone is refused at save.\n- **pi proposes a view**: a spec only, drawn with the console's kit, no agent markup; Adopt or Dismiss.",
                    ["p-wv-view", "p-wv-shape", "p-wv-proposed"],
                    "Work records, lanes and outcomes (#1309, #1308); view specs and their closed fields, proposals (#1328).",
                    "A project shapes its own view from data pi-dispatch already holds, without an outside query.", "**Planned (#1328).** Not built. Drawn in the one layout #1352 decided on 9 Dec."),
    "WorkIntegrations": rd("Settings > Integrations > Add Linear: a known outside tool in one Confirm: what it reads and writes, its two server names, the egress it widens, the tokens to make and where to bind them.",
                           "- **What it adds**: what it reads and writes; `linear` reads, `linear-write` also writes; no package is installed.\n- **Tokens**: a read token and a write token, and where to bind each. Values never pass through the page.\n- **The change**: two entries in mcp.integrations.json and the egress line, a widening for every host; no automation uses it until turned on on its page; Undo.",
                           ["p-wi2-dialog"],
                           "The catalogue of known tools, the console's own overlay file, the egress allowlist, secret names (#1323).",
                           "One Confirm with the whole change visible is safer than a page per file.", "**Planned (#1323).** Not built. Drawn in the one layout #1352 decided on 9 Dec."),
    "WorkCredentials": rd("Settings > What jobs hold: the model relay on each host, forge tokens with their scope and end, what each automation's jobs hold, and today's revocations.",
                          "- **Model keys stay on the hosts**: each relay and its jobs; a subscription's lease; a provider the relay does not serve.\n- **Forge tokens**: per attempt, what it may do and when it ends; tokens that cannot be revoked say so.\n- **What each automation's jobs hold**, **Revoked today**.",
                          ["p-wcr-relay", "p-wcr-forge", "p-wcr-autos", "p-wcr-log"],
                          "The host relay, job tokens, forge token issue and revoke records (#1311).",
                          "A person can see at a glance that no job holds a key longer than it runs.", "**Planned (#1311).** Not built. Drawn in the one layout #1352 decided on 9 Dec."),
    "WorkOutcomes": rd("System > Runs > Outcomes: what each attempt delivered, from pull request to merge and after, by project, repository, automation, skill or model, progress toward goals, and what it learned.",
                       "- **Window and by**: 7, 30 or 90 days; by project, repository, automation, skill or model (#1308).\n- **The numbers**, as #1308 counts them: opened; merged, closed unmerged, still open; merge share; first pass; time to merge; cost a merged pull request; merged with no touch; completed with no change; reverted and checks failed after the merge. The covered interval is named; a partial number is never zero. Viewers see every number.\n- **By project**: the same numbers per row.\n- **Each attempt, to its end**: task, attempt, pull request, checks, review, outcome, cost.\n- **Toward goals**: merged work moves its roadmap item to Done.\n- **What it learned**: a pattern and the change pi proposes, previewed first.",
                       ["p-wo-numbers", "p-wo-by", "p-wo-list", "p-wo-goals", "p-wo-learn"],
                       "Outcome records per attempt (#1308), goals and roadmap items (#1254), the learning loop (#1327).",
                       "Delivered work is the measure; the loop closes when a lesson becomes a previewed change.", "**Planned (#1308, #1327).** Not built. Drawn in the one layout #1352 decided on 9 Dec."),
    "WorkGoal": rd("New task, as a goal: the goal in your words, pi's plan as ordered tasks across repositories, an independent review, and what happens.",
                   "- **The goal** and the roadmap goal it serves.\n- **pi's plan**: each task with its project, automation, limit and what it waits for; untick or Edit any.\n- **Review and what happens**: an independent review on a different model; the first task starts now, the rest when what they need is merged.\n- **Create 4 tasks** opens the issues on each project's forge (a project with no forge keeps its task here).",
                   ["p-wg-dialog", "p-wg-plan", "p-wg-review"],
                   "Planning a goal into issues (#1310), each project's forge and automations, independent review on any trigger (#1310).",
                   "A goal becomes tasks a person can read and change before any exists.", "**Planned (#1310).** Not built. Drawn in the one layout #1352 decided on 9 Dec."),
}

CARDS3 = [
    ("WorkShell", 1400, 1440, "The one shell and the parts every page is built from", "The one shell", shell_page),
    ("WorkRunLive", 1500, 1440, "An attempt while it runs, and the page in its other states", "Attempt gh-8d14, live", runlive_page),
    ("WorkHost", 1200, 1440, "One machine: what is wrong and the fix, jobs, room, venues, doctor", "build3", host_page),
    ("WorkAutomationEdit", 1500, 1440, "A new automation from a sentence, and the change before it is saved", "New automation", autoedit_page),
    ("WorkRoadmap", 1200, 1440, "A project's roadmap: goal, Now Next Later, timeline, how it is kept", "Project api, Roadmap", roadmap_page),
    ("WorkSignIn", 1000, 1440, "Signing in, access and error pages, remembered browsers", "Sign in", signin_page),
    ("WorkSecurity", 1300, 1440, "Settings: secrets, access, updates, audit log", "Secrets and access", security_page),
    ("WorkZeroTouch", 1100, 1440, "Zero touch: how often an attempt needed a person, and the fix", "Zero touch", zerotouch_page),
    ("WorkKnowledge", 900, 1440, "Project knowledge: standing answers, their sources, proposals", "Project api, Knowledge", knowledge_page),
    ("WorkViews", 1000, 1440, "A project's own view, its shape, and a view pi proposes", "Exports migration", views_page),
    ("WorkIntegrations", 900, 1440, "Add a known outside tool in one Confirm", "Add Linear", integrations_page),
    ("WorkCredentials", 1100, 1440, "What jobs hold: relay, forge tokens, revocations", "What jobs hold", credentials_page),
    ("WorkOutcomes", 1000, 1440, "Outcomes: what each attempt delivered, goals, what it learned", "Outcomes", outcomes_page),
    ("WorkGoal", 1000, 1440, "A goal as several tasks: pi's plan, review, what happens", "New task, a goal", goal_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS3:
        out = page()
        write(name, card_marker(GROUP, h, w, subtitle), title, out, PAGE_CSS + CSS2 + CSS3)
        readme(name, README3[name])
    print("work first, the remaining pages, written")
