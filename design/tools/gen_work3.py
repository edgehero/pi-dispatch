"""Work first (#1352), the pages the first two generators did not draw, so no page of the console keeps the old layout,
and a page for each open epic that only had a panel elsewhere.

Cards:
- WorkShell: the one shell and the parts every page is built from (replaces the Components group's Shell).
- WorkRunLive: an attempt while it runs, and the same page in its other states (replaces RunLive and the Run* states).
- WorkHost: one machine in full (replaces HostDetail and VenueDetail).
- WorkAutomationEdit moved to gen_work12.py on 15 Dec, with an automation's other pages.
- WorkRoadmap: a project's roadmap, timeline and how it is kept (replaces the Roadmap* cards).
- WorkSignIn: signing in, access and error pages (replaces SignIn, AccessStates, ErrorPage, DevicesScreen).
- WorkSecurity: Settings > Secrets, Access, Updates, Audit log (replaces SecretsScreen, UpdatesScreen, AuditScreen).
- WorkZeroTouch (#1314), WorkKnowledge (#1317), WorkViews (#1328), WorkIntegrations (#1323), WorkCredentials (#1311),
  WorkOutcomes (#1308, #1327), WorkGoal (#1310): the open epics, each on its own page."""
from gen_work2 import *
import datetime as _dt
import gen_roadmaps as _rm
from gen_roadmaps import gantt, R, G, GT_LEGEND

_rm.TODAY = _dt.date(2026, 12, 9)  # the Work first story reads on 9 Dec

# ---------------------------------------------------------------- a plan (#1310), which WorkGoal, WorkRoadmap and WorkHome draw
# "Goal" is two things, so the cards keep two words. A project's GOALS are its roadmap's setting: the billing launch on 15 Jan,
# with the path to it and its slack. A PLAN is what a person writes in New task, A goal: its words, its tasks in order, its own
# date. It is one project's (the owner, 15 Dec), and changes nothing of the project's goals. The plan below is the same one on
# every card that draws it: written and confirmed at 08:40 on 9 Dec, the day the roadmap timelines read on.
GOAL = PLAN_WORDS   # gen_work.py, where Home names it
GOAL_NOW = (3, 5)   # what api's Now holds before it, and its limit (WorkRoadmap's lanes, WorkRoadmapItem's history)
PLAN = [
    dict(ref="api#176", repo="acme/api", title="Keep an export schedule for each account", needs=[], lane="Now",
         body="An account can have up to 5 schedules: daily, weekly or monthly, at an hour in UTC. Keep them in a table of their own, and read and change them at /v1/export-schedules.\n\nDone when\n- A schedule can be made, read, changed and deleted.\n- A sixth one is refused, and the answer says why.\n- Tests cover both."),
    dict(ref="api#177", repo="acme/api", title="Mail a link when an export is done", needs=[], lane="Now",
         body="Send one mail to the person who asked for the export, with a link that works for 7 days. Never send the file itself."),
    dict(ref="api#178", repo="acme/api", title="Run the exports that are due, every hour", needs=[1, 2], lane="Next",
         body="Every hour, run each schedule that is due and mail its link. A schedule whose export failed is tried once more, then it waits for its next time."),
    dict(ref="api-docs#94", repo="acme/api-docs", title="Document scheduled exports", needs=[3], lane="Next",
         body="One page: what a schedule is, its limits, and what the mail holds. Link it from the exports page."),
]
PLAN_REPOS = ["acme/api", "acme/api-docs"]


def needs_words(needs, refs=False):
    names = [PLAN[n - 1]["ref"] if refs else f"task {n}" for n in needs]
    return " and ".join(names)


def from_plan():
    """The mark of a roadmap item that a confirmed plan placed (#1310): a tag, since where an item comes from is no state."""
    return f'<span class="wf-tag" title="Placed by a plan a person confirmed">{sm("layers")}from a plan</span>'


def plan_bar(n, start, end):
    """Task n of the plan as a bar of api's timeline: its title, its reference and what it needs are the plan's own."""
    t = PLAN[n - 1]
    return R(t["ref"], t["title"], "plan", start, end, deps=[PLAN[k - 1]["ref"] for k in t["needs"]], note="from a plan")


# The roadmap timelines draw what waits on what (#1254): solid arrows are dependencies from the forge, dashed ones the
# roadmap flow inferred, amber ones leave something stuck; the path to a goal date is outlined.
WORK_API_ROWS = [
    G("Now"),
    R("api#131", "Export limit: per key or account?", "parked", "30 Nov", None, note="needs you: gh-2f6a asks", stall="12 Dec", crit=True),
    R("api#165", "Clear error for expired keys", "now", "7 Dec", "10 Dec", note="running gh-5e7a"),
    R("api#160", "Export filters, in the API", "now", "3 Dec", "10 Dec", note="PR #168, ready to merge"),
    plan_bar(1, "10 Dec", "13 Dec"),
    plan_bar(2, "10 Dec", "12 Dec"),
    G("Next"),
    R("api#147", "Cursor pagination", "plan", "10 Dec", "12 Dec"),
    R("api#163", "Retry exports on HTTP 429", "plan", "12 Dec", "16 Dec", flow_deps=["api#147"], note="after api#147"),
    R("api#140", "Rate limit docs page", "blocked", "12 Dec", "17 Dec", deps=["api#131"], note="blocked by api#131", crit=True),
    R("api#170", "Refund events in exports", "plan", "16 Dec", "21 Dec"),
    plan_bar(3, "14 Dec", "18 Dec"),
    plan_bar(4, "19 Dec", "21 Dec"),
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
    R("api#165", "Clear error for expired keys", "now", "7 Dec", "10 Dec", note="running gh-5e7a"),
    R("api#160", "Export filters, in the API", "now", "3 Dec", "10 Dec", note="PR #168"),
    R("api#147", "Cursor pagination", "plan", "10 Dec", "12 Dec"),
    R("api#140", "Rate limit docs page", "blocked", "12 Dec", "17 Dec", deps=["api#131"], note="blocked by api#131", crit=True),
    R("api#163", "Retry exports on HTTP 429", "plan", "12 Dec", "16 Dec", flow_deps=["api#147"]),
    G("web"),
    R("web#415", "Finish the browser tests", "parked", "1 Dec", None, note="needs you: a limit raise", stall="11 Dec"),
    R("web#520", "Date format for exports", "council", "5 Dec", "13 Dec", note="with its council: gh-8d14 asks"),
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
    <p class="wf-menu__l">Signed in <time datetime="{STORY_DATE}T13:39:00Z" title="Signed in 9 Dec, 13:39 UTC">2h ago</time></p>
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
    <p class="wf-sys__l">A viewer reads: no New task, no Ask pi and no button that changes anything.</p>
  </div>
</div>
<h3 class="sh-h">After a fresh sign-in, once</h3>
{banner("idle", "shield", "Remember this browser?", "Stay signed in here across idle time and restarts, until you sign out. Only on a browser that is yours alone.", btn("Remember this browser", "primary") + btn("Not now", "ghost"))}""", id_="p-wsh-person",
                 help_=("What a viewer reads", "Every page without its buttons, and no Sandboxes, Answer rules, New automation or Audit log. A run&#39;s reason sentence and what to do show; failure details, transcripts, chat, phase names and a run&#39;s note do not.", "docs/console.md"))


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
<p class="wf-sys__l">Under the head of a page that lists runs or tasks. The address keeps it, so a link keeps the filter.</p>""", id_="p-wsh-filters",
                 help_=("The filter row", "A search, each project with the runs that ended in the last 24 hours (at least, when a read is partial), the outcome and reason and the page&#39;s other selects (Runs also has forge, flow, trigger, host, venue and model), and Apply. On a phone Runs keeps the search and folds the rest behind Filters.", "docs/console.md"))


def shell_help():
    """The ? popover (#1325), open on a card head and closed on the one under it, with its rules. helppop() draws it."""
    applies = ("What applies", "Every bound a job of this automation meets, in the order pi-dispatch checks them. The first that would hold or refuse a job now is marked.", "docs/job-limits.md")
    open_ = (f'<div class="sh-canvas sh-tip"><section class="wf-card"><div class="wf-card__h"><h2>What applies to its jobs</h2>{helppop(*applies, open_=True)}<span class="wf-card__sub">nothing holds one now</span></div></section></div>')
    closed = (f'<div class="sh-canvas"><section class="wf-card"><div class="wf-card__h"><h2>Follow-ups</h2>{helppop("Follow-ups", "Each is a run that starts by itself, in the same session and on the model its task drew.", "docs/follow-ups.md")}<span class="wf-card__sub">on</span></div></section></div>')
    rules = nexts([("comment", "Its name, the definition, one link to the docs", "never a button, a warning, or a number someone must act on"),
                   ("edit", "A text over 160 characters goes in it", "a refusal&#39;s sentence stays where the refusal is"),
                   ("layers", "Over the card, under its head", "at most 400 px wide, and as wide as the card on a phone, so nothing moves"),
                   ("cancel", "One open at a time", "another ? closes it, and so does its own; Enter and Space open it. With the console&#39;s script, Escape and a press elsewhere close it too"),
                   ("eye", "Read aloud as its title: what it means", "what a person needs in order to act stands on the page as well")])
    return wcard("The ? of a card head", f'<h3 class="sh-h">Open</h3>{open_}<h3 class="sh-h">Closed</h3>{closed}{rules}', id_="p-wsh-help")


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
    marks_card = wcard("Status marks (#1325)", f'<ul class="wf-next">{marks}</ul><p class="wf-sys__l">One mark per row, at its start. The shape says the state; colour only repeats it. Read aloud, a mark is its word, and to a viewer it names a person: Asks a person.</p>', id_="p-wsh-marks")
    lanes = "".join(f'<li class="tone-{t}">{sm(g)}<span><b>{n}</b><small>{h}</small></span></li>' for _, n, t, g, h in LANES)
    lanes_card = wcard("Lanes (#1309)", f'<ul class="wf-next sh-lanes">{lanes}</ul>', id_="p-wsh-lanes")
    task = task_card(T["you"][0], "you") + task_card(T["work"][0], "work")
    task_card_ = wcard("A task card", f'<div class="sh-tasks">{task}</div><p class="wf-sys__l">A Needs you card is the Needs you item (WorkNeedsYou).</p>', id_="p-wsh-task",
                       help_=("A task card", "Project, reference, title, one sentence of what happens now, its step, its time and its limit. Its spend shows once the run ends.", "docs/work.md"))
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
  <li><b>Times relative</b> (&#34;8m ago&#34;) for 7 days, the exact time on hover. Help behind the ? of its card, never a paragraph on the page.</li>
  <li><b>Done means it looks like its card</b>: screenshots at 1440, light and dark, beside the card in the pull request.</li>
</ol>""", id_="p-wsh-rules")
    inner = (head("The one shell", "Every page: the sidebar, the top line, one head, cards. Built from bundle.css and these parts only.") +
             f'<div class="wf-cols"><div class="wf-stack">{side}{shell_person()}{acts}{shell_filters()}{facts}</div><div class="wf-stack">{marks_card}{shell_help()}{lanes_card}{task_card_}{rules}</div></div>')
    return wshell("Home", ["The one shell"], inner)


# ---------------------------------------------------------------- WorkRunLive
LIVE = [("14:02", "read", "Read <code class='wf-mono'>src/export/format.ts</code> and its test"),
        ("14:04", "terminal", "Ran <code class='wf-mono'>npm run test:export</code>: 2 failed, as the issue says"),
        ("14:07", "comment", "pi: the formatter uses the browser&#39;s locale; the issue asks for ISO 8601 in every export"),
        ("14:11", "edit", "Changed <code class='wf-mono'>src/export/format.ts</code> (+12 −4)"),
        ("14:15", "running", "Running <code class='wf-mono'>npm run test:export</code> …")]


def live_step(glyph, title, text, who):
    return f'<li class="ch">{sm(glyph)}<b>{title}</b><small>{text}</small><span>{who}</span></li>'


def live_side():
    """The side of a run with no record yet: what the queue and its host hold, and nothing they do not."""
    return f"""<aside class="wf-card wf-side2" id="p-wrl-facts" data-panel aria-label="About this attempt">
  {props([("Task", '<a class="link" href="#">web#520</a> Date format for exports'), ("Attempt", code("gh-8d14") + " · " + code("/run/acme/web/520")),
          ("Started by", '<a class="link" href="#">row 3</a>'), ("Machine", "mini1, local"), ("Model", "openai-codex / gpt-6.2-sol"),
          ("Started", "14m ago, 8s after it was queued"), ("Limit", "120 turns"), ("Its cost", "said when it ends")])}
  {fold("Or follow it from your own pi", f'<p>{code("pi-dispatch chat gh-8d14")}</p>', sub="the same session")}
  {fold("Under the hood", props([("Kind", "issue"), ("Flow", code("frontend-fix")), ("Queue", code("pi-dispatch")), ("Queued", "14m ago")]) + note("What it loaded, what it was told of the project, its tokens, its sandbox&#39;s policy and which of its secrets were placeholders are written when it ends."), sub="queue, sandbox")}
</aside>"""


def live_refused():
    body = props([("The rule that said no", code("egress-proxy-down")), ("Host", "build3, last beat 9s ago"), ("Its doctor", "The egress proxy does not answer"), ("In its queue", "3 waiting, 1 working"),
                  ("The same reason", "4 times in the last 24 hours"), ("Spent", "nothing")])
    return wcard("Why it was refused", say("The network proxy of build3 is down, so nothing would have reached the network.", "", "fix") + acts(btn("Start the proxy", "primary", "play"), btn("Run again", "", "rerun")) + body +
                 '<p class="wf-sys__l">Never started, so there is no workspace to open. <a class="link" href="#">What this reason means</a></p>', id_="p-wrl-refused")


def live_journey():
    steps_ = "".join([live_step("attention", "It was refused", "Before its container started. Nothing was spent.", "pi-dispatch"),
                      live_step("doctor", "The cause", "egress-proxy-down, on build3.", "pi-dispatch says it"),
                      live_step("play", "Put it right", "Start the proxy, here or on the machine.", "you"),
                      live_step("rerun", "Run it again", "Its automation starts it on the next event too.", "you, or its automation")])
    return wcard("What happens next", f'<ol class="chs chs--plain chs--4">{steps_}</ol>', id_="p-wrl-journey", sub="and who moves each step on")


def live_recovery():
    rows = "".join(f"<li>{code(i)}<span>{t}</span><span class='muted'>{m}</span></li>" for i, t, m in [
        ("gh-7be0", "attempt 1, on mini2: its host was lost", "$1.12"), ("gh-7be0.r1", "recovery 1 of 2, on mini1: goes on from checkpoint 3", "said when it ends")])
    calls = props([("Checkpoints", "3 written, 0 failed, 1 skipped"), ("Resumed from", "checkpoint 3, turn 18"), ("Replayed", "2 calls, answered from the record"), ("Interrupted", "1 call: pi was told it may have half happened"),
                   ("Not started", "0 calls"), ("Waited for a slot", "42s")])
    return wcard("Recovery", f'<ul class="wf-att">{rows}</ul>{calls}', id_="p-recovery", sub="attempt 2 of 3")


def live_gate():
    marks = [("ok", "The trigger grants it", "Held by the trigger now"), ("ok", "Who started it", "Written by someone with write access"), ("ok", "The run finished clean", "Completed, with its flow"),
             ("ok", "The pull request is the run&#39;s", "Opened by this worker, on the default branch"), ("ok", "Every file is inside its paths", "3 files, 41 lines, all inside its paths"),
             ("ok", "The checks passed", "Passed"), ("ok", "A second agent reviewed it", "Approved"), ("ok", "The switch is off", "Off")]
    li = "".join(f"<li>{sm('done')}<span><b>{t}</b><small>{x}</small></span></li>" for _, t, x in marks)
    return wcard("Merge gate", say("<b>Would merge. Left for a person: shadow mode.</b>") + props([("Head", code("4f2a1c0")), ("Pull request", '<a class="link" href="#">#533</a>'), ("Checked", "6m ago"), ("A person&#39;s verdict", "Still open")]) +
                 f'<ul class="wf-next">{li}</ul>', id_="p-run-merge", sub="shadow")


def live_workspace():
    return wcard("Workspace", say("<b>Try it before you merge.</b> Its workspace is kept on mini1 until 18:00.") + acts(btn("Open in browser", "", "terminal"), btn("Watch", "ghost", "eye")) +
                 props([("Open now", "you, a shell since 14:20 · End"), ("Folder", code("/workspace"))]) +
                 fold("Or in your own terminal", f'<p>{code("pi-dispatch sandbox open gh-8d14")}</p>', sub="copy") +
                 fold("Found something?", "<p>Add it to the automation&#39;s instructions, or fork this run with a message.</p>"), id_="p-workspace")


def live_viewer():
    return wcard("The same run, as a viewer reads it", say("You are a viewer: you read this run, and an operator acts on it.") + steps_list(STEPS_WEB, 2) +
                 props([("Turn", "18 of 120"), ("Calls", "31, 1 failed"), ("Now", "bash, 34s"), ("Machine", "mini1, local")]) +
                 note("The steps its skill declares, the counts and the times, the machine and how it ended. Never pi&#39;s words, what a call was given or gave back, the chat, the cost, the workspace or a button."), id_="p-wrl-viewer")


def runlive_page():
    rows = "".join(f'<li class="lv{" lv--now" if i == len(LIVE) - 1 else ""}"><span class="lv__t">{t}</span>{sm(g if g != "read" else "eye")}<span>{x}</span></li>' for i, (t, g, x) in enumerate(LIVE))
    live = wcard("Live", f'<ol class="lvs">{rows}</ol><p class="wf-sys__l">pi&#39;s own words and the tools it ran, as they happen. A call&#39;s arguments and result are folded; a failed one is open.</p>',
                 end='<div class="seg" role="group" aria-label="Scrolling"><button aria-pressed="true">Follow</button><button aria-pressed="false">Hold</button></div>', id_="p-wrl-live")
    prog = wcard("Progress", steps_list(STEPS_WEB, 2) + props([("Turn", "18 of 120"), ("Calls", "31, 1 failed"), ("Now", "bash, 34s"), ("Last word", "9s ago")]) +
                 '<p class="wf-sys__l">The steps its skill declares, as pi reports them.</p>', sub="step 3 of 5", id_="p-wrl-progress")
    steer = wcard("Message pi", f"""<textarea class="wf-compose__t wf-box" rows="3" aria-label="Message pi">Keep the old format behind a setting for one release.</textarea>
  <div class="tk__acts">{btn("Send", "primary", "steer")}<span class="muted">pi reads it before its next step. A message cannot change what the job may do.</span></div>""", id_="p-wrl-steer")
    tiles = "".join([
        state_tile(None, "In line", "Every slot of mini1 is busy. It starts when one frees.", btn("Open System", "", "fleet")),
        state_tile(None, "Waiting for a lock", "staging-stack is held by gh-9a41 since 09:43. It holds no slot while it waits.", btn("Open the locks", "", "")),
        state_tile(None, "Waiting for a sign-in", "The MCP server it needs is signed in on mini2, which is not up.", btn("Open Connections", "", "")),
        state_tile(None, "Held for a date", "Not before 2 Jan 09:00.", btn("Start now", "", "play")),
        state_tile("fix", "Could not start", "Its reason in one sentence, the page that puts it right, and Run again once it is.", btn("Start the proxy", "", "play")),
        state_tile("ask", "Needs you", "The question leads the page, and the answer is under it.", btn("Answer", "")),
        state_tile(None, "Being answered", "An answer was sent, and waits in line for a slot.", ""),
        state_tile(None, "Answered", "It goes on as gh-2f6b.", btn("Open gh-2f6b", "", "")),
        state_tile(None, "Recovering", "Its host was lost. It goes on from checkpoint 3 as recovery 1 of 2.", btn("Open the recovery", "", "")),
        state_tile("fix", "Waits for its machine", "Its machine stopped answering while it ran, so this try did not fail by itself. The same run goes once more, by itself, when that machine is well again. Cancel stops that.", btn("Open mini1", "", "fleet")),
        state_tile(None, "The queue could not be read", "Whether it still runs is not known. The page tries again by itself.", ""),
        state_tile(None, "No reason was kept", "It failed, and its record holds no reason. The page says so.", btn("Open System", "", "fleet")),
        state_tile(None, "A paused run", "Its line leads, as below: how long pi keeps its place, and what holds it up. The request stands under it.", ""),
        state_tile(None, "Whether it waits is not known", "The page says so, never that pi is at work.", ""),
    ])
    wait = lambda tag, tone, title, text, act="": f'<li><span class="wq-pill tone-{tone}">{tag}</span><span><b>{title}</b><small>{text}</small></span>{act}</li>'
    both, free = f'<span>{btn("Keep a day longer", "")}{btn("Free it now", "")}</span>', f'<span>{btn("Free it now", "")}</span>'
    paused = ('<h3 class="wf-h3">While its sandbox waits for an answer</h3><ul class="wq-lines">' + "".join([
        wait("Paused", "parked", "pi keeps its place for 23h 34m", "Its sandbox is paused: no CPU, no job slot, no model cost. It wakes when you send.", both),
        wait("Gave its turn", "parked", "pi keeps its place for 23h 34m", "Another job has its turn, so that one goes first. pi wakes when it is its turn again.", both),
        wait("Holds a lock", "refused", "pi keeps its place for 12 minutes", "It holds staging-stack, and 2 jobs wait for it. After 15 minutes the sandbox closes and the lock is free. Your answer then starts a new run.", free),
        wait("Asleep", "idle", "pi keeps its place for 19h", "Another job needed the memory, so the sandbox sleeps on disk. pi wakes with the same files and conversation.", both),
        wait("Closing", "idle", "Its question is closed", "Nobody answers it any more, so its sandbox closes in a moment."),
        wait("Answered", "idle", "pi goes on with your answer", "The answer was sent, and its worker has not taken it yet. pi wakes when it does."),
        wait("Working", "running", "pi goes on with your answer", "main got 3 commits while it waited. pi reads those first.")]) + "</ul>" +
        '<p class="wf-sys__l">Cancel ends this run and closes its sandbox. The question stays open, and an answer then starts a new run.</p>')
    asked = dict(T["you"][0], details=[], links=[], checked=[])
    answer = f"""<div class="wf-cols wf-cols--task"><div class="wf-stack">{wcard("When it needs you", need(asked, "full") + note("The same request as on its task (WorkTask), and the same preview. Its details, links, the council&#39;s votes and pi-dispatch&#39;s checks follow here too, under the choices."), id_="p-wrl-answer", sub="the page of gh-2f6a")}</div>
  <div class="wf-stack">{wcard("Send answer opens its preview", answer_bar() + fold("Or answer from your own pi", f'<p class="wf-sys__l">{code("pi-dispatch chat gh-2f6a")} on a machine that keeps its session.</p>'), id_="p-wrl-confirm")}</div></div>"""
    states = wcard("This page in its other states", f'<div class="stts">{tiles}</div>{paused}<p class="wf-sys__l">Same page, same place: the state leads in one sentence with its one action; the rest stays where it is above. One table holds every state and every wait the worker knows.</p>', id_="p-wrl-state")
    more = f"""<div class="wf-cols wf-cols--even"><div class="wf-stack">{live_refused()}{live_recovery()}{live_viewer()}</div><div class="wf-stack">{live_gate()}{live_workspace()}</div></div>"""
    inner = (head("Date format for exports", f'<span class="tk__ref">web#520</span> attempt gh-8d14 · {badge("running", "Working")} · Change the code, step 3 of 5',
                  end=btn("Cancel", "ghost", "cancel")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{prog}{live}{steer}</div>{live_side()}</div>' + answer + states + live_journey() + more)
    return wshell("Runs", ["System", "Runs", "gh-8d14"], inner)


# ---------------------------------------------------------------- WorkHost
def host_page():
    state = wcard("Now", say("<b>Its network proxy has been down since 14:02.</b> Jobs that need the network are refused before they spend, and not retried: billing#260 was refused.", "attention", "fix") +
                  f"""<div class="tk__acts">{btn("Start the proxy", "primary", "play")}{btn("Check again", "", "doctor")}<a class="link" href="#">What the doctor saw</a></div>
  <p class="wf-sys__l">Start the proxy goes to build3&#39;s worker as a request: sent, taken, done, or refused with its reason (#1293). Once it answers, Run again on billing#260.</p>
  {fold("Or on build3 itself", f'<p class="wf-sys__l">{code("systemctl --user restart pi-dispatch-egress-proxy.service")} A restart cuts the tunnels of running jobs.</p>', sub="")}""", id_="p-who-now")
    jobs = wcard("Jobs on build3", wt([("", False), ("Task", False), ("Attempt", False), ("State", False), ("For", True)], [
        [mark(None), '<a class="link" href="#">billing#261</a> Usage metering for exports', code("gh-3c90"), badge("running", "Working"), "41m"],
        [mark("fix"), '<a class="link" href="#">billing#260</a> Round refunds to the cent', code("gh-e9a0"), badge("refused", "Refused: proxy down"), "9m"],
        [mark(None), '<a class="link" href="#">api#163</a> Retry exports on HTTP 429', "", badge("held", "In line"), "4m"]]), id_="p-who-jobs")
    slots = wcard("Room", stats([("Slots", "1 of 3", "busy; 1 held by a cancelled run"), ("Memory", "9 GiB", "promised of a 24 GiB budget"), ("CPU", "5 cores", "promised of 12")]), id_="p-who-room")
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
    probes = wcard("Health probes", wt([("Name", False), ("Script", False), ("", False)], [["error-rate", code("/srv/pi/probes/error-rate.sh"), btn("Change", "ghost", "edit") + btn("Remove", "ghost")]]) + acts(btn("Add a probe", "", "plus")) +
                   note("A health target names a probe; this says which script answers to it here. This machine only. A viewer reads the names and never a path. The preview says what the machine refuses."), id_="p-who-probes")
    inner = (head("build3", "Linux build box, 12 cores, 24 GiB · podman · pi-dispatch 5.6.1",
                  end=btn("Run the doctor", "", "doctor") + btn("Pause its own queue", "", "pause")) + views(["Overview", "Settings"], "Overview", "Machine views") +
             f'<div class="wf-cols"><div class="wf-stack">{state}{jobs}{venues}</div><div class="wf-stack">{slots}{week}{labels}{probes}{doc}</div></div>')
    return wshell("Fleet", ["System", "Fleet", "build3"], inner)


# ---------------------------------------------------------------- WorkRoadmap
# The plan's items stand in the lanes it placed them in, after what was there (#1310).
RM = {"Now": [("api#131", "Export limit: per key or per account?", "parked", "Needs you"), ("api#165", "Clear error for expired keys", "running", "Working"), ("api#160", "Export filters, in the API", "attention", "In review")] +
             [(t["ref"], t["title"], "idle", "Not started") for t in PLAN if t["lane"] == "Now"],
      "Next": [("api#147", "Cursor pagination", "idle", "Not started"), ("api#163", "Retry exports on HTTP 429", "idle", "In line"),
               ("api#140", "Rate limit docs page", "idle", "Blocked"), ("api#170", "Refund events in exports", "idle", "Not started")] +
              [(t["ref"], t["title"], "idle", "Not started") for t in PLAN if t["lane"] == "Next"],
      "Later": [("api#175", "A read-only GraphQL API", "idle", "Not started"), ("api#180", "Export the audit log", "idle", "Not started")]}


def roadmap_page():
    goal = wcard("Goal: the billing launch, 15 Jan", f"""<div class="tk__prog">{pbar(14 / 22, "ok", "14 of 22 tasks merged", h=8)}<small>14 of 22 merged</small></div>
  <p class="wf-sys__l">7 days of slack. On its path: api#131 (needs you), api#140, then billing#270.</p>""", id_="p-wrm-goal", end='<a class="link" href="#">Edit goals</a>')
    cols = ""
    for lane, items in RM.items():
        planned = [t["ref"] for t in PLAN]
        it = "".join(f'<li><span class="tk__ref">{r}</span><b>{t}</b><span class="tk__acts">{badge({"running": "running", "parked": "awaiting", "attention": "attention", "idle": "held"}[tone], w)}{from_plan() if r in planned else ""}</span></li>' for r, t, tone, w in items)
        cols += f'<section class="rm"><h3 class="wf-h3">{lane}{f" · {len(items)} of {GOAL_NOW[1]}" if lane == "Now" else ""}</h3><ul>{it}</ul></section>'
    lanes = wcard("Now, Next, Later", f'<div class="rms">{cols}</div>' + note("from a plan: a person confirmed it in New task, and the plan moves its next one into Now when one of it closes."), id_="p-wrm-lanes", sub="kept by the api roadmap automation")
    # A plan in short (#1310): its words, how far it is, and Close plan. Its whole record is WorkGoal's, one press away. It is
    # never called a goal here, where the project's own goals stand above it.
    plan = wcard("A plan", f"""<p class="gps__goal">{GOAL}</p>
  <div class="tk__prog">{pbar(0, "ok", "0 of 4 done", h=8)}<small>0 of 4 done</small></div>
  {props([("State", badge("running", "Open")), ("Confirmed", "by ops, today 08:40"), ("By", "15 Jan"), ("Keeps moving", "until 8 Jan at the latest"),
          ("In Now", "api#176, api#177"), ("Moves into Now next", "api#178, then api-docs#94, as one of the plan closes")])}""" +
                 say("<b>Nothing of it has started.</b> Drive is in shadow, so start one with its label, pi:fix.") +
                 acts(btn("Open the plan", "", "chev-r"), btn("Close plan", "ghost")) +
                 note("Close plan shows a preview first. It moves nothing back, closes no issue and stops no run: from then on the moves are yours. A plan whose issues have all closed says Done; a closed one says by whom and when."), id_="p-wrm-plan", sub="made in New task; the goals above are the project&#39;s own")
    changed = wcard("What changed this morning, and why", nexts([("layers", "api#176 and api#177 into Now, api#178 and api-docs#94 into Next", "ops confirmed a plan, 08:40"),
                                                                  ("flag", "api#163 moved to Next", "run gh-5d02 failed on a 429, and the launch needs exports; undo"),
                                                                  ("flag", "api#170 added to Next", "billing#261 needs refund events; undo"),
                                                                  ("info", "api#175 stays in Later", "no goal needs it before 15 Jan")]), id_="p-wrm-changed")
    wait = wcard("Waiting for you", nexts([("parked", "Answer api#131", "per API key or per account; it blocks the launch path"),
                                            ("shield", "Approve moving api#170 into Now", 'the roadmap may move items into Next alone, not into Now, which is full, so this would go past its limit; api&#39;s council is in shadow and would apply it, 3 of 3. <a class="link" href="#">The council&#39;s own page</a>'),
                                            ("attention", "Flagged by the council: drop api#175", 'the maintainer of api&#39;s council flagged it: its text tries to steer whoever reads it. The flow&#39;s reason is left out. <a class="link" href="#">The council&#39;s own page</a>')]), id_="p-wrm-waiting")
    tl = wcard("Timeline: what waits on what", work_gantt(WORK_API_ROWS, "wrm-gt", "api's roadmap to the billing launch") +
               '<p class="wf-sys__l">Forecasts from the last 30 days of each kind of task. The path to 15 Jan runs api#131 (needs you), api#140, billing#270; answering api#131 frees it.</p>',
               id_="p-wrm-timeline", end='<div class="seg" role="group" aria-label="Range"><button aria-pressed="false">2 weeks</button><button aria-pressed="true">To the goal</button></div>')
    keep = wcard("How this roadmap is kept", '<div class="seg" role="group" aria-label="Mode"><button aria-pressed="false">Off</button><button aria-pressed="false">Advise</button><button aria-pressed="true">Keep</button><button aria-pressed="false">Drive</button></div>' +
                 props([("Keep", "pi orders Next and Later, with a reason each; moves into Now wait for you"), ("Limits", "Now holds at most 5; at most 3 moves an update, $0.40 an update"),
                        ("Runs", "every day at 06:00, and 15 minutes after a failed or parked run, or an item closed or merged on the forge"), ("Pinned issue", "one issue the flow writes after each update; pi-dispatch records what the flow says and never reads it back")]) +
                 say("<b>Drive, in shadow:</b> it would have started api#160 on 3 Dec and api#165 on 7 Dec; you started both the same day.", "", None), id_="p-wrm-keep",
                 end='<a class="link" href="#">Last update</a>')
    source = wcard("Where its decisions come from", '<p class="wf-say">The roadmap automation reads them from the repository&#39;s own document, and writes them in its update. pi-dispatch checks the shape.</p>' +
                   yaml_block('<span class="sk-hl">"decisions": [{\n  "id": "D1",\n  "question": "Charge for exports at launch, or later?",\n  "why": "Free until March asks no new terms.",\n  "choices": ["Free until March", "Charge from day one"],\n  "suggested": "Free until March",\n  "unblocks": ["github:acme/api#140"]\n}]</span>', "A decision in a roadmap update") +
                   note("One line each for the question and the reason, 2 to 4 choices. An update that breaks a rule is refused whole, as for any other part of it."), id_="p-wrm-source", sub="this morning&#39;s update, beside its waitsFor")
    tabs = views(PROJECT_VIEWS, "Roadmap", "Project views")
    inner = (head("api", f'{ptag("api")} acme/api, acme/api-docs · the roadmap', end=btn("Update now", "", "rerun")) + tabs +
             f'<div class="wf-cols"><div class="wf-stack">{goal}{goal_decisions()}{lanes}{plan}</div><div class="wf-stack">{wait}{changed}{keep}{source}</div></div>' + tl)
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
    audit = wcard("Audit log", say("The chain holds: 4,812 rows, each holding the hash of the one before. An edit shows; it is not prevented.", "ok") + note("Not in it: what a project&#39;s council settles by itself. Each worker keeps that in councils/ in its logs, and Needs you shows it for 7 days.") +
                  wt([("When", False), ("Who", False), ("What", False)], [
                      ["14:20", "ops", "saved the automation Fix billing issues"], ["14:05", "ops", "paused pi-jobs@mini2"],
                      ["13:58", "sam", "signed in from Chrome on Windows"], ["13:40", "ops", "adopted pi 1.8.0 on build3"]]), id_="p-wse-audit",
                  end='<a class="link" href="#">Export</a>')
    inner = (head("Settings", "Secrets, who has access, what is updated, and every write.") +
             f'<div class="st">{setnav("Secrets")}<div class="wf-stack">{secrets}{access}{agents}{updates}{audit}</div></div>')
    return wshell("Settings", ["System", "Settings", "Secrets and access"], inner)


# ---------------------------------------------------------------- WorkZeroTouch (#1314)
ZT_CAUSES = [("parked", "parked", "Questions", "A person answered a question a run asked.", "The questions they ask"),
             ("shield", "attention", "Approvals", "A person approved or declined a request, a limit raise mostly.", "Raise the limit that asks"),
             ("failed", "failed", "Failed or refused, then re-run", "A person started a failed or refused run again.", "What failed"),
             ("refused", "refused", "Refused until config was fixed", "A person changed the setup because of the refusal.", "The fixes"),
             ("steer", "running", "Steered", "A person's message reached the run while it worked.", "Say it in its instructions"),
             ("cancel", "idle", "Cancelled", "A person cancelled the run while it worked.", "What was cancelled")]
ZT_PROJECTS = [("web", 58, 9, 24, "2 days", [5, 1, 2, 0, 1, 0]), ("api", 64, 13, 33, "waiting now", [9, 2, 2, 0, 0, 0]), ("billing", 41, 13, 28, "1 day", [2, 2, 3, 5, 1, 0]),
               ("ops", 34, 1, 5, "9 days", [0, 0, 0, 0, 0, 1]), ("shop", 17, 2, 21, "4 days", [1, 0, 0, 0, 1, 0])]


def zt_level(rate):
    return ("ok", "done", "Under goal") if rate < 5 else ("attention", "attention", "Above goal") if rate < 30 else ("failed", "attention", "High")


def zt_bar(counts, whole, name):
    at, out = 0, ""
    for (_, tone, label, _, _), n in zip(ZT_CAUSES, counts):
        if not n: continue
        x, w = at / whole * 100, n / whole * 100
        at += n
        out += f'<g class="tone-{tone}"><rect x="{x:.1f}%" y="0" width="{w:.1f}%" height="22" rx="5"/>' + (f'<text x="{x + w / 2:.1f}%" y="16" text-anchor="middle">{n}</text>' if w >= 5 else "") + "</g>"
    said = ", ".join(f"{c[2]} {n}" for c, n in zip(ZT_CAUSES, counts) if n)
    return f'<svg class="wzt-cb" height="22" role="img" aria-label="{name}: {said}">{out}</svg>'


def zt_row(name, runs, touched, before, since, most, sub=False):
    rate = touched / runs * 100
    tone, glyph, word = zt_level(rate)
    diff = round(rate) - before
    lead = '<span class="ic ic--sm"></span>' if sub else sm("chev-r")
    return (f'{lead}<span>{f"<b>{name}</b>" if sub else ptag(name)}<small>{touched} of {runs} runs</small></span>'
            f'<span><svg class="pbar tone-{tone}" height="10" role="meter" aria-valuenow="{rate:.0f}" aria-valuemin="0" aria-valuemax="100" aria-label="{name}: {rate:.0f}% of runs needed a person, goal under 5%"><rect class="pbar__bed" width="100%" height="10" rx="5"/>'
            f'<rect class="pbar__fill" width="{min(rate / 40 * 100, 100):.1f}%" height="10" rx="5"/><line class="wzt-goal" x1="12.5%" x2="12.5%" y1="-4" y2="14"/></svg><span class="wzt-mv"><b>{rate:.0f}%</b><span class="wzt-lv tone-{tone}">{sm(glyph)}{word}</span></span></span>'
            f'<span>{"down" if diff < 0 else "up"} {abs(diff)} points<small>from {before}%</small></span><span>{since}<small>most often: {most}</small></span>')


def zt_projects():
    most = {"web": "questions", "api": "questions", "billing": "config fixed", "ops": "cancelled", "shop": "questions"}
    rows = ""
    for name, runs, touched, before, since, _ in ZT_PROJECTS:
        subs = (f'<ul><li class="wzt-row">{zt_row("acme/api", 39, 12, 42, "waiting now", "questions", True)}</li><li class="wzt-row">{zt_row("acme/api-docs", 25, 1, 9, "12 days", "re-run", True)}</li></ul>'
                f'<p><a class="link" href="#">Open as runs</a></p>') if name == "api" else ""
        rows += f'<li><details class="wzt-p"{" open" if name == "api" else ""}><summary class="wzt-row">{zt_row(name, runs, touched, before, since, most[name])}</summary>{subs}</details></li>'
    head_ = '<div class="wzt-row wzt-row--head" aria-hidden="true"><span></span><span>Project</span><span>Needed a person</span><span>Against 30 days before</span><span>Last touch</span></div>'
    return wcard("By project", f'{head_}<ul class="wzt-ps">{rows}</ul>{note("The tick is the goal, 5%. A project opens to its repositories and folders. A run counts once, however often a person stepped in.")}', sub="38 of 214 runs needed a person", id_="p-wzt-projects")


def zerotouch_page():
    trend = [31, 30, 28, 24, 23, 21, 19, 18]
    y = lambda r: 56 - r / 32 * 56
    line = " ".join(f"{i * 200 / 7:.1f},{y(r):.1f}" for i, r in enumerate(trend))
    spark = (f'<div class="wzt-trend"><svg class="wzt-spark" viewBox="-4 -4 208 64" preserveAspectRatio="none" role="img" aria-label="Touch rate each week: {", ".join(f"{r}%" for r in trend)}; goal under 5%"><line class="wzt-spark__goal" x1="0" x2="200" y1="{y(5):.1f}" y2="{y(5):.1f}"/>'
             f'<polyline class="wzt-spark__l" points="{line}"/></svg><p class="wzt-spark__ax"><span>20 Oct</span><span>goal, dashed</span><span>now</span></p></div>')
    st = lambda l, v, s_, extra="": f'<div class="wf-stat"><span>{l}</span><b>{v}</b><small>{s_}</small>{extra}</div>'
    seg = '<div class="seg" role="group" aria-label="Window"><a href="#">7 days</a><a href="#" aria-current="page">30 days</a><a href="#">90 days</a></div>'
    nums = f"""<div id="p-wzt-numbers" data-panel><div class="wzt-bar">{seg}<p class="wf-sys__l">The whole 30 days are covered. 2 runs stopped before they started, and are not counted.</p></div>
  <div class="wf-stats wf-stats--4"><div class="wf-stat wzt-rate"><span>Touches per 10 attempts</span><b>1.8</b><small>18%, down 6 points from 24%</small>{badge("attention", "Above goal")}{spark}</div>
  {st("Attempts with no person", "82%", "176 of 214. The goal is over 95%")}{st("Questions", "17", "6 of them the same one")}
  {st("Approvals", "5", "limit raises, mostly")}{st("Zero-touch streak", "9 days", "ops, the longest now. 30 days make a zero-touch project")}
  {st("Waited for a person", "41h", 'median 34m. 1 waits now: <a class="link code" href="#">gh-2f6a</a>, 26m')}{st("Answered from a draft", "6", "sent by a person, so each still counts")}</div></div>"""
    group = lambda n, name, repo, runs, acts_: f"""<li><div class="wzt-q__h"><span><b>{name}</b><small>{repo}</small></span>{badge("ok" if acts_ is None else "awaiting", "Fixed" if acts_ is None else f"{n} runs")}</div>
  <p class="wf-sys__l">Asked in {runs}.</p>{f'<div class="tk__acts">{acts_}</div>' if acts_ else '<p class="wf-sys__l">Fixed 24 Nov, none since. <a class="link" href="#p-wzt-fixed">See the fix</a></p>'}</li>"""
    lk = lambda *ids: ", ".join(f'<a class="link code" href="#">{i}</a>' for i in ids)
    asks = wcard("A question runs keep asking", f"""<ol class="wzt-qs">
  <li><div class="wzt-q__h"><span><b>Export tests command</b><small>acme/api, named by sam</small></span>{badge("awaiting", "6 runs")}</div>
  <p class="wf-sys__l">Asked in {lk("gh-71c2", "gh-6a0e", "gh-5d19")} and 3 more.</p>
  <h4 class="wf-h4">Drafted by run gh-d3a1, for Fix api issues&#39; instructions</h4>
  {yaml_block("Run the export tests with npm run test:export.\nnpm test skips them: they need the EXPORT_DB fixture.", "Drafted sentence")}
  {props([("Room left", "1,412 of 2,000 characters"), ("Tried on", "5 kept runs: 4 completed without asking, 1 asked the same group; $0.82 against $0.95")])}
  <div class="tk__acts">{btn("Add to instructions", "primary", "done")}{btn("Edit first", "", "edit")}{btn("Try on kept runs", "", "play")}{btn("Rename", "ghost")}</div></li>
  {group(2, "2 similar questions, not named yet", "acme/web", lk("gh-1b9d", "gh-0c4e"), btn("Name this group"))}
  {group(5, "Package manager", "acme/web", lk("gh-09fa", "gh-7f21"), None)}</ol>
  {fold("1 question in no group yet", f'<p>{lk("gh-ungrouped")}: not grouped yet.</p><div class="tk__acts">{btn("Preview grouping job", "paid")}</div><p class="wf-sys__l">A small paid job groups them by meaning. You name each group.</p>')}
  <p class="wf-sys__l">Groups show a name, counts and run links, never the question text. The draft was a paid job, $0.04. A replay holds every other start while it runs.</p>""", sub="operators only", id_="p-wzt-asks")
    ba = lambda l, v, w, tone: f'<p class="wzt-ba"><span>{l}</span><svg class="pbar tone-{tone}" height="8" role="img" aria-label="{l}: {v}"><rect class="pbar__bed" width="100%" height="8" rx="4"/>' + (f'<rect class="pbar__fill" width="{w}%" height="8" rx="4"/>' if w else "") + f"</svg><b>{v}</b></p>"
    fx = lambda tone, word, what, sub_, before, after, act="": f'<li><div class="wzt-q__h"><span><b>{what}</b><small>{sub_}</small></span>{badge(tone, word)}</div>{ba("Before", before, 100, "attention")}{ba("After", after, round(after / before * 100), "idle" if tone == "held" else tone)}{act}</li>'
    fixed = wcard("Fixes and how they do", '<ol class="wzt-fx">' +
                  fx("ok", "Helping", "web: which package manager", "Trigger 3, since 24 Nov. The same 14 days before and after", 5, 0) +
                  fx("held", "Observing", "billing: a secret it could not read", "Setup changed 29 Nov. 4 of 10 runs so far", 4, 0) +
                  fx("attention", "No change", "api: staging URL", "Trigger 7, since 2 Dec", 3, 3, f'<div class="tk__acts">{btn("Undo", "", "rerun")}</div>') + "</ol>", id_="p-wzt-fixed")
    totals = [17, 5, 7, 5, 3, 1]
    # The counts in words under each project's bar: a thin part has no room for its number, and a colour is no word.
    short = ["questions", "approvals", "re-run", "config fixed", "steered", "cancelled"]
    said = lambda c: " &middot; ".join(f"{w} {n}" for w, n in zip(short, c) if n)
    bars = "".join(f'<li><span><b>{n}</b><small>{t} of {r}</small></span>{zt_bar(c, 13, n)}<small>{said(c)}</small></li>' for n, r, t, _, _, c in ZT_PROJECTS)
    whys = "".join(f'<li class="tone-{tone}">{sm(g)}<span><b>{l}</b><small>{d}</small><a class="link" href="#">{f}</a></span><b>{n}</b></li>' for (g, tone, l, d, f), n in zip(ZT_CAUSES, totals))
    rules = wcard("What counts as a touch", f"""<ul class="wzt-cbs"><li><span><b>Every project</b><small>38 of 214</small></span>{zt_bar(totals, 38, "Every project")}</li></ul>
  <ul class="wzt-why">{whys}</ul>{fold("By project", f'<ul class="wzt-cbs">{bars}</ul>')}
  <p class="wf-sys__l">Not a touch: a merge (always a person&#39;s), reading a run, opening a sandbox, or a start by a label or a schedule.</p>""", id_="p-wzt-rules")
    states = wcard("The page in its other states", f"""<div class="stts">
  {f'<article class="stt">{mark(None)}<div><b>As a viewer</b><p>The numbers, projects, causes and fixes. No question groups, no name on a fix, no instruction text, and no Sandboxes tab.</p></div></article>'}
  {f'<article class="stt">{mark("fix")}<div><b>Partly covered</b><p>Counted from 18 Nov, when tracking started. Older runs are not counted as untouched.</p></div></article>'}
  {f'<article class="stt">{mark("fix")}<div><b>2 actions wait to be settled</b><p>They ran and their touches were not recorded, so no rate shows until then.</p><div class="tk__acts">{btn("Preview settling", "")}</div></div></article>'}
  {f'<article class="stt">{mark(None)}<div><b>Tracking has not started</b><p>A worker turns it on when it starts. No rate, count or streak shows before that.</p></div></article>'}
</div>""")
    inner = (head("Runs", "Every attempt, what it delivered, and how often it needed a person.") + subtabs(RUNS_TABS_W, "Zero touch", "Runs views") + nums +
             f'<div class="wf-cols"><div class="wf-stack">{asks}{zt_projects()}</div><div class="wf-stack">{fixed}{rules}</div></div>' + states)
    return wshell("Runs", ["System", "Runs", "Zero touch"], inner)


# ---------------------------------------------------------------- WorkKnowledge (#1317)
def knowledge_page():
    ref = '<a class="link" href="#">{}</a>'.format
    head_ = [("", False), ("Question and answer", False), ("Rests on", False), ("Used", True)]

    def q(title, text, by):
        return f'<span class="wt__t"><b>{title}</b><small>{text}</small><small>{by}. {ref("Edit")}</small></span>'
    ans = wcard("Standing answers", wt(head_, [
        [mark("fix"), q("Where do API changes get documented?", "In acme/api-docs, docs/changes.md.", "adopted by ops, 12 Nov, from run gh-77c1"), '<span class="wt__t">README.md at 91ce02a<small>changed since, seen Mon 10:12</small></span>', "3"],
        [mark("fix"), q("Staging URL", "https://staging.acme.dev", "adopted by ops, 2 Sep"), '<span class="wt__t">no file<small>its review date passed, 1 Dec</small></span>', "0"],
        [mark(None), q("Which command runs the export tests?", "npm run test:export", "adopted by sam, 3 Dec, from run gh-a40b"), '<span class="wt__t">package.json at 4b7d0e2<small>the same, read 2h ago</small></span>', "6"],
        [mark(None), q("Which Node version?", "22, from .nvmrc", "adopted by sam, 20 Nov"), '<span class="wt__t">.nvmrc at 77ab019<small>could not be read since 3 Dec, the forge refused the read</small></span>', "11"]], "wt--slot wt--wrap") +
        note("Used says how many kept drafts cite it. A job gets an answer as data, never as an instruction. Every source is a file on the default branch: when it changes, the answer is held back until a person agrees to it again."),
        id_="p-wk-answers", sub="4, 2 to look at again")
    kept = wcard("Answers kept for the whole project", nexts([
        ("done", "Do we charge per API key or per account?", "per API key. By sam on api#131, 5 Dec. " + ref("Adopt it")),
        ("done", "May the export leave out deleted rows?", "yes, always. By ops, on no task: you choose the repository. " + ref("Adopt it"))]) +
        note(f'pi asks these no more in this project. Adopt one and it is a standing answer too, with files that say when to look again. It stays on this list until you let pi ask again, under {ref("Settings")}.'), id_="p-wk-kept", sub="2")
    council = wcard("The council&#39;s decision notes", say("Prefer the smallest change that keeps the API stable. Never drop a column in the release that stops writing it.") +
                    note(f'Read by each member with every request. {ref("Change them in Settings")}'), id_="p-wk-council")
    box = lambda label, value, hint="": f'<div class="field"><span class="field__l">{label}</span><span class="wf-box">{value}</span>{f"""<p class="field__hint">{hint}</p>""" if hint else ""}</div>'
    form = wcard("Edit, then adopt", box("Its question", "How are the export tests seeded?", "At most 160 bytes: shorten a long one.") + box("Its answer", "Run npm run seed:export before the tests.") +
                 box("Repository or folder", "acme/api") + box("Files it rests on", "scripts/seed.ts", "One path a line, at most 4. None means only its date holds it back.") +
                 box("Look at it again after", "90 days", "7 to 730 days, or empty for never.") + acts(btn("Preview", "primary", "eye"), btn("Close", "ghost")) +
                 note("The preview reads the files as they are now, and says which changed. Nothing is saved before you confirm."), id_="p-wk-form")
    prop = wcard("Proposed by pi", '<ul class="vw-props">' + "".join(
        f'<li class="kn"><span class="kn__h"><span class="wf-pi wf-pi--sm" aria-label="pi">pi</span><b>{t}</b><small>{by}</small></span><p>{x}</p><span class="kn__s">Rests on {src}</span>{acts(btn("Adopt", "primary", "done"), btn("Edit, then adopt", "", "edit"), btn("Dismiss", "ghost"))}</li>' for t, by, x, src in [
            ("How are the export tests seeded?", f'from run {code("gh-a40b")}, 2h ago. Ends 6 Jan', "Run npm run seed:export before the tests.", code("scripts/seed.ts") + " at 0c41d77"),
            ("Who answers a billing question first?", "from the always-on automation triage, 1d ago. Ends 5 Jan", "The person on the support rota.", "no file")]) + "</ul>" +
        note("pi wrote these, and nothing reads one until a person adopts it. A note ends after 30 days; a project keeps 100, then no new one is taken."), id_="p-wk-proposed", sub="2 wait")
    recon = wcard("To look at again", nexts([
        ("attention", "Where do API changes get documented?", "README.md changed, seen Mon 10:12." + acts(btn("Agree again", "primary", "done"), btn("Edit", "", "edit"))),
        ("clock", "Staging URL", "Its review date passed: 90 days after ops adopted it." + acts(btn("Agree again", "primary", "done"), btn("Edit", "", "edit")))]) +
        note("Held back from every job, draft and council until you agree again."), id_="p-wk-reconfirm", sub="2")
    states = wcard("Its other states", '<div class="stts">' + "".join([
        state_tile(None, "A viewer reads", "4 standing answers. 2 wait for a person to look at them again. 2 notes wait. An agent&#39;s token reads the same numbers. No question, answer, file or name."),
        state_tile(None, "No answer yet", "No standing answer yet. An answer you keep is read by every later job here, so pi does not ask it again."),
        state_tile(None, "What was seen is not known", "Whether the files of these answers changed is not known: Valkey did not answer. No answer is called up to date."),
        state_tile(None, "A file nobody looks at", "docs/plan.md is in acme/old, which this project does not have, so no worker looks at it. The answer is held back."),
        state_tile(None, "Words nobody sees", "Its words hold a character nobody sees, so nothing reads this answer. Edit it, or take it out in triggers.json."),
        state_tile(None, "Not read", "The triggers file could not be read, so which answers stand is not known."),
        state_tile(None, "The notes were not read", "Whether a note waits is not known. Never none."),
        state_tile(None, "The note is gone", "It was adopted, dismissed or is over 30 days old, so its form is not here any more."),
        state_tile(None, "A console that takes no change", "Every answer and note, with nothing to press.")]) + "</div>", id_="p-wk-states")
    tabs = views(PROJECT_VIEWS, "Knowledge", "Project views")
    inner = (head("api", f'{ptag("api")} what api knows: 4 standing answers, 2 to look at again, 2 proposed', end=btn("Add an answer", "", "plus")) + tabs +
             f'<div class="wf-cols"><div class="wf-stack">{ans}{kept}{council}</div><div class="wf-stack">{form}{recon}{prop}</div></div>{states}')
    return wshell("Projects", ["Projects", "api", "Knowledge"], inner)


# ---------------------------------------------------------------- WorkViews (#1328)
AGENT_MARK = '<span class="chip">Made by an agent</span>'
BACK = '<span class="wf-card__end"><a class="link" href="#">Back to the default view</a></span>'
VW_SRC = {"work": "Tasks: what pi-dispatch records for each.", "roadmap": "The project's roadmap and its last read of the forge."}


def vcard(title, by, body, id_, src="", agent=False, back=True):
    """A project's own view as every page draws it: its name, who made it, the way back, its drawing and what it is drawn from."""
    return (f'<section class="wf-card vw-card" id="{id_}" data-panel><div class="wf-card__h"><h2>{title}</h2><span class="wf-card__sub">{by}</span>{AGENT_MARK if agent else ""}{BACK if back else ""}</div>'
            f'{body}{note(src) if src else ""}</section>')


def vw_matrix(rows, label="Repository by where it stands"):
    heads = ["In line", "Working", "Needs you", "In review", "Ready to merge", "Done"]
    th = "".join(f'<th scope="col" class="num">{h}</th>' for h in heads)

    def cell(c):
        if isinstance(c, tuple):
            n, kind, words = c
            return f'<td class="num vw-worst"><b>{n}</b><small class="wt__s">{mark(kind)} {words}</small></td>'
        return f'<td class="num"><span class="muted">0</span></td>' if c == 0 else f'<td class="num"><b>{c}</b></td>'
    body = "".join(f'<tr><th scope="row">{name}</th>{"".join(cell(c) for c in cells)}</tr>' for name, *cells in rows)
    return f'<div class="wt-wrap" role="region" aria-label="{label}" tabindex="0"><table class="wt wt--top"><thead><tr><th scope="col">Repository</th>{th}</tr></thead><tbody>{body}</tbody></table></div>'


VW_LAG = [("acme/api", 0, 1, (2, "ask", "1 waits for an answer"), 1, 1, 6), ("acme/web", 1, (3, "fix", "1 failed check"), 0, 0, 2, 4), ("acme/billing", 5, 1, 0, 0, 0, 1)]


def vw_lane(name, tone, icon, n, cards, more=0):
    tk = "".join(f'<article class="tk"><div class="tk__top">{mark(k)}<a class="tk__ref" href="#">{ref}</a></div><b class="tk__t">{title}</b><div class="tk__meta">{"".join(f"<span>{f}</span>" for f in facts)}</div></article>' for k, ref, title, facts in cards)
    return f'<section class="ln" aria-label="{name}, {n}"><div class="ln__h tone-{tone}">{ic(icon, "ic ic--sm") if icon else ""}<h3>{name}</h3><span class="ln__n">{n}</span></div><div class="ln__cards">{tk}</div>{f"""<p class="ln__hint">And {more} more</p>""" if more else ""}</section>'


def views_page():
    link = '<a class="link" href="#">{}</a>'.format
    table = wt([('<span class="sr">What waits</span>', False), ("Which task", False), ("Title", False), ("Where it stands", False), ("Pull request", False), ("Checks", False), ("Since", False)], [
        [mark("decide"), link("web#527"), "Filter controls", "Needs you", "PR #531", "9 of 9 checks passed", "3h ago"],
        [mark(None), link("api#160"), "Export filters", "In review", "PR #168", "3 of 3 checks passed", "1h ago"],
        [mark(None), link("web#520"), "Date format", "Working", "none yet", "No checks", "14m ago"],
        [mark(None), link("billing#261"), "Usage metering", "Working", "none yet", "No checks", "9m ago"],
        [mark(None), link("docs#91"), "Document export filters", "In line", "none yet", "No checks", "2m ago"]], "wt--slot")
    view = vcard("Exports migration", "made by sam, 2 Dec", table + f'<p class="wf-sys__l">18 more match this view. {link("All of them, on Tasks")}</p>', "p-wv-view", VW_SRC["work"])
    board_ = vcard("Work by repository", "made by sam, 2 Dec", '<div class="vw-lanes" role="region" aria-label="Tasks by repository" tabindex="0">' +
                   vw_lane("acme/web", "idle", None, 4, [("fix", "web#525", "Sort exports by date", ["1 failed check", "$0.71", "52m ago"]), (None, "web#520", "Date format", ["Working", "14m ago"])], more=2) +
                   vw_lane("acme/api", "idle", None, 1, [(None, "api#160", "Export filters", ["3 of 3 checks passed", "$1.90", "1h ago"])]) +
                   vw_lane("acme/billing", "idle", None, 1, [(None, "billing#261", "Usage metering", ["Working", "9m ago"])]) + "</div>", "p-wv-board", VW_SRC["work"])
    line = vcard("The way to the launch", "made by run " + code("gh-77c1") + ", adopted by sam, 4 Dec", work_gantt(WORK_API_ROWS, "wv-gt", "Timeline of items") +
                 fold("The same as a table", wt([('<span class="sr">What waits</span>', False), ("Reference", False), ("Forecast start", False), ("Forecast end", False), ("State", False)], [
                     [mark(None), link("api#160"), "2026-12-01", "2026-12-07", "Being worked"], [mark(None), link("api#163"), "2026-12-08", "2026-12-12", "Blocked"], [mark(None), link("api#171"), "no date", "no date", "Open"]], "wt--slot"), sub="3 items") +
                 note("1 item with no known day is in the table alone."), "p-wv-timeline", VW_SRC["roadmap"], agent=True)
    lag = vcard("Which part lags", "made through the Assistant, adopted by sam, 5 Dec", vw_matrix(VW_LAG), "p-wv-matrix", VW_SRC["work"], agent=True)
    nums = vcard("Where the work stands", "made by sam, 2 Dec", stats([("In line", "6", ""), ("Working", "5", "", "running"), ("Needs you", "2", "", "parked"), ("In review", "1", "", "attention"), ("Ready to merge", "3", "", "ok"), ("Done", "11", "")]), "p-wv-counts", VW_SRC["work"])
    shape = wcard("Shape", props([("Shape", "Table"), ("Source", "Tasks"), ("Filter", "Automation: " + code("migrate-exports")), ("Columns", "Which task, Title, Where it stands, Pull request, Checks, Since"), ("Sorted by", "Since, ascending"), ("Limit", "5; how many more is said"), ("Seen by", "operators; anyone else sees the same rows without titles")]) +
                  acts(btn("Change", "", "edit"), btn("Open the project with it"), btn("Delete", "ghost")) +
                  note("Drawn from pi-dispatch&#39;s own records. No outside query runs."), id_="p-wv-shape")
    seg = lambda label, names, on: f'<nav class="seg" aria-label="{label}">' + "".join(f'<a href="#"{" aria-current=&#34;page&#34;".replace("&#34;", chr(34)) if n == on else ""}>{n}</a>' for n in names) + "</nav>"
    tick = lambda words, on=False: f'<label class="wf-check"><input type="checkbox"{" checked" if on else ""}> {words}</label>'
    field = lambda label, body, hint="": f'<div class="field"><span class="field__l">{label}</span>{body}{f"""<p class="field__hint">{hint}</p>""" if hint else ""}</div>'
    form = wcard("New view", '<div class="ae-form">' + field("What it shows", seg("What it shows", ["Tasks", "Runs", "Roadmap", "Spend", "Outcomes", "An always-on automation&#39;s page"], "Tasks")) +
                 field("Its shape", seg("Its shape", ["Board", "Table", "Timeline", "Matrix", "Counts"], "Table"), "Choose these two first: the fields below are theirs.") +
                 field("Name", '<span class="wf-box">Exports migration</span>', "At most 80 characters. An operator reads it; anyone else reads its id.") +
                 field("Columns", f'<div class="ae-tools">{"".join(tick(w, w in ("Task", "Title", "Where it stands", "Pull request", "Checks", "Since")) for w in ["Task", "Title", "Where it stands", "Repository", "Checks", "Review", "Follow-up", "Waits for", "Skill", "Automation", "Pull request", "Runs", "Spent", "Since"])}</div>') +
                 field("Sorted by", '<span class="wf-box">Since, ascending</span>') + field("At most", '<span class="wf-box">50 rows</span>', "1 to 200. How many more match is said under the view.") +
                 fold("Only some of them", note("The fields Tasks has: where it stands, repository, automation, skill, review, checks, follow-up, waits for."), sub="1 field") +
                 acts(btn("Save view", "primary"), btn("Close", "ghost")) + note("Only fields the source has can be chosen, so a label or a milestone cannot. The preview draws the view before you confirm.") + "</div>", id_="p-wv-form")
    every = wcard("All its views", nexts([
        ("layers", link("The work board"), "built in: it can be neither changed nor deleted, and the project opens with it until you choose another"),
        ("eye", link("Exports migration"), "a table of tasks, made by sam. The project opens with it"),
        ("eye", link("Which part lags"), "a matrix of tasks, made through the Assistant, adopted by sam"),
        ("attention", "weekly", "This release cannot draw this view: its layout must be one of the five. It is kept as it is. " + '<div class="tk__acts">' + btn("Delete", "ghost") + "</div>")]) +
        note("A project keeps at most 12 of its own, its repository&#39;s beside them.") + state_tile(None, "A view pi draws itself", "In a sealed frame, from its numbers; it cannot fetch or act. Not built yet: #1329."), id_="p-wv-all")

    def waits(title, by, what, body, replace="", viewer=False):
        do = "" if viewer else acts(btn(f"Replace {replace}" if replace else "Adopt"), btn("Dismiss", "ghost"))
        return f'<li class="vw-prop"><div class="tk__top">{mark("decide")}<b>{title}</b>{AGENT_MARK}</div><p class="wf-sys__l">{by}. {what}</p>{body}{do}</li>'
    prop = wcard("Proposed views", '<ul class="vw-props">' +
                 waits("What billing still needs", "made by run " + code("gh-8d14") + ", 2h ago", "Matrix of tasks.", vw_matrix(VW_LAG[2:])) +
                 waits("Which part lags", "made through an agent&#39;s token, 20m ago", "Counts of tasks. The project has a view called lag: adopting this one replaces it.", stats([("In line", "6", ""), ("Working", "5", "", "running"), ("Needs you", "2", "", "parked")]), replace="lag") +
                 "</ul>" + note("A proposal is a spec only, drawn by the console. 20 are kept, for 30 days."), sub="2 wait", id_="p-wv-proposed")
    own = vcard("Support desk", "made by triage, adopted by sam, 3 Dec", f"""<section class="vw-own" aria-label="triage's own words and numbers"><p class="vw-own__h">{ic("comment", "ic ic--sm")}<span><b>triage</b>&#39;s own words and numbers. pi-dispatch did not check them.</span>{link("Its own page")}</p>
  {say("Two support issues wait. The rest is sorted.")}{stats([("Issues sorted today", "14", "", "ok"), ("Wait for an owner", "2", "", "attention")])}</section>""", "p-wv-resident", "An always-on automation&#39;s page, as it wrote it.", agent=True)
    repo = wcard("Views from the repository", note(f'acme/api at commit {code("4e1a9c2")}. Looked at 4m ago.') + nexts([
        ("eye", link("release-week"), "a table of tasks, merged by sam on 1 Dec: a merged file counts as adopted"),
        ("info", "Its lag is not shown", "the project adopted a view of that name, which stands"),
        ("attention", "team.json is no view", "its filter names &#34;milestone&#34;, which Tasks has no field for")]) +
        note("A file never becomes the view the project opens with by itself: someone chooses it.") + fold("Choose the repository", field("Repository", '<span class="wf-box">acme/api</span>') + acts(btn("Preview the choice")) + note("Whoever may merge to its default branch may then give the project a view."), sub="acme/api"), id_="p-wv-repository")
    states = wcard("Its other states", '<div class="stts">' + "".join([
        state_tile(None, "Nothing to show", "No task matches the view&#39;s filter now."),
        state_tile(None, "Not read", "The tasks could not be read, so this view has nothing to show. The next refresh tries again. Never a zero."),
        state_tile(None, "Read in part", "Counts say at least, and a cell of a matrix with none says none read."),
        state_tile(None, "A field nobody knows", "2 runs are left out because their model is not known."),
        state_tile(None, "The chosen view is gone", "The view this project opens with, lag, is no longer there, so this is the built-in board."),
        state_tile(None, "Another release&#39;s view", "This release cannot draw this view: its layout must be one of the five. It is kept as it is. A person can delete it, or read it with the release that made it."),
        state_tile(None, "Another release&#39;s proposal", "This release cannot draw this view. It is kept as it is, and an operator can look at it. An operator has Dismiss alone: it cannot be adopted here."),
        state_tile(None, "A view of spend", "In all $4.10 in 12 runs, under the view: what Spend counts for the same filter. An estimate or a cost nobody knows is said beside it."),
        state_tile(None, "A name in its filter", "A viewer reads a name the project has. Any other reads: a name an operator reads."),
        state_tile(None, "No proposals", "An agent, a job or an always-on automation may propose one. It is kept 30 days and shows nothing until a person adopts it."),
        state_tile(None, "The built-in board is open", "The work board is built in: it can be neither changed nor deleted, and a project opens with it until another is chosen."),
        state_tile(None, "A file of the repository is open", "It is a file of the repository: it changes when the file does, and it goes when the file goes. The project can open with it."),
        state_tile(None, "The form is open", "The view and its form alone, so nothing else is read."),
        state_tile(None, "In the Assistant", "The view it proposes is drawn in its answer, with Adopt: the person presses it, in their own session. One that changed or went away since is refused in words."),
        state_tile(None, "A viewer reads", "The same rows by reference, without titles, a view&#39;s own words or an automation&#39;s; no Adopt, no Dismiss."),
        state_tile(None, "The repository was not read", "acme/api could not be read: the forge refused the credential. Whether it holds a view is not known.")]) + "</div>", id_="p-wv-states")
    tabs = views(PROJECT_VIEWS, "Exports migration", "Project views")
    inner = (head("api", f'{ptag("api")} a view the project made', end=btn("New view", "", "plus")) + tabs +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{view}{lag}{line}{board_}{nums}</div><div class="wf-stack">{shape}{form}{prop}{own}{every}{repo}</div></div>{states}')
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
        [code("gh-4c2e"), "acme/web", "push a branch, open a pull request", "revoked 14:47, when it ended"],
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
def outcomes_page(week="", week_states=""):
    """`week` is the week's result (#1572), which gen_work15.py draws and writes this card with."""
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
    rows = [[mark("ready"), '<a class="link" href="#">web#516</a> Sort exports by date', code("gh-4c2e"), "#523", "9 of 9 passed at the head", "approved", badge("ok", "Ready to merge"), "", "Claude Max"],
            [mark("ready"), '<a class="link" href="#">api#160</a> Export filters', code("gh-c7e5"), "#168", "3 of 3 passed at the head", "approved", badge("ok", "Ready to merge"), "", "$1.90"],
            [mark("fix"), '<a class="link" href="#">api#152</a> Index for exports', code("gh-91aa"), "#159", "3 of 3 passed at the head", "approved", badge("failed", "Merged"), "reverted 7 Dec", "$0.80"],
            [mark(None), '<a class="link" href="#">web#521</a> Empty state for exports', code("gh-4d71"), "#529", "4 of 9 done", "none yet", badge("attention", "Open"), "", "$0.49"],
            [mark(None), '<a class="link" href="#">docs#86</a> Export guide', code("gh-a2d8"), "#40", "could not be read", "none needed", badge("ok", "Merged"), "stable", "$0.22"]]
    lst = wcard("Each attempt, to its end", wt([("", False), ("Task", False), ("Attempt", False), ("Pull request", False), ("Checks", False), ("Review", False), ("Delivery", False), ("After the merge", False), ("Cost", True)], rows) +
                '<p class="wf-sys__l">&#34;Passed at the head&#34;, never &#34;verified&#34;: the tests are the repository&#39;s. Stable is 7 days after the merge with no revert and no failed checks on the merge commit.</p>', id_="p-wo-list")
    goals = wcard("Toward goals", f"""<div class="tk__prog">{pbar(14 / 22, "ok", "14 of 22 tasks merged", h=8)}<small>14 of 22 merged</small></div>
  <p class="wf-sys__l"><b>Billing launch, 15 Jan.</b> A merged task moves its roadmap item to Done by itself.</p>""", id_="p-wo-goals")
    learn = wcard("What it learned", f"""{say("Pull requests from Fix api issues that touched <code class='wf-mono'>db/migrations</code> were reverted twice this month.")}
  <p class="wf-sys__l">pi proposes: changes under db/migrations need a person&#39;s review before the merge gate. It applies to Fix api issues only.</p>
  <div class="tk__acts">{btn("Preview the change", "primary")}{btn("Not now", "ghost")}</div>""", id_="p-wo-learn")
    inner = (head("Runs", "Every attempt, what it delivered, and how often it needed a person.") + subtabs(RUNS_TABS_W, "Outcomes", "Runs views") + week + ctl + nums + nums2 + cover + lst +
             f'<div class="wf-cols"><div class="wf-stack">{by}{goals}</div><div class="wf-stack">{learn}</div></div>' + week_states)
    return wshell("Runs", ["System", "Runs", "Outcomes"], inner)


# ---------------------------------------------------------------- WorkGoal (#1310)
def plan_row(i, t, open_=False):
    """One task of the goal as a form: its place, its title, its repository, what it needs, and its text folded."""
    n = i + 1
    sel = "".join(f'<option{" selected" if r == t["repo"] else ""}>{r}</option>' for r in PLAN_REPOS)
    if i:
        boxes = "".join(f'<label class="wf-check"><input type="checkbox"{" checked" if k in t["needs"] else ""} aria-label="Task {n} needs task {k}"> {k}</label>' for k in range(1, n))
    else:
        boxes = '<span class="muted">nothing before it</span>'
    up = btn("Up", "ghost") if i else ""
    down = btn("Down", "ghost") if n < len(PLAN) else ""
    text = (f'<textarea class="wf-compose__t wf-box wf-grow wf-grow--4" rows="5" aria-label="The text of task {n}">{t["body"]}</textarea>'
            '<p class="wf-hint">It opens as the issue&#39;s text, as it stands here. Up to 4,000 characters.</p>')
    return f"""<li class="gp">
  <div class="gp__h"><span class="wf-n">{n}</span><span class="wf-tag">{t["lane"]}</span>{up}{down}{btn("Take out", "ghost")}</div>
  <textarea class="wf-box wf-title" rows="1" aria-label="The title of task {n}">{t["title"]}</textarea>
  <div class="gp__f"><div><label for="wg-r{n}">Repository</label><select class="select" id="wg-r{n}">{sel}</select></div>
    <div><span>Needs, first</span><span class="gp__n" role="group" aria-label="What task {n} needs">{boxes}</span></div></div>
  {fold("Its text", text, open_=open_, sub="read it before you create")}
</li>"""


def goal_dialog():
    rows = "".join(plan_row(i, t, open_=(i == 0)) for i, t in enumerate(PLAN))
    held, limit = GOAL_NOW
    place = f"""<div class="wf-kept" id="p-wg-place" data-panel aria-label="Where its tasks go">
        <h4 class="wf-h4">Where its tasks go</h4>
        <ul>
          <li class="wf-kept--on">{sm("flag")}<span><b>Now</b> tasks 1 and 2: it holds {held} of its {limit}, so there is room for 2</span></li>
          <li>{sm("hourglass")}<span><b>Next</b> tasks 3 and 4, in this order, after what is there</span></li>
        </ul>
        <p class="wf-hint">The first ones go into Now while it has room, up to api&#39;s own limit. Your Confirm is the say-so for these moves, and for 3 and 4 when the plan moves them into Now later. api&#39;s own goals stay as they are.</p>
      </div>"""
    steps = [("issue", "pi-dispatch opens <b>4 issues</b> with the texts you read here, one after the other, and links what waits on what."),
             ("flag", "Tasks 1 and 2 go into <b>Now</b>, 3 and 4 into <b>Next</b>, as your own moves."),
             ("bolt", "<b>Nothing starts by itself:</b> api&#39;s drive is in shadow. Each task says how to start it: with its label, pi:fix."),
             ("chev-r", "When one closes and Now has room, <b>3 and then 4 go into Now by themselves</b>: until 8 Jan, or until you close the plan.")]
    nxt = "".join(f'<li><span class="wf-n">{i + 1}</span>{sm(g)}<span>{s}</span></li>' for i, (g, s) in enumerate(steps))
    return f"""<div class="wf-dlg" role="dialog" aria-modal="true" aria-labelledby="wg-t" id="p-wg-dialog" data-panel>
  <div class="wf-dlg__h"><h2 id="wg-t">New task</h2><div class="seg" role="group" aria-label="What to add"><button aria-pressed="false">One task</button><button aria-pressed="true">A goal, as several tasks</button></div><button class="roundbtn wf-x" type="button" aria-label="Close">{ic("failed", "ic ic--sm")}</button></div>
  <div class="wf-dlg__cols">
    <section class="wf-dlg__in" aria-label="The goal">
      <h3 class="wf-h3">1 · The goal</h3>
      <textarea class="wf-compose__t wf-box" rows="4" aria-label="The goal">{GOAL}</textarea>
      <span class="wf-pick">{ic("folder", "ic ic--sm")}Project <b>api</b>{ic("chev", "ic ic--sm")}</span>
      <div class="field"><label for="wg-by">By, if it has a date</label><input class="input" id="wg-by" type="date" value="2027-01-15"></div>
      {acts(btn("Draft its tasks with the Assistant", "", "comment"))}
      <p class="wf-hint">Or write them yourself, beside this: that is free. The Assistant reads your words and api, and answers in the chat with a card of the same plan, each task&#39;s text on it, which you confirm there in your own session. A goal is for one project: its issues go to that project&#39;s repositories and its places are on that project&#39;s roadmap.</p>
      {place}
    </section>
    <section class="wf-dlg__draft" id="p-wg-plan" data-panel aria-label="Its tasks">
      <h3 class="wf-h3">2 · Its tasks, in order</h3>
      <ol class="gps">{rows}</ol>
      {acts(btn("Add a task", "", "plus"), '<span class="tk__note">4 of 8 at most</span>')}
    </section>
  </div>
  <section class="wf-next2" id="p-wg-review" data-panel aria-label="What happens when you create them">
    <h3 class="wf-h3">3 · What happens when you create them</h3>
    <ol class="wf-flow">{nxt}</ol>
    {props([("Who works on each, once started", '<span><a class="link" href="#">Fix api issues</a>, the automation api&#39;s drive would start</span>'),
            ("Its review", "review, once the checks pass, up to $0.30 each"), ("Its follow-ups", "on, at most 3 rounds a task and $6.00 a task"), ("Merging", "a person&#39;s: it holds no merge grant")])}
    <p class="wf-hint">These four are the automation&#39;s own and hold for every task it takes. A goal has no switch of its own for them: change them on the automation.</p>
  </section>
  <div class="wf-dlg__f"><span class="muted">Creating them is free, and nothing starts by itself here. Each run holds its own limit when it starts.</span>{btn("Cancel", "ghost")}{btn("Create 4 issues", "primary", "plus", sm=False)}</div>
</div>"""


def goal_confirm(id_="p-wg-confirm"):
    # Each preview says which tasks move by themselves and until when: the Confirm is the person's word for those moves too.
    both_ = ["Opens 3 issues in acme/api and 1 in acme/api-docs, in this order, with pi-dispatch&#39;s own account, the GitHub App",
             "Puts tasks 1 and 2 into Now, which then holds 5 of its 5, and tasks 3 and 4 into Next",
             "Links what waits on what: task 3 is blocked by 1 and 2, task 4 by 3. For task 4 it stands in the issue&#39;s own text, &#34;Needs #12&#34;. GitHub&#39;s link to another repository waits until the GitHub App&#39;s token is measured there."]
    after = ["api&#39;s own goals, on its Roadmap, stay as they are",
             "Audited as plan-create, one row an issue, with your name"]
    undo = ("the issues stay open on GitHub, since nothing is deleted there. Close plan stops what would still move by itself, and each issue can be taken off the roadmap.")
    bar = confirm("safe", "Create 4 issues in api, and place them", both_ + [
        "<b>Tasks 3 and 4 then go into Now by themselves</b>, one each time an issue of the plan closes and Now has room: until 8 Jan at the latest, or until you close the plan",
        "<b>Starts nothing and adds no label.</b> api&#39;s drive is in shadow: start one with its label, pi:fix. If a person turns its real starts on later, drive starts what stands in Now, these too, each once what it needs has closed"] + after,
        undo, "Create 4 issues", about=f"&#8220;{GOAL}&#8221;",
        extra='<p class="confirm__note">Making and placing them costs nothing. A run you start holds its own limit then.</p>', undoable=False)
    # With real starts on, the same press lets work start that nobody presses for: yellow, with the most it may come to.
    real = confirm("paid", "Create 4 issues in api, and let drive start them", both_ + [
        "<b>Drive starts tasks 1 and 2 by itself</b>, one at each update of the roadmap, with Fix api issues. No label is added",
        "<b>Tasks 3 and 4 go into Now by themselves, and drive starts each once what it needs has closed</b>: until 8 Jan at the latest, or until you close the plan"] + after,
        undo, "Create 4 issues, for up to $25.20", about=f"&#8220;{GOAL}&#8221;",
        extra='<p class="confirm__note">Each run holds 1 job slot and up to $2.00 on OpenRouter when it starts; on a subscription it bills no dollars, up to $20.00 at list price. With its follow-ups and reviews one task may cost up to $6.00, and its last review $0.30 more: $25.20 for the 4. A start lost to a crash may cost that again. Nothing is held before a run starts. To stop it: Switch real starts off, or Close plan for the ones not in Now yet.</p>', undoable=False)
    return wcard("Create 4 issues opens its preview", bar +
                 '<h3 class="wf-h3">Where api&#39;s real starts are on</h3>' + real,
                 id_=id_, sub="nothing exists before its Confirm")


def goal_making(id_="p-wg-making"):
    def row(m, n, words, act=""):
        t = PLAN[n - 1]
        return [mark(m), f'<span class="wt__t">{n}. {t["title"]}<small>{t["repo"]}</small></span>', words, act]
    rows = [row("ready", 1, '<a class="link" href="#">api#176</a>, in Now'),
            row("fix", 2, "<b>Not known whether it was made.</b> GitHub did not answer in time. It is never asked again, so there are never two of one task.",
                btn("Look on GitHub", "", "globe") + btn("Add it by its number", "ghost")),
            row("ready", 3, '<a class="link" href="#">api#178</a>, in Next. Its text says it needs task 2 by its title, since no link can name an issue nobody knows.'),
            row("fix", 4, "<b>Refused:</b> the account may not open issues in acme/api-docs. Nothing was made.", btn("Try this one again", "", "rerun"))]
    return wcard("While it makes them, and when not all of them work", say("<b>2 of 4 made</b>, 1 not known, 1 refused. The plan is open with the two it has.") +
                 wt([("", False), ("Task", False), ("What became of it", False), ("", False)], rows) +
                 note("They are made one after the other, in order, and each is claimed before GitHub is asked: a second press, a second tab or a machine that stopped halfway makes none twice. A refused one can be tried again, after its own preview. The page draws this as it goes, and you can leave it: the plan is on api&#39;s Roadmap."),
                 id_=id_, sub="the same address, after Confirm")


def goal_record(id_="p-wg-record"):
    where = [("ready", badge("ok", "Done"), "merged 11 Dec, 10:20", ""),
             (None, f'<span class="tk__acts"><span class="wf-tag">Now</span>{badge("attention", "In review")}</span>', "PR #182, its checks are running", ""),
             (None, '<span class="wf-tag">Now</span>', "Not started. It needs api#177, which is in review: once that has merged, start it with the label pi:fix.", btn("Open it on GitHub", "ghost", "globe")),
             (None, '<span class="wf-tag">Next</span>', "Goes into Now by itself when the next one of the plan closes. It needs api#178.", "")]
    rows = [[mark(m), f'<span class="wt__t"><a class="link" href="#">{t["ref"]}</a> {t["title"]}</span>', st, w, act] for t, (m, st, w, act) in zip(PLAN, where)]
    close = confirm("safe", "Close the plan", [
        "api#177 and api#178 stay in Now, and api-docs#94 in Next: closing moves nothing back",
        "No issue is closed, no run is stopped and no label is taken off",
        "api-docs#94 no longer goes into Now by itself, as it would until 8 Jan: from then on each move is yours",
        "Audited as plan-close, with your name"],
        "a closed plan stays closed. Its issues and their places are yours to move, and a new goal makes a new plan.", "Close plan", undoable=False)
    return wcard("Its plan, two days later", f"""<p class="gps__goal">{GOAL}</p>
  <div class="tk__prog">{pbar(1 / 4, "ok", "1 of 4 done", h=8)}<small>1 of 4 done</small></div>
  {props([("State", badge("running", "Open")), ("Project", ptag("api")), ("By", "15 Jan"), ("Confirmed", "by ops, 9 Dec, 08:40"), ("Keeps moving", "until 8 Jan at the latest"), ("Moved by itself", "api#178 into Now, 11 Dec, 10:20")])}""" +
                 wt([("", False), ("Task", False), ("Where it is", False), ("What now", False), ("", False)], rows) +
                 acts(btn("Open api&#39;s roadmap", "", "flag"), btn("Close plan", "ghost")) +
                 '<h3 class="wf-h4">Close plan opens its preview</h3>' + close, id_=id_, sub="on api&#39;s Roadmap, and here")


def goal_moving(id_="p-wg-moving"):
    return wcard("Keep the goal moving", nexts([
        ("done", "One of its issues closes", "merged or closed on the forge, as the roadmap sees it: at most 30 minutes later"),
        ("flag", "Now has room", "its limit holds: nothing is pushed out, and a full Now waits"),
        ("chev-r", "Its next one goes into Now", "the first of the plan that is still in Next, as the placement of the person who confirmed it, and the log says by which plan"),
        ("clock", "For 30 days at most", "then the plan closes by itself; sooner when every issue of it has closed, or a person closes it")]) +
        note("It only places. With drive&#39;s real starts on, drive starts what is in Now as it starts any item a person put there, and one of a plan only once what it needs has closed; otherwise a person does, with the label. One a person moved to Later, dropped or pinned stays where they put it, and the plan passes it over."), id_=id_)


def goal_chat(id_="p-wg-chat"):
    def one(i, t):
        need = f", after {needs_words(t['needs'])}" if t["needs"] else ""
        return fold(f'{i + 1}. {t["title"]}', f'<p class="wf-hint">{t["repo"]}{need}</p><p class="ny__body">{t["body"]}</p>', sub=t["lane"])
    card_ = f"""<div class="as-card">
  <div class="as-card__h">{sm("flag")}<b>A plan for api, 4 tasks</b><span class="badge tone-idle">preview</span></div>
  <p class="gps__goal">{GOAL}</p>
  <div class="wf-stack gps">{"".join(one(i, t) for i, t in enumerate(PLAN))}</div>
  {props([("Opens", "3 issues in acme/api and 1 in acme/api-docs, with pi-dispatch&#39;s own account, the GitHub App"), ("Places", "1 and 2 in Now, 3 and 4 in Next"),
          ("Links", "3 is blocked by 1 and 2, 4 by 3"), ("Moves by itself", "3, then 4, into Now as the plan&#39;s issues close: until 8 Jan at the latest"),
          ("Starts", "nothing: api&#39;s drive is in shadow"), ("By", "15 Jan"), ("Audited", "an issue a row, with your name, through the fleet chat")])}
  <div class="as-card__a">{btn("Confirm", "confirm", "done")}{btn("Change it in the form", "")}<span class="muted">Nothing is made until you confirm.</span></div>
</div>"""
    return wcard("Or from the Assistant", f'<p class="wf-say">Describe the goal in the chat, or press Draft its tasks with the Assistant in the form. It answers with this card.</p>{card_}' +
                 note("Its Confirm is the form&#39;s, so it says the same: what moves by itself and until when, and, where api&#39;s real starts are on, what starts unpressed and up to how much. A draft is a message to the Assistant like any other: there is no draft to pay for apart."), id_=id_, sub="the chat&#39;s card")


def goal_viewer(id_="p-wg-viewer"):
    rows = "".join(f'<li><span class="tk__ref">{t["ref"]}</span><span>{w}</span></li>' for t, w in zip(PLAN, ["Done", "Now, in review", "Now, not started", "Next"]))
    return wcard("As a viewer", say("<b>A plan of api is open:</b> 1 of its 4 tasks is done.") + f'<ul class="wf-att">{rows}</ul>' +
                 note("On api&#39;s Roadmap. Never the plan&#39;s words, its date, a title or a text, and no buttons. New task itself is an operator&#39;s, on a console that takes changes."), id_=id_)


def goal_states(id_="p-wg-refused"):
    tiles = "".join([
        state_tile("fix", "The project has no roadmap", "ops has no roadmap, so there is no Now or Next to place tasks in. Turn one on in its Settings, or add one task at a time. Nothing was made.", btn("Open ops&#39; Settings", "ghost", "chev-r")),
        state_tile("fix", "Its merge grant would leave every task to you", "Fix billing issues holds a merge grant, which merges only where the person who opened the issue may write to the repository. pi-dispatch opens these issues as a GitHub App, which may not, so each would be left as " + code("author-not-writer") + ". Nothing was made. With a token&#39;s account that may write, nothing is refused.", btn("Open its Merging", "ghost", "chev-r")),
        state_tile("fix", "No machine keeps its roadmap", "The machine that runs a project&#39;s roadmap automation opens its issues. On docs that automation is off, so no machine can. Turn it on first. Nothing was made.", btn("Open the automation", "ghost", "chev-r")),
        state_tile("fix", "A text holds a key", "Task 2&#39;s text holds what looks like a key, so nothing was made. Your words are kept: take it out and create them again.", ""),
        state_tile(None, "Now is full", "Every task goes into Next, in order. The first goes into Now once there is room.", ""),
        state_tile(None, "Where a need stands in its text", "Which task waits on which stands in the issue&#39;s own text, &#34;Needs #12&#34;: on GitLab and Azure DevOps until their labs have measured their links (#1250, #1253), on GitHub for an issue of another repository until the GitHub App&#39;s token is measured there, and always between two forges. In one GitHub repository, and on Forgejo, it is a blocked-by link. Drive reads both.", ""),
        state_tile("run", "Where drive starts by itself", "With api&#39;s real starts on, drive starts each task once it is in Now and what it needs has closed, one at each update of the roadmap, the later ones too. A task in Now that still waits says for what. The form&#39;s third step and the line beside its button say so, and its preview is the yellow one.", ""),
        state_tile(None, "No automation for it", "No automation here starts on a label. The issues are made and placed all the same, and each says that no automation takes it yet.", btn("New automation", "ghost", "plus")),
        state_tile(None, "No Assistant here", "Its button is not drawn, and the form is filled in by hand.", ""),
        state_tile("ready", "Done", "Every issue of the plan has closed, the last on 22 Dec. Home then names the next open plan&#39;s date, or none.", ""),
        state_tile(None, "Closed", "By ops on 12 Dec, or by itself after 30 days, here on 8 Jan. Its issues and their places stay as they are. Home names open plans alone, so from then on it no longer names 15 Jan, though that day is still ahead; the Roadmap says that the plan closed, and with how many done.", ""),
        state_tile(None, "With no date", "Home names no date for it. All the rest is the same.", "")])
    return wcard("Refused, and its other states", f'<div class="stts">{tiles}</div>', id_=id_)


def goal_page():
    under = head("Tasks", "Everything pi works on, across 5 projects, by where it stands", end=btn("New task", "primary", "plus", sm=False)) + toolbar() + board(id_="p-wg-board")
    inner = (f'<div class="wf-under" aria-hidden="true">{under}</div><div class="wf-scrim">{goal_dialog()}</div>'
             f'<div class="wf-stack wf-below"><div class="wf-cols"><div class="wf-stack">{goal_confirm()}{goal_making()}{goal_record()}</div>'
             f'<div class="wf-stack">{goal_chat()}{goal_moving()}{goal_viewer()}</div></div>{goal_states()}</div>')
    return wshell("Tasks", ["Tasks", "New task", "A goal"], inner, tab="New")


# WorkShell alone: room under the head of its sample card for what opens over it.
TIP_CSS = ".sh-tip { min-height: 264px; }\n"

# The lanes (.rms, .rm), the timeline (.gt-*) and its legend (.rm-legend) are bundle.css's since #1363 builds WorkRoadmap.
# The line of a sandbox that waits for an answer (#1567): WorkQuestions', and the cards that draw it beside it.
WAIT_CSS = """.wq-lines li { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; padding: 14px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; }
.wq-lines li > span:nth-child(2) { display: grid; flex: 1 1 280px; gap: 2px; min-width: 0; }
.wq-lines li > span:nth-child(3) { display: flex; flex-wrap: wrap; gap: 8px; }
.wq-lines b { font-size: 15px; line-height: 22px; }
.wq-lines small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wq-pill { flex: 0 0 118px; padding: 4px 12px; border-radius: var(--radius-pill); background: var(--tone-tint); color: var(--tone-ink); font-size: 13px; line-height: 18px; font-weight: 650; }
"""

CSS3 = """
.lvs { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.lv { display: grid; grid-template-columns: 44px 18px minmax(0, 1fr); gap: 8px; align-items: start; padding: 7px 8px; border-radius: 10px; font-size: 13.5px; line-height: 19px; }
.lv__t { color: var(--ink-faint); font-size: 12px; font-variant-numeric: tabular-nums; }
.lv .ic { margin-top: 2px; color: var(--ink-muted); }
.lv--now { background: var(--running-tint); }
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
@media (max-width: 1180px) { .stts { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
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
    "WorkShell": rd("The one shell every page uses, and the parts pages are built from: the sidebar, the person menu, actions, the filter row, facts, steps and folds, status marks, the ? of a card head, lanes, a task card, and the rules for building a page.",
                    "- **The sidebar**: New task, Home, Tasks, Projects, Automations, then System (Runs, Fleet, Spend, Settings) with one health dot, Ask pi and the person. No pill bar, no section tabs as navigation, no Simple or Full switch.\n- **The projects** (#1449): every project of the projects file under Projects, in the file's order, each with its open tasks (the lanes before Done); 0 where it has none, a floor (5+) where the lanes were read in part, ? where they were not. A name too long for its row ends in an ellipsis. A projects file that could not be read is one line in their place.\n- **The health dot** (#1449): how many things are wrong with the machines, the number Home says, and it opens System. A read that failed makes it a floor (3+ problems). With none, and everything read, there is no dot.\n- **The search** (#1449): one field for tasks, projects and runs. A run's id, a project's id or name and a task's number (acme/web#12, or a number only one task has) open that page; other words open Tasks as a list of what they find, with the projects of that name and the same search on Runs in a line under it. A viewer finds a task by its number alone.\n- **The person**: the sidebar's foot opens a menu: who is signed in, as what and since when, whether this browser is remembered (a ring round the avatar), the theme and Sign out. After a fresh sign-in the shell offers once to remember the browser. A read-only console says so beside Live and in a banner under each head; a viewer reads, with no New task, no Ask pi, no action buttons and the operator-only pages left out.\n- **Actions**: one primary a page; every write shows its preview first.\n- **The filter row**: under the head of a page that lists runs or tasks, a search, the projects with the runs that ended in the last 24 hours, the outcome and the page's other selects, and Apply, kept in the address; on a phone Runs keeps the search and folds the rest behind Filters. Drawn here on the canvas, where a page puts it.\n- **Facts, steps and folds**: what a task is, the steps it takes, and what is under the hood, folded.\n- **The ? of a card head** (#1325): its popover, open and closed, with its rules. It holds the definition and one link to the docs page, lies over the card under its head, and is a `details`, as the person menu is, so it opens with no script; one name for all of them, so opening one closes the other. Escape and a press elsewhere close it too, which a `details` does not do by itself: the console's script does it, and without the script its own ? closes it. A text longer than 160 characters goes in it, refusal sentences excepted.\n- **Status marks** (#1325), **lanes** (#1309) and **a task card**, as every page draws them.\n- **Rules for building a page**: the card is the contract; only bundle.css and this kit; light and dark; done means it looks like its card.",
                    ["p-wsh-sidebar", "p-wsh-person", "p-wsh-actions", "p-wsh-filters", "p-wsh-facts", "p-wsh-marks", "p-wsh-help", "p-wsh-lanes", "p-wsh-task", "p-wsh-rules"],
                    "Each part draws what its page reads. The shell itself reads the session (name, role, whether this browser is remembered, and when it signed in, which #1356 adds), the projects file and the work lanes for the sidebar's list, the Parked count for the Tasks badge, and the machines' problems for the health dot; all three are one read, kept for a moment, so no page reads more for them (#1449).",
                    "One shell and one kit keep forty pages alike, and let a builder check a page against its card part by part. It replaces the Components group's Shell card and the pill bar #1257 drew.\n\n**Added on 15 Dec.** The ? popover, open, with its rules, from #1325's carry-over item; the card's own long paragraphs moved behind one. The console draws it since #1325: on Home's Needs you, Tasks' Needs you, a project's Skills and a trigger's steps.",
                    "**Built (#1356, #1325, #1449).** Every page of the console is drawn in this shell. Its status marks, the ? of a card head and its rule for a time came with #1325; the projects, the health dot and the one search with #1449."),
    "WorkRunLive": rd("An attempt while it runs, and the same page in every state it can be in before it has ended.",
                      "- **The head**: the task's title for an operator, its reference for a viewer, the state, and where it is: the step it is on, what it waits for, or the run it goes on as. Cancel stands at its end, quiet, while there is something to cancel.\n- **The state** (`p-wrl-state`) leads in one sentence with its one action, for a run that waits, asks, was answered, recovers or could not be read. One table holds every state: each wait the worker knows, each way a run is held for a person, and each family of refusals, with its sentence and the one page or press that moves it on. A test fails when the worker learns a word the table does not have. A run at work needs no such line: its progress leads.\n- **A paused run** (#1567): its sandbox waits for an answer. The state's card has the same line as its task (WorkQuestions): paused, gave its turn, in line, holds a lock, asleep, answered, or going on with the answer; how long pi keeps its place, Keep a day longer and Free it now. The request stands on this page and is answered here, with the page's one solid button; where it cannot be read, Open its task. No Message pi, since nothing in it reads one, and no Live over the transcript. Progress stops at the pause: the time it waits is never counted as work. Cancel ends the run, closes the sandbox and leaves the question open. A viewer reads the line and no word of the question. Once it ended asking, the line under the request says why the sandbox closed, or why it never waited in one.\n- **Progress**: the steps its skill declares (#1355) and the one it is on, and beside each that is not done how long it took last time (#1603); the turn, the calls with how many failed, the call that runs now with its timer, and when it last said something. A skill that reports nothing yet says so.\n- **Live**: pi's words and the tools it ran, as they happen, filtered by kind; Follow or Hold the scroll. A call's arguments and result are folded, and a failed one is open. For operators: a viewer reads the steps and the times.\n- **Message pi**: read before its next step; it cannot change what the job may do (WorkRunActions).\n- **The side**: the task, the attempt with its short address, the automation's row that started it or that this is not known, the machine and its venue, the model, when it started, and its turn limit. Folded: the command that follows it from your own pi, and Under the hood. What it has spent so far stands beside its limit, for an operator (#1603), \"at least\" where a call's price is not known; an older job image says none, and the side says that. What a run loaded and was allowed is written when it ends, and the side says that rather than a guess.\n- **When it needs you**: the request leads the page, the same Needs you item its task draws, with the choices, and Send answer opens its preview: what it posts, that the session goes on, what it holds before the first token, Post and resume for up to its limit, and Withdraw until it starts again, which takes the answer back so the request waits for you again. The same part as on the task (WorkTask). The terminal route is folded under it.\n- **Why it was refused** (`p-wrl-refused`): the rule that said no, the machine with its beat, its doctor and its queue, how often the same reason stood in the last 24 hours, its docs page, and that there is no workspace to open. The one action puts the cause right.\n- **What happens next** (`p-wrl-journey`), for a run that failed or was refused: its steps, and who moves each of them on.\n- **Recovery** (`p-recovery`): each attempt with its machine and what it cost, once; checkpoints written, failed and skipped; where it went on from; the calls replayed, interrupted and not started.\n- **Merge gate** (`p-run-merge`, #834): each condition with what was found, merged by the gate or left for a person, and what that person did.\n- **Workspace** (`p-workspace`), for operators: why you would open it, for each way a run ends; who has a shell on it; Open in browser, Watch, and the command. While the run works it says that it opens when it ends.\n- **A viewer** reads the states, steps and times, and no words of pi's, no cost of this attempt, no workspace and no button.",
                      ["p-wrl-progress", "p-wrl-live", "p-wrl-steer", "p-wrl-facts", "p-wrl-answer", "p-wrl-confirm", "p-wrl-state", "p-wrl-journey", "p-wrl-refused", "p-recovery", "p-wrl-viewer", "p-run-merge", "p-workspace"],
                      "The run's place in its queue and why it waits, its progress (#644, #1355), the live transcript, its host's row, the request it asks, the recovery track, the kept workspace and the merge gate (#834), and what its worker last said of a sandbox that waits for an answer (#1567).",
                      "It replaces RunLive and the Run* state cards with one page whose top line changes with the state, so a person learns one page.\n\n**Added for #1357.** The request on its run's page and the answer's preview, from the carry-over list: Send answer went straight through before.\n\n**Changed by #1360.** Three things the card drew are not on the page, since nothing holds them: how long the last run of a skill took, how many of a machine's slots are busy, and a terminal on an attempt that still works. A shell opens on the workspace a run leaves.",
                      "**Built (#1360), part of #1352**, at a run's one address (`/run?id=`, and `/run/<repository>/<number>` for the newest). When it ends the page becomes WorkRun's, open in front of you."),
    "WorkHost": rd("One machine in full: what is wrong now and how to fix it, its jobs, its room, where jobs run on it, its week, labels, versions and the doctor.",
                   "- **Now** leads: the problem in a sentence, the fix as a button the machine's worker carries out (#1293), Check again; the command folded.\n- **Jobs on build3**: what runs, waits and why.\n- **Room**: slots, memory and CPU promised against the machine's budget. **Where jobs run here**: each venue, what it declares and serves, when it was checked.\n- **Last 7 days**, **Labels and versions** (#1321), **Doctor**.\n- **Health probes** (#1316): which script answers to a name a health target uses, on this machine alone; add, change and remove, each with a preview. Built on today's machine page, before this card.\n- **Pause its own queue** (shared jobs still come), **Run the doctor**, each with a preview; the **Settings** tab is WorkHostSettings.",
                   ["p-who-now", "p-who-jobs", "p-who-room", "p-who-venues", "p-who-week", "p-who-labels", "p-who-probes", "p-who-doctor"],
                   "The host registry row, its queue consumers, slots and budget, venues and their checks, the doctor's results, labels (#1321).",
                   "It replaces HostDetail and VenueDetail: a person opens a machine because something is wrong, so the fix comes first."),
    "WorkRoadmap": rd("A project's roadmap: the goal and its path, Now, Next and Later, the timeline to the goal, what changed this morning and why, what waits for you, and how it is kept.",
                      "- **Goal**: how much is merged, the slack, what is on its path. A project's goal is its name and its day, kept beside its roadmap; projects whose goals have the same name share it, and where their days differ the panel says both. The slack is the days from the last day of the last forecast on the path to the goal's day: work that ends on the goal's own day is in time. An item with no forecast, or whose links were not read, makes the slack not known, and is named: late and not known are different words, and no estimate is counted. A viewer reads the day, the slack and the path, never the name.\n- **Decisions** (`p-wrm-decisions`, #1573): what the goal waits for a person to decide, as Home draws it, then what was decided, by whom and when, with Undo, and where runs no longer get an answer its row says so. An answer stands for the words it was given to: in other words the question is open. The roadmap's flow reads them from the repository's own document and names them in its update as `decisions`; that list is the whole list, and one it leaves out goes, with a line under What changed. A banner names the answer once it is confirmed, with Undo. Not drawn where none was asked. Where they come from (`p-wrm-source`) shows one in an update; the console draws no such panel, its guide says it.\n- **Now, Next, Later**: each task with its lane badge, and how full Now is. An item that a plan placed (#1310) carries the mark **from a plan**, for every role.\n- **A plan** (`p-wrm-plan`, #1310), made in New task: its words, how many of its tasks are done, its state (open, done or closed), who confirmed it and when, its date, until when it keeps moving, which of its tasks stand in Now, which the plan moves there next by itself, and how one is started. **Open the plan** opens the whole record (WorkGoal). **Close plan** shows its preview first: it moves nothing back, closes no issue and stops no run, and has no undo. Two open plans are two of these, the newest first; with none, nothing is drawn. A viewer reads the state, the counts and the references, never the plan's words or its date. It is called a plan here, never a goal: the goals on this page are the project's own, a setting of its roadmap, with their path and slack, and a plan leaves them as they are.\n- **Timeline**: forecasts to the goal date, dependencies (solid from the forge, dashed from the flow), blocked hatched, parked stalled, the path and its slack, and other projects that wait on this one; 2 weeks or to the goal.\n- **Waiting for you** and **What changed this morning**, each move with its reason and Undo. A request the project's council looked at (#1242) says what it came to, with the way to its votes. One a member flagged says Flagged by the council beside the triangle, leaves out the flow's reason, and recommends neither answer. One whose council's record cannot be read says that.\n- **How this roadmap is kept**: the mode (off, advise, keep, drive), what it may change alone, its limits, when it runs, its pinned issue, and drive's shadow record. Last update opens WorkRoadmapRun.",
                      ["p-wrm-goal", "p-wrm-decisions", "p-wrm-lanes", "p-wrm-plan", "p-wrm-timeline", "p-wrm-waiting", "p-wrm-changed", "p-wrm-keep", "p-wrm-source"],
                      "The roadmap flow's items, goals and moves (#1254), a plan and which items it placed (#1310), work records (#1309), the roadmap flow's forecasts (#1254; from outcomes with #1308).",
                      "It replaces RoadmapPage, RoadmapGantt, RoadmapSettings, RoadmapStates and RoadmapLists with one project tab.\n\n**Added for #1310.** The mark on an item and the plan in short, from the carry-over list. The plan is WorkGoal's, confirmed this morning, so its four items stand in Now and Next here, in the order it gave them, after what was there. Now says its limit, 5 here: it was full after the plan, and the request to move api#170 says that it would go past it.\n\n**One roadmap for api on every card.** Now holds api#131, api#165, api#160 and the plan's two; Next holds six, api#147 first. api#165 is the task at work that the board, Home and the project's page draw, so it stands in Now, and api#147 waits in Next, as Home says.",
                      "**Built (#1363).** The Roadmap tab at `/projects/<id>/roadmap`, in these panels and this order, with the old cards' controls: the lanes' drag, Move menu, Add box, Not on the roadmap and Make a new item, and RoadmapSettings' as How this roadmap is kept (the mode, what the flow may change alone, the limits, the goals' box and drive's switches, a narrowing at once and a widening on a Confirm). As built it draws otherwise: how far the goal is counts the items closed in 14 days against what is open, where this card counts tasks merged toward it; the path holds every open item of Now and Next of the goal's projects and what blocks them, since no item names a goal, and its forecasts are the flow's own until #1308; the panel holds the form that sets the goal, and the words the flow steers by under it; a title only where pi-dispatch worked on the item (the roadmap keeps no issue text); What changed over the log's newest rows, not this morning's alone; the timeline's range The whole roadmap where the project has no goal, with no other project's items, drawn for at most 16 weeks with the rest in its table, and a row dragged within its lane (#1294); in How this roadmap is kept, what the flow may change alone, when it runs, the goals' box and drive's record folded, with into and out of Now one switch and a drop another, both off until a person confirms them: a drop may take an item a person placed, never a pinned one, and nothing that is being worked, or that a question is open on, leaves Now by the flow alone. Edit goals opens the form with the goal's name and day; the words the flow steers by have their own link. Last update opens WorkRoadmapRun (#1363)."),
    "WorkSignIn": rd("Signing in, and the access and error pages: one-time link, viewer, read-only, restart needed, 404 and 503; remembered browsers.",
                     "- **Sign in**: on this computer (approve in the terminal), the sign-in code, or a pasted token, folded. Remember this browser.\n- **Access and error pages**: each in one sentence with its way back. Error pages keep the sidebar.\n- **Remembered browsers**: forget one, or sign everyone out after a preview.",
                     ["p-wsi-card", "p-wsi-states", "p-wsi-browsers"],
                     "The sign-in routes, the device code, the token check, remembered devices, roles.",
                     "It replaces SignIn, AccessStates, ErrorPage and DevicesScreen. The sign-in page is the one page outside the shell."),
    "WorkSecurity": rd("Settings > Secrets, Access, Updates and Audit log: names and states never values, who has which role, what each machine runs, and every write.",
                       "- **Secrets**: problems first, then each bundle or profile by name, who uses it, when it was last read.\n- **Access**: each token with its role (operator, viewer, agent) and last use; Add a token, Rotate, Revoke.\n- **What agent tokens may do**: the folders an agent may run a task in, tasks an hour, writes from a headless session; a person changes them (owner, 10 Dec).\n- **Updates**: pinned against newest, with the bump pull request when checks fail; an extension's canary and Adopt; Update pi on a host as a button. Each after a preview. Jobs never update anything.\n- **Audit log**: whether the chain holds, then the latest writes and refusals; Export. WorkAuditLog draws it with what always-on automations did (#1382).",
                       ["p-wse-secrets", "p-wse-access", "p-wse-agents", "p-wse-updates", "p-wse-audit"],
                       "Secret profiles and bundles with their resolvers, roles, pinned versions per host, the hash-chained audit log.",
                       "It replaces SecretsScreen, UpdatesScreen and AuditScreen as sections of one Settings page (#1293)."),
    "WorkZeroTouch": rd("System > Runs > Zero touch: how often an attempt needed a person, where, and the fix for a question runs keep asking.",
                        "- **The numbers**, over 7, 30 or 90 days: touches per 10 attempts with the week by week line, the 5% goal and a word (*Under goal*, *Above goal*, *High* from 30%); attempts with no person; questions; approvals; the zero-touch streak, whose 30 days make a zero-touch project; the hours runs waited for a person, the median and what waits now; what was answered from a draft.\n- **A question runs keep asking**: each group, named by a person, never the question text. Name this group, Add to instructions with the exact change to the triggers file, and the paid job that groups what is in no group. A fixed group stays, with *none since*.\n- **By project**: a meter with the goal's tick, the change against the window before, the last touch and the most common cause. A project opens to its repositories and to Open as runs.\n- **Fixes and how they do**: each fix's count before and after over equal spans, and its word; Undo removes the sentence.\n- **What counts as a touch**: the six causes as one bar, each with its count and a link to its fix, and by project in a fold, the counts in words under each bar.\n- **As a viewer**: no question groups, no name on a fix, no instruction text, no Sandboxes tab.",
                        ["p-wzt-numbers", "p-wzt-asks", "p-wzt-projects", "p-wzt-fixed", "p-wzt-rules"],
                        "Touch facts and run records, question groups and the fixes log (#777, on this page since #1360). From #1314: a sentence drafted by a run, the room left for it, its replay on kept runs, and a verdict by how often each run asks.",
                        "A number to drive to zero, and the one action that lowers it, on one page. A person writes every name and every sentence.",
                        "**Built by #1360.** The drafted sentence, Room left, Tried on, Edit first, Try on kept runs and the verdicts *worse* and *unknown* wait for #1314; the page shows one tile naming it. The deployment's 214 runs, 38 touches, trend, groups and fixes are sample data."),
    "WorkKnowledge": rd("Project > Knowledge: the standing answers with the files they rest on, the ones to look at again, the notes pi proposes, what was kept for the whole project, and the council's decision notes.",
                        "- **Standing answers**: question, answer, the files it rests on with their ids, how many kept drafts cite it, and who adopted it when and from which run. A changed file, one that is gone, one nobody owns and one that could not be read each say so in their own words; a file not read is not known, never up to date.\n- **To look at again**: an answer whose file changed or whose review date passed (`reviewAfterDays`), held back from every job, draft and council; Agree again, or Edit.\n- **Proposed by pi**: a note of a run or of an always-on automation, with who proposed it and when it ends; Adopt, Edit then adopt, Dismiss. 100 are kept a project, for 30 days.\n- **The form**: one for a new answer, a note and an answer that is edited, opened by its link: the question, the answer, the repository, at most 4 files and the review age. Its preview reads the files as they are now.\n- **Answers kept for the whole project** (#1568): Adopt it opens the form filled in; the entry stays on its list.\n- **The council's decision notes**, read here and changed in Settings.",
                        ["p-wk-answers", "p-wk-kept", "p-wk-council", "p-wk-form", "p-wk-reconfirm", "p-wk-proposed", "p-wk-states"],
                        "Standing answers and the looks at their files on the default branch, notes of runs, what is settled for the project, the council's notes, how often a draft cites an answer (#1317).",
                        "Answers that name their files can go stale visibly, so jobs are never told something the repository no longer says.", "**Built by #1317**, part of #1363: the tab at `/projects/<id>/knowledge`. A viewer and an agent's token read numbers alone."),
    "WorkViews": rd("Project > a view it made: the five ways one is drawn from pi-dispatch's records (table, matrix, timeline, board, counts), its shape on declared fields, the proposed ones, an always-on automation's and the repository's.",
                    "- **A view**: its name, who made it and when, the mark of one an agent made, Back to the default view, its drawing, and what it is drawn from. Each row and card has the status slot and opens its own page; what is past the limit is counted.\n- **Shape**: the open view's source, filter, columns, sort, limit and who sees it; Change, Open the project with it, Delete. The built-in board says why it has none of the last two.\n- **New view, and Change**: the source and the shape first, each a link, then the fields those two have and no other, so a label or a milestone cannot be chosen. The preview draws the view.\n- **All its views**: the built-in board, the project's own and the repository's; one this release cannot draw stands in its place with Delete. A view pi draws itself waits for #1329.\n- **Matrix**: a cell is a count, and the worst among it in words and a mark, never a colour alone.\n- **Proposed views**: a spec only, drawn with the console's kit, no agent markup; Adopt, Replace where the name is taken, or Dismiss.\n- **An always-on automation's**: inside a frame that says they are its own words and numbers.\n- **From the repository**: merged files under .pi/views/, by commit; one that is no view, and one an adopted view stands over, are said, and a person chooses the repository.\n- **Matrix, timeline, board, counts**: a page draws one view, so each of these stands where the open view is of that shape; the card shows them side by side.",
                    ["p-wv-view", "p-wv-matrix", "p-wv-timeline", "p-wv-board", "p-wv-counts", "p-wv-shape", "p-wv-form", "p-wv-proposed", "p-wv-resident", "p-wv-all", "p-wv-repository", "p-wv-states"],
                    "The lanes and work records, runs, the roadmap, spend and always-on automations' pages, each through its own page's reader; view specs and their closed fields, proposals, the repository's files (#1328).",
                    "A project shapes its own view from data pi-dispatch already holds, without an outside query.", "**Built by #1328**, part of #1363: the page at `/projects/<id>/views`, a tab for each adopted view. A view pi draws itself waits for #1329."),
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
                       "- **The week** (#1572) stands first, for one project and one week, Monday to Sunday: one sentence, the product tasks finished, what each one cost in paid dollars and in plan use, never as one sum, the pipeline's own tasks, and how far the goal moved. Then the last four weeks as bars by what the tasks were for, and at most two things to change, each with a button. Worker code picks those from the counts. A task no rule covers is not sorted, and is never counted as product.\n- **Window and by**: 7, 30 or 90 days; by project, repository, automation, skill or model (#1308).\n- **The numbers**, as #1308 counts them: opened; merged, closed unmerged, still open; merge share; first pass; time to merge; cost a merged pull request; merged with no touch; completed with no change; reverted and checks failed after the merge. The covered interval is named; a partial number is never zero. Viewers see every number.\n- **By project**: the same numbers per row.\n- **Each attempt, to its end**: task, attempt, pull request, checks, review, outcome, cost.\n- **Toward goals**: merged work moves its roadmap item to Done.\n- **What it learned**: a pattern and the change pi proposes, previewed first.",
                       ["p-wo-week", "p-wo-numbers", "p-wo-by", "p-wo-list", "p-wo-goals", "p-wo-learn", "p-wo-week-states"],
                       "Outcome records per attempt (#1308), the week's record with each finished task's kind (#1572), goals and roadmap items (#1254), the learning loop (#1327).",
                       "Delivered work is the measure; the loop closes when a lesson becomes a previewed change. The week leads, since it is the one number a person can act on.", "**Planned (#1308, #1327, #1572).** Not built. Drawn in the one layout #1352 decided on 9 Dec."),
    "WorkGoal": rd("New task, as a goal: the goal in a person's words for one project, its tasks in order with each text to read, where each goes on the roadmap, the preview, what became of each, and the plan's record.",
                   "- **Where**: `/tasks/new?goal=1`, the second tab of New task (WorkNewTask). `?project=` opens it on a project, and after Confirm the address keeps the plan, so a reload and a link show what became of it.\n"
                   "- **The goal**: the person's words, up to 600 characters, and one project with a roadmap. **By** is a date, if it has one: Home's Coming up names the open plan with the nearest. The form says \"goal\" because that is what a person writes; what comes of it is a plan, on every card, since a project has goals of its own (a setting of its roadmap: here the billing launch, with its path and its slack). The preview says that those stay as they are. **Draft its tasks with the Assistant** opens the chat with these words; it answers with a card of its own, the same plan with each task's text, which a person confirms in their own session. There is no paid draft button, and writing the tasks by hand is free.\n"
                   "- **Its tasks**: 1 to 8, in order. Each has a title (120 characters), its repository (one of the project's on a forge; a folder takes no issue), which earlier tasks it needs first, and its text (4,000 characters), folded and open for the first, to read and change before anything is made. Up, Down and Take out change the order; Add a task adds one at the end.\n"
                   "- **Where its tasks go** (`p-wg-place`): the first ones into Now while it has room, up to the project's Now limit (2 is the default, which the page never shows beside a limit the project set; api's is 5 and held 3), the rest into Next, in order, after what is there. Each row says Now or Next as the order changes.\n"
                   "- **What happens** (`p-wg-review`): the issues are opened and linked, placed as the person's own moves, and the later ones go into Now by themselves as others close. Where the project's drive is in shadow or off nothing starts by itself, and each task says how to start it, with its label; where its real starts are on, drive starts each task once it is in Now and what it needs has closed, the later ones too, and this step and the line beside the button say that instead. No label is added. Under it, what the automation that works on them has set: its review, its follow-ups and who merges. They are the automation's, so a goal shows them and has no switch for them.\n"
                   "- **The preview** (`p-wg-confirm`): how many issues in which repositories, opened by which account, the places, the links, which tasks go into Now by themselves later and until when, what starts, that the project's own goals stay, and the audit name. With drive in shadow it starts nothing and is not yellow. **With real starts on it is the yellow one**: which tasks drive starts by itself, the later ones among them, each once what it needs has closed; up to how much each and in all; and how to stop it. Try this one again says the same of its one task. No undo: an issue is never deleted on a forge.\n"
                   "- **What became of each** (`p-wg-making`): made, with its number and its place; not known, when the forge gave no answer, and never asked again, with Look on GitHub and Add it by its number; refused, with the reason and Try this one again after its own preview. Each is claimed before the forge is asked, so no press and no restart makes two of one task.\n"
                   "- **The plan's record** (`p-wg-record`): the goal, how many are done, its state (open, done, closed), who confirmed it and when, what it moved by itself, and each task with where it is and what starts it. One that stands in Now while a task it needs is not merged says so in place of telling a person to start it. It is on the project's Roadmap too, in short (WorkRoadmap). **Close plan** shows its preview: it moves nothing back, closes no issue and stops no run.\n"
                   "- **Keep the goal moving** (`p-wg-moving`): when one of its issues closes and Now has room, the plan's next one goes into Now as the placement of the person who confirmed it, for 30 days at most. A plan that closes before its date is no longer named on Home.\n"
                   "- **From the Assistant** (`p-wg-chat`): the chat's card of the same plan, each text folded, with what the preview says, since it has a Confirm of its own: the account, the links, what moves by itself and what starts. Change it in the form opens the form with it. Its audit row says through the fleet chat.\n"
                   "- **Refused, and its other states** (`p-wg-refused`): no roadmap; a merge grant that would leave every issue as `author-not-writer`, where pi-dispatch opens them as a GitHub App, which may not write by the grant's rule (the account of a token, or the jobs' account on Forgejo or GitLab, can have write access, and then nothing is refused); no machine keeps the roadmap; a text with a key in it; a full Now; where what a task needs stands in its text as \"Needs #12\": GitLab and Azure DevOps until their links are measured, another GitHub repository until the GitHub App's token is measured there, and two forges; drive that starts by itself; no automation; no Assistant; done; closed; no date.\n"
                   "- **Who sees what**: an operator all of it. A viewer reads the plan on the Roadmap as its state, its counts and references with their lanes (`p-wg-viewer`), never the plan's words, its date, a title or a text. New task is not drawn for a viewer or on a read-only console.",
                   ["p-wg-dialog", "p-wg-place", "p-wg-plan", "p-wg-review", "p-wg-confirm", "p-wg-making", "p-wg-record", "p-wg-chat", "p-wg-moving", "p-wg-viewer", "p-wg-refused"],
                   "The projects with their repositories and roadmaps (#1254): the Now limit and how full Now is, whether drive starts by itself, and its automation with its review, follow-ups and merge grant; the plan's record (#1310); the issue maker of #1294 and #1358, with its claim; the forge's blocked-by links on GitHub and Forgejo (#1310); the Assistant's card (#1292, #1364).",
                   "A person reads and changes every word before an issue exists, and one Confirm then does the three things they would do by hand: open the issues, link them, and put them on the roadmap. What starts work is what it was: a person's label, or drive. While drive is in shadow or off, Confirm starts nothing. Where its real starts are on, this one Confirm lets drive start up to 8 tasks that nobody presses for, so its preview is the yellow one and names the most they may cost.\n\n"
                   "**Redrawn on 15 Dec (#1310).** The card and its issue had drifted apart, and the owner decided that the issue wins. What changed: a goal is for one project, where the card planned over four; Confirm adds no label and is no start of its own, where task 1 started at once and the rest followed by themselves: drive or a person starts each; the switch for an independent review is gone, because review is a field of the automation (`run.review`) and the page shows what that automation has; pi's plan is now its tasks, written by hand or with the Assistant; Only open the issues is gone, because that is what Create does. New are each task's text, Now and Next, the partial results, the plan's record with Close plan, Keep the goal moving and the refusals.\n\n"
                   "**One thing the issue does not name:** By. Home's Coming up names a date ahead (WorkHome), and a plan had none to give. It is the plan's own: a project's goals have dates of their own, which Projects (WorkProjects) and its Roadmap draw.\n\n"
                   "**For whoever builds it.**\n"
                   "- **Drive waits** (decided on 15 Dec). It starts an item of a plan only once every issue it needs is closed. Today it picks the first item in Now that nothing works on and reads no link (`driveCandidate` in `roadmap-drive.mjs`), so that function and `INT-ROADMAP-DRIVE` change, with the links, later in #1310. Real starts on a plan wait for that.\n"
                   "- **The most the yellow preview names.** A follow-up starts only while what the task cost so far and its whole cap stay within `maxItemUsd` (`pastItemLimit` in `follow-up.mjs`), and reviews count in what it cost. So a task reaches $6.00 at most, and one last review of $0.30 comes after it: $6.30 a task, $25.20 for 4. An automation with no `maxItemUsd` sums its parts: a run and 3 rounds of $2.00 and a review of $0.30 after each, $9.20 a task. Where a run has no cap at all the button names no amount, Create 4 issues and let drive start them, and the line under it says that no dollar amount limits them, and that each run's turn limit and its idle limit still end it. A start lost to a crash may cost that again, in each case, and the line says so.\n"
                   "- **Follow-ups need a note.** Follow-ups are on for these tasks, as drawn, but the code as it is refuses one on an issue that pi-dispatch's own App opened (`author-not-writer`), unless the issue's work record carries `openedFor` (`saidSoOn` in `follow-up-start.mjs`). So Confirm writes `openedFor` for each issue it makes, with the person who confirmed, as New task does (#1358), and `CONST-TRIGGER-AUTHOR-GATE` is amended in the same change: today it lets that note stand for an issue a person made in New task alone.",
                   "**Built (#1310)**, at `/tasks/new?goal=1` and, after Confirm, the plan's own address (`&project=<id>&plan=<id>`), light and dark, with the plan in short and the mark from a plan on the project's Roadmap (today's Roadmap tab, until WorkRoadmap is built). Drive waits until what a task needs has closed, and its Drive card says which waits for which. Not yet in the console: Home's Coming up naming a plan's date (WorkHome), and Change it in the form on the Assistant's card."),
}

CARDS3 = [
    ("WorkShell", 1400, 1440, "The one shell and the parts every page is built from", "The one shell", shell_page),
    ("WorkRunLive", 1500, 1440, "An attempt while it runs, and the page in its other states", "Attempt gh-8d14, live", runlive_page),
    ("WorkHost", 1200, 1440, "One machine: what is wrong and the fix, jobs, room, venues, doctor", "build3", host_page),
    ("WorkRoadmap", 1200, 1440, "A project's roadmap: goal, Now Next Later, timeline, how it is kept", "Project api, Roadmap", roadmap_page),
    ("WorkSignIn", 1000, 1440, "Signing in, access and error pages, remembered browsers", "Sign in", signin_page),
    ("WorkSecurity", 1300, 1440, "Settings: secrets, access, updates, audit log", "Secrets and access", security_page),
    ("WorkZeroTouch", 1100, 1440, "Zero touch: how often an attempt needed a person, and the fix", "Zero touch", zerotouch_page),
    ("WorkKnowledge", 1500, 1440, "Project knowledge: standing answers, their files, notes pi proposes", "Project api, Knowledge", knowledge_page),
    ("WorkViews", 2900, 1440, "A project's own views: five drawings, their shape and its form, the proposed ones", "Exports migration", views_page),
    ("WorkIntegrations", 900, 1440, "Add a known outside tool in one Confirm", "Add Linear", integrations_page),
    ("WorkCredentials", 1100, 1440, "What jobs hold: relay, forge tokens, revocations", "What jobs hold", credentials_page),
    ("WorkGoal", 1000, 1440, "A goal as several tasks of one project: the form, its preview, what became of each, the plan", "New task, a goal", goal_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS3:
        out = page()
        write(name, card_marker(GROUP, h, w, subtitle), title, out, PAGE_CSS + CSS2 + CSS3 + (TIP_CSS if name == "WorkShell" else WAIT_CSS if name == "WorkRunLive" else ""))
        readme(name, README3[name])
    print("work first, the remaining pages, written")
